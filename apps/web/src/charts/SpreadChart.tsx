import type { ReactNode } from "react";

import { ChartLegend, ChartTable, cx, Tip } from "../ui";
import { AxisLabels, GridLines, seriesColour, share, topOf, type PlotAxis } from "./plot";

/**
 * The spread of a series of columns on one scale, in order (DESIGN.md ›
 * Class insights): per column a box from the first to the third quartile
 * with its median, a whisker from the lowest to the highest value, and the
 * mean as a dot, the dots joined by a line. A second series (`overlay`, one
 * person's values) draws over it as a line with points; where it has a mark
 * instead of a value (an absence, an excuse), the mark is written at the foot
 * of the column and the line breaks there: a mark is never drawn as a value.
 *
 * Plain elements positioned in percent, and one SVG for the lines, stretched
 * with a stroke that does not scale: the chart holds at every width. Under
 * 5 rem per column it scrolls inside its box; the page never does. A
 * column's colour is its series' (`colour`, a `--chart-n` slot), the neutral
 * ink without one; a `muted` column is drawn at a third of its strength, and
 * its sentence says why. The chart draws its own legend from the words it is
 * given, with its own shapes.
 *
 * Each column is a button (`onSelect`), named and bubbled by its `sentence`
 * on hover and on focus. The shapes are decoration: the figures are a hidden
 * table (`caption`, `headers`, each column's `figures`).
 */
export interface SpreadColumn {
  key: string;
  /** Under the axis: the column's short name… */
  tick: string;
  /** …and a second line under it (a date). */
  sub: string;
  /** The row header of the hidden table. */
  label: string;
  /** Every figure in words: the bubble, and the column's accessible name. */
  sentence: string;
  colour?: string | undefined;
  muted?: boolean;
  spread: { min: number; p25: number; median: number; p75: number; max: number } | null;
  mean: number | null;
  /** The cells of the hidden table, after its row header. */
  figures: readonly ReactNode[];
}

/** One value of the overlay per column: a value or a mark in its place, each with its words for the hidden table, or nothing. */
export type OverlayPoint = { value: number; label: string } | { mark: string; label: string } | null;

export interface SpreadOverlay {
  /** Its name: the legend's, and the hidden table's column. */
  label: string;
  /** By column key. */
  points: Readonly<Record<string, OverlayPoint>>;
}

/** The words of the legend: one entry per series, then what each shape is. */
export interface SpreadLegend {
  series: readonly { label: string; colour: string | undefined }[];
  box: string;
  whisker: string;
  mean: string;
  reference: string;
  /** Present when a column is muted. */
  muted?: string | undefined;
}

/** The SVG's own box: 100 × 100, stretched to the plot. */
const VIEW = 100;
/** The narrowest a column gets before the chart scrolls inside its box. */
const MIN_COLUMN_REM = 5;

/** The shapes, once: the chart's marks and the legend's swatches. */
const BOX = "rounded-[3px] border-2 border-(--c) bg-[color-mix(in_srgb,var(--c)_16%,var(--surface))]";
const WHISKER = "w-0.5 bg-(--c)";
const MEAN_DOT = "rounded-full border-2 border-surface bg-fg-muted";
const OWN_POINT = "rounded-full border-[3px] border-fg bg-surface";

/** The runs of consecutive values of a series, each a polyline: a missing value breaks the line. */
function runs(values: readonly (number | null)[], n: number, domain: readonly [number, number]): string[] {
  const out: string[] = [];
  let run: string[] = [];
  values.forEach((value, i) => {
    if (value === null) {
      if (run.length > 1) out.push(run.join(" "));
      run = [];
      return;
    }
    run.push(`${((i + 0.5) / n) * VIEW},${VIEW - share(value, domain)}`);
  });
  if (run.length > 1) out.push(run.join(" "));
  return out;
}

export function SpreadChart({
  columns,
  overlay,
  axis,
  legend,
  caption,
  headers,
  onSelect,
}: {
  columns: readonly SpreadColumn[];
  overlay?: SpreadOverlay | null | undefined;
  axis: PlotAxis;
  legend: SpreadLegend;
  caption: string;
  /** The hidden table's column headers: the row header's, then each figure's. */
  headers: readonly string[];
  onSelect: (key: string) => void;
}) {
  const n = Math.max(1, columns.length);
  const centre = (i: number) => `${((i + 0.5) / n) * 100}%`;
  const valueOf = (p: OverlayPoint | undefined) => (p && "value" in p ? p.value : null);
  const means = runs(columns.map((c) => c.mean), n, axis.domain);
  const own = overlay ? runs(columns.map((c) => valueOf(overlay.points[c.key])), n, axis.domain) : [];
  return (
    <div className="space-y-4">
      <div className="relative overflow-x-auto">
        <div style={{ minWidth: `${n * MIN_COLUMN_REM + 2}rem` }}>
          <div className="grid h-56 grid-cols-[2rem_minmax(0,1fr)] pt-2">
            <AxisLabels axis={axis} />
            <div className="relative border-b border-line">
              <GridLines axis={axis} />
              <svg
                aria-hidden
                className="pointer-events-none absolute inset-0 size-full overflow-visible"
                viewBox={`0 0 ${VIEW} ${VIEW}`}
                preserveAspectRatio="none"
              >
                {means.map((points) => (
                  <polyline key={points} points={points} fill="none" strokeWidth={1.5} vectorEffect="non-scaling-stroke" className="stroke-fg-muted" />
                ))}
                {own.map((points) => (
                  <polyline key={points} points={points} fill="none" strokeWidth={2} vectorEffect="non-scaling-stroke" className="stroke-fg" />
                ))}
              </svg>
              {columns.map((column, i) => (
                <ColumnMarks key={column.key} column={column} left={centre(i)} domain={axis.domain} point={overlay?.points[column.key] ?? null} />
              ))}
              {columns.map((column, i) => (
                <div key={column.key} className="absolute inset-y-0" style={{ left: `${(i / n) * 100}%`, width: `${100 / n}%` }}>
                  <Tip label={column.sentence} className="flex size-full">
                    <button
                      type="button"
                      aria-label={column.sentence}
                      onClick={() => onSelect(column.key)}
                      className="size-full rounded-field transition-colors hover:bg-fg/5"
                    />
                  </Tip>
                </div>
              ))}
            </div>
          </div>
          <div aria-hidden className="grid grid-cols-[2rem_minmax(0,1fr)] pt-1.5">
            <span />
            <div className="flex">
              {columns.map((column) => (
                <span key={column.key} className={cx("min-w-0 flex-1 px-1 text-center leading-tight", column.muted && "opacity-60")}>
                  <span className="block truncate text-[11px] font-medium text-fg">{column.tick}</span>
                  <span className="block truncate text-[10px] tabular-nums text-fg-faint">{column.sub}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
        <ChartTable
          caption={caption}
          headers={overlay ? [...headers, overlay.label] : headers}
          rows={columns.map((column) => {
            const p = overlay?.points[column.key];
            const extra = overlay ? [p ? p.label : "—"] : [];
            return [column.key, column.label, [...column.figures, ...extra]] as const;
          })}
        />
      </div>
      <ChartLegend
        items={[
          ...legend.series.map((s) => ({ label: s.label, swatch: <span className={cx("size-3", BOX)} style={seriesColour(s.colour)} /> })),
          { label: legend.box, swatch: <span className={cx("size-3", BOX)} style={seriesColour(undefined)} /> },
          { label: legend.whisker, swatch: <span className={cx("h-3", WHISKER)} style={seriesColour(undefined)} /> },
          { label: legend.mean, swatch: <span className={cx("size-2.5", MEAN_DOT)} /> },
          { label: legend.reference, swatch: <span className="w-3 border-t border-dashed border-fg-faint" /> },
          ...(legend.muted ? [{ label: legend.muted, swatch: <span className={cx("size-3 opacity-35", BOX)} style={seriesColour(undefined)} /> }] : []),
          ...(overlay ? [{ label: overlay.label, swatch: <span className={cx("size-3", OWN_POINT)} /> }] : []),
        ]}
      />
    </div>
  );
}

/** One column's shapes: whisker, box and median, the mean's dot, and the overlay's point or mark. */
function ColumnMarks({
  column,
  left,
  domain,
  point,
}: {
  column: SpreadColumn;
  left: string;
  domain: readonly [number, number];
  point: OverlayPoint;
}) {
  const { spread, mean } = column;
  const at = (value: number) => topOf(value, domain);
  return (
    <div aria-hidden className={cx("pointer-events-none absolute inset-y-0", column.muted && "opacity-35")} style={{ left, ...seriesColour(column.colour) }}>
      {spread ? (
        <>
          <span className={cx("absolute -left-px", WHISKER)} style={{ top: at(spread.max), height: `calc(${at(spread.min)} - ${at(spread.max)})` }} />
          <span className="absolute -left-1.5 h-0.5 w-3 -translate-y-1/2 bg-(--c)" style={{ top: at(spread.max) }} />
          <span className="absolute -left-1.5 h-0.5 w-3 -translate-y-1/2 bg-(--c)" style={{ top: at(spread.min) }} />
          <span
            className={cx("absolute -left-3 w-6", BOX)}
            style={{ top: at(spread.p75), height: `max(4px, calc(${at(spread.p25)} - ${at(spread.p75)}))` }}
          />
          <span className="absolute -left-3 h-[3px] w-6 -translate-y-1/2 bg-(--c)" style={{ top: at(spread.median) }} />
        </>
      ) : null}
      {mean === null ? null : <span className={cx("absolute size-2.5 -translate-x-1/2 -translate-y-1/2", MEAN_DOT)} style={{ top: at(mean) }} />}
      {point && "value" in point ? (
        <span className={cx("absolute size-3 -translate-x-1/2 -translate-y-1/2", OWN_POINT)} style={{ top: at(point.value) }} />
      ) : point ? (
        <span className="absolute bottom-1 -translate-x-1/2 rounded-md border border-fg bg-surface px-1 font-mono text-[10px] font-semibold leading-4 text-fg">
          {point.mark}
        </span>
      ) : null}
    </div>
  );
}
