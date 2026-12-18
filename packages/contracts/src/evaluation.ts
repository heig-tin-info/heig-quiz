/**
 * `evaluation` route schemas (PLAN-MVP §4.3 and §3.3).
 *
 * An evaluation is a classroom's quiz: an ordered list of items, each frozen
 * on one published question version (F-EVAL-03), plus the settings that
 * decide how it is taken. The operational transitions (start, pause, close,
 * extend) belong to the `live` module and live in `./live.ts`; this file owns
 * the authoring surface and the state column both modules share.
 */
import { z } from "zod";

import {
  AFTER_DUE_SETTINGS,
  CALCULATOR_MODES,
  CATEGORIZE_SCORE_POLICIES,
  CLOCK_MODES,
  CONDITION_KINDS,
  DEFAULT_CATEGORIZE_SCORE_POLICY,
  DEFAULT_MCQ_SCORE_POLICY,
  EVALUATION_CLOSERS,
  EVALUATION_MODES,
  EVALUATION_STATES,
  FEEDBACK_WHEN,
  INTRO_SCOPES,
  ITEM_COUNTINGS,
  isIpRange,
  LOBBIES,
  MAX_CONDITION_LENGTH,
  MAX_CONDITIONS,
  MCQ_SCORE_POLICIES,
  NAVIGATIONS,
  NOTEPAD_MODES,
  RETAKE_KEEPS,
  RETAKE_SCOPES,
  ROUNDINGS,
  TIMINGS,
  TRUSTED_CLIENTS,
} from "@quiz/domain";
import { contestationDaysOf, MAKEUP_SOURCE_STATES } from "@quiz/domain";

import { CourseRole } from "./common.js";
import { ContestationDays } from "./contestation.js";
import { ConceptRef } from "./concept.js";
import { EvaluationExports } from "./exports.js";
import { QuestionDifficulty } from "./pool.js";
import { ProvidedDocument, ProvidedDocumentIds } from "./library.js";

/** F-EVAL-01. `poll` is accepted by the column and refused by every route (decision D7). */
export const EvaluationMode = z.enum(EVALUATION_MODES);
export type EvaluationMode = z.infer<typeof EvaluationMode>;

/**
 * ADR-052, ADR-108: how an item counts. `normal`; `bonus`, out of the total,
 * floored at 0, still lifting the student; `neutralized`, out of the total
 * and out of every student's points. One stored state per item.
 */
export const ItemCounting = z.enum(ITEM_COUNTINGS);
export type ItemCounting = z.infer<typeof ItemCounting>;

/**
 * ADR-143: what an item's text applies to — its own item, or the following
 * questions too, up to the next text that does (a section).
 */
export const IntroScope = z.enum(INTRO_SCOPES);
export type IntroScope = z.infer<typeof IntroScope>;

/** What the builder offers (ADR-052 §2): `neutralized` is a grading-time act only (ADR-108). */
export const BuilderCounting = ItemCounting.exclude(["neutralized"]);
export type BuilderCounting = z.infer<typeof BuilderCounting>;

/**
 * `PUT /evaluations/:id/items/:itemId/counting` (ADR-108): the grading-time
 * act, allowed only once the item list is frozen; any of the three states.
 */
export const ItemCountingBody = z.object({ counting: ItemCounting });
export type ItemCountingBody = z.infer<typeof ItemCountingBody>;

/** The answer of the counting act: the item's counting now, and whether a released grade may have moved. */
export const ItemCountingResult = z.object({
  counting: ItemCounting,
  /** The evaluation was released: it is now "modified after publication" (F-GRADE-09). */
  modifiedAfterRelease: z.boolean(),
});
export type ItemCountingResult = z.infer<typeof ItemCountingResult>;

/** The named presets of settings at creation: a mode, `poll` aside. */
export const EvaluationPreset = EvaluationMode.exclude(["poll"]);
export type EvaluationPreset = z.infer<typeof EvaluationPreset>;

/**
 * The stored states (decision D6). `graded` is NOT one of them: it is
 * `closed` plus "no proposed grading left", and the UI shows it as a badge.
 */
export const EvaluationState = z.enum(EVALUATION_STATES);
export type EvaluationState = z.infer<typeof EvaluationState>;

/** Who ended a run (`evaluations.closed_by`): the ticker, or the teacher. */
export const EvaluationClosedBy = z.enum(EVALUATION_CLOSERS);
export type EvaluationClosedBy = z.infer<typeof EvaluationClosedBy>;

/** F-EVAL-07. `milestones` locks everything up to a passed milestone item. */
export const Navigation = z.enum(NAVIGATIONS);
export type Navigation = z.infer<typeof Navigation>;

/** F-EVAL-06. */
const LobbyMode = z.enum(LOBBIES);
type LobbyMode = z.infer<typeof LobbyMode>;

/**
 * F-EVAL-04. `manual`: the teacher closes, or the ticker at `closesAt` when
 * one is set, the optional safety deadline (ADR-086 §2). `duration` with a
 * `closesAt`: each student's minutes are cut at the window's end (§3). The
 * screen asks "who drives the clock?" and derives this with `lobby`
 * (`clockChoiceOf`, `@quiz/domain`).
 */
export const Timing = z.enum(TIMINGS);
export type Timing = z.infer<typeof Timing>;

/**
 * Who drives the clock (ADR-086), read back from `timing` and `lobby` by
 * `clockChoiceOf` and never stored: what a list needs to tell a Scheduled
 * draft that was never scheduled (#857) without the whole settings.
 */
export const ClockMode = z.enum(CLOCK_MODES);
export type ClockMode = z.infer<typeof ClockMode>;

/**
 * How a multiple-answer MCQ is scored (docs/04 §4.4). The five formulas live
 * in `@quiz/domain/mcqScore`, whose `MCQ_SCORE_POLICIES` is the list.
 *
 * It appears at two levels of a three-level hierarchy:
 *   1. the teacher's preference (`Me.mcqPolicy`), which seeds
 *   2. the evaluation's own setting (`Evaluation.mcqPolicy`), which
 *   3. a question configured `inherit` defers to.
 * A question that names a policy overrides both, and a `single` question is
 * always all or nothing.
 */
export const McqPolicy = z.enum(MCQ_SCORE_POLICIES);
export type McqPolicy = z.infer<typeof McqPolicy>;

/** What an evaluation gets when its creator expressed no preference. */
export const DEFAULT_MCQ_POLICY = DEFAULT_MCQ_SCORE_POLICY;

/**
 * How a `categorize` question is scored (docs/04 §4.13, ADR-036). The two
 * formulas live in `@quiz/domain/categorizeScore`, whose
 * `CATEGORIZE_SCORE_POLICIES` is the list.
 *
 * It is a setting of the evaluation (`settings.categorizePolicy`), which a
 * question configured `inherit` defers to; there is no per-teacher
 * preference.
 */
export const CategorizePolicy = z.enum(CATEGORIZE_SCORE_POLICIES);
export type CategorizePolicy = z.infer<typeof CategorizePolicy>;

/** The categorize policy of an evaluation's settings (ADR-036); absent is `DEFAULT_CATEGORIZE_SCORE_POLICY` of `@quiz/domain`. */
export const categorizePolicyOf = (settings: {
  categorizePolicy?: CategorizePolicy | undefined;
}): CategorizePolicy => settings.categorizePolicy ?? DEFAULT_CATEGORIZE_SCORE_POLICY;

/** F-EVAL-15: which attempt is a student's result when an exercise allows several. */
export const RetakeKeep = z.enum(RETAKE_KEEPS);
export type RetakeKeep = z.infer<typeof RetakeKeep>;

/** ADR-091: a retake asks every question, or only the questions to review. */
export const RetakeScope = z.enum(RETAKE_SCOPES);
export type RetakeScope = z.infer<typeof RetakeScope>;

/**
 * F-EVAL-15 (ADR-025, #92): several attempts on an `exercise`. Refused on an
 * exam by the server. `maxAttempts` counts every attempt, the first one
 * included; `null` is unlimited. Structural, like the rest of the settings:
 * frozen once an attempt exists and while the evaluation runs, save that a
 * running exercise's rule may still widen (ADR-025 §2, amended 2026-11-27).
 */
export const RetakeSettings = z.object({
  enabled: z.boolean().default(false),
  keep: RetakeKeep.default("best"),
  maxAttempts: z.number().int().min(2).max(100).nullable().default(null),
  /**
   * ADR-091: what a retake asks again. Absent on every rule stored before
   * it, and absent is `all`: read it through `retakeScopeOf`. `to_review`
   * needs `free` navigation (`422 retake_scope_navigation`).
   */
  scope: RetakeScope.optional(),
});
export type RetakeSettings = z.infer<typeof RetakeSettings>;

/** The negative-marking switch of an evaluation's settings (ADR-026); absent is off. */
export const negativeMarkingOf = (settings: { negativeMarking?: boolean | undefined }): boolean =>
  settings.negativeMarking === true;

/** The Safe Exam Browser switch of an evaluation's settings (ADR-027); absent is off. */
export const safeExamBrowserOf = (settings: { safeExamBrowser?: boolean | undefined }): boolean =>
  settings.safeExamBrowser === true;

/**
 * A confined client an exam may require (ADR-051 §2), on the wire. The list
 * is `@quiz/domain`'s `TRUSTED_CLIENTS`, re-exported here; `trustedClientsOf`
 * computes an evaluation's.
 */
export const TrustedClient = z.enum(TRUSTED_CLIENTS);
export type TrustedClient = z.infer<typeof TrustedClient>;
export { TRUSTED_CLIENTS };

/**
 * The calculator an evaluation provides on the student's screen (ADR-069).
 * The list is `@quiz/domain`'s `CALCULATOR_MODES`; `calculatorOn` computes an
 * evaluation's, a poll's being `none`.
 */
export const CalculatorMode = z.enum(CALCULATOR_MODES);
export type CalculatorMode = z.infer<typeof CalculatorMode>;

/**
 * The notepad an evaluation provides on the student's screen (ADR-090). The
 * list is `@quiz/domain`'s `NOTEPAD_MODES`; `notepadOn` computes an
 * evaluation's, a poll's being `none`.
 */
export const NotepadMode = z.enum(NOTEPAD_MODES);
export type NotepadMode = z.infer<typeof NotepadMode>;

/** What a condition says about the thing it names (ADR-079): `@quiz/domain`'s `CONDITION_KINDS`. */
export const ConditionKind = z.enum(CONDITION_KINDS);
export type ConditionKind = z.infer<typeof ConditionKind>;

/**
 * One condition the teacher announces (ADR-079, F-EVAL-33): a SNAPSHOT of
 * plain text, never translated, never rendered as markdown or HTML.
 * `catalogId` names the entry of the course's catalog it was copied from
 * (`course_conditions`, ADR-079 §5); the text stays the snapshot whatever the catalog
 * does after. Staff only: the student views carry the kind and the text.
 */
export const EvaluationCondition = z.object({
  kind: ConditionKind,
  text: z.string().trim().min(1).max(MAX_CONDITION_LENGTH),
  catalogId: z.uuid().optional(),
});
export type EvaluationCondition = z.infer<typeof EvaluationCondition>;

/** At most {@link MAX_CONDITIONS} conditions, in the teacher's order. */
export const EvaluationConditionList = z.array(EvaluationCondition).max(MAX_CONDITIONS);

/** The announced conditions of an evaluation's settings (ADR-079); absent is none. */
export const conditionsOf = (settings: {
  conditions?: EvaluationCondition[] | undefined;
}): EvaluationCondition[] => settings.conditions ?? [];

/** The kiosk-station switch of an evaluation's settings (ADR-051); absent is off. */
export const kioskOf = (settings: { kiosk?: boolean | undefined }): boolean => settings.kiosk === true;

/** A stored evaluation without the field: one attempt, as before #92. */
const defaultRetakes = (): RetakeSettings => ({
  enabled: false,
  keep: "best",
  maxAttempts: null,
});

/** The retake rule of an evaluation's settings; absent is {@link defaultRetakes}. */
export const retakesOf = (settings: { retakes?: RetakeSettings | undefined }): RetakeSettings =>
  settings.retakes ?? defaultRetakes();

export const EvaluationSettings = z.object({
  navigation: Navigation.default("free"),
  lobby: LobbyMode.default("manual"),
  /** F-EVAL-09: question order, derived from the attempt seed (decision D19). */
  shuffleItems: z.boolean().default(false),
  /** Choice order, for the types that declare themselves shuffleable. */
  shuffleChoices: z.boolean().default(true),
  timing: Timing.default("duration"),
  /**
   * F-EVAL-13, ADR-088: the integrity journal (`INTEGRITY_EVENT_KINDS`
   * of `live.ts`) is kept, never blocking. A creation sets
   * it by mode (`logVisibilityDefault`, `@quiz/domain`); this default only
   * fills a stored row that predates the field.
   */
  logVisibility: z.boolean().default(true),
  requireFullscreen: z.boolean().default(false),
  /**
   * F-EVAL-15. Absent on every evaluation that never set it, and absent
   * means one attempt: read it through {@link retakesOf}, never raw.
   */
  retakes: RetakeSettings.optional(),
  /**
   * ADR-026 (#130): every choice question of the evaluation — `mcq` and
   * `categorize` (ADR-036) — is scored with negative marking: a wrong answer
   * costs points, no answer costs nothing, and the total is floored at 0.
   * Refused on a `poll`. Absent means off: read it through
   * {@link negativeMarkingOf}, never raw.
   */
  negativeMarking: z.boolean().optional(),
  /**
   * ADR-036: what a `categorize` question configured `inherit` is scored
   * with. Absent means `per_item`: read it through
   * {@link categorizePolicyOf}, never raw. Kept in the JSON column rather than
   * beside `mcqPolicy`, so it needed no migration.
   */
  categorizePolicy: CategorizePolicy.optional(),
  /**
   * ADR-027 (#139): the evaluation is sat in Safe Exam Browser only. A
   * student launches it from the portal with a one-time `.seb` file; a
   * portal session cannot sit it. Absent means off: read it through
   * {@link safeExamBrowserOf}, never raw. Whether it is IN FORCE is
   * `trustedClientsOf` (`@quiz/domain`), with {@link EvaluationSettings.kiosk}.
   */
  safeExamBrowser: z.boolean().optional(),
  /**
   * ADR-051 §2: the evaluation may be sat on one of the school's attested
   * kiosk stations, paired from the student's phone. With
   * {@link EvaluationSettings.safeExamBrowser} it forms the exam's trusted
   * clients (`trustedClientsOf`, `@quiz/domain`): either or both. An exam's
   * switch, inert on any other mode. Absent means off: read it through
   * {@link kioskOf}, never raw.
   */
  kiosk: z.boolean().optional(),
  /**
   * ADR-069: the calculator the student's screen provides — none, standard
   * or scientific. It provides one; it forbids none other, which only a
   * trusted client can. Refused on a poll. Absent means `none`: read it
   * through `calculatorOn` (`@quiz/domain`), never raw.
   */
  calculator: CalculatorMode.optional(),
  /**
   * ADR-090: the notepad the student's screen provides — none, provided, or
   * provided with copy and paste blocked inside it. Kept on the student's
   * device only, never sent. Refused on a poll. Absent means `none`: read it
   * through `notepadOn` (`@quiz/domain`), never raw.
   */
  notepad: NotepadMode.optional(),
  /**
   * ADR-079 (F-EVAL-33): the conditions the teacher announces — allowed,
   * forbidden, provided, or plain information — in their order. Refused on a
   * poll, and frozen with the rest of the settings (`configLock`). Absent
   * means none: read it through {@link conditionsOf}, never raw. The lines
   * the platform adds are derived (`imposedConditions`, `@quiz/domain`),
   * never stored.
   */
  conditions: EvaluationConditionList.optional(),
  /**
   * ADR-041 §2 (#317): the questions of this evaluation become drill cards —
   * at the release of an exam, at the hand-in of an exercise — when its
   * classroom has the drill on. Absent means the mode's default, ON for an
   * exercise and OFF for an exam, never on a poll: read it through
   * `drillAllowedOn` (`@quiz/domain`), never raw — `Evaluation.allowDrill`
   * carries the effective value. Unlike the rest of the settings it is NOT in
   * {@link EvaluationSettingsPatch}: its one writer is `PUT
   * /evaluations/:id/drill`, editable until the release.
   */
  allowDrill: z.boolean().optional(),
  /**
   * ADR-122 (#985): whether an exercise takes PRACTICE attempts once it is
   * over — `open` or `hidden`. Absent means the default, open (ADR-124: every
   * exercise shows its key at the hand-in); on an exam (ADR-142, #1037),
   * once released, absent means hidden, and `open` holds only while the
   * stored feedback policy shows the key at the release; read it through `afterDueOpen`
   * (`@quiz/domain`), never raw — `Evaluation.afterDueOpen` carries the
   * effective value. Like `allowDrill` it is NOT in
   * {@link EvaluationSettingsPatch}: a visibility switch, not a frozen exam
   * setting, its one writer is `PUT /evaluations/:id/after-due`, editable
   * at any time, after the close included.
   */
  afterDue: z.enum(AFTER_DUE_SETTINGS).optional(),
  /**
   * Only on a `poll` evaluation (`./poll.ts`); absent everywhere else. Whether
   * the poll is anonymous is NOT stored here: it is the absence of a
   * classroom (`PollAudience`, ADR-014 addendum 2026-09-27). A row written
   * before that carries an `anonymous` key, which parsing drops.
   */
  poll: z
    .object({
      revealed: z.boolean().default(false),
      votes: z.boolean().default(false),
      /** ADR-071: absent means the audience's default, read through `pollSettingsOf`. */
      moderation: z.boolean().optional(),
      /** ADR-072: a model judges a brainstorm's ideas. Absent means off. */
      ai: z.boolean().optional(),
    })
    .optional(),
});
export type EvaluationSettings = z.infer<typeof EvaluationSettings>;

/** The settings of a freshly created evaluation, all defaults applied. */
export const defaultSettings = (): EvaluationSettings => EvaluationSettings.parse({});

/** How a grade is rounded to the tenth (`roundToTenth` of `@quiz/domain`), every scale alike. */
export const Rounding = z.enum(ROUNDINGS);
export type Rounding = z.infer<typeof Rounding>;

/**
 * F-EVAL-10: grade = 1 + 5 × points / total, capped at 6, rounded to the
 * tenth. Linear only: the `threshold` kind is gone (ADR-052), and the bonus
 * items (`ItemRow.counting`) are how points past the total are given. The
 * object keeps its `kind` so the jsonb column keeps its shape.
 */
export const GradingScale = z.object({
  kind: z.literal("linear"),
  rounding: Rounding.default("nearest"),
});
export type GradingScale = z.infer<typeof GradingScale>;

export const defaultGradingScale = (): GradingScale =>
  GradingScale.parse({ kind: "linear", rounding: "nearest" });

/**
 * F-EVAL-11. `immediate` is refused for `exam`. Stored on an exercise and
 * accepted there, but never read on a student's behalf: an exercise always
 * shows its whole correction at the hand-in (`effectiveFeedbackPolicy` of
 * `@quiz/domain`, ADR-124).
 */
export const FeedbackPolicy = z.object({
  when: z.enum(FEEDBACK_WHEN).default("on_release"),
  /** The student's own answer. */
  showAnswer: z.boolean().default(true),
  /** The solution. */
  showKey: z.boolean().default(false),
  showExplanation: z.boolean().default(false),
  /** docs/06 Q8: the names of the hidden test cases of a `code` question. */
  showHiddenCaseNames: z.boolean().default(true),
  showTeacherComment: z.boolean().default(true),
  /**
   * ADR-139: how many days after the release a student may contest the
   * grading of a question of this EXAM, 0 for none. The release that opens
   * the window stores its closing instant (`contestationClosesAt`), so a
   * change after it moves nothing; never read on an exercise nor a poll,
   * nor under `when: none`. Copied with the policy. Absent means seven
   * days: read it through {@link contestationDaysOf}, never raw.
   */
  contestationDays: ContestationDays.optional(),
});
export type FeedbackPolicy = z.infer<typeof FeedbackPolicy>;

/** The contestation window of a feedback policy, in days (ADR-139): `@quiz/domain`'s rule, re-exported. */
export { contestationDaysOf };

export const defaultFeedbackPolicy = (): FeedbackPolicy => FeedbackPolicy.parse({});

// --- Entities -------------------------------------------------------------

export const Evaluation = z.object({
  id: z.uuid(),
  classroomId: z.uuid(),
  title: z.string(),
  mode: EvaluationMode,
  state: EvaluationState,
  settings: EvaluationSettings,
  /** ADR-041 §2: the effective "Allow drill" (`settings.allowDrill` or the mode's default). */
  allowDrill: z.boolean(),
  /** ADR-122, ADR-142: whether the exercise or the exam takes practice attempts once over (`afterDueOpen`), always false on a poll. */
  afterDueOpen: z.boolean(),
  gradingScale: GradingScale,
  feedbackPolicy: FeedbackPolicy,
  /** Seeded at creation from the creator's preference; an `inherit` question takes it. */
  mcqPolicy: McqPolicy,
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  durationS: z.number().int().nullable(),
  /**
   * The session code of a POLL (ADR-014), null for an exam or an exercise:
   * those have no access code since ADR-053 (the database refuses one).
   */
  accessCode: z.string().nullable(),
  ipAllowlist: z.array(z.string()),
  startedAt: z.iso.datetime().nullable(),
  pausedAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  releasedAt: z.iso.datetime().nullable(),
  modifiedAfterRelease: z.boolean(),
  /**
   * ADR-139: the stored closing instant of the contestation window, set by
   * the release that opened one and moved only by the owner's two acts;
   * null while none was ever set. An unrelease leaves it: the configuration
   * locks the days once it is set.
   */
  contestationClosesAt: z.iso.datetime().nullable(),
  /**
   * When the correction of this exercise was published while it ran
   * (ADR-050, `POST /evaluations/:id/publish-correction`); null otherwise.
   */
  correctionPublishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  /**
   * The template revision this evaluation's questions were last copied at
   * (ADR-031) — null for an evaluation not made from a template; it stays,
   * as a record, when the template is deleted. A teacher's shape: no student
   * view carries it.
   */
  originRevision: z.number().int().nullable(),
  /**
   * ADR-152: sat by a closed list of the classroom's roster lines (a
   * make-up), not by the whole classroom; the list is the detail's
   * `audience`. A teacher's shape, like everything here.
   */
  partialAudience: z.boolean(),
  /** ADR-152 §4: the exam this one is a make-up of, while it exists; null otherwise. */
  makeupOf: z.uuid().nullable(),
});
export type Evaluation = z.infer<typeof Evaluation>;

/** The largest audience a request may name: a classroom's roster, generously (ADR-152). */
export const AUDIENCE_MAX = 1000;

/**
 * ADR-152: the roster lines an evaluation's partial audience names, in a
 * request — an empty list is the whole classroom. Every id is a non-staff
 * line of the evaluation's classroom (`422 audience_unknown` otherwise); a
 * non-empty list on anything but an exam is `422 audience_exam_only`.
 */
export const AudienceIds = z.array(z.uuid()).max(AUDIENCE_MAX);
export type AudienceIds = z.infer<typeof AudienceIds>;

/**
 * The CURRENT revision of an evaluation's template, when it still has one
 * in its own course (ADR-031, F-EVAL-26); null otherwise. With the origin
 * revision, it says whether the template moved since (`templateBehind`).
 */
const TemplateRevision = z.number().int().nullable();

export const EvaluationSummary = z.object({
  id: z.uuid(),
  classroomId: z.uuid(),
  title: z.string(),
  mode: EvaluationMode,
  state: EvaluationState,
  itemCount: z.number().int(),
  totalPoints: z.number(),
  attemptCount: z.number().int(),
  /**
   * The distinct people who took it: students and poll guests, never a staff
   * seat's rehearsal (ADR-018) — the list's Participants. `attemptCount`
   * counts the staff too, for what their attempts lock (F-EVAL-26).
   */
  participantCount: z.number().int(),
  /**
   * The course role deleting the evaluation needs (`evaluationDeletionRole`,
   * ADR-068 §3 amended 2026-10-10): `owner` once a student attempt, a release
   * or a published correction exists. The screens offer Delete only to a
   * reader whose role allows it; the server decides again when it deletes.
   */
  deletionRole: CourseRole,
  /**
   * An exam or an exercise a student has started, or released
   * (`evaluationHoldsStudentWork`, ADR-141): no role deletes it, and the
   * screens offer Delete greyed out with the reason. A poll: always false.
   */
  holdsStudentWork: z.boolean(),
  /** Who drives its clock (`clockChoiceOf`): a Scheduled draft is still not scheduled (#857). */
  clock: ClockMode,
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  /** When it first ran: an evaluation opened by hand has no `opensAt`, only this. */
  startedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  /** As {@link Evaluation}: the template revision the questions came from. */
  originRevision: z.number().int().nullable(),
  templateRevision: TemplateRevision,
  /** ADR-152: how many students a partial audience holds, staff seats never counted; null for the whole classroom. */
  audienceCount: z.number().int().nullable(),
});
export type EvaluationSummary = z.infer<typeof EvaluationSummary>;

/**
 * One row of the item table. `versionNumber` is the FROZEN version; when
 * `latestVersionNumber` is greater, the item is "stale" and the teacher is
 * offered the one-click update (F-EVAL-03).
 */
export const ItemRow = z.object({
  id: z.uuid(),
  position: z.number().int(),
  points: z.number(),
  milestone: z.boolean(),
  /**
   * ADR-052, ADR-108: a bonus item's points are left out of the evaluation's
   * total, so they can only lift a student; its score is floored at 0. A
   * neutralized item is out of the total and out of every student's points.
   */
  counting: ItemCounting,
  /** ADR-084: the text shown to the student before this item; null for none. */
  intro: z.string().nullable(),
  /** ADR-143: `following` when that text opens a section; `item` without a text. */
  introScope: IntroScope,
  questionId: z.uuid(),
  questionVersionId: z.uuid(),
  type: z.string(),
  internalName: z.string(),
  versionNumber: z.number().int(),
  latestVersionNumber: z.number().int().nullable(),
  deprecated: z.boolean(),
  /** The question's difficulty, 1 to 5 — the question's, not the version's. */
  difficulty: QuestionDifficulty,
});
export type ItemRow = z.infer<typeof ItemRow>;

/**
 * What the teacher reading this page is, seen from the evaluation: the seat
 * they hold in its classroom and the test attempt they took with it.
 *
 * It is what "View as student" needs before it can do anything (ADR-018): no
 * seat means offering to take one, a staff seat means the walk is one click
 * away, and an attempt already submitted means the only way back into the
 * flow is to reset it.
 */
export const EvaluationSelf = z.object({
  /** A CLAIMED seat in the classroom, of any kind. */
  seat: z.boolean(),
  /** That seat is a staff one — the teacher joined their own classroom. */
  staffSeat: z.boolean(),
  /** Their own attempt on this evaluation, when they have taken it. */
  attemptId: z.uuid().nullable(),
});
export type EvaluationSelf = z.infer<typeof EvaluationSelf>;

/**
 * The concepts of each item's question, by question id, labelled in the
 * reader's language: a column of the item list beside the difficulty.
 */
export const ItemConcepts = z.record(z.string(), z.array(ConceptRef));
export type ItemConcepts = z.infer<typeof ItemConcepts>;

export const EvaluationDetail = z.object({
  evaluation: Evaluation,
  items: z.array(ItemRow),
  concepts: ItemConcepts,
  totalPoints: z.number(),
  /** Item ids whose frozen version is not the latest published one. */
  staleItems: z.array(z.uuid()),
  attemptCount: z.number().int(),
  /** As {@link EvaluationSummary}. */
  deletionRole: CourseRole,
  /** As {@link EvaluationSummary}. */
  holdsStudentWork: z.boolean(),
  /** False once an attempt exists: the structure is frozen (F-EVAL-03). */
  editable: z.boolean(),
  /**
   * What the live controls added to the closing, in seconds (an extension
   * to all, a pause): `closes_at` minus this is the ANNOUNCED window, the
   * base of an accommodation in `deadline` timing (D8, #253). Staff only —
   * the timing step's "What students get" reads it (ADR-086, amendment
   * 2026-12-12); a date written from the configuration resets it to 0.
   */
  closesAtShiftS: z.number().int().nonnegative(),
  /** The reader's own seat and test attempt (ADR-018). */
  self: EvaluationSelf,
  /**
   * The questions of the items the reader may open in the question editor
   * (issue #127): those whose pool they hold at least `contributor` in. A
   * colleague on the course's staff always PREVIEWS every item; editing is
   * the pool's decision, and a question left out here offers no Edit.
   */
  editableQuestionIds: z.array(z.uuid()),
  /**
   * Who is about to take it, for the launch step's checklist (#152); `null`
   * for an anonymous poll, which has no classroom. `enrolled` is the lobby
   * ring's denominator (`enrolledCount`), so both screens say the same number;
   * `unlinked` and `conflicts` count the class seats (never staff) still
   * without an account, and flagged by the roster import.
   */
  roster: z
    .object({
      enrolled: z.number().int(),
      unlinked: z.number().int(),
      conflicts: z.number().int(),
    })
    .nullable(),
  /** The template's current revision, for the launch checklist's pull (F-EVAL-26). */
  templateRevision: TemplateRevision,
  /**
   * The evaluation's course: what the screens read the reader's role from,
   * in the course list (`CourseSummary.myRole`, ADR-068) — a classroom's
   * course cannot be found there once the classroom is archived.
   */
  courseId: z.uuid(),
  /** What the export sheet offers (ADR-121 step 3, ADR-125 §5): each document, or why it is refused. */
  exports: EvaluationExports,
  /** The course documents it provides, in their order (ADR-144 §7). */
  documents: z.array(ProvidedDocument),
  /**
   * ADR-152: the roster lines of its partial audience (enrollment ids, staff
   * seats never listed — they are always in); null when the whole classroom
   * sits it. Empty when every line of it has left the roster.
   */
  audience: z.array(z.uuid()).nullable(),
  /**
   * ADR-152 §4: its make-ups that share at least one question with it and
   * are not over yet. Releasing this exam with its key, or opening its blank
   * practice (ADR-142), would show those questions to students who may
   * still sit them: the screens warn, nothing refuses.
   */
  openMakeups: z.array(z.object({ id: z.uuid(), title: z.string(), state: EvaluationState })),
});
export type EvaluationDetail = z.infer<typeof EvaluationDetail>;

// --- Requests -------------------------------------------------------------

export const EvaluationCreate = z.object({
  title: z.string().trim().min(1).max(200),
  mode: EvaluationMode.default("exam"),
  /** Named preset of settings; `exam` and `exercise` for now. */
  preset: EvaluationPreset.optional(),
  /** ADR-041 §2: the teacher's choice at creation; absent is the mode's default. */
  allowDrill: z.boolean().optional(),
  /** ADR-152: its partial audience; absent or empty, the whole classroom. */
  audience: AudienceIds.optional(),
});
export type EvaluationCreate = z.infer<typeof EvaluationCreate>;

/*
 * The two PARTIAL bodies of a patch, spelled out field by field and WITHOUT
 * a single `.default()`. `EvaluationSettings.partial()` is not one: under
 * zod 4 a field that is optional AND defaulted still receives its default
 * when absent, so `{ shuffleItems: true }` parsed into the whole settings
 * object with every other field at its default — and the service's merge
 * then wrote `timing: "duration"` and `lobby: "manual"` over what the
 * teacher had chosen (#71). A patch carries what the caller sent, nothing
 * else; the defaults belong to creation only.
 */

/** `PATCH` of the settings: only the fields sent, merged over the stored ones. */
export const EvaluationSettingsPatch = z.object({
  navigation: Navigation.optional(),
  lobby: LobbyMode.optional(),
  shuffleItems: z.boolean().optional(),
  shuffleChoices: z.boolean().optional(),
  timing: Timing.optional(),
  logVisibility: z.boolean().optional(),
  requireFullscreen: z.boolean().optional(),
  /** Replaced whole: the three fields of the retake rule travel together. */
  retakes: RetakeSettings.optional(),
  negativeMarking: z.boolean().optional(),
  categorizePolicy: CategorizePolicy.optional(),
  safeExamBrowser: z.boolean().optional(),
  kiosk: z.boolean().optional(),
  calculator: CalculatorMode.optional(),
  notepad: NotepadMode.optional(),
  /** Replaced whole, like `retakes`: the list travels in its order. */
  conditions: EvaluationConditionList.optional(),
  poll: EvaluationSettings.shape.poll,
});
export type EvaluationSettingsPatch = z.infer<typeof EvaluationSettingsPatch>;

/** `PATCH` of the feedback policy: only the fields sent. */
const FeedbackPolicyPatch = z.object({
  when: FeedbackPolicy.shape.when.unwrap().optional(),
  showAnswer: z.boolean().optional(),
  showKey: z.boolean().optional(),
  showExplanation: z.boolean().optional(),
  showHiddenCaseNames: z.boolean().optional(),
  showTeacherComment: z.boolean().optional(),
  contestationDays: FeedbackPolicy.shape.contestationDays,
});
type FeedbackPolicyPatch = z.infer<typeof FeedbackPolicyPatch>;

// A field added to the full body and forgotten here would be silently
// stripped from every patch: the two key sets must stay equal, both ways —
// save `allowDrill` and `afterDue`, which have a writer of their own
// (ADR-041 §10, item 3; ADR-122 §1).
type SameKeys<A, B> = [keyof A] extends [keyof B] ? ([keyof B] extends [keyof A] ? true : false) : false;
const _settingsPatchKeys: SameKeys<
  Omit<EvaluationSettings, "allowDrill" | "afterDue">,
  Required<EvaluationSettingsPatch>
> = true;
const _feedbackPatchKeys: SameKeys<FeedbackPolicy, Required<FeedbackPolicyPatch>> = true;
void [_settingsPatchKeys, _feedbackPatchKeys];

/**
 * `PUT /evaluations/:id/after-due` (ADR-122, ADR-142): the teacher's switch,
 * on an exercise or an exam — `409 after_due_locked` on a poll. Opening an
 * exam's practice is refused `422 practice_key_hidden` unless its stored
 * feedback policy shows the key at the release
 * (`afterDueRefusal`, `@quiz/domain`).
 */
export const EvaluationAfterDueBody = z.object({ afterDue: z.enum(AFTER_DUE_SETTINGS) });
export type EvaluationAfterDueBody = z.infer<typeof EvaluationAfterDueBody>;

/**
 * The longest time limit per student, in minutes: 8 hours (product owner,
 * 2026-10-09). The patch refuses more, and the timing step caps its field
 * at it.
 */
export const EVALUATION_DURATION_MAX_MINUTES = 480;

/**
 * The fields of an evaluation patch, before the "something to update" rule:
 * the one list {@link EvaluationPatch} and {@link TemplatePatch} are cut from.
 */
const EvaluationPatchFields = z.object({
  // No `accessCode` since ADR-053: an exam or an exercise has none. The
  // object is not strict, so a stale client that still sends one has it
  // stripped (a patch with nothing else is the usual "Nothing to update").
  title: z.string().trim().min(1).max(200).optional(),
  /**
   * ADR-092: the mode, editable while the evaluation is a draft or scheduled
   * with no attempt (`409 mode_frozen` otherwise). `poll` is never a target.
   */
  mode: EvaluationMode.exclude(["poll"]).optional(),
  settings: EvaluationSettingsPatch.optional(),
  gradingScale: GradingScale.optional(),
  feedbackPolicy: FeedbackPolicyPatch.optional(),
  mcqPolicy: McqPolicy.optional(),
  opensAt: z.iso.datetime().nullable().optional(),
  closesAt: z.iso.datetime().nullable().optional(),
  durationS: z.number().int().min(30).max(EVALUATION_DURATION_MAX_MINUTES * 60).nullable().optional(),
  /**
   * F-EVAL-12: IP addresses and CIDR ranges (`192.168.1.0/24`,
   * `2001:db8::/32`), matched on their bits by `ipAllowed` of
   * `@quiz/domain`. A text prefix (`10.20.`) is refused (audit L10).
   */
  ipAllowlist: z
    .array(z.string().trim().max(64).refine(isIpRange, { message: "an IP address or a CIDR range" }))
    .max(32)
    .optional(),
  /**
   * ADR-144 §7: the course's documents it provides, in their order, replaced
   * whole. A document of another course is `422 document_unknown`; a poll is
   * refused `422 documents_not_allowed` (an empty list passes). Frozen with
   * the configuration (`configLock`).
   */
  documents: ProvidedDocumentIds.optional(),
  /**
   * ADR-152 §6: the partial audience, replaced whole; an empty list is the
   * whole classroom. Free in draft and scheduled; from the lobby to the
   * close it may only grow (`409 audience_narrowed`); frozen once the
   * evaluation is over (`409 audience_frozen`). Sending the audience it
   * already has is no change.
   */
  audience: AudienceIds.optional(),
});

const somethingToUpdate = (b: object) => Object.keys(b).length > 0;

export const EvaluationPatch = EvaluationPatchFields.refine(somethingToUpdate, {
  message: "Nothing to update",
});
export type EvaluationPatch = z.infer<typeof EvaluationPatch>;

/** A deletion names the evaluation it removes, exactly like a classroom's. */
export const EvaluationDelete = z.object({ confirmTitle: z.string() });
export type EvaluationDelete = z.infer<typeof EvaluationDelete>;

export const ItemsAdd = z.object({ questionIds: z.array(z.uuid()).min(1).max(200) });
export type ItemsAdd = z.infer<typeof ItemsAdd>;

/** ADR-084: the longest intro an item may carry, in characters. */
export const ITEM_INTRO_MAX = 10_000;

export const ItemPatch = z
  .object({
    points: z.number().min(0).max(1000).optional(),
    milestone: z.boolean().optional(),
    /** ADR-052: normal or bonus only; locked with the points (`assertItemListEditable`). */
    counting: BuilderCounting.optional(),
    /**
     * ADR-084: the passage before the item, markdown; `null` or a blank
     * text removes it. Locked with the points.
     */
    intro: z
      .string()
      .max(ITEM_INTRO_MAX)
      .nullable()
      .transform((v) => (v === null || v.trim() === "" ? null : v))
      .optional(),
    /**
     * ADR-143: `following` makes the text open a section, `item` keeps it
     * before its own item. Refused on an item left without a text
     * (`422 intro_scope_without_text`); removing the text resets it to `item`.
     */
    introScope: IntroScope.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });
export type ItemPatch = z.infer<typeof ItemPatch>;

export const ItemsOrder = z.object({ itemIds: z.array(z.uuid()).min(1).max(200) });
export type ItemsOrder = z.infer<typeof ItemsOrder>;

/** Omitting `itemIds` updates every stale item at once. */
export const UpdateVersions = z.object({ itemIds: z.array(z.uuid()).max(200).optional() });
export type UpdateVersions = z.infer<typeof UpdateVersions>;

/**
 * A duplicate (F-EVAL-18): into the same classroom it keeps a partial
 * audience and its make-up link (ADR-152); into another classroom it drops
 * both, like the IP list.
 */
export const EvaluationDuplicate = z.object({
  classroomId: z.uuid().optional(),
  title: z.string().trim().min(1).max(200),
});
export type EvaluationDuplicate = z.infer<typeof EvaluationDuplicate>;

// --- Make-ups (ADR-152) ----------------------------------------------------

/**
 * `POST /evaluations/:id/makeup`: "Organise a make-up" of an exam — a
 * duplicate in the SAME classroom, its items and its gradebook column's
 * settings carried (weight, counted, component; ADR-131 §13), sat by the
 * roster lines named here, linked to its source. Nothing is ever written
 * back to the source. `422 audience_exam_only` for a source that is not an
 * exam; `422 audience_unknown` for a line not of the classroom's students.
 * Answers the new evaluation, `201`.
 */
export const EvaluationMakeup = z.object({
  title: z.string().trim().min(1).max(200),
  audience: AudienceIds.min(1),
});
export type EvaluationMakeup = z.infer<typeof EvaluationMakeup>;

/** A candidate's state on the source exam (`makeupCandidate`, `@quiz/domain`). */
export const MakeupSourceState = z.enum(MAKEUP_SOURCE_STATES);
export type MakeupSourceState = z.infer<typeof MakeupSourceState>;

/**
 * One student line the make-up dialog offers: every non-staff roster line
 * of the source's classroom that did not hand the source in (a paper copy
 * counts as handed in), and every excused one, with its `state` on the
 * source. What the dialog ticks by default and what it warns on are the
 * domain's rules of that state (`makeupPreselected`, `makeupStateWarns`).
 * `claimed`: the line has an account yet; an unclaimed line may be ticked,
 * and reaches the make-up once claimed.
 */
export const MakeupCandidate = z.object({
  enrollmentId: z.uuid(),
  nom: z.string(),
  prenom: z.string(),
  email: z.string(),
  claimed: z.boolean(),
  state: MakeupSourceState,
});
export type MakeupCandidate = z.infer<typeof MakeupCandidate>;

/** `GET /evaluations/:id/makeup/candidates`: the dialog's list, by last then first name. */
export const MakeupCandidates = z.object({
  candidates: z.array(MakeupCandidate),
});
export type MakeupCandidates = z.infer<typeof MakeupCandidates>;

// --- Templates (ADR-031) --------------------------------------------------

/**
 * An evaluation TEMPLATE of a course: kept at the course level, never run.
 * Its own shape, so `Evaluation.classroomId` stays non-null. It has no
 * dates, no access code and no IP list — the database refuses them — and is
 * never a poll.
 */
export const EvaluationTemplate = z.object({
  id: z.uuid(),
  courseId: z.uuid(),
  title: z.string(),
  mode: EvaluationMode.exclude(["poll"]),
  /** 1 at creation; every committed change to the content moves it (F-EVAL-25). */
  revision: z.number().int().min(1),
  itemCount: z.number().int(),
  totalPoints: z.number(),
});
export type EvaluationTemplate = z.infer<typeof EvaluationTemplate>;

/**
 * `POST /courses/:id/templates` — a new, EMPTY template of the course
 * (F-EVAL-24): the fields of an evaluation's creation, in the course rather
 * than in a classroom. `poll` parses and is refused `422 template_poll`, like
 * *Save as template* on a poll.
 */
export const TemplateNew = EvaluationCreate.omit({ audience: true });
export type TemplateNew = z.infer<typeof TemplateNew>;

/**
 * `PATCH /templates/:id` (F-EVAL-25): the evaluation patch without anything
 * of a run. STRICT at the top level: `opensAt`, `closesAt` or `ipAllowlist`
 * — or any unknown top-level key, the `accessCode` an evaluation no longer
 * has (ADR-053) included — is a `400`, never silently stripped (ADR-031,
 * addendum c). The nested `settings` and `feedbackPolicy`
 * patches are the evaluation's, which strip an unknown key as they always
 * have. The title is patchable and does not move the revision.
 */
export const TemplatePatch = EvaluationPatchFields.omit({
  opensAt: true,
  closesAt: true,
  ipAllowlist: true,
  // ADR-152: a template has no classroom, so no roster to name.
  audience: true,
})
  .strict()
  .refine(somethingToUpdate, { message: "Nothing to update" });
export type TemplatePatch = z.infer<typeof TemplatePatch>;

/**
 * One row of a template's item table: an {@link ItemRow} (whose
 * `latestVersionNumber` says "stale" and `deprecated` says the frozen version
 * was withdrawn), plus `poolUnlinked` — the question's pool is no longer
 * linked to the course. These are what *Instantiate* warns about
 * (`deprecated`) and refuses on (`poolUnlinked`), shown before it is tried.
 */
export const TemplateItemRow = ItemRow.extend({ poolUnlinked: z.boolean() });
export type TemplateItemRow = z.infer<typeof TemplateItemRow>;

/**
 * `GET /templates/:id`, and the answer of every write under it: what the
 * editor of a template reads. The template carries its whole configuration
 * but nothing of a run (no dates, code, IP list, state or attempts); it is
 * always editable, having neither attempts nor a state beyond `draft`.
 */
export const TemplateDetail = z.object({
  template: EvaluationTemplate.extend({
    settings: EvaluationSettings,
    gradingScale: GradingScale,
    feedbackPolicy: FeedbackPolicy,
    mcqPolicy: McqPolicy,
    durationS: z.number().int().nullable(),
  }),
  items: z.array(TemplateItemRow),
  concepts: ItemConcepts,
  totalPoints: z.number(),
  /** Item ids whose frozen version is not the latest published one. */
  staleItems: z.array(z.uuid()),
  /** As {@link EvaluationDetail.shape.editableQuestionIds}: whom the question editor lets in. */
  editableQuestionIds: z.array(z.uuid()),
  /** As {@link EvaluationDetail.shape.documents}. */
  documents: z.array(ProvidedDocument),
});
export type TemplateDetail = z.infer<typeof TemplateDetail>;

/** `POST /evaluations/:id/template` — "Save as template". */
export const TemplateCreate = z.object({
  title: z.string().trim().min(1).max(200),
});
export type TemplateCreate = z.infer<typeof TemplateCreate>;

/** `POST /templates/:id/instances` — "Instantiate" into a classroom of the course. */
export const TemplateInstantiate = z.object({
  classroomId: z.uuid(),
  /** The template's title when absent. */
  title: z.string().trim().min(1).max(200).optional(),
});
export type TemplateInstantiate = z.infer<typeof TemplateInstantiate>;

/** One item of a template, named by where it stands and which question it plays. */
export const TemplateItemRef = z.object({
  position: z.number().int(),
  questionId: z.uuid(),
  internalName: z.string(),
});
export type TemplateItemRef = z.infer<typeof TemplateItemRef>;

/**
 * The answer of "Instantiate": the new draft, and the items frozen on a
 * version since marked deprecated — a warning, never a refusal.
 */
export const TemplateInstance = z.object({
  evaluation: Evaluation,
  deprecatedItems: z.array(TemplateItemRef),
});
export type TemplateInstance = z.infer<typeof TemplateInstance>;

/**
 * The body of `422 template_pool_unlinked`: the items whose question sits in
 * a pool no longer linked to the course (F-EVAL-01) — the instance could not
 * have been authored with them either.
 */
export const TemplatePoolUnlinked = z.object({
  error: z.literal("template_pool_unlinked"),
  items: z.array(TemplateItemRef),
});
export type TemplatePoolUnlinked = z.infer<typeof TemplatePoolUnlinked>;

// --- Pulling a template revision (F-EVAL-26) ----------------------------------

/** One item, as the summary of a pull names it: which question, where, and how. */
export const TemplatePullItem = TemplateItemRef.extend({
  versionNumber: z.number().int(),
  points: z.number(),
  milestone: z.boolean(),
  counting: ItemCounting,
  /** ADR-084: a different intro makes the item `changed`. */
  intro: z.string().nullable(),
  /** ADR-143: so does a different scope of it. */
  introScope: IntroScope,
});
export type TemplatePullItem = z.infer<typeof TemplatePullItem>;

/**
 * `GET /evaluations/:id/pull-template` — what pulling the template's current
 * revision would do to the evaluation's QUESTIONS, the only thing a pull
 * replaces: items `added` (in the template only), `removed` (in the
 * evaluation only), `changed` (another version, points, milestone, counting, intro or its scope),
 * whether the order moves, and "rev. `from` → `to`". `unlinkedItems` would
 * refuse the pull (`422 template_pool_unlinked`); `deprecatedItems` only warn.
 */
export const TemplatePullPreview = z.object({
  templateId: z.uuid(),
  templateTitle: z.string(),
  from: z.number().int().nullable(),
  to: z.number().int(),
  added: z.array(TemplatePullItem),
  removed: z.array(TemplatePullItem),
  changed: z.array(z.object({ from: TemplatePullItem, to: TemplatePullItem })),
  reordered: z.boolean(),
  deprecatedItems: z.array(TemplateItemRef),
  unlinkedItems: z.array(TemplateItemRef),
});
export type TemplatePullPreview = z.infer<typeof TemplatePullPreview>;

/**
 * `POST /evaluations/:id/pull-template` — the revision the teacher confirmed.
 * A template that moved again since the preview is `409 template_moved`:
 * the pull never copies a revision nobody looked at.
 */
export const TemplatePull = z.object({ revision: z.number().int().min(1) });
export type TemplatePull = z.infer<typeof TemplatePull>;

/** The answer of a pull: the evaluation as it now stands, and the deprecated versions it took. */
export const TemplatePullResult = z.object({
  detail: EvaluationDetail,
  deprecatedItems: z.array(TemplateItemRef),
});
export type TemplatePullResult = z.infer<typeof TemplatePullResult>;

/** The authoring transitions. `running`, `paused` and `closed` are `live` routes. */
export const EvaluationStateBody = z.object({
  to: z.enum(["draft", "scheduled", "lobby"]),
});
export type EvaluationStateBody = z.infer<typeof EvaluationStateBody>;

/**
 * The body of a `409 illegal_transition` on `POST /evaluations/:id/state`
 * (and on the live `start`). `reason` is set when the move is legal but the
 * evaluation is not ready for it, and `missing` then names the timing fields
 * to fill (F-EVAL-04, decision D8) — the screen translates these rather than
 * printing `message`, which is for logs and API clients (#76).
 * `opens_at_missing` refuses `→ scheduled` without an opening time: the
 * ticker opens a scheduled evaluation at `opensAt`, and without one it would
 * stay scheduled forever (#152). `closes_at_past` refuses to schedule or open
 * an evaluation whose `closesAt` has passed, whatever its timing (ADR-086),
 * and `opens_at_past` a schedule for a time already past, both against the
 * server's clock (#178). `no_graded_points` refuses to open an exam or an
 * exercise whose total — bonus and neutralized items left out — is 0
 * (ADR-052); the grading-time counting change refuses it too (ADR-108).
 */
export const TransitionRefusal = z.object({
  error: z.literal("illegal_transition"),
  message: z.string(),
  reason: z
    .enum([
      "no_items",
      "no_graded_points",
      "timing_incomplete",
      "opens_at_missing",
      "closes_at_past",
      "opens_at_past",
    ])
    .optional(),
  missing: z.array(z.enum(["durationS", "opensAt", "closesAt"])).optional(),
});
export type TransitionRefusal = z.infer<typeof TransitionRefusal>;

/** `/evaluations/:id/items/:itemId` */
export const ItemParam = z.object({ id: z.uuid(), itemId: z.uuid() });
export type ItemParam = z.infer<typeof ItemParam>;
