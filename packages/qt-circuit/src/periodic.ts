/**
 * The `periodic` judgement of a transient (ADR-155 §4): a free-running
 * signal is compared by what it measures, never sample by sample, because
 * the phase of an oscillator is an accident of its start-up.
 *
 * Pure, and imported by both entry points: the grader measures the full
 * ngspice tables, and the player measures the student's own Simulate run
 * with the same function, so what the student reads is what is graded.
 */
import type {
  PeriodicMeasures,
  PeriodicQuantity,
  PeriodicReading,
  PeriodicTolerance,
  TranSeries,
} from "./schema.js";

/**
 * A swing under this share of the larger rail-to-zero excursion, or under a
 * microvolt, is no oscillation: the kick of the op-amp model leaves
 * nanovolts on a circuit that does not start.
 */
const MIN_SWING_V = 1e-6;
const MIN_SWING_SHARE = 1e-3;

/** The hysteresis around the middle level, as a share of the swing: ringing is not a crossing. */
const HYSTERESIS = 0.1;

/** Linear interpolation of the instant `v` crosses `level` between two samples. */
function crossing(t0: number, v0: number, t1: number, v1: number, level: number): number {
  return v1 === v0 ? t1 : t0 + ((level - v0) * (t1 - t0)) / (v1 - v0);
}

/**
 * The instants `v` crosses `mid` going up and going down. A crossing counts
 * only once the signal has gone past the band `mid ± band` on the other
 * side, and its instant is interpolated on `mid` itself, so a square's edge
 * and a sine's zero are found the same way.
 */
function crossings(t: readonly number[], v: readonly number[], mid: number, band: number) {
  const rises: number[] = [];
  const falls: number[] = [];
  // Where the signal last sat, past the band; and the last time it crossed
  // the middle going up, and going down.
  let side: "high" | "low" | null = null;
  let lastUp: number | null = null;
  let lastDown: number | null = null;
  for (let i = 0; i < v.length; i += 1) {
    const now = v[i] ?? mid;
    if (i > 0) {
      const before = v[i - 1] ?? mid;
      const t0 = t[i - 1] ?? 0;
      const t1 = t[i] ?? 0;
      if (before < mid && now >= mid) lastUp = crossing(t0, before, t1, now, mid);
      else if (before > mid && now <= mid) lastDown = crossing(t0, before, t1, now, mid);
    }
    if (side !== "high" && now >= mid + band) {
      if (side === "low" && lastUp !== null) rises.push(lastUp);
      side = "high";
    } else if (side !== "low" && now <= mid - band) {
      if (side === "high" && lastDown !== null) falls.push(lastDown);
      side = "low";
    }
  }
  return { rises, falls };
}

/** The mean time from a rise to the next fall, over the whole periods between the first and the last rise. */
function meanTimeHigh(rises: readonly number[], falls: readonly number[]): number | null {
  let total = 0;
  let counted = 0;
  for (let k = 0; k + 1 < rises.length; k += 1) {
    const rise = rises[k] ?? 0;
    const fall = falls.find((f) => f > rise);
    if (fall === undefined || fall > (rises[k + 1] ?? Infinity)) continue;
    total += fall - rise;
    counted += 1;
  }
  return counted === 0 ? null : total / counted;
}

/**
 * Measures `v(out)` over the whole series it is given, which for a stimulus is
 * the window after `skipMs`. Two full periods at least, i.e. three rising
 * crossings of the middle level, else why not (a `PeriodicFailure`).
 */
export function measurePeriodic(series: Pick<TranSeries, "t" | "vout">): PeriodicReading {
  const { t, vout } = series;
  if (t.length < 3 || vout.length !== t.length) return "too_few_periods";
  const high = Math.max(...vout);
  const low = Math.min(...vout);
  const swing = high - low;
  if (!(swing > Math.max(MIN_SWING_V, MIN_SWING_SHARE * Math.max(Math.abs(high), Math.abs(low))))) {
    return "no_oscillation";
  }
  const { rises, falls } = crossings(t, vout, (high + low) / 2, HYSTERESIS * swing);
  if (rises.length < 3) return rises.length === 0 && falls.length === 0 ? "no_oscillation" : "too_few_periods";
  const period = ((rises[rises.length - 1] ?? 0) - (rises[0] ?? 0)) / (rises.length - 1);
  const highS = meanTimeHigh(rises, falls);
  if (!(period > 0) || highS === null) return "too_few_periods";
  return { frequencyHz: 1 / period, high, low, highS, lowS: period - highS };
}

/** The measures of a reading, `null` for a failure: what a reference contributes. */
export const measuresOnly = (reading: PeriodicReading): PeriodicMeasures | null =>
  typeof reading === "string" ? null : reading;

/** How a student's measures sat against the reference's. */
export interface PeriodicVerdict {
  ok: boolean;
  /** The worst relative deviation, as `error` in the details. */
  error: number;
  failed: PeriodicQuantity[];
}

/**
 * The pass rule: the time high and the time low each within `time` of the
 * reference's (which bounds the period too), the high and the low level each
 * within `level` times the reference's swing.
 */
export function comparePeriodic(
  student: PeriodicMeasures,
  expected: PeriodicMeasures,
  tolerance: PeriodicTolerance,
): PeriodicVerdict {
  const rel = (got: number, want: number): number => Math.abs(got - want) / Math.abs(want);
  const swing = expected.high - expected.low;
  const time = Math.max(rel(student.highS, expected.highS), rel(student.lowS, expected.lowS));
  const level = Math.max(Math.abs(student.high - expected.high), Math.abs(student.low - expected.low)) / swing;
  const failed: PeriodicQuantity[] = [];
  if (!(time <= tolerance.time)) failed.push("time");
  if (!(level <= tolerance.level)) failed.push("level");
  const error = Math.max(time, level);
  return { ok: failed.length === 0, error: Number.isFinite(error) ? error : 1, failed };
}
