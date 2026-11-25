import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconButton, OptionSelect } from './ui';
import { DateField } from './ui/date-field';
import type { CSSProperties, ReactNode } from 'react';
import type { ReportingClient } from '@drp/client';
import { ReportingError } from '@drp/client';
import type { Aggregation, Scalar, TimeGrain, ArtifactDefinition, ArtifactResponse, DashboardWidget, DashboardWidgetV2, DatasetDefinition, DatasetField, QueryFilter, QueryMeasure, QueryRequest, QueryResult, QuerySort, ReportColumnFormat, ReportGrouping, ReportPageV2, WidgetLayout, WidgetOptions } from '@drp/contracts';
import { ArtifactLibrary } from './library';
import { ErrorNotice, Loading, ResultVisual, describeActive, filtersFromActive, type ActiveFilter } from './shared';
import { ParameterBar, parameterValuesFor, parametersOf, type ParameterValues } from './parameter-bar';
import { AnalyticsPane, DRILL_BAR_HEIGHT, DrillControls, FilterListEditor, drillLevelsOf, drillSpec } from './visuals/analysis';
import { ReportTable } from './report-table';
import { ReportViewer } from './viewer';
import { useReportingClient } from './context';
import {
  ColumnsPanel, DesignProgress, FieldExplorer, FiltersPanel, InspectorTabs, PagePanel, PublishDialog, ReportToolsPalette,
  AGGREGATION_LABELS, canonicalStringify, describeFilter, draftToFilter, filterToDraft, measureColumnId, newDraftId, useDesignHistory, useFieldDrop,
  type DesignStep, type FilterDraft, type InspectorTab, type ReadinessItem, type ReportColumn, type ReportTool, type SelectedMeasure,
} from './report-designer';
import {
  EMPTY_STASH, adaptToVisual, bindField, columnLabelsFor, dashboardWidgetsOf, defaultSpecForVisual, deriveEncoding, getVisual, isHelperMeasure, isRunnable,
  measureLabel, missingRoles, preferredCategory, preferredValue, withReadableDefaults, moveBinding, setBindingAggregation, unbindField, visualTitle, wellsFor, type BindingStash, type VisualType, type WellItem, type WellRole,
} from './visuals/registry';
import { BuildPane, EditorPane, FormatPane, PropertyTabs, VisualFocusDialog, VisualHeaderActions, VisualIcon, VisualMenu, VisualizationsPane } from './visuals/visual-designer';
import { DashboardCanvas } from './visuals/dashboard-canvas';
import { bodyHeightForRows, firstFreeSlot, insertWidget, moveWidgetTo, normalizeWidgets, removeFromLayout, resizeWidgetTo } from './visuals/layout';

const MAX_WIDGETS = 20;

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

export interface ReportStudioProps { client?: ReportingClient; onSaved?: (artifactId: string) => void }

export function ReportStudio({ client: propClient, onSaved }: ReportStudioProps) {
  const client = useReportingClient(propClient);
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
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [resultKey, setResultKey] = useState('');
  const [resultQuery, setResultQuery] = useState<QueryRequest | null>(null);
  const [reportResult, setReportResult] = useState<QueryResult | null>(null);
  const [previewedAt, setPreviewedAt] = useState<Date | null>(null);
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
  const generation = useRef(0);
  const operation = useRef<AbortController | null>(null);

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
  const [collapsedPanes, setCollapsedPanes] = useState<Record<'filters' | 'visualizations' | 'data', boolean>>(() => ({
    // Like Power BI on a laptop: the Filters pane starts collapsed so the canvas keeps its room.
    filters: true,
    visualizations: false,
    data: typeof window !== 'undefined' && window.innerWidth < 1280,
  }));
  const [dashboardTab, setDashboardTab] = useState<'build' | 'format' | 'analytics'>('build');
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
  function dismissOnboarding() {
    setShowOnboarding(false);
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
      setNotice('Sample dataset loaded! Click "↻ Refresh preview" to view live data.');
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
    resetDashboardCaches();
    client.listDatasets(controller.signal).then(items => {
      if (controller.signal.aborted) return;
      setDatasets(items);
      const first = items[0];
      if (first) {
        setDatasetId(first.id);
        const starter = starterSelection(first);
        setDimensions(starter.dimensions);
        setMeasures(starter.measures);
        // A new report is named after its data until the author types a title.
        setName(current => current.trim() ? current : first.name);
      }
    }).catch(reason => { if (!controller.signal.aborted) setCatalogError(reason); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); generation.current += 1; operation.current?.abort(); previewGeneration.current += 1; previewController.current?.abort(); };
  }, [client, retry, markBaseline, markDashboardBaseline]);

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

  const definition = kind === 'report' ? reportDefinition : dashboardDefinition;
  const dirty = !saved || canonicalStringify(saved.definition) !== canonicalStringify(definition);
  const canPreview = kind === 'dashboard'
    ? (!!dataset && activeDashboardWidgets.length > 0)
    : (!!dataset && (dimensions.length > 0 || measures.length > 0));


  function resetDashboardCaches() {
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
    if (kind !== 'dashboard' || !dataset || busy) return;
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
          return { id: w.id, key, result: await client.query(withRuntimeParameters(effective), controller.signal) };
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
  }, [kind, dataset, busy, widgetQueryKeys, widgetRefreshTick, client]);

  function edit(action: () => void) {
    generation.current += 1;
    operation.current?.abort();
    operation.current = null;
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

  function addFieldById(fieldId: string) {
    const field = dataset?.fields.find(item => item.id === fieldId);
    if (!field) return;
    const added = field.role === 'dimension' ? dimensions.includes(field.id) : measures.some(item => item.field === field.id);
    if (!added) toggleField(field);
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
    edit(() => setPage(current => ({ ...current, ...patch })));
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
      const response = await client.query(withRuntimeParameters(request), controller.signal);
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
      setVisualMessage(`A dashboard can hold up to ${MAX_WIDGETS} visuals. Remove one before adding another.`);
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
      setVisualMessage(`${visual.label} added. Adjust its fields in Build.`);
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
      setVisualMessage(`A dashboard can hold up to ${MAX_PAGES} pages and ${MAX_DASHBOARD_WIDGETS} visuals.`);
      return;
    }
    const id = `page-${Date.now().toString(36)}`;
    edit(() => {
      setPages(current => [...current.map(page => page.id === activePage.id && !page.widgets.length ? { ...page, widgets: activeDashboardWidgets } : page), { id, name: `Page ${current.length + 1}`, widgets: [newPageWidget()] }]);
      setActivePageId(id);
      setSelectedWidgetId(null);
      setPreviewFilter(null);
      setVisualMessage('Page added with a KPI card. Insert visuals from the ribbon.');
    });
  }

  function duplicatePage(id: string) {
    const source = pages.find(page => page.id === id);
    if (!source) return;
    const widgets = (source.id === activePage.id ? activeDashboardWidgets : source.widgets);
    if (pages.length >= MAX_PAGES || totalWidgets() + widgets.length > MAX_DASHBOARD_WIDGETS) {
      setVisualMessage(`A dashboard can hold up to ${MAX_PAGES} pages and ${MAX_DASHBOARD_WIDGETS} visuals.`);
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
      setVisualMessage('Page deleted. Undo (Ctrl+Z) brings it back.');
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
    const nextTitle = trimmed && trimmed !== visualTitle({ ...widget, title: undefined }, dataset) ? trimmed : undefined;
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
      setVisualMessage(`${visualTitle(widget, dataset)} duplicated.`);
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
    return `${field.label} replaced ${replacedLabel}. A ${getVisual(widget.type).label} shows one ${field.role === 'dimension' ? 'category' : 'value'} here.`;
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
      setVisualMessage(`${field.label} removed from ${visualTitle(widget, dataset)}.`);
      return;
    }
    setVisualMessage(bindWidgetField(widget, field) ?? `${field.label} added to the selected ${getVisual(widget.type).label}.`);
  }

  function removeWidget(id: string) {
    if (activeDashboardWidgets.length <= 1) return;
    const removed = activeDashboardWidgets.find(w => w.id === id);
    edit(() => {
      const next = removeFromLayout(activeDashboardWidgets, id);
      setDashboardWidgets(next);
      if (selectedWidgetId === id || !selectedWidgetId) setSelectedWidgetId(next[0]?.id ?? null);
      if (removed) setVisualMessage(`${visualTitle(removed, dataset)} removed. Undo (Ctrl+Z) brings it back.`);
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

    const controller = new AbortController();
    const currentGen = ++generation.current;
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
        const r = await client.query(withRuntimeParameters(filteredQuery), controller.signal);
        return [w.id, r] as const;
      } catch {
        return [w.id, baseWidgetResults.current[w.id] ?? widgetResults[w.id]] as const;
      }
    })).then(entries => {
      if (currentGen === generation.current && !controller.signal.aborted) {
        setWidgetResults(Object.fromEntries(entries));
      }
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
    setVisualMessage(stashed ? `Changed to ${next.label}. ${stashed} field${stashed === 1 ? ' is' : 's are'} set aside and come back if you switch to a visual that can show ${stashed === 1 ? 'it' : 'them'}.` : `Changed to ${next.label}.`);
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
    if (!nextFilter) {
      // Invalidate any filtered queries still in flight so they cannot overwrite the reset.
      generation.current += 1;
      setPreviewFilter(null);
      setWidgetResults(baseWidgetResults.current);
    } else {
      const { field } = nextFilter;
      setPreviewFilter(nextFilter);
      const controller = new AbortController();
      const currentGen = ++generation.current;
      Promise.all(activeDashboardWidgets.map(async w => {
        const ds = datasets.find(d => d.id === w.query.datasetId);
        // A slicer keeps listing every value of its own field.
        const isSource = w.type === 'slicer' && w.query.dimensions.includes(field);
        const isCompatible = !isSource && (w.query.dimensions.includes(field) ||
          Boolean(ds?.fields.some(f => f.id === field && f.filterable)));
        if (!isCompatible) return [w.id, baseWidgetResults.current[w.id] ?? widgetResults[w.id]] as const;
        try {
          const base = previewQueryFor(w);
          const q = { ...base, filters: [...base.filters, ...filtersFromActive(nextFilter)] };
          const r = await client.query(withRuntimeParameters(q), controller.signal);
          return [w.id, r] as const;
        } catch {
          return [w.id, baseWidgetResults.current[w.id] ?? widgetResults[w.id]] as const;
        }
      })).then(entries => {
        if (currentGen === generation.current && !controller.signal.aborted) {
          setWidgetResults(Object.fromEntries(entries));
        }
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
              results[w.id] = await client.query(withRuntimeParameters(previewQueryFor(w)), controller.signal);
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
          const response = await client.query(withRuntimeParameters(query), controller.signal);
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
          setNotice(action === 'publish' ? 'Published.' : 'Draft saved.');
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

  function resetEditor() {
    const first = datasets[0];
    const starter = starterSelection(first);
    markBaseline();
    markDashboardBaseline();
    setPublishOpen(false);
    setFullScreen(false);
    edit(() => {
      setSaved(null);
      setFilterDrafts([]);
      setDatasetId(first?.id ?? '');
      setDimensions(starter.dimensions);
      setMeasures(starter.measures);
      setName(first?.name ?? '');
      setKind('report');
      setPage(defaultPage);
      setGroupField('');
      setShowSubtotals(true);
      setShowGrandTotal(true);
      setFormats([]);
      setQueryOptions(defaultQueryOptions);
      setPages(INITIAL_PAGES);
      setActivePageId(INITIAL_PAGES[0]!.id);
      setReportFilters([]);
      setSelectedWidgetId(null);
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
            results[w.id] = await client.query(withRuntimeParameters(loadQuery(w)), controller.signal);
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
          setNotice('Dashboard draft loaded. Edit widgets, adjust layouts, and save revision.');
        }
        return;
      }

      if (artifact.definition.kind !== 'report') throw new Error('Unknown artifact type.');
      const storedQuery = queryOf(artifact.definition);
      if (!storedQuery) throw new Error('The saved report has no table configuration.');
      const selectedDataset = datasets.find(item => item.id === storedQuery.datasetId);
      if (!selectedDataset) throw new Error('The dataset used by this draft is no longer available to your account.');
      const validFields = new Set(selectedDataset.fields.map(field => field.id));
      const invalidFields = [...storedQuery.dimensions, ...storedQuery.measures.map(measure => measure.field)].filter(field => !validFields.has(field));
      if (invalidFields.length) throw new Error(`This draft references fields that are no longer available: ${[...new Set(invalidFields)].join(', ')}. Ask a data engineer to review the dataset schema.`);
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
      setNotice('Draft loaded. The preview refreshes as you edit; save to update this revision.');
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
  const unsavedEdits = dirty && (history.canUndo || dashboardHistory.canUndo || !!saved);

  // Refresh the report preview automatically, shortly after the design settles.
  useEffect(() => {
    if (kind !== 'report' || loading || stateClient !== client || !dataset || !hasColumns || busy === 'open') return;
    if (queryKey === resultKey) return;
    const timer = setTimeout(() => { void runReportPreview(latestQuery.current, queryKey); }, resultKey ? 450 : 0);
    return () => clearTimeout(timer);
  }, [kind, loading, stateClient, client, dataset, hasColumns, busy, queryKey, resultKey, runReportPreview]);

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
      if (event.key !== 'Escape' || event.defaultPrevented || focusWidgetId || target?.closest('[aria-roledescription="chart"], [role="menu"], [role="dialog"]')) return;
      setFullScreen(false);
      fullScreenButtonRef.current?.focus();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullScreen, focusWidgetId]);

  useEffect(() => {
    if (!unsavedEdits) return;
    function onBeforeUnload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ''; }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsavedEdits]);

  const fieldDrop = useFieldDrop(addFieldById, !!busy || !dataset);

  if (stateClient !== client) return <div className="drp"><Loading label="Loading your workspace…" /></div>;
  if (viewId) return <div className="drp"><ReportViewer client={client} artifactId={viewId} onBack={() => setViewId(null)} /></div>;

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
    { id: 'data', label: 'Choose data', done: !!dataset, hint: 'Pick a published dataset in the Data panel on the left.' },
    { id: 'columns', label: 'Add columns', done: hasColumns, hint: 'Click a field on the left, or drag it onto the page, to add a column.' },
    { id: 'preview', label: 'Check preview', done: previewReady, hint: previewFailed ? 'The preview failed. Read the message on the page, then fix the design or retry.' : 'The preview refreshes automatically a moment after each change.' },
    { id: 'save', label: 'Save draft', done: !!saved && !dirty, hint: 'Save the draft (Ctrl+S) to keep your changes.' },
    { id: 'publish', label: 'Publish', done: !!saved && !dirty && saved.status === 'published', hint: 'Publish to share a fixed version with viewers in Studio and your host app.' },
  ];
  const readiness: ReadinessItem[] = [
    { id: 'title', label: 'Title', detail: name.trim() ? `“${name.trim()}”` : 'Add a report title.', state: name.trim() ? 'ok' : 'blocked' },
    { id: 'dataset', label: 'Dataset', detail: dataset ? `${dataset.name}, version ${dataset.version}. This version is pinned when you publish.` : 'Choose a dataset.', state: dataset ? 'ok' : 'blocked' },
    { id: 'columns', label: 'Columns', detail: hasColumns ? `${dimensions.length} row field${dimensions.length === 1 ? '' : 's'}, ${measures.length} value${measures.length === 1 ? '' : 's'}.` : 'Add at least one column.', state: hasColumns ? 'ok' : 'blocked' },
    {
      id: 'filters', label: 'Filters',
      detail: incompleteFilters > 0 ? `${incompleteFilters} incomplete filter${incompleteFilters === 1 ? ' is' : 's are'} not part of the saved report.` : appliedFilters.length ? appliedFilters.map(filter => describeFilter(filter, dataset)).join('; ') : 'No filters. Every row the viewer may see is included.',
      state: incompleteFilters > 0 ? 'warning' : 'ok',
    },
    { id: 'saved', label: 'Saved', detail: saved && !dirty ? `Revision ${saved.revision} is saved.` : 'Save your latest changes first.', state: saved && !dirty ? 'ok' : 'blocked' },
    {
      id: 'preview', label: 'Preview',
      detail: previewFailed ? 'The preview failed. Viewers would see the same error.' : !previewReady ? 'The preview has not finished for the current design.' : reportResult!.hasMore ? `More rows match than the ${query.limit}-row limit. Subtotals and grand totals are hidden.` : `${reportResult!.rows.length} row${reportResult!.rows.length === 1 ? '' : 's'} in the preview.`,
      state: previewFailed ? 'blocked' : !previewReady || reportResult!.hasMore ? 'warning' : 'ok',
    },
  ];
  const filterableCount = dataset?.fields.filter(field => field.filterable).length ?? 0;
  const reportTools: ReportTool[] = [
    { id: 'table', icon: '▤', name: 'Table', description: 'Choose and order the printed columns.', onSelect: () => setInspectorTab('columns') },
    { id: 'title', icon: 'T', name: 'Title', description: 'Rename the heading printed on page 1.', onSelect: () => titleRef.current?.focus() },
    { id: 'filter', icon: '⏷', name: 'Filter', description: 'Keep only the rows you need.', disabledReason: busy ? undefined : filterableCount ? undefined : 'This dataset has no filterable fields.', onSelect: addFilter },
    { id: 'group', icon: '⮑', name: 'Group rows', description: 'Organize rows by Region or another row field.', disabledReason: dimensions.length ? undefined : 'Add a row field first.', onSelect: () => setInspectorTab('groups') },
    { id: 'subtotal', icon: 'Σ', name: 'Subtotals', description: 'Totals per group and for the whole report.', disabledReason: !groupField ? 'Group rows first.' : !canGroupTotals ? 'Averages need an approved count to total.' : undefined, onSelect: () => setInspectorTab('groups') },
    { id: 'page', icon: '📄', name: 'Page setup', description: 'Orientation, margins, header and footer.', onSelect: () => setInspectorTab('page') },
  ];
  const sortSummary = query.sort.map(entry => `${reportColumns.find(column => column.id === entry.field)?.label ?? entry.field} ${entry.direction === 'asc' ? '↑' : '↓'}`).join(', ');
  const previewStatus = previewing ? 'Updating preview…' : previewFailed ? 'Preview failed' : stale ? 'Changes pending' : reportResult ? `Live preview · ${reportResult.rows.length}${reportResult.hasMore ? '+' : ''} row${reportResult.rows.length === 1 ? '' : 's'}` : hasColumns ? 'Preparing preview' : 'No columns yet';
  const previewTone = previewing || stale ? 'pending' : previewFailed ? 'error' : reportResult ? 'ok' : 'idle';
  const previewGrouping = grouping && resultQuery?.dimensions.includes(grouping.field) ? grouping : undefined;

  const reportBody = busy === 'open' ? <Loading label="Opening saved draft…" />
    : !dataset ? <div className="drp-empty"><h3>Choose a dataset</h3><p>Pick a published dataset to start your report.</p></div>
      : !hasColumns ? <div className="drp-empty drp-drop-empty">
        <span className="drp-empty-illustration" aria-hidden="true">⇣</span>
        <h3>Add your first column</h3>
        <p>Click a field in the Data panel, or drag it here. Row fields describe each row; values are summed, averaged or counted.</p>
      </div>
        : previewFailed ? <ErrorNotice error={previewError} retry={() => void runReportPreview(latestQuery.current, queryKey)} />
          : !reportResult ? <Loading label="Preparing your preview…" />
            : reportResult.rows.length === 0 ? <div className="drp-empty">
              <h3>{appliedFilters.length ? 'No rows match these filters' : 'This dataset returned no rows'}</h3>
              <p>{appliedFilters.length ? 'Loosen or remove a filter to see data.' : 'Ask a data engineer whether data has been loaded for this dataset.'}</p>
              {appliedFilters.length > 0 && <button type="button" className="drp-button drp-button-small" onClick={() => setInspectorTab('filters')}>Review filters</button>}
            </div>
              : <div className={`drp-preview-content${stale || previewing ? ' is-updating' : ''}`}>
                <ReportTable result={reportResult} dataset={dataset} measures={resultQuery?.measures ?? query.measures} formats={formats} grouping={previewGrouping} />
              </div>;

  const reportCanvas = <main className="drp-canvas-area drp-col-canvas drp-report-canvas" aria-label="Design Canvas">
    <div className="drp-canvas-toolbar-card">
      <div className="drp-canvas-status-info">
        <span className="drp-canvas-mode-pill">▤ A4 page</span>
        <div className="drp-segmented drp-segmented-compact" role="group" aria-label="Page orientation">
          {(['portrait', 'landscape'] as const).map(orientation => <button key={orientation} type="button" aria-pressed={page.orientation === orientation} className={page.orientation === orientation ? 'active' : ''} disabled={!!busy} onClick={() => updatePage({ orientation })}>
            {orientation === 'portrait' ? 'Portrait' : 'Landscape'}
          </button>)}
        </div>
        <label className="drp-zoom-control">
          <span>Zoom</span>
          <OptionSelect aria-label="Zoom" className="drp-input drp-input-compact" value={String(zoom)} onChange={event => setZoom(event.target.value === 'fit' ? 'fit' : Number(event.target.value) as ZoomLevel)}>
            <option value="fit">Fit width</option>
            <option value="75">75%</option>
            <option value="100">100%</option>
            <option value="125">125%</option>
          </OptionSelect>
        </label>
      </div>
      <div className="drp-canvas-quick-buttons">
        <span className={`drp-preview-status drp-preview-${previewTone}`} role="status" aria-live="polite">{previewStatus}</span>
        <button type="button" className="drp-button drp-button-small drp-button-primary" disabled={!!busy || !canPreview} onClick={() => void run('preview')}>
          {previewing ? 'Refreshing…' : '↻ Refresh preview'}
        </button>
      </div>
    </div>

    {dataset && <div className="drp-canvas-context" aria-label="Data shown in this report">
      <span className="drp-context-item"><strong>{dataset.name}</strong> · v{dataset.version}</span>
      {appliedFilters.length
        ? appliedFilters.map((filter, index) => <button key={index} type="button" className="drp-filter-chip" title="Edit filters" onClick={() => setInspectorTab('filters')}>{describeFilter(filter, dataset)}</button>)
        : <span className="drp-context-item drp-muted">No filters</span>}
      {incompleteFilters > 0 && <button type="button" className="drp-filter-chip drp-filter-chip-warning" onClick={() => setInspectorTab('filters')}>{incompleteFilters} incomplete filter{incompleteFilters === 1 ? '' : 's'} not applied</button>}
      {sortSummary && <span className="drp-context-item">Sorted by {sortSummary}</span>}
      <span className="drp-context-item">Up to {query.limit} rows</span>
      {previewedAt && previewReady && <span className="drp-context-item drp-muted">Updated {previewedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>}
    </div>}

    {error !== null && <ErrorNotice error={error} />}
    {error instanceof ReportingError && error.code === 'revision_conflict' && saved && (
      <div className="drp-notice drp-notice-error">
        <p>This draft changed elsewhere. Reload its latest revision before continuing.</p>
        <button className="drp-button drp-button-small" onClick={() => void openArtifact(saved.id, kind, false)}>Reload latest revision</button>
      </div>
    )}
    {notice && (
      <div className="drp-notice drp-notice-success" role="status">
        <span>{notice}</span>
        {saved?.publishedVersion !== null && saved && (
          <button className="drp-button drp-button-small" onClick={() => setViewId(saved.id)}>View published →</button>
        )}
      </div>
    )}

    <ParameterBar parameters={barParameters} applied={runtimeValues} disabled={!!busy} busy={previewing} onApply={setRuntimeValues} />
    <div className="drp-page-viewport">
      <div
        className={`drp-paper drp-paper-${page.orientation}${zoom === 'fit' ? ' drp-paper-fit' : ''}${fieldDrop.over ? ' drp-paper-drop' : ''}`}
        role="region"
        aria-label="Report page"
        style={{
          '--drp-margin-top': `${page.marginsMm.topMm}mm`,
          '--drp-margin-right': `${page.marginsMm.rightMm}mm`,
          '--drp-margin-bottom': `${page.marginsMm.bottomMm}mm`,
          '--drp-margin-left': `${page.marginsMm.leftMm}mm`,
          ...(zoom === 'fit' ? {} : { zoom: zoom / 100 }),
        } as CSSProperties}
        {...fieldDrop.handlers}
      >
        <div className="drp-paper-band drp-paper-header">
          <input ref={headerRef} className="drp-band-input" aria-label="Page header" placeholder="Click to add a page header" maxLength={200} value={page.header} disabled={!!busy} onChange={event => updatePage({ header: event.target.value })} />
        </div>
        <h1 className="drp-paper-title">{name.trim() || 'Untitled report'}</h1>
        <div className="drp-paper-body" aria-busy={previewing}>{reportBody}</div>
        <div className="drp-paper-band drp-paper-footer">
          <input ref={footerRef} className="drp-band-input" aria-label="Page footer" placeholder="Click to add a page footer" maxLength={200} value={page.footer} disabled={!!busy} onChange={event => updatePage({ footer: event.target.value })} />
          {page.showPageNumber && <span className="drp-page-number">Page 1</span>}
        </div>
        {fieldDrop.over && <div className="drp-paper-drop-overlay" aria-hidden="true">Drop to add a column</div>}
      </div>
    </div>
  </main>;

  const groupsPanel = <fieldset className="drp-settings-group">
    <legend>Grouping and totals</legend>
    {!dimensions.length && <p className="drp-settings-help">Add a row field, such as Region, to group rows.</p>}
    <label className="drp-inline-label">
      Group rows by
      <OptionSelect aria-label="Group rows by" className="drp-input" value={groupField} disabled={!!busy || !canGroupTotals || !dimensions.length} onChange={event => edit(() => setGroupField(event.target.value))}>
        <option value="">No grouping</option>
        {dimensions.map(id => <option value={id} key={id}>{dataset?.fields.find(field => field.id === id)?.label ?? id}</option>)}
      </OptionSelect>
    </label>
    {!canGroupTotals && (
      <p className="drp-settings-help">Grouping totals need the count aggregation to be approved for every average measure. Remove an average or ask a data engineer to enable count.</p>
    )}
    {groupField && canGroupTotals && (
      <div className="drp-check-row">
        <label className="drp-check-label">
          <input type="checkbox" checked={showSubtotals} disabled={!!busy} onChange={event => edit(() => {
            setShowSubtotals(event.target.checked);
            if (!event.target.checked && !showGrandTotal) setGroupField('');
          })} />
          Show subtotals
        </label>
        <label className="drp-check-label">
          <input type="checkbox" checked={showGrandTotal} disabled={!!busy} onChange={event => edit(() => {
            setShowGrandTotal(event.target.checked);
            if (!event.target.checked && !showSubtotals) setGroupField('');
          })} />
          Show grand total
        </label>
      </div>
    )}
    {grouping && <p className="drp-settings-help">Each subtotal uses the same summary as its value column. Totals are hidden when the preview reaches the row limit.</p>}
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

  const datasetPicker = loading ? <Loading label="Loading datasets…" /> : catalogError !== null
    ? <ErrorNotice error={catalogError} retry={() => setRetry(value => value + 1)} />
    : !datasets.length
      ? <div className="drp-empty">
          <h3>No datasets available</h3>
          <p>Your team has not published any datasets yet. Work with a data engineer to approve views.</p>
          <button className="drp-button drp-button-small" onClick={() => setRetry(value => value + 1)}>Refresh datasets</button>
        </div>
      : <>
        <label className="drp-field-label" htmlFor="drp-dataset-select">Published dataset</label>
        <OptionSelect aria-label="Published dataset" id="drp-dataset-select" className="drp-input" value={datasetId} disabled={!!busy || !!saved} onChange={event => selectDataset(event.target.value)}>
          {datasets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </OptionSelect>
        {dataset && <div className="drp-dataset-meta">
          <span className="drp-badge drp-badge-success">Published v{dataset.version}</span>
          <p>{dataset.description}</p>
          <small>{dataset.grain}</small>
        </div>}
      </>;

  const togglePane = (pane: 'filters' | 'visualizations' | 'data') => setCollapsedPanes(current => ({ ...current, [pane]: !current[pane] }));
  const selectedTitle = selectedWidget ? visualTitle(selectedWidget, dataset, widgetResults[selectedWidget.id]) : '';

  function renderDashboardWidget(widget: DashboardWidget, handles: { moveHandle: ReactNode; resizeHandle: ReactNode; dragging: boolean }) {
    const isSelected = selectedWidget?.id === widget.id;
    const res = widgetResults[widget.id];
    const visual = getVisual(widget.type);
    const levels = drillLevelsOf(widget);
    const path = drillPaths[widget.id] ?? [];
    const shown = path.length ? { ...widget, ...drillSpec(widget, path) } : widget;
    const title = visualTitle(widget, dataset, res);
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
              aria-label={`Title of ${title}`}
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
              title="Double-click or press F2 to rename"
              onClick={event => { event.stopPropagation(); setSelectedWidgetId(widget.id); }}
              onDoubleClick={event => { event.stopPropagation(); if (!busy) setEditingTitleId(widget.id); }}
              onKeyDown={event => { if (event.key === 'F2' && !busy) { event.preventDefault(); setEditingTitleId(widget.id); } }}
            >{title}</button>}
            {/* Renaming is one visible click away, not only a double-click people have to know about. */}
            {isSelected && editingTitleId !== widget.id && <button
              type="button"
              className="drp-icon-button drp-icon-button-small drp-widget-rename"
              aria-label={`Rename ${title}`}
              title="Rename (F2)"
              disabled={!!busy}
              onClick={event => { event.stopPropagation(); setEditingTitleId(widget.id); }}
            >✎</button>}
            </span>
            <span className="drp-widget-badge">{visual.label} · {widget.layout.w}/12 cols</span>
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
            { id: 'duplicate', label: 'Duplicate', shortcut: 'Ctrl+D', disabled: !!busy || activeDashboardWidgets.length >= MAX_WIDGETS, onSelect: () => duplicateWidget(widget.id) },
            ...(res && !missing.length && widget.type !== 'table' ? [{ id: 'table', label: tableView ? 'Show as chart' : 'Show as table', onSelect: () => setTableViews(current => ({ ...current, [widget.id]: !current[widget.id] })) }] : []),
            ...(res && !missing.length ? [{ id: 'focus', label: 'Focus mode', onSelect: () => setFocusWidgetId(widget.id) }] : []),
            { id: 'format', label: 'Format visual', onSelect: () => { setSelectedWidgetId(widget.id); setDashboardTab('format'); setCollapsedPanes(current => ({ ...current, visualizations: false })); } },
            { id: 'remove', label: 'Remove', shortcut: 'Del', danger: true, disabled: !!busy || activeDashboardWidgets.length <= 1, onSelect: () => removeWidget(widget.id) },
          ]} />
        </div>
      </div>
      {missing.length ? (
        <div className="drp-visual-setup">
          <VisualIcon type={widget.type} />
          <p>Add a field to <strong>{missing.map(role => role.label).join(' and ')}</strong> to draw this {visual.label.toLowerCase()}.</p>
          <button type="button" className="drp-button drp-button-small" onClick={event => { event.stopPropagation(); setSelectedWidgetId(widget.id); setDashboardTab('build'); setCollapsedPanes(current => ({ ...current, visualizations: false })); }}>Choose fields</button>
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
          dataset={dataset}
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
            columnLabels={columnLabelsFor(shown.query, dataset, widget)}
            title={widget.options?.showTitle === false ? undefined : title}
            activeFilter={previewFilter}
            onSelectDimension={(field, value, grain) => handleVisualSelect(widget, field, value, grain)}
          />
        </div>
      </>) : (
        <Loading label="Loading visual…" />
      )}
      {handles.resizeHandle}
    </section>;
  }

  const dateSlicer = primaryDateField && <div className="drp-date-slicer-bar" role="region" aria-label="Date Range Slicer">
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
          {preset === 'all' ? 'All Time' : preset === '7d' ? 'Last 7 Days' : preset === '30d' ? 'Last 30 Days' : preset === 'month' ? 'This Month' : preset === 'year' ? 'This Year' : 'Custom'}
        </button>
      ))}
    </div>
    {dateSlicerPreset === 'custom' && (
      <div className="drp-date-slicer-inputs">
        <DateField
          aria-label="Start date"
          size="sm"
          value={slicerStartDate}
          max={slicerEndDate || undefined}
          onChange={value => {
            setSlicerStartDate(value);
            triggerDateFilter(slicerField, value, slicerEndDate, 'custom');
          }}
        />
        <span>to</span>
        <DateField
          aria-label="End date"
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
    <div className="drp-bi-ribbon" role="group" aria-label="Dashboard editor toolbar">
      <VisualizationsPane compact disabled={!!busy || !dataset} onAdd={addWidget} />
      <span className="drp-bi-ribbon-divider" aria-hidden="true" />
      <div className="drp-history-buttons" role="group" aria-label="Edit history">
        <IconButton label="Undo" tooltip="Undo (Ctrl+Z)" disabled={!!busy || !dashboardHistory.canUndo} onClick={dashboardHistory.undo}>↶</IconButton>
        <IconButton label="Redo" tooltip="Redo (Ctrl+Y)" disabled={!!busy || !dashboardHistory.canRedo} onClick={dashboardHistory.redo}>↷</IconButton>
      </div>
      <button
        type="button"
        className="drp-button drp-button-small"
        disabled={!!busy || !canPreview}
        onClick={() => void run('preview')}
      >
        {busy === 'preview' ? 'Refreshing…' : '↻ Refresh preview'}
      </button>
      <p className="drp-bi-message" role="status" title={visualMessage || undefined}>{visualMessage}</p>
      <span className="drp-muted drp-bi-count">{activeDashboardWidgets.length} of {MAX_WIDGETS} visuals on {activePage.name}</span>
      <button
        ref={fullScreenButtonRef}
        type="button"
        className="drp-button drp-button-small"
        aria-pressed={fullScreen}
        title={fullScreen ? 'Exit full screen (Esc)' : 'Use the whole window for the editor'}
        onClick={() => setFullScreen(value => !value)}
      >
        {fullScreen ? '⤡ Exit full screen' : '⤢ Full screen'}
      </button>
    </div>

    <div className="drp-bi-body">
      <main className="drp-bi-canvas-area" aria-label="Dashboard canvas">
        <ParameterBar parameters={barParameters} applied={runtimeValues} disabled={!!busy} busy={refreshingWidgets.length > 0} onApply={setRuntimeValues} />
        {previewFilter && (
          <div className="drp-filter-banner" role="status">
            <span className="drp-filter-banner-text">
              Filtered by <strong>{dataset?.fields.find(field => field.id === previewFilter.field)?.label ?? previewFilter.field}: {describeActive(previewFilter)}</strong>
            </span>
            <button
              className="drp-button drp-button-small drp-filter-clear-btn"
              onClick={() => {
                setPreviewFilter(null);
                setWidgetResults(baseWidgetResults.current);
              }}
            >
              Clear filter ✕
            </button>
          </div>
        )}
        <div className="drp-bi-page">
          {busy === 'open' ? <Loading label="Opening saved draft…" />
            : busy === 'preview' ? <Loading label="Preparing your preview…" />
              : error !== null ? <ErrorNotice error={error} />
                : <DashboardCanvas
                  widgets={activeDashboardWidgets}
                  disabled={!!busy}
                  titleOf={widget => visualTitle(widget, dataset, widgetResults[widget.id])}
                  onCommit={commitDashboardLayout}
                  renderWidget={renderDashboardWidget}
                />}
        </div>
        <div className="drp-bi-pages" role="tablist" aria-label="Dashboard pages">
          {pages.map((page, index) => <div key={page.id} className={`drp-bi-page-tab${page.id === activePage.id ? ' active' : ''}`}>
            {renamingPageId === page.id ? <input
              className="drp-input drp-input-compact"
              aria-label={`Name of ${page.name}`}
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
              title="Double-click to rename"
              onClick={() => switchPage(page.id)}
              onDoubleClick={() => setRenamingPageId(page.id)}
            >{page.name}</button>}
            {page.id === activePage.id && renamingPageId !== page.id && <VisualMenu title={page.name} items={[
              { id: 'rename', label: 'Rename', onSelect: () => setRenamingPageId(page.id) },
              { id: 'duplicate', label: 'Duplicate page', disabled: !!busy || pages.length >= MAX_PAGES, onSelect: () => duplicatePage(page.id) },
              { id: 'left', label: 'Move left', disabled: !!busy || index === 0, onSelect: () => movePage(page.id, -1) },
              { id: 'right', label: 'Move right', disabled: !!busy || index === pages.length - 1, onSelect: () => movePage(page.id, 1) },
              { id: 'delete', label: 'Delete page', danger: true, disabled: !!busy || pages.length <= 1, onSelect: () => deletePage(page.id) },
            ]} />}
          </div>)}
          <button type="button" className="drp-icon-button drp-bi-add-page" aria-label="Add page" title="Add page" disabled={!!busy || !dataset || pages.length >= MAX_PAGES} onClick={addPage}>+</button>
        </div>
        <div className="drp-bi-status">
          <span>{dataset?.name ?? 'Select a dataset'}</span>
          <span className="drp-publish-readiness" role="status">
            {!dataset ? 'Select an authorized dataset to begin.' : dirty ? 'Save draft to publish the current configuration.' : saved?.publishedVersion === null ? 'Draft is ready to publish.' : 'Published version is up to date.'}
          </span>
        </div>
        {error instanceof ReportingError && error.code === 'revision_conflict' && saved && (
          <div className="drp-notice drp-notice-error">
            <p>This draft changed elsewhere. Reload its latest revision before continuing.</p>
            <button className="drp-button drp-button-small" onClick={() => void openArtifact(saved.id, kind, false)}>Reload latest revision</button>
          </div>
        )}
        {notice && (
          <div className="drp-notice drp-notice-success" role="status">
            <span>{notice}</span>
            {saved?.publishedVersion !== null && saved && (
              <button className="drp-button drp-button-small" onClick={() => setViewId(saved.id)}>View published →</button>
            )}
          </div>
        )}
      </main>

      <div className="drp-bi-panes">
        <EditorPane title="Filters" className="drp-bi-pane-filters" collapsed={collapsedPanes.filters} onToggle={() => togglePane('filters')}>
          <div className="drp-bi-filter-group">
            <h3>Filters on this visual</h3>
            {selectedWidget ? <FilterListEditor
              label={`Filters on ${selectedTitle}`}
              dataset={dataset}
              filters={selectedWidget.query.filters}
              disabled={!!busy}
              onChange={filters => updateWidget(selectedWidget.id, w => ({ ...w, query: { ...w.query, filters } }))}
            /> : <p className="drp-muted">Select a visual.</p>}
          </div>
          <div className="drp-bi-filter-group">
            <h3>Filters on this page</h3>
            <FilterListEditor
              label={`Filters on ${activePage.name}`}
              dataset={dataset}
              filters={activePage.filters ?? []}
              disabled={!!busy}
              onChange={filters => edit(() => setPages(current => current.map(page => page.id === activePage.id ? { ...page, filters } : page)))}
            />
            {dateSlicer}
          </div>
          <div className="drp-bi-filter-group">
            <h3>Filters on all pages</h3>
            <FilterListEditor label="Filters on all pages" dataset={dataset} filters={reportFilters} disabled={!!busy} onChange={filters => edit(() => setReportFilters(filters))} />
          </div>
          <p className="drp-muted drp-format-note">Click a bar, slice or point to filter the other visuals.</p>
        </EditorPane>

        <EditorPane title="Visualizations" className="drp-bi-pane-visualizations" collapsed={collapsedPanes.visualizations} onToggle={() => togglePane('visualizations')}>
          {selectedWidget ? <div className="drp-inspector-content">
            <div className="drp-visual-inspector-heading">
              <span className="drp-widget-type-icon"><VisualIcon type={selectedWidget.type} /></span>
              <div>
                <strong>{selectedTitle}</strong>
                <small>{getVisual(selectedWidget.type).label} · {activeDashboardWidgets.indexOf(selectedWidget) + 1} of {activeDashboardWidgets.length}</small>
              </div>
            </div>
            {dataset ? (
              <PropertyTabs
                label="Visual properties"
                tabs={[
                  { id: 'build', label: 'Build', badge: missingRoles(selectedWidget).length ? '!' : undefined },
                  { id: 'format', label: 'Format' },
                  { id: 'analytics', label: 'Analytics' },
                ]}
                active={dashboardTab}
                onChange={setDashboardTab}
                panels={{
                  build: <BuildPane
                    widget={selectedWidget}
                    dataset={dataset}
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
                    dataset={dataset}
                  />,
                  analytics: <AnalyticsPane
                    widget={selectedWidget}
                    dataset={dataset}
                    disabled={!!busy}
                    onChange={patch => {
                      setDrillPaths(current => { const next = { ...current }; delete next[selectedWidget.id]; return next; });
                      updateWidget(selectedWidget.id, w => ({ ...w, ...(patch.query ? { query: patch.query } : {}), ...(patch.encoding ? { encoding: patch.encoding } : {}) }));
                    }}
                  />,
                }}
              />
            ) : (
              <p className="drp-muted">Select a dataset to choose fields for this visual.</p>
            )}
          </div> : <div className="drp-empty drp-empty-compact"><p>Click any visual on the canvas to configure it.</p></div>}
        </EditorPane>

        <EditorPane title="Data" className="drp-bi-pane-data" collapsed={collapsedPanes.data} onToggle={() => togglePane('data')}>
          {datasetPicker}
          {dataset && selectedWidget && <FieldExplorer
            dataset={dataset}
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

  return <section ref={rootRef} className={`drp drp-studio drp-studio-${kind}${fullScreen && kind === 'dashboard' ? ' drp-studio-fullscreen' : ''}`}>
    {/* Studio Master Topbar */}
    <header className="drp-studio-topbar">
      <div className="drp-studio-topbar-left">
        <div className="drp-kind-toggle" aria-label="Artifact type">
          <button
            type="button"
            className={kind === 'report' ? 'active' : ''}
            aria-pressed={kind === 'report'}
            disabled={!!busy || !!saved}
            onClick={() => edit(() => setKind('report'))}
          >
            <span className="drp-kind-glyph">▤</span> Report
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
            <span className="drp-kind-glyph">▥</span> Dashboard
          </button>
        </div>

        <div className="drp-studio-title-block">
          <label htmlFor="drp-report-name" className="drp-sr-only">
            {kind === 'report' ? 'REPORT TITLE' : 'DASHBOARD TITLE'}
          </label>
          <input
            ref={titleRef}
            id="drp-report-name"
            title="Rename"
            placeholder={kind === 'report' ? 'Untitled report' : 'Untitled dashboard'}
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
          {kind === 'dashboard' && (result ? (
            <span className="drp-badge drp-badge-success">● Preview active ({result.rows.length} rows)</span>
          ) : (
            <span className="drp-badge">○ Ready</span>
          ))}
          {kind === 'report' && (
            <div className="drp-history-buttons" role="group" aria-label="Edit history">
              <button type="button" className="drp-icon-button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!!busy || !history.canUndo} onClick={history.undo}>↶</button>
              <button type="button" className="drp-icon-button" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!!busy || !history.canRedo} onClick={history.redo}>↷</button>
            </div>
          )}
          <span className={`drp-save-state${saved && dirty ? ' unsaved' : ''}`}>
            {saved ? <><span>Revision {saved.revision}</span>{dirty && <span> · Unsaved changes</span>}</> : 'Not saved yet'}
          </span>
          {kind === 'dashboard' && !showOnboarding && !fullScreen && (
            <button
              type="button"
              className="drp-button-ghost drp-button-small"
              onClick={() => {
                setShowOnboarding(true);
                try { window.localStorage.removeItem(ONBOARDING_KEY); } catch { /* storage unavailable */ }
              }}
              title="Show workflow quick-start guide"
            >
              ✦ Guide
            </button>
          )}
        </div>

        {saved && (
          <button
            type="button"
            className="drp-button drp-button-small"
            disabled={!!busy}
            onClick={resetEditor}
          >
            New report
          </button>
        )}

        <button
          type="button"
          className="drp-button drp-button-small"
          disabled={!canSave}
          title="Save draft (Ctrl+S)"
          onClick={() => void run('save')}
        >
          {busy === 'save' ? 'Saving…' : 'Save draft'}
        </button>

        <button
          type="button"
          className="drp-button drp-button-small drp-button-primary"
          ref={publishButtonRef}
          disabled={!!busy || !saved || dirty}
          onClick={() => { if (kind === 'report') setPublishOpen(true); else void run('publish'); }}
        >
          {busy === 'publish' ? 'Publishing…' : 'Publish report'}
          <span aria-hidden="true">↗</span>
        </button>
      </div>
    </header>

    {/* Product Onboarding Quick-Start Guide (PRD Section 3.6) */}
    {kind === 'report' && <DesignProgress steps={designSteps} completeMessage="Published version is up to date." />}

    {kind === 'dashboard' && showOnboarding && !fullScreen && (
      <div className="drp-onboarding-banner drp-onboarding-compact" role="region" aria-label="Product Onboarding Guide">
        <span className="drp-onboarding-icon" aria-hidden="true">✦</span>
        <strong>Quick start</strong>
        <ol className="drp-onboarding-inline">
          <li title="Curated SQL views and Excel snapshots"><span className="drp-step-badge">1</span>Data source</li>
          <li title="Logical fields without SQL"><span className="drp-step-badge">2</span>Dataset</li>
          <li title="Tables, charts and subtotals"><span className="drp-step-badge">3</span>Report or dashboard</li>
          <li title="Versioned artifact in your apps"><span className="drp-step-badge">4</span>Publish and embed</li>
        </ol>
        <button
          type="button"
          className="drp-button drp-button-small drp-button-primary"
          disabled={!datasets.length || !!busy}
          onClick={handleQuickStartSample}
          title="Loads sample fields and prepares a preview"
        >
          ⚡ Try with sample data
        </button>
        <button
          type="button"
          className="drp-icon-button drp-icon-button-small"
          onClick={() => dismissOnboarding()}
          aria-label="Dismiss quick-start guide"
          title="Dismiss"
        >
          ✕
        </button>
      </div>
    )}

    {kind === 'dashboard' ? dashboardEditor : <div className="drp-workspace-grid drp-workspace-3col">
      {/* ─── COLUMN 1: LEFT SIDEBAR (Field Explorer & Report Tools) ─── */}
      <aside className="drp-builder-panel drp-col-left" aria-label="Field Explorer and Toolbox">
        <div className="drp-panel-section">
          <div className="drp-panel-label">
            <span className="drp-step">01</span>
            <h2>Dataset Explorer</h2>
          </div>
          {datasetPicker}
          {dataset && <FieldExplorer dataset={dataset} dimensions={dimensions} measures={measures} search={fieldSearch} disabled={!!busy} onSearch={setFieldSearch} onToggle={toggleField} />}
        </div>
        <div className="drp-panel-section drp-toolbox-section">
          <div className="drp-panel-label">
            <span className="drp-step">02</span>
            <h2>Report Tools</h2>
          </div>
          <ReportToolsPalette tools={reportTools} />
        </div>
      </aside>

      {reportCanvas}

      {/* ─── COLUMN 3: RIGHT SIDEBAR (Property Inspector) ─── */}
      <aside className="drp-builder-panel drp-col-right" aria-label="Property Inspector">
        <div className="drp-panel-label">
          <span className="drp-step">03</span>
          <h2>Properties</h2>
        </div>
        {reportInspector}
      </aside>
    </div>}

    {/* Saved Library Section */}
    {!(fullScreen && kind === 'dashboard') && <section className="drp-library-section">
      <div className="drp-section-heading drp-section-heading-small">
        <div>
          <span className="drp-eyebrow">PICK UP WHERE YOU LEFT OFF</span>
          <h2>Report library</h2>
        </div>
        <span className="drp-muted">Available in Studio and your host app</span>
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
      return <VisualFocusDialog title={visualTitle(widget, dataset, res)} onClose={() => setFocusWidgetId(null)}>
        <ResultVisual result={res} type={widget.type} options={widget.options} query={widget.query} encoding={widget.encoding} onSelectValues={handlePreviewSlicer} columnLabels={columnLabelsFor(widget.query, dataset, widget)} title={visualTitle(widget, dataset, res)} view={tableViews[widget.id] ? 'table' : 'visual'} height={480} activeFilter={previewFilter} onSelectDimension={handlePreviewSelectDimension} />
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
