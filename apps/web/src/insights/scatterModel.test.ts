import { describe, expect, it } from "vitest";

import { scatterModel } from "./scatterModel";

/*
 * The scatter of an association as data (ADR-150 §2): pairs at one count and
 * one quarter of a grade are one dot, listed in the order given; the halves'
 * boundary is the server's threshold floored to a count, the dashed line
 * half-way past it, each half's mean a segment over its part.
 */

const pair = (student: string, signal: number, outcome: number) => ({ student, signal, outcome });
const byName = (a: string, b: string) => a.localeCompare(b);

describe("scatterModel", () => {
  it("bins the pairs by count and quarter grade, the students in the order given", () => {
    const model = scatterModel([pair("zoe", 2, 4.1), pair("ada", 2, 4.0), pair("bob", 2, 4.4), pair("eve", 0, 3)], null, byName);
    expect(model.bins.map((b) => [b.x, b.y, b.pairs.map((p) => p.student)])).toEqual([
      [2, 4, ["ada", "zoe"]],
      [2, 4.5, ["bob"]],
      [0, 3, ["eve"]],
    ]);
    expect(model.xTicks).toEqual([0, 1, 2]);
    expect(model).toMatchObject({ cut: null, split: null, levels: [] });
  });

  it("floors a half threshold to a count, splits half-way past it, and draws each half's mean", () => {
    const groups = { threshold: 2.5, atOrBelow: { n: 2, mean: 3.8 }, above: { n: 2, mean: 4.6 } };
    const model = scatterModel([pair("a", 1, 3), pair("b", 2, 4.5), pair("c", 3, 4), pair("d", 4, 5)], groups, byName);
    expect(model.cut).toBe(2);
    expect(model.split).toBe(2.5);
    expect(model.levels).toEqual([
      { key: "below", from: 0, to: 2.5, y: 3.8, labelAt: "end" },
      { key: "above", from: 2.5, to: 4, y: 4.6, labelAt: "start" },
    ]);
  });

  it("leaves out the segment of a half without a mean", () => {
    const groups = { threshold: 0, atOrBelow: { n: 1, mean: null }, above: { n: 1, mean: 5 } };
    expect(scatterModel([pair("a", 0, 3), pair("b", 1, 5)], groups, byName).levels.map((l) => l.key)).toEqual(["above"]);
  });
});
