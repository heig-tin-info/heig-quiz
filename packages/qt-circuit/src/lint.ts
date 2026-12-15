/**
 * The drawing's lint (ADR-156 §4): what makes a schematic look amateur and
 * read wrong, as plain lines a model acts on by moving a part or steering a
 * route. Warnings only: nothing is refused because of them, and none of
 * them changes a net.
 *
 * Generic over the geometry, never over a circuit: the bodies of the part
 * library (`rectOf`), the labels where the figure prints them (`labelRect`),
 * the wires' polylines as the figure draws them, and the junction dots of
 * the router.
 */
import { CIRCUIT_LIBRARY } from "./canvas/circuitLibrary.js";
import { labelRect } from "./canvas/figure.js";
import { overlaps, rectOf, type Rect } from "./canvas/geometry.js";
import { endsAt, junctionPoints, withRoutes } from "./canvas/router.js";
import { GRID, LIBRARY } from "./library.js";
import { extractNets, liesOnPolyline, pinLabel, pinLocation } from "./netlist.js";
import type { Schematic } from "./schema.js";

type P = readonly [number, number];

/** How many places a line names before it says how many more. */
const LISTED = 6;

const xy = (p: P): string => `(${p[0]},${p[1]})`;

/** `a, b, c and 2 more`. */
function listed(items: readonly string[]): string {
  const shown = items.slice(0, LISTED).join(", ");
  return items.length > LISTED ? `${shown} and ${items.length - LISTED} more` : shown;
}

/** `r` shrunk by `d` on each side: a wire along an edge, or a part touching it, does not cross it. */
const inset = (r: Rect, d: number): Rect => ({ x0: r.x0 + d, y0: r.y0 + d, x1: r.x1 - d, y1: r.y1 - d });

/**
 * The room a label needs from another one, in canvas units, the half-unit
 * insets of both included: two labels a unit apart read as one word
 * (`R1 1kR2 2k`).
 */
const LABEL_ROOM = 4;

/** `r` grown by `d` on its left and right. */
const widened = (r: Rect, d: number): Rect => ({ ...r, x0: r.x0 - d, x1: r.x1 + d });

/** Whether two rectangles share an area, not only an edge: `overlaps` on both, half a unit in. */
const onEachOther = (a: Rect | null, b: Rect | null): boolean => a !== null && b !== null && overlaps(inset(a, 0.5), inset(b, 0.5));

/** Whether the segment `a`–`b` runs through `r` over a positive length (Liang–Barsky clipping). */
export function crossesRect(a: P, b: P, r: Rect): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [-dx, a[0] - r.x0],
    [dx, r.x1 - a[0]],
    [-dy, a[1] - r.y0],
    [dy, r.y1 - a[1]],
  ] as const) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 >= t1) return false;
  }
  return true;
}

/** Where two segments meet at one point, ends included; `null` when they do not, or run along each other. */
function meeting(a: P, b: P, c: P, d: P): P | null {
  const r = [b[0] - a[0], b[1] - a[1]] as const;
  const s = [d[0] - c[0], d[1] - c[1]] as const;
  const denominator = r[0] * s[1] - r[1] * s[0];
  if (denominator === 0) return null;
  const qp = [c[0] - a[0], c[1] - a[1]] as const;
  const u = (qp[0] * s[1] - qp[1] * s[0]) / denominator;
  const v = (qp[0] * r[1] - qp[1] * r[0]) / denominator;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  return [Math.round(a[0] + u * r[0]), Math.round(a[1] + u * r[1])];
}

interface Line {
  id: string;
  /** Its net's name (`n2`, `out`), or the wire's own id when its net reaches no pin. */
  net: string;
  points: readonly P[];
}

const segments = (points: readonly P[]): [P, P][] => points.slice(1).map((b, i) => [points[i]!, b]);
const isEnd = (p: P, line: Line): boolean => endsAt(line.points, p[0], p[1]);
const chebyshev = (p: P, q: P): number => Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]));

/** Where two wires cross: a point on both that ends neither (an end on a wire is a T, a connection). */
function crossings(a: Line, b: Line): P[] {
  const found: P[] = [];
  for (const [p, q] of segments(a.points)) {
    for (const [r, s] of segments(b.points)) {
      const at = meeting(p, q, r, s);
      if (at !== null && !isEnd(at, a) && !isEnd(at, b) && !found.some((f) => f[0] === at[0] && f[1] === at[1])) found.push(at);
    }
  }
  return found;
}

/**
 * The drawing's warnings, one line each, every one saying what to move;
 * empty when the drawing has none. `schematic` is drawn as the figure draws
 * it: a wire stored without points is routed as the editor would.
 */
export function drawingLint(schematic: Schematic, commonGround: boolean): string[] {
  const routed = schematic.wires.some((w) => w.points.length < 2) ? withRoutes(schematic, CIRCUIT_LIBRARY) : schematic;
  const { netOfWire } = extractNets(routed, { commonGround });
  const lines: Line[] = routed.wires.map((w) => ({ id: w.id, net: netOfWire.get(w.id)?.name ?? w.id, points: w.points }));
  const parts = routed.components.map((c) => ({ c, body: rectOf(c, CIRCUIT_LIBRARY), label: labelRect(c, CIRCUIT_LIBRARY) }));
  const out: string[] = [];

  // A wire through a label or a body.
  for (const { c, body, label } of parts) {
    const through = (r: Rect) => lines.filter((l) => segments(l.points).some(([a, b]) => crossesRect(a, b, r))).map((l) => l.id);
    const overLabel = label === null ? [] : through(inset(label, 0.5));
    if (overLabel.length > 0) {
      out.push(`label: the label of ${c.name} is crossed by ${listed(overLabel)}; move ${c.name}, or steer the wire with a \`via\``);
    }
    const overBody = through(inset(body, 1));
    if (overBody.length > 0) out.push(`body: ${listed(overBody)} runs through the body of ${c.name}; move ${c.name}, or route around it with a \`via\``);
  }

  // Two parts on each other: their bodies, or a body or a label over another part's label.
  for (const [i, p] of parts.entries()) {
    for (const q of parts.slice(i + 1)) {
      const pairs: [string, Rect | null, string, Rect | null][] = [
        ["body", p.body, "body", q.body],
        ["body", p.body, "label", q.label],
        ["label", p.label, "body", q.body],
        ["label", p.label === null ? null : widened(p.label, LABEL_ROOM), "label", q.label],
      ];
      const on = pairs.filter(([, r, , s]) => onEachOther(r, s)).map(([what, , other]) => `${p.c.name}'s ${what} on ${q.c.name}'s ${other}`);
      if (on.length > 0) out.push(`overlap: ${p.c.name} and ${q.c.name} lie on each other (${on.join(", ")}); move them a grid line or more apart`);
    }
  }

  // Wires of different nets that cross, and those that cross beside a junction dot.
  const crossed: { a: Line; b: Line; at: P }[] = [];
  for (const [i, a] of lines.entries()) {
    for (const b of lines.slice(i + 1)) {
      if (a.net !== b.net) for (const at of crossings(a, b)) crossed.push({ a, b, at });
    }
  }
  if (crossed.length > 0) {
    const named = (l: Line) => (l.net === l.id ? l.id : `${l.id} (${l.net})`);
    const where = crossed.map(({ a, b, at }) => `${named(a)} × ${named(b)} at ${xy(at)}`);
    out.push(`crossing: ${crossed.length} crossing${crossed.length === 1 ? "" : "s"} of wires of different nets: ${listed(where)}; move parts so the nets need not cross`);
  }
  const dots = junctionPoints(routed, new Map(routed.wires.map((w) => [w.id, w.points] as const)), CIRCUIT_LIBRARY);
  for (const { a, b, at } of crossed) {
    const dot = dots.find((d) => chebyshev(d, at) <= GRID);
    if (dot !== undefined) {
      out.push(`ambiguous: ${a.id} × ${b.id} cross at ${xy(at)}, ${chebyshev(dot, at)} from the junction dot at ${xy(dot)}, which reads as a connection; move the crossing away from the dot`);
    }
  }

  // A wire over a pin it does not end on: it looks joined, and it is not.
  for (const { c } of parts) {
    for (const [p, pin] of LIBRARY[c.kind].pins.entries()) {
      const at = pinLocation(c, pin);
      const point: P = [at.x, at.y];
      const over = lines.filter((l) => !isEnd(point, l) && liesOnPolyline(at, l.points));
      if (over.length > 0) {
        const name = pinLabel({ c: c.id, p }, routed);
        out.push(`pin: ${listed(over.map((l) => l.id))} passes over ${name} at ${xy(point)} without ending there: it is not connected to it, though it looks so`);
      }
    }
  }
  return out;
}
