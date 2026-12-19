/**
 * A seat's first draft and first send at once, on a real PostgreSQL
 * (test/pg.ts): PGlite runs one transaction at a time, so the lost send of
 * #1350 (F-SURV-04) never happened in `survey.db.test.ts`. Before any row
 * exists, an autosave of an older state (a required item still unanswered)
 * races the send. The draft committing last is the lost send; the send
 * committing last guards the seat's lock against deadlocking or refusing
 * it. Nothing here relates an answer to a person beyond the row the
 * application already writes (invariant 16).
 *
 * Skipped without `TEST_PG_URL` (test/pg.ts).
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Db } from "../../db/client.js";
import { surveyAnswers } from "../../db/schema.js";
import { testServer, type TestServer } from "../../test/http.js";
import { hasPg, pgTestDatabase, type PgTestDatabase } from "../../test/pg.js";
import { answersOf, openSurvey, surveyWorld, type Respondent, type SurveyWorld } from "../../test/survey.js";
import { saveAnswers } from "./answers.js";

describe.skipIf(!hasPg)("a first draft beside a first send", () => {
  let pg: PgTestDatabase;
  let server: TestServer;
  let w: SurveyWorld;
  let surveyId: string;
  let a: Db;
  let b: Db;

  beforeAll(async () => {
    pg = await pgTestDatabase();
    server = await testServer({ DATABASE_URL: pg.url });
    // A write is checked by the database's clock (§13): the server's starts beside it.
    server.clock.set(new Date());
    w = await surveyWorld(server, 2);
    surveyId = await openSurvey(server, w);
    a = pg.connect("a");
    b = pg.connect("b");
  });
  afterAll(async () => {
    await server?.close();
    await pg?.drop();
  });

  /** The send of the whole set, or the autosave of an older state: `remarks`, required, not answered yet. */
  const write = (db: Db, student: Respondent, kind: "send" | "draft") => {
    const { remarks: _, ...older } = answersOf(student.tag);
    return saveAnswers(db, {
      surveyId,
      enrollmentId: student.enrollmentId,
      userId: student.id,
      answers: kind === "send" ? answersOf(student.tag) : older,
      send: kind === "send",
    });
  };

  it.each([
    { first: "send", last: "draft", student: 0, title: "keeps the set sent and complete when the draft commits last (#1350)" },
    { first: "draft", last: "send", student: 1, title: "neither deadlocks nor refuses the send committing last (no regression)" },
  ] as const)("$title", async ({ first, last, student: n }) => {
    const student = w.students[n]!;
    // The account's row locked FOR UPDATE: the first writer's insert waits on it in its foreign-key
    // check, having read that no set is stored; the second writer waits behind the first.
    const held = await pg.hold("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [student.id]);
    const one = write(a, student, first);
    await pg.blocked("a");
    const two = write(b, student, last);
    await pg.blocked("b");
    await held.release();
    const outcomes = await Promise.allSettled([one, two]);

    const rows = await a
      .select({ answers: surveyAnswers.answers, sent: surveyAnswers.sent })
      .from(surveyAnswers)
      .where(and(eq(surveyAnswers.surveyId, surveyId), eq(surveyAnswers.enrollmentId, student.enrollmentId)));
    expect(rows).toEqual([{ answers: answersOf(student.tag), sent: true }]);
    // The older state saved after the send would leave a required item unanswered: refused.
    const refusals = outcomes.map((o) => (o.status === "rejected" ? (o.reason as { code?: string }).code : null));
    expect(refusals).toEqual(first === "send" ? [null, "missing_required"] : [null, null]);
  });
});
