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
  canonicalAnswer,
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

/** The responses with every closed answer in its one form (`canonicalAnswer`), item by item in the survey's order. */
function canonicalResponses(items: readonly SurveyAnswerableItem[], responses: readonly SurveyResponse[]): SurveyResponse[] {
  return responses.map((r) => Object.fromEntries(items.flatMap((i) => (r[i.id] === undefined ? [] : [[i.id, canonicalAnswer(i, r[i.id]!)]]))));
}

/** One key per distinct closed answer, in its one form. */
const answerKey = (a: SurveyClosedAnswer): string => JSON.stringify(a);

/** An item's result, and whether a text of the item may carry a given answer (§18). */
interface ItemReading {
  result: SurveyItemResult;
  labels: (answer: SurveyClosedAnswer | null) => boolean;
}

const none = () => false;

/**
 * One item's result over the canonical responses, and which answers its
 * texts may carry (§18): one that at least the minimum of responses gave,
 * on a tallied item. Unless the item has a text that carries none (a rarer
 * answer, or none at all) while the responses that could be its author's —
 * the rows that could have written it (any row for a scale's comment, a
 * row that chose "Other" for an "Other" label) whose answer is not a
 * common one, unanswered included — are fewer than the minimum: the bare
 * text would be placed among them by elimination, so no text of the item
 * carries its answer.
 */
function readItem(item: SurveyAnswerableItem, rows: readonly SurveyResponse[], texts: readonly SurveyText[]): ItemReading {
  const own = texts.filter((t) => t.itemId === item.id);
  if (item.type === "text") return { result: { itemId: item.id, answered: own.length, tally: null }, labels: none };
  const answers = rows.flatMap((r) => r[item.id] ?? []);
  const tally = item.type === "scale" ? scaleTally(item, answers) : choiceTally(item, answers);
  const result = { itemId: item.id, answered: answers.length, tally };
  if (tally === null) return { result, labels: none };
  const counts = new Map<string, number>();
  for (const key of answers.map(answerKey)) counts.set(key, (counts.get(key) ?? 0) + 1);
  const common = (a: SurveyClosedAnswer | null) => a !== null && (counts.get(answerKey(a)) ?? 0) >= SURVEY_MIN_ANSWERS;
  const mayWrite = (a: SurveyClosedAnswer | undefined) => item.type !== "choice" || (a !== undefined && "options" in a && a.other);
  const candidates = rows.filter((r) => mayWrite(r[item.id]) && !common(r[item.id] ?? null)).length;
  return { result, labels: candidates < SURVEY_MIN_ANSWERS && own.some((t) => !common(t.answer)) ? none : common };
}

/** The items whose closed answers may be shown, in the survey's order: those with a tally. */
const surveyShownItemIds = (items: readonly SurveyItemResult[]): string[] =>
  items.flatMap((r) => (r.tally === null ? [] : [r.itemId]));

/**
 * What may be shown of a closed survey (§16, §18), whoever reads it.
 * Under {@link SURVEY_MIN_ANSWERS} responses: the count, no item, no text.
 * Otherwise every answerable item with the responses that answer it, and
 * its tally when its base — a scale's points expressed, a choice's
 * respondents — reaches the minimum; a `text` item's list, like a comment,
 * is not held to its item's minimum. Every free text is listed, beside
 * its own item's closed answer only when no row could be found from it
 * (`readItem`): a tallied item, an answer at least the minimum of
 * responses gave, and the texts left without one hidden among at least
 * the minimum of rows. Answers are read in their one form, a choice's
 * options in the item's order.
 */
export function surveyResults(
  items: readonly SurveyItem[],
  responses: readonly SurveyResponse[],
  texts: readonly SurveyTextResult[],
): SurveyResults {
  if (responses.length < SURVEY_MIN_ANSWERS) return { responses: responses.length, items: [], texts: [] };
  const answerable = answerableItems(items);
  const byId = new Map(answerable.map((item) => [item.id, item]));
  const rows = canonicalResponses(answerable, responses);
  const notes = texts.map((t) => ({ ...t, answer: t.answer && canonicalAnswer(byId.get(t.itemId)!, t.answer) }));
  const readings = new Map(answerable.map((item) => [item.id, readItem(item, rows, notes)]));
  const position = new Map(answerable.map((item, n) => [item.id, n]));
  return {
    responses: responses.length,
    items: [...readings.values()].map((r) => r.result),
    texts: notes
      .map(({ id, itemId, text, answer, shown }) => ({ id, itemId, text, answer: readings.get(itemId)!.labels(answer) ? answer : null, shown }))
      .sort((a, b) => position.get(a.itemId)! - position.get(b.itemId)! || (a.id < b.id ? -1 : 1)),
  };
}

/** What the class sees (§21): the results, and the texts the setting and the teacher's marks show. */
export const surveyPresentation = (results: SurveyResults): SurveyResults => ({ ...results, texts: results.texts.filter((t) => t.shown) });

/**
 * How a tallied item's answer reads in a row (§18): as given, but for an
 * "Other" fewer than the minimum of responses chose — an "Other" label is
 * its author's, so a rarer marker would place the labels on their rows —,
 * which the row loses, reading as no answer when it had no option. Null
 * when the rows that then read as no answer would be fewer than the
 * minimum while some chose "Other" alone: the item's count of answers
 * would point at them, so the item leaves every row.
 */
function rowReading(result: SurveyItemResult, rows: readonly SurveyResponse[]): ((a: SurveyClosedAnswer) => SurveyClosedAnswer | null) | null {
  const { itemId, answered, tally } = result;
  if (tally?.type !== "choice" || tally.other === null || tally.other.count >= SURVEY_MIN_ANSWERS) return (a) => a;
  const otherOnly = rows.filter((r) => {
    const a = r[itemId];
    return a !== undefined && "options" in a && a.options.length === 0;
  }).length;
  if (otherOnly > 0 && rows.length - answered + otherOnly < SURVEY_MIN_ANSWERS) return null;
  return (a) => (!("options" in a) || !a.other ? a : a.options.length > 0 ? { options: a.options, other: false } : null);
}

/**
 * The responses an export holds (§17, §19), and the items they show: one
 * row per respondent, each with the canonical answers of the items
 * {@link surveyResults} tallies, as {@link rowReading} lets them read;
 * none when no item is left.
 */
export function surveyResponseRows(
  items: readonly SurveyItem[],
  results: SurveyResults,
  responses: readonly SurveyResponse[],
): { itemIds: string[]; rows: SurveyResponse[] } {
  const tallied = new Set(surveyShownItemIds(results.items));
  const rows = canonicalResponses(answerableItems(items).filter((i) => tallied.has(i.id)), responses);
  const readings = results.items.flatMap((r) => {
    const read = r.tally === null ? null : rowReading(r, rows);
    return read === null ? [] : [[r.itemId, read] as const];
  });
  if (readings.length === 0) return { itemIds: [], rows: [] };
  return {
    itemIds: readings.map(([id]) => id),
    rows: rows.map((r) =>
      Object.fromEntries(
        readings.flatMap(([id, read]) => {
          const answer = r[id] === undefined ? null : read(r[id]!);
          return answer === null ? [] : [[id, answer]];
        }),
      ),
    ),
  };
}
