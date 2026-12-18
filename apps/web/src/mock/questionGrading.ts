/** Student views, solutions and trial grading for the in-browser mock. */
import { AI_KEY, JUSTIFICATION_KEY } from "@quiz/contracts";
import {
  DEFAULT_MCQ_SCORE_POLICY,
  describeBlank,
  matchBlank,
  mcqFraction,
  parseCloze,
  splitTemplate,
  truncateSelection,
  scaleCriteria,
} from "@quiz/domain";
import type { McqScorePolicy } from "@quiz/domain";
/*
 * The `circuit` type's own extractor and parser, used here for the reason the
 * mock uses `@quiz/domain`'s formulas: a grading whose waveforms were invented
 * by hand would prove the markup and nothing about the feature. Both are pure
 * functions over a schematic and a runner outcome, so they cost the mock
 * bundle nothing.
 *
 * They come from `/server`, not `/client`: this file IS the server while
 * `VITE_MOCK=1`, and `./client` no longer re-exports them precisely so that
 * the grading path stays out of the real app's initial chunk (P-07).
 */
import { extractNets, logicServer, parseSimulation } from "@quiz/qt-circuit/server";
import type { CircuitStudent, LogicConfig, Schematic, StimulusDetail } from "@quiz/qt-circuit/client";
import { codeimageStudentView, codeimageTryDetails } from "./codeimage";
import { richServer } from "@quiz/qt-rich/server";
import { mathServer } from "@quiz/qt-math/server";
import type { RichConfig } from "@quiz/qt-rich/client";
import type { MathConfig } from "@quiz/qt-math/client";
import { categorizeServer } from "@quiz/qt-categorize/server";
import { clozeServer } from "@quiz/qt-cloze/server";
import { brainstormServer } from "@quiz/qt-brainstorm/server";
import type { BrainstormConfig } from "@quiz/qt-brainstorm/client";
import type { CategorizeAnswer, CategorizeConfig } from "@quiz/qt-categorize/client";
import { diagramServer } from "@quiz/qt-diagram/server";
import type { DiagramAnswer, DiagramConfig } from "@quiz/qt-diagram/client";
import { blocksServer } from "@quiz/qt-blocks/server";
import type { BlocksAnswer, BlocksConfig } from "@quiz/qt-blocks/client";
import type { AnyQuestionTypeServer, LlmGradeRequest, RunnerService } from "@quiz/core/server";
import { shortServer } from "@quiz/qt-short/server";
import type { MockQuestion } from "./questionFixtures";

/** `rich` never runs anything; its grade context still names a runner. */
export const NO_RUNNER: RunnerService = {
  run: () => Promise.reject(new Error("the mock has no runner")),
  health: () => Promise.resolve({ ok: false, languages: [], queued: 0, avgMs: null }),
};

/** The v2 defaults of a `short` config, for a mock question that omits them. */
const shortConstraints = (config: Record<string, unknown>) => ({
  minLength: 0,
  maxLength: 255,
  integer: false,
  ...((config.constraints ?? {}) as Record<string, unknown>),
});

const shortPrefilter = (config: Record<string, unknown>) => {
  const p = { trim: true, lowercase: true, ...((config.prefilters ?? {}) as Record<string, unknown>) };
  return (raw: string): string => {
    let out = raw.normalize("NFC");
    if (p.trim) out = out.trim();
    if (p.lowercase) out = out.toLocaleLowerCase("fr");
    return out;
  };
};

/**
 * REAL ngspice output, shortened from the transient of
 * `packages/qt-circuit/src/test/ngspice-rc-lowpass.stdout.txt`: the header
 * line and a hundred of its rows, in the exact format `parseSimulation`
 * reads. A hand-written table would prove the markup and nothing else.
 */
const NGSPICE_RC_LOWPASS = `
Note: No compatibility mode selected!


Circuit: * rc low-pass

Doing analysis at TEMP = 27.000000 and TNOM = 27.000000


Initial Transient Solution
--------------------------

Node                                   Voltage
----                                   -------
in                                           0
out                                          0
outl                                         0
vmeas#branch                                 0
vin#branch                                   0

 time            v(in)           v(out)          i(Vmeas)\x20\x20\x20\x20\x20\x20\x20
 0.00000000e+00  0.00000000e+00  0.00000000e+00  0.00000000e+00\x20
 1.00000000e-05  6.27763719e-02  2.10456606e-03  2.10456606e-09\x20
 2.00000000e-05  1.25280781e-01  7.88837779e-03  7.88837779e-09\x20
 3.00000000e-05  1.87304773e-01  1.69362232e-02  1.69362232e-08\x20
 4.00000000e-05  2.48589559e-01  2.91907519e-02  2.91907519e-08\x20
 5.00000000e-05  3.08893275e-01  4.44036884e-02  4.44036884e-08\x20
 6.00000000e-05  3.67977931e-01  6.23272898e-02  6.23272898e-08\x20
 7.00000000e-05  4.25610346e-01  8.27145789e-02  8.27145789e-08\x20
 8.00000000e-05  4.81563071e-01  1.05319618e-01  1.05319618e-07\x20
 9.00000000e-05  5.35615287e-01  1.29897823e-01  1.29897823e-07\x20
 1.00000000e-04  5.87553674e-01  1.56206311e-01  1.56206311e-07\x20
 1.10000000e-04  6.37173255e-01  1.84004280e-01  1.84004280e-07\x20
 1.20000000e-04  6.84278205e-01  2.13053413e-01  2.13053413e-07\x20
 1.30000000e-04  7.28682621e-01  2.43118312e-01  2.43118312e-07\x20
 1.40000000e-04  7.70211259e-01  2.73966943e-01  2.73966943e-07\x20
 1.50000000e-04  8.08700226e-01  3.05371103e-01  3.05371103e-07\x20
 1.60000000e-04  8.43997622e-01  3.37106899e-01  3.37106899e-07\x20
 1.70000000e-04  8.75964145e-01  3.68955232e-01  3.68955232e-07\x20
 1.80000000e-04  9.04473638e-01  4.00702292e-01  4.00702292e-07\x20
 1.90000000e-04  9.29413587e-01  4.32140049e-01  4.32140049e-07\x20
 2.00000000e-04  9.50685565e-01  4.63066746e-01  4.63066746e-07\x20
 2.10000000e-04  9.68205621e-01  4.93287389e-01  4.93287389e-07\x20
 2.20000000e-04  9.81904612e-01  5.22614224e-01  5.22614224e-07\x20
 2.30000000e-04  9.91728474e-01  5.50867206e-01  5.50867206e-07\x20
 2.40000000e-04  9.97638437e-01  5.77874456e-01  5.77874456e-07\x20
 2.50000000e-04  9.99611177e-01  6.03472698e-01  6.03472698e-07\x20
 2.60000000e-04  9.97638908e-01  6.27507681e-01  6.27507681e-07\x20
 2.70000000e-04  9.91729414e-01  6.49834571e-01  6.49834571e-07\x20
 2.80000000e-04  9.81906017e-01  6.70318328e-01  6.70318328e-07\x20
 2.90000000e-04  9.68207486e-01  6.88834054e-01  6.88834054e-07\x20
 3.00000000e-04  9.50687882e-01  7.05267305e-01  7.05267305e-07\x20
 3.10000000e-04  9.29416347e-01  7.19514385e-01  7.19514385e-07\x20
 3.20000000e-04  9.04476831e-01  7.31482596e-01  7.31482596e-07\x20
 3.30000000e-04  8.75967758e-01  7.41090462e-01  7.41090462e-07\x20
 3.40000000e-04  8.44001640e-01  7.48267913e-01  7.48267913e-07\x20
 3.50000000e-04  8.08704633e-01  7.52956434e-01  7.52956434e-07\x20
 3.60000000e-04  7.70216039e-01  7.55109177e-01  7.55109177e-07\x20
 3.70000000e-04  7.28687754e-01  7.54691033e-01  7.54691033e-07\x20
 3.80000000e-04  6.84283671e-01  7.51678662e-01  7.51678662e-07\x20
 3.90000000e-04  6.37179033e-01  7.46060490e-01  7.46060490e-07\x20
 4.00000000e-04  5.87559741e-01  7.37836661e-01  7.37836661e-07\x20
 4.10000000e-04  5.35621619e-01  7.27018945e-01  7.27018945e-07\x20
 4.20000000e-04  4.81569643e-01  7.13630614e-01  7.13630614e-07\x20
 4.30000000e-04  4.25617131e-01  6.97706270e-01  6.97706270e-07\x20
 4.40000000e-04  3.67984903e-01  6.79291638e-01  6.79291638e-07\x20
 4.50000000e-04  3.08900407e-01  6.58443316e-01  6.58443316e-07\x20
 4.60000000e-04  2.48596822e-01  6.35228488e-01  6.35228488e-07\x20
 4.70000000e-04  1.87312139e-01  6.09724601e-01  6.09724601e-07\x20
 4.80000000e-04  1.25288221e-01  5.82019000e-01  5.82019000e-07\x20
 4.90000000e-04  6.27698471e-02  5.52208532e-01  5.52208532e-07\x20
 5.00000000e-04  3.74936500e-06  5.20399114e-01  5.20399114e-07\x20
 5.10000000e-04 -6.27623631e-02  4.86705268e-01  4.86705268e-07\x20
 5.20000000e-04 -1.25280781e-01  4.51249627e-01  4.51249627e-07\x20
 5.30000000e-04 -1.87304773e-01  4.14162407e-01  4.14162407e-07\x20
 5.40000000e-04 -2.48589559e-01  3.75580857e-01  3.75580857e-07\x20
 5.50000000e-04 -3.08893275e-01  3.35648680e-01  3.35648680e-07\x20
 5.60000000e-04 -3.67977931e-01  2.94515433e-01  2.94515433e-07\x20
 5.70000000e-04 -4.25610346e-01  2.52335901e-01  2.52335901e-07\x20
 5.80000000e-04 -4.81563071e-01  2.09269463e-01  2.09269463e-07\x20
 5.90000000e-04 -5.35615287e-01  1.65479428e-01  1.65479428e-07\x20
 6.00000000e-04 -5.87553674e-01  1.21132369e-01  1.21132369e-07\x20
 6.10000000e-04 -6.37173255e-01  7.63974383e-02  7.63974383e-08\x20
 6.20000000e-04 -6.84278205e-01  3.14456758e-02  3.14456758e-08\x20
 6.30000000e-04 -7.28682621e-01 -1.35506848e-02 -1.35506848e-08\x20
 6.40000000e-04 -7.70211259e-01 -5.84189189e-02 -5.84189189e-08\x20
 6.50000000e-04 -8.08700226e-01 -1.02986511e-01 -1.02986511e-07\x20
 6.60000000e-04 -8.43997622e-01 -1.47081853e-01 -1.47081853e-07\x20
 6.70000000e-04 -8.75964145e-01 -1.90534940e-01 -1.90534940e-07\x20
 6.80000000e-04 -9.04473638e-01 -2.33178056e-01 -2.33178056e-07\x20
 6.90000000e-04 -9.29413587e-01 -2.74846451e-01 -2.74846451e-07\x20
 7.00000000e-04 -9.50685565e-01 -3.15379005e-01 -3.15379005e-07\x20
 7.10000000e-04 -9.68205621e-01 -3.54618879e-01 -3.54618879e-07\x20
 7.20000000e-04 -9.81904612e-01 -3.92414144e-01 -3.92414144e-07\x20
 7.30000000e-04 -9.91728474e-01 -4.28618393e-01 -4.28618393e-07\x20
 7.40000000e-04 -9.97638437e-01 -4.63091329e-01 -4.63091329e-07\x20
 7.50000000e-04 -9.99611177e-01 -4.95699332e-01 -4.95699332e-07\x20
 7.60000000e-04 -9.97638908e-01 -5.26315991e-01 -5.26315991e-07\x20
 7.70000000e-04 -9.91729414e-01 -5.54822617e-01 -5.54822617e-07\x20
 7.80000000e-04 -9.81906017e-01 -5.81108716e-01 -5.81108716e-07\x20
 7.90000000e-04 -9.68207486e-01 -6.05072437e-01 -6.05072437e-07\x20
 8.00000000e-04 -9.50687882e-01 -6.26620977e-01 -6.26620977e-07\x20
 8.10000000e-04 -9.29416347e-01 -6.45670956e-01 -6.45670956e-07\x20
 8.20000000e-04 -9.04476831e-01 -6.62148756e-01 -6.62148756e-07\x20
 8.30000000e-04 -8.75967758e-01 -6.75990812e-01 -6.75990812e-07\x20
 8.40000000e-04 -8.44001640e-01 -6.87143873e-01 -6.87143873e-07\x20
 8.50000000e-04 -8.08704633e-01 -6.95565215e-01 -6.95565215e-07\x20
 8.60000000e-04 -7.70216039e-01 -7.01222817e-01 -7.01222817e-07\x20
 8.70000000e-04 -7.28687754e-01 -7.04095491e-01 -7.04095491e-07\x20
 8.80000000e-04 -6.84283671e-01 -7.04172969e-01 -7.04172969e-07\x20
 8.90000000e-04 -6.37179033e-01 -7.01455951e-01 -7.01455951e-07\x20
 9.00000000e-04 -5.87559741e-01 -6.95956103e-01 -6.95956103e-07\x20
 9.10000000e-04 -5.35621619e-01 -6.87696016e-01 -6.87696016e-07\x20
 9.20000000e-04 -4.81569643e-01 -6.76709121e-01 -6.76709121e-07\x20
 9.30000000e-04 -4.25617131e-01 -6.63039558e-01 -6.63039558e-07\x20
 9.40000000e-04 -3.67984903e-01 -6.46742008e-01 -6.46742008e-07\x20
 9.50000000e-04 -3.08900407e-01 -6.27881479e-01 -6.27881479e-07\x20
 9.60000000e-04 -2.48596822e-01 -6.06533051e-01 -6.06533051e-07\x20
 9.70000000e-04 -1.87312139e-01 -5.82781583e-01 -5.82781583e-07\x20
 9.80000000e-04 -1.25288221e-01 -5.56721381e-01 -5.56721381e-07\x20
 9.90000000e-04 -6.27698471e-02 -5.28455828e-01 -5.28455828e-07\x20
No. of Data Rows : 512
Note: Simulation executed from .control section\x20
`;

export type MockSchematic = Schematic;
export const EMPTY_SCHEMATIC: Schematic = { components: [], wires: [] };

/** One runner case carrying the transient above. */
const ngspiceCase = () => ({
  exitCode: 0,
  stdout: NGSPICE_RC_LOWPASS,
  stderr: "",
  ms: 340,
  timedOut: false,
  oom: false,
  truncated: false,
});

/** A `RunnerOutcome` for `n` decks, which is what `POST /simulate` answers. */
export const ngspiceOutcome = (n: number) => ({
  compile: { ok: true, stdout: "", stderr: "", ms: 0 },
  cases: Array.from({ length: n }, ngspiceCase),
});

/**
 * `gradings.details` for a circuit answer: the visible stimuli carry the
 * waveforms the parser read out of the transient above, the hidden ones carry
 * none (they were never run in this mock), and the mode stays `manual` —
 * which is what a deployment without a container engine produces (D14).
 */
export function mockCircuitDetails(
  student: CircuitStudent,
  stimuli: CircuitStimulusLike[],
  schematic: MockSchematic,
): { fraction: number; details: Record<string, unknown> } {
  // The diagnostics are EXTRACTED from the answer, never invented: the mock
  // runs the same `extractNets` the grader does, so a screenshot shows the
  // sentence a student would really get.
  const netlist = extractNets(schematic, {
    commonGround: student.commonGround,
    palette: student.palette,
    supplies: student.supplies,
  });
  const ok = netlist.issues.length === 0 && netlist.counted > 0;
  const parsed = ok ? parseSimulation(student, ngspiceOutcome(student.visibleStimuli.length)) : [];
  let visibleSeen = 0;
  const details: StimulusDetail[] = stimuli.map((st) => {
    const visible = st.visible !== false;
    const read = visible && ok ? (parsed[visibleSeen++] ?? null) : null;
    return {
      name: st.name,
      visible,
      points: st.points,
      ok,
      // Nothing was compared when the netlist did not come out, so there is
      // no distance to report — `—`, not a number a teacher would trust.
      error: ok ? 0.012 : null,
      series: read?.series ?? null,
      expected: null,
      ...(ok ? {} : { reason: netlist.counted === 0 ? "not_run" : "floating_pin" }),
    };
  });
  const total = stimuli.reduce((sum, st) => sum + st.points, 0);
  return {
    fraction: ok ? 1 : 0,
    details: {
      mode: "manual",
      runner: ok ? "ok" : "none",
      netlist: {
        components: netlist.counted,
        nets: netlist.nets.length,
        issues: netlist.issues.map((i) => `${i.code}:${i.ref}`),
      },
      stimuli: details,
      earned: ok ? total : 0,
      total,
    },
  };
}

/** `toStudent`, as the server's registry would do it (seed 0, no shuffle). */
export function studentView(q: MockQuestion, config: Record<string, unknown>): unknown {
  switch (q.type) {
    case "brainstorm":
      return brainstormServer.toStudent(config as BrainstormConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "mcq": {
      const choices = (config.choices ?? []) as { text: string }[];
      return {
        prompt: config.prompt,
        choices: choices.map((c, id) => ({ id, text: c.text })),
        mode: config.mode,
        ...(config.maxSelections === undefined ? {} : { maxSelections: config.maxSelections }),
      };
    }
    case "short":
      return {
        prompt: config.prompt,
        kind: config.kind,
        // Not part of the key: what the FIELD takes (`toStudent` in
        // `@quiz/qt-short/server` sends the same thing).
        constraints: shortConstraints(config),
        ...(config.placeholder === undefined ? {} : { placeholder: config.placeholder }),
      };
    case "cloze":
      // The type's own `toStudent`: it adds the labels presentation (ADR-138).
      return clozeServer.toStudent(clozeServer.configSchema.parse(config), { seed: 0, itemId: q.id, shuffle: false });
    case "circuit": {
      const stimuli = (config.stimuli ?? []) as CircuitStimulusLike[];
      const visible = stimuli.filter((st) => st.visible !== false);
      const hidden = stimuli.filter((st) => st.visible === false);
      return {
        prompt: config.prompt,
        palette: config.palette,
        supplies: config.supplies,
        commonGround: config.commonGround !== false,
        // The reference and the hidden stimuli stop HERE, exactly as
        // `toStudent` stops them server-side (invariant 4).
        visibleStimuli: visible.map((st) => ({
          name: st.name,
          source: st.source,
          sourceOhms: st.sourceOhms ?? 0,
          load: st.load,
          analysis: st.analysis,
          points: st.points,
        })),
        hiddenCount: hidden.length,
        hiddenPoints: hidden.reduce((sum, st) => sum + st.points, 0),
        canSimulate: visible.length > 0,
        showExpected: config.showExpected === true,
        simulationsPerMinute: config.simulationsPerMinute ?? 10,
      };
    }
    case "codeimage":
      return codeimageStudentView(config);
    case "rich":
      // Use the real student view so the rubric and model answer stay private.
      return richServer.toStudent(config as RichConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "math":
      return mathServer.toStudent(config as MathConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "categorize":
      // The type omits the card-to-column mapping that its grader uses as the key.
      return categorizeServer.toStudent(config as CategorizeConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "diagram":
      // The server view keeps the starter but omits the reference drawing and grading rubric.
      return diagramServer.toStudent(config as DiagramConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "blocks":
      // The type reveals only the count and points of hidden warehouses, which still run during grading.
      return blocksServer.toStudent(config as BlocksConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "logic":
      return logicServer.toStudent(config as unknown as LogicConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "code": {
      const cases = ((config.tests as { cases?: CodeCaseLike[] })?.cases ?? []) as CodeCaseLike[];
      const visible = cases.filter((c) => c.visible);
      const hidden = cases.filter((c) => !c.visible);
      return {
        prompt: config.prompt,
        language: config.language,
        runtime: config.runtime ?? "backend",
        segments: splitTemplate(String(config.template ?? ""), "c"),
        limits: config.limits,
        runsPerMinute: config.runsPerMinute,
        visibleCases: visible.map((c) => ({
          name: c.name,
          args: c.args ?? [],
          stdin: c.stdin,
          expected: c.compareStdout === false ? "" : c.expected,
          compareStdout: c.compareStdout ?? true,
          expectedExitCode: c.expectedExitCode === undefined ? 0 : c.expectedExitCode,
          points: c.points,
        })),
        hiddenCount: hidden.length,
        hiddenPoints: hidden.reduce((sum, c) => sum + c.points, 0),
        files: [],
        compileArgs: "",
        allOrNothing: config.allOrNothing === true,
      };
    }
  }
}

export interface CircuitStimulusLike {
  name: string;
  source: unknown;
  sourceOhms?: number;
  load: unknown;
  analysis: unknown;
  points: number;
  visible?: boolean;
}

export interface CodeCaseLike {
  name: string;
  args?: string[];
  stdin: string;
  expected: string;
  compareStdout?: boolean;
  expectedExitCode?: number | null;
  visible: boolean;
  points: number;
}

/**
 * The applied MCQ policy (docs/04 §4.4): the question's own, or the
 * evaluation's when it says `inherit`, or the platform's default when there
 * is no evaluation at all — which is what the teacher's Try panel is.
 */
function mcqPolicyOf(
  config: Record<string, unknown>,
  evaluationPolicy: McqScorePolicy | null,
): McqScorePolicy {
  if (config.mode === "single") return "all_or_nothing";
  const own = config.policy;
  if (typeof own === "string" && own !== "inherit") return own as McqScorePolicy;
  return evaluationPolicy ?? DEFAULT_MCQ_SCORE_POLICY;
}

/** The config an item is frozen on: the last published one, or the draft. */
export const frozenConfig = (q: MockQuestion): Record<string, unknown> =>
  q.versions.at(-1)?.config ?? q.draft.config;

/** The key, in the shape each type's `Review` reads (`solutionSchema`). */
export function solutionOf(q: MockQuestion): unknown {
  const config = frozenConfig(q);
  switch (q.type) {
    case "brainstorm":
      return null;
    case "mcq": {
      const choices = (config.choices ?? []) as { correct: boolean }[];
      return { correct: choices.flatMap((c, i) => (c.correct ? [i] : [])) };
    }
    case "short": {
      const matchers = (config.matchers ?? []) as { value?: unknown }[];
      return { expected: matchers.map((m) => String(m.value)) };
    }
    case "cloze": {
      const parse = parseCloze(String(config.text ?? ""));
      return { blanks: parse.blanks.map((b) => ({ index: b.index, expected: describeBlank(b) })) };
    }
    case "code": {
      const tests = (config.tests ?? {}) as { compare?: unknown; cases?: CodeCaseLike[] };
      return {
        referenceSolution: String(config.referenceSolution ?? ""),
        cases: (tests.cases ?? []).map((c) => ({
          name: c.name,
          args: c.args ?? [],
          stdin: c.stdin,
          expected: c.expected,
          compareStdout: c.compareStdout ?? true,
          expectedExitCode: c.expectedExitCode === undefined ? 0 : c.expectedExitCode,
          points: c.points,
          visible: c.visible,
        })),
        compare: tests.compare,
      };
    }
    case "codeimage":
      return {
        referenceSolution: String(config.referenceSolution ?? ""),
        image: config.image,
        target: config.target,
      };
    case "circuit":
      return { reference: config.reference ?? null };
    case "rich":
      return richServer.toSolution(config as RichConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "math":
      return mathServer.toSolution(config as MathConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "categorize":
      return categorizeServer.toSolution(config as CategorizeConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "diagram":
      return diagramServer.toSolution(config as DiagramConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "blocks":
      return blocksServer.toSolution(config as BlocksConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "logic":
      return logicServer.toSolution(config as unknown as LogicConfig, { seed: 0, itemId: q.id, shuffle: false });
  }
}

/** The types whose key holds teacher-only material: their own `studentSolution` hook. */
const STUDENT_SOLUTION_HOOKS: Partial<Record<string, AnyQuestionTypeServer>> = {
  rich: richServer,
  short: shortServer,
  diagram: diagramServer,
  blocks: blocksServer,
};

/**
 * The key as a STUDENT reads it, the API's `studentSolutionView` (ADR-037):
 * the type's own hook, when it has one. `code`'s hook is written out (its
 * server half needs Node): the visible cases only, never a hidden one (#998).
 */
export function studentSolutionOf(q: MockQuestion, solution: unknown): unknown {
  if (solution === null || solution === undefined) return null;
  if (q.type === "code") {
    const key = solution as { cases?: { visible: boolean }[] };
    return key.cases === undefined ? key : { ...key, cases: key.cases.filter((c) => c.visible) };
  }
  const server = STUDENT_SOLUTION_HOOKS[q.type];
  return server?.studentSolution ? server.studentSolution(solution, frozenConfig(q)) : solution;
}

/**
 * `POST /try`, in the browser. Grading is deliberately naive — it exists so
 * the panel has something true to render — and `code` answers the same
 * `runner_unavailable` a machine without a container engine answers
 * (decision D14).
 */
export function tryAnswer(
  q: MockQuestion,
  config: Record<string, unknown>,
  answer: unknown,
  evaluationPolicy: McqScorePolicy | null = null,
  negativeMarking = false,
): unknown {
  if (q.type === "code") return { status: "runner_unavailable", reason: "not_configured" };
  // An essay or a diagram is a proposal the teacher decides: the model's
  // when the type asks for one (a rubric or a reference, and something
  // written; ADR-063, amendment of 2026-10-23), else the type's 0 points.
  if (q.type === "rich" || q.type === "diagram") {
    // The points the Try asks at: the type's default, as the API's (ADR-118: the sum of an essay's weights).
    const itemPoints =
      q.type === "rich" ? richServer.defaultPoints(config as RichConfig) : diagramServer.defaultPoints(config as DiagramConfig);
    const ctx = { seed: 0, itemId: q.id, attemptId: "", itemPoints, now: new Date(), runner: NO_RUNNER, llm: true as const };
    const graded = (
      q.type === "rich"
        ? richServer.grade(config as RichConfig, (answer as { text: string } | null) ?? null, ctx)
        : diagramServer.grade(config as DiagramConfig, (answer as DiagramAnswer | null) ?? null, ctx)
    ) as
      | { kind: "graded"; points: number; maxPoints: number; details: unknown; state?: string }
      | { kind: "pending"; request: LlmGradeRequest; details?: unknown };
    if (graded.kind === "pending") {
      const { maxPoints, criteria: asked = [] } = graded.request;
      const justification = "Development stub, not a model: the answer covers part of the rubric.";
      // Three quarters of every criterion, in its weight units, then scaled like `askGrader` (ADR-118).
      const scaled = scaleCriteria(
        asked.map((c) => ({ weight: c.weight, earned: Math.round(c.weight * 0.75 * 4) / 4 })),
        maxPoints,
      );
      const points = asked.length > 0 ? scaled.total : Math.round(maxPoints * 0.75 * 4) / 4;
      const criteria =
        asked.length > 0
          ? scaled.criteria.map((c, i) => ({ id: asked[i]!.id, criterion: asked[i]!.title, ...c, comment: justification }))
          : [{ criterion: "Coverage of the rubric", points, maxPoints, comment: justification }];
      const ai = { model: "development-stub", criteria };
      const details = { ...(graded.details as object), [JUSTIFICATION_KEY]: justification, [AI_KEY]: ai };
      return { status: "graded", points, maxPoints, details, solution: solutionOf(q), manual: true, confidence: "medium" };
    }
    return {
      status: "graded",
      points: graded.points,
      maxPoints: graded.maxPoints,
      details: graded.details,
      solution: solutionOf(q),
      ...(graded.state === "proposed" ? { manual: true } : {}),
    };
  }
  // `logic` likewise: the domain's simulator over the whole truth table.
  if (q.type === "logic") {
    const graded = logicServer.grade(config as unknown as LogicConfig, (answer as { schematic: never } | null) ?? null, {
      seed: 0,
      itemId: q.id,
      attemptId: "",
      itemPoints: 1,
      now: new Date(),
      runner: NO_RUNNER,
    }) as { points: number; maxPoints: number; details: unknown; state?: string };
    return {
      status: "graded",
      points: graded.points,
      maxPoints: graded.maxPoints,
      details: graded.details,
      solution: solutionOf(q),
      ...(graded.state === "proposed" ? { manual: true } : {}),
    };
  }
  // `blocks` is graded by its own server half: the domain's run on every warehouse.
  if (q.type === "blocks") {
    const graded = blocksServer.grade(config as BlocksConfig, (answer as BlocksAnswer | null) ?? null, {
      seed: 0,
      itemId: q.id,
      attemptId: "",
      itemPoints: 1,
      now: new Date(),
      runner: NO_RUNNER,
    }) as { points: number; maxPoints: number; details: unknown };
    return { status: "graded", points: graded.points, maxPoints: graded.maxPoints, details: graded.details, solution: solutionOf(q) };
  }
  // `categorize` is graded by its own server half, the evaluation's negative marking included.
  if (q.type === "categorize") {
    const graded = categorizeServer.grade(
      config as CategorizeConfig,
      (answer as CategorizeAnswer | null) ?? null,
      {
        seed: 0,
        itemId: q.id,
        attemptId: "",
        itemPoints: 1,
        now: new Date(),
        runner: NO_RUNNER,
        ...(negativeMarking ? { defaults: { categorize: { policy: "per_item", negativeMarking: true } } } : {}),
      },
    ) as { points: number; maxPoints: number; details: unknown };
    return {
      status: "graded",
      points: graded.points,
      maxPoints: graded.maxPoints,
      details: graded.details,
      solution: solutionOf(q),
    };
  }
  /*
   * `codeimage` answers the picture its reference draws — which is what the
   * editor's "Use as target" needs to be looked at in the mock. A student
   * answer tried from the preview gets the same picture: the mock has no
   * compiler to run what was typed.
   */
  if (q.type === "codeimage") {
    const details = codeimageTryDetails(config);
    return {
      status: "graded",
      points: Math.round((details.matching / details.pixelCount) * 100) / 100,
      maxPoints: 1,
      details,
      solution: solutionOf(q),
    };
  }
  /*
   * `circuit` does NOT answer `runner_unavailable`: the mock has a real
   * ngspice transient to hand, so the teacher's "Simulate the reference" and
   * the try panel's review both show the waveforms a working deployment
   * would. The mode stays `manual`, so the verdict is still the teacher's.
   */
  if (q.type === "circuit") {
    const stimuli = (config.stimuli ?? []) as CircuitStimulusLike[];
    const student = studentView(q, config) as CircuitStudent;
    const schematic =
      (answer as { schematic?: MockSchematic } | null)?.schematic ?? EMPTY_SCHEMATIC;
    const built = mockCircuitDetails(student, stimuli, schematic);
    const total = stimuli.reduce((sum, st) => sum + st.points, 0);
    return {
      status: "graded",
      points: Math.round(built.fraction * total * 100) / 100,
      maxPoints: total,
      details: built.details,
      solution: solutionOf(q),
      // The server's `manual` mode proposes, and a person decides (issue #267).
      // An empty schematic is a settled 0 there, as it is here.
      ...(((config.grading as { mode?: string } | undefined)?.mode ?? "manual") === "manual" &&
      schematic.components.length > 0
        ? { manual: true }
        : {}),
    };
  }
  if (q.type === "mcq") {
    const choices = (config.choices ?? []) as { text: string; correct: boolean }[];
    const correct = choices.flatMap((c, i) => (c.correct ? [i] : []));
    // The five formulas come from `@quiz/domain`, never reimplemented here:
    // the mock must score exactly what the server would.
    const policy = mcqPolicyOf(config, evaluationPolicy);
    const { selected, truncated } = truncateSelection(
      (answer as { selected?: number[] } | null)?.selected ?? [],
      (config.maxSelections as number | undefined) ?? null,
    );
    const score = mcqFraction({
      correct,
      selected,
      choiceCount: choices.length,
      policy,
      negativeMarking,
    });
    return {
      status: "graded",
      points: Math.round(score.fraction * 100) / 100,
      maxPoints: 1,
      details: {
        policy,
        ...(negativeMarking ? { negativeMarking: true } : {}),
        correct,
        selected,
        c: score.c,
        w: score.w,
        C: score.C,
        W: score.W,
        fraction: score.fraction,
        truncated,
      },
      solution: { correct },
    };
  }
  if (q.type === "short") {
    const matchers = (config.matchers ?? []) as { kind: string; value?: unknown }[];
    // The v2 prefilters, applied to the answer AND to every expected text,
    // exactly as `@quiz/qt-short` does it.
    const filter = shortPrefilter(config);
    const text = filter(String((answer as { text?: string } | null)?.text ?? ""));
    const index = matchers.findIndex((m) =>
      m.kind === "number"
        ? Number(text.replace(",", ".")) === Number(m.value)
        : text === filter(String(m.value)),
    );
    return {
      status: "graded",
      points: index >= 0 ? 1 : 0,
      maxPoints: 1,
      details: {
        matchedIndex: index >= 0 ? index : null,
        matchedKind: index >= 0 ? matchers[index]!.kind : null,
        normalized: text,
        fraction: index >= 0 ? 1 : 0,
      },
      solution: { expected: matchers.map((m) => String(m.value)) },
    };
  }
  const parse = parseCloze(String(config.text ?? ""));
  const given = ((answer as { blanks?: (string | null)[] } | null)?.blanks ?? []) as (string | null)[];
  const perBlank = parse.blanks.map((blank, i) => ({
    index: blank.index,
    weight: blank.weight,
    kind: blank.kind,
    ok: matchBlank(blank, given[i] ?? null, config.caseSensitive === true),
    given: given[i] ?? null,
    expected: describeBlank(blank),
  }));
  const earned = perBlank.filter((b) => b.ok).reduce((sum, b) => sum + b.weight, 0);
  const total = parse.blanks.reduce((sum, b) => sum + b.weight, 0) || 1;
  return {
    status: "graded",
    points: Math.round((earned / total) * 100) / 100,
    maxPoints: 1,
    details: { perBlank, earned, total, fraction: earned / total },
    solution: { blanks: parse.blanks.map((b) => ({ index: b.index, expected: describeBlank(b) })) },
  };
}
