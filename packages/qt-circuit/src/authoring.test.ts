import { describe, expect, it } from "vitest";

import { toSvg } from "@quiz/docexport";

import { CIRCUIT_AUTHORING_RULES, CONNECTIONS_EXAMPLE, circuitAuthoring, circuitAuthoringReport, circuitPreview } from "./authoring.js";
import { ORIENTATION_NAMES } from "./connections.js";
import { ORIENTATIONS, pinPosition } from "./canvas/geometry.js";
import { COMPONENT_KINDS, LIBRARY } from "./library.js";
import { circuitServer } from "./server.js";
import { circuitConfig, messyReference, sallenKeyReference } from "./test/fixtures.js";

const rules = CIRCUIT_AUTHORING_RULES.join("\n");

/** The rule line of the orientation `m`. */
const orientationLine = (m: string): string => rules.split("\n").find((l) => l.startsWith(`${m} `)) ?? "";

describe("the generated rules", () => {
  it("list every kind's pins from the library: a capacitor's at ±20, the op-amp's pin 0 named -", () => {
    expect(rules).toContain('C: 0 "1" (-20,0) left · 1 "2" (20,0) right; body [-10,-16,20,32]');
    expect(rules).toContain('R, L: 0 "1" (-40,0) left · 1 "2" (40,0) right');
    expect(rules).toContain('OPAMP: 0 "-" (-40,-20) left · 1 "+" (-40,20) left · 2 "out" (40,0) right');
    expect(rules).toContain('NPN, PNP: 0 "C" (0,-40) up · 1 "B" (-40,0) left · 2 "E" (0,40) down');
    for (const kind of COMPONENT_KINDS) {
      const line = rules.split("\n").find((l) => l.split(":")[0]?.split(", ").includes(kind));
      expect(line, kind).toBeDefined();
      for (const pin of LIBRARY[kind].pins) expect(line).toContain(`"${pin.name}" (${pin.x},${pin.y})`);
      expect(line).toContain(`body [${LIBRARY[kind].body.join(",")}]`);
    }
  });

  it("state the box, the grid and the four ports", () => {
    expect(rules).toContain("Grid 20");
    expect(rules).toContain("800 × 500");
    expect(rules).toContain("in+ (0,100), in- (0,400), out+ (800,100), out- (800,400)");
  });

  it("name the eight orientations of the canvas, one for one", () => {
    const key = (m: readonly number[]) => m.join(",");
    expect(ORIENTATION_NAMES.map(([m]) => key(m)).sort()).toEqual(ORIENTATIONS.map(key).sort());
    expect(rules.split("\n").filter((l) => /^\[-?\d/.test(l))).toHaveLength(8);
  });

  it("name each orientation by what it really does to the pins", () => {
    // The two-pin clause: a quarter turn puts pin 0 on top.
    expect(pinPosition({ kind: "R", x: 0, y: 0, m: [0, 1, -1, 0] }, 0)).toMatchObject({ x: 0, y: -40 });
    expect(pinPosition({ kind: "C", x: 0, y: 0, m: [1, 0, 0, 1] }, 0)).toMatchObject({ x: -20, y: 0 });
    expect(rules).toContain("vertical with `[0,1,-1,0]`, pin 0 on top");
    // Mirrored top-bottom: the op-amp's + above its −.
    expect(orientationLine("[1,0,0,-1]")).toBe(
      '[1,0,0,-1] `flip` mirrored top-bottom (an op-amp\'s + on top): 0 "-" (-40,20) left · 1 "+" (-40,-20) left · 2 "out" (40,0) right',
    );
    // Mirrored left-right: its output on the left.
    expect(orientationLine("[-1,0,0,1]")).toContain('2 "out" (-40,0) left');
    expect(rules).toContain("(a·x + c·y, b·x + d·y)");
  });

  it("recommend the connections form first, with the Sallen-Key a test converts", () => {
    expect(CIRCUIT_AUTHORING_RULES[0]).toContain("by its CONNECTIONS (recommended)");
    expect(CIRCUIT_AUTHORING_RULES[0]).toContain(JSON.stringify(CONNECTIONS_EXAMPLE));
    expect(rules).toContain("The stored form, which get_question returns");
  });

  it("tell the connection rules of the extractor", () => {
    expect(rules).toContain("FIRST point must sit exactly where `a` is");
    expect(rules).toContain("a wire passing over a pin does not touch it");
    expect(rules).toContain("two wires that merely cross do not connect");
  });
});

describe("circuitAuthoringReport", () => {
  it("reads a correct Sallen-Key back in pin names, the op-amp's pins named -, + and out", () => {
    const report = circuitAuthoringReport({ reference: sallenKeyReference() });
    expect(report).toEqual({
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

  it("shows a capacitor drawn with a resistor's pin offsets as floating, and where its pins really are", () => {
    const reference = sallenKeyReference();
    // C1 placed as if its pins sat at ±40: its real pins miss both wire ends by 20.
    reference.components[2] = { ...reference.components[2]!, x: 440 };
    const report = circuitAuthoringReport({ reference });
    expect(report?.lines).toContain("n1: R1.2, R2.1");
    expect(report?.issues).toEqual([
      "floating_pin C1.1 at (420,40): no other pin, port or wire end reaches it",
      "floating_pin C1.2 at (460,40): no other pin, port or wire end reaches it",
      "dangling_wire w3: a (C1.1) is at (420,40) but points start at (400,40)",
      "dangling_wire w9: a (C1.2) is at (460,40) but points start at (440,40)",
    ]);
  });

  it("names a wire end that names no pin, and a port nobody wired", () => {
    const reference = sallenKeyReference();
    reference.wires[0] = { ...reference.wires[0]!, b: { kind: "pin", c: "c99", p: 0 } };
    reference.wires = reference.wires.filter((w) => w.id !== "w10");
    const issues = circuitAuthoringReport({ reference })?.issues ?? [];
    expect(issues).toContain("dangling_wire w1: b names no pin");
    expect(issues).toContain("unconnected_port out+");
  });

  it("leaves a free input alone when every visible stimulus drives nothing, as the grader does (ADR-155 §3)", () => {
    const reference = { components: [], wires: [] };
    const freeRun = { name: "Free run", source: { kind: "none" }, load: { kind: "open" }, analysis: { kind: "tran", stopMs: 10, skipMs: 5, points: 2000 } };
    expect(circuitAuthoringReport({ reference })?.issues).toContain("unconnected_port in+");
    const issues = circuitAuthoringReport({ reference, stimuli: [freeRun] })?.issues ?? [];
    expect(issues).not.toContain("unconnected_port in+");
    expect(issues).toContain("unconnected_port out+");
  });

  it("tells a supply the harness does not power, and what the palette cannot rebuild, apart", () => {
    const reference = sallenKeyReference();
    reference.components.push({ id: "c8", kind: "VCC", x: 600, y: 300, m: [1, 0, 0, 1], name: "VCC", value: "" });
    const report = circuitAuthoringReport({
      reference,
      commonGround: true,
      supplies: { vcc: null, vee: null },
      palette: { kinds: ["R", "C", "VCC"], maxComponents: 5 },
    });
    expect(report?.issues).toEqual([
      "palette: kind_not_allowed U1: OPAMP is not in palette.kinds, so a student cannot place it",
      "kind_not_allowed VCC: its supply is null in `supplies`",
      "palette: too_many_components (the reference has 7 parts, palette.maxComponents is 5)",
    ]);
  });

  it("keeps a malformed setting to its default, and reads nothing without a reference", () => {
    const report = circuitAuthoringReport({ reference: sallenKeyReference(), commonGround: "yes", palette: 3 });
    expect(report?.lines).toContain("0: C2.2, RA.2, in-, out-");
    expect(circuitAuthoringReport({ reference: null })).toBeNull();
    expect(circuitAuthoringReport({ reference: { components: "R1" } })).toBeNull();
    expect(circuitAuthoringReport(null)).toBeNull();
    expect(circuitServer.authoring?.report({})).toBeNull();
  });
});

describe("the preview and the simulation (ADR-156 §4–§5)", () => {
  it("draws a raw config's reference as the paper copy does, its grid numbered", () => {
    const { figure } = circuitPreview({ reference: messyReference() })!;
    expect(toSvg(figure.drawing).ok).toBe(true);
    expect(figure.widthMm).toBe(172);
    const texts = figure.drawing.items.flatMap((i) => (i.kind === "text" ? [i.text] : []));
    expect(texts).toEqual(expect.arrayContaining(["R1 1k", "0", "100", "800", "400"]));
  });

  it("has nothing to draw without a reference, and tries the reference as the answer", () => {
    expect(circuitPreview({ reference: null })).toBeNull();
    expect(circuitPreview("nonsense")).toBeNull();
    const config = circuitConfig();
    expect(circuitAuthoring.simulation!.answer(config)).toEqual({ schematic: config.reference });
    expect(circuitAuthoring.simulation!.answer({ ...config, reference: null })).toBeNull();
  });
});
