/**
 * The class insights (ADR-150, F-STAT-07) over the real application and the
 * real migrations.
 *
 * The world: one classroom, four claimed students and a teacher's staff
 * seat. E1, a released exam (s2 absent, s3 excused); a week later X1, an
 * exercise, then E2, a released exam; E3, an exam closed but not released.
 * X1's attempts are written straight, around E2's start: s0 an official
 * attempt and a retake before it, a practice attempt after it; s1 a practice
 * attempt only; s2 an attempt still open; s3 an attempt a paper copy
 * replaced, and the copy; the staff seat both kinds. The drill is on: s0
 * reviews before E1, before E2 and after it; s2 opted out after reviewing;
 * the staff seat reviews too. Other classrooms of their own: one without the
 * drill nor an exercise; one whose drill is off but was reviewed, with an
 * exam that never ran; one whose roster grows, for the count of queries.
 *
 * What it pins: the staff seat in no figure; no unreleased column anywhere;
 * the gradebook's means; the three exercise counters apart, a paper copy no
 * retake; effort before an exam cut at its start, or at its gradebook date
 * when it never ran; an opt-out missing, never zero; the drill active once
 * reviewed; who reads the route, no token; a number of queries that does not
 * grow with the roster.
 */
import { randomUUID } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ClassroomInsights, MCP_CONSENT_REVISION, type ApiTokenCreated } from "@quiz/contracts";
import { registerForTests } from "@quiz/registry/server";

import { mintAssistToken } from "../../auth/tokens.js";
import type { Db } from "../../db/client.js";
import { attempts, classrooms, courseStaff, drillReviews, enrollments, evaluationItems, evaluations, users } from "../../db/schema.js";
import { pgliteDb } from "../../test/db.js";
import { seedDrillCard } from "../../test/drill.js";
import { fakeShort } from "../../test/fakeType.js";
import { kioskStation } from "../../test/kiosk.js";
import { sessionOf, testServer, type Actor, type TestServer } from "../../test/http.js";
import { reload, seedLive, type Seeded } from "../../test/live.js";
import * as evaluationService from "../evaluation/service.js";
import { applyState, joinedItems } from "../evaluation/service.js";
import * as grading from "../grading/service.js";
import * as live from "../live/service.js";
import { injectedApi } from "../mcp/service.js";
import { loadConfig, typeOf } from "../pool/config.js";
import * as results from "../results/service.js";
import { handleKey } from "./handle.js";
import { classroomInsights } from "./service.js";

const DAY = 86_400_000;
const HIDDEN_TITLE = "E3-NOT-RELEASED-9c1e";

let server: TestServer;
let restore: () => void;
let teacher: Actor;
let assistant: Actor;
let outsider: Actor;
let admin: Actor;
let seated: Actor;
let students: Actor[];
let seed: Seeded;
/** Each student's roster line, by index (the roster's order: Nom0..Nom3). */
let seats: string[] = [];
let staffSeat: string;
const col: Record<string, string> = {};
let e2Start: Date;

const db = (): Db => server.app.db;
const url = () => `/app/api/classrooms/${seed.classroomId}/insights`;

async function read(headers = teacher.headers): Promise<{ body: string; insights: ClassroomInsights }> {
  const res = await server.app.inject({ method: "GET", url: url(), headers });
  expect(res.statusCode, res.body).toBe(200);
  return { body: res.body, insights: ClassroomInsights.parse(res.json()) };
}
const rowOf = (insights: ClassroomInsights, student: number) => insights.students.find((s) => s.enrollmentId === seats[student])!;

async function makeEvaluation(title: string, mode: "exam" | "exercise"): Promise<string> {
  const created = await evaluationService.createEvaluation(db(), { classroomId: seed.classroomId, title, mode, createdBy: teacher.id });
  const stored = (await evaluationService.byId(db(), created.id))!;
  await evaluationService.addItems(db(), stored, seed.questionIds, (type, version) => typeOf(type).defaultPoints(loadConfig(type, version)), {
    attemptCount: 0,
  });
  const [item] = await joinedItems(db(), created.id);
  await db().update(evaluationItems).set({ points: 10 }).where(eq(evaluationItems.id, item!.item.id));
  return created.id;
}

/** Runs the evaluation now: each taker hands in, the teacher closes, grades the 10-point item, and releases when asked. */
async function play(id: string, takers: { who: Actor; points: number }[], release: boolean) {
  const now = server.clock.now();
  let evaluation = await applyState(db(), await reload(db(), id), "running", now);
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
    await grading.writeGrading(db(), {
      attemptId,
      itemId: item!.item.id,
      answerId: null,
      points,
      maxPoints: 10,
      source: "manual",
      state: "validated",
      details: { manual: true },
      now,
    });
  }
  if (release) await results.releaseResults(db(), await reload(db(), id), now);
  server.clock.advance(60_000);
}

interface AttemptOptions {
  practice?: boolean;
  state?: "submitted" | "in_progress";
  /** Another exercise than X1. */
  evaluationId?: string;
  id?: string;
  /** The paper copy that replaced it (ADR-125 §12). */
  supersededBy?: string;
  origin?: "digital" | "paper";
}

/** An exercise attempt (X1's by default), written as the platform leaves a finished one (or an open one, `state` in progress). */
async function exerciseAttempt(userId: string, attemptNumber: number, endedAt: Date, opts: AttemptOptions = {}) {
  const state = opts.state ?? "submitted";
  await db()
    .insert(attempts)
    .values({
      id: opts.id ?? randomUUID(),
      evaluationId: opts.evaluationId ?? col["X1"]!,
      userId,
      state,
      attemptNumber,
      seed: attemptNumber,
      afterDue: opts.practice ?? false,
      origin: opts.origin ?? "digital",
      supersededBy: opts.supersededBy ?? null,
      startedAt: new Date(endedAt.getTime() - 600_000),
      submittedAt: state === "submitted" ? endedAt : null,
      closedAt: state === "submitted" ? endedAt : null,
    });
}

/** An exam or exercise of `classroomId` put straight in `state`, with no item: a gradebook column. */
async function bareEvaluation(classroomId: string, mode: "exam" | "exercise", state: "closed" | "released", opensAt: Date | null = null): Promise<string> {
  const { id } = await evaluationService.createEvaluation(db(), { classroomId, title: `${mode} ${state}`, mode, createdBy: teacher.id });
  await db()
    .update(evaluations)
    .set({ state, opensAt, releasedAt: state === "released" ? server.clock.now() : null })
    .where(eq(evaluations.id, id));
  return id;
}

async function insightsOf(classroomId: string): Promise<ClassroomInsights> {
  const res = await server.app.inject({ method: "GET", url: `/app/api/classrooms/${classroomId}/insights`, headers: teacher.headers });
  expect(res.statusCode, res.body).toBe(200);
  return ClassroomInsights.parse(res.json());
}

/** Drill reviews of the user's card in `where`, one per date. */
async function reviews(userId: string, at: Date[], where: Seeded = seed) {
  const cardId = await seedDrillCard(db(), where, userId, where.questionIds[0]!);
  for (const reviewedAt of at) {
    await db().insert(drillReviews).values({ id: randomUUID(), cardId, rating: 3, correctness: "right", elapsedMs: 5000, deviceClass: "fine", reviewedAt });
  }
}

beforeAll(async () => {
  restore = registerForTests(fakeShort);
  server = await testServer();
  server.clock.set("2026-10-10T09:00:00.000Z");
  teacher = await server.signIn("teacher");
  assistant = await server.signIn("teacher");
  outsider = await server.signIn("teacher");
  admin = await server.signIn("admin");
  seated = await server.signIn("teacher");
  students = await Promise.all([0, 1, 2, 3].map(() => server.signIn("student")));
  seed = await seedLive(db(), { teacherId: teacher.id, studentIds: students.map((s) => s.id), questions: 1 });
  await db().insert(courseStaff).values({ courseId: seed.courseId, userId: assistant.id, role: "assistant" });
  staffSeat = randomUUID();
  await db().insert(enrollments).values({
    id: staffSeat,
    classroomId: seed.classroomId,
    nom: "Seated",
    prenom: "Teacher",
    email: "seated-insights@heig.test",
    userId: seated.id,
    claimedAt: new Date(),
    staff: true,
  });
  seats = (await db().select().from(enrollments).where(eq(enrollments.classroomId, seed.classroomId)))
    .filter((e) => !e.staff)
    .sort((a, b) => a.nom.localeCompare(b.nom))
    .map((e) => e.id);
  const t0 = server.clock.now();

  // E1 (the seed's exam): s0 8/10 -> 5.0, s1 5/10 -> 3.5, s2 absent, s3 excused below; the staff seat 10/10.
  col["E1"] = seed.evaluationId;
  const [e1] = await joinedItems(db(), seed.evaluationId);
  await db().update(evaluationItems).set({ points: 10 }).where(eq(evaluationItems.id, e1!.item.id));
  await play(col["E1"], [{ who: students[0]!, points: 8 }, { who: students[1]!, points: 5 }, { who: seated, points: 10 }], true);
  const excused = await server.app.inject({
    method: "PUT",
    url: `/app/api/classrooms/${seed.classroomId}/gradebook/columns/evaluation/${col["E1"]}/marks/${seats[3]}`,
    headers: teacher.headers,
    payload: { kind: "excused" },
  });
  expect(excused.statusCode, excused.body).toBe(200);

  // A week later: X1, an exercise that ran and closed; then E2.
  server.clock.advance(7 * DAY);
  col["X1"] = await makeEvaluation("X1", "exercise");
  await play(col["X1"], [], false);
  col["E2"] = await makeEvaluation("E2", "exam");
  e2Start = server.clock.now();
  // E2: s0 6/10 -> 4.0, s1 10/10 -> 6.0, s2 7/10 -> 4.5, s3 4/10 -> 3.0; the staff seat 10/10.
  await play(
    col["E2"],
    [
      { who: students[0]!, points: 6 },
      { who: students[1]!, points: 10 },
      { who: students[2]!, points: 7 },
      { who: students[3]!, points: 4 },
      { who: seated, points: 10 },
    ],
    true,
  );
  col["E3"] = await makeEvaluation(HIDDEN_TITLE, "exam");
  await play(col["E3"], [{ who: students[0]!, points: 2 }], false);

  const before = new Date(e2Start.getTime() - DAY);
  const after = new Date(e2Start.getTime() + 3_600_000);
  await exerciseAttempt(students[0]!.id, 1, before);
  await exerciseAttempt(students[0]!.id, 2, new Date(before.getTime() + 3_600_000));
  await exerciseAttempt(students[0]!.id, 3, after, { practice: true });
  await exerciseAttempt(students[1]!.id, 1, before, { practice: true });
  await exerciseAttempt(students[2]!.id, 1, before, { state: "in_progress" });
  // s3: a paper copy (number 2) replaced the digital attempt: one exercise handed in, no retake.
  const paper = randomUUID();
  await exerciseAttempt(students[3]!.id, 2, before, { id: paper, origin: "paper" });
  await exerciseAttempt(students[3]!.id, 1, before, { supersededBy: paper });
  await exerciseAttempt(seated.id, 1, before);
  await exerciseAttempt(seated.id, 2, before);
  await exerciseAttempt(seated.id, 3, after, { practice: true });

  // The drill, on: s0 40 days before E2 (before E1), 3 and 2 days before E2, an hour after it.
  await db().update(classrooms).set({ drillEnabledAt: t0 }).where(eq(classrooms.id, seed.classroomId));
  await reviews(students[0]!.id, [new Date(e2Start.getTime() - 40 * DAY), new Date(e2Start.getTime() - 3 * DAY), new Date(e2Start.getTime() - 2 * DAY), after]);
  await reviews(students[2]!.id, [new Date(e2Start.getTime() - 2 * DAY)]);
  await reviews(seated.id, [new Date(e2Start.getTime() - 2 * DAY), after]);
  await db().update(enrollments).set({ drillOptedOutAt: new Date(e2Start.getTime() - DAY) }).where(eq(enrollments.id, seats[2]!));
  server.clock.advance(DAY);
});

afterAll(async () => {
  await server.close();
  restore();
});

describe("the population and the columns", () => {
  it("counts the student seats only: the staff seat's row, grades, attempts and reviews change no figure", async () => {
    const { body, insights } = await read();
    expect(insights.class.students).toBe(4);
    expect(insights.students.map((s) => s.enrollmentId)).toEqual(seats);
    for (const marker of [staffSeat, "seated-insights@heig.test"]) expect(body).not.toContain(marker);
    const e1 = insights.class.columns.find((c) => c.activityId === col["E1"])!;
    // s0 5.0, s1 3.5, s2 absent 1.0, s3 excused: with the staff seat's 6.0, the mean would read 3.9.
    expect(e1).toMatchObject({ mode: "exam", n: 3, absent: 1, excused: 1, classMean: 3.2, min: 1, max: 5, passShare: 0.33, countsInMean: true });
    const e2 = insights.class.columns.find((c) => c.activityId === col["E2"])!;
    expect(e2).toMatchObject({ n: 4, classMean: 4.4, median: 4.25, passShare: 0.75 });
    // The means of E1 and E2: s0 4.5 and s1 4.75 pass, s2 2.75 (its absence a 1.0) and s3 3.0 (E2 alone, E1 excused) do not.
    expect(insights.class.passing).toBe(2);
    expect(insights.class.exercises).toEqual([
      { activityId: col["X1"], title: "X1", dueAt: null, handedIn: 2, retook: 1, practised: 2, retakes: 1, practiceAttempts: 2 },
    ]);
  });

  it("reads its means from the gradebook: a teacher's mark moves them as it moves the gradebook's", async () => {
    const mark = `/app/api/classrooms/${seed.classroomId}/gradebook/columns/evaluation/${col["E2"]}/marks/${seats[3]}`;
    const beforeMark = (await read()).insights;
    // s3's 3.0 on E2 replaced by the teacher's 10/10 (6.0).
    const put = await server.app.inject({ method: "PUT", url: mark, headers: teacher.headers, payload: { kind: "score", points: 10, max: 10, override: true } });
    expect(put.statusCode, put.body).toBe(200);
    try {
      const { insights } = await read();
      const book = (await server.app.inject({ method: "GET", url: `/app/api/classrooms/${seed.classroomId}/gradebook`, headers: teacher.headers })).json() as {
        classMean: number | null;
        columns: { activityId: string; classMean: number | null }[];
      };
      const e2 = (i: ClassroomInsights) => i.class.columns.find((c) => c.activityId === col["E2"])!;
      expect(e2(insights).classMean).toBe(book.columns.find((c) => c.activityId === col["E2"])!.classMean);
      expect(e2(insights).classMean).not.toBe(e2(beforeMark).classMean);
      expect(insights.class.classMean).toBe(book.classMean);
      // s3's mean is now E2's 6.0 alone (E1 excused): a third student passes.
      expect(insights.class.passing).toBe(3);
      expect(rowOf(insights, 3).mean).not.toBe(rowOf(beforeMark, 3).mean);
    } finally {
      await server.app.inject({ method: "DELETE", url: mark, headers: teacher.headers });
    }
  });

  it("holds no unreleased column, nor its grade, anywhere in the payload", async () => {
    const { body, insights } = await read();
    expect(insights.class.columns.map((c) => c.activityId)).toEqual([col["E1"], col["E2"]]);
    for (const marker of [col["E3"]!, HIDDEN_TITLE]) expect(body).not.toContain(marker);
  });

  it("tells an absence and an excuse apart in a student's cells", async () => {
    const { insights } = await read();
    expect(rowOf(insights, 2).cells[col["E1"]!]).toEqual({ kind: "absent", grade: 1 });
    expect(rowOf(insights, 3).cells[col["E1"]!]).toEqual({ kind: "excused", grade: null });
  });

  it("gives each student a short opaque handle, unique and stable", async () => {
    const first = (await read()).insights.students.map((s) => s.handle);
    const again = (await read()).insights.students.map((s) => s.handle);
    expect(again).toEqual(first);
    expect(new Set(first).size).toBe(4);
    for (const handle of first) expect(handle).toMatch(/^[2-9A-HJKMNP-Z]{4}$/);
  });
});

describe("the effort signals", () => {
  it("counts the official attempts, the retakes and the practice after the due date apart; an open attempt not at all", async () => {
    const { insights } = await read();
    expect(rowOf(insights, 0).signals).toMatchObject({ exercisesHandedIn: 1, retakes: 1, practiceAttempts: 1 });
    expect(rowOf(insights, 1).signals).toMatchObject({ exercisesHandedIn: 0, retakes: 0, practiceAttempts: 1 });
    expect(rowOf(insights, 2).signals).toMatchObject({ exercisesHandedIn: 0, retakes: 0, practiceAttempts: 0 });
  });

  it("counts a paper copy that replaced an attempt as one exercise handed in, no retake", async () => {
    const { insights } = await read();
    expect(rowOf(insights, 3).signals).toMatchObject({ exercisesHandedIn: 1, retakes: 0, practiceAttempts: 0 });
  });

  it("measures the effort before an exam up to its start: a later attempt or review is not in it", async () => {
    const { insights } = await read();
    const s0 = rowOf(insights, 0);
    expect(s0.signalsBefore[col["E2"]!]).toEqual({
      exercisesHandedIn: 1,
      retakes: 1,
      practiceAttempts: 0,
      drillDays: 3,
      drillReviews: 3,
      drillDays30: 2,
      drillReviews30: 2,
    });
    expect(s0.signalsBefore[col["E1"]!]).toEqual({
      exercisesHandedIn: 0,
      retakes: 0,
      practiceAttempts: 0,
      drillDays: 1,
      drillReviews: 1,
      drillDays30: 0,
      drillReviews30: 0,
    });
    expect(s0.signals).toMatchObject({ drillDays: 4, drillReviews: 4, drillDays30: 3, drillReviews30: 3 });
    expect(Object.keys(s0.signalsBefore).sort()).toEqual([col["E1"], col["E2"]].sort());
  });

  it("leaves a drill opt-out missing, never zero, and counts it apart in every drill association", async () => {
    const { insights } = await read();
    const s2 = rowOf(insights, 2);
    for (const signal of ["drillDays", "drillReviews", "drillDays30", "drillReviews30"] as const) {
      expect(s2.signals[signal]).toBeNull();
      expect(s2.signalsBefore[col["E2"]!]![signal]).toBeNull();
    }
    expect(rowOf(insights, 1).signals.drillDays).toBe(0);
    expect(insights.class.drill).toEqual({ active: true, activeLast30: 1, optedOut: 1 });
    const drillOnMean = insights.class.associations.find((a) => a.signal === "drillDays" && a.outcome.kind === "mean")!;
    expect(drillOnMean.excluded.signalMissing).toBe(1);
  });

  it("pairs a single exam without its absent and excused students, counted apart, and no coefficient under 15 pairs", async () => {
    const { insights } = await read();
    const onE1 = insights.class.associations.find((a) => a.signal === "retakes" && a.outcome.kind === "exam" && a.outcome.activityId === col["E1"])!;
    expect(onE1).toMatchObject({ n: 2, excluded: { noOutcome: 0, absent: 1, excused: 1, signalMissing: 0 }, rho: null });
    expect(insights.class.associations.every((a) => a.rho === null)).toBe(true);
    // Every signal × the mean, E1 and E2 (no component).
    expect(insights.class.associations).toHaveLength(7 * 3);
  });
});

describe("a classroom without the drill nor an exercise", () => {
  it("gives no drill signal and no drill association, and an empty list of exercises", async () => {
    const other = await seedLive(db(), { teacherId: teacher.id, students: 2, questions: 1 });
    const res = await server.app.inject({ method: "GET", url: `/app/api/classrooms/${other.classroomId}/insights`, headers: teacher.headers });
    expect(res.statusCode, res.body).toBe(200);
    const insights = ClassroomInsights.parse(res.json());
    expect(insights.class).toMatchObject({ students: 2, passing: 0, columns: [], exercises: [], drill: { active: false, activeLast30: 0, optedOut: 0 } });
    expect(new Set(insights.class.associations.map((a) => a.signal))).toEqual(new Set(["exercisesHandedIn", "retakes", "practiceAttempts"]));
    for (const student of insights.students) expect(student.signals).toMatchObject({ drillDays: null, drillReviews30: null, retakes: 0 });
  });
});

describe("a classroom whose drill is off but was reviewed, with an exam that never ran", () => {
  let side: Seeded;
  let exam: string;
  let opensAt: Date;

  beforeAll(async () => {
    side = await seedLive(db(), { teacherId: teacher.id, students: 1, questions: 1 });
    const [student] = side.studentIds;
    opensAt = new Date(server.clock.now().getTime() - 2 * DAY);
    // Released without ever running (`started_at` null): its start is its gradebook date, its opening.
    exam = await bareEvaluation(side.classroomId, "exam", "released", opensAt);
    const exercise = await bareEvaluation(side.classroomId, "exercise", "closed");
    await exerciseAttempt(student!, 1, new Date(opensAt.getTime() - 3_600_000), { evaluationId: exercise, practice: true });
    await exerciseAttempt(student!, 2, new Date(opensAt.getTime() + 3_600_000), { evaluationId: exercise, practice: true });
    await reviews(student!, [new Date(opensAt.getTime() + 3_600_000)], side);
  });

  it("is active once a review was ever counted, the switch off", async () => {
    const insights = await insightsOf(side.classroomId);
    expect(insights.class.drill.active).toBe(true);
    expect(insights.students[0]!.signals).toMatchObject({ drillDays: 1, drillReviews: 1 });
  });

  it("cuts an exam that never ran at its gradebook date", async () => {
    const insights = await insightsOf(side.classroomId);
    expect(insights.students[0]!.signals.practiceAttempts).toBe(2);
    expect(insights.students[0]!.signalsBefore[exam]).toMatchObject({ practiceAttempts: 1, drillReviews: 0 });
  });
});

describe("who reads it", () => {
  it("serves the course's staff, an assistant included", async () => {
    await read(assistant.headers);
  });

  it("refuses a student and an impersonation session the role, and anyone off the staff the 404 of a missing classroom", async () => {
    const get = (headers: Record<string, string>, id = seed.classroomId) =>
      server.app.inject({ method: "GET", url: `/app/api/classrooms/${id}/insights`, headers });
    expect((await get(students[0]!.headers)).statusCode).toBe(403);
    const impersonation = await sessionOf(db(), students[0]!.id, { kind: "impersonation", actorUserId: admin.id });
    expect((await get(impersonation)).statusCode).toBe(403);
    const stranger = await get(outsider.headers);
    const missing = await get(outsider.headers, randomUUID());
    expect(stranger.statusCode).toBe(404);
    expect(stranger.body).toBe(missing.body);
    // An admin without Super Powers reaches what a teacher reaches (ADR-054); with them, everything.
    expect((await get(admin.headers)).statusCode).toBe(404);
    expect((await get((await server.signInWithSuperPowers()).headers)).statusCode).toBe(200);
  });

  it("serves no confined session: Safe Exam Browser or a kiosk station answer like nobody", async () => {
    const get = (headers: Record<string, string>) => server.app.inject({ method: "GET", url: url(), headers });
    const seb = await sessionOf(db(), teacher.id, { kind: "seb", evaluationId: col["E1"]! });
    expect((await get(seb)).statusCode).toBe(401);
    const station = await kioskStation(server.app);
    const kiosk = await sessionOf(db(), teacher.id, { kind: "kiosk", evaluationId: col["E1"]!, deviceId: station.deviceId });
    expect((await get({ ...kiosk, cookie: `${kiosk.cookie}; ${station.cookie}` })).statusCode).toBe(401);
  });
});

describe("no token reaches it", () => {
  it("refuses a personal token of every scope and the help assistant's own token, from outside and in process", async () => {
    const get = (authorization: string) => server.app.inject({ method: "GET", url: url(), headers: { authorization } });
    /** Sent as the MCP server's tools and the help assistant's send it: from inside the process (ADR-080 §8). */
    const inProcess = (authorization: string) =>
      injectedApi(server.app, authorization, "http://web.test")
        .get(`/classrooms/${seed.classroomId}/insights`)
        .then(
          () => 200,
          (e: unknown) => (e as { status: number }).status,
        );
    const status: Record<string, number> = {};
    for (const scope of ["quiz", "quiz:read", "api"]) {
      const minted = await server.app.inject({
        method: "POST",
        url: "/app/api/me/tokens",
        headers: teacher.headers,
        payload: { name: `insights ${scope}`, scope, expiresInDays: 30, consentRevision: MCP_CONSENT_REVISION },
      });
      expect(minted.statusCode, minted.body).toBe(201);
      const bearer = `Bearer ${(minted.json() as ApiTokenCreated).token}`;
      status[scope] = (await get(bearer)).statusCode;
      if (scope !== "api") status[`${scope} in process`] = await inProcess(bearer);
    }
    const assist = await mintAssistToken(db(), teacher.id, server.clock.now());
    status["assistant"] = await inProcess(`Bearer ${assist.token}`);
    // From outside, the MCP scopes stop at their route list (ADR-113); in process, and for a full API token
    // and the assistant's, the portal-only loader answers the 404 of a missing classroom.
    expect(status).toEqual({ quiz: 403, "quiz:read": 403, "quiz in process": 404, "quiz:read in process": 404, api: 404, assistant: 404 });
  });
});

describe("its cost", () => {
  it("sends the same number of queries for 4 students as for 24", async () => {
    const own = await seedLive(db(), { teacherId: teacher.id, students: 4, questions: 1 });
    await bareEvaluation(own.classroomId, "exam", "released");
    await bareEvaluation(own.classroomId, "exercise", "closed");
    await db().update(classrooms).set({ drillEnabledAt: server.clock.now() }).where(eq(classrooms.id, own.classroomId));
    const client = (server.app.db as unknown as { $client: PGlite }).$client;
    const statements = async () => {
      const sent: string[] = [];
      const logged = pgliteDb(client, { logQuery: (query) => sent.push(query) });
      const [room] = await logged.select().from(classrooms).where(eq(classrooms.id, own.classroomId));
      sent.length = 0;
      await classroomInsights(logged, room!, handleKey("test-secret"), server.clock.now());
      return sent.length;
    };
    const small = await statements();
    expect(small).toBeGreaterThan(5);
    for (let i = 0; i < 20; i++) {
      const userId = randomUUID();
      await db().insert(users).values({ id: userId, oidcSub: `test-${userId}`, email: `more-${i}@heig.test`, givenName: "More", familyName: "Student", role: "student" });
      await db().insert(enrollments).values({
        id: randomUUID(),
        classroomId: own.classroomId,
        nom: `More${i}`,
        prenom: "Student",
        email: `more-${i}@heig.test`,
        userId,
        claimedAt: new Date(),
      });
    }
    expect(await statements()).toBe(small);
  });
});
