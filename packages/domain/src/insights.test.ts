import { describe, expect, it } from "vitest";

import {
  ASSOCIATION_MIN_PAIRS,
  INSIGHT_SIGNALS,
  INSIGHTS_UNLOCK_DEFAULT,
  INSIGHTS_UNLOCK_DURATIONS,
  averageRanks,
  columnFigures,
  compareGroups,
  exerciseFigures,
  exerciseSignals,
  insightAssociations,
  insightOutcomes,
  byHandle,
  insightPairs,
  SMALL_FIGURE_MIN,
  spearman,
  unlockExpiry,
  assistantView,
  type InsightOutcome,
  type EffortAttempt,
  type InsightSignals,
  type InsightStudent,
} from "./insights.js";

const signals = (over: Partial<InsightSignals> = {}): InsightSignals => ({
  ...(Object.fromEntries(INSIGHT_SIGNALS.map((s) => [s, 0])) as InsightSignals),
  ...over,
});

const student = (over: Partial<InsightStudent> = {}): InsightStudent => ({
  mean: null,
  componentMeans: {},
  cells: {},
  signals: signals(),
  signalsBefore: {},
  ...over,
});

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe("averageRanks", () => {
  it("ranks from 1, ties sharing the average of their ranks", () => {
    expect(averageRanks([10, 30, 20])).toEqual([1, 3, 2]);
    expect(averageRanks([0, 0, 5, 0])).toEqual([2, 2, 4, 2]);
    expect(averageRanks([])).toEqual([]);
  });
});

describe("spearman", () => {
  it("is null under the minimum of pairs, whatever the agreement", () => {
    const xs = range(ASSOCIATION_MIN_PAIRS - 1);
    expect(spearman(xs, xs)).toBeNull();
    expect(ASSOCIATION_MIN_PAIRS).toBe(15);
  });

  it("is 1 for any increasing relation and -1 for a decreasing one, from the minimum on", () => {
    const xs = range(ASSOCIATION_MIN_PAIRS);
    expect(spearman(xs, xs.map((x) => x ** 3))).toBe(1);
    expect(spearman(xs, xs.map((x) => -Math.exp(x)))).toBe(-1);
  });

  it("is null without variance on either side", () => {
    const xs = range(ASSOCIATION_MIN_PAIRS);
    expect(spearman(xs, xs.map(() => 4))).toBeNull();
    expect(spearman(xs.map(() => 0), xs)).toBeNull();
  });

  it("averages the ranks of ties, to two decimals", () => {
    // 0.8434: Python's `statistics.correlation` over the average ranks of both series, computed apart.
    const xs = [0, 0, 0, 1, 1, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10];
    const ys = [3, 4, 3.5, 4, 5, 4.5, 4, 5.5, 5, 6, 5, 5.5, 6, 6, 5.5];
    expect(spearman(xs, ys)).toBe(0.84);
  });
});

describe("compareGroups", () => {
  it("splits at the median of the signal, a tie at the median going below", () => {
    const pairs = [
      { signal: 0, outcome: 3 },
      { signal: 0, outcome: 4 },
      { signal: 0, outcome: 3.5 },
      { signal: 2, outcome: 5 },
      { signal: 5, outcome: 6 },
    ];
    expect(compareGroups(pairs)).toEqual({ threshold: 0, atOrBelow: { n: 3, mean: 3.5 }, above: { n: 2, mean: 5.5 } });
  });

  it("interpolates the median of an even count", () => {
    const pairs = [1, 2, 3, 4].map((signal) => ({ signal, outcome: signal }));
    expect(compareGroups(pairs)).toMatchObject({ threshold: 2.5, atOrBelow: { n: 2 }, above: { n: 2 } });
  });

  it("is null when a side is empty: no pair, or the median is the largest signal", () => {
    expect(compareGroups([])).toBeNull();
    expect(compareGroups([{ signal: 1, outcome: 4 }, { signal: 1, outcome: 5 }, { signal: 0, outcome: 2 }])).toBeNull();
  });
});

describe("insightPairs", () => {
  const exam = { kind: "exam", activityId: "E" } as const;

  it("pairs a mean with the whole period's signal, and a component's mean too", () => {
    const s = student({ mean: 4.5, componentMeans: { c: 5 }, signals: signals({ retakes: 3 }), signalsBefore: { E: signals({ retakes: 1 }) } });
    expect(insightPairs([s], "retakes", { kind: "mean" }).pairs).toEqual([{ student: s, signal: 3, outcome: 4.5 }]);
    expect(insightPairs([s], "retakes", { kind: "component", componentId: "c" }).pairs).toEqual([{ student: s, signal: 3, outcome: 5 }]);
  });

  it("pairs an exam with the signal measured before it", () => {
    const s = student({ cells: { E: { kind: "grade", grade: 5 } }, signals: signals({ retakes: 3 }), signalsBefore: { E: signals({ retakes: 1 }) } });
    expect(insightPairs([s], "retakes", exam).pairs).toEqual([{ student: s, signal: 1, outcome: 5 }]);
  });

  it("counts apart, once each, who has no outcome, was absent or excused on the exam, or misses the signal", () => {
    const students = [
      student({ cells: { E: { kind: "absent", grade: 1 } } }),
      student({ cells: { E: { kind: "excused", grade: null } } }),
      student({ cells: { E: { kind: "empty", grade: null } } }),
      student({}),
      // Absent and opted out: the outcome's reason first.
      student({ cells: { E: { kind: "absent", grade: 1 } }, signalsBefore: { E: signals({ drillDays: null }) } }),
      student({ cells: { E: { kind: "grade", grade: 4 } }, signalsBefore: { E: signals({ drillDays: null }) } }),
      // A grade with no measure before the exam: the signal is missing.
      student({ cells: { E: { kind: "grade", grade: 4 } } }),
      student({ cells: { E: { kind: "grade", grade: 4 } }, signalsBefore: { E: signals({ drillDays: 2 }) } }),
    ];
    const { pairs, excluded } = insightPairs(students, "drillDays", exam);
    expect(pairs.map((p) => p.signal)).toEqual([2]);
    expect(excluded).toEqual({ noOutcome: 2, absent: 2, excused: 1, signalMissing: 2 });
  });

  it("leaves out a student with no mean, or no mean of the component", () => {
    const { excluded } = insightPairs([student(), student({ mean: 4 })], "retakes", { kind: "component", componentId: "c" });
    expect(excluded.noOutcome).toBe(2);
    expect(insightPairs([student({ mean: 4, signals: signals({ drillDays: null }) })], "drillDays", { kind: "mean" }).excluded.signalMissing).toBe(1);
  });
});

describe("insightAssociations", () => {
  it("gives every signal × outcome its n, exclusions, coefficient and groups", () => {
    const students = range(ASSOCIATION_MIN_PAIRS).map((i) => student({ mean: 1 + i / 3, signals: signals({ exercisesHandedIn: i, retakes: 0 }) }));
    students.push(student({ mean: null }));
    const list = insightAssociations(students, ["exercisesHandedIn", "retakes"], [{ kind: "mean" }]);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ signal: "exercisesHandedIn", outcome: { kind: "mean" }, n: 15, rho: 1, excluded: { noOutcome: 1 } });
    expect(list[0]!.groups).toMatchObject({ threshold: 7, atOrBelow: { n: 8 }, above: { n: 7 } });
    // Nobody retook: no variance, no coefficient, no second group.
    expect(list[1]).toMatchObject({ signal: "retakes", n: 15, rho: null, groups: null });
  });
});

describe("insightOutcomes", () => {
  it("lists the mean, then each component, then each exam, in the order given", () => {
    expect(insightOutcomes([{ id: "c1" }, { id: "c2" }], [{ activityId: "e1" }])).toEqual([
      { kind: "mean" },
      { kind: "component", componentId: "c1" },
      { kind: "component", componentId: "c2" },
      { kind: "exam", activityId: "e1" },
    ]);
    expect(insightOutcomes([], [])).toEqual([{ kind: "mean" }]);
  });
});

describe("exerciseSignals and exerciseFigures", () => {
  const attempts: EffortAttempt[] = [
    { enrollmentId: "a", exerciseId: "X", practice: false, endedAt: 10 },
    { enrollmentId: "a", exerciseId: "X", practice: false, endedAt: 20 },
    { enrollmentId: "a", exerciseId: "X", practice: false, endedAt: 30 },
    { enrollmentId: "a", exerciseId: "Y", practice: false, endedAt: 15 },
    { enrollmentId: "a", exerciseId: "X", practice: true, endedAt: 40 },
    { enrollmentId: "b", exerciseId: "X", practice: true, endedAt: 50 },
    { enrollmentId: "b", exerciseId: "X", practice: true, endedAt: 60 },
  ];

  it("counts the exercises handed in, the official attempts after the first, and the practice attempts apart", () => {
    const all = exerciseSignals(attempts, Infinity);
    expect(all.get("a")).toEqual({ exercisesHandedIn: 2, retakes: 2, practiceAttempts: 1 });
    expect(all.get("b")).toEqual({ exercisesHandedIn: 0, retakes: 0, practiceAttempts: 2 });
  });

  it("counts only what ended before the cut", () => {
    const before = exerciseSignals(attempts, 20);
    expect(before.get("a")).toEqual({ exercisesHandedIn: 2, retakes: 0, practiceAttempts: 0 });
    expect(before.has("b")).toBe(false);
  });

  it("sums an exercise's students and totals", () => {
    expect(exerciseFigures(attempts.filter((a) => a.exerciseId === "X"))).toEqual({
      handedIn: 1,
      retook: 1,
      practised: 2,
      retakes: 2,
      practiceAttempts: 3,
    });
    expect(exerciseFigures([])).toEqual({ handedIn: 0, retook: 0, practised: 0, retakes: 0, practiceAttempts: 0 });
  });
});

describe("columnFigures", () => {
  it("spreads the grades, an absence counted 1.0 as the gradebook's class mean counts it", () => {
    const figures = columnFigures([
      { kind: "grade", grade: 5 },
      { kind: "grade", grade: 4 },
      { kind: "grade", grade: 3.5 },
      { kind: "absent", grade: 1 },
      { kind: "excused", grade: null },
      { kind: "empty", grade: null },
    ]);
    expect(figures).toEqual({ n: 4, absent: 1, excused: 1, median: 3.75, p25: 2.88, p75: 4.25, min: 1, max: 5, passShare: 0.5 });
  });

  it("has no figure without a grade", () => {
    expect(columnFigures([{ kind: "excused", grade: null }])).toEqual({
      n: 0,
      absent: 0,
      excused: 1,
      median: null,
      p25: null,
      p75: null,
      min: null,
      max: null,
      passShare: null,
    });
  });
});

describe("over MCP (ADR-151)", () => {
  it("ends an unlock after its duration, from the closed list", () => {
    const now = new Date("2026-11-29T10:00:00.000Z");
    expect(INSIGHTS_UNLOCK_DURATIONS).toEqual(["1h", "24h", "7d"]);
    expect(INSIGHTS_UNLOCK_DEFAULT).toBe("24h");
    expect(unlockExpiry("1h", now).toISOString()).toBe("2026-11-29T11:00:00.000Z");
    expect(unlockExpiry("24h", now).toISOString()).toBe("2026-11-30T10:00:00.000Z");
    expect(unlockExpiry("7d", now).toISOString()).toBe("2026-12-06T10:00:00.000Z");
  });

  it("sorts the rows by handle, not by roster", () => {
    const rows = [{ handle: "ZZ22", mean: 4 }, { handle: "AB34", mean: 5 }, { handle: "M9QR", mean: null }];
    expect(byHandle(rows).map((r) => r.handle)).toEqual(["AB34", "M9QR", "ZZ22"]);
    expect(rows[0]!.handle).toBe("ZZ22");
  });

  it("hides a column of fewer than five grades from an assistant, its associations and its keys with it", () => {
    const column = (activityId: string, n: number, absent: number, title = activityId) => ({ activityId, title, n, absent, excused: 0, classMean: 4 });
    const exam = (activityId: string) => ({ kind: "exam" as const, activityId });
    const association = (outcome: InsightOutcome, below = SMALL_FIGURE_MIN, above = SMALL_FIGURE_MIN) => ({
      signal: "retakes",
      outcome,
      groups: { threshold: 1, atOrBelow: { n: below, mean: 4.2 }, above: { n: above, mean: 4.8 } },
    });
    const keyed = { big: 1, retake: 2, absent: 3 };
    const row = (componentMean: number | null) => ({ handle: "AB34", cells: keyed, signalsBefore: keyed, componentMeans: { comp: componentMean }, mean: 4 });
    const aggregates = {
      students: 6,
      classMean: 4.3,
      passing: 4,
      // Six sat `big`; `retake`, an individual retake named after its one student; `absent`, nobody sat it (n === absent).
      columns: [column("big", 6, 1), column("retake", 1, 0, "Individual retake Zuberbuehler"), column("absent", 6, 6)],
      associations: [association({ kind: "mean" }, SMALL_FIGURE_MIN, SMALL_FIGURE_MIN - 1), association(exam("big")), association(exam("retake")), association(exam("absent"))],
      components: [{ id: "comp", name: "Cours", classMean: 4.4 }, { id: "few", name: "Labo", classMean: 5 }],
    };
    const rows = [row(4), row(4.5), row(5), row(3.5), row(null), { ...row(4), componentMeans: { comp: 4, few: 5 } }];
    const view = assistantView(aggregates, rows);
    expect(view.class.columns.map((c) => c.activityId)).toEqual(["big"]);
    expect(JSON.stringify(view)).not.toContain("Zuberbuehler");
    expect(view.class.associations.map((a) => a.outcome)).toEqual([{ kind: "mean" }, exam("big")]);
    expect(view.class.associations[0]!.groups).toEqual({ threshold: 1, atOrBelow: { n: SMALL_FIGURE_MIN, mean: 4.2 }, above: { n: SMALL_FIGURE_MIN - 1, mean: null } });
    // Five students hold a mean of `comp`, one of `few`.
    expect(view.class.components).toEqual([{ id: "comp", name: "Cours", classMean: 4.4 }, { id: "few", name: "Labo", classMean: null }]);
    for (const r of view.rows) {
      expect(Object.keys(r.cells)).toEqual(["big"]);
      expect(Object.keys(r.signalsBefore)).toEqual(["big"]);
      expect(r.mean).toBe(4);
    }
    expect(view.rows[5]!.componentMeans).toEqual({ comp: 4, few: 5 });
    // Six students hold a mean: the class mean and the passing count stand; four would not.
    expect(view.class).toMatchObject({ classMean: 4.3, passing: 4 });
    expect(assistantView(aggregates, rows.slice(0, SMALL_FIGURE_MIN - 1)).class).toMatchObject({ classMean: null, passing: null });
    // A class of one: its class mean is its one student's mean, never sent.
    expect(assistantView({ ...aggregates, classMean: 4 }, [rows[0]!]).class).toMatchObject({ classMean: null, passing: null });
    expect(aggregates.columns).toHaveLength(3);
  });

});
