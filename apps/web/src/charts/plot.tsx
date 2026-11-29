import type { CSSProperties } from "react";

import { cx } from "../ui";

/*
 * What the two plots on a bounded scale share (`SpreadChart`, `Scatter`,
 * DESIGN.md › Class insights): the vertical axis as data (`PlotAxis`), a
 * value's place on it as a percentage of the plot, so a mark positioned in
 * CSS survives every width the page has (as `Bars`' heights do), the
 * horizontal grid with its dashed reference, and the axis's labels. The
 * hidden table and the legend are `ui`'s (`ChartTable`, `ChartLegend`).
 */

/** A vertical axis: its range, the values its grid and labels name, the one drawn dashed, how a value is written. */
export interface PlotAxis {
  domain: readonly [number, number];
  ticks: readonly number[];
  reference?: number | undefined;
  format: (tick: number) => string;
}

/** Where `value` stands on `[low, high]`, as a share of the way from the bottom: 0 to 100. */
export const share = (value: number, [low, high]: readonly [number, number]): number =>
  high === low ? 50 : Math.min(100, Math.max(0, ((value - low) / (high - low)) * 100));

/** The `top` of a value on a vertical axis: high values up. */
export const topOf = (value: number, domain: readonly [number, number]): string => `${100 - share(value, domain)}%`;

/** A CSS colour as the custom property the marks of one series paint with (`--c`): a `--chart-n` slot, or the neutral ink. */
export const seriesColour = (colour: string | undefined): CSSProperties =>
  ({ "--c": colour ?? "var(--fg-muted)" }) as CSSProperties;

/** The plot's horizontal grid: a hairline per tick, the reference (a pass mark) dashed in `fg-faint`. Inside a `relative` plot. */
export function GridLines({ axis }: { axis: PlotAxis }) {
  return (
    <>
      {axis.ticks.map((tick) => (
        <span
          key={tick}
          aria-hidden
          className={cx(
            "pointer-events-none absolute inset-x-0 border-t",
            tick === axis.reference ? "border-dashed border-fg-faint" : "border-line",
          )}
          style={{ top: topOf(tick, axis.domain) }}
        />
      ))}
    </>
  );
}

/** The labels of the vertical axis, in a column of their own beside the plot (`relative`, the plot's height). */
export function AxisLabels({ axis }: { axis: PlotAxis }) {
  return (
    <div aria-hidden className="relative">
      {axis.ticks.map((tick) => (
        <span
          key={tick}
          className={cx(
            "absolute right-1.5 -translate-y-1/2 text-[11px] tabular-nums leading-none",
            tick === axis.reference ? "font-semibold text-fg-muted" : "text-fg-faint",
          )}
          style={{ top: topOf(tick, axis.domain) }}
        >
          {axis.format(tick)}
        </span>
      ))}
    </div>
  );
}
