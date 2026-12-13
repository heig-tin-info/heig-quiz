/**
 * The anonymity of a survey (ADR-153 §11–§14, §18), by construction and by
 * search: the detached tables have nothing that names a person or a time;
 * the close leaves no answer row, stores its rows in the injected
 * permutation under fresh random ids, a text beside its own item's answer
 * only; and no response a staff member, an admin with Super Powers, another
 * student, a staff seat's preview or an impersonation can read — nor an
 * audit entry — ever holds a respondent's answer, nor, once closed, an
 * answer beside who gave it, the results, the presentation and the export
 * files included; a free text is served beside its own item's answer only
 * (05 §5.7). The module publishes no live event
 * of its own, and a student's save or send none (§14): there is no stream
 * to search. The reminder (§23), the one act of the server on who has not
 * sent, names them to nobody but themselves: no staff or admin response,
 * no inbox of theirs and no audit entry relates a student to it.
 *
 * The AI analysis (§22) has a table of its own, `survey_analyses`: it
 * relates a member of the STAFF to an analysis — who asked, when, the
 * job's lease — and names the free texts it read by their ids, rows that
 * name nobody; it refers to no enrollment and no response, and no user but
 * the requester. The analysis's text reaches the staff's analysis route
 * only; the class synthesis's (2026-12-13), its own staff route and, once
 * shown, the presentation only: never a student, a staff seat's preview,
 * an impersonation, a token, an export nor the personal file (05 §5.7).
 */
import { randomUUID } from "node:crypto";

import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { MCP_CONSENT_REVISION, PERSONAL_DATA_EXPORT_PATH, SurveyResponsesExport, SurveyResults, SurveyTextsExport } from "@quiz/contracts";
import { rng } from "@quiz/core/rng";
import { detachSurveyAnswers, SCALE_POINTS, SURVEY_MIN_ANSWERS, type SurveyAnswerSet, type SurveyClosedAnswer } from "@quiz/domain";

import { SYSTEM_ACTOR } from "../../audit.js";
import { createApiToken } from "../../auth/tokens.js";
import type { AppConfig } from "../../config.js";
import { auditLog, notifications, surveyAnalyses, surveyAnswers, surveyResponses, surveyTexts, users } from "../../db/schema.js";
import { InProcessQueue } from "../../jobs.js";
import { routesOf, sessionOf, testServer, type Actor, type TestServer } from "../../test/http.js";
import {
  answer,
  answersOf,
  call,
  closedSurvey,
  ITEMS,
  openSurvey,
  surveyWorld,
  textsOf,
  type Respondent,
  type SurveyWorld,
} from "../../test/survey.js";
import { createLlm } from "../llm/service.js";
import { saveAnswers } from "./answers.js";
import { SURVEY_EXPORT_FORMATS } from "./export.js";
import { registerNotificationJobs } from "../notifications/jobs.js";
import { closeOutbox, NOTIFICATION_DELIVERY_QUEUE } from "../notifications/outbox.js";
import { SURVEY_TASKS } from "./jobs.js";
import { closeSurvey, surveyTick } from "./service.js";

let server: TestServer;
let w: SurveyWorld;

beforeAll(async () => {
  server = await testServer();
  server.clock.set(new Date());
  // The analysis's routes answer as they do with a model: the stub's (§22).
  server.app.llm = createLlm({ LLM_PROVIDER: "stub" }, null);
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

/** The staff routes {@link everyStaffRoute} called, as registered (`GET /app/api/surveys/:id`). */
const called = new Set<string>();

/**
 * Every staff route that reads or writes a survey, as `who`: their bodies,
 * concatenated — the export files included. A route added to the module
 * and missing here fails "covers every staff route".
 */
async function everyStaffRoute(classroomId: string, id: string, who: Actor): Promise<string> {
  const bodies: string[] = [];
  const hit = async (method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: object) => {
    const res = await call(server, method, url, who.headers, payload);
    expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(500);
    bodies.push(res.body);
    called.add(`${method} ${url.replace(id, ":id").replace(classroomId, ":id").replace(/texts\/[0-9a-f-]{36}/, "texts/:textId")}`);
    return res;
  };
  await hit("GET", `/app/api/classrooms/${classroomId}/surveys`);
  await hit("GET", `/app/api/surveys/${id}`);
  await hit("PATCH", `/app/api/surveys/${id}`, { closesAt: new Date(server.clock.now().getTime() + 7_200_000).toISOString() });
  await hit("POST", `/app/api/surveys/${id}/schedule`);
  await hit("POST", `/app/api/surveys/${id}/publish`);
  await hit("POST", `/app/api/surveys/${id}/duplicate`, {});
  await hit("POST", `/app/api/classrooms/${classroomId}/surveys`, { title: "Another" });
  const results = await hit("GET", `/app/api/surveys/${id}/results`);
  await hit("GET", `/app/api/surveys/${id}/presentation`);
  // A real text once closed, so that the mark's reply and its audit entry are searched too.
  const textId = results.statusCode === 200 ? (results.json() as SurveyResults).texts[0]?.id : undefined;
  await hit("PUT", `/app/api/surveys/${id}/texts/${textId ?? randomUUID()}`, { shown: false });
  for (const part of ["responses", "texts"]) for (const format of SURVEY_EXPORT_FORMATS) await hit("GET", `/app/api/surveys/${id}/${part}.${format}`);
  // The AI analysis (§22): asked for, read, edited — the stub's text holds no answer, and nothing beside it names anyone.
  await hit("POST", `/app/api/surveys/${id}/analysis`);
  await hit("GET", `/app/api/surveys/${id}/analysis`);
  await hit("PUT", `/app/api/surveys/${id}/analysis`, { text: "The staff's reading." });
  // The class synthesis (§22, 2026-12-13): asked for, read, shown, and the presentation that shows it.
  await hit("POST", `/app/api/surveys/${id}/synthesis`);
  await hit("GET", `/app/api/surveys/${id}/synthesis`);
  await hit("PUT", `/app/api/surveys/${id}/synthesis/shown`, { shown: true });
  await hit("GET", `/app/api/surveys/${id}/presentation`);
  return bodies.join("\n");
}


/**
 * What no export may let anyone do (§18): join a free text to its author's
 * response row. Over the results, the presentation and both text files:
 * an answer a text carries is shared by at least five rows; a choice reads
 * in its item's order in every row; an "Other" fewer than five rows show
 * is shown by none; and an item's texts without an answer hide among at
 * least five rows that could have written them (for a choice, rows that
 * show "Other" when any does) whose answer no text carries. The texts of `texts.json`.
 */
async function expectUnjoinable(room: SurveyWorld, id: string) {
  const get = (path: string) => call(server, "GET", `/app/api/surveys/${id}/${path}`, room.owner.headers);
  const rows = SurveyResponsesExport.parse((await get("responses.json")).json()).responses;
  const key = (a: SurveyClosedAnswer | undefined) => JSON.stringify(a ?? null);
  for (const item of ITEMS) {
    if (item.type !== "choice") continue;
    const order = item.options.map((o) => o.id);
    for (const r of rows) {
      const a = r[item.id];
      if (a && "options" in a) expect(a.options, `${item.id} in the item's order`).toEqual(order.filter((o) => a.options.includes(o)));
    }
    const others = rows.filter((r) => { const a = r[item.id]; return a && "options" in a && a.other; }).length;
    expect(others === 0 || others >= SURVEY_MIN_ANSWERS, `${item.id}: ${others} rows show Other`).toBe(true);
  }
  const { texts } = SurveyTextsExport.parse((await get("texts.json")).json());
  for (const path of ["results", "presentation"]) {
    const served = SurveyResults.parse((await get(path)).json()).texts;
    expect(served.map((t) => [t.text, t.answer]).sort(), path).toEqual(texts.map((t) => [t.text, t.answer]).sort());
  }
  for (const itemId of new Set(texts.map((t) => t.itemId))) {
    const own = texts.filter((t) => t.itemId === itemId);
    const labels = new Set(own.flatMap((t) => (t.answer === null ? [] : [key(t.answer)])));
    for (const label of labels) expect(rows.filter((r) => key(r[itemId]) === label).length, `${itemId} ${label}`).toBeGreaterThanOrEqual(SURVEY_MIN_ANSWERS);
    if (own.some((t) => t.answer === null)) {
      // A choice's text is an "Other" label: its author is a row that shows "Other", or any row when none does.
      const other = (a: SurveyClosedAnswer | undefined) => a !== undefined && "options" in a && a.other;
      const choice = ITEMS.find((i) => i.id === itemId)?.type === "choice" && rows.some((r) => other(r[itemId]));
      const mayWrite = (a: SurveyClosedAnswer | undefined) => !choice || other(a);
      const authors = rows.filter((r) => mayWrite(r[itemId]) && !labels.has(key(r[itemId])));
      expect(authors.length, `${itemId}: rows a bare text may be`).toBeGreaterThanOrEqual(SURVEY_MIN_ANSWERS);
    }
  }
  // One line per text in the CSV: its item, the text, the cell of the answer the JSON gives it.
  const cells = new Map(texts.map((t) => [t.text, t.answer]));
  const lines = (await get("texts.csv")).body.split("\r\n").slice(1, -1);
  expect(lines).toHaveLength(texts.length);
  for (const csvLine of lines) {
    const [, text, cell, ...rest] = csvLine.split(";");
    expect(rest, csvLine).toEqual([]);
    expect(cell === "", csvLine).toBe(cells.get(text!) === null);
  }
  return texts;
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
    expect(defaults).toEqual(["answer", "answers", "id", "id", "item_id", "shown", "survey_id", "survey_id", "text"]);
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

describe("the analysis's table (§22)", () => {
  it("relates the staff to an analysis, never a respondent: no enrollment, no response, no user but the requester", async () => {
    const columns = await db().execute<{ column_name: string }>(sql`
      SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'survey_analyses'`);
    const names = (columns as unknown as { rows: { column_name: string }[] }).rows.map((r) => r.column_name).sort();
    expect(names).toEqual(["display", "edited", "failure", "generated_at", "kind", "model", "requested_by", "running_since", "survey_id", "text", "text_ids"]);
    for (const name of names) expect(name).not.toMatch(/enrollment|seat|response|author|participation/);
    const fks = await db().execute<{ column_name: string; foreign_table: string }>(sql`
      SELECT kcu.column_name, ccu.table_name AS foreign_table
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name
      JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
      WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_name = 'survey_analyses'`);
    const refs = (fks as unknown as { rows: { column_name: string; foreign_table: string }[] }).rows.map((r) => `${r.column_name} → ${r.foreign_table}`);
    expect(refs.sort()).toEqual(["requested_by → users", "survey_id → surveys"]);
  });

  it("names the staff member who asked, never a respondent, and the texts it read by id only", async () => {
    const room = await surveyWorld(server, 6);
    const id = await closedSurvey(server, room);
    expect((await call(server, "POST", `/app/api/surveys/${id}/analysis`, room.assistant.headers)).statusCode).toBe(202);
    const [row] = await db().select().from(surveyAnalyses).where(eq(surveyAnalyses.surveyId, id));
    expect(row!.requestedBy).toBe(room.assistant.id);
    expectNone(JSON.stringify(row), [...identities(room.students), ...answerValues(room.students)], "the analysis's row");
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
      expect(Object.keys(t).sort()).toEqual(["answer", "id", "itemId", "shown", "surveyId", "text"]);
    }

    // A fresh v4 id each (random, no clock in it — a v1 or a v7 encodes its insertion time,
    // and an id shared with an answer row or a sequence would order them by sending).
    const ids = [...responses, ...texts].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rowId of ids) expect(rowId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("no answer beside an identity (§12, §14; 05 §5.7)", () => {
  it("serves the staff, owner or admin with Super Powers, a count while open, and once closed never an answer beside an identity; audits no answer", async () => {
    // Above the minimum, so that the results and the export serve answers to search beside.
    const room = await surveyWorld(server, 6);
    const id = await openSurvey(server, room, { comments: "all" });
    for (const [n, s] of room.students.entries()) await answer(server, id, s, answersOf(s.tag, (n % SCALE_POINTS) + 1));
    const admin = await server.signInWithSuperPowers();
    const people = identities(room.students);
    const values = answerValues(room.students);

    // While open: neither who answered what nor any answer at all.
    for (const who of [room.owner, admin]) expectNone(await everyStaffRoute(room.classroomId, id, who), [...people, ...values], "an open survey's staff response");

    const closed = await call(server, "POST", `/app/api/surveys/${id}/close`, room.owner.headers);
    expect(closed.statusCode).toBe(200);
    // Closed: the answers are served — the results, the presentation, the export — and no identity with them.
    for (const who of [room.owner, admin]) {
      const served = closed.body + (await everyStaffRoute(room.classroomId, id, who));
      expect(values.filter((v) => served.includes(v)), "the closed survey's answers are served").toEqual(values);
      expectNone(served, people, "a closed survey's staff response");
    }
    // Every staff route of the module was searched — the route tree's routes under `/app/api/surveys` and
    // `/app/api/classrooms/:id/surveys` only, the student's are this file's other tests' —: the close and
    // the deletion are called on their own.
    const registered = routesOf(server.app.printRoutes({ commonPrefix: false }))
      .map(({ method, path }) => `${method} ${path}`)
      .filter((r) => /^\w+ \/app\/api\/(surveys|classrooms\/:id\/surveys)/.test(r));
    expect(registered.filter((r) => !called.has(r)).sort()).toEqual(["DELETE /app/api/surveys/:id", "POST /app/api/surveys/:id/close"]);

    const entries = await db().select().from(auditLog).where(sql`${auditLog.subjectId} = ${id} OR ${auditLog.payload}::text LIKE ${`%${id}%`}`);
    expect(entries.length).toBeGreaterThan(0);
    expectNone(JSON.stringify(entries), [...people, ...values], "an audit entry of the survey");
  });

  it("never serves a free text beside an answer that joins it to its author's response row (§18)", async () => {
    // Six respondents: points 1, 2, 3, 4, 5, 1 — none given five times —, and the same choice
    // with "Other" by all six (everyoneSends).
    const room = await surveyWorld(server, 6);
    const id = await closedSurvey(server, room, { comments: "all" });
    const own = (t: { itemId: string; text: string }): SurveyClosedAnswer | null => {
      const point = (room.students.findIndex((s) => t.text.endsWith(s.tag)) % SCALE_POINTS) + 1;
      return { pace: { point }, topics: { options: ["ptr"], other: true }, remarks: null }[t.itemId]!;
    };
    const texts = await expectUnjoinable(room, id);
    for (const t of texts) if (t.answer !== null) expect(t.answer, t.text).toEqual(own(t));
    // The choice every respondent made is kept; no point, each given fewer than five times, is.
    expect(texts.filter((t) => t.answer !== null).map((t) => t.itemId)).toEqual(Array(room.students.length).fill("topics"));
    // And the responses, one row per respondent, hold no free text at all.
    for (const path of ["responses.csv", "responses.json"]) {
      expectNone((await call(server, "GET", `/app/api/surveys/${id}/${path}`, room.owner.headers)).body, answerValues(room.students), path);
    }
  });

  it("places no text on a row by its options' order, a rare Other or elimination (§18)", async () => {
    // Six respondents: five give point 2, one point 1, each with a comment; the same two options
    // in two orders, and one "Other" with them.
    const room = await surveyWorld(server, 6);
    const id = await openSurvey(server, room, { comments: "all" });
    for (const [n, s] of room.students.entries()) {
      const topics = { options: n === 4 ? ["rec", "ptr"] : ["ptr", "rec"], ...(n === 5 ? { other: `other-label-${s.tag}` } : {}) };
      const res = await answer(server, id, s, { pace: { point: n < 5 ? 2 : 1, comment: `pace-comment-${s.tag}` }, topics, remarks: { text: `remarks-text-${s.tag}` } });
      expect(res.statusCode, res.body).toBe(200);
    }
    expect((await call(server, "POST", `/app/api/surveys/${id}/close`, room.owner.headers)).statusCode).toBe(200);
    const texts = await expectUnjoinable(room, id);
    // The bare point-1 comment would be its row's by elimination: no comment of the scale carries its point.
    expect(texts.filter((t) => t.itemId === "pace").map((t) => t.answer)).toEqual(Array(6).fill(null));
    const rows = SurveyResponsesExport.parse((await call(server, "GET", `/app/api/surveys/${id}/responses.json`, room.owner.headers)).json()).responses;
    expect(new Set(rows.map((r) => JSON.stringify(r.topics)))).toEqual(new Set([JSON.stringify({ options: ["ptr", "rec"], other: false })]));
  });

  it("hides an Other label only among the rows that chose Other (§18)", async () => {
    // {ptr}×14, {ptr, Other}×5, {rec}×3, {ptr, rec}×2, {rec, Other}×1: six rare rows, one of them with an "Other".
    const sets = [
      ...Array<string[]>(14).fill(["ptr"]),
      ...Array<string[]>(5).fill(["ptr", "Other"]),
      ...Array<string[]>(3).fill(["rec"]),
      ...Array<string[]>(2).fill(["ptr", "rec"]),
      ["rec", "Other"],
    ];
    const room = await surveyWorld(server, sets.length);
    const id = await openSurvey(server, room, { comments: "all" });
    for (const [n, s] of room.students.entries()) {
      const options = sets[n]!.filter((o) => o !== "Other");
      const topics = { options, ...(sets[n]!.includes("Other") ? { other: `other-label-${s.tag}` } : {}) };
      const res = await answer(server, id, s, { pace: { point: 3 }, topics, remarks: { text: `remarks-text-${s.tag}` } });
      expect(res.statusCode, res.body).toBe(200);
    }
    expect((await call(server, "POST", `/app/api/surveys/${id}/close`, room.owner.headers)).statusCode).toBe(200);
    const texts = await expectUnjoinable(room, id);
    // The lone {rec, Other} label would be its row's by elimination among the rows that chose "Other".
    expect(texts.filter((t) => t.itemId === "topics").map((t) => t.answer)).toEqual(Array(6).fill(null));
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
      // The survey's routes, and the Activities that carry its card (ADR-153 §1): the home and the classroom page.
      for (const url of [
        `/app/api/student/classrooms/${room.classroomId}/surveys`,
        `/app/api/student/surveys/${id}`,
        "/app/api/student/home",
        `/app/api/student/classrooms/${room.classroomId}`,
      ]) {
        const res = await call(server, "GET", url, headers);
        expect(res.statusCode, `${who} ${url}`).toBe(200);
        bodies.push(res.body);
      }
      // The other student's own writes answer with their own set only.
      if (who === "another student") bodies.push((await answer(server, id, first, setOf(first, 0), false)).body);
      expectNone(bodies.join("\n"), theirs, who);
    }
  });

  /**
   * Every response but the staff's own routes of an AI text (`own`): every student route and personal file of a
   * student, an impersonation and a staff seat's preview; the text's own routes, asked by them and by the owner's
   * token; what a token reads of the survey; the staff's other routes and exports; the requester's personal file
   * and the audit.
   */
  async function everyOtherExit(room: SurveyWorld, id: string, own: string[], staffUrls: string[]): Promise<string> {
    const admin = await server.signInWithSuperPowers();
    const [student] = room.students as [Respondent];
    const impersonation = await sessionOf(db(), student.id, { kind: "impersonation", actorUserId: admin.id });
    const made = await createApiToken(db(), room.owner.id, { name: "t", expiresInDays: 30, scope: "quiz", consentRevision: MCP_CONSENT_REVISION });
    const token = { authorization: `Bearer ${made.token}` };
    const bodies: string[] = [];
    const studentUrls = [
      `/app/api/student/classrooms/${room.classroomId}/surveys`,
      `/app/api/student/surveys/${id}`,
      "/app/api/student/home",
      `/app/api/student/classrooms/${room.classroomId}`,
      PERSONAL_DATA_EXPORT_PATH,
    ];
    for (const headers of [student.headers, impersonation, room.owner.headers]) {
      for (const url of studentUrls) bodies.push((await call(server, "GET", url, headers)).body);
    }
    for (const headers of [student.headers, impersonation, token]) for (const url of own) bodies.push((await call(server, "GET", url, headers)).body);
    // What a token reads of the survey (§25, amended): the definition, never an AI text.
    for (const url of [`/app/api/surveys/${id}`, `/app/api/classrooms/${room.classroomId}/surveys`]) bodies.push((await call(server, "GET", url, token)).body);
    for (const url of staffUrls) bodies.push((await call(server, "GET", url, room.owner.headers)).body);
    for (const part of ["responses", "texts"]) for (const format of SURVEY_EXPORT_FORMATS) bodies.push((await call(server, "GET", `/app/api/surveys/${id}/${part}.${format}`, room.owner.headers)).body);
    bodies.push((await call(server, "GET", PERSONAL_DATA_EXPORT_PATH, room.owner.headers)).body);
    bodies.push(JSON.stringify(await db().select().from(auditLog).where(eq(auditLog.subjectId, id))));
    return bodies.join("\n");
  }

  it("serves the AI analysis to the course's staff on its own route only (§22; 05 §5.7)", async () => {
    const room = await surveyWorld(server, 6);
    const id = await closedSurvey(server, room, { comments: "all" });
    expect((await call(server, "POST", `/app/api/surveys/${id}/analysis`, room.owner.headers)).statusCode).toBe(202);
    const marker = `analysis-marker-${randomUUID()}`;
    expect((await call(server, "PUT", `/app/api/surveys/${id}/analysis`, room.owner.headers, { text: marker })).statusCode).toBe(200);
    expect((await call(server, "GET", `/app/api/surveys/${id}/analysis`, room.assistant.headers)).body).toContain(marker);
    const staffUrls = [`/app/api/surveys/${id}`, `/app/api/classrooms/${room.classroomId}/surveys`, `/app/api/surveys/${id}/results`, `/app/api/surveys/${id}/presentation`, `/app/api/surveys/${id}/synthesis`];
    expectNone(await everyOtherExit(room, id, [`/app/api/surveys/${id}/analysis`], staffUrls), [marker], "a response other than the staff's analysis");
  });

  it("serves the class synthesis to the course's staff, and on the presentation once shown, only (§22, 2026-12-13; 05 §5.7)", async () => {
    const room = await surveyWorld(server, 6);
    const id = await closedSurvey(server, room, { comments: "all" });
    expect((await call(server, "POST", `/app/api/surveys/${id}/synthesis`, room.owner.headers)).statusCode).toBe(202);
    // The synthesis has no edit: its text is the model's, here a marker written in its place.
    const marker = `synthesis-marker-${randomUUID()}`;
    await db().update(surveyAnalyses).set({ text: marker }).where(and(eq(surveyAnalyses.surveyId, id), eq(surveyAnalyses.kind, "class")));
    expect((await call(server, "PUT", `/app/api/surveys/${id}/synthesis/shown`, room.assistant.headers, { shown: true })).statusCode).toBe(200);
    expect((await call(server, "GET", `/app/api/surveys/${id}/synthesis`, room.assistant.headers)).body).toContain(marker);
    expect((await call(server, "GET", `/app/api/surveys/${id}/presentation`, room.owner.headers)).body).toContain(marker);
    const staffUrls = [`/app/api/surveys/${id}`, `/app/api/classrooms/${room.classroomId}/surveys`, `/app/api/surveys/${id}/results`, `/app/api/surveys/${id}/analysis`];
    // Its own routes refused to every other caller are `survey.synthesis.db.test.ts`'s: not asked again here.
    expectNone(await everyOtherExit(room, id, [], staffUrls), [marker], "a response other than the staff's synthesis and the presentation");
  });

  it("shows an impersonation whether the student sent, and nothing else of where their answers stand (§8, §14)", async () => {
    // The product owner's decision of 2026-12-12: an impersonation is told whether the
    // student sent, never whether they saved, never what. Its student responses differ
    // by `sent` alone, beyond the student's own ids and names.
    const room = await surveyWorld(server);
    const id = await openSurvey(server, room);
    const closed = await closedSurvey(server, room, { title: "Closed before" });
    const [sender, saver, idle] = room.students as [Respondent, Respondent, Respondent];
    await answer(server, id, sender, setOf(sender, 1));
    await answer(server, id, saver, setOf(saver, 2), false);
    const admin = await server.signInWithSuperPowers();
    const values = [sender, saver, idle].flatMap((s) => textsOf(s.tag));
    const seen: string[] = [];
    for (const student of [sender, saver, idle]) {
      const as = await sessionOf(db(), student.id, { kind: "impersonation", actorUserId: admin.id });
      const bodies: string[] = [];
      for (const url of [
        "/app/api/student/home",
        `/app/api/student/classrooms/${room.classroomId}`,
        `/app/api/student/classrooms/${room.classroomId}/surveys`,
        `/app/api/student/surveys/${id}`,
        `/app/api/student/surveys/${closed}`,
      ]) {
        const res = await call(server, "GET", url, as);
        expect(res.statusCode, `${student.tag} ${url}`).toBe(200);
        bodies.push(res.body);
      }
      let all = bodies.join("\n");
      // No student's answer value, theirs or another's, in any response.
      expectNone(all, values, `an impersonation of ${student.tag}`);
      // `started` is never told: null in every card, never a boolean.
      expect(all).not.toMatch(/"started":(true|false)/);
      expect(all).toContain('"started":null');
      for (const own of [student.id, student.enrollmentId, student.tag, ...student.names]) all = all.split(own).join("<self>");
      seen.push(all.replace(/"serverNow":"[^"]*"/g, '"serverNow":"<now>"'));
    }
    const [ofSender, ofSaver, ofIdle] = seen as [string, string, string];
    // Saved without sending and nothing at all read the same.
    expect(ofSaver).toBe(ofIdle);
    // Sent differs, and by `sent` alone: the open survey's cards and its page.
    expect(ofSender).not.toBe(ofSaver);
    const unsent = (body: string) => body.replaceAll('"sent":true', '"sent":false');
    expect(unsent(ofSender)).toBe(unsent(ofSaver));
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

describe("the reminder names nobody to the staff (§14, §23)", () => {
  it("leaves no staff or admin response, no inbox of theirs and no audit entry relating a student to it", async () => {
    const HOUR = 3_600_000;
    /** The kind as a JSON value (the migration's name, `…_survey_reminder`, is in the system status). */
    const REMINDER = '"survey_reminder"';
    const room = await surveyWorld(server, 4);
    const start = server.clock.now();
    const id = await openSurvey(server, room, { closesAt: new Date(start.getTime() + 72 * HOUR).toISOString() });
    const [first, second] = room.students as [Respondent, Respondent];
    expect((await answer(server, id, first, setOf(first, 0))).statusCode).toBe(200);
    // Saved, not sent: reminded like a student who wrote nothing.
    expect((await answer(server, id, second, setOf(second, 1), false)).statusCode).toBe(200);
    const notSent = room.students.slice(1);
    const admin = await server.signInWithSuperPowers();
    const audited = () => db().select().from(auditLog).where(sql`${auditLog.subjectId} = ${id} OR ${auditLog.payload}::text LIKE ${`%${id}%`}`);
    const before = await audited();

    const pass = async (hours: number) => {
      server.clock.set(new Date(start.getTime() + hours * HOUR));
      try {
        await SURVEY_TASKS[0]!.run(server.app, { SURVEYS: true } as AppConfig);
      } finally {
        server.clock.set(start);
      }
    };
    await pass(49);
    // It went, to exactly those who had not sent.
    const bells = await db()
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(sql`${notifications.payload}->>'kind' = 'survey_reminder' and ${notifications.payload}->>'surveyId' = ${id}`);
    expect(bells.map((b) => b.userId).sort()).toEqual(notSent.map((s) => s.id).sort());

    // No audit entry of the reminder: the log keeps an author and a time for three years.
    expect(await audited()).toEqual(before);
    const people = identities(notSent);
    for (const who of [room.owner, room.assistant, admin]) {
      // The survey's routes name nobody; the staff's own inbox holds no reminder.
      expectNone(await everyStaffRoute(room.classroomId, id, who), people, "a staff route after the reminder");
      const inbox = await call(server, "GET", "/app/api/notifications", who.headers);
      expect(inbox.statusCode).toBe(200);
      expectNone(inbox.body, [REMINDER, id, ...people], "a staff member's own inbox");
    }
    // The administrator's screens name no notification of anyone else, and none of this one.
    for (const url of ["/app/api/admin/users", "/app/api/admin/activity", "/app/api/admin/tasks", "/app/api/admin/system"]) {
      const res = await call(server, "GET", url, admin.headers);
      expect(res.statusCode, url).toBeLessThan(500);
      expectNone(res.body, [REMINDER, id], url);
    }
    // The close sweeps the reminder's bells: who had not sent stays nowhere past it.
    await pass(73);
    expect(await db().select().from(notifications).where(sql`${notifications.payload}->>'kind' = 'survey_reminder' and ${notifications.payload}->>'surveyId' = ${id}`)).toEqual([]);
  });
});

/**
 * A logger that keeps every line as the process log would write it: its
 * bindings, its fields, an error's message, stack and own properties.
 */
function capturingLog(lines: string[], bindings: object = {}): FastifyInstance["log"] {
  const errors = (_key: string, value: unknown) => (value instanceof Error ? { ...value, message: value.message, stack: value.stack } : value);
  const write = (obj: unknown, msg?: string) => {
    lines.push(JSON.stringify({ ...bindings, ...(typeof obj === "object" && obj !== null ? obj : { msg: obj }), msg }, errors));
  };
  return {
    level: "trace",
    trace: write,
    debug: write,
    info: write,
    warn: write,
    error: write,
    fatal: write,
    silent: () => {},
    child: (more: object) => capturingLog(lines, { ...bindings, ...more }),
  } as unknown as FastifyInstance["log"];
}

describe("the reminder names nobody in a log line (F-SURV-20)", () => {
  it("from the tick through the delivery, its dry run and its failures", async () => {
    const HOUR = 3_600_000;
    const room = await surveyWorld(server, 3);
    const start = server.clock.now();
    const id = await openSurvey(server, room, { closesAt: new Date(start.getTime() + 72 * HOUR).toISOString() });
    const [sender, ...notSent] = room.students as [Respondent, ...Respondent[]];
    expect((await answer(server, id, sender, setOf(sender, 0))).statusCode).toBe(200);
    const addresses = (await db().select({ email: users.email }).from(users)).map((u) => u.email).filter((e) => notSent.some((s) => s.names.includes(e)));
    const secrets = [...identities(notSent), ...addresses];
    const lines: string[] = [];
    const log = capturingLog(lines);
    const config = {
      WEB_URL: "https://quiz.test",
      TEAMS_CLIENT_ID: "",
      TEAMS_CLIENT_SECRET: "",
      TEAMS_ALLOWED_TENANTS: [],
      SCW_SECRET_KEY: "",
      SCW_DEFAULT_PROJECT_ID: "",
      MAIL_FROM: "quiz@heig.test",
      MAIL_FROM_NAME: "Quiz",
      MAIL_REGION: "fr-par",
    } as unknown as AppConfig;
    /** The delivery worker over an in-process queue, logging into `lines`, as the API registers it. */
    const worker = async (over: Partial<AppConfig> = {}) => {
      const queue = new InProcessQueue(true, log);
      await registerNotificationJobs({ db: db(), log, addHook: () => {} } as unknown as FastifyInstance, queue, { ...config, ...over });
      return queue;
    };
    const settled = (n: number, pattern: string) => vi.waitFor(() => expect(lines.filter((l) => l.includes(pattern)).length).toBeGreaterThanOrEqual(n));

    try {
      // The tick claims and tells; the e-mails go in dry run.
      const queue = await worker();
      server.clock.set(new Date(start.getTime() + 49 * HOUR));
      try {
        await surveyTick(db(), server.clock.now(), { notify: true, log });
      } finally {
        server.clock.set(start);
      }
      await settled(notSent.length, "dry-run");
      // A payload that no longer parses.
      await queue.send(NOTIFICATION_DELIVERY_QUEUE, { userId: notSent[0]!.id, channel: "email", payload: { kind: "survey_reminder", surveyId: "gone" } });
      await settled(1, "no longer parses");
      closeOutbox();

      // A provider that fails, its error quoting the address.
      vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => new Response(`rejected ${String(init.body)}`, { status: 500 }));
      const failing = await worker({ SCW_SECRET_KEY: "secret", SCW_DEFAULT_PROJECT_ID: "project" } as Partial<AppConfig>);
      await failing.send(NOTIFICATION_DELIVERY_QUEUE, { userId: notSent[0]!.id, channel: "email", payload: { kind: "survey_reminder", surveyId: id, surveyTitle: "Mid-term" } });
      await settled(1, "in-process job failed");
    } finally {
      vi.unstubAllGlobals();
      closeOutbox();
    }
    expect(lines.some((l) => l.includes("notification delivery failed") && l.includes("http_500"))).toBe(true);
    expectNone(lines.join("\n"), secrets, "a log line of the reminder");
  });
});
