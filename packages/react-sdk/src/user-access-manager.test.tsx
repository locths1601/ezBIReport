// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { AdminAccessCatalog, AdminGroup, AdminUser } from '@drp/contracts';
import { pickOption, selectedValue } from './ui/test-utils';
import { UserAccessManager } from './user-access-manager';
import { LocaleProvider, type MessageCatalog } from './i18n/core';
import { commonMessages } from './i18n/messages/common';
import { accessGrantsMessages } from './i18n/messages/accessGrants';
import { apiClientManagerMessages } from './i18n/messages/apiClientManager';
import { groupManagerMessages } from './i18n/messages/groupManager';
import { platformManagerMessages } from './i18n/messages/platformManager';
import { rolesMessages } from './i18n/messages/roles';
import { userAccessManagerMessages } from './i18n/messages/userAccessManager';

afterEach(cleanup);
const adminId = '6b0f1a3e-1111-4c4c-9a9a-000000000001';
const viewerId = '6b0f1a3e-1111-4c4c-9a9a-000000000002';
const none = { discover: false, manage: false, publish: false, manageSources: false };
const all = { discover: true, manage: true, publish: true, manageSources: true };
const base = { accountShared: false, email: null, enabled: true, locked: false, mustChangePassword: false, lastSignInAt: null, canCreateReports: false, author: none, datasets: [], artifacts: [], groups: [],
  effective: { isAdmin: false, canCreateReports: false, author: none, datasets: [], artifacts: [] } };
const admin: AdminUser = { ...base, id: adminId, loginName: 'drp.admin', displayName: 'DRP Administrator', isAdmin: true, canCreateReports: true, author: all, role: 'admin',
  effective: { isAdmin: true, canCreateReports: true, author: all, datasets: [], artifacts: [] } };
const viewer: AdminUser = { ...base, id: viewerId, loginName: 'hr.viewer', displayName: 'HR Viewer', isAdmin: false, locked: true, role: 'viewer' };
const groupId = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const analyst: AdminUser = { ...base, id: '6b0f1a3e-1111-4c4c-9a9a-000000000004', loginName: 'hr.analyst', displayName: 'HR Analyst', isAdmin: false, role: 'viewer',
  groups: [{ id: groupId, name: 'HR analysts', role: 'reportCreator', enabled: true }],
  effective: { isAdmin: false, canCreateReports: true, author: none, datasets: [{ datasetId: 'hr.turnover', canRead: true, canQuery: true }], artifacts: [] } };
const catalog: AdminAccessCatalog = { datasets: [{ id: 'hr.turnover', name: 'Turnover' }], artifacts: [{ id: '3c7c2b1e-2222-4d4d-8b8b-000000000010', name: 'Turnover dashboard', kind: 'dashboard' }],
  sources: [{ alias: 'ezhr-prd', name: 'ezHR production' }] };
const hrGroup: AdminGroup = { id: groupId, name: 'HR analysts', description: null, role: 'reportCreator', enabled: true,
  members: [{ userId: analyst.id, loginName: 'hr.analyst', displayName: 'HR Analyst' }], datasets: [{ datasetId: 'hr.turnover', canRead: true, canQuery: true }], artifacts: [], sources: [] };

function mockClient(overrides: Record<string, unknown> = {}) {
  return {
    listUsers: vi.fn().mockResolvedValue([admin, viewer, analyst]),
    listGroups: vi.fn().mockResolvedValue([hrGroup]),
    createGroup: vi.fn().mockImplementation(async (request: Record<string, unknown>) => ({ ...hrGroup, ...request, id: '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c99', members: [] })),
    updateGroup: vi.fn().mockImplementation(async (id: string, request: Record<string, unknown>) => ({ ...hrGroup, ...request, id })),
    deleteGroup: vi.fn().mockResolvedValue(undefined),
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

  it('keeps a shared account read-only but still lets the admin change its role here', async () => {
    const shared: AdminUser = { ...viewer, accountShared: true };
    const client = mockClient({ listUsers: vi.fn().mockResolvedValue([admin, shared, analyst]), updateUser: vi.fn().mockImplementation(async (id: string, request: Record<string, unknown>) => ({ ...shared, ...request, id })) });
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    const item = await screen.findByRole('button', { name: /HR Viewer/ });
    expect(within(item).getByText('Shared account')).toBeTruthy();
    fireEvent.click(item);
    expect(screen.getByText(/also used in another workspace/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset password' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Unlock' })).toBeNull();
    const name = screen.getByLabelText('Display name') as HTMLInputElement;
    expect(name.readOnly).toBe(true);
    expect(name.getAttribute('aria-describedby')).toBe('drp-user-shared');
    expect((screen.getByLabelText('Email') as HTMLInputElement).readOnly).toBe(true);
    await pickOption('Role', 'Report Creator');
    fireEvent.click(screen.getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(client.updateUser).toHaveBeenCalledWith(viewerId, expect.objectContaining({ role: 'reportCreator', displayName: 'HR Viewer' })));
  });

  it('shows the server refusal for a shared account', async () => {
    const client = mockClient({ resetUserPassword: vi.fn().mockRejectedValue(new ReportingError(409, 'account_shared', 'This account is also used in another workspace. Only a DRP platform administrator can change its password, lock, name or e-mail.', 'corr-1')) });
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('button', { name: /HR Viewer/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    expect(await screen.findByText(/Only a DRP platform administrator/)).toBeTruthy();
  });

  it('adds an existing account by exact login and selects it', async () => {
    const existing: AdminUser = { ...viewer, id: '6b0f1a3e-1111-4c4c-9a9a-000000000005', loginName: 'other.person', displayName: 'Other Person', locked: false, accountShared: true };
    const client = mockClient({ addExistingUser: vi.fn().mockResolvedValue(existing) });
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add existing account' }));
    const add = screen.getByRole('button', { name: 'Add to workspace' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Exact login name'), { target: { value: 'x' } });
    expect(add.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Exact login name'), { target: { value: 'other.person' } });
    fireEvent.click(add);
    expect(await screen.findByText(/Added Other Person to this workspace as a Viewer/)).toBeTruthy();
    expect(client.addExistingUser).toHaveBeenCalledWith({ loginName: 'other.person' });
    expect(screen.getByRole('heading', { name: 'Other Person' })).toBeTruthy();
  });

  it('shows why an existing account could not be added', async () => {
    const client = mockClient({ addExistingUser: vi.fn().mockRejectedValue(new ReportingError(404, 'account_not_found', 'No DRP account has this login name. Check the spelling, or create a new user instead.')) });
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add existing account' }));
    fireEvent.change(screen.getByLabelText('Exact login name'), { target: { value: 'nobody.here' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to workspace' }));
    expect(await screen.findByText(/No DRP account has this login name/)).toBeTruthy();
  });

  it('stops administrators from disabling themselves', async () => {
    render(<UserAccessManager client={mockClient()} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('button', { name: /DRP Administrator/ }));
    expect((screen.getByRole('checkbox', { name: /Can sign in/ }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('combobox', { name: 'Role' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sets a preset role and sends the matching rights', async () => {
    const client = mockClient();
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('button', { name: /HR Viewer/ }));
    expect(selectedValue('Role')).toBe('viewer');
    await pickOption('Role', { value: 'dataEngineer' });
    fireEvent.click(screen.getByRole('checkbox', { name: /All data sources/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save access' })); });
    expect(client.updateUser).toHaveBeenCalledWith(viewerId, expect.objectContaining({
      role: 'dataEngineer', isAdmin: false, canCreateReports: true, author: { discover: true, manage: true, publish: true, manageSources: true } }));
  });

  it('shows access that comes from groups next to the person', async () => {
    render(<UserAccessManager client={mockClient()} currentUserId={adminId} />);
    const item = await screen.findByRole('button', { name: /HR Analyst/ });
    expect(within(item).getByText('1 group')).toBeTruthy();
    fireEvent.click(item);
    const section = screen.getByRole('region', { name: 'Access from groups' });
    expect(within(section).getByText('HR analysts · Report Creator')).toBeTruthy();
    expect(within(section).getByText('creates reports and dashboards')).toBeTruthy();
    expect(within(section).getByText('Datasets: Turnover')).toBeTruthy();
  });

  it('creates a group with a role, members and a data source', async () => {
    const client = mockClient();
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Groups' }));
    expect(await screen.findByRole('button', { name: /HR analysts/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '+ New group' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Finance ' } });
    await pickOption('Group role', { value: 'dataEngineer' });
    fireEvent.click(screen.getByRole('checkbox', { name: /HR Viewer/ }));
    await pickOption('ezHR production: access', { value: 'use' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create group' })); });
    expect(client.createGroup).toHaveBeenCalledWith({ name: 'Finance', description: '', role: 'dataEngineer', enabled: true, memberIds: [viewerId], datasets: [], artifacts: [], sources: [{ alias: 'ezhr-prd', access: 'use' }] });
    expect(await screen.findByText(/Saved Finance/)).toBeTruthy();
    await waitFor(() => expect(client.listUsers).toHaveBeenCalledTimes(2));
  });

  it('deletes a group only after confirming, and shows a refused change', async () => {
    const updateGroup = vi.fn().mockRejectedValue(new ReportingError(409, 'cannot_lock_out_self', 'You cannot remove your own administrator rights, directly or through a group.'));
    const client = mockClient({ updateGroup });
    render(<UserAccessManager client={client} currentUserId={adminId} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Groups' }));
    fireEvent.click(await screen.findByRole('button', { name: /HR analysts/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /HR Analyst/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save group' })); });
    expect((await screen.findByRole('alert')).textContent).toContain('administrator rights');
    fireEvent.click(screen.getByRole('button', { name: 'Delete group' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Delete group' });
    expect(confirm.textContent).toContain('1 member loses');
    expect(client.deleteGroup).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' })); });
    expect(client.deleteGroup).toHaveBeenCalledWith(groupId);
    expect(await screen.findByText(/Deleted HR analysts/)).toBeTruthy();
  });

  it('moves between the People and Groups tabs with the arrow keys', async () => {
    render(<UserAccessManager client={mockClient()} currentUserId={adminId} />);
    const people = await screen.findByRole('tab', { name: 'People' });
    fireEvent.keyDown(people, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Groups' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Groups' }));
  });

  it('shows the server message when the caller is not an administrator', async () => {
    const client = mockClient({ listUsers: vi.fn().mockRejectedValue(new ReportingError(403, 'forbidden', 'Only workspace administrators can manage users.')) });
    render(<UserAccessManager client={client} />);
    await waitFor(() => expect(screen.getByText(/Only workspace administrators/)).toBeTruthy());
  });
});

describe('UserAccessManager in Vietnamese', () => {
  it('shows the screen, the groups tab and the access grants in Vietnamese', async () => {
    render(<LocaleProvider locale="vi"><UserAccessManager client={mockClient()} currentUserId={adminId} /></LocaleProvider>);
    expect(await screen.findByRole('heading', { level: 1, name: 'Người dùng và quyền truy cập' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Thêm người dùng' })).toBeTruthy();
    const viewerItem = screen.getByRole('button', { name: /HR Viewer/ });
    expect(within(viewerItem).getByText('Bị khóa')).toBeTruthy();
    expect(within(viewerItem).getByText('Người xem')).toBeTruthy();
    fireEvent.click(viewerItem);
    expect(screen.getByRole('button', { name: 'Lưu quyền' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cấp quyền mọi dataset' })).toBeTruthy();
    expect(screen.getByLabelText('Turnover dashboard: mở')).toBeTruthy();
    expect(screen.getByText(/hr\.viewer · chưa đăng nhập lần nào/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Nhóm' }));
    expect(await screen.findByRole('button', { name: '+ Nhóm mới' })).toBeTruthy();
    const group = screen.getByRole('button', { name: /HR analysts/ });
    expect(within(group).getByText('1 thành viên')).toBeTruthy();
    expect(within(group).getByText('Người tạo báo cáo')).toBeTruthy();
  });

  it('shows a known server error code as the Vietnamese sentence', async () => {
    const client = mockClient({ updateUser: vi.fn().mockRejectedValue(new ReportingError(409, 'last_admin', 'A workspace needs at least one administrator.')) });
    render(<LocaleProvider locale="vi"><UserAccessManager client={client} currentUserId={adminId} /></LocaleProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /HR Viewer/ }));
    fireEvent.change(screen.getByLabelText('Tên hiển thị'), { target: { value: 'HR Viewer 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu quyền' }));
    expect(await screen.findByText(commonMessages.vi['code.last_admin']!)).toBeTruthy();
  });

  it('gives every admin catalog a Vietnamese entry with the same placeholders', () => {
    const marks = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort().join();
    for (const catalog of [userAccessManagerMessages, groupManagerMessages, accessGrantsMessages, rolesMessages, apiClientManagerMessages, platformManagerMessages] as unknown as MessageCatalog[]) {
      const vi = catalog.vi as Record<string, string | undefined>;
      for (const [key, english] of Object.entries(catalog.en)) {
        const text = vi[key] ?? vi[key.replace(/_one$/, '_other')];
        expect(text, `${catalog.namespace}.${key}`).toBeTruthy();
        const source = key.endsWith('_one') ? catalog.en[key.replace(/_one$/, '_other')] ?? english : english;
        expect(marks(text!), `${catalog.namespace}.${key}`).toBe(marks(source));
      }
      for (const key of Object.keys(vi)) expect(key in catalog.en, `${catalog.namespace}.${key}`).toBe(true);
    }
  });
});
