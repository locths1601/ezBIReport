import { Children, forwardRef, isValidElement, useId, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { useT } from '../i18n/core';
import { commonMessages } from '../i18n/messages/common';
import { DropdownMenu, Popover as RadixPopover, Select as RadixSelect, Switch as RadixSwitch, Tooltip as RadixTooltip } from 'radix-ui';

/*
 * DRP controls on Radix UI primitives (ADR-020). Radix gives focus, keyboard and ARIA behaviour
 * without any CSS; the look comes from the DRP theme in styles.css. Portalled parts carry the
 * `drp` class so theme tokens apply outside the SDK root, and sit above full-screen mode.
 */

const Chevron = () => <svg className="drp-ui-chevron" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const Check = () => <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;

// ─── Select ─────────────────────────────────────────────────────────────────

export interface SelectOption { value: string; label: string; disabled?: boolean }

const EMPTY = '__drp_empty__';

export interface SelectProps {
  /** Accessible name; also the label tests and screen readers use. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  id?: string;
  /** Shown when nothing is selected, e.g. "+ Add field…". Defaults to the label of an empty-value option. */
  placeholder?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * A styled dropdown list. An empty value shows the placeholder, so a select can also act as an
 * "add…" picker whose value never changes.
 */
export function Select({ label, value, onChange, options, id, placeholder, disabled, size = 'md', className = '' }: SelectProps) {
  const t = useT(commonMessages);
  const empty = options.find(option => option.value === '');
  return <RadixSelect.Root
    value={value}
    onValueChange={next => onChange(next === EMPTY ? '' : next)}
    disabled={disabled}
  >
    <RadixSelect.Trigger id={id} aria-label={label} data-value={value} className={`drp-ui-select drp-ui-select-${size} ${className}`}>
      <RadixSelect.Value placeholder={placeholder ?? empty?.label ?? t('choose')} />
      <RadixSelect.Icon className="drp-ui-select-icon"><Chevron /></RadixSelect.Icon>
    </RadixSelect.Trigger>
    <RadixSelect.Portal>
      <RadixSelect.Content className="drp drp-ui-popup drp-ui-select-content" position="popper" sideOffset={4} collisionPadding={8}>
        <RadixSelect.Viewport className="drp-ui-select-viewport">
          {options.map(option => <RadixSelect.Item key={option.value || EMPTY} value={option.value || EMPTY} data-value={option.value} disabled={option.disabled} className="drp-ui-item">
            <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
            <RadixSelect.ItemIndicator className="drp-ui-item-indicator"><Check /></RadixSelect.ItemIndicator>
          </RadixSelect.Item>)}
        </RadixSelect.Viewport>
      </RadixSelect.Content>
    </RadixSelect.Portal>
  </RadixSelect.Root>;
}

/**
 * Drop-in for a native `<select>` with `<option>` children: same `value` and `onChange(event)`
 * shape, drawn as a Radix Select. Used where forms still list their options as JSX.
 */
export function OptionSelect({ value, onChange, children, id, className = '', disabled, 'aria-label': ariaLabel }: {
  value: string | number;
  onChange: (event: { target: { value: string } }) => void;
  children: ReactNode;
  id?: string;
  className?: string;
  disabled?: boolean;
  'aria-label': string;
}) {
  const text = (node: ReactNode): string => Children.toArray(node).map(part => typeof part === 'string' || typeof part === 'number' ? String(part) : '').join('');
  const options = Children.toArray(children).flatMap(child => {
    if (!isValidElement(child) || child.type !== 'option') return [];
    const props = (child as ReactElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>).props;
    return [{ value: String(props.value ?? ''), label: text(props.children), disabled: props.disabled }];
  });
  const compact = className.includes('drp-input-compact');
  return <Select
    id={id}
    label={ariaLabel}
    value={String(value)}
    disabled={disabled}
    size={compact ? 'sm' : 'md'}
    className={className.replace(/drp-input(-compact)?/g, '').trim()}
    options={options}
    onChange={next => onChange({ target: { value: next } })}
  />;
}

// ─── Menu ───────────────────────────────────────────────────────────────────

export interface MenuItem { id: string; label: string; shortcut?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }

/** A "More options" menu button. */
export function Menu({ label, items, trigger = '⋯', align = 'end', menuLabel }: { label: string; items: MenuItem[]; trigger?: ReactNode; align?: 'start' | 'end'; /** Name of the open list; defaults to the trigger label. */ menuLabel?: string }) {
  const t = useT(commonMessages);
  return <DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger asChild>
      <button type="button" className="drp-icon-button drp-icon-button-small" aria-label={label} title={t('moreOptions')} onClick={event => event.stopPropagation()}>{trigger}</button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className="drp drp-ui-popup drp-ui-menu" align={align} sideOffset={4} collisionPadding={8} aria-label={menuLabel ?? label.replace(/^More options for /, 'Options for ')} onClick={event => event.stopPropagation()}>
        {items.map(item => <DropdownMenu.Item
          key={item.id}
          className={`drp-ui-item${item.danger ? ' drp-ui-item-danger' : ''}`}
          disabled={item.disabled}
          onSelect={() => item.onSelect()}
        >
          <span>{item.label}</span>
          {item.shortcut && <kbd>{item.shortcut}</kbd>}
        </DropdownMenu.Item>)}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

// ─── Multi-select ───────────────────────────────────────────────────────────

export interface MultiSelectProps {
  /** Accessible name of the trigger and the list. */
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  options: SelectOption[];
  /** Shown when nothing is chosen. */
  placeholder?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * A dropdown of checkbox items for choosing several values. The list stays open while the
 * person ticks items; the trigger summarises the choice in option order.
 */
export function MultiSelect({ label, value, onChange, options, placeholder, disabled, size = 'md', className = '' }: MultiSelectProps) {
  const t = useT(commonMessages);
  const chosen = options.filter(option => value.includes(option.value));
  const summary = chosen.map(option => option.label).join(', ');
  const toggle = (option: string, on: boolean) => onChange(options.map(item => item.value).filter(item => item === option ? on : value.includes(item)));
  return <DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger asChild disabled={disabled}>
      <button type="button" aria-label={label} title={summary || undefined} data-value={value.join(',')} className={`drp-ui-select drp-ui-select-${size} drp-ui-multiselect ${className}`} {...(chosen.length ? {} : { 'data-placeholder': '' })}>
        <span>{summary || (placeholder ?? t('none'))}</span>
        <span className="drp-ui-select-icon"><Chevron /></span>
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className="drp drp-ui-popup drp-ui-menu" align="start" sideOffset={4} collisionPadding={8} aria-label={label}>
        {options.map(option => <DropdownMenu.CheckboxItem
          key={option.value}
          className="drp-ui-item drp-ui-check-item"
          checked={value.includes(option.value)}
          disabled={option.disabled}
          onCheckedChange={on => toggle(option.value, on === true)}
          onSelect={event => event.preventDefault()}
        >
          <span className="drp-ui-checkbox" aria-hidden="true"><DropdownMenu.ItemIndicator><Check /></DropdownMenu.ItemIndicator></span>
          <span>{option.label}</span>
        </DropdownMenu.CheckboxItem>)}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

// ─── Popover ────────────────────────────────────────────────────────────────

export function Popover({ trigger, label, open, onOpenChange, children, className = '' }: {
  trigger: ReactNode;
  label: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  className?: string;
}) {
  return <RadixPopover.Root open={open} onOpenChange={onOpenChange}>
    <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
    <RadixPopover.Portal>
      <RadixPopover.Content className={`drp drp-ui-popup drp-ui-popover ${className}`} aria-label={label} align="start" sideOffset={6} collisionPadding={8}>
        {children}
      </RadixPopover.Content>
    </RadixPopover.Portal>
  </RadixPopover.Root>;
}

// ─── Switch ─────────────────────────────────────────────────────────────────

/** An on/off setting with its label, e.g. "Show legend". */
export function Toggle({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return <div className="drp-ui-toggle">
    <RadixSwitch.Root id={id} className="drp-ui-switch" checked={checked} disabled={disabled} onCheckedChange={onChange}>
      <RadixSwitch.Thumb className="drp-ui-switch-thumb" />
    </RadixSwitch.Root>
    <label htmlFor={id}>{label}</label>
  </div>;
}

// ─── Icon button with tooltip ───────────────────────────────────────────────

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name and tooltip text. */
  label: string;
  tooltip?: string;
  size?: 'sm' | 'md';
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ label, tooltip, size = 'md', className = '', children, ...rest }, ref) {
  return <RadixTooltip.Provider delayDuration={300}>
    <RadixTooltip.Root>
      <RadixTooltip.Trigger asChild>
        <button ref={ref} type="button" aria-label={label} className={`drp-icon-button${size === 'sm' ? ' drp-icon-button-small' : ''} ${className}`} {...rest}>{children}</button>
      </RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content className="drp drp-ui-tooltip" sideOffset={6}>{tooltip ?? label}</RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  </RadixTooltip.Provider>;
});
