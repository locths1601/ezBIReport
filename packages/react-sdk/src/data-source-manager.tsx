import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type {
  DataSourceAccess, DataSourceActivity, DataSourceDetails, DataSourceGrantAccess, DataSourceSummary, DataSourceTestResult,
  DataSourceView, SourceObjectType, SourceSecretReference, UpdateDataSourceRequest, ViewCandidate
} from '@drp/contracts';
import { ErrorNotice, Loading } from './shared';
import { OptionSelect, Select, Toggle } from './ui';
import { DateField, formatDate } from './ui/date-field';
import { useReportingClient } from './context';
import { useT, type MessageKey, type Translate } from './i18n/core';
import { dataSourceManagerMessages } from './i18n/messages/dataSourceManager';
import { approvedObjectMessages } from './i18n/messages/approvedObjects';
import { EditApprovedObjectDialog, RemoveApprovedObjectDialog, parameterValueGiven } from './approved-object-dialogs';

export interface DataSourceManagerProps {
  client?: ReportingClient;
  /** Called with an approved view id when the user starts a dataset from it. */
  onCreateDataset?: (approvedViewId: string) => void;
  /** Called when the user clicks an existing dataset listed under an approved object. */
  onOpenDataset?: (target: { draftId?: string | null; datasetId: string }) => void;
}

type Messages = typeof dataSourceManagerMessages.en;
type Key = MessageKey<Messages>;
type T = Translate<Messages>;
const useMessages = () => useT(dataSourceManagerMessages);

const ALIAS = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

/** ADR-023: the database objects a dataset can read from. */
const OBJECT_TYPES: { value: SourceObjectType; label: Key; plural: Key; hint: Key }[] = [
  { value: 'view', label: 'type.view', plural: 'type.view.plural', hint: 'type.view.hint' },
  { value: 'table', label: 'type.table', plural: 'type.table.plural', hint: 'type.table.hint' },
  { value: 'procedure', label: 'type.procedure', plural: 'type.procedure.plural', hint: 'type.procedure.hint' }
];
const OBJECT_LABEL: Record<SourceObjectType, Key> = { view: 'type.view', table: 'type.table', procedure: 'type.procedure' };
const APPROVE_LABEL: Record<SourceObjectType, Key> = { view: 'approve.view', table: 'approve.table', procedure: 'approve.procedure' };
const PARAMETER_HINT: Record<string, Key> = { string: 'parameter.string', integer: 'parameter.integer', decimal: 'parameter.decimal', date: 'parameter.date' };
const ACCESS_LABEL: Record<DataSourceSummary['yourAccess'], Key> = { use: 'access.use', manage: 'access.manage', all: 'access.all' };
const ACTION_LABEL: Record<string, Key> = {
  'source.register': 'action.source.register', 'source.update': 'action.source.update', 'source.enable': 'action.source.enable', 'source.disable': 'action.source.disable',
  'source.access': 'action.source.access', 'view.approve': 'action.view.approve',
  // ADR-035: changes to an approved object.
  'view.rename': 'action.view.rename', 'view.parameters': 'action.view.parameters', 'view.remove': 'action.view.remove'
};
const FIELD_LABEL: Record<string, Key> = { displayName: 'field.displayName', description: 'field.description', secretReference: 'field.secretReference', importSecretReference: 'field.importSecretReference' };
const DATASET_STATUS: Record<string, Key> = { Published: 'datasetStatus.Published', Draft: 'datasetStatus.Draft', Validated: 'datasetStatus.Validated' };
const STATUS_FILTERS: { value: string; label: Key }[] = [
  { value: 'all', label: 'filter.all' }, { value: 'enabled', label: 'filter.enabled' }, { value: 'disabled', label: 'filter.disabled' }, { value: 'attention', label: 'filter.attention' }
];

type Tab = 'overview' | 'objects' | 'access' | 'activity';
/** The API returns at most this many objects per type for a search (DataSourceRules.MaxCandidateSearchResults). */
const CANDIDATE_LIMIT = 100;
type Busy = 'test' | 'toggle' | 'candidates' | 'approve' | 'access' | null;

const pad = (value: number) => String(value).padStart(2, '0');
/** Local dd/mm/yyyy hh:mm. */
function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${formatDate(`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
const nameOf = (source: DataSourceSummary) => source.displayName || source.alias;
const needsAttention = (source: DataSourceSummary) => source.credential === 'missing' || source.lastTest?.status === 'unavailable';
const canManage = (source: DataSourceSummary) => source.yourAccess !== 'use';
const status404 = (reason: unknown) => reason instanceof ReportingError && reason.status === 404;

function describeActivity(entry: DataSourceActivity, t: T): string {
  if (!entry.detail) return '';
  if (entry.action === 'source.update') return t('activity.changed', { fields: entry.detail.split(',').map(field => FIELD_LABEL[field] ? t(FIELD_LABEL[field]!) : field).join(', ') });
  if (entry.action === 'view.approve' || entry.action === 'view.rename' || entry.action === 'view.parameters' || entry.action === 'view.remove') { const [type, ...name] = entry.detail.split(':'); const label = OBJECT_LABEL[type as SourceObjectType]; return `${label ? t(label) : t('object')} ${name.join(':')}`; }
  return entry.detail;
}

function LastTest({ source }: { source: DataSourceSummary }) {
  const t = useMessages();
  if (!source.lastTest) return <span className="drp-muted">{t('test.never')}</span>;
  const healthy = source.lastTest.status === 'healthy';
  return <span className={`drp-ds-test ${healthy ? 'ok' : 'failed'}`}><span aria-hidden="true">{healthy ? '✓' : '!'}</span> {healthy ? t('test.healthy') : t('test.unavailable')} <small>{when(source.lastTest.testedAt)}</small></span>;
}

function StatusBadges({ source }: { source: DataSourceSummary }) {
  const t = useMessages();
  return <span className="drp-source-badges">
    <span className={`drp-badge ${source.enabled ? 'drp-badge-success' : ''}`}>{source.enabled ? t('status.enabled') : t('status.disabled')}</span>
    {source.credential === 'missing' && <span className="drp-badge drp-badge-warning">{t('credentialMissing')}</span>}
  </span>;
}

/** A modal dialog: focus moves in on open, Tab stays inside, Escape closes and focus returns. */
function Dialog({ title, lead, onClose, busy, children, wide }: { title: string; lead?: ReactNode; onClose: () => void; busy?: boolean; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, textarea, button:not([disabled]), [tabindex="0"]')?.focus();
    return () => { previous?.focus?.(); };
  }, []);
  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !busy) { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(ref.current?.querySelectorAll<HTMLElement>('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex="0"]') ?? []);
    if (!focusable.length) return;
    const first = focusable[0]!; const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  return <div className="drp-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div ref={ref} className={`drp-dialog drp-ds-dialog${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <h2 id={titleId}>{title}</h2>
      {lead && <p className="drp-dialog-lead">{lead}</p>}
      {children}
    </div>
  </div>;
}

/** Plain <option> elements, because OptionSelect reads its direct children. */
function referenceOptions(items: SourceSecretReference[], t: T) {
  return items.map(item => <option key={item.reference} value={item.reference} disabled={item.inUse}>{item.reference}{item.inUse ? t('inUse') : ''}</option>);
}

/**
 * ADR-021 / ADR-031: tenant data sources as a list, then one source at a time in four tabs.
 * Credentials never pass through the browser: a source is registered by alias and a secret
 * reference that the platform operator assigned to this workspace. Hidden actions are a
 * convenience only; the server checks Use, Manage and "All data sources" on every request.
 */
export function DataSourceManager({ client: propClient, onCreateDataset, onOpenDataset }: DataSourceManagerProps) {
  const client = useReportingClient(propClient);
  const t = useMessages();
  const [sources, setSources] = useState<DataSourceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [references, setReferences] = useState<SourceSecretReference[] | null>(null);
  const [canRegister, setCanRegister] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [details, setDetails] = useState<DataSourceDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<unknown>(null);
  const [testResult, setTestResult] = useState<DataSourceTestResult | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [noticeAction, setNoticeAction] = useState<{ label: string; onClick: () => void } | null>(null);
  const [dialog, setDialog] = useState<'register' | 'edit' | null>(null);
  const [approveOpen, setApproveOpen] = useState(false);
  const [access, setAccess] = useState<DataSourceAccess | null>(null);
  const [activity, setActivity] = useState<DataSourceActivity[] | null>(null);
  const [tabError, setTabError] = useState<unknown>(null);
  const detailsRequest = useRef<AbortController | null>(null);
  const tabRequest = useRef<AbortController | null>(null);
  const action = useRef<AbortController | null>(null);
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const baseId = useId();

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    client.listDataSources(controller.signal).then(items => {
      if (controller.signal.aborted) return;
      setSources(items);
      setSelected(current => current && items.some(item => item.alias === current) ? current : null);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    // Only Data Engineers who manage every source may register one; the server refuses others with 404.
    client.listSourceSecretReferences(controller.signal).then(items => { if (!controller.signal.aborted) { setReferences(items); setCanRegister(true); } })
      .catch(reason => { if (!controller.signal.aborted) { setReferences(null); setCanRegister(!status404(reason)); } });
    return () => controller.abort();
  }, [client, retry]);

  useEffect(() => {
    detailsRequest.current?.abort(); tabRequest.current?.abort();
    setDetails(null); setDetailsError(null); setTestResult(null); setActionError(null); setApproveOpen(false); setAccess(null); setActivity(null); setTabError(null);
    if (!selected) return;
    const controller = new AbortController(); detailsRequest.current = controller;
    setDetailsLoading(true);
    client.getDataSource(selected, controller.signal).then(value => { if (!controller.signal.aborted) setDetails(value); })
      .catch(reason => { if (!controller.signal.aborted) setDetailsError(reason); })
      .finally(() => { if (!controller.signal.aborted) setDetailsLoading(false); });
    return () => controller.abort();
  }, [client, selected, retry]);

  const source = details?.source;
  // Access and Activity load when their tab opens.
  useEffect(() => {
    if (!selected || !source || (tab !== 'access' && tab !== 'activity')) return;
    if (tab === 'access' && (access || source.yourAccess !== 'all')) return;
    if (tab === 'activity' && (activity || !canManage(source))) return;
    tabRequest.current?.abort();
    const controller = new AbortController(); tabRequest.current = controller;
    setTabError(null);
    const work = tab === 'access'
      ? client.getDataSourceAccess(selected, controller.signal).then(value => { if (!controller.signal.aborted) setAccess(value); })
      : client.listDataSourceActivity(selected, controller.signal).then(value => { if (!controller.signal.aborted) setActivity(value); });
    work.catch(reason => { if (!controller.signal.aborted) setTabError(reason); });
    return () => controller.abort();
  }, [client, selected, source, tab, access, activity]);

  useEffect(() => () => { action.current?.abort(); }, []);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return sources.filter(item => (!term || [item.alias, item.displayName ?? '', item.serverName, item.databaseName].some(value => value.toLowerCase().includes(term)))
      && (statusFilter === 'all' || statusFilter === 'enabled' && item.enabled || statusFilter === 'disabled' && !item.enabled || statusFilter === 'attention' && needsAttention(item)));
  }, [sources, search, statusFilter]);

  function showNotice(text: string, cta: { label: string; onClick: () => void } | null = null) {
    setNotice(text);
    setNoticeAction(cta);
  }

  async function run<T>(kind: NonNullable<Busy>, work: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    action.current?.abort();
    const controller = new AbortController(); action.current = controller;
    setBusy(kind); setActionError(null); showNotice('');
    try { return await work(controller.signal); }
    catch (reason) { if (!controller.signal.aborted) setActionError(reason); return undefined; }
    finally { if (action.current === controller) { action.current = null; setBusy(null); } }
  }

  function replaceSummary(summary: DataSourceSummary) {
    setSources(items => items.some(item => item.alias === summary.alias) ? items.map(item => item.alias === summary.alias ? summary : item) : [...items, summary].sort((a, b) => a.alias.localeCompare(b.alias)));
    setDetails(current => current && current.source.alias === summary.alias ? { ...current, source: summary } : current);
  }

  function open(alias: string) { setSelected(alias); setTab('overview'); showNotice(''); }
  function backToList() { setSelected(null); showNotice(''); }

  async function testConnection() {
    if (!selected || !source) return;
    const result = await run('test', signal => client.testDataSource(selected, signal));
    if (result) { setTestResult(result); replaceSummary({ ...source, lastTest: { status: result.status, testedAt: result.checkedAt } }); }
  }

  async function toggle(enabled: boolean) {
    if (!selected) return;
    const summary = await run('toggle', signal => client.setDataSourceEnabled(selected, enabled, signal));
    if (summary) { replaceSummary(summary); setNotice(t(enabled ? 'notice.enabled' : 'notice.disabled', { name: nameOf(summary) })); }
  }

  async function changeAccess(next: { userId: string; access: DataSourceGrantAccess }[], message: string) {
    if (!selected) return;
    const value = await run('access', signal => client.setDataSourceAccess(selected, { grants: next }, signal));
    if (value) { setAccess(value); setActivity(null); setNotice(message); }
  }

  const tabs: { id: Tab; label: string; badge?: number }[] = source ? [
    { id: 'overview', label: t('tab.overview') },
    { id: 'objects', label: t('tab.objects'), badge: details?.views.length },
    ...(source.yourAccess === 'all' ? [{ id: 'access' as Tab, label: t('tab.access') }] : []),
    ...(canManage(source) ? [{ id: 'activity' as Tab, label: t('tab.activity') }] : [])
  ] : [];

  function onTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const index = tabs.findIndex(item => item.id === tab);
    const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    const target = tabs[next]!;
    setTab(target.id); tabRefs.current[target.id]?.focus();
  }

  if (loading) return <div className="drp"><Loading label={t('loading.sources')} /></div>;

  const heading = <div className="drp-section-heading"><div><span className="drp-eyebrow">{t('eyebrow')}</span><h1>{t('title')}</h1><p>{t('lead')}</p></div>
    <div className="drp-source-heading-actions"><button className="drp-button" onClick={() => setRetry(value => value + 1)} disabled={!!busy}>{t('refresh')}</button>
      {canRegister && <button className="drp-button drp-button-primary" onClick={() => { setNotice(''); setDialog('register'); }} disabled={!!busy || error !== null}>{t('registerOpen')}</button>}</div></div>;

  const registerDialog = dialog === 'register' && <RegisterDialog client={client} references={references} existing={sources} onClose={() => setDialog(null)}
    onRegistered={(summary, test) => {
      setDialog(null); replaceSummary(test ? { ...summary, lastTest: { status: test.status, testedAt: test.checkedAt } } : summary); open(summary.alias);
      setNotice(t('notice.registered', { name: nameOf(summary), database: summary.databaseName, server: summary.serverName }));
    }} />;

  if (!selected) return <section className="drp drp-dataset-manager drp-source-manager">
    {heading}
    {error !== null && <ErrorNotice error={error} retry={() => setRetry(value => value + 1)} />}
    {notice && <div className="drp-notice drp-notice-success" role="status"><span>{notice}</span>{noticeAction && <button type="button" className="drp-button drp-button-small drp-button-primary drp-notice-action" onClick={noticeAction.onClick}>{noticeAction.label}</button>}</div>}
    {error === null && <div className="drp-ds-list">
      <div className="drp-ds-toolbar">
        <input className="drp-input drp-ds-search" type="search" aria-label={t('search.label')} placeholder={t('search.placeholder')} value={search} onChange={event => setSearch(event.target.value)} />
        <Select label={t('status')} value={statusFilter} onChange={setStatusFilter} options={STATUS_FILTERS.map(item => ({ value: item.value, label: t(item.label) }))} size="sm" />
        <span className="drp-muted drp-ds-count" aria-live="polite">{visible.length === sources.length ? t('count', { count: sources.length }) : t('countFiltered', { shown: visible.length, total: sources.length })}</span>
      </div>
      {visible.length ? <div className="drp-ds-table-wrap"><table className="drp-ds-table">
        <thead><tr><th scope="col">{t('col.name')}</th><th scope="col">{t('col.database')}</th><th scope="col">{t('col.status')}</th><th scope="col">{t('col.lastTest')}</th><th scope="col" className="num">{t('col.objects')}</th><th scope="col" className="num">{t('col.datasets')}</th><th scope="col">{t('col.yourAccess')}</th></tr></thead>
        <tbody>{visible.map(item => <tr key={item.alias}>
          <td><button className="drp-ds-open" onClick={() => open(item.alias)}><strong>{nameOf(item)}</strong>{item.displayName && <small>{item.alias}</small>}</button></td>
          <td><span className="drp-ds-db">{item.databaseName}</span><small className="drp-muted">{item.serverName}</small></td>
          <td><StatusBadges source={item} /></td>
          <td><LastTest source={item} /></td>
          <td className="num">{item.approvedViewCount}</td>
          <td className="num">{item.datasetCount}</td>
          <td>{t(ACCESS_LABEL[item.yourAccess])}</td>
        </tr>)}</tbody></table></div>
        : <div className="drp-empty drp-empty-compact">{sources.length
          ? <><h3>{t('empty.noMatch.title')}</h3><p>{t('empty.noMatch.hint')}</p><button className="drp-button drp-button-small" onClick={() => { setSearch(''); setStatusFilter('all'); }}>{t('clearSearch')}</button></>
          : <><h3>{t('empty.none.title')}</h3><p>{canRegister ? t('empty.none.register') : t('empty.none.ask')}</p></>}</div>}
    </div>}
    {registerDialog}
  </section>;

  return <section className="drp drp-dataset-manager drp-source-manager">
    {heading}
    {(!source || !details) && <button className="drp-button drp-button-small drp-ds-back" onClick={backToList}>{t('back')}</button>}
    {notice && <div className="drp-notice drp-notice-success" role="status"><span>{notice}</span>{noticeAction && <button type="button" className="drp-button drp-button-small drp-button-primary drp-notice-action" onClick={noticeAction.onClick}>{noticeAction.label}</button>}</div>}
    {detailsLoading ? <Loading label={t('loading.source')} /> : detailsError !== null ? <ErrorNotice error={detailsError} retry={() => setRetry(value => value + 1)} /> : source && details && <div className="drp-ds-detail drp-ds-detail-modern">
      <div className="drp-ds-detail-head">
        <div className="drp-ds-detail-heading">
          <div className="drp-dsm-head-main">
            <button className="drp-button drp-button-small drp-ds-back" onClick={backToList}>{t('back')}</button>
            <div className="drp-dsm-head-title">
              <h2>{nameOf(source)}</h2>
              <p className="drp-muted">{source.displayName ? `${source.alias} · ` : ''}{t('location', { database: source.databaseName, server: source.serverName })}</p>
            </div>
          </div>
          <StatusBadges source={source} />
        </div>
        <div role="tablist" aria-label={t('sections')} className="drp-tablist drp-ds-tabs">
          {tabs.map(item => <button key={item.id} ref={element => { tabRefs.current[item.id] = element; }} type="button" role="tab" id={`${baseId}-${item.id}-tab`}
            aria-controls={`${baseId}-${item.id}-panel`} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1}
            className={`drp-tab${tab === item.id ? ' active' : ''}`} onClick={() => setTab(item.id)} onKeyDown={onTabKeyDown}>
            {item.label}{item.badge !== undefined && <span className="drp-tab-badge">{item.badge}</span>}
          </button>)}
        </div>
      </div>
      <div role="tabpanel" id={`${baseId}-${tab}-panel`} aria-labelledby={`${baseId}-${tab}-tab`} className="drp-ds-panel">
        {actionError !== null && !approveOpen && <ErrorNotice error={actionError} />}
        {tab === 'overview' && <>
          {canManage(source) ? <div className="drp-source-actions">
            <button className="drp-button" disabled={!!busy} onClick={() => void testConnection()}>{busy === 'test' ? t('testing') : t('testConnection')}</button>
            <button className="drp-button" disabled={!!busy} onClick={() => { setNotice(''); setDialog('edit'); }}>{t('edit')}</button>
            <Toggle label={t('enabledToggle')} checked={source.enabled} disabled={!!busy} onChange={checked => void toggle(checked)} />
          </div> : <p className="drp-ds-hint">{t('useOnly')}</p>}
          {testResult && <div className={`drp-notice ${testResult.status === 'healthy' ? 'drp-notice-success' : 'drp-notice-error'}`} role="status"><strong>{testResult.status === 'healthy' ? t('connection.healthy') : t('connection.unavailable')}</strong><p>{testResult.message}</p><small>{t('checked', { when: when(testResult.checkedAt) })}</small></div>}
          {source.description && <p className="drp-ds-description">{source.description}</p>}
          <dl className="drp-source-properties">
            <div><dt>{t('prop.alias')}</dt><dd><code>{source.alias}</code></dd></div>
            <div><dt>{t('prop.server')}</dt><dd>{source.serverName}</dd></div>
            <div><dt>{t('prop.database')}</dt><dd>{source.databaseName}</dd></div>
            <div><dt>{t('prop.credential')}</dt><dd>{source.credential === 'configured' ? t('credential.configured') : t('credential.missing')}</dd></div>
            <div><dt>{t('prop.excelImport')}</dt><dd>{source.excelImportConfigured ? t('excel.configured') : t('excel.notConfigured')}</dd></div>
            <div><dt>{t('prop.lastTest')}</dt><dd><LastTest source={source} /></dd></div>
            <div><dt>{t('prop.objectsDatasets')}</dt><dd>{source.approvedViewCount} · {source.datasetCount}</dd></div>
            <div><dt>{t('prop.yourAccess')}</dt><dd>{t(ACCESS_LABEL[source.yourAccess])}</dd></div>
          </dl>
        </>}
        {tab === 'objects' && <ObjectsTab client={client} alias={source.alias} source={source} details={details} busy={busy} open={approveOpen} setOpen={setApproveOpen} run={run}
          actionError={actionError} onCreateDataset={onCreateDataset} onOpenDataset={onOpenDataset}
          onApproved={(refreshed, approvedViewId, name) => {
            setDetails(refreshed);
            replaceSummary(refreshed.source);
            showNotice(
              t('notice.approved', { name }),
              onCreateDataset && refreshed.source.enabled ? { label: t('createDatasetNow'), onClick: () => onCreateDataset(approvedViewId) } : null,
            );
          }}
          clearNotice={() => { showNotice(''); setActionError(null); }}
          onRenamed={(id, name, message) => {
            setDetails(current => current && { ...current, views: current.views.map(item => item.id === id ? { ...item, name } : item) });
            setActivity(null); showNotice(message);
          }}
          onRemoved={(id, message) => {
            replaceSummary({ ...source, approvedViewCount: Math.max(0, source.approvedViewCount - 1) });
            setDetails(current => current && { ...current, views: current.views.filter(item => item.id !== id) });
            setActivity(null); showNotice(message);
          }} />}
        {tab === 'access' && (tabError !== null ? <ErrorNotice error={tabError} retry={() => { setTabError(null); setAccess(null); }} /> : !access ? <Loading label={t('loading.access')} />
          : <AccessTab access={access} busy={busy} onChange={(next, message) => void changeAccess(next, message)} />)}
        {tab === 'activity' && (tabError !== null ? <ErrorNotice error={tabError} retry={() => { setTabError(null); setActivity(null); }} /> : !activity ? <Loading label={t('loading.activity')} />
          : activity.length ? <table className="drp-ds-table drp-ds-activity"><thead><tr><th scope="col">{t('activity.when')}</th><th scope="col">{t('activity.what')}</th><th scope="col">{t('activity.by')}</th><th scope="col">{t('activity.details')}</th></tr></thead>
            <tbody>{activity.map((entry, index) => <tr key={`${entry.occurredAt}-${index}`}><td>{when(entry.occurredAt)}</td><td>{ACTION_LABEL[entry.action] ? t(ACTION_LABEL[entry.action]!) : entry.action}</td><td>{entry.actor ?? <span className="drp-muted">{t('activity.unknown')}</span>}</td><td>{describeActivity(entry, t)}</td></tr>)}</tbody></table>
            : <div className="drp-empty drp-empty-compact"><h3>{t('activity.empty.title')}</h3><p>{t('activity.empty.hint')}</p></div>)}
      </div>
    </div>}
    {dialog === 'edit' && source && <EditDialog client={client} source={source} references={source.yourAccess === 'all' ? references : null} onClose={() => setDialog(null)}
      onSaved={summary => { setDialog(null); replaceSummary(summary); setActivity(null); setNotice(t('notice.saved', { name: nameOf(summary) })); }} />}
    {registerDialog}
  </section>;
}

function ObjectsTab({ client, alias, source, details, busy, open, setOpen, run, actionError, onCreateDataset, onOpenDataset, onApproved, clearNotice, onRenamed, onRemoved }: {
  client: ReportingClient; alias: string; source: DataSourceSummary; details: DataSourceDetails; busy: Busy; open: boolean; setOpen: (open: boolean) => void;
  run: <T>(kind: NonNullable<Busy>, work: (signal: AbortSignal) => Promise<T>) => Promise<T | undefined>; actionError: unknown;
  onCreateDataset?: (approvedViewId: string) => void; onOpenDataset?: (target: { draftId?: string | null; datasetId: string }) => void;
  onApproved: (details: DataSourceDetails, approvedViewId: string, name: string) => void;
  clearNotice: () => void; onRenamed: (id: string, name: string, message: string) => void; onRemoved: (id: string, message: string) => void;
}) {
  const t = useMessages();
  const objectT = useT(approvedObjectMessages);
  // ADR-035: one dialog at a time; the list is the focus target once a removed row is gone.
  const [editing, setEditing] = useState<DataSourceView | null>(null);
  const [removing, setRemoving] = useState<DataSourceView | null>(null);
  const objectsRef = useRef<HTMLDivElement>(null);
  const [candidates, setCandidates] = useState<ViewCandidate[] | null>(null);
  const [candidate, setCandidate] = useState('');
  const [objectType, setObjectType] = useState<SourceObjectType>('view');
  const [parameterValues, setParameterValues] = useState<Record<string, string>>({});
  const [viewName, setViewName] = useState('');
  const [candidateFilter, setCandidateFilter] = useState('');
  // The text the shown list was searched with; null until the user searches.
  const [searchedFor, setSearchedFor] = useState<string | null>(null);

  // Opening the form reads nothing from the source: listing every object (and describing every procedure) is slow
  // on large databases, so the user searches by name and only the matches are read.
  function openApprove() {
    setOpen(true); setCandidates(null); setSearchedFor(null); setCandidate(''); setViewName(''); setObjectType('view'); setParameterValues({}); setCandidateFilter('');
  }
  async function searchCandidates(type: SourceObjectType, text: string) {
    setCandidate(''); setViewName(''); setParameterValues({});
    const items = await run('candidates', signal => client.searchViewCandidates(alias, { objectType: type, search: text }, signal));
    if (items) { setCandidates(items); setSearchedFor(text.trim()); }
  }
  function chooseType(type: SourceObjectType) {
    setObjectType(type); setCandidate(''); setViewName(''); setParameterValues({});
    // A search already made is repeated for the new type; before that, nothing is read.
    if (searchedFor !== null) void searchCandidates(type, candidateFilter);
    else setCandidates(null);
  }
  const chosen = candidates?.find(item => JSON.stringify([item.schemaName, item.objectName, item.objectType]) === candidate) ?? null;
  const shown = (candidates ?? []).filter(item => item.objectType === objectType);
  const parametersComplete = !chosen?.parameters || chosen.parameters.every(parameter => parameterValueGiven(parameter.dataType, parameterValues[parameter.name]));
  const type = OBJECT_TYPES.find(item => item.value === objectType)!;
  const objects = t(type.plural);

  async function approve() {
    if (!chosen) return;
    const request = chosen.objectType === 'procedure'
      ? { schemaName: chosen.schemaName, objectName: chosen.objectName, name: viewName.trim(), objectType: chosen.objectType, parameters: (chosen.parameters ?? []).map(parameter => ({ name: parameter.name, value: (parameterValues[parameter.name] ?? '').trim() })) }
      : { schemaName: chosen.schemaName, objectName: chosen.objectName, name: viewName.trim(), objectType: chosen.objectType };
    const view = await run('approve', signal => client.registerApprovedView(alias, request, signal));
    if (!view) return;
    setOpen(false);
    const refreshed = await run('approve', signal => client.getDataSource(alias, signal));
    if (refreshed) onApproved(refreshed, view.id, view.name);
  }

  const canApprove = !!chosen && !!viewName.trim() && parametersComplete && !busy;
  const approveHint = !chosen
    ? t('approve.needObject')
    : !viewName.trim()
      ? t('approve.needName')
      : !parametersComplete
        ? t('approve.needParams')
        : t('approve.ready', { name: viewName.trim() });

  return <>
    {canManage(source) && !open && <div className="drp-objects-toolbar">
      <h3 className="drp-ds-subheading">{t('approvedObjectsTitle')}</h3>
      <div className="drp-objects-toolbar-actions">
        {!source.enabled && <span className="drp-muted">{t('enableToApprove')}</span>}
        <button className="drp-button drp-button-primary" disabled={!!busy || !source.enabled} onClick={openApprove}>{t('approveOpen')}</button>
      </div>
    </div>}
    {open && <section className="drp-source-panel drp-approve-panel" aria-label={t('approveOpen')}>
      <div className="drp-approve-head">
        <div className="drp-approve-head-copy">
          <h3>{t('approveOpen')}</h3>
          <p className="drp-muted">{t('approveLead')}</p>
        </div>
        <div className="drp-approve-head-controls">
          <div className="drp-segmented drp-segmented-compact drp-approve-types" role="group" aria-label={t('objectType')}>{OBJECT_TYPES.map(item => <button key={item.value} type="button" className={objectType === item.value ? 'active' : ''} aria-pressed={objectType === item.value} onClick={() => chooseType(item.value)}>{t(item.label)}</button>)}</div>
          <button type="button" className="drp-icon-button" aria-label={t('closeApprove')} onClick={() => setOpen(false)}>×</button>
        </div>
      </div>

      {actionError !== null && <div className="drp-approve-alert"><ErrorNotice error={actionError} /></div>}

      <div className="drp-approve-grid">
        <div className="drp-approve-browse">
          <form className="drp-source-candidate-search" role="search" aria-label={t('candidates.search', { objects })} onSubmit={event => { event.preventDefault(); void searchCandidates(objectType, candidateFilter); }}>
            <input className="drp-input" type="search" placeholder={t('candidates.placeholder', { objects })} aria-label={t('candidates.search', { objects })} value={candidateFilter} maxLength={128} onChange={event => setCandidateFilter(event.target.value)} />
            <button type="submit" className="drp-button" disabled={!!busy}>{t('candidates.searchButton')}</button>
          </form>
          <p className="drp-muted drp-source-type-hint">{t(type.hint)}</p>
          {busy === 'candidates' ? <Loading label={t('loading.candidates')} /> : candidates === null ? <div className="drp-approve-empty-list"><p className="drp-muted">{t('candidates.searchHint', { objects, limit: CANDIDATE_LIMIT })}</p></div> : (shown.length ? <>
            {shown.length >= CANDIDATE_LIMIT && <p className="drp-muted drp-approve-truncated" role="status">{t('candidates.truncated', { objects, limit: CANDIDATE_LIMIT })}</p>}
            <div className="drp-source-candidates" role="radiogroup" aria-label={t('candidates.available', { objects })}>{shown.map(item => {
              const key = JSON.stringify([item.schemaName, item.objectName, item.objectType]);
              return <label key={key} className={`drp-source-candidate ${item.approved ? 'approved' : ''}`}>
                <input type="radio" name="drp-view-candidate" value={key} checked={candidate === key} disabled={item.approved} onChange={() => { setCandidate(key); setViewName(item.objectName); setParameterValues({}); }} />
                <span className="drp-source-candidate-main">
                  <strong>{item.schemaName}.{item.objectName}</strong>
                  <small>{item.objectType === 'procedure' && item.columnCount === 0 ? t('candidate.columnsLater') : t('candidate.columns', { columns: item.columnCount })}{item.parameters?.length ? t('candidate.parameters', { count: item.parameters.length }) : ''}{item.approved ? t('candidate.approved') : ''}</small>
                </span>
              </label>;
            })}</div>
          </> : searchedFor ? <div className="drp-approve-empty-list"><p className="drp-muted" role="status">{t('candidates.noMatch', { objects, term: searchedFor })}</p></div>
            : <div className="drp-empty drp-empty-compact"><h3>{t('candidates.none.title', { objects })}</h3><p>{t('candidates.none.hint', { objects, permission: objectType === 'procedure' ? 'EXECUTE' : 'SELECT' })}</p></div>)}
        </div>

        <div className="drp-approve-config">
          {chosen ? <>
            <div className="drp-approve-selected">
              <span className="drp-badge drp-badge-success">{t(OBJECT_LABEL[chosen.objectType] ?? 'type.view')}</span>
              <code>{chosen.schemaName}.{chosen.objectName}</code>
            </div>
            <div className="drp-approve-field">
              <label className="drp-label" htmlFor="drp-view-name">{t('displayName')}</label>
              <input id="drp-view-name" className="drp-input" value={viewName} maxLength={200} disabled={!candidate} onChange={event => setViewName(event.target.value)} />
            </div>
            {chosen.parameters && chosen.parameters.length > 0 && <fieldset className="drp-source-parameters"><legend>{t('parameters.legend')}</legend><p className="drp-muted">{t('parameters.hint')}</p><div className="drp-approve-param-list">{chosen.parameters.map(parameter => {
              const id = `drp-parameter-${parameter.name.slice(1)}`;
              return <div key={parameter.name} className="drp-source-parameter">
                <label className="drp-label" htmlFor={id}><strong>{parameter.name}</strong>{PARAMETER_HINT[parameter.dataType] ? <small>{t(PARAMETER_HINT[parameter.dataType]!)}</small> : null}</label>
                {parameter.dataType === 'date'
                  ? <DateField id={id} value={parameterValues[parameter.name] ?? ''} onChange={value => setParameterValues(values => ({ ...values, [parameter.name]: value }))} />
                  : <input id={id} className="drp-input" type="text" inputMode={parameter.dataType === 'integer' || parameter.dataType === 'decimal' ? 'decimal' : undefined} maxLength={4000} value={parameterValues[parameter.name] ?? ''} onChange={event => setParameterValues(values => ({ ...values, [parameter.name]: event.target.value }))} />}
              </div>;
            })}</div></fieldset>}
          </> : <div className="drp-approve-config-empty">
            <h4>{t('approve.selectPrompt')}</h4>
            <p className="drp-muted">{t('approve.selectHint')}</p>
          </div>}
        </div>
      </div>

      <div className="drp-approve-footer">
        <span className="drp-manager-help">{approveHint}</span>
        <div className="drp-approve-footer-actions">
          <button type="button" className="drp-button" disabled={!!busy} onClick={() => setOpen(false)}>{t('cancel')}</button>
          <button type="button" className="drp-button drp-button-primary" disabled={!canApprove} onClick={() => void approve()}>{busy === 'approve' ? t('approving') : t(APPROVE_LABEL[objectType])}</button>
        </div>
      </div>
    </section>}
    <div ref={objectsRef} tabIndex={-1} className="drp-source-objects">
    {details.views.length ? <div className="drp-source-views">{details.views.map(view => <section key={view.id} className="drp-source-view" aria-label={view.name}>
      <div className="drp-source-view-header">
        <div className="drp-source-view-title">
          <div className="drp-source-view-name-row">
            <strong>{view.name}</strong>
            {view.origin === 'excelSnapshot' ? <span className="drp-badge">{t('excelSnapshot')}</span> : <span className="drp-badge">{t(OBJECT_LABEL[view.objectType] ?? 'type.view')}</span>}
          </div>
          <small>{view.schemaName}.{view.objectName}</small>
        </div>
        <div className="drp-source-view-actions">
          {onCreateDataset && source.enabled && <button className={`drp-button drp-button-small${view.datasets.length === 0 ? ' drp-button-primary' : ''}`} onClick={() => onCreateDataset(view.id)}>{t('newDataset')}</button>}
          {canManage(source) && <>
            <button type="button" className="drp-button drp-button-small" disabled={!!busy} aria-label={objectT('editFor', { name: view.name })} onClick={() => { clearNotice(); setEditing(view); }}>{objectT('edit')}</button>
            <button type="button" className="drp-button drp-button-small drp-button-danger" disabled={!!busy} aria-label={objectT('removeFor', { name: view.name })} onClick={() => { clearNotice(); setRemoving(view); }}>{objectT('remove')}</button>
          </>}
        </div>
      </div>
      {view.datasets.length ? <table className="drp-source-datasets"><thead><tr><th scope="col">{t('datasets.dataset')}</th><th scope="col">{t('datasets.id')}</th><th scope="col">{t('datasets.status')}</th><th scope="col">{t('datasets.version')}</th></tr></thead><tbody>{view.datasets.map(dataset => <tr key={dataset.draftId ?? dataset.datasetId}><td>{onOpenDataset ? <button type="button" className="drp-ds-open" aria-label={t('openDataset', { name: dataset.name || dataset.datasetId })} onClick={() => onOpenDataset({ draftId: dataset.draftId, datasetId: dataset.datasetId })}><strong>{dataset.name || t('untitledDraft')}</strong></button> : (dataset.name || t('untitledDraft'))}</td><td><code>{dataset.datasetId}</code></td><td><span className={`drp-badge ${dataset.status === 'Published' ? 'drp-badge-success' : ''}`}>{DATASET_STATUS[dataset.status] ? t(DATASET_STATUS[dataset.status]!) : dataset.status}</span></td><td>{dataset.publishedVersion ? `v${dataset.publishedVersion}` : '—'}</td></tr>)}</tbody></table>
        : <p className="drp-muted drp-source-no-datasets">{t(view.objectType === 'procedure' ? 'noDatasets.procedure' : view.objectType === 'table' ? 'noDatasets.table' : 'noDatasets.view')}</p>}
    </section>)}</div> : !open && <div className="drp-empty drp-empty-compact"><h3>{t('noObjects.title')}</h3><p>{canManage(source) ? t('noObjects.manage') : t('noObjects.use')}</p></div>}
    </div>
    {editing && <EditApprovedObjectDialog client={client} alias={alias} view={editing} onClose={() => setEditing(null)} fallbackFocus={() => objectsRef.current}
      onSaved={(name, message) => { const id = editing.id; setEditing(null); onRenamed(id, name, message); }} />}
    {removing && <RemoveApprovedObjectDialog client={client} alias={alias} view={removing} onClose={() => setRemoving(null)} fallbackFocus={() => objectsRef.current}
      onRemoved={message => { const id = removing.id; setRemoving(null); onRemoved(id, message); }} />}
  </>;
}

function AccessTab({ access, busy, onChange }: { access: DataSourceAccess; busy: Busy; onChange: (next: { userId: string; access: DataSourceGrantAccess }[], message: string) => void }) {
  const t = useMessages();
  const [person, setPerson] = useState('');
  const [level, setLevel] = useState<DataSourceGrantAccess>('use');
  const current = access.grants.map(grant => ({ userId: grant.userId, access: grant.access }));
  const levels = [{ value: 'use', label: t('level.use') }, { value: 'manage', label: t('level.manage') }];
  return <div className="drp-ds-access">
    <div className="drp-ds-access-add">
      <div><label className="drp-label" htmlFor="drp-ds-person">{t('dataEngineer')}</label>
        <OptionSelect id="drp-ds-person" aria-label={t('dataEngineer')} className="drp-input" value={person} disabled={!access.candidates.length || !!busy} onChange={event => setPerson(event.target.value)}>
          <option value="">{access.candidates.length ? t('choosePerson') : t('everyoneHasAccess')}</option>
          {access.candidates.map(item => <option key={item.userId} value={item.userId}>{item.displayName} ({item.loginName})</option>)}
        </OptionSelect></div>
      <div><span className="drp-label" aria-hidden="true">{t('access')}</span><Select label={t('access')} value={level} onChange={value => setLevel(value as DataSourceGrantAccess)} options={levels} /></div>
      <button className="drp-button drp-button-primary" disabled={!person || !!busy} onClick={() => {
        const name = access.candidates.find(item => item.userId === person)?.displayName ?? t('thePerson');
        onChange([...current, { userId: person, access: level }], t(level === 'manage' ? 'notice.canManage' : 'notice.canUse', { name })); setPerson('');
      }}>{busy === 'access' ? t('saving') : t('giveAccess')}</button>
    </div>
    <h3 className="drp-ds-subheading">{t('peopleWithAccess')}</h3>
    {access.grants.length ? <table className="drp-ds-table"><thead><tr><th scope="col">{t('col.person')}</th><th scope="col">{t('col.access')}</th><th scope="col"><span className="drp-sr-only">{t('col.actions')}</span></th></tr></thead>
      <tbody>{access.grants.map(grant => <tr key={grant.userId}>
        <td><strong>{grant.displayName}</strong><small className="drp-muted"> {grant.loginName}</small></td>
        <td><Select label={t('accessFor', { name: grant.displayName })} value={grant.access} size="sm" disabled={!!busy} options={levels}
          onChange={value => onChange(current.map(item => item.userId === grant.userId ? { ...item, access: value as DataSourceGrantAccess } : item), t(value === 'manage' ? 'notice.canManage' : 'notice.canUse', { name: grant.displayName }))} /></td>
        <td className="num"><button className="drp-button drp-button-small" disabled={!!busy} aria-label={t('removeAccessFor', { name: grant.displayName })}
          onClick={() => onChange(current.filter(item => item.userId !== grant.userId), t('notice.removed', { name: grant.displayName }))}>{t('remove')}</button></td>
      </tr>)}</tbody></table>
      : <p className="drp-muted">{t('nobodyHasAccess')}</p>}
    <h3 className="drp-ds-subheading">{t('groupsWithAccess')}</h3>
    {access.groups.length ? <ul className="drp-ds-people">{access.groups.map(group => <li key={group.groupId}><strong>{group.name}</strong> <small className="drp-muted">{group.access === 'manage' ? t('access.manage') : t('access.use')}</small></li>)}</ul>
      : <p className="drp-muted">{t('noGroups')}</p>}
    <h3 className="drp-ds-subheading">{t('allSources')}</h3>
    <p className="drp-muted">{t('allSourcesHint')}</p>
    {access.allSources.length ? <ul className="drp-ds-people">{access.allSources.map(item => <li key={item.userId}><strong>{item.displayName}</strong> <small className="drp-muted">{item.loginName}</small></li>)}</ul> : <p className="drp-muted">{t('nobody')}</p>}
  </div>;
}

function EditDialog({ client, source, references, onClose, onSaved }: {
  client: ReportingClient; source: DataSourceSummary; references: SourceSecretReference[] | null; onClose: () => void; onSaved: (summary: DataSourceSummary) => void;
}) {
  const t = useMessages();
  const [displayName, setDisplayName] = useState(source.displayName ?? '');
  const [description, setDescription] = useState(source.description ?? '');
  const [reader, setReader] = useState('');
  const [importer, setImporter] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const request: UpdateDataSourceRequest = {};
  if (displayName.trim() !== (source.displayName ?? '')) request.displayName = displayName.trim();
  if (description.trim() !== (source.description ?? '')) request.description = description.trim();
  if (reader) request.secretReference = reader;
  if (importer) request.importSecretReference = importer;
  const changed = Object.keys(request).length > 0;
  async function save() {
    setBusy(true); setFailure(null);
    try { onSaved(await client.updateDataSource(source.alias, request)); }
    catch (reason) { setFailure(reason); setBusy(false); }
  }
  const readers = (references ?? []).filter(item => item.kind === 'reader');
  const imports = (references ?? []).filter(item => item.kind === 'import');
  return <Dialog title={t('edit.title', { name: nameOf(source) })} lead={t.rich('edit.lead', { code: chunk => <code>{chunk}</code> }, { alias: source.alias })} onClose={onClose} busy={busy}>
    <div className="drp-ds-form">
      <div><label className="drp-label" htmlFor="drp-ds-edit-name">{t('displayName')}</label><input id="drp-ds-edit-name" className="drp-input" value={displayName} maxLength={100} placeholder={source.alias} onChange={event => setDisplayName(event.target.value)} /><small className="drp-manager-help">{t('edit.displayNameHelp')}</small></div>
      <div><label className="drp-label" htmlFor="drp-ds-edit-description">{t('description')}</label><textarea id="drp-ds-edit-description" className="drp-input" rows={3} maxLength={500} value={description} onChange={event => setDescription(event.target.value)} /></div>
      {references ? <>
        <div><label className="drp-label" htmlFor="drp-ds-edit-reader">{t('readerCredential')}</label><OptionSelect id="drp-ds-edit-reader" aria-label={t('readerCredential')} className="drp-input" value={reader} onChange={event => setReader(event.target.value)}><option value="">{t('keepCredential')}</option>{referenceOptions(readers, t)}</OptionSelect>
          <small className="drp-manager-help">{t('rotateHelp')}</small></div>
        <div><label className="drp-label" htmlFor="drp-ds-edit-import">{t('importCredential')}</label><OptionSelect id="drp-ds-edit-import" aria-label={t('importCredential')} className="drp-input" value={importer} onChange={event => setImporter(event.target.value)}><option value="">{source.excelImportConfigured ? t('keepCredential') : t('noExcelImport')}</option>{referenceOptions(imports, t)}</OptionSelect></div>
      </> : <p className="drp-muted">{t('credentialsByAll')}</p>}
    </div>
    {failure !== null && <ErrorNotice error={failure} />}
    <div className="drp-dialog-actions"><button type="button" className="drp-button drp-button-small" disabled={busy} onClick={onClose}>{t('cancel')}</button>
      <button type="button" className="drp-button drp-button-small drp-button-primary" disabled={busy || !changed} onClick={() => void save()}>{busy ? t('saving') : t('saveChanges')}</button></div>
  </Dialog>;
}

const STEPS: Key[] = ['step.credential', 'step.name', 'step.register'];

function RegisterDialog({ client, references, existing, onClose, onRegistered }: {
  client: ReportingClient; references: SourceSecretReference[] | null; existing: DataSourceSummary[]; onClose: () => void;
  onRegistered: (summary: DataSourceSummary, test: DataSourceTestResult | null) => void;
}) {
  const t = useMessages();
  const [step, setStep] = useState(0);
  const [items, setItems] = useState(references);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reader, setReader] = useState('');
  const [importer, setImporter] = useState('');
  const [alias, setAlias] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  useEffect(() => {
    // Always reload: another engineer may have used a reference since the list loaded.
    const controller = new AbortController();
    client.listSourceSecretReferences(controller.signal).then(value => { if (!controller.signal.aborted) setItems(value); })
      .catch(reason => { if (!controller.signal.aborted) setLoadError(reason); });
    return () => controller.abort();
  }, [client]);
  const readers = (items ?? []).filter(item => item.kind === 'reader');
  const imports = (items ?? []).filter(item => item.kind === 'import');
  const aliasTaken = existing.some(item => item.alias === alias.trim());
  const aliasValid = ALIAS.test(alias.trim()) && !aliasTaken;
  async function register() {
    setBusy(true); setFailure(null);
    try {
      const summary = await client.registerDataSource({ alias: alias.trim(), secretReference: reader, importSecretReference: importer || null, displayName: displayName.trim() || null, description: description.trim() || null });
      let test: DataSourceTestResult | null = null;
      try { test = await client.testDataSource(summary.alias); } catch { test = null; }
      onRegistered(summary, test);
    } catch (reason) { setFailure(reason); setBusy(false); }
  }
  return <Dialog title={t('register.title')} wide onClose={onClose} busy={busy}
    lead={t('register.lead')}>
    <ol className="drp-ds-steps" aria-label={t('steps')}>{STEPS.map((label, index) => <li key={label} className={index === step ? 'active' : index < step ? 'done' : ''} aria-current={index === step ? 'step' : undefined}><span aria-hidden="true">{index < step ? '✓' : index + 1}</span>{t(label)}</li>)}</ol>
    {step === 0 && (loadError !== null ? <ErrorNotice error={loadError} /> : items === null ? <Loading label={t('loading.references')} /> : <div className="drp-ds-form">
      <div><label className="drp-label" htmlFor="drp-source-reader">{t('readerCredential')}</label><OptionSelect aria-label={t('readerCredential')} id="drp-source-reader" className="drp-input" value={reader} onChange={event => setReader(event.target.value)}><option value="">{t('selectReference')}</option>{referenceOptions(readers, t)}</OptionSelect>
        <small className="drp-manager-help">{t('readerHelp')}</small></div>
      <div><label className="drp-label" htmlFor="drp-source-import">{t('importCredentialOptional')}</label><OptionSelect aria-label={t('importCredential')} id="drp-source-import" className="drp-input" value={importer} onChange={event => setImporter(event.target.value)}><option value="">{t('noExcelImport')}</option>{referenceOptions(imports, t)}</OptionSelect>
        <small className="drp-manager-help">{t('importHelp')}</small></div>
      {readers.every(item => item.inUse) && <div className="drp-empty drp-empty-compact"><h3>{t('noFree.title')}</h3><p>{t('noFree.hint')}</p></div>}
    </div>)}
    {step === 1 && <div className="drp-ds-form">
      <div><label className="drp-label" htmlFor="drp-source-alias">{t('alias')}</label><input id="drp-source-alias" className="drp-input" value={alias} maxLength={64} placeholder="sales-primary" onChange={event => setAlias(event.target.value)} aria-describedby="drp-source-alias-help" />
        <small id="drp-source-alias-help" className="drp-manager-help">{aliasTaken ? t('aliasTaken') : t('aliasHelp')}</small></div>
      <div><label className="drp-label" htmlFor="drp-source-name">{t('displayNameOptional')}</label><input id="drp-source-name" className="drp-input" value={displayName} maxLength={100} placeholder={t('displayNamePlaceholder')} onChange={event => setDisplayName(event.target.value)} /></div>
      <div><label className="drp-label" htmlFor="drp-source-description">{t('descriptionOptional')}</label><textarea id="drp-source-description" className="drp-input" rows={2} maxLength={500} value={description} onChange={event => setDescription(event.target.value)} /></div>
    </div>}
    {step === 2 && <dl className="drp-source-properties">
      <div><dt>{t('readerCredential')}</dt><dd>{reader}</dd></div>
      <div><dt>{t('prop.excelImport')}</dt><dd>{importer || t('none')}</dd></div>
      <div><dt>{t('alias')}</dt><dd><code>{alias.trim()}</code></dd></div>
      <div><dt>{t('displayName')}</dt><dd>{displayName.trim() || '—'}</dd></div>
    </dl>}
    {step === 2 && <p className="drp-muted">{t('afterRegister')}</p>}
    {failure !== null && <ErrorNotice error={failure} />}
    <div className="drp-dialog-actions">
      <button type="button" className="drp-button drp-button-small" disabled={busy} onClick={step === 0 ? onClose : () => setStep(step - 1)}>{step === 0 ? t('cancel') : t('backStep')}</button>
      {step < 2 ? <button type="button" className="drp-button drp-button-small drp-button-primary" disabled={step === 0 ? !reader : !aliasValid} onClick={() => setStep(step + 1)}>{t('next')}</button>
        : <button type="button" className="drp-button drp-button-small drp-button-primary" disabled={busy} onClick={() => void register()}>{busy ? t('registering') : t('registerSubmit')}</button>}
    </div>
  </Dialog>;
}
