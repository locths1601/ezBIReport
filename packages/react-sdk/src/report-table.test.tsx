// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { DatasetDefinition, QueryMeasure, QueryResult } from '@drp/contracts';
import { ReportTable } from './report-table';

const dataset: DatasetDefinition = {
  schemaVersion: 1,
  id: 'sales.orders',
  version: 1,
  name: 'Sales orders',
  description: '',
  grain: 'One row per order',
  fields: [
    { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
    { id: 'month', label: 'Month', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
    { id: 'revenue', label: 'Revenue', dataType: 'decimal', role: 'measure', allowedAggregations: ['avg', 'count'], filterable: true, sortable: true },
  ],
};

const measures: QueryMeasure[] = [
  { field: 'revenue', aggregation: 'avg', alias: 'drp_m_0' },
  { field: 'revenue', aggregation: 'count', alias: 'drp_internal_count_0' },
];

const result: QueryResult = {
  columns: [
    { id: 'region', label: 'Region', dataType: 'string' },
    { id: 'month', label: 'Month', dataType: 'string' },
    { id: 'drp_m_0', label: 'Average Revenue', dataType: 'decimal' },
    { id: 'drp_internal_count_0', label: 'Internal count', dataType: 'integer' },
  ],
  rows: [
    { region: 'North', month: 'Jan', drp_m_0: 100, drp_internal_count_0: 1 },
    { region: 'North', month: 'Feb', drp_m_0: 200, drp_internal_count_0: 3 },
    { region: 'South', month: 'Jan', drp_m_0: 50, drp_internal_count_0: 1 },
  ],
  hasMore: false,
};

afterEach(cleanup);

describe('ReportTable', () => {
  it('renders selected formats, weighted subtotals and a grand total without helper columns', () => {
    render(<ReportTable
      result={result}
      dataset={dataset}
      measures={measures}
      formats={[{ columnId: 'drp_m_0', format: 'currency', currencyCode: 'USD', decimalPlaces: 2 }]}
      grouping={{ field: 'region', showSubtotals: true, showGrandTotal: true }}
    />);

    expect(screen.getByRole('columnheader', { name: 'Revenue' })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: 'Internal count' })).toBeNull();
    expect(screen.getByText('Region · North subtotal')).toBeTruthy();
    expect(screen.getByText('$175.00')).toBeTruthy();
    expect(screen.getByText('Region · South subtotal')).toBeTruthy();
    expect(screen.getAllByText('$50.00')).toHaveLength(2);
    expect(screen.getByText('Grand total')).toBeTruthy();
    expect(screen.getByText('$150.00')).toBeTruthy();
  });

  it('suppresses totals and explains why when the bounded preview has more rows', () => {
    render(<ReportTable
      result={{ ...result, hasMore: true }}
      dataset={dataset}
      measures={measures}
      formats={[]}
      grouping={{ field: 'region', showSubtotals: true, showGrandTotal: true }}
    />);

    expect(screen.getByRole('status').textContent).toContain('Subtotals and the grand total are hidden');
    expect(document.querySelectorAll('.drp-summary-row')).toHaveLength(0);
    expect(screen.queryByText('Grand total')).toBeNull();
    expect(screen.getByText('Preview limit reached. Refine the report to see a complete result.')).toBeTruthy();
  });
});
