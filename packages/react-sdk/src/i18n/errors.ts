import { ReportingError } from '@drp/client';
import { useCallback, useContext } from 'react';
import { LocaleContext, translate, type DrpLocale, type MessageKey, type MessageOverrides } from './core';
import { commonMessages } from './messages/common';

export interface ErrorText {
  /** What to show: the translated text for a known code, else the server's own message. */
  message: string;
  /** The server's original message when a translation replaced it (for "Technical details"). */
  detail?: string;
  code?: string;
  correlationId?: string;
}

type CommonKey = MessageKey<typeof commonMessages.en>;
const hasCode = (code: string): code is string => Object.prototype.hasOwnProperty.call(commonMessages.en, `code.${code}`);

/**
 * Server messages stay as the API returns them (English). A known `code` gets a translated
 * sentence in the active locale; the original message is kept as detail.
 */
export function describeError(error: unknown, locale: DrpLocale, overrides?: MessageOverrides): ErrorText {
  if (error instanceof ReportingError) {
    const base = { code: error.code, correlationId: error.correlationId };
    if (locale !== 'en' && error.code && hasCode(error.code)) {
      const message = translate(commonMessages, locale, `code.${error.code}` as CommonKey, undefined, overrides);
      return { ...base, message, detail: error.message && error.message !== message ? error.message : undefined };
    }
    return { ...base, message: error.message || translate(commonMessages, locale, 'error.unknown', undefined, overrides) };
  }
  // English keeps the browser's own text, as before ADR-033.
  if (error instanceof TypeError && locale !== 'en') return { message: translate(commonMessages, locale, 'error.network', undefined, overrides), detail: error.message || undefined };
  if (error instanceof Error && error.message) return { message: error.message };
  return { message: translate(commonMessages, locale, 'error.unknown', undefined, overrides) };
}

/** `const describe = useErrorText(); describe(error).message` in the active locale. */
export function useErrorText(): (error: unknown) => ErrorText {
  const { locale, overrides } = useContext(LocaleContext);
  return useCallback((error: unknown) => describeError(error, locale, overrides), [locale, overrides]);
}

/** Shorthand for screens that show one line of error text: `setError(errorMessage(reason))`. */
export function useErrorMessage(): (error: unknown) => string {
  const describe = useErrorText();
  return useCallback((error: unknown) => describe(error).message, [describe]);
}
