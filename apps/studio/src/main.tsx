import { StrictMode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { DrpAuthClient, DrpPlatformSession, DrpSession, ReportingClient, ReportingError } from '@drp/client';
import type { AuthSession, AuthWorkspace } from '@drp/contracts';
import { ApiClientManager, LanguageSwitcher, LocaleProvider, describeError, useErrorMessage, useT, type DrpLocale, PlatformManager, PublicLinkManager, DataSourceManager, DatasetManager, GuidedTour, HelpMenu, OnboardingWelcome, ReportLibrary, ReportStudio, UserAccessManager, loadProgress, saveProgress, type OnboardingProgress, type StudioRequest } from '@drp/react-sdk';
import { toursFor } from './tours';
import { loadLocale, saveLocale } from './locale';
import { shellMessages } from './messages';
import { PasswordInput } from './password-input';
import './fonts.css';
import '@drp/react-sdk/styles.css';
import './shell.css';

// DRP sign-in (ADR-026), or a host-issued JWT pasted on the sign-in page.
const apiBase = import.meta.env.VITE_DRP_API_BASE_URL ?? '';

type Page = 'library' | 'studio' | 'sources' | 'datasets' | 'users' | 'clients' | 'links';
const pageKeys = { library: 'page.library', studio: 'page.studio', sources: 'page.sources', datasets: 'page.datasets', users: 'page.users', clients: 'page.clients', links: 'page.links' } as const satisfies Record<Page, string>;

/** ADR-033 D3: the language chosen in this browser, shared by every Studio page. */
const LocaleChoice = createContext<{ locale: DrpLocale; setLocale: (locale: DrpLocale) => void }>({ locale: 'en', setLocale: () => {} });
function ShellLanguage({ variant }: { variant: 'buttons' | 'select' }) {
  const { locale, setLocale } = useContext(LocaleChoice);
  return <LanguageSwitcher locale={locale} onChange={setLocale} variant={variant} className={variant === 'buttons' ? 'drp-sign-in-language' : ''} />;
}

const SIDEBAR_KEY = 'drp.sidebar.collapsed';
/** The menu starts collapsed on smaller screens unless the person chose otherwise before. */
function initialCollapsed(): boolean {
  try { const stored = globalThis.localStorage?.getItem(SIDEBAR_KEY); if (stored === '1' || stored === '0') return stored === '1'; } catch { /* storage unavailable */ }
  return (globalThis.innerWidth || 1440) <= 1366;
}


function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(-2).map(part => part[0]!.toUpperCase()).join('') || 'U';
}

type NavIconKind = 'library' | 'studio' | 'sources' | 'datasets' | 'users' | 'clients' | 'links' | 'external' | 'menu' | 'close';

function NavIcon({ kind }: { kind: NavIconKind }) {
  const props = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.55, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (kind) {
    case 'library':
      return <svg {...props}><rect x="2" y="2" width="5.2" height="5.2" rx="1.2" /><rect x="8.8" y="2" width="5.2" height="5.2" rx="1.2" /><rect x="2" y="8.8" width="5.2" height="5.2" rx="1.2" /><rect x="8.8" y="8.8" width="5.2" height="5.2" rx="1.2" /></svg>;
    case 'studio':
      return <svg {...props}><rect x="2" y="2.2" width="12" height="11.6" rx="1.8" /><path d="M5.2 10.8V7.8M8 10.8V5.2M10.8 10.8V6.6" /></svg>;
    case 'sources':
      return <svg {...props}><ellipse cx="8" cy="3.8" rx="5.2" ry="2" /><path d="M2.8 3.8v4.2c0 1.1 2.3 2 5.2 2s5.2-.9 5.2-2V3.8" /><path d="M2.8 8v4.2c0 1.1 2.3 2 5.2 2s5.2-.9 5.2-2V8" /></svg>;
    case 'datasets':
      return <svg {...props}><rect x="2" y="2.5" width="12" height="11" rx="1.6" /><path d="M2 6h12M2 9.8h12M6.2 6v7.5" /></svg>;
    case 'users':
      return <svg {...props}><circle cx="6.2" cy="5.4" r="2.3" /><path d="M2.2 13c.5-2.1 2-3.2 4-3.2s3.5 1.1 4 3.2" /><path d="M10.8 4a2.1 2.1 0 0 1 0 3.8M13.8 13c-.3-1.5-1.2-2.5-2.5-2.9" /></svg>;
    case 'clients':
      return <svg {...props}><path d="M5.2 5.2L2.4 8l2.8 2.8M10.8 5.2L13.6 8l-2.8 2.8M9.2 3.2l-2.4 9.6" /></svg>;
    case 'links':
      return <svg {...props}><path d="M6.6 9.4a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2L7.5 4.3" /><path d="M9.4 6.6a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l1.1-1.1" /></svg>;
    case 'external':
      return <svg {...props}><path d="M6.5 3.5h6v6M12.2 3.8L6.2 9.8" /><path d="M11.5 9.5v2.2a1.3 1.3 0 0 1-1.3 1.3H4.3A1.3 1.3 0 0 1 3 11.7V5.8a1.3 1.3 0 0 1 1.3-1.3h2.2" /></svg>;
    case 'menu':
      return <svg {...props}><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" /></svg>;
    case 'close':
      return <svg {...props}><path d="M4 4l8 8M12 4l-8 8" /></svg>;
  }
}

function AuthHeader() {
  return <div className="drp-auth-header">
    <div className="drp-auth-brand"><span className="drp-auth-brand-mark" aria-hidden="true">◈</span><span>ezBIReport</span></div>
    <ShellLanguage variant="buttons" />
  </div>;
}

/** ADR-026: DRP's own sign-in. The refresh cookie never reaches script; access tokens stay in memory. */
function SignIn({ auth, notice, onSession, onUseToken }: { auth: DrpAuthClient; notice?: string; onSession: (session: AuthSession) => void; onUseToken: () => void }) {
  const [loginName, setLoginName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const t = useT(shellMessages);
  const message = useErrorMessage();
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { const session = await auth.login({ loginName: loginName.trim(), password }); setPassword(''); onSession(session); }
    catch (reason) { setError(message(reason)); setPassword(''); }
    finally { setBusy(false); }
  }
  return <div className="drp-auth-shell"><main className="drp drp-sign-in"><AuthHeader /><h1>{t('signIn.title')}</h1><p className="drp-sign-in-lead">{t('signIn.intro')}</p>
    {notice && <div className="drp-notice" role="status">{notice}</div>}
    <form onSubmit={event => void submit(event)}>
      <label className="drp-label" htmlFor="drp-login-name">{t('signIn.loginName')}</label>
      <input id="drp-login-name" className="drp-input" value={loginName} autoComplete="username" autoFocus required maxLength={100} onChange={event => setLoginName(event.target.value)} />
      <label className="drp-label" htmlFor="drp-password">{t('signIn.password')}</label>
      <PasswordInput id="drp-password" value={password} autoComplete="current-password" required maxLength={128} onChange={setPassword} />
      {error && <div className="drp-notice drp-notice-error" role="alert">{error}</div>}
      <button className="drp-button drp-button-primary drp-sign-in-submit" type="submit" disabled={busy || !loginName.trim() || !password}>{busy ? t('signIn.busy') : t('signIn.submit')}</button>
    </form>
    <p className="drp-sign-in-footer">{t('signIn.forgot')} <button type="button" className="drp-link-button" onClick={onUseToken}>{t('signIn.useToken')}</button></p></main></div>;
}

function ChangePassword({ auth, session, onChanged, onSignOut }: { auth: DrpAuthClient; session: AuthSession; onChanged: () => void; onSignOut: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mismatch = !!confirm && next !== confirm;
  const t = useT(shellMessages);
  const message = useErrorMessage();
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await auth.changePassword({ currentPassword: current, newPassword: next }); setCurrent(''); setNext(''); setConfirm(''); onChanged(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  return <div className="drp-auth-shell"><main className="drp drp-sign-in"><AuthHeader /><h1>{t('change.title')}</h1><p className="drp-sign-in-lead">{t('change.hello', { name: session.user.displayName })} {t('change.intro')}</p>
    <form onSubmit={event => void submit(event)}>
      <input type="text" hidden readOnly autoComplete="username" value={session.user.loginName} />
      <label className="drp-label" htmlFor="drp-current-password">{t('change.current')}</label>
      <PasswordInput id="drp-current-password" value={current} autoComplete="current-password" required onChange={setCurrent} />
      <label className="drp-label" htmlFor="drp-new-password">{t('change.new')}</label>
      <PasswordInput id="drp-new-password" value={next} autoComplete="new-password" required minLength={12} maxLength={128} onChange={setNext} />
      <p className="drp-manager-help">{t('change.hint')}</p>
      <label className="drp-label" htmlFor="drp-confirm-password">{t('change.repeat')}</label>
      <PasswordInput id="drp-confirm-password" value={confirm} autoComplete="new-password" required onChange={setConfirm} aria-invalid={mismatch} />
      {mismatch && <p className="drp-field-error">{t('change.mismatch')}</p>}
      {error && <div className="drp-notice drp-notice-error" role="alert">{error}</div>}
      <div className="drp-sign-in-actions"><button className="drp-button drp-button-primary" type="submit" disabled={busy || !current || next.length < 12 || next !== confirm}>{busy ? t('change.busy') : t('change.submit')}</button><button type="button" className="drp-button" onClick={onSignOut}>{t('signOut')}</button></div>
    </form></main></div>;
}

function WorkspacePicker({ session, error, onPick, onPlatform, onSignOut }: { session: AuthSession; error: string; onPick: (workspace: AuthWorkspace) => void; onPlatform: () => void; onSignOut: () => void }) {
  const t = useT(shellMessages);
  return <div className="drp-auth-shell"><main className="drp drp-sign-in"><AuthHeader /><h1>{t('pick.title')}</h1><p className="drp-sign-in-hello">{t('pick.signedInAs', { name: session.user.displayName })}</p>
    {session.workspaces.length ? <><p className="drp-sign-in-lead">{t('pick.intro')}</p>
      <div className="drp-workspace-list">{session.workspaces.map(workspace => <button key={`${workspace.tenantId}/${workspace.appId}`} className="drp-workspace-item" onClick={() => onPick(workspace)}>
        <span className="drp-workspace-item-body"><strong>{workspace.tenantName}</strong><span>{workspace.appName}{workspace.isAdmin ? t('pick.admin') : ''}</span></span><span className="drp-workspace-item-arrow" aria-hidden="true">→</span></button>)}</div></>
      : !session.isPlatformAdmin && <p className="drp-sign-in-lead">{t('pick.none')}</p>}
    {session.isPlatformAdmin && <div className="drp-workspace-list"><button className="drp-workspace-item" onClick={onPlatform}>
      <span className="drp-workspace-item-body"><strong>{t('pick.platform')}</strong><span>{t('pick.platformHint')}</span></span><span className="drp-workspace-item-arrow" aria-hidden="true">→</span></button></div>}
    {error && <div className="drp-notice drp-notice-error" role="alert">{error}</div>}
    <button className="drp-button" onClick={onSignOut}>{t('signOut')}</button></main></div>;
}

function TokenEntry({ onToken, onBack }: { onToken: (token: string) => void; onBack: () => void }) {
  const [entry, setEntry] = useState('');
  const t = useT(shellMessages);
  return <div className="drp-auth-shell"><main className="drp drp-sign-in"><AuthHeader /><h1>{t('token.title')}</h1><p className="drp-sign-in-lead">{t('token.intro')}</p>
    <form onSubmit={event => { event.preventDefault(); if (entry.trim()) { onToken(entry.trim()); setEntry(''); } }}><label className="drp-label" htmlFor="drp-session-token">{t('token.label')}</label><input id="drp-session-token" type="password" className="drp-input" value={entry} autoComplete="off" spellCheck={false} required onChange={event => setEntry(event.target.value)} /><p className="drp-manager-help">{t('token.hint')}</p>
      <div className="drp-sign-in-actions"><button className="drp-button drp-button-primary" type="submit" disabled={!entry.trim()}>{t('token.submit')}</button><button type="button" className="drp-button" onClick={onBack}>{t('token.back')}</button></div></form></main></div>;
}

type Auth =
  | { kind: 'checking' }
  | { kind: 'signed-out'; notice?: string }
  | { kind: 'manual' }
  | { kind: 'token'; token: string }
  | { kind: 'change-password'; session: AuthSession }
  | { kind: 'pick'; session: AuthSession; error: string }
  | { kind: 'ready'; session: AuthSession; drp: DrpSession }
  // ADR-032: the Platform area, with a platform token (no workspace).
  | { kind: 'platform'; session: AuthSession; platform: DrpPlatformSession };

function App() {
  const t = useT(shellMessages);
  const { locale } = useContext(LocaleChoice);
  // UX-009 U16: the session bootstrap effect depends on these callbacks, so they must not change with the
  // language. Reading the current language from a ref keeps them stable; a language switch then re-renders
  // the app in place instead of re-opening the workspace (which reset the page and dropped Studio's draft).
  const language = useRef({ locale, t });
  useEffect(() => { language.current = { locale, t }; }, [locale, t]);
  const message = useCallback((error: unknown) => error instanceof Error ? describeError(error, language.current.locale).message : language.current.t('somethingWrong'), []);
  const auth = useMemo(() => new DrpAuthClient({ baseUrl: apiBase }), []);
  const [state, setState] = useState<Auth>({ kind: 'checking' });
  const [page, setPage] = useState<Page>('library');
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  // Remembers whether the sidebar was expanded before auto-collapsing for Reporting Studio.
  const [studioAutoCollapsed, setStudioAutoCollapsed] = useState(false);
  const [canManageData, setCanManageData] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [progress, setProgress] = useState<OnboardingProgress | null>(null);
  const [tourId, setTourId] = useState<string | null>(null);
  const [welcome, setWelcome] = useState(false);
  // A view or existing dataset chosen on the Data sources page opens directly in the Data Engineer workspace.
  const [datasetLaunch, setDatasetLaunch] = useState<
    | { kind: 'view'; approvedViewId: string; key: number }
    | { kind: 'dataset'; draftId?: string | null; datasetId: string; key: number }
    | null
  >(null);
  // The Report library asks Reporting Studio to open a report or start a new one.
  const [studioRequest, setStudioRequest] = useState<StudioRequest | undefined>(undefined);
  const askStudio = useCallback((request: { action: 'open'; id: string } | { action: 'new' }) => {
    setStudioRequest(current => ({ ...request, nonce: (current?.nonce ?? 0) + 1 }));
    setPage('studio');
  }, []);

  const signedOut = useCallback((notice?: string) => { setPage('library'); setState({ kind: 'signed-out', notice }); }, []);
  const open = useCallback(async (session: AuthSession, workspace: AuthWorkspace) => {
    try { const token = await auth.token(workspace); setPage('library'); setStudioRequest(undefined); setState({ kind: 'ready', session, drp: new DrpSession(auth, token) }); }
    catch (reason) {
      if (reason instanceof ReportingError && reason.status === 401) signedOut(message(reason));
      else setState({ kind: 'pick', session, error: message(reason) });
    }
  }, [auth, signedOut, message]);
  const openPlatform = useCallback(async (session: AuthSession) => {
    try { const token = await auth.platformToken(); setState({ kind: 'platform', session, platform: new DrpPlatformSession(auth, token) }); }
    catch (reason) {
      if (reason instanceof ReportingError && reason.status === 401) signedOut(message(reason));
      else setState({ kind: 'pick', session, error: message(reason) });
    }
  }, [auth, signedOut, message]);
  const route = useCallback((session: AuthSession) => {
    if (session.mustChangePassword) setState({ kind: 'change-password', session });
    else if (session.workspaces.length === 1) void open(session, session.workspaces[0]!);
    else if (session.workspaces.length === 0 && session.isPlatformAdmin) void openPlatform(session);
    else setState({ kind: 'pick', session, error: '' });
  }, [open, openPlatform]);

  useEffect(() => {
    const controller = new AbortController();
    auth.session(controller.signal).then(route, () => { if (!controller.signal.aborted) signedOut(); });
    return () => controller.abort();
  }, [auth, route, signedOut]);

  async function signOut() { try { await auth.logout(); } catch { /* the cookie is cleared either way */ } signedOut(t('signedOut')); }
  async function refreshSession() { try { route(await auth.session()); } catch (reason) { signedOut(message(reason)); } }

  const client = useMemo(() => {
    const getAccessToken = state.kind === 'token' ? () => state.token
      : state.kind === 'ready' || state.kind === 'platform' ? () => (state.kind === 'ready' ? state.drp : state.platform).getAccessToken().catch((reason: unknown) => {
        if (reason instanceof ReportingError && reason.status === 401) signedOut(language.current.t('sessionEnded'));
        throw reason;
      })
      : () => Promise.reject(new ReportingError(401, 'session_expired', 'Sign in again.'));
    return new ReportingClient({ baseUrl: apiBase, getAccessToken });
  }, [state, signedOut]);

  const userKey = state.kind === 'ready' ? state.session.user.id : state.kind === 'token' ? 'token' : null;
  useEffect(() => {
    if (!userKey) { setProgress(null); setWelcome(false); setTourId(null); return; }
    const loaded = loadProgress(userKey);
    setProgress(loaded);
    setWelcome(!loaded.welcomed);
  }, [userKey]);
  const remember = useCallback((next: OnboardingProgress) => { setProgress(next); if (userKey) saveProgress(userKey, next); }, [userKey]);
  const toggleSidebar = useCallback(() => {
    setStudioAutoCollapsed(false);
    setCollapsed(current => {
      const next = !current;
      try { globalThis.localStorage?.setItem(SIDEBAR_KEY, next ? '1' : '0'); } catch { /* not remembered */ }
      return next;
    });
  }, []);
  // Auto-collapse the sidebar rail inside Reporting Studio on standard desktop widths so the canvas keeps room.
  useEffect(() => {
    const width = globalThis.innerWidth || 1440;
    if (page === 'studio') {
      if (width > 760 && width <= 1536 && !collapsed) {
        setStudioAutoCollapsed(true);
        setCollapsed(true);
      }
    } else if (studioAutoCollapsed) {
      setStudioAutoCollapsed(false);
      setCollapsed(false);
    }
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  // Hide Data Engineering navigation items & tours when the caller has no Data Engineer access (server still enforces on every route).
  useEffect(() => {
    if (state.kind !== 'ready' && state.kind !== 'token') { setCanManageData(true); return; }
    if (state.kind === 'ready' && state.drp.current.workspace.isAdmin) { setCanManageData(true); return; }
    const controller = new AbortController();
    client.listDataSources(controller.signal)
      .then(() => { if (!controller.signal.aborted) setCanManageData(true); })
      .catch(reason => {
        if (controller.signal.aborted) return;
        if (reason instanceof ReportingError && (reason.status === 403 || reason.status === 404)) setCanManageData(false);
      });
    return () => controller.abort();
  }, [state, client]);
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMobileNavOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen]);

  if (state.kind === 'checking') return <div className="drp-auth-shell"><main className="drp drp-sign-in"><p role="status">{t('checking')}</p></main></div>;
  if (state.kind === 'signed-out') return <SignIn auth={auth} notice={state.notice} onSession={route} onUseToken={() => setState({ kind: 'manual' })} />;
  if (state.kind === 'manual') return <TokenEntry onToken={token => setState({ kind: 'token', token })} onBack={() => signedOut()} />;
  if (state.kind === 'change-password') return <ChangePassword auth={auth} session={state.session} onChanged={() => void refreshSession()} onSignOut={() => void signOut()} />;
  if (state.kind === 'pick') return <WorkspacePicker session={state.session} error={state.error} onPick={workspace => void open(state.session, workspace)} onPlatform={() => void openPlatform(state.session)} onSignOut={() => void signOut()} />;
  if (state.kind === 'platform') {
    const platformName = state.session.user.displayName;
    const pick = (value: string) => { const next = state.session.workspaces.find(item => `${item.tenantId}/${item.appId}` === value); if (next) void open(state.session, next); };
    return <div className="drp-app drp-platform-root"><div className="drp-app-body drp-platform-shell"><header className="drp-app-topbar"><div className="drp-breadcrumb"><span className="drp-topbar-brand"><span className="drp-topbar-brand-mark" aria-hidden="true">◈</span><strong>ezBIReport</strong></span><span aria-hidden="true">/</span><span>{t('platform.crumb')}</span><span aria-hidden="true">/</span><strong>{t('platform.workspaces')}</strong></div>
      <div className="drp-account">
        <ShellLanguage variant="select" />
        {state.session.workspaces.length > 0 && <label className="drp-workspace-switch"><span className="drp-visually-hidden">{t('platform.open')}</span><select className="drp-input drp-input-small" value="" onChange={event => pick(event.target.value)}>
          <option value="" disabled>{t('platform.openPlaceholder')}</option>{state.session.workspaces.map(item => <option key={`${item.tenantId}/${item.appId}`} value={`${item.tenantId}/${item.appId}`}>{item.tenantName} · {item.appName}</option>)}</select></label>}
        <span className="drp-account-name">{platformName}</span>
        <button className="drp-button drp-button-small" onClick={() => void signOut()}>{t('signOut')}</button>
        <span className="drp-avatar" aria-label={platformName}>{initials(platformName)}</span></div></header>
      <main className="drp-app-content"><PlatformManager client={client} currentUserId={state.session.user.id} /></main></div></div>;
  }

  const ready = state.kind === 'ready' ? state : null;
  const workspace = ready?.drp.current.workspace;
  const isAdmin = !!workspace?.isAdmin;
  const showDataNav = isAdmin || canManageData;
  const shown: Page = ((page === 'users' || page === 'clients' || page === 'links') && !isAdmin)
    || ((page === 'sources' || page === 'datasets') && !showDataNav)
    ? 'library'
    : page;
  const nav = (target: Page, icon: NavIconKind, label: string, onClick?: () => void) => <button className={`drp-nav-item ${shown === target ? 'active' : ''}`} onClick={() => { setMobileNavOpen(false); if (onClick) onClick(); else setPage(target); }} aria-current={shown === target ? 'page' : undefined} title={collapsed ? label : undefined} aria-label={collapsed ? label : undefined}><span className="drp-nav-icon" aria-hidden="true"><NavIcon kind={icon} /></span><span className="drp-nav-text">{label}</span></button>;
  const name = ready?.session.user.displayName ?? t('tokenSession');
  const key = (item: AuthWorkspace) => `${item.tenantId}/${item.appId}`;
  const tours = toursFor(isAdmin, locale, showDataNav);
  const activeTour = tours.find(item => item.id === tourId) ?? null;
  const startTour = (id: string) => {
    setWelcome(false);
    if (progress && !progress.welcomed) remember({ ...progress, welcomed: true });
    if (id === 'build') askStudio({ action: 'new' });
    setTourId(id);
  };
  const pages: readonly Page[] = [
    'library',
    'studio',
    ...(showDataNav ? (['sources', 'datasets'] as const) : []),
    ...(isAdmin ? (['users', 'clients', 'links'] as const) : []),
  ];

  return <div className={`drp-app${collapsed ? ' drp-app-collapsed' : ''}${mobileNavOpen ? ' drp-mobile-nav-open' : ''}${shown === 'studio' ? ' drp-app-studio' : ''}`}>
    {mobileNavOpen && <div className="drp-sidebar-backdrop" aria-hidden="true" onClick={() => setMobileNavOpen(false)} />}
    <aside id="drp-app-sidebar" className="drp-app-sidebar" aria-label={t('sidebar')}>
    <div className="drp-brand"><span className="drp-brand-symbol" aria-hidden="true">◈</span><span className="drp-nav-text">ezBIReport</span>
      <button type="button" className="drp-mobile-close-btn" onClick={() => setMobileNavOpen(false)} aria-label={t('closeMenu')}><NavIcon kind="close" /></button>
    </div>
    <nav aria-label={t('mainNav')}>
      <div className="drp-nav-label">{t('nav.build')}</div>
      {nav('library', 'library', t('page.library'))}{nav('studio', 'studio', t('page.studio'))}
      {showDataNav && <><div className="drp-nav-label">{t('nav.data')}</div>
      {nav('sources', 'sources', t('page.sources'))}{nav('datasets', 'datasets', t('page.datasets'), () => { setDatasetLaunch(null); setPage('datasets'); })}</>}
      {isAdmin && <><div className="drp-nav-label">{t('nav.admin')}</div>{nav('users', 'users', t('page.users'))}{nav('clients', 'clients', t('page.clients'))}{nav('links', 'links', t('page.links'))}</>}
      {import.meta.env.DEV && <a className="drp-nav-item drp-nav-dev" href="http://localhost:5174" title={collapsed ? t('openHostDemo') : undefined}><span className="drp-nav-icon" aria-hidden="true"><NavIcon kind="external" /></span><span className="drp-nav-text">{t('hostDemo')}</span></a>}
    </nav>
    <div className="drp-sidebar-bottom">
      <span className="drp-nav-text drp-sidebar-workspace">{workspace ? `${workspace.tenantName} · ${workspace.appName}` : t('tokenSession')}</span>
      <button type="button" className="drp-sidebar-toggle" onClick={toggleSidebar} aria-label={collapsed ? t('expandMenu') : t('collapseMenu')} aria-expanded={!collapsed} title={collapsed ? t('expandMenu') : t('collapseMenu')}>{collapsed ? '»' : '«'}</button>
    </div></aside>
    <div className="drp-app-body"><header className="drp-app-topbar"><div className="drp-breadcrumb">
      <button type="button" className="drp-mobile-menu-btn" onClick={() => setMobileNavOpen(true)} aria-label={t('openMenu')} aria-expanded={mobileNavOpen} aria-controls="drp-app-sidebar"><NavIcon kind="menu" /></button>
      <span>{workspace?.tenantName ?? t('workspace')}</span><span aria-hidden="true">/</span><strong>{t(pageKeys[shown])}</strong></div>
      <div className="drp-account">{state.kind === 'token' && <span className="drp-demo-pill">{t('hostTokenPill')}</span>}
        {progress && <HelpMenu tours={tours} done={progress.done} onStart={startTour} onWelcome={() => setWelcome(true)} />}
        <ShellLanguage variant="select" />
        {ready && workspace && ready.session.workspaces.length > 1 && <label className="drp-workspace-switch"><span className="drp-visually-hidden">{t('workspace')}</span><select className="drp-input drp-input-small" value={key(workspace)} onChange={event => { const next = ready.session.workspaces.find(item => key(item) === event.target.value); if (next) void open(ready.session, next); }}>
          {ready.session.workspaces.map(item => <option key={key(item)} value={key(item)}>{item.tenantName} · {item.appName}</option>)}</select></label>}
        {ready?.session.isPlatformAdmin && <button className="drp-button drp-button-small" onClick={() => void openPlatform(ready.session)}>{t('platform')}</button>}
        <span className="drp-account-name">{name}</span>
        {ready && <button className="drp-button drp-button-small" onClick={() => void signOut()}>{t('signOut')}</button>}
        {state.kind === 'token' && <button className="drp-button drp-button-small" onClick={() => signedOut()}>{t('endSession')}</button>}
        <span className="drp-avatar" aria-label={name}>{initials(name)}</span></div></header>
      <main className="drp-app-content" key={workspace ? key(workspace) : 'session'}>
        {/* Reporting Studio stays mounted while other pages are open, so an unsaved draft is not lost. */}
        <div className="drp-studio-host" hidden={shown !== 'studio'} aria-hidden={shown !== 'studio' || undefined}><ReportStudio client={client} showEmbed showPublishToWeb={isAdmin} showLibrary={false} startMode="hub" request={studioRequest} /></div>
        {shown === 'studio' ? null : shown === 'library' ? <ReportLibrary client={client} showEmbed showPublishToWeb={isAdmin} onEdit={id => askStudio({ action: 'open', id })} onNew={() => askStudio({ action: 'new' })} /> : shown === 'sources' ? <DataSourceManager client={client} onCreateDataset={id => { setDatasetLaunch(current => ({ kind: 'view', approvedViewId: id, key: (current?.key ?? 0) + 1 })); setPage('datasets'); }} onOpenDataset={target => { setDatasetLaunch(current => ({ kind: 'dataset', draftId: target.draftId, datasetId: target.datasetId, key: (current?.key ?? 0) + 1 })); setPage('datasets'); }} /> : shown === 'users' ? <UserAccessManager client={client} currentUserId={ready?.session.user.id} /> : shown === 'clients' ? <ApiClientManager client={client} docsUrl={`${apiBase}/docs/`} /> : shown === 'links' ? <PublicLinkManager client={client} /> : <DatasetManager key={datasetLaunch?.key ?? 0} client={client} initialApprovedViewId={datasetLaunch?.kind === 'view' ? datasetLaunch.approvedViewId : undefined} initialDataset={datasetLaunch?.kind === 'dataset' ? { draftId: datasetLaunch.draftId, datasetId: datasetLaunch.datasetId } : undefined} allowAccess={isAdmin} currentUserId={ready?.session.user.id} />}
      </main></div>
    {welcome && progress && !activeTour && <OnboardingWelcome name={name.split(' ').at(-1) ?? name} tours={tours} suggested="basics" onStart={startTour} onSkip={() => { setWelcome(false); remember({ ...progress, welcomed: true }); }} />}
    {activeTour && progress && <GuidedTour key={activeTour.id} tour={activeTour} onNavigate={target => { setMobileNavOpen(false); if ((pages as readonly string[]).includes(target)) setPage(target as Page); }}
      onClose={finished => { setTourId(null); if (finished && !progress.done.includes(activeTour.id)) remember({ ...progress, welcomed: true, done: [...progress.done, activeTour.id] }); }} />}
  </div>;
}

/** ADR-033 D3: owns the language choice (English unless this browser chose otherwise) and `<html lang>`. */
function Root() {
  const [locale, setLocaleState] = useState<DrpLocale>(() => loadLocale());
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  const choice = useMemo(() => ({ locale, setLocale: (next: DrpLocale) => { setLocaleState(next); saveLocale(next); } }), [locale]);
  return <LocaleChoice.Provider value={choice}><LocaleProvider locale={locale}><App /></LocaleProvider></LocaleChoice.Provider>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
