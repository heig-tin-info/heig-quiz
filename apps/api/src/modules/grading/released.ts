/** Read the same released grade for student cards and grading notifications. */
import { gradeFromPoints } from "@quiz/domain";

import type { Db } from "../../db/client.js";
import {
  cachedGrade,
  cachedGrades,
  resultsState,
  scaleOf,
  totalPointsByEvaluation,
  type CachedGrade,
  type EvaluationRecord,
  type studentEvaluationRows,
} from "../evaluation/service.js";
import { keptAttempts, type StudentAttempts } from "./kept.js";
import { pointsByAttempt } from "./reads.js";

/** A row of `studentEvaluationRows`: one per evaluation, with the latest attempt. */
type StudentRow = Awaited<ReturnType<typeof studentEvaluationRows>>[number];

/**
 * The attempt that counts (F-EVAL-15): with retakes, the best or the last
 * one (`retaking`, from `studentAttempts`); otherwise the student's only
 * attempt, which the row already holds.
 */
export function countedAttempt(retaking: ReadonlyMap<string, StudentAttempts>, row: StudentRow) {
  const mine = retaking.get(row.evaluation.id);
  return mine ? mine.kept : (row.attempt ?? null);
}

/** {@link countedAttempt}'s id. */
export function countedAttemptId(
  retaking: ReadonlyMap<string, StudentAttempts>,
  row: StudentRow,
): string | null {
  return countedAttempt(retaking, row)?.id ?? null;
}

export interface ReleasedGrade {
  attemptId: string | null;
  points: number;
  totalPoints: number;
  grade: number;
}

/**
 * The grade of each RELEASED row, keyed by evaluation id: what the student
 * home and the results page both show. `retaking` holds the student's
 * attempts of (at least) every row with retakes.
 *
 * The grade frozen at release is served as long as it is still true
 * (`cachedGrade`, D-06). F-GRADE-09 is explicit: a re-correction after the
 * release UPDATES the grades, so once `modified_after_release` is set they
 * are recomputed from the validated gradings of the counted attempt
 * ({@link gradeShown}). Two grouped queries for the rows that need it, not two
 * per row — and none when every row is cached.
 */
export async function releasedGradesOf(
  db: Db,
  userId: string,
  rows: readonly StudentRow[],
  retaking: ReadonlyMap<string, StudentAttempts>,
): Promise<Map<string, ReleasedGrade>> {
  const released = rows
    .filter((row) => row.evaluation.releasedAt !== null)
    .map((row) => {
      const attemptId = countedAttemptId(retaking, row);
      return { evaluation: row.evaluation, attemptId, hit: cachedGrade(row.evaluation, userId, attemptId) };
    });
  const live = released.filter((row) => row.hit === null);
  const tallies = await liveTallies(
    db,
    [...new Set(live.map((r) => r.evaluation.id))],
    live.map((row) => row.attemptId),
  );
  return new Map(
    released.map((row) => [
      row.evaluation.id,
      gradeShown(row.evaluation, row.attemptId, row.hit, tallies),
    ]),
  );
}

/** What {@link gradeShown} needs of a grade that is not frozen any more. */
interface LiveTallies {
  totals: ReadonlyMap<string, number>;
  points: ReadonlyMap<string, number>;
}

/**
 * Reads the total points (`attemptTotal`) of attempts: `pointsByAttempt`,
 * the validated gradings, unless a caller has a reason to read them
 * otherwise (`results_updated`'s "before" across a regrade, `updated.ts`).
 */
export type PointsReader = (db: Db, attemptIds: readonly string[]) => Promise<Map<string, number>>;

/** The totals of `evaluationIds` and the points of `attemptIds`: two grouped queries. */
async function liveTallies(
  db: Db,
  evaluationIds: readonly string[],
  attemptIds: readonly (string | null)[],
  readPoints: PointsReader = pointsByAttempt,
): Promise<LiveTallies> {
  const [totals, points] = await Promise.all([
    totalPointsByEvaluation(db, [...evaluationIds]),
    readPoints(
      db,
      attemptIds.filter((id): id is string => id !== null),
    ),
  ]);
  return { totals, points };
}

/**
 * THE grade a student is shown for a released evaluation — the student home,
 * the results cards and `results_updated` all read it here: the frozen one
 * while it still holds (`hit`, from `cachedGrade`), otherwise the live one,
 * from the validated gradings of the attempt that counts.
 */
function gradeShown(
  evaluation: EvaluationRecord,
  attemptId: string | null,
  hit: CachedGrade | null,
  live: LiveTallies,
): ReleasedGrade {
  if (hit) return { attemptId, ...hit };
  const totalPoints = live.totals.get(evaluation.id) ?? 0;
  const points = attemptId ? (live.points.get(attemptId) ?? 0) : 0;
  const grade = gradeFromPoints(points, totalPoints, scaleOf(evaluation));
  return { attemptId, points, totalPoints, grade };
}

/** {@link ReleasedGrade}, and whether the feedback page would show it now. */
export interface ShownGrade extends ReleasedGrade {
  visible: boolean;
}

/**
 * {@link gradeShown} for several students of ONE released evaluation, in a
 * handful of queries whatever their number (the kept attempts, the total,
 * the points) and one parse of the frozen snapshot: what `results_updated`
 * compares before and after a grading write. `visible` is
 * {@link resultsState}'s `available`, so a student under the policy `none`,
 * or with no attempt, is never told of a grade they cannot read.
 */
export async function shownGrades(
  db: Db,
  evaluation: EvaluationRecord,
  userIds: readonly string[],
  readPoints?: PointsReader,
): Promise<Map<string, ShownGrade>> {
  const kept = await keptAttempts(db, evaluation);
  const frozen = cachedGrades(evaluation);
  const students = userIds.map((userId) => {
    const attempt = kept.get(userId) ?? null;
    return { userId, attempt, hit: frozen(userId, attempt?.id ?? null) };
  });
  const live = students.filter((s) => s.hit === null);
  const tallies = await liveTallies(
    db,
    live.length === 0 ? [] : [evaluation.id],
    live.map((s) => s.attempt?.id ?? null),
    readPoints,
  );
  return new Map(
    students.map(({ userId, attempt, hit }) => [
      userId,
      {
        ...gradeShown(evaluation, attempt?.id ?? null, hit, tallies),
        visible: resultsState(evaluation, attempt?.state ?? null) === "available",
      },
    ]),
  );
}
