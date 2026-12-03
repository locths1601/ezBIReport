// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReportingClient } from '@drp/client';
import type { ArtifactResponse, DatasetDefinition, QueryResult } from '@drp/contracts';
import { ReportViewer } from './viewer';
import { LocaleProvider } from './i18n/core';
import { loadChartRuntime } from './visuals/chart-runtime';

// The chart library loads lazily; warm it once so the first chart test is not timed against the import.
beforeAll(async () => { await loadChartRuntime(); }, 30000);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Charts are one tab stop: Home/ArrowDown move between categories and Enter filters. */
async function chooseBar(index: number) {
  const chart = await screen.findByRole('group', { name: 'Revenue by Region' });
  await waitFor(() => expect(chart.querySelectorAll('text').length).toBeGreaterThan(0));
  await act(async () => {
    fireEvent.keyDown(chart, { key: 'Home' });
    for (let step = 0; step < index; step += 1) fireEvent.keyDown(chart, { key: 'ArrowDown' });
    fireEvent.keyDown(chart, { key: 'Enter' });
  });
  return chart;
}

const sampleDatasets: DatasetDefinition[] = [
  {
    schemaVersion: 1,
    id: 'sales.orders',
    version: 1,
    name: 'Sales orders',
    description: 'Orders dataset',
    grain: 'One row per order',
    fields: [
      { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
      { id: 'revenue', label: 'Revenue', dataType: 'decimal', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
    ],
  },
  {
    schemaVersion: 1,
    id: 'hr.headcount',
    version: 1,
    name: 'HR Headcount',
    description: 'Headcount by department',
    grain: 'One row per dept',
    fields: [
      { id: 'department', label: 'Department', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
      { id: 'count', label: 'Count', dataType: 'integer', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
    ],
  },
];

const dashboardArtifact: ArtifactResponse = {
  id: 'dash-1',
  revision: 2,
  status: 'published',
  publishedVersion: 1,
  definition: {
    schemaVersion: 1,
    kind: 'dashboard',
    name: 'Sales & HR Performance',
    widgets: [
      {
        id: 'bar-regions',
        type: 'bar',
        query: {
          schemaVersion: 1,
          datasetId: 'sales.orders',
          dimensions: ['region'],
          measures: [{ field: 'revenue', aggregation: 'sum', alias: 'sum_revenue' }],
          filters: [],
          sort: [],
          limit: 100,
        },
        layout: { x: 0, y: 0, w: 6, h: 4 },
      },
      {
        id: 'kpi-sales',
        type: 'kpi',
        query: {
          schemaVersion: 1,
          datasetId: 'sales.orders',
          dimensions: [],
          measures: [{ field: 'revenue', aggregation: 'sum', alias: 'sum_revenue' }],
          filters: [],
          sort: [],
          limit: 1,
        },
        layout: { x: 6, y: 0, w: 6, h: 2 },
      },
      {
        id: 'table-hr',
        type: 'table',
        query: {
          schemaVersion: 1,
          datasetId: 'hr.headcount',
          dimensions: ['department'],
          measures: [{ field: 'count', aggregation: 'sum', alias: 'total_count' }],
          filters: [],
          sort: [],
          limit: 100,
        },
        layout: { x: 6, y: 2, w: 6, h: 2 },
      },
    ],
  },
};

const baseBarResult: QueryResult = {
  columns: [
    { id: 'region', label: 'Region', dataType: 'string' },
    { id: 'sum_revenue', label: 'Revenue', dataType: 'decimal' },
  ],
  rows: [
    { region: 'North', sum_revenue: 300 },
    { region: 'South', sum_revenue: 200 },
  ],
  hasMore: false,
};

const baseKpiResult: QueryResult = {
  columns: [{ id: 'sum_revenue', label: 'Revenue', dataType: 'decimal' }],
  rows: [{ sum_revenue: 500 }],
  hasMore: false,
};

const baseHrResult: QueryResult = {
  columns: [
    { id: 'department', label: 'Department', dataType: 'string' },
    { id: 'total_count', label: 'Count', dataType: 'integer' },
  ],
  rows: [{ department: 'Engineering', total_count: 50 }],
  hasMore: false,
};

const filteredBarResult: QueryResult = {
  columns: baseBarResult.columns,
  rows: [{ region: 'North', sum_revenue: 300 }],
  hasMore: false,
};

const filteredKpiResult: QueryResult = {
  columns: baseKpiResult.columns,
  rows: [{ sum_revenue: 300 }],
  hasMore: false,
};

describe('ReportViewer - BI Interaction & Cross-filter', () => {
  it('renders published dashboard grid with all widgets', async () => {
    const executeArtifact = vi.fn().mockImplementation((_id, compId) => {
      if (compId === 'bar-regions') return Promise.resolve(baseBarResult);
      if (compId === 'kpi-sales') return Promise.resolve(baseKpiResult);
      return Promise.resolve(baseHrResult);
    });

    const client = {
      getPublishedArtifact: vi.fn().mockResolvedValue(dashboardArtifact),
      getDataset: vi.fn(async (id: string) => sampleDatasets.find(item => item.id === id)!),
      executeArtifact,
    } as unknown as ReportingClient;

    render(<ReportViewer client={client} artifactId="dash-1" />);

    expect(await screen.findByText('Sales & HR Performance')).toBeTruthy();
    expect(screen.getByText('Published dashboard')).toBeTruthy();
    expect(screen.getByText('Version 1')).toBeTruthy();
    expect(await screen.findByText('North')).toBeTruthy();
    expect(screen.getByText('South')).toBeTruthy();
    expect(screen.getByText('Engineering')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Revenue by Region' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show Revenue by Region as a table' })).toBeTruthy();
    // Visuals sit at their stored grid cells, as in the editor.
    const bar = screen.getByRole('region', { name: 'Revenue by Region' }) as HTMLElement;
    expect(bar.style.gridColumn).toBe('1 / span 6');
    expect(bar.style.gridRow).toBe('1 / span 4');
  });

  it('clicking a dimension bar cross-filters compatible widgets and shows banner', async () => {
    const executeArtifact = vi.fn().mockImplementation((_id, compId, _ver, filters) => {
      if (filters && filters.length > 0 && filters[0].field === 'region' && filters[0].value === 'North') {
        if (compId === 'bar-regions') return Promise.resolve(filteredBarResult);
        if (compId === 'kpi-sales') return Promise.resolve(filteredKpiResult);
      }
      if (compId === 'bar-regions') return Promise.resolve(baseBarResult);
      if (compId === 'kpi-sales') return Promise.resolve(baseKpiResult);
      return Promise.resolve(baseHrResult);
    });

    const client = {
      getPublishedArtifact: vi.fn().mockResolvedValue(dashboardArtifact),
      getDataset: vi.fn(async (id: string) => sampleDatasets.find(item => item.id === id)!),
      executeArtifact,
    } as unknown as ReportingClient;

    render(<ReportViewer client={client} artifactId="dash-1" />);

    // Select 'North' in the bar chart with the keyboard to cross-filter
    await chooseBar(0);

    // Check that active filter banner appears
    expect(await screen.findByRole('button', { name: /Clear filter/ })).toBeTruthy();
    expect(screen.getAllByText(/Filtered by/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Region: North/).length).toBeGreaterThanOrEqual(1);

    // Verify executeArtifact was called with filters for compatible widgets (sales.orders has region)
    // and NOT for hr.headcount (which does NOT have region)
    await waitFor(() => {
      const calls = executeArtifact.mock.calls;
      const filteredCalls = calls.filter(call => Array.isArray(call[3]) && call[3].length > 0);
      expect(filteredCalls.length).toBeGreaterThanOrEqual(1);
      // Ensure 'table-hr' was not called with region filter
      const hrFilteredCalls = filteredCalls.filter(call => call[1] === 'table-hr');
      expect(hrFilteredCalls.length).toBe(0);
    });

    // The chart reports the selected category
    await waitFor(() => expect(screen.getByTestId('chart-selection').textContent).toBe('Selected: North'));

    // Click "Clear filter" button
    const clearBtn = screen.getByRole('button', { name: /Clear filter/ });
    await act(async () => {
      fireEvent.click(clearBtn);
    });

    // Filter banner is removed and widgets return to baseline
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Clear filter/ })).toBeNull();
    });
  });

  it('clicking the active dimension a second time toggles off the filter', async () => {
    const executeArtifact = vi.fn().mockImplementation((_id, compId) => {
      if (compId === 'bar-regions') return Promise.resolve(baseBarResult);
      if (compId === 'kpi-sales') return Promise.resolve(baseKpiResult);
      return Promise.resolve(baseHrResult);
    });

    const client = {
      getPublishedArtifact: vi.fn().mockResolvedValue(dashboardArtifact),
      getDataset: vi.fn(async (id: string) => sampleDatasets.find(item => item.id === id)!),
      executeArtifact,
    } as unknown as ReportingClient;

    render(<ReportViewer client={client} artifactId="dash-1" />);

    // First selection: activate filter
    const chart = await chooseBar(0);
    expect(await screen.findByRole('button', { name: /Clear filter/ })).toBeTruthy();

    // Selecting the same category again toggles it off
    await act(async () => {
      fireEvent.keyDown(chart, { key: 'Enter' });
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Clear filter/ })).toBeNull();
    });
  });

  it('discards stale response when rapid filter changes occur', async () => {
    let resolveFirstFilter: ((res: QueryResult) => void) | null = null;

    const executeArtifact = vi.fn().mockImplementation((_id, compId, _ver, filters) => {
      if (filters && filters.length > 0) {
        if (filters[0].value === 'North') {
          // Slow response for North
          return new Promise<QueryResult>(resolve => {
            resolveFirstFilter = () => resolve({
              columns: baseBarResult.columns,
              rows: [{ region: 'North', sum_revenue: 9999 }],
              hasMore: false,
            });
          });
        }
        if (filters[0].value === 'South') {
          // Fast response for South
          return Promise.resolve({
            columns: baseBarResult.columns,
            rows: [{ region: 'South', sum_revenue: 1111 }],
            hasMore: false,
          });
        }
      }
      if (compId === 'bar-regions') return Promise.resolve(baseBarResult);
      if (compId === 'kpi-sales') return Promise.resolve(baseKpiResult);
      return Promise.resolve(baseHrResult);
    });

    const client = {
      getPublishedArtifact: vi.fn().mockResolvedValue(dashboardArtifact),
      getDataset: vi.fn(async (id: string) => sampleDatasets.find(item => item.id === id)!),
      executeArtifact,
    } as unknown as ReportingClient;

    render(<ReportViewer client={client} artifactId="dash-1" />);

    // Select North first, then South straight away
    const chart = await chooseBar(0);
    await act(async () => {
      fireEvent.keyDown(chart, { key: 'ArrowDown' });
      fireEvent.keyDown(chart, { key: 'Enter' });
    });

    // South finishes first
    expect(await screen.findByRole('button', { name: /Clear filter/ })).toBeTruthy();
    expect(screen.getAllByText(/Region: South/).length).toBeGreaterThanOrEqual(1);

    // Now North arrives late
    await act(async () => {
      if (resolveFirstFilter) resolveFirstFilter(filteredBarResult);
    });

    // The display must still show South, not overwritten by North
    expect(screen.getAllByText(/Region: South/).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('9,999')).toBeNull();
  });

  it('renders dashboard v2 pages with titles and filters other visuals from a slicer', async () => {
    const v1 = dashboardArtifact.definition as Extract<ArtifactResponse['definition'], { kind: 'dashboard'; schemaVersion: 1 }>;
    const bar = v1.widgets[0]!;
    const v2Artifact: ArtifactResponse = {
      ...dashboardArtifact,
      definition: {
        schemaVersion: 2, kind: 'dashboard', name: 'Sales v2',
        pages: [{ id: 'page-1', name: 'Overview', widgets: [
          { ...bar, type: 'column', title: 'Regional revenue', encoding: { category: ['region'], values: ['sum_revenue'] } },
          { id: 'region-slicer', type: 'slicer', query: { ...bar.query, measures: [] }, encoding: { category: ['region'] }, layout: { x: 6, y: 0, w: 3, h: 4 } },
        ] }],
      },
    };
    const executeArtifact = vi.fn().mockResolvedValue(baseBarResult);
    const client = { getPublishedArtifact: vi.fn().mockResolvedValue(v2Artifact), getDataset: vi.fn(async (id: string) => sampleDatasets.find(item => item.id === id)!), executeArtifact } as unknown as ReportingClient;
    render(<ReportViewer client={client} artifactId="dash-1" />);

    expect(await screen.findByRole('heading', { name: 'Regional revenue' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Regional revenue' }).style.gridColumn).toBe('1 / span 6');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'North' }));
    await waitFor(() => expect(executeArtifact).toHaveBeenCalledWith('dash-1', 'bar-regions', 1, [{ field: 'region', op: 'in', value: ['North'] }], expect.anything()));
    // The slicer is not re-run with its own selection.
    expect(executeArtifact.mock.calls.filter(call => call[1] === 'region-slicer')).toHaveLength(1);
  });
  it('exports the shown dashboard page to Excel and, with a picture of it, to PDF (ADR-025)', async () => {
    const snapshot = await import('./snapshot');
    const capture = vi.spyOn(snapshot, 'captureForPdf').mockResolvedValue([{ image: '/9j/AAAA', width: 1800, height: 1100 }]);
    const v1 = dashboardArtifact.definition as Extract<ArtifactResponse['definition'], { kind: 'dashboard'; schemaVersion: 1 }>;
    const artifact: ArtifactResponse = { ...dashboardArtifact, definition: { schemaVersion: 2, kind: 'dashboard', name: 'Paged', pages: [{ id: 'overview', name: 'Overview', widgets: [v1.widgets[0]!] }] } };
    const exportArtifact = vi.fn().mockResolvedValue(new Blob(['x']));
    const client = { getPublishedArtifact: vi.fn().mockResolvedValue(artifact), getDataset: vi.fn(async (id: string) => sampleDatasets.find(item => item.id === id)!),
      executeArtifact: vi.fn().mockResolvedValue(baseBarResult), exportArtifact } as unknown as ReportingClient;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn().mockReturnValue('blob:x'), revokeObjectURL: vi.fn() }));
    render(<ReportViewer client={client} artifactId="dash-1" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Export Excel' }));
    await waitFor(() => expect(exportArtifact).toHaveBeenCalledWith('dash-1', 'xlsx', 1, undefined, { pageId: 'overview' }));
    expect(capture).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));
    await waitFor(() => expect(exportArtifact).toHaveBeenCalledWith('dash-1', 'pdf', 1, undefined, { pageId: 'overview', snapshot: [{ image: '/9j/AAAA', width: 1800, height: 1100 }] }));
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('switches dashboard pages, shows saved filters and drills down through the server', async () => {
    const v1 = dashboardArtifact.definition as Extract<ArtifactResponse['definition'], { kind: 'dashboard'; schemaVersion: 1 }>;
    const bar = v1.widgets[0]!;
    const artifact: ArtifactResponse = {
      ...dashboardArtifact,
      definition: {
        schemaVersion: 2, kind: 'dashboard', name: 'Paged', filters: [{ field: 'region', op: 'in', value: ['North', 'South'] }],
        pages: [
          { id: 'overview', name: 'Overview', widgets: [{ ...bar, encoding: { category: ['region'], values: ['sum_revenue'], drillLevels: [{ field: 'region' }, { field: 'category' }] } }] },
          { id: 'details', name: 'Details', widgets: [{ ...v1.widgets[1]!, id: 'kpi-details', encoding: { values: [v1.widgets[1]!.query.measures[0]!.alias ?? 'sum_revenue'] } }] },
        ],
      },
    };
    const executeArtifact = vi.fn().mockImplementation((_id, componentId) => Promise.resolve(componentId === 'kpi-details' ? baseKpiResult : baseBarResult));
    const client = { getPublishedArtifact: vi.fn().mockResolvedValue(artifact), getDataset: vi.fn(async (id: string) => sampleDatasets.find(item => item.id === id)!), executeArtifact } as unknown as ReportingClient;
    render(<ReportViewer client={client} artifactId="dash-1" />);

    expect(await screen.findByRole('tab', { name: 'Overview' })).toBeTruthy();
    expect(screen.getByRole('note', { name: 'Filters applied to this page' }).textContent).toContain('North');
    fireEvent.click(screen.getByRole('button', { name: 'Drill down on click in Revenue by Region' }));
    await chooseBar(0);
    await waitFor(() => expect(executeArtifact).toHaveBeenCalledWith('dash-1', 'bar-regions', 1, [], expect.anything(), { path: ['North'] }));
    expect(await screen.findByText(/North ›/)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    expect(screen.getByRole('tab', { name: 'Details' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('region', { name: 'Revenue by Region' })).toBeNull();
  });
});

describe('ReportViewer in Vietnamese (ADR-033)', () => {
  it('shows the published dashboard with Vietnamese labels and chart help', async () => {
    const executeArtifact = vi.fn().mockImplementation((_id, compId) => Promise.resolve(compId === 'bar-regions' ? baseBarResult : compId === 'kpi-sales' ? baseKpiResult : baseHrResult));
    const client = {
      getPublishedArtifact: vi.fn().mockResolvedValue(dashboardArtifact),
      getDataset: vi.fn(async (id: string) => sampleDatasets.find(item => item.id === id)!),
      executeArtifact,
    } as unknown as ReportingClient;
    render(<LocaleProvider locale="vi"><ReportViewer client={client} artifactId="dash-1" onBack={() => undefined} /></LocaleProvider>);
    expect(await screen.findByText('Sales & HR Performance')).toBeTruthy();
    expect(screen.getByText('Dashboard đã xuất bản')).toBeTruthy();
    expect(screen.getByText('Phiên bản 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: '← Quay lại workspace' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Xuất PDF' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeTruthy();
    await screen.findByRole('group', { name: 'Revenue by Region' });
    expect(await screen.findByText(/^2 mục\. Dùng phím mũi tên để đọc giá trị, và nhấn Enter/)).toBeTruthy();
  });
});
