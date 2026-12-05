// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { pickOption, selectTrigger, selectedValue } from './ui/test-utils';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { ArtifactDefinition, ArtifactResponse, DatasetDefinition, QueryRequest, QueryResult } from '@drp/contracts';
import { ReportStudio } from './studio';
import { LocaleProvider } from './i18n/core';
import { ReportViewer } from './viewer';
import { loadChartRuntime } from './visuals/chart-runtime';
import { ArtifactLibrary } from './library';
import { ResultVisual } from './shared';

// The chart library loads lazily; warm it once so the first chart test is not timed against the import.
beforeAll(async () => { await loadChartRuntime(); }, 30000);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const datasets: DatasetDefinition[] = [{ schemaVersion: 1, id: 'sales.orders', version: 1, name: 'Sales orders', description: 'Reviewed sample orders.', grain: 'One row per order', fields: [
  { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
  { id: 'revenue', label: 'Revenue', dataType: 'decimal', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
] }];
const result: QueryResult = { columns: [{ id: 'region', label: 'Region', dataType: 'string' }, { id: 'value', label: 'Revenue', dataType: 'decimal' }], rows: [{ region: 'North', value: 500 }], hasMore: false };
function mockClient(overrides: Record<string, unknown> = {}) {
  const client = { listDatasets: vi.fn().mockResolvedValue(datasets), listArtifacts: vi.fn().mockResolvedValue([]), query: vi.fn().mockResolvedValue(result), createArtifact: vi.fn().mockImplementation(async (definition: ArtifactDefinition) => ({ id: 'report-1', revision: 1, status: 'draft', definition, publishedVersion: null })), publishArtifact: vi.fn(), ...overrides } as Record<string, unknown>;
  // The viewer reads only the datasets an artifact uses (ADR-028); answer from the same list.
  client.getDataset ??= vi.fn(async (id: string) => {
    const found = ((await (client.listDatasets as () => Promise<DatasetDefinition[]>)()) ?? []).find(item => item.id === id);
    if (!found) throw new Error('Dataset not found.');
    return found;
  });
  return client as unknown as ReportingClient;
}

describe('ReportStudio', () => {
  it.each([
    [new ReportingError(403, 'forbidden', 'Access denied.'), 'You do not have permission for this action'],
    [new TypeError('Failed to fetch'), 'Check your network connection and whether the reporting service is reachable, then retry.'],
  ])('explains permission and connection failures without substituting data', async (failure, guidance) => {
    render(<ReportStudio client={mockClient({ listDatasets: vi.fn().mockRejectedValue(failure) })} />);
    expect(await screen.findByText(guidance)).toBeTruthy();
    expect(screen.queryByText('No datasets available')).toBeNull();
    expect(screen.queryByLabelText('Published dataset')).toBeNull();
    expect((screen.getByRole('button', { name: /Refresh preview/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('gives recovery guidance when the development API proxy cannot reach the reporting service', async () => {
    render(<ReportStudio client={mockClient({ listDatasets: vi.fn().mockRejectedValue(new ReportingError(500, 'request_failed', 'Unable to complete this request.')) })} />);
    expect(await screen.findByText('The reporting service couldn’t complete the request')).toBeTruthy();
    expect(screen.getByText('Retry the request. If the problem continues, verify that the reporting service is running and contact your administrator.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('No datasets available')).toBeNull();
  });
  it('does not render an empty dataset selector when catalog loading fails', async () => {
    render(<ReportStudio client={mockClient({ listDatasets: vi.fn().mockRejectedValue(new ReportingError(401, 'unauthorized', 'Unauthorized.')) })} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByLabelText('Published dataset')).toBeNull();
    expect(screen.getByText('Sign in to your reporting workspace')).toBeTruthy();
    expect(screen.queryByText('No datasets available')).toBeNull();
  });

  it('refreshes an empty catalog when a dataset becomes available', async () => {
    const listDatasets = vi.fn().mockResolvedValueOnce([]).mockResolvedValue(datasets);
    render(<ReportStudio client={mockClient({ listDatasets })} />);
    await screen.findByText('No datasets available');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh datasets' }));
    await waitFor(() => expect(selectedValue('Published dataset')).toBe('sales.orders'));
    expect(listDatasets).toHaveBeenCalledTimes(2);
  });

  it('shows loading and then an actionable empty dataset state', async () => {
    let resolve!: (value: DatasetDefinition[]) => void;
    const client = mockClient({ listDatasets: vi.fn().mockReturnValue(new Promise<DatasetDefinition[]>(done => { resolve = done; })) });
    render(<ReportStudio client={client} />);
    expect(screen.getByText('Loading datasets…')).toBeTruthy();
    resolve([]);
    expect(await screen.findByText('No datasets available')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows an error and allows retry when catalog loading fails', async () => {
    const listDatasets = vi.fn().mockRejectedValueOnce(new Error('Access could not be verified.')).mockResolvedValue(datasets);
    render(<ReportStudio client={mockClient({ listDatasets })} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(selectedValue('Published dataset')).toBe('sales.orders'));
    expect(listDatasets).toHaveBeenCalledTimes(2);
  });

  it('previews and saves a definition, then requires a new save after editing before publish', async () => {
    const client = mockClient();
    const onSaved = vi.fn();
    render(<ReportStudio client={client} onSaved={onSaved} />);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: /Refresh preview/ }));
    expect(await screen.findByText('North')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('report-1'));
    expect((screen.getByRole('button', { name: /Publish report/ }) as HTMLButtonElement).disabled).toBe(false);
    const definition = vi.mocked(client.createArtifact).mock.calls[0]![0];
    expect(definition.kind).toBe('report');
    expect(JSON.stringify(definition)).not.toContain('tenantId');
    // ADR-037: the cache choice belongs to the preview request, never to the saved definition.
    expect(JSON.stringify(definition)).not.toContain('sourceCache');
    fireEvent.change(screen.getByLabelText('REPORT TITLE'), { target: { value: 'Updated title' } });
    expect((screen.getByRole('button', { name: /Publish report/ }) as HTMLButtonElement).disabled).toBe(true);
    // A title change does not change the data, so the preview stays valid on the page.
    expect(screen.getByText('North')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Updated title' })).toBeTruthy();
  });

  it('labels a preview answered from the procedure cache and asks for new data on Refresh data', async () => {
    const asOf = '2026-12-04T03:32:00.000Z';
    const query = vi.fn().mockResolvedValueOnce({ ...result, dataAsOf: asOf }).mockResolvedValue(result);
    const client = mockClient({ query });
    render(<ReportStudio client={client} />);
    await waitFor(() => expect(query).toHaveBeenCalledTimes(1));
    expect(query.mock.calls[0]![0].sourceCache).toBe('use');
    expect(await screen.findByText(/^Data as of \d/)).toBeTruthy();
    expect(screen.getByText(/Viewers always see live data/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }));
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
    expect(query.mock.calls[1]![0].sourceCache).toBe('refresh');
    // A live answer (a view, a table, or a source without the cache) has no "as of" time to show.
    await waitFor(() => expect(screen.queryByText(/^Data as of /)).toBeNull());
    expect(screen.queryByRole('button', { name: 'Refresh data' })).toBeNull();
  });

  it('refreshes the preview automatically and only sends complete filters', async () => {
    const client = mockClient();
    render(<ReportStudio client={client} />);
    await waitFor(() => expect(client.query).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('North')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Filters/ }));
    fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }));
    expect(screen.getByText(/This filter is not applied yet/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '1 incomplete filter not applied' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Filter 1 value'), { target: { value: 'North' } });
    await waitFor(() => expect(client.query).toHaveBeenLastCalledWith(expect.objectContaining({
      filters: [{ field: 'region', op: 'eq', value: 'North' }],
    }), expect.any(AbortSignal)));
    expect(vi.mocked(client.query).mock.calls.every(([request]) => request.filters.every(filter => filter.value !== ''))).toBe(true);
    expect(screen.getByRole('button', { name: 'Region is North' })).toBeTruthy();

    await pickOption('Filter 1 condition', { value: 'in' });
    fireEvent.change(screen.getByLabelText('Filter 1 value'), { target: { value: 'North, South' } });
    await waitFor(() => expect(client.query).toHaveBeenLastCalledWith(expect.objectContaining({
      filters: [{ field: 'region', op: 'in', value: ['North', 'South'] }],
    }), expect.any(AbortSignal)));
  });

  it('adds, sorts, removes and restores columns with undo and redo', async () => {
    const client = mockClient();
    render(<ReportStudio client={client} />);
    await waitFor(() => expect(client.query).toHaveBeenCalled());
    const revenue = await screen.findByRole('button', { name: 'Revenue, Number' });
    expect(revenue.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Sort Region: not sorted' }));
    await waitFor(() => expect(client.query).toHaveBeenLastCalledWith(expect.objectContaining({ sort: [{ field: 'region', direction: 'asc' }] }), expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole('button', { name: 'Sort Region: ascending' }));
    expect(screen.getByRole('button', { name: 'Sort Region: descending' })).toBeTruthy();

    fireEvent.click(revenue);
    expect(screen.getByRole('button', { name: 'Revenue, Number' }).getAttribute('aria-pressed')).toBe('false');
    await waitFor(() => expect(client.query).toHaveBeenLastCalledWith(expect.objectContaining({ measures: [] }), expect.any(AbortSignal)));

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('button', { name: 'Revenue, Number' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(screen.getByRole('button', { name: 'Revenue, Number' }).getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'Remove Region' }));
    expect(await screen.findByText('Add your first column')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('publishes a report only after confirming the readiness checklist', async () => {
    const publishArtifact = vi.fn().mockImplementation(async (id: string, revision: number) => ({ id, revision: revision + 1, status: 'published', definition: vi.mocked(client.createArtifact).mock.calls[0]![0], publishedVersion: 1 }));
    const client = mockClient({ publishArtifact });
    render(<ReportStudio client={client} />);
    expect(await screen.findByText('North')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect((screen.getByRole('button', { name: /Publish report/ }) as HTMLButtonElement).disabled).toBe(false));

    fireEvent.click(screen.getByRole('button', { name: /Publish report/ }));
    const dialog = screen.getByRole('dialog', { name: 'Ready to publish?' });
    expect(dialog.textContent).toContain('This version is pinned when you publish.');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Publish now' }));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(publishArtifact).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Publish report/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Publish now' }));
    await waitFor(() => expect(publishArtifact).toHaveBeenCalledWith('report-1', 1, expect.any(AbortSignal)));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Published.')).toBeTruthy();
  });

  it('keeps its own report preview when switching to the dashboard and back', async () => {
    render(<ReportStudio client={mockClient()} />);
    expect(await screen.findByText('North')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Dashboard/i }));
    expect(await screen.findByRole('main', { name: 'Dashboard canvas' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '▤ Report' }));
    expect(await screen.findByRole('region', { name: 'Report page' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'North' })).toBeTruthy();
    expect(screen.queryByText('Preparing your preview…')).toBeNull();
  });

  it('shows a preview failure on the page instead of stale rows', async () => {
    const query = vi.fn().mockResolvedValueOnce(result).mockRejectedValue(new ReportingError(400, 'invalid_request', 'Invalid request.'));
    render(<ReportStudio client={mockClient({ query })} />);
    expect(await screen.findByText('North')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sort Region: not sorted' }));
    expect(await screen.findByText('Preview failed')).toBeTruthy();
    expect(screen.queryByText('North')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Invalid request.');
  });

  it('opens a saved report draft with its revision and settings before saving changes', async () => {
    const definition: ArtifactDefinition = {
      schemaVersion: 2,
      kind: 'report',
      name: 'Saved report',
      page: { size: 'A4', orientation: 'landscape', marginsMm: { topMm: 12, rightMm: 14, bottomMm: 16, leftMm: 18 }, header: 'Header', footer: 'Footer', showPageNumber: true },
      components: [{ id: 'table-1', type: 'table', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'drp_m_0' }], filters: [], sort: [], limit: 500 } }],
      grouping: { field: 'region', showSubtotals: true, showGrandTotal: true },
      formats: [],
    };
    const draft: ArtifactResponse = { id: 'draft-1', revision: 3, status: 'draft', definition, publishedVersion: null };
    const saveArtifact = vi.fn().mockImplementation(async (_id: string, _revision: number, next: ArtifactDefinition) => ({ ...draft, revision: 4, definition: next }));
    const client = mockClient({
      listArtifacts: vi.fn().mockResolvedValue([draft]),
      getArtifact: vi.fn().mockResolvedValue(draft),
      saveArtifact,
    });
    render(<ReportStudio client={client} />);

    fireEvent.click(await screen.findByRole('button', { name: /Saved report/ }));
    expect(await screen.findByDisplayValue('Saved report')).toBeTruthy();
    expect(screen.getByLabelText('Orientation')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('REPORT TITLE'), { target: { value: 'Revised report' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(saveArtifact).toHaveBeenCalledWith('draft-1', 3, expect.objectContaining({ schemaVersion: 2, name: 'Revised report' }), expect.any(AbortSignal)));
  });

  it('changes the paper size from the Report toolbar and saves it with the draft (ADR-036)', async () => {
    const definition: ArtifactDefinition = {
      schemaVersion: 2, kind: 'report', name: 'Saved report',
      page: { size: 'A4', orientation: 'landscape', marginsMm: { topMm: 12, rightMm: 12, bottomMm: 12, leftMm: 12 }, header: '', footer: '', showPageNumber: true },
      components: [{ id: 'table-1', type: 'table', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'drp_m_0' }], filters: [], sort: [], limit: 500 } }],
      formats: [],
    };
    const draft: ArtifactResponse = { id: 'draft-1', revision: 3, status: 'draft', definition, publishedVersion: null };
    const saveArtifact = vi.fn().mockImplementation(async (_id: string, _revision: number, next: ArtifactDefinition) => ({ ...draft, revision: 4, definition: next }));
    const client = mockClient({ listArtifacts: vi.fn().mockResolvedValue([draft]), getArtifact: vi.fn().mockResolvedValue(draft), saveArtifact });
    render(<ReportStudio client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /Saved report/ }));
    await screen.findByDisplayValue('Saved report');

    const trigger = screen.getByRole('button', { name: 'Page setup, A4 · Landscape' });
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Page setup' });
    await pickOption(selectTrigger('Paper size', within(dialog)), 'Custom size');
    fireEvent.change(within(dialog).getByRole('spinbutton', { name: 'Paper width (mm)' }), { target: { value: '350' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog', { name: 'Page setup' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Page setup, Custom size · Landscape' }));
    expect(screen.getByRole('region', { name: 'Report page' }).style.getPropertyValue('--drp-page-width')).toBe('350mm');

    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(saveArtifact).toHaveBeenCalledWith('draft-1', 3, expect.objectContaining({
      page: expect.objectContaining({ size: 'custom', orientation: 'landscape', widthMm: 210, heightMm: 350 }),
    }), expect.any(AbortSignal)));
  });

  it('opens a report or starts a new one on request from the Report library, asking before dropping unsaved changes', async () => {
    const definition: ArtifactDefinition = {
      schemaVersion: 2, kind: 'report', name: 'Saved report',
      page: { size: 'A4', orientation: 'portrait', marginsMm: { topMm: 12, rightMm: 12, bottomMm: 12, leftMm: 12 }, header: '', footer: '', showPageNumber: true },
      components: [{ id: 'table-1', type: 'table', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'drp_m_0' }], filters: [], sort: [], limit: 500 } }],
      formats: [],
    };
    const draft: ArtifactResponse = { id: 'draft-1', revision: 3, status: 'draft', definition, publishedVersion: null };
    const getArtifact = vi.fn().mockResolvedValue(draft);
    const client = mockClient({ getArtifact });
    const { rerender } = render(<ReportStudio client={client} showLibrary={false} />);
    await waitFor(() => expect(selectedValue('Published dataset')).toBe('sales.orders'));
    expect(screen.queryByText('Report library')).toBeNull();

    fireEvent.change(screen.getByLabelText('REPORT TITLE'), { target: { value: 'Unsaved work' } });
    rerender(<ReportStudio client={client} showLibrary={false} request={{ action: 'open', id: 'draft-1', nonce: 1 }} />);
    expect(await screen.findByText(/Unsaved work has unsaved changes/)).toBeTruthy();
    expect(getArtifact).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByText(/has unsaved changes/)).toBeNull();
    expect(screen.getByDisplayValue('Unsaved work')).toBeTruthy();

    rerender(<ReportStudio client={client} showLibrary={false} request={{ action: 'open', id: 'draft-1', nonce: 2 }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Discard and open' }));
    expect(await screen.findByDisplayValue('Saved report')).toBeTruthy();
    expect(getArtifact).toHaveBeenCalledWith('draft-1', expect.any(AbortSignal));

    // Nothing unsaved now: a new report starts at once.
    rerender(<ReportStudio client={client} showLibrary={false} request={{ action: 'new', nonce: 3 }} />);
    await waitFor(() => expect(screen.queryByDisplayValue('Saved report')).toBeNull());
    expect(screen.queryByText(/has unsaved changes/)).toBeNull();
    expect(screen.getByText('Not saved yet')).toBeTruthy();
  });

  it('keeps legacy report v1 bindings and sort when loading it into the v2 editor', async () => {
    const definition: ArtifactDefinition = {
      schemaVersion: 1,
      kind: 'report',
      name: 'Legacy report',
      page: { size: 'A4', orientation: 'portrait' },
      components: [{ id: 'table-1', type: 'table', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum' }], filters: [], sort: [{ field: 'sum_revenue', direction: 'desc' }], limit: 100 } }],
    };
    const draft: ArtifactResponse = { id: 'legacy-1', revision: 1, status: 'draft', definition, publishedVersion: null };
    const client = mockClient({ listArtifacts: vi.fn().mockResolvedValue([draft]), getArtifact: vi.fn().mockResolvedValue(draft) });
    render(<ReportStudio client={client} />);

    fireEvent.click(await screen.findByRole('button', { name: /Legacy report/ }));
    await screen.findByDisplayValue('Legacy report');
    fireEvent.click(screen.getByRole('button', { name: /Refresh preview/ }));
    await waitFor(() => expect(client.query).toHaveBeenCalledWith(expect.objectContaining({
      measures: [{ field: 'revenue', aggregation: 'sum' }],
      sort: [{ field: 'sum_revenue', direction: 'desc' }],
      limit: 100,
    }), expect.any(AbortSignal)));
  });

  it('clears the previous session and ignores its pending preview when the client changes', async () => {
    let resolvePreview!: (value: QueryResult) => void;
    const oldClient = mockClient({ query: vi.fn().mockReturnValue(new Promise<QueryResult>(resolve => { resolvePreview = resolve; })) });
    const view = render(<ReportStudio client={oldClient} />);
    // The automatic report preview starts on its own and stays pending.
    await waitFor(() => expect(oldClient.query).toHaveBeenCalled());
    view.rerender(<ReportStudio client={mockClient({ listDatasets: vi.fn().mockResolvedValue([]) })} />);
    expect(await screen.findByText('No datasets available')).toBeTruthy();
    await act(async () => resolvePreview(result));
    expect(screen.queryByText('North')).toBeNull();
    expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('ArtifactLibrary session ownership', () => {
  it('removes old saved artifacts while a new client is loading', async () => {
    const published: ArtifactResponse = { id: 'old', revision: 1, status: 'published', publishedVersion: 1, definition: { schemaVersion: 1, kind: 'dashboard', name: 'Previous session report', widgets: [] } };
    const first = mockClient({ listArtifacts: vi.fn().mockResolvedValue([published]) });
    const second = mockClient({ listArtifacts: vi.fn().mockReturnValue(new Promise(() => {})) });
    const view = render(<ArtifactLibrary client={first} onOpen={() => {}} />);
    expect(await screen.findByText('Previous session report')).toBeTruthy();
    view.rerender(<ArtifactLibrary client={second} onOpen={() => {}} />);
    expect(screen.queryByText('Previous session report')).toBeNull();
    expect(screen.getByText('Loading saved reports…')).toBeTruthy();
  });
});

describe('Bar visual correctness', () => {
  it('draws negative values from a zero baseline instead of hiding their sign', async () => {
    render(<ResultVisual type="bar" result={{ ...result, rows: [{ region: 'Returns', value: -100 }, { region: 'Orders', value: 100 }] }} />);
    expect(screen.getByRole('img', { name: 'Revenue by Region' })).toBeTruthy();
    expect(await screen.findByText('Returns')).toBeTruthy();
    expect(screen.getAllByText('-100').length).toBeGreaterThan(0);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows the same data as a table on request', () => {
    render(<ResultVisual type="bar" view="table" result={result} />);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByText('North')).toBeTruthy();
  });
});

describe('Line and Pie visual correctness', () => {
  const timeSeriesResult: QueryResult = {
    columns: [{ id: 'month', label: 'Month', dataType: 'string' }, { id: 'sales', label: 'Sales', dataType: 'decimal' }],
    rows: [{ month: 'Jan', sales: 150 }, { month: 'Feb', sales: 280 }, { month: 'Mar', sales: 210 }],
    hasMore: false,
  };

  it('renders a line chart as an SVG with an accessible name', async () => {
    render(<ResultVisual type="line" result={timeSeriesResult} />);
    const chart = screen.getByRole('img', { name: /Sales over Month/i });
    expect(await screen.findByText('Jan')).toBeTruthy();
    expect(screen.getByText('Feb')).toBeTruthy();
    expect(screen.getByText('Mar')).toBeTruthy();
    expect(chart.querySelector('svg')).toBeTruthy();
  });

  it('renders a donut chart with a legend and percentage shares', async () => {
    render(<ResultVisual type="pie" result={timeSeriesResult} />);
    expect(screen.getByRole('img', { name: /Sales by Month/i })).toBeTruthy();
    // 280 / (150 + 280 + 210) = 280 / 640 = 43.8%
    expect((await screen.findAllByText(/43\.8%/)).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/%\s+Jan/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/%\s+Mar/).length).toBeGreaterThan(0);
  });

  it('preserves the sign of negative values in pie chart by falling back to table', () => {
    render(<ResultVisual type="pie" result={{ ...result, rows: [{ region: 'North', value: 200 }, { region: 'Deficits', value: -50 }] }} />);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByText('-50')).toBeTruthy();
    expect(screen.getByText('Negative values are shown in a table to preserve their sign.')).toBeTruthy();
  });
});

describe('ReportViewer', () => {
  function artifact(id: string): ArtifactResponse {
    return { id, revision: 1, status: 'published', publishedVersion: 1, definition: { schemaVersion: 1, kind: 'report', name: id, page: { size: 'A4', orientation: 'portrait' }, components: [{ id: 'table-1', type: 'table', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'value' }], filters: [], sort: [], limit: 100 } }] } };
  }

  it('uses published execution and ignores a stale artifact response after changing ids', async () => {
    let resolveFirst!: (value: ArtifactResponse) => void;
    const first = new Promise<ArtifactResponse>(resolve => { resolveFirst = resolve; });
    const executeArtifact = vi.fn().mockResolvedValue(result);
    const client = mockClient({ getPublishedArtifact: vi.fn().mockImplementation((id: string) => id === 'old-report' ? first : Promise.resolve(artifact(id))), executeArtifact });
    const view = render(<ReportViewer client={client} artifactId="old-report" />);
    view.rerender(<ReportViewer client={client} artifactId="current-report" />);
    expect(await screen.findByRole('heading', { name: 'current-report' })).toBeTruthy();
    resolveFirst(artifact('old-report'));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'old-report' })).toBeNull());
    expect(executeArtifact).toHaveBeenCalledWith('current-report', 'table-1', 1, expect.any(AbortSignal));
    expect(client.query).not.toHaveBeenCalled();
  });

  it('does not display mixed publication results and reloads the snapshot only on explicit retry', async () => {
    const getPublishedArtifact = vi.fn().mockResolvedValueOnce(artifact('changing-report')).mockResolvedValue({ ...artifact('changing-report'), publishedVersion: 2 });
    const executeArtifact = vi.fn().mockRejectedValueOnce(new ReportingError(409, 'publication_conflict', 'Report changed. Reload the published version.')).mockResolvedValue(result);
    render(<ReportViewer client={mockClient({ getPublishedArtifact, executeArtifact })} artifactId="changing-report" />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('North')).toBeNull();
    expect(executeArtifact).toHaveBeenCalledWith('changing-report', 'table-1', 1, expect.any(AbortSignal));
    expect(getPublishedArtifact).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('North')).toBeTruthy();
    expect(executeArtifact).toHaveBeenLastCalledWith('changing-report', 'table-1', 2, expect.any(AbortSignal));
    expect(screen.getByText('Version 2')).toBeTruthy();
  });

  it('renders published report v2 page furniture, formats and grouped totals', async () => {
    const report: ArtifactDefinition = {
      schemaVersion: 2,
      kind: 'report',
      name: 'Published report',
      page: { size: 'A4', orientation: 'landscape', marginsMm: { topMm: 10, rightMm: 10, bottomMm: 10, leftMm: 10 }, header: 'Report header', footer: 'Report footer', showPageNumber: true },
      components: [{ id: 'table-1', type: 'table', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'drp_m_0' }], filters: [], sort: [], limit: 500 } }],
      grouping: { field: 'region', showSubtotals: true, showGrandTotal: true },
      formats: [{ columnId: 'drp_m_0', format: 'currency', currencyCode: 'USD', decimalPlaces: 2 }],
    };
    const artifact: ArtifactResponse = { id: 'published-v2', revision: 2, status: 'published', publishedVersion: 1, definition: report };
    const queryResult: QueryResult = {
      columns: [{ id: 'region', label: 'Region', dataType: 'string' }, { id: 'drp_m_0', label: 'sum Revenue', dataType: 'decimal' }],
      rows: [{ region: 'North', drp_m_0: 500 }, { region: 'South', drp_m_0: 300 }],
      hasMore: false,
    };
    render(<ReportViewer client={mockClient({
      getPublishedArtifact: vi.fn().mockResolvedValue(artifact),
      executeArtifact: vi.fn().mockResolvedValue(queryResult),
    })} artifactId="published-v2" />);

    expect(await screen.findByText('Report header')).toBeTruthy();
    expect(screen.getByText('Report footer')).toBeTruthy();
    expect(screen.getByText('Page 1')).toBeTruthy();
    expect(screen.getByText('Region · North subtotal')).toBeTruthy();
    expect(screen.getByText('Grand total')).toBeTruthy();
    expect(screen.getAllByText('$800.00').length).toBe(1);
  });

  it('exports the displayed publication version and retries the selected file format', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:report');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const exportArtifact = vi.fn()
      .mockRejectedValueOnce(new ReportingError(409, 'publication_conflict', 'Publication changed. Reload before exporting.'))
      .mockResolvedValueOnce(new Blob(['xlsx']));
    render(<ReportViewer client={mockClient({
      getPublishedArtifact: vi.fn().mockResolvedValue({ ...artifact('export-report'), publishedVersion: 4 }),
      executeArtifact: vi.fn().mockResolvedValue(result),
      exportArtifact,
    })} artifactId="export-report" />);

    await screen.findByRole('heading', { name: 'export-report' });
    fireEvent.click(screen.getByRole('button', { name: 'Export Excel' }));
    expect(await screen.findByText('Publication changed. Reload before exporting.')).toBeTruthy();
    expect(exportArtifact).toHaveBeenCalledWith('export-report', 'xlsx', 4);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob)));
    expect(exportArtifact).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:report');
  });

  it('renders a published dashboard with all five visual types in responsive grid', async () => {
    const dashboardDef: ArtifactDefinition = {
      schemaVersion: 1,
      kind: 'dashboard',
      name: 'Omni Dashboard',
      widgets: [
        { id: 'w-kpi', type: 'kpi', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: [], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'val' }], filters: [], sort: [], limit: 1 }, layout: { x: 0, y: 0, w: 4, h: 2 } },
        { id: 'w-bar', type: 'bar', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'val' }], filters: [], sort: [], limit: 10 }, layout: { x: 4, y: 0, w: 8, h: 4 } },
        { id: 'w-line', type: 'line', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'val' }], filters: [], sort: [], limit: 10 }, layout: { x: 0, y: 4, w: 6, h: 4 } },
        { id: 'w-pie', type: 'pie', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'val' }], filters: [], sort: [], limit: 10 }, layout: { x: 6, y: 4, w: 6, h: 4 } },
        { id: 'w-table', type: 'table', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'val' }], filters: [], sort: [], limit: 10 }, layout: { x: 0, y: 8, w: 12, h: 4 } },
      ],
    };
    const publishedArtifact: ArtifactResponse = {
      id: 'dash-published',
      revision: 1,
      status: 'published',
      publishedVersion: 1,
      definition: dashboardDef,
    };
    const executeArtifact = vi.fn().mockImplementation((_, widgetId) => {
      if (widgetId === 'w-kpi') return Promise.resolve({ columns: [{ id: 'val', label: 'Revenue', dataType: 'decimal' }], rows: [{ val: 1250 }], hasMore: false });
      return Promise.resolve({
        columns: [{ id: 'region', label: 'Region', dataType: 'string' }, { id: 'val', label: 'Revenue', dataType: 'decimal' }],
        rows: [{ region: 'North', val: 750 }, { region: 'South', val: 500 }],
        hasMore: false,
      });
    });

    render(<ReportViewer client={mockClient({
      getPublishedArtifact: vi.fn().mockResolvedValue(publishedArtifact),
      executeArtifact,
    })} artifactId="dash-published" />);

    expect(await screen.findByRole('heading', { name: 'Omni Dashboard' })).toBeTruthy();
    expect(screen.getByText('1,250')).toBeTruthy();
    expect(screen.getAllByText('North').length).toBeGreaterThan(0);
    expect(screen.getAllByText('South').length).toBeGreaterThan(0);
  });
});

describe('Dashboard draft workflow in Studio', () => {
  it('opens and reloads a saved dashboard draft from library allowing layout edits', async () => {
    const dashboardDef: ArtifactDefinition = {
      schemaVersion: 1,
      kind: 'dashboard',
      name: 'Custom Team Dashboard',
      widgets: [
        { id: 'kpi-1', type: 'kpi', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: [], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'val' }], filters: [], sort: [], limit: 1 }, layout: { x: 0, y: 0, w: 4, h: 2 } },
        { id: 'table-1', type: 'table', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'val' }], filters: [], sort: [], limit: 10 }, layout: { x: 4, y: 0, w: 8, h: 4 } },
      ],
    };
    const savedDraft: ArtifactResponse = {
      id: 'draft-dash-1',
      revision: 2,
      status: 'draft',
      publishedVersion: null,
      definition: dashboardDef,
    };

    const getArtifact = vi.fn().mockResolvedValue(savedDraft);
    const saveArtifact = vi.fn().mockResolvedValue({ ...savedDraft, revision: 3 });
    const client = mockClient({
      listArtifacts: vi.fn().mockResolvedValue([savedDraft]),
      getArtifact,
      saveArtifact,
    });

    render(<ReportStudio client={client} />);
    await screen.findByText('Custom Team Dashboard');
    fireEvent.click(screen.getByRole('button', { name: /Custom Team Dashboard/i }));

    expect(await screen.findByDisplayValue('Custom Team Dashboard')).toBeTruthy();
    expect(screen.getByText('Dashboard draft loaded. Edit widgets, adjust layouts, and save revision.')).toBeTruthy();
    expect(screen.getByText('Revision 2')).toBeTruthy();
  });

  it('resizes and positions the selected visual from the Format tab', async () => {
    const client = mockClient();
    render(<ReportStudio client={client} />);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(false));

    // Switch to Dashboard mode; the first visual (KPI card) is selected
    fireEvent.click(screen.getByRole('button', { name: /Dashboard/i }));
    expect(await screen.findByRole('main', { name: 'Dashboard canvas' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Format' }));

    fireEvent.click(screen.getByRole('button', { name: 'Full' }));
    expect(await screen.findByText('KPI card · 12/12 cols')).toBeTruthy();
    // The full-width KPI pushes the bar chart below it.
    const cellOf = (name: string) => screen.getByRole('region', { name }).closest('.drp-bi-cell')!.getAttribute('data-layout');
    expect(cellOf('Revenue')).toBe('0,0,12,2');
    expect(cellOf('Revenue by Region')).toBe('4,2,8,4');

    // Moving the bar chart to row 1 puts the KPI card below it.
    fireEvent.click(screen.getByRole('button', { name: 'Revenue by Region' }));
    fireEvent.change(screen.getByLabelText('Row'), { target: { value: '1' } });
    expect(cellOf('Revenue by Region')).toBe('4,0,8,4');
    expect(cellOf('Revenue')).toBe('0,4,12,2');
  });

  it('renders date range slicer and applies date preset filters', async () => {
    const datasetsWithDate: DatasetDefinition[] = [{
      schemaVersion: 1,
      id: 'sales.orders',
      version: 1,
      name: 'Sales orders',
      description: 'Reviewed sample orders.',
      grain: 'One row per order',
      fields: [
        { id: 'order_date', label: 'Order Date', dataType: 'date', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
        { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
        { id: 'revenue', label: 'Revenue', dataType: 'decimal', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
      ]
    }];
    const queryMock = vi.fn().mockResolvedValue(result);
    const client = mockClient({ listDatasets: vi.fn().mockResolvedValue(datasetsWithDate), query: queryMock });

    render(<ReportStudio client={client} />);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(false));

    // Switch to Dashboard mode
    fireEvent.click(screen.getByRole('button', { name: /Dashboard/i }));
    // The date slicer lives in the Filters pane, which starts collapsed.
    fireEvent.click(await screen.findByRole('button', { name: 'Expand Filters pane' }));
    expect(await screen.findByRole('region', { name: 'Date Range Slicer' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Last 7 Days' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Last 30 Days' })).toBeTruthy();

    // Click 'Last 7 Days' preset
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 Days' }));
    await waitFor(() => {
      const callsWithDateFilter = queryMock.mock.calls.filter(call =>
        call[0]?.filters?.some((f: any) => f.field === 'order_date' && f.op === 'gte')
      );
      expect(callsWithDateFilter.length).toBeGreaterThan(0);
    });
  });

  it('configures visual options (theme, color, data labels) in Property Inspector', async () => {
    const createArtifact = vi.fn().mockImplementation(async (definition: ArtifactDefinition) => ({
      id: 'dash-opt-1', revision: 1, status: 'draft', definition, publishedVersion: null
    }));
    const client = mockClient({ createArtifact });

    render(<ReportStudio client={client} />);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(false));

    // Switch to Dashboard mode and open the Format tab of the selected visual
    fireEvent.click(screen.getByRole('button', { name: /Dashboard/i }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Format' }));

    // Check theme picker chips
    const oceanChip = screen.getByRole('button', { name: /Ocean/i });
    fireEvent.click(oceanChip);
    expect(screen.getByRole('button', { name: /Ocean/i }).getAttribute('aria-pressed')).toBe('true');

    // The KPI card has no data labels; the bar chart does
    expect(screen.queryByLabelText(/Show data labels/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Revenue by Region' }));
    expect(screen.getByLabelText(/Show data labels/i)).toBeTruthy();

    // Save draft
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(createArtifact).toHaveBeenCalled());

    const savedDef = createArtifact.mock.calls[0]![0];
    expect(savedDef.kind).toBe('dashboard');
    expect(savedDef.schemaVersion).toBe(2);
    expect(savedDef.pages[0].widgets[0].options?.colorTheme).toBe('ocean');
  });
});


describe('Dashboard visual designer', () => {
  async function openDashboard(client: ReportingClient) {
    render(<ReportStudio client={client} />);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(false));
    // Count only dashboard queries: the report preview may already have run in Report mode.
    (client.query as unknown as { mockClear?: () => void }).mockClear?.();
    fireEvent.click(screen.getByRole('button', { name: /Dashboard/i }));
    expect(await screen.findByRole('main', { name: 'Dashboard canvas' })).toBeTruthy();
  }

  it('previews every visual automatically and refreshes only the visual whose fields changed', async () => {
    const withCategory: DatasetDefinition[] = [{ ...datasets[0]!, fields: [...datasets[0]!.fields, { id: 'category', label: 'Category', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true }] }];
    const query = vi.fn().mockResolvedValue(result);
    await openDashboard(mockClient({ query, listDatasets: vi.fn().mockResolvedValue(withCategory) }));
    await waitFor(() => expect(query).toHaveBeenCalledTimes(3));
    expect(screen.queryByText('Refresh preview to see data')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Revenue by Region' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Region from Category' }));
    expect(await screen.findByText(/to draw this bar chart/)).toBeTruthy();
    expect(screen.getByText('Required')).toBeTruthy();

    // Putting the same field back reuses the cached result instead of querying again.
    await pickOption('Add a field to Category', { value: 'region' });
    expect(screen.queryByText(/to draw this bar chart/)).toBeNull();

    // A different category replaces Region and refreshes this visual only.
    await pickOption('Add a field to Category', { value: 'category' });
    expect(await screen.findByText(/Category replaced Region/)).toBeTruthy();
    await waitFor(() => expect(query).toHaveBeenCalledTimes(4));
    expect(query.mock.calls[3]![0]).toMatchObject({ dimensions: ['category'], measures: [{ field: 'revenue' }] });
  });

  it('changes visual type without losing fields the new visual cannot show', async () => {
    await openDashboard(mockClient());
    fireEvent.click(screen.getByRole('button', { name: 'Revenue by Region' }));

    fireEvent.click(screen.getByRole('radio', { name: 'Pie chart' }));
    expect(await screen.findByText('Pie chart · 6/12 cols')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Pie chart' }).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByRole('radio', { name: 'KPI card' }));
    expect(await screen.findByText(/1 field is set aside/)).toBeTruthy();
    expect(screen.getAllByText('KPI card · 4/12 cols').length).toBe(2);

    fireEvent.click(screen.getByRole('radio', { name: 'Bar chart' }));
    expect(await screen.findByText('Bar chart · 8/12 cols')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Revenue by Region' })).toBeTruthy();
  });

  it('adds visuals from the Visualizations pane and explains fields a visual cannot use', async () => {
    const createArtifact = vi.fn().mockImplementation(async (definition: ArtifactDefinition) => ({ id: 'dash-2', revision: 1, status: 'draft', definition, publishedVersion: null }));
    await openDashboard(mockClient({ createArtifact }));

    fireEvent.click(screen.getByRole('button', { name: 'Add Line chart' }));
    expect(await screen.findByText(/Line chart added/)).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Line chart' }).getAttribute('aria-checked')).toBe('true');
    // Region is not a date, so the designer suggests a bar chart instead.
    expect(screen.getByText(/Region is not a date/)).toBeTruthy();

    // A KPI card has no category, so a category field is refused with a reason.
    fireEvent.click(screen.getAllByRole('button', { name: 'Revenue' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Expand Data pane' }));
    fireEvent.click(screen.getByRole('button', { name: 'Region, Text' }));
    expect(screen.getByText(/shows a single number/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(createArtifact).toHaveBeenCalled());
    const saved = createArtifact.mock.calls[0]![0] as Extract<ArtifactDefinition, { kind: 'dashboard' }>;
    const savedWidgets = saved.schemaVersion === 2 ? saved.pages[0]!.widgets : [];
    expect(savedWidgets.map(widget => widget.type)).toEqual(['kpi', 'bar', 'table', 'line']);
    expect(savedWidgets[0]!.query.dimensions).toEqual([]);
    // Dashboard v2: every widget carries its field wells.
    expect(savedWidgets[1]!.encoding).toEqual({ category: ['region'], values: ['drp_m_0'] });
    expect(savedWidgets[3]!.encoding.category).toHaveLength(1);
  });

  it('brings the Visualizations pane into view and focuses it when an empty visual asks to choose fields', async () => {
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    try {
      await openDashboard(mockClient());
      fireEvent.click(screen.getByRole('button', { name: 'Revenue by Region' }));
      fireEvent.click(screen.getByRole('button', { name: 'Remove Region from Category' }));
      expect(await screen.findByText(/to draw this bar chart/)).toBeTruthy();
      // The user then looks at another visual and collapses the pane; in a narrow container it also sits below the canvas.
      fireEvent.click(screen.getByRole('button', { name: 'Region and Revenue' }));
      fireEvent.click(screen.getByRole('button', { name: 'Collapse Visualizations pane' }));
      scrollIntoView.mockClear();

      fireEvent.click(screen.getByRole('button', { name: 'Choose fields' }));
      const pane = screen.getByRole('region', { name: 'Visualizations' });
      await waitFor(() => expect(document.activeElement).toBe(pane));
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(screen.getByRole('button', { name: 'Collapse Visualizations pane' }).getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByRole('tab', { name: /Build/ }).getAttribute('aria-selected')).toBe('true');
      expect(selectTrigger('Add a field to Category')).toBeTruthy();
    } finally {
      scrollIntoView.mockRestore();
    }
  });

  it('moves and resizes visuals with the keyboard, and undoes and redoes layout changes', async () => {
    await openDashboard(mockClient());
    const cellOf = (name: string) => screen.getByRole('region', { name }).closest('.drp-bi-cell')!.getAttribute('data-layout');
    expect(cellOf('Revenue by Region')).toBe('4,0,8,4');

    const handle = screen.getByRole('button', { name: 'Move Revenue by Region' });
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    // Moving down over the table swaps with it: the table moves up, the chart goes below.
    expect(cellOf('Revenue by Region')).toBe('4,6,8,4');
    expect(cellOf('Region and Revenue')).toBe('0,2,12,4');
    expect(screen.getByText(/Moved Revenue by Region: column 5, row 7/)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Revenue by Region' }), { key: 'ArrowRight', shiftKey: true });
    // Already at the right edge: the width cannot grow.
    expect(cellOf('Revenue by Region')).toBe('4,6,8,4');
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Revenue by Region' }), { key: 'ArrowDown', shiftKey: true });
    expect(cellOf('Revenue by Region')).toBe('4,6,8,5');

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(cellOf('Revenue by Region')).toBe('4,6,8,4');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(cellOf('Revenue by Region')).toBe('4,0,8,4');
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(cellOf('Revenue by Region')).toBe('4,6,8,4');
  });

  it('duplicates and removes visuals from the visual menu and shortcuts, and collapses panes', async () => {
    const createArtifact = vi.fn().mockImplementation(async (definition: ArtifactDefinition) => ({ id: 'dash-3', revision: 1, status: 'draft', definition, publishedVersion: null }));
    await openDashboard(mockClient({ createArtifact }));

    fireEvent.keyDown(screen.getByRole('button', { name: 'More options for Revenue by Region' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Duplicate/ }));
    expect(await screen.findByText('Revenue by Region duplicated.')).toBeTruthy();
    expect(screen.getAllByRole('region', { name: 'Revenue by Region' })).toHaveLength(2);

    // Delete on the selected visual removes it; undo brings it back.
    const copy = screen.getAllByRole('region', { name: 'Revenue by Region' })[1]!;
    fireEvent.keyDown(copy.querySelector('.drp-widget-select')!, { key: 'Delete' });
    expect(screen.getAllByRole('region', { name: 'Revenue by Region' })).toHaveLength(1);
    expect(screen.getByText(/removed. Undo/)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('region', { name: 'Revenue by Region' }).querySelector('.drp-widget-select')!, { key: 'd', ctrlKey: true });
    expect(screen.getAllByRole('region', { name: 'Revenue by Region' })).toHaveLength(2);

    // The Data pane starts collapsed on windows narrower than 1280 px (jsdom is 1024 px wide).
    fireEvent.click(screen.getByRole('button', { name: 'Expand Data pane' }));
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Data pane' }));
    expect(screen.queryByLabelText('Published dataset')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Data pane' }));
    expect(screen.getByLabelText('Published dataset')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^. Full screen$/ }));
    expect(screen.getByRole('button', { name: /Exit full screen/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Report library')).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByRole('button', { name: /^. Full screen$/ }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Report library')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(createArtifact).toHaveBeenCalled());
    const saved = createArtifact.mock.calls[0]![0] as Extract<ArtifactDefinition, { kind: 'dashboard' }>;
    const savedWidgets = saved.schemaVersion === 2 ? saved.pages[0]!.widgets : [];
    expect(savedWidgets).toHaveLength(4);
    expect(new Set(savedWidgets.map(widget => widget.id)).size).toBe(4);
  });

  it('adds any visual from the gallery, splits it by a legend, renames it and saves dashboard v2', async () => {
    const withCategory: DatasetDefinition[] = [{ ...datasets[0]!, fields: [...datasets[0]!.fields, { id: 'category', label: 'Category', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true }] }];
    const createArtifact = vi.fn().mockImplementation(async (definition: ArtifactDefinition) => ({ id: 'dash-4', revision: 1, status: 'draft', definition, publishedVersion: null }));
    await openDashboard(mockClient({ createArtifact, listDatasets: vi.fn().mockResolvedValue(withCategory) }));

    fireEvent.click(screen.getByRole('button', { name: 'More visuals' }));
    expect(screen.getByRole('dialog', { name: 'All visuals' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add Stacked column chart' }));
    expect(await screen.findByText(/Stacked column chart added/)).toBeTruthy();
    // A new stacked chart starts with a Legend field from the dataset.
    expect(await screen.findByRole('button', { name: 'Revenue by Region and Category' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Category from Legend' }));
    expect(await screen.findByText('A stacked chart needs a Legend field, or two or more values.')).toBeTruthy();
    await pickOption('Add a field to Legend', { value: 'category' });
    const title = await screen.findByRole('button', { name: 'Revenue by Region and Category' });
    expect(screen.queryByText('A stacked chart needs a Legend field, or two or more values.')).toBeNull();

    // Rename on the card (F2), then clear the title in Format to go back to the automatic one.
    fireEvent.keyDown(title, { key: 'F2' });
    const input = screen.getByLabelText('Title of Revenue by Region and Category');
    fireEvent.change(input, { target: { value: 'Mix by region' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByRole('button', { name: 'Mix by region' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(createArtifact).toHaveBeenCalled());
    const saved = createArtifact.mock.calls[0]![0] as Extract<ArtifactDefinition, { kind: 'dashboard'; schemaVersion: 2 }>;
    const stacked = saved.pages[0]!.widgets.find(widget => widget.type === 'stackedColumn')!;
    expect(stacked.title).toBe('Mix by region');
    expect(stacked.encoding).toEqual({ category: ['region'], series: 'category', values: ['drp_m_0'] });
    expect(stacked.query.dimensions).toEqual(['region', 'category']);
  });

  it('keeps a filter chosen while a changed visual is still refreshing', async () => {
    const query = vi.fn().mockResolvedValue({ ...result, rows: [{ region: 'North', value: 300 }, { region: 'South', value: 200 }] });
    await openDashboard(mockClient({ query }));
    await waitFor(() => expect(query).toHaveBeenCalledTimes(3));
    fireEvent.click(screen.getByRole('button', { name: 'More visuals' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Slicer' }));
    const north = await screen.findByRole('checkbox', { name: 'North' });
    // The next refresh (after a visual type change) answers only when the test says so.
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    query.mockImplementationOnce(async () => { await pending; return result; });
    fireEvent.click(screen.getByRole('button', { name: 'Revenue by Region' }));
    const before = query.mock.calls.length;
    fireEvent.click(screen.getByRole('radio', { name: 'KPI card' }));
    await waitFor(() => expect(query.mock.calls.length).toBeGreaterThan(before), { timeout: 2000 });
    fireEvent.click(north);
    expect(await screen.findByText(/Filtered by/, { selector: '.drp-filter-banner-text' })).toBeTruthy();
    await act(async () => { release(); await pending; });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.getByText(/Filtered by/, { selector: '.drp-filter-banner-text' })).toBeTruthy();
  });

  it('filters the other visuals with a slicer', async () => {
    const query = vi.fn().mockResolvedValue({ ...result, rows: [{ region: 'North', value: 300 }, { region: 'South', value: 200 }] });
    await openDashboard(mockClient({ query }));
    await waitFor(() => expect(query).toHaveBeenCalledTimes(3));
    fireEvent.click(screen.getByRole('button', { name: 'More visuals' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Slicer' }));
    const north = await screen.findByRole('checkbox', { name: 'North' });
    expect(query.mock.calls.at(-1)![0]).toMatchObject({ dimensions: ['region'], measures: [] });
    const before = query.mock.calls.length;
    fireEvent.click(north);
    expect(await screen.findByText(/Filtered by/, { selector: '.drp-filter-banner-text' })).toBeTruthy();
    await waitFor(() => expect(query.mock.calls.length).toBe(before + 3));
    // The slicer itself is not filtered; the three other visuals get an `in` filter.
    for (const call of query.mock.calls.slice(before)) expect(call[0].filters).toEqual([{ field: 'region', op: 'in', value: ['North'] }]);
    expect((screen.getByRole('checkbox', { name: 'South' }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    await waitFor(() => expect(screen.queryByText(/Filtered by/, { selector: '.drp-filter-banner-text' })).toBeNull());
  });
  it('groups dates by month, keeps the top items and drills from months to days', async () => {
    const withDate: DatasetDefinition[] = [{ ...datasets[0]!, fields: [...datasets[0]!.fields, { id: 'order_date', label: 'Order date', dataType: 'date', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true }] }];
    const query = vi.fn().mockImplementation(async (request: QueryRequest) => request.timeGrains?.order_date === 'month'
      ? { columns: [{ id: 'order_date', label: 'Order date', dataType: 'date' }, { id: 'drp_m_0', label: 'Revenue', dataType: 'decimal' }], rows: [{ order_date: '2026-01-01', drp_m_0: 300 }, { order_date: '2026-02-01', drp_m_0: 200 }], hasMore: false }
      : result);
    await openDashboard(mockClient({ query, listDatasets: vi.fn().mockResolvedValue(withDate) }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Line chart' }));
    expect(await screen.findByText(/Line chart added/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Analytics' }));

    await pickOption('Group Order date by', { value: 'month' });
    await waitFor(() => expect(query.mock.calls.some(call => call[0].timeGrains?.order_date === 'month')).toBe(true));
    fireEvent.click(screen.getByLabelText('Show only the top or bottom items'));
    await waitFor(() => expect(query.mock.calls.at(-1)![0].topN).toEqual({ by: 'drp_m_0', n: 10, direction: 'top' }));

    fireEvent.click(screen.getByLabelText(/Drill through smaller periods/));
    const drillToggle = await screen.findByRole('button', { name: 'Drill down on click in Revenue by Order date' });
    fireEvent.click(drillToggle);
    expect(drillToggle.getAttribute('aria-pressed')).toBe('true');
    const chart = await screen.findByRole('group', { name: 'Revenue over Order date' });
    await waitFor(() => expect(chart.querySelectorAll('text').length).toBeGreaterThan(0));
    const before = query.mock.calls.length;
    await act(async () => {
      fireEvent.keyDown(chart, { key: 'Home' });
      fireEvent.keyDown(chart, { key: 'Enter' });
    });
    await waitFor(() => expect(query.mock.calls.length).toBeGreaterThan(before));
    const drilled = query.mock.calls.at(-1)![0] as QueryRequest;
    expect(drilled.timeGrains).toEqual({ order_date: 'day' });
    expect(drilled.filters).toEqual([{ field: 'order_date', op: 'gte', value: '2026-01-01' }, { field: 'order_date', op: 'lt', value: '2026-02-01' }]);
    expect(screen.getByText(/Jan 2026 ›/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Drill up in Revenue by Order date' }));
    await waitFor(() => expect(screen.queryByText(/Jan 2026 ›/)).toBeNull());
  });

  it('adds, renames and switches pages, keeps filters per level and saves them', async () => {
    const createArtifact = vi.fn().mockImplementation(async (definition: ArtifactDefinition) => ({ id: 'dash-5', revision: 1, status: 'draft', definition, publishedVersion: null }));
    const query = vi.fn().mockResolvedValue(result);
    await openDashboard(mockClient({ createArtifact, query }));
    await waitFor(() => expect(query).toHaveBeenCalledTimes(3));

    fireEvent.click(screen.getByRole('button', { name: 'Expand Filters pane' }));
    const allPages = screen.getByRole('group', { name: 'Filters on all pages' });
    fireEvent.click(within(allPages).getByRole('button', { name: '+ Add filter' }));
    fireEvent.change(within(allPages).getByLabelText('Filter value'), { target: { value: 'North' } });
    // Every visual reruns with the report filter.
    await waitFor(() => expect(query.mock.calls.slice(3).filter(call => call[0].filters.some((filter: { value: unknown }) => filter.value === 'North')).length).toBe(3));

    fireEvent.click(screen.getByRole('button', { name: 'Add page' }));
    expect(await screen.findByRole('tab', { name: 'Page 2' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Page 2' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.doubleClick(screen.getByRole('tab', { name: 'Page 2' }));
    const rename = screen.getByLabelText('Name of Page 2');
    fireEvent.change(rename, { target: { value: 'Details' } });
    fireEvent.keyDown(rename, { key: 'Enter' });
    expect(await screen.findByRole('tab', { name: 'Details' })).toBeTruthy();
    expect(screen.getAllByRole('region').filter(region => region.classList.contains('drp-visual'))).toHaveLength(1);

    fireEvent.click(screen.getByRole('tab', { name: 'Page 1' }));
    expect(await screen.findByRole('region', { name: 'Revenue by Region' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(createArtifact).toHaveBeenCalled());
    const saved = createArtifact.mock.calls[0]![0] as Extract<ArtifactDefinition, { kind: 'dashboard'; schemaVersion: 2 }>;
    expect(saved.pages.map(page => [page.name, page.widgets.length])).toEqual([['Page 1', 3], ['Details', 1]]);
    expect(saved.filters).toEqual([{ field: 'region', op: 'eq', value: 'North' }]);
    expect(new Set(saved.pages.flatMap(page => page.widgets.map(widget => widget.id))).size).toBe(4);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Details' })).toBeNull());
  });

  // ADR-033 phase 2: every label the author reads comes from the studio catalog.
  it('shows the report designer in Vietnamese under a vi LocaleProvider', async () => {
    render(<LocaleProvider locale="vi"><ReportStudio client={mockClient()} /></LocaleProvider>);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Lưu bản nháp' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole('button', { name: 'Xuất bản' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '↻ Làm mới xem trước' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Danh sách dataset', level: 2 })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Thuộc tính', level: 2 })).toBeTruthy();
    expect(screen.getByRole('main', { name: 'Khung thiết kế' })).toBeTruthy();
    expect(screen.getByLabelText('Dataset đã xuất bản')).toBeTruthy();
    // The author's own report title is never translated; the English chrome is gone.
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
    expect((screen.getByLabelText('TÊN BÁO CÁO') as HTMLInputElement).value).toBe('Sales orders');
  });

  it('names the dashboard visual types in Vietnamese through useVisualText', async () => {
    render(<LocaleProvider locale="vi"><ReportStudio client={mockClient()} /></LocaleProvider>);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Lưu bản nháp' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: /Dashboard/i }));
    expect(await screen.findByRole('main', { name: 'Khung dashboard' })).toBeTruthy();
    // "KPI card" is translated by the visuals catalog, not read off the registry.
    expect(await screen.findByText('Thẻ KPI · 4/12 cột')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Dựng' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Thêm trang' })).toBeTruthy();
  });

  it('syncs the Data pane to the opened dashboard dataset, keeps at most two right panes below 1680px, and shows visual count status', async () => {
    const second: DatasetDefinition = {
      schemaVersion: 1, id: 'hr.employee_profile', version: 1, name: 'Employee profile', description: 'Active employees.', grain: 'One row per employee',
      fields: [
        { id: 'department', label: 'Department', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
        { id: 'headcount', label: 'Headcount', dataType: 'integer', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
      ],
    };
    const dashboard: ArtifactResponse = {
      id: 'dash-hr', revision: 4, status: 'published', publishedVersion: 1,
      definition: {
        schemaVersion: 2, kind: 'dashboard', name: 'HR Dashboard',
        pages: [{
          id: 'p1', name: 'Page 1',
          widgets: [
            { id: 'kpi-1', type: 'kpi', title: 'Total staff', query: { schemaVersion: 1, datasetId: 'hr.employee_profile', dimensions: [], measures: [{ field: 'headcount', aggregation: 'sum', alias: 'm0' }], filters: [], sort: [], limit: 1 }, encoding: { values: ['m0'] }, layout: { x: 0, y: 0, w: 4, h: 2 } },
            { id: 'bar-1', type: 'bar', title: 'By dept', query: { schemaVersion: 1, datasetId: 'hr.employee_profile', dimensions: ['department'], measures: [{ field: 'headcount', aggregation: 'sum', alias: 'm0' }], filters: [], sort: [], limit: 50 }, encoding: { category: ['department'], values: ['m0'] }, layout: { x: 4, y: 0, w: 8, h: 4 } },
          ],
        }],
      },
    };
    const query = vi.fn().mockResolvedValue({
      columns: [{ id: 'department', label: 'Department', dataType: 'string' }, { id: 'm0', label: 'Headcount', dataType: 'integer' }],
      rows: [{ department: 'Engineering', m0: 42 }],
      hasMore: false,
    });
    const client = mockClient({ listDatasets: vi.fn().mockResolvedValue([datasets[0]!, second]), getArtifact: vi.fn().mockResolvedValue(dashboard), query });
    render(<ReportStudio client={client} showLibrary={false} request={{ action: 'open', id: 'dash-hr', nonce: 1 }} />);

    expect(await screen.findByText('● Live · 2 visuals')).toBeTruthy();
    // Expand Data pane: must show hr.employee_profile, NOT datasets[0] (sales.orders).
    fireEvent.click(screen.getByRole('button', { name: 'Expand Data pane' }));
    expect(selectedValue('Published dataset')).toBe('hr.employee_profile');
    // Expanding Filters below 1680px auto-collapses Data so the canvas never implodes with 3 panes open.
    fireEvent.click(screen.getByRole('button', { name: 'Expand Filters pane' }));
    expect(screen.getByRole('button', { name: 'Expand Data pane' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Collapse Filters pane' })).toBeTruthy();
  });

  it('adds inline search and selected counter to a slicer with more than 6 values', () => {
    const slicerResult: QueryResult = {
      columns: [{ id: 'dept', label: 'Department', dataType: 'string' }],
      rows: ['Admin', 'Assembly A', 'Assembly B', 'Finance', 'HR', 'IT', 'Sales', 'Support'].map(dept => ({ dept })),
      hasMore: false,
    };
    const onSelectValues = vi.fn();
    render(<ResultVisual
      result={slicerResult}
      type="slicer"
      encoding={{ category: ['dept'] }}
      activeFilter={{ field: 'dept', value: 'Finance', values: ['Finance'] }}
      onSelectValues={onSelectValues}
    />);
    const search = screen.getByRole('searchbox', { name: 'Search Department' });
    expect(screen.getByText('1 / 8')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'Assembly' } });
    expect(screen.getByLabelText('Assembly A')).toBeTruthy();
    expect(screen.getByLabelText('Assembly B')).toBeTruthy();
    expect(screen.queryByLabelText('Finance')).toBeNull();
    fireEvent.change(search, { target: { value: 'NoSuchDept' } });
    expect(screen.getByText('No matching values')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(onSelectValues).toHaveBeenCalledWith('dept', []);
  });

  it('starts on the Studio hub with explicit create buttons and recent drafts when startMode="hub"', async () => {
    const draft: ArtifactResponse = {
      id: 'draft-hub-1', revision: 2, status: 'draft', publishedVersion: null,
      definition: {
        schemaVersion: 2, kind: 'report', name: 'Monthly payroll draft',
        page: { size: 'A4', orientation: 'portrait', marginsMm: { topMm: 15, rightMm: 15, bottomMm: 15, leftMm: 15 }, header: '', footer: '', showPageNumber: true },
        components: [{ id: 'table-1', type: 'table', query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'drp_m_0' }], filters: [], sort: [], limit: 500 } }],
        formats: [],
      },
    };
    const query = vi.fn().mockResolvedValue(result);
    const client = mockClient({ listArtifacts: vi.fn().mockResolvedValue([draft]), getArtifact: vi.fn().mockResolvedValue(draft), query });
    render(<ReportStudio client={client} showLibrary={false} startMode="hub" />);

    expect(await screen.findByRole('button', { name: '+ New report' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ New dashboard' })).toBeTruthy();
    expect(screen.getByText('Monthly payroll draft')).toBeTruthy();
    // Must not auto-query a pre-filled report while sitting on the hub.
    expect(query).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '+ New report' }));
    expect(await screen.findByText('Add your first column')).toBeTruthy();
    expect(screen.getByRole('button', { name: '← Studio' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Add sample columns' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '← Studio' }));
    expect(await screen.findByText('Monthly payroll draft')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue editing' }));
    expect(await screen.findByDisplayValue('Monthly payroll draft')).toBeTruthy();
  });

  it('supports dragging fields onto the table builder shelf and reordering table headers by drag-and-drop', async () => {
    const multiDataset: DatasetDefinition = {
      schemaVersion: 1, id: 'sales.orders', version: 1, name: 'Sales orders', description: 'Orders.', grain: 'One row per order',
      fields: [
        { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
        { id: 'category', label: 'Category', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
        { id: 'revenue', label: 'Revenue', dataType: 'decimal', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
      ],
    };
    const query = vi.fn().mockImplementation(async (req: QueryRequest) => ({
      columns: [
        ...req.dimensions.map(id => ({ id, label: multiDataset.fields.find(f => f.id === id)?.label ?? id, dataType: 'string' as const })),
        ...req.measures.map(m => ({ id: m.alias ?? `${m.aggregation}_${m.field}`, label: multiDataset.fields.find(f => f.id === m.field)?.label ?? m.field, dataType: 'decimal' as const })),
      ],
      rows: [{ region: 'North', category: 'Books', drp_m_0: 500 }],
      hasMore: false,
    }));
    const client = mockClient({ listDatasets: vi.fn().mockResolvedValue([multiDataset]), query });
    render(<ReportStudio client={client} showLibrary={false} startMode="hub" />);

    fireEvent.click(await screen.findByRole('button', { name: '+ New report' }));
    const regionItem = (await screen.findByRole('button', { name: 'Region, Text' })).closest('li')!;
    const categoryItem = screen.getByRole('button', { name: 'Category, Text' }).closest('li')!;
    const shelf = screen.getByRole('region', { name: 'Table columns builder' });
    const rowsZone = within(shelf).getByLabelText('Row fields');

    const dataTransferFor = (store: Record<string, string>) => ({
      types: Object.keys(store),
      dropEffect: 'copy',
      effectAllowed: 'copyMove',
      setData: (type: string, val: string) => { store[type] = val; },
      getData: (type: string) => store[type] ?? '',
    });

    // Drag Region into the Table Builder Shelf Row fields drop zone.
    const store1: Record<string, string> = {};
    fireEvent.dragStart(regionItem, { dataTransfer: dataTransferFor(store1) });
    fireEvent.dragOver(rowsZone, { dataTransfer: dataTransferFor(store1) });
    fireEvent.drop(rowsZone, { dataTransfer: dataTransferFor(store1) });
    fireEvent.dragEnd(regionItem);

    await waitFor(() => expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ dimensions: ['region'] }), expect.any(AbortSignal)));

    // Drag Category directly onto the Region column header (before side) in the rendered Report Table.
    const regionHeader = await screen.findByRole('columnheader', { name: /Region/ });
    const store2: Record<string, string> = {};
    fireEvent.dragStart(categoryItem, { dataTransfer: dataTransferFor(store2) });
    fireEvent.dragOver(regionHeader, { clientX: 0, dataTransfer: dataTransferFor(store2) });
    fireEvent.drop(regionHeader, { clientX: 0, dataTransfer: dataTransferFor(store2) });
    fireEvent.dragEnd(categoryItem);

    await waitFor(() => expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ dimensions: ['category', 'region'] }), expect.any(AbortSignal)));

    // Drag the Category column header onto the Region column header to reorder directly on the table.
    const categoryHeader = screen.getByRole('columnheader', { name: /Category/ });
    const regionHeaderAfter = screen.getByRole('columnheader', { name: /Region/ });
    const store3: Record<string, string> = {};
    fireEvent.dragStart(categoryHeader, { dataTransfer: dataTransferFor(store3) });
    fireEvent.dragOver(regionHeaderAfter, { dataTransfer: dataTransferFor(store3) });
    fireEvent.drop(regionHeaderAfter, { dataTransfer: dataTransferFor(store3) });
    fireEvent.dragEnd(categoryHeader);

    await waitFor(() => expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ dimensions: ['region', 'category'] }), expect.any(AbortSignal)));
  });

  it('supports full-screen focus mode and collapsible Data/Properties panels in Report mode', async () => {
    const client = mockClient();
    const { container } = render(<ReportStudio client={client} showLibrary={false} />);
    await screen.findByText('North');

    const fsBtn = screen.getByRole('button', { name: /^. Full screen$/ });
    expect(fsBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(fsBtn);
    expect(container.querySelector('.drp-studio-fullscreen')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Exit full screen/ }).getAttribute('aria-pressed')).toBe('true');
    // Progress stepper hides in full-screen focus mode to give the A4 page full vertical height.
    expect(screen.queryByRole('navigation', { name: /Report progress/ })).toBeNull();

    // Collapse both sidebars for maximum report table width, then restore them.
    fireEvent.click(screen.getByRole('button', { name: 'Hide data panel' }));
    expect(screen.queryByRole('complementary', { name: 'Field Explorer and Toolbox' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hide properties panel' }));
    expect(screen.queryByRole('complementary', { name: 'Property Inspector' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show data panel' }));
    expect(screen.getByRole('complementary', { name: 'Field Explorer and Toolbox' })).toBeTruthy();

    // Escape exits full-screen focus mode in Report mode as well.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(container.querySelector('.drp-studio-fullscreen')).toBeNull();
    expect(screen.getByRole('button', { name: /^. Full screen$/ }).getAttribute('aria-pressed')).toBe('false');
  });

  it('compacts the table builder shelf with +N overflow and collapsible summary when many fields are selected', async () => {
    const wideDataset: DatasetDefinition = {
      schemaVersion: 1, id: 'hr.employees', version: 1, name: 'Employee master', description: 'Employees.', grain: 'One row per employee',
      fields: ['AsOfDate', 'EmployeeATID', 'EmployeeCode', 'FullName', 'LastMiddleName', 'FirstName'].map(id => ({
        id, label: id, dataType: 'string' as const, role: 'dimension' as const, allowedAggregations: [], filterable: true, sortable: true,
      })),
    };
    const query = vi.fn().mockImplementation(async (req: QueryRequest) => ({
      columns: req.dimensions.map(id => ({ id, label: id, dataType: 'string' as const })),
      rows: [Object.fromEntries(req.dimensions.map(id => [id, 'val']))],
      hasMore: false,
    }));
    const client = mockClient({ listDatasets: vi.fn().mockResolvedValue([wideDataset]), query });
    render(<ReportStudio client={client} showLibrary={false} startMode="hub" />);

    fireEvent.click(await screen.findByRole('button', { name: '+ New report' }));
    for (const field of ['AsOfDate', 'EmployeeATID', 'EmployeeCode', 'FullName', 'LastMiddleName', 'FirstName']) {
      fireEvent.click(await screen.findByRole('button', { name: `${field}, Text` }));
    }

    const shelf = screen.getByRole('region', { name: 'Table columns builder' });
    expect(within(shelf).getByText('6 row fields · 0 values')).toBeTruthy();
    // Default compact shelf shows 4 chips + "+2 more" pill instead of overflowing vertically.
    const expandBtn = within(shelf).getByRole('button', { name: 'Show all 6 fields' });
    expect(expandBtn.textContent).toBe('+2 more');
    expect(within(shelf).queryByRole('button', { name: 'Remove FirstName from table' })).toBeNull();

    // Expanding shows all 6 chips inside the bounded scrollable container.
    fireEvent.click(expandBtn);
    expect(within(shelf).getByRole('button', { name: 'Remove FirstName from table' })).toBeTruthy();

    // Collapsing the whole shelf shrinks it to the slim summary bar.
    const shelfToggle = within(shelf).getAllByRole('button', { name: 'Collapse' })[0]!;
    fireEvent.click(shelfToggle);
    expect(within(shelf).queryByLabelText('Row fields')).toBeNull();
    expect(within(shelf).getByRole('button', { name: 'Expand' })).toBeTruthy();
  });
});

