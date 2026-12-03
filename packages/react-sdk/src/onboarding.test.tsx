// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { LocaleProvider } from './i18n/core';
import { GuidedTour, HelpMenu, OnboardingWelcome, loadProgress, saveProgress, type Tour } from './onboarding';

// These checks predate ADR-033, when onboarding was Vietnamese only; they now run with locale="vi".
const Vi = ({ children }: { children: ReactNode }) => <LocaleProvider locale="vi">{children}</LocaleProvider>;
const renderVi = (ui: ReactElement) => render(ui, { wrapper: Vi });

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

const tour: Tour = {
  id: 'build', title: 'Build a report', summary: 'Pick data and publish.',
  steps: [
    { page: 'studio', target: '#field-list', title: 'Choose data', body: 'Pick a dataset.' },
    { title: 'Check the preview', body: 'Real data, up to 500 rows.' },
    { page: 'sources', title: 'Publish', body: 'Viewers get a fixed version.' },
  ],
};

describe('GuidedTour', () => {
  it('walks through the steps, opens the page each step needs and reports a finished tour', () => {
    const onNavigate = vi.fn();
    const onClose = vi.fn();
    renderVi(<><div id="field-list" style={{ width: 100, height: 40 }}>Fields</div><GuidedTour tour={tour} onNavigate={onNavigate} onClose={onClose} /></>);
    expect(screen.getByRole('dialog', { name: 'Choose data' })).toBeTruthy();
    expect(screen.getByText('1 / 3')).toBeTruthy();
    expect(onNavigate).toHaveBeenCalledWith('studio');
    expect(screen.queryByRole('button', { name: 'Quay lại' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp' }));
    expect(screen.getByRole('dialog', { name: 'Check the preview' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: 'Publish' })).toBeTruthy();
    expect(onNavigate).toHaveBeenLastCalledWith('sources');
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
    expect(screen.getByRole('dialog', { name: 'Check the preview' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: 'Xong' }));
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('can be skipped with the link or Escape, which does not count as finished', () => {
    const onClose = vi.fn();
    renderVi(<GuidedTour tour={tour} onClose={onClose} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ qua' }));
    expect(onClose).toHaveBeenLastCalledWith(false);
  });
});

describe('OnboardingWelcome', () => {
  it('suggests a tour, lets the person pick another and start it, or skip', () => {
    const onStart = vi.fn();
    const onSkip = vi.fn();
    const other: Tour = { ...tour, id: 'view', title: 'View reports', summary: 'Open and export.' };
    renderVi(<OnboardingWelcome name="Lan" tours={[tour, other]} suggested="build" onStart={onStart} onSkip={onSkip} />);
    expect(screen.getByRole('dialog', { name: 'Chào Lan, bạn sẽ làm gì nhiều nhất ở đây?' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Build a report/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: /View reports/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu' }));
    expect(onStart).toHaveBeenCalledWith('view');
    fireEvent.click(screen.getByRole('button', { name: 'Để sau' }));
    expect(onSkip).toHaveBeenCalled();
  });
});

describe('progress', () => {
  it('is remembered per user and survives unreadable or blocked storage', () => {
    expect(loadProgress('u1')).toEqual({ welcomed: false, done: [] });
    saveProgress('u1', { welcomed: true, done: ['basics'] });
    expect(loadProgress('u1')).toEqual({ welcomed: true, done: ['basics'] });
    expect(loadProgress('u2')).toEqual({ welcomed: false, done: [] });
    localStorage.setItem('drp.onboarding.v1:u3', '{not json');
    expect(loadProgress('u3')).toEqual({ welcomed: false, done: [] });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(loadProgress('u1')).toEqual({ welcomed: false, done: [] });
    expect(() => saveProgress('u1', { welcomed: true, done: [] })).not.toThrow();
  });
});

describe('HelpMenu', () => {
  it('says in Vietnamese how many tours are left', () => {
    const tours = [tour, { ...tour, id: 'view', title: 'View reports' }];
    renderVi(<HelpMenu tours={tours} done={['build']} onStart={() => {}} onWelcome={() => {}} />);
    expect(screen.getByRole('button', { name: 'Trợ giúp, còn 1 hướng dẫn chưa xem' })).toBeTruthy();
    cleanup();
    renderVi(<HelpMenu tours={tours} done={['build', 'view']} onStart={() => {}} onWelcome={() => {}} />);
    expect(screen.getByRole('button', { name: 'Trợ giúp' })).toBeTruthy();
  });
});

describe('onboarding language (ADR-033)', () => {
  it('is English without a locale and Vietnamese with locale="vi"', () => {
    const onClose = vi.fn();
    const { unmount } = render(<GuidedTour tour={tour} onClose={onClose} />);
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy();
    unmount();
    renderVi(<GuidedTour tour={tour} onClose={onClose} />);
    expect(screen.getByRole('button', { name: 'Tiếp' })).toBeTruthy();
  });

  it('uses English plurals for steps and guides left', () => {
    render(<HelpMenu tours={[tour]} done={[]} onStart={() => {}} onWelcome={() => {}} />);
    expect(screen.getByRole('button', { name: 'Help, 1 guide not taken yet' })).toBeTruthy();
  });
});
