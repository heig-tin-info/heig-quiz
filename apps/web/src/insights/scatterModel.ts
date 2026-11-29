/*
 * The scatter of one association (ADR-150 §2), as data: where its dots go,
 * which pairs each holds, the horizontal axis, the split between the two
 * halves and each half's mean. Pure: the page names and draws it. The pairs
 * are `insightPairs`' and the halves the server's `groups`; nothing here is
 * a figure of its own.
 */
import type { GroupComparison, InsightPair } from "@quiz/domain";

import { countTicks } from "../charts/Scatter";

export interface ScatterBin<S> {
  key: string;
  x: number;
  y: number;
  /** In the order given (`order`): who stands under the dot. */
  pairs: InsightPair<S>[];
}

export interface ScatterModel<S> {
  /** Every pair, in the order given (`order`, stable): the hidden table's rows. */
  pairs: InsightPair<S>[];
  bins: ScatterBin<S>[];
  xTicks: number[];
  /**
   * The halves' boundary as a count: the lower half holds the pairs at
   * `cut` or fewer, the upper the others. A signal is an integer count, so
   * the server's threshold (a median, maybe a half) floors to it.
   */
  cut: number | null;
  /** Where the dashed line stands: half-way past `cut`, between two whole counts. */
  split: number | null;
  levels: { key: "below" | "above"; from: number; to: number; y: number; labelAt: "start" | "end" }[];
}

/** A grade's place: its quarter of a grade, since a dot is wider than a tenth. */
const quarter = (grade: number) => Math.round(grade * 4) / 4;

export function scatterModel<S>(
  pairs: readonly InsightPair<S>[],
  groups: GroupComparison | null,
  order: (a: S, b: S) => number,
): ScatterModel<S> {
  const sorted = [...pairs].sort((a, b) => order(a.student, b.student));
  const bins = new Map<string, ScatterBin<S>>();
  for (const pair of sorted) {
    const y = quarter(pair.outcome);
    const key = `${pair.signal}|${y}`;
    const bin = bins.get(key) ?? { key, x: pair.signal, y, pairs: [] };
    bin.pairs.push(pair);
    bins.set(key, bin);
  }
  const xTicks = countTicks(Math.max(0, ...pairs.map((p) => p.signal)));
  const cut = groups ? Math.floor(groups.threshold) : null;
  const split = cut === null ? null : cut + 0.5;
  const levels: ScatterModel<S>["levels"] =
    groups && split !== null
      ? [
          ...(groups.atOrBelow.mean === null ? [] : [{ key: "below" as const, from: xTicks[0]!, to: split, y: groups.atOrBelow.mean, labelAt: "end" as const }]),
          ...(groups.above.mean === null ? [] : [{ key: "above" as const, from: split, to: xTicks.at(-1)!, y: groups.above.mean, labelAt: "start" as const }]),
        ]
      : [];
  return { pairs: sorted, bins: [...bins.values()], xTicks, cut, split, levels };
}
