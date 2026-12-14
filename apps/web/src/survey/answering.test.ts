import { describe, expect, it } from "vitest";

import type { SurveyItem } from "@quiz/contracts";

import { answeredCount, clearedAnswer, clearScale, pickPoint, setNotApplicable, toggleOption, toggleOther, withAnswer } from "./answering";

/*
 * What a click makes of one item's answer (ADR-153 §4, §5): nothing
 * preselected, a point and "not applicable" exclusive, everything
 * clearable, and an answer that holds nothing gone from the set.
 */

const single: Extract<SurveyItem, { type: "choice" }> = {
  id: "c",
  type: "choice",
  prompt: "Which?",
  multiple: false,
  options: [
    { id: "a", label: "A" },
    { id: "b", label: "B" },
  ],
  other: true,
  required: false,
};
const several = { ...single, multiple: true };

describe("a scale's answer", () => {
  it("takes a point in place of not applicable, and the other way round, keeping the comment", () => {
    expect(pickPoint({ notApplicable: true, comment: "x" }, 4)).toEqual({ point: 4, comment: "x" });
    expect(setNotApplicable({ point: 4, comment: "x" }, true)).toEqual({ notApplicable: true, comment: "x" });
    expect(setNotApplicable({ notApplicable: true }, false)).toEqual({});
  });

  it("clears the point and keeps a comment, which alone answers nothing (§5)", () => {
    expect(clearScale({ point: 2, comment: "x" })).toEqual({ comment: "x" });
  });
});

describe("a choice's answer", () => {
  it("is one option, Other included, for a single choice; clicked again, it goes", () => {
    expect(toggleOption(single, {}, "a")).toEqual({ options: ["a"] });
    expect(toggleOption(single, { options: ["a"] }, "b")).toEqual({ options: ["b"] });
    expect(toggleOption(single, { other: "mine" }, "a")).toEqual({ options: ["a"] });
    expect(toggleOption(single, { options: ["a"] }, "a")).toEqual({});
    expect(toggleOther(single, { options: ["a"] }, true)).toEqual({ options: [], other: "" });
  });

  it("adds and removes options for several, in the order clicked, Other beside them", () => {
    expect(toggleOption(several, { options: ["b"] }, "a")).toEqual({ options: ["b", "a"] });
    expect(toggleOption(several, { options: ["a", "b"] }, "a")).toEqual({ options: ["b"] });
    expect(toggleOther(several, { options: ["a"] }, true)).toEqual({ options: ["a"], other: "" });
    expect(toggleOther(several, { options: ["a"], other: "mine" }, false)).toEqual({ options: ["a"] });
  });
});

describe("Clear my answer", () => {
  const scale: SurveyItem = { id: "s", type: "scale", prompt: "Pace", preset: "pace", comment: true, notApplicable: true, required: false };
  const text: SurveyItem = { id: "t", type: "text", prompt: "More?", maxLength: 100, required: false };

  it("is offered while a scale has a point or Not applicable, and keeps the comment", () => {
    expect(clearedAnswer(scale, { point: 2, comment: "x" })).toEqual({ comment: "x" });
    expect(clearedAnswer(scale, { notApplicable: true })).toEqual({});
    expect(clearedAnswer(scale, { comment: "x" })).toBeNull();
  });

  it("is offered while a single choice has an option or Other, never for several nor a text", () => {
    expect(clearedAnswer(single, { options: ["a"] })).toEqual({});
    expect(clearedAnswer(single, { options: [], other: "" })).toEqual({});
    expect(clearedAnswer(single, {})).toBeNull();
    expect(clearedAnswer(several, { options: ["a"] })).toBeNull();
    expect(clearedAnswer(text, { text: "x" })).toBeNull();
  });
});

describe("the answer set", () => {
  it("drops an answer that holds nothing, and empty fields of the others", () => {
    expect(withAnswer({ c: { options: ["a"] } }, "c", { options: [] })).toEqual({});
    expect(withAnswer({}, "s", { point: 3, comment: "" })).toEqual({ s: { point: 3 } });
    expect(withAnswer({}, "c", { options: [], other: "" })).toEqual({ c: { other: "" } });
  });

  it("counts the questions answered, an intro never among them", () => {
    const items: SurveyItem[] = [
      { id: "i", type: "intro", markdown: "Hi" },
      single,
      { id: "t", type: "text", prompt: "More?", maxLength: 100, required: false },
    ];
    expect(answeredCount(items, { c: { options: ["a"] }, t: { text: "  " } })).toEqual({ answered: 1, of: 2 });
  });
});
