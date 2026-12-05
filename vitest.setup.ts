// jsdom lacks a few browser APIs that React Aria Components use (ADR-020, ADR-038).
if (typeof window !== 'undefined') {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
  // React Aria escapes meta names and item ids with CSS.escape.
  const w = window as unknown as { CSS?: { escape?: (value: string) => string } };
  w.CSS ??= {};
  w.CSS.escape ??= value => String(value).replace(/[^a-zA-Z0-9_ -￿-]/g, character => `\\${character}`);
  if (!('ResizeObserver' in window)) {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
}
