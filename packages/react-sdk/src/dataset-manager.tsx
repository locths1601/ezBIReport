import { useEffect, useRef, useState } from 'react';
import { OptionSelect } from './ui';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { Aggregation, ApprovedViewDetails, ApprovedViewSummary, DatasetDraftResponse, DatasetDraftWrite, DiscoveredField, DraftFieldInput, ExcelImportResponse } from '@drp/contracts';
import { ErrorNotice, Loading } from './shared';
import { ExcelSnapshotImporter } from './excel-snapshot-importer';
import { useReportingClient } from './context';

export interface DatasetManagerProps {
  client?: ReportingClient;
  onPublished?: (datasetId: string, version: number) => void;
  /** Approved view to start a new draft from, for example one chosen on the Data sources page. */
  initialApprovedViewId?: string;
}
const emptyDraft = (): DatasetDraftWrite => ({ datasetId: '', approvedViewId: '', name: '', description: '', grain: '', fields: [] });
const fingerprint = (draft: DatasetDraftWrite) => JSON.stringify(draft);
const numeric = (field: DiscoveredField) => field.dataType === 'integer' || field.dataType === 'decimal';
function defaultField(field: DiscoveredField): DraftFieldInput {
  const stem = field.label.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+|_+$/g, '');
  const id = (/^[A-Za-z]/.test(stem) ? stem : `field_${stem}`).slice(0, 50);
  return { sourceFieldId: field.id, id, label: field.label, role: numeric(field) ? 'measure' : 'dimension', allowedAggregations: numeric(field) ? ['sum'] : [], filterable: true, sortable: true };
}

/** Curates metadata only. Physical sources and inferred types remain controlled by the server. */
export function DatasetManager({ client: propClient, onPublished, initialApprovedViewId }: DatasetManagerProps) {
  const client = useReportingClient(propClient);
  const [stateClient, setStateClient] = useState(client);
  const [views, setViews] = useState<ApprovedViewSummary[]>([]);
  const [drafts, setDrafts] = useState<DatasetDraftResponse[]>([]);
  const [draft, setDraft] = useState<DatasetDraftWrite>(emptyDraft);
  const [saved, setSaved] = useState<DatasetDraftResponse | null>(null);
  const [view, setView] = useState<ApprovedViewDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingSelection, setLoadingSelection] = useState(false);
  const [busy, setBusy] = useState<'save' | 'validate' | 'publish' | null>(null);
  const [excelBusy, setExcelBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [pendingView, setPendingView] = useState<string | null>(null);
  /** Excel import is a separate way to start a dataset; it stays folded until asked for. */
  const [showExcel, setShowExcel] = useState(false);
  const generation = useRef(0);
  const selection = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    generation.current += 1; selection.current?.abort(); mutation.current?.abort();
    selection.current = null; mutation.current = null;
    setStateClient(client); setLoading(true); setLoadingSelection(false); setBusy(null); setExcelBusy(false); setError(null); setNotice(''); setBlocked(false); setConflict(false);
    setViews([]); setDrafts([]); setSaved(null); setView(null); setDraft(emptyDraft());
    Promise.all([client.listApprovedViews(controller.signal), client.listDatasetDrafts(controller.signal)]).then(([approved, existing]) => {
      if (!controller.signal.aborted) { setViews(approved); setDrafts(existing); if (initialApprovedViewId && approved.some(item => item.id === initialApprovedViewId)) setPendingView(initialApprovedViewId); }
    }).catch(reason => { if (!controller.signal.aborted) { setError(reason); setBlocked(true); } }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); generation.current += 1; selection.current?.abort(); mutation.current?.abort(); };
  }, [client, retry]);

  useEffect(() => {
    if (!pendingView || loading) return;
    setPendingView(null);
    void chooseView(pendingView);
  });

  function beginSelection() {
    generation.current += 1; selection.current?.abort(); mutation.current?.abort(); mutation.current = null;
    const controller = new AbortController(); selection.current = controller;
    setBusy(null); setError(null); setNotice(''); setConflict(false); setLoadingSelection(true); setView(null); setSaved(null); setDraft(emptyDraft());
    return { controller, current: generation.current };
  }

  function handleFailure(reason: unknown) {
    setError(reason);
    if (reason instanceof ReportingError && [401, 403, 404].includes(reason.status)) {
      setBlocked(true); setView(null); setSaved(null); setDraft(emptyDraft()); setViews([]); setDrafts([]);
    }
    if (reason instanceof ReportingError && reason.status === 409) setConflict(true);
  }

  async function chooseView(id: string) {
    const { controller, current } = beginSelection();
    if (!id) { setLoadingSelection(false); return; }
    try {
      const discovered = await client.getApprovedView(id, controller.signal);
      if (current !== generation.current || controller.signal.aborted) return;
      setView(discovered);
      setDraft({ ...emptyDraft(), approvedViewId: id, name: discovered.name, fields: discovered.fields.map(defaultField) });
    } catch (reason) { if (current === generation.current && !controller.signal.aborted) handleFailure(reason); }
    finally { if (current === generation.current && !controller.signal.aborted) setLoadingSelection(false); }
  }

  async function openDraft(id: string) {
    const { controller, current } = beginSelection();
    try {
      const loaded = await client.getDatasetDraft(id, controller.signal);
      if (current !== generation.current || controller.signal.aborted) return;
      const discovered = await client.getApprovedView(loaded.draft.approvedViewId, controller.signal);
      if (current !== generation.current || controller.signal.aborted) return;
      setSaved(loaded); setDraft(loaded.draft); setView(discovered);
    } catch (reason) { if (current === generation.current && !controller.signal.aborted) handleFailure(reason); }
    finally { if (current === generation.current && !controller.signal.aborted) setLoadingSelection(false); }
  }

  function acceptImportedSnapshot(result: ExcelImportResponse) {
    generation.current += 1; selection.current?.abort(); mutation.current?.abort();
    selection.current = null; mutation.current = null;
    setBusy(null); setLoadingSelection(false); setError(null); setConflict(false); setSaved(null);
    setViews(items => [{ id: result.approvedView.id, name: result.approvedView.name }, ...items.filter(item => item.id !== result.approvedView.id)]);
    setView(result.approvedView);
    setDraft({ ...emptyDraft(), approvedViewId: result.approvedView.id, name: result.approvedView.name, fields: result.approvedView.fields.map(defaultField) });
    setNotice(`Excel snapshot ${result.snapshotId} imported with ${result.rowCount.toLocaleString()} rows. Add a dataset ID and business grain to continue.`);
  }

  const dirty = !saved || fingerprint(saved.draft) !== fingerprint(draft);
  const published = saved?.status === 'Published';
  const disabled = !!busy || excelBusy || loadingSelection || blocked || !!published;
  const readyToSave = !!view && draft.datasetId.trim().length > 0 && draft.fields.every(field => field.id.trim().length > 0 && field.label.trim().length > 0);
  const readyToValidate = !!draft.name.trim() && !!draft.grain.trim() && draft.fields.length > 0 && draft.fields.every(field => /^[A-Za-z][A-Za-z0-9_.-]{0,49}$/.test(field.id)) && new Set(draft.fields.map(field => field.id)).size === draft.fields.length;
  function edit(patch: Partial<DatasetDraftWrite>) { setDraft(value => ({ ...value, ...patch })); setNotice(''); setError(null); }
  function editField(id: string, patch: Partial<DraftFieldInput>) { edit({ fields: draft.fields.map(field => field.sourceFieldId === id ? { ...field, ...patch } : field) }); }
  function toggleField(field: DiscoveredField, included: boolean) { edit({ fields: included ? [...draft.fields, defaultField(field)] : draft.fields.filter(item => item.sourceFieldId !== field.id) }); }

  async function run(action: 'save' | 'validate' | 'publish') {
    if (mutation.current && !mutation.current.signal.aborted) return;
    const controller = new AbortController(); mutation.current = controller;
    const current = generation.current;
    setBusy(action); setError(null); setNotice('');
    try {
      const response = action === 'validate' && saved ? await client.validateDatasetDraft(saved.id, saved.revision, controller.signal)
        : action === 'publish' && saved ? await client.publishDatasetDraft(saved.id, saved.revision, controller.signal)
        : saved ? await client.saveDatasetDraft(saved.id, saved.revision, draft, controller.signal) : await client.createDatasetDraft(draft, controller.signal);
      if (current !== generation.current || controller.signal.aborted) return;
      setSaved(response); setDraft(response.draft); setConflict(false);
      setDrafts(items => [response, ...items.filter(item => item.id !== response.id)]);
      setNotice(action === 'publish' ? `Published dataset version ${response.publishedVersion}. Authorized users can now discover it.` : action === 'validate' ? 'Validation passed. This unchanged draft is ready to publish.' : 'Draft saved. Review the business grain and validate before publishing.');
      if (action === 'publish' && response.publishedVersion !== null) onPublished?.(response.draft.datasetId, response.publishedVersion);
    } catch (reason) { if (current === generation.current && !controller.signal.aborted) handleFailure(reason); }
    finally { if (mutation.current === controller) mutation.current = null; if (current === generation.current && !controller.signal.aborted) setBusy(null); }
  }

  function newDraft(copyPublished = false) {
    generation.current += 1; selection.current?.abort(); mutation.current?.abort(); selection.current = null; mutation.current = null;
    setBusy(null); setLoadingSelection(false); setError(null); setNotice(''); setConflict(false); setSaved(null);
    if (!copyPublished) { setView(null); setDraft(emptyDraft()); setShowExcel(false); }
  }

  if (stateClient !== client || loading) return <div className="drp"><Loading label="Loading dataset management…" /></div>;
  return <section className="drp drp-dataset-manager"><div className="drp-section-heading"><div><span className="drp-eyebrow">DATA ENGINEER WORKSPACE</span><h1>Trusted data starts here.</h1><p>Review approved fields, define their meaning, and publish a curated dataset.</p></div><button className="drp-button" disabled={!!busy || excelBusy || blocked} onClick={() => newDraft()}>+ New dataset</button></div>
    {error !== null && <ErrorNotice error={error} retry={blocked ? () => setRetry(value => value + 1) : undefined} />}
    {blocked ? <div className="drp-empty"><h3>{error instanceof ReportingError && error.status === 501 ? 'Dataset management is not available in this workspace' : 'Dataset management access could not be verified'}</h3><p>{error instanceof ReportingError && error.status === 501 ? 'The Development demo supports reports with sample data. Dataset authoring requires a SQL-backed workspace and Data Engineer access.' : 'Ask your administrator to confirm your Data Engineer access, then retry.'}</p></div> : <div className="drp-manager-grid"><aside className="drp-manager-library"><div className="drp-panel-label"><span className="drp-step">01</span><h2>Dataset drafts</h2></div>{drafts.length ? <div className="drp-draft-list">{drafts.map(item => <button key={item.id} className={`drp-draft-item ${saved?.id === item.id ? 'active' : ''}`} disabled={!!busy} onClick={() => void openDraft(item.id)}><strong>{item.draft.name}</strong><span>{item.status} · Revision {item.revision}{item.publishedVersion !== null ? ` · v${item.publishedVersion}` : ''}</span></button>)}</div> : <div className="drp-empty drp-empty-compact"><h3>No dataset drafts yet</h3><p>Start with an approved view to create your first dataset.</p></div>}</aside>
    <div className="drp-manager-form">{loadingSelection ? <Loading label="Discovering approved fields…" /> : <>
      <div className="drp-manager-form-heading"><div><h2>{published ? 'Published dataset' : saved ? 'Review dataset draft' : 'Create dataset draft'}</h2><p>Choose an approved view, table or stored procedure, then describe its fields for report authors.</p></div><span className={`drp-badge ${published ? 'drp-badge-success' : ''}`}>{saved ? `${saved.status} · Revision ${saved.revision}` : 'New draft'}{saved && dirty ? ' · Unsaved changes' : ''}</span></div>
      <label className="drp-label" htmlFor="drp-approved-view">Approved source object</label><OptionSelect aria-label="Approved source object" id="drp-approved-view" className="drp-input" value={draft.approvedViewId} disabled={disabled || !!saved || excelBusy} onChange={event => void chooseView(event.target.value)}><option value="">Select a view, table or stored procedure</option>{views.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</OptionSelect>
      {!views.length && <div className="drp-empty drp-empty-compact"><h3>No approved source objects</h3><p>Approve a view, table or stored procedure on the Data sources page first.</p></div>}
      {/* Excel import only starts a new dataset from a workbook; once a source object or a draft is open it does not apply. */}
      {!saved && !view && !draft.approvedViewId && (showExcel || excelBusy
        ? <div className="drp-excel-optional">
          <ExcelSnapshotImporter client={client} views={views} disabled={!!busy || blocked} onImported={acceptImportedSnapshot} onBusyChange={setExcelBusy} />
          {!excelBusy && <button type="button" className="drp-link-button" onClick={() => setShowExcel(false)}>Hide Excel import</button>}
        </div>
        : <p className="drp-manager-help drp-excel-entry">Data not in SQL Server yet? <button type="button" className="drp-link-button" disabled={!!busy || blocked} onClick={() => setShowExcel(true)}>Import an Excel workbook instead</button></p>)}
      {view && <><div className="drp-manager-metadata"><div><label className="drp-label" htmlFor="drp-dataset-id">Dataset ID</label><input id="drp-dataset-id" className="drp-input" value={draft.datasetId} maxLength={200} placeholder="sales.orders" disabled={disabled || !!saved} onChange={event => edit({ datasetId: event.target.value })} /></div><div><label className="drp-label" htmlFor="drp-dataset-name">Dataset name</label><input id="drp-dataset-name" className="drp-input" value={draft.name} maxLength={200} disabled={disabled} onChange={event => edit({ name: event.target.value })} /></div><div className="drp-manager-span"><label className="drp-label" htmlFor="drp-dataset-description">Description</label><textarea id="drp-dataset-description" className="drp-input" value={draft.description} maxLength={4000} rows={2} disabled={disabled} onChange={event => edit({ description: event.target.value })} /></div><div className="drp-manager-span"><label className="drp-label" htmlFor="drp-dataset-grain">Business grain</label><input id="drp-dataset-grain" className="drp-input" value={draft.grain} maxLength={200} placeholder="One row per order line" disabled={disabled} onChange={event => edit({ grain: event.target.value })} /><small className="drp-manager-help">Describe what one row represents. Required before validation to prevent incorrect totals.</small></div></div>
      <div className="drp-manager-field-heading"><h3>Review fields</h3><span className="drp-muted">Types are inferred from the approved view and cannot be changed here.</span></div>
      <div className="drp-field-editor">{view.fields.map(source => { const field = draft.fields.find(item => item.sourceFieldId === source.id); const aggregates: Aggregation[] = numeric(source) ? ['sum', 'avg', 'min', 'max', 'count', 'countDistinct'] : ['count', 'countDistinct']; return <section className={`drp-curated-field ${field ? 'selected' : ''}`} key={source.id}><div className="drp-curated-field-header"><label><input type="checkbox" checked={!!field} disabled={disabled} aria-label={`Include ${source.label}`} onChange={event => toggleField(source, event.target.checked)} /><strong>{source.label}</strong></label><span className="drp-badge">{source.dataType}{source.nullable ? ' · Nullable' : ''}</span></div>{field && <><div className="drp-field-properties"><div><label className="drp-label" htmlFor={`drp-field-id-${source.id}`}>Logical field ID</label><input id={`drp-field-id-${source.id}`} className="drp-input" value={field.id} maxLength={50} disabled={disabled} onChange={event => editField(source.id, { id: event.target.value })} /></div><div><label className="drp-label" htmlFor={`drp-field-label-${source.id}`}>Display label</label><input id={`drp-field-label-${source.id}`} className="drp-input" value={field.label} maxLength={200} disabled={disabled} onChange={event => editField(source.id, { label: event.target.value })} /></div><div><label className="drp-label" htmlFor={`drp-field-role-${source.id}`}>Role</label><OptionSelect aria-label={`Role for ${source.label}`} id={`drp-field-role-${source.id}`} className="drp-input" value={field.role} disabled={disabled} onChange={event => editField(source.id, { role: event.target.value as 'dimension' | 'measure' })}><option value="dimension">Dimension</option><option value="measure">Measure</option></OptionSelect></div></div><fieldset className="drp-aggregate-controls" disabled={disabled}><legend>Allowed calculations for {source.label}</legend>{aggregates.map(aggregate => <label key={aggregate}><input type="checkbox" checked={field.allowedAggregations.includes(aggregate)} onChange={event => editField(source.id, { allowedAggregations: event.target.checked ? [...field.allowedAggregations, aggregate] : field.allowedAggregations.filter(item => item !== aggregate) })} />{({ sum: 'Sum', avg: 'Average', min: 'Minimum', max: 'Maximum', count: 'Count', countDistinct: 'Distinct count' })[aggregate]}</label>)}</fieldset><div className="drp-field-flags"><label><input type="checkbox" checked={field.filterable} disabled={disabled} onChange={event => editField(source.id, { filterable: event.target.checked })} />Filterable</label><label><input type="checkbox" checked={field.sortable} disabled={disabled} onChange={event => editField(source.id, { sortable: event.target.checked })} />Sortable</label></div></>}</section>; })}</div>
      {/* ADR-024: parameters of a stored procedure that report viewers may change; the approved value is the default. */}
      {view.parameters && view.parameters.length > 0 && <section className="drp-parameter-editor" aria-labelledby="drp-parameter-heading">
        <div className="drp-manager-field-heading"><h3 id="drp-parameter-heading">Parameters viewers can change</h3><span className="drp-muted">Viewers see one bar with these inputs and can refresh the data with their own values. Unchecked parameters keep the value fixed at approval.</span></div>
        {view.parameters.map(parameter => {
          const chosen = draft.parameters?.find(item => item.name.toLowerCase() === parameter.name.toLowerCase());
          const id = `drp-parameter-label-${parameter.name.slice(1)}`;
          return <div key={parameter.name} className={`drp-parameter-row${chosen ? ' selected' : ''}`}>
            <label className="drp-parameter-toggle"><input type="checkbox" checked={!!chosen} disabled={disabled} aria-label={`Let viewers change ${parameter.name}`}
              onChange={event => edit({ parameters: event.target.checked ? [...(draft.parameters ?? []), { name: parameter.name, label: parameter.name.slice(1) }] : (draft.parameters ?? []).filter(item => item.name.toLowerCase() !== parameter.name.toLowerCase()) })} />
              <strong>{parameter.name}</strong><span className="drp-badge">{parameter.dataType}</span><span className="drp-muted">Default: {parameter.value || '(empty)'}</span></label>
            {chosen && <div><label className="drp-label" htmlFor={id}>Label viewers read</label><input id={id} className="drp-input" value={chosen.label} maxLength={200} disabled={disabled}
              onChange={event => edit({ parameters: (draft.parameters ?? []).map(item => item === chosen ? { ...item, label: event.target.value } : item) })} /></div>}
          </div>;
        })}
      </section>}
      {!draft.grain.trim() && !published && <p className="drp-manager-help">You can save an incomplete draft. Validation requires a name, business grain, and at least one field with a unique logical ID (start with a letter; up to 50 letters, digits, dots, underscores or hyphens).</p>}
      {conflict && <div className="drp-notice drp-notice-error" role="alert"><strong>This draft changed while you were editing.</strong><p>Reload the latest saved revision before trying again. Reloading replaces local changes.</p><button className="drp-button drp-button-small" onClick={() => saved ? void openDraft(saved.id) : setRetry(value => value + 1)}>Reload latest draft</button></div>}
      <div className="drp-manager-actions">{published ? <><span className="drp-manager-help">Published v{saved.publishedVersion} is immutable.</span><button className="drp-button drp-button-primary" onClick={() => newDraft(true)}>Create next version</button></> : <><button className="drp-button" disabled={disabled || conflict || !readyToSave || !dirty} onClick={() => void run('save')}>{busy === 'save' ? 'Saving…' : 'Save dataset draft'}</button><button className="drp-button" disabled={disabled || conflict || !saved || dirty || !readyToValidate || saved.status !== 'Draft'} onClick={() => void run('validate')}>{busy === 'validate' ? 'Validating…' : 'Validate dataset'}</button><button className="drp-button drp-button-primary" disabled={disabled || conflict || !saved || dirty || saved.status !== 'Validated'} onClick={() => void run('publish')}>{busy === 'publish' ? 'Publishing…' : 'Publish dataset'}</button></>}</div></>}
    </>}
    </div></div>}
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
  </section>;
}
