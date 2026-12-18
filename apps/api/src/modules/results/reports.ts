/**
 * The `results` module's business layer (PLAN-MVP §4.6, §7.1).
 *
 * Three responsibilities of this service:
 *
 *   - the GRADE. It is never computed in a route: points come from the
 *     validated gradings, the scale from `evaluations.grading_scale`, and the
 *     conversion from `@quiz/domain#gradeFromPoints` (§10). The student home
 *     and grade change notifications read released grades in `grading/released.ts`;
 *   - the RELEASE. One transaction writes the frozen snapshot
 *     (`released_grades`) and `released_at` together, so a half-released
 *     evaluation cannot exist (docs/05 §5.3, F-RES-04);
 *   - the FEEDBACK POLICY. {@link studentFeedback} applies the policy to a
 *     completed copy. It is the second half of the content gate of docs/05 §5.7:
 *     the key, the explanation, the teacher's comment and the hidden test
 *     bodies each leave the server only when the policy says so.
 *
 * `results` owns no table. It reads `gradings` (the `grading` module's),
 * `answers` and `attempts` (`live`'s) and `evaluations` (`evaluation`'s) by
 * join. The release pair of `evaluations`, which is what a release IS, is
 * written through the `evaluation` module's narrow writers (`setRelease`,
 * `clearRelease`, `setModifiedAfterRelease`), never by an UPDATE of its own.
 */
import { and, asc, countDistinct, eq, inArray, notExists, sql } from "drizzle-orm";

import type {
  ByQuestion,
  ContestationWindowBody,
  FeedbackPolicy,
  GradingScale,
  ReleasedGrades,
  ResultRow,
  ResultsItem,
  ResultsView,
  RetakeStatus,
  ReviewItem,
  StaffCopy,
  StudentFeedback,
  StudentFeedbackItem,
  StudentResultItem,
  WindowInstantRefused,
} from "@quiz/contracts";
import {
  contestationClosesAt,
  contestationDaysOf,
  contestationWindowApplies,
  contestationWindowOpen,
  unitRefusal,
  windowExtendRefusal,
  evaluationTotal,
  attemptTotal,
  countsForStudent,
  shownPoints,
  correctionPublishRefusal,
  debrief,
  describe,
  feedbackGradeShown,
  GROUPED_BY_CHOICE,
  gradeFromPoints,
  histogram,
  inStatistics,
  isDebriefOpen,
  isEvaluationOpen,
  FINISHED_ATTEMPT_STATES,
  isEvaluationOver,
  isFinishedAttempt,
  latestAttempt,
  partialRetakesOn,
  retakeRefusal,
  retakeScopeOf,
  round2,
  type AttemptTally,
} from "@quiz/domain";

import { iso, isoOrNull } from "../../clock.js";
import type { Db } from "../../db/client.js";
import {
  answers,
  attempts,
  enrollments,
  evaluations,
  gradebookColumns,
  gradebookMarks,
  gradings,
  isStaffAttempt,
  practiceAttempt,
  staffShownNom,
} from "../../db/schema.js";
import { refusalClass, type Refusal } from "../http.js";
import {
  applyState,
  byId,
  cachedGrade,
  clearRelease,
  feedbackAvailable,
  feedbackOf,
  joinedItems,
  retakePolicyOf,
  retakesEnabled,
  scaleOf,
  seatsOf,
  setContestationWindow,
  setCorrectionPublished,
  setModifiedAfterRelease,
  setRelease,
  settingsOf,
  storedFeedbackOf,
  staffAttemptIds,
  staffRosterWithAttempt,
  type EvaluationRecord,
  type JoinedItem,
} from "../evaluation/service.js";
import { notifyMany, withdrawResultsNotifications } from "../notifications/service.js";
import {
  attemptCounts,
  cellUnit,
  contestationsOfAttempt,
  gradingFigures,
  keptAttempts,
  openContestationCounts,
  pairKey,
  studentContestationOf,
  standingsOf,
  studentAttempts,
  validatedGradings,
  validatedOfAttempt,
  type GradingRecord,
  type PairKey,
} from "../grading/service.js";
import {
  answeredBy,
  answerToStudent,
  attemptItemView,
  orderItems,
  purgeIntegrityJournal,
  solutionView,
  studentView,
  studentViewOf,
} from "../live/service.js";
import { exampleInstance, explanationOrNull, isParameterized, typeOf } from "../pool/service.js";

import { correctionOf, filterDetails, type CorrectionAudience } from "./correction/item.js";

/**
 * Everything this module refuses, by code: its status and, where the
 * refusal reads the same wherever it is thrown, its message.
 */
const REFUSALS = {
  not_releasable: [409],
  not_over: [409],
  // "Publish the correction" on an exam or a poll (ADR-050): never, whatever the state.
  correction_not_allowed: [422],
  // …and on an exercise that is not running (not yet, or no more).
  correction_not_open: [409, "only a running exercise publishes its correction early"],
  // The student's own copy (ADR-112 amendment of 2026-11-03): only of what
  // the feedback page shows (`reason`, its refusal), never of a practice attempt.
  feedback_pending: [409, "the feedback page shows nothing of this attempt yet"],
  practice_attempt: [409, "a practice attempt has no copy"],
  // ADR-139: the owner's window acts, on a released exam whose results the
  // students read; an extension lies ahead, at most 90 days (`reason`).
  window_unavailable: [409, "this evaluation has no contestation window to change"],
  window_instant: [422, "the window closes at a later instant, at most 90 days ahead"],
} satisfies Record<string, Refusal>;

export class ResultsError extends refusalClass("ResultsError", REFUSALS) {}

export class NotReleasable extends ResultsError {
  constructor(message: string) {
    super("not_releasable", message);
  }
}

/** Closed, being graded or released: the rule the web reads too (`isEvaluationOver`). */
const isOver = (evaluation: EvaluationRecord): boolean => isEvaluationOver(evaluation.state);

/** The correction of this exercise was published while it ran (ADR-050). */
const correctionPublished = (evaluation: EvaluationRecord): boolean =>
  evaluation.correctionPublishedAt !== null;


// --- The grade table ------------------------------------------------------

/** A row as computed, before the view adds its open contestations (ADR-139); the CSV reads it so. */
type ComputedRow = Omit<ResultRow, "openContestations">;

interface ComputedResults {
  totalPoints: number;
  scale: GradingScale;
  items: ResultsItem[];
  rows: ComputedRow[];
}

/**
 * Every row of the grade table, including the students who never showed up
 * (F-RES-02: the export is the class list, not the attempt list).
 */
async function computeResults(
  db: Db,
  evaluation: EvaluationRecord,
): Promise<ComputedResults> {
  const items = await joinedItems(db, evaluation.id);
  const totalPoints = evaluationTotal(items.map((i) => i.item));
  const scale = scaleOf(evaluation);

  const roster = await db
    .select({
      seatId: enrollments.id,
      userId: enrollments.userId,
      nom: staffShownNom,
      prenom: enrollments.prenom,
      email: enrollments.email,
    })
    .from(enrollments)
    .where(and(seatsOf(evaluation), eq(enrollments.staff, false)))
    .orderBy(asc(staffShownNom), asc(enrollments.prenom));
  /*
   * The teacher's own test walk, appended after the class and flagged
   * (ADR-018). It is a ROW because the teacher wants to read the grade their
   * own answers earned; it is not a STUDENT, so `resultsView` keeps it out
   * of the statistics, `itemViews` out of the success rates, the CSV out of
   * the file and the release out of the frozen snapshot.
   */
  const staffSeats = await staffRosterWithAttempt(db, evaluation);

  // The attempt that COUNTS for each student: their only one, or with
  // retakes the best or the last (F-EVAL-15, ADR-025). The grade, the CSV,
  // the release and the statistics all read this one map.
  const byUser = await keptAttempts(db, evaluation);
  const staffAttempts = await staffAttemptIds(db, evaluation);
  const validated = await validatedGradings(db, evaluation.id);
  const excused = await excusedSeats(db, evaluation.id);

  const rows: ComputedRow[] = [];
  const seats = [
    ...roster.map((entry) => ({ ...entry, staff: false })),
    ...staffSeats.map((entry) => ({ ...entry, staff: true })),
  ];
  for (const entry of seats) {
    if (entry.userId === null) continue;
    const attempt = byUser.get(entry.userId) ?? null;
    const perItem: Record<string, number> = {};
    if (attempt) {
      for (const item of items) {
        const grading = validated.get(pairKey(attempt.id, item.item.id));
        if (!grading) continue;
        // As the student's copy shows it: a bonus floored (ADR-108).
        perItem[item.item.id] = shownPoints(grading.points, item.item.counting);
      }
    }
    // Per item, the points as graded — negative ones included (ADR-026);
    // the total is `attemptTotal`'s, floored at 0, and the grade comes from it.
    const points = attemptTotal(
      items.flatMap((i) => {
        const p = perItem[i.item.id];
        return p === undefined ? [] : [{ points: p, counting: i.item.counting }];
      }),
    );
    rows.push({
      userId: entry.userId,
      displayName: `${entry.prenom} ${entry.nom}`.trim() || entry.email,
      lastName: entry.nom,
      firstName: entry.prenom,
      email: entry.email,
      attemptId: attempt?.id ?? null,
      perItem,
      points,
      grade: gradeFromPoints(points, totalPoints, scale),
      durationS: durationOf(attempt),
      state: attempt ? attempt.state : "absent",
      staff: entry.staff,
      enrollmentId: entry.seatId,
      excused: excused.get(entry.seatId) ?? null,
      origin: attempt?.origin ?? "digital",
    });
  }

  return {
    totalPoints,
    scale,
    items: itemViews(items, validated, countedAttempts(byUser, staffAttempts)),
    rows,
  };
}

/**
 * The `excused` gradebook marks on the evaluation's column, by roster line,
 * with their staff-only comment (#969, ADR-074 amendment of 2026-10-29):
 * read by join, the table is the gradebook's, which alone writes it.
 */
async function excusedSeats(db: Db, evaluationId: string): Promise<Map<string, { comment: string | null }>> {
  const marks = await db
    .select({ enrollmentId: gradebookMarks.enrollmentId, comment: gradebookMarks.comment })
    .from(gradebookMarks)
    .innerJoin(gradebookColumns, eq(gradebookColumns.id, gradebookMarks.columnId))
    .where(and(eq(gradebookColumns.evaluationId, evaluationId), eq(gradebookMarks.kind, "excused")));
  return new Map(marks.map((m) => [m.enrollmentId, { comment: m.comment }]));
}

/**
 * The attempts the statistics count: each student's kept attempt, and not a
 * teacher's own test (ADR-018). With retakes, the per-question figures are
 * those of the attempts the grades come from — one per student — not of
 * every try (ADR-025).
 */
function countedAttempts(
  kept: ReadonlyMap<string, { id: string }>,
  staffAttempts: ReadonlySet<string>,
): Set<string> {
  return new Set([...kept.values()].map((a) => a.id).filter((id) => !staffAttempts.has(id)));
}

function durationOf(
  attempt: { startedAt: Date | null; submittedAt: Date | null; closedAt: Date | null } | null,
): number | null {
  if (!attempt?.startedAt) return null;
  const end = attempt.submittedAt ?? attempt.closedAt;
  if (!end) return null;
  return Math.max(0, Math.round((end.getTime() - attempt.startedAt.getTime()) / 1000));
}

/**
 * Per-item success rate: the mean of `points / maxPoints` over the CLASS —
 * the `counted` attempts, one per student (see {@link countedAttempts}). The
 * teachers' own test walks (ADR-018) are not among them: a teacher who knows
 * the key would otherwise pull every rate up.
 */
function itemViews(
  items: readonly JoinedItem[],
  validated: ReadonlyMap<PairKey, GradingRecord>,
  counted: ReadonlySet<string>,
): ResultsItem[] {
  const sums = new Map<string, { sum: number; n: number }>();
  for (const grading of validated.values()) {
    if (!counted.has(grading.attemptId)) continue;
    if (grading.maxPoints <= 0) continue;
    const acc = sums.get(grading.itemId) ?? { sum: 0, n: 0 };
    acc.sum += grading.points / grading.maxPoints;
    acc.n += 1;
    sums.set(grading.itemId, acc);
  }
  return items.map((i) => {
    const acc = sums.get(i.item.id);
    return {
      id: i.item.id,
      position: i.item.position,
      internalName: i.question.internalName,
      type: i.question.type,
      points: i.item.points,
      counting: i.item.counting,
      successRate: acc && acc.n > 0 ? round2(acc.sum / acc.n) : null,
    };
  });
}

export async function resultsView(db: Db, evaluation: EvaluationRecord): Promise<ResultsView> {
  const [computed, practisedCount, contested] = await Promise.all([
    computeResults(db, evaluation),
    practisedCountOf(db, evaluation),
    openContestationCounts(db, [evaluation.id]),
  ]);
  // Absent students count in the mean: a 1.0 that is not in the statistics
  // would flatter every class average (F-RES-01). A teacher's own test does
  // NOT: it is not a member of the class (ADR-018); nor does an excused
  // student, whom the teacher let off (#969). The web's grade-table filter
  // by histogram bar (ResultsView, `inStatistics`) keeps the same rows, and
  // buckets them with `histogramBucket` at the same default step: pass a
  // step here and there together, or the table and the bars disagree.
  const grades = computed.rows.filter(inStatistics).map((r) => r.grade);
  const stats = describe(grades);
  return {
    evaluationId: evaluation.id,
    title: evaluation.title,
    totalPoints: computed.totalPoints,
    scale: computed.scale,
    released: evaluation.releasedAt !== null,
    releasedAt: isoOrNull(evaluation.releasedAt),
    modifiedAfterRelease: evaluation.modifiedAfterRelease,
    items: computed.items,
    // ADR-139: the open contestations of each row's counted attempt; never in the CSV.
    rows: computed.rows.map((row) => ({
      ...row,
      openContestations: row.attemptId === null ? 0 : (contested.byAttempt.get(row.attemptId) ?? 0),
    })),
    stats: { ...stats, histogram: histogram(grades) },
    practisedCount,
    openContestations: contested.byEvaluation.get(evaluation.id) ?? 0,
    contestationClosesAt: isoOrNull(evaluation.contestationClosesAt),
    contestationApplies: windowApplies(evaluation, evaluation.releasedAt !== null),
  };
}

/**
 * ADR-122: how many students — not staff seats — started a practice attempt
 * after the due date (an exam's too, ADR-142). Shown beside the grade
 * table, never in it.
 */
async function practisedCountOf(db: Db, evaluation: EvaluationRecord): Promise<number> {
  const [row] = await db
    .select({ n: countDistinct(attempts.userId) })
    .from(attempts)
    .innerJoin(evaluations, eq(evaluations.id, attempts.evaluationId))
    .where(and(eq(attempts.evaluationId, evaluation.id), practiceAttempt, sql`not ${isStaffAttempt}`));
  return row?.n ?? 0;
}

// --- Release (F-RES-04, F-GRADE-09) --------------------------------------

type ReleasedListener = (db: Db, evaluation: EvaluationRecord, now: Date) => Promise<unknown>;
const releasedListeners = new Set<ReleasedListener>();

/**
 * Called after every commit of {@link releaseResults}, the first release and
 * a re-release alike. The `drill` module registers here (ADR-041 §1), so
 * that `results` never imports it. A listener that throws is logged and
 * ignored: the release has committed.
 */
export function onResultsReleased(listener: ReleasedListener): void {
  releasedListeners.add(listener);
}

/**
 * The release, in ONE transaction: the frozen snapshot and the instant are
 * written together, the state moves to `released`, and the integrity
 * journal is deleted (ADR-088; `journalPurged` counts its rows). Idempotent — releasing
 * an already released evaluation recomputes the snapshot, clears
 * `modified_after_release` and keeps the ORIGINAL `released_at`, which is the
 * date the students were told about.
 */
export async function releaseResults(
  db: Db,
  evaluation: EvaluationRecord,
  now: Date,
): Promise<{ releasedAt: Date; rows: number; journalPurged: number }> {
  if (!isOver(evaluation)) {
    throw new NotReleasable("an evaluation is released once it is closed");
  }
  // A poll is never released (06, row 16): it would write a grade for the
  // whole classroom under a title that is its question's internal name (#305).
  if (evaluation.mode === "poll") throw new NotReleasable("a poll is never released");
  const computed = await computeResults(db, evaluation);
  const releasedAt = evaluation.releasedAt ?? now;
  const snapshot: ReleasedGrades = {
    releasedAt: iso(releasedAt),
    totalPoints: computed.totalPoints,
    scale: computed.scale,
    // The frozen snapshot is the CLASS's grades (docs/05 §5.3); a teacher's own
    // test is not one of them and has nothing to freeze (ADR-018).
    rows: computed.rows
      .filter((r) => !r.staff)
      .map((r) => ({
        attemptId: r.attemptId,
        userId: r.userId,
        points: r.points,
        grade: r.grade,
        perItem: r.perItem,
      })),
  };
  // ADR-088: the integrity journal has served the correction; it goes with
  // the release, in its transaction. A re-release finds nothing left.
  const journalPurged = await db.transaction(async (tx) => {
    await setRelease(
      tx,
      evaluation.id,
      { releasedAt, releasedGrades: snapshot, contestationClosesAt: contestationWindowOf(evaluation, now) },
      now,
    );
    return purgeIntegrityJournal(tx, evaluation.id);
  });
  // ADR-041 §1: an exam's questions become drill cards at the release, never
  // before — the drill module listens here. Best-effort like the
  // notification below.
  for (const listener of releasedListeners) {
    try {
      await listener(db, evaluation, now);
    } catch (err) {
      console.error(`results: a release listener of ${evaluation.id} failed`, err);
    }
  }
  // F-GRADE-09: the students are told — on the FIRST release only. A
  // re-release keeps the original `released_at`, the date they were told
  // about, and telling them twice would announce nothing new. Only a student
  // with an attempt has a feedback page to open; an absent one is not told.
  // A teacher's staff seat with an attempt is told too, of its own copy
  // (ADR-018, amended 2026-11-17): beside the snapshot, never in it.
  //
  // Best-effort (ADR-030 §h): the release has committed, and a notification
  // that fails is logged, never thrown at the teacher who released.
  if (evaluation.releasedAt === null) {
    try {
      await notifyMany(
        db,
        computed.rows.flatMap((row) =>
          row.attemptId === null
            ? []
            : [
                {
                  userId: row.userId,
                  payload: {
                    kind: "results_released" as const,
                    evaluationId: evaluation.id,
                    evaluationTitle: evaluation.title,
                    attemptId: row.attemptId,
                  },
                },
              ],
        ),
      );
    } catch (err) {
      // The service layer has no logger (as `realtime/bus.ts`): stderr.
      console.error(`results: telling the students of the release of ${evaluation.id} failed`, err);
    }
  }
  return { releasedAt, rows: snapshot.rows.length, journalPurged };
}

/**
 * ADR-139: whether a contestation window applies to `evaluation`, released
 * or about to be (`released`) — the one predicate of `@quiz/domain`,
 * `contestationWindowApplies`, on its policy parsed once (an exam's
 * effective policy is its stored one, ADR-124).
 */
function windowApplies(evaluation: EvaluationRecord, released: boolean, policy = storedFeedbackOf(evaluation)): boolean {
  return contestationWindowApplies({ exam: evaluation.mode === "exam", released, when: policy.when });
}

/**
 * ADR-139: the closing instant of the contestation window a release at
 * `now` opens — where a window applies and its days are > 0 — or null.
 * Written only where none is stored (`setRelease`), so a re-release, or a
 * release after an unrelease, never moves it.
 */
function contestationWindowOf(evaluation: EvaluationRecord, now: Date): Date | null {
  const policy = storedFeedbackOf(evaluation);
  return windowApplies(evaluation, true, policy) ? contestationClosesAt(now, contestationDaysOf(policy)) : null;
}

/**
 * ADR-139: the owner's two acts on the contestation window of a released
 * exam whose students read results — close it now (the server's clock), or
 * move its closing instant to a later one, at most 90 days ahead (`422
 * window_instant` with the domain's `reason`); extending may reopen a
 * closed window, or open one where the release opened none. Anything else
 * is `409 window_unavailable`. The open contestations are left as they
 * are: closing stops new ones only.
 */
export async function changeContestationWindow(
  db: Db,
  evaluation: EvaluationRecord,
  body: ContestationWindowBody,
  now: Date,
): Promise<Date> {
  if (!windowApplies(evaluation, evaluation.releasedAt !== null)) throw new ResultsError("window_unavailable");
  const closesAt = body.action === "close" ? now : new Date(body.closesAt);
  if (body.action === "extend") {
    const refusal = windowExtendRefusal(closesAt, now);
    if (refusal !== null) {
      throw new ResultsError("window_instant", undefined, { reason: refusal } satisfies Pick<WindowInstantRefused, "reason">);
    }
  }
  // The UPDATE says "a released exam" again: an unrelease committing in between is seen.
  if (!(await setContestationWindow(db, evaluation.id, closesAt, now))) throw new ResultsError("window_unavailable");
  return closesAt;
}

/**
 * Withdrawing a release: the students stop seeing anything again.
 *
 * The release pair is cleared FIRST and the state moved after, through
 * `applyState` — the one definition of the arrow `released → closed`
 * (§5.1). An interruption between the two therefore leaves an evaluation
 * that says `released` but shows nothing, never one that says `closed` and
 * still serves the grades.
 */
export async function unreleaseResults(
  db: Db,
  evaluation: EvaluationRecord,
  now: Date,
): Promise<void> {
  // Both or neither: a cleared `released_at` on a row still `released`
  // would leave the two readings of "released" disagreeing.
  await db.transaction(async (tx) => {
    await clearRelease(tx, evaluation.id, now);
    await applyState(tx, evaluation, "closed", now);
  });
  // The bells that announced it, or a correction of it, would open a page
  // that shows nothing now.
  await withdrawResultsNotifications(db, evaluation.id);
}

/**
 * F-GRADE-09: a correction that lands after the release marks the evaluation
 * "modified after publication". The students see the new grade — the flag is
 * what tells the teacher to re-publish (or to explain).
 */
export async function markModifiedAfterRelease(
  db: Db,
  evaluation: EvaluationRecord,
  now: Date,
): Promise<boolean> {
  // Re-read by the UPDATE, not trusted from `evaluation`, which the caller
  // loaded before its own writes (a release may have committed since).
  return setModifiedAfterRelease(db, evaluation.id, now);
}

// --- Publishing the correction of a running exercise (ADR-050) ----------

/**
 * "Publish the correction" of an exercise that still runs: the class
 * debrief opens ({@link byQuestion}) and each student's own correction
 * follows the feedback policy as if released ({@link feedbackAvailable}).
 * Irreversible, and idempotent: a second call — a double click, a colleague
 * — answers the first publication's instant and does nothing else
 * (`first: false`), as a re-release keeps the original `released_at`.
 *
 * `toGrade` lists the finished attempts nothing has graded yet, for the
 * caller to send to the grading pass: without retakes, a hand-in waited for
 * the close. From now on each hand-in is graded alone
 * (`live.gradeAtHandIn`).
 */
export async function publishCorrection(
  db: Db,
  evaluation: EvaluationRecord,
  now: Date,
): Promise<{ publishedAt: Date; first: boolean; toGrade: string[] }> {
  const refusal = correctionPublishRefusal(evaluation);
  if (refusal === "exam" || refusal === "poll") {
    throw new ResultsError("correction_not_allowed", `the correction of a ${refusal} is never published early`, { reason: refusal });
  }
  if (!(await setCorrectionPublished(db, evaluation.id, now))) {
    // Published already (the first instant is the answer), or not running.
    const at = (await byId(db, evaluation.id))?.correctionPublishedAt ?? null;
    if (at === null) throw new ResultsError("correction_not_open");
    return { publishedAt: at, first: false, toGrade: [] };
  }
  const ungraded = await db
    .select({ id: attempts.id })
    .from(attempts)
    .where(
      and(
        eq(attempts.evaluationId, evaluation.id),
        inArray(attempts.state, [...FINISHED_ATTEMPT_STATES]),
        notExists(
          db.select({ id: gradings.id }).from(gradings).where(eq(gradings.attemptId, attempts.id)),
        ),
      ),
    );
  return { publishedAt: now, first: true, toGrade: ungraded.map((a) => a.id) };
}

// --- Per-question view (F-RES-03) ----------------------------------------

/**
 * The debrief of every item — the Results "Questions" tab and its projection
 * in class (ADR-033). Only once the evaluation is over: before, a projected
 * key would reach a student still answering, or one about to retake — unless
 * the teacher published the correction of an exercise, an explicit act
 * (ADR-050). While it still runs, it counts the FINISHED papers only: the
 * kept attempt falls back to one in progress when a student has none
 * finished (ADR-025 §3), and a paper still being written is nobody's result.
 */
export async function byQuestion(db: Db, evaluation: EvaluationRecord): Promise<ByQuestion[]> {
  if (!isDebriefOpen({ state: evaluation.state, correctionPublished: correctionPublished(evaluation) })) {
    throw new ResultsError("not_over", "the debrief of a question waits for the close");
  }
  const items = await joinedItems(db, evaluation.id);
  const validated = await validatedGradings(db, evaluation.id);
  // ADR-139 §15: the AI's agreement and the contestations, for the staff's
  // reading (the projection draws none); the class's official attempts.
  const figures = await gradingFigures(
    db,
    evaluation.id,
    items.map((i) => i.item.id),
  );
  // The class debrief is about the CLASS: the teacher's own rehearsal is not
  // in the success rates and not in the answer distributions (ADR-018).
  const staffAttempts = await staffAttemptIds(db, evaluation);
  // One attempt per student, the one that counts (ADR-025) — handed in, while
  // the exercise is still open (ADR-050).
  const kept = await keptAttempts(db, evaluation);
  const handedIn = isOver(evaluation)
    ? kept
    : new Map([...kept].filter(([, attempt]) => isFinishedAttempt(attempt.state)));
  const counted = countedAttempts(handedIn, staffAttempts);
  const views = itemViews(items, validated, counted);
  const answerRows =
    counted.size === 0
      ? []
      : await db.select().from(answers).where(inArray(answers.attemptId, [...counted]));
  const answerOf = new Map(answerRows.map((a) => [pairKey(a.attemptId, a.itemId), a]));
  // Hidden case names reach the wall as a student would read them (ADR-033).
  const { showHiddenCaseNames } = feedbackOf(evaluation);

  return items.map((item, index) => {
    // The question as the room reads it: of a parameterized one, the example
    // instance (seed 0), which the debrief names as such — every student had
    // their own numbers. Not the template: a formula on a wall is a worked
    // solution, a cloze's template is no question the type can draw, and
    // the example is the very draw publication validated. Its answers are
    // grouped by verdict only (ADR-056 §9): "2.6" is right for one student
    // and wrong for the next, so no group by what was written holds — only
    // an mcq's ticks stay, grouped by choice: choice B is the same formula,
    // with the same verdict, on every paper.
    const parameterized = isParameterized(item.version);
    const byText = parameterized && !GROUPED_BY_CHOICE.has(item.question.type);
    const example = exampleInstance(item.question.type, item.version);
    const { version } = example;
    const holdsAnswer = answeredBy(item);
    const type = typeOf(item.question.type);
    // Per attempt, so that what it wrote can take the verdict of its grading;
    // the per-type statistics come from the type itself (audit B-15).
    const tallies: AttemptTally[] = [];
    for (const attemptId of counted) {
      const cell = pairKey(attemptId, item.item.id);
      const answer = answerOf.get(cell);
      if (!answer || answer.skipped || !holdsAnswer(answer.payload)) {
        tallies.push({ grading: null, aggregate: {} });
        continue;
      }
      const grading = validated.get(cell);
      // A proposal is not a zero: the answer waits, and counts nowhere yet.
      if (!grading) continue;
      tallies.push({
        grading,
        aggregate:
          type.aggregate?.({
            answers: [answer.payload],
            details: [grading.details],
            showHiddenCaseNames,
          }) ?? {},
      });
    }
    const { outcomes, successRate, distribution, casePassRate } = debrief(tallies);
    return {
      item: views[index]!,
      papers: counted.size,
      ...(parameterized ? { parameterized } : {}),
      student: studentView({
        type: item.question.type,
        version,
        seed: 0,
        itemId: item.item.id,
        shuffle: false,
      }),
      solution: solutionView({
        type: item.question.type,
        version,
        seed: 0,
        itemId: item.item.id,
      }),
      explanation: explanationOrNull(example.explanation),
      outcomes,
      distribution: byText ? [] : distribution,
      casePassRate,
      successRate,
      avgMs: null,
      figures: figures.byItem.get(item.item.id)!,
      totalFigures: figures.total,
    };
  });
}

// --- Student feedback (F-RES-04, docs/05 §5.7) ---------------------------

/**
 * An exercise that allows retakes, while it still takes them (ADR-025) —
 * lobby, running or paused: the feedback page of a finished attempt carries
 * the next attempt beside the correction, which an exercise always shows at
 * the hand-in (ADR-124).
 */
function retakesOpen(evaluation: EvaluationRecord): boolean {
  return retakesEnabled(evaluation) && isEvaluationOpen(evaluation.state);
}

/**
 * Whether this student may start another attempt now, and why not: the
 * server's own rule (`retakeRefusal`), the one `POST /evaluations/:id/retake`
 * applies, so the results page offers exactly what the route would accept
 * (issues #120, #121).
 *
 * ADR-091: under the scope `to_review`, on the page of the LATEST attempt
 * once it is finished — the one a partial retake would follow — each
 * question's standing in the student's own order (`review`): an id, a rank
 * and a word, never a point, an answer or a key. Its presence is what offers
 * the retake of the questions to review; any other attempt's page offers the
 * plain retake.
 */
async function retakeOffer(
  db: Db,
  evaluation: EvaluationRecord,
  viewed: typeof attempts.$inferSelect,
  userId: string,
  now: Date,
): Promise<{ retake: RetakeStatus; review?: ReviewItem[] }> {
  const policy = retakePolicyOf(evaluation);
  const mine = (await studentAttempts(db, userId, [evaluation])).get(evaluation.id)?.all ?? [];
  const retake: RetakeStatus = {
    evaluationId: evaluation.id,
    keep: policy.keep,
    maxAttempts: policy.maxAttempts,
    attemptCount: mine.length,
    refusal: retakeRefusal({
      mode: evaluation.mode,
      retakes: policy,
      evaluationState: evaluation.state,
      closesAt: evaluation.closesAt,
      now,
      attempts: mine,
    }),
    scope: retakeScopeOf(policy),
  };
  const latest = latestAttempt(mine);
  const reviewed =
    partialRetakesOn(evaluation.mode, policy) && latest?.id === viewed.id && isFinishedAttempt(viewed.state);
  if (!reviewed) return { retake };
  const items = await joinedItems(db, evaluation.id);
  const standings = standingsOf(items, await validatedOfAttempt(db, viewed.id));
  const rank = new Map(
    orderItems(items, settingsOf(evaluation), viewed.seed, evaluation.id).map((o) => [o.item.id, o.rank]),
  );
  const review = standings
    .map((s) => ({ itemId: s.id, rank: rank.get(s.id) ?? 0, standing: s.standing }))
    .sort((x, y) => x.rank - y.rank);
  return { retake, review };
}

/**
 * One attempt's questions, each with its answer, its validated grading and
 * whatever `policy` lets through: the student's feedback reads it under the
 * evaluation's policy, the teacher's copy under {@link STAFF_POLICY}.
 */
async function reviewedItems(
  db: Db,
  evaluation: EvaluationRecord,
  attempt: typeof attempts.$inferSelect,
  policy: FeedbackPolicy,
  audience: CorrectionAudience = "student",
): Promise<Pick<StaffCopy, "points" | "totalPoints" | "grade" | "pendingCount" | "items">> {
  const items = await joinedItems(db, evaluation.id);
  const totalPoints = evaluationTotal(items.map((i) => i.item));
  const answerRows = await db.select().from(answers).where(eq(answers.attemptId, attempt.id));
  const byItem = new Map(answerRows.map((a) => [a.itemId, a]));
  const graded = await db
    .select()
    .from(gradings)
    .where(and(eq(gradings.attemptId, attempt.id), eq(gradings.state, "validated")));
  const gradingByItem = new Map(graded.map((g) => [g.itemId, g]));

  const result: StudentResultItem[] = items.map((item) => {
    const grading = gradingByItem.get(item.item.id) ?? null;
    const answer = byItem.get(item.item.id) ?? null;
    // The student's OWN instance (ADR-056 §9): the values stored with the
    // attempt, in the statement, the key and the explanation alike.
    const itemView = attemptItemView(evaluation, item, attempt);
    const { type, config, view: attemptView } = itemView;
    // With the key published, the teacher's order: the review letters its
    // choices A, B, C… as the wall, the grading table and the live grid do.
    // With the key hidden, the attempt's own order: the teacher's tends to be
    // the key's (a categorize tray typed column by column), and the review
    // has nothing to colour anyway (ADR-033, addendum 2026-10-01). Either
    // way ONE view, and the question, the answer and the key all leave in
    // its coordinates (ADR-097); the breakdown names no choice of the
    // student's while the key is hidden.
    const view = { ...attemptView, shuffle: attemptView.shuffle && !policy.showKey };
    const correction = correctionOf(policy, grading, item.item, { ...itemView, view }, audience);
    return {
      itemId: item.item.id,
      position: item.item.position,
      type: item.question.type,
      // A neutralized cell keeps its points, struck through (ADR-108).
      points: correction.points,
      maxPoints: correction.maxPoints,
      counting: item.item.counting,
      verdict: grading ? correction.verdict : null,
      student: studentViewOf(type, config, view),
      answer: policy.showAnswer ? answerToStudent(type, config, view, answer?.payload) : null,
      solution: correction.solution,
      explanation: correction.explanation,
      details: correction.details,
      comment: policy.showTeacherComment ? (grading?.comment ?? null) : null,
    };
  });

  // The same total as the grade table (`attemptTotal`, floored at 0 under
  // negative marking, ADR-026), over the same validated gradings. A cell
  // still pending counts nowhere — never as a 0.
  const points = attemptTotal(
    result.flatMap((r) => (r.points === null ? [] : [{ points: r.points, counting: r.counting }])),
  );
  // Must equal `pendingCells` (grading/kept.ts), the count of the Grades page and the card.
  // A neutralized item (ADR-108) counts nowhere: its ungraded answers hold nothing back.
  const pendingCount = result.filter((r) => r.points === null && countsForStudent(r.counting)).length;
  // The total is the frozen one while it still holds (D-06); the per-item
  // points above always come from the gradings, which the snapshot mirrors.
  const hit =
    attempt.userId === null ? null : cachedGrade(evaluation, attempt.userId, attempt.id);
  return {
    points: hit ? hit.points : points,
    totalPoints: hit ? hit.totalPoints : totalPoints,
    grade: hit ? hit.grade : gradeFromPoints(points, totalPoints, scaleOf(evaluation)),
    pendingCount,
    items: result,
  };
}

/**
 * THE application of the feedback policy. Nothing else in the API builds a
 * result payload for a student, exactly as nothing else builds a question
 * payload for one (invariant 4).
 */
export async function studentFeedback(
  db: Db,
  evaluation: EvaluationRecord,
  attempt: typeof attempts.$inferSelect,
  now: Date,
): Promise<StudentFeedback> {
  const policy = feedbackOf(evaluation);
  const gate = feedbackAvailable(policy, evaluation, attempt.state);
  if (!gate.ok) {
    return {
      available: false,
      reason: gate.reason,
      evaluation: { id: evaluation.id, title: evaluation.title },
    };
  }
  // While the exercise takes retakes, the page offers the next attempt
  // beside the correction (ADR-124), with the standings of ADR-091.
  const offer =
    attempt.userId !== null && retakesOpen(evaluation)
      ? await retakeOffer(db, evaluation, attempt, attempt.userId, now)
      : null;
  const retake =
    offer === null
      ? {}
      : { retake: offer.retake, ...(offer.review === undefined ? {} : { review: offer.review }) };

  const copy = await reviewedItems(db, evaluation, attempt, policy);
  const items = await withContestations(db, evaluation, attempt, copy.items, now);
  // No grade before the release, nor while a cell is pending, nor ever on a
  // practice attempt after the due date, which is labelled practice (ADR-122 §7).
  const gradeShown =
    !attempt.afterDue &&
    feedbackGradeShown({
      released: evaluation.releasedAt !== null,
      pendingCount: copy.pendingCount,
    });
  return {
    available: true,
    evaluation: {
      id: evaluation.id,
      title: evaluation.title,
      releasedAt: isoOrNull(evaluation.releasedAt),
    },
    attemptId: attempt.id,
    ...copy,
    items,
    grade: gradeShown ? copy.grade : null,
    contestationClosesAt: isoOrNull(evaluation.contestationClosesAt),
    ...retake,
    ...(attempt.afterDue ? { practice: true as const } : {}),
  };
}

/**
 * ADR-139: each question of the student's feedback page with their OWN
 * contestation of it and whether it may be contested now: the window holds
 * on the server's clock and the domain's `unitRefusal` finds nothing, on
 * the facts the write reads too — `cellUnit` fed with the VALIDATED
 * grading in force — so the page never offers what the write refuses (the
 * write decides the window again, on the database's clock). The page shows
 * results here (`shown`). Nothing here reads another attempt's row: only
 * `attempt`'s own.
 */
async function withContestations(
  db: Db,
  evaluation: EvaluationRecord,
  attempt: typeof attempts.$inferSelect,
  items: readonly StudentResultItem[],
  now: Date,
): Promise<StudentFeedbackItem[]> {
  const open = contestationWindowOpen({ released: evaluation.releasedAt !== null, closesAt: evaluation.contestationClosesAt }, now);
  const [contested, counted, validated] = await Promise.all([
    contestationsOfAttempt(db, attempt.id),
    open ? attemptCounts(db, evaluation, attempt) : false,
    open ? validatedOfAttempt(db, attempt.id) : [],
  ]);
  const inForce = new Map(validated.map((g) => [g.itemId, g]));
  return items.map((item) => {
    const row = contested.get(item.itemId);
    const unit = cellUnit({ shown: true, counted, counting: item.counting, validated: inForce.get(item.itemId) ?? null });
    return {
      ...item,
      contestation: row ? studentContestationOf(row) : null,
      contestable: open && !row && unitRefusal(unit) === null,
    };
  });
}

/** The policy that shows everything: the teacher's reading of a copy. */
const STAFF_POLICY: FeedbackPolicy = {
  when: "immediate",
  showAnswer: true,
  showKey: true,
  showExplanation: true,
  showHiddenCaseNames: true,
  showTeacherComment: true,
};

/**
 * What the teacher reads of one attempt beside the grade table: the
 * student's copy with everything shown, whatever the feedback policy and
 * before any release — the answer, the key, the explanation, the comment,
 * with the grade table's own figures. Staff only: its route loads the
 * attempt through `loadEvaluationAttempt`. It is not the live dashboard's
 * `attemptInspect` (F-DASH-05), which reads an attempt being written —
 * its journal and its answers, no grading.
 */
export async function staffCopy(
  db: Db,
  evaluation: EvaluationRecord,
  attempt: typeof attempts.$inferSelect,
): Promise<StaffCopy> {
  return {
    attemptId: attempt.id,
    origin: attempt.origin,
    supersededBy: attempt.supersededBy,
    ...(await reviewedItems(db, evaluation, attempt, STAFF_POLICY, "staff")),
  };
}

/**
 * A grading's details as a student reads them under the most open feedback
 * policy: the teacher's preview of the correction (ADR-018), which shows
 * what a student would see, not the grading table. A hidden case keeps its
 * verdict only, as under every student policy (ADR-096, #998).
 */
export function openStudentDetails(type: string, details: unknown): unknown {
  return filterDetails(type, details, STAFF_POLICY, "student");
}
