import { describe, expect, it } from "vitest";

import { countTicks } from "./Scatter";

describe("countTicks", () => {
  it("ticks a count axis by integers, then by a round step that keeps eight at most", () => {
    expect(countTicks(0)).toEqual([0, 1]);
    expect(countTicks(4)).toEqual([0, 1, 2, 3, 4]);
    expect(countTicks(8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(countTicks(9)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(countTicks(23)).toEqual([0, 5, 10, 15, 20, 25]);
  });
});
