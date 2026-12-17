/**
 * A project's lifecycle (F-PROJ-01 to F-PROJ-03, F-PROJ-16; merge task
 * M3-02), ported from heig-classroom's `modules/assignments/lifecycle.ts`
 * (sync point `ab98cc0`): create with its distribution repository, patch,
 * schedule and unschedule (ADR-127), publish, archive, unarchive, delete.
 * Every write is audited here, so the ticker's publication of a scheduled
 * project (M3-05) audits through the same function.
 *
 * **Creation never deletes anything on GitHub** (ADR-062): the draft row is
 * inserted first, which reserves the slug; the distribution repository is
 * created or adopted and CLAIMED by the row (`distribution_repo_id`, under a
 * partial UNIQUE) before anything is pushed to it; then it is built, and
 * only then does the row get its name (`distribution_full_name`): the BUILT
 * mark, without which the draft is not published (`distribution_missing`).
 * A failed build deletes the ROW only and answers `502 distribution_failed`;
 * an empty private leftover is adopted by the next attempt, anything else
 * stepped over to the next `-squashed-N`.
 *
 * The request that creates a project waits for the build (seconds): the git
 * runner is asynchronous, so the event loop never does.
 */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { COMMAND_SETTINGS, criterionConflict, defaultProjectGradingScale, type ProjectCreate, type ProjectPatch } from "@quiz/contracts";
import {
  commandNeedsNetwork,
  deadlinePassed,
  draftStartsLater,
  patchedDraftDates,
  projectBeforePublication,
  PROJECT_PATCH_FIELDS,
  projectFieldRefusal,
  proratedByTests,
  repoName,
  SLUG_MAX,
  slugify,
  widensInvitations,
  withForcedProtected,
  workModeRefusal,
  type ProjectDatesChange,
  type ProjectPatchField,
  type WorkSetting,
} from "@quiz/domain";

import { audit, SYSTEM_ACTOR, type AuditActor } from "../../audit.js";
import type { AppConfig } from "../../config.js";
import { isUniqueViolation, type Db, type Tx } from "../../db/client.js";
import { classrooms, codespaceProjects, enrollments, groupSets, projectGroupMembers, projectGroups, projects, staffShownNom } from "../../db/schema.js";
import type { InstallationClient } from "../../github/app.js";
import { RepoNameTaken } from "../../github/provision.js";
import { createSquashedRepo } from "../../github/squash.js";
import { purgeProjectReceipts, type InstalledOrg } from "../github/service.js";
import type { Caller } from "../guards.js";
import { DomainError, notFoundError } from "../http.js";
import { forgetFinalPasses, projectDeadlineMoved, rescheduleCheckpoints } from "./deadline.js";
import { acceptable, CRITERIA_FILE, readCriteria, snapshotLeaves, storeCriteria, type CriteriaSnapshot } from "./criteria.js";
import { ProjectError } from "./errors.js";
import { leaseFree, type ProjectJob } from "./lease.js";
import { sendReposAccessJob } from "./reposAccess.js";
import { replaceGroupCopy, stopProjects } from "./groupCopy.js";
import { announcePublished, announceScheduled } from "./notify.js";
import { classroomClient, fetchSource, readHandout, type Source } from "./sources.js";
import { projectStudentWorkRefusal } from "./studentWork.js";
import { lifeOf, type ProjectRow } from "./views.js";

/**
 * A slug is reused with `-2` … `-20` (heig-classroom cbcc780), and so is the
 * distribution repository's name, `<slug>-squashed-2` … `-20`: one
 * organization serves a course year after year and nothing is ever deleted
 * there (ADR-062), so heig-classroom's five would run out.
 */
export const MAX_SUFFIX = 20;


// ---------------------------------------------------------------- create

export interface CreateInput {
  classroomId: string;
  body: ProjectCreate;
  /** The account that asked (`created_by`), and its reach: the source must be one it may read (ADR-100). */
  caller: Caller;
  actor: AuditActor;
  now: Date;
  log: FastifyBaseLogger;
}

/**
 * The source ({@link fetchSource}) and the branches to hand out, every one
 * of which it must hold: `422 source_not_found` otherwise (F-PROJ-01).
 */
async function readSource(
  db: Db,
  client: InstallationClient,
  org: InstalledOrg,
  name: string,
  asked: string[] | undefined,
  caller: Caller,
): Promise<{ source: Source; branches: string[] }> {
  const source = await fetchSource(db, client, org, name, caller);
  if (!source) throw new ProjectError("source_not_found", `${name} is not a source of ${org.login}`);
  const branches = asked ?? [source.defaultBranch];
  const missing = branches.filter((b) => !source.branches.includes(b));
  if (missing.length > 0) {
    throw new ProjectError("source_not_found", `${source.fullName} has no branch ${missing.join(", ")}`, { branches: missing });
  }
  return { source, branches };
}

/** The draft's dates: a manual publication starts at its publication, and counts its duration from there. */
function draftDates(body: ProjectCreate, now: Date): { startAt: Date; deadlineAt: Date } {
  if (body.publishMode === "scheduled") return { startAt: new Date(body.startAt!), deadlineAt: new Date(body.deadlineAt!) };
  return {
    startAt: now,
    deadlineAt:
      body.durationMinutes !== undefined ? new Date(now.getTime() + body.durationMinutes * 60_000) : new Date(body.deadlineAt!),
  };
}

/**
 * Inserts the draft under the first free slug of its name: the UNIQUE
 * (classroom, slug) decides, so two creations racing never take the same
 * one. The row reserves the slug while the distribution is built.
 */
async function reserveDraft(db: Db | Tx, values: Omit<typeof projects.$inferInsert, "id" | "slug">, name: string): Promise<ProjectRow> {
  const base = slugify(name);
  for (let n = 1; n <= MAX_SUFFIX; n++) {
    const slug = n === 1 ? base : `${base.slice(0, SLUG_MAX - 3).replace(/-+$/, "")}-${n}`;
    const [row] = await db
      .insert(projects)
      .values({ ...values, id: randomUUID(), slug })
      .onConflictDoNothing({ target: [projects.classroomId, projects.slug] })
      .returning();
    if (row) return row;
  }
  throw new ProjectError("duplicate_slug", `Too many projects named "${base}" in this classroom`);
}

/**
 * The draft takes the repository for itself, before anything is pushed: false
 * when another project holds it already (the partial UNIQUE decides, so two
 * creations racing for one empty leftover never both get it). The id only:
 * the name is written once the build is done.
 */
function claimFor(db: Db, draft: ProjectRow) {
  return async (repo: { repoId: number }): Promise<boolean> => {
    try {
      const [row] = await db
        .update(projects)
        .set({ distributionRepoId: repo.repoId })
        .where(eq(projects.id, draft.id))
        .returning({ id: projects.id });
      // Deleted by its staff while it was being built: stop, push nothing.
      if (!row) throw notFoundError("project");
      return true;
    } catch (err) {
      if (isUniqueViolation(err, "projects_distribution_repo_uq")) return false;
      throw err;
    }
  };
}

/**
 * The distribution repository (F-PROJ-02), under the first name the App may
 * create or adopt and the draft may claim: a name held by a non-empty or a
 * public repository, or by another project, steps to the next suffix.
 */
async function buildDistribution(
  db: Db,
  client: InstallationClient,
  org: InstalledOrg,
  draft: ProjectRow,
  source: Source,
): Promise<{ repoId: number; fullName: string; sourceHeads: Record<string, string> }> {
  for (let n = 1; ; n++) {
    try {
      return await createSquashedRepo({
        octokit: client.octokit,
        token: client.token,
        org: org.login,
        sourceRepo: source.name,
        targetRepo: repoName(`${draft.slug}-squashed`, n === 1 ? undefined : String(n)),
        strategy: draft.sourceStrategy,
        branches: draft.branches,
        claim: claimFor(db, draft),
      });
    } catch (err) {
      // Only a name taken steps on: a build failing after its claim would
      // otherwise leave a repository under every suffix (2026-10-28).
      if (!(err instanceof RepoNameTaken) || n >= MAX_SUFFIX) throw err;
    }
  }
}

/**
 * `POST /app/api/classrooms/:id/projects` (F-PROJ-01, F-PROJ-02): a draft
 * with its distribution repository. Refused before anything is written:
 * `not_connected`, `app_not_installed`, `source_not_found`,
 * `deadline_past`,
 * `unknown_group_set`, `duplicate_slug`; after:
 * `distribution_failed`, the row deleted and nothing on GitHub. A group
 * set named is copied as soon as the row exists (ADR-070 §4), so the set's
 * writes keep the copy in step while the distribution is built.
 */
export async function createProject(db: Db, config: AppConfig, input: CreateInput): Promise<ProjectRow> {
  const { body, now } = input;
  const dates = draftDates(body, now);
  // A past start is no refusal here: a draft may hold one (ADR-127 §10), Schedule refuses it.
  if (deadlinePassed(dates, now)) throw new ProjectError("deadline_past", "The deadline has passed");
  const groupSetId = body.groupSetId ?? null;
  const { org, client } = await classroomClient(db, config, input.classroomId);
  const { source, branches } = await readSource(db, client, org, body.sourceRepo, body.branches, input.caller);
  if (body.gradingMode === "criteria") await checkSourceCriteria(client, org, source, branches[0]!, body);

  const values: Omit<typeof projects.$inferInsert, "id" | "slug"> = {
    classroomId: input.classroomId,
    orgId: org.id,
    name: body.name,
    ...dates,
    graceMinutes: body.graceMinutes,
    sourceRepoId: source.id,
    sourceFullName: source.fullName,
    sourceStrategy: body.sourceStrategy,
    deadlineStrategy: body.deadlineStrategy,
    gradingMode: body.gradingMode,
    publishMode: body.publishMode,
    durationMinutes: body.durationMinutes ?? null,
    groupMode: body.groupMode,
    groupSetId,
    branches,
    protectedFiles: withForcedProtected(body.protectedFiles, body.gradingMode),
    gradingScale: body.gradingScale ?? defaultProjectGradingScale(),
    contestationDays: body.contestationDays,
    createdBy: input.caller.id,
    createdAt: now,
  };
  // The set checked under its lock in the draft's own transaction: a set
  // deleted meanwhile is a 422, and its writes step the copy from now on.
  const draft =
    groupSetId === null
      ? await reserveDraft(db, values, body.name)
      : await db.transaction(async (tx) => {
          if ((await groupSetOf(tx, groupSetId))?.classroomId !== input.classroomId) throw unknownGroupSet();
          const row = await reserveDraft(tx, values, body.name);
          await replaceGroupCopy(tx, row.id, groupSetId, now);
          return row;
        });

  let built: { repoId: number; fullName: string; sourceHeads: Record<string, string> };
  try {
    built = await buildDistribution(db, client, org, draft, source);
  } catch (err) {
    if (err instanceof DomainError) throw err;
    input.log.error({ err, project: draft.id, source: source.fullName }, "building a distribution repository failed");
    // The row only, which frees the repository it claimed: nothing is ever
    // deleted on GitHub (ADR-062). Still an unbuilt draft, which nothing can
    // have published (`distribution_missing`): the condition says so.
    await db
      .delete(projects)
      .where(and(eq(projects.id, draft.id), eq(projects.state, "draft"), isNull(projects.distributionFullName)));
    throw new ProjectError("distribution_failed", "Building the distribution repository failed: try again");
  }
  const [row] = await db
    .update(projects)
    // The source's shas handed out (F-PROJ-12): what a later push is counted from.
    .set({ distributionFullName: built.fullName, sourceHeads: built.sourceHeads })
    .where(eq(projects.id, draft.id))
    .returning();
  // Deleted by its staff while it was being built: the repository stays.
  if (!row) throw notFoundError("project");
  if (row.gradingMode === "criteria") await snapshotAtCreation(db, config, row, now, input.log);
  await audit(db, {
    ...input.actor,
    action: "project.create",
    subjectType: "project",
    subjectId: draft.id,
    payload: { slug: draft.slug, source: source.fullName, distribution: built.fullName, gradingMode: row.gradingMode },
  });
  return row;
}

/**
 * A creation in `criteria` mode (ADR-119 §9): the `criteria.yml` the
 * students would receive from the first branch must parse at schema 3,
 * before anything is built — `422 source_criteria_invalid` with the
 * parser's errors otherwise, a missing file or a schema-2 one included.
 */
async function checkSourceCriteria(
  client: InstallationClient,
  org: InstalledOrg,
  source: Source,
  branch: string,
  body: Pick<ProjectCreate, "sourceStrategy">,
): Promise<void> {
  const { criteria } = await readHandout(client, org, source, branch, body.sourceStrategy);
  const errors = criteria === null ? [{ path: CRITERIA_FILE, code: "missing_file" as const }] : criteria.ok ? null : criteria.errors;
  if (errors) throw new ProjectError("source_criteria_invalid", `${CRITERIA_FILE} is missing or invalid`, { errors });
}

/**
 * The binding snapshot of a project created in `criteria` mode, taken from
 * its distribution once built (ADR-106 §2, ADR-119 §9): schema 3, a new
 * project having none (`readCriteria`), judged by the switch's own rule
 * (`acceptable`; a new project has no checkpoint to leave untagged).
 * Best-effort: the source's file parsed a moment ago; a failure is logged
 * and leaves the draft without a snapshot, which a reload takes.
 */
async function snapshotAtCreation(db: Db, config: AppConfig, row: ProjectRow, now: Date, log: FastifyBaseLogger): Promise<void> {
  try {
    const snapshot = await acceptable(db, row.id, await readCriteria(db, config, row), true);
    await storeCriteria(db, row.id, snapshot, now);
  } catch (err) {
    log.warn({ err, project: row.id }, "the distribution's criteria.yml could not be snapshotted at creation");
  }
}

// ---------------------------------------------------------------- the group set (ADR-070)

const unknownGroupSet = () => new ProjectError("unknown_group_set", "No such group set in the project's classroom");

/**
 * The set a project is about to name, and its classroom, locked FOR SHARE
 * BEFORE the project's row: the order of the set's own writes
 * (`groupCopy.ts`), so that a write of the set waits for the copy it must
 * step, or the copy for the write. Every caller names it to write it.
 */
async function groupSetOf(tx: Tx, setId: string): Promise<{ classroomId: string } | undefined> {
  const [set] = await tx.select({ classroomId: groupSets.classroomId }).from(groupSets).where(eq(groupSets.id, setId)).for("share");
  return set;
}

// ---------------------------------------------------------------- patch

/** The patch's values as the row's, dates as dates. */
function asColumns(body: ProjectPatch): Partial<Record<ProjectPatchField, unknown>> {
  const out: Partial<Record<ProjectPatchField, unknown>> = {};
  for (const field of PROJECT_PATCH_FIELDS) {
    const value = body[field];
    if (value === undefined) continue;
    out[field] = (field === "startAt" || field === "deadlineAt") && typeof value === "string" ? new Date(value) : value;
  }
  return out;
}

/**
 * `PATCH /app/api/projects/:pid` (F-PROJ-03), on the row read FOR UPDATE in
 * its transaction, so a publication running at the same time is either seen
 * or waited for: a field whose value changes must be open
 * (`projectFieldRefusal`), a moved deadline must lie ahead (`deadline_past`);
 * a draft's dates stay coherent (a duration only with a manual publication,
 * the deadline after the start). A moved deadline takes its J−n checkpoints
 * and the runs of the repositories following it along, and one already
 * applied reopens the project (`projectDeadlineMoved`, M3-05a): the route
 * then asks for the deadline work, which lifts the locks.
 *
 * The group set (ADR-070 §4, §7): only in group mode (400), one of the
 * project's classroom (`422 unknown_group_set`); naming it makes the copy,
 * naming another replaces it, and leaving group mode clears it and deletes
 * the copy.
 *
 * The grading mode (ADR-106 §1): any on a draft; into or out of `criteria`
 * on a locked project not yet released (`projectFieldRefusal`, which reads
 * the patched value). A switch to `criteria` comes with the snapshot the
 * route read beforehand (`criteriaForSwitch`), stored in this transaction.
 * Audited `project.grading_mode`. A tests or identity criterion must name a criterion
 * of the snapshot (`422 unknown_criterion`), and the identity criterion is
 * never the effective tests criterion (`422 criterion_conflict`) nor a bonus
 * or a penalty (`422 identity_criterion_invalid`); a build or test command must
 * not need the network (`422 command_needs_network`, `commandNeedsNetwork`).
 * In `criteria` mode, or switching to it, the protected files keep
 * `.github/workflows` and `criteria.yml` whatever the patch sends
 * (`withForcedProtected`, ADR-119 §9).
 */
export async function patchProject(
  db: Db,
  projectId: string,
  body: ProjectPatch,
  actor: AuditActor,
  now: Date,
  /** The snapshot of a switch to `criteria` (`criteriaForSwitch`); null for any other patch. */
  criteria: CriteriaSnapshot | null,
): Promise<ProjectRow> {
  return db.transaction(async (tx) => {
    const askedSet = body.groupSetId ? await groupSetOf(tx, body.groupSetId) : undefined;
    const [project] = await tx.select().from(projects).where(eq(projects.id, projectId)).for("update");
    if (!project) throw notFoundError("project");
    // A list written in `criteria` mode, or a switch to it, keeps the forced entries (ADR-119 §9);
    // any other patch leaves the list as it is (a live project's never moves with a rename).
    const mode = body.gradingMode ?? project.gradingMode;
    const forced = mode === "criteria" && (body.protectedFiles !== undefined || project.gradingMode !== "criteria");
    const asked = forced ? { ...body, protectedFiles: withForcedProtected(body.protectedFiles ?? project.protectedFiles, mode) } : body;
    const changed: Partial<Record<ProjectPatchField, unknown>> = {};
    for (const [field, value] of Object.entries(asColumns(asked)) as [ProjectPatchField, unknown][]) {
      if (isDeepStrictEqual(value, project[field])) continue;
      const refusal = projectFieldRefusal(lifeOf(project), field, now, value);
      if (refusal) throw new ProjectError(refusal, `${field} can no longer change`);
      changed[field] = value;
    }
    for (const field of ["testsCriterion", "identityCriterion"] as const) {
      const id = changed[field];
      if (typeof id !== "string") continue;
      const leaves = criteria ? criteria.criteria.leaves : await snapshotLeaves(tx, project.id);
      const leaf = leaves?.find((l) => l.id === id);
      if (!leaf) throw new ProjectError("unknown_criterion", `The ${field} names no criterion of the snapshot`, { field });
      // The identity check proposes positive points only: a bonus or a penalty would never get its row.
      if (field === "identityCriterion" && !proratedByTests(leaf)) {
        throw new ProjectError("identity_criterion_invalid", "The identity criterion is a bonus or a penalty", { field });
      }
    }
    // One criterion is graded by one check: never the identity's and the tests' at once.
    if (("testsCriterion" in changed || "identityCriterion" in changed) && criterionConflict({ ...project, ...changed } as ProjectRow)) {
      throw new ProjectError("criterion_conflict", "The identity criterion is the tests criterion", { field: "identityCriterion" });
    }
    for (const field of COMMAND_SETTINGS) {
      const argv = body[field];
      if (field in changed && argv && commandNeedsNetwork(argv)) {
        throw new ProjectError("command_needs_network", "The platform runs this command without network", { field });
      }
    }
    // Leaving group mode leaves the set too, and its copy.
    if (changed.groupMode === false && body.groupSetId === undefined && project.groupSetId !== null) changed.groupSetId = null;
    const next = { ...project, ...changed } as ProjectRow;
    // `ProjectCreate` refuses the same in its schema; a patch needs the row.
    if (next.groupSetId !== null && !next.groupMode) {
      throw new DomainError("validation", 400, "A group set only applies to a group project");
    }
    if (changed.groupSetId && askedSet?.classroomId !== project.classroomId) throw unknownGroupSet();
    // F-PROJ-06: a group project stays in the students' own tools (ADR-047 as amended 2026-10-07).
    if (changed.groupMode === true && next.workMode !== "free") {
      throw new ProjectError("work_mode_group", "A project in the online workspace cannot be a group project");
    }
    // The dates the patch leaves (`patchedDraftDates`: the provisional
    // deadline of a duration, the start reset by a return to manual, a start
    // and a deadline that lie ahead, a deadline after the start).
    const dates = patchedDraftDates(project, changed as ProjectDatesChange, now);
    if (!dates.ok) {
      switch (dates.refusal) {
        case "deadline_past":
          throw new ProjectError("deadline_past", "The deadline has passed");
        case "start_past":
          throw new ProjectError("start_past", "The start has passed");
        case "duration_needs_manual":
          throw new DomainError("validation", 400, "A duration only applies to a manual publication");
        case "deadline_before_start":
          throw new DomainError("validation", 400, "The deadline must come after the start");
      }
    }
    if (dates.startAt.getTime() !== project.startAt.getTime()) changed.startAt = dates.startAt;
    if (dates.deadlineAt.getTime() !== project.deadlineAt.getTime()) changed.deadlineAt = dates.deadlineAt;
    if (Object.keys(changed).length === 0) return project;
    const { deadlineAt: movedTo, ...others } = changed;
    let row = project;
    if (Object.keys(others).length > 0) {
      [row] = (await tx
        .update(projects)
        .set(others as Partial<typeof projects.$inferInsert>)
        .where(eq(projects.id, project.id))
        .returning()) as [ProjectRow];
    }
    if (changed.groupSetId !== undefined) await replaceGroupCopy(tx, project.id, row.groupSetId, now);
    if (changed.gradingMode !== undefined) {
      if (criteria) await storeCriteria(tx, project.id, criteria, now);
      // Leaving `criteria`: its final passes' claims would block the CI's final review (ADR-106 §6).
      if (project.gradingMode === "criteria") await forgetFinalPasses(tx, project.id);
      await audit(tx, {
        ...actor,
        action: "project.grading_mode",
        subjectType: "project",
        subjectId: project.id,
        payload: { from: project.gradingMode, to: changed.gradingMode, fileSha: criteria?.fileSha ?? null },
      });
    }
    // The checkpoints, the repositories following it, and the reopen of a
    // deadline already applied (F-PROJ-09, M3-05a).
    if (movedTo !== undefined) {
      await rescheduleCheckpoints(tx, project.id, movedTo as Date);
      row = await projectDeadlineMoved(tx, row, movedTo as Date, actor, now);
    }
    await audit(tx, { ...actor, action: "project.update", subjectType: "project", subjectId: project.id, payload: body });
    return row;
  });
}

// ---------------------------------------------------------------- the work mode (ADR-047, M6-06)

/** What the caller is, for {@link setWorkMode}: decided by the route (the course role) and the `codespace` module (the grant). */
export interface WorkModeCaller {
  owner: boolean;
  granted: boolean;
  /** `kioskProjectsOn` of the configuration (ADR-089 amendment point 1), read by the route. */
  kioskOffered: boolean;
}

/**
 * `PUT /app/api/projects/:id/workspace/mode` (ADR-047 as amended
 * 2026-10-07, ADR-089 amendment point 2): the project's work mode and its
 * device level, on its row read FOR UPDATE, judged as a pair by
 * `workModeRefusal` of `@quiz/domain` — an owner (`403 owner_required`)
 * with the grant to go online (`403 codespace_not_granted`), never once a
 * workspace was launched (`409 work_mode_frozen`, the `codespace` module's
 * `first_launch_at`, read by join) but from `online` to `hybrid` (ADR-149
 * §7), never a group project (`409 work_mode_group`), never a change to a
 * level that accepts a kiosk station while they are not offered (`422
 * kiosk_unavailable`). Any state of the project: the mode decides the
 * permission of the invitations still to come; one already sent keeps its
 * own unless the change widens it to `push` (`widensInvitations`, ADR-149
 * §7) — then, in the same transaction, the project's access revision is
 * bumped and its `project.repos_access` lease claimed, and the job, sent
 * after the commit, raises the grants on GitHub. Audited
 * `codespace.work_mode`, with both levels, when the pair changes.
 */
export async function setWorkMode(
  app: FastifyInstance,
  config: AppConfig,
  projectId: string,
  to: WorkSetting,
  caller: WorkModeCaller,
  actor: AuditActor,
): Promise<ProjectRow> {
  const now = app.clock.now();
  const { row, job } = await app.db.transaction(async (tx) => {
    const [row] = await tx
      .select({ project: projects, launchedAt: codespaceProjects.firstLaunchAt })
      .from(projects)
      .leftJoin(codespaceProjects, eq(codespaceProjects.projectId, projects.id))
      .where(eq(projects.id, projectId))
      .for("update", { of: projects });
    if (!row) throw notFoundError("project");
    const { project } = row;
    const from = { mode: project.workMode, devices: project.devices };
    const refusal = workModeRefusal({ ...caller, launched: row.launchedAt !== null, groupMode: project.groupMode }, from, to);
    if (refusal) throw new ProjectError(refusal, `The work mode cannot become ${to.mode} (${to.devices})`);
    if (from.mode === to.mode && from.devices === to.devices) return { row: project, job: null };
    const widen = widensInvitations(from.mode, to.mode);
    const claim = widen && leaseFree(project.reposAccessJobAt, now);
    const [updated] = await tx
      .update(projects)
      .set({
        workMode: to.mode,
        devices: to.devices,
        ...(widen ? { reposAccessRev: project.reposAccessRev + 1 } : {}),
        ...(claim ? { reposAccessJobAt: now } : {}),
      })
      .where(eq(projects.id, project.id))
      .returning();
    await audit(tx, {
      ...actor,
      action: "codespace.work_mode",
      subjectType: "project",
      subjectId: project.id,
      payload: { from: from.mode, to: to.mode, devices: { from: from.devices, to: to.devices } },
    });
    return { row: updated!, job: claim ? ({ projectId, lease: now.toISOString() } satisfies ProjectJob) : null };
  });
  await sendReposAccessJob(app, config, job);
  return row;
}

// ---------------------------------------------------------------- publish

/** One claimed student seat of the classroom in no group of the project (ADR-048). */
export interface Unassigned {
  enrollmentId: string;
  nom: string;
  prenom: string;
}

/**
 * The claimed STUDENT seats of the project's classroom in none of its groups:
 * a staff seat (ADR-018) and an unclaimed roster line never count
 * (F-PROJ-05, F-PROJ-06).
 */
export async function unassignedStudents(db: Db | Tx, project: Pick<ProjectRow, "id" | "classroomId">): Promise<Unassigned[]> {
  return db
    .select({ enrollmentId: enrollments.id, nom: staffShownNom, prenom: enrollments.prenom })
    .from(enrollments)
    .leftJoin(
      projectGroupMembers,
      and(eq(projectGroupMembers.enrollmentId, enrollments.id), eq(projectGroupMembers.projectId, project.id)),
    )
    .where(
      and(
        eq(enrollments.classroomId, project.classroomId),
        eq(enrollments.staff, false),
        isNotNull(enrollments.userId),
        isNull(projectGroupMembers.id),
      ),
    )
    .orderBy(staffShownNom, enrollments.prenom);
}

/** Opening a project needs its distribution built (ADR-062): `distribution_missing`. */
function distributionRefusal(project: ProjectRow): void {
  if (project.distributionFullName === null) {
    throw new ProjectError("distribution_missing", "The project's distribution repository is not built");
  }
}

/**
 * What a group project's opening refuses on its row, read FOR UPDATE in the
 * caller's transaction (F-PROJ-03): `no_group_set` (ADR-070 §7) and
 * `unassigned_students` (a claimed student in no group of its copy, or no
 * group at all, ADR-048; `students` the ones left out). Publish and Schedule
 * ask it; the ticker's publication of a scheduled project does not (ADR-127
 * §6: a case born after the schedule never blocks the opening).
 */
async function groupOpeningRefusal(tx: Tx, project: ProjectRow): Promise<void> {
  if (!project.groupMode) return;
  if (project.groupSetId === null) throw new ProjectError("no_group_set", "The group project names no group set");
  const left = await unassignedStudents(tx, project);
  const [group] = await tx.select({ id: projectGroups.id }).from(projectGroups).where(eq(projectGroups.projectId, project.id)).limit(1);
  if (left.length > 0 || !group) {
    throw new ProjectError(
      "unassigned_students",
      left.length > 0 ? `${left.length} student(s) in no group` : "The project has no group",
      { students: left },
    );
  }
}

/** The project's row, read FOR UPDATE in `tx`: a concurrent move is waited for, then seen. */
async function lockedProject(tx: Tx, projectId: string): Promise<ProjectRow> {
  const [project] = await tx.select().from(projects).where(eq(projects.id, projectId)).for("update");
  if (!project) throw notFoundError("project");
  return project;
}

/**
 * `POST …/schedule` (ADR-127): a draft becomes `scheduled` — announced to
 * its classroom, published by the ticker at its start. Refused as Publish
 * is (`distribution_missing`, {@link groupOpeningRefusal}'s `no_group_set`
 * and `unassigned_students`), plus `not_draft`, `project_archived` and
 * `classroom_archived` (its students could not load it: the once-ever
 * announcement would be spent for nothing), `start_past` (no date ahead: a
 * manual draft, or a date already past — Publish is the way) and
 * `deadline_past`. Audited `project.schedule`; once committed, the students
 * are told it opens (`project_scheduled`, once per project ever).
 */
export async function scheduleProject(db: Db, projectId: string, now: Date, actor: AuditActor): Promise<ProjectRow> {
  const row = await db.transaction(async (tx) => {
    const project = await lockedProject(tx, projectId);
    if (project.state !== "draft") throw new ProjectError("not_draft", "Only a draft is scheduled");
    if (project.archivedAt !== null) throw new ProjectError("project_archived", "An archived project is not scheduled");
    const [room] = await tx.select({ archivedAt: classrooms.archivedAt }).from(classrooms).where(eq(classrooms.id, project.classroomId));
    if (room?.archivedAt != null) throw new ProjectError("classroom_archived", "The classroom is archived");
    distributionRefusal(project);
    await groupOpeningRefusal(tx, project);
    if (!draftStartsLater(project, now)) throw new ProjectError("start_past", "The project has no start ahead");
    if (project.deadlineAt.getTime() <= now.getTime()) throw new ProjectError("deadline_past", "The deadline has passed");
    const [row] = await tx.update(projects).set({ state: "scheduled" }).where(eq(projects.id, project.id)).returning();
    await audit(tx, {
      ...actor,
      action: "project.schedule",
      subjectType: "project",
      subjectId: project.id,
      payload: { startAt: project.startAt.toISOString(), deadlineAt: project.deadlineAt.toISOString() },
    });
    return row!;
  });
  await announceScheduled(db, row, now);
  return row;
}

/**
 * A project back to a draft forgets its sync's message and heads (ADR-132 §10, §11): no
 * student reads a draft, and a later publication must not show an old one.
 */
const NO_SYNC_MESSAGE = { syncMessage: null, syncMessageAt: null, syncHeads: null };

/**
 * `POST …/unschedule` (ADR-127): a scheduled project back to a draft — off
 * the students' Upcoming, nobody told; `409 not_scheduled` otherwise.
 * Audited `project.unschedule`.
 */
export async function unscheduleProject(db: Db, projectId: string, actor: AuditActor): Promise<ProjectRow> {
  return db.transaction(async (tx) => {
    const project = await lockedProject(tx, projectId);
    if (project.state !== "scheduled") throw new ProjectError("not_scheduled", "The project is not scheduled");
    const [row] = await tx.update(projects).set({ state: "draft", ...NO_SYNC_MESSAGE }).where(eq(projects.id, project.id)).returning();
    await audit(tx, { ...actor, action: "project.unschedule", subjectType: "project", subjectId: project.id });
    return row!;
  });
}

/**
 * Opens a project: `published`, then the classroom's students told
 * (`project_published`, F-NOTIF-13) — once per project, since a project is
 * published once. By hand ({@link publishProject}) or by the ticker
 * ({@link autoPublishProject}).
 */
async function openProject(
  db: Db,
  projectId: string,
  now: Date,
  actor: AuditActor,
  by: "hand" | "ticker",
): Promise<ProjectRow> {
  const row = await db.transaction(async (tx) => {
    const project = await lockedProject(tx, projectId);
    if (by === "hand") {
      if (!projectBeforePublication(project.state)) throw new ProjectError("not_draft", "The project is already published");
      distributionRefusal(project);
      await groupOpeningRefusal(tx, project);
    } else {
      // The ticker's scan read no lock: re-judged here, under it, so a start moved later (or a deadline
      // moved earlier, or an archive) meanwhile is never published — the claim lost, like `not_draft` (invariant 5).
      const due =
        project.state === "scheduled" &&
        project.archivedAt === null &&
        project.startAt.getTime() <= now.getTime() &&
        project.deadlineAt.getTime() > now.getTime();
      if (!due) throw new ProjectError("not_draft", "The project is no longer due for its scheduled publication");
      distributionRefusal(project);
    }
    // By hand, the start is now and a duration counts from it (ADR-127 §9); the ticker keeps the scheduled start.
    const startAt = by === "hand" ? now : project.startAt;
    const deadlineAt = project.durationMinutes !== null ? new Date(now.getTime() + project.durationMinutes * 60_000) : project.deadlineAt;
    if (deadlineAt.getTime() <= now.getTime()) throw new ProjectError("deadline_past", "The deadline has passed");
    const [row] = await tx
      .update(projects)
      .set({ state: "published", startAt, deadlineAt })
      .where(eq(projects.id, project.id))
      .returning();
    if (deadlineAt.getTime() !== project.deadlineAt.getTime()) await rescheduleCheckpoints(tx, project.id, deadlineAt);
    await audit(tx, {
      ...actor,
      action: by === "ticker" ? "project.auto_publish" : "project.publish",
      subjectType: "project",
      subjectId: project.id,
      payload: { startAt: startAt.toISOString(), deadlineAt: deadlineAt.toISOString() },
    });
    return row!;
  });
  await announcePublished(db, row);
  return row;
}

/**
 * `POST …/publish` (F-PROJ-03, ADR-127 §9): a draft or a scheduled project
 * published now — its start is now, whatever date it held; a duration
 * counts from now, an absolute deadline is kept. Refused: `not_draft`
 * (published already), `distribution_missing`, {@link groupOpeningRefusal}'s, `deadline_past`.
 * Audited `project.publish`.
 */
export function publishProject(db: Db, projectId: string, now: Date, actor: AuditActor): Promise<ProjectRow> {
  return openProject(db, projectId, now, actor, "hand");
}

/**
 * The ticker's publication of a scheduled project at its start (M3-05,
 * ADR-127): its dates kept, audited `project.auto_publish` for the system.
 * It opens whatever its groups (§6: a student in no group meets `409
 * no_group` on Accept until placed); `not_draft` when it is no longer
 * scheduled (unscheduled, or published by another process meanwhile).
 */
export function autoPublishProject(db: Db, projectId: string, now: Date): Promise<ProjectRow> {
  return openProject(db, projectId, now, SYSTEM_ACTOR, "ticker");
}

// ---------------------------------------------------------------- archive, delete

/**
 * Archives or brings back a project (F-PROJ-16): out of the lists, reversibly. Audited when it changes.
 * The archive stops its groups for good (ADR-070 §4): an unarchive never makes its copy follow again.
 * An unarchived scheduled project whose deadline has passed comes back a draft (ADR-127).
 */
export async function setProjectArchived(
  db: Db,
  project: ProjectRow,
  archived: boolean,
  actor: AuditActor,
  now: Date,
): Promise<ProjectRow> {
  if ((project.archivedAt !== null) === archived) return project;
  // Unarchived, a scheduled project is armed again (ADR-127 §5): the ticker publishes one whose start passed
  // at its next tick — but never one whose deadline passed too, which would stay scheduled for ever: that
  // one comes back a draft.
  const stale = !archived && project.state === "scheduled" && project.deadlineAt.getTime() <= now.getTime();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(projects)
      .set({ archivedAt: archived ? now : null, ...(stale ? { state: "draft" as const, ...NO_SYNC_MESSAGE } : {}) })
      .where(eq(projects.id, project.id))
      .returning();
    if (archived) await stopProjects(tx, [project.id], now);
    await audit(tx, {
      ...actor,
      action: archived ? "project.archive" : "project.unarchive",
      subjectType: "project",
      subjectId: project.id,
      ...(stale ? { payload: { state: "draft" } } : {}),
    });
    return row!;
  });
}

/**
 * Deletes a project (D19, F-PROJ-16): its rows — repositories, runs, scores,
 * groups, by cascade — and its push receipts (N-DATA-03), in one
 * transaction. NEVER a repository on GitHub: the students' repositories,
 * the distribution repository and the source stay where they are. Refused,
 * `409 holds_student_work`, once a student repository is graded or the
 * project released (ADR-141), decided under the locks of this transaction
 * (`projectWork`): the archive is the way out of the lists then.
 */
export async function deleteProject(db: Db, project: ProjectRow, actor: AuditActor): Promise<void> {
  await db.transaction(async (tx) => {
    const refusal = await projectStudentWorkRefusal(tx, project.id);
    if (refusal) throw refusal;
    const receipts = await purgeProjectReceipts(tx, { projectId: project.id });
    await tx.delete(projects).where(eq(projects.id, project.id));
    await audit(tx, {
      ...actor,
      action: "project.delete",
      subjectType: "project",
      subjectId: project.id,
      payload: {
        name: project.name,
        slug: project.slug,
        source: project.sourceFullName,
        distribution: project.distributionFullName,
        receipts,
      },
    });
  });
}
