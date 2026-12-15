/**
 * What publication asks of a `circuit` beyond its schema (#1287).
 *
 * The simulation grades a student against the reference, so a reference
 * that is not the circuit the teacher meant grades every answer against the
 * wrong curve: a capacitor whose pins miss the wire ends turns a Sallen-Key
 * into a plain amplifier, and the correct answer is refused. Two of
 * `extractNets`' diagnostics say the drawing is not what it looks like — a
 * floating pin and a wire whose ends are not where it claims to be attached —
 * and publication refuses them by name. Nothing else of the netlist: the
 * palette limits are the student's, not the reference's.
 */
import type { PublicationIssue } from "@quiz/core/server";

import { extractNets, type NetlistIssueCode } from "./netlist.js";
import type { CircuitConfig } from "./schema.js";

/** The netlist codes that block publication, and the key each is refused with. */
const BLOCKING: ReadonlyArray<readonly [NetlistIssueCode, string]> = [
  ["floating_pin", "circuit.reference_floating_pin"],
  ["dangling_wire", "circuit.reference_dangling_wire"],
];

export function circuitPublicationIssues(config: CircuitConfig): PublicationIssue[] {
  const issues: PublicationIssue[] =
    config.grading.mode === "llm" ? [{ path: ["grading", "mode"], message: "circuit.llm_not_available" }] : [];
  // `manual` keeps the reference for the teacher's eyes only: nothing simulates it.
  if (config.grading.mode !== "simulation" || config.reference === null) return issues;
  const found = extractNets(config.reference, {
    commonGround: config.commonGround,
    supplies: config.supplies,
  }).issues;
  for (const [code, message] of BLOCKING) {
    const refs = found.filter((issue) => issue.code === code).map((issue) => issue.ref);
    if (refs.length > 0) issues.push({ path: ["reference"], message, params: { refs: refs.join(", ") } });
  }
  return issues;
}
