import { describe, expect, it } from "vitest";

import {
  closeRefusal,
  deadlineFollowsStart,
  editableProjectFields,
  gradingModeRefusal,
  patchedDraftDates,
  PROJECT_PATCH_FIELDS,
  projectFieldRefusal,
  type ProjectDatesLike,
  type ProjectLifeLike,
} from "./projectPatch.js";

const NOW = new Date("2026-10-02T10:00:00Z");
const LATER = new Date("2026-10-20T22:00:00Z");
const EARLIER = new Date("2026-10-01T22:00:00Z");

const project = (over: Partial<ProjectLifeLike> = {}): ProjectLifeLike => ({
  state: "published",
  deadlineAt: LATER,
  released: false,
  gradingMode: "auto",
  ...over,
});

describe("projectFieldRefusal (F-PROJ-03)", () => {
  it("lets a draft change everything", () => {
    expect(editableProjectFields(project({ state: "draft", deadlineAt: EARLIER }), NOW)).toEqual([...PROJECT_PATCH_FIELDS]);
  });

  it("lets a scheduled project change like a draft, its start choice locked to a date (ADR-127 §4)", () => {
    const scheduled = project({ state: "scheduled" });
    expect(editableProjectFields(scheduled, NOW)).toEqual(PROJECT_PATCH_FIELDS.filter((f) => f !== "publishMode" && f !== "durationMinutes"));
    expect(projectFieldRefusal(scheduled, "publishMode", NOW, "manual")).toBe("publish_mode_frozen");
    expect(projectFieldRefusal(scheduled, "groupSetId", NOW)).toBeNull();
    expect(gradingModeRefusal(scheduled, "none")).toBeNull();
  });

  it("keeps the name, the protected files, the deadline and its strategy open once published", () => {
    expect(editableProjectFields(project(), NOW)).toEqual(["name", "deadlineAt", "deadlineStrategy", "protectedFiles", "testsCriterion", "identityCriterion", "buildCommand", "testCommand", "evidenceOutputs", "contestationDays"]);
  });

  it("keeps the contestation window's days open until the first release (ADR-139 §13)", () => {
    expect(projectFieldRefusal(project({ state: "locked" }), "contestationDays", NOW)).toBeNull();
    expect(projectFieldRefusal(project({ state: "locked", released: true }), "contestationDays", NOW)).toBe("released");
  });

  it("freezes the publication mode and its duration at publication", () => {
    expect(projectFieldRefusal(project(), "publishMode", NOW)).toBe("publish_mode_frozen");
    expect(projectFieldRefusal(project(), "durationMinutes", NOW)).toBe("publish_mode_frozen");
  });

  it("freezes the grace, the grading, the start and the groups at publication (ADR-048)", () => {
    for (const field of ["startAt", "graceMinutes", "gradingMode", "gradingScale", "groupMode", "groupSetId"] as const) {
      expect(projectFieldRefusal(project(), field, NOW), field).toBe("not_draft");
    }
  });

  it("freezes the deadline strategy at the deadline, applied or not", () => {
    expect(projectFieldRefusal(project({ deadlineAt: NOW }), "deadlineStrategy", NOW)).toBe("strategy_frozen");
    expect(projectFieldRefusal(project({ state: "locked" }), "deadlineStrategy", NOW)).toBe("strategy_frozen");
  });

  it("still moves a deadline already applied: the reopen (M3-05a)", () => {
    expect(projectFieldRefusal(project({ state: "locked", deadlineAt: EARLIER }), "deadlineAt", NOW)).toBeNull();
    expect(projectFieldRefusal(project({ state: "locked" }), "deadlineAt", NOW)).toBeNull();
    expect(editableProjectFields(project({ state: "locked", deadlineAt: EARLIER, released: true }), NOW)).toEqual(["name", "deadlineAt", "protectedFiles", "testsCriterion", "identityCriterion", "buildCommand", "testCommand", "evidenceOutputs"]);
    // Not released: the grading mode may still go into or out of `criteria` (ADR-106 §1).
    expect(editableProjectFields(project({ state: "locked", deadlineAt: EARLIER }), NOW)).toContain("gradingMode");
  });
});

describe("gradingModeRefusal (ADR-106 §1)", () => {
  it("lets a draft take any mode", () => {
    expect(gradingModeRefusal(project({ state: "draft" }), "none")).toBeNull();
  });

  it("lets an unreleased locked project go into or out of criteria, and nothing else", () => {
    const locked = project({ state: "locked" });
    expect(gradingModeRefusal(locked, "criteria")).toBeNull();
    expect(gradingModeRefusal(locked, "none")).toBe("not_draft");
    expect(gradingModeRefusal(project({ state: "locked", gradingMode: "criteria" }), "auto")).toBeNull();
    expect(projectFieldRefusal(locked, "gradingMode", NOW, "criteria")).toBeNull();
  });

  it("refuses a published project and a released one", () => {
    expect(gradingModeRefusal(project(), "criteria")).toBe("not_draft");
    expect(gradingModeRefusal(project({ state: "locked", released: true }), "criteria")).toBe("released");
  });
});

describe("deadlineFollowsStart", () => {
  it("wants the deadline strictly after the start", () => {
    expect(deadlineFollowsStart(EARLIER, LATER)).toBe(true);
    expect(deadlineFollowsStart(LATER, LATER)).toBe(false);
    expect(deadlineFollowsStart(LATER, EARLIER)).toBe(false);
  });
});

describe("patchedDraftDates (F-PROJ-03)", () => {
  const manual: ProjectDatesLike = { state: "draft", publishMode: "manual", startAt: EARLIER, deadlineAt: LATER, durationMinutes: null };
  const scheduled: ProjectDatesLike = { state: "scheduled", publishMode: "scheduled", startAt: new Date("2026-10-10T08:00:00Z"), deadlineAt: LATER, durationMinutes: null };
  const FUTURE = new Date("2026-10-05T08:00:00Z");

  it("keeps a provisional deadline for a duration, from now", () => {
    expect(patchedDraftDates(manual, { durationMinutes: 90 }, NOW)).toEqual({
      ok: true,
      startAt: EARLIER,
      deadlineAt: new Date(NOW.getTime() + 90 * 60_000),
    });
  });

  it("refuses a scheduled project's start moved to the past; a draft may hold a past date (ADR-127 §10)", () => {
    expect(patchedDraftDates(manual, { publishMode: "scheduled" }, NOW)).toEqual({ ok: true, startAt: EARLIER, deadlineAt: LATER });
    expect(patchedDraftDates({ ...scheduled, state: "draft" }, { startAt: EARLIER }, NOW)).toEqual({ ok: true, startAt: EARLIER, deadlineAt: LATER });
    expect(patchedDraftDates(scheduled, { startAt: EARLIER }, NOW)).toEqual({ ok: false, refusal: "start_past" });
    expect(patchedDraftDates(manual, { publishMode: "scheduled", startAt: FUTURE }, NOW)).toEqual({ ok: true, startAt: FUTURE, deadlineAt: LATER });
  });

  it("resets the start to now when back to manual", () => {
    expect(patchedDraftDates(scheduled, { publishMode: "manual" }, NOW)).toEqual({ ok: true, startAt: NOW, deadlineAt: LATER });
  });

  it("refuses a kept deadline that is not ahead on the switch to manual, a past deadline, a duration with a schedule, a deadline before the start", () => {
    const stale = { ...scheduled, state: "draft" as const, startAt: EARLIER, deadlineAt: new Date("2026-10-02T09:00:00Z") };
    expect(patchedDraftDates(stale, { publishMode: "manual" }, NOW)).toEqual({ ok: false, refusal: "deadline_past" });
    expect(patchedDraftDates(manual, { deadlineAt: EARLIER }, NOW)).toEqual({ ok: false, refusal: "deadline_past" });
    expect(patchedDraftDates({ ...manual, durationMinutes: 60 }, { publishMode: "scheduled" }, NOW)).toEqual({ ok: false, refusal: "duration_needs_manual" });
    expect(patchedDraftDates(scheduled, { deadlineAt: FUTURE }, NOW)).toEqual({ ok: false, refusal: "deadline_before_start" });
  });
});

describe("closeRefusal (#1147)", () => {
  const open = { state: "published" as const, deadlineAt: LATER, archived: false };

  it("lets a published project whose deadline lies ahead be closed, nothing else", () => {
    expect(closeRefusal(open, NOW)).toBeNull();
    expect(closeRefusal({ ...open, deadlineAt: NOW }, NOW)).toBe("not_open");
    expect(closeRefusal({ ...open, deadlineAt: EARLIER }, NOW)).toBe("not_open");
    for (const state of ["draft", "scheduled", "locked"] as const) expect(closeRefusal({ ...open, state }, NOW)).toBe("not_open");
    expect(closeRefusal({ ...open, archived: true }, NOW)).toBe("project_archived");
  });
});
