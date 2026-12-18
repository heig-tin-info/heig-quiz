/**
 * The account as its owner reads it (`Account` of `@quiz/contracts`): the
 * body of `GET /app/api/me` without its `session`, and the identity of the
 * personal data export (ADR-112). One function, so both carry the same
 * fields. This module also owns the writes to the account settings and
 * inactivity dates requested by notifications and the account lifecycle.
 */
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";

import type { Account, NotificationPayload } from "@quiz/contracts";

import type { Db } from "../db/client.js";
import { avatars, users } from "../db/schema.js";
import { shownAvatar } from "../modules/avatar.js";

export async function accountOf(db: Db, u: typeof users.$inferSelect): Promise<Account> {
  // Uploaded avatar takes priority over the IdP claim; ?v= busts the cache.
  const [uploaded] = await db
    .select({ updatedAt: avatars.updatedAt })
    .from(avatars)
    .where(eq(avatars.userId, u.id))
    .limit(1);
  return {
    id: u.id,
    email: u.email,
    givenName: u.givenName,
    familyName: u.familyName,
    role: u.role,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    avatarUrl: shownAvatar(u.id, uploaded?.updatedAt, u.pictureUrl),
    hasUploadedAvatar: Boolean(uploaded),
    locale: u.locale,
    dateFormat: u.dateFormat,
    mcqPolicy: u.mcqPolicy,
    coach: { enabled: u.coachEnabled, seen: u.coachSeen },
    rpnCalculator: u.rpnCalculator,
  };
}

/** The caller has checked the choice against the account's current addresses. */
export async function storeNotificationEmail(db: Db, userId: string, chosen: string | null): Promise<void> {
  await db.update(users).set({ notificationEmail: chosen }).where(eq(users.id, userId));
}

export type InactivityStage = Extract<NotificationPayload, { kind: "account_dormant" }>["state"];

/** Recheck eligibility at write time. A login can race the delivery queue. */
export async function markInactivity(
  db: Db,
  told: string[],
  state: InactivityStage,
  due: SQL,
): Promise<number> {
  const column = state === "notice" ? "inactivityNotifiedAt" : "inactivityRemindedAt";
  const marked = await db
    .update(users)
    .set({ [column]: sql`now()` })
    .where(and(inArray(users.id, told), due))
    .returning({ id: users.id });
  return marked.length;
}

/** Both dates must be cleared together when an account becomes active. */
export async function clearInactivity(db: Db, where: SQL): Promise<number> {
  const rows = await db
    .update(users)
    .set({ inactivityNotifiedAt: null, inactivityRemindedAt: null })
    .where(where)
    .returning({ id: users.id });
  return rows.length;
}
