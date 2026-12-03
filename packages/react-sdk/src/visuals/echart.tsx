import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import { loadChartRuntime, type ChartInstance } from './chart-runtime';
import type { ChartPoint } from './chart-model';
import { useT } from '../i18n/core';
import { echartMessages } from '../i18n/messages/echart';

export interface EChartProps {
  option: EChartsCoreOption;
  ariaLabel: string;
  points: ChartPoint[];
  selectedIndex: number;
  height: number;
  /** The axis that lists categories; clicks anywhere in a category's band select it. */
  categoryAxis?: 'x' | 'y';
  /** When set, clicking a point or pressing Enter on it selects that category. */
  onSelectIndex?: (index: number) => void;
  /** Shown if the chart library cannot be loaded. */
  fallback: ReactNode;
}

/**
 * Renders an ECharts option with the SVG renderer.
 *
 * Charts are one tab stop: arrow keys move between categories (with the tooltip),
 * Enter or Space selects the focused category, Escape clears the focus. A live
 * region announces the focused value for screen readers.
 */
export function EChart({ option, ariaLabel, points, selectedIndex, height, categoryAxis, onSelectIndex, fallback }: EChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<ChartInstance | null>(null);
  const select = useRef(onSelectIndex);
  select.current = onSelectIndex;
  const axis = useRef(categoryAxis);
  axis.current = categoryAxis;
  const pointCount = useRef(points.length);
  pointCount.current = points.length;
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [focusIndex, setFocusIndex] = useState(-1);
  // Key presses can arrive faster than React re-renders, so navigation reads a ref.
  const focusRef = useRef(-1);
  const hintId = useId();
  const interactive = Boolean(onSelectIndex);
  const t = useT(echartMessages);

  useEffect(() => {
    let disposed = false;
    let observer: ResizeObserver | undefined;
    loadChartRuntime().then(runtime => {
      const element = host.current;
      if (disposed || !element) return;
      const measured = element.clientWidth > 0 && element.clientHeight > 0;
      const instance = runtime.init(element, measured ? {} : { width: 480, height });
      instance.on('click', params => {
        // Treemap, funnel, pie and scatter data carry their point index; other charts use the category index.
        const pointIndex = (params.data as { pointIndex?: unknown } | undefined)?.pointIndex;
        const index = typeof pointIndex === 'number' ? pointIndex : params.dataIndex;
        if (typeof index === 'number') select.current?.(index);
      });
      // A click in the empty part of a category band (beside a short bar, or near a line point)
      // selects that category too. Clicks on a bar or point have a target and are handled above.
      instance.getZr().on('click', event => {
        if (event.target || !axis.current || !select.current) return;
        const pixel = [event.offsetX, event.offsetY];
        if (!instance.containPixel({ gridIndex: 0 }, pixel)) return;
        const value = instance.convertFromPixel({ gridIndex: 0 }, pixel);
        const index = Math.round(Array.isArray(value) ? value[axis.current === 'y' ? 1 : 0]! : value);
        if (Number.isInteger(index) && index >= 0 && index < pointCount.current) select.current(index);
      });
      chart.current = instance;
      if (measured && typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => instance.resize());
        observer.observe(element);
      }
      setStatus('ready');
    }).catch(() => { if (!disposed) setStatus('failed'); });
    return () => {
      disposed = true;
      observer?.disconnect();
      chart.current?.dispose();
      chart.current = null;
    };
    // The instance lives for the component's lifetime; height changes are handled by resize.
  }, []);

  useEffect(() => {
    if (status === 'ready') chart.current?.setOption(option, { notMerge: true });
  }, [status, option]);

  useEffect(() => {
    if (status === 'ready' && host.current && host.current.clientWidth > 0) chart.current?.resize();
  }, [status, height]);

  useEffect(() => {
    if (focusIndex >= points.length) {
      focusRef.current = -1;
      setFocusIndex(-1);
    }
  }, [focusIndex, points.length]);

  if (status === 'failed') return <>{fallback}</>;

  function focusPoint(index: number) {
    focusRef.current = index;
    setFocusIndex(index);
    const instance = chart.current;
    if (!instance) return;
    instance.dispatchAction({ type: 'downplay' });
    if (index < 0) {
      instance.dispatchAction({ type: 'hideTip' });
      return;
    }
    instance.dispatchAction({ type: 'highlight', seriesIndex: 0, dataIndex: index });
    instance.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: index });
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const count = points.length;
    if (!count) return;
    const current = focusRef.current;
    let next = current;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown': next = current < 0 ? 0 : (current + 1) % count; break;
      case 'ArrowLeft':
      case 'ArrowUp': next = current <= 0 ? count - 1 : current - 1; break;
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      case 'Escape':
        if (current < 0) return;
        next = -1;
        break;
      case 'Enter':
      case ' ':
        if (!interactive || current < 0) return;
        event.preventDefault();
        onSelectIndex?.(current);
        return;
      default: return;
    }
    event.preventDefault();
    focusPoint(next);
  }

  const focused = focusIndex >= 0 ? points[focusIndex] : undefined;
  const selected = selectedIndex >= 0 ? points[selectedIndex] : undefined;
  return <div
    className={`drp-echart${interactive ? ' drp-echart-interactive' : ''}${status === 'loading' ? ' drp-echart-loading' : ''}`}
    role={interactive ? 'group' : 'img'}
    aria-roledescription={interactive ? 'chart' : undefined}
    aria-label={ariaLabel}
    aria-describedby={hintId}
    tabIndex={points.length ? 0 : undefined}
    onKeyDown={onKeyDown}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) focusPoint(-1); }}
  >
    <div ref={host} className="drp-echart-canvas" style={{ height }} aria-hidden="true" />
    <span id={hintId} className="drp-sr-only">
      {t(interactive ? 'hintInteractive' : 'hint', { count: points.length })}
    </span>
    <span className="drp-sr-only" aria-live="polite">
      {focused ? t('focused', { summary: focused.summary, index: focusIndex + 1, total: points.length }) : ''}
    </span>
    {selected && <span className="drp-sr-only" data-testid="chart-selection">{t('selected', { label: selected.label })}</span>}
  </div>;
}
