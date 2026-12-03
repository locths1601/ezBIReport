import { resolveLocale, type DrpLocale } from '@drp/react-sdk';

/** ADR-033 D3: Studio remembers the language per browser. Storage may be unavailable. */
export const LOCALE_KEY = 'drp.locale';

export function loadLocale(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): DrpLocale {
  try { return resolveLocale(storage?.getItem(LOCALE_KEY)); } catch { return 'en'; }
}

export function saveLocale(locale: DrpLocale, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try { storage?.setItem(LOCALE_KEY, locale); } catch { /* not remembered; the choice still applies to this tab */ }
}
