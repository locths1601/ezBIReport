import { useEffect, useMemo, useRef, useState } from 'react';
import { MultiSelect, OptionSelect, Select } from './ui';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { Aggregation, ApprovedViewDetails, ApprovedViewSummary, DatasetDraftResponse, DatasetDraftWrite, DiscoveredField, DraftFieldInput, ExcelImportResponse } from '@drp/contracts';
import { ErrorNotice, Loading } from './shared';
import { ExcelSnapshotImporter } from './excel-snapshot-importer';
import { DeleteDialog } from './delete-dialog';
import { DatasetAccessPanel, useDatasetAccess } from './dataset-access-panel';
import { useReportingClient } from './context';
import { useI18n, useT, type MessageKey, type Translate } from './i18n/core';
import { datasetManagerMessages } from './i18n/messages/datasetManager';

export interface DatasetManagerProps {
  client?: ReportingClient;
  onPublished?: (datasetId: string, version: number) => void;
  /** Approved view to start a new draft from, for example one chosen on the Data sources page. */
  initialApprovedViewId?: string;
  /** Existing dataset or draft to open immediately, for example when clicked from an approved object on Data sources. */
  initialDataset?: { draftId?: string | null; datasetId: string };
  /**
   * ADR-034: offer the permanent Delete action on a dataset. Hiding it is a convenience only;
   * the server rechecks the dataset-author and administrator rules on every call.
   */
  allowDelete?: boolean;
  /**
   * Show the integrated Access permissions step inside the dataset editor (Workspace Admin only;
   * the server rechecks administrator rights on every grant update). Omit to auto-detect.
   */
  allowAccess?: boolean;
  /** Signed-in administrator's user ID, used to highlight "(You)" and offer one-click "Grant to me". */
  currentUserId?: string;
}
const emptyDraft = (): DatasetDraftWrite => ({ datasetId: '', approvedViewId: '', name: '', description: '', grain: '', fields: [] });
const fingerprint = (draft: DatasetDraftWrite) => JSON.stringify(draft);
const numeric = (field: DiscoveredField) => field.dataType === 'integer' || field.dataType === 'decimal';
function defaultField(field: DiscoveredField): DraftFieldInput {
  const stem = field.label.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+|_+$/g, '');
  const id = (/^[A-Za-z]/.test(stem) ? stem : `field_${stem}`).slice(0, 50);
  return { sourceFieldId: field.id, id, label: field.label, role: numeric(field) ? 'measure' : 'dimension', allowedAggregations: numeric(field) ? ['sum'] : [], filterable: true, sortable: true };
}
const FIELD_ID = /^[A-Za-z][A-Za-z0-9_.-]{0,49}$/;
type Messages = typeof datasetManagerMessages.en;
type Key = MessageKey<Messages>;
const AGGREGATE_LABEL: Record<Aggregation, Key> = { sum: 'aggregate.sum', avg: 'aggregate.avg', min: 'aggregate.min', max: 'aggregate.max', count: 'aggregate.count', countDistinct: 'aggregate.countDistinct' };
const STATUS_LABEL: Record<DatasetDraftResponse['status'], Key> = { Draft: 'status.Draft', Validated: 'status.Validated', Published: 'status.Published' };

/** One dataset ID with its drafts: every published version and the work in progress. */
interface DatasetGroup {
  datasetId: string;
  name: string;
  approvedViewId: string;
  fieldCount: number;
  publishedVersion: number | null;
  working: DatasetDraftResponse | null;
  /** The draft opened by default: the work in progress, else the latest published version. */
  open: DatasetDraftResponse;
  versions: DatasetDraftResponse[];
}
function groupDrafts(drafts: DatasetDraftResponse[]): DatasetGroup[] {
  const byId = new Map<string, DatasetDraftResponse[]>();
  for (const item of drafts) {
    const key = item.draft.datasetId.trim().toLowerCase();
    byId.set(key, [...(byId.get(key) ?? []), item]);
  }
  return [...byId.values()].map(items => {
    const versions = [...items].sort((a, b) => (b.publishedVersion ?? Number.MAX_SAFE_INTEGER) - (a.publishedVersion ?? Number.MAX_SAFE_INTEGER));
    const working = versions.find(item => item.status !== 'Published') ?? null;
    const latest = versions.find(item => item.status === 'Published') ?? null;
    const open = working ?? latest ?? versions[0]!;
    return { datasetId: open.draft.datasetId, name: open.draft.name || open.draft.datasetId, approvedViewId: open.draft.approvedViewId, fieldCount: open.draft.fields.length,
      publishedVersion: latest?.publishedVersion ?? null, working, open, versions };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
const versionLabel = (item: DatasetDraftResponse, t: Translate<Messages>) => item.status === 'Published' ? `v${item.publishedVersion}` : item.status === 'Validated' ? t('version.validatedDraft') : t('version.draft');

type ListFilter = 'all' | 'published' | 'working' | 'unpublished';
const LIST_FILTERS: { value: ListFilter; label: Key }[] = [{ value: 'all', label: 'filter.all' }, { value: 'published', label: 'filter.published' }, { value: 'working', label: 'filter.working' }, { value: 'unpublished', label: 'filter.unpublished' }];

/** Curates metadata only. Physical sources and inferred types remain controlled by the server. */
export function DatasetManager({ client: propClient, onPublished, initialApprovedViewId, initialDataset, allowDelete = true, allowAccess, currentUserId }: DatasetManagerProps) {
  const client = useReportingClient(propClient);
  const t = useT(datasetManagerMessages);
  const { formatNumber } = useI18n();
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
  const [pendingDraftId, setPendingDraftId] = useState<string | null>(null);
  /** Excel import is a separate way to start a dataset; it stays folded until asked for. */
  const [showExcel, setShowExcel] = useState(false);
  /** The list of datasets, or the editor of one dataset version. */
  const [mode, setMode] = useState<'list' | 'editor'>('list');
  const [search, setSearch] = useState('');
  const [listFilter, setListFilter] = useState<ListFilter>('all');
  const [fieldSearch, setFieldSearch] = useState('');
  const [fieldFilter, setFieldFilter] = useState<'all' | 'included' | 'excluded'>('all');
  /** Leaving the editor with unsaved changes waits here until the person confirms. */
  const [leaving, setLeaving] = useState<{ label: string; go: () => void } | null>(null);
  /** The dataset waiting in the permanent-delete confirmation (ADR-034 D4). */
  const [deleting, setDeleting] = useState<{ datasetId: string; name: string; published: boolean } | null>(null);
  const generation = useRef(0);
  const selection = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const activeDatasetId = saved?.draft.datasetId ?? draft.datasetId.trim();
  const access = useDatasetAccess({ client, datasetId: activeDatasetId, enabled: allowAccess, active: mode === 'editor' && !blocked });

  useEffect(() => {
    const controller = new AbortController();
    generation.current += 1; selection.current?.abort(); mutation.current?.abort();
    selection.current = null; mutation.current = null;
    setStateClient(client); setLoading(true); setLoadingSelection(false); setBusy(null); setExcelBusy(false); setError(null); setNotice(''); setBlocked(false); setConflict(false);
    setViews([]); setDrafts([]); setSaved(null); setView(null); setDraft(emptyDraft()); setMode('list'); setDeleting(null);
    Promise.all([client.listApprovedViews(controller.signal), client.listDatasetDrafts(controller.signal)]).then(([approved, existing]) => {
      if (controller.signal.aborted) return;
      setViews(approved); setDrafts(existing);
      if (initialApprovedViewId && approved.some(item => item.id === initialApprovedViewId)) { setPendingView(initialApprovedViewId); setMode('editor'); }
      else if (initialDataset) {
        const direct = initialDataset.draftId ? existing.find(item => item.id === initialDataset.draftId) : undefined;
        const byDataset = direct ?? groupDrafts(existing).find(item => item.datasetId.toLowerCase() === initialDataset.datasetId.trim().toLowerCase())?.open;
        if (byDataset) { setPendingDraftId(byDataset.id); setMode('editor'); }
        else if (!existing.length) setMode('editor');
      }
      // With nothing to list, the page opens on a new dataset.
      else if (!existing.length) setMode('editor');
    }).catch(reason => { if (!controller.signal.aborted) { setError(reason); setBlocked(true); } }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); generation.current += 1; selection.current?.abort(); mutation.current?.abort(); };
  }, [client, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (loading) return;
    if (pendingView) { setPendingView(null); void chooseView(pendingView); return; }
    if (pendingDraftId) { setPendingDraftId(null); void openDraft(pendingDraftId); }
  });

  function beginSelection() {
    generation.current += 1; selection.current?.abort(); mutation.current?.abort(); mutation.current = null;
    const controller = new AbortController(); selection.current = controller;
    access.discard();
    setBusy(null); setError(null); setNotice(''); setConflict(false); setLoadingSelection(true); setView(null); setSaved(null); setDraft(emptyDraft()); setFieldSearch('');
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
    setMode('editor');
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
    setNotice(t('notice.imported', { id: result.snapshotId, rows: formatNumber(result.rowCount) }));
  }

  const dirty = !saved || fingerprint(saved.draft) !== fingerprint(draft);
  const published = saved?.status === 'Published';
  const disabled = !!busy || excelBusy || loadingSelection || blocked || !!published;
  const readyToSave = !!view && draft.datasetId.trim().length > 0 && draft.fields.every(field => field.id.trim().length > 0 && field.label.trim().length > 0);
  const duplicateIds = useMemo(() => {
    const seen = new Map<string, number>();
    for (const field of draft.fields) seen.set(field.id.toLowerCase(), (seen.get(field.id.toLowerCase()) ?? 0) + 1);
    return new Set([...seen].filter(([, count]) => count > 1).map(([id]) => id));
  }, [draft.fields]);
  const readyToValidate = !!draft.name.trim() && !!draft.grain.trim() && draft.fields.length > 0 && draft.fields.every(field => FIELD_ID.test(field.id)) && duplicateIds.size === 0;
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
      let accessSaved = 0;
      if (access.dirty) {
        const outcome = await access.savePending(response.draft.datasetId, controller.signal);
        if (current !== generation.current || controller.signal.aborted) return;
        accessSaved = outcome.saved;
      }
      setNotice(action === 'publish'
        ? (accessSaved > 0 ? t('notice.publishedWithAccess', { version: String(response.publishedVersion), count: accessSaved }) : t('notice.published', { version: String(response.publishedVersion) }))
        : action === 'validate'
          ? (accessSaved > 0 ? t('notice.validatedWithAccess', { count: accessSaved }) : t('notice.validated'))
          : (accessSaved > 0 ? t('notice.savedWithAccess', { count: accessSaved }) : t('notice.saved')));
      if (action === 'publish' && response.publishedVersion !== null) onPublished?.(response.draft.datasetId, response.publishedVersion);
    } catch (reason) { if (current === generation.current && !controller.signal.aborted) handleFailure(reason); }
    finally { if (mutation.current === controller) mutation.current = null; if (current === generation.current && !controller.signal.aborted) setBusy(null); }
  }

  async function saveAccessOnly() {
    const targetId = saved?.draft.datasetId ?? nextOf?.datasetId;
    if (!targetId || access.saving || !!busy) return;
    const controller = new AbortController();
    mutation.current?.abort();
    mutation.current = controller;
    const current = generation.current;
    setNotice('');
    try {
      const outcome = await access.savePending(targetId, controller.signal);
      if (current !== generation.current || controller.signal.aborted) return;
      if (outcome.saved > 0 && !outcome.failed) setNotice(t('notice.accessSaved', { count: outcome.saved }));
    } finally {
      if (mutation.current === controller) mutation.current = null;
    }
  }

  function newDraft(copyPublished = false) {
    generation.current += 1; selection.current?.abort(); mutation.current?.abort(); selection.current = null; mutation.current = null;
    setBusy(null); setLoadingSelection(false); setError(null); setNotice(''); setConflict(false); setSaved(null); setMode('editor');
    if (!copyPublished) { access.discard(); setView(null); setDraft(emptyDraft()); setShowExcel(false); setFieldSearch(''); }
  }

  function backToList() {
    generation.current += 1; selection.current?.abort(); mutation.current?.abort(); selection.current = null; mutation.current = null;
    access.discard();
    setBusy(null); setLoadingSelection(false); setError(null); setNotice(''); setConflict(false); setSaved(null); setView(null); setDraft(emptyDraft()); setShowExcel(false); setMode('list');
  }

  const groups = useMemo(() => groupDrafts(drafts), [drafts]);
  const viewName = (id: string) => views.find(item => item.id === id)?.name ?? t('viewMissing');

  if (stateClient !== client || loading) return <div className="drp"><Loading label={t('loading')} /></div>;

  const group = groups.find(item => item.datasetId.toLowerCase() === draft.datasetId.trim().toLowerCase());
  // "Create next version" keeps the published content in a new, unsaved draft of the same dataset.
  const nextOf = !saved && group?.publishedVersion != null ? group : undefined;
  const datasetExists = !!saved || !!nextOf;
  const unsaved = (!!view && !published && dirty && (!!saved || !!nextOf || !!draft.datasetId.trim() || !!draft.description.trim() || !!draft.grain.trim())) || access.dirty;
  const guard = (label: string, go: () => void) => { if (unsaved) setLeaving({ label, go }); else go(); };
  const newButton = <button className="drp-button drp-button-primary" disabled={!!busy || excelBusy || blocked} onClick={() => guard(t('guard.new'), () => newDraft())}>{t('newDataset')}</button>;
  const heading = <div className="drp-section-heading"><div><span className="drp-eyebrow">{t('eyebrow')}</span><h1>{t('title')}</h1><p>{t('lead')}</p></div>
    <div className="drp-source-heading-actions">{mode === 'list' && !blocked && <button className="drp-button" onClick={() => setRetry(value => value + 1)}>{t('refresh')}</button>}{newButton}</div></div>;

  if (blocked) return <section className="drp drp-dataset-manager drp-dsm">{heading}
    {error !== null && <ErrorNotice error={error} retry={() => setRetry(value => value + 1)} />}
    <div className="drp-empty"><h3>{t('blocked.title')}</h3><p>{t('blocked.hint')}</p></div>
  </section>;

  if (mode === 'list') {
    const needle = search.trim().toLocaleLowerCase();
    const visible = groups.filter(group => (listFilter === 'all' || (listFilter === 'published' && group.publishedVersion !== null) || (listFilter === 'working' && !!group.working) || (listFilter === 'unpublished' && group.publishedVersion === null))
      && (!needle || `${group.name} ${group.datasetId} ${viewName(group.approvedViewId)}`.toLocaleLowerCase().includes(needle)));
    return <section className="drp drp-dataset-manager drp-dsm">
      {heading}
      {error !== null && <ErrorNotice error={error} />}
      <div className="drp-ds-list">
        <div className="drp-ds-toolbar">
          <input className="drp-input drp-ds-search" type="search" aria-label={t('search.label')} placeholder={t('search.placeholder')} value={search} onChange={event => setSearch(event.target.value)} />
          <Select label={t('status')} value={listFilter} onChange={value => setListFilter(value as ListFilter)} options={LIST_FILTERS.map(item => ({ value: item.value, label: t(item.label) }))} size="sm" />
          <span className="drp-muted drp-ds-count" aria-live="polite">{visible.length === groups.length ? t('count', { count: groups.length }) : t('countFiltered', { shown: visible.length, total: groups.length })}</span>
        </div>
        {visible.length ? <div className="drp-ds-table-wrap"><table className="drp-ds-table drp-dsm-table">
          <thead><tr><th scope="col">{t('col.dataset')}</th><th scope="col">{t('col.source')}</th><th scope="col">{t('col.published')}</th><th scope="col">{t('col.inProgress')}</th><th scope="col" className="num">{t('col.fields')}</th>{allowDelete && <th scope="col"><span className="drp-sr-only">{t('col.actions')}</span></th>}</tr></thead>
          <tbody>{visible.map(group => <tr key={group.datasetId}>
            <td><button className="drp-ds-open" onClick={() => void openDraft(group.open.id)}><strong>{group.name}</strong><small>{group.datasetId}</small></button></td>
            <td>{viewName(group.approvedViewId)}</td>
            <td>{group.publishedVersion !== null ? <span className="drp-badge drp-badge-success">v{group.publishedVersion}</span> : <span className="drp-muted">{t('notPublished')}</span>}{group.versions.filter(item => item.status === 'Published').length > 1 && <small>{t('versionCount', { versions: group.versions.filter(item => item.status === 'Published').length })}</small>}</td>
            <td>{group.working ? <span className={`drp-badge${group.working.status === 'Validated' ? ' drp-badge-warning' : ''}`}>{group.working.status === 'Validated' ? t('validatedReady') : t('draftRevision', { revision: group.working.revision })}</span> : <span className="drp-muted">—</span>}</td>
            <td className="num">{group.fieldCount}</td>
            {allowDelete && <td className="drp-dsm-row-actions"><button className="drp-button drp-button-small drp-button-danger" aria-label={t('delete.named', { id: group.datasetId })}
              onClick={() => { setNotice(''); setDeleting({ datasetId: group.datasetId, name: group.name, published: group.publishedVersion !== null }); }}>{t('delete.action')}</button></td>}
          </tr>)}</tbody></table></div>
          : <div className="drp-empty drp-empty-compact">{groups.length
            ? <><h3>{t('empty.noMatch.title')}</h3><p>{t('empty.noMatch.hint')}</p><button className="drp-button drp-button-small" onClick={() => { setSearch(''); setListFilter('all'); }}>{t('clearSearch')}</button></>
            : <><h3>{t('empty.none.title')}</h3><p>{t('empty.none.hint')}</p></>}</div>}
      </div>
      {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
      {deleting && <DeleteDialog client={client} kind="dataset" id={deleting.datasetId} name={deleting.name} published={deleting.published}
        onCancel={() => setDeleting(null)}
        onDeleted={outcome => {
          const gone = deleting.datasetId.trim().toLowerCase();
          setDrafts(items => items.filter(item => item.draft.datasetId.trim().toLowerCase() !== gone));
          setDeleting(null);
          setNotice(outcome.extras > 0 ? t('notice.deletedWith', { name: outcome.name, count: outcome.extras }) : t('notice.deleted', { name: outcome.name }));
        }} />}
    </section>;
  }

  // Editor
  const stage = !saved ? 0 : published ? 3 : saved.status === 'Validated' && !dirty ? 2 : dirty ? 0 : 1;
  const steps: { label: string; done: boolean; target?: string }[] = [
    { label: t('step.save'), done: stage >= 1 },
    { label: t('step.validate'), done: stage >= 2 },
    { label: t('step.publish'), done: stage >= 3 },
    ...(access.status === 'ready' ? [{ label: t('step.access'), done: access.savedGrantedTotal > 0, target: 'drp-dsm-access-title' }] : []),
  ];
  const nextHint = published
    ? (access.dirty
      ? t('hint.publishedAccessDirty', { version: String(saved!.publishedVersion) })
      : access.status === 'ready' && access.savedGrantedTotal === 0
        ? t('hint.publishedNoAccess', { version: String(saved!.publishedVersion) })
        : t('hint.published', { version: String(saved!.publishedVersion) }))
    : !view ? t('hint.chooseSource')
    : !draft.datasetId.trim() ? t('hint.addId')
    : dirty ? t('hint.save')
    : !readyToValidate ? (!draft.grain.trim() ? t('hint.addGrain') : !draft.name.trim() ? t('hint.addName') : draft.fields.length === 0 ? t('hint.addField') : t('hint.fixIds'))
    : saved?.status === 'Validated' ? t('hint.validated')
    : t('hint.saved');
  // Everything publishing needs that the draft does not have yet. Listed by the buttons, so the
  // person is never left guessing which field blocks Validate and Publish.
  const badFieldIds = draft.fields.length > 0 && (duplicateIds.size > 0 || draft.fields.some(field => !FIELD_ID.test(field.id)));
  const missing: { target: string; label: string }[] = !view || published ? [] : [
    ...(!draft.datasetId.trim() ? [{ target: 'drp-dataset-id', label: t('datasetId') }] : []),
    ...(!draft.name.trim() ? [{ target: 'drp-dataset-name', label: t('datasetName') }] : []),
    ...(!draft.grain.trim() ? [{ target: 'drp-dataset-grain', label: t('grain') }] : []),
    ...(draft.fields.length === 0 ? [{ target: 'drp-dsm-fields', label: t('missing.fields') }] : []),
    ...(badFieldIds ? [{ target: 'drp-dsm-fields', label: t('missing.fieldIds') }] : []),
  ];
  function goToMissing(target: string) {
    const element = document.getElementById(target);
    if (!element) return;
    const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    // A heading is not focusable by itself; make it focusable once so the keyboard follows the eye.
    if (!element.hasAttribute('tabindex') && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(element.tagName)) element.tabIndex = -1;
    element.focus({ preventScroll: true });
  }
  const included = draft.fields.length;
  const fieldNeedle = fieldSearch.trim().toLocaleLowerCase();
  const shownFields = view ? view.fields.filter(source => {
    const field = draft.fields.find(item => item.sourceFieldId === source.id);
    if (fieldFilter === 'included' && !field) return false;
    if (fieldFilter === 'excluded' && field) return false;
    if (!fieldNeedle) return true;
    return `${source.label} ${field?.label ?? ''} ${field?.id ?? ''}`.toLocaleLowerCase().includes(fieldNeedle);
  }) : [];
  const totalAccessGranted = access.draftGrantedCounts.groups + access.draftGrantedCounts.users + access.draftGrantedCounts.clients;
  const canSave = !(disabled || access.saving || conflict || !readyToSave || !dirty);
  const canValidate = !(disabled || access.saving || conflict || !saved || dirty || !readyToValidate || saved.status !== 'Draft');
  const canPublish = !(disabled || access.saving || conflict || !saved || dirty || saved.status !== 'Validated');
  const primaryDraftAction: 'save' | 'validate' | 'publish' = canPublish ? 'publish' : canValidate ? 'validate' : canSave ? 'save' : 'publish';

  return <section className={`drp drp-dataset-manager drp-dsm${published ? ' drp-dsm-readonly' : ''}`}>
    {heading}
    {leaving && <div className="drp-notice drp-notice-warning drp-studio-pending" role="alert">
      <p><strong>{t('leave.title', { name: draft.name.trim() || t('leave.thisDataset') })}</strong> {t('leave.body', { action: leaving.label })}</p>
      <div className="drp-studio-pending-actions"><button type="button" className="drp-button drp-button-small" onClick={() => setLeaving(null)}>{t('keepEditing')}</button>
        <button type="button" className="drp-button drp-button-small drp-button-danger" onClick={() => { const go = leaving.go; setLeaving(null); go(); }}>{t('discardChanges')}</button></div>
    </div>}
    {error !== null && <ErrorNotice error={error} />}
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    <div className="drp-ds-detail drp-dsm-editor">
      {loadingSelection ? <Loading label={t('discovering')} /> : <>
        <div className="drp-dsm-head">
          <div className="drp-ds-detail-heading">
            <div className="drp-dsm-head-main">
              {groups.length > 0 && <button className="drp-button drp-button-small drp-ds-back" disabled={!!busy || excelBusy} onClick={() => guard(t('guard.back'), backToList)}>{t('back')}</button>}
              <div className="drp-dsm-head-title">
                <h2>{saved ? (draft.name || draft.datasetId) : nextOf ? t('nextVersionTitle', { name: draft.name || draft.datasetId }) : t('newDatasetTitle')}</h2>
                <p className="drp-muted">{saved || nextOf ? `${draft.datasetId} · ${viewName(draft.approvedViewId)}${nextOf ? t('nextVersionHint') : ''}` : t('newDatasetHint')}</p>
              </div>
            </div>
            <div className="drp-dsm-head-meta">
              {group && (group.versions.length > 1 || nextOf) && <div className="drp-dsm-versions" role="group" aria-label={t('versionsLabel')}>
                <span className="drp-muted">{t('versions')}</span>
                {group.versions.map(item => <button key={item.id} type="button" className={`drp-dsm-version${item.id === saved?.id ? ' active' : ''}`} aria-pressed={item.id === saved?.id} disabled={!!busy || excelBusy} onClick={() => guard(t('guard.open', { version: versionLabel(item, t) }), () => void openDraft(item.id))}>{versionLabel(item, t)}</button>)}
              </div>}
              <span className={`drp-badge ${published ? 'drp-badge-success' : ''}`}>{saved ? t('badge.saved', { status: t(STATUS_LABEL[saved.status]), revision: saved.revision }) : nextOf ? t('badge.nextVersion', { version: String(nextOf.publishedVersion) }) : t('badge.newDraft')}{saved && dirty ? t('badge.unsaved') : ''}</span>
            </div>
          </div>
          <div className="drp-dsm-flow-bar">
            <ol className="drp-dsm-steps" aria-label={t('publishingSteps')}>
              {steps.map((step, index) => <li key={step.label} className={step.done ? 'done' : index === stage ? 'current' : ''}><span aria-hidden="true">{step.done ? '✓' : index + 1}</span>{step.target ? <button type="button" className="drp-dsm-step-jump" onClick={() => goToMissing(step.target!)}>{step.label}</button> : step.label}{step.done && <span className="drp-sr-only">{t('stepDone')}</span>}</li>)}
            </ol>
            {view && <nav className="drp-dsm-jumps" aria-label={t('jump.label')}>
              <button type="button" className="drp-dsm-jump" onClick={() => goToMissing('drp-dsm-details')}>{t('jump.details')}</button>
              <button type="button" className="drp-dsm-jump" onClick={() => goToMissing('drp-dsm-fields')}>{t('jump.fields', { included, total: view.fields.length })}</button>
              {view.parameters && view.parameters.length > 0 && <button type="button" className="drp-dsm-jump" onClick={() => goToMissing('drp-parameter-heading')}>{t('jump.parameters', { count: view.parameters.length })}</button>}
              {access.status === 'ready' && <button type="button" className={`drp-dsm-jump${published && totalAccessGranted === 0 ? ' drp-dsm-jump-warn' : ''}`} onClick={() => goToMissing('drp-dsm-access-title')}>{t('jump.access', { count: totalAccessGranted })}</button>}
            </nav>}
          </div>
        </div>

        <div className="drp-dsm-body">
        <section className="drp-dsm-section drp-dsm-section-first" aria-labelledby="drp-dsm-details">
          <h3 id="drp-dsm-details" className="drp-ds-subheading">{t('sourceAndDetails')}</h3>
          {view ? <div className="drp-dsm-meta-grid">
            <div className="drp-dsm-meta-field">
              <label className="drp-label" htmlFor="drp-approved-view">{t('approvedSource')}</label>
              <OptionSelect aria-label={t('approvedSource')} id="drp-approved-view" className="drp-input" value={draft.approvedViewId} disabled={disabled || !!saved || excelBusy} onChange={event => void chooseView(event.target.value)}><option value="">{t('selectSource')}</option>{views.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</OptionSelect>
            </div>
            <div className="drp-dsm-meta-field">
              <div className="drp-label-row"><label className="drp-label" htmlFor="drp-dataset-id">{t('datasetId')}</label><span className="drp-required">{t('required')}</span></div>
              <input id="drp-dataset-id" className="drp-input" required aria-required="true" value={draft.datasetId} maxLength={200} placeholder="sales.orders" disabled={disabled || !!saved} onChange={event => edit({ datasetId: event.target.value })} />
              <small className="drp-manager-help">{t('datasetIdHelp')}</small>
            </div>
            <div className="drp-dsm-meta-field">
              <div className="drp-label-row"><label className="drp-label" htmlFor="drp-dataset-name">{t('datasetName')}</label><span className="drp-required">{t('required')}</span></div>
              <input id="drp-dataset-name" className="drp-input" required aria-required="true" value={draft.name} maxLength={200} disabled={disabled} onChange={event => edit({ name: event.target.value })} />
            </div>
            <div className="drp-dsm-meta-field drp-dsm-meta-grain">
              <div className="drp-label-row"><label className="drp-label" htmlFor="drp-dataset-grain">{t('grain')}</label><span className="drp-required">{t('required')}</span></div>
              <input id="drp-dataset-grain" className="drp-input" required aria-required="true" value={draft.grain} maxLength={200} placeholder={t('grainPlaceholder')} disabled={disabled} onChange={event => edit({ grain: event.target.value })} />
              <small className="drp-manager-help">{t('grainHelp')}</small>
            </div>
            <div className="drp-dsm-meta-field drp-dsm-meta-desc">
              <label className="drp-label" htmlFor="drp-dataset-description">{t('description')}</label>
              <textarea id="drp-dataset-description" className="drp-input" value={draft.description} maxLength={4000} rows={1} disabled={disabled} onChange={event => edit({ description: event.target.value })} />
            </div>
          </div> : <div className="drp-dsm-source-pick">
            <label className="drp-label" htmlFor="drp-approved-view">{t('approvedSource')}</label>
            <OptionSelect aria-label={t('approvedSource')} id="drp-approved-view" className="drp-input" value={draft.approvedViewId} disabled={disabled || !!saved || excelBusy} onChange={event => void chooseView(event.target.value)}><option value="">{t('selectSource')}</option>{views.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</OptionSelect>
            {!views.length && <div className="drp-empty drp-empty-compact"><h3>{t('noSources.title')}</h3><p>{t('noSources.hint')}</p></div>}
            {/* Excel import only starts a new dataset from a workbook; once a source object or a draft is open it does not apply. */}
            {!saved && !draft.approvedViewId && (showExcel || excelBusy
              ? <div className="drp-excel-optional">
                <ExcelSnapshotImporter client={client} views={views} disabled={!!busy || blocked} onImported={acceptImportedSnapshot} onBusyChange={setExcelBusy} />
                {!excelBusy && <button type="button" className="drp-link-button" onClick={() => setShowExcel(false)}>{t('hideExcel')}</button>}
              </div>
              : <p className="drp-manager-help drp-excel-entry">{t('excelPrompt')} <button type="button" className="drp-link-button" disabled={!!busy || blocked} onClick={() => setShowExcel(true)}>{t('excelOpen')}</button></p>)}
          </div>}
        </section>

        {view && <section className="drp-dsm-section" aria-labelledby="drp-dsm-fields">
          <div className="drp-dsm-fields-heading">
            <div><h3 id="drp-dsm-fields" className="drp-ds-subheading">{t('fields')}</h3><p className="drp-muted">{t('fieldsIncluded', { included, total: view.fields.length })}</p></div>
            <div className="drp-dsm-fields-tools">
              <input className="drp-input drp-dsm-input" type="search" aria-label={t('searchFields')} placeholder={t('searchFields')} value={fieldSearch} onChange={event => setFieldSearch(event.target.value)} />
              <Select label={t('fieldsFilter.label')} size="sm" value={fieldFilter} onChange={value => setFieldFilter(value as 'all' | 'included' | 'excluded')}
                options={[{ value: 'all', label: t('fieldsFilter.all') }, { value: 'included', label: t('fieldsFilter.included') }, { value: 'excluded', label: t('fieldsFilter.excluded') }]} />
              <button type="button" className="drp-button drp-button-small" disabled={disabled || included === view.fields.length} onClick={() => edit({ fields: view.fields.map(source => draft.fields.find(item => item.sourceFieldId === source.id) ?? defaultField(source)) })}>{t('includeAll')}</button>
              <button type="button" className="drp-button drp-button-small" disabled={disabled || included === 0} onClick={() => edit({ fields: [] })}>{t('clearAll')}</button>
            </div>
          </div>
          <div className="drp-dsm-table-wrap drp-dsm-fields-scroll"><table className="drp-dsm-fields">
            <thead><tr><th scope="col"><span className="drp-sr-only">{t('col.include')}</span></th><th scope="col">{t('col.sourceColumn')}</th><th scope="col">{t('col.displayLabel')}</th><th scope="col">{t('col.fieldId')}</th><th scope="col">{t('col.role')}</th><th scope="col">{t('col.calculations')}</th><th scope="col">{t('col.authorsCan')}</th></tr></thead>
            <tbody>{shownFields.map(source => {
              const field = draft.fields.find(item => item.sourceFieldId === source.id);
              const aggregates: Aggregation[] = numeric(source) ? ['sum', 'avg', 'min', 'max', 'count', 'countDistinct'] : ['count', 'countDistinct'];
              const badId = !!field && (!FIELD_ID.test(field.id) || duplicateIds.has(field.id.toLowerCase()));
              return <tr key={source.id} className={field ? 'selected' : ''}>
                <td data-label={t('col.include')}><input type="checkbox" checked={!!field} disabled={disabled} aria-label={t('includeField', { label: source.label })} onChange={event => toggleField(source, event.target.checked)} /></td>
                <td data-label={t('col.sourceColumn')}><div className="drp-dsm-col-meta"><strong>{source.label}</strong><span className="drp-badge">{source.dataType}{source.nullable ? t('nullable') : ''}</span></div></td>
                {field ? <>
                  <td data-label={t('col.displayLabel')}><input className="drp-input drp-dsm-input" aria-label={t('displayLabelFor', { label: source.label })} value={field.label} maxLength={200} disabled={disabled} onChange={event => editField(source.id, { label: event.target.value })} /></td>
                  <td data-label={t('col.fieldId')}><input className={`drp-input drp-dsm-input${badId ? ' drp-input-invalid' : ''}`} aria-label={t('fieldIdFor', { label: source.label })} aria-invalid={badId || undefined} aria-describedby={badId ? `drp-dsm-id-${source.id}` : undefined} value={field.id} maxLength={50} disabled={disabled} onChange={event => editField(source.id, { id: event.target.value })} />
                    {badId && <small id={`drp-dsm-id-${source.id}`} className="drp-dsm-error">{duplicateIds.has(field.id.toLowerCase()) ? t('fieldId.duplicate') : t('fieldId.invalid')}</small>}</td>
                  <td data-label={t('col.role')}><OptionSelect aria-label={t('roleFor', { label: source.label })} className="drp-input drp-dsm-input" value={field.role} disabled={disabled} onChange={event => editField(source.id, { role: event.target.value as 'dimension' | 'measure' })}><option value="dimension">{t('role.dimension')}</option><option value="measure">{t('role.measure')}</option></OptionSelect></td>
                  <td data-label={t('col.calculations')}><MultiSelect label={t('calculationsFor', { label: source.label })} className="drp-dsm-input" placeholder={t('none')} disabled={disabled}
                    options={aggregates.map(aggregate => ({ value: aggregate, label: t(AGGREGATE_LABEL[aggregate]) }))}
                    value={field.allowedAggregations}
                    onChange={next => editField(source.id, { allowedAggregations: [...field.allowedAggregations.filter(item => !aggregates.includes(item)), ...next as Aggregation[]] })} /></td>
                  <td data-label={t('col.authorsCan')}><div className="drp-dsm-options">
                    <label><input type="checkbox" checked={field.filterable} disabled={disabled} aria-label={t('filterBy', { label: source.label })} onChange={event => editField(source.id, { filterable: event.target.checked })} />{t('filter')}</label>
                    <label><input type="checkbox" checked={field.sortable} disabled={disabled} aria-label={t('sortBy', { label: source.label })} onChange={event => editField(source.id, { sortable: event.target.checked })} />{t('sort')}</label>
                  </div></td>
                </> : <td colSpan={5} className="drp-muted drp-dsm-excluded">{t('notInDataset')}</td>}
              </tr>;
            })}</tbody></table>
            {!shownFields.length && <p className="drp-muted drp-dsm-nofields">{fieldNeedle ? t('noFieldMatch', { term: fieldSearch }) : t('noFieldInFilter')}</p>}
          </div>
        </section>}

        {/* ADR-024: parameters of a stored procedure that report viewers may change; the approved value is the default. */}
        {view?.parameters && view.parameters.length > 0 && <section className="drp-parameter-editor drp-dsm-section" aria-labelledby="drp-parameter-heading">
          <div className="drp-manager-field-heading"><h3 id="drp-parameter-heading">{t('parameters.title')}</h3><span className="drp-muted">{t('parameters.hint')}</span></div>
          {view.parameters.map(parameter => {
            const chosen = draft.parameters?.find(item => item.name.toLowerCase() === parameter.name.toLowerCase());
            const id = `drp-parameter-label-${parameter.name.slice(1)}`;
            return <div key={parameter.name} className={`drp-parameter-row${chosen ? ' selected' : ''}`}>
              <label className="drp-parameter-toggle"><input type="checkbox" checked={!!chosen} disabled={disabled} aria-label={t('parameters.let', { name: parameter.name })}
                onChange={event => edit({ parameters: event.target.checked ? [...(draft.parameters ?? []), { name: parameter.name, label: parameter.name.slice(1) }] : (draft.parameters ?? []).filter(item => item.name.toLowerCase() !== parameter.name.toLowerCase()) })} />
                <strong>{parameter.name}</strong><span className="drp-badge">{parameter.dataType}</span><span className="drp-muted">{t('parameters.default', { value: parameter.value || t('parameters.empty') })}</span></label>
              {chosen && <div><label className="drp-label" htmlFor={id}>{t('parameters.label')}</label><input id={id} className="drp-input" value={chosen.label} maxLength={200} disabled={disabled}
                onChange={event => edit({ parameters: (draft.parameters ?? []).map(item => item === chosen ? { ...item, label: event.target.value } : item) })} /></div>}
            </div>;
          })}
        </section>}

        {/* Integrated dataset access permissions (workspace administrators). Live even when the published schema is immutable. */}
        {view && (allowAccess !== false
          ? <DatasetAccessPanel access={access} datasetExists={datasetExists} published={!!published} disabled={!!busy || excelBusy || loadingSelection || blocked} currentUserId={currentUserId} onSaveAccess={() => void saveAccessOnly()} />
          : published && <section id="drp-dsm-access" className="drp-dsm-section drp-dsm-access" aria-labelledby="drp-dsm-access-title">
              <h3 id="drp-dsm-access-title" className="drp-ds-subheading">{t('access.title')}</h3>
              <p className="drp-muted">{t('access.adminOnly')}</p>
            </section>)}

        {conflict && <div className="drp-notice drp-notice-error" role="alert"><strong>{t('conflict.title')}</strong><p>{t('conflict.hint')}</p><button className="drp-button drp-button-small" onClick={() => saved ? void openDraft(saved.id) : setRetry(value => value + 1)}>{t('conflict.reload')}</button></div>}
        </div>
        {view && <div className="drp-dsm-actions">
          {missing.length > 0
            ? <div className="drp-dsm-missing" role="status">
              <strong>{t('missing.title')}</strong>
              <ul>{missing.map(item => <li key={item.label}>
                <button type="button" className="drp-link-button" aria-label={t('missing.go', { label: item.label })} onClick={() => goToMissing(item.target)}>{item.label}</button>
              </li>)}</ul>
            </div>
            : <span className="drp-manager-help" role="status">{nextHint}</span>}
          <div className="drp-dsm-actions-buttons">
          {published
            ? <>{access.dirty && <button className="drp-button drp-button-primary" disabled={!!busy || access.saving} onClick={() => void saveAccessOnly()}>{access.saving ? t('access.saving') : t('access.savePendingCount', { count: access.pendingCount })}</button>}<button className={`drp-button${access.dirty ? '' : ' drp-button-primary'}`} disabled={!!busy || access.saving} onClick={() => guard(t('createNextVersion'), () => newDraft(true))}>{t('createNextVersion')}</button></>
            : <><button className={`drp-button${primaryDraftAction === 'save' ? ' drp-button-primary' : ''}`} disabled={!canSave} onClick={() => void run('save')}>{busy === 'save' ? t('saving') : t('saveDraft')}</button><button className={`drp-button${primaryDraftAction === 'validate' ? ' drp-button-primary' : ''}`} disabled={!canValidate} onClick={() => void run('validate')}>{busy === 'validate' ? t('validating') : t('validate')}</button><button className={`drp-button${primaryDraftAction === 'publish' ? ' drp-button-primary' : ''}`} disabled={!canPublish} onClick={() => void run('publish')}>{busy === 'publish' ? t('publishing') : t('publish')}</button></>}
          </div>
        </div>}
      </>}
    </div>
  </section>;
}
