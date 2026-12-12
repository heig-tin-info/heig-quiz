/**
 * A survey among the student's Activities (ADR-153 §1, §7, §8): the
 * `survey` member of `StudentActivityCard` on the home and the classroom
 * page — a scheduled survey in Upcoming without its items, an open one in
 * Open now saying whether the caller saved or sent, a closed one in Past
 * saying whether they sent —, never a draft, never another classroom's;
 * where the caller's answers stand and never what they are; and only to the
 * sessions the survey module's student reads admit, while surveys are on.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StudentClassroomPage, StudentHome, type StudentActivityCard } from "@quiz/contracts";

import { kioskStation } from "../../test/kiosk.js";
import { sessionOf, testServer, type TestServer } from "../../test/http.js";
import { SYSTEM_ACTOR } from "../../audit.js";
import { answer, answersOf, call, closedSurvey, inAnHour, ITEMS, openSurvey, surveyWorld, type SurveyWorld } from "../../test/survey.js";
import * as evaluationService from "../evaluation/service.js";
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

  it("shows a staff seat in the student view the card, saying nothing of answers", async () => {
    const id = await openSurvey(server, w, { title: "Previewed" });
    expect((await pageCards(w.owner.headers)).find((c) => c.id === id)).toMatchObject({ sent: false, started: false });
  });

  it("shows an impersonation session the impersonated student's card and where they stand", async () => {
    const id = await openSurvey(server, w, { title: "Impersonated" });
    const student = w.students[1]!;
    expect((await answer(server, id, student, answersOf(student.tag))).statusCode).toBe(200);
    const admin = await server.signInWithSuperPowers();
    const as = await sessionOf(server.app.db, student.id, { kind: "impersonation", actorUserId: admin.id });
    expect((await homeCards(as)).open.find((c) => c.id === id)).toMatchObject({ sent: true });
    expect((await pageCards(as)).find((c) => c.id === id)).toMatchObject({ sent: true });
    expect(JSON.stringify(await homeCards(as))).not.toContain(student.tag);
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
    for (const headers of [
      await sessionOf(server.app.db, student.id, { kind: "seb", evaluationId: exam.id }),
      { ...kiosk, cookie: `${kiosk.cookie}; ${station.cookie}` },
    ]) {
      const res = await call(server, "GET", "/app/api/student/home", headers);
      // A confined session reads its home (its exam); no survey is on it.
      if (res.statusCode === 200) {
        const home = StudentHome.parse(res.json());
        expect([...home.open, ...home.upcoming, ...home.past].filter((c) => c.kind === "survey")).toEqual([]);
      }
      expect(res.body).not.toContain(id);
    }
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
