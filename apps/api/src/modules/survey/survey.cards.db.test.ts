/**
 * A survey among the student's Activities (ADR-153 §1, §7, §8): the
 * `survey` member of `StudentActivityCard` on the home and the classroom
 * page — a scheduled survey in Upcoming without its items, an open one in
 * Open now saying whether the caller saved or sent, a closed one in Past
 * saying whether they sent —, never a draft, never another classroom's;
 * where the caller's answers stand and never what they are, to an
 * impersonation whether the student sent only, to a preview nothing (null);
 * and only to the sessions the survey module's
 * student reads admit, while surveys are on.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StudentClassroomPage, StudentHome, type StudentActivityCard } from "@quiz/contracts";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import type { SessionAuth } from "../../auth/sessionAuth.js";
import { createApiToken } from "../../auth/tokens.js";
import { enrollments } from "../../db/schema.js";
import { kioskStation } from "../../test/kiosk.js";
import { sessionOf, testServer, type TestServer } from "../../test/http.js";
import { SYSTEM_ACTOR } from "../../audit.js";
import { answer, answersOf, call, closedSurvey, inAnHour, ITEMS, openSurvey, surveyWorld, type SurveyWorld } from "../../test/survey.js";
import * as evaluationService from "../evaluation/service.js";
import { confinedSession } from "../guards.js";
import { createSurvey, publishSurvey } from "./service.js";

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

type Group = "open" | "upcoming" | "past";
type SurveyCard = Extract<StudentActivityCard, { kind: "survey" }>;

/** The survey cards of the caller's home, by group. */
async function homeCards(headers: Record<string, string>, on: TestServer = server): Promise<Record<Group, SurveyCard[]>> {
  const res = await call(on, "GET", "/app/api/student/home", headers);
  expect(res.statusCode, res.body).toBe(200);
  const home = StudentHome.parse(res.json());
  const surveys = (cards: StudentActivityCard[]) => cards.filter((c): c is SurveyCard => c.kind === "survey");
  return { open: surveys(home.open), upcoming: surveys(home.upcoming), past: surveys(home.past) };
}

/** The survey cards of the classroom page, every group. */
async function pageCards(headers: Record<string, string>, classroomId = w.classroomId): Promise<SurveyCard[]> {
  const res = await call(server, "GET", `/app/api/student/classrooms/${classroomId}`, headers);
  expect(res.statusCode, res.body).toBe(200);
  const { activities } = StudentClassroomPage.parse(res.json());
  return [...activities.open, ...activities.upcoming, ...activities.past].filter((c): c is SurveyCard => c.kind === "survey");
}

const later = (ms: number) => new Date(server.clock.now().getTime() + ms).toISOString();

/** A scheduled survey of the classroom: its id. */
async function scheduledSurvey(title: string): Promise<string> {
  const created = await call(server, "POST", `/app/api/classrooms/${w.classroomId}/surveys`, w.owner.headers, {
    title,
    items: ITEMS,
    opensAt: later(86_400_000),
    closesAt: later(2 * 86_400_000),
  });
  expect(created.statusCode, created.body).toBe(201);
  const id = (created.json() as { id: string }).id;
  expect((await call(server, "POST", `/app/api/surveys/${id}/schedule`, w.owner.headers)).statusCode).toBe(200);
  return id;
}

describe("a survey's card on the student's Activities (ADR-153 §1, §7)", () => {
  it("puts each state in its group: scheduled coming up, open now, closed in the past; never a draft", async () => {
    const draft = await call(server, "POST", `/app/api/classrooms/${w.classroomId}/surveys`, w.owner.headers, { title: "Draft", items: ITEMS });
    const draftId = (draft.json() as { id: string }).id;
    const soon = await scheduledSurvey("Soon");
    const open = await openSurvey(server, w, { title: "Now" });
    const closed = await closedSurvey(server, w, { title: "Done" });
    const student = w.students[0]!;

    const home = await homeCards(student.headers);
    expect(home.upcoming.map((c) => c.id)).toContain(soon);
    expect(home.open.map((c) => c.id)).toContain(open);
    expect(home.past.map((c) => c.id)).toContain(closed);
    for (const group of Object.values(home)) expect(group.map((c) => c.id)).not.toContain(draftId);
    expect(home.upcoming.find((c) => c.id === soon)).toMatchObject({
      kind: "survey",
      state: "scheduled",
      classroomId: w.classroomId,
      classroomName: "A",
      courseCode: "PRG",
      sent: false,
      started: false,
    });
    // A scheduled survey is announced, never its items.
    for (const prompt of ["The pace", "What to revisit", "Anything else?"]) expect(JSON.stringify(home)).not.toContain(prompt);
    expect(home.past.find((c) => c.id === closed)).toMatchObject({ state: "closed", sent: true, started: false });
    // The classroom page carries the same cards.
    expect((await pageCards(student.headers)).map((c) => c.id)).toEqual(expect.arrayContaining([soon, open, closed]));
    expect((await pageCards(student.headers)).map((c) => c.id)).not.toContain(draftId);
  });

  it("says whether the caller saved or sent, never what", async () => {
    const id = await openSurvey(server, w, { title: "Standing" });
    const [saver, sender, idle] = w.students as [typeof w.students[0], typeof w.students[0], typeof w.students[0]];
    expect((await answer(server, id, saver!, answersOf(saver!.tag), false)).statusCode).toBe(200);
    expect((await answer(server, id, sender!, answersOf(sender!.tag))).statusCode).toBe(200);
    const of = async (who: typeof saver) => (await homeCards(who!.headers)).open.find((c) => c.id === id);
    expect(await of(saver)).toMatchObject({ started: true, sent: false });
    expect(await of(sender)).toMatchObject({ started: false, sent: true });
    expect(await of(idle)).toMatchObject({ started: false, sent: false });
    expect(JSON.stringify(await homeCards(saver!.headers))).not.toContain(saver!.tag);
  });

  it("shows a staff seat in the student view the card, not told where answers stand (null, §8)", async () => {
    const id = await openSurvey(server, w, { title: "Previewed" });
    expect((await pageCards(w.owner.headers)).find((c) => c.id === id)).toMatchObject({ sent: null, started: null });
  });

  it("shows an impersonation session the impersonated student's card and whether they sent, never whether they saved (§8)", async () => {
    const id = await openSurvey(server, w, { title: "Impersonated" });
    const closed = await closedSurvey(server, w, { title: "Impersonated, closed" });
    const [student, saver] = [w.students[1]!, w.students[2]!];
    expect((await answer(server, id, student, answersOf(student.tag))).statusCode).toBe(200);
    expect((await answer(server, id, saver, answersOf(saver.tag), false)).statusCode).toBe(200);
    const admin = await server.signInWithSuperPowers();
    for (const [who, sent] of [[student, true], [saver, false]] as const) {
      const as = await sessionOf(server.app.db, who.id, { kind: "impersonation", actorUserId: admin.id });
      const home = await homeCards(as);
      expect(home.open.find((c) => c.id === id)).toMatchObject({ sent, started: null });
      expect(home.past.find((c) => c.id === closed)).toMatchObject({ sent: true, started: null });
      expect((await pageCards(as)).find((c) => c.id === id)).toMatchObject({ sent, started: null });
      expect(JSON.stringify(home)).not.toContain(who.tag);
    }
  });

  it("gives a student of another classroom none of this classroom's, and its page is the 404 of a missing classroom", async () => {
    const id = await openSurvey(server, w, { title: "Not theirs" });
    const home = await homeCards(w.outsider.headers);
    expect([...home.open, ...home.upcoming, ...home.past].map((c) => c.id)).not.toContain(id);
    expect((await call(server, "GET", `/app/api/student/classrooms/${w.classroomId}`, w.outsider.headers)).statusCode).toBe(404);
  });

  it("gives a seb or a kiosk session no survey card, as the survey routes serve it nothing (§8)", async () => {
    const id = await openSurvey(server, w, { title: "Not in an exam" });
    const student = w.students[0]!;
    const exam = await evaluationService.createEvaluation(server.app.db, {
      classroomId: w.classroomId,
      title: "Exam",
      mode: "exam",
      createdBy: w.owner.id,
    });
    const station = await kioskStation(server.app);
    const kiosk = await sessionOf(server.app.db, student.id, { kind: "kiosk", evaluationId: exam.id, deviceId: station.deviceId });
    const statuses: number[] = [];
    for (const headers of [
      await sessionOf(server.app.db, student.id, { kind: "seb", evaluationId: exam.id }),
      { ...kiosk, cookie: `${kiosk.cookie}; ${station.cookie}` },
    ]) {
      const res = await call(server, "GET", "/app/api/student/home", headers);
      statuses.push(res.statusCode);
      expect(res.body).not.toContain(id);
    }
    // The home refuses both outright today (`requireSession`); should it ever
    // serve one, the cards' gate still refuses it, fail closed (`confinedSession`).
    expect(statuses).toEqual([401, 401]);
    for (const kind of ["seb", "kiosk", "a kind added later"]) expect(confinedSession({ kind: kind as SessionAuth["kind"], actorUserId: null })).toBe(true);
    expect(confinedSession({ kind: "portal", actorUserId: null })).toBe(false);
    expect(confinedSession({ kind: "impersonation" as SessionAuth["kind"], actorUserId: w.owner.id })).toBe(false);
  });

  it("gives a personal token no survey card, as no survey route serves one (§8)", async () => {
    const id = await openSurvey(server, w, { title: "Not to a token" });
    const student = w.students[0]!;
    const { token } = await createApiToken(server.app.db, student.id, { name: "MCP", expiresInDays: 7, scope: "api" }, server.clock.now());
    const res = await call(server, "GET", "/app/api/student/home", { authorization: `Bearer ${token}` });
    expect(res.statusCode, res.body).toBe(200);
    const home = StudentHome.parse(res.json());
    expect([...home.open, ...home.upcoming, ...home.past].filter((c) => c.kind === "survey")).toEqual([]);
    expect(res.body).not.toContain(id);
  });
});

describe("a survey's card as the student's line changes hands (§8, §13)", () => {
  /** A sent survey of a fresh classroom: its world, its id and its sender. */
  async function sent(closeIt = false) {
    const room = await surveyWorld(server, 2);
    const id = await openSurvey(server, room);
    const [student] = room.students;
    expect((await answer(server, id, student!, answersOf(student!.tag))).statusCode).toBe(200);
    if (closeIt) expect((await call(server, "POST", `/app/api/surveys/${id}/close`, room.owner.headers)).statusCode).toBe(200);
    return { room, id, student: student! };
  }
  const allCards = async (headers: Record<string, string>) => {
    const home = await homeCards(headers);
    return [...home.open, ...home.upcoming, ...home.past];
  };

  it("leaves an unclaimed line's former holder without the card, and its new holder reading not sent", async () => {
    const { room, id, student } = await sent();
    const res = await call(server, "POST", `/app/api/classrooms/${room.classroomId}/roster/${student.enrollmentId}/unclaim`, room.owner.headers);
    expect(res.statusCode, res.body).toBe(200);
    expect((await allCards(student.headers)).map((c) => c.id)).not.toContain(id);
    const other = await server.signIn("student");
    await server.app.db.update(enrollments).set({ userId: other.id, claimedAt: new Date() }).where(eq(enrollments.id, student.enrollmentId));
    expect((await allCards(other.headers)).find((c) => c.id === id)).toMatchObject({ sent: false, started: false });
  });

  it("gives a student whose line was removed no card of the classroom", async () => {
    const { room, id, student } = await sent();
    const res = await call(server, "DELETE", `/app/api/classrooms/${room.classroomId}/roster/${student.enrollmentId}`, room.owner.headers);
    expect(res.statusCode, res.body).toBeLessThan(300);
    expect((await allCards(student.headers)).map((c) => c.id)).not.toContain(id);
  });

  it("shows a line re-addressed after the close to its new holder as not sent", async () => {
    const { room, id, student } = await sent(true);
    expect((await allCards(student.headers)).find((c) => c.id === id)).toMatchObject({ state: "closed", sent: true });
    const controlled = `alias-${randomUUID().slice(0, 6)}@heig.test`;
    const res = await call(server, "PATCH", `/app/api/classrooms/${room.classroomId}/roster/${student.enrollmentId}`, room.owner.headers, { email: controlled });
    expect(res.statusCode, res.body).toBe(200);
    const alias = await server.signIn("student", controlled);
    await server.app.db.update(enrollments).set({ userId: alias.id, claimedAt: new Date() }).where(eq(enrollments.id, student.enrollmentId));
    expect((await allCards(alias.headers)).find((c) => c.id === id)).toMatchObject({ state: "closed", sent: false, started: false });
  });
});

describe("the SURVEYS flag", () => {
  it("off, no survey card reaches a student, even one left from while it was on", async () => {
    const off = await testServer({ SURVEYS: "0" });
    try {
      off.clock.set(new Date());
      const room = await surveyWorld(off);
      // Created through the services: the module's routes do not exist while off.
      const now = off.clock.now();
      const survey = await createSurvey(off.app.db, {
        classroomId: room.classroomId,
        body: { title: "Left over", items: ITEMS, closesAt: inAnHour(off) },
        createdBy: room.owner.id,
        actor: SYSTEM_ACTOR,
        now,
      });
      await publishSurvey(off.app.db, survey.id, SYSTEM_ACTOR, now);
      const home = await homeCards(room.students[0]!.headers, off);
      expect([...home.open, ...home.upcoming, ...home.past]).toEqual([]);
      const page = await call(off, "GET", `/app/api/student/classrooms/${room.classroomId}`, room.students[0]!.headers);
      expect(page.body).not.toContain(survey.id);
    } finally {
      await off.close();
    }
  });
});
