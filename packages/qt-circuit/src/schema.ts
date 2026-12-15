/**
 * The `circuit` question type: schemas (docs/spec/04 §4.11, brought forward).
 *
 * A two-port ("quadripole") box with four ports — `in+`/`in-` on the left,
 * `out+`/`out-` on the right — inside which the student places components
 * from a restricted palette and wires them. The teacher decides what excites
 * the input, what loads the output, and how the answer is graded:
 *
 * - `manual`: the teacher looks at the schematic (and at a simulation when
 *   the question has stimuli) and grades by hand;
 * - `simulation`: the student's netlist and the teacher's reference are run
 *   through ngspice (`apps/runner`, language `spice`) under every stimulus,
 *   and the output waveforms are compared;
 * - `llm`: closed (ADR-063) — refused at publication, graded as `manual`;
 *   kept in the schema so a version published with it still reads.
 *
 * Five shapes, one schema each, exactly as `qt-code` does:
 * - {@link CircuitConfig}   what the teacher authors (the reference lives here);
 * - {@link CircuitAnswer}   what the student sends back: the schematic;
 * - {@link CircuitStudent}  what `toStudent` may hand to a student;
 * - {@link CircuitSolution} the key, served only when the feedback policy allows it;
 * - {@link CircuitDetails}  the breakdown stored in `gradings.details`.
 *
 * The SPICE netlist is NEVER stored and never sent by the browser: it is
 * rebuilt server-side from the stored schematic and the stimulus (invariant 14).
 */
import { z } from "zod";

import {
  BOX,
  COMPONENT_KINDS,
  DEFAULT_PALETTE,
  GRID,
  PORT_IDS,
} from "./library.js";

export const CIRCUIT_CONFIG_VERSION = 1;

// ---------------------------------------------------------------------------
// Schematic
// ---------------------------------------------------------------------------

export const ComponentKindSchema = z.enum(COMPONENT_KINDS);

/** A coordinate on the canvas grid, inside the box (a wire vertex may sit on the border). */
const Coord = z.number().int().multipleOf(GRID);
const X = Coord.min(0).max(BOX.width);
const Y = Coord.min(0).max(BOX.height);

/**
 * The orientation of a symbol: a 2×2 matrix in SVG order `[a, b, c, d]`,
 * restricted to the eight rotations and reflections of the grid (every entry
 * in {−1, 0, 1}, determinant ±1). `[1, 0, 0, 1]` is the identity.
 */
const Unit = z.union([z.literal(-1), z.literal(0), z.literal(1)]);
export const Orientation = z
  .tuple([Unit, Unit, Unit, Unit])
  .refine((m) => Math.abs(m[0] * m[3] - m[1] * m[2]) === 1, { message: "circuit.orientation" });
export type Orientation = z.infer<typeof Orientation>;

/** A component instance: what the student placed, where, how it is turned, and its value. */
export const SchematicComponent = z.object({
  /** Unique inside the schematic: `c1`, `c2`… (the editor's counter). */
  id: z.string().regex(/^c\d{1,6}$/),
  kind: ComponentKindSchema,
  x: X,
  y: Y,
  m: Orientation.default([1, 0, 0, 1]),
  /** The designator drawn beside the symbol and used in the netlist: `R1`, `Q2`. */
  name: z.string().min(1).max(12).regex(/^[A-Za-z][A-Za-z0-9_+-]*$/),
  /** Engineering notation (`4.7k`, `100n`); empty for a kind with no value. */
  value: z.string().max(24).default(""),
});
export type SchematicComponent = z.infer<typeof SchematicComponent>;

/**
 * One end of a wire: a component's pin, one of the four ports, or a free
 * point — which is how a wire branches off another wire (a T-junction) and
 * how a dangling wire is stored.
 */
export const PinEnd = z.object({ kind: z.literal("pin"), c: z.string().regex(/^c\d{1,6}$/), p: z.number().int().min(0).max(7) });
export const FreeEnd = z.object({ kind: z.literal("free"), x: X, y: Y });
export const WireEnd = z.discriminatedUnion("kind", [
  PinEnd,
  z.object({ kind: z.literal("port"), port: z.enum(PORT_IDS) }),
  FreeEnd,
]);
export type WireEnd = z.infer<typeof WireEnd>;

export const Point = z.tuple([X, Y]);
export type Point = z.infer<typeof Point>;

/**
 * A wire, with the polyline the editor routed for it (or the MCP server, from
 * a reference written by its connections, before storing it: ADR-156).
 *
 * `points` is the GEOMETRY of record: orthogonal, on the grid, first point at
 * `a`, last at `b`. Connectivity is read from it alone (`netlist.ts`) — an
 * end that lies on another wire's segment is a junction — so nothing routes
 * at grading and the netlist is a pure function of the stored answer.
 * `via` are the user's waypoints, kept so the editor can re-route the wire
 * when a component moves.
 */
/** The most waypoints a wire keeps. */
export const MAX_WIRE_VIA = 16;

export const wireOf = <E extends z.ZodType>(end: E) =>
  z.object({
    id: z.string().regex(/^w\d{1,6}$/),
    a: end,
    b: end,
    via: z.array(z.object({ x: X, y: Y })).max(MAX_WIRE_VIA).default([]),
    points: z.array(Point).min(2).max(64),
  });
export const Wire = wireOf(WireEnd);
export type Wire = z.infer<typeof Wire>;

export const Schematic = z.object({
  components: z.array(SchematicComponent).max(40),
  wires: z.array(Wire).max(80),
});
export type Schematic = z.infer<typeof Schematic>;

export const EMPTY_SCHEMATIC: Schematic = { components: [], wires: [] };

// ---------------------------------------------------------------------------
// Harness: what the teacher wraps around the box
// ---------------------------------------------------------------------------

/**
 * What drives `in+` against `in-`. Volts, hertz, milliseconds. `none` drives
 * nothing: the circuit is its own source, an oscillator (ADR-155 §3).
 */
export const Source = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("dc"), volts: z.number().min(-100).max(100) }),
  z.object({
    kind: z.literal("sine"),
    amplitude: z.number().min(0).max(100),
    frequencyHz: z.number().min(0.01).max(1e7),
    offset: z.number().min(-100).max(100).default(0),
  }),
  z.object({
    kind: z.literal("pulse"),
    low: z.number().min(-100).max(100),
    high: z.number().min(-100).max(100),
    frequencyHz: z.number().min(0.01).max(1e7),
    dutyCycle: z.number().min(0.01).max(0.99).default(0.5),
  }),
  z.object({
    kind: z.literal("step"),
    from: z.number().min(-100).max(100),
    to: z.number().min(-100).max(100),
    atMs: z.number().min(0).max(1000),
  }),
]);
export type Source = z.infer<typeof Source>;

/** What hangs between `out+` and `out-`. */
export const Load = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open") }),
  z.object({ kind: z.literal("resistor"), ohms: z.number().min(1e-3).max(1e12) }),
  z.object({ kind: z.literal("capacitor"), farads: z.number().min(1e-15).max(1) }),
]);
export type Load = z.infer<typeof Load>;

/** The ceiling of ADR-019 on one simulation, which an AC sweep observes too. */
export const MAX_ANALYSIS_POINTS = 2000;

/**
 * How a transient is judged (ADR-155 §4): `waveform`, sample by sample
 * (ADR-019 §1), or `periodic`, by the period, the levels and the time spent
 * high and low. Absent means `waveform`, so every config written before
 * parses unchanged and `canonical.ts` leaves it out.
 */
export const CompareMode = z.enum(["waveform", "periodic"]);
export type CompareMode = z.infer<typeof CompareMode>;

/** A transient: the time-domain window a waveform is compared over. */
export const TranAnalysis = z.object({
  kind: z.literal("tran"),
  /** End of the transient, in milliseconds. */
  stopMs: z.number().min(0.001).max(1000).default(5),
  /** Samples before this instant are dropped (the transient the teacher wants to skip). */
  skipMs: z.number().min(0).max(1000).default(0),
  /** Samples kept between `skipMs` and `stopMs`. */
  points: z.number().int().min(50).max(MAX_ANALYSIS_POINTS).default(500),
  compare: CompareMode.optional(),
});
export type TranAnalysis = z.infer<typeof TranAnalysis>;

/** Whether a stimulus's analysis is judged by measurement (ADR-155 §4). */
export const isPeriodic = (analysis: Analysis): boolean =>
  analysis.kind === "tran" && analysis.compare === "periodic";

/**
 * A small-signal AC sweep (ADR-083): the Bode plot of `v(out)` against the
 * source's EMF, linearised around the DC bias of a `dc` source, at
 * `pointsPerDecade` log-spaced frequencies from `fStartHz` to `fStopHz`.
 */
export const AcAnalysis = z.object({
  kind: z.literal("ac"),
  fStartHz: z.number().min(0.01).max(1e9),
  fStopHz: z.number().min(0.01).max(1e9),
  pointsPerDecade: z.number().int().min(5).max(200).default(20),
});
export type AcAnalysis = z.infer<typeof AcAnalysis>;

/**
 * The analysis of a stimulus. Every config written before the AC sweep
 * existed has no `kind`, and all of them are transients: the missing tag is
 * filled in BEFORE the discriminated union reads it, so they parse unchanged
 * — and `canonical.ts` leaves it out again for a transient.
 */
export const Analysis = z.preprocess(
  (value) =>
    value !== null && typeof value === "object" && !("kind" in value)
      ? { ...value, kind: "tran" }
      : value,
  z.discriminatedUnion("kind", [TranAnalysis, AcAnalysis]),
);
export type Analysis = z.infer<typeof Analysis>;

export const DEFAULT_ANALYSIS: TranAnalysis = TranAnalysis.parse({ kind: "tran" });

/** What the editor switches a stimulus to: four decades around 1 kHz. */
export const DEFAULT_AC_ANALYSIS: AcAnalysis = AcAnalysis.parse({ kind: "ac", fStartHz: 10, fStopHz: 100_000 });

/** How many frequencies `.ac dec` produces: `pointsPerDecade` per decade, both ends included. */
export function acPointCount(analysis: AcAnalysis): number {
  const decades = Math.log10(analysis.fStopHz / analysis.fStartHz);
  return Math.floor(decades * analysis.pointsPerDecade + 1e-9) + 1;
}

/**
 * One excitation of the box. Like a test case of `code`: it has a name,
 * points, and may be hidden from the student (docs/06 Q8 applies).
 *
 * Under an AC sweep the source is the DC BIAS the circuit is linearised
 * around, so only a `dc` source means anything there: a sine, a pulse or a
 * step has no single operating point (`circuit.ac_needs_dc_source`).
 */
export const Stimulus = z
  .object({
    name: z.string().min(1).max(40),
    source: Source,
    /** Series resistance of the source, in ohms; 0 for an ideal source. */
    sourceOhms: z.number().min(0).max(1e9).default(0),
    load: Load,
    analysis: Analysis.default(DEFAULT_ANALYSIS),
    points: z.number().min(0).max(100).default(1),
    visible: z.boolean().default(true),
  })
  .superRefine((s, ctx) => {
    const a = s.analysis;
    const fail = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: "custom", message, path });
    if (a.kind === "tran") {
      if (a.skipMs >= a.stopMs) fail("circuit.skip_after_stop", ["analysis", "skipMs"]);
      return;
    }
    if (s.source.kind !== "dc") fail("circuit.ac_needs_dc_source", ["source"]);
    if (a.fStartHz >= a.fStopHz) fail("circuit.ac_start_after_stop", ["analysis", "fStartHz"]);
    else if (acPointCount(a) > MAX_ANALYSIS_POINTS) {
      fail("circuit.ac_too_many_points", ["analysis", "pointsPerDecade"]);
    }
  });
export type Stimulus = z.infer<typeof Stimulus>;

/**
 * The DC bias of an AC sweep: the volts of its `dc` source. Anything else is
 * refused at publication (`circuit.ac_needs_dc_source`); a draft that still
 * holds one is biased at 0 V.
 */
export const biasOf = (source: Source): number => (source.kind === "dc" ? source.volts : 0);

/**
 * Whether a stimulus drives nothing (ADR-155 §3): a `none` source, which only
 * a transient may have. Its deck leaves the input open, and its plot has no
 * `v(in)` to draw.
 */
export const drivesNothing = (stimulus: { source: Source; analysis: Analysis }): boolean =>
  stimulus.source.kind === "none" && stimulus.analysis.kind === "tran";

/**
 * Whether the question drives no input the student can see: there is a
 * visible stimulus, and every VISIBLE one drives nothing (ADR-155 §3). Then
 * `in+` and `in-` are free on purpose, and neither the student's strip nor the
 * graded diagnosis reports them. Callers pass the visible stimuli only, on
 * both sides, so a hidden stimulus never shows through a warning.
 */
export const isInputFree = (visible: readonly { source: Source; analysis: Analysis }[]): boolean =>
  visible.length > 0 && visible.every(drivesNothing);

export const Supplies = z.object({
  /** The `VCC` rail the palette offers, in volts; `null` hides the symbol. */
  vcc: z.number().min(0).max(100).nullable().default(null),
  /** The `VEE` rail, in volts (negative or zero); `null` hides the symbol. */
  vee: z.number().min(-100).max(0).nullable().default(null),
});
export type Supplies = z.infer<typeof Supplies>;

export const Palette = z.object({
  kinds: z.array(ComponentKindSchema).min(1).max(COMPONENT_KINDS.length),
  /** How many non-terminal components the student may place. */
  maxComponents: z.number().int().min(1).max(30).default(10),
});
export type Palette = z.infer<typeof Palette>;

export const GradingMode = z.enum(["manual", "simulation", "llm"]);
export type GradingMode = z.infer<typeof GradingMode>;

/**
 * The envelope an AC stimulus is judged by (ADR-083, `compareBode`). It lives
 * in the grading block and never in the analysis: the analysis travels to the
 * student, the pass rule does not (invariant 4).
 */
export const BodeTolerance = z.object({
  /** Where the reference is above the floor: the largest gap allowed, in dB. */
  magDb: z.number().min(0.01).max(40).default(1),
  /** The floor sits this many dB under the reference's own peak; below it only an upper bound holds. */
  floorDb: z.number().min(1).max(200).default(60),
  /** The largest phase gap allowed above the floor, in degrees; `null` compares no phase. */
  phaseDeg: z.number().min(0.1).max(180).nullable().default(10),
});
export type BodeTolerance = z.infer<typeof BodeTolerance>;

export const DEFAULT_BODE: BodeTolerance = BodeTolerance.parse({});

/**
 * The tolerances of a `periodic` transient (ADR-155 §4). Like the Bode
 * envelope they live in the grading block, which never reaches a student.
 */
export const PeriodicTolerance = z.object({
  /** The time spent high and the time spent low, each relative to the reference's. */
  time: z.number().min(0.001).max(1).default(0.05),
  /** The high and the low level, each as a share of the reference's swing. */
  level: z.number().min(0.001).max(1).default(0.05),
});
export type PeriodicTolerance = z.infer<typeof PeriodicTolerance>;

export const DEFAULT_PERIODIC: PeriodicTolerance = PeriodicTolerance.parse({});

export const Grading = z.object({
  mode: GradingMode.default("manual"),
  /**
   * `simulation`, transient stimuli: a stimulus passes when the normalised
   * RMS distance between the student's and the reference's output voltage is
   * at or under this fraction of the reference's peak-to-peak swing
   * (`grade.ts`).
   */
  tolerance: z.number().min(0.001).max(1).default(0.05),
  /** `simulation`, AC stimuli: the envelope around the reference's Bode plot. */
  bode: BodeTolerance.default(() => BodeTolerance.parse({})),
  /** `simulation`, `periodic` transients: how far the measures may be from the reference's. */
  periodic: PeriodicTolerance.default(() => PeriodicTolerance.parse({})),
  /** `manual`: the criteria, for the teacher's own eyes. */
  rubric: z.string().max(8000).default(""),
});
export type Grading = z.infer<typeof Grading>;

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export const CircuitConfig = z
  .object({
    configVersion: z.literal(CIRCUIT_CONFIG_VERSION),
    prompt: z.string().min(1).max(20_000),
    palette: Palette.default({ kinds: [...DEFAULT_PALETTE], maxComponents: 10 }),
    supplies: Supplies.default({ vcc: null, vee: null }),
    /**
     * `in-` and `out-` are the reference node (SPICE `0`). Off, they are two
     * free nets the student must wire, and a `GND` symbol names node 0.
     */
    commonGround: z.boolean().default(true),
    stimuli: z.array(Stimulus).max(4).default([]),
    /** The teacher's own circuit: the key. Never in `toStudent`; a student receives it only under a shown key (ADR-037). */
    reference: Schematic.nullable().default(null),
    grading: Grading.default(() => Grading.parse({})),
    /** Overlay the reference's output on the student's plot, for the visible stimuli. */
    showExpected: z.boolean().default(false),
    /** N-SEC-07: the budget of the student's Simulate button, per attempt. */
    simulationsPerMinute: z.number().int().min(1).max(30).default(10),
  })
  .refine((c) => c.grading.mode !== "simulation" || c.reference !== null, {
    message: "circuit.simulation_needs_reference",
    path: ["reference"],
  })
  .refine((c) => c.grading.mode !== "simulation" || c.stimuli.length > 0, {
    message: "circuit.simulation_needs_stimulus",
    path: ["stimuli"],
  })
  .refine((c) => !c.showExpected || c.reference !== null, {
    message: "circuit.expected_needs_reference",
    path: ["showExpected"],
  });
export type CircuitConfig = z.infer<typeof CircuitConfig>;

/** A fresh draft: the shape, the defaults, no content (decision D16 — it need not validate). */
export function emptyCircuitConfig(): CircuitConfig {
  return {
    configVersion: CIRCUIT_CONFIG_VERSION,
    prompt: "",
    palette: { kinds: [...DEFAULT_PALETTE], maxComponents: 10 },
    supplies: { vcc: null, vee: null },
    commonGround: true,
    stimuli: [],
    reference: null,
    grading: Grading.parse({}),
    showExpected: false,
    simulationsPerMinute: 10,
  };
}

/** A fresh stimulus with every default spelled out (the editor adds them one by one). */
export function emptyStimulus(overrides: Partial<Stimulus> = {}): Stimulus {
  return {
    name: "",
    source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 },
    sourceOhms: 0,
    load: { kind: "open" },
    analysis: { ...DEFAULT_ANALYSIS },
    points: 1,
    visible: true,
    ...overrides,
  };
}

export function totalStimulusPoints(config: CircuitConfig): number {
  return config.stimuli.reduce((sum, s) => sum + s.points, 0);
}

// ---------------------------------------------------------------------------
// Answer
// ---------------------------------------------------------------------------

export const CircuitAnswer = z.object({
  schematic: Schematic,
});
export type CircuitAnswer = z.infer<typeof CircuitAnswer>;

/**
 * Whether the answer holds something (issue #89): the ONE predicate behind
 * both `isAnswered` hooks, server and client, so the student's list and the
 * teacher's grid can never disagree about it.
 */
export function isCircuitAnswered(answer: CircuitAnswer): boolean {
  return answer.schematic.components.length > 0 || answer.schematic.wires.length > 0;
}

// ---------------------------------------------------------------------------
// Student view
// ---------------------------------------------------------------------------

/** A visible stimulus, as the student sees it: everything but its points weight is needed to simulate it. */
export const StudentStimulus = z.object({
  name: z.string(),
  source: Source,
  sourceOhms: z.number(),
  load: Load,
  analysis: Analysis,
  points: z.number(),
});
export type StudentStimulus = z.infer<typeof StudentStimulus>;

/**
 * What a student receives. Gone: the reference, the hidden stimuli, the
 * tolerance, the rubric, the grading mode.
 */
export const CircuitStudent = z.object({
  prompt: z.string(),
  palette: Palette,
  supplies: Supplies,
  commonGround: z.boolean(),
  visibleStimuli: z.array(StudentStimulus),
  hiddenCount: z.number().int(),
  hiddenPoints: z.number(),
  /** Whether the Simulate button exists: at least one visible stimulus. */
  canSimulate: z.boolean(),
  /** Whether a simulation also returns the reference's output, to overlay. */
  showExpected: z.boolean(),
  simulationsPerMinute: z.number().int(),
});
export type CircuitStudent = z.infer<typeof CircuitStudent>;

// ---------------------------------------------------------------------------
// Solution
// ---------------------------------------------------------------------------

/** The key: the reference schematic alone (ADR-037). */
export const CircuitSolution = z.object({
  reference: Schematic.nullable(),
});
export type CircuitSolution = z.infer<typeof CircuitSolution>;

// ---------------------------------------------------------------------------
// Grading details
// ---------------------------------------------------------------------------

/**
 * One transient's waveforms. It carries no `kind`: every row stored before
 * the AC sweep existed is one of these, and they must keep parsing as is.
 */
export const TranSeries = z.object({
  kind: z.literal("tran").optional(),
  /** Seconds. */
  t: z.array(z.number()),
  vin: z.array(z.number()),
  vout: z.array(z.number()),
  /** Amperes, through the load; zeros for an open load. */
  iout: z.array(z.number()),
});
export type TranSeries = z.infer<typeof TranSeries>;

/** One AC sweep's Bode plot: `v(out)` against the source's EMF. */
export const AcSeries = z.object({
  kind: z.literal("ac"),
  /** Hertz, log-spaced. */
  f: z.array(z.number()),
  /** `20·log10|v(out)|`, floored at {@link DB_FLOOR} so a dead output stays a number. */
  magDb: z.array(z.number()),
  /** Degrees, ngspice's continuous phase (`cph`), unwrapped along the sweep. */
  phaseDeg: z.array(z.number()),
});
export type AcSeries = z.infer<typeof AcSeries>;

/** The magnitude a zero output is written as: JSON has no −∞. */
export const DB_FLOOR = -300;

/** One simulated series set, decimated to at most {@link SERIES_MAX_POINTS} samples when stored. */
export const SeriesSet = z.union([AcSeries, TranSeries]);
export type SeriesSet = z.infer<typeof SeriesSet>;

export const SERIES_MAX_POINTS = 250;

/**
 * What a `periodic` transient measures on a run (ADR-155 §4): volts, hertz,
 * seconds. `high` and `low` are the extremes of `v(out)`; `highS` and `lowS`
 * the mean time spent above and below their middle, per period.
 */
export const PeriodicMeasures = z.object({
  frequencyHz: z.number(),
  high: z.number(),
  low: z.number(),
  highS: z.number(),
  lowS: z.number(),
});
export type PeriodicMeasures = z.infer<typeof PeriodicMeasures>;

/** Why a run has no measures: no swing at all, or not two whole periods in the window. */
export const PeriodicFailure = z.enum(["no_oscillation", "too_few_periods"]);
export type PeriodicFailure = z.infer<typeof PeriodicFailure>;

/** A run's reading: its measures, or why there are none. */
export const PeriodicReading = z.union([PeriodicMeasures, PeriodicFailure]);
export type PeriodicReading = z.infer<typeof PeriodicReading>;

/** Which measures of a `periodic` transient missed their tolerance. */
export const PeriodicQuantity = z.enum(["time", "level"]);
export type PeriodicQuantity = z.infer<typeof PeriodicQuantity>;

/**
 * One reference deck of a Simulate run as the browser receives it (audit
 * L11, ADR-155 §5): its decimated curve and, for a `periodic` stimulus, the
 * measures read on its FULL table (`null` when it has none), since the
 * decimated curve aliases a fast oscillation.
 */
export const ReducedReference = z.object({
  series: SeriesSet,
  periodic: PeriodicMeasures.nullable().optional(),
});
export type ReducedReference = z.infer<typeof ReducedReference>;

export const StimulusDetail = z.object({
  name: z.string(),
  visible: z.boolean(),
  points: z.number(),
  ok: z.boolean(),
  /**
   * Transient: normalised RMS distance to the reference, or for a `periodic`
   * one the worst relative deviation of its measures; `null` when nothing
   * could be compared, and always under AC.
   */
  error: z.number().nullable(),
  /** AC: how the student's Bode plot sat in the reference's envelope (`compareBode`). */
  envelope: z
    .object({
      /** The largest magnitude gap, in dB, measured the way the rule measures it. */
      worstDb: z.number(),
      /** The largest phase gap above the floor, in degrees; `null` when the phase is not compared. */
      worstDeg: z.number().nullable(),
      /** How many frequencies fell outside the envelope. */
      outside: z.number().int(),
    })
    .optional(),
  /**
   * A `periodic` transient: the student's reading (its measures, or why there
   * are none), the reference's measures under the rule that publishes the
   * expected curve, and which measures missed.
   */
  periodic: z
    .object({
      measured: PeriodicReading,
      expected: PeriodicMeasures.nullable(),
      failed: z.array(PeriodicQuantity),
    })
    .optional(),
  /** Machine reason when `ok` is false for a cause other than the distance: `floating_pin`, `spice_failed`… */
  reason: z.string().optional(),
  /** The student's waveforms; `null` when the simulation did not run. */
  series: SeriesSet.nullable(),
  /** The reference's waveforms, for the teacher and — under the policy — the student. */
  expected: SeriesSet.nullable(),
  /** The tail of ngspice's stderr when it failed, for the teacher. */
  log: z.string().max(4000).optional(),
});
export type StimulusDetail = z.infer<typeof StimulusDetail>;

export const CircuitDetails = z.object({
  mode: GradingMode,
  runner: z.enum(["ok", "unavailable", "busy", "error", "none"]),
  /** What the extractor read in the student's schematic. */
  netlist: z.object({
    components: z.number().int(),
    nets: z.number().int(),
    /** Extraction diagnostics: `floating:R1.2`, `unconnected_port:out+`… */
    issues: z.array(z.string()),
  }),
  stimuli: z.array(StimulusDetail),
  earned: z.number(),
  total: z.number(),
  /**
   * Echo of `config.showExpected`: `studentDetails` only ever sees the
   * details, and it has to know whether the reference's curve was published
   * on the visible stimuli before it lets one through (`grade.ts`).
   */
  showExpected: z.boolean().optional(),
  /** Machine reason when `runner !== "ok"` or nothing was graded. */
  reason: z.string().optional(),
});
export type CircuitDetails = z.infer<typeof CircuitDetails>;
