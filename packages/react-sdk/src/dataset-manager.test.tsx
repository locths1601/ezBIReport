// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickOption, selectedValue } from './ui/test-utils';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { ApprovedViewDetails, DatasetDraftResponse, DatasetDraftWrite, ExcelImportPreviewResponse, ExcelImportResponse } from '@drp/contracts';
import { DatasetManager } from './dataset-manager';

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
    const region = screen.getByRole('group', { name: 'Allowed calculations for Region' });
    // Text fields can be counted, or counted once per distinct value (ADR-019).
    expect(region.querySelectorAll('input[type=checkbox]').length).toBe(2);
    expect(region.textContent).toContain('Count');
    expect(region.textContent).toContain('Distinct count');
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
    await pickOption(screen.getAllByLabelText('Data type')[1]!, { value: 'string' });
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

  it('explains unavailable demo authoring without inventing a Data Engineer identity', async () => {
    const client = mockClient({ listApprovedViews: vi.fn().mockRejectedValue(new ReportingError(501, 'capability_unavailable', 'Not available.')) });
    render(<DatasetManager client={client} />);
    expect(await screen.findByText('Dataset management is not available in this workspace')).toBeTruthy();
    expect(screen.getByText(/Dataset authoring requires a SQL-backed workspace and Data Engineer access/)).toBeTruthy();
    expect(screen.queryByLabelText('Dataset ID')).toBeNull();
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
