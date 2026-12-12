import { describe, expect, it } from "vitest";

import {
  detachSurveyAnswers,
  hasAnswerableItem,
  missingRequiredItems,
  SCALE_POINTS,
  scaleReading,
  SURVEY_LIMITS,
  SURVEY_MIN_ANSWERS,
  surveyAnswerProblem,
  surveyAnswerSetProblems,
  surveyDatesRefusal,
  surveyFieldFrozen,
  surveyItemAnswered,
  surveyItemsProblem,
  type SurveyAnswerSet,
  type SurveyChoiceItem,
  type SurveyItem,
  type SurveyScaleItem,
  type SurveyTextItem,
} from "./survey.js";

const scale = (over: Partial<SurveyScaleItem> = {}): SurveyScaleItem => ({
  id: "pace",
  type: "scale",
  prompt: "The pace of the course",
  preset: "pace",
  comment: true,
  notApplicable: true,
  required: false,
  ...over,
});

const choice = (over: Partial<SurveyChoiceItem> = {}): SurveyChoiceItem => ({
  id: "topics",
  type: "choice",
  prompt: "What to revisit",
  multiple: false,
  options: [
    { id: "a", label: "Pointers" },
    { id: "b", label: "Recursion" },
  ],
  other: true,
  required: false,
  ...over,
});

const text = (over: Partial<SurveyTextItem> = {}): SurveyTextItem => ({
  id: "remarks",
  type: "text",
  prompt: "Anything else?",
  maxLength: 20,
  required: false,
  ...over,
});

const intro: SurveyItem = { id: "hello", type: "intro", markdown: "# Thank you" };

const ITEMS: SurveyItem[] = [intro, scale(), choice(), text()];

describe("the items", () => {
  it("reads a preset's reading, and a custom scale's own, diverging by default", () => {
    expect(scaleReading(scale())).toBe("centered");
    expect(scaleReading(scale({ preset: "satisfaction" }))).toBe("diverging");
    const labels = ["1", "2", "3", "4", "5"];
    expect(scaleReading(scale({ preset: "custom", labels }))).toBe("diverging");
    expect(scaleReading(scale({ preset: "custom", labels, reading: "centered" }))).toBe("centered");
  });

  it("accepts a valid list, and names the first rule a list breaks", () => {
    expect(surveyItemsProblem(ITEMS)).toBeNull();
    expect(surveyItemsProblem([scale(), scale()])).toBe("duplicate_item");
    expect(surveyItemsProblem([choice({ options: [{ id: "a", label: "x" }, { id: "a", label: "y" }] })])).toBe("duplicate_option");
    expect(surveyItemsProblem([scale({ preset: "custom" })])).toBe("custom_labels");
    expect(surveyItemsProblem([scale({ preset: "custom", labels: ["1", "2"] })])).toBe("custom_labels");
    expect(surveyItemsProblem([scale({ labels: ["1", "2", "3", "4", "5"] })])).toBe("preset_fixed");
    expect(surveyItemsProblem([scale({ reading: "diverging" })])).toBe("preset_fixed");
  });

  it("asks something only when an item is not an intro", () => {
    expect(hasAnswerableItem([intro])).toBe(false);
    expect(hasAnswerableItem([intro, text()])).toBe(true);
    expect(SCALE_POINTS).toBe(5);
    expect(SURVEY_MIN_ANSWERS).toBe(5);
  });
});

describe("one answer against its item", () => {
  it("takes what the item offers", () => {
    expect(surveyAnswerProblem(scale(), { point: 1, comment: "ok" })).toBeNull();
    expect(surveyAnswerProblem(scale(), { point: SCALE_POINTS })).toBeNull();
    expect(surveyAnswerProblem(scale(), { notApplicable: true })).toBeNull();
    expect(surveyAnswerProblem(scale(), { notApplicable: false, point: 3 })).toBeNull();
    expect(surveyAnswerProblem(scale(), { comment: "alone" })).toBeNull();
    expect(surveyAnswerProblem(scale(), {})).toBeNull();
    expect(surveyAnswerProblem(choice(), { options: ["a"] })).toBeNull();
    expect(surveyAnswerProblem(choice(), { other: "Linked lists" })).toBeNull();
    expect(surveyAnswerProblem(choice({ multiple: true }), { options: ["a", "b"], other: "x" })).toBeNull();
    expect(surveyAnswerProblem(text(), { text: "fine" })).toBeNull();
  });

  it("refuses a field of another type of item, or of the wrong type", () => {
    expect(surveyAnswerProblem(scale(), { options: ["a"] })).toBe("wrong_shape");
    expect(surveyAnswerProblem(choice(), { point: 2 })).toBe("wrong_shape");
    expect(surveyAnswerProblem(text(), { comment: "x" })).toBe("wrong_shape");
    expect(surveyAnswerProblem(intro, {})).toBeNull();
    expect(surveyAnswerProblem(intro, { text: "x" })).toBe("wrong_shape");
    expect(surveyAnswerProblem(scale(), { point: 2.5 })).toBe("wrong_shape");
    expect(surveyAnswerProblem(scale(), { point: "2" } as never)).toBe("wrong_shape");
    expect(surveyAnswerProblem(choice(), { options: ["a", "a"] })).toBe("wrong_shape");
    expect(surveyAnswerProblem(choice(), { options: "a" } as never)).toBe("wrong_shape");
    expect(surveyAnswerProblem(scale(), { colour: "red" } as never)).toBe("wrong_shape");
  });

  it("refuses a scale's point out of range, and what the scale does not offer", () => {
    expect(surveyAnswerProblem(scale(), { point: 0 })).toBe("point_out_of_range");
    expect(surveyAnswerProblem(scale(), { point: SCALE_POINTS + 1 })).toBe("point_out_of_range");
    expect(surveyAnswerProblem(scale({ notApplicable: false }), { notApplicable: true })).toBe("not_applicable_not_offered");
    expect(surveyAnswerProblem(scale(), { point: 3, notApplicable: true })).toBe("point_and_not_applicable");
    expect(surveyAnswerProblem(scale({ comment: false }), { point: 3, comment: "x" })).toBe("comment_not_offered");
    expect(surveyAnswerProblem(scale(), { comment: "x".repeat(SURVEY_LIMITS.comment + 1) })).toBe("comment_too_long");
  });

  it("refuses a choice's unknown option, two options of a single choice, an Other not offered", () => {
    expect(surveyAnswerProblem(choice(), { options: ["z"] })).toBe("unknown_option");
    expect(surveyAnswerProblem(choice(), { options: ["a", "b"] })).toBe("too_many_options");
    expect(surveyAnswerProblem(choice(), { options: ["a"], other: "x" })).toBe("too_many_options");
    expect(surveyAnswerProblem(choice({ other: false }), { other: "x" })).toBe("other_not_offered");
    expect(surveyAnswerProblem(choice(), { other: "x".repeat(SURVEY_LIMITS.other + 1) })).toBe("other_too_long");
  });

  it("refuses a text over its item's cap", () => {
    expect(surveyAnswerProblem(text(), { text: "x".repeat(20) })).toBeNull();
    expect(surveyAnswerProblem(text(), { text: "x".repeat(21) })).toBe("text_too_long");
  });
});

describe("an answer set", () => {
  it("lists every problem, an unknown item included", () => {
    expect(surveyAnswerSetProblems(ITEMS, { pace: { point: 3 }, topics: { options: ["a"] } })).toEqual([]);
    expect(surveyAnswerSetProblems(ITEMS, { pace: { point: 9 }, ghost: { point: 1 }, remarks: { text: "fine" } })).toEqual([
      { itemId: "pace", code: "point_out_of_range" },
      { itemId: "ghost", code: "unknown_item" },
    ]);
  });

  it("counts a comment alone as no answer to its scale (§5)", () => {
    expect(surveyItemAnswered(scale(), { comment: "only words" })).toBe(false);
    expect(surveyItemAnswered(scale(), { point: 2 })).toBe(true);
    expect(surveyItemAnswered(scale(), { notApplicable: true })).toBe(true);
    expect(surveyItemAnswered(scale(), { notApplicable: false })).toBe(false);
    expect(surveyItemAnswered(choice(), { options: [] })).toBe(false);
    expect(surveyItemAnswered(choice(), { other: "" })).toBe(true);
    expect(surveyItemAnswered(text(), { text: "   " })).toBe(false);
    expect(surveyItemAnswered(text(), undefined)).toBe(false);
    expect(surveyItemAnswered(intro, {})).toBe(false);
  });

  it("names the required items left unanswered, in the survey's order", () => {
    const items = [intro, scale({ required: true }), choice({ required: true }), text({ required: true })];
    expect(missingRequiredItems(items, {})).toEqual(["pace", "topics", "remarks"]);
    expect(missingRequiredItems(items, { pace: { comment: "x" }, topics: { options: ["a"] } })).toEqual(["pace", "remarks"]);
    expect(missingRequiredItems(items, { pace: { notApplicable: true }, topics: { other: "x" }, remarks: { text: "y" } })).toEqual([]);
    expect(missingRequiredItems(ITEMS, {})).toEqual([]);
  });
});

describe("the life cycle", () => {
  const now = new Date("2026-12-12T10:00:00Z");
  const later = new Date("2026-12-13T10:00:00Z");
  const latest = new Date("2026-12-20T10:00:00Z");

  it("freezes everything but the close date at the opening, and everything at the close (§7, §9)", () => {
    for (const field of ["title", "items", "comments", "opensAt", "closesAt"] as const) {
      expect(surveyFieldFrozen("draft", field)).toBe(false);
      expect(surveyFieldFrozen("scheduled", field)).toBe(false);
      expect(surveyFieldFrozen("open", field)).toBe(field !== "closesAt");
      expect(surveyFieldFrozen("closed", field)).toBe(true);
    }
  });

  it("lets a draft hold any dates", () => {
    expect(surveyDatesRefusal("draft", { opensAt: null, closesAt: null }, now)).toBeNull();
    expect(surveyDatesRefusal("draft", { opensAt: now, closesAt: now }, latest)).toBeNull();
  });

  it("schedules an opening ahead, and a close after it", () => {
    expect(surveyDatesRefusal("scheduled", { opensAt: later, closesAt: latest }, now)).toBeNull();
    expect(surveyDatesRefusal("scheduled", { opensAt: null, closesAt: latest }, now)).toBe("dates_required");
    expect(surveyDatesRefusal("scheduled", { opensAt: later, closesAt: null }, now)).toBe("dates_required");
    expect(surveyDatesRefusal("scheduled", { opensAt: now, closesAt: latest }, now)).toBe("opens_past");
    expect(surveyDatesRefusal("scheduled", { opensAt: later, closesAt: later }, now)).toBe("closes_before_opens");
  });

  it("keeps an open survey's close date ahead and mandatory", () => {
    expect(surveyDatesRefusal("open", { opensAt: null, closesAt: later }, now)).toBeNull();
    expect(surveyDatesRefusal("open", { opensAt: null, closesAt: null }, now)).toBe("dates_required");
    expect(surveyDatesRefusal("open", { opensAt: null, closesAt: now }, now)).toBe("closes_past");
  });
});

describe("the detachment (§13, §17, §18)", () => {
  /** Fisher-Yates with every draw at the top keeps the order: what the canonical order is. */
  const identity = () => 0.999_999;
  /** Every draw at 0: the first row goes last, the others move up one place. */
  const rotate = () => 0;

  const items: SurveyItem[] = [
    intro,
    scale({ id: "q1" }),
    choice({ id: "q2", multiple: true }),
    text({ id: "q3", maxLength: 100 }),
  ];
  const sets: SurveyAnswerSet[] = [
    { q1: { point: 1, comment: "  comment one " }, q2: { options: ["a"], other: "other one" }, q3: { text: "text one" } },
    { q1: { notApplicable: true }, q2: { options: ["b"] } },
    { q1: { comment: "a comment without a point" }, q3: { text: "   " } },
    { q2: { options: [] } },
  ];

  it("keeps closed answers only in a response, Other as a bare marker, never a free text", () => {
    const { responses } = detachSurveyAnswers(items, sets, identity);
    expect(responses).toHaveLength(sets.length);
    expect(responses).toContainEqual({ q1: { point: 1 }, q2: { options: ["a"], other: true } });
    expect(responses).toContainEqual({ q1: { notApplicable: true }, q2: { options: ["b"], other: false } });
    // A comment alone answers nothing, and an empty set still counts as a respondent.
    expect(responses.filter((r) => Object.keys(r).length === 0)).toHaveLength(2);
    const serialized = JSON.stringify(responses);
    for (const words of ["comment", "other one", "text one"]) expect(serialized).not.toContain(words);
  });

  it("keeps each free text, trimmed, with its own item's closed answer only", () => {
    const { texts } = detachSurveyAnswers(items, sets, identity);
    expect(texts).toHaveLength(4);
    expect(texts).toContainEqual({ itemId: "q1", text: "comment one", answer: { point: 1 } });
    expect(texts).toContainEqual({ itemId: "q2", text: "other one", answer: { options: ["a"], other: true } });
    expect(texts).toContainEqual({ itemId: "q3", text: "text one", answer: null });
    expect(texts).toContainEqual({ itemId: "q1", text: "a comment without a point", answer: null });
    for (const row of texts) expect(Object.keys(row).sort()).toEqual(["answer", "itemId", "text"]);
  });

  it("relates no text to a response beyond its own item's answer", () => {
    // Twelve respondents alike on q1, each distinct on q2, each with a comment on q1.
    const many = Array.from({ length: 12 }, (_, n): SurveyAnswerSet => ({
      q1: { point: 3, comment: `comment ${n}` },
      q2: { options: n % 2 ? ["a"] : ["b"], other: `label ${n}` },
    }));
    const { responses, texts } = detachSurveyAnswers(items, many, Math.random);
    const comments = texts.filter((t) => t.itemId === "q1");
    expect(comments).toHaveLength(12);
    // Every comment carries the same q1 answer, so nothing of it points at one response.
    for (const t of comments) expect(t.answer).toEqual({ point: 3 });
    expect(JSON.stringify(comments)).not.toMatch(/label|"q2"|options/);
    expect(JSON.stringify(responses)).not.toMatch(/comment|label/);
  });

  it("owes nothing to the input order: two orders of the same sets give the same rows", () => {
    const reversed = [...sets].reverse();
    expect(detachSurveyAnswers(items, reversed, identity)).toEqual(detachSurveyAnswers(items, sets, identity));
    expect(detachSurveyAnswers(items, reversed, rotate)).toEqual(detachSurveyAnswers(items, sets, rotate));
  });

  it("orders the rows by the randomness passed in, the responses and the texts each by its own draws", () => {
    const sorted = detachSurveyAnswers(items, sets, identity);
    const moved = detachSurveyAnswers(items, sets, rotate);
    expect(moved.responses).toEqual([...sorted.responses.slice(1), sorted.responses[0]]);
    expect(moved.texts).toEqual([...sorted.texts.slice(1), sorted.texts[0]]);
    // One stream, drawn for the responses first: the texts' order depends on its later draws only.
    const draws = [0.999_999, 0.999_999, 0.999_999, 0, 0, 0];
    const mixed = detachSurveyAnswers(items, sets, () => draws.shift() ?? 0);
    expect(mixed.responses).toEqual(sorted.responses);
    expect(mixed.texts).toEqual(moved.texts);
  });

  it("detaches nothing from no set", () => {
    expect(detachSurveyAnswers(items, [], Math.random)).toEqual({ responses: [], texts: [] });
  });
});
