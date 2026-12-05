import type { QueryColumn, QueryRequest, QueryResult, Scalar, TimeGrain, WidgetEncoding, WidgetOptions } from '@drp/contracts';
import { formatPeriod, isPeriodStart } from './periods';
import type { EChartsCoreOption } from 'echarts/core';
import { numberFormat, translate, type DrpLocale } from '../i18n/core';
import { commonMessages } from '../i18n/messages/common';
import { derivedMessages } from '../i18n/messages/derived';
import { HELPER_ALIAS_PREFIX, MAX_SERIES, deriveEncoding, isHelperMeasure, listOf, measureOutputId, type VisualType } from './registry';

export interface ActiveSelection { field: string; value: Scalar }

export const COLOR_THEMES: Record<string, string[]> = {
  emerald: ['#2a7a54', '#286e8a', '#e09843', '#7c5ba8', '#d96c4d', '#56b28a', '#4c8ca5', '#a878bd'],
  ocean: ['#1d4ed8', '#0891b2', '#f59e0b', '#7c3aed', '#db2777', '#3b82f6', '#14b8a6', '#64748b'],
  sunset: ['#e11d48', '#ea580c', '#f59e0b', '#9333ea', '#0f766e', '#be123c', '#c026d3', '#475569'],
  monochrome: ['#1e293b', '#475569', '#64748b', '#94a3b8', '#334155', '#0f172a', '#cbd5e1', '#52525b'],
};

export function paletteFor(options?: WidgetOptions): string[] {
  const theme = (options?.colorTheme && COLOR_THEMES[options.colorTheme]) || COLOR_THEMES.emerald!;
  return options?.primaryColor ? [options.primaryColor, ...theme.filter(color => color.toLowerCase() !== options.primaryColor!.toLowerCase())] : theme;
}

export function getPrimaryColor(options?: WidgetOptions, fallback = '#2a7a54'): string {
  if (options?.primaryColor) return options.primaryColor;
  if (options?.colorTheme && COLOR_THEMES[options.colorTheme]) return COLOR_THEMES[options.colorTheme]![0]!;
  return fallback;
}

const compactOptions: Intl.NumberFormatOptions = { notation: 'compact', maximumFractionDigits: 1 };

/** A cell value for display; numbers follow the UI locale (ADR-033 D5). */
export function formatScalar(value: Scalar | undefined, locale: DrpLocale = 'en'): string {
  if (value === null || value === undefined) return '—';
  return typeof value === 'number' ? numberFormat(locale, { maximumFractionDigits: 2 }).format(value) : String(value);
}

function toNumber(value: Scalar | undefined): number {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : 0;
}

const isNumeric = (column: QueryColumn) => column.dataType === 'decimal' || column.dataType === 'integer';

/** Finds the category column and value columns, using the widget query when it is available. */
export function resolveColumns(result: QueryResult, query?: QueryRequest): { dimension?: QueryColumn; measures: QueryColumn[] } {
  const byId = (id: string) => result.columns.find(column => column.id === id);
  if (query) {
    const dimension = query.dimensions[0] ? byId(query.dimensions[0]) : undefined;
    const measures = query.measures.filter(measure => !isHelperMeasure(measure)).map(measure => byId(measureOutputId(measure))).filter((column): column is QueryColumn => Boolean(column));
    if (measures.length && (dimension || !query.dimensions.length)) return { dimension, measures };
  }
  const dimension = result.columns.find(column => !isNumeric(column));
  const measures = result.columns.filter(column => isNumeric(column) && column !== dimension && !column.id.startsWith(HELPER_ALIAS_PREFIX));
  return { dimension, measures };
}

export interface ChartPoint { label: string; raw: Scalar; summary: string }
export interface MatrixModel {
  rowLabels: string[];
  columnLabel?: string;
  columnKeys: string[];
  valueLabels: string[];
  rows: { labels: string[]; raw: Scalar; cells: string[]; total: string[] }[];
  totals: string[];
  dimensionId: string;
}

export type VisualModel =
  | { kind: 'table'; note?: string }
  | { kind: 'kpi'; label: string; value: string; caption: string }
  | { kind: 'card'; items: { label: string; value: string }[] }
  | { kind: 'matrix'; matrix: MatrixModel }
  | { kind: 'slicer'; fieldId: string; label: string; values: { raw: Scalar; label: string }[] }
  | { kind: 'chart'; option: EChartsCoreOption; ariaLabel: string; dimensionId: string; points: ChartPoint[]; selectedIndex: number; categoryAxis?: 'x' | 'y'; grain?: TimeGrain };

export interface VisualModelInput {
  type: VisualType | string;
  result: QueryResult;
  options?: WidgetOptions;
  query?: QueryRequest;
  /** Dashboard v2 field wells. Derived from the query when absent. */
  encoding?: WidgetEncoding;
  activeFilter?: ActiveSelection | null;
  interactive?: boolean;
  reducedMotion?: boolean;
  /** UI locale for numbers (default `en`). */
  locale?: DrpLocale;
  /** Dataset labels by output column id; they replace the labels sent by the server. */
  columnLabels?: Record<string, string>;
  /** Narrow container flag (`true` under ~380px) so pie/donut legends stack cleanly below the ring. */
  narrow?: boolean;
}


const AXIS_TEXT = '#55706a';
const GRID_LINE = '#e5ecea';
const LABEL_TEXT = '#1d3a33';

function legendPlacement(position: WidgetOptions['legendPosition']) {
  switch (position) {
    case 'top': return { top: 0, left: 'center', orient: 'horizontal' };
    case 'bottom': return { bottom: 2, left: 'center', orient: 'horizontal' };
    // Side legends keep a margin: at 0 the last characters (often the share, "91.0%") are clipped by the card edge.
    case 'left': return { left: 8, top: 'middle', orient: 'vertical' };
    default: return { right: 8, top: 'middle', orient: 'vertical' };
  }
}

function legendSpace(show: boolean, position: WidgetOptions['legendPosition']) {
  if (!show) return {};
  if (position === 'top') return { top: 34 };
  if (position === 'bottom') return { bottom: 34 };
  if (position === 'left') return { left: 120 };
  return { right: 120 };
}

const BAR_TYPES = new Set(['bar', 'column', 'stackedBar', 'stackedColumn', 'percentStackedColumn']);
const LINE_TYPES = new Set(['line', 'area', 'stackedArea']);
const SHARE_TYPES = new Set(['pie', 'donut', 'treemap', 'funnel']);

export function buildVisualModel(input: VisualModelInput): VisualModel {
  const { type, result, options, query, activeFilter, interactive = false, reducedMotion = false, columnLabels, locale = 'en', narrow = false } = input;
  // Locale-bound formatters; ECharts calls the closures later, so they capture the locale here.
  const formatScalar = (value: Scalar | undefined) => formatScalarIn(value, locale);
  const compactFormat = numberFormat(locale, compactOptions);
  if (type === 'table' || !result.rows.length) return { kind: 'table' };
  const relabel = (column: QueryColumn): QueryColumn => columnLabels?.[column.id] ? { ...column, label: columnLabels[column.id]! } : column;
  const byId = (id: string | undefined) => {
    const column = id ? result.columns.find(item => item.id === id) : undefined;
    return column && relabel(column);
  };

  // Field wells: from the encoding, or derived from the query, or guessed from the result columns.
  let encoding = input.encoding ?? (query ? deriveEncoding(type as VisualType, query) : undefined);
  if (!encoding || (!listOf(encoding, 'values').some(id => byId(id)) && type !== 'slicer')) {
    const resolved = resolveColumns(result, query);
    encoding = { category: resolved.dimension ? [resolved.dimension.id] : [], values: resolved.measures.map(column => column.id) };
  }
  const category = byId(listOf(encoding, 'category')[0]);
  const grainOf = (column: QueryColumn | undefined) => column ? query?.timeGrains?.[column.id] : undefined;
  const label = (raw: Scalar | undefined, column: QueryColumn | undefined) => {
    if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) return translate(commonMessages, locale, 'blankValue');
    const grain = grainOf(column);
    // While a new grain is loading the result still holds plain dates; label them as dates.
    return grain && isPeriodStart(raw, grain) ? formatPeriod(raw, grain) : formatScalar(raw);
  };
  const series = byId(encoding.series);
  const values = listOf(encoding, 'values').map(byId).filter((column): column is QueryColumn => Boolean(column));
  const secondary = listOf(encoding, 'secondaryValues').map(byId).filter((column): column is QueryColumn => Boolean(column));
  const tooltipColumns = listOf(encoding, 'tooltips').map(byId).filter((column): column is QueryColumn => Boolean(column));
  const size = byId(encoding.size);
  // People read the field's label ("Department"), never its id ("department").
  const filterLabel = activeFilter ? columnLabels?.[activeFilter.field] ?? result.columns.find(column => column.id === activeFilter.field)?.label ?? activeFilter.field : '';
  // UX-009 U9: no caption without a filter — the default "for the selected dataset" line was noise on every card.
  const caption = activeFilter ? translate(derivedMessages, locale, 'kpi.filtered', { field: filterLabel, value: String(activeFilter.value) }) : '';

  if (type === 'slicer') {
    if (!category) return { kind: 'table' };
    const seen = new Set<string>();
    const items = result.rows.map(row => row[category.id] ?? null).filter(raw => {
      const key = JSON.stringify(raw);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return { kind: 'slicer', fieldId: category.id, label: category.label, values: items.map(raw => ({ raw, label: label(raw, category) })) };
  }
  if (type === 'kpi') {
    const measure = values[0];
    if (!measure) return { kind: 'table' };
    return { kind: 'kpi', label: measure.label, value: formatScalar(result.rows[0]?.[measure.id]), caption };
  }
  if (type === 'card') {
    if (!values.length) return { kind: 'table' };
    return { kind: 'card', items: values.map(measure => ({ label: measure.label, value: formatScalar(result.rows[0]?.[measure.id]) })) };
  }
  if (type === 'matrix') return matrixModel(result, encoding, byId, locale) ?? { kind: 'table' };

  const palette = paletteFor(options);
  const common = { animation: !reducedMotion, animationDuration: 350, color: palette, textStyle: { fontFamily: 'inherit', color: AXIS_TEXT } };
  const cursor = interactive ? 'pointer' : 'default';
  const showLabels = options?.showDataLabels ?? !LINE_TYPES.has(type);

  if (type === 'gauge') {
    const measure = values[0];
    if (!measure) return { kind: 'table' };
    const value = toNumber(result.rows[0]?.[measure.id]);
    const target = options?.gaugeTarget;
    const max = options?.gaugeMax && options.gaugeMax > 0 ? options.gaugeMax : niceMax(Math.max(value, target ?? 0) * 1.25);
    return {
      kind: 'chart', dimensionId: '', points: [], selectedIndex: -1,
      ariaLabel: `${measure.label}: ${formatScalar(value)} of ${formatScalar(max)}${target !== undefined ? `, target ${formatScalar(target)}` : ''}`,
      option: {
        ...common,
        series: [
          {
            type: 'gauge', min: 0, max, startAngle: 200, endAngle: -20, radius: '92%', center: ['50%', '62%'],
            progress: { show: true, width: 14, itemStyle: { color: palette[0] } },
            axisLine: { lineStyle: { width: 14, color: [[1, '#e6eeeb']] } },
            pointer: { show: false }, axisTick: { show: false }, splitLine: { show: false },
            axisLabel: { show: showLabels, distance: 18, color: AXIS_TEXT, fontSize: 10, formatter: (item: number) => item === 0 || item === max ? compactFormat.format(item) : '' },
            title: { show: true, offsetCenter: [0, '32%'], color: AXIS_TEXT, fontSize: 12 },
            detail: { valueAnimation: !reducedMotion, offsetCenter: [0, '0%'], fontSize: 26, fontWeight: 700, color: LABEL_TEXT, formatter: (item: number) => formatScalar(item) },
            data: [{ value, name: measure.label }],
          },
          ...(target !== undefined ? [{
            type: 'gauge', min: 0, max, startAngle: 200, endAngle: -20, radius: '92%', center: ['50%', '62%'],
            axisLine: { show: false }, progress: { show: false }, axisTick: { show: false }, splitLine: { show: false }, axisLabel: { show: false }, detail: { show: false }, title: { show: false },
            pointer: { show: true, length: '22%', width: 4, offsetCenter: [0, '-78%'], itemStyle: { color: '#c2410c' } },
            data: [{ value: target, name: 'Target' }],
          }] : []),
        ],
      },
    };
  }

  if (!category) return { kind: 'table' };
  const categoryKeys = uniqueValues(result.rows.map(row => row[category.id] ?? null));
  const categoryLabels = categoryKeys.map(raw => label(raw, category));
  const grain = grainOf(category);
  const selectedIndex = activeFilter && activeFilter.field === category.id ? categoryKeys.findIndex(raw => raw === activeFilter.value) : -1;
  const dimmed = (index: number) => selectedIndex >= 0 && index !== selectedIndex;
  const tooltipSummary = (rows: Record<string, Scalar>[]) => tooltipColumns.map(column => `${column.label} ${formatScalar(sumOf(rows, column.id))}`).join(', ');

  if (SHARE_TYPES.has(type)) {
    const measure = values[0];
    if (!measure) return { kind: 'table' };
    if (result.rows.some(row => toNumber(row[measure.id]) < 0)) return { kind: 'table', note: translate(commonMessages, locale, 'negativeValuesNote') };
    const items = categoryKeys.map((raw, index) => {
      const rows = result.rows.filter(row => row[category.id] === raw);
      return { raw, label: categoryLabels[index]!, value: sumOf(rows, measure.id), rows };
    }).filter(item => type === 'funnel' || item.value > 0);
    const total = items.reduce((sum, item) => sum + item.value, 0);
    if (!items.length || total <= 0) return { kind: 'table' };
    const share = (value: number) => `${(value / total * 100).toFixed(1)}%`;
    const points = items.map(item => {
      const extra = tooltipSummary(item.rows);
      return { label: item.label, raw: item.raw, summary: `${item.label}: ${formatScalar(item.value)} (${share(item.value)})${extra ? `, ${extra}` : ''}` };
    });
    const pointSelected = activeFilter && activeFilter.field === category.id ? points.findIndex(point => point.raw === activeFilter.value) : -1;
    const fade = (index: number) => pointSelected >= 0 && index !== pointSelected ? { opacity: 0.35 } : undefined;
    const base = { kind: 'chart' as const, dimensionId: category.id, points, selectedIndex: pointSelected, ariaLabel: `${measure.label} by ${category.label}`, grain };
    const itemTooltip = { trigger: 'item', confine: true, formatter: (params: { dataIndex: number; data?: { pointIndex?: number } }) => points[params.data?.pointIndex ?? params.dataIndex]?.summary ?? '' };
    if (type === 'treemap') {
      return {
        ...base,
        option: {
          ...common,
          tooltip: itemTooltip,
          series: [{
            type: 'treemap', roam: false, nodeClick: false, breadcrumb: { show: false }, cursor, width: '100%', height: '100%', top: 0, left: 0,
            label: { show: showLabels, formatter: (params: { name: string; value: number }) => `${params.name}\n${formatScalar(params.value)}`, color: '#ffffff', fontWeight: 600 },
            itemStyle: { borderColor: '#ffffff', borderWidth: 2, gapWidth: 2 },
            data: items.map((item, index) => ({ name: item.label, value: item.value, pointIndex: index, itemStyle: { color: palette[index % palette.length], ...fade(index) } })),
          }],
        },
      };
    }
    if (type === 'funnel') {
      return {
        ...base,
        option: {
          ...common,
          tooltip: itemTooltip,
          series: [{
            type: 'funnel', sort: 'none', gap: 2, left: '8%', right: '8%', top: 8, bottom: 8, minSize: '8%', cursor,
            label: { show: showLabels, position: 'inside', color: '#ffffff', fontWeight: 600, formatter: (params: { name: string; value: number }) => `${params.name}  ${formatScalar(params.value)}` },
            data: items.map((item, index) => ({ name: item.label, value: item.value, pointIndex: index, itemStyle: fade(index) })),
          }],
        },
      };
    }
    const showLegend = options?.showLegend !== false;
    const requestedPosition = options?.legendPosition ?? 'right';
    const position = narrow && showLegend && (requestedPosition === 'left' || requestedPosition === 'right') ? 'bottom' : requestedPosition;
    const sideLegend = showLegend && (position === 'left' || position === 'right');
    const shares = new Map(points.map((point, index) => [point.label, share(items[index]!.value)]));
    // Keep ring center + outer radius strictly inside [2%, 65%] when a side legend sits opposite it so labels never collide or clip.
    const center = !showLegend ? ['50%', '50%'] : position === 'right' ? ['33%', '50%'] : position === 'left' ? ['67%', '50%'] : position === 'top' ? ['50%', '56%'] : ['50%', '42%'];
    const donut = type === 'donut';
    const radius = sideLegend
      ? (donut ? ['42%', '62%'] : ['0%', '62%'])
      : narrow
        ? (donut ? ['40%', '60%'] : ['0%', '60%'])
        : (donut ? ['50%', '72%'] : ['0%', '72%']);
    return {
      ...base,
      option: {
        ...common,
        tooltip: itemTooltip,
        legend: showLegend
          ? { type: 'scroll', ...legendPlacement(position), icon: 'circle', itemWidth: 9, itemHeight: 9, textStyle: { color: AXIS_TEXT, fontSize: narrow ? 11 : 12, ...(sideLegend ? { width: 112, overflow: 'truncate' } : {}) }, tooltip: { show: true }, formatter: (name: string) => `${shares.get(name) ?? ''}  ${name}` }
          : { show: false },
        title: donut ? { text: compactFormat.format(total), subtext: translate(commonMessages, locale, 'total'), left: center[0], top: center[1], textAlign: 'center', textVerticalAlign: 'middle', itemGap: 2, textStyle: { fontSize: narrow ? 15 : 17, fontWeight: 700, color: LABEL_TEXT }, subtextStyle: { fontSize: narrow ? 10 : 11, color: AXIS_TEXT } } : undefined,
        series: [{
          type: 'pie',
          name: measure.label,
          radius,
          center,
          cursor,
          avoidLabelOverlap: true,
          itemStyle: { borderColor: '#ffffff', borderWidth: 2 },
          label: { show: showLabels, position: 'inside', color: '#ffffff', fontWeight: 600, fontSize: narrow ? 10 : 11, formatter: (params: { value: number }) => params.value / total >= 0.06 ? share(params.value) : '' },
          labelLine: { show: false },
          emphasis: { scale: true, scaleSize: 4 },
          data: items.map((item, index) => ({ name: item.label, value: item.value, pointIndex: index, itemStyle: fade(index) })),
        }],
      },
    };
  }

  if (type === 'scatter') {
    const [x, y] = values;
    if (!x || !y) return { kind: 'table' };
    const groups = series ? uniqueValues(result.rows.map(row => row[series.id] ?? null)) : [null];
    const sizes = size ? result.rows.map(row => toNumber(row[size.id])) : [];
    const maxSize = Math.max(1, ...sizes.map(Math.abs));
    const points = result.rows.map(row => {
      const pointLabel = label(row[category.id], category);
      const extra = [size ? `${size.label} ${formatScalar(row[size.id])}` : '', tooltipSummary([row])].filter(Boolean).join(', ');
      return { label: pointLabel, raw: row[category.id] ?? null, summary: `${pointLabel}: ${x.label} ${formatScalar(row[x.id])}, ${y.label} ${formatScalar(row[y.id])}${extra ? `, ${extra}` : ''}` };
    });
    const pointSelected = activeFilter && activeFilter.field === category.id ? points.findIndex(point => point.raw === activeFilter.value) : -1;
    const showLegend = Boolean(series) && options?.showLegend !== false;
    const position = options?.legendPosition ?? 'top';
    return {
      kind: 'chart', dimensionId: category.id, points, selectedIndex: pointSelected, ariaLabel: `${y.label} versus ${x.label} by ${category.label}`,
      option: {
        ...common,
        grid: { left: 8, right: 20, top: 16, bottom: 8, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel', ...legendSpace(showLegend, position) },
        legend: showLegend ? { type: 'scroll', ...legendPlacement(position), textStyle: { color: AXIS_TEXT } } : { show: false },
        tooltip: { trigger: 'item', confine: true, formatter: (params: { data: { pointIndex: number } }) => points[params.data.pointIndex]?.summary ?? '' },
        xAxis: valueAxis(options, x.label, options?.xAxisTitle, locale),
        yAxis: valueAxis(options, y.label, options?.yAxisTitle, locale),
        series: groups.map(group => ({
          type: 'scatter',
          name: series ? formatScalar(group) : y.label,
          cursor,
          symbolSize: (data: { size?: number }) => size ? 8 + 26 * Math.sqrt(Math.abs(data.size ?? 0) / maxSize) : 12,
          data: result.rows.map((row, index) => ({ row, index })).filter(item => !series || item.row[series.id] === group).map(item => ({
            value: [toNumber(item.row[x.id]), toNumber(item.row[y.id])],
            size: size ? toNumber(item.row[size.id]) : undefined,
            pointIndex: item.index,
            itemStyle: pointSelected >= 0 && item.index !== pointSelected ? { opacity: 0.3 } : undefined,
          })),
        })),
      },
    };
  }

  if (!BAR_TYPES.has(type) && !LINE_TYPES.has(type) && type !== 'combo') return { kind: 'table' };
  if (!values.length) return { kind: 'table' };

  // Series: one per legend value (pivot), or one per value field.
  type Series = { name: string; data: number[]; kind: 'bar' | 'line'; axis: 0 | 1 };
  let seriesList: Series[];
  if (series && type !== 'combo') {
    const measure = values[0]!;
    const keys = uniqueValues(result.rows.map(row => row[series.id] ?? null)).slice(0, 24);
    seriesList = keys.map(key => ({
      name: label(key, series),
      kind: LINE_TYPES.has(type) ? 'line' : 'bar',
      axis: 0,
      data: categoryKeys.map(raw => sumOf(result.rows.filter(row => row[category.id] === raw && row[series.id] === key), measure.id)),
    }));
  } else {
    const columnsFor = (list: QueryColumn[], kind: 'bar' | 'line', axisIndex: 0 | 1): Series[] => list.slice(0, MAX_SERIES).map(measure => ({
      name: measure.label, kind, axis: axisIndex,
      data: categoryKeys.map(raw => sumOf(result.rows.filter(row => row[category.id] === raw), measure.id)),
    }));
    seriesList = type === 'combo'
      ? [...columnsFor(values, 'bar', 0), ...columnsFor(secondary, 'line', secondary.length && needsSecondAxis(values, secondary, result) ? 1 : 0)]
      : columnsFor(values, LINE_TYPES.has(type) ? 'line' : 'bar', 0);
  }
  const stacked = type === 'stackedBar' || type === 'stackedColumn' || type === 'percentStackedColumn' || type === 'stackedArea';
  const percent = type === 'percentStackedColumn';
  if (percent) {
    const totals = categoryKeys.map((_, index) => seriesList.reduce((sum, item) => sum + Math.abs(item.data[index] ?? 0), 0));
    seriesList = seriesList.map(item => ({ ...item, data: item.data.map((value, index) => totals[index] ? value / totals[index]! * 100 : 0) }));
  }

  const points = categoryKeys.map((raw, index) => {
    const rows = result.rows.filter(row => row[category.id] === raw);
    const extra = tooltipSummary(rows);
    return {
      label: categoryLabels[index]!,
      raw,
      summary: `${categoryLabels[index]}: ${seriesList.map(item => `${item.name} ${percent ? `${(item.data[index] ?? 0).toFixed(1)}%` : formatScalar(item.data[index])}`).join(', ')}${extra ? `, ${extra}` : ''}`,
    };
  });
  const showLegend = (seriesList.length > 1 || Boolean(series)) && options?.showLegend !== false;
  const position = options?.legendPosition ?? 'top';
  const legend = showLegend ? { type: 'scroll', ...legendPlacement(position), textStyle: { color: AXIS_TEXT } } : { show: false };
  const horizontal = type === 'bar' || type === 'stackedBar';
  const valueLabel = percent ? (value: number) => `${value.toFixed(0)}%` : (value: number) => compactFormat.format(value);
  const valueName = series ? values[0]!.label : seriesList.length === 1 ? seriesList[0]!.name : '';
  const firstAxis = { ...valueAxis(options, valueName, horizontal ? options?.xAxisTitle : options?.yAxisTitle, locale), max: percent ? 100 : undefined, axisLabel: { color: AXIS_TEXT, hideOverlap: true, formatter: valueLabel } };
  const secondAxis = seriesList.some(item => item.axis === 1)
    ? { ...valueAxis(options, secondary.map(item => item.label).join(', '), undefined, locale), splitLine: { show: false }, position: 'right' }
    : undefined;
  const categoryAxisOption = {
    type: 'category',
    data: categoryLabels,
    axisTick: { show: false },
    axisLine: { lineStyle: { color: '#cbd5e1' } },
    axisLabel: { color: AXIS_TEXT, width: horizontal ? (narrow ? 96 : 128) : 116, overflow: 'truncate', ellipsis: '…', hideOverlap: true, margin: horizontal ? 10 : 8 },
    name: (horizontal ? options?.yAxisTitle : options?.xAxisTitle) || undefined,
    nameLocation: 'middle',
    nameGap: horizontal ? 74 : 28,
    nameTextStyle: { color: AXIS_TEXT, fontWeight: 600 },
    boundaryGap: LINE_TYPES.has(type) ? false : true,
  };
  const ariaLabel = `${series ? `${values[0]!.label} by ${category.label} and ${series.label}` : `${seriesList.map(item => item.name).join(', ')} ${LINE_TYPES.has(type) ? 'over' : 'by'} ${category.label}`}`;
  const scrollLimit = horizontal ? 12 : 24;
  const scroll = categoryLabels.length > scrollLimit;
  const lastSeries = seriesList.length - 1;
  const echartsSeries = seriesList.map((item, seriesIndex) => {
    const labelOnThis = showLabels && (!stacked || seriesIndex === lastSeries || percent);
    const common = {
      name: item.name,
      cursor,
      stack: stacked ? 'total' : undefined,
      yAxisIndex: horizontal ? undefined : item.axis,
      emphasis: { focus: stacked ? 'series' : 'none' },
    };
    if (item.kind === 'line') {
      return {
        ...common,
        type: 'line',
        symbol: 'circle',
        symbolSize: 7,
        lineStyle: { width: 2.5 },
        areaStyle: type === 'area' || type === 'stackedArea' || (type === 'line' && seriesList.length === 1) ? { opacity: type === 'line' ? 0.12 : 0.28 } : undefined,
        label: { show: labelOnThis && !stacked, position: 'top', color: LABEL_TEXT, fontSize: 10, fontWeight: 600, formatter: (params: { value: number }) => percent ? `${params.value.toFixed(0)}%` : formatScalar(params.value) },
        data: item.data.map((value, index) => ({ value, symbolSize: index === selectedIndex ? 12 : 7, itemStyle: dimmed(index) ? { opacity: 0.3 } : undefined })),
      };
    }
    return {
      ...common,
      type: 'bar',
      barMaxWidth: horizontal ? 26 : 40,
      itemStyle: { borderRadius: stacked ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] },
      label: {
        // Stacked segments each carry their own value inside the bar; an empty segment shows no label.
        show: stacked && !percent ? showLabels : labelOnThis,
        position: stacked && !percent ? (horizontal ? 'insideRight' : 'inside') : percent ? 'inside' : horizontal ? 'right' : 'top',
        color: stacked || percent ? '#ffffff' : LABEL_TEXT,
        fontWeight: 600,
        fontSize: 11,
        formatter: (params: { value: number }) => percent ? (params.value >= 8 ? `${params.value.toFixed(0)}%` : '') : stacked && !params.value ? '' : formatScalar(params.value),
      },
      data: item.data.map((value, index) => ({ value, itemStyle: dimmed(index) ? { opacity: 0.3 } : undefined })),
    };
  });
  const valueAxes = secondAxis ? [firstAxis, secondAxis] : firstAxis;
  return {
    kind: 'chart',
    dimensionId: category.id,
    points,
    selectedIndex,
    ariaLabel,
    categoryAxis: horizontal ? 'y' : 'x',
    grain,
    option: {
      ...common,
      grid: {
        left: horizontal ? (options?.yAxisTitle ? 36 : 12) : 12, right: horizontal && showLabels && !stacked ? 52 : 18, top: !horizontal && showLabels ? 26 : 12,
        bottom: !horizontal && (scroll || options?.xAxisTitle) ? 36 : 10, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel', ...legendSpace(showLegend, position),
      },
      tooltip: { trigger: 'axis', confine: true, backgroundColor: 'rgba(15, 23, 42, 0.94)', borderWidth: 0, textStyle: { color: '#f8fafc', fontSize: 12 }, extraCssText: 'border-radius: 8px; box-shadow: 0 10px 25px rgba(15,23,42,0.18); padding: 8px 12px;', axisPointer: { type: BAR_TYPES.has(type) || type === 'combo' ? 'shadow' : 'line' }, valueFormatter: (value: unknown) => percent ? `${Number(value).toFixed(1)}%` : formatScalar(value as Scalar) },
      legend,
      xAxis: horizontal ? firstAxis : categoryAxisOption,
      yAxis: horizontal ? { ...categoryAxisOption, inverse: true } : valueAxes,
      dataZoom: scroll ? (horizontal ? [
        { type: 'inside', yAxisIndex: 0, startValue: 0, endValue: scrollLimit - 1, zoomOnMouseWheel: false, moveOnMouseWheel: true },
        { type: 'slider', yAxisIndex: 0, startValue: 0, endValue: scrollLimit - 1, width: 6, right: 4, borderColor: 'transparent', backgroundColor: '#f1f5f9', fillerColor: 'rgba(13, 148, 136, 0.34)', borderRadius: 4, handleSize: 0, moveHandleSize: 0, showDetail: false, brushSelect: false },
      ] : [
        { type: 'inside', xAxisIndex: 0, startValue: 0, endValue: scrollLimit - 1 },
        { type: 'slider', xAxisIndex: 0, startValue: 0, endValue: scrollLimit - 1, height: 8, bottom: 4, borderColor: 'transparent', backgroundColor: '#f1f5f9', fillerColor: 'rgba(13, 148, 136, 0.34)', borderRadius: 4, handleSize: 0, moveHandleSize: 0, showDetail: false, brushSelect: false },
      ]) : undefined,
      series: echartsSeries,
    },
  };
}

function valueAxis(options: WidgetOptions | undefined, _label: string, title: string | undefined, locale: DrpLocale = 'en') {
  const compactFormat = numberFormat(locale, compactOptions);
  return {
    type: 'value',
    name: title || undefined,
    nameLocation: 'middle',
    nameGap: 40,
    nameTextStyle: { color: AXIS_TEXT, fontWeight: 600 },
    axisLabel: { color: AXIS_TEXT, formatter: (value: number) => compactFormat.format(value) },
    splitLine: { show: options?.showGridlines !== false, lineStyle: { color: GRID_LINE } },
  };
}

function uniqueValues(list: Scalar[]): Scalar[] {
  const seen = new Set<string>();
  return list.filter(value => {
    const key = JSON.stringify(value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sumOf(rows: Record<string, Scalar>[], id: string): number {
  return rows.reduce((sum, row) => sum + toNumber(row[id]), 0);
}

/** Lines get their own axis when their scale is far from the columns'. */
function needsSecondAxis(columns: QueryColumn[], lines: QueryColumn[], result: QueryResult): boolean {
  const peak = (list: QueryColumn[]) => Math.max(1e-9, ...result.rows.flatMap(row => list.map(column => Math.abs(toNumber(row[column.id])))));
  const ratio = peak(columns) / peak(lines);
  return ratio > 5 || ratio < 0.2;
}

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find(item => item * magnitude >= value)!;
  return step * magnitude;
}

function matrixModel(result: QueryResult, encoding: WidgetEncoding, byId: (id: string | undefined) => QueryColumn | undefined, locale: DrpLocale = 'en'): VisualModel | undefined {
  const formatScalar = (value: Scalar | undefined) => formatScalarIn(value, locale);
  const rowColumns = listOf(encoding, 'category').map(byId).filter((column): column is QueryColumn => Boolean(column));
  const columnDimension = byId(encoding.series);
  const valueColumns = listOf(encoding, 'values').map(byId).filter((column): column is QueryColumn => Boolean(column));
  if (!rowColumns.length || !valueColumns.length) return undefined;
  const rowKey = (row: Record<string, Scalar>) => JSON.stringify(rowColumns.map(column => row[column.id] ?? null));
  const rowKeys = uniqueValues(result.rows.map(row => rowKey(row)));
  const columnKeys = columnDimension ? uniqueValues(result.rows.map(row => row[columnDimension.id] ?? null)).slice(0, 30) : [];
  const rows = rowKeys.map(key => {
    const group = result.rows.filter(row => rowKey(row) === key);
    const first = group[0]!;
    const cells = columnDimension
      ? columnKeys.flatMap(columnKey => valueColumns.map(value => {
        const matching = group.filter(row => row[columnDimension.id] === columnKey);
        return matching.length ? formatScalar(sumOf(matching, value.id)) : '';
      }))
      : valueColumns.map(value => formatScalar(sumOf(group, value.id)));
    return {
      labels: rowColumns.map(column => formatScalar(first[column.id])),
      raw: first[rowColumns[0]!.id] ?? null,
      cells,
      total: columnDimension ? valueColumns.map(value => formatScalar(sumOf(group, value.id))) : [],
    };
  });
  const totals = (columnDimension
    ? [...columnKeys.flatMap(columnKey => valueColumns.map(value => sumOf(result.rows.filter(row => row[columnDimension.id] === columnKey), value.id))), ...valueColumns.map(value => sumOf(result.rows, value.id))]
    : valueColumns.map(value => sumOf(result.rows, value.id))).map(value => formatScalar(value));
  return {
    kind: 'matrix',
    matrix: {
      rowLabels: rowColumns.map(column => column.label),
      columnLabel: columnDimension?.label,
      columnKeys: columnKeys.map(key => formatScalar(key)),
      valueLabels: valueColumns.map(column => column.label),
      rows,
      totals,
      dimensionId: rowColumns[0]!.id,
    },
  };
}

const formatScalarIn = formatScalar;
