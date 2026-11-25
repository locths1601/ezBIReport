import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { OptionSelect } from './ui';
import type { DragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from 'react';
import type { Aggregation, DatasetDefinition, DatasetField, DataType, QueryFilter, QuerySort, ReportColumnFormat, ReportCurrencyCode, ReportPageV2 } from '@drp/contracts';

// Building blocks for the paginated Report Designer. Everything here edits the existing
// report v2 / query.v1 contracts only: no new wire fields are introduced.

export type SelectedMeasure = { field: string; aggregation: Aggregation; alias?: string };
export type FilterOp = QueryFilter['op'];
export interface FilterDraft { id: string; field: string; op: FilterOp; value: string }
export interface ReportColumn { id: string; label: string; dataType: DataType; role: 'dimension' | 'measure'; fieldId: string; sortable: boolean; index: number }
export type InspectorTab = 'columns' | 'filters' | 'groups' | 'page';

export const FIELD_DRAG_TYPE = 'application/x-drp-field';
const COLUMN_DRAG_TYPE = 'application/x-drp-column';
export const AGGREGATION_LABELS: Record<Aggregation, string> = { sum: 'Sum', avg: 'Average', min: 'Minimum', max: 'Maximum', count: 'Count', countDistinct: 'Count (distinct)' };
export const CURRENCIES: readonly ReportCurrencyCode[] = ['USD', 'EUR', 'GBP', 'VND', 'JPY', 'CAD', 'AUD', 'CHF', 'CNY', 'INR'];
export const ROW_LIMITS = [25, 50, 100, 250, 500] as const;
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

export function fieldTypeLabel(dataType: DataType): string {
  return dataType === 'date' ? 'Date' : dataType === 'integer' ? 'Whole number' : dataType === 'decimal' ? 'Number' : 'Text';
}

export function FieldTypeChip({ dataType }: { dataType: DataType }) {
  const glyph = dataType === 'date' ? '📅' : dataType === 'string' ? 'Aa' : '#';
  return <span className={`drp-type-chip drp-type-${dataType}`}><span aria-hidden="true">{glyph}</span> {fieldTypeLabel(dataType)}</span>;
}

// ─── Filters ────────────────────────────────────────────────────────────────

const STRING_OPS: FilterOp[] = ['eq', 'ne', 'in', 'isNull'];
const NUMBER_OPS: FilterOp[] = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'isNull'];
const DATE_OPS: FilterOp[] = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'isNull'];

export function operatorsFor(dataType: DataType): FilterOp[] {
  return dataType === 'string' ? STRING_OPS : dataType === 'date' ? DATE_OPS : NUMBER_OPS;
}

export function operatorLabel(op: FilterOp, dataType: DataType): string {
  if (op === 'isNull') return 'is empty';
  if (op === 'in') return 'is any of';
  if (dataType === 'date') return ({ eq: 'is on', ne: 'is not on', gt: 'is after', gte: 'is on or after', lt: 'is before', lte: 'is on or before' } as const)[op];
  if (dataType === 'string') return op === 'eq' ? 'is' : 'is not';
  return ({ eq: 'equals', ne: 'does not equal', gt: 'is greater than', gte: 'is at least', lt: 'is less than', lte: 'is at most' } as const)[op];
}

function parseScalar(text: string, dataType: DataType): { value?: string | number; error?: string } {
  const trimmed = text.trim();
  if (!trimmed) return { error: 'Enter a value.' };
  if (dataType === 'integer') {
    return /^-?\d+$/.test(trimmed) && Number.isSafeInteger(Number(trimmed)) ? { value: Number(trimmed) } : { error: 'Enter a whole number.' };
  }
  if (dataType === 'decimal') {
    return /^-?\d+(\.\d+)?$/.test(trimmed) && Number.isFinite(Number(trimmed)) ? { value: Number(trimmed) } : { error: 'Enter a number, such as 1250.50.' };
  }
  if (dataType === 'date') {
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) && !Number.isNaN(Date.parse(`${trimmed}T00:00:00Z`))
      && new Date(`${trimmed}T00:00:00Z`).toISOString().slice(0, 10) === trimmed;
    return valid ? { value: trimmed } : { error: 'Enter a valid date.' };
  }
  return trimmed.length <= 256 ? { value: trimmed } : { error: 'Use at most 256 characters.' };
}

/** Converts an editable filter row into a query.v1 filter, or explains why it is incomplete. */
export function draftToFilter(draft: FilterDraft, dataset: DatasetDefinition | undefined): { filter?: QueryFilter; error?: string } {
  const field = dataset?.fields.find(item => item.id === draft.field && item.filterable);
  if (!field) return { error: 'Choose a field to filter.' };
  if (!operatorsFor(field.dataType).includes(draft.op)) return { error: 'Choose a condition.' };
  if (draft.op === 'isNull') return { filter: { field: field.id, op: 'isNull' } };
  if (draft.op === 'in') {
    const parts = draft.value.split(',').map(part => part.trim()).filter(Boolean);
    if (!parts.length) return { error: 'Enter one or more values, separated by commas.' };
    if (parts.length > 100) return { error: 'Use at most 100 values.' };
    const values: (string | number)[] = [];
    for (const part of parts) {
      const parsed = parseScalar(part, field.dataType);
      if (parsed.error !== undefined || parsed.value === undefined) return { error: `“${part}”: ${parsed.error ?? 'invalid value.'}` };
      values.push(parsed.value);
    }
    return { filter: { field: field.id, op: 'in', value: values } };
  }
  const parsed = parseScalar(draft.value, field.dataType);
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

export function describeFilter(filter: QueryFilter, dataset: DatasetDefinition | undefined): string {
  const field = dataset?.fields.find(item => item.id === filter.field);
  const label = field?.label ?? filter.field;
  const op = operatorLabel(filter.op, field?.dataType ?? 'string');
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
  const destination = target === 'visual' ? 'the selected visual' : 'the report';
  const needle = search.trim().toLowerCase();
  const matches = (field: DatasetField) => !needle || field.label.toLowerCase().includes(needle) || fieldTypeLabel(field.dataType).toLowerCase().includes(needle);
  const groups: { title: string; role: DatasetField['role']; hint: string }[] = [
    { title: target === 'visual' ? 'Categories' : 'Row fields', role: 'dimension', hint: 'Describe each row, such as Region or Order date.' },
    { title: 'Values', role: 'measure', hint: 'Numbers that are summed, averaged or counted.' },
  ];
  const visibleCount = dataset.fields.filter(matches).length;
  return <div className="drp-field-section">
    <div className="drp-field-search">
      <input className="drp-input" type="search" aria-label="Search fields" placeholder="Search fields" value={search} disabled={disabled} onChange={event => onSearch(event.target.value)} />
    </div>
    <p className="drp-field-tip">{target === 'visual' ? 'Click a field to add it to the selected visual, or drag it onto a field well.' : 'Click a field to add it, or drag it onto the page.'}</p>
    {groups.map(group => {
      const fields = dataset.fields.filter(field => field.role === group.role);
      const shown = fields.filter(matches);
      if (!fields.length) return null;
      return <div key={group.role} className="drp-field-group">
        <div className="drp-field-header" title={group.hint}>
          <span>{group.title} ({fields.length})</span>
        </div>
        <ul className="drp-field-rows" aria-label={group.title}>
          {shown.map(field => {
            const added = field.role === 'dimension' ? dimensions.includes(field.id) : measures.some(measure => measure.field === field.id);
            const tip = `${field.label} · ${fieldTypeLabel(field.dataType)} ${field.role === 'dimension' ? 'row field' : 'value'}${field.filterable ? ' · can filter' : ''}${field.sortable ? ' · can sort' : ''}. ${added ? `Click to remove from ${destination}.` : `Click to add to ${destination}.`}`;
            return <li key={field.id}>
              <button
                type="button"
                className={`drp-field-row${added ? ' added' : ''}`}
                aria-pressed={added}
                aria-label={`${field.label}, ${fieldTypeLabel(field.dataType)}`}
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
    {visibleCount === 0 && <p className="drp-muted drp-field-none" role="status">No fields match “{search}”.</p>}
  </div>;
}

// ─── Report tools palette ───────────────────────────────────────────────────

export interface ReportTool { id: string; icon: string; name: string; description: string; disabledReason?: string; onSelect: () => void }

export function ReportToolsPalette({ tools }: { tools: ReportTool[] }) {
  return <ul className="drp-report-tools" aria-label="Report tools">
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

const TABS: { id: InspectorTab; label: string }[] = [
  { id: 'columns', label: 'Columns' },
  { id: 'filters', label: 'Filters' },
  { id: 'groups', label: 'Groups' },
  { id: 'page', label: 'Page' },
];

export function InspectorTabs({ active, onChange, badges, panels }: { active: InspectorTab; onChange: (tab: InspectorTab) => void; badges: Partial<Record<InspectorTab, string>>; panels: Record<InspectorTab, ReactNode> }) {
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
    <div role="tablist" aria-label="Report properties" className="drp-tablist">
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
        {tab.label}{badges[tab.id] && <span className="drp-tab-badge">{badges[tab.id]}</span>}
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
  const drop = useFieldDrop(props.onDropField, disabled);
  const [dragColumn, setDragColumn] = useState<string | null>(null);
  const sections: { role: ReportColumn['role']; title: string; empty: string }[] = [
    { role: 'dimension', title: 'Row fields', empty: 'No row fields yet. Add Region, Category or a date to describe each row.' },
    { role: 'measure', title: 'Values', empty: 'No values yet. Add a number such as Revenue to summarize it.' },
  ];
  return <div className={`drp-columns-panel${drop.over ? ' drp-drop-active' : ''}`} {...drop.handlers}>
    <p className="drp-settings-help">Columns appear on the page in this order. Row fields come first, then values.</p>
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
          />)}
        </ol>
      </section>;
    })}
    <div className="drp-drop-hint" aria-hidden="true">Drop a field here to add a column</div>
  </div>;
}

function ColumnRow(props: ColumnsPanelProps & { column: ReportColumn; position: number; count: number; dragging: boolean; dragColumn: string | null; onDragColumn: (id: string | null) => void }) {
  const { column, position, count, disabled, dataset, measures, sort, formats } = props;
  const field = dataset?.fields.find(item => item.id === column.fieldId);
  const sortIndex = sort.findIndex(item => item.field === column.id);
  const sortEntry = sortIndex >= 0 ? sort[sortIndex] : undefined;
  const sortLabel = sortEntry ? (sortEntry.direction === 'asc' ? 'ascending' : 'descending') : 'not sorted';
  const format = formats.find(item => item.columnId === column.id);
  const applicable = column.dataType === 'date' ? ['default', 'date'] : column.dataType === 'decimal' || column.dataType === 'integer' ? ['default', 'number', 'currency'] : ['default'];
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
      <span className="drp-drag-handle" aria-hidden="true" title="Drag to reorder">⠿</span>
      <div className="drp-column-name">
        <strong>{field?.label ?? column.label}</strong>
        <FieldTypeChip dataType={column.dataType} />
      </div>
      <div className="drp-column-actions">
        <button type="button" className="drp-icon-button" aria-label={`Move ${column.label} up`} title="Move up" disabled={disabled || position === 0} onClick={() => props.onMove(column, position - 1)}>↑</button>
        <button type="button" className="drp-icon-button" aria-label={`Move ${column.label} down`} title="Move down" disabled={disabled || position === count - 1} onClick={() => props.onMove(column, position + 1)}>↓</button>
        <button
          type="button"
          className={`drp-icon-button${sortEntry ? ' active' : ''}`}
          aria-label={`Sort ${column.label}: ${sortLabel}`}
          title={column.sortable ? `Sort: ${sortLabel}. Click to change.` : 'This field cannot be sorted.'}
          disabled={disabled || !column.sortable}
          onClick={() => props.onCycleSort(column)}
        >
          {sortEntry ? `${sortEntry.direction === 'asc' ? '▲' : '▼'}${sort.length > 1 ? sortIndex + 1 : ''}` : '⇅'}
        </button>
        <button type="button" className="drp-icon-button drp-icon-danger" aria-label={`Remove ${column.label}`} title="Remove column" disabled={disabled} onClick={() => props.onRemove(column)}>✕</button>
      </div>
    </div>
    <div className="drp-column-settings">
      {measure && field && <label className="drp-mini-field">
        <span>Summarize</span>
        <OptionSelect className="drp-input drp-input-compact" aria-label={`Summary for ${field.label}`} value={measure.aggregation} disabled={disabled} onChange={event => props.onAggregation(column.index, event.target.value as Aggregation)}>
          {field.allowedAggregations.map(aggregation => <option key={aggregation} value={aggregation}>{AGGREGATION_LABELS[aggregation]}</option>)}
        </OptionSelect>
      </label>}
      {applicable.length > 1 && <label className="drp-mini-field">
        <span>Format</span>
        <OptionSelect className="drp-input drp-input-compact" aria-label={`Format for ${column.label}`} value={format?.format ?? 'default'} disabled={disabled} onChange={event => props.onFormat(column.id, event.target.value)}>
          {applicable.map(value => <option value={value} key={value}>{({ default: 'Default', number: 'Number', currency: 'Currency', date: 'Date' } as Record<string, string>)[value]}</option>)}
        </OptionSelect>
      </label>}
      {format && (format.format === 'number' || format.format === 'currency') && <label className="drp-mini-field">
        <span>Decimals</span>
        <OptionSelect className="drp-input drp-input-compact" aria-label={`Decimal places for ${column.label}`} value={format.decimalPlaces ?? 2} disabled={disabled} onChange={event => props.onFormatPatch(column.id, { decimalPlaces: Number(event.target.value) })}>
          {[0, 1, 2, 3, 4].map(value => <option value={value} key={value}>{value}</option>)}
        </OptionSelect>
      </label>}
      {format?.format === 'currency' && <label className="drp-mini-field">
        <span>Currency</span>
        <OptionSelect className="drp-input drp-input-compact" aria-label={`Currency for ${column.label}`} value={format.currencyCode ?? 'USD'} disabled={disabled} onChange={event => {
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
      <legend>Filters</legend>
      <p className="drp-settings-help">Only rows that match every filter appear in the report.</p>
      {!filterable.length && <p className="drp-settings-help">This dataset has no filterable fields.</p>}
      <div className="drp-filter-list">
        {drafts.map((draft, index) => {
          const field = dataset?.fields.find(item => item.id === draft.field);
          const dataType = field?.dataType ?? 'string';
          const { error } = draftToFilter(draft, dataset);
          const errorId = `${draft.id}-error`;
          return <div key={draft.id} className={`drp-filter-row${error ? ' invalid' : ''}`} role="group" aria-label={`Filter ${index + 1}`}>
            <OptionSelect className="drp-input drp-input-compact" aria-label={`Filter ${index + 1} field`} value={draft.field} disabled={disabled} onChange={event => update(draft.id, { field: event.target.value, op: 'eq', value: '' })}>
              {!field && <option value={draft.field}>Unavailable field</option>}
              {filterable.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </OptionSelect>
            <OptionSelect className="drp-input drp-input-compact" aria-label={`Filter ${index + 1} condition`} value={draft.op} disabled={disabled} onChange={event => update(draft.id, { op: event.target.value as FilterOp })}>
              {operatorsFor(dataType).map(op => <option key={op} value={op}>{operatorLabel(op, dataType)}</option>)}
            </OptionSelect>
            {draft.op !== 'isNull' && <input
              className="drp-input drp-input-compact"
              aria-label={`Filter ${index + 1} value`}
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
              type={dataType === 'date' && draft.op !== 'in' ? 'date' : 'text'}
              inputMode={(dataType === 'decimal' || dataType === 'integer') ? 'decimal' : undefined}
              placeholder={draft.op === 'in' ? 'North, South' : dataType === 'string' ? 'Value' : dataType === 'date' ? 'YYYY-MM-DD' : '0'}
              value={draft.value}
              disabled={disabled}
              onChange={event => update(draft.id, { value: event.target.value })}
            />}
            <button type="button" className="drp-icon-button drp-icon-danger" aria-label={`Remove filter ${index + 1}`} title="Remove filter" disabled={disabled} onClick={() => onDrafts(drafts.filter(item => item.id !== draft.id))}>✕</button>
            {error && <small id={errorId} className="drp-filter-error">{error} This filter is not applied yet.</small>}
          </div>;
        })}
      </div>
      <button type="button" className="drp-button drp-button-small" disabled={disabled || !filterable.length || drafts.length >= 50} onClick={add}>+ Add filter</button>
    </fieldset>

    <fieldset className="drp-settings-group">
      <legend>Sort order</legend>
      {!sort.length && <p className="drp-settings-help">Rows keep the dataset order. Use ⇅ on a column in the Columns tab to sort by it.</p>}
      <ol className="drp-sort-list">
        {sort.map((entry, index) => {
          const column = columns.find(item => item.id === entry.field);
          const label = column?.label ?? entry.field;
          return <li key={entry.field} className="drp-sort-row">
            <span className="drp-sort-priority">{index + 1}</span>
            <span className="drp-sort-name">{label}</span>
            <OptionSelect className="drp-input drp-input-compact" aria-label={`Sort direction for ${label}`} value={entry.direction} disabled={disabled} onChange={event => onSort(sort.map(item => item.field === entry.field ? { ...item, direction: event.target.value as QuerySort['direction'] } : item))}>
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </OptionSelect>
            <button type="button" className="drp-icon-button" aria-label={`Sort ${label} earlier`} disabled={disabled || index === 0} onClick={() => { const next = [...sort]; next.splice(index - 1, 0, next.splice(index, 1)[0]!); onSort(next); }}>↑</button>
            <button type="button" className="drp-icon-button drp-icon-danger" aria-label={`Stop sorting by ${label}`} disabled={disabled} onClick={() => onSort(sort.filter(item => item.field !== entry.field))}>✕</button>
          </li>;
        })}
      </ol>
    </fieldset>

    <fieldset className="drp-settings-group">
      <legend>Rows</legend>
      <label className="drp-inline-label">
        Maximum rows
        <OptionSelect aria-label="Row limit" className="drp-input" value={limit} disabled={disabled} onChange={event => onLimit(Number(event.target.value))}>
          {limits.map(value => <option key={value} value={value}>{value === 500 ? '500 (maximum)' : value}</option>)}
        </OptionSelect>
      </label>
      <p className="drp-settings-help">If more rows match, the preview says so. Narrow the report with filters or grouping.</p>
    </fieldset>
  </div>;
}

// ─── Page panel ─────────────────────────────────────────────────────────────

export function PagePanel({ page, disabled, onPage, onEditHeader, onEditFooter }: { page: ReportPageV2; disabled: boolean; onPage: (patch: Partial<ReportPageV2>) => void; onEditHeader: () => void; onEditFooter: () => void }) {
  const margins = page.marginsMm;
  const uniform = margins.topMm === margins.rightMm && margins.rightMm === margins.bottomMm && margins.bottomMm === margins.leftMm ? margins.topMm : null;
  return <div className="drp-page-panel">
    <fieldset className="drp-settings-group">
      <legend>Paper</legend>
      <label className="drp-inline-label">
        Orientation
        <OptionSelect aria-label="Orientation" className="drp-input" value={page.orientation} disabled={disabled} onChange={event => onPage({ orientation: event.target.value as ReportPageV2['orientation'] })}>
          <option value="portrait">Portrait (A4)</option>
          <option value="landscape">Landscape (A4)</option>
        </OptionSelect>
      </label>
      <span className="drp-mini-heading">Margins</span>
      <div className="drp-segmented" role="group" aria-label="Margin presets">
        {MARGIN_PRESETS.map(preset => <button key={preset.id} type="button" aria-pressed={uniform === preset.mm} className={uniform === preset.mm ? 'active' : ''} disabled={disabled} onClick={() => onPage({ marginsMm: { topMm: preset.mm, rightMm: preset.mm, bottomMm: preset.mm, leftMm: preset.mm } })}>
          {preset.label}<small>{preset.mm} mm</small>
        </button>)}
      </div>
      <div className="drp-margin-grid">
        {(['topMm', 'rightMm', 'bottomMm', 'leftMm'] as const).map((margin, index) => {
          const label = (['Top', 'Right', 'Bottom', 'Left'] as const)[index];
          return <label key={margin} className="drp-margin-input">
            {label}
            <input aria-label={`${label} margin (mm)`} type="number" min={5} max={40} step={1} value={margins[margin]} disabled={disabled} onChange={event => {
              const value = Number(event.target.value);
              if (Number.isInteger(value) && value >= 5 && value <= 40) onPage({ marginsMm: { ...margins, [margin]: value } });
            }} />
          </label>;
        })}
      </div>
      <p className="drp-settings-help">Margins from 5 to 40 mm.</p>
    </fieldset>
    <fieldset className="drp-settings-group">
      <legend>Header and footer</legend>
      <p className="drp-settings-help">Printed on every page of the PDF. Type directly on the page canvas.</p>
      <div className="drp-button-row">
        <button type="button" className="drp-button drp-button-small" disabled={disabled} onClick={onEditHeader}>{page.header ? 'Edit header' : 'Add header'}</button>
        <button type="button" className="drp-button drp-button-small" disabled={disabled} onClick={onEditFooter}>{page.footer ? 'Edit footer' : 'Add footer'}</button>
      </div>
      <label className="drp-check-label">
        <input type="checkbox" checked={page.showPageNumber} disabled={disabled} onChange={event => onPage({ showPageNumber: event.target.checked })} />
        Show page number
      </label>
    </fieldset>
  </div>;
}

// ─── Progress stepper ───────────────────────────────────────────────────────

export interface DesignStep { id: string; label: string; done: boolean; hint: string }

export function DesignProgress({ steps, completeMessage, action }: { steps: DesignStep[]; completeMessage: string; action?: ReactNode }) {
  const current = steps.find(step => !step.done);
  const doneCount = steps.filter(step => step.done).length;
  return <nav className="drp-design-progress" aria-label={`Report progress, ${doneCount} of ${steps.length} steps complete`}>
    <ol>
      {steps.map((step, index) => <li key={step.id} className={step.done ? 'done' : step === current ? 'current' : ''} aria-current={step === current ? 'step' : undefined}>
        <span className="drp-progress-dot" aria-hidden="true">{step.done ? '✓' : index + 1}</span>
        <span>{step.label}<span className="drp-sr-only">{step.done ? ' (done)' : step === current ? ' (next)' : ''}</span></span>
      </li>)}
    </ol>
    <p className="drp-progress-hint" role="status">{current ? current.hint : completeMessage}{action}</p>
  </nav>;
}

// ─── Publish readiness dialog ───────────────────────────────────────────────

export interface ReadinessItem { id: string; label: string; detail: string; state: 'ok' | 'warning' | 'blocked' }

export function PublishDialog({ items, busy, onConfirm, onClose, returnFocus }: { items: ReadinessItem[]; busy: boolean; onConfirm: () => void; onClose: () => void; returnFocus: RefObject<HTMLElement | null> }) {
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
      <h2 id={titleId}>Ready to publish?</h2>
      <p className="drp-dialog-lead">Publishing creates a fixed version that viewers in Studio and your host app will see. Later edits stay in the draft until you publish again.</p>
      <ul className="drp-readiness-list">
        {items.map(item => <li key={item.id} className={`drp-readiness-${item.state}`}>
          <span className="drp-readiness-icon" aria-hidden="true">{item.state === 'ok' ? '✓' : item.state === 'warning' ? '!' : '✕'}</span>
          <span><strong>{item.label}</strong><small>{item.detail}</small></span>
          <span className="drp-sr-only">{item.state === 'ok' ? 'Ready' : item.state === 'warning' ? 'Warning' : 'Must be fixed'}</span>
        </li>)}
      </ul>
      <div className="drp-dialog-actions">
        <button type="button" className="drp-button drp-button-small" disabled={busy} onClick={onClose}>Keep editing</button>
        <button ref={confirmRef} type="button" className="drp-button drp-button-small drp-button-primary" disabled={busy || blocked} onClick={onConfirm}>{busy ? 'Publishing…' : 'Publish now'}</button>
      </div>
    </div>
  </div>;
}
