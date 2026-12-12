/*
 * The pure half of the student's answering screen (ADR-153 §4, §5): what
 * a click or a keystroke makes of one item's answer, and of the whole set.
 * Nothing is preselected and every answer can be cleared, so an answer
 * that holds nothing leaves the set: what the server stores is what the
 * student gave, never an empty shell. No component, so every rule is
 * tested on its own.
 */
import type { SurveyAnswerSet, SurveyItem } from "@quiz/contracts";
import { answerableItems, surveyItemAnswered, type SurveyItemAnswer } from "@quiz/domain";

type ChoiceItem = Extract<SurveyItem, { type: "choice" }>;

/** The answer without its fields that hold nothing: an empty comment or text, no option. */
function trimmed(answer: SurveyItemAnswer): SurveyItemAnswer {
  const out: SurveyItemAnswer = {};
  if (answer.point !== undefined) out.point = answer.point;
  if (answer.notApplicable) out.notApplicable = true;
  if (answer.comment !== undefined && answer.comment !== "") out.comment = answer.comment;
  if (answer.options !== undefined && answer.options.length > 0) out.options = answer.options;
  // "Other" chosen is an answer even before its label is written (`surveyItemAnswered`).
  if (answer.other !== undefined) out.other = answer.other;
  if (answer.text !== undefined && answer.text !== "") out.text = answer.text;
  return out;
}

/** The set with `id`'s answer replaced; an answer that holds nothing leaves it. */
export function withAnswer(set: SurveyAnswerSet, id: string, answer: SurveyItemAnswer): SurveyAnswerSet {
  const next = { ...set };
  const kept = trimmed(answer);
  if (Object.keys(kept).length === 0) delete next[id];
  else next[id] = kept;
  return next;
}

/** A point of the scale chosen: "not applicable" goes, the comment stays. */
export const pickPoint = (answer: SurveyItemAnswer, point: number): SurveyItemAnswer => {
  const { notApplicable: _na, ...rest } = answer;
  return { ...rest, point };
};

/** "Not applicable" ticked or not: ticked, it replaces the point (a missing value, never a midpoint, §4). */
export const setNotApplicable = (answer: SurveyItemAnswer, on: boolean): SurveyItemAnswer => {
  const { point: _point, notApplicable: _na, ...rest } = answer;
  return on ? { ...rest, notApplicable: true } : rest;
};

/** "Clear my answer": the point or "not applicable" goes; a comment is kept, a comment alone answers nothing (§5). */
export const clearScale = (answer: SurveyItemAnswer): SurveyItemAnswer => setNotApplicable(answer, false);

/**
 * An option of a choice clicked. Single: it becomes the answer, "Other"
 * included in the one choice, and clicking it again clears it. Several:
 * it is added or removed, in the item's order (the server stores it so).
 */
export function toggleOption(item: ChoiceItem, answer: SurveyItemAnswer, optionId: string): SurveyItemAnswer {
  const chosen = answer.options ?? [];
  const on = !chosen.includes(optionId);
  if (!item.multiple) {
    const { other: _other, options: _options, ...rest } = answer;
    return on ? { ...rest, options: [optionId] } : rest;
  }
  const next = on ? [...chosen, optionId] : chosen.filter((id) => id !== optionId);
  return { ...answer, options: item.options.map((o) => o.id).filter((id) => next.includes(id)) };
}

/** "Other" chosen or not: single, it replaces the options; its label is kept while it stays chosen. */
export function toggleOther(item: ChoiceItem, answer: SurveyItemAnswer, on: boolean): SurveyItemAnswer {
  const { other: _other, ...rest } = answer;
  if (!on) return rest;
  const base = item.multiple ? rest : { ...rest, options: [] };
  return { ...base, other: answer.other ?? "" };
}

/** How many of the items that ask something have an answer, out of how many. */
export function answeredCount(items: readonly SurveyItem[], set: SurveyAnswerSet): { answered: number; of: number } {
  const asked = answerableItems(items);
  return { answered: asked.filter((i) => surveyItemAnswered(i, set[i.id])).length, of: asked.length };
}

/** The DOM id of an item's card: where a refused send puts the reader. */
export const itemDomId = (itemId: string) => `survey-item-${itemId}`;
