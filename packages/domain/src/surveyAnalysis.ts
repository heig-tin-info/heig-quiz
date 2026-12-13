/**
 * The rules of a closed survey's AI analysis (ADR-153 §22, decisions of
 * 2026-12-12): when a member of the staff may ask for it, how a free text
 * is cut before it is sent, and every size it is held to. What is sent is
 * the staff's results ({@link surveyResults}); the API builds the request
 * and measures it against {@link SURVEY_ANALYSIS_MATERIAL_MAX}.
 *
 * Pure (invariant 8).
 */
import { SURVEY_MIN_ANSWERS } from "./survey.js";
import type { SurveyResults } from "./surveyResults.js";

/** The free texts a survey needs before it is analysed (§22): comments, "Other" labels and text answers together. */
export const SURVEY_ANALYSIS_MIN_TEXTS = 5;

/** A free text longer than this is cut, with {@link SURVEY_ANALYSIS_CUT} at its end: never dropped. */
export const SURVEY_ANALYSIS_TEXT_MAX = 1_500;

/** What ends a text that was cut: the model, and the teacher reading the request, see it was. */
export const SURVEY_ANALYSIS_CUT = " [… cut]";

/**
 * The most characters the model reads of one survey: the results, the
 * items' wording and the texts, as rendered. Past it the analysis is
 * refused with its reason (`analysis_too_large`), never sampled.
 */
export const SURVEY_ANALYSIS_MATERIAL_MAX = 120_000;

/** At most this many themes in the analysis. */
export const SURVEY_ANALYSIS_THEMES_MAX = 6;
/** A theme's heading: a few words. */
export const SURVEY_ANALYSIS_HEADING_MAX = 120;
/** A theme's paragraph. */
export const SURVEY_ANALYSIS_PARAGRAPH_MAX = 1_500;

/**
 * The longest analysis the staff may save: what the model may write at
 * most — every theme's heading and paragraph, a line break between them
 * and a blank line between themes —, so that an edit never has less room
 * than the text it edits.
 */
export const SURVEY_ANALYSIS_TEXT_LIMIT = SURVEY_ANALYSIS_THEMES_MAX * (SURVEY_ANALYSIS_HEADING_MAX + SURVEY_ANALYSIS_PARAGRAPH_MAX + 3);

/**
 * Whether a closed survey may be analysed, by what the staff's results
 * hold: `under_minimum` under {@link SURVEY_MIN_ANSWERS} responses (§16),
 * `too_few_texts` under {@link SURVEY_ANALYSIS_MIN_TEXTS} free texts. The
 * size is measured at the launch, not here.
 */
export const SURVEY_ANALYSIS_OFFERS = ["available", "under_minimum", "too_few_texts"] as const;
export type SurveyAnalysisOffer = (typeof SURVEY_ANALYSIS_OFFERS)[number];

export function surveyAnalysisOffer(results: Pick<SurveyResults, "responses" | "texts">): SurveyAnalysisOffer {
  if (results.responses < SURVEY_MIN_ANSWERS) return "under_minimum";
  return results.texts.length < SURVEY_ANALYSIS_MIN_TEXTS ? "too_few_texts" : "available";
}

/** A free text as the model reads it: whole, or cut at {@link SURVEY_ANALYSIS_TEXT_MAX} with a visible mark. */
export function cutSurveyText(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= SURVEY_ANALYSIS_TEXT_MAX ? trimmed : `${trimmed.slice(0, SURVEY_ANALYSIS_TEXT_MAX).trimEnd()}${SURVEY_ANALYSIS_CUT}`;
}
