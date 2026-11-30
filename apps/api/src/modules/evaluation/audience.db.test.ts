/**
 * The partial audience of an exam and its make-up (ADR-152), over the real
 * application and the real migrations.
 *
 * The world: one classroom, three claimed students (s0, s1, s2), a roster
 * line nobody claimed yet ("late"), a teacher's staff seat; the source exam
 * TE1, released, which s0 handed in, s1 is excused from (a staff mark) and
 * s2 is marked absent on. The make-up TE1-2 is organised for s1 and "late".
 *
 * What it pins:
 * - the dialog's candidates and their states (§3);
 * - the make-up: a same-classroom duplicate, its column settings carried,
 *   linked to its source, the source's warning of an open make-up (§4);
 * - THE seat predicate: a student outside the audience gets the 404 of a
 *   missing evaluation and finds the make-up in no student response (its
 *   id and title searched for, as for invariant 4), for the student, an
 *   impersonation of them, on every student page; a staff seat is in; an
 *   unclaimed line reaches it once claimed; the lobby ring and the
 *   Activities count the audience; the listing hints never reach the
 *   classroom topic;
 * - the edit rule by state (§6), and the exam-only rule (§1);
 * - the gradebook (§5): "not concerned" cells, out of every mean, empty in
 *   the CSV, a mark refused with the 404 of a staff seat's line, the derived
 *   a1.0 inside the audience only, the column never listed to an outsider;
 * - the copies: a duplicate keeps it in its classroom and drops it
 *   elsewhere, a template never carries it.
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  ActivityStats,
  Evaluation,
  EvaluationDetail,
  EvaluationSummary,
  GradebookStaff,
  GradebookStudent,
  MakeupCandidates,
} from "@quiz/contracts";
import { classMean } from "@quiz/domain";
import { registerForTests } from "@quiz/registry/server";

import type { Db } from "../../db/client.js";
import { subscribe, type BusMessage } from "../../events.js";
import { auditLog, classrooms, enrollments, evaluationAudience, evaluationItems, evaluations, gradebookColumns } from "../../db/schema.js";
import { fakeShort } from "../../test/fakeType.js";
import { sessionOf, testServer, type TestServer } from "../../test/http.js";
import { reload, seedLive, type Seeded } from "../../test/live.js";
import * as grading from "../grading/service.js";
import { findPastSeries } from "../privacy/documents.js";
import * as live from "../live/service.js";
import * as results from "../results/service.js";
import { applyState, joinedItems } from "./service.js";
import * as service from "./service.js";

type Headers = Record<string, string>;
type Signed = { id: string; headers: Headers };

const TITLE = "TE1-2 rattrapage 9c41";

let server: TestServer;
let restore: () => void;
let teacher: Signed;
let seated: Signed;
let s: Signed[];
let seed: Seeded;
/** Each student's roster line by index, and the unclaimed line. */
let lines: string[] = [];
let lateLine: string;
let seatedLine: string;
let te1: string;
let makeupId: string;

const db = (): Db => server.app.db;
const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, headers: Headers, payload?: object) =>
  server.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
const ok = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, headers: Headers, payload?: object) => {
  const res = await call(method, url, headers, payload);
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
  return res;
};
const detailOf = async (id: string) => EvaluationDetail.parse((await ok("GET", `/app/api/evaluations/${id}`, teacher.headers)).json());
const gradebookUrl = () => `/app/api/classrooms/${seed.classroomId}/gradebook`;
const markUrl = (activityId: string, line: string) => `${gradebookUrl()}/columns/evaluation/${activityId}/marks/${line}`;

/** An exam of the classroom on the seeded question, its item worth 10 points. */
async function makeExam(title: string, audience?: string[]): Promise<string> {
  const created = await service.createEvaluation(db(), { classroomId: seed.classroomId, title, mode: "exam", audience, createdBy: teacher.id });
  await service.addItems(db(), created, seed.questionIds, () => 10, { attemptCount: 0 });
  return created.id;
}

/** Each taker hands in, the teacher closes, grades and (when asked) releases. */
async function play(id: string, takers: { who: Signed; points: number }[], release: boolean) {
  const now = server.clock.now();
  let evaluation = await reload(db(), id);
  if (evaluation.state !== "running") evaluation = await applyState(db(), evaluation, "running", now);
  const done: { attemptId: string; points: number }[] = [];
  for (const { who, points } of takers) {
    const participant = (await live.participantOf(db(), evaluation, who.id))!;
    const created = await live.ensureAttempt(db(), evaluation, participant, now);
    const attempt = await live.beginAttempt(db(), evaluation, created, participant, now);
    await live.submitAttempt(db(), evaluation, attempt, now);
    done.push({ attemptId: attempt.id, points });
  }
  evaluation = await live.closeEvaluation(db(), evaluation, now, "teacher");
  const [item] = await joinedItems(db(), id);
  for (const { attemptId, points } of done) {
    await grading.writeGrading(db(), { attemptId, itemId: item!.item.id, answerId: null, points, maxPoints: 10, source: "manual", state: "validated", details: { manual: true }, now });
  }
  if (release) await results.releaseResults(db(), await reload(db(), id), now);
  server.clock.advance(60_000);
}

/** Every student response a reader gets: the home, the classroom page, its Grades tab, the Grades page. */
async function studentBodies(headers: Headers): Promise<string[]> {
  const urls = [
    "/app/api/student/home",
    `/app/api/student/classrooms/${seed.classroomId}`,
    `/app/api/student/classrooms/${seed.classroomId}/gradebook`,
    "/app/api/student/results",
    "/app/api/student/classrooms",
  ];
  return Promise.all(urls.map(async (url) => (await ok("GET", url, headers)).body));
}

beforeAll(async () => {
  restore = registerForTests(fakeShort);
  server = await testServer();
  server.clock.set("2026-11-30T09:00:00.000Z");
  teacher = await server.signIn("teacher");
  seated = await server.signIn("teacher");
  s = await Promise.all([0, 1, 2].map(() => server.signIn("student")));
  seed = await seedLive(db(), { teacherId: teacher.id, studentIds: s.map((x) => x.id), questions: 1 });
  lateLine = randomUUID();
  seatedLine = randomUUID();
  await db().insert(enrollments).values([
    { id: seatedLine, classroomId: seed.classroomId, nom: "Seated", prenom: "Teacher", email: "seated@heig.test", userId: seated.id, claimedAt: new Date(), staff: true },
    { id: lateLine, classroomId: seed.classroomId, nom: "Zlate", prenom: "Unclaimed", email: "late@heig.test" },
  ]);
  const rows = await db().select().from(enrollments).where(eq(enrollments.classroomId, seed.classroomId));
  // `seedLive` names the students Nom0..Nom2, in the order of `s`.
  lines = rows.filter((e) => e.userId !== null && !e.staff).sort((a, b) => a.nom.localeCompare(b.nom)).map((e) => e.id);

  // TE1: s0 hands in 6/10; s1 is excused, s2 marked absent. Released.
  te1 = seed.evaluationId;
  await db().update(evaluations).set({ title: "TE1" }).where(eq(evaluations.id, te1));
  const [item] = await joinedItems(db(), te1);
  await db().update(evaluationItems).set({ points: 10 }).where(eq(evaluationItems.id, item!.item.id));
  await play(te1, [{ who: s[0]!, points: 6 }], true);
  await ok("PUT", markUrl(te1, lines[1]!), teacher.headers, { kind: "excused" });
  await ok("PUT", markUrl(te1, lines[2]!), teacher.headers, { kind: "absent" });
  // Its column weighs 40 %: the make-up must carry it.
  await ok("PATCH", `${gradebookUrl()}/columns/evaluation/${te1}`, teacher.headers, { weight: 40 });
});

afterAll(async () => {
  await server.close();
  restore();
});

describe("the make-up dialog's candidates (ADR-152 §3)", () => {
  it("lists who did not hand the exam in, and the excused, each with its source state", async () => {
    const res = await ok("GET", `/app/api/evaluations/${te1}/makeup/candidates`, teacher.headers);
    const { candidates } = MakeupCandidates.parse(res.json());
    expect(candidates.map((c) => [c.enrollmentId, c.state, c.claimed])).toEqual([
      [lines[1], "excused", true],
      [lines[2], "absent", true],
      [lateLine, "not_taken", false],
    ]);
    // Whoever handed it in is no candidate, nor the staff seat.
    expect(res.body).not.toContain(lines[0]);
    expect(res.body).not.toContain(seatedLine);
  });

  it("is an exam's alone", async () => {
    const exercise = await service.createEvaluation(db(), { classroomId: seed.classroomId, title: "X", mode: "exercise", createdBy: teacher.id });
    const res = await call("GET", `/app/api/evaluations/${exercise.id}/makeup/candidates`, teacher.headers);
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("audience_exam_only");
    const made = await call("POST", `/app/api/evaluations/${exercise.id}/makeup`, teacher.headers, { title: "X-2", audience: [lines[1]] });
    expect(made.statusCode).toBe(422);
  });
});

describe("organising a make-up (ADR-152 §2, §4)", () => {
  it("refuses a line that is not a student line of the classroom", async () => {
    for (const bad of [seatedLine, randomUUID()]) {
      const res = await call("POST", `/app/api/evaluations/${te1}/makeup`, teacher.headers, { title: TITLE, audience: [lines[1], bad] });
      expect(res.statusCode, res.body).toBe(422);
      expect(res.json().error).toBe("audience_unknown");
    }
  });

  it("duplicates the exam in its classroom, sat by the lines named, linked to its source, its column carried", async () => {
    const res = await ok("POST", `/app/api/evaluations/${te1}/makeup`, teacher.headers, { title: TITLE, audience: [lines[1], lateLine, lines[1]] });
    expect(res.statusCode).toBe(201);
    const made = Evaluation.parse(res.json());
    makeupId = made.id;
    expect(made).toMatchObject({ classroomId: seed.classroomId, mode: "exam", state: "draft", partialAudience: true, makeupOf: te1 });
    const detail = await detailOf(makeupId);
    expect(detail.audience).toEqual([lines[1], lateLine].sort());
    expect(detail.items).toHaveLength(1);
    const [column] = await db().select().from(gradebookColumns).where(eq(gradebookColumns.evaluationId, makeupId));
    expect(column?.weight).toBe(40);
    // Nothing written back to the source: its marks and its audience stand.
    const source = await detailOf(te1);
    expect(source.audience).toBeNull();
    expect(source.evaluation.partialAudience).toBe(false);
    const audit = await db().select().from(auditLog).where(eq(auditLog.subjectId, makeupId));
    expect(audit.map((a) => a.action)).toContain("evaluation.makeup");
    expect(audit.find((a) => a.action === "evaluation.audience")?.payload).toEqual({ before: null, after: [lines[1], lateLine].sort() });
  });

  it("tells the source of an open make-up that shares its questions, until the make-up is over", async () => {
    expect((await detailOf(te1)).openMakeups).toEqual([{ id: makeupId, title: TITLE, state: "draft" }]);
    const list = (await ok("GET", `/app/api/classrooms/${seed.classroomId}/evaluations`, teacher.headers)).json() as unknown[];
    const summaries = list.map((row) => EvaluationSummary.parse(row));
    expect(summaries.find((row) => row.id === makeupId)?.audienceCount).toBe(2);
    expect(summaries.find((row) => row.id === te1)?.audienceCount).toBeNull();
  });
});

describe("the seat predicate (invariant 6, ADR-152)", () => {
  it("admits the audience and the staff seats, nobody else", async () => {
    await ok("POST", `/app/api/evaluations/${makeupId}/state`, teacher.headers, { to: "lobby" });
    const row = await reload(db(), makeupId);
    expect(await live.participantOf(db(), row, s[1]!.id)).not.toBeNull();
    expect(await live.participantOf(db(), row, seated.id)).not.toBeNull();
    expect(await live.participantOf(db(), row, s[0]!.id)).toBeNull();
    expect(await live.participantOf(db(), row, s[2]!.id)).toBeNull();
    // The lobby ring expects the audience's claimed and unclaimed lines, never the class.
    expect(await live.enrolledCount(db(), row)).toBe(2);
    const inside = await call("POST", `/app/api/evaluations/${makeupId}/attempt`, s[1]!.headers);
    expect(inside.statusCode, inside.body).toBeLessThan(300);
    for (const outsider of [s[0]!, s[2]!]) {
      const res = await call("POST", `/app/api/evaluations/${makeupId}/attempt`, outsider.headers);
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain(TITLE);
    }
  });

  it("finds the make-up in no response a student outside the audience reads, nor their impersonation", async () => {
    const admin = await server.signIn("admin");
    const impersonation = await sessionOf(db(), s[0]!.id, { kind: "impersonation", actorUserId: admin.id });
    for (const headers of [s[0]!.headers, impersonation, s[2]!.headers]) {
      for (const body of await studentBodies(headers)) {
        expect(body).not.toContain(makeupId);
        expect(body).not.toContain(TITLE);
      }
    }
    // The audience does see it.
    expect((await studentBodies(s[1]!.headers)).join("\n")).toContain(makeupId);
  });

  it("lets an unclaimed line in once it is claimed", async () => {
    const late = await server.signIn("student", "late@heig.test");
    expect(await live.participantOf(db(), await reload(db(), makeupId), late.id)).toBeNull();
    // The claim at sign-in, as `claimEnrollments` writes it.
    await db().update(enrollments).set({ userId: late.id, claimedAt: new Date() }).where(eq(enrollments.id, lateLine));
    expect(await live.participantOf(db(), await reload(db(), makeupId), late.id)).not.toBeNull();
    expect((await studentBodies(late.headers)).join("\n")).toContain(makeupId);
  });

  it("hints its listing to the course's staff and its audience, never to the classroom", async () => {
    const heard: BusMessage[] = [];
    const stop = subscribe((message) => heard.push(message));
    try {
      await ok("PATCH", `/app/api/evaluations/${makeupId}`, teacher.headers, { title: TITLE });
      await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      stop();
    }
    const topics = heard.flatMap((m) => ("topics" in m ? m.topics : []));
    expect(topics).not.toContain(`classroom:${seed.classroomId}`);
    expect(topics).toContain(`course:${seed.courseId}`);
    expect(topics).toContain(`user:${s[1]!.id}`);
    expect(topics).not.toContain(`user:${s[0]!.id}`);
  });
});

describe("editing the audience (ADR-152 §6)", () => {
  it("only widens while students may be in the room", async () => {
    const patch = (audience: string[]) => call("PATCH", `/app/api/evaluations/${makeupId}`, teacher.headers, { audience });
    // Lobby: s2 added; removing s1 refused.
    const widened = await patch([lines[1]!, lateLine, lines[2]!]);
    expect(widened.statusCode, widened.body).toBe(200);
    expect(EvaluationDetail.parse(widened.json()).audience).toEqual([lines[1], lateLine, lines[2]].sort());
    const narrowed = await patch([lateLine, lines[2]!]);
    expect(narrowed.statusCode).toBe(409);
    expect(narrowed.json().error).toBe("audience_narrowed");
    // Sending what it already has is no change.
    expect((await patch([lines[2]!, lines[1]!, lateLine])).statusCode).toBe(200);
    const audit = await db().select().from(auditLog).where(eq(auditLog.subjectId, makeupId));
    const changes = audit.filter((a) => a.action === "evaluation.audience");
    // The make-up's own entry (from no audience), and the one widening.
    expect(changes).toHaveLength(2);
    expect(changes.find((c) => (c.payload as { before: unknown }).before !== null)!.payload).toEqual({ before: [lines[1], lateLine].sort(), after: [lines[1], lateLine, lines[2]].sort() });
  });

  it("never hints the classroom when a draft becomes partial, and hints it again when it is back to the whole class", async () => {
    const draft = await makeExam("Hinted draft");
    const topicsOf = async (audience: string[]) => {
      const heard: BusMessage[] = [];
      const stop = subscribe((message) => heard.push(message));
      try {
        await ok("PATCH", `/app/api/evaluations/${draft}`, teacher.headers, { audience });
        await new Promise((resolve) => setTimeout(resolve, 50));
      } finally {
        stop();
      }
      return heard.flatMap((m) => ("topics" in m ? m.topics : []));
    };
    const toList = await topicsOf([lines[1]!]);
    expect(toList).not.toContain(`classroom:${seed.classroomId}`);
    expect(toList).toContain(`user:${s[1]!.id}`);
    const toWhole = await topicsOf([]);
    expect(toWhole).toContain(`classroom:${seed.classroomId}`);
  });

  it("is free in draft, and refuses a partial audience on anything but an exam", async () => {
    const draft = await makeExam("Draft exam", [lines[0]!]);
    expect((await ok("PATCH", `/app/api/evaluations/${draft}`, teacher.headers, { audience: [lines[2]!] })).json().audience).toEqual([lines[2]]);
    expect((await ok("PATCH", `/app/api/evaluations/${draft}`, teacher.headers, { audience: [] })).json().audience).toBeNull();
    await ok("PATCH", `/app/api/evaluations/${draft}`, teacher.headers, { audience: [lines[0]!] });
    const toExercise = await call("PATCH", `/app/api/evaluations/${draft}`, teacher.headers, { mode: "exercise" });
    expect(toExercise.statusCode).toBe(422);
    expect(toExercise.json().error).toBe("audience_exam_only");
    const created = await call("POST", `/app/api/classrooms/${seed.classroomId}/evaluations`, teacher.headers, { title: "X", mode: "exercise", audience: [lines[0]] });
    expect(created.statusCode).toBe(422);
    expect(created.json().error).toBe("audience_exam_only");
    const exam = await ok("POST", `/app/api/classrooms/${seed.classroomId}/evaluations`, teacher.headers, { title: "Y", mode: "exam", audience: [lines[0]] });
    expect(Evaluation.parse(exam.json()).partialAudience).toBe(true);
  });

  it("refuses narrowing a whole classroom while running, and is frozen once over", async () => {
    const whole = await makeExam("Whole exam");
    await applyState(db(), await reload(db(), whole), "running", server.clock.now());
    const narrowing = await call("PATCH", `/app/api/evaluations/${whole}`, teacher.headers, { audience: [lines[0]!] });
    expect(narrowing.json().error).toBe("audience_narrowed");
    await live.closeEvaluation(db(), await reload(db(), whole), server.clock.now(), "teacher");
    const frozen = await call("PATCH", `/app/api/evaluations/${whole}`, teacher.headers, { audience: [lines[0]!] });
    expect(frozen.statusCode).toBe(409);
    expect(frozen.json().error).toBe("audience_frozen");
  });
});

describe("the Activities (ADR-152)", () => {
  it("count the audience of an open make-up, never its classroom", async () => {
    const activities = (await ok("GET", "/app/api/activities", teacher.headers)).json() as { id: string; audienceCount?: number | null }[];
    expect(activities.find((a) => a.id === makeupId)?.audienceCount).toBe(3);
    const stats = ActivityStats.parse((await ok("GET", "/app/api/activities/stats", teacher.headers)).json());
    // The make-up in its lobby is the one open activity: its three lines.
    expect(stats.classSizes).toEqual([3]);
    expect(stats.studentsInProgress).toBe(3);
  });
});

describe("the gradebook (ADR-152 §5)", () => {
  it("greys a student outside the audience, out of every mean; the derived a1.0 is the audience's alone", async () => {
    // s1 takes it, 8/10; s2 (added) and late do not. Released.
    await play(makeupId, [{ who: s[1]!, points: 8 }], true);
    const table = GradebookStaff.parse((await ok("GET", gradebookUrl(), teacher.headers)).json());
    const row = (line: string) => table.rows.find((r) => r.enrollmentId === line)!;
    expect(row(lines[0]!).cells[makeupId]).toMatchObject({ kind: "not_concerned", grade: null, mark: null, source: null });
    expect(row(lines[1]!).cells[makeupId]).toMatchObject({ kind: "grade" });
    expect(row(lines[2]!).cells[makeupId]).toMatchObject({ kind: "absent", source: "derived" });
    // A staff seat is concerned: computed as a student's.
    expect(row(seatedLine).cells[makeupId]!.kind).not.toBe("not_concerned");
    // s0's mean is TE1's alone; the make-up's class mean is its audience's.
    expect(row(lines[0]!).mean).toBe(row(lines[0]!).cells[te1]!.grade);
    const column = table.columns.find((c) => c.activityId === makeupId)!;
    // The audience: s1's grade, s2's and the late student's (claimed since) derived absences.
    expect(row(lateLine).cells[makeupId]).toMatchObject({ kind: "absent", source: "derived" });
    expect(column.classMean).toBe(classMean([row(lines[1]!).cells[makeupId]!.grade, 1, 1]));
  });

  it("leaves the cell empty in the CSV, and refuses a mark on it with the 404 of a staff seat's line", async () => {
    const csv = (await ok("GET", `${gradebookUrl()}.csv`, teacher.headers)).body.replace(/^\uFEFF/, "").split(/\r?\n/);
    const at = csv[0]!.split(";").findIndex((field) => field.includes(TITLE));
    expect(at).toBeGreaterThan(2);
    const fieldOf = (line: string) => csv.find((l) => l.split(";")[1] === line)!.split(";")[at];
    const [s0, s2] = await Promise.all([lines[0]!, lines[2]!].map(async (id) => (await db().select().from(enrollments).where(eq(enrollments.id, id)))[0]!.nom));
    expect(fieldOf(s0!)).toBe("");
    expect(fieldOf(s2!)).toBe("a1.0");
    const mark = await call("PUT", markUrl(makeupId, lines[0]!), teacher.headers, { kind: "absent" });
    expect(mark.statusCode).toBe(404);
    const staffLine = await call("PUT", markUrl(makeupId, seatedLine), teacher.headers, { kind: "absent" });
    expect(mark.json()).toEqual(staffLine.json());
    expect((await call("PUT", markUrl(makeupId, lines[2]!), teacher.headers, { kind: "excused" })).statusCode).toBe(200);
  });

  it("never lists the column to a student outside the audience", async () => {
    const outsider = GradebookStudent.parse((await ok("GET", `/app/api/student/classrooms/${seed.classroomId}/gradebook`, s[0]!.headers)).json());
    expect(outsider.columns.map((c) => c.activityId)).not.toContain(makeupId);
    const inside = GradebookStudent.parse((await ok("GET", `/app/api/student/classrooms/${seed.classroomId}/gradebook`, s[1]!.headers)).json());
    expect(inside.columns.map((c) => c.activityId)).toContain(makeupId);
    for (const body of await studentBodies(s[0]!.headers)) expect(body).not.toContain(TITLE);
  });

  it("tells the source the make-up is over", async () => {
    expect((await detailOf(te1)).openMakeups).toEqual([]);
  });
});

describe("the copies (ADR-152, F-EVAL-18)", () => {
  it("keep the audience in its classroom, drop it in another and in a template", async () => {
    const same = Evaluation.parse((await ok("POST", `/app/api/evaluations/${makeupId}/duplicate`, teacher.headers, { title: "Copy" })).json());
    expect(same).toMatchObject({ partialAudience: true, makeupOf: te1 });
    const copied = await db().select().from(auditLog).where(eq(auditLog.subjectId, same.id));
    expect(copied.find((a) => a.action === "evaluation.audience")?.payload).toEqual({ before: null, after: (await detailOf(makeupId)).audience });
    expect((await detailOf(same.id)).audience).toEqual((await detailOf(makeupId)).audience);

    const otherRoom = randomUUID();
    await db().insert(classrooms).values({ id: otherRoom, courseId: seed.courseId, name: "B", period: "2026-B" });
    const elsewhere = Evaluation.parse(
      (await ok("POST", `/app/api/evaluations/${makeupId}/duplicate`, teacher.headers, { title: "Elsewhere", classroomId: otherRoom })).json(),
    );
    expect(elsewhere).toMatchObject({ partialAudience: false, makeupOf: null });
    expect((await detailOf(elsewhere.id)).audience).toBeNull();

    const template = await ok("POST", `/app/api/evaluations/${makeupId}/template`, teacher.headers, { title: "Template" });
    const [stored] = await db().select().from(evaluations).where(eq(evaluations.id, (template.json() as { id: string }).id));
    expect(stored).toMatchObject({ partialAudience: false, makeupOf: null });
  });

  it("lets a deleted roster line leave the audience, and admits no student once every line has left", async () => {
    const lone = await makeExam("Lone", [lines[0]!]);
    await db().delete(enrollments).where(eq(enrollments.id, lines[0]!));
    const row = await reload(db(), lone);
    expect(row.partialAudience).toBe(true);
    expect(await service.audienceOf(db(), row)).toEqual([]);
    expect(await live.participantOf(db(), row, s[2]!.id)).toBeNull();
    expect(await live.participantOf(db(), row, seated.id)).not.toBeNull();
  });
});

describe("the blank print of a past series (ADR-152, privacy/documents.ts)", () => {
  // No exam prints as a past series (ADR-142 §5) and only an exam takes an
  // audience in this version, so the service cannot make this row: it is
  // written by hand, the generic stored shape an exercise's audience would
  // take (open question 78). It pins the gate itself, which the route
  // cannot discriminate today.
  it("prints a series to its audience and the staff, to nobody else", async () => {
    const series = await service.createEvaluation(db(), { classroomId: seed.classroomId, title: "Partial series", mode: "exercise", createdBy: teacher.id });
    await db().update(evaluations).set({ state: "closed", closedAt: server.clock.now(), partialAudience: true }).where(eq(evaluations.id, series.id));
    await db().insert(evaluationAudience).values({ evaluationId: series.id, enrollmentId: lines[1]! });
    const asPortal = (who: Signed, role: string) =>
      findPastSeries(db(), { id: who.id, role, reach: "seats" }, { kind: "portal", actorUserId: null }, series.id);
    expect((await asPortal(s[1]!, "student"))?.id).toBe(series.id);
    expect(await asPortal(s[2]!, "student")).toBeNull();
    // A staff member in the student view, without a seat, and a staff seat: always in.
    expect((await asPortal(teacher, "teacher"))?.id).toBe(series.id);
    expect((await asPortal(seated, "teacher"))?.id).toBe(series.id);
  });
});
