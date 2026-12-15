import { describe, expect, it } from "vitest";

import { CONNECTIONS_EXAMPLE, circuitAuthoring, circuitAuthoringReport } from "./authoring.js";
import { CIRCUIT_LIBRARY } from "./canvas/circuitLibrary.js";
import { junctionPoints, withRoutes } from "./canvas/router.js";
import { MAX_NET_MEMBERS, SEARCH_BUDGET, fromConnections, normalizeCircuitConfig, type ConnectionsReference } from "./connections.js";
import { extractNets, pinLabel } from "./netlist.js";
import { CircuitConfig, Schematic } from "./schema.js";
import { sallenKeyReference } from "./test/fixtures.js";

const GROUND = { commonGround: true };

/** The schematic built from `input`, failing the test with its issues when there is none. */
function build(input: ConnectionsReference): Schematic {
  const built = fromConnections(input, true);
  if ("issues" in built) throw new Error(built.issues.join("\n"));
  return built.schematic;
}

/** The issues of a refused input. */
function refusal(input: unknown): string[] {
  const built = fromConnections(input, true);
  return "issues" in built ? built.issues : [];
}

type Segment = readonly [readonly [number, number], readonly [number, number]];

const segmentsOf = (points: ReadonlyArray<readonly [number, number]>): Segment[] =>
  points.slice(1).map((p, i) => [points[i] as readonly [number, number], p] as const);

/** Whether two orthogonal segments overlap over a positive length. */
function overlap([a, b]: Segment, [c, d]: Segment): boolean {
  if (a[1] === b[1] && c[1] === d[1] && a[1] === c[1]) {
    return Math.min(Math.max(a[0], b[0]), Math.max(c[0], d[0])) > Math.max(Math.min(a[0], b[0]), Math.min(c[0], d[0]));
  }
  if (a[0] === b[0] && c[0] === d[0] && a[0] === c[0]) {
    return Math.min(Math.max(a[1], b[1]), Math.max(c[1], d[1])) > Math.max(Math.min(a[1], b[1]), Math.min(c[1], d[1]));
  }
  return false;
}

const onSegment = (p: readonly [number, number], [a, b]: Segment): boolean =>
  (a[0] === b[0] && p[0] === a[0] && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1])) ||
  (a[1] === b[1] && p[1] === a[1] && p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]));

describe("fromConnections, on the guide's Sallen-Key", () => {
  const schematic = build(CONNECTIONS_EXAMPLE);

  it("stores a schematic the schema accepts, its wires routed on the grid", () => {
    expect(Schematic.safeParse(schematic).success).toBe(true);
    expect(schematic.components.map((c) => c.id)).toEqual(["c1", "c2", "c3", "c4", "c5", "c6", "c7"]);
    expect(schematic.components.find((c) => c.name === "U1")?.m).toEqual([1, 0, 0, -1]);
    for (const w of schematic.wires) expect(w.points.length).toBeGreaterThanOrEqual(2);
  });

  it("draws exactly the nets asked, with nothing wrong in its wiring", () => {
    expect(circuitAuthoringReport({ reference: schematic })).toEqual({
      lines: [
        "in: R1.1, in+",
        "out: C1.2, U1.out, RB.2, out+",
        "0: C2.2, RA.2, in-, out-",
        "n1: R1.2, R2.1, C1.1",
        "n2: R2.2, C2.1, U1.+",
        "n3: U1.-, RA.1, RB.1",
      ],
      issues: [],
    });
  });

  it("puts a junction dot where every branch lands on its tree", () => {
    const routes = new Map(schematic.wires.map((w) => [w.id, w.points] as const));
    const dots = junctionPoints(schematic, routes, CIRCUIT_LIBRARY).map(([x, y]) => `${x},${y}`);
    const tees = schematic.wires.flatMap((w) => (w.b.kind === "free" ? [`${w.b.x},${w.b.y}`] : []));
    expect(tees.length).toBeGreaterThan(0);
    for (const tee of tees) expect(dots).toContain(tee);
    // No dot anywhere else: a pin is reached by one wire only.
    expect(dots.sort()).toEqual([...new Set(tees)].sort());
  });

  it("never lays two wires on one segment, nor ends a wire on another net's", () => {
    const { netOfPin } = extractNets(schematic, GROUND);
    const netOfWire = (id: string): string | undefined => {
      const w = schematic.wires.find((x) => x.id === id);
      const end = w?.a;
      if (end === undefined || end.kind === "free") return undefined;
      return netOfPin.get(end.kind === "port" ? `port:${end.port}` : `${end.c}:${end.p}`)?.name;
    };
    for (const [i, w] of schematic.wires.entries()) {
      for (const v of schematic.wires.slice(i + 1)) {
        for (const s of segmentsOf(w.points)) for (const t of segmentsOf(v.points)) expect(overlap(s, t), `${w.id} on ${v.id}`).toBe(false);
        if (netOfWire(w.id) === netOfWire(v.id)) continue;
        for (const end of [w.points[0], w.points.at(-1)]) {
          for (const t of segmentsOf(v.points)) expect(onSegment(end as [number, number], t), `${w.id} ends on ${v.id}`).toBe(false);
        }
      }
    }
  });

  it("reads as the hand-written fixture reads, net for net", () => {
    const labels = (s: Schematic) =>
      extractNets(s, GROUND)
        .nets.map((n) => n.pins.map((p) => pinLabel(p, s)).sort().join(" "))
        .sort();
    expect(labels(schematic)).toEqual(labels(sallenKeyReference()));
  });

  it("routes the same wires every time", () => {
    expect(build(CONNECTIONS_EXAMPLE)).toEqual(schematic);
  });

  it("stores each route's corners as its waypoints, so the editor's re-route draws it unchanged", () => {
    for (const w of schematic.wires) expect(w.via).toEqual(w.points.slice(1, -1).map(([x, y]) => ({ x, y })));
    expect(withRoutes(schematic)).toEqual(schematic);
  });
});

describe("fromConnections, its input", () => {
  const rc = (connections: ConnectionsReference["connections"], extra: ConnectionsReference["components"] = []): ConnectionsReference => ({
    components: [
      { name: "R1", kind: "R", x: 300, y: 100, value: "1k" },
      { name: "C1", kind: "C", x: 500, y: 240, orientation: "down", value: "100n" },
      ...extra,
    ],
    connections,
  });
  const RC = [["in+", "R1.1"], ["R1.2", "C1.1", "out+"], ["C1.2", "in-", "out-"]];

  it("names an orientation as its matrix", () => {
    const named = build(rc(RC));
    const c1 = named.components.find((c) => c.name === "C1");
    expect(c1?.m).toEqual([0, 1, -1, 0]);
    const written = build({ ...rc(RC), components: rc(RC).components.map((c) => (c.name === "C1" ? { ...c, orientation: undefined, m: [0, 1, -1, 0] } : c)) });
    expect(written).toEqual(named);
  });

  it("takes a one-pin terminal by its designator, and joins the GND symbols to the ground", () => {
    const schematic = build(rc([["in+", "R1.1"], ["R1.2", "C1.1", "out+"], ["C1.2", "G1"], ["in-", "out-"]], [{ name: "G1", kind: "GND", x: 500, y: 320 }]));
    expect(circuitAuthoringReport({ reference: schematic })?.issues).toEqual([]);
  });

  it("refuses a designator that names nothing, listing the components and the ports", () => {
    expect(refusal(rc([["in+", "R9.1"], ...RC.slice(1)]))).toEqual([
      "reference.connections.0: `R9.1`: no component is named R9 (components: R1, C1; ports: in+, in-, out+, out-)",
    ]);
  });

  it("refuses a pin name the kind does not have, listing the ones it has", () => {
    const opamp = { name: "U1", kind: "OPAMP" as const, x: 600, y: 300 };
    expect(refusal(rc([...RC, ["U1.in", "U1.out"]], [opamp]))).toEqual([
      'reference.connections.3: `U1.in`: a OPAMP has no pin "in"; the pins of U1 are U1.-, U1.+, U1.out',
    ]);
    expect(refusal(rc([...RC, ["U1", "U1.out"]], [opamp]))[0]).toBe(
      "reference.connections.3: `U1`: name the pin of U1 (OPAMP): U1.-, U1.+, U1.out",
    );
  });

  it("refuses a pin in two nets, and two parts of one name", () => {
    expect(refusal(rc([["in+", "R1.1"], ["R1.2", "C1.1", "out+"], ["C1.2", "in-", "R1.2"]]))).toEqual([
      "reference.connections.2: R1.2 is already in connections.1; a pin is in one net only, so merge the two nets",
    ]);
    expect(refusal(rc(RC, [{ name: "R1", kind: "R", x: 300, y: 300 }]))).toContain(
      "reference.components: two components are named R1",
    );
  });

  it("refuses a waypoint for a pin outside its net, and `wires` beside `connections`", () => {
    expect(refusal(rc([RC[0] as string[], { pins: ["R1.2", "C1.1", "out+"], via: { "C1.2": [[400, 100]] } }, RC[2] as string[]]))).toEqual([
      "reference.connections.1.via: C1.2 is not a member of this net",
    ]);
    expect(refusal({ ...rc(RC), wires: [] })).toEqual(["reference: give either `wires` (the stored form) or `connections`, not both"]);
  });

  it("refuses a net it cannot draw, naming the member and what to do", () => {
    // The only way to C1.1 passes through the op-amp's body.
    const via = { pins: ["R1.2", "C1.1", "out+"], via: { "C1.1": [[600, 300] as [number, number]] } };
    const issues = refusal(rc([RC[0] as string[], via, RC[2] as string[]], [{ name: "U1", kind: "OPAMP", x: 600, y: 300 }]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^reference\.connections\.1: net \{R1\.2, C1\.1, out\+\}: no route reaches C1\.1 .*give a `via` for C1\.1$/);
  });

  it("refuses a drawing whose nets are not the ones asked: two pins of different nets on one point", () => {
    // R2.1 sits exactly on R1.2: the extractor joins them, whatever the wires.
    const issues = refusal(rc([["in+", "R1.1"], ["R1.2", "C1.1", "out+"], ["C1.2", "in-", "out-"], ["R2.1", "R2.2"]], [{ name: "R2", kind: "R", x: 380, y: 100 }]));
    expect(issues.join("\n")).toContain("the drawing does not connect what was asked: asked {R1.2, C1.1, out+}, drawn {");
  });

  it("explains a malformed part by its path", () => {
    expect(refusal({ components: [{ name: "R1", kind: "R", x: 30, y: 100 }], connections: [["in+", "R1.1"]] })[0]).toMatch(
      /^reference\.components\.0\.x: /,
    );
  });
});

describe("normalizeCircuitConfig", () => {
  const config = { configVersion: 1, prompt: "Un filtre.", grading: { mode: "manual" } };

  it("converts a reference written by connections into the stored form the schema accepts", () => {
    const normalized = normalizeCircuitConfig({ ...config, reference: CONNECTIONS_EXAMPLE });
    expect("config" in normalized).toBe(true);
    const stored = CircuitConfig.safeParse("config" in normalized ? normalized.config : null);
    expect(stored.success).toBe(true);
    expect(stored.data?.reference?.wires.length).toBeGreaterThan(0);
    expect(circuitAuthoring.normalize).toBe(normalizeCircuitConfig);
  });

  it("hands any other config back as it came, the stored form included", () => {
    const stored = { ...config, reference: sallenKeyReference() };
    expect(normalizeCircuitConfig(stored)).toEqual({ config: stored });
    expect(normalizeCircuitConfig(config)).toEqual({ config });
    expect(normalizeCircuitConfig(null)).toEqual({ config: null });
  });

  it("returns the conversion's issues", () => {
    expect(normalizeCircuitConfig({ ...config, reference: { components: [], connections: [["in+", "X1.1"]] } })).toEqual({
      issues: ["reference.connections.0: `X1.1`: no component is named X1 (components: none; ports: in+, in-, out+, out-)"],
    });
  });
});

describe("fromConnections, bounded", () => {
  it("caps a net's members, in words", () => {
    const parts = Array.from({ length: MAX_NET_MEMBERS + 1 }, (_, k) => ({ name: `R${k + 1}`, kind: "R" as const, x: 60 + 60 * (k % 6), y: 60 + 120 * Math.floor(k / 6) }));
    const issues = refusal({ components: parts, connections: [parts.map((p) => `${p.name}.1`)] });
    expect(issues).toEqual([
      `reference.connections.0: a net has at most ${MAX_NET_MEMBERS} members: give the ground's parts their own GND symbol rather than one long net, or simplify the circuit`,
    ]);
  });

  it("spends its whole budget on the costliest input found, and refuses it in words", () => {
    // 40 parts on a 4 × 10 grid, five nets of twelve pins each strided across the whole board:
    // the costliest of the arrangements tried (about 935 000 units unbounded).
    const parts = Array.from({ length: 40 }, (_, k) => ({
      name: `R${k + 1}`,
      kind: (k % 10) % 2 === 0 ? ("R" as const) : ("C" as const),
      x: 80 + 180 * Math.floor(k / 10),
      y: 40 + 40 * (k % 10),
    }));
    const pins = parts.flatMap((p) => [`${p.name}.1`, `${p.name}.2`]);
    const connections = [0, 1, 2, 3, 4].map((n) => pins.filter((_, q) => q % 5 === n).slice(0, MAX_NET_MEMBERS));
    // The budget bounds it, not a clock: a tenth of a second on a workstation, four times that under
    // coverage, ten times on a loaded CI runner, so no wall-clock assertion here.
    const stats = { spent: 0 };
    const built = fromConnections({ components: parts, connections }, true, SEARCH_BUDGET, stats);
    expect(built).toEqual({ issues: ["reference.connections: the circuit is too large to draw: place the parts closer, or simplify it"] });
    expect(stats.spent).toBe(SEARCH_BUDGET);
  });

  it("refuses in words once its budget is spent", () => {
    expect(fromConnections(CONNECTIONS_EXAMPLE, true, 2000)).toEqual({
      issues: ["reference.connections: the circuit is too large to draw: place the parts closer, or simplify it"],
    });
    // The guide's example spends a fraction of the budget a request gets.
    const stats = { spent: 0 };
    expect("schematic" in fromConnections(CONNECTIONS_EXAMPLE, true, SEARCH_BUDGET, stats)).toBe(true);
    expect(stats.spent).toBeGreaterThan(2000);
    expect(stats.spent).toBeLessThan(SEARCH_BUDGET / 20);
    expect(SEARCH_BUDGET).toBe(250_000);
  });
});
