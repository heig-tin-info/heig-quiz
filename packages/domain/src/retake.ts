/**
 * Several attempts on an `exercise` evaluation (F-EVAL-15, ADR-025, #92).
 *
 * Two rules, read by the server and by the screens alike:
 *
 *   - {@link retakeRefusal}: may this student start another attempt now? The
 *     server decides it on every `POST /evaluations/:id/retake`; the student
 *     home reads the same answer to decide whether to offer the button;
 *   - {@link keptAttempt}: which of a student's attempts counts, `best` or
 *     `last`. The results, the grade, the CSV, the release and the student's
 *     own card all use it, so they can never disagree on which attempt is the
 *     student's result;
 *   - {@link itemStanding} and {@link partialRetakeRefusal} (ADR-091): which
 *     questions of an attempt are acquired, and whether a retake may ask only
 *     the others.
 *
 * Pure: the current instant is injected, nothing is read from a database.
 */
import { checkAllowed } from "./correction.js";
import {
  isConfigFieldWritable,
  isLiveState,
  type ConfigLock,
  type EvaluationModeName,
} from "./evaluationConfig.js";
import type { EvaluationStateName } from "./itemList.js";
import type { NavigationMode } from "./questionProgress.js";

/** Which attempt a student's result is: the best score, or the last attempt (F-EVAL-15). */
export const RETAKE_KEEPS = ["best", "last"] as const;
export type RetakeKeep = (typeof RETAKE_KEEPS)[number];

/**
 * What a retake asks again (ADR-091): every question (`all`, ADR-025), or
 * only the questions to review (`to_review`) — the acquired ones are carried
 * over from the previous attempt as they stand.
 */
export const RETAKE_SCOPES = ["all", "to_review"] as const;
export type RetakeScope = (typeof RETAKE_SCOPES)[number];

/** `settings.retakes` of an evaluation, as on the wire. */
export interface RetakePolicy {
  enabled: boolean;
  keep: RetakeKeep;
  /** The most attempts a student may take in all; `null` is unlimited. */
  maxAttempts: number | null;
  /** ADR-091; absent is `all`: read it through {@link retakeScopeOf}. */
  scope?: RetakeScope | undefined;
}

/** The scope of a retake rule: absent (every evaluation stored before ADR-091) is `all`. */
export function retakeScopeOf(policy: Pick<RetakePolicy, "scope">): RetakeScope {
  return policy.scope ?? "all";
}

/**
 * Whether a retake may ask only the questions to review (ADR-091): the
 * exercise takes retakes and the teacher chose `to_review`.
 */
export function partialRetakesOn(mode: EvaluationModeName, policy: RetakePolicy): boolean {
  return retakesOn(mode, policy) && retakeScopeOf(policy) === "to_review";
}

/**
 * ADR-091 §1: a partial retake shows the acquired questions read-only and
 * lets the student move freely between the others, which only `free`
 * navigation does — a validated checkpoint carried over would close the
 * questions before it. The server refuses any other pairing while partial
 * retakes are on ({@link partialRetakesOn}, the one rule), and the editor
 * reads the same answer.
 */
export function retakeScopeFits(
  mode: EvaluationModeName,
  policy: RetakePolicy,
  navigation: NavigationMode,
): boolean {
  return !partialRetakesOn(mode, policy) || navigation === "free";
}

/**
 * Where a question of a finished attempt stands for a partial retake
 * (ADR-091 §2):
 *
 * - `acquired`: its validated points reach its maximum. A question worth
 *   nothing (maximum 0) is acquired whatever its grading — there is nothing
 *   to win by asking it again; a bonus question (ADR-052) is acquired at its
 *   maximum like any other;
 * - `pending`: no validated grading yet (a hand-, model- or runner-graded
 *   answer nobody settled). Asked again, like `to_review`, but shown
 *   "awaiting correction", never "wrong";
 * - `to_review`: validated, below its maximum.
 */
export const ITEM_STANDINGS = ["acquired", "to_review", "pending"] as const;
export type ItemStanding = (typeof ITEM_STANDINGS)[number];

export interface StandingInput {
  /** The item's points, as the evaluation gives them. */
  maxPoints: number;
  /** The VALIDATED points of the cell, or `null` when none is validated. */
  validatedPoints: number | null;
}

export function itemStanding(input: StandingInput): ItemStanding {
  if (input.maxPoints <= 0) return "acquired";
  if (input.validatedPoints === null) return "pending";
  return input.validatedPoints >= input.maxPoints ? "acquired" : "to_review";
}

/** One item with its standing, computed once by {@link itemStanding}. */
export interface StoodItem {
  id: string;
  standing: ItemStanding;
}

/** The ids of the acquired items among `items`, in their order (ADR-091 §2). */
export function acquiredItems(items: readonly StoodItem[]): string[] {
  return items.filter((item) => item.standing === "acquired").map((item) => item.id);
}

/**
 * Why a partial retake is refused, checked after {@link retakeRefusal}
 * passed (ADR-091 §3): the teacher did not choose `to_review` (`scope_all`),
 * or every question is already acquired (`nothing_to_review`) — "Redo
 * everything" is then the retake left. Two more {@link RetakeRefusal}s.
 */
export function partialRetakeRefusal(input: {
  mode: EvaluationModeName;
  retakes: RetakePolicy;
  /** The questions of the attempt the retake follows, with their standing. */
  items: readonly Pick<StoodItem, "standing">[];
}): Extract<RetakeRefusal, "scope_all" | "nothing_to_review"> | null {
  if (!partialRetakesOn(input.mode, input.retakes)) return "scope_all";
  if (input.items.every((item) => item.standing === "acquired")) return "nothing_to_review";
  return null;
}

/** The state of an attempt (`AttemptState` on the wire). */
export const ATTEMPT_STATES = ["not_started", "in_progress", "submitted", "expired"] as const;
export type AttemptStateName = (typeof ATTEMPT_STATES)[number];

/** Who closed an attempt: the ticker, the student's hand-in, or the teacher. */
export const ATTEMPT_CLOSERS = ["server", "student", "teacher"] as const;

/**
 * Where an attempt was answered (ADR-125 §9): on a screen, or on paper and
 * typed in by a staff member — one staff submission, handed in at once.
 */
export const ATTEMPT_ORIGINS = ["digital", "paper"] as const;

/** The types a paper copy's scan may have, read from its bytes (ADR-125 §15). */
export const PAPER_SCAN_MIMES = ["application/pdf", "image/png", "image/jpeg"] as const;

/** An attempt is finished once it is handed in or closed; only then may another start. */
export const FINISHED_ATTEMPT_STATES = ["submitted", "expired"] as const satisfies readonly AttemptStateName[];

/** Whether the attempt is in one of {@link FINISHED_ATTEMPT_STATES}. */
export function isFinishedAttempt(state: string): boolean {
  return (FINISHED_ATTEMPT_STATES as readonly string[]).includes(state);
}

/**
 * Whether the grading may write on an attempt now (ADR-067): while the
 * evaluation runs, only a finished attempt — one reopened since its hand-in
 * is graded at its next; once it is over, every attempt (an attempt left
 * open by a reopen before #95 included). A practice attempt started after
 * the due date (ADR-122) is graded at its hand-in only, whatever the state.
 *
 * ADR-124 §3: a CHECKED question of an exercise (`cell`) is gradable
 * whatever the attempt's state — its check graded it while the attempt was
 * open, and a runner's verdict lands after it — on a practice attempt as on
 * any other; and a reopen does not stand its grading down.
 */
export function gradableNow(
  evaluationState: EvaluationStateName,
  attempt: { state: AttemptStateName; afterDue?: boolean | undefined },
  cell?: { mode: EvaluationModeName; checked: boolean },
): boolean {
  if (cell?.checked === true && checkAllowed(cell.mode)) return true;
  if (attempt.afterDue === true) return isFinishedAttempt(attempt.state);
  return !isLiveState(evaluationState) || isFinishedAttempt(attempt.state);
}

/**
 * Only an `exercise` may allow several attempts. An exam is one sitting, and
 * a poll is one vote per participant; the server refuses the setting on both.
 */
export function retakesAllowedFor(mode: EvaluationModeName): boolean {
  return mode === "exercise";
}

/** Whether an evaluation of this mode, with these settings, takes retakes at all. */
export function retakesOn(mode: EvaluationModeName, policy: RetakePolicy): boolean {
  return retakesAllowedFor(mode) && policy.enabled;
}

/**
 * The rule an evaluation of `mode` is created with (ADR-025 §2, amended
 * 2026-12-12), `undefined` being no rule stored: an exercise takes several
 * attempts, the best kept, no maximum, every question asked again (scope
 * absent is `all`); any other mode stores none. Written at creation, and on
 * the way to an exercise that never expressed a rule
 * ({@link retakesAfterModeChange}); a stored evaluation without a rule still
 * reads as one attempt.
 */
export function defaultRetakesFor(mode: EvaluationModeName): RetakePolicy | undefined {
  return retakesAllowedFor(mode) ? { enabled: true, keep: "best", maxAttempts: null } : undefined;
}

/**
 * The retake rule a change of mode leaves stored (ADR-092, amended
 * 2026-12-12), `undefined` being no rule stored. Toward a mode that refuses
 * retakes, a rule switched on is dropped and one switched off stays as
 * stored; toward an exercise, a rule never expressed (absent) becomes
 * {@link defaultRetakesFor} and an expressed one, even off, stays.
 * Only the STORED rule moves here: a patch that sends the mode with a rule
 * of its own is judged on that rule.
 */
export function retakesAfterModeChange(
  to: EvaluationModeName,
  stored: RetakePolicy | undefined,
): RetakePolicy | undefined {
  if (!retakesAllowedFor(to)) return stored?.enabled === true ? undefined : stored;
  return stored ?? defaultRetakesFor(to);
}

// --- Widening the rule while the exercise runs (ADR-025 §2, amended 2026-11-27)

/**
 * Whether the retake rule may still move under `lock`, by widening only
 * ({@link retakesWidening}): an exercise that students are sitting
 * (`running`). Every other lock keeps it frozen with the rest of the
 * settings — after the close, practice after the due date (ADR-122) is the
 * way back in. Read by the `evaluation` service, which lets such a patch
 * through the lock, and by the configuration screen, which enables the
 * controls it allows.
 */
export function retakesWidenableUnder(lock: ConfigLock | null, mode: EvaluationModeName): boolean {
  return lock === "running" && retakesAllowedFor(mode);
}

/**
 * Whether `next` keeps or widens `stored`, the rule a running exercise
 * holds (ADR-025 §2, amended 2026-11-27). A rule switched off is one
 * attempt, whatever it still stores of an earlier choice — which a rule
 * switched on may therefore choose afresh. Allowed:
 *
 * - no change ({@link sameRetakeRule}); a rule left off stays exactly what
 *   it stores;
 * - switching it on, with any maximum, kept attempt and scope — the only
 *   moment the last two are chosen under the lock;
 * - once on, a higher maximum, no limit (`null`) being the highest.
 *
 * Never switching it off, never a lower maximum, never another kept attempt
 * or another scope once it is on: students already hold the rule they were
 * given. Whether `to_review` fits the navigation is
 * {@link retakeScopeFits}'s, checked beside this one.
 */
export function retakesWidening(stored: RetakePolicy, next: RetakePolicy): boolean {
  if (!next.enabled) return sameRetakeRule(stored, next);
  if (!stored.enabled) return true;
  if (next.keep !== stored.keep || retakeScopeOf(next) !== retakeScopeOf(stored)) return false;
  if (next.maxAttempts === null) return true;
  return stored.maxAttempts !== null && next.maxAttempts >= stored.maxAttempts;
}

/** Two rules that say the same, the scope read through {@link retakeScopeOf}. */
export function sameRetakeRule(a: RetakePolicy, b: RetakePolicy): boolean {
  return (
    a.enabled === b.enabled &&
    a.keep === b.keep &&
    a.maxAttempts === b.maxAttempts &&
    retakeScopeOf(a) === retakeScopeOf(b)
  );
}

/** A stored evaluation without a rule: one attempt (`retakesOf` of `@quiz/contracts`). */
const ONE_ATTEMPT: RetakePolicy = { enabled: false, keep: "best", maxAttempts: null };

/** The settings as the rules below read them: any object, its retake rule optional. */
type WithRetakes = { readonly [key: string]: unknown; retakes?: RetakePolicy | undefined };

/**
 * Whether `next` differs from `stored` by a widened retake rule at most
 * (ADR-025 §2, amended 2026-11-27): every other setting equal, and the rule
 * {@link retakesWidening}. Both are PARSED settings — the stored ones, and
 * the stored ones with the patch merged over them — so their keys come in
 * the schema's order and a JSON comparison is an equality: a client that
 * sends the whole settings back passes like one that sends the rule alone.
 */
export function settingsWidenRetakesOnly(stored: WithRetakes, next: WithRetakes): boolean {
  const { retakes: before, ...storedRest } = stored;
  const { retakes: after, ...nextRest } = next;
  return (
    JSON.stringify(storedRest) === JSON.stringify(nextRest) &&
    retakesWidening(before ?? ONE_ATTEMPT, after ?? ONE_ATTEMPT)
  );
}

/**
 * Whether a patch may write `field` (a key of `EvaluationPatch`) under
 * `lock`: what {@link isConfigFieldWritable} leaves open, and the settings of
 * an exercise students are sitting when they only widen its retake rule
 * ({@link retakesWidenableUnder}, {@link settingsWidenRetakesOnly}).
 * `settings` gives the parsed settings before and after the merge, asked
 * only when the answer depends on them. The API and the browser mock both
 * decide with it.
 */
export function patchFieldWritable(
  lock: ConfigLock | null,
  mode: EvaluationModeName,
  field: string,
  settings: () => { stored: WithRetakes; next: WithRetakes },
): boolean {
  if (isConfigFieldWritable(lock, field)) return true;
  if (field !== "settings" || !retakesWidenableUnder(lock, mode)) return false;
  const { stored, next } = settings();
  return settingsWidenRetakesOnly(stored, next);
}

/**
 * Why a retake is refused, in the order the rule checks it:
 *
 * - `not_allowed`: the evaluation does not take retakes (an exam, or the
 *   setting is off);
 * - `not_open`: the evaluation is not `running` — before the start there is
 *   the first attempt to take, and a paused, closed or released evaluation
 *   takes no new work;
 * - `closed`: the common end (`closesAt`) has come, even if the ticker has
 *   not closed the evaluation yet;
 * - `no_attempt`: the student has not taken the first attempt yet (that one
 *   is entered, not retaken);
 * - `unfinished`: the latest attempt is still open — a retake never runs
 *   beside another attempt;
 * - `max_attempts`: the maximum is reached;
 * - `scope_all`, `nothing_to_review`: a retake of the questions to review
 *   only, refused by {@link partialRetakeRefusal} (ADR-091).
 */
export const RETAKE_REFUSALS = [
  "not_allowed",
  "not_open",
  "closed",
  "no_attempt",
  "unfinished",
  "max_attempts",
  "scope_all",
  "nothing_to_review",
] as const;
export type RetakeRefusal = (typeof RETAKE_REFUSALS)[number];

export interface RetakeInput {
  mode: EvaluationModeName;
  retakes: RetakePolicy;
  evaluationState: EvaluationStateName;
  closesAt: Date | null;
  now: Date;
  /** The student's attempts on this evaluation, in any order. */
  attempts: readonly { attemptNumber: number; state: AttemptStateName }[];
}

/** {@link RetakeRefusal} for this student now, or `null` when a retake is allowed. */
export function retakeRefusal(input: RetakeInput): RetakeRefusal | null {
  if (!retakesOn(input.mode, input.retakes)) return "not_allowed";
  if (input.evaluationState !== "running") return "not_open";
  if (input.closesAt !== null && input.now.getTime() >= input.closesAt.getTime()) return "closed";
  const latest = latestAttempt(input.attempts);
  if (latest === null) return "no_attempt";
  if (!isFinishedAttempt(latest.state)) return "unfinished";
  const max = input.retakes.maxAttempts;
  if (max !== null && input.attempts.length >= max) return "max_attempts";
  return null;
}

/** The attempt with the highest number, or `null` for none. */
export function latestAttempt<T extends { attemptNumber: number }>(
  attempts: readonly T[],
): T | null {
  let latest: T | null = null;
  for (const attempt of attempts) {
    if (latest === null || attempt.attemptNumber > latest.attemptNumber) latest = attempt;
  }
  return latest;
}

/** An attempt as the kept rule reads it: its number, its state and its validated points. */
export interface ScoredAttempt {
  attemptNumber: number;
  state: AttemptStateName;
  points: number;
}

/**
 * The attempt a student's result is.
 *
 * Only a FINISHED attempt competes: an attempt still being written has no
 * score yet, and a result must not drop to zero the moment a student starts
 * a retake. Among them, `best` keeps the most points — a tie goes to the
 * latest, so the attempt the student remembers is the one shown — and `last`
 * keeps the latest.
 *
 * A student with no finished attempt keeps their latest one, whatever its
 * state: the grade table lists them as they are ("in progress"), not as
 * absent. `null` only when there is no attempt at all.
 */
export function keptAttempt<T extends ScoredAttempt>(
  attempts: readonly T[],
  keep: RetakeKeep,
): T | null {
  const finished = attempts.filter((a) => isFinishedAttempt(a.state));
  if (finished.length === 0) return latestAttempt(attempts);
  if (keep === "last") return latestAttempt(finished);
  let kept: T | null = null;
  for (const attempt of finished) {
    if (
      kept === null ||
      attempt.points > kept.points ||
      (attempt.points === kept.points && attempt.attemptNumber > kept.attemptNumber)
    ) {
      kept = attempt;
    }
  }
  return kept;
}
