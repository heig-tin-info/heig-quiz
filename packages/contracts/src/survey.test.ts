import { describe, expect, it } from "vitest";

import { SURVEY_ANALYSIS_TEXT_LIMIT, SURVEY_LIMITS } from "@quiz/domain";

import {
  AssistantSurveyCreate,
  AssistantSurveyPatch,
  StudentSurveyCard,
  SurveyAnalysisEdit,
  SurveyAnalysisView,
  SurveyAnswersWrite,
  SurveyCreate,
  SurveyItems,
  SurveyPatch,
  SurveyResults,
  SurveySchedule,
  SurveyMoveBody,
  SurveyPresentation,
  SurveySynthesisShow,
  SurveySynthesisView,
  SurveyTextMark,
} from "./survey.js";

const scale = { id: "pace", type: "scale", prompt: "The pace", preset: "pace", comment: true, notApplicable: false, required: true };
const choice = {
  id: "topics",
  type: "choice",
  prompt: "Revisit",
  multiple: true,
  options: [{ id: "a", label: "Pointers" }],
  other: true,
  required: false,
};
const text = { id: "remarks", type: "text", prompt: "Anything else?", maxLength: 500, required: false };
const intro = { id: "hello", type: "intro", markdown: "Thank you" };

describe("a survey's items (ADR-153 §3)", () => {
  it("takes the four types of item", () => {
    expect(SurveyItems.parse([intro, scale, choice, text])).toHaveLength(4);
    const custom = { ...scale, id: "load", preset: "custom", labels: ["1", "2", "3", "4", "5"], reading: "centered" };
    expect(SurveyItems.safeParse([custom]).success).toBe(true);
  });

  it("refuses what the domain refuses across items, and a malformed item", () => {
    expect(SurveyItems.safeParse([scale, scale]).error?.issues[0]?.message).toBe("duplicate_item");
    const twice = { ...choice, options: [choice.options[0], choice.options[0]] };
    expect(SurveyItems.safeParse([twice]).error?.issues[0]?.message).toBe("duplicate_option");
    expect(SurveyItems.safeParse([{ ...scale, preset: "custom" }]).error?.issues[0]?.message).toBe("custom_labels");
    expect(SurveyItems.safeParse([{ ...scale, labels: ["1", "2", "3", "4", "5"] }]).error?.issues[0]?.message).toBe("preset_fixed");
    expect(SurveyItems.safeParse([{ ...scale, points: 7 }]).success).toBe(false);
    expect(SurveyItems.safeParse([{ ...scale, id: "a b" }]).success).toBe(false);
    expect(SurveyItems.safeParse([{ ...text, maxLength: SURVEY_LIMITS.text + 1 }]).success).toBe(false);
    expect(SurveyItems.safeParse([{ ...choice, options: [] }]).success).toBe(false);
    expect(SurveyItems.safeParse([{ ...intro, type: "matrix" }]).success).toBe(false);
  });
});

describe("the staff's bodies", () => {
  it("creates a draft from a title, everything else optional", () => {
    expect(SurveyCreate.parse({ title: "  Mid-term  " })).toEqual({ title: "Mid-term" });
    expect(SurveyCreate.safeParse({}).success).toBe(false);
    expect(SurveyCreate.safeParse({ title: "x", state: "open" }).success).toBe(false);
  });

  it("patches any field, dates cleared or set with an offset", () => {
    expect(SurveyPatch.parse({ closesAt: "2026-12-20T10:00:00+01:00", opensAt: null })).toEqual({
      closesAt: "2026-12-20T10:00:00+01:00",
      opensAt: null,
    });
    expect(SurveyPatch.safeParse({ closesAt: "tomorrow" }).success).toBe(false);
  });
});

describe("the student's answers", () => {
  it("takes a partial set, every field optional", () => {
    const answers = { pace: { point: 3, comment: "ok" }, topics: { options: ["a"], other: "x" }, remarks: {} };
    expect(SurveyAnswersWrite.parse({ answers })).toEqual({ answers });
  });

  it("refuses an unknown field, a point off the scale, an option twice, a malformed key", () => {
    expect(SurveyAnswersWrite.safeParse({ answers: { pace: { point: 6 } } }).success).toBe(false);
    expect(SurveyAnswersWrite.safeParse({ answers: { pace: { point: 2.5 } } }).success).toBe(false);
    expect(SurveyAnswersWrite.safeParse({ answers: { topics: { options: ["a", "a"] } } }).success).toBe(false);
    expect(SurveyAnswersWrite.safeParse({ answers: { pace: { grade: 6 } } }).success).toBe(false);
    expect(SurveyAnswersWrite.safeParse({ answers: { "a/b": {} } }).success).toBe(false);
  });

  it("lists no draft on a student's card", () => {
    const card = { id: "11111111-1111-4111-8111-111111111111", classroomId: "11111111-1111-4111-8111-111111111111", title: "t", opensAt: null, closesAt: null, sent: false, started: false };
    expect(StudentSurveyCard.safeParse({ ...card, state: "open" }).success).toBe(true);
    expect(StudentSurveyCard.safeParse({ ...card, state: "draft" }).success).toBe(false);
  });

  it("carries a standing, or null for a reader who is not told (§8), never a missing one", () => {
    const card = { id: "11111111-1111-4111-8111-111111111111", classroomId: "11111111-1111-4111-8111-111111111111", title: "t", opensAt: null, closesAt: null, state: "open" };
    expect(StudentSurveyCard.safeParse({ ...card, sent: null, started: null }).success).toBe(true);
    expect(StudentSurveyCard.safeParse({ ...card, sent: true, started: false }).success).toBe(true);
    expect(StudentSurveyCard.safeParse(card).success).toBe(false);
  });
});

describe("a closed survey's results (ADR-153 §16–§20)", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const results = {
    responses: 5,
    items: [
      { itemId: "pace", answered: 5, tally: { type: "scale", reading: "centered", points: [5, 0, 0, 0, 0].map((count) => ({ count, share: count / 5 })), notApplicable: 0 } },
      { itemId: "remarks", answered: 1, tally: null },
    ],
    texts: [{ id, itemId: "pace", text: "Too fast", answer: { point: 1 }, shown: false }],
  };

  it("parses what the domain decides, and strips any field it does not name", () => {
    expect(SurveyResults.parse({ ...results, texts: [{ ...results.texts[0], author: "x" }] })).toEqual(results);
  });

  it("refuses a scale without its five points, a closed answer of no known shape, a mark without its value", () => {
    const fourPoints = { ...results.items[0]!.tally, points: results.items[0]!.tally!.points.slice(1) };
    expect(SurveyResults.safeParse({ ...results, items: [{ ...results.items[0], tally: fourPoints }] }).success).toBe(false);
    expect(SurveyResults.safeParse({ ...results, texts: [{ ...results.texts[0], answer: { point: 1, comment: "x" } }] }).success).toBe(false);
    expect(SurveyTextMark.safeParse({}).success).toBe(false);
  });
});

describe("what a token writes (ADR-153 §25, amended 2026-12-12)", () => {
  const at = "2026-12-20T08:00:00.000Z";

  it("creates and edits without a date and without the comments setting all", () => {
    expect(AssistantSurveyCreate.safeParse({ title: "Week 5", items: [scale], comments: "picked" }).success).toBe(true);
    expect(AssistantSurveyCreate.safeParse({ title: "Week 5", comments: "all" }).success).toBe(false);
    expect(AssistantSurveyCreate.safeParse({ title: "Week 5", opensAt: at }).success).toBe(false);
    expect(AssistantSurveyPatch.safeParse({ title: "Week 6", updatedAt: at }).success).toBe(true);
    expect(AssistantSurveyPatch.safeParse({}).success).toBe(true);
    for (const extra of [{ closesAt: at }, { comments: "all" }, { updatedAt: "yesterday" }]) {
      expect(AssistantSurveyPatch.safeParse(extra).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it("schedules with both dates and the updatedAt it read; the web's moves send their base only", () => {
    expect(SurveySchedule.safeParse({ opensAt: at, closesAt: at, updatedAt: at }).success).toBe(true);
    expect(SurveySchedule.safeParse({ opensAt: at, closesAt: at }).success).toBe(false);
    expect(SurveyMoveBody.safeParse({}).success).toBe(true);
    expect(SurveyMoveBody.safeParse({ updatedAt: at }).success).toBe(true);
    expect(SurveyMoveBody.safeParse({ opensAt: at, closesAt: at, updatedAt: at }).success).toBe(false);
  });
});

describe("a survey's AI analysis (ADR-153 §22)", () => {
  const AT = "2026-12-12T10:00:00.000Z";

  it("reads the offer, the run, the failure and the text", () => {
    expect(SurveyAnalysisView.parse({ offer: "available", runningSince: null, failure: null, analysis: null })).toMatchObject({ offer: "available" });
    const done = { offer: "available", runningSince: null, failure: null, analysis: { text: "Pace\nMost found it right.", model: "m", generatedAt: AT, edited: true } };
    expect(SurveyAnalysisView.safeParse(done).success).toBe(true);
    expect(SurveyAnalysisView.safeParse({ ...done, offer: "maybe" }).success).toBe(false);
    // No model: the action is absent; the cap is the launch's refusal, never an offer.
    expect(SurveyAnalysisView.safeParse({ ...done, offer: "llm_off" }).success).toBe(true);
    expect(SurveyAnalysisView.safeParse({ ...done, offer: "too_large" }).success).toBe(false);
    expect(SurveyAnalysisView.safeParse({ ...done, failure: "tired" }).success).toBe(false);
  });

  it("takes an edit of plain text, trimmed, not empty, within its limit", () => {
    expect(SurveyAnalysisEdit.parse({ text: "  Pace  " })).toEqual({ text: "Pace" });
    expect(SurveyAnalysisEdit.safeParse({ text: "   " }).success).toBe(false);
    expect(SurveyAnalysisEdit.safeParse({ text: "x".repeat(SURVEY_ANALYSIS_TEXT_LIMIT + 1) }).success).toBe(false);
    expect(SurveyAnalysisEdit.safeParse({ text: "Pace", edited: true }).success).toBe(false);
  });
});

describe("the class synthesis (ADR-153 §22, 2026-12-13)", () => {
  const AT = "2026-12-13T10:00:00.000Z";

  it("reads the offer, the run, the approval, the withdrawal and the texts it does not cover", () => {
    const done = {
      offer: "available",
      runningSince: null,
      failure: null,
      synthesis: { text: "Pace\nMost found it right.", model: "m", generatedAt: AT, display: "off", uncovered: 0 },
    };
    expect(SurveySynthesisView.safeParse(done).success).toBe(true);
    expect(SurveySynthesisView.safeParse({ ...done, offer: "comments_never" }).success).toBe(true);
    expect(SurveySynthesisView.safeParse({ ...done, offer: "too_large" }).success).toBe(false);
    expect(SurveySynthesisView.safeParse({ ...done, synthesis: { ...done.synthesis, uncovered: -1 } }).success).toBe(false);
    expect(SurveySynthesisView.safeParse({ ...done, synthesis: { ...done.synthesis, display: "approved" } }).success).toBe(false);
  });

  it("is switched on or off, nothing else, and reaches the presentation by its text only", () => {
    expect(SurveySynthesisShow.safeParse({ shown: true }).success).toBe(true);
    expect(SurveySynthesisShow.safeParse({ shown: true, text: "x" }).success).toBe(false);
    const wall = SurveyPresentation.parse({ responses: 5, items: [], texts: [], synthesis: { text: "Pace", model: "m" } });
    expect(wall.synthesis).toEqual({ text: "Pace" });
    expect(SurveyPresentation.safeParse({ responses: 5, items: [], texts: [] }).success).toBe(false);
  });
});
