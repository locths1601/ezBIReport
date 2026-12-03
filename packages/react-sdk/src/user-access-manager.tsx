import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ReportingClient } from '@drp/client';
import type { AdminAccessCatalog, AdminAuthorRights, AdminUpdateUserRequest, AdminUser, Role } from '@drp/contracts';
import { AccessGrants } from './access-grants';
import { GroupManager, useRoleText } from './group-manager';
import { ErrorNotice, Loading } from './shared';
import { Select } from './ui';
import { useReportingClient } from './context';
import { useI18n, useT, type Translate } from './i18n/core';
import { userAccessManagerMessages } from './i18n/messages/userAccessManager';

type T = Translate<typeof userAccessManagerMessages.en>;
type RoleText = ReturnType<typeof useRoleText>;

export interface UserAccessManagerProps {
  client?: ReportingClient;
  /** The signed-in administrator; they cannot disable themselves or drop their own administrator rights. */
  currentUserId?: string;
}

const LOGIN = /^[A-Za-z0-9][A-Za-z0-9._@-]{2,99}$/;

/** ADR-031: the flags of a preset role; the server applies the same mapping. */
function preset(role: Role, allDataSources: boolean): Pick<AdminUpdateUserRequest, 'isAdmin' | 'canCreateReports' | 'author'> {
  const engineer = role === 'dataEngineer' || role === 'admin';
  return { isAdmin: role === 'admin', canCreateReports: role !== 'viewer', author: { discover: engineer, manage: engineer, publish: engineer, manageSources: role === 'admin' || (role === 'dataEngineer' && allDataSources) } };
}

function toDraft(user: AdminUser): AdminUpdateUserRequest {
  return {
    displayName: user.displayName, ...(user.email ? { email: user.email } : {}), enabled: user.enabled, isAdmin: user.isAdmin,
    canCreateReports: user.canCreateReports, author: { ...user.author }, datasets: user.datasets.map(item => ({ ...item })), artifacts: user.artifacts.map(item => ({ ...item })),
    ...(user.role !== 'custom' ? { role: user.role } : {}),
  };
}

const AUTHOR_KEYS: (keyof AdminAuthorRights)[] = ['discover', 'manage', 'publish', 'manageSources'];

/** What a person gets only through their groups: capabilities, datasets and reports beyond their own. */
function fromGroups(user: AdminUser, catalog: AdminAccessCatalog, t: T): string[] {
  const lines: string[] = [];
  const effective = user.effective;
  const capabilities: string[] = [];
  if (effective.isAdmin && !user.isAdmin) capabilities.push(t('fromGroups.admin'));
  if (effective.canCreateReports && !user.canCreateReports) capabilities.push(t('fromGroups.createReports'));
  for (const key of AUTHOR_KEYS) if (effective.author[key] && !user.author[key]) capabilities.push(t(`author.${key}`));
  if (capabilities.length) lines.push(capabilities.join(', '));
  const datasetName = (id: string) => catalog.datasets.find(item => item.id === id)?.name ?? id;
  const extraDatasets = effective.datasets.filter(grant => { const own = user.datasets.find(item => item.datasetId === grant.datasetId); return !own || (grant.canQuery && !own.canQuery); });
  if (extraDatasets.length) lines.push(t('fromGroups.datasets', { names: extraDatasets.map(grant => datasetName(grant.datasetId)).join(', ') }));
  const artifactName = (id: string) => catalog.artifacts.find(item => item.id === id)?.name ?? id;
  const rights = ['canRead', 'canExecute', 'canExport', 'canEdit', 'canPublish'] as const;
  const extraArtifacts = effective.artifacts.filter(grant => { const own = user.artifacts.find(item => item.artifactId === grant.artifactId); return !own || rights.some(right => grant[right] && !own[right]); });
  if (extraArtifacts.length) lines.push(t('fromGroups.reports', { names: extraArtifacts.map(grant => artifactName(grant.artifactId)).join(', ') }));
  return lines;
}

function status(user: AdminUser, t: T): { label: string; tone: string } {
  if (!user.enabled) return { label: t('status.disabled'), tone: '' };
  if (user.locked) return { label: t('status.locked'), tone: 'drp-badge-warning' };
  if (user.mustChangePassword) return { label: t('status.mustChangePassword'), tone: 'drp-badge-warning' };
  return { label: t('status.active'), tone: 'drp-badge-success' };
}

function roleLabels(user: AdminUser, t: T, roleText: RoleText): string[] {
  const roles = [user.role === 'custom' ? t('custom') : roleText.label(user.role)];
  if (user.effective.isAdmin && !user.isAdmin) roles.push(t('adminViaGroup'));
  if (user.groups.length) roles.push(t('groups', { count: user.groups.length }));
  return roles;
}

/** A password the administrator copies once and hands over; it is not shown again. */
export function OneTimePassword({ loginName, password, onDone }: { loginName: string; password: string; onDone: () => void }) {
  const t = useT(userAccessManagerMessages);
  const [copied, setCopied] = useState(false);
  return <div className="drp-notice drp-notice-success drp-one-time-password" role="status">
    <p><strong>{t('oneTimeTitle', { loginName })}</strong> {t('oneTimeBody')}</p>
    <div className="drp-one-time-password-row"><code aria-label={t('temporaryPassword')}>{password}</code>
      <button type="button" className="drp-button drp-button-small" onClick={() => { void navigator.clipboard?.writeText(password).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? t('copied') : t('copy')}</button>
      <button type="button" className="drp-button drp-button-small" onClick={onDone}>{t('done')}</button></div>
  </div>;
}

export function UserAccessManager({ client: propClient, currentUserId }: UserAccessManagerProps) {
  const client = useReportingClient(propClient);
  const t = useT(userAccessManagerMessages);
  const { formatDateTime } = useI18n();
  const roleText = useRoleText();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [catalog, setCatalog] = useState<AdminAccessCatalog | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<AdminUpdateUserRequest | null>(null);
  const [busy, setBusy] = useState<'save' | 'create' | 'existing' | 'reset' | 'unlock' | null>(null);
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  // ADR-032 D5: add a person who already has a DRP account (exact login name).
  const [addingExisting, setAddingExisting] = useState(false);
  const [existingLogin, setExistingLogin] = useState('');
  const [newUser, setNewUser] = useState({ loginName: '', displayName: '', email: '' });
  const [oneTime, setOneTime] = useState<{ loginName: string; password: string } | null>(null);
  const [tab, setTab] = useState<'people' | 'groups'>('people');
  const tabRefs = useRef<Record<'people' | 'groups', HTMLButtonElement | null>>({ people: null, groups: null });

  useEffect(() => {
    const controller = new AbortController();
    setUsers(null); setError(null);
    Promise.all([client.listUsers(controller.signal), client.getAccessCatalog(controller.signal)])
      .then(([list, access]) => { if (!controller.signal.aborted) { setUsers(list); setCatalog(access); } })
      .catch(reason => { if (!controller.signal.aborted) setError(reason); });
    return () => controller.abort();
  }, [client, retry]);

  const selected = users?.find(user => user.id === selectedId) ?? null;
  // Layout effect: the form matches the saved person before the next click, so an edit right after Save is not overwritten.
  useLayoutEffect(() => { setDraft(selected ? toDraft(selected) : null); setActionError(null); }, [selectedId, users]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (users ?? []).filter(user => !needle || `${user.displayName} ${user.loginName} ${user.email ?? ''}`.toLowerCase().includes(needle));
  }, [users, search]);
  const dirty = !!selected && !!draft && JSON.stringify(toDraft(selected)) !== JSON.stringify(draft);
  const self = selected?.id === currentUserId;

  /** Group changes alter people's effective access: reload the people in place, keeping the page as it is. */
  function refreshUsers() {
    client.listUsers().then(list => setUsers(list)).catch(() => { /* the next Refresh shows the error */ });
  }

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

  async function addExisting() {
    const added = await act('existing', () => client.addExistingUser({ loginName: existingLogin.trim() }));
    if (!added) return;
    replace(added);
    setAddingExisting(false); setExistingLogin('');
    setSelectedId(added.id);
    setNotice(t('addedExisting', { name: added.displayName }));
  }

  async function save() {
    if (!selected || !draft) return;
    const updated = await act('save', () => client.updateUser(selected.id, draft));
    if (updated) { replace(updated); setNotice(t('saved', { name: updated.displayName })); }
  }

  async function resetPassword() {
    if (!selected) return;
    const reset = await act('reset', () => client.resetUserPassword(selected.id));
    if (reset) { setOneTime({ loginName: selected.loginName, password: reset.temporaryPassword }); setRetry(value => value + 1); }
  }

  async function unlock() {
    if (!selected) return;
    const updated = await act('unlock', () => client.unlockUser(selected.id));
    if (updated) { replace(updated); setNotice(t('unlocked', { name: updated.displayName })); }
  }

  if (error !== null) return <section className="drp drp-user-manager"><ErrorNotice error={error} retry={() => setRetry(value => value + 1)} /></section>;
  if (!users || !catalog) return <div className="drp"><Loading label={t('loading')} /></div>;

  const canCreate = LOGIN.test(newUser.loginName.trim()) && !!newUser.displayName.trim();
  const groupLines = selected ? fromGroups(selected, catalog, t) : [];
  const draftRole: Role | 'custom' = draft?.role ?? 'custom';
  function onTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = tab === 'people' ? 'groups' : 'people';
    setTab(next); tabRefs.current[next]?.focus();
  }
  const tabs = <div role="tablist" aria-label={t('sections')} className="drp-tablist drp-ds-tabs">
    {(['people', 'groups'] as const).map(id => <button key={id} ref={element => { tabRefs.current[id] = element; }} type="button" role="tab" id={`drp-uam-${id}-tab`} aria-controls={`drp-uam-${id}-panel`}
      aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} className={`drp-tab${tab === id ? ' active' : ''}`} onClick={() => setTab(id)} onKeyDown={onTabKeyDown}>{id === 'people' ? t('people') : t('groups')}</button>)}
  </div>;
  if (tab === 'groups') return <section className="drp drp-dataset-manager drp-user-manager">
    <div className="drp-section-heading"><div><span className="drp-eyebrow">{t('eyebrow')}</span><h1>{t('title')}</h1><p>{t('groupsIntro')}</p></div></div>
    {tabs}
    <div role="tabpanel" id="drp-uam-groups-panel" aria-labelledby="drp-uam-groups-tab"><GroupManager client={client} users={users} catalog={catalog} onChanged={refreshUsers} /></div>
  </section>;
  return <section className="drp drp-dataset-manager drp-user-manager" id="drp-uam-people-panel" aria-labelledby="drp-uam-people-tab">
    <div className="drp-section-heading"><div><span className="drp-eyebrow">{t('eyebrow')}</span><h1>{t('title')}</h1><p>{t('peopleIntro')}</p></div>
      <div className="drp-source-heading-actions"><button className="drp-button" onClick={() => setRetry(value => value + 1)} disabled={!!busy}>{t('refresh')}</button><button className="drp-button" onClick={() => { setAddingExisting(true); setAdding(false); setActionError(null); }} disabled={!!busy}>{t('addExistingButton')}</button><button className="drp-button drp-button-primary" onClick={() => { setAdding(true); setAddingExisting(false); setActionError(null); }} disabled={!!busy}>{t('addUserButton')}</button></div></div>
    {tabs}
    {oneTime && <OneTimePassword loginName={oneTime.loginName} password={oneTime.password} onDone={() => setOneTime(null)} />}
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    {addingExisting && <section className="drp-source-panel" aria-label={t('addExisting')}>
      <div className="drp-manager-form-heading"><div><h2>{t('addExisting')}</h2><p>{t('addExistingIntro')}</p></div><button className="drp-button drp-button-small" onClick={() => setAddingExisting(false)}>{t('cancel')}</button></div>
      <div className="drp-manager-metadata"><div className="drp-manager-span"><label className="drp-label" htmlFor="drp-existing-login">{t('exactLogin')}</label>
        <input id="drp-existing-login" className="drp-input" value={existingLogin} maxLength={100} autoComplete="off" placeholder="hr.viewer" onChange={event => setExistingLogin(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && LOGIN.test(existingLogin.trim()) && !busy) void addExisting(); }} />
        <small className="drp-manager-help">{t('noCrossSearch')}</small></div></div>
      {actionError !== null && <ErrorNotice error={actionError} />}
      <div className="drp-manager-actions"><button className="drp-button drp-button-primary" disabled={!LOGIN.test(existingLogin.trim()) || !!busy} onClick={() => void addExisting()}>{busy === 'existing' ? t('adding') : t('addToWorkspace')}</button></div>
    </section>}
    {adding && <section className="drp-source-panel" aria-label={t('addUser')}>
      <div className="drp-manager-form-heading"><div><h2>{t('addUser')}</h2><p>{t('addUserIntro')}</p></div><button className="drp-button drp-button-small" onClick={() => setAdding(false)}>{t('cancel')}</button></div>
      <div className="drp-manager-metadata">
        <div><label className="drp-label" htmlFor="drp-new-login">{t('loginName')}</label><input id="drp-new-login" className="drp-input" value={newUser.loginName} maxLength={100} autoComplete="off" placeholder="hr.viewer" onChange={event => setNewUser(value => ({ ...value, loginName: event.target.value }))} /><small className="drp-manager-help">{t('loginHelp')}</small></div>
        <div><label className="drp-label" htmlFor="drp-new-name">{t('displayName')}</label><input id="drp-new-name" className="drp-input" value={newUser.displayName} maxLength={200} placeholder="Nguyễn Văn A" onChange={event => setNewUser(value => ({ ...value, displayName: event.target.value }))} /></div>
        <div className="drp-manager-span"><label className="drp-label" htmlFor="drp-new-email">{t('emailOptional')}</label><input id="drp-new-email" className="drp-input" type="email" value={newUser.email} maxLength={254} onChange={event => setNewUser(value => ({ ...value, email: event.target.value }))} /></div>
      </div>
      {actionError !== null && <ErrorNotice error={actionError} />}
      <div className="drp-manager-actions"><button className="drp-button drp-button-primary" disabled={!canCreate || !!busy} onClick={() => void create()}>{busy === 'create' ? t('creating') : t('createUser')}</button></div>
    </section>}
    <div className="drp-manager-grid">
      <aside className="drp-manager-library"><div className="drp-panel-label"><span className="drp-step">{String(users.length).padStart(2, '0')}</span><h2>{t('people')}</h2></div>
        <input className="drp-input drp-source-search" aria-label={t('searchUsers')} placeholder={t('searchPlaceholder')} value={search} onChange={event => setSearch(event.target.value)} />
        {visible.length ? <div className="drp-draft-list">{visible.map(user => { const state = status(user, t); return <button key={user.id} className={`drp-draft-item drp-source-item ${selectedId === user.id ? 'active' : ''}`} aria-current={selectedId === user.id ? 'true' : undefined} onClick={() => setSelectedId(user.id)}>
          <strong>{user.displayName}</strong><span>{user.loginName}</span>
          <span className="drp-source-badges"><span className={`drp-badge ${state.tone}`}>{state.label}</span>{user.accountShared && <span className="drp-badge">{t('sharedAccount')}</span>}{roleLabels(user, t, roleText).map(role => <span key={role} className="drp-badge">{role}</span>)}</span>
        </button>; })}</div> : <div className="drp-empty drp-empty-compact"><h3>{t('noMatchTitle')}</h3><p>{t('noMatchBody')}</p></div>}
      </aside>
      <div className="drp-manager-form">
        {!selected || !draft ? <div className="drp-empty"><h3>{t('selectTitle')}</h3><p>{t('selectBody')}</p></div> : <>
          <div className="drp-manager-form-heading"><div><h2>{selected.displayName}</h2><p>{selected.loginName} · {selected.lastSignInAt ? t('lastSignedIn', { when: formatDateTime(selected.lastSignInAt) }) : t('neverSignedIn')}</p></div>
            <div className="drp-source-heading-actions">{!selected.accountShared && selected.locked && <button className="drp-button drp-button-small" disabled={!!busy} onClick={() => void unlock()}>{busy === 'unlock' ? t('unlocking') : t('unlock')}</button>}
              {!selected.accountShared && <button className="drp-button drp-button-small" disabled={!!busy} onClick={() => void resetPassword()}>{busy === 'reset' ? t('resetting') : t('resetPassword')}</button>}</div></div>
          {selected.accountShared && <p className="drp-notice" id="drp-user-shared">{t('sharedNotice')}{selected.locked ? ` ${t('sharedLocked')}` : ''}</p>}
          <div className="drp-manager-metadata">
            <div><label className="drp-label" htmlFor="drp-user-name">{t('displayName')}</label><input id="drp-user-name" className="drp-input" value={draft.displayName} maxLength={200} disabled={!!busy} readOnly={selected.accountShared} aria-describedby={selected.accountShared ? 'drp-user-shared' : undefined} onChange={event => setDraft({ ...draft, displayName: event.target.value })} /></div>
            <div><label className="drp-label" htmlFor="drp-user-email">{t('email')}</label><input id="drp-user-email" className="drp-input" type="email" value={draft.email ?? ''} maxLength={254} disabled={!!busy} readOnly={selected.accountShared} aria-describedby={selected.accountShared ? 'drp-user-shared' : undefined} onChange={event => setDraft({ ...draft, email: event.target.value || undefined })} /></div>
          </div>
          <fieldset className="drp-access-group" disabled={!!busy}><legend>{t('roleLegend')}</legend>
            <label><input type="checkbox" checked={draft.enabled} disabled={self} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />{t('canSignIn')}</label>
            <div className="drp-role-picker"><span className="drp-label" aria-hidden="true">{t('role')}</span>
              <Select label={t('role')} value={draftRole} disabled={self || !!busy}
                options={[...(draftRole === 'custom' ? [{ value: 'custom', label: t('customOption'), disabled: true }] : []), ...roleText.options]}
                onChange={value => setDraft({ ...draft, role: value as Role, ...preset(value as Role, draft.author.manageSources) })} />
              <small className="drp-manager-help">{draftRole === 'custom' ? t('customHint') : roleText.hint(draftRole)}</small></div>
            {draftRole === 'dataEngineer' && <label><input type="checkbox" checked={draft.author.manageSources} onChange={event => setDraft({ ...draft, ...preset('dataEngineer', event.target.checked) })} />{t('allSources')}</label>}
            {self && <p className="drp-muted">{t('selfNote')}</p>}
          </fieldset>
          <section className="drp-access-group drp-group-access" aria-label={t('fromGroupsTitle')}><h3>{t('fromGroupsTitle')}</h3>
            {selected.groups.length ? <>
              <p className="drp-source-badges">{selected.groups.map(group => <span key={group.id} className={`drp-badge ${group.enabled ? '' : 'drp-badge-warning'}`}>{group.name} · {roleText.label(group.role)}{group.enabled ? '' : ` · ${t('groupDisabled')}`}</span>)}</p>
              {groupLines.length ? <ul>{groupLines.map(line => <li key={line}>{line}</li>)}</ul> : <p className="drp-muted">{t('groupsAddNothing')}</p>}
            </> : <p className="drp-muted">{t('noGroups')}</p>}
          </section>
          <AccessGrants catalog={catalog} datasets={draft.datasets} artifacts={draft.artifacts} disabled={!!busy} onChange={next => setDraft({ ...draft, ...next })} />
          {actionError !== null && <ErrorNotice error={actionError} />}
          <div className="drp-manager-actions"><button className="drp-button" disabled={!dirty || !!busy} onClick={() => setDraft(toDraft(selected))}>{t('discard')}</button>
            <button className="drp-button drp-button-primary" disabled={!dirty || !draft.displayName.trim() || !!busy} onClick={() => void save()}>{busy === 'save' ? t('saving') : t('saveAccess')}</button></div>
        </>}
      </div>
    </div>
  </section>;
}
