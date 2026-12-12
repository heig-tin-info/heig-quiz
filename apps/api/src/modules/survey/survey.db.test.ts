/**
 * Surveys (ADR-153) over the real application: the staff's life cycle and
 * its refusals (§7, §9), the ticker's opening and close, duplication (§6)
 * and deletion (§24); who reaches what (invariant 6, §8) — every caller
 * the student routes refuse or narrow; a student's answers (§5, §12, §13)
 * under the server's clock (invariant 5); and the roster lines that leave
 * their claimant (§12). The anonymity of the close is
 * `survey.anonymity.db.test.ts`'s.
 */
import { randomUUID } from "node:crypto";

import { desc, eq, gt, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StudentSurvey, StudentSurveyCard, SurveyDetail, SurveySummary } from "@quiz/contracts";

import { createApiToken } from "../../auth/tokens.js";
import { SYSTEM_ACTOR } from "../../audit.js";
import { auditLog, enrollments, surveyAnswers, surveyParticipations, surveyResponses, surveys } from "../../db/schema.js";
import { kioskStation } from "../../test/kiosk.js";
import { sessionOf, testServer, type Actor, type TestServer } from "../../test/http.js";
import { answer, answersOf, call, everyoneSends, inAnHour, ITEMS, openSurvey, surveyWorld, type SurveyWorld } from "../../test/survey.js";
import * as evaluationService from "../evaluation/service.js";
import { saveAnswers } from "./answers.js";
import { closeDueSurveys, closeSurvey, openDueSurveys } from "./service.js";

let server: TestServer;
let w: SurveyWorld;

beforeAll(async () => {
  server = await testServer();
  // The writes are checked by the database's clock (§13): the server's starts beside it.
  server.clock.set(new Date());
  w = await surveyWorld(server);
});
afterAll(async () => {
  await server.close();
});

const db = () => server.app.db;
const later = (ms: number) => new Date(server.clock.now().getTime() + ms).toISOString();
const staff = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, who: Actor = w.owner, payload?: object) =>
  call(server, method, url, who.headers, payload);
const create = async (body: object = { title: "Feedback", items: ITEMS }) => {
  const res = await staff("POST", `/app/api/classrooms/${w.classroomId}/surveys`, w.owner, body);
  expect(res.statusCode, res.body).toBe(201);
  return SurveyDetail.parse(res.json());
};
const detailOf = async (id: string, who: Actor = w.owner) => {
  const res = await staff("GET", `/app/api/surveys/${id}`, who);
  expect(res.statusCode, res.body).toBe(200);
  return SurveyDetail.parse(res.json());
};
const refusal = (res: { statusCode: number; json: () => unknown }) => [res.statusCode, (res.json() as { error: string }).error];
const studentRead = async (id: string, who: Actor) => {
  const res = await call(server, "GET", `/app/api/student/surveys/${id}`, who.headers);
  expect(res.statusCode, res.body).toBe(200);
  return StudentSurvey.parse(res.json());
};
const cards = async (who: { headers: Record<string, string> }, classroomId = w.classroomId) => {
  const res = await call(server, "GET", `/app/api/student/classrooms/${classroomId}/surveys`, who.headers);
  expect(res.statusCode, res.body).toBe(200);
  return StudentSurveyCard.array().parse(res.json());
};
const auditOf = (subjectId: string) => db().select().from(auditLog).where(eq(auditLog.subjectId, subjectId));

describe("the staff's life cycle (§7, §9)", () => {
  it("creates a draft, listed for the staff, its comments never shown unless said", async () => {
    const survey = await create();
    expect(survey).toMatchObject({ state: "draft", comments: "never", opensAt: null, closesAt: null, participation: null, items: ITEMS });
    const list = await staff("GET", `/app/api/classrooms/${w.classroomId}/surveys`, w.assistant);
    expect(SurveySummary.array().parse(list.json()).map((s) => s.id)).toContain(survey.id);
    expect((await auditOf(survey.id)).map((a) => a.action)).toEqual(["survey.create"]);
  });

  it("refuses items the domain refuses, at creation and in a patch", async () => {
    const dup = [ITEMS[1], ITEMS[1]];
    expect((await staff("POST", `/app/api/classrooms/${w.classroomId}/surveys`, w.owner, { title: "x", items: dup })).statusCode).toBe(400);
    const survey = await create();
    expect((await staff("PATCH", `/app/api/surveys/${survey.id}`, w.owner, { items: dup })).statusCode).toBe(400);
  });

  it("schedules a draft with an opening ahead and a close after it, and the ticker opens it", async () => {
    const empty = await create({ title: "Nothing", items: [ITEMS[0]], opensAt: later(60_000), closesAt: later(120_000) });
    expect(refusal(await staff("POST", `/app/api/surveys/${empty.id}/schedule`))).toEqual([422, "no_items"]);
    const survey = await create();
    const schedule = () => staff("POST", `/app/api/surveys/${survey.id}/schedule`, w.assistant);
    expect(refusal(await schedule())).toEqual([422, "dates_required"]);
    await staff("PATCH", `/app/api/surveys/${survey.id}`, w.owner, { opensAt: later(-1000), closesAt: later(60_000) });
    expect(refusal(await schedule())).toEqual([422, "opens_past"]);
    await staff("PATCH", `/app/api/surveys/${survey.id}`, w.owner, { opensAt: later(60_000), closesAt: later(30_000) });
    expect(refusal(await schedule())).toEqual([422, "closes_before_opens"]);
    await staff("PATCH", `/app/api/surveys/${survey.id}`, w.owner, { closesAt: later(3_600_000) });
    expect((await schedule()).statusCode).toBe(200);
    expect(refusal(await schedule())).toEqual([409, "wrong_state"]);
    // A scheduled survey changes freely, its dates kept valid.
    expect(refusal(await staff("PATCH", `/app/api/surveys/${survey.id}`, w.owner, { opensAt: later(-1000) }))).toEqual([422, "opens_past"]);
    expect(refusal(await staff("PATCH", `/app/api/surveys/${survey.id}`, w.owner, { items: [ITEMS[0]] }))).toEqual([422, "no_items"]);
    expect((await staff("PATCH", `/app/api/surveys/${survey.id}`, w.owner, { title: "Renamed" })).statusCode).toBe(200);
    // Not yet: the ticker leaves it; at its date, it opens, once.
    expect(await openDueSurveys(db(), server.clock.now())).toBe(0);
    const at = new Date(server.clock.now().getTime() + 61_000);
    expect(await openDueSurveys(db(), at)).toBe(1);
    expect(await openDueSurveys(db(), at)).toBe(0);
    expect(await detailOf(survey.id)).toMatchObject({ state: "open", title: "Renamed", participation: { sent: 0, seats: 3 } });
    const opened = (await auditOf(survey.id)).find((a) => a.action === "survey.open");
    expect(opened).toMatchObject({ actorType: "system", actorUserId: null });
  });

  it("publishes a draft now, its close date ahead and mandatory", async () => {
    const survey = await create();
    const publish = () => staff("POST", `/app/api/surveys/${survey.id}/publish`);
    expect(refusal(await publish())).toEqual([422, "dates_required"]);
    await staff("PATCH", `/app/api/surveys/${survey.id}`, w.owner, { closesAt: later(-1) });
    expect(refusal(await publish())).toEqual([422, "closes_past"]);
    await staff("PATCH", `/app/api/surveys/${survey.id}`, w.owner, { closesAt: inAnHour(server) });
    const res = await publish();
    expect(SurveyDetail.parse(res.json())).toMatchObject({ state: "open", opensAt: server.clock.now().toISOString() });
    expect(refusal(await publish())).toEqual([409, "wrong_state"]);
  });

  it("changes an open survey's close date only, audited; closes it on the owner's word, then freezes it", async () => {
    const id = await openSurvey(server, w);
    expect(refusal(await staff("PATCH", `/app/api/surveys/${id}`, w.owner, { title: "New" }))).toEqual([409, "survey_frozen"]);
    expect(refusal(await staff("PATCH", `/app/api/surveys/${id}`, w.owner, { comments: "all" }))).toEqual([409, "survey_frozen"]);
    expect(refusal(await staff("PATCH", `/app/api/surveys/${id}`, w.owner, { closesAt: later(-1) }))).toEqual([422, "closes_past"]);
    expect(refusal(await staff("PATCH", `/app/api/surveys/${id}`, w.owner, { closesAt: null }))).toEqual([422, "dates_required"]);
    const to = later(7_200_000);
    expect((await staff("PATCH", `/app/api/surveys/${id}`, w.assistant, { closesAt: to })).statusCode).toBe(200);
    const moved = (await auditOf(id)).find((a) => a.action === "survey.close_date");
    expect(moved?.payload).toMatchObject({ to: new Date(to).toISOString() });
    expect(refusal(await staff("POST", `/app/api/surveys/${id}/close`, w.assistant))).toEqual([403, "owner_required"]);
    const closed = SurveyDetail.parse((await staff("POST", `/app/api/surveys/${id}/close`)).json());
    expect(closed).toMatchObject({ state: "closed", closesAt: server.clock.now().toISOString(), participation: { sent: 0, seats: 3 } });
    expect(refusal(await staff("POST", `/app/api/surveys/${id}/close`))).toEqual([409, "wrong_state"]);
    expect(refusal(await staff("PATCH", `/app/api/surveys/${id}`, w.owner, { closesAt: later(60_000) }))).toEqual([409, "survey_frozen"]);
    expect(refusal(await staff("POST", `/app/api/surveys/${id}/publish`))).toEqual([409, "wrong_state"]);
  });

  it("is closed by the ticker at its close date, once, its count kept; its date no longer moves meanwhile", async () => {
    const id = await openSurvey(server, w);
    await everyoneSends(server, id, w.students);
    const atClose = server.clock.now();
    server.clock.set(new Date(atClose.getTime() + 3_600_001));
    expect(refusal(await staff("PATCH", `/app/api/surveys/${id}`, w.owner, { closesAt: later(3_600_000) }))).toEqual([409, "survey_frozen"]);
    server.clock.set(atClose);
    expect((await detailOf(id)).participation).toEqual({ sent: 3, seats: 3 });
    const due = new Date(server.clock.now().getTime() + 3_600_001);
    expect(await closeDueSurveys(db(), due)).toBeGreaterThanOrEqual(1);
    expect(await closeSurvey(db(), id, SYSTEM_ACTOR, due)).toBeNull();
    const closed = await detailOf(id);
    expect(closed).toMatchObject({ state: "closed", participation: { sent: 3, seats: 3 } });
    // The close date it had, not the ticker's pass.
    expect(closed.closesAt).toBe(new Date(server.clock.now().getTime() + 3_600_000).toISOString());
    expect((await auditOf(id)).filter((a) => a.action === "survey.close")).toHaveLength(1);
  });

  it("duplicates a survey as a draft, its items' ids kept, here or into a classroom the caller reaches (§6)", async () => {
    const id = await openSurvey(server, w, { comments: "picked" });
    const here = await staff("POST", `/app/api/surveys/${id}/duplicate`, w.assistant);
    expect(here.statusCode, here.body).toBe(201);
    expect(SurveyDetail.parse(here.json())).toMatchObject({ state: "draft", classroomId: w.classroomId, comments: "picked", items: ITEMS, closesAt: null });
    const sibling = SurveyDetail.parse((await staff("POST", `/app/api/surveys/${id}/duplicate`, w.owner, { classroomId: w.siblingId })).json());
    expect(sibling).toMatchObject({ classroomId: w.siblingId, items: ITEMS });
    expect((await auditOf(sibling.id))[0]).toMatchObject({ action: "survey.duplicate", payload: { from: id, classroomId: w.siblingId } });
    for (const classroomId of [w.foreignId, randomUUID()]) {
      expect(refusal(await staff("POST", `/app/api/surveys/${id}/duplicate`, w.owner, { classroomId }))).toEqual([404, "not_found"]);
    }
  });

  it("is deleted by the course owner in any state, with its rows (§24)", async () => {
    const id = await openSurvey(server, w);
    await everyoneSends(server, id, w.students);
    expect(refusal(await staff("DELETE", `/app/api/surveys/${id}`, w.assistant))).toEqual([403, "owner_required"]);
    expect((await staff("DELETE", `/app/api/surveys/${id}`)).statusCode).toBe(204);
    expect((await staff("GET", `/app/api/surveys/${id}`)).statusCode).toBe(404);
    expect(await db().select().from(surveyAnswers).where(eq(surveyAnswers.surveyId, id))).toEqual([]);
    expect((await auditOf(id)).at(-1)).toMatchObject({ action: "survey.delete", payload: { title: "Mid-term feedback", state: "open" } });
  });

  it("never holds back its classroom's deletion, and goes with it (ADR-141 §1)", async () => {
    const room = await surveyWorld(server);
    const open = await openSurvey(server, room);
    await everyoneSends(server, open, room.students);
    const closed = await openSurvey(server, room);
    await everyoneSends(server, closed, room.students);
    await staff("POST", `/app/api/surveys/${closed}/close`, room.owner);
    const res = await call(server, "DELETE", `/app/api/classrooms/${room.classroomId}`, room.owner.headers);
    expect(res.statusCode, res.body).toBe(204);
    for (const table of [surveyAnswers, surveyResponses, surveyParticipations]) {
      expect(await db().select().from(table).where(sql`${table.surveyId} IN (${open}, ${closed})`)).toEqual([]);
    }
    expect(await db().select().from(surveys).where(eq(surveys.classroomId, room.classroomId))).toEqual([]);
  });
});

describe("who reaches what (invariant 6, §8, §25)", () => {
  it("answers anyone off the course's staff the 404 of a missing survey, and Super Powers reach it", async () => {
    const id = await openSurvey(server, w);
    const missing = randomUUID();
    for (const who of [w.stranger, w.students[0]!, w.outsider]) {
      for (const url of [`/app/api/surveys/${id}`, `/app/api/classrooms/${w.classroomId}/surveys`]) {
        expect(refusal(await staff("GET", url, who)), url).toEqual([404, "not_found"]);
      }
      expect(refusal(await staff("GET", `/app/api/surveys/${missing}`, who))).toEqual([404, "not_found"]);
    }
    const admin = await server.signInWithSuperPowers();
    expect((await detailOf(id, admin)).id).toBe(id);
    expect(refusal(await staff("GET", `/app/api/surveys/${id}`, await server.signIn("admin")))).toEqual([404, "not_found"]);
  });

  it("refuses a token on every route of the module, the staff's and the student's (§25)", async () => {
    const id = await openSurvey(server, w);
    const bearer = async (userId: string) => ({ authorization: `Bearer ${(await createApiToken(db(), userId, { name: "t", expiresInDays: 30, scope: "api" })).token}` });
    const owner = await bearer(w.owner.id);
    const student = await bearer(w.students[0]!.id);
    const routes: [string, string, Record<string, string>, object?][] = [
      ["GET", `/app/api/classrooms/${w.classroomId}/surveys`, owner],
      ["POST", `/app/api/classrooms/${w.classroomId}/surveys`, owner, { title: "x" }],
      ["GET", `/app/api/surveys/${id}`, owner],
      ["PATCH", `/app/api/surveys/${id}`, owner, { closesAt: later(10_000_000) }],
      ["POST", `/app/api/surveys/${id}/schedule`, owner],
      ["POST", `/app/api/surveys/${id}/publish`, owner],
      ["POST", `/app/api/surveys/${id}/close`, owner],
      ["POST", `/app/api/surveys/${id}/duplicate`, owner, {}],
      ["DELETE", `/app/api/surveys/${id}`, owner],
      ["GET", `/app/api/student/classrooms/${w.classroomId}/surveys`, student],
      ["GET", `/app/api/student/surveys/${id}`, student],
      ["PUT", `/app/api/student/surveys/${id}/answers`, student, { answers: answersOf("token") }],
      ["POST", `/app/api/student/surveys/${id}/send`, student, { answers: answersOf("token") }],
    ];
    for (const [method, url, headers, payload] of routes) {
      const res = await call(server, method as "GET", url, headers, payload);
      expect(refusal(res), `${method} ${url}`).toEqual([404, "not_found"]);
    }
    expect((await detailOf(id)).state).toBe("open");
    expect(await db().select().from(surveyAnswers).where(eq(surveyAnswers.surveyId, id))).toEqual([]);
  });

  it("is nobody to a seb or a kiosk session, on every student route (ADR-027, ADR-051)", async () => {
    const id = await openSurvey(server, w);
    const student = w.students[0]!;
    const exam = await evaluationService.createEvaluation(db(), { classroomId: w.classroomId, title: "Exam", mode: "exam", createdBy: w.owner.id });
    const station = await kioskStation(server.app);
    const kiosk = await sessionOf(db(), student.id, { kind: "kiosk", evaluationId: exam.id, deviceId: station.deviceId });
    for (const headers of [
      await sessionOf(db(), student.id, { kind: "seb", evaluationId: exam.id }),
      { ...kiosk, cookie: `${kiosk.cookie}; ${station.cookie}` },
    ]) {
      expect((await call(server, "GET", `/app/api/student/classrooms/${w.classroomId}/surveys`, headers)).statusCode).toBe(401);
      expect((await call(server, "GET", `/app/api/student/surveys/${id}`, headers)).statusCode).toBe(401);
      expect((await call(server, "POST", `/app/api/student/surveys/${id}/send`, headers, { answers: answersOf("x") })).statusCode).toBe(401);
    }
  });

  it("lets a student of the classroom only, and never a draft", async () => {
    const draft = await create();
    const id = await openSurvey(server, w);
    expect(refusal(await call(server, "GET", `/app/api/student/surveys/${draft.id}`, w.students[0]!.headers))).toEqual([404, "not_found"]);
    expect((await cards(w.students[0]!)).map((c) => c.id)).not.toContain(draft.id);
    expect(refusal(await call(server, "GET", `/app/api/student/surveys/${id}`, w.outsider.headers))).toEqual([404, "not_found"]);
    expect(refusal(await answer(server, id, w.outsider, answersOf("o")))).toEqual([404, "not_found"]);
    expect(refusal(await call(server, "GET", `/app/api/student/classrooms/${w.classroomId}/surveys`, w.outsider.headers))).toEqual([404, "not_found"]);
  });

  it("announces a scheduled survey without its items", async () => {
    const survey = await create({ title: "Soon", items: ITEMS, opensAt: later(60_000), closesAt: later(120_000) });
    await staff("POST", `/app/api/surveys/${survey.id}/schedule`);
    const read = await studentRead(survey.id, w.students[0]!);
    expect(read).toMatchObject({ state: "scheduled", items: null, answers: null, canAnswer: false, sent: false });
    expect(refusal(await answer(server, survey.id, w.students[0]!, answersOf("s")))).toEqual([410, "survey_closed"]);
  });

  it("lets a staff member preview in the student view, never answer — an owner on their staff seat, an assistant without one", async () => {
    const id = await openSurvey(server, w);
    for (const who of [w.owner, w.assistant]) {
      expect(await studentRead(id, who)).toMatchObject({ state: "open", items: ITEMS, answers: null, canAnswer: false });
      expect((await cards(who)).find((c) => c.id === id)).toMatchObject({ sent: false });
      expect(refusal(await answer(server, id, who, answersOf("staff")))).toEqual([403, "preview_only"]);
      expect(refusal(await answer(server, id, who, answersOf("staff"), false))).toEqual([403, "preview_only"]);
    }
    expect(await db().select().from(surveyAnswers).where(eq(surveyAnswers.surveyId, id))).toEqual([]);
  });

  it("shows an impersonation session the cards and whether the student sent, never the answers, and takes no write (ADR-034)", async () => {
    const id = await openSurvey(server, w);
    const student = w.students[1]!;
    await answer(server, id, student, answersOf(student.tag));
    const admin = await server.signInWithSuperPowers();
    const as = await sessionOf(db(), student.id, { kind: "impersonation", actorUserId: admin.id });
    expect((await cards({ headers: as })).find((c) => c.id === id)).toMatchObject({ state: "open", sent: true });
    expect(await studentRead(id, { id: student.id, headers: as })).toMatchObject({ sent: true, answers: null, canAnswer: false });
    for (const send of [true, false]) {
      expect(refusal(await answer(server, id, { id: student.id, headers: as }, answersOf("imp"), send))).toEqual([403, "impersonation_read_only"]);
    }
  });
});

describe("a student's answers (§5, §12, §13)", () => {
  it("saves a partial set, read back from any session, then sends it once every required item is answered", async () => {
    const id = await openSurvey(server, w);
    const student = w.students[0]!;
    const partial = { pace: { comment: "only words" }, topics: { options: ["rec"] } };
    const saved = await answer(server, id, student, partial, false);
    expect(StudentSurvey.parse(saved.json())).toMatchObject({ answers: partial, sent: false, canAnswer: true });
    const elsewhere = await server.app.inject({
      method: "GET",
      url: `/app/api/student/surveys/${id}`,
      headers: await sessionOf(db(), student.id, { kind: "portal" }),
    });
    expect(StudentSurvey.parse(elsewhere.json()).answers).toEqual(partial);
    // A comment alone answers nothing (§5): the scale and the text are missing.
    const send = await answer(server, id, student, partial);
    expect(refusal(send)).toEqual([422, "missing_required"]);
    expect(send.json()).toMatchObject({ items: ["pace", "remarks"] });
    const full = { ...partial, pace: { notApplicable: true }, remarks: { text: "fine" } };
    expect(StudentSurvey.parse((await answer(server, id, student, full)).json())).toMatchObject({ sent: true, answers: full });
    // Saved again until the close, it stays sent, and so stays complete.
    expect(StudentSurvey.parse((await answer(server, id, student, { ...full, topics: {} }, false)).json())).toMatchObject({ sent: true });
    expect(refusal(await answer(server, id, student, { pace: { point: 3 } }, false))).toEqual([422, "missing_required"]);
    expect((await cards(student)).find((c) => c.id === id)?.sent).toBe(true);
  });

  it("refuses what the items do not take, naming each problem", async () => {
    const id = await openSurvey(server, w);
    const res = await answer(server, id, w.students[0]!, { pace: { point: 3, notApplicable: true }, ghost: { text: "x" } }, false);
    expect(refusal(res)).toEqual([422, "answers_invalid"]);
    expect(res.json()).toMatchObject({
      problems: [
        { itemId: "pace", code: "point_and_not_applicable" },
        { itemId: "ghost", code: "unknown_item" },
      ],
    });
    expect((await answer(server, id, w.students[0]!, { pace: { point: 9 } }, false)).statusCode).toBe(400);
  });

  it("takes a student enrolled after the opening (§8)", async () => {
    const id = await openSurvey(server, w);
    const late = await server.signIn("student");
    await db().insert(enrollments).values({ id: randomUUID(), classroomId: w.classroomId, nom: "Late", prenom: "Comer", email: `late-${late.id.slice(0, 6)}@heig.test`, userId: late.id, claimedAt: new Date() });
    expect((await answer(server, id, late, answersOf("late"))).statusCode).toBe(200);
  });

  it("refuses a write past the close date by the database's clock, before the ticker, after 3 s of grace (invariant 5)", async () => {
    const id = await openSurvey(server, w);
    const student = w.students[0]!;
    await db().update(surveys).set({ closesAt: sql`now() - interval '1 second'` }).where(eq(surveys.id, id));
    expect((await answer(server, id, student, answersOf(student.tag), false)).statusCode).toBe(200);
    await db().update(surveys).set({ closesAt: sql`now() - interval '4 seconds'` }).where(eq(surveys.id, id));
    expect(refusal(await answer(server, id, student, answersOf(student.tag)))).toEqual([410, "survey_closed"]);
    expect((await detailOf(id)).state).toBe("open");
    await closeSurvey(db(), id, SYSTEM_ACTOR, server.clock.now());
    expect(refusal(await answer(server, id, student, answersOf(student.tag)))).toEqual([410, "survey_closed"]);
  });

  it("leaves no answer row once a write and the close race, whichever wins the lock (§13)", async () => {
    for (const writeFirst of [true, false]) {
      const id = await openSurvey(server, w);
      const student = w.students[2]!;
      const write = () => saveAnswers(db(), { surveyId: id, enrollmentId: student.enrollmentId, userId: student.id, answers: answersOf(student.tag), send: true });
      const close = () => closeSurvey(db(), id, SYSTEM_ACTOR, server.clock.now());
      const [first, second] = writeFirst ? [write(), close()] : [close(), write()];
      const outcomes = await Promise.allSettled([first, second]);
      expect(await db().select().from(surveyAnswers).where(eq(surveyAnswers.surveyId, id))).toEqual([]);
      const responses = await db().select().from(surveyResponses).where(eq(surveyResponses.surveyId, id));
      const written = outcomes[writeFirst ? 0 : 1]!;
      // Either the write landed before the close, and was detached, or it met the closed survey.
      if (written.status === "fulfilled") expect(responses).toHaveLength(1);
      else expect([responses.length, (written.reason as { code: string }).code]).toEqual([0, "survey_closed"]);
    }
  });

  it("writes no audit entry for a student's save or send (§15)", async () => {
    const id = await openSurvey(server, w);
    const [last] = await db().select({ id: auditLog.id }).from(auditLog).orderBy(desc(auditLog.id)).limit(1);
    await answer(server, id, w.students[0]!, answersOf("a"), false);
    await everyoneSends(server, id, w.students);
    expect(await db().select().from(auditLog).where(gt(auditLog.id, last!.id))).toEqual([]);
    expect((await auditOf(id)).map((a) => a.action)).toEqual(["survey.create", "survey.open"]);
  });
});

describe("a roster line that leaves its claimant (§12)", () => {
  /** A fresh classroom, an open survey its first student has sent. */
  async function sent() {
    const room = await surveyWorld(server);
    const id = await openSurvey(server, room);
    const [student] = room.students;
    expect((await answer(server, id, student!, answersOf(student!.tag))).statusCode).toBe(200);
    return { room, id, student: student! };
  }
  const rowsOf = (id: string) => db().select().from(surveyAnswers).where(eq(surveyAnswers.surveyId, id));

  it("shows a line unclaimed, then claimed by another account, an empty survey", async () => {
    const { room, id, student } = await sent();
    const res = await call(server, "POST", `/app/api/classrooms/${room.classroomId}/roster/${student.enrollmentId}/unclaim`, room.owner.headers);
    expect(res.statusCode, res.body).toBe(200);
    expect(await rowsOf(id)).toEqual([]);
    const other = await server.signIn("student");
    await db().update(enrollments).set({ userId: other.id, claimedAt: new Date() }).where(eq(enrollments.id, student.enrollmentId));
    expect(await studentRead(id, other)).toMatchObject({ answers: null, sent: false, canAnswer: true });
    expect((await cards(other, room.classroomId)).find((c) => c.id === id)?.sent).toBe(false);
  });

  it("gives a line re-addressed by a teacher to an address they control nothing", async () => {
    const { room, id, student } = await sent();
    const controlled = `alias-${randomUUID().slice(0, 6)}@heig.test`;
    const res = await call(server, "PATCH", `/app/api/classrooms/${room.classroomId}/roster/${student.enrollmentId}`, room.owner.headers, { email: controlled });
    expect(res.statusCode, res.body).toBe(200);
    expect(await rowsOf(id)).toEqual([]);
    // The address's holder claims the line on their own request (`claimEnrollments`, at their login).
    const alias = await server.signIn("student", controlled);
    await db().update(enrollments).set({ userId: alias.id, claimedAt: new Date() }).where(eq(enrollments.id, student.enrollmentId));
    expect(await studentRead(id, alias)).toMatchObject({ answers: null, sent: false });
  });

  it("takes its rows away when a teacher turns the line into their staff seat", async () => {
    const { room, id, student } = await sent();
    const teacher = await server.signIn("teacher", student.names[2]);
    await server.app.db.execute(sql`INSERT INTO course_staff (course_id, user_id, role) VALUES (${room.courseId}, ${teacher.id}, 'assistant')`);
    const res = await call(server, "POST", `/app/api/classrooms/${room.classroomId}/self-enroll?convert=1`, teacher.headers);
    expect(res.statusCode, res.body).toBe(201);
    expect(await rowsOf(id)).toEqual([]);
  });

  it("does not detach a row whose line is no longer its account's student seat, however it changed", async () => {
    const { room, id, student } = await sent();
    const [second] = room.students.slice(1);
    await answer(server, id, second!, answersOf(second!.tag));
    await db().update(enrollments).set({ staff: true }).where(eq(enrollments.id, student.enrollmentId));
    expect((await detailOf(id, room.owner)).participation).toEqual({ sent: 1, seats: 2 });
    await closeSurvey(db(), id, SYSTEM_ACTOR, server.clock.now());
    expect(await db().select().from(surveyResponses).where(eq(surveyResponses.surveyId, id))).toHaveLength(1);
    expect(await db().select().from(surveyParticipations).where(eq(surveyParticipations.surveyId, id))).toEqual([
      { surveyId: id, enrollmentId: second!.enrollmentId, userId: second!.id },
    ]);
    expect(await rowsOf(id)).toEqual([]);
  });
});
