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
  LLM_FAILURES,
  SCALE_POINTS,
  SCALE_PRESETS,
  SCALE_READINGS,
  SURVEY_COMMENTS,
  SURVEY_LIMITS,
  SURVEY_ANALYSIS_OFFERS,
  SURVEY_ANALYSIS_TEXT_LIMIT,
  SURVEY_SYNTHESIS_DISPLAYS,
  SURVEY_SYNTHESIS_OFFERS,
  SURVEY_ANSWER_PROBLEMS,
  SURVEY_STATES,
  surveyItemsProblem,
  type SurveyClosedAnswer as DomainSurveyClosedAnswer,
  type SurveyItem as DomainSurveyItem,
  type SurveyItemAnswer as DomainSurveyItemAnswer,
  type SurveyResults as DomainSurveyResults,
} from "@quiz/domain";

export const SurveyState = z.enum(SURVEY_STATES);
export type SurveyState = z.infer<typeof SurveyState>;

export const SurveyComments = z.enum(SURVEY_COMMENTS);
export type SurveyComments = z.infer<typeof SurveyComments>;

/** The stable id of an item or of a choice's option (§6), chosen by the editor. */
export const SurveyKey = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const prompt = z.string().trim().min(1).max(SURVEY_LIMITS.prompt);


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
    .max(SURVEY_LIMITS.options),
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
 * `POST /app/api/surveys/:id/schedule`'s body from a token, which a portal
 * session never sends (`400 validation`; the web schedules a draft whose
 * dates are set, and moves a scheduled survey by `PATCH`): the survey's
 * dates set and its schedule made in one step, on a draft or a survey
 * already scheduled, refused `409 survey_stale` unless `updatedAt` is the
 * survey's as last read, its opening an hour ahead at least (ADR-153 §25,
 * amended 2026-12-12).
 */
export const SurveySchedule = z.strictObject({
  opensAt: datetime,
  closesAt: datetime,
  updatedAt: z.iso.datetime({ offset: true }),
});
export type SurveySchedule = z.infer<typeof SurveySchedule>;

/**
 * The web's Schedule and Publish (`POST /surveys/:id/schedule`,
 * `/publish`): no dates (a schedule takes the draft's), and the
 * `updatedAt` the page's copy is based on, refused `409 survey_stale` when
 * the stored survey is newer (§25, amended 2026-12-12: the teacher never
 * moves a version the page did not show). Optional, so that a page loaded
 * before it existed keeps working; the client always sends it.
 */
export const SurveyMoveBody = z.strictObject({ updatedAt: z.iso.datetime({ offset: true }).optional() });
export type SurveyMoveBody = z.infer<typeof SurveyMoveBody>;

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
 * Who answered, as a count (§14): while open, the answer sets sent by the
 * seats still enrolled over the classroom's claimed student seats now; once
 * closed, the responses kept over the claimed student seats its close
 * counted, both frozen (the rate is `sent / seats`). Never an answer, a
 * name nor an id.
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
 * A survey as a token reads it (ADR-153 §25, amended 2026-12-12: the
 * definition only): `GET /app/api/surveys/:id` and the writes' reply to a
 * token. Never `participation`, nor anything else of §14: no count, no
 * rate, no result, no comment.
 */
export const AssistantSurvey = SurveyDetail.omit({ participation: true });
export type AssistantSurvey = z.infer<typeof AssistantSurvey>;

/**
 * What a token writes (ADR-153 §25, amended 2026-12-12), chosen at the
 * route's edge for a token and used by the MCP tools as their input: no
 * date, which only its schedule sets (so that the teacher is told of it),
 * and no comments setting `all`, which shows the class every comment
 * without anyone picking one — the teacher's choice, in the web app.
 */
const AssistantComments = SurveyComments.exclude(["all"]);
export const AssistantSurveyCreate = SurveyCreate.omit({ opensAt: true, closesAt: true, comments: true }).extend({
  comments: AssistantComments.optional(),
});
export type AssistantSurveyCreate = z.infer<typeof AssistantSurveyCreate>;

/**
 * A token's edit: {@link AssistantSurveyCreate}'s fields, each optional, and
 * the `updatedAt` it read — checked when given, required on a scheduled
 * survey (`409 survey_stale`), which the teacher may have changed since.
 */
export const AssistantSurveyPatch = SurveyPatch.omit({ opensAt: true, closesAt: true, comments: true }).extend({
  comments: AssistantComments.optional(),
  updatedAt: z.iso.datetime({ offset: true }).optional(),
});
export type AssistantSurveyPatch = z.infer<typeof AssistantSurveyPatch>;

/**
 * The refusals of the survey routes, `{ error, message, ...details }`:
 *   - `wrong_state` (409) — a schedule of a survey that is not a draft, a
 *     publication of one neither draft nor scheduled, a close of one that
 *     is not open; the results, the presentation, the export or a text's
 *     mark of one that is not closed (§16);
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
 *     write in an archived classroom (§7);
 *   - `comments_never` (409) — a text's mark on a survey whose comments
 *     setting is `never`: the class sees no text, so none is shown or
 *     hidden (§20);
 *   - `survey_stale` (409) — the web's Schedule or Publish from a copy
 *     older than the stored survey ({@link SurveyMoveBody});
 *   - through a token only (§25, amended): `wrong_state` (409) for any write
 *     on a survey neither draft nor scheduled; `opening_near` (409), a
 *     scheduled survey opening within the hour; `survey_stale` (409), a
 *     write whose `updatedAt` is not the survey's (it changed since it was
 *     read), or a scheduled survey's edit without it
 *     (`surveyAssistantEditRefusal` of `@quiz/domain`); `opens_too_soon`
 *     (422), a schedule opening less than an hour ahead
 *     (`surveyDatesRefusal`'s lead); and `403 consent_required` for an
 *     older consent on a schedule or a scheduled survey's edit.
 *   - `analysis_unavailable` (409) — an analysis asked of a survey under
 *     the minimum of responses or with fewer than five free texts (§22);
 *   - `analysis_too_large` (422) — the request the model would read is
 *     past its cap: refused, never sampled (§22);
 *   - `analysis_running` (409) — an analysis or a class synthesis of that
 *     kind is running: asked again, its text edited or its approval
 *     switched meanwhile;
 *   - `synthesis_withdrawn` (409) — a class synthesis shown on the
 *     presentation after a text it read was hidden: only a regeneration
 *     brings it back.
 * An edit of an analysis never made, or the approval of a synthesis never
 * made, is the 404 of a missing analysis. The analysis's three refusals
 * (`analysis_*`) are the synthesis's too.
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
  "comments_never",
  "survey_stale",
  "opening_near",
  "opens_too_soon",
  "analysis_unavailable",
  "analysis_too_large",
  "analysis_running",
  "synthesis_withdrawn",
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
    // An item-free rule, so the schema's: the items' own rules are `surveyItemsProblem`'s.
    .refine((ids) => new Set(ids).size === ids.length, { message: "duplicate_option" })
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
 * and where the caller's own answers stand: `sent`, or `started` (saved,
 * not sent yet; while open only, the row going at the close). Nothing
 * about anyone else, and nothing of the answers themselves.
 *
 * Null means the reader is NOT TOLD (ADR-153 §8), rather than a false
 * that would say something untrue: `started` is null for a staff
 * member's preview and for an impersonation session; `sent` is null for a
 * preview only, an impersonation being told whether the student sent. A
 * route that refuses both readers (the personal file's, say) always
 * carries booleans.
 */
export const StudentSurveyCard = z.object({
  id: z.uuid(),
  classroomId: z.uuid(),
  title: z.string(),
  state: SurveyState.exclude(["draft"]),
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  sent: z.boolean().nullable(),
  started: z.boolean().nullable(),
});
export type StudentSurveyCard = z.infer<typeof StudentSurveyCard>;

/**
 * A survey among the student's Activities (the home, the classroom page;
 * the `survey` member of `StudentActivityCard`, ADR-153 §1): the list's
 * card and where it is. Scheduled in Upcoming, open in Open now, closed in
 * Past — only to a session the survey module's student reads admit (§8).
 */
export const StudentSurveyActivityCard = StudentSurveyCard.extend({
  kind: z.literal("survey"),
  classroomName: z.string(),
  courseCode: z.string(),
});
export type StudentSurveyActivityCard = z.infer<typeof StudentSurveyActivityCard>;

/**
 * One survey for a student (`GET /app/api/student/surveys/:id`): the card,
 * the comments setting (the notice says it, §10), and while it is open its
 * items and the caller's own saved answers — null when none, and always
 * for a preview or an impersonation session (§8). `canAnswer`: the
 * caller's own portal session on a student seat, while it takes answers.
 * `reader` says who reads (§8): the student, a staff member's preview, or
 * an impersonation session — what the screen says it is.
 */
export const StudentSurvey = StudentSurveyCard.extend({
  /** The classroom's name, for the page's trail. */
  classroomName: z.string(),
  reader: z.enum(["student", "preview", "impersonation"]),
  comments: SurveyComments,
  items: z.array(SurveyItem).nullable(),
  answers: SurveyAnswerSet.nullable(),
  canAnswer: z.boolean(),
});
export type StudentSurvey = z.infer<typeof StudentSurvey>;

// ---------------------------------------------------------------- the results (§16–§21)

/** A point's or an option's count, and its share of the item's base (0 to 1). */
const SurveyCount = z.object({ count: z.number().int().min(0), share: z.number().min(0).max(1) });

/** A closed answer, as detached at the close (`SurveyClosedAnswer` of `@quiz/domain`). */
export const SurveyClosedAnswer = z.union([
  z.strictObject({ point: z.number().int().min(1).max(SCALE_POINTS) }),
  z.strictObject({ notApplicable: z.literal(true) }),
  z.strictObject({ options: z.array(SurveyKey), other: z.boolean() }),
]) satisfies z.ZodType<DomainSurveyClosedAnswer>;
export type SurveyClosedAnswer = z.infer<typeof SurveyClosedAnswer>;

/** A scale's points over the points expressed, a choice's options and "Other" over its respondents (`surveyResults`). */
export const SurveyTally = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("scale"),
    reading: z.enum(SCALE_READINGS),
    points: z.array(SurveyCount).length(SCALE_POINTS),
    notApplicable: z.number().int().min(0),
  }),
  z.object({
    type: z.literal("choice"),
    options: z.array(SurveyCount.extend({ optionId: SurveyKey })),
    other: SurveyCount.nullable(),
  }),
]);
export type SurveyTally = z.infer<typeof SurveyTally>;

/**
 * `GET /app/api/surveys/:id/results`, and the reply of a text's mark: what
 * may be shown of a closed survey (`surveyResults` of `@quiz/domain`).
 * Under the minimum, `responses` and nothing else. An item's `tally` is null
 * under the minimum (its `answered` count only) and for a `text` item; a
 * text's `answer` is its own item's, null unless that item has its tally,
 * at least the minimum of responses gave that same answer, and the item's
 * texts without one hide among at least the minimum of rows (§18);
 * `shown`, whether the class sees the text (§20). Never a response row
 * (§16: no crossing on screen), never a respondent.
 * `GET /app/api/surveys/:id/presentation` (§21) answers {@link SurveyPresentation}.
 */
export const SurveyResults = z.object({
  responses: z.number().int().min(0),
  items: z.array(z.object({ itemId: SurveyKey, answered: z.number().int().min(0), tally: SurveyTally.nullable() })),
  texts: z.array(
    z.object({ id: z.uuid(), itemId: SurveyKey, text: z.string(), answer: SurveyClosedAnswer.nullable(), shown: z.boolean() }),
  ),
}) satisfies z.ZodType<DomainSurveyResults>;
export type SurveyResults = z.infer<typeof SurveyResults>;

/**
 * `GET /app/api/surveys/:id/presentation` (§21): the same results with the
 * texts the class sees only, and the class synthesis (§22) when it stands
 * — approved by the staff, not withdrawn, every text it read still shown,
 * checked by the server at this read —, its text only; null otherwise.
 */
export const SurveyPresentation = SurveyResults.extend({ synthesis: z.object({ text: z.string() }).nullable() });
export type SurveyPresentation = z.infer<typeof SurveyPresentation>;

/** `PUT /app/api/surveys/:id/texts/:textId`: one free text of a closed survey. */
export const SurveyTextParam = z.object({ id: z.uuid(), textId: z.uuid() });
export type SurveyTextParam = z.infer<typeof SurveyTextParam>;

/**
 * The teacher shows a free text to the class or hides it (§20), any member
 * of the course's staff: under `picked` a text is hidden until shown, under
 * `all` shown until hidden (each text's default, written at the close);
 * under `never` there is nothing to show (`409 comments_never`). The reply
 * is the survey's {@link SurveyResults}.
 */
export const SurveyTextMark = z.strictObject({ shown: z.boolean() });
export type SurveyTextMark = z.infer<typeof SurveyTextMark>;

// ---------------------------------------------------------------- the AI analysis (§22)

/**
 * Whether the staff may ask for a closed survey's analysis (§22): yes, or
 * why not — the domain's (`SURVEY_ANALYSIS_OFFERS`: under the minimum of
 * responses, fewer than five free texts), or no model configured
 * (`llm_off`: the action is simply absent). A request past the model's cap
 * is the launch's `422 analysis_too_large`, never an offer.
 */
export const SurveyAnalysisOffer = z.enum([...SURVEY_ANALYSIS_OFFERS, "llm_off"]);
export type SurveyAnalysisOffer = z.infer<typeof SurveyAnalysisOffer>;

/** Why the last analysis stored nothing: the domain's `LLM_FAILURES` — the day's budget or the person's share, no usable key, anything else. */
export const SurveyAnalysisFailure = z.enum(LLM_FAILURES);
export type SurveyAnalysisFailure = z.infer<typeof SurveyAnalysisFailure>;

/**
 * `GET /app/api/surveys/:id/analysis`, the course's staff only (§22): the
 * offer, since when an analysis runs (null: none), why the last one failed
 * (null: none since), and the analysis itself — plain text, generated by a
 * model (`model`), maybe edited since (`edited`). As generated, the text is
 * its themes, each a heading line then its paragraph, a blank line between
 * two; it is shown as stored, line breaks kept, never as Markdown. Never in a student
 * payload, the presentation, an export nor the personal file.
 * `POST` asks for one (answered 202 with this view); `PUT` saves the
 * teacher's edit ({@link SurveyAnalysisEdit}).
 */
/** What the two AI texts of §22 share in their staff views: the run, the last failure; and of a text, its words, model and time. */
const AiTextRun = z.object({ runningSince: z.iso.datetime().nullable(), failure: SurveyAnalysisFailure.nullable() });
const AiText = z.object({ text: z.string(), model: z.string(), generatedAt: z.iso.datetime() });

export const SurveyAnalysisView = AiTextRun.extend({
  offer: SurveyAnalysisOffer,
  analysis: AiText.extend({ edited: z.boolean() }).nullable(),
});
export type SurveyAnalysisView = z.infer<typeof SurveyAnalysisView>;

/** The teacher's edit of the analysis: its whole text, plain. */
export const SurveyAnalysisEdit = z.strictObject({ text: z.string().trim().min(1).max(SURVEY_ANALYSIS_TEXT_LIMIT) });
export type SurveyAnalysisEdit = z.infer<typeof SurveyAnalysisEdit>;

/**
 * The two parts of a closed survey's export (§19), each as
 * `GET /app/api/surveys/:id/<part>.csv` or `.json`: the responses, one per
 * respondent, the answers of the items the results show only; the free
 * texts, each beside its own item's answer under the same rule. Both empty
 * under the minimum.
 */
export const SURVEY_EXPORT_PARTS = ["responses", "texts"] as const;
export type SurveyExportPart = (typeof SURVEY_EXPORT_PARTS)[number];

/** What both parts carry about their survey: its answerable items, for their prompts and labels. */
const SurveyExportHead = z.object({
  survey: z.object({ id: z.uuid(), title: z.string(), closesAt: z.iso.datetime() }),
  items: z.array(SurveyItem),
});

/**
 * `responses.json`: one record of closed answers per respondent, by item
 * id, a choice in its item's order and its "Other" only when the minimum
 * chose it (`surveyResponseRows`); nothing that names one.
 */
export const SurveyResponsesExport = SurveyExportHead.extend({
  responses: z.array(z.record(SurveyKey, SurveyClosedAnswer)),
});
export type SurveyResponsesExport = z.infer<typeof SurveyResponsesExport>;

/** `texts.json`: every free text, its item and its own item's answer, never another of its author's. */
export const SurveyTextsExport = SurveyExportHead.extend({
  texts: z.array(z.object({ itemId: SurveyKey, text: z.string(), answer: SurveyClosedAnswer.nullable() })),
});
export type SurveyTextsExport = z.infer<typeof SurveyTextsExport>;

// ---------------------------------------------------------------- the Activities (§1)

/**
 * A survey as its classroom's Activities tab (`GET /app/api/classrooms/:id/surveys`)
 * and the Activities section list it: the `survey` member of `ActivitySummary`.
 * Its state and dates, and from the opening on the count of §14 — never an
 * answer. No grade, no template.
 */
export const SurveyActivitySummary = z.object({
  kind: z.literal("survey"),
  id: z.uuid(),
  title: z.string(),
  state: SurveyState,
  classroom: z.object({ id: z.uuid(), name: z.string(), courseCode: z.string() }),
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  participation: SurveyParticipation.nullable(),
});
export type SurveyActivitySummary = z.infer<typeof SurveyActivitySummary>;

/** A classroom's survey as a token lists it (§25, amended): {@link SurveyActivitySummary} without the count. */
export const AssistantSurveySummary = SurveyActivitySummary.omit({ participation: true });
export type AssistantSurveySummary = z.infer<typeof AssistantSurveySummary>;

// ---------------------------------------------------------------- the class synthesis (§22, 2026-12-13)

/**
 * Whether the staff may ask for a class synthesis: yes, or why not — the
 * domain's (`SURVEY_SYNTHESIS_OFFERS`: under the minimum of responses,
 * fewer than five texts shown to the class, the setting `never`), or no
 * model configured (`llm_off`).
 */
export const SurveySynthesisOffer = z.enum([...SURVEY_SYNTHESIS_OFFERS, "llm_off"]);
export type SurveySynthesisOffer = z.infer<typeof SurveySynthesisOffer>;

/**
 * `GET /app/api/surveys/:id/synthesis`, the course's staff only: the offer,
 * the run, the last failure, and the synthesis — the model's text,
 * written from what the presentation shows, never edited —, where it
 * stands with the presentation (`display`: `off` as written, `shown` by
 * the staff's approval, `withdrawn` once a text it read was hidden, only a
 * regeneration bringing it back), and how many texts shown to the class
 * it does not cover (`uncovered`, shown since). `POST` asks for one (202
 * with this view); `PUT …/synthesis/shown` switches the approval
 * ({@link SurveySynthesisShow}).
 */
export const SurveySynthesisView = AiTextRun.extend({
  offer: SurveySynthesisOffer,
  synthesis: AiText.extend({ display: z.enum(SURVEY_SYNTHESIS_DISPLAYS), uncovered: z.number().int().min(0) }).nullable(),
});
export type SurveySynthesisView = z.infer<typeof SurveySynthesisView>;

/** The staff show the class synthesis on the presentation, or take it off: `409 synthesis_withdrawn` to show a withdrawn one. */
export const SurveySynthesisShow = z.strictObject({ shown: z.boolean() });
export type SurveySynthesisShow = z.infer<typeof SurveySynthesisShow>;
