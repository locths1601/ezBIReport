import { describe, expect, it } from 'vitest';
import { embedLocale } from './embed-locale';

describe('embed page language (ADR-033 addendum)', () => {
  it('is English without a lang parameter', () => {
    expect(embedLocale('')).toBe('en');
    expect(embedLocale('?other=1')).toBe('en');
  });

  it('is Vietnamese for lang=vi, in any case and with a region tag', () => {
    expect(embedLocale('?lang=vi')).toBe('vi');
    expect(embedLocale('?lang=VI')).toBe('vi');
    expect(embedLocale('?lang=vi-VN')).toBe('vi');
    expect(embedLocale('?x=1&lang=vi_VN')).toBe('vi');
  });

  it('falls back to English for an unknown or empty value', () => {
    expect(embedLocale('?lang=fr')).toBe('en');
    expect(embedLocale('?lang=')).toBe('en');
    expect(embedLocale('?lang=%3Cscript%3E')).toBe('en');
  });
});
