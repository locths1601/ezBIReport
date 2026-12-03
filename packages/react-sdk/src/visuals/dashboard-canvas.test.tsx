// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DashboardWidget } from '@drp/contracts';
import { LocaleProvider } from '../i18n/core';
import { DashboardCanvas } from './dashboard-canvas';

afterEach(cleanup);

const widget = {
  id: 'w1', type: 'bar', layout: { x: 0, y: 0, w: 6, h: 4 },
  query: { schemaVersion: 1, datasetId: 'sales.orders', dimensions: ['region'], measures: [], filters: [], sort: [], limit: 100 },
} as unknown as DashboardWidget;

function renderCanvas(locale?: string) {
  const onCommit = vi.fn();
  const canvas = <DashboardCanvas widgets={[widget]} disabled={false} titleOf={() => 'Revenue'} onCommit={onCommit}
    renderWidget={(_, handles) => <div>{handles.moveHandle}</div>} />;
  render(locale ? <LocaleProvider locale={locale}>{canvas}</LocaleProvider> : canvas);
  return onCommit;
}

describe('DashboardCanvas', () => {
  it('names the move handle and announces a keyboard move in English', () => {
    const onCommit = renderCanvas();
    const handle = screen.getByRole('button', { name: 'Move Revenue' });
    expect(handle.title).toBe('Drag to move. Arrow keys move, Shift+arrow keys resize.');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe('Moved Revenue: column 2, row 1, 6 columns wide, 4 rows tall.');
  });

  it('names the move handle and announces in Vietnamese (ADR-033)', () => {
    renderCanvas('vi');
    const handle = screen.getByRole('button', { name: 'Di chuyển Revenue' });
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    expect(screen.getByRole('status').textContent).toMatch(/^Đã đổi kích thước Revenue: /);
  });
});
