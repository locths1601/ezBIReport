import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { ReportingError } from '@drp/client';
import { LocaleProvider, defineMessages, formattersFor, translate, useI18n, useT, type DrpLocale } from './core';
import { describeError } from './errors';
import { ALL_CATALOGS } from './catalogs';
import { commonMessages } from './messages/common';
import { ErrorNotice } from '../shared';
import { LanguageSwitcher } from '../ui/language-switcher';

afterEach(cleanup);

const sample = defineMessages('sample', {
  title: 'Report library',
  greeting: 'Hi {name}',
  rows_one: '{count} row',
  rows_other: '{count} rows',
  rich: 'Open <strong>Help</strong> now',
}, {
  title: 'Thư viện báo cáo',
  greeting: 'Chào {name}',
  rows_other: '{count} dòng',
  rich: 'Mở <strong>Trợ giúp</strong> ngay',
});

function Probe() {
  const t = useT(sample);
  const { formatNumber } = useI18n();
  return <div><h1>{t('title')}</h1><p>{t('greeting', { name: 'Lan' })}</p><p>{t('rows', { count: 1 })}</p><p>{t('rows', { count: 1234 })}</p><p data-testid="rich">{t.rich('rich', { strong: chunk => <strong>{chunk}</strong> })}</p><p data-testid="n">{formatNumber(1234.5)}</p></div>;
}

function Switchable() {
  const [locale, setLocale] = useState<DrpLocale>('en');
  return <LocaleProvider locale={locale}><LanguageSwitcher locale={locale} onChange={setLocale} variant="buttons" /><Probe /></LocaleProvider>;
}

describe('i18n layer (ADR-033)', () => {
  it('is English without a provider, with plurals and interpolation', () => {
    render(<Probe />);
    expect(screen.getByRole('heading', { name: 'Report library' })).toBeTruthy();
    expect(screen.getByText('Hi Lan')).toBeTruthy();
    expect(screen.getByText('1 row')).toBeTruthy();
    expect(screen.getByText('1,234 rows')).toBeTruthy();
    expect(screen.getByTestId('n').textContent).toBe('1,234.5');
    expect(screen.getByTestId('rich').querySelector('strong')?.textContent).toBe('Help');
  });

  it('switches to Vietnamese without remounting and formats numbers for vi-VN', () => {
    render(<Switchable />);
    expect(screen.getByRole('button', { name: 'English' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Tiếng Việt' }));
    expect(screen.getByRole('heading', { name: 'Thư viện báo cáo' })).toBeTruthy();
    expect(screen.getByText('1 dòng')).toBeTruthy();
    expect(screen.getByText('1.234 dòng')).toBeTruthy();
    expect(screen.getByTestId('n').textContent).toBe('1.234,5');
    expect(screen.getByTestId('rich').querySelector('strong')?.textContent).toBe('Trợ giúp');
    expect(screen.getByRole('group', { name: 'Ngôn ngữ' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { name: 'Report library' })).toBeTruthy();
  });

  it('falls back to English for an unknown locale and to the catalog for keys a host does not override', () => {
    render(<LocaleProvider locale="fr" messages={{ 'sample.greeting': 'Welcome {name}' }}><Probe /></LocaleProvider>);
    expect(screen.getByRole('heading', { name: 'Report library' })).toBeTruthy();
    expect(screen.getByText('Welcome Lan')).toBeTruthy();
  });

  it('keeps an unfilled placeholder visible instead of dropping text', () => {
    expect(translate(sample, 'vi', 'greeting')).toBe('Chào {name}');
  });

  it('formats dates for the locale and leaves invalid input as it is', () => {
    const date = new Date(Date.UTC(2026, 10, 27, 12));
    expect(formattersFor('vi').formatDate(date, { timeZone: 'UTC' })).toBe('27/11/2026');
    expect(formattersFor('en').formatDate(date, { dateStyle: 'medium', timeZone: 'UTC' })).toBe('Nov 27, 2026');
    expect(formattersFor('vi').formatDate('not a date')).toBe('not a date');
  });
});

describe('server errors (ADR-033 D4)', () => {
  it('translates a known code in Vietnamese and keeps the server text as detail', () => {
    const error = new ReportingError(409, 'last_admin', 'A workspace needs at least one administrator. Add another administrator first.', 'corr-1');
    expect(describeError(error, 'en').message).toBe(error.message);
    const vi = describeError(error, 'vi');
    expect(vi.message).toBe(commonMessages.vi['code.last_admin']);
    expect(vi.detail).toBe(error.message);
    expect(vi.correlationId).toBe('corr-1');
  });

  it('shows an unknown code as the server returned it', () => {
    const error = new ReportingError(400, 'invalid_request', 'Field "x" is not in the dataset.');
    expect(describeError(error, 'vi').message).toBe('Field "x" is not in the dataset.');
  });

  it('renders ErrorNotice in Vietnamese with the reference', () => {
    render(<LocaleProvider locale="vi"><ErrorNotice error={new ReportingError(403, 'workspace_unavailable', 'You do not have access to this workspace.', 'abc')} retry={() => {}} /></LocaleProvider>);
    expect(screen.getByText('Bạn không có quyền thực hiện thao tác này')).toBeTruthy();
    expect(screen.getByText('Bạn không có quyền truy cập workspace này.')).toBeTruthy();
    expect(screen.getByText('Mã tham chiếu: abc')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeTruthy();
  });
});

describe('catalog completeness (ADR-033 D7)', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  const tags = (text: string) => [...text.matchAll(/<(\w+)>/g)].map(match => match[1]).sort();

  it('registers catalogs with unique namespaces', () => {
    const names = ALL_CATALOGS.map(catalog => catalog.namespace);
    expect(new Set(names).size).toBe(names.length);
  });

  for (const catalog of ALL_CATALOGS) {
    it(`${catalog.namespace}: every English key has a Vietnamese entry with the same placeholders`, () => {
      const vi = catalog.vi as Record<string, string | undefined>;
      const problems: string[] = [];
      for (const [key, english] of Object.entries(catalog.en)) {
        // Vietnamese has one plural form, so a _one entry is covered by _other.
        const target = key.endsWith('_one') ? key.replace(/_one$/, '_other') : key;
        const text = vi[key] ?? vi[target];
        if (!text || !text.trim()) { problems.push(`missing ${key}`); continue; }
        const expected = placeholders(key.endsWith('_one') ? catalog.en[target] ?? english : english);
        if (placeholders(text).join() !== expected.join()) problems.push(`placeholders differ in ${key}`);
        if (tags(text).join() !== tags(english).join()) problems.push(`tags differ in ${key}`);
      }
      for (const key of Object.keys(vi)) if (!(key in catalog.en)) problems.push(`extra vi key ${key}`);
      expect(problems).toEqual([]);
    });
  }
});
