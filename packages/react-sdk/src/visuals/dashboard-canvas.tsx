import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { DashboardWidget } from '@drp/contracts';
import { GRID_COLUMNS, GRID_GAP, ROW_HEIGHT, describeLayout, gridItemStyle, moveWidgetTo, resizeWidgetTo } from './layout';
import { useT } from '../i18n/core';
import { dashboardCanvasMessages } from '../i18n/messages/dashboardCanvas';

type DragMode = 'move' | 'resize';
type Verb = 'moved' | 'resized';
interface DragState { id: string; mode: DragMode; startX: number; startY: number; base: DashboardWidget[] }

export interface CanvasHandles {
  /** Button that moves the visual: drag it, or use the arrow keys (Shift resizes). */
  moveHandle: ReactNode;
  /** Corner handle that resizes the visual with the mouse. */
  resizeHandle: ReactNode;
  dragging: boolean;
}

export interface DashboardCanvasProps {
  widgets: DashboardWidget[];
  disabled: boolean;
  /** Accessible title of each visual, used by the handles and announcements. */
  titleOf: (widget: DashboardWidget) => string;
  onCommit: (widgets: DashboardWidget[]) => void;
  renderWidget: (widget: DashboardWidget, handles: CanvasHandles) => ReactNode;
}

function sameLayout(a: DashboardWidget[], b: DashboardWidget[]): boolean {
  return a.length === b.length && a.every((widget, index) => {
    const other = b[index];
    return other?.id === widget.id && other.layout.x === widget.layout.x && other.layout.y === widget.layout.y && other.layout.w === widget.layout.w && other.layout.h === widget.layout.h;
  });
}

/**
 * 12-column dashboard canvas. Visuals sit at their stored grid cells; moving or resizing
 * one reflows the others live and commits once, when the pointer is released.
 */
export function DashboardCanvas({ widgets, disabled, titleOf, onCommit, renderWidget }: DashboardCanvasProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);
  const [preview, setPreview] = useState<DashboardWidget[] | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const t = useT(dashboardCanvasMessages);
  const shown = preview ?? widgets;

  function steps() {
    const width = gridRef.current?.getBoundingClientRect().width || 960;
    const column = (width - GRID_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS;
    return { x: column + GRID_GAP, y: ROW_HEIGHT + GRID_GAP };
  }

  function layoutFor(state: DragState, clientX: number, clientY: number): DashboardWidget[] {
    const step = steps();
    const dx = Math.round((clientX - state.startX) / step.x);
    const dy = Math.round((clientY - state.startY) / step.y);
    const origin = state.base.find(widget => widget.id === state.id)!.layout;
    return state.mode === 'move'
      ? moveWidgetTo(state.base, state.id, origin.x + dx, origin.y + dy)
      : resizeWidgetTo(state.base, state.id, origin.w + dx, origin.h + dy);
  }

  function announce(next: DashboardWidget[], id: string, verb: Verb) {
    const widget = next.find(item => item.id === id);
    if (widget) setAnnouncement(t(verb, { title: titleOf(widget), layout: describeLayout(widget.layout) }));
  }

  function commit(next: DashboardWidget[], id: string, verb: Verb) {
    if (!sameLayout(next, widgets)) onCommit(next);
    announce(next, id, verb);
  }

  function startDrag(event: PointerEvent<HTMLElement>, id: string, mode: DragMode) {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { id, mode, startX: event.clientX, startY: event.clientY, base: widgets };
    setDraggingId(id);
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const state = drag.current;
    if (!state) return;
    const next = layoutFor(state, event.clientX, event.clientY);
    setPreview(current => current && sameLayout(current, next) ? current : next);
  }

  function endDrag(event: PointerEvent<HTMLElement>, cancel = false) {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    setDraggingId(null);
    setPreview(null);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (!cancel) commit(layoutFor(state, event.clientX, event.clientY), state.id, state.mode === 'move' ? 'moved' : 'resized');
  }

  function onHandleKeyDown(event: KeyboardEvent<HTMLElement>, widget: DashboardWidget) {
    if (event.key === 'Escape' && drag.current) {
      drag.current = null;
      setDraggingId(null);
      setPreview(null);
      return;
    }
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key] as [number, number] | undefined;
    if (!delta || disabled) return;
    event.preventDefault();
    event.stopPropagation();
    const { x, y, w, h } = widget.layout;
    const next = event.shiftKey
      ? resizeWidgetTo(widgets, widget.id, w + delta[0], h + delta[1])
      : moveWidgetTo(widgets, widget.id, x + delta[0], y + delta[1]);
    commit(next, widget.id, event.shiftKey ? 'resized' : 'moved');
  }

  return <div className="drp-bi-grid-wrap">
    <div ref={gridRef} className={`drp-bi-grid${draggingId ? ' drp-bi-grid-dragging' : ''}`} style={{ '--drp-row-height': `${ROW_HEIGHT}px`, '--drp-grid-gap': `${GRID_GAP}px` } as CSSProperties}>
      {shown.map(widget => {
        const title = titleOf(widget);
        const dragging = draggingId === widget.id;
        const moveHandle = <button
          type="button"
          className="drp-bi-move-handle"
          aria-label={t('moveNamed', { title })}
          aria-describedby="drp-bi-move-help"
          title={t('moveHint')}
          disabled={disabled}
          onPointerDown={event => startDrag(event, widget.id, 'move')}
          onPointerMove={moveDrag}
          onPointerUp={event => endDrag(event)}
          onPointerCancel={event => endDrag(event, true)}
          onKeyDown={event => onHandleKeyDown(event, widget)}
          onClick={event => event.stopPropagation()}
        ><span aria-hidden="true">⠿</span></button>;
        const resizeHandle = <span
          className="drp-bi-resize-handle"
          aria-hidden="true"
          title={t('resizeHint')}
          onPointerDown={event => startDrag(event, widget.id, 'resize')}
          onPointerMove={moveDrag}
          onPointerUp={event => endDrag(event)}
          onPointerCancel={event => endDrag(event, true)}
        />;
        return <div key={widget.id} className={`drp-bi-cell${dragging ? ' drp-bi-cell-dragging' : ''}`} style={gridItemStyle(widget.layout)} data-layout={`${widget.layout.x},${widget.layout.y},${widget.layout.w},${widget.layout.h}`}>
          {renderWidget(widget, { moveHandle, resizeHandle: disabled ? null : resizeHandle, dragging })}
        </div>;
      })}
    </div>
    <p id="drp-bi-move-help" className="drp-sr-only">{t('keyboardHelp')}</p>
    <p className="drp-sr-only" role="status" aria-live="polite">{announcement}</p>
  </div>;
}
