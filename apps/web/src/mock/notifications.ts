/** Section 2b of the mock — the bell and delivery settings (ADR-030). */
import {
  DEFAULT_CHANNEL_ENABLED,
  notificationKindsFor,
  NotificationEmailPut,
  NotificationPreferencePut,
  NotificationQuery,
  type Notification,
  type NotificationEmail,
  type NotificationList,
  type NotificationSettings,
  type TeamsLinkPreview,
  type TeamsTabState,
} from "@quiz/contracts";
import { displayName } from "@quiz/domain";

import { D, H, MockError, MockPayload, flags, iso, on, teamsScene } from "./runtime";
import { me } from "./session";

/** Read and unread entries for the bell, with extra rows for the admin and student personas. */
const notifications: Notification[] = [
  {
    id: "n1",
    payload: {
      kind: "pool_shared",
      poolId: "p3",
      poolName: "Électronique analogique",
      role: "reader",
      byName: "Ada Lovelace",
    },
    createdAt: iso(-3 * D),
    readAt: null,
  },
  {
    // The released quiz of the student home (`student.ts`, which this file
    // may not import): the row opens the feedback page that really exists.
    id: "n0",
    payload: {
      kind: "results_released",
      evaluationId: "11111111-1111-4111-8111-111111111113",
      evaluationTitle: "Quiz 2 — Tableaux et chaînes",
      attemptId: "22222222-2222-4222-8222-222222222223",
    },
    createdAt: iso(-2 * H),
    readAt: null,
  },
  {
    // Folded per classroom (ADR-030 §e): one entry that counts, no names.
    id: "n3",
    payload: { kind: "student_joined", classroomId: "r1", classroomName: "PRG1-2026", count: 3 },
    createdAt: iso(-40 * 60_000),
    readAt: null,
  },
  {
    // Folded per pool (ADR-030 §e): a colleague's afternoon of publishing.
    id: "n5",
    payload: { kind: "pool_question_added", poolId: "p1", poolName: "Programmation C", count: 12 },
    createdAt: iso(-3 * H),
    readAt: null,
  },
  // The administrators' own kind (ADR-055 §5), for the admin persona only:
  // already read, so the badge of every other admin scene stays as it was.
  ...(me?.role === "admin"
    ? [
        {
          id: "n6",
          payload: {
            kind: "system_alert",
            state: "failing",
            checks: ["runner", "disk"],
          },
          createdAt: iso(-20 * 60_000),
          readAt: iso(-15 * 60_000),
        } satisfies Notification,
      ]
    : []),
  // A session an administrator opened in the student's name (ADR-034 §6),
  // for the student persona only, and already read for the same reason.
  ...(me?.role === "student"
    ? [
        {
          id: "n7",
          payload: {
            kind: "impersonation_ended",
            actorRole: "admin",
            openedAt: iso(-26 * H),
            closedAt: iso(-25.5 * H),
          },
          createdAt: iso(-25.5 * H),
          readAt: iso(-20 * H),
        } satisfies Notification,
      ]
    : []),
  {
    id: "n4",
    payload: { kind: "roster_conflict", classroomId: "r1", classroomName: "PRG1-2026", count: 1 },
    createdAt: iso(-5 * D),
    readAt: iso(-4 * D),
  },
  {
    id: "n2",
    payload: {
      kind: "pool_ownership",
      poolId: "p2",
      poolName: "Systèmes embarqués",
      fromName: "Grace Hopper",
    },
    createdAt: iso(-9 * D),
    readAt: iso(-8 * D),
  },
];

// The empty scene wins even when the browser remembers `?many=1`.
if (flags.empty) notifications.length = 0;
else if (flags.many) {
  for (let i = 0; i < 12; i += 1) {
    notifications.push({
      id: `n${i + 10}`,
      payload: {
        kind: "pool_shared",
        poolId: "p1",
        poolName: `Banque ${i + 1}`,
        role: i % 2 === 0 ? "reader" : "contributor",
        byName: i % 3 === 0 ? "Grace Hopper" : "Ada Lovelace",
      },
      createdAt: iso(-(i + 1) * H),
      readAt: null,
    });
  }
}
notifications.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/**
 * `?notify=1`: a student joins PRG1-2026 shortly after the page loads — the
 * folded entry is bumped (count + 1, a fresh `createdAt`, unread again), and
 * the fake stream sends the `notifications` hint, so the toast of the App
 * channel can be seen without a backend (`index.ts`). Only this scene reuses
 * a read entry. The server starts a new one after a read (F-NOTIF-12).
 */
export function arriveNotification(): void {
  const index = notifications.findIndex((n) => n.id === "n3");
  if (index < 0) return;
  const [entry] = notifications.splice(index, 1);
  if (entry?.payload.kind !== "student_joined") return;
  notifications.unshift({
    ...entry,
    payload: { ...entry.payload, count: entry.payload.count + 1 },
    createdAt: new Date().toISOString(),
    readAt: null,
  });
}

const defaultLimit = NotificationQuery.parse({}).limit;
/** The limit caps the page. The unread count covers the whole inbox. */
const notificationList = (limit = defaultLimit): NotificationList => ({
  items: notifications.slice(0, limit),
  unread: notifications.filter((n) => n.readAt === null).length,
});

on("GET", "/app/api/notifications", (_m, _body, url) =>
  notificationList(Number(url.searchParams.get("limit") ?? defaultLimit)),
);
// Both writes answer with the inbox as it now stands, like the API: the bell
// adopts the reply instead of asking for the list a second time.
on("POST", "/app/api/notifications/:id/read", (m) => {
  const row = notifications.find((n) => n.id === m.groups!.id);
  if (!row) throw new MockError(404, "Notification not found");
  row.readAt ??= iso(0);
  return notificationList();
});
on("POST", "/app/api/notifications/read-all", () => {
  for (const row of notifications) row.readAt ??= iso(0);
  return notificationList();
});

/**
 * The notification address (F-NOTIF-01): the institutional one by default,
 * and the private login address of edu-ID beside it, so the settings show
 * the select.
 */
const INSTITUTIONAL_EMAIL = me?.email ?? "lea.rochat@heig-vd.ch";
const notificationEmail = (choice: string | null): NotificationEmail => ({
  address: choice ?? INSTITUTIONAL_EMAIL,
  defaultAddress: INSTITUTIONAL_EMAIL,
  options: [
    { email: INSTITUTIONAL_EMAIL, institutional: true },
    { email: INSTITUTIONAL_EMAIL.replace(/@.*$/, "@bluewin.ch"), institutional: false },
  ],
});

// Preference writes mutate individual cells. Keep the contract defaults untouched.
const matrix: NotificationSettings["matrix"] = structuredClone(DEFAULT_CHANNEL_ENABLED);
matrix.pool_shared.email = false;

const notificationSettings: NotificationSettings = {
  matrix,
  // The mock's teacher and admin hold a course seat and no student seat:
  // the staff kinds only.
  kinds: notificationKindsFor({
    role: me?.role ?? "student",
    studentSeat: false,
    staffSeat: false,
    courseSeat: true,
    platform: { github: true, surveys: flags.surveys === true },
  }),
  email: notificationEmail(null),
  teams: { available: true, linkedAt: null, teamsName: null, teamsUsername: null },
};

on("GET", "/app/api/notifications/settings", () => notificationSettings);
on("PUT", "/app/api/notifications/preferences", (_m, body) => {
  const pref = NotificationPreferencePut.parse(body);
  notificationSettings.matrix[pref.kind][pref.channel] = pref.enabled;
  return notificationSettings;
});
on("PUT", "/app/api/notifications/email", (_m, body) => {
  const { email } = NotificationEmailPut.parse(body);
  const chosen = email?.trim().toLowerCase() ?? null;
  if (chosen !== null && !notificationSettings.email.options.some((o) => o.email === chosen)) {
    throw new MockPayload(400, { error: "email_not_known" });
  }
  notificationSettings.email = notificationEmail(chosen);
  return notificationSettings;
});

const TEAMS_NAME = "Léa Rochat (HEIG-VD)";
const TEAMS_USERNAME = "lea.rochat@heig-vd.ch";
on("POST", "/app/api/notifications/teams/link/preview", (_m, body): TeamsLinkPreview => {
  if (String(body.token ?? "").startsWith("expired")) throw new MockError(404, "link_invalid");
  return {
    teamsName: TEAMS_NAME,
    teamsUsername: TEAMS_USERNAME,
    tenantId: "a372f724-c0b2-4ea0-abfb-0eb8c6f84e40",
    expiresAt: iso(15 * 60_000),
  };
});
on("POST", "/app/api/notifications/teams/link", () => {
  notificationSettings.teams = {
    available: true,
    linkedAt: iso(0),
    teamsName: TEAMS_NAME,
    teamsUsername: TEAMS_USERNAME,
  };
  return notificationSettings;
});
on("DELETE", "/app/api/notifications/teams", () => {
  notificationSettings.teams = { available: true, linkedAt: null, teamsName: null, teamsUsername: null };
  return notificationSettings;
});
// The tab inside Teams, for the fake Teams of `teams.ts` (`?teams=`).
on("POST", "/app/api/notifications/teams/tab", (): TeamsTabState => {
  if (teamsScene === "refused") throw new MockPayload(403, { error: "tenant_not_allowed" });
  if (teamsScene === "linked" || teamsScene === "target") {
    return { state: "linked", accountName: me ? displayName(me) : "Léa Rochat" };
  }
  return { state: "unlinked", linkUrl: `${window.location.origin}/teams/link?token=${"T".repeat(43)}` };
});
