import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReportingClient, ReportingError, openPublicSession } from '@drp/client';
import { ReportViewer } from './viewer';
import { ReportingErrorBoundary } from './error-boundary';
import { useT } from './i18n/core';
import { commonMessages } from './i18n/messages/common';
import { embedMessages } from './i18n/messages/embed';

/**
 * What the embed page needs from its URL.
 * - ADR-028 embed link: `/embed/{artifactId}#token=…`; the token is in the fragment and never reaches a server in the URL.
 * - ADR-029 public link: `/p/{secret}`; the page exchanges the secret for a short-lived view token.
 */
export type EmbedLocation = { kind: 'token'; artifactId: string; token: string } | { kind: 'public'; secret: string };

/** What the page shows about the token. Decoded only for display; the server checks the signature and every claim. */
export interface EmbedClaims { expiresAt: number; allowExport: boolean; lockedFields: string[]; lockedParameters: string[]; isPublic: boolean; viewerFields: string[]; artifactId?: string }

const PUBLIC_PATH = /^\/p\/(drpl_[A-Za-z0-9_-]{43})$/;

/** Reads the page URL, or null when it is incomplete or malformed. */
export function readEmbedLocation(pathname: string, hash: string): EmbedLocation | null {
  const publicSecret = PUBLIC_PATH.exec(pathname)?.[1];
  if (publicSecret) return { kind: 'public', secret: publicSecret };
  const fragment = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const token = fragment.get('token') ?? '';
  const fromPath = /^\/embed\/([^/]{1,200})$/.exec(pathname)?.[1];
  let artifactId = '';
  try { artifactId = fromPath ? decodeURIComponent(fromPath) : fragment.get('artifact') ?? ''; } catch { return null; }
  if (!artifactId || artifactId.length > 200 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) || token.length > 8192) return null;
  return { kind: 'token', artifactId, token };
}

/** The embed claims of a DRP embed token, or null when it is not one. No signature check: display only. */
export function decodeEmbedClaims(token: string): EmbedClaims | null {
  try {
    const part = token.split('.')[1] ?? '';
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const claims = JSON.parse(decodeURIComponent(Array.from(json, c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''))) as Record<string, unknown>;
    if (claims.token_use !== 'embed' || typeof claims.exp !== 'number') return null;
    const list = (value: unknown, key: string) => {
      if (typeof value !== 'string') return [];
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.flatMap(item => item && typeof item === 'object' && typeof (item as Record<string, unknown>)[key] === 'string' ? [(item as Record<string, string>)[key]!] : []) : [];
    };
    const viewerFields = typeof claims.vf === 'string' ? (JSON.parse(claims.vf) as unknown) : [];
    return {
      expiresAt: claims.exp * 1000, allowExport: claims.exp_ok === 'true', lockedFields: list(claims.flt, 'field'), lockedParameters: list(claims.prm, 'name'),
      isPublic: claims.src === 'public', viewerFields: Array.isArray(viewerFields) ? viewerFields.filter((item): item is string => typeof item === 'string') : [],
      ...(typeof claims.art === 'string' ? { artifactId: claims.art } : {}),
    };
  } catch { return null; }
}

export interface EmbeddedReportProps {
  /** Defaults to the browser location. Tests pass their own. */
  pathname?: string;
  hash?: string;
  /** API base URL; empty means the same origin as the page (the DRP server). */
  baseUrl?: string;
  /** Called once an embed token has been read from the fragment, so the page can remove it from the address bar. */
  onTokenRead?: () => void;
  now?: () => number;
  /** Fetch used for the API (tests). */
  fetch?: typeof globalThis.fetch;
}

function Unavailable({ text }: { text: string }) {
  const t = useT(embedMessages);
  return <main className="drp drp-embed"><div className="drp-notice drp-notice-error" role="alert">
    <strong>{t('cannotShow')}</strong><p>{text}</p></div></main>;
}

/**
 * The content of the `/embed/{artifactId}` and `/p/{secret}` pages. Tokens are kept in memory only (no storage, no
 * cookies); the report is shown with the locks the token carries.
 */
export function EmbeddedReport(props: EmbeddedReportProps) {
  const [location] = useState(() => readEmbedLocation(props.pathname ?? globalThis.location?.pathname ?? '', props.hash ?? globalThis.location?.hash ?? ''));
  const t = useT(embedMessages);
  if (!location) return <Unavailable text={t('incompleteLink')} />;
  return location.kind === 'public' ? <PublicReport {...props} secret={location.secret} /> : <TokenReport {...props} artifactId={location.artifactId} token={location.token} />;
}

/** Posts a non-sensitive lifecycle or height event to the framing host page when embedded in an iframe. */
function notifyParent(payload: Record<string, unknown>) {
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      window.parent.postMessage(payload, '*');
    }
  } catch { /* cross-origin parent messaging blocked by host sandbox */ }
}

function Viewer({ client, artifactId, claims }: { client: ReportingClient; artifactId: string; claims: EmbedClaims }) {
  const t = useT(embedMessages);
  const common = useT(commonMessages);
  const containerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    notifyParent({ type: 'ezbi:ready', artifactId });
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    let lastHeight = 0;
    const reportHeight = () => {
      const next = Math.ceil(element.scrollHeight);
      if (next > 0 && next !== lastHeight) {
        lastHeight = next;
        notifyParent({ type: 'ezbi:resize', artifactId, height: next });
      }
    };
    reportHeight();
    const observer = new ResizeObserver(reportHeight);
    observer.observe(element);
    return () => observer.disconnect();
  }, [artifactId]);
  return <main ref={containerRef} className="drp drp-embed">
    <ReportingErrorBoundary fallback={(error, retry) => <div className="drp-notice drp-notice-error" role="alert"><strong>{t('cannotShow')}</strong><p>{error.message}</p><button className="drp-button drp-button-small" onClick={retry}>{common('tryAgain')}</button></div>}>
      <ReportViewer client={client} artifactId={artifactId} allowExport={claims.allowExport} lockedFields={claims.lockedFields} lockedParameters={claims.lockedParameters}
        allowParameters={!claims.isPublic} {...(claims.isPublic ? { filterableFields: claims.viewerFields } : {})} />
    </ReportingErrorBoundary>
  </main>;
}

/** ADR-028: an embed link minted by the host's server. Supports silent token refresh via `postMessage({ type: 'ezbi:token', token })` from the parent frame. */
function TokenReport({ artifactId, token: initialToken, baseUrl = '', onTokenRead, now = Date.now, fetch }: EmbeddedReportProps & { artifactId: string; token: string }) {
  const [activeToken, setActiveToken] = useState(initialToken);
  const claims = useMemo(() => decodeEmbedClaims(activeToken), [activeToken]);
  const t = useT(embedMessages);
  // Read when the token runs out, so a language change does not rebuild the client.
  const expiredText = useRef('');
  expiredText.current = t('expiredError');
  const [expired, setExpired] = useState(() => claims !== null && claims.expiresAt <= now());
  useEffect(() => { onTokenRead?.(); }, [onTokenRead]);
  useEffect(() => {
    if (!claims) return;
    if (claims.expiresAt <= now()) { setExpired(true); notifyParent({ type: 'ezbi:expired', artifactId }); return; }
    setExpired(false);
    const timer = setTimeout(() => {
      setExpired(true);
      notifyParent({ type: 'ezbi:expired', artifactId });
    }, Math.min(Math.max(claims.expiresAt - now(), 0), 2_147_000_000));
    return () => clearTimeout(timer);
  }, [claims, artifactId, now]);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.parent || window.parent === window) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const data = event.data as { type?: unknown; token?: unknown } | null;
      if (!data || data.type !== 'ezbi:token' || typeof data.token !== 'string') return;
      const nextToken = data.token.trim();
      if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(nextToken) || nextToken.length > 8192) return;
      const nextClaims = decodeEmbedClaims(nextToken);
      if (!nextClaims || nextClaims.isPublic || nextClaims.expiresAt <= now()) return;
      if (nextClaims.artifactId && nextClaims.artifactId !== artifactId) return;
      setActiveToken(nextToken);
      setExpired(false);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [artifactId, now]);
  const client = useMemo(() => new ReportingClient({
    baseUrl, ...(fetch ? { fetch } : {}),
    getAccessToken: () => {
      if (claims && claims.expiresAt <= now()) { setExpired(true); notifyParent({ type: 'ezbi:expired', artifactId }); return Promise.reject(new ReportingError(401, 'embed_expired', expiredText.current)); }
      return activeToken;
    },
  }), [activeToken, claims, baseUrl, now, fetch, artifactId]);
  if (!claims) return <Unavailable text={t('incompleteLink')} />;
  if (expired) return <main className="drp drp-embed"><div className="drp-notice" role="status"><strong>{t('expiredTitle')}</strong><p>{t('expiredHint')}</p></div></main>;
  return <Viewer client={client} artifactId={artifactId} claims={claims} />;
}

/**
 * ADR-029: a public link. Opens a 15-minute view session, renews it a minute before it ends, and reloads the report when
 * it was published again. The secret stays in the page address (it is the link); it is sent only in a request body.
 */
function PublicReport({ secret, baseUrl = '', now = Date.now, fetch }: EmbeddedReportProps & { secret: string }) {
  const [state, setState] = useState<{ kind: 'opening' } | { kind: 'ready'; artifactId: string; claims: EmbedClaims } | { kind: 'gone' } | { kind: 'failed' }>({ kind: 'opening' });
  const [viewKey, setViewKey] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const token = useRef('');
  const renewing = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const t = useT(embedMessages);
  const common = useT(commonMessages);
  const invalidText = useRef('');
  invalidText.current = t('invalidSession');

  const open = useCallback((signal?: AbortSignal): Promise<void> => {
    renewing.current ??= openPublicSession(baseUrl, secret, signal, fetch).then(session => {
      const claims = decodeEmbedClaims(session.embedToken);
      if (!claims) throw new ReportingError(502, 'invalid_session', invalidText.current);
      token.current = session.embedToken;
      if (typeof document !== 'undefined') document.title = session.title;
      setState({ kind: 'ready', artifactId: session.artifactId, claims });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void open().catch(() => undefined), Math.max(claims.expiresAt - now() - 60_000, 5_000));
    }).catch((reason: unknown) => {
      setState(reason instanceof ReportingError && reason.status === 404 ? { kind: 'gone' } : { kind: 'failed' });
      throw reason;
    }).finally(() => { renewing.current = null; });
    return renewing.current;
  }, [baseUrl, secret, fetch, now]);

  useEffect(() => {
    const controller = new AbortController();
    open(controller.signal).catch(() => undefined);
    return () => { controller.abort(); clearTimeout(timer.current); };
  }, [open, attempt]);

  const client = useMemo(() => new ReportingClient({
    baseUrl,
    getAccessToken: () => token.current,
    // A new publication (409 embed_version_changed): open a fresh session for the new version and show it.
    fetch: async (input, init) => {
      const response = await (fetch ?? globalThis.fetch)(input, init);
      if (response.status === 409) {
        try {
          const body = await response.clone().json() as { code?: unknown };
          if (body.code === 'embed_version_changed') void open().then(() => setViewKey(key => key + 1)).catch(() => undefined);
        } catch { /* not ours */ }
      }
      return response;
    },
  }), [baseUrl, fetch, open]);

  if (state.kind === 'opening') return <main className="drp drp-embed"><div className="drp-loading" role="status"><span className="drp-spinner" />{t('opening')}</div></main>;
  if (state.kind === 'gone') return <main className="drp drp-embed"><div className="drp-notice" role="status"><strong>{t('goneTitle')}</strong>
    <p>{t('goneHint')}</p></div></main>;
  if (state.kind === 'failed') return <main className="drp drp-embed"><div className="drp-notice drp-notice-error" role="alert"><strong>{t('failedTitle')}</strong>
    <p>{t('failedHint')}</p><button className="drp-button drp-button-small" onClick={() => { setState({ kind: 'opening' }); setAttempt(value => value + 1); }}>{common('tryAgain')}</button></div></main>;
  return <Viewer key={viewKey} client={client} artifactId={state.artifactId} claims={state.claims} />;
}
