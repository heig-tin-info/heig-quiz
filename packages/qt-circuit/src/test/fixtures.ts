/**
 * Shared fixtures: one schematic and one config per shape the tests need.
 *
 * The schematics are built from the library's own pin geometry rather than
 * from literal coordinates, so a symbol whose pins move takes the fixtures
 * with it instead of silently unwiring them.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { RunnerOutcome } from "@quiz/core/server";

import {
  type CircuitAnswer,
  type CircuitConfig,
  type AcSeries,
  type Schematic,
  type TranSeries,
  type Wire,
} from "../schema.js";
import { circuitConfig, rcSchematic } from "../testing.js";

/** The full fixture of the leak test (`../testing.ts`), shared with the registry's contract test. */
export * from "../testing.js";

const HERE = dirname(fileURLToPath(import.meta.url));

/** The exact stdout of `ngspice -b` on `rc-lowpass.cir`, captured on ngspice 42. */
export const readStdoutFixture = (): string =>
  readFileSync(join(HERE, "ngspice-rc-lowpass.stdout.txt"), "utf8");

/**
 * The exact stdout of `ngspice -b` on the same RC low-pass under an AC sweep
 * (`.ac dec 5 1e+2 1e+4`, the deck `buildNetlist` emits), captured on ngspice 42.
 */
export const readAcStdoutFixture = (): string =>
  readFileSync(join(HERE, "ngspice-rc-lowpass-ac.stdout.txt"), "utf8");

// ---------------------------------------------------------------------------
// The RC low-pass of `rc-lowpass.cir`
// ---------------------------------------------------------------------------

/**
 * {@link rcSchematic} with the verified deck's values: 1.59 kΩ and 100 nF,
 * i.e. a corner at one kilohertz, which is what `spice.int.test.ts` measures.
 */
export const rcLowPass = (values: { r?: string; c?: string } = {}): ReturnType<typeof rcSchematic> =>
  rcSchematic({ name: "R1", value: values.r ?? "1.59k" }, { name: "C1", value: values.c ?? "100n" });

export const rcAnswer = (): CircuitAnswer => ({ schematic: rcLowPass().schematic });

/**
 * {@link circuitConfig} as its bytes were stored before the AC sweep: no
 * `analysis.kind`, no `grading.bode`. The server never hands this to anyone
 * — every read parses — but an invalid draft reaches the editor as stored.
 */
export function storedBeforeAc(): CircuitConfig {
  const config = structuredClone(circuitConfig()) as unknown as {
    stimuli: { analysis: Record<string, unknown> }[];
    grading: Record<string, unknown>;
  };
  for (const s of config.stimuli) delete s.analysis["kind"];
  delete config.grading["bode"];
  return config as unknown as CircuitConfig;
}

// ---------------------------------------------------------------------------
// Runner outcomes
// ---------------------------------------------------------------------------

/** A `wrdata` table, as ngspice would print it. */
export function spiceTable(series: TranSeries): string {
  const header = " time            v(in)           v(out)          i(Vmeas)       ";
  const rows = series.t.map((t, i) =>
    [t, series.vin[i] ?? 0, series.vout[i] ?? 0, series.iout[i] ?? 0]
      .map((v) => v.toExponential(8))
      .join("  "),
  );
  return ["\nNote: No compatibility mode selected!\n", header, ...rows, "", "No. of Data Rows : 8"].join(
    "\n",
  );
}

/** `n` samples of a sine of the given amplitude and frequency, on `vout` and `vin` alike. */
export function sineSeries(
  options: { n?: number; amplitude?: number; frequencyHz?: number; phase?: number; stopS?: number } = {},
): TranSeries {
  const n = options.n ?? 64;
  const amplitude = options.amplitude ?? 1;
  const frequencyHz = options.frequencyHz ?? 1000;
  const phase = options.phase ?? 0;
  const stopS = options.stopS ?? 5e-3;
  const t: number[] = [];
  const v: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const time = (i * stopS) / (n - 1);
    t.push(time);
    v.push(amplitude * Math.sin(2 * Math.PI * frequencyHz * time + phase));
  }
  return { t, vin: [...v], vout: [...v], iout: v.map(() => 0) };
}

/**
 * An AC sweep's `wrdata` table, as the AC control block prints it: the
 * MAGNITUDE, linear, rebuilt from the series' dB.
 */
export function acSpiceTable(series: AcSeries): string {
  const header = " frequency       vmag            vph            ";
  const rows = series.f.map((f, i) =>
    [f, 10 ** ((series.magDb[i] ?? 0) / 20), series.phaseDeg[i] ?? 0]
      .map((v) => v.toExponential(8))
      .join("  "),
  );
  return ["", header, ...rows, "Note: No compatibility mode selected!"].join("\n");
}

/**
 * The Bode plot of a first-order low-pass with its corner at `cornerHz`,
 * times `gain` (a negative gain turns the phase by 180°), on the grid of
 * `.ac dec perDecade fStart fStop`.
 */
export function lowPassBode(
  options: { cornerHz?: number; gain?: number; fStart?: number; fStop?: number; perDecade?: number } = {},
): AcSeries {
  const corner = options.cornerHz ?? 1000;
  const gain = options.gain ?? 1;
  const fStart = options.fStart ?? 10;
  const decades = Math.log10((options.fStop ?? 1e5) / fStart);
  const perDecade = options.perDecade ?? 10;
  const n = Math.floor(decades * perDecade + 1e-9) + 1;
  const f: number[] = [];
  const magDb: number[] = [];
  const phaseDeg: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const freq = fStart * 10 ** (i / perDecade);
    const ratio = freq / corner;
    f.push(freq);
    magDb.push(20 * Math.log10(Math.abs(gain) / Math.sqrt(1 + ratio * ratio)));
    phaseDeg.push((gain < 0 ? 180 : 0) - (Math.atan(ratio) * 180) / Math.PI);
  }
  return { kind: "ac", f, magDb, phaseDeg };
}

export type CaseOutcome = RunnerOutcome["cases"][number];

export function okCase(series: TranSeries | AcSeries): CaseOutcome {
  return {
    exitCode: 0,
    stdout: series.kind === "ac" ? acSpiceTable(series) : spiceTable(series),
    stderr: "",
    ms: 40,
    timedOut: false,
    oom: false,
    truncated: false,
  };
}

export function failedCase(stderr = "Error on line 3 : R1 in out\n"): CaseOutcome {
  return {
    exitCode: 1,
    stdout: "",
    stderr,
    ms: 12,
    timedOut: false,
    oom: false,
    truncated: false,
  };
}

export function outcome(cases: CaseOutcome[]): RunnerOutcome {
  return { compile: { ok: true, stdout: "", stderr: "", ms: 0 }, cases };
}

/**
 * A Sallen-Key low-pass (5 kHz, Butterworth) written as a model writes it
 * through the MCP server: literal coordinates, not the library's geometry —
 * which is exactly what the authoring report checks (#1287). Its nets: in:
 * R1.1, in+ · n1: R1.2, R2.1, C1.1 · n2: R2.2, C2.1, U1.+ · n3: U1.-, RA.1,
 * RB.1 · out: U1.out, C1.2, RB.2, out+ · 0: C2.2, RA.2, in-, out-.
 */
export function sallenKeyReference(): Schematic {
  const pin = (c: string, p: number) => ({ kind: "pin" as const, c, p });
  const port = (name: "in+" | "in-" | "out+" | "out-") => ({ kind: "port" as const, port: name });
  const free = (x: number, y: number) => ({ kind: "free" as const, x, y });
  const wire = (id: string, a: Wire["a"], b: Wire["b"], points: [number, number][]): Wire => ({ id, a, b, via: [], points });
  return {
    components: [
      { id: "c1", kind: "R", x: 140, y: 100, m: [1, 0, 0, 1], name: "R1", value: "3.183k" },
      { id: "c2", kind: "R", x: 260, y: 100, m: [1, 0, 0, 1], name: "R2", value: "3.183k" },
      { id: "c3", kind: "C", x: 420, y: 40, m: [1, 0, 0, 1], name: "C1", value: "10n" },
      { id: "c4", kind: "C", x: 300, y: 180, m: [0, 1, -1, 0], name: "C2", value: "10n" },
      { id: "c5", kind: "OPAMP", x: 420, y: 120, m: [1, 0, 0, -1], name: "U1", value: "" },
      { id: "c6", kind: "R", x: 380, y: 300, m: [0, 1, -1, 0], name: "RA", value: "10k" },
      { id: "c7", kind: "R", x: 420, y: 220, m: [1, 0, 0, 1], name: "RB", value: "5.858k" },
    ],
    wires: [
      wire("w1", port("in+"), pin("c1", 0), [[0, 100], [100, 100]]),
      wire("w2", pin("c1", 1), pin("c2", 0), [[180, 100], [220, 100]]),
      wire("w3", pin("c3", 0), pin("c1", 1), [[400, 40], [180, 40], [180, 100]]),
      wire("w4", pin("c2", 1), pin("c5", 1), [[300, 100], [380, 100]]),
      wire("w5", pin("c4", 0), pin("c2", 1), [[300, 160], [300, 100]]),
      wire("w6", pin("c5", 0), pin("c7", 0), [[380, 140], [380, 220]]),
      wire("w7", pin("c7", 0), pin("c6", 0), [[380, 220], [380, 260]]),
      wire("w8", pin("c5", 2), pin("c7", 1), [[460, 120], [460, 220]]),
      wire("w9", pin("c3", 1), pin("c5", 2), [[440, 40], [480, 40], [480, 120], [460, 120]]),
      { ...wire("w10", pin("c5", 2), port("out+"), [[460, 120], [600, 120], [600, 100], [800, 100]]), via: [{ x: 600, y: 120 }, { x: 600, y: 100 }] },
      wire("w11", port("in-"), port("out-"), [[0, 400], [800, 400]]),
      wire("w12", pin("c4", 1), free(300, 400), [[300, 200], [300, 400]]),
      wire("w13", pin("c6", 1), free(380, 400), [[380, 340], [380, 400]]),
    ],
  };
}

/**
 * A layout the drawing's lint warns about (ADR-156 §4), one fault of each
 * kind: R1 and R2 on each other, a wire through R3's label, two nets
 * crossing beside a junction dot, a wire over R1's pin.
 */
export function messyReference(): Schematic {
  const free = (x: number, y: number) => ({ kind: "free" as const, x, y });
  const wire = (id: string, points: [number, number][]): Wire => ({
    id,
    a: free(...points[0]!),
    b: free(...points[points.length - 1]!),
    via: [],
    points,
  });
  return {
    components: [
      { id: "c1", kind: "R", x: 200, y: 100, m: [1, 0, 0, 1], name: "R1", value: "1k" },
      { id: "c2", kind: "R", x: 240, y: 100, m: [1, 0, 0, 1], name: "R2", value: "2k" },
      { id: "c3", kind: "R", x: 400, y: 200, m: [1, 0, 0, 1], name: "R3", value: "1k" },
    ],
    wires: [
      wire("w1", [[360, 180], [440, 180]]),
      wire("w2", [[100, 300], [500, 300]]),
      wire("w3", [[300, 240], [300, 300]]),
      wire("w4", [[320, 260], [320, 340]]),
      wire("w5", [[160, 40], [160, 160]]),
    ],
  };
}
