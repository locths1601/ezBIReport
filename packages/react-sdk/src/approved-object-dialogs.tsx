import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { ApprovedViewDependants, ApprovedViewParameter, DataSourceView, UpdateApprovedViewRequest } from '@drp/contracts';
import { ErrorNotice, Loading } from './shared';
import { DateField } from './ui/date-field';
import { useT, type MessageKey } from './i18n/core';
import { approvedObjectMessages } from './i18n/messages/approvedObjects';

type Key = MessageKey<typeof approvedObjectMessages.en>;
const useMessages = () => useT(approvedObjectMessages);

const KIND_LABEL: Record<string, Key> = { view: 'kind.view', table: 'kind.table', procedure: 'kind.procedure' };
const PARAMETER_HINT: Record<string, Key> = { string: 'parameter.string', integer: 'parameter.integer', decimal: 'parameter.decimal', date: 'parameter.date' };

/** Text values may be empty: many procedures read an empty list as "everyone". Dates and numbers must be given. */
export const parameterValueGiven = (dataType: string, value: string | undefined) => dataType === 'string' || (value ?? '').trim() !== '';

/** ADR-035 D2: the server's answer when something started using the object (a race). */
export const inUse = (reason: unknown) => reason instanceof ReportingError && reason.status === 409 && reason.code === 'approved_view_in_use';
const isUsed = (dependants: ApprovedViewDependants) => dependants.datasets.length > 0 || dependants.excelSnapshotCount > 0;

/**
 * A modal shell: focus starts on `initial` (or the first field), Tab stays inside, Escape closes,
 * and focus returns to the trigger — or to `fallback` when the trigger is gone (a removed row).
 */
function Modal({ title, onClose, busy, initial, fallback, className, children }: {
  title: string; onClose: () => void; busy: boolean; initial?: RefObject<HTMLElement | null>; fallback?: () => HTMLElement | null; className?: string; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    (initial?.current ?? ref.current?.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])'))?.focus();
    return () => {
      if (previous && previous.isConnected && previous !== document.body) previous.focus();
      else fallbackRef.current?.()?.focus();
    };
  }, []);
  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !busy) { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(ref.current?.querySelectorAll<HTMLElement>('input:not([disabled]), textarea:not([disabled]), button:not([disabled]), summary, [tabindex="0"]') ?? []);
    if (!focusable.length) return;
    const first = focusable[0]!; const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  return <div className="drp-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div ref={ref} className={`drp drp-dialog drp-ds-dialog ${className ?? ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <h2 id={titleId}>{title}</h2>
      {children}
    </div>
  </div>;
}

function kindOf(view: DataSourceView, t: ReturnType<typeof useMessages>) {
  return view.origin === 'excelSnapshot' ? t('kind.excelSnapshot') : t(KIND_LABEL[view.objectType] ?? 'kind.view');
}

export interface ApprovedObjectDialogProps {
  client: ReportingClient;
  alias: string;
  view: DataSourceView;
  onClose: () => void;
  /** Where focus goes when the trigger no longer exists. */
  fallbackFocus?: () => HTMLElement | null;
}

/**
 * ADR-035 D1: rename an approved object; a procedure's parameter values change only while no
 * dataset uses it. The target (source, schema, object, kind) is shown, never editable.
 */
export function EditApprovedObjectDialog({ client, alias, view, onClose, fallbackFocus, onSaved }: ApprovedObjectDialogProps & {
  onSaved: (name: string, message: string) => void;
}) {
  const t = useMessages();
  const procedure = view.objectType === 'procedure' && view.origin !== 'excelSnapshot';
  const [name, setName] = useState(view.name);
  const [parameters, setParameters] = useState<ApprovedViewParameter[] | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [locked, setLocked] = useState(true);
  const [raced, setRaced] = useState(false);
  const [loading, setLoading] = useState(procedure);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const baseId = useId();

  useEffect(() => {
    if (!procedure) return;
    const controller = new AbortController();
    setLoading(true); setLoadError(null);
    Promise.all([client.getApprovedView(view.id, controller.signal), client.approvedViewDependants(alias, view.id, controller.signal)])
      .then(([details, dependants]) => {
        if (controller.signal.aborted) return;
        const items = details.parameters ?? [];
        setParameters(items);
        setValues(Object.fromEntries(items.map(item => [item.name, item.value])));
        setLocked(isUsed(dependants));
      })
      .catch(reason => { if (!controller.signal.aborted) setLoadError(reason); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [client, alias, view.id, procedure, reload]);

  const trimmed = name.trim();
  const parametersChanged = !locked && !!parameters?.some(item => (values[item.name] ?? '').trim() !== item.value);
  const parametersComplete = !parameters || parameters.every(item => parameterValueGiven(item.dataType, values[item.name]));
  const changed = trimmed !== view.name || parametersChanged;
  const canSave = !!trimmed && changed && (!parametersChanged || parametersComplete) && !busy;

  async function save() {
    if (!canSave) return;
    setBusy(true); setFailure(null);
    const request: UpdateApprovedViewRequest = { name: trimmed };
    if (parametersChanged && parameters) request.parameters = parameters.map(item => ({ name: item.name, value: (values[item.name] ?? '').trim() }));
    try {
      const summary = await client.updateApprovedView(alias, view.id, request);
      const saved = summary.name || trimmed;
      onSaved(saved, parametersChanged || saved === view.name ? t('notice.saved', { name: saved }) : t('notice.renamed', { old: view.name, name: saved }));
    } catch (reason) {
      setBusy(false);
      if (inUse(reason) && parameters) {
        // A dataset started using it: the values lock, and the name can still be saved.
        setLocked(true); setRaced(true);
        setValues(Object.fromEntries(parameters.map(item => [item.name, item.value])));
      } else setFailure(reason);
    }
  }

  return <Modal title={t('edit.title', { name: view.name })} onClose={onClose} busy={busy} initial={nameField} fallback={fallbackFocus} className="drp-approved-dialog">
    <p className="drp-dialog-lead">{t.rich('edit.target', { code: chunk => <code>{chunk}</code> }, { kind: kindOf(view, t), object: `${view.schemaName}.${view.objectName}` })}</p>
    <div className="drp-ds-form">
      <div>
        <label className="drp-label" htmlFor={`${baseId}-name`}>{t('displayName')}</label>
        <input id={`${baseId}-name`} ref={nameField} className="drp-input" value={name} maxLength={200} required aria-invalid={!trimmed || undefined}
          aria-describedby={`${baseId}-name-help`} onChange={event => setName(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void save(); } }} />
        <small id={`${baseId}-name-help`} className="drp-manager-help">{trimmed ? t('displayName.help') : t('displayName.required')}</small>
      </div>
      {procedure && (loading ? <Loading label={t('parameters.checking')} />
        : loadError !== null ? <ErrorNotice error={loadError} retry={() => setReload(value => value + 1)} />
        : parameters && parameters.length > 0 && <fieldset className="drp-source-parameters">
          <legend>{t('parameters.legend')}</legend>
          {locked ? <>
            {raced && <p className="drp-notice drp-notice-warning" role="status">{t('blocked.raced')}</p>}
            <p className="drp-muted" id={`${baseId}-locked`}>{t('parameters.locked')}</p>
            <dl className="drp-source-properties drp-approved-parameters">{parameters.map(item => <div key={item.name}><dt>{item.name}</dt><dd>{item.value || '—'}</dd></div>)}</dl>
          </> : <>
            <p className="drp-muted">{t('parameters.editable')}</p>
            {parameters.map(item => {
              const id = `${baseId}-parameter-${item.name.replace(/^@/, '')}`;
              const hint = PARAMETER_HINT[item.dataType];
              return <div key={item.name} className="drp-source-parameter">
                <label className="drp-label" htmlFor={id}>{item.name} {hint && <small>{t(hint)}</small>}</label>
                {item.dataType === 'date'
                  ? <DateField id={id} value={values[item.name] ?? ''} onChange={value => setValues(current => ({ ...current, [item.name]: value }))} />
                  : <input id={id} className="drp-input" type="text" inputMode={item.dataType === 'integer' || item.dataType === 'decimal' ? 'decimal' : undefined} maxLength={4000}
                    value={values[item.name] ?? ''} onChange={event => setValues(current => ({ ...current, [item.name]: event.target.value }))} />}
              </div>;
            })}
          </>}
        </fieldset>)}
      {failure !== null && <ErrorNotice error={failure} retry={() => void save()} />}
      <div className="drp-dialog-actions">
        <button type="button" className="drp-button drp-button-small" disabled={busy} onClick={onClose}>{t('cancel')}</button>
        <button type="button" className="drp-button drp-button-small drp-button-primary" disabled={!canSave} onClick={() => void save()}>{busy ? t('saving') : t('save')}</button>
      </div>
    </div>
  </Modal>;
}

/**
 * ADR-035 D2: remove an approved object. The dependants route is asked first; an object a
 * dataset or an Excel snapshot uses is never offered for removal, and the datasets to delete
 * first are named. A 409 from the server (something started using it) shows the same answer.
 */
export function RemoveApprovedObjectDialog({ client, alias, view, onClose, fallbackFocus, onRemoved }: ApprovedObjectDialogProps & {
  onRemoved: (message: string) => void;
}) {
  const t = useMessages();
  const [dependants, setDependants] = useState<ApprovedViewDependants | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [raced, setRaced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setDependants(null); setLoadError(null);
    client.approvedViewDependants(alias, view.id, controller.signal)
      .then(answer => { if (!controller.signal.aborted) setDependants(answer); })
      .catch(reason => { if (!controller.signal.aborted) setLoadError(reason); });
    return () => controller.abort();
  }, [client, alias, view.id, reload]);

  const blocked = raced || (dependants !== null && isUsed(dependants));

  async function confirm() {
    setBusy(true); setFailure(null);
    try {
      await client.deleteApprovedView(alias, view.id);
      onRemoved(t('notice.removed', { name: view.name }));
    } catch (reason) {
      setBusy(false);
      if (inUse(reason)) { setRaced(true); setReload(value => value + 1); }
      else setFailure(reason);
    }
  }

  const object = `${view.schemaName}.${view.objectName}`;
  return <Modal title={t('remove.title', { name: view.name })} onClose={onClose} busy={busy} initial={cancelButton} fallback={fallbackFocus} className="drp-delete-dialog drp-approved-dialog">
    {loadError !== null ? <ErrorNotice error={loadError} retry={() => setReload(value => value + 1)} />
      : blocked ? <div className="drp-delete-cascade" role={raced ? 'alert' : undefined}>
        <p><strong>{t('blocked.lead', { name: view.name })}</strong></p>
        {raced && <p>{t('blocked.raced')}</p>}
        {dependants && dependants.datasets.length > 0 && <>
          <p>{t('blocked.datasets', { count: dependants.datasets.length })}</p>
          <ul className="drp-delete-list">{dependants.datasets.map(item => <li key={item.datasetId}>
            <strong>{item.name || item.datasetId}</strong> <small className="drp-muted"><code>{item.datasetId}</code> · {item.published ? t('published') : t('draft')}</small>
          </li>)}</ul>
        </>}
        {dependants && dependants.excelSnapshotCount > 0 && <p>{t('blocked.snapshots', { count: dependants.excelSnapshotCount })}</p>}
        {!dependants && <Loading label={t('remove.checking')} />}
        <p>{t('blocked.next')}</p>
      </div>
      : !dependants ? <Loading label={t('remove.checking')} />
      : <p className="drp-dialog-lead">{t('remove.consequence', { name: view.name, object })}</p>}
    {failure !== null && <ErrorNotice error={failure} retry={() => void confirm()} />}
    <div className="drp-dialog-actions">
      <button type="button" ref={cancelButton} className="drp-button" disabled={busy} onClick={onClose}>{blocked ? t('close') : t('cancel')}</button>
      {!blocked && <button type="button" className="drp-button drp-button-danger" disabled={busy || !dependants} onClick={() => void confirm()}>{busy ? t('remove.removing') : t('remove.confirm')}</button>}
    </div>
  </Modal>;
}
