// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { ApprovedViewDependants, DataSourceDetails, DataSourceSummary } from '@drp/contracts';
import { DataSourceManager } from './data-source-manager';
import { LocaleProvider } from './i18n/core';

afterEach(cleanup);
const salesId = '771fd594-30ba-45d2-b25f-f8b57c7d0cba';
const headcountId = '771fd594-30ba-45d2-b25f-f8b57c7d0cbc';
const sales: DataSourceSummary = {
  alias: 'sales-primary', kind: 'sqlServer', serverName: 'sql.internal', databaseName: 'SalesDW', enabled: true, credential: 'configured', excelImportConfigured: false,
  approvedViewCount: 2, datasetCount: 1, displayName: 'Sales warehouse', description: null, lastTest: null, yourAccess: 'manage'
};
const details: DataSourceDetails = {
  source: sales,
  views: [
    { id: salesId, name: 'Approved sales', schemaName: 'reporting', objectName: 'v_sales', objectType: 'view', origin: 'view', datasets: [
      { datasetId: 'sales.curated', name: 'Curated sales', status: 'Published', publishedVersion: 2, draftId: '027007d1-0c5e-4ad2-8bfa-f4c991821aa4' },
    ] },
    { id: headcountId, name: 'Headcount', schemaName: 'rpt', objectName: 'usp_Headcount', objectType: 'procedure', origin: 'view', datasets: [] },
  ],
};
const unused: ApprovedViewDependants = { datasets: [], excelSnapshotCount: 0 };
const used: ApprovedViewDependants = {
  datasets: [{ datasetId: 'sales.curated', name: 'Curated sales', published: true }, { datasetId: 'sales.next', name: 'Next quarter', published: false }],
  excelSnapshotCount: 2,
};
const unavailable = () => new ReportingError(503, 'metadata_unavailable', 'Reporting metadata is unavailable.');
const raced = () => new ReportingError(409, 'approved_view_in_use', 'A dataset uses this object.');

function mockClient(overrides: Record<string, unknown> = {}) {
  return {
    listDataSources: vi.fn().mockResolvedValue([sales]),
    listSourceSecretReferences: vi.fn().mockRejectedValue(new ReportingError(404, 'not_found', 'Resource not found.')),
    getDataSource: vi.fn().mockResolvedValue(details),
    getApprovedView: vi.fn().mockResolvedValue({ id: headcountId, name: 'Headcount', fields: [], parameters: [
      { name: '@AsOfDate', dataType: 'date', value: '2026-11-19' }, { name: '@MinLevel', dataType: 'integer', value: '2' },
    ] }),
    approvedViewDependants: vi.fn().mockImplementation(async (_alias: string, id: string) => id === salesId ? used : unused),
    updateApprovedView: vi.fn().mockImplementation(async (_alias: string, id: string, request: { name: string }) => ({ id, name: request.name })),
    deleteApprovedView: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as ReportingClient;
}

async function openObjects(client = mockClient(), locale?: 'vi') {
  const ui = <DataSourceManager client={client} />;
  render(locale ? <LocaleProvider locale={locale}>{ui}</LocaleProvider> : ui);
  fireEvent.click(await screen.findByRole('button', { name: /Sales warehouse/ }));
  fireEvent.click(await screen.findByRole('tab', { name: locale ? /Đối tượng/ : /Objects/ }));
  return client;
}

describe('Editing and removing approved objects (ADR-035)', () => {
  it('renames an object in place, starting on the name field and returning focus to the trigger', async () => {
    const client = await openObjects();
    const trigger = screen.getByRole('button', { name: 'Edit Approved sales' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Edit Approved sales' });
    const name = within(dialog).getByLabelText('Display name') as HTMLInputElement;
    expect(document.activeElement).toBe(name);
    expect(within(dialog).getByText('reporting.v_sales')).toBeTruthy();
    expect(within(dialog).queryByRole('group', { name: 'Parameter values' })).toBeNull();
    expect(client.approvedViewDependants).not.toHaveBeenCalled();
    const save = within(dialog).getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(name, { target: { value: '   ' } });
    expect(save.disabled).toBe(true);
    expect(within(dialog).getByText('Enter a display name.')).toBeTruthy();
    fireEvent.change(name, { target: { value: ' Sales lines ' } });
    await act(async () => { fireEvent.click(save); });
    expect(client.updateApprovedView).toHaveBeenCalledWith('sales-primary', salesId, { name: 'Sales lines' });
    expect(await screen.findByText('Approved sales is now called Sales lines.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: 'Sales lines' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Sales lines' }));
  });

  it("changes a procedure's parameter values while no dataset uses it", async () => {
    const client = await openObjects();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Headcount' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Headcount' });
    expect(within(dialog).getByText('Checking the parameter values…')).toBeTruthy();
    const level = await within(dialog).findByLabelText(/@MinLevel/) as HTMLInputElement;
    expect(client.approvedViewDependants).toHaveBeenCalledWith('sales-primary', headcountId, expect.any(AbortSignal));
    expect(level.value).toBe('2');
    expect(within(dialog).getByText(/No dataset uses this object yet/)).toBeTruthy();
    fireEvent.change(level, { target: { value: ' 3 ' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' })); });
    expect(client.updateApprovedView).toHaveBeenCalledWith('sales-primary', headcountId, {
      name: 'Headcount', parameters: [{ name: '@AsOfDate', value: '2026-11-19' }, { name: '@MinLevel', value: '3' }],
    });
    expect(await screen.findByText('Changes to Headcount are saved.')).toBeTruthy();
  });

  it('lets a text value be cleared while dates and numbers stay required', async () => {
    const client = await openObjects(mockClient({ getApprovedView: vi.fn().mockResolvedValue({ id: headcountId, name: 'Headcount', fields: [], parameters: [
      { name: '@EmployeeIds', dataType: 'string', value: '800000' }, { name: '@MinLevel', dataType: 'integer', value: '2' },
    ] }) }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Headcount' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Headcount' });
    const ids = await within(dialog).findByLabelText(/@EmployeeIds/) as HTMLInputElement;
    expect(within(dialog).getByText('Text, can be empty')).toBeTruthy();
    const save = within(dialog).getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;
    fireEvent.change(within(dialog).getByLabelText(/@MinLevel/), { target: { value: ' ' } });
    expect(save.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/@MinLevel/), { target: { value: '2' } });
    fireEvent.change(ids, { target: { value: '' } });
    expect(save.disabled).toBe(false);
    await act(async () => { fireEvent.click(save); });
    expect(client.updateApprovedView).toHaveBeenCalledWith('sales-primary', headcountId, {
      name: 'Headcount', parameters: [{ name: '@EmployeeIds', value: '' }, { name: '@MinLevel', value: '2' }],
    });
  });

  it('shows the parameter values read-only, and says why, once a dataset uses the procedure', async () => {
    const client = await openObjects(mockClient({ approvedViewDependants: vi.fn().mockResolvedValue({ datasets: [{ datasetId: 'hr.headcount', name: 'Headcount', published: false }], excelSnapshotCount: 0 }) }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Headcount' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Headcount' });
    expect(await within(dialog).findByText('A dataset uses this object, so its parameter values cannot change.')).toBeTruthy();
    expect(within(dialog).queryByLabelText(/@MinLevel/)).toBeNull();
    expect(within(dialog).getByText('@MinLevel').closest('div')!.textContent).toBe('@MinLevel2');
    fireEvent.change(within(dialog).getByLabelText('Display name'), { target: { value: 'Headcount by level' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' })); });
    expect(client.updateApprovedView).toHaveBeenCalledWith('sales-primary', headcountId, { name: 'Headcount by level' });
  });

  it('locks the parameters when the server answers that a dataset started using the object', async () => {
    const updateApprovedView = vi.fn().mockRejectedValueOnce(raced()).mockImplementation(async (_alias: string, id: string, request: { name: string }) => ({ id, name: request.name }));
    const client = await openObjects(mockClient({ updateApprovedView }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Headcount' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(await within(dialog).findByLabelText(/@MinLevel/), { target: { value: '5' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' })); });
    expect(within(dialog).getByText('A dataset uses this object, so its parameter values cannot change.')).toBeTruthy();
    expect(within(dialog).getByText(/A dataset started using it/)).toBeTruthy();
    expect(within(dialog).queryByLabelText(/@MinLevel/)).toBeNull();
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect((within(dialog).getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(true);
    expect(client.updateApprovedView).toHaveBeenCalledTimes(1);
  });

  it('keeps the edit dialog open on an error, retries, and closes with Escape', async () => {
    const updateApprovedView = vi.fn().mockRejectedValueOnce(unavailable()).mockImplementation(async (_alias: string, id: string, request: { name: string }) => ({ id, name: request.name }));
    await openObjects(mockClient({ updateApprovedView }));
    const trigger = screen.getByRole('button', { name: 'Edit Approved sales' });
    trigger.focus(); fireEvent.click(trigger);
    let dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Display name'), { target: { value: 'Sales' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' })); });
    expect((await within(dialog).findByRole('alert')).textContent).toContain('temporarily unavailable');
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' })); });
    expect(updateApprovedView).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Approved sales is now called Sales.')).toBeTruthy();
  });

  it('removes an object no dataset uses after a confirmation that names it', async () => {
    const client = await openObjects();
    const trigger = screen.getByRole('button', { name: 'Remove Headcount' });
    trigger.focus(); fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Remove Headcount?' });
    expect(within(dialog).getByText('Checking whether any dataset uses it…')).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await within(dialog).findByText(/Headcount \(rpt\.usp_Headcount\) is removed from this source.*cannot be undone/)).toBeTruthy();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Remove object' })); });
    expect(client.deleteApprovedView).toHaveBeenCalledWith('sales-primary', headcountId);
    expect(await screen.findByText('Headcount is removed from this source.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Headcount' })).toBeNull();
    expect(screen.getByRole('tab', { name: /Objects/ }).textContent).toBe('Objects1');
    expect(document.activeElement?.classList.contains('drp-source-objects')).toBe(true);
  });

  it('does not offer removal while datasets use the object, and names them', async () => {
    const client = await openObjects();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Approved sales' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove Approved sales?' });
    expect(await within(dialog).findByText('Approved sales cannot be removed because it is in use.')).toBeTruthy();
    expect(within(dialog).getByText('2 datasets use it:')).toBeTruthy();
    const items = within(dialog).getAllByRole('listitem').map(item => item.textContent);
    expect(items).toEqual(['Curated sales sales.curated · Published', 'Next quarter sales.next · Not published']);
    expect(within(dialog).getByText('2 Excel snapshots were imported into it.')).toBeTruthy();
    expect(within(dialog).getByText('Delete the datasets that use it first, then remove this object.')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Remove object' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.deleteApprovedView).not.toHaveBeenCalled();
  });

  it('shows the same answer when the server refuses because a dataset started using it', async () => {
    const approvedViewDependants = vi.fn().mockResolvedValueOnce(unused).mockResolvedValue({ datasets: [{ datasetId: 'hr.headcount', name: 'Headcount report data', published: false }], excelSnapshotCount: 0 });
    await openObjects(mockClient({ approvedViewDependants, deleteApprovedView: vi.fn().mockRejectedValue(raced()) }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Headcount' }));
    const dialog = screen.getByRole('dialog');
    const remove = await within(dialog).findByRole('button', { name: 'Remove object' });
    await act(async () => { fireEvent.click(remove); });
    expect(await within(dialog).findByText('Headcount cannot be removed because it is in use.')).toBeTruthy();
    expect(await within(dialog).findByText('Headcount report data')).toBeTruthy();
    expect(within(dialog).getByText('1 dataset uses it:')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Remove object' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Headcount' })).toBeTruthy();
  });

  it('keeps the remove dialog open on errors and retries both the check and the removal', async () => {
    const approvedViewDependants = vi.fn().mockRejectedValueOnce(unavailable()).mockResolvedValue(unused);
    const deleteApprovedView = vi.fn().mockRejectedValueOnce(unavailable()).mockResolvedValue(undefined);
    await openObjects(mockClient({ approvedViewDependants, deleteApprovedView }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Headcount' }));
    const dialog = screen.getByRole('dialog');
    expect((await within(dialog).findByRole('alert')).textContent).toContain('temporarily unavailable');
    expect((within(dialog).getByRole('button', { name: 'Remove object' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect((within(dialog).getByRole('button', { name: 'Remove object' }) as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Remove object' })); });
    expect((await within(dialog).findByRole('alert')).textContent).toContain('temporarily unavailable');
    expect(screen.getByRole('dialog')).toBe(dialog);
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' })); });
    expect(deleteApprovedView).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('Headcount is removed from this source.')).toBeTruthy();
  });

  it('offers neither action to someone who may only use the source', async () => {
    const useOnly = { ...sales, yourAccess: 'use' as const };
    await openObjects(mockClient({ listDataSources: vi.fn().mockResolvedValue([useOnly]), getDataSource: vi.fn().mockResolvedValue({ ...details, source: useOnly }) }));
    expect(screen.getByRole('region', { name: 'Headcount' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
  });

  it('explains a blocked removal in Vietnamese', async () => {
    await openObjects(mockClient(), 'vi');
    expect(screen.getByRole('button', { name: 'Sửa Approved sales' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Gỡ Approved sales' }));
    const dialog = screen.getByRole('dialog', { name: 'Gỡ Approved sales?' });
    expect(await within(dialog).findByText('Không gỡ được Approved sales vì đối tượng đang được dùng.')).toBeTruthy();
    expect(within(dialog).getByText('2 dataset đang dùng đối tượng này:')).toBeTruthy();
    expect(within(dialog).getByText('Hãy xóa các dataset đang dùng đối tượng này trước, rồi gỡ đối tượng.')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Đóng' })).toBeTruthy();
  });
});
