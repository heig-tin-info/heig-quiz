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
  answerableItems,
  SCALE_POINTS,
  SURVEY_MIN_ANSWERS,
  scaleReading,
  type ScaleReading,
  type SurveyAnswerableItem,
  type SurveyChoiceItem,
  type SurveyClosedAnswer,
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

/**
 * A row of `survey_texts`, and a free text as the staff read it: its own
 * item's answer only when {@link surveyResults} lets it show (§18), and
 * whether the class sees it (§20) — the comments setting's default at the
 * close, then the teacher's choice.
 */
export interface SurveyTextResult extends SurveyText {
  id: string;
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

/** One key per distinct closed answer: the same point, or the same set of options and "Other". */
const answerKey = (a: SurveyClosedAnswer): string =>
  "point" in a ? `point:${a.point}` : "notApplicable" in a ? "na" : `options:${[...a.options].sort().join(",")}:${a.other}`;

/** How many responses gave each closed answer to each item: `${itemId} ${key}`. */
function answerCounts(responses: readonly SurveyResponse[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of responses) {
    for (const [itemId, answer] of Object.entries(r)) {
      const key = `${itemId} ${answerKey(answer)}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * What may be shown of a closed survey (§16, §18), whoever reads it.
 * Under {@link SURVEY_MIN_ANSWERS} responses: the count, no item, no text.
 * Otherwise every answerable item with the responses that answer it, and
 * its tally when its base — a scale's points expressed, a choice's
 * respondents — reaches the minimum; a `text` item's list, like a comment,
 * is not held to its item's minimum. Every free text is listed, beside
 * its own item's closed answer only when that item has its tally AND at
 * least the minimum of responses gave that same answer: a rarer answer
 * would join the text to its author's response row.
 */
export function surveyResults(
  items: readonly SurveyItem[],
  responses: readonly SurveyResponse[],
  texts: readonly SurveyTextResult[],
): SurveyResults {
  if (responses.length < SURVEY_MIN_ANSWERS) return { responses: responses.length, items: [], texts: [] };
  const answerable = answerableItems(items);
  const results = answerable.map((item) => itemResult(item, responses, texts));
  const tallied = new Set(surveyShownItemIds(results));
  const counts = answerCounts(responses);
  const common = (itemId: string, answer: SurveyClosedAnswer | null) =>
    answer !== null && tallied.has(itemId) && (counts.get(`${itemId} ${answerKey(answer)}`) ?? 0) >= SURVEY_MIN_ANSWERS;
  const position = new Map(answerable.map((item, n) => [item.id, n]));
  return {
    responses: responses.length,
    items: results,
    texts: texts
      .map(({ id, itemId, text, answer, shown }) => ({ id, itemId, text, answer: common(itemId, answer) ? answer : null, shown }))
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
