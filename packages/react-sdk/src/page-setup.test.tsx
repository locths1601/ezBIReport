// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReportPageV2 } from '@drp/contracts';
import { PageSetupDialog, PageSetupFields, normalizePage, pageDimensionsMm, withPaperSize, type MeasureUnit } from './report-designer';
import { pickOption, selectedValue } from './ui/test-utils';

// ADR-036: paper size, custom size, orientation and margins.

const a4: ReportPageV2 = { size: 'A4', orientation: 'portrait', marginsMm: { topMm: 15, rightMm: 15, bottomMm: 15, leftMm: 15 }, header: '', footer: '', showPageNumber: true };

beforeEach(() => { try { window.localStorage.clear(); } catch { /* not available */ } });
afterEach(cleanup);

function Harness({ initial = a4, onPage }: { initial?: ReportPageV2; onPage: (page: ReportPageV2) => void }) {
  const [page, setPage] = useState(initial);
  const [unit, setUnit] = useState<MeasureUnit>('mm');
  return <PageSetupFields page={page} unit={unit} onUnit={setUnit} disabled={false} onChange={next => { setPage(next); onPage(next); }} />;
}
const box = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement;

describe('page geometry', () => {
  it('gives each preset its size, swaps it for landscape and keeps custom dimensions only on custom pages', () => {
    expect(pageDimensionsMm(a4)).toEqual({ widthMm: 210, heightMm: 297 });
    expect(pageDimensionsMm({ ...a4, size: 'Letter', orientation: 'landscape' })).toEqual({ widthMm: 279.4, heightMm: 215.9 });
    expect(pageDimensionsMm({ ...a4, size: 'custom', widthMm: 200, heightMm: 300, orientation: 'landscape' })).toEqual({ widthMm: 300, heightMm: 200 });
    const custom = withPaperSize({ ...a4, size: 'Letter' }, 'custom');
    expect(custom).toMatchObject({ size: 'custom', widthMm: 216, heightMm: 279 });
    const back = withPaperSize(custom, 'A3');
    expect(back.size).toBe('A3');
    expect('widthMm' in back || 'heightMm' in back).toBe(false);
    expect('widthMm' in normalizePage({ ...a4, widthMm: 100, heightMm: 100 })).toBe(false);
  });
});

describe('PageSetupFields', () => {
  it('shows preset dimensions read-only and makes them editable for a custom size', async () => {
    const onPage = vi.fn();
    render(<Harness onPage={onPage} />);
    expect(selectedValue('Paper size')).toBe('A4');
    expect(box('Paper width (mm)').readOnly).toBe(true);
    expect(box('Paper width (mm)').value).toBe('210');

    await pickOption('Paper size', 'Custom size');
    expect(onPage).toHaveBeenLastCalledWith(expect.objectContaining({ size: 'custom', widthMm: 210, heightMm: 297 }));
    expect(box('Paper width (mm)').readOnly).toBe(false);

    fireEvent.change(box('Paper height (mm)'), { target: { value: '320' } });
    expect(onPage).toHaveBeenLastCalledWith(expect.objectContaining({ widthMm: 210, heightMm: 320 }));

    // On a landscape page the printed width is the stored height.
    fireEvent.click(screen.getByRole('button', { name: 'Landscape' }));
    expect(box('Paper width (mm)').value).toBe('320');
    fireEvent.change(box('Paper width (mm)'), { target: { value: '400' } });
    expect(onPage).toHaveBeenLastCalledWith(expect.objectContaining({ orientation: 'landscape', widthMm: 210, heightMm: 400 }));
  });

  it('refuses out-of-range values with a message and does not commit them', async () => {
    const onPage = vi.fn();
    render(<Harness initial={{ ...a4, size: 'custom', widthMm: 200, heightMm: 300 }} onPage={onPage} />);
    fireEvent.change(box('Paper width (mm)'), { target: { value: '99' } });
    expect(box('Paper width (mm)').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Enter a value from 100 mm to 600 mm.')).toBeTruthy();
    fireEvent.change(box('Top margin (mm)'), { target: { value: '41' } });
    expect(onPage).not.toHaveBeenCalled();
    fireEvent.blur(box('Top margin (mm)'));
    expect(box('Top margin (mm)').value).toBe('15');
  });

  it('shows and accepts inches while storing whole millimetres', () => {
    const onPage = vi.fn();
    render(<Harness onPage={onPage} />);
    fireEvent.click(screen.getByRole('button', { name: 'Inches' }));
    expect(box('Top margin (in)').value).toBe('0.59');
    expect(box('Paper width (in)').value).toBe('8.27');
    fireEvent.change(box('Top margin (in)'), { target: { value: '1' } });
    expect(onPage).toHaveBeenLastCalledWith(expect.objectContaining({ marginsMm: { topMm: 25, rightMm: 15, bottomMm: 15, leftMm: 15 } }));
    expect(box('Top margin (in)').value).toBe('1');
  });
});

describe('PageSetupDialog', () => {
  it('applies the edited copy on OK, drops it on Cancel or Escape, and returns focus', async () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    const { unmount } = render(<PageSetupDialog page={a4} onApply={onApply} onClose={onClose} returnFocus={{ current: trigger }} />);
    expect(screen.getByRole('dialog', { name: 'Page setup' })).toBeTruthy();
    await pickOption('Paper size', /^Letter/);
    fireEvent.click(screen.getByRole('button', { name: 'Landscape' }));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ size: 'Letter', orientation: 'landscape' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(document.activeElement).toBe(trigger);

    onApply.mockClear();
    render(<PageSetupDialog page={a4} onApply={onApply} onClose={onClose} returnFocus={{ current: trigger }} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Landscape' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onApply).not.toHaveBeenCalled();
    trigger.remove();
  });

  it('keeps the dialog open on OK while a value is invalid', () => {
    const onApply = vi.fn();
    render(<PageSetupDialog page={a4} onApply={onApply} onClose={vi.fn()} returnFocus={{ current: null }} />);
    fireEvent.change(box('Left margin (mm)'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onApply).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box('Left margin (mm)'));
  });
});
