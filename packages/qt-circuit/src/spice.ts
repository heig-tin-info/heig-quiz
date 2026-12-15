/**
 * The SPICE emitter and the ngspice output parser.
 *
 * The netlist is NEVER stored and never travels from a browser: it is built
 * here, server-side, from the stored schematic and the teacher's stimulus
 * (invariant 14). A student can therefore not smuggle a `.include`, a
 * `.model` of their own or a `shell` line into the deck — the only thing they
 * control is which symbols sit on which nets, and the names they chose are
 * sanitized on the way out.
 *
 * The recipe below is not theoretical: every element line, every model card
 * and the control block are the ones `src/spice.int.test.ts` runs through a
 * real ngspice 42, and `src/test/rc-lowpass.cir` is a deck verified by hand.
 * Change one of them and run that suite.
 */
import {
  LIBRARY,
  parseValue,
  type ComponentKind,
  type PinSpec,
} from "./library.js";
import { extractNets, pinKey, type NetlistIssue } from "./netlist.js";
import {
  DB_FLOOR,
  SERIES_MAX_POINTS,
  biasOf,
  drivesNothing,
  type AcAnalysis,
  type AcSeries,
  type Load,
  type Schematic,
  type SchematicComponent,
  type SeriesSet,
  type Source,
  type Stimulus,
  type Supplies,
  type TranAnalysis,
  type TranSeries,
} from "./schema.js";

/** What the teacher wraps around the box: the rails, and how the two sides reference each other. */
export interface Harness {
  supplies: Supplies;
  commonGround: boolean;
}

/**
 * The op-amp rails when the teacher declared none.
 *
 * An ideal op-amp still has to saturate somewhere or a comparator question
 * has no answer, so a config with no supplies gets the textbook ±15 V. One
 * declared rail pulls the other to 0 V, which is the single-supply case.
 */
const DEFAULT_OPAMP_RAIL = 15;

/**
 * Anything left "open", an open load or the input of a `none` source
 * (ADR-155 §3), is a very large resistor: ngspice has no floating node, and
 * 1 TΩ draws nothing.
 */
const OPEN_OHMS = 1e12;

/** The fixed names of the harness; a student designator may never take one. */
const RESERVED_NAMES = ["Vin", "Rin", "Rinn", "Rs", "Rload", "Cload", "Vmeas", "Vcc", "Vee"] as const;

/**
 * The SPICE element letter per kind.
 *
 * It is the library `prefix` everywhere but the op-amp: `U1` is what the
 * student reads on the canvas, while the device is an instance of the
 * generated `opamp_ideal` subcircuit, so its element letter is `X`.
 */
const SPICE_PREFIX: Readonly<Record<ComponentKind, string>> = {
  R: "R",
  C: "C",
  L: "L",
  D: "D",
  DS: "D",
  DZ: "D",
  NPN: "Q",
  PNP: "Q",
  NMOS: "M",
  PMOS: "M",
  NMOSD: "M",
  PMOSD: "M",
  OPAMP: "X",
  GND: "",
  VCC: "",
  VEE: "",
};

// ---------------------------------------------------------------------------
// Numbers and names
// ---------------------------------------------------------------------------

/**
 * A value as SPICE must read it: a plain number in exponent notation.
 *
 * NEVER the student's text. SPICE reads `1M` as one MILLI, so `formatValue`'s
 * engineering notation — which a first-year student writes and reads
 * correctly — would silently become a millionth of the intended resistance.
 */
export function spiceNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (value === 0) return "0";
  // `100 * 1e-9` is `1.0000000000000001e-7` in binary floating point, and a
  // deck a teacher reads should not say that. Twelve significant digits keep
  // every value the schema accepts and drop the noise.
  return Number(value.toPrecision(12)).toExponential();
}

/** The value of a component, in SI units; an unusable one falls back to the library default. */
function componentValue(component: SchematicComponent): number {
  const parsed = parseValue(component.value);
  if (parsed !== null) return parsed;
  // The value is already reported as `missing_value` / `invalid_value`; the
  // deck stays runnable so the teacher sees a plot beside the diagnostic
  // rather than a wall of ngspice errors.
  return parseValue(LIBRARY[component.kind].defaultValue) ?? 1;
}

/**
 * The element name of a placed component.
 *
 * The first letter is always the element letter SPICE expects, so no
 * designator can turn a resistor into something else: `R1` stays `R1`,
 * `Rload` stays `Rload`, and `foo` on a resistor becomes `Rfoo`. Everything
 * outside `[A-Za-z0-9_]` is dropped, and a collision — including one with a
 * harness name — takes a numeric suffix.
 */
export function elementName(kind: ComponentKind, designator: string, used: Set<string>): string {
  const prefix = SPICE_PREFIX[kind];
  const clean = designator.replace(/[^A-Za-z0-9_]/g, "");
  const tail = clean.startsWith(prefix) ? clean.slice(prefix.length) : clean;
  const base = `${prefix}${tail}` === prefix ? `${prefix}1` : `${prefix}${tail}`;
  let name = base;
  let n = 1;
  while (used.has(name.toLowerCase())) {
    n += 1;
    name = `${base}${n}`;
  }
  used.add(name.toLowerCase());
  return name;
}

// ---------------------------------------------------------------------------
// The harness lines
// ---------------------------------------------------------------------------

/** The SPICE transient spec of a source, `SIN(...)` / `PULSE(...)` / `PWL(...)` / `DC v`. */
export function sourceSpec(source: Source): string {
  const n = spiceNumber;
  switch (source.kind) {
    case "none":
      // Computed with the other harness lines but never written: a `none`
      // stimulus gets `Rin` instead of `Vin` (`buildNetlist`).
      return "DC 0";
    case "dc":
      return `DC ${n(source.volts)}`;
    case "sine":
      return `SIN(${n(source.offset)} ${n(source.amplitude)} ${n(source.frequencyHz)})`;
    case "pulse": {
      const period = 1 / source.frequencyHz;
      return `PULSE(${n(source.low)} ${n(source.high)} 0 1n 1n ${n(source.dutyCycle * period)} ${n(period)})`;
    }
    case "step": {
      const at = source.atMs / 1000;
      // Two points at t = 0 would be a non-increasing PWL table, which
      // ngspice refuses; a step at t = 0 is simply the edge on its own.
      if (at <= 0) return `PWL(0 ${n(source.from)} 1e-9 ${n(source.to)})`;
      return `PWL(0 ${n(source.from)} ${n(at)} ${n(source.from)} ${n(at + 1e-9)} ${n(source.to)})`;
    }
    default: {
      // Every kind is handled: a new one is a compile error here.
      const unhandled: never = source;
      void unhandled;
      return "DC 0";
    }
  }
}

/**
 * The source of an AC sweep: its DC bias, and a unit small-signal amplitude.
 *
 * With `AC 1` on the EMF, `v(out)` IS the transfer — the source resistance
 * and the load included — so no division is needed after the run. Only a
 * `dc` source is valid under AC (`circuit.ac_needs_dc_source`); anything else
 * reaching here is a draft, biased at 0 V so the deck stays runnable.
 */
export function acSourceSpec(source: Source): string {
  return `DC ${spiceNumber(biasOf(source))} AC 1`;
}

/** The load between `out` and the measuring source: `Rload` or `Cload`. */
function loadLine(load: Load): string {
  switch (load.kind) {
    case "open":
      return `Rload out outl ${spiceNumber(OPEN_OHMS)}`;
    case "resistor":
      return `Rload out outl ${spiceNumber(load.ohms)}`;
    case "capacitor":
      return `Cload out outl ${spiceNumber(load.farads)}`;
    default:
      return `Rload out outl ${spiceNumber(OPEN_OHMS)}`;
  }
}

/** `.tran step stop skip`: `points` samples are kept between `skip` and `stop`. */
export function tranLine(analysis: TranAnalysis): string {
  const stop = analysis.stopMs / 1000;
  const skip = analysis.skipMs / 1000;
  const step = (stop - skip) / analysis.points;
  return `.tran ${spiceNumber(step)} ${spiceNumber(stop)} ${spiceNumber(skip)}`;
}

/**
 * `.ac dec n fstart fstop`: log-spaced, so the student's run and the
 * reference's, built from the same analysis, land on the SAME frequencies —
 * the envelope compares them point for point, with no resampling.
 */
export function acLine(analysis: AcAnalysis): string {
  return `.ac dec ${analysis.pointsPerDecade} ${spiceNumber(analysis.fStartHz)} ${spiceNumber(analysis.fStopHz)}`;
}

/** The rails an op-amp saturates at, with the ±15 V fallback of {@link DEFAULT_OPAMP_RAIL}. */
export function opampRails(supplies: Supplies): { vcc: number; vee: number } {
  if (supplies.vcc === null && supplies.vee === null) {
    return { vcc: DEFAULT_OPAMP_RAIL, vee: -DEFAULT_OPAMP_RAIL };
  }
  return { vcc: supplies.vcc ?? 0, vee: supplies.vee ?? 0 };
}

/**
 * The control block, verbatim from the verified fixture.
 *
 * `wr_vecnames` prints the header line the parser keys on, `wr_singlescale`
 * collapses the scale to one `time` column, and `linearize` resamples the
 * variable-step transient onto the `.tran` step so two runs of two different
 * circuits come back on comparable grids.
 */
const CONTROL_BLOCK = [
  ".control",
  "set wr_vecnames",
  "set wr_singlescale",
  "run",
  "linearize v(in) v(out) i(Vmeas)",
  "wrdata /dev/stdout v(in) v(out) i(Vmeas)",
  ".endc",
  ".end",
];

/**
 * The control block of an AC sweep, verified on ngspice 42 like the other.
 *
 * `linearize` is transient-only and the grid is already the `.ac` one, so it
 * is gone. The table holds the MAGNITUDE, not dB: `db()` of a node that is
 * exactly 0 V — an output wired to nothing — is an ngspice error that prints
 * no table at all, while `mag()` prints 0 and the parser floors it. The phase
 * is `cph`, ngspice's continuous phase, unwrapped along the sweep: an
 * inverting amplifier reads 180° throughout instead of jumping at ±180°.
 */
const AC_CONTROL_BLOCK = [
  ".control",
  "set wr_vecnames",
  "set wr_singlescale",
  "run",
  "let vmag = mag(v(out))",
  "let vph = cph(v(out)) * 180 / pi",
  "wrdata /dev/stdout vmag vph",
  ".endc",
  ".end",
];

// ---------------------------------------------------------------------------
// buildNetlist
// ---------------------------------------------------------------------------

/** A model card and the name the element lines refer to it by. */
interface Model {
  name: string;
  card: string;
}

/** What an emitter needs to know about one placed component. */
interface EmitContext {
  component: SchematicComponent;
  /** The sanitized element name, from {@link elementName}. */
  name: string;
  /** The net of pin `i`, in the library's ELECTRICAL pin order. */
  at: (i: number) => string;
  rails: { vcc: number; vee: number };
}

/** One component's element line and, when it needs one, its model card. */
interface Emitted {
  line: string;
  model?: Model;
}

type Emitter = (context: EmitContext) => Emitted;

/** R, C, L: two nodes and the value. */
const passive: Emitter = ({ component, name, at }) => ({
  line: `${name} ${at(0)} ${at(1)} ${spiceNumber(componentValue(component))}`,
});

/** Anode, cathode, and a model card shared by every instance of the kind. */
const diode =
  (model: Model): Emitter =>
  ({ name, at }) => ({ line: `${name} ${at(0)} ${at(1)} ${model.name}`, model });

/** Collector, base, emitter. */
const bjt =
  (model: Model): Emitter =>
  ({ name, at }) => ({ line: `${name} ${at(0)} ${at(1)} ${at(2)} ${model.name}`, model });

/**
 * Drain, gate, source — and the bulk tied to the source: a discrete MOSFET is
 * built that way and the student has no fourth pin to wire it with.
 */
const mosfet =
  (model: Model): Emitter =>
  ({ name, at }) => ({ line: `${name} ${at(0)} ${at(1)} ${at(2)} ${at(2)} ${model.name}`, model });

/** A zener's breakdown voltage is per instance, so is its model card. */
const zener: Emitter = ({ component, name, at }) => {
  const modelName = `DZ_${name}`;
  return {
    line: `${name} ${at(0)} ${at(1)} ${modelName}`,
    model: {
      name: modelName,
      card: `.model ${modelName} D(IS=1e-14 BV=${spiceNumber(componentValue(component))} IBV=1e-3)`,
    },
  };
};

/** The subcircuit every op-amp of a deck instantiates (ADR-155 §1). */
const OPAMP_MODEL = "opamp_ideal";

/**
 * The ideal op-amp, as one subcircuit per deck (ADR-155 §1, amending ADR-019
 * §4). A rail-clamped transfer with the 100 µV knee of ADR-019 (an open-loop
 * gain of 150 000 with ±15 V rails), then three things it needs to switch
 * and to oscillate, each measured on ngspice 42:
 *
 * - a pole of 0.1 ns behind the clamp (1 Ω, 100 pF, then a unity buffer),
 *   which turns a regenerative switch (a Schmitt trigger, a monostable) into
 *   a finite event the step control resolves instead of an abort;
 * - a leak past the rails: beyond ±100 V of input the output still moves,
 *   by 1 mV per 100 V, so the Jacobian is never exactly flat;
 * - a kick of 1 mV on the input for 1 ns at t = 0, which seeds an oscillator
 *   that would otherwise sit on its unstable operating point forever. It is
 *   the same in every deck, so a run stays deterministic, and a stable
 *   circuit keeps it as a few nanovolts. In AC the PWL has no AC part.
 *
 * Its names are local to the subcircuit, so no designator can collide with
 * them; the rails are the question's, so one card serves every instance.
 */
function opampCard(rails: { vcc: number; vee: number }): string {
  const n = spiceNumber;
  return [
    `.subckt ${OPAMP_MODEL} inm inp out`,
    "Vkick kick 0 PWL(0 0 5e-10 1e-3 1e-9 0)",
    `Eamp x 0 TABLE {V(inp,inm)+V(kick)} = (-100, ${n(rails.vee - 1e-3)}) (-1e-4, ${n(rails.vee)}) (1e-4, ${n(rails.vcc)}) (100, ${n(rails.vcc + 1e-3)})`,
    "Rpole x y 1",
    "Cpole y 0 1e-10",
    "Eout out 0 y 0 1",
    `.ends ${OPAMP_MODEL}`,
  ].join("\n");
}

/** Inverting input, non-inverting input, output: the library's electrical order. */
const opamp: Emitter = ({ name, at, rails }) => ({
  line: `${name} ${at(0)} ${at(1)} ${at(2)} ${OPAMP_MODEL}`,
  model: { name: OPAMP_MODEL, card: opampCard(rails) },
});

/**
 * How each kind becomes SPICE, with its shared model card where it has one;
 * `null` for the terminals, which name a net and emit no element. Kept here
 * and not in `library.ts`: the library is imported by the canvas and must not
 * learn SPICE.
 */
const EMITTERS: Readonly<Record<ComponentKind, Emitter | null>> = {
  R: passive,
  C: passive,
  L: passive,
  D: diode({ name: "DSI", card: ".model DSI D(IS=1e-14 N=1)" }),
  DS: diode({ name: "DSCH", card: ".model DSCH D(IS=1e-8 N=1.05)" }),
  DZ: zener,
  NPN: bjt({ name: "QNPN", card: ".model QNPN NPN(BF=100)" }),
  PNP: bjt({ name: "QPNP", card: ".model QPNP PNP(BF=100)" }),
  NMOS: mosfet({ name: "NMOSE", card: ".model NMOSE NMOS(LEVEL=1 VTO=1 KP=1e-3)" }),
  PMOS: mosfet({ name: "PMOSE", card: ".model PMOSE PMOS(LEVEL=1 VTO=-1 KP=1e-3)" }),
  NMOSD: mosfet({ name: "NMOSD", card: ".model NMOSD NMOS(LEVEL=1 VTO=-1 KP=1e-3)" }),
  PMOSD: mosfet({ name: "PMOSD", card: ".model PMOSD PMOS(LEVEL=1 VTO=1 KP=1e-3)" }),
  OPAMP: opamp,
  GND: null,
  VCC: null,
  VEE: null,
};

interface Devices {
  elements: string[];
  models: string[];
  issues: NetlistIssue[];
}

/** The device lines and the model cards of a schematic: the part no stimulus changes. */
function emitDevices(schematic: Schematic, harness: Harness, inputFree: boolean): Devices {
  const netlist = extractNets(schematic, {
    commonGround: harness.commonGround,
    supplies: harness.supplies,
    inputFree,
  });

  const netOf = (componentId: string, pin: number): string =>
    netlist.netOfPin.get(pinKey({ c: componentId, p: pin }))?.name ?? "0";

  const used = new Set<string>(RESERVED_NAMES.map((n) => n.toLowerCase()));
  const elements: string[] = [];
  const models = new Map<string, string>();
  const rails = opampRails(harness.supplies);

  for (const component of schematic.components) {
    const emit = EMITTERS[component.kind];
    if (emit === null) continue;
    const name = elementName(component.kind, component.name, used);
    // The pins come out of the library in ELECTRICAL order, which is exactly
    // the order SPICE wants (anode/cathode, collector/base/emitter…).
    const nets = LIBRARY[component.kind].pins.map((_pin: PinSpec, i: number) => netOf(component.id, i));
    const { line, model } = emit({ component, name, at: (i) => nets[i] ?? "0", rails });
    if (model !== undefined) models.set(model.name, model.card);
    elements.push(line);
  }

  return {
    elements,
    models: [...models.keys()].sort().map((k) => models.get(k) ?? ""),
    issues: netlist.issues,
  };
}

/** The title line plus one comment per extraction issue: a deck says what is wrong with it. */
function header(issues: readonly NetlistIssue[]): string[] {
  return [
    "* quiz circuit",
    ...issues.map((issue) => `* issue: ${issue.code} ${issue.ref}`.trimEnd()),
  ];
}

/**
 * A complete ngspice deck for one schematic under one stimulus.
 *
 * It ALWAYS returns text, even when the schematic is broken: the grader owns
 * the verdict, and a deck that ngspice refuses is a more useful diagnostic
 * for the teacher than a missing file. The extraction issues travel beside
 * the text and are also written into the deck as comments, so a netlist
 * copied out of a grading panel says what was wrong with it.
 */
export function buildNetlist(
  schematic: Schematic,
  stimulus: Stimulus,
  harness: Harness,
): { text: string; issues: NetlistIssue[] } {
  // A `none` source drives nothing, so a free input is no issue (ADR-155 §3).
  const free = drivesNothing(stimulus);
  const devices = emitDevices(schematic, harness, free);
  const lines: string[] = [...header(devices.issues), ...devices.elements, ...devices.models];

  if (harness.supplies.vcc !== null) lines.push(`Vcc vcc 0 DC ${spiceNumber(harness.supplies.vcc)}`);
  if (harness.supplies.vee !== null) lines.push(`Vee vee 0 DC ${spiceNumber(harness.supplies.vee)}`);

  const inRef = harness.commonGround ? "0" : "inn";
  const outRef = harness.commonGround ? "0" : "outn";
  const analysis = analysisDeck(stimulus.analysis.kind, stimulus.analysis, stimulus.source);
  const spec = analysis.source;
  if (free) {
    // No source: the input is tied to its reference through 1 TΩ, and, with
    // no common ground, that reference to node 0 too, so neither floats.
    lines.push(`Rin in ${inRef} ${spiceNumber(OPEN_OHMS)}`);
    if (!harness.commonGround) lines.push(`Rinn ${inRef} 0 ${spiceNumber(OPEN_OHMS)}`);
  } else if (stimulus.sourceOhms > 0) {
    lines.push(`Vin src ${inRef} ${spec}`);
    lines.push(`Rs src in ${spiceNumber(stimulus.sourceOhms)}`);
  } else {
    lines.push(`Vin in ${inRef} ${spec}`);
  }

  lines.push(loadLine(stimulus.load));
  // A 0 V source in series with the load: `i(Vmeas)` is the load current,
  // which is the only current the student's plot ever shows.
  lines.push(`Vmeas outl ${outRef} 0`);

  lines.push(analysis.line, ...analysis.control);

  return { text: `${lines.join("\n")}\n`, issues: devices.issues };
}

// ---------------------------------------------------------------------------
// Parsing ngspice's batch output
// ---------------------------------------------------------------------------

/** The four columns a transient's `wrdata` prints, lowercased: the header the parser keys on. */
export const OUTPUT_COLUMNS: readonly string[] = ["time", "v(in)", "v(out)", "i(vmeas)"];

/** The three columns of an AC sweep's `wrdata`, per {@link AC_CONTROL_BLOCK}. */
export const AC_OUTPUT_COLUMNS: readonly string[] = ["frequency", "vmag", "vph"];

const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * Reads a `wrdata` table out of `ngspice -b`'s stdout, one array per column.
 *
 * Batch mode prints a banner, the operating point and assorted notes around
 * the table, so the reader looks for the `wr_vecnames` header line and then
 * takes every following line that is as many numbers. `null` when there is no
 * header or no row at all — which is how a failed run is recognised, since
 * ngspice may exit 0 after refusing a deck.
 */
function readTable(stdout: string, columns: readonly string[]): number[][] | null {
  const lines = stdout.split("\n");
  let start = -1;
  for (const [index, line] of lines.entries()) {
    const tokens = line.trim().split(/\s+/);
    if (tokens.length !== columns.length) continue;
    if (tokens.every((t, i) => t.toLowerCase() === columns[i])) {
      start = index + 1;
      break;
    }
  }
  if (start < 0) return null;

  const table: number[][] = columns.map(() => []);
  let rows = 0;
  for (let i = start; i < lines.length; i += 1) {
    const raw = lines[i];
    if (raw === undefined) break;
    const trimmed = raw.trim();
    if (trimmed === "") continue;
    const tokens = trimmed.split(/\s+/);
    if (tokens.length !== columns.length || !tokens.every((tok) => NUMBER_RE.test(tok))) {
      if (rows > 0) break;
      continue;
    }
    tokens.forEach((tok, c) => table[c]?.push(Number(tok)));
    rows += 1;
  }
  return rows === 0 ? null : table;
}

/** A magnitude in dB, floored at {@link DB_FLOOR}: a dead output is very low, not −∞. */
const toDb = (magnitude: number): number =>
  magnitude > 0 ? Math.max(DB_FLOOR, 20 * Math.log10(magnitude)) : DB_FLOOR;

// ---------------------------------------------------------------------------
// One entry per analysis kind
// ---------------------------------------------------------------------------

/** What each analysis kind is made of, and what its run prints. */
interface AnalysisTypes {
  tran: { analysis: TranAnalysis; series: TranSeries };
  ac: { analysis: AcAnalysis; series: AcSeries };
}
export type AnalysisKind = keyof AnalysisTypes;
export type SeriesOf<K extends AnalysisKind> = AnalysisTypes[K]["series"];
type AnalysisOf<K extends AnalysisKind> = AnalysisTypes[K]["analysis"];

/**
 * Everything that differs between a transient and an AC sweep, in one place:
 * how the source is driven, the analysis line, the control block, the
 * header its table prints, and how that table becomes a series set.
 */
interface AnalysisSpec<K extends AnalysisKind> {
  source: (source: Source) => string;
  line: (analysis: AnalysisOf<K>) => string;
  control: readonly string[];
  columns: readonly string[];
  toSeries: (table: number[][]) => SeriesOf<K>;
}

const ANALYSES: { [K in AnalysisKind]: AnalysisSpec<K> } = {
  tran: {
    source: sourceSpec,
    line: tranLine,
    control: CONTROL_BLOCK,
    columns: OUTPUT_COLUMNS,
    toSeries: ([t = [], vin = [], vout = [], iout = []]) => ({ t, vin, vout, iout }),
  },
  ac: {
    source: acSourceSpec,
    line: acLine,
    control: AC_CONTROL_BLOCK,
    columns: AC_OUTPUT_COLUMNS,
    toSeries: ([f = [], magnitude = [], phaseDeg = []]) => ({
      kind: "ac",
      f,
      magDb: magnitude.map(toDb),
      phaseDeg,
    }),
  },
};

/** The harness lines an analysis contributes to a deck: the source spec, the analysis line, the control block. */
function analysisDeck<K extends AnalysisKind>(
  kind: K,
  analysis: AnalysisOf<K>,
  source: Source,
): { source: string; line: string; control: readonly string[] } {
  const spec: AnalysisSpec<K> = ANALYSES[kind];
  return { source: spec.source(source), line: spec.line(analysis), control: spec.control };
}

/**
 * The series set of one run — a transient's waveforms or an AC sweep's Bode
 * plot — read with the header of the analysis its deck was built with.
 */
export function parseSpiceOutput<K extends AnalysisKind>(stdout: string, kind: K): SeriesOf<K> | null {
  const spec: AnalysisSpec<K> = ANALYSES[kind];
  const table = readTable(stdout, spec.columns);
  return table === null ? null : spec.toSeries(table);
}

/**
 * Keeps at most `max` samples, first and last among them.
 *
 * A 2000-point transient is stored in `gradings.details` and sent to a
 * browser; the plot cannot show more than a few hundred points anyway, and
 * the row must stay small enough to be read back with the grading. A sweep
 * is log-spaced, so the same even pick keeps it log-spaced.
 */
export function decimate<S extends SeriesSet>(series: S, max: number = SERIES_MAX_POINTS): S {
  const columns = Object.values(series).filter((v): v is number[] => Array.isArray(v));
  const n = columns[0]?.length ?? 0;
  if (n <= max || max < 2) return series;
  const kept = Array.from({ length: max }, (_v, k) => Math.round((k * (n - 1)) / (max - 1)));
  // Every array is a column of the same table; `kind`, when there is one, is copied.
  return Object.fromEntries(
    Object.entries(series).map(([key, v]) => [key, Array.isArray(v) ? kept.map((i) => (v[i] as number | undefined) ?? 0) : v]),
  ) as S;
}
