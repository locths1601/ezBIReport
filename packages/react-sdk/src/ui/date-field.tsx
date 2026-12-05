import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Dialog, Popover as AriaPopover } from 'react-aria-components';
import { useT, type DrpLocale } from '../i18n/core';
import { commonMessages } from '../i18n/messages/common';

/**
 * A compact date input: type dd/mm/yyyy or pick from a month calendar. The value stays an ISO date
 * (yyyy-mm-dd, or '' when empty), so it replaces `<input type="date">` without changing what is sent.
 */
export interface DateFieldProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  disabled?: boolean;
  /** Earliest and latest allowed dates (ISO). */
  min?: string;
  max?: string;
  size?: 'md' | 'sm';
  className?: string;
  'aria-label'?: string;
}

const MONTHS: Record<DrpLocale, string[]> = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  vi: ['Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'],
};
const WEEKDAYS: Record<DrpLocale, string[]> = { en: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'], vi: ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] };

const pad = (value: number) => String(value).padStart(2, '0');
export const toIso = (year: number, month: number, day: number) => `${year}-${pad(month + 1)}-${pad(day)}`;
const todayIso = () => { const now = new Date(); return toIso(now.getFullYear(), now.getMonth(), now.getDate()); };
const validIso = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day;
};

/** dd/mm/yyyy for display; '' for an empty or malformed value. */
export function formatDate(iso: string): string {
  return validIso(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '';
}

/** Reads what a person typed: dd/mm/yyyy, d-m-yyyy, d.m.yy or yyyy-mm-dd. Null when it is not a real date. */
export function parseDate(text: string): string | null {
  const value = text.trim();
  if (validIso(value)) return value;
  const match = /^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{2}|\d{4})$/.exec(value);
  if (!match) return null;
  const year = match[3]!.length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  const iso = toIso(year, Number(match[2]) - 1, Number(match[1]));
  return validIso(iso) ? iso : null;
}

const parts = (iso: string) => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) - 1, day: Number(iso.slice(8, 10)) });
const addDays = (iso: string, days: number) => { const { year, month, day } = parts(iso); const date = new Date(Date.UTC(year, month, day + days)); return toIso(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()); };
const addMonths = (iso: string, months: number) => {
  const { year, month, day } = parts(iso);
  const first = new Date(Date.UTC(year, month + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return toIso(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last));
};

/** The 6 × 7 days shown for a month, Monday first. */
export function monthGrid(year: number, month: number): string[] {
  const first = new Date(Date.UTC(year, month, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, index) => { const date = new Date(Date.UTC(year, month, 1 - offset + index)); return toIso(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()); });
}

export function DateField({ value, onChange, id, disabled, min, max, size = 'md', className = '', 'aria-label': ariaLabel }: DateFieldProps) {
  const t = useT(commonMessages);
  const months = MONTHS[t.locale];
  const [text, setText] = useState(formatDate(value));
  const [invalid, setInvalid] = useState(false);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(validIso(value) ? value : todayIso());
  const grid = useRef<HTMLDivElement | null>(null);
  const calendarButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { setText(formatDate(value)); setInvalid(false); }, [value]);
  useEffect(() => { if (open) setFocused(validIso(value) ? value : todayIso()); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) grid.current?.querySelector<HTMLButtonElement>(`[data-date="${focused}"]`)?.focus(); }, [open, focused]);

  const outOfRange = (iso: string) => (min !== undefined && validIso(min) && iso < min) || (max !== undefined && validIso(max) && iso > max);
  const { year, month } = parts(focused);
  const days = useMemo(() => monthGrid(year, month), [year, month]);
  const today = todayIso();

  function commit(raw: string) {
    if (!raw.trim()) { setInvalid(false); if (value !== '') onChange(''); return; }
    const iso = parseDate(raw);
    if (!iso || outOfRange(iso)) { setInvalid(true); return; }
    setInvalid(false);
    setText(formatDate(iso));
    if (iso !== value) onChange(iso);
  }
  function choose(iso: string) {
    if (outOfRange(iso)) return;
    onChange(iso);
    setText(formatDate(iso));
    setInvalid(false);
    setOpen(false);
  }
  function onGridKey(event: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, () => string> = {
      ArrowLeft: () => addDays(focused, -1), ArrowRight: () => addDays(focused, 1), ArrowUp: () => addDays(focused, -7), ArrowDown: () => addDays(focused, 7),
      PageUp: () => addMonths(focused, event.shiftKey ? -12 : -1), PageDown: () => addMonths(focused, event.shiftKey ? 12 : 1),
      Home: () => addDays(focused, -((new Date(`${focused}T00:00:00Z`).getUTCDay() + 6) % 7)), End: () => addDays(focused, 6 - ((new Date(`${focused}T00:00:00Z`).getUTCDay() + 6) % 7)),
    };
    const move = moves[event.key];
    if (move) { event.preventDefault(); setFocused(move()); }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(focused); }
  }

  return <div className={`drp-date-field drp-date-field-${size}${invalid ? ' drp-date-field-invalid' : ''}${disabled ? ' drp-date-field-disabled' : ''} ${className}`}>
    <input id={id} className="drp-date-field-input" type="text" inputMode="numeric" autoComplete="off" placeholder={t('date.placeholder')} maxLength={10}
      disabled={disabled} aria-label={ariaLabel} aria-invalid={invalid || undefined} value={text}
      onChange={event => { setText(event.target.value); setInvalid(false); }}
      onBlur={event => commit(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter') { commit(event.currentTarget.value); } else if (event.key === 'ArrowDown' && event.altKey) { event.preventDefault(); setOpen(true); } }} />
    <button ref={calendarButton} type="button" className="drp-date-field-button" disabled={disabled} aria-haspopup="dialog" aria-expanded={open}
      aria-label={ariaLabel ? t('date.chooseFor', { label: ariaLabel }) : t('date.choose')} title={t('date.openCalendar')}
      onClick={() => setOpen(current => !current)}>
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="2" y="3.5" width="12" height="10.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M2 7h12M5.5 2v3M10.5 2v3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
    </button>
    <AriaPopover triggerRef={calendarButton} isOpen={open} onOpenChange={setOpen} className="drp drp-ui-popup drp-date-popover" placement="bottom end" offset={6} containerPadding={8}>
      <Dialog className="drp-date-dialog" aria-label={t('date.calendar')}>
          <div className="drp-date-popover-header">
            <button type="button" className="drp-date-nav" aria-label={t('date.previousYear')} onClick={() => setFocused(addMonths(focused, -12))}>«</button>
            <button type="button" className="drp-date-nav" aria-label={t('date.previousMonth')} onClick={() => setFocused(addMonths(focused, -1))}>‹</button>
            <strong aria-live="polite">{months[month]} {year}</strong>
            <button type="button" className="drp-date-nav" aria-label={t('date.nextMonth')} onClick={() => setFocused(addMonths(focused, 1))}>›</button>
            <button type="button" className="drp-date-nav" aria-label={t('date.nextYear')} onClick={() => setFocused(addMonths(focused, 12))}>»</button>
          </div>
          <div className="drp-date-grid" role="grid" aria-label={`${months[month]} ${year}`} ref={grid} onKeyDown={onGridKey}>
            {WEEKDAYS[t.locale].map(day => <span key={day} className="drp-date-weekday" role="columnheader">{day}</span>)}
            {days.map(iso => {
              const outside = parts(iso).month !== month;
              const blocked = outOfRange(iso);
              return <button key={iso} type="button" role="gridcell" data-date={iso} tabIndex={iso === focused ? 0 : -1}
                className={`drp-date-day${outside ? ' outside' : ''}${iso === value ? ' selected' : ''}${iso === today ? ' today' : ''}`}
                aria-selected={iso === value} aria-label={formatDate(iso)} disabled={blocked}
                onClick={() => choose(iso)}>{parts(iso).day}</button>;
            })}
          </div>
          <div className="drp-date-popover-footer">
            <button type="button" className="drp-button drp-button-small" disabled={outOfRange(today)} onClick={() => choose(today)}>{t('date.today')}</button>
            {value && <button type="button" className="drp-button drp-button-small drp-button-ghost" onClick={() => { onChange(''); setText(''); setOpen(false); }}>{t('date.clear')}</button>}
          </div>
      </Dialog>
    </AriaPopover>
  </div>;
}
