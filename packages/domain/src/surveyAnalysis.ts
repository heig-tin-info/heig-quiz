/**
 * The rules of a closed survey's AI analysis (ADR-153 §22, decisions of
 * 2026-12-12): when a member of the staff may ask for it, and how a free
 * text is cut before it is sent. What is sent is the staff's results
 * ({@link surveyResults}); the API builds the request and measures it.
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

/** At most this many themes in the analysis. */
export const SURVEY_ANALYSIS_THEMES_MAX = 6;

/**
 * Whether a closed survey may be analysed, by what the staff's results
 * hold: `under_minimum` under {@link SURVEY_MIN_ANSWERS} responses (§16),
 * `too_few_texts` under {@link SURVEY_ANALYSIS_MIN_TEXTS} free texts. The
 * API adds `too_large` once it has measured the request.
 */
export type SurveyAnalysisOffer = "available" | "under_minimum" | "too_few_texts" | "too_large";

export function surveyAnalysisOffer(results: Pick<SurveyResults, "responses" | "texts">): Exclude<SurveyAnalysisOffer, "too_large"> {
  if (results.responses < SURVEY_MIN_ANSWERS) return "under_minimum";
  return results.texts.length < SURVEY_ANALYSIS_MIN_TEXTS ? "too_few_texts" : "available";
}

/** A free text as the model reads it: whole, or cut at {@link SURVEY_ANALYSIS_TEXT_MAX} with a visible mark. */
export function cutSurveyText(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= SURVEY_ANALYSIS_TEXT_MAX ? trimmed : `${trimmed.slice(0, SURVEY_ANALYSIS_TEXT_MAX).trimEnd()}${SURVEY_ANALYSIS_CUT}`;
}
