/**
 * An RC low-pass graded by simulation, as raw JSON: the shape a teacher's
 * editor or a model sends. `wired: false` draws it the way a model drew its
 * Sallen-Key (#1287): the capacitor's wires stop where a RESISTOR's pins
 * would be (±40), 20 short of its own (±20), so both of its pins float and
 * both wires dangle — `C1.1`, `C1.2`, `w3`, `w4`.
 */
export function rcSimulationConfig(options: { wired: boolean; mode?: "simulation" | "manual" }) {
  const reach = options.wired ? 20 : 40;
  const pin = (c: string, p: number) => ({ kind: "pin", c, p });
  const port = (name: string) => ({ kind: "port", port: name });
  const free = (x: number, y: number) => ({ kind: "free", x, y });
  return {
    configVersion: 1,
    prompt: "Wire a first-order low-pass filter with a corner at 1 kHz.",
    stimuli: [
      {
        name: "1 kHz sine",
        source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 },
        load: { kind: "open" },
        analysis: { stopMs: 5, skipMs: 0, points: 500 },
      },
    ],
    grading: { mode: options.mode ?? "simulation" },
    reference: {
      components: [
        { id: "c1", kind: "R", x: 400, y: 100, m: [1, 0, 0, 1], name: "R1", value: "1.6k" },
        // Standing up (90°): its pins at y = 240 ∓ 20.
        { id: "c2", kind: "C", x: 600, y: 240, m: [0, 1, -1, 0], name: "C1", value: "100n" },
      ],
      wires: [
        { id: "w1", a: port("in+"), b: pin("c1", 0), points: [[0, 100], [360, 100]] },
        { id: "w2", a: pin("c1", 1), b: port("out+"), points: [[440, 100], [800, 100]] },
        { id: "w3", a: pin("c2", 0), b: free(600, 100), points: [[600, 240 - reach], [600, 100]] },
        { id: "w4", a: pin("c2", 1), b: free(600, 400), points: [[600, 240 + reach], [600, 400]] },
        { id: "w5", a: port("in-"), b: port("out-"), points: [[0, 400], [800, 400]] },
      ],
    },
  };
}
