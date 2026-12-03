import { describe, expect, it } from 'vitest';
import { VISUALS, measureLabel, visualTitle } from './registry';
import { visualTextFor } from './visual-text';
import { visualsMessages } from '../i18n/messages/visuals';

describe('visual text (ADR-033 phase 2)', () => {
  const en = visualTextFor('en');
  const vi = visualTextFor('vi');

  it('matches the registry word for word in English, so the catalog cannot drift', () => {
    const drift: string[] = [];
    for (const visual of VISUALS) {
      if (en.label(visual.type) !== visual.label) drift.push(`label ${visual.type}`);
      if (en.description(visual.type) !== visual.description) drift.push(`description ${visual.type}`);
      if (en.group(visual.group) !== visual.group) drift.push(`group ${visual.group}`);
      for (const role of visual.roles) {
        if (en.roleLabel(visual.type, role.id) !== role.label) drift.push(`role label ${visual.type}.${role.id}`);
        if (en.roleHint(visual.type, role.id) !== role.hint) drift.push(`role hint ${visual.type}.${role.id}`);
      }
    }
    expect(drift).toEqual([]);
  });

  it('has no catalog key without a matching registry entry', () => {
    const expected = new Set<string>();
    for (const visual of VISUALS) {
      expected.add(`visual.${visual.type}.label`).add(`visual.${visual.type}.description`).add(`group.${visual.group}`);
      for (const role of visual.roles) expected.add(`role.${visual.type}.${role.id}.label`).add(`role.${visual.type}.${role.id}.hint`);
    }
    expect(Object.keys(visualsMessages.en).filter(key => !expected.has(key))).toEqual([]);
  });

  it('translates names and field wells into Vietnamese', () => {
    expect(vi.label('kpi')).toBe('Thẻ KPI');
    expect(vi.roleLabel('bar', 'values')).toBe('Giá trị');
    expect(vi.roleHint('line', 'category')).toBe('Thường là ngày hoặc kỳ.');
    expect(vi.group('Cards')).toBe('Thẻ số');
    const bar = vi.visual('bar');
    expect(bar.label).toBe('Biểu đồ cột ngang');
    expect(bar.roles.map(role => role.label)).toEqual(['Nhóm', 'Chú giải', 'Giá trị', 'Chú thích khi trỏ']);
    // Structure is untouched, only the text.
    expect(bar.roles.map(role => [role.id, role.min, role.max])).toEqual(VISUALS.find(item => item.type === 'bar')!.roles.map(role => [role.id, role.min, role.max]));
  });
});

describe('derived text (ADR-033 phase 2)', () => {
  const dataset = { id: 'sales', version: 1, fields: [
    { id: 'revenue', label: 'Revenue', dataType: 'decimal' as const, role: 'measure' as const },
    { id: 'region', label: 'Region', dataType: 'string' as const, role: 'dimension' as const },
  ] } as unknown as Parameters<typeof measureLabel>[1];
  const widget = { type: 'bar' as const, query: { datasetId: 'sales', dimensions: ['region'], measures: [{ field: 'revenue', aggregation: 'count' as const, alias: 'c' }], filters: [], sort: [] } };

  it('names an aggregated measure in each language', () => {
    expect(measureLabel({ field: 'revenue', aggregation: 'count' }, dataset)).toBe('Count of Revenue');
    expect(measureLabel({ field: 'revenue', aggregation: 'count' }, dataset, 'vi')).toBe('Số lượng Revenue');
    expect(measureLabel({ field: 'revenue', aggregation: 'sum' }, dataset, 'vi')).toBe('Revenue');
  });

  it('derives a visual title in each language and never touches the author’s own title', () => {
    expect(visualTitle(widget as never, dataset)).toBe('Count of Revenue by Region');
    expect(visualTitle(widget as never, dataset, undefined, 'vi')).toBe('Số lượng Revenue theo Region');
    expect(visualTitle({ ...widget, title: 'Doanh thu' } as never, dataset, undefined, 'en')).toBe('Doanh thu');
  });
});
