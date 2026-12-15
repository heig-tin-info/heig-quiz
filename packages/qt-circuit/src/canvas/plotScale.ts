/**
 * The scales of a waveform plot, shared by the student's chart (`Plot.tsx`)
 * and the assistant's figure (`plotFigure.ts`, ADR-156 §5): where the ticks
 * fall, how far an axis reaches past its values, and the polyline of a
 * series.
 * React-free, so the server draws with the same rules.
 */

/**
 * The deepest a Bode magnitude axis goes under its own top. An output wired
 * to nothing reads −300 dB, and an axis stretched down to it would flatten
 * the curve that matters into one line.
 */
export const MAG_SPAN_DB = 120;

/** An axis's range. */
export interface Domain {
  readonly min: number;
  readonly max: number;
}

/** The range of every finite value, padded by 8 % each side; a flat series gets one unit each side. */
export function domainOf(values: ReadonlyArray<readonly number[]>): Domain {
  let min = Infinity;
  let max = -Infinity;
  for (const list of values) {
    for (const v of list) {
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
  if (min === max) return { min: min - 1, max: max + 1 };
  const pad = (max - min) * 0.08;
  return { min: min - pad, max: max + pad };
}

/** Ticks at 1, 2 or 5 × a power of ten — the steps a reader adds up in their head. */
export function niceTicks(min: number, max: number, target = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [min];
  const raw = (max - min) / Math.max(1, target);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / magnitude;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * magnitude;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) {
    out.push(Number(v.toPrecision(12)));
  }
  return out.length > 0 ? out : [min, max];
}

/**
 * Frequency ticks: every decade, and 2 and 5 × each decade when the sweep
 * spans two decades or fewer — a one-decade axis with two ticks is no axis.
 */
export function logTicks(min: number, max: number): number[] {
  if (!(min > 0) || !(max > min)) return [min];
  const lo = Math.floor(Math.log10(min) + 1e-9);
  const hi = Math.ceil(Math.log10(max) - 1e-9);
  const mantissas = hi - lo <= 2 ? [1, 2, 5] : [1];
  const out: number[] = [];
  for (let k = lo; k <= hi; k += 1) {
    for (const m of mantissas) {
      const v = Number((m * 10 ** k).toPrecision(12));
      if (v >= min * (1 - 1e-9) && v <= max * (1 + 1e-9)) out.push(v);
    }
  }
  return out.length > 0 ? out : [min, max];
}

/** The path of `(xs, ys)` through `px` and `py`, a non-finite sample skipped. */
export function polyline(
  xs: readonly number[],
  ys: readonly number[],
  px: (v: number) => number,
  py: (v: number) => number,
): string {
  const n = Math.min(xs.length, ys.length);
  let d = "";
  for (let i = 0; i < n; i += 1) {
    const x = xs[i];
    const y = ys[i];
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    d += `${d === "" ? "M" : "L"}${px(x).toFixed(1)} ${py(y).toFixed(1)}`;
  }
  return d;
}
