import type { AuthChangePasswordRequest, AuthLoginRequest, AuthPlatformToken, AuthSession, AuthToken, AuthWorkspace } from '@drp/contracts';
import { ReportingError } from './index';

export interface DrpAuthClientOptions { baseUrl: string; fetch?: typeof globalThis.fetch }

/**
 * ADR-026: DRP sign-in. The refresh token stays in an HttpOnly cookie the browser sends to `/v1/auth`
 * on the same origin; this class never sees it. Access tokens live in memory only.
 */
export class DrpAuthClient {
  private readonly baseUrl: string;
  private readonly fetcher: typeof globalThis.fetch;

  constructor(options: DrpAuthClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  private async call<T>(path: string, method: 'GET' | 'POST', body?: unknown, signal?: AbortSignal): Promise<T | undefined> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await this.fetcher(`${this.baseUrl}/v1/auth${path}`, {
      method, headers, signal, credentials: 'same-origin', ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      let detail: { code?: unknown; message?: unknown; correlationId?: unknown } = {};
      try { detail = await response.json() as typeof detail; } catch { /* not JSON */ }
      throw new ReportingError(response.status, typeof detail.code === 'string' ? detail.code : 'request_failed',
        typeof detail.message === 'string' ? detail.message : 'Unable to complete this request.', typeof detail.correlationId === 'string' ? detail.correlationId : undefined);
    }
    return response.status === 204 ? undefined : await response.json() as T;
  }

  login(request: AuthLoginRequest, signal?: AbortSignal): Promise<AuthSession> { return this.call<AuthSession>('/login', 'POST', { loginName: request.loginName, password: request.password }, signal) as Promise<AuthSession>; }
  /** The current session from the cookie, or a 401 ReportingError when there is none. */
  session(signal?: AbortSignal): Promise<AuthSession> { return this.call<AuthSession>('/session', 'GET', undefined, signal) as Promise<AuthSession>; }
  token(workspace: Pick<AuthWorkspace, 'tenantId' | 'appId'>, signal?: AbortSignal): Promise<AuthToken> {
    return this.call<AuthToken>('/token', 'POST', { tenantId: workspace.tenantId, appId: workspace.appId }, signal) as Promise<AuthToken>;
  }
  /** ADR-032: a platform token (no workspace) for a platform administrator; the refresh cookie rotates. */
  platformToken(signal?: AbortSignal): Promise<AuthPlatformToken> { return this.call<AuthPlatformToken>('/platform-token', 'POST', undefined, signal) as Promise<AuthPlatformToken>; }
  async changePassword(request: AuthChangePasswordRequest, signal?: AbortSignal): Promise<void> { await this.call('/password', 'POST', { currentPassword: request.currentPassword, newPassword: request.newPassword }, signal); }
  async logout(signal?: AbortSignal): Promise<void> { await this.call('/logout', 'POST', undefined, signal); }
}

/**
 * Keeps one workspace's access token fresh: renews it a minute before it expires, one request at a time.
 * Pass `getAccessToken` to `ReportingClient`.
 */
export class DrpSession {
  private token: AuthToken;
  private expiresAt: number;
  private pending: Promise<string> | null = null;

  constructor(private readonly auth: DrpAuthClient, token: AuthToken, private readonly now: () => number = () => Date.now()) {
    this.token = token;
    this.expiresAt = now() + token.expiresIn * 1000;
  }

  get current(): AuthToken { return this.token; }

  readonly getAccessToken = (): Promise<string> => {
    if (this.now() < this.expiresAt - 60_000) return Promise.resolve(this.token.accessToken);
    this.pending ??= this.auth.token(this.token.workspace).then(next => {
      this.token = next;
      this.expiresAt = this.now() + next.expiresIn * 1000;
      return next.accessToken;
    }).finally(() => { this.pending = null; });
    return this.pending;
  };
}

/** ADR-032: keeps a platform token fresh, like `DrpSession` for a workspace. Pass `getAccessToken` to a `ReportingClient` used only for platform calls. */
export class DrpPlatformSession {
  private token: AuthPlatformToken;
  private expiresAt: number;
  private pending: Promise<string> | null = null;

  constructor(private readonly auth: DrpAuthClient, token: AuthPlatformToken, private readonly now: () => number = () => Date.now()) {
    this.token = token;
    this.expiresAt = now() + token.expiresIn * 1000;
  }

  get current(): AuthPlatformToken { return this.token; }

  readonly getAccessToken = (): Promise<string> => {
    if (this.now() < this.expiresAt - 60_000) return Promise.resolve(this.token.accessToken);
    this.pending ??= this.auth.platformToken().then(next => {
      this.token = next;
      this.expiresAt = this.now() + next.expiresIn * 1000;
      return next.accessToken;
    }).finally(() => { this.pending = null; });
    return this.pending;
  };
}
