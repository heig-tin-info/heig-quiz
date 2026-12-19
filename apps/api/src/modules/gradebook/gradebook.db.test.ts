/**
 * The gradebook (F-GBOOK, D06, ADR-074; merge task M5-03a) over the real
 * application and the real migrations.
 *
 * The world: one classroom, three claimed students (and an unclaimed roster
 * line, and a teacher's staff seat), whose columns are two released exams, a
 * released exercise, an exam closed but not released, an exam released under
 * the feedback policy `none`, a released project (one student's repository
 * scored by the teacher, one never accepted) and a project not released.
 *
 * What it pins:
 * - the staff's cells ARE the activities' own results (golden against
 *   `resultsView`), a released exam not taken an absence derived (a1.0), an
 *   exercise not taken an empty cell;
 * - the mean: weighted by whole percentages (relative, #545), to the tenth,
 *   from the displayed cells, over the released columns that count;
 *   exercises opt-in; the class means per column and overall, staff only;
 * - the marks: they win over a grade beneath only with `override` (`409
 *   grade_exists` otherwise), replace and clear, are audited with before and
 *   after, refuse an archived classroom;
 * - the student's exit: no unreleased grade, no source, no comment, no mark
 *   of an unreleased column, no other student, the mean only when published
 *   (the key absent otherwise) — for the student, a teacher in the student
 *   view and an impersonation session; staff routes a 404 to a student;
 * - the components of the mean (ADR-131), last: the owner's writes, the
 *   two-level mean, a counted column in no component out of every mean on
 *   both student readers, the student exit, the CSV, the course's deletion.
 */
import { randomUUID } from "node:crypto";

import { and, desc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  CSRF_COOKIE,
  GradebookComponents,
  GradebookStaff,
  GradebookStudent,
  ResultsView,
  StudentGrades,
  type FeedbackPolicy,
  type GradebookStaffCell,
} from "@quiz/contracts";
import { classMean, gradebookMean, gradeFromPoints } from "@quiz/domain";
import { registerForTests } from "@quiz/registry/server";

import { SESSION_COOKIE, createSession } from "../../auth/session.js";
import type { Db } from "../../db/client.js";
import { subscribe } from "../../events.js";
import {
  auditLog,
  classrooms,
  courses,
  courseStaff,
  enrollments,
  evaluationItems,
  evaluations,
  gradebookColumns,
  gradebookComponents,
  gradebookMarks,
  projectRepos,
  projects,
} from "../../db/schema.js";
import { fakeShort } from "../../test/fakeType.js";
import { evaluationRows } from "../../test/grades.js";
import { kioskStation } from "../../test/kiosk.js";
import { gradedProject, projectRepo, setRepoGrades } from "../../test/project.js";
import { testServer, type TestServer } from "../../test/http.js";
import { reload, seedLive, type Seeded } from "../../test/live.js";
import * as evaluationService from "../evaluation/service.js";
import { applyState, joinedItems } from "../evaluation/service.js";
import * as grading from "../grading/service.js";
import * as live from "../live/service.js";
import { loadConfig, typeOf } from "../pool/config.js";
import * as results from "../results/service.js";

type Headers = Record<string, string>;
type Signed = { id: string; headers: Headers };

const SECRET = "SECRET-COMMENT-7f3a";

let server: TestServer;
let restore: () => void;
let teacher: Signed;
let outsider: Signed;
let admin: Signed;
let seated: Signed;
let students: Signed[];
let seed: Seeded;

/** Column ids by name, and each student's roster line by index. */
const col: Record<string, string> = {};
let seats: string[] = [];

const db = (): Db => server.app.db;
const base = () => `/app/api/classrooms/${seed.classroomId}/gradebook`;
const colUrl = (kind: "evaluation" | "project", name: string) => `${base()}/columns/${kind}/${col[name]}`;
const markUrl = (kind: "evaluation" | "project", name: string, seat: string) => `${colUrl(kind, name)}/marks/${seat}`;

const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, headers: Headers, payload?: object) =>
  server.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });

async function staffTable(headers = teacher.headers): Promise<GradebookStaff> {
  const res = await call("GET", base(), headers);
  expect(res.statusCode, res.body).toBe(200);
  return GradebookStaff.parse(res.json());
}

async function studentRead(headers: Headers) {
  const res = await call("GET", `/app/api/student/classrooms/${seed.classroomId}/gradebook`, headers);
  expect(res.statusCode, res.body).toBe(200);
  return { body: res.body, parsed: GradebookStudent.parse(res.json()), raw: res.json() as Record<string, unknown> };
}

const cellOf = (table: GradebookStaff, student: number, name: string): GradebookStaffCell => {
  const row = table.rows.find((r) => r.enrollmentId === seats[student]);
  expect(row, `row of student ${student}`).toBeDefined();
  return row!.cells[col[name]!]!;
};
const rowOf = (table: GradebookStaff, student: number) => table.rows.find((r) => r.enrollmentId === seats[student])!;

async function sessionOf(userId: string, auth: { kind: "impersonation" | "seb" | "kiosk"; actorUserId?: string; evaluationId?: string; deviceId?: string }) {
  const session = await createSession(db(), userId, 8, {
    kind: auth.kind,
    actorUserId: auth.actorUserId ?? null,
    evaluationId: auth.evaluationId ?? null,
    projectId: null,
    deviceId: auth.deviceId ?? null,
  });
  return { cookie: `${SESSION_COOKIE}=${session.token}; ${CSRF_COOKIE}=${session.csrf}`, "x-csrf-token": session.csrf };
}

/** An exam or exercise of the classroom (the seeded one by default) worth 10 points on one item, under the feedback policy `when`. */
async function makeEvaluation(
  title: string,
  mode: "exam" | "exercise",
  when: FeedbackPolicy["when"] = "on_release",
  classroomId: string = seed.classroomId,
): Promise<string> {
  const created = await evaluationService.createEvaluation(db(), { classroomId, title, mode, createdBy: teacher.id });
  const stored = (await evaluationService.byId(db(), created.id))!;
  await evaluationService.addItems(
    db(),
    stored,
    seed.questionIds,
    (type, version) => typeOf(type).defaultPoints(loadConfig(type, version)),
    { attemptCount: 0 },
  );
  const [item] = await joinedItems(db(), created.id);
  await db().update(evaluationItems).set({ points: 10 }).where(eq(evaluationItems.id, item!.item.id));
  await db()
    .update(evaluations)
    .set({ feedbackPolicy: { ...(stored.feedbackPolicy as object), when } })
    .where(eq(evaluations.id, created.id));
  return created.id;
}

/** Runs the evaluation: each taker (a student by index, or another account) hands in, the teacher closes, grades 10-point items, and releases when asked. */
async function play(id: string, takers: { student: number | Signed; points: number }[], release: boolean) {
  const now = server.clock.now();
  let evaluation = await applyState(db(), await reload(db(), id), "running", now);
  const attempts: { attemptId: string; points: number }[] = [];
  for (const { student, points } of takers) {
    const participant = (await live.participantOf(db(), evaluation, (typeof student === "number" ? students[student]! : student).id))!;
    const created = await live.ensureAttempt(db(), evaluation, participant, now);
    const attempt = await live.beginAttempt(db(), evaluation, created, participant, now);
    await live.submitAttempt(db(), evaluation, attempt, now);
    attempts.push({ attemptId: attempt.id, points });
  }
  evaluation = await live.closeEvaluation(db(), evaluation, now, "teacher");
  const [item] = await joinedItems(db(), id);
  for (const { attemptId, points } of attempts) {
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

/** A locked, graded project of the classroom; each entry is a student's repository scored by the teacher. */
async function makeProject(name: string, released: boolean, scored: { student: number; points: number; max: number }[]): Promise<string> {
  const project = await gradedProject(db(), { classroomId: seed.classroomId, name, createdBy: teacher.id, released });
  for (const { student, points, max } of scored) {
    await projectRepo(db(), project, { userId: students[student]!.id, points, max, comment: SECRET });
  }
  return project.id;
}

beforeAll(async () => {
  restore = registerForTests(fakeShort);
  server = await testServer();
  server.clock.set("2026-10-10T09:00:00.000Z");
  teacher = await server.signIn("teacher");
  outsider = await server.signIn("teacher");
  admin = await server.signIn("admin");
  seated = await server.signIn("teacher");
  students = await Promise.all([0, 1, 2].map(() => server.signIn("student")));
  seed = await seedLive(db(), { teacherId: teacher.id, studentIds: students.map((s) => s.id), questions: 1 });
  // A teacher's staff seat (ADR-018), and a roster line nobody claimed.
  await db().insert(enrollments).values([
    { id: randomUUID(), classroomId: seed.classroomId, nom: "Seated", prenom: "Teacher", email: "seated@heig.test", userId: seated.id, claimedAt: new Date(), staff: true },
    { id: randomUUID(), classroomId: seed.classroomId, nom: "Zzz", prenom: "Unclaimed", email: "unclaimed@heig.test" },
  ]);
  seats = (await db().select().from(enrollments).where(eq(enrollments.classroomId, seed.classroomId)))
    .filter((e) => e.userId !== null && !e.staff)
    .sort((a, b) => a.nom.localeCompare(b.nom))
    .map((e) => e.id);
  // `seedLive` names the students Nom0..Nom2, in the order of `students`.
  await db().update(evaluations).set({ title: "E1" }).where(eq(evaluations.id, seed.evaluationId));
  col["E1"] = seed.evaluationId;
  const [e1] = await joinedItems(db(), seed.evaluationId);
  await db().update(evaluationItems).set({ points: 10 }).where(eq(evaluationItems.id, e1!.item.id));

  // E1: s0 8/10 -> 5.0, s1 5/10 -> 3.5, s2 absent. Released.
  await play(seed.evaluationId, [{ student: 0, points: 8 }, { student: 1, points: 5 }], true);
  // E2: s0 6/10 -> 4.0, s2 10/10 -> 6.0, s1 absent. Released. The teacher's staff seat took it too: 10/10 -> 6.0, in no class figure.
  col["E2"] = await makeEvaluation("E2", "exam");
  await play(col["E2"], [{ student: 0, points: 6 }, { student: 2, points: 10 }, { student: seated, points: 10 }], true);
  // X1, an exercise: s0 9/10 -> 5.5; the others never opened it. Released.
  col["X1"] = await makeEvaluation("X1", "exercise");
  await play(col["X1"], [{ student: 0, points: 9 }], true);
  // E3: closed, not released: s0 3/10 -> 2.5 (an unreleased grade).
  col["E3"] = await makeEvaluation("E3", "exam");
  await play(col["E3"], [{ student: 0, points: 3 }], false);
  // E4: released under the policy none: s0 7/10 -> 4.5, a grade the student is not shown.
  col["E4"] = await makeEvaluation("E4", "exam", "none");
  await play(col["E4"], [{ student: 0, points: 7 }], true);
  // P1, released: s0 9/10 -> 5.5; s1 never accepted; s2 has a repository with no score yet.
  col["P1"] = await makeProject("P1", true, [{ student: 0, points: 9, max: 10 }]);
  // P2, not released: s0 1/10 -> 1.5.
  col["P2"] = await makeProject("P2", false, [{ student: 0, points: 1, max: 10 }]);
});

afterAll(async () => {
  await server.close();
  restore();
});

describe("the staff's table (F-GBOOK-01)", () => {
  it("has a row per claimed student seat, then the staff seat flagged (ADR-018, amended 2026-11-17), never an unclaimed line", async () => {
    const table = await staffTable();
    expect(table.rows.filter((r) => !r.staff).map((r) => r.enrollmentId).sort()).toEqual([...seats].sort());
    expect(table.rows.filter((r) => r.staff).map((r) => r.email)).toEqual(["seated@heig.test"]);
    expect(table.rows.at(-1)!.staff).toBe(true);
    expect(table.rows.map((r) => r.email)).not.toContain("unclaimed@heig.test");
    expect(table.archived).toBe(false);
    expect(table.meanPublished).toBe(false);
  });

  it("computes the staff seat's cells as a student's: its own live grade, a derived absence, an empty cell; in no class mean", async () => {
    const table = await staffTable();
    const row = table.rows.find((r) => r.staff)!;
    expect(row.cells[col["E2"]!]).toMatchObject({ kind: "grade", grade: 6, points: 10, source: "results", hasGrade: true });
    expect(row.cells[col["E1"]!]).toMatchObject({ kind: "absent", grade: 1, source: "derived" });
    expect(row.cells[col["X1"]!]).toMatchObject({ kind: "empty", grade: null });
    expect(row.cells[col["P1"]!]).toMatchObject({ kind: "empty", grade: null });
    expect(row.mean).not.toBeNull();
    // The class figures are the students' alone: with the staff row, E2 would read (11 + 6) / 4.
    const students = table.rows.filter((r) => !r.staff);
    expect(table.columns.find((c) => c.activityId === col["E2"])!.classMean).toBe(3.7);
    expect(table.classMean).toBe(classMean(students.map((r) => r.mean)));
  });

  it("lists exams, exercises and graded projects, never a poll; what counts follows the kind (D06)", async () => {
    const table = await staffTable();
    const byTitle = Object.fromEntries(table.columns.map((c) => [c.title, c]));
    expect(Object.keys(byTitle).sort()).toEqual(["E1", "E2", "E3", "E4", "P1", "P2", "X1"]);
    expect(byTitle["E1"]).toMatchObject({ kind: "evaluation", mode: "exam", released: true, weight: 100, counts: true });
    expect(byTitle["X1"]).toMatchObject({ mode: "exercise", released: true, counts: false });
    expect(byTitle["P1"]).toMatchObject({ kind: "project", mode: "project", released: true, counts: true });
    expect(byTitle["E3"]).toMatchObject({ released: false });
    expect(byTitle["P2"]).toMatchObject({ released: false });
  });

  it("equals the per-evaluation results: the grade of every student of every released evaluation (golden)", async () => {
    const table = await staffTable();
    for (const name of ["E1", "E2", "X1", "E4"]) {
      const view = await results.resultsView(db(), await reload(db(), col[name]!));
      for (const [index, student] of students.entries()) {
        const row = view.rows.find((r) => r.userId === student.id)!;
        const cell = cellOf(table, index, name);
        if (row.state === "absent") continue;
        expect(cell, `${name} of student ${index}`).toMatchObject({ kind: "grade", grade: row.grade, points: row.points, max: view.totalPoints, source: "results", hasGrade: true });
      }
    }
    expect(cellOf(table, 0, "E1").grade).toBe(5);
    expect(cellOf(table, 1, "E1").grade).toBe(3.5);
    expect(cellOf(table, 0, "X1").grade).toBe(5.5);
  });

  it("shows a released exam not taken as an absence a1.0, derived; an exercise not opened as an empty cell", async () => {
    const table = await staffTable();
    expect(cellOf(table, 2, "E1")).toMatchObject({ kind: "absent", grade: 1, source: "derived", mark: null, hasGrade: false });
    expect(cellOf(table, 1, "E2")).toMatchObject({ kind: "absent", grade: 1, source: "derived" });
    expect(cellOf(table, 1, "X1")).toMatchObject({ kind: "empty", grade: null, source: null });
    expect(cellOf(table, 2, "X1")).toMatchObject({ kind: "empty", grade: null });
  });

  it("reads a project's grade from its final score, with the source, and an empty cell where nothing was accepted", async () => {
    const table = await staffTable();
    expect(cellOf(table, 0, "P1")).toMatchObject({ kind: "grade", grade: 5.5, points: 9, max: 10, source: "teacher", changedAfterRelease: false });
    expect(cellOf(table, 1, "P1")).toMatchObject({ kind: "empty", grade: null, hasGrade: false });
  });

  it("shows no grade in a column not released, and leaves it out of the mean", async () => {
    const table = await staffTable();
    expect(cellOf(table, 0, "E3")).toMatchObject({ kind: "empty", grade: null });
    expect(cellOf(table, 0, "P2")).toMatchObject({ kind: "empty", grade: null });
  });

  it("follows its activity: a project score changed after the release changes the cell, flagged", async () => {
    const [repo] = await db().select().from(projectRepos).where(and(eq(projectRepos.projectId, col["P1"]!), eq(projectRepos.userId, students[0]!.id)));
    await setRepoGrades(db(), repo!.id, { teacherPoints: 10, teacherMax: 10 });
    const table = await staffTable();
    expect(cellOf(table, 0, "P1")).toMatchObject({ grade: 6, changedAfterRelease: true });
    await setRepoGrades(db(), repo!.id, { teacherPoints: 9, teacherMax: 10 });
  });

  it("reads a project's adjusted grade, and a teacher's mark still wins over it (ADR-135)", async () => {
    const [repo] = await db().select().from(projectRepos).where(and(eq(projectRepos.projectId, col["P1"]!), eq(projectRepos.userId, students[0]!.id)));
    await setRepoGrades(db(), repo!.id, {
      gradeAdjustKind: "relative",
      gradeAdjustValue: -0.5,
      gradeAdjustBase: 5.5,
      gradeAdjustComment: SECRET,
      gradeAdjustedBy: teacher.id,
      gradeAdjustedAt: server.clock.now(),
    });
    try {
      expect(cellOf(await staffTable(), 0, "P1")).toMatchObject({ kind: "grade", grade: 5, points: 9, max: 10, source: "teacher", changedAfterRelease: true });
      const res = await call("PUT", markUrl("project", "P1", seats[0]!), teacher.headers, { kind: "score", points: 15, max: 20, override: true });
      expect(res.statusCode, res.body).toBe(200);
      expect(cellOf(GradebookStaff.parse(res.json()), 0, "P1")).toMatchObject({ kind: "grade", grade: 4.8, source: "mark" });
      await call("DELETE", markUrl("project", "P1", seats[0]!), teacher.headers);
    } finally {
      await setRepoGrades(db(), repo!.id, {
        gradeAdjustKind: null,
        gradeAdjustValue: null,
        gradeAdjustBase: null,
        gradeAdjustComment: null,
        gradeAdjustedBy: null,
        gradeAdjustedAt: null,
      });
    }
  });

  it("drops an archived project's column for the staff and the students, refuses its marks, and brings it back once restored", async () => {
    const titles = async () => ({
      staff: (await staffTable()).columns.map((c) => c.title),
      student: (await studentRead(students[0]!.headers)).parsed.columns.map((c) => c.title),
    });
    const mark = markUrl("project", "P1", seats[1]!);
    expect((await call("PUT", mark, teacher.headers, { kind: "absent" })).statusCode).toBe(200);
    await db().update(projects).set({ archivedAt: server.clock.now() }).where(eq(projects.id, col["P1"]!));
    try {
      const archived = await titles();
      expect(archived.staff).not.toContain("P1");
      expect(archived.student).not.toContain("P1");
      expect((await call("PUT", mark, teacher.headers, { kind: "absent" })).statusCode).toBe(404);
    } finally {
      await db().update(projects).set({ archivedAt: null }).where(eq(projects.id, col["P1"]!));
    }
    const restored = await titles();
    expect(restored.staff).toContain("P1");
    expect(restored.student).toContain("P1");
    expect(cellOf(await staffTable(), 1, "P1")).toMatchObject({ kind: "absent", source: "mark" });
    await call("DELETE", mark, teacher.headers);
  });
});

describe("the mean (F-GBOOK-02)", () => {
  it("is the weighted mean of the released columns that count, to the tenth, from the displayed cells", async () => {
    const table = await staffTable();
    // s0: E1 5.0, E2 4.0, E4 4.5 (released under `none`: the staff read the real grade) and P1 5.5 count;
    // X1 (an exercise) does not; E3 and P2 are not released.
    const expected = gradebookMean([
      { weight: 100, counts: true, componentId: null, cell: { kind: "grade", grade: 5 } },
      { weight: 100, counts: true, componentId: null, cell: { kind: "grade", grade: 4 } },
      { weight: 100, counts: true, componentId: null, cell: { kind: "grade", grade: gradeFromPoints(7, 10, {}) } },
      { weight: 100, counts: true, componentId: null, cell: { kind: "grade", grade: 5.5 } },
    ]);
    expect(expected).toBe(4.8); // 19 / 4 = 4.75, half up
    expect(rowOf(table, 0).mean).toBe(4.8);
    // s2: E1 absent (1.0), E2 6.0, E4 absent (1.0), P1 empty -> (1 + 6 + 1) / 3 = 2.666…
    expect(rowOf(table, 2).mean).toBe(2.7);
    // s1: E1 3.5, E2 absent, E4 absent, P1 empty -> 5.5 / 3 = 1.83…
    expect(rowOf(table, 1).mean).toBe(1.8);
  });

  it("gives the class mean of each released column and the class's overall mean, to the tenth", async () => {
    const table = await staffTable();
    const classMeanOf = (name: string) => table.columns.find((c) => c.activityId === col[name])!.classMean;
    // E1: 5.0, 3.5 and an absence counted 1.0 -> 9.5 / 3 = 3.17
    expect(classMeanOf("E1")).toBe(3.2);
    // E2: 4.0, an absence, 6.0 -> 11 / 3 = 3.67
    expect(classMeanOf("E2")).toBe(3.7);
    // X1, an exercise: its one grade, though it does not count; empty cells are left out.
    expect(classMeanOf("X1")).toBe(5.5);
    // P1: the one score; the seat that never accepted and the one not scored are empty.
    expect(classMeanOf("P1")).toBe(5.5);
    // Not released: no class mean.
    expect(classMeanOf("E3")).toBeNull();
    expect(classMeanOf("P2")).toBeNull();
    // The students' means 4.8, 1.8, 2.7 -> 9.3 / 3
    expect(table.classMean).toBe(3.1);
  });

  it("takes a weight as a relative percentage, 0 % leaving the column out, and an exercise once the teacher includes it", async () => {
    await call("PATCH", colUrl("evaluation", "E1"), teacher.headers, { weight: 50 });
    const res = await call("PATCH", colUrl("evaluation", "E4"), teacher.headers, { weight: 50 });
    expect(res.statusCode, res.body).toBe(200);
    const table = GradebookStaff.parse(res.json());
    expect(table.columns.find((c) => c.title === "E4")).toMatchObject({ weight: 50, counts: true });
    // s2: E1 absent at 50, E2 6.0 at 100, E4 absent at 50 -> (50 + 600 + 50) / 200 = 3.5
    expect(rowOf(table, 2).mean).toBe(3.5);

    const withExercise = GradebookStaff.parse((await call("PATCH", colUrl("evaluation", "X1"), teacher.headers, { counts: true })).json());
    // s0: E1 5.0 at 50, E2 4.0, E4 4.5 at 50, P1 5.5, X1 5.5 -> (250 + 400 + 225 + 550 + 550) / 400 = 4.94
    expect(rowOf(withExercise, 0).mean).toBe(4.9);
    // s1: X1 is an empty cell: it does not count against them.
    expect(withExercise.columns.find((c) => c.title === "X1")).toMatchObject({ counts: true });
    expect(rowOf(withExercise, 1).mean).toBe(rowOf(table, 1).mean);

    // 0 %: the column stays in the table, with its class mean, and out of every mean.
    const zero = GradebookStaff.parse((await call("PATCH", colUrl("evaluation", "E2"), teacher.headers, { weight: 0 })).json());
    expect(zero.columns.find((c) => c.title === "E2")).toMatchObject({ weight: 0, classMean: 3.7 });
    // s2: E1 absent at 50, E4 absent at 50 -> 1.0
    expect(rowOf(zero, 2).mean).toBe(1);

    for (const name of ["E1", "E2", "E4"]) await call("PATCH", colUrl("evaluation", name), teacher.headers, { weight: 100 });
    await call("PATCH", colUrl("evaluation", "X1"), teacher.headers, { counts: false });
  });

  it("refuses a weight out of range, a body that changes nothing, and a column the classroom does not have", async () => {
    expect((await call("PATCH", colUrl("evaluation", "E1"), teacher.headers, { weight: 101 })).statusCode).toBe(400);
    expect((await call("PATCH", colUrl("evaluation", "E1"), teacher.headers, { weight: 2.5 })).statusCode).toBe(400);
    expect((await call("PATCH", colUrl("evaluation", "E1"), teacher.headers, {})).statusCode).toBe(400);
    expect((await call("PATCH", `${base()}/columns/evaluation/${randomUUID()}`, teacher.headers, { weight: 2 })).statusCode).toBe(404);
    // A project id under `evaluation` is no column of an evaluation.
    expect((await call("PATCH", `${base()}/columns/evaluation/${col["P1"]}`, teacher.headers, { weight: 2 })).statusCode).toBe(404);
  });

  it("audits a column's update with before and after, and nothing for a write that changes nothing", async () => {
    const auditedE4 = async () =>
      (
        await db()
          .select()
          .from(auditLog)
          .where(and(eq(auditLog.action, "gradebook.column_updated"), eq(auditLog.subjectId, seed.classroomId)))
          .orderBy(auditLog.id)
      ).filter((r) => (r.payload as { activityId: string }).activityId === col["E4"]);
    const earlier = (await auditedE4()).length;
    await call("PATCH", colUrl("evaluation", "E4"), teacher.headers, { weight: 30 });
    await call("PATCH", colUrl("evaluation", "E4"), teacher.headers, { weight: 30 });
    const forE4 = (await auditedE4()).slice(earlier);
    expect(forE4).toHaveLength(1);
    expect(forE4[0]!.payload).toMatchObject({
      activityKind: "evaluation",
      before: { weight: 100, counts: true, position: null },
      after: { weight: 30, counts: true, position: null },
    });
    await call("PATCH", colUrl("evaluation", "E4"), teacher.headers, { weight: 100 });
  });

  it("keeps a colleague's change of another setting: an exclusion then a new weight leave the column excluded, audited with what stood", async () => {
    // The row is read under its update's lock (`patchColumn`): on PostgreSQL the second write waits for the
    // first and reads it. PGlite runs one transaction at a time, so this pins the outcome, not the race.
    const [last] = await db().select({ id: auditLog.id }).from(auditLog).orderBy(desc(auditLog.id)).limit(1);
    expect((await call("PATCH", colUrl("evaluation", "E4"), teacher.headers, { counts: false })).statusCode).toBe(200);
    const table = GradebookStaff.parse((await call("PATCH", colUrl("evaluation", "E4"), teacher.headers, { weight: 30 })).json());
    expect(table.columns.find((c) => c.title === "E4")).toMatchObject({ weight: 30, counts: false });
    const trail = (
      await db()
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, "gradebook.column_updated"), gt(auditLog.id, last!.id)))
        .orderBy(auditLog.id)
    ).map((r) => r.payload);
    expect(trail[1]).toMatchObject({ before: { weight: 100, counts: false }, after: { weight: 30, counts: false } });
    await call("PATCH", colUrl("evaluation", "E4"), teacher.headers, { weight: 100, counts: true });
  });
});

describe("the staff's marks (D06, 2026-10-05)", () => {
  it("sets an absence over an empty cell without ceremony, and shows it with its source", async () => {
    const res = await call("PUT", markUrl("evaluation", "X1", seats[1]!), teacher.headers, { kind: "absent", comment: SECRET });
    expect(res.statusCode, res.body).toBe(200);
    const cell = cellOf(GradebookStaff.parse(res.json()), 1, "X1");
    expect(cell).toMatchObject({ kind: "absent", grade: 1, source: "mark", mark: { kind: "absent", comment: SECRET, setBy: expect.any(String) } });
    await call("DELETE", markUrl("evaluation", "X1", seats[1]!), teacher.headers);
  });

  it("hints the course's staff and the student, never the classroom's topic (audit 2026-10-10, §6)", async () => {
    const topics: string[] = [];
    const unsubscribe = subscribe((m) => {
      if (m.kind === "hint") topics.push(...m.topics);
    });
    try {
      const res = await call("PUT", markUrl("evaluation", "X1", seats[1]!), teacher.headers, { kind: "absent" });
      expect(res.statusCode, res.body).toBe(200);
      // The generic hint would be the `onResponse` hook's, after the answer is out.
      for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
    } finally {
      unsubscribe();
    }
    expect(topics).toContain(`course:${seed.courseId}`);
    expect(topics.filter((t) => t.startsWith("classroom:"))).toEqual([]);
    await call("DELETE", markUrl("evaluation", "X1", seats[1]!), teacher.headers);
  });

  it("refuses a mark over a real grade without override (409 grade_exists), accepts it with", async () => {
    const refused = await call("PUT", markUrl("evaluation", "E1", seats[0]!), teacher.headers, { kind: "absent" });
    expect([refused.statusCode, refused.json().error]).toEqual([409, "grade_exists"]);
    expect((await staffTable()).rows.find((r) => r.enrollmentId === seats[0])!.cells[col["E1"]!]).toMatchObject({ kind: "grade", mark: null });

    const done = await call("PUT", markUrl("evaluation", "E1", seats[0]!), teacher.headers, { kind: "absent", override: true });
    expect(done.statusCode, done.body).toBe(200);
    const table = GradebookStaff.parse(done.json());
    expect(cellOf(table, 0, "E1")).toMatchObject({ kind: "absent", grade: 1, source: "mark", hasGrade: true });
    // The mean follows the cell as displayed.
    expect(rowOf(table, 0).mean).toBeLessThan(5);
  });

  it("replaces a mark already there without a new override, and clears it explicitly: the activity's own grade returns", async () => {
    const replaced = await call("PUT", markUrl("evaluation", "E1", seats[0]!), teacher.headers, { kind: "score", points: 4, max: 10, comment: "regrade by hand" });
    expect(replaced.statusCode, replaced.body).toBe(200);
    expect(cellOf(GradebookStaff.parse(replaced.json()), 0, "E1")).toMatchObject({ kind: "grade", grade: 3, points: 4, max: 10, source: "mark" });

    const cleared = await call("DELETE", markUrl("evaluation", "E1", seats[0]!), teacher.headers);
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect(cellOf(GradebookStaff.parse(cleared.json()), 0, "E1")).toMatchObject({ kind: "grade", grade: 5, source: "results", mark: null });
    // Clearing nothing is not an error, and not audited again.
    expect((await call("DELETE", markUrl("evaluation", "E1", seats[0]!), teacher.headers)).statusCode).toBe(200);

    const audited = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.subjectId, seed.classroomId), eq(auditLog.action, "gradebook.mark_cleared")));
    const ofE1 = audited.filter((r) => (r.payload as { activityId: string }).activityId === col["E1"]);
    expect(ofE1).toHaveLength(1);
    expect(ofE1[0]!.payload).toMatchObject({ after: null, before: { kind: "score", points: 4, max: 10 } });
  });

  it("audits every set with before and after, and whether it overrode a grade", async () => {
    const sets = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.subjectId, seed.classroomId), eq(auditLog.action, "gradebook.mark_set")));
    const ofE1 = sets.filter((r) => (r.payload as { activityId: string }).activityId === col["E1"]);
    expect(ofE1.map((r) => r.payload)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ before: null, after: { kind: "absent", points: null, max: null, comment: null }, override: true }),
        expect.objectContaining({ before: { kind: "absent", points: null, max: null, comment: null }, after: expect.objectContaining({ kind: "score", points: 4 }), override: false }),
      ]),
    );
  });

  it("leaves replacing a RELEASED grade to an owner: an assistant gets 403 owner_required, and keeps the rest", async () => {
    const assistant = await server.signIn("teacher");
    await db().insert(courseStaff).values({ courseId: seed.courseId, userId: assistant.id, role: "assistant" });
    try {
      const refused = await call("PUT", markUrl("evaluation", "E1", seats[0]!), assistant.headers, { kind: "absent", override: true });
      expect([refused.statusCode, refused.json().error]).toEqual([403, "owner_required"]);
      expect(cellOf(await staffTable(), 0, "E1")).toMatchObject({ kind: "grade", mark: null });
      // An owner's override of a released grade: an assistant may neither change nor clear it, the owner may.
      expect((await call("PUT", markUrl("evaluation", "E1", seats[0]!), teacher.headers, { kind: "absent", override: true })).statusCode).toBe(200);
      const edit = await call("PUT", markUrl("evaluation", "E1", seats[0]!), assistant.headers, { kind: "score", points: 9, max: 10 });
      expect([edit.statusCode, edit.json().error]).toEqual([403, "owner_required"]);
      const clear = await call("DELETE", markUrl("evaluation", "E1", seats[0]!), assistant.headers);
      expect([clear.statusCode, clear.json().error]).toEqual([403, "owner_required"]);
      expect(cellOf(await staffTable(), 0, "E1")).toMatchObject({ kind: "absent", source: "mark" });
      expect((await call("DELETE", markUrl("evaluation", "E1", seats[0]!), teacher.headers)).statusCode).toBe(200);
      // Without the override it is still the 409 anyone gets.
      expect((await call("PUT", markUrl("evaluation", "E1", seats[0]!), assistant.headers, { kind: "absent" })).json().error).toBe("grade_exists");
      // An absence on an empty cell, and a mark on a column not released, stay open to every member.
      expect((await call("PUT", markUrl("evaluation", "X1", seats[1]!), assistant.headers, { kind: "absent" })).statusCode).toBe(200);
      expect((await call("PUT", markUrl("evaluation", "E3", seats[0]!), assistant.headers, { kind: "absent", override: true })).statusCode).toBe(200);
      await call("DELETE", markUrl("evaluation", "X1", seats[1]!), assistant.headers);
      await call("DELETE", markUrl("evaluation", "E3", seats[0]!), assistant.headers);
    } finally {
      await db().delete(courseStaff).where(eq(courseStaff.userId, assistant.id));
    }
  });

  it("leaves a mark over a DERIVED absence of a released column to an owner too, without an override (amended 2026-10-10)", async () => {
    const assistant = await server.signIn("teacher");
    await db().insert(courseStaff).values({ courseId: seed.courseId, userId: assistant.id, role: "assistant" });
    try {
      // s2 never took the released exam E1: the release published an a1.0, derived.
      expect(cellOf(await staffTable(), 2, "E1")).toMatchObject({ kind: "absent", source: "derived", hasGrade: false });
      const score = { kind: "score", points: 8, max: 10 } as const;
      const refused = await call("PUT", markUrl("evaluation", "E1", seats[2]!), assistant.headers, score);
      expect([refused.statusCode, refused.json().error]).toEqual([403, "owner_required"]);
      expect(cellOf(await staffTable(), 2, "E1")).toMatchObject({ source: "derived", mark: null });
      // The owner needs no override: no real grade lies beneath.
      expect((await call("PUT", markUrl("evaluation", "E1", seats[2]!), teacher.headers, score)).statusCode).toBe(200);
      const clear = await call("DELETE", markUrl("evaluation", "E1", seats[2]!), assistant.headers);
      expect([clear.statusCode, clear.json().error]).toEqual([403, "owner_required"]);
      expect((await call("DELETE", markUrl("evaluation", "E1", seats[2]!), teacher.headers)).statusCode).toBe(200);
      expect(cellOf(await staffTable(), 2, "E1")).toMatchObject({ source: "derived", mark: null });
    } finally {
      await db().delete(courseStaff).where(eq(courseStaff.userId, assistant.id));
    }
  });

  it("fills the empty cell of a project never accepted with the teacher's score, by the project's own scale", async () => {
    const res = await call("PUT", markUrl("project", "P1", seats[1]!), teacher.headers, { kind: "score", points: 15, max: 20 });
    expect(res.statusCode, res.body).toBe(200);
    expect(cellOf(GradebookStaff.parse(res.json()), 1, "P1")).toMatchObject({ kind: "grade", grade: 4.8, points: 15, max: 20, source: "mark" });
    await call("DELETE", markUrl("project", "P1", seats[1]!), teacher.headers);
  });

  it("holds a mark on a column not released: staff only, and out of the mean until the release", async () => {
    const before = rowOf(await staffTable(), 0).mean;
    const res = await call("PUT", markUrl("evaluation", "E3", seats[0]!), teacher.headers, { kind: "absent", override: true });
    expect(res.statusCode, res.body).toBe(200);
    const table = GradebookStaff.parse(res.json());
    expect(cellOf(table, 0, "E3")).toMatchObject({ kind: "absent", source: "mark" });
    expect(rowOf(table, 0).mean).toBe(before);
    await call("DELETE", markUrl("evaluation", "E3", seats[0]!), teacher.headers);
  });

  it("refuses a score above its maximum, a seat that is not a claimed student's, and an unknown column", async () => {
    const above = await call("PUT", markUrl("evaluation", "X1", seats[1]!), teacher.headers, { kind: "score", points: 12, max: 10 });
    expect([above.statusCode, above.json().error]).toEqual([422, "score_above_max"]);
    expect((await call("PUT", markUrl("evaluation", "X1", seats[1]!), teacher.headers, { kind: "score", points: -1, max: 10 })).statusCode).toBe(400);
    expect((await call("PUT", markUrl("evaluation", "X1", seats[1]!), teacher.headers, { kind: "score", points: 1, max: 0 })).statusCode).toBe(400);
    expect((await call("PUT", markUrl("evaluation", "X1", seats[1]!), teacher.headers, { kind: "other" })).statusCode).toBe(400);

    const staffSeat = (await db().select().from(enrollments).where(and(eq(enrollments.classroomId, seed.classroomId), eq(enrollments.staff, true))))[0]!;
    const unclaimed = (await db().select().from(enrollments).where(and(eq(enrollments.classroomId, seed.classroomId), eq(enrollments.email, "unclaimed@heig.test"))))[0]!;
    for (const seat of [staffSeat.id, unclaimed.id, randomUUID()]) {
      expect((await call("PUT", markUrl("evaluation", "X1", seat), teacher.headers, { kind: "absent" })).statusCode, seat).toBe(404);
    }
    const nowhere = await call("PUT", `${base()}/columns/evaluation/${randomUUID()}/marks/${seats[1]}`, teacher.headers, { kind: "absent" });
    expect(nowhere.statusCode).toBe(404);
  });

  it("materializes the stored column with its kind's defaults on the first write that names it", async () => {
    const stored = await db().select().from(gradebookColumns).where(eq(gradebookColumns.classroomId, seed.classroomId));
    const x1 = stored.find((c) => c.evaluationId === col["X1"])!;
    expect(x1).toMatchObject({ weight: 100, projectId: null });
    expect(stored.filter((c) => c.evaluationId === col["X1"])).toHaveLength(1);
  });

  it("drops a student who left the roster, and their marks with them", async () => {
    await call("PUT", markUrl("evaluation", "X1", seats[2]!), teacher.headers, { kind: "absent" });
    expect(await db().select().from(gradebookMarks).where(eq(gradebookMarks.enrollmentId, seats[2]!))).toHaveLength(1);
    const [leaver] = await db().select().from(enrollments).where(eq(enrollments.id, seats[2]!));
    await db().delete(enrollments).where(eq(enrollments.id, seats[2]!));
    expect((await staffTable()).rows.map((r) => r.enrollmentId)).not.toContain(seats[2]);
    expect(await db().select().from(gradebookMarks).where(eq(gradebookMarks.enrollmentId, seats[2]!))).toHaveLength(0);
    await db().insert(enrollments).values(leaver!);
  });
});

describe("the published mean and the archived classroom (F-GBOOK-05, F-GBOOK-06)", () => {
  it("publishes the mean and stops, audited, and answers the table", async () => {
    const on = await call("PATCH", base(), teacher.headers, { meanPublished: true });
    expect(on.statusCode, on.body).toBe(200);
    expect(GradebookStaff.parse(on.json()).meanPublished).toBe(true);
    // Again: nothing changes, nothing is audited again.
    await call("PATCH", base(), teacher.headers, { meanPublished: true });
    const off = GradebookStaff.parse((await call("PATCH", base(), teacher.headers, { meanPublished: false })).json());
    expect(off.meanPublished).toBe(false);
    const published = await db().select().from(auditLog).where(and(eq(auditLog.subjectId, seed.classroomId), eq(auditLog.action, "gradebook.mean_published")));
    const stopped = await db().select().from(auditLog).where(and(eq(auditLog.subjectId, seed.classroomId), eq(auditLog.action, "gradebook.mean_unpublished")));
    expect([published.length, stopped.length]).toEqual([1, 1]);
    expect((await call("PATCH", base(), teacher.headers, { meanPublished: "yes" })).statusCode).toBe(400);
  });

  it("is read-only once the classroom is archived: 409 classroom_archived, the table still read", async () => {
    await db().update(classrooms).set({ archivedAt: server.clock.now() }).where(eq(classrooms.id, seed.classroomId));
    try {
      const attempts = [
        call("PATCH", base(), teacher.headers, { meanPublished: true }),
        call("PATCH", colUrl("evaluation", "E1"), teacher.headers, { weight: 20 }),
        call("PUT", markUrl("evaluation", "X1", seats[1]!), teacher.headers, { kind: "absent" }),
        call("DELETE", markUrl("evaluation", "X1", seats[1]!), teacher.headers),
      ];
      for (const res of await Promise.all(attempts)) expect([res.statusCode, res.json().error]).toEqual([409, "classroom_archived"]);
      expect((await staffTable()).archived).toBe(true);
    } finally {
      await db().update(classrooms).set({ archivedAt: null }).where(eq(classrooms.id, seed.classroomId));
    }
  });
});

describe("the student's own cells (F-GBOOK-05, F-RES-04) and what must never reach them", () => {
  /** The cell a student reads for a column, by title. */
  const studentCell = (parsed: GradebookStudent, name: string) => parsed.cells[col[name]!];

  it("carries a student's released grades, the absence a1.0 derived, and nothing of a column that is not theirs yet", async () => {
    const s0 = (await studentRead(students[0]!.headers)).parsed;
    expect(studentCell(s0, "E1")).toEqual({ kind: "grade", grade: 5, points: 8, max: 10 });
    expect(studentCell(s0, "X1")).toMatchObject({ kind: "grade", grade: 5.5 });
    expect(studentCell(s0, "P1")).toMatchObject({ kind: "grade", grade: 5.5, points: 9, max: 10 });
    const s2 = (await studentRead(students[2]!.headers)).parsed;
    expect(studentCell(s2, "E1")).toEqual({ kind: "absent", grade: 1, points: null, max: null });
    const s1 = (await studentRead(students[1]!.headers)).parsed;
    expect(studentCell(s1, "X1")).toMatchObject({ kind: "empty", grade: null });
    expect(studentCell(s1, "P1")).toMatchObject({ kind: "empty", grade: null });
  });

  it("shows no grade of an evaluation released under the policy none, even over a staff mark", async () => {
    await call("PUT", markUrl("evaluation", "E4", seats[0]!), teacher.headers, { kind: "score", points: 2, max: 10, override: true });
    try {
      const { parsed, body } = await studentRead(students[0]!.headers);
      expect(studentCell(parsed, "E4")).toEqual({ kind: "withheld", grade: null, points: null, max: null });
      expect(body).not.toContain(`"grade":2`);
    } finally {
      await call("DELETE", markUrl("evaluation", "E4", seats[0]!), teacher.headers);
    }
  });

  it("shows no project column and no grade before the release", async () => {
    const { parsed } = await studentRead(students[0]!.headers);
    expect(parsed.columns.map((c) => c.activityId)).not.toContain(col["P2"]);
    expect(studentCell(parsed, "E3")).toMatchObject({ kind: "empty", grade: null });
  });

  it("shows a staff mark once its column is released, without the comment nor the points", async () => {
    await call("PUT", markUrl("evaluation", "X1", seats[1]!), teacher.headers, { kind: "absent", comment: SECRET });
    try {
      const { parsed, body } = await studentRead(students[1]!.headers);
      expect(studentCell(parsed, "X1")).toEqual({ kind: "absent", grade: 1, points: null, max: null });
      expect(body).not.toContain(SECRET);
    } finally {
      await call("DELETE", markUrl("evaluation", "X1", seats[1]!), teacher.headers);
    }
  });

  it("leaks no unreleased grade, no source, no comment, no other student, whoever the student caller is", async () => {
    // A mark on an unreleased column, with a comment and a grade of its own: staff only until the release.
    await call("PUT", markUrl("evaluation", "E3", seats[0]!), teacher.headers, { kind: "score", points: 1, max: 10, comment: SECRET, override: true });
    await call("PUT", markUrl("project", "P2", seats[1]!), teacher.headers, { kind: "score", points: 3, max: 10, comment: SECRET });
    try {
      const callers: [string, Headers][] = [
        ["student", students[0]!.headers],
        ["impersonation", await sessionOf(students[0]!.id, { kind: "impersonation", actorUserId: admin.id })],
      ];
      for (const [who, headers] of callers) {
        const { body, raw } = await studentRead(headers);
        // The unreleased: E3 (2.5, then the mark 1.5) and P2 (1.5, then the mark 2.5): none of those grades, nor the comment, anywhere.
        for (const forbidden of ['"grade":2.5', '"grade":1.5', SECRET, '"classMean"', '"source"', '"mark"', '"setBy"', '"comment"', '"hasGrade"', '"changedAfterRelease"', '"email"', '"enrollmentId"', '"teacherPoints"', '"review"', '"ci"']) {
          expect(body, `${who}: ${forbidden}`).not.toContain(forbidden);
        }
        // Nothing of the other students: their names, their e-mails, their cells.
        for (const other of await db().select().from(enrollments).where(eq(enrollments.classroomId, seed.classroomId))) {
          if (other.id !== seats[0]) {
            expect(body, `${who}: ${other.email}`).not.toContain(other.email);
          }
        }
        // The mean is not published: the key does not exist.
        expect("mean" in raw, who).toBe(false);
        // The weights are the teacher's, shown with the mean only (the counted flag is not: ADR-074, 2026-10-13).
        for (const column of raw["columns"] as Record<string, unknown>[]) expect(column).not.toHaveProperty("weight");
      }
    } finally {
      await call("DELETE", markUrl("evaluation", "E3", seats[0]!), teacher.headers);
      await call("DELETE", markUrl("project", "P2", seats[1]!), teacher.headers);
    }
  });

  it("tells the student whether each column counts, on the tab and the Grades page alike — the flag alone, no weight before the mean is published (#803)", async () => {
    /** The effective flag of E1, X1 and P1 on the tab and on the Grades page; no weight anywhere. */
    const flags = async () => {
      const { parsed, raw } = await studentRead(students[0]!.headers);
      for (const column of raw["columns"] as Record<string, unknown>[]) expect(column).not.toHaveProperty("weight");
      const tab = (name: string) => parsed.columns.find((c) => c.activityId === col[name])!.counts;
      const res = await call("GET", "/app/api/student/results", students[0]!.headers);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.body).not.toContain('"weight"');
      const rows = StudentGrades.parse(res.json()).flatMap((g) => g.rows);
      const page = (name: string) => rows.find((r) => (r.kind === "evaluation" ? r.evaluationId : r.projectId) === col[name])!.counts;
      return { E1: [tab("E1"), page("E1")], X1: [tab("X1"), page("X1")], P1: [tab("P1"), page("P1")] };
    };
    // The kinds' defaults: an exam and a project count, an exercise does not.
    expect(await flags()).toEqual({ E1: [true, true], X1: [false, false], P1: [true, true] });
    // The teacher includes the exercise and leaves the exam and the project out: their word wins, the weight stays theirs.
    await call("PATCH", colUrl("evaluation", "X1"), teacher.headers, { counts: true, weight: 30 });
    await call("PATCH", colUrl("evaluation", "E1"), teacher.headers, { counts: false });
    await call("PATCH", colUrl("project", "P1"), teacher.headers, { counts: false });
    try {
      expect(await flags()).toEqual({ E1: [false, false], X1: [true, true], P1: [false, false] });
    } finally {
      await call("PATCH", colUrl("evaluation", "X1"), teacher.headers, { counts: false, weight: 100 });
      await call("PATCH", colUrl("evaluation", "E1"), teacher.headers, { counts: true });
      await call("PATCH", colUrl("project", "P1"), teacher.headers, { counts: true });
    }
  });

  it("gives a teacher's staff seat its own cells exactly as a student's, and no seat the same shape with no cell (ADR-018, amended 2026-11-17)", async () => {
    // The seat took nothing: every column a student has, the released exams an absence derived, the rest empty or withheld.
    const own = await studentRead(seated.headers);
    expect(own.parsed.columns.map((c) => c.activityId)).toEqual((await studentRead(students[1]!.headers)).parsed.columns.map((c) => c.activityId));
    expect(studentCell(own.parsed, "E1")).toEqual({ kind: "absent", grade: 1, points: null, max: null });
    expect(studentCell(own.parsed, "X1")).toMatchObject({ kind: "empty", grade: null });
    expect(studentCell(own.parsed, "E4")).toMatchObject({ kind: "withheld", grade: null });
    expect(studentCell(own.parsed, "P1")).toMatchObject({ kind: "empty", grade: null });
    expect("mean" in own.raw).toBe(false);

    const none = await studentRead(teacher.headers);
    expect(none.parsed.columns).toEqual([]);
    expect(none.parsed.cells).toEqual({});
    expect("mean" in none.raw).toBe(false);
  });

  it("shows counting rows' relative weights on Grades only while the classroom mean is published (#1323)", async () => {
    const page = async () => {
      const response = await call("GET", "/app/api/student/results", students[0]!.headers);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.body).not.toContain('"mean"');
      return response;
    };
    await call("PATCH", colUrl("evaluation", "E1"), teacher.headers, { weight: 10 });
    await call("PATCH", colUrl("project", "P1"), teacher.headers, { weight: 0 });
    try {
      expect((await page()).body).not.toContain('"weight"');
      await call("PATCH", base(), teacher.headers, { meanPublished: true });
      const rows = StudentGrades.parse((await page()).json()).find((g) => g.classroom.id === seed.classroomId)!.rows;
      const row = (name: string) => rows.find((r) => (r.kind === "evaluation" ? r.evaluationId : r.projectId) === col[name])!;
      expect(row("E1")).toMatchObject({ weight: 10 });
      expect(row("E2")).toMatchObject({ weight: 100 });
      expect(row("P1")).toMatchObject({ weight: 0 });
      expect(row("X1")).not.toHaveProperty("weight");
    } finally {
      await call("PATCH", base(), teacher.headers, { meanPublished: false });
      await call("PATCH", colUrl("evaluation", "E1"), teacher.headers, { weight: 100 });
      await call("PATCH", colUrl("project", "P1"), teacher.headers, { weight: 100 });
    }
    expect((await page()).body).not.toContain('"weight"');
  });

  it("shows the mean only when the teacher publishes it, from the cells as displayed, with the weights then", async () => {
    await call("PATCH", base(), teacher.headers, { meanPublished: true });
    try {
      const s0 = (await studentRead(students[0]!.headers)).parsed;
      // s0 sees E1 5.0, E2 4.0, P1 5.5 (counted): E4 is withheld, so it is not in what they read.
      expect(s0.mean).toBe(gradebookMean([
        { weight: 100, counts: true, componentId: null, cell: { kind: "grade", grade: 5 } },
        { weight: 100, counts: true, componentId: null, cell: { kind: "grade", grade: 4 } },
        { weight: 100, counts: true, componentId: null, cell: { kind: "grade", grade: 5.5 } },
      ]));
      expect(s0.columns.find((c) => c.activityId === col["E1"])).toMatchObject({ weight: 100, counts: true });
      // The class means are the staff's: never in a student's payload, published mean or not.
      expect(JSON.stringify(s0)).not.toContain("classMean");
      expect(s0.columns.find((c) => c.activityId === col["X1"])).toMatchObject({ counts: false });
      // s1: E1 3.5, E2 absent (1.0): (3.5 + 1) / 2 = 2.25 -> 2.3.
      expect((await studentRead(students[1]!.headers)).parsed.mean).toBe(2.3);
    } finally {
      await call("PATCH", base(), teacher.headers, { meanPublished: false });
    }
    expect("mean" in (await studentRead(students[0]!.headers)).raw).toBe(false);
  });
});

describe("the CSV export (F-GBOOK-04, M5-03b)", () => {
  const csvUrl = () => `${base()}.csv`;
  const read = async () => {
    const res = await call("GET", csvUrl(), teacher.headers);
    expect(res.statusCode, res.body).toBe(200);
    return res;
  };
  /** The file's lines under the BOM: the header, the weights, a row per student, the class means. */
  const linesOf = async () => (await read()).payload.slice(1).trimEnd().split("\r\n");

  it("is the F-RES-02 format: a UTF-8 BOM, `;`, CRLF, an attachment", async () => {
    const res = await read();
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="[a-z0-9-]+\.csv"$/);
    expect(res.rawPayload.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(res.payload.endsWith("\r\n")).toBe(true);
  });

  it("has a row per claimed student, a column per gradebook column in order, and the mean", async () => {
    const table = await staffTable();
    const [header, , ...withClassMeans] = await linesOf();
    const rows = withClassMeans.slice(0, -1);
    expect(header!.split(";")).toEqual([
      "email",
      "last_name",
      "first_name",
      ...table.columns.map((c) => `${c.title}${c.released ? "" : " (unreleased)"}`),
      "mean",
    ]);
    expect(rows).toHaveLength(3);
    // Never the teacher's staff seat, nor the roster line nobody claimed.
    expect(rows.join("\n")).not.toContain("seated@heig.test");
    expect(rows.join("\n")).not.toContain("unclaimed@heig.test");
    for (const [i, row] of rows.entries()) {
      const fields = row.split(";");
      const source = table.rows[i]!;
      expect(fields.slice(0, 3)).toEqual([source.email, source.nom, source.prenom]);
      expect(fields).toHaveLength(3 + table.columns.length + 1);
      expect(fields.at(-1)).toBe(source.mean === null ? "" : source.mean.toFixed(1));
    }
  });

  it("writes a grade at one decimal, the absence `a1.0`, an empty cell empty", async () => {
    const table = await staffTable();
    const rows = (await linesOf()).slice(2);
    const at = (student: number, name: string) => {
      const index = table.columns.findIndex((c) => c.activityId === col[name]);
      const row = table.rows.findIndex((r) => r.enrollmentId === seats[student]);
      return rows[row]!.split(";")[3 + index];
    };
    expect(at(0, "E1")).toBe("5.0");
    expect(at(1, "E1")).toBe("3.5");
    // A derived absence.
    expect(at(2, "E1")).toBe("a1.0");
    expect(at(1, "E2")).toBe("a1.0");
    expect(at(1, "X1")).toBe("");
    // The unreleased column shows no grade of the activity.
    expect(at(0, "E3")).toBe("");
  });

  it("carries a staff absence mark as a1.0 too", async () => {
    const put = await call("PUT", markUrl("evaluation", "X1", seats[2]!), teacher.headers, { kind: "absent" });
    expect(put.statusCode, put.body).toBe(200);
    try {
      const table = await staffTable();
      const rows = (await linesOf()).slice(2);
      const index = 3 + table.columns.findIndex((c) => c.activityId === col["X1"]);
      expect(rows[table.rows.findIndex((r) => r.enrollmentId === seats[2])]!.split(";")[index]).toBe("a1.0");
    } finally {
      await call("DELETE", markUrl("evaluation", "X1", seats[2]!), teacher.headers);
    }
  });

  it("writes the weights under the header and the class means last (#545)", async () => {
    await call("PATCH", colUrl("evaluation", "E2"), teacher.headers, { weight: 40 });
    try {
      const table = await staffTable();
      const lines = await linesOf();
      const field = (line: string, name: string) => line.split(";")[3 + table.columns.findIndex((c) => c.activityId === col[name])];
      const weights = lines[1]!;
      expect(weights.split(";").slice(0, 3)).toEqual(["weight", "", ""]);
      expect([field(weights, "E1"), field(weights, "E2"), field(weights, "P1")]).toEqual(["100", "40", "100"]);
      // An exercise not counted carries no weight; nor does the mean.
      expect(field(weights, "X1")).toBe("");
      expect(weights.split(";").at(-1)).toBe("");

      const means = lines.at(-1)!;
      expect(means.split(";").slice(0, 3)).toEqual(["class_mean", "", ""]);
      expect([field(means, "E1"), field(means, "E2"), field(means, "X1"), field(means, "E3")]).toEqual(["3.2", "3.7", "5.5", ""]);
      expect(means.split(";").at(-1)).toBe(table.classMean!.toFixed(1));
    } finally {
      await call("PATCH", colUrl("evaluation", "E2"), teacher.headers, { weight: 100 });
    }
  });

  it("is a staff read: a teacher off the staff gets the 404, a student the teacher guard's 403, nobody 401", async () => {
    expect((await call("GET", csvUrl(), outsider.headers)).statusCode).toBe(404);
    expect((await call("GET", csvUrl(), students[0]!.headers)).statusCode).toBe(403);
    expect((await call("GET", csvUrl(), {})).statusCode).toBe(401);
  });
});

describe("who reaches the gradebook (invariant 6)", () => {
  it("answers a teacher off the staff with the 404 of a missing classroom, a student with the teacher guard's 403, an anonymous caller 401", async () => {
    for (const [headers, status] of [[outsider.headers, 404], [students[0]!.headers, 403]] as const) {
      expect((await call("GET", base(), headers)).statusCode).toBe(status);
      expect((await call("PATCH", base(), headers, { meanPublished: true })).statusCode).toBe(status);
      expect((await call("PUT", markUrl("evaluation", "X1", seats[1]!), headers, { kind: "absent" })).statusCode).toBe(status);
      expect((await call("DELETE", markUrl("evaluation", "X1", seats[1]!), headers)).statusCode).toBe(status);
    }
    expect((await call("GET", base(), {})).statusCode).toBe(401);
    // A teacher who is no student of the classroom reads nothing on the student's route.
    expect((await call("GET", `/app/api/student/classrooms/${seed.classroomId}/gradebook`, outsider.headers)).statusCode).toBe(404);
    expect((await call("GET", `/app/api/student/classrooms/${randomUUID()}/gradebook`, students[0]!.headers)).statusCode).toBe(404);
  });

  it("never serves a seb or a kiosk session, nor an impersonation session of a student outside the classroom", async () => {
    const seb = await sessionOf(students[0]!.id, { kind: "seb", evaluationId: col["E1"]! });
    expect((await call("GET", `/app/api/student/classrooms/${seed.classroomId}/gradebook`, seb)).statusCode).toBe(401);
    const station = await kioskStation(server.app);
    const kiosk = await sessionOf(students[0]!.id, { kind: "kiosk", evaluationId: col["E1"]!, deviceId: station.deviceId });
    expect((await call("GET", `/app/api/student/classrooms/${seed.classroomId}/gradebook`, { ...kiosk, cookie: `${kiosk.cookie}; ${station.cookie}` })).statusCode).toBe(401);
    const stranger = await server.signIn("student");
    const as = await sessionOf(stranger.id, { kind: "impersonation", actorUserId: admin.id });
    expect((await call("GET", `/app/api/student/classrooms/${seed.classroomId}/gradebook`, as)).statusCode).toBe(404);
  });

  it("refuses an impersonation session every write", async () => {
    const as = await sessionOf(students[0]!.id, { kind: "impersonation", actorUserId: admin.id });
    const res = await call("PUT", markUrl("evaluation", "X1", seats[1]!), as, { kind: "absent" });
    expect([403, 404]).toContain(res.statusCode);
  });
});

describe("an excused student (#969, ADR-074 amendment of 2026-10-29)", () => {
  const resultsUrl = () => `/app/api/evaluations/${col["E1"]}/results`;
  const resultsOf = async () => {
    const res = await call("GET", resultsUrl(), teacher.headers);
    expect(res.statusCode, res.body).toBe(200);
    return ResultsView.parse(res.json());
  };
  const excuse = (student: number, headers: Headers, body: object = {}) =>
    call("PUT", markUrl("evaluation", "E1", seats[student]!), headers, { kind: "excused", comment: SECRET, ...body });

  it("excuses a student over a real grade only with override and as an owner, like an absence over a grade", async () => {
    const assistant = await server.signIn("teacher");
    await db().insert(courseStaff).values({ courseId: seed.courseId, userId: assistant.id, role: "assistant" });
    try {
      expect((await excuse(0, teacher.headers)).json().error).toBe("grade_exists");
      const refused = await excuse(0, assistant.headers, { override: true });
      expect([refused.statusCode, refused.json().error]).toEqual([403, "owner_required"]);
      // Not released yet: open to every member, before the release (ADR-074).
      expect((await call("PUT", markUrl("evaluation", "E3", seats[0]!), assistant.headers, { kind: "excused", override: true })).statusCode).toBe(200);
      expect(cellOf(await staffTable(), 0, "E3")).toMatchObject({ kind: "excused", grade: null, source: "mark" });
      await call("DELETE", markUrl("evaluation", "E3", seats[0]!), teacher.headers);
    } finally {
      await db().delete(courseStaff).where(eq(courseStaff.userId, assistant.id));
    }
  });

  it("leaves the cell out of the student's mean and the column's class mean, named, and audits set and clear", async () => {
    const before = await staffTable();
    const done = await excuse(0, teacher.headers, { override: true });
    expect(done.statusCode, done.body).toBe(200);
    try {
      const table = GradebookStaff.parse(done.json());
      expect(cellOf(table, 0, "E1")).toMatchObject({ kind: "excused", grade: null, source: "mark", hasGrade: true, mark: { kind: "excused", comment: SECRET } });
      // s0 without E1: E2 4.0, E4 4.5, P1 5.5 -> 14 / 3 = 4.67.
      expect(rowOf(before, 0).mean).toBe(4.8);
      expect(rowOf(table, 0).mean).toBe(4.7);
      // E1 without s0: 3.5 and an absence 1.0 -> 2.25.
      expect(table.columns.find((c) => c.activityId === col["E1"])!.classMean).toBe(2.3);
    } finally {
      await call("DELETE", markUrl("evaluation", "E1", seats[0]!), teacher.headers);
    }
    const audited = (await db().select().from(auditLog).where(eq(auditLog.subjectId, seed.classroomId)))
      .filter((r) => (r.payload as { activityId?: string } | null)?.activityId === col["E1"])
      .map((r) => ({ action: r.action, payload: r.payload }));
    expect(audited).toEqual(
      expect.arrayContaining([
        { action: "gradebook.mark_set", payload: expect.objectContaining({ before: null, after: { kind: "excused", points: null, max: null, comment: SECRET }, override: true }) },
        { action: "gradebook.mark_cleared", payload: expect.objectContaining({ before: { kind: "excused", points: null, max: null, comment: SECRET }, after: null }) },
      ]),
    );
  });

  it("keeps the row on the results page, marked, out of the grade statistics and the CSV grade, in the success rates", async () => {
    const before = await resultsOf();
    await excuse(0, teacher.headers, { override: true });
    try {
      const view = await resultsOf();
      const row = view.rows.find((r) => r.userId === students[0]!.id)!;
      expect(row).toMatchObject({ enrollmentId: seats[0], excused: { comment: SECRET }, grade: 5 });
      expect(view.rows.filter((r) => r.excused === null && !r.staff)).toHaveLength(before.stats.count - 1);
      // E1 without s0: 3.5 and the absent student's 1.0.
      expect(view.stats).toMatchObject({ count: before.stats.count - 1, mean: 2.25, max: 3.5 });
      expect(view.stats.histogram.reduce((n, b) => n + b.count, 0)).toBe(before.stats.count - 1);
      // The per-item success rate keeps the excused attempt (owner, 2026-10-29, e).
      expect(view.items.map((i) => i.successRate)).toEqual(before.items.map((i) => i.successRate));

      // The results file: the points stay, the grade is an empty cell; the gradebook's: an empty cell.
      const lineOf = async (url: string) => {
        const res = await call("GET", url, teacher.headers);
        expect(res.statusCode, res.body).toBe(200);
        expect(res.payload).not.toContain(SECRET);
        return res.payload.split("\r\n").find((l) => l.startsWith(`${row.email};`))!.split(";");
      };
      const csv = await lineOf(`${resultsUrl()}.csv`);
      expect(csv.at(-1)).toBe("");
      expect(csv.at(-2)).not.toBe("");

      const book = await lineOf(`${base()}.csv`);
      const table = await staffTable();
      expect(book[3 + table.columns.findIndex((c) => c.activityId === col["E1"])]).toBe("");
    } finally {
      await call("DELETE", markUrl("evaluation", "E1", seats[0]!), teacher.headers);
    }
    expect((await resultsOf()).stats).toEqual(before.stats);
  });

  it("tells the student Excused on the Grades page and the Grades tab, never the comment, whoever the student caller is", async () => {
    await excuse(0, teacher.headers, { override: true });
    // Not released: the mark stays the staff's.
    await call("PUT", markUrl("evaluation", "E3", seats[0]!), teacher.headers, { kind: "excused", comment: SECRET, override: true });
    try {
      const callers: [string, Headers][] = [
        ["student", students[0]!.headers],
        ["impersonation", await sessionOf(students[0]!.id, { kind: "impersonation", actorUserId: admin.id })],
      ];
      for (const [who, headers] of callers) {
        const page = await call("GET", "/app/api/student/results", headers);
        expect(page.statusCode, page.body).toBe(200);
        const rows = evaluationRows(StudentGrades.parse(page.json()));
        // Counted in no mean, so never drawn with what counts toward the average.
        expect(rows.find((r) => r.evaluationId === col["E1"]), who).toMatchObject({ status: "excused", score: null, counts: false });
        expect(rows.find((r) => r.evaluationId === col["E3"])!.status, who).not.toBe("excused");
        expect(page.body, who).not.toContain(SECRET);

        const { parsed, body } = await studentRead(headers);
        expect(parsed.cells[col["E1"]!], who).toEqual({ kind: "excused", grade: null, points: null, max: null });
        expect(parsed.columns.find((c) => c.activityId === col["E1"])!.counts, who).toBe(false);
        expect(parsed.cells[col["E3"]!]!.kind, who).not.toBe("excused");
        expect(body, who).not.toContain(SECRET);
      }
      // The published mean leaves the excused column out, as the staff's does.
      await call("PATCH", base(), teacher.headers, { meanPublished: true });
      // s0 reads E2 4.0 and P1 5.5 (E4 is withheld, E1 excused).
      expect((await studentRead(students[0]!.headers)).parsed.mean).toBe(4.8);
    } finally {
      await call("PATCH", base(), teacher.headers, { meanPublished: false });
      await call("DELETE", markUrl("evaluation", "E1", seats[0]!), teacher.headers);
      await call("DELETE", markUrl("evaluation", "E3", seats[0]!), teacher.headers);
    }
  });

  it("gives way to a later score without a new override: a make-up grade replaces the excuse over a real grade", async () => {
    expect((await excuse(0, teacher.headers, { override: true })).statusCode).toBe(200);
    try {
      const res = await call("PUT", markUrl("evaluation", "E1", seats[0]!), teacher.headers, { kind: "score", points: 7, max: 10 });
      expect(res.statusCode, res.body).toBe(200);
      expect(cellOf(GradebookStaff.parse(res.json()), 0, "E1")).toMatchObject({ kind: "grade", source: "mark", hasGrade: true, mark: { kind: "score" } });
    } finally {
      await call("DELETE", markUrl("evaluation", "E1", seats[0]!), teacher.headers);
    }
  });
});

describe("the components of the mean (ADR-131)", () => {
  const compUrl = (courseId = seed.courseId) => `/app/api/courses/${courseId}/gradebook/components`;
  /** Component ids by name. */
  const part: Record<string, string> = {};
  let assistant: Signed;
  let roomB: string;
  let otherCourse: Seeded;
  let otherPart: string;
  let csvBefore: string;
  let tableBefore: GradebookStaff;

  const tableOf = async (classroomId: string) => {
    const res = await call("GET", `/app/api/classrooms/${classroomId}/gradebook`, teacher.headers);
    expect(res.statusCode, res.body).toBe(200);
    return GradebookStaff.parse(res.json());
  };
  const assign = (classroomId: string, kind: "evaluation" | "project", name: string, componentId: string | null, headers = teacher.headers) =>
    call("PATCH", `/app/api/classrooms/${classroomId}/gradebook/columns/${kind}/${col[name]}`, headers, { componentId });
  /** The owner creates a component (the clock moves on, so the creation order is the calls'). */
  const create = async (body: { name: string; weight?: number }, courseId = seed.courseId) => {
    server.clock.advance(1000);
    const res = await call("POST", compUrl(courseId), teacher.headers, body);
    expect(res.statusCode, res.body).toBe(201);
    const list = GradebookComponents.parse(res.json());
    const made = list.find((c) => c.name === body.name.trim())!;
    if (courseId === seed.courseId) part[made.name] = made.id;
    return { list, made };
  };
  const audited = async (action: "gradebook.component_created" | "gradebook.component_updated" | "gradebook.component_deleted") =>
    db().select().from(auditLog).where(and(eq(auditLog.action, action), eq(auditLog.subjectId, seed.courseId))).orderBy(auditLog.id);
  const csvLines = async () => {
    const res = await call("GET", `${base()}.csv`, teacher.headers);
    expect(res.statusCode, res.body).toBe(200);
    return res.payload.slice(1).trimEnd().split("\r\n");
  };

  beforeAll(async () => {
    csvBefore = (await call("GET", `${base()}.csv`, teacher.headers)).payload;
    tableBefore = await staffTable();
    assistant = await server.signIn("teacher");
    await db().insert(courseStaff).values({ courseId: seed.courseId, userId: assistant.id, role: "assistant" });
    // A second classroom of the course, where s1 sits two released exams: B1 8/10 -> 5.0, B2 4/10 -> 3.0.
    roomB = randomUUID();
    await db().insert(classrooms).values({ id: roomB, courseId: seed.courseId, name: "B", period: "2025-A" });
    await db().insert(enrollments).values({ id: randomUUID(), classroomId: roomB, nom: "Nom1", prenom: "Prenom1", email: "s1-b@heig.test", userId: students[1]!.id, claimedAt: new Date() });
    col["B1"] = await makeEvaluation("B1", "exam", "on_release", roomB);
    await play(col["B1"], [{ student: 1, points: 8 }], true);
    col["B2"] = await makeEvaluation("B2", "exam", "on_release", roomB);
    await play(col["B2"], [{ student: 1, points: 4 }], true);
    // Another course of the same teacher.
    otherCourse = await seedLive(db(), { teacherId: teacher.id, studentIds: [], questions: 0 });
  });

  afterAll(async () => {
    await db().delete(courseStaff).where(eq(courseStaff.userId, assistant.id));
  });

  it("lets every member read the course's components and only an owner write them; anyone off the staff gets the 404 of a missing course", async () => {
    expect(GradebookComponents.parse((await call("GET", compUrl(), teacher.headers)).json())).toEqual([]);
    expect((await call("GET", compUrl(), assistant.headers)).statusCode).toBe(200);
    expect((await call("GET", compUrl(), outsider.headers)).statusCode).toBe(404);
    expect((await call("GET", compUrl(), students[0]!.headers)).statusCode).toBe(403);
    // The role is checked before the body: a malformed one is the same 403.
    for (const body of [{ name: "Labo" }, { name: 42 }]) {
      const refused = await call("POST", compUrl(), assistant.headers, body);
      expect([refused.statusCode, refused.json().error]).toEqual([403, "owner_required"]);
    }
    expect((await call("POST", compUrl(), outsider.headers, { name: "Labo" })).statusCode).toBe(404);
    expect((await call("POST", compUrl(randomUUID()), teacher.headers, { name: "Labo" })).statusCode).toBe(404);
    // The route applies the schema (its boundaries are the contract's test).
    expect((await call("POST", compUrl(), teacher.headers, { name: "   " })).statusCode).toBe(400);

    // Weights no grade nor point of the world shares, so a search of a student's body for them means something.
    expect((await create({ name: "Labo", weight: 37 })).list).toEqual([{ id: part["Labo"], name: "Labo", weight: 37, inUse: false }]);
    const taken = await call("POST", compUrl(), teacher.headers, { name: " LABO " });
    expect([taken.statusCode, taken.json().error]).toEqual([409, "component_name_taken"]);
    expect((await create({ name: "  Cours ", weight: 63 })).list.map((c) => c.name)).toEqual(["Labo", "Cours"]);
    // 100 % by default; it will hold no column.
    expect((await create({ name: "Oral" })).made.weight).toBe(100);
    // Another course may use the same name.
    otherPart = (await create({ name: "Labo" }, otherCourse.courseId)).made.id;

    const created = await audited("gradebook.component_created");
    expect(created.map((r) => [r.subjectType, r.payload])).toEqual([
      ["course", { componentId: part["Labo"], name: "Labo", weight: 37 }],
      ["course", { componentId: part["Cours"], name: "Cours", weight: 63 }],
      ["course", { componentId: part["Oral"], name: "Oral", weight: 100 }],
    ]);
  });

  it("renames and re-weighs a component, the owner only, audited with before and after; nothing changed, nothing audited", async () => {
    const url = `${compUrl()}/${part["Cours"]}`;
    const refused = await call("PATCH", url, assistant.headers, { weight: 10 });
    expect([refused.statusCode, refused.json().error]).toEqual([403, "owner_required"]);
    expect((await call("PATCH", url, teacher.headers, { name: "labo" })).json().error).toBe("component_name_taken");
    expect((await call("PATCH", url, teacher.headers, {})).statusCode).toBe(400);
    // A missing component, and another course's, are the same 404.
    for (const id of [randomUUID(), otherPart]) {
      expect((await call("PATCH", `${compUrl()}/${id}`, teacher.headers, { weight: 10 })).statusCode).toBe(404);
    }
    const renamed = await call("PATCH", url, teacher.headers, { name: "Cours théorique", weight: 60 });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(GradebookComponents.parse(renamed.json()).find((c) => c.id === part["Cours"])).toMatchObject({ name: "Cours théorique", weight: 60 });
    // A case change of its own name is no clash.
    expect((await call("PATCH", url, teacher.headers, { name: "COURS" })).statusCode).toBe(200);
    await call("PATCH", url, teacher.headers, { name: "Cours", weight: 63 });
    await call("PATCH", url, teacher.headers, { weight: 63 });
    const updated = await audited("gradebook.component_updated");
    expect(updated.map((r) => r.payload)).toEqual([
      { componentId: part["Cours"], before: { name: "Cours", weight: 63 }, after: { name: "Cours théorique", weight: 60 } },
      { componentId: part["Cours"], before: { name: "Cours théorique", weight: 60 }, after: { name: "COURS", weight: 60 } },
      { componentId: part["Cours"], before: { name: "COURS", weight: 60 }, after: { name: "Cours", weight: 63 } },
    ]);
  });

  it("puts a column in a component of the classroom's course, any member, audited; another course's component is a 404", async () => {
    for (const id of [otherPart, randomUUID()]) {
      const res = await assign(seed.classroomId, "evaluation", "E1", id);
      expect([res.statusCode, res.json().error]).toEqual([404, "not_found"]);
    }
    expect((await assign(seed.classroomId, "evaluation", "E1", "labo")).statusCode).toBe(400);
    const res = await assign(seed.classroomId, "evaluation", "E1", part["Cours"]!, assistant.headers);
    expect(res.statusCode, res.body).toBe(200);
    expect(GradebookStaff.parse(res.json()).columns.find((c) => c.activityId === col["E1"])).toMatchObject({ componentId: part["Cours"], counts: true });
    for (const [kind, name, component] of [["project", "P1", "Cours"], ["evaluation", "E2", "Labo"], ["evaluation", "X1", "Labo"], ["evaluation", "E3", "Cours"]] as const) {
      expect((await assign(seed.classroomId, kind, name, part[component]!)).statusCode).toBe(200);
    }
    // The exercise X1 counts, in Labo; the unreleased exam E3 sits in Cours but does not count.
    expect((await call("PATCH", colUrl("evaluation", "X1"), teacher.headers, { counts: true })).statusCode).toBe(200);
    expect((await call("PATCH", colUrl("evaluation", "E3"), teacher.headers, { counts: false })).statusCode).toBe(200);
    const [last] = (await db().select().from(auditLog).where(and(eq(auditLog.action, "gradebook.column_updated"), eq(auditLog.subjectId, seed.classroomId))).orderBy(auditLog.id))
      .filter((r) => (r.payload as { activityId: string }).activityId === col["E1"])
      .slice(-1);
    expect(last!.payload).toMatchObject({ before: { componentId: null }, after: { componentId: part["Cours"], weight: 100, counts: true } });
  });

  it("makes the mean two-level, each component's rounded first; a counted column in no component counts in no mean", async () => {
    const table = await staffTable();
    expect(table.components.map(({ name, weight }) => [name, weight])).toEqual([["Labo", 37], ["Cours", 63], ["Oral", 100]]);
    // E4 still counts by its flag, but sits in no component: out of every mean.
    expect(table.columns.find((c) => c.activityId === col["E4"])).toMatchObject({ counts: true, componentId: null });
    // s0: Labo E2 4.0, X1 5.5 -> 4.75 -> 4.8; Cours E1 5.0, P1 5.5 -> 5.25 -> 5.3; Oral none -> (37·4.8 + 63·5.3) / 100 = 5.115.
    expect(rowOf(table, 0)).toMatchObject({ componentMeans: { [part["Labo"]!]: 4.8, [part["Cours"]!]: 5.3, [part["Oral"]!]: null }, mean: 5.1 });
    // s1: Labo E2 absent 1.0 (X1 empty); Cours E1 3.5 (P1 empty) -> (37·1.0 + 63·3.5) / 100 = 2.575.
    expect(rowOf(table, 1)).toMatchObject({ componentMeans: { [part["Labo"]!]: 1, [part["Cours"]!]: 3.5 }, mean: 2.6 });
    // s2: Labo E2 6.0; Cours E1 absent 1.0 -> (37·6.0 + 63·1.0) / 100 = 2.85, half up.
    expect(rowOf(table, 2).mean).toBe(2.9);
    // The class means of the components, staff only: Labo (4.8 + 1.0 + 6.0) / 3 = 3.93, Cours (5.3 + 3.5 + 1.0) / 3 = 3.27.
    expect(table.components.map((c) => c.classMean)).toEqual([3.9, 3.3, null]);
    expect(table.classMean).toBe(3.5);
  });

  it("keeps a component at 0 % in view and out of the overall mean, and reads a weight live, in an archived classroom too", async () => {
    const weigh = (name: string, weight: number) => call("PATCH", `${compUrl()}/${part[name]}`, teacher.headers, { weight });
    await weigh("Labo", 0);
    expect(rowOf(await staffTable(), 0)).toMatchObject({ componentMeans: { [part["Labo"]!]: 4.8 }, mean: 5.3 });
    await weigh("Cours", 0);
    expect(rowOf(await staffTable(), 0).mean).toBeNull();
    await weigh("Labo", 37);
    await weigh("Cours", 63);

    // Classroom B: B1 in Cours, B2 counted but in no component yet: out of the mean, as anywhere in the course.
    expect((await assign(roomB, "evaluation", "B1", part["Cours"]!)).statusCode).toBe(200);
    expect((await tableOf(roomB)).rows[0]).toMatchObject({ mean: 5, componentMeans: { [part["Cours"]!]: 5, [part["Labo"]!]: null } });
    expect((await assign(roomB, "evaluation", "B2", part["Labo"]!)).statusCode).toBe(200);
    await db().update(classrooms).set({ archivedAt: server.clock.now() }).where(eq(classrooms.id, roomB));
    try {
      // (37·3.0 + 63·5.0) / 100 = 4.26.
      expect((await tableOf(roomB)).rows[0]!.mean).toBe(4.3);
      // No freeze (ADR-131 §6): the course's weight moves the archived classroom's means. (100·3.0 + 63·5.0) / 163 = 3.77.
      await weigh("Labo", 100);
      expect((await tableOf(roomB)).rows[0]!.mean).toBe(3.8);
      // Its own columns stay read-only: none can move to another component there.
      const refused = await assign(roomB, "evaluation", "B2", null);
      expect([refused.statusCode, refused.json().error]).toEqual([409, "classroom_archived"]);
    } finally {
      await weigh("Labo", 37);
      await db().update(classrooms).set({ archivedAt: null }).where(eq(classrooms.id, roomB));
    }
  });

  /**
   * The values the mean unpublished keeps from every student response: the components' weights, s0's means of them
   * and overall, the components' class means and the class's — none of them a grade or points s0 is shown. Anchored as a
   * JSON number (`":37,` or `":37}`), so neither a UUID nor a time of day can match.
   */
  const WITHHELD = [37, 63, 4.8, 5.3, 5.1, 3.9, 3.3, 3.5];
  const leaks = (body: string) => WITHHELD.filter((value) => new RegExp(`":${String(value).replace(".", "\\.")}[,}]`).test(body));

  it("tells the student the component of each column that counts, never a weight nor a mean unpublished, on the tab and the Grades page alike", async () => {
    const callers: [string, Headers][] = [
      ["student", students[0]!.headers],
      ["impersonation", await sessionOf(students[0]!.id, { kind: "impersonation", actorUserId: admin.id })],
    ];
    for (const [who, headers] of callers) {
      const { parsed, body } = await studentRead(headers);
      const tab = (name: string) => {
        const column = parsed.columns.find((c) => c.activityId === col[name])!;
        return [column.counts, column.componentId];
      };
      // Oral holds none of the student's columns: not listed.
      expect(parsed.components, who).toEqual([{ id: part["Labo"], name: "Labo" }, { id: part["Cours"], name: "Cours" }]);
      for (const forbidden of ['"weight"', '"mean"', '"classMean"', '"componentMeans"', '"inUse"']) expect(body, `${who}: ${forbidden}`).not.toContain(forbidden);
      expect(leaks(body), who).toEqual([]);

      const res = await call("GET", "/app/api/student/results", headers);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.body, who).not.toContain('"weight"');
      expect(leaks(res.body), who).toEqual([]);
      const rows = StudentGrades.parse(res.json()).flatMap((g) => g.rows);
      const page = (name: string) => {
        const row = rows.find((r) => (r.kind === "evaluation" ? r.evaluationId : r.projectId) === col[name])!;
        return [row.counts, row.component];
      };
      // The two readers agree: E4 counts by its flag but sits in no component, E3 is in Cours but does not count.
      expect({ E1: tab("E1"), E3: tab("E3"), E4: tab("E4"), P1: tab("P1"), X1: tab("X1") }, who).toEqual({
        E1: [true, part["Cours"]],
        E3: [false, null],
        E4: [false, null],
        P1: [true, part["Cours"]],
        X1: [true, part["Labo"]],
      });
      expect({ E1: page("E1"), E3: page("E3"), E4: page("E4"), P1: page("P1"), X1: page("X1") }, who).toEqual({
        E1: [true, "Cours"],
        E3: [false, null],
        E4: [false, null],
        P1: [true, "Cours"],
        X1: [true, "Labo"],
      });
    }
    // A teacher in the student view: on their staff seat, their own columns' components as a student's (ADR-018,
    // amended 2026-11-17); with no seat, the same shape, empty. Nothing withheld either way.
    for (const [headers, components] of [
      [seated.headers, [{ id: part["Labo"], name: "Labo" }, { id: part["Cours"], name: "Cours" }]],
      [teacher.headers, []],
    ] as const) {
      const { parsed, body } = await studentRead(headers);
      expect(parsed.components).toEqual(components);
      for (const forbidden of ['"weight"', '"mean"', '"classMean"', '"componentMeans"']) expect(body).not.toContain(forbidden);
      expect(leaks(body)).toEqual([]);
      const page = await call("GET", "/app/api/student/results", headers);
      expect(page.statusCode, page.body).toBe(200);
      expect(leaks(page.body)).toEqual([]);
    }
  });

  it("gives the components' weights and the student's own means of them with the published mean only, never a class mean", async () => {
    await call("PATCH", base(), teacher.headers, { meanPublished: true });
    try {
      const { parsed, body } = await studentRead(students[0]!.headers);
      // s0 reads E2 4.0, X1 5.5 (Labo) and E1 5.0, P1 5.5 (Cours); E4 is withheld, and in no component.
      expect(parsed.components).toEqual([
        { id: part["Labo"], name: "Labo", weight: 37, mean: 4.8 },
        { id: part["Cours"], name: "Cours", weight: 63, mean: 5.3 },
      ]);
      expect(parsed.mean).toBe(5.1);
      // The search the unpublished case runs finds them now: it would see a leak.
      expect(leaks(body)).toEqual([37, 63, 4.8, 5.3, 5.1]);
      expect(body).not.toContain("classMean");
    } finally {
      await call("PATCH", base(), teacher.headers, { meanPublished: false });
    }
  });

  it("writes a column per component before the mean, a component line, their weights and their class means in the CSV", async () => {
    const table = await staffTable();
    const [header, component, weight, ...rest] = await csvLines();
    const classMeans = rest.at(-1)!;
    const field = (line: string, name: string) => line.split(";")[3 + table.columns.findIndex((c) => c.activityId === col[name])];
    expect(header!.split(";").slice(-4)).toEqual(["Labo", "Cours", "Oral", "mean"]);
    expect(component!.split(";").slice(0, 3)).toEqual(["component", "", ""]);
    expect([field(component!, "E1"), field(component!, "E3"), field(component!, "E4"), field(component!, "P1"), field(component!, "X1")]).toEqual([
      "Cours",
      "Cours",
      "",
      "Cours",
      "Labo",
    ]);
    expect(component!.split(";").slice(-4)).toEqual(["", "", "", ""]);
    // A counted column in no component, like one that does not count, carries no weight.
    expect([field(weight!, "E1"), field(weight!, "E3"), field(weight!, "E4"), field(weight!, "X1")]).toEqual(["100", "", "", "100"]);
    expect(weight!.split(";").slice(-4)).toEqual(["37", "63", "100", ""]);
    const s0 = rest.find((l) => l.startsWith(`${rowOf(table, 0).email};`))!;
    expect(s0.split(";").slice(-4)).toEqual(["4.8", "5.3", "", "5.1"]);
    expect(classMeans.split(";").slice(-4)).toEqual(["3.9", "3.3", "", "3.5"]);
  });

  it("hints the course's staff and the students of every classroom of the course on a component's write, never a classroom's topic", async () => {
    const topics: string[] = [];
    const unsubscribe = subscribe((m) => {
      if (m.kind === "hint") topics.push(...m.topics);
    });
    try {
      expect((await call("PATCH", `${compUrl()}/${part["Oral"]}`, teacher.headers, { weight: 90 })).statusCode).toBe(200);
      for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
    } finally {
      unsubscribe();
    }
    expect(topics).toEqual(expect.arrayContaining([`course:${seed.courseId}`, `user:${students[0]!.id}`, `user:${students[1]!.id}`]));
    expect(topics.filter((t) => t.startsWith("classroom:"))).toEqual([]);
  });

  it("deletes a component no column is in, the owner only; refuses one in use (409 component_in_use), audited", async () => {
    const refused = await call("DELETE", `${compUrl()}/${part["Oral"]}`, assistant.headers);
    expect([refused.statusCode, refused.json().error]).toEqual([403, "owner_required"]);
    const inUse = await call("DELETE", `${compUrl()}/${part["Labo"]}`, teacher.headers);
    expect([inUse.statusCode, inUse.json().error]).toEqual([409, "component_in_use"]);
    expect(GradebookComponents.parse((await call("GET", compUrl(), assistant.headers)).json()).map((c) => [c.name, c.inUse])).toEqual([
      ["Labo", true],
      ["Cours", true],
      ["Oral", false],
    ]);
    const done = await call("DELETE", `${compUrl()}/${part["Oral"]}`, teacher.headers);
    expect(done.statusCode, done.body).toBe(200);
    expect(GradebookComponents.parse(done.json()).map((c) => c.name)).toEqual(["Labo", "Cours"]);
    expect((await call("DELETE", `${compUrl()}/${part["Oral"]}`, teacher.headers)).statusCode).toBe(404);
    expect((await audited("gradebook.component_deleted")).map((r) => r.payload)).toEqual([{ componentId: part["Oral"], name: "Oral", weight: 90 }]);
  });

  it("deletes a course whose columns are in its components: the cascade takes both tables", async () => {
    const columnId = randomUUID();
    await db().insert(gradebookColumns).values({
      id: columnId,
      classroomId: otherCourse.classroomId,
      evaluationId: otherCourse.evaluationId,
      counts: true,
      componentId: otherPart,
      updatedAt: new Date(),
    });
    await db().delete(courses).where(eq(courses.id, otherCourse.courseId));
    expect(await db().select().from(gradebookComponents).where(eq(gradebookComponents.courseId, otherCourse.courseId))).toEqual([]);
    expect(await db().select().from(gradebookColumns).where(eq(gradebookColumns.id, columnId))).toEqual([]);
  });

  it("is the one-level gradebook again once the course has no component: the same table and the same file, byte for byte", async () => {
    for (const [room, kind, name] of [
      [seed.classroomId, "evaluation", "E1"],
      [seed.classroomId, "evaluation", "E2"],
      [seed.classroomId, "evaluation", "E3"],
      [seed.classroomId, "project", "P1"],
      [seed.classroomId, "evaluation", "X1"],
      [roomB, "evaluation", "B1"],
      [roomB, "evaluation", "B2"],
    ] as const) {
      expect((await assign(room, kind, name, null)).statusCode).toBe(200);
    }
    await call("PATCH", colUrl("evaluation", "X1"), teacher.headers, { counts: false });
    await call("PATCH", colUrl("evaluation", "E3"), teacher.headers, { counts: true });
    for (const name of ["Labo", "Cours"]) expect((await call("DELETE", `${compUrl()}/${part[name]}`, teacher.headers)).statusCode).toBe(200);
    expect((await call("GET", `${base()}.csv`, teacher.headers)).payload).toBe(csvBefore);
    const after = await staffTable();
    expect(after.components).toEqual([]);
    expect(after.rows.map((r) => [r.mean, r.componentMeans])).toEqual(tableBefore.rows.map((r) => [r.mean, {}]));
    expect((await studentRead(students[0]!.headers)).parsed.components).toEqual([]);
  });
});
