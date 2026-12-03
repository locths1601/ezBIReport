import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { PlatformAccount, PlatformWorkspace, PlatformWorkspaceAdmin, PlatformWorkspaceList } from '@drp/contracts';
import type { ReportingClient } from '@drp/client';
import { ErrorNotice, Loading } from './shared';
import { Select, Toggle } from './ui';
import { OneTimePassword } from './user-access-manager';
import { useI18n, useT } from './i18n/core';
import { platformManagerMessages } from './i18n/messages/platformManager';

export interface PlatformManagerProps {
  /** A client whose access token is a platform token (see `DrpPlatformSession`). */
  client: ReportingClient;
  /** The signed-in platform administrator, so they cannot turn their own account off. */
  currentUserId?: string;
}

const ID = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9._@-]{2,99}$/;
const key = (item: { tenantId: string; appId: string }) => `${item.tenantId}/${item.appId}`;

/**
 * ADR-032 / TASK-032: platform administration. Create customer workspaces with their first administrator, rename them,
 * turn them on or off, set their public-link switch and choose their administrators; reset or turn off any account.
 * Platform administrators see counts only, never a workspace's datasets, reports or data.
 */
export function PlatformManager({ client, currentUserId }: PlatformManagerProps) {
  const t = useT(platformManagerMessages);
  const [tab, setTab] = useState<'workspaces' | 'accounts'>('workspaces');
  const tabRefs = useRef<Record<'workspaces' | 'accounts', HTMLButtonElement | null>>({ workspaces: null, accounts: null });
  function onTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = tab === 'workspaces' ? 'accounts' : 'workspaces';
    setTab(next); tabRefs.current[next]?.focus();
  }
  return <section className="drp drp-dataset-manager drp-user-manager drp-platform-manager">
    <div className="drp-section-heading"><div><span className="drp-eyebrow">{t('eyebrow')}</span><h1>{t('title')}</h1>
      <p>{t('intro')}</p></div></div>
    <div role="tablist" aria-label={t('sections')} className="drp-tablist drp-ds-tabs">
      {(['workspaces', 'accounts'] as const).map(id => <button key={id} ref={element => { tabRefs.current[id] = element; }} type="button" role="tab" id={`drp-pm-${id}-tab`} aria-controls={`drp-pm-${id}-panel`}
        aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} className={`drp-tab${tab === id ? ' active' : ''}`} onClick={() => setTab(id)} onKeyDown={onTabKeyDown}>{id === 'workspaces' ? t('workspacesTab') : t('accountsTab')}</button>)}
    </div>
    <div role="tabpanel" id={`drp-pm-${tab}-panel`} aria-labelledby={`drp-pm-${tab}-tab`}>
      {tab === 'workspaces' ? <WorkspacesPanel client={client} /> : <AccountsPanel client={client} currentUserId={currentUserId} />}
    </div>
  </section>;
}

function WorkspacesPanel({ client }: { client: ReportingClient }) {
  const t = useT(platformManagerMessages);
  const [list, setList] = useState<PlatformWorkspaceList | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  const [search, setSearch] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');
  const [oneTime, setOneTime] = useState<{ loginName: string; password: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    client.listPlatformWorkspaces(controller.signal).then(next => { if (!controller.signal.aborted) setList(next); }, reason => { if (!controller.signal.aborted) setError(reason); });
    return () => controller.abort();
  }, [client, retry]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (list?.workspaces ?? []).filter(item => !needle || `${item.tenantName} ${item.tenantId} ${item.appName}`.toLowerCase().includes(needle));
  }, [list, search]);
  const selected = list?.workspaces.find(item => key(item) === selectedKey) ?? null;

  function replace(workspace: PlatformWorkspace) {
    setList(current => current && ({ ...current, workspaces: current.workspaces.some(item => key(item) === key(workspace))
      ? current.workspaces.map(item => key(item) === key(workspace) ? workspace : item)
      : [...current.workspaces, workspace].sort((a, b) => a.tenantName.localeCompare(b.tenantName)) }));
  }

  if (error !== null && !list) return <ErrorNotice error={error} retry={() => setRetry(value => value + 1)} />;
  if (!list) return <Loading label={t('loadingWorkspaces')} />;
  return <>
    <div className="drp-source-heading-actions drp-platform-actions">
      <button className="drp-button" onClick={() => setRetry(value => value + 1)}>{t('refresh')}</button>
      <button className="drp-button drp-button-primary" onClick={() => { setCreating(true); setNotice(''); }}>{t('createWorkspaceButton')}</button>
    </div>
    {oneTime && <OneTimePassword loginName={oneTime.loginName} password={oneTime.password} onDone={() => setOneTime(null)} />}
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    {creating && <CreateWorkspace client={client} list={list} onCancel={() => setCreating(false)} onCreated={created => {
      replace(created.workspace); setSelectedKey(key(created.workspace)); setCreating(false);
      setNotice(t(created.accountCreated ? 'created' : 'createdExisting', { workspace: created.workspace.tenantName, admin: created.admin.displayName }));
      if (created.temporaryPassword) setOneTime({ loginName: created.admin.loginName, password: created.temporaryPassword });
    }} />}
    <div className="drp-manager-grid">
      <aside className="drp-manager-library"><div className="drp-panel-label"><span className="drp-step">{String(list.workspaces.length).padStart(2, '0')}</span><h2>{t('workspaces')}</h2></div>
        <input className="drp-input drp-source-search" aria-label={t('searchWorkspaces')} placeholder={t('searchPlaceholder')} value={search} onChange={event => setSearch(event.target.value)} />
        {visible.length ? <div className="drp-draft-list">{visible.map(item => <button key={key(item)} className={`drp-draft-item drp-source-item ${selectedKey === key(item) ? 'active' : ''}`}
          aria-current={selectedKey === key(item) ? 'true' : undefined} onClick={() => setSelectedKey(key(item))}>
          <strong>{item.tenantName}</strong><span>{item.tenantId} · {item.appName}</span>
          <span className="drp-source-badges"><span className={`drp-badge ${item.enabled ? 'drp-badge-success' : 'drp-badge-subtle'}`}>{item.enabled ? t('on') : t('off')}</span>
            <span className="drp-badge">{t('people', { count: item.counts.members })}</span>{item.admins === 0 && <span className="drp-badge drp-badge-warning">{t('noAdmin')}</span>}</span>
        </button>)}</div>
          : <div className="drp-empty drp-empty-compact">{list.workspaces.length ? <><h3>{t('noMatchTitle')}</h3><p>{t('noMatchBody')}</p></> : <><h3>{t('emptyTitle')}</h3><p>{t('emptyBody')}</p></>}</div>}
      </aside>
      <div className="drp-manager-form">
        {selected ? <WorkspaceDetail key={key(selected)} client={client} workspace={selected} publicLinksAvailable={list.publicLinksAvailable} onSaved={replace} />
          : <div className="drp-empty"><h3>{t('selectTitle')}</h3><p>{t('selectBody')}</p></div>}
      </div>
    </div>
  </>;
}

function CreateWorkspace({ client, list, onCancel, onCreated }: { client: ReportingClient; list: PlatformWorkspaceList; onCancel: () => void;
  onCreated: (created: Awaited<ReturnType<ReportingClient['createPlatformWorkspace']>>) => void }) {
  const t = useT(platformManagerMessages);
  const [form, setForm] = useState({ tenantId: '', tenantName: '', appId: list.defaultAppId ?? list.applications[0]?.appId ?? '', loginName: '', displayName: '', email: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (patch: Partial<typeof form>) => setForm(current => ({ ...current, ...patch }));
  const idValid = ID.test(form.tenantId.trim());
  const ready = idValid && !!form.tenantName.trim() && !!form.appId && LOGIN.test(form.loginName.trim());
  async function submit() {
    setBusy(true); setError(null);
    try {
      onCreated(await client.createPlatformWorkspace({ tenantId: form.tenantId.trim(), tenantName: form.tenantName.trim(), appId: form.appId,
        firstAdmin: { loginName: form.loginName.trim(), ...(form.displayName.trim() ? { displayName: form.displayName.trim() } : {}), ...(form.email.trim() ? { email: form.email.trim() } : {}) } }));
    } catch (reason) { setError(reason); } finally { setBusy(false); }
  }
  return <section className="drp-source-panel" aria-label={t('createWorkspace')}>
    <div className="drp-manager-form-heading"><div><h2>{t('createWorkspace')}</h2><p>{t('createIntro')}</p></div>
      <button className="drp-button drp-button-small" onClick={onCancel}>{t('cancel')}</button></div>
    <div className="drp-manager-metadata">
      <div><label className="drp-label" htmlFor="drp-pm-name">{t('workspaceName')}</label><input id="drp-pm-name" className="drp-input" value={form.tenantName} maxLength={200} placeholder={t('workspaceNamePlaceholder')} onChange={event => set({ tenantName: event.target.value })} /></div>
      <div><label className="drp-label" htmlFor="drp-pm-id">{t('workspaceId')}</label><input id="drp-pm-id" className="drp-input" value={form.tenantId} maxLength={64} autoComplete="off" placeholder="acme"
        aria-invalid={!!form.tenantId && !idValid} aria-describedby="drp-pm-id-help" onChange={event => set({ tenantId: event.target.value })} />
        <small id="drp-pm-id-help" className="drp-manager-help">{t('workspaceIdHelp')}</small></div>
      {list.applications.length > 1 && <div><span className="drp-label" aria-hidden="true">{t('application')}</span>
        <Select label={t('application')} value={form.appId} options={list.applications.map(app => ({ value: app.appId, label: app.name }))} onChange={value => set({ appId: value })} /></div>}
    </div>
    <fieldset className="drp-access-group"><legend>{t('firstAdmin')}</legend>
      <div className="drp-manager-metadata">
        <div><label className="drp-label" htmlFor="drp-pm-login">{t('loginName')}</label><input id="drp-pm-login" className="drp-input" value={form.loginName} maxLength={100} autoComplete="off" placeholder="acme.admin" onChange={event => set({ loginName: event.target.value })} />
          <small className="drp-manager-help">{t('loginHelp')}</small></div>
        <div><label className="drp-label" htmlFor="drp-pm-display">{t('displayNameNew')}</label><input id="drp-pm-display" className="drp-input" value={form.displayName} maxLength={200} onChange={event => set({ displayName: event.target.value })} /></div>
        <div className="drp-manager-span"><label className="drp-label" htmlFor="drp-pm-email">{t('emailNew')}</label><input id="drp-pm-email" className="drp-input" type="email" value={form.email} maxLength={254} onChange={event => set({ email: event.target.value })} /></div>
      </div>
    </fieldset>
    {!list.applications.length && <div className="drp-notice drp-notice-error" role="alert">{t('noApplication')}</div>}
    {error !== null && <ErrorNotice error={error} />}
    <div className="drp-manager-actions"><button className="drp-button drp-button-primary" disabled={!ready || busy} onClick={() => void submit()}>{busy ? t('creating') : t('createWorkspaceSubmit')}</button></div>
  </section>;
}

function WorkspaceDetail({ client, workspace, publicLinksAvailable, onSaved }: { client: ReportingClient; workspace: PlatformWorkspace; publicLinksAvailable: boolean; onSaved: (workspace: PlatformWorkspace) => void }) {
  const t = useT(platformManagerMessages);
  const { formatDate, formatNumber } = useI18n();
  const [draft, setDraft] = useState({ tenantName: workspace.tenantName, enabled: workspace.enabled, publicLinksEnabled: workspace.publicLinksEnabled });
  useLayoutEffect(() => { setDraft({ tenantName: workspace.tenantName, enabled: workspace.enabled, publicLinksEnabled: workspace.publicLinksEnabled }); }, [workspace]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [confirmOff, setConfirmOff] = useState(false);
  const dirty = draft.tenantName !== workspace.tenantName || draft.enabled !== workspace.enabled || draft.publicLinksEnabled !== workspace.publicLinksEnabled;
  async function save() {
    setBusy(true); setError(null); setNotice(''); setConfirmOff(false);
    try { const saved = await client.updatePlatformWorkspace(workspace.tenantId, workspace.appId, { ...draft, tenantName: draft.tenantName.trim() }); onSaved(saved); setNotice(t('saved', { name: saved.tenantName })); }
    catch (reason) { setError(reason); } finally { setBusy(false); }
  }
  const counts = workspace.counts;
  return <>
    <div className="drp-manager-form-heading"><div><h2>{workspace.tenantName}</h2><p>{workspace.tenantId} · {workspace.appName}{workspace.createdAt ? ` · ${t('createdOn', { date: formatDate(workspace.createdAt) })}` : ''}</p></div></div>
    <dl className="drp-platform-counts" aria-label={t('countsLabel')}>
      <div><dt>{t('count.people')}</dt><dd>{formatNumber(counts.members)}</dd></div><div><dt>{t('count.admins')}</dt><dd>{formatNumber(workspace.admins)}</dd></div><div><dt>{t('count.dataSources')}</dt><dd>{formatNumber(counts.dataSources)}</dd></div>
      <div><dt>{t('count.datasets')}</dt><dd>{formatNumber(counts.datasets)}</dd></div><div><dt>{t('count.reports')}</dt><dd>{formatNumber(counts.reports)}</dd></div><div><dt>{t('count.apiClients')}</dt><dd>{formatNumber(counts.apiClients)}</dd></div>
    </dl>
    <div className="drp-manager-metadata">
      <div className="drp-manager-span"><label className="drp-label" htmlFor="drp-pm-rename">{t('workspaceName')}</label><input id="drp-pm-rename" className="drp-input" value={draft.tenantName} maxLength={200} disabled={busy} onChange={event => setDraft({ ...draft, tenantName: event.target.value })} />
        <small className="drp-manager-help">{t('renameHelp')}</small></div>
    </div>
    <fieldset className="drp-access-group" disabled={busy}><legend>{t('state')}</legend>
      <Toggle label={t('workspaceOn')} checked={draft.enabled} onChange={enabled => setDraft({ ...draft, enabled })} />
      <Toggle label={t('publicLinks')} checked={draft.publicLinksEnabled} disabled={!publicLinksAvailable} onChange={publicLinksEnabled => setDraft({ ...draft, publicLinksEnabled })} />
      {!publicLinksAvailable && <small className="drp-manager-help">{t('publicLinksOffServer')}</small>}
    </fieldset>
    {confirmOff && <div className="drp-notice drp-notice-error" role="alertdialog" aria-label={t('turnOffWorkspace')}>
      <p><strong>{t('turnOffWorkspaceTitle', { name: workspace.tenantName })}</strong> {t('turnOffWorkspaceBody')}</p>
      <div className="drp-sign-in-actions"><button className="drp-button drp-button-danger" onClick={() => void save()}>{t('turnOff')}</button><button className="drp-button" onClick={() => setConfirmOff(false)}>{t('keepOn')}</button></div></div>}
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    {error !== null && <ErrorNotice error={error} />}
    <div className="drp-manager-actions"><button className="drp-button drp-button-primary" disabled={!dirty || !draft.tenantName.trim() || busy}
      onClick={() => workspace.enabled && !draft.enabled ? setConfirmOff(true) : void save()}>{busy ? t('saving') : t('saveWorkspace')}</button></div>
    <WorkspaceAdmins client={client} workspace={workspace} />
  </>;
}

function WorkspaceAdmins({ client, workspace }: { client: ReportingClient; workspace: PlatformWorkspace }) {
  const t = useT(platformManagerMessages);
  const [admins, setAdmins] = useState<PlatformWorkspaceAdmin[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [login, setLogin] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setAdmins(null); setError(null);
    client.listWorkspaceAdmins(workspace.tenantId, workspace.appId, controller.signal).then(next => { if (!controller.signal.aborted) setAdmins(next); }, reason => { if (!controller.signal.aborted) setError(reason); });
    return () => controller.abort();
  }, [client, workspace.tenantId, workspace.appId]);
  async function add() {
    setBusy('add'); setActionError(null); setNotice('');
    try {
      const added = await client.addWorkspaceAdmin(workspace.tenantId, workspace.appId, { loginName: login.trim() });
      setAdmins(current => [...(current ?? []).filter(item => item.userId !== added.userId), added].sort((a, b) => a.displayName.localeCompare(b.displayName)));
      setLogin(''); setNotice(t('adminAdded', { name: added.displayName, workspace: workspace.tenantName }));
    } catch (reason) { setActionError(reason); } finally { setBusy(null); }
  }
  async function remove(admin: PlatformWorkspaceAdmin) {
    setBusy(admin.userId); setActionError(null); setNotice('');
    try { await client.removeWorkspaceAdmin(workspace.tenantId, workspace.appId, admin.userId); setAdmins(current => (current ?? []).filter(item => item.userId !== admin.userId)); setNotice(t('adminRemoved', { name: admin.displayName })); }
    catch (reason) { setActionError(reason); } finally { setBusy(null); }
  }
  return <section className="drp-platform-admins" aria-labelledby="drp-pm-admins">
    <h3 id="drp-pm-admins">{t('administrators')}</h3>
    {error !== null ? <ErrorNotice error={error} /> : !admins ? <Loading label={t('loadingAdmins')} /> : admins.length === 0
      ? <p className="drp-manager-help">{t('noAdmins')}</p>
      : <ul className="drp-platform-admin-list">{admins.map(admin => <li key={admin.userId}><span><strong>{admin.displayName}</strong> <span className="drp-manager-help">{admin.loginName}</span>
        {admin.viaGroup && <span className="drp-badge">{t('viaGroup')}</span>}{!admin.enabled && <span className="drp-badge drp-badge-subtle">{t('turnedOff')}</span>}</span>
        <button className="drp-button drp-button-small" disabled={!!busy || admin.viaGroup} aria-label={t('removeAdmin', { name: admin.displayName })}
          title={admin.viaGroup ? t('viaGroupHint') : undefined} onClick={() => void remove(admin)}>{busy === admin.userId ? t('removing') : t('remove')}</button></li>)}</ul>}
    <div className="drp-platform-add"><label className="drp-label" htmlFor="drp-pm-admin-login">{t('addAdminLabel')}</label>
      <div className="drp-platform-add-row"><input id="drp-pm-admin-login" className="drp-input" value={login} maxLength={100} autoComplete="off" onChange={event => setLogin(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && LOGIN.test(login.trim()) && !busy) void add(); }} />
        <button className="drp-button" disabled={!LOGIN.test(login.trim()) || !!busy} onClick={() => void add()}>{busy === 'add' ? t('adding') : t('add')}</button></div></div>
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    {actionError !== null && <ErrorNotice error={actionError} />}
  </section>;
}

function AccountsPanel({ client, currentUserId }: { client: ReportingClient; currentUserId?: string }) {
  const t = useT(platformManagerMessages);
  const [login, setLogin] = useState('');
  const [account, setAccount] = useState<PlatformAccount | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [confirmOff, setConfirmOff] = useState(false);
  const [oneTime, setOneTime] = useState<{ loginName: string; password: string } | null>(null);
  async function act<T>(kind: string, action: () => Promise<T>): Promise<T | null> {
    setBusy(kind); setError(null); setNotice(''); setConfirmOff(false);
    try { return await action(); } catch (reason) { setError(reason); return null; } finally { setBusy(null); }
  }
  async function find() { setAccount(null); setOneTime(null); const found = await act('find', () => client.lookupPlatformAccount({ loginName: login.trim() })); if (found) setAccount(found); }
  const self = account?.userId === currentUserId;
  return <div className="drp-platform-accounts">
    <p className="drp-manager-help">{t('accountsIntro')}</p>
    <div className="drp-platform-add"><label className="drp-label" htmlFor="drp-pm-account-login">{t('exactLogin')}</label>
      <div className="drp-platform-add-row"><input id="drp-pm-account-login" className="drp-input" value={login} maxLength={100} autoComplete="off" onChange={event => setLogin(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && LOGIN.test(login.trim()) && !busy) void find(); }} />
        <button className="drp-button drp-button-primary" disabled={!LOGIN.test(login.trim()) || !!busy} onClick={() => void find()}>{busy === 'find' ? t('finding') : t('findAccount')}</button></div></div>
    {oneTime && <OneTimePassword loginName={oneTime.loginName} password={oneTime.password} onDone={() => setOneTime(null)} />}
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    {error !== null && <ErrorNotice error={error} />}
    {account && <section className="drp-source-panel" aria-label={t('account', { loginName: account.loginName })}>
      <div className="drp-manager-form-heading"><div><h2>{account.displayName}</h2><p>{account.loginName}{account.email ? ` · ${account.email}` : ''}</p></div></div>
      <p className="drp-source-badges"><span className={`drp-badge ${account.enabled ? 'drp-badge-success' : 'drp-badge-subtle'}`}>{account.enabled ? t('canSignIn') : t('turnedOff')}</span>
        {account.locked && <span className="drp-badge drp-badge-warning">{t('locked')}</span>}<span className="drp-badge">{t('workspaceCount', { count: account.workspaces })}</span>
        {account.isPlatformAdmin && <span className="drp-badge">{t('platformAdmin')}</span>}</p>
      {confirmOff && <div className="drp-notice drp-notice-error" role="alertdialog" aria-label={t('turnOffAccount')}>
        <p><strong>{t('turnOffAccountTitle', { name: account.displayName })}</strong> {t('turnOffAccountBody')}</p>
        <div className="drp-sign-in-actions"><button className="drp-button drp-button-danger" onClick={() => void act('enable', () => client.setPlatformAccountEnabled(account.userId, false)).then(next => { if (next) { setAccount(next); setNotice(t('accountTurnedOff', { name: next.displayName })); } })}>{t('turnOff')}</button>
          <button className="drp-button" onClick={() => setConfirmOff(false)}>{t('cancel')}</button></div></div>}
      <div className="drp-manager-actions">
        <button className="drp-button" disabled={!!busy} onClick={() => void act('reset', () => client.resetPlatformAccountPassword(account.userId)).then(reset => { if (reset) setOneTime({ loginName: account.loginName, password: reset.temporaryPassword }); })}>{busy === 'reset' ? t('resetting') : t('resetPassword')}</button>
        {account.locked && <button className="drp-button" disabled={!!busy} onClick={() => void act('unlock', () => client.unlockPlatformAccount(account.userId)).then(next => { if (next) { setAccount(next); setNotice(t('canSignInAgain', { name: next.displayName })); } })}>{busy === 'unlock' ? t('unlocking') : t('unlock')}</button>}
        {account.enabled
          ? <button className="drp-button drp-button-danger" disabled={!!busy || self} title={self ? t('selfOff') : undefined} onClick={() => setConfirmOff(true)}>{t('turnAccountOff')}</button>
          : <button className="drp-button" disabled={!!busy} onClick={() => void act('enable', () => client.setPlatformAccountEnabled(account.userId, true)).then(next => { if (next) { setAccount(next); setNotice(t('canSignInAgain', { name: next.displayName })); } })}>{t('turnAccountOn')}</button>}
      </div>
    </section>}
  </div>;
}
