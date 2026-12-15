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
import type { AuthoringAid, AuthoringReport } from "@quiz/core/server";

import { pinPosition } from "./canvas/geometry.js";
import { BOX, COMPONENT_KINDS, GRID, LIBRARY, PORT_IDS, PORTS, type ComponentKind } from "./library.js";
import { extractNets, pinLocation, wireEndMisses, type Netlist, type NetlistIssue, type PinRef, type Point2 } from "./netlist.js";
import { CircuitConfig, type Orientation, type Palette, type Schematic } from "./schema.js";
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

/**
 * The eight orientations the schema accepts, each with a plain name. A test
 * holds this list to the canvas's `ORIENTATIONS`, one for one; the pin
 * positions printed beside each name are computed, never written.
 */
export const ORIENTATION_NAMES: ReadonlyArray<readonly [Orientation, string]> = [
  [[1, 0, 0, 1], "as listed above"],
  [[0, 1, -1, 0], "a quarter turn clockwise"],
  [[-1, 0, 0, -1], "a half turn"],
  [[0, -1, 1, 0], "a quarter turn counter-clockwise"],
  [[-1, 0, 0, 1], "mirrored left-right (an op-amp's output on the left)"],
  [[1, 0, 0, -1], "mirrored top-bottom (an op-amp's + on top)"],
  [[0, 1, 1, 0], "mirrored across the diagonal (x and y swapped)"],
  [[0, -1, -1, 0], "mirrored across the other diagonal"],
];

const rails = opampRails({ vcc: null, vee: null });

/** The rules the guide appends, one paragraph each, generated at load. */
export const CIRCUIT_AUTHORING_RULES: readonly string[] = [
  `Reference geometry (generated from the part library). Canvas units, y grows DOWNWARD. Grid ${GRID}: every component (x, y) and every wire point is a multiple of ${GRID}. ` +
    `The box is ${BOX.width} × ${BOX.height}; its ports: ${PORT_IDS.map((p) => `${p} ${xy(PORTS[p])}`).join(", ")}. ` +
    "With `commonGround` (the default) in- and out- are ground, net `0`. A component is `{ id: \"c1\", kind, x, y, m, name, value }`; its `name` (R1, C2, U1) is the designator the report uses.",
  "Pins of each kind, in index order, as `index \"name\" (x,y) direction` relative to the component's (x, y) with `m = [1,0,0,1]`, then the body `[x, y, width, height]` that wires route around. " +
    "Pin positions DIFFER by kind (a capacitor's sit at ±20, a resistor's at ±40): read them here, never assume them.\n" +
    pinTable().join("\n"),
  `GND, VCC and VEE are terminals: one pin at their (x, y); each instance names the net \`0\`, \`vcc\` or \`vee\` wherever it stands, and none counts against \`palette.maxComponents\`. The op-amp is ideal: its output is a very high gain times V(+) − V(−), saturating at the supplies (VCC/VEE when set, else ${rails.vee} V and +${rails.vcc} V); no slew rate, no bandwidth limit. Negative feedback goes to its pin 0 \`-\`.`,
  "Orientation: `m = [a, b, c, d]` maps a local pin offset (x, y) to (a·x + c·y, b·x + d·y), added to the component's (x, y); the pin's direction turns the same way. " +
    "A two-pin part lies horizontal with `[1,0,0,1]`, pin 0 on the left, and vertical with `[0,1,-1,0]`, pin 0 on top. The eight allowed `m`, with the pins they give an op-amp:\n" +
    ORIENTATION_NAMES.map(([m, name]) => `[${m.join(",")}] ${name}: ${pinList("OPAMP", m)}`).join("\n"),
  "Wires: `{ id: \"w1\", a, b, via: [], points: [[x,y], …] }`, an end being `{ kind: \"pin\", c: \"c3\", p: 1 }`, `{ kind: \"port\", port: \"in+\" }` or `{ kind: \"free\", x, y }` (an end on another wire). " +
    "`points` is the geometry of record, horizontal and vertical segments on the grid: its FIRST point must sit exactly where `a` is and its LAST exactly where `b` is, else `dangling_wire`. " +
    "Connectivity is read from `points` alone: a pin or a port joins a wire only when it sits exactly on one of the wire's two END points (a wire passing over a pin does not touch it); " +
    "a wire whose end lies anywhere on another wire joins it (a T-junction); two wires that merely cross do not connect; two pins on one point connect. " +
    "Every pin of a part must share its net with another pin or a port, else `floating_pin`.",
  "After create_question or update_question, read `keyReport`: its `lines` are the reference's nets by pin name (`n2: R2.2, C2.1, U1.+`; `0` is ground, `in` and `out` the nets of in+ and out+) and its `issues` what is wrong in its wiring (`floating_pin C1.1 at (380,40)`, `dangling_wire w3: …`). " +
    "Compare the nets with the circuit you meant, and fix the reference until they match and no issue is left before telling the teacher it is done. An issue starting `palette:` means the student's palette cannot rebuild the reference.",
];

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

/** `R2.2`, `U1.+`, `in+`: a pin by its designator and library name, a port by its id. */
function pinLabel(ref: PinRef, schematic: Schematic): string {
  if ("port" in ref) return ref.port;
  const component = schematic.components.find((c) => c.id === ref.c);
  if (component === undefined) return `${ref.c}.${ref.p}`;
  return `${component.name}.${LIBRARY[component.kind].pins[ref.p]?.name ?? ref.p}`;
}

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

/**
 * The reference read back: one line per net (`n2: R2.2, C2.1, U1.+`, named
 * as the extractor names them), then its issues in words. `null` when the
 * config holds no reference the schema accepts: its own issues say why.
 */
export function circuitAuthoringReport(raw: unknown): AuthoringReport | null {
  const record = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const reference = CircuitConfig.shape.reference.safeParse(record.reference);
  if (!reference.success || reference.data === null) return null;
  const schematic = reference.data;
  // The settings the extraction reads, each with its default when absent; a malformed palette is not checked.
  const commonGround = CircuitConfig.shape.commonGround.safeParse(record.commonGround).data ?? true;
  const supplies = CircuitConfig.shape.supplies.safeParse(record.supplies).data ?? { vcc: null, vee: null };
  const palette = CircuitConfig.shape.palette.safeParse(record.palette).data;
  const netlist = extractNets(schematic, { commonGround, supplies, ...(palette === undefined ? {} : { palette }) });
  const context: ReportContext = { schematic, netlist, palette };
  return {
    lines: netlist.nets.map((net) => `${net.name}: ${net.pins.map((p) => pinLabel(p, schematic)).join(", ")}`),
    issues: netlist.issues.map((issue) => issueLine(issue, context)),
  };
}

export const circuitAuthoring: AuthoringAid = {
  rules: CIRCUIT_AUTHORING_RULES,
  report: circuitAuthoringReport,
};
