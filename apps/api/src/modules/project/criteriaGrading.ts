/**
 * The teacher's grading screen of a project graded by criteria (ADR-106
 * §6, §8, F-PROJ-25, F-PROJ-26): a repository's entry — its criteria table,
 * its last evidence, its validation; also `GET …/repos/:rid/criteria` —,
 * the screen's payload, a teacher's points for one criterion, and the
 * validation of one repository or of every one.
 *
 * - **A teacher's edit is not a validation**: a `manual` row, `proposed`,
 *   written through the ONE writer (`writeCriterionGrades`), which lets it
 *   supersede whatever stands on its criterion.
 * - **Validate** is the writer's own transition (`validateProposals`): under
 *   the repositories' locks, each proposal superseded by a validated copy;
 *   refused as a whole while a criterion has no row (`409
 *   criteria_incomplete`) — a teacher-only criterion is never defaulted.
 *
 * A criterion whose current row a CI pass set, with a log stored for it,
 * is marked `ciLog`; the log is read on demand from that pass's results
 * (`criterionCiLog`, ADR-119 §8): staff only, like everything here. A
 * repository's latest CI pass gives its trace (`pass`, ADR-132 §5, §6):
 * the files its graded commit took from the distribution, and the failures
 * that left an earlier row standing.
 *
 * An MCP client reads the screen and a repository's entry under the
 * members' handles, their free texts masked (`assistantGradingView`,
 * `assistantGradingRepo`: ADR-022 §C, addendum of 2026-11-29), never under
 * their names; its routes parse them through the allowlist.
 *
 * Grading starts at a repository's definitive freeze (`409 not_frozen`).
 * STAFF ONLY (N-SEC-20): the routes load the project (and repository)
 * through `staffAccess`, every write also behind `requireCourseRole`
 * (invariant 6) — an owner or an assistant before the release, the owner
 * alone after it (ADR-139 §13, ADR-135 §9 as amended), read again under
 * the project's lock by the writer; nothing here is a student's view.
 */
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

import {
  type CriteriaTableRow as TableRowContract,
  type CriterionCiLog,
  type CriterionGradeWrite,
  type ProjectGradingPass,
  type ProjectGradingRepo,
  type ProjectGradingView,
  type ProjectRepoCriteria,
  type ProjectValidated,
} from "@quiz/contracts";
import { awardedRange, criteriaTable, currentCriterionRows, type CriteriaTableRow, type GradingInFlight, type ParsedCriteria } from "@quiz/domain";

import { audit, type AuditActor } from "../../audit.js";
import { iso } from "../../clock.js";
import type { Db, Tx } from "../../db/client.js";
import {
  enrollments,
  gradeDispatches,
  projectCiResults,
  projectCriteria,
  projectEvidence,
  projectGroupMembers,
  projectGroups,
  users,
} from "../../db/schema.js";
import { notFoundError } from "../http.js";
import {
  criteriaStandings,
  gradingInFlightOf,
  type CriteriaStanding,
  type CriterionGradeRow,
  validateProposals,
  writeCriterionGrades,
} from "./criterionGrades.js";
import { isLive } from "./deadline.js";
import { assistantMasks } from "./mask.js";
import { repoScores } from "./detail.js";
import { ProjectError } from "./errors.js";
import type { GradeWriter } from "./grades.js";
import { studentRepos, type RepoRow } from "./repos.js";
import { adjusterNames, scoreFacts } from "./scores.js";
import type { ProjectRow } from "./views.js";

/** The project's snapshot; `409 not_criteria` off the `criteria` mode. */
async function snapshotOf(db: Db, project: ProjectRow): Promise<ParsedCriteria> {
  const [row] = await db.select({ criteria: projectCriteria.criteria }).from(projectCriteria).where(eq(projectCriteria.projectId, project.id));
  if (project.gradingMode !== "criteria" || !row) throw new ProjectError("not_criteria", "The project is not graded by criteria");
  return row.criteria;
}

/** The repositories the screen grades: every live student or group repository (a staff test repository excepted, ADR-077). */
async function gradedRepos(db: Db, project: ProjectRow): Promise<RepoRow[]> {
  return (await studentRepos(db, project)).filter((repo) => isLive(repo, project));
}

type EvidenceStep = (typeof projectEvidence.$inferSelect)["build"];
type EvidenceSummary = NonNullable<ProjectRepoCriteria["evidence"]>;

/**
 * The summary of the last evidence of each of `repoIds`, by repository, in
 * one read: its status, commits, cases passed and the steps' exit codes —
 * never a file nor an output.
 */
async function evidenceSummaries(db: Db, repoIds: readonly string[]): Promise<Map<string, EvidenceSummary>> {
  if (repoIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([projectEvidence.repoId], {
      repoId: projectEvidence.repoId,
      status: projectEvidence.status,
      reason: projectEvidence.reason,
      targetSha: projectEvidence.targetSha,
      distributionSha: projectEvidence.distributionSha,
      cases: projectEvidence.cases,
      build: projectEvidence.build,
      test: projectEvidence.test,
      createdAt: projectEvidence.createdAt,
    })
    .from(projectEvidence)
    .where(inArray(projectEvidence.repoId, [...repoIds]))
    .orderBy(projectEvidence.repoId, desc(projectEvidence.createdAt));
  const step = (s: EvidenceStep) => (s ? { exitCode: s.exitCode, timedOut: s.timedOut } : null);
  return new Map(
    rows.map((last) => [
      last.repoId,
      {
        status: last.status,
        reason: last.reason,
        targetSha: last.targetSha,
        distributionSha: last.distributionSha,
        casesPassed: (last.cases ?? []).filter((c) => c.passed).length,
        casesTotal: (last.cases ?? []).length,
        build: step(last.build),
        test: step(last.test),
        createdAt: last.createdAt.toISOString(),
      },
    ]),
  );
}

/**
 * The trace of the latest CI pass of each of `repoIds` claimed or settled
 * (ADR-132 §5, §6), by repository, in one read: the files its graded commit
 * replaced, and its failures that left an earlier row standing.
 */
async function passTraces(db: Db, repoIds: readonly string[]): Promise<Map<string, ProjectGradingPass>> {
  if (repoIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([gradeDispatches.repoId], {
      repoId: gradeDispatches.repoId,
      graftedPaths: gradeDispatches.graftedPaths,
      keptFailures: gradeDispatches.keptFailures,
    })
    .from(gradeDispatches)
    .where(
      and(
        inArray(gradeDispatches.repoId, [...repoIds]),
        isNotNull(gradeDispatches.nonce),
        or(ne(gradeDispatches.sha, ""), isNotNull(gradeDispatches.closedAt)),
      ),
    )
    .orderBy(gradeDispatches.repoId, desc(gradeDispatches.createdAt));
  return new Map(
    rows.map((row) => [
      row.repoId,
      {
        replaced: row.graftedPaths ?? { count: 0, paths: [] },
        kept: Object.entries(row.keptFailures ?? {}).map(([criterionId, reason]) => ({ criterionId, reason })),
      },
    ]),
  );
}

/** The current row of each criterion set by a CI pass (ADR-119 §6): its pass, by criterion. */
const ciPasses = (standing: CriteriaStanding) =>
  [...currentCriterionRows(standing.rows).values()].filter((row) => row.source === "auto" && row.passId !== null && row.reason === null);

/**
 * The criteria, by repository, whose current row's CI pass stored a
 * non-empty log for them, in one read that never loads a log: what the
 * table marks `ciLog` (the log itself is {@link criterionCiLog}'s).
 */
async function loggedCriteria(db: Db, standings: ReadonlyMap<string, CriteriaStanding>): Promise<Map<string, Set<string>>> {
  const rows = [...standings].flatMap(([repoId, standing]) => ciPasses(standing).map((row) => ({ repoId, criterionId: row.criterionId, passId: row.passId! })));
  const logged = new Map<string, Set<string>>();
  if (rows.length === 0) return logged;
  const passes = await db
    .select({
      passId: projectCiResults.passId,
      criteria: sql<string[]>`array(select key from jsonb_each(${projectCiResults.results}->'criteria') where coalesce(value->>'log', '') <> '')`,
    })
    .from(projectCiResults)
    .where(inArray(projectCiResults.passId, [...new Set(rows.map((r) => r.passId))]));
  const byPass = new Map(passes.map((p) => [p.passId, new Set(p.criteria)]));
  for (const { repoId, criterionId, passId } of rows) {
    if (!byPass.get(passId)?.has(criterionId)) continue;
    logged.set(repoId, (logged.get(repoId) ?? new Set()).add(criterionId));
  }
  return logged;
}

/** The machine correction in progress of each repository standing (#1145), by repository. */
const inFlightOf = (db: Db, standings: ReadonlyMap<string, CriteriaStanding>, now: Date) => {
  const [first] = standings.values();
  return first ? gradingInFlightOf(db, first.snapshot, [...standings.keys()], now) : Promise.resolve(new Map<string, GradingInFlight>());
};

/** Who each of `repos` is, by repository id: the staff's names ({@link staffLabels}) or, over MCP, the handles ({@link handleLabels}). */
type Labeller = (db: Db, project: ProjectRow, repos: readonly RepoRow[]) => Promise<Map<string, string>>;

/** A group's repositories' groups, and the accepting students of the others. */
const subjects = (repos: readonly RepoRow[]) => ({
  groupIds: repos.flatMap((r) => (r.groupId === null ? [] : [r.groupId])),
  userIds: repos.filter((r) => r.groupId === null).map((r) => r.userId),
});

/** The staff's labels: the student's name (family, given), or the group's; else the repository's GitHub name, else its id. */
const staffLabels: Labeller = async (db, _project, repos) => {
  const { groupIds, userIds } = subjects(repos);
  const [groups, people] = await Promise.all([
    groupIds.length === 0
      ? []
      : db.select({ id: projectGroups.id, name: projectGroups.name }).from(projectGroups).where(inArray(projectGroups.id, groupIds)),
    userIds.length === 0
      ? []
      : db.select({ id: users.id, given: users.givenName, family: users.familyName }).from(users).where(inArray(users.id, userIds)),
  ]);
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const personName = new Map(people.map((p) => [p.id, `${p.family} ${p.given}`.trim()]));
  return new Map(
    repos.map((repo) => [
      repo.id,
      (repo.groupId === null ? personName.get(repo.userId) : groupName.get(repo.groupId)) || (repo.fullName ?? repo.id),
    ]),
  );
};

/** What a label says for a member without a handle: no claimed student seat in the classroom. */
const NO_HANDLE = "[student]";

/**
 * The labels over MCP (ADR-022 §C, addendum of 2026-11-29): a repository's
 * members' handles (`handles`, by enrollment id: the insights module's
 * `classroomHandles`) in handle order — its group's members, a departing
 * one out, else the seat of the student who accepted it —
 * {@link NO_HANDLE} for a member without one, and for a repository without
 * a member.
 */
const handleLabels =
  (handles: ReadonlyMap<string, string>): Labeller =>
  async (db, project, repos) => {
    const { groupIds, userIds } = subjects(repos);
    const [members, seats] = await Promise.all([
      groupIds.length === 0
        ? []
        : db
            .select({ groupId: projectGroupMembers.groupId, enrollmentId: projectGroupMembers.enrollmentId })
            .from(projectGroupMembers)
            .where(and(inArray(projectGroupMembers.groupId, groupIds), isNull(projectGroupMembers.departingAt))),
      userIds.length === 0
        ? []
        : db
            .select({ userId: enrollments.userId, enrollmentId: enrollments.id })
            .from(enrollments)
            .where(and(eq(enrollments.classroomId, project.classroomId), inArray(enrollments.userId, userIds))),
    ]);
    const seatOf = new Map(seats.map((s) => [s.userId, s.enrollmentId]));
    const seatsOf = (repo: RepoRow) =>
      repo.groupId === null ? [seatOf.get(repo.userId)] : members.filter((m) => m.groupId === repo.groupId).map((m) => m.enrollmentId);
    return new Map(
      repos.map((repo) => [
        repo.id,
        seatsOf(repo)
          .map((seat) => (seat === undefined ? undefined : handles.get(seat)) ?? NO_HANDLE)
          .sort()
          .join(", ") || NO_HANDLE,
      ]),
    );
  };

/**
 * The screen's entry of each of `repos` (of a project graded by criteria),
 * labelled by `label`, in label order (ties by the repository's id, so that
 * equal labels keep no other order).
 */
async function gradingRepos(db: Db, project: ProjectRow, repos: readonly RepoRow[], label: Labeller, now: Date): Promise<ProjectGradingRepo[]> {
  if (repos.length === 0) return [];
  const [facts, names, evidence, passes, labels] = await Promise.all([
    scoreFacts(db, repos),
    // The writers of the grade adjustments, named for the staff (ADR-135).
    adjusterNames(db, repos),
    evidenceSummaries(db, repos.map((r) => r.id)),
    passTraces(db, repos.map((r) => r.id)),
    label(db, project, repos),
  ]);
  const standings = facts.criteria;
  const [logged, inFlight] = await Promise.all([loggedCriteria(db, standings), inFlightOf(db, standings, now)]);
  const released = project.releasedAt !== null;
  return repos
    .flatMap((repo) => {
      const standing = standings.get(repo.id);
      if (!standing) return [];
      const own = logged.get(repo.id);
      const table = criteriaTable(standing.snapshot, standing.rows, { audience: "staff", frozen: repo.frozenAt !== null, released });
      // The grade every view shows, through the adjustment (ADR-135): the page's own computation.
      const { scores } = repoScores(project, repo, facts, names);
      return [
        {
          id: repo.id,
          label: labels.get(repo.id)!,
          group: repo.groupId !== null,
          frozen: repo.frozenAt !== null,
          validation: standing.validation,
          table: table.map((row): TableRowContract => (own?.has(row.criterionId) ? { ...row, ciLog: true } : row)),
          evidence: evidence.get(repo.id) ?? null,
          total: standing.score,
          grade: scores.final?.grade?.grade ?? null,
          adjustment: scores.adjustment,
          pass: passes.get(repo.id) ?? null,
          inFlight: inFlight.get(repo.id) ?? null,
        },
      ];
    })
    .sort((a, b) => a.label.localeCompare(b.label, "fr") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * One repository's entry: the grading screen's after a write, and `GET
 * …/repos/:rid/criteria` (§6) — the staff's table, never the evidence's
 * files. `409 not_criteria` off the mode.
 */
export async function gradingRepo(db: Db, project: ProjectRow, repo: RepoRow, now: Date): Promise<ProjectGradingRepo> {
  await snapshotOf(db, project);
  const [entry] = await gradingRepos(db, project, [repo], staffLabels, now);
  return entry!;
}

/** The screen's project, its snapshot's schema read (`409 not_criteria` off the mode). */
async function screenProject(db: Db, project: ProjectRow): Promise<ProjectGradingView["project"]> {
  const { schemaVersion } = await snapshotOf(db, project);
  return {
    id: project.id,
    classroomId: project.classroomId,
    name: project.name,
    deadlineAt: iso(project.deadlineAt),
    schemaVersion,
    released: project.releasedAt !== null,
  };
}

/** `GET /app/api/projects/:id/grading`: every repository the screen grades. */
export async function gradingView(db: Db, project: ProjectRow, now: Date): Promise<ProjectGradingView> {
  const head = await screenProject(db, project);
  return { project: head, repos: await gradingRepos(db, project, await gradedRepos(db, project), staffLabels, now) };
}

/**
 * The grading screen's entries as an MCP client reads them (ADR-022 §C,
 * addendum of 2026-11-29): each of `repos`' entries under its members'
 * handles ({@link handleLabels}), its free texts — each criterion's
 * rationale, the evidence's reason, the adjustment's comment — masked as
 * the repository's contestations are (`assistantMasks`). Still the staff's
 * shape: the route parses it through `AssistantGradingRepo`, whose top
 * level is an allowlist.
 */
async function underHandles(
  db: Db,
  project: ProjectRow,
  repos: readonly RepoRow[],
  handles: ReadonlyMap<string, string>,
  now: Date,
): Promise<ProjectGradingRepo[]> {
  const [entries, maskOf] = await Promise.all([gradingRepos(db, project, repos, handleLabels(handles), now), assistantMasks(db, project, repos)]);
  const repoOf = new Map(repos.map((r) => [r.id, r]));
  return entries.map((entry) => {
    const mask = maskOf(repoOf.get(entry.id)!);
    return {
      ...entry,
      table: entry.table.map((row) => (row.rationale === undefined ? row : { ...row, rationale: mask(row.rationale) })),
      evidence: entry.evidence && { ...entry.evidence, reason: entry.evidence.reason && mask(entry.evidence.reason) },
      adjustment: entry.adjustment && { ...entry.adjustment, comment: mask(entry.adjustment.comment) },
    };
  });
}

/** `GET /app/api/projects/:id/grading/handles`: {@link gradingView} under the handles. */
export async function assistantGradingView(db: Db, project: ProjectRow, handles: ReadonlyMap<string, string>, now: Date): Promise<ProjectGradingView> {
  const head = await screenProject(db, project);
  return { project: head, repos: await underHandles(db, project, await gradedRepos(db, project), handles, now) };
}

/** `GET /app/api/projects/:id/grading/handles/:rid`: {@link gradingRepo} under the handles. */
export async function assistantGradingRepo(
  db: Db,
  project: ProjectRow,
  repo: RepoRow,
  handles: ReadonlyMap<string, string>,
  now: Date,
): Promise<ProjectGradingRepo> {
  await snapshotOf(db, project);
  const [entry] = await underHandles(db, project, [repo], handles, now);
  return entry!;
}

/**
 * `GET …/repos/:rid/criteria/:criterionId/ci-log` (ADR-119 §8): the log the
 * CI pass that set the criterion's current row stored for it, its tail;
 * null when no CI pass set it or the run wrote none. A 404 for a criterion
 * the snapshot lacks, `409 not_criteria` off the mode. Staff only.
 */
export async function criterionCiLog(db: Db, project: ProjectRow, repo: RepoRow, criterionId: string): Promise<CriterionCiLog> {
  const snapshot = await snapshotOf(db, project);
  if (!snapshot.leaves.some((l) => l.id === criterionId)) throw notFoundError("criterion");
  const standing = (await criteriaStandings(db, [repo])).get(repo.id);
  const row = standing ? ciPasses(standing).find((r) => r.criterionId === criterionId) : undefined;
  if (!row) return { log: null };
  const [stored] = await db
    .select({ log: sql<string | null>`${projectCiResults.results}->'criteria'->${criterionId}->>'log'` })
    .from(projectCiResults)
    .where(eq(projectCiResults.passId, row.passId!));
  return { log: stored?.log || null };
}

/**
 * `PUT …/repos/:rid/criteria/:criterionId`: the teacher's points, a
 * `manual` row still `proposed` (a teacher's edit is not a validation,
 * ADR-106 §8), its rationale the one given or, when none is, the one of
 * the row it replaces. `404` for a criterion the snapshot lacks, `422
 * points_out_of_range` (with the range) outside `awardedRange`; on a
 * released project, the course owner's alone (`403 owner_required`,
 * ADR-139 §13). Audited `project_repo.criterion_graded`. `after` runs in
 * the write's transaction (a contestation's answer, ADR-139 §13).
 */
export async function gradeCriterion(
  db: Db,
  project: ProjectRow,
  repo: RepoRow,
  criterionId: string,
  body: CriterionGradeWrite,
  writer: GradeWriter,
  after?: (tx: Tx, rows: CriterionGradeRow[]) => Promise<void>,
): Promise<ProjectGradingRepo> {
  const { actor, userId, now } = writer;
  const snapshot = await snapshotOf(db, project);
  const leaf = snapshot.leaves.find((l) => l.id === criterionId);
  if (!leaf) throw notFoundError("criterion");
  if (repo.frozenAt === null) throw new ProjectError("not_frozen", "A criterion is graded once the repository's deadline and grace have passed");
  const [min, max] = awardedRange(leaf);
  if (body.points < min || body.points > max) {
    throw new ProjectError("points_out_of_range", `The points of this criterion lie within [${min}, ${max}]`, { min, max });
  }
  const standing = (await criteriaStandings(db, [repo])).get(repo.id)!;
  const before = currentCriterionRows(standing.rows).get(criterionId) ?? null;
  await writeCriterionGrades(
    db,
    repo.id,
    [
      {
        criterionId,
        points: body.points,
        max: leaf.maxPoints,
        source: "manual",
        state: "proposed",
        rationale: body.rationale ?? before?.rationale ?? null,
        reason: null,
        passId: null,
        createdBy: userId,
      },
    ],
    now,
    { staff: writer, after },
  );
  await audit(db, {
    ...actor,
    action: "project_repo.criterion_graded",
    subjectType: "project_repo",
    subjectId: repo.id,
    payload: { projectId: project.id, criterionId, points: body.points, before: before?.points ?? null },
    at: now,
  });
  return gradingRepo(db, project, repo, now);
}

/**
 * Validates `repoIds` as one (`validateProposals`) and audits each
 * repository that had something to validate: how many did, and how many
 * were left out while their correction is in progress (#1145).
 */
async function validate(db: Db, project: ProjectRow, repoIds: readonly string[], bulk: boolean, writer: GradeWriter): Promise<{ validated: number; inProgress: string[] }> {
  const { actor, now } = writer;
  const { validated: counts, inProgress } = await validateProposals(db, repoIds, await snapshotOf(db, project), now, writer);
  let validated = 0;
  for (const [repoId, criteria] of counts) {
    if (criteria === 0) continue;
    validated += 1;
    await audit(db, {
      ...actor,
      action: "project_repo.validated",
      subjectType: "project_repo",
      subjectId: repoId,
      payload: { projectId: project.id, criteria, bulk },
      at: now,
    });
  }
  return { validated, inProgress };
}

/**
 * `POST …/repos/:rid/validate`: every current proposal of the repository
 * validated; `409 criteria_incomplete` while a criterion has no row, `409
 * not_frozen` before its definitive freeze, `409 grading_in_progress` while
 * it has something to validate and its machine correction is in progress
 * (#1145: nothing was written). Idempotent: a validated repository writes
 * and audits nothing, a Regrade under way or not.
 */
export async function validateRepo(db: Db, project: ProjectRow, repo: RepoRow, writer: GradeWriter): Promise<ProjectGradingRepo> {
  const { inProgress } = await validate(db, project, [repo.id], false, writer);
  if (inProgress.length > 0) {
    throw new ProjectError("grading_in_progress", "The machine's correction of this repository is in progress: validate it once it is back");
  }
  return gradingRepo(db, project, repo, writer.now);
}

/**
 * `POST …/validate` (*Validate the rest as proposed*): every live student
 * or group repository frozen for good, in ONE transaction — refused as a
 * whole (`409 criteria_incomplete`, every repository and criterion named)
 * while a criterion of one has no row; `409 not_frozen` when none is
 * frozen. A repository with something to validate whose correction is in
 * progress is left out (#1145). Answers how many it validated, and how many
 * it left out.
 */
export async function validateProject(db: Db, project: ProjectRow, writer: GradeWriter): Promise<ProjectValidated> {
  await snapshotOf(db, project);
  const repos = (await gradedRepos(db, project)).filter((repo) => repo.frozenAt !== null);
  if (repos.length === 0) throw new ProjectError("not_frozen", "No repository is frozen for good");
  const { validated, inProgress } = await validate(db, project, repos.map((r) => r.id), true, writer);
  return { validated, inProgress: inProgress.length };
}

/** The domain's table line and the contract's are one shape: either drifting breaks the build. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameTableRow: Same<CriteriaTableRow, TableRowContract> = true;
void sameTableRow;
