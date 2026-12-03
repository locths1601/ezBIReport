import type {
  Aggregation, ArtifactDefinition, DashboardVisualType, DashboardWidget, DataType, DatasetDefinition, DatasetField, QueryMeasure, QueryRequest,
  QueryResult, WidgetEncoding,
} from '@drp/contracts';
import { translate, type DrpLocale, type MessageKey } from '../i18n/core';
import { derivedMessages } from '../i18n/messages/derived';
import { visualsMessages } from '../i18n/messages/visuals';

/**
 * Derived display text (measure names, titles a visual falls back to, hints) follows the UI
 * language (ADR-033 phase 2). It is never stored: an author's own title wins, and only the
 * fallback is translated. Every entry point defaults to English, so callers that pass no
 * locale behave exactly as before.
 */
const say = (locale: DrpLocale, key: MessageKey<typeof derivedMessages.en>, params?: Record<string, string | number>) =>
  translate(derivedMessages, locale, key, params);
/** The visual type's name in this language; `visual-text.ts` guarantees English matches the registry. */
const typeLabel = (locale: DrpLocale, type: VisualType) =>
  translate(visualsMessages, locale, `visual.${type}.label` as 'visual.table.label');

/**
 * Visual registry for dashboard widgets (dashboard v2, ADR-018).
 *
 * A widget's `encoding` says which query output sits in which field well (Axis, Legend,
 * Values, Line values, Tooltips, Size). The editor changes the encoding and rebuilds the
 * query from it, so the two always agree. Dashboard v1 widgets have no encoding; one is
 * derived from their query (`deriveEncoding`).
 */

export type VisualType = DashboardVisualType;
export type WellRole = 'category' | 'series' | 'values' | 'secondaryValues' | 'tooltips' | 'size';
export type VisualGroup = 'Cards' | 'Bars and columns' | 'Lines and areas' | 'Parts of a whole' | 'Other' | 'Tables and slicers';

export interface VisualRole {
  id: WellRole;
  label: string;
  accepts: 'dimension' | 'measure';
  min: number;
  max: number;
  hint: string;
  preferredDataType?: DataType;
}

export interface VisualDefinition {
  type: VisualType;
  label: string;
  description: string;
  group: VisualGroup;
  roles: VisualRole[];
  defaultSize: { w: number; h: number };
  format: { colors: boolean; dataLabels: boolean; legend: 'always' | 'multiSeries' | false; axes: boolean; gauge?: boolean };
}

/** The parts of a widget the registry reads. */
export interface VisualSpec { type: VisualType; query: QueryRequest; encoding?: WidgetEncoding; title?: string }

/** Hidden helper measures that the report designer adds for weighted averages. */
export const HELPER_ALIAS_PREFIX = 'drp_internal_count_';
/** Charts stop adding series after this many values to stay readable. */
export const MAX_SERIES = 6;

const axis = (label: string, hint: string, preferredDataType?: DataType): VisualRole => ({ id: 'category', label, accepts: 'dimension', min: 1, max: 1, hint, preferredDataType });
const legend: VisualRole = { id: 'series', label: 'Legend', accepts: 'dimension', min: 0, max: 1, hint: 'Split each value by this field, such as Category.' };
const values = (min: number, max: number, label = 'Values', hint = 'The numbers to show.'): VisualRole => ({ id: 'values', label, accepts: 'measure', min, max, hint });
const tooltips: VisualRole = { id: 'tooltips', label: 'Tooltips', accepts: 'measure', min: 0, max: 5, hint: 'Extra values shown when pointing at the visual.' };
const chartFormat = { colors: true, dataLabels: true, legend: 'multiSeries' as const, axes: true };

export const VISUALS: readonly VisualDefinition[] = [
  { type: 'kpi', label: 'KPI card', group: 'Cards', description: 'Show one key number, such as total revenue.', roles: [values(1, 1, 'Value', 'The number to show.')], defaultSize: { w: 4, h: 2 }, format: { colors: true, dataLabels: false, legend: false, axes: false } },
  { type: 'card', label: 'Multi-row card', group: 'Cards', description: 'Show several key numbers side by side.', roles: [values(1, 10, 'Fields', 'Each value becomes a number on the card.')], defaultSize: { w: 6, h: 2 }, format: { colors: true, dataLabels: false, legend: false, axes: false } },
  { type: 'gauge', label: 'Gauge', group: 'Cards', description: 'Show progress of one number toward a maximum or target.', roles: [values(1, 1, 'Value', 'The number to show on the dial.')], defaultSize: { w: 4, h: 4 }, format: { colors: true, dataLabels: true, legend: false, axes: false, gauge: true } },
  { type: 'bar', label: 'Bar chart', group: 'Bars and columns', description: 'Compare values across categories, such as revenue by region.', roles: [axis('Category', 'What to compare, such as Region.'), legend, values(1, MAX_SERIES, 'Values', 'Each value becomes a set of bars.'), tooltips], defaultSize: { w: 8, h: 4 }, format: chartFormat },
  { type: 'column', label: 'Column chart', group: 'Bars and columns', description: 'Compare values across categories with vertical columns.', roles: [axis('X-axis', 'What to compare, such as Region.'), legend, values(1, MAX_SERIES, 'Values', 'Each value becomes a set of columns.'), tooltips], defaultSize: { w: 8, h: 4 }, format: chartFormat },
  { type: 'stackedBar', label: 'Stacked bar chart', group: 'Bars and columns', description: 'Show totals per category and how each part adds up.', roles: [axis('Category', 'What to compare, such as Region.'), legend, values(1, MAX_SERIES), tooltips], defaultSize: { w: 8, h: 4 }, format: { ...chartFormat, legend: 'always' } },
  { type: 'stackedColumn', label: 'Stacked column chart', group: 'Bars and columns', description: 'Show totals per category and how each part adds up.', roles: [axis('X-axis', 'What to compare, such as Region.'), legend, values(1, MAX_SERIES), tooltips], defaultSize: { w: 8, h: 4 }, format: { ...chartFormat, legend: 'always' } },
  { type: 'percentStackedColumn', label: '100% stacked column chart', group: 'Bars and columns', description: 'Compare the share of each part across categories.', roles: [axis('X-axis', 'What to compare, such as Region.'), legend, values(1, MAX_SERIES), tooltips], defaultSize: { w: 8, h: 4 }, format: { ...chartFormat, legend: 'always' } },
  { type: 'line', label: 'Line chart', group: 'Lines and areas', description: 'See how values change over time.', roles: [axis('X-axis', 'Usually a date or period.', 'date'), legend, values(1, MAX_SERIES, 'Values', 'Each value becomes a line.'), tooltips], defaultSize: { w: 8, h: 4 }, format: chartFormat },
  { type: 'area', label: 'Area chart', group: 'Lines and areas', description: 'See how a total changes over time.', roles: [axis('X-axis', 'Usually a date or period.', 'date'), legend, values(1, MAX_SERIES), tooltips], defaultSize: { w: 8, h: 4 }, format: chartFormat },
  { type: 'stackedArea', label: 'Stacked area chart', group: 'Lines and areas', description: 'See how parts of a total change over time.', roles: [axis('X-axis', 'Usually a date or period.', 'date'), legend, values(1, MAX_SERIES), tooltips], defaultSize: { w: 8, h: 4 }, format: { ...chartFormat, legend: 'always' } },
  { type: 'combo', label: 'Line and column chart', group: 'Lines and areas', description: 'Compare values as columns with another value as a line.', roles: [axis('Shared axis', 'What to compare, such as Region or a date.'), values(1, 4, 'Column values', 'Drawn as columns.'), { id: 'secondaryValues', label: 'Line values', accepts: 'measure', min: 1, max: 4, hint: 'Drawn as lines on the same axis.' }, tooltips], defaultSize: { w: 8, h: 4 }, format: { ...chartFormat, legend: 'always' } },
  { type: 'pie', label: 'Pie chart', group: 'Parts of a whole', description: 'Show the share of a whole across a few categories.', roles: [axis('Slices', 'The slices, such as Region. Keep it under 8.'), values(1, 1, 'Values', 'The size of each slice.'), tooltips], defaultSize: { w: 6, h: 4 }, format: { ...chartFormat, legend: 'always', axes: false } },
  { type: 'donut', label: 'Donut chart', group: 'Parts of a whole', description: 'Show the share of a whole, with room for a total in the middle.', roles: [axis('Slices', 'The slices, such as Region. Keep it under 8.'), values(1, 1, 'Values', 'The size of each slice.'), tooltips], defaultSize: { w: 6, h: 4 }, format: { ...chartFormat, legend: 'always', axes: false } },
  { type: 'treemap', label: 'Treemap', group: 'Parts of a whole', description: 'Show many parts of a whole as nested rectangles.', roles: [axis('Groups', 'The rectangles, such as Product.'), values(1, 1, 'Values', 'The size of each rectangle.'), tooltips], defaultSize: { w: 6, h: 5 }, format: { colors: true, dataLabels: true, legend: false, axes: false } },
  { type: 'funnel', label: 'Funnel', group: 'Parts of a whole', description: 'Show values that narrow through stages, such as a sales pipeline.', roles: [axis('Stages', 'The stages, in order.'), values(1, 1, 'Values', 'The size of each stage.'), tooltips], defaultSize: { w: 6, h: 5 }, format: { colors: true, dataLabels: true, legend: false, axes: false } },
  { type: 'scatter', label: 'Scatter chart', group: 'Other', description: 'Show how two values relate, one point per item.', roles: [axis('Details', 'Each point, such as Customer or Region.'), legend, values(2, 2, 'X and Y values', 'The first value is the X-axis, the second the Y-axis.'), { id: 'size', label: 'Size', accepts: 'measure', min: 0, max: 1, hint: 'Makes larger values bigger bubbles.' }, tooltips], defaultSize: { w: 6, h: 5 }, format: { ...chartFormat, dataLabels: false } },
  { type: 'table', label: 'Table', group: 'Tables and slicers', description: 'List detailed rows and columns.', roles: [{ id: 'category', label: 'Row fields', accepts: 'dimension', min: 0, max: 20, hint: 'Each field becomes a column; rows are grouped by them.' }, values(0, 20, 'Values', 'Each value becomes a summed column.')], defaultSize: { w: 12, h: 4 }, format: { colors: false, dataLabels: false, legend: false, axes: false } },
  { type: 'matrix', label: 'Matrix', group: 'Tables and slicers', description: 'Cross-tab values by rows and columns, like a pivot table.', roles: [{ id: 'category', label: 'Rows', accepts: 'dimension', min: 1, max: 3, hint: 'Each row group, such as Region.' }, { id: 'series', label: 'Columns', accepts: 'dimension', min: 0, max: 1, hint: 'Spread values across columns, such as Category.' }, values(1, 4)], defaultSize: { w: 8, h: 5 }, format: { colors: false, dataLabels: false, legend: false, axes: false } },
  { type: 'slicer', label: 'Slicer', group: 'Tables and slicers', description: 'A list of values that filters the other visuals.', roles: [{ id: 'category', label: 'Field', accepts: 'dimension', min: 1, max: 1, hint: 'The field to filter by, such as Region.' }], defaultSize: { w: 3, h: 4 }, format: { colors: false, dataLabels: false, legend: false, axes: false } },
];

/** The visuals offered as one-click buttons in the editor ribbon. */
export const QUICK_VISUALS: readonly VisualType[] = ['kpi', 'bar', 'line', 'pie', 'table'];

export function getVisual(type: VisualType): VisualDefinition {
  return VISUALS.find(item => item.type === type) ?? VISUALS.find(item => item.type === 'table')!;
}

export function measureOutputId(measure: QueryMeasure): string {
  return measure.alias ?? `${measure.aggregation}_${measure.field}`;
}

export function isHelperMeasure(measure: QueryMeasure): boolean {
  return Boolean(measure.alias?.startsWith(HELPER_ALIAS_PREFIX));
}

export function nextMeasureAlias(measures: readonly QueryMeasure[]): string {
  let index = 0;
  while (measures.some(measure => measure.alias === `drp_m_${index}`)) index += 1;
  return `drp_m_${index}`;
}

/** Drill-down applies to charts with a category axis (ADR-019). */
export const DRILL_TYPES: ReadonlySet<string> = new Set(['bar', 'column', 'stackedBar', 'stackedColumn', 'percentStackedColumn', 'line', 'area', 'stackedArea', 'combo', 'pie', 'donut', 'treemap', 'funnel']);

/** Drops helper measures, and sort entries, time grains and Top N that no longer point at an output. */
export function normalizeQuery(query: QueryRequest): QueryRequest {
  const measures = query.measures.filter(measure => !isHelperMeasure(measure));
  const outputs = new Set([...query.dimensions, ...measures.map(measureOutputId)]);
  const next: QueryRequest = { ...query, measures, sort: query.sort.filter(entry => outputs.has(entry.field)) };
  if (query.timeGrains) {
    const grains = Object.fromEntries(Object.entries(query.timeGrains).filter(([id]) => query.dimensions.includes(id)));
    if (Object.keys(grains).length) next.timeGrains = grains;
    else delete next.timeGrains;
  }
  if (query.topN && !measures.some(measure => measureOutputId(measure) === query.topN!.by)) delete next.topN;
  return next;
}

// ─── Encoding ───────────────────────────────────────────────────────────────

const MEASURE_ROLES: WellRole[] = ['values', 'secondaryValues', 'tooltips', 'size'];

export function listOf(encoding: WidgetEncoding, role: WellRole): string[] {
  if (role === 'series') return encoding.series ? [encoding.series] : [];
  if (role === 'size') return encoding.size ? [encoding.size] : [];
  return [...(encoding[role] ?? [])];
}

function withList(encoding: WidgetEncoding, role: WellRole, list: string[]): WidgetEncoding {
  const next: WidgetEncoding = { ...encoding };
  if (role === 'series' || role === 'size') {
    if (list[0]) next[role] = list[0];
    else delete next[role];
  } else if (list.length) next[role] = list;
  else delete next[role];
  return next;
}

/** Removes empty lists so saved encodings stay minimal and compare equal. Drill levels stay while they start at the category. */
export function compactEncoding(encoding: WidgetEncoding): WidgetEncoding {
  let next: WidgetEncoding = {};
  for (const role of ['category', 'series', 'values', 'secondaryValues', 'tooltips', 'size'] as WellRole[]) next = withList(next, role, listOf(encoding, role));
  if (encoding.drillLevels && encoding.drillLevels.length >= 2 && encoding.drillLevels[0]!.field === next.category?.[0]) next.drillLevels = encoding.drillLevels;
  return next;
}

/** The implicit encoding of a dashboard v1 widget: every dimension is a category, every value a value. */
export function deriveEncoding(type: VisualType, query: QueryRequest): WidgetEncoding {
  const measures = query.measures.filter(measure => !isHelperMeasure(measure)).map(measureOutputId);
  if (type === 'slicer') return compactEncoding({ category: query.dimensions });
  return compactEncoding({ category: [...query.dimensions], values: measures });
}

export function encodingOf(spec: VisualSpec): WidgetEncoding {
  return spec.encoding ?? deriveEncoding(spec.type, spec.query);
}

/** Rebuilds the query dimensions and measures from the encoding, keeping filters, sort and limit. */
export function syncQuery(query: QueryRequest, encoding: WidgetEncoding): QueryRequest {
  const dimensions = [...new Set([...listOf(encoding, 'category'), ...listOf(encoding, 'series')])];
  const ids = [...new Set(MEASURE_ROLES.flatMap(role => listOf(encoding, role)))];
  const measures = ids.map(id => query.measures.find(measure => measureOutputId(measure) === id)).filter((measure): measure is QueryMeasure => Boolean(measure));
  return normalizeQuery({ ...query, dimensions, measures });
}

function capacity(definition: VisualDefinition, role: VisualRole, encoding: WidgetEncoding): number {
  // A chart split by a legend shows one value; the server enforces the same rule (ADR-018).
  if (role.id === 'values' && encoding.series && definition.roles.some(item => item.id === 'series') && definition.type !== 'matrix' && definition.type !== 'scatter') return 1;
  return role.max;
}

// ─── Field wells ────────────────────────────────────────────────────────────

export interface WellItem {
  key: string;
  fieldId: string;
  kind: 'dimension' | 'measure';
  role: WellRole;
  /** Position in the encoding list of `role`. */
  index: number;
  measure?: QueryMeasure;
  /** False when the visual cannot draw this field. */
  used: boolean;
}

export type Wells = Partial<Record<WellRole, WellItem[]>>;

function itemFor(spec: VisualSpec, role: WellRole, id: string, index: number, used: boolean): WellItem {
  const measure = role === 'category' || role === 'series' ? undefined : spec.query.measures.find(item => measureOutputId(item) === id);
  return { key: `${role}:${id}`, fieldId: measure?.field ?? id, kind: measure ? 'measure' : 'dimension', role, index, measure, used };
}

export function wellsFor(spec: VisualSpec): Wells {
  const definition = getVisual(spec.type);
  const encoding = encodingOf(spec);
  const wells: Wells = {};
  for (const role of definition.roles) {
    const max = capacity(definition, role, encoding);
    wells[role.id] = listOf(encoding, role.id).map((id, index) => itemFor(spec, role.id, id, index, index < max));
  }
  // Fields in wells this visual does not have stay visible, flagged as not shown.
  for (const role of ['category', 'series', 'values', 'secondaryValues', 'tooltips', 'size'] as WellRole[]) {
    if (definition.roles.some(item => item.id === role)) continue;
    const kind = role === 'category' || role === 'series' ? 'dimension' : 'measure';
    const target = definition.roles.find(item => item.accepts === kind) ?? definition.roles[0]!;
    const orphans = listOf(encoding, role).map((id, index) => itemFor(spec, role, id, index, false));
    if (orphans.length) wells[target.id] = [...(wells[target.id] ?? []), ...orphans];
  }
  return wells;
}

export interface MissingRole { id: WellRole | 'rule'; label: string }

export function missingRoles(spec: VisualSpec): MissingRole[] {
  const definition = getVisual(spec.type);
  const encoding = encodingOf(spec);
  const wells = wellsFor(spec);
  const missing: MissingRole[] = definition.roles
    .filter(role => (wells[role.id] ?? []).filter(item => item.used && item.role === role.id).length < role.min)
    .map(role => ({ id: role.id, label: role.label }));
  if (spec.type === 'table' && !listOf(encoding, 'category').length && !listOf(encoding, 'values').length) missing.push({ id: 'category', label: 'Row fields or Values' });
  if (['stackedBar', 'stackedColumn', 'percentStackedColumn', 'stackedArea'].includes(spec.type) && !encoding.series && listOf(encoding, 'values').length < 2 && !missing.length) {
    missing.push({ id: 'series', label: 'Legend (or a second value)' });
  }
  return missing;
}

export function unusedFields(spec: VisualSpec): WellItem[] {
  return Object.values(wellsFor(spec)).flat().filter((item): item is WellItem => Boolean(item && !item.used));
}

export function isRunnable(spec: VisualSpec): boolean {
  return Boolean(spec.query.datasetId) && missingRoles(spec).length === 0 && unusedFields(spec).length === 0;
}

/** The well a field lands in when it is clicked or dropped without a target. */
export function roleForField(spec: VisualSpec, field: Pick<DatasetField, 'role'>): VisualRole | undefined {
  const definition = getVisual(spec.type);
  const encoding = encodingOf(spec);
  const accepting = definition.roles.filter(role => role.accepts === field.role && role.id !== 'tooltips' && role.id !== 'size' && (role.id !== 'series' || definition.type === 'matrix'));
  return accepting.find(role => listOf(encoding, role.id).length < capacity(definition, role, encoding)) ?? accepting[0]
    ?? definition.roles.find(role => role.accepts === field.role);
}

export type BindResult = { spec: VisualSpec; replaced?: string } | { error: string };

function noRoleMessage(definition: VisualDefinition, field: DatasetField): string {
  if (field.role === 'dimension') return `A ${definition.label} shows a single number, so it has no category. Add ${field.label} to a chart or table instead.`;
  return `A ${definition.label} lists the values of one field. Add ${field.label} to a chart or table instead.`;
}

export function bindField(spec: VisualSpec, field: DatasetField, roleId?: WellRole): BindResult {
  const definition = getVisual(spec.type);
  const role = roleId ? definition.roles.find(item => item.id === roleId) : roleForField(spec, field);
  if (!role) return { error: noRoleMessage(definition, field) };
  // A text or date field can be counted in a value well, like "Count of Region" in Power BI.
  const counted = role.accepts === 'measure' && field.role === 'dimension' && field.allowedAggregations.length > 0;
  if (role.accepts !== field.role && !counted) return { error: `${role.label} takes ${role.accepts === 'dimension' ? 'a category field such as Region' : 'a number such as Revenue'}.` };
  let encoding = encodingOf(spec);
  let query = normalizeQuery(spec.query);
  let id = field.id;
  if (role.accepts === 'dimension') {
    if (listOf(encoding, role.id).includes(id)) return { spec: { ...spec, query, encoding } };
    // A field moves between Axis and Legend rather than appearing twice.
    for (const other of ['category', 'series'] as WellRole[]) encoding = withList(encoding, other, listOf(encoding, other).filter(item => item !== id));
  } else {
    const aggregation = counted && field.allowedAggregations.includes('countDistinct') ? 'countDistinct' : field.allowedAggregations[0];
    if (!aggregation) return { error: `${field.label} cannot be summarized in this dataset.` };
    const existing = listOf(encoding, role.id).map(item => query.measures.find(measure => measureOutputId(measure) === item)).find(measure => measure?.field === field.id);
    if (existing) return { spec: { ...spec, query, encoding } };
    id = nextMeasureAlias(query.measures);
    query = { ...query, measures: [...query.measures, { field: field.id, aggregation, alias: id }] };
  }
  const list = listOf(encoding, role.id);
  const max = capacity(definition, role, encoding);
  let replaced: string | undefined;
  if (list.length < max) list.push(id);
  else {
    if (role.id === 'values' && encoding.series && max === 1 && role.max > 1) return { error: `Remove the Legend field to show more than one value in a ${definition.label}.` };
    const removed = list.splice(max - 1, list.length - max + 1, id)[0];
    replaced = removed && (role.accepts === 'measure' ? query.measures.find(measure => measureOutputId(measure) === removed)?.field : removed);
  }
  encoding = withList(encoding, role.id, list);
  const next: VisualSpec = { ...spec, query: syncQuery(query, encoding), encoding: compactEncoding(encoding) };
  // A new axis gets the same readable order and monthly dates as a new visual; the old axis's order went with it.
  return { spec: role.id === 'category' && list[0] === field.id ? withReadableDefaults(next, { fields: [field] }) : next, replaced };
}

export function unbindField(spec: VisualSpec, role: WellRole, index: number): VisualSpec {
  const encoding = encodingOf(spec);
  const next = compactEncoding(withList(encoding, role, listOf(encoding, role).filter((_, position) => position !== index)));
  return { ...spec, query: syncQuery(spec.query, next), encoding: next };
}

export function moveBinding(spec: VisualSpec, role: WellRole, index: number, delta: number): VisualSpec {
  const encoding = encodingOf(spec);
  const list = listOf(encoding, role);
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return spec;
  const [item] = list.splice(index, 1);
  list.splice(target, 0, item!);
  const next = withList(encoding, role, list);
  return { ...spec, query: syncQuery(spec.query, next), encoding: next };
}

export function setBindingAggregation(spec: VisualSpec, role: WellRole, index: number, aggregation: Aggregation): VisualSpec {
  const encoding = encodingOf(spec);
  const id = listOf(encoding, role)[index];
  const measure = id ? spec.query.measures.find(item => measureOutputId(item) === id) : undefined;
  if (!id || !measure) return spec;
  // Measures without an alias are named after their aggregation, so they get one before it changes.
  const alias = measure.alias ?? nextMeasureAlias(spec.query.measures);
  const measures = spec.query.measures.map(item => item === measure ? { ...item, aggregation, alias } : item);
  let next = encoding;
  if (alias !== id) for (const other of MEASURE_ROLES) next = withList(next, other, listOf(next, other).map(item => item === id ? alias : item));
  return { ...spec, query: syncQuery({ ...spec.query, measures }, next), encoding: next };
}

// ─── Changing visual type ───────────────────────────────────────────────────

/** Fields a visual could not keep, remembered for the editing session only. */
export interface BindingStash { dimensions: string[]; measures: QueryMeasure[] }
export const EMPTY_STASH: BindingStash = { dimensions: [], measures: [] };

/**
 * Fits a widget's fields to another visual. Fields that do not fit go into the stash and
 * come back when the author switches to a visual that can show them again.
 */
export function adaptToVisual(type: VisualType, spec: VisualSpec, stash: BindingStash = EMPTY_STASH): { spec: VisualSpec; stash: BindingStash } {
  const definition = getVisual(type);
  const encoding = encodingOf(spec);
  const base = normalizeQuery(spec.query);
  const allMeasures: QueryMeasure[] = [...base.measures];
  for (const measure of stash.measures) {
    if (allMeasures.some(other => other.field === measure.field && other.aggregation === measure.aggregation)) continue;
    allMeasures.push(allMeasures.some(other => measureOutputId(other) === measureOutputId(measure)) ? { ...measure, alias: nextMeasureAlias(allMeasures) } : measure);
  }
  const stashIds = allMeasures.slice(base.measures.length).map(measureOutputId);
  const hasRole = (role: WellRole) => definition.roles.some(item => item.id === role);
  const roleDef = (role: WellRole) => definition.roles.find(item => item.id === role);

  // Dimensions: Axis first, then Legend if the new visual has one and the old one used it.
  const dimensionPool = [...listOf(encoding, 'category'), ...listOf(encoding, 'series'), ...stash.dimensions].filter((id, index, list) => list.indexOf(id) === index);
  let next: WidgetEncoding = {};
  const leftoverDimensions: string[] = [];
  const categoryMax = roleDef('category')?.max ?? 0;
  const wantsSeries = hasRole('series') && (Boolean(encoding.series) || definition.type === 'matrix' || stash.dimensions.length > 0);
  for (const id of dimensionPool) {
    if (listOf(next, 'category').length < categoryMax) next = withList(next, 'category', [...listOf(next, 'category'), id]);
    else if (wantsSeries && !next.series) next = { ...next, series: id };
    else leftoverDimensions.push(id);
  }

  // Measures keep their well when the new visual has it; otherwise they become values.
  const placed = new Set<string>();
  const place = (role: WellRole, id: string) => {
    const definitionRole = roleDef(role);
    if (!definitionRole || placed.has(id)) return false;
    if (listOf(next, role).length >= capacity(definition, definitionRole, next)) return false;
    next = withList(next, role, [...listOf(next, role), id]);
    placed.add(id);
    return true;
  };
  const oldValues = listOf(encoding, 'values');
  const oldSecondary = listOf(encoding, 'secondaryValues');
  if (hasRole('secondaryValues') && !oldSecondary.length && oldValues.length > 1) {
    // Bar → combo: the first value stays a column, the next ones become lines.
    place('values', oldValues[0]!);
    for (const id of oldValues.slice(1)) place('secondaryValues', id);
  }
  for (const id of oldValues) place('values', id);
  for (const id of oldSecondary) place('secondaryValues', id) || place('values', id);
  for (const id of listOf(encoding, 'tooltips')) place('tooltips', id);
  for (const id of listOf(encoding, 'size')) place('size', id) || place('values', id);
  for (const id of stashIds) place('values', id) || place('secondaryValues', id);

  // Drill levels survive a switch between charts that share the axis.
  if (encoding.drillLevels && DRILL_TYPES.has(type)) next = { ...next, drillLevels: encoding.drillLevels };
  const keptIds = new Set(placed);
  const query = syncQuery({ ...base, measures: allMeasures, sort: definition.roles.some(role => role.accepts === 'dimension') ? base.sort : [] }, next);
  return {
    spec: { ...spec, type, query, encoding: compactEncoding(next) },
    stash: { dimensions: leftoverDimensions, measures: allMeasures.filter(measure => !keptIds.has(measureOutputId(measure))) },
  };
}

// ─── Starting choices that read well for end users ──────────────────────────

/**
 * Per-row identifiers such as `employeeId`, `orderCode` or `fullName`. Charting them gives one bar
 * per row, so they are never picked as a starting category; counting them gives "how many records".
 */
export function isIdentifierLike(field: Pick<DatasetField, 'id'>): boolean {
  return /^(id|code|key|name|email|phone)$/i.test(field.id) || /[a-z0-9](Id|ID|Code|Key|Number|No|Name|Email|Phone)$/.test(field.id);
}

/** A category people can compare at a glance: not a date, not an identifier; groupings the author marked for distinct counts first. */
export function preferredCategory(dataset: Pick<DatasetDefinition, 'fields'>, exclude: ReadonlySet<string> = new Set()): DatasetField | undefined {
  const dimensions = dataset.fields.filter(field => field.role === 'dimension' && !exclude.has(field.id));
  const readable = dimensions.filter(field => field.dataType !== 'date' && !isIdentifierLike(field));
  return readable.find(field => field.allowedAggregations.includes('countDistinct'))
    ?? readable.find(field => field.dataType === 'string')
    ?? readable[0]
    ?? dimensions.find(field => field.dataType !== 'date')
    ?? dimensions[0];
}

/** Date-part integer fields (BirthDay, BirthMonth, Year…) rarely make sense as a summed default metric. */
function isDatePartLike(field: Pick<DatasetField, 'id'>): boolean {
  return /^(birth)?(day|month|year|quarter|week)$/i.test(field.id) || /[a-z0-9](Day|Month|Year|Quarter|Week)$/.test(field.id);
}

/**
 * The first number a new report or dashboard shows: how many records there are (orders, people who
 * left…) when the dataset lets an identifier be counted, otherwise its first value field.
 */
export function preferredValue(dataset: Pick<DatasetDefinition, 'fields'>, alias = 'drp_m_0'): QueryMeasure | undefined {
  const key = dataset.fields.find(field => field.role === 'dimension' && isIdentifierLike(field)
    && (field.allowedAggregations.includes('count') || field.allowedAggregations.includes('countDistinct')));
  if (key) return { field: key.id, aggregation: key.allowedAggregations.includes('count') ? 'count' : 'countDistinct', alias };
  const measures = dataset.fields.filter(field => field.role === 'measure' && field.allowedAggregations.length > 0);
  const measure = measures.find(field => !isIdentifierLike(field) && !isDatePartLike(field)) ?? measures[0];
  return measure ? { field: measure.id, aggregation: measure.allowedAggregations[0]!, alias } : undefined;
}

/** The date a trend reads along: a date dimension, preferring one the dataset can filter. */
export function preferredDate(dataset: Pick<DatasetDefinition, 'fields'>): DatasetField | undefined {
  const dates = dataset.fields.filter(field => field.role === 'dimension' && field.dataType === 'date');
  return dates.find(field => field.filterable) ?? dates[0];
}

/** Category charts that read best largest-first. Funnels keep their stage order. */
const RANKED_TYPES = new Set<VisualType>(['bar', 'column', 'stackedBar', 'stackedColumn', 'pie', 'donut', 'treemap']);
const TREND_TYPES = new Set<VisualType>(['line', 'area', 'stackedArea', 'combo']);

/**
 * Opens a visual in the order people expect, without changing what it shows or its cost:
 * - category charts largest first instead of alphabetical;
 * - charts along a date by month, oldest first, instead of one point per day.
 * An explicit sort or time grain chosen by the author always wins.
 */
export function withReadableDefaults(spec: VisualSpec, dataset: Pick<DatasetDefinition, 'fields'> | undefined): VisualSpec {
  const encoding = encodingOf(spec);
  const axisId = listOf(encoding, 'category')[0];
  const valueId = listOf(encoding, 'values')[0];
  if (!axisId || spec.query.sort.length) return spec;
  const axis = dataset?.fields.find(field => field.id === axisId);
  if (axis?.dataType === 'date' && TREND_TYPES.has(spec.type)) {
    const timeGrains = spec.query.timeGrains?.[axisId] ? spec.query.timeGrains : { ...(spec.query.timeGrains ?? {}), [axisId]: 'month' as const };
    return { ...spec, query: { ...spec.query, timeGrains, sort: [{ field: axisId, direction: 'asc' }] } };
  }
  if (axis?.dataType !== 'date' && valueId && RANKED_TYPES.has(spec.type) && !encoding.series) {
    return { ...spec, query: { ...spec.query, sort: [{ field: valueId, direction: 'desc' }] } };
  }
  return spec;
}

/** Starting fields for a new visual: the author's current fields, filled in from the dataset when a required well is empty. */
export function defaultSpecForVisual(type: VisualType, dataset: DatasetDefinition | undefined, base: QueryRequest): VisualSpec {
  let query = normalizeQuery({ ...base, dimensions: base.dimensions.slice(0, 1) });
  const definition = getVisual(type);
  const axisRole = definition.roles.find(role => role.id === 'category');
  if (axisRole?.preferredDataType && dataset) {
    const preferred = axisRole.preferredDataType === 'date' ? preferredDate(dataset) : dataset.fields.find(field => field.role === 'dimension' && field.dataType === axisRole.preferredDataType);
    if (preferred) query = { ...query, dimensions: [preferred.id], sort: [] };
  }
  let spec = adaptToVisual(type, { type, query, encoding: deriveEncoding(type, query) }).spec;
  if (!dataset) return spec;
  for (let guard = 0; guard < 6; guard += 1) {
    const missing = missingRoles(spec)[0];
    if (!missing) break;
    const role = definition.roles.find(item => item.id === missing.id);
    if (!role) break;
    const encoding = encodingOf(spec);
    // Prefer a field the visual does not show yet, so a combo gets two different values.
    const usedFields = new Set([...spec.query.dimensions, ...spec.query.measures.map(measure => measure.field)]);
    const candidates = dataset.fields.filter(field => field.role === role.accepts && (field.role === 'dimension' || field.allowedAggregations.length > 0) && !usedFields.has(field.id));
    const candidate = role.accepts === 'dimension' && !role.preferredDataType
      ? preferredCategory({ fields: candidates }) ?? candidates[0]
      : candidates.find(field => !role.preferredDataType || field.dataType === role.preferredDataType) ?? candidates[0];
    if (candidate) {
      const bound = bindField(spec, candidate, role.id);
      if ('error' in bound) break;
      spec = bound.spec;
      continue;
    }
    // Scatter needs two values; a dataset with one number uses it twice with different summaries.
    const repeat = role.accepts === 'measure' ? dataset.fields.find(field => field.role === 'measure' && field.allowedAggregations.length > 1) : undefined;
    if (!repeat) break;
    const used = spec.query.measures.filter(measure => measure.field === repeat.id).map(measure => measure.aggregation);
    const aggregation = repeat.allowedAggregations.find(item => !used.includes(item));
    if (!aggregation) break;
    const alias = nextMeasureAlias(spec.query.measures);
    const nextEncoding = withList(encoding, role.id, [...listOf(encoding, role.id), alias]);
    spec = { ...spec, query: syncQuery({ ...spec.query, measures: [...spec.query.measures, { field: repeat.id, aggregation, alias }] }, nextEncoding), encoding: nextEncoding };
  }
  return withReadableDefaults(spec, dataset);
}

/** Every widget of a dashboard definition, v1 or v2, with an encoding. */
export function dashboardWidgetsOf(definition: ArtifactDefinition): DashboardWidget[] {
  if (definition.kind !== 'dashboard') return [];
  const widgets: DashboardWidget[] = definition.schemaVersion === 1 ? definition.widgets : definition.pages.flatMap(page => page.widgets);
  return widgets.map(widget => widget.encoding ? widget : { ...widget, encoding: deriveEncoding(widget.type, widget.query) });
}

// ─── Titles and guidance ────────────────────────────────────────────────────

type LabelSource = Pick<DatasetDefinition, 'fields'> | undefined;

function fieldLabel(dataset: LabelSource, id: string): string {
  return dataset?.fields.find(field => field.id === id)?.label ?? id;
}

export function measureLabel(measure: QueryMeasure, dataset: LabelSource, locale: DrpLocale = 'en'): string {
  const label = fieldLabel(dataset, measure.field);
  switch (measure.aggregation) {
    case 'avg': return say(locale, 'measure.avg', { label });
    case 'count': return say(locale, 'measure.count', { label });
    case 'countDistinct': return say(locale, 'measure.countDistinct', { label });
    case 'min': return say(locale, 'measure.min', { label });
    case 'max': return say(locale, 'measure.max', { label });
    default: return label;
  }
}

function joinLabels(labels: string[], limit = 2, locale: DrpLocale = 'en'): string {
  if (labels.length <= limit) return labels.join(say(locale, 'join.and'));
  return say(locale, 'join.more', { shown: labels.slice(0, limit).join(', '), count: labels.length - limit });
}

/** The author's title, or a readable one derived from the bound fields, such as "Revenue by Region". */
export function visualTitle(spec: VisualSpec, dataset?: LabelSource, result?: QueryResult, locale: DrpLocale = 'en'): string {
  if (spec.title?.trim()) return spec.title.trim();
  return derivedTitle(spec, dataset, result, locale);
}

export function derivedTitle(spec: VisualSpec, dataset?: LabelSource, result?: QueryResult, locale: DrpLocale = 'en'): string {
  const definition = getVisual(spec.type);
  const typeName = () => typeLabel(locale, spec.type) || definition.label;
  const encoding = encodingOf(spec);
  const columnLabel = (id: string) => result?.columns.find(column => column.id === id)?.label;
  const dimensionLabel = (id: string) => dataset ? fieldLabel(dataset, id) : columnLabel(id) ?? id;
  const valueLabel = (id: string) => {
    const measure = spec.query.measures.find(item => measureOutputId(item) === id);
    return measure ? (dataset ? measureLabel(measure, dataset, locale) : columnLabel(id) ?? measure.field) : id;
  };
  const categories = listOf(encoding, 'category').map(dimensionLabel);
  const series = listOf(encoding, 'series').map(dimensionLabel);
  const shown = [...listOf(encoding, 'values'), ...listOf(encoding, 'secondaryValues')].map(valueLabel);
  if (spec.type === 'slicer') return categories[0] ?? typeName();
  if (spec.type === 'table') return joinLabels([...categories, ...shown], 3, locale) || typeName();
  if (spec.type === 'scatter' && shown.length === 2) {
    const pair = say(locale, 'title.versus', { y: shown[1]!, x: shown[0]! });
    return categories[0] ? say(locale, 'title.by', { what: pair, by: categories[0] }) : pair;
  }
  if (!shown.length) return typeName();
  const by = [...categories.slice(0, 1), ...series];
  return by.length ? say(locale, 'title.by', { what: joinLabels(shown, 2, locale), by: by.join(say(locale, 'join.and')) }) : joinLabels(shown, 2, locale);
}

/** Output column id → dataset label, so charts say "Revenue" rather than the server's column label. */
export function columnLabelsFor(query: QueryRequest, dataset: LabelSource, widget?: Pick<VisualSpec, 'type' | 'title'>, locale: DrpLocale = 'en'): Record<string, string> | undefined {
  if (!dataset) return undefined;
  // Every field's label, so captions such as "Filtered by Department" read well even when the visual does not show that field.
  const labels: Record<string, string> = Object.fromEntries(dataset.fields.map(field => [field.id, field.label]));
  for (const id of query.dimensions) labels[id] = fieldLabel(dataset, id);
  for (const measure of query.measures) if (!isHelperMeasure(measure)) labels[measureOutputId(measure)] = measureLabel(measure, dataset, locale);
  // A single-number card the author named reads its own name, not "Count of Employee ID" under it.
  const shown = query.measures.filter(measure => !isHelperMeasure(measure));
  if (widget?.title?.trim() && (widget.type === 'kpi' || widget.type === 'gauge') && shown.length === 1) labels[measureOutputId(shown[0]!)] = widget.title.trim();
  return labels;
}

export interface VisualHint { id: string; message: string; suggest?: VisualType }

export function visualHints(spec: VisualSpec, dataset: DatasetDefinition | undefined, result?: QueryResult | null, locale: DrpLocale = 'en'): VisualHint[] {
  const hints: VisualHint[] = [];
  const encoding = encodingOf(spec);
  const axisId = listOf(encoding, 'category')[0];
  const axisField = axisId ? dataset?.fields.find(field => field.id === axisId) : undefined;
  const type = spec.type;
  if ((type === 'bar' || type === 'column') && axisField?.dataType === 'date') hints.push({ id: 'bar-date', message: say(locale, 'hint.barDate'), suggest: 'line' });
  if ((type === 'line' || type === 'area') && axisField && axisField.dataType !== 'date') hints.push({ id: 'line-category', message: say(locale, 'hint.lineCategory', { field: axisField.label }), suggest: 'bar' });
  if ((type === 'pie' || type === 'donut') && result && result.rows.length > 8) hints.push({ id: 'pie-slices', message: say(locale, 'hint.pieSlices', { count: result.rows.length }), suggest: 'bar' });
  if ((type === 'kpi' || type === 'gauge' || type === 'card') && result && result.rows.length > 1) hints.push({ id: 'kpi-rows', message: say(locale, 'hint.kpiRows') });
  if (result?.hasMore) hints.push({ id: 'row-limit', message: say(locale, 'hint.rowLimit', { count: result.rows.length }) });
  for (const item of unusedFields(spec)) {
    const label = item.measure ? measureLabel(item.measure, dataset, locale) : fieldLabel(dataset, item.fieldId);
    const visual = typeLabel(locale, type) || getVisual(type).label;
    hints.push({ id: `unused-${item.key}`, message: say(locale, 'hint.unused', { label, visual }), suggest: 'table' });
  }
  return hints;
}
