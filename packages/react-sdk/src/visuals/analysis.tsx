import { useEffect, useState } from 'react';
import type { DashboardWidget, DatasetDefinition, DrillLevel, QueryFilter, QueryRequest, Scalar, TimeGrain, WidgetEncoding } from '@drp/contracts';
import { describeFilter, draftToFilter, filterToDraft, newDraftId, operatorLabel, operatorsFor, type FilterDraft } from '../report-designer';
import { DRILL_TYPES, getVisual, listOf, measureLabel, measureOutputId } from './registry';
import { TIME_GRAINS, filtersForValue, formatPeriod } from './periods';
import { Select, Toggle } from '../ui';
import { DEFAULT_LOCALE, translate, useI18n, useT, type DrpLocale } from '../i18n/core';
import { analysisMessages } from '../i18n/messages/analysis';

export { DRILL_TYPES };

export { GRAIN_LABELS, TIME_GRAINS, filtersForValue, formatPeriod } from './periods';

// ─── Drill-down (mirrors Validation.EffectiveQuery on the server) ──────────

export function drillLevelsOf(widget: Pick<DashboardWidget, 'type' | 'encoding'>): DrillLevel[] {
  return DRILL_TYPES.has(widget.type) ? widget.encoding?.drillLevels ?? [] : [];
}

/** The query and wells of a widget drilled down along `path` (one value per level above the shown one). */
export function drillSpec(widget: Pick<DashboardWidget, 'type' | 'query' | 'encoding'>, path: Scalar[]): { query: QueryRequest; encoding?: WidgetEncoding } {
  const levels = drillLevelsOf(widget);
  if (!path.length || path.length >= levels.length) return { query: widget.query, encoding: widget.encoding };
  const target = levels[path.length]!;
  const category = widget.encoding?.category?.[0];
  const filters = [...widget.query.filters, ...levels.slice(0, path.length).flatMap((level, index) => filtersForValue(level.field, path[index]!, level.timeGrain))];
  const dimensions = [...new Set(widget.query.dimensions.map(id => id === category ? target.field : id))];
  const grains = { ...(widget.query.timeGrains ?? {}) };
  if (category) delete grains[category];
  if (target.timeGrain) grains[target.field] = target.timeGrain;
  const outputs = new Set([...dimensions, ...widget.query.measures.map(measureOutputId)]);
  const query: QueryRequest = {
    ...widget.query,
    dimensions,
    filters,
    sort: widget.query.sort.map(sort => sort.field === category ? { ...sort, field: target.field } : sort).filter(sort => outputs.has(sort.field)),
  };
  if (Object.keys(grains).length) query.timeGrains = grains;
  else delete query.timeGrains;
  const encoding = widget.encoding ? { ...widget.encoding, category: [target.field, ...(widget.encoding.category ?? []).slice(1)] } : undefined;
  return { query, encoding };
}

/** `locale` defaults to English, so callers outside a LocaleProvider read as before (ADR-033). */
export function drillLevelLabel(level: DrillLevel, dataset: DatasetDefinition | undefined, locale: DrpLocale = DEFAULT_LOCALE): string {
  const label = dataset?.fields.find(field => field.id === level.field)?.label ?? level.field;
  if (!level.timeGrain) return label;
  const grain = translate(analysisMessages, locale, `grain.${level.timeGrain}`).toLowerCase();
  return translate(analysisMessages, locale, 'levelWithGrain', { field: label, grain });
}

/** Height of the drill bar above a chart; the chart gets that much less room. */
export const DRILL_BAR_HEIGHT = 30;

export function DrillControls({ title, levels, path, drillMode, dataset, disabled, onUp, onToggleMode }: {
  title: string;
  levels: DrillLevel[];
  path: Scalar[];
  drillMode: boolean;
  dataset: DatasetDefinition | undefined;
  disabled?: boolean;
  onUp: () => void;
  onToggleMode: () => void;
}) {
  const t = useT(analysisMessages);
  const { locale } = useI18n();
  if (levels.length < 2) return null;
  const crumbs = path.map((value, index) => levels[index]!.timeGrain ? formatPeriod(value, levels[index]!.timeGrain!) : String(value));
  return <div className="drp-drill-controls" onClick={event => event.stopPropagation()}>
    <button type="button" className="drp-icon-button drp-icon-button-small" aria-label={t('drillUpIn', { title })} title={t('drillUp')} disabled={disabled || !path.length} onClick={onUp}>↑</button>
    <button type="button" className={`drp-icon-button drp-icon-button-small${drillMode ? ' active' : ''}`} aria-pressed={drillMode} aria-label={t('drillDownIn', { title })} title={drillMode ? t('drillOn') : t('drillOff')} disabled={disabled || path.length >= levels.length - 1} onClick={onToggleMode}>↓</button>
    <span className="drp-drill-crumbs" aria-live="polite">
      {crumbs.length ? `${crumbs.join(' › ')} › ` : ''}{drillLevelLabel(levels[path.length]!, dataset, locale)}
    </span>
  </div>;
}

// ─── Filter editor (visual, page and report filters) ───────────────────────

/**
 * Edits a list of query filters. Incomplete rows stay local until they are valid, so only
 * complete filters reach the saved definition.
 */
export function FilterListEditor({ label, dataset, filters, disabled, onChange }: {
  label: string;
  dataset: DatasetDefinition | undefined;
  filters: QueryFilter[];
  disabled: boolean;
  onChange: (filters: QueryFilter[]) => void;
}) {
  const t = useT(analysisMessages);
  const [drafts, setDrafts] = useState<FilterDraft[]>(() => filters.map(filterToDraft));
  const key = JSON.stringify(filters);
  useEffect(() => {
    setDrafts(current => {
      const valid = current.flatMap(draft => draftToFilter(draft, dataset).filter ?? []);
      return JSON.stringify(valid) === key ? current : filters.map(filterToDraft);
    });
    // Only an outside change of the filters resets the rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const filterable = dataset?.fields.filter(field => field.filterable) ?? [];
  function commit(next: FilterDraft[]) {
    setDrafts(next);
    onChange(next.flatMap(draft => draftToFilter(draft, dataset).filter ?? []));
  }
  return <div className="drp-filter-editor" role="group" aria-label={label}>
    {drafts.map(draft => {
      const field = filterable.find(item => item.id === draft.field);
      const result = draftToFilter(draft, dataset);
      return <div key={draft.id} className="drp-filter-row">
        <Select size="sm" label={t('filterField')} value={draft.field} disabled={disabled}
          onChange={value => commit(drafts.map(item => item.id === draft.id ? { ...item, field: value, op: 'eq', value: '' } : item))}
          options={filterable.map(item => ({ value: item.id, label: item.label }))} />
        {field && <Select size="sm" label={t('filterCondition')} value={draft.op} disabled={disabled}
          onChange={value => commit(drafts.map(item => item.id === draft.id ? { ...item, op: value as FilterDraft['op'] } : item))}
          options={operatorsFor(field.dataType).map(op => ({ value: op, label: operatorLabel(op, field.dataType) }))} />}
        {draft.op !== 'isNull' && <input
          className="drp-input drp-input-compact"
          aria-label={t('filterValue')}
          type={field?.dataType === 'date' && draft.op !== 'in' ? 'date' : 'text'}
          value={draft.value}
          placeholder={draft.op === 'in' ? t('filter.listPlaceholder') : t('filter.valuePlaceholder')}
          disabled={disabled}
          onChange={event => commit(drafts.map(item => item.id === draft.id ? { ...item, value: event.target.value } : item))}
        />}
        <button type="button" className="drp-icon-button drp-icon-button-small" aria-label={t('removeFilterOn', { field: field?.label ?? draft.field })} disabled={disabled} onClick={() => commit(drafts.filter(item => item.id !== draft.id))}>×</button>
        {result.error && draft.value !== '' && <small className="drp-filter-error">{result.error}</small>}
      </div>;
    })}
    {filterable.length > 0 && <button type="button" className="drp-link-button" disabled={disabled} onClick={() => setDrafts([...drafts, { id: newDraftId(), field: filterable[0]!.id, op: 'eq', value: '' }])}>{t('addFilter')}</button>}
    {!drafts.length && <p className="drp-muted">{t('noFilters')}</p>}
  </div>;
}

export function FilterSummary({ filters, dataset }: { filters: QueryFilter[]; dataset: DatasetDefinition | undefined }) {
  if (!filters.length) return null;
  return <ul className="drp-bi-filter-list">{filters.map((filter, index) => <li key={`${filter.field}-${index}`}>{describeFilter(filter, dataset)}</li>)}</ul>;
}

// ─── Analytics tab: group dates, Top N, drill-down ──────────────────────────

export function AnalyticsPane({ widget, dataset, disabled, onChange }: {
  widget: DashboardWidget;
  dataset: DatasetDefinition;
  disabled: boolean;
  onChange: (patch: { query?: QueryRequest; encoding?: WidgetEncoding }) => void;
}) {
  const t = useT(analysisMessages);
  const { locale } = useI18n();
  const definition = getVisual(widget.type);
  const encoding = widget.encoding ?? {};
  const axisId = listOf(encoding, 'category')[0];
  const axisField = axisId ? dataset.fields.find(field => field.id === axisId) : undefined;
  const grain = axisId ? widget.query.timeGrains?.[axisId] : undefined;
  const values = listOf(encoding, 'values');
  const levels = encoding.drillLevels ?? [];
  const canDrill = DRILL_TYPES.has(widget.type) && Boolean(axisId);
  const hasAxis = definition.roles.some(role => role.id === 'category') && widget.type !== 'slicer';

  function setGrain(next: TimeGrain | '') {
    if (!axisId) return;
    const grains = { ...(widget.query.timeGrains ?? {}) };
    if (next) grains[axisId] = next;
    else delete grains[axisId];
    const query: QueryRequest = { ...widget.query };
    if (Object.keys(grains).length) query.timeGrains = grains;
    else delete query.timeGrains;
    // The first drill level follows the axis grain; a date hierarchy is rebuilt from it.
    const nextEncoding = { ...encoding };
    if (levels.length) {
      if (axisField?.dataType === 'date' && levels.every(level => level.field === axisId)) {
        const hierarchy = dateHierarchy(axisId, next || undefined);
        if (hierarchy.length >= 2) nextEncoding.drillLevels = hierarchy;
        else delete nextEncoding.drillLevels;
      } else nextEncoding.drillLevels = [{ field: axisId, ...(next ? { timeGrain: next } : {}) }, ...levels.slice(1)];
    }
    onChange({ query, encoding: nextEncoding });
  }

  function setTopN(patch: Partial<NonNullable<QueryRequest['topN']>> | null) {
    const query: QueryRequest = { ...widget.query };
    if (patch === null) delete query.topN;
    else query.topN = { by: values[0] ?? '', n: 10, direction: 'top', ...widget.query.topN, ...patch };
    if (query.topN && !query.topN.by) return;
    onChange({ query });
  }

  function setLevels(next: DrillLevel[]) {
    const nextEncoding = { ...encoding };
    if (next.length >= 2) nextEncoding.drillLevels = next;
    else delete nextEncoding.drillLevels;
    onChange({ encoding: nextEncoding });
  }

  const otherDimensions = dataset.fields.filter(field => field.role === 'dimension' && !levels.some(level => level.field === field.id && !level.timeGrain));
  return <div className="drp-format-pane drp-analytics-pane">
    {hasAxis && axisField?.dataType === 'date' && <fieldset className="drp-format-group">
      <legend>{t('group.legend')}</legend>
      <div className="drp-field-label">
        {t('groupBy', { field: axisField.label })}
        <Select label={t('groupBy', { field: axisField.label })} value={grain ?? ''} disabled={disabled} onChange={value => setGrain(value as TimeGrain | '')}
          options={[{ value: '', label: t('eachDate') }, ...TIME_GRAINS.map(item => ({ value: item, label: t(`grain.${item}`) }))]} />
      </div>
    </fieldset>}

    {hasAxis && values.length > 0 && widget.type !== 'matrix' && <fieldset className="drp-format-group">
      <legend>{t('topN.legend')}</legend>
      <Toggle label={t('topN.toggle')} checked={Boolean(widget.query.topN)} disabled={disabled} onChange={value => setTopN(value ? {} : null)} />
      {widget.query.topN && <div className="drp-format-grid">
        <div className="drp-field-label">
          {t('topN.showLabel')}
          <Select label={t('topN.direction')} value={widget.query.topN.direction} disabled={disabled} onChange={value => setTopN({ direction: value as 'top' | 'bottom' })}
            options={[{ value: 'top', label: t('topN.top') }, { value: 'bottom', label: t('topN.bottom') }]} />
        </div>
        <label className="drp-field-label">
          {t('topN.items')}
          <input type="number" className="drp-input" min={1} max={100} value={widget.query.topN.n} disabled={disabled} onChange={event => {
            const n = Math.round(Number(event.target.value));
            if (n >= 1 && n <= 100) setTopN({ n });
          }} />
        </label>
        <div className="drp-field-label">
          {t('topN.byLabel')}
          <Select label={t('topN.rankBy')} value={widget.query.topN.by} disabled={disabled} onChange={value => setTopN({ by: value })}
            options={values.map(id => {
              const measure = widget.query.measures.find(item => measureOutputId(item) === id);
              return { value: id, label: measure ? measureLabel(measure, dataset, t.locale) : id };
            })} />
        </div>
      </div>}
    </fieldset>}

    {canDrill && <fieldset className="drp-format-group">
      <legend>{t('drill.legend')}</legend>
      {axisField?.dataType === 'date' ? <Toggle
        label={grain ? t('drillSmallerPeriods') : t('drillDateHierarchy')}
        checked={levels.length >= 2}
        disabled={disabled || grain === 'day' || grain === 'week'}
        onChange={checked => {
          if (!checked) { setLevels([]); return; }
          // Without a grain the hierarchy starts at years, so the axis is grouped by year first.
          const start = grain ?? 'year';
          const query: QueryRequest = { ...widget.query, timeGrains: { ...(widget.query.timeGrains ?? {}), [axisId!]: start } };
          onChange({ query, encoding: { ...encoding, drillLevels: dateHierarchy(axisId!, start) } });
        }}
      /> : <>
        <p className="drp-muted drp-format-note">{t('drillAfter', { field: axisField?.label ?? t('theCategory') })}</p>
        <ol className="drp-drill-levels">
          {levels.slice(1).map((level, index) => <li key={`${level.field}-${index}`}>
            <span>{drillLevelLabel(level, dataset, locale)}</span>
            <button type="button" className="drp-icon-button drp-icon-button-small" aria-label={t('removeDrillLevel', { level: drillLevelLabel(level, dataset, locale) })} disabled={disabled} onClick={() => setLevels(levels.filter((_, position) => position !== index + 1))}>×</button>
          </li>)}
        </ol>
        {levels.length < 4 && <Select
          size="sm"
          label={t('addDrillLevel')}
          value=""
          placeholder={t('addDrillLevelPlaceholder')}
          disabled={disabled}
          options={otherDimensions.filter(field => field.id !== axisId).map(field => ({ value: field.id, label: field.label }))}
          onChange={value => {
            const id = value;
            if (!id || !axisId) return;
            const base = levels.length ? levels : [{ field: axisId, ...(grain ? { timeGrain: grain } : {}) }];
            setLevels([...base, { field: id }]);
          }}
        />}
      </>}
    </fieldset>}
    {!hasAxis && <p className="drp-muted">{t('noCategory')}</p>}
  </div>;
}

/** Year › Quarter › Month › Day, starting at `from` (the axis grain). */
export function dateHierarchy(field: string, from: TimeGrain | undefined): DrillLevel[] {
  const order: TimeGrain[] = ['year', 'quarter', 'month', 'day'];
  const start = from ? Math.max(0, order.indexOf(from === 'week' ? 'day' : from)) : 0;
  return order.slice(start).map(timeGrain => ({ field, timeGrain }));
}
