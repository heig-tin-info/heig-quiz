import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { endOfWeek, fromLocalInput, hourLabel, setDateFormat, timeOfDay, toLocalInput } from "./dates";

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
  it("is the coming Sunday at 23:55, on the calendar's five-minute step", () => {
    expect(local(endOfWeek(at(2, 9, 0)))).toEqual([8, 23, 55, 0]); // Monday
    expect(local(endOfWeek(at(4, 15, 30)))).toEqual([8, 23, 55, 0]); // Wednesday
    expect(local(endOfWeek(at(7, 23, 59)))).toEqual([8, 23, 55, 0]); // Saturday night
  });

  it("is today on a Sunday, the next Sunday once 23:55 has passed", () => {
    expect(local(endOfWeek(at(8, 8, 0)))).toEqual([8, 23, 55, 0]);
    expect(local(endOfWeek(at(8, 23, 54, 59)))).toEqual([8, 23, 55, 0]);
    expect(local(endOfWeek(at(8, 23, 56)))).toEqual([15, 23, 55, 0]);
  });
});

// The two transitions of 2027 in Zurich: 28 March, 02:00 CET becomes 03:00
// CEST; 31 October, 03:00 CEST becomes 02:00 CET (02:00-02:59 happens twice).
/** Runs the enclosing `describe` in `zone`: Node applies a change of `TZ` at once. */
function inZone(zone: string) {
  const before = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = zone;
  });
  afterAll(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });
}

describe("toLocalInput across a DST transition, in Europe/Zurich", () => {
  inZone("Europe/Zurich");

  it("runs in the zone it names", () => {
    expect(new Date("2027-01-15T12:00:00Z").getTimezoneOffset()).toBe(-60);
    expect(new Date("2027-07-15T12:00:00Z").getTimezoneOffset()).toBe(-120);
  });

  it("writes the wall time on either side of the spring transition", () => {
    expect(toLocalInput("2027-03-28T00:30:00Z")).toBe("2027-03-28T01:30"); // CET
    expect(toLocalInput("2027-03-28T00:59:00Z")).toBe("2027-03-28T01:59");
    expect(toLocalInput("2027-03-28T01:00:00Z")).toBe("2027-03-28T03:00"); // CEST
    expect(toLocalInput("2027-03-28T01:30:00Z")).toBe("2027-03-28T03:30");
  });

  it("writes the wall time on either side of the autumn transition", () => {
    expect(toLocalInput("2027-10-30T22:30:00Z")).toBe("2027-10-31T00:30"); // CEST
    expect(toLocalInput("2027-10-30T23:30:00Z")).toBe("2027-10-31T01:30");
    expect(toLocalInput("2027-10-31T00:30:00Z")).toBe("2027-10-31T02:30"); // CEST, the first 02:30
    expect(toLocalInput("2027-10-31T01:30:00Z")).toBe("2027-10-31T02:30"); // CET, the second
    expect(toLocalInput("2027-10-31T02:30:00Z")).toBe("2027-10-31T03:30");
  });

  it("reads back the instant it wrote, the repeated hour's second occurrence aside", () => {
    for (const iso of [
      "2027-03-28T00:30:00.000Z",
      "2027-03-28T01:30:00.000Z",
      "2027-10-30T23:30:00.000Z",
      "2027-10-31T00:30:00.000Z",
      "2027-10-31T02:30:00.000Z",
    ])
      expect(fromLocalInput(toLocalInput(iso))).toBe(iso);
    // 02:30 on 31 October names two instants; a local date-time cannot tell them apart, and reads as the first.
    expect(fromLocalInput(toLocalInput("2027-10-31T01:30:00.000Z"))).toBe("2027-10-31T00:30:00.000Z");
  });
});

// West of UTC the spring transition is the one that broke: 14 March 2027,
// 02:00 EST becomes 03:00 EDT in New York.
describe("toLocalInput across a DST transition, in America/New_York", () => {
  inZone("America/New_York");

  it("writes the wall time on either side of the spring transition", () => {
    expect(new Date("2027-01-15T12:00:00Z").getTimezoneOffset()).toBe(300);
    expect(toLocalInput("2027-03-14T06:30:00Z")).toBe("2027-03-14T01:30"); // EST
    expect(toLocalInput("2027-03-14T07:30:00Z")).toBe("2027-03-14T03:30"); // EDT
    expect(toLocalInput("2027-03-14T08:30:00Z")).toBe("2027-03-14T04:30");
  });
});
