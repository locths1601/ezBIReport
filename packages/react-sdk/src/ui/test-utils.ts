import { act, fireEvent, screen, within } from '@testing-library/react';

/**
 * Opens the Radix select with this accessible name (or this trigger element) and picks an
 * option by its text, or by its value with `{ value }`.
 */
export async function pickOption(select: string | RegExp | HTMLElement, option: string | RegExp | { value: string }) {
  const trigger = select instanceof HTMLElement ? select : screen.getByRole('combobox', { name: select });
  await act(async () => {
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
  });
  const listbox = await screen.findByRole('listbox');
  const item = typeof option === 'object' && 'value' in option
    ? Array.from(listbox.querySelectorAll<HTMLElement>('[role="option"]')).find(element => element.getAttribute('data-value') === option.value)!
    : await within(listbox).findByRole('option', { name: option });
  await act(async () => {
    item.focus();
    fireEvent.keyDown(item, { key: 'Enter' });
  });
}

/** The value a Radix select currently shows. */
export function selectedValue(label: string | RegExp): string | null {
  return screen.getByRole('combobox', { name: label }).getAttribute('data-value');
}

/** Opens the multi-select with this accessible name and returns its checkbox items. */
export async function openMultiSelect(label: string | RegExp): Promise<HTMLElement[]> {
  const trigger = screen.getByRole('button', { name: label });
  await act(async () => {
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
  });
  const menu = await screen.findByRole('menu', { name: label });
  return within(menu).getAllByRole('menuitemcheckbox');
}
