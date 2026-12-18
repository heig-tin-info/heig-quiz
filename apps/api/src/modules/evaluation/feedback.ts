/** Feedback visibility shared by the results page, the student home and grading. */
import type { CardResults, FeedbackPolicy } from "@quiz/contracts";
import { feedbackGate, isEvaluationOver, type FeedbackGate } from "@quiz/domain";

import { feedbackOf } from "./reads.js";
import type { EvaluationRecord } from "./shared.js";

/**
 * Whether a student may see anything at all right now: `feedbackGate`
 * (`@quiz/domain`) fed with this evaluation and its EFFECTIVE policy
 * (`feedbackOf`). The drill's `keyShownTo` reads the same answer, so it
 * follows by construction.
 */
export function feedbackAvailable(
  policy: FeedbackPolicy,
  evaluation: EvaluationRecord,
  attemptState: string,
): FeedbackGate {
  return feedbackGate({
    when: policy.when,
    exam: evaluation.mode === "exam",
    evaluationOver: isEvaluationOver(evaluation.state),
    attemptOpen: attemptState === "in_progress" || attemptState === "not_started",
    released: evaluation.releasedAt !== null,
  });
}

/**
 * Whether a student may read the SCORE of this attempt right now: whenever
 * the feedback page shows the results. The student home asks this before it
 * prints a kept score, so the card never says more than the feedback page
 * would.
 */
export function scoreVisible(evaluation: EvaluationRecord, attemptState: string): boolean {
  return feedbackAvailable(feedbackOf(evaluation), evaluation, attemptState).ok;
}

/**
 * What the feedback page of the attempt that counts would give the student
 * (issue #203): `available` when it answers `available: true`; `none` when
 * nothing will ever be published — no attempt, or the policy `none`;
 * `pending` otherwise, the results still to come. The student home offers
 * "See my results" only on `available`, so the button never leads to "not
 * published yet". {@link feedbackAvailable} stays the one rule.
 */
export function resultsState(
  evaluation: EvaluationRecord,
  attemptState: string | null,
): CardResults {
  if (attemptState === null) return "none";
  const gate = feedbackAvailable(feedbackOf(evaluation), evaluation, attemptState);
  if (gate.ok) return "available";
  return gate.reason === "no_feedback" ? "none" : "pending";
}

/**
 * Whether a student may read their GRADE of this evaluation (F-RES-04): once
 * the results are released, and only where the feedback page would show it
 * ({@link resultsState} `available`) — never under the policy `none`. A
 * student who never began (no attempt, or one left in the lobby) reads the
 * scale minimum (`gradeShown`) under the same policy as one whose attempt
 * expired empty. The student home's card and the Grades page ask this
 * before they carry a grade.
 */
export function gradeReadable(evaluation: EvaluationRecord, attemptState: string | null): boolean {
  const began = attemptState !== null && attemptState !== "not_started";
  return (
    evaluation.releasedAt !== null &&
    resultsState(evaluation, began ? attemptState : "expired") === "available"
  );
}
