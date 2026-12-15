/**
 * The integration suite: the decks this package emits, through a REAL ngspice.
 *
 * Everything else in the package is arithmetic on strings, and a model card
 * that ngspice rejects looks exactly like one it accepts until something runs
 * it. This is where the recipe of `spice.ts` is actually validated — the
 * op-amp's `TABLE` clamp, every `.model` card, the harness, the control
 * block — so a change to the emitter is not finished until this suite has
 * run.
 *
 * It needs the `quiz-runner-spice` image and a Podman socket, and skips
 * itself cleanly without them: `pnpm test` on a laptop with no container
 * engine still passes, and CI on the runner host covers it. Podman is driven
 * in `--remote --url unix://<socket>` as everywhere else in this repository
 * (invariant 13): without it the binary silently falls back to local rootless
 * mode and the image is not even visible. The containers carry the runner's
 * hardening too — see `ngspice()` below and `apps/runner/README.md`.
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { CONNECTIONS_EXAMPLE } from "./authoring.js";
import { normalizeCircuitConfig } from "./connections.js";
import { buildRunnerRequest, compareBode, wrapDegrees } from "./grade.js";
import { withRoutes } from "./canvas/router.js";
import { LIBRARY, PORTS, type ComponentKind } from "./library.js";
import { measureCircuit } from "./measure.js";
import { comparePeriodic, measurePeriodic } from "./periodic.js";
import { buildNetlist, parseSpiceOutput, type Harness } from "./spice.js";
import {
  DEFAULT_PERIODIC,
  Stimulus,
  type AcSeries,
  type Orientation,
  type PeriodicMeasures,
  type Schematic,
  type SchematicComponent,
  type Supplies,
  type TranSeries,
} from "./schema.js";
import { RAIL, ROT90, at, circuitConfig, component, freeEnd, pinEnd, portEnd, resetIds, wire } from "./test/fixtures.js";

const IMAGE = "localhost/quiz-runner-spice:latest";
const TIMEOUT_MS = 60_000;

/**
 * A `podman run` that is not `containerArgs()` — the only one that runs a
 * student-shaped workload (the startup probe of `apps/runner` starts a
 * throwaway `true` as well; `apps/runner/README.md` covers both).
 *
 * `@quiz/runner` is an app (ADR-016) and no `packages/*` depends on an app, so
 * this suite cannot call `executeRequest` the way `apps/runner`'s own spice
 * suite does. It therefore repeats the hardening here, flag for flag, and
 * `apps/runner/README.md` names the one flag it cannot repeat — `--userns=auto`
 * is probed at startup by the service, and a test has no probe. Everything
 * else is the list of `apps/runner/src/engine.ts`: no capability, no new
 * privilege, the shipped seccomp profile, a read-only root, two tmpfs, a pid
 * ceiling, memory without swap, one cpu, no network.
 *
 * The label `quiz.runner=1` is deliberately NOT set: it is what the service
 * reaps at boot, and these containers are `--rm` and belong to no service.
 */
const SOCKET =
  [
    ...(typeof process.getuid === "function"
      ? [`/run/user/${process.getuid()}/podman/podman.sock`]
      : []),
    "/run/podman/podman.sock",
  ].find((path) => existsSync(path)) ?? null;

/** Invariant 13. Without it the binary drives another engine than the runner's. */
const REMOTE =
  SOCKET === null ? ["--remote"] : ["--remote", "--url", `unix://${SOCKET}`];

/**
 * The profile the runner ships, found by walking up to the repository root.
 * A `--remote` client hands the SERVER a path, and the server opens it.
 */
const SECCOMP = ((): string | null => {
  let dir = process.cwd();
  for (let up = 0; up < 6; up += 1) {
    const candidate = join(dir, "apps", "runner", "infra", "seccomp", "runner.json");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
})();

const HARDENING = [
  "--cap-drop=ALL",
  "--security-opt", "no-new-privileges",
  "--security-opt", `seccomp=${SECCOMP}`,
  "--read-only",
  "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=32m",
  "--tmpfs", "/work:rw,exec,nosuid,nodev,size=32m,mode=1777",
  "--pids-limit", "64",
  "--memory", "512m",
  "--memory-swap", "512m",
  "--cpus", "1",
  "--network", "none",
];

function imageAvailable(): boolean {
  // No profile found, no run: a suite that would have to drop the seccomp flag
  // to execute skips instead (invariant 12 — hardening is never "added later").
  if (SECCOMP === null) return false;
  try {
    execFileSync("podman", [...REMOTE, "image", "exists", IMAGE], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const available = imageAvailable();

/** One deck, one hardened container: no pull, the deck on stdin. */
function ngspice(deck: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      "podman",
      [
        ...REMOTE,
        "run", "--rm", "-i", "--pull=never",
        ...HARDENING,
        "-w", "/work",
        IMAGE, "ngspice", "-b",
      ],
      { timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
      (_error, stdout, stderr) => resolve({ stdout, stderr }),
    );
    child.stdin?.end(deck);
  });
}

// ---------------------------------------------------------------------------
// The circuits
// ---------------------------------------------------------------------------

/** 270°: a two-terminal symbol stands up with pin 0 at the BOTTOM. */
const ROT270: Orientation = [0, -1, 1, 0];

const NO_SUPPLIES: Supplies = { vcc: null, vee: null };
const GROUNDED: Harness = { supplies: NO_SUPPLIES, commonGround: true };

/** A stimulus the schema accepts: a deck this suite runs is one a question could hold. */
const stimulus = (overrides: Partial<Stimulus> = {}): Stimulus =>
  Stimulus.parse({
    name: "case",
    source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 },
    sourceOhms: 0,
    load: { kind: "open" },
    analysis: { kind: "tran", stopMs: 5, skipMs: 0, points: 500 },
    points: 1,
    visible: true,
    ...overrides,
  });

/** A straight two-point wire between two pins; connectivity reads the ends only. */
function link(id: string, a: SchematicComponent, ap: number, b: SchematicComponent, bp: number) {
  return wire(id, pinEnd(a, ap), pinEnd(b, bp), [at(a, ap), at(b, bp)]);
}

function rcLowPassSchematic(): Schematic {
  resetIds();
  const r = component("R", "R1", 400, 160, { value: "1.59k" });
  const cap = component("C", "C1", 600, 240, { value: "100n", m: ROT90 });
  const gnd = component("GND", "GND", 600, 300);
  return {
    components: [r, cap, gnd],
    wires: [
      wire("w1", portEnd("in+"), pinEnd(r, 0), [[0, RAIL], [0, 160], at(r, 0)]),
      wire("w2", pinEnd(r, 1), portEnd("out+"), [at(r, 1), [800, 160], [800, RAIL]]),
      wire("w3", pinEnd(cap, 0), freeEnd(600, 160), [at(cap, 0), [600, 160]]),
      link("w4", cap, 1, gnd, 0),
    ],
  };
}

/** R1 from the input to the inverting node, R2 back from the output: gain −R2/R1. */
function invertingAmplifier(): Schematic {
  resetIds();
  const r1 = component("R", "R1", 160, 160, { value: "1k" });
  const r2 = component("R", "R2", 400, 60, { value: "10k" });
  const amp = component("OPAMP", "U1", 400, 160);
  const gnd = component("GND", "GND", 360, 260);
  return {
    components: [r1, r2, amp, gnd],
    wires: [
      wire("w1", portEnd("in+"), pinEnd(r1, 0), [[0, RAIL], [0, 160], at(r1, 0)]),
      wire("w2", pinEnd(r1, 1), pinEnd(amp, 0), [at(r1, 1), [200, 140], at(amp, 0)]),
      link("w3", r2, 0, amp, 0),
      link("w4", r2, 1, amp, 2),
      wire("w5", pinEnd(amp, 2), portEnd("out+"), [at(amp, 2), [800, 160], [800, RAIL]]),
      link("w6", amp, 1, gnd, 0),
    ],
  };
}

/** The non-inverting input follows the source, the inverting one sits at 0 V. */
function comparator(): Schematic {
  resetIds();
  const amp = component("OPAMP", "U1", 400, 160);
  const gnd = component("GND", "GND", 360, 60);
  return {
    components: [amp, gnd],
    wires: [
      wire("w1", portEnd("in+"), pinEnd(amp, 1), [[0, RAIL], [0, 180], at(amp, 1)]),
      link("w2", amp, 0, gnd, 0),
      wire("w3", pinEnd(amp, 2), portEnd("out+"), [at(amp, 2), [800, 160], [800, RAIL]]),
    ],
  };
}

/** A base resistor, a collector load, the emitter on ground: it only has to converge. */
function commonEmitter(): Schematic {
  resetIds();
  const rb = component("R", "R1", 160, 160, { value: "100k" });
  const rc = component("R", "R2", 400, 80, { value: "1k", m: ROT90 });
  const q = component("NPN", "Q1", 400, 200);
  const vcc = component("VCC", "VCC", 400, 40);
  const gnd = component("GND", "GND", 400, 300);
  return {
    components: [rb, rc, q, vcc, gnd],
    wires: [
      wire("w1", portEnd("in+"), pinEnd(rb, 0), [[0, RAIL], [0, 160], at(rb, 0)]),
      wire("w2", pinEnd(rb, 1), pinEnd(q, 1), [at(rb, 1), [200, 200], at(q, 1)]),
      link("w3", rc, 1, q, 0),
      link("w4", q, 2, gnd, 0),
      wire("w5", pinEnd(q, 0), portEnd("out+"), [at(q, 0), [800, 160], [800, RAIL]]),
    ],
  };
}

/** The gate is driven by the pulse, the drain pulled to VCC: an inverter. */
function mosfetSwitch(): Schematic {
  resetIds();
  const rd = component("R", "R1", 400, 80, { value: "1k", m: ROT90 });
  const m = component("NMOS", "M1", 400, 200);
  const vcc = component("VCC", "VCC", 400, 40);
  const gnd = component("GND", "GND", 400, 300);
  return {
    components: [rd, m, vcc, gnd],
    wires: [
      wire("w1", portEnd("in+"), pinEnd(m, 1), [[0, RAIL], [0, 200], at(m, 1)]),
      link("w2", rd, 1, m, 0),
      link("w3", m, 2, gnd, 0),
      wire("w4", pinEnd(m, 0), portEnd("out+"), [at(m, 0), [800, 160], [800, RAIL]]),
    ],
  };
}

/** A series resistor and a 5.1 V zener to ground: the output is clipped both ways. */
function zenerClamp(): Schematic {
  resetIds();
  const r = component("R", "R1", 160, 160, { value: "1k" });
  // Cathode up (on the output), anode down (on ground).
  const dz = component("DZ", "D1", 400, 240, { value: "5.1", m: ROT270 });
  const gnd = component("GND", "GND", 400, 340);
  return {
    components: [r, dz, gnd],
    wires: [
      wire("w1", portEnd("in+"), pinEnd(r, 0), [[0, RAIL], [0, 160], at(r, 0)]),
      wire("w2", pinEnd(r, 1), portEnd("out+"), [at(r, 1), [800, 160], [800, RAIL]]),
      wire("w3", pinEnd(dz, 1), freeEnd(400, 160), [at(dz, 1), [400, 160]]),
      link("w4", dz, 0, gnd, 0),
    ],
  };
}

// ---------------------------------------------------------------------------
// The suite
// ---------------------------------------------------------------------------

const peak = (values: readonly number[], from = 0): number =>
  Math.max(...values.slice(from).map(Math.abs));

async function simulate(
  schematic: Schematic,
  stim: Stimulus,
  harness: Harness = GROUNDED,
): Promise<TranSeries> {
  const { text, issues } = buildNetlist(schematic, stim, harness);
  expect(issues, text).toEqual([]);
  const { stdout, stderr } = await ngspice(text);
  const series = parseSpiceOutput(stdout, "tran");
  expect(series, `${text}\n--- stderr ---\n${stderr}`).not.toBeNull();
  return series as TranSeries;
}

describe.skipIf(!available)("the emitted decks on a real ngspice", () => {
  it(
    "an RC low-pass is at −3 dB on its corner frequency",
    async () => {
      const series = await simulate(rcLowPassSchematic(), stimulus());
      // Steady state only: the first period carries the turn-on transient.
      const from = Math.floor(series.t.length / 2);
      expect(peak(series.vout, from) / peak(series.vin, from)).toBeCloseTo(0.707, 2);
    },
    TIMEOUT_MS,
  );

  it(
    "an inverting amplifier has a gain of −10 on the default ±15 V rails",
    async () => {
      const series = await simulate(invertingAmplifier(), stimulus({ source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 } }));
      const from = Math.floor(series.t.length / 2);
      expect(peak(series.vout, from) / peak(series.vin, from)).toBeCloseTo(10, 0);
      // Inverting: the two curves have opposite signs wherever the input is
      // far enough from zero to mean something.
      const opposite = series.t
        .map((_t, i) => [series.vin[i] ?? 0, series.vout[i] ?? 0] as const)
        .filter(([vin]) => Math.abs(vin) > 0.5)
        .every(([vin, vout]) => vin * vout < 0);
      expect(opposite).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "a comparator saturates at the rails",
    async () => {
      const series = await simulate(comparator(), stimulus());
      // The clamp leaks 1 mV per 100 V of differential input past the rails
      // (ADR-155 §2): within 10 mV of them, never past.
      expect(Math.abs(Math.max(...series.vout) - 15)).toBeLessThan(1e-2);
      expect(Math.abs(Math.min(...series.vout) + 15)).toBeLessThan(1e-2);
    },
    TIMEOUT_MS,
  );

  it(
    "a common-emitter stage converges",
    async () => {
      const series = await simulate(
        commonEmitter(),
        stimulus({ source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 1 } }),
        { supplies: { vcc: 15, vee: null }, commonGround: true },
      );
      expect(series.t.length).toBeGreaterThan(100);
      expect(series.vout.every((v) => Number.isFinite(v) && v >= -1 && v <= 16)).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "a MOSFET switch pulls its drain down when the gate is high",
    async () => {
      const series = await simulate(
        mosfetSwitch(),
        stimulus({
          source: { kind: "pulse", low: 0, high: 5, frequencyHz: 1000, dutyCycle: 0.5 },
        }),
        { supplies: { vcc: 5, vee: null }, commonGround: true },
      );
      const high = series.t.filter((_t, i) => (series.vin[i] ?? 0) > 4.5);
      expect(high.length).toBeGreaterThan(10);
      const onValues = series.vout.filter((_v, i) => (series.vin[i] ?? 0) > 4.5);
      const offValues = series.vout.filter((_v, i) => (series.vin[i] ?? 0) < 0.5);
      expect(Math.max(...onValues)).toBeLessThan(3);
      expect(Math.min(...offValues)).toBeGreaterThan(4.5);
    },
    TIMEOUT_MS,
  );

  it(
    "a zener clamps the positive half at its breakdown and the negative at a diode drop",
    async () => {
      const series = await simulate(
        zenerClamp(),
        stimulus({ source: { kind: "sine", amplitude: 10, frequencyHz: 1000, offset: 0 } }),
      );
      expect(Math.max(...series.vout)).toBeGreaterThan(4.5);
      expect(Math.max(...series.vout)).toBeLessThan(6);
      expect(Math.min(...series.vout)).toBeGreaterThan(-1.2);
      expect(Math.min(...series.vout)).toBeLessThan(-0.4);
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------------
// The AC sweep (ADR-083)
// ---------------------------------------------------------------------------

/** A Bode stimulus: a 0 V bias, the unit AC source, 20 points per decade. */
const sweep = (fStartHz: number, fStopHz: number): Stimulus =>
  stimulus({
    name: "bode",
    source: { kind: "dc", volts: 0 },
    analysis: { kind: "ac", fStartHz, fStopHz, pointsPerDecade: 20 },
  });

async function simulateAc(schematic: Schematic, stim: Stimulus): Promise<AcSeries> {
  const { text, issues } = buildNetlist(schematic, stim, GROUNDED);
  expect(issues, text).toEqual([]);
  const { stdout, stderr } = await ngspice(text);
  const series = parseSpiceOutput(stdout, "ac");
  expect(series, `${text}\n--- stderr ---\n${stderr}`).not.toBeNull();
  return series as AcSeries;
}

/** The sample at the frequency closest to `hz`. */
const near = (series: AcSeries, hz: number) => {
  let best = 0;
  for (const [i, f] of series.f.entries()) {
    if (Math.abs(Math.log10(f / hz)) < Math.abs(Math.log10((series.f[best] ?? 1) / hz))) best = i;
  }
  return { f: series.f[best] ?? 0, db: series.magDb[best] ?? 0, deg: series.phaseDeg[best] ?? 0 };
};

describe.skipIf(!available)("the AC decks on a real ngspice", () => {
  it(
    "an RC low-pass is at −3 dB and −45° on 1/2πRC",
    async () => {
      const series = await simulateAc(rcLowPassSchematic(), sweep(100, 1e4));
      // 1.59 kΩ and 100 nF: 1/2πRC = 1001 Hz; the grid holds 1 kHz exactly.
      expect(series.f).toHaveLength(41);
      const corner = near(series, 1000);
      expect(corner.f).toBeCloseTo(1000, 6);
      expect(corner.db).toBeCloseTo(-3.01, 1);
      expect(corner.deg).toBeCloseTo(-45, 0);
      // A decade above, the first-order slope: −20 dB and nearly −90°.
      expect(near(series, 1e4).db).toBeCloseTo(-20, 0);
    },
    TIMEOUT_MS,
  );

  it(
    "an inverting amplifier reads +20 dB and 180°, flat",
    async () => {
      const series = await simulateAc(invertingAmplifier(), sweep(10, 1e5));
      for (const [i, db] of series.magDb.entries()) {
        expect(db).toBeCloseTo(20, 1);
        expect(Math.abs(wrapDegrees((series.phaseDeg[i] ?? 0) - 180))).toBeLessThan(0.5);
      }
    },
    TIMEOUT_MS,
  );

  it(
    "grades on the same grid: the same filter passes the envelope, a wrong corner does not",
    async () => {
      const reference = await simulateAc(rcLowPassSchematic(), sweep(10, 1e5));
      const tolerance = { magDb: 1, floorDb: 60, phaseDeg: 10 };
      expect(compareBode(reference, reference, tolerance)?.outside).toBe(0);
      const wrong = rcLowPassSchematic();
      wrong.components = wrong.components.map((c) => (c.name === "R1" ? { ...c, value: "3.3k" } : c));
      const student = await simulateAc(wrong, sweep(10, 1e5));
      expect(student.f).toEqual(reference.f);
      expect(compareBode(student, reference, tolerance)?.outside).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------------
// Oscillators, monostables and triggers (ADR-155)
// ---------------------------------------------------------------------------

/**
 * A schematic from a part list and its nets, each net a list of
 * `<part>.<pin name>`, `in+`/`out+`, or `GND` (a ground symbol of its own).
 * Connectivity reads the wire ends only, so every link is a straight segment.
 */
function build(parts: { kind: ComponentKind; name: string; value?: string }[], nets: string[][]): Schematic {
  resetIds();
  const placed = new Map<string, SchematicComponent>();
  parts.forEach((p, i) => {
    placed.set(p.name, component(p.kind, p.name, 120 + (i % 4) * 180, 80 + Math.floor(i / 4) * 140, { value: p.value ?? "" }));
  });
  const components = [...placed.values()];
  const wires: Schematic["wires"] = [];
  let grounds = 0;
  const endOf = (ref: string) => {
    if (ref === "GND") {
      grounds += 1;
      const gnd = component("GND", `GND${grounds}`, 60 + grounds * 60, 440);
      components.push(gnd);
      return { end: pinEnd(gnd, 0), xy: at(gnd, 0) };
    }
    if (ref === "in+" || ref === "out+") {
      const port = PORTS[ref];
      return { end: portEnd(ref), xy: [port.x, port.y] as [number, number] };
    }
    const [name, pin] = ref.split(".");
    const part = placed.get(name ?? "");
    if (part === undefined) throw new Error(ref);
    const index = LIBRARY[part.kind].pins.findIndex((p) => p.name === pin);
    return { end: pinEnd(part, index), xy: at(part, index) };
  };
  for (const net of nets) {
    const [first, ...rest] = net.map(endOf);
    for (const other of rest) {
      wires.push(wire(`w${wires.length + 1}`, first!.end, other.end, [first!.xy, other.xy]));
    }
  }
  // Straight diagonals may brush a pin on their way: route them as an author would.
  return withRoutes({ components, wires });
}

/** Relaxation astable: f = 1 / (2 R3 C1 ln 3) = 2 kHz with R1 = R2. */
const astable = (r3 = "22.76k", c1 = "10n") =>
  build(
    [
      { kind: "OPAMP", name: "U1" },
      { kind: "R", name: "R1", value: "10k" },
      { kind: "R", name: "R2", value: "10k" },
      { kind: "R", name: "R3", value: r3 },
      { kind: "C", name: "C1", value: c1 },
    ],
    [
      ["U1.out", "R1.1", "R3.1", "out+"],
      ["U1.+", "R1.2", "R2.1"],
      ["R2.2", "GND"],
      ["U1.-", "R3.2", "C1.1"],
      ["C1.2", "GND"],
    ],
  );

/**
 * Monostable: the output rests high, D1 holds C1 at a diode drop, and a
 * negative edge through C2 and D2 fires one low pulse of
 * R3 C1 ln((Vsat + 0.7) / (Vsat / 2)) ≈ 0.74 ms.
 */
const monostable = () =>
  build(
    [
      { kind: "OPAMP", name: "U1" },
      { kind: "R", name: "R1", value: "10k" },
      { kind: "R", name: "R2", value: "10k" },
      { kind: "R", name: "R3", value: "10k" },
      { kind: "C", name: "C1", value: "100n" },
      { kind: "D", name: "D1" },
      { kind: "C", name: "C2", value: "1n" },
      { kind: "R", name: "R4", value: "10k" },
      { kind: "D", name: "D2" },
    ],
    [
      ["U1.out", "R1.1", "R3.1", "out+"],
      ["U1.+", "R1.2", "R2.1", "D2.A"],
      ["R2.2", "GND"],
      ["U1.-", "R3.2", "C1.1", "D1.A"],
      ["C1.2", "GND"],
      ["D1.K", "GND"],
      ["in+", "C2.1"],
      ["C2.2", "R4.1", "D2.K"],
      ["R4.2", "GND"],
    ],
  );

/** Inverting Schmitt trigger, thresholds ±Vsat/2. */
const schmitt = () =>
  build(
    [
      { kind: "OPAMP", name: "U1" },
      { kind: "R", name: "R1", value: "10k" },
      { kind: "R", name: "R2", value: "10k" },
    ],
    [["in+", "U1.-"], ["U1.out", "R1.1", "out+"], ["U1.+", "R1.2", "R2.1"], ["R2.2", "GND"]],
  );

/** Wien bridge at 1/(2πRC) = 2 kHz; Rf/Rg = 2.1 starts it, the rails bound it. */
const wien = () =>
  build(
    [
      { kind: "OPAMP", name: "U1" },
      { kind: "R", name: "R1", value: "7.958k" },
      { kind: "C", name: "C1", value: "10n" },
      { kind: "R", name: "R2", value: "7.958k" },
      { kind: "C", name: "C2", value: "10n" },
      { kind: "R", name: "Rf", value: "21k" },
      { kind: "R", name: "Rg", value: "10k" },
    ],
    [
      ["U1.out", "R1.1", "Rf.1", "out+"],
      ["R1.2", "C1.1"],
      ["C1.2", "U1.+", "R2.1", "C2.1"],
      ["R2.2", "GND"],
      ["C2.2", "GND"],
      ["U1.-", "Rf.2", "Rg.1"],
      ["Rg.2", "GND"],
    ],
  );

/** A Schmitt trigger and an integrator in a loop: R2 / (4 R1 R3 C1) = 5 kHz, a triangle at the output. */
const functionGenerator = () =>
  build(
    [
      { kind: "OPAMP", name: "U1" },
      { kind: "OPAMP", name: "U2" },
      { kind: "R", name: "R1", value: "10k" },
      { kind: "R", name: "R2", value: "20k" },
      { kind: "R", name: "R3", value: "10k" },
      { kind: "C", name: "C1", value: "10n" },
    ],
    [
      ["U2.out", "R1.1", "C1.2", "out+"],
      ["R1.2", "R2.1", "U1.+"],
      ["U1.-", "GND"],
      ["U1.out", "R2.2", "R3.1"],
      ["R3.2", "C1.1", "U2.-"],
      ["U2.+", "GND"],
    ],
  );

const freeRun = (stopMs: number, skipMs: number, points = 2000): Stimulus =>
  stimulus({ source: { kind: "none" }, analysis: { kind: "tran", stopMs, skipMs, points, compare: "periodic" } });

/** Rails of ±15 V: the op-amps of this section need both. */
const SPLIT: Harness = { supplies: { vcc: 15, vee: -15 }, commonGround: true };

const measured = (series: TranSeries): PeriodicMeasures => {
  const m = measurePeriodic(series);
  expect(m, "no measures").toBeTypeOf("object");
  return m as PeriodicMeasures;
};

describe.skipIf(!available)("oscillators on a real ngspice (ADR-155)", () => {
  it(
    "an astable with no input starts by itself, at its designed frequency, between the rails",
    async () => {
      const m = measured(await simulate(astable(), freeRun(10, 5), SPLIT));
      expect(m.frequencyHz / 2000).toBeCloseTo(1, 1);
      expect(m.high).toBeGreaterThan(14);
      expect(m.low).toBeLessThan(-14);
      expect(m.highS / m.lowS).toBeCloseTo(1, 1);
    },
    TIMEOUT_MS,
  );

  it(
    "grades the same oscillator built otherwise as right, and a wrong capacitor as wrong",
    async () => {
      const reference = measured(await simulate(astable(), freeRun(10, 5), SPLIT));
      // Same R3 C1 product, another phase at the skip.
      const twin = measured(await simulate(astable("227.6k", "1n"), freeRun(10, 5), SPLIT));
      expect(comparePeriodic(twin, reference, DEFAULT_PERIODIC).ok).toBe(true);
      const wrong = measured(await simulate(astable("22.76k", "15n"), freeRun(10, 5), SPLIT));
      expect(comparePeriodic(wrong, reference, DEFAULT_PERIODIC).failed).toContain("time");
    },
    TIMEOUT_MS,
  );

  it(
    "a monostable fires one pulse per trigger, of its designed width",
    async () => {
      const series = await simulate(
        monostable(),
        stimulus({
          source: { kind: "pulse", low: 0, high: -10, frequencyHz: 200, dutyCycle: 0.01 },
          analysis: { kind: "tran", stopMs: 25, skipMs: 5, points: 2000, compare: "periodic" },
        }),
        SPLIT,
      );
      const m = measured(series);
      expect(m.frequencyHz).toBeCloseTo(200, 0);
      expect(m.lowS * 1e6).toBeGreaterThan(700);
      expect(m.lowS * 1e6).toBeLessThan(770);
    },
    TIMEOUT_MS,
  );

  it(
    "a Schmitt trigger squares a sine at the sine's frequency",
    async () => {
      const series = await simulate(
        schmitt(),
        stimulus({
          source: { kind: "sine", amplitude: 10, frequencyHz: 1000, offset: 0 },
          analysis: { kind: "tran", stopMs: 5, skipMs: 1, points: 1000, compare: "periodic" },
        }),
        SPLIT,
      );
      const m = measured(series);
      expect(m.frequencyHz).toBeCloseTo(1000, -1);
      expect(m.highS / m.lowS).toBeCloseTo(1, 1);
    },
    TIMEOUT_MS,
  );

  it(
    "a Wien bridge grows from the kick and settles near 1/2πRC",
    async () => {
      const m = measured(await simulate(wien(), freeRun(60, 40), SPLIT));
      expect(m.frequencyHz / 2000).toBeCloseTo(1, 1);
      expect(m.high).toBeGreaterThan(10);
    },
    TIMEOUT_MS,
  );

  it(
    "a function generator's two op-amps run as one loop",
    async () => {
      const m = measured(await simulate(functionGenerator(), freeRun(4, 1), SPLIT));
      expect(m.frequencyHz / 5000).toBeCloseTo(1, 1);
      // The triangle peaks at Vsat · R1/R2.
      expect(m.high).toBeGreaterThan(6);
      expect(m.high).toBeLessThan(8);
    },
    TIMEOUT_MS,
  );

  it(
    "a passive circuit with no input stays still, and says so",
    async () => {
      const series = await simulate(rcLowPassSchematic(), freeRun(5, 0, 500));
      expect(measurePeriodic(series)).toBe("no_oscillation");
    },
    TIMEOUT_MS,
  );
});

describe.skipIf(!available)("the key's simulation, measured (ADR-156 §5)", () => {
  it(
    "measures the guide's Sallen-Key on a real ngspice: a gain of 3 − √2 (4 dB), −3 dB at 5 kHz, −40 dB per decade; its step settles there",
    async () => {
      const normalized = normalizeCircuitConfig({ reference: CONNECTIONS_EXAMPLE });
      if (!("config" in normalized)) throw new Error(normalized.issues.join("\n"));
      const reference = (normalized.config as { reference: Schematic }).reference;
      const config = circuitConfig({
        palette: { kinds: ["R", "C", "OPAMP"], maxComponents: 8 },
        reference,
        stimuli: [
          { ...sweep(10, 1e6), name: "Bode" },
          stimulus({ name: "Step", source: { kind: "step", from: 0, to: 1, atMs: 0.1 }, analysis: { kind: "tran", stopMs: 1, skipMs: 0, points: 500 } }),
        ],
      });
      const { request } = buildRunnerRequest(config, { schematic: reference }, { priority: "interactive", stimulusIndexes: [0, 1], withReference: false });
      const cases = await Promise.all(
        request.files.map(async (file) => {
          const { stdout, stderr } = await ngspice(file.content);
          return { exitCode: 0, stdout, stderr, ms: 0, timedOut: false, oom: false, truncated: false };
        }),
      );
      const [bode, step] = measureCircuit(config, { compile: { ok: true, stdout: "", stderr: "", ms: 0 }, cases });
      // The equal-component Butterworth: K = 1 + RB/RA = 3 − √2, so Q = 1/(3 − K) = 1/√2.
      const gain = 3 - Math.SQRT2;
      expect(bode!.values["peakDb"]!).toBeCloseTo(20 * Math.log10(gain), 1);
      expect(bode!.values["highCutHz"]! / 5000).toBeCloseTo(1, 1);
      expect(bode!.values["highSlopeDbPerDecade"]!).toBeCloseTo(-40, 0);
      expect(step!.values["final"]!).toBeCloseTo(gain, 2);
      expect(step!.values["periodS"]).toBeNull();
    },
    TIMEOUT_MS,
  );
});
