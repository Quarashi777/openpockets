// Chart.js as the page has it (src/ui/chartjs.html defines the global Chart) and what charts.ts adds to a chart.
import type { ChartType, DefaultDataPoint } from 'chart.js';

declare global {
  var Chart: typeof import('chart.js').Chart;

  /** A bar cut at the top of the cashflow axis, as the clippedBarMarkers plugin records it; the label fields come after placing. */
  interface ClippedBarMarker {
    amount: number; fullText: string; font: string; x: number; width: number; color: unknown; labelHalf: number; half: number; center: number;
    labelCenter?: number; row?: number; label?: boolean; triangle?: boolean; text?: string; y?: number;
  }
}

declare module 'chart.js' {
  interface Chart<TType extends ChartType = ChartType, TData = DefaultDataPoint<TType>, TLabel = unknown> {
    /** Set by the clippedBarMarkers plugin after each draw. */
    clippedBarMarkers: ClippedBarMarker[];
  }
}
