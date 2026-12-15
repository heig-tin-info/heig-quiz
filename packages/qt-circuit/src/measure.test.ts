import { describe, expect, it } from "vitest";

import { toSvg } from "@quiz/docexport";

import { acMeasures, measureCircuit, tranMeasures } from "./measure.js";
import type { AcSeries, TranSeries } from "./schema.js";
import { parseSpiceOutput } from "./spice.js";
import { circuitConfig, failedCase, lowPassBode, okCase, outcome, readAcStdoutFixture, sineSeries } from "./test/fixtures.js";

/** A Bode plot of `h(f)` on `.ac dec perDecade fStart fStop`. */
function bode(h: (f: number) => { re: number; im: number }, fStart = 10, fStop = 1e6, perDecade = 50): AcSeries {
  const n = Math.round(Math.log10(fStop / fStart) * perDecade) + 1;
  const f = Array.from({ length: n }, (_v, i) => fStart * 10 ** (i / perDecade));
  return {
    kind: "ac",
    f,
    magDb: f.map((x) => {
      const { re, im } = h(x);
      return 20 * Math.log10(1 / Math.hypot(re, im));
    }),
    phaseDeg: f.map(() => 0),
  };
}

/** 1 / (1 + j√2·x − x²): a Butterworth second-order low-pass at `fc`, a Sallen-Key's response. */
const butterworth = (fc: number) => (f: number) => ({ re: 1 - (f / fc) ** 2, im: Math.SQRT2 * (f / fc) });

describe("acMeasures, on the full table", () => {
  it("reads a 5 kHz Butterworth low-pass: 0 dB, −3 dB at 5 kHz, −40 dB per decade", () => {
    const m = acMeasures(bode(butterworth(5000)));
    expect(m.peakDb).toBeCloseTo(0, 2);
    expect(m.lowCutHz).toBeNull();
    expect(m.highCutHz! / 5000).toBeCloseTo(1, 2);
    expect(m.highSlopeDbPerDecade!).toBeCloseTo(-40, 0);
    expect(m.lowSlopeDbPerDecade!).toBeCloseTo(0, 1);
  });

  it("reads both cutoffs of a band-pass, and its gain at the peak", () => {
    // 10 × s/ω1 / ((1 + s/ω1)(1 + s/ω2)), poles at 100 Hz and 10 kHz.
    const m = acMeasures(
      bode((f) => {
        const a = { re: 1, im: f / 100 };
        const b = { re: 1, im: f / 10_000 };
        const den = { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
        // 1 / |H| with H = 10·j(f/100) / den.
        const scale = 10 * (f / 100);
        return { re: den.re / scale, im: den.im / scale };
      }, 1),
    );
    expect(m.peakDb).toBeCloseTo(20, 0);
    expect(m.lowCutHz! / 100).toBeCloseTo(1, 1);
    expect(m.highCutHz! / 10_000).toBeCloseTo(1, 1);
    expect(m.lowSlopeDbPerDecade!).toBeCloseTo(20, 0);
    expect(m.highSlopeDbPerDecade!).toBeCloseTo(-20, 0);
  });

  it("reads ngspice's own table of the 1 kHz RC low-pass", () => {
    const m = acMeasures(parseSpiceOutput(readAcStdoutFixture(), "ac")!);
    expect(m.highCutHz! / 1000).toBeCloseTo(1, 1);
    expect(m.peakHz).toBe(100);
  });
});

describe("tranMeasures", () => {
  it("measures a 2 kHz oscillation as ADR-155's grader does: frequency, time high and low", () => {
    const s = sineSeries({ n: 2000, amplitude: 2, frequencyHz: 2000, stopS: 5e-3 });
    const m = tranMeasures({ ...s, vout: s.vout.map((v) => v + 1) });
    expect(m.frequencyHz! / 2000).toBeCloseTo(1, 3);
    expect(m.periodS! / 5e-4).toBeCloseTo(1, 3);
    expect(m.highS! / 2.5e-4).toBeCloseTo(1, 2);
    expect(m.lowS! / 2.5e-4).toBeCloseTo(1, 2);
    expect(m.failure).toBeUndefined();
    expect(m.min).toBeCloseTo(-1, 2);
    expect(m.max).toBeCloseTo(3, 2);
    expect(m.mean).toBeCloseTo(1, 1);
  });

  it("finds no period in a step response, and reads its final value", () => {
    const t = Array.from({ length: 500 }, (_v, i) => i * 1e-5);
    const vout = t.map((x) => 5 * (1 - Math.exp(-x / 1e-3)));
    const m = tranMeasures({ t, vin: t.map(() => 5), vout, iout: t.map(() => 0) } satisfies TranSeries);
    expect(m).toMatchObject({ periodS: null, frequencyHz: null, highS: null, lowS: null, failure: "too_few_periods" });
    expect(m.final).toBeCloseTo(5 * (1 - Math.exp(-4.99)), 3);
    expect(m.min).toBe(0);
  });

  it("finds no oscillation in a flat output", () => {
    const t = Array.from({ length: 17 }, (_v, i) => i);
    const flat = t.map(() => 1);
    expect(tranMeasures({ t, vin: flat, vout: flat, iout: flat }).failure).toBe("no_oscillation");
  });
});

describe("measureCircuit (ADR-156 §5)", () => {
  it("measures each stimulus on the answer's decks, which come first, and draws its plot", () => {
    const config = circuitConfig({
      stimuli: [
        {
          name: "Bode",
          source: { kind: "dc", volts: 0 },
          load: { kind: "open" },
          analysis: { kind: "ac", fStartHz: 10, fStopHz: 100_000, pointsPerDecade: 10 },
        },
        { name: "2 kHz", source: { kind: "sine", amplitude: 1, frequencyHz: 2000, offset: 0 }, load: { kind: "open" }, analysis: { stopMs: 5, skipMs: 0, points: 1000 } },
        { name: "broken", source: { kind: "dc", volts: 1 }, load: { kind: "open" }, analysis: { stopMs: 5, skipMs: 0, points: 100 } },
      ],
    });
    const run = outcome([
      okCase(lowPassBode({ cornerHz: 1000 })),
      okCase(sineSeries({ n: 1000, frequencyHz: 2000, stopS: 5e-3 })),
      failedCase("Error on line 3 : R1 in out\n"),
      // The reference's decks after them: never read.
      okCase(lowPassBode({ cornerHz: 9000 })),
    ]);
    const [ac, tran, broken] = measureCircuit(config, run);
    expect(ac!.name).toBe("Bode");
    expect(ac!.lines[0]).toMatch(/^passband gain -?0\.0 dB \(×1\) at 10 Hz/);
    expect(ac!.lines[1]).toMatch(/^no −3 dB point below it in the sweep; −3 dB above it at (99\d Hz|1(\.0\d)? kHz)$/);
    expect(ac!.values["highCutHz"]! / 1000).toBeCloseTo(1, 1);
    expect(tran!.lines[1]).toMatch(/^oscillates: frequency 2 kHz \(period 500 µs\), 1 V for 25\d µs, -1 V for 25\d µs$/);
    expect(tran!.values).not.toHaveProperty("failure");
    expect(broken!.lines[0]).toMatch(/^did not simulate \(spice_failed\): /);
    expect(broken).toMatchObject({ name: "broken", values: {}, plot: null });
    expect(broken!.lines[0]).toContain("Error on line 3");
    // The plots are drawings toSvg accepts.
    for (const m of [ac!, tran!]) expect(toSvg(m.plot!.drawing).ok).toBe(true);
  });

  it("measures a stimulus that drives nothing, and draws no input (ADR-155 §3)", () => {
    const config = circuitConfig({
      stimuli: [{ name: "Free run", source: { kind: "none" }, load: { kind: "open" }, analysis: { stopMs: 5, skipMs: 0, points: 1000 } }],
    });
    const [run] = measureCircuit(config, outcome([okCase(sineSeries({ n: 1000, frequencyHz: 2000, stopS: 5e-3 }))]));
    expect(run!.lines[1]).toMatch(/^oscillates: frequency 2 kHz/);
    const items = run!.plot!.drawing.items;
    expect(items.filter((i) => i.kind === "path")).toHaveLength(1);
    expect(items.some((i) => i.kind === "text" && i.text === "v(out), no input driven")).toBe(true);
  });
});
