import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconButton, OptionSelect } from './ui';
import { DateField } from './ui/date-field';
import type { CSSProperties, ReactNode } from 'react';
import type { ReportingClient } from '@drp/client';
import { ReportingError } from '@drp/client';
import type { Aggregation, Scalar, TimeGrain, ArtifactDefinition, ArtifactResponse, DashboardWidget, DashboardWidgetV2, DatasetDefinition, DatasetField, QueryFilter, QueryMeasure, QueryRequest, QueryResult, QuerySort, ReportColumnFormat, ReportGrouping, ReportPageV2, WidgetLayout, WidgetOptions } from '@drp/contracts';
import { ArtifactLibrary, ArtifactViewerPanel } from './library';
import { ErrorNotice, Loading, ResultVisual, describeActive, filtersFromActive, type ActiveFilter } from './shared';
import { ParameterBar, parameterValuesFor, parametersOf, type ParameterValues } from './parameter-bar';
import { AnalyticsPane, DRILL_BAR_HEIGHT, DrillControls, FilterListEditor, drillLevelsOf, drillSpec } from './visuals/analysis';
import { ReportTable } from './report-table';
import { useReportingClient } from './context';
import {
  ColumnsPanel, DesignProgress, FieldExplorer, FiltersPanel, InspectorTabs, PagePanel, PageSetupButton, PageSetupDialog, PublishDialog, ReportPaperDropZone, ReportToolsPalette, TableBuilderShelf,
  AGGREGATION_LABELS, canonicalStringify, describeFilter, draftToFilter, filterToDraft, measureColumnId, newDraftId, normalizePage, pageDimensionsMm, useDesignHistory, useStableCallback,
  type DesignStep, type FilterDraft, type InspectorTab, type ReadinessItem, type ReportColumn, type ReportTool, type SelectedMeasure,
} from './report-designer';
import {
  EMPTY_STASH, adaptToVisual, bindField, columnLabelsFor, dashboardWidgetsOf, defaultSpecForVisual, deriveEncoding, getVisual, isHelperMeasure, isRunnable,
  measureLabel, missingRoles, preferredCategory, preferredValue, withReadableDefaults, moveBinding, setBindingAggregation, unbindField, visualTitle, wellsFor, type BindingStash, type VisualType, type WellItem, type WellRole,
} from './visuals/registry';
import { BuildPane, EditorPane, FormatPane, PropertyTabs, VisualFocusDialog, VisualHeaderActions, VisualIcon, VisualMenu, VisualizationsPane } from './visuals/visual-designer';
import { DashboardCanvas } from './visuals/dashboard-canvas';
import { bodyHeightForRows, firstFreeSlot, insertWidget, moveWidgetTo, normalizeWidgets, removeFromLayout, resizeWidgetTo } from './visuals/layout';
import { useVisualText, type VisualText } from './visuals/visual-text';
import { useI18n, useT } from './i18n/core';
import { studioMessages } from './i18n/messages/studio';
import { commonMessages } from './i18n/messages/common';

const MAX_WIDGETS = 20;
/**
 * ADR-037: after "Refresh data", the preview queries sent this soon ask the server for a new procedure result. They
 * leave together (one query, or every visual after the 400 ms settle), so the server builds the result once.
 */
const REFRESH_SOURCE_WINDOW_MS = 2_000;

const helperPrefix = 'drp_internal_count_';
const defaultPage: ReportPageV2 = {
  size: 'A4',
  orientation: 'portrait',
  marginsMm: { topMm: 15, rightMm: 15, bottomMm: 15, leftMm: 15 },
  header: '',
  footer: '',
  showPageNumber: true,
};
const defaultQueryOptions = { sort: [] as QuerySort[], limit: 500 };
type ZoomLevel = 'fit' | 75 | 100 | 125;
interface ReportDesign {
  name: string;
  datasetId: string;
  dimensions: string[];
  measures: SelectedMeasure[];
  page: ReportPageV2;
  groupField: string;
  showSubtotals: boolean;
  showGrandTotal: boolean;
  formats: ReportColumnFormat[];
  filterDrafts: FilterDraft[];
  sort: QuerySort[];
  limit: number;
}

/**
 * The first fields a new report or dashboard opens with, chosen for people reading it: a category
 * worth comparing (not a per-row identifier) and how many records there are, or the first value.
 */
function starterSelection(dataset: DatasetDefinition | undefined): { dimensions: string[]; measures: SelectedMeasure[] } {
  if (!dataset) return { dimensions: [], measures: [] };
  const category = preferredCategory(dataset);
  const value = preferredValue(dataset);
  return {
    dimensions: category ? [category.id] : [],
    measures: value ? [{ field: value.field, aggregation: value.aggregation, alias: value.alias ?? 'drp_m_0' }] : [],
  };
}

/**
 * The visuals a new dashboard starts with: the headline number, a comparison ranked largest first
 * and the detail table. Three visuals, three queries, as before. A trend chart added from the
 * ribbon opens by month (see `withReadableDefaults`).
 */
function starterWidgets(query: QueryRequest, dataset?: DatasetDefinition): DashboardWidget[] {
  const spec = (type: VisualType) => {
    const adapted = withReadableDefaults(adaptToVisual(type, { type, query, encoding: deriveEncoding(type, query) }).spec, dataset);
    return { query: adapted.query, encoding: adapted.encoding };
  };
  return [
    { id: 'kpi-1', type: 'kpi', ...spec('kpi'), layout: { x: 0, y: 0, w: 4, h: 2 }, options: { colorTheme: 'emerald', showDataLabels: true } },
    { id: 'bar-1', type: 'bar', ...spec('bar'), layout: { x: 4, y: 0, w: 8, h: 4 }, options: { colorTheme: 'emerald', showDataLabels: true } },
    { id: 'table-1', type: 'table', ...spec('table'), layout: { x: 0, y: 4, w: 12, h: 4 } },
  ];
}

interface EditorPage { id: string; name: string; widgets: DashboardWidget[]; filters?: QueryFilter[] }
const INITIAL_PAGES: EditorPage[] = [{ id: 'page-1', name: 'Page 1', widgets: [] }];
const MAX_PAGES = 10;
const ONBOARDING_KEY = 'drp.studio.quickStart';
const MAX_DASHBOARD_WIDGETS = 60;

/** Adds report and page filters whose field the widget's dataset can filter, as the server does (ADR-019). */
function withScopeFilters(query: QueryRequest, filters: QueryFilter[], dataset: DatasetDefinition | undefined): QueryRequest {
  const extra = filters.filter(filter => dataset?.fields.some(field => field.id === filter.field && field.filterable));
  return extra.length ? { ...query, filters: [...query.filters, ...extra] } : query;
}

/** A widget as dashboard v2 stores it: with an encoding, without an empty title. */
function toWidgetV2(widget: DashboardWidget): DashboardWidgetV2 {
  const { title, ...rest } = widget;
  return { ...rest, ...(title?.trim() ? { title: title.trim() } : {}), encoding: widget.encoding ?? deriveEncoding(widget.type, widget.query) };
}

function textOnlyDesignChange(previous: ReportDesign, next: ReportDesign): boolean {
  const strip = (design: ReportDesign) => canonicalStringify({ ...design, name: '', page: { ...design.page, header: '', footer: '' }, filterDrafts: design.filterDrafts.map(draft => ({ ...draft, value: '' })) });
  return strip(previous) === strip(next);
}

function nextMeasureAlias(measures: SelectedMeasure[]): string {
  let index = 0;
  while (measures.some(measure => measure.alias === `drp_m_${index}`)) index += 1;
  return `drp_m_${index}`;
}

function isReportV2(definition: ArtifactDefinition): definition is Extract<ArtifactDefinition, { schemaVersion: 2 }> {
  return definition.kind === 'report' && definition.schemaVersion === 2;
}

function dimensionsOf(definition: ArtifactDefinition): string[] {
  if (definition.kind !== 'report') return [];
  return definition.components[0]?.query.dimensions ?? [];
}

function measuresOf(definition: ArtifactDefinition): SelectedMeasure[] {
  if (definition.kind !== 'report') return [];
  return definition.components[0]?.query.measures
    .filter(measure => !measure.alias?.startsWith(helperPrefix))
    .map(measure => ({ field: measure.field, aggregation: measure.aggregation, alias: measure.alias })) ?? [];
}

function queryOf(definition: ArtifactDefinition): QueryRequest | undefined {
  if (definition.kind !== 'report') return undefined;
  return definition.components[0]?.query;
}

export interface ReportStudioProps {
  client?: ReportingClient;
  onSaved?: (artifactId: string) => void;
  /** ADR-028: show the Embed action on published reports (Reporting Studio). Hosts leave it off. */
  showEmbed?: boolean;
  /** ADR-029: show "Publish to web" on published reports (workspace administrators in Reporting Studio). */
  showPublishToWeb?: boolean;
  /** Show the report library under the designer. Default true; Reporting Studio has its own Report library page. */
  showLibrary?: boolean;
  /** Start on the Studio hub (with explicit Create new buttons and recent drafts) or directly in the editor. Default `'editor'`. */
  startMode?: 'editor' | 'hub';
  /** Open a saved report or dashboard for editing, or start a new report. A new `nonce` repeats the request. */
  request?: StudioRequest;
}

export type StudioRequest =
  | { action: 'open'; id: string; nonce: number }
  | { action: 'new'; kind?: 'report' | 'dashboard'; nonce: number }
  | { action: 'hub'; nonce: number };

export function ReportStudio({ client: propClient, onSaved, showEmbed = false, showPublishToWeb = false, showLibrary = true, startMode = 'editor', request }: ReportStudioProps) {
  const client = useReportingClient(propClient);
  const t = useT(studioMessages);
  const tc = useT(commonMessages);
  const { formatTime } = useI18n();
  const visualText = useVisualText();
  const [stateClient, setStateClient] = useState(client);
  const [datasets, setDatasets] = useState<DatasetDefinition[]>([]);
  const [datasetId, setDatasetId] = useState('');
  const [dimensions, setDimensions] = useState<string[]>([]);
  const [measures, setMeasures] = useState<SelectedMeasure[]>([]);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'report' | 'dashboard'>('report');
  const [page, setPage] = useState<ReportPageV2>(defaultPage);
  const [groupField, setGroupField] = useState('');
  const [showSubtotals, setShowSubtotals] = useState(true);
  const [showGrandTotal, setShowGrandTotal] = useState(true);
  const [formats, setFormats] = useState<ReportColumnFormat[]>([]);
  const [fieldSearch, setFieldSearch] = useState('');
  const [queryOptions, setQueryOptions] = useState(defaultQueryOptions);
  const [filterDrafts, setFilterDrafts] = useState<FilterDraft[]>([]);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('columns');
  const [zoom, setZoom] = useState<ZoomLevel>('fit');
  const [publishOpen, setPublishOpen] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  // A request from outside (the Report library page) waits here while the open draft has unsaved changes.
  const [pendingRequest, setPendingRequest] = useState<StudioRequest | null>(null);
  const handledRequest = useRef(0);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [resultKey, setResultKey] = useState('');
  const [resultQuery, setResultQuery] = useState<QueryRequest | null>(null);
  const [reportResult, setReportResult] = useState<QueryResult | null>(null);
  const [previewedAt, setPreviewedAt] = useState<Date | null>(null);
  /** ADR-037: per dataset, when its stored procedure ran, for previews answered from the design-time cache. */
  const [dataAsOf, setDataAsOf] = useState<Record<string, string>>({});
  const refreshSourceUntil = useRef(0);
  const previewController = useRef<AbortController | null>(null);
  const previewGeneration = useRef(0);
  const rootRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const headerRef = useRef<HTMLInputElement>(null);
  const footerRef = useRef<HTMLInputElement>(null);
  const publishButtonRef = useRef<HTMLButtonElement>(null);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [saved, setSaved] = useState<ArtifactResponse | null>(null);
  const [busy, setBusy] = useState<'preview' | 'save' | 'publish' | 'open' | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [catalogError, setCatalogError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const [viewId, setViewId] = useState<string | null>(null);
  const [libraryKey, setLibraryKey] = useState(0);
  const [studioView, setStudioView] = useState<'hub' | 'editor'>(startMode);
  const [hubArtifacts, setHubArtifacts] = useState<ArtifactResponse[]>([]);
  const [hubLoading, setHubLoading] = useState(false);
  const [hubError, setHubError] = useState<unknown>(null);
  const [hubSearch, setHubSearch] = useState('');
  const [hubKind, setHubKind] = useState<'all' | 'report' | 'dashboard'>('all');
  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  const pageSetupButtonRef = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const operation = useRef<AbortController | null>(null);
  const crossFilterController = useRef<AbortController | null>(null);
  useEffect(() => () => { crossFilterController.current?.abort(); }, []);

  // Dashboard state
  // Dashboard pages (ADR-019). The active page's widgets are what the canvas edits.
  const [pages, setPages] = useState<EditorPage[]>(INITIAL_PAGES);
  const [activePageId, setActivePageId] = useState(INITIAL_PAGES[0]!.id);
  const [reportFilters, setReportFilters] = useState<QueryFilter[]>([]);
  const [renamingPageId, setRenamingPageId] = useState<string | null>(null);
  const activePage = pages.find(page => page.id === activePageId) ?? pages[0]!;
  const activePageRef = useRef(activePage.id);
  activePageRef.current = activePage.id;
  const dashboardWidgets = activePage.widgets;
  const setDashboardWidgets = useCallback((widgets: DashboardWidget[]) => {
    setPages(current => current.map(page => page.id === activePageRef.current ? { ...page, widgets } : page));
  }, []);
  /** Drill path per widget: one value per level above the shown one. */
  const [drillPaths, setDrillPaths] = useState<Record<string, Scalar[]>>({});
  const [drillModes, setDrillModes] = useState<Record<string, boolean>>({});
  const [selectedWidgetId, setSelectedWidgetId] = useState<string | null>(null);
  const [widgetResults, setWidgetResults] = useState<Record<string, QueryResult>>({});
  const [previewFilter, setPreviewFilter] = useState<ActiveFilter | null>(null);
  /** ADR-024: parameter values chosen in the preview; null uses every dataset parameter's default. Never saved. */
  const [runtimeValues, setRuntimeValues] = useState<ParameterValues | null>(null);
  const runtimeValuesRef = useRef<ParameterValues | null>(null);
  runtimeValuesRef.current = runtimeValues;
  /** Counts cross-filter choices, so a visual refresh that started earlier does not undo a newer one. */
  const filterChoice = useRef(0);
  const previewFilterRef = useRef<ActiveFilter | null>(null);
  previewFilterRef.current = previewFilter;
  const baseWidgetResults = useRef<Record<string, QueryResult>>({});
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const fullScreenButtonRef = useRef<HTMLButtonElement>(null);
  const [reportPanes, setReportPanes] = useState<{ left: boolean; right: boolean }>({ left: true, right: true });
  const [collapsedPanes, setCollapsedPanes] = useState<Record<'filters' | 'visualizations' | 'data', boolean>>(() => ({
    // Like Power BI on a laptop: the Filters pane starts collapsed so the canvas keeps its room.
    filters: true,
    visualizations: false,
    data: typeof window !== 'undefined' && window.innerWidth < 1280,
  }));
  const [dashboardTab, setDashboardTab] = useState<'build' | 'format' | 'analytics'>('build');
  // "Choose fields" and "Format" open the Visualizations pane; in a narrow container the panes sit below the canvas,
  // so the pane is brought into view and focused once it has rendered.
  const visualizationsPaneRef = useRef<HTMLElement>(null);
  const [revealVisualizations, setRevealVisualizations] = useState(0);
  useEffect(() => {
    if (!revealVisualizations) return;
    const pane = visualizationsPaneRef.current;
    pane?.scrollIntoView?.({ block: 'nearest' });
    pane?.focus({ preventScroll: true });
  }, [revealVisualizations]);
  const [tableViews, setTableViews] = useState<Record<string, boolean>>({});
  const [focusWidgetId, setFocusWidgetId] = useState<string | null>(null);
  const [widgetErrors, setWidgetErrors] = useState<Record<string, unknown>>({});
  const [refreshingWidgets, setRefreshingWidgets] = useState<string[]>([]);
  const [widgetRefreshTick, setWidgetRefreshTick] = useState(0);
  const [visualMessage, setVisualMessage] = useState('');
  /** Query keys of the widget results currently in baseWidgetResults. */
  const fetchedWidgetKeys = useRef<Record<string, string>>({});
  /** Fields a widget dropped when its visual type changed, restored if it changes back. */
  const bindingStash = useRef<Record<string, BindingStash>>({});

  type DateSlicerPreset = 'all' | '7d' | '30d' | 'month' | 'year' | 'custom';
  const [dateSlicerPreset, setDateSlicerPreset] = useState<DateSlicerPreset>('all');
  const [slicerStartDate, setSlicerStartDate] = useState('');
  const [slicerEndDate, setSlicerEndDate] = useState('');
  const [slicerField, setSlicerField] = useState('');
  // The quick-start strip stays hidden for this viewer once dismissed (a browser-only convenience).
  const [showOnboarding, setShowOnboarding] = useState(() => {
    try { return window.localStorage.getItem(ONBOARDING_KEY) !== 'dismissed'; } catch { return true; }
  });
  const [manualGuide, setManualGuide] = useState(false);
  function dismissOnboarding() {
    setShowOnboarding(false);
    setManualGuide(false);
    try { window.localStorage.setItem(ONBOARDING_KEY, 'dismissed'); } catch { /* storage unavailable */ }
  }

  function handleQuickStartSample() {
    if (datasets.length > 0) {
      const sample = datasets[0];
      setDatasetId(sample.id);
      const starter = starterSelection(sample);
      setDimensions(starter.dimensions);
      setMeasures(starter.measures);
      if (!name.trim()) setName(sample.name);
      setNotice(t('sampleLoaded'));
    }
  }


  const applyDesign = useCallback((next: ReportDesign) => {
    generation.current += 1;
    operation.current?.abort();
    operation.current = null;
    setBusy(null);
    setError(null);
    setNotice('');
    setName(next.name);
    setDatasetId(next.datasetId);
    setDimensions(next.dimensions);
    setMeasures(next.measures);
    setPage(next.page);
    setGroupField(next.groupField);
    setShowSubtotals(next.showSubtotals);
    setShowGrandTotal(next.showGrandTotal);
    setFormats(next.formats);
    setFilterDrafts(next.filterDrafts);
    setQueryOptions({ sort: next.sort, limit: next.limit });
  }, []);
  const design = useMemo<ReportDesign>(() => ({
    name, datasetId, dimensions, measures, page, groupField, showSubtotals, showGrandTotal, formats, filterDrafts,
    sort: queryOptions.sort, limit: queryOptions.limit,
  }), [name, datasetId, dimensions, measures, page, groupField, showSubtotals, showGrandTotal, formats, filterDrafts, queryOptions]);
  const history = useDesignHistory(design, applyDesign, textOnlyDesignChange);
  const markBaseline = history.markBaseline;
  const resetHistory = history.resetTo;

  // Dashboard edits (layout, fields, type, options) have their own undo history.
  const applyDashboardDesign = useCallback((next: { pages: EditorPage[]; reportFilters: QueryFilter[] }) => {
    generation.current += 1;
    operation.current?.abort();
    operation.current = null;
    setBusy(null);
    setError(null);
    setNotice('');
    setPages(next.pages);
    setReportFilters(next.reportFilters);
    if (!next.pages.some(page => page.id === activePageRef.current)) setActivePageId(next.pages[0]!.id);
  }, []);
  const dashboardDesign = useMemo(() => ({ pages, reportFilters }), [pages, reportFilters]);
  const dashboardHistory = useDesignHistory(dashboardDesign, applyDashboardDesign, () => false);
  const markDashboardBaseline = dashboardHistory.markBaseline;

  useEffect(() => {
    const controller = new AbortController();
    generation.current += 1;
    operation.current?.abort();
    operation.current = null;
    crossFilterController.current?.abort();
    crossFilterController.current = null;
    previewGeneration.current += 1;
    previewController.current?.abort();
    previewController.current = null;
    markBaseline();
    markDashboardBaseline();
    setPreviewing(false);
    setPreviewError(null);
    setResultKey('');
    setReportResult(null);
    setResultQuery(null);
    setPublishOpen(false);
    setFilterDrafts([]);
    setStateClient(client);
    setBusy(null);
    setNotice('');
    setViewId(null);
    setLoading(true);
    setCatalogError(null);
    setError(null);
    setSaved(null);
    setResult(null);
    setWidgetResults({});
    setDatasets([]);
    setDatasetId('');
    setPages(INITIAL_PAGES);
    setActivePageId(INITIAL_PAGES[0]!.id);
    setReportFilters([]);
    setSelectedWidgetId(null);
    setStudioView(startMode);
    resetDashboardCaches();
    client.listDatasets(controller.signal).then(items => {
      if (controller.signal.aborted) return;
      setDatasets(items);
      const first = items[0];
      if (first) {
        markBaseline();
        setDatasetId(first.id);
        if (startMode !== 'hub') {
          const starter = starterSelection(first);
          setDimensions(starter.dimensions);
          setMeasures(starter.measures);
          // A new report is named after its data until the author types a title.
          setName(current => current.trim() ? current : first.name);
        }
      }
    }).catch(reason => { if (!controller.signal.aborted) setCatalogError(reason); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); generation.current += 1; operation.current?.abort(); crossFilterController.current?.abort(); previewGeneration.current += 1; previewController.current?.abort(); };
  }, [client, retry, markBaseline, markDashboardBaseline, startMode]);

  useEffect(() => {
    if (startMode !== 'hub' || studioView !== 'hub' || stateClient !== client) return;
    const controller = new AbortController();
    setHubLoading(true);
    setHubError(null);
    client.listArtifacts(controller.signal)
      .then(items => { if (!controller.signal.aborted) setHubArtifacts(items); })
      .catch(reason => { if (!controller.signal.aborted) setHubError(reason); })
      .finally(() => { if (!controller.signal.aborted) setHubLoading(false); });
    return () => controller.abort();
  }, [client, stateClient, startMode, studioView, libraryKey]);

  const dataset = datasets.find(item => item.id === datasetId);
  const appliedFilters = useMemo<QueryFilter[]>(() => filterDrafts.flatMap(draft => {
    const converted = draftToFilter(draft, dataset);
    return converted.filter ? [converted.filter] : [];
  }), [filterDrafts, dataset]);
  const incompleteFilters = filterDrafts.length - appliedFilters.length;
  const query = useMemo<QueryRequest>(() => {
    const queryMeasures: QueryMeasure[] = measures.flatMap((measure, index) => {
      const selected: QueryMeasure = measure.alias
        ? { field: measure.field, aggregation: measure.aggregation, alias: measure.alias }
        : { field: measure.field, aggregation: measure.aggregation };
      const field = dataset?.fields.find(item => item.id === measure.field);
      return measure.aggregation === 'avg' && field?.allowedAggregations.includes('count')
        ? [selected, { field: measure.field, aggregation: 'count', alias: `${helperPrefix}${index}` }]
        : [selected];
    });
    const outputIds = new Set([...dimensions, ...queryMeasures.map(measure => measure.alias ?? `${measure.aggregation}_${measure.field}`)]);
    return {
      schemaVersion: 1,
      datasetId,
      dimensions,
      measures: queryMeasures,
      filters: appliedFilters,
      sort: queryOptions.sort.filter(item => outputIds.has(item.field)),
      limit: queryOptions.limit,
    };
  }, [dataset, datasetId, dimensions, measures, queryOptions, appliedFilters]);
  const queryKey = useMemo(() => canonicalStringify(query) + (runtimeValues ? `|${canonicalStringify(runtimeValues)}` : ''), [query, runtimeValues]);
  const latestQuery = useRef(query);
  latestQuery.current = query;

  const canGroupTotals = !dataset || measures.every(measure => measure.aggregation !== 'avg' || dataset.fields.find(field => field.id === measure.field)?.allowedAggregations.includes('count'));
  const grouping = canGroupTotals && groupField && dimensions.includes(groupField) && (showSubtotals || showGrandTotal)
    ? { field: groupField, showSubtotals, showGrandTotal } satisfies ReportGrouping
    : undefined;
  const reportDefinition = useMemo<ArtifactDefinition>(() => ({
    schemaVersion: 2,
    kind: 'report',
    name: name.trim(),
    page,
    components: [{ id: 'table-1', type: 'table', query }],
    ...(grouping ? { grouping } : {}),
    formats,
  }), [name, page, query, grouping, formats]);

  const activeDashboardWidgets = useMemo<DashboardWidget[]>(() => {
    if (dashboardWidgets.length > 0) return dashboardWidgets;
    return starterWidgets(query, dataset);
  }, [dashboardWidgets, query, dataset]);
  const barParameters = useMemo(() => parametersOf(kind === 'dashboard'
    ? [...new Set(activeDashboardWidgets.map(widget => widget.query.datasetId))].map(id => datasets.find(item => item.id === id))
    : [dataset]), [kind, activeDashboardWidgets, datasets, dataset]);

  const dateFields = useMemo(() => {
    return dataset?.fields.filter(f => f.dataType === 'date') ?? [];
  }, [dataset]);

  const primaryDateField = dateFields[0];

  useEffect(() => {
    if (primaryDateField && !slicerField) {
      setSlicerField(primaryDateField.id);
    }
  }, [primaryDateField, slicerField]);

  const dashboardDefinition = useMemo<ArtifactDefinition>(() => ({
    schemaVersion: 2,
    kind: 'dashboard',
    name: name.trim(),
    pages: pages.map(page => ({
      id: page.id,
      name: page.name,
      widgets: (page.id === activePage.id ? activeDashboardWidgets : page.widgets).map(toWidgetV2),
      ...(page.filters?.length ? { filters: page.filters } : {}),
    })),
    ...(reportFilters.length ? { filters: reportFilters } : {}),
  }), [name, activeDashboardWidgets, pages, activePage.id, reportFilters]);

  // Preview queries add the report and page filters the dataset can take, and the drill path.
  const scopeFilters = useMemo(() => [...reportFilters, ...(activePage.filters ?? [])], [reportFilters, activePage.filters]);
  function previewQueryFor(w: DashboardWidget): QueryRequest {
    const path = drillPaths[w.id] ?? [];
    const base = path.length ? drillSpec(w, path).query : w.query;
    return withRuntimeParameters(withScopeFilters(base, scopeFilters, datasets.find(item => item.id === w.query.datasetId)));
  }
  /** ADR-024: adds the values chosen in the parameter bar for this query's dataset; stored definitions never carry them. */
  function withRuntimeParameters(request: QueryRequest): QueryRequest {
    const values = parameterValuesFor(datasets.find(item => item.id === request.datasetId), runtimeValuesRef.current);
    return values ? { ...request, parameters: values } : request;
  }
  /**
   * Every design preview query. ADR-037: a stored-procedure dataset is answered from a result the server cached
   * for up to 10 minutes (`sourceCache: 'use'`); the queries sent right after "Refresh data" ask for a new one.
   * The request key (and so what re-runs) never includes this choice.
   */
  async function previewQuery(request: QueryRequest, signal?: AbortSignal): Promise<QueryResult> {
    const sourceCache = Date.now() < refreshSourceUntil.current ? 'refresh' : 'use';
    const response = await client.query({ ...withRuntimeParameters(request), sourceCache }, signal);
    // A response that arrives after its preview was replaced does not change the label either.
    if (!signal?.aborted) noteDataAsOf(request.datasetId, response.dataAsOf);
    return response;
  }
  function noteDataAsOf(datasetId: string, value: string | undefined) {
    setDataAsOf(current => {
      if (current[datasetId] === value) return current;
      const next = { ...current };
      if (value) next[datasetId] = value;
      else delete next[datasetId];
      return next;
    });
  }
  /** ADR-037: runs the procedure again for every visual on the page and replaces the cached result. */
  function refreshSourceData() {
    refreshSourceUntil.current = Date.now() + REFRESH_SOURCE_WINDOW_MS;
    if (kind === 'dashboard') {
      fetchedWidgetKeys.current = {};
      setWidgetRefreshTick(tick => tick + 1);
    } else {
      void runReportPreview(latestQuery.current, queryKey);
    }
  }
  const oldestDataAsOf = Object.values(dataAsOf).sort()[0];

  const definition = kind === 'report' ? reportDefinition : dashboardDefinition;
  const dirty = !saved || canonicalStringify(saved.definition) !== canonicalStringify(definition);
  const canPreview = kind === 'dashboard'
    ? (!!dataset && activeDashboardWidgets.length > 0)
    : (!!dataset && (dimensions.length > 0 || measures.length > 0));


  function resetDashboardCaches() {
    setDataAsOf({});
    baseWidgetResults.current = {};
    fetchedWidgetKeys.current = {};
    bindingStash.current = {};
    setWidgetErrors({});
    setTableViews({});
    setFocusWidgetId(null);
    setVisualMessage('');
  }

  // Dashboard visuals refresh on their own when their fields change, one widget at a time.
  const widgetQueryKeys = activeDashboardWidgets.map(w => `${w.id}=${canonicalStringify(previewQueryFor(w))}`).join('|');
  useEffect(() => {
    if (studioView !== 'editor' || kind !== 'dashboard' || !dataset || busy) return;
    // Failed widgets keep their key too, so they wait for an explicit retry instead of looping.
    const stale = activeDashboardWidgets.filter(w => isRunnable(w) && fetchedWidgetKeys.current[w.id] !== canonicalStringify(previewQueryFor(w)));
    if (!stale.length) return;
    const controller = new AbortController();
    const delay = Object.keys(baseWidgetResults.current).length ? 400 : 0;
    const choiceAtStart = filterChoice.current;
    const timer = setTimeout(() => {
      setRefreshingWidgets(stale.map(w => w.id));
      void Promise.all(stale.map(async w => {
        const effective = previewQueryFor(w);
        const key = canonicalStringify(effective);
        try {
          return { id: w.id, key, result: await previewQuery(effective, controller.signal) };
        } catch (reason) {
          return { id: w.id, key, error: reason };
        }
      })).then(entries => {
        if (controller.signal.aborted) return;
        const next = { ...baseWidgetResults.current };
        const failures: Record<string, unknown> = {};
        for (const entry of entries) {
          fetchedWidgetKeys.current[entry.id] = entry.key;
          if (entry.result) next[entry.id] = entry.result;
          else {
            delete next[entry.id];
            failures[entry.id] = entry.error;
          }
        }
        baseWidgetResults.current = next;
        setWidgetErrors(current => {
          const merged = { ...current };
          for (const entry of entries) delete merged[entry.id];
          return { ...merged, ...failures };
        });
        setRefreshingWidgets([]);
        // A cross-filter the viewer chose while this refresh was running stays, and is applied to the new results.
        const chosen = previewFilterRef.current;
        if (chosen && filterChoice.current !== choiceAtStart) {
          setWidgetResults(next);
          applyPreviewFilter(chosen);
          return;
        }
        // Otherwise a changed visual invalidates any cross-filter or date preview built on the old results.
        setPreviewFilter(null);
        setDateSlicerPreset('all');
        setSlicerStartDate('');
        setSlicerEndDate('');
        setWidgetResults(next);
      });
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
      setRefreshingWidgets([]);
    };
    // widgetQueryKeys captures every widget query; the widget list itself is read through it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studioView, kind, dataset, busy, widgetQueryKeys, widgetRefreshTick, client]);

  function edit(action: () => void) {
    generation.current += 1;
    operation.current?.abort();
    operation.current = null;
    crossFilterController.current?.abort();
    crossFilterController.current = null;
    setBusy(null);
    // The report preview (reportResult) stays on screen, marked as updating, until the
    // automatic refresh lands; the dashboard preview is cleared as before.
    setResult(null);
    setError(null);
    setNotice('');
    action();
  }

  function selectDataset(id: string) {
    edit(() => {
      setDatasetId(id);
      const selected = datasets.find(item => item.id === id);
      const selectedDimensions = selected?.fields.filter(field => field.role === 'dimension').slice(0, 1).map(field => field.id) ?? [];
      const metric = selected?.fields.find(field => field.role === 'measure' && field.allowedAggregations.length > 0);
      const selectedMeasures = metric ? [{ field: metric.id, aggregation: metric.allowedAggregations[0]!, alias: 'drp_m_0' }] : [];
      setDimensions(selectedDimensions);
      setMeasures(selectedMeasures);
      setGroupField('');
      setFormats([]);
      setFilterDrafts([]);
      setQueryOptions(defaultQueryOptions);
    });
  }

  function setFormat(columnId: string, format: string) {
    edit(() => setFormats(current => {
      const next = current.filter(item => item.columnId !== columnId);
      if (format === 'default') return next;
      next.push(format === 'currency'
        ? { columnId, format, currencyCode: 'USD' }
        : { columnId, format: format as ReportColumnFormat['format'] });
      return next;
    }));
  }

  function updateFormat(columnId: string, patch: Partial<ReportColumnFormat>) {
    edit(() => setFormats(current => current.map(item => item.columnId === columnId ? { ...item, ...patch } : item)));
  }

  function forgetColumn(columnId: string) {
    setFormats(current => current.filter(item => item.columnId !== columnId));
    setQueryOptions(current => ({ ...current, sort: current.sort.filter(item => item.field !== columnId) }));
  }

  function toggleField(field: DatasetField) {
    edit(() => {
      if (field.role === 'dimension') {
        if (dimensions.includes(field.id)) {
          setDimensions(dimensions.filter(id => id !== field.id));
          if (groupField === field.id) setGroupField('');
          forgetColumn(field.id);
        } else {
          setDimensions([...dimensions, field.id]);
        }
        return;
      }
      const existing = measures.find(item => item.field === field.id);
      if (existing) {
        setMeasures(measures.filter(item => item !== existing));
        forgetColumn(measureColumnId(existing));
      } else if (field.allowedAggregations.length) {
        setMeasures([...measures, { field: field.id, aggregation: field.allowedAggregations[0]!, alias: nextMeasureAlias(measures) }]);
      }
    });
  }

  function addFieldById(fieldId: string, insertIndex?: number) {
    const field = dataset?.fields.find(item => item.id === fieldId);
    if (!field) return;
    edit(() => {
      if (field.role === 'dimension') {
        const existingIndex = dimensions.indexOf(field.id);
        if (existingIndex >= 0) {
          if (insertIndex === undefined) return;
          const next = [...dimensions];
          const [moved] = next.splice(existingIndex, 1);
          const bounded = Math.max(0, Math.min(next.length, insertIndex > existingIndex ? insertIndex - 1 : insertIndex));
          next.splice(bounded, 0, moved!);
          setDimensions(next);
          return;
        }
        const next = [...dimensions];
        const target = insertIndex === undefined ? next.length : Math.max(0, Math.min(next.length, insertIndex));
        next.splice(target, 0, field.id);
        setDimensions(next);
        return;
      }
      const existingIndex = measures.findIndex(item => item.field === field.id);
      if (existingIndex >= 0) {
        if (insertIndex === undefined) return;
        const next = [...measures];
        const [moved] = next.splice(existingIndex, 1);
        const bounded = Math.max(0, Math.min(next.length, insertIndex > existingIndex ? insertIndex - 1 : insertIndex));
        next.splice(bounded, 0, moved!);
        setMeasures(next);
        return;
      }
      if (!field.allowedAggregations.length) return;
      const addedMeasure: SelectedMeasure = { field: field.id, aggregation: field.allowedAggregations[0]!, alias: nextMeasureAlias(measures) };
      const next = [...measures];
      const target = insertIndex === undefined ? next.length : Math.max(0, Math.min(next.length, insertIndex));
      next.splice(target, 0, addedMeasure);
      setMeasures(next);
    });
  }

  function clearReportColumns() {
    edit(() => {
      setDimensions([]);
      setMeasures([]);
      setGroupField('');
      setFormats([]);
      setQueryOptions(current => ({ ...current, sort: [] }));
      setReportResult(null);
      setResultKey('');
    });
  }

  function applyStarterColumns() {
    if (!dataset) return;
    const starter = starterSelection(dataset);
    edit(() => {
      setDimensions(starter.dimensions);
      setMeasures(starter.measures);
      if (!name.trim()) setName(dataset.name);
    });
  }

  function moveColumn(column: ReportColumn, toIndex: number) {
    edit(() => {
      if (column.role === 'dimension') {
        const next = [...dimensions];
        const from = next.indexOf(column.id);
        if (from < 0 || toIndex < 0 || toIndex >= next.length) return;
        next.splice(toIndex, 0, next.splice(from, 1)[0]!);
        setDimensions(next);
      } else {
        const next = [...measures];
        if (toIndex < 0 || toIndex >= next.length) return;
        next.splice(toIndex, 0, next.splice(column.index, 1)[0]!);
        setMeasures(next);
      }
    });
  }

  function removeColumn(column: ReportColumn) {
    const field = dataset?.fields.find(item => item.id === column.fieldId);
    if (field) toggleField(field);
  }

  function setAggregation(index: number, aggregation: Aggregation) {
    edit(() => setMeasures(measures.map((item, position) => position === index ? { ...item, aggregation } : item)));
  }

  function cycleSort(column: ReportColumn) {
    edit(() => setQueryOptions(current => {
      const entry = current.sort.find(item => item.field === column.id);
      const sort = !entry
        ? [...current.sort, { field: column.id, direction: 'asc' as const }]
        : entry.direction === 'asc'
          ? current.sort.map(item => item.field === column.id ? { ...item, direction: 'desc' as const } : item)
          : current.sort.filter(item => item.field !== column.id);
      return { ...current, sort };
    }));
  }

  function updatePage(patch: Partial<ReportPageV2>) {
    edit(() => setPage(current => normalizePage({ ...current, ...patch })));
  }

  function addFilter() {
    const field = dataset?.fields.find(item => item.filterable);
    if (!field) return;
    setInspectorTab('filters');
    edit(() => setFilterDrafts(current => [...current, { id: newDraftId(), field: field.id, op: 'eq', value: '' }]));
  }

  const runReportPreview = useCallback(async (request: QueryRequest, key: string) => {
    previewController.current?.abort();
    const controller = new AbortController();
    previewController.current = controller;
    const current = ++previewGeneration.current;
    setPreviewing(true);
    try {
      const response = await previewQuery(request, controller.signal);
      if (current === previewGeneration.current && !controller.signal.aborted) {
        setResult(response);
        setReportResult(response);
        setResultKey(key);
        setResultQuery(request);
        setPreviewError(null);
        setPreviewedAt(new Date());
      }
    } catch (reason) {
      if (current === previewGeneration.current && !controller.signal.aborted) {
        setPreviewError(reason);
        setResultKey(key);
      }
    } finally {
      if (current === previewGeneration.current) {
        previewController.current = null;
        setPreviewing(false);
      }
    }
  }, [client]);

  function addWidget(type: VisualType) {
    if (activeDashboardWidgets.length >= MAX_WIDGETS) {
      setVisualMessage(t('msg.maxVisuals', { max: MAX_WIDGETS }));
      return;
    }
    edit(() => {
      const widgets = activeDashboardWidgets;
      const visual = getVisual(type);
      const count = widgets.filter(w => w.type === type).length + 1;
      const id = `${type}-${count}-${Date.now().toString(36).slice(-4)}`;
      const newWidget: DashboardWidget = {
        id,
        type,
        ...(() => { const spec = defaultSpecForVisual(type, dataset, query); return { query: spec.query, encoding: spec.encoding }; })(),
        layout: firstFreeSlot(widgets, visual.defaultSize.w, visual.defaultSize.h),
        options: { colorTheme: 'emerald', showLegend: true, showDataLabels: type !== 'line' },
      };
      setDashboardWidgets(insertWidget(widgets, newWidget));
      setSelectedWidgetId(id);
      setDashboardTab('build');
      setVisualMessage(t('msg.visualAdded', { visual: visualText.label(type) }));
    });
  }

  function updateWidget(id: string, change: (widget: DashboardWidget) => DashboardWidget) {
    edit(() => setDashboardWidgets(activeDashboardWidgets.map(w => w.id === id ? change(w) : w)));
  }

  function updateWidgetLayout(id: string, patch: Partial<WidgetLayout>) {
    const widget = activeDashboardWidgets.find(w => w.id === id);
    if (!widget) return;
    let next = activeDashboardWidgets;
    if (patch.w !== undefined || patch.h !== undefined) {
      // A wider visual moves left when it would not fit at its column.
      const width = Math.max(2, Math.min(12, patch.w ?? widget.layout.w));
      if (widget.layout.x + width > 12) next = moveWidgetTo(next, id, 12 - width, widget.layout.y);
      next = resizeWidgetTo(next, id, width, patch.h ?? widget.layout.h);
    }
    if (patch.x !== undefined || patch.y !== undefined) {
      const current = next.find(w => w.id === id)!.layout;
      next = moveWidgetTo(next, id, patch.x ?? current.x, patch.y ?? current.y);
    }
    commitDashboardLayout(next);
  }

  function totalWidgets(): number {
    return pages.reduce((sum, page) => sum + (page.id === activePage.id ? activeDashboardWidgets.length : page.widgets.length), 0);
  }

  function switchPage(id: string) {
    if (id === activePage.id) return;
    // The current page keeps its starter visuals once the author leaves it.
    if (!dashboardWidgets.length) setDashboardWidgets(activeDashboardWidgets);
    generation.current += 1;
    setPreviewFilter(null);
    setWidgetResults(baseWidgetResults.current);
    setActivePageId(id);
    setSelectedWidgetId(null);
    setFocusWidgetId(null);
  }

  function newPageWidget(): DashboardWidget {
    const spec = defaultSpecForVisual('kpi', dataset, query);
    return { id: `kpi-${Date.now().toString(36)}`, type: 'kpi', query: spec.query, encoding: spec.encoding, layout: { x: 0, y: 0, w: 4, h: 2 }, options: { colorTheme: 'emerald' } };
  }

  function addPage() {
    if (pages.length >= MAX_PAGES || totalWidgets() >= MAX_DASHBOARD_WIDGETS) {
      setVisualMessage(t('msg.maxPages', { pages: MAX_PAGES, visuals: MAX_DASHBOARD_WIDGETS }));
      return;
    }
    const id = `page-${Date.now().toString(36)}`;
    edit(() => {
      setPages(current => [...current.map(page => page.id === activePage.id && !page.widgets.length ? { ...page, widgets: activeDashboardWidgets } : page), { id, name: `Page ${current.length + 1}`, widgets: [newPageWidget()] }]);
      setActivePageId(id);
      setSelectedWidgetId(null);
      setPreviewFilter(null);
      setVisualMessage(t('msg.pageAdded'));
    });
  }

  function duplicatePage(id: string) {
    const source = pages.find(page => page.id === id);
    if (!source) return;
    const widgets = (source.id === activePage.id ? activeDashboardWidgets : source.widgets);
    if (pages.length >= MAX_PAGES || totalWidgets() + widgets.length > MAX_DASHBOARD_WIDGETS) {
      setVisualMessage(t('msg.maxPages', { pages: MAX_PAGES, visuals: MAX_DASHBOARD_WIDGETS }));
      return;
    }
    const suffix = Date.now().toString(36).slice(-5);
    const copy: EditorPage = { ...source, id: `page-${suffix}`, name: `${source.name} (copy)`.slice(0, 100), widgets: widgets.map(widget => ({ ...widget, id: `${widget.id}-${suffix}`.slice(0, 64) })) };
    edit(() => {
      setPages(current => {
        const at = current.findIndex(page => page.id === id);
        return [...current.slice(0, at + 1), copy, ...current.slice(at + 1)];
      });
      setActivePageId(copy.id);
      setSelectedWidgetId(null);
    });
  }

  function movePage(id: string, delta: number) {
    edit(() => setPages(current => {
      const from = current.findIndex(page => page.id === id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= current.length) return current;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return next;
    }));
  }

  function deletePage(id: string) {
    if (pages.length <= 1) return;
    const at = pages.findIndex(page => page.id === id);
    const neighbor = pages[at + 1] ?? pages[at - 1]!;
    edit(() => {
      setPages(current => current.filter(page => page.id !== id));
      setActivePageId(neighbor.id);
      setSelectedWidgetId(null);
      setVisualMessage(t('msg.pageDeleted'));
    });
  }

  function renamePage(id: string, value: string) {
    setRenamingPageId(null);
    const name = value.trim().slice(0, 100);
    const page = pages.find(item => item.id === id);
    if (!name || !page || page.name === name) return;
    edit(() => setPages(current => current.map(item => item.id === id ? { ...item, name } : item)));
  }

  function commitTitle(id: string, value: string) {
    setEditingTitleId(null);
    const widget = activeDashboardWidgets.find(w => w.id === id);
    if (!widget) return;
    const trimmed = value.trim();
    // Typing the derived title back, or clearing it, returns to the automatic title.
    const nextTitle = trimmed && trimmed !== visualTitle({ ...widget, title: undefined }, dataset, undefined, t.locale) ? trimmed : undefined;
    if (nextTitle === widget.title) return;
    updateWidget(id, w => {
      const { title: _previous, ...rest } = w;
      return nextTitle ? { ...rest, title: nextTitle } : rest;
    });
  }

  function commitDashboardLayout(next: DashboardWidget[]) {
    edit(() => setDashboardWidgets(next));
  }

  function duplicateWidget(id: string) {
    const widget = activeDashboardWidgets.find(w => w.id === id);
    if (!widget) return;
    if (activeDashboardWidgets.length >= MAX_WIDGETS) {
      setVisualMessage(`A dashboard can hold up to ${MAX_WIDGETS} visuals. Remove one before adding another.`);
      return;
    }
    const copyId = `${widget.type}-copy-${Date.now().toString(36).slice(-5)}`;
    const copy: DashboardWidget = { ...widget, id: copyId, layout: { ...widget.layout, y: widget.layout.y + widget.layout.h } };
    edit(() => {
      setDashboardWidgets(insertWidget(activeDashboardWidgets, copy));
      setSelectedWidgetId(copyId);
      setVisualMessage(t('msg.duplicated', { title: visualTitle(widget, dataset, undefined, t.locale) }));
    });
  }

  function bindWidgetField(widget: DashboardWidget, field: DatasetField, role?: WellRole): string | undefined {
    const outcome = bindField(widget, field, role);
    if ('error' in outcome) return outcome.error;
    if (canonicalStringify([outcome.spec.query, outcome.spec.encoding]) !== canonicalStringify([widget.query, widget.encoding])) {
      updateWidget(widget.id, w => ({ ...w, query: outcome.spec.query, encoding: outcome.spec.encoding }));
    }
    if (!outcome.replaced) return undefined;
    const replacedLabel = dataset?.fields.find(item => item.id === outcome.replaced)?.label ?? outcome.replaced;
    return t('msg.fieldReplaced', { field: field.label, replaced: replacedLabel, visual: visualText.label(widget.type), slot: t(field.role === 'dimension' ? 'msg.slotCategory' : 'msg.slotValue') });
  }

  function unbindWidgetField(widget: DashboardWidget, item: WellItem) {
    updateWidget(widget.id, w => {
      const next = unbindField(w, item.role, item.index);
      return { ...w, query: next.query, encoding: next.encoding };
    });
  }

  function toggleWidgetField(field: DatasetField) {
    const widget = activeDashboardWidgets.find(w => w.id === selectedWidgetId) ?? activeDashboardWidgets[0];
    if (!widget) return;
    const bound = Object.values(wellsFor(widget)).flat().find(item => item && item.fieldId === field.id && item.kind === field.role);
    if (bound) {
      unbindWidgetField(widget, bound);
      setVisualMessage(t('msg.fieldRemoved', { field: field.label, title: visualTitle(widget, dataset, undefined, t.locale) }));
      return;
    }
    setVisualMessage(bindWidgetField(widget, field) ?? t('msg.fieldAdded', { field: field.label, visual: visualText.label(widget.type) }));
  }

  function removeWidget(id: string) {
    if (activeDashboardWidgets.length <= 1) return;
    const removed = activeDashboardWidgets.find(w => w.id === id);
    edit(() => {
      const next = removeFromLayout(activeDashboardWidgets, id);
      setDashboardWidgets(next);
      if (selectedWidgetId === id || !selectedWidgetId) setSelectedWidgetId(next[0]?.id ?? null);
      if (removed) setVisualMessage(t('msg.visualRemoved', { title: visualTitle(removed, dataset, undefined, t.locale) }));
    });
  }

  function updateWidgetOptions(id: string, patch: Partial<WidgetOptions>) {
    edit(() => {
      setDashboardWidgets(activeDashboardWidgets.map(w => {
        if (w.id !== id) return w;
        return {
          ...w,
          options: {
            ...w.options,
            ...patch,
          },
        };
      }));
    });
  }

  function applyDatePreset(preset: DateSlicerPreset, fieldId = slicerField || primaryDateField?.id) {
    if (!fieldId) return;
    setDateSlicerPreset(preset);
    let start = '';
    let end = '';
    const now = new Date();
    const formatYMD = (d: Date) => d.toISOString().slice(0, 10);
    end = formatYMD(now);

    if (preset === '7d') {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      start = formatYMD(d);
    } else if (preset === '30d') {
      const d = new Date();
      d.setDate(d.getDate() - 30);
      start = formatYMD(d);
    } else if (preset === 'month') {
      const d = new Date(now.getFullYear(), now.getMonth(), 1);
      start = formatYMD(d);
    } else if (preset === 'year') {
      const d = new Date(now.getFullYear(), 0, 1);
      start = formatYMD(d);
    } else if (preset === 'all') {
      start = '';
      end = '';
    }

    setSlicerStartDate(start);
    setSlicerEndDate(end);
    triggerDateFilter(fieldId, start, end, preset);
  }

  function triggerDateFilter(fieldId: string, start: string, end: string, preset: DateSlicerPreset) {
    const dateFilters: QueryFilter[] = [];
    if (preset !== 'all') {
      if (start) dateFilters.push({ field: fieldId, op: 'gte', value: start });
      if (end) dateFilters.push({ field: fieldId, op: 'lte', value: end });
    }

    crossFilterController.current?.abort();
    const controller = new AbortController();
    crossFilterController.current = controller;
    const currentGen = ++generation.current;
    setRefreshingWidgets(activeDashboardWidgets.map(w => w.id));
    Promise.all(activeDashboardWidgets.map(async w => {
      const base = previewQueryFor(w);
      const filteredQuery = {
        ...base,
        filters: [
          ...base.filters.filter(f => f.field !== fieldId),
          ...dateFilters,
        ],
      };
      try {
        const r = await previewQuery(filteredQuery, controller.signal);
        return [w.id, r] as const;
      } catch {
        return [w.id, baseWidgetResults.current[w.id] ?? widgetResults[w.id]] as const;
      }
    })).then(entries => {
      if (currentGen === generation.current && !controller.signal.aborted) {
        setWidgetResults(Object.fromEntries(entries));
      }
    }).finally(() => {
      if (crossFilterController.current === controller) crossFilterController.current = null;
      if (currentGen === generation.current && !controller.signal.aborted) setRefreshingWidgets([]);
    });
  }

  function updateWidgetType(id: string, type: VisualType) {
    const widget = activeDashboardWidgets.find(w => w.id === id);
    if (!widget || widget.type === type) return;
    const adapted = adaptToVisual(type, widget, bindingStash.current[id] ?? EMPTY_STASH);
    // Back on a chart, categories rank largest first again and dates read by month, as on a new visual.
    adapted.spec = withReadableDefaults(adapted.spec, dataset);
    bindingStash.current[id] = adapted.stash;
    const previous = getVisual(widget.type);
    const next = getVisual(type);
    const keptWidth = widget.layout.w !== previous.defaultSize.w;
    const width = keptWidth ? widget.layout.w : next.defaultSize.w;
    const height = widget.layout.h === previous.defaultSize.h ? next.defaultSize.h : widget.layout.h;
    edit(() => {
      let widgets = activeDashboardWidgets.map(w => w.id === id ? { ...w, type, query: adapted.spec.query, encoding: adapted.spec.encoding } : w);
      if (widget.layout.x + width > 12) widgets = moveWidgetTo(widgets, id, 12 - width, widget.layout.y);
      setDashboardWidgets(resizeWidgetTo(widgets, id, width, height));
    });
    const stashed = adapted.stash.dimensions.length + adapted.stash.measures.length;
    setVisualMessage(stashed
      ? t('msg.typeChangedStashed', { count: stashed, visual: visualText.label(type) })
      : t('msg.typeChanged', { visual: visualText.label(type) }));
  }

  function retryWidget(id: string) {
    delete fetchedWidgetKeys.current[id];
    setWidgetErrors(current => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    setWidgetRefreshTick(tick => tick + 1);
  }

  function handlePreviewSelectDimension(field: string, value: any, grain?: TimeGrain) {
    if (previewFilter && previewFilter.field === field && !previewFilter.values && previewFilter.value === value && previewFilter.grain === grain) applyPreviewFilter(null);
    else applyPreviewFilter(grain ? { field, value, grain } : { field, value });
  }

  /** A click on a chart drills down when drill mode is on, otherwise it cross-filters. */
  function handleVisualSelect(widget: DashboardWidget, field: string, value: Scalar, grain?: TimeGrain) {
    const levels = drillLevelsOf(widget);
    const path = drillPaths[widget.id] ?? [];
    if (drillModes[widget.id] && path.length < levels.length - 1) {
      setDrillPaths(current => ({ ...current, [widget.id]: [...path, value] }));
      if (path.length + 1 >= levels.length - 1) setDrillModes(current => ({ ...current, [widget.id]: false }));
      return;
    }
    handlePreviewSelectDimension(field, value, grain);
  }

  function drillUp(widgetId: string) {
    setDrillPaths(current => {
      const path = current[widgetId] ?? [];
      const next = { ...current };
      if (path.length > 1) next[widgetId] = path.slice(0, -1);
      else delete next[widgetId];
      return next;
    });
  }

  function handlePreviewSlicer(field: string, values: Scalar[]) {
    applyPreviewFilter(values.length ? { field, value: values[0]!, values } : null);
  }

  function applyPreviewFilter(nextFilter: ActiveFilter | null) {
    filterChoice.current += 1;
    crossFilterController.current?.abort();
    crossFilterController.current = null;
    if (!nextFilter) {
      // Invalidate any filtered queries still in flight so they cannot overwrite the reset.
      generation.current += 1;
      setRefreshingWidgets([]);
      setPreviewFilter(null);
      setWidgetResults(baseWidgetResults.current);
    } else {
      const { field } = nextFilter;
      setPreviewFilter(nextFilter);
      const controller = new AbortController();
      crossFilterController.current = controller;
      const currentGen = ++generation.current;
      const compatible = activeDashboardWidgets.filter(w => {
        const ds = datasets.find(d => d.id === w.query.datasetId);
        const isSource = w.type === 'slicer' && w.query.dimensions.includes(field);
        return !isSource && (w.query.dimensions.includes(field) ||
          Boolean(ds?.fields.some(f => f.id === field && f.filterable)));
      });
      const compatibleIds = new Set(compatible.map(w => w.id));
      if (compatibleIds.size > 0) setRefreshingWidgets([...compatibleIds]);
      Promise.all(activeDashboardWidgets.map(async w => {
        if (!compatibleIds.has(w.id)) return [w.id, baseWidgetResults.current[w.id] ?? widgetResults[w.id]] as const;
        try {
          const base = previewQueryFor(w);
          const q = { ...base, filters: [...base.filters, ...filtersFromActive(nextFilter)] };
          const r = await previewQuery(q, controller.signal);
          return [w.id, r] as const;
        } catch {
          return [w.id, baseWidgetResults.current[w.id] ?? widgetResults[w.id]] as const;
        }
      })).then(entries => {
        if (currentGen === generation.current && !controller.signal.aborted) {
          setWidgetResults(Object.fromEntries(entries));
        }
      }).finally(() => {
        if (crossFilterController.current === controller) crossFilterController.current = null;
        if (currentGen === generation.current && !controller.signal.aborted) setRefreshingWidgets([]);
      });
    }
  }

  async function run(action: 'preview' | 'save' | 'publish') {
    if (action === 'preview' && kind === 'report') {
      await runReportPreview(latestQuery.current, queryKey);
      return;
    }
    if (operation.current && !operation.current.signal.aborted) return;
    const controller = new AbortController();
    operation.current = controller;
    const current = generation.current;
    setBusy(action);
    setError(null);
    setNotice('');
    try {
      if (action === 'preview') {
        if (kind === 'dashboard') {
          const widgets = activeDashboardWidgets.filter(w => isRunnable(w));
          const results: Record<string, QueryResult> = {};
          const errors: Record<string, unknown> = {};
          await Promise.all(widgets.map(async w => {
            try {
              results[w.id] = await previewQuery(previewQueryFor(w), controller.signal);
            } catch (reason) {
              errors[w.id] = reason;
            }
          }));
          if (current === generation.current && !controller.signal.aborted) {
            baseWidgetResults.current = results;
            fetchedWidgetKeys.current = Object.fromEntries(widgets.map(w => [w.id, canonicalStringify(previewQueryFor(w))]));
            setWidgetErrors(errors);
            setWidgetResults(results);
            setPreviewFilter(null);
            setResult(results[widgets[0]?.id ?? ''] ?? null);
          }
        } else {
          const response = await previewQuery(query, controller.signal);
          if (current === generation.current && !controller.signal.aborted) setResult(response);
        }
      } else {
        const response = action === 'publish' && saved
          ? await client.publishArtifact(saved.id, saved.revision, controller.signal)
          : saved
            ? await client.saveArtifact(saved.id, saved.revision, definition, controller.signal)
            : await client.createArtifact(definition, controller.signal);
        if (current === generation.current && !controller.signal.aborted) {
          if (!saved && kind === 'report') resetHistory(design);
          setSaved(response);
          setLibraryKey(key => key + 1);
          setNotice(action === 'publish' ? t('published') : t('draftSaved'));
          if (!saved) onSaved?.(response.id);
        }
      }
    } catch (reason) {
      if (current === generation.current && !controller.signal.aborted) setError(reason);
    } finally {
      if (operation.current === controller) operation.current = null;
      if (current === generation.current && !controller.signal.aborted) setBusy(null);
    }
  }

  function resetEditor(targetKind: 'report' | 'dashboard' = 'report', blankReport = false) {
    const first = datasets[0];
    const starter = starterSelection(first);
    const nextDatasetId = first?.id ?? '';
    const nextDimensions = targetKind === 'report' && blankReport ? [] : starter.dimensions;
    const nextMeasures = targetKind === 'report' && blankReport ? [] : starter.measures;
    const nextName = blankReport ? '' : (first?.name ?? '');
    resetHistory({
      name: nextName,
      datasetId: nextDatasetId,
      dimensions: nextDimensions,
      measures: nextMeasures,
      page: defaultPage,
      groupField: '',
      showSubtotals: true,
      showGrandTotal: true,
      formats: [],
      filterDrafts: [],
      sort: defaultQueryOptions.sort,
      limit: defaultQueryOptions.limit,
    });
    markDashboardBaseline();
    setPublishOpen(false);
    setFullScreen(false);
    setStudioView('editor');
    setReportResult(null);
    setResultKey('');
    setPreviewError(null);
    edit(() => {
      setSaved(null);
      setFilterDrafts([]);
      setDatasetId(nextDatasetId);
      setDimensions(nextDimensions);
      setMeasures(nextMeasures);
      setName(nextName);
      setKind(targetKind);
      setPage(defaultPage);
      setGroupField('');
      setShowSubtotals(true);
      setShowGrandTotal(true);
      setFormats([]);
      setQueryOptions(defaultQueryOptions);
      if (targetKind === 'dashboard') {
        const initialQuery: QueryRequest = {
          schemaVersion: 1,
          datasetId: nextDatasetId,
          dimensions: starter.dimensions,
          measures: starter.measures,
          filters: [],
          sort: [],
          limit: defaultQueryOptions.limit,
        };
        const widgets = first ? starterWidgets(initialQuery, first) : [];
        setPages([{ id: 'page-1', name: 'Page 1', widgets }]);
        setActivePageId('page-1');
        setSelectedWidgetId(widgets[0]?.id ?? null);
      } else {
        setPages(INITIAL_PAGES);
        setActivePageId(INITIAL_PAGES[0]!.id);
        setSelectedWidgetId(null);
      }
      setReportFilters([]);
      setWidgetResults({});
      resetDashboardCaches();
    });
  }

  async function openArtifact(id: string, artifactKind: string, published: boolean) {
    if (published) {
      setViewId(id);
      return;
    }
    if (operation.current && !operation.current.signal.aborted) return;
    const controller = new AbortController();
    operation.current = controller;
    const current = ++generation.current;
    setBusy('open');
    setError(null);
    setNotice('');

    try {
      const artifact = await client.getArtifact(id, controller.signal);
      if (controller.signal.aborted || current !== generation.current) return;

      if (artifact.definition.kind === 'dashboard') {
        // Older drafts may have positions that overlap or do not match their order. They are
        // repaired on load, and later edits are compared with the repaired layout.
        const loadedPages: EditorPage[] = artifact.definition.schemaVersion === 2
          ? artifact.definition.pages.map(page => ({ id: page.id, name: page.name, widgets: normalizeWidgets(dashboardWidgetsOf({ schemaVersion: 2, kind: 'dashboard', name: '', pages: [page] })), ...(page.filters?.length ? { filters: page.filters } : {}) }))
          : [{ id: 'page-1', name: 'Page 1', widgets: normalizeWidgets(dashboardWidgetsOf(artifact.definition)) }];
        const loadedFilters = artifact.definition.schemaVersion === 2 ? artifact.definition.filters ?? [] : [];
        const firstPage = loadedPages[0]!;
        const widgets = firstPage.widgets;
        markDashboardBaseline();
        setSaved({
          ...artifact,
          definition: {
            schemaVersion: 2, kind: 'dashboard', name: artifact.definition.name,
            pages: loadedPages.map(page => ({ id: page.id, name: page.name, widgets: page.widgets.map(toWidgetV2), ...(page.filters?.length ? { filters: page.filters } : {}) })),
            ...(loadedFilters.length ? { filters: loadedFilters } : {}),
          },
        });
        setName(artifact.definition.name);
        setKind('dashboard');
        // Sync the Studio dataset selector with the loaded dashboard's primary dataset so the Data pane matches.
        const dashboardDatasetId = loadedPages.flatMap(page => page.widgets).find(w => w.query.datasetId)?.query.datasetId;
        if (dashboardDatasetId && datasets.some(item => item.id === dashboardDatasetId)) setDatasetId(dashboardDatasetId);
        setPages(loadedPages);
        setActivePageId(firstPage.id);
        setReportFilters(loadedFilters);
        setSelectedWidgetId(widgets[0]?.id ?? null);
        resetDashboardCaches();
        const loadScope = [...loadedFilters, ...(firstPage.filters ?? [])];
        const loadQuery = (w: DashboardWidget) => withScopeFilters(w.query, loadScope, datasets.find(item => item.id === w.query.datasetId));
        const results: Record<string, QueryResult> = {};
        const keys: Record<string, string> = {};
        const errors: Record<string, unknown> = {};
        await Promise.all(widgets.filter(w => isRunnable(w)).map(async w => {
          try {
            results[w.id] = await previewQuery(loadQuery(w), controller.signal);
          } catch (reason) {
            errors[w.id] = reason;
          }
          keys[w.id] = canonicalStringify(loadQuery(w));
        }));
        if (!controller.signal.aborted && current === generation.current) {
          baseWidgetResults.current = results;
          fetchedWidgetKeys.current = keys;
          setWidgetErrors(errors);
          setWidgetResults(results);
          setResult(results[widgets[0]?.id ?? ''] ?? null);
          setNotice(t('dashboardLoaded'));
        }
        return;
      }

      if (artifact.definition.kind !== 'report') throw new Error(t('open.unknownKind'));
      const storedQuery = queryOf(artifact.definition);
      if (!storedQuery) throw new Error(t('open.noTable'));
      const selectedDataset = datasets.find(item => item.id === storedQuery.datasetId);
      if (!selectedDataset) throw new Error(t('open.datasetGone'));
      const validFields = new Set(selectedDataset.fields.map(field => field.id));
      const invalidFields = [...storedQuery.dimensions, ...storedQuery.measures.map(measure => measure.field)].filter(field => !validFields.has(field));
      if (invalidFields.length) throw new Error(t('open.fieldsGone', { fields: [...new Set(invalidFields)].join(', ') }));
      markBaseline();
      setSaved(artifact);
      setDatasetId(selectedDataset.id);
      setDimensions(dimensionsOf(artifact.definition));
      setMeasures(measuresOf(artifact.definition));
      setName(artifact.definition.name);
      setKind('report');
      setGroupField(isReportV2(artifact.definition) ? artifact.definition.grouping?.field ?? '' : '');
      setShowSubtotals(isReportV2(artifact.definition) ? artifact.definition.grouping?.showSubtotals ?? true : true);
      setShowGrandTotal(isReportV2(artifact.definition) ? artifact.definition.grouping?.showGrandTotal ?? true : true);
      setFormats(isReportV2(artifact.definition) ? artifact.definition.formats : []);
      setFilterDrafts(storedQuery.filters.map(filterToDraft));
      setQueryOptions({ sort: storedQuery.sort, limit: storedQuery.limit });
      setInspectorTab('columns');
      setPage(isReportV2(artifact.definition) ? artifact.definition.page : {
        ...defaultPage,
        orientation: artifact.definition.page.orientation,
      });
      setResult(null);
      setReportResult(null);
      setResultKey('');
      setPreviewError(null);
      setNotice(t('draftLoaded'));
      setError(null);
    } catch (reason) {
      if (!controller.signal.aborted && current === generation.current) setError(reason);
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted && current === generation.current) setBusy(null);
    }
  }

  const hasColumns = dimensions.length + measures.length > 0;
  const stale = !!reportResult && resultKey !== queryKey;
  const canSave = !busy && canPreview && !!name.trim() && dirty;
  const unsavedEdits = studioView === 'editor' && dirty && (history.canUndo || dashboardHistory.canUndo || !!saved);

  // Refresh the report preview automatically, shortly after the design settles.
  useEffect(() => {
    if (studioView !== 'editor' || kind !== 'report' || loading || stateClient !== client || !dataset || !hasColumns || busy === 'open') return;
    if (queryKey === resultKey) return;
    const timer = setTimeout(() => { void runReportPreview(latestQuery.current, queryKey); }, resultKey ? 450 : 0);
    return () => clearTimeout(timer);
  }, [studioView, kind, loading, stateClient, client, dataset, hasColumns, busy, queryKey, resultKey, runReportPreview]);

  const activeHistory = kind === 'dashboard' ? dashboardHistory : history;
  const shortcuts = useRef({ undo: history.undo, redo: history.redo, save: () => {}, active: false });
  shortcuts.current = {
    undo: activeHistory.undo,
    redo: activeHistory.redo,
    save: () => { if (canSave) void run('save'); },
    active: !publishOpen && !viewId && !focusWidgetId,
  };
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (!shortcuts.current.active || !(event.ctrlKey || event.metaKey) || !target || !rootRef.current?.contains(target)) return;
      const key = event.key.toLowerCase();
      if (key === 's') { event.preventDefault(); shortcuts.current.save(); return; }
      const typing = target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'number', 'color'].includes((target as HTMLInputElement).type));
      if (typing) return;
      if (key === 'z' && !event.shiftKey) { event.preventDefault(); shortcuts.current.undo(); }
      else if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); shortcuts.current.redo(); }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!fullScreen) return;
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target instanceof Element ? event.target : null;
      if (event.key !== 'Escape' || event.defaultPrevented || focusWidgetId || publishOpen || pageSetupOpen || target?.closest('[aria-roledescription="chart"], [role="menu"], [role="dialog"]')) return;
      setFullScreen(false);
      fullScreenButtonRef.current?.focus();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullScreen, focusWidgetId, publishOpen, pageSetupOpen]);

  const followRequest = (next: StudioRequest) => {
    setPendingRequest(null);
    setViewId(null);
    if (next.action === 'hub') {
      setFullScreen(false);
      setStudioView('hub');
      setLibraryKey(key => key + 1);
    } else if (next.action === 'new') {
      resetEditor(next.kind ?? 'report', startMode === 'hub');
    } else {
      setStudioView('editor');
      void openArtifact(next.id, 'report', false);
    }
  };
  const requestOrFollow = (next: StudioRequest) => {
    if (unsavedEdits) setPendingRequest(next);
    else followRequest(next);
  };
  const followRequestRef = useRef(followRequest);
  followRequestRef.current = followRequest;
  const unsavedRef = useRef(unsavedEdits);
  unsavedRef.current = unsavedEdits;
  useEffect(() => {
    if (!request || request.nonce === handledRequest.current || loading || stateClient !== client) return;
    handledRequest.current = request.nonce;
    if (unsavedRef.current) setPendingRequest(request);
    else followRequestRef.current(request);
  }, [request, loading, stateClient, client]);

  useEffect(() => {
    if (!unsavedEdits) return;
    function onBeforeUnload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ''; }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsavedEdits]);

  // Stable identities so the memoised preview table and field list skip unrelated re-renders.
  const stableDropFieldAtColumn = useStableCallback(dropFieldAtColumn);
  const stableReorderReportColumn = useStableCallback(reorderReportColumn);
  const stableRemoveReportColumnById = useStableCallback(removeReportColumnById);
  const stableToggleField = useStableCallback(toggleField);

  if (stateClient !== client) return <div className="drp"><Loading label={tc('loadingWorkspace')} /></div>;
  if (viewId) return <ArtifactViewerPanel client={client} artifactId={viewId} onBack={() => setViewId(null)} showEmbed={showEmbed} showPublishToWeb={showPublishToWeb} />;

  if (startMode === 'hub' && studioView === 'hub') {
    const needle = hubSearch.trim().toLocaleLowerCase();
    const visibleHub = hubArtifacts.filter(item =>
      (hubKind === 'all' || item.definition.kind === hubKind)
      && (!needle || item.definition.name.toLocaleLowerCase().includes(needle)));
    return <section ref={rootRef} className="drp drp-dataset-manager drp-studio-hub">
      <div className="drp-section-heading">
        <div>
          <h1>{t('hub.title')}</h1>
          <p>{t('hub.intro')}</p>
        </div>
        <div className="drp-source-heading-actions">
          <button type="button" className="drp-button" disabled={hubLoading} onClick={() => setLibraryKey(value => value + 1)}>{t('hub.refresh')}</button>
          <button type="button" className="drp-button" onClick={() => resetEditor('dashboard', true)}>{t('hub.newDashboardPlus')}</button>
          <button type="button" className="drp-button drp-button-primary" onClick={() => resetEditor('report', true)}>{t('hub.newReportPlus')}</button>
        </div>
      </div>

      <div className="drp-studio-hub-cards">
        <button type="button" className="drp-studio-hub-card" onClick={() => resetEditor('report', true)}>
          <span className="drp-studio-hub-card-icon" aria-hidden="true">▤</span>
          <span className="drp-studio-hub-card-body">
            <strong>{t('hub.cardReportTitle')}</strong>
            <span>{t('hub.cardReportDesc')}</span>
          </span>
          <span className="drp-studio-hub-card-cta">{t('hub.cardReportCta')}</span>
        </button>
        <button type="button" className="drp-studio-hub-card" onClick={() => resetEditor('dashboard', true)}>
          <span className="drp-studio-hub-card-icon drp-studio-hub-card-icon-bi" aria-hidden="true">▥</span>
          <span className="drp-studio-hub-card-body">
            <strong>{t('hub.cardDashboardTitle')}</strong>
            <span>{t('hub.cardDashboardDesc')}</span>
          </span>
          <span className="drp-studio-hub-card-cta">{t('hub.cardDashboardCta')}</span>
        </button>
      </div>

      <div className="drp-ds-list drp-studio-hub-list">
        <div className="drp-ds-toolbar">
          <strong className="drp-studio-hub-list-title">{t('hub.recentTitle')}</strong>
          <input
            type="search"
            className="drp-input drp-ds-search"
            aria-label={t('hub.searchPlaceholder')}
            placeholder={t('hub.searchPlaceholder')}
            value={hubSearch}
            onChange={event => setHubSearch(event.target.value)}
          />
          <div className="drp-segmented drp-segmented-compact" role="group" aria-label={t('kindToggle')}>
            {(['all', 'report', 'dashboard'] as const).map(value => (
              <button
                key={value}
                type="button"
                className={hubKind === value ? 'active' : ''}
                aria-pressed={hubKind === value}
                onClick={() => setHubKind(value)}
              >
                {value === 'all' ? t('hub.filterAll') : value === 'report' ? t('kindReport') : t('kindDashboard')}
              </button>
            ))}
          </div>
        </div>
        {hubLoading ? <Loading label={t('hub.loading')} />
          : hubError !== null ? <ErrorNotice error={hubError} retry={() => setLibraryKey(value => value + 1)} />
            : visibleHub.length ? <div className="drp-ds-table-wrap"><table className="drp-ds-table drp-library-table">
              <thead><tr>
                <th scope="col">{t('hub.colName')}</th>
                <th scope="col">{t('hub.colType')}</th>
                <th scope="col">{t('hub.colStatus')}</th>
                <th scope="col"><span className="drp-sr-only">{t('hub.colActions')}</span></th>
              </tr></thead>
              <tbody>{visibleHub.map(item => {
                const isReport = item.definition.kind === 'report';
                const published = item.publishedVersion !== null;
                return <tr key={item.id}>
                  <td>
                    <button
                      type="button"
                      className="drp-ds-open"
                      onClick={() => { setStudioView('editor'); void openArtifact(item.id, item.definition.kind, false); }}
                    >
                      <strong>{item.definition.name}</strong>
                    </button>
                  </td>
                  <td><span className="drp-badge">{isReport ? t('kindReport') : t('kindDashboard')}</span></td>
                  <td>
                    <span className={`drp-badge${published ? ' drp-badge-success' : ''}`}>
                      {published ? t('hub.statusPublished', { version: String(item.publishedVersion) }) : t('hub.statusDraft')}
                    </span>
                    {published && item.status === 'draft' && <small>{t('hub.statusUnpublishedChanges')}</small>}
                  </td>
                  <td className="drp-library-actions"><div>
                    {published && <button type="button" className="drp-button drp-button-small" onClick={() => setViewId(item.id)}>{t('hub.viewItem')}</button>}
                    <button type="button" className="drp-button drp-button-small drp-button-primary" onClick={() => { setStudioView('editor'); void openArtifact(item.id, item.definition.kind, false); }}>
                      {published ? t('hub.editItem') : t('hub.continueDraft')}
                    </button>
                  </div></td>
                </tr>;
              })}</tbody>
            </table></div>
              : <div className="drp-empty drp-empty-compact">
                <h3>{hubArtifacts.length ? t('hub.noMatch') : t('hub.emptyTitle')}</h3>
                {!hubArtifacts.length && <p>{t('hub.emptyHint')}</p>}
              </div>}
      </div>
    </section>;
  }

  const selectedWidget = activeDashboardWidgets.find(w => w.id === selectedWidgetId) ?? activeDashboardWidgets[0];

  const reportColumns: ReportColumn[] = dataset ? [
    ...dimensions.map((id, index) => {
      const field = dataset.fields.find(item => item.id === id);
      return { id, label: field?.label ?? id, dataType: field?.dataType ?? 'string', role: 'dimension' as const, fieldId: id, sortable: !!field?.sortable, index };
    }),
    ...measures.map((measure, index) => {
      const field = dataset.fields.find(item => item.id === measure.field);
      const dataType = measure.aggregation === 'count' || measure.aggregation === 'countDistinct' ? 'integer' as const : measure.aggregation === 'min' || measure.aggregation === 'max' ? field?.dataType ?? 'decimal' : 'decimal' as const;
      return { id: measureColumnId(measure), label: `${field?.label ?? measure.field} (${AGGREGATION_LABELS[measure.aggregation]})`, dataType, role: 'measure' as const, fieldId: measure.field, sortable: !!field?.sortable, index };
    }),
  ] : [];
  const previewFailed = previewError !== null;
  const previewReady = !!reportResult && !stale && !previewing && !previewFailed;
  const designSteps: DesignStep[] = [
    { id: 'data', label: t('step.data'), done: !!dataset, hint: t('step.data.hint') },
    { id: 'columns', label: t('step.columns'), done: hasColumns, hint: t('step.columns.hint') },
    { id: 'preview', label: t('step.preview'), done: previewReady, hint: previewFailed ? t('step.preview.failed') : t('step.preview.hint') },
    { id: 'save', label: t('step.save'), done: !!saved && !dirty, hint: t('step.save.hint') },
    { id: 'publish', label: t('step.publish'), done: !!saved && !dirty && saved.status === 'published', hint: t('step.publish.hint') },
  ];
  const readiness: ReadinessItem[] = [
    { id: 'title', label: t('readiness.title'), detail: name.trim() ? t('readiness.title.detail', { name: name.trim() }) : t('readiness.title.missing'), state: name.trim() ? 'ok' : 'blocked' },
    { id: 'dataset', label: t('readiness.dataset'), detail: dataset ? t('readiness.dataset.detail', { name: dataset.name, version: dataset.version }) : t('readiness.dataset.missing'), state: dataset ? 'ok' : 'blocked' },
    {
      id: 'columns', label: t('readiness.columns'),
      detail: hasColumns ? t('readiness.columns.detail', { fields: t('readiness.rowFields', { count: dimensions.length }), values: t('readiness.values', { count: measures.length }) }) : t('readiness.columns.missing'),
      state: hasColumns ? 'ok' : 'blocked',
    },
    {
      id: 'filters', label: t('readiness.filters'),
      detail: incompleteFilters > 0 ? t('readiness.filters.incomplete', { count: incompleteFilters }) : appliedFilters.length ? appliedFilters.map(filter => describeFilter(filter, dataset)).join('; ') : t('readiness.filters.none'),
      state: incompleteFilters > 0 ? 'warning' : 'ok',
    },
    { id: 'saved', label: t('readiness.saved'), detail: saved && !dirty ? t('readiness.saved.detail', { revision: saved.revision }) : t('readiness.saved.missing'), state: saved && !dirty ? 'ok' : 'blocked' },
    {
      id: 'preview', label: t('readiness.preview'),
      detail: previewFailed ? t('readiness.preview.failed') : !previewReady ? t('readiness.preview.pending') : reportResult!.hasMore ? t('readiness.preview.hasMore', { limit: query.limit }) : t('readiness.preview.rows', { count: reportResult!.rows.length }),
      state: previewFailed ? 'blocked' : !previewReady || reportResult!.hasMore ? 'warning' : 'ok',
    },
  ];
  const filterableCount = dataset?.fields.filter(field => field.filterable).length ?? 0;
  const reportTools: ReportTool[] = [
    { id: 'table', icon: '▤', name: t('tool.table'), description: t('tool.table.description'), onSelect: () => setInspectorTab('columns') },
    { id: 'title', icon: 'T', name: t('tool.title'), description: t('tool.title.description'), onSelect: () => titleRef.current?.focus() },
    { id: 'filter', icon: '⏷', name: t('tool.filter'), description: t('tool.filter.description'), disabledReason: busy ? undefined : filterableCount ? undefined : t('tool.filter.disabled'), onSelect: addFilter },
    { id: 'group', icon: '⮑', name: t('tool.group'), description: t('tool.group.description'), disabledReason: dimensions.length ? undefined : t('tool.group.disabled'), onSelect: () => setInspectorTab('groups') },
    { id: 'subtotal', icon: 'Σ', name: t('tool.subtotal'), description: t('tool.subtotal.description'), disabledReason: !groupField ? t('tool.subtotal.needGroup') : !canGroupTotals ? t('tool.subtotal.needCount') : undefined, onSelect: () => setInspectorTab('groups') },
    { id: 'page', icon: '📄', name: t('tool.page'), description: t('tool.page.description'), onSelect: () => setPageSetupOpen(true) },
  ];
  const sortSummary = query.sort.map(entry => `${reportColumns.find(column => column.id === entry.field)?.label ?? entry.field} ${entry.direction === 'asc' ? '↑' : '↓'}`).join(', ');
  const previewStatus = previewing ? t('status.updating') : previewFailed ? t('status.failed') : stale ? t('status.pending') : reportResult ? t('status.live', { count: reportResult.rows.length, rows: `${reportResult.rows.length}${reportResult.hasMore ? '+' : ''}` }) : hasColumns ? t('status.preparing') : t('status.noColumns');
  const previewTone = previewing || stale ? 'pending' : previewFailed ? 'error' : reportResult ? 'ok' : 'idle';
  const previewGrouping = grouping && resultQuery?.dimensions.includes(grouping.field) ? grouping : undefined;

  function dropFieldAtColumn(fieldId: string, targetColumnId: string, position: 'before' | 'after') {
    const field = dataset?.fields.find(item => item.id === fieldId);
    if (!field) return;
    const target = reportColumns.find(column => column.id === targetColumnId);
    if (target && target.role === field.role) {
      addFieldById(fieldId, position === 'after' ? target.index + 1 : target.index);
    } else {
      addFieldById(fieldId);
    }
  }

  function reorderReportColumn(fromColumnId: string, toColumnId: string) {
    const source = reportColumns.find(column => column.id === fromColumnId);
    const target = reportColumns.find(column => column.id === toColumnId);
    if (source && target && source.role === target.role) moveColumn(source, target.index);
  }

  function removeReportColumnById(columnId: string) {
    const target = reportColumns.find(column => column.id === columnId);
    if (target) removeColumn(target);
  }

  const reportBody = busy === 'open' ? <Loading label={t('openingDraft')} />
    : !dataset ? <div className="drp-empty"><h3>{t('chooseDataset')}</h3><p>{t('chooseDatasetHint')}</p></div>
      : !hasColumns ? <div className="drp-empty drp-drop-empty">
        <span className="drp-empty-illustration" aria-hidden="true">⇣</span>
        <h3>{t('firstColumn')}</h3>
        <p>{t('firstColumnHint')}</p>
        <button type="button" className="drp-button drp-button-small drp-drop-starter-btn" disabled={!!busy} onClick={applyStarterColumns}>{t('quickFillColumns')}</button>
      </div>
        : previewFailed ? <ErrorNotice error={previewError} retry={() => void runReportPreview(latestQuery.current, queryKey)} />
          : !reportResult ? <Loading label={t('preparingPreview')} />
            : reportResult.rows.length === 0 ? <div className="drp-empty">
              <h3>{appliedFilters.length ? t('noRowsFiltered') : t('noRows')}</h3>
              <p>{appliedFilters.length ? t('noRowsFilteredHint') : t('noRowsHint')}</p>
              {appliedFilters.length > 0 && <button type="button" className="drp-button drp-button-small" onClick={() => setInspectorTab('filters')}>{t('reviewFilters')}</button>}
            </div>
              : <div className={`drp-preview-content${stale || previewing ? ' is-updating' : ''}`}>
                <ReportTable
                  result={reportResult}
                  dataset={dataset}
                  measures={resultQuery?.measures ?? query.measures}
                  formats={formats}
                  grouping={previewGrouping}
                  interactive={!busy}
                  onDropFieldAt={stableDropFieldAtColumn}
                  onReorderColumn={stableReorderReportColumn}
                  onRemoveColumn={stableRemoveReportColumnById}
                />
              </div>;

  const paperMm = pageDimensionsMm(page);
  const reportCanvas = <main className="drp-canvas-area drp-col-canvas drp-report-canvas" aria-label={t('designCanvas')}>
    {pageSetupOpen && <PageSetupDialog page={page} returnFocus={pageSetupButtonRef} onClose={() => setPageSetupOpen(false)} onApply={next => edit(() => setPage(next))} />}
    <div className="drp-canvas-toolbar-card">
      <div className="drp-canvas-status-info">
        <button
          type="button"
          className={`drp-icon-button drp-pane-toggle-btn${reportPanes.left ? ' active' : ''}`}
          aria-pressed={reportPanes.left}
          aria-label={reportPanes.left ? t('reportPane.hideData') : t('reportPane.showData')}
          title={reportPanes.left ? t('reportPane.hideData') : t('reportPane.showData')}
          onClick={() => setReportPanes(current => ({ ...current, left: !current.left }))}
        >
          <span aria-hidden="true">{reportPanes.left ? '◧' : '◫'}</span>
          <span>{t('reportPane.dataShort')}</span>
        </button>
        <PageSetupButton page={page} disabled={!!busy} onClick={() => setPageSetupOpen(true)} buttonRef={pageSetupButtonRef} />
        <div className="drp-segmented drp-segmented-compact" role="group" aria-label={t('orientation')}>
          {(['portrait', 'landscape'] as const).map(orientation => <button key={orientation} type="button" aria-pressed={page.orientation === orientation} className={page.orientation === orientation ? 'active' : ''} disabled={!!busy} onClick={() => updatePage({ orientation })}>
            {orientation === 'portrait' ? t('portrait') : t('landscape')}
          </button>)}
        </div>
        <label className="drp-zoom-control">
          <span>{t('zoom')}</span>
          <OptionSelect aria-label={t('zoom')} className="drp-input drp-input-compact" value={String(zoom)} onChange={event => setZoom(event.target.value === 'fit' ? 'fit' : Number(event.target.value) as ZoomLevel)}>
            <option value="fit">{t('zoomFit')}</option>
            <option value="75">75%</option>
            <option value="100">100%</option>
            <option value="125">125%</option>
          </OptionSelect>
        </label>
      </div>
      <div className="drp-canvas-quick-buttons">
        <span className={`drp-preview-status drp-preview-${previewTone}`} role="status" aria-live="polite">{previewStatus}</span>
        <button type="button" className="drp-button drp-button-small drp-button-primary" disabled={!!busy || !canPreview} onClick={() => void run('preview')}>
          {previewing ? t('refreshing') : t('refreshPreview')}
        </button>
        <button
          type="button"
          className={`drp-icon-button drp-pane-toggle-btn${reportPanes.right ? ' active' : ''}`}
          aria-pressed={reportPanes.right}
          aria-label={reportPanes.right ? t('reportPane.hideProperties') : t('reportPane.showProperties')}
          title={reportPanes.right ? t('reportPane.hideProperties') : t('reportPane.showProperties')}
          onClick={() => setReportPanes(current => ({ ...current, right: !current.right }))}
        >
          <span aria-hidden="true">{reportPanes.right ? '◨' : '◫'}</span>
          <span>{t('reportPane.propertiesShort')}</span>
        </button>
      </div>
    </div>

    {dataset && <div className="drp-canvas-context" aria-label={t('dataShown')}>
      <span className="drp-context-item"><strong>{dataset.name}</strong> · v{dataset.version}</span>
      {appliedFilters.length
        ? appliedFilters.map((filter, index) => <button key={index} type="button" className="drp-filter-chip" title={t('editFilters')} onClick={() => setInspectorTab('filters')}>{describeFilter(filter, dataset)}</button>)
        : <span className="drp-context-item drp-muted">{t('noFilters')}</span>}
      {incompleteFilters > 0 && <button type="button" className="drp-filter-chip drp-filter-chip-warning" onClick={() => setInspectorTab('filters')}>{t('incompleteFilters', { count: incompleteFilters })}</button>}
      {sortSummary && <span className="drp-context-item">{t('sortedBy', { summary: sortSummary })}</span>}
      <span className="drp-context-item">{t('upToRows', { limit: query.limit })}</span>
      {previewedAt && previewReady && <span className="drp-context-item drp-muted">{t('updatedAt', { time: formatTime(previewedAt, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })}</span>}
      {oldestDataAsOf && <span className="drp-context-item drp-data-as-of" title={t('dataAsOfHint')}>
        <span>{t('dataAsOf', { time: formatTime(new Date(oldestDataAsOf), { hour: '2-digit', minute: '2-digit' }) })}</span>
        <span className="drp-sr-only">{t('dataAsOfHint')}</span>
        <button type="button" className="drp-link-button" onClick={refreshSourceData}>{t('refreshData')}</button>
      </span>}
    </div>}

    {error !== null && <ErrorNotice error={error} />}
    {error instanceof ReportingError && error.code === 'revision_conflict' && saved && (
      <div className="drp-notice drp-notice-error">
        <p>{t('revisionConflict')}</p>
        <button className="drp-button drp-button-small" onClick={() => void openArtifact(saved.id, kind, false)}>{t('reloadRevision')}</button>
      </div>
    )}
    {notice && (
      <div className="drp-notice drp-notice-success" role="status">
        <span>{notice}</span>
        {saved?.publishedVersion !== null && saved && (
          <button className="drp-button drp-button-small" onClick={() => setViewId(saved.id)}>{t('viewPublished')}</button>
        )}
      </div>
    )}

    <ParameterBar parameters={barParameters} applied={runtimeValues} disabled={!!busy} busy={previewing} onApply={setRuntimeValues} />
    {dataset && <TableBuilderShelf
      columns={reportColumns}
      disabled={!!busy}
      onDropField={addFieldById}
      onMove={moveColumn}
      onRemove={removeColumn}
      onClearAll={clearReportColumns}
    />}
    <div className="drp-page-viewport">
      <ReportPaperDropZone
        className={`drp-paper drp-paper-${page.orientation} drp-paper-size-${page.size}${zoom === 'fit' ? ' drp-paper-fit' : ''}`}
        label={t('reportPage')}
        overlay={t('dropToAdd')}
        disabled={!!busy || !dataset}
        onDropField={addFieldById}
        style={{
          '--drp-page-width': `${paperMm.widthMm}mm`,
          '--drp-page-height': `${paperMm.heightMm}mm`,
          '--drp-margin-top': `${page.marginsMm.topMm}mm`,
          '--drp-margin-right': `${page.marginsMm.rightMm}mm`,
          '--drp-margin-bottom': `${page.marginsMm.bottomMm}mm`,
          '--drp-margin-left': `${page.marginsMm.leftMm}mm`,
          ...(zoom === 'fit' ? {} : { zoom: zoom / 100 }),
        } as CSSProperties}
      >
        <div className="drp-paper-band drp-paper-header">
          <input ref={headerRef} className="drp-band-input" aria-label={t('pageHeader')} placeholder={t('pageHeaderPlaceholder')} maxLength={200} value={page.header} disabled={!!busy} onChange={event => updatePage({ header: event.target.value })} />
        </div>
        <h1 className="drp-paper-title">{name.trim() || t('untitledReport')}</h1>
        <div className="drp-paper-body" aria-busy={previewing}>{reportBody}</div>
        <div className="drp-paper-band drp-paper-footer">
          <input ref={footerRef} className="drp-band-input" aria-label={t('pageFooter')} placeholder={t('pageFooterPlaceholder')} maxLength={200} value={page.footer} disabled={!!busy} onChange={event => updatePage({ footer: event.target.value })} />
          {page.showPageNumber && <span className="drp-page-number">{t('pageNumber')}</span>}
        </div>
      </ReportPaperDropZone>
    </div>
  </main>;

  const groupsPanel = <fieldset className="drp-settings-group">
    <legend>{t('groups.legend')}</legend>
    {!dimensions.length && <p className="drp-settings-help">{t('groups.needField')}</p>}
    <label className="drp-inline-label">
      {t('groups.groupBy')}
      <OptionSelect aria-label={t('groups.groupBy')} className="drp-input" value={groupField} disabled={!!busy || !canGroupTotals || !dimensions.length} onChange={event => edit(() => setGroupField(event.target.value))}>
        <option value="">{t('groups.noGrouping')}</option>
        {dimensions.map(id => <option value={id} key={id}>{dataset?.fields.find(field => field.id === id)?.label ?? id}</option>)}
      </OptionSelect>
    </label>
    {!canGroupTotals && (
      <p className="drp-settings-help">{t('groups.needCount')}</p>
    )}
    {groupField && canGroupTotals && (
      <div className="drp-check-row">
        <label className="drp-check-label">
          <input type="checkbox" checked={showSubtotals} disabled={!!busy} onChange={event => edit(() => {
            setShowSubtotals(event.target.checked);
            if (!event.target.checked && !showGrandTotal) setGroupField('');
          })} />
          {t('groups.showSubtotals')}
        </label>
        <label className="drp-check-label">
          <input type="checkbox" checked={showGrandTotal} disabled={!!busy} onChange={event => edit(() => {
            setShowGrandTotal(event.target.checked);
            if (!event.target.checked && !showSubtotals) setGroupField('');
          })} />
          {t('groups.showGrandTotal')}
        </label>
      </div>
    )}
    {grouping && <p className="drp-settings-help">{t('groups.note')}</p>}
  </fieldset>;

  const reportInspector = <div className="drp-inspector-content">
    <InspectorTabs
      active={inspectorTab}
      onChange={setInspectorTab}
      badges={{
        columns: hasColumns ? String(dimensions.length + measures.length) : undefined,
        filters: incompleteFilters > 0 ? '!' : appliedFilters.length + query.sort.length ? String(appliedFilters.length + query.sort.length) : undefined,
        groups: grouping ? '✓' : undefined,
      }}
      panels={{
        columns: <ColumnsPanel
          dataset={dataset}
          columns={reportColumns}
          measures={measures}
          sort={query.sort}
          formats={formats}
          disabled={!!busy}
          onMove={moveColumn}
          onRemove={removeColumn}
          onAggregation={setAggregation}
          onCycleSort={cycleSort}
          onFormat={setFormat}
          onFormatPatch={updateFormat}
          onDropField={addFieldById}
        />,
        filters: <FiltersPanel
          dataset={dataset}
          drafts={filterDrafts}
          sort={query.sort}
          columns={reportColumns}
          limit={queryOptions.limit}
          disabled={!!busy}
          onDrafts={drafts => edit(() => setFilterDrafts(drafts))}
          onSort={sort => edit(() => setQueryOptions(current => ({ ...current, sort })))}
          onLimit={limit => edit(() => setQueryOptions(current => ({ ...current, limit })))}
        />,
        groups: groupsPanel,
        page: <PagePanel page={page} disabled={!!busy} onPage={updatePage} onEditHeader={() => headerRef.current?.focus()} onEditFooter={() => footerRef.current?.focus()} />,
      }}
    />
  </div>;

  const datasetPicker = loading ? <Loading label={t('loadingDatasets')} /> : catalogError !== null
    ? <ErrorNotice error={catalogError} retry={() => setRetry(value => value + 1)} />
    : !datasets.length
      ? <div className="drp-empty">
          <h3>{t('noDatasets')}</h3>
          <p>{t('noDatasetsHint')}</p>
          <button className="drp-button drp-button-small" onClick={() => setRetry(value => value + 1)}>{t('refreshDatasets')}</button>
        </div>
      : <>
        <label className="drp-field-label" htmlFor="drp-dataset-select">{t('publishedDataset')}</label>
        <OptionSelect aria-label={t('publishedDataset')} id="drp-dataset-select" className="drp-input" value={datasetId} disabled={!!busy || !!saved} onChange={event => selectDataset(event.target.value)}>
          {datasets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </OptionSelect>
        {dataset && <div className="drp-dataset-meta">
          <span className="drp-badge drp-badge-success">{t('publishedVersion', { version: dataset.version })}</span>
          <p>{dataset.description}</p>
          <small>{dataset.grain}</small>
        </div>}
      </>;

  const togglePane = (pane: 'filters' | 'visualizations' | 'data') => setCollapsedPanes(current => {
    const opening = current[pane];
    const next = { ...current, [pane]: !opening };
    const narrow = typeof window !== 'undefined' && window.innerWidth < 1680;
    // Keep at most 2 right panes open below 1680 px so the dashboard canvas stays wide and legible.
    if (opening && narrow) {
      if (pane === 'filters' && !next.data && !next.visualizations) next.data = true;
      else if (pane === 'data' && !next.filters && !next.visualizations) next.filters = true;
      else if (pane === 'visualizations' && !next.filters && !next.data) next.filters = true;
    }
    return next;
  });
  const datasetForWidget = (widget?: DashboardWidget) => (widget && datasets.find(item => item.id === widget.query.datasetId)) ?? dataset;
  const selectedDataset = datasetForWidget(selectedWidget);
  const selectedTitle = selectedWidget ? visualTitle(selectedWidget, selectedDataset, widgetResults[selectedWidget.id], t.locale) : '';

  /** `missingRoles` names field wells, and sometimes a combination of them; both read in the active language. */
  function missingRoleLabel(type: VisualType, role: { id: WellRole | 'rule'; label: string }): string {
    if (role.label === studioMessages.en['missing.tableFields']) return t('missing.tableFields');
    if (role.label === studioMessages.en['missing.series']) return t('missing.series');
    const defined = getVisual(type).roles.find(item => item.id === role.id);
    return defined && defined.label === role.label ? visualText.roleLabel(type, role.id as WellRole) : role.label;
  }

  function renderDashboardWidget(widget: DashboardWidget, handles: { moveHandle: ReactNode; resizeHandle: ReactNode; dragging: boolean }) {
    const isSelected = selectedWidget?.id === widget.id;
    const widgetDataset = datasetForWidget(widget);
    const res = widgetResults[widget.id];
    const visual = visualText.visual(widget.type);
    const levels = drillLevelsOf(widget);
    const path = drillPaths[widget.id] ?? [];
    const shown = path.length ? { ...widget, ...drillSpec(widget, path) } : widget;
    const title = visualTitle(widget, widgetDataset, res, t.locale);
    const missing = missingRoles(widget);
    const widgetError = widgetErrors[widget.id];
    const refreshing = refreshingWidgets.includes(widget.id);
    const tableView = Boolean(tableViews[widget.id]);
    return <section
      aria-label={title}
      className={`drp-visual drp-visual-${widget.type} drp-widget-card${isSelected ? ' selected' : ''}${handles.dragging ? ' drp-widget-card-dragging' : ''}`}
      onClick={() => setSelectedWidgetId(widget.id)}
      onFocus={() => { if (!isSelected) setSelectedWidgetId(widget.id); }}
      onKeyDown={event => {
        const target = event.target as HTMLElement;
        if (busy || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName) || target.closest('[role="menu"]')) return;
        if (event.key === 'Delete' && activeDashboardWidgets.length > 1) { event.preventDefault(); removeWidget(widget.id); }
        else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') { event.preventDefault(); duplicateWidget(widget.id); }
      }}
    >
      <div className="drp-widget-header">
        <div className="drp-widget-header-title">
          {handles.moveHandle}
          <span className="drp-widget-type-icon"><VisualIcon type={widget.type} /></span>
          <span className="drp-widget-heading">
            <span className="drp-widget-title-row">
            {editingTitleId === widget.id ? <input
              className="drp-input drp-input-compact drp-widget-title-input"
              aria-label={t('widget.titleOf', { title })}
              defaultValue={widget.title ?? title}
              maxLength={200}
              autoFocus
              onClick={event => event.stopPropagation()}
              onKeyDown={event => {
                event.stopPropagation();
                if (event.key === 'Enter') commitTitle(widget.id, event.currentTarget.value);
                else if (event.key === 'Escape') setEditingTitleId(null);
              }}
              onBlur={event => commitTitle(widget.id, event.currentTarget.value)}
            /> : <button
              type="button"
              className={`drp-widget-select${widget.options?.showTitle === false ? ' drp-widget-title-hidden' : ''}`}
              aria-pressed={isSelected}
              title={t('widget.renameTip')}
              onClick={event => { event.stopPropagation(); setSelectedWidgetId(widget.id); }}
              onDoubleClick={event => { event.stopPropagation(); if (!busy) setEditingTitleId(widget.id); }}
              onKeyDown={event => { if (event.key === 'F2' && !busy) { event.preventDefault(); setEditingTitleId(widget.id); } }}
            >{title}</button>}
            {/* Renaming is one visible click away, not only a double-click people have to know about. */}
            {isSelected && editingTitleId !== widget.id && <button
              type="button"
              className="drp-icon-button drp-icon-button-small drp-widget-rename"
              aria-label={t('widget.rename', { title })}
              title={t('widget.renameShortcut')}
              disabled={!!busy}
              onClick={event => { event.stopPropagation(); setEditingTitleId(widget.id); }}
            >✎</button>}
            </span>
            <span className="drp-widget-badge">{t('widget.badge', { visual: visual.label, cols: widget.layout.w })}</span>
          </span>
        </div>
        <div className="drp-widget-actions">
          {res && !missing.length && <VisualHeaderActions
            title={title}
            tableView={tableView}
            canToggle={widget.type !== 'table'}
            onToggleTable={() => setTableViews(current => ({ ...current, [widget.id]: !current[widget.id] }))}
            onFocus={() => setFocusWidgetId(widget.id)}
          />}
          <VisualMenu title={title} items={[
            { id: 'duplicate', label: t('menu.duplicate'), shortcut: 'Ctrl+D', disabled: !!busy || activeDashboardWidgets.length >= MAX_WIDGETS, onSelect: () => duplicateWidget(widget.id) },
            ...(res && !missing.length && widget.type !== 'table' ? [{ id: 'table', label: tableView ? t('menu.showAsChart') : t('menu.showAsTable'), onSelect: () => setTableViews(current => ({ ...current, [widget.id]: !current[widget.id] })) }] : []),
            ...(res && !missing.length ? [{ id: 'focus', label: t('menu.focus'), onSelect: () => setFocusWidgetId(widget.id) }] : []),
            { id: 'format', label: t('menu.format'), onSelect: () => { setSelectedWidgetId(widget.id); setDashboardTab('format'); setCollapsedPanes(current => ({ ...current, visualizations: false })); setRevealVisualizations(value => value + 1); } },
            { id: 'remove', label: t('menu.remove'), shortcut: 'Del', danger: true, disabled: !!busy || activeDashboardWidgets.length <= 1, onSelect: () => removeWidget(widget.id) },
          ]} />
        </div>
      </div>
      {missing.length ? (
        <div className="drp-visual-setup">
          <VisualIcon type={widget.type} />
          <p>{t.rich('widget.setup', { strong: chunk => <strong>{chunk}</strong> }, {
            roles: missing.map(role => missingRoleLabel(widget.type, role)).join(t('widget.roleJoin')),
            visual: visual.label.toLowerCase(),
          })}</p>
          <button type="button" className="drp-button drp-button-small" onClick={event => { event.stopPropagation(); setSelectedWidgetId(widget.id); setDashboardTab('build'); setCollapsedPanes(current => ({ ...current, visualizations: false })); setRevealVisualizations(value => value + 1); }}>{t('widget.chooseFields')}</button>
        </div>
      ) : widgetError !== undefined && !res ? (
        <div className="drp-visual-error">
          <ErrorNotice error={widgetError} retry={() => retryWidget(widget.id)} />
        </div>
      ) : res ? (<>
        {levels.length >= 2 && <DrillControls
          title={title}
          levels={levels}
          path={path}
          drillMode={Boolean(drillModes[widget.id])}
          dataset={widgetDataset}
          disabled={!!busy}
          onUp={() => drillUp(widget.id)}
          onToggleMode={() => setDrillModes(current => ({ ...current, [widget.id]: !current[widget.id] }))}
        />}
        <div className={`drp-visual-body${refreshing ? ' drp-updating' : ''}`} aria-busy={refreshing}>
          <ResultVisual
            result={res}
            type={widget.type}
            options={widget.options}
            query={shown.query}
            encoding={shown.encoding}
            onSelectValues={handlePreviewSlicer}
            view={tableView ? 'table' : 'visual'}
            height={bodyHeightForRows(widget.layout.h) - (levels.length >= 2 ? DRILL_BAR_HEIGHT : 0)}
            columnLabels={columnLabelsFor(shown.query, widgetDataset, widget, t.locale)}
            title={widget.options?.showTitle === false ? undefined : title}
            activeFilter={previewFilter}
            onSelectDimension={(field, value, grain) => handleVisualSelect(widget, field, value, grain)}
          />
        </div>
      </>) : (
        <Loading label={t('widget.loading')} />
      )}
      {handles.resizeHandle}
    </section>;
  }

  const dateSlicer = primaryDateField && <div className="drp-date-slicer-bar" role="region" aria-label={t('slicer.region')}>
    <div className="drp-date-slicer-label">
      <span className="drp-slicer-icon" aria-hidden="true">📅</span>
      <span>{dataset?.fields.find(f => f.id === slicerField)?.label ?? slicerField}</span>
    </div>
    <div className="drp-date-slicer-presets">
      {(['all', '7d', '30d', 'month', 'year', 'custom'] as const).map(preset => (
        <button
          key={preset}
          type="button"
          aria-pressed={dateSlicerPreset === preset}
          className={`drp-slicer-btn ${dateSlicerPreset === preset ? 'active' : ''}`}
          onClick={() => applyDatePreset(preset)}
        >
          {t(`slicer.${preset}`)}
        </button>
      ))}
    </div>
    {dateSlicerPreset === 'custom' && (
      <div className="drp-date-slicer-inputs">
        <DateField
          aria-label={t('slicer.start')}
          size="sm"
          value={slicerStartDate}
          max={slicerEndDate || undefined}
          onChange={value => {
            setSlicerStartDate(value);
            triggerDateFilter(slicerField, value, slicerEndDate, 'custom');
          }}
        />
        <span>{t('slicer.to')}</span>
        <DateField
          aria-label={t('slicer.end')}
          size="sm"
          value={slicerEndDate}
          min={slicerStartDate || undefined}
          onChange={value => {
            setSlicerEndDate(value);
            triggerDateFilter(slicerField, slicerStartDate, value, 'custom');
          }}
        />
      </div>
    )}
  </div>;

  const dashboardEditor = <div className="drp-bi-editor">
    <div className="drp-bi-ribbon" role="group" aria-label={t('ribbon')}>
      <VisualizationsPane compact disabled={!!busy || !dataset} onAdd={addWidget} />
      <span className="drp-bi-ribbon-divider" aria-hidden="true" />
      <div className="drp-history-buttons" role="group" aria-label={t('editHistory')}>
        <IconButton label={t('undo')} tooltip={t('undoTip')} disabled={!!busy || !dashboardHistory.canUndo} onClick={dashboardHistory.undo}>↶</IconButton>
        <IconButton label={t('redo')} tooltip={t('redoTip')} disabled={!!busy || !dashboardHistory.canRedo} onClick={dashboardHistory.redo}>↷</IconButton>
      </div>
      <button
        type="button"
        className="drp-button drp-button-small"
        disabled={!!busy || !canPreview}
        onClick={() => void run('preview')}
      >
        {busy === 'preview' ? t('refreshing') : t('refreshPreview')}
      </button>
      <p className="drp-bi-message" role="status" title={visualMessage || undefined}>{visualMessage}</p>
      <span className="drp-muted drp-bi-count">{t('visualCount', { count: activeDashboardWidgets.length, max: MAX_WIDGETS, page: activePage.name })}</span>
    </div>

    <div className="drp-bi-body">
      <main className="drp-bi-canvas-area" aria-label={t('dashboardCanvas')}>
        <ParameterBar parameters={barParameters} applied={runtimeValues} disabled={!!busy} busy={refreshingWidgets.length > 0} onApply={setRuntimeValues} />
        {previewFilter && (
          <div className="drp-filter-banner" role="status">
            <span className="drp-filter-banner-text">
              {t.rich('filteredBy', { strong: chunk => <strong>{chunk}</strong> }, {
                field: selectedDataset?.fields.find(field => field.id === previewFilter.field)?.label
                  ?? datasets.flatMap(item => item.fields).find(field => field.id === previewFilter.field)?.label
                  ?? previewFilter.field,
                value: describeActive(previewFilter),
              })}
            </span>
            <button
              className="drp-button drp-button-small drp-filter-clear-btn"
              onClick={() => applyPreviewFilter(null)}
            >
              {t('clearFilter')}
            </button>
          </div>
        )}
        <div className="drp-bi-page">
          {busy === 'open' ? <Loading label={t('openingDraft')} />
            : busy === 'preview' ? <Loading label={t('preparingPreview')} />
              : error !== null ? <ErrorNotice error={error} />
                : <DashboardCanvas
                  widgets={activeDashboardWidgets}
                  disabled={!!busy}
                  titleOf={widget => visualTitle(widget, datasetForWidget(widget), widgetResults[widget.id], t.locale)}
                  onCommit={commitDashboardLayout}
                  renderWidget={renderDashboardWidget}
                />}
        </div>
        <div className="drp-bi-pages" role="tablist" aria-label={t('dashboardPages')}>
          {pages.map((page, index) => <div key={page.id} className={`drp-bi-page-tab${page.id === activePage.id ? ' active' : ''}`}>
            {renamingPageId === page.id ? <input
              className="drp-input drp-input-compact"
              aria-label={t('pageNameOf', { name: page.name })}
              defaultValue={page.name}
              maxLength={100}
              autoFocus
              onKeyDown={event => {
                if (event.key === 'Enter') renamePage(page.id, event.currentTarget.value);
                else if (event.key === 'Escape') setRenamingPageId(null);
              }}
              onBlur={event => renamePage(page.id, event.currentTarget.value)}
            /> : <button
              type="button"
              role="tab"
              aria-selected={page.id === activePage.id}
              title={t('pageRenameTip')}
              onClick={() => switchPage(page.id)}
              onDoubleClick={() => setRenamingPageId(page.id)}
            >{page.name}</button>}
            {page.id === activePage.id && renamingPageId !== page.id && <VisualMenu title={page.name} items={[
              { id: 'rename', label: t('page.rename'), onSelect: () => setRenamingPageId(page.id) },
              { id: 'duplicate', label: t('page.duplicate'), disabled: !!busy || pages.length >= MAX_PAGES, onSelect: () => duplicatePage(page.id) },
              { id: 'left', label: t('page.moveLeft'), disabled: !!busy || index === 0, onSelect: () => movePage(page.id, -1) },
              { id: 'right', label: t('page.moveRight'), disabled: !!busy || index === pages.length - 1, onSelect: () => movePage(page.id, 1) },
              { id: 'delete', label: t('page.delete'), danger: true, disabled: !!busy || pages.length <= 1, onSelect: () => deletePage(page.id) },
            ]} />}
          </div>)}
          <button type="button" className="drp-icon-button drp-bi-add-page" aria-label={t('addPage')} title={t('addPage')} disabled={!!busy || !dataset || pages.length >= MAX_PAGES} onClick={addPage}>+</button>
        </div>
        <div className="drp-bi-status">
          <span>{dataset?.name ?? t('selectDataset')}</span>
          <span className="drp-publish-readiness" role="status">
            {!dataset ? t('ready.noDataset') : dirty ? t('ready.dirty') : saved?.publishedVersion === null ? t('ready.toPublish') : t('upToDate')}
          </span>
        </div>
        {error instanceof ReportingError && error.code === 'revision_conflict' && saved && (
          <div className="drp-notice drp-notice-error">
            <p>{t('revisionConflict')}</p>
            <button className="drp-button drp-button-small" onClick={() => void openArtifact(saved.id, kind, false)}>{t('reloadRevision')}</button>
          </div>
        )}
        {notice && (
          <div className="drp-notice drp-notice-success" role="status">
            <span>{notice}</span>
            {saved?.publishedVersion !== null && saved && (
              <button className="drp-button drp-button-small" onClick={() => setViewId(saved.id)}>{t('viewPublished')}</button>
            )}
          </div>
        )}
      </main>

      <div className="drp-bi-panes">
        <EditorPane title={t('pane.filters')} className="drp-bi-pane-filters" collapsed={collapsedPanes.filters} onToggle={() => togglePane('filters')}>
          <div className="drp-bi-filter-group">
            <h3>{t('pane.filtersVisual')}</h3>
            {selectedWidget ? <FilterListEditor
              label={t('pane.filtersOn', { name: selectedTitle })}
              dataset={selectedDataset}
              filters={selectedWidget.query.filters}
              disabled={!!busy}
              onChange={filters => updateWidget(selectedWidget.id, w => ({ ...w, query: { ...w.query, filters } }))}
            /> : <p className="drp-muted">{t('pane.selectVisual')}</p>}
          </div>
          <div className="drp-bi-filter-group">
            <h3>{t('pane.filtersPage')}</h3>
            <FilterListEditor
              label={t('pane.filtersOn', { name: activePage.name })}
              dataset={selectedDataset}
              filters={activePage.filters ?? []}
              disabled={!!busy}
              onChange={filters => edit(() => setPages(current => current.map(page => page.id === activePage.id ? { ...page, filters } : page)))}
            />
            {dateSlicer}
          </div>
          <div className="drp-bi-filter-group">
            <h3>{t('pane.filtersAllPages')}</h3>
            <FilterListEditor label={t('pane.filtersAllPages')} dataset={selectedDataset} filters={reportFilters} disabled={!!busy} onChange={filters => edit(() => setReportFilters(filters))} />
          </div>
          <p className="drp-muted drp-format-note">{t('pane.crossFilterHint')}</p>
        </EditorPane>

        <EditorPane paneRef={visualizationsPaneRef} title={t('pane.visualizations')} className="drp-bi-pane-visualizations" collapsed={collapsedPanes.visualizations} onToggle={() => togglePane('visualizations')}>
          {selectedWidget ? <div className="drp-inspector-content">
            <div className="drp-visual-inspector-heading">
              <span className="drp-widget-type-icon"><VisualIcon type={selectedWidget.type} /></span>
              <div>
                <strong>{selectedTitle}</strong>
                <small>{t('pane.visualIndex', { visual: visualText.label(selectedWidget.type), index: activeDashboardWidgets.indexOf(selectedWidget) + 1, total: activeDashboardWidgets.length })}</small>
              </div>
            </div>
            {selectedDataset ? (
              <PropertyTabs
                label={t('pane.visualProperties')}
                tabs={[
                  { id: 'build', label: t('tab.build'), badge: missingRoles(selectedWidget).length ? '!' : undefined },
                  { id: 'format', label: t('tab.format') },
                  { id: 'analytics', label: t('tab.analytics') },
                ]}
                active={dashboardTab}
                onChange={setDashboardTab}
                panels={{
                  build: <BuildPane
                    widget={selectedWidget}
                    dataset={selectedDataset}
                    result={widgetResults[selectedWidget.id]}
                    disabled={!!busy}
                    onChangeType={type => updateWidgetType(selectedWidget.id, type)}
                    onBind={(field, role) => bindWidgetField(selectedWidget, field, role)}
                    onUnbind={item => unbindWidgetField(selectedWidget, item)}
                    onMove={(item, delta) => updateWidget(selectedWidget.id, w => {
                      const next = moveBinding(w, item.role, item.index, delta);
                      return { ...w, query: next.query, encoding: next.encoding };
                    })}
                    onAggregation={(item, aggregation) => updateWidget(selectedWidget.id, w => {
                      const next = setBindingAggregation(w, item.role, item.index, aggregation);
                      return { ...w, query: next.query, encoding: next.encoding };
                    })}
                  />,
                  format: <FormatPane
                    widget={selectedWidget}
                    disabled={!!busy}
                    onOptions={patch => updateWidgetOptions(selectedWidget.id, patch)}
                    onLayout={patch => updateWidgetLayout(selectedWidget.id, patch)}
                    onTitle={title => updateWidget(selectedWidget.id, w => {
                      const { title: _previous, ...rest } = w;
                      return title ? { ...rest, title } : rest;
                    })}
                    dataset={selectedDataset}
                  />,
                  analytics: <AnalyticsPane
                    widget={selectedWidget}
                    dataset={selectedDataset}
                    disabled={!!busy}
                    onChange={patch => {
                      setDrillPaths(current => { const next = { ...current }; delete next[selectedWidget.id]; return next; });
                      updateWidget(selectedWidget.id, w => ({ ...w, ...(patch.query ? { query: patch.query } : {}), ...(patch.encoding ? { encoding: patch.encoding } : {}) }));
                    }}
                  />,
                }}
              />
            ) : (
              <p className="drp-muted">{t('pane.needDataset')}</p>
            )}
          </div> : <div className="drp-empty drp-empty-compact"><p>{t('pane.clickVisual')}</p></div>}
        </EditorPane>

        <EditorPane title={t('pane.data')} className="drp-bi-pane-data" collapsed={collapsedPanes.data} onToggle={() => togglePane('data')}>
          {datasetPicker}
          {selectedDataset && selectedWidget && <FieldExplorer
            dataset={selectedDataset}
            dimensions={selectedWidget.query.dimensions}
            measures={selectedWidget.query.measures.filter(measure => !isHelperMeasure(measure))}
            search={fieldSearch}
            disabled={!!busy}
            onSearch={setFieldSearch}
            onToggle={toggleWidgetField}
            target="visual"
          />}
        </EditorPane>
      </div>
    </div>
  </div>;

  return <section ref={rootRef} className={`drp drp-studio drp-studio-${kind}${fullScreen ? ' drp-studio-fullscreen' : ''}`}>
    {pendingRequest && <div className="drp-notice drp-notice-warning drp-studio-pending" role="alert">
      <p>{t.rich(pendingRequest.action === 'new' ? 'pending.new' : pendingRequest.action === 'hub' ? 'pending.hub' : 'pending.open', { strong: chunk => <strong>{chunk}</strong> }, { name: name.trim() || t('pending.thisDraft') })}</p>
      <div className="drp-studio-pending-actions">
        <button type="button" className="drp-button drp-button-small" onClick={() => setPendingRequest(null)}>{t('pending.keep')}</button>
        <button type="button" className="drp-button drp-button-small drp-button-danger" onClick={() => followRequest(pendingRequest)}>{pendingRequest.action === 'new' ? t('pending.discardNew') : pendingRequest.action === 'hub' ? t('pending.discardHub') : t('pending.discardOpen')}</button>
      </div>
    </div>}
    {/* Studio Master Topbar */}
    <header className="drp-studio-topbar">
      <div className="drp-studio-topbar-left">
        {startMode === 'hub' && (
          <button
            type="button"
            className="drp-button drp-button-small drp-studio-back-btn"
            disabled={!!busy}
            onClick={() => requestOrFollow({ action: 'hub', nonce: Date.now() })}
          >
            {t('backToStudio')}
          </button>
        )}
        <div className="drp-kind-toggle" aria-label={t('kindToggle')}>
          <button
            type="button"
            className={kind === 'report' ? 'active' : ''}
            aria-pressed={kind === 'report'}
            disabled={!!busy || !!saved}
            onClick={() => edit(() => setKind('report'))}
          >
            <span className="drp-kind-glyph">▤</span> {t('kindReport')}
          </button>
          <button
            type="button"
            className={kind === 'dashboard' ? 'active' : ''}
            aria-pressed={kind === 'dashboard'}
            disabled={!!busy || !!saved}
            onClick={() => edit(() => {
              setKind('dashboard');
              markDashboardBaseline();
              if (dashboardWidgets.length === 0) {
                setDashboardWidgets(starterWidgets(query, dataset));
                setSelectedWidgetId('kpi-1');
              }
            })}
          >
            <span className="drp-kind-glyph">▥</span> {t('kindDashboard')}
          </button>
        </div>

        <div className="drp-studio-title-block">
          <label htmlFor="drp-report-name" className="drp-sr-only">
            {kind === 'report' ? t('titleLabelReport') : t('titleLabelDashboard')}
          </label>
          <input
            ref={titleRef}
            id="drp-report-name"
            title={t('renameTitle')}
            placeholder={kind === 'report' ? t('untitledReport') : t('untitledDashboard')}
            className="drp-title-input"
            maxLength={160}
            value={name}
            disabled={!!busy}
            onChange={event => edit(() => setName(event.target.value))}
          />
        </div>
      </div>

      <div className="drp-studio-topbar-right">
        <div className="drp-studio-badges">
          {kind === 'dashboard' && (refreshingWidgets.length > 0 ? (
            <span className="drp-badge">{t('status.updating')}</span>
          ) : Object.keys(widgetResults).length > 0 ? (
            <span className="drp-badge drp-badge-success">{t('previewActiveVisuals', { count: Object.keys(widgetResults).length })}</span>
          ) : (
            <span className="drp-badge">{t('ready')}</span>
          ))}
          {kind === 'report' && (
            <div className="drp-history-buttons" role="group" aria-label={t('editHistory')}>
              <button type="button" className="drp-icon-button" aria-label={t('undo')} title={t('undoTip')} disabled={!!busy || !history.canUndo} onClick={history.undo}>↶</button>
              <button type="button" className="drp-icon-button" aria-label={t('redo')} title={t('redoTip')} disabled={!!busy || !history.canRedo} onClick={history.redo}>↷</button>
            </div>
          )}
          <span className={`drp-save-state${saved && dirty ? ' unsaved' : ''}`}>
            {saved ? <><span>{t('revision', { revision: saved.revision })}</span>{dirty && <span>{t('unsavedChanges')}</span>}</> : t('notSavedYet')}
          </span>
          {kind === 'dashboard' && !((showOnboarding && !saved) || manualGuide) && !fullScreen && (
            <button
              type="button"
              className="drp-button-ghost drp-button-small"
              onClick={() => {
                setShowOnboarding(true);
                setManualGuide(true);
                try { window.localStorage.removeItem(ONBOARDING_KEY); } catch { /* storage unavailable */ }
              }}
              title={t('guideTip')}
            >
              {t('guide')}
            </button>
          )}
        </div>

        <button
          ref={fullScreenButtonRef}
          type="button"
          className={`drp-button drp-button-small drp-fullscreen-btn${fullScreen ? ' active' : ''}`}
          aria-pressed={fullScreen}
          title={fullScreen ? t('exitFullScreenTip') : t('fullScreenTip')}
          onClick={() => setFullScreen(value => !value)}
        >
          {fullScreen ? t('exitFullScreen') : t('fullScreen')}
        </button>

        {(saved || startMode === 'hub') && (
          <button
            type="button"
            className="drp-button drp-button-small"
            disabled={!!busy}
            onClick={() => startMode === 'hub' ? requestOrFollow({ action: 'new', kind, nonce: Date.now() }) : resetEditor()}
          >
            {t('newReport')}
          </button>
        )}

        <button
          type="button"
          className="drp-button drp-button-small"
          disabled={!canSave}
          title={t('saveDraftTip')}
          onClick={() => void run('save')}
        >
          {busy === 'save' ? t('saving') : t('saveDraft')}
        </button>

        <button
          type="button"
          className="drp-button drp-button-small drp-button-primary"
          ref={publishButtonRef}
          disabled={!!busy || !saved || dirty}
          onClick={() => { if (kind === 'report') setPublishOpen(true); else void run('publish'); }}
        >
          {busy === 'publish' ? t('publishing') : t('publishReport')}
          <span aria-hidden="true">↗</span>
        </button>
      </div>
    </header>

    {/* Product Onboarding Quick-Start Guide (PRD Section 3.6) */}
    {kind === 'report' && !fullScreen && <DesignProgress steps={designSteps} completeMessage={t('upToDate')} />}

    {kind === 'dashboard' && ((showOnboarding && !saved) || manualGuide) && !fullScreen && (
      <div className="drp-onboarding-banner drp-onboarding-compact" role="region" aria-label={t('onboarding.region')}>
        <span className="drp-onboarding-icon" aria-hidden="true">✦</span>
        <strong>{t('onboarding.title')}</strong>
        <ol className="drp-onboarding-inline">
          <li title={t('onboarding.step1.tip')}><span className="drp-step-badge">1</span>{t('onboarding.step1')}</li>
          <li title={t('onboarding.step2.tip')}><span className="drp-step-badge">2</span>{t('onboarding.step2')}</li>
          <li title={t('onboarding.step3.tip')}><span className="drp-step-badge">3</span>{t('onboarding.step3')}</li>
          <li title={t('onboarding.step4.tip')}><span className="drp-step-badge">4</span>{t('onboarding.step4')}</li>
        </ol>
        <button
          type="button"
          className="drp-button drp-button-small drp-button-primary"
          disabled={!datasets.length || !!busy}
          onClick={handleQuickStartSample}
          title={t('onboarding.sampleTip')}
        >
          {t('onboarding.sample')}
        </button>
        <button
          type="button"
          className="drp-icon-button drp-icon-button-small"
          onClick={() => dismissOnboarding()}
          aria-label={t('onboarding.dismiss')}
          title={t('onboarding.dismissTip')}
        >
          ✕
        </button>
      </div>
    )}

    {kind === 'dashboard' ? dashboardEditor : <div className={`drp-workspace-grid drp-workspace-3col${!reportPanes.left ? ' drp-report-left-collapsed' : ''}${!reportPanes.right ? ' drp-report-right-collapsed' : ''}`}>
      {/* ─── COLUMN 1: LEFT SIDEBAR (Field Explorer & Report Tools) ─── */}
      {reportPanes.left && <aside className="drp-builder-panel drp-col-left" aria-label={t('panel.explorer')}>
        <div className="drp-panel-section">
          <div className="drp-panel-label">
            <span className="drp-step">01</span>
            <h2>{t('panel.datasetExplorer')}</h2>
          </div>
          {datasetPicker}
          {dataset && <FieldExplorer dataset={dataset} dimensions={dimensions} measures={measures} search={fieldSearch} disabled={!!busy} onSearch={setFieldSearch} onToggle={stableToggleField} />}
        </div>
        <div className="drp-panel-section drp-toolbox-section">
          <div className="drp-panel-label">
            <span className="drp-step">02</span>
            <h2>{t('panel.reportTools')}</h2>
          </div>
          <ReportToolsPalette tools={reportTools} />
        </div>
      </aside>}

      {reportCanvas}

      {/* ─── COLUMN 3: RIGHT SIDEBAR (Property Inspector) ─── */}
      {reportPanes.right && <aside className="drp-builder-panel drp-col-right" aria-label={t('panel.inspector')}>
        <div className="drp-panel-label">
          <span className="drp-step">03</span>
          <h2>{t('panel.properties')}</h2>
        </div>
        {reportInspector}
      </aside>}
    </div>}

    {/* Saved Library Section */}
    {showLibrary && !fullScreen && <section className="drp-library-section">
      <div className="drp-section-heading drp-section-heading-small">
        <div>
          <span className="drp-eyebrow">{t('library.eyebrow')}</span>
          <h2>{t('library.title')}</h2>
        </div>
        <span className="drp-muted">{t('library.hint')}</span>
      </div>
      <ArtifactLibrary
        allowEditDraft
        client={client}
        onOpen={(id, itemKind, published) => void openArtifact(id, itemKind, published)}
        refreshKey={libraryKey}
      />
    </section>}

    {focusWidgetId && kind === 'dashboard' && (() => {
      const widget = activeDashboardWidgets.find(item => item.id === focusWidgetId);
      const res = widget ? widgetResults[widget.id] : undefined;
      if (!widget || !res) return null;
      const widgetDataset = datasetForWidget(widget);
      return <VisualFocusDialog title={visualTitle(widget, widgetDataset, res, t.locale)} onClose={() => setFocusWidgetId(null)}>
        <ResultVisual result={res} type={widget.type} options={widget.options} query={widget.query} encoding={widget.encoding} onSelectValues={handlePreviewSlicer} columnLabels={columnLabelsFor(widget.query, widgetDataset, widget, t.locale)} title={visualTitle(widget, widgetDataset, res, t.locale)} view={tableViews[widget.id] ? 'table' : 'visual'} height={480} activeFilter={previewFilter} onSelectDimension={handlePreviewSelectDimension} />
      </VisualFocusDialog>;
    })()}

    {publishOpen && kind === 'report' && (
      <PublishDialog
        items={readiness}
        busy={busy === 'publish'}
        onConfirm={() => { void run('publish').then(() => setPublishOpen(false)); }}
        onClose={() => setPublishOpen(false)}
        returnFocus={publishButtonRef}
      />
    )}
  </section>;
}
