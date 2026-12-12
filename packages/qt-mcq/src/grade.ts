/**
 * `mcq` grading (docs/04 §4.4, PLAN-MVP §2.1).
 *
 * The five policies live in `@quiz/domain/mcqScore` and are NOT reimplemented
 * here: this module only resolves WHICH policy applies, maps an answer onto
 * that function and onto the item scale. An unanswered question scores 0
 * (F-GRADE-01) and an over-long payload is truncated rather than refused — an
 * answer is never lost.
 *
 * The policy is a three-level hierarchy, resolved here and nowhere else:
 *
 *   1. the teacher's preference (`users.mcq_policy`), which seeds
 *   2. the evaluation's own setting (`evaluations.mcq_policy`), handed over
 *      in `GradeContext.defaults.mcq`, which is what
 *   3. a question configured `inherit` defers to. A question that names a
 *      policy overrides both.
 *
 * `POST /questions/:id/try` — the teacher's Try panel — has NO evaluation, so
 * it passes no `defaults`: an `inherit` question is then graded with the
 * platform's default (`DEFAULT_MCQ_SCORE_POLICY`, proportional since
 * ADR-154), not with the teacher's preference.
 *
 * Above the three levels sits the evaluation's NEGATIVE MARKING (ADR-026,
 * `defaults.mcq.negativeMarking`): when it is on, every choice question of
 * the evaluation, single or multiple answer, is scored with the negative
 * rule of `mcqFraction`, whatever its policy — and the points may be below 0.
 */
import type { GradeContext, GradedResult } from "@quiz/core/server";
import { DEFAULT_MCQ_SCORE_POLICY, mcqFraction, truncateSelection } from "@quiz/domain/mcqScore";
import { round2 } from "@quiz/domain/round";
import {
  correctIndices,
  McqDefaultsSchema,
  type McqAnswer,
  type McqDefaults,
  type McqConfig,
  type McqDetails,
  type McqPolicy,
} from "./schema.js";

/** The evaluation's `mcq` entry of `defaults`, or null when absent or unreadable. */
function mcqDefaultsOf(defaults: GradeContext["defaults"] | undefined): McqDefaults | null {
  const parsed = McqDefaultsSchema.safeParse(defaults?.["mcq"]);
  return parsed.success ? parsed.data : null;
}

/** {@link resolvePolicy} on an entry already parsed: the question's own, else the evaluation's, else the default. */
function applied(config: McqConfig, evaluation: McqDefaults | null): McqPolicy {
  if (config.mode === "single") return "all_or_nothing";
  if (config.policy !== "inherit") return config.policy;
  return evaluation?.policy ?? DEFAULT_MCQ_SCORE_POLICY;
}

/**
 * The applied policy: the question's own, or the evaluation's when it says
 * `inherit`. A `single` question is always all or nothing — with one key
 * there is nothing to be partial about — whatever either level says.
 */
export function resolvePolicy(
  config: McqConfig,
  defaults: GradeContext["defaults"] | undefined,
): McqPolicy {
  return applied(config, mcqDefaultsOf(defaults));
}

/** Whether the evaluation behind `defaults` scores its choice questions negatively (ADR-026). */
export function negativeMarkingOf(defaults: GradeContext["defaults"] | undefined): boolean {
  return mcqDefaultsOf(defaults)?.negativeMarking === true;
}

/**
 * Whether the student is told that a wrong choice ticked costs part of this
 * question's points (ADR-154): a view built for an evaluation (without
 * `defaults` no rule is stated), a scored one (never a poll), without
 * negative marking (which says it its own way), and the RESOLVED policy
 * `symmetric`, so never a `single` question. It reads the mode and the
 * policies, never the key: hiding it when there is no distractor would tell
 * the student so.
 */
export function wrongTickCostsOf(config: McqConfig, defaults: GradeContext["defaults"] | undefined): boolean {
  const evaluation = mcqDefaultsOf(defaults);
  if (evaluation === null || evaluation.scored === false || evaluation.negativeMarking === true) return false;
  return applied(config, evaluation) === "symmetric";
}

export function gradeMcq(
  config: McqConfig,
  answer: McqAnswer | null,
  itemPoints: number,
  defaults?: GradeContext["defaults"],
): GradedResult<McqDetails> {
  const policy = resolvePolicy(config, defaults);
  const negativeMarking = negativeMarkingOf(defaults);
  const correct = correctIndices(config);
  const { selected, truncated } = truncateSelection(
    answer === null ? [] : answer.selected,
    config.maxSelections ?? null,
  );
  const score = mcqFraction({
    correct,
    selected,
    choiceCount: config.choices.length,
    policy,
    negativeMarking,
    mode: config.mode,
  });

  return {
    kind: "graded",
    points: round2(score.fraction * itemPoints),
    maxPoints: itemPoints,
    // Deterministic: nothing here needs a teacher's eyes.
    state: "validated",
    details: {
      // The APPLIED policy, `inherit` resolved: the teacher panel shows what
      // actually scored this answer, not what the config happens to say now.
      policy,
      ...(negativeMarking ? { negativeMarking: true } : {}),
      correct,
      selected,
      c: score.c,
      w: score.w,
      C: score.C,
      W: score.W,
      fraction: score.fraction,
      truncated,
    },
  };
}
