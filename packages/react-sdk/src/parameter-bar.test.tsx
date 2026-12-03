import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DatasetDefinition } from '@drp/contracts';
import { ParameterBar, parameterProblem, parameterValuesFor, parametersOf } from './parameter-bar';
import { LocaleProvider } from './i18n/core';

const turnover: DatasetDefinition = {
  schemaVersion: 1, id: 'hr.turnover', version: 3, name: 'Turnover', description: '', grain: 'One row per leaver', fields: [],
  parameters: [
    { name: '@FromYear', label: 'Từ năm', dataType: 'date', defaultValue: '2025-01-01' },
    { name: '@ToYear', label: 'Đến năm', dataType: 'date', defaultValue: '2026-12-31' },
  ],
};
const other: DatasetDefinition = { ...turnover, id: 'hr.other', parameters: [{ name: '@fromyear', label: 'From', dataType: 'date', defaultValue: '2024-01-01' }, { name: '@Level', label: 'Level', dataType: 'integer', defaultValue: '1' }] };

describe('ADR-024 parameter bar', () => {
  afterEach(cleanup);
  it('lists each parameter once across datasets and sends only declared values', () => {
    expect(parametersOf([turnover, other, undefined]).map(item => item.name)).toEqual(['@FromYear', '@ToYear', '@Level']);
    expect(parameterValuesFor(turnover, null)).toBeUndefined();
    expect(parameterValuesFor(turnover, { '@fromyear': '2024-01-01', '@level': '3' })).toEqual([{ name: '@FromYear', value: '2024-01-01' }]);
    expect(parameterValuesFor(other, { '@fromyear': '2024-01-01', '@level': '3' })).toEqual([{ name: '@fromyear', value: '2024-01-01' }, { name: '@Level', value: '3' }]);
    expect(parameterValuesFor({ ...turnover, parameters: undefined }, { '@fromyear': 'x' })).toBeUndefined();
  });

  it('explains invalid values in the words a viewer reads', () => {
    const [from] = turnover.parameters!;
    expect(parameterProblem(from!, '2025-02-01')).toBeNull();
    expect(parameterProblem(from!, '01/02/2025')).toBe('Choose a date for Từ năm.');
    expect(parameterProblem({ ...from!, dataType: 'integer', label: 'Level' }, '1.5')).toBe('Level must be a whole number.');
    expect(parameterProblem({ ...from!, dataType: 'decimal', label: 'Rate' }, '1,5')).toBe('Rate must be a number such as 1234.5.');
  });

  it('starts from the defaults, applies changed values and resets', () => {
    const onApply = vi.fn();
    const { rerender } = render(<ParameterBar parameters={turnover.parameters!} applied={null} onApply={onApply} />);
    const from = screen.getByLabelText('Từ năm') as HTMLInputElement;
    expect(from.value).toBe('01/01/2025');
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Reset' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(from, { target: { value: '01/01/2026' } });
    fireEvent.blur(from);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onApply).toHaveBeenCalledWith({ '@fromyear': '2026-01-01', '@toyear': '2026-12-31' });
    rerender(<ParameterBar parameters={turnover.parameters!} applied={{ '@fromyear': '2026-01-01', '@toyear': '2026-12-31' }} onApply={onApply} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onApply).toHaveBeenLastCalledWith(null);
  });

  it('blocks Apply while a value is invalid', () => {
    const onApply = vi.fn();
    render(<ParameterBar parameters={[{ name: '@Level', label: 'Level', dataType: 'integer', defaultValue: '1' }]} applied={null} onApply={onApply} />);
    fireEvent.change(screen.getByLabelText('Level'), { target: { value: 'two' } });
    expect(screen.getByRole('alert').textContent).toBe('Level must be a whole number.');
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('renders nothing when no dataset has parameters', () => {
    const { container } = render(<ParameterBar parameters={[]} applied={null} onApply={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('ParameterBar in Vietnamese (ADR-033)', () => {
  afterEach(cleanup);
  it('labels the bar and its buttons and explains problems in Vietnamese', () => {
    render(<LocaleProvider locale="vi"><ParameterBar parameters={[{ name: '@Level', label: 'Level', dataType: 'integer', defaultValue: '1' }]} applied={null} onApply={vi.fn()} /></LocaleProvider>);
    expect(screen.getByRole('group', { name: 'Tham số báo cáo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Đặt lại' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Level'), { target: { value: 'two' } });
    expect(screen.getByRole('alert').textContent).toBe('Level phải là số nguyên.');
    expect((screen.getByRole('button', { name: 'Áp dụng' }) as HTMLButtonElement).disabled).toBe(true);
    expect(parameterProblem({ name: '@D', label: 'Ngày', dataType: 'date', defaultValue: '' }, 'x', 'vi')).toBe('Chọn ngày cho Ngày.');
  });
});
