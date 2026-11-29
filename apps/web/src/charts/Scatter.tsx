import type { ReactNode } from "react";

import { cx, Tip } from "../ui";
import { AxisLabels, GridLines, HiddenTable, share, topOf } from "./plot";

/**
 * A scatter of pairs (DESIGN.md › Class insights): a count on the
 * horizontal axis, a value of a bounded scale on the vertical one. Pairs at
 * the same place are ONE dot, its area growing with them, their count printed
 * in it — never moved apart at random, so the picture says the same at
 * every render. The caller bins them (`dots`), names each in a sentence
 * (bubble on hover and on focus, accessible name) and may mark one
 * (`highlighted`: ringed in the ink, drawn on top).
 *
 * `split` draws a dashed vertical line between two groups of the pairs and
 * `levels` a horizontal segment each (a group's mean over its part of the
 * axis). The horizontal grid and its dashed reference are the
 * `SpreadChart`'s. Positioned in percent: it holds at every width. The
 * figures are a hidden table (`caption`, `headers`, `rows`).
 */
export interface ScatterDot {
  key: string;
  x: number;
  y: number;
  /** The pairs it stands for: its size, and the figure in it from 2 on. */
  count: number;
  sentence: string;
  highlighted?: boolean;
}

export interface ScatterLevel {
  key: string;
  from: number;
  to: number;
  y: number;
  /** Written above the segment, at the end that meets the split, where the dots (on whole counts) leave room. */
  label: string;
  labelAt: "start" | "end";
}

/** A dot's diameter, px: its AREA grows with its pairs, 9 px for one, at most 22. */
const diameter = (count: number) => Math.min(22, Math.round(9 * Math.sqrt(count)));

/** The ticks of a count axis from 0: every integer up to 10, then a step of 2, 5, 10, … that keeps about eight. */
export function countTicks(max: number): number[] {
  const top = Math.max(1, Math.ceil(max));
  const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const step = steps.find((s) => top / s <= 8) ?? Math.ceil(top / 8);
  const ticks: number[] = [];
  for (let t = 0; t <= top; t += step) ticks.push(t);
  if (ticks.at(-1)! < top) ticks.push(ticks.at(-1)! + step);
  return ticks;
}

export function Scatter({
  dots,
  xTicks,
  domain,
  ticks,
  reference,
  formatTick,
  xLabel,
  yLabel,
  split,
  levels = [],
  caption,
  headers,
  rows,
  className = "h-72",
}: {
  dots: readonly ScatterDot[];
  /** The horizontal axis, from its first tick to its last (`countTicks`). */
  xTicks: readonly number[];
  domain: readonly [number, number];
  ticks: readonly number[];
  reference?: number;
  formatTick: (tick: number) => string;
  xLabel: string;
  yLabel: string;
  split?: number | null | undefined;
  levels?: readonly ScatterLevel[];
  caption: string;
  headers: readonly string[];
  rows: readonly (readonly [key: string, label: string, values: readonly ReactNode[]])[];
  className?: string;
}) {
  const xDomain = [xTicks[0] ?? 0, xTicks.at(-1) ?? 1] as const;
  // A margin on both sides, so a dot at the first or last tick is whole.
  const leftOf = (x: number) => `${4 + share(x, xDomain) * 0.92}%`;
  const ordered = [...dots].sort((a, b) => Number(Boolean(a.highlighted)) - Number(Boolean(b.highlighted)));
  return (
    <div className="relative">
      <p aria-hidden className="mb-1 pl-8 text-[11px] font-medium text-fg-muted">
        {yLabel}
      </p>
      <div className={cx("grid grid-cols-[2rem_minmax(0,1fr)] pt-2", className)}>
        <AxisLabels ticks={ticks} domain={domain} reference={reference} format={formatTick} />
        <div className="relative border-b border-l border-line">
          <GridLines ticks={ticks} domain={domain} reference={reference} />
          {split == null ? null : (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 border-l border-dashed border-fg-muted"
              style={{ left: leftOf(split) }}
            />
          )}
          {levels.map((level) => (
            <span
              key={level.key}
              aria-hidden
              className="pointer-events-none absolute h-0.5 -translate-y-1/2 bg-fg"
              style={{ top: topOf(level.y, domain), left: leftOf(level.from), width: `calc(${leftOf(level.to)} - ${leftOf(level.from)})` }}
            >
              <span className={cx("absolute -top-4.5 rounded-sm bg-surface px-0.5 text-[11px] font-semibold tabular-nums text-fg", level.labelAt === "start" ? "left-1" : "right-1")}>{level.label}</span>
            </span>
          ))}
          {ordered.map((dot) => {
            const size = diameter(dot.count);
            return (
              <span
                key={dot.key}
                className={cx("absolute -translate-x-1/2 -translate-y-1/2", dot.highlighted && "z-10")}
                style={{ left: leftOf(dot.x), top: topOf(dot.y, domain) }}
              >
                <Tip label={dot.sentence} className="flex">
                  <span
                    role="img"
                    tabIndex={0}
                    aria-label={dot.sentence}
                    className={cx(
                      "grid place-items-center rounded-full border border-surface bg-info text-[10px] font-semibold tabular-nums text-on-fill",
                      dot.highlighted && "ring-2 ring-fg ring-offset-2 ring-offset-surface",
                    )}
                    style={{ width: size, height: size }}
                  >
                    {dot.count > 1 ? <span aria-hidden>{dot.count}</span> : null}
                  </span>
                </Tip>
              </span>
            );
          })}
        </div>
      </div>
      <div aria-hidden className="grid grid-cols-[2rem_minmax(0,1fr)] pt-1">
        <span />
        <div className="relative h-4">
          {xTicks.map((tick) => (
            <span key={tick} className="absolute -translate-x-1/2 text-[11px] tabular-nums text-fg-faint" style={{ left: leftOf(tick) }}>
              {tick}
            </span>
          ))}
        </div>
      </div>
      <p aria-hidden className="mt-1 pl-8 text-center text-[11px] font-medium text-fg-muted">
        {xLabel}
      </p>
      <HiddenTable caption={caption} headers={headers} rows={rows} />
    </div>
  );
}
