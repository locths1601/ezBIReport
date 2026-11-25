import { StrictMode, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { DrpAuthClient, DrpSession, ReportingClient, ReportingError } from '@drp/client';
import type { AuthSession, AuthWorkspace } from '@drp/contracts';
import { ApiClientManager, DataSourceManager, DatasetManager, GuidedTour, HelpMenu, OnboardingWelcome, ReportStudio, UserAccessManager, loadProgress, saveProgress, type OnboardingProgress } from '@drp/react-sdk';
import { toursFor } from './tours';
import '@drp/react-sdk/styles.css';
import './shell.css';

// Demo identity is available only in Vite development. Otherwise DRP sign-in (ADR-026) or a host-issued JWT.
const demo = import.meta.env.DEV && import.meta.env.VITE_DRP_AUTH_MODE !== 'jwt';
const apiBase = import.meta.env.VITE_DRP_API_BASE_URL ?? '';

type Page = 'studio' | 'sources' | 'datasets' | 'users' | 'clients';
const pageTitles: Record<Page, string> = { studio: 'Reporting Studio', sources: 'Data sources', datasets: 'Dataset management', users: 'Users and access', clients: 'API clients' };

const SIDEBAR_KEY = 'drp.sidebar.collapsed';
/** The menu starts collapsed on smaller screens unless the person chose otherwise before. */
function initialCollapsed(): boolean {
  try { const stored = globalThis.localStorage?.getItem(SIDEBAR_KEY); if (stored === '1' || stored === '0') return stored === '1'; } catch { /* storage unavailable */ }
  return (globalThis.innerWidth || 1440) <= 1366;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(-2).map(part => part[0]!.toUpperCase()).join('') || 'U';
}

/** ADR-026: DRP's own sign-in. The refresh cookie never reaches script; access tokens stay in memory. */
function SignIn({ auth, notice, onSession, onUseToken }: { auth: DrpAuthClient; notice?: string; onSession: (session: AuthSession) => void; onUseToken: () => void }) {
  const [loginName, setLoginName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { const session = await auth.login({ loginName: loginName.trim(), password }); setPassword(''); onSession(session); }
    catch (reason) { setError(message(reason)); setPassword(''); }
    finally { setBusy(false); }
  }
  return <main className="drp drp-sign-in"><span className="drp-eyebrow">REPORTING STUDIO</span><h1>Sign in</h1><p>Use the DRP account your administrator created for you.</p>
    {notice && <div className="drp-notice" role="status">{notice}</div>}
    <form onSubmit={event => void submit(event)}>
      <label className="drp-label" htmlFor="drp-login-name">Login name</label>
      <input id="drp-login-name" className="drp-input" value={loginName} autoComplete="username" autoFocus required maxLength={100} onChange={event => setLoginName(event.target.value)} />
      <label className="drp-label" htmlFor="drp-password">Password</label>
      <input id="drp-password" className="drp-input" type="password" value={password} autoComplete="current-password" required maxLength={128} onChange={event => setPassword(event.target.value)} />
      {error && <div className="drp-notice drp-notice-error" role="alert">{error}</div>}
      <button className="drp-button drp-button-primary" type="submit" disabled={busy || !loginName.trim() || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
    <p className="drp-manager-help">Forgot your password? Ask your DRP administrator to reset it. <button type="button" className="drp-link-button" onClick={onUseToken}>Use an access token instead</button></p></main>;
}

function ChangePassword({ auth, session, onChanged, onSignOut }: { auth: DrpAuthClient; session: AuthSession; onChanged: () => void; onSignOut: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mismatch = !!confirm && next !== confirm;
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await auth.changePassword({ currentPassword: current, newPassword: next }); setCurrent(''); setNext(''); setConfirm(''); onChanged(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  return <main className="drp drp-sign-in"><span className="drp-eyebrow">WELCOME, {session.user.displayName.toUpperCase()}</span><h1>Choose your own password</h1><p>You signed in with a temporary password. Choose a new one before you continue.</p>
    <form onSubmit={event => void submit(event)}>
      <input type="text" hidden readOnly autoComplete="username" value={session.user.loginName} />
      <label className="drp-label" htmlFor="drp-current-password">Temporary or current password</label>
      <input id="drp-current-password" className="drp-input" type="password" value={current} autoComplete="current-password" required onChange={event => setCurrent(event.target.value)} />
      <label className="drp-label" htmlFor="drp-new-password">New password</label>
      <input id="drp-new-password" className="drp-input" type="password" value={next} autoComplete="new-password" required minLength={12} maxLength={128} onChange={event => setNext(event.target.value)} />
      <p className="drp-manager-help">At least 12 characters. Avoid your name, your login name and common passwords. A short sentence is easy to remember.</p>
      <label className="drp-label" htmlFor="drp-confirm-password">Repeat the new password</label>
      <input id="drp-confirm-password" className="drp-input" type="password" value={confirm} autoComplete="new-password" required onChange={event => setConfirm(event.target.value)} aria-invalid={mismatch} />
      {mismatch && <p className="drp-field-error">The passwords do not match.</p>}
      {error && <div className="drp-notice drp-notice-error" role="alert">{error}</div>}
      <div className="drp-sign-in-actions"><button className="drp-button drp-button-primary" type="submit" disabled={busy || !current || next.length < 12 || next !== confirm}>{busy ? 'Saving…' : 'Save password'}</button><button type="button" className="drp-button" onClick={onSignOut}>Sign out</button></div>
    </form></main>;
}

function WorkspacePicker({ session, error, onPick, onSignOut }: { session: AuthSession; error: string; onPick: (workspace: AuthWorkspace) => void; onSignOut: () => void }) {
  return <main className="drp drp-sign-in"><span className="drp-eyebrow">SIGNED IN AS {session.user.displayName.toUpperCase()}</span><h1>Choose a workspace</h1>
    {session.workspaces.length ? <><p>You have access to more than one workspace. You can switch later from the top bar.</p>
      <div className="drp-workspace-list">{session.workspaces.map(workspace => <button key={`${workspace.tenantId}/${workspace.appId}`} className="drp-workspace-item" onClick={() => onPick(workspace)}>
        <strong>{workspace.tenantName}</strong><span>{workspace.appName}{workspace.isAdmin ? ' · Administrator' : ''}</span></button>)}</div></>
      : <p>Your account is not a member of any workspace yet. Ask your DRP administrator to add you.</p>}
    {error && <div className="drp-notice drp-notice-error" role="alert">{error}</div>}
    <button className="drp-button" onClick={onSignOut}>Sign out</button></main>;
}

function TokenEntry({ onToken, onBack }: { onToken: (token: string) => void; onBack: () => void }) {
  const [entry, setEntry] = useState('');
  return <main className="drp drp-sign-in"><span className="drp-eyebrow">REPORTING STUDIO</span><h1>Connect with an access token</h1><p>Use an access token issued by your organization’s identity provider for the reporting API.</p>
    <form onSubmit={event => { event.preventDefault(); if (entry.trim()) { onToken(entry.trim()); setEntry(''); } }}><label className="drp-label" htmlFor="drp-session-token">Reporting access token</label><input id="drp-session-token" type="password" className="drp-input" value={entry} autoComplete="off" spellCheck={false} required onChange={event => setEntry(event.target.value)} /><p className="drp-manager-help">Kept in memory for this tab only. Reloading or ending the session removes it. The server validates your identity and permissions.</p>
      <div className="drp-sign-in-actions"><button className="drp-button drp-button-primary" type="submit" disabled={!entry.trim()}>Connect session</button><button type="button" className="drp-button" onClick={onBack}>Back to sign in</button></div></form></main>;
}

type Auth =
  | { kind: 'demo' }
  | { kind: 'checking' }
  | { kind: 'signed-out'; notice?: string }
  | { kind: 'manual' }
  | { kind: 'token'; token: string }
  | { kind: 'change-password'; session: AuthSession }
  | { kind: 'pick'; session: AuthSession; error: string }
  | { kind: 'ready'; session: AuthSession; drp: DrpSession };

function App() {
  const auth = useMemo(() => new DrpAuthClient({ baseUrl: apiBase }), []);
  const [state, setState] = useState<Auth>(demo ? { kind: 'demo' } : { kind: 'checking' });
  const [page, setPage] = useState<Page>('studio');
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [progress, setProgress] = useState<OnboardingProgress | null>(null);
  const [tourId, setTourId] = useState<string | null>(null);
  const [welcome, setWelcome] = useState(false);
  // A view chosen on the Data sources page preselects it in the Data Engineer workspace.
  const [startView, setStartView] = useState<{ id: string; key: number } | null>(null);

  const signedOut = useCallback((notice?: string) => { setPage('studio'); setState({ kind: 'signed-out', notice }); }, []);
  const open = useCallback(async (session: AuthSession, workspace: AuthWorkspace) => {
    try { const token = await auth.token(workspace); setPage('studio'); setState({ kind: 'ready', session, drp: new DrpSession(auth, token) }); }
    catch (reason) {
      if (reason instanceof ReportingError && reason.status === 401) signedOut(message(reason));
      else setState({ kind: 'pick', session, error: message(reason) });
    }
  }, [auth, signedOut]);
  const route = useCallback((session: AuthSession) => {
    if (session.mustChangePassword) setState({ kind: 'change-password', session });
    else if (session.workspaces.length === 1) void open(session, session.workspaces[0]!);
    else setState({ kind: 'pick', session, error: '' });
  }, [open]);

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    auth.session(controller.signal).then(route, () => { if (!controller.signal.aborted) signedOut(); });
    return () => controller.abort();
  }, [auth, route, signedOut]);

  async function signOut() { try { await auth.logout(); } catch { /* the cookie is cleared either way */ } signedOut('You signed out.'); }
  async function refreshSession() { try { route(await auth.session()); } catch (reason) { signedOut(message(reason)); } }

  const client = useMemo(() => {
    const getAccessToken = state.kind === 'demo' ? () => 'drp-demo'
      : state.kind === 'token' ? () => state.token
      : state.kind === 'ready' ? () => state.drp.getAccessToken().catch((reason: unknown) => {
        if (reason instanceof ReportingError && reason.status === 401) signedOut('Your session has ended. Sign in again.');
        throw reason;
      })
      : () => Promise.reject(new ReportingError(401, 'session_expired', 'Sign in again.'));
    return new ReportingClient({ baseUrl: apiBase, getAccessToken });
  }, [state, signedOut]);

  const userKey = state.kind === 'ready' ? state.session.user.id : state.kind === 'demo' ? 'demo' : state.kind === 'token' ? 'token' : null;
  useEffect(() => {
    if (!userKey) { setProgress(null); setWelcome(false); setTourId(null); return; }
    const loaded = loadProgress(userKey);
    setProgress(loaded);
    setWelcome(!loaded.welcomed);
  }, [userKey]);
  const remember = useCallback((next: OnboardingProgress) => { setProgress(next); if (userKey) saveProgress(userKey, next); }, [userKey]);
  const toggleSidebar = useCallback(() => setCollapsed(current => {
    const next = !current;
    try { globalThis.localStorage?.setItem(SIDEBAR_KEY, next ? '1' : '0'); } catch { /* not remembered */ }
    return next;
  }), []);

  if (state.kind === 'checking') return <main className="drp drp-sign-in"><p role="status">Checking your session…</p></main>;
  if (state.kind === 'signed-out') return <SignIn auth={auth} notice={state.notice} onSession={route} onUseToken={() => setState({ kind: 'manual' })} />;
  if (state.kind === 'manual') return <TokenEntry onToken={token => setState({ kind: 'token', token })} onBack={() => signedOut()} />;
  if (state.kind === 'change-password') return <ChangePassword auth={auth} session={state.session} onChanged={() => void refreshSession()} onSignOut={() => void signOut()} />;
  if (state.kind === 'pick') return <WorkspacePicker session={state.session} error={state.error} onPick={workspace => void open(state.session, workspace)} onSignOut={() => void signOut()} />;

  const ready = state.kind === 'ready' ? state : null;
  const workspace = ready?.drp.current.workspace;
  const isAdmin = !!workspace?.isAdmin;
  const shown: Page = (page === 'users' || page === 'clients') && !isAdmin ? 'studio' : page;
  const nav = (target: Page, icon: string, label: string, onClick?: () => void) => <button className={`drp-nav-item ${shown === target ? 'active' : ''}`} onClick={onClick ?? (() => setPage(target))} aria-current={shown === target ? 'page' : undefined} title={collapsed ? label : undefined} aria-label={collapsed ? label : undefined}><span aria-hidden="true">{icon}</span><span className="drp-nav-text">{label}</span></button>;
  const name = ready?.session.user.displayName ?? (demo ? 'Demo user' : 'Token session');
  const key = (item: AuthWorkspace) => `${item.tenantId}/${item.appId}`;
  const tours = toursFor(isAdmin);
  const activeTour = tours.find(item => item.id === tourId) ?? null;
  const startTour = (id: string) => { setWelcome(false); if (progress && !progress.welcomed) remember({ ...progress, welcomed: true }); setTourId(id); };
  const pages: readonly Page[] = isAdmin ? ['studio', 'sources', 'datasets', 'users', 'clients'] : ['studio', 'sources', 'datasets'];

  return <div className={`drp-app${collapsed ? ' drp-app-collapsed' : ''}`}><aside className="drp-app-sidebar" aria-label="Sidebar">
    <div className="drp-brand"><span className="drp-brand-symbol" aria-hidden="true">◈</span><span className="drp-nav-text">clarity</span><span className="drp-brand-tag drp-nav-text">DRP</span></div>
    <nav aria-label="Main navigation">
      <div className="drp-nav-label">BUILD</div>
      {nav('studio', '▤', 'Reporting Studio')}
      <div className="drp-nav-label">DATA</div>
      {nav('sources', '⛁', 'Data sources')}{nav('datasets', '▦', 'Data Engineer', () => { setStartView(null); setPage('datasets'); })}
      {isAdmin && <><div className="drp-nav-label">ADMIN</div>{nav('users', '◎', 'Users and access')}{nav('clients', '⇄', 'API clients')}</>}
      {import.meta.env.DEV && <a className="drp-nav-item drp-nav-dev" href="http://localhost:5174" title={collapsed ? 'Open host demo' : undefined}><span aria-hidden="true">↗</span><span className="drp-nav-text">Host demo</span></a>}
    </nav>
    <div className="drp-sidebar-bottom">
      <span className="drp-nav-text drp-sidebar-workspace">{demo ? 'Development sample data' : workspace ? `${workspace.tenantName} · ${workspace.appName}` : 'Token session'}</span>
      <button type="button" className="drp-sidebar-toggle" onClick={toggleSidebar} aria-label={collapsed ? 'Expand the menu' : 'Collapse the menu'} aria-expanded={!collapsed} title={collapsed ? 'Expand the menu' : 'Collapse the menu'}>{collapsed ? '»' : '«'}</button>
    </div></aside>
    <div className="drp-app-body"><header className="drp-app-topbar"><div className="drp-breadcrumb"><span>{workspace?.tenantName ?? 'Workspace'}</span><span aria-hidden="true">/</span><strong>{pageTitles[shown]}</strong></div>
      <div className="drp-account">{demo && <span className="drp-demo-pill">DEVELOPMENT DEMO</span>}{state.kind === 'token' && <span className="drp-demo-pill">HOST TOKEN SESSION</span>}
        {progress && <HelpMenu tours={tours} done={progress.done} onStart={startTour} onWelcome={() => setWelcome(true)} />}
        {ready && workspace && ready.session.workspaces.length > 1 && <label className="drp-workspace-switch"><span className="drp-visually-hidden">Workspace</span><select className="drp-input drp-input-small" value={key(workspace)} onChange={event => { const next = ready.session.workspaces.find(item => key(item) === event.target.value); if (next) void open(ready.session, next); }}>
          {ready.session.workspaces.map(item => <option key={key(item)} value={key(item)}>{item.tenantName} · {item.appName}</option>)}</select></label>}
        <span className="drp-account-name">{name}</span>
        {ready && <button className="drp-button drp-button-small" onClick={() => void signOut()}>Sign out</button>}
        {state.kind === 'token' && <button className="drp-button drp-button-small" onClick={() => signedOut()}>End session</button>}
        <span className="drp-avatar" aria-label={name}>{initials(name)}</span></div></header>
      <main className="drp-app-content" key={workspace ? key(workspace) : 'session'}>{shown === 'studio' ? <ReportStudio client={client} /> : shown === 'sources' ? <DataSourceManager client={client} onCreateDataset={id => { setStartView(current => ({ id, key: (current?.key ?? 0) + 1 })); setPage('datasets'); }} /> : shown === 'users' ? <UserAccessManager client={client} currentUserId={ready?.session.user.id} /> : shown === 'clients' ? <ApiClientManager client={client} docsUrl={`${apiBase}/docs/`} /> : <DatasetManager key={startView?.key ?? 0} client={client} initialApprovedViewId={startView?.id} />}</main></div>
    {welcome && progress && !activeTour && <OnboardingWelcome name={name.split(' ').at(-1) ?? name} tours={tours} suggested="basics" onStart={startTour} onSkip={() => { setWelcome(false); remember({ ...progress, welcomed: true }); }} />}
    {activeTour && progress && <GuidedTour key={activeTour.id} tour={activeTour} onNavigate={target => { if ((pages as readonly string[]).includes(target)) setPage(target as Page); }}
      onClose={finished => { setTourId(null); if (finished && !progress.done.includes(activeTour.id)) remember({ ...progress, welcomed: true, done: [...progress.done, activeTour.id] }); }} />}
  </div>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
