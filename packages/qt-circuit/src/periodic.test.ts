/**
 * The `periodic` judgement of a transient (ADR-155 §4, §5): the measures,
 * the pass rule, and how a grading and a Simulate run carry them.
 */
import { describe, expect, it } from "vitest";

import type { FinalizeContext } from "@quiz/core/server";
import { testGradeContext } from "@quiz/core/testing";

import { finalizeRunnerCircuit, interactiveOutcome, interactiveRequest, parseSimulation, studentDetails } from "./grade.js";
import { comparePeriodic, measurePeriodic } from "./periodic.js";
import { DEFAULT_PERIODIC, type CircuitConfig, type PeriodicMeasures, type TranSeries } from "./schema.js";
import { circuitServer } from "./server.js";
import { circuitConfig, okCase, outcome, rcAnswer, sineSeries } from "./test/fixtures.js";

const ctx: FinalizeContext = testGradeContext(6);

/** A square between `low` and `high`, `delayS` late, sampled on `n` points over `stopS`. */
function square(options: {
  frequencyHz?: number;
  high?: number;
  low?: number;
  duty?: number;
  delayS?: number;
  stopS?: number;
  n?: number;
}): TranSeries {
  const { frequencyHz = 2000, high = 15, low = -15, duty = 0.5, delayS = 0, stopS = 8e-3, n = 2000 } = options;
  const t: number[] = [];
  const vout: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const time = (i * stopS) / (n - 1);
    t.push(time);
    const phase = (((time - delayS) * frequencyHz) % 1 + 1) % 1;
    vout.push(phase < duty ? high : low);
  }
  return { t, vin: t.map(() => 0), vout, iout: t.map(() => 0) };
}

const flat = (): TranSeries => ({ ...square({}), vout: square({}).vout.map(() => 1e-9) });

describe("measurePeriodic", () => {
  it("reads a square's frequency, levels and times high and low", () => {
    const m = measurePeriodic(square({ duty: 0.25 })) as PeriodicMeasures;
    expect(m.frequencyHz).toBeCloseTo(2000, -1);
    expect(m.high).toBe(15);
    expect(m.low).toBe(-15);
    expect(m.highS).toBeCloseTo(125e-6, 5);
    expect(m.lowS).toBeCloseTo(375e-6, 5);
  });

  it("reads a sine's crossings as a square's", () => {
    const m = measurePeriodic(sineSeries({ n: 2000, frequencyHz: 1000, stopS: 5e-3 })) as PeriodicMeasures;
    expect(m.frequencyHz).toBeCloseTo(1000, 0);
    expect(m.highS).toBeCloseTo(500e-6, 6);
    expect(m.high).toBeCloseTo(1, 3);
  });

  it("does not depend on the phase the oscillator started with", () => {
    const a = measurePeriodic(square({})) as PeriodicMeasures;
    const b = measurePeriodic(square({ delayS: 1.37e-4 })) as PeriodicMeasures;
    expect(b.frequencyHz).toBeCloseTo(a.frequencyHz, 0);
    expect(b.highS).toBeCloseTo(a.highS, 5);
  });

  it("says why it has no measures: a flat line, or fewer than two periods", () => {
    expect(measurePeriodic(flat())).toBe("no_oscillation");
    expect(measurePeriodic(square({ frequencyHz: 200 }))).toBe("too_few_periods");
    expect(measurePeriodic({ t: [0], vout: [1] })).toBe("too_few_periods");
  });

  it("ignores ringing inside the hysteresis band", () => {
    const ringing = square({});
    const noisy = { ...ringing, vout: ringing.vout.map((v, i) => v + (i % 2 === 0 ? 2 : -2)) };
    const m = measurePeriodic(noisy) as PeriodicMeasures;
    expect(m.frequencyHz).toBeCloseTo(2000, -1);
  });
});

describe("comparePeriodic", () => {
  const ref = measurePeriodic(square({})) as PeriodicMeasures;

  it("passes the same oscillator, whatever its phase", () => {
    const got = measurePeriodic(square({ delayS: 2e-4 })) as PeriodicMeasures;
    expect(comparePeriodic(got, ref, DEFAULT_PERIODIC)).toMatchObject({ ok: true, failed: [] });
  });

  it("fails the times when the frequency is off, and the levels when the rails are", () => {
    const slow = measurePeriodic(square({ frequencyHz: 1800 })) as PeriodicMeasures;
    expect(comparePeriodic(slow, ref, DEFAULT_PERIODIC)).toMatchObject({ ok: false, failed: ["time"] });
    const unipolar = measurePeriodic(square({ low: 0 })) as PeriodicMeasures;
    expect(comparePeriodic(unipolar, ref, DEFAULT_PERIODIC)).toMatchObject({ ok: false, failed: ["level"] });
  });

  it("judges the duty cycle through the two times", () => {
    const skewed = measurePeriodic(square({ duty: 0.4 })) as PeriodicMeasures;
    const verdict = comparePeriodic(skewed, ref, DEFAULT_PERIODIC);
    expect(verdict.failed).toEqual(["time"]);
    expect(verdict.error).toBeCloseTo(0.2, 2);
    expect(comparePeriodic(skewed, ref, { time: 0.25, level: 0.05 }).ok).toBe(true);
  });
});

/** One visible periodic stimulus with no input, and one hidden one, under `simulation`. */
function oscillator(overrides: Record<string, unknown> = {}): CircuitConfig {
  return circuitConfig({
    stimuli: [
      {
        name: "Free run",
        source: { kind: "none" },
        load: { kind: "open" },
        analysis: { stopMs: 10, skipMs: 2, points: 2000, compare: "periodic" },
      },
      {
        name: "Hidden run",
        source: { kind: "none" },
        load: { kind: "resistor", ohms: 10_000 },
        analysis: { stopMs: 10, skipMs: 2, points: 2000, compare: "periodic" },
        visible: false,
      },
    ],
    ...overrides,
  });
}

describe("finalizeRunnerCircuit, periodic", () => {
  const reference = square({});

  it("passes an oscillator out of phase with the reference, which the waveform rule would fail", () => {
    const shifted = square({ delayS: 2.5e-4 });
    const result = finalizeRunnerCircuit(
      oscillator(),
      rcAnswer(),
      ctx,
      outcome([okCase(shifted), okCase(shifted), okCase(reference), okCase(reference)]),
    );
    expect(result.state).toBe("validated");
    expect(result.details.stimuli.map((s) => s.ok)).toEqual([true, true]);
    expect((result.details.stimuli[0]?.periodic?.measured as PeriodicMeasures).frequencyHz).toBeCloseTo(2000, -1);
    expect(result.details.stimuli[0]?.periodic?.failed).toEqual([]);
    expect(result.details.stimuli[0]?.error ?? 1).toBeLessThan(0.01);
  });

  it("fails a wrong frequency, and names the measure that missed", () => {
    const slow = square({ frequencyHz: 1500 });
    const result = finalizeRunnerCircuit(
      oscillator(),
      rcAnswer(),
      ctx,
      outcome([okCase(slow), okCase(reference), okCase(reference), okCase(reference)]),
    );
    expect(result.details.stimuli.map((s) => s.ok)).toEqual([false, true]);
    expect(result.details.stimuli[0]?.periodic?.failed).toEqual(["time"]);
    expect(result.points).toBe(3);
  });

  it("fails a circuit that does not oscillate, with its reason", () => {
    const result = finalizeRunnerCircuit(
      oscillator(),
      rcAnswer(),
      ctx,
      outcome([okCase(flat()), okCase(reference), okCase(reference), okCase(reference)]),
    );
    const first = result.details.stimuli[0];
    expect(first?.ok).toBe(false);
    expect(first?.reason).toBe("no_oscillation");
    expect(first?.periodic?.measured).toBe("no_oscillation");
    expect(result.state).toBe("validated");
  });

  it("proposes the grading when the REFERENCE does not oscillate (ADR-019 §7)", () => {
    const result = finalizeRunnerCircuit(
      oscillator(),
      rcAnswer(),
      ctx,
      outcome([okCase(reference), okCase(reference), okCase(flat()), okCase(reference)]),
    );
    expect(result.state).toBe("proposed");
    expect(result.comment).toBe("reference_failed");
    expect(result.details.stimuli[0]?.reason).toBe("reference_failed");
  });

  it("leaves the free input out of the netlist issues when no stimulus drives it (ADR-155 §3)", () => {
    // The RC answer without its wires: every port is free.
    const answer = { schematic: { ...rcAnswer().schematic, wires: [] } };
    const free = finalizeRunnerCircuit(oscillator(), answer, ctx, outcome([])).details.netlist.issues;
    expect(free).not.toContain("unconnected_port:in+");
    expect(free).toContain("unconnected_port:out+");
    const driven = finalizeRunnerCircuit(circuitConfig(), answer, ctx, outcome([])).details.netlist.issues;
    expect(driven).toContain("unconnected_port:in+");
  });

  it("decides from the VISIBLE stimuli, as the player does: a hidden driven stimulus never shows through", () => {
    const answer = { schematic: { ...rcAnswer().schematic, wires: [] } };
    const mixed = oscillator({
      stimuli: [
        oscillator().stimuli[0],
        {
          name: "Hidden drive",
          source: { kind: "sine", amplitude: 1, frequencyHz: 1000 },
          load: { kind: "open" },
          visible: false,
        },
      ],
    });
    const issues = finalizeRunnerCircuit(mixed, answer, ctx, outcome([])).details.netlist.issues;
    expect(issues).not.toContain("unconnected_port:in+");
    expect(issues).toContain("unconnected_port:out+");
  });
});

describe("studentDetails, periodic", () => {
  const graded = (config: CircuitConfig) =>
    finalizeRunnerCircuit(
      config,
      rcAnswer(),
      ctx,
      outcome([okCase(square({})), okCase(square({})), okCase(square({})), okCase(square({}))]),
    ).details;

  it("keeps the student's own measures, and the reference's only where its curve is published", () => {
    const hiddenKey = studentDetails(graded(oscillator()), { showKey: false, showHiddenCaseNames: false });
    expect(hiddenKey.stimuli[0]?.periodic?.measured).not.toBeNull();
    expect(hiddenKey.stimuli[0]?.periodic?.expected).toBeNull();
    expect(hiddenKey.stimuli[0]?.expected).toBeNull();

    const overlaid = studentDetails(graded(oscillator({ showExpected: true })), {
      showKey: false,
      showHiddenCaseNames: false,
    });
    expect(overlaid.stimuli[0]?.periodic?.expected).not.toBeNull();
  });

  it("reduces a hidden periodic stimulus to its verdict", () => {
    const shown = studentDetails(graded(oscillator()), { showKey: true, showHiddenCaseNames: false });
    expect(shown.stimuli[1]?.ok).toBe(true);
    expect(shown.stimuli[1]).not.toHaveProperty("periodic");
    expect(shown.stimuli[1]?.series).toBeNull();
  });
});

describe("the Simulate button, periodic", () => {
  const view = { seed: 1, itemId: "i", shuffle: false };

  it("measures the student's run on its full table, and hands the reference's measures beside its curve", () => {
    const config = oscillator({ showExpected: true });
    expect(interactiveRequest(config, rcAnswer())?.cases.map((c) => c.name)).toEqual(["s0", "r0"]);
    const reduced = interactiveOutcome(config, outcome([okCase(square({ delayS: 1e-4 })), okCase(square({}))]));
    const [result] = parseSimulation(circuitServer.toStudent(config, view), reduced);
    const measured = result?.periodic?.measured;
    expect(typeof measured === "object" ? measured.frequencyHz : 0).toBeCloseTo(2000, -1);
    expect(result?.periodic?.expected?.frequencyHz).toBeCloseTo(2000, -1);
    // The curve is still the decimated one the plot draws.
    expect(result?.expected).not.toBeNull();
  });

  it("says why a run has no measures", () => {
    const config = oscillator();
    const [result] = parseSimulation(circuitServer.toStudent(config, view), outcome([okCase(flat())]));
    expect(result?.periodic).toEqual({ measured: "no_oscillation", expected: null });
  });
});
