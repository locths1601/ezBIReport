import { describe, expect, it } from 'vitest';
import { captureForPdf, planSlices } from './snapshot';

describe('planSlices', () => {
  it('keeps a short page whole', () => {
    expect(planSlices(500, [{ top: 0, bottom: 480 }], 800)).toEqual([[0, 500]]);
  });

  it('cuts between visuals, never through one', () => {
    // Heading 0–100, row 1 visuals 110–500, row 2 visuals 510–900, row 3 910–1300.
    const blocks = [{ top: 0, bottom: 100 }, { top: 110, bottom: 500 }, { top: 110, bottom: 480 }, { top: 510, bottom: 900 }, { top: 910, bottom: 1300 }];
    const slices = planSlices(1310, blocks, 800);
    expect(slices).toEqual([[0, 510], [510, 1310]]);
    for (const [, cut] of slices.slice(0, -1)) expect(blocks.some(block => block.top < cut - 1 && block.bottom > cut + 1)).toBe(false);
  });

  it('keeps a page up to one and a half pages tall on one page', () => {
    expect(planSlices(1150, [{ top: 0, bottom: 600 }, { top: 610, bottom: 1150 }], 800)).toEqual([[0, 1150]]);
  });

  it('with columns of different heights, cuts through as few visuals as possible', () => {
    // Left column 0–500 then 520–900 then 910–1600; right column 0–300 then 310–1000.
    const blocks = [{ top: 0, bottom: 500 }, { top: 520, bottom: 900 }, { top: 910, bottom: 1600 }, { top: 0, bottom: 300 }, { top: 310, bottom: 1000 }];
    const [first] = planSlices(2000, blocks, 600);
    expect(first).toEqual([0, 520]);
  });

  it('cuts a visual taller than a page at the page height', () => {
    expect(planSlices(2000, [{ top: 0, bottom: 2000 }], 800)).toEqual([[0, 800], [800, 1600], [1600, 2000]]);
  });
});

describe('captureForPdf errors (ADR-033)', () => {
  const empty = { getBoundingClientRect: () => ({ width: 0, height: 0 }), scrollWidth: 0, scrollHeight: 0 } as unknown as HTMLElement;
  it('explains an empty page in English by default and in Vietnamese when asked', async () => {
    await expect(captureForPdf(empty)).rejects.toThrow('Nothing to export on this page.');
    await expect(captureForPdf(empty, { locale: 'vi' })).rejects.toThrow('Trang này không có gì để xuất.');
  });
});
