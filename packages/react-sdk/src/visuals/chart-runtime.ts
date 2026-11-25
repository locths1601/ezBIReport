import type { EChartsCoreOption } from 'echarts/core';

export interface ChartEventParams { dataIndex?: number; seriesIndex?: number; data?: unknown }

/** The small part of an ECharts instance that DRP uses. */
export interface ChartInstance {
  setOption(option: EChartsCoreOption, opts?: { notMerge?: boolean }): void;
  resize(opts?: { width?: number; height?: number }): void;
  dispose(): void;
  on(event: 'click', handler: (params: ChartEventParams) => void): void;
  dispatchAction(payload: Record<string, unknown>): void;
  getZr(): { on(event: 'click', handler: (event: { target?: unknown; offsetX: number; offsetY: number }) => void): void };
  containPixel(finder: string | Record<string, number>, value: number[]): boolean;
  convertFromPixel(finder: Record<string, number>, value: number[]): number | number[];
}

export interface ChartRuntime {
  init(element: HTMLElement, size: { width?: number; height?: number }): ChartInstance;
}

let pending: Promise<ChartRuntime> | null = null;

export function loadChartRuntime(): Promise<ChartRuntime> {
  pending ??= import('./echarts-setup')
    .then(module => module.runtime)
    .catch(reason => {
      pending = null;
      throw reason;
    });
  return pending;
}
