import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { OptionSelect } from './ui';
import { translate, useT, type DrpLocale, type MessageKey, type Params, type Translate } from './i18n/core';
import { reportDesignerMessages } from './i18n/messages/reportDesigner';
import type { CSSProperties, DragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from 'react';
import type { Aggregation, DatasetDefinition, DatasetField, DataType, QueryFilter, QuerySort, ReportColumnFormat, ReportCurrencyCode, ReportPageV2, ReportPaperSize } from '@drp/contracts';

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
export const COLUMN_DRAG_TYPE = 'application/x-drp-column';

/**
 * The field being dragged from the explorer. It lives outside React state on purpose: only the
 * few drop targets that highlight subscribe to it, so starting a drag no longer re-renders the
 * whole designer (field list, inspector and a preview of up to 500 rows).
 */
export type DraggedField = Pick<DatasetField, 'id' | 'role'>;
let activeDraggedField: DraggedField | null = null;
const dragListeners = new Set<() => void>();
function subscribeDraggedField(listener: () => void) { dragListeners.add(listener); return () => { dragListeners.delete(listener); }; }
export function getActiveDraggedField(): DraggedField | null { return activeDraggedField; }
export function getActiveDraggedFieldId(): string | null { return activeDraggedField?.id ?? null; }
export function setActiveDraggedField(field: DraggedField | null): void {
  if (activeDraggedField === field) return;
  activeDraggedField = field;
  for (const listener of [...dragListeners]) listener();
}
/** Re-renders the caller only when a field drag starts or ends. */
export function useDraggedField(): DraggedField | null {
  return useSyncExternalStore(subscribeDraggedField, getActiveDraggedField, () => null);
}

/** A callback whose identity never changes but always calls the latest `fn`, so memoised children keep equal props. */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => { ref.current = fn; });
  return useCallback((...args: A) => ref.current(...args), []);
}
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

export function FieldTypeChip({ dataType, compact = false }: { dataType: DataType; compact?: boolean }) {
  const t = useT(reportDesignerMessages);
  const glyph = dataType === 'date' ? '📅' : dataType === 'string' ? 'Aa' : '#';
  // Compact keeps only the glyph on screen (narrow lists); the type stays in the row's name and tooltip.
  if (compact) return <span className={`drp-type-chip drp-type-${dataType} drp-type-chip-compact`}><span aria-hidden="true">{glyph}</span><span className="drp-sr-only">{t(`type.${dataType}`)}</span></span>;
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
  /** Called when a field starts or stops being dragged so drop targets can highlight immediately. */
  onFieldDragChange?: (field: DatasetField | null) => void;
  /** `visual` words the explorer for adding fields to the selected dashboard visual. */
  target?: 'report' | 'visual';
}

export const FieldExplorer = memo(function FieldExplorer({ dataset, dimensions, measures, search, disabled, onSearch, onToggle, onFieldDragChange, target = 'report' }: FieldExplorerProps) {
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
            return <li
              key={field.id}
              className="drp-field-li"
              draggable={!disabled}
              onDragStart={event => {
                if (disabled) { event.preventDefault(); return; }
                setActiveDraggedField(field);
                onFieldDragChange?.(field);
                try {
                  event.dataTransfer.setData(FIELD_DRAG_TYPE, field.id);
                  event.dataTransfer.setData('text/plain', field.label);
                  event.dataTransfer.effectAllowed = 'copyMove';
                } catch { /* fallback uses the active dragged field */ }
              }}
              onDragEnd={() => {
                setActiveDraggedField(null);
                onFieldDragChange?.(null);
              }}
            >
              <button
                type="button"
                className={`drp-field-row${added ? ' added' : ''}`}
                aria-pressed={added}
                aria-label={t('explorer.fieldLabel', { label: field.label, type: t(`type.${field.dataType}`) })}
                title={tip}
                disabled={disabled}
                onClick={() => onToggle(field)}
              >
                <span className="drp-field-grip" aria-hidden="true">⠿</span>
                <FieldTypeChip dataType={field.dataType} compact />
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
});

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
  return !!activeDraggedField || Array.from(event.dataTransfer?.types ?? []).includes(FIELD_DRAG_TYPE);
}

export function useFieldDrop(onDropField: (fieldId: string) => void, disabled: boolean) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  return {
    over,
    handlers: {
      onDragEnter: (event: DragEvent) => {
        if (disabled || !isFieldDrag(event)) return;
        event.preventDefault();
        depth.current += 1;
        setOver(true);
      },
      onDragOver: (event: DragEvent) => {
        if (disabled || !isFieldDrag(event)) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        if (!over) setOver(true);
      },
      onDragLeave: (event: DragEvent) => {
        if (disabled) return;
        depth.current = Math.max(0, depth.current - 1);
        const related = event.relatedTarget as Node | null;
        if (depth.current === 0 || (related && !event.currentTarget.contains(related))) {
          depth.current = 0;
          setOver(false);
        }
      },
      onDrop: (event: DragEvent) => {
        depth.current = 0;
        setOver(false);
        if (disabled || !isFieldDrag(event)) return;
        event.preventDefault();
        const fieldId = event.dataTransfer?.getData(FIELD_DRAG_TYPE) || getActiveDraggedFieldId() || '';
        setActiveDraggedField(null);
        if (fieldId) onDropField(fieldId);
      },
    },
  };
}

/**
 * The report page as a field drop target. Its highlight state lives here, so entering or leaving
 * the page while dragging re-renders this wrapper only: `children` is the same element the
 * designer rendered last time, and React skips it.
 */
export function ReportPaperDropZone({ className, style, label, overlay, disabled, onDropField, children }: {
  className: string;
  style?: CSSProperties;
  label: string;
  overlay: string;
  disabled: boolean;
  onDropField: (fieldId: string) => void;
  children: ReactNode;
}) {
  const drop = useFieldDrop(onDropField, disabled);
  const dragged = useDraggedField();
  return <div
    className={`${className}${dragged && !disabled ? ' drp-paper-drag-candidate' : ''}${drop.over ? ' drp-paper-drop' : ''}`}
    role="region"
    aria-label={label}
    style={style}
    {...drop.handlers}
  >
    {children}
    {drop.over && <div className="drp-paper-drop-overlay" aria-hidden="true">{overlay}</div>}
  </div>;
}

// ─── Interactive table builder shelf (direct drag-and-drop above the report table) ──

export interface TableBuilderShelfProps {
  columns: ReportColumn[];
  disabled: boolean;
  onDropField: (fieldId: string, insertIndex?: number) => void;
  onMove: (column: ReportColumn, toIndex: number) => void;
  onRemove: (column: ReportColumn) => void;
  onClearAll?: () => void;
}

const MAX_COMPACT_CHIPS = 4;

export function TableBuilderShelf({ columns, disabled, onDropField, onMove, onRemove, onClearAll }: TableBuilderShelfProps) {
  const t = useT(reportDesignerMessages);
  const draggingField = useDraggedField();
  const [dragColumn, setDragColumn] = useState<string | null>(null);
  const [overZone, setOverZone] = useState<'dimension' | 'measure' | null>(null);
  const [overChipId, setOverChipId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [expandedZones, setExpandedZones] = useState<Record<'dimension' | 'measure', boolean>>({ dimension: false, measure: false });
  const zones: { role: 'dimension' | 'measure'; label: string; placeholder: string }[] = [
    { role: 'dimension', label: t('shelf.rowsLabel'), placeholder: t('shelf.dropRow') },
    { role: 'measure', label: t('shelf.valuesLabel'), placeholder: t('shelf.dropValue') },
  ];
  const rowCount = columns.filter(column => column.role === 'dimension').length;
  const valueCount = columns.length - rowCount;
  const isCollapsed = collapsed && !draggingField;

  function acceptsDrag(event: DragEvent): boolean {
    if (disabled) return false;
    return isFieldDrag(event) || !!dragColumn || Array.from(event.dataTransfer?.types ?? []).includes(COLUMN_DRAG_TYPE);
  }

  return <div className={`drp-table-shelf${draggingField ? ' drp-shelf-dragging' : ''}${isCollapsed ? ' drp-table-shelf-collapsed' : ''}`} role="region" aria-label={t('shelf.label')}>
    <div className="drp-table-shelf-head">
      <span className="drp-table-shelf-tip">
        {columns.length > 0 ? <strong>{t('shelf.summary', { rows: rowCount, values: valueCount })}</strong> : t('shelf.dragTip')}
      </span>
      <div className="drp-table-shelf-actions">
        {columns.length > 0 && onClearAll && (
          <button type="button" className="drp-button-ghost drp-table-shelf-clear" disabled={disabled} onClick={onClearAll}>{t('shelf.clearAll')}</button>
        )}
        <button
          type="button"
          className="drp-button-ghost drp-table-shelf-toggle"
          aria-expanded={!isCollapsed}
          onClick={() => setCollapsed(current => !current)}
        >
          {isCollapsed ? t('shelf.expandShelf') : t('shelf.collapseShelf')}
        </button>
      </div>
    </div>
    {!isCollapsed && <div className="drp-table-shelf-zones">
      {zones.map(zone => {
        const items = columns.filter(column => column.role === zone.role);
        const expanded = expandedZones[zone.role];
        const hasOverflow = items.length > MAX_COMPACT_CHIPS;
        const visibleItems = hasOverflow && !expanded ? items.slice(0, MAX_COMPACT_CHIPS) : items;
        const hiddenCount = items.length - visibleItems.length;
        const matchingDrag = draggingField?.role === zone.role;
        const zoneActive = overZone === zone.role;
        return <div
          key={zone.role}
          className={`drp-shelf-zone${matchingDrag ? ' is-candidate' : ''}${zoneActive ? ' is-over' : ''}${expanded ? ' is-expanded' : ''}`}
          aria-label={zone.label}
          onDragOver={event => {
            if (!acceptsDrag(event)) return;
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = dragColumn ? 'move' : 'copy';
            if (overZone !== zone.role) setOverZone(zone.role);
          }}
          onDragLeave={event => {
            const related = event.relatedTarget as Node | null;
            if (!related || !event.currentTarget.contains(related)) {
              setOverZone(current => current === zone.role ? null : current);
              setOverChipId(null);
            }
          }}
          onDrop={event => {
            setOverZone(null);
            setOverChipId(null);
            if (disabled) return;
            event.preventDefault();
            const movedId = event.dataTransfer?.getData(COLUMN_DRAG_TYPE) || dragColumn || '';
            setDragColumn(null);
            if (movedId) {
              const source = columns.find(item => item.id === movedId);
              if (source && source.role === zone.role && items.length > 0) onMove(source, items.length - 1);
              return;
            }
            const fieldId = event.dataTransfer?.getData(FIELD_DRAG_TYPE) || getActiveDraggedFieldId() || '';
            setActiveDraggedField(null);
            if (fieldId) onDropField(fieldId);
          }}
        >
          <div className="drp-shelf-zone-head">
            <span className="drp-shelf-zone-label">{zone.label} <span className="drp-shelf-zone-count">{items.length}</span></span>
            {hasOverflow && expanded && (
              <button
                type="button"
                className="drp-shelf-zone-toggle"
                onClick={() => setExpandedZones(current => ({ ...current, [zone.role]: false }))}
              >
                {t('shelf.less')}
              </button>
            )}
          </div>
          <div className={`drp-shelf-chips${expanded ? ' is-scrollable' : ''}`}>
            {visibleItems.map((column, position) => <span
              key={column.id}
              className={`drp-shelf-chip drp-shelf-chip-${column.role}${dragColumn === column.id ? ' dragging' : ''}${overChipId === column.id ? ' drop-before' : ''}`}
              draggable={!disabled}
              title={column.label}
              onDragStart={event => {
                if (disabled) { event.preventDefault(); return; }
                setDragColumn(column.id);
                try {
                  event.dataTransfer.setData(COLUMN_DRAG_TYPE, column.id);
                  event.dataTransfer.effectAllowed = 'move';
                } catch { /* fallback uses dragColumn */ }
              }}
              onDragEnd={() => { setDragColumn(null); setOverZone(null); setOverChipId(null); }}
              onDragOver={event => {
                if (!acceptsDrag(event)) return;
                event.preventDefault();
                event.stopPropagation();
                if (overChipId !== column.id) setOverChipId(column.id);
                if (overZone !== zone.role) setOverZone(zone.role);
              }}
              onDrop={event => {
                event.preventDefault();
                event.stopPropagation();
                setOverZone(null);
                setOverChipId(null);
                if (disabled) return;
                const movedId = event.dataTransfer?.getData(COLUMN_DRAG_TYPE) || dragColumn || '';
                setDragColumn(null);
                if (movedId) {
                  if (movedId !== column.id) {
                    const source = columns.find(item => item.id === movedId);
                    if (source && source.role === column.role) onMove(source, position);
                  }
                  return;
                }
                const fieldId = event.dataTransfer?.getData(FIELD_DRAG_TYPE) || getActiveDraggedFieldId() || '';
                setActiveDraggedField(null);
                if (fieldId) onDropField(fieldId, position);
              }}
            >
              <span className="drp-shelf-chip-grip" aria-hidden="true">⠿</span>
              <span className="drp-shelf-chip-text">{column.label}</span>
              <button
                type="button"
                className="drp-shelf-chip-remove"
                aria-label={t('shelf.removeChip', { label: column.label })}
                title={t('columns.removeTitle')}
                disabled={disabled}
                onClick={() => onRemove(column)}
              >✕</button>
            </span>)}
            {hiddenCount > 0 && (
              <button
                type="button"
                className="drp-shelf-more-btn"
                aria-expanded={false}
                aria-label={t('shelf.expandAll', { count: items.length })}
                onClick={() => setExpandedZones(current => ({ ...current, [zone.role]: true }))}
              >
                {t('shelf.more', { count: hiddenCount })}
              </button>
            )}
            {items.length === 0 && <span className="drp-shelf-drop-slot" aria-hidden="true">{zone.placeholder}</span>}
            {items.length > 0 && draggingField && <span className="drp-shelf-drop-slot" aria-hidden="true">{t('shelf.dropMore')}</span>}
          </div>
        </div>;
      })}
    </div>}
  </div>;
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
        <strong title={field?.label ?? column.label}>{field?.label ?? column.label}</strong>
      </div>
      <button type="button" className="drp-icon-button drp-icon-danger" aria-label={t('columns.removeNamed', { label: column.label })} title={t('columns.removeTitle')} disabled={disabled} onClick={() => props.onRemove(column)}>✕</button>
    </div>
    <div className="drp-column-tools">
      <FieldTypeChip dataType={column.dataType} />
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

// ─── Page setup ─────────────────────────────────────────────────────────────

/** ADR-036: portrait width × height in millimetres of each preset paper size. */
export const PAPER_SIZES: Record<Exclude<ReportPaperSize, 'custom'>, { widthMm: number; heightMm: number }> = {
  A4: { widthMm: 210, heightMm: 297 },
  A3: { widthMm: 297, heightMm: 420 },
  A5: { widthMm: 148, heightMm: 210 },
  Letter: { widthMm: 215.9, heightMm: 279.4 },
  Legal: { widthMm: 215.9, heightMm: 355.6 },
};
export const PAPER_SIZE_IDS: readonly ReportPaperSize[] = ['A4', 'A3', 'A5', 'Letter', 'Legal', 'custom'];
export const CUSTOM_PAGE_MM = { min: 100, max: 600 } as const;
export const MARGIN_MM = { min: 5, max: 40 } as const;
export type MeasureUnit = 'mm' | 'in';

/** The page as printed (after orientation), in millimetres. */
export function pageDimensionsMm(page: Pick<ReportPageV2, 'size' | 'orientation' | 'widthMm' | 'heightMm'>): { widthMm: number; heightMm: number } {
  const base = page.size === 'custom' && page.widthMm && page.heightMm
    ? { widthMm: page.widthMm, heightMm: page.heightMm }
    : PAPER_SIZES[page.size === 'custom' ? 'A4' : page.size] ?? PAPER_SIZES.A4;
  return page.orientation === 'landscape' ? { widthMm: base.heightMm, heightMm: base.widthMm } : base;
}

/** Custom dimensions belong to a custom page only (ADR-036); drops them from a preset page. */
export function normalizePage(page: ReportPageV2): ReportPageV2 {
  if (page.size === 'custom') return page;
  const { widthMm: _width, heightMm: _height, ...rest } = page;
  return rest;
}

/** Switches paper size: a custom page starts from the current size; a preset drops custom dimensions. */
export function withPaperSize(page: ReportPageV2, size: ReportPaperSize): ReportPageV2 {
  const rest = normalizePage({ ...page, size: 'A4' });
  if (size !== 'custom') return { ...rest, size };
  const current = page.size === 'custom' && page.widthMm && page.heightMm ? { widthMm: page.widthMm, heightMm: page.heightMm } : PAPER_SIZES[page.size === 'custom' ? 'A4' : page.size];
  const clamp = (mm: number) => Math.min(CUSTOM_PAGE_MM.max, Math.max(CUSTOM_PAGE_MM.min, Math.round(mm)));
  return { ...rest, size, widthMm: clamp(current.widthMm), heightMm: clamp(current.heightMm) };
}

function formatMeasure(mm: number, unit: MeasureUnit): string {
  if (unit === 'mm') return String(Math.round(mm * 10) / 10);
  return String(Math.round((mm / 25.4) * 100) / 100);
}
function parseMeasure(text: string, unit: MeasureUnit): number | null {
  const trimmed = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return unit === 'mm' ? Math.round(value) : Math.round(value * 25.4);
}

const UNIT_STORAGE_KEY = 'drp:report-page-unit';
/** The unit the designer shows measures in. Display only: the report always stores whole millimetres. */
export function useMeasureUnit(): [MeasureUnit, (unit: MeasureUnit) => void] {
  const [unit, setUnit] = useState<MeasureUnit>(() => {
    try { return window.localStorage.getItem(UNIT_STORAGE_KEY) === 'in' ? 'in' : 'mm'; } catch { return 'mm'; }
  });
  const change = useCallback((next: MeasureUnit) => {
    setUnit(next);
    try { window.localStorage.setItem(UNIT_STORAGE_KEY, next); } catch { /* preference only */ }
  }, []);
  return [unit, change];
}

/**
 * A length input in the chosen unit. It commits whole millimetres within range as the person
 * types; anything else stays in the box with an error and is reverted on blur.
 */
function MeasureInput({ label, ariaLabel, valueMm, unit, minMm, maxMm, disabled, readOnly, onCommit, t }: {
  label: string; ariaLabel: string; valueMm: number; unit: MeasureUnit; minMm: number; maxMm: number;
  disabled: boolean; readOnly?: boolean; onCommit: (mm: number) => void; t: DesignerT;
}) {
  const errorId = useId();
  const [text, setText] = useState(() => formatMeasure(valueMm, unit));
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    // Keep what the person typed when it already means this value (e.g. "1.50" in).
    setText(current => parseMeasure(current, unit) === Math.round(valueMm) && !readOnly ? current : formatMeasure(valueMm, unit));
    setInvalid(false);
  }, [valueMm, unit, readOnly]);
  const range = t('page.outOfRange', {
    min: t('page.measure', { value: formatMeasure(minMm, unit), unit: t(`unit.${unit}.short`) }),
    max: t('page.measure', { value: formatMeasure(maxMm, unit), unit: t(`unit.${unit}.short`) }),
  });
  return <label className="drp-margin-input">
    {label}
    <input
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? errorId : undefined}
      type="number"
      inputMode="decimal"
      min={unit === 'mm' ? minMm : Number(formatMeasure(minMm, unit))}
      max={unit === 'mm' ? maxMm : Number(formatMeasure(maxMm, unit))}
      step={unit === 'mm' ? 1 : 0.01}
      value={text}
      disabled={disabled}
      readOnly={readOnly}
      onChange={event => {
        setText(event.target.value);
        const mm = parseMeasure(event.target.value, unit);
        const ok = mm !== null && mm >= minMm && mm <= maxMm;
        setInvalid(!ok);
        if (ok && mm !== Math.round(valueMm)) onCommit(mm);
      }}
      onBlur={() => { if (invalid) { setText(formatMeasure(valueMm, unit)); setInvalid(false); } }}
    />
    {invalid && <small id={errorId} className="drp-filter-error">{range}</small>}
  </label>;
}

/** Paper size, orientation and margins. Shared by the Page tab (live) and the Page setup dialog (on OK). */
export function PageSetupFields({ page, unit, onUnit, disabled, onChange }: {
  page: ReportPageV2; unit: MeasureUnit; onUnit: (unit: MeasureUnit) => void; disabled: boolean; onChange: (page: ReportPageV2) => void;
}) {
  const t = useT(reportDesignerMessages);
  const short = t(`unit.${unit}.short`);
  const measure = (mm: number) => t('page.measure', { value: formatMeasure(mm, unit), unit: short });
  const margins = page.marginsMm;
  const uniform = margins.topMm === margins.rightMm && margins.rightMm === margins.bottomMm && margins.bottomMm === margins.leftMm ? margins.topMm : null;
  const custom = page.size === 'custom';
  const shown = pageDimensionsMm(page);
  const landscape = page.orientation === 'landscape';
  // Width and height are shown as printed; on a landscape custom page they map to the stored height and width.
  const setDimension = (side: 'width' | 'height', mm: number) => {
    const stored = (side === 'width') !== landscape ? 'widthMm' : 'heightMm';
    onChange({ ...page, [stored]: mm });
  };
  return <div className="drp-page-setup">
    <div className="drp-page-setup-row">
      <span className="drp-mini-heading">{t('page.units')}</span>
      <div className="drp-segmented drp-segmented-compact" role="group" aria-label={t('page.units')}>
        {(['mm', 'in'] as const).map(value => <button key={value} type="button" aria-pressed={unit === value} className={unit === value ? 'active' : ''} onClick={() => onUnit(value)}>{t(`unit.${value}`)}</button>)}
      </div>
    </div>
    <label className="drp-inline-label">
      {t('page.size')}
      <OptionSelect aria-label={t('page.size')} className="drp-input" value={page.size} disabled={disabled} onChange={event => onChange(withPaperSize(page, event.target.value as ReportPaperSize))}>
        {PAPER_SIZE_IDS.map(size => <option key={size} value={size}>{size === 'custom'
          ? t('page.size.custom')
          : t('page.sizeOption', { name: t(`page.size.${size}`), width: formatMeasure(PAPER_SIZES[size].widthMm, unit), height: measure(PAPER_SIZES[size].heightMm) })}</option>)}
      </OptionSelect>
    </label>
    <div className="drp-margin-grid drp-page-dimensions">
      <MeasureInput label={t('page.width')} ariaLabel={t('page.widthAria', { unit: short })} valueMm={shown.widthMm} unit={unit} minMm={CUSTOM_PAGE_MM.min} maxMm={CUSTOM_PAGE_MM.max} disabled={disabled} readOnly={!custom} onCommit={mm => setDimension('width', mm)} t={t} />
      <MeasureInput label={t('page.height')} ariaLabel={t('page.heightAria', { unit: short })} valueMm={shown.heightMm} unit={unit} minMm={CUSTOM_PAGE_MM.min} maxMm={CUSTOM_PAGE_MM.max} disabled={disabled} readOnly={!custom} onCommit={mm => setDimension('height', mm)} t={t} />
    </div>
    {custom && <p className="drp-settings-help">{t('page.customRange', { min: measure(CUSTOM_PAGE_MM.min), max: measure(CUSTOM_PAGE_MM.max) })} {t('page.excelCustom')}</p>}
    <span className="drp-mini-heading">{t('page.orientation')}</span>
    <div className="drp-orientation-picker" role="group" aria-label={t('page.orientation')}>
      {(['portrait', 'landscape'] as const).map(orientation => <button key={orientation} type="button" aria-pressed={page.orientation === orientation} className={`drp-orientation-option${page.orientation === orientation ? ' active' : ''}`} disabled={disabled} onClick={() => onChange({ ...page, orientation })}>
        <span className={`drp-orientation-glyph drp-orientation-glyph-${orientation}`} aria-hidden="true">A</span>
        {t(`page.${orientation}`)}
      </button>)}
    </div>
    <span className="drp-mini-heading">{t('page.margins')}</span>
    <div className="drp-segmented" role="group" aria-label={t('page.marginPresets')}>
      {MARGIN_PRESETS.map(preset => <button key={preset.id} type="button" aria-pressed={uniform === preset.mm} className={uniform === preset.mm ? 'active' : ''} disabled={disabled} onClick={() => onChange({ ...page, marginsMm: { topMm: preset.mm, rightMm: preset.mm, bottomMm: preset.mm, leftMm: preset.mm } })}>
        {t(`preset.${preset.id}`)}<small>{measure(preset.mm)}</small>
      </button>)}
    </div>
    <div className="drp-margin-grid">
      {(['topMm', 'rightMm', 'bottomMm', 'leftMm'] as const).map(margin => <MeasureInput
        key={margin}
        label={t(`side.${margin}`)}
        ariaLabel={t(`side.${margin}.aria`, { unit: short })}
        valueMm={margins[margin]}
        unit={unit}
        minMm={MARGIN_MM.min}
        maxMm={MARGIN_MM.max}
        disabled={disabled}
        onCommit={mm => onChange({ ...page, marginsMm: { ...margins, [margin]: mm } })}
        t={t}
      />)}
    </div>
    <p className="drp-settings-help">{t('page.marginRange', { min: measure(MARGIN_MM.min), max: measure(MARGIN_MM.max) })}</p>
  </div>;
}

/** "A4 · Portrait", for the toolbar button that opens Page setup. */
export function pageSummary(page: ReportPageV2, t: DesignerT): string {
  return t('page.summary', { name: t(`page.size.${page.size}`), orientation: t(`page.${page.orientation}`) });
}

export function PagePanel({ page, disabled, onPage, onEditHeader, onEditFooter }: { page: ReportPageV2; disabled: boolean; onPage: (patch: Partial<ReportPageV2>) => void; onEditHeader: () => void; onEditFooter: () => void }) {
  const t = useT(reportDesignerMessages);
  const [unit, setUnit] = useMeasureUnit();
  return <div className="drp-page-panel">
    <fieldset className="drp-settings-group">
      <legend>{t('page.paper')}</legend>
      <PageSetupFields page={page} unit={unit} onUnit={setUnit} disabled={disabled} onChange={next => onPage(next)} />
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

/** Report toolbar button: shows the current paper and opens Page setup. */
export function PageSetupButton({ page, disabled, onClick, buttonRef }: { page: ReportPageV2; disabled: boolean; onClick: () => void; buttonRef: RefObject<HTMLButtonElement | null> }) {
  const t = useT(reportDesignerMessages);
  const summary = pageSummary(page, t);
  return <button ref={buttonRef} type="button" className="drp-canvas-mode-pill drp-page-setup-trigger" aria-haspopup="dialog" aria-label={t('page.openSetupNamed', { summary })} title={t('setup.title')} disabled={disabled} onClick={onClick}>
    <span aria-hidden="true">▤</span> {summary}
  </button>;
}

/** The Report toolbar's Page setup dialog: edits a copy, applied on OK. */
export function PageSetupDialog({ page, onApply, onClose, returnFocus }: { page: ReportPageV2; onApply: (page: ReportPageV2) => void; onClose: () => void; returnFocus: RefObject<HTMLElement | null> }) {
  const t = useT(reportDesignerMessages);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(page);
  const [unit, setUnit] = useMeasureUnit();
  useEffect(() => {
    const target = returnFocus.current;
    dialogRef.current?.querySelector<HTMLElement>('button, input, [tabindex]')?.focus();
    return () => { target?.focus(); };
    // Focus once when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** A value still being corrected keeps the dialog open, with focus on it. */
  function apply() {
    const invalid = dialogRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (invalid) { invalid.focus(); return; }
    onApply(normalizePage(draft));
    onClose();
  }
  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    // Keys from a portalled list (an open select) belong to that list.
    if (!dialogRef.current?.contains(event.target as Node)) return;
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])'));
    if (!focusable.length) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  return <div className="drp-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={dialogRef} className="drp-dialog drp-page-setup-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <h2 id={titleId}>{t('setup.title')}</h2>
      <p className="drp-dialog-lead">{t('setup.lead')}</p>
      <PageSetupFields page={draft} unit={unit} onUnit={setUnit} disabled={false} onChange={setDraft} />
      <div className="drp-dialog-actions">
        <button type="button" className="drp-button drp-button-small" onClick={onClose}>{t('setup.cancel')}</button>
        <button type="button" className="drp-button drp-button-small drp-button-primary" onClick={apply}>{t('setup.apply')}</button>
      </div>
    </div>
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
