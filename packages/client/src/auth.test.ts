import { describe, expect, it, vi } from 'vitest';
import type { AuthToken } from '@drp/contracts';
import { DrpAuthClient, DrpPlatformSession, DrpSession } from './auth';
import { ReportingError } from './index';

const user = { id: '0f3b8c7e-6c1d-4a35-9d8e-1f0b2c3d4e5f', loginName: 'hr.viewer', displayName: 'HR Viewer' };
const workspace = { tenantId: 'ezhr', tenantName: 'ezHR', appId: 'studio', appName: 'Studio', isAdmin: false };
const token = (accessToken: string, expiresIn = 900): AuthToken => ({ accessToken, tokenType: 'Bearer', expiresIn, user, workspace });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('DrpAuthClient', () => {
  it('sends same-origin credentials so the HttpOnly refresh cookie travels, and only the login fields', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ user, workspaces: [workspace], mustChangePassword: false, isPlatformAdmin: false }));
    const auth = new DrpAuthClient({ baseUrl: 'https://drp.example/', fetch });
    await auth.login({ loginName: 'hr.viewer', password: 'secret', extra: 'x' } as never);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://drp.example/v1/auth/login');
    expect(init.credentials).toBe('same-origin');
    expect(JSON.parse(init.body)).toEqual({ loginName: 'hr.viewer', password: 'secret' });
  });

  it('turns API problems into ReportingError with the server message', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ code: 'sign_in_failed', message: 'Sign-in failed.' }, 401));
    const error = await new DrpAuthClient({ baseUrl: '', fetch }).login({ loginName: 'a', password: 'b' }).catch(reason => reason);
    expect(error).toBeInstanceOf(ReportingError);
    expect(error).toMatchObject({ status: 401, code: 'sign_in_failed', message: 'Sign-in failed.' });
  });

  it('treats 204 as success for password change and logout', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const auth = new DrpAuthClient({ baseUrl: '', fetch });
    await expect(auth.changePassword({ currentPassword: 'old', newPassword: 'new one here!' })).resolves.toBeUndefined();
    await expect(auth.logout()).resolves.toBeUndefined();
    expect(fetch.mock.calls.map(call => [call[0], call[1].method])).toEqual([['/v1/auth/password', 'POST'], ['/v1/auth/logout', 'POST']]);
  });
});

describe('DrpSession', () => {
  it('reuses the token until a minute before expiry, then renews once for concurrent callers', async () => {
    let now = 0;
    const auth = { token: vi.fn().mockResolvedValue(token('second')) } as unknown as DrpAuthClient;
    const session = new DrpSession(auth, token('first', 900), () => now);
    await expect(session.getAccessToken()).resolves.toBe('first');
    now = 841_000;
    const [a, b] = await Promise.all([session.getAccessToken(), session.getAccessToken()]);
    expect([a, b]).toEqual(['second', 'second']);
    expect(auth.token).toHaveBeenCalledTimes(1);
    expect(auth.token).toHaveBeenCalledWith(workspace);
    expect(session.current.accessToken).toBe('second');
  });

  it('lets a failed renewal surface and retries on the next call', async () => {
    let now = 0;
    const auth = { token: vi.fn().mockRejectedValueOnce(new ReportingError(401, 'session_expired', 'Sign in again.')).mockResolvedValue(token('third')) } as unknown as DrpAuthClient;
    const session = new DrpSession(auth, token('first', 900), () => now);
    now = 900_000;
    await expect(session.getAccessToken()).rejects.toMatchObject({ status: 401 });
    await expect(session.getAccessToken()).resolves.toBe('third');
  });
});

describe('DrpPlatformSession', () => {
  it('asks /v1/auth/platform-token with the cookie, no body, and renews it like a workspace token', async () => {
    let now = 0;
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({ accessToken: 'p1', tokenType: 'Bearer', expiresIn: 900, user }))
      .mockResolvedValueOnce(json({ accessToken: 'p2', tokenType: 'Bearer', expiresIn: 900, user }));
    const auth = new DrpAuthClient({ baseUrl: '', fetch });
    const first = await auth.platformToken();
    const [url, init] = fetch.mock.calls[0]!;
    expect([url, init.method, init.credentials, init.body]).toEqual(['/v1/auth/platform-token', 'POST', 'same-origin', undefined]);
    const session = new DrpPlatformSession(auth, first, () => now);
    await expect(session.getAccessToken()).resolves.toBe('p1');
    now = 841_000;
    const [a, b] = await Promise.all([session.getAccessToken(), session.getAccessToken()]);
    expect([a, b]).toEqual(['p2', 'p2']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
