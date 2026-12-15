/**
 * What a model writing a `circuit` config through the MCP server needs beside
 * the JSON Schema (ADR-022, #1287): the pin geometry of every part and the
 * connection rules, GENERATED from the library and the canvas geometry so the
 * guide cannot drift from what the extractor reads; and, after each write,
 * the reference's nets in pin names with what is wrong in its wiring.
 *
 * A reference whose wire ends miss the pins by 20 units extracts as another
 * circuit and validates all the same; the report is what makes that visible.
 */
import type { DrawingItem } from "@quiz/docexport";
import type { AuthoringAid, AuthoringPreview, AuthoringReport } from "@quiz/core/server";

import { CIRCUIT_LIBRARY } from "./canvas/circuitLibrary.js";
import { figureSizeMm, schematicFigure } from "./canvas/figure.js";
import { pinPosition } from "./canvas/geometry.js";
import { BOX, COMPONENT_KINDS, GRID, LIBRARY, MAJOR, PORT_IDS, PORTS, type ComponentKind } from "./library.js";
import { drawingLint } from "./lint.js";
import { measureCircuit } from "./measure.js";
import { extractNets, pinLabel, pinLocation, wireEndMisses, type Netlist, type NetlistIssue, type Point2 } from "./netlist.js";
import { CircuitConfig, isInputFree, type Orientation, type Palette, type Schematic } from "./schema.js";
import { MAX_NET_MEMBERS, ORIENTATION_NAMES, normalizeCircuitConfig, type ConnectionsReference } from "./connections.js";
import { opampRails } from "./spice.js";

// ---------------------------------------------------------------------------
// The generated rules
// ---------------------------------------------------------------------------

/** A direction as a model reads it on screen, where y grows downward. */
const DIRECTION = ["right", "down", "left", "up"] as const;

const xy = (p: Point2): string => `(${p.x},${p.y})`;

/** `0 "1" (-40,0) left · 1 "2" (40,0) right`: a kind's pins in index order, at `m`. */
function pinList(kind: ComponentKind, m: Orientation): string {
  return LIBRARY[kind].pins
    .flatMap((pin, index) => {
      const at = pinPosition({ kind, x: 0, y: 0, m }, index);
      return at === null || at.d === -1 ? [] : [`${index} "${pin.name}" ${xy(at)} ${DIRECTION[at.d]}`];
    })
    .join(" · ");
}

/** The kinds sharing one geometry, listed together: `R, L: …`. */
function pinTable(): string[] {
  const groups = new Map<string, ComponentKind[]>();
  for (const kind of COMPONENT_KINDS) {
    const line = `${pinList(kind, [1, 0, 0, 1])}; body [${LIBRARY[kind].body.join(",")}]`;
    groups.set(line, [...(groups.get(line) ?? []), kind]);
  }
  return [...groups].map(([line, kinds]) => `${kinds.join(", ")}: ${line}`);
}

const rails = opampRails({ vcc: null, vee: null });

/**
 * A 5 kHz Butterworth Sallen-Key low-pass written by its connections: the
 * guide's example, which a test converts and reads back net for net.
 */
export const CONNECTIONS_EXAMPLE: ConnectionsReference = {
  components: [
    { name: "R1", kind: "R", x: 160, y: 100, value: "3.183k" },
    { name: "R2", kind: "R", x: 300, y: 100, value: "3.183k" },
    { name: "C1", kind: "C", x: 400, y: 40, value: "10n" },
    { name: "C2", kind: "C", x: 360, y: 200, orientation: "down", value: "10n" },
    { name: "U1", kind: "OPAMP", x: 480, y: 120, orientation: "flip" },
    { name: "RA", kind: "R", x: 440, y: 300, orientation: "down", value: "10k" },
    { name: "RB", kind: "R", x: 520, y: 220, value: "5.858k" },
  ],
  connections: [
    ["in-", "out-", "C2.2", "RA.2"],
    ["in+", "R1.1"],
    ["R1.2", "R2.1", "C1.1"],
    ["R2.2", "C2.1", "U1.+"],
    ["U1.-", "RA.1", "RB.1"],
    ["U1.out", "RB.2", "C1.2", "out+"],
  ],
};

/** The rules the guide appends, one paragraph each, generated at load. */
export const CIRCUIT_AUTHORING_RULES: readonly string[] = [
  "Write the `reference` by its CONNECTIONS (recommended): `{ components: [{ name, kind, x, y, orientation, value }], connections: [[\"R1.2\", \"R2.1\", \"C1.1\"], …] }`. " +
    "A component carries no `id` (generated) and is turned by `orientation` (`right`, the default, `down`, `left`, `up`, `flip`, `mirror`, see Orientation) or by `m`. " +
    `A connection is one NET, every member it joins (2 to ${MAX_NET_MEMBERS}): a pin by designator and pin name (\`R2.1\`, \`U1.+\`, \`U1.out\`, \`D1.A\`, \`Q1.B\`), a port by its name (\`in+\`, \`in-\`, \`out+\`, \`out-\`), a one-pin terminal by its designator alone (\`G1\`). A pin is in one net at most; a pin in none floats. ` +
    "The server routes the wires (each net a tree with a junction dot at every T, around the bodies and labels, never along another wire), checks that the drawn nets are exactly the ones asked, and stores the ordinary form with `wires` and `points`, which get_question returns; each wire keeps its corners as `via`, so the editor redraws it unchanged until the teacher moves one of its parts. " +
    "The placement makes the drawing: " +
    "(1) the signal flows left to right, `in+` and `out+` on y = 100; " +
    "(2) an op-amp's feedback parts sit above or below it, never across its inputs; " +
    "(3) the ground is a rail on y = 400, one net holding `in-` and `out-` and the grounded pins straight above it (or a GND symbol under a part); " +
    "(4) leave a free grid line (40 or more) between parallel parts and keep each label clear of wires (it stands above a horizontal part, right of a vertical one). " +
    "To steer a route write the net as `{ \"pins\": [...], \"via\": { \"C1.2\": [[560, 40]] } }`: the wire that reaches C1.2 passes through those grid points. A refusal names the net and the member: move a part or add a `via`. " +
    `A 5 kHz Sallen-Key low-pass: ${JSON.stringify(CONNECTIONS_EXAMPLE)}`,
  `Reference geometry (generated from the part library). Canvas units, y grows DOWNWARD. Grid ${GRID}: every component (x, y) and every wire point is a multiple of ${GRID}. ` +
    `The box is ${BOX.width} × ${BOX.height}; its ports: ${PORT_IDS.map((p) => `${p} ${xy(PORTS[p])}`).join(", ")}. ` +
    "With `commonGround` (the default) in- and out- are ground, net `0`. A stored component is `{ id: \"c1\", kind, x, y, m, name, value }`; its `name` (R1, C2, U1) is the designator the connections and the report use.",
  "Pins of each kind, in index order, as `index \"name\" (x,y) direction` relative to the component's (x, y) with `m = [1,0,0,1]`, then the body `[x, y, width, height]` that wires route around. " +
    "Pin positions DIFFER by kind (a capacitor's sit at ±20, a resistor's at ±40): read them here, never assume them.\n" +
    pinTable().join("\n"),
  `GND, VCC and VEE are terminals: one pin at their (x, y); each instance names the net \`0\`, \`vcc\` or \`vee\` wherever it stands, and none counts against \`palette.maxComponents\`. The op-amp is ideal: its output is a very high gain times V(+) − V(−), saturating at the supplies (VCC/VEE when set, else ${rails.vee} V and +${rails.vcc} V); no slew rate, no bandwidth limit. Negative feedback goes to its pin 0 \`-\`.`,
  "Orientation: `m = [a, b, c, d]` maps a local pin offset (x, y) to (a·x + c·y, b·x + d·y), added to the component's (x, y); the pin's direction turns the same way. " +
    "A two-pin part lies horizontal with `[1,0,0,1]`, pin 0 on the left, and vertical with `[0,1,-1,0]`, pin 0 on top. The eight allowed `m`, with the `orientation` naming six of them and the pins they give an op-amp:\n" +
    ORIENTATION_NAMES.map(([m, name, short]) => `[${m.join(",")}] ${short === undefined ? "" : `\`${short}\` `}${name}: ${pinList("OPAMP", m)}`).join("\n"),
  "The stored form, which get_question returns and a write may also send: `wires` instead of `connections`, each `{ id: \"w1\", a, b, via: [], points: [[x,y], …] }`, an end being `{ kind: \"pin\", c: \"c3\", p: 1 }`, `{ kind: \"port\", port: \"in+\" }` or `{ kind: \"free\", x, y }` (an end on another wire). " +
    "`points` is the geometry of record, horizontal and vertical segments on the grid: its FIRST point must sit exactly where `a` is and its LAST exactly where `b` is, else `dangling_wire`. " +
    "Connectivity is read from `points` alone: a pin or a port joins a wire only when it sits exactly on one of the wire's two END points (a wire passing over a pin does not touch it); " +
    "a wire whose end lies anywhere on another wire joins it (a T-junction); two wires that merely cross do not connect; two pins on one point connect. " +
    "Every pin of a part must share its net with another pin or a port, else `floating_pin`.",
  "After create_question or update_question, read `keyReport`: its `lines` are the reference's nets by pin name (`n2: R2.2, C2.1, U1.+`; `0` is ground, `in` and `out` the nets of in+ and out+) and its `issues` what is wrong in its wiring (`floating_pin C1.1 at (380,40)`, `dangling_wire w3: …`). " +
    "Compare the nets with the circuit you meant, and fix the reference until they match and no issue is left before telling the teacher it is done. An issue starting `palette:` means the student's palette cannot rebuild the reference.",
  "Check before publishing, in this order: (1) create_question (or update_question) with `publish: false`; (2) read `keyReport` and fix the nets; " +
    "(3) preview_reference: it draws the reference and lists `lint`, the drawing's warnings (a label crossed by a wire, parts on each other, nets crossing, a crossing beside a junction dot, a wire over a pin); move parts or add a `via` and update again until `lint` is empty and the image looks clean; " +
    "(4) simulate_reference: it measures the reference under every stimulus (an `ac` sweep's gain, −3 dB frequencies and slopes; a `tran` run's minimum, maximum, final value and mean, and an oscillation's frequency and time high and low as a `periodic` grading measures them) and plots it; compare with what the teacher asked (a cutoff, a gain, a time constant, a frequency) and fix the values; " +
    "(5) only then update_question with `publish: true`.",
];

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

/** `a (C1.1) is at (400,40) but points start at (380,40)`, per end that misses. */
function wireMisses(schematic: Schematic, wireId: string): string {
  const wire = schematic.wires.find((w) => w.id === wireId);
  if (wire === undefined) return "";
  return wireEndMisses(wire, schematic)
    .map(({ side, at, point }) => {
      if (at === null) return `${side} names no pin`;
      const end = wire[side];
      const named = end.kind === "pin" ? ` (${pinLabel(end, schematic)})` : end.kind === "port" ? ` (${end.port})` : "";
      return `${side}${named} is at ${xy(at)} but points ${side === "a" ? "start" : "end"} at ${xy(point)}`;
    })
    .join("; ");
}

/** What the report reads beside the netlist: the schematic, and the palette when the config has a valid one. */
interface ReportContext {
  schematic: Schematic;
  netlist: Netlist;
  palette: Palette | undefined;
}

/**
 * One issue in words: `floating_pin C1.1 at (400,40)`. What the palette
 * cannot rebuild is prefixed `palette:`: it is about the question's settings,
 * not the reference's worth.
 */
function issueLine(issue: NetlistIssue, { schematic, netlist, palette }: ReportContext): string {
  const head = `${issue.code} ${issue.ref}`.trim();
  switch (issue.code) {
    case "floating_pin": {
      // A component name holds no dot: `C1.1` is the component `C1`, its pin `1`.
      const dot = issue.ref.indexOf(".");
      const component = schematic.components.find((c) => c.name === issue.ref.slice(0, dot));
      const pin = component && LIBRARY[component.kind].pins.find((p) => p.name === issue.ref.slice(dot + 1));
      if (component === undefined || pin === undefined) return head;
      return `${head} at ${xy(pinLocation(component, pin))}: no other pin, port or wire end reaches it`;
    }
    case "dangling_wire": {
      const misses = wireMisses(schematic, issue.ref);
      return misses === "" ? head : `${head}: ${misses}`;
    }
    case "kind_not_allowed": {
      const kind = schematic.components.find((c) => c.name === issue.ref)?.kind;
      return kind !== undefined && palette?.kinds.includes(kind) === false
        ? `palette: ${head}: ${kind} is not in palette.kinds, so a student cannot place it`
        : `${head}: its supply is null in \`supplies\``;
    }
    case "too_many_components":
      return `palette: ${head} (the reference has ${netlist.counted} parts, palette.maxComponents is ${palette?.maxComponents})`;
    default:
      return head;
  }
}

/** A RAW config's reference, when the schema accepts it, and whether its harness grounds both negative ports. */
function rawReference(raw: unknown): { record: Record<string, unknown>; schematic: Schematic; commonGround: boolean } | null {
  const record = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const reference = CircuitConfig.shape.reference.safeParse(record.reference);
  if (!reference.success || reference.data === null) return null;
  const commonGround = CircuitConfig.shape.commonGround.safeParse(record.commonGround).data ?? true;
  return { record, schematic: reference.data, commonGround };
}

/**
 * The reference read back: one line per net (`n2: R2.2, C2.1, U1.+`, named
 * as the extractor names them), then its issues in words. `null` when the
 * config holds no reference the schema accepts: its own issues say why.
 */
export function circuitAuthoringReport(raw: unknown): AuthoringReport | null {
  const read = rawReference(raw);
  if (read === null) return null;
  const { record, schematic, commonGround } = read;
  // The settings the extraction reads, each with its default when absent; a malformed palette is not checked.
  const supplies = CircuitConfig.shape.supplies.safeParse(record.supplies).data ?? { vcc: null, vee: null };
  const palette = CircuitConfig.shape.palette.safeParse(record.palette).data;
  // A free input is no issue when every visible stimulus drives nothing, as the grader reads it (ADR-155 §3).
  const stimuli = CircuitConfig.shape.stimuli.safeParse(record.stimuli).data ?? [];
  const inputFree = isInputFree(stimuli.filter((s) => s.visible));
  const netlist = extractNets(schematic, { commonGround, supplies, inputFree, ...(palette === undefined ? {} : { palette }) });
  const context: ReportContext = { schematic, netlist, palette };
  return {
    lines: netlist.nets.map((net) => `${net.name}: ${net.pins.map((p) => pinLabel(p, schematic)).join(", ")}`),
    issues: netlist.issues.map((issue) => issueLine(issue, context)),
  };
}

// ---------------------------------------------------------------------------
// The preview and the simulation (ADR-156 §4–§5)
// ---------------------------------------------------------------------------

/** The coordinates of the major grid lines, around the box: what a model reads to move a part. */
function coordinateItems(): DrawingItem[] {
  const step = GRID * MAJOR;
  const label = (x: number, y: number, text: string, anchor: "middle" | "end"): DrawingItem => ({
    kind: "text",
    x,
    y,
    text,
    anchor,
    baseline: "middle",
    size: 9,
    fill: "grey",
  });
  const items: DrawingItem[] = [];
  for (let x = 0; x <= BOX.width; x += step) items.push(label(x, -GRID / 2, String(x), "middle"));
  // Left of the ports' discs.
  for (let y = step; y <= BOX.height; y += step) items.push(label(-7, y, String(y), "end"));
  return items;
}

/**
 * The reference as the paper copy draws it (`schematicFigure`, its grid on),
 * the major grid lines numbered around the box, and the drawing's lint.
 */
export function circuitPreview(raw: unknown): AuthoringPreview | null {
  const read = rawReference(raw);
  if (read === null) return null;
  const figure = schematicFigure(read.schematic, CIRCUIT_LIBRARY, { grid: true });
  // One more cell on the left, for the rows' numbers.
  const [x, y, w, h] = figure.viewBox;
  return {
    figure: {
      drawing: { viewBox: [x - GRID, y, w + GRID, h], items: [...figure.items, ...coordinateItems()] },
      widthMm: (figureSizeMm(CIRCUIT_LIBRARY).width * (w + GRID)) / w,
    },
    lint: drawingLint(read.schematic, read.commonGround),
  };
}

export const circuitAuthoring: AuthoringAid = {
  rules: CIRCUIT_AUTHORING_RULES,
  report: circuitAuthoringReport,
  normalize: normalizeCircuitConfig,
  preview: circuitPreview,
  simulation: {
    answer: (config) => {
      const { reference } = config as CircuitConfig;
      return reference === null ? null : { schematic: reference };
    },
    measure: (config, outcome) => measureCircuit(config as CircuitConfig, outcome),
  },
};
