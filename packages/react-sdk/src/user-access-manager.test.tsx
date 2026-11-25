// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { AdminAccessCatalog, AdminUser } from '@drp/contracts';
import { UserAccessManager } from './user-access-manager';

afterEach(cleanup);
const adminId = '6b0f1a3e-1111-4c4c-9a9a-000000000001';
const viewerId = '6b0f1a3e-1111-4c4c-9a9a-000000000002';
const base = { email: null, enabled: true, locked: false, mustChangePassword: false, lastSignInAt: null, canCreateReports: false, author: { discover: false, manage: false, publish: false, manageSources: false }, datasets: [], artifacts: [] };
const admin: AdminUser = { ...base, id: adminId, loginName: 'drp.admin', displayName: 'DRP Administrator', isAdmin: true, author: { discover: true, manage: true, publish: true, manageSources: true } };
const viewer: AdminUser = { ...base, id: viewerId, loginName: 'hr.viewer', displayName: 'HR Viewer', isAdmin: false, locked: true };
const catalog: AdminAccessCatalog = { datasets: [{ id: 'hr.turnover', name: 'Turnover' }], artifacts: [{ id: '3c7c2b1e-2222-4d4d-8b8b-000000000010', name: 'Turnover dashboard', kind: 'dashboard' }] };

function mockClient(overrides: Record<string, unknown> = {}) {
  return {
    listUsers: vi.fn().mockResolvedValue([admin, viewer]),
    getAccessCatalog: vi.fn().mockResolvedValue(catalog),
    createUser: vi.fn().mockImplementation(async ({ loginName, displayName }: { loginName: string; displayName: string }) => ({ user: { ...base, id: '6b0f1a3e-1111-4c4c-9a9a-000000000003', loginName, displayName, isAdmin: false, mustChangePassword: true }, temporaryPassword: 'ABCD-EFGH-JKLM-NPQR' })),
    updateUser: vi.fn().mockImplementation(async (id: string, request: Record<string, unknown>) => ({ ...(id === viewerId ? viewer : admin), ...request })),
    resetUserPassword: vi.fn().mockResolvedValue({ temporaryPassword: 'WXYZ-2345-6789-ABCD' }),
    unlockUser: vi.fn().mockResolvedValue({ ...viewer, locked: false }),
    ...overrides,
  } as unknown as ReportingClient;
}

describe('UserAccessManager', () => {
  it('lists people with status and role badges and filters by search', async () => {
    render(<UserAccessManager client={mockClient()} currentUserId={adminId} />);
    const people = await screen.findByRole('button', { name: /HR Viewer/ });
    expect(within(people).getByText('Locked')).toBeTruthy();
    expect(within(screen.getByRole('button', { name: /DRP Administrator/ })).getByText('Administrator')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search users'), { target: { value: 'viewer' } });
    expect(screen.queryByRole('button', { name: /DRP Administrator/ })).toBeNull();
  });

  it('creates a user and shows the temporary password once', async () => {
    const client = mockClient();
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add user' }));
    const create = screen.getByRole('button', { name: 'Create user' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Login name'), { target: { value: 'x' } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'New Person' } });
    expect(create.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Login name'), { target: { value: 'new.person' } });
    fireEvent.click(create);
    expect((await screen.findByLabelText('Temporary password')).textContent).toBe('ABCD-EFGH-JKLM-NPQR');
    expect(client.createUser).toHaveBeenCalledWith({ loginName: 'new.person', displayName: 'New Person' });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByLabelText('Temporary password')).toBeNull();
  });

  it('grants dataset and report access with implied rights and saves the whole access set', async () => {
    const client = mockClient();
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('button', { name: /HR Viewer/ }));
    const save = screen.getByRole('button', { name: 'Save access' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Turnover: can use in reports'));
    expect((screen.getByLabelText('Turnover: can see') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByLabelText('Turnover dashboard: export'));
    expect((screen.getByLabelText('Turnover dashboard: open') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Turnover dashboard: run') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(save);
    await screen.findByText('Saved HR Viewer.');
    expect(client.updateUser).toHaveBeenCalledWith(viewerId, expect.objectContaining({
      datasets: [{ datasetId: 'hr.turnover', canRead: true, canQuery: true }],
      artifacts: [{ artifactId: catalog.artifacts[0]!.id, canRead: true, canEdit: false, canPublish: false, canExecute: true, canExport: true }],
    }));
  });

  it('grants every dataset and report in one click and clears them again', async () => {
    const client = mockClient();
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('button', { name: /HR Viewer/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Grant all datasets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grant all reports' }));
    expect((screen.getByLabelText('Turnover: can use in reports') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Turnover dashboard: publish') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('button', { name: 'Grant all datasets' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save access' }));
    await screen.findByText('Saved HR Viewer.');
    expect(client.updateUser).toHaveBeenCalledWith(viewerId, expect.objectContaining({
      datasets: [{ datasetId: 'hr.turnover', canRead: true, canQuery: true }],
      artifacts: [{ artifactId: catalog.artifacts[0]!.id, canRead: true, canEdit: true, canPublish: true, canExecute: true, canExport: true }],
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear all reports' }));
    expect((screen.getByLabelText('Turnover dashboard: open') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText('Turnover: can see') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('button', { name: 'Clear all reports' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('unlocks and resets a password', async () => {
    const client = mockClient();
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('button', { name: /HR Viewer/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByText('HR Viewer can sign in again.');
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    expect((await screen.findByLabelText('Temporary password')).textContent).toBe('WXYZ-2345-6789-ABCD');
    expect(client.resetUserPassword).toHaveBeenCalledWith(viewerId);
  });

  it('stops administrators from disabling themselves', async () => {
    render(<UserAccessManager client={mockClient()} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('button', { name: /DRP Administrator/ }));
    expect((screen.getByRole('checkbox', { name: /Can sign in/ }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: /Administrator — manages/ }) as HTMLInputElement).disabled).toBe(true);
  });

  it('shows the server message when the caller is not an administrator', async () => {
    const client = mockClient({ listUsers: vi.fn().mockRejectedValue(new ReportingError(403, 'forbidden', 'Only workspace administrators can manage users.')) });
    render(<UserAccessManager client={client} />);
    await waitFor(() => expect(screen.getByText(/Only workspace administrators/)).toBeTruthy());
  });
});
