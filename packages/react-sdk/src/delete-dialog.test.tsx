// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { ArtifactResponse, DatasetDraftResponse, DeleteDependants } from '@drp/contracts';
import { DeleteDialog } from './delete-dialog';
import { ReportLibrary } from './library';
import { DatasetManager } from './dataset-manager';
import { LocaleProvider } from './i18n/core';

afterEach(cleanup);

const none: DeleteDependants = { artifacts: [], publicLinkCount: 0, publishedArtifactCount: 0 };
const cascade: DeleteDependants = {
  artifacts: [
    { id: 'a-9', name: 'Turnover by month', kind: 'report', published: true },
    { id: 'a-8', name: 'Headcount draft', kind: 'dashboard', published: false },
  ],
  publicLinkCount: 2,
  publishedArtifactCount: 1,
};

/** The dependants call is never answered, so the loading state stays visible. */
const pending = () => new Promise<DeleteDependants>(() => {});

function mockClient(overrides: Record<string, unknown> = {}) {
  return {
    artifactDependants: vi.fn().mockResolvedValue(none),
    datasetDependants: vi.fn().mockResolvedValue(none),
    deleteArtifact: vi.fn().mockResolvedValue(undefined),
    deleteDataset: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as ReportingClient & Record<string, ReturnType<typeof vi.fn>>;
}

function renderDialog(client: ReportingClient, props: Partial<Parameters<typeof DeleteDialog>[0]> = {}, locale?: 'en' | 'vi') {
  const onCancel = vi.fn();
  const onDeleted = vi.fn();
  const dialog = <DeleteDialog client={client} kind="report" id="a-1" name="Sales monthly" onCancel={onCancel} onDeleted={onDeleted} {...props} />;
  render(locale ? <LocaleProvider locale={locale}>{dialog}</LocaleProvider> : dialog);
  return { onCancel, onDeleted };
}

describe('DeleteDialog (ADR-034)', () => {
  it('shows a loading state while it asks what will be deleted, then lists every dependant', async () => {
    let resolve: (value: DeleteDependants) => void = () => {};
    const client = mockClient({ artifactDependants: vi.fn().mockImplementation(() => new Promise<DeleteDependants>(done => { resolve = done; })) });
    renderDialog(client);

    expect(screen.getByText('Checking what will be deleted with it…')).toBeTruthy();
    expect((screen.getByRole('button', { name: /^Delete/ }) as HTMLButtonElement).disabled).toBe(true);
    resolve(cascade);

    expect(await screen.findByText('2 reports and dashboards will be deleted with it:')).toBeTruthy();
    const list = screen.getByRole('list');
    expect(within(list).getByText('Turnover by month')).toBeTruthy();
    expect(within(list).getByText('Headcount draft')).toBeTruthy();
    expect(screen.getByText('2 public links will be deleted too and stop working at once, including iframes on other sites.')).toBeTruthy();
    expect(screen.getByText('1 of them is published, so its viewers lose access at once.')).toBeTruthy();
    expect(screen.getByText('This cannot be undone. There is no recycle bin and nothing to restore.')).toBeTruthy();
  });

  it('puts the total count on the confirm button so a cascade cannot look like a single delete', async () => {
    const client = mockClient({ artifactDependants: vi.fn().mockResolvedValue(cascade) });
    renderDialog(client);
    // The item itself plus 2 dependants plus 2 public links.
    expect(await screen.findByRole('button', { name: 'Delete all 5 items' })).toBeTruthy();
  });

  it('names a single public link in the singular', async () => {
    const client = mockClient({ artifactDependants: vi.fn().mockResolvedValue({ artifacts: [], publicLinkCount: 1, publishedArtifactCount: 0 } satisfies DeleteDependants) });
    renderDialog(client);
    expect(await screen.findByText('1 public link will be deleted too and stops working at once, including iframes on other sites.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete all 2 items' })).toBeTruthy();
  });

  it('deletes an item with no dependants and reports what went', async () => {
    const client = mockClient();
    const { onDeleted } = renderDialog(client);
    expect(await screen.findByText('Nothing else is deleted with it.')).toBeTruthy();
    const confirm = await screen.findByRole('button', { name: 'Delete report' });
    fireEvent.click(confirm);
    await waitFor(() => expect(client.deleteArtifact).toHaveBeenCalledWith('a-1'));
    expect(onDeleted).toHaveBeenCalledWith({ name: 'Sales monthly', extras: 0 });
  });

  it('warns that viewers of a published item lose access at once', async () => {
    renderDialog(mockClient(), { published: true });
    expect(await screen.findByText('This one is published, so its viewers lose access at once.')).toBeTruthy();
  });

  it('asks the dataset route and says plainly when no report uses the dataset', async () => {
    const client = mockClient();
    renderDialog(client, { kind: 'dataset', id: 'sales.orders', name: 'Sales orders' });
    expect(await screen.findByText('No report or dashboard uses this dataset, so nothing else is deleted with it.')).toBeTruthy();
    expect(client.datasetDependants).toHaveBeenCalledWith('sales.orders', expect.anything());
    expect(screen.getByRole('heading', { name: 'Delete dataset Sales orders?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete dataset' }));
    await waitFor(() => expect(client.deleteDataset).toHaveBeenCalledWith('sales.orders'));
  });

  it('cancel deletes nothing', async () => {
    const client = mockClient();
    const { onCancel, onDeleted } = renderDialog(client);
    await screen.findByText('Nothing else is deleted with it.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(client.deleteArtifact).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('shows a failed dependants call with a retry instead of swallowing it', async () => {
    const dependants = vi.fn()
      .mockRejectedValueOnce(new ReportingError(503, 'unavailable', 'The database is not reachable.', 'corr-1'))
      .mockResolvedValue(none);
    const client = mockClient({ artifactDependants: dependants });
    renderDialog(client);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('The database is not reachable.')).toBeTruthy();
    expect((screen.getByRole('button', { name: /^Delete/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nothing else is deleted with it.')).toBeTruthy();
    expect(dependants).toHaveBeenCalledTimes(2);
  });

  it('shows a refused delete in the dialog and lets the person try again', async () => {
    const remove = vi.fn()
      .mockRejectedValueOnce(new ReportingError(403, 'forbidden', 'You may not delete this report.'))
      .mockResolvedValue(undefined);
    const client = mockClient({ deleteArtifact: remove });
    const { onDeleted } = renderDialog(client);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete report' }));
    expect(await screen.findByText('You may not delete this report.')).toBeTruthy();
    expect(onDeleted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('is a named dialog, starts on Cancel, keeps Tab inside and closes on Escape', async () => {
    const client = mockClient();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const { onCancel } = renderDialog(client);
    const dialog = screen.getByRole('dialog', { name: 'Delete report Sales monthly?' });
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);

    await screen.findByText('Nothing else is deleted with it.');
    const confirm = screen.getByRole('button', { name: 'Delete report' });
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirm);
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(cancel);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    // The caller unmounts the dialog on cancel; focus goes back to what opened it.
    cleanup();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('keeps the dependants list unanswered without ever enabling the confirm button', () => {
    renderDialog(mockClient({ artifactDependants: vi.fn().mockImplementation(pending) }));
    expect((screen.getByRole('button', { name: /^Delete/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('says the same things in Vietnamese', async () => {
    const client = mockClient({ artifactDependants: vi.fn().mockResolvedValue(cascade) });
    renderDialog(client, { published: true }, 'vi');
    expect(screen.getByRole('heading', { name: 'Xóa báo cáo Sales monthly?' })).toBeTruthy();
    expect(screen.getByText('Không thể hoàn tác. Không có thùng rác và không khôi phục lại được.')).toBeTruthy();
    expect(screen.getByText('Mục này đã xuất bản, nên người xem mất quyền truy cập ngay.')).toBeTruthy();
    expect(await screen.findByText('2 báo cáo và dashboard sẽ bị xóa theo:')).toBeTruthy();
    expect(screen.getByText('2 liên kết công khai cũng bị xóa và ngừng hoạt động ngay, kể cả iframe trên website khác.')).toBeTruthy();
    expect(screen.getByText('Trong đó 1 mục đã xuất bản, nên người xem mất quyền truy cập ngay.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Xóa tất cả 5 mục' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hủy' })).toBeTruthy();
  });
});

const query = { datasetId: 'hr.turnover', dimensions: [], measures: [], filters: [], sort: [], limit: 100 };
function artifact(id: string, name: string, publishedVersion: number | null): ArtifactResponse {
  return {
    id, revision: 1, status: publishedVersion === null ? 'draft' : 'published', publishedVersion,
    definition: { schemaVersion: 1, kind: 'report', name, components: [{ id: 'table', type: 'table', query }] },
  } as unknown as ArtifactResponse;
}

describe('ReportLibrary delete', () => {
  function libraryClient(overrides: Record<string, unknown> = {}) {
    return mockClient({
      listArtifacts: vi.fn().mockResolvedValue([artifact('a-1', 'Sales monthly', 1), artifact('a-2', 'Headcount draft', null)]),
      getArtifact: vi.fn().mockImplementation(() => new Promise(() => {})),
      ...overrides,
    });
  }

  it('deletes a row from the library and names what went in a notice', async () => {
    const client = libraryClient({ artifactDependants: vi.fn().mockResolvedValue({ artifacts: [], publicLinkCount: 2, publishedArtifactCount: 0 } satisfies DeleteDependants) });
    render(<ReportLibrary client={client} onEdit={vi.fn()} onNew={vi.fn()} />);
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Sales monthly' }));

    expect(await screen.findByRole('dialog', { name: 'Delete report Sales monthly?' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all 3 items' }));

    await waitFor(() => expect(client.deleteArtifact).toHaveBeenCalledWith('a-1'));
    expect(await screen.findByText('Sales monthly and 2 more items were deleted.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete Sales monthly' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete Headcount draft' })).toBeTruthy();
  });

  it('leaves the list alone when the person cancels, and hides the action when the host says so', async () => {
    const client = libraryClient();
    const { unmount } = render(<ReportLibrary client={client} onEdit={vi.fn()} onNew={vi.fn()} />);
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Headcount draft' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.deleteArtifact).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete Headcount draft' })).toBeTruthy();
    unmount();

    render(<ReportLibrary client={client} onEdit={vi.fn()} onNew={vi.fn()} allowDelete={false} />);
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: 'Delete Headcount draft' })).toBeNull();
  });
});

describe('DatasetManager delete', () => {
  const viewId = '36d0705d-5a1e-4b55-bb83-27cc49502001';
  const draft: DatasetDraftResponse = {
    id: '36d0705d-5a1e-4b55-bb83-27cc49502002', revision: 2, status: 'Published', publishedVersion: 1,
    draft: { datasetId: 'sales.orders', approvedViewId: viewId, name: 'Sales orders', description: '', grain: 'One row per order.', fields: [] },
  };

  function datasetClient(overrides: Record<string, unknown> = {}) {
    return mockClient({
      listApprovedViews: vi.fn().mockResolvedValue([{ id: viewId, name: 'Approved sales' }]),
      listDatasetDrafts: vi.fn().mockResolvedValue([draft]),
      getApprovedView: vi.fn().mockImplementation(() => new Promise(() => {})),
      ...overrides,
    });
  }

  it('deletes a dataset with its reports and drops it from the list', async () => {
    const client = datasetClient({ datasetDependants: vi.fn().mockResolvedValue(cascade) });
    render(<DatasetManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete dataset sales.orders' }));

    expect(await screen.findByRole('dialog', { name: 'Delete dataset Sales orders?' })).toBeTruthy();
    expect(screen.getByText('This one is published, so its viewers lose access at once.')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all 5 items' }));

    await waitFor(() => expect(client.deleteDataset).toHaveBeenCalledWith('sales.orders'));
    expect(await screen.findByText('Sales orders and 4 more items were deleted.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete dataset sales.orders' })).toBeNull();
  });

  it('hides the dataset delete action when the host says so', async () => {
    render(<DatasetManager client={datasetClient()} allowDelete={false} />);
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: 'Delete dataset sales.orders' })).toBeNull();
  });
});
