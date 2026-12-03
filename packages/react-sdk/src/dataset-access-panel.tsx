import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { AdminApiClient, AdminDatasetGrant, AdminGroup, AdminGroupWrite, AdminUpdateApiClientRequest, AdminUpdateUserRequest, AdminUser } from '@drp/contracts';
import { ErrorNotice, Loading } from './shared';
import { useRoleText } from './group-manager';
import { useT } from './i18n/core';
import { datasetManagerMessages } from './i18n/messages/datasetManager';

export interface DatasetGrantFlags {
  canRead: boolean;
  canQuery: boolean;
}

type RecipientKind = 'groups' | 'users' | 'clients';
type GrantOverrides = Record<RecipientKind, Record<string, DatasetGrantFlags>>;

const EMPTY_OVERRIDES: GrantOverrides = { groups: {}, users: {}, clients: {} };
const NO_GRANT: DatasetGrantFlags = { canRead: false, canQuery: false };

function normalizeFlags(flags: DatasetGrantFlags): DatasetGrantFlags {
  return flags.canQuery ? { canRead: true, canQuery: true } : flags.canRead ? { canRead: true, canQuery: false } : NO_GRANT;
}

function sameFlags(a: DatasetGrantFlags, b: DatasetGrantFlags): boolean {
  return a.canRead === b.canRead && a.canQuery === b.canQuery;
}

function grantFor(grants: AdminDatasetGrant[], datasetId: string): DatasetGrantFlags {
  const key = datasetId.trim().toLowerCase();
  if (!key) return NO_GRANT;
  const hit = grants.find(item => item.datasetId.toLowerCase() === key);
  return hit ? normalizeFlags({ canRead: hit.canRead, canQuery: hit.canQuery }) : NO_GRANT;
}

function withDatasetGrant(grants: AdminDatasetGrant[], datasetId: string, flags: DatasetGrantFlags): AdminDatasetGrant[] {
  const key = datasetId.toLowerCase();
  const rest = grants.filter(item => item.datasetId.toLowerCase() !== key).map(item => ({ ...item }));
  const next = normalizeFlags(flags);
  return next.canRead ? [...rest, { datasetId, canRead: true, canQuery: next.canQuery }] : rest;
}

function userUpdateRequest(user: AdminUser, datasets: AdminDatasetGrant[]): AdminUpdateUserRequest {
  return {
    displayName: user.displayName,
    ...(user.email ? { email: user.email } : {}),
    enabled: user.enabled,
    isAdmin: user.isAdmin,
    canCreateReports: user.canCreateReports,
    author: { ...user.author },
    datasets,
    artifacts: user.artifacts.map(item => ({ ...item })),
    ...(user.role !== 'custom' ? { role: user.role } : {}),
  };
}

function groupWriteRequest(group: AdminGroup, datasets: AdminDatasetGrant[]): AdminGroupWrite {
  return {
    name: group.name,
    ...(group.description ? { description: group.description } : {}),
    role: group.role,
    enabled: group.enabled,
    memberIds: group.members.map(member => member.userId),
    datasets,
    artifacts: group.artifacts.map(item => ({ ...item })),
    sources: group.sources.map(item => ({ ...item })),
  };
}

function apiClientUpdateRequest(apiClient: AdminApiClient, datasets: AdminDatasetGrant[]): AdminUpdateApiClientRequest {
  return {
    name: apiClient.name,
    enabled: apiClient.enabled,
    scopes: [...apiClient.scopes],
    ...(apiClient.expiresAt ? { expiresAt: apiClient.expiresAt } : {}),
    datasets,
    artifacts: apiClient.artifacts.map(item => ({ ...item })),
  };
}

export type DatasetAccessStatus = 'idle' | 'unavailable' | 'loading' | 'ready' | 'forbidden' | 'error';

export interface DatasetAccessController {
  status: DatasetAccessStatus;
  loadError: unknown;
  saveError: unknown;
  saving: boolean;
  groups: AdminGroup[];
  users: AdminUser[];
  clients: AdminApiClient[];
  dirty: boolean;
  pendingCount: number;
  savedGrantedTotal: number;
  draftGrantedCounts: { groups: number; users: number; clients: number };
  flagsOf: (kind: RecipientKind, id: string) => DatasetGrantFlags;
  setFlags: (kind: RecipientKind, id: string, next: DatasetGrantFlags) => void;
  setManyFlags: (kind: RecipientKind, ids: string[], next: DatasetGrantFlags) => void;
  discard: () => void;
  reload: () => void;
  savePending: (targetDatasetId: string, signal?: AbortSignal) => Promise<{ saved: number; failed: unknown | null }>;
}

export function useDatasetAccess({
  client,
  datasetId,
  enabled,
  active,
}: {
  client: ReportingClient;
  datasetId: string;
  enabled: boolean | undefined;
  active: boolean;
}): DatasetAccessController {
  const supported = typeof client.listUsers === 'function' && typeof client.listGroups === 'function';
  const [status, setStatus] = useState<DatasetAccessStatus>('idle');
  const [loadError, setLoadError] = useState<unknown>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [groups, setGroups] = useState<AdminGroup[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [clients, setClients] = useState<AdminApiClient[]>([]);
  const [overrides, setOverrides] = useState<GrantOverrides>(EMPTY_OVERRIDES);
  const [reloadTick, setReloadTick] = useState(0);
  const loadedKeyRef = useRef<{ client: ReportingClient; tick: number } | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  useEffect(() => {
    if (loadedKeyRef.current?.client !== client) {
      loadedKeyRef.current = null;
      setGroups([]);
      setUsers([]);
      setClients([]);
      setOverrides(EMPTY_OVERRIDES);
      setLoadError(null);
      setSaveError(null);
      setStatus('idle');
    }
  }, [client]);

  useEffect(() => {
    if (enabled === false) { setStatus('idle'); return; }
    if (!supported) { setStatus('unavailable'); return; }
    if (!active) return;
    if (loadedKeyRef.current && loadedKeyRef.current.client === client && loadedKeyRef.current.tick === reloadTick && (status === 'ready' || status === 'forbidden')) return;
    const controller = new AbortController();
    setStatus('loading');
    setLoadError(null);
    const loadClients = typeof client.listApiClients === 'function'
      ? client.listApiClients(controller.signal).catch(reason => {
        if (reason instanceof ReportingError && (reason.status === 403 || reason.status === 404)) return [] as AdminApiClient[];
        throw reason;
      })
      : Promise.resolve([] as AdminApiClient[]);
    Promise.all([
      client.listGroups(controller.signal),
      client.listUsers(controller.signal),
      loadClients,
    ]).then(([groupList, userList, clientList]) => {
      if (controller.signal.aborted) return;
      loadedKeyRef.current = { client, tick: reloadTick };
      setGroups(groupList);
      setUsers(userList);
      setClients(clientList);
      setStatus('ready');
    }).catch(reason => {
      if (controller.signal.aborted) return;
      if (reason instanceof ReportingError && (reason.status === 401 || reason.status === 403 || reason.status === 404)) {
        loadedKeyRef.current = { client, tick: reloadTick };
        setStatus('forbidden');
      } else {
        setLoadError(reason);
        setStatus('error');
      }
    });
    return () => controller.abort();
    // status is intentionally checked to avoid re-fetching on editor re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, enabled, supported, active, reloadTick]);

  const savedFlagsOf = useCallback((kind: RecipientKind, id: string): DatasetGrantFlags => {
    if (kind === 'groups') {
      const item = groups.find(group => group.id === id);
      return item ? grantFor(item.datasets, datasetId) : NO_GRANT;
    }
    if (kind === 'users') {
      const item = users.find(user => user.id === id);
      return item ? grantFor(item.datasets, datasetId) : NO_GRANT;
    }
    const item = clients.find(apiClient => apiClient.id === id);
    return item ? grantFor(item.datasets, datasetId) : NO_GRANT;
  }, [groups, users, clients, datasetId]);

  const flagsOf = useCallback((kind: RecipientKind, id: string): DatasetGrantFlags => {
    return overrides[kind][id] ?? savedFlagsOf(kind, id);
  }, [overrides, savedFlagsOf]);

  const setFlags = useCallback((kind: RecipientKind, id: string, next: DatasetGrantFlags) => {
    const normalized = normalizeFlags(next);
    const saved = savedFlagsOf(kind, id);
    setSaveError(null);
    setOverrides(current => {
      const group = { ...current[kind] };
      if (sameFlags(normalized, saved)) delete group[id];
      else group[id] = normalized;
      return { ...current, [kind]: group };
    });
  }, [savedFlagsOf]);

  const setManyFlags = useCallback((kind: RecipientKind, ids: string[], next: DatasetGrantFlags) => {
    const normalized = normalizeFlags(next);
    setSaveError(null);
    setOverrides(current => {
      const bucket = { ...current[kind] };
      for (const id of ids) {
        const saved = savedFlagsOf(kind, id);
        if (sameFlags(normalized, saved)) delete bucket[id];
        else bucket[id] = normalized;
      }
      return { ...current, [kind]: bucket };
    });
  }, [savedFlagsOf]);

  const discard = useCallback(() => {
    setOverrides(EMPTY_OVERRIDES);
    setSaveError(null);
  }, []);

  const reload = useCallback(() => {
    loadedKeyRef.current = null;
    setReloadTick(value => value + 1);
  }, []);

  const pending = useMemo(() => {
    const changedGroups = groups.filter(group => {
      const target = overrides.groups[group.id];
      return target !== undefined && !sameFlags(target, grantFor(group.datasets, datasetId));
    });
    const changedUsers = users.filter(user => {
      const target = overrides.users[user.id];
      return target !== undefined && !sameFlags(target, grantFor(user.datasets, datasetId));
    });
    const changedClients = clients.filter(apiClient => {
      const target = overrides.clients[apiClient.id];
      return target !== undefined && !sameFlags(target, grantFor(apiClient.datasets, datasetId));
    });
    return { groups: changedGroups, users: changedUsers, clients: changedClients };
  }, [groups, users, clients, overrides, datasetId]);

  const pendingCount = pending.groups.length + pending.users.length + pending.clients.length;
  const dirty = pendingCount > 0;

  const savedGrantedTotal = useMemo(() => {
    if (status !== 'ready') return 0;
    return groups.filter(item => grantFor(item.datasets, datasetId).canRead).length
      + users.filter(item => grantFor(item.datasets, datasetId).canRead).length
      + clients.filter(item => grantFor(item.datasets, datasetId).canRead).length;
  }, [status, groups, users, clients, datasetId]);

  const draftGrantedCounts = useMemo(() => ({
    groups: groups.filter(item => (overrides.groups[item.id] ?? grantFor(item.datasets, datasetId)).canRead).length,
    users: users.filter(item => (overrides.users[item.id] ?? grantFor(item.datasets, datasetId)).canRead).length,
    clients: clients.filter(item => (overrides.clients[item.id] ?? grantFor(item.datasets, datasetId)).canRead).length,
  }), [groups, users, clients, overrides, datasetId]);

  const savePending = useCallback(async (targetDatasetId: string, signal?: AbortSignal): Promise<{ saved: number; failed: unknown | null }> => {
    const id = targetDatasetId.trim();
    if (status !== 'ready' || !id) return { saved: 0, failed: null };
    const groupsToSave = groups.filter(group => {
      const target = overrides.groups[group.id];
      return target !== undefined && !sameFlags(target, grantFor(group.datasets, id));
    });
    const usersToSave = users.filter(user => {
      const target = overrides.users[user.id];
      return target !== undefined && !sameFlags(target, grantFor(user.datasets, id));
    });
    const clientsToSave = clients.filter(apiClient => {
      const target = overrides.clients[apiClient.id];
      return target !== undefined && !sameFlags(target, grantFor(apiClient.datasets, id));
    });
    if (groupsToSave.length + usersToSave.length + clientsToSave.length === 0) return { saved: 0, failed: null };

    setSaving(true);
    setSaveError(null);
    let savedCount = 0;
    try {
      for (const group of groupsToSave) {
        if (signal?.aborted) break;
        const target = overrides.groups[group.id]!;
        const updated = await client.updateGroup(group.id, groupWriteRequest(group, withDatasetGrant(group.datasets, id, target)), signal);
        savedCount += 1;
        if (!mountedRef.current) return { saved: savedCount, failed: null };
        setGroups(list => list.map(item => item.id === updated.id ? updated : item));
        setOverrides(current => { const next = { ...current.groups }; delete next[group.id]; return { ...current, groups: next }; });
      }
      for (const user of usersToSave) {
        if (signal?.aborted) break;
        const target = overrides.users[user.id]!;
        const updated = await client.updateUser(user.id, userUpdateRequest(user, withDatasetGrant(user.datasets, id, target)), signal);
        savedCount += 1;
        if (!mountedRef.current) return { saved: savedCount, failed: null };
        setUsers(list => list.map(item => item.id === updated.id ? updated : item));
        setOverrides(current => { const next = { ...current.users }; delete next[user.id]; return { ...current, users: next }; });
      }
      for (const apiClient of clientsToSave) {
        if (signal?.aborted) break;
        const target = overrides.clients[apiClient.id]!;
        const updated = await client.updateApiClient(apiClient.id, apiClientUpdateRequest(apiClient, withDatasetGrant(apiClient.datasets, id, target)), signal);
        savedCount += 1;
        if (!mountedRef.current) return { saved: savedCount, failed: null };
        setClients(list => list.map(item => item.id === updated.id ? updated : item));
        setOverrides(current => { const next = { ...current.clients }; delete next[apiClient.id]; return { ...current, clients: next }; });
      }
      return { saved: savedCount, failed: null };
    } catch (reason) {
      if (mountedRef.current && !signal?.aborted) setSaveError(reason);
      return { saved: savedCount, failed: reason };
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }, [status, groups, users, clients, overrides, client]);

  return {
    status, loadError, saveError, saving, groups, users, clients, dirty, pendingCount,
    savedGrantedTotal, draftGrantedCounts, flagsOf, setFlags, setManyFlags, discard, reload, savePending,
  };
}

export interface DatasetAccessPanelProps {
  access: DatasetAccessController;
  datasetExists: boolean;
  published: boolean;
  disabled: boolean;
  currentUserId?: string;
  onSaveAccess: () => void;
}

const TABS: RecipientKind[] = ['groups', 'users', 'clients'];

export function DatasetAccessPanel({ access, datasetExists, published, disabled, currentUserId, onSaveAccess }: DatasetAccessPanelProps) {
  const t = useT(datasetManagerMessages);
  const roles = useRoleText();
  const [tab, setTab] = useState<RecipientKind>('groups');
  const [tabTouched, setTabTouched] = useState(false);
  const [search, setSearch] = useState('');
  const tabRefs = useRef<Record<RecipientKind, HTMLButtonElement | null>>({ groups: null, users: null, clients: null });

  // When a workspace has no groups yet, default to People so the admin can grant access immediately.
  useEffect(() => {
    if (!tabTouched && access.status === 'ready' && access.groups.length === 0 && access.users.length > 0) {
      setTab('users');
    }
  }, [tabTouched, access.status, access.groups.length, access.users.length]);

  const inheritedGroupsByUser = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const group of access.groups) {
      if (!group.enabled) continue;
      if (!access.flagsOf('groups', group.id).canRead) continue;
      for (const member of group.members) {
        const list = map.get(member.userId) ?? [];
        list.push(group.name);
        map.set(member.userId, list);
      }
    }
    return map;
  }, [access]);

  if (access.status === 'idle' || access.status === 'unavailable') return null;

  if (access.status === 'forbidden') {
    if (!datasetExists && !published) return null;
    return <section id="drp-dsm-access" className="drp-dsm-section drp-dsm-access" aria-labelledby="drp-dsm-access-title">
      <h3 id="drp-dsm-access-title" className="drp-ds-subheading">{t('access.title')}</h3>
      <p className="drp-muted">{t('access.adminOnly')}</p>
    </section>;
  }

  if (access.status === 'loading') {
    return <section id="drp-dsm-access" className="drp-dsm-section drp-dsm-access" aria-labelledby="drp-dsm-access-title">
      <h3 id="drp-dsm-access-title" className="drp-ds-subheading">{t('access.title')}</h3>
      <Loading label={t('access.loading')} />
    </section>;
  }

  if (access.status === 'error') {
    return <section id="drp-dsm-access" className="drp-dsm-section drp-dsm-access" aria-labelledby="drp-dsm-access-title">
      <h3 id="drp-dsm-access-title" className="drp-ds-subheading">{t('access.title')}</h3>
      <ErrorNotice error={access.loadError} retry={access.reload} />
    </section>;
  }

  const needle = search.trim().toLocaleLowerCase();
  const visibleGroups = access.groups.filter(item => !needle || `${item.name} ${item.description ?? ''}`.toLocaleLowerCase().includes(needle));
  const visibleUsers = access.users.filter(item => !needle || `${item.displayName} ${item.loginName} ${item.email ?? ''}`.toLocaleLowerCase().includes(needle));
  const visibleClients = access.clients.filter(item => !needle || item.name.toLocaleLowerCase().includes(needle));
  const currentUser = currentUserId ? access.users.find(user => user.id === currentUserId) : undefined;
  const selfCanUse = currentUser
    ? access.flagsOf('users', currentUser.id).canQuery
      || access.groups.some(group => group.enabled && access.flagsOf('groups', group.id).canQuery && group.members.some(member => member.userId === currentUser.id))
    : true;
  const totalDraftGranted = access.draftGrantedCounts.groups + access.draftGrantedCounts.users + access.draftGrantedCounts.clients;
  const busy = disabled || access.saving;

  const activeIds = tab === 'groups' ? visibleGroups.map(item => item.id) : tab === 'users' ? visibleUsers.map(item => item.id) : visibleClients.map(item => item.id);
  const allActiveCanUse = activeIds.length > 0 && activeIds.every(id => access.flagsOf(tab, id).canQuery);
  const anyActiveCanSee = activeIds.some(id => access.flagsOf(tab, id).canRead);

  function selectTab(next: RecipientKind) {
    setTab(next);
    setTabTouched(true);
  }

  function onTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const index = TABS.indexOf(tab);
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = TABS.length - 1;
    else return;
    event.preventDefault();
    const next = TABS[nextIndex]!;
    selectTab(next);
    tabRefs.current[next]?.focus();
  }

  const tabMeta: Record<RecipientKind, { label: string; granted: number; total: number }> = {
    groups: { label: t('access.tab.groups'), granted: access.draftGrantedCounts.groups, total: access.groups.length },
    users: { label: t('access.tab.people'), granted: access.draftGrantedCounts.users, total: access.users.length },
    clients: { label: t('access.tab.clients'), granted: access.draftGrantedCounts.clients, total: access.clients.length },
  };

  return <section id="drp-dsm-access" className="drp-dsm-section drp-dsm-access" aria-labelledby="drp-dsm-access-title">
    <div className="drp-dsm-fields-heading">
      <div>
        <div className="drp-dsm-access-title-row">
          <h3 id="drp-dsm-access-title" className="drp-ds-subheading">{t('access.title')}</h3>
          {access.dirty && <span className="drp-badge drp-badge-warning">{t('access.unsavedBadge')}</span>}
        </div>
        <p className="drp-muted">{t('access.lead')}</p>
        <p className="drp-muted drp-dsm-access-summary">
          {t('access.summary', {
            groups: access.draftGrantedCounts.groups,
            people: access.draftGrantedCounts.users,
            clients: access.draftGrantedCounts.clients,
          })}
        </p>
      </div>
      <div className="drp-dsm-fields-tools">
        {currentUser && !selfCanUse && <button type="button" className="drp-button drp-button-small" disabled={busy}
          onClick={() => access.setFlags('users', currentUser.id, { canRead: true, canQuery: true })}>{t('access.grantMe')}</button>}
        <input className="drp-input drp-dsm-input" type="search" aria-label={t('access.search')} placeholder={t('access.search')} value={search} onChange={event => setSearch(event.target.value)} />
        <button type="button" className="drp-button drp-button-small" disabled={busy || !activeIds.length || allActiveCanUse}
          onClick={() => access.setManyFlags(tab, activeIds, { canRead: true, canQuery: true })}>{t('access.grantAll')}</button>
        <button type="button" className="drp-button drp-button-small" disabled={busy || !anyActiveCanSee}
          onClick={() => access.setManyFlags(tab, activeIds, NO_GRANT)}>{t('access.clearTab')}</button>
      </div>
    </div>

    {published && totalDraftGranted === 0 && <div className="drp-notice drp-notice-warning drp-dsm-access-callout" role="status">
      <div><strong>{t('access.nonePublishedTitle')}</strong><p>{t('access.nonePublishedBody')}</p></div>
      {currentUser && !selfCanUse && <button type="button" className="drp-button drp-button-small drp-button-primary" disabled={busy}
        onClick={() => access.setFlags('users', currentUser.id, { canRead: true, canQuery: true })}>{t('access.grantMe')}</button>}
    </div>}

    <div role="tablist" aria-label={t('access.tabsLabel')} className="drp-tablist drp-dsm-access-tabs">
      {TABS.map(id => {
        const meta = tabMeta[id];
        return <button key={id} ref={element => { tabRefs.current[id] = element; }} type="button" role="tab"
          id={`drp-dsm-access-tab-${id}`} aria-controls={`drp-dsm-access-panel-${id}`}
          aria-selected={tab === id} tabIndex={tab === id ? 0 : -1}
          className={`drp-tab${tab === id ? ' active' : ''}`} onClick={() => selectTab(id)} onKeyDown={onTabKeyDown}>
          <span>{meta.label}</span>
          <span className={`drp-badge${meta.granted > 0 ? ' drp-badge-success' : ''}`}>{meta.granted}/{meta.total}</span>
        </button>;
      })}
    </div>

    <div role="tabpanel" id={`drp-dsm-access-panel-${tab}`} aria-labelledby={`drp-dsm-access-tab-${tab}`} className="drp-dsm-table-wrap drp-dsm-access-wrap">
      {tab === 'groups' && (visibleGroups.length ? <table className="drp-access-table drp-dsm-access-table">
        <thead><tr><th scope="col">{t('access.col.recipient')}</th><th scope="col">{t('access.col.canSee')}</th><th scope="col">{t('access.col.canUse')}</th></tr></thead>
        <tbody>{visibleGroups.map(group => {
          const flags = access.flagsOf('groups', group.id);
          return <tr key={group.id} className={flags.canRead ? 'selected' : ''}>
            <th scope="row">
              <div className="drp-dsm-recipient">
                <strong>{group.name}</strong>
                <span className="drp-badge">{roles.label(group.role)}</span>
                <span className="drp-muted">{t('access.members', { count: group.members.length })}</span>
                {!group.enabled && <span className="drp-badge drp-badge-warning">{t('access.disabled')}</span>}
              </div>
              {group.description && <small>{group.description}</small>}
            </th>
            <td><input type="checkbox" disabled={busy} aria-label={t('access.canSeeFor', { name: group.name })} checked={flags.canRead}
              onChange={event => access.setFlags('groups', group.id, { canRead: event.target.checked, canQuery: event.target.checked ? flags.canQuery : false })} /></td>
            <td><input type="checkbox" disabled={busy} aria-label={t('access.canUseFor', { name: group.name })} checked={flags.canQuery}
              onChange={event => access.setFlags('groups', group.id, { canRead: event.target.checked || flags.canRead, canQuery: event.target.checked })} /></td>
          </tr>;
        })}</tbody>
      </table> : <p className="drp-muted drp-dsm-nofields">{needle ? t('access.empty.search', { term: search }) : t('access.empty.groups')}</p>)}

      {tab === 'users' && (visibleUsers.length ? <table className="drp-access-table drp-dsm-access-table">
        <thead><tr><th scope="col">{t('access.col.recipient')}</th><th scope="col">{t('access.col.canSee')}</th><th scope="col">{t('access.col.canUse')}</th></tr></thead>
        <tbody>{visibleUsers.map(user => {
          const flags = access.flagsOf('users', user.id);
          const via = inheritedGroupsByUser.get(user.id);
          return <tr key={user.id} className={flags.canRead || via?.length ? 'selected' : ''}>
            <th scope="row">
              <div className="drp-dsm-recipient">
                <strong>{user.displayName}</strong>
                {user.id === currentUserId && <span className="drp-badge drp-badge-success">{t('access.you')}</span>}
                {user.role !== 'custom' && <span className="drp-badge">{roles.label(user.role)}</span>}
                {!user.enabled && <span className="drp-badge drp-badge-warning">{t('access.disabled')}</span>}
                {via && via.length > 0 && <span className="drp-badge">{t('access.viaGroups', { names: via.join(', ') })}</span>}
              </div>
              <small>{user.loginName}</small>
            </th>
            <td><input type="checkbox" disabled={busy} aria-label={t('access.canSeeFor', { name: user.displayName })} checked={flags.canRead}
              onChange={event => access.setFlags('users', user.id, { canRead: event.target.checked, canQuery: event.target.checked ? flags.canQuery : false })} /></td>
            <td><input type="checkbox" disabled={busy} aria-label={t('access.canUseFor', { name: user.displayName })} checked={flags.canQuery}
              onChange={event => access.setFlags('users', user.id, { canRead: event.target.checked || flags.canRead, canQuery: event.target.checked })} /></td>
          </tr>;
        })}</tbody>
      </table> : <p className="drp-muted drp-dsm-nofields">{needle ? t('access.empty.search', { term: search }) : t('access.empty.people')}</p>)}

      {tab === 'clients' && (visibleClients.length ? <table className="drp-access-table drp-dsm-access-table">
        <thead><tr><th scope="col">{t('access.col.recipient')}</th><th scope="col">{t('access.col.canSee')}</th><th scope="col">{t('access.col.canUse')}</th></tr></thead>
        <tbody>{visibleClients.map(apiClient => {
          const flags = access.flagsOf('clients', apiClient.id);
          return <tr key={apiClient.id} className={flags.canRead ? 'selected' : ''}>
            <th scope="row">
              <div className="drp-dsm-recipient">
                <strong>{apiClient.name}</strong>
                {!apiClient.enabled && <span className="drp-badge drp-badge-warning">{t('access.disabled')}</span>}
                {apiClient.expired && <span className="drp-badge drp-badge-warning">{t('access.expired')}</span>}
              </div>
              <small>{apiClient.id}</small>
            </th>
            <td><input type="checkbox" disabled={busy} aria-label={t('access.canSeeFor', { name: apiClient.name })} checked={flags.canRead}
              onChange={event => access.setFlags('clients', apiClient.id, { canRead: event.target.checked, canQuery: event.target.checked ? flags.canQuery : false })} /></td>
            <td><input type="checkbox" disabled={busy} aria-label={t('access.canUseFor', { name: apiClient.name })} checked={flags.canQuery}
              onChange={event => access.setFlags('clients', apiClient.id, { canRead: event.target.checked || flags.canRead, canQuery: event.target.checked })} /></td>
          </tr>;
        })}</tbody>
      </table> : <p className="drp-muted drp-dsm-nofields">{needle ? t('access.empty.search', { term: search }) : t('access.empty.clients')}</p>)}
    </div>

    {access.saveError !== null && <ErrorNotice error={access.saveError} retry={datasetExists ? onSaveAccess : undefined} />}

    <div className="drp-dsm-access-footer">
      {!datasetExists
        ? <span className="drp-manager-help">{t('access.pendingNewHint')}</span>
        : <>
          <span className="drp-manager-help" />
          <div className="drp-dsm-access-actions">
            {access.dirty && <button type="button" className="drp-button drp-button-small" disabled={busy} onClick={access.discard}>{t('access.discard')}</button>}
            <button type="button" className={`drp-button drp-button-small${access.dirty ? ' drp-button-primary' : ''}`} disabled={busy || !access.dirty} onClick={onSaveAccess}>
              {access.saving ? t('access.saving') : access.dirty ? t('access.savePendingCount', { count: access.pendingCount }) : t('access.save')}
            </button>
          </div>
        </>}
    </div>
  </section>;
}
