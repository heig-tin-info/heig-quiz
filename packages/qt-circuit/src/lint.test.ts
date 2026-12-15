import { describe, expect, it } from "vitest";

import { CONNECTIONS_EXAMPLE } from "./authoring.js";
import { normalizeCircuitConfig } from "./connections.js";
import { crossesRect, drawingLint } from "./lint.js";
import type { Schematic } from "./schema.js";
import { messyReference, sallenKeyReference } from "./test/fixtures.js";

const routed = (): Schematic => {
  const out = normalizeCircuitConfig({ reference: CONNECTIONS_EXAMPLE });
  if (!("config" in out)) throw new Error(out.issues.join("\n"));
  return (out.config as { reference: Schematic }).reference;
};

describe("crossesRect", () => {
  const r = { x0: 0, y0: 0, x1: 10, y1: 10 };
  it("is a positive length inside, never an edge nor a corner", () => {
    expect(crossesRect([-5, 5], [15, 5], r)).toBe(true);
    expect(crossesRect([5, -5], [5, 3], r)).toBe(true);
    expect(crossesRect([-5, 0], [15, 0], r)).toBe(true); // on an edge of THIS rect: the caller insets it
    expect(crossesRect([-5, -1], [15, -1], r)).toBe(false);
    expect(crossesRect([-5, 5], [0, 5], r)).toBe(false);
    expect(crossesRect([-5, -5], [0, 0], r)).toBe(false);
    expect(crossesRect([-5, 0], [5, 10], r)).toBe(true);
  });
});

describe("drawingLint (ADR-156 §4)", () => {
  it("has nothing to say about the routed Sallen-Key of the guide", () => {
    expect(drawingLint(routed(), true)).toEqual([]);
  });

  it("names every kind of warning on a messy layout, each saying what to move", () => {
    expect(drawingLint(messyReference(), true)).toEqual([
      "label: the label of R3 is crossed by w1; move R3, or steer the wire with a `via`",
      "overlap: R1 and R2 lie on each other (R1's body on R2's body, R1's label on R2's label); move them a grid line or more apart",
      "crossing: 1 crossing of wires of different nets: w2 × w4 at (320,300); move parts so the nets need not cross",
      "ambiguous: w2 × w4 cross at (320,300), 20 from the junction dot at (300,300), which reads as a connection; move the crossing away from the dot",
      "pin: w5 passes over R1.1 at (160,100) without ending there: it is not connected to it, though it looks so",
    ]);
  });

  it("reads a wire through a body, and names crossing wires by their nets", () => {
    const lint = drawingLint(sallenKeyReference(), true);
    // Hand-placed: w6 runs from U1.- down through RB's left pin and on, and crosses nothing of another net.
    expect(lint.filter((line) => line.startsWith("crossing"))).toEqual([]);
    const through: Schematic = {
      components: [{ id: "c1", kind: "R", x: 400, y: 200, m: [1, 0, 0, 1], name: "R1", value: "1k" }],
      wires: [
        { id: "w1", a: { kind: "port", port: "in+" }, b: { kind: "free", x: 500, y: 200 }, via: [], points: [[0, 100], [300, 100], [300, 200], [500, 200]] },
        { id: "w2", a: { kind: "free", x: 380, y: 140 }, b: { kind: "free", x: 380, y: 260 }, via: [], points: [[380, 140], [380, 260]] },
      ],
    };
    expect(drawingLint(through, true)).toEqual([
      "body: w1, w2 runs through the body of R1; move R1, or route around it with a `via`",
      "crossing: 1 crossing of wires of different nets: w1 (in) × w2 at (380,200); move parts so the nets need not cross",
      "pin: w1 passes over R1.1 at (360,200) without ending there: it is not connected to it, though it looks so",
      "pin: w1 passes over R1.2 at (440,200) without ending there: it is not connected to it, though it looks so",
    ]);
  });
});
