import { Children, forwardRef, isValidElement, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { useT } from '../i18n/core';
import { commonMessages } from '../i18n/messages/common';
import {
  Button, Dialog, DialogTrigger, ListBox, ListBoxItem,
  Menu as AriaMenu, MenuItem as AriaMenuItem, MenuTrigger,
  Popover as AriaPopover, Select as AriaSelect, SelectValue,
  Switch as AriaSwitch, Tooltip as AriaTooltip, TooltipTrigger,
  type Key,
} from 'react-aria-components';

/*
 * DRP controls on React Aria Components (ADR-038, formerly Radix per ADR-020). React Aria gives
 * focus, keyboard and ARIA behaviour without any CSS; the look comes from the DRP theme in
 * styles.css. Portalled parts carry the `drp` class so theme tokens apply outside the SDK root,
 * and sit above full-screen mode.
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
  return <AriaSelect
    className="drp-ui-select-root"
    aria-label={label}
    value={value === '' ? null : value}
    onChange={(key: Key | null) => onChange(key == null || key === EMPTY ? '' : String(key))}
    isDisabled={disabled}
  >
    <Button id={id} data-value={value} className={`drp-ui-select drp-ui-select-${size} ${className}`}>
      <SelectValue>
        {({ defaultChildren, isPlaceholder }) => isPlaceholder
          ? <span data-placeholder="">{placeholder ?? empty?.label ?? t('choose')}</span>
          : defaultChildren}
      </SelectValue>
      <span className="drp-ui-select-icon" aria-hidden="true"><Chevron /></span>
    </Button>
    <AriaPopover className="drp drp-ui-popup drp-ui-select-content" offset={4} containerPadding={8} maxHeight={360}>
      <ListBox className="drp-ui-select-viewport">
        {options.map(option => <ListBoxItem
          key={option.value || EMPTY}
          id={option.value || EMPTY}
          textValue={option.label}
          isDisabled={option.disabled}
          data-value={option.value}
          className="drp-ui-item"
        >
          {({ isSelected }) => <>
            <span className="drp-ui-item-label">{option.label}</span>
            {isSelected && <span className="drp-ui-item-indicator"><Check /></span>}
          </>}
        </ListBoxItem>)}
      </ListBox>
    </AriaPopover>
  </AriaSelect>;
}

/**
 * Drop-in for a native `<select>` with `<option>` children: same `value` and `onChange(event)`
 * shape, drawn as a styled Select. Used where forms still list their options as JSX.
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
    className={className.replace(/drp-input(-compact)?/g, '').trim()}
    options={options}
    onChange={next => onChange({ target: { value: next } })}
  />;
}

// ─── Menu ───────────────────────────────────────────────────────────────────

export interface MenuItem { id: string; label: string; shortcut?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }

/** A "More options" menu button. */
export function Menu({ label, items, trigger = '⋯', align = 'end', menuLabel }: { label: string; items: MenuItem[]; trigger?: ReactNode; align?: 'start' | 'end'; /** Name of the open list; defaults to the trigger label. */ menuLabel?: string }) {
  const t = useT(commonMessages);
  // The wrapper keeps a click on the trigger from also activating a clickable row around it.
  return <span style={{ display: 'contents' }} onClick={event => event.stopPropagation()}>
    <MenuTrigger>
      <TooltipTrigger delay={300}>
        <Button className="drp-icon-button drp-icon-button-small" aria-label={label}>{trigger}</Button>
        <AriaTooltip className="drp drp-ui-tooltip" offset={6}>{t('moreOptions')}</AriaTooltip>
      </TooltipTrigger>
      <AriaPopover className="drp drp-ui-popup drp-ui-menu" placement={align === 'end' ? 'bottom end' : 'bottom start'} offset={4} containerPadding={8} maxHeight={360}>
        <AriaMenu aria-label={menuLabel ?? label.replace(/^More options for /, 'Options for ')} onAction={(id: Key) => items.find(item => item.id === id)?.onSelect()}>
          {items.map(item => <AriaMenuItem
            key={item.id}
            id={item.id}
            textValue={item.label}
            isDisabled={item.disabled}
            className={`drp-ui-item${item.danger ? ' drp-ui-item-danger' : ''}`}
          >
            <span>{item.label}</span>
            {item.shortcut && <kbd>{item.shortcut}</kbd>}
          </AriaMenuItem>)}
        </AriaMenu>
      </AriaPopover>
    </MenuTrigger>
  </span>;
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
  return <MenuTrigger>
    <Button
      aria-label={label}
      data-value={value.join(',')}
      isDisabled={disabled}
      className={`drp-ui-select drp-ui-select-${size} drp-ui-multiselect ${className}`}
      {...(chosen.length ? {} : { 'data-placeholder': '' })}
    >
      <span>{summary || (placeholder ?? t('none'))}</span>
      <span className="drp-ui-select-icon" aria-hidden="true"><Chevron /></span>
    </Button>
    <AriaPopover className="drp drp-ui-popup drp-ui-menu" placement="bottom start" offset={4} containerPadding={8} maxHeight={360}>
      <AriaMenu
        aria-label={label}
        selectionMode="multiple"
        selectedKeys={new Set<Key>(value)}
        onSelectionChange={keys => { if (keys !== 'all') onChange(options.map(option => option.value).filter(option => keys.has(option))); }}
      >
        {options.map(option => <AriaMenuItem
          key={option.value}
          id={option.value}
          textValue={option.label}
          isDisabled={option.disabled}
          className="drp-ui-item drp-ui-check-item"
        >
          {({ isSelected }) => <>
            <span className="drp-ui-checkbox" aria-hidden="true">{isSelected && <Check />}</span>
            <span>{option.label}</span>
          </>}
        </AriaMenuItem>)}
      </AriaMenu>
    </AriaPopover>
  </MenuTrigger>;
}

// ─── Popover ────────────────────────────────────────────────────────────────

export function Popover({ trigger, label, open, onOpenChange, children, className = '' }: {
  /** A `<button>` element; its className, children and disabled state draw the trigger. */
  trigger: ReactNode;
  label: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  className?: string;
}) {
  const props = isValidElement(trigger) ? (trigger as ReactElement<ButtonHTMLAttributes<HTMLButtonElement>>).props : {};
  return <DialogTrigger isOpen={open} onOpenChange={onOpenChange}>
    <Button className={props.className} isDisabled={props.disabled} aria-label={props['aria-label']}>{props.children}</Button>
    <AriaPopover className={`drp drp-ui-popup drp-ui-popover ${className}`} placement="bottom start" offset={6} containerPadding={8}>
      <Dialog className="drp-ui-dialog" aria-label={label}>{children}</Dialog>
    </AriaPopover>
  </DialogTrigger>;
}

// ─── Switch ─────────────────────────────────────────────────────────────────

/** An on/off setting with its label, e.g. "Show legend". */
export function Toggle({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return <AriaSwitch className="drp-ui-toggle" isSelected={checked} onChange={onChange} isDisabled={disabled}>
    <span className="drp-ui-switch" aria-hidden="true"><span className="drp-ui-switch-thumb" /></span>
    <span className="drp-ui-toggle-text">{label}</span>
  </AriaSwitch>;
}

// ─── Icon button with tooltip ───────────────────────────────────────────────

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name and tooltip text. */
  label: string;
  tooltip?: string;
  size?: 'sm' | 'md';
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ label, tooltip, size = 'md', className = '', children, onClick, disabled, id, style, 'aria-pressed': ariaPressed }, ref) {
  return <TooltipTrigger delay={300}>
    <Button
      ref={ref}
      id={id}
      style={style}
      aria-label={label}
      aria-pressed={ariaPressed}
      isDisabled={disabled}
      onPress={onClick ? () => (onClick as unknown as () => void)() : undefined}
      className={`drp-icon-button${size === 'sm' ? ' drp-icon-button-small' : ''} ${className}`}
    >{children}</Button>
    <AriaTooltip className="drp drp-ui-tooltip" offset={6}>{tooltip ?? label}</AriaTooltip>
  </TooltipTrigger>;
});
