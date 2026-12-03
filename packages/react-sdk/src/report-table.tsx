import { Fragment, memo, useMemo, useState, type DragEvent, type ReactNode } from 'react';
import type { DatasetDefinition, QueryMeasure, QueryResult, ReportColumnFormat, ReportGrouping, Scalar } from '@drp/contracts';
import { dateTimeFormat, numberFormat, useT, type DrpLocale } from './i18n/core';
import { reportTableMessages } from './i18n/messages/reportTable';
import { COLUMN_DRAG_TYPE, FIELD_DRAG_TYPE, getActiveDraggedFieldId, setActiveDraggedField } from './report-designer';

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

/**
 * Memoised: the designer re-renders often while a field is dragged, and a 500-row preview is
 * the most expensive thing on the page. Callers pass stable callbacks (see `useStableCallback`).
 */
export const ReportTable = memo(function ReportTable({
  result,
  dataset,
  measures,
  formats,
  grouping,
  interactive = false,
  onDropFieldAt,
  onReorderColumn,
  onRemoveColumn,
}: {
  result: QueryResult;
  dataset: Pick<DatasetDefinition, 'fields'>;
  measures: QueryMeasure[];
  formats: ReportColumnFormat[];
  grouping?: ReportGrouping;
  interactive?: boolean;
  onDropFieldAt?: (fieldId: string, targetColumnId: string, position: 'before' | 'after') => void;
  onReorderColumn?: (fromColumnId: string, toColumnId: string) => void;
  onRemoveColumn?: (columnId: string) => void;
}) {
  const t = useT(reportTableMessages);
  const [draggingCol, setDraggingCol] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ columnId: string; side: 'before' | 'after' } | null>(null);
  const visibleColumns = result.columns.filter(column => !column.id.startsWith(helperPrefix));
  const fieldLabel = (columnId: string, fallback: string) => {
    const measure = measures.find(item => (item.alias ?? `${item.aggregation}_${item.field}`) === columnId);
    return dataset.fields.find(field => field.id === (measure?.field ?? columnId))?.label ?? fallback;
  };
  const isNumeric = (columnId: string) => {
    const column = visibleColumns.find(item => item.id === columnId);
    return column?.dataType === 'decimal' || column?.dataType === 'integer';
  };

  // The body depends only on the data, never on header drag state, so hovering a header while
  // dragging re-renders one row of <th>, not every cell.
  const body = useMemo<ReactNode>(() => {
    if (!result.rows.length) return null;
    const columns = result.columns.filter(column => !column.id.startsWith(helperPrefix));
    const numericColumns = new Set(columns.filter(column => column.dataType === 'decimal' || column.dataType === 'integer').map(column => column.id));
    const formatByColumn = new Map(formats.map(format => [format.columnId, format]));
    const formatCell = (columnId: string, value: Scalar | undefined) => display(value, formatByColumn.get(columnId), t.locale);
    const cellClass = (columnId: string) => numericColumns.has(columnId) ? 'drp-numeric' : '';
    const dataCells = (row: Record<string, Scalar>) => columns.map(column => (
      <td key={column.id} className={cellClass(column.id)}>
        {formatCell(column.id, row[column.id])}
      </td>
    ));
    const measureColumns = new Set(measures.filter(visibleMeasure).map(measure => measure.alias ?? `${measure.aggregation}_${measure.field}`));
    const summaryCells = (row: Record<string, Scalar>, label: string, labelField?: string) =>
      columns.map((column, index) => {
        const value = measureColumns.has(column.id) ? row[column.id] : column.id === labelField || (labelField === undefined && index === 0) ? label : null;
        return <td key={column.id} className={cellClass(column.id)}>{formatCell(column.id, value)}</td>;
      });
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
    return <tbody>
      {groups ? groups.map((group, groupIndex) => <Fragment key={groupIndex}>
        {group.rows.map((row, index) => <tr key={`${groupIndex}-row-${index}`}>{dataCells(row)}</tr>)}
        {activeGrouping?.showSubtotals && <tr className="drp-summary-row" key={`${groupIndex}-subtotal`}>
          {summaryCells(aggregateRows(group.rows, measures), t('subtotal', { group: groupLabel, value: group.value === null ? t('blank') : String(group.value) }), activeGrouping.field)}
        </tr>}
      </Fragment>) : result.rows.map((row, index) => <tr key={index}>{dataCells(row)}</tr>)}
      {activeGrouping?.showGrandTotal && totals && <tr className="drp-summary-row">{summaryCells(totals, t('grandTotal'))}</tr>}
    </tbody>;
  }, [result, dataset, measures, formats, grouping, t]);

  if (!result.rows.length) return <div className="drp-empty"><h3>{t('emptyTitle')}</h3><p>{t('emptyHint')}</p></div>;

  function dragSide(event: DragEvent<HTMLTableCellElement>): 'before' | 'after' {
    const rect = event.currentTarget.getBoundingClientRect();
    return rect.width > 0 && event.clientX - rect.left > rect.width / 2 ? 'after' : 'before';
  }

  return <div className="drp-table-wrap">
    {grouping && result.hasMore && (grouping.showSubtotals || grouping.showGrandTotal) && <p className="drp-total-warning" role="status">{t('totalsHidden')}</p>}
    <table className={`drp-table drp-report-table${interactive ? ' drp-report-table-interactive' : ''}`}>
      <thead><tr>{visibleColumns.map(column => {
        const label = fieldLabel(column.id, column.label);
        const dropClass = dropTarget?.columnId === column.id ? ` drp-th-drop-${dropTarget.side}` : '';
        return <th
          key={column.id}
          className={`${isNumeric(column.id) ? 'drp-numeric' : ''}${interactive ? ' drp-th-interactive' : ''}${draggingCol === column.id ? ' drp-th-dragging' : ''}${dropClass}`.trim()}
          draggable={interactive || undefined}
          title={interactive ? t('dragColumnTip') : undefined}
          onDragStart={interactive ? event => {
            setDraggingCol(column.id);
            try {
              event.dataTransfer.setData(COLUMN_DRAG_TYPE, column.id);
              event.dataTransfer.effectAllowed = 'move';
            } catch { /* fallback uses draggingCol */ }
          } : undefined}
          onDragEnd={interactive ? () => { setDraggingCol(null); setDropTarget(null); } : undefined}
          onDragOver={interactive ? event => {
            const types = Array.from(event.dataTransfer?.types ?? []);
            const isField = !!getActiveDraggedFieldId() || types.includes(FIELD_DRAG_TYPE);
            const isCol = !!draggingCol || types.includes(COLUMN_DRAG_TYPE);
            if (!isField && !isCol) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.dataTransfer) event.dataTransfer.dropEffect = isCol ? 'move' : 'copy';
            const side = dragSide(event);
            if (dropTarget?.columnId !== column.id || dropTarget.side !== side) setDropTarget({ columnId: column.id, side });
          } : undefined}
          onDragLeave={interactive ? event => {
            const related = event.relatedTarget as Node | null;
            if (!related || !event.currentTarget.contains(related)) {
              setDropTarget(current => current?.columnId === column.id ? null : current);
            }
          } : undefined}
          onDrop={interactive ? event => {
            const side = dragSide(event);
            setDropTarget(null);
            const movedCol = event.dataTransfer?.getData(COLUMN_DRAG_TYPE) || draggingCol || '';
            setDraggingCol(null);
            if (movedCol) {
              event.preventDefault();
              event.stopPropagation();
              if (movedCol !== column.id) onReorderColumn?.(movedCol, column.id);
              return;
            }
            const fieldId = event.dataTransfer?.getData(FIELD_DRAG_TYPE) || getActiveDraggedFieldId() || '';
            if (fieldId) {
              event.preventDefault();
              event.stopPropagation();
              setActiveDraggedField(null);
              onDropFieldAt?.(fieldId, column.id, side);
            }
          } : undefined}
        >
          {interactive ? <span className="drp-th-inner">
            <span className="drp-th-grip" aria-hidden="true">⠿</span>
            <span className="drp-th-label">{label}</span>
            {onRemoveColumn && <button
              type="button"
              className="drp-th-remove"
              aria-label={t('removeColumnNamed', { label })}
              onClick={event => { event.stopPropagation(); onRemoveColumn(column.id); }}
            >✕</button>}
          </span> : label}
        </th>;
      })}</tr></thead>
      {body}
    </table>
    {result.hasMore && <p className="drp-caption">{t('previewLimit')}</p>}
  </div>;
});
