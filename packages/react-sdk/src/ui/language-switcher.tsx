import { SUPPORTED_LOCALES, useT, type DrpLocale } from '../i18n/core';
import { commonMessages } from '../i18n/messages/common';
import { Select } from './index';

export interface LanguageSwitcherProps {
  locale: DrpLocale;
  onChange: (locale: DrpLocale) => void;
  /** `buttons` for sign-in pages, `select` for a compact top bar. */
  variant?: 'buttons' | 'select';
  className?: string;
}

/**
 * Choose the UI language (ADR-033 D3). Each language is named in its own language. The host
 * stores the choice; this control only reports it.
 */
export function LanguageSwitcher({ locale, onChange, variant = 'select', className = '' }: LanguageSwitcherProps) {
  const t = useT(commonMessages);
  if (variant === 'buttons') {
    return <div className={`drp-language-buttons ${className}`} role="group" aria-label={t('language')}>
      {SUPPORTED_LOCALES.map(item => <button key={item.id} type="button" lang={item.id} aria-pressed={item.id === locale}
        className={`drp-language-button${item.id === locale ? ' active' : ''}`} onClick={() => { if (item.id !== locale) onChange(item.id); }}>{item.name}</button>)}
    </div>;
  }
  return <Select label={t('language')} size="sm" className={`drp-language-select ${className}`} value={locale}
    options={SUPPORTED_LOCALES.map(item => ({ value: item.id, label: item.name }))}
    onChange={value => { const next = SUPPORTED_LOCALES.find(item => item.id === value); if (next) onChange(next.id); }} />;
}
