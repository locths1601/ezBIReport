import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ReportingClient } from '@drp/client';
import type { DeleteDependants } from '@drp/contracts';
import { ErrorNotice, Loading } from './shared';
import { useReportingClient } from './context';
import { useT } from './i18n/core';
import { deleteDialogMessages } from './i18n/messages/deleteDialog';

export type DeleteTargetKind = 'report' | 'dashboard' | 'dataset';

/** What went, for the notice the caller shows after the row disappears. */
export interface DeleteOutcome {
  name: string;
  /** Dependant reports, dashboards and public links deleted along with it. */
  extras: number;
}

export interface DeleteDialogProps {
  client?: ReportingClient;
  kind: DeleteTargetKind;
  /** The artifact id, or the dataset id for a dataset. */
  id: string;
  name: string;
  /** The item itself has a published version, so viewers lose access at once. */
  published?: boolean;
  onCancel: () => void;
  onDeleted: (outcome: DeleteOutcome) => void;
}

/**
 * ADR-034 D3/D4: the one confirmation for a permanent delete. It asks the dependants route on
 * open and names every report, dashboard and public link that goes with the item, because
 * nothing refuses and nothing can be undone. The confirm button carries the total count so a
 * cascade can never look like a single delete. Hiding the trigger is a convenience only — the
 * server rechecks who may delete on every call, and a refusal is shown here with a retry.
 */
export function DeleteDialog({ client: propClient, kind, id, name, published = false, onCancel, onDeleted }: DeleteDialogProps) {
  const client = useReportingClient(propClient);
  const t = useT(deleteDialogMessages);
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [dependants, setDependants] = useState<DeleteDependants | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>(null);

  // Focus starts on Cancel — the safe choice — and returns to the trigger when the dialog closes.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    cancelButton.current?.focus();
    return () => previous?.focus?.();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setDependants(null); setLoadError(null);
    const ask = kind === 'dataset' ? client.datasetDependants(id, controller.signal) : client.artifactDependants(id, controller.signal);
    ask
      .then(answer => { if (!controller.signal.aborted) setDependants(answer); })
      .catch(reason => { if (!controller.signal.aborted) setLoadError(reason); });
    return () => controller.abort();
  }, [client, kind, id, reload]);

  // The item itself is never listed as something that goes "with it".
  const cascade = (dependants?.artifacts ?? []).filter(item => item.id !== id);
  const linkCount = dependants?.publicLinkCount ?? 0;
  const extras = cascade.length + linkCount;
  const publishedCascade = cascade.filter(item => item.published).length;

  async function confirm() {
    setDeleting(true); setDeleteError(null);
    try {
      if (kind === 'dataset') await client.deleteDataset(id); else await client.deleteArtifact(id);
      onDeleted({ name, extras });
    } catch (reason) {
      setDeleteError(reason);
      setDeleting(false);
    }
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !deleting) { event.preventDefault(); event.stopPropagation(); onCancel(); return; }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), summary, [tabindex="0"]') ?? []);
    if (!focusable.length) return;
    const first = focusable[0]!; const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  const title = kind === 'dataset' ? t('titleDataset', { name }) : kind === 'dashboard' ? t('titleDashboard', { name }) : t('titleReport', { name });
  const confirmLabel = deleting ? t('deleting')
    : extras > 0 ? t('confirmCount', { count: extras + 1 })
    : kind === 'dataset' ? t('confirmDataset')
    : kind === 'dashboard' ? t('confirmDashboard')
    : t('confirmReport');

  return <div className="drp-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !deleting) onCancel(); }}>
    <div ref={dialog} className="drp drp-dialog drp-delete-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <h2 id={titleId}>{title}</h2>
      <p className="drp-dialog-lead">{t('permanent')}</p>
      {published && <p className="drp-notice drp-notice-warning">{t('publishedItem')}</p>}
      {!dependants && loadError === null && <Loading label={t('checking')} />}
      {loadError !== null && <ErrorNotice error={loadError} retry={() => setReload(value => value + 1)} />}
      {dependants && (extras === 0
        ? <p className="drp-muted">{kind === 'dataset' ? t('nothingElseDataset') : t('nothingElseArtifact')}</p>
        : <div className="drp-delete-cascade">
          {cascade.length > 0 && <>
            <p><strong>{t('alsoArtifacts', { count: cascade.length })}</strong></p>
            <ul className="drp-delete-list">{cascade.map(item => <li key={item.id}>
              <strong>{item.name}</strong> <small className="drp-muted">{item.kind === 'report' ? t('kindReport') : t('kindDashboard')} · {item.published ? t('published') : t('draft')}</small>
            </li>)}</ul>
            {publishedCascade > 0 && <p>{t('publishedDependants', { count: publishedCascade })}</p>}
          </>}
          {linkCount > 0 && <p>{t('alsoLinks', { count: linkCount })}</p>}
        </div>)}
      {deleteError !== null && <ErrorNotice error={deleteError} retry={() => void confirm()} />}
      <div className="drp-dialog-actions">
        <button type="button" ref={cancelButton} className="drp-button" disabled={deleting} onClick={onCancel}>{t('cancel')}</button>
        <button type="button" className="drp-button drp-button-danger" disabled={deleting || !dependants} onClick={() => void confirm()}>{confirmLabel}</button>
      </div>
    </div>
  </div>;
}
