import { useEffect, useMemo, useRef, useState } from 'react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { DataSourceDetails, DataSourceSummary, DataSourceTestResult, SourceObjectType, SourceSecretReference, ViewCandidate } from '@drp/contracts';
import { ErrorNotice, Loading } from './shared';
import { OptionSelect, Toggle } from './ui';
import { DateField } from './ui/date-field';
import { useReportingClient } from './context';

export interface DataSourceManagerProps {
  client?: ReportingClient;
  /** Called with an approved view id when the user starts a dataset from it. */
  onCreateDataset?: (approvedViewId: string) => void;
}

const ALIAS = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const unavailable = (error: unknown) => error instanceof ReportingError && error.status === 501;
const CREDENTIAL_LABEL: Record<DataSourceSummary['credential'], string> = { configured: 'Credential configured', missing: 'Credential missing', notRequired: 'No credential needed' };

/** ADR-023: the database objects a dataset can read from. */
const OBJECT_TYPES: { value: SourceObjectType; label: string; plural: string; hint: string }[] = [
  { value: 'view', label: 'View', plural: 'views', hint: 'Views the reader login can SELECT.' },
  { value: 'table', label: 'Table', plural: 'tables', hint: 'Tables the reader login can SELECT.' },
  { value: 'procedure', label: 'Stored procedure', plural: 'stored procedures', hint: 'Procedures the reader login can EXECUTE. Each query runs the procedure with the fixed values below; any data it changes is rolled back. If SQL Server cannot describe its columns (for example, it uses temporary tables), approving runs it once and rolls back.' }
];
const OBJECT_LABEL: Record<SourceObjectType, string> = { view: 'View', table: 'Table', procedure: 'Stored procedure' };
const PARAMETER_HINT: Record<string, string> = { string: 'Text', integer: 'Whole number', decimal: 'Number, e.g. 1234.5', date: 'Date' };

function kindLabel(source: DataSourceSummary) {
  return source.kind === 'developmentFixture' ? 'Development fixture' : 'SQL Server';
}

function UnavailableNotice({ action }: { action: string }) {
  return <div className="drp-notice" role="status"><strong>{action} is not available in this workspace</strong><p>The Development demo uses in-memory sample data and never opens SQL connections. Use a SQL-backed workspace where your Data Engineer role can manage sources.</p></div>;
}

/**
 * ADR-021: tenant data sources, their approved views and the datasets built on them.
 * Credentials never pass through the browser: connections are registered by alias and a
 * secret reference that the platform operator assigned to this workspace.
 */
export function DataSourceManager({ client: propClient, onCreateDataset }: DataSourceManagerProps) {
  const client = useReportingClient(propClient);
  const [sources, setSources] = useState<DataSourceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [details, setDetails] = useState<DataSourceDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<unknown>(null);
  const [testResult, setTestResult] = useState<DataSourceTestResult | null>(null);
  const [busy, setBusy] = useState<'test' | 'toggle' | 'register' | 'candidates' | 'approve' | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [panel, setPanel] = useState<'register' | 'views' | null>(null);
  const [references, setReferences] = useState<SourceSecretReference[] | null>(null);
  const [alias, setAlias] = useState('');
  const [readerReference, setReaderReference] = useState('');
  const [importReference, setImportReference] = useState('');
  const [candidates, setCandidates] = useState<ViewCandidate[] | null>(null);
  const [candidate, setCandidate] = useState('');
  const [objectType, setObjectType] = useState<SourceObjectType>('view');
  const [parameterValues, setParameterValues] = useState<Record<string, string>>({});
  const [viewName, setViewName] = useState('');
  const [candidateFilter, setCandidateFilter] = useState('');
  const detailsRequest = useRef<AbortController | null>(null);
  const action = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    client.listDataSources(controller.signal).then(items => {
      if (controller.signal.aborted) return;
      setSources(items);
      setSelected(current => current && items.some(item => item.alias === current) ? current : items[0]?.alias ?? null);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [client, retry]);

  useEffect(() => {
    detailsRequest.current?.abort();
    setDetails(null); setDetailsError(null); setTestResult(null); setActionError(null);
    setPanel(current => current === 'views' ? null : current);
    if (!selected) return;
    const controller = new AbortController(); detailsRequest.current = controller;
    setDetailsLoading(true);
    client.getDataSource(selected, controller.signal).then(value => { if (!controller.signal.aborted) setDetails(value); })
      .catch(reason => { if (!controller.signal.aborted) setDetailsError(reason); })
      .finally(() => { if (!controller.signal.aborted) setDetailsLoading(false); });
    return () => controller.abort();
  }, [client, selected, retry]);

  useEffect(() => () => { action.current?.abort(); }, []);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term ? sources.filter(source => [source.alias, source.serverName, source.databaseName].some(value => value.toLowerCase().includes(term))) : sources;
  }, [sources, search]);

  async function run<T>(kind: NonNullable<typeof busy>, work: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    action.current?.abort();
    const controller = new AbortController(); action.current = controller;
    setBusy(kind); setActionError(null); setNotice('');
    try { return await work(controller.signal); }
    catch (reason) { if (!controller.signal.aborted) setActionError(reason); return undefined; }
    finally { if (action.current === controller) { action.current = null; setBusy(null); } }
  }

  function replaceSummary(summary: DataSourceSummary) {
    setSources(items => items.some(item => item.alias === summary.alias) ? items.map(item => item.alias === summary.alias ? summary : item) : [...items, summary].sort((a, b) => a.alias.localeCompare(b.alias)));
    setDetails(current => current && current.source.alias === summary.alias ? { ...current, source: summary } : current);
  }

  async function testConnection() {
    if (!selected) return;
    const result = await run('test', signal => client.testDataSource(selected, signal));
    if (result) setTestResult(result);
  }

  async function toggle(enabled: boolean) {
    if (!selected) return;
    const summary = await run('toggle', signal => client.setDataSourceEnabled(selected, enabled, signal));
    if (summary) { replaceSummary(summary); setNotice(enabled ? `${summary.alias} is enabled. Its datasets are available again.` : `${summary.alias} is disabled. Its datasets are hidden until you enable it.`); }
  }

  async function openRegister() {
    setPanel('register'); setAlias(''); setReaderReference(''); setImportReference(''); setReferences(null);
    const items = await run('register', signal => client.listSourceSecretReferences(signal));
    if (items) setReferences(items);
  }

  async function register() {
    const summary = await run('register', signal => client.registerDataSource({ alias: alias.trim(), secretReference: readerReference, importSecretReference: importReference || null }, signal));
    if (summary) {
      replaceSummary(summary); setSelected(summary.alias); setPanel(null);
      setNotice(`Connection ${summary.alias} registered for ${summary.databaseName} on ${summary.serverName}. Test it, then approve views for dataset authoring.`);
    }
  }

  async function openViews() {
    if (!selected) return;
    setPanel('views'); setCandidates(null); setCandidate(''); setViewName(''); setObjectType('view'); setParameterValues({}); setCandidateFilter('');
    const items = await run('candidates', signal => client.listViewCandidates(selected, signal));
    if (items) setCandidates(items);
  }

  const chosen = candidates?.find(item => JSON.stringify([item.schemaName, item.objectName, item.objectType]) === candidate) ?? null;
  const filterText = candidateFilter.trim().toLowerCase();
  const ofType = (candidates ?? []).filter(item => item.objectType === objectType);
  const shown = filterText ? ofType.filter(item => `${item.schemaName}.${item.objectName}`.toLowerCase().includes(filterText)) : ofType;
  const parametersComplete = !chosen?.parameters || chosen.parameters.every(parameter => (parameterValues[parameter.name] ?? '').trim() !== '');

  async function approve() {
    if (!selected || !chosen) return;
    const request = chosen.objectType === 'procedure'
      ? { schemaName: chosen.schemaName, objectName: chosen.objectName, name: viewName.trim(), objectType: chosen.objectType, parameters: (chosen.parameters ?? []).map(parameter => ({ name: parameter.name, value: (parameterValues[parameter.name] ?? '').trim() })) }
      : { schemaName: chosen.schemaName, objectName: chosen.objectName, name: viewName.trim(), objectType: chosen.objectType };
    const view = await run('approve', signal => client.registerApprovedView(selected, request, signal));
    if (view) {
      setPanel(null);
      const refreshed = await run('approve', signal => client.getDataSource(selected, signal));
      if (refreshed) { setDetails(refreshed); replaceSummary(refreshed.source); }
      setNotice(`${view.name} is approved. You can now create a dataset from it.`);
    }
  }

  const readers = (references ?? []).filter(item => item.kind === 'reader');
  const imports = (references ?? []).filter(item => item.kind === 'import');
  const canRegister = ALIAS.test(alias.trim()) && !!readerReference && !sources.some(source => source.alias === alias.trim());
  const source = details?.source;

  if (loading) return <div className="drp"><Loading label="Loading data sources…" /></div>;
  return <section className="drp drp-dataset-manager drp-source-manager">
    <div className="drp-section-heading"><div><span className="drp-eyebrow">DATA ENGINEER WORKSPACE</span><h1>Data sources</h1><p>Connections are registered by alias. Passwords and connection strings stay on the server.</p></div>
      <div className="drp-source-heading-actions"><button className="drp-button" onClick={() => setRetry(value => value + 1)} disabled={!!busy}>Refresh</button><button className="drp-button drp-button-primary" onClick={() => void openRegister()} disabled={!!busy || error !== null}>+ Register connection</button></div></div>
    {error !== null && <ErrorNotice error={error} retry={() => setRetry(value => value + 1)} />}
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    {panel === 'register' && <section className="drp-source-panel" aria-label="Register a connection">
      <div className="drp-manager-form-heading"><div><h2>Register a connection</h2><p>Server and database are read from the server-side connection. You choose an alias and the credential reference your platform operator assigned to this workspace.</p></div><button className="drp-button drp-button-small" onClick={() => setPanel(null)}>Cancel</button></div>
      {busy === 'register' && references === null ? <Loading label="Loading credential references…" /> : unavailable(actionError) ? <UnavailableNotice action="Registering connections" /> : actionError !== null && references === null ? <ErrorNotice error={actionError} /> : <>
        <div className="drp-manager-metadata">
          <div><label className="drp-label" htmlFor="drp-source-alias">Alias</label><input id="drp-source-alias" className="drp-input" value={alias} maxLength={64} placeholder="sales-primary" onChange={event => setAlias(event.target.value)} /><small className="drp-manager-help">Letters, digits, dots, underscores or hyphens. Reports never show it to customers.</small></div>
          <div><label className="drp-label" htmlFor="drp-source-reader">Reader credential</label><OptionSelect aria-label="Reader credential" id="drp-source-reader" className="drp-input" value={readerReference} onChange={event => setReaderReference(event.target.value)}><option value="">Select a credential reference</option>{readers.map(item => <option key={item.reference} value={item.reference} disabled={item.inUse}>{item.reference}{item.inUse ? ' (in use)' : ''}</option>)}</OptionSelect></div>
          <div className="drp-manager-span"><label className="drp-label" htmlFor="drp-source-import">Excel import credential (optional)</label><OptionSelect aria-label="Excel import credential" id="drp-source-import" className="drp-input" value={importReference} onChange={event => setImportReference(event.target.value)}><option value="">No Excel import</option>{imports.map(item => <option key={item.reference} value={item.reference} disabled={item.inUse}>{item.reference}{item.inUse ? ' (in use)' : ''}</option>)}</OptionSelect><small className="drp-manager-help">A separate writer credential lets Data Engineers import reviewed Excel snapshots into this database.</small></div>
        </div>
        {references !== null && readers.every(item => item.inUse) && <div className="drp-empty drp-empty-compact"><h3>No free credential references</h3><p>Ask your platform operator to add the connection for this workspace to the server's connections file (connections.json). It appears here within seconds, without a restart; you never type the password.</p></div>}
        {actionError !== null && <ErrorNotice error={actionError} />}
        <div className="drp-manager-actions"><button className="drp-button drp-button-primary" disabled={!canRegister || !!busy} onClick={() => void register()}>{busy === 'register' ? 'Registering…' : 'Register connection'}</button></div>
      </>}
    </section>}
    {error === null && <div className="drp-manager-grid">
      <aside className="drp-manager-library"><div className="drp-panel-label"><span className="drp-step">01</span><h2>Connections</h2></div>
        <input className="drp-input drp-source-search" aria-label="Search data sources" placeholder="Search data sources" value={search} onChange={event => setSearch(event.target.value)} />
        {visible.length ? <div className="drp-draft-list">{visible.map(item => <button key={item.alias} className={`drp-draft-item drp-source-item ${selected === item.alias ? 'active' : ''}`} aria-current={selected === item.alias ? 'true' : undefined} onClick={() => setSelected(item.alias)}>
          <strong>{item.alias}</strong><span>{kindLabel(item)} · {item.databaseName}</span>
          <span className="drp-source-badges"><span className={`drp-badge ${item.enabled ? 'drp-badge-success' : ''}`}>{item.enabled ? 'Enabled' : 'Disabled'}</span>{item.credential === 'missing' && <span className="drp-badge drp-badge-warning">Credential missing</span>}</span>
          <span>{item.approvedViewCount} {item.approvedViewCount === 1 ? 'view' : 'views'} · {item.datasetCount} {item.datasetCount === 1 ? 'dataset' : 'datasets'}</span></button>)}</div>
          : <div className="drp-empty drp-empty-compact"><h3>{sources.length ? 'No matching connections' : 'No data sources yet'}</h3><p>{sources.length ? 'Try another alias, server or database name.' : 'Register a connection to start building datasets.'}</p></div>}
      </aside>
      <div className="drp-manager-form">{!selected ? <div className="drp-empty"><h3>Select a connection</h3><p>Its approved views, tables, procedures and datasets appear here.</p></div> : detailsLoading ? <Loading label="Loading connection details…" /> : detailsError !== null ? <ErrorNotice error={detailsError} retry={() => setRetry(value => value + 1)} /> : source && details && <>
        <div className="drp-manager-form-heading"><div><h2>{source.alias}</h2><p>{kindLabel(source)} connection. Datasets query it through a read-only connection.</p></div><span className={`drp-badge ${source.enabled ? 'drp-badge-success' : ''}`}>{source.enabled ? 'Enabled' : 'Disabled'}</span></div>
        <dl className="drp-source-properties">
          <div><dt>Server</dt><dd>{source.serverName}</dd></div>
          <div><dt>Database</dt><dd>{source.databaseName}</dd></div>
          <div><dt>Credential</dt><dd>{CREDENTIAL_LABEL[source.credential]}</dd></div>
          <div><dt>Excel import</dt><dd>{source.excelImportConfigured ? 'Writer configured' : 'Not configured'}</dd></div>
        </dl>
        <div className="drp-source-actions">
          <button className="drp-button" disabled={!!busy} onClick={() => void testConnection()}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button>
          <button className="drp-button" disabled={!!busy || !source.enabled} onClick={() => void openViews()}>Approve a source object</button>
          <Toggle label="Enabled" checked={source.enabled} disabled={!!busy} onChange={checked => void toggle(checked)} />
        </div>
        {testResult && <div className={`drp-notice ${testResult.status === 'healthy' ? 'drp-notice-success' : 'drp-notice-error'}`} role="status"><strong>{testResult.status === 'healthy' ? 'Connection healthy' : 'Connection unavailable'}</strong><p>{testResult.message}</p><small>Checked {new Date(testResult.checkedAt).toLocaleString()}</small></div>}
        {panel !== 'register' && unavailable(actionError) ? <UnavailableNotice action="Changing connections" /> : panel !== 'register' && actionError !== null && <ErrorNotice error={actionError} />}
        {panel === 'views' && <section className="drp-source-panel" aria-label="Approve a source object">
          <div className="drp-manager-form-heading"><div><h3>Approve a source object</h3><p>Choose how datasets read data from this connection. Only objects the connection's reader login can use are listed; the connection itself never reaches the browser.</p></div><button className="drp-button drp-button-small" onClick={() => setPanel(null)}>Cancel</button></div>
          <div className="drp-segmented drp-segmented-compact" role="group" aria-label="Object type">{OBJECT_TYPES.map(type => <button key={type.value} type="button" className={objectType === type.value ? 'active' : ''} aria-pressed={objectType === type.value} onClick={() => { setObjectType(type.value); setCandidate(''); setViewName(''); setParameterValues({}); setCandidateFilter(''); }}>{type.label}</button>)}</div>
          <p className="drp-muted drp-source-type-hint">{OBJECT_TYPES.find(type => type.value === objectType)!.hint}</p>
          {busy === 'candidates' ? <Loading label="Reading objects from the source…" /> : candidates && (ofType.length ? <>
            <input className="drp-input drp-source-candidate-search" type="search" placeholder={`Search ${OBJECT_TYPES.find(type => type.value === objectType)!.plural} (${ofType.length})`} aria-label={`Search ${OBJECT_TYPES.find(type => type.value === objectType)!.plural}`} value={candidateFilter} onChange={event => setCandidateFilter(event.target.value)} />
            {!shown.length && <p className="drp-muted">No {OBJECT_TYPES.find(type => type.value === objectType)!.plural} match “{candidateFilter.trim()}”.</p>}
            <div className="drp-source-candidates" role="radiogroup" aria-label={`Available ${OBJECT_TYPES.find(type => type.value === objectType)!.plural}`}>{shown.map(item => { const key = JSON.stringify([item.schemaName, item.objectName, item.objectType]); return <label key={key} className={`drp-source-candidate ${item.approved ? 'approved' : ''}`}><input type="radio" name="drp-view-candidate" value={key} checked={candidate === key} disabled={item.approved} onChange={() => { setCandidate(key); setViewName(item.objectName); setParameterValues({}); }} /><span><strong>{item.schemaName}.{item.objectName}</strong><small>{item.objectType === 'procedure' && item.columnCount === 0 ? 'Columns are read when approved' : `${item.columnCount} columns`}{item.parameters?.length ? ` · ${item.parameters.length} ${item.parameters.length === 1 ? 'parameter' : 'parameters'}` : ''}{item.approved ? ' · already approved' : ''}</small></span></label>; })}</div>
            {chosen?.parameters && chosen.parameters.length > 0 && <fieldset className="drp-source-parameters"><legend>Parameter values</legend><p className="drp-muted">Every query runs the procedure with these values.</p>{chosen.parameters.map(parameter => { const id = `drp-parameter-${parameter.name.slice(1)}`; return <div key={parameter.name} className="drp-source-parameter"><label className="drp-label" htmlFor={id}>{parameter.name} <small>{PARAMETER_HINT[parameter.dataType]}</small></label>{parameter.dataType === 'date'
              ? <DateField id={id} value={parameterValues[parameter.name] ?? ''} onChange={value => setParameterValues(values => ({ ...values, [parameter.name]: value }))} />
              : <input id={id} className="drp-input" type="text" inputMode={parameter.dataType === 'integer' || parameter.dataType === 'decimal' ? 'decimal' : undefined} maxLength={4000} value={parameterValues[parameter.name] ?? ''} onChange={event => setParameterValues(values => ({ ...values, [parameter.name]: event.target.value }))} />}</div>; })}</fieldset>}
            <label className="drp-label" htmlFor="drp-view-name">Display name</label><input id="drp-view-name" className="drp-input" value={viewName} maxLength={200} disabled={!candidate} onChange={event => setViewName(event.target.value)} />
            <div className="drp-manager-actions"><button className="drp-button drp-button-primary" disabled={!chosen || !viewName.trim() || !parametersComplete || !!busy} onClick={() => void approve()}>{busy === 'approve' ? 'Approving…' : `Approve ${OBJECT_LABEL[objectType].toLowerCase()}`}</button></div>
          </> : <div className="drp-empty drp-empty-compact"><h3>No {OBJECT_TYPES.find(type => type.value === objectType)!.plural} available</h3><p>Ask the database owner to grant the connection's reader login {objectType === 'procedure' ? 'EXECUTE' : 'SELECT'} on the {OBJECT_TYPES.find(type => type.value === objectType)!.plural} you want to report on.</p></div>)}
        </section>}
        <div className="drp-manager-field-heading"><h3>Approved source objects and datasets</h3><span className="drp-muted">{details.views.length} {details.views.length === 1 ? 'object' : 'objects'}</span></div>
        {details.views.length ? <div className="drp-source-views">{details.views.map(view => <section key={view.id} className="drp-source-view" aria-label={view.name}>
          <div className="drp-source-view-header"><div><strong>{view.name}</strong><small>{view.schemaName}.{view.objectName}</small></div>{view.origin === 'excelSnapshot' ? <span className="drp-badge">Excel snapshot</span> : <span className="drp-badge drp-source-type-badge">{OBJECT_LABEL[view.objectType] ?? 'View'}</span>}{onCreateDataset && <button className="drp-button drp-button-small" onClick={() => onCreateDataset(view.id)}>New dataset from this object</button>}</div>
          {view.datasets.length ? <table className="drp-source-datasets"><thead><tr><th scope="col">Dataset</th><th scope="col">ID</th><th scope="col">Status</th><th scope="col">Version</th></tr></thead><tbody>{view.datasets.map(dataset => <tr key={dataset.draftId ?? dataset.datasetId}><td>{dataset.name || 'Untitled draft'}</td><td><code>{dataset.datasetId}</code></td><td><span className={`drp-badge ${dataset.status === 'Published' ? 'drp-badge-success' : ''}`}>{dataset.status}</span></td><td>{dataset.publishedVersion ? `v${dataset.publishedVersion}` : '—'}</td></tr>)}</tbody></table>
            : <p className="drp-muted drp-source-no-datasets">No datasets use this {view.objectType === 'procedure' ? 'procedure' : view.objectType === 'table' ? 'table' : 'view'} yet.</p>}
        </section>)}</div> : <div className="drp-empty drp-empty-compact"><h3>No approved source objects</h3><p>Approve a view, table or stored procedure from this connection to start a dataset.</p></div>}
      </>}</div>
    </div>}
  </section>;
}
