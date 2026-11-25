// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { DateField, formatDate, monthGrid, parseDate } from './date-field';

afterEach(cleanup);

function Harness({ initial = '', onChange = () => {}, min, max }: { initial?: string; onChange?: (value: string) => void; min?: string; max?: string }) {
  const [value, setValue] = useState(initial);
  return <DateField aria-label="Từ ngày" value={value} min={min} max={max} onChange={next => { setValue(next); onChange(next); }} />;
}

describe('date parsing and display', () => {
  it('shows dd/mm/yyyy and reads what people type', () => {
    expect(formatDate('2026-11-24')).toBe('24/11/2026');
    expect(formatDate('')).toBe('');
    expect(parseDate('24/11/2026')).toBe('2026-11-24');
    expect(parseDate('1-2-26')).toBe('2026-02-01');
    expect(parseDate('5.9.2025')).toBe('2025-09-05');
    expect(parseDate('2026-11-24')).toBe('2026-11-24');
    for (const bad of ['31/02/2026', '2026-13-01', '24/11', 'hôm nay', '']) expect(parseDate(bad)).toBeNull();
  });

  it('lays out a month Monday first in six weeks', () => {
    const days = monthGrid(2026, 10); // November 2026 starts on a Sunday.
    expect(days).toHaveLength(42);
    expect(days[0]).toBe('2026-10-26');
    expect(days[6]).toBe('2026-11-01');
  });
});

describe('DateField', () => {
  it('commits a typed date on blur and flags an impossible one', () => {
    const onChange = vi.fn();
    render(<Harness initial="2025-01-01" onChange={onChange} />);
    const input = screen.getByLabelText('Từ ngày') as HTMLInputElement;
    expect(input.value).toBe('01/01/2025');
    fireEvent.change(input, { target: { value: '15/3/2026' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith('2026-03-15');
    expect(input.value).toBe('15/03/2026');
    fireEvent.change(input, { target: { value: '31/02/2026' } });
    fireEvent.blur(input);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('picks a day from the calendar and respects the allowed range', () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-11-10" min="2026-11-05" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose date for Từ ngày' }));
    expect(screen.getByText('November 2026')).toBeTruthy();
    expect((screen.getByRole('gridcell', { name: '04/11/2026' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('gridcell', { name: '20/11/2026' }));
    expect(onChange).toHaveBeenCalledWith('2026-11-20');
    expect((screen.getByLabelText('Từ ngày') as HTMLInputElement).value).toBe('20/11/2026');
  });

  it('moves through the calendar with the keyboard', () => {
    const onChange = vi.fn();
    render(<Harness initial="2026-11-30" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose date for Từ ngày' }));
    const grid = screen.getByRole('grid');
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(screen.getByText('December 2026')).toBeTruthy();
    fireEvent.keyDown(grid, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('2026-12-01');
  });
});
