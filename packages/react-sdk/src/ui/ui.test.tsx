import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Menu, MultiSelect, Select, Toggle } from './index';
import { openMultiSelect, pickOption, pressEnter, selectTrigger } from './test-utils';

afterEach(cleanup);

describe('ui primitives', () => {
  it('opens a select from the keyboard and picks an option', async () => {
    const onChange = vi.fn();
    render(<Select label="Legend position" value="top" onChange={onChange} options={[{ value: 'top', label: 'Top' }, { value: 'right', label: 'Right' }]} />);
    const trigger = selectTrigger('Legend position');
    expect(trigger.textContent).toContain('Top');
    await pickOption('Legend position', 'Right');
    expect(onChange).toHaveBeenCalledWith('right');
  });

  it('maps an empty value to the placeholder option', async () => {
    const onChange = vi.fn();
    render(<Select label="Group by" value="" onChange={onChange} options={[{ value: '', label: 'Each date' }, { value: 'month', label: 'Month' }]} />);
    expect(selectTrigger('Group by').textContent).toContain('Each date');
    await pickOption('Group by', 'Month');
    expect(onChange).toHaveBeenCalledWith('month');
  });

  it('runs menu items and toggles switches', async () => {
    const onSelect = vi.fn();
    const onToggle = vi.fn();
    render(<><Menu label="More options for Sales" items={[{ id: 'a', label: 'Duplicate', onSelect }]} /><Toggle label="Show legend" checked={false} onChange={onToggle} /></>);
    await pressEnter(screen.getByRole('button', { name: 'More options for Sales' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    expect(onSelect).toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Show legend'));
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it('ticks several values in a multi-select and keeps the list open', async () => {
    const onChange = vi.fn();
    const options = [{ value: 'sum', label: 'Sum' }, { value: 'avg', label: 'Average' }, { value: 'count', label: 'Count' }];
    const { rerender } = render(<MultiSelect label="Calculations for Revenue" value={['count']} onChange={onChange} options={options} />);
    expect(screen.getByRole('button', { name: 'Calculations for Revenue' }).textContent).toContain('Count');
    const items = await openMultiSelect('Calculations for Revenue');
    expect(items.map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
    fireEvent.click(items[0]);
    // Option order, not click order.
    expect(onChange).toHaveBeenLastCalledWith(['sum', 'count']);
    expect(screen.getByRole('menu', { name: 'Calculations for Revenue' })).toBeTruthy();
    fireEvent.click(items[2]);
    expect(onChange).toHaveBeenLastCalledWith([]);
    // The open list hides the rest of the page from assistive tech, so close it before reading the trigger.
    const menu = screen.getByRole('menu', { name: 'Calculations for Revenue' });
    fireEvent.keyDown(menu, { key: 'Escape' });
    fireEvent.keyUp(menu, { key: 'Escape' });
    rerender(<MultiSelect label="Calculations for Revenue" value={[]} onChange={onChange} options={options} placeholder="None" />);
    expect(screen.getByRole('button', { name: 'Calculations for Revenue' }).textContent).toContain('None');
  });
});
