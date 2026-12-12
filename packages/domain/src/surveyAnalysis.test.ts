import { describe, expect, it } from "vitest";

import { SURVEY_MIN_ANSWERS } from "./survey.js";
import {
  cutSurveyText,
  SURVEY_ANALYSIS_CUT,
  SURVEY_ANALYSIS_MIN_TEXTS,
  SURVEY_ANALYSIS_TEXT_MAX,
  surveyAnalysisOffer,
} from "./surveyAnalysis.js";

const texts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, itemId: "pace", text: `text ${i}`, answer: null, shown: false }));

describe("surveyAnalysisOffer (ADR-153 §22)", () => {
  it("needs the minimum of responses, then five free texts", () => {
    expect(surveyAnalysisOffer({ responses: SURVEY_MIN_ANSWERS - 1, texts: [] })).toBe("under_minimum");
    expect(surveyAnalysisOffer({ responses: SURVEY_MIN_ANSWERS, texts: texts(SURVEY_ANALYSIS_MIN_TEXTS - 1) })).toBe("too_few_texts");
    expect(surveyAnalysisOffer({ responses: SURVEY_MIN_ANSWERS, texts: texts(SURVEY_ANALYSIS_MIN_TEXTS) })).toBe("available");
  });
});

describe("cutSurveyText", () => {
  it("keeps a text whole up to the limit, trimmed", () => {
    const at = "a".repeat(SURVEY_ANALYSIS_TEXT_MAX);
    expect(cutSurveyText(`  ${at}  `)).toBe(at);
  });

  it("cuts a longer one with a visible mark, never silently", () => {
    const cut = cutSurveyText("b".repeat(SURVEY_ANALYSIS_TEXT_MAX + 10));
    expect(cut.endsWith(SURVEY_ANALYSIS_CUT)).toBe(true);
    expect(cut.length).toBe(SURVEY_ANALYSIS_TEXT_MAX + SURVEY_ANALYSIS_CUT.length);
  });
});
