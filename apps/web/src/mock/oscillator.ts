/**
 * The `?oscillator=1` scene of the mock (ADR-155): the circuit item of the
 * student's attempt becomes an op-amp astable with no input, judged by its
 * period and levels, and Simulate answers the transient below.
 */
import type { CircuitStudent } from "@quiz/qt-circuit/client";

/**
 * A ±15 V square at 2 kHz, from 5 to 9 ms in 160 rows, in the table format
 * `parseSimulation` reads: what the relaxation astable of
 * `packages/qt-circuit/src/spice.int.test.ts` prints under the runner's
 * ngspice (R3 = 22.76k, C1 = 10n), its edges a sample wide.
 */
function astableTable(): string {
  const e = (x: number) => x.toExponential(8).padStart(15);
  const rows = Array.from({ length: 160 }, (_v, i) => {
    const t = 5e-3 + i * 2.5e-5;
    const v = (t * 2000) % 1 < 0.5 ? 15 : -15;
    return ` ${e(t)}  ${e(0)}  ${e(v)}  ${e(v * 1e-12)} `;
  });
  return [" time            v(in)           v(out)          i(Vmeas)       ", ...rows, "No. of Data Rows : 160", ""].join("\n");
}

/** What the student's view of the item becomes in the scene. */
export const OSCILLATOR_PAYLOAD: Pick<CircuitStudent, "prompt" | "palette" | "supplies" | "visibleStimuli"> = {
  prompt:
    "Câblez un multivibrateur **astable** à amplificateur opérationnel qui oscille à 2 kHz entre les rails, sans signal d'entrée.",
  palette: { kinds: ["R", "C", "OPAMP", "GND"], maxComponents: 6 },
  supplies: { vcc: 15, vee: -15 },
  visibleStimuli: [
    {
      name: "astable 2 kHz",
      source: { kind: "none" },
      sourceOhms: 0,
      load: { kind: "open" },
      analysis: { kind: "tran", stopMs: 9, skipMs: 5, points: 160, compare: "periodic" },
      points: 2,
    },
  ],
};

/** What `POST /simulate` answers for that one visible stimulus. */
export const ngspiceAstableOutcome = () => ({
  compile: { ok: true, stdout: "", stderr: "", ms: 0 },
  cases: [{ exitCode: 0, stdout: astableTable(), stderr: "", ms: 410, timedOut: false, oom: false, truncated: false }],
});
