import { describe, expect, it } from 'vitest';
import { bodyHeightForRows, clampLayout, firstFreeSlot, insertWidget, moveWidgetTo, normalizeLayout, overlaps, removeFromLayout, resizeWidgetTo } from './layout';

type Item = { id: string; layout: { x: number; y: number; w: number; h: number } };
const item = (id: string, x: number, y: number, w: number, h: number): Item => ({ id, layout: { x, y, w, h } });
const at = (items: Item[], id: string) => items.find(entry => entry.id === id)!.layout;

function assertNoOverlap(items: Item[]) {
  for (let a = 0; a < items.length; a += 1) {
    for (let b = a + 1; b < items.length; b += 1) expect(overlaps(items[a]!.layout, items[b]!.layout), `${items[a]!.id} overlaps ${items[b]!.id}`).toBe(false);
  }
}

const starter = [item('kpi', 0, 0, 4, 2), item('bar', 4, 0, 8, 4), item('table', 0, 4, 12, 4)];

describe('dashboard layout', () => {
  it('keeps a consistent layout and closes empty rows', () => {
    expect(normalizeLayout(starter)).toEqual(starter);
    const gap = normalizeLayout([item('a', 0, 3, 6, 2), item('b', 6, 3, 6, 2)]);
    expect(at(gap, 'a').y).toBe(0);
    expect(at(gap, 'b').y).toBe(0);
  });

  it('clamps sizes and positions into the grid', () => {
    expect(clampLayout({ x: 11, y: -2, w: 6, h: 40 })).toEqual({ x: 6, y: 0, w: 6, h: 20 });
    expect(clampLayout({ x: 0, y: 0, w: 1, h: 1 })).toEqual({ x: 0, y: 0, w: 2, h: 2 });
  });

  it('lays out drafts whose positions do not match their order the way the old flow canvas did', () => {
    // Saved by the old canvas: reordered in the array, positions untouched.
    const legacy = normalizeLayout([item('table', 0, 4, 12, 4), item('kpi', 0, 0, 4, 2), item('bar', 4, 0, 8, 4)]);
    expect(legacy.map(entry => entry.id)).toEqual(['table', 'kpi', 'bar']);
    expect(at(legacy, 'table')).toEqual({ x: 0, y: 0, w: 12, h: 4 });
    expect(at(legacy, 'kpi')).toEqual({ x: 0, y: 4, w: 4, h: 2 });
    expect(at(legacy, 'bar')).toEqual({ x: 4, y: 4, w: 8, h: 4 });
    assertNoOverlap(legacy);
    // Overlapping positions are repaired.
    assertNoOverlap(normalizeLayout([item('a', 0, 0, 8, 4), item('b', 4, 0, 8, 4)]));
  });

  it('moves a visual and pushes the visual it lands on down', () => {
    const moved = moveWidgetTo(starter, 'table', 0, 0);
    expect(at(moved, 'table')).toEqual({ x: 0, y: 0, w: 12, h: 4 });
    expect(at(moved, 'kpi').y).toBe(4);
    expect(at(moved, 'bar').y).toBe(4);
    expect(moved.map(entry => entry.id)).toEqual(['table', 'kpi', 'bar']);
    assertNoOverlap(moved);
  });

  it('moves a visual down past another one', () => {
    const moved = moveWidgetTo(starter, 'kpi', 0, 4);
    // The table moves up into the space the KPI left; the bar still holds the right side.
    expect(at(moved, 'table').y).toBe(4);
    expect(at(moved, 'kpi').y).toBe(8);
    expect(moved.map(entry => entry.id)).toEqual(['bar', 'table', 'kpi']);
    const pair = moveWidgetTo([item('a', 0, 0, 12, 2), item('b', 0, 2, 12, 3)], 'a', 0, 2);
    expect(pair.map(entry => [entry.id, entry.layout.y])).toEqual([['b', 0], ['a', 3]]);
    assertNoOverlap(moved);
  });

  it('moves sideways within a row', () => {
    const moved = moveWidgetTo([item('a', 0, 0, 4, 2)], 'a', 8, 0);
    expect(at(moved, 'a')).toEqual({ x: 8, y: 0, w: 4, h: 2 });
    expect(at(moveWidgetTo(moved, 'a', 20, 0), 'a').x).toBe(8);
  });

  it('resizes and keeps visuals inside the grid', () => {
    const wider = resizeWidgetTo(starter, 'kpi', 8, 3);
    expect(at(wider, 'kpi')).toEqual({ x: 0, y: 0, w: 8, h: 3 });
    expect(at(wider, 'bar').y).toBeGreaterThanOrEqual(3);
    assertNoOverlap(wider);
    expect(at(resizeWidgetTo(starter, 'bar', 12, 4), 'bar').w).toBe(8);
  });

  it('finds a free slot, inserts and removes without overlap', () => {
    expect(firstFreeSlot([item('a', 0, 0, 6, 4)], 6, 4)).toEqual({ x: 6, y: 0, w: 6, h: 4 });
    expect(firstFreeSlot(starter, 6, 4)).toEqual({ x: 0, y: 8, w: 6, h: 4 });
    const inserted = insertWidget(starter, item('copy', 4, 4, 8, 4));
    expect(at(inserted, 'copy')).toEqual({ x: 4, y: 4, w: 8, h: 4 });
    expect(at(inserted, 'table').y).toBe(8);
    assertNoOverlap(inserted);
    const removed = removeFromLayout(starter, 'bar');
    expect(removed.map(entry => entry.id)).toEqual(['kpi', 'table']);
    expect(at(removed, 'table').y).toBe(2);
  });

  it('gives the chart the card height minus its header', () => {
    expect(bodyHeightForRows(4)).toBe(4 * 64 + 3 * 12 - 60);
    expect(bodyHeightForRows(2)).toBe(96);
  });
});
