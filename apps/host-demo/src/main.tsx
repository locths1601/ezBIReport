import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArtifactLibrary,
  ReportingClient,
  ReportingErrorBoundary,
  ReportingProvider,
  ReportStudio,
  ReportViewer,
} from '@drp/react-sdk';
import '@drp/react-sdk/styles.css';
import './shell.css';

// Dynamic host authentication callback.
// The host application controls token issuance and renewal (e.g. OIDC silent renew, in-memory auth state).
// Tokens are fetched per request and never persisted to localStorage or sessionStorage.
// The demo identity exists only in Vite development, like Studio; a production build of this
// sample never sends it and shows a notice instead.
const demoToken: string | null = import.meta.env.DEV ? 'drp-demo' : null;

function DevelopmentOnlyNotice() {
  return (
    <div className="drp-app">
      <main className="drp-host-content drp">
        <div className="drp-notice drp-notice-error" role="alert">
          <strong>Development sample only</strong>
          <p>
            This host demo signs in with the development demo identity and runs only under
            <code> npm run dev:host</code>. A real host passes its own token callback to
            <code> ReportingClient</code>.
          </p>
        </div>
      </main>
    </div>
  );
}

function App({ token }: { token: string }) {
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
          <span className="drp-demo-pill">DEVELOPMENT HOST DEMO</span>
        </div>
      </header>

      <main className="drp-host-content drp">
        <ReportingProvider client={client}>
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
                  Embedded using <code>@drp/react-sdk</code> with host auth callback · Sample data resets when the API restarts.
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
    {demoToken ? <App token={demoToken} /> : <DevelopmentOnlyNotice />}
  </StrictMode>
);
