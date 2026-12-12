import { describe, expect, it } from "vitest";

import { endOfWeek, hourLabel, setDateFormat, timeOfDay } from "./dates";

// Local dates, read back with local getters: the same in every zone.
const at = (d: number, h: number, m: number, s = 0) => new Date(2026, 10, d, h, m, s);
const local = (iso: string) => {
  const d = new Date(iso);
  return [d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()];
};

describe("timeOfDay", () => {
  it("writes the local time in the account's format", () => {
    const ms = at(2, 14, 5).getTime();
    expect(timeOfDay(ms)).toBe("14:05");
    setDateFormat("us");
    expect(timeOfDay(ms)).toBe("2:05 PM");
    setDateFormat(null);
  });
});

describe("hourLabel", () => {
  it("writes an hour of a list as the account does", () => {
    expect(hourLabel(9)).toBe("09");
    setDateFormat("us");
    expect([hourLabel(0), hourLabel(9), hourLabel(12), hourLabel(23)]).toEqual(["12 AM", "9 AM", "12 PM", "11 PM"]);
    setDateFormat(null);
  });
});

describe("endOfWeek", () => {
  it("is the coming Sunday at 23:59", () => {
    expect(local(endOfWeek(at(2, 9, 0)))).toEqual([8, 23, 59, 0]); // Monday
    expect(local(endOfWeek(at(4, 15, 30)))).toEqual([8, 23, 59, 0]); // Wednesday
    expect(local(endOfWeek(at(7, 23, 59)))).toEqual([8, 23, 59, 0]); // Saturday night
  });

  it("is today on a Sunday, the next Sunday once 23:59 has passed", () => {
    expect(local(endOfWeek(at(8, 8, 0)))).toEqual([8, 23, 59, 0]);
    expect(local(endOfWeek(at(8, 23, 58, 59)))).toEqual([8, 23, 59, 0]);
    expect(local(endOfWeek(at(8, 23, 59, 30)))).toEqual([15, 23, 59, 0]);
  });
});

describe("endOfWeek on the Schedule card's five-minute step", () => {
  it("is the coming Sunday at 23:55, and the next one once that has passed", () => {
    expect(local(endOfWeek(at(4, 15, 30), 55))).toEqual([8, 23, 55, 0]);
    expect(local(endOfWeek(at(8, 23, 56), 55))).toEqual([15, 23, 55, 0]);
  });
});
