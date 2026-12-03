import { StrictMode, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArtifactLibrary,
  LanguageSwitcher,
  ReportingClient,
  ReportingErrorBoundary,
  ReportingProvider,
  ReportStudio,
  ReportViewer,
  type DrpLocale,
} from '@drp/react-sdk';
import '@drp/react-sdk/styles.css';
import './shell.css';

// Dynamic host authentication callback.
// A real host issues and renews the token itself (e.g. OIDC silent renew) and passes a callback to
// ReportingClient. This sample asks for an access token instead and keeps it in memory only: it is
// never written to localStorage, sessionStorage, cookies or the URL.
function TokenEntry({ onToken }: { onToken: (token: string) => void }) {
  const [entry, setEntry] = useState('');
  function submit(event: FormEvent) { event.preventDefault(); const token = entry.trim(); if (token) { setEntry(''); onToken(token); } }
  return (
    <div className="drp-app">
      <header className="drp-host-header">
        <div className="drp-host-brand">
          ◈ Northstar <small>Operations workspace</small>
        </div>
        <div className="drp-host-auth-status">
          <span className="drp-demo-pill">HOST SAMPLE</span>
        </div>
      </header>
      <main className="drp-host-content drp">
        <form className="drp-host-connect-card" onSubmit={submit}>
          <span className="drp-eyebrow">EMBEDDED SDK</span>
          <h1>Connect the host sample</h1>
          <p>Paste an ezBIReport access token. It stays in this tab’s memory and is gone on reload.</p>
          <label className="drp-label" htmlFor="drp-host-token">Access token</label>
          <textarea id="drp-host-token" className="drp-input" rows={4} placeholder="eyJhbGciOiJSUzI1NiIs..." value={entry} autoComplete="off" spellCheck={false} onChange={event => setEntry(event.target.value)} />
          <div className="drp-host-connect-actions">
            <button className="drp-button drp-button-primary" type="submit" disabled={!entry.trim()}>Connect workspace</button>
          </div>
        </form>
      </main>
    </div>
  );
}

function Root() {
  const [token, setToken] = useState<string | null>(null);
  return token ? <App token={token} onDisconnect={() => setToken(null)} /> : <TokenEntry onToken={setToken} />;
}

function App({ token, onDisconnect }: { token: string; onDisconnect: () => void }) {
  // ADR-033: a host passes the language to the SDK; this sample keeps it for the tab only.
  const [locale, setLocale] = useState<DrpLocale>('en');
  const [mode, setMode] = useState<'library' | 'designer'>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'designer' ? 'designer' : 'library';
  });
  const [artifactId, setArtifactId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('artifact') || null;
  });
  const [refreshKey, setRefreshKey] = useState(0);
  const activeToken = useRef(token);

  // Initialize the typed client with host auth callback
  const client = useMemo(() => new ReportingClient({
    baseUrl: '',
    getAccessToken: () => Promise.resolve(activeToken.current),
  }), []);

  // Sync URL search params with browser history
  const updateRoute = (nextMode: 'library' | 'designer', nextArtifact: string | null) => {
    setMode(nextMode);
    setArtifactId(nextArtifact);
    setRefreshKey(k => k + 1);

    const params = new URLSearchParams();
    if (nextArtifact) {
      params.set('artifact', nextArtifact);
    } else if (nextMode === 'designer') {
      params.set('mode', 'designer');
    }
    const query = params.toString() ? `?${params.toString()}` : window.location.pathname;
    window.history.pushState(null, '', query);
  };

  useEffect(() => {
    const handlePopState = () => {
      const p = new URLSearchParams(window.location.search);
      setArtifactId(p.get('artifact') || null);
      setMode(p.get('mode') === 'designer' ? 'designer' : 'library');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  return (
    <div className="drp-app">
      <header className="drp-host-header">
        <div className="drp-host-brand">
          ◈ Northstar <small>Operations workspace</small>
        </div>
        <nav className="drp-host-nav" aria-label="Host navigation">
          <button
            aria-pressed={mode === 'library' && !artifactId}
            onClick={() => updateRoute('library', null)}
          >
            Reports
          </button>
          <button
            aria-pressed={mode === 'designer' && !artifactId}
            onClick={() => updateRoute('designer', null)}
          >
            Create a report
          </button>
        </nav>
        <div className="drp-host-auth-status">
          <span className="drp-demo-pill">HOST SAMPLE</span>
          <LanguageSwitcher locale={locale} onChange={setLocale} />
          <button className="drp-button drp-button-small" onClick={onDisconnect}>Disconnect</button>
        </div>
      </header>

      <main className="drp-host-content drp">
        <ReportingProvider client={client} locale={locale}>
          <ReportingErrorBoundary
            fallback={(error, retry) => (
              <div className="drp-notice drp-notice-error" role="alert">
                <strong>Host integration notice</strong>
                <p>{error.message}</p>
                <button className="drp-button drp-button-small" onClick={retry}>
                  Retry loading
                </button>
              </div>
            )}
          >
            {artifactId ? (
              <ReportViewer
                artifactId={artifactId}
                onBack={() => updateRoute('library', null)}
              />
            ) : mode === 'designer' ? (
              <ReportStudio
                onSaved={(id) => updateRoute('library', id)}
              />
            ) : (
              <>
                <div className="drp-host-intro">
                  <span className="drp-eyebrow">REPORTS & INSIGHTS</span>
                  <h1>Your business, in focus.</h1>
                  <p>Reports and dashboards published in Studio are available here with identical access rules.</p>
                </div>
                <ArtifactLibrary
                  onOpen={(id) => updateRoute('library', id)}
                  refreshKey={refreshKey}
                />
                <div style={{ marginTop: 30, fontSize: 11, color: '#829387' }}>
                  Embedded using <code>@drp/react-sdk</code> with a host auth callback.
                </div>
              </>
            )}
          </ReportingErrorBoundary>
        </ReportingProvider>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
