/** Administration reads the teachers and rosters after the mock scene flags have been applied. */
import { DEFAULT_MAX_ACTIVE_SESSIONS, LlmSettingsPatch, ScheduledTaskPatch, TeacherCodespaceGrantPatch } from "@quiz/contracts";
import type {
  ActivityCount,
  AdminActivity,
  AdminScheduledTask,
  AdminTeacher,
  AdminUser,
  CheckDetail,
  CheckValue,
  LlmSettings,
  LlmTestResult,
  LlmUsage,
  SystemCheck,
  SystemStatus,
  TeacherCodespaceGrant,
  TestMailResult,
} from "@quiz/contracts";
import {
  datesEndingOn,
  isClassHour,
  localDate,
  offHoursShare,
  SCHOOL_TIME_ZONE,
  zoneOffset,
} from "@quiz/domain";
import {
  D,
  H,
  MockError,
  MockPayload,
  flags,
  iso,
  nextId,
  on,
  rand,
  refuse,
} from "./runtime";
import { me } from "./session";
import { ADMIN_EMAIL, rooms, slug, teachers } from "./org";

/**
 * Every account (F-ADMIN-01): the signed-up grantees, one teacher for each
 * other branch of the role rule, one stale teacher the rule no longer gives
 * a reason for, and every claimed seat of the rosters as a student — some
 * seventy of them, enough for the "Show all" row.
 */
const account = (
  id: string,
  givenName: string,
  familyName: string,
  email: string,
  rest: Partial<AdminUser> = {},
): AdminUser => ({
  id,
  email,
  givenName,
  familyName,
  avatarUrl: null,
  role: "teacher",
  reason: null,
  lastLoginAt: iso(-rand() * 30 * D),
  lastSeenAt: null,
  createdAt: iso(-(100 + rand() * 400) * D),
  pools: 0,
  questions: 0,
  classrooms: 0,
  // Filled from the other dates below, once every account is drawn.
  lastActivityAt: "",
  inactive: false,
  dormantSince: null,
  due: false,
  ...rest,
});

/**
 * The accounts of the "Inactive" list (ADR-117 §6), drawn without `rand`
 * so the other scenes' figures stay where they were: a student a little over
 * a year away, a dormant one whose notice runs, a dormant one past its term,
 * and a teacher three years away, whom only the administrator anonymizes.
 */
function inactiveAccounts(): AdminUser[] {
  const base = {
    avatarUrl: null,
    role: "student",
    reason: null,
    lastSeenAt: null,
    pools: 0,
    questions: 0,
    classrooms: 0,
    inactive: true,
    dormantSince: null,
    due: false,
  } as const;
  const idle = (
    id: string,
    givenName: string,
    familyName: string,
    email: string,
    awayDays: number,
    rest: Partial<AdminUser> = {},
  ): AdminUser => ({
    ...base,
    id,
    email,
    givenName,
    familyName,
    lastLoginAt: iso(-awayDays * D),
    createdAt: iso(-(awayDays + 400) * D),
    lastActivityAt: iso(-awayDays * D),
    ...rest,
  });
  return [
    idle("u-idle-perrin", "Jeanne", "Perrin", "jeanne.perrin@heig-vd.ch", 420),
    idle("u-dormant-favre", "Mathis", "Favre", "mathis.favre@heig-vd.ch", 800, { dormantSince: iso(-70 * D) }),
    idle("u-due-rochat", "Inès", "Rochat", "ines.rochat@heig-vd.ch", 1130, { dormantSince: iso(-400 * D), due: true }),
    idle("u-due-dijkstra", "Edsger", "Dijkstra", "edsger.dijkstra@heig-vd.ch", 1200, {
      role: "teacher",
      reason: "grant",
      pools: 1,
      questions: 23,
      due: true,
    }),
  ];
}

function buildAdminUsers(): AdminUser[] {
  if (flags.empty) return [];
  const teaching = (pools: number, questions: number, classrooms: number) => ({
    pools,
    questions,
    classrooms,
  });
  const staff: AdminUser[] = [
    account("u-admin", "Admin", "Démo", ADMIN_EMAIL, {
      role: "admin",
      reason: "super_admin",
      lastLoginAt: iso(-3 * H),
      ...teaching(1, 4, 0),
    }),
    // The administrator's grant row is the account above, not another one.
    ...teachers
      .filter((g) => g.signedUp && g.email !== ADMIN_EMAIL)
      .map((g, i) =>
        account(`u-${g.id}`, g.givenName ?? "", g.familyName ?? "", g.email, {
          reason: "grant",
          lastLoginAt: g.lastLoginAt,
          ...teaching(1 + (i % 3), 12 + i * 17, g.courses),
        }),
      ),
    account("u-wirth", "Niklaus", "Wirth", "niklaus.wirth@heig-vd.ch", {
      reason: "course_seat",
      ...teaching(0, 0, 2),
    }),
    account("u-hoare", "Tony", "Hoare", "tony.hoare@hes-so.ch", {
      // The affiliation is read at sign-in: this account has signed in.
      reason: "staff_affiliation",
      lastLoginAt: iso(-6 * D),
    }),
    account("u-knuth", "Donald", "Knuth", "donald.knuth@heig-vd.ch", teaching(2, 48, 0)),
  ];
  // One account per address: a student may sit in two rosters.
  const claimed = new Map(
    rooms.flatMap((r) => r.roster.filter((e) => e.userId !== null).map((e) => [e.email, e])),
  );
  const students = [...claimed.values()].map((e) =>
    account(e.userId!, e.prenom, e.nom, e.email, {
      role: "student",
      lastLoginAt: e.lastLoginAt,
      avatarUrl: e.avatarUrl,
    }),
  );
  // ADR-107: the last activity follows the last sign-in, a few hours to a few
  // days later, never in the future; derived, not drawn, so the other scenes'
  // random figures stay where they were.
  const now = Date.now();
  const drawn = [...staff, ...students].map((u, i) => {
    const lastSeenAt =
      u.lastLoginAt === null ? null : new Date(Math.min(now - (i % 5) * 7 * 60_000, Date.parse(u.lastLoginAt) + (i % 9) * 9 * H)).toISOString();
    const lastActivityAt = lastSeenAt ?? u.lastLoginAt ?? u.createdAt;
    return { ...u, lastSeenAt, lastActivityAt, inactive: Date.parse(lastActivityAt) <= now - 365 * D };
  });
  return [...drawn, ...inactiveAccounts()];
}

const adminUsers = buildAdminUsers();

/**
 * The online workspace grants (ADR-047 §4, `?codespace=1`): Ada has it, for
 * three workspaces at once, the administrator for thirty; every other grant
 * is off, the default quota.
 * Without the flag the platform has no portal, and no row carries a grant.
 */
const codespaceGrants = new Map<string, TeacherCodespaceGrant>([
  ["t1", { enabled: true, maxActiveSessions: 3 }],
  ["t-admin", { enabled: false, maxActiveSessions: 30 }],
]);
/**
 * A grant row as the server shows it (ADR-047, amendment 2026-11-16): the
 * administrator's address is marked, and its workspace is always on.
 */
const shownGrant = (x: (typeof teachers)[number]): AdminTeacher => {
  const admin = x.email === ADMIN_EMAIL;
  const stored = codespaceGrants.get(x.id) ?? { enabled: false, maxActiveSessions: DEFAULT_MAX_ACTIVE_SESSIONS };
  return { ...x, admin, codespace: flags.codespace ? { ...stored, enabled: stored.enabled || admin } : null };
};
on("GET", "/app/api/admin/teachers", (): AdminTeacher[] => teachers.map(shownGrant));
on("PATCH", "/app/api/admin/teachers/:gid/codespace", (m, raw) => {
  const body = TeacherCodespaceGrantPatch.safeParse(raw);
  const row = teachers.find((x) => x.id === m.groups!.gid);
  if (!flags.codespace || !row) throw new MockError(404, "Not found");
  if (!body.success) throw new MockPayload(400, { error: "validation", message: body.error.message });
  if (row.email === ADMIN_EMAIL && body.data.enabled !== undefined) {
    throw new MockPayload(409, { error: "is_admin", message: "The administrator's online workspace is always on" });
  }
  codespaceGrants.set(row.id, { ...(codespaceGrants.get(row.id) ?? { enabled: false, maxActiveSessions: DEFAULT_MAX_ACTIVE_SESSIONS }), ...body.data });
  return shownGrant(row).codespace;
});
on("GET", "/app/api/admin/users", () => adminUsers);

/**
 * The platform's activity (ADR-107): a week of a teaching term — busy class
 * hours, a steady evening of students, a few nights and a quiet weekend —
 * shaped by formula, not drawn, so the screenshots stay put. The hours after
 * the current one are empty. `?empty=1`: nothing recorded yet.
 */
/** Students outside class hours, by local hour: a few at night, a commute, the evening. */
const OFF_HOUR_STUDENTS = [3, 2, 0, 0, 0, 0, 0, 4, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 12, 14, 15, 13, 8, 5];
/** Staff outside class hours, on a weekday: the edges of the day, a little of the evening. */
const OFF_HOUR_STAFF = [0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 1, 1, 0, 0];

function mockActivity(): AdminActivity {
  const at = new Date();
  const today = localDate(at);
  const localHour = new Date(at.getTime() + zoneOffset(at, SCHOOL_TIME_ZONE)).getUTCHours();
  const days = datesEndingOn(today).map((date, d) => {
    const weekend = !isClassHour(date, 10);
    const hours = Array.from({ length: 24 }, (_, h): ActivityCount => {
      if (flags.empty || (date === today && h > localHour)) return { students: 0, staff: 0 };
      const w = ((d * 7 + h * 13) % 10) / 10;
      if (isClassHour(date, h)) return { students: Math.round(24 + 38 * w), staff: Math.round(2 + 5 * w) };
      return {
        students: Math.round(OFF_HOUR_STUDENTS[h]! * (weekend ? 0.5 : 1) * (0.5 + w)),
        staff: weekend ? 0 : OFF_HOUR_STAFF[h]!,
      };
    });
    return { date, hours };
  });
  const anything = !flags.empty;
  const none = { students: 0, staff: 0 };
  return {
    generatedAt: at.toISOString(),
    activeNow: anything ? { students: 17, staff: 3 } : none,
    last24h: anything ? { students: 142, staff: 11 } : none,
    last7d: anything ? { students: 318, staff: 19 } : none,
    offHoursStudentShare: offHoursShare(
      days.map((d) => d.hours.map((c) => c.students)),
      (r, h) => isClassHour(days[r]!.date, h),
    ),
    recordedSince: anything ? localDate(new Date(at.getTime() - 8 * D)) : null,
    days,
  };
}
on("GET", "/app/api/admin/activity", mockActivity);
on("POST", "/app/api/admin/teachers", (_m, body) => {
  teachers.push({
    id: nextId("t"),
    email: String(body.email),
    givenName: null,
    familyName: null,
    avatarUrl: null,
    signedUp: false,
    courses: 0,
    lastLoginAt: null,
    grantedAt: iso(0),
  });
  return undefined;
});
// ADR-117 §6: an administrator, Super Powers on, anonymizes an account; it leaves the list.
on("POST", "/app/api/admin/users/:id/pseudonymize", (m) => {
  if (!me?.session?.superPowersUntil) throw refuse(403, "super_powers_required", "This takes Super Powers");
  const i = adminUsers.findIndex((u) => u.id === m.groups!.id);
  if (i < 0) throw refuse(404, "not_found", "No such account");
  if (flags.fail) throw refuse(409, "open_attempt", "This account has an exam attempt in progress");
  adminUsers.splice(i, 1);
  return undefined;
});

on("DELETE", "/app/api/admin/teachers/:gid", (m) => {
  const i = teachers.findIndex((x) => x.id === m.groups!.gid);
  if (i >= 0) teachers.splice(i, 1);
  return undefined;
});

// The scheduled tasks (F-ADMIN-06, D10): one of each state — ok, a failure,
// one still running, one paused on a changed period.
const MIN = 60_000;
function task(
  key: AdminScheduledTask["key"],
  defaultIntervalMinutes: number,
  over: Partial<AdminScheduledTask> = {},
): AdminScheduledTask {
  const intervalMinutes = over.intervalMinutes ?? defaultIntervalMinutes;
  const lastRunAt = over.lastRunAt === undefined ? iso(-3 * MIN) : over.lastRunAt;
  const enabled = over.enabled ?? true;
  return {
    key,
    enabled,
    intervalMinutes,
    defaultIntervalMinutes,
    lastRunAt,
    lastStatus: "ok",
    lastMessage: null,
    lastDurationMs: 12,
    lastOkAt: lastRunAt,
    nextRunAt:
      enabled && lastRunAt
        ? new Date(Date.parse(lastRunAt) + intervalMinutes * MIN).toISOString()
        : enabled
          ? iso(0)
          : null,
    ...over,
  };
}
const tasks: AdminScheduledTask[] = [
  task("sessions.purge", 10, { lastMessage: "4 expired sessions deleted", lastDurationMs: 18 }),
  task("oauth.purge", 60, {
    lastRunAt: iso(-25 * MIN),
    lastStatus: "error",
    lastMessage: 'canceling statement due to statement timeout',
    lastDurationMs: 30_004,
    lastOkAt: iso(-85 * MIN),
  }),
  task("poll.end_idle", 1, { lastRunAt: iso(-20_000), lastMessage: "0 idle polls ended", lastDurationMs: 7 }),
  task("notifications.deadline_reminders", 1, {
    lastRunAt: iso(-4_000),
    lastStatus: "running",
    lastMessage: "12 reminders sent",
    lastDurationMs: 240,
    lastOkAt: iso(-64_000),
  }),
  task("drill.purge", 360, {
    enabled: false,
    intervalMinutes: 1440,
    lastRunAt: iso(-2 * D),
    lastMessage: "0 cards, 0 reviews and 0 revision rounds deleted",
    lastDurationMs: 95,
  }),
  task("health.checks", 5, { lastMessage: "10 ok, 2 warn, 1 unknown", lastDurationMs: 64 }),
  task("llm.review", 60, { lastMessage: "outside the night (01:00–06:00, Zurich)", lastDurationMs: 3 }),
  task("llm.domain", 60, { lastMessage: "outside the night (01:00–06:00, Zurich)", lastDurationMs: 2 }),
  task("assist.purge", 1440, { lastMessage: "3 messages and 1 conversations deleted", lastDurationMs: 12 }),
];
const taskOf = (m: RegExpMatchArray) => {
  const found = tasks.find((x) => x.key === m.groups!.key);
  if (!found) throw new MockError(404, "not_found");
  return found;
};
on("GET", "/app/api/admin/tasks", () => tasks);
on("PATCH", "/app/api/admin/tasks/:key", (m, body) => {
  const patch = ScheduledTaskPatch.safeParse(body);
  if (!patch.success) throw new MockError(400, "The period is a whole number of minutes, 1 to 10080");
  const found = taskOf(m);
  Object.assign(found, patch.data);
  found.nextRunAt = found.enabled
    ? new Date(Date.parse(found.lastRunAt ?? iso(0)) + found.intervalMinutes * MIN).toISOString()
    : null;
  return found;
});
on("POST", "/app/api/admin/tasks/:key/run", (m) => {
  const found = taskOf(m);
  if (found.lastStatus === "running") throw new MockError(409, "This task is already running");
  Object.assign(found, {
    lastRunAt: iso(0),
    lastStatus: "ok",
    lastOkAt: iso(0),
    lastDurationMs: 9,
    nextRunAt: found.enabled ? iso(found.intervalMinutes * MIN) : null,
  });
  return found;
});

// The system status (N-OPS-03, F-ADMIN-07, ADR-055). By default a healthy
// production: every check OK. `?degraded=1`: a dead clock and its symptoms,
// a failed job, a late task, a stale backup and a disk filling up.
const GB = 1_000_000_000;
function systemStatus(): SystemStatus {
  const at = iso(0);
  const bad = flags.degraded;
  const check = (
    key: SystemCheck["key"],
    section: SystemCheck["section"],
    status: SystemCheck["status"],
    value: SystemCheck["value"],
    cause: SystemCheck["cause"] = null,
    details: SystemCheck["details"] = [],
  ): SystemCheck => ({
    key,
    section,
    status,
    value,
    cause,
    details,
    checkedAt: at,
    // As the `health.checks` task records it: two runs of five minutes ago at least.
    failingSince: status === "fail" ? iso(-25 * MIN) : null,
  });
  const count = (n: number) => ({ kind: "count" as const, n });
  const queue = (name: string, waiting: number, failed: number, oldestMs: number | null): CheckDetail => ({
    subject: { kind: "name", name },
    values: [
      { meaning: "waiting", value: count(waiting) },
      { meaning: "failed", value: count(failed) },
      ...(oldestMs === null ? [] : [{ meaning: "oldest" as const, value: { kind: "duration" as const, ms: oldestMs } }]),
    ],
    cause: null,
  });
  const named = (name: string, ...values: CheckValue[]): CheckDetail => ({
    subject: { kind: "name", name },
    values: values.map((value) => ({ meaning: null, value })),
    cause: null,
  });
  const table = (name: string, n: number) => named(name, { kind: "bytes", n });
  const lastFailure = (errorClass: string, at: number, inARow: number): CheckDetail => ({
    subject: { kind: "name", name: errorClass },
    values: [
      { meaning: "lastFailure", value: { kind: "at", iso: iso(at) } },
      ...(inARow > 0 ? [{ meaning: "failed" as const, value: count(inARow) }] : []),
    ],
    cause: null,
  });
  return {
    checkedAt: at,
    checks: [
      bad
        ? check("ticker", "live", "fail", { kind: "duration", ms: 4 * 60_000 + 12_000 }, "ticker.stale")
        : check("ticker", "live", "ok", { kind: "duration", ms: 420 }),
      bad
        ? check("attempts.overdue", "live", "fail", count(7), "attempts.overdue")
        : check("attempts.overdue", "live", "ok", count(0)),
      bad
        ? check("evaluations.overdue", "live", "fail", count(1), "evaluations.overdue")
        : check("evaluations.overdue", "live", "ok", count(0)),
      bad
        ? check("tasks", "live", "warn", count(2), "tasks.attention", [
            {
              subject: { kind: "task", key: "oauth.purge" },
              values: [{ meaning: null, value: { kind: "at", iso: iso(-25 * MIN) } }],
              cause: "tasks.error",
            },
            {
              subject: { kind: "task", key: "sessions.purge" },
              values: [{ meaning: null, value: { kind: "at", iso: iso(-3 * H) } }],
              cause: "tasks.overdue",
            },
          ])
        : check("tasks", "live", "ok", count(0)),
      check("jobs", "live", bad ? "warn" : "ok", count(bad ? 3 : 0), bad ? "jobs.failed" : null, [
        queue("grading.evaluation", bad ? 2 : 0, bad ? 3 : 0, bad ? 95_000 : null),
        queue("notifications.email", 0, 0, null),
      ]),
      bad ? check("runner", "live", "fail", null, "runner.down") : check("runner", "live", "ok", null),
      bad
        ? check("http.errors", "live", "warn", count(17), "http.errors", [
            named("/app/api/evaluations/:id/grading", count(11)),
            named("/app/api/attempts/:id/answers/:itemId", count(4)),
            named("unmatched", count(2)),
          ])
        : check("http.errors", "live", "ok", count(0)),
      check("evaluations.live", "live", "ok", count(bad ? 1 : 0), bad ? "evaluations.live" : null),
      check("connections.live", "live", "ok", count(bad ? 58 : 12)),
      check("database", "storage", "ok", { kind: "duration", ms: 2 }),
      check("database.size", "storage", "ok", { kind: "bytes", n: 184_300_000 }, null, [
        table("answers", 61_200_000),
        table("attempt_events", 38_900_000),
        table("pgboss.job_common", 22_400_000),
        table("question_versions", 9_800_000),
        table("audit_log", 4_100_000),
      ]),
      check("database.connections", "storage", "ok", { kind: "share", part: 14, total: 40, bytes: false }),
      bad
        ? check("disk", "storage", "warn", { kind: "share", part: 4.1 * GB, total: 38.4 * GB, bytes: true }, "disk.low")
        : check("disk", "storage", "ok", { kind: "share", part: 21.7 * GB, total: 38.4 * GB, bytes: true }),
      check(
        "backup",
        "storage",
        bad ? "warn" : "ok",
        { kind: "at", iso: iso(bad ? -31 * H : -7 * H) },
        bad ? "backup.stale" : null,
        [named("quiz-2026-09-30.dump", { kind: "bytes", n: 41_800_000 })],
      ),
      check("offsite", "storage", "ok", { kind: "at", iso: iso(-3 * H) }, null, [
        named("portal-2026-09-30T05:34"),
      ]),
      // The services, as this process saw them: e-mail refused by the
      // provider for three quarters of an hour when degraded.
      bad
        ? check("service.mail", "services", "fail", { kind: "at", iso: iso(-3 * H) }, "service.failing", [
            lastFailure("http_502", -2 * MIN, 6),
          ])
        : check("service.mail", "services", "ok", { kind: "at", iso: iso(-12 * MIN) }),
      check("service.signin", "services", "ok", { kind: "at", iso: iso(-4 * MIN) }, null, [
        lastFailure("invalid_grant", -5 * H, 0),
      ]),
      bad
        ? check("service.teams", "services", "warn", { kind: "at", iso: iso(-50 * MIN) }, "service.failed_recently", [
            lastFailure("timeout", -6 * MIN, 1),
          ])
        : check("service.teams", "services", "ok", { kind: "at", iso: iso(-50 * MIN) }),
      check("service.llm", "services", "unknown", null, "service.not_configured"),
      check("service.github", "services", "unknown", null, "service.unused"),
    ],
    deployment: {
      commitSha: "8cc9a4a9f1e2d3c4b5a6978877665544332211ff",
      commitDate: iso(-5 * H),
      migration: "0042_scheduled_tasks",
      startedAt: iso(-2 * D),
      node: "v24.9.0",
      workerMode: "all",
      nodeEnv: "production",
      host: "quiz.chevallier.io",
    },
  };
}
on("GET", "/app/api/admin/system", () => systemStatus());
// The mock has no mailer: a dry run, as in development.
on("POST", "/app/api/admin/system/test-mail", (): TestMailResult => ({ outcome: "dry_run" }));

// The LLM gateway (ADR-058): a key saved, Sonnet, a month of authoring.
// `?empty=1`: no key yet and no call; the test answers like a real provider.
const llm: LlmSettings = {
  enabled: true,
  provider: "anthropic",
  keyLast4: flags.empty ? null : "Q7fA",
  keyReadable: true,
  model: "claude-sonnet-5-5",
  dailyCapUsd: 20,
  dailyCapMaxUsd: 100,
  spentTodayUsd: flags.empty ? 0 : 0.84,
  updatedAt: iso(-6 * D),
};
on("GET", "/app/api/admin/llm", () => llm);
on("PATCH", "/app/api/admin/llm", (_m, body) => {
  const patch = LlmSettingsPatch.safeParse(body);
  if (!patch.success) throw new MockError(400, "validation");
  const { apiKey, model, dailyCapUsd } = patch.data;
  if (dailyCapUsd !== undefined && dailyCapUsd > llm.dailyCapMaxUsd) {
    throw new MockError(400, `The daily cap cannot exceed ${llm.dailyCapMaxUsd} USD`);
  }
  Object.assign(llm, {
    ...(apiKey !== undefined ? { keyLast4: apiKey === null ? null : apiKey.slice(-4) } : {}),
    ...(model ? { model } : {}),
    ...(dailyCapUsd !== undefined ? { dailyCapUsd } : {}),
    updatedAt: iso(0),
  });
  return llm;
});
on("POST", "/app/api/admin/llm/test", (): LlmTestResult =>
  llm.keyLast4 ? { ok: true, model: llm.model, latencyMs: 1240 } : { ok: false, model: null, error: "not_configured" },
);
const usageRow = (given: string, family: string, calls: number, input: number, output: number) => ({
  userId: `u-${slug(family)}`,
  givenName: given,
  familyName: family,
  email: `${slug(given)}.${slug(family)}@heig-vd.ch`,
  calls,
  errors: calls > 40 ? 1 : 0,
  inputTokens: input,
  outputTokens: output,
  costUsd: (input * 2 + output * 10) / 1_000_000,
});
on("GET", "/app/api/admin/llm/usage", (): LlmUsage => {
  const rows = flags.empty
    ? []
    : [
        usageRow("Sophie", "Rochat", 64, 412_000, 96_000),
        usageRow("Marc", "Favre", 23, 151_000, 38_500),
        { ...usageRow("", "", 3, 240, 30), userId: null, givenName: null, familyName: null, email: null },
      ];
  const total = rows.reduce(
    (t, r) => ({
      calls: t.calls + r.calls,
      errors: t.errors + r.errors,
      inputTokens: t.inputTokens + r.inputTokens,
      outputTokens: t.outputTokens + r.outputTokens,
      costUsd: t.costUsd + r.costUsd,
    }),
    { calls: 0, errors: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  );
  return { since: new Date(new Date(iso(0)).setDate(1)).toISOString(), rows, total };
});
