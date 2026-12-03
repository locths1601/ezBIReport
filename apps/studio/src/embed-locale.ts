import { resolveLocale, type DrpLocale } from '@drp/react-sdk';

/**
 * ADR-033 addendum (2026-11-30): the language of an embed or public-link page. A partner appends `?lang=vi` to the
 * iframe address (`/embed/{id}?lang=vi#token=…`, `/p/{secret}?lang=vi`). A region tag such as `vi-VN` counts as
 * Vietnamese; anything else, or no parameter, keeps English, the default. The page never stores the choice.
 */
export function embedLocale(search: string): DrpLocale {
  const value = new URLSearchParams(search).get('lang')?.trim().toLowerCase().split(/[-_]/)[0];
  return resolveLocale(value);
}
