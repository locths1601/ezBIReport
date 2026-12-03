// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { DashboardWidget, DatasetDefinition } from '@drp/contracts';
import { LocaleProvider } from '../i18n/core';
import { BuildPane, FormatPane, VisualizationsPane } from './visual-designer';

afterEach(cleanup);

const dataset: DatasetDefinition = {
  schemaVersion: 1, id: 'sales.orders', version: 1, name: 'Sales', description: '', grain: 'One row per order',
  fields: [
    { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', allowedAggregations: ['count'], filterable: true, sortable: true },
    { id: 'revenue', label: 'Revenue', dataType: 'decimal', role: 'measure', allowedAggregations: ['sum', 'avg'], filterable: true, sortable: true },
  ],
};

const kpi = {
  id: 'w1', type: 'kpi', layout: { x: 0, y: 0, w: 4, h: 2 },
  query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: [], measures: [], filters: [], sort: [], limit: 100 },
  encoding: {},
} as unknown as DashboardWidget;
const bar = {
  ...kpi, type: 'bar',
  query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'sum', alias: 'drp_m_0' }], filters: [], sort: [], limit: 100 },
  encoding: { category: ['region'], values: ['drp_m_0'] },
} as unknown as DashboardWidget;

function renderBuild(widget: DashboardWidget, locale?: string) {
  const pane = <BuildPane widget={widget} dataset={dataset} disabled={false} onChangeType={vi.fn()}
    onBind={vi.fn()} onUnbind={vi.fn()} onMove={vi.fn()} onAggregation={vi.fn()} />;
  render(locale ? <LocaleProvider locale={locale}>{pane}</LocaleProvider> : pane);
}

describe('visual designer in English (ADR-033 keeps the wording byte for byte)', () => {
  it('names the visual type picker, the field well and its empty state as before', () => {
    renderBuild(kpi);
    expect(screen.getByRole('radiogroup', { name: 'Visual type' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'KPI card' }).title).toBe('KPI card — Show one key number, such as total revenue.');
    expect(screen.getByRole('heading', { name: 'Value' })).toBeTruthy();
    expect(screen.getByText('Required')).toBeTruthy();
    expect(screen.getByText('The number to show. Drag a field here or pick one below.')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Add a field to Value' })).toBeTruthy();
  });

  it('keeps the format panel wording', () => {
    render(<FormatPane widget={bar} disabled={false} onOptions={vi.fn()} onLayout={vi.fn()} onTitle={vi.fn()} dataset={dataset} />);
    expect(screen.getByText('Size and position')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Show gridlines' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Color theme' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Emerald' })).toBeTruthy();
    expect(screen.getByText('Height (rows)')).toBeTruthy();
  });
});

describe('visual designer in Vietnamese (ADR-033 phase 2)', () => {
  it('takes the visual name and the field-well name from useVisualText()', () => {
    renderBuild(kpi, 'vi');
    expect(screen.getByRole('radiogroup', { name: 'Loại visual' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Thẻ KPI' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Giá trị' })).toBeTruthy();
    expect(screen.getByText('Bắt buộc')).toBeTruthy();
    expect(screen.getByText('Con số cần hiển thị. Kéo một trường vào đây hoặc chọn bên dưới.')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Thêm trường vào Giá trị' })).toBeTruthy();
  });

  it('translates the gallery, its groups and the add buttons', () => {
    render(<LocaleProvider locale="vi"><VisualizationsPane disabled={false} onAdd={vi.fn()} /></LocaleProvider>);
    expect(screen.getByText('Thêm một visual vào canvas. Bạn có thể đổi loại sau mà không mất trường.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Thẻ số' })).toBeTruthy();
    const add = screen.getByRole('button', { name: 'Thêm Thẻ KPI' });
    expect(add.title).toBe('Thẻ KPI — Hiển thị một con số quan trọng, ví dụ tổng doanh thu.');
  });

  it('translates the format panel, its options and the layout tip', () => {
    render(<LocaleProvider locale="vi"><FormatPane widget={bar} disabled={false} onOptions={vi.fn()} onLayout={vi.fn()} onTitle={vi.fn()} dataset={dataset} /></LocaleProvider>);
    expect(screen.getByText('Kích thước và vị trí')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Hiện nhãn dữ liệu' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Bộ màu' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ngọc lục' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tràn' })).toBeTruthy();
    expect(screen.getByText('Mẹo: kéo tay cầm ⠿ để di chuyển visual, kéo góc để đổi kích thước.')).toBeTruthy();
  });
});
