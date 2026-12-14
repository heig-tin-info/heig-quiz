import { describe, expect, it } from "vitest";

import type { SurveyItem } from "@quiz/contracts";

import { answerBlocks, answeredCount, answerSections, clearedAnswer, pickPoint, scaleRequired, setNotApplicable, toggleOption, toggleOther, withAnswer } from "./answering";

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
});

describe("a scale's Required, as the student reads it", () => {
  const scale: Extract<SurveyItem, { type: "scale" }> = { id: "s", type: "scale", prompt: "Pace", preset: "pace", comment: false, notApplicable: true, required: true };

  it("holds for a required scale until Not applicable answers it, and never for an optional one", () => {
    expect(scaleRequired(scale, {})).toBe(true);
    expect(scaleRequired(scale, { point: 2 })).toBe(true);
    expect(scaleRequired(scale, { notApplicable: true })).toBe(false);
    expect(scaleRequired({ ...scale, required: false }, {})).toBe(false);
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

  it("is offered while a scale has a point or Not applicable, and keeps the comment, which alone answers nothing", () => {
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

describe("the grid of consecutive scales (ADR-153 §3, amended 2026-12-14)", () => {
  type Scale = Extract<SurveyItem, { type: "scale" }>;
  const agree = (id: string, over: Partial<Scale> = {}): Scale => ({
    id,
    type: "scale",
    prompt: `Statement ${id}`,
    preset: "agreement",
    comment: false,
    notApplicable: false,
    required: false,
    ...over,
  });
  const custom = (id: string, labels: string[]): Scale => agree(id, { preset: "custom", labels, reading: "diverging" });
  const LABELS = ["1", "2", "3", "4", "5"];
  /** The blocks, as ids: a grid is its ids joined by "+". */
  const shape = (items: SurveyItem[]) => answerBlocks(items).map((b) => (b.kind === "grid" ? b.items.map((i) => i.id).join("+") : b.item.id));

  it("groups a run of two or more consecutive scales on the same scale, and leaves a scale alone as it is", () => {
    expect(shape([agree("a"), agree("b"), agree("c")])).toEqual(["a+b+c"]);
    expect(shape([agree("a")])).toEqual(["a"]);
    expect(shape([])).toEqual([]);
  });

  it("is broken by any other item, an intro, a choice or a text", () => {
    const intro: SurveyItem = { id: "i", type: "intro", markdown: "Then" };
    const text: SurveyItem = { id: "t", type: "text", prompt: "More?", maxLength: 100, required: false };
    expect(shape([agree("a"), agree("b"), intro, agree("c"), agree("d")])).toEqual(["a+b", "i", "c+d"]);
    expect(shape([agree("a"), single, agree("b")])).toEqual(["a", "c", "b"]);
    expect(shape([agree("a"), text, agree("b"), agree("c")])).toEqual(["a", "t", "b+c"]);
  });

  it("starts a new run where the preset changes, faces included", () => {
    const faces = (id: string) => agree(id, { preset: "faces" });
    expect(shape([agree("a"), agree("b"), faces("f"), faces("g"), agree("c")])).toEqual(["a+b", "f+g", "c"]);
  });

  it("groups custom scales only when their five labels are equal, string for string", () => {
    expect(shape([custom("a", LABELS), custom("b", [...LABELS])])).toEqual(["a+b"]);
    expect(shape([custom("a", LABELS), custom("b", ["1", "2", "3", "4", "5 "])])).toEqual(["a", "b"]);
    // A custom scale whose words match a preset's is still another scale.
    expect(shape([agree("a"), custom("b", LABELS)])).toEqual(["a", "b"]);
  });

  it("needs the same Not applicable on every row", () => {
    expect(shape([agree("a", { notApplicable: true }), agree("b", { notApplicable: true })])).toEqual(["a+b"]);
    expect(shape([agree("a", { notApplicable: true }), agree("b"), agree("c")])).toEqual(["a", "b+c"]);
  });

  it("leaves out a scale with a comment, or with a prompt of several lines, which also breaks the run", () => {
    expect(shape([agree("a"), agree("b", { comment: true }), agree("c")])).toEqual(["a", "b", "c"]);
    expect(shape([agree("a"), agree("b"), agree("c", { prompt: "Two\nlines" }), agree("d"), agree("e")])).toEqual(["a+b", "c", "d+e"]);
  });

  it("lets Required and the reading differ from row to row", () => {
    const blocks = answerBlocks([
      agree("a", { required: true }),
      agree("b"),
      custom("c", LABELS),
      { ...custom("d", LABELS), reading: "centered" },
    ]);
    expect(blocks.map((b) => b.kind)).toEqual(["grid", "grid"]);
  });
});

describe("the sections of the answering screen (ADR-153 §4, amended 2026-12-14)", () => {
  const scale = (id: string): SurveyItem => ({ id, type: "scale", prompt: id, preset: "agreement", comment: false, notApplicable: false, required: false });
  const intro = (id: string): SurveyItem => ({ id, type: "intro", markdown: id });
  const text: SurveyItem = { id: "t", type: "text", prompt: "More?", maxLength: 100, required: false };
  /** Each section as its intro's id (or "-") and its blocks' ids, a grid's joined by "+". */
  const shape = (items: SurveyItem[]) =>
    answerSections(items).map(
      (s) => `${s.intro?.id ?? "-"}: ${s.blocks.map((b) => (b.kind === "grid" ? b.items.map((i) => i.id).join("+") : b.item.id)).join(" ")}`,
    );

  it("cuts the items at every intro, the intro heading the items up to the next one", () => {
    expect(shape([scale("a"), text, intro("i"), scale("b"), scale("c"), intro("j"), text])).toEqual(["-: a t", "i: b+c", "j: t"]);
  });

  it("opens with the first intro when nothing precedes it, and keeps an intro without items as a section alone", () => {
    expect(shape([intro("i"), intro("j"), scale("a"), intro("k")])).toEqual(["i: ", "j: a", "k: "]);
    expect(shape([])).toEqual([]);
  });
});
