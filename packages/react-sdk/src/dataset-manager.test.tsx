// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeMenu, openMultiSelect, pickOption, selectTrigger, selectedValue } from './ui/test-utils';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { AdminApiClient, AdminGroup, AdminGroupWrite, AdminUpdateApiClientRequest, AdminUpdateUserRequest, AdminUser, ApprovedViewDetails, DatasetDraftResponse, DatasetDraftWrite, ExcelImportPreviewResponse, ExcelImportResponse } from '@drp/contracts';
import { DatasetManager } from './dataset-manager';
import { LocaleProvider } from './i18n/core';

afterEach(cleanup);
const viewId = '36d0705d-5a1e-4b55-bb83-27cc49502001';
const draftId = '36d0705d-5a1e-4b55-bb83-27cc49502002';
const view: ApprovedViewDetails = { id: viewId, name: 'Approved sales', fields: [{ id: 'c1', label: 'Region', dataType: 'string', nullable: false }, { id: 'c2', label: 'Revenue', dataType: 'decimal', nullable: true }] };
const savedDraft: DatasetDraftWrite = { datasetId: 'sales.orders', approvedViewId: viewId, name: 'Saved dataset', description: 'Reviewed sales.', grain: 'One row per order.', fields: [{ sourceFieldId: 'c1', id: 'region', label: 'Region', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true }, { sourceFieldId: 'c2', id: 'revenue', label: 'Revenue', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true }] };
function response(draft: DatasetDraftWrite, revision = 1, status: DatasetDraftResponse['status'] = 'Draft'): DatasetDraftResponse { return { id: draftId, revision, status, publishedVersion: status === 'Published' ? 1 : null, draft }; }
function mockClient(overrides: Record<string, unknown> = {}) {
  let latest = response(savedDraft);
  return {
    listApprovedViews: vi.fn().mockResolvedValue([{ id: viewId, name: view.name }]),
    listDatasetDrafts: vi.fn().mockResolvedValue([]),
    getApprovedView: vi.fn().mockResolvedValue(view),
    previewExcelImport: vi.fn().mockResolvedValue({ sha256: 'a'.repeat(64), sheets: ['Orders'], sheetName: null, headerRow: 1, rowCount: null, fields: [], sampleRows: [] } satisfies ExcelImportPreviewResponse),
    importExcelSnapshot: vi.fn().mockResolvedValue({
      snapshotId: '36d0705d-5a1e-4b55-bb83-27cc49502003', snapshotVersion: 1, sha256: 'a'.repeat(64), schemaHash: 'b'.repeat(64), rowCount: 2,
      sheetName: 'Orders', importedAt: '2026-01-01T00:00:00Z',
      approvedView: { id: '36d0705d-5a1e-4b55-bb83-27cc49502003', name: 'Excel import: Orders', fields: [{ id: 'c1', label: 'Product', dataType: 'string', nullable: false }, { id: 'c2', label: 'Amount', dataType: 'decimal', nullable: false }] },
    } satisfies ExcelImportResponse),
    getDatasetDraft: vi.fn().mockImplementation(async () => latest),
    createDatasetDraft: vi.fn().mockImplementation(async (draft: DatasetDraftWrite) => { latest = response(draft); return latest; }),
    saveDatasetDraft: vi.fn().mockImplementation(async (_id: string, revision: number, draft: DatasetDraftWrite) => { latest = response(draft, revision + 1); return latest; }),
    validateDatasetDraft: vi.fn().mockImplementation(async (_id: string, revision: number) => { latest = response(latest.draft, revision + 1, 'Validated'); return latest; }),
    publishDatasetDraft: vi.fn().mockImplementation(async (_id: string, revision: number) => { latest = response(latest.draft, revision + 1, 'Published'); return latest; }),
    ...overrides,
  } as unknown as ReportingClient;
}
async function chooseApprovedView() {
  await screen.findByLabelText('Approved source object');
  await pickOption('Approved source object', { value: viewId });
  await screen.findByLabelText('Dataset ID');
}
function button(name: string): HTMLButtonElement { return screen.getByRole('button', { name }) as HTMLButtonElement; }

describe('DatasetManager', () => {
  it('saves an incomplete name and field selection without enabling validation', async () => {
    const client = mockClient();
    render(<DatasetManager client={client} />);
    await chooseApprovedView();
    fireEvent.change(screen.getByLabelText('Dataset ID'), { target: { value: 'sales.incomplete' } });
    fireEvent.change(screen.getByLabelText('Dataset name'), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Include Region'));
    fireEvent.click(screen.getByLabelText('Include Revenue'));
    expect(button('Save dataset draft').disabled).toBe(false);
    fireEvent.click(button('Save dataset draft'));
    await waitFor(() => expect(client.createDatasetDraft).toHaveBeenCalledTimes(1));
    expect(vi.mocked(client.createDatasetDraft).mock.calls[0]![0]).toMatchObject({ name: '', fields: [] });
    expect(button('Validate dataset').disabled).toBe(true);
  });

  it('saves an incomplete grain, requires a saved validation, then publishes an immutable version', async () => {
    const client = mockClient(); const onPublished = vi.fn();
    render(<DatasetManager client={client} onPublished={onPublished} />);
    await chooseApprovedView();
    fireEvent.change(screen.getByLabelText('Dataset ID'), { target: { value: 'sales.orders' } });
    expect(button('Save dataset draft').disabled).toBe(false);
    expect(button('Validate dataset').disabled).toBe(true);
    fireEvent.click(button('Save dataset draft'));
    await waitFor(() => expect(client.createDatasetDraft).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getAllByText('Draft · Revision 1').length).toBeGreaterThan(0));
    expect(vi.mocked(client.createDatasetDraft).mock.calls[0]![0].grain).toBe('');
    fireEvent.change(screen.getByLabelText('Business grain'), { target: { value: 'One row per order.' } });
    expect(button('Validate dataset').disabled).toBe(true);
    fireEvent.click(button('Save dataset draft'));
    await waitFor(() => expect(button('Validate dataset').disabled).toBe(false));
    fireEvent.click(button('Validate dataset'));
    await waitFor(() => expect(button('Publish dataset').disabled).toBe(false));
    expect(client.validateDatasetDraft).toHaveBeenCalledWith(draftId, 2, expect.any(AbortSignal));
    fireEvent.click(button('Publish dataset'));
    await waitFor(() => expect(onPublished).toHaveBeenCalledWith('sales.orders', 1));
    expect(client.publishDatasetDraft).toHaveBeenCalledWith(draftId, 3, expect.any(AbortSignal));
    expect((screen.getByLabelText('Dataset name') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText('Published v1 is immutable.')).toBeTruthy();
    fireEvent.click(button('Create next version'));
    expect((screen.getByLabelText('Dataset name') as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByLabelText('Dataset ID') as HTMLInputElement).value).toBe('sales.orders');
    expect(button('Publish dataset').disabled).toBe(true);
  });

  it('shows server inferred types and limits nonnumeric fields to counts', async () => {
    render(<DatasetManager client={mockClient()} />);
    await chooseApprovedView();
    expect(screen.getByText('decimal · Nullable')).toBeTruthy();
    // Text fields can be counted, or counted once per distinct value (ADR-019).
    const regionItems = await openMultiSelect('Allowed calculations for Region');
    expect(regionItems.map(item => item.textContent)).toEqual(['Count', 'Distinct count']);
    fireEvent.click(regionItems[1]);
    await closeMenu('Allowed calculations for Region');
    expect(screen.getByRole('button', { name: 'Allowed calculations for Region' }).textContent).toContain('Distinct count');
    expect(screen.queryByLabelText('Connection string')).toBeNull();
    expect(screen.queryByLabelText('SQL')).toBeNull();
  });

  it('previews XLSX sheets, reviews inferred types, and selects the imported snapshot for dataset authoring', async () => {
    const client = mockClient();
    const preview: ExcelImportPreviewResponse = {
      sha256: 'a'.repeat(64), sheets: ['Orders'], sheetName: 'Orders', headerRow: 1, rowCount: 2,
      fields: [{ id: 'c1', label: 'Product', dataType: 'string', nullable: false }, { id: 'c2', label: 'Amount', dataType: 'decimal', nullable: false }],
      sampleRows: [['Widget', '12.5']],
    };
    vi.mocked(client.previewExcelImport).mockReset()
      .mockResolvedValueOnce({ sha256: 'a'.repeat(64), sheets: ['Orders'], sheetName: null, headerRow: 1, rowCount: null, fields: [], sampleRows: [] })
      .mockResolvedValueOnce(preview);
    render(<DatasetManager client={client} />);
    const file = new File(['workbook'], 'orders.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.click(await screen.findByRole('button', { name: 'Import an Excel workbook instead' }));
    await screen.findByLabelText('Approved SQL source');
    await pickOption('Approved SQL source', { value: viewId });
    fireEvent.change(screen.getByLabelText('Workbook (.xlsx)'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect workbook' }));
    await screen.findByLabelText('Worksheet');
    expect(client.previewExcelImport).toHaveBeenNthCalledWith(1, viewId, file, '', 1, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: 'Preview selected sheet' }));
    await screen.findByRole('heading', { name: 'Schema review' });
    await waitFor(() => expect(client.previewExcelImport).toHaveBeenCalledTimes(2));
    await pickOption(selectTrigger('Data type for Amount'), { value: 'string' });
    fireEvent.click(screen.getByRole('button', { name: 'Import snapshot' }));
    await waitFor(() => expect(client.importExcelSnapshot).toHaveBeenCalledTimes(1));
    expect(vi.mocked(client.importExcelSnapshot).mock.calls[0]).toEqual([
      viewId, file, 'Orders', 1, 'a'.repeat(64),
      [{ sourceFieldId: 'c1', dataType: 'string' }, { sourceFieldId: 'c2', dataType: 'string' }], expect.any(AbortSignal),
    ]);
    await waitFor(() => expect(selectedValue('Approved source object')).toBe('36d0705d-5a1e-4b55-bb83-27cc49502003'));
    // The selected view shows its name in the select (the list itself is only rendered when open).
    expect(screen.getAllByText('Excel import: Orders').length).toBeGreaterThan(0);
  });

  it('prevents switching datasets while an Excel snapshot is being materialized', async () => {
    let finishImport!: (result: ExcelImportResponse) => void;
    const imported: ExcelImportResponse = {
      snapshotId: '36d0705d-5a1e-4b55-bb83-27cc49502003', snapshotVersion: 1, sha256: 'a'.repeat(64), schemaHash: 'b'.repeat(64), rowCount: 2,
      sheetName: 'Orders', importedAt: '2026-01-01T00:00:00Z',
      approvedView: { id: '36d0705d-5a1e-4b55-bb83-27cc49502003', name: 'Excel import: Orders', fields: [{ id: 'c1', label: 'Product', dataType: 'string', nullable: false }] },
    };
    const client = mockClient({ importExcelSnapshot: vi.fn().mockReturnValue(new Promise<ExcelImportResponse>(resolve => { finishImport = resolve; })) });
    const preview: ExcelImportPreviewResponse = {
      sha256: 'a'.repeat(64), sheets: ['Orders'], sheetName: 'Orders', headerRow: 1, rowCount: 2,
      fields: [{ id: 'c1', label: 'Product', dataType: 'string', nullable: false }], sampleRows: [['Widget']],
    };
    vi.mocked(client.previewExcelImport).mockReset()
      .mockResolvedValueOnce({ sha256: 'a'.repeat(64), sheets: ['Orders'], sheetName: null, headerRow: 1, rowCount: null, fields: [], sampleRows: [] })
      .mockResolvedValueOnce(preview);
    render(<DatasetManager client={client} />);
    const file = new File(['workbook'], 'orders.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.click(await screen.findByRole('button', { name: 'Import an Excel workbook instead' }));
    await screen.findByLabelText('Approved SQL source');
    await pickOption('Approved SQL source', { value: viewId });
    fireEvent.change(screen.getByLabelText('Workbook (.xlsx)'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect workbook' }));
    await screen.findByLabelText('Worksheet');
    fireEvent.click(screen.getByRole('button', { name: 'Preview selected sheet' }));
    await screen.findByRole('heading', { name: 'Schema review' });
    fireEvent.click(screen.getByRole('button', { name: 'Import snapshot' }));
    await screen.findByText('Materializing the tenant snapshot…');
    expect(button('+ New dataset').disabled).toBe(true);
    expect((screen.getByLabelText('Approved source object') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => finishImport(imported));
    await waitFor(() => expect(button('+ New dataset').disabled).toBe(false));
    expect(selectedValue('Approved source object')).toBe(imported.approvedView.id);
  });

  it('does not expose an editor when Data Engineer access is denied and allows retry', async () => {
    const client = mockClient({ listApprovedViews: vi.fn().mockRejectedValueOnce(new ReportingError(403, 'forbidden', 'Access denied.')).mockResolvedValue([]) });
    render(<DatasetManager client={client} />);
    expect(await screen.findByText('Dataset management access could not be verified')).toBeTruthy();
    expect(screen.queryByLabelText('Approved source object')).toBeNull();
    fireEvent.click(button('Try again'));
    expect(await screen.findByText('No approved source objects')).toBeTruthy();
  });

  it('clears metadata and ignores a stale discovery response when the authenticated client changes', async () => {
    let complete!: (value: ApprovedViewDetails) => void;
    const oldClient = mockClient({ getApprovedView: vi.fn().mockReturnValue(new Promise<ApprovedViewDetails>(resolve => { complete = resolve; })) });
    const rendered = render(<DatasetManager client={oldClient} />);
    await screen.findByLabelText('Approved source object');
    await pickOption('Approved source object', { value: viewId });
    expect(await screen.findByText('Discovering approved fields…')).toBeTruthy();
    rendered.rerender(<DatasetManager client={mockClient({ listApprovedViews: vi.fn().mockRejectedValue(new ReportingError(403, 'forbidden', 'Access denied.')) })} />);
    await screen.findByText('Dataset management access could not be verified');
    await act(async () => complete(view));
    expect(screen.queryByLabelText('Dataset ID')).toBeNull();
    expect(screen.queryByText('Revenue')).toBeNull();
  });

  it('does not duplicate a pending save and requires explicit reload after a revision conflict', async () => {
    const initial = response(savedDraft);
    const latest = response({ ...savedDraft, description: 'Changed by another engineer.' }, 2);
    let rejectSave!: (reason: unknown) => void;
    const saveDatasetDraft = vi.fn().mockReturnValue(new Promise<DatasetDraftResponse>((_resolve, reject) => { rejectSave = reject; }));
    const client = mockClient({ listDatasetDrafts: vi.fn().mockResolvedValue([initial]), getDatasetDraft: vi.fn().mockResolvedValueOnce(initial).mockResolvedValue(latest), saveDatasetDraft });
    render(<DatasetManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /Saved dataset/ }));
    await screen.findByLabelText('Description');
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Local change.' } });
    fireEvent.click(button('Save dataset draft')); fireEvent.click(button('Saving…'));
    expect(saveDatasetDraft).toHaveBeenCalledTimes(1);
    await act(async () => rejectSave(new ReportingError(409, 'revision_conflict', 'Draft changed.')));
    expect(await screen.findByRole('button', { name: 'Reload latest draft' })).toBeTruthy();
    expect(button('Save dataset draft').disabled).toBe(true);
    fireEvent.click(button('Reload latest draft'));
    await waitFor(() => expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('Changed by another engineer.'));
    expect(screen.getAllByText('Draft · Revision 2').length).toBeGreaterThan(0);
  });
});

describe('DatasetManager initial approved view (ADR-021)', () => {
  it('starts a new draft from the view chosen on the Data sources page', async () => {
    const client = mockClient();
    render(<DatasetManager client={client} initialApprovedViewId={viewId} />);
    await screen.findByLabelText('Dataset ID');
    expect(client.getApprovedView).toHaveBeenCalledWith(viewId, expect.any(AbortSignal));
    // A chosen source object is the whole path: the separate Excel import is not offered.
    expect(screen.queryByRole('button', { name: 'Import an Excel workbook instead' })).toBeNull();
    expect(screen.queryByLabelText('Approved SQL source')).toBeNull();
  });

  it('keeps Excel import folded until asked for', async () => {
    render(<DatasetManager client={mockClient()} />);
    const open = await screen.findByRole('button', { name: 'Import an Excel workbook instead' });
    expect(screen.queryByLabelText('Approved SQL source')).toBeNull();
    fireEvent.click(open);
    expect(await screen.findByLabelText('Approved SQL source')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide Excel import' }));
    expect(screen.queryByLabelText('Approved SQL source')).toBeNull();
  });

  it('ignores an initial view that is not approved for this workspace', async () => {
    const client = mockClient();
    render(<DatasetManager client={client} initialApprovedViewId="36d0705d-5a1e-4b55-bb83-27cc49509999" />);
    await screen.findByLabelText('Approved source object');
    expect(client.getApprovedView).not.toHaveBeenCalled();
  });
});

describe('DatasetManager list and field table', () => {
  const v1: DatasetDraftResponse = { id: '36d0705d-5a1e-4b55-bb83-27cc49502011', revision: 3, status: 'Published', publishedVersion: 1, draft: savedDraft };
  const v2: DatasetDraftResponse = { id: '36d0705d-5a1e-4b55-bb83-27cc49502012', revision: 3, status: 'Published', publishedVersion: 2, draft: { ...savedDraft, name: 'Sales orders' } };
  const working: DatasetDraftResponse = { id: '36d0705d-5a1e-4b55-bb83-27cc49502013', revision: 4, status: 'Draft', publishedVersion: null, draft: { ...savedDraft, name: 'Sales orders' } };
  const other: DatasetDraftResponse = { id: '36d0705d-5a1e-4b55-bb83-27cc49502014', revision: 1, status: 'Draft', publishedVersion: null, draft: { ...savedDraft, datasetId: 'hr.headcount', name: 'Headcount' } };

  it('lists one row per dataset with its published version and work in progress', async () => {
    const client = mockClient({ listDatasetDrafts: vi.fn().mockResolvedValue([v1, working, v2, other]) });
    render(<DatasetManager client={client} />);
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[1]!).getByText('Sales orders')).toBeTruthy();
    expect(within(rows[1]!).getByText('v2')).toBeTruthy();
    expect(within(rows[1]!).getByText('2 versions')).toBeTruthy();
    expect(within(rows[1]!).getByText('Draft · Revision 4')).toBeTruthy();
    expect(within(rows[0]!).getByText('Not published')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search datasets' }), { target: { value: 'head' } });
    expect(screen.getByText('1 of 2')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search datasets' }), { target: { value: '' } });
    await pickOption('Status', 'Published');
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Headcount/ })).toBeNull();
  });

  it('opens the work in progress, switches between versions and returns to the list', async () => {
    const client = mockClient({ listDatasetDrafts: vi.fn().mockResolvedValue([v1, working, v2]), getDatasetDraft: vi.fn().mockImplementation(async (id: string) => [v1, v2, working].find(item => item.id === id)) });
    render(<DatasetManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /Sales orders/ }));
    await screen.findByLabelText('Dataset ID');
    expect(client.getDatasetDraft).toHaveBeenLastCalledWith(working.id, expect.any(AbortSignal));
    const versions = screen.getByRole('group', { name: 'Versions of this dataset' });
    expect(within(versions).getAllByRole('button').map(item => item.textContent)).toEqual(['Draft', 'v2', 'v1']);
    fireEvent.click(within(versions).getByRole('button', { name: 'v1' }));
    await waitFor(() => expect(screen.getByText('Published v1 is immutable.')).toBeTruthy());
    expect((screen.getByLabelText('Dataset name') as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(button('Create next version'));
    expect(screen.getByRole('heading', { name: 'Saved dataset: next version' })).toBeTruthy();
    expect(screen.getByText('New version after v2')).toBeTruthy();
    // Leaving an unsaved next version asks first.
    fireEvent.click(button('← All datasets'));
    expect(screen.getByRole('alert').textContent).toContain('has unsaved changes');
    fireEvent.click(button('Keep editing'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Dataset ID')).toBeTruthy();
    fireEvent.click(button('← All datasets'));
    fireEvent.click(button('Discard changes'));
    expect(await screen.findByRole('table')).toBeTruthy();
  });

  it('leaves a saved draft without asking when nothing changed', async () => {
    const client = mockClient({ listDatasetDrafts: vi.fn().mockResolvedValue([working]), getDatasetDraft: vi.fn().mockResolvedValue(working) });
    render(<DatasetManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /Sales orders/ }));
    await screen.findByLabelText('Description');
    fireEvent.click(button('← All datasets'));
    expect(await screen.findByRole('table')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Sales orders/ }));
    fireEvent.change(await screen.findByLabelText('Description'), { target: { value: 'Changed.' } });
    fireEvent.click(button('+ New dataset'));
    expect(screen.getByRole('alert').textContent).toContain('Start a new dataset and lose them');
  });

  it('includes, clears and searches fields, and explains an invalid or duplicate field ID', async () => {
    render(<DatasetManager client={mockClient()} />);
    await chooseApprovedView();
    expect(screen.getByText(/2 of 2 included/)).toBeTruthy();
    fireEvent.click(button('Clear all'));
    expect(screen.getByText(/0 of 2 included/)).toBeTruthy();
    expect(screen.getAllByText('Not in the dataset')).toHaveLength(2);
    fireEvent.click(button('Include all'));
    expect(screen.getByText(/2 of 2 included/)).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search fields' }), { target: { value: 'reven' } });
    expect(screen.queryByLabelText('Include Region')).toBeNull();
    expect(screen.getByLabelText('Include Revenue')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search fields' }), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Field ID for Revenue'), { target: { value: 'Region' } });
    expect(screen.getAllByText('Used by another field.')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Field ID for Revenue'), { target: { value: '9revenue' } });
    expect(screen.getByText('Start with a letter; letters, digits, . _ or - only.')).toBeTruthy();
    expect(screen.getByLabelText('Field ID for Revenue').getAttribute('aria-invalid')).toBe('true');
  });

  it('lists everything publishing still needs, then says what to do next', async () => {
    render(<DatasetManager client={mockClient()} />);
    await chooseApprovedView();
    // Every required field is named at once, next to the buttons, not one at a time.
    expect(screen.getByRole('button', { name: 'Go to Dataset ID' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Go to Business grain' })).toBeTruthy();
    // The source's fields come in already ticked, so only these two are open.
    expect(screen.queryByRole('button', { name: 'Go to At least one field' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Dataset ID'), { target: { value: 'sales.orders' } });
    expect(screen.queryByRole('button', { name: 'Go to Dataset ID' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Business grain'), { target: { value: 'One row per order' } });
    // Nothing is missing any more, so the hint takes over and names the next step.
    expect(screen.getByText('Save your changes. You can save an incomplete draft.')).toBeTruthy();
    fireEvent.click(button('Save dataset draft'));
    expect(await screen.findByText('Saved. Validate the draft before publishing.')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Publishing steps' }).textContent).toContain('(done)');
  });

  it('marks the required fields and jumps to the one a person picks', async () => {
    render(<DatasetManager client={mockClient()} />);
    await chooseApprovedView();
    expect(screen.getByLabelText('Business grain').getAttribute('aria-required')).toBe('true');
    expect(screen.getAllByText('Required').length).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'Go to Business grain' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Business grain'));
  });

  it('shows the editor and the Excel import panel in Vietnamese inside a vi LocaleProvider', async () => {
    render(<LocaleProvider locale="vi"><DatasetManager client={mockClient()} /></LocaleProvider>);
    expect(await screen.findByRole('heading', { level: 1, name: 'Dataset' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Dataset mới' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Dataset mới' })).toBeTruthy();
    expect(screen.getByLabelText('Đối tượng nguồn đã duyệt')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Nhập từ file Excel' }));
    expect(await screen.findByRole('heading', { name: 'Nhập workbook .xlsx' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Kiểm tra workbook' })).toBeTruthy();
    expect(screen.getByLabelText('Dòng tiêu đề')).toBeTruthy();
  });

  it('uses a non-sticky row action cell on the dataset list and filters included/excluded fields in the editor', async () => {
    const existing = {
      id: 'draft-1', revision: 2, status: 'Published' as const, publishedVersion: 1,
      draft: { datasetId: 'sales.orders', approvedViewId: viewId, name: 'Sales', description: '', grain: 'One row', fields: [{ sourceFieldId: 'c1', id: 'region', label: 'Region', role: 'dimension' as const, allowedAggregations: [], filterable: true, sortable: true }] },
    };
    const client = mockClient({ listDatasetDrafts: vi.fn().mockResolvedValue([existing]), getDatasetDraft: vi.fn().mockResolvedValue(existing) });
    render(<DatasetManager client={client} />);
    const deleteBtn = await screen.findByRole('button', { name: 'Delete dataset sales.orders' });
    const cell = deleteBtn.closest('td');
    expect(cell?.classList.contains('drp-dsm-row-actions')).toBe(true);
    expect(cell?.classList.contains('drp-dsm-actions')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /Sales/ }));
    expect(await screen.findByLabelText('Include Region')).toBeTruthy();
    expect(screen.getByLabelText('Include Revenue')).toBeTruthy();
    await pickOption('Show fields', { value: 'included' });
    expect(screen.getByLabelText('Include Region')).toBeTruthy();
    expect(screen.queryByLabelText('Include Revenue')).toBeNull();
    await pickOption('Show fields', { value: 'excluded' });
    expect(screen.queryByLabelText('Include Region')).toBeNull();
    expect(screen.getByLabelText('Include Revenue')).toBeTruthy();
  });
});

describe('DatasetManager integrated access permissions', () => {
  const adminUser: AdminUser = {
    id: '11111111-1111-1111-1111-111111111111', loginName: 'admin@ezhr.vn', displayName: 'Admin User', email: 'admin@ezhr.vn',
    enabled: true, locked: false, mustChangePassword: false, lastSignInAt: null, isAdmin: true, canCreateReports: true,
    author: { discover: true, manage: true, publish: true, manageSources: true },
    datasets: [{ datasetId: 'other.ds', canRead: true, canQuery: true }], artifacts: [],
    role: 'admin', groups: [], effective: { isAdmin: true, canCreateReports: true, author: { discover: true, manage: true, publish: true, manageSources: true }, datasets: [], artifacts: [] },
    accountShared: true,
  };
  const creatorUser: AdminUser = {
    id: '22222222-2222-2222-2222-222222222222', loginName: 'minh.tran', displayName: 'Minh Tran', email: null,
    enabled: true, locked: false, mustChangePassword: false, lastSignInAt: null, isAdmin: false, canCreateReports: true,
    author: { discover: false, manage: false, publish: false, manageSources: false },
    datasets: [], artifacts: [],
    role: 'custom', groups: [], effective: { isAdmin: false, canCreateReports: true, author: { discover: false, manage: false, publish: false, manageSources: false }, datasets: [], artifacts: [] },
    accountShared: false,
  };
  const analystsGroup: AdminGroup = {
    id: '33333333-3333-3333-3333-333333333333', name: 'HR Analysts', description: 'People analytics team', role: 'reportCreator', enabled: true,
    members: [{ userId: creatorUser.id, loginName: creatorUser.loginName, displayName: creatorUser.displayName }],
    datasets: [], artifacts: [], sources: [{ alias: 'hr', access: 'use' }],
  };
  const erpClient: AdminApiClient = {
    id: 'client-1', name: 'ERP Sync', enabled: true, expired: false, scopes: ['datasets:read', 'datasets:query'],
    expiresAt: null, createdAt: '2026-01-01T00:00:00Z', secretRotatedAt: '2026-01-01T00:00:00Z', lastUsedAt: null,
    datasets: [], artifacts: [],
  };

  function accessClient(overrides: Record<string, unknown> = {}) {
    let groups: AdminGroup[] = [{ ...analystsGroup, datasets: [...analystsGroup.datasets] }];
    let users: AdminUser[] = [{ ...adminUser, datasets: [...adminUser.datasets] }, { ...creatorUser, datasets: [...creatorUser.datasets] }];
    let clients: AdminApiClient[] = [{ ...erpClient, datasets: [...erpClient.datasets] }];
    return mockClient({
      listGroups: vi.fn().mockImplementation(async () => groups),
      listUsers: vi.fn().mockImplementation(async () => users),
      listApiClients: vi.fn().mockImplementation(async () => clients),
      updateGroup: vi.fn().mockImplementation(async (id: string, body: AdminGroupWrite) => {
        const existing = groups.find(item => item.id === id)!;
        const updated: AdminGroup = { ...existing, name: body.name, description: body.description ?? null, role: body.role, enabled: body.enabled, datasets: body.datasets, artifacts: body.artifacts, sources: body.sources };
        groups = groups.map(item => item.id === id ? updated : item);
        return updated;
      }),
      updateUser: vi.fn().mockImplementation(async (id: string, body: AdminUpdateUserRequest) => {
        const existing = users.find(item => item.id === id)!;
        const updated: AdminUser = { ...existing, datasets: body.datasets, artifacts: body.artifacts };
        users = users.map(item => item.id === id ? updated : item);
        return updated;
      }),
      updateApiClient: vi.fn().mockImplementation(async (id: string, body: AdminUpdateApiClientRequest) => {
        const existing = clients.find(item => item.id === id)!;
        const updated: AdminApiClient = { ...existing, datasets: body.datasets, artifacts: body.artifacts };
        clients = clients.map(item => item.id === id ? updated : item);
        return updated;
      }),
      ...overrides,
    });
  }

  it('applies chosen permissions automatically across save and publish and preserves existing user/group grants', async () => {
    const client = accessClient();
    render(<DatasetManager client={client} currentUserId={adminUser.id} />);
    await chooseApprovedView();
    expect(await screen.findByRole('heading', { name: 'Access permissions' })).toBeTruthy();
    // Brand-new unsaved draft explains permissions apply on Save and shows section quick-jump nav.
    expect(screen.getByText('Permissions chosen here will be saved automatically when you save this dataset draft.')).toBeTruthy();
    const jumpNav = screen.getByRole('navigation', { name: 'Jump to section' });
    expect(within(jumpNav).getByRole('button', { name: 'Details' })).toBeTruthy();
    expect(within(jumpNav).getByRole('button', { name: 'Fields (2/2)' })).toBeTruthy();
    expect(within(jumpNav).getByRole('button', { name: 'Access (0)' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Dataset ID'), { target: { value: 'sales.orders' } });
    fireEvent.change(screen.getByLabelText('Business grain'), { target: { value: 'One row per order' } });
    // Active next step (Save dataset draft) is highlighted as the primary action.
    expect(button('Save dataset draft').classList.contains('drp-button-primary')).toBe(true);
    // Grant group before first save; checking "can use" implies "can see".
    fireEvent.click(screen.getByLabelText('HR Analysts: can use this dataset in reports'));
    expect((screen.getByLabelText('HR Analysts: can see this dataset') as HTMLInputElement).checked).toBe(true);

    // Switching to People immediately shows group-inherited access on members of HR Analysts.
    fireEvent.click(screen.getByRole('tab', { name: /People/ }));
    expect(screen.getByText('Via group: HR Analysts')).toBeTruthy();

    // Save draft creates the dataset and persists the group grant in one flow.
    fireEvent.click(button('Save dataset draft'));
    expect(await screen.findByText('Draft saved and updated access for 1 entry.')).toBeTruthy();
    expect(client.updateGroup).toHaveBeenCalledWith(analystsGroup.id, expect.objectContaining({
      datasets: [{ datasetId: 'sales.orders', canRead: true, canQuery: true }],
      sources: [{ alias: 'hr', access: 'use' }],
    }), expect.any(AbortSignal));

    // Validate, then add a direct user grant right before Publish — Publish does NOT require re-validating and applies the grant.
    expect(button('Validate dataset').classList.contains('drp-button-primary')).toBe(true);
    fireEvent.click(button('Validate dataset'));
    expect(await screen.findByText('Validation passed. This unchanged draft is ready to publish.')).toBeTruthy();
    expect(button('Publish dataset').classList.contains('drp-button-primary')).toBe(true);
    fireEvent.click(screen.getByLabelText('Minh Tran: can use this dataset in reports'));
    expect(button('Publish dataset').disabled).toBe(false);
    fireEvent.click(button('Publish dataset'));
    expect(await screen.findByText('Published dataset version 1 and updated access for 1 entry.')).toBeTruthy();
    // Legacy custom role stays omitted so server flags are preserved intact.
    const userPayload = vi.mocked(client.updateUser).mock.calls[0]![1];
    expect(userPayload.role).toBeUndefined();
    expect(userPayload.datasets).toEqual([{ datasetId: 'sales.orders', canRead: true, canQuery: true }]);
    expect(screen.getByRole('list', { name: 'Publishing steps' }).textContent).toContain('Grant access (done)');
  });

  it('allows managing access directly on a published dataset with one-click Grant to me and API clients', async () => {
    const published = response(savedDraft, 3, 'Published');
    const client = accessClient({
      listDatasetDrafts: vi.fn().mockResolvedValue([published]),
      getDatasetDraft: vi.fn().mockResolvedValue(published),
    });
    render(<DatasetManager client={client} currentUserId={adminUser.id} />);
    fireEvent.click(await screen.findByRole('button', { name: /Saved dataset/ }));
    expect(await screen.findByText('No one has access to this published dataset yet.')).toBeTruthy();

    // One-click Grant to me grants the signed-in shared-account admin while keeping existing dataset grants.
    fireEvent.click(screen.getAllByRole('button', { name: 'Grant to me' })[0]!);
    // Also grant the API client on the API clients tab.
    fireEvent.click(screen.getByRole('tab', { name: /API clients/ }));
    fireEvent.click(screen.getByLabelText('ERP Sync: can use this dataset in reports'));

    fireEvent.click(screen.getAllByRole('button', { name: 'Save access (2)' })[0]!);
    expect(await screen.findByText('Updated access permissions for 2 entries.')).toBeTruthy();
    const adminPayload = vi.mocked(client.updateUser).mock.calls[0]![1];
    expect(adminPayload.displayName).toBe('Admin User');
    expect(adminPayload.email).toBe('admin@ezhr.vn');
    expect(adminPayload.datasets).toEqual([
      { datasetId: 'other.ds', canRead: true, canQuery: true },
      { datasetId: 'sales.orders', canRead: true, canQuery: true },
    ]);
    expect(client.updateApiClient).toHaveBeenCalledWith('client-1', expect.objectContaining({
      datasets: [{ datasetId: 'sales.orders', canRead: true, canQuery: true }],
    }), expect.any(AbortSignal));
    expect(screen.queryByText('No one has access to this published dataset yet.')).toBeNull();
  });

  it('handles non-admin 403 on access endpoints without blocking dataset authoring', async () => {
    const published = response(savedDraft, 3, 'Published');
    const client = mockClient({
      listDatasetDrafts: vi.fn().mockResolvedValue([published]),
      getDatasetDraft: vi.fn().mockResolvedValue(published),
      listGroups: vi.fn().mockRejectedValue(new ReportingError(403, 'forbidden', 'Only workspace administrators can manage users.')),
      listUsers: vi.fn().mockRejectedValue(new ReportingError(403, 'forbidden', 'Only workspace administrators can manage users.')),
    });
    render(<DatasetManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /Saved dataset/ }));
    expect(await screen.findByText('Dataset access is managed by a workspace administrator under Users and access.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create next version' })).toBeTruthy();
  });

  it('keeps successful group grants applied when a subsequent user update fails', async () => {
    const published = response(savedDraft, 3, 'Published');
    const client = accessClient({
      listDatasetDrafts: vi.fn().mockResolvedValue([published]),
      getDatasetDraft: vi.fn().mockResolvedValue(published),
      updateUser: vi.fn().mockRejectedValue(new ReportingError(503, 'metadata_unavailable', 'Try again later.')),
    });
    render(<DatasetManager client={client} currentUserId={adminUser.id} />);
    fireEvent.click(await screen.findByRole('button', { name: /Saved dataset/ }));
    expect(await screen.findByLabelText('HR Analysts: can use this dataset in reports')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('HR Analysts: can use this dataset in reports'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Grant to me' })[0]!);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save access (2)' })[0]!);

    expect(await screen.findByRole('alert')).toBeTruthy();
    // Group succeeded so only the 1 failed user change remains pending.
    expect(screen.getAllByRole('button', { name: 'Save access (1)' }).length).toBeGreaterThan(0);
  });

  it('opens an existing dataset directly when navigated via initialDataset', async () => {
    const published = response(savedDraft, 3, 'Published');
    const client = mockClient({
      listDatasetDrafts: vi.fn().mockResolvedValue([published]),
      getDatasetDraft: vi.fn().mockResolvedValue(published),
    });
    render(<DatasetManager client={client} initialDataset={{ draftId: published.id, datasetId: savedDraft.datasetId }} />);
    expect(await screen.findByRole('heading', { name: 'Saved dataset' })).toBeTruthy();
    expect(client.getDatasetDraft).toHaveBeenCalledWith(published.id, expect.any(AbortSignal));
  });
});
