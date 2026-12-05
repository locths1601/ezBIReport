import { act, fireEvent, screen, within } from '@testing-library/react';

/**
 * Activates a React Aria control from the keyboard. React Aria fires presses on key **up**,
 * so a bare keyDown (enough for Radix) does nothing.
 */
export async function pressEnter(element: HTMLElement) {
  await act(async () => {
    element.focus();
    fireEvent.keyDown(element, { key: 'Enter' });
    fireEvent.keyUp(element, { key: 'Enter' });
  });
}

/**
 * The React Aria select trigger names itself "<shown value> <label>", so the label alone
 * matches as an exact name or as the name's tail.
 */
const selectName = (label: string | RegExp) => (accessibleName: string): boolean =>
  typeof label === 'string' ? accessibleName === label || accessibleName.endsWith(` ${label}`) : label.test(accessibleName);

/** The trigger button of the select with this label (optionally inside a `within(...)` scope). */
export function selectTrigger(label: string | RegExp, scope: Pick<typeof screen, 'getByRole'> = screen): HTMLElement {
  return scope.getByRole('button', { name: selectName(label) });
}

/**
 * Opens the select with this accessible name (or this trigger element) and picks an
 * option by its text, or by its value with `{ value }`.
 */
export async function pickOption(select: string | RegExp | HTMLElement, option: string | RegExp | { value: string }) {
  const trigger = select instanceof HTMLElement ? select : selectTrigger(select);
  await pressEnter(trigger);
  const listbox = await screen.findByRole('listbox');
  const item = typeof option === 'object' && 'value' in option
    ? Array.from(listbox.querySelectorAll<HTMLElement>('[role="option"]')).find(element => element.getAttribute('data-value') === option.value)!
    : await within(listbox).findByRole('option', { name: option });
  await pressEnter(item);
}

/** The value a select currently shows. */
export function selectedValue(label: string | RegExp): string | null {
  return selectTrigger(label).getAttribute('data-value');
}

/** Closes the open menu with Escape. While a popup is open it hides the rest of the page from queries. */
export async function closeMenu(name?: string | RegExp) {
  const menu = name ? screen.getByRole('menu', { name }) : screen.getByRole('menu');
  await act(async () => {
    fireEvent.keyDown(menu, { key: 'Escape' });
    fireEvent.keyUp(menu, { key: 'Escape' });
  });
}

/** Opens the multi-select with this accessible name and returns its checkbox items. */
export async function openMultiSelect(label: string | RegExp): Promise<HTMLElement[]> {
  const trigger = screen.getByRole('button', { name: label });
  await pressEnter(trigger);
  const menu = await screen.findByRole('menu', { name: label });
  return within(menu).getAllByRole('menuitemcheckbox');
}
