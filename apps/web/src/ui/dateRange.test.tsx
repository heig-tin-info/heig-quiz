import { describe, expect, it } from "vitest";

import { addDays, addMonths, keyMove, monthWeeks } from "./dateRange";

/*
 * The month calendar's arithmetic: the days, the months, the weeks, and
 * where a key moves the focused day. The grid itself is driven through
 * `PeriodField` (`period.test.tsx`).
 */

describe("calendar arithmetic", () => {
  it("moves by days and by months, clamping to the month's last day", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-01-15", -1)).toBe("2025-12-15");
  });

  it("lays a month out in weeks that start on the asked day", () => {
    // October 2026 starts on a Thursday.
    const monday = monthWeeks("2026-10-14", 1);
    expect(monday[0]!.findIndex(Boolean)).toBe(3);
    expect(monday.flat().filter(Boolean)).toHaveLength(31);
    expect(monthWeeks("2026-10-14", 0)[0]!.findIndex(Boolean)).toBe(4);
  });

  it("moves the focused day by the grid's keys, and ignores the others", () => {
    // Wednesday 14 October 2026, weeks from Monday.
    expect(keyMove("ArrowLeft", false, "2026-10-14", 1)).toBe("2026-10-13");
    expect(keyMove("ArrowDown", false, "2026-10-14", 1)).toBe("2026-10-21");
    expect(keyMove("PageUp", false, "2026-10-14", 1)).toBe("2026-09-14");
    expect(keyMove("PageDown", true, "2026-10-14", 1)).toBe("2027-10-14");
    expect(keyMove("Home", false, "2026-10-14", 1)).toBe("2026-10-12");
    expect(keyMove("End", false, "2026-10-14", 1)).toBe("2026-10-18");
    expect(keyMove("Home", false, "2026-10-14", 0)).toBe("2026-10-11");
    expect(keyMove("Enter", false, "2026-10-14", 1)).toBeNull();
  });
});
