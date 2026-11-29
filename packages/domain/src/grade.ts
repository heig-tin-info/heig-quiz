/**
 * The Swiss grade scale (F-RES, F-EVAL-10, PLAN-MVP §7.1).
 *
 * A grade is 1.0 … 6.0 at one decimal. `linear` maps the point total onto
 * the scale. The total leaves out the bonus items (ADR-052), so a student's
 * points may exceed it: the grade is then capped at 6.
 */
import type { EvaluationModeName } from "./evaluationConfig.js";
import { round2, roundToTenth, type Rounding } from "./round.js";

/** How a grade is rounded; the scale itself is linear (ADR-052). */
export type Scale = { rounding?: Rounding | undefined };

export const MIN_GRADE = 1;
export const MAX_GRADE = 6;

/**
 * points -> Swiss grade 1.0 … 6.0 at 0.1: 1 + 5 * points / total, capped at 6
 * (the points of the bonus items may carry a student past the total,
 * ADR-052). `total <= 0` gives 1.0; negative points clamp to 1.0 (a caller
 * that went through {@link attemptTotal} never passes any).
 */
export function gradeFromPoints(points: number, total: number, scale: Scale): number {
  if (!(total > 0)) return MIN_GRADE;
  const raw = 1 + 5 * (points / total);
  return Math.min(MAX_GRADE, Math.max(MIN_GRADE, roundToTenth(raw, scale.rounding ?? "nearest")));
}


/**
 * A grade in tenths, as it is WRITTEN (`formatGrade`): a class mean of 3.96
 * reads "4.0" and must be judged as a 4.0, not as a fail in disguise.
 * Integers, so that a bound like 4.3 is never missed by a float hair.
 */
const tenths = (grade: number) => Math.round(grade * 10);

/** The pass mark of the Swiss scale: a grade of at least this, as written, passes. */
export const PASS_GRADE = 4;

/** True when the grade, as written, is a pass ({@link PASS_GRADE} in the Swiss system). */
export function isPassing(grade: number): boolean {
  return tenths(grade) >= PASS_GRADE * 10;
}

/**
 * How a grade reads at a glance: below the pass mark, just above it, or
 * comfortably above. A screen colours a grade by this (red, orange, plain
 * ink), the same way for the teacher and for the student.
 */
export type GradeBand = "fail" | "borderline" | "pass";

export function gradeBand(grade: number): GradeBand {
  if (!isPassing(grade)) return "fail";
  return tenths(grade) < 45 ? "borderline" : "pass";
}

/**
 * The ECTS letter a Swiss grade corresponds to, as HEIG-VD maps it: F below
 * 3.5, FX up to the pass mark, then E, D, C, B and A. The lower bound of each
 * letter is inclusive, and the grade is compared as written (one decimal).
 */
export type GradeLetter = "F" | "FX" | "E" | "D" | "C" | "B" | "A";

const LETTERS: readonly [fromTenths: number, letter: GradeLetter][] = [
  [58, "A"],
  [53, "B"],
  [48, "C"],
  [43, "D"],
  [40, "E"],
  [35, "FX"],
];

export function gradeLetter(grade: number): GradeLetter {
  const g = tenths(grade);
  return LETTERS.find(([from]) => g >= from)?.[1] ?? "F";
}

/**
 * How an item counts (ADR-052, ADR-108): `normal`, in the total and in the
 * student's points; `bonus`, out of the total, its points floored at 0 and
 * still lifting the student; `neutralized`, out of the total AND out of every
 * student's points. ONE stored state per item (`evaluation_items.counting`).
 * The builder offers `normal` and `bonus`; `neutralized` is a grading-time
 * act once the item list is frozen (ADR-108).
 */
export const ITEM_COUNTINGS = ["normal", "bonus", "neutralized"] as const;
export type ItemCounting = (typeof ITEM_COUNTINGS)[number];

/**
 * THE points one cell adds to a student's sum (ADR-108): 0 on a neutralized
 * item, floored at 0 on a bonus item, as stored on a normal one. Stored
 * gradings are never rewritten when an item's counting changes: the floor
 * and the neutralization are applied here, at sum time, so the change is
 * reversible any number of times.
 */
export function countedPoints(points: number, counting: ItemCounting): number {
  if (!countsForStudent(counting)) return 0;
  // `+ 0` turns a `-0` into a `0`.
  return counting === "bonus" ? Math.max(0, points) + 0 : points;
}

/**
 * The points a student's copy and the results grid SHOW for one cell
 * (ADR-108): a bonus cell as it counts, floored at 0 — a bonus never reads
 * "−4 / 2" —, a neutralized or normal cell as stored (a neutralized one is
 * drawn struck through). The grading panel shows the stored points, which
 * the teacher edits.
 */
export function shownPoints(points: number, counting: ItemCounting): number {
  return counting === "bonus" ? countedPoints(points, counting) : points;
}

/**
 * Whether an item counts for the student (ADR-108): a neutralized item does
 * not — its cells add nothing, and an ungraded answer of it is not awaited
 * (it is never "pending", for the student nor on the teacher's progress).
 */
export function countsForStudent(counting: ItemCounting): boolean {
  return counting !== "neutralized";
}

/**
 * The counting an item takes into a copy (ADR-108): a duplicate, a template
 * saved from an evaluation, an instance, a template pull. A neutralization
 * judged one run's question, not the question: the copy counts it normally.
 * A bonus is the teacher's design and is kept.
 */
export function copiedCounting(counting: ItemCounting): ItemCounting {
  return counting === "neutralized" ? "normal" : counting;
}

/**
 * THE total of an attempt: the sum of its per-question points, each through
 * {@link countedPoints}, rounded to the granularity of `gradings.points`,
 * and FLOORED AT 0 (ADR-026, #130).
 *
 * Under negative marking a question may be worth less than nothing, and those
 * negative points are stored and shown as such, question by question. The
 * evaluation as a whole is not: a student whose guesses cost more than their
 * right answers earned is brought back to 0, never below. Every total the
 * platform shows — the grade table, the CSV, the release snapshot, the kept
 * attempt of a retake (ADR-025), the student's own cards, the statistics —
 * is computed by this one function, and the grade is computed FROM it, so no
 * two screens can disagree on it.
 *
 * Outside negative marking every item scores in [0, max], and the floor
 * changes nothing.
 */
export function attemptTotal(cells: Iterable<{ points: number; counting: ItemCounting }>): number {
  let sum = 0;
  for (const cell of cells) sum += countedPoints(cell.points, cell.counting);
  // `+ 0` turns a `-0` into a `0`: a total prints as "0", never "-0".
  return Math.max(0, round2(sum)) + 0;
}

/**
 * THE total of an evaluation (ADR-052, ADR-108): the points of its items,
 * BONUS AND NEUTRALIZED ITEMS LEFT OUT, rounded by {@link round2} (decision
 * D13). The one definition behind the builder, the attempt view, the live
 * dashboard, the results, the feedback page, the templates and the release
 * snapshot. A student's points include the bonus items, so they may exceed
 * it ("21 / 18 pts").
 */
export function evaluationTotal(items: Iterable<{ points: number; counting: ItemCounting }>): number {
  return pointsWhere(items, "normal");
}

/** What the bonus items may add on top of {@link evaluationTotal}, rounded the same way. */
export function bonusTotal(items: Iterable<{ points: number; counting: ItemCounting }>): number {
  return pointsWhere(items, "bonus");
}

function pointsWhere(items: Iterable<{ points: number; counting: ItemCounting }>, counting: ItemCounting): number {
  let sum = 0;
  for (const item of items) if (item.counting === counting) sum += item.points;
  return round2(sum);
}

/**
 * Readiness `no_graded_points` (ADR-052): an exam or an exercise whose
 * {@link evaluationTotal} is 0 — every question a bonus or neutralized, or
 * none worth a point — has nothing to grade against, and is not opened. A poll is never
 * graded, so it is never refused for it.
 */
export function lacksGradedPoints(mode: EvaluationModeName, total: number): boolean {
  return mode !== "poll" && !(total > 0);
}

/**
 * THE points of one automatically graded item: what its question type gave,
 * rounded by {@link round2} to the granularity of `gradings.points`. Stored
 * RAW whatever the item's counting (ADR-108): a bonus item is graded like
 * any other — under negative marking (ADR-026) with the negative rule — and
 * its floor at 0 is applied where the student's points are read
 * ({@link countedPoints}), never written, so a change of counting is
 * reversible. (Bonus gradings written before ADR-108 were floored at write
 * time and stay so.) Every automatic grade goes through this one function.
 */
export function itemPoints(raw: number): number {
  // `+ 0` turns a `-0` into a `0`, as in {@link attemptTotal}.
  return round2(raw) + 0;
}

/**
 * The points a teacher may give one item by hand (F-GRADE-05): `[0, max]`,
 * or `[-max, max]` for a choice question of an evaluation with negative
 * marking (ADR-026) — the same range the automatic grading can reach, so a
 * correction can land on any score the rule itself could have given. A
 * bonus item never scores below 0 (`scoresNegatively`, ADR-052).
 */
export function overridePointsRange(
  maxPoints: number,
  negative: boolean,
): { min: number; max: number } {
  return { min: negative ? -maxPoints : 0, max: maxPoints };
}
