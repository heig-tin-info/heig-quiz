import { describe, expect, it } from "vitest";

import {
  ACCOUNT_KINDS,
  channelLocked,
  DEFAULT_CHANNEL_ENABLED,
  GITHUB_KINDS,
  isDiscreetKind,
  kindChannels,
  LOCKED_CHANNELS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_KINDS,
  notificationKindsFor,
  NotificationPayload,
  NotificationPreferencePut,
  SURVEY_KINDS,
} from "./notifications.js";

describe("DEFAULT_CHANNEL_ENABLED — the defaults per kind (ADR-030, #198)", () => {
  // The decision itself, in one place (ADR-030, #198 §c §h, ADR-055 §5): a row per kind, every channel in each row.
  it("is this table, kind by kind", () => {
    const on = { bell: true, email: true, teams: true };
    const appOnly = { bell: true, email: false, teams: false };
    expect(DEFAULT_CHANNEL_ENABLED).toEqual({
      results_released: on,
      activity_scheduled: appOnly,
      activity_available: on,
      deadline_approaching: on,
      survey_reminder: { bell: true, email: true, teams: false },
      results_updated: appOnly,
      contestation_resolved: on,
      project_scheduled: appOnly,
      project_published: appOnly,
      project_deadline_reminder: on,
      project_repo_invited: on,
      project_grade_final: on,
      project_contestation_resolved: on,
      impersonation_ended: appOnly,
      student_joined: appOnly,
      roster_conflict: on,
      grading_ready: on,
      contestation_filed: appOnly,
      project_contestation_filed: appOnly,
      project_deadline_applied: appOnly,
      project_provision_failed: on,
      github_org_lost: on,
      survey_changed_by_assistant: { bell: true, email: true, teams: false },
      pool_shared: on,
      pool_ownership: on,
      pool_question_added: appOnly,
      question_reported: appOnly,
      question_report_resolved: on,
      pool_unpublished: on,
      system_alert: { bell: true, email: true, teams: false },
      account_dormant: { bell: false, email: true, teams: false },
    });
  });

  it("keeps the app on for every kind the bell carries: a default never hides a notification", () => {
    for (const kind of NOTIFICATION_KINDS) {
      if (kindChannels(kind).includes("bell")) expect(DEFAULT_CHANNEL_ENABLED[kind].bell, kind).toBe(true);
    }
  });

  it("keeps system_alert out of Teams whatever the toggle (ADR-055 §5)", () => {
    expect(kindChannels("system_alert")).toEqual(["bell", "email"]);
    expect(kindChannels("results_released")).toEqual(NOTIFICATION_CHANNELS);
  });

  it("never enables by default a channel a kind may not use", () => {
    for (const kind of NOTIFICATION_KINDS) {
      for (const channel of NOTIFICATION_CHANNELS) {
        if (!kindChannels(kind).includes(channel)) expect(DEFAULT_CHANNEL_ENABLED[kind][channel], `${kind}.${channel}`).toBe(false);
      }
    }
  });
});

describe("system_alert — the payload", () => {
  it("names checks by key only, and refuses an empty list", () => {
    const payload = { kind: "system_alert", state: "failing", checks: ["disk", "runner"] };
    expect(NotificationPayload.parse(payload)).toEqual(payload);
    expect(NotificationPayload.safeParse({ ...payload, checks: [] }).success).toBe(false);
    expect(NotificationPayload.safeParse({ ...payload, checks: ["nope"] }).success).toBe(false);
  });
});

describe("impersonation_ended — a session opened in the student's name (ADR-034 §6)", () => {
  it("carries the role and two times, never who acted", () => {
    const payload = {
      kind: "impersonation_ended",
      actorRole: "admin",
      openedAt: "2026-10-15T08:00:00.000Z",
      closedAt: "2026-10-15T08:20:00.000Z",
    };
    expect(NotificationPayload.parse(payload)).toEqual(payload);
    // A stray actor id is dropped, never carried.
    expect(NotificationPayload.parse({ ...payload, actorUserId: "11111111-1111-4111-8111-111111111111" })).toEqual(payload);
    expect(NotificationPayload.safeParse({ ...payload, actorRole: "student" }).success).toBe(false);
  });
});

describe("account_dormant — the account's lifecycle e-mail (ADR-117 §4)", () => {
  it("is an e-mail only, about the account, with no toggle anyone may send", () => {
    expect(ACCOUNT_KINDS).toEqual(["account_dormant"]);
    expect(kindChannels("account_dormant")).toEqual(["email"]);
    expect(DEFAULT_CHANNEL_ENABLED.account_dormant).toEqual({ bell: false, email: true, teams: false });
    for (const enabled of [true, false]) {
      expect(NotificationPreferencePut.safeParse({ kind: "account_dormant", channel: "email", enabled }).success).toBe(false);
    }
    expect(NotificationPreferencePut.safeParse({ kind: "pool_shared", channel: "email", enabled: false }).success).toBe(true);
  });

  it("names its stage and nothing else", () => {
    expect(NotificationPayload.parse({ kind: "account_dormant", state: "notice" })).toEqual({ kind: "account_dormant", state: "notice" });
    expect(NotificationPayload.safeParse({ kind: "account_dormant", state: "gone" }).success).toBe(false);
  });

  it("is never a row of the settings grid, whatever the account", () => {
    for (const role of ["student", "teacher", "admin"] as const) {
      for (const seat of [false, true]) {
        expect(notificationKindsFor({ role, studentSeat: seat, staffSeat: false, courseSeat: seat, platform: { github: true, surveys: true } })).not.toContain("account_dormant");
      }
    }
  });
});

describe("notificationKindsFor — the rows of the settings grid (#277)", () => {
  const SEAT_KINDS = [
    "results_released",
    "activity_scheduled",
    "activity_available",
    "deadline_approaching",
    "survey_reminder",
    "results_updated",
    "contestation_resolved",
    "project_scheduled",
    "project_published",
    "project_deadline_reminder",
    "project_repo_invited",
    "project_grade_final",
    "project_contestation_resolved",
    "impersonation_ended",
  ];
  const COURSE_KINDS = [
    "student_joined",
    "roster_conflict",
    "grading_ready",
    "contestation_filed",
    "project_contestation_filed",
    "project_deadline_applied",
    "project_provision_failed",
    "github_org_lost",
    "survey_changed_by_assistant",
  ];
  const POOL_KINDS = ["pool_shared", "pool_ownership", "pool_question_added", "question_reported", "question_report_resolved", "pool_unpublished"];
  const STAFF_KINDS = [...COURSE_KINDS, ...POOL_KINDS];
  const ADMIN_KINDS = ["system_alert"];

  it("gives a student the seat kinds, with or without a claimed seat", () => {
    expect(notificationKindsFor({ role: "student", studentSeat: false, staffSeat: false, courseSeat: false, platform: { github: true, surveys: true } })).toEqual(SEAT_KINDS);
    expect(notificationKindsFor({ role: "student", studentSeat: true, staffSeat: false, courseSeat: false, platform: { github: true, surveys: true } })).toEqual(SEAT_KINDS);
  });

  it("gives a teacher without a student seat the staff kinds, course seat or not", () => {
    expect(notificationKindsFor({ role: "teacher", studentSeat: false, staffSeat: false, courseSeat: false, platform: { github: true, surveys: true } })).toEqual(STAFF_KINDS);
    expect(notificationKindsFor({ role: "teacher", studentSeat: false, staffSeat: false, courseSeat: true, platform: { github: true, surveys: true } })).toEqual(STAFF_KINDS);
  });

  it("gives an admin the course kinds only while holding a course seat (#287)", () => {
    expect(notificationKindsFor({ role: "admin", studentSeat: false, staffSeat: false, courseSeat: false, platform: { github: true, surveys: true } })).toEqual([
      ...POOL_KINDS,
      ...ADMIN_KINDS,
    ]);
    expect(notificationKindsFor({ role: "admin", studentSeat: false, staffSeat: false, courseSeat: true, platform: { github: true, surveys: true } })).toEqual([
      ...STAFF_KINDS,
      ...ADMIN_KINDS,
    ]);
  });

  it("gives a teacher on a staff seat only the kinds of their own attempts (ADR-018, 2026-11-17)", () => {
    expect(notificationKindsFor({ role: "teacher", studentSeat: false, staffSeat: true, courseSeat: true, platform: { github: true, surveys: true } })).toEqual([
      "results_released",
      "deadline_approaching",
      "results_updated",
      ...STAFF_KINDS,
    ]);
    // A student seat beside it gives every seat kind, as before.
    expect(notificationKindsFor({ role: "teacher", studentSeat: true, staffSeat: true, courseSeat: false, platform: { github: true, surveys: true } })).toEqual(
      notificationKindsFor({ role: "teacher", studentSeat: true, staffSeat: false, courseSeat: false, platform: { github: true, surveys: true } }),
    );
  });

  it("gives the admin kinds to an admin only", () => {
    expect(notificationKindsFor({ role: "teacher", studentSeat: true, staffSeat: false, courseSeat: true, platform: { github: true, surveys: true } })).not.toContain("system_alert");
  });

  it("gives a teacher on a roster every kind but the admin and account ones, and an admin every kind but the account ones, in the catalogue order", () => {
    const listed = NOTIFICATION_KINDS.filter((k) => !ACCOUNT_KINDS.includes(k));
    expect(notificationKindsFor({ role: "teacher", studentSeat: true, staffSeat: false, courseSeat: false, platform: { github: true, surveys: true } })).toEqual(
      listed.filter((k) => !ADMIN_KINDS.includes(k)),
    );
    expect(notificationKindsFor({ role: "admin", studentSeat: true, staffSeat: false, courseSeat: true, platform: { github: true, surveys: true } })).toEqual(listed);
  });

  it("hides the project kinds on a platform without Quiz's GitHub App: a toggle that does nothing is a lie (F-NOTIF-13)", () => {
    const shown = notificationKindsFor({ role: "admin", studentSeat: true, staffSeat: false, courseSeat: true, platform: { github: false, surveys: true } });
    const gated: readonly string[] = GITHUB_KINDS;
    expect(shown).toEqual(NOTIFICATION_KINDS.filter((k) => !gated.includes(k) && !ACCOUNT_KINDS.includes(k)));
    for (const kind of GITHUB_KINDS) expect(shown).not.toContain(kind);
    // Every project kind is gated, and the lost organization with them.
    for (const kind of NOTIFICATION_KINDS) {
      if (kind.startsWith("project_")) expect(gated, kind).toContain(kind);
    }
    expect(gated).toContain("github_org_lost");
    expect(GITHUB_KINDS).toHaveLength(10);
  });
});

describe("the project kinds (F-NOTIF-13, D18)", () => {
  it("are on by e-mail and Teams for what must not be missed, off for the news that can wait", () => {
    for (const kind of ["project_deadline_reminder", "project_repo_invited", "project_grade_final", "project_provision_failed", "github_org_lost"] as const) {
      expect(DEFAULT_CHANNEL_ENABLED[kind], kind).toEqual({ bell: true, email: true, teams: true });
    }
    for (const kind of ["project_scheduled", "project_published", "project_deadline_applied"] as const) {
      expect(DEFAULT_CHANNEL_ENABLED[kind], kind).toEqual({ bell: true, email: false, teams: false });
    }
  });

  it("carry ids, a title and counts, never a score nor a student", () => {
    const project = { projectId: "11111111-1111-4111-8111-111111111111", projectTitle: "Lab 1" };
    expect(NotificationPayload.parse({ kind: "project_published", ...project })).toEqual({ kind: "project_published", ...project });
    // The unlinked variant carries a boolean and nothing else (M3-14d, N-SEC-20).
    const unlinked = { kind: "project_published", ...project, githubLinked: false };
    expect(NotificationPayload.parse(unlinked)).toEqual(unlinked);
    expect(NotificationPayload.safeParse({ ...unlinked, githubLinked: true }).success).toBe(false);
    // ADR-127: the start it opens at, and the same unlinked variant.
    const scheduled = { kind: "project_scheduled", ...project, startAt: "2026-11-06T15:30:00.000Z", githubLinked: false };
    expect(NotificationPayload.parse(scheduled)).toEqual(scheduled);
    expect(NotificationPayload.safeParse({ kind: "project_scheduled", ...project }).success).toBe(false);
    const failed = { kind: "project_provision_failed", ...project, count: 2, reason: "repo_name_taken" };
    expect(NotificationPayload.parse(failed)).toEqual(failed);
    expect(NotificationPayload.safeParse({ kind: "project_provision_failed", ...project, count: 1, reason: "invitation_refused" }).success).toBe(false);
    expect(NotificationPayload.safeParse({ kind: "project_grade_final", ...project, points: 5 }).success).toBe(true);
    // A stray `points` is stripped, never carried: zod objects drop unknown keys.
    expect(NotificationPayload.parse({ kind: "project_grade_final", ...project, points: 5 })).toEqual({ kind: "project_grade_final", ...project });
  });
});

describe("the survey kinds (ADR-153 §23)", () => {
  const survey = { surveyId: "11111111-1111-4111-8111-111111111111", surveyTitle: "Mid-term" };

  it("announce a survey's opening as an activity, and carry its id and title only", () => {
    const opened = { kind: "activity_available", activityKind: "survey", activityId: survey.surveyId, activityTitle: "Mid-term" };
    expect(NotificationPayload.parse(opened)).toEqual(opened);
    const reminder = { kind: "survey_reminder", ...survey };
    // A stray answer or count is stripped, never carried.
    expect(NotificationPayload.parse({ ...reminder, sent: false, count: 3 })).toEqual(reminder);
  });

  it("keep the reminder out of Teams, and discreet (F-SURV-20)", () => {
    expect(kindChannels("survey_reminder")).toEqual(["bell", "email"]);
    expect(isDiscreetKind("survey_reminder")).toBe(true);
    expect(isDiscreetKind("deadline_approaching")).toBe(false);
  });

  it("list the reminder in the settings only on a platform with surveys (F-SURV-12)", () => {
    const off = notificationKindsFor({ role: "student", studentSeat: true, staffSeat: false, courseSeat: false, platform: { github: true, surveys: false } });
    for (const kind of SURVEY_KINDS) expect(off).not.toContain(kind);
    expect(off).toContain("activity_available");
    // A teacher's staff seat never answers a survey (§8): never reminded, never listed.
    expect(notificationKindsFor({ role: "teacher", studentSeat: false, staffSeat: true, courseSeat: true, platform: { github: true, surveys: true } })).not.toContain("survey_reminder");
  });

  it("tell what an AI assistant scheduled or changed, by bell and e-mail, never Teams (ADR-153 §25)", () => {
    const scheduled = { kind: "survey_changed_by_assistant", ...survey, change: "scheduled", opensAt: "2026-12-15T07:00:00.000Z" };
    expect(NotificationPayload.parse({ ...scheduled, participation: 3 })).toEqual(scheduled);
    expect(NotificationPayload.parse({ ...scheduled, change: "changed" })).toEqual({ ...scheduled, change: "changed" });
    for (const wrong of [{ opensAt: "soon" }, { change: "opened" }]) expect(NotificationPayload.safeParse({ ...scheduled, ...wrong }).success).toBe(false);
    expect(kindChannels("survey_changed_by_assistant")).toEqual(["bell", "email"]);
    // Its bell is locked, as the consent promises; its e-mail stays the recipient's choice.
    expect(channelLocked("survey_changed_by_assistant", "bell")).toBe(true);
    expect(channelLocked("survey_changed_by_assistant", "email")).toBe(false);
    for (const enabled of [true, false]) {
      expect(NotificationPreferencePut.safeParse({ kind: "survey_changed_by_assistant", channel: "bell", enabled }).success).toBe(false);
    }
    expect(NotificationPreferencePut.safeParse({ kind: "survey_changed_by_assistant", channel: "email", enabled: false }).success).toBe(true);
    // The account kinds keep every channel locked, exactly as before.
    for (const kind of ACCOUNT_KINDS) for (const channel of NOTIFICATION_CHANNELS) expect(channelLocked(kind, channel), `${kind} ${channel}`).toBe(true);
    expect(Object.keys(LOCKED_CHANNELS).sort()).toEqual([...ACCOUNT_KINDS, "survey_changed_by_assistant"].sort());
    expect(isDiscreetKind("survey_changed_by_assistant")).toBe(false);
    const teacher = (surveys: boolean) =>
      notificationKindsFor({ role: "teacher", studentSeat: false, staffSeat: false, courseSeat: true, platform: { github: true, surveys } });
    expect(teacher(true)).toContain("survey_changed_by_assistant");
    expect(teacher(false)).not.toContain("survey_changed_by_assistant");
    expect(notificationKindsFor({ role: "student", studentSeat: true, staffSeat: false, courseSeat: false, platform: { github: true, surveys: true } })).not.toContain(
      "survey_changed_by_assistant",
    );
  });
});
