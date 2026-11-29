/**
 * The class insights (ADR-150) store nothing but this: the course owner's
 * unlocks of a classroom's student rows for ONE connection of an MCP
 * assistant (ADR-151), owned by the `insights` module, which alone writes
 * it. The figures themselves stay computed at read time.
 */
import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { INSIGHTS_UNLOCK_LEVELS } from "@quiz/domain";

import { apiTokens, oauthGrants, users } from "./auth.js";
import { oneOf } from "./columns.js";
import { classrooms } from "./org.js";

/**
 * One unlock per classroom and connection — an OAuth grant (every hourly
 * access token of it) or a personal token, exactly one of the two — for a
 * duration of the closed list (`INSIGHTS_UNLOCK_DURATIONS`). A grant again
 * overwrites the row, a revocation deletes it (the audit log keeps the
 * history, ADR-151 §11); it ends at `expires_at` (the server's clock), or
 * with its classroom or its connection (cascade). `level` is what it shows:
 * the handle only, today.
 */
export const insightsUnlocks = pgTable(
  "insights_unlocks",
  {
    id: uuid("id").primaryKey(),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classrooms.id, { onDelete: "cascade" }),
    grantId: uuid("grant_id").references(() => oauthGrants.id, { onDelete: "cascade" }),
    tokenId: uuid("token_id").references(() => apiTokens.id, { onDelete: "cascade" }),
    level: text("level", { enum: INSIGHTS_UNLOCK_LEVELS }).notNull(),
    /** The course owner who gave it: the connection's owner too (ADR-151 §7). */
    grantedBy: uuid("granted_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("insights_unlocks_classroom_idx").on(t.classroomId),
    // One row per pair: NULLs are distinct, so each index binds the rows of its own kind only, and covers its key.
    uniqueIndex("insights_unlocks_grant_classroom_uq").on(t.grantId, t.classroomId),
    uniqueIndex("insights_unlocks_token_classroom_uq").on(t.tokenId, t.classroomId),
    check("insights_unlocks_one_connection_ck", sql`(${t.grantId} is null) <> (${t.tokenId} is null)`),
    check("insights_unlocks_level_ck", oneOf(t.level, INSIGHTS_UNLOCK_LEVELS)),
  ],
);
