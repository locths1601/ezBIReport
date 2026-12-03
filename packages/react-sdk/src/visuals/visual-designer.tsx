import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref, type RefObject } from 'react';
import type { Aggregation, DashboardWidget, DatasetDefinition, DatasetField, QueryResult, WidgetLayout, WidgetOptions } from '@drp/contracts';
import { useFieldDrop } from '../report-designer';
import { COLOR_THEMES, paletteFor } from './chart-model';
import { GRID_COLUMNS, MAX_HEIGHT, MIN_HEIGHT } from './layout';
import { Menu, Popover, Select, Toggle } from '../ui';
import { QUICK_VISUALS, VISUALS, derivedTitle, getVisual, measureLabel, missingRoles, visualHints, wellsFor, type VisualGroup, type VisualRole, type VisualType, type WellItem, type WellRole } from './registry';
import { useT, type Translate } from '../i18n/core';
import { commonMessages } from '../i18n/messages/common';
import { visualDesignerMessages } from '../i18n/messages/visualDesigner';
import { useVisualText } from './visual-text';

// ─── Icons ──────────────────────────────────────────────────────────────────

export function VisualIcon({ type }: { type: VisualType }) {
  const common = { width: 20, height: 20, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (type) {
    case 'kpi':
      return <svg {...common}><rect x="2.5" y="4" width="15" height="12" rx="2" /><path d="M6 12.5V8l-1.2 1M9 8.4c.4-.6 2.4-.8 2.4.6 0 1.3-2.4 2-2.4 3.5h2.6M14 8h1.8l-1 1.6c1 0 1.4.6 1.2 1.4-.2 1-1.6 1.3-2.2.6" /></svg>;
    case 'card':
      return <svg {...common}><rect x="2.5" y="4" width="15" height="12" rx="2" /><path d="M5 8h3M5 12h3M11 8h4M11 12h4" /></svg>;
    case 'gauge':
      return <svg {...common}><path d="M3 14a7 7 0 0 1 14 0" /><path d="M10 14l3.5-4.5" /><circle cx="10" cy="14" r="1" /></svg>;
    case 'bar':
      return <svg {...common}><path d="M3 3v14" /><rect x="3" y="4.5" width="11" height="3" rx="1" /><rect x="3" y="8.8" width="14" height="3" rx="1" /><rect x="3" y="13.1" width="7" height="3" rx="1" /></svg>;
    case 'column':
      return <svg {...common}><path d="M3 17h14" /><rect x="4.5" y="7" width="3" height="10" rx="1" /><rect x="8.8" y="3.5" width="3" height="13.5" rx="1" /><rect x="13.1" y="10" width="3" height="7" rx="1" /></svg>;
    case 'stackedBar':
      return <svg {...common}><path d="M3 3v14" /><path d="M3 5h6v3H3M9 5h5v3H9M3 9.5h4v3H3M7 9.5h8v3H7M3 14h7" /></svg>;
    case 'stackedColumn':
      return <svg {...common}><path d="M3 17h14" /><path d="M5 17V11h3v6M5 11V6h3v5M12 17v-4h3v4M12 13V8h3v5" /></svg>;
    case 'percentStackedColumn':
      return <svg {...common}><path d="M3 17h14" /><path d="M5 17V3h3v14M5 9h3M12 17V3h3v14M12 12h3" /></svg>;
    case 'line':
      return <svg {...common}><path d="M3 3v14h14" /><path d="M5.5 13l3.5-4 3 2.5 4.5-6" /></svg>;
    case 'area':
      return <svg {...common}><path d="M3 3v14h14" /><path d="M3 15l4-5 3 2 5-6v11H3z" fill="currentColor" fillOpacity=".18" /></svg>;
    case 'stackedArea':
      return <svg {...common}><path d="M3 3v14h14" /><path d="M3 15l4-3 3 1 5-4v8H3z" fill="currentColor" fillOpacity=".18" /><path d="M3 11l4-4 3 2 5-5" /></svg>;
    case 'combo':
      return <svg {...common}><path d="M3 17h14" /><rect x="4.5" y="10" width="3" height="7" rx="1" /><rect x="12" y="8" width="3" height="9" rx="1" /><path d="M4 7l5-3 4 2 4-3" /></svg>;
    case 'pie':
      return <svg {...common}><circle cx="10" cy="10" r="7" /><path d="M10 3v7l5 5" /></svg>;
    case 'donut':
      return <svg {...common}><circle cx="10" cy="10" r="7" /><circle cx="10" cy="10" r="3.2" /><path d="M10 3v3.8M16.2 13.2l-3.3-1.6" /></svg>;
    case 'treemap':
      return <svg {...common}><rect x="2.5" y="3.5" width="15" height="13" rx="1.5" /><path d="M10 3.5v13M10 9h7.5M5.5 11h4.5" /></svg>;
    case 'funnel':
      return <svg {...common}><path d="M3 4h14l-3 4H6zM6.5 9h7l-2.5 3.5h-2zM9 13.5h2V17H9z" /></svg>;
    case 'scatter':
      return <svg {...common}><path d="M3 3v14h14" /><circle cx="7" cy="12" r="1.3" /><circle cx="10.5" cy="8" r="1.8" /><circle cx="14.5" cy="5.5" r="1.2" /><circle cx="13" cy="11.5" r="1" /></svg>;
    case 'matrix':
      return <svg {...common}><rect x="2.5" y="3.5" width="15" height="13" rx="1.5" /><path d="M2.5 7.5h15M7 3.5v13M12 7.5v9M7 12h10.5" /></svg>;
    case 'slicer':
      return <svg {...common}><rect x="3" y="3.5" width="14" height="13" rx="1.5" /><path d="M6 7.5l1 1 2-2M6 12.5h.01M11 7.5h3.5M11 12.5h3.5" /></svg>;
    default:
      return <svg {...common}><rect x="2.5" y="3.5" width="15" height="13" rx="1.5" /><path d="M2.5 7.5h15M2.5 11.5h15M8 3.5v13" /></svg>;
  }
}

// ─── Visualizations pane ────────────────────────────────────────────────────

const GROUPS: VisualGroup[] = ['Cards', 'Bars and columns', 'Lines and areas', 'Parts of a whole', 'Tables and slicers', 'Other'];

function VisualTile({ type, disabled, onAdd, compact }: { type: VisualType; disabled: boolean; onAdd: (type: VisualType) => void; compact?: boolean }) {
  const t = useT(visualDesignerMessages);
  const text = useVisualText();
  const label = text.label(type);
  return <button
    type="button"
    className="drp-viz-tile"
    aria-label={t('addVisual', { name: label })}
    title={t('visualTitle', { name: label, description: text.description(type) })}
    disabled={disabled}
    onClick={() => onAdd(type)}
  >
    <VisualIcon type={type} />
    {/* The compact strip has room for the short name only; languages without " chart" keep theirs. */}
    <span>{compact ? label.replace(/ chart$/, '') : label}</span>
  </button>;
}

/** Every visual, grouped like the Power BI gallery. */
export function VisualGallery({ disabled, onAdd }: { disabled: boolean; onAdd: (type: VisualType) => void }) {
  const text = useVisualText();
  return <div className="drp-viz-gallery">
    {GROUPS.map(group => {
      const visuals = VISUALS.filter(visual => visual.group === group);
      if (!visuals.length) return null;
      const groupLabel = text.group(group);
      return <section key={group} className="drp-viz-group" aria-label={groupLabel}>
        <h4>{groupLabel}</h4>
        <div className="drp-viz-grid">
          {visuals.map(visual => <VisualTile key={visual.type} type={visual.type} disabled={disabled} onAdd={onAdd} />)}
        </div>
      </section>;
    })}
  </div>;
}

export function VisualizationsPane({ disabled, onAdd, compact = false }: { disabled: boolean; onAdd: (type: VisualType) => void; compact?: boolean }) {
  const t = useT(visualDesignerMessages);
  const [open, setOpen] = useState(false);
  if (!compact) return <div className="drp-viz-pane">
    <p className="drp-field-tip">{t('paneTip')}</p>
    <VisualGallery disabled={disabled} onAdd={onAdd} />
  </div>;
  return <div className="drp-viz-pane drp-viz-pane-compact" role="group" aria-label={t('insertVisual')}>
    <div className="drp-viz-grid">
      {QUICK_VISUALS.map(type => <VisualTile key={type} type={type} disabled={disabled} onAdd={onAdd} compact />)}
      <Popover
        label={t('allVisuals')}
        open={open}
        onOpenChange={setOpen}
        className="drp-viz-popover-content"
        trigger={<button type="button" className="drp-viz-tile drp-viz-more" disabled={disabled}>
          <span aria-hidden="true">▦</span><span>{t('moreVisuals')}</span>
        </button>}
      >
        <VisualGallery disabled={disabled} onAdd={type => { setOpen(false); onAdd(type); }} />
      </Popover>
    </div>
  </div>;
}

/** Icon radio group that switches the selected widget's visual type. */
export function VisualTypePicker({ value, disabled, onChange }: { value: VisualType; disabled: boolean; onChange: (type: VisualType) => void }) {
  const t = useT(visualDesignerMessages);
  const text = useVisualText();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  function onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const index = VISUALS.findIndex(visual => visual.type === value);
    const next = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (index + 1) % VISUALS.length
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? (index - 1 + VISUALS.length) % VISUALS.length : -1;
    if (next < 0) return;
    event.preventDefault();
    const type = VISUALS[next]!.type;
    onChange(type);
    refs.current[type]?.focus();
  }
  return <div className="drp-viz-type-picker" role="radiogroup" aria-label={t('visualType')}>
    {VISUALS.map(visual => <button
      key={visual.type}
      ref={element => { refs.current[visual.type] = element; }}
      type="button"
      role="radio"
      aria-checked={value === visual.type}
      aria-label={text.label(visual.type)}
      title={t('visualTitle', { name: text.label(visual.type), description: text.description(visual.type) })}
      tabIndex={value === visual.type ? 0 : -1}
      className={`drp-viz-type${value === visual.type ? ' active' : ''}`}
      disabled={disabled}
      onClick={() => onChange(visual.type)}
      onKeyDown={onKeyDown}
    >
      <VisualIcon type={visual.type} />
    </button>)}
  </div>;
}

// ─── Tabs ───────────────────────────────────────────────────────────────────

export interface PropertyTab<T extends string> { id: T; label: string; badge?: string }

export function PropertyTabs<T extends string>({ label, tabs, active, onChange, panels }: { label: string; tabs: PropertyTab<T>[]; active: T; onChange: (tab: T) => void; panels: Record<T, ReactNode> }) {
  const baseId = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  function onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const index = tabs.findIndex(tab => tab.id === active);
    const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    const tab = tabs[next]!;
    onChange(tab.id);
    refs.current[tab.id]?.focus();
  }
  return <div className="drp-inspector-tabs">
    <div role="tablist" aria-label={label} className="drp-tablist">
      {tabs.map(tab => <button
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
        {tab.label}{tab.badge && <span className="drp-tab-badge">{tab.badge}</span>}
      </button>)}
    </div>
    {tabs.map(tab => <div key={tab.id} role="tabpanel" id={`${baseId}-${tab.id}-panel`} aria-labelledby={`${baseId}-${tab.id}-tab`} hidden={active !== tab.id} className="drp-tabpanel">
      {panels[tab.id]}
    </div>)}
  </div>;
}

// ─── Build pane (field wells) ───────────────────────────────────────────────

export interface BuildPaneProps {
  widget: DashboardWidget;
  dataset: DatasetDefinition;
  result?: QueryResult | null;
  disabled: boolean;
  onChangeType: (type: VisualType) => void;
  /** Returns an error message when the field cannot go into that well. */
  onBind: (field: DatasetField, role?: WellRole) => string | undefined;
  onUnbind: (item: WellItem) => void;
  onMove: (item: WellItem, delta: number) => void;
  onAggregation: (item: WellItem, aggregation: Aggregation) => void;
}

function acceptsField(role: VisualRole, field: DatasetField): boolean {
  return role.accepts === field.role || (role.accepts === 'measure' && field.role === 'dimension' && field.allowedAggregations.length > 0);
}

function FieldWell({ role, items, missing, dataset, disabled, onDropField, onAddField, onUnbind, onMove, onAggregation }: {
  role: VisualRole;
  items: WellItem[];
  missing: boolean;
  dataset: DatasetDefinition;
  disabled: boolean;
  onDropField: (fieldId: string) => void;
  onAddField: (field: DatasetField) => void;
  onUnbind: (item: WellItem) => void;
  onMove: (item: WellItem, delta: number) => void;
  onAggregation: (item: WellItem, aggregation: Aggregation) => void;
}) {
  const t = useT(visualDesignerMessages);
  const drop = useFieldDrop(onDropField, disabled);
  const headingId = useId();
  const bound = new Set(items.filter(item => item.role === role.id).map(item => `${item.kind}:${item.fieldId}`));
  const candidates = dataset.fields.filter(field => acceptsField(role, field)
    && (role.accepts === 'dimension' || field.allowedAggregations.length > 0)
    && !bound.has(`${role.accepts}:${field.id}`));
  const full = items.filter(item => item.used).length >= role.max;
  return <section className={`drp-well${drop.over ? ' drp-well-over' : ''}${missing ? ' drp-well-missing' : ''}`} aria-labelledby={headingId} {...drop.handlers}>
    <div className="drp-well-head">
      <h4 id={headingId}>{role.label}</h4>
      {missing ? <span className="drp-well-required">{t('required')}</span> : role.max > 1 && <span className="drp-well-count">{t('wellCount', { used: items.filter(item => item.used).length, max: role.max })}</span>}
    </div>
    {items.length ? <ul className="drp-well-items">
      {items.map((item, position) => {
        const field = dataset.fields.find(candidate => candidate.id === item.fieldId);
        const label = item.measure ? measureLabel(item.measure, dataset, t.locale) : field?.label ?? item.fieldId;
        const siblings = items.filter(other => other.role === item.role);
        const order = siblings.indexOf(item);
        return <li key={item.key} className={`drp-well-item${item.used ? '' : ' drp-well-item-unused'}`}>
          <span className="drp-well-item-name" title={item.used ? label : t('itemNotShownTitle', { name: label })}>{label}{!item.used && <small> {t('itemNotShown')}</small>}</span>
          {item.measure && field && field.allowedAggregations.length > 1 && <Select
            size="sm"
            className="drp-agg-select"
            label={t('summarizeField', { field: field.label })}
            value={item.measure.aggregation}
            disabled={disabled}
            onChange={value => onAggregation(item, value as Aggregation)}
            /* The aggregation code is what the API sees; only its name is translated. */
            options={field.allowedAggregations.map(aggregation => ({ value: aggregation, label: t(`agg.${aggregation}`) }))}
          />}
          {siblings.length > 1 && role.max > 1 && <>
            <button type="button" className="drp-icon-button drp-icon-button-small" aria-label={t('moveFieldUp', { name: label })} disabled={disabled || order === 0} onClick={() => onMove(item, -1)}>↑</button>
            <button type="button" className="drp-icon-button drp-icon-button-small" aria-label={t('moveFieldDown', { name: label })} disabled={disabled || order === siblings.length - 1} onClick={() => onMove(item, 1)}>↓</button>
          </>}
          <button type="button" className="drp-icon-button drp-icon-button-small" aria-label={t('removeFieldFrom', { name: label, well: role.label })} disabled={disabled} onClick={() => onUnbind(item)}>×</button>
          <span className="drp-sr-only">{t('positionOf', { position: position + 1, total: items.length })}</span>
        </li>;
      })}
    </ul> : <p className="drp-well-empty">{role.hint} {t('wellEmptyHint')}</p>}
    {candidates.length > 0 && <Select
      size="sm"
      className="drp-well-add"
      label={t('addFieldTo', { well: role.label })}
      value=""
      placeholder={full ? (role.max === 1 ? t('replaceField') : t('replaceLastField')) : t('addField')}
      disabled={disabled}
      onChange={value => {
        const field = dataset.fields.find(candidate => candidate.id === value);
        if (field) onAddField(field);
      }}
      // Numbers first; a text or date field in a value well is counted, so it says so.
      options={[...candidates.filter(field => field.role === role.accepts), ...candidates.filter(field => field.role !== role.accepts)].map(field => ({
        value: field.id,
        label: field.role === 'dimension' && role.accepts === 'measure'
          ? t(field.allowedAggregations.includes('countDistinct') ? 'distinctCountOf' : 'countOf', { field: field.label })
          : field.label,
      }))}
    />}
  </section>;
}

export function BuildPane({ widget, dataset, result, disabled, onChangeType, onBind, onUnbind, onMove, onAggregation }: BuildPaneProps) {
  const t = useT(visualDesignerMessages);
  const text = useVisualText();
  const [message, setMessage] = useState('');
  useEffect(() => { setMessage(''); }, [widget.id, widget.type]);
  const definition = text.visual(widget.type);
  const wells = wellsFor(widget);
  const missingList = missingRoles(widget);
  const missing = new Set<string>(missingList.map(role => role.id));
  const hints = visualHints(widget, dataset, result, t.locale);

  function bind(field: DatasetField, role?: VisualRole) {
    if (role && !acceptsField(role, field)) {
      setMessage(t(field.role === 'dimension' ? 'cannotBindCategory' : 'cannotBindValue', { field: field.label, well: role.label }));
      return;
    }
    setMessage(onBind(field, role?.id) ?? '');
  }

  return <div className="drp-build-pane">
    <div className="drp-inspector-block">
      <span className="drp-field-label">{t('visualType')}</span>
      <VisualTypePicker value={widget.type} disabled={disabled} onChange={onChangeType} />
      <p className="drp-viz-type-caption"><strong>{definition.label}.</strong> {definition.description}</p>
    </div>
    <div className="drp-wells">
      {definition.roles.map(role => <FieldWell
        key={role.id}
        role={role}
        items={wells[role.id] ?? []}
        missing={missing.has(role.id)}
        dataset={dataset}
        disabled={disabled}
        onDropField={fieldId => {
          const field = dataset.fields.find(candidate => candidate.id === fieldId);
          if (field) bind(field, role);
        }}
        onAddField={field => bind(field, role)}
        onUnbind={onUnbind}
        onMove={onMove}
        onAggregation={onAggregation}
      />)}
    </div>
    {/* `missingRoles` labels come from the registry, so this match stays on its English wording. */}
    {missingList.some(role => role.id === 'series' && role.label.includes('second')) && <p className="drp-muted drp-format-note">{t('stackedNeedsLegend')}</p>}
    {message && <p className="drp-well-message" role="status">{message}</p>}
    {hints.length > 0 && <ul className="drp-viz-hints" aria-label={t('suggestions')}>
      {hints.map(hint => <li key={hint.id}>
        <span>{hint.message}</span>
        {hint.suggest && hint.suggest !== widget.type && <button type="button" className="drp-link-button" disabled={disabled} onClick={() => onChangeType(hint.suggest!)}>
          {t('switchTo', { name: text.label(hint.suggest) })}
        </button>}
      </li>)}
    </ul>}
  </div>;
}

// ─── Format pane ────────────────────────────────────────────────────────────

const QUICK_COLORS = ['#2a7a54', '#1d4ed8', '#ea580c', '#7c3aed', '#be123c', '#1e293b'];
const WIDTHS = [3, 4, 6, 8, 12];
const THEME_KEYS = ['emerald', 'ocean', 'sunset', 'monochrome'] as const;
type ThemeKey = typeof THEME_KEYS[number];
const isThemeKey = (name: string): name is ThemeKey => (THEME_KEYS as readonly string[]).includes(name);

/** A palette added by a host has no catalog entry, so its own name is capitalized as before. */
function themeName(t: Translate<typeof visualDesignerMessages.en>, name: string): string {
  return isThemeKey(name) ? t(`theme.${name}`) : name.charAt(0).toUpperCase() + name.slice(1);
}

function GridNumber({ label, value, min, max, disabled, onChange }: { label: string; value: number; min: number; max: number; disabled: boolean; onChange: (value: number) => void }) {
  return <label className="drp-field-label">
    {label}
    <input
      type="number"
      className="drp-input"
      value={value}
      min={min}
      max={max}
      disabled={disabled}
      onChange={event => {
        const next = Number(event.target.value);
        if (Number.isFinite(next) && next >= min && next <= max) onChange(Math.round(next));
      }}
    />
  </label>;
}

export interface FormatPaneProps {
  widget: DashboardWidget;
  disabled: boolean;
  onOptions: (patch: Partial<WidgetOptions>) => void;
  onLayout: (patch: Partial<WidgetLayout>) => void;
  /** Sets or clears (empty string) the visual's own title. */
  onTitle?: (title: string) => void;
  dataset?: DatasetDefinition;
}

export function FormatPane({ widget, disabled, onOptions, onLayout, onTitle, dataset }: FormatPaneProps) {
  const t = useT(visualDesignerMessages);
  const common = useT(commonMessages);
  const definition = getVisual(widget.type);
  const options = widget.options ?? {};
  const theme = options.colorTheme ?? 'emerald';
  const palette = paletteFor(options);
  const seriesCount = (wellsFor(widget).values?.filter(item => item.used).length ?? 0) + (widget.encoding?.series ? 2 : 0);
  const legendApplies = definition.format.legend === 'always' || (definition.format.legend === 'multiSeries' && seriesCount > 1);
  const showLegend = options.showLegend ?? true;
  return <div className="drp-format-pane">
    {onTitle && <fieldset className="drp-format-group">
      <legend>{t('format.title')}</legend>
      <Toggle label={t('showTitle')} checked={options.showTitle ?? true} disabled={disabled} onChange={value => onOptions({ showTitle: value })} />
      <label className="drp-field-label">
        {t('titleText')}
        <input
          className="drp-input"
          maxLength={200}
          value={widget.title ?? ''}
          placeholder={derivedTitle(widget, dataset, undefined, t.locale)}
          disabled={disabled}
          onChange={event => onTitle(event.target.value)}
        />
      </label>
    </fieldset>}

    {definition.format.axes && <fieldset className="drp-format-group">
      <legend>{t('format.axes')}</legend>
      <Toggle label={t('showGridlines')} checked={options.showGridlines ?? true} disabled={disabled} onChange={value => onOptions({ showGridlines: value })} />
      <label className="drp-field-label">
        {t('xAxisTitle')}
        <input className="drp-input" maxLength={100} value={options.xAxisTitle ?? ''} disabled={disabled} onChange={event => onOptions({ xAxisTitle: event.target.value || undefined })} />
      </label>
      <label className="drp-field-label">
        {t('yAxisTitle')}
        <input className="drp-input" maxLength={100} value={options.yAxisTitle ?? ''} disabled={disabled} onChange={event => onOptions({ yAxisTitle: event.target.value || undefined })} />
      </label>
    </fieldset>}

    {definition.format.gauge && <fieldset className="drp-format-group">
      <legend>{t('format.gauge')}</legend>
      <label className="drp-field-label">
        {t('gaugeMax')}
        <input type="number" className="drp-input" value={options.gaugeMax ?? ''} placeholder={t('gaugeMaxAuto')} disabled={disabled} onChange={event => onOptions({ gaugeMax: event.target.value === '' ? undefined : Number(event.target.value) })} />
      </label>
      <label className="drp-field-label">
        {t('gaugeTarget')}
        <input type="number" className="drp-input" value={options.gaugeTarget ?? ''} placeholder={common('none')} disabled={disabled} onChange={event => onOptions({ gaugeTarget: event.target.value === '' ? undefined : Number(event.target.value) })} />
      </label>
    </fieldset>}

    {definition.format.colors && <fieldset className="drp-format-group">
      <legend>{t('format.colors')}</legend>
      <div className="drp-theme-picker" role="group" aria-label={t('colorTheme')}>
        {Object.keys(COLOR_THEMES).map(name => <button
          key={name}
          type="button"
          aria-pressed={theme === name}
          className={`drp-theme-chip${theme === name ? ' active' : ''}`}
          disabled={disabled}
          onClick={() => onOptions({ colorTheme: name })}
        >
          <span className="drp-theme-swatch" aria-hidden="true" style={{ background: `linear-gradient(90deg, ${COLOR_THEMES[name]!.slice(0, 3).join(', ')})` }} />
          {themeName(t, name)}
        </button>)}
      </div>
      <label className="drp-field-label" htmlFor={`drp-primary-${widget.id}`}>{t('mainColor')}</label>
      <div className="drp-color-picker-row">
        <input id={`drp-primary-${widget.id}`} type="color" className="drp-color-input" value={palette[0]} disabled={disabled} onChange={event => onOptions({ primaryColor: event.target.value })} />
        <div className="drp-quick-swatches">
          {/* The hex value is data, not copy, so it is passed through untranslated. */}
          {QUICK_COLORS.map(color => <button key={color} type="button" className="drp-swatch-circle" style={{ backgroundColor: color }} aria-label={t('useColor', { color })} disabled={disabled} onClick={() => onOptions({ primaryColor: color })} />)}
          {options.primaryColor && <button type="button" className="drp-link-button" disabled={disabled} onClick={() => onOptions({ primaryColor: undefined })}>{t('useTheme')}</button>}
        </div>
      </div>
    </fieldset>}

    {definition.format.dataLabels && <fieldset className="drp-format-group">
      <legend>{t('format.labels')}</legend>
      <Toggle label={t('showDataLabels')} checked={options.showDataLabels ?? !['line', 'area', 'stackedArea'].includes(widget.type)} disabled={disabled} onChange={value => onOptions({ showDataLabels: value })} />
    </fieldset>}

    {definition.format.legend && <fieldset className="drp-format-group">
      <legend>{t('format.legend')}</legend>
      {legendApplies ? <>
        <Toggle label={t('showLegend')} checked={showLegend} disabled={disabled} onChange={value => onOptions({ showLegend: value })} />
        {showLegend && <div className="drp-field-label">
          {t('legendPositionLabel')}
          <Select
            label={t('legendPosition')}
            value={options.legendPosition ?? (widget.type === 'pie' || widget.type === 'donut' ? 'right' : 'top')}
            disabled={disabled}
            onChange={value => onOptions({ legendPosition: value as WidgetOptions['legendPosition'] })}
            options={[{ value: 'top', label: t('legend.top') }, { value: 'bottom', label: t('legend.bottom') }, { value: 'left', label: t('legend.left') }, { value: 'right', label: t('legend.right') }]}
          />
        </div>}
      </> : <p className="drp-muted drp-format-note">{t('legendNote')}</p>}
    </fieldset>}

    <fieldset className="drp-format-group">
      <legend>{t('format.size')}</legend>
      <span className="drp-field-label">{t('width')}</span>
      <div className="drp-segmented" role="group" aria-label={t('width')}>
        {WIDTHS.map(width => <button key={width} type="button" aria-pressed={widget.layout.w === width} className={widget.layout.w === width ? 'active' : ''} disabled={disabled} onClick={() => onLayout({ w: width })}>
          {width === 12 ? t('widthFull') : t('widthFraction', { width })}
        </button>)}
      </div>
      <div className="drp-format-grid">
        <GridNumber label={t('height')} value={widget.layout.h} min={MIN_HEIGHT} max={MAX_HEIGHT} disabled={disabled} onChange={h => onLayout({ h })} />
        <GridNumber label={t('column')} value={widget.layout.x + 1} min={1} max={GRID_COLUMNS - widget.layout.w + 1} disabled={disabled} onChange={column => onLayout({ x: column - 1 })} />
        <GridNumber label={t('row')} value={widget.layout.y + 1} min={1} max={200} disabled={disabled} onChange={row => onLayout({ y: row - 1 })} />
      </div>
      <p className="drp-muted drp-format-note">{t('layoutTip')}</p>
    </fieldset>
  </div>;
}

// ─── Visual chrome: table toggle and focus mode ─────────────────────────────

export function VisualHeaderActions({ title, tableView, canToggle, onToggleTable, onFocus }: { title: string; tableView: boolean; canToggle: boolean; onToggleTable: () => void; onFocus: () => void }) {
  const t = useT(visualDesignerMessages);
  return <div className="drp-visual-actions">
    {canToggle && <button type="button" className="drp-icon-button drp-icon-button-small" aria-pressed={tableView} aria-label={tableView ? t('showAsChart', { title }) : t('showAsTable', { title })} title={tableView ? t('showAsChartShort') : t('showAsTableShort')} onClick={event => { event.stopPropagation(); onToggleTable(); }}>
      {tableView ? '◔' : '▦'}
    </button>}
    <button type="button" className="drp-icon-button drp-icon-button-small" aria-label={t('focusOn', { title })} title={t('focusMode')} onClick={event => { event.stopPropagation(); onFocus(); }}>⤢</button>
  </div>;
}

export function VisualFocusDialog({ title, onClose, returnFocus, children }: { title: string; onClose: () => void; returnFocus?: RefObject<HTMLElement | null>; children: ReactNode }) {
  const t = useT(visualDesignerMessages);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = returnFocus?.current ?? (document.activeElement as HTMLElement | null);
    closeRef.current?.focus();
    return () => { opener?.focus?.(); };
    // Focus once when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]') ?? []);
    if (!focusable.length) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  return <div className="drp-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={dialogRef} className="drp-dialog drp-focus-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <div className="drp-focus-dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button ref={closeRef} type="button" className="drp-button drp-button-small" onClick={onClose}>{t('backToDashboard')}</button>
      </div>
      <div className="drp-focus-dialog-body">{children}</div>
    </div>
  </div>;
}

// ─── Visual "More options" menu ─────────────────────────────────────────────

export interface VisualMenuItem { id: string; label: string; shortcut?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }

/** The "…" menu on a Power BI-style visual (Radix DropdownMenu, ADR-020). */
export function VisualMenu({ title, items }: { title: string; items: VisualMenuItem[] }) {
  const t = useT(visualDesignerMessages);
  return <div className="drp-visual-menu" onClick={event => event.stopPropagation()}>
    <Menu label={t('moreOptionsFor', { title })} items={items} />
  </div>;
}

// ─── Editor panes (Filters / Visualizations / Data) ─────────────────────────

/** A right-hand editor pane that collapses to a narrow labelled strip. `paneRef` lets the designer bring it into view and focus it. */
export function EditorPane({ title, collapsed, onToggle, children, className = '', paneRef }: { title: string; collapsed: boolean; onToggle: () => void; children: ReactNode; className?: string; paneRef?: Ref<HTMLElement> }) {
  const t = useT(visualDesignerMessages);
  const headingId = useId();
  return <section ref={paneRef} tabIndex={-1} className={`drp-bi-pane ${className}${collapsed ? ' drp-bi-pane-collapsed' : ''}`} aria-labelledby={headingId}>
    <header className="drp-bi-pane-head">
      <h2 id={headingId}>{title}</h2>
      <button
        type="button"
        className="drp-icon-button drp-icon-button-small drp-bi-pane-toggle"
        aria-expanded={!collapsed}
        aria-label={collapsed ? t('expandPane', { title }) : t('collapsePane', { title })}
        title={collapsed ? t('expandPaneShort', { title }) : t('collapsePaneShort', { title })}
        onClick={onToggle}
      >{collapsed ? '‹' : '›'}</button>
    </header>
    {!collapsed && <div className="drp-bi-pane-body">{children}</div>}
  </section>;
}
