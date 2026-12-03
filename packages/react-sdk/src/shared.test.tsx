import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueryResult } from '@drp/contracts';
import { ResultTable, ResultVisual, VIRTUALIZE_FROM_ROWS } from './shared';

function resultOf(count: number): QueryResult {
  return {
    columns: [
      { id: 'name', label: 'Name', dataType: 'string' },
      { id: 'age', label: 'Age', dataType: 'integer' },
    ],
    rows: Array.from({ length: count }, (_, index) => ({ name: `Employee ${index + 1}`, age: 20 + (index % 40) })),
    hasMore: false,
  } as QueryResult;
}

const ROW = 40;
const VIEW = 400;

/** jsdom has no layout: give rows a height and the scroll box a size, as a browser would. */
function fakeLayout() {
  const scroller = () => document.querySelector<HTMLElement>('[data-testid="scroller"]');
  const restore = [
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.tagName === 'TR' ? ROW : 0; }),
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) { return this === scroller() ? VIEW : 0; }),
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return this === scroller() ? 500 * ROW : 0; }),
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      // The table header is one row tall; the body starts below it and moves up as the box scrolls.
      const top = this.tagName === 'TBODY' ? ROW - (scroller()?.scrollTop ?? 0) : 0;
      return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    }),
  ];
  return () => restore.forEach(spy => spy.mockRestore());
}

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
const dataRows = () => [...document.querySelectorAll('tbody tr[aria-rowindex]')];

afterEach(cleanup);

describe('ResultTable', () => {
  it('draws only the rows in view of a long table and keeps its full height and row count', async () => {
    const restore = fakeLayout();
    try {
      render(<div data-testid="scroller" style={{ overflowY: 'auto' }}><ResultTable result={resultOf(500)} /></div>);
      await settle();
      expect(screen.getByRole('table').getAttribute('aria-rowcount')).toBe('501');
      // Below the 40px header, 360px of 40px rows is 9 rows, plus 12 after them (none exist above the first).
      expect(dataRows()).toHaveLength(21);
      expect(dataRows()[0]!.getAttribute('aria-rowindex')).toBe('2');
      expect(document.querySelector('.drp-table-spacer')!.getAttribute('data-rows')).toBe('479');

      const box = screen.getByTestId('scroller');
      box.scrollTop = 100 * ROW;
      fireEvent.scroll(box);
      await settle();
      // With the header scrolled away, row 100 is at the top of the view; 12 rows above it are kept for smooth scrolling.
      expect(dataRows()[0]!.getAttribute('aria-rowindex')).toBe(String(87 + 2));
      expect(screen.getByText('Employee 100')).toBeTruthy();
      expect(screen.queryByText('Employee 1')).toBeNull();
      const spacers = [...document.querySelectorAll('.drp-table-spacer')].map(row => row.getAttribute('data-rows'));
      expect(spacers).toEqual(['87', String(500 - 121)]);
    } finally {
      restore();
    }
  });

  it('keeps a short table whole and unchanged', () => {
    render(<ResultTable result={resultOf(VIRTUALIZE_FROM_ROWS - 1)} />);
    expect(screen.getByRole('table').getAttribute('aria-rowcount')).toBeNull();
    expect(document.querySelectorAll('tbody tr')).toHaveLength(VIRTUALIZE_FROM_ROWS - 1);
    expect(document.querySelector('.drp-table-spacer')).toBeNull();
  });

  it('shows the first rows of a long table before it has been laid out', () => {
    render(<ResultTable result={resultOf(500)} />);
    expect(dataRows()).toHaveLength(60);
    expect(screen.getByText('Employee 60')).toBeTruthy();
  });
});

describe('ResultVisual', () => {
  it('calls the latest selection callback after the host re-renders with a new one', () => {
    const first = vi.fn();
    const second = vi.fn();
    const result = resultOf(3);
    const { rerender } = render(<ResultVisual result={result} type="table" view="table" columnLabels={{ name: 'Name' }} onSelectDimension={first} />);
    rerender(<ResultVisual result={result} type="table" view="table" columnLabels={{ name: 'Name' }} onSelectDimension={second} />);
    fireEvent.click(screen.getByText('Employee 2'));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith('name', 'Employee 2', undefined);
  });

  it('redraws when labels change by value and stops offering selection when the callback goes away', () => {
    const result = resultOf(3);
    const { rerender } = render(<ResultVisual result={result} type="table" view="table" columnLabels={{ name: 'Name' }} onSelectDimension={vi.fn()} />);
    expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(3);
    rerender(<ResultVisual result={result} type="table" view="table" columnLabels={{ name: 'Employee' }} />);
    expect(screen.getByRole('columnheader', { name: 'Employee' })).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});
