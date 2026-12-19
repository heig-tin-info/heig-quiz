/**
 * The teacher's grading screen of a project graded by criteria (ADR-106
 * §7, §8; L-02e) on a server built with Quiz's App against the fake
 * GitHub, the rows written directly or through the one writer, as the
 * passes leave them:
 *
 * - the screen's payload, a rationale carried as the text it is;
 * - a teacher's points: a `manual` row still proposed, within the
 *   criterion's range, after the definitive freeze; audited;
 * - Validate and *Validate the rest*: refused while a teacher-only
 *   criterion has no row, naming the repositories and criteria; audited;
 * - the `criteria` final-score source, empty until validated (the final
 *   score falls through), released like any other source;
 * - the release refused while a live student repository is not validated,
 *   a staff test repository excepted;
 * - through the MCP server (ADR-022, addendum of 2026-11-10): a token reads
 *   the screen and proposes a criterion's points, audited as `api_key`; a
 *   reading token writes nothing, the help assistant's token reaches none
 *   of it, and validation stays the portal's;
 * - staff only: an outsider gets the 404 of a missing project. The writes'
 *   course-role refusal (`403`) cannot be exercised here: every member of
 *   a course's staff is an owner or an assistant, and either may grade.
 */
import { randomUUID } from "node:crypto";

import { and, eq, ne } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import {
  type ApiTokenCreated,
  PointsOutOfRange,
  ProjectDetail,
  ProjectGradingRepo,
  ProjectGradingView,
  ProjectValidated,
} from "@quiz/contracts";
import { commitIdentityRationale } from "@quiz/domain";
import { parseCriteria } from "@quiz/domain/criteriaParse";

import {
  auditLog,
  courseStaff,
  enrollments,
  githubAccounts,
  gradeDispatches,
  projectCiResults,
  projectCriteria,
  projectCriterionGrades,
  projectEvidence,
  projectGradeRuns,
  projectGroupMembers,
  projectGroups,
  projectRepos,
  projects,
  users,
} from "../../db/schema.js";
import { mintAssistToken } from "../../auth/tokens.js";
import { ApiError, injectedApi } from "../mcp/service.js";
import { resetLiveStateCache } from "../../github/metrics.js";
import { orgsRoute } from "../../github/testing.js";
import { seedLive } from "../../test/live.js";
import { repoGradesRow } from "../../test/project.js";
import { writeCriterionGrades } from "./criterionGrades.js";
import { newOrg, server, teacher, useProjectWorld, type Headers } from "../../test/projectWorld.js";

const CRITERIA = `schema_version: 2
grading:
  context: "Labo"
  sources: []
criteria:
  rendu:
    all-tests-passed: {description: Tests, awarded_points: 0, max_points: 10}
  rapport:
    style: {description: Style, awarded_points: 0, max_points: 4, prompt: "Well written?"}
    crash: {description: Crash penalty, awarded_points: 0, max_points: -2, prompt: "Does it crash?"}
    extra: {description: Extra mile, awarded_points: 0, bonus_points: 1, prompt: "Beyond the lab?"}
  git:
    commits: {description: Who committed the work, awarded_points: 0, max_points: 2}
`;
const MACHINE = ["rendu.all-tests-passed", "rapport.style", "rapport.crash", "rapport.extra"];
const XSS = "<script>alert(1)</script>";

const NOW = "2026-10-10T08:00:00.000Z";
const DEADLINE = "2026-10-09T22:00:00.000Z";
const FROZEN_AT = "2026-10-09T22:30:00.000Z";
const at = (iso: string) => new Date(iso);

let nextRepo = 61_000;

const call = (method: "GET" | "POST" | "PUT", url: string, headers: Headers = teacher.headers, payload?: object) =>
  server.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });

interface World {
  projectId: string;
  classroomId: string;
  courseId: string;
  students: { id: string; headers: Headers }[];
}

/** A locked project graded by criteria, past its deadline, with its snapshot; no repository yet. */
async function world(students = 2): Promise<World> {
  const db = server.app.db;
  const people = await Promise.all(Array.from({ length: students }, () => server.signIn("student")));
  const seeded = await seedLive(db, { teacherId: teacher.id, studentIds: people.map((s) => s.id), questions: 0 });
  const { n, orgId } = await newOrg("corg");
  const projectId = randomUUID();
  await db.insert(projects).values({
    id: projectId,
    classroomId: seeded.classroomId,
    orgId,
    name: "Lab",
    slug: `lab-${n}`,
    state: "locked",
    startAt: at("2026-10-01T08:00:00Z"),
    deadlineAt: at(DEADLINE),
    deadlineAppliedAt: at(DEADLINE),
    sourceRepoId: n,
    sourceFullName: `corg-${n}/starter`,
    distributionRepoId: n + 1,
    distributionFullName: `corg-${n}/lab-squashed`,
    branches: ["main"],
    protectedFiles: [],
    gradingMode: "criteria",
    gradingScale: { kind: "linear", rounding: "nearest" },
    createdBy: teacher.id,
  });
  const parsed = parseCriteria(CRITERIA, { version: 2 });
  if (!parsed.ok) throw new Error("the fixture does not parse");
  await db.insert(projectCriteria).values({ projectId, fileSha: "f", sourceSha: "s", criteria: parsed.criteria, loadedAt: new Date() });
  return { projectId, classroomId: seeded.classroomId, courseId: seeded.courseId, students: people };
}

/** The repository of `userId`, provisioned and frozen for good unless `patch` says otherwise. */
async function repoOf(w: World, userId: string, patch: Partial<typeof projectRepos.$inferInsert> = {}): Promise<string> {
  const id = randomUUID();
  const n = nextRepo++;
  await server.app.db.insert(projectRepos).values({
    id,
    projectId: w.projectId,
    userId,
    githubRepoId: n,
    fullName: `corg/lab-${n}`,
    defaultBranch: "main",
    provisionStatus: "ok",
    acceptedAt: at("2026-10-01T09:00:00Z"),
    invitationStatus: "accepted",
    rulesetId: n,
    deadlineAppliedAt: at(DEADLINE),
    frozenAt: at(FROZEN_AT),
    ...patch,
  });
  return id;
}

/** The machine's proposals of a pass: tests 8/10, style 3/4 with a rationale, no crash, the bonus. */
async function proposals(repoId: string) {
  const pass = randomUUID();
  const auto = { source: "auto" as const, state: "proposed" as const, passId: pass };
  const llm = { source: "llm" as const, state: "proposed" as const, passId: pass };
  await writeCriterionGrades(
    server.app.db,
    repoId,
    [
      { criterionId: "rendu.all-tests-passed", points: 8, max: 10, ...auto },
      { criterionId: "rapport.style", points: 3, max: 4, rationale: XSS, ...llm },
      { criterionId: "rapport.crash", points: 0, max: -2, rationale: "No crash.", ...llm },
      { criterionId: "rapport.extra", points: 1, max: 0, rationale: "A test of its own.", ...llm },
    ],
    at(FROZEN_AT),
  );
}

/** A scored CI run 6/10, frozen: what the final score falls through to. */
async function frozenRun(repoId: string) {
  const id = randomUUID();
  await server.app.db.insert(projectGradeRuns).values({
    id,
    repoId,
    workflowRunId: Math.floor(Math.random() * 1e9),
    headBranch: "main",
    headSha: "a".repeat(40),
    conclusion: "success",
    points: 6,
    max: 10,
    parseStatus: "ok",
    completedAt: at("2026-10-09T20:00:00Z"),
  });
  await server.app.db.update(projectRepos).set({ frozenGradeRunId: id }).where(eq(projectRepos.id, repoId));
}

const gradingUrl = (w: World) => `/app/api/projects/${w.projectId}/grading`;
const criterionUrl = (w: World, repo: string, criterion: string) => `/app/api/projects/${w.projectId}/repos/${repo}/criteria/${criterion}`;
const validateUrl = (w: World, repo: string) => `/app/api/projects/${w.projectId}/repos/${repo}/validate`;

async function grading(w: World): Promise<ProjectGradingView> {
  const res = await call("GET", gradingUrl(w));
  expect(res.statusCode, res.body).toBe(200);
  return ProjectGradingView.parse(res.json());
}
async function detail(w: World): Promise<ProjectDetail> {
  const res = await call("GET", `/app/api/projects/${w.projectId}`);
  expect(res.statusCode, res.body).toBe(200);
  return ProjectDetail.parse(res.json());
}
const repoView = (d: ProjectDetail, repoId: string) => d.rows.find((r) => r.repo?.id === repoId)!.repo!;
const standing = (repoId: string) =>
  server.app.db
    .select()
    .from(projectCriterionGrades)
    .where(and(eq(projectCriterionGrades.repoId, repoId), ne(projectCriterionGrades.state, "superseded")));
const auditOf = (subjectId: string, action: string) =>
  server.app.db.select().from(auditLog).where(and(eq(auditLog.subjectId, subjectId), eq(auditLog.action, action)));
/** The teacher-only criterion written by a teacher, 0 included. */
const commits = (w: World, repo: string, points = 0) => call("PUT", criterionUrl(w, repo, "git.commits"), teacher.headers, { points });

useProjectWorld({ routes: [orgsRoute(() => [])], repos: false });

beforeEach(() => {
  server.clock.set(NOW);
  resetLiveStateCache();
});

describe("the grading screen's payload (ADR-106 §8)", () => {
  it("lists the criteria with their kind and every live student repository with its table, a rationale as plain text", async () => {
    const w = await world();
    const [a, b] = w.students;
    const graded = await repoOf(w, a!.id);
    await proposals(graded);
    const open = await repoOf(w, b!.id, { frozenAt: null, deadlineAppliedAt: null });
    // A staff seat's test repository (ADR-077) and a deleted one are not graded.
    const staffer = await server.signIn("teacher");
    await server.app.db.insert(enrollments).values({ id: randomUUID(), classroomId: w.classroomId, nom: "T", prenom: "T", email: `t-${randomUUID()}@heig.test`, userId: staffer.id, staff: true });
    await repoOf(w, staffer.id);
    await repoOf(w, (await server.signIn("student")).id, { deletedAt: at(NOW) });

    const view = await grading(w);
    expect(view.repos[0]!.table.map((r) => r.criterionId)).toEqual([...MACHINE, "git.commits"]);
    expect(view.repos.map((r) => r.id).sort()).toEqual([graded, open].sort());
    const entry = view.repos.find((r) => r.id === graded)!;
    expect(entry).toMatchObject({ frozen: true, total: null, evidence: null, validation: { validated: false, missing: ["git.commits"], proposed: MACHINE } });
    expect(entry.table.find((r) => r.criterionId === "rapport.style")).toMatchObject({ points: 3, state: "proposed", source: "llm", rationale: XSS });
    expect(view.repos.find((r) => r.id === open)).toMatchObject({ frozen: false, validation: { missing: [...MACHINE, "git.commits"] } });
  });

  it("is refused off the criteria mode, and to an outsider as a missing project", async () => {
    const w = await world(1);
    const stranger = await server.signIn("teacher");
    expect((await call("GET", gradingUrl(w), stranger.headers)).statusCode).toBe(404);
    expect((await call("GET", gradingUrl(w), w.students[0]!.headers)).statusCode).toBe(404);
    await server.app.db.update(projects).set({ gradingMode: "auto" }).where(eq(projects.id, w.projectId));
    const off = await call("GET", gradingUrl(w));
    expect([off.statusCode, off.json().error]).toEqual([409, "not_criteria"]);
  });
});

describe("a criterion's CI log (ADR-119 §8)", () => {
  it("marks a row its CI pass logged, reads the log of that pass only, and forgets it once a teacher replaces the row", async () => {
    const w = await world(1);
    const repo = await repoOf(w, w.students[0]!.id);
    const db = server.app.db;
    const pass = async (results: Record<string, { score: string; log?: string }>) => {
      const id = randomUUID();
      await db.insert(gradeDispatches).values({ id, repoId: repo, trigger: "regrade", sha: "a".repeat(40), nonce: randomUUID(), closedAt: at(NOW) });
      await db.insert(projectCiResults).values({ passId: id, workflowRunId: Math.floor(Math.random() * 1e9), results: { criteria: results }, createdAt: at(NOW) });
      return id;
    };
    const older = await pass({ "rendu.all-tests-passed": { score: "3/10", log: "Log-of-an-older-pass" } });
    const current = await pass({ "rendu.all-tests-passed": { score: "8/10", log: "Log-current <b>8</b>" }, "rapport.style": { score: "1/1", log: "Forged" } });
    await writeCriterionGrades(db, repo, [{ criterionId: "rendu.all-tests-passed", points: 3, max: 10, source: "auto", state: "proposed", passId: older }], at(FROZEN_AT));
    await writeCriterionGrades(db, repo, [
      { criterionId: "rendu.all-tests-passed", points: 8, max: 10, source: "auto", state: "proposed", rationale: "8/10", passId: current },
      { criterionId: "rapport.style", points: 3, max: 4, source: "llm", state: "proposed", passId: current },
    ], at(NOW));

    const logUrl = (criterion: string) => `/app/api/projects/${w.projectId}/repos/${repo}/criteria/${criterion}/ci-log`;
    const res = await call("GET", gradingUrl(w));
    expect(res.body).not.toMatch(/Log-|Forged/);
    const rows = Object.fromEntries(ProjectGradingView.parse(res.json()).repos[0]!.table.map((r) => [r.criterionId, r]));
    expect([rows["rendu.all-tests-passed"]!.ciLog, rows["rapport.style"]!.ciLog, rows["git.commits"]!.ciLog]).toEqual([true, undefined, undefined]);
    expect((await call("GET", logUrl("rendu.all-tests-passed"))).json()).toEqual({ log: "Log-current <b>8</b>" });
    // A row no CI pass set has no log, whatever a results file says of it.
    expect((await call("GET", logUrl("rapport.style"))).json()).toEqual({ log: null });
    expect((await call("GET", logUrl("nope.none"))).statusCode).toBe(404);

    // A teacher's row replaces the pass's: no log any more.
    expect((await call("PUT", criterionUrl(w, repo, "rendu.all-tests-passed"), teacher.headers, { points: 9 })).statusCode).toBe(200);
    expect((await grading(w)).repos[0]!.table.find((r) => r.criterionId === "rendu.all-tests-passed")!.ciLog).toBeUndefined();
    expect((await call("GET", logUrl("rendu.all-tests-passed"))).json()).toEqual({ log: null });
  });
});

describe("a teacher's points (PUT …/criteria/:criterionId)", () => {
  it("writes a manual row, still proposed, within the criterion's range, after the freeze; audited", async () => {
    const w = await world(1);
    const repo = await repoOf(w, w.students[0]!.id);
    await proposals(repo);

    const unknown = await call("PUT", criterionUrl(w, repo, "nope"), teacher.headers, { points: 1 });
    expect(unknown.statusCode).toBe(404);
    const RANGE = { "rapport.style": [0, 4], "rapport.crash": [-2, 0], "rapport.extra": [0, 1] } as const;
    for (const [criterion, points] of [["rapport.style", 5], ["rapport.style", -1], ["rapport.crash", 1], ["rapport.crash", -3], ["rapport.extra", 2]] as const) {
      const res = await call("PUT", criterionUrl(w, repo, criterion), teacher.headers, { points });
      expect(res.statusCode, `${criterion} ${points}`).toBe(422);
      // The body names the range, which the field says.
      const [min, max] = RANGE[criterion];
      expect(PointsOutOfRange.parse(res.json())).toMatchObject({ error: "points_out_of_range", min, max });
    }

    const res = await call("PUT", criterionUrl(w, repo, "rapport.style"), teacher.headers, { points: 2.5 });
    expect(res.statusCode, res.body).toBe(200);
    const entry = ProjectGradingRepo.parse(res.json());
    // A teacher's edit is not a validation; none given, the rationale it replaces stays.
    expect(entry.table.find((r) => r.criterionId === "rapport.style")).toMatchObject({ points: 2.5, state: "proposed", source: "manual", rationale: XSS });
    expect((await call("PUT", criterionUrl(w, repo, "rapport.crash"), teacher.headers, { points: -2, rationale: "It crashes.\u0000" })).statusCode).toBe(200);
    const rows = await standing(repo);
    // The one writer stores a rationale's NUL (a teacher's, a model's, a token's) as U+FFFD, which the database accepts.
    expect(rows.find((r) => r.criterionId === "rapport.crash")).toMatchObject({ points: -2, source: "manual", state: "proposed", rationale: "It crashes.\uFFFD", createdBy: teacher.id });
    expect((await auditOf(repo, "project_repo.criterion_graded")).map((e) => e.payload)).toEqual([
      { projectId: w.projectId, criterionId: "rapport.style", points: 2.5, before: 3 },
      { projectId: w.projectId, criterionId: "rapport.crash", points: -2, before: 0 },
    ]);
  });

  it("waits for the definitive freeze, is refused off the mode, open to an assistant and nobody outside", async () => {
    const w = await world(1);
    const repo = await repoOf(w, w.students[0]!.id, { frozenAt: null });
    const early = await commits(w, repo);
    expect([early.statusCode, early.json().error]).toEqual([409, "not_frozen"]);
    await server.app.db.update(projectRepos).set({ frozenAt: at(FROZEN_AT) }).where(eq(projectRepos.id, repo));

    const stranger = await server.signIn("teacher");
    expect((await call("PUT", criterionUrl(w, repo, "git.commits"), stranger.headers, { points: 1 })).statusCode).toBe(404);
    expect((await call("POST", validateUrl(w, repo), stranger.headers)).statusCode).toBe(404);
    expect((await call("POST", `/app/api/projects/${w.projectId}/validate`, stranger.headers)).statusCode).toBe(404);
    expect((await call("PUT", criterionUrl(w, repo, "git.commits"), w.students[0]!.headers, { points: 1 })).statusCode).toBe(404);
    expect(await standing(repo)).toEqual([]);

    const assistant = await server.signIn("teacher");
    await server.app.db.insert(courseStaff).values({ courseId: w.courseId, userId: assistant.id, role: "assistant" });
    expect((await call("PUT", criterionUrl(w, repo, "git.commits"), assistant.headers, { points: 1 })).statusCode).toBe(200);

    await server.app.db.update(projects).set({ gradingMode: "auto" }).where(eq(projects.id, w.projectId));
    const off = await commits(w, repo);
    expect([off.statusCode, off.json().error]).toEqual([409, "not_criteria"]);
  });
});

describe("Validate (ADR-106 §8)", () => {
  it("is refused while a teacher-only criterion has no row, then validates every proposal; the criteria score follows", async () => {
    const w = await world(1);
    const repo = await repoOf(w, w.students[0]!.id);
    await proposals(repo);
    await frozenRun(repo);

    const refused = await call("POST", validateUrl(w, repo));
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json()).toMatchObject({ error: "criteria_incomplete", repos: [{ repoId: repo, missing: ["git.commits"] }] });
    expect((await standing(repo)).every((r) => r.state === "proposed")).toBe(true);
    // Not validated: no criteria score — the final score falls through to the frozen run, never 0.
    expect(repoView(await detail(w), repo).scores.final).toMatchObject({ source: "ci", points: 6, max: 10 });
    expect((await detail(w)).primaryAction).toBe("grade");

    expect((await commits(w, repo, 0)).statusCode).toBe(200);
    const res = await call("POST", validateUrl(w, repo));
    expect(res.statusCode, res.body).toBe(200);
    expect(ProjectGradingRepo.parse(res.json())).toMatchObject({ validation: { validated: true, missing: [], proposed: [] }, total: { points: 12, max: 16 } });
    const rows = await standing(repo);
    expect(rows.map((r) => r.state)).toEqual(Array(5).fill("validated"));
    expect(rows.find((r) => r.criterionId === "rapport.style")).toMatchObject({ source: "llm", points: 3, rationale: XSS });
    expect((await auditOf(repo, "project_repo.validated")).map((e) => e.payload)).toEqual([{ projectId: w.projectId, criteria: 5, bulk: false }]);
    // 8 + 3 + 0 + 0 out of 16, the bonus on top: 12.
    const d = await detail(w);
    expect(repoView(d, repo).scores.final).toMatchObject({ source: "criteria", points: 12, max: 16 });
    expect(d.primaryAction).toBe("release");

    // Again: nothing more to validate, nothing audited.
    expect((await call("POST", validateUrl(w, repo))).statusCode).toBe(200);
    expect(await auditOf(repo, "project_repo.validated")).toHaveLength(1);
    // A teacher's later edit puts the repository back to validate: the score falls through again.
    expect((await commits(w, repo, 2)).statusCode).toBe(200);
    expect(repoView(await detail(w), repo).scores.final).toMatchObject({ source: "ci" });
  });
});

describe("the release gate and Validate the rest (ADR-106 §8, F-PROJ-26)", () => {
  it("refuses the release while a live repository is not validated; the bulk validation names what is missing, then lets it pass", async () => {
    const w = await world(2);
    const [a, b] = w.students;
    const first = await repoOf(w, a!.id);
    const second = await repoOf(w, b!.id);
    await proposals(first);
    await proposals(second);
    // A staff seat's test repository, never validated, holds nothing back (ADR-077).
    const staffer = await server.signIn("teacher");
    await server.app.db.insert(enrollments).values({ id: randomUUID(), classroomId: w.classroomId, nom: "T", prenom: "T", email: `t-${randomUUID()}@heig.test`, userId: staffer.id, staff: true });
    const test = await repoOf(w, staffer.id);

    const blocked = await call("POST", `/app/api/projects/${w.projectId}/release`);
    expect(blocked.statusCode, blocked.body).toBe(409);
    expect(blocked.json().error).toBe("not_validated");
    expect([...blocked.json().repos].sort()).toEqual([first, second].sort());

    const bulkUrl = `/app/api/projects/${w.projectId}/validate`;
    const incomplete = await call("POST", bulkUrl);
    expect(incomplete.statusCode, incomplete.body).toBe(409);
    expect(incomplete.json().error).toBe("criteria_incomplete");
    expect(incomplete.json().repos).toEqual(expect.arrayContaining([{ repoId: first, missing: ["git.commits"] }, { repoId: second, missing: ["git.commits"] }]));
    expect(incomplete.json().repos).toHaveLength(2);
    expect(await auditOf(first, "project_repo.validated")).toEqual([]);
    // Refused as a whole: the first repository, complete itself, validated nothing either.
    await commits(w, first, 2);
    expect((await call("POST", bulkUrl)).statusCode).toBe(409);
    expect((await standing(first)).some((r) => r.state === "validated")).toBe(false);

    await commits(w, first, 2);
    await commits(w, second, 1);
    const bulk = await call("POST", bulkUrl);
    expect(bulk.statusCode, bulk.body).toBe(202);
    expect(ProjectValidated.parse(bulk.json())).toEqual({ validated: 2, inProgress: 0 });
    expect((await auditOf(second, "project_repo.validated")).map((e) => e.payload)).toEqual([{ projectId: w.projectId, criteria: 5, bulk: true }]);
    expect(await standing(test)).toEqual([]);

    const released = await call("POST", `/app/api/projects/${w.projectId}/release`);
    expect(released.statusCode, released.body).toBe(200);
    // The released snapshot stores the criteria total like any other source.
    const row = await repoGradesRow(server.app.db, first);
    expect([row!.releasedPoints, row!.releasedMax]).toEqual([14, 16]);
  });

  it("answers not_frozen when no repository is frozen for good, and leaves an auto project's release alone", async () => {
    const w = await world(1);
    await repoOf(w, w.students[0]!.id, { frozenAt: null });
    const none = await call("POST", `/app/api/projects/${w.projectId}/validate`);
    expect([none.statusCode, none.json().error]).toEqual([409, "not_frozen"]);

    const auto = await world(1);
    const repo = await repoOf(auto, auto.students[0]!.id);
    await frozenRun(repo);
    await server.app.db.update(projects).set({ gradingMode: "auto" }).where(eq(projects.id, auto.projectId));
    expect((await call("POST", `/app/api/projects/${auto.projectId}/release`)).statusCode).toBe(200);
  });
});

describe("grading through the MCP server (ADR-022, addendum of 2026-11-10)", () => {
  const tokenFor = async (scope: "quiz" | "quiz:read" | "api") => {
    const res = await call("POST", "/app/api/me/tokens", teacher.headers, { name: "mcp", scope });
    return (res.json() as ApiTokenCreated).token;
  };
  let rpcId = 0;
  const tool = async (token: string, name: string, args: object) => {
    const res = await server.app.inject({
      method: "POST",
      url: "/app/api/mcp",
      headers: { authorization: `Bearer ${token}` },
      payload: { jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } },
    });
    const { result } = res.json() as { result: { isError: boolean; content: { text: string }[] } };
    return { isError: result.isError, data: JSON.parse(result.content[0]!.text) };
  };

  it("reads the screen and proposes a criterion's points as the token's owner, audited as api_key", async () => {
    const w = await world(1);
    const repo = await repoOf(w, w.students[0]!.id);
    await proposals(repo);
    const token = await tokenFor("quiz");

    const read = await tool(token, "get_project_grading", { projectId: w.projectId });
    expect(read.isError, JSON.stringify(read.data)).toBe(false);
    expect(read.data.repos.map((r: { id: string }) => r.id)).toEqual([repo]);
    expect(read.data.url).toContain(`/projects/${w.projectId}`);
    const one = await tool(token, "get_project_grading", { projectId: w.projectId, repoId: repo });
    expect(one.data).toMatchObject({ id: repo, validation: { missing: ["git.commits"] } });

    const graded = await tool(token, "grade_criterion", {
      projectId: w.projectId,
      repoId: repo,
      criterionId: "git.commits",
      points: 1.5,
      rationale: "Des commits réguliers.",
    });
    expect(graded.isError, JSON.stringify(graded.data)).toBe(false);
    expect(graded.data.validation).toMatchObject({ validated: false, missing: [] });
    expect((await standing(repo)).find((r) => r.criterionId === "git.commits")).toMatchObject({
      points: 1.5,
      source: "manual",
      state: "proposed",
      rationale: "Des commits réguliers.",
      createdBy: teacher.id,
    });
    const [audit] = await auditOf(repo, "project_repo.criterion_graded");
    expect(audit).toMatchObject({ actorUserId: teacher.id, actorType: "api_key" });

    // A range refusal comes back as the route's.
    const out = await tool(token, "grade_criterion", { projectId: w.projectId, repoId: repo, criterionId: "rapport.style", points: 9 });
    expect(out).toMatchObject({ isError: true });
    expect(JSON.stringify(out.data)).toContain("points_out_of_range");
  });

  it("writes nothing with a reading token; validation, the release and the assistant's token stay out", async () => {
    const w = await world(1);
    const repo = await repoOf(w, w.students[0]!.id);
    await proposals(repo);

    const reader = await tokenFor("quiz:read");
    expect((await tool(reader, "get_project_grading", { projectId: w.projectId })).isError).toBe(false);
    const write = await tool(reader, "grade_criterion", { projectId: w.projectId, repoId: repo, criterionId: "git.commits", points: 1 });
    expect(write.isError).toBe(true);

    // A full API token, the only personal token that reaches these routes at all (ADR-113).
    const bearer = { authorization: `Bearer ${await tokenFor("api")}` };
    for (const [method, url] of [
      ["POST", validateUrl(w, repo)],
      ["POST", `/app/api/projects/${w.projectId}/validate`],
      ["POST", `/app/api/projects/${w.projectId}/release`],
      ["GET", `/app/api/projects/${w.projectId}`],
    ] as const) {
      expect((await call(method, url, bearer)).statusCode, `${method} ${url}`).toBe(404);
    }
    const assist = await mintAssistToken(server.app.db, teacher.id, server.app.clock.now());
    const helper = injectedApi(server.app, `Bearer ${assist.token}`, "http://web.test");
    for (const attempt of [
      () => helper.get(`/projects/${w.projectId}/grading`),
      () => helper.put(`/projects/${w.projectId}/repos/${repo}/criteria/git.commits`, { points: 1 }),
    ]) {
      const error = await attempt().then(() => null, (e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(404);
    }
    expect((await standing(repo)).map((r) => r.criterionId).sort()).toEqual([...MACHINE].sort());
  });

  describe("under the students' handles (ADR-022 §C, addendum of 2026-11-29)", () => {
    /** A git author the student set, spelled nowhere on the roster nor on GitHub. */
    const NICKNAME = { name: "Zeph Q", email: "zq-dev@example.test" };

    /**
     * Four seats with names of their own, each with a GitHub login: the
     * first two share a group's repository with the fourth, who is leaving
     * it; the third holds one alone, its GitHub name carrying its login, its
     * identity criterion naming its commit author (the third) and a
     * teacher's rationale naming the first; an outsider (no seat) holds a
     * fourth repository.
     */
    async function namedWorld() {
      const w = await world(4);
      const db = server.app.db;
      const seats = await db.select().from(enrollments).where(eq(enrollments.classroomId, w.classroomId));
      const people = w.students.map((student, i) => ({
        userId: student.id,
        enrollmentId: seats.find((s) => s.userId === student.id)!.id,
        given: ["Zephyrine", "Ombeline", "Clothilde", "Eudoxie"][i]!,
        family: ["Quaglietti", "Vercingetti", "Brossardel", "Montfaucher"][i]!,
        email: `zq${i}-${w.projectId.slice(0, 6)}@ecole.test`,
        account: `zq${i}acct-${w.projectId.slice(0, 6)}@ecole.test`,
        login: `octo-quag${i}-${w.projectId.slice(0, 6)}`,
      }));
      for (const [i, p] of people.entries()) {
        await db.update(users).set({ givenName: p.given, familyName: p.family, email: p.account }).where(eq(users.id, p.userId));
        await db.update(enrollments).set({ prenom: p.given, nom: p.family, email: p.email }).where(eq(enrollments.id, p.enrollmentId));
        await db.insert(githubAccounts).values({ userId: p.userId, githubUserId: 900_000_000 + Math.floor(Math.random() * 1e8) + i, login: p.login });
      }
      const groupId = randomUUID();
      await db.insert(projectGroups).values({ id: groupId, projectId: w.projectId, name: "Les Quagliettis", slug: `g-${groupId.slice(0, 6)}`, position: 0 });
      for (const p of [people[0]!, people[1]!, people[3]!]) {
        await db.insert(projectGroupMembers).values({
          id: randomUUID(),
          projectId: w.projectId,
          groupId,
          enrollmentId: p.enrollmentId,
          departingAt: p === people[3] ? new Date() : null,
        });
      }
      const group = await repoOf(w, people[0]!.userId, { groupId, fullName: `corg/lab-${people[0]!.login}-${people[1]!.login}` });
      const alone = await repoOf(w, people[2]!.userId, { fullName: `corg/lab-${people[2]!.login}` });
      const outsider = await server.signIn("student");
      const away = await repoOf(w, outsider.id);
      for (const repo of [group, alone, away]) await proposals(repo);
      // The identity criterion's commits: the roster's spelling, and an author the student set in git, on no roster.
      const third = people[2]!;
      const commits = [
        { sha: "c".repeat(40), name: `${third.given} ${third.family}`, email: third.email, subject: "Add the parser and its tests" },
        { sha: "d".repeat(40), name: NICKNAME.name, email: NICKNAME.email, subject: "Fix the lexer on empty input" },
      ];
      await db.insert(projectEvidence).values({ id: randomUUID(), repoId: alone, targetSha: "c".repeat(40), status: "ok", commits, createdAt: at(FROZEN_AT) });
      await writeCriterionGrades(
        db,
        alone,
        [
          {
            criterionId: "git.commits",
            points: 2,
            max: 2,
            source: "auto",
            state: "proposed",
            passId: randomUUID(),
            rationale: commitIdentityRationale(commits),
          },
        ],
        at(FROZEN_AT),
      );
      const named = await call("PUT", criterionUrl(w, alone, "rapport.style"), teacher.headers, {
        points: 3,
        rationale: `Bien écrit, mieux que ${people[0]!.given} ${people[0]!.family}.`,
      });
      expect(named.statusCode, named.body).toBe(200);
      return { w, people, group, alone, away, outsider };
    }

    /** What the class insights page shows for each seat: its handle, by enrollment id. */
    async function insightsHandles(classroomId: string): Promise<Map<string, string>> {
      const res = await call("GET", `/app/api/classrooms/${classroomId}/insights`);
      expect(res.statusCode, res.body).toBe(200);
      return new Map((res.json() as { students: { enrollmentId: string; handle: string }[] }).students.map((s) => [s.enrollmentId, s.handle]));
    }

    /** Every identity a payload must not carry: the seats', the repositories' GitHub names, the group's name, the outsider's id. */
    async function identities(w: World, people: Awaited<ReturnType<typeof namedWorld>>["people"], outsiderId: string): Promise<string[]> {
      const lines = await server.app.db.select({ fullName: projectRepos.fullName }).from(projectRepos).where(eq(projectRepos.projectId, w.projectId));
      return [
        ...people.flatMap((p) => [p.given, p.family, p.email, p.account, p.login, p.userId, p.enrollmentId]),
        ...lines.flatMap((l) => (l.fullName ? [l.fullName, l.fullName.split("/")[1]!] : [])),
        "Les Quagliettis",
        NICKNAME.name,
        NICKNAME.email,
        outsiderId,
        "github.com",
      ];
    }

    it("names each repository by its students' handles, the insights page's, and no name, address, login nor GitHub name leaves", async () => {
      const { w, people, group, alone, away, outsider } = await namedWorld();
      const handles = await insightsHandles(w.classroomId);
      const code = (i: number) => handles.get(people[i]!.enrollmentId)!;
      const reader = await tokenFor("quiz:read");

      const read = await tool(reader, "get_project_grading", { projectId: w.projectId });
      expect(read.isError, JSON.stringify(read.data)).toBe(false);
      const labels = Object.fromEntries(read.data.repos.map((r: { id: string; label: string }) => [r.id, r.label]));
      // The leaving member is in no label.
      expect(labels).toEqual({
        [group]: [code(0), code(1)].sort().join(", "),
        [alone]: code(2),
        [away]: "[student]",
      });
      const order = read.data.repos.map((r: { label: string }) => r.label);
      expect(order).toEqual([...order].sort((a: string, b: string) => a.localeCompare(b, "fr")));
      const own = read.data.repos.find((r: { id: string }) => r.id === alone);
      expect(own).toMatchObject({ group: false, url: expect.stringContaining(`/projects/${w.projectId}/repos/${alone}`) });
      // The identity criterion and the teacher's rationale keep their facts, the names masked.
      const rationale = (id: string) => own.table.find((r: { criterionId: string }) => r.criterionId === id).rationale as string;
      expect(rationale("git.commits")).toMatch(/^2 commits · (\[student\] ?)+ <\*\*\*@ecole\.test>, \[student\] <\*\*\*@example\.test> · messages: 2 descriptive/);
      expect(rationale("rapport.style")).toMatch(/^Bien écrit, mieux que (\[student\] ?)+\.$/);
      const one = await tool(reader, "get_project_grading", { projectId: w.projectId, repoId: alone });
      expect(one.data).toMatchObject({ id: alone, group: false, label: code(2) });
      expect(one.data.table.find((r: { criterionId: string }) => r.criterionId === "git.commits").rationale).toBe(rationale("git.commits"));

      const forbidden = await identities(w, people, outsider.id);
      for (const text of [JSON.stringify(read.data), JSON.stringify(one.data)]) {
        for (const value of forbidden) expect(text, value).not.toContain(value);
      }
    });

    it("leaves the staff's reads named, for the portal and an api token, and refuses them to an MCP token", async () => {
      const { w, people, alone } = await namedWorld();
      const staff = await grading(w);
      expect(staff.repos.map((r) => r.label)).toEqual(expect.arrayContaining(["Les Quagliettis", `${people[2]!.family} ${people[2]!.given}`]));
      const api = { authorization: `Bearer ${await tokenFor("api")}` };
      expect((await call("GET", gradingUrl(w), api)).json().repos.map((r: { label: string }) => r.label)).toContain("Les Quagliettis");
      const helper = injectedApi(server.app, `Bearer ${await tokenFor("quiz")}`, "http://web.test");
      for (const path of [`/projects/${w.projectId}/grading`, `/projects/${w.projectId}/repos/${alone}/criteria`]) {
        const error = await helper.get(path).then(() => null, (e: unknown) => e);
        expect([(error as ApiError).status, ((error as ApiError).body as { error: string }).error], path).toEqual([403, "insufficient_scope"]);
      }
    });

    it("proposes a criterion's points on a repository taken from the masked list, and answers it masked", async () => {
      const { w, people, group, outsider } = await namedWorld();
      const token = await tokenFor("quiz");
      const listed = await tool(token, "get_project_grading", { projectId: w.projectId });
      const target = listed.data.repos.find((r: { group: boolean }) => r.group).id;
      expect(target).toBe(group);

      const graded = await tool(token, "grade_criterion", { projectId: w.projectId, repoId: target, criterionId: "git.commits", points: 2 });
      expect(graded.isError, JSON.stringify(graded.data)).toBe(false);
      expect(graded.data).toMatchObject({ id: group, label: listed.data.repos.find((r: { id: string }) => r.id === group).label });
      expect(graded.data.validation).toMatchObject({ missing: [] });
      expect((await standing(group)).find((r) => r.criterionId === "git.commits")).toMatchObject({ points: 2, source: "manual" });
      const text = JSON.stringify(graded.data);
      for (const value of await identities(w, people, outsider.id)) expect(text, value).not.toContain(value);
    });
  });
});
