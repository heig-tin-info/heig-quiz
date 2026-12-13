import { describe, expect, it } from "vitest";

import { SURVEY_MIN_ANSWERS } from "./survey.js";
import {
  cutSurveyText,
  SURVEY_ANALYSIS_CUT,
  SURVEY_ANALYSIS_HEADING_MAX,
  SURVEY_ANALYSIS_MIN_TEXTS,
  SURVEY_ANALYSIS_PARAGRAPH_MAX,
  SURVEY_ANALYSIS_TEXT_LIMIT,
  SURVEY_ANALYSIS_TEXT_MAX,
  SURVEY_ANALYSIS_THEMES_MAX,
  surveyAnalysisOffer,
  surveyAnalysisReads,
  surveyAnalysisOfferOf,
  synthesisStands,
} from "./surveyAnalysis.js";

const texts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, itemId: "pace", text: `text ${i}`, answer: null, shown: false }));

describe("surveyAnalysisOffer (ADR-153 §22)", () => {
  it("needs the minimum of responses, then five free texts", () => {
    expect(surveyAnalysisOffer({ responses: SURVEY_MIN_ANSWERS - 1, texts: [] })).toBe("under_minimum");
    expect(surveyAnalysisOffer({ responses: SURVEY_MIN_ANSWERS, texts: texts(SURVEY_ANALYSIS_MIN_TEXTS - 1) })).toBe("too_few_texts");
    expect(surveyAnalysisOffer({ responses: SURVEY_MIN_ANSWERS, texts: texts(SURVEY_ANALYSIS_MIN_TEXTS) })).toBe("available");
  });
});

describe("the class synthesis (ADR-153 §22, 2026-12-13)", () => {
  const results = (shown: number, hidden: number) => ({
    responses: SURVEY_MIN_ANSWERS,
    items: [],
    texts: [...texts(shown).map((t) => ({ ...t, shown: true })), ...texts(hidden).map((t) => ({ ...t, id: `h${t.id}` }))],
  });

  it("reads what the presentation shows: the shown texts only", () => {
    expect(surveyAnalysisReads(results(2, 3), "class").texts.map((t) => t.id)).toEqual(["t0", "t1"]);
    expect(surveyAnalysisReads(results(2, 3), "staff").texts).toHaveLength(5);
  });

  it("is offered from five texts shown, never under the setting never; the analysis from five texts at all", () => {
    expect(surveyAnalysisOfferOf("class", results(SURVEY_ANALYSIS_MIN_TEXTS, 0), "never")).toBe("comments_never");
    expect(surveyAnalysisOfferOf("class", results(SURVEY_ANALYSIS_MIN_TEXTS - 1, 9), "picked")).toBe("too_few_texts");
    expect(surveyAnalysisOfferOf("staff", results(SURVEY_ANALYSIS_MIN_TEXTS - 1, 9), "never")).toBe("available");
    expect(surveyAnalysisOfferOf("class", results(SURVEY_ANALYSIS_MIN_TEXTS, 0), "all")).toBe("available");
    expect(surveyAnalysisOfferOf("class", { responses: SURVEY_MIN_ANSWERS - 1, items: [], texts: [] }, "all")).toBe("under_minimum");
  });

  it("stands shown, every text it read still shown; never off nor withdrawn", () => {
    const read = { display: "shown" as const, textIds: ["a", "b"] };
    expect(synthesisStands(read, new Set(["a", "b", "c"]))).toBe(true);
    expect(synthesisStands({ ...read, display: "off" }, new Set(["a", "b"]))).toBe(false);
    expect(synthesisStands({ ...read, display: "withdrawn" }, new Set(["a", "b"]))).toBe(false);
    expect(synthesisStands({ ...read, display: null }, new Set(["a", "b"]))).toBe(false);
    expect(synthesisStands(read, new Set(["a"]))).toBe(false);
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

describe("SURVEY_ANALYSIS_TEXT_LIMIT", () => {
  it("leaves an edit the room of the longest analysis the model may write", () => {
    const theme = `${"h".repeat(SURVEY_ANALYSIS_HEADING_MAX)}\n${"p".repeat(SURVEY_ANALYSIS_PARAGRAPH_MAX)}`;
    const longest = Array.from({ length: SURVEY_ANALYSIS_THEMES_MAX }, () => theme).join("\n\n");
    expect(longest.length).toBeLessThanOrEqual(SURVEY_ANALYSIS_TEXT_LIMIT);
  });
});
