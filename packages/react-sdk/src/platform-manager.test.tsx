// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { PlatformAccount, PlatformWorkspace, PlatformWorkspaceAdmin, PlatformWorkspaceList } from '@drp/contracts';
import { PlatformManager } from './platform-manager';
import { LocaleProvider } from './i18n/core';

afterEach(cleanup);

const acme: PlatformWorkspace = { tenantId: 'acme', tenantName: 'Acme Corporation', appId: 'studio', appName: 'Reporting Studio', enabled: true, publicLinksEnabled: false,
  createdAt: '2026-11-27T10:00:00Z', admins: 1, counts: { members: 3, apiClients: 1, datasets: 2, reports: 4, dataSources: 1 } };
const beta: PlatformWorkspace = { ...acme, tenantId: 'beta', tenantName: 'Beta Ltd', admins: 0, counts: { members: 0, apiClients: 0, datasets: 0, reports: 0, dataSources: 0 } };
const list: PlatformWorkspaceList = { workspaces: [acme, beta], applications: [{ appId: 'studio', name: 'Reporting Studio' }], defaultAppId: 'studio', publicLinksAvailable: true };
const admin: PlatformWorkspaceAdmin = { userId: '6b0f1a3e-1111-4c4c-9a9a-000000000001', loginName: 'acme.admin', displayName: 'Acme Admin', enabled: true, viaGroup: false };
const groupAdmin: PlatformWorkspaceAdmin = { ...admin, userId: '6b0f1a3e-1111-4c4c-9a9a-000000000002', loginName: 'acme.group', displayName: 'Group Admin', viaGroup: true };
const account: PlatformAccount = { userId: '6b0f1a3e-1111-4c4c-9a9a-000000000003', loginName: 'shared.person', displayName: 'Shared Person', email: null, enabled: true, locked: true, workspaces: 2, isPlatformAdmin: false };

function mockClient(overrides: Record<string, unknown> = {}) {
  return {
    listPlatformWorkspaces: vi.fn().mockResolvedValue(list),
    createPlatformWorkspace: vi.fn().mockImplementation(async (request: { tenantId: string; tenantName: string }) => ({
      workspace: { ...beta, tenantId: request.tenantId, tenantName: request.tenantName, admins: 1 }, admin: { ...admin, loginName: 'new.admin', displayName: 'New Admin' },
      accountCreated: true, temporaryPassword: 'WXYZ-2345-6789-ABCD' })),
    updatePlatformWorkspace: vi.fn().mockImplementation(async (tenantId: string, appId: string, request: Record<string, unknown>) => ({ ...acme, ...request, tenantId, appId })),
    listWorkspaceAdmins: vi.fn().mockResolvedValue([admin, groupAdmin]),
    addWorkspaceAdmin: vi.fn().mockResolvedValue({ ...admin, userId: '6b0f1a3e-1111-4c4c-9a9a-000000000009', loginName: 'second.admin', displayName: 'Second Admin' }),
    removeWorkspaceAdmin: vi.fn().mockResolvedValue(undefined),
    lookupPlatformAccount: vi.fn().mockResolvedValue(account),
    resetPlatformAccountPassword: vi.fn().mockResolvedValue({ temporaryPassword: 'ABCD-2345-6789-WXYZ' }),
    unlockPlatformAccount: vi.fn().mockResolvedValue({ ...account, locked: false }),
    setPlatformAccountEnabled: vi.fn().mockImplementation(async (_id: string, enabled: boolean) => ({ ...account, enabled })),
    ...overrides,
  } as unknown as ReportingClient & Record<string, ReturnType<typeof vi.fn>>;
}

describe('PlatformManager', () => {
  it('lists workspaces with state and flags a workspace without an administrator', async () => {
    render(<PlatformManager client={mockClient()} />);
    const item = await screen.findByRole('button', { name: /Beta Ltd/ });
    expect(within(item).getByText('No administrator')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search workspaces'), { target: { value: 'acme' } });
    expect(screen.queryByRole('button', { name: /Beta Ltd/ })).toBeNull();
  });

  it('creates a workspace with a new first administrator and shows the temporary password once', async () => {
    const client = mockClient();
    render(<PlatformManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Create workspace' }));
    const create = screen.getByRole('button', { name: 'Create workspace' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'Gamma Inc' } });
    fireEvent.change(screen.getByLabelText('Workspace ID'), { target: { value: '1gamma' } });
    fireEvent.change(screen.getByLabelText('Login name'), { target: { value: 'new.admin' } });
    expect(create.disabled).toBe(true);
    expect(screen.getByLabelText('Workspace ID').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(screen.getByLabelText('Workspace ID'), { target: { value: 'gamma' } });
    fireEvent.change(screen.getByLabelText('Display name (new account)'), { target: { value: 'New Admin' } });
    fireEvent.click(create);
    expect((await screen.findByLabelText('Temporary password')).textContent).toBe('WXYZ-2345-6789-ABCD');
    expect(client.createPlatformWorkspace).toHaveBeenCalledWith({ tenantId: 'gamma', tenantName: 'Gamma Inc', appId: 'studio', firstAdmin: { loginName: 'new.admin', displayName: 'New Admin' } });
    expect(screen.getByText(/Created Gamma Inc\. New Admin is its administrator\./)).toBeTruthy();
  });

  it('shows a refused creation with the server message', async () => {
    const client = mockClient({ createPlatformWorkspace: vi.fn().mockRejectedValue(new ReportingError(409, 'workspace_exists', 'A workspace with this ID and application already exists.')) });
    render(<PlatformManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Create workspace' }));
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'Acme' } });
    fireEvent.change(screen.getByLabelText('Workspace ID'), { target: { value: 'acme' } });
    fireEvent.change(screen.getByLabelText('Login name'), { target: { value: 'acme.admin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
    expect(await screen.findByText(/already exists/)).toBeTruthy();
  });

  it('asks before turning a workspace off, then saves', async () => {
    const client = mockClient();
    render(<PlatformManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /Acme Corporation/ }));
    fireEvent.click(screen.getByRole('switch', { name: /Workspace is on/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save workspace' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Turn the workspace off' });
    expect(client.updatePlatformWorkspace).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(client.updatePlatformWorkspace).toHaveBeenCalledWith('acme', 'studio', { tenantName: 'Acme Corporation', enabled: false, publicLinksEnabled: false }));
  });

  it('lists administrators, cannot remove one who is an administrator through a group, and adds by exact login', async () => {
    const client = mockClient();
    render(<PlatformManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /Acme Corporation/ }));
    expect((await screen.findByRole('button', { name: 'Remove Group Admin as administrator' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Acme Admin as administrator' }));
    await waitFor(() => expect(client.removeWorkspaceAdmin).toHaveBeenCalledWith('acme', 'studio', admin.userId));
    fireEvent.change(screen.getByLabelText(/Add an administrator/), { target: { value: 'second.admin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Second Admin is now an administrator of Acme Corporation.')).toBeTruthy();
  });

  it('shows the last-administrator refusal', async () => {
    const client = mockClient({ listWorkspaceAdmins: vi.fn().mockResolvedValue([admin]), removeWorkspaceAdmin: vi.fn().mockRejectedValue(new ReportingError(409, 'last_admin', 'A workspace needs at least one administrator. Add another administrator first.')) });
    render(<PlatformManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /Acme Corporation/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Acme Admin as administrator' }));
    expect(await screen.findByText(/at least one administrator/)).toBeTruthy();
  });

  it('turns the public-link switch off when the server has public links off', async () => {
    render(<PlatformManager client={mockClient({ listPlatformWorkspaces: vi.fn().mockResolvedValue({ ...list, publicLinksAvailable: false }) })} />);
    fireEvent.click(await screen.findByRole('button', { name: /Acme Corporation/ }));
    expect((screen.getByRole('switch', { name: /Public links/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/turned off for the whole server/)).toBeTruthy();
  });

  it('finds an account by exact login, resets, unlocks, and confirms before turning it off', async () => {
    const client = mockClient();
    render(<PlatformManager client={client} currentUserId="6b0f1a3e-1111-4c4c-9a9a-000000000999" />);
    fireEvent.click(screen.getByRole('tab', { name: 'Accounts' }));
    fireEvent.change(screen.getByLabelText('Exact login name'), { target: { value: 'shared.person' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find account' }));
    expect(await screen.findByText('2 workspaces')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    expect((await screen.findByLabelText('Temporary password')).textContent).toBe('ABCD-2345-6789-WXYZ');
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByText('Shared Person can sign in again.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Turn account off' }));
    expect(client.setPlatformAccountEnabled).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(client.setPlatformAccountEnabled).toHaveBeenCalledWith(account.userId, false));
  });

  it('does not let platform administrators turn their own account off', async () => {
    render(<PlatformManager client={mockClient()} currentUserId={account.userId} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Accounts' }));
    fireEvent.change(screen.getByLabelText('Exact login name'), { target: { value: 'shared.person' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find account' }));
    expect((await screen.findByRole('button', { name: 'Turn account off' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a load error with retry', async () => {
    const client = mockClient({ listPlatformWorkspaces: vi.fn().mockRejectedValueOnce(new ReportingError(403, 'forbidden', 'Only platform administrators can do this.')).mockResolvedValue(list) });
    render(<PlatformManager client={client} />);
    expect(await screen.findByText(/Only platform administrators/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Try again|Retry/ }));
    expect(await screen.findByRole('button', { name: /Acme Corporation/ })).toBeTruthy();
  });
});

describe('PlatformManager in Vietnamese', () => {
  it('shows workspaces, counts and the accounts tab in Vietnamese', async () => {
    render(<LocaleProvider locale="vi"><PlatformManager client={mockClient()} /></LocaleProvider>);
    expect(screen.getByRole('heading', { level: 1, name: 'Workspace' })).toBeTruthy();
    const beta = await screen.findByRole('button', { name: /Beta Ltd/ });
    expect(within(beta).getByText('Chưa có quản trị viên')).toBeTruthy();
    expect(within(beta).getByText('0 người')).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Tạo workspace' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Acme Corporation/ }));
    expect(screen.getByRole('button', { name: 'Lưu workspace' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Gỡ quyền quản trị viên của Acme Admin' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Tài khoản' }));
    expect(screen.getByRole('button', { name: 'Tìm tài khoản' })).toBeTruthy();
  });

  it('shows the last-administrator refusal in Vietnamese', async () => {
    const client = mockClient({ removeWorkspaceAdmin: vi.fn().mockRejectedValue(new ReportingError(409, 'last_admin', 'A workspace needs at least one administrator.')) });
    render(<LocaleProvider locale="vi"><PlatformManager client={client} /></LocaleProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Acme Corporation/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ quyền quản trị viên của Acme Admin' }));
    expect(await screen.findByText('Workspace cần ít nhất một quản trị viên. Hãy thêm quản trị viên khác trước.')).toBeTruthy();
  });
});
