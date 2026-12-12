import { describe, expect, it } from "vitest";

import { scaleReading, SURVEY_MIN_ANSWERS, type SurveyClosedAnswer, type SurveyItem, type SurveyResponse, type SurveyScaleItem } from "./survey.js";
import {
  surveyPresentation,
  surveyResponseRows,
  surveyResults,
  surveyTextMark,
  surveyTextShown,
  type StoredSurveyText,
} from "./surveyResults.js";

const scale = (over: Partial<SurveyScaleItem> = {}): SurveyScaleItem => ({
  id: "mood",
  type: "scale",
  prompt: "How is the course going?",
  preset: "satisfaction",
  comment: true,
  notApplicable: true,
  required: false,
  ...over,
});

const ITEMS: SurveyItem[] = [
  { id: "hello", type: "intro", markdown: "Thanks." },
  scale(),
  {
    id: "topics",
    type: "choice",
    prompt: "What to revisit",
    multiple: true,
    options: [
      { id: "a", label: "Pointers" },
      { id: "b", label: "Recursion" },
    ],
    other: true,
    required: false,
  },
  { id: "remarks", type: "text", prompt: "Anything else?", maxLength: 500, required: false },
];

const point = (p: number): SurveyClosedAnswer => ({ point: p });
const picked = (options: string[], other = false): SurveyClosedAnswer => ({ options, other });
let ids = 0;
const stored = (itemId: string, answer: SurveyClosedAnswer | null, marked = false): StoredSurveyText => ({
  id: `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
  itemId,
  text: `text ${ids}`,
  answer,
  marked,
});

/** `n` responses, the i-th built by `of(i)`. */
const responses = (n: number, of: (i: number) => SurveyResponse): SurveyResponse[] => Array.from({ length: n }, (_, i) => of(i));

describe("scaleReading (§4, §16)", () => {
  it("is a preset's, pace centered, and a custom scale's choice, diverging by default", () => {
    expect(scaleReading(scale({ preset: "satisfaction" }))).toBe("diverging");
    expect(scaleReading(scale({ preset: "faces" }))).toBe("diverging");
    expect(scaleReading(scale({ preset: "agreement" }))).toBe("diverging");
    expect(scaleReading(scale({ preset: "pace" }))).toBe("centered");
    expect(scaleReading(scale({ preset: "custom", labels: ["a", "b", "c", "d", "e"] }))).toBe("diverging");
    expect(scaleReading(scale({ preset: "custom", labels: ["a", "b", "c", "d", "e"], reading: "centered" }))).toBe("centered");
  });
});

describe("surveyResults: the minimum (§16, §18)", () => {
  it("shows a survey under the minimum as its count alone, no item and no text", () => {
    const rs = responses(SURVEY_MIN_ANSWERS - 1, () => ({ mood: point(3) }));
    expect(surveyResults(ITEMS, rs, [stored("remarks", null), stored("mood", point(3))], "all")).toEqual({
      responses: SURVEY_MIN_ANSWERS - 1,
      items: [],
      texts: [],
    });
    expect(surveyResponseRows(surveyResults(ITEMS, rs, [], "all"), rs)).toEqual([]);
  });

  it("shows a survey at exactly the minimum, and an item at exactly the minimum", () => {
    const rs = responses(SURVEY_MIN_ANSWERS, (i) => ({ mood: point((i % 5) + 1) }));
    const results = surveyResults(ITEMS, rs, [], "never");
    expect(results.responses).toBe(SURVEY_MIN_ANSWERS);
    expect(results.items.map((r) => r.itemId)).toEqual(["mood", "topics", "remarks"]);
    expect(results.items[0]!.tally).not.toBeNull();
  });

  it("shows an item under the minimum inside a survey above it as its count only, its texts without its answer", () => {
    // Six respond; four choose a point on the scale, two say "not applicable"; four choose topics.
    const rs = responses(6, (i) => ({
      mood: i < 4 ? point(i + 1) : { notApplicable: true },
      ...(i < 4 ? { topics: picked(["a"]) } : {}),
    }));
    const texts = [stored("mood", point(2)), stored("topics", picked(["a"], true)), stored("remarks", null)];
    const results = surveyResults(ITEMS, rs, texts, "never");
    // Its base is the points expressed (4), not the responses that answer it (6).
    expect(results.items).toEqual([
      { itemId: "mood", answered: 6, tally: null },
      { itemId: "topics", answered: 4, tally: null },
      { itemId: "remarks", answered: 1, tally: null },
    ]);
    expect(results.texts.map((t) => t.answer)).toEqual([null, null, null]);
    expect(results.texts.map((t) => t.text)).toEqual(texts.map((t) => t.text));
    // No closed item at its minimum: the export has no row to give.
    expect(surveyResponseRows(results, rs)).toEqual([]);
  });

  it("gives a text the answer of its own item only when that item is shown", () => {
    const rs = responses(5, (i) => ({ mood: point(i + 1), ...(i < 2 ? { topics: picked(["b"], true) } : {}) }));
    const texts = [stored("mood", point(4)), stored("topics", picked(["b"], true)), stored("mood", null)];
    const results = surveyResults(ITEMS, rs, texts, "all");
    expect(results.texts.map((t) => [t.itemId, t.answer])).toEqual([
      ["mood", point(4)],
      ["mood", null],
      ["topics", null],
    ]);
  });
});

describe("surveyResults: the tallies (§5, §16)", () => {
  it("shares a scale's points over the points expressed, not applicable and unanswered apart", () => {
    // Ten responses: points 1,1,2,5,5,5 ; two "not applicable" ; two leave it unanswered.
    const points = [1, 1, 2, 5, 5, 5];
    const rs = responses(10, (i) => (i < 6 ? { mood: point(points[i]!) } : i < 8 ? { mood: { notApplicable: true } } : {}));
    const [mood] = surveyResults(ITEMS, rs, [], "never").items;
    expect(mood).toEqual({
      itemId: "mood",
      answered: 8,
      tally: {
        type: "scale",
        reading: "diverging",
        points: [
          { count: 2, share: 2 / 6 },
          { count: 1, share: 1 / 6 },
          { count: 0, share: 0 },
          { count: 0, share: 0 },
          { count: 3, share: 3 / 6 },
        ],
        notApplicable: 2,
      },
    });
  });

  it("reads a centered scale as centered", () => {
    const items: SurveyItem[] = [scale({ preset: "pace" })];
    const rs = responses(5, () => ({ mood: point(3) }));
    expect(surveyResults(items, rs, [], "never").items[0]!.tally).toMatchObject({ type: "scale", reading: "centered" });
  });

  it("shares a choice's options over its respondents, a multiple choice past 100 %, Other a bar of its own", () => {
    // Six answer it, one does not.
    const chosen = [picked(["a", "b"]), picked(["a"]), picked(["a", "b"], true), picked([], true), picked(["b"]), picked(["a"])];
    const rs = [...chosen.map((topics) => ({ topics })), {}];
    const [, topics] = surveyResults(ITEMS, rs, [], "never").items;
    expect(topics).toEqual({
      itemId: "topics",
      answered: 6,
      tally: {
        type: "choice",
        options: [
          { optionId: "a", count: 4, share: 4 / 6 },
          { optionId: "b", count: 3, share: 3 / 6 },
        ],
        other: { count: 2, share: 2 / 6 },
      },
    });
    const shares = topics!.tally!.type === "choice" ? topics!.tally!.options.reduce((sum, o) => sum + o.share, 0) : 0;
    expect(shares).toBeGreaterThan(1);
  });

  it("has no Other bar when the choice offers none", () => {
    const items: SurveyItem[] = [{ id: "one", type: "choice", prompt: "One", multiple: false, options: [{ id: "x", label: "X" }], other: false, required: false }];
    const rs = responses(5, () => ({ one: picked(["x"]) }));
    expect(surveyResults(items, rs, [], "never").items[0]!.tally).toEqual({ type: "choice", options: [{ optionId: "x", count: 5, share: 1 }], other: null });
  });

  it("lists a text item's texts and counts them, in the survey's order then by id", () => {
    const rs = responses(5, () => ({}));
    const texts = [stored("remarks", null), stored("mood", null), stored("remarks", null)];
    const results = surveyResults(ITEMS, rs, texts, "never");
    expect(results.items.find((r) => r.itemId === "remarks")).toEqual({ itemId: "remarks", answered: 2, tally: null });
    expect(results.texts.map((t) => t.id)).toEqual([texts[1]!.id, texts[0]!.id, texts[2]!.id]);
  });
});

describe("what the class sees (§20, §21)", () => {
  it("shows no text under never, the marked ones under picked, all but the marked ones under all", () => {
    expect([false, true].map((m) => surveyTextShown("never", m))).toEqual([false, false]);
    expect([false, true].map((m) => surveyTextShown("picked", m))).toEqual([false, true]);
    expect([false, true].map((m) => surveyTextShown("all", m))).toEqual([true, false]);
  });

  it("marks a text to show it under picked and to hide it under all, and has nothing to mark under never", () => {
    for (const comments of ["picked", "all"] as const) {
      for (const shown of [true, false]) expect(surveyTextShown(comments, surveyTextMark(comments, shown)!)).toBe(shown);
    }
    expect(surveyTextMark("never", true)).toBeNull();
    expect(surveyTextMark("never", false)).toBeNull();
  });

  it("applies the setting to every free text: a comment, an Other label, a text answer", () => {
    const rs = responses(5, (i) => ({ mood: point(i + 1), topics: picked([], true) }));
    const texts = [stored("mood", point(1)), stored("topics", picked([], true)), stored("remarks", null, true)];
    for (const [comments, shown] of [
      ["never", []],
      ["picked", ["remarks"]],
      ["all", ["mood", "topics"]],
    ] as const) {
      const presented = surveyPresentation(surveyResults(ITEMS, rs, texts, comments));
      expect(presented.texts.map((t) => t.itemId), comments).toEqual(shown);
      expect(presented.items).toEqual(surveyResults(ITEMS, rs, texts, comments).items);
    }
  });
});

describe("surveyResponseRows (§17, §19)", () => {
  it("keeps one row per response, the shown items' answers only", () => {
    const rs = responses(5, (i) => ({ mood: point(i + 1), ...(i === 0 ? { topics: picked(["a"]) } : {}) }));
    const rows = surveyResponseRows(surveyResults(ITEMS, rs, [], "never"), rs);
    expect(rows).toEqual(rs.map((r) => ({ mood: r.mood })));
  });
});
