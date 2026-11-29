import type { CSSProperties, ReactNode } from "react";

import { cx } from "../ui";

/*
 * What the two plots of a grade scale share (`SpreadChart`, `Scatter`,
 * DESIGN.md › Class insights): a value's place on the axis as a percentage of
 * the plot, so a mark positioned in CSS survives every width the page has
 * (as `Bars`' heights do), the horizontal grid with its reference line, the
 * labels of the vertical axis, and the hidden table a screen reader reads in
 * place of the shapes.
 */

/** Where `value` stands on `[low, high]`, as a share of the way from the bottom: 0 to 100. */
export const share = (value: number, [low, high]: readonly [number, number]): number =>
  high === low ? 50 : Math.min(100, Math.max(0, ((value - low) / (high - low)) * 100));

/** The `top` of a value on a vertical axis: high values up. */
export const topOf = (value: number, domain: readonly [number, number]): string => `${100 - share(value, domain)}%`;

/** A CSS colour as the custom property the marks of one series paint with (`--c`): a `--chart-n` slot, or the neutral ink. */
export const seriesColour = (colour: string | undefined): CSSProperties =>
  ({ "--c": colour ?? "var(--fg-muted)" }) as CSSProperties;

/**
 * The plot's horizontal grid: a hairline per tick, the reference (the pass
 * mark) dashed in `fg-faint`. Inside a `relative` plot.
 */
export function GridLines({
  ticks,
  domain,
  reference,
}: {
  ticks: readonly number[];
  domain: readonly [number, number];
  reference?: number | undefined;
}) {
  return (
    <>
      {ticks.map((tick) => (
        <span
          key={tick}
          aria-hidden
          className={cx(
            "pointer-events-none absolute inset-x-0 border-t",
            tick === reference ? "border-dashed border-fg-faint" : "border-line",
          )}
          style={{ top: topOf(tick, domain) }}
        />
      ))}
    </>
  );
}

/** The labels of the vertical axis, in a column of their own beside the plot (`relative`, the plot's height). */
export function AxisLabels({
  ticks,
  domain,
  reference,
  format,
}: {
  ticks: readonly number[];
  domain: readonly [number, number];
  reference?: number | undefined;
  format: (tick: number) => string;
}) {
  return (
    <div aria-hidden className="relative">
      {ticks.map((tick) => (
        <span
          key={tick}
          className={cx(
            "absolute right-1.5 -translate-y-1/2 text-[11px] tabular-nums leading-none",
            tick === reference ? "font-semibold text-fg-muted" : "text-fg-faint",
          )}
          style={{ top: topOf(tick, domain) }}
        >
          {format(tick)}
        </span>
      ))}
    </div>
  );
}

/**
 * The figures of a chart as a real table, visually hidden: a screen reader
 * gets the data, not a shape (the motif of `Bars`). `sr-only` and nothing
 * else on the table, whose width would otherwise widen the page.
 */
export function HiddenTable({
  caption,
  headers,
  rows,
}: {
  caption: string;
  headers: readonly string[];
  rows: readonly (readonly [key: string, label: string, values: readonly ReactNode[]])[];
}) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          {headers.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([key, label, values]) => (
          <tr key={key}>
            <th scope="row">{label}</th>
            {values.map((v, i) => (
              <td key={i}>{v}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A legend's entry: its swatch (any shape, on the chart's own tokens) and its word. */
export function LegendItem({ swatch, children }: { swatch: ReactNode; children: ReactNode }) {
  return (
    <li className="inline-flex items-center gap-1.5">
      <span aria-hidden className="inline-flex size-3 items-center justify-center">
        {swatch}
      </span>
      {children}
    </li>
  );
}

/** A chart's legend under it: 12 px muted, the entries wrapping. Decoration: the hidden table carries the figures. */
export function Legend({ children }: { children: ReactNode }) {
  return <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">{children}</ul>;
}
