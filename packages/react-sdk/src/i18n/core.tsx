import { createContext, Fragment, useContext, useMemo, type ReactNode } from 'react';

/*
 * DRP's small i18n layer (ADR-033). No dependency: catalogs are typed TypeScript objects,
 * `{name}` placeholders are filled from params, plurals pick `key_one` / `key_other` with
 * Intl.PluralRules, and numbers and dates use Intl for the active locale.
 * Outside any provider everything is English, so components behave as before.
 */

export type DrpLocale = 'en' | 'vi';
export const DEFAULT_LOCALE: DrpLocale = 'en';
/** Each language named in its own language, so a person can find theirs whatever is shown. */
export const SUPPORTED_LOCALES: readonly { id: DrpLocale; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'vi', name: 'Tiếng Việt' },
];
const INTL_LOCALE: Record<DrpLocale, string> = { en: 'en-US', vi: 'vi-VN' };

export function isDrpLocale(value: unknown): value is DrpLocale {
  return value === 'en' || value === 'vi';
}
/** An unknown or missing locale falls back to English. */
export function resolveLocale(value: unknown): DrpLocale {
  return isDrpLocale(value) ? value : DEFAULT_LOCALE;
}

type Plural = 'one' | 'other';
/** `rows_one` and `rows_other` are both looked up as `rows`. */
type BaseKey<K> = K extends `${infer Base}_${Plural}` ? Base : K;
/** Vietnamese has one plural form, so `_one` entries are optional there. */
export type Translation<E> =
  { [K in keyof E as K extends `${string}_one` ? never : K]: string } &
  { [K in keyof E as K extends `${string}_one` ? K : never]?: string };

export interface MessageCatalog<E extends Record<string, string> = Record<string, string>> {
  /** Prefix for host overrides: `messages={{ 'library.title': '…' }}`. */
  namespace: string;
  en: E;
  vi: Translation<E>;
}

export function defineMessages<const E extends Record<string, string>>(namespace: string, en: E, vi: Translation<E>): MessageCatalog<E> {
  return { namespace, en, vi };
}

export type Params = Record<string, string | number | null | undefined>;
export type MessageKey<E> = BaseKey<keyof E & string>;

export interface Formatters {
  /** BCP 47 tag used with Intl: en-US or vi-VN. */
  intlLocale: string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  /** A date and time, such as "Nov 27, 2026, 3:04 PM" or "15:04 27/11/2026". */
  formatDateTime: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
  /** A date only, such as "Nov 27, 2026" or "27/11/2026". */
  formatDate: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
  formatTime: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
}

const numberCache = new Map<string, Intl.NumberFormat>();
const dateCache = new Map<string, Intl.DateTimeFormat>();
const pluralCache = new Map<string, Intl.PluralRules>();

export function numberFormat(locale: DrpLocale, options: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = numberCache.get(key);
  if (!format) { format = new Intl.NumberFormat(INTL_LOCALE[locale], options); numberCache.set(key, format); }
  return format;
}
export function dateTimeFormat(locale: DrpLocale, options: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = dateCache.get(key);
  if (!format) { format = new Intl.DateTimeFormat(INTL_LOCALE[locale], options); dateCache.set(key, format); }
  return format;
}
function pluralRules(locale: DrpLocale): Intl.PluralRules {
  let rules = pluralCache.get(locale);
  if (!rules) { rules = new Intl.PluralRules(INTL_LOCALE[locale]); pluralCache.set(locale, rules); }
  return rules;
}

const asDate = (value: string | number | Date) => value instanceof Date ? value : new Date(value);
const safe = (value: string | number | Date, format: (date: Date) => string) => {
  const date = asDate(value);
  return Number.isNaN(date.getTime()) ? String(value) : format(date);
};

export function formattersFor(locale: DrpLocale): Formatters {
  return {
    intlLocale: INTL_LOCALE[locale],
    formatNumber: (value, options) => numberFormat(locale, options).format(value),
    formatDateTime: (value, options = { dateStyle: 'medium', timeStyle: 'short' }) => safe(value, date => dateTimeFormat(locale, options).format(date)),
    formatDate: (value, options = { dateStyle: 'medium' }) => safe(value, date => dateTimeFormat(locale, options).format(date)),
    formatTime: (value, options = { hour: '2-digit', minute: '2-digit' }) => safe(value, date => dateTimeFormat(locale, options).format(date)),
  };
}

function fill(template: string, locale: DrpLocale, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    if (value === undefined || value === null) return match;
    return typeof value === 'number' ? numberFormat(locale).format(value) : value;
  });
}

/** Host overrides, flat and namespaced: `{ 'library.title': 'Our reports' }`. */
export type MessageOverrides = Record<string, string>;

function lookup(catalog: MessageCatalog, locale: DrpLocale, key: string, overrides?: MessageOverrides): string | undefined {
  const local = catalog[locale] as Record<string, string | undefined>;
  return overrides?.[`${catalog.namespace}.${key}`] ?? local[key] ?? catalog.en[key];
}

/** Translates one key without React, for chart models and other plain code. */
export function translate<E extends Record<string, string>>(catalog: MessageCatalog<E>, locale: DrpLocale, key: MessageKey<E>, params?: Params, overrides?: MessageOverrides): string {
  const base = catalog as unknown as MessageCatalog;
  const count = params?.count;
  if (typeof count === 'number') {
    const rule = pluralRules(locale).select(count) as Plural | string;
    const plural = lookup(base, locale, `${key}_${rule}`, overrides) ?? lookup(base, locale, `${key}_other`, overrides);
    if (plural !== undefined) return fill(plural, locale, params);
  }
  const text = lookup(base, locale, key, overrides) ?? lookup(base, locale, `${key}_other`, overrides);
  // A missing key is a bug the completeness test catches; show the key rather than nothing.
  return text === undefined ? key : fill(text, locale, params);
}

/** `<strong>` style tags in a message, rendered by the given functions. Tags do not nest. */
export type RichTags = Record<string, (chunk: ReactNode) => ReactNode>;
export function renderRich(text: string, tags: RichTags): ReactNode {
  const parts: ReactNode[] = [];
  const pattern = /<(\w+)>(.*?)<\/\1>/gs;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const render = tags[match[1]!];
    parts.push(<Fragment key={parts.length}>{render ? render(match[2]) : match[2]}</Fragment>);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

interface LocaleState { locale: DrpLocale; overrides?: MessageOverrides }
const LocaleContext = createContext<LocaleState>({ locale: DEFAULT_LOCALE });

export interface LocaleProviderProps {
  /** `en` (default) or `vi`. Anything else falls back to English. */
  locale?: DrpLocale | string;
  /** Optional wording overrides by namespaced key, such as `{ 'library.title': 'Our reports' }`. */
  messages?: MessageOverrides;
  children: ReactNode;
}

/** Sets the language for SDK components below it. It never touches storage or `<html lang>`. */
export function LocaleProvider({ locale, messages, children }: LocaleProviderProps) {
  const value = useMemo(() => ({ locale: resolveLocale(locale), overrides: messages }), [locale, messages]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export interface I18n extends Formatters { locale: DrpLocale }

/** The active locale and its Intl formatters. */
export function useI18n(): I18n {
  const { locale } = useContext(LocaleContext);
  return useMemo(() => ({ locale, ...formattersFor(locale) }), [locale]);
}

export interface Translate<E extends Record<string, string>> {
  (key: MessageKey<E>, params?: Params): string;
  /** A message with inline tags, such as "Open <strong>Help</strong>". */
  rich: (key: MessageKey<E>, tags: RichTags, params?: Params) => ReactNode;
  locale: DrpLocale;
}

/** A typed translator for one catalog: `const t = useT(libraryMessages); t('title')`. */
export function useT<E extends Record<string, string>>(catalog: MessageCatalog<E>): Translate<E> {
  const { locale, overrides } = useContext(LocaleContext);
  return useMemo(() => {
    const t = ((key: MessageKey<E>, params?: Params) => translate(catalog, locale, key, params, overrides)) as Translate<E>;
    t.rich = (key, tags, params) => renderRich(translate(catalog, locale, key, params, overrides), tags);
    t.locale = locale;
    return t;
  }, [catalog, locale, overrides]);
}

/** Non-hook access to the current locale, for class components (they read the context directly). */
export { LocaleContext };
