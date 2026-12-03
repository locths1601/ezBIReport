import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { AdminCreatedPublicLink, AdminPublicLink, ArtifactResponse, EmbedSettings } from '@drp/contracts';
import type { ReportingClient } from '@drp/client';
import { ErrorNotice, Loading } from './shared';
import { DateField, formatDate } from './ui/date-field';
import { useReportingClient } from './context';
import { useT } from './i18n/core';
import { publicLinksMessages } from './i18n/messages/publicLinks';

const strong = (chunk: ReactNode) => <strong>{chunk}</strong>;
const code = (chunk: ReactNode) => <code>{chunk}</code>;

const absolute = (path: string, serverUrl?: string) => (serverUrl ?? globalThis.location?.origin ?? '').replace(/\/$/, '') + path;
const pad = (value: number) => String(value).padStart(2, '0');
/** Creation time in the viewer's own time zone. */
const createdDay = (iso: string) => { const date = new Date(iso); return Number.isNaN(date.getTime()) ? iso : formatDate(`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`); };
/** Expiry is stored as the end of the chosen day in UTC (see create), so its UTC date is the day the administrator picked. */
const expiryDay = (iso: string | null) => iso ? formatDate(iso.slice(0, 10)) : '—';

function Copy({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const t = useT(publicLinksMessages);
  return <button type="button" className="drp-button drp-button-small" aria-label={t('copyNamed', { label: label.toLowerCase() })}
    onClick={() => void globalThis.navigator?.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => undefined)}>{copied ? t('copied') : t('copy')}</button>;
}

export interface PublishToWebPanelProps {
  client: ReportingClient;
  artifactId: string;
  /** The DRP server's public URL, used in the link. Defaults to this page's origin. */
  serverUrl?: string;
}

/**
 * ADR-029: "Publish to web" for one published report (workspace administrators). Warns plainly, creates the link and
 * shows its URL and iframe code once. Links are listed and revoked on the Public links page.
 */
export function PublishToWebPanel({ client, artifactId, serverUrl }: PublishToWebPanelProps) {
  const [settings, setSettings] = useState<EmbedSettings | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [title, setTitle] = useState('');
  const [expires, setExpires] = useState('');
  const [allowExport, setAllowExport] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<AdminCreatedPublicLink | null>(null);
  const t = useT(publicLinksMessages);
  const ids = { heading: useId(), title: useId(), expires: useId(), export: useId(), understood: useId() };

  useEffect(() => {
    const controller = new AbortController();
    client.getEmbedSettings(controller.signal).then(setSettings, reason => { if (!controller.signal.aborted) setError(reason); });
    return () => controller.abort();
  }, [client]);

  async function create() {
    setBusy(true); setError(null);
    try {
      setCreated(await client.createPublicLink({ artifactId, allowExport, ...(title.trim() ? { title: title.trim() } : {}), ...(expires ? { expiresAt: `${expires}T23:59:59Z` } : {}) }));
    } catch (reason) { setError(reason); }
    finally { setBusy(false); }
  }

  const url = created ? absolute(created.url, serverUrl) : '';
  const iframe = `<iframe src="${url}" title="${(created?.link.title ?? t('defaultIframeTitle')).replace(/"/g, '&quot;')}" width="100%" height="720" style="border:0" referrerpolicy="no-referrer"></iframe>`;
  return <section className="drp-embed-panel drp-publish-panel" aria-labelledby={ids.heading}>
    <h2 id={ids.heading}>{t('publishTitle')}</h2>
    {!settings && !error ? <Loading label={t('checking')} />
      : settings && !settings.publicLinksEnabled ? <div className="drp-notice" role="status"><strong>{t('offTitle')}</strong>
          <p>{t.rich('offHint', { code })}</p></div>
      : created ? <>
        <div className="drp-notice drp-notice-success" role="status"><strong>{t('createdTitle')}</strong><p>{t('createdHint')}</p></div>
        <div className="drp-embed-code"><div className="drp-embed-code-head"><span>{t('link')}</span><Copy label={t('link')} text={url} /></div><pre tabIndex={0} aria-label={t('link')}><code>{url}</code></pre></div>
        <div className="drp-embed-code"><div className="drp-embed-code-head"><span>{t('iframe')}</span><Copy label={t('iframe')} text={iframe} /></div><pre tabIndex={0} aria-label={t('iframe')}><code>{iframe}</code></pre></div>
      </>
      : <>
        <div className="drp-notice drp-notice-warning" role="note"><strong>{t('warningTitle')}</strong>
          <p>{t('warningHint')}</p></div>
        {error !== null && <ErrorNotice error={error} />}
        <div className="drp-publish-form">
          <label className="drp-label" htmlFor={ids.title}>{t('titleLabel')}</label>
          <input id={ids.title} className="drp-input" value={title} maxLength={200} onChange={event => setTitle(event.target.value)} placeholder={t('titlePlaceholder')} />
          <label className="drp-label" htmlFor={ids.expires}>{t('expiresLabel')}</label>
          <DateField id={ids.expires} value={expires} onChange={setExpires} aria-label={t('expiresOn')} />
          <label className="drp-check-label drp-publish-check"><input id={ids.export} type="checkbox" checked={allowExport} onChange={event => setAllowExport(event.target.checked)} /> {t('allowDownload')}</label>
          <label className="drp-check-label drp-publish-check"><input id={ids.understood} type="checkbox" checked={understood} onChange={event => setUnderstood(event.target.checked)} /> {t('understand')}</label>
          <div className="drp-manager-actions"><button type="button" className="drp-button drp-button-primary" disabled={!understood || busy} onClick={() => void create()}>{busy ? t('creating') : t('create')}</button></div>
        </div>
      </>}
    {!settings && error !== null && <ErrorNotice error={error} />}
  </section>;
}

export interface PublicLinkManagerProps { client?: ReportingClient }

/** ADR-029: every public link of the workspace, with Revoke (administrators). */
export function PublicLinkManager({ client: propClient }: PublicLinkManagerProps) {
  const client = useReportingClient(propClient);
  const [links, setLinks] = useState<AdminPublicLink[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [off, setOff] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const refocus = useRef<string | null>(null);
  const t = useT(publicLinksMessages);

  const load = useCallback(async (signal: AbortSignal) => {
    setError(null);
    try {
      const [items, artifacts, settings] = await Promise.all([client.listPublicLinks(signal), client.listArtifacts(signal).catch(() => [] as ArtifactResponse[]),
        client.getEmbedSettings(signal).catch(() => null)]);
      setLinks(items);
      setOff(settings !== null && !settings.publicLinksEnabled);
      setNames(Object.fromEntries(artifacts.map(item => [item.id, item.definition.name])));
    } catch (reason) {
      if (signal.aborted) return;
      setError(reason);
    }
  }, [client]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load, retry]);

  async function revoke(id: string) {
    setBusy(id); setError(null);
    try { const updated = await client.revokePublicLink(id); setLinks(current => current?.map(item => item.id === id ? updated : item) ?? null); setConfirming(null); }
    catch (reason) { setError(reason); }
    finally { setBusy(null); }
  }

  return <section className="drp drp-dataset-manager drp-public-links">
    <div className="drp-section-heading"><div><h1>{t('pageTitle')}</h1><p>{t('pageIntro')}</p></div></div>
    {off && <div className="drp-notice" role="status"><strong>{t('offTitle')}</strong>
      <p>{t.rich('pageOffHint', { code })}</p></div>}
    {error !== null ? <ErrorNotice error={error} retry={() => setRetry(value => value + 1)} />
      : !links ? <Loading label={t('loading')} />
      : links.length === 0 ? <div className="drp-empty"><h3>{t('emptyTitle')}</h3><p>{t.rich('emptyHint', { strong })}</p></div>
      : <div className="drp-ds-list"><div className="drp-ds-table-wrap"><table className="drp-ds-table drp-public-link-table">
          <thead><tr><th scope="col">{t('colTitle')}</th><th scope="col">{t('colReport')}</th><th scope="col">{t('colCreated')}</th><th scope="col">{t('colExpires')}</th><th scope="col">{t('colDownload')}</th><th scope="col">{t('colLocks')}</th><th scope="col">{t('colState')}</th><th scope="col"><span className="drp-visually-hidden">{t('colActions')}</span></th></tr></thead>
          <tbody>{links.map(item => <tr key={item.id}>
            <td><strong>{item.title}</strong></td>
            <td>{names[item.artifactId] ?? item.artifactId}</td>
            <td>{createdDay(item.createdAt)}</td>
            <td>{expiryDay(item.expiresAt)}</td>
            <td>{item.allowExport ? t('allowed') : t('off')}</td>
            <td>{item.lockedFilterCount ? t('filters', { count: item.lockedFilterCount }) : t('none')}</td>
            <td><span className={`drp-badge ${item.state === 'active' ? 'drp-badge-success' : ''}`}>{item.state === 'active' ? t('active') : item.state === 'expired' ? t('expired') : t('revoked')}</span></td>
            <td className="drp-dsm-row-actions">{item.state === 'active' && (confirming === item.id
              ? <span className="drp-inline-confirm"><span>{t('revokeWarning')}</span>
                  <button type="button" className="drp-button drp-button-small drp-button-danger" disabled={busy === item.id} onClick={() => void revoke(item.id)}>{busy === item.id ? t('revoking') : t('revokeNow')}</button>
                  {/* Keyboard users land on the safe choice; Cancel returns them to the Revoke button. */}
                  <button type="button" className="drp-button drp-button-small" autoFocus onClick={() => { refocus.current = item.id; setConfirming(null); }}>{t('cancel')}</button></span>
              : <button type="button" className="drp-button drp-button-small" aria-label={t('revokeNamed', { title: item.title })} onClick={() => setConfirming(item.id)}
                  ref={node => { if (node && refocus.current === item.id) { refocus.current = null; node.focus(); } }}>{t('revoke')}</button>)}</td>
          </tr>)}</tbody>
        </table></div></div>}
  </section>;
}
