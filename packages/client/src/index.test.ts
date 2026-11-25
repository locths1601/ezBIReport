import { describe, expect, it, vi } from 'vitest';
import { ReportingClient, ReportingError } from './index';

describe('ReportingClient', () => {
  it('gets a fresh host token for every request without adding tenant headers', async () => {
    const tokens = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second');
    const fetcher = vi.fn().mockImplementation(async () => new Response('[]', { status: 200 }));
    const client = new ReportingClient({ baseUrl: '/api/', getAccessToken: tokens, fetch: fetcher });
    await client.listDatasets();
    await client.listArtifacts();
    expect(fetcher.mock.calls[0][0]).toBe('/api/v1/datasets');
    expect(fetcher.mock.calls[0][1].headers).toEqual({ Accept: 'application/json', Authorization: 'Bearer first' });
    expect(fetcher.mock.calls[1][1].headers.Authorization).toBe('Bearer second');
  });

  it('uses the server published execution endpoint without a client dataset/version override', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"columns":[],"rows":[],"hasMore":false}'));
    const client = new ReportingClient({ baseUrl: '', getAccessToken: () => 'token', fetch: fetcher });
    await client.executeArtifact('report/a', 'table-1', 2);
    expect(fetcher.mock.calls[0][0]).toBe('/v1/artifacts/report%2Fa/query');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ componentId: 'table-1', expectedPublishedVersion: 2 });
  });

  it('downloads the server-rendered published export with the pinned publication version', async () => {
    const bytes = new Blob(['report bytes'], { type: 'application/pdf' });
    const fetcher = vi.fn().mockResolvedValue(new Response(bytes, { status: 200 }));
    const client = new ReportingClient({ baseUrl: '/api', getAccessToken: () => 'token', fetch: fetcher });
    await expect(client.exportArtifact('report-1', 'pdf', 3)).resolves.toBeInstanceOf(Blob);
    expect(fetcher.mock.calls[0][0]).toBe('/api/v1/artifacts/report-1/export');
    expect(fetcher.mock.calls[0][1].headers).toMatchObject({
      Accept: expect.stringContaining('application/pdf'),
      Authorization: 'Bearer ' + 'token',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ format: 'pdf', expectedPublishedVersion: 3 });
  });

  it('surfaces export authorization failures as structured reporting errors', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: 'not_found', message: 'Resource not found.', correlationId: 'export-denied',
    }), { status: 404 }));
    const client = new ReportingClient({ baseUrl: '', getAccessToken: () => '', fetch: fetcher });
    await expect(client.exportArtifact('foreign-artifact', 'xlsx', 1)).rejects.toMatchObject({
      name: 'ReportingError', status: 404, code: 'not_found', correlationId: 'export-denied',
    });
  });

  it('preserves safe structured errors and correlation ids', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 'not_found', message: 'Resource unavailable.', correlationId: 'test-id' }), { status: 404 }));
    const client = new ReportingClient({ baseUrl: '', getAccessToken: () => '', fetch: fetcher });
    await expect(client.getArtifact('unknown')).rejects.toMatchObject({ name: 'ReportingError', status: 404, code: 'not_found', correlationId: 'test-id' });
  });

  it('does not expose an unexpected HTML error body', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('<html>private proxy detail</html>', { status: 502 }));
    const client = new ReportingClient({ baseUrl: '', getAccessToken: () => '', fetch: fetcher });
    await expect(client.listDatasets()).rejects.toEqual(new ReportingError(502, 'request_failed', 'Unable to complete this request.'));
  });
});
