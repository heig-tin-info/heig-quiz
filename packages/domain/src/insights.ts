/**
 * The class insights of a classroom (ADR-150): how the class evolves, who
 * practises, and whether exercise practice and the drill go with the
 * graded results — read by the course's staff, computed at read time.
 *
 * The rules here are THE definitions the API's payload and the web page's
 * scatter plots share: what an effort signal counts, which student is a pair
 * of an association and which is left out (and why), Spearman's coefficient
 * and the two-group comparison. An exercise's score is never an outcome
 * (ADR-124 §1); a project column is never one on its own (a group shares its
 * grade); no rank and no percentile is computed for a student.
 */
import { isPassing } from "./grade.js";
import { classMean, type GradebookCellKind } from "./gradebook.js";
import { round2 } from "./round.js";
import { pearson, quantile, quartiles } from "./stats.js";

/** Below this many pairs, an association shows no coefficient (ADR-150 §2): its `n` and its groups only. */
export const ASSOCIATION_MIN_PAIRS = 15;

/**
 * A student's exercise effort (ADR-150 §1), three separate counters: the
 * exercises handed in as an official attempt, the retakes (each official
 * attempt after the first on an exercise), the practice attempts after the
 * due date (ADR-122).
 */
export const EXERCISE_SIGNALS = ["exercisesHandedIn", "retakes", "practiceAttempts"] as const;
export type ExerciseSignal = (typeof EXERCISE_SIGNALS)[number];

/**
 * A student's drill (ADR-150 §6): the distinct days with a review and the
 * reviews, over the whole period and over the 30 days before its end (the
 * drill's own window, ADR-041 §15). Never a confidence, a time, a presence
 * hour.
 */
export const DRILL_SIGNALS = ["drillDays", "drillReviews", "drillDays30", "drillReviews30"] as const;
export type DrillSignal = (typeof DRILL_SIGNALS)[number];

export const INSIGHT_SIGNALS = [...EXERCISE_SIGNALS, ...DRILL_SIGNALS] as const;
export type InsightSignal = (typeof INSIGHT_SIGNALS)[number];

/** Every signal of a student over one period; null is MISSING (a drill opt-out), never zero. */
export type InsightSignals = Record<InsightSignal, number | null>;

/** What an association correlates with a signal: the overall mean, one component's mean (ADR-131), or one released exam. */
export type InsightOutcome = { kind: "mean" } | { kind: "component"; componentId: string } | { kind: "exam"; activityId: string };

/** A gradebook cell as the insights read it: its kind and the grade it counts as (an absence 1.0). */
export interface InsightCell {
  kind: GradebookCellKind;
  grade: number | null;
}

/** One student as an association reads them. */
export interface InsightStudent {
  /** The gradebook's mean (ADR-131), as the gradebook computes it. */
  mean: number | null;
  componentMeans: Record<string, number | null>;
  /** By activity id: the released columns. */
  cells: Record<string, InsightCell>;
  /** The signals over the whole period, to the read. */
  signals: InsightSignals;
  /** By exam activity id: the signals measured before that exam's start. */
  signalsBefore: Record<string, InsightSignals>;
}

/**
 * Why a student is no pair of an association: no outcome (no mean, an empty
 * cell), absent or excused on the exam (an absence counts 1.0 in the mean, but
 * on one exam it would manufacture the effect), or the signal missing.
 */
export const EXCLUSION_REASONS = ["noOutcome", "absent", "excused", "signalMissing"] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

export interface InsightPair<S> {
  student: S;
  signal: number;
  outcome: number;
}

export interface InsightPairs<S> {
  pairs: InsightPair<S>[];
  /** Each student left out is counted once, under the first reason in {@link EXCLUSION_REASONS} order. */
  excluded: Record<ExclusionReason, number>;
}

/** The outcome of a student, or why there is none; an exam's signal is measured before it, a mean's over the whole period. */
function outcomeOf(student: InsightStudent, outcome: InsightOutcome): { value: number; signals: InsightSignals | undefined } | ExclusionReason {
  if (outcome.kind === "exam") {
    const cell = student.cells[outcome.activityId];
    if (cell?.kind === "absent" || cell?.kind === "excused") return cell.kind;
    if (cell?.kind !== "grade" || cell.grade === null) return "noOutcome";
    return { value: cell.grade, signals: student.signalsBefore[outcome.activityId] };
  }
  const value = outcome.kind === "mean" ? student.mean : (student.componentMeans[outcome.componentId] ?? null);
  return value === null ? "noOutcome" : { value, signals: student.signals };
}

/** The pairs of an association, in the students' order, and the students left out by reason. */
export function insightPairs<S extends InsightStudent>(students: readonly S[], signal: InsightSignal, outcome: InsightOutcome): InsightPairs<S> {
  const pairs: InsightPair<S>[] = [];
  const excluded = Object.fromEntries(EXCLUSION_REASONS.map((reason) => [reason, 0])) as Record<ExclusionReason, number>;
  for (const student of students) {
    const found = outcomeOf(student, outcome);
    if (typeof found === "string") {
      excluded[found] += 1;
      continue;
    }
    const value = found.signals?.[signal] ?? null;
    if (value === null) excluded.signalMissing += 1;
    else pairs.push({ student, signal: value, outcome: found.value });
  }
  return { pairs, excluded };
}

/** The 1-based ranks of a series, ties sharing the average of the ranks they span. */
export function averageRanks(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length);
  for (let start = 0; start < order.length; ) {
    let end = start;
    while (end + 1 < order.length && order[end + 1]!.value === order[start]!.value) end++;
    const rank = (start + end) / 2 + 1;
    for (let i = start; i <= end; i++) ranks[order[i]!.index] = rank;
    start = end + 1;
  }
  return ranks;
}

/**
 * Spearman's rank coefficient of two paired series of the same length, to
 * two decimals: the Pearson correlation of their average ranks. Null below
 * {@link ASSOCIATION_MIN_PAIRS} pairs, or without variance on either side
 * (every student on the same count). Never a p-value (ADR-150 §2).
 */
export function spearman(xs: readonly number[], ys: readonly number[]): number | null {
  if (xs.length < ASSOCIATION_MIN_PAIRS) return null;
  const r = pearson(averageRanks(xs), averageRanks(ys));
  return r === null ? null : round2(r);
}

/** One side of a two-group comparison: its students and their mean outcome, to the tenth. */
export interface GroupSide {
  n: number;
  mean: number | null;
}

/**
 * The pairs split at the median of the signal: `atOrBelow` holds the pairs
 * whose signal is at most `threshold`, `above` the others — a tie at the
 * median goes below, so with counts a "did nothing" group stands apart when
 * half the class or more is at zero.
 */
export interface GroupComparison {
  threshold: number;
  atOrBelow: GroupSide;
  above: GroupSide;
}

/** The two-group comparison of the pairs; null when a side is empty (no pair, or the median is the largest signal). */
export function compareGroups(pairs: readonly { signal: number; outcome: number }[]): GroupComparison | null {
  const threshold = quantile(
    pairs.map((p) => p.signal).sort((a, b) => a - b),
    0.5,
  );
  const low = pairs.filter((p) => p.signal <= threshold).map((p) => p.outcome);
  const high = pairs.filter((p) => p.signal > threshold).map((p) => p.outcome);
  if (low.length === 0 || high.length === 0) return null;
  return { threshold, atOrBelow: { n: low.length, mean: classMean(low) }, above: { n: high.length, mean: classMean(high) } };
}

/** One association of a signal with an outcome, as the page and the staff read it. */
export interface InsightAssociation {
  signal: InsightSignal;
  outcome: InsightOutcome;
  n: number;
  excluded: Record<ExclusionReason, number>;
  rho: number | null;
  groups: GroupComparison | null;
}

/**
 * What an association may correlate a signal with (ADR-150 §4), in the
 * order the page lists them: the overall mean, each component's mean in the
 * course's order, each released exam in date order. A project is never an
 * outcome on its own (a group shares its grade).
 */
export function insightOutcomes(components: readonly { id: string }[], exams: readonly { activityId: string }[]): InsightOutcome[] {
  return [
    { kind: "mean" },
    ...components.map((component) => ({ kind: "component" as const, componentId: component.id })),
    ...exams.map((exam) => ({ kind: "exam" as const, activityId: exam.activityId })),
  ];
}

/** Every signal × outcome association of the students, signals first. */
export function insightAssociations(
  students: readonly InsightStudent[],
  signals: readonly InsightSignal[],
  outcomes: readonly InsightOutcome[],
): InsightAssociation[] {
  return signals.flatMap((signal) =>
    outcomes.map((outcome) => {
      const { pairs, excluded } = insightPairs(students, signal, outcome);
      return {
        signal,
        outcome,
        n: pairs.length,
        excluded,
        rho: spearman(
          pairs.map((p) => p.signal),
          pairs.map((p) => p.outcome),
        ),
        groups: compareGroups(pairs),
      };
    }),
  );
}

/** One finished official or practice attempt of a student on an exercise; `endedAt` in epoch milliseconds. */
export interface EffortAttempt {
  enrollmentId: string;
  exerciseId: string;
  /** A practice attempt after the due date (ADR-122); otherwise an official one. */
  practice: boolean;
  endedAt: number;
}

export type ExerciseSignals = Record<ExerciseSignal, number>;

/** A student with no attempt: zero everywhere. */
export const NO_EXERCISE_SIGNALS: ExerciseSignals = { exercisesHandedIn: 0, retakes: 0, practiceAttempts: 0 };

/**
 * Each student's exercise signals from the attempts that ended before
 * `before` (epoch milliseconds; `Infinity` for the whole period), by
 * enrollment. A student with no such attempt has no entry: zero everywhere.
 */
export function exerciseSignals(attempts: readonly EffortAttempt[], before: number): Map<string, ExerciseSignals> {
  const official = new Map<string, Map<string, number>>();
  const out = new Map<string, ExerciseSignals>();
  for (const attempt of attempts) {
    if (attempt.endedAt >= before) continue;
    if (!out.has(attempt.enrollmentId)) out.set(attempt.enrollmentId, { ...NO_EXERCISE_SIGNALS });
    const signals = out.get(attempt.enrollmentId)!;
    if (attempt.practice) {
      signals.practiceAttempts += 1;
      continue;
    }
    const byExercise = official.get(attempt.enrollmentId) ?? new Map<string, number>();
    official.set(attempt.enrollmentId, byExercise);
    const seen = byExercise.get(attempt.exerciseId) ?? 0;
    byExercise.set(attempt.exerciseId, seen + 1);
    if (seen === 0) signals.exercisesHandedIn += 1;
    else signals.retakes += 1;
  }
  return out;
}

/** What the class did on one exercise: the students who handed in, retook, practised after the due date, and the totals. */
export interface ExerciseFigures {
  handedIn: number;
  retook: number;
  practised: number;
  retakes: number;
  practiceAttempts: number;
}

/** {@link ExerciseFigures} of one exercise's attempts. */
export function exerciseFigures(attempts: readonly EffortAttempt[]): ExerciseFigures {
  const figures: ExerciseFigures = { handedIn: 0, retook: 0, practised: 0, retakes: 0, practiceAttempts: 0 };
  for (const signals of exerciseSignals(attempts, Infinity).values()) {
    figures.handedIn += Number(signals.exercisesHandedIn > 0);
    figures.retook += Number(signals.retakes > 0);
    figures.practised += Number(signals.practiceAttempts > 0);
    figures.retakes += signals.retakes;
    figures.practiceAttempts += signals.practiceAttempts;
  }
  return figures;
}

/**
 * The spread of one released column's grades: `n` grades — an absence
 * counted 1.0, as the gradebook's class mean counts it, and also counted in
 * `absent` —, an excused or empty cell left out (`excused` counts the
 * former). The quartiles interpolate (type 7); `passShare` is the share of
 * the grades at 4.0 or more. Null figures without a grade. The column's mean
 * is the gradebook's own, never computed here.
 */
export interface ColumnFigures {
  n: number;
  absent: number;
  excused: number;
  median: number | null;
  p25: number | null;
  p75: number | null;
  min: number | null;
  max: number | null;
  passShare: number | null;
}

export function columnFigures(cells: readonly InsightCell[]): ColumnFigures {
  const sorted = cells.flatMap((cell) => (cell.grade === null ? [] : [cell.grade])).sort((a, b) => a - b);
  const absent = cells.filter((cell) => cell.kind === "absent").length;
  const excused = cells.filter((cell) => cell.kind === "excused").length;
  if (sorted.length === 0) return { n: 0, absent, excused, median: null, p25: null, p75: null, min: null, max: null, passShare: null };
  const { median, p25, p75 } = quartiles(sorted);
  return {
    n: sorted.length,
    absent,
    excused,
    median: round2(median),
    p25: round2(p25),
    p75: round2(p75),
    min: sorted[0]!,
    max: sorted.at(-1)!,
    passShare: round2(sorted.filter(isPassing).length / sorted.length),
  };
}

// --- Over MCP (ADR-151) --------------------------------------------------

/** How long a course owner's unlock of the student rows lasts (ADR-151 §3): a closed list. */
export const INSIGHTS_UNLOCK_DURATIONS = ["1h", "24h", "7d"] as const;
export type InsightsUnlockDuration = (typeof INSIGHTS_UNLOCK_DURATIONS)[number];
/** The duration the unlock page preselects. */
export const INSIGHTS_UNLOCK_DEFAULT: InsightsUnlockDuration = "24h";

const HOUR_MS = 3_600_000;
const DURATION_MS: Record<InsightsUnlockDuration, number> = { "1h": HOUR_MS, "24h": 24 * HOUR_MS, "7d": 7 * 24 * HOUR_MS };

/** When an unlock granted at `now` for `duration` ends. */
export function unlockExpiry(duration: InsightsUnlockDuration, now: Date): Date {
  return new Date(now.getTime() + DURATION_MS[duration]);
}

/**
 * What an unlock shows (ADR-151 §4): the rows under their handle. One level
 * in this version; the column keeps its CHECK so that a later one needs no
 * new table.
 */
export const INSIGHTS_UNLOCK_LEVELS = ["handle"] as const;
export type InsightsUnlockLevel = (typeof INSIGHTS_UNLOCK_LEVELS)[number];

/** The rows sorted by handle (ADR-151 §9): never in the roster's order, which is the names' alphabetical one. */
export function byHandle<R extends { handle: string }>(rows: readonly R[]): R[] {
  return [...rows].sort((a, b) => (a.handle < b.handle ? -1 : 1));
}

/**
 * Under this many, a figure of the class reads one student (ADR-151 §10):
 * an individual retake graded for one student is a column whose every
 * figure is that student's grade, under a title that may name them.
 */
export const SMALL_FIGURE_MIN = 5;

/**
 * The class insights as the token-facing read sends them (ADR-151 §10),
 * locked or unlocked, every page:
 * - a column with fewer than {@link SMALL_FIGURE_MIN} grades, its absences
 *   left out, does not exist: gone from the columns, every association whose
 *   outcome is that exam gone, its key gone from every row's cells and
 *   signals before;
 * - a side of an association's groups with fewer students has no mean;
 * - a component held by fewer students (a mean of theirs) has no class mean,
 *   and the class mean and the count of passing students are null when fewer
 *   hold a mean: a class of one would give that student's mean away.
 * The students' own means and component means are left as they are: they
 * still weigh every column. The page's own figures are left whole.
 */
export function assistantView<
  Cls extends {
    passing: number;
    classMean: number | null;
    columns: { activityId: string; n: number; absent: number }[];
    associations: { outcome: InsightOutcome; groups: GroupComparison | null }[];
    components: { id: string; classMean: number | null }[];
  },
  Row extends { mean: number | null; cells: Record<string, unknown>; signalsBefore: Record<string, unknown>; componentMeans: Record<string, number | null> },
>(aggregates: Cls, rows: readonly Row[]): { class: Omit<Cls, "passing"> & { passing: number | null }; rows: Row[] } {
  const hidden = new Set(aggregates.columns.filter((c) => c.n - c.absent < SMALL_FIGURE_MIN).map((c) => c.activityId));
  const shown = (record: Record<string, unknown>) => Object.fromEntries(Object.entries(record).filter(([id]) => !hidden.has(id)));
  const side = (s: GroupSide): GroupSide => (s.n < SMALL_FIGURE_MIN ? { ...s, mean: null } : s);
  const holders = (componentId: string) => rows.filter((row) => (row.componentMeans[componentId] ?? null) !== null).length;
  const few = rows.filter((row) => row.mean !== null).length < SMALL_FIGURE_MIN;
  return {
    class: {
      ...aggregates,
      classMean: few ? null : aggregates.classMean,
      passing: few ? null : aggregates.passing,
      columns: aggregates.columns.filter((c) => !hidden.has(c.activityId)),
      associations: aggregates.associations
        .filter((a) => a.outcome.kind !== "exam" || !hidden.has(a.outcome.activityId))
        .map((a) => (a.groups === null ? a : { ...a, groups: { ...a.groups, atOrBelow: side(a.groups.atOrBelow), above: side(a.groups.above) } })),
      components: aggregates.components.map((c) => (holders(c.id) < SMALL_FIGURE_MIN ? { ...c, classMean: null } : c)),
    },
    rows: rows.map((row) => ({ ...row, cells: shown(row.cells), signalsBefore: shown(row.signalsBefore) })),
  };
}
