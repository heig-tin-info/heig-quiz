/*
 * The pure half of the student's answering screen (ADR-153 §4, §5): what
 * a click or a keystroke makes of one item's answer, and of the whole set.
 * Nothing is preselected and every answer can be cleared. No component,
 * so every rule is tested on its own. The rules of what an answer IS —
 * whether it answers its item, its one form at the close — are the
 * domain's (`surveyItemAnswered`, `canonicalAnswer`); this file only
 * shapes what the screen sends.
 */
import type { SurveyAnswerSet, SurveyItem } from "@quiz/contracts";
import { answerableItems, surveyItemAnswered, type SurveyItemAnswer } from "@quiz/domain";

type ChoiceItem = Extract<SurveyItem, { type: "choice" }>;
export type ScaleItem = Extract<SurveyItem, { type: "scale" }>;

/**
 * The answer without its fields that hold nothing: an empty comment or
 * text, no option. UI tidiness, not a rule: the server takes the empty
 * fields too and judges an answer by `surveyItemAnswered` alone; this only
 * keeps the saved set to what the student gave.
 */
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

/** The set with `id`'s answer replaced; an answer that holds nothing leaves it (UI tidiness, as `trimmed`). */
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

/**
 * Whether a scale's points are required as the student reads them: a
 * required item, unless "not applicable" already answers it (§4, §5).
 */
export const scaleRequired = (item: ScaleItem, answer: SurveyItemAnswer): boolean => item.required && answer.notApplicable !== true;

/**
 * What "Clear my answer" leaves of an item's answer, or null where the item
 * offers nothing to clear (§5): an answered scale loses its point or "not
 * applicable" and keeps its comment, which alone answers nothing; an
 * answered single choice is emptied, "Other" and its label with it.
 * Several answers are unticked one by one, a text by its own field.
 */
export function clearedAnswer(item: SurveyItem, answer: SurveyItemAnswer): SurveyItemAnswer | null {
  if (item.type === "text" || (item.type === "choice" && item.multiple) || !surveyItemAnswered(item, answer)) return null;
  return item.type === "scale" ? setNotApplicable(answer, false) : {};
}

/**
 * An option of a choice clicked. Single: it becomes the answer, "Other"
 * included in the one choice, and clicking it again clears it. Several:
 * it is added or removed, in the order clicked; the order means nothing,
 * and the close stores the domain's one form (`canonicalAnswer`).
 */
export function toggleOption(item: ChoiceItem, answer: SurveyItemAnswer, optionId: string): SurveyItemAnswer {
  const chosen = answer.options ?? [];
  const on = !chosen.includes(optionId);
  if (!item.multiple) {
    const { other: _other, options: _options, ...rest } = answer;
    return on ? { ...rest, options: [optionId] } : rest;
  }
  return { ...answer, options: on ? [...chosen, optionId] : chosen.filter((id) => id !== optionId) };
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

/**
 * One entry of the answering screen: an item on its own, or a run of
 * scales presented as one grid (ADR-153 §3, amended 2026-12-14).
 */
export type AnswerBlock = { kind: "item"; item: SurveyItem } | { kind: "grid"; items: ScaleItem[] };

/**
 * What a scale must share with its neighbours to sit in their grid, or
 * null when it never does: the preset, a custom scale's five labels, and
 * "not applicable". A comment needs room under its scale and a prompt of
 * several lines does not fit a row, so neither joins a grid. Required and
 * the reading may differ: neither is drawn in a column.
 */
function gridKey(item: SurveyItem): { item: ScaleItem; key: string } | null {
  if (item.type !== "scale" || item.comment || /[\r\n]/.test(item.prompt)) return null;
  return { item, key: JSON.stringify([item.preset, item.preset === "custom" ? (item.labels ?? []) : null, item.notApplicable]) };
}

/**
 * The items as the screen presents them: each maximal run of two or more
 * scales that follow each other and share a `gridKey` becomes one grid,
 * automatically; everything else, a scale alone included, stays an item.
 * Any other item breaks a run.
 */
export function answerBlocks(items: readonly SurveyItem[]): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  let run: ScaleItem[] = [];
  let runKey: string | null = null;
  const flush = () => {
    if (run.length > 1) blocks.push({ kind: "grid", items: run });
    else for (const item of run) blocks.push({ kind: "item", item });
    run = [];
    runKey = null;
  };
  for (const item of items) {
    const scale = gridKey(item);
    if (scale === null) {
      flush();
      blocks.push({ kind: "item", item });
      continue;
    }
    if (scale.key !== runKey) flush();
    run.push(scale.item);
    runKey = scale.key;
  }
  flush();
  return blocks;
}

type IntroItem = Extract<SurveyItem, { type: "intro" }>;

/**
 * One section of the answering screen: an intro, or none before the first
 * one, and the blocks up to the next intro, which share one card.
 */
export type AnswerSection = { intro: IntroItem | null; blocks: AnswerBlock[] };

/**
 * The items as sections (ADR-153 §4, amended 2026-12-14): every intro
 * starts one, and the run before the first intro is one too when it holds
 * anything. A section's blocks may be none (two intros in a row, or an
 * intro last): it is then its intro alone, with no card.
 */
export function answerSections(items: readonly SurveyItem[]): AnswerSection[] {
  const sections: AnswerSection[] = [];
  let current: AnswerSection = { intro: null, blocks: [] };
  for (const block of answerBlocks(items)) {
    if (block.kind === "item" && block.item.type === "intro") {
      if (current.intro !== null || current.blocks.length > 0) sections.push(current);
      current = { intro: block.item, blocks: [] };
    } else current.blocks.push(block);
  }
  if (current.intro !== null || current.blocks.length > 0) sections.push(current);
  return sections;
}
