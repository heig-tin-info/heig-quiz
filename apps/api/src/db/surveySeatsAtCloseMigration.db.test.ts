/**
 * The seats of a closed survey (`0176_survey_seats_at_close`, ADR-153 §14,
 * amended 2026-12-13), read from the shipped SQL on a database where the
 * column is not there yet: a survey already closed gets its classroom's
 * claimed student seats as they stand — an unclaimed line and a staff seat
 * left out —, the figure it displayed; one still open gets nothing; then
 * the check holds a closed survey to a count.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { testDatabase } from "../test/db.js";
import { seedLive } from "../test/live.js";
import { enrollments } from "./schema.js";

const MIGRATION = new URL("../../drizzle/0176_survey_seats_at_close.sql", import.meta.url);

let client: PGlite;
let classroomId = "";
const ids = { closed: randomUUID(), open: randomUUID() };

beforeAll(async () => {
  const database = await testDatabase();
  client = database.client;
  const seeded = await seedLive(database.db, { students: 2, questions: 0 });
  classroomId = seeded.classroomId;
  const line = { classroomId, nom: "Line", prenom: "Line" };
  await database.db.insert(enrollments).values([
    { ...line, id: randomUUID(), email: `unclaimed-${classroomId.slice(0, 6)}@heig.test` },
    { ...line, id: randomUUID(), email: `staff-${classroomId.slice(0, 6)}@heig.test`, userId: seeded.teacherId, staff: true },
  ]);
  // `0176` undone: the table as the migration finds it.
  await client.exec(`ALTER TABLE "surveys" DROP CONSTRAINT "surveys_seats_at_close_ck"; ALTER TABLE "surveys" DROP COLUMN "seats_at_close"`);
  for (const [state, id] of [["closed", ids.closed], ["open", ids.open]] as const) {
    await client.query(`INSERT INTO "surveys" ("id", "classroom_id", "title", "items", "state", "created_by") VALUES ($1, $2, 'S', '[]', $3, $4)`, [
      id,
      classroomId,
      state,
      seeded.teacherId,
    ]);
  }
  for (const statement of readFileSync(MIGRATION, "utf8").split("--> statement-breakpoint")) await client.exec(statement);
});

describe("0176_survey_seats_at_close", () => {
  it("gives a closed survey its classroom's claimed student seats as they stand, an open one nothing", async () => {
    const { rows } = await client.query<{ id: string; seats_at_close: number | null }>(`SELECT "id", "seats_at_close" FROM "surveys" WHERE "classroom_id" = $1`, [
      classroomId,
    ]);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.seats_at_close]))).toEqual({ [ids.closed]: 2, [ids.open]: null });
  });

  it("then refuses a closed survey without a count, and a negative one", async () => {
    await expect(client.query(`UPDATE "surveys" SET "seats_at_close" = NULL WHERE "id" = $1`, [ids.closed])).rejects.toThrow(/surveys_seats_at_close_ck/);
    await expect(client.query(`UPDATE "surveys" SET "seats_at_close" = -1 WHERE "id" = $1`, [ids.open])).rejects.toThrow(/surveys_seats_at_close_ck/);
  });
});
