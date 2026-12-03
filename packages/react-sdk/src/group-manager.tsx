import { useEffect, useMemo, useState } from 'react';
import type { ReportingClient } from '@drp/client';
import type { AdminAccessCatalog, AdminGroup, AdminGroupWrite, AdminSourceGrant, AdminUser, Role } from '@drp/contracts';
import { AccessGrants } from './access-grants';
import { ErrorNotice, Loading } from './shared';
import { Select } from './ui';
import { useT } from './i18n/core';
import { groupManagerMessages } from './i18n/messages/groupManager';
import { rolesMessages } from './i18n/messages/roles';

const ROLES: Role[] = ['viewer', 'reportCreator', 'dataEngineer', 'admin'];
/** English role names and hints; screens use `useRoleText()` for the active locale. */
export const ROLE_LABEL = Object.fromEntries(ROLES.map(role => [role, rolesMessages.en[`label.${role}`]])) as Record<Role, string>;
export const ROLE_HINT = Object.fromEntries(ROLES.map(role => [role, rolesMessages.en[`hint.${role}`]])) as Record<Role, string>;
export const ROLE_OPTIONS = ROLES.map(value => ({ value, label: ROLE_LABEL[value] }));

/** Preset role names, hints and picker options in the active locale. */
export function useRoleText() {
  const t = useT(rolesMessages);
  return useMemo(() => ({
    label: (role: Role) => t(`label.${role}`),
    hint: (role: Role) => t(`hint.${role}`),
    options: ROLES.map(value => ({ value, label: t(`label.${value}`) })),
  }), [t]);
}

const EMPTY: AdminGroupWrite = { name: '', description: '', role: 'viewer', enabled: true, memberIds: [], datasets: [], artifacts: [], sources: [] };

function toWrite(group: AdminGroup): AdminGroupWrite {
  return {
    name: group.name, description: group.description ?? '', role: group.role, enabled: group.enabled, memberIds: group.members.map(member => member.userId),
    datasets: group.datasets.map(item => ({ ...item })), artifacts: group.artifacts.map(item => ({ ...item })), sources: group.sources.map(item => ({ ...item })),
  };
}
const normalized = (value: AdminGroupWrite) => JSON.stringify({ ...value, memberIds: [...value.memberIds].sort(), sources: [...value.sources].sort((a, b) => a.alias.localeCompare(b.alias)) });

export interface GroupManagerProps {
  client: ReportingClient;
  users: AdminUser[];
  catalog: AdminAccessCatalog;
  /** Called after a group is saved or deleted, because the people's effective access changed. */
  onChanged: () => void;
}

/** ADR-031: groups of people with one preset role and shared grants. Effective access = own ∪ every enabled group. */
export function GroupManager({ client, users, catalog, onChanged }: GroupManagerProps) {
  const t = useT(groupManagerMessages);
  const roles = useRoleText();
  const sourceAccessOptions = useMemo(() => [{ value: '', label: t('noAccess') }, { value: 'use', label: t('use') }, { value: 'manage', label: t('manage') }], [t]);
  const [groups, setGroups] = useState<AdminGroup[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<AdminGroupWrite | null>(null);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setGroups(null); setError(null);
    client.listGroups(controller.signal).then(items => { if (!controller.signal.aborted) setGroups(items); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason); });
    return () => controller.abort();
  }, [client, retry]);

  const current = groups?.find(group => group.id === selected) ?? null;
  useEffect(() => {
    setDraft(selected === 'new' ? { ...EMPTY } : current ? toWrite(current) : null);
    setActionError(null); setConfirmDelete(false); setMemberSearch('');
  }, [selected, groups]); // eslint-disable-line react-hooks/exhaustive-deps

  const people = useMemo(() => {
    const needle = memberSearch.trim().toLowerCase();
    return users.filter(user => !needle || `${user.displayName} ${user.loginName}`.toLowerCase().includes(needle));
  }, [users, memberSearch]);

  if (error !== null) return <ErrorNotice error={error} retry={() => setRetry(value => value + 1)} />;
  if (!groups) return <Loading label={t('loading')} />;

  const original = selected === 'new' ? EMPTY : current ? toWrite(current) : null;
  const dirty = !!draft && !!original && normalized(draft) !== normalized(original);
  const sourceAccess = (alias: string) => draft?.sources.find(item => item.alias === alias)?.access ?? '';

  function setSource(alias: string, access: string) {
    if (!draft) return;
    const rest = draft.sources.filter(item => item.alias !== alias);
    setDraft({ ...draft, sources: access ? [...rest, { alias, access: access as AdminSourceGrant['access'] }] : rest });
  }
  function toggleMember(userId: string, on: boolean) {
    if (!draft) return;
    setDraft({ ...draft, memberIds: on ? [...draft.memberIds, userId] : draft.memberIds.filter(id => id !== userId) });
  }

  async function save() {
    if (!draft) return;
    setBusy('save'); setActionError(null); setNotice('');
    const request = { ...draft, name: draft.name.trim(), description: draft.description?.trim() ?? '' };
    try {
      const saved = selected === 'new' || !current ? await client.createGroup(request) : await client.updateGroup(current.id, request);
      setGroups(list => [...(list ?? []).filter(group => group.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
      setSelected(saved.id);
      setNotice(t('saved', { name: saved.name }));
      onChanged();
    } catch (reason) { setActionError(reason); } finally { setBusy(null); }
  }

  async function remove() {
    if (!current) return;
    setBusy('delete'); setActionError(null); setNotice('');
    try {
      await client.deleteGroup(current.id);
      setGroups(list => (list ?? []).filter(group => group.id !== current.id));
      setSelected(null);
      setNotice(t('deleted', { name: current.name }));
      onChanged();
    } catch (reason) { setActionError(reason); setConfirmDelete(false); } finally { setBusy(null); }
  }

  return <>
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    <div className="drp-manager-grid">
      <aside className="drp-manager-library"><div className="drp-panel-label"><span className="drp-step">{String(groups.length).padStart(2, '0')}</span><h2>{t('groups')}</h2></div>
        <button className="drp-button drp-button-primary drp-group-new" disabled={!!busy} onClick={() => { setSelected('new'); setNotice(''); }}>{t('newGroupButton')}</button>
        {groups.length ? <div className="drp-draft-list">{groups.map(group => <button key={group.id} className={`drp-draft-item drp-source-item ${selected === group.id ? 'active' : ''}`}
          aria-current={selected === group.id ? 'true' : undefined} onClick={() => { setSelected(group.id); setNotice(''); }}>
          <strong>{group.name}</strong><span>{t('members', { count: group.members.length })}</span>
          <span className="drp-source-badges"><span className="drp-badge">{roles.label(group.role)}</span>{!group.enabled && <span className="drp-badge drp-badge-warning">{t('disabled')}</span>}</span>
        </button>)}</div>
          : <div className="drp-empty drp-empty-compact"><h3>{t('emptyTitle')}</h3><p>{t('emptyBody')}</p></div>}
      </aside>
      <div className="drp-manager-form">
        {!draft ? <div className="drp-empty"><h3>{t('selectTitle')}</h3><p>{t('selectBody')}</p></div> : <>
          <div className="drp-manager-form-heading"><div><h2>{selected === 'new' ? t('newGroup') : current?.name}</h2><p>{t('intro')}</p></div>
            {current && <button className="drp-button drp-button-small" disabled={!!busy} onClick={() => setConfirmDelete(true)}>{t('deleteGroup')}</button>}</div>
          {confirmDelete && current && <div className="drp-notice drp-notice-error" role="alertdialog" aria-label={t('deleteGroup')}>
            <p><strong>{t('deleteTitle', { name: current.name })}</strong> {t('deleteBody', { count: current.members.length })}</p>
            <div className="drp-manager-actions"><button className="drp-button drp-button-small" autoFocus disabled={!!busy} onClick={() => setConfirmDelete(false)}>{t('cancel')}</button>
              <button className="drp-button drp-button-small drp-button-danger" disabled={!!busy} onClick={() => void remove()}>{busy === 'delete' ? t('deleting') : t('delete')}</button></div>
          </div>}
          <div className="drp-manager-metadata">
            <div><label className="drp-label" htmlFor="drp-group-name">{t('name')}</label><input id="drp-group-name" className="drp-input" value={draft.name} maxLength={100} disabled={!!busy} placeholder={t('namePlaceholder')} onChange={event => setDraft({ ...draft, name: event.target.value })} /></div>
            <div><span className="drp-label" aria-hidden="true">{t('role')}</span><Select label={t('groupRole')} value={draft.role} options={roles.options} disabled={!!busy} onChange={value => setDraft({ ...draft, role: value as Role })} />
              <small className="drp-manager-help">{roles.hint(draft.role)}</small></div>
            <div className="drp-manager-span"><label className="drp-label" htmlFor="drp-group-description">{t('description')}</label><textarea id="drp-group-description" className="drp-input" rows={2} maxLength={500} disabled={!!busy} value={draft.description ?? ''} onChange={event => setDraft({ ...draft, description: event.target.value })} /></div>
            <label className="drp-manager-span drp-group-enabled"><input type="checkbox" checked={draft.enabled} disabled={!!busy} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} /> {t('enabled')}</label>
          </div>
          <fieldset className="drp-access-group" disabled={!!busy}><legend>{t('membersLegend', { count: draft.memberIds.length })}</legend>
            <input className="drp-input drp-source-search" type="search" aria-label={t('searchPeople')} placeholder={t('searchPeople')} value={memberSearch} onChange={event => setMemberSearch(event.target.value)} />
            {people.length ? <div className="drp-group-members">{people.map(user => <label key={user.id}><input type="checkbox" checked={draft.memberIds.includes(user.id)} onChange={event => toggleMember(user.id, event.target.checked)} />
              <span>{user.displayName} <small className="drp-muted">{user.loginName}{user.enabled ? '' : ` · ${t('memberDisabled')}`}</small></span></label>)}</div>
              : <p className="drp-muted">{users.length ? t('noPeopleMatch') : t('noPeople')}</p>}
          </fieldset>
          <AccessGrants catalog={catalog} datasets={draft.datasets} artifacts={draft.artifacts} disabled={!!busy} onChange={next => setDraft({ ...draft, ...next })} />
          <fieldset className="drp-access-group" disabled={!!busy}><legend>{t('dataSources')}</legend>
            {catalog.sources.length ? <table className="drp-access-table"><thead><tr><th scope="col">{t('dataSource')}</th><th scope="col">{t('access')}</th></tr></thead><tbody>
              {catalog.sources.map(source => <tr key={source.alias}><th scope="row">{source.name}<small>{source.alias}</small></th>
                <td><Select label={t('accessFor', { name: source.name })} size="sm" value={sourceAccess(source.alias)} options={sourceAccessOptions} disabled={!!busy} onChange={value => setSource(source.alias, value)} /></td></tr>)}
            </tbody></table> : <p className="drp-muted">{t('noSources')}</p>}
            <small className="drp-manager-help">{t('sourceHelp')}</small>
          </fieldset>
          {actionError !== null && <ErrorNotice error={actionError} />}
          <div className="drp-manager-actions"><button className="drp-button" disabled={!dirty || !!busy} onClick={() => original && setDraft({ ...original })}>{t('discard')}</button>
            <button className="drp-button drp-button-primary" disabled={!dirty || !draft.name.trim() || !!busy} onClick={() => void save()}>{busy === 'save' ? t('saving') : selected === 'new' ? t('createGroup') : t('saveGroup')}</button></div>
        </>}
      </div>
    </div>
  </>;
}
