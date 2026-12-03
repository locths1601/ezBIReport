import { useEffect, useMemo, useState } from 'react';
import type { ReportingClient } from '@drp/client';
import type { ArtifactResponse } from '@drp/contracts';
import { ErrorNotice, Loading } from './shared';
import { useReportingClient } from './context';
import { Select } from './ui';
import { ReportViewer } from './viewer';
import { EmbedPanel } from './embed-panel';
import { PublishToWebPanel } from './public-links';
import { DeleteDialog } from './delete-dialog';
import { useT, type Translate } from './i18n/core';
import { libraryMessages } from './i18n/messages/library';

type LibraryT = Translate<typeof libraryMessages.en>;

export interface ArtifactLibraryProps {
  client?: ReportingClient;
  onOpen: (id: string, kind: string, published: boolean) => void;
  allowEditDraft?: boolean;
  refreshKey?: number;
}

/** Loads the caller's reports and dashboards; a new client or refresh key loads them again and drops stale answers. */
function useArtifacts(client: ReportingClient, refreshKey: number) {
  const [stateClient, setStateClient] = useState(client);
  const [artifacts, setArtifacts] = useState<ArtifactResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setStateClient(client);
    setLoading(true); setError(null); setArtifacts([]);
    client.listArtifacts(controller.signal).then(items => { if (!controller.signal.aborted) setArtifacts(items); }).catch(reason => { if (!controller.signal.aborted) setError(reason); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [client, refreshKey, retry]);
  return {
    artifacts,
    loading: loading || stateClient !== client,
    error,
    retry: () => setRetry(value => value + 1),
    /** Drops a deleted item from the list without a round trip. */
    remove: (id: string) => setArtifacts(items => items.filter(item => item.id !== id)),
  };
}

const HELPER_PREFIX = 'drp_internal_count_';

function ArtifactKindIcon({ kind }: { kind: 'report' | 'dashboard' }) {
  const props = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.55, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  return kind === 'report'
    ? <svg {...props}><rect x="2.5" y="1.8" width="11" height="12.4" rx="1.6" /><path d="M5 5.2h6M5 8h6M5 10.8h4" /></svg>
    : <svg {...props}><rect x="2" y="2" width="5.2" height="5.2" rx="1.2" /><rect x="8.8" y="2" width="5.2" height="5.2" rx="1.2" /><rect x="2" y="8.8" width="5.2" height="5.2" rx="1.2" /><rect x="8.8" y="8.8" width="5.2" height="5.2" rx="1.2" /></svg>;
}

function artifactMeta(artifact: ArtifactResponse, t: LibraryT): string {
  const parts: string[] = [];
  const def = artifact.definition;
  if (def.kind === 'report') {
    const query = def.components[0]?.query;
    if (query?.datasetId) parts.push(query.datasetId);
    const cols = (query?.dimensions.length ?? 0) + (query?.measures.filter(item => !item.alias?.startsWith(HELPER_PREFIX)).length ?? 0);
    if (cols > 0) parts.push(t('metaColumns', { count: cols }));
  } else {
    const widgets = def.schemaVersion === 2 ? def.pages.flatMap(page => page.widgets) : def.widgets;
    const datasets = [...new Set(widgets.map(widget => widget.query.datasetId).filter(Boolean))];
    if (datasets.length) parts.push(datasets.join(', '));
    if (def.schemaVersion === 2 && def.pages.length > 1) parts.push(t('metaPages', { count: def.pages.length }));
    if (widgets.length > 0) parts.push(t('metaVisuals', { count: widgets.length }));
  }
  parts.push(t('metaRevision', { revision: artifact.revision }));
  return parts.join(' · ');
}

/** Compact card list, shown under the designer in hosts that embed ReportStudio. */
export function ArtifactLibrary({ client: propClient, onOpen, allowEditDraft = false, refreshKey = 0 }: ArtifactLibraryProps) {
  const client = useReportingClient(propClient);
  const { artifacts, loading, error, retry } = useArtifacts(client, refreshKey);
  const t = useT(libraryMessages);
  if (loading) return <Loading label={t('loadingSaved')} />;
  if (error) return <ErrorNotice error={error} retry={retry} />;
  if (!artifacts.length) return <div className="drp-empty drp-empty-compact"><h3>{t('emptyTitle')}</h3><p>{t('emptyCompactHint')}</p></div>;
  return <div className="drp-artifact-list">{artifacts.map(artifact => {
    const published = artifact.publishedVersion !== null;
    const isReport = artifact.definition.kind === 'report';
    const canOpen = published || isReport || artifact.definition.kind === 'dashboard';
    const state = published ? t('publishedVersion', { version: String(artifact.publishedVersion) }) : t('draftContinue');
    return <div key={artifact.id} className="drp-artifact-item"><button className="drp-artifact-card" onClick={() => onOpen(artifact.id, artifact.definition.kind, published)} disabled={!canOpen}><span className={`drp-file-icon ${isReport ? 'drp-file-icon-report' : 'drp-file-icon-dashboard'}`}><ArtifactKindIcon kind={isReport ? 'report' : 'dashboard'} /></span><span><strong>{artifact.definition.name}</strong><small>{isReport ? t('kindReport') : t('kindDashboard')} · {state}</small></span><span className="drp-artifact-arrow" aria-hidden="true">→</span></button>{/* A published artifact can be opened for editing too (to change it or publish it again on newer dataset versions). */}{allowEditDraft && published && <button className="drp-button drp-button-small" aria-label={t('editNamed', { name: artifact.definition.name })} onClick={() => onOpen(artifact.id, artifact.definition.kind, false)}>{artifact.status === 'draft' ? t('editDraft') : t('edit')}</button>}</div>;
  })}</div>;
}

export interface ArtifactViewerPanelProps {
  client?: ReportingClient;
  artifactId: string;
  onBack: () => void;
  backLabel?: string;
  /** ADR-028: show the Embed action. */
  showEmbed?: boolean;
  /** ADR-029: show "Publish to web" (workspace administrators). */
  showPublishToWeb?: boolean;
}

/** A published report or dashboard with the Studio-only Embed and Publish to web actions above it. */
export function ArtifactViewerPanel({ client: propClient, artifactId, onBack, backLabel, showEmbed = false, showPublishToWeb = false }: ArtifactViewerPanelProps) {
  const client = useReportingClient(propClient);
  const [embedOpen, setEmbedOpen] = useState(false);
  const [webOpen, setWebOpen] = useState(false);
  const t = useT(libraryMessages);
  const topActions = (showEmbed || showPublishToWeb) ? <div className="drp-embed-toolbar">
    {showPublishToWeb && <button type="button" className="drp-button drp-button-small" aria-expanded={webOpen} aria-controls="drp-publish-panel" onClick={() => setWebOpen(open => !open)}>{webOpen ? t('hidePublishToWeb') : t('publishToWeb')}</button>}
    {showEmbed && <button type="button" className="drp-button drp-button-small" aria-expanded={embedOpen} aria-controls="drp-embed-panel" onClick={() => setEmbedOpen(open => !open)}>{embedOpen ? t('hideEmbed') : t('embed')}</button>}
  </div> : undefined;
  const topPanel = <>
    {showPublishToWeb && webOpen && <div id="drp-publish-panel"><PublishToWebPanel client={client} artifactId={artifactId} /></div>}
    {showEmbed && embedOpen && <div id="drp-embed-panel"><EmbedPanel client={client} artifactId={artifactId} /></div>}
  </>;
  return <div className="drp">
    <ReportViewer client={client} artifactId={artifactId} onBack={onBack} backLabel={backLabel} topActions={topActions} topPanel={topPanel} />
  </div>;
}

export interface ReportLibraryProps {
  client?: ReportingClient;
  /** Open a report or dashboard in the designer (a draft, or a published one to change it). */
  onEdit: (id: string) => void;
  /** Start a new report in the designer. */
  onNew: () => void;
  showEmbed?: boolean;
  showPublishToWeb?: boolean;
  refreshKey?: number;
  /**
   * ADR-034: offer the permanent Delete action. Hiding it is a convenience for people who
   * cannot delete; the server rechecks the owner and administrator rules on every call.
   */
  allowDelete?: boolean;
}

type KindFilter = 'all' | 'report' | 'dashboard';
type StatusFilter = 'all' | 'published' | 'draft';
const kindFilters = (t: LibraryT) => [{ value: 'all', label: t('filterAllKinds') }, { value: 'report', label: t('filterReports') }, { value: 'dashboard', label: t('filterDashboards') }];
const statusFilters = (t: LibraryT) => [{ value: 'all', label: t('filterAllStatuses') }, { value: 'published', label: t('filterPublished') }, { value: 'draft', label: t('filterDrafts') }];

function statusOf(artifact: ArtifactResponse, t: LibraryT): { label: string; detail?: string; published: boolean } {
  if (artifact.publishedVersion === null) return { label: t('draft'), detail: t('notPublished'), published: false };
  const label = t('publishedVersion', { version: String(artifact.publishedVersion) });
  return artifact.status === 'draft'
    ? { label, detail: t('unpublishedChanges'), published: true }
    : { label, published: true };
}

/** The Report library page: every report and dashboard the person may open, with search and filters. */
export function ReportLibrary({ client: propClient, onEdit, onNew, showEmbed = false, showPublishToWeb = false, refreshKey = 0, allowDelete = true }: ReportLibraryProps) {
  const client = useReportingClient(propClient);
  const [reload, setReload] = useState(0);
  const { artifacts, loading, error, retry, remove } = useArtifacts(client, refreshKey + reload);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [viewing, setViewing] = useState<{ id: string; name: string } | null>(null);
  /** The item waiting in the delete confirmation (ADR-034 D4). */
  const [deleting, setDeleting] = useState<{ id: string; name: string; kind: 'report' | 'dashboard'; published: boolean } | null>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => { setViewing(null); setDeleting(null); setNotice(''); }, [client]);
  const t = useT(libraryMessages);

  const visible = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return artifacts.filter(item => (kind === 'all' || item.definition.kind === kind)
      && (status === 'all' || (status === 'published') === (item.publishedVersion !== null))
      && (!needle || item.definition.name.toLocaleLowerCase().includes(needle)));
  }, [artifacts, search, kind, status]);

  if (viewing) return <section className="drp drp-report-library" aria-label={viewing.name}>
    <ArtifactViewerPanel client={client} artifactId={viewing.id} onBack={() => setViewing(null)} backLabel={t('backToLibrary')} showEmbed={showEmbed} showPublishToWeb={showPublishToWeb} />
  </section>;

  const filtered = search.trim() !== '' || kind !== 'all' || status !== 'all';
  return <section className="drp drp-dataset-manager drp-report-library">
    <div className="drp-section-heading"><div><span className="drp-eyebrow">{t('eyebrow')}</span><h1>{t('title')}</h1><p>{t('intro')}</p></div>
      <div className="drp-source-heading-actions"><button className="drp-button" onClick={() => setReload(value => value + 1)} disabled={loading}>{t('refresh')}</button>
        <button className="drp-button drp-button-primary" onClick={onNew}>{t('newReportPlus')}</button></div></div>
    {notice && <div className="drp-notice drp-notice-success" role="status">{notice}</div>}
    {deleting && <DeleteDialog client={client} kind={deleting.kind} id={deleting.id} name={deleting.name} published={deleting.published}
      onCancel={() => setDeleting(null)}
      onDeleted={outcome => { remove(deleting.id); setDeleting(null); setNotice(outcome.extras > 0 ? t('deletedWith', { name: outcome.name, count: outcome.extras }) : t('deleted', { name: outcome.name })); }} />}
    {loading ? <Loading label={t('loadingAll')} /> : error ? <ErrorNotice error={error} retry={retry} /> : <div className="drp-ds-list">
      <div className="drp-ds-toolbar">
        <input className="drp-input drp-ds-search" type="search" aria-label={t('searchLabel')} placeholder={t('searchPlaceholder')} value={search} onChange={event => setSearch(event.target.value)} />
        <Select label={t('type')} value={kind} onChange={value => setKind(value as KindFilter)} options={kindFilters(t)} size="sm" />
        <Select label={t('status')} value={status} onChange={value => setStatus(value as StatusFilter)} options={statusFilters(t)} size="sm" />
        <span className="drp-muted drp-ds-count" aria-live="polite">{visible.length === artifacts.length ? t('items', { count: artifacts.length }) : t('visibleOf', { visible: visible.length, total: artifacts.length })}</span>
      </div>
      {visible.length ? <div className="drp-ds-table-wrap"><table className="drp-ds-table drp-library-table">
        <thead><tr><th scope="col">{t('name')}</th><th scope="col">{t('type')}</th><th scope="col">{t('status')}</th><th scope="col"><span className="drp-sr-only">{t('actions')}</span></th></tr></thead>
        <tbody>{visible.map(item => {
          const state = statusOf(item, t);
          const name = item.definition.name;
          const isReport = item.definition.kind === 'report';
          const editLabel = state.published ? (item.status === 'draft' ? t('editDraft') : t('edit')) : t('continueEditing');
          return <tr key={item.id}>
            <td><div className="drp-library-name-cell"><button className="drp-ds-open drp-library-open" onClick={() => state.published ? setViewing({ id: item.id, name }) : onEdit(item.id)}>
              <span className={`drp-library-icon ${isReport ? 'drp-library-icon-report' : 'drp-library-icon-dashboard'}`} aria-hidden="true"><ArtifactKindIcon kind={isReport ? 'report' : 'dashboard'} /></span><strong>{name}</strong></button>
              <small className="drp-library-meta">{artifactMeta(item, t)}</small></div></td>
            <td><span className="drp-library-kind-pill">{isReport ? t('kindReport') : t('kindDashboard')}</span></td>
            <td><span className={`drp-badge${state.published ? ' drp-badge-success' : ''}`}>{state.label}</span>{state.detail && <small>{state.detail}</small>}</td>
            <td className="drp-library-actions"><div>
              {state.published && <button className="drp-button drp-button-small" aria-label={t('openNamed', { name })} onClick={() => setViewing({ id: item.id, name })}>{t('open')}</button>}
              <button className="drp-button drp-button-small" aria-label={t('actionNamed', { action: editLabel, name })} onClick={() => onEdit(item.id)}>{editLabel}</button>
              {allowDelete && <button className="drp-button drp-button-small drp-button-danger" aria-label={t('deleteNamed', { name })}
                onClick={() => { setNotice(''); setDeleting({ id: item.id, name, kind: isReport ? 'report' : 'dashboard', published: state.published }); }}>{t('delete')}</button>}
            </div></td>
          </tr>;
        })}</tbody></table></div>
        : <div className="drp-empty drp-empty-compact">{filtered && artifacts.length
          ? <><h3>{t('noMatchTitle')}</h3><p>{t('noMatchHint')}</p><button className="drp-button drp-button-small" onClick={() => { setSearch(''); setKind('all'); setStatus('all'); }}>{t('clearFilters')}</button></>
          : <><h3>{t('emptyTitle')}</h3><p>{t('emptyHint')}</p><button className="drp-button drp-button-small" onClick={onNew}>{t('newReport')}</button></>}</div>}
    </div>}
  </section>;
}
