/**
 * Surveys (ADR-153): a classroom's questionnaire, anonymous through the
 * application. The closed union of its items (§3–§6), the shape of a
 * student's answers and their validation against the items, what
 * "answered" means (§5), the dates of its life cycle (§7, §9), and the
 * detachment that separates the answers from their authors at the close
 * (§13, §17, §18).
 *
 * Pure (invariant 8): the instant and the randomness are the caller's.
 */
import { shuffle, type RandomInt } from "./shuffle.js";
import { SURVEYS_CONSENT } from "./tokenScope.js";

/** The life cycle of ADR-127's vocabulary (§7): a closed survey never reopens. */
export const SURVEY_STATES = ["draft", "scheduled", "open", "closed"] as const;
export type SurveyStateName = (typeof SURVEY_STATES)[number];

/** What the class may see of the comments (§20); frozen at the opening (§9). */
export const SURVEY_COMMENTS = ["never", "picked", "all"] as const;
export type SurveyCommentsName = (typeof SURVEY_COMMENTS)[number];

export const SURVEY_ITEM_TYPES = ["scale", "choice", "text", "intro"] as const;
export type SurveyItemType = (typeof SURVEY_ITEM_TYPES)[number];

/** A scale's labels (§4): a preset's are translated keys, `custom` ones are the teacher's. */
export const SCALE_PRESETS = ["faces", "satisfaction", "agreement", "pace", "custom"] as const;
export type ScalePreset = (typeof SCALE_PRESETS)[number];

/**
 * A preset's five labels in English, point 1 first: the words the AI
 * analysis gives the model (ADR-153 §22), and the English of the web's
 * `survey.preset.<preset>.<point>` keys, which a web test holds equal.
 */
export const SCALE_PRESET_LABELS: Record<Exclude<ScalePreset, "custom">, readonly [string, string, string, string, string]> = {
  faces: ["Very bad", "Rather bad", "Neither good nor bad", "Rather good", "Very good"],
  satisfaction: ["Very unsatisfactory", "Rather unsatisfactory", "Neither one nor the other", "Rather satisfactory", "Very satisfactory"],
  agreement: ["Strongly disagree", "Rather disagree", "Neither agree nor disagree", "Rather agree", "Strongly agree"],
  pace: ["Much too slow", "A little too slow", "About right", "A little too fast", "Much too fast"],
};

/** How a scale's results are drawn (§16): two poles, or the optimum in the middle; a custom scale's choice. */
export const SCALE_READINGS = ["diverging", "centered"] as const;
export type ScaleReading = (typeof SCALE_READINGS)[number];

/** Five points, each labelled, with an explicit midpoint (§4). */
export const SCALE_POINTS = 5;

/** Under this many responses, results show a count only (§16). */
export const SURVEY_MIN_ANSWERS = 5;

/** The sizes the contracts hold a survey and its answers to. */
export const SURVEY_LIMITS = {
  title: 200,
  prompt: 1000,
  intro: 10_000,
  items: 100,
  options: 30,
  optionLabel: 200,
  scaleLabel: 60,
  comment: 1000,
  other: 200,
  /** The highest cap a `text` item may set: "a few lines" (§3). */
  text: 2000,
} as const;

export interface SurveyScaleItem {
  id: string;
  type: "scale";
  prompt: string;
  preset: ScalePreset;
  /** `custom` only: one label per point. */
  labels?: string[];
  /** `custom` only, `diverging` when absent; a preset's reading is fixed (§4). */
  reading?: ScaleReading;
  /** An optional comment beside the point. */
  comment: boolean;
  /** "Not applicable", apart from the five points: a missing value, never a midpoint. */
  notApplicable: boolean;
  required: boolean;
}

export interface SurveyChoiceOption {
  id: string;
  label: string;
}

export interface SurveyChoiceItem {
  id: string;
  type: "choice";
  prompt: string;
  multiple: boolean;
  options: SurveyChoiceOption[];
  /** "Other", with a free label. */
  other: boolean;
  required: boolean;
}

export interface SurveyTextItem {
  id: string;
  type: "text";
  prompt: string;
  /** The answer's cap, at most `SURVEY_LIMITS.text`. */
  maxLength: number;
  required: boolean;
}

/** Markdown between items; nothing to answer. */
export interface SurveyIntroItem {
  id: string;
  type: "intro";
  markdown: string;
}

/**
 * An item keeps its `id` for good, across a duplication too (§6), so that
 * the same question asked twice can be compared later.
 */
export type SurveyItem = SurveyScaleItem | SurveyChoiceItem | SurveyTextItem | SurveyIntroItem;
export type SurveyAnswerableItem = Exclude<SurveyItem, SurveyIntroItem>;

/** A preset's reading, fixed (§4): pace has its optimum in the middle. */
const PRESET_READING: Record<Exclude<ScalePreset, "custom">, ScaleReading> = {
  faces: "diverging",
  satisfaction: "diverging",
  agreement: "diverging",
  pace: "centered",
};

/** How a scale reads (§4, §16): its preset's, or the teacher's for a custom one; what its results draw and the editor's picture shows. */
export function scaleReading(item: Pick<SurveyScaleItem, "preset" | "reading">): ScaleReading {
  return item.preset === "custom" ? (item.reading ?? "diverging") : PRESET_READING[item.preset];
}

/** What the per-item schemas cannot see: ids unique, a custom scale's five labels, a preset's fixed ones. */
export type SurveyItemsProblem = "duplicate_item" | "duplicate_option" | "custom_labels" | "preset_fixed";

/** The first rule a list of items breaks, or null. */
export function surveyItemsProblem(items: readonly SurveyItem[]): SurveyItemsProblem | null {
  if (new Set(items.map((i) => i.id)).size !== items.length) return "duplicate_item";
  for (const item of items) {
    if (item.type === "choice" && new Set(item.options.map((o) => o.id)).size !== item.options.length) return "duplicate_option";
    if (item.type !== "scale") continue;
    if (item.preset === "custom" && item.labels?.length !== SCALE_POINTS) return "custom_labels";
    if (item.preset !== "custom" && (item.labels !== undefined || item.reading !== undefined)) return "preset_fixed";
  }
  return null;
}

/** The items that ask something, in the survey's order: every item but an intro. */
export const answerableItems = (items: readonly SurveyItem[]): SurveyAnswerableItem[] =>
  items.filter((i): i is SurveyAnswerableItem => i.type !== "intro");

/** Whether a survey asks anything at all: an intro alone is no survey. */
export const hasAnswerableItem = (items: readonly SurveyItem[]): boolean => answerableItems(items).length > 0;

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

/**
 * One item's answer, by the student, as saved while the survey is open
 * (§12). One record whatever the item: the item's type says which fields
 * it may hold (`point`, `notApplicable`, `comment` for a scale; `options`,
 * `other` for a choice; `text` for a text). Nothing is preselected and an
 * answer can be cleared (§5): every field is optional.
 */
export interface SurveyItemAnswer {
  /** 1 to {@link SCALE_POINTS}. */
  point?: number;
  notApplicable?: boolean;
  comment?: string;
  /** Option ids. */
  options?: string[];
  /** "Other" chosen, with its free label. */
  other?: string;
  text?: string;
}

/** A student's answers, by item id. */
export type SurveyAnswerSet = Record<string, SurveyItemAnswer>;

/**
 * What an answer set may break against its items. The contract's schema
 * refuses with a 400 what needs no item: a field's type, a point out of
 * range, a comment or an "Other" too long, an option twice.
 */
export const SURVEY_ANSWER_PROBLEMS = [
  "unknown_item",
  "wrong_shape",
  "not_applicable_not_offered",
  "point_and_not_applicable",
  "comment_not_offered",
  "unknown_option",
  "too_many_options",
  "other_not_offered",
  "text_too_long",
] as const;
export type SurveyAnswerProblemCode = (typeof SURVEY_ANSWER_PROBLEMS)[number];

export interface SurveyAnswerProblem {
  itemId: string;
  code: SurveyAnswerProblemCode;
}

/** The fields each type of item takes: any other is `wrong_shape`, and an intro takes none. */
const FIELDS: Record<SurveyItemType, readonly (keyof SurveyItemAnswer)[]> = {
  scale: ["point", "notApplicable", "comment"],
  choice: ["options", "other"],
  text: ["text"],
  intro: [],
};

/** Why `answer` cannot be `item`'s, or null. */
export function surveyAnswerProblem(item: SurveyItem, answer: SurveyItemAnswer): SurveyAnswerProblemCode | null {
  const fields = Object.keys(answer) as (keyof SurveyItemAnswer)[];
  if (fields.some((f) => !FIELDS[item.type].includes(f))) return "wrong_shape";
  switch (item.type) {
    case "scale": {
      if (answer.notApplicable && !item.notApplicable) return "not_applicable_not_offered";
      if (answer.notApplicable && answer.point !== undefined) return "point_and_not_applicable";
      return answer.comment !== undefined && !item.comment ? "comment_not_offered" : null;
    }
    case "choice": {
      const chosen = answer.options ?? [];
      if (chosen.some((id) => !item.options.some((o) => o.id === id))) return "unknown_option";
      if (answer.other !== undefined && !item.other) return "other_not_offered";
      return !item.multiple && chosen.length + (answer.other === undefined ? 0 : 1) > 1 ? "too_many_options" : null;
    }
    case "text":
      return (answer.text?.length ?? 0) > item.maxLength ? "text_too_long" : null;
    default:
      return null;
  }
}

/** Every problem of an answer set against its survey's items: none, and it may be saved. */
export function surveyAnswerSetProblems(items: readonly SurveyItem[], answers: SurveyAnswerSet): SurveyAnswerProblem[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  return Object.entries(answers).flatMap(([itemId, answer]) => {
    const item = byId.get(itemId);
    const code = item === undefined ? "unknown_item" : surveyAnswerProblem(item, answer);
    return code === null ? [] : [{ itemId, code }];
  });
}

/**
 * Whether the item is answered (§5): a point or "not applicable" for a
 * scale — a comment alone does not answer it —, an option or "Other" for
 * a choice, a text that is not blank. An intro never is.
 */
export function surveyItemAnswered(item: SurveyItem, answer: SurveyItemAnswer | undefined): boolean {
  if (answer === undefined) return false;
  switch (item.type) {
    case "scale":
      return answer.point !== undefined || answer.notApplicable === true;
    case "choice":
      return (answer.options?.length ?? 0) > 0 || answer.other !== undefined;
    case "text":
      return (answer.text?.trim() ?? "") !== "";
    default:
      return false;
  }
}

/** The ids of the required items the set leaves unanswered, in the survey's order: what refuses a send. */
export function missingRequiredItems(items: readonly SurveyItem[], answers: SurveyAnswerSet): string[] {
  return answerableItems(items)
    .filter((i) => i.required && !surveyItemAnswered(i, answers[i.id]))
    .map((i) => i.id);
}

// ---------------------------------------------------------------------------
// Life cycle
// ---------------------------------------------------------------------------

/**
 * The state a survey's edits obey at `now`: an open survey past its close
 * date is closed already, whether or not the ticker has run — moving its
 * date would reopen it (§7).
 */
export function surveyEditState(state: SurveyStateName, closesAt: Date | null, now: Date): SurveyStateName {
  return state === "open" && closesAt !== null && closesAt <= now ? "closed" : state;
}

/**
 * Frozen at the opening (§9): a draft or a scheduled survey changes
 * freely, an open one its close date only (§7), a closed one nothing.
 * `field` is any key of a patch, so a field added to it is frozen once
 * open unless named here.
 */
export function surveyFieldFrozen(state: SurveyStateName, field: string): boolean {
  return state === "closed" || (state === "open" && field !== "closesAt");
}

/**
 * A draft's opening lies ahead (ADR-127 §2, the twin of a project's
 * `draftStartsLater`): its one button is Schedule. No opening date, or one
 * already past, reads Publish (it opens now).
 */
export function surveyDraftOpensLater(opensAt: Date | null, now: Date): boolean {
  return opensAt !== null && opensAt.getTime() > now.getTime();
}

export type SurveyDatesRefusal = "dates_required" | "opens_past" | "opens_too_soon" | "closes_before_opens" | "closes_past";

/**
 * Why a survey with these dates cannot be in `state` at `now`, or null. A
 * close date is mandatory once scheduled or open (§7); a scheduled survey
 * opens ahead, by `leadMs` at least (`opens_too_soon`: an assistant's
 * {@link SURVEY_ASSISTANT_LEAD_MS}, the web's 0), and closes after it
 * opens; an open one closes ahead. A draft holds any dates.
 */
export function surveyDatesRefusal(
  state: Exclude<SurveyStateName, "closed">,
  dates: { opensAt: Date | null; closesAt: Date | null },
  now: Date,
  leadMs = 0,
): SurveyDatesRefusal | null {
  if (state === "draft") return null;
  const { opensAt, closesAt } = dates;
  if (closesAt === null || (state === "scheduled" && opensAt === null)) return "dates_required";
  if (state === "open") return closesAt > now ? null : "closes_past";
  if (leadMs > 0 && opensAt!.getTime() < now.getTime() + leadMs) return "opens_too_soon";
  if (opensAt! <= now) return "opens_past";
  return closesAt > opensAt! ? null : "closes_before_opens";
}

// ---------------------------------------------------------------------------
// What an assistant may do (§25, amended 2026-12-12 by the product owner)
// ---------------------------------------------------------------------------

/**
 * How far ahead of the server's now an assistant schedules a survey's
 * opening: an hour at least, so that the teacher it tells can still change
 * or delete the survey in the web app before anyone answers.
 */
export const SURVEY_ASSISTANT_LEAD_MS = 60 * 60 * 1000;

/**
 * Whether a write made on the survey as it was read at `read` (its
 * `updatedAt`, as the caller last saw it) would act on a newer one: the
 * one rule of staleness, a token's (below) and the web's Schedule and
 * Publish alike (§25, amended 2026-12-12) — what is scheduled, published
 * or changed is what its caller read. No `read`, nothing to compare.
 */
export function surveyReadStale(read: string | undefined, stored: Date): boolean {
  return read !== undefined && Date.parse(read) !== stored.getTime();
}

export type SurveyAssistantRefusal = "wrong_state" | "consent_required" | "opening_near" | "survey_stale";

/**
 * Why a token may not change this survey at `now`, or null — the survey as
 * it is under its lock, before the write:
 *
 * - only a draft or a scheduled survey changes through an assistant, never
 *   an open or a closed one (`wrong_state`);
 * - a scheduled one only under the surveys' consent (`consent_required`,
 *   below {@link SURVEYS_CONSENT}), and only while its opening lies an hour
 *   ahead or more: the last hour is the teacher's (`opening_near`);
 * - and only as the assistant last read it (`survey_stale`): `read`, the
 *   `updatedAt` it passes, is checked whenever given, and required on a
 *   scheduled survey, which the teacher may have changed since.
 */
export function surveyAssistantEditRefusal(
  survey: { state: SurveyStateName; opensAt: Date | null; updatedAt: Date },
  now: Date,
  { consent, read }: { consent: number; read?: string | undefined },
): SurveyAssistantRefusal | null {
  if (survey.state !== "draft" && survey.state !== "scheduled") return "wrong_state";
  const scheduled = survey.state === "scheduled";
  if (scheduled && consent < SURVEYS_CONSENT) return "consent_required";
  if (scheduled && (survey.opensAt === null || survey.opensAt.getTime() < now.getTime() + SURVEY_ASSISTANT_LEAD_MS)) return "opening_near";
  if ((scheduled && read === undefined) || surveyReadStale(read, survey.updatedAt)) return "survey_stale";
  return null;
}

// ---------------------------------------------------------------------------
// The detachment (§13, §17, §18)
// ---------------------------------------------------------------------------

/** A closed answer: a point, "not applicable", or a choice whose "Other" is a bare marker. */
export type SurveyClosedAnswer = { point: number } | { notApplicable: true } | { options: string[]; other: boolean };

/** One respondent's closed answers, by item id: no free text, no identity, no time. */
export type SurveyResponse = Record<string, SurveyClosedAnswer>;

/**
 * One free text — a comment, an "Other" label, a `text` answer — with the
 * closed answer of its OWN item only (null for a `text` item, or a comment
 * left without a point), never the rest of its author's answers (§18).
 */
export interface SurveyText {
  itemId: string;
  text: string;
  answer: SurveyClosedAnswer | null;
}

export interface SurveyDetachment {
  responses: SurveyResponse[];
  texts: SurveyText[];
}

/** The closed part of an answer to `item`, or null when it holds none. */
function closedAnswer(item: SurveyAnswerableItem, answer: SurveyItemAnswer): SurveyClosedAnswer | null {
  if (!surveyItemAnswered(item, answer) || item.type === "text") return null;
  if (item.type === "choice") return canonicalAnswer(item, { options: answer.options ?? [], other: answer.other !== undefined });
  return answer.notApplicable ? { notApplicable: true } : { point: answer.point! };
}

/**
 * A closed answer in its one form: a choice's options in the ITEM's order,
 * each once, so that the order a student ticked them in marks no row nor
 * text (§18). Stored so at the close, and applied again when read, for
 * rows detached before.
 */
export function canonicalAnswer(item: SurveyAnswerableItem, answer: SurveyClosedAnswer): SurveyClosedAnswer {
  if (!("options" in answer)) return answer;
  const options = item.type === "choice" ? item.options.map((o) => o.id).filter((id) => answer.options.includes(id)) : [];
  return { options, other: answer.other };
}

/** The free text of an answer to `item`, trimmed, or null when it holds none. */
function freeText(item: SurveyAnswerableItem, answer: SurveyItemAnswer): string | null {
  const text = (item.type === "scale" ? answer.comment : item.type === "choice" ? answer.other : answer.text)?.trim();
  return text ? text : null;
}

/**
 * The close of a survey (§13): from the answer sets its students SENT, the
 * rows that outlive them — one response per set, its closed answers only,
 * and one text per free text, each with its own item's closed answer — in
 * two independent random orders, so that nothing in a row or in its place
 * relates a text to a response, nor either to who sent it. `randomInt` is
 * `crypto.randomInt` in production.
 */
export function detachSurveyAnswers(
  items: readonly SurveyItem[],
  sent: readonly SurveyAnswerSet[],
  randomInt: RandomInt,
): SurveyDetachment {
  const answerable = answerableItems(items);
  const responses: SurveyResponse[] = [];
  const texts: SurveyText[] = [];
  for (const set of sent) {
    const response: SurveyResponse = {};
    for (const item of answerable) {
      const answer = set[item.id];
      if (answer === undefined) continue;
      const closed = closedAnswer(item, answer);
      if (closed !== null) response[item.id] = closed;
      const text = freeText(item, answer);
      if (text !== null) texts.push({ itemId: item.id, text, answer: closed });
    }
    responses.push(response);
  }
  return { responses: shuffle(responses, randomInt), texts: shuffle(texts, randomInt) };
}
