/*
 * The pure half of a closed survey's results screens (ADR-153 §16–§21):
 * the results of `GET /surveys/:id/results` (or `…/presentation`) beside
 * the items they belong to, and the arithmetic of drawing them — whole
 * percentages, the span of a diverging bar, the words of a text's own
 * answer. Nothing here computes a figure the server did not send: every
 * count is the server's, and a text keeps the order and the answer the
 * server gave it (§18).
 */
import type { SurveyClosedAnswer, SurveyComments, SurveyItem, SurveyResults } from "@quiz/contracts";
import { answerableItems, SURVEY_MIN_ANSWERS } from "@quiz/domain";

import type { TFunction } from "../i18n";
import { scaleLabels } from "./model";

export type SurveyAnswerable = Exclude<SurveyItem, { type: "intro" }>;
export type SurveyItemResult = SurveyResults["items"][number];
export type SurveyTextResult = SurveyResults["texts"][number];

/** One answerable item and what the server shows of it: its result, its texts in the server's order. */
export interface ItemResults {
  item: SurveyAnswerable;
  /** "Question n", its number among the survey's questions. */
  number: number;
  result: SurveyItemResult;
  texts: SurveyTextResult[];
}

/**
 * What the screen draws of a closed survey's results: nothing but a count
 * under the minimum (`under`, §16), no question at all (`empty`), or one
 * entry per answerable item the results list, in the survey's order.
 */
export type ResultsView =
  | { kind: "nobody" }
  | { kind: "under"; responses: number }
  | { kind: "empty"; responses: number }
  | { kind: "items"; responses: number; items: ItemResults[] };

/**
 * The results beside their items. The server lists the answerable items in
 * the survey's order and the texts by item (§18): an item is paired with
 * its result by id, and its texts are those the server put under it, in
 * the order it gave them. An item the results do not list is not drawn.
 */
export function resultsView(items: readonly SurveyItem[], results: SurveyResults): ResultsView {
  const { responses } = results;
  if (responses === 0) return { kind: "nobody" };
  if (responses < SURVEY_MIN_ANSWERS) return { kind: "under", responses };
  const answerable = answerableItems(items);
  const number = new Map(answerable.map((item, n) => [item.id, n + 1]));
  const byId = new Map(answerable.map((item) => [item.id, item]));
  const paired = results.items.flatMap((result): ItemResults[] => {
    const item = byId.get(result.itemId);
    if (!item) return [];
    return [{ item, number: number.get(item.id)!, result, texts: results.texts.filter((x) => x.itemId === item.id) }];
  });
  return paired.length === 0 ? { kind: "empty", responses } : { kind: "items", responses, items: paired };
}

/**
 * Whole percentages of `counts` over their sum that add up to 100 (the
 * largest remainder): five points read as a whole, never 99 % nor 101 %.
 */
export function wholePercents(counts: readonly number[]): number[] {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return counts.map(() => 0);
  const raw = counts.map((c) => (c / total) * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - floors[i]!, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    floors[i]! += 1;
    left -= 1;
  }
  return floors;
}

/**
 * Where a diverging bar sits on its track, in percent (`mockups/survey-scale.html`):
 * the middle point is split in two across the axis at 50 %, the negative
 * points to its left, the positive ones to its right. Each half of the
 * track reads up to the next quarter above the larger side (at least half,
 * as the sides add up to one), so a bar fills the room it has.
 */
export function divergingSpan(shares: readonly number[]): { start: number; width: number } {
  const [s1 = 0, s2 = 0, s3 = 0, s4 = 0, s5 = 0] = shares;
  const left = s1 + s2 + s3 / 2;
  const right = s4 + s5 + s3 / 2;
  const reach = Math.min(1, Math.ceil(Math.max(left, right) * 4) / 4);
  return { start: 50 - (left / reach) * 50, width: ((left + right) / reach) * 50 };
}

/** The three readings under a scale: its low end (points 1 and 2), its middle, its high end (4 and 5), in whole percent. */
export function scaleThirds(percents: readonly number[]): [number, number, number] {
  const [p1 = 0, p2 = 0, p3 = 0, p4 = 0, p5 = 0] = percents;
  return [p1 + p2, p3, p4 + p5];
}

/** A text's own answer in words (§18): a point's label, "Not applicable", or a choice's options then "Other". */
export function answerWords(item: SurveyAnswerable, answer: SurveyClosedAnswer, t: TFunction): string {
  if ("point" in answer) return item.type === "scale" ? (scaleLabels(item, t)[answer.point - 1] ?? "") : String(answer.point);
  if ("notApplicable" in answer) return t("survey.scale.notApplicable");
  const options = item.type === "choice" ? item.options.filter((o) => answer.options.includes(o.id)).map((o) => o.label) : [];
  return [...options, ...(answer.other ? [t("survey.choice.other")] : [])].join(", ");
}

/** What a text is, by its item's type: a scale's comment, a choice's "Other" label, a free text's answer. */
export const textsHeading = (item: SurveyAnswerable): "survey.results.comments" | "survey.results.others" | "survey.results.texts" =>
  item.type === "scale" ? "survey.results.comments" : item.type === "choice" ? "survey.results.others" : "survey.results.texts";

/** Whether the staff may mark a text shown or hidden (§20): under `picked` and `all`; under `never` the class sees none. */
export const marksTexts = (comments: SurveyComments): boolean => comments !== "never";
