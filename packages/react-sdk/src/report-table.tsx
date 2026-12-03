import { Fragment } from 'react';
import type { DatasetDefinition, QueryMeasure, QueryResult, ReportColumnFormat, ReportGrouping, Scalar } from '@drp/contracts';
import { dateTimeFormat, numberFormat, useT, type DrpLocale } from './i18n/core';
import { reportTableMessages } from './i18n/messages/reportTable';

const helperPrefix = 'drp_internal_count_';
const visibleMeasure = (measure: QueryMeasure) => !measure.alias?.startsWith(helperPrefix);

function numeric(value: Scalar | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function compareValues(left: Scalar | undefined, right: Scalar | undefined): number {
  if (left === right) return 0;
  if (left === null || left === undefined) return -1;
  if (right === null || right === undefined) return 1;
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  return String(left).localeCompare(String(right));
}

function sum(values: (number | null)[]): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length ? present.reduce((total, value) => total + value, 0) : null;
}

function aggregateRows(rows: Record<string, Scalar>[], measures: QueryMeasure[]): Record<string, Scalar> {
  const totals: Record<string, Scalar> = {};
  for (const [index, measure] of measures.filter(visibleMeasure).entries()) {
    const columnId = measure.alias ?? `${measure.aggregation}_${measure.field}`;
    const values = rows.map(row => row[columnId]);
    if (measure.aggregation === 'countDistinct') {
      // Distinct counts do not add up across groups, so totals stay empty.
      totals[columnId] = null;
    } else if (measure.aggregation === 'sum' || measure.aggregation === 'count') {
      totals[columnId] = sum(values.map(numeric));
    } else if (measure.aggregation === 'min' || measure.aggregation === 'max') {
      const present = values.filter(value => value !== null && value !== undefined);
      totals[columnId] = present.length
        ? present.reduce((best, value) => measure.aggregation === 'min'
          ? compareValues(value, best) < 0 ? value : best
          : compareValues(value, best) > 0 ? value : best)
        : null;
    } else {
      const counts = measures.filter(item => item.field === measure.field && item.aggregation === 'count').map(item => item.alias ?? `count_${item.field}`);
      const helperAlias = counts.find(alias => alias === `${helperPrefix}${index}`) ?? counts[0] ?? '';
      const weights = rows.map(row => numeric(row[helperAlias]));
      const count = sum(weights);
      const weightedTotal = sum(rows.map((row, rowIndex) => {
        const value = numeric(row[columnId]);
        const weight = weights[rowIndex];
        return value === null || weight === null ? null : value * weight;
      }));
      totals[columnId] = count && weightedTotal !== null ? weightedTotal / count : null;
    }
  }
  return totals;
}

function display(value: Scalar | undefined, format: ReportColumnFormat | undefined, locale: DrpLocale): string {
  if (value === null || value === undefined) return '—';
  if (format?.format === 'date' && typeof value === 'string') {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(value);
    return Number.isNaN(date.getTime()) ? value : dateTimeFormat(locale, { timeZone: 'UTC', dateStyle: 'medium' }).format(date);
  }
  if (typeof value !== 'number') return String(value);
  const places = format?.decimalPlaces;
  if (format?.format === 'currency' && format.currencyCode)
    return numberFormat(locale, { style: 'currency', currency: format.currencyCode, minimumFractionDigits: places ?? 2, maximumFractionDigits: places ?? 2 }).format(value);
  return numberFormat(locale, { maximumFractionDigits: places ?? 2, minimumFractionDigits: places ?? 0 }).format(value);
}

export function ReportTable({
  result,
  dataset,
  measures,
  formats,
  grouping,
}: {
  result: QueryResult;
  dataset: Pick<DatasetDefinition, 'fields'>;
  measures: QueryMeasure[];
  formats: ReportColumnFormat[];
  grouping?: ReportGrouping;
}) {
  const t = useT(reportTableMessages);
  const visibleColumns = result.columns.filter(column => !column.id.startsWith(helperPrefix));
  const formatByColumn = new Map(formats.map(format => [format.columnId, format]));
  const fieldLabel = (columnId: string, fallback: string) => {
    const measure = measures.find(item => (item.alias ?? `${item.aggregation}_${item.field}`) === columnId);
    return dataset.fields.find(field => field.id === (measure?.field ?? columnId))?.label ?? fallback;
  };
  const formatCell = (columnId: string, value: Scalar | undefined) => display(value, formatByColumn.get(columnId), t.locale);
  const isNumeric = (columnId: string) => {
    const column = visibleColumns.find(item => item.id === columnId);
    return column?.dataType === 'decimal' || column?.dataType === 'integer';
  };
  const dataCells = (row: Record<string, Scalar>) => visibleColumns.map(column => (
    <td key={column.id} className={isNumeric(column.id) ? 'drp-numeric' : ''}>
      {formatCell(column.id, row[column.id])}
    </td>
  ));
  const summaryCells = (row: Record<string, Scalar>, label: string, labelField?: string) =>
    visibleColumns.map((column, index) => {
      const isMeasure = measures.some(measure => visibleMeasure(measure) && (measure.alias ?? `${measure.aggregation}_${measure.field}`) === column.id);
      const value = isMeasure ? row[column.id] : column.id === labelField || (labelField === undefined && index === 0) ? label : null;
      return <td key={column.id} className={isNumeric(column.id) ? 'drp-numeric' : ''}>{formatCell(column.id, value)}</td>;
    });

  if (!result.rows.length) return <div className="drp-empty"><h3>{t('emptyTitle')}</h3><p>{t('emptyHint')}</p></div>;

  const canSummarize = !result.hasMore;
  const activeGrouping = grouping && canSummarize ? grouping : undefined;
  const groups = activeGrouping
    ? Array.from(result.rows.reduce((map, row) => {
      const key = JSON.stringify(row[activeGrouping.field] ?? null);
      const group = map.get(key);
      if (group) group.rows.push(row);
      else map.set(key, { value: row[activeGrouping.field] ?? null, rows: [row] });
      return map;
    }, new Map<string, { value: Scalar; rows: Record<string, Scalar>[] }>()).values())
    : null;
  const totals = canSummarize ? aggregateRows(result.rows, measures) : null;
  const groupLabel = activeGrouping
    ? dataset.fields.find(field => field.id === activeGrouping.field)?.label ?? result.columns.find(column => column.id === activeGrouping.field)?.label ?? activeGrouping.field
    : '';

  return <div className="drp-table-wrap">
    {grouping && result.hasMore && (grouping.showSubtotals || grouping.showGrandTotal) && <p className="drp-total-warning" role="status">{t('totalsHidden')}</p>}
    <table className="drp-table drp-report-table">
      <thead><tr>{visibleColumns.map(column => <th key={column.id} className={isNumeric(column.id) ? 'drp-numeric' : ''}>{fieldLabel(column.id, column.label)}</th>)}</tr></thead>
      <tbody>
        {groups ? groups.map((group, groupIndex) => <Fragment key={groupIndex}>
          {group.rows.map((row, index) => <tr key={`${groupIndex}-row-${index}`}>{dataCells(row)}</tr>)}
          {activeGrouping?.showSubtotals && <tr className="drp-summary-row" key={`${groupIndex}-subtotal`}>
            {summaryCells(aggregateRows(group.rows, measures), t('subtotal', { group: groupLabel, value: group.value === null ? t('blank') : String(group.value) }), activeGrouping.field)}
          </tr>}
        </Fragment>) : result.rows.map((row, index) => <tr key={index}>{dataCells(row)}</tr>)}
        {activeGrouping?.showGrandTotal && totals && <tr className="drp-summary-row">{summaryCells(totals, t('grandTotal'))}</tr>}
      </tbody>
    </table>
    {result.hasMore && <p className="drp-caption">{t('previewLimit')}</p>}
  </div>;
}
