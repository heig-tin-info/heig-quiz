/**
 * When the list of questions of an evaluation may still change (issue #79,
 * F-EVAL-03) — a pure rule (invariant 8), because it is read TWICE: by the
 * `evaluation` service, which refuses the write, and by the items step of
 * the web app, which disables the controls instead of letting them fail.
 *
 * "The item list" is everything that decides what a student is asked and
 * for how much: adding, removing and reordering items, their points and
 * milestone flags, and the question version each one is frozen on.
 *
 * Two facts freeze it, and either one is enough:
 *
 *   1. an ATTEMPT exists. A student has an item order drawn from their seed
 *      over THIS list (F-EVAL-09); changing it under them changes what they
 *      were shown. This is the rule F-EVAL-03 states for version updates, and
 *      it was the only one the service enforced before #79;
 *   2. the evaluation has been OPENED to students: `lobby` and every state
 *      after it. From `lobby` on, anybody who enters gets an attempt built on
 *      the list as it stands (`live.enterEvaluation`), so an attempt count of
 *      zero only means "nobody has come in YET" — the race the first rule
 *      alone loses, and the bug of #79 (a running evaluation that nobody had
 *      entered, or a closed one, still let a teacher remove questions).
 *
 * A teacher who needs to change the list of an opened evaluation nobody has
 * entered moves it back to `draft` first (`lobby → draft` and `closed →
 * draft` are legal while no attempt exists): the edit is then an explicit
 * step, never a side effect on something students can see.
 */

/** Every stored state of an evaluation, in lifecycle order: the one list of their names. */
export const EVALUATION_STATES = [
  "draft",
  "scheduled",
  "lobby",
  "running",
  "paused",
  "closed",
  "grading",
  "released",
] as const;

/** `graded` is not one: it is `closed` with no proposed grading left (decision D6). */
export type EvaluationStateName = (typeof EVALUATION_STATES)[number];

/**
 * Closed, being graded or released: the second half of an evaluation's life.
 * The server refuses the grade table's release and the per-question debrief
 * before it (`not_over`, ADR-033), and the web offers them only then — one
 * rule, so a button never leads to a refusal.
 */
export const OVER_STATES = ["closed", "grading", "released"] as const satisfies readonly EvaluationStateName[];

/** Whether the evaluation is in one of {@link OVER_STATES}. */
export const isEvaluationOver = (state: string): boolean => (OVER_STATES as readonly string[]).includes(state);

/**
 * The states in which the evaluation is open to students: the waiting room,
 * running, paused. The live dashboard is their screen, an exercise with
 * retakes takes them (ADR-025), the deploy guard names them.
 */
export const OPEN_STATES = ["lobby", "running", "paused"] as const satisfies readonly EvaluationStateName[];

/** Whether the evaluation is in one of {@link OPEN_STATES}. */
export const isEvaluationOpen = (state: string): boolean =>
  (OPEN_STATES as readonly string[]).includes(state);

/** The states in which no student can have entered: nothing is open yet. */
export const ITEM_LIST_EDITABLE_STATES: readonly EvaluationStateName[] = ["draft", "scheduled"];

/**
 * Why the item list is frozen: `attempts` (somebody has an attempt) or
 * `opened` (the evaluation has been opened to students). When both hold,
 * `attempts` wins — it is the older rule and the stronger reason.
 */
export type ItemListLock = "attempts" | "opened";

export function itemListLock(
  state: EvaluationStateName,
  attemptCount: number,
): ItemListLock | null {
  if (attemptCount > 0) return "attempts";
  if (!ITEM_LIST_EDITABLE_STATES.includes(state)) return "opened";
  return null;
}

/** A stale tab may miss new items or still name deleted ones. Keep each
 * current item once, appending omitted items in their current order. */
export function reorderEvaluationItems<T extends { id: string }>(current: readonly T[], requested: readonly string[]): T[] {
  const remaining = new Map(current.map((item) => [item.id, item]));
  const ordered: T[] = [];
  for (const id of requested) {
    const item = remaining.get(id);
    if (!item) continue;
    ordered.push(item);
    remaining.delete(id);
  }
  return [...ordered, ...remaining.values()];
}
