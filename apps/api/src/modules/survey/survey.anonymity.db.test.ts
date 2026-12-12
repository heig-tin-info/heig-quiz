/**
 * The anonymity of a survey (ADR-153 §11–§14, §18), by construction and by
 * search: the detached tables have nothing that names a person or a time;
 * the close leaves no answer row, stores its rows in the injected
 * permutation under fresh random ids, a text beside its own item's answer
 * only; and no response a staff member, an admin with Super Powers, another
 * student, a staff seat's preview or an impersonation can read — nor an
 * audit entry — ever holds a respondent's answer, nor, once closed, an
 * answer beside who gave it (05 §5.7). The module publishes no live event
 * of its own, and a student's save or send none (§14): there is no stream
 * to search.
 */
import { randomUUID } from "node:crypto";

import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { rng } from "@quiz/core/rng";
import { detachSurveyAnswers, type SurveyAnswerSet } from "@quiz/domain";

import { SYSTEM_ACTOR } from "../../audit.js";
import { auditLog, surveyAnswers, surveyResponses, surveyTexts } from "../../db/schema.js";
import { sessionOf, testServer, type Actor, type TestServer } from "../../test/http.js";
import { answer, answersOf, call, ITEMS, openSurvey, surveyWorld, textsOf, type Respondent, type SurveyWorld } from "../../test/survey.js";
import { saveAnswers } from "./answers.js";
import { closeSurvey } from "./service.js";

let server: TestServer;
let w: SurveyWorld;

beforeAll(async () => {
  server = await testServer();
  server.clock.set(new Date());
  w = await surveyWorld(server);
});
afterAll(async () => {
  await server.close();
});

const db = () => server.app.db;
const DETACHED = ["survey_responses", "survey_texts"];
/** The answers each student sends, distinct per student: their tag in every free text, their own point. */
const setOf = (s: Respondent, n: number): SurveyAnswerSet => answersOf(s.tag, n + 1);

/** Every string that would tie an answer to a person, or betray the answer itself. */
const identities = (students: Respondent[]) => students.flatMap((s) => [s.id, s.enrollmentId, ...s.names]);
const answerValues = (students: Respondent[]) => students.flatMap((s) => textsOf(s.tag));

function expectNone(haystack: string, needles: string[], where: string) {
  for (const needle of needles) expect(haystack.includes(needle), `${where} holds ${needle}`).toBe(false);
}

/** Every staff route that reads or writes a survey, as `who`: their bodies, concatenated. */
async function everyStaffRoute(classroomId: string, id: string, who: Actor): Promise<string> {
  const bodies: string[] = [];
  const hit = async (method: "GET" | "POST" | "PATCH", url: string, payload?: object) => {
    const res = await call(server, method, url, who.headers, payload);
    expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(500);
    bodies.push(res.body);
  };
  await hit("GET", `/app/api/classrooms/${classroomId}/surveys`);
  await hit("GET", `/app/api/surveys/${id}`);
  await hit("PATCH", `/app/api/surveys/${id}`, { closesAt: new Date(server.clock.now().getTime() + 7_200_000).toISOString() });
  await hit("POST", `/app/api/surveys/${id}/schedule`);
  await hit("POST", `/app/api/surveys/${id}/publish`);
  await hit("POST", `/app/api/surveys/${id}/duplicate`, {});
  await hit("POST", `/app/api/classrooms/${classroomId}/surveys`, { title: "Another" });
  return bodies.join("\n");
}

describe("the detached tables (§11, §13)", () => {
  it("have no column that names a person, a seat or a time", async () => {
    const columns = await db().execute<{ table_name: string; column_name: string; data_type: string }>(sql`
      SELECT table_name, column_name, data_type FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name IN ('survey_responses', 'survey_texts')`);
    const rows = (columns as unknown as { rows: { table_name: string; column_name: string; data_type: string }[] }).rows;
    expect(new Set(rows.map((r) => r.table_name))).toEqual(new Set(DETACHED));
    for (const { table_name, column_name, data_type } of rows) {
      expect(column_name, `${table_name}.${column_name}`).not.toMatch(/user|enrollment|seat|author|_at$|_by$|time|date/);
      expect(data_type, `${table_name}.${column_name}`).not.toMatch(/time|date|serial/);
    }
    const defaults = rows.map((r) => r.column_name).sort();
    expect(defaults).toEqual(["answer", "answers", "id", "id", "item_id", "survey_id", "survey_id", "text"]);
  });

  it("refer to nothing but their survey", async () => {
    const fks = await db().execute<{ table_name: string; foreign_table: string }>(sql`
      SELECT tc.table_name, ccu.table_name AS foreign_table
      FROM information_schema.table_constraints tc
      JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
      WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_name IN ('survey_responses', 'survey_texts')`);
    const rows = (fks as unknown as { rows: { table_name: string; foreign_table: string }[] }).rows;
    expect(rows.map((r) => r.foreign_table)).toEqual(["surveys", "surveys"]);
  });
});

describe("the close (§13, §18)", () => {
  it("stores the injected permutation under fresh v4 ids, each text with its own item's answer only, and no answer row", async () => {
    const id = await openSurvey(server, w);
    // Sent in roster order; a student's set is distinct by its point and its texts.
    for (const [n, s] of w.students.entries()) expect((await answer(server, id, s, setOf(s, n))).statusCode).toBe(200);

    const SEED = 7;
    const drawn = () => {
      const next = rng(SEED);
      return (max: number) => Math.floor(next() * max);
    };
    await closeSurvey(db(), id, { actor: SYSTEM_ACTOR, now: server.clock.now(), due: false, randomInt: drawn() });
    // The close reads the sent sets by seat, then shuffles them with the draws it is given.
    const bySeat = [...w.students.entries()].sort(([, a], [, b]) => (a.enrollmentId < b.enrollmentId ? -1 : 1));
    const expected = detachSurveyAnswers(ITEMS, bySeat.map(([n, s]) => setOf(s, n)), drawn());

    expect(await db().select().from(surveyAnswers).where(eq(surveyAnswers.surveyId, id))).toEqual([]);
    // Physical order, the one a dump or a sequential scan shows: the injected permutation, not the sending.
    const responses = await db().select().from(surveyResponses).where(eq(surveyResponses.surveyId, id)).orderBy(asc(sql`ctid`));
    const texts = await db().select().from(surveyTexts).where(eq(surveyTexts.surveyId, id)).orderBy(asc(sql`ctid`));
    expect(responses.map((r) => r.answers)).toEqual(expected.responses);
    expect(texts.map(({ itemId, text, answer }) => ({ itemId, text, answer }))).toEqual(expected.texts);

    // §18: a text carries its own item's closed answer and nothing of its author's other answers.
    for (const t of texts) {
      const author = w.students.findIndex((s) => t.text.endsWith(s.tag));
      const own = { pace: { point: author + 1 }, topics: { options: ["ptr"], other: true }, remarks: null }[t.itemId];
      expect(t.answer, t.text).toEqual(own);
      expect(Object.keys(t).sort()).toEqual(["answer", "id", "itemId", "surveyId", "text"]);
    }

    // A fresh v4 id each (random, no clock in it — a v1 or a v7 encodes its insertion time,
    // and an id shared with an answer row or a sequence would order them by sending).
    const ids = [...responses, ...texts].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rowId of ids) expect(rowId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("no answer beside an identity (§12, §14; 05 §5.7)", () => {
  it("serves the staff, owner or admin with Super Powers, a count only — while open and once closed — and audits no answer", async () => {
    const room = await surveyWorld(server);
    const id = await openSurvey(server, room);
    for (const [n, s] of room.students.entries()) await answer(server, id, s, setOf(s, n));
    const admin = await server.signInWithSuperPowers();
    const people = identities(room.students);
    const values = answerValues(room.students);

    // While open: neither who answered what nor any answer at all.
    for (const who of [room.owner, admin]) expectNone(await everyStaffRoute(room.classroomId, id, who), [...people, ...values], "an open survey's staff response");

    const closed = await call(server, "POST", `/app/api/surveys/${id}/close`, room.owner.headers);
    expect(closed.statusCode).toBe(200);
    // Closed: the respondents' identities never beside their answers — in this PR no answer is served at all.
    for (const who of [room.owner, admin]) expectNone(closed.body + (await everyStaffRoute(room.classroomId, id, who)), [...people, ...values], "a closed survey's staff response");

    const entries = await db().select().from(auditLog).where(sql`${auditLog.subjectId} = ${id} OR ${auditLog.payload}::text LIKE ${`%${id}%`}`);
    expect(entries.length).toBeGreaterThan(0);
    expectNone(JSON.stringify(entries), [...people, ...values], "an audit entry of the survey");
  });

  it("never shows a student another student's answers, nor an impersonation or a preview the impersonated student's", async () => {
    const room = await surveyWorld(server);
    const id = await openSurvey(server, room);
    const [first, second] = room.students as [Respondent, Respondent];
    await answer(server, id, second, setOf(second, 1));
    const theirs = [...textsOf(second.tag), second.id, second.enrollmentId, ...second.names];

    const admin = await server.signInWithSuperPowers();
    const impersonation = await sessionOf(db(), second.id, { kind: "impersonation", actorUserId: admin.id });
    const readers: [string, Record<string, string>][] = [
      ["another student", first.headers],
      ["a staff seat's preview", room.owner.headers],
      ["an impersonation of the respondent", impersonation],
    ];
    for (const [who, headers] of readers) {
      const bodies: string[] = [];
      for (const url of [`/app/api/student/classrooms/${room.classroomId}/surveys`, `/app/api/student/surveys/${id}`]) {
        const res = await call(server, "GET", url, headers);
        expect(res.statusCode, `${who} ${url}`).toBe(200);
        bodies.push(res.body);
      }
      // The other student's own writes answer with their own set only.
      if (who === "another student") bodies.push((await answer(server, id, first, setOf(first, 0), false)).body);
      expectNone(bodies.join("\n"), theirs, who);
    }
  });

  it("never logs an answer when its write fails in the database (§11)", async () => {
    const id = await openSurvey(server, w);
    const student = w.students[0]!;
    const secret = `leak-${randomUUID()}`;
    // A failure the write cannot meet otherwise (its seat, survey and answers are checked
    // first): a trigger that refuses the row, its text in pg's detail, as a NOT NULL or
    // CHECK violation prints it, and the statement's parameters in drizzle's message.
    await db().execute(sql`CREATE FUNCTION survey_test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'refused' USING ERRCODE = '23514', DETAIL = NEW::text, CONSTRAINT = 'survey_test_ck'; END $$`);
    await db().execute(sql`CREATE TRIGGER survey_test_refuse BEFORE INSERT OR UPDATE ON survey_answers
      FOR EACH ROW EXECUTE FUNCTION survey_test_refuse()`);
    try {
      const failure = await saveAnswers(db(), {
        surveyId: id,
        enrollmentId: student.enrollmentId,
        userId: student.id,
        answers: { remarks: { text: secret } },
        send: false,
      }).then(
        () => null,
        (err: Error) => err,
      );
      expect(failure).toBeInstanceOf(Error);
      expect(failure!.message).toContain("SQLSTATE 23514");
      const logged = JSON.stringify({ message: failure!.message, cause: (failure as { cause?: unknown }).cause, stack: failure!.stack });
      for (const leak of [secret, student.id, student.enrollmentId]) expect(logged).not.toContain(leak);
    } finally {
      await db().execute(sql`DROP TRIGGER survey_test_refuse ON survey_answers`);
      await db().execute(sql`DROP FUNCTION survey_test_refuse()`);
    }
  });
});
