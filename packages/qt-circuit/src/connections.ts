/**
 * A circuit reference written by its CONNECTIONS (ADR-156, #1287): the parts
 * placed on the grid, each net a list of pin names (`R2.1`, `U1.+`, `in+`).
 * The wires are routed here into the stored form, a {@link Schematic} whose
 * wires carry their `points`. Only the MCP server's input takes this form:
 * the stored polylines stay the geometry of record, and nothing routes at
 * grading.
 *
 * A net is drawn as a tree: its two ports first when it has two (a ground
 * rail), else its cheapest pair, pin to pin; then each next member by its
 * cheapest route to a point of the tree drawn so far, with a free end there:
 * the extractor's T-junction, where the figure draws its dot. A route never
 * crosses a body, a terminal or a wire vertex, never runs along another wire,
 * never crosses its own net, and never ends on another net's wire, which
 * would short the two. The routed schematic's nets are then extracted and
 * compared with the request; any difference refuses the write.
 *
 * It runs in the API process, so it is bounded: a net has at most
 * {@link MAX_NET_MEMBERS} members, each choice tries a few nearest
 * candidates, and the whole conversion spends at most {@link SEARCH_BUDGET}
 * units of the grid router's work before it refuses.
 */
import { z } from "zod";

import { cellKey, type Obstacles } from "@quiz/domain/gridRouter";

import { CIRCUIT_LIBRARY } from "./canvas/circuitLibrary.js";
import { labelRect } from "./canvas/figure.js";
import { type PinPoint, pinPosition, portPosition } from "./canvas/geometry.js";
import { blockedCells, routeWith, terminalPoints, type Routed } from "./canvas/router.js";
import { GRID, LIBRARY, PORT_IDS, type PortId } from "./library.js";
import { Dsu, extractNets, pinKey, pinLabel, railKeysOf, type PinRef } from "./netlist.js";
import { MAX_WIRE_VIA, Orientation, Point, SchematicComponent, type Schematic, type Wire, type WireEnd } from "./schema.js";

// ---------------------------------------------------------------------------
// The input
// ---------------------------------------------------------------------------

// Here, not in authoring.ts: authoring.ts imports this module, and the table is used at module load.
/**
 * The eight orientations the schema accepts, each with a plain name and, for
 * six of them, the word `orientation` takes instead of `m`. A test holds this
 * list to the canvas's `ORIENTATIONS`, one for one.
 */
export const ORIENTATION_NAMES: ReadonlyArray<readonly [Orientation, string, string?]> = [
  [[1, 0, 0, 1], "as listed above", "right"],
  [[0, 1, -1, 0], "a quarter turn clockwise", "down"],
  [[-1, 0, 0, -1], "a half turn", "left"],
  [[0, -1, 1, 0], "a quarter turn counter-clockwise", "up"],
  [[-1, 0, 0, 1], "mirrored left-right (an op-amp's output on the left)", "mirror"],
  [[1, 0, 0, -1], "mirrored top-bottom (an op-amp's + on top)", "flip"],
  [[0, 1, 1, 0], "mirrored across the diagonal (x and y swapped)"],
  [[0, -1, -1, 0], "mirrored across the other diagonal"],
];

const NAMED = ORIENTATION_NAMES.flatMap(([m, , short]) => (short === undefined ? [] : [[short, m] as const]));

/** The most members of one net. */
export const MAX_NET_MEMBERS = 12;

/** A part as placed: the stored component without its generated `id` (one given is ignored), turned by `m` or by name. */
const PartInput = SchematicComponent.extend({
  id: z.string().optional(),
  m: Orientation.optional(),
  orientation: z.enum(NAMED.map(([short]) => short) as [string, ...string[]]).optional(),
})
  .strict()
  .refine((p) => p.m === undefined || p.orientation === undefined, { message: "give `m` or `orientation`, not both" });

const Label = z.string().min(1).max(24);

/** The members of a net; their cap, {@link MAX_NET_MEMBERS}, is told in words by `resolveNets` (a union would hide it). */
const Members = z.array(Label).min(2).max(80);

/** One net: its members by pin name, or `{ pins, via }` with waypoints for the branch that reaches a member. */
const NetInput = z.union([
  Members,
  z
    .object({
      pins: Members,
      via: z.record(Label, z.array(Point).min(1).max(8)).optional(),
    })
    .strict(),
]);

export const ConnectionsReference = z
  .object({
    components: z.array(PartInput).max(40),
    connections: z.array(NetInput).min(1).max(40),
  })
  .strict();
export type ConnectionsReference = z.input<typeof ConnectionsReference>;

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

/** One member of a net: its label, its pin, its wire end, where it is and which way a wire leaves it. */
interface Member {
  label: string;
  ref: PinRef;
  end: Extract<WireEnd, { kind: "pin" | "port" }>;
  at: PinPoint;
  /** Waypoints of the branch that reaches it. */
  via: PinPoint[];
}

type Placed = Schematic["components"][number];

/** `{R1.2, R2.1}`: a set of labels in words. */
const setOf = (labels: Iterable<string>): string => `{${[...labels].join(", ")}}`;

const manhattan = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** A member by its label, or the reason it names nothing. */
function resolveLabel(label: string, byName: ReadonlyMap<string, Placed>): Omit<Member, "via"> | string {
  if ((PORT_IDS as readonly string[]).includes(label)) {
    const port = label as PortId;
    return { label, ref: { port }, end: { kind: "port", port }, at: portPosition(port) };
  }
  const dot = label.indexOf(".");
  const name = dot < 0 ? label : label.slice(0, dot);
  const component = byName.get(name);
  if (component === undefined) {
    const names = [...byName.keys()].join(", ") || "none";
    return `\`${label}\`: no component is named ${name} (components: ${names}; ports: ${PORT_IDS.join(", ")})`;
  }
  const pins = LIBRARY[component.kind].pins;
  const listed = pins.map((p) => `${name}.${p.name}`).join(", ");
  const p = dot < 0 ? 0 : pins.findIndex((pin) => pin.name === label.slice(dot + 1));
  if (dot < 0 && pins.length > 1) return `\`${label}\`: name the pin of ${name} (${component.kind}): ${listed}`;
  if (p < 0) return `\`${label}\`: a ${component.kind} has no pin "${label.slice(dot + 1)}"; the pins of ${name} are ${listed}`;
  const at = pinPosition(component, p);
  if (at === null) return `\`${label}\`: no such pin`;
  const ref = { c: component.id, p };
  return { label: `${name}.${pins[p]?.name}`, ref, end: { kind: "pin", ...ref }, at };
}

/** Each net's members, every pin in one net only, or why a connection names nothing. */
function resolveNets(
  connections: z.output<typeof ConnectionsReference>["connections"],
  byName: ReadonlyMap<string, Placed>,
): { nets: Member[][] } | { issues: string[] } {
  const issues: string[] = [];
  const nets: Member[][] = [];
  const netOf = new Map<string, number>();
  for (const [n, raw] of connections.entries()) {
    const labels = Array.isArray(raw) ? raw : raw.pins;
    const via = Array.isArray(raw) ? {} : (raw.via ?? {});
    if (labels.length > MAX_NET_MEMBERS) {
      issues.push(
        `reference.connections.${n}: a net has at most ${MAX_NET_MEMBERS} members: give the ground's parts their own GND symbol rather than one long net, or simplify the circuit`,
      );
      continue;
    }
    const members: Member[] = [];
    for (const label of labels) {
      const resolved = resolveLabel(label, byName);
      if (typeof resolved === "string") {
        issues.push(`reference.connections.${n}: ${resolved}`);
        continue;
      }
      const seen = netOf.get(resolved.label);
      if (seen !== undefined) {
        issues.push(
          seen === n
            ? `reference.connections.${n}: ${resolved.label} is listed twice`
            : `reference.connections.${n}: ${resolved.label} is already in connections.${seen}; a pin is in one net only, so merge the two nets`,
        );
        continue;
      }
      netOf.set(resolved.label, n);
      const waypoints = via[label] ?? via[resolved.label] ?? [];
      members.push({ ...resolved, via: waypoints.map(([x, y]) => ({ x, y, d: -1 as const })) });
    }
    const named = new Set([...labels, ...members.map((m) => m.label)]);
    for (const key of Object.keys(via)) {
      if (!named.has(key)) issues.push(`reference.connections.${n}.via: ${key} is not a member of this net`);
    }
    nets.push(members);
  }
  const wires = nets.reduce((sum, m) => sum + Math.max(0, m.length - 1), 0);
  if (wires > 80) issues.push(`reference.connections: ${wires} wires, at most 80`);
  return issues.length > 0 ? { issues } : { nets };
}

// ---------------------------------------------------------------------------
// The board: what every route so far occupies
// ---------------------------------------------------------------------------

/** How much worse a free end is on a point where another branch already ends (a four-way node), or on a pin. */
const ON_END = 8;
const ON_TERMINAL = 12;
/** The pairs a net's first wire tries, the members each round tries, the tree points each member tries: nearest first. */
const FIRST_PAIRS = 3;
const MEMBER_CHOICES = 3;
const CANDIDATES = 6;
/**
 * The router's work one conversion may spend in all its searches, in node
 * expansions (each search's window charged up front): the guide's circuits
 * spend 2 000 to 10 000; the whole budget is about a tenth of a second on a
 * workstation, a second on a loaded CI runner.
 */
export const SEARCH_BUDGET = 250_000;

/** The conversion spent its budget. */
class TooLarge extends Error {}

/** The cells a polyline covers (grid steps), each with the orientation bit of its segment (1 horizontal, 2 vertical). */
function cellsOf(points: ReadonlyArray<readonly [number, number]>): Array<{ key: string; x: number; y: number; bit: number; vertex: boolean }> {
  const cells: Array<{ key: string; x: number; y: number; bit: number; vertex: boolean }> = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const [ax, ay] = points[i] as readonly [number, number];
    const [bx, by] = points[i + 1] as readonly [number, number];
    const bit = ay === by ? 1 : 2;
    const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / GRID;
    for (let k = 0; k <= steps; k += 1) {
      const x = ax / GRID + Math.sign(bx - ax) * k;
      const y = ay / GRID + Math.sign(by - ay) * k;
      cells.push({ key: cellKey(x, y), x, y, bit, vertex: k === 0 || k === steps });
    }
  }
  return cells;
}

/** The grid cells a rectangle in canvas units covers. */
function cellsUnder(r: { x0: number; y0: number; x1: number; y1: number }): string[] {
  const cells: string[] = [];
  for (let gx = Math.ceil(r.x0 / GRID); gx * GRID <= r.x1; gx += 1) {
    for (let gy = Math.ceil(r.y0 / GRID); gy * GRID <= r.y1; gy += 1) cells.push(cellKey(gx, gy));
  }
  return cells;
}

const gridKey = (p: { x: number; y: number }): string => cellKey(p.x / GRID, p.y / GRID);

/**
 * What the routes drawn so far leave to the next one, as the grid router's
 * obstacles: one cost model, the router's, for every choice made here.
 */
class Board {
  /** Bodies, terminals and every wire vertex drawn: no route passes through them. */
  private readonly fixed: Set<string>;
  private readonly labels: Set<string>;
  /** Every cell a wire covers, by orientation: a route may cross it, never run along it. */
  private readonly forbidden = new Map<string, number>();
  /** Crossing a wire costs the router's overlap; in `soft`, stepping through a label too. */
  private readonly crossing = new Map<string, number>();
  private readonly soft = new Map<string, number>();
  /** The net of the wire through a cell; −1 where two nets cross. */
  readonly owner = new Map<string, number>();
  /** Where wires end (a pin, a port or a T). */
  readonly ends = new Set<string>();
  /** Pins and ports, by grid cell. */
  readonly terminals: Set<string>;
  /** The node expansions left. */
  readonly budget: { left: number };

  constructor(components: readonly Placed[], budget: number) {
    this.budget = { left: budget };
    this.fixed = blockedCells(components);
    this.terminals = new Set([...terminalPoints(components), ...PORT_IDS.map((p) => portPosition(p))].map(gridKey));
    this.labels = new Set(
      components.flatMap((c) => {
        const r = labelRect(c, CIRCUIT_LIBRARY);
        return r === null ? [] : cellsUnder(r);
      }),
    );
    for (const key of this.labels) this.soft.set(key, 3);
  }

  /** The obstacles of a route of net `net`: its own wires block it (but at its goal); `strict`, the labels too. */
  obstacles(net: number, strict: boolean): Obstacles {
    const { fixed, labels, owner } = this;
    return {
      blocked: { has: (key) => fixed.has(key) || (strict && labels.has(key)) || owner.get(key) === net },
      used: strict ? this.crossing : this.soft,
      forbidden: this.forbidden,
    };
  }

  /** Whether a waypoint may be passed through: not on a part, a terminal or any wire. */
  free(p: PinPoint, strict: boolean): boolean {
    const key = gridKey(p);
    return !this.fixed.has(key) && !this.owner.has(key) && !(strict && this.labels.has(key));
  }

  /** The route through `ends`, on this board's budget; the conversion stops when it is gone. */
  route(ends: readonly PinPoint[], obstacles: Obstacles): Routed {
    const routed = routeWith(ends, obstacles, CIRCUIT_LIBRARY, this.budget);
    if (this.budget.left < 0) throw new TooLarge();
    return routed;
  }

  /** Records a routed polyline of net `net`. */
  occupy(points: ReadonlyArray<readonly [number, number]>, net: number): void {
    for (const cell of cellsOf(points)) {
      this.forbidden.set(cell.key, (this.forbidden.get(cell.key) ?? 0) | cell.bit);
      for (const used of [this.crossing, this.soft]) used.set(cell.key, (used.get(cell.key) ?? 0) | (3 - cell.bit));
      const owner = this.owner.get(cell.key);
      this.owner.set(cell.key, owner === undefined || owner === net ? net : -1);
      if (cell.vertex) this.fixed.add(cell.key);
    }
    for (const p of [points[0], points[points.length - 1]]) {
      if (p !== undefined) this.ends.add(cellKey(p[0] / GRID, p[1] / GRID));
    }
  }
}

// ---------------------------------------------------------------------------
// Routing one net
// ---------------------------------------------------------------------------

/** A routed branch: its polyline, its far end, and what it cost. */
interface Branch {
  points: Array<[number, number]>;
  b: WireEnd;
  cost: number;
}

/** A point of the tree a branch may end on, with what ending there costs beyond the route. */
interface Target {
  at: PinPoint;
  end: WireEnd;
  penalty: number;
}

/**
 * The cheapest route from `from` through its waypoints to one of the
 * nearest `targets`, around the labels when one exists, else through them;
 * `null` when there is none.
 */
function cheapest(board: Board, net: number, from: PinPoint, via: readonly PinPoint[], targets: readonly Target[]): Branch | null {
  const anchor = via[via.length - 1] ?? from;
  const nearest = [...targets]
    .sort((p, q) => manhattan(anchor, p.at) + p.penalty - (manhattan(anchor, q.at) + q.penalty))
    .slice(0, CANDIDATES);
  for (const strict of [true, false]) {
    if (!via.every((v) => board.free(v, strict))) continue;
    const obstacles = board.obstacles(net, strict);
    let best: Branch | null = null;
    for (const target of nearest) {
      const routed = board.route([from, ...via, target.at], obstacles);
      if (!routed.found) continue;
      const cost = routed.cost + target.penalty;
      if (best === null || cost < best.cost) best = { points: routed.points, b: target.end, cost };
    }
    if (best !== null) return best;
  }
  return null;
}

/** The points of the tree drawn so far a branch may land on: its own net's only, never a terminal but as a last resort. */
function treeTargets(board: Board, net: number, tree: readonly Member[], wires: readonly Wire[]): Target[] {
  const targets = new Map<string, Target>();
  for (const wire of wires) {
    for (const cell of cellsOf(wire.points)) {
      if (targets.has(cell.key) || board.terminals.has(cell.key) || board.owner.get(cell.key) !== net) continue;
      const x = cell.x * GRID;
      const y = cell.y * GRID;
      targets.set(cell.key, { at: { x, y, d: -1 }, end: { kind: "free", x, y }, penalty: board.ends.has(cell.key) ? ON_END : 0 });
    }
  }
  // A member's own pin, the last resort: a dot on a pin.
  for (const member of tree) {
    const key = gridKey(member.at);
    if (!targets.has(key)) targets.set(key, { at: member.at, end: member.end, penalty: ON_TERMINAL });
  }
  return [...targets.values()];
}

/** The waypoints of the wire from `a` to `b`: `a`'s, then `b`'s walked backward. */
const pairVia = (a: Member, b: Member): PinPoint[] => [...a.via, ...[...b.via].reverse()];

/**
 * The waypoints stored with a wire: the corners of its route, so that the
 * editor, which re-routes every wire on each committed edit, draws it again
 * as it was drawn here while no part moves. A route of more corners than the
 * schema keeps falls back to the author's own waypoints.
 */
function viaOf(points: ReadonlyArray<readonly [number, number]>, hints: readonly PinPoint[]): Wire["via"] {
  const corners = points.slice(1, -1);
  return corners.length <= MAX_WIRE_VIA ? corners.map(([x, y]) => ({ x, y })) : hints.map(({ x, y }) => ({ x, y }));
}

/** Indices sorted by a key, ties in their order: the nearest first. */
const nearestFirst = <T>(items: readonly T[], key: (item: T) => number): T[] =>
  items
    .map((item, i) => ({ item, i, k: key(item) }))
    .sort((p, q) => p.k - q.k || p.i - q.i)
    .map(({ item }) => item);

/**
 * The net's first wire: between its two ports when it has two (a rail), else
 * the cheapest of its nearest pairs, then the farther ones only if none of
 * those can be drawn.
 */
function firstWire(board: Board, net: number, members: readonly Member[]): { pair: [Member, Member]; branch: Branch } | null {
  const ports = members.filter((m) => m.end.kind === "port");
  const pairs: Array<[Member, Member]> =
    ports.length >= 2
      ? [[ports[0] as Member, ports[1] as Member]]
      : nearestFirst(
          members.flatMap((a, i) => members.slice(i + 1).map((b): [Member, Member] => [a, b])),
          ([a, b]) => manhattan(a.at, b.at),
        );
  let best: { pair: [Member, Member]; branch: Branch } | null = null;
  for (const [k, [a, b]] of pairs.entries()) {
    if (k >= FIRST_PAIRS && best !== null) break;
    const branch = cheapest(board, net, a.at, pairVia(a, b), [{ at: b.at, end: b.end, penalty: 0 }]);
    if (branch !== null && (best === null || branch.cost < best.branch.cost)) best = { pair: [a, b], branch };
  }
  return best;
}

/**
 * The net's wires, or why one of its members cannot be reached. A tree grown
 * by its cheapest branch each time: of the nearest members not yet drawn,
 * the one whose route to the tree costs least joins next.
 */
function routeNet(board: Board, net: number, members: readonly Member[], nextId: () => string): Wire[] | string {
  const unreachable = (m: Member | undefined): string =>
    `net ${setOf(members.map((x) => x.label))}: no route reaches ${m?.label ?? "its members"} without crossing a part, running along another wire or touching another net; move a part, or give a \`via\` for ${m?.label ?? "one member"}`;
  const first = firstWire(board, net, members);
  if (first === null) return unreachable(members.find((m) => m.end.kind === "port") ?? members[1]);
  const [a, b] = first.pair;
  const wires: Wire[] = [{ id: nextId(), a: a.end, b: first.branch.b, via: viaOf(first.branch.points, pairVia(a, b)), points: first.branch.points }];
  board.occupy(first.branch.points, net);
  const tree = [a, b];
  const rest = members.filter((m) => m !== a && m !== b);
  while (rest.length > 0) {
    const targets = treeTargets(board, net, tree, wires);
    const ranked = nearestFirst(rest, (m) => Math.min(...targets.map((t) => manhattan(m.at, t.at))));
    let pick: { member: Member; branch: Branch } | null = null;
    for (const [k, member] of ranked.entries()) {
      if (k >= MEMBER_CHOICES && pick !== null) break;
      const branch = cheapest(board, net, member.at, member.via, targets);
      if (branch !== null && (pick === null || branch.cost < pick.branch.cost)) pick = { member, branch };
    }
    if (pick === null) return unreachable(ranked[0]);
    const { member, branch } = pick;
    rest.splice(rest.indexOf(member), 1);
    wires.push({ id: nextId(), a: member.end, b: branch.b, via: viaOf(branch.points, member.via), points: branch.points });
    board.occupy(branch.points, net);
    tree.push(member);
  }
  return wires;
}

// ---------------------------------------------------------------------------
// The check: the drawing's nets against the request
// ---------------------------------------------------------------------------

/**
 * The differences between the requested nets and the drawn ones, one line
 * each; empty when they are the same partition of the pins. The requested
 * nets are joined as the extractor joins its rails (`railKeysOf`): every GND
 * symbol, and `in-` with `out-` under a common ground, are one net, as are
 * the VCC and the VEE symbols.
 */
function netDifferences(schematic: Schematic, requested: readonly (readonly PinRef[])[], commonGround: boolean): string[] {
  const asked = new Dsu();
  for (const net of requested) for (const ref of net) asked.union(pinKey(net[0] as PinRef), pinKey(ref));
  for (const keys of railKeysOf(schematic, commonGround).values()) for (const key of keys) asked.union(keys[0] as string, key);

  const { netOfPin } = extractNets(schematic, { commonGround });
  const askedNets = new Map<string, string[]>();
  for (const key of netOfPin.keys()) {
    const root = asked.find(key);
    askedNets.set(root, [...(askedNets.get(root) ?? []), key]);
  }
  const labelOf = new Map([...netOfPin.values()].flatMap((net) => net.pins.map((ref) => [pinKey(ref), pinLabel(ref, schematic)] as const)));
  const labelsOf = (keys: readonly string[]): string => setOf(keys.map((key) => labelOf.get(key) ?? key));
  const lines = new Set<string>();
  for (const keys of askedNets.values()) {
    const drawn = [...new Set(keys.map((key) => netOfPin.get(key)))];
    if (drawn.length === 1 && drawn[0]?.pins.length === keys.length) continue;
    lines.add(`asked ${labelsOf(keys)}, drawn ${drawn.map((net) => labelsOf((net?.pins ?? []).map(pinKey))).join(" + ")}`);
  }
  return [...lines];
}

// ---------------------------------------------------------------------------
// The conversion
// ---------------------------------------------------------------------------

/**
 * The stored reference built from its connections, or the reasons it cannot
 * be, in words a model can act on: parse, resolve the pin names, route, then
 * check the drawn nets. Pure, deterministic and bounded by `budget`, units
 * of the grid router's work ({@link SEARCH_BUDGET} unless a test says);
 * `stats.spent` receives what it spent.
 */
export function fromConnections(
  input: unknown,
  commonGround: boolean,
  budget: number = SEARCH_BUDGET,
  stats?: { spent: number },
): { schematic: Schematic } | { issues: string[] } {
  if (input !== null && typeof input === "object" && "wires" in input) {
    return { issues: ["reference: give either `wires` (the stored form) or `connections`, not both"] };
  }
  const parsed = ConnectionsReference.safeParse(input);
  if (!parsed.success) {
    return { issues: parsed.error.issues.map((i) => `reference.${i.path.join(".")}: ${i.message}`) };
  }
  const components: Placed[] = parsed.data.components.map((c, k) => ({
    id: `c${k + 1}`,
    kind: c.kind,
    x: c.x,
    y: c.y,
    m: c.m ?? NAMED.find(([short]) => short === c.orientation)?.[1] ?? [1, 0, 0, 1],
    name: c.name,
    value: c.value,
  }));
  const byName = new Map<string, Placed>();
  for (const c of components) {
    if (byName.has(c.name)) return { issues: [`reference.components: two components are named ${c.name}`] };
    byName.set(c.name, c);
  }
  const resolved = resolveNets(parsed.data.connections, byName);
  if ("issues" in resolved) return resolved;

  const board = new Board(components, budget);
  let counter = 0;
  const nextId = (): string => `w${(counter += 1)}`;
  const wires: Wire[] = [];
  try {
    for (const [n, members] of resolved.nets.entries()) {
      const routed = routeNet(board, n, members, nextId);
      if (typeof routed === "string") return { issues: [`reference.connections.${n}: ${routed}`] };
      wires.push(...routed);
    }
  } catch (error) {
    if (!(error instanceof TooLarge)) throw error;
    return { issues: ["reference.connections: the circuit is too large to draw: place the parts closer, or simplify it"] };
  } finally {
    if (stats !== undefined) stats.spent = Math.min(budget, budget - board.budget.left);
  }

  const schematic: Schematic = { components, wires };
  const differences = netDifferences(schematic, resolved.nets.map((net) => net.map((m) => m.ref)), commonGround);
  if (differences.length === 0) return { schematic };
  return {
    issues: differences.map(
      (d) => `reference.connections: the drawing does not connect what was asked: ${d}; move the parts apart or give a \`via\``,
    ),
  };
}

/** The config with its reference converted, or the conversion's issues; any other config unchanged. */
export function normalizeCircuitConfig(raw: unknown): { config: unknown } | { issues: readonly string[] } {
  if (raw === null || typeof raw !== "object") return { config: raw };
  const record = raw as Record<string, unknown>;
  const reference = record.reference;
  if (reference === null || typeof reference !== "object" || !("connections" in reference)) return { config: raw };
  const built = fromConnections(reference, typeof record.commonGround === "boolean" ? record.commonGround : true);
  return "issues" in built ? built : { config: { ...record, reference: built.schematic } };
}
