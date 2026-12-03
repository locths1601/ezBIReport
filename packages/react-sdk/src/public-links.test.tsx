import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { AdminPublicLink } from '@drp/contracts';
import { EmbeddedReport } from './embed';
import { PublicLinkManager, PublishToWebPanel } from './public-links';
import { LocaleProvider } from './i18n/core';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ARTIFACT = 'a-7d1f6c1e3a8b4c2e9f402b6a1c9e5d10';
const SECRET = 'drpl_' + 'A'.repeat(43);
const b64url = (value: object) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const token = `${b64url({ alg: 'RS256' })}.${b64url({ token_use: 'embed', exp: Math.floor(Date.now() / 1000) + 900, exp_ok: 'false', flt: '[]', prm: '[]', src: 'public', vf: '["department"]' })}.c2ln`;
const artifact = {
  id: ARTIFACT, revision: 1, status: 'published', publishedVersion: 1,
  definition: { schemaVersion: 1, kind: 'report', name: 'Turnover', page: { size: 'A4', orientation: 'portrait' },
    components: [{ id: 't', type: 'table', query: { schemaVersion: 1, datasetId: 'hr', dimensions: ['department'], measures: [{ field: 'headcount', aggregation: 'sum' }], filters: [], sort: [], limit: 100 } }] },
};
const dataset = { schemaVersion: 1, id: 'hr', version: 1, name: 'HR', description: '', grain: '', fields: [
  { id: 'department', label: 'Department', dataType: 'string', role: 'dimension', allowedAggregations: ['count'], filterable: true, sortable: true },
  { id: 'headcount', label: 'Headcount', dataType: 'integer', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true }] };
const result = { columns: [{ id: 'department', label: 'Department', dataType: 'string' }, { id: 'sum_headcount', label: 'Headcount', dataType: 'integer' }], rows: [{ department: 'Finance', sum_headcount: 3 }], hasMore: false };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('public link page', () => {
  it('offers no parameter controls and filters only by the fields its visuals show', async () => {
    const fetch = vi.fn(async (input: string) => input.endsWith('/v1/public/session')
      ? json({ embedToken: token, tokenType: 'Bearer', expiresAt: new Date(Date.now() + 900_000).toISOString(), artifactId: ARTIFACT, title: 'T' })
      : json(input.endsWith('/published') ? artifact : input.endsWith('/datasets/hr') ? { ...dataset, parameters: [{ name: '@Year', label: 'Year', dataType: 'integer', defaultValue: '2026' }] } : result));
    render(<EmbeddedReport pathname={`/p/${SECRET}`} hash="" fetch={fetch as unknown as typeof globalThis.fetch} />);
    await screen.findByRole('heading', { name: 'Turnover' });
    expect(screen.queryByText('Parameters')).toBeNull();
  });

  it('opens a session with the secret in the body only, then shows the report under its title', async () => {
    const calls: { url: string; body?: string; auth: string | null }[] = [];
    const fetch = vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: input, body: typeof init?.body === 'string' ? init.body : undefined, auth: new Headers(init?.headers).get('Authorization') });
      if (input.endsWith('/v1/public/session')) return json({ embedToken: token, tokenType: 'Bearer', expiresAt: new Date(Date.now() + 900_000).toISOString(), artifactId: ARTIFACT, title: 'Turnover on the web' });
      return json(input.endsWith('/published') ? artifact : input.endsWith('/datasets/hr') ? dataset : result);
    });
    vi.stubGlobal('fetch', fetch);
    render(<EmbeddedReport pathname={`/p/${SECRET}`} hash="" fetch={fetch as unknown as typeof globalThis.fetch} />);
    expect(await screen.findByRole('heading', { name: 'Turnover' })).toBeTruthy();
    expect(document.title).toBe('Turnover on the web');
    const session = calls.find(call => call.url.endsWith('/v1/public/session'))!;
    expect(JSON.parse(session.body!)).toEqual({ secret: SECRET });
    expect(calls.every(call => !call.url.includes(SECRET))).toBe(true);
    expect(calls.filter(call => !call.url.endsWith('/session')).every(call => call.auth === `Bearer ${token}`)).toBe(true);
    expect(screen.queryByRole('button', { name: /Export/ })).toBeNull();
  });

  it('says plainly when a link is no longer available', async () => {
    const fetch = vi.fn(async () => json({ code: 'public_link_unavailable', message: 'This link is not available.' }, 404));
    render(<EmbeddedReport pathname={`/p/${SECRET}`} hash="" fetch={fetch as unknown as typeof globalThis.fetch} />);
    expect(await screen.findByText('This link is no longer available')).toBeTruthy();
  });

  it('offers a retry when the session cannot be opened for another reason', async () => {
    const fetch = vi.fn(async () => json({ code: 'internal_error', message: 'Request failed.' }, 500));
    render(<EmbeddedReport pathname={`/p/${SECRET}`} hash="" fetch={fetch as unknown as typeof globalThis.fetch} />);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

const settings = (publicLinksEnabled: boolean) => ({ enabled: false, allowedOrigins: [], defaultLifetimeMinutes: 120, maxLifetimeMinutes: 720, publicLinksEnabled });
const link: AdminPublicLink = { id: 'pl_' + '1'.repeat(32), title: 'Turnover on the web', artifactId: ARTIFACT, allowExport: false, lockedFilterCount: 0,
  createdAt: '2026-11-26T00:00:00Z', expiresAt: null, revokedAt: null, state: 'active' };

describe('PublishToWebPanel', () => {
  it('explains when public links are off', async () => {
    const client = { getEmbedSettings: vi.fn().mockResolvedValue(settings(false)) } as unknown as ReportingClient;
    render(<PublishToWebPanel client={client} artifactId={ARTIFACT} />);
    expect(await screen.findByText('Public links are turned off for this workspace')).toBeTruthy();
  });

  it('needs the warning acknowledged, creates without export by default and shows the link once', async () => {
    const createPublicLink = vi.fn().mockResolvedValue({ link, url: `/p/${SECRET}` });
    const client = { getEmbedSettings: vi.fn().mockResolvedValue(settings(true)), createPublicLink } as unknown as ReportingClient;
    render(<PublishToWebPanel client={client} artifactId={ARTIFACT} serverUrl="https://drp.example.com" />);
    expect(await screen.findByText('Anyone with the link can see this report')).toBeTruthy();
    const create = screen.getByRole('button', { name: 'Create public link' }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /I understand/ }));
    await act(async () => { fireEvent.click(create); });
    expect(createPublicLink).toHaveBeenCalledWith({ artifactId: ARTIFACT, allowExport: false });
    expect(screen.getByLabelText('Link').textContent).toBe(`https://drp.example.com/p/${SECRET}`);
    expect(screen.getByLabelText('Iframe').textContent).toContain(`src="https://drp.example.com/p/${SECRET}"`);
    expect(screen.getByText(/shown only this once/)).toBeTruthy();
  });
});

describe('PublicLinkManager', () => {
  it('lists links with their report names and revokes only after confirmation', async () => {
    const revokePublicLink = vi.fn().mockResolvedValue({ ...link, state: 'revoked', revokedAt: '2026-11-26T01:00:00Z' });
    const client = { listPublicLinks: vi.fn().mockResolvedValue([link]), listArtifacts: vi.fn().mockResolvedValue([artifact]), getEmbedSettings: vi.fn().mockResolvedValue(settings(true)), revokePublicLink } as unknown as ReportingClient;
    render(<PublicLinkManager client={client} />);
    expect(await screen.findByRole('cell', { name: 'Turnover on the web' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'Turnover' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Turnover on the web' }));
    expect(revokePublicLink).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Revoke now' })); });
    expect(revokePublicLink).toHaveBeenCalledWith(link.id);
    expect(screen.getByText('Revoked')).toBeTruthy();
  });

  it('moves keyboard focus to Cancel when confirming, back to Revoke on cancel, and shows dates as dd/mm/yyyy', async () => {
    const client = { listPublicLinks: vi.fn().mockResolvedValue([{ ...link, expiresAt: '2026-12-31T23:59:59Z' }]), listArtifacts: vi.fn().mockResolvedValue([artifact]), getEmbedSettings: vi.fn().mockResolvedValue(settings(true)) } as unknown as ReportingClient;
    render(<PublicLinkManager client={client} />);
    expect(await screen.findByRole('cell', { name: '31/12/2026' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Turnover on the web' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Revoke Turnover on the web' }));
  });

  it('still lists links for revoking while public links are turned off', async () => {
    const client = { listPublicLinks: vi.fn().mockResolvedValue([link]), listArtifacts: vi.fn().mockResolvedValue([]), getEmbedSettings: vi.fn().mockResolvedValue(settings(false)) } as unknown as ReportingClient;
    render(<PublicLinkManager client={client} />);
    expect(await screen.findByText('Public links are turned off for this workspace')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Revoke Turnover on the web' })).toBeTruthy();
  });

  it('shows a load error with retry', async () => {
    const client = { listPublicLinks: vi.fn().mockRejectedValue(new ReportingError(503, 'metadata_unavailable', 'Reporting metadata is unavailable.')), listArtifacts: vi.fn().mockResolvedValue([]), getEmbedSettings: vi.fn().mockResolvedValue(settings(true)) } as unknown as ReportingClient;
    render(<PublicLinkManager client={client} />);
    expect(await screen.findByRole('button', { name: /Try again|Retry/ })).toBeTruthy();
  });
});

describe('Public links in Vietnamese (ADR-033)', () => {
  it('shows the Publish to web form in Vietnamese', async () => {
    const client = { getEmbedSettings: vi.fn().mockResolvedValue(settings(true)) } as unknown as ReportingClient;
    render(<LocaleProvider locale="vi"><PublishToWebPanel client={client} artifactId={ARTIFACT} /></LocaleProvider>);
    expect(await screen.findByRole('heading', { name: 'Xuất bản lên web' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tạo liên kết' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Tôi hiểu rằng ai có liên kết đều xem được báo cáo này' })).toBeTruthy();
  });

  it('lists links with Vietnamese headings, states and Revoke', async () => {
    const client = { listPublicLinks: vi.fn().mockResolvedValue([link]), listArtifacts: vi.fn().mockResolvedValue([artifact]), getEmbedSettings: vi.fn().mockResolvedValue(settings(true)) } as unknown as ReportingClient;
    render(<LocaleProvider locale="vi"><PublicLinkManager client={client} /></LocaleProvider>);
    expect(await screen.findByRole('heading', { name: 'Liên kết công khai' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Trạng thái' })).toBeTruthy();
    expect(screen.getByText('Đang hoạt động')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Thu hồi Turnover on the web' }));
    expect(screen.getByRole('button', { name: 'Thu hồi ngay' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hủy' })).toBeTruthy();
  });
});
