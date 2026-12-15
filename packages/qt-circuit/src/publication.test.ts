import { describe, expect, it } from "vitest";

import { circuitServer } from "./server.js";
import type { Schematic } from "./schema.js";
import { circuitConfig, referenceSchematic, SECRET_RUBRIC } from "./test/fixtures.js";

/**
 * The reference of the leak fixture with its capacitor moved 20 down: the
 * wires still end where its pins were, as when a capacitor's pins are taken
 * to sit at ±40 like a resistor's. `w3` and `w4` no longer reach the pins
 * they claim, and both pins are left alone.
 */
function missedCapacitor(): Schematic {
  const reference = referenceSchematic();
  return {
    ...reference,
    components: reference.components.map((c) => (c.kind === "C" ? { ...c, y: c.y + 20 } : c)),
  };
}

const publication = (overrides: Record<string, unknown>) => circuitServer.publicationIssues?.(circuitConfig(overrides));

// The clean reference and the `llm` mode: grade.test.ts ("refuses the `llm` mode at publication").
describe("circuitServer.publicationIssues: the reference of a simulation", () => {
  it("refuses floating pins and dangling wires, naming them", () => {
    expect(publication({ reference: missedCapacitor() })).toEqual([
      { path: ["reference"], message: "circuit.reference_floating_pin", params: { refs: "Csecret.1, Csecret.2" } },
      { path: ["reference"], message: "circuit.reference_dangling_wire", params: { refs: "w3, w4" } },
    ]);
  });

  it("leaves a manual question's reference alone: nothing simulates it", () => {
    const grading = { mode: "manual", tolerance: 0.05, rubric: SECRET_RUBRIC };
    expect(publication({ reference: missedCapacitor(), grading })).toEqual([]);
  });

  it("does not hold the reference to the student's palette", () => {
    // The reference has a C and three parts; the palette offers neither.
    expect(publication({ palette: { kinds: ["R", "GND"], maxComponents: 1 } })).toEqual([]);
  });
});
