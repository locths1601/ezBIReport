import { useEffect, useMemo, useState } from 'react';
import type { ReportingClient } from '@drp/client';
import type { AdminAccessCatalog, AdminUpdateUserRequest, AdminUser } from '@drp/contracts';
import { AccessGrants } from './access-grants';
import { ErrorNotice, Loading } from './shared';
import { useReportingClient } from './context';

export interface UserAccessManagerProps {
  client?: ReportingClient;
  /** The signed-in administrator; they cannot disable themselves or drop their own administrator rights. */
  currentUserId?: string;
}

const LOGIN = /^[A-Za-z0-9][A-Za-z0-9._@-]{2,99}$/;

function toDraft(user: AdminUser): AdminUpdateUserRequest {
  return {
    displayName: user.displayName, ...(user.email ? { email: user.email } : {}), enabled: user.enabled, isAdmin: user.isAdmin,
    canCreateReports: user.canCreateReports, author: { ...user.author }, datasets: user.datasets.map(item => ({ ...item })), artifacts: user.artifacts.map(item => ({ ...item })),
  };
}

function status(user: AdminUser): { label: string; tone: string } {
  if (!user.enabled) return { label: 'Disabled', tone: '' };
  if (user.locked) return { label: 'Locked', tone: 'drp-badge-warning' };
  if (user.mustChangePassword) return { label: 'Must change password', tone: 'drp-badge-warning' };
  return { label: 'Active', tone: 'drp-badge-success' };
}

function roleLabels(user: AdminUser): string[] {
  const roles: string[] = [];
  if (user.isAdmin) roles.push('Administrator');
  if (user.author.manage || user.author.publish || user.author.manageSources) roles.push('Data Engineer');
  if (user.canCreateReports) roles.push('Report author');
  if (!roles.length) roles.push('Viewer');
  return roles;
}

/** A password the administrator copies once and hands over; it is not shown again. */
function OneTimePassword({ loginName, password, onDone }: { loginName: string; password: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return <div className="drp-notice drp-notice-success drp-one-time-password" role="status">
    <p><strong>Temporary password for {loginName}</strong> — shown only now. Give it to the person in a private channel; they must choose a new password when they sign in.</p>
    <div className="drp-one-time-password-row"><code aria-label="Temporary password">{password}</code>
      <button type="button" className="drp-button drp-button-small" onClick={() => { void navigator.clipboard?.writeText(password).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? 'Copied' : 'Copy'}</button>
      <button type="button" className="drp-button drp-button-small" onClick={onDone}>Done</button></div>
  </div>;
}

export function UserAccessManager({ client: propClient, currentUserId }: UserAccessManagerProps) {
  const client = useReportingClient(propClient);
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [catalog, setCatalog] = useState<AdminAccessCatalog | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<AdminUpdateUserRequest | null>(null);
  const [busy, setBusy] = useState<'save' | 'create' | 'reset' | 'unlock' | null>(null);
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  const [newUser, setNewUser] = useState({ loginName: '', displayName: '', email: '' });
  const [oneTime, setOneTime] = useState<{ loginName: string; password: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setUsers(null); setError(null);
    Promise.all([client.listUsers(controller.signal), client.getAccessCatalog(controller.signal)])
      .then(([list, access]) => { if (!controller.signal.aborted) { setUsers(list); setCatalog(access); } })
      .catch(reason => { if (!controller.signal.aborted) setError(reason); });
    return () => controller.abort();
  }, [client, retry]);

  const selected = users?.find(user => user.id === selectedId) ?? null;
  useEffect(() => { setDraft(selected ? toDraft(selected) : null); setActionError(null); }, [selectedId, users]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (users ?? []).filter(user => !needle || `${user.displayName} ${user.loginName} ${user.email ?? ''}`.toLowerCase().includes(needle));
  }, [users, search]);
  const dirty = !!selected && !!draft && JSON.stringify(toDraft(selected)) !== JSON.stringify(draft);
  const self = selected?.id === currentUserId;

  function replace(user: AdminUser) { setUsers(list => (list ?? []).some(item => item.id === user.id) ? (list ?? []).map(item => item.id === user.id ? user : item) : [...(list ?? []), user]); }

  async function act<T>(kind: NonNullable<typeof busy>, action: () => Promise<T>): Promise<T | null> {
    setBusy(kind); setActionError(null); setNotice('');
    try { return await action(); } catch (reason) { setActionError(reason); return null; } finally { setBusy(null); }
  }

  async function create() {
    const created = await act('create', () => client.createUser({ loginName: newUser.loginName.trim(), displayName: newUser.displayName.trim(), ...(newUser.email.trim() ? { email: newUser.email.trim() } : {}) }));
    if (!created) return;
    replace(created.user);
    setOneTime({ loginName: created.user.loginName, password: created.temporaryPassword });
    setAdding(false); setNewUser({ loginName: '', displayName: '', email: '' });
    setSelectedId(created.user.id);
  }

  async function save() {
    if (!selected || !draft) return;
    const updated = await act('save', () => client.updateUser(selected.id, draft));
    if (updated) { replace(updated); setNotice(`Saved ${updated.displayName}.`); }
  }

  async function resetPassword() {
    if (!selected) return;
    const reset = await act('reset', () => client.resetUserPassword(selected.id));
    if (reset) { setOneTime({ loginName: selected.loginName, password: reset.temporaryPassword }); setRetry(value => value + 1); }
  }

  async function unlock() {
    if (!selected) return;
    const updated = await act('unlock', () => client.unlockUser(selected.id));
    if (updated) { replace(updated); setNotice(`${updated.displayName} can sign in again.`); }
  }

  if (error !== null) return <section className="drp drp-user-manager"><ErrorNotice error={error} retry={() => setRetry(value => value + 1)} /></section>;
  if (!users || !catalog) return <div className="drp"><Loading label="Loading users…" /></div>;

  const canCreate = LOGIN.test(newUser.loginName.trim()) && !!newUser.displayName.trim();
  return <section className="drp drp-dataset-manager drp-user-manager">
    <div className="drp-section-heading"><div><span className="drp-eyebrow">WORKSPACE ADMINISTRATION</span><h1>Users and access</h1><p>Add people and choose what each of them can see and do.</p></div>
      <div className="drp-source-heading-actions"><button className="drp-button" onClick={() => setRetry(value => value + 1)} disabled={!!busy}>Refresh</button><button className="drp-button drp-button-primary" onClick={() => { setAdding(true); setActionError(null); }} disabled={!!busy}>+ Add user</button></div></div>
    {oneTime && <OneTimePassword loginName={oneTime.loginName} password={oneTime.password} onDone={() => setOneTime(null)} />}
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    {adding && <section className="drp-source-panel" aria-label="Add a user">
      <div className="drp-manager-form-heading"><div><h2>Add a user</h2><p>DRP creates a temporary password. The person changes it at their first sign-in.</p></div><button className="drp-button drp-button-small" onClick={() => setAdding(false)}>Cancel</button></div>
      <div className="drp-manager-metadata">
        <div><label className="drp-label" htmlFor="drp-new-login">Login name</label><input id="drp-new-login" className="drp-input" value={newUser.loginName} maxLength={100} autoComplete="off" placeholder="hr.viewer" onChange={event => setNewUser(value => ({ ...value, loginName: event.target.value }))} /><small className="drp-manager-help">3–100 letters, digits, dots, underscores, hyphens or @.</small></div>
        <div><label className="drp-label" htmlFor="drp-new-name">Display name</label><input id="drp-new-name" className="drp-input" value={newUser.displayName} maxLength={200} placeholder="Nguyễn Văn A" onChange={event => setNewUser(value => ({ ...value, displayName: event.target.value }))} /></div>
        <div className="drp-manager-span"><label className="drp-label" htmlFor="drp-new-email">Email (optional)</label><input id="drp-new-email" className="drp-input" type="email" value={newUser.email} maxLength={254} onChange={event => setNewUser(value => ({ ...value, email: event.target.value }))} /></div>
      </div>
      {actionError !== null && <ErrorNotice error={actionError} />}
      <div className="drp-manager-actions"><button className="drp-button drp-button-primary" disabled={!canCreate || !!busy} onClick={() => void create()}>{busy === 'create' ? 'Creating…' : 'Create user'}</button></div>
    </section>}
    <div className="drp-manager-grid">
      <aside className="drp-manager-library"><div className="drp-panel-label"><span className="drp-step">{String(users.length).padStart(2, '0')}</span><h2>People</h2></div>
        <input className="drp-input drp-source-search" aria-label="Search users" placeholder="Search by name or login" value={search} onChange={event => setSearch(event.target.value)} />
        {visible.length ? <div className="drp-draft-list">{visible.map(user => { const state = status(user); return <button key={user.id} className={`drp-draft-item drp-source-item ${selectedId === user.id ? 'active' : ''}`} aria-current={selectedId === user.id ? 'true' : undefined} onClick={() => setSelectedId(user.id)}>
          <strong>{user.displayName}</strong><span>{user.loginName}</span>
          <span className="drp-source-badges"><span className={`drp-badge ${state.tone}`}>{state.label}</span>{roleLabels(user).map(role => <span key={role} className="drp-badge">{role}</span>)}</span>
        </button>; })}</div> : <div className="drp-empty drp-empty-compact"><h3>No matching users</h3><p>Try another name or login.</p></div>}
      </aside>
      <div className="drp-manager-form">
        {!selected || !draft ? <div className="drp-empty"><h3>Select a person</h3><p>Their roles, dataset access and report access appear here.</p></div> : <>
          <div className="drp-manager-form-heading"><div><h2>{selected.displayName}</h2><p>{selected.loginName}{selected.lastSignInAt ? ` · last signed in ${new Date(selected.lastSignInAt).toLocaleString()}` : ' · has not signed in yet'}</p></div>
            <div className="drp-source-heading-actions">{selected.locked && <button className="drp-button drp-button-small" disabled={!!busy} onClick={() => void unlock()}>{busy === 'unlock' ? 'Unlocking…' : 'Unlock'}</button>}
              <button className="drp-button drp-button-small" disabled={!!busy} onClick={() => void resetPassword()}>{busy === 'reset' ? 'Resetting…' : 'Reset password'}</button></div></div>
          <div className="drp-manager-metadata">
            <div><label className="drp-label" htmlFor="drp-user-name">Display name</label><input id="drp-user-name" className="drp-input" value={draft.displayName} maxLength={200} disabled={!!busy} onChange={event => setDraft({ ...draft, displayName: event.target.value })} /></div>
            <div><label className="drp-label" htmlFor="drp-user-email">Email</label><input id="drp-user-email" className="drp-input" type="email" value={draft.email ?? ''} maxLength={254} disabled={!!busy} onChange={event => setDraft({ ...draft, email: event.target.value || undefined })} /></div>
          </div>
          <fieldset className="drp-access-group" disabled={!!busy}><legend>Roles in this workspace</legend>
            <label><input type="checkbox" checked={draft.enabled} disabled={self} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />Can sign in to this workspace</label>
            <label><input type="checkbox" checked={draft.isAdmin} disabled={self} onChange={event => setDraft({ ...draft, isAdmin: event.target.checked })} />Administrator — manages users and access</label>
            <label><input type="checkbox" checked={draft.canCreateReports} onChange={event => setDraft({ ...draft, canCreateReports: event.target.checked })} />Creates reports and dashboards</label>
            <label><input type="checkbox" checked={draft.author.manage} onChange={event => setDraft({ ...draft, author: { ...draft.author, manage: event.target.checked, discover: event.target.checked || draft.author.discover, publish: event.target.checked && draft.author.publish } })} />Builds datasets (Data Engineer)</label>
            <label><input type="checkbox" checked={draft.author.publish} onChange={event => setDraft({ ...draft, author: { ...draft.author, publish: event.target.checked, manage: event.target.checked || draft.author.manage, discover: true } })} />Publishes datasets</label>
            <label><input type="checkbox" checked={draft.author.manageSources} onChange={event => setDraft({ ...draft, author: { ...draft.author, manageSources: event.target.checked, discover: event.target.checked || draft.author.discover } })} />Manages data sources</label>
            {self && <p className="drp-muted">You cannot disable yourself or remove your own administrator rights.</p>}
          </fieldset>
          <AccessGrants catalog={catalog} datasets={draft.datasets} artifacts={draft.artifacts} disabled={!!busy} onChange={next => setDraft({ ...draft, ...next })} />
          {actionError !== null && <ErrorNotice error={actionError} />}
          <div className="drp-manager-actions"><button className="drp-button" disabled={!dirty || !!busy} onClick={() => setDraft(toDraft(selected))}>Discard changes</button>
            <button className="drp-button drp-button-primary" disabled={!dirty || !draft.displayName.trim() || !!busy} onClick={() => void save()}>{busy === 'save' ? 'Saving…' : 'Save access'}</button></div>
        </>}
      </div>
    </div>
  </section>;
}
