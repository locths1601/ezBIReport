import { describe, expect, it } from 'vitest';
import { ALL_CATALOGS } from '@drp/react-sdk';
import { LOCALE_KEY, loadLocale, saveLocale } from './locale';
import { shellMessages } from './messages';
import { toursFor } from './tours';

const memory = () => { const items = new Map<string, string>(); return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); }, items }; };

describe('Studio language choice (ADR-033 D3)', () => {
  it('defaults to English and remembers a choice', () => {
    const storage = memory();
    expect(loadLocale(storage)).toBe('en');
    saveLocale('vi', storage);
    expect(storage.items.get(LOCALE_KEY)).toBe('vi');
    expect(loadLocale(storage)).toBe('vi');
  });

  it('falls back to English for an unknown value or broken storage, and never throws', () => {
    expect(loadLocale({ getItem: () => 'fr' })).toBe('en');
    expect(loadLocale({ getItem: () => { throw new Error('SecurityError'); } })).toBe('en');
    expect(() => saveLocale('vi', { setItem: () => { throw new Error('QuotaExceededError'); } })).not.toThrow();
    expect(loadLocale(undefined)).toBe('en');
  });

  it('has a Vietnamese entry for every English shell key', () => {
    const vi = shellMessages.vi as Record<string, string>;
    for (const key of Object.keys(shellMessages.en)) if (!key.endsWith('_one')) expect(vi[key], key).toBeTruthy();
    expect(ALL_CATALOGS.length).toBeGreaterThan(0);
  });

  it('gives the same tours, steps and targets in both languages', () => {
    const en = toursFor(true, 'en');
    const vi = toursFor(true, 'vi');
    expect(vi.map(tour => tour.id)).toEqual(en.map(tour => tour.id));
    en.forEach((tour, index) => {
      expect(vi[index]!.steps.map(step => [step.page, step.target])).toEqual(tour.steps.map(step => [step.page, step.target]));
      expect(vi[index]!.title).not.toBe(tour.title);
    });
    expect(toursFor(false).map(tour => tour.id)).not.toContain('admin');
  });
});
