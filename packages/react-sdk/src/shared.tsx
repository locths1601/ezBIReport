import { useMemo } from 'react';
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
  if (result.rows.length === 0) return <div className="drp-empty"><span>○</span><h3>{t('noMatchingData')}</h3><p>{t('noMatchingDataHint')}</p></div>;
  const dimCol = result.columns.find(c => c.dataType === 'string' || c.dataType === 'date');

  return (
    <div className="drp-table-wrap">
      <table className="drp-table">
        <thead>
          <tr>
            {result.columns.map(column => (
              <th key={column.id} className={['decimal', 'integer'].includes(column.dataType) ? 'drp-numeric' : ''}>
                {columnLabels?.[column.id] ?? column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, index) => {
            const rawVal = dimCol ? row[dimCol.id] : undefined;
            const isSelected = Boolean(activeFilter && dimCol && activeFilter.field === dimCol.id && activeFilter.value === rawVal);
            const isDimmed = Boolean(activeFilter && dimCol && activeFilter.field === dimCol.id && !isSelected);
            const isClickable = Boolean(onSelectDimension && dimCol && rawVal !== undefined);

            return (
              <tr
                key={index}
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
        </tbody>
      </table>
      {result.hasMore && <p className="drp-caption">{t('previewLimit')}</p>}
    </div>
  );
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

export function ResultVisual({ result, type, options, query, encoding, view = 'visual', height = 260, activeFilter, onSelectDimension, onSelectValues, columnLabels, title }: ResultVisualProps) {
  const t = useT(commonMessages);
  const { locale } = useI18n();
  const interactive = Boolean(onSelectDimension);
  const labelsKey = columnLabels ? JSON.stringify(columnLabels) : '';
  const model = useMemo(
    () => buildVisualModel({ type, result, options, query, encoding, activeFilter, interactive, reducedMotion: prefersReducedMotion(), columnLabels, locale }),
    // columnLabels is compared by value so a fresh object on each render does not redraw the chart.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [type, result, options, query, encoding, activeFilter, interactive, labelsKey, locale],
  );
  const table = <ResultTable result={result} activeFilter={activeFilter} onSelectDimension={onSelectDimension} columnLabels={columnLabels} />;
  if (view === 'table') return table;
  if (model.kind === 'table') return model.note ? <><p className="drp-caption">{model.note}</p>{table}</> : table;
  if (model.kind === 'slicer') {
    const selected = activeFilter && activeFilter.field === model.fieldId ? activeFilter.values ?? [activeFilter.value] : [];
    const toggle = (raw: Scalar) => {
      const next = selected.includes(raw) ? selected.filter(item => item !== raw) : [...selected, raw];
      onSelectValues?.(model.fieldId, next);
    };
    return <fieldset className="drp-slicer" disabled={!onSelectValues}>
      <legend className="drp-sr-only">{model.label}</legend>
      {selected.length > 0 && <button type="button" className="drp-link-button drp-slicer-clear" onClick={() => onSelectValues?.(model.fieldId, [])}>{t('clearSelection')}</button>}
      <div className="drp-slicer-list">
        {model.values.map(item => <label key={JSON.stringify(item.raw)} className="drp-check-label drp-slicer-item">
          <input type="checkbox" checked={selected.includes(item.raw)} onChange={() => toggle(item.raw)} />
          {item.label}
        </label>)}
      </div>
    </fieldset>;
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
      <small>{model.caption}</small>
    </div>;
  }
  return <EChart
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
  />;
}
