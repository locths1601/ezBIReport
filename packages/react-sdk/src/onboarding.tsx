import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, Header, Menu as AriaMenu, MenuItem as AriaMenuItem, MenuSection, MenuTrigger, Popover as AriaPopover, Separator } from 'react-aria-components';
import { renderRich, translate, useI18n, type DrpLocale, type MessageKey, type Params } from './i18n/core';
import { onboardingMessages } from './i18n/messages/onboarding';

/**
 * First-run onboarding: a welcome that asks what the person will do, and guided tours that point at the real
 * screen, one step at a time. The host app defines the tours (it knows its pages); progress is remembered per
 * user in this browser only.
 */

export interface TourStep {
  title: string;
  body: string;
  /** CSS selector of what to point at; omitted or not found → the card shows in the middle of the screen. */
  target?: string;
  /** Page the host opens before this step. */
  page?: string;
}

export interface Tour {
  id: string;
  title: string;
  /** One line shown in the welcome and the help menu. */
  summary: string;
  steps: TourStep[];
}

export interface OnboardingProgress { welcomed: boolean; done: string[] }

/** Wording of the onboarding UI. Defaults follow the locale; a host may pass its own. */
export interface OnboardingLabels {
  skipTour: string;
  back: string;
  next: string;
  done: string;
  welcomeEyebrow: string;
  /** Takes the person's name. */
  welcomeTitle: (name: string) => string;
  welcomeBody: ReactNode;
  toursLabel: string;
  /** Takes the number of steps. */
  stepCount: (count: number) => string;
  skipForNow: string;
  startTour: string;
  help: string;
  /** Takes how many tours are not taken yet. */
  helpLeft: (left: number) => string;
  /** Takes finished and total. */
  checklist: (done: number, total: number) => string;
  tourDone: string;
  tourNotTaken: string;
  showWelcome: string;
}

/** The onboarding wording for a locale, from the `onboarding` catalog (ADR-033). */
export function onboardingLabels(locale: DrpLocale): OnboardingLabels {
  const t = (key: MessageKey<typeof onboardingMessages.en>, params?: Params) => translate(onboardingMessages, locale, key, params);
  return {
    skipTour: t('skipTour'),
    back: t('back'),
    next: t('next'),
    done: t('done'),
    welcomeEyebrow: t('welcomeEyebrow'),
    welcomeTitle: name => t('welcomeTitle', { name }),
    welcomeBody: renderRich(t('welcomeBody'), { strong: chunk => <strong>{chunk}</strong> }),
    toursLabel: t('toursLabel'),
    stepCount: count => t('stepCount', { count }),
    skipForNow: t('skipForNow'),
    startTour: t('startTour'),
    help: t('help'),
    helpLeft: left => t('helpLeft', { count: left }),
    checklist: (done, total) => t('checklist', { done, total }),
    tourDone: t('tourDone'),
    tourNotTaken: t('tourNotTaken'),
    showWelcome: t('showWelcome'),
  };
}

/** English labels. Before ADR-033 these defaults were Vietnamese; Vietnamese now comes from `locale="vi"`. */
export const DEFAULT_LABELS: OnboardingLabels = onboardingLabels('en');

function useLabels(labels?: Partial<OnboardingLabels>): OnboardingLabels {
  const { locale } = useI18n();
  return useMemo(() => ({ ...onboardingLabels(locale), ...labels }), [locale, labels]);
}

const STORAGE = 'drp.onboarding.v1:';

/** Reads progress for a user; storage can be unavailable (private window, policy), so failures mean "nothing yet". */
export function loadProgress(userKey: string): OnboardingProgress {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE + userKey);
    const value = raw ? JSON.parse(raw) as Partial<OnboardingProgress> : {};
    return { welcomed: value.welcomed === true, done: Array.isArray(value.done) ? value.done.filter((item): item is string => typeof item === 'string') : [] };
  } catch { return { welcomed: false, done: [] }; }
}

export function saveProgress(userKey: string, progress: OnboardingProgress): void {
  try { globalThis.localStorage?.setItem(STORAGE + userKey, JSON.stringify(progress)); } catch { /* not remembered; onboarding still works */ }
}

/** Waits for a selector to match a visible element (pages load data first). */
function useTarget(selector: string | undefined, stepKey: string): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    setRect(null);
    if (!selector) return;
    let cancelled = false;
    let element: Element | null = null;
    const started = Date.now();
    const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const measure = () => { if (!cancelled && element) { const box = element.getBoundingClientRect(); setRect(box.width || box.height ? box : null); } };
    const find = () => {
      if (cancelled) return;
      element = document.querySelector(selector);
      const box = element?.getBoundingClientRect();
      if (element && box && (box.width || box.height)) {
        element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
        globalThis.setTimeout(measure, reduce ? 0 : 320);
      } else if (Date.now() - started < 4000) globalThis.setTimeout(find, 120);
    };
    find();
    const update = () => measure();
    globalThis.addEventListener('resize', update);
    globalThis.addEventListener('scroll', update, true);
    return () => { cancelled = true; globalThis.removeEventListener('resize', update); globalThis.removeEventListener('scroll', update, true); };
  }, [selector, stepKey]);
  return rect;
}

const PAD = 6;
const CARD_W = 340;

export interface GuidedTourProps {
  tour: Tour;
  /** Opens a page the step needs. */
  onNavigate?: (page: string) => void;
  /** `finished` is true when the last step was reached with Done. */
  onClose: (finished: boolean) => void;
  labels?: Partial<OnboardingLabels>;
}

export function GuidedTour({ tour, onNavigate, onClose, labels }: GuidedTourProps) {
  const text = useLabels(labels);
  const [index, setIndex] = useState(0);
  const step = tour.steps[index]!;
  const titleId = useId();
  const card = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (step.page) onNavigate?.(step.page); }, [index]); // eslint-disable-line react-hooks/exhaustive-deps
  const rect = useTarget(step.target, `${tour.id}:${index}`);
  const last = index === tour.steps.length - 1;
  useEffect(() => { card.current?.focus(); }, [index]);
  const go = useCallback((delta: number) => setIndex(current => Math.min(tour.steps.length - 1, Math.max(0, current + delta))), [tour.steps.length]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(false); }
      else if (event.key === 'ArrowRight') { if (last) onClose(true); else go(1); }
      else if (event.key === 'ArrowLeft') go(-1);
    };
    globalThis.addEventListener('keydown', key);
    return () => globalThis.removeEventListener('keydown', key);
  }, [go, last, onClose]);

  const vw = globalThis.innerWidth || 1280, vh = globalThis.innerHeight || 800;
  const width = Math.min(CARD_W, vw - 24);
  let style: CSSProperties = { width, left: (vw - width) / 2, top: Math.max(24, vh / 2 - 110) };
  if (rect) {
    const below = rect.bottom + PAD + 12, room = vh - below;
    const top = room > 200 ? below : rect.top - PAD - 12 - 190 > 8 ? rect.top - PAD - 12 - 190 : Math.min(vh - 210, Math.max(8, rect.top + 16));
    const left = Math.min(vw - width - 12, Math.max(12, rect.left));
    style = { width, left, top };
  }
  const hole = rect ? { x: rect.left - PAD, y: rect.top - PAD, w: rect.width + PAD * 2, h: rect.height + PAD * 2 } : null;

  return createPortal(<div className="drp drp-tour" role="presentation">
    <svg className="drp-tour-dim" width="100%" height="100%" aria-hidden="true">
      <defs><mask id={`${titleId}-mask`}><rect width="100%" height="100%" fill="white" />{hole && <rect x={hole.x} y={hole.y} width={hole.w} height={hole.h} rx="8" fill="black" />}</mask></defs>
      <rect width="100%" height="100%" fill="rgba(15, 23, 42, .45)" mask={`url(#${titleId}-mask)`} />
    </svg>
    {hole && <div className="drp-tour-ring" style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }} aria-hidden="true" />}
    <div ref={card} className="drp-tour-card" style={style} role="dialog" aria-modal="false" aria-labelledby={titleId} tabIndex={-1}>
      <div className="drp-tour-meta"><span>{tour.title}</span><span>{index + 1} / {tour.steps.length}</span></div>
      <h2 id={titleId}>{step.title}</h2>
      <p>{step.body}</p>
      <div className="drp-tour-progress" aria-hidden="true">{tour.steps.map((_, item) => <span key={item} className={item <= index ? 'on' : ''} />)}</div>
      <div className="drp-tour-actions">
        <button type="button" className="drp-link-button" onClick={() => onClose(false)}>{text.skipTour}</button>
        <span>
          {index > 0 && <button type="button" className="drp-button drp-button-small" onClick={() => go(-1)}>{text.back}</button>}
          <button type="button" className="drp-button drp-button-small drp-button-primary" onClick={() => last ? onClose(true) : go(1)}>{last ? text.done : text.next}</button>
        </span>
      </div>
    </div>
  </div>, document.body);
}

export interface WelcomeProps {
  name: string;
  tours: Tour[];
  /** Tour to suggest first (for example the administrator tour for administrators). */
  suggested?: string;
  onStart: (tourId: string) => void;
  onSkip: () => void;
  labels?: Partial<OnboardingLabels>;
}

/** The first screen a new user sees: what DRP is for them and where to start. */
export function OnboardingWelcome({ name, tours, suggested, onStart, onSkip, labels }: WelcomeProps) {
  const text = useLabels(labels);
  const titleId = useId();
  const [choice, setChoice] = useState(suggested ?? tours[0]?.id ?? '');
  const first = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onSkip(); };
    globalThis.addEventListener('keydown', key);
    return () => globalThis.removeEventListener('keydown', key);
  }, [onSkip]);
  return createPortal(<div className="drp drp-welcome-backdrop">
    <div className="drp-welcome" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <span className="drp-eyebrow">{text.welcomeEyebrow}</span>
      <h2 id={titleId}>{text.welcomeTitle(name)}</h2>
      <p className="drp-muted">{text.welcomeBody}</p>
      <div className="drp-welcome-choices" role="radiogroup" aria-label={text.toursLabel}>
        {tours.map((tour, index) => <button key={tour.id} ref={index === 0 ? first : undefined} type="button" role="radio" aria-checked={choice === tour.id}
          className={`drp-welcome-choice${choice === tour.id ? ' active' : ''}`} onClick={() => setChoice(tour.id)} onDoubleClick={() => onStart(tour.id)}>
          <strong>{tour.title}</strong><span>{tour.summary}</span><small>{text.stepCount(tour.steps.length)}</small>
        </button>)}
      </div>
      <div className="drp-welcome-actions">
        <button type="button" className="drp-link-button" onClick={onSkip}>{text.skipForNow}</button>
        <button type="button" className="drp-button drp-button-primary" disabled={!choice} onClick={() => onStart(choice)}>{text.startTour}</button>
      </div>
    </div>
  </div>, document.body);
}

export interface HelpMenuProps {
  tours: Tour[];
  /** Ids of finished tours: the menu doubles as a getting-started checklist. */
  done: string[];
  onStart: (tourId: string) => void;
  onWelcome: () => void;
  labels?: Partial<OnboardingLabels>;
}

/** "Help" in the top bar: every tour, ticked when finished, and the welcome again. */
export function HelpMenu({ tours, done, onStart, onWelcome, labels }: HelpMenuProps) {
  const text = useLabels(labels);
  const left = tours.filter(tour => !done.includes(tour.id)).length;
  return <MenuTrigger>
    <Button className="drp-help-button" aria-label={left ? text.helpLeft(left) : text.help}>
      <span aria-hidden="true">?</span><span className="drp-help-text">{text.help}</span>{left > 0 && <span className="drp-help-count" aria-hidden="true">{left}</span>}
    </Button>
    <AriaPopover className="drp drp-ui-popup drp-ui-menu drp-help-menu" placement="bottom end" offset={6} containerPadding={8} maxHeight={480}>
      <AriaMenu aria-label={text.help} onAction={key => key === '__welcome__' ? onWelcome() : onStart(String(key))}>
        <MenuSection>
          <Header className="drp-help-label">{text.checklist(tours.length - left, tours.length)}</Header>
          {tours.map(tour => <AriaMenuItem key={tour.id} id={tour.id} textValue={tour.title} className="drp-ui-item drp-help-item">
            <span className={`drp-help-check${done.includes(tour.id) ? ' done' : ''}`} aria-hidden="true">{done.includes(tour.id) ? '✓' : ''}</span>
            <span><strong>{tour.title}</strong><small>{tour.summary}</small></span>
            <span className="drp-visually-hidden">{done.includes(tour.id) ? text.tourDone : text.tourNotTaken}</span>
          </AriaMenuItem>)}
        </MenuSection>
        <Separator className="drp-help-separator" />
        <AriaMenuItem id="__welcome__" textValue={text.showWelcome} className="drp-ui-item">{text.showWelcome}</AriaMenuItem>
      </AriaMenu>
    </AriaPopover>
  </MenuTrigger>;
}
