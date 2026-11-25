// Loaded on demand by chart-runtime.ts so hosts that never show a chart do not
// download ECharts. Only the chart types and components DRP uses are registered.
import { init, setPlatformAPI, use } from 'echarts/core';
import { BarChart, FunnelChart, GaugeChart, LineChart, PieChart, ScatterChart, TreemapChart } from 'echarts/charts';
import { DataZoomComponent, GridComponent, LegendComponent, TitleComponent, TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { ChartRuntime } from './chart-runtime';

use([BarChart, LineChart, PieChart, ScatterChart, TreemapChart, FunnelChart, GaugeChart, GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, TitleComponent, SVGRenderer]);

// jsdom (unit tests) has no canvas to measure text. Approximate widths instead of
// letting zrender call the unimplemented canvas API on every label.
if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
  setPlatformAPI({
    measureText(text?: string, font?: string) {
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(font ?? '')?.[1] ?? 12);
      return { width: (text?.length ?? 0) * size * 0.6 };
    },
  });
}

export const runtime: ChartRuntime = {
  init(element, size) {
    return init(element, undefined, { renderer: 'svg', ...size }) as unknown as ReturnType<ChartRuntime['init']>;
  },
};
