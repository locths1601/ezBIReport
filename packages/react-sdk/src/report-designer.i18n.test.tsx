// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { DatasetDefinition, ReportPageV2 } from '@drp/contracts';
import { LocaleProvider } from './i18n/core';
import {
  ColumnsPanel, FieldExplorer, FiltersPanel, PagePanel, PublishDialog,
  type FilterDraft, type ReportColumn,
} from './report-designer';

afterEach(cleanup);

const dataset: DatasetDefinition = {
  schemaVersion: 1, id: 'sales.orders', version: 1, name: 'Sales orders', description: '', grain: 'One row per order',
  fields: [
    { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
    { id: 'revenue', label: 'Revenue', dataType: 'decimal', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
  ],
};
const columns: ReportColumn[] = [
  { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', fieldId: 'region', sortable: true, index: 0 },
  { id: 'sum_revenue', label: 'Revenue (Sum)', dataType: 'decimal', role: 'measure', fieldId: 'revenue', sortable: true, index: 0 },
];
const page: ReportPageV2 = { size: 'A4', header: '', footer: '', orientation: 'portrait', marginsMm: { topMm: 15, rightMm: 15, bottomMm: 15, leftMm: 15 }, showPageNumber: true };
const drafts: FilterDraft[] = [{ id: 'filter-a', field: 'region', op: 'eq', value: '' }];

function noop() { /* not exercised here */ }

/** The option names a Radix select offers, in order. */
async function openOptions(label: string): Promise<(string | null)[]> {
  const trigger = screen.getByRole('combobox', { name: label });
  await act(async () => {
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
  });
  const listbox = await screen.findByRole('listbox');
  return within(listbox).getAllByRole('option').map(option => option.textContent);
}

function renderFilters(locale: 'en' | 'vi') {
  return render(<LocaleProvider locale={locale}>
    <FiltersPanel dataset={dataset} drafts={drafts} sort={[{ field: 'region', direction: 'asc' }]} columns={columns} limit={500} disabled={false} onDrafts={noop} onSort={noop} onLimit={noop} />
  </LocaleProvider>);
}

describe('report designer in Vietnamese', () => {
  it('names the filter, sort and row controls by their accessible name', () => {
    renderFilters('vi');
    expect(screen.getByRole('group', { name: 'Bộ lọc 1' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Trường của bộ lọc 1' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Điều kiện của bộ lọc 1' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Giá trị của bộ lọc 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gỡ bộ lọc 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Thêm bộ lọc' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Chiều sắp xếp cho Region' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bỏ sắp xếp theo Region' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Giới hạn dòng' })).toBeTruthy();
    expect(screen.getByText('Chỉ những dòng khớp mọi bộ lọc mới xuất hiện trong báo cáo.')).toBeTruthy();
  });

  it('translates filter conditions, option labels and the reason a filter is not applied', async () => {
    renderFilters('vi');
    expect(screen.getByText('Hãy nhập một giá trị. Bộ lọc này chưa được áp dụng.')).toBeTruthy();
    // The row limit select shows its chosen option, so the "(maximum)" wording is visible.
    expect(within(screen.getByRole('combobox', { name: 'Giới hạn dòng' })).getByText('500 (tối đa)')).toBeTruthy();
    // Opening a Radix select hides the rest of the page from the accessibility tree, so assert its options last.
    expect(await openOptions('Điều kiện của bộ lọc 1')).toEqual(['là', 'không là', 'là một trong', 'để trống']);
  });

  it('translates the columns panel, keeping the customer field label as written', () => {
    render(<LocaleProvider locale="vi">
      <ColumnsPanel dataset={dataset} columns={columns} measures={[{ field: 'revenue', aggregation: 'sum' }]} sort={[]} formats={[]} disabled={false}
        onMove={noop} onRemove={noop} onAggregation={noop} onCycleSort={noop} onFormat={noop} onFormatPatch={noop} onDropField={noop} />
    </LocaleProvider>);
    expect(screen.getByRole('region', { name: 'Trường dòng' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Giá trị' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gỡ Region' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sắp xếp Region: chưa sắp xếp' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Cách tổng hợp cho Revenue' })).toBeTruthy();
    expect(screen.getByText('Tổng')).toBeTruthy();
  });

  it('translates page setup, including the margin sides and paper options', () => {
    render(<LocaleProvider locale="vi">
      <PagePanel page={page} disabled={false} onPage={noop} onEditHeader={noop} onEditFooter={noop} />
    </LocaleProvider>);
    expect(screen.getByRole('group', { name: 'Hướng giấy' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dọc', pressed: true })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Khổ giấy' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'Chiều rộng giấy (mm)' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Đơn vị' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Lề có sẵn' })).toBeTruthy();
    expect(screen.getByText('Vừa')).toBeTruthy();
    expect(screen.getByText('15 mm')).toBeTruthy();
    for (const side of ['Lề trên (mm)', 'Lề phải (mm)', 'Lề dưới (mm)', 'Lề trái (mm)']) {
      expect(screen.getByRole('spinbutton', { name: side })).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Thêm đầu trang' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Hiện số trang' })).toBeTruthy();
  });

  it('translates the field explorer, its hints and its empty search state', () => {
    render(<LocaleProvider locale="vi">
      <FieldExplorer dataset={dataset} dimensions={[]} measures={[]} search="zzz" disabled={false} onSearch={noop} onToggle={noop} />
    </LocaleProvider>);
    const search = screen.getByRole('searchbox', { name: 'Tìm trường' }) as HTMLInputElement;
    expect(search.placeholder).toBe('Tìm trường');
    expect(screen.getByText('Trường dòng (1)')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Không có trường nào khớp “zzz”.');
  });

  it('translates the publish readiness dialog', () => {
    const returnFocus = { current: null };
    render(<LocaleProvider locale="vi">
      <PublishDialog items={[{ id: 'dataset', label: 'Sales orders', detail: 'v1', state: 'ok' }]} busy={false} onConfirm={noop} onClose={noop} returnFocus={returnFocus} />
    </LocaleProvider>);
    expect(screen.getByRole('dialog', { name: 'Xuất bản ngay?' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tiếp tục sửa' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Xuất bản' })).toBeTruthy();
    expect(screen.getByText('Sẵn sàng')).toBeTruthy();
  });
});

describe('report designer without a provider', () => {
  it('still renders the English wording the designer shipped with', () => {
    renderFilters('en');
    expect(screen.getByRole('group', { name: 'Filter 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Add filter' })).toBeTruthy();
    expect(screen.getByText('Enter a value. This filter is not applied yet.')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Sort direction for Region' })).toBeTruthy();
    expect(within(screen.getByRole('combobox', { name: 'Row limit' })).getByText('500 (maximum)')).toBeTruthy();
  });

  it('lets a host override one designer key without touching the rest', () => {
    render(<LocaleProvider messages={{ 'reportDesigner.filters.add': '+ New filter' }}>
      <FiltersPanel dataset={dataset} drafts={[]} sort={[]} columns={columns} limit={100} disabled={false} onDrafts={noop} onSort={noop} onLimit={noop} />
    </LocaleProvider>);
    expect(screen.getByRole('button', { name: '+ New filter' })).toBeTruthy();
    expect(screen.getByText('Only rows that match every filter appear in the report.')).toBeTruthy();
  });
});
