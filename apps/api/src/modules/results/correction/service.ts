/**
 * The correction policy shared by the live player and completed copies.
 * This entry only reads a prepared item view. It never loads the attempt
 * lifecycle or the reports that consume it.
 */
import type { ItemCorrection } from "@quiz/contracts";
import { isFinishedAttempt, itemCorrectionShown } from "@quiz/domain";

import { feedbackAvailable, feedbackOf, type EvaluationRecord, type JoinedItem } from "../../evaluation/service.js";
import type { GradingRecord } from "../../grading/service.js";
import type { ItemView } from "../../live/service.js";
import { correctionOf } from "./item.js";

/**
 * Whether the feedback policy shows THE KEY to a student whose attempt is in
 * `attemptState`, now: the rule `studentFeedback` applies to that
 * attempt, read by the drill on the latest attempt (ADR-041 §13) and by the
 * reopen's audit. An exercise's key is shown once the attempt is handed
 * in (ADR-124); an exam's per its policy, once released.
 */
export function keyShownTo(evaluation: EvaluationRecord, attemptState: string): boolean {
  const policy = feedbackOf(evaluation);
  return policy.showKey && feedbackAvailable(policy, evaluation, attemptState).ok;
}

/**
 * ADR-124 §3: THE student exit of one question's correction on the player —
 * the check's reply and the attempt's own view, on a resume or a reload.
 * No route builds a key itself: both come through here, and the one rule
 * of `@quiz/domain` decides, per question, whether anything leaves
 * (`itemCorrectionShown`: an exercise, the question checked or the attempt
 * handed in); `null` otherwise. What leaves is what the feedback page shows
 * of the question under the effective policy (`feedbackOf`): the verdict and
 * the points of its VALIDATED grading (`pending` without one), the STUDENT's
 * key (`studentSolutionViewOf`: an essay's model answer, never its criteria,
 * ADR-037) and the explanation — in `itemView`, the attempt's own view of
 * the item, so the key reads in the player's coordinates (ADR-097) and on
 * the student's own draw (ADR-056 §5).
 */
export function studentItemCorrection(input: {
  evaluation: EvaluationRecord;
  attemptState: string;
  /** The question was checked in this attempt (`answers.checked_at`). */
  checked: boolean;
  item: Pick<JoinedItem["item"], "points" | "counting">;
  /** The attempt's one view of the item (`attemptItemView`). */
  itemView: ItemView;
  /** The cell's standing grading, if any: only a validated one is a verdict. */
  grading: Pick<GradingRecord, "points" | "maxPoints" | "state" | "details"> | null;
}): ItemCorrection | null {
  const { evaluation, item, itemView } = input;
  const shown = itemCorrectionShown({
    mode: evaluation.mode,
    checked: input.checked,
    attemptFinished: isFinishedAttempt(input.attemptState),
  });
  if (!shown) return null;
  const grading = input.grading?.state === "validated" ? input.grading : null;
  return correctionOf(feedbackOf(evaluation), grading, item, itemView);
}
