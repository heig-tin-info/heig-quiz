import { describe, expect, it } from "vitest";

import { fromCanonical, toCanonical } from "./canonical.js";
import { CircuitConfig, emptyCircuitConfig } from "./schema.js";
import { circuitConfig, rcLowPass } from "./test/fixtures.js";

describe("toCanonical", () => {
  it("writes down only what the schema cannot rebuild", () => {
    const minimal = CircuitConfig.parse({ ...emptyCircuitConfig(), prompt: "Draw a divider." });
    // Nothing but the prompt: every other field is at its default.
    expect(toCanonical(minimal)).toEqual({ prompt: "Draw a divider." });
  });

  it("keeps the storage's own business out of the file", () => {
    const canonical = toCanonical(circuitConfig());
    expect(canonical["configVersion"]).toBeUndefined();
  });

  it("leaves a stimulus's defaults out", () => {
    const config = CircuitConfig.parse({
      ...emptyCircuitConfig(),
      prompt: "Filter it.",
      stimuli: [
        {
          name: "1 kHz",
          source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 },
          load: { kind: "open" },
        },
      ],
    });
    expect(toCanonical(config)["stimuli"]).toEqual([
      {
        name: "1 kHz",
        source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 },
        load: { kind: "open" },
      },
    ]);
  });

  it("writes the reference verbatim: a schematic is geometry", () => {
    const canonical = toCanonical(circuitConfig()) as { reference: { components: unknown[] } };
    expect(canonical.reference.components).toHaveLength(3);
    expect(JSON.stringify(canonical.reference)).toContain("Rsecret");
  });
});

describe("the round trip", () => {
  it("is exact for a fully populated config", () => {
    const config = circuitConfig();
    expect(fromCanonical(toCanonical(config))).toStrictEqual(config);
  });

  it("is exact for a bare one", () => {
    const config = CircuitConfig.parse({ ...emptyCircuitConfig(), prompt: "Draw it." });
    expect(fromCanonical(toCanonical(config))).toStrictEqual(config);
  });

  it("is exact for a manual question with a reference and no stimulus", () => {
    const config = CircuitConfig.parse({
      ...emptyCircuitConfig(),
      prompt: "Draw the same filter.",
      commonGround: false,
      supplies: { vcc: 12, vee: -12 },
      palette: { kinds: ["R", "C", "OPAMP", "GND", "VCC", "VEE"], maxComponents: 8 },
      reference: rcLowPass().schematic,
      grading: { mode: "manual", tolerance: 0.05, rubric: "Check the corner frequency." },
      simulationsPerMinute: 3,
    });
    const canonical = toCanonical(config);
    expect(canonical["commonGround"]).toBe(false);
    expect(canonical["simulationsPerMinute"]).toBe(3);
    expect(fromCanonical(canonical)).toStrictEqual(config);
  });

  it("writes a transient without its `kind`, as every file before the AC sweep did", () => {
    const canonical = toCanonical(circuitConfig()) as { stimuli: { analysis?: unknown }[] };
    expect(canonical.stimuli[1]?.analysis).toEqual({ stopMs: 1, skipMs: 0, points: 500 });
    expect(JSON.stringify(canonical)).not.toContain('"kind":"tran"');
  });

  it("is exact for an AC sweep and a Bode envelope of the teacher's own", () => {
    const config = CircuitConfig.parse({
      ...emptyCircuitConfig(),
      prompt: "Filter it.",
      reference: rcLowPass().schematic,
      stimuli: [
        {
          name: "Bode",
          source: { kind: "dc", volts: 1 },
          load: { kind: "open" },
          analysis: { kind: "ac", fStartHz: 10, fStopHz: 1e5, pointsPerDecade: 40 },
        },
      ],
      grading: {
        mode: "simulation",
        tolerance: 0.05,
        bode: { magDb: 2, floorDb: 40, phaseDeg: null },
        rubric: "",
      },
    });
    const canonical = toCanonical(config) as {
      stimuli: { analysis: unknown }[];
      grading: Record<string, unknown>;
    };
    expect(canonical.stimuli[0]?.analysis).toEqual({
      kind: "ac",
      fStartHz: 10,
      fStopHz: 1e5,
      pointsPerDecade: 40,
    });
    expect(canonical.grading["bode"]).toEqual({ magDb: 2, floorDb: 40, phaseDeg: null });
    expect(fromCanonical(canonical)).toStrictEqual(config);
  });

  it("writes `compare` and the periodic tolerances only when they are not the defaults (ADR-155 §4)", () => {
    const config = CircuitConfig.parse({
      ...emptyCircuitConfig(),
      prompt: "Make it oscillate at 2 kHz.",
      reference: rcLowPass().schematic,
      stimuli: [
        {
          name: "Free run",
          source: { kind: "none" },
          load: { kind: "open" },
          analysis: { stopMs: 10, skipMs: 4, points: 2000, compare: "periodic" },
        },
      ],
      grading: { mode: "simulation", tolerance: 0.05, periodic: { time: 0.02, level: 0.05 }, rubric: "" },
    });
    const canonical = toCanonical(config) as {
      stimuli: { source: unknown; analysis: unknown }[];
      grading: Record<string, unknown>;
    };
    expect(canonical.stimuli[0]?.source).toEqual({ kind: "none" });
    expect(canonical.stimuli[0]?.analysis).toEqual({ stopMs: 10, skipMs: 4, points: 2000, compare: "periodic" });
    expect(canonical.grading["periodic"]).toEqual({ time: 0.02, level: 0.05 });
    expect(fromCanonical(canonical)).toStrictEqual(config);
    // The defaults stay out: a file written before reads exactly as it did.
    expect(JSON.stringify(toCanonical(circuitConfig()))).not.toMatch(/compare|periodic/);
  });

  it("leaves the default Bode envelope out of the grading block", () => {
    const config = CircuitConfig.parse({
      ...emptyCircuitConfig(),
      prompt: "Filter it.",
      grading: { mode: "manual", tolerance: 0.05, rubric: "Look at the corner." },
    });
    expect(toCanonical(config)["grading"]).toEqual({
      mode: "manual",
      tolerance: 0.05,
      rubric: "Look at the corner.",
    });
  });

  it("refuses a canonical file the schema rejects", () => {
    expect(() => fromCanonical({ prompt: "" })).toThrow();
    expect(() => fromCanonical({ prompt: "x", grading: { mode: "simulation" } })).toThrow();
    expect(() => fromCanonical(null)).toThrow();
  });
});
