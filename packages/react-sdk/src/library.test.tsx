// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { ArtifactResponse } from '@drp/contracts';
import { pickOption } from './ui/test-utils';
import { ReportLibrary } from './library';
import { LocaleProvider } from './i18n/core';

afterEach(cleanup);

const query = { datasetId: 'hr.turnover', dimensions: [], measures: [], filters: [], sort: [], limit: 100 };
function artifact(id: string, name: string, kind: 'report' | 'dashboard', status: 'draft' | 'published', publishedVersion: number | null): ArtifactResponse {
  const definition = kind === 'report'
    ? { schemaVersion: 1 as const, kind, name, components: [{ id: 'table', type: 'table' as const, query }] }
    : { schemaVersion: 1 as const, kind, name, widgets: [] };
  return { id, revision: 1, status, publishedVersion, definition } as unknown as ArtifactResponse;
}
const items = [
  artifact('a-1', 'Turnover by month', 'report', 'published', 1),
  artifact('a-2', 'Turnover dashboard', 'dashboard', 'draft', 2),
  artifact('a-3', 'Headcount draft', 'report', 'draft', null),
];

function mockClient(list: () => Promise<ArtifactResponse[]> = async () => items) {
  return {
    listArtifacts: vi.fn().mockImplementation(list),
    // The viewer keeps loading; these tests only check that it opens.
    getArtifact: vi.fn().mockImplementation(() => new Promise(() => {})),
  } as unknown as ReportingClient & { listArtifacts: ReturnType<typeof vi.fn> };
}

function renderLibrary(client = mockClient()) {
  const onEdit = vi.fn();
  const onNew = vi.fn();
  render(<ReportLibrary client={client} onEdit={onEdit} onNew={onNew} />);
  return { client, onEdit, onNew };
}

describe('ReportLibrary', () => {
  it('lists every report and dashboard with its type and status', async () => {
    renderLibrary();
    const table = await screen.findByRole('table');
    expect(screen.getByRole('heading', { name: 'Report library' })).toBeTruthy();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText('Report')).toBeTruthy();
    expect(within(rows[0]!).getByText('Published v1')).toBeTruthy();
    expect(within(rows[1]!).getByText('Dashboard')).toBeTruthy();
    expect(within(rows[1]!).getByText('Unpublished changes')).toBeTruthy();
    expect(within(rows[2]!).getByText('Draft')).toBeTruthy();
    expect(screen.getByText('3 items')).toBeTruthy();
  });

  it('searches by name and filters by type and status', async () => {
    renderLibrary();
    await screen.findByRole('table');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search reports and dashboards' }), { target: { value: 'turnover' } });
    expect(screen.getByText('2 of 3')).toBeTruthy();
    await pickOption('Type', 'Dashboards');
    expect(screen.getByText('1 of 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turnover dashboard' })).toBeTruthy();
    await pickOption('Status', 'Drafts only');
    expect(screen.getByRole('heading', { name: 'No matching reports' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }));
    expect(screen.getByText('3 items')).toBeTruthy();
  });

  it('opens a published item for viewing, and back returns to the list', async () => {
    renderLibrary();
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: 'Open Turnover by month' }));
    const back = await screen.findByRole('button', { name: '← Back to Report library' });
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(back);
    expect(await screen.findByRole('table')).toBeTruthy();
  });

  it('sends drafts and Edit to Reporting Studio, and New report starts one', async () => {
    const { onEdit, onNew } = renderLibrary();
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: 'Headcount draft' }));
    expect(onEdit).toHaveBeenLastCalledWith('a-3');
    fireEvent.click(screen.getByRole('button', { name: 'Edit draft Turnover dashboard' }));
    expect(onEdit).toHaveBeenLastCalledWith('a-2');
    expect(screen.getByRole('button', { name: 'Edit Turnover by month' }).textContent).toBe('Edit');
    fireEvent.click(screen.getByRole('button', { name: '+ New report' }));
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it('shows an empty state with a next step, and an error with retry', async () => {
    renderLibrary(mockClient(async () => []));
    expect(await screen.findByRole('heading', { name: 'Your library starts here' })).toBeTruthy();
    cleanup();
    let fail = true;
    const client = mockClient(async () => { if (fail) throw new ReportingError(503, 'metadata_unavailable', 'Reporting metadata is unavailable.'); return items; });
    renderLibrary(client);
    expect(await screen.findByText(/Reporting metadata is unavailable/)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy());
  });
});

describe('ReportLibrary in Vietnamese (ADR-033)', () => {
  it('shows the heading, actions, statuses and count in Vietnamese', async () => {
    render(<LocaleProvider locale="vi"><ReportLibrary client={mockClient()} onEdit={vi.fn()} onNew={vi.fn()} /></LocaleProvider>);
    const table = await screen.findByRole('table');
    expect(screen.getByRole('heading', { name: 'Thư viện báo cáo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Báo cáo mới' })).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: 'Tìm báo cáo và dashboard' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mở Turnover by month' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tiếp tục sửa Headcount draft' })).toBeTruthy();
    expect(within(table).getByText('Đã xuất bản v1')).toBeTruthy();
    expect(within(table).getAllByText(/hr\.turnover · Bản 1/)).toHaveLength(2);
    expect(screen.getByText('3 mục')).toBeTruthy();
  });
});
