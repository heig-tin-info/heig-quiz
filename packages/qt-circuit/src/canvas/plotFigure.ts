/**
 * A simulation's curves as a figure (ADR-156 §5): what the authoring
 * assistant looks at beside the numbers of `measure.ts`. A transient draws
 * v(out) solid and v(in) dashed against time; an AC sweep the magnitude of
 * v(out) in dB against a log frequency, with its −3 dB level and cutoffs
 * dashed. A closed `Drawing` of `@quiz/docexport`, as the schematic's, on
 * the student chart's scales (`plotScale.ts`).
 */
import type { AuthoringFigure } from "@quiz/core/server";
import type { DrawingItem } from "@quiz/docexport";

import { eng } from "../library.js";
import type { AcMeasures } from "../measure.js";
import type { SeriesSet } from "../schema.js";
import { MAG_SPAN_DB, domainOf, logTicks, niceTicks, polyline } from "./plotScale.js";

const W = 640;
const H = 334;
const AREA = { x0: 72, x1: 620, y0: 44, y1: 306 } as const;

/** From the first to the last value, as the student's chart spans time and frequency. */
function span(values: readonly number[]): { lo: number; hi: number } {
  const lo = values[0] ?? 0;
  const hi = values[values.length - 1] ?? lo;
  return hi > lo ? { lo, hi } : { lo, hi: lo + 1 };
}

/** `v` from `[lo, hi]` to `[p0, p1]`, clamped to it. */
const scale = (lo: number, hi: number, p0: number, p1: number) => (v: number) =>
  p0 + ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (p1 - p0);

const text = (x: number, y: number, value: string, more: Partial<Extract<DrawingItem, { kind: "text" }>> = {}): DrawingItem => ({
  kind: "text",
  x,
  y,
  text: value,
  size: 11,
  ...more,
});

/** The frame, the grid lines and the tick labels of both axes. */
function axes(xTicks: readonly [number, string][], yTicks: readonly [number, string][]): DrawingItem[] {
  return [
    ...xTicks.flatMap(([px, label]): DrawingItem[] => [
      { kind: "line", x1: px, y1: AREA.y0, x2: px, y2: AREA.y1, stroke: "faint", width: 0.8 },
      text(px, AREA.y1 + 18, label, { anchor: "middle" }),
    ]),
    ...yTicks.flatMap(([py, label]): DrawingItem[] => [
      { kind: "line", x1: AREA.x0, y1: py, x2: AREA.x1, y2: py, stroke: "faint", width: 0.8 },
      text(AREA.x0 - 6, py, label, { anchor: "end", baseline: "middle" }),
    ]),
    { kind: "rect", x: AREA.x0, y: AREA.y0, w: AREA.x1 - AREA.x0, h: AREA.y1 - AREA.y0, stroke: "grey", width: 1 },
  ];
}

const ticked = (values: readonly number[], at: (v: number) => number, unit: string): [number, string][] =>
  values.map((v) => [at(v), eng(v, unit)]);

/** `vin` is `null` when the stimulus drives nothing (ADR-155 §3): there is no input to draw. */
function tranItems(t: readonly number[], vout: readonly number[], vin: readonly number[] | null): DrawingItem[] {
  const xr = span(t);
  const yr = domainOf(vin === null ? [vout] : [vout, vin]);
  const x = scale(xr.lo, xr.hi, AREA.x0, AREA.x1);
  const y = scale(yr.min, yr.max, AREA.y1, AREA.y0);
  return [
    ...axes(ticked(niceTicks(xr.lo, xr.hi, 6), x, "s"), ticked(niceTicks(yr.min, yr.max, 6), y, "V")),
    ...(vin === null ? [] : [{ kind: "path", d: polyline(t, vin, x, y), stroke: "grey", width: 1.4, dash: [6, 4] } satisfies DrawingItem]),
    { kind: "path", d: polyline(t, vout, x, y), width: 1.8 },
    text(AREA.x1, 26, vin === null ? "v(out), no input driven" : "v(out) solid, v(in) dashed", { anchor: "end" }),
  ];
}

function acItems(f: readonly number[], magDb: readonly number[], m: AcMeasures | undefined): DrawingItem[] {
  const fr = span(f.filter((v) => v > 0));
  const top = domainOf([magDb]);
  const yr = { min: Math.max(top.min, top.max - MAG_SPAN_DB), max: top.max };
  const lx = scale(Math.log10(fr.lo), Math.log10(fr.hi), AREA.x0, AREA.x1);
  const x = (hz: number): number => lx(Math.log10(hz));
  const y = scale(yr.min, yr.max, AREA.y1, AREA.y0);
  const marks: DrawingItem[] =
    m === undefined
      ? []
      : [
          { kind: "line", x1: AREA.x0, y1: y(m.peakDb - 3), x2: AREA.x1, y2: y(m.peakDb - 3), stroke: "grey", width: 1, dash: [4, 4] },
          text(AREA.x1 - 4, y(m.peakDb - 3) - 5, "peak − 3 dB", { anchor: "end" }),
          ...[m.lowCutHz, m.highCutHz].flatMap((hz): DrawingItem[] =>
            hz === null
              ? []
              : [
                  { kind: "line", x1: x(hz), y1: AREA.y0, x2: x(hz), y2: AREA.y1, stroke: "grey", width: 1, dash: [4, 4] },
                  text(x(hz) + 4, AREA.y1 - 8, eng(hz, "Hz")),
                ],
          ),
        ];
  return [
    ...axes(
      ticked(logTicks(fr.lo, fr.hi), x, "Hz"),
      niceTicks(yr.min, yr.max, 6).map((v) => [y(v), `${v} dB`]),
    ),
    ...marks,
    { kind: "path", d: polyline(f, magDb, x, y), width: 1.8 },
    text(AREA.x1, 26, "|v(out)| in dB, log frequency", { anchor: "end" }),
  ];
}

/**
 * The figure of one stimulus's run: `title` above, its curves; `ac` marks
 * the −3 dB level and the cutoffs, `hideInput` leaves out the v(in) of a
 * stimulus that drives nothing, as the student's chart does.
 */
export function plotFigure(
  title: string,
  series: SeriesSet,
  { ac, hideInput = false }: { ac?: AcMeasures; hideInput?: boolean } = {},
): AuthoringFigure {
  const items =
    series.kind === "ac"
      ? acItems(series.f, series.magDb, ac)
      : tranItems(series.t, series.vout, hideInput ? null : series.vin);
  return {
    drawing: {
      viewBox: [0, 0, W, H],
      items: [{ kind: "rect", x: 0, y: 0, w: W, h: H, stroke: "none", fill: "paper" }, text(AREA.x0, 26, title, { size: 14, weight: "bold" }), ...items],
    },
    widthMm: 160,
  };
}
