import type { ExportSnapshotPage } from '@drp/contracts';
import { translate, type DrpLocale } from './i18n/core';
import { snapshotMessages } from './i18n/messages/snapshot';

/**
 * ADR-025: a picture of what the viewer sees, for a dashboard PDF. The page is drawn through an SVG
 * `foreignObject` with the page's own same-origin styles (charts are already SVG), then cut into page slices
 * between visuals so no chart is split. Nothing leaves the browser except the JPEG slices sent to the export route.
 */

export interface Block { top: number; bottom: number }

/** Content of an A4 landscape page in the PDF (width / height) after margins, header and footer. */
export const PAGE_ASPECT = 785 / 508;
export const MAX_SLICES = 10;

/**
 * Plans page slices of `total` CSS pixels for pages that hold `max` pixels at full width.
 * - A page up to 1.5 pages tall stays whole and is shrunk onto one page; a last remainder up to 1.25 pages joins
 *   the page before it. Splitting a dashboard costs more readability than shrinking it a little.
 * - Otherwise a cut goes along a block edge that crosses the fewest blocks (the lowest such edge), so columns of
 *   different heights are cut through as few visuals as possible. Only a block taller than a page forces a hard cut.
 */
export function planSlices(total: number, blocks: Block[], max: number): Array<[number, number]> {
  const slices: Array<[number, number]> = [];
  const crossed = (y: number) => blocks.filter(block => block.top < y - 1 && block.bottom > y + 1).length;
  let top = 0;
  while (top < total - 1) {
    if (total - top <= max * (top === 0 ? 1.5 : 1.25)) { slices.push([top, total]); break; }
    const limit = top + max;
    const edges = [...new Set(blocks.flatMap(block => [block.top, block.bottom]))].filter(y => y > top + max * 0.3 && y <= limit);
    const fewest = Math.min(...edges.map(crossed));
    const cut = edges.length ? Math.max(...edges.filter(y => crossed(y) === fewest)) : limit;
    slices.push([top, cut]);
    top = cut;
  }
  return slices;
}

/** Elements left out of the picture: actions, not content. */
const SKIP = '[data-drp-capture="skip"], [role="dialog"], .drp-heading-actions, .drp-parameter-bar-actions, .drp-filter-clear-btn, .drp-back, .drp-visual-actions';

function pageStyles(): string {
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try { for (const rule of Array.from(sheet.cssRules)) parts.push(rule.cssText); }
    catch { /* cross-origin sheet (web fonts): the picture falls back to system fonts */ }
  }
  return parts.join('\n');
}

/** Copies live state the markup does not carry: input values, selected options, canvas pixels. */
function copyState(source: HTMLElement, target: HTMLElement) {
  const from = source.querySelectorAll('input, select, textarea, canvas');
  const to = target.querySelectorAll('input, select, textarea, canvas');
  from.forEach((element, index) => {
    const copy = to[index];
    if (!copy) return;
    if (element instanceof HTMLInputElement) copy.setAttribute('value', element.value);
    else if (element instanceof HTMLTextAreaElement) copy.textContent = element.value;
    else if (element instanceof HTMLSelectElement) Array.from((copy as HTMLSelectElement).options).forEach((option, optionIndex) => option.toggleAttribute('selected', optionIndex === element.selectedIndex));
    else if (element instanceof HTMLCanvasElement) {
      const image = document.createElement('img');
      try { image.src = element.toDataURL(); } catch { /* tainted canvas: leave blank */ }
      image.setAttribute('style', `width:${element.clientWidth}px;height:${element.clientHeight}px`);
      copy.replaceWith(image);
    }
  });
}

async function drawPage(root: HTMLElement, width: number, height: number, scale: number): Promise<HTMLImageElement> {
  const clone = root.cloneNode(true) as HTMLElement;
  copyState(root, clone);
  clone.querySelectorAll(SKIP).forEach(element => element.remove());
  clone.style.margin = '0';
  // Rebuild the ancestors' classes so scoped selectors such as `.drp .drp-bi-grid` still match.
  let wrapper: HTMLElement = clone;
  for (let parent = root.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const shell = document.createElement('div');
    shell.className = parent.className;
    shell.setAttribute('style', 'margin:0;padding:0;border:0;width:auto;height:auto;overflow:visible;box-shadow:none;background:transparent');
    shell.append(wrapper);
    wrapper = shell;
  }
  const body = getComputedStyle(document.body);
  const container = document.createElement('div');
  container.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  container.setAttribute('style', `width:${width}px;height:${height}px;overflow:hidden;background:#fff;font-family:${body.fontFamily};color:${body.color};font-size:${body.fontSize}`);
  const style = document.createElement('style');
  // Charts animate with CSS keyframes; a picture would restart them at their first frame, so show the end state.
  style.textContent = pageStyles() + '\n*,*::before,*::after{animation:none!important;transition:none!important}';
  container.append(style, wrapper);
  const markup = new XMLSerializer().serializeToString(container);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * scale)}" height="${Math.round(height * scale)}" viewBox="0 0 ${width} ${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${markup}</foreignObject></svg>`;
  const image = new Image();
  image.decoding = 'sync';
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  return image;
}

export interface CaptureOptions {
  scale?: number;
  quality?: number;
  blockSelector?: string;
  /** Language of the errors a person may see. Default 'en'. */
  locale?: DrpLocale;
}

/** Draws `root` as JPEG page slices for a dashboard PDF. */
export async function captureForPdf(root: HTMLElement, options: CaptureOptions = {}): Promise<ExportSnapshotPage[]> {
  const scale = options.scale ?? 1.5;
  const quality = options.quality ?? 0.9;
  const locale = options.locale ?? 'en';
  const rect = root.getBoundingClientRect();
  const width = Math.ceil(root.scrollWidth || rect.width);
  const height = Math.ceil(root.scrollHeight || rect.height);
  if (width < 1 || height < 1) throw new Error(translate(snapshotMessages, locale, 'nothingToExport'));
  const candidates = Array.from(root.querySelectorAll<HTMLElement>(options.blockSelector ?? ':scope > *, .drp-bi-grid > *'));
  // Only innermost blocks count: a container such as the grid spans every visual and would forbid every cut.
  const blocks = candidates.filter(element => !candidates.some(other => other !== element && element.contains(other))).map(element => {
    const box = element.getBoundingClientRect();
    return { top: box.top - rect.top, bottom: box.bottom - rect.top };
  });
  const slices = planSlices(height, blocks, width / PAGE_ASPECT);
  if (slices.length > MAX_SLICES) throw new Error(translate(snapshotMessages, locale, 'tooLong', { max: String(MAX_SLICES) }));
  const image = await drawPage(root, width, height, scale);
  return slices.map(([top, bottom]) => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.max(1, Math.round((bottom - top) * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error(translate(snapshotMessages, locale, 'cannotDraw'));
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, Math.round(top * scale), canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', quality);
    return { image: data.slice(data.indexOf(',') + 1), width: canvas.width, height: canvas.height };
  });
}
