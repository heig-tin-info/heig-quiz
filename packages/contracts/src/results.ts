/**
 * `results` route schemas (PLAN-MVP §4.6, §7.1 and §3.5).
 *
 * Two audiences again:
 *   - the TEACHER sees every row, the statistics and the CSV export
 *     (F-RES-01, F-RES-02, F-RES-03);
 *   - the STUDENT sees their own attempt, through the feedback policy, and
 *     only once the results are released (F-RES-04). `studentFeedback()` in
 *     `modules/results/service.ts` is the only place that policy is applied,
 *     and it is the second half of the content gate of docs/05 §5.7.
 */
import { z } from "zod";

import { FEEDBACK_REFUSALS, ITEM_STANDINGS } from "@quiz/domain";

import { StaffItemRef } from "./common.js";
import { StudentContestation } from "./contestation.js";
import { EvaluationMode, GradingScale, ItemCounting, RetakeKeep, RetakeScope } from "./evaluation.js";
import { AttemptOrigin, AttemptState, RetakeRefusalReason } from "./live.js";
import { GradebookWeight } from "./gradebook.js";
import { Verdict } from "./grading.js";
import { GradingFigures } from "./gradingFigures.js";

/** A student with no attempt at all still gets a row, and a 1.0 (F-RES-02). */
export const ResultRowState = z.union([z.literal("absent"), AttemptState]);
export type ResultRowState = z.infer<typeof ResultRowState>;

export const ResultRow = z.object({
  userId: z.uuid(),
  /** The roster line: what a gradebook mark on this row is addressed by (`…/marks/:eid`). */
  enrollmentId: z.uuid(),
  displayName: z.string(),
  lastName: z.string(),
  firstName: z.string(),
  email: z.string(),
  attemptId: z.uuid().nullable(),
  /** Points per `evaluation_items.id`; a missing key is an ungraded item. */
  perItem: z.record(z.string(), z.number()),
  points: z.number(),
  grade: z.number(),
  durationS: z.number().int().nullable(),
  state: ResultRowState,
  /**
   * A teacher's own test attempt, taken from a staff seat (ADR-018). The row
   * is listed — the teacher wants to read their own walk — and it is in no
   * statistic, in no success rate and in no exported file.
   */
  staff: z.boolean(),
  /**
   * The gradebook's `excused` mark on this row (#969, ADR-074 amendment of
   * 2026-10-29), read by join, with its staff-only comment; null without
   * one. An excused row is listed and in no grade statistic (`stats`), nor
   * in the CSV's grade; the success rates keep its attempt.
   */
  excused: z.object({ comment: z.string().nullable() }).nullable(),
  /** ADR-125: the counted attempt is a paper copy (`digital` without one); the row's Paper badge. */
  origin: AttemptOrigin,
  /**
   * ADR-139: the OPEN contestations of the row's counted attempt. Never in
   * the CSV.
   */
  openContestations: z.number().int().nonnegative(),
});
export type ResultRow = z.infer<typeof ResultRow>;

export const ResultsStats = z.object({
  count: z.number().int(),
  mean: z.number(),
  median: z.number(),
  stdev: z.number(),
  min: z.number(),
  max: z.number(),
  /** Buckets of 0.5 grade, from 1.0 to 6.0 (PLAN-MVP §7.6). */
  histogram: z.array(z.object({ bucket: z.number(), count: z.number().int() })),
});
export type ResultsStats = z.infer<typeof ResultsStats>;

export const ResultsItem = StaffItemRef.extend({
  /** ADR-052, ADR-108: a bonus or neutralized item's points are not in `totalPoints`. */
  counting: ItemCounting,
  /** Mean of `points / maxPoints` over the validated gradings of this item. */
  successRate: z.number().nullable(),
});
export type ResultsItem = z.infer<typeof ResultsItem>;

export const ResultsView = z.object({
  evaluationId: z.uuid(),
  title: z.string(),
  totalPoints: z.number(),
  scale: GradingScale,
  released: z.boolean(),
  releasedAt: z.iso.datetime().nullable(),
  modifiedAfterRelease: z.boolean(),
  items: z.array(ResultsItem),
  rows: z.array(ResultRow),
  stats: ResultsStats,
  /**
   * ADR-122: how many students started a practice attempt after the due
   * date. Counted apart: a practice attempt is in no row, no figure above.
   */
  practisedCount: z.number().int().nonnegative().optional(),
  /**
   * ADR-139: the OPEN contestations of the class (the rows' counted
   * attempts, a teacher's test walk left out), and the instant the window
   * closes — null without one (an exercise, the policy `none`, a window of
   * 0 days, not released yet).
   */
  openContestations: z.number().int().nonnegative(),
  contestationClosesAt: z.iso.datetime().nullable(),
  /**
   * ADR-139: whether a contestation window applies here — a released exam
   * whose feedback policy shows results (`contestationWindowApplies`) —
   * so that the owner may close or extend one, or open one by extending
   * where `contestationClosesAt` is null (a window of 0 days, a policy
   * changed after the release). Always sent.
   */
  contestationApplies: z.boolean(),
});
export type ResultsView = z.infer<typeof ResultsView>;

/**
 * F-RES-03: one answer group of the per-question view. Its verdict comes
 * from the validated gradings of the answers in it (ADR-033).
 */
export const AnswerDistributionEntry = z.object({
  /** Canonical choice index for `mcq`, the normalised text otherwise. */
  key: z.string(),
  /** What the class wrote; `""` for an empty answer, which the client names. */
  label: z.string(),
  count: z.number().int(),
  /** `true` or `false` when every answer of the group agrees, `null` when mixed. */
  correct: z.boolean().nullable(),
  /** The part of the question the group answers (a cloze blank's index), or `null`. */
  part: z.number().int().nullable(),
});
export type AnswerDistributionEntry = z.infer<typeof AnswerDistributionEntry>;

/**
 * How the class fared on one item, over its counted attempts: an absent
 * student is in none of them, an answer still waiting for its grading to be
 * validated is in none of them either (ADR-033).
 */
export const ItemOutcomes = z.object({
  /** Full marks. */
  correct: z.number().int(),
  /** More than zero, less than full marks. */
  partial: z.number().int(),
  /** An answer at zero points or below (ADR-026). */
  wrong: z.number().int(),
  /** No answer, or one left blank on purpose. */
  blank: z.number().int(),
});
export type ItemOutcomes = z.infer<typeof ItemOutcomes>;

/**
 * F-RES-03: the per-question view, for the correction in front of the class
 * — the Results "Questions" tab and its projection. Served once the
 * evaluation is over (`closed`, `grading`, `released`), or once the
 * correction of an open exercise is published (ADR-050); `409 not_over`
 * before.
 */
export const ByQuestion = z.object({
  item: ResultsItem,
  /**
   * The papers the debrief counts, the same on every item: one per student,
   * the kept attempt — and while the exercise is still open, finished
   * attempts only (ADR-050): "handed in so far: n". It is not the sum of
   * `outcomes`: an answer whose grading is still a proposal is in this count
   * and in no outcome (ADR-033 §2). Carried on every item because the
   * response is an array; the projection reads the first.
   */
  papers: z.number().int(),
  /**
   * A parameterized question (ADR-056 §9): every student had their own
   * numbers, so `student`, `solution` and `explanation` are the instance of
   * the EXAMPLE values (seed 0), which the debrief names as such. What was
   * written is right for one student and wrong for another, so it is not
   * grouped: `distribution` is empty, but for an mcq's ticks, grouped by
   * choice (the same formula and verdict on every paper); `outcomes` holds
   * the verdicts. Absent for a static question.
   */
  parameterized: z.boolean().optional(),
  /** The question as a student saw it (seed 0), never the raw config. */
  student: z.unknown(),
  solution: z.unknown(),
  explanation: z.string().nullable(),
  outcomes: ItemOutcomes,
  /** Every answer group, most frequent first. */
  distribution: z.array(AnswerDistributionEntry),
  /**
   * How many attempts passed each test case: `code`'s cases, `blocks`'s
   * visible warehouses; empty for any other type. `label` is the
   * name the class may read: a hidden case reads as a student reads it
   * unless the feedback policy shows hidden case names (ADR-033).
   */
  casePassRate: z.array(
    z.object({ name: z.string(), label: z.string(), passed: z.number().int(), total: z.number().int() }),
  ),
  /** Mean of `points / maxPoints` over the attempts of `outcomes`, a blank at 0. */
  successRate: z.number().nullable(),
  avgMs: z.number().nullable(),
  /** ADR-139 §15: this question's agreement figures, for the staff's reading (the projection draws none). */
  figures: GradingFigures,
  /** The same over the whole evaluation, carried on every item like `papers`. */
  totalFigures: GradingFigures,
});
export type ByQuestion = z.infer<typeof ByQuestion>;

/** `POST /evaluations/:id/release` */
export const ReleaseBody = z.object({ confirm: z.literal(true) });
export type ReleaseBody = z.infer<typeof ReleaseBody>;

export const ReleaseResponse = z.object({
  releasedAt: z.iso.datetime().nullable(),
  rows: z.number().int(),
  released: z.boolean(),
});
export type ReleaseResponse = z.infer<typeof ReleaseResponse>;

/**
 * `POST /evaluations/:id/publish-correction` (ADR-050): an explicit teacher
 * act, irreversible, so the body says so like a release does.
 */
export const PublishCorrectionBody = z.object({ confirm: z.literal(true) });
export type PublishCorrectionBody = z.infer<typeof PublishCorrectionBody>;

/**
 * The instant it was published — the first publication's, on a repeated
 * call (idempotent) — and how many finished attempts were sent to grading.
 */
export const PublishCorrectionResponse = z.object({
  correctionPublishedAt: z.iso.datetime(),
  queued: z.number().int(),
});
export type PublishCorrectionResponse = z.infer<typeof PublishCorrectionResponse>;

/** The frozen snapshot stored in `evaluations.released_grades` (§3.5). */
export const ReleasedGrades = z.object({
  releasedAt: z.iso.datetime(),
  totalPoints: z.number(),
  scale: GradingScale,
  rows: z.array(
    z.object({
      attemptId: z.uuid().nullable(),
      userId: z.uuid(),
      points: z.number(),
      grade: z.number(),
      perItem: z.record(z.string(), z.number()),
    }),
  ),
});
export type ReleasedGrades = z.infer<typeof ReleasedGrades>;

// --- Student side ---------------------------------------------------------

export const StudentResultItem = z.object({
  itemId: z.uuid(),
  position: z.number().int(),
  /**
   * The question type id, so the client can mount the right `Review`. It is
   * not a secret — the student already saw the widget it names — and without
   * it the browser would have to guess the type from the shape of `student`
   * (deviation W10-1).
   */
  type: z.string(),
  points: z.number().nullable(),
  maxPoints: z.number(),
  /**
   * ADR-052: a bonus question, labelled as such; its points are not in the
   * total. ADR-108: a neutralized one is labelled "Not counted", its points
   * struck through.
   */
  counting: ItemCounting,
  verdict: Verdict.nullable(),
  /** The question as the student saw it, same seed, same shuffle. */
  student: z.unknown(),
  /** Only when `feedbackPolicy.showAnswer`. */
  answer: z.unknown().nullable(),
  /** Only when `feedbackPolicy.showKey`. */
  solution: z.unknown().nullable(),
  /** Only when `feedbackPolicy.showExplanation`. */
  explanation: z.string().nullable(),
  /** Filtered: hidden case bodies removed unless `showKey` (decision D15). */
  details: z.unknown().nullable(),
  /** Only when `feedbackPolicy.showTeacherComment`. */
  comment: z.string().nullable(),
});
export type StudentResultItem = z.infer<typeof StudentResultItem>;

/**
 * One question of the student's FEEDBACK page: the copy's item, plus what
 * ADR-139 adds there and nowhere else — the student's own contestation of
 * it (`null`: none) and whether it may be contested now (`contestable`, the
 * window and the domain's `unitRefusal`; the write decides again on the
 * database's clock). Never in a copy file, a staff copy or any other
 * student's view.
 */
export const StudentFeedbackItem = StudentResultItem.extend({
  contestation: StudentContestation.nullable(),
  contestable: z.boolean(),
});
export type StudentFeedbackItem = z.infer<typeof StudentFeedbackItem>;

/**
 * The student's retake standing on an exercise that allows several attempts
 * (F-EVAL-15, ADR-025), as the results page offers it. `refusal` is the
 * server's rule (`retakeRefusal`) evaluated now: `null` means a retake may
 * start, so the page never recomputes what the server would refuse.
 */
export const RetakeStatus = z.object({
  evaluationId: z.uuid(),
  keep: RetakeKeep,
  maxAttempts: z.number().int().nullable(),
  /** Attempts taken so far, the first included. */
  attemptCount: z.number().int(),
  refusal: RetakeRefusalReason.nullable(),
  /** ADR-091: what a retake may ask again; `to_review` comes with `review` beside it. */
  scope: RetakeScope,
});
export type RetakeStatus = z.infer<typeof RetakeStatus>;

/**
 * Where a question stands for a partial retake (ADR-091), `@quiz/domain`'s
 * `ItemStanding`: `acquired`, `to_review`, or `pending` (awaiting a
 * teacher's grading — asked again, but not wrong).
 */
export const ItemStanding = z.enum(ITEM_STANDINGS);
export type ItemStanding = z.infer<typeof ItemStanding>;

/**
 * One question of the attempt on the page, as a partial retake reads it
 * (ADR-091 §4): its id, its rank in the STUDENT's own order (0 is the first
 * question they saw) and its standing. Nothing else — no points, no answer,
 * no key — so it may travel under the policy `none`.
 */
export const ReviewItem = z.object({
  itemId: z.uuid(),
  rank: z.number().int().nonnegative(),
  standing: ItemStanding,
});
export type ReviewItem = z.infer<typeof ReviewItem>;

const StudentResults = z.object({
  available: z.literal(true),
  evaluation: z.object({
    id: z.uuid(),
    title: z.string(),
    releasedAt: z.iso.datetime().nullable(),
  }),
  attemptId: z.uuid(),
  /** The validated points: a cell still pending counts nowhere, never as 0. */
  points: z.number(),
  totalPoints: z.number(),
  /**
   * Null before the release and while a cell is pending — points only then
   * (`feedbackGradeShown`).
   */
  grade: z.number().nullable(),
  /** How many questions still wait for a validated grading. */
  pendingCount: z.number().int().nonnegative(),
  items: z.array(StudentFeedbackItem),
  /**
   * ADR-139: when the window to contest a question closes, on the server's
   * clock; null without one.
   */
  contestationClosesAt: z.iso.datetime().nullable(),
  /**
   * While an exercise with retakes is open: whether another attempt may
   * start now, and why not — the correction does not end the retakes.
   */
  retake: RetakeStatus.optional(),
  /**
   * Under the retake scope `to_review`, and for the student's latest
   * finished attempt: each question's standing, in the student's order
   * (ADR-091 §4). Its presence is what offers the retake of the questions to
   * review; their number is counted from it.
   */
  review: z.array(ReviewItem).optional(),
  /** ADR-122: a practice attempt after the due date — its points, never a grade (`grade` is null). */
  practice: z.literal(true).optional(),
});
type StudentResults = z.infer<typeof StudentResults>;

/**
 * Before the release — or under `feedbackPolicy.when = "none"` — the student
 * sees a reason and nothing else. No points, no answer, no key: the payload
 * carries no question content at all.
 */
export const FeedbackPending = z.object({
  available: z.literal(false),
  /**
   * `exam_open`: an exam not closed yet shows nothing, whatever its policy:
   * the results come after the deadline. An exercise is never pending once
   * handed in: it always shows its correction (ADR-124).
   */
  reason: z.enum(FEEDBACK_REFUSALS),
  evaluation: z.object({ id: z.uuid(), title: z.string() }),
});
export type FeedbackPending = z.infer<typeof FeedbackPending>;

export const StudentFeedback = z.discriminatedUnion("available", [
  StudentResults,
  FeedbackPending,
]);
export type StudentFeedback = z.infer<typeof StudentFeedback>;

/**
 * `GET /evaluations/:id/results/attempts/:attemptId`: one student's copy as
 * the TEACHER reads it from the results — every item with the answer, the
 * key, the explanation and the comment, whatever the feedback policy and
 * before any release. Never served to a student.
 */
export const StaffCopy = z.object({
  attemptId: z.uuid(),
  /** ADR-125 §9: a paper copy typed in by the staff. */
  origin: AttemptOrigin,
  /** ADR-125 §12: the paper attempt that replaced this one; it then counts nowhere. */
  supersededBy: z.uuid().nullable(),
  points: z.number(),
  totalPoints: z.number(),
  grade: z.number(),
  /** Items still waiting for a validated grading: counted nowhere. */
  pendingCount: z.number().int().nonnegative(),
  items: z.array(StudentResultItem),
});
export type StaffCopy = z.infer<typeof StaffCopy>;

/**
 * `GET /evaluations/:id/results/attempts/:attemptId/copy.json` (staff,
 * ADR-125 §4, §5): one student's copy as a file — the {@link StaffCopy} the
 * results view opens, everything shown, with who wrote it and which attempt
 * it is. The record of the export factory (ADR-121 §1); the PDF is drawn
 * from it. Here rather than in `exports.ts`, beside the shape it extends:
 * `exports.ts` is read by `evaluation.ts`, which this file reads.
 */
export const StaffCopyRecord = StaffCopy.extend({
  kind: z.literal("staff-copy"),
  version: z.literal(1),
  /** The server's clock. */
  generatedAt: z.iso.datetime(),
  evaluation: z.object({ id: z.uuid(), title: z.string(), mode: EvaluationMode }),
  student: z.object({
    /** Null: a guest's attempt (a poll's), which has no account. */
    userId: z.uuid().nullable(),
    displayName: z.string(),
    email: z.string().nullable(),
  }),
  attempt: z.object({ id: z.uuid(), number: z.number().int(), state: AttemptState }),
});
export type StaffCopyRecord = z.infer<typeof StaffCopyRecord>;

/**
 * `GET /attempts/:id/copy.json` (the student, ADR-112 amendment of
 * 2026-11-03, ADR-125 §18): the student's own copy of one handed-in attempt
 * as a file — the feedback page's {@link StudentResults}, built by the same
 * `studentFeedback` and nothing else, so the key, the explanation, the
 * answer and the comment are each there only where the policy shows them.
 * The retake offer and the standings are actions of the page, not part of
 * the copy; a practice attempt has none (ADR-122 §10). Here, beside the
 * shape it narrows, for the reason {@link StaffCopyRecord} is.
 */
export const StudentCopyRecord = StudentResults.omit({
  available: true,
  retake: true,
  review: true,
  practice: true,
  // The page's contestations (ADR-139) are an act on the page, not the copy.
  contestationClosesAt: true,
}).extend({
  items: z.array(StudentResultItem),
  kind: z.literal("student-copy"),
  version: z.literal(1),
  /** The server's clock. */
  generatedAt: z.iso.datetime(),
});
export type StudentCopyRecord = z.infer<typeof StudentCopyRecord>;

/**
 * Where a row of the student's Grades page stands (F-RES-04, F-ORG-14):
 * `released` — the results are released; `withheld` — released, under the
 * feedback policy `none`: the grade is not shared; `available` — not
 * released, but the feedback page already shows them (the immediate policy,
 * a published correction, ADR-050), so the row carries indicative points and
 * no grade; `pending` — handed in, results to come; `submitted` — handed in,
 * and the feedback policy will never publish anything; `missed` — nothing
 * handed in; `excused` — released, and the teacher excused the student
 * (#969): no points, no grade, in no mean. A `missed` row of a released
 * evaluation still carries its grade, the scale minimum (F-RES-02).
 */
export const GradeStatus = z.enum([
  "released",
  "withheld",
  "available",
  "pending",
  "submitted",
  "missed",
  "excused",
]);
export type GradeStatus = z.infer<typeof GradeStatus>;

/** One finished evaluation of the student's, on their Grades page. */
export const EvaluationGradeRow = z.object({
  kind: z.literal("evaluation"),
  evaluationId: z.uuid(),
  title: z.string(),
  mode: EvaluationMode,
  /** When it ended for the student: the hand-in, the close, or the evaluation's. */
  date: z.iso.datetime(),
  status: GradeStatus,
  /**
   * The attempt whose feedback page the row opens (the one that counts,
   * F-EVAL-15), only when that page has something to show; null otherwise.
   */
  feedbackAttemptId: z.uuid().nullable(),
  /**
   * Whether the evaluation counts toward the classroom's mean: its gradebook
   * column's flag, or the mode's default (an exam counts, an exercise does
   * not). The flag is visible before the mean is published too (ADR-074).
   * The page draws a row that does not count as practice, its grade
   * indicative (#803). Once the course
   * has components of the mean, a column in none does not count (ADR-131).
   */
  counts: z.boolean(),
  /** The name of the component of the mean it counts in (ADR-131); null when it does not count or the course has none. */
  component: z.string().nullable(),
  /** Relative column weight, only for counting rows once the classroom mean is published. */
  weight: GradebookWeight.optional(),
  /**
   * The points and the Swiss grade, ONLY once the results are released and
   * the feedback policy lets the student read them — never under `none`
   * (F-RES-04). On an `available` row, the points the feedback page shows
   * for the attempt that counts, indicative, `grade` null — no grade
   * before the release — and `pendingCount`, the questions still waiting
   * for a validated grading, as on that page. Null everywhere else.
   */
  score: z
    .object({
      points: z.number(),
      totalPoints: z.number(),
      grade: z.number().nullable(),
      /** The questions still pending on an `available` row; 0 on a released one. */
      pendingCount: z.number().int().nonnegative(),
    })
    .nullable(),
});
export type EvaluationGradeRow = z.infer<typeof EvaluationGradeRow>;

/**
 * One RELEASED project of the student's (F-PROJ-14, F-ORG-14; product owner,
 * 2026-10-01): no row before the release — a project's score is indicative
 * until then and lives on the project's own page (F-PROJ-15). `date` is the
 * release; `score` the release's snapshot of the final score (`totalPoints`
 * its maximum) and its grade by the project's scale. A released project the
 * teacher excused the student from is `excused`, with no score and counting
 * nowhere (#969; product owner, 2026-11-06). The row opens the project's page.
 * Never the score's source (teacher, review, frozen), the teacher's comment
 * nor the repository (N-SEC-20): those belong to the project's student view.
 */
const projectGradeFacts = { kind: z.literal("project"), projectId: z.uuid(), title: z.string(), date: z.iso.datetime() };
export const ProjectGradeRow = z.discriminatedUnion("status", [
  z.object({
    ...projectGradeFacts,
    status: z.literal("released"),
    /** Whether it counts toward the mean, and in which component, as an evaluation's row says (a project counts by default). */
    counts: z.boolean(),
    component: z.string().nullable(),
    weight: GradebookWeight.optional(),
    score: z.object({ points: z.number(), totalPoints: z.number(), grade: z.number() }),
  }),
  z.object({ ...projectGradeFacts, status: z.literal("excused"), counts: z.literal(false), component: z.null(), score: z.null() }),
]);
export type ProjectGradeRow = z.infer<typeof ProjectGradeRow>;

/** One row of the student's Grades page, whatever its kind. */
export const GradeRow = z.discriminatedUnion("kind", [EvaluationGradeRow, ProjectGradeRow]);
export type GradeRow = z.infer<typeof GradeRow>;

/** One classroom of the student's Grades page, archived ones included. */
export const GradeGroup = z.object({
  classroom: z.object({
    id: z.uuid(),
    name: z.string(),
    courseCode: z.string(),
    courseName: z.string(),
    period: z.string(),
    archived: z.boolean(),
  }),
  /** Newest first. */
  rows: z.array(GradeRow),
});
export type GradeGroup = z.infer<typeof GradeGroup>;

/**
 * `GET /student/results` — the student's finished work, by classroom, the
 * classroom of the newest row first (F-RES-04, F-ORG-14). No average (D06).
 */
export const StudentGrades = z.array(GradeGroup);
export type StudentGrades = z.infer<typeof StudentGrades>;
