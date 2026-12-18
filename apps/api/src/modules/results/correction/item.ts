import { BREAKDOWN_KEY, TEACHER_ONLY_DETAIL_KEYS, type FeedbackPolicy, type ItemCorrection } from "@quiz/contracts";
import { shownPoints } from "@quiz/domain";

import type { JoinedItem } from "../../evaluation/service.js";
import { verdictOf, type GradingRecord } from "../../grading/service.js";
import type { ItemView } from "../../live/service.js";
import { solutionViewOf, stripKeys, studentSolutionViewOf } from "../../live/studentView.js";
import { typeOf } from "../../pool/service.js";

/**
 * One question's correction under `policy`, from its VALIDATED grading (or
 * none: `pending`): what the feedback page (`reviewedItems`) and the
 * player (`studentItemCorrection`) both show of it — the verdict, the
 * points as a student reads them (a bonus never "−4 / 2", ADR-108), the
 * student's key (the grading criteria stay the teacher's, ADR-037), the
 * explanation, in `itemView`'s coordinates, and the grading's breakdown
 * through {@link filterDetails}.
 *
 * The breakdown is written in CANONICAL indices (an mcq's `selected`, a
 * dropdown's `given`), the teacher's order. On a shuffled view they would
 * tell the student how their choices were moved (ADR-097), so it leaves in
 * its key-hidden form there, whatever the policy: the key itself travels in
 * `solution`, in the view's coordinates. Unshuffled, position and index are
 * one and the policy decides.
 */
export function correctionOf(
  policy: FeedbackPolicy,
  grading: Pick<GradingRecord, "points" | "maxPoints" | "state" | "details"> | null,
  item: Pick<JoinedItem["item"], "points" | "counting">,
  itemView: ItemView,
  audience: CorrectionAudience = "student",
): ItemCorrection {
  const { type, config, view, instance } = itemView;
  const detailsPolicy = view.shuffle ? { ...policy, showKey: false } : policy;
  return {
    verdict: grading ? verdictOf(grading) : "pending",
    points: grading ? shownPoints(grading.points, item.counting) : null,
    maxPoints: item.points,
    solution: policy.showKey ? KEY_OF[audience](type, config, view) : null,
    explanation: policy.showExplanation && instance.explanation !== "" ? instance.explanation : null,
    details: grading ? filterDetails(type, grading.details, detailsPolicy, audience) : null,
  };
}

/**
 * Who reads a correction: a student (every student exit: the key through
 * `studentSolutionViewOf`, the breakdown through the type's hook), or the
 * staff's copy, which reads both whole: `toSolution`'s key for every type
 * (an essay's criteria, a hidden test case), as the grading panel does.
 */
export type CorrectionAudience = "student" | "staff";

const KEY_OF: Record<CorrectionAudience, typeof solutionViewOf> = {
  staff: solutionViewOf,
  student: studentSolutionViewOf,
};

/**
 * The per-type redaction of `gradings.details` (§4.6, decision D15).
 *
 * `gradings.details` is written by `type.grade` FOR THE TEACHER: it holds
 * whatever justifies the score — the correct choices of an `mcq`, every
 * expected blank of a `cloze`, which matcher a `short` answer hit, a `code`
 * question's hidden cases. It is the one payload that does not travel through
 * `toStudent`, so the policy is applied here, in two layers:
 *
 *   1. the type's own `QuestionTypeServer.studentDetails` hook, which
 *      knows what its breakdown means and keeps the feedback that is not a
 *      key (the verdicts, the student's own text, the case pass/fail);
 *   2. a blind strip of {@link FORBIDDEN_DETAIL_KEYS}, so a type that gains a
 *      key-bearing field and forgets the hook still cannot publish it.
 *
 * `showKey` means the key is published (the teacher's choice, or an
 * exercise's forced one, ADR-124): layer 2 is off, and layer 1 still runs,
 * because what a breakdown holds is not always the key a student may read —
 * a `code` question's hidden case, a `circuit`'s hidden stimulus, stay the
 * teacher's under every policy (D15, #998). An LLM's justification
 * (`JUSTIFICATION_KEY`) and the rest of its reply (`AI_KEY`, ADR-063) are
 * the teacher's under every policy too (ADR-045, open question 27) and are
 * stripped first, as is the warning of a parameterized question served
 * from a fallback draw (`INSTANCE_WARNING_KEY`, ADR-056 §7).
 *
 * The `staff` audience (the teacher's copy, `staffCopy`) skips both
 * layers: it reads the breakdown whole, but for those teacher-only keys.
 *
 * The list is its OWN, not `FORBIDDEN_STUDENT_KEYS` (`live/studentView.ts`):
 * what carries a key in a grading breakdown is these five fields, and
 * `details` may also be a teacher's manual override of any shape, which the
 * question-payload list would redact for no reason (`explanation`,
 * `answers`, …). Four of the five are on the common floor of `@quiz/core`;
 * `expected` is not, because a visible code case publishes it
 * (`results.db.test.ts` pins both facts).
 */
export const FORBIDDEN_DETAIL_KEYS: readonly string[] = [
  "correct",
  "expected",
  "matchers",
  "pattern",
  "referenceSolution",
];

const teacherOnlyDetailKeys = new Set(TEACHER_ONLY_DETAIL_KEYS);
const forbiddenDetailKeys = new Set([...FORBIDDEN_DETAIL_KEYS, ...teacherOnlyDetailKeys]);

/**
 * The one exception of layer 2, and it is the published half of a `code`
 * question: the expected output of a case the teacher marked `visible` is
 * already in the student's own question payload (`toStudent`, deviation
 * W3-4), so removing it here would only blank the comparison the review
 * shows. A hidden case never carries one by the time it gets here — layer 1
 * removed it.
 */
const publishedExpected = (object: Record<string, unknown>, key: string): boolean =>
  key === "expected" && object["visible"] === true;

export function filterDetails(
  type: string,
  details: unknown,
  policy: FeedbackPolicy,
  audience: CorrectionAudience = "student",
): unknown {
  if (details === null || details === undefined) return null;
  if (audience === "staff") return stripKeys(details, teacherOnlyDetailKeys);
  const shaped = isManualOverride(details)
    ? manualStudentDetails(details, policy)
    : (typeOf(type).studentDetails?.(details, policy) ?? details);
  if (policy.showKey) return stripKeys(shaped, teacherOnlyDetailKeys);
  return stripKeys(shaped, forbiddenDetailKeys, publishedExpected);
}

/**
 * A teacher's override (`manualOverride`, `grading/teacherWrites.ts`) replaces
 * the type's details with `{ manual: true }` and, for a type graded by
 * criteria, the validated breakdown: not the shape the type's
 * `studentDetails` hook reads (a `code` hook maps over `cases`), so it never
 * goes through it. The breakdown is the key's (ADR-118 §5), the rest is the
 * marker.
 */
const isManualOverride = (details: unknown): details is Record<string, unknown> =>
  typeof details === "object" && details !== null && (details as Record<string, unknown>)["manual"] === true;

function manualStudentDetails(details: Record<string, unknown>, policy: FeedbackPolicy): Record<string, unknown> {
  if (policy.showKey) return details;
  const { [BREAKDOWN_KEY]: _breakdown, ...rest } = details;
  return rest;
}
