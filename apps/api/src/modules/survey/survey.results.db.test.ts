/**
 * A closed survey's results (ADR-153 §16–§21) over the real application:
 * who reaches them and when (invariant 6, §16, §25), the tallies under the
 * minimum, the comments setting with the teacher's marks (§20, §21), and
 * the export's two parts in its two formats (§17–§19). The search for an
 * identity in every response is `survey.anonymity.db.test.ts`'s.
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SurveyResponsesExport, SurveyResults, SurveyTextsExport, SURVEY_EXPORT_PARTS } from "@quiz/contracts";
import { LABELS } from "@quiz/docexport";

import { createApiToken } from "../../auth/tokens.js";
import { auditLog } from "../../db/schema.js";
import { kioskStation } from "../../test/kiosk.js";
import { sessionOf, testServer, type Method, type TestServer } from "../../test/http.js";
import { call, closedSurvey, ITEMS, openSurvey, surveyWorld, textsOf, type SurveyWorld } from "../../test/survey.js";
import * as evaluationService from "../evaluation/service.js";
import { SURVEY_EXPORT_FORMATS } from "./export.js";

let server: TestServer;
/** Six students: above the minimum of five (§16). */
let w: SurveyWorld;

beforeAll(async () => {
  server = await testServer();
  server.clock.set(new Date());
  w = await surveyWorld(server, 6);
});
afterAll(async () => {
  await server.close();
});

const db = () => server.app.db;
const refusal = (res: { statusCode: number; json: () => unknown }) => [res.statusCode, (res.json() as { error: string }).error];
const get = (id: string, path: string, headers: Record<string, string> = w.owner.headers) => call(server, "GET", `/app/api/surveys/${id}/${path}`, headers);
const resultsOf = async (id: string, path = "results") => {
  const res = await get(id, path);
  expect(res.statusCode, res.body).toBe(200);
  return SurveyResults.parse(res.json());
};
const mark = (id: string, textId: string, shown: boolean, headers = w.owner.headers) =>
  call(server, "PUT", `/app/api/surveys/${id}/texts/${textId}`, headers, { shown });

/** Every route of the results, as `[method, url, payload]`. */
const resultRoutes = (id: string, textId: string = randomUUID()): [Method, string, object?][] => [
  ["GET", `/app/api/surveys/${id}/results`],
  ["GET", `/app/api/surveys/${id}/presentation`],
  ["PUT", `/app/api/surveys/${id}/texts/${textId}`, { shown: true }],
  ...SURVEY_EXPORT_PARTS.flatMap((part) => SURVEY_EXPORT_FORMATS.map((format): [Method, string] => ["GET", `/app/api/surveys/${id}/${part}.${format}`])),
];

describe("who reaches the results, and when (invariant 6, §16, §25)", () => {
  it("has none before the close: a draft's and an open survey's are 409 wrong_state", async () => {
    const created = await call(server, "POST", `/app/api/classrooms/${w.classroomId}/surveys`, w.owner.headers, { title: "Draft", items: ITEMS });
    const open = await openSurvey(server, w, { comments: "all" });
    for (const id of [(created.json() as { id: string }).id, open]) {
      for (const [method, url, payload] of resultRoutes(id)) {
        expect(refusal(await call(server, method, url, w.owner.headers, payload)), url).toEqual([409, "wrong_state"]);
      }
    }
  });

  it("is the 404 of a missing survey to a token, a student, a student of another classroom and a teacher off the course; nobody to a seb or kiosk session", async () => {
    const id = await closedSurvey(server, w, { comments: "all" });
    const textId = (await resultsOf(id)).texts[0]!.id;
    const bearer = { authorization: `Bearer ${(await createApiToken(db(), w.owner.id, { name: "t", expiresInDays: 30, scope: "api" })).token}` };
    for (const headers of [bearer, w.students[0]!.headers, w.outsider.headers, w.stranger.headers]) {
      for (const [method, url, payload] of resultRoutes(id, textId)) {
        expect(refusal(await call(server, method, url, headers, payload)), url).toEqual([404, "not_found"]);
      }
    }
    const exam = await evaluationService.createEvaluation(db(), { classroomId: w.classroomId, title: "Exam", mode: "exam", createdBy: w.owner.id });
    const station = await kioskStation(server.app);
    const kiosk = await sessionOf(db(), w.owner.id, { kind: "kiosk", evaluationId: exam.id, deviceId: station.deviceId });
    for (const headers of [await sessionOf(db(), w.owner.id, { kind: "seb", evaluationId: exam.id }), { ...kiosk, cookie: `${kiosk.cookie}; ${station.cookie}` }]) {
      for (const [method, url, payload] of resultRoutes(id, textId)) expect((await call(server, method, url, headers, payload)).statusCode, url).toBe(401);
    }
    // Nothing was marked by the refused calls.
    expect((await resultsOf(id)).texts.every((t) => t.shown)).toBe(true);
  });

  it("is every member's: an assistant and an admin with Super Powers read, mark and export", async () => {
    const id = await closedSurvey(server, w, { comments: "picked" });
    const textId = (await resultsOf(id)).texts[0]!.id;
    const admin = await server.signInWithSuperPowers();
    for (const who of [w.assistant, admin]) {
      for (const [method, url, payload] of resultRoutes(id, textId)) {
        expect((await call(server, method, url, who.headers, payload)).statusCode, `${url}`).toBe(200);
      }
    }
  });
});

describe("the results (§16)", () => {
  it("shows a survey under the minimum as its count alone, in every route", async () => {
    const small = await surveyWorld(server);
    const id = await closedSurvey(server, small, { comments: "all" });
    for (const path of ["results", "presentation"]) {
      const res = await get(id, path, small.owner.headers);
      expect(SurveyResults.parse(res.json()), path).toEqual({ responses: 3, items: [], texts: [] });
    }
    const json = (path: string) => get(id, path, small.owner.headers).then((r) => r.json() as { responses?: unknown[]; texts?: unknown[] });
    expect((await json("responses.json")).responses).toEqual([]);
    expect((await json("texts.json")).texts).toEqual([]);
    for (const part of SURVEY_EXPORT_PARTS) {
      const lines = (await get(id, `${part}.csv`, small.owner.headers)).body.split("\r\n");
      expect(lines.slice(1), part).toEqual([""]);
    }
  });

  it("tallies a centered scale over its points, a multiple choice over its respondents, and lists the texts by item", async () => {
    const id = await closedSurvey(server, w);
    const results = await resultsOf(id);
    expect(results.responses).toBe(6);
    // Points 1, 2, 3, 4, 5, 1 (everyoneSends); every student chose Pointers and Other.
    expect(results.items).toEqual([
      {
        itemId: "pace",
        answered: 6,
        tally: {
          type: "scale",
          reading: "centered",
          points: [2, 1, 1, 1, 1].map((count) => ({ count, share: count / 6 })),
          notApplicable: 0,
        },
      },
      {
        itemId: "topics",
        answered: 6,
        tally: {
          type: "choice",
          options: [
            { optionId: "ptr", count: 6, share: 1 },
            { optionId: "rec", count: 0, share: 0 },
          ],
          other: { count: 6, share: 1 },
        },
      },
      { itemId: "remarks", answered: 6, tally: null },
    ]);
    expect(results.texts.map((t) => t.itemId)).toEqual([...Array(6).fill("pace"), ...Array(6).fill("topics"), ...Array(6).fill("remarks")]);
    expect(new Set(results.texts.map((t) => t.text))).toEqual(new Set(w.students.flatMap((s) => textsOf(s.tag))));
    // `never`, the default: the teacher reads every text, the class none.
    expect(results.texts.every((t) => !t.shown)).toBe(true);
  });
});

describe("the comments setting and the marks (§20, §21)", () => {
  it("under never: the class sees no text, and there is none to mark", async () => {
    const id = await closedSurvey(server, w);
    const textId = (await resultsOf(id)).texts[0]!.id;
    expect((await resultsOf(id, "presentation")).texts).toEqual([]);
    for (const shown of [true, false]) expect(refusal(await mark(id, textId, shown))).toEqual([409, "comments_never"]);
  });

  it("under picked: the class sees the texts the teacher shows, each audited with its id and never its text", async () => {
    const id = await closedSurvey(server, w, { comments: "picked" });
    const [first, second] = (await resultsOf(id)).texts;
    expect((await resultsOf(id, "presentation")).texts).toEqual([]);

    const shown = await mark(id, second!.id, true);
    expect(shown.statusCode, shown.body).toBe(200);
    expect(SurveyResults.parse(shown.json()).texts.filter((t) => t.shown).map((t) => t.id)).toEqual([second!.id]);
    // Again: no change, no second entry.
    expect((await mark(id, second!.id, true)).statusCode).toBe(200);
    const presented = await resultsOf(id, "presentation");
    expect(presented.texts).toEqual([{ ...second!, shown: true }]);
    expect(presented.items).toEqual((await resultsOf(id)).items);

    const entries = await db().select().from(auditLog).where(and(eq(auditLog.subjectId, id), eq(auditLog.action, "survey.text_mark")));
    expect(entries.map((e) => e.payload)).toEqual([{ textId: second!.id, shown: true }]);
    expect(entries[0]!.actorUserId).toBe(w.owner.id);

    expect((await mark(id, second!.id, false)).statusCode).toBe(200);
    expect((await resultsOf(id, "presentation")).texts).toEqual([]);
    expect(first!.shown).toBe(false);
  });

  it("under all: the class sees every text but those the teacher hides", async () => {
    const id = await closedSurvey(server, w, { comments: "all" });
    const texts = (await resultsOf(id)).texts;
    expect((await resultsOf(id, "presentation")).texts).toHaveLength(texts.length);
    expect((await mark(id, texts[0]!.id, false)).statusCode).toBe(200);
    expect((await resultsOf(id, "presentation")).texts.map((t) => t.id)).toEqual(texts.slice(1).map((t) => t.id));
  });

  it("answers a text of another survey, or none, the 404 of a missing text", async () => {
    const id = await closedSurvey(server, w, { comments: "all" });
    const other = await closedSurvey(server, w, { comments: "all" });
    const theirs = (await resultsOf(other)).texts[0]!.id;
    expect(refusal(await mark(id, theirs, false))).toEqual([404, "not_found"]);
    expect(refusal(await mark(id, randomUUID(), false))).toEqual([404, "not_found"]);
    expect((await resultsOf(other)).texts.every((t) => t.shown)).toBe(true);
  });
});

describe("the export (§17–§19)", () => {
  it("gives the responses, one per respondent, the closed answers only, as JSON and as CSV", async () => {
    const id = await closedSurvey(server, w);
    const json = await get(id, "responses.json");
    expect(json.headers["content-type"]).toContain("application/json");
    expect(json.headers["content-disposition"]).toContain("mid-term-feedback-responses.json");
    const record = SurveyResponsesExport.parse(json.json());
    expect(record.survey.id).toBe(id);
    expect(record.items.map((i) => i.id)).toEqual(["pace", "topics", "remarks"]);
    expect(record.responses.map((r) => r.pace).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual(
      [1, 1, 2, 3, 4, 5].map((point) => ({ point })),
    );
    for (const r of record.responses) expect(r).toEqual({ pace: r.pace, topics: { options: ["ptr"], other: true } });

    const csv = await get(id, "responses.csv");
    expect(csv.headers["content-type"]).toContain("text/csv");
    const [header, ...rows] = csv.body.replace(/^﻿/, "").split("\r\n");
    expect(header).toBe("The pace;What to revisit");
    expect(rows.slice(0, -1).sort()).toEqual(["1;Pointers | Other", "1;Pointers | Other", "2;Pointers | Other", "3;Pointers | Other", "4;Pointers | Other", "5;Pointers | Other"]);
  });

  it("gives the free texts, each beside its own item's answer, its fixed words in the reader's language", async () => {
    const id = await closedSurvey(server, w);
    const record = SurveyTextsExport.parse((await get(id, "texts.json")).json());
    expect(record.texts).toHaveLength(18);
    expect(Object.keys(record.texts[0]!).sort()).toEqual(["answer", "itemId", "text"]);

    for (const lang of ["en", "fr"] as const) {
      const l = LABELS[lang];
      const csv = await get(id, "texts.csv", { ...w.owner.headers, "accept-language": lang });
      const [header, ...rows] = csv.body.replace(/^﻿/, "").split("\r\n");
      expect(header, lang).toBe(`${l.question};${l.surveyText};${l.answer}`);
      expect(rows).toHaveLength(19);
      expect(rows).toContain(`What to revisit;other-label-${w.students[0]!.tag};Pointers | ${l.surveyOther}`);
      expect(rows).toContain(`Anything else?;remarks-text-${w.students[0]!.tag};`);
    }
  });

  it("writes not applicable in the reader's words, leaves out an item under the minimum, and audits each download with the survey alone", async () => {
    const id = await openSurvey(server, w);
    for (const [n, s] of w.students.entries()) {
      const pace = n === 0 ? { notApplicable: true, comment: "na-comment" } : { point: 3 };
      const res = await call(server, "POST", `/app/api/student/surveys/${id}/send`, s.headers, { answers: { pace, remarks: { text: `fine ${n}` } } });
      expect(res.statusCode, res.body).toBe(200);
    }
    expect((await call(server, "POST", `/app/api/surveys/${id}/close`, w.owner.headers)).statusCode).toBe(200);
    // Five points and one "not applicable": the scale at its minimum; nobody chose a topic: its count only, no column.
    expect((await resultsOf(id)).items[1]).toEqual({ itemId: "topics", answered: 0, tally: null });
    for (const lang of ["en", "fr"] as const) {
      const words = { ...w.owner.headers, "accept-language": lang };
      const responses = (await get(id, "responses.csv", words)).body.replace(/^\uFEFF/, "").split("\r\n");
      expect(responses.slice(0, -1).sort(), lang).toEqual(["3", "3", "3", "3", "3", LABELS[lang].surveyNotApplicable, "The pace"].sort());
      expect((await get(id, "texts.csv", words)).body, lang).toContain(`The pace;na-comment;${LABELS[lang].surveyNotApplicable}\r\n`);
    }

    const before = (await db().select().from(auditLog).where(and(eq(auditLog.subjectId, id), eq(auditLog.action, "survey.export")))).length;
    for (const part of SURVEY_EXPORT_PARTS) for (const format of SURVEY_EXPORT_FORMATS) expect((await get(id, `${part}.${format}`)).statusCode).toBe(200);
    const entries = await db().select().from(auditLog).where(and(eq(auditLog.subjectId, id), eq(auditLog.action, "survey.export")));
    expect(entries.length - before).toBe(4);
    for (const e of entries) expect([e.subjectType, e.payload]).toEqual(["survey", null]);
  });
});
