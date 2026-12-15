/**
 * What a simulation of the key measured (ADR-156 §5), for the assistant that
 * wrote it to compare with what the teacher asked: a cutoff, a gain, a time
 * constant, a frequency. Read from the runner's FULL tables, never from the
 * decimated curves a grading stores (a peak decimation steps over is exactly
 * what must not be missed). Pure; nothing here grades.
 */
import type { AuthoringMeasurement, RunnerOutcome } from "@quiz/core/server";

import { plotFigure } from "./canvas/plotFigure.js";
import { caseLayout, readCase } from "./grade.js";
import { eng } from "./library.js";
import { measurePeriodic } from "./periodic.js";
import { DB_FLOOR, drivesNothing, type AcSeries, type CircuitConfig, type PeriodicFailure, type TranSeries } from "./schema.js";

const db = (value: number): string => `${value.toFixed(1)} dB`;

// ---------------------------------------------------------------------------
// AC
// ---------------------------------------------------------------------------

export interface AcMeasures {
  /** The passband gain: the largest magnitude of the sweep, in dB. */
  peakDb: number;
  peakHz: number;
  /** Where the magnitude falls 3 dB under the peak, below and above it, interpolated in log f; `null` when the sweep never does. */
  lowCutHz: number | null;
  highCutHz: number | null;
  /** The slope over the first and the last decade of the sweep, in dB per decade; `null` when it spans less than a tenth of one. */
  lowSlopeDbPerDecade: number | null;
  highSlopeDbPerDecade: number | null;
}

/** The magnitude at `f`, linear in log f between two samples. */
function magnitudeAt(s: AcSeries, f: number): number {
  const i = s.f.findIndex((x) => x >= f);
  if (i <= 0) return s.magDb[i === 0 ? 0 : s.f.length - 1]!;
  const t = (Math.log10(f) - Math.log10(s.f[i - 1]!)) / (Math.log10(s.f[i]!) - Math.log10(s.f[i - 1]!));
  return s.magDb[i - 1]! + t * (s.magDb[i]! - s.magDb[i - 1]!);
}

/** The frequency between samples `i` and `j` where the magnitude crosses `level`, in log f. */
function crossingHz(s: AcSeries, i: number, j: number, level: number): number {
  const t = (s.magDb[i]! - level) / (s.magDb[i]! - s.magDb[j]!);
  return 10 ** (Math.log10(s.f[i]!) + t * (Math.log10(s.f[j]!) - Math.log10(s.f[i]!)));
}

/** dB per decade between `from` and `to`, or `null` when they are under a tenth of a decade apart. */
function slope(s: AcSeries, from: number, to: number): number | null {
  const decades = Math.log10(to / from);
  return decades < 0.1 ? null : (magnitudeAt(s, to) - magnitudeAt(s, from)) / decades;
}

export function acMeasures(s: AcSeries): AcMeasures {
  const n = s.f.length;
  let peak = 0;
  for (let i = 1; i < n; i += 1) if (s.magDb[i]! > s.magDb[peak]!) peak = i;
  const level = s.magDb[peak]! - 3;
  let lowCutHz: number | null = null;
  for (let i = peak - 1; i >= 0 && lowCutHz === null; i -= 1) if (s.magDb[i]! < level) lowCutHz = crossingHz(s, i + 1, i, level);
  let highCutHz: number | null = null;
  for (let i = peak + 1; i < n && highCutHz === null; i += 1) if (s.magDb[i]! < level) highCutHz = crossingHz(s, i - 1, i, level);
  const first = s.f[0]!;
  const last = s.f[n - 1]!;
  return {
    peakDb: s.magDb[peak]!,
    peakHz: s.f[peak]!,
    lowCutHz,
    highCutHz,
    lowSlopeDbPerDecade: slope(s, first, Math.min(last, first * 10)),
    highSlopeDbPerDecade: slope(s, Math.max(first, last / 10), last),
  };
}

function acLines(m: AcMeasures): string[] {
  if (m.peakDb <= DB_FLOOR + 1) return ["no output: v(out) is zero over the whole sweep"];
  const cut = (hz: number | null, side: string) => (hz === null ? `no −3 dB point ${side} it in the sweep` : `−3 dB ${side} it at ${eng(hz, "Hz")}`);
  const per = (v: number | null) => (v === null ? "—" : `${Math.round(v) || 0} dB/decade`);
  return [
    `passband gain ${db(m.peakDb)} (×${Number((10 ** (m.peakDb / 20)).toPrecision(3))}) at ${eng(m.peakHz, "Hz")}, the peak`,
    `${cut(m.lowCutHz, "below")}; ${cut(m.highCutHz, "above")}`,
    `slope over the first decade ${per(m.lowSlopeDbPerDecade)}, over the last ${per(m.highSlopeDbPerDecade)}`,
  ];
}

// ---------------------------------------------------------------------------
// Transient
// ---------------------------------------------------------------------------

export interface TranMeasures {
  min: number;
  max: number;
  final: number;
  /** Over the whole run, weighted by time (the steps of a transient are not even). */
  mean: number;
  /**
   * ADR-155's measures of an oscillation (`measurePeriodic`, as the grader
   * reads a `periodic` stimulus), over the whole run after `skipMs`; `null`
   * when v(out) does not oscillate through two whole periods.
   */
  frequencyHz: number | null;
  periodS: number | null;
  highS: number | null;
  lowS: number | null;
  /** Why there are no such measures, when there are none. */
  failure?: PeriodicFailure;
}

/** The time-weighted mean of `v` over the run. */
function meanOf(t: readonly number[], v: readonly number[]): number {
  let area = 0;
  for (let i = 1; i < t.length; i += 1) area += ((v[i]! + v[i - 1]!) / 2) * (t[i]! - t[i - 1]!);
  const span = t[t.length - 1]! - t[0]!;
  return span > 0 ? area / span : v[0]!;
}

/** Why a run has no oscillation measures, in words (`PeriodicFailure`). */
const NOT_PERIODIC: Readonly<Record<PeriodicFailure, string>> = {
  no_oscillation: "no oscillation over the run",
  too_few_periods: "fewer than two whole periods over the run (after `skipMs`): no frequency measured",
};

export function tranMeasures(s: TranSeries): TranMeasures {
  const reading = measurePeriodic(s);
  const base = { min: Math.min(...s.vout), max: Math.max(...s.vout), final: s.vout[s.vout.length - 1]!, mean: meanOf(s.t, s.vout) };
  if (typeof reading === "string") return { ...base, frequencyHz: null, periodS: null, highS: null, lowS: null, failure: reading };
  return { ...base, frequencyHz: reading.frequencyHz, periodS: 1 / reading.frequencyHz, highS: reading.highS, lowS: reading.lowS };
}

function tranLines(m: TranMeasures): string[] {
  const { frequencyHz, periodS, highS, lowS } = m;
  return [
    `v(out) from ${eng(m.min, "V")} to ${eng(m.max, "V")}, final ${eng(m.final, "V")}, mean ${eng(m.mean, "V")}`,
    frequencyHz === null || periodS === null || highS === null || lowS === null
      ? NOT_PERIODIC[m.failure ?? "no_oscillation"]
      : `oscillates: frequency ${eng(frequencyHz, "Hz")} (period ${eng(periodS, "s")}), ${eng(m.max, "V")} for ${eng(highS, "s")}, ${eng(m.min, "V")} for ${eng(lowS, "s")}`,
  ];
}

// ---------------------------------------------------------------------------
// The outcome of a try
// ---------------------------------------------------------------------------

/**
 * Each stimulus of `config`, measured on the ANSWER's run of a try (the key
 * tried as its own answer): the answer's decks come first in the outcome,
 * one per stimulus in order (`caseLayout`), whatever follows them. A case
 * fails by the grading's own rule (`readCase`).
 */
export function measureCircuit(config: CircuitConfig, outcome: RunnerOutcome): AuthoringMeasurement[] {
  const layout = caseLayout(config, {
    priority: "interactive",
    stimulusIndexes: config.stimuli.map((_s, i) => i),
    withReference: false,
  });
  return layout.map(({ stimulusIndex }, k): AuthoringMeasurement => {
    const stimulus = config.stimuli[stimulusIndex]!;
    const { run, reason, log } = readCase(outcome.cases[k], stimulus.analysis.kind);
    if (run === null) {
      return { name: stimulus.name, lines: [`did not simulate (${reason})${log ? `: ${log}` : ""}`], values: {}, plot: null };
    }
    if (run.full.kind === "ac") {
      const m = acMeasures(run.full);
      return { name: stimulus.name, lines: acLines(m), values: { ...m }, plot: plotFigure(stimulus.name, run.series, { ac: m }) };
    }
    const m = tranMeasures(run.full);
    const { failure, ...values } = m;
    return {
      name: stimulus.name,
      lines: tranLines(m),
      values,
      plot: plotFigure(stimulus.name, run.series, { hideInput: drivesNothing(stimulus) }),
    };
  });
}
