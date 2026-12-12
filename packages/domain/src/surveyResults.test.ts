import { describe, expect, it } from "vitest";

import { scaleReading, SURVEY_MIN_ANSWERS, type SurveyClosedAnswer, type SurveyItem, type SurveyResponse, type SurveyScaleItem } from "./survey.js";
import { surveyPresentation, surveyResponseRows, surveyResults, type SurveyTextResult } from "./surveyResults.js";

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
const stored = (itemId: string, answer: SurveyClosedAnswer | null, shown = false): SurveyTextResult => ({
  id: `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
  itemId,
  text: `text ${ids}`,
  answer,
  shown,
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
    expect(surveyResults(ITEMS, rs, [stored("remarks", null), stored("mood", point(3))])).toEqual({
      responses: SURVEY_MIN_ANSWERS - 1,
      items: [],
      texts: [],
    });
    expect(surveyResponseRows(ITEMS, surveyResults(ITEMS, rs, []), rs)).toEqual({ itemIds: [], rows: [] });
  });

  it("shows a survey at exactly the minimum, and an item at exactly the minimum", () => {
    const rs = responses(SURVEY_MIN_ANSWERS, (i) => ({ mood: point((i % 5) + 1) }));
    const results = surveyResults(ITEMS, rs, []);
    expect(results.responses).toBe(SURVEY_MIN_ANSWERS);
    expect(results.items.map((r) => r.itemId)).toEqual(["mood", "topics", "remarks"]);
    expect(results.items[0]!.tally).not.toBeNull();
  });

  it("shows an item under the minimum inside a survey above it as its count only, its texts without its answer", () => {
    // Six respond; four choose a point on the scale, two say "not applicable"; four choose topics.
    const rs = responses(6, (i) => ({
      mood: i < 4 ? point(2) : { notApplicable: true },
      ...(i < 4 ? { topics: picked(["a"]) } : {}),
    }));
    const texts = [stored("mood", point(2)), stored("topics", picked(["a"], true)), stored("remarks", null)];
    const results = surveyResults(ITEMS, rs, texts);
    // Its base is the points expressed (4), not the responses that answer it (6).
    expect(results.items).toEqual([
      { itemId: "mood", answered: 6, tally: null },
      { itemId: "topics", answered: 4, tally: null },
      { itemId: "remarks", answered: 1, tally: null },
    ]);
    expect(results.texts.map((t) => t.answer)).toEqual([null, null, null]);
    expect(results.texts.map((t) => t.text)).toEqual(texts.map((t) => t.text));
    // No closed item at its minimum: the export has no row to give.
    expect(surveyResponseRows(ITEMS, results, rs)).toEqual({ itemIds: [], rows: [] });
  });

  it("lists a text item's texts, like a comment, whatever their number", () => {
    const rs = responses(5, () => ({}));
    const texts = [stored("remarks", null), stored("mood", null), stored("remarks", null)];
    const results = surveyResults(ITEMS, rs, texts);
    expect(results.items.find((r) => r.itemId === "remarks")).toEqual({ itemId: "remarks", answered: 2, tally: null });
    // In the survey's order, then by id.
    expect(results.texts.map((t) => t.id)).toEqual([texts[1]!.id, texts[0]!.id, texts[2]!.id]);
  });
});

describe("surveyResults: a text's own answer (§18)", () => {
  // Twelve respond: point 4 seven times, point 1 three times, two leave the scale; Pointers seven
  // times, Recursion with Other once (its options in two orders), Other alone once.
  const rs = responses(12, (i) => ({
    ...(i < 7 ? { mood: point(4) } : i < 10 ? { mood: point(1) } : {}),
    topics: i < 7 ? picked(["a"]) : i === 7 ? picked(["b", "a"], true) : picked([], true),
  }));

  it("keeps an answer at least the minimum gave, while the bare texts hide among at least the minimum of rows", () => {
    // Rare or unanswered on the scale: 3 + 2 = 5 rows.
    const texts = [stored("mood", point(4)), stored("mood", point(1)), stored("mood", null)];
    expect(surveyResults(ITEMS, rs, texts).texts.map((t) => t.answer)).toEqual([point(4), null, null]);
  });

  it("drops a choice set given once with its Other label, whatever the order of its options", () => {
    const texts = [stored("topics", picked(["a", "b"], true)), stored("topics", picked([], true))];
    expect(surveyResults(ITEMS, rs, texts).texts.map((t) => t.answer)).toEqual([null, null]);
  });

  it("drops every answer of an item whose bare texts would be placed by elimination", () => {
    // Six respond: point 2 five times, point 1 once, every one comments: the bare comment is the point-1 row's.
    const six = responses(6, (i) => ({ mood: point(i < 5 ? 2 : 1) }));
    const texts = [...Array.from({ length: 5 }, () => stored("mood", point(2))), stored("mood", point(1))];
    expect(surveyResults(ITEMS, six, texts).texts.map((t) => t.answer)).toEqual(Array(6).fill(null));
  });

  it("drops them too when a comment without a point is the only bare text, its author among too few unanswered rows", () => {
    const seven = responses(7, (i) => (i < 6 ? { mood: point(2) } : {}));
    const texts = [stored("mood", point(2)), stored("mood", null)];
    expect(surveyResults(ITEMS, seven, texts).texts.map((t) => t.answer)).toEqual([null, null]);
    // Among five unanswered rows, it hides: the common answer keeps its label.
    const ten = responses(10, (i) => (i < 5 ? { mood: point(2) } : {}));
    expect(surveyResults(ITEMS, ten, texts).texts.map((t) => t.answer)).toEqual([point(2), null]);
  });

  it("counts as an Other label's possible authors only the rows that chose Other", () => {
    // {a}×14, {a,Other}×5 (labelled), {b}×3, {a,b}×2, {b,Other}×1: six rare rows, but one alone chose Other.
    const sets = [
      ...Array(14).fill(picked(["a"])),
      ...Array(5).fill(picked(["a"], true)),
      ...Array(3).fill(picked(["b"])),
      ...Array(2).fill(picked(["a", "b"])),
      picked(["b"], true),
    ] as SurveyClosedAnswer[];
    const rs = sets.map((topics) => ({ topics }));
    const texts = [...Array.from({ length: 5 }, () => stored("topics", picked(["a"], true))), stored("topics", picked(["b"], true))];
    expect(surveyResults(ITEMS, rs, texts).texts.map((t) => t.answer)).toEqual(Array(6).fill(null));
    // Rare "Other" sets that together reach five: the bare labels hide among them, the common set keeps its label.
    const rare = [picked(["b"], true), picked(["b"], true), picked(["b"], true), picked(["a", "b"], true), picked(["a", "b"], true)];
    const five = [...sets.slice(0, -1), ...rare].map((topics) => ({ topics }));
    const many = [...texts.slice(0, 5), ...rare.map((answer) => stored("topics", answer))];
    expect(surveyResults(ITEMS, five, many).texts.map((t) => t.answer)).toEqual([...Array(5).fill(picked(["a"], true)), ...Array(5).fill(null)]);
  });

  it("reads a set in the item's order, whatever order it was stored in", () => {
    const sets = responses(5, (i) => ({ mood: point(3), topics: picked(i % 2 ? ["a", "b"] : ["b", "a"]) }));
    const [text] = surveyResults(ITEMS, sets, [stored("topics", picked(["b", "a"]))]).texts;
    expect(text!.answer).toEqual(picked(["a", "b"]));
    const { rows } = surveyResponseRows(ITEMS, surveyResults(ITEMS, sets, []), sets);
    expect(new Set(rows.map((r) => JSON.stringify(r.topics)))).toEqual(new Set([JSON.stringify(picked(["a", "b"]))]));
  });
});

describe("surveyResponseRows: an Other marker (§18)", () => {
  const rowsOf = (rs: SurveyResponse[]) => surveyResponseRows(ITEMS, surveyResults(ITEMS, rs, []), rs);

  it("withholds an Other fewer than the minimum chose: the row keeps its options", () => {
    const rs = responses(6, (i) => ({ mood: point(3), topics: picked(["a"], i === 0) }));
    expect(new Set(rowsOf(rs).rows.map((r) => JSON.stringify(r)))).toEqual(new Set([JSON.stringify({ mood: point(3), topics: picked(["a"]) })]));
  });

  it("reads an Other alone, withheld, as no answer, among at least the minimum of unanswered rows", () => {
    // Five choose Pointers, four leave the item, one chooses Other alone.
    const rs = responses(10, (i) => ({ mood: point(3), ...(i < 5 ? { topics: picked(["a"]) } : i === 9 ? { topics: picked([], true) } : {}) }));
    const { itemIds, rows } = rowsOf(rs);
    expect(itemIds).toEqual(["mood", "topics"]);
    expect(rows[9]).toEqual(rows[5]);
    expect(rows[9]).toEqual({ mood: point(3) });
  });

  it("takes the item out of every row when the rows reading as no answer would be too few", () => {
    const rs = responses(6, (i) => ({ mood: point(3), topics: i < 5 ? picked(["a"]) : picked([], true) }));
    const { itemIds, rows } = rowsOf(rs);
    expect(itemIds).toEqual(["mood"]);
    expect(rows.every((r) => !("topics" in r))).toBe(true);
  });

  it("keeps an Other the minimum chose", () => {
    const rs = responses(5, () => ({ mood: point(3), topics: picked(["a"], true) }));
    expect(rowsOf(rs).rows.every((r) => JSON.stringify(r.topics) === JSON.stringify(picked(["a"], true)))).toBe(true);
  });
});

describe("surveyResults: the tallies (§5, §16)", () => {
  it("shares a scale's points over the points expressed, not applicable and unanswered apart", () => {
    // Ten responses: points 1,1,2,5,5,5 ; two "not applicable" ; two leave it unanswered.
    const points = [1, 1, 2, 5, 5, 5];
    const rs = responses(10, (i) => (i < 6 ? { mood: point(points[i]!) } : i < 8 ? { mood: { notApplicable: true } } : {}));
    const [mood] = surveyResults(ITEMS, rs, []).items;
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
    expect(surveyResults(items, rs, []).items[0]!.tally).toMatchObject({ type: "scale", reading: "centered" });
  });

  it("shares a choice's options over its respondents, a multiple choice past 100 %, Other a bar of its own", () => {
    // Six answer it, one does not.
    const chosen = [picked(["a", "b"]), picked(["a"]), picked(["a", "b"], true), picked([], true), picked(["b"]), picked(["a"])];
    const rs = [...chosen.map((topics) => ({ topics })), {}];
    const [, topics] = surveyResults(ITEMS, rs, []).items;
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
    expect(surveyResults(items, rs, []).items[0]!.tally).toEqual({ type: "choice", options: [{ optionId: "x", count: 5, share: 1 }], other: null });
  });
});

describe("surveyPresentation (§20, §21)", () => {
  it("keeps the results and the texts the class sees, whatever their item", () => {
    const rs = responses(5, () => ({ mood: point(1), topics: picked([], true) }));
    const texts = [stored("mood", point(1), true), stored("topics", picked([], true)), stored("remarks", null, true)];
    const results = surveyResults(ITEMS, rs, texts);
    const presented = surveyPresentation(results);
    expect(presented.texts.map((t) => t.itemId)).toEqual(["mood", "remarks"]);
    expect(presented.items).toEqual(results.items);
  });
});

describe("surveyResponseRows (§17, §19)", () => {
  it("keeps one row per response, the shown items' answers only", () => {
    const rs = responses(5, (i) => ({ mood: point(i + 1), ...(i === 0 ? { topics: picked(["a"]) } : {}) }));
    const { itemIds, rows } = surveyResponseRows(ITEMS, surveyResults(ITEMS, rs, []), rs);
    expect(itemIds).toEqual(["mood"]);
    expect(rows).toEqual(rs.map((r) => ({ mood: r.mood })));
  });
});
