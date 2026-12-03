// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReportingClient } from '@drp/client';
import type { AdminAccessCatalog, AdminApiClient } from '@drp/contracts';
import { ApiClientManager } from './api-client-manager';
import { LocaleProvider } from './i18n/core';

afterEach(cleanup);
const id = 'drpc_' + 'a'.repeat(32);
const portal: AdminApiClient = { id, name: 'HR portal', enabled: true, expired: false, scopes: ['datasets:read', 'query'], expiresAt: null,
  createdAt: '2026-11-22T00:00:00Z', secretRotatedAt: '2026-11-22T00:00:00Z', lastUsedAt: null, datasets: [], artifacts: [] };
const catalog: AdminAccessCatalog = { datasets: [{ id: 'hr.turnover', name: 'Turnover' }], artifacts: [{ id: 'a-' + '1'.repeat(32), name: 'Turnover dashboard', kind: 'dashboard' }] };
const secret = 'drps_' + 'S'.repeat(43);

function mockClient(overrides: Record<string, unknown> = {}) {
  return {
    listApiClients: vi.fn().mockResolvedValue([portal]),
    getAccessCatalog: vi.fn().mockResolvedValue(catalog),
    createApiClient: vi.fn().mockImplementation(async ({ name, scopes }: { name: string; scopes: string[] }) => ({ client: { ...portal, id: 'drpc_' + 'b'.repeat(32), name, scopes }, clientSecret: secret })),
    updateApiClient: vi.fn().mockImplementation(async (_: string, request: Record<string, unknown>) => ({ ...portal, ...request })),
    rotateApiClientSecret: vi.fn().mockResolvedValue({ clientSecret: 'drps_' + 'R'.repeat(43) }),
    ...overrides,
  } as unknown as ReportingClient;
}

describe('ApiClientManager', () => {
  it('creates a client with chosen scopes and shows the secret once with a token example that does not embed it', async () => {
    const client = mockClient();
    render(<ApiClientManager client={client} apiOrigin="https://drp.example" />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New API client' }));
    fireEvent.change(screen.getByLabelText('System name'), { target: { value: 'Payroll' } });
    const panel = screen.getByRole('region', { name: 'New API client' });
    fireEvent.click(within(panel).getByRole('checkbox', { name: /Run reports/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Create client' }));
    expect((await screen.findByLabelText('Client secret')).textContent).toBe(secret);
    expect(client.createApiClient).toHaveBeenCalledWith({ name: 'Payroll', scopes: ['datasets:read', 'query', 'artifacts:execute'] });
    const example = document.querySelector('.drp-code-sample')!.textContent!;
    expect(example).toContain('https://drp.example/v1/auth/token');
    expect(example).toContain('$DRP_CLIENT_SECRET');
    expect(example).not.toContain(secret);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByLabelText('Client secret')).toBeNull();
  });

  it('cannot create a client without a name or scopes', async () => {
    render(<ApiClientManager client={mockClient()} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New API client' }));
    const create = screen.getByRole('button', { name: 'Create client' }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('System name'), { target: { value: 'Payroll' } });
    expect(create.disabled).toBe(false);
    const panel = screen.getByRole('region', { name: 'New API client' });
    fireEvent.click(within(panel).getByRole('checkbox', { name: /Read datasets/ }));
    fireEvent.click(within(panel).getByRole('checkbox', { name: /Query datasets/ }));
    expect(create.disabled).toBe(true);
  });

  it('grants data with open/run/export only, disables and saves', async () => {
    const client = mockClient();
    render(<ApiClientManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /HR portal/ }));
    expect(screen.queryByLabelText('Turnover dashboard: edit')).toBeNull();
    expect(screen.queryByLabelText('Turnover dashboard: publish')).toBeNull();
    fireEvent.click(screen.getByLabelText('Turnover: can use in reports'));
    fireEvent.click(screen.getByLabelText('Turnover dashboard: run'));
    fireEvent.click(screen.getByRole('checkbox', { name: /Enabled/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save client' }));
    await screen.findByText('Saved HR portal.');
    expect(client.updateApiClient).toHaveBeenCalledWith(id, {
      name: 'HR portal', enabled: false, scopes: ['datasets:read', 'query'],
      datasets: [{ datasetId: 'hr.turnover', canRead: true, canQuery: true }],
      artifacts: [{ artifactId: catalog.artifacts[0]!.id, canRead: true, canEdit: false, canPublish: false, canExecute: true, canExport: false }],
    });
  });

  it('grants all without ever handing a client edit or publish rights', async () => {
    const client = mockClient();
    render(<ApiClientManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /HR portal/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Grant all datasets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grant all reports' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save client' }));
    await screen.findByText('Saved HR portal.');
    expect(client.updateApiClient).toHaveBeenCalledWith(id, expect.objectContaining({
      datasets: [{ datasetId: 'hr.turnover', canRead: true, canQuery: true }],
      artifacts: [{ artifactId: catalog.artifacts[0]!.id, canRead: true, canEdit: false, canPublish: false, canExecute: true, canExport: true }],
    }));
  });

  it('rotates the secret and shows the new one once', async () => {
    const client = mockClient();
    render(<ApiClientManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /HR portal/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Rotate secret' }));
    expect((await screen.findByLabelText('Client secret')).textContent).toBe('drps_' + 'R'.repeat(43));
    expect(client.rotateApiClientSecret).toHaveBeenCalledWith(id);
  });
});

describe('ApiClientManager in Vietnamese', () => {
  it('shows the heading, buttons and scopes in Vietnamese', async () => {
    render(<LocaleProvider locale="vi"><ApiClientManager client={mockClient()} /></LocaleProvider>);
    expect(await screen.findByRole('heading', { level: 1, name: 'API client' })).toBeTruthy();
    const item = screen.getByRole('button', { name: /HR portal/ });
    expect(within(item).getByText('Chưa dùng lần nào')).toBeTruthy();
    expect(within(item).getByText('Đọc dataset')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '+ API client mới' }));
    expect(screen.getByRole('heading', { level: 2, name: 'API client mới' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tạo client' })).toBeTruthy();
    fireEvent.click(item);
    expect(screen.getByRole('button', { name: 'Đổi secret' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Báo cáo và dashboard' })).toBeTruthy();
  });

  it('warns when an enabled client has scopes but no dataset or report grants', async () => {
    const emptyGrantClient = {
      id: 'drpc_empty', name: 'Empty portal', enabled: true, expired: false, scopes: ['datasets:read', 'query', 'artifacts:read'],
      expiresAt: null, createdAt: '2026-11-29T00:00:00Z', secretRotatedAt: '2026-11-29T00:00:00Z', lastUsedAt: null,
      datasets: [], artifacts: [],
    };
    const client = mockClient({ listApiClients: vi.fn().mockResolvedValue([emptyGrantClient]) });
    render(<ApiClientManager client={client} />);
    const item = await screen.findByRole('button', { name: /Empty portal/ });
    expect(within(item).getByText('+1 more')).toBeTruthy();
    fireEvent.click(item);
    expect(screen.getByText('No dataset or report grants assigned yet')).toBeTruthy();
  });
});
