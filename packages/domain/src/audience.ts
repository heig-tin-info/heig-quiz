/**
 * The partial audience of an evaluation (ADR-152) — pure rules
 * (invariant 8). An evaluation is sat by its whole classroom, or by a closed
 * list of its roster lines: its AUDIENCE, a make-up ("rattrapage") for the
 * students absent from an exam. A staff seat (ADR-018) is always in it and
 * never counted; who else may sit, read or be graded on the evaluation is
 * the API's one seat predicate, which reads the stored list.
 *
 * The audience is `null` for the whole classroom and a list of roster-line
 * ids otherwise — a list left empty when every line of it was deleted from
 * the roster, which then admits no student. A request says "the whole
 * classroom" with an empty list ({@link requestedAudience}).
 */
import type { EvaluationModeName } from "./evaluationConfig.js";
import type { EvaluationStateName } from "./itemList.js";
import { isEvaluationOver } from "./itemList.js";

/** The whole classroom (`null`), or the ids of the roster lines that sit it. */
export type Audience = readonly string[] | null;

/** What a request's list means: an empty one is the whole classroom; duplicates collapse. */
export function requestedAudience(ids: readonly string[]): Audience {
  return ids.length === 0 ? null : [...new Set(ids)];
}

/** Whether the mode takes a partial audience: an exam only in v1 (ADR-152 §1). */
export const audienceAllowedFor = (mode: EvaluationModeName): boolean => mode === "exam";

/**
 * THE seat rule of a partial audience (ADR-152, invariant 6): a staff seat
 * (ADR-018) always, a student line when the audience is the whole classroom
 * (`null`) or names it. The API's SQL form of the same rule is
 * `audienceAdmits` (`apps/api/src/db/evaluation.ts`), which every roster
 * query reads; `audience.db.test.ts` pins both on the same seats.
 */
export function admits(audience: ReadonlySet<string> | null, seat: { enrollmentId: string; staff: boolean }): boolean {
  return seat.staff || audience === null || audience.has(seat.enrollmentId);
}

/**
 * Why an audience change is refused, in the order the rule checks it:
 *
 * - `audience_exam_only`: a partial audience on anything but an exam (422);
 * - `audience_frozen`: the evaluation is closed, graded or released — who
 *   sat it is history (409);
 * - `audience_narrowed`: students may be in the room (lobby, running,
 *   paused): the audience may only grow — a student removed would lose the
 *   evaluation, and with it the extra time of their seat, mid-run (409).
 */
export type AudienceRefusal = "audience_exam_only" | "audience_frozen" | "audience_narrowed";

/** Whether `after` admits every student `before` admits. */
function widens(before: Audience, after: Audience): boolean {
  if (after === null) return true;
  if (before === null) return false;
  const kept = new Set(after);
  return before.every((id) => kept.has(id));
}

/** Whether two audiences admit the same students, whatever the order of their lines. */
export function sameAudience(before: Audience, after: Audience): boolean {
  if (before === null || after === null) return before === after;
  const a = new Set(before);
  const b = new Set(after);
  return a.size === b.size && [...a].every((id) => b.has(id));
}

/**
 * How an evaluation's audience may change in its state (ADR-152 §6): freely
 * in draft and scheduled, only growing while students may be in the room
 * (lobby, running, paused), not at all from the close on. The one statement
 * of the rule by state: {@link audienceRefusal} reads it, and so does the
 * web's editor, box by box.
 */
export type AudienceEditing = "free" | "grow" | "frozen";
export function audienceEditing(state: EvaluationStateName): AudienceEditing {
  if (isEvaluationOver(state)) return "frozen";
  return state === "draft" || state === "scheduled" ? "free" : "grow";
}

/**
 * Whether an evaluation of `mode` in `state` may go from audience `before`
 * to `after` (ADR-152 §6): free in draft and scheduled, widen-only while
 * students may be in the room, frozen from the close on. Sending the
 * audience it already has is no change, and never refused — whatever the
 * state, as for the mode (ADR-092).
 */
export function audienceRefusal(input: {
  mode: EvaluationModeName;
  state: EvaluationStateName;
  before: Audience;
  after: Audience;
}): AudienceRefusal | null {
  const { mode, state, before, after } = input;
  if (after !== null && !audienceAllowedFor(mode)) return "audience_exam_only";
  if (sameAudience(before, after)) return null;
  const editing = audienceEditing(state);
  if (editing === "frozen") return "audience_frozen";
  if (editing === "free") return null;
  return widens(before, after) ? null : "audience_narrowed";
}

// --- Make-up candidates (ADR-152 §3) -------------------------------------------

/**
 * A candidate's state on the source exam, which the make-up dialog shows
 * and warns on:
 *
 * - `excused`: the `excused` gradebook mark on the source's column — the
 *   one state ticked by default;
 * - `absent`: a staff `absent` mark (a1.0, counted);
 * - `score`: a staff `score` mark — a grade stands in the cell;
 * - `not_taken`: no handed-in attempt and no mark — an empty cell, or the
 *   derived a1.0 of a released exam.
 */
export const MAKEUP_SOURCE_STATES = ["excused", "absent", "score", "not_taken"] as const;
export type MakeupSourceState = (typeof MAKEUP_SOURCE_STATES)[number];

/** What the source exam says of one student seat. */
export interface MakeupSourceFacts {
  /** A handed-in official attempt on the source — a paper copy counts (F-PAPER-*). */
  handedIn: boolean;
  /** The staff mark on the source's gradebook column, if any. */
  mark: "absent" | "excused" | "score" | null;
}

/**
 * Whether a student seat is a make-up candidate, and in which state: every
 * seat that did not hand the source in, and every excused one whatever it
 * handed in. Null: not a candidate.
 */
export function makeupCandidate(facts: MakeupSourceFacts): MakeupSourceState | null {
  if (facts.mark === "excused") return "excused";
  if (facts.handedIn) return null;
  return facts.mark === "absent" || facts.mark === "score" ? facts.mark : "not_taken";
}

/** Whether the dialog ticks a candidate of this state by default: the excused only. */
export const makeupPreselected = (state: MakeupSourceState): boolean => state === "excused";

/**
 * Whether ticking a candidate of this state deserves a warning in the
 * dialog: something already stands in their source cell that the make-up
 * will not replace (ADR-152 §2: nothing is written back to the source).
 */
export const makeupStateWarns = (state: MakeupSourceState): state is "absent" | "score" =>
  state === "absent" || state === "score";
