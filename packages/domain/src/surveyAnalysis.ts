/**
 * The rules of a closed survey's AI texts (ADR-153 §22, decisions of
 * 2026-12-12 and 2026-12-13), of two kinds: the teacher's analysis
 * (`staff`), read from the staff's results, and the class synthesis
 * (`class`), read from what the presentation shows the class
 * ({@link surveyAnalysisReads}) and shown on it only once the staff
 * approve it and while every text it read is still shown
 * ({@link synthesisStands}). When each may be asked for, how a free text is
 * cut before it is sent, and every size they are held to; the API builds
 * the request and measures it against {@link SURVEY_ANALYSIS_MATERIAL_MAX}.
 *
 * Pure (invariant 8).
 */
import { SURVEY_MIN_ANSWERS, type SurveyCommentsName } from "./survey.js";
import { surveyPresentation, type SurveyResults } from "./surveyResults.js";

/** The two AI texts of a closed survey: the teacher's analysis, and the synthesis the class may be shown (§22). */
export const SURVEY_ANALYSIS_KINDS = ["staff", "class"] as const;
export type SurveyAnalysisKind = (typeof SURVEY_ANALYSIS_KINDS)[number];

/**
 * The results a kind is written from: the staff's for the analysis, the
 * presentation's for the class synthesis — the figures under §16 and the
 * texts shown to the class only, each beside its answer only where §18
 * shows it —, so that nothing the class is not shown reaches its prompt.
 */
export const surveyAnalysisReads = (results: SurveyResults, kind: SurveyAnalysisKind): SurveyResults =>
  kind === "class" ? surveyPresentation(results) : results;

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

/**
 * Whether a kind may be asked for. The analysis: {@link surveyAnalysisOffer}
 * of the staff's results. The class synthesis: never under the setting
 * `never` (`comments_never`: frozen at the opening, the class sees no
 * text), otherwise {@link surveyAnalysisOffer} of what the presentation
 * shows — five texts currently shown to the class.
 */
export const SURVEY_SYNTHESIS_OFFERS = [...SURVEY_ANALYSIS_OFFERS, "comments_never"] as const;
export type SurveySynthesisOffer = (typeof SURVEY_SYNTHESIS_OFFERS)[number];

export function surveyAnalysisOfferOf(kind: SurveyAnalysisKind, results: SurveyResults, comments: SurveyCommentsName): SurveySynthesisOffer {
  if (kind === "staff") return surveyAnalysisOffer(results);
  return comments === "never" ? "comments_never" : surveyAnalysisOffer(surveyAnalysisReads(results, "class"));
}

/**
 * Where a class synthesis stands with the presentation (§22, 2026-12-13):
 * `off` as written (every new one), `shown` once a member of the staff
 * shows it (their approval), `withdrawn` for good once a text it read is
 * hidden — only a new synthesis comes back. One value, so no fourth state.
 */
export const SURVEY_SYNTHESIS_DISPLAYS = ["off", "shown", "withdrawn"] as const;
export type SurveySynthesisDisplay = (typeof SURVEY_SYNTHESIS_DISPLAYS)[number];

/**
 * Whether a class synthesis reaches the presentation (§22, decision 3 of
 * 2026-12-13): `shown`, and every text it read still shown. A text hidden
 * since withdraws it for good (the stored value); this check holds on its
 * own as well, on the server, at every read.
 */
export function synthesisStands(
  synthesis: { display: SurveySynthesisDisplay | null; textIds: readonly string[] },
  shownTextIds: ReadonlySet<string>,
): boolean {
  return synthesis.display === "shown" && synthesis.textIds.every((id) => shownTextIds.has(id));
}

/** A free text as the model reads it: whole, or cut at {@link SURVEY_ANALYSIS_TEXT_MAX} with a visible mark. */
export function cutSurveyText(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= SURVEY_ANALYSIS_TEXT_MAX ? trimmed : `${trimmed.slice(0, SURVEY_ANALYSIS_TEXT_MAX).trimEnd()}${SURVEY_ANALYSIS_CUT}`;
}
