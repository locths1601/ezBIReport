import type { CSSProperties } from 'react';
import type { DashboardWidget, WidgetLayout } from '@drp/contracts';

/** Dashboard canvas grid. Layout values are grid cells, stored in `widgetLayout` of artifact.v1. */
export const GRID_COLUMNS = 12;
export const ROW_HEIGHT = 64;
export const GRID_GAP = 12;
export const MIN_WIDTH = 2;
export const MIN_HEIGHT = 2;
export const MAX_HEIGHT = 20;
/** Card header and padding around the visual body, in pixels. */
const CARD_CHROME = 60;

type Placed = { id: string; layout: WidgetLayout };

export function clampLayout(layout: WidgetLayout): WidgetLayout {
  const w = Math.max(MIN_WIDTH, Math.min(GRID_COLUMNS, Math.round(layout.w) || MIN_WIDTH));
  const h = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(layout.h) || MIN_HEIGHT));
  const x = Math.max(0, Math.min(GRID_COLUMNS - w, Math.round(layout.x) || 0));
  const y = Math.max(0, Math.round(layout.y) || 0);
  return { x, y, w, h };
}

export function overlaps(a: WidgetLayout, b: WidgetLayout): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Card height in pixels for a layout height in rows. */
export function cardHeightForRows(rows: number): number {
  return rows * ROW_HEIGHT + (rows - 1) * GRID_GAP;
}

/** Height available to the chart inside a card. */
export function bodyHeightForRows(rows: number | undefined): number {
  return Math.max(96, cardHeightForRows(rows ?? 4) - CARD_CHROME);
}

export function gridItemStyle(layout: WidgetLayout): CSSProperties {
  return {
    gridColumn: `${layout.x + 1} / span ${layout.w}`,
    gridRow: `${layout.y + 1} / span ${layout.h}`,
    '--drp-card-height': `${cardHeightForRows(layout.h)}px`,
  } as CSSProperties;
}

function readingOrder(a: Placed, b: Placed): number {
  return a.layout.y - b.layout.y || a.layout.x - b.layout.x;
}

/**
 * Vertical compaction: visuals keep their reading order, move up as far as they can
 * and move down past anything they would overlap. `priority` is placed before any
 * visual it overlaps, so a dropped or resized visual pushes the others down.
 */
function compact<T extends Placed>(items: T[], priority?: string, previousY?: number): T[] {
  const wanted = items.map(item => ({ item, layout: clampLayout(item.layout) }));
  const target = wanted.find(entry => entry.item.id === priority);
  const sortKey = (entry: typeof wanted[number]) => {
    if (entry === target) return entry.layout.y - 0.5;
    if (target && overlaps(entry.layout, target.layout)) {
      // Moving down over a visual swaps with it: it moves up into the space left behind.
      if (previousY !== undefined && previousY < target.layout.y) return target.layout.y - 0.75;
      return Math.max(entry.layout.y, target.layout.y) + 0.5;
    }
    return entry.layout.y;
  };
  const ordered = [...wanted].sort((a, b) => sortKey(a) - sortKey(b) || a.layout.x - b.layout.x || (a === target ? -1 : b === target ? 1 : 0));
  const placed: WidgetLayout[] = [];
  const result = new Map<string, WidgetLayout>();
  for (const entry of ordered) {
    const layout = { ...entry.layout };
    while (layout.y > 0 && !placed.some(other => overlaps({ ...layout, y: layout.y - 1 }, other))) layout.y -= 1;
    while (placed.some(other => overlaps(layout, other))) layout.y += 1;
    placed.push(layout);
    result.set(entry.item.id, layout);
  }
  return items
    .map(item => ({ ...item, layout: result.get(item.id)! }))
    .sort(readingOrder);
}

/** True when the widget array is already in reading order with no overlaps. */
function isConsistent(items: Placed[]): boolean {
  for (let index = 0; index < items.length; index += 1) {
    const current = items[index]!.layout;
    const previous = items[index - 1]?.layout;
    if (previous && (current.y < previous.y || (current.y === previous.y && current.x < previous.x))) return false;
    for (let other = 0; other < index; other += 1) if (overlaps(current, items[other]!.layout)) return false;
  }
  return true;
}

/**
 * Lays visuals out in array order, row by row, the way the original flow canvas showed
 * them. Used for drafts whose stored positions do not match their order.
 */
function flowLayout<T extends Placed>(items: T[]): T[] {
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  return items.map(item => {
    const size = clampLayout({ ...item.layout, x: 0, y: 0 });
    if (x + size.w > GRID_COLUMNS) {
      y += rowHeight;
      x = 0;
      rowHeight = 0;
    }
    const layout = { ...size, x, y };
    x += size.w;
    rowHeight = Math.max(rowHeight, size.h);
    return { ...item, layout };
  });
}

/** Repairs stored layouts: clamps them, resolves overlaps and closes empty rows. */
export function normalizeLayout<T extends Placed>(items: T[]): T[] {
  const clamped = items.map(item => ({ ...item, layout: clampLayout(item.layout) }));
  return compact(isConsistent(clamped) ? clamped : flowLayout(clamped));
}

export function moveWidgetTo<T extends Placed>(items: T[], id: string, x: number, y: number): T[] {
  const previousY = items.find(item => item.id === id)?.layout.y;
  return compact(items.map(item => item.id === id ? { ...item, layout: clampLayout({ ...item.layout, x, y }) } : item), id, previousY);
}

export function resizeWidgetTo<T extends Placed>(items: T[], id: string, w: number, h: number): T[] {
  return compact(items.map(item => {
    if (item.id !== id) return item;
    const width = Math.max(MIN_WIDTH, Math.min(GRID_COLUMNS - item.layout.x, Math.round(w)));
    return { ...item, layout: clampLayout({ ...item.layout, w: width, h }) };
  }), id);
}

/** First free spot, scanning rows from the top, for a new visual of the given size. */
export function firstFreeSlot(items: Placed[], w: number, h: number): WidgetLayout {
  const size = clampLayout({ x: 0, y: 0, w, h });
  const bottom = items.reduce((max, item) => Math.max(max, item.layout.y + item.layout.h), 0);
  for (let y = 0; y <= bottom; y += 1) {
    for (let x = 0; x + size.w <= GRID_COLUMNS; x += 1) {
      const candidate = { ...size, x, y };
      if (!items.some(item => overlaps(candidate, item.layout))) return candidate;
    }
  }
  return { ...size, x: 0, y: bottom };
}

/** Inserts a visual and makes room for it, pushing others down. */
export function insertWidget<T extends Placed>(items: T[], widget: T): T[] {
  return compact([...items, widget], widget.id);
}

export function removeFromLayout<T extends Placed>(items: T[], id: string): T[] {
  return compact(items.filter(item => item.id !== id));
}

export function describeLayout(layout: WidgetLayout): string {
  return `column ${layout.x + 1}, row ${layout.y + 1}, ${layout.w} columns wide, ${layout.h} rows tall`;
}

export function normalizeWidgets(widgets: DashboardWidget[]): DashboardWidget[] {
  return normalizeLayout(widgets);
}
