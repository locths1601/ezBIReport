import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { QueryFilter, QueryRequest, QueryResult, Scalar, TimeGrain, WidgetEncoding, WidgetOptions } from '@drp/contracts';
import { filtersForValue, formatPeriod } from './visuals/periods';
import { ReportingError } from '@drp/client';
import { buildVisualModel, getPrimaryColor } from './visuals/chart-model';
import { EChart } from './visuals/echart';
import { numberFormat, useI18n, useT, type DrpLocale } from './i18n/core';
import { useErrorText } from './i18n/errors';
import { commonMessages } from './i18n/messages/common';

export { COLOR_THEMES, getPrimaryColor } from './visuals/chart-model';

export interface ActiveFilter {
  field: string;
  value: Scalar;
  /** Set by a slicer: every selected value (an `in` filter). */
  values?: Scalar[];
  /** Set when the value is a period of a date grouped by this grain; the filter is a date range. */
  grain?: TimeGrain;
}

/** The query filters a cross-filter or slicer selection adds to the other visuals. */
export function filtersFromActive(active: ActiveFilter): QueryFilter[] {
  if (active.values) return [{ field: active.field, op: 'in', value: active.values }];
  return filtersForValue(active.field, active.value, active.grain);
}

export function describeActive(active: ActiveFilter): string {
  if (active.values) return active.values.map(value => String(value)).join(', ');
  return active.grain ? formatPeriod(active.value, active.grain) : String(active.value);
}

export function ErrorNotice({ error, retry }: { error: unknown; retry?: () => void }) {
  const t = useT(commonMessages);
  const describe = useErrorText();
  const status = error instanceof ReportingError ? error.status : undefined;
  const title = status === 401 ? t('error.title.401') : status === 403 ? t('error.title.403') : status === 503 ? t('error.title.503') : status !== undefined && status >= 500 ? t('error.title.5xx') : t('error.title.default');
  const guidance = status === 401 ? t('error.guidance.401') : status === 403 ? t('error.guidance.403') : error instanceof TypeError ? t('error.guidance.network') : status !== undefined && status >= 500 ? t('error.guidance.5xx') : '';
  const text = describe(error);
  return <div className="drp-notice drp-notice-error" role="alert"><strong>{title}</strong><p>{text.message}</p>{guidance && <p>{guidance}</p>}
    {text.detail && <details className="drp-error-details"><summary>{t('error.details')}</summary><code>{text.detail}</code></details>}
    {text.correlationId && <small>{t('error.reference', { id: text.correlationId })}</small>}{retry && <button className="drp-button drp-button-small" onClick={retry}>{t('tryAgain')}</button>}</div>;
}

export function Loading({ label }: { label?: string }) {
  const t = useT(commonMessages);
  return <div className="drp-loading" role="status"><span className="drp-spinner" />{label ?? t('loadingWorkspace')}</div>;
}

function format(value: Scalar | undefined, locale: DrpLocale) {
  if (value === null || value === undefined) return '—';
  return typeof value === 'number' ? numberFormat(locale, { maximumFractionDigits: 2 }).format(value) : String(value);
}

/** Tables with at least this many rows draw only the rows in view (plus OVERSCAN either side). */
export const VIRTUALIZE_FROM_ROWS = 80;
const OVERSCAN_ROWS = 12;
/** Rows drawn before the table has been laid out and measured. */
const INITIAL_ROWS = 60;

/** The nearest ancestor that scrolls vertically, or null when the page itself scrolls. */
function verticalScroller(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight + 1) return node;
  }
  return null;
}

/**
 * The [start, end) rows of a long table that are in or near view. A dashboard table can hold 500 rows; drawing
 * all of them on every designer change made the canvas stutter, so rows out of view are replaced by spacer rows.
 */
function useRowWindow(count: number, body: RefObject<HTMLTableSectionElement | null>): [start: number, end: number, rowHeight: number] {
  const enabled = count >= VIRTUALIZE_FROM_ROWS;
  const [range, setRange] = useState<[number, number]>([0, INITIAL_ROWS]);
  const rowHeight = useRef(0);
  useEffect(() => {
    const tbody = body.current;
    if (!enabled || !tbody) return;
    const scroller = verticalScroller(tbody);
    let frame = 0;
    const update = () => {
      frame = 0;
      const row = tbody.querySelector<HTMLElement>('tr[aria-rowindex]');
      if (row && row.offsetHeight > 0) rowHeight.current = row.offsetHeight;
      const height = rowHeight.current;
      const viewHeight = scroller ? scroller.clientHeight : window.innerHeight;
      if (!height || !viewHeight) return; // not laid out (hidden, or a test without layout): keep the initial rows
      const viewTop = scroller ? scroller.getBoundingClientRect().top : 0;
      const above = viewTop - tbody.getBoundingClientRect().top;
      const start = Math.max(0, Math.floor(above / height) - OVERSCAN_ROWS);
      const end = Math.max(start + 1, Math.min(count, Math.ceil((above + viewHeight) / height) + OVERSCAN_ROWS));
      setRange(current => current[0] === start && current[1] === end ? current : [start, end]);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const observer = scroller && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    if (scroller) observer?.observe(scroller);
    return () => {
      cancelAnimationFrame(frame);
      target.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      observer?.disconnect();
    };
  }, [enabled, count, body]);
  if (!enabled) return [0, count, 0];
  const start = Math.min(range[0], count);
  return [start, Math.min(Math.max(range[1], start + 1), count), rowHeight.current];
}

export function ResultTable({
  result,
  activeFilter,
  onSelectDimension,
  columnLabels,
}: {
  result: QueryResult;
  activeFilter?: ActiveFilter | null;
  onSelectDimension?: (field: string, value: Scalar) => void;
  columnLabels?: Record<string, string>;
}) {
  const t = useT(commonMessages);
  const { locale } = useI18n();
  const body = useRef<HTMLTableSectionElement>(null);
  const [start, end, rowHeight] = useRowWindow(result.rows.length, body);
  if (result.rows.length === 0) return <div className="drp-empty"><span>○</span><h3>{t('noMatchingData')}</h3><p>{t('noMatchingDataHint')}</p></div>;
  const dimCol = result.columns.find(c => c.dataType === 'string' || c.dataType === 'date');
  const windowed = result.rows.length >= VIRTUALIZE_FROM_ROWS;

  return (
    <div className="drp-table-wrap">
      {/* A windowed table still tells assistive technology how many rows it has. */}
      <table className="drp-table" aria-rowcount={windowed ? result.rows.length + 1 : undefined}>
        <thead>
          <tr aria-rowindex={windowed ? 1 : undefined}>
            {result.columns.map(column => (
              <th key={column.id} className={['decimal', 'integer'].includes(column.dataType) ? 'drp-numeric' : ''}>
                {columnLabels?.[column.id] ?? column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={body}>
          {windowed && start > 0 && <RowSpacer rows={start} rowHeight={rowHeight} columns={result.columns.length} />}
          {result.rows.slice(start, end).map((row, offset) => {
            const index = start + offset;
            const rawVal = dimCol ? row[dimCol.id] : undefined;
            const isSelected = Boolean(activeFilter && dimCol && activeFilter.field === dimCol.id && activeFilter.value === rawVal);
            const isDimmed = Boolean(activeFilter && dimCol && activeFilter.field === dimCol.id && !isSelected);
            const isClickable = Boolean(onSelectDimension && dimCol && rawVal !== undefined);

            return (
              <tr
                key={index}
                aria-rowindex={windowed ? index + 2 : undefined}
                className={`${isClickable ? 'drp-row-interactive' : ''} ${isSelected ? 'drp-interactive-selected' : ''} ${isDimmed ? 'drp-interactive-dimmed' : ''}`}
                role={isClickable ? 'button' : undefined}
                tabIndex={isClickable ? 0 : undefined}
                aria-pressed={isClickable ? isSelected : undefined}
                onClick={() => { if (isClickable && dimCol && rawVal !== undefined) onSelectDimension?.(dimCol.id, rawVal); }}
                onKeyDown={(e) => {
                  if (isClickable && (e.key === 'Enter' || e.key === ' ') && dimCol && rawVal !== undefined) {
                    e.preventDefault();
                    onSelectDimension?.(dimCol.id, rawVal);
                  }
                }}
              >
                {result.columns.map(column => (
                  <td key={column.id} className={['decimal', 'integer'].includes(column.dataType) ? 'drp-numeric' : ''}>
                    {format(row[column.id], locale)}
                  </td>
                ))}
              </tr>
            );
          })}
          {windowed && end < result.rows.length && <RowSpacer rows={result.rows.length - end} rowHeight={rowHeight} columns={result.columns.length} />}
        </tbody>
      </table>
      {result.hasMore && <p className="drp-caption">{t('previewLimit')}</p>}
    </div>
  );
}

/** Stands in for rows that are out of view, so the scroll height stays that of the whole table. */
function RowSpacer({ rows, rowHeight, columns }: { rows: number; rowHeight: number; columns: number }) {
  // Before the first measurement a row is about 46px (13px padding top and bottom, one line of text).
  return <tr aria-hidden="true" className="drp-table-spacer" data-rows={rows}>
    <td colSpan={columns} style={{ height: rows * (rowHeight || 46) }} />
  </tr>;
}


/** Chart height in pixels for a widget that spans `rows` dashboard grid rows. */
export function chartHeightForRows(rows: number | undefined): number {
  return Math.max(180, Math.min(640, (rows ?? 4) * 64));
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface ResultVisualProps {
  result: QueryResult;
  type: string;
  options?: WidgetOptions;
  /** The widget query. Lets the visual tell the category column from the value columns exactly. */
  query?: QueryRequest;
  /** `table` shows the same data as an accessible table (Show as table). */
  view?: 'visual' | 'table';
  height?: number;
  activeFilter?: ActiveFilter | null;
  onSelectDimension?: (field: string, value: Scalar, grain?: TimeGrain) => void;
  /** Dataset labels by output column id, used instead of the labels the server sends. */
  columnLabels?: Record<string, string>;
  /** Dashboard v2 field wells. */
  encoding?: WidgetEncoding;
  /** A slicer reports its selected values; an empty list clears it. */
  onSelectValues?: (field: string, values: Scalar[]) => void;
  /** The heading shown above the visual. A KPI does not repeat it as its own label. */
  title?: string;
}

function SlicerVisual({ fieldId, label, values, selected, disabled, onSelectValues }: {
  fieldId: string;
  label: string;
  values: { raw: Scalar; label: string }[];
  selected: Scalar[];
  disabled: boolean;
  onSelectValues?: (field: string, values: Scalar[]) => void;
}) {
  const t = useT(commonMessages);
  const [search, setSearch] = useState('');
  const showSearch = values.length > 6;
  const needle = search.trim().toLocaleLowerCase();
  const visible = useMemo(
    () => (needle ? values.filter(item => item.label.toLocaleLowerCase().includes(needle)) : values),
    [values, needle],
  );
  const toggle = (raw: Scalar) => {
    const next = selected.includes(raw) ? selected.filter(item => item !== raw) : [...selected, raw];
    onSelectValues?.(fieldId, next);
  };
  return <fieldset className="drp-slicer" disabled={disabled}>
    <legend className="drp-sr-only">{label}</legend>
    {(showSearch || selected.length > 0) && <div className="drp-slicer-head">
      {showSearch && <input
        type="search"
        className="drp-input drp-input-compact drp-slicer-search"
        aria-label={t('slicerSearchLabel', { label })}
        placeholder={t('slicerSearch')}
        value={search}
        onChange={event => setSearch(event.target.value)}
      />}
      {selected.length > 0 && <span className="drp-slicer-meta">
        <span className="drp-badge drp-badge-success">{t('slicerSelected', { selected: selected.length, total: values.length })}</span>
        <button type="button" className="drp-link-button drp-slicer-clear" onClick={() => onSelectValues?.(fieldId, [])}>{t('clearSelection')}</button>
      </span>}
    </div>}
    <div className="drp-slicer-list">
      {visible.length ? visible.map(item => <label key={JSON.stringify(item.raw)} className="drp-check-label drp-slicer-item">
        <input type="checkbox" checked={selected.includes(item.raw)} onChange={() => toggle(item.raw)} />
        <span>{item.label}</span>
      </label>) : <p className="drp-muted drp-slicer-empty">{t('slicerNoMatch')}</p>}
    </div>
  </fieldset>;
}

function sameLabels(a?: Record<string, string>, b?: Record<string, string>) {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
}

/** Redraws only when what it shows changes; see ResultVisual. */
const ResultVisualView = memo(ResultVisualBody, (before, after) => {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof ResultVisualProps>;
  for (const key of keys) {
    if (key === 'columnLabels' ? !sameLabels(before.columnLabels, after.columnLabels) : before[key] !== after[key]) return false;
  }
  return true;
});

/**
 * A query result drawn as its visual. Designers re-render on every change; a visual whose data, fields and size
 * are unchanged is not redrawn. Hosts pass fresh callbacks and label objects on each render, so callbacks are
 * called through stable wrappers that always reach the latest one, and labels are compared by value.
 */
export function ResultVisual(props: ResultVisualProps) {
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const onSelectDimension = useCallback((field: string, value: Scalar, grain?: TimeGrain) => latest.current.onSelectDimension?.(field, value, grain), []);
  const onSelectValues = useCallback((field: string, values: Scalar[]) => latest.current.onSelectValues?.(field, values), []);
  return <ResultVisualView
    {...props}
    onSelectDimension={props.onSelectDimension ? onSelectDimension : undefined}
    onSelectValues={props.onSelectValues ? onSelectValues : undefined}
  />;
}

function ResultVisualBody({ result, type, options, query, encoding, view = 'visual', height = 260, activeFilter, onSelectDimension, onSelectValues, columnLabels, title }: ResultVisualProps) {
  const t = useT(commonMessages);
  const { locale } = useI18n();
  const interactive = Boolean(onSelectDimension);
  const hostRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const element = hostRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const width = element.clientWidth;
      if (width > 0) setNarrow(current => (width < 380) === current ? current : width < 380);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [type, view]);
  const labelsKey = columnLabels ? JSON.stringify(columnLabels) : '';
  const model = useMemo(
    () => buildVisualModel({ type, result, options, query, encoding, activeFilter, interactive, reducedMotion: prefersReducedMotion(), columnLabels, locale, narrow }),
    // columnLabels is compared by value so a fresh object on each render does not redraw the chart.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [type, result, options, query, encoding, activeFilter, interactive, labelsKey, locale, narrow],
  );
  const table = <ResultTable result={result} activeFilter={activeFilter} onSelectDimension={onSelectDimension} columnLabels={columnLabels} />;
  if (view === 'table') return table;
  if (model.kind === 'table') return model.note ? <><p className="drp-caption">{model.note}</p>{table}</> : table;
  if (model.kind === 'slicer') {
    const selected = activeFilter && activeFilter.field === model.fieldId ? activeFilter.values ?? [activeFilter.value] : [];
    return <SlicerVisual fieldId={model.fieldId} label={model.label} values={model.values} selected={selected} disabled={!onSelectValues} onSelectValues={onSelectValues} />;
  }
  if (model.kind === 'card') {
    return <div className="drp-multi-card">
      {model.items.map(item => <div key={item.label} className="drp-multi-card-item">
        <strong style={{ color: getPrimaryColor(options, '#182e32') }}>{item.value}</strong>
        <span>{item.label}</span>
      </div>)}
    </div>;
  }
  if (model.kind === 'matrix') {
    const { matrix } = model;
    const hasColumns = matrix.columnKeys.length > 0;
    const multiValue = matrix.valueLabels.length > 1;
    return <div className="drp-table-wrap drp-matrix-wrap">
      <table className="drp-table drp-matrix">
        <thead>
          {hasColumns && <tr>
            <th scope="col" colSpan={matrix.rowLabels.length} className="drp-matrix-corner">{matrix.columnLabel}</th>
            {matrix.columnKeys.map(key => <th key={key} scope="colgroup" colSpan={matrix.valueLabels.length}>{key}</th>)}
            <th scope="colgroup" colSpan={matrix.valueLabels.length}>{t('total')}</th>
          </tr>}
          {(!hasColumns || multiValue) && <tr>
            {matrix.rowLabels.map(label => <th key={label} scope="col">{hasColumns ? '' : label}</th>)}
            {(hasColumns ? [...matrix.columnKeys, t('total')] : ['']).flatMap(key => matrix.valueLabels.map(label => <th key={`${key}-${label}`} scope="col" className="drp-number">{label}</th>))}
          </tr>}
        </thead>
        <tbody>
          {matrix.rows.map(row => <tr key={row.labels.join('|')}>
            {row.labels.map((label, index) => <th key={index} scope="row">{label}</th>)}
            {row.cells.map((cell, index) => <td key={index} className="drp-number">{cell}</td>)}
            {row.total.map((cell, index) => <td key={`t${index}`} className="drp-number drp-matrix-total">{cell}</td>)}
          </tr>)}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={matrix.rowLabels.length}>{t('total')}</th>
            {matrix.totals.map((cell, index) => <td key={index} className="drp-number drp-matrix-total">{cell}</td>)}
          </tr>
        </tfoot>
      </table>
    </div>;
  }
  if (model.kind === 'kpi') {
    return <div className="drp-kpi">
      {/* The card heading already says it; a second copy only adds noise (screen readers read the heading). */}
      {!(title?.trim() && title.trim() === model.label) && <span>{model.label}</span>}
      <strong style={{ color: getPrimaryColor(options, '#182e32') }}>{model.value}</strong>
      {/* UX-009 U9: the default "whole dataset" caption is noise; only an active filter earns the line. */}
      {model.caption && <small>{model.caption}</small>}
    </div>;
  }
  return <div ref={hostRef} className="drp-echart-host">
    <EChart
      option={model.option}
      ariaLabel={model.ariaLabel}
      points={model.points}
      selectedIndex={model.selectedIndex}
      height={height}
      categoryAxis={model.categoryAxis}
      fallback={table}
      onSelectIndex={onSelectDimension ? index => {
        const point = model.points[index];
        if (point) onSelectDimension(model.dimensionId, point.raw, model.grain);
      } : undefined}
    />
  </div>;
}
