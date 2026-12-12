/**
 * The results of a closed survey (ADR-153 §16–§21): the tallies of its
 * responses, what the minimum lets anyone see of them and of its free
 * texts, and what the class may see of those texts. {@link surveyResults}
 * alone decides what may be shown; the results screen, the export and the
 * presentation all read its decision.
 *
 * Pure (invariant 8).
 */
import {
  SCALE_POINTS,
  SURVEY_MIN_ANSWERS,
  scaleReading,
  type ScaleReading,
  type SurveyAnswerableItem,
  type SurveyChoiceItem,
  type SurveyClosedAnswer,
  type SurveyCommentsName,
  type SurveyItem,
  type SurveyResponse,
  type SurveyScaleItem,
  type SurveyText,
} from "./survey.js";

/** How many chose a point or an option, and their share of the item's base (0 to 1). */
export interface SurveyCount {
  count: number;
  share: number;
}

export interface SurveyScaleTally {
  type: "scale";
  reading: ScaleReading;
  /**
   * Points 1 to {@link SCALE_POINTS}, each over the points EXPRESSED:
   * "not applicable" and the unanswered enter no share (§5).
   */
  points: SurveyCount[];
  notApplicable: number;
}

export interface SurveyChoiceTally {
  type: "choice";
  /** Each option over the item's respondents: a multiple choice's shares may add up past 1. */
  options: (SurveyCount & { optionId: string })[];
  /** "Other", a bar of its own; null when the item offers none. */
  other: SurveyCount | null;
}

export type SurveyTally = SurveyScaleTally | SurveyChoiceTally;

export interface SurveyItemResult {
  itemId: string;
  /** The responses that answer it (§5); the survey's other responses left it unanswered. */
  answered: number;
  /**
   * Null when the item shows its count only — under the minimum (§16) — and
   * for a `text`, whose result is its list of texts.
   */
  tally: SurveyTally | null;
}

/** A row of `survey_texts`: the detached text, its id, and the teacher's mark (§20). */
export interface StoredSurveyText extends SurveyText {
  id: string;
  marked: boolean;
}

/** A free text as the staff read it: its own item's answer only when that item is shown (§18). */
export interface SurveyTextResult extends SurveyText {
  id: string;
  /** Whether the class sees it (§20). */
  shown: boolean;
}

/**
 * What may be shown of a closed survey: under the minimum, its count of
 * responses and nothing else.
 */
export interface SurveyResults {
  responses: number;
  /** The answerable items, in the survey's order. */
  items: SurveyItemResult[];
  /** By item, in the survey's order. */
  texts: SurveyTextResult[];
}

const counted = (count: number, base: number): SurveyCount => ({ count, share: count / base });

/** A scale's tally, from the minimum of points expressed: "not applicable" is no answer to count on. */
function scaleTally(item: SurveyScaleItem, answers: readonly SurveyClosedAnswer[]): SurveyScaleTally | null {
  const points = answers.flatMap((a) => ("point" in a ? [a.point] : []));
  if (points.length < SURVEY_MIN_ANSWERS) return null;
  return {
    type: "scale",
    reading: scaleReading(item),
    points: Array.from({ length: SCALE_POINTS }, (_, n) => counted(points.filter((p) => p === n + 1).length, points.length)),
    notApplicable: answers.length - points.length,
  };
}

/** A choice's tally, from the minimum of respondents. */
function choiceTally(item: SurveyChoiceItem, answers: readonly SurveyClosedAnswer[]): SurveyChoiceTally | null {
  if (answers.length < SURVEY_MIN_ANSWERS) return null;
  const chosen = answers.flatMap((a) => ("options" in a ? [a] : []));
  const share = (picked: (a: (typeof chosen)[number]) => boolean) => counted(chosen.filter(picked).length, answers.length);
  return {
    type: "choice",
    options: item.options.map((o) => ({ optionId: o.id, ...share((a) => a.options.includes(o.id)) })),
    other: item.other ? share((a) => a.other) : null,
  };
}

function itemResult(item: SurveyAnswerableItem, responses: readonly SurveyResponse[], texts: readonly SurveyText[]): SurveyItemResult {
  if (item.type === "text") return { itemId: item.id, answered: texts.filter((t) => t.itemId === item.id).length, tally: null };
  const answers = responses.flatMap((r) => r[item.id] ?? []);
  const tally = item.type === "scale" ? scaleTally(item, answers) : choiceTally(item, answers);
  return { itemId: item.id, answered: answers.length, tally };
}

/** The items whose closed answers may be shown, in the survey's order: those with a tally. */
export const surveyShownItemIds = (items: readonly SurveyItemResult[]): string[] =>
  items.flatMap((r) => (r.tally === null ? [] : [r.itemId]));

/**
 * Whether the class sees a free text (§20): never under `never`; under
 * `picked`, the texts the teacher marked; under `all`, every text but
 * those the teacher marked. The setting covers every free text of the
 * survey: a scale's comment, an "Other" label, a `text` answer.
 */
export function surveyTextShown(comments: SurveyCommentsName, marked: boolean): boolean {
  return comments === "all" ? !marked : comments === "picked" && marked;
}

/**
 * The mark that shows a text to the class or hides it, under `comments`;
 * null under `never`, which shows nothing and so has nothing to mark. The
 * teacher shows less than the setting allows, never more (§20).
 */
export function surveyTextMark(comments: SurveyCommentsName, shown: boolean): boolean | null {
  return comments === "never" ? null : comments === "picked" ? shown : !shown;
}

/**
 * What may be shown of a closed survey (§16, §18, §20), whoever reads it.
 * Under {@link SURVEY_MIN_ANSWERS} responses: the count, no item, no text.
 * Otherwise every answerable item with the responses that answer it, and
 * its tally when its base — a scale's points expressed, a choice's
 * respondents — reaches the minimum; every free text, beside its own
 * item's closed answer only when that item has its tally, and whether
 * the class sees it.
 */
export function surveyResults(
  items: readonly SurveyItem[],
  responses: readonly SurveyResponse[],
  texts: readonly StoredSurveyText[],
  comments: SurveyCommentsName,
): SurveyResults {
  if (responses.length < SURVEY_MIN_ANSWERS) return { responses: responses.length, items: [], texts: [] };
  const answerable = items.filter((i): i is SurveyAnswerableItem => i.type !== "intro");
  const results = answerable.map((item) => itemResult(item, responses, texts));
  const shown = new Set(surveyShownItemIds(results));
  const position = new Map(answerable.map((item, n) => [item.id, n]));
  return {
    responses: responses.length,
    items: results,
    texts: texts
      .map(({ id, itemId, text, answer, marked }) => ({
        id,
        itemId,
        text,
        answer: shown.has(itemId) ? answer : null,
        shown: surveyTextShown(comments, marked),
      }))
      .sort((a, b) => position.get(a.itemId)! - position.get(b.itemId)! || (a.id < b.id ? -1 : 1)),
  };
}

/** What the class sees (§21): the results, and the texts the setting and the teacher's marks show. */
export const surveyPresentation = (results: SurveyResults): SurveyResults => ({ ...results, texts: results.texts.filter((t) => t.shown) });

/**
 * The responses an export holds (§17, §19): one per respondent, each with
 * the answers of the items {@link surveyResults} shows; none when it shows
 * none (under the minimum, or no closed item at its minimum).
 */
export function surveyResponseRows(results: SurveyResults, responses: readonly SurveyResponse[]): SurveyResponse[] {
  const shown = surveyShownItemIds(results.items);
  if (shown.length === 0) return [];
  return responses.map((r) => Object.fromEntries(shown.flatMap((id) => (r[id] === undefined ? [] : [[id, r[id]]]))));
}
