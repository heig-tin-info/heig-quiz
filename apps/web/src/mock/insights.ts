/**
 * The class insights of a classroom (ADR-150, F-STAT-07): `GET
 * /app/api/classrooms/:id/insights`, the staff's, checked by
 * `contract.test.ts`. Built on the staff's gradebook of `gradebook.ts`, as
 * the server builds it on its own: the same students (the staff seats out),
 * their means and cells, the released exam and project columns in date
 * order. What the gradebook does not hold is made up here, stably:
 *
 * - the exercises — the book's own, plus three more — and each student's
 *   finished attempts on them, official before the due date, retakes,
 *   practice after it; the more a student's mean, the more they work, so
 *   the associations say something;
 * - the drill's days and reviews, over the whole period, the last 30 days
 *   and before each exam, in a classroom whose drill is on; two students
 *   left it, their drill signals missing.
 *
 * Every rule is `@quiz/domain`'s, the server's (`exerciseSignals`,
 * `exerciseFigures`, `columnFigures`, `insightAssociations`), so the mock
 * and the server agree by construction. A student, or a classroom the
 * teacher does not reach, is the 404 of the gradebook; `?empty=1` is a
 * classroom with no student seat, `?many=1` the 120 students of PRG1,
 * `?components=1` the components of the mean.
 */
import type { ClassroomInsights, InsightsStudent } from "@quiz/contracts";
import {
  columnFigures,
  countsInMean,
  DRILL_SIGNALS,
  EXERCISE_SIGNALS,
  exerciseFigures,
  exerciseSignals,
  INSIGHT_SIGNALS,
  insightAssociations,
  type EffortAttempt,
  type InsightOutcome,
  type InsightSignals,
} from "@quiz/domain";

import { staffGradebookOf } from "./gradebook";
import { rooms } from "./org";
import { D, flags, H, iso, now, on } from "./runtime";

/** A stable pseudo-random in [0, 1) of two integers, never the mock's shared RNG. */
const noise = (a: number, b: number): number => {
  const x = Math.sin(a * 91.345 + b * 47.853) * 24634.6345;
  return x - Math.floor(x);
};

const exerciseId = (n: number) => `9d000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** The exercises the gradebook does not list, by days before now of their due date. */
const MORE_EXERCISES = [
  { n: 1, title: "Exercices — Variables et types", dueDaysAgo: 45 },
  { n: 2, title: "Exercices — Fonctions", dueDaysAgo: 31 },
  { n: 3, title: "Exercices — Tableaux", dueDaysAgo: 8 },
];

/** The alphabet of a handle (ADR-150 §11): no 0/O, no 1/I/L. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function handles(count: number, seed: number): string[] {
  const seen = new Set<string>();
  return Array.from({ length: count }, (_, i) => {
    for (let k = 0; ; k++) {
      const code = Array.from({ length: 4 }, (_, c) => ALPHABET[Math.floor(noise(i * 7 + k, seed + c) * ALPHABET.length)]).join("");
      if (!seen.has(code)) {
        seen.add(code);
        return code;
      }
    }
  });
}

/** Who left the drill (two seats, by index), with the drill on. */
const OPTED_OUT = new Set([6, 15]);

function insightsOf(roomId: string): ClassroomInsights {
  const book = staffGradebookOf(roomId);
  const room = rooms.find((r) => r.id === roomId)!;
  const rows = book.rows.filter((row) => !row.staff);
  const byDate = <C extends { date: string }>(columns: C[]) => [...columns].sort((a, b) => a.date.localeCompare(b.date));
  const graded = byDate(book.columns.filter((c) => c.released && c.mode !== "exercise"));
  const exams = graded.filter((c) => c.mode === "exam");
  const exercises = [
    ...book.columns.filter((c) => c.mode === "exercise").map((c) => ({ id: c.activityId, title: c.title, due: new Date(c.date).getTime() + 7 * D })),
    ...MORE_EXERCISES.map((e) => ({ id: exerciseId(e.n), title: e.title, due: now - e.dueDaysAgo * D })),
  ].sort((a, b) => a.due - b.due);

  // How much a student works: their mean, a little noise; a student with no mean, little.
  const zeal = rows.map((row, i) => Math.min(1, Math.max(0, ((row.mean ?? 1.5) - 1) / 5 + (noise(i, 3) - 0.5) * 0.5)));
  const attempts: EffortAttempt[] = rows.flatMap((row, i) =>
    exercises.flatMap((exercise, e) => {
      const z = zeal[i]!;
      if (noise(i, e + 11) > 0.25 + 0.7 * z) return [];
      const at = (h: number) => Math.min(now - H, exercise.due - h * H);
      const retakes = Math.floor(noise(i, e + 23) * 3.4 * z);
      const practice = exercise.due < now && noise(i, e + 37) < 0.45 * z ? 1 + Math.floor(noise(i, e + 41) * 2) : 0;
      return [
        { enrollmentId: row.enrollmentId, exerciseId: exercise.id, practice: false, endedAt: at(30 + 20 * noise(i, e)) },
        ...Array.from({ length: retakes }, (_, r) => ({ enrollmentId: row.enrollmentId, exerciseId: exercise.id, practice: false, endedAt: at(20 - 5 * r) })),
        ...Array.from({ length: practice }, (_, p) => ({
          enrollmentId: row.enrollmentId,
          exerciseId: exercise.id,
          practice: true,
          endedAt: Math.min(now - H, exercise.due + (2 + p * 3) * D),
        })),
      ];
    }),
  );

  const drillActive = (room.drillEnabledAt ?? null) !== null;
  /** A student's drill up to `end` (epoch ms): days with a review and reviews, and the same over the 30 days before it. */
  const drillOf = (i: number, end: number): Pick<InsightSignals, (typeof DRILL_SIGNALS)[number]> | null => {
    if (!drillActive || OPTED_OUT.has(i)) return null;
    const z = zeal[i]!;
    const start = now - 60 * D;
    const days = (from: number) => Math.round((Math.max(0, end - Math.max(start, from)) / D) * 0.6 * z * (0.5 + noise(i, 51)));
    const perDay = 4 + Math.floor(noise(i, 53) * 9);
    const all = days(start);
    const recent = days(end - 30 * D);
    return { drillDays: all, drillReviews: all * perDay, drillDays30: recent, drillReviews30: recent * perDay };
  };
  const missing = Object.fromEntries(DRILL_SIGNALS.map((s) => [s, null])) as Pick<InsightSignals, (typeof DRILL_SIGNALS)[number]>;
  const noEffort = Object.fromEntries(EXERCISE_SIGNALS.map((s) => [s, 0])) as Pick<InsightSignals, (typeof EXERCISE_SIGNALS)[number]>;
  const signalsAt = (i: number, end: number, effort: ReturnType<typeof exerciseSignals>): InsightSignals => ({
    ...noEffort,
    ...effort.get(rows[i]!.enrollmentId),
    ...(drillOf(i, end) ?? missing),
  });

  const effortNow = exerciseSignals(attempts, now);
  const starts = new Map(exams.map((exam) => [exam.activityId, new Date(exam.date).getTime()]));
  const effortBefore = new Map([...starts].map(([id, start]) => [id, exerciseSignals(attempts, start)]));
  const codes = handles(rows.length, [...roomId].reduce((sum, c) => sum + c.charCodeAt(0), 0));
  const shown = new Set(graded.map((c) => c.activityId));
  const students: InsightsStudent[] = rows.map((row, i) => ({
    enrollmentId: row.enrollmentId,
    handle: codes[i]!,
    nom: row.nom,
    prenom: row.prenom,
    mean: row.mean,
    componentMeans: row.componentMeans,
    cells: Object.fromEntries(
      Object.entries(row.cells)
        .filter(([activityId]) => shown.has(activityId))
        .map(([activityId, cell]) => [activityId, { kind: cell.kind, grade: cell.grade }]),
    ),
    signals: signalsAt(i, now, effortNow),
    signalsBefore: Object.fromEntries(exams.map((exam) => [exam.activityId, signalsAt(i, starts.get(exam.activityId)!, effortBefore.get(exam.activityId)!)])),
  }));
  const outcomes: InsightOutcome[] = [
    { kind: "mean" },
    ...book.components.map((c) => ({ kind: "component" as const, componentId: c.id })),
    ...exams.map((exam) => ({ kind: "exam" as const, activityId: exam.activityId })),
  ];
  return {
    asOf: iso(0),
    class: {
      students: rows.length,
      classMean: book.classMean,
      components: book.components,
      columns: graded.map((column) => ({
        activityId: column.activityId,
        title: column.title,
        date: column.date,
        componentId: column.componentId,
        classMean: column.classMean,
        mode: column.mode as "exam" | "project",
        countsInMean: countsInMean(column.counts, column.componentId, book.components.length > 0),
        ...columnFigures(students.map((s) => s.cells[column.activityId]!)),
      })),
      exercises: exercises.map((exercise) => ({
        activityId: exercise.id,
        title: exercise.title,
        dueAt: new Date(exercise.due).toISOString(),
        ...exerciseFigures(attempts.filter((a) => a.exerciseId === exercise.id)),
      })),
      drill: {
        active: drillActive,
        activeLast30: students.filter((s) => (s.signals.drillReviews30 ?? 0) > 0).length,
        optedOut: drillActive ? rows.filter((_, i) => OPTED_OUT.has(i)).length : 0,
      },
      associations: insightAssociations(students, drillActive ? INSIGHT_SIGNALS : EXERCISE_SIGNALS, outcomes),
    },
    students,
  };
}

/** `?empty=1`: a classroom with no student seat (the page's empty state). */
const EMPTY: ClassroomInsights = {
  asOf: iso(0),
  class: { students: 0, classMean: null, components: [], columns: [], exercises: [], drill: { active: false, activeLast30: 0, optedOut: 0 }, associations: [] },
  students: [],
};

on("GET", "/app/api/classrooms/:id/insights", (m) => (flags.empty ? EMPTY : insightsOf(m.groups!.id!)));
