/**
 * The platform's analysis of a project criterion's contestation (ADR-139
 * §14, amendment of 2026-12-11): a member of the course's staff asks, the
 * model reads the repository and the student's reason, and its answer is
 * stored as the ONE proposal of §14 — the one an MCP assistant stores
 * (`proposals.ts`) — which the course owner confirms, edits or discards.
 * Nothing reaches a student before the owner confirms it.
 *
 * - The launch ({@link launchContestationAnalysis}) takes the
 *   contestation's lease by one conditional UPDATE: an open contestation,
 *   no analysis whose lease holds (`analysisFree`, `ANALYSIS_LEASE_MS`);
 *   else `409 analysis_running` or `409 not_open`. A project its CI does not
 *   grade (`ciGraded`: a schema-2 snapshot) is `409 analysis_unavailable`.
 *   pg-boss does not dedupe: the lease does.
 * - The job ({@link runContestationAnalysis}, `project.contestation-analysis`,
 *   no retry) reads, for every kind of criterion (automatic, llm,
 *   teacher-only), the material the review pass reads (`ciMaterial`: the
 *   sources at the graded commit of the criterion's row in force, the
 *   accepted CI logs) with the root README first, the counted pushes, the
 *   criterion and its grading in force; masks the texts as an assistant's
 *   read masks them (`assistantMasks`), the material as the review pass
 *   (`masker`); asks the model once, billed to the person who launched it
 *   (purpose `contestation`, within their daily share, ADR-058).
 * - Its reply is written as an assistant's proposal is
 *   (`proposeProjectResolution`), its points clamped into the criterion's
 *   range: only once it passes the owner's own rules
 *   (`ProjectContestationResolveBody`, `assertAcceptable`), otherwise
 *   `grader_error`; by compare-and-set — the contestation still open, the
 *   lease still this job's, the proposal standing the one standing at the
 *   launch — so an MCP proposal, a discard or an answer arriving meanwhile
 *   wins. Its grading-at-proposal is the row the model READ: a grading that
 *   moved since shows the proposal stale. Audited `contestation.propose`
 *   (`proposalAudit`, `analysis: true`, the model), the launcher the actor.
 * - A failure is recorded on the contestation (`analysis_failure`), never
 *   a proposal; nothing is audited for it nor for the launch.
 *
 * Every column of the analysis is the staff's (`analysisViewOf`); the
 * student payloads read `studentProjectContestationOf`, which names none.
 */
import type { FastifyInstance } from "fastify";
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";

import { ProjectContestationResolveBody } from "@quiz/contracts";
import {
  awardedRange,
  clampAwarded,
  currentCriterionRows,
  effectiveDeadline,
  round2,
  type CriteriaLeaf,
  type CriterionReason,
  type ParsedCriteria,
} from "@quiz/domain";

import { audit } from "../../audit.js";
import type { AppConfig } from "../../config.js";
import type { Db } from "../../db/client.js";
import { gradeDispatches, projectContestations, projectCriteria, projectRepos, projects } from "../../db/schema.js";
import { CONTESTATION_ANALYSIS_QUEUE } from "../../jobs.js";
import { llmFailure, type ContestationAnalysisOutcome, type ContestationAnalysisRequest } from "../llm/service.js";
import { attributedReceipts } from "./commits.js";
import { analysisFree, answered, type ProjectContestationRecord } from "./contestations.js";
import { ciGraded, ciGradedBy } from "./criteria.js";
import { criteriaStandings } from "./criterionGrades.js";
import { ProjectError } from "./errors.js";
import { assistantMasks, type Mask } from "./mask.js";
import { finalScope } from "./milestone.js";
import { proposalAudit, proposeProjectResolution } from "./proposals.js";
import { hintProjectStaff, repoWithProject, type RepoRow } from "./repos.js";
import { ciMaterial } from "./reviewPass.js";
import type { ProjectRow } from "./views.js";

/** The `project.contestation-analysis` job's data: the contestation, the lease it holds, who launched it, the proposal standing then. */
export interface AnalysisJob {
  contestationId: string;
  /** `analysis_started_at` as the launch wrote it: the job's identity. */
  lease: string;
  /** The member of the staff who asked: billed, and the actor of the audit. */
  userId: string;
  /** The `proposed_at` standing at the launch (null: none): a proposal written since wins. */
  proposedAt: string | null;
}

/** What a job came to: a proposal stored, a result dropped (another answer or proposal won), or the reason of a failure. */
export type AnalysisOutcome = "proposed" | "dropped" | CriterionReason;

/** The root README, whatever its case and extension: read besides the sources, first. */
export const isRootReadme = (path: string): boolean => /^readme(\.[^/]*)?$/i.test(path);

/** How many pushes the model reads, the latest. */
const PUSHES_MAX = 100;

/** `409 analysis_unavailable`: the project is not graded by its CI (a schema-3 snapshot). */
const unavailable = () => new ProjectError("analysis_unavailable", "Only a project graded by a schema-3 criteria file may be analysed");

/**
 * Takes the contestation's lease for an analysis (`409 analysis_running`
 * while one holds it, `409 not_open` once answered, `409
 * analysis_unavailable` on a project not graded by a schema-3 snapshot),
 * its last failure cleared. The job's data.
 */
export async function launchContestationAnalysis(
  db: Db,
  input: { project: ProjectRow; contestation: ProjectContestationRecord; userId: string; now: Date },
): Promise<AnalysisJob> {
  const { project, contestation, userId, now } = input;
  if (!(await ciGraded(db, project))) throw unavailable();
  if (contestation.state !== "open") throw answered();
  const c = projectContestations;
  const [row] = await db
    .update(c)
    .set({ analysisStartedAt: now, analysisFailure: null })
    .where(and(eq(c.id, contestation.id), eq(c.state, "open"), analysisFree(now)))
    .returning();
  if (!row) {
    const [again] = await db.select().from(c).where(eq(c.id, contestation.id));
    if (again?.state !== "open") throw answered();
    throw new ProjectError("analysis_running", "An analysis of this contestation is running");
  }
  return { contestationId: row.id, lease: now.toISOString(), userId, proposedAt: row.proposedAt?.toISOString() ?? null };
}

/** The lease is still `job`'s: the contestation's `analysis_started_at` is the one it took. */
const leased = (job: AnalysisJob) =>
  and(eq(projectContestations.id, job.contestationId), eq(projectContestations.analysisStartedAt, new Date(job.lease)));

/** Gives the lease back, with why when it failed; nothing when it is no longer the job's. */
async function release(db: Db, job: AnalysisJob, failure: CriterionReason | null): Promise<void> {
  await db
    .update(projectContestations)
    .set({ analysisStartedAt: null, analysisFailure: failure })
    .where(leased(job));
}

/**
 * The grade dispatch whose graded commit the model reads: the pass that
 * wrote the criterion's row in force, else (a teacher's row, a pass since
 * forgotten) the repository's latest settled one; null when none.
 */
async function readPass(db: Db, repo: RepoRow, passId: string | null): Promise<string | null> {
  const d = gradeDispatches;
  if (passId !== null) {
    const [own] = await db.select({ id: d.id }).from(d).where(and(eq(d.id, passId), eq(d.repoId, repo.id)));
    if (own) return own.id;
  }
  const [latest] = await db
    .select({ id: d.id })
    .from(d)
    .where(and(eq(d.repoId, repo.id), isNotNull(d.closedAt)))
    .orderBy(desc(d.createdAt))
    .limit(1);
  return latest?.id ?? null;
}

/**
 * The repository's pushes as the platform counts them (`attributedReceipts`:
 * no bot's, no collection's), the latest {@link PUSHES_MAX}: when, how
 * many commits, by which member — numbered, never named — and the
 * deadline. What a criterion on the commit history may be checked
 * against; nothing of a commit's content or identity.
 */
async function pushHistory(db: Db, project: ProjectRow, repo: RepoRow): Promise<string> {
  const deadline = `Deadline: ${effectiveDeadline(repo, project).toISOString()}.`;
  if (repo.githubRepoId === null) return `${deadline}\nPushes: none recorded.`;
  const receipts = [...((await attributedReceipts(db, [repo.githubRepoId])).get(repo.githubRepoId) ?? [])]
    .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
    .slice(-PUSHES_MAX);
  if (receipts.length === 0) return `${deadline}\nPushes: none recorded.`;
  const members = new Map<number, number>();
  const lines = receipts.map((r) => {
    const by = (r.authors ?? []).map((a) => {
      if (!members.has(a.id)) members.set(a.id, members.size + 1);
      return `member ${members.get(a.id)}: ${a.n}`;
    });
    const commits = r.commits === null ? "commits not counted" : `${r.commits} commit${r.commits === 1 ? "" : "s"}`;
    return `- ${r.receivedAt.toISOString()}: ${commits}${by.length > 0 ? ` (${by.join(", ")})` : ""}`;
  });
  return `${deadline}\nPushes received by the platform, oldest first:\n${lines.join("\n")}`;
}

/** The criterion contested as the snapshot holds it; out of it, its range at the filing (it can then only be refused). */
const leafOf = (snapshot: ParsedCriteria, c: ProjectContestationRecord): CriteriaLeaf | undefined =>
  snapshot.leaves.find((leaf) => leaf.id === c.criterionId);

/**
 * The model's reply as the owner's answer, or null when it is none (the
 * owner's own contract): points only accepting, clamped into the range.
 * The owner's own rule (`assertAcceptable`) is the write's.
 */
export function proposalOf(
  outcome: Pick<ContestationAnalysisOutcome, "verdict" | "reply" | "points" | "rationale">,
  leaf: CriteriaLeaf | undefined,
): ProjectContestationResolveBody | null {
  const points = outcome.verdict === "accepted" && leaf && outcome.points !== null ? round2(clampAwarded(leaf, outcome.points)) : undefined;
  const parsed = ProjectContestationResolveBody.safeParse({
    verdict: outcome.verdict,
    reply: outcome.reply,
    ...(points === undefined ? {} : { points, ...(outcome.rationale ? { rationale: outcome.rationale } : {}) }),
  });
  return parsed.success ? parsed.data : null;
}

/** What the job read before asking, or why it cannot ask. */
type Read = { request: ContestationAnalysisRequest; leaf: CriteriaLeaf | undefined; gradeRead: string | null } | { reason: CriterionReason };

/** The request the model reads, masked; or why there is none. */
async function readRequest(
  app: FastifyInstance,
  config: AppConfig,
  loaded: { repo: RepoRow; project: ProjectRow; snapshot: ParsedCriteria; contestation: ProjectContestationRecord },
): Promise<Read> {
  const { repo, project, snapshot, contestation } = loaded;
  const db = app.db;
  const leaf = leafOf(snapshot, contestation);
  const range = leaf ?? { maxPoints: contestation.maxAtFiling, ...(contestation.bonusAtFiling === null ? {} : { bonusPoints: contestation.bonusAtFiling }) };
  const current = currentCriterionRows((await criteriaStandings(db, [repo])).get(repo.id)?.rows ?? []).get(contestation.criterionId);
  const passId = await readPass(db, repo, current?.passId ?? null);
  if (passId === null) return { reason: "no_commit" };
  const scope = finalScope(snapshot.leaves);
  const material = await ciMaterial(app, config, { repo, project, snapshot, scope }, passId, isRootReadme);
  if (typeof material !== "string") return material;
  const mask: Mask = (await assistantMasks(db, project, [repo]))(repo);
  const [low, high] = awardedRange(range);
  return {
    leaf,
    gradeRead: current?.id ?? null,
    request: {
      context: snapshot.grading.context,
      criterion: {
        id: contestation.criterionId,
        description: leaf?.description ?? contestation.criterionDescription,
        prompt: leaf?.prompt ?? null,
        command: leaf?.command ? leaf.command.join(" ") : null,
        low,
        high,
      },
      grading: current ? { points: current.points, rationale: current.rationale === null ? null : mask(current.rationale) } : null,
      reason: mask(contestation.reason),
      material: `${material}\n\n${await pushHistory(db, project, repo)}`,
    },
  };
}

/** The model's proposal, or why there is none. */
async function analyse(
  app: FastifyInstance,
  config: AppConfig,
  loaded: { repo: RepoRow; project: ProjectRow; snapshot: ParsedCriteria; contestation: ProjectContestationRecord },
  job: AnalysisJob,
): Promise<{ body: ProjectContestationResolveBody; gradeRead: string | null; model: string } | { reason: CriterionReason }> {
  if (!ciGradedBy(loaded.project, loaded.snapshot.schemaVersion)) return { reason: "grader_error" };
  const llm = app.llm;
  if (!llm) return { reason: "llm_not_configured" };
  const read = await readRequest(app, config, loaded);
  if ("reason" in read) return read;
  let outcome: ContestationAnalysisOutcome;
  try {
    outcome = await llm.analyseContestation(read.request, job.userId);
  } catch (err) {
    const reason = llmFailure(err);
    if (reason === "grader_error") app.log.error({ err, contestation: job.contestationId }, "contestation analysis: llm call failed");
    return { reason };
  }
  const body = proposalOf(outcome, read.leaf);
  if (body === null) {
    app.log.warn({ contestation: job.contestationId }, "contestation analysis: the reply is no answer the owner could confirm");
    return { reason: "grader_error" };
  }
  return { body, gradeRead: read.gradeRead, model: outcome.model };
}

/**
 * The `project.contestation-analysis` job: one model call, its proposal
 * stored by compare-and-set, or its failure recorded; the lease given back
 * either way, the staff's screens told. Nothing when the lease is no longer
 * the job's (expired and retaken).
 */
export async function runContestationAnalysis(app: FastifyInstance, config: AppConfig, job: AnalysisJob): Promise<AnalysisOutcome> {
  const db = app.db;
  const [held] = await db
    .select({ contestation: projectContestations, projectId: projectRepos.projectId })
    .from(projectContestations)
    .innerJoin(projectRepos, eq(projectRepos.id, projectContestations.repoId))
    .where(leased(job));
  if (!held) return "dropped";
  const { contestation, projectId } = held;
  const [row] = await repoWithProject(db, { snapshot: projectCriteria.criteria })
    .innerJoin(projectCriteria, eq(projectCriteria.projectId, projects.id))
    .where(eq(projectRepos.id, contestation.repoId));
  let outcome: AnalysisOutcome;
  if (contestation.state !== "open") {
    await release(db, job, null);
    outcome = "dropped";
  } else if (!row) {
    // The project or its snapshot gone since the launch.
    await release(db, job, "grader_error");
    outcome = "grader_error";
  } else {
    const loaded = { ...row, contestation };
    let result: Awaited<ReturnType<typeof analyse>>;
    try {
      result = await analyse(app, config, loaded, job);
    } catch (err) {
      app.log.error({ err, contestation: job.contestationId }, "contestation analysis failed");
      result = { reason: "grader_error" };
    }
    outcome = "reason" in result ? result.reason : await store(app, job, loaded, result);
    if (outcome !== "proposed") await release(db, job, outcome === "dropped" ? null : outcome);
  }
  await hintProjectStaff(db, [projectId]);
  return outcome;
}

/**
 * The proposal written as an assistant's is (`proposeProjectResolution`),
 * over the one standing at the launch if it still stands, the contestation
 * still open and the lease still the job's; the lease given back with it.
 * Dropped otherwise: what arrived meanwhile wins. A proposal the owner
 * could not confirm (`assertAcceptable`) is `grader_error`.
 */
async function store(
  app: FastifyInstance,
  job: AnalysisJob,
  loaded: { repo: RepoRow; project: ProjectRow; contestation: ProjectContestationRecord },
  result: { body: ProjectContestationResolveBody; gradeRead: string | null; model: string },
): Promise<AnalysisOutcome> {
  const c = projectContestations;
  const proposal = { ...loaded, body: result.body, now: app.clock.now() };
  let written: ProjectContestationRecord | null;
  try {
    written = await proposeProjectResolution(app.db, {
      ...proposal,
      userId: job.userId,
      guard: {
        still: and(leased(job), job.proposedAt === null ? isNull(c.proposedAt) : eq(c.proposedAt, new Date(job.proposedAt)))!,
        grade: result.gradeRead,
      },
    });
  } catch (err) {
    if (!(err instanceof ProjectError)) throw err;
    if (err.code === "not_open") return "dropped";
    app.log.warn({ contestation: job.contestationId, code: err.code }, "contestation analysis: the reply is no answer the owner could confirm");
    return "grader_error";
  }
  if (!written) return "dropped";
  await audit(app.db, { actorUserId: job.userId, actorType: "user", ...proposalAudit(proposal, { model: result.model }) });
  return "proposed";
}

/**
 * Sends the job, or (no queue: `JOBS_DISABLED=1`, the tests) runs it here.
 * A send that fails gives the lease back: no job would ever end it.
 */
export async function sendContestationAnalysis(app: FastifyInstance, config: AppConfig, job: AnalysisJob): Promise<void> {
  if (!app.boss) {
    await runContestationAnalysis(app, config, job);
    return;
  }
  try {
    await app.boss.send(CONTESTATION_ANALYSIS_QUEUE, job);
  } catch (err) {
    await release(app.db, job, null);
    throw err;
  }
}
