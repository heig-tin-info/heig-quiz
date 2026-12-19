/**
 * Two staff writes on one column's settings at once, on a real PostgreSQL
 * (test/pg.ts): PGlite runs one transaction at a time, so the lost update
 * of #1350 never happened in `gradebook.db.test.ts`. One teacher changes
 * the weight while another takes the column out of the mean; both settings
 * stay, and each audit entry's `before` is what its writer replaced.
 *
 * Skipped unless `TEST_PG_URL` names a disposable server:
 *
 *   TEST_PG_URL=postgres://quiz:quiz@localhost:5432/quiz \
 *     pnpm --filter @quiz/api test src/modules/gradebook/gradebook.pg.test.ts
 */
import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { GradebookColumnPatch } from "@quiz/contracts";
import { WEIGHT_DEFAULT } from "@quiz/domain";

import type { Db } from "../../db/client.js";
import { auditLog, courseStaff, gradebookColumns, users } from "../../db/schema.js";
import { seedLive, type Seeded } from "../../test/live.js";
import { hasPg, pgTestDatabase, type PgTestDatabase } from "../../test/pg.js";
import { patchColumn } from "./writes.js";

describe.skipIf(!hasPg)("a column's settings changed by two staff at once", () => {
  let pg: PgTestDatabase;
  let a: Db;
  let b: Db;
  let seed: Seeded;
  let assistantId: string;

  beforeAll(async () => {
    pg = await pgTestDatabase();
    a = pg.connect("a");
    b = pg.connect("b");
    seed = await seedLive(a, { students: 0, questions: 0 });
    assistantId = randomUUID();
    await a.insert(users).values({ id: assistantId, oidcSub: `test-${assistantId}`, email: `assistant-${assistantId.slice(0, 8)}@heig.test`, role: "teacher" });
    await a.insert(courseStaff).values({ courseId: seed.courseId, userId: assistantId, role: "assistant" });
  });
  afterAll(async () => {
    await pg?.drop();
  });

  const patch = (db: Db, userId: string, body: GradebookColumnPatch) =>
    patchColumn(
      db,
      { room: { id: seed.classroomId }, course: { id: seed.courseId } },
      { kind: "evaluation", activityId: seed.evaluationId },
      body,
      { actor: { actorUserId: userId, actorType: "user" }, userId, now: new Date() },
    );

  it("keeps both changes, and audits each against what it replaced", async () => {
    // The column's row, stored by a first write (a position), so the third connection can lock it.
    await patch(a, seed.teacherId, { position: 1 });

    // A share lock on the row: writer `a` waits on it at its read FOR NO KEY UPDATE (without that lock,
    // at its update, the settings already read); `b` waits behind `a` at the same statement.
    const held = await pg.hold("SELECT 1 FROM gradebook_columns WHERE evaluation_id = $1 FOR SHARE", [seed.evaluationId]);
    const weight = patch(a, seed.teacherId, { weight: 40 });
    await pg.blocked("a");
    const excluded = patch(b, assistantId, { counts: false });
    await pg.blocked("b");
    await held.release();
    await Promise.all([weight, excluded]);

    const [column] = await a.select().from(gradebookColumns).where(eq(gradebookColumns.evaluationId, seed.evaluationId));
    expect(column).toMatchObject({ weight: 40, counts: false, position: 1 });

    const entries = await a
      .select({ actor: auditLog.actorUserId, payload: auditLog.payload })
      .from(auditLog)
      .where(and(eq(auditLog.action, "gradebook.column_updated"), eq(auditLog.subjectId, seed.classroomId)))
      .orderBy(asc(auditLog.id));
    const [, first, second] = entries.map(({ actor, payload }) => {
      const { before, after } = payload as { before: object; after: object };
      return { actor, before, after };
    });
    // Each entry changes its own writer's field only, from the state the other left.
    expect([first, second]).toEqual(
      first!.actor === seed.teacherId
        ? [
            { actor: seed.teacherId, before: settings(WEIGHT_DEFAULT, true), after: settings(40, true) },
            { actor: assistantId, before: settings(40, true), after: settings(40, false) },
          ]
        : [
            { actor: assistantId, before: settings(WEIGHT_DEFAULT, true), after: settings(WEIGHT_DEFAULT, false) },
            { actor: seed.teacherId, before: settings(WEIGHT_DEFAULT, false), after: settings(40, false) },
          ],
    );
  });
});

const settings = (weight: number, counts: boolean) => ({ weight, counts, position: 1, componentId: null });
