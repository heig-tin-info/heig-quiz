/**
 * The teacher's stateless preview of a whole evaluation (issue #75, ADR-018
 * fourth addendum).
 *
 * A preview is a SEED and nothing else. `startPreview` draws one and hands
 * back the evaluation as a student holding an attempt of that seed would get
 * it; the answers then live in the teacher's browser, and `gradePreview`
 * grades them all at once. Between the two, `runPreview` and
 * `simulatePreview` are the player's own buttons. Not one of these functions
 * writes a row: no attempt, no answer, no journal entry, no grading, no audit
 * entry (a preview changes nothing there would be to audit).
 *
 * What it reuses rather than re-implements, so that it cannot drift from the
 * real path:
 *   - the student payload is `live.previewView` with the drawn seed, which is
 *     the builder of `attemptView` (item order, shuffles, `toStudent`,
 *     invariant 4);
 *   - the item content is ALWAYS re-read from the evaluation's frozen
 *     versions; the browser sends answers and a seed, never a question, and a
 *     code source is rebuilt by the type from the template and the regions
 *     (invariant 14);
 *   - the grading is `type.grade` then, for a runner type, one run of the
 *     WHOLE request (hidden cases included) and `type.finalizeRunner` — the
 *     two halves the grading pass runs — with the evaluation's own settings
 *     (`gradeDefaults`, the item points, the scale);
 *   - a Run is `visibleRunRequest` / `visibleRunResult`, the helpers
 *     `POST /attempts/:id/run` uses.
 */
import { randomInt } from "node:crypto";

import type {
  AnswerCoordinates,
  EvaluationPreview,
  ItemPreview,
  PreviewCorrection,
  PreviewCorrectionItem,
  PreviewItemStatus,
  PreviewSolution,
  RunnerResultEvent,
} from "@quiz/contracts";
import {
  RunnerBusy,
  RunnerUnavailable,
  type FinalizeContext,
  type GradedResult,
  type InteractiveOutcome,
  type RunnerOutcome,
  type RunnerService,
} from "@quiz/core/server";
import {
  evaluationTotal,
  attemptTotal,
  compilesPerMinute,
  gradeFromPoints,
  itemPoints,
  previewDurationS,
  shownPoints,
  type ItemCounting,
} from "@quiz/domain";

import { Budget, BUDGET_RETRY_AFTER_S } from "../../budget.js";
import type { Db } from "../../db/client.js";
import { DomainError } from "../http.js";
import {
  gradeDefaults,
  joinedItem,
  joinedItems,
  providedDocumentsOf,
  scaleOf,
  settingsOf,
  type EvaluationRecord,
  type JoinedItem,
} from "../evaluation/service.js";
import { verdictOf } from "../grading/service.js";
import * as live from "../live/service.js";
import { openStudentDetails } from "../results/service.js";
import {
  runButton,
  runnableView,
  simulateResult,
  visibleRunRequest,
  visibleRunResult,
} from "../live/visibleRun.js";
import { hasKey, typeOf } from "../pool/config.js";
import { explanationOrNull, instanceOf } from "../pool/service.js";

// --- Failures -------------------------------------------------------------

/**
 * A refusal of the preview. Its body is `{ error, ...extra }`, without the
 * `message` of the shared tail, so the route answers it in its own arm.
 */
export class PreviewError extends DomainError {
  override name = "PreviewError";
  constructor(code: string, status: number, extra: Record<string, unknown> = {}) {
    super(code, status, undefined, extra);
  }
}

const notFound = () => new PreviewError("not_found", 404);
const notRunnable = () =>
  new PreviewError("not_runnable", 422, { message: "this question type has nothing to run" });

/** `503 runner_unavailable` with its reason, like `POST /attempts/:id/run`. */
function runnerDown(error: unknown): PreviewError | null {
  if (error instanceof RunnerBusy) return new PreviewError("runner_unavailable", 503, { reason: "busy" });
  if (error instanceof RunnerUnavailable) {
    return new PreviewError("runner_unavailable", 503, { reason: error.reason });
  }
  return null;
}

// --- Budgets ----------------------------------------------------------------

/**
 * The per-minute budgets of a preview, in memory. An attempt counts its runs
 * in its journal (N-SEC-07); a preview has no journal and must not grow one,
 * so the window lives here: runs keyed by teacher AND evaluation (one budget
 * for all the items, like an attempt's), compilations likewise under a key
 * of their own, gradings by teacher. It protects the runner from a
 * held-down button, not from a determined colleague (`budget.ts`).
 */
const budgets = new Budget();

/** Spends one unit of `key`, or throws `429 rate_limited`. */
const budget = {
  spend(key: string, limit: number, now: Date): void {
    if (!budgets.spend(key, limit, now)) {
      throw new PreviewError("rate_limited", 429, { retryAfterS: BUDGET_RETRY_AFTER_S });
    }
  },
};

/** A student's run budget when the question publishes none (`live/runs.ts`). */
const DEFAULT_RUNS_PER_MINUTE = 10;

/**
 * Gradings per minute and teacher. A grading may run every code question of
 * the evaluation with all its cases, so it is the expensive call; ten a
 * minute is far above what a person clicking "Submit" does.
 */
export const GRADES_PER_MINUTE = 10;

// --- Starting ---------------------------------------------------------------

/** A fresh seed, in the range an attempt's is drawn in. */
export function drawPreviewSeed(): number {
  return randomInt(0, 0x7fffffff);
}

/**
 * `POST /evaluations/:id/preview`: the evaluation as a student with an
 * attempt of `seed` would get it, with the clock the preview counts down.
 */
export async function startPreview(
  db: Db,
  evaluation: EvaluationRecord,
  now: Date,
  seed: number,
): Promise<EvaluationPreview> {
  const settings = settingsOf(evaluation);
  // One read: the view and the versions it is checked against are the same items.
  const items = await joinedItems(db, evaluation.id);
  // ADR-144 §7: the stateless preview alone lists the selection.
  const view = await live.previewView(db, evaluation, now, { seed, instances: {} }, items, await providedDocumentsOf(db, evaluation.id));
  return {
    seed,
    durationS: previewDurationS({
      timing: settings.timing,
      durationS: evaluation.durationS,
      opensAt: evaluation.opensAt,
      closesAt: evaluation.closesAt,
      closesAtShiftS: evaluation.closesAtShiftS,
    }),
    view,
    versions: Object.fromEntries(items.map((j) => [j.item.id, j.version.number ?? 0])),
  };
}

/**
 * `GET /evaluations/:id/preview/items/:itemId`: one item, at the version the
 * evaluation froze, as a student will see it (issue #127). Seed 0 and no
 * shuffle, like the question editor's preview (decision D19), and through
 * `studentView` — the one student exit (invariant 4). The item is looked up
 * INSIDE the evaluation the guard loaded, so an item of another evaluation
 * is a 404 like a missing one (invariant 6), whoever owns its pool.
 */
export async function itemPreview(
  db: Db,
  evaluation: EvaluationRecord,
  itemId: string,
): Promise<ItemPreview> {
  const { joined, input } = await previewedItem(db, evaluation, itemId);
  return {
    itemId: joined.item.id,
    type: input.type,
    versionNumber: joined.version.number ?? 0,
    points: joined.item.points,
    student: live.studentView(input),
  };
}

/**
 * The key of that same item preview, for its "Show answers": the one a
 * student reads once the key is shown (ADR-037), for the same view, with
 * the explanation of that instance (#554). A teacher route only.
 */
export async function itemSolution(
  db: Db,
  evaluation: EvaluationRecord,
  itemId: string,
): Promise<PreviewSolution> {
  const { input, explanation } = await previewedItem(db, evaluation, itemId);
  return { solution: live.studentSolutionView(input), explanation: explanationOrNull(explanation) };
}

/** One item at its frozen version, in the teacher preview's view. */
async function previewedItem(db: Db, evaluation: EvaluationRecord, itemId: string) {
  const joined = await joinedItem(db, evaluation.id, itemId);
  if (!joined) throw notFound();
  const view = live.teacherPreviewView(joined.item.id);
  // A parameterized question shows the instance of the view's seed (ADR-056).
  const { version, explanation } = instanceOf(joined.question.type, joined.version, view);
  return {
    joined,
    input: { type: joined.question.type, version, ...view },
    explanation,
  };
}

// --- Running ------------------------------------------------------------------

/**
 * One item of the evaluation as the preview of `seed` shows it: the one view
 * of an attempt's item (ADR-097), on the instance of that seed — the preview
 * stores nothing, so the values are drawn again (ADR-056 §5).
 */
async function previewItem(db: Db, evaluation: EvaluationRecord, itemId: string, seed: number) {
  const joined = await joinedItem(db, evaluation.id, itemId);
  // An item of another evaluation is indistinguishable from none (invariant 6).
  if (!joined) throw notFound();
  const { config, view } = live.attemptItemView(evaluation, joined, { seed, instances: {} });
  return {
    joined,
    type: typeOf(joined.question.type),
    config,
    view,
    // What the Run button may see: the published half, never the hidden one.
    // A runnable type is never shuffleable, as `live/runs.ts` reads it too.
    student: runnableView(live.studentViewOf(joined.question.type, config, view)),
  };
}

function finalizeContext(
  evaluation: EvaluationRecord,
  item: JoinedItem,
  seed: number,
  now: Date,
): FinalizeContext {
  return {
    seed,
    itemId: item.item.id,
    attemptId: live.PREVIEW_ATTEMPT_ID,
    itemPoints: item.item.points,
    now,
    // The same per-type settings as the grading pass (an mcq's policy).
    defaults: gradeDefaults(evaluation),
  };
}

/**
 * `POST /evaluations/:id/preview/run`: the student's Run button, the VISIBLE
 * cases only (or the teacher's own stdin), the source rebuilt server-side.
 */
export async function runPreview(
  db: Db,
  input: {
    runner: RunnerService;
    evaluation: EvaluationRecord;
    userId: string;
    seed: number;
    itemId: string;
    regions: string[];
    stdin?: string | undefined;
    args?: string[] | undefined;
    compileOnly?: boolean | undefined;
    now: Date;
  },
): Promise<RunnerResultEvent["result"]> {
  const { evaluation, now } = input;
  const { joined, type, config, student } = await previewItem(db, evaluation, input.itemId, input.seed);
  if (runButton(type, student) !== "run") throw notRunnable();
  // A compilation spends its own, larger budget, never a test run's
  // (ADR-024, addendum of 2026-09-25) — the attempt's rule, keyed apart.
  const runs = student.runsPerMinute ?? DEFAULT_RUNS_PER_MINUTE;
  if (input.compileOnly === true) {
    budget.spend(`compile:${input.userId}:${evaluation.id}`, compilesPerMinute(runs), now);
  } else {
    budget.spend(`run:${input.userId}:${evaluation.id}`, runs, now);
  }
  const answer = type.answerSchema.safeParse({ regions: input.regions });
  if (!answer.success) {
    throw new PreviewError("answer_invalid", 422, { details: answer.error.issues });
  }
  const ctx = finalizeContext(evaluation, joined, input.seed, now);
  const visible = type.interactiveRequest?.(config, answer.data, ctx) ?? null;
  if (visible === null) throw notRunnable();
  const request = visibleRunRequest(visible, input);
  let outcome: RunnerOutcome;
  try {
    outcome = await input.runner.run(request);
  } catch (error) {
    throw runnerDown(error) ?? error;
  }
  return visibleRunResult(request, outcome, student, input.stdin !== undefined);
}

/**
 * `POST /evaluations/:id/preview/simulate`: the Simulate button of a type
 * that builds its own request (ADR-019), from the stored config and the
 * parsed answer (invariant 14).
 */
export async function simulatePreview(
  db: Db,
  input: {
    runner: RunnerService;
    evaluation: EvaluationRecord;
    userId: string;
    seed: number;
    itemId: string;
    answer: unknown;
    now: Date;
  },
): Promise<InteractiveOutcome> {
  const { evaluation, now } = input;
  const { joined, type, config, view, student } = await previewItem(db, evaluation, input.itemId, input.seed);
  // The second test is implied by the first; it is there for TypeScript's narrowing.
  if (runButton(type, student) !== "simulate" || !type.interactiveRequest) throw notRunnable();
  budget.spend(
    `run:${input.userId}:${evaluation.id}`,
    student.simulationsPerMinute ?? student.runsPerMinute ?? DEFAULT_RUNS_PER_MINUTE,
    now,
  );
  // In the view the preview player showed, back to canonical (ADR-097).
  const entry = live.answerFromStudent(joined.question.type, config, view, input.answer);
  if ("issues" in entry) throw new PreviewError("answer_invalid", 422, { details: entry.issues });
  const built = type.interactiveRequest(
    config,
    entry.answer,
    finalizeContext(evaluation, joined, input.seed, now),
  );
  if (built === null) {
    throw new PreviewError("nothing_to_run", 422, { message: "this answer has nothing to run yet" });
  }
  let outcome: RunnerOutcome;
  try {
    outcome = await input.runner.run({ ...built, priority: "interactive" });
  } catch (error) {
    throw runnerDown(error) ?? error;
  }
  // Reduced as the student's own route reduces it: the player reads one shape.
  return simulateResult(type, config, outcome);
}

// --- Grading ------------------------------------------------------------------

interface ItemOutcome {
  status: PreviewItemStatus;
  points: number | null;
  details: unknown;
  /** `manual` only: why the grader proposed (`GradedResult.comment`). */
  comment?: string;
}

const ungraded = (status: PreviewItemStatus): ItemOutcome => ({ status, points: null, details: null });

/** One answer through both halves of a grading, exactly as the grading pass runs them. */
async function gradeItem(
  runner: RunnerService,
  evaluation: EvaluationRecord,
  item: JoinedItem,
  seed: number,
  /**
   * The item as the preview player showed it (`attemptItemView`, ADR-097):
   * its instance's config, and the view the answer names positions in.
   */
  shown: Pick<ReturnType<typeof live.attemptItemView>, "config" | "view">,
  coordinates: AnswerCoordinates | undefined,
  payload: unknown,
  now: Date,
  log: (err: unknown, msg: string) => void,
): Promise<ItemOutcome> {
  const type = typeOf(item.question.type);
  const { config, view } = shown;
  // An opinion question has nothing to be right about (ADR-014 addendum).
  if (!hasKey(item.question.type, config)) return ungraded("no_key");
  // F-GRADE-01: an item never touched is worth zero, and it is settled.
  if (payload === undefined) return { status: "graded", points: 0, details: null };

  let answer: unknown = null;
  if (payload !== null) {
    // Graded canonical, as the grading pass reads a stored answer.
    const entry = live.answerFromStudent(item.question.type, config, view, payload, coordinates);
    if ("issues" in entry) return { status: "answer_invalid", points: 0, details: null };
    answer = entry.answer;
  }

  const ctx = finalizeContext(evaluation, item, seed, now);
  // A proposal is not a grade: a person decides it (issue #267).
  const settle = (result: GradedResult<unknown>): ItemOutcome =>
    result.state === "proposed"
      ? {
          status: "manual",
          points: null,
          details: result.details,
          ...(result.comment ? { comment: result.comment } : {}),
        }
      : {
          status: "graded",
          // Stored raw, as the grading pass writes it (ADR-108).
          points: itemPoints(result.points),
          details: result.details,
        };
  try {
    const first = await type.grade(config, answer, { ...ctx, runner });
    if (first.kind === "graded") return settle(first);
    if (first.via === "llm") return ungraded("llm_unavailable");
    if (!type.finalizeRunner) return ungraded("runner_unavailable");
    // The WHOLE request, hidden cases included: this is the final grading,
    // but a teacher waits for it, so it runs interactive (ADR-101).
    const outcome = await runner.run({ ...first.request, priority: "interactive" });
    return settle(type.finalizeRunner(config, answer, { ...ctx, finalizeState: first.finalizeState }, outcome));
  } catch (error) {
    if (error instanceof RunnerUnavailable || error instanceof RunnerBusy) {
      return ungraded("runner_unavailable");
    }
    log(error, "preview: grader threw");
    return ungraded("grader_error");
  }
}

/**
 * `POST /evaluations/:id/preview/grade`: every item of the evaluation graded
 * under its settings, and the full correction — whatever the feedback policy
 * says, because the reader is the teacher who wrote the key — as a student
 * would read it: a hidden case's run stays closed (ADR-096).
 *
 * The items come back in the order the preview was played in, which the seed
 * alone determines. Grading is sequential: a real grading pass runs the
 * runner at low priority for the same reason — one teacher's rehearsal must
 * not take every container a class is using.
 */
export async function gradePreview(
  db: Db,
  input: {
    runner: RunnerService;
    evaluation: EvaluationRecord;
    userId: string;
    seed: number;
    answers: Readonly<Record<string, unknown>>;
    /** ADR-097: the client's `AnswerCoordinates` marker. */
    coordinates?: AnswerCoordinates | undefined;
    now: Date;
    log: (err: unknown, msg: string) => void;
  },
): Promise<PreviewCorrection> {
  const { evaluation, seed, now } = input;
  budget.spend(`grade:${input.userId}`, GRADES_PER_MINUTE, now);

  const view = await live.previewView(db, evaluation, now, { seed, instances: {} });
  const byId = new Map((await joinedItems(db, evaluation.id)).map((i) => [i.item.id, i]));
  // An answer to an item this evaluation does not hold is a stale tab (the
  // teacher edited the structure since): it is ignored, never trusted.
  const answers = new Map(Object.entries(input.answers));

  const items: PreviewCorrectionItem[] = [];
  const scored: { points: number; counting: ItemCounting }[] = [];
  let pending = 0;
  for (const [rank, shown] of view.items.entries()) {
    const item = byId.get(shown.id);
    // Removed between the two reads (a draft stays editable during a
    // preview): there is nothing left to grade, and no reason to fail.
    if (!item) continue;
    const payload = answers.has(shown.id) ? answers.get(shown.id) : undefined;
    // The instance and the view the player showed: the same seed draws the
    // same values (ADR-056 §5) and the same shuffle (ADR-097).
    const served = live.attemptItemView(evaluation, item, { seed, instances: {} });
    const { instance } = served;
    const outcome = await gradeItem(
      input.runner,
      evaluation,
      item,
      seed,
      served,
      input.coordinates,
      payload,
      now,
      input.log,
    );
    if (outcome.points !== null) scored.push({ points: outcome.points, counting: item.item.counting });
    // An answer to grade by hand is expected, not a failure: not counted here.
    if (!["graded", "no_key", "manual"].includes(outcome.status)) pending += 1;
    items.push({
      itemId: shown.id,
      position: rank,
      type: item.question.type,
      status: outcome.status,
      // As the student's copy shows it: a bonus floored (ADR-108).
      points: outcome.points === null ? null : shownPoints(outcome.points, item.item.counting),
      maxPoints: item.item.points,
      verdict:
        outcome.status === "graded" && outcome.points !== null
          ? verdictOf({ points: outcome.points, maxPoints: item.item.points, state: "validated" })
          : null,
      // The very payload the player showed: the same builder, the same seed.
      student: shown.student,
      answer: payload ?? null,
      // As the student's own feedback page builds it (`results/service.ts`):
      // the student's key, without what stays the teacher's (ADR-037).
      // In the view the answer names its choices in (ADR-097).
      solution: outcome.status === "no_key" ? null : live.studentSolutionViewOf(item.question.type, served.config, served.view),
      explanation: explanationOrNull(instance.explanation),
      // As a student reads them under the most open policy: a hidden case
      // is its verdict alone, never its input nor its output (ADR-096).
      details: openStudentDetails(item.question.type, outcome.details ?? null),
      ...(outcome.comment === undefined ? {} : { comment: outcome.comment }),
    });
  }

  // The total the student's own results would show: floored at 0 (ADR-026).
  const points = attemptTotal(scored);
  const totalPoints = evaluationTotal(view.items);
  const scale = scaleOf(evaluation);
  return {
    seed,
    points,
    totalPoints,
    grade: gradeFromPoints(points, totalPoints, scale),
    scale,
    ungraded: pending,
    items,
  };
}
