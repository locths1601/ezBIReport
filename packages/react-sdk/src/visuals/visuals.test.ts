import { describe, expect, it } from 'vitest';
import type { DatasetDefinition, QueryRequest, QueryResult } from '@drp/contracts';
import {
  adaptToVisual, bindField, columnLabelsFor, dashboardWidgetsOf, defaultSpecForVisual, deriveEncoding, isIdentifierLike, missingRoles, moveBinding, preferredCategory, preferredValue,
  unbindField, visualHints, visualTitle, wellsFor, withReadableDefaults,
  type VisualSpec,
} from './registry';
import { buildVisualModel, paletteFor } from './chart-model';

const dataset: DatasetDefinition = {
  schemaVersion: 1, id: 'sales.orders', version: 1, name: 'Sales', description: '', grain: 'One row per order',
  fields: [
    { id: 'order_date', label: 'Order date', dataType: 'date', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
    { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
    { id: 'category', label: 'Category', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
    { id: 'revenue', label: 'Revenue', dataType: 'decimal', role: 'measure', allowedAggregations: ['sum', 'avg'], filterable: true, sortable: true },
    { id: 'units', label: 'Units', dataType: 'integer', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
  ],
};
const field = (id: string) => dataset.fields.find(item => item.id === id)!;
const base: QueryRequest = {
  schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'drp_m_0' }], filters: [], sort: [{ field: 'drp_m_0', direction: 'desc' }], limit: 500,
};
const spec = (type: VisualSpec['type'], query: QueryRequest = base): VisualSpec => ({ type, query, encoding: deriveEncoding(type, query) });
const bound = (outcome: ReturnType<typeof bindField>) => {
  if ('error' in outcome) throw new Error(outcome.error);
  return outcome;
};

describe('visual registry field wells', () => {
  it('maps the encoding onto the wells of each visual', () => {
    const wells = wellsFor(spec('bar'));
    expect(wells.category?.map(item => item.fieldId)).toEqual(['region']);
    expect(wells.values?.map(item => item.fieldId)).toEqual(['revenue']);
    expect(wells.series).toEqual([]);
    const table = wellsFor(spec('table'));
    expect([...table.category!, ...table.values!].map(item => item.fieldId)).toEqual(['region', 'revenue']);
    expect(missingRoles(spec('bar'))).toEqual([]);
    expect(missingRoles(spec('bar', { ...base, dimensions: [] })).map(role => role.label)).toEqual(['Category']);
  });

  it('adds values as extra series, replaces the single category and splits by a legend', () => {
    const withUnits = bound(bindField(spec('bar'), field('units')));
    expect(withUnits.spec.query.measures.map(item => item.field)).toEqual(['revenue', 'units']);
    expect(withUnits.spec.encoding).toEqual({ category: ['region'], values: ['drp_m_0', 'drp_m_1'] });
    const replaced = bound(bindField(spec('bar'), field('category')));
    expect(replaced.spec.query.dimensions).toEqual(['category']);
    expect(replaced.replaced).toBe('region');
    const legend = bound(bindField(spec('stackedColumn'), field('category'), 'series'));
    expect(legend.spec.encoding).toEqual({ category: ['region'], series: 'category', values: ['drp_m_0'] });
    expect(legend.spec.query.dimensions).toEqual(['region', 'category']);
    // With a legend, a chart shows one value.
    expect(bindField(legend.spec, field('units'), 'values')).toEqual({ error: expect.stringContaining('Remove the Legend') });
    expect(bindField(spec('kpi', { ...base, dimensions: [] }), field('region'))).toEqual({ error: expect.stringContaining('single number') });
    expect(bindField(spec('slicer', { ...base, measures: [] }), field('revenue'))).toEqual({ error: expect.stringContaining('lists the values') });
  });

  it('drops sort entries for removed fields and reorders values', () => {
    const removed = unbindField(spec('bar'), 'values', 0);
    expect(removed.query.measures).toEqual([]);
    expect(removed.query.sort).toEqual([]);
    const two = { ...base, measures: [...base.measures, { field: 'units', aggregation: 'sum' as const, alias: 'drp_m_1' }] };
    const moved = moveBinding(spec('bar', two), 'values', 1, -1);
    expect(moved.encoding?.values).toEqual(['drp_m_1', 'drp_m_0']);
    expect(moved.query.measures.map(item => item.field)).toEqual(['units', 'revenue']);
  });

  it('sets fields aside when a visual cannot show them and restores them on the way back', () => {
    const table = { ...base, dimensions: ['region', 'category'], measures: [...base.measures, { field: 'units', aggregation: 'sum' as const, alias: 'drp_m_1' }] };
    const pie = adaptToVisual('pie', spec('table', table));
    expect(pie.spec.query.dimensions).toEqual(['region']);
    expect(pie.spec.query.measures.map(item => item.field)).toEqual(['revenue']);
    expect(pie.stash.dimensions).toEqual(['category']);
    const kpi = adaptToVisual('kpi', pie.spec, pie.stash);
    expect(kpi.spec.query.dimensions).toEqual([]);
    expect(kpi.spec.query.sort).toEqual([]);
    const back = adaptToVisual('table', kpi.spec, kpi.stash);
    expect(back.spec.query.dimensions).toEqual(['region', 'category']);
    expect(back.spec.query.measures.map(item => item.field)).toEqual(['revenue', 'units']);
    // Bar → combo: the second value becomes a line.
    const combo = adaptToVisual('combo', spec('bar', table));
    expect(combo.spec.encoding).toEqual({ category: ['region'], values: ['drp_m_0'], secondaryValues: ['drp_m_1'] });
    expect(missingRoles(combo.spec)).toEqual([]);
  });

  it('starts visuals with sensible fields from the dataset', () => {
    expect(defaultSpecForVisual('line', dataset, base).query.dimensions).toEqual(['order_date']);
    const empty = { ...base, dimensions: [], measures: [], sort: [] };
    const pie = defaultSpecForVisual('pie', dataset, empty);
    expect(pie.query.dimensions).toEqual(['region']);
    expect(pie.query.measures.map(item => item.field)).toEqual(['revenue']);
    const scatter = defaultSpecForVisual('scatter', dataset, base);
    expect(scatter.encoding?.values).toHaveLength(2);
    expect(missingRoles(scatter)).toEqual([]);
    const slicer = defaultSpecForVisual('slicer', dataset, base);
    expect(slicer.query).toMatchObject({ dimensions: ['region'], measures: [] });
    expect(missingRoles(defaultSpecForVisual('stackedColumn', dataset, base))).toEqual([]);
  });

  it('opens with readable choices for end users (no identifiers as categories, record counts first)', () => {
    const turnover: DatasetDefinition = {
      ...dataset, id: 'hr.turnover', name: 'Turnover',
      fields: [
        { id: 'employeeAtId', label: 'Badge', dataType: 'string', role: 'dimension', allowedAggregations: ['count', 'countDistinct'], filterable: true, sortable: true },
        { id: 'fullName', label: 'Name', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
        { id: 'joinedDate', label: 'Joined', dataType: 'date', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
        { id: 'seniority', label: 'Seniority', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
        { id: 'department', label: 'Department', dataType: 'string', role: 'dimension', allowedAggregations: ['count', 'countDistinct'], filterable: true, sortable: true },
        { id: 'quitInProbation', label: 'Quit in probation', dataType: 'integer', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
      ],
    };
    expect(['employeeAtId', 'orderCode', 'fullName', 'id', 'email'].every(id => isIdentifierLike({ id }))).toBe(true);
    expect(['department', 'directManager', 'region', 'valid', 'income'].some(id => isIdentifierLike({ id }))).toBe(false);
    expect(preferredCategory(turnover)?.id).toBe('department');
    expect(preferredCategory(dataset)?.id).toBe('region');
    expect(preferredValue(turnover)).toEqual({ field: 'employeeAtId', aggregation: 'count', alias: 'drp_m_0' });
    expect(preferredValue(dataset)).toEqual({ field: 'revenue', aggregation: 'sum', alias: 'drp_m_0' });
  });

  it('ranks category charts and reads date charts by month, unless the author chose an order', () => {
    const unsorted = { ...base, sort: [] };
    expect(withReadableDefaults(spec('bar', unsorted), dataset).query.sort).toEqual([{ field: 'drp_m_0', direction: 'desc' }]);
    expect(withReadableDefaults(spec('pie', unsorted), dataset).query.sort).toEqual([{ field: 'drp_m_0', direction: 'desc' }]);
    expect(withReadableDefaults(spec('funnel', unsorted), dataset).query.sort).toEqual([]);
    expect(withReadableDefaults(spec('bar', { ...unsorted, sort: [{ field: 'region', direction: 'asc' }] }), dataset).query.sort).toEqual([{ field: 'region', direction: 'asc' }]);
    const trend = withReadableDefaults(spec('line', { ...unsorted, dimensions: ['order_date'] }), dataset).query;
    expect(trend.timeGrains).toEqual({ order_date: 'month' });
    expect(trend.sort).toEqual([{ field: 'order_date', direction: 'asc' }]);
    expect(withReadableDefaults(spec('line', { ...unsorted, dimensions: ['order_date'], timeGrains: { order_date: 'quarter' } }), dataset).query.timeGrains).toEqual({ order_date: 'quarter' });
    expect(defaultSpecForVisual('line', dataset, base).query.timeGrains).toEqual({ order_date: 'month' });
    // Replacing the axis keeps the chart readable: monthly dates, and categories ranked again.
    const second = { ...dataset, fields: [...dataset.fields, { id: 'ship_date', label: 'Ship date', dataType: 'date' as const, role: 'dimension' as const, allowedAggregations: [], filterable: true, sortable: true }] };
    const line = defaultSpecForVisual('line', second, base);
    const moved = bound(bindField(line, second.fields.at(-1)!, 'category')).spec.query;
    expect(moved.timeGrains).toEqual({ ship_date: 'month' });
    expect(moved.sort).toEqual([{ field: 'ship_date', direction: 'asc' }]);
    const bar = bound(bindField(spec('bar', { ...base, sort: [{ field: 'region', direction: 'asc' }] }), field('category'), 'category')).spec.query;
    expect(bar.sort).toEqual([{ field: 'drp_m_0', direction: 'desc' }]);
  });

  it('labels every field for captions and lets a named KPI read its own name', () => {
    const kpi = { ...base, dimensions: [], sort: [] };
    expect(columnLabelsFor(kpi, dataset)).toMatchObject({ region: 'Region', order_date: 'Order date', drp_m_0: 'Revenue' });
    expect(columnLabelsFor(kpi, dataset, { type: 'kpi', title: 'Total sales' })?.drp_m_0).toBe('Total sales');
    expect(columnLabelsFor(base, dataset, { type: 'bar', title: 'Sales by region' })?.drp_m_0).toBe('Revenue');
  });

  it('ignores the report designer helper measures', () => {
    const helper = { ...base, measures: [...base.measures, { field: 'revenue', aggregation: 'count' as const, alias: 'drp_internal_count_0' }] };
    expect(wellsFor(spec('bar', helper)).values).toHaveLength(1);
    expect(adaptToVisual('bar', spec('bar', helper)).spec.query.measures).toHaveLength(1);
  });

  it('writes readable titles, honours custom titles and gives suggestions', () => {
    expect(visualTitle(spec('bar'), dataset)).toBe('Revenue by Region');
    expect(visualTitle({ ...spec('bar'), title: 'Sales map' }, dataset)).toBe('Sales map');
    expect(visualTitle(spec('kpi', { ...base, dimensions: [], measures: [{ field: 'revenue', aggregation: 'avg' }] }), dataset)).toBe('Average Revenue');
    expect(visualTitle(spec('table', { ...base, dimensions: ['region', 'category', 'order_date'] }), dataset)).toBe('Region, Category, Order date and 1 more');
    const stacked = { type: 'stackedColumn' as const, query: { ...base, dimensions: ['region', 'category'] }, encoding: { category: ['region'], series: 'category', values: ['drp_m_0'] } };
    expect(visualTitle(stacked, dataset)).toBe('Revenue by Region and Category');
    expect(visualHints(spec('bar', { ...base, dimensions: ['order_date'] }), dataset).map(hint => hint.suggest)).toContain('line');
  });

  it('reads v1 and v2 dashboard definitions', () => {
    const widget = { id: 'w', type: 'bar' as const, query: base, layout: { x: 0, y: 0, w: 6, h: 4 } };
    expect(dashboardWidgetsOf({ schemaVersion: 1, kind: 'dashboard', name: 'D', widgets: [widget] })[0]!.encoding).toEqual({ category: ['region'], values: ['drp_m_0'] });
    const v2 = { schemaVersion: 2 as const, kind: 'dashboard' as const, name: 'D', pages: [{ id: 'p', name: 'P', widgets: [{ ...widget, encoding: { category: ['region'], values: ['drp_m_0'] } }] }, { id: 'q', name: 'Q', widgets: [{ ...widget, id: 'x', encoding: { values: ['drp_m_0'] } }] }] };
    expect(dashboardWidgetsOf(v2).map(item => item.id)).toEqual(['w', 'x']);
  });
});

describe('chart model', () => {
  const result: QueryResult = {
    columns: [{ id: 'region', label: 'Region', dataType: 'string' }, { id: 'drp_m_0', label: 'Revenue', dataType: 'decimal' }, { id: 'drp_m_1', label: 'Units', dataType: 'integer' }],
    rows: [{ region: 'North', drp_m_0: 300, drp_m_1: 3 }, { region: 'South', drp_m_0: -20, drp_m_1: 2 }],
    hasMore: false,
  };
  const twoValues: QueryRequest = { ...base, measures: [...base.measures, { field: 'units', aggregation: 'sum', alias: 'drp_m_1' }] };

  it('draws one bar series per value, keeps negative values and dims unselected categories', () => {
    const model = buildVisualModel({ type: 'bar', result, query: twoValues, activeFilter: { field: 'region', value: 'North' } });
    expect(model.kind).toBe('chart');
    if (model.kind !== 'chart') return;
    const series = (model.option as { series: { name: string; data: { value: number; itemStyle?: { opacity: number } }[] }[] }).series;
    expect(series.map(item => item.name)).toEqual(['Revenue', 'Units']);
    expect(series[0]!.data.map(point => point.value)).toEqual([300, -20]);
    expect(series[0]!.data[1]!.itemStyle?.opacity).toBe(0.3);
    expect(model.selectedIndex).toBe(0);
    expect(model.points[1]!.summary).toBe('South: Revenue -20, Units 2');
    expect(model.ariaLabel).toBe('Revenue, Units by Region');
  });

  it('falls back to a table for pie charts with negative values', () => {
    expect(buildVisualModel({ type: 'pie', result, query: base })).toEqual({ kind: 'table', note: 'Negative values are shown in a table to preserve their sign.' });
  });

  it('pivots a legend into stacked series and scales 100% stacks', () => {
    const pivot: QueryResult = {
      columns: [{ id: 'region', label: 'Region', dataType: 'string' }, { id: 'category', label: 'Category', dataType: 'string' }, { id: 'drp_m_0', label: 'Revenue', dataType: 'decimal' }],
      rows: [{ region: 'North', category: 'A', drp_m_0: 100 }, { region: 'North', category: 'B', drp_m_0: 300 }, { region: 'South', category: 'A', drp_m_0: 50 }],
      hasMore: false,
    };
    const encoding = { category: ['region'], series: 'category', values: ['drp_m_0'] };
    const stacked = buildVisualModel({ type: 'stackedColumn', result: pivot, encoding });
    if (stacked.kind !== 'chart') throw new Error(stacked.kind);
    const series = (stacked.option as { series: { name: string; stack?: string; data: { value: number }[] }[] }).series;
    expect(series.map(item => [item.name, item.stack, item.data.map(point => point.value)])).toEqual([['A', 'total', [100, 50]], ['B', 'total', [300, 0]]]);
    expect(stacked.categoryAxis).toBe('x');
    const percent = buildVisualModel({ type: 'percentStackedColumn', result: pivot, encoding });
    if (percent.kind !== 'chart') throw new Error(percent.kind);
    expect((percent.option as { series: { data: { value: number }[] }[] }).series[0]!.data.map(point => point.value)).toEqual([25, 100]);
  });

  it('builds combo, scatter, gauge, card, matrix and slicer models', () => {
    const two: QueryResult = {
      columns: [{ id: 'region', label: 'Region', dataType: 'string' }, { id: 'drp_m_0', label: 'Revenue', dataType: 'decimal' }, { id: 'drp_m_1', label: 'Units', dataType: 'integer' }],
      rows: [{ region: 'North', drp_m_0: 300, drp_m_1: 3 }, { region: 'South', drp_m_0: 200, drp_m_1: 2 }],
      hasMore: false,
    };
    const combo = buildVisualModel({ type: 'combo', result: two, encoding: { category: ['region'], values: ['drp_m_0'], secondaryValues: ['drp_m_1'] } });
    if (combo.kind !== 'chart') throw new Error(combo.kind);
    const comboSeries = (combo.option as { series: { type: string; yAxisIndex?: number }[] }).series;
    expect(comboSeries.map(item => [item.type, item.yAxisIndex])).toEqual([['bar', 0], ['line', 1]]);
    const scatter = buildVisualModel({ type: 'scatter', result: two, encoding: { category: ['region'], values: ['drp_m_0', 'drp_m_1'] }, interactive: true });
    if (scatter.kind !== 'chart') throw new Error(scatter.kind);
    expect(scatter.points.map(point => point.raw)).toEqual(['North', 'South']);
    expect(scatter.points[0]!.summary).toBe('North: Revenue 300, Units 3');
    const gauge = buildVisualModel({ type: 'gauge', result: { ...two, rows: [{ drp_m_0: 640 }] }, encoding: { values: ['drp_m_0'] }, options: { gaugeMax: 1000, gaugeTarget: 800 } });
    expect(gauge.kind === 'chart' && gauge.ariaLabel).toBe('Revenue: 640 of 1,000, target 800');
    expect(buildVisualModel({ type: 'card', result: two, encoding: { values: ['drp_m_0', 'drp_m_1'] } })).toEqual({ kind: 'card', items: [{ label: 'Revenue', value: '300' }, { label: 'Units', value: '3' }] });
    const matrix = buildVisualModel({ type: 'matrix', result: two, encoding: { category: ['region'], values: ['drp_m_0'] } });
    expect(matrix.kind === 'matrix' && matrix.matrix.totals).toEqual(['500']);
    expect(buildVisualModel({ type: 'slicer', result: two, encoding: { category: ['region'] } })).toEqual({ kind: 'slicer', fieldId: 'region', label: 'Region', values: [{ raw: 'North', label: 'North' }, { raw: 'South', label: 'South' }] });
  });

  it('builds a KPI from the first value and puts the custom color first', () => {
    const model = buildVisualModel({ type: 'kpi', result: { ...result, rows: [{ drp_m_0: 1250.5 }] }, query: { ...base, dimensions: [] } });
    expect(model).toEqual({ kind: 'kpi', label: 'Revenue', value: '1,250.5', caption: 'For the selected dataset' });
    expect(paletteFor({ colorTheme: 'ocean', primaryColor: '#123456' })[0]).toBe('#123456');
  });

  it('avoids date-part integers like BirthDay when choosing a default measure', () => {
    const hr: DatasetDefinition = {
      ...dataset, id: 'hr.staff', name: 'Staff',
      fields: [
        { id: 'Department', label: 'Department', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
        { id: 'BirthDay', label: 'Birth day', dataType: 'integer', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
        { id: 'BirthMonth', label: 'Birth month', dataType: 'integer', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
        { id: 'SeniorityYears', label: 'Seniority', dataType: 'decimal', role: 'measure', allowedAggregations: ['avg'], filterable: true, sortable: true },
      ],
    };
    expect(preferredValue(hr)).toEqual({ field: 'SeniorityYears', aggregation: 'avg', alias: 'drp_m_0' });
  });

  it('prevents bar label clipping, localizes blank categories, and stacks donut legends cleanly in narrow containers', () => {
    const withBlank: QueryResult = {
      columns: [{ id: 'region', label: 'Region', dataType: 'string' }, { id: 'drp_m_0', label: 'Revenue', dataType: 'decimal' }],
      rows: [{ region: 'Assembly - polishing #506050', drp_m_0: 100 }, { region: null, drp_m_0: 20 }],
      hasMore: false,
    };
    const bar = buildVisualModel({ type: 'bar', result: withBlank, query: base, locale: 'vi' });
    if (bar.kind !== 'chart') throw new Error(bar.kind);
    const barOption = bar.option as { grid: { outerBoundsMode?: string; outerBoundsContain?: string }; xAxis: { axisLabel?: { hideOverlap?: boolean } } };
    expect(barOption.grid.outerBoundsMode).toBe('same');
    expect(barOption.grid.outerBoundsContain).toBe('axisLabel');
    expect(barOption.xAxis.axisLabel?.hideOverlap).toBe(true);
    expect(bar.points[1]!.label).toBe('(Trống)');

    const donutWide = buildVisualModel({ type: 'donut', result: withBlank, query: base, narrow: false });
    if (donutWide.kind !== 'chart') throw new Error(donutWide.kind);
    const wideOpt = donutWide.option as { series: { center: string[]; radius: string[] }[]; legend: { orient?: string } };
    expect(wideOpt.series[0]!.center).toEqual(['33%', '50%']);
    expect(wideOpt.series[0]!.radius).toEqual(['42%', '62%']);
    expect(wideOpt.legend.orient).toBe('vertical');

    const donutNarrow = buildVisualModel({ type: 'donut', result: withBlank, query: base, narrow: true });
    if (donutNarrow.kind !== 'chart') throw new Error(donutNarrow.kind);
    const narrowOpt = donutNarrow.option as { series: { center: string[]; radius: string[] }[]; legend: { orient?: string; bottom?: number } };
    expect(narrowOpt.legend.orient).toBe('horizontal');
    expect(narrowOpt.legend.bottom).toBe(2);
    expect(narrowOpt.series[0]!.center).toEqual(['50%', '42%']);
  });
});
