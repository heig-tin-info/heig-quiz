/**
 * The `insights` module (ADR-150): a classroom's class insights for its
 * staff — how the class evolves, who practises, and whether the exercises
 * and the drill go with the graded results. A read, computed at each call
 * from what the other modules own, never stored, never audited:
 *
 * - the means and the cells are the staff's gradebook (`staffGradebook`):
 *   ONE definition of the mean, of an absence and of an excuse;
 * - the exercise effort is read from `attempts` by join, finished attempts
 *   of the classroom's student seats only — `officialAttempt` or
 *   `practiceAttempt` (ADR-122) —, a staff seat out (ADR-018);
 * - the drill is the drill module's staff reader (`classroomActivityBefore`),
 *   with its opt-out cut and its current-seat rule (ADR-041 §8, §15);
 * - the rules (signals, pairs, coefficient, groups, distributions) are
 *   `@quiz/domain`'s `insights.ts`.
 *
 * A bounded number of queries whatever the roster: the gradebook's (per
 * column), one for the evaluations' due dates and starts, one for the
 * exercises' attempts, one for the handles, two for the drill.
 *
 * The handles (ADR-150 §11) are {@link classroomHandles}: the one source of
 * a seat's code, which also names a repository over MCP (ADR-022 §C,
 * addendum of 2026-11-29).
 */
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";

import type { ClassroomInsights, GradebookColumn, InsightsStudent } from "@quiz/contracts";
import {
  DRILL_SIGNALS,
  EXERCISE_SIGNALS,
  FINISHED_ATTEMPT_STATES,
  INSIGHT_SIGNALS,
  NO_EXERCISE_SIGNALS,
  columnFigures,
  countsInMean,
  exerciseFigures,
  exerciseSignals,
  insightAssociations,
  insightOutcomes,
  isPassing,
  type DrillSignal,
  type EffortAttempt,
  type ExerciseSignals,
  type InsightSignals,
} from "@quiz/domain";

import { iso, isoOrNull } from "../../clock.js";
import type { Db } from "../../db/client.js";
import { attempts, enrollments, evaluations, officialAttempt, practiceAttempt, type classrooms } from "../../db/schema.js";
import * as drill from "../drill/service.js";
import { staffGradebook } from "../gradebook/service.js";
import { seatHandles } from "./handle.js";

export { handleKey } from "./handle.js";

/**
 * The handle of each student seat of a classroom, by enrollment id (ADR-150
 * §11): the codes the class insights page shows, and the label of a
 * repository over MCP (ADR-022 §C, addendum of 2026-11-29). The seats are
 * the gradebook's rows less the staff's: the claimed student seats, a staff
 * seat out (ADR-018); the collision walk runs over them all.
 */
export async function classroomHandles(db: Db, classroomId: string, key: Buffer): Promise<Map<string, string>> {
  const seats = await db
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(and(eq(enrollments.classroomId, classroomId), isNotNull(enrollments.userId), eq(enrollments.staff, false)));
  return seatHandles(key, seats.map((seat) => seat.id));
}

/** The finished official and practice attempts of the student seats on `exerciseIds` (ADR-150 §1). */
async function effortAttempts(db: Db, exerciseIds: readonly string[]): Promise<EffortAttempt[]> {
  if (exerciseIds.length === 0) return [];
  const rows = await db
    .select({
      enrollmentId: enrollments.id,
      exerciseId: attempts.evaluationId,
      practice: attempts.afterDue,
      // Every end writes `closed_at`; a paper copy is `submitted` by the teacher.
      endedAt: sql<Date>`coalesce(${attempts.closedAt}, ${attempts.submittedAt})`.mapWith(attempts.closedAt),
    })
    .from(attempts)
    .innerJoin(evaluations, eq(evaluations.id, attempts.evaluationId))
    // A student seat of the exercise's classroom: a staff seat's attempt is no student's (ADR-018).
    .innerJoin(
      enrollments,
      and(eq(enrollments.classroomId, evaluations.classroomId), eq(enrollments.userId, attempts.userId), eq(enrollments.staff, false)),
    )
    .where(
      and(
        inArray(attempts.evaluationId, [...exerciseIds]),
        inArray(attempts.state, [...FINISHED_ATTEMPT_STATES]),
        or(officialAttempt, practiceAttempt),
      ),
    );
  return rows.map((row) => ({ ...row, endedAt: row.endedAt.getTime() }));
}

/** An opted-out student, or a classroom without the drill: every drill signal missing (ADR-150 §6). */
const NO_DRILL = Object.fromEntries(DRILL_SIGNALS.map((signal) => [signal, null])) as Record<DrillSignal, null>;

/** A released exam's or project's column: an exercise's score is never an outcome (ADR-124 §1), its column is read for its effort only. */
const isGraded = (column: GradebookColumn): column is GradebookColumn & { mode: "exam" | "project" } =>
  column.released && column.mode !== "exercise";

/** One period's measures, the read's or an exam's: the exercise signals by seat, and the seat's drill window when its drill counts. */
function signalsOf(exercise: ExerciseSignals | undefined, window: drill.DrillWindow | null): InsightSignals {
  const drillPart = window
    ? { drillDays: window.days, drillReviews: window.reviews, drillDays30: window.days30, drillReviews30: window.reviews30 }
    : NO_DRILL;
  return { ...NO_EXERCISE_SIGNALS, ...exercise, ...drillPart };
}

/** `GET /app/api/classrooms/:id/insights` (F-STAT-07): the classroom loaded through `staffAccess`. */
export async function classroomInsights(db: Db, room: typeof classrooms.$inferSelect, key: Buffer, now: Date): Promise<ClassroomInsights> {
  const book = await staffGradebook(db, room);
  // The population: the student seats; a staff seat's row is in no figure (ADR-018, F-GBOOK-01).
  const rows = book.rows.filter((row) => !row.staff);
  const byDate = <C extends { date: string }>(columns: C[]) => [...columns].sort((a, b) => a.date.localeCompare(b.date));
  const graded = byDate(book.columns.filter(isGraded));
  const exams = graded.filter((column) => column.mode === "exam");
  const exercises = byDate(book.columns.filter((column) => column.mode === "exercise"));
  const exerciseIds = exercises.map((column) => column.activityId);
  const timed = [...exerciseIds, ...exams.map((exam) => exam.activityId)];
  const [timing, effort, handles] = await Promise.all([
    timed.length === 0
      ? []
      : db
          .select({ id: evaluations.id, closesAt: evaluations.closesAt, startedAt: evaluations.startedAt })
          .from(evaluations)
          .where(inArray(evaluations.id, timed)),
    effortAttempts(db, exerciseIds),
    classroomHandles(db, room.id, key),
  ]);
  const timingOf = new Map(timing.map((row) => [row.id, row]));
  // An exam's start: when it first ran, else its gradebook date (its opening, or its creation for an exam that never ran).
  const examStarts = new Map(exams.map((exam) => [exam.activityId, timingOf.get(exam.activityId)?.startedAt ?? new Date(exam.date)]));
  const drilled = await drill.classroomActivityBefore(db, room.id, now, examStarts);
  const drillActive = room.drillEnabledAt !== null || [...drilled.values()].some((seat) => seat.now.reviews > 0);
  /** A seat's drill counts when the classroom has the drill and the seat did not opt out (ADR-150 §6). */
  const drillOf = (enrollmentId: string) => {
    const seat = drilled.get(enrollmentId);
    return drillActive && seat && !seat.optedOut ? seat : null;
  };

  const effortNow = exerciseSignals(effort, now.getTime());
  const effortBefore = new Map([...examStarts].map(([examId, start]) => [examId, exerciseSignals(effort, start.getTime())]));
  const shown = new Set(graded.map((column) => column.activityId));
  const students: InsightsStudent[] = rows.map((row) => {
    const seat = drillOf(row.enrollmentId);
    return {
      enrollmentId: row.enrollmentId,
      handle: handles.get(row.enrollmentId)!,
      nom: row.nom,
      prenom: row.prenom,
      mean: row.mean,
      componentMeans: row.componentMeans,
      cells: Object.fromEntries(
        Object.entries(row.cells)
          .filter(([activityId]) => shown.has(activityId))
          .map(([activityId, cell]) => [activityId, { kind: cell.kind, grade: cell.grade }]),
      ),
      signals: signalsOf(effortNow.get(row.enrollmentId), seat?.now ?? null),
      signalsBefore: Object.fromEntries(
        exams.map((exam) => [
          exam.activityId,
          signalsOf(effortBefore.get(exam.activityId)!.get(row.enrollmentId), seat?.before.get(exam.activityId) ?? null),
        ]),
      ),
    };
  });

  return {
    asOf: iso(now),
    class: {
      students: rows.length,
      classMean: book.classMean,
      passing: rows.filter((row) => row.mean !== null && isPassing(row.mean)).length,
      components: book.components,
      columns: graded.map((column) => ({
        activityId: column.activityId,
        title: column.title,
        date: column.date,
        componentId: column.componentId,
        // The gradebook's class mean of the column: one definition (ADR-074).
        classMean: column.classMean,
        mode: column.mode,
        countsInMean: countsInMean(column.counts, column.componentId, book.components.length > 0),
        ...columnFigures(students.map((student) => student.cells[column.activityId]!)),
      })),
      exercises: exercises.map((column) => ({
        activityId: column.activityId,
        title: column.title,
        dueAt: isoOrNull(timingOf.get(column.activityId)?.closesAt ?? null),
        ...exerciseFigures(effort.filter((attempt) => attempt.exerciseId === column.activityId)),
      })),
      drill: {
        active: drillActive,
        activeLast30: students.filter((student) => (student.signals.drillReviews30 ?? 0) > 0).length,
        optedOut: rows.filter((row) => drilled.get(row.enrollmentId)?.optedOut).length,
      },
      associations: insightAssociations(students, drillActive ? INSIGHT_SIGNALS : EXERCISE_SIGNALS, insightOutcomes(book.components, exams)),
    },
    students,
  };
}
