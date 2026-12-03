import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReportingClient, ReportingError } from '@drp/client';
import { EmbeddedReport, decodeEmbedClaims, readEmbedLocation } from './embed';
import { EmbedPanel } from './embed-panel';
import { LocaleProvider } from './i18n/core';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ARTIFACT = '7d1f6c1e-3a8b-4c2e-9f40-2b6a1c9e5d10';
const b64url = (value: object) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function token(claims: Record<string, unknown>) {
  return `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url(claims)}.c2lnbmF0dXJl`;
}
const embedClaims = (overrides: Record<string, unknown> = {}) => ({
  token_use: 'embed', exp: Math.floor(Date.now() / 1000) + 3600, exp_ok: 'true', art: ARTIFACT,
  flt: JSON.stringify([{ field: 'department', op: 'eq', value: 'Phòng Tài chính' }]), prm: JSON.stringify([{ name: '@Year', value: '2026' }]), ...overrides,
});

const artifact = {
  id: ARTIFACT, revision: 3, status: 'published', publishedVersion: 2,
  definition: {
    schemaVersion: 1, kind: 'report', name: 'Headcount by department', page: { size: 'A4', orientation: 'portrait' },
    components: [{ id: 'table-1', type: 'table', query: { schemaVersion: 1, datasetId: 'hr', dimensions: ['department'], measures: [{ field: 'headcount', aggregation: 'sum' }], filters: [], sort: [], limit: 100 } }],
  },
};
const dataset = {
  schemaVersion: 1, id: 'hr', version: 1, name: 'HR', description: '', grain: 'One row per employee',
  fields: [
    { id: 'department', label: 'Department', dataType: 'string', role: 'dimension', allowedAggregations: ['count'], filterable: true, sortable: true },
    { id: 'headcount', label: 'Headcount', dataType: 'integer', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
  ],
};
const result = { columns: [{ id: 'department', label: 'Department', dataType: 'string' }, { id: 'sum_headcount', label: 'Headcount', dataType: 'integer' }], rows: [{ department: 'Phòng Tài chính', sum_headcount: 3 }], hasMore: false };

function api() {
  const calls: { url: string; auth: string | null }[] = [];
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    calls.push({ url: input, auth: new Headers(init?.headers).get('Authorization') });
    const body = input.endsWith('/published') ? artifact : input.endsWith('/datasets/hr') ? dataset : input.endsWith('/query') ? result : { code: 'embed_scope', message: 'No.' };
    return new Response(JSON.stringify(body), { status: input.endsWith('/published') || input.endsWith('/datasets/hr') || input.endsWith('/query') ? 200 : 403, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetch);
  return calls;
}

describe('embed link parsing', () => {
  it('reads the artifact from the path and the token from the fragment only', () => {
    const value = token(embedClaims());
    expect(readEmbedLocation(`/embed/${ARTIFACT}`, `#token=${value}`)).toEqual({ kind: 'token', artifactId: ARTIFACT, token: value });
    expect(readEmbedLocation('/embed.html', `#artifact=${ARTIFACT}&token=${value}`)).toEqual({ kind: 'token', artifactId: ARTIFACT, token: value });
    expect(readEmbedLocation(`/p/drpl_${'A'.repeat(43)}`, '')).toEqual({ kind: 'public', secret: `drpl_${'A'.repeat(43)}` });
    expect(readEmbedLocation(`/p/drpl_short`, '')).toBeNull();
    expect(readEmbedLocation(`/embed/${ARTIFACT}`, '')).toBeNull();
    expect(readEmbedLocation(`/embed/${ARTIFACT}`, '#token=not-a-jwt')).toBeNull();
    expect(readEmbedLocation('/embed/', `#token=${value}`)).toBeNull();
    expect(readEmbedLocation(`/embed/${ARTIFACT}/extra`, `#token=${value}`)).toBeNull();
  });

  it('decodes the locks for display and ignores tokens that are not embed tokens', () => {
    const claims = decodeEmbedClaims(token(embedClaims({ exp_ok: 'false' })));
    expect(claims).toMatchObject({ allowExport: false, lockedFields: ['department'], lockedParameters: ['@Year'] });
    expect(decodeEmbedClaims(token({ ...embedClaims(), token_use: undefined }))).toBeNull();
    expect(decodeEmbedClaims('a.b.c')).toBeNull();
  });
});

describe('EmbeddedReport', () => {
  it('explains an incomplete link without calling the API', () => {
    const calls = api();
    render(<EmbeddedReport pathname={`/embed/${ARTIFACT}`} hash="" />);
    expect(screen.getByRole('alert').textContent).toContain('The link is incomplete');
    expect(calls).toHaveLength(0);
  });

  it('shows an expired view instead of the report', () => {
    const calls = api();
    render(<EmbeddedReport pathname={`/embed/${ARTIFACT}`} hash={`#token=${token(embedClaims({ exp: Math.floor(Date.now() / 1000) - 5 }))}`} />);
    expect(screen.getByRole('status').textContent).toContain('This view has expired');
    expect(calls).toHaveLength(0);
  });

  it('shows the report with the token in the Authorization header only, removes it from the address bar and stores nothing', async () => {
    const calls = api();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const onTokenRead = vi.fn();
    const value = token(embedClaims({ exp_ok: 'false' }));
    render(<EmbeddedReport pathname={`/embed/${ARTIFACT}`} hash={`#token=${value}`} onTokenRead={onTokenRead} />);
    expect(await screen.findByRole('heading', { name: 'Headcount by department' })).toBeTruthy();
    expect(onTokenRead).toHaveBeenCalled();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(call => call.auth === `Bearer ${value}` && !call.url.includes(value))).toBe(true);
    expect(calls.some(call => call.url === '/v1/datasets')).toBe(false);
    expect(screen.queryByRole('button', { name: /Export/ })).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
  });

  it('says that a locked view has no rows instead of showing an empty page', async () => {
    const calls = api();
    const empty = { ...result, rows: [] };
    vi.stubGlobal('fetch', vi.fn(async (input: string) => new Response(JSON.stringify(input.endsWith('/published') ? artifact : input.endsWith('/datasets/hr') ? dataset : empty), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    render(<EmbeddedReport pathname={`/embed/${ARTIFACT}`} hash={`#token=${token(embedClaims())}`} />);
    expect(await screen.findByText('No data in this view')).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('offers export when the token allows it', async () => {
    api();
    render(<EmbeddedReport pathname={`/embed/${ARTIFACT}`} hash={`#token=${token(embedClaims())}`} />);
    await screen.findByRole('heading', { name: 'Headcount by department' });
    expect(screen.getByRole('button', { name: 'Export Excel' })).toBeTruthy();
  });
});

describe('EmbedPanel', () => {
  it('says when embedding is turned off', async () => {
    const client = { getEmbedSettings: vi.fn().mockResolvedValue({ enabled: false, allowedOrigins: [], defaultLifetimeMinutes: 120, maxLifetimeMinutes: 720 }) } as unknown as ReportingClient;
    render(<EmbedPanel client={client} artifactId={ARTIFACT} serverUrl="https://drp.example.com" />);
    expect(await screen.findByText('Embedding is turned off on this server')).toBeTruthy();
    expect(screen.queryByLabelText('Iframe')).toBeNull();
  });

  it('shows the allowed websites, ready-made calls and the HTTP and export warning without any secret', async () => {
    const client = { getEmbedSettings: vi.fn().mockResolvedValue({ enabled: true, allowedOrigins: ['https://portal.example.com', 'http://intranet.local'], defaultLifetimeMinutes: 120, maxLifetimeMinutes: 720 }) } as unknown as ReportingClient;
    render(<EmbedPanel client={client} artifactId={ARTIFACT} serverUrl="https://drp.example.com/" />);
    expect(await screen.findByText(/https:\/\/portal\.example\.com, http:\/\/intranet\.local/)).toBeTruthy();
    const iframe = screen.getByLabelText('Iframe').textContent ?? '';
    expect(iframe).toContain(`https://drp.example.com/embed/${ARTIFACT}#token=`);
    expect(screen.getByLabelText('Server calls').textContent).toContain(`"artifactId":"${ARTIFACT}"`);
    expect(screen.getByLabelText('Server calls').textContent).not.toMatch(/drps_|client_secret=/);
    expect(screen.getByRole('note').textContent).toMatch(/2 hours by default, at most 12.*http:\/\//s);
    expect(screen.getByRole('button', { name: 'Copy iframe' })).toBeTruthy();
  });

  it('lets the author retry when the settings cannot be read', async () => {
    const getEmbedSettings = vi.fn().mockRejectedValueOnce(new ReportingError(503, 'metadata_unavailable', 'Reporting metadata is unavailable.'))
      .mockResolvedValue({ enabled: false, allowedOrigins: [], defaultLifetimeMinutes: 120, maxLifetimeMinutes: 720 });
    render(<EmbedPanel client={{ getEmbedSettings } as unknown as ReportingClient} artifactId={ARTIFACT} />);
    fireEvent.click(await screen.findByRole('button', { name: /Try again|Retry/ }));
    expect(await screen.findByText('Embedding is turned off on this server')).toBeTruthy();
  });
});

describe('Embed pages in Vietnamese (ADR-033)', () => {
  it('explains an incomplete link and an expired view in Vietnamese', () => {
    render(<LocaleProvider locale="vi"><EmbeddedReport pathname={`/embed/${ARTIFACT}`} hash="" /></LocaleProvider>);
    expect(screen.getByRole('alert').textContent).toContain('Không hiển thị được báo cáo này');
    expect(screen.getByRole('alert').textContent).toContain('Liên kết chưa đầy đủ');
    cleanup();
    render(<LocaleProvider locale="vi"><EmbeddedReport pathname={`/embed/${ARTIFACT}`} hash={`#token=${token(embedClaims({ exp: Math.floor(Date.now() / 1000) - 5 }))}`} /></LocaleProvider>);
    expect(screen.getByRole('status').textContent).toContain('Phiên xem này đã hết hạn');
  });

  it('shows the embed instructions in Vietnamese', async () => {
    const client = { getEmbedSettings: vi.fn().mockResolvedValue({ enabled: true, allowedOrigins: ['https://portal.example.com'], defaultLifetimeMinutes: 120, maxLifetimeMinutes: 720 }) } as unknown as ReportingClient;
    render(<LocaleProvider locale="vi"><EmbedPanel client={client} artifactId={ARTIFACT} serverUrl="https://drp.example.com" /></LocaleProvider>);
    expect(await screen.findByRole('heading', { name: 'Nhúng báo cáo này vào website khác' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sao chép lệnh gọi máy chủ' })).toBeTruthy();
    expect(screen.getByText('Giữ kín liên kết')).toBeTruthy();
    expect(screen.getByText(/mặc định 2 giờ, tối đa 12/)).toBeTruthy();
  });

  it('refreshes an expired embed session via postMessage from window.parent and rejects foreign artifact tokens', async () => {
    const fakeParent = { postMessage: vi.fn() } as unknown as Window;
    const originalParent = Object.getOwnPropertyDescriptor(window, 'parent');
    Object.defineProperty(window, 'parent', { configurable: true, value: fakeParent });
    try {
      const fetch = vi.fn().mockImplementation(async (input: string) => {
        if (input.endsWith('/published')) return new Response(JSON.stringify({ id: ARTIFACT, revision: 1, status: 'published', publishedVersion: 1, definition: { schemaVersion: 2, kind: 'report', name: 'Live', page: { size: 'A4', orientation: 'portrait', marginsMm: { topMm: 10, rightMm: 10, bottomMm: 10, leftMm: 10 }, header: '', footer: '', showPageNumber: true }, components: [{ id: 't1', type: 'table', query: { schemaVersion: 1, datasetId: 'ds-1', dimensions: ['a'], measures: [], filters: [], sort: [], limit: 10 } }], formats: [] } }), { status: 200 });
        if (input.endsWith('/datasets/ds-1')) return new Response(JSON.stringify({ schemaVersion: 1, id: 'ds-1', version: 1, name: 'DS', description: '', grain: 'row', fields: [{ id: 'a', label: 'A', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true }] }), { status: 200 });
        return new Response(JSON.stringify({ columns: [{ id: 'a', label: 'A', dataType: 'string' }], rows: [{ a: 'Refreshed' }], hasMore: false }), { status: 200 });
      });
      const expiredTok = token(embedClaims({ art: ARTIFACT, exp: Math.floor(Date.now() / 1000) - 5 }));
      render(<EmbeddedReport pathname={`/embed/${ARTIFACT}`} hash={`#token=${expiredTok}`} fetch={fetch} />);
      expect(screen.getByRole('status').textContent).toContain('This view has expired');

      // Foreign artifact token is rejected.
      const wrongArt = token(embedClaims({ art: 'other-artifact', exp: Math.floor(Date.now() / 1000) + 600 }));
      fireEvent(window, new MessageEvent('message', { data: { type: 'ezbi:token', token: wrongArt }, source: fakeParent as unknown as MessageEventSource }));
      expect(screen.getByRole('status').textContent).toContain('This view has expired');

      // Valid token from window.parent restores the view silently without reload.
      const freshTok = token(embedClaims({ art: ARTIFACT, exp: Math.floor(Date.now() / 1000) + 600 }));
      fireEvent(window, new MessageEvent('message', { data: { type: 'ezbi:token', token: freshTok }, source: fakeParent as unknown as MessageEventSource }));
      expect(await screen.findByText('Refreshed')).toBeTruthy();
      expect(fakeParent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'ezbi:ready', artifactId: ARTIFACT }), '*');
    } finally {
      if (originalParent) Object.defineProperty(window, 'parent', originalParent);
    }
  });
});
