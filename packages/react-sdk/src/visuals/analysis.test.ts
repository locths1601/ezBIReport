import { describe, expect, it } from 'vitest';
import type { DatasetDefinition, QueryRequest, QueryResult } from '@drp/contracts';
import { bindField, compactEncoding, deriveEncoding, normalizeQuery } from './registry';
import { dateHierarchy, drillSpec } from './analysis';
import { filtersForValue, formatPeriod } from './periods';
import { buildVisualModel } from './chart-model';

const dataset: DatasetDefinition = {
  schemaVersion: 1, id: 'sales.orders', version: 1, name: 'Sales', description: '', grain: 'One row per order',
  fields: [
    { id: 'orderDate', label: 'Order date', dataType: 'date', role: 'dimension', allowedAggregations: ['count'], filterable: true, sortable: true },
    { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', allowedAggregations: ['count', 'countDistinct'], filterable: true, sortable: true },
    { id: 'revenue', label: 'Revenue', dataType: 'decimal', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
  ],
};
const monthly: QueryRequest = {
  schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['orderDate'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'drp_m_0' }],
  filters: [], sort: [{ field: 'orderDate', direction: 'asc' }], limit: 500, timeGrains: { orderDate: 'month' }, topN: { by: 'drp_m_0', n: 5, direction: 'top' },
};

describe('time grains and drill-down', () => {
  it('labels periods and filters a period by date range', () => {
    expect(formatPeriod('2026-04-01', 'month')).toBe('Apr 2026');
    expect(formatPeriod('2026-04-01', 'quarter')).toBe('Q2 2026');
    expect(formatPeriod('2026-01-01', 'year')).toBe('2026');
    expect(filtersForValue('orderDate', '2026-12-01', 'month')).toEqual([{ field: 'orderDate', op: 'gte', value: '2026-12-01' }, { field: 'orderDate', op: 'lt', value: '2027-01-01' }]);
    expect(filtersForValue('region', 'North')).toEqual([{ field: 'region', op: 'eq', value: 'North' }]);
  });

  it('drills like the server: next level, period range, sort follows the category', () => {
    const widget = {
      type: 'column' as const, query: monthly,
      encoding: { category: ['orderDate'], values: ['drp_m_0'], drillLevels: [{ field: 'orderDate', timeGrain: 'month' as const }, { field: 'orderDate', timeGrain: 'day' as const }, { field: 'region' }] },
    };
    const days = drillSpec(widget, ['2026-04-01']);
    expect(days.query.timeGrains).toEqual({ orderDate: 'day' });
    expect(days.query.filters).toEqual([{ field: 'orderDate', op: 'gte', value: '2026-04-01' }, { field: 'orderDate', op: 'lt', value: '2026-05-01' }]);
    const regions = drillSpec(widget, ['2026-04-01', '2026-04-03']);
    expect(regions.query.dimensions).toEqual(['region']);
    expect(regions.query.timeGrains).toBeUndefined();
    expect(regions.query.sort).toEqual([{ field: 'region', direction: 'asc' }]);
    expect(regions.encoding?.category).toEqual(['region']);
    expect(drillSpec(widget, []).query).toBe(monthly);
    expect(dateHierarchy('orderDate', 'quarter').map(level => level.timeGrain)).toEqual(['quarter', 'month', 'day']);
  });

  it('keeps grains, Top N and drill levels consistent with the fields', () => {
    expect(normalizeQuery({ ...monthly, measures: [] }).topN).toBeUndefined();
    expect(normalizeQuery({ ...monthly, dimensions: [] }).timeGrains).toBeUndefined();
    const levels = [{ field: 'orderDate' }, { field: 'region' }];
    expect(compactEncoding({ category: ['orderDate'], drillLevels: levels }).drillLevels).toEqual(levels);
    expect(compactEncoding({ category: ['region'], drillLevels: levels }).drillLevels).toBeUndefined();
  });

  it('counts a text field dropped into Values, distinct when the dataset allows it', () => {
    const bar = { type: 'bar' as const, query: monthly, encoding: deriveEncoding('bar', monthly) };
    const outcome = bindField(bar, dataset.fields[1]!, 'values');
    if ('error' in outcome) throw new Error(outcome.error);
    expect(outcome.spec.query.measures.at(-1)).toMatchObject({ field: 'region', aggregation: 'countDistinct' });
  });

  it('shows period labels on the axis and reports the grain for cross-filtering', () => {
    const result: QueryResult = {
      columns: [{ id: 'orderDate', label: 'Order date', dataType: 'date' }, { id: 'drp_m_0', label: 'Revenue', dataType: 'decimal' }],
      rows: [{ orderDate: '2026-01-01', drp_m_0: 300 }, { orderDate: '2026-02-01', drp_m_0: 200 }],
      hasMore: false,
    };
    const model = buildVisualModel({ type: 'column', result, query: monthly, encoding: { category: ['orderDate'], values: ['drp_m_0'] } });
    if (model.kind !== 'chart') throw new Error(model.kind);
    expect(model.points.map(point => point.label)).toEqual(['Jan 2026', 'Feb 2026']);
    expect(model.points[0]!.raw).toBe('2026-01-01');
    expect(model.grain).toBe('month');
  });
});
