import { describe, expect, it } from "vitest";

import {
  accommodationsOf,
  periodState,
  schedulePreview,
  type ScheduleInput,
  type SchedulePreview,
} from "./schedulePreview.js";

const at = (hm: string, day = "2026-12-14") => new Date(`${day}T${hm}:00Z`);
const MIN = 60;
const none = { count: 0, maxPercent: 0 };
const third = { count: 2, maxPercent: 33 };

const input = (over: Partial<ScheduleInput>): ScheduleInput => ({
  clock: "scheduled",
  timing: "duration",
  opensAt: at("10:00"),
  closesAt: at("11:00"),
  closesAtShiftS: 0,
  durationS: 45 * MIN,
  accommodations: none,
  ...over,
});

function as<K extends SchedulePreview["kind"]>(preview: SchedulePreview, kind: K): Extract<SchedulePreview, { kind: K }> {
  expect(preview.kind).toBe(kind);
  return preview as Extract<SchedulePreview, { kind: K }>;
}

/** A row in a line: its kind, accommodation, start, end, minutes worked and whether the closing cut it. */
const line = (r: { kind: string; percent: number; start: Date; end: Date; workS: number; cut: boolean }) =>
  `${r.kind}${r.percent ? `+${r.percent}` : ""} ${r.start.toISOString().slice(11, 16)}-${r.end.toISOString().slice(11, 19)} ${r.workS / MIN}${r.cut ? " cut" : ""}`;

describe("accommodationsOf", () => {
  const roster = [
    { id: "a", staff: false, timeBonusPercent: 25 },
    { id: "b", staff: false, timeBonusPercent: 50 },
    { id: "c", staff: false, timeBonusPercent: 0 },
    { id: "t", staff: true, timeBonusPercent: 100 },
  ];

  it("counts the students with one and takes the largest, the staff's seats never", () => {
    expect(accommodationsOf(roster, null)).toEqual({ count: 2, maxPercent: 50 });
  });

  it("reads only the audience of a partial-audience exam", () => {
    expect(accommodationsOf(roster, ["a", "c", "t"])).toEqual({ count: 1, maxPercent: 25 });
    expect(accommodationsOf(roster, ["c"])).toEqual(none);
  });
});

describe("periodState", () => {
  it("needs both ends in Automatic, refuses only a reversed pair in Live", () => {
    expect(periodState("scheduled", at("10:00"), at("11:00"))).toBe("writable");
    expect(periodState("scheduled", at("10:00"), null)).toBe("incomplete");
    expect(periodState("scheduled", null, null)).toBe("incomplete");
    expect(periodState("live", null, at("11:00"))).toBe("writable");
    expect(periodState("live", at("10:00"), null)).toBe("writable");
    expect(periodState("live", at("10:00"), at("10:00"))).toBe("reversed");
    expect(periodState("scheduled", at("10:00"), at("09:00"))).toBe("reversed");
  });
});

describe("schedulePreview, Automatic with a limit", () => {
  it("runs the limit from each start and cuts it at the closing", () => {
    const p = as(schedulePreview(input({})), "limited");
    expect(p.rows.map(line)).toEqual([
      "opening 10:00-10:45:00 45",
      "lastFull 10:15-11:00:00 45",
      "late 10:17-11:00:00 43 cut",
    ]);
    expect(p.lastFullStart).toEqual(at("10:15"));
    expect(p.windowS).toBe(60 * MIN);
    expect(p.accommodation).toBeNull();
    expect(p.warning).toBeNull();
    expect(p.bars).toBe(true);
  });

  it("adds the largest accommodation after the cut, and tells until when", () => {
    const p = as(schedulePreview(input({ accommodations: third })), "limited");
    expect(p.rows.map(line)).toEqual([
      "opening 10:00-10:45:00 45",
      "lastFull 10:15-11:00:00 45",
      "late 10:17-11:00:00 43 cut",
      "opening+33 10:00-10:59:51 59.85",
      "late+33 10:17-11:14:51 57.85 cut",
    ]);
    // 33 % of 45 minutes after the closing.
    expect(p.accommodation).toEqual({ count: 2, percent: 33, bonusS: 891, until: new Date(at("11:00").getTime() + 891_000) });
  });

  it("warns of a window that equals the limit, with no last full start, and offers a margin", () => {
    const p = as(schedulePreview(input({ closesAt: at("10:45") })), "limited");
    expect(p.rows.map(line)).toEqual(["opening 10:00-10:45:00 45", "late 10:02-10:45:00 43 cut"]);
    expect(p.lastFullStart).toBeNull();
    expect(p.warning).toEqual({ kind: "equal", opensAt: at("10:00"), closesAt: at("10:45"), margin: at("10:50") });
  });

  it("puts the margin at the opening + the limit + 5 min, rounded UP to five minutes", () => {
    const margin = (opensAt: Date, closesAt: Date, limit: number) =>
      as(schedulePreview(input({ opensAt, closesAt, durationS: limit * MIN })), "limited").warning?.margin;
    expect(margin(at("10:00"), at("10:43"), 43)).toEqual(at("10:50"));
    expect(margin(at("10:03"), at("10:10"), 10)).toEqual(at("10:20"));
    expect(margin(new Date(at("10:00").getTime() + 1000), at("10:05"), 10)).toEqual(at("10:20"));
  });

  it("warns of a window shorter than the limit: even a start at the opening is cut", () => {
    const p = as(schedulePreview(input({ closesAt: at("10:30") })), "limited");
    expect(p.rows.map(line)).toEqual(["opening 10:00-10:30:00 30 cut", "late 10:02-10:30:00 28 cut"]);
    expect(p.warning).toEqual({ kind: "shorter", opensAt: at("10:00"), closesAt: at("10:30"), margin: at("10:50") });
  });

  it("drops the late row when two minutes later is the closing already", () => {
    const p = as(schedulePreview(input({ closesAt: at("10:01"), durationS: MIN })), "limited");
    expect(p.rows.map(line)).toEqual(["opening 10:00-10:01:00 1"]);
  });

  it("draws bars up to a window eight limits long, text beyond", () => {
    expect(as(schedulePreview(input({ closesAt: at("16:00") })), "limited").bars).toBe(true);
    expect(as(schedulePreview(input({ closesAt: at("16:01") })), "limited").bars).toBe(false);
  });

  it("says nothing without both ends or without the minutes", () => {
    expect(schedulePreview(input({ closesAt: null }))).toEqual({ kind: "incomplete" });
    expect(schedulePreview(input({ opensAt: null }))).toEqual({ kind: "incomplete" });
    expect(schedulePreview(input({ durationS: null }))).toEqual({ kind: "incomplete" });
    expect(schedulePreview(input({ durationS: 0 }))).toEqual({ kind: "incomplete" });
  });

  it("refuses a closing that is not after the opening", () => {
    expect(schedulePreview(input({ closesAt: at("10:00") }))).toEqual({ kind: "reversed" });
    expect(schedulePreview(input({ closesAt: at("09:00") }))).toEqual({ kind: "reversed" });
  });
});

describe("schedulePreview, Automatic without a limit", () => {
  const deadline = (over: Partial<ScheduleInput>) => input({ timing: "deadline", durationS: null, ...over });

  it("keeps everyone until the closing", () => {
    expect(schedulePreview(deadline({}))).toEqual({ kind: "deadline", windowS: 60 * MIN, closesAt: at("11:00"), accommodation: null });
  });

  it("counts an accommodation on the announced window (D8)", () => {
    const p = as(schedulePreview(deadline({ accommodations: { count: 1, maxPercent: 50 } })), "deadline");
    expect(p.accommodation).toEqual({ count: 1, percent: 50, bonusS: 30 * MIN, until: at("11:30") });
  });

  it("counts it on the announced window: +10 min to all before the start adds nothing to it (D8, #253)", () => {
    // A 60-minute window closed at 11:10 by "+10 min to all": 33 % of 60 min, not of 70.
    const p = as(
      schedulePreview(deadline({ closesAt: at("11:10"), closesAtShiftS: 10 * MIN, accommodations: { count: 1, maxPercent: 33 } })),
      "deadline",
    );
    expect(p.windowS).toBe(60 * MIN);
    expect(p.accommodation).toEqual({ count: 1, percent: 33, bonusS: 1188, until: new Date(at("11:10").getTime() + 1188_000) });
    expect(p.accommodation!.until!.getTime() - at("11:10").getTime()).toBeLessThan(20 * MIN * 1000);
  });

  it("says nothing without both ends", () => {
    expect(schedulePreview(deadline({ opensAt: null }))).toEqual({ kind: "incomplete" });
  });

  it("is read by its timing even on a Live clock", () => {
    expect(schedulePreview(deadline({ clock: "live", closesAt: null }))).toEqual({ kind: "incomplete" });
    expect(schedulePreview(deadline({ clock: "live" })).kind).toBe("deadline");
  });
});

describe("schedulePreview, Live with a limit", () => {
  const live = (over: Partial<ScheduleInput>) => input({ clock: "live", ...over });

  it("words it from the planned time, the closing at the latest cutting a late start as in Automatic", () => {
    const p = as(schedulePreview(live({ accommodations: third })), "limited");
    expect(p.clock).toBe("live");
    expect(p.opensAt).toEqual(at("10:00"));
    expect(p.lastFullStart).toEqual(at("10:15"));
    expect(p.rows.map(line)).toEqual([
      "opening 10:00-10:45:00 45",
      "lastFull 10:15-11:00:00 45",
      "late 10:17-11:00:00 43 cut",
      "opening+33 10:00-10:59:51 59.85",
      "late+33 10:17-11:14:51 57.85 cut",
    ]);
    expect(p.accommodation).toEqual({ count: 2, percent: 33, bonusS: 891, until: new Date(at("11:00").getTime() + 891_000) });
    expect(p.warning).toBeNull();
  });

  it("has no rows without a planned time, and no 'until' without a safety deadline", () => {
    const p = as(schedulePreview(live({ opensAt: null, closesAt: null, accommodations: third })), "limited");
    expect(p.rows).toEqual([]);
    expect(p.bars).toBe(false);
    expect(p.accommodation).toEqual({ count: 2, percent: 33, bonusS: 891, until: null });
    expect(p.warning).toBeNull();
  });

  it("runs the whole limit with no safety deadline", () => {
    const p = as(schedulePreview(live({ closesAt: null })), "limited");
    expect(p.rows.map(line)).toEqual(["opening 10:00-10:45:00 45"]);
    expect(p.lastFullStart).toBeNull();
    expect(p.windowS).toBeNull();
  });

  it("warns when the safety deadline is no later than the planned time plus the limit", () => {
    expect(as(schedulePreview(live({ closesAt: at("10:45") })), "limited").warning).toMatchObject({ kind: "equal", margin: at("10:50") });
    expect(as(schedulePreview(live({ closesAt: at("10:20") })), "limited").warning).toMatchObject({ kind: "shorter", margin: at("10:50") });
    expect(schedulePreview(live({ closesAt: at("09:00") }))).toEqual({ kind: "reversed" });
  });
});

describe("schedulePreview, Live without a limit", () => {
  const manual = (over: Partial<ScheduleInput>) => input({ clock: "live", timing: "manual", durationS: null, ...over });

  it("gives an accommodation nothing: bonusSeconds is 0, the safety deadline ends everyone", () => {
    const p = as(schedulePreview(manual({ accommodations: third })), "manual");
    expect(p).toEqual({ kind: "manual", closesAt: at("11:00"), accommodation: { count: 2, percent: 33, bonusS: 0, until: at("11:00") } });
  });

  it("has no end at all without a safety deadline", () => {
    expect(schedulePreview(manual({ closesAt: null, opensAt: null, accommodations: third }))).toEqual({
      kind: "manual",
      closesAt: null,
      accommodation: { count: 2, percent: 33, bonusS: 0, until: null },
    });
    expect(schedulePreview(manual({ closesAt: null }))).toEqual({ kind: "manual", closesAt: null, accommodation: null });
  });
});
