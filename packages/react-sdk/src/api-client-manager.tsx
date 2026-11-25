import { useEffect, useMemo, useState } from 'react';
import type { ReportingClient } from '@drp/client';
import { API_CLIENT_SCOPES, type AdminAccessCatalog, type AdminApiClient, type AdminUpdateApiClientRequest, type ApiClientScope } from '@drp/contracts';
import { AccessGrants } from './access-grants';
import { DateField } from './ui/date-field';
import { ErrorNotice, Loading } from './shared';
import { useReportingClient } from './context';

export interface ApiClientManagerProps {
  client?: ReportingClient;
  /** Where the interactive API reference is served. */
  docsUrl?: string;
  /** Absolute API origin shown in the example request; defaults to this page's origin. */
  apiOrigin?: string;
}

const SCOPE_TEXT: Record<ApiClientScope, { label: string; help: string }> = {
  'datasets:read': { label: 'Read datasets', help: 'List datasets and read their fields.' },
  query: { label: 'Query datasets', help: 'Run queries, including procedure parameters.' },
  'artifacts:read': { label: 'Read reports', help: 'List reports and dashboards and read their definitions.' },
  'artifacts:execute': { label: 'Run reports', help: 'Get the data of published reports and dashboards.' },
  export: { label: 'Export files', help: 'Download published reports as PDF or Excel.' },
};

function toDraft(item: AdminApiClient): AdminUpdateApiClientRequest {
  return { name: item.name, enabled: item.enabled, scopes: [...item.scopes], ...(item.expiresAt ? { expiresAt: item.expiresAt } : {}), datasets: item.datasets.map(grant => ({ ...grant })), artifacts: item.artifacts.map(grant => ({ ...grant })) };
}
const dateOf = (iso?: string | null) => iso ? iso.slice(0, 10) : '';
/** A chosen day ends at 23:59:59 UTC; keeping the stored value when the day did not change. */
const expiryFrom = (day: string, previous?: string) => !day ? undefined : previous && dateOf(previous) === day ? previous : `${day}T23:59:59Z`;
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString() : 'never';

function status(item: AdminApiClient): { label: string; tone: string } {
  if (!item.enabled) return { label: 'Disabled', tone: '' };
  if (item.expired) return { label: 'Expired', tone: 'drp-badge-warning' };
  return { label: 'Active', tone: 'drp-badge-success' };
}

function ScopePicker({ value, disabled, onChange }: { value: ApiClientScope[]; disabled?: boolean; onChange: (next: ApiClientScope[]) => void }) {
  return <fieldset className="drp-access-group" disabled={disabled}><legend>What this system may do</legend>
    {API_CLIENT_SCOPES.map(scope => <label key={scope}><input type="checkbox" checked={value.includes(scope)}
      onChange={event => onChange(API_CLIENT_SCOPES.filter(item => item === scope ? event.target.checked : value.includes(item)))} />
      <span><strong>{SCOPE_TEXT[scope].label}</strong> <code>{scope}</code> — {SCOPE_TEXT[scope].help}</span></label>)}
    <p className="drp-muted">Scopes only narrow access. The system still sees only the datasets and reports granted below, and can never author, publish or administer.</p>
  </fieldset>;
}

/** The client ID and secret, shown once, with a ready-to-run token request. */
function OneTimeSecret({ clientId, secret, origin, onDone }: { clientId: string; secret: string; origin: string; onDone: () => void }) {
  const [copied, setCopied] = useState('');
  const copy = (label: string, text: string) => { void navigator.clipboard?.writeText(text).then(() => setCopied(label), () => setCopied('')); };
  const example = `curl -X POST ${origin}/v1/auth/token \\\n  -u "${clientId}:$DRP_CLIENT_SECRET" \\\n  -d grant_type=client_credentials`;
  return <div className="drp-notice drp-notice-success drp-one-time-password" role="status">
    <p><strong>Client secret — shown only now.</strong> Store it in the other system's secret store. DRP keeps only a hash; if it is lost, rotate it.</p>
    <dl className="drp-client-credentials">
      <dt>Client ID</dt><dd><code aria-label="Client ID">{clientId}</code><button type="button" className="drp-button drp-button-small" onClick={() => copy('id', clientId)}>{copied === 'id' ? 'Copied' : 'Copy'}</button></dd>
      <dt>Client secret</dt><dd><code aria-label="Client secret">{secret}</code><button type="button" className="drp-button drp-button-small" onClick={() => copy('secret', secret)}>{copied === 'secret' ? 'Copied' : 'Copy'}</button></dd>
    </dl>
    <p>Get a 15-minute access token, then call the API with <code>Authorization: Bearer &lt;access_token&gt;</code>:</p>
    <pre className="drp-code-sample">{example}</pre>
    <div className="drp-one-time-password-row"><button type="button" className="drp-button drp-button-small" onClick={onDone}>Done</button></div>
  </div>;
}

export function ApiClientManager({ client: propClient, docsUrl = '/docs/', apiOrigin }: ApiClientManagerProps) {
  const client = useReportingClient(propClient);
  const origin = apiOrigin ?? (typeof window === 'undefined' ? '' : window.location.origin);
  const [items, setItems] = useState<AdminApiClient[] | null>(null);
  const [catalog, setCatalog] = useState<AdminAccessCatalog | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<AdminUpdateApiClientRequest | null>(null);
  const [busy, setBusy] = useState<'save' | 'create' | 'rotate' | null>(null);
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  const [newClient, setNewClient] = useState<{ name: string; scopes: ApiClientScope[]; expires: string }>({ name: '', scopes: ['datasets:read', 'query'], expires: '' });
  const [secret, setSecret] = useState<{ clientId: string; secret: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setItems(null); setError(null);
    Promise.all([client.listApiClients(controller.signal), client.getAccessCatalog(controller.signal)])
      .then(([list, access]) => { if (!controller.signal.aborted) { setItems(list); setCatalog(access); } })
      .catch(reason => { if (!controller.signal.aborted) setError(reason); });
    return () => controller.abort();
  }, [client, retry]);

  const selected = items?.find(item => item.id === selectedId) ?? null;
  useEffect(() => { setDraft(selected ? toDraft(selected) : null); setActionError(null); }, [selectedId, items]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = useMemo(() => !!selected && !!draft && JSON.stringify(toDraft(selected)) !== JSON.stringify(draft), [selected, draft]);

  function replace(item: AdminApiClient) { setItems(list => (list ?? []).some(entry => entry.id === item.id) ? (list ?? []).map(entry => entry.id === item.id ? item : entry) : [...(list ?? []), item]); }
  async function act<T>(kind: NonNullable<typeof busy>, action: () => Promise<T>): Promise<T | null> {
    setBusy(kind); setActionError(null); setNotice('');
    try { return await action(); } catch (reason) { setActionError(reason); return null; } finally { setBusy(null); }
  }

  async function create() {
    const expiresAt = expiryFrom(newClient.expires);
    const created = await act('create', () => client.createApiClient({ name: newClient.name.trim(), scopes: newClient.scopes, ...(expiresAt ? { expiresAt } : {}) }));
    if (!created) return;
    replace(created.client);
    setSecret({ clientId: created.client.id, secret: created.clientSecret });
    setAdding(false); setNewClient({ name: '', scopes: ['datasets:read', 'query'], expires: '' });
    setSelectedId(created.client.id);
    setNotice('Next, grant the datasets and reports this system may use, then save.');
  }
  async function save() {
    if (!selected || !draft) return;
    const updated = await act('save', () => client.updateApiClient(selected.id, draft));
    if (updated) { replace(updated); setNotice(`Saved ${updated.name}.`); }
  }
  async function rotate() {
    if (!selected) return;
    const rotated = await act('rotate', () => client.rotateApiClientSecret(selected.id));
    if (rotated) { setSecret({ clientId: selected.id, secret: rotated.clientSecret }); setRetry(value => value + 1); }
  }

  if (error !== null) return <section className="drp drp-user-manager"><ErrorNotice error={error} retry={() => setRetry(value => value + 1)} /></section>;
  if (!items || !catalog) return <div className="drp"><Loading label="Loading API clients…" /></div>;

  const canCreate = !!newClient.name.trim() && newClient.scopes.length > 0 && !busy;
  const today = new Date().toISOString().slice(0, 10);
  return <section className="drp drp-dataset-manager drp-user-manager">
    <div className="drp-section-heading"><div><span className="drp-eyebrow">WORKSPACE ADMINISTRATION</span><h1>API clients</h1><p>Let other systems read data and run published reports through the API.</p></div>
      <div className="drp-source-heading-actions"><a className="drp-button" href={docsUrl} target="_blank" rel="noreferrer">API reference ↗</a><button className="drp-button" onClick={() => setRetry(value => value + 1)} disabled={!!busy}>Refresh</button><button className="drp-button drp-button-primary" onClick={() => { setAdding(true); setActionError(null); }} disabled={!!busy}>+ New API client</button></div></div>
    {secret && <OneTimeSecret clientId={secret.clientId} secret={secret.secret} origin={origin} onDone={() => setSecret(null)} />}
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    {adding && <section className="drp-source-panel" aria-label="New API client">
      <div className="drp-manager-form-heading"><div><h2>New API client</h2><p>Name it after the system that will call DRP.</p></div><button className="drp-button drp-button-small" onClick={() => setAdding(false)}>Cancel</button></div>
      <div className="drp-manager-metadata">
        <div><label className="drp-label" htmlFor="drp-client-name">System name</label><input id="drp-client-name" className="drp-input" value={newClient.name} maxLength={200} placeholder="HR portal" onChange={event => setNewClient(value => ({ ...value, name: event.target.value }))} /></div>
        <div><label className="drp-label" htmlFor="drp-client-expiry">Expires (optional)</label><DateField id="drp-client-expiry" min={today} value={newClient.expires} onChange={expires => setNewClient(value => ({ ...value, expires }))} /></div>
      </div>
      <ScopePicker value={newClient.scopes} disabled={!!busy} onChange={scopes => setNewClient(value => ({ ...value, scopes }))} />
      {actionError !== null && <ErrorNotice error={actionError} />}
      <div className="drp-manager-actions"><button className="drp-button drp-button-primary" disabled={!canCreate} onClick={() => void create()}>{busy === 'create' ? 'Creating…' : 'Create client'}</button></div>
    </section>}
    <div className="drp-manager-grid">
      <aside className="drp-manager-library"><div className="drp-panel-label"><span className="drp-step">{String(items.length).padStart(2, '0')}</span><h2>Systems</h2></div>
        {items.length ? <div className="drp-draft-list">{items.map(item => { const state = status(item); return <button key={item.id} className={`drp-draft-item drp-source-item ${selectedId === item.id ? 'active' : ''}`} aria-current={selectedId === item.id ? 'true' : undefined} onClick={() => setSelectedId(item.id)}>
          <strong>{item.name}</strong><span>Last used: {when(item.lastUsedAt)}</span>
          <span className="drp-source-badges"><span className={`drp-badge ${state.tone}`}>{state.label}</span>{item.scopes.map(scope => <span key={scope} className="drp-badge">{SCOPE_TEXT[scope].label}</span>)}</span>
        </button>; })}</div> : <div className="drp-empty drp-empty-compact"><h3>No API clients yet</h3><p>Create one for each system that should call DRP.</p></div>}
      </aside>
      <div className="drp-manager-form">
        {!selected || !draft ? <div className="drp-empty"><h3>Select a system</h3><p>Its scopes and the data it may use appear here.</p></div> : <>
          <div className="drp-manager-form-heading"><div><h2>{selected.name}</h2><p><code>{selected.id}</code> · secret set {when(selected.secretRotatedAt)}</p></div>
            <div className="drp-source-heading-actions"><button className="drp-button drp-button-small" disabled={!!busy} onClick={() => void rotate()}>{busy === 'rotate' ? 'Rotating…' : 'Rotate secret'}</button></div></div>
          <div className="drp-manager-metadata">
            <div><label className="drp-label" htmlFor="drp-client-edit-name">System name</label><input id="drp-client-edit-name" className="drp-input" value={draft.name} maxLength={200} disabled={!!busy} onChange={event => setDraft({ ...draft, name: event.target.value })} /></div>
            <div><label className="drp-label" htmlFor="drp-client-edit-expiry">Expires</label><DateField id="drp-client-edit-expiry" value={dateOf(draft.expiresAt)} disabled={!!busy}
              onChange={day => { const { expiresAt: _old, ...rest } = draft; const next = expiryFrom(day, selected.expiresAt ?? undefined); setDraft(next ? { ...rest, expiresAt: next } : rest); }} /></div>
          </div>
          <fieldset className="drp-access-group" disabled={!!busy}><legend>State</legend>
            <label><input type="checkbox" checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />Enabled — turning this off stops the system's current tokens at once</label>
          </fieldset>
          <ScopePicker value={draft.scopes} disabled={!!busy} onChange={scopes => setDraft({ ...draft, scopes })} />
          <AccessGrants catalog={catalog} datasets={draft.datasets} artifacts={draft.artifacts} rights={['canRead', 'canExecute', 'canExport']} disabled={!!busy} onChange={next => setDraft({ ...draft, ...next })} />
          {actionError !== null && <ErrorNotice error={actionError} />}
          <div className="drp-manager-actions"><button className="drp-button" disabled={!dirty || !!busy} onClick={() => setDraft(toDraft(selected))}>Discard changes</button>
            <button className="drp-button drp-button-primary" disabled={!dirty || !draft.name.trim() || draft.scopes.length === 0 || !!busy} onClick={() => void save()}>{busy === 'save' ? 'Saving…' : 'Save client'}</button></div>
        </>}
      </div>
    </div>
  </section>;
}
