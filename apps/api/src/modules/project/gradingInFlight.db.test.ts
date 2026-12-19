/**
 * A repository's machine correction in progress (#1145, ADR-132 §5): a
 * Regrade's CI pass not back yet, or its review once settled, replaces the
 * machine's rows — validated ones included — when it comes back, so the
 * validation waits for it. On a server built with Quiz's App against the
 * fake GitHub, the passes and rows written directly, as the CI leaves
 * them, the review run for real:
 *
 * - the grading screen reports `inFlight`: `ci` while the pass is open,
 *   `review` once settled, none once the review job ran (`reviewed_at`,
 *   written on its every exit) — the bounds are the domain's tests;
 * - Validate is refused `409 grading_in_progress` while a repository with
 *   something to validate is in progress, nothing written nor audited, and
 *   stays idempotent on a validated one under a Regrade;
 * - *Validate the rest* leaves such a repository out and counts it, the
 *   count the screen's confirmation shows.
 */
import { randomUUID } from "node:crypto";

import { and, eq, ne } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { ProjectGradingRepo, ProjectGradingView, ProjectValidated } from "@quiz/contracts";
import { parseCriteria } from "@quiz/domain/criteriaParse";

import { loadConfig } from "../../config.js";
import { auditLog, gradeDispatches, projectCriteria, projectCriterionGrades, projectRepos, projects } from "../../db/schema.js";
import { resetLiveStateCache } from "../../github/metrics.js";
import { orgsRoute } from "../../github/testing.js";
import { seedLive } from "../../test/live.js";
import { writeCriterionGrades } from "./criterionGrades.js";
import { runReview } from "./reviewPass.js";
import { APP_ENV, newOrg, server, teacher, useProjectWorld } from "../../test/projectWorld.js";

const config = loadConfig({ NODE_ENV: "test", ...APP_ENV, JOBS_DISABLED: "1" });

const CI_CRITERIA = `schema_version: 3
criteria:
  code:
    tests: {description: Tests, max_points: 10, command: [make, test]}
  rapport:
    style: {description: Style, max_points: 4, prompt: Is the code readable?}
`;
const NOW = "2026-12-10T08:00:00.000Z";
const DEADLINE = "2026-12-09T22:00:00.000Z";
const FROZEN_AT = "2026-12-09T22:30:00.000Z";
const at = (iso: string) => new Date(iso);
const later = (ms: number) => new Date(at(NOW).getTime() + ms);

let nextRepo = 71_000;

const call = (method: "GET" | "POST", url: string) => server.app.inject({ method, url, headers: teacher.headers });

interface World {
  projectId: string;
  students: string[];
}

/** A locked project graded by criteria past its deadline, its snapshot schema 3; no repository yet. */
async function world(students = 2): Promise<World> {
  const db = server.app.db;
  const people = await Promise.all(Array.from({ length: students }, () => server.signIn("student")));
  const seeded = await seedLive(db, { teacherId: teacher.id, studentIds: people.map((s) => s.id), questions: 0 });
  const { n, orgId } = await newOrg("iforg");
  const projectId = randomUUID();
  await db.insert(projects).values({
    id: projectId,
    classroomId: seeded.classroomId,
    orgId,
    name: "Lab",
    slug: `lab-${n}`,
    state: "locked",
    startAt: at("2026-12-01T08:00:00Z"),
    deadlineAt: at(DEADLINE),
    deadlineAppliedAt: at(DEADLINE),
    sourceRepoId: n,
    sourceFullName: `iforg-${n}/starter`,
    distributionRepoId: n + 1,
    distributionFullName: `iforg-${n}/lab-squashed`,
    branches: ["main"],
    protectedFiles: [],
    gradingMode: "criteria",
    gradingScale: { kind: "linear", rounding: "nearest" },
    createdBy: teacher.id,
  });
  const parsed = parseCriteria(CI_CRITERIA, { version: 3 });
  if (!parsed.ok) throw new Error("the fixture does not parse");
  await db.insert(projectCriteria).values({ projectId, fileSha: "f", sourceSha: "s", criteria: parsed.criteria, loadedAt: new Date() });
  return { projectId, students: people.map((p) => p.id) };
}

/** The repository of `userId`, provisioned and frozen for good. */
async function repoOf(w: World, userId: string): Promise<string> {
  const id = randomUUID();
  const n = nextRepo++;
  await server.app.db.insert(projectRepos).values({
    id,
    projectId: w.projectId,
    userId,
    githubRepoId: n,
    fullName: `iforg/lab-${n}`,
    defaultBranch: "main",
    provisionStatus: "ok",
    acceptedAt: at("2026-12-01T09:00:00Z"),
    invitationStatus: "accepted",
    rulesetId: n,
    deadlineAppliedAt: at(DEADLINE),
    frozenAt: at(FROZEN_AT),
  });
  return id;
}

/** A CI pass of the repository (a `grade_dispatches` row with its nonce), claimed at `createdAt`. */
async function pass(repoId: string, over: Partial<typeof gradeDispatches.$inferInsert> = {}): Promise<string> {
  const id = randomUUID();
  await server.app.db.insert(gradeDispatches).values({
    id,
    repoId,
    trigger: "regrade",
    sha: "a".repeat(40),
    nonce: randomUUID().replaceAll("-", ""),
    createdAt: at(NOW),
    dispatchedAt: at(NOW),
    ...over,
  });
  return id;
}

/** What a pass writes: the tests' `auto` row and the style's `llm` row, proposed, or `only` one of them. */
async function rows(repoId: string, passId: string, only?: "auto" | "llm") {
  const all = [
    { criterionId: "code.tests", points: 8, max: 10, source: "auto" as const, state: "proposed" as const, passId },
    { criterionId: "rapport.style", points: 3, max: 4, source: "llm" as const, state: "proposed" as const, passId, rationale: "Readable." },
  ];
  await writeCriterionGrades(server.app.db, repoId, only ? all.filter((r) => r.source === only) : all, at(FROZEN_AT));
}

/** The final pass, settled and reviewed: every criterion proposed. */
async function graded(repoId: string): Promise<string> {
  const final = await pass(repoId, { trigger: "deadline", createdAt: at(FROZEN_AT), dispatchedAt: at(FROZEN_AT), closedAt: at(FROZEN_AT), reviewedAt: at(FROZEN_AT) });
  await rows(repoId, final);
  return final;
}

const grading = async (w: World): Promise<ProjectGradingView> => {
  const res = await call("GET", `/app/api/projects/${w.projectId}/grading`);
  expect(res.statusCode, res.body).toBe(200);
  return ProjectGradingView.parse(res.json());
};
const inFlight = async (w: World, repoId: string) => (await grading(w)).repos.find((r) => r.id === repoId)!.inFlight;
const validateUrl = (w: World, repoId: string) => `/app/api/projects/${w.projectId}/repos/${repoId}/validate`;
const bulkUrl = (w: World) => `/app/api/projects/${w.projectId}/validate`;
const standing = (repoId: string) =>
  server.app.db
    .select()
    .from(projectCriterionGrades)
    .where(and(eq(projectCriterionGrades.repoId, repoId), ne(projectCriterionGrades.state, "superseded")));
const validations = (repoId: string) =>
  server.app.db.select().from(auditLog).where(and(eq(auditLog.subjectId, repoId), eq(auditLog.action, "project_repo.validated")));

useProjectWorld({ routes: [orgsRoute(() => [])], repos: false });

beforeEach(() => {
  server.clock.set(NOW);
  resetLiveStateCache();
});

describe("the grading screen's state (#1145)", () => {
  it("reports the CI's pass while it is open, then its review once settled, then nothing once the review job ran", async () => {
    const w = await world();
    const repo = await repoOf(w, w.students[0]!);
    await graded(repo);
    expect(await inFlight(w, repo)).toBeNull();

    // A Regrade claimed: its CI is out.
    const regrade = await pass(repo);
    expect(await inFlight(w, repo)).toBe("ci");
    // Settled: the automatic row written, the review queued.
    await server.app.db.update(gradeDispatches).set({ closedAt: later(60_000) }).where(eq(gradeDispatches.id, regrade));
    await rows(repo, regrade, "auto");
    expect(await inFlight(w, repo)).toBe("review");
    // The review job, here with no model configured: a 0-point proposal, and the pass reviewed on its way out.
    await runReview(server.app, config, { repoId: repo, passId: regrade }).catch(() => 0);
    const [row] = await server.app.db.select().from(gradeDispatches).where(eq(gradeDispatches.id, regrade));
    expect(row!.reviewedAt).not.toBeNull();
    expect(await inFlight(w, repo)).toBeNull();
  });

  it("marks the pass reviewed when the review has nothing to ask", async () => {
    const w = await world();
    const repo = await repoOf(w, w.students[0]!);
    await graded(repo);
    const regrade = await pass(repo, { closedAt: later(60_000) });
    // A teacher's points hold the one llm criterion: the job returns before any call.
    await writeCriterionGrades(server.app.db, repo, [{ criterionId: "rapport.style", points: 4, max: 4, source: "manual", state: "proposed", passId: null }], at(NOW));
    expect(await inFlight(w, repo)).toBe("review");
    expect(await runReview(server.app, config, { repoId: repo, passId: regrade })).toBe(0);
    expect(await inFlight(w, repo)).toBeNull();
  });
});

describe("Validate while the correction is in progress (#1145)", () => {
  it("refuses one repository's validation, writing and auditing nothing, then validates it once the pass is back", async () => {
    const w = await world();
    const repo = await repoOf(w, w.students[0]!);
    await graded(repo);
    const regrade = await pass(repo);

    const refused = await call("POST", validateUrl(w, repo));
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json().error).toBe("grading_in_progress");
    expect((await standing(repo)).every((r) => r.state === "proposed")).toBe(true);
    expect(await validations(repo)).toEqual([]);

    await server.app.db.update(gradeDispatches).set({ closedAt: later(60_000), reviewedAt: later(60_000) }).where(eq(gradeDispatches.id, regrade));
    await rows(repo, regrade);
    const res = await call("POST", validateUrl(w, repo));
    expect(res.statusCode, res.body).toBe(200);
    expect(ProjectGradingRepo.parse(res.json())).toMatchObject({ validation: { validated: true }, inFlight: null });
    expect(await validations(repo)).toHaveLength(1);
  });

  it("stays idempotent on a validated repository under a Regrade", async () => {
    const w = await world();
    const repo = await repoOf(w, w.students[0]!);
    await graded(repo);
    expect((await call("POST", validateUrl(w, repo))).statusCode).toBe(200);
    await pass(repo);
    const again = await call("POST", validateUrl(w, repo));
    expect(again.statusCode, again.body).toBe(200);
    expect(ProjectGradingRepo.parse(again.json())).toMatchObject({ validation: { validated: true }, inFlight: "ci" });
    expect(await validations(repo)).toHaveLength(1);
  });

  it("leaves a repository in progress out of Validate the rest, counted as the screen counts it", async () => {
    const w = await world(3);
    const busy = await repoOf(w, w.students[0]!);
    const ready = await repoOf(w, w.students[1]!);
    const done = await repoOf(w, w.students[2]!);
    for (const repo of [busy, ready, done]) await graded(repo);
    // Validated before its Regrade: in progress, but nothing to validate, so not counted.
    expect((await call("POST", validateUrl(w, done))).statusCode).toBe(200);
    await pass(busy);
    await pass(done);

    // The confirmation's count: repositories still to validate whose grading is in progress.
    const screen = (await grading(w)).repos;
    const leftOut = screen.filter((r) => r.frozen && !r.validation.validated && r.inFlight !== null).length;
    expect(leftOut).toBe(1);

    const bulk = await call("POST", bulkUrl(w));
    expect(bulk.statusCode, bulk.body).toBe(202);
    expect(ProjectValidated.parse(bulk.json())).toEqual({ validated: 1, inProgress: leftOut });
    expect((await standing(ready)).every((r) => r.state === "validated")).toBe(true);
    expect((await standing(busy)).every((r) => r.state === "proposed")).toBe(true);
    expect(await validations(busy)).toEqual([]);

    // Only the one in progress left: nothing validated, no refusal.
    const again = await call("POST", bulkUrl(w));
    expect(again.statusCode, again.body).toBe(202);
    expect(ProjectValidated.parse(again.json())).toEqual({ validated: 0, inProgress: 1 });
  });
});
