import { useEffect, useId, useState, type ReactNode } from 'react';
import type { EmbedSettings } from '@drp/contracts';
import type { ReportingClient } from '@drp/client';
import { ErrorNotice, Loading } from './shared';
import { useT } from './i18n/core';
import { embedPanelMessages } from './i18n/messages/embedPanel';

const strong = (chunk: ReactNode) => <strong>{chunk}</strong>;
const code = (chunk: ReactNode) => <code>{chunk}</code>;

export interface EmbedPanelProps {
  client: ReportingClient;
  artifactId: string;
  /** The DRP server's public URL, used in the examples. Defaults to this page's origin. */
  serverUrl?: string;
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const t = useT(embedPanelMessages);
  async function copy() {
    try { await globalThis.navigator?.clipboard?.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { setCopied(false); }
  }
  return <div className="drp-embed-code">
    <div className="drp-embed-code-head"><span>{label}</span>
      <button type="button" className="drp-button drp-button-small" onClick={() => void copy()} aria-label={t('copyNamed', { label: label.toLowerCase() })}>{copied ? t('copied') : t('copy')}</button>
    </div>
    <pre tabIndex={0} aria-label={label}><code>{text}</code></pre>
  </div>;
}

/**
 * ADR-028: Studio's Embed action for a published report or dashboard. Explains how an integrator shows it in an
 * iframe. It creates nothing and contains no secret: the integrator's back end mints each embed token.
 */
export function EmbedPanel({ client, artifactId, serverUrl }: EmbedPanelProps) {
  const [settings, setSettings] = useState<EmbedSettings | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  const headingId = useId();
  const t = useT(embedPanelMessages);

  useEffect(() => {
    const controller = new AbortController();
    setSettings(null); setError(null);
    client.getEmbedSettings(controller.signal).then(setSettings, reason => { if (!controller.signal.aborted) setError(reason); });
    return () => controller.abort();
  }, [client, retry]);

  const base = (serverUrl ?? globalThis.location?.origin ?? 'https://drp.example.com').replace(/\/$/, '');
  const id = encodeURIComponent(artifactId);
  const backEnd = `# 1. Your server gets a 15-minute API client token (client ID and secret stay on your server)
curl -s -X POST ${base}/v1/auth/token -u "$DRP_CLIENT_ID:$DRP_CLIENT_SECRET" \\
  -d grant_type=client_credentials -d "scope=embed:issue artifacts:read artifacts:execute datasets:read export"

# 2. For each signed-in viewer, your server mints an embed token for this report
curl -s -X POST ${base}/v1/embed/tokens -H "Authorization: Bearer $CLIENT_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"artifactId":"${artifactId}","lifetimeMinutes":120,"allowExport":true,
       "lockedFilters":[{"field":"department","op":"eq","value":"<viewer's department>"}]}'`;
  const iframe = `<iframe src="${base}/embed/${id}#token=EMBED_TOKEN_FROM_YOUR_SERVER"
        title="Report" width="100%" height="720" style="border:0"
        referrerpolicy="no-referrer"></iframe>`;

  return <section className="drp-embed-panel" aria-labelledby={headingId}>
    <h2 id={headingId}>{t('heading')}</h2>
    {error !== null ? <ErrorNotice error={error} retry={() => setRetry(value => value + 1)} />
      : !settings ? <Loading label={t('checking')} />
      : !settings.enabled ? <div className="drp-notice" role="status"><strong>{t('offTitle')}</strong>
          <p>{t.rich('offHint', { code })}</p></div>
      : <>
        <p>{t('intro')}</p>
        <p>{t.rich('allowedSites', { strong }, { origins: settings.allowedOrigins.join(', ') })}</p>
        <ol className="drp-embed-steps">
          <li>{t.rich('step1', { strong })}</li>
          <li>{t('step2')}</li>
          <li>{t.rich('step3', { code })}</li>
        </ol>
        <CopyBlock label={t('serverCalls')} text={backEnd} />
        <CopyBlock label={t('iframe')} text={iframe} />
        <div className="drp-notice drp-notice-warning" role="note">
          <strong>{t('privateTitle')}</strong>
          <p>{t.rich('privateHint', { code }, { hours: settings.defaultLifetimeMinutes / 60, maxHours: settings.maxLifetimeMinutes / 60 })}</p>
        </div>
      </>}
  </section>;
}
