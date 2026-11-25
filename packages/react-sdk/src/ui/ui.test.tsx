import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Menu, Select, Toggle } from './index';
import { pickOption } from './test-utils';

afterEach(cleanup);

describe('ui primitives', () => {
  it('opens a select from the keyboard and picks an option', async () => {
    const onChange = vi.fn();
    render(<Select label="Legend position" value="top" onChange={onChange} options={[{ value: 'top', label: 'Top' }, { value: 'right', label: 'Right' }]} />);
    const trigger = screen.getByRole('combobox', { name: 'Legend position' });
    expect(trigger.textContent).toContain('Top');
    await pickOption('Legend position', 'Right');
    expect(onChange).toHaveBeenCalledWith('right');
  });

  it('maps an empty value to the placeholder option', async () => {
    const onChange = vi.fn();
    render(<Select label="Group by" value="" onChange={onChange} options={[{ value: '', label: 'Each date' }, { value: 'month', label: 'Month' }]} />);
    expect(screen.getByRole('combobox', { name: 'Group by' }).textContent).toContain('Each date');
    await pickOption('Group by', 'Month');
    expect(onChange).toHaveBeenCalledWith('month');
  });

  it('runs menu items and toggles switches', async () => {
    const onSelect = vi.fn();
    const onToggle = vi.fn();
    render(<><Menu label="More options for Sales" items={[{ id: 'a', label: 'Duplicate', onSelect }]} /><Toggle label="Show legend" checked={false} onChange={onToggle} /></>);
    fireEvent.keyDown(screen.getByRole('button', { name: 'More options for Sales' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    expect(onSelect).toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Show legend'));
    expect(onToggle).toHaveBeenCalledWith(true);
  });
});
