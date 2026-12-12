/**
 * Surveys (ADR-153): a classroom's questionnaire, anonymous through the
 * application — the staff's routes under `/app/api/classrooms/:id/surveys`
 * and `/app/api/surveys/:id`, the student's under `/app/api/student/…`.
 *
 * What a staff member reads of the answers is a count, and nothing that
 * names who answered (§11, §14). What a student reads is the student view
 * of the `survey` module, and their own answers only.
 */
import { z } from "zod";

import {
  SCALE_POINTS,
  SCALE_PRESETS,
  SCALE_READINGS,
  SURVEY_COMMENTS,
  SURVEY_LIMITS,
  SURVEY_ANSWER_PROBLEMS,
  SURVEY_STATES,
  surveyItemsProblem,
  type SurveyItem as DomainSurveyItem,
  type SurveyItemAnswer as DomainSurveyItemAnswer,
} from "@quiz/domain";

export const SurveyState = z.enum(SURVEY_STATES);
export type SurveyState = z.infer<typeof SurveyState>;

export const SurveyComments = z.enum(SURVEY_COMMENTS);
export type SurveyComments = z.infer<typeof SurveyComments>;

/** The stable id of an item or of a choice's option (§6), chosen by the editor. */
export const SurveyKey = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const prompt = z.string().trim().min(1).max(SURVEY_LIMITS.prompt);

/** Each id once in a list: an item's, an option's, a chosen option's. */
const distinct = <T>(ids: (value: T) => string[], message: string) => [
  (value: T) => new Set(ids(value)).size === ids(value).length,
  { message },
] as const;

const ScaleItem = z.strictObject({
  id: SurveyKey,
  type: z.literal("scale"),
  prompt,
  preset: z.enum(SCALE_PRESETS),
  labels: z.array(z.string().trim().min(1).max(SURVEY_LIMITS.scaleLabel)).length(SCALE_POINTS).exactOptional(),
  reading: z.enum(SCALE_READINGS).exactOptional(),
  comment: z.boolean(),
  notApplicable: z.boolean(),
  required: z.boolean(),
});

const ChoiceItem = z.strictObject({
  id: SurveyKey,
  type: z.literal("choice"),
  prompt,
  multiple: z.boolean(),
  options: z
    .array(z.strictObject({ id: SurveyKey, label: z.string().trim().min(1).max(SURVEY_LIMITS.optionLabel) }))
    .min(1)
    .max(SURVEY_LIMITS.options)
    .refine(...distinct((options: { id: string }[]) => options.map((o) => o.id), "duplicate_option")),
  other: z.boolean(),
  required: z.boolean(),
});

const TextItem = z.strictObject({
  id: SurveyKey,
  type: z.literal("text"),
  prompt,
  maxLength: z.number().int().min(1).max(SURVEY_LIMITS.text),
  required: z.boolean(),
});

const IntroItem = z.strictObject({
  id: SurveyKey,
  type: z.literal("intro"),
  markdown: z.string().trim().min(1).max(SURVEY_LIMITS.intro),
});

/** One item of the closed union of `@quiz/domain` (§3). */
export const SurveyItem = z.discriminatedUnion("type", [ScaleItem, ChoiceItem, TextItem, IntroItem]) satisfies z.ZodType<DomainSurveyItem>;
export type SurveyItem = z.infer<typeof SurveyItem>;

/** A survey's items, as every write stores them: each item's shape, then the domain's rules across them. */
export const SurveyItems = z
  .array(SurveyItem)
  .max(SURVEY_LIMITS.items)
  .refine(...distinct((items: DomainSurveyItem[]) => items.map((i) => i.id), "duplicate_item"))
  .superRefine((items, ctx) => {
    const problem = surveyItemsProblem(items);
    if (problem !== null) ctx.addIssue({ code: "custom", message: problem });
  });

const datetime = z.iso.datetime({ offset: true });

/**
 * `PATCH /app/api/surveys/:id`: a draft or a scheduled survey changes
 * freely, an open one its close date only, a closed one nothing (§7, §9;
 * `409 survey_frozen`). A scheduled survey keeps its dates valid, an open
 * one its close date ahead (`422`, {@link SURVEY_REFUSALS}).
 */
export const SurveyPatch = z.strictObject({
  title: z.string().trim().min(1).max(SURVEY_LIMITS.title).optional(),
  items: SurveyItems.optional(),
  comments: SurveyComments.optional(),
  opensAt: datetime.nullable().optional(),
  closesAt: datetime.nullable().optional(),
});
export type SurveyPatch = z.infer<typeof SurveyPatch>;

/** `POST /app/api/classrooms/:id/surveys`: a draft; its comments setting `never` unless said. */
export const SurveyCreate = SurveyPatch.extend({ title: z.string().trim().min(1).max(SURVEY_LIMITS.title) });
export type SurveyCreate = z.infer<typeof SurveyCreate>;

/**
 * `POST /app/api/surveys/:id/duplicate`: a draft copy, its items' ids kept
 * (§6), in the same classroom or in `classroomId`, one the caller reaches as
 * staff (else the 404 of a missing classroom).
 */
export const SurveyDuplicate = z.strictObject({ classroomId: z.uuid().optional() });
export type SurveyDuplicate = z.infer<typeof SurveyDuplicate>;

/** A survey in its classroom's list, for its staff. */
export const SurveySummary = z.object({
  id: z.uuid(),
  classroomId: z.uuid(),
  title: z.string(),
  state: SurveyState,
  comments: SurveyComments,
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type SurveySummary = z.infer<typeof SurveySummary>;

/**
 * Who answered, as a count (§14): the answer sets sent — while open, those
 * of the seats still enrolled; once closed, the responses kept — over the
 * classroom's claimed student seats now (the rate is `sent / seats`).
 * Never an answer, a name nor an id.
 */
export const SurveyParticipation = z.object({
  sent: z.number().int().min(0),
  seats: z.number().int().min(0),
});
export type SurveyParticipation = z.infer<typeof SurveyParticipation>;

/** `GET /app/api/surveys/:id` and every staff write's reply: `participation` from the opening on. */
export const SurveyDetail = SurveySummary.extend({
  items: z.array(SurveyItem),
  participation: SurveyParticipation.nullable(),
});
export type SurveyDetail = z.infer<typeof SurveyDetail>;

/**
 * The refusals of the survey routes, `{ error, message, ...details }`:
 *   - `wrong_state` (409) — a schedule of a survey that is not a draft, a
 *     publication of one neither draft nor scheduled, a close of one that
 *     is not open;
 *   - `survey_frozen` (409) — a field changed past what its state allows;
 *   - `no_items` (422) — scheduled or published without an item to answer;
 *   - `dates_required`, `opens_past`, `closes_before_opens`, `closes_past`
 *     (422) — `surveyDatesRefusal` of `@quiz/domain`;
 *   - `survey_closed` (410) — a student's write on a survey that is not
 *     open, or past its close date and the 3 s of grace by the database's
 *     clock, whether or not the ticker has closed it (invariant 5, §13);
 *   - `answers_invalid` (422) — {@link SurveyAnswersInvalid};
 *   - `missing_required` (422) — {@link SurveyMissingRequired}: a send, or a
 *     save of a set already sent, without every required item answered;
 *   - `preview_only` (403) — a staff member in the student view, or with a
 *     staff seat (ADR-018): they preview, they never answer (§8);
 *   - `classroom_archived` (409) — a schedule, a publication or a student's
 *     write in an archived classroom (§7).
 * A course role a write needs is the guards' `403 owner_required`.
 */
export const SURVEY_REFUSALS = [
  "wrong_state",
  "survey_frozen",
  "no_items",
  "dates_required",
  "opens_past",
  "closes_before_opens",
  "closes_past",
  "survey_closed",
  "answers_invalid",
  "missing_required",
  "preview_only",
  "classroom_archived",
] as const;
export const SurveyErrorCode = z.enum(SURVEY_REFUSALS);
export type SurveyErrorCode = z.infer<typeof SurveyErrorCode>;

// ---------------------------------------------------------------- the students' side

/** One item's answer (`SurveyItemAnswer` of `@quiz/domain`): the item's type says which fields it may hold. */
export const SurveyItemAnswer = z.strictObject({
  point: z.number().int().min(1).max(SCALE_POINTS).exactOptional(),
  notApplicable: z.boolean().exactOptional(),
  comment: z.string().max(SURVEY_LIMITS.comment).exactOptional(),
  options: z
    .array(SurveyKey)
    .max(SURVEY_LIMITS.options)
    .refine(...distinct((ids: string[]) => ids, "duplicate_option"))
    .exactOptional(),
  other: z.string().max(SURVEY_LIMITS.other).exactOptional(),
  text: z.string().max(SURVEY_LIMITS.text).exactOptional(),
}) satisfies z.ZodType<DomainSurveyItemAnswer>;

/** A student's own answers, by item id. */
export const SurveyAnswerSet = z.record(SurveyKey, SurveyItemAnswer);
export type SurveyAnswerSet = z.infer<typeof SurveyAnswerSet>;

/**
 * `PUT /app/api/student/surveys/:id/answers` (save, partial allowed) and
 * `POST …/send` (save and send): the whole set, which replaces the saved one.
 */
export const SurveyAnswersWrite = z.strictObject({ answers: SurveyAnswerSet });
export type SurveyAnswersWrite = z.infer<typeof SurveyAnswersWrite>;

/** The details of `422 answers_invalid`: each item's problem (`surveyAnswerSetProblems`). */
export const SurveyAnswersInvalid = z.object({
  problems: z.array(z.object({ itemId: z.string(), code: z.enum(SURVEY_ANSWER_PROBLEMS) })),
});
export type SurveyAnswersInvalid = z.infer<typeof SurveyAnswersInvalid>;

/** The details of `422 missing_required`: the required items left unanswered, in the survey's order. */
export const SurveyMissingRequired = z.object({ items: z.array(z.string()) });
export type SurveyMissingRequired = z.infer<typeof SurveyMissingRequired>;

/**
 * A survey on a student's list (`GET /app/api/student/classrooms/:id/surveys`):
 * a scheduled one announced, an open one, a closed one — never a draft —
 * and whether the caller sent their answers. Nothing about anyone else.
 */
export const StudentSurveyCard = z.object({
  id: z.uuid(),
  classroomId: z.uuid(),
  title: z.string(),
  state: SurveyState.exclude(["draft"]),
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  sent: z.boolean(),
});
export type StudentSurveyCard = z.infer<typeof StudentSurveyCard>;

/**
 * One survey for a student (`GET /app/api/student/surveys/:id`): the card,
 * the comments setting (the notice says it, §10), and while it is open its
 * items and the caller's own saved answers — null when none, and always
 * for a preview or an impersonation session (§8). `canAnswer`: the
 * caller's own portal session on a student seat, while it takes answers.
 */
export const StudentSurvey = StudentSurveyCard.extend({
  comments: SurveyComments,
  items: z.array(SurveyItem).nullable(),
  answers: SurveyAnswerSet.nullable(),
  canAnswer: z.boolean(),
});
export type StudentSurvey = z.infer<typeof StudentSurvey>;
