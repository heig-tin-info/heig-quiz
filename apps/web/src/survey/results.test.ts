import { describe, expect, it } from "vitest";

import type { SurveyItem, SurveyResults } from "@quiz/contracts";

import type { TFunction } from "../i18n";
import { answerWords, divergingSpan, marksTexts, resultsView, scaleThirds, textsHeading, wholePercents, type SurveyAnswerable } from "./results";

const t = ((key: string) => key) as TFunction;

const ITEMS: SurveyItem[] = [
  { id: "hello", type: "intro", markdown: "Merci." },
  { id: "pace", type: "scale", prompt: "Le rythme", preset: "pace", comment: true, notApplicable: false, required: false },
  { id: "pick", type: "choice", prompt: "Quoi ?", multiple: true, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], other: true, required: false },
  { id: "free", type: "text", prompt: "Une remarque ?", maxLength: 1000, required: false },
];

const RESULTS: SurveyResults = {
  responses: 6,
  items: [
    { itemId: "pace", answered: 6, tally: null },
    { itemId: "pick", answered: 4, tally: null },
    { itemId: "free", answered: 2, tally: null },
  ],
  texts: [
    { id: "00000000-0000-4000-8000-000000000002", itemId: "free", text: "deux", answer: null, shown: false },
    { id: "00000000-0000-4000-8000-000000000001", itemId: "free", text: "un", answer: null, shown: true },
    { id: "00000000-0000-4000-8000-000000000003", itemId: "pace", text: "lent", answer: { point: 2 }, shown: false },
  ],
};

describe("resultsView", () => {
  it("says nobody, or the count alone under the minimum", () => {
    expect(resultsView(ITEMS, { responses: 0, items: [], texts: [] })).toEqual({ kind: "nobody" });
    expect(resultsView(ITEMS, { responses: 4, items: [], texts: [] })).toEqual({ kind: "under", responses: 4 });
  });

  it("says there is no question when the results list none", () => {
    expect(resultsView([ITEMS[0]!], { responses: 7, items: [], texts: [] })).toEqual({ kind: "empty", responses: 7 });
  });

  it("pairs each listed item with its result, numbered among the questions, and its texts in the server's order", () => {
    const view = resultsView(ITEMS, RESULTS);
    if (view.kind !== "items") throw new Error(view.kind);
    expect(view.items.map((e) => [e.item.id, e.number])).toEqual([
      ["pace", 1],
      ["pick", 2],
      ["free", 3],
    ]);
    // Never reordered: the server's order, by item.
    expect(view.items[2]!.texts.map((x) => x.text)).toEqual(["deux", "un"]);
    expect(view.items[0]!.texts.map((x) => x.text)).toEqual(["lent"]);
  });

  it("draws no item the results do not list", () => {
    const view = resultsView(ITEMS, { ...RESULTS, items: RESULTS.items.slice(0, 1) });
    expect(view.kind === "items" && view.items.map((e) => e.item.id)).toEqual(["pace"]);
  });
});

describe("the arithmetic of drawing", () => {
  it("rounds five counts to whole percentages that add up to 100", () => {
    expect(wholePercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(wholePercents([2, 5, 8, 17, 6]).reduce((a, b) => a + b, 0)).toBe(100);
    expect(wholePercents([0, 0, 0, 0, 0])).toEqual([0, 0, 0, 0, 0]);
  });

  it("sums the low end, the middle and the high end", () => {
    expect(scaleThirds([5, 13, 21, 45, 16])).toEqual([18, 21, 61]);
  });

  it("centres a diverging bar on the middle point", () => {
    // Symmetric: half each side, the track reaching one half.
    expect(divergingSpan([0, 0.5, 0, 0.5, 0])).toEqual({ start: 0, width: 100 });
    // All on the high end: nothing left of the axis.
    expect(divergingSpan([0, 0, 0, 0.2, 0.8])).toEqual({ start: 50, width: 50 });
    // The middle split across the axis.
    expect(divergingSpan([0, 0, 1, 0, 0])).toEqual({ start: 0, width: 100 });
    const span = divergingSpan([0.1, 0.1, 0.2, 0.4, 0.2]);
    expect(span.start).toBeCloseTo(50 - (0.3 / 0.75) * 50);
    expect(span.width).toBeCloseTo((1 / 0.75) * 50);
  });
});

describe("the words of a text", () => {
  const pace = ITEMS[1] as SurveyAnswerable;
  const pick = ITEMS[2] as SurveyAnswerable;

  it("words its own item's answer: a point's label, not applicable, a choice's options then Other", () => {
    expect(answerWords(pace, { point: 2 }, t)).toBe("survey.preset.pace.2");
    expect(answerWords(pace, { notApplicable: true }, t)).toBe("survey.scale.notApplicable");
    expect(answerWords(pick, { options: ["b", "a"], other: true }, t)).toBe("A, B, survey.choice.other");
  });

  it("names a text by its item's type", () => {
    expect(textsHeading(pace)).toBe("survey.results.comments");
    expect(textsHeading(pick)).toBe("survey.results.others");
    expect(textsHeading(ITEMS[3] as SurveyAnswerable)).toBe("survey.results.texts");
  });

  it("marks texts under picked and all, never under never (§20)", () => {
    expect([marksTexts("picked"), marksTexts("all"), marksTexts("never")]).toEqual([true, true, false]);
  });
});
