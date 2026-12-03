import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { OptionSelect } from './ui';
import { translate, useT, type DrpLocale, type MessageKey, type Params, type Translate } from './i18n/core';
import { reportDesignerMessages } from './i18n/messages/reportDesigner';
import type { DragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from 'react';
import type { Aggregation, DatasetDefinition, DatasetField, DataType, QueryFilter, QuerySort, ReportColumnFormat, ReportCurrencyCode, ReportPageV2 } from '@drp/contracts';

// Building blocks for the paginated Report Designer. Everything here edits the existing
// report v2 / query.v1 contracts only: no new wire fields are introduced.

/*
 * UI text comes from `i18n/messages/reportDesigner.ts` (ADR-033 phase 2). Components read it
 * with `useT`, so host overrides apply; the plain helpers below are also called from code that
 * has no React context (query building, exports), so they take an optional `locale` that
 * defaults to English — their callers' English output is unchanged.
 */
type DesignerKey = MessageKey<typeof reportDesignerMessages.en>;
type DesignerT = Translate<typeof reportDesignerMessages.en>;
const say = (locale: DrpLocale, key: DesignerKey, params?: Params) => translate(reportDesignerMessages, locale, key, params);

export type SelectedMeasure = { field: string; aggregation: Aggregation; alias?: string };
export type FilterOp = QueryFilter['op'];
export interface FilterDraft { id: string; field: string; op: FilterOp; value: string }
export interface ReportColumn { id: string; label: string; dataType: DataType; role: 'dimension' | 'measure'; fieldId: string; sortable: boolean; index: number }
export type InspectorTab = 'columns' | 'filters' | 'groups' | 'page';

export const FIELD_DRAG_TYPE = 'application/x-drp-field';
const COLUMN_DRAG_TYPE = 'application/x-drp-column';
/**
 * English aggregation names, for callers outside this module (studio, visual designer) that
 * have not moved to the catalog yet. Inside the designer the names come from `aggregation.*`.
 */
export const AGGREGATION_LABELS: Record<Aggregation, string> = { sum: 'Sum', avg: 'Average', min: 'Minimum', max: 'Maximum', count: 'Count', countDistinct: 'Count (distinct)' };
export const CURRENCIES: readonly ReportCurrencyCode[] = ['USD', 'EUR', 'GBP', 'VND', 'JPY', 'CAD', 'AUD', 'CHF', 'CNY', 'INR'];
export const ROW_LIMITS = [25, 50, 100, 250, 500] as const;
/** `label` is the English name; the designer shows `preset.<id>` from the catalog. */
export const MARGIN_PRESETS = [
  { id: 'narrow', label: 'Narrow', mm: 10 },
  { id: 'normal', label: 'Normal', mm: 15 },
  { id: 'wide', label: 'Wide', mm: 25 },
] as const;

export function measureColumnId(measure: SelectedMeasure): string {
  return measure.alias ?? `${measure.aggregation}_${measure.field}`;
}

export function canonicalStringify(obj: unknown): string {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(item => (item === undefined ? 'null' : canonicalStringify(item))).join(',')}]`;
  const record = obj as Record<string, unknown>;
  return `{${Object.keys(record).sort().filter(key => record[key] !== undefined).map(key => `${JSON.stringify(key)}:${canonicalStringify(record[key])}`).join(',')}}`;
}

export function fieldTypeLabel(dataType: DataType, locale: DrpLocale = 'en'): string {
  return say(locale, `type.${dataType}`);
}

export function FieldTypeChip({ dataType }: { dataType: DataType }) {
  const t = useT(reportDesignerMessages);
  const glyph = dataType === 'date' ? '📅' : dataType === 'string' ? 'Aa' : '#';
  return <span className={`drp-type-chip drp-type-${dataType}`}><span aria-hidden="true">{glyph}</span> {t(`type.${dataType}`)}</span>;
}

// ─── Filters ────────────────────────────────────────────────────────────────

const STRING_OPS: FilterOp[] = ['eq', 'ne', 'in', 'isNull'];
const NUMBER_OPS: FilterOp[] = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'isNull'];
const DATE_OPS: FilterOp[] = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'isNull'];

export function operatorsFor(dataType: DataType): FilterOp[] {
  return dataType === 'string' ? STRING_OPS : dataType === 'date' ? DATE_OPS : NUMBER_OPS;
}

/** The catalog key for a condition, so components can translate it with host overrides. */
export function operatorLabelKey(op: FilterOp, dataType: DataType): DesignerKey {
  if (op === 'isNull') return 'op.isNull';
  if (op === 'in') return 'op.in';
  if (dataType === 'date') return `op.date.${op}`;
  if (dataType === 'string') return op === 'eq' ? 'op.string.eq' : 'op.string.ne';
  return `op.number.${op}`;
}

export function operatorLabel(op: FilterOp, dataType: DataType, locale: DrpLocale = 'en'): string {
  return say(locale, operatorLabelKey(op, dataType));
}

function parseScalar(text: string, dataType: DataType, locale: DrpLocale): { value?: string | number; error?: string } {
  const trimmed = text.trim();
  if (!trimmed) return { error: say(locale, 'value.required') };
  if (dataType === 'integer') {
    return /^-?\d+$/.test(trimmed) && Number.isSafeInteger(Number(trimmed)) ? { value: Number(trimmed) } : { error: say(locale, 'value.integer') };
  }
  if (dataType === 'decimal') {
    return /^-?\d+(\.\d+)?$/.test(trimmed) && Number.isFinite(Number(trimmed)) ? { value: Number(trimmed) } : { error: say(locale, 'value.decimal') };
  }
  if (dataType === 'date') {
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) && !Number.isNaN(Date.parse(`${trimmed}T00:00:00Z`))
      && new Date(`${trimmed}T00:00:00Z`).toISOString().slice(0, 10) === trimmed;
    return valid ? { value: trimmed } : { error: say(locale, 'value.date') };
  }
  return trimmed.length <= 256 ? { value: trimmed } : { error: say(locale, 'value.tooLong') };
}

/** Converts an editable filter row into a query.v1 filter, or explains why it is incomplete. */
export function draftToFilter(draft: FilterDraft, dataset: DatasetDefinition | undefined, locale: DrpLocale = 'en'): { filter?: QueryFilter; error?: string } {
  const field = dataset?.fields.find(item => item.id === draft.field && item.filterable);
  if (!field) return { error: say(locale, 'filter.chooseField') };
  if (!operatorsFor(field.dataType).includes(draft.op)) return { error: say(locale, 'filter.chooseCondition') };
  if (draft.op === 'isNull') return { filter: { field: field.id, op: 'isNull' } };
  if (draft.op === 'in') {
    const parts = draft.value.split(',').map(part => part.trim()).filter(Boolean);
    if (!parts.length) return { error: say(locale, 'filter.enterValues') };
    if (parts.length > 100) return { error: say(locale, 'filter.tooManyValues') };
    const values: (string | number)[] = [];
    for (const part of parts) {
      const parsed = parseScalar(part, field.dataType, locale);
      if (parsed.error !== undefined || parsed.value === undefined) return { error: say(locale, 'value.listItem', { part, reason: parsed.error ?? say(locale, 'value.invalid') }) };
      values.push(parsed.value);
    }
    return { filter: { field: field.id, op: 'in', value: values } };
  }
  const parsed = parseScalar(draft.value, field.dataType, locale);
  return parsed.error !== undefined || parsed.value === undefined ? { error: parsed.error } : { filter: { field: field.id, op: draft.op, value: parsed.value } };
}

let draftCounter = 0;
export function newDraftId(): string {
  draftCounter += 1;
  return `filter-${draftCounter}`;
}

export function filterToDraft(filter: QueryFilter): FilterDraft {
  const value = Array.isArray(filter.value) ? filter.value.map(item => String(item ?? '')).join(', ') : filter.value === undefined || filter.value === null ? '' : String(filter.value);
  return { id: newDraftId(), field: filter.field, op: filter.op, value };
}

export function describeFilter(filter: QueryFilter, dataset: DatasetDefinition | undefined, locale: DrpLocale = 'en'): string {
  const field = dataset?.fields.find(item => item.id === filter.field);
  const label = field?.label ?? filter.field;
  const op = operatorLabel(filter.op, field?.dataType ?? 'string', locale);
  if (filter.op === 'isNull') return `${label} ${op}`;
  const value = Array.isArray(filter.value) ? filter.value.join(', ') : String(filter.value);
  return `${label} ${op} ${value}`;
}

// ─── Undo / redo ────────────────────────────────────────────────────────────

/**
 * Snapshot history for the designer. A snapshot is pushed whenever the canonical design
 * changes; consecutive text-only edits within a short window are merged into one step.
 */
export function useDesignHistory<T>(current: T, apply: (value: T) => void, textOnlyChange: (previous: T, next: T) => boolean) {
  const history = useRef<{ stack: T[]; index: number; at: number; lastWasText: boolean; baseline: boolean }>({ stack: [current], index: 0, at: 0, lastWasText: false, baseline: true });
  const [, setVersion] = useState(0);
  const key = canonicalStringify(current);

  useEffect(() => {
    const state = history.current;
    if (state.baseline) {
      state.stack = [current];
      state.index = 0;
      state.baseline = false;
      state.lastWasText = false;
      setVersion(value => value + 1);
      return;
    }
    const top = state.stack[state.index]!;
    if (canonicalStringify(top) === key) return;
    const now = Date.now();
    const textOnly = textOnlyChange(top, current);
    if (state.index > 0 && textOnly && state.lastWasText && now - state.at < 800) {
      state.stack[state.index] = current;
    } else {
      state.stack = [...state.stack.slice(0, state.index + 1), current].slice(-100);
      state.index = state.stack.length - 1;
    }
    state.at = now;
    state.lastWasText = textOnly;
    setVersion(value => value + 1);
    // `key` captures every change of `current`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const undo = useCallback(() => {
    const state = history.current;
    if (state.index === 0) return;
    state.index -= 1;
    state.lastWasText = false;
    apply(state.stack[state.index]!);
    setVersion(value => value + 1);
  }, [apply]);

  const redo = useCallback(() => {
    const state = history.current;
    if (state.index >= state.stack.length - 1) return;
    state.index += 1;
    state.lastWasText = false;
    apply(state.stack[state.index]!);
    setVersion(value => value + 1);
  }, [apply]);

  /** The next design change (a load or reset) becomes the new history baseline. */
  const markBaseline = useCallback(() => { history.current.baseline = true; }, []);

  /** Makes `value` the only history entry right away, e.g. once the dataset is locked by a first save. */
  const resetTo = useCallback((value: T) => {
    history.current = { stack: [value], index: 0, at: 0, lastWasText: false, baseline: false };
    setVersion(version => version + 1);
  }, []);

  return { undo, redo, markBaseline, resetTo, canUndo: history.current.index > 0, canRedo: history.current.index < history.current.stack.length - 1 };
}

// ─── Field explorer ─────────────────────────────────────────────────────────

export interface FieldExplorerProps {
  dataset: DatasetDefinition;
  dimensions: string[];
  measures: SelectedMeasure[];
  search: string;
  disabled: boolean;
  onSearch: (value: string) => void;
  onToggle: (field: DatasetField) => void;
  /** `visual` words the explorer for adding fields to the selected dashboard visual. */
  target?: 'report' | 'visual';
}

export function FieldExplorer({ dataset, dimensions, measures, search, disabled, onSearch, onToggle, target = 'report' }: FieldExplorerProps) {
  const t = useT(reportDesignerMessages);
  const destination = t(target === 'visual' ? 'explorer.destinationVisual' : 'explorer.destinationReport');
  const needle = search.trim().toLowerCase();
  const matches = (field: DatasetField) => !needle || field.label.toLowerCase().includes(needle) || t(`type.${field.dataType}`).toLowerCase().includes(needle);
  const groups: { title: string; role: DatasetField['role']; hint: string }[] = [
    { title: t(target === 'visual' ? 'explorer.groupCategories' : 'explorer.groupRowFields'), role: 'dimension', hint: t('explorer.hintDimension') },
    { title: t('explorer.groupValues'), role: 'measure', hint: t('explorer.hintMeasure') },
  ];
  const visibleCount = dataset.fields.filter(matches).length;
  return <div className="drp-field-section">
    <div className="drp-field-search">
      <input className="drp-input" type="search" aria-label={t('explorer.search')} placeholder={t('explorer.search')} value={search} disabled={disabled} onChange={event => onSearch(event.target.value)} />
    </div>
    <p className="drp-field-tip">{t(target === 'visual' ? 'explorer.tipVisual' : 'explorer.tipReport')}</p>
    {groups.map(group => {
      const fields = dataset.fields.filter(field => field.role === group.role);
      const shown = fields.filter(matches);
      if (!fields.length) return null;
      return <div key={group.role} className="drp-field-group">
        <div className="drp-field-header" title={group.hint}>
          <span>{t('explorer.groupCount', { title: group.title, total: fields.length })}</span>
        </div>
        <ul className="drp-field-rows" aria-label={group.title}>
          {shown.map(field => {
            const added = field.role === 'dimension' ? dimensions.includes(field.id) : measures.some(measure => measure.field === field.id);
            const facts = [t('explorer.tipLead', { label: field.label, type: t(`type.${field.dataType}`), role: t(field.role === 'dimension' ? 'explorer.roleDimension' : 'explorer.roleMeasure') })];
            if (field.filterable) facts.push(t('explorer.canFilter'));
            if (field.sortable) facts.push(t('explorer.canSort'));
            const tip = `${facts.join(' · ')}. ${added ? t('explorer.clickRemove', { destination }) : t('explorer.clickAdd', { destination })}`;
            return <li key={field.id}>
              <button
                type="button"
                className={`drp-field-row${added ? ' added' : ''}`}
                aria-pressed={added}
                aria-label={t('explorer.fieldLabel', { label: field.label, type: t(`type.${field.dataType}`) })}
                title={tip}
                disabled={disabled}
                draggable={!disabled && !added}
                onDragStart={event => { event.dataTransfer.setData(FIELD_DRAG_TYPE, field.id); event.dataTransfer.setData('text/plain', field.label); event.dataTransfer.effectAllowed = 'copy'; }}
                onClick={() => onToggle(field)}
              >
                <FieldTypeChip dataType={field.dataType} />
                <span className="drp-field-row-name">{field.label}</span>
                <span className="drp-field-row-action" aria-hidden="true">{added ? '✓' : '+'}</span>
              </button>
            </li>;
          })}
        </ul>
      </div>;
    })}
    {visibleCount === 0 && <p className="drp-muted drp-field-none" role="status">{t('explorer.noMatch', { search })}</p>}
  </div>;
}

// ─── Report tools palette ───────────────────────────────────────────────────

export interface ReportTool { id: string; icon: string; name: string; description: string; disabledReason?: string; onSelect: () => void }

export function ReportToolsPalette({ tools }: { tools: ReportTool[] }) {
  const t = useT(reportDesignerMessages);
  return <ul className="drp-report-tools" aria-label={t('tools.label')}>
    {tools.map(tool => <li key={tool.id}>
      <button type="button" className="drp-report-tool" disabled={!!tool.disabledReason} onClick={tool.onSelect} title={tool.disabledReason ?? tool.description} aria-describedby={`drp-tool-${tool.id}-desc`}>
        <span className="drp-report-tool-icon" aria-hidden="true">{tool.icon}</span>
        <span className="drp-report-tool-text">
          <strong>{tool.name}</strong>
          <small id={`drp-tool-${tool.id}-desc`}>{tool.disabledReason ?? tool.description}</small>
        </span>
      </button>
    </li>)}
  </ul>;
}

// ─── Inspector tabs ─────────────────────────────────────────────────────────

const TABS: { id: InspectorTab }[] = [
  { id: 'columns' },
  { id: 'filters' },
  { id: 'groups' },
  { id: 'page' },
];

export function InspectorTabs({ active, onChange, badges, panels }: { active: InspectorTab; onChange: (tab: InspectorTab) => void; badges: Partial<Record<InspectorTab, string>>; panels: Record<InspectorTab, ReactNode> }) {
  const t = useT(reportDesignerMessages);
  const baseId = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  function onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const index = TABS.findIndex(tab => tab.id === active);
    const next = event.key === 'ArrowRight' ? (index + 1) % TABS.length : event.key === 'ArrowLeft' ? (index - 1 + TABS.length) % TABS.length : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    const tab = TABS[next]!;
    onChange(tab.id);
    refs.current[tab.id]?.focus();
  }
  return <div className="drp-inspector-tabs">
    <div role="tablist" aria-label={t('tabs.label')} className="drp-tablist">
      {TABS.map(tab => <button
        key={tab.id}
        ref={element => { refs.current[tab.id] = element; }}
        type="button"
        role="tab"
        id={`${baseId}-${tab.id}-tab`}
        aria-controls={`${baseId}-${tab.id}-panel`}
        aria-selected={active === tab.id}
        tabIndex={active === tab.id ? 0 : -1}
        className={`drp-tab${active === tab.id ? ' active' : ''}`}
        onClick={() => onChange(tab.id)}
        onKeyDown={onKeyDown}
      >
        {t(`tab.${tab.id}`)}{badges[tab.id] && <span className="drp-tab-badge">{badges[tab.id]}</span>}
      </button>)}
    </div>
    {TABS.map(tab => <div key={tab.id} role="tabpanel" id={`${baseId}-${tab.id}-panel`} aria-labelledby={`${baseId}-${tab.id}-tab`} hidden={active !== tab.id} className="drp-tabpanel">
      {panels[tab.id]}
    </div>)}
  </div>;
}

// ─── Columns panel ──────────────────────────────────────────────────────────

export interface ColumnsPanelProps {
  dataset: DatasetDefinition | undefined;
  columns: ReportColumn[];
  measures: SelectedMeasure[];
  sort: QuerySort[];
  formats: ReportColumnFormat[];
  disabled: boolean;
  onMove: (column: ReportColumn, toIndex: number) => void;
  onRemove: (column: ReportColumn) => void;
  onAggregation: (measureIndex: number, aggregation: Aggregation) => void;
  onCycleSort: (column: ReportColumn) => void;
  onFormat: (columnId: string, format: string) => void;
  onFormatPatch: (columnId: string, patch: Partial<ReportColumnFormat>) => void;
  onDropField: (fieldId: string) => void;
}

function isFieldDrag(event: DragEvent) {
  return Array.from(event.dataTransfer.types).includes(FIELD_DRAG_TYPE);
}

export function useFieldDrop(onDropField: (fieldId: string) => void, disabled: boolean) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (event: DragEvent) => {
        if (disabled || !isFieldDrag(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        if (!over) setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent) => {
        setOver(false);
        if (disabled || !isFieldDrag(event)) return;
        event.preventDefault();
        const fieldId = event.dataTransfer.getData(FIELD_DRAG_TYPE);
        if (fieldId) onDropField(fieldId);
      },
    },
  };
}

export function ColumnsPanel(props: ColumnsPanelProps) {
  const { columns, disabled } = props;
  const t = useT(reportDesignerMessages);
  const drop = useFieldDrop(props.onDropField, disabled);
  const [dragColumn, setDragColumn] = useState<string | null>(null);
  const sections: { role: ReportColumn['role']; title: string; empty: string }[] = [
    { role: 'dimension', title: t('columns.sectionDimension'), empty: t('columns.emptyDimension') },
    { role: 'measure', title: t('columns.sectionMeasure'), empty: t('columns.emptyMeasure') },
  ];
  return <div className={`drp-columns-panel${drop.over ? ' drp-drop-active' : ''}`} {...drop.handlers}>
    <p className="drp-settings-help">{t('columns.help')}</p>
    {sections.map(section => {
      const items = columns.filter(column => column.role === section.role);
      return <section key={section.role} className="drp-column-section" aria-label={section.title}>
        <h3 className="drp-column-section-title">{section.title} <span>{items.length}</span></h3>
        {!items.length && <p className="drp-column-empty">{section.empty}</p>}
        <ol className="drp-column-list">
          {items.map((column, position) => <ColumnRow
            key={column.id}
            {...props}
            column={column}
            position={position}
            count={items.length}
            dragging={dragColumn === column.id}
            onDragColumn={setDragColumn}
            dragColumn={dragColumn}
            t={t}
          />)}
        </ol>
      </section>;
    })}
    <div className="drp-drop-hint" aria-hidden="true">{t('columns.dropHint')}</div>
  </div>;
}

type ColumnFormatOption = 'default' | 'number' | 'currency' | 'date';

function ColumnRow(props: ColumnsPanelProps & { column: ReportColumn; position: number; count: number; dragging: boolean; dragColumn: string | null; onDragColumn: (id: string | null) => void; t: DesignerT }) {
  const { column, position, count, disabled, dataset, measures, sort, formats, t } = props;
  const field = dataset?.fields.find(item => item.id === column.fieldId);
  const sortIndex = sort.findIndex(item => item.field === column.id);
  const sortEntry = sortIndex >= 0 ? sort[sortIndex] : undefined;
  const sortLabel = t(sortEntry ? (sortEntry.direction === 'asc' ? 'columns.sortAsc' : 'columns.sortDesc') : 'columns.sortNone');
  const format = formats.find(item => item.columnId === column.id);
  const applicable: ColumnFormatOption[] = column.dataType === 'date' ? ['default', 'date'] : column.dataType === 'decimal' || column.dataType === 'integer' ? ['default', 'number', 'currency'] : ['default'];
  const measure = column.role === 'measure' ? measures[column.index] : undefined;
  return <li
    className={`drp-column-row${props.dragging ? ' dragging' : ''}`}
    draggable={!disabled}
    onDragStart={event => { event.dataTransfer.setData(COLUMN_DRAG_TYPE, column.id); event.dataTransfer.effectAllowed = 'move'; props.onDragColumn(column.id); }}
    onDragEnd={() => props.onDragColumn(null)}
    onDragOver={event => {
      if (!props.dragColumn || !Array.from(event.dataTransfer.types).includes(COLUMN_DRAG_TYPE)) return;
      event.preventDefault();
      event.stopPropagation();
    }}
    onDrop={event => {
      const from = event.dataTransfer.getData(COLUMN_DRAG_TYPE);
      if (!from) return;
      event.preventDefault();
      event.stopPropagation();
      props.onDragColumn(null);
      if (from !== column.id) {
        const source = props.columns.find(item => item.id === from);
        if (source && source.role === column.role) props.onMove(source, position);
      }
    }}
  >
    <div className="drp-column-main">
      <span className="drp-drag-handle" aria-hidden="true" title={t('columns.dragHandle')}>⠿</span>
      <div className="drp-column-name">
        <strong>{field?.label ?? column.label}</strong>
        <FieldTypeChip dataType={column.dataType} />
      </div>
      <div className="drp-column-actions">
        <button type="button" className="drp-icon-button" aria-label={t('columns.moveUpNamed', { label: column.label })} title={t('columns.moveUp')} disabled={disabled || position === 0} onClick={() => props.onMove(column, position - 1)}>↑</button>
        <button type="button" className="drp-icon-button" aria-label={t('columns.moveDownNamed', { label: column.label })} title={t('columns.moveDown')} disabled={disabled || position === count - 1} onClick={() => props.onMove(column, position + 1)}>↓</button>
        <button
          type="button"
          className={`drp-icon-button${sortEntry ? ' active' : ''}`}
          aria-label={t('columns.sortNamed', { label: column.label, state: sortLabel })}
          title={column.sortable ? t('columns.sortTitle', { state: sortLabel }) : t('columns.sortDisabled')}
          disabled={disabled || !column.sortable}
          onClick={() => props.onCycleSort(column)}
        >
          {sortEntry ? `${sortEntry.direction === 'asc' ? '▲' : '▼'}${sort.length > 1 ? sortIndex + 1 : ''}` : '⇅'}
        </button>
        <button type="button" className="drp-icon-button drp-icon-danger" aria-label={t('columns.removeNamed', { label: column.label })} title={t('columns.removeTitle')} disabled={disabled} onClick={() => props.onRemove(column)}>✕</button>
      </div>
    </div>
    <div className="drp-column-settings">
      {measure && field && <label className="drp-mini-field">
        <span>{t('columns.summarize')}</span>
        <OptionSelect className="drp-input drp-input-compact" aria-label={t('columns.summaryFor', { label: field.label })} value={measure.aggregation} disabled={disabled} onChange={event => props.onAggregation(column.index, event.target.value as Aggregation)}>
          {field.allowedAggregations.map(aggregation => <option key={aggregation} value={aggregation}>{t(`aggregation.${aggregation}`)}</option>)}
        </OptionSelect>
      </label>}
      {applicable.length > 1 && <label className="drp-mini-field">
        <span>{t('columns.format')}</span>
        <OptionSelect className="drp-input drp-input-compact" aria-label={t('columns.formatFor', { label: column.label })} value={format?.format ?? 'default'} disabled={disabled} onChange={event => props.onFormat(column.id, event.target.value)}>
          {applicable.map(value => <option value={value} key={value}>{t(`format.${value}`)}</option>)}
        </OptionSelect>
      </label>}
      {format && (format.format === 'number' || format.format === 'currency') && <label className="drp-mini-field">
        <span>{t('columns.decimals')}</span>
        <OptionSelect className="drp-input drp-input-compact" aria-label={t('columns.decimalsFor', { label: column.label })} value={format.decimalPlaces ?? 2} disabled={disabled} onChange={event => props.onFormatPatch(column.id, { decimalPlaces: Number(event.target.value) })}>
          {[0, 1, 2, 3, 4].map(value => <option value={value} key={value}>{value}</option>)}
        </OptionSelect>
      </label>}
      {format?.format === 'currency' && <label className="drp-mini-field">
        <span>{t('columns.currency')}</span>
        <OptionSelect className="drp-input drp-input-compact" aria-label={t('columns.currencyFor', { label: column.label })} value={format.currencyCode ?? 'USD'} disabled={disabled} onChange={event => {
          const currencyCode = CURRENCIES.find(value => value === event.target.value);
          if (currencyCode) props.onFormatPatch(column.id, { currencyCode });
        }}>
          {CURRENCIES.map(value => <option value={value} key={value}>{value}</option>)}
        </OptionSelect>
      </label>}
    </div>
  </li>;
}

// ─── Filter & sort panel ────────────────────────────────────────────────────

export interface FiltersPanelProps {
  dataset: DatasetDefinition | undefined;
  drafts: FilterDraft[];
  sort: QuerySort[];
  columns: ReportColumn[];
  limit: number;
  disabled: boolean;
  onDrafts: (drafts: FilterDraft[]) => void;
  onSort: (sort: QuerySort[]) => void;
  onLimit: (limit: number) => void;
}

export function FiltersPanel({ dataset, drafts, sort, columns, limit, disabled, onDrafts, onSort, onLimit }: FiltersPanelProps) {
  const t = useT(reportDesignerMessages);
  const filterable = dataset?.fields.filter(field => field.filterable) ?? [];
  function update(id: string, patch: Partial<FilterDraft>) {
    onDrafts(drafts.map(draft => draft.id === id ? { ...draft, ...patch } : draft));
  }
  function add() {
    const field = filterable[0];
    if (!field) return;
    onDrafts([...drafts, { id: newDraftId(), field: field.id, op: 'eq', value: '' }]);
  }
  const limits: number[] = ROW_LIMITS.includes(limit as typeof ROW_LIMITS[number]) ? [...ROW_LIMITS] : [...ROW_LIMITS, limit].sort((a, b) => a - b);
  return <div className="drp-filters-panel">
    <fieldset className="drp-settings-group">
      <legend>{t('filters.legend')}</legend>
      <p className="drp-settings-help">{t('filters.help')}</p>
      {!filterable.length && <p className="drp-settings-help">{t('filters.noneAvailable')}</p>}
      <div className="drp-filter-list">
        {drafts.map((draft, index) => {
          const field = dataset?.fields.find(item => item.id === draft.field);
          const dataType = field?.dataType ?? 'string';
          const { error } = draftToFilter(draft, dataset, t.locale);
          const errorId = `${draft.id}-error`;
          const number = index + 1;
          return <div key={draft.id} className={`drp-filter-row${error ? ' invalid' : ''}`} role="group" aria-label={t('filters.rowLabel', { number })}>
            <OptionSelect className="drp-input drp-input-compact" aria-label={t('filters.fieldLabel', { number })} value={draft.field} disabled={disabled} onChange={event => update(draft.id, { field: event.target.value, op: 'eq', value: '' })}>
              {!field && <option value={draft.field}>{t('filters.unavailableField')}</option>}
              {filterable.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </OptionSelect>
            <OptionSelect className="drp-input drp-input-compact" aria-label={t('filters.conditionLabel', { number })} value={draft.op} disabled={disabled} onChange={event => update(draft.id, { op: event.target.value as FilterOp })}>
              {operatorsFor(dataType).map(op => <option key={op} value={op}>{t(operatorLabelKey(op, dataType))}</option>)}
            </OptionSelect>
            {draft.op !== 'isNull' && <input
              className="drp-input drp-input-compact"
              aria-label={t('filters.valueLabel', { number })}
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
              type={dataType === 'date' && draft.op !== 'in' ? 'date' : 'text'}
              inputMode={(dataType === 'decimal' || dataType === 'integer') ? 'decimal' : undefined}
              placeholder={t(draft.op === 'in' ? 'filters.placeholderList' : dataType === 'string' ? 'filters.placeholderText' : dataType === 'date' ? 'filters.placeholderDate' : 'filters.placeholderNumber')}
              value={draft.value}
              disabled={disabled}
              onChange={event => update(draft.id, { value: event.target.value })}
            />}
            <button type="button" className="drp-icon-button drp-icon-danger" aria-label={t('filters.removeNamed', { number })} title={t('filters.removeTitle')} disabled={disabled} onClick={() => onDrafts(drafts.filter(item => item.id !== draft.id))}>✕</button>
            {error && <small id={errorId} className="drp-filter-error">{t('filters.notApplied', { error })}</small>}
          </div>;
        })}
      </div>
      <button type="button" className="drp-button drp-button-small" disabled={disabled || !filterable.length || drafts.length >= 50} onClick={add}>{t('filters.add')}</button>
    </fieldset>

    <fieldset className="drp-settings-group">
      <legend>{t('sort.legend')}</legend>
      {!sort.length && <p className="drp-settings-help">{t('sort.help')}</p>}
      <ol className="drp-sort-list">
        {sort.map((entry, index) => {
          const column = columns.find(item => item.id === entry.field);
          const label = column?.label ?? entry.field;
          return <li key={entry.field} className="drp-sort-row">
            <span className="drp-sort-priority">{index + 1}</span>
            <span className="drp-sort-name">{label}</span>
            <OptionSelect className="drp-input drp-input-compact" aria-label={t('sort.directionFor', { label })} value={entry.direction} disabled={disabled} onChange={event => onSort(sort.map(item => item.field === entry.field ? { ...item, direction: event.target.value as QuerySort['direction'] } : item))}>
              <option value="asc">{t('sort.ascending')}</option>
              <option value="desc">{t('sort.descending')}</option>
            </OptionSelect>
            <button type="button" className="drp-icon-button" aria-label={t('sort.earlier', { label })} disabled={disabled || index === 0} onClick={() => { const next = [...sort]; next.splice(index - 1, 0, next.splice(index, 1)[0]!); onSort(next); }}>↑</button>
            <button type="button" className="drp-icon-button drp-icon-danger" aria-label={t('sort.stop', { label })} disabled={disabled} onClick={() => onSort(sort.filter(item => item.field !== entry.field))}>✕</button>
          </li>;
        })}
      </ol>
    </fieldset>

    <fieldset className="drp-settings-group">
      <legend>{t('rows.legend')}</legend>
      <label className="drp-inline-label">
        {t('rows.max')}
        <OptionSelect aria-label={t('rows.limitLabel')} className="drp-input" value={limit} disabled={disabled} onChange={event => onLimit(Number(event.target.value))}>
          {limits.map(value => <option key={value} value={value}>{value === 500 ? t('rows.limitMax', { value }) : value}</option>)}
        </OptionSelect>
      </label>
      <p className="drp-settings-help">{t('rows.help')}</p>
    </fieldset>
  </div>;
}

// ─── Page panel ─────────────────────────────────────────────────────────────

export function PagePanel({ page, disabled, onPage, onEditHeader, onEditFooter }: { page: ReportPageV2; disabled: boolean; onPage: (patch: Partial<ReportPageV2>) => void; onEditHeader: () => void; onEditFooter: () => void }) {
  const t = useT(reportDesignerMessages);
  const margins = page.marginsMm;
  const uniform = margins.topMm === margins.rightMm && margins.rightMm === margins.bottomMm && margins.bottomMm === margins.leftMm ? margins.topMm : null;
  return <div className="drp-page-panel">
    <fieldset className="drp-settings-group">
      <legend>{t('page.paper')}</legend>
      <label className="drp-inline-label">
        {t('page.orientation')}
        <OptionSelect aria-label={t('page.orientation')} className="drp-input" value={page.orientation} disabled={disabled} onChange={event => onPage({ orientation: event.target.value as ReportPageV2['orientation'] })}>
          <option value="portrait">{t('page.portrait')}</option>
          <option value="landscape">{t('page.landscape')}</option>
        </OptionSelect>
      </label>
      <span className="drp-mini-heading">{t('page.margins')}</span>
      <div className="drp-segmented" role="group" aria-label={t('page.marginPresets')}>
        {MARGIN_PRESETS.map(preset => <button key={preset.id} type="button" aria-pressed={uniform === preset.mm} className={uniform === preset.mm ? 'active' : ''} disabled={disabled} onClick={() => onPage({ marginsMm: { topMm: preset.mm, rightMm: preset.mm, bottomMm: preset.mm, leftMm: preset.mm } })}>
          {t(`preset.${preset.id}`)}<small>{t('page.marginMm', { mm: preset.mm })}</small>
        </button>)}
      </div>
      <div className="drp-margin-grid">
        {(['topMm', 'rightMm', 'bottomMm', 'leftMm'] as const).map(margin => <label key={margin} className="drp-margin-input">
          {t(`side.${margin}`)}
          <input aria-label={t(`side.${margin}.aria`)} type="number" min={5} max={40} step={1} value={margins[margin]} disabled={disabled} onChange={event => {
            const value = Number(event.target.value);
            if (Number.isInteger(value) && value >= 5 && value <= 40) onPage({ marginsMm: { ...margins, [margin]: value } });
          }} />
        </label>)}
      </div>
      <p className="drp-settings-help">{t('page.marginRange')}</p>
    </fieldset>
    <fieldset className="drp-settings-group">
      <legend>{t('page.headerFooter')}</legend>
      <p className="drp-settings-help">{t('page.headerFooterHelp')}</p>
      <div className="drp-button-row">
        <button type="button" className="drp-button drp-button-small" disabled={disabled} onClick={onEditHeader}>{t(page.header ? 'page.editHeader' : 'page.addHeader')}</button>
        <button type="button" className="drp-button drp-button-small" disabled={disabled} onClick={onEditFooter}>{t(page.footer ? 'page.editFooter' : 'page.addFooter')}</button>
      </div>
      <label className="drp-check-label">
        <input type="checkbox" checked={page.showPageNumber} disabled={disabled} onChange={event => onPage({ showPageNumber: event.target.checked })} />
        {t('page.showPageNumber')}
      </label>
    </fieldset>
  </div>;
}

// ─── Progress stepper ───────────────────────────────────────────────────────

export interface DesignStep { id: string; label: string; done: boolean; hint: string }

export function DesignProgress({ steps, completeMessage, action }: { steps: DesignStep[]; completeMessage: string; action?: ReactNode }) {
  const t = useT(reportDesignerMessages);
  const current = steps.find(step => !step.done);
  const doneCount = steps.filter(step => step.done).length;
  return <nav className="drp-design-progress" aria-label={t('progress.label', { done: doneCount, total: steps.length })}>
    <ol>
      {steps.map((step, index) => <li key={step.id} className={step.done ? 'done' : step === current ? 'current' : ''} aria-current={step === current ? 'step' : undefined}>
        <span className="drp-progress-dot" aria-hidden="true">{step.done ? '✓' : index + 1}</span>
        <span>{step.label}<span className="drp-sr-only">{step.done ? ` ${t('progress.doneState')}` : step === current ? ` ${t('progress.nextState')}` : ''}</span></span>
      </li>)}
    </ol>
    <p className="drp-progress-hint" role="status">{current ? current.hint : completeMessage}{action}</p>
  </nav>;
}

// ─── Publish readiness dialog ───────────────────────────────────────────────

export interface ReadinessItem { id: string; label: string; detail: string; state: 'ok' | 'warning' | 'blocked' }

export function PublishDialog({ items, busy, onConfirm, onClose, returnFocus }: { items: ReadinessItem[]; busy: boolean; onConfirm: () => void; onClose: () => void; returnFocus: RefObject<HTMLElement | null> }) {
  const t = useT(reportDesignerMessages);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const blocked = items.some(item => item.state === 'blocked');
  useEffect(() => {
    const target = returnFocus.current;
    (blocked ? dialogRef.current?.querySelector<HTMLButtonElement>('button') : confirmRef.current)?.focus();
    return () => { target?.focus(); };
    // Focus once when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []);
    if (!focusable.length) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  return <div className="drp-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div ref={dialogRef} className="drp-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <h2 id={titleId}>{t('publish.title')}</h2>
      <p className="drp-dialog-lead">{t('publish.lead')}</p>
      <ul className="drp-readiness-list">
        {items.map(item => <li key={item.id} className={`drp-readiness-${item.state}`}>
          <span className="drp-readiness-icon" aria-hidden="true">{item.state === 'ok' ? '✓' : item.state === 'warning' ? '!' : '✕'}</span>
          <span><strong>{item.label}</strong><small>{item.detail}</small></span>
          <span className="drp-sr-only">{t(item.state === 'ok' ? 'publish.stateOk' : item.state === 'warning' ? 'publish.stateWarning' : 'publish.stateBlocked')}</span>
        </li>)}
      </ul>
      <div className="drp-dialog-actions">
        <button type="button" className="drp-button drp-button-small" disabled={busy} onClick={onClose}>{t('publish.keepEditing')}</button>
        <button ref={confirmRef} type="button" className="drp-button drp-button-small drp-button-primary" disabled={busy || blocked} onClick={onConfirm}>{t(busy ? 'publish.publishing' : 'publish.publishNow')}</button>
      </div>
    </div>
  </div>;
}
