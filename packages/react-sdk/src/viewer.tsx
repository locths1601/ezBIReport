import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ExportFormat, ExportOptions, ArtifactResponse, ParameterValue, QueryResult, DatasetDefinition, Scalar, TimeGrain } from '@drp/contracts';
import type { ReportingClient } from '@drp/client';
import { ErrorNotice, Loading, ResultVisual, chartHeightForRows, describeActive, filtersFromActive, type ActiveFilter } from './shared';
import { ParameterBar, parameterValuesFor, parametersOf, type ParameterValues } from './parameter-bar';
import { DRILL_BAR_HEIGHT, DrillControls, FilterSummary, drillLevelsOf, drillSpec } from './visuals/analysis';
import { bodyHeightForRows, gridItemStyle, normalizeWidgets, ROW_HEIGHT, GRID_GAP } from './visuals/layout';
import { columnLabelsFor, dashboardWidgetsOf, visualTitle } from './visuals/registry';
import { VisualFocusDialog, VisualHeaderActions } from './visuals/visual-designer';
import { ReportTable } from './report-table';
import { useReportingClient } from './context';
import { captureForPdf } from './snapshot';
import { useT } from './i18n/core';
import { viewerMessages } from './i18n/messages/viewer';

export interface ReportViewerProps {
  client?: ReportingClient;
  artifactId?: string;
  reportId?: string;
  onBack?: () => void;
  /** Text of the back button. Default "Back to workspace". */
  backLabel?: string;
  /** ADR-028: false hides the export buttons (an embed link without export). Default true. */
  allowExport?: boolean;
  /** ADR-028: fields the host fixed for this view. Clicks on them do not cross-filter; the server enforces the lock. */
  lockedFields?: readonly string[];
  /** ADR-028: procedure parameters the host fixed for this view. They are not offered to the viewer. */
  lockedParameters?: readonly string[];
  /** ADR-029: false hides every parameter control (a public view runs with the published defaults). Default true. */
  allowParameters?: boolean;
  /** ADR-029: fields a viewer may filter by clicking; clicks on other fields do nothing. Default: all. */
  filterableFields?: readonly string[];
  /** Optional toolbar actions placed opposite the Back button above the viewer sheet. */
  topActions?: ReactNode;
  /** Optional expandable panel placed right under the top navigation bar (excluded from PDF capture). */
  topPanel?: ReactNode;
}

export interface DashboardViewerProps {
  client?: ReportingClient;
  dashboardId?: string;
  artifactId?: string;
  onBack?: () => void;
}

export function DashboardViewer({ client, dashboardId, artifactId, onBack }: DashboardViewerProps) {
  const id = dashboardId ?? artifactId ?? '';
  return <ReportViewer client={client} artifactId={id} onBack={onBack} />;
}

/** The widgets of the shown page (v2), or all widgets (v1). */
function pageWidgets(definition: ArtifactResponse['definition'], pageId: string | null) {
  if (definition.kind !== 'dashboard') return [];
  if (definition.schemaVersion === 1) return dashboardWidgetsOf(definition);
  const page = definition.pages.find(item => item.id === pageId) ?? definition.pages[0]!;
  return dashboardWidgetsOf({ ...definition, pages: [page] });
}

const NONE: readonly string[] = [];

export function ReportViewer({ client: propClient, artifactId: propArtifactId, reportId, onBack, backLabel: propBackLabel, allowExport = true, lockedFields = NONE, lockedParameters = NONE, allowParameters = true, filterableFields, topActions, topPanel }: ReportViewerProps) {
  const artifactId = reportId ?? propArtifactId ?? '';
  const client = useReportingClient(propClient);
  const t = useT(viewerMessages);
  const backLabel = propBackLabel ?? t('backToWorkspace');

  const [snapshot, setSnapshot] = useState<{
    artifactId: string;
    client: ReportingClient;
    artifact: ArtifactResponse;
    baseResults: Record<string, QueryResult>;
    datasets: DatasetDefinition[];
  } | null>(null);
  const [results, setResults] = useState<Record<string, QueryResult>>({});
  const [activeFilter, setActiveFilter] = useState<ActiveFilter | null>(null);
  const [filterLoading, setFilterLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [exportError, setExportError] = useState<{ reason: unknown; format: ExportFormat } | null>(null);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [retry, setRetry] = useState(0);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [drillPaths, setDrillPaths] = useState<Record<string, Scalar[]>>({});
  const [drillModes, setDrillModes] = useState<Record<string, boolean>>({});
  const [tableViews, setTableViews] = useState<Record<string, boolean>>({});
  const [focusId, setFocusId] = useState<string | null>(null);

  const filterGeneration = useRef(0);
  /** ADR-025: the part of the page a dashboard PDF shows. */
  const captureRef = useRef<HTMLDivElement | null>(null);
  const activeAbort = useRef<AbortController | null>(null);
  /** ADR-024: the parameter values this viewer chose; null uses the defaults. Never saved. */
  const [runtimeValues, setRuntimeValues] = useState<ParameterValues | null>(null);
  const [parameterError, setParameterError] = useState<unknown>(null);
  const [refreshingParameters, setRefreshingParameters] = useState(false);
  const parameterGeneration = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(null);
    setResults({});
    setActiveFilter(null);
    setTableViews({});
    setFocusId(null);
    setActivePageId(null);
    setDrillPaths({});
    setDrillModes({});
    setError(null);
    setExportError(null);
    setRuntimeValues(null);
    setParameterError(null);
    setLoading(true);

    (async () => {
      const artifact = await client.getPublishedArtifact(artifactId, controller.signal);
      if (controller.signal.aborted) return;
      if (artifact.publishedVersion === null) throw new Error(t('notPublished'));
      const expectedPublishedVersion = artifact.publishedVersion;
      const components = artifact.definition.kind === 'report' ? artifact.definition.components : dashboardWidgetsOf(artifact.definition);
      // Only the datasets this artifact uses (labels and parameters). An embed token may read nothing else (ADR-028).
      const datasetIds = [...new Set(components.map(component => component.query.datasetId))];
      const datasets = (await Promise.all(datasetIds.map(id => client.getDataset(id, controller.signal).catch(() => null))))
        .filter((item): item is DatasetDefinition => item !== null);
      const entries = await Promise.all(components.map(async component => [
        component.id,
        await client.executeArtifact(artifactId, component.id, expectedPublishedVersion, controller.signal),
      ] as const));

      if (!controller.signal.aborted) {
        const base = Object.fromEntries(entries);
        setSnapshot({ artifactId, client, artifact, baseResults: base, datasets });
        setResults(base);
      }
    })().catch(reason => { if (!controller.signal.aborted) setError(reason); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });

    return () => controller.abort();
  }, [client, artifactId, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentSnapshot = snapshot?.artifactId === artifactId && snapshot.client === client ? snapshot : null;

  // Cross-filters and drill paths re-run the affected widgets; stale responses are dropped.
  useEffect(() => {
    if (!currentSnapshot) return;
    const def = currentSnapshot.artifact.definition;
    if (def.kind !== 'dashboard') return;
    const drilled = Object.keys(drillPaths).filter(id => drillPaths[id]!.length > 0);
    if (!activeFilter && !drilled.length) {
      if (activeAbort.current) activeAbort.current.abort();
      setResults(currentSnapshot.baseResults);
      setFilterLoading(false);
      return;
    }

    if (activeAbort.current) activeAbort.current.abort();
    const controller = new AbortController();
    activeAbort.current = controller;
    const currentGen = ++filterGeneration.current;
    setFilterLoading(true);

    (async () => {
      const widgets = dashboardWidgetsOf(def);
      const expectedPublishedVersion = currentSnapshot.artifact.publishedVersion!;
      const entries = await Promise.all(widgets.map(async widget => {
        const ds = currentSnapshot.datasets.find(d => d.id === widget.query.datasetId);
        // A slicer keeps listing every value of its own field.
        const isSource = activeFilter !== null && widget.type === 'slicer' && widget.query.dimensions.includes(activeFilter.field);
        const isCompatible = activeFilter !== null && !isSource && (widget.query.dimensions.includes(activeFilter.field) ||
          Boolean(ds?.fields.some(f => f.id === activeFilter.field && f.filterable)));
        const path = drillPaths[widget.id] ?? [];
        if (!isCompatible && !path.length) return [widget.id, currentSnapshot.baseResults[widget.id]!] as const;
        try {
          const filters = isCompatible ? filtersFromActive(activeFilter!) : [];
          const values = parameterValuesFor(ds, runtimeValues);
          // Trailing arguments are passed only when used, so the request stays exactly as before without parameters.
          const filteredResult = values
            ? await client.executeArtifact(artifactId, widget.id, expectedPublishedVersion, filters, controller.signal, path.length ? { path } : undefined, values)
            : path.length
              ? await client.executeArtifact(artifactId, widget.id, expectedPublishedVersion, filters, controller.signal, { path })
              : await client.executeArtifact(artifactId, widget.id, expectedPublishedVersion, filters, controller.signal);
          return [widget.id, filteredResult] as const;
        } catch {
          // If execution fails or is unauthorized, preserve base result
          return [widget.id, currentSnapshot.baseResults[widget.id]!] as const;
        }
      }));

      if (currentGen === filterGeneration.current && !controller.signal.aborted) {
        setResults(Object.fromEntries(entries));
      }
    })()
      .catch(() => { /* handled or aborted */ })
      .finally(() => {
        if (currentGen === filterGeneration.current && !controller.signal.aborted) {
          setFilterLoading(false);
        }
      });

    return () => controller.abort();
  }, [activeFilter, drillPaths, currentSnapshot, artifactId, client, runtimeValues]);

  /**
   * ADR-024: re-runs every visual with the chosen parameter values (or the defaults) and makes them the new
   * base results. Cross-filters and drill paths belong to the old data, so they are cleared.
   */
  const applyParameters = (values: ParameterValues | null) => {
    if (!currentSnapshot || currentSnapshot.artifact.publishedVersion === null) return;
    const snapshotNow = currentSnapshot;
    const generation = ++parameterGeneration.current;
    const controller = new AbortController();
    setRefreshingParameters(true);
    setParameterError(null);
    const definition = snapshotNow.artifact.definition;
    const components = definition.kind === 'report' ? definition.components : dashboardWidgetsOf(definition);
    Promise.all(components.map(async component => [
      component.id,
      await client.executeArtifact(artifactId, component.id, snapshotNow.artifact.publishedVersion!, undefined, controller.signal, undefined,
        parameterValuesFor(snapshotNow.datasets.find(item => item.id === component.query.datasetId), values)),
    ] as const)).then(entries => {
      if (generation !== parameterGeneration.current) return;
      const base = Object.fromEntries(entries);
      setActiveFilter(null);
      setDrillPaths({});
      setRuntimeValues(values);
      setSnapshot(current => current && current.artifactId === snapshotNow.artifactId ? { ...current, baseResults: base } : current);
      setResults(base);
    }).catch(reason => { if (generation === parameterGeneration.current) setParameterError(reason); })
      .finally(() => { if (generation === parameterGeneration.current) setRefreshingParameters(false); });
  };

  const handleSelectValues = (field: string, values: Scalar[]) => {
    if (lockedFields.includes(field) || (filterableFields && !filterableFields.includes(field))) return;
    setActiveFilter(values.length ? { field, value: values[0]!, values } : null);
  };

  const handleSelectDimension = (field: string, value: Scalar, grain?: TimeGrain) => {
    if (lockedFields.includes(field) || (filterableFields && !filterableFields.includes(field))) return;
    if (activeFilter && activeFilter.field === field && !activeFilter.values && activeFilter.value === value && activeFilter.grain === grain) {
      setActiveFilter(null);
    } else {
      setActiveFilter(grain ? { field, value, grain } : { field, value });
    }
  };

  /** A click drills down when the widget's drill mode is on, otherwise it cross-filters. */
  const handleVisualSelect = (widgetId: string, levels: number, field: string, value: Scalar, grain?: TimeGrain) => {
    const path = drillPaths[widgetId] ?? [];
    if (drillModes[widgetId] && path.length < levels - 1) {
      setDrillPaths(current => ({ ...current, [widgetId]: [...path, value] }));
      if (path.length + 1 >= levels - 1) setDrillModes(current => ({ ...current, [widgetId]: false }));
      return;
    }
    handleSelectDimension(field, value, grain);
  };

  const drillUp = (widgetId: string) => setDrillPaths(current => {
    const path = current[widgetId] ?? [];
    const next = { ...current };
    if (path.length > 1) next[widgetId] = path.slice(0, -1);
    else delete next[widgetId];
    return next;
  });

  const exportReport = async (format: ExportFormat) => {
    if (!currentSnapshot || currentSnapshot.artifact.publishedVersion === null) return;
    setExporting(format);
    setExportError(null);
    try {
      // ADR-025: export what the viewer is looking at: chosen parameters, the active cross-filter and page,
      // and for a dashboard PDF a picture of the page.
      const definition = currentSnapshot.artifact.definition;
      const datasetIds = [...new Set((definition.kind === 'report' ? definition.components : dashboardWidgetsOf(definition)).map(item => item.query.datasetId))];
      const parameters = new Map<string, ParameterValue>();
      for (const datasetId of datasetIds)
        for (const value of parameterValuesFor(currentSnapshot.datasets.find(item => item.id === datasetId), runtimeValues) ?? []) parameters.set(value.name, value);
      const options: ExportOptions = { ...(parameters.size ? { parameters: [...parameters.values()] } : {}) };
      if (definition.kind === 'dashboard') {
        if (activeFilter) options.filters = filtersFromActive(activeFilter);
        if (definition.schemaVersion === 2) options.pageId = (definition.pages.find(item => item.id === activePageId) ?? definition.pages[0]!).id;
        if (format === 'pdf') {
          if (!captureRef.current) throw new Error(t('dashboardNotOnScreen'));
          options.snapshot = await captureForPdf(captureRef.current, { locale: t.locale });
        }
      }
      const blob = Object.keys(options).length
        ? await client.exportArtifact(artifactId, format, currentSnapshot.artifact.publishedVersion, undefined, options)
        : await client.exportArtifact(artifactId, format, currentSnapshot.artifact.publishedVersion);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const name = currentSnapshot.artifact.definition.name
        .replace(/[^a-zA-Z0-9_-]/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 60) || 'report';
      link.href = url;
      link.download = `${name}.${format}`;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setExportError({ reason, format });
    } finally {
      setExporting(null);
    }
  };

  return <section className="drp-viewer">
    {(onBack || topActions) && <div className="drp-viewer-topbar">
      {onBack ? <button className="drp-back" onClick={onBack}>← {backLabel}</button> : <span />}
      {topActions}
    </div>}
    {topPanel}
    {loading || (!currentSnapshot && !error) ? <Loading label={t('opening')} /> : error
      ? <ErrorNotice error={error} retry={() => setRetry(value => value + 1)} />
      : currentSnapshot && <>
        <div ref={captureRef} className="drp-capture-area">
        <div className="drp-section-heading">
          <div>
            <span className="drp-eyebrow">{currentSnapshot.artifact.definition.kind === 'dashboard' ? t('publishedDashboard') : t('publishedReport')}</span>
            <h1>{currentSnapshot.artifact.definition.name}</h1>
          </div>
          <div className="drp-heading-actions">
            <span className="drp-badge drp-badge-success">{t('version', { version: String(currentSnapshot.artifact.publishedVersion) })}</span>
            {allowExport && <>
            <button className="drp-button drp-button-small" disabled={exporting !== null || refreshingParameters || filterLoading}
              title={currentSnapshot.artifact.definition.kind === 'dashboard' ? t('pdfTitleDashboard') : t('pdfTitleReport')}
              onClick={() => void exportReport('pdf')}>{exporting === 'pdf' ? t('preparingPdf') : t('exportPdf')}</button>
            <button className="drp-button drp-button-small" disabled={exporting !== null || refreshingParameters || filterLoading}
              title={currentSnapshot.artifact.definition.kind === 'dashboard' ? t('excelTitleDashboard') : t('excelTitleReport')}
              onClick={() => void exportReport('xlsx')}>{exporting === 'xlsx' ? t('preparingExcel') : t('exportExcel')}</button>
            </>}
          </div>
        </div>
        {exportError && <ErrorNotice error={exportError.reason} retry={() => void exportReport(exportError.format)} />}
        {lockedFields.length > 0 && !filterLoading && !refreshingParameters && Object.keys(results).length > 0 && Object.values(results).every(item => item.rows.length === 0)
          && <div className="drp-notice" role="status"><strong>{t('lockedEmptyTitle')}</strong>
            <p>{runtimeValues ? t('lockedEmptyParams') : t('lockedEmpty')}</p></div>}
        {allowParameters && <ParameterBar
          parameters={parametersOf([...new Set((currentSnapshot.artifact.definition.kind === 'report' ? currentSnapshot.artifact.definition.components : dashboardWidgetsOf(currentSnapshot.artifact.definition)).map(component => component.query.datasetId))].map(id => currentSnapshot.datasets.find(item => item.id === id)))
            .filter(parameter => !lockedParameters.some(name => name.toLowerCase() === parameter.name.toLowerCase()))}
          applied={runtimeValues} busy={refreshingParameters} onApply={applyParameters} />}
        {parameterError !== null && <ErrorNotice error={parameterError} />}
        {currentSnapshot.artifact.definition.kind === 'report' && currentSnapshot.artifact.definition.schemaVersion === 2
          ? <div className={`drp-published-page drp-published-page-${currentSnapshot.artifact.definition.page.orientation}`}
            style={{ padding: `${currentSnapshot.artifact.definition.page.marginsMm.topMm}mm ${currentSnapshot.artifact.definition.page.marginsMm.rightMm}mm ${currentSnapshot.artifact.definition.page.marginsMm.bottomMm}mm ${currentSnapshot.artifact.definition.page.marginsMm.leftMm}mm` }}>
            <div className="drp-published-header">{currentSnapshot.artifact.definition.page.header}</div>
            {currentSnapshot.artifact.definition.components.map(component => <ReportTable key={component.id}
              result={results[component.id] ?? currentSnapshot.baseResults[component.id]!} dataset={currentSnapshot.datasets.find(item => item.id === component.query.datasetId) ?? { fields: [] }} measures={component.query.measures}
              formats={currentSnapshot.artifact.definition.kind === 'report' && currentSnapshot.artifact.definition.schemaVersion === 2 ? currentSnapshot.artifact.definition.formats : []}
              grouping={currentSnapshot.artifact.definition.kind === 'report' && currentSnapshot.artifact.definition.schemaVersion === 2 ? currentSnapshot.artifact.definition.grouping : undefined} />)}
            <div className="drp-published-footer"><span>{currentSnapshot.artifact.definition.page.footer}</span>{currentSnapshot.artifact.definition.page.showPageNumber && <span>{t('pageOne')}</span>}</div>
          </div>
          : <>
            {currentSnapshot.artifact.definition.kind === 'dashboard' && activeFilter && (
              <div className="drp-filter-banner" role="status">
                <span className="drp-filter-banner-text">
                  {t('filteredBy')} <strong>{currentSnapshot.datasets.flatMap(item => item.fields).find(field => field.id === activeFilter.field)?.label ?? activeFilter.field}: {describeActive(activeFilter)}</strong>
                  {filterLoading && <span className="drp-filter-spinner">{t('updating')}</span>}
                </span>
                <button
                  className="drp-button drp-button-small drp-filter-clear-btn"
                  onClick={() => setActiveFilter(null)}
                >
                  {t('clearFilter')}
                </button>
              </div>
            )}
            {currentSnapshot.artifact.definition.kind === 'dashboard' && currentSnapshot.artifact.definition.schemaVersion === 2 && (() => {
              const def = currentSnapshot.artifact.definition;
              const page = def.pages.find(item => item.id === activePageId) ?? def.pages[0]!;
              const dataset = currentSnapshot.datasets.find(item => item.id === page.widgets[0]?.query.datasetId);
              const applied = [...(def.filters ?? []), ...(page.filters ?? [])];
              return <>
                {def.pages.length > 1 && <div className="drp-bi-pages drp-bi-pages-viewer" role="tablist" aria-label={t('dashboardPages')}>
                  {def.pages.map(item => <div key={item.id} className={`drp-bi-page-tab${item.id === page.id ? ' active' : ''}`}>
                    <button type="button" role="tab" aria-selected={item.id === page.id} onClick={() => { setActivePageId(item.id); setActiveFilter(null); setDrillPaths({}); }}>{item.name}</button>
                  </div>)}
                </div>}
                {applied.length > 0 && <div className="drp-applied-filters" role="note" aria-label={t('pageFilters')}>
                  <strong>{t('filters')}</strong><FilterSummary filters={applied} dataset={dataset} />
                </div>}
              </>;
            })()}
            <div
              className={currentSnapshot.artifact.definition.kind === 'dashboard' ? 'drp-bi-grid drp-bi-grid-viewer' : 'drp-report-page'}
              style={currentSnapshot.artifact.definition.kind === 'dashboard' ? { '--drp-row-height': `${ROW_HEIGHT}px`, '--drp-grid-gap': `${GRID_GAP}px` } as CSSProperties : undefined}
            >
              {(currentSnapshot.artifact.definition.kind === 'report' ? currentSnapshot.artifact.definition.components : normalizeWidgets(pageWidgets(currentSnapshot.artifact.definition, activePageId)))
                .map(component => {
                  const layout = 'layout' in component ? component.layout : undefined;
                  const options = 'options' in component ? component.options : undefined;
                  const res = results[component.id] ?? currentSnapshot.baseResults[component.id];
                  if (!res) return null;
                  const isDashboard = currentSnapshot.artifact.definition.kind === 'dashboard';
                  const dataset = currentSnapshot.datasets.find(item => item.id === component.query.datasetId);
                  const title = visualTitle(component, dataset, res, t.locale);
                  const widget = 'layout' in component ? component : undefined;
                  const levels = widget ? drillLevelsOf(widget).length : 0;
                  const path = widget ? drillPaths[component.id] ?? [] : [];
                  const shown = widget && path.length ? drillSpec(widget, path) : undefined;
                  const encoding = shown?.encoding ?? ('encoding' in component ? component.encoding : undefined);
                  const showTitle = options?.showTitle !== false;
                  return (
                    <section
                      className={`drp-visual drp-visual-${component.type}${layout ? ' drp-bi-cell' : ''}`}
                      key={component.id}
                      aria-label={isDashboard ? title : undefined}
                      style={layout ? gridItemStyle(layout) : undefined}
                    >
                      {isDashboard && <header className="drp-visual-header">
                        <h3 className={`drp-visual-title${showTitle ? '' : ' drp-sr-only'}`}>{title}</h3>
                        <VisualHeaderActions
                          title={title}
                          tableView={Boolean(tableViews[component.id])}
                          canToggle={component.type !== 'table'}
                          onToggleTable={() => setTableViews(current => ({ ...current, [component.id]: !current[component.id] }))}
                          onFocus={() => setFocusId(component.id)}
                        />
                      </header>}
                      {widget && levels >= 2 && <DrillControls
                        title={title}
                        levels={drillLevelsOf(widget)}
                        path={path}
                        drillMode={Boolean(drillModes[component.id])}
                        dataset={dataset}
                        onUp={() => drillUp(component.id)}
                        onToggleMode={() => setDrillModes(current => ({ ...current, [component.id]: !current[component.id] }))}
                      />}
                      <ResultVisual
                        result={res}
                        type={component.type}
                        options={options}
                        query={shown?.query ?? component.query}
                        view={tableViews[component.id] ? 'table' : 'visual'}
                        height={layout ? bodyHeightForRows(layout.h) - (levels >= 2 ? DRILL_BAR_HEIGHT : 0) : chartHeightForRows(undefined)}
                        columnLabels={columnLabelsFor(component.query, dataset, component, t.locale)}
                        title={isDashboard && showTitle ? title : undefined}
                        encoding={encoding}
                        onSelectValues={isDashboard ? handleSelectValues : undefined}
                        activeFilter={isDashboard ? activeFilter : null}
                        onSelectDimension={isDashboard ? (field, value, grain) => handleVisualSelect(component.id, levels, field, value, grain) : undefined}
                      />
                    </section>
                  );
                })}
            </div>
            {focusId && currentSnapshot.artifact.definition.kind === 'dashboard' && (() => {
              const widget = dashboardWidgetsOf(currentSnapshot.artifact.definition).find(item => item.id === focusId);
              const res = widget ? results[widget.id] ?? currentSnapshot.baseResults[widget.id] : undefined;
              if (!widget || !res) return null;
              const dataset = currentSnapshot.datasets.find(item => item.id === widget.query.datasetId);
              return <VisualFocusDialog title={visualTitle(widget, dataset, res, t.locale)} onClose={() => setFocusId(null)}>
                <ResultVisual result={res} type={widget.type} options={widget.options} query={widget.query} encoding={widget.encoding} onSelectValues={handleSelectValues} columnLabels={columnLabelsFor(widget.query, dataset, widget, t.locale)} title={visualTitle(widget, dataset, res, t.locale)} view={tableViews[widget.id] ? 'table' : 'visual'} height={480} activeFilter={activeFilter} onSelectDimension={handleSelectDimension} />
              </VisualFocusDialog>;
            })()}
          </>}
        </div>
      </>}
  </section>;
}
