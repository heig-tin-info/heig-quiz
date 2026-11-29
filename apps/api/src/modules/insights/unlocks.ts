/**
 * The class insights over MCP (ADR-151): the token-facing read, and the
 * course owner's unlock of a classroom's student rows for ONE connection.
 *
 * - Any assistant token reads the class's aggregates. A column of fewer than
 *   five grades does not exist for it, locked or unlocked, on every page;
 *   nor does a group mean or a component's class mean of fewer than five
 *   (§10).
 * - Asked for the rows without one, the read hands it the web app's link
 *   naming the calling connection (§6); nothing is stored.
 * - The owner's grant, from their own portal session, binds the rows to the
 *   classroom and that connection for a duration of the closed list; under
 *   it the rows come under their handle only, sorted by it, while the
 *   granter still holds the owner's seat (§12).
 *
 * The unlock lives in `insights_unlocks`, this module's one table; the
 * connections are the auth module's (`auth/tokens.ts`), read, never written.
 */
import { randomUUID } from "node:crypto";

import { and, desc, eq, gt, isNotNull, or, type SQL } from "drizzle-orm";

import {
  AssistantInsightsStudent,
  type AssistantClassroomInsights,
  type AssistantInsightsQuery,
  type InsightsUnlock,
  type InsightsUnlockGrant,
  type InsightsUnlockRequestView,
} from "@quiz/contracts";
import { assistantPage, assistantView, byHandle, unlockExpiry, type InsightsUnlockLevel } from "@quiz/domain";

import { connectionIds, connectionOf, liveGrant, livePersonalToken, ownLiveConnection, type TokenConnection } from "../../auth/tokens.js";
import { iso } from "../../clock.js";
import type { Db } from "../../db/client.js";
import { first } from "../../db/query.js";
import { apiTokens, courseStaff, insightsUnlocks, oauthClients, oauthGrants, users, type classrooms, type courses } from "../../db/schema.js";
import { refusalClass } from "../http.js";
import { classroomInsights } from "./service.js";

export class InsightsError extends refusalClass("InsightsError", {
  // A connection that is not the caller's, or no longer authenticates.
  not_found: [404, "No such connection to unlock"],
  connection_required: [403, "The student rows of this read are a connected assistant's; the class insights page shows yours"],
}) {}

type Room = typeof classrooms.$inferSelect;

/** A connection as the link and the grant name it (ADR-151 §6): `o.<grant id>`, `t.<token id>`. */
const refOf = (connection: TokenConnection) => `${connection.kind === "oauth" ? "o" : "t"}.${connection.id}`;
const connectionOfRef = (ref: string): TokenConnection => ({ kind: ref.startsWith("o.") ? "oauth" : "token", id: ref.slice(2) });

/** The column of `insights_unlocks` a connection of `kind` is stored in. */
const columnOf = (kind: TokenConnection["kind"]) => (kind === "oauth" ? insightsUnlocks.grantId : insightsUnlocks.tokenId);
const ofConnection = (connection: TokenConnection): SQL => eq(columnOf(connection.kind), connection.id);

/** The granter still holds an OWNER seat on the course (ADR-151 §12): a demotion or a lost seat suspends the unlock. */
const granterOwns = (courseId: string) =>
  and(eq(courseStaff.courseId, courseId), eq(courseStaff.userId, insightsUnlocks.grantedBy), eq(courseStaff.role, "owner"));

/** The connection's standing unlock of the classroom, or null. */
function standingUnlock(db: Db, room: Room, connection: TokenConnection, now: Date) {
  return first(
    db
      .select({ id: insightsUnlocks.id, level: insightsUnlocks.level, expiresAt: insightsUnlocks.expiresAt })
      .from(insightsUnlocks)
      .innerJoin(courseStaff, granterOwns(room.courseId))
      .where(and(eq(insightsUnlocks.classroomId, room.id), ofConnection(connection), gt(insightsUnlocks.expiresAt, now))),
  );
}

/** What a read under an unlock audits (ADR-151 §11). */
export interface UnlockedRead {
  unlockId: string;
  connection: TokenConnection;
  level: InsightsUnlockLevel;
}

/** `GET /app/api/classrooms/:id/insights/assistant` (ADR-151 §9, §10). */
export async function assistantInsights(
  db: Db,
  room: Room,
  handleKey: Buffer,
  read: { connection: TokenConnection | null; query: AssistantInsightsQuery; webUrl: string; now: Date },
): Promise<{ insights: AssistantClassroomInsights; unlocked: UnlockedRead | null }> {
  const { connection, query, now } = read;
  const full = await classroomInsights(db, room, handleKey, now);
  const view = assistantView(full.class, full.students);
  const insights: AssistantClassroomInsights = {
    asOf: full.asOf,
    // The class part on the first page only: the later ones carry rows.
    ...(query.offset === 0 ? { class: view.class } : {}),
  };
  if (query.students !== "1") return { insights, unlocked: null };
  if (connection === null) throw new InsightsError("connection_required");
  const unlock = await standingUnlock(db, room, connection, now);
  if (!unlock) {
    const unlockUrl = `${read.webUrl}/classrooms/${room.id}/grades/insights/unlock?connection=${refOf(connection)}`;
    return { insights: { ...insights, students: { state: "locked", unlockUrl } }, unlocked: null };
  }
  // The contract's allowlist drops the seat and the names before anything is measured.
  const rows = byHandle(view.rows.map((student) => AssistantInsightsStudent.parse(student)));
  const rest = rows.slice(query.offset);
  const { take, next } = assistantPage(rest.map((row) => JSON.stringify(row).length), query.offset, rows.length);
  return {
    insights: {
      ...insights,
      students: { state: "unlocked", expiresAt: iso(unlock.expiresAt), total: rows.length, offset: query.offset, next, rows: rest.slice(0, take) },
    },
    unlocked: { unlockId: unlock.id, connection, level: unlock.level },
  };
}

/** The connection a page names, when it is the caller's and live; the 404 of a missing one otherwise (ADR-151 §7). */
async function callersConnection(db: Db, ref: string, userId: string, now: Date) {
  const connection = connectionOfRef(ref);
  const live = await ownLiveConnection(db, connection, userId, now);
  if (!live) throw new InsightsError("not_found");
  return { connection, ...live };
}

/** `GET /app/api/classrooms/:id/insights/unlock-request?connection=`: what the unlock page shows (ADR-151 §8). */
export async function unlockRequestView(
  db: Db,
  scope: { room: Room; course: typeof courses.$inferSelect },
  ref: string,
  userId: string,
  now: Date,
): Promise<InsightsUnlockRequestView> {
  const asked = await callersConnection(db, ref, userId, now);
  return {
    classroom: { id: scope.room.id, name: scope.room.name },
    course: { id: scope.course.id, name: scope.course.name },
    connection: { kind: asked.connection.kind, name: asked.name, createdAt: iso(asked.createdAt) },
  };
}

/** The classroom's unlocks `where` selects, standing, their connection live and their granter still an owner, the latest first. */
async function unlocksWhere(db: Db, courseId: string, where: SQL, now: Date): Promise<InsightsUnlock[]> {
  const rows = await db
    .select({ unlock: insightsUnlocks, clientName: oauthClients.name, tokenName: apiTokens.name, givenName: users.givenName, familyName: users.familyName })
    .from(insightsUnlocks)
    .innerJoin(courseStaff, granterOwns(courseId))
    .innerJoin(users, eq(users.id, insightsUnlocks.grantedBy))
    .leftJoin(oauthGrants, eq(oauthGrants.id, insightsUnlocks.grantId))
    .leftJoin(oauthClients, eq(oauthClients.id, oauthGrants.clientId))
    .leftJoin(apiTokens, eq(apiTokens.id, insightsUnlocks.tokenId))
    .where(
      and(
        where,
        gt(insightsUnlocks.expiresAt, now),
        // A revoked or expired connection authenticates nothing: its unlock is inert, and not listed.
        or(and(isNotNull(insightsUnlocks.grantId), liveGrant(now)), and(isNotNull(insightsUnlocks.tokenId), livePersonalToken(now))),
      ),
    )
    .orderBy(desc(insightsUnlocks.createdAt));
  return rows.map(({ unlock, clientName, tokenName, givenName, familyName }) => ({
    id: unlock.id,
    connection: { kind: connectionOf(unlock).kind, name: clientName ?? tokenName ?? "" },
    level: unlock.level,
    grantedBy: { userId: unlock.grantedBy, givenName, familyName },
    createdAt: iso(unlock.createdAt),
    expiresAt: iso(unlock.expiresAt),
  }));
}

/** `GET /app/api/classrooms/:id/insights/unlocks`: the classroom's standing unlocks, for its page to show and revoke. */
export function listUnlocks(db: Db, room: Room, now: Date): Promise<InsightsUnlock[]> {
  return unlocksWhere(db, room.courseId, eq(insightsUnlocks.classroomId, room.id), now);
}

/**
 * `POST /app/api/classrooms/:id/insights/unlocks` (ADR-151 §7): the owner's
 * unlock of a connection of theirs, for `duration`. The pair's one row is
 * written again, so a shorter duration shortens it.
 */
export async function grantUnlock(
  db: Db,
  room: Room,
  body: InsightsUnlockGrant,
  userId: string,
  now: Date,
): Promise<{ unlock: InsightsUnlock; connection: TokenConnection }> {
  const { connection } = await callersConnection(db, body.connection, userId, now);
  const granted = { level: "handle" as const, grantedBy: userId, createdAt: now, expiresAt: unlockExpiry(body.duration, now) };
  const [row] = await db
    .insert(insightsUnlocks)
    .values({ id: randomUUID(), classroomId: room.id, ...connectionIds(connection), ...granted })
    .onConflictDoUpdate({
      target: [columnOf(connection.kind), insightsUnlocks.classroomId],
      set: granted,
    })
    .returning({ id: insightsUnlocks.id });
  const [unlock] = await unlocksWhere(db, room.courseId, eq(insightsUnlocks.id, row!.id), now);
  return { unlock: unlock!, connection };
}

/** `DELETE /app/api/classrooms/:id/insights/unlocks/:unlockId`: the standing unlock's row deleted, its connection for the audit; null for none. */
export async function revokeUnlock(db: Db, classroomId: string, unlockId: string, now: Date): Promise<TokenConnection | null> {
  const [row] = await db
    .delete(insightsUnlocks)
    .where(and(eq(insightsUnlocks.id, unlockId), eq(insightsUnlocks.classroomId, classroomId), gt(insightsUnlocks.expiresAt, now)))
    .returning({ grantId: insightsUnlocks.grantId, tokenId: insightsUnlocks.tokenId });
  return row ? connectionOf(row) : null;
}
