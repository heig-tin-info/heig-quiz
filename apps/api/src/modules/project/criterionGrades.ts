/**
 * The one writer of `project_criterion_grades` (ADR-106 §4), modelled on
 * `writeGradings` (`modules/grading/service.ts`): the evidence job writes
 * the automatic rows through it, the review job (L-02c) the llm rows, the
 * grading screen (L-02e) the teacher's.
 *
 * **A milestone's lock** (§5, L-02d): a row a milestone pass wrote carries
 * `locked_by_checkpoint_id` and `locked_at`; its criterion is then held
 * against every machine proposal (the final pass, a Regrade), and every row
 * that supersedes it — a teacher's correction, a validation — inherits the
 * lock.
 */
import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";

import {
  criteriaScore,
  currentCriterionRows,
  gradingInFlight,
  holdsCriterion,
  regradePower,
  repoValidation,
  storableText,
  type GradingInFlight,
  type ParsedCriteria,
  type RepoValidation,
} from "@quiz/domain";

import type { Db, Tx } from "../../db/client.js";
import { gradeDispatches, projectCriteria, projectCriterionGrades, projectRepos, projects } from "../../db/schema.js";
import { ProjectError, requireReleasedOwner } from "./errors.js";
import type { GradeWriter } from "./grades.js";

export type CriterionGradeRow = typeof projectCriterionGrades.$inferSelect;

/** What a standing reads of a row: the domain's `CriterionGradeLike`. */
const STANDING_COLUMNS = {
  id: projectCriterionGrades.id,
  repoId: projectCriterionGrades.repoId,
  criterionId: projectCriterionGrades.criterionId,
  points: projectCriterionGrades.points,
  source: projectCriterionGrades.source,
  state: projectCriterionGrades.state,
  rationale: projectCriterionGrades.rationale,
  reason: projectCriterionGrades.reason,
  createdAt: projectCriterionGrades.createdAt,
  lockedAt: projectCriterionGrades.lockedAt,
  passId: projectCriterionGrades.passId,
};
type StandingRow = Pick<CriterionGradeRow, keyof typeof STANDING_COLUMNS>;

/** Where a repository of a project graded by criteria stands (ADR-106 §7, §8). */
export interface CriteriaStanding {
  snapshot: ParsedCriteria;
  /** Its rows, superseded ones included (the domain reads the current ones). */
  rows: StandingRow[];
  validation: RepoValidation;
  /** The `criteria` final-score source: null until validated. */
  score: { points: number; max: number } | null;
}

/**
 * The standing of each of `repos` whose project is graded by `criteria`
 * and holds a snapshot, by repository id, in two reads whatever the count:
 * the snapshots, then the rows. A repository of a project in another mode
 * is absent — its rows, if a switch left any, count for nothing (§10).
 */
export async function criteriaStandings(db: Db | Tx, repos: readonly { id: string; projectId: string }[]): Promise<Map<string, CriteriaStanding>> {
  const standings = new Map<string, CriteriaStanding>();
  const projectIds = [...new Set(repos.map((r) => r.projectId))];
  if (projectIds.length === 0) return standings;
  const snapshots = await db
    .select({ projectId: projectCriteria.projectId, criteria: projectCriteria.criteria })
    .from(projectCriteria)
    .innerJoin(projects, eq(projects.id, projectCriteria.projectId))
    .where(and(inArray(projectCriteria.projectId, projectIds), eq(projects.gradingMode, "criteria")));
  const byProject = new Map(snapshots.map((s) => [s.projectId, s.criteria]));
  const graded = repos.filter((r) => byProject.has(r.projectId));
  if (graded.length === 0) return standings;
  const rows = await db
    .select(STANDING_COLUMNS)
    .from(projectCriterionGrades)
    .where(inArray(projectCriterionGrades.repoId, graded.map((r) => r.id)));
  for (const repo of graded) {
    const snapshot = byProject.get(repo.projectId)!;
    const own = rows.filter((r) => r.repoId === repo.id);
    standings.set(repo.id, { snapshot, rows: own, validation: repoValidation(snapshot, own), score: criteriaScore(snapshot, own) });
  }
  return standings;
}

/**
 * Of `repos` (the caller's live student repositories), those of a project
 * graded by criteria that are not validated (ADR-106 §8): what the release
 * waits for and the page's primary action reads. None in another mode.
 */
export function unvalidatedRepos(
  project: { gradingMode: string },
  repos: readonly { id: string }[],
  standings: ReadonlyMap<string, CriteriaStanding>,
): string[] {
  return repos.filter((repo) => awaitsValidation(project.gradingMode, standings.get(repo.id))).map((repo) => repo.id);
}

/** One repository waits for its validation: graded by criteria, and not every criterion validated (a missing standing included). */
export function awaitsValidation(gradingMode: string, standing: CriteriaStanding | undefined): boolean {
  return gradingMode === "criteria" && standing?.validation.validated !== true;
}

/** A repository's standing rows, as a hold reads them (`holdsCriterion`). */
async function standingRows(db: Db | Tx, repoId: string) {
  return db
    .select({
      criterionId: projectCriterionGrades.criterionId,
      source: projectCriterionGrades.source,
      state: projectCriterionGrades.state,
      locked: sql<boolean>`${projectCriterionGrades.lockedByCheckpointId} is not null`,
      passId: projectCriterionGrades.passId,
    })
    .from(projectCriterionGrades)
    .where(and(eq(projectCriterionGrades.repoId, repoId), ne(projectCriterionGrades.state, "superseded")));
}

type PassRow = typeof gradeDispatches.$inferSelect;

/**
 * The latest pass that is not a milestone's of each of `repoIds`, with its
 * project's last release, by repository (absent without one): what the
 * Regrade power (`regradePower`) and the grading in progress
 * (`gradingInFlight`) weigh. `lock`: the projects' rows share-locked (a
 * writer's transaction), so no `DISTINCT ON` — the newest row of each
 * repository is kept here.
 */
async function latestPasses(db: Db | Tx, repoIds: readonly string[], lock = false): Promise<Map<string, { pass: PassRow; releasedAt: Date | null }>> {
  const latest = new Map<string, { pass: PassRow; releasedAt: Date | null }>();
  if (repoIds.length === 0) return latest;
  const query = db
    .select({ pass: gradeDispatches, releasedAt: projects.releasedAt })
    .from(gradeDispatches)
    .innerJoin(projectRepos, eq(projectRepos.id, gradeDispatches.repoId))
    .innerJoin(projects, eq(projects.id, projectRepos.projectId))
    .where(and(inArray(gradeDispatches.repoId, [...repoIds]), isNull(gradeDispatches.checkpointId)))
    .orderBy(desc(gradeDispatches.createdAt), desc(gradeDispatches.id))
    .$dynamic();
  for (const row of await (lock ? query.for("share", { of: projects }) : query)) {
    if (!latest.has(row.pass.repoId)) latest.set(row.pass.repoId, row);
  }
  return latest;
}

/**
 * The repository's pass holding the Regrade power (`regradePower`, ADR-132
 * §5), read from the database, never from a job: its latest pass that is
 * not a milestone's, when it is a Regrade claimed after the project's last
 * release; null otherwise. The project's row is share-locked: in a writer's
 * transaction, a release (which takes it for update) waits for the write,
 * or the write sees the release.
 */
async function regradePass(db: Db | Tx, repoId: string): Promise<string | null> {
  const latest = (await latestPasses(db, [repoId], true)).get(repoId);
  return latest && regradePower(latest.pass, latest.releasedAt) ? latest.pass.id : null;
}

/**
 * The machine correction in progress of each of `repoIds` (#1145,
 * `gradingInFlight`), by repository — absent when none: its latest pass
 * that is not a milestone's, on the server's clock. Only a schema-3
 * snapshot has CI passes; a schema-2 Regrade never replaces a validated
 * row (ADR-106 §4), so nothing waits.
 */
export async function gradingInFlightOf(
  db: Db | Tx,
  snapshot: Pick<ParsedCriteria, "schemaVersion">,
  repoIds: readonly string[],
  now: Date,
): Promise<Map<string, GradingInFlight>> {
  const inFlight = new Map<string, GradingInFlight>();
  if (snapshot.schemaVersion !== 3) return inFlight;
  for (const [repoId, { pass }] of await latestPasses(db, repoIds)) {
    const stage = gradingInFlight(pass, now);
    if (stage) inFlight.set(repoId, stage);
  }
  return inFlight;
}

/** What a hold weighs of an input (`holdsCriterion`): whether its pass holds the Regrade power, and its failure reason. */
const proposal = (input: Pick<CriterionGradeInput, "passId" | "reason">, power: string | null) => ({
  regrade: input.passId !== null && input.passId === power,
  reason: input.reason,
});

/**
 * The criteria of a repository on which a result of `passId` would not be
 * written (`holdsCriterion`): a standing teacher's or locked row (a
 * milestone's, §5), a validated one unless the pass holds the Regrade power
 * (ADR-132 §5), and a row of that pass (a job run twice proposes nothing
 * again). The callers' check only spares a needless call; the writer
 * decides again under its lock.
 */
export async function heldCriteria(db: Db | Tx, repoId: string, passId?: string): Promise<Set<string>> {
  const [rows, power] = await Promise.all([standingRows(db, repoId), passId === undefined ? null : regradePass(db, repoId)]);
  const result = proposal({ passId: passId ?? null, reason: null }, power);
  return new Set(rows.filter((r) => (passId !== undefined && r.passId === passId) || holdsCriterion(r, result)).map((r) => r.criterionId));
}

/**
 * A deadline moved later before the release (ADR-106 §5, §6; F-PROJ-09's
 * reopen): the final pass's rows of the reopened repositories — the
 * machine's (`auto`, `llm`) standing rows, proposed or validated, so their
 * validations are undone — superseded, with no successor: the next
 * freeze's pass proposes again. A teacher's row and a milestone's locked
 * row stay. In the caller's transaction, which holds the repositories'
 * rows.
 */
export async function supersedeProposals(tx: Tx, repoIds: readonly string[]): Promise<number> {
  if (repoIds.length === 0) return 0;
  const rows = await tx
    .update(projectCriterionGrades)
    .set({ state: "superseded" })
    .where(
      and(
        inArray(projectCriterionGrades.repoId, [...repoIds]),
        ne(projectCriterionGrades.state, "superseded"),
        inArray(projectCriterionGrades.source, ["auto", "llm"]),
        isNull(projectCriterionGrades.lockedByCheckpointId),
      ),
    )
    .returning({ id: projectCriterionGrades.id });
  return rows.length;
}

/** One criterion's new row. */
export interface CriterionGradeInput {
  criterionId: string;
  points: number;
  max: number;
  source: CriterionGradeRow["source"];
  state: "proposed" | "validated";
  rationale?: string | null;
  reason?: CriterionGradeRow["reason"];
  passId: string | null;
  createdBy?: string | null;
  /** A milestone pass's lock (§5); a row without one inherits the lock of the row it supersedes. */
  lockedByCheckpointId?: string | null;
  lockedAt?: Date | null;
}

/**
 * Writes one row per input for the repository, in one transaction under
 * the repository row's lock and two statements: the rows they replace
 * superseded (`UPDATE … RETURNING`), then one insert, each new row pointing
 * at the newest row its criterion lost.
 *
 * - A `manual` input — a teacher's row, in the state it carries — and a
 *   `validated` one supersede everything standing on their criterion,
 *   whatever its source or state.
 * - A machine's `proposed` input is DROPPED when a standing row holds its
 *   criterion (`holdsCriterion`: a teacher's or locked row; a validated one,
 *   unless the input is a result of the pass holding the Regrade power —
 *   whose failure, in turn, replaces no machine row, ADR-132 §5), and
 *   supersedes the rest — read under the lock, so a teacher's row written
 *   while a model was being asked always wins (the callers' own check only
 *   spares a needless call). A failure dropped so is recorded on its pass
 *   (`grade_dispatches.kept_failures`), for the staff's line (§6).
 *
 * A new row without a lock of its own keeps the lock of a row it
 * supersedes (§5): a teacher's correction or a validation of a locked row
 * stays locked. A criterion appears at most once per call. The rows written
 * come back in the order of `inputs`.
 *
 * `staff`: a staff member's write — on a released project, the course
 * owner's alone (ADR-139 §13, closing ADR-135 §9's follow-up), read again
 * here under the project's share lock, which the release's update waits
 * for (`403 owner_required`: the route's loader chose the role from the
 * project as it read it). `after` runs in the same transaction once the
 * rows are written: what a contestation's answer records beside them.
 * Given a caller's transaction (a CI pass's settlement), its own is a
 * savepoint inside it: the caller's commit makes the rows.
 */
export async function writeCriterionGrades(
  db: Db | Tx,
  repoId: string,
  all: readonly CriterionGradeInput[],
  now: Date,
  options: { staff?: Pick<GradeWriter, "owner">; after?: ((tx: Tx, rows: CriterionGradeRow[]) => Promise<void>) | undefined } = {},
): Promise<CriterionGradeRow[]> {
  if (new Set(all.map((i) => i.criterionId)).size !== all.length) {
    throw new Error("writeCriterionGrades: a criterion appears twice in one call");
  }
  if (all.length === 0) return [];
  return db.transaction(async (tx) => {
    // The project's row first, then the repository's: a release's order.
    if (options.staff) await assertReleasedOwner(tx, [repoId], options.staff);
    const power = await regradePass(tx, repoId);
    await lockRepos(tx, [repoId]);
    const rows = await writeLocked(tx, repoId, all, now, power);
    await options.after?.(tx, rows);
    return rows;
  });
}

/**
 * Every criterion write of a staff member on a RELEASED project is the
 * course owner's (ADR-139 §13, ADR-135 §9 as amended): the projects of
 * `repoIds` share-locked — before any repository, a release's order — and
 * read again, so a release committed since the route's loader is seen.
 */
async function assertReleasedOwner(tx: Tx, repoIds: readonly string[], staff: Pick<GradeWriter, "owner">): Promise<void> {
  if (staff.owner) return;
  // No filter on the release here: a row a release holds is waited for, then read as it committed.
  const rows = await tx
    .select({ releasedAt: projects.releasedAt })
    .from(projects)
    .innerJoin(projectRepos, eq(projectRepos.projectId, projects.id))
    .where(inArray(projectRepos.id, [...repoIds]))
    .for("share", { of: projects });
  for (const row of rows) requireReleasedOwner(row, staff);
}

/** The repositories' rows locked, in a stable order (two writers never wait on each other crosswise). */
export async function lockRepos(tx: Tx, repoIds: readonly string[]) {
  return tx
    .select({ id: projectRepos.id, frozenAt: projectRepos.frozenAt })
    .from(projectRepos)
    .where(inArray(projectRepos.id, [...repoIds]))
    .orderBy(projectRepos.id)
    .for("update");
}

/** {@link writeCriterionGrades}'s supersede-and-insert, under the lock its caller holds; `power` the pass holding the Regrade power. */
async function writeLocked(tx: Tx, repoId: string, all: readonly CriterionGradeInput[], now: Date, power: string | null): Promise<CriterionGradeRow[]> {
  const overrides = (i: CriterionGradeInput) => i.source === "manual" || i.state === "validated";
  const standing = await standingRows(tx, repoId);
  const inputs = all.filter((i) => overrides(i) || !standing.some((r) => r.criterionId === i.criterionId && holdsCriterion(r, proposal(i, power))));
  // On a CI pass, what the staff's line names (ADR-132 §6): a failure that left a row standing; cleared once the pass writes its criterion.
  const proposals = all.filter((i) => !overrides(i) && i.passId !== null);
  for (const passId of new Set(proposals.map((i) => i.passId!))) {
    const own = proposals.filter((i) => i.passId === passId);
    const kept = Object.fromEntries(own.filter((i) => i.reason && !inputs.includes(i)).map((i) => [i.criterionId, i.reason]));
    const written = JSON.stringify(own.filter((i) => inputs.includes(i)).map((i) => i.criterionId));
    await tx
      .update(gradeDispatches)
      .set({
        keptFailures: sql`(coalesce(${gradeDispatches.keptFailures}, '{}'::jsonb) - array(select jsonb_array_elements_text(${written}::jsonb))) || ${JSON.stringify(kept)}::jsonb`,
      })
      .where(and(eq(gradeDispatches.id, passId), isNotNull(gradeDispatches.nonce)));
  }
  if (inputs.length === 0) return [];
  // Every standing row of a criterion kept is one its input replaces: the filter above, under the same lock, left no other.
  const superseded = await tx
    .update(projectCriterionGrades)
    .set({ state: "superseded" })
    .where(
      and(
        eq(projectCriterionGrades.repoId, repoId),
        ne(projectCriterionGrades.state, "superseded"),
        inArray(
          projectCriterionGrades.criterionId,
          inputs.map((i) => i.criterionId),
        ),
      ),
    )
    .returning({
      id: projectCriterionGrades.id,
      criterionId: projectCriterionGrades.criterionId,
      createdAt: projectCriterionGrades.createdAt,
      lockedByCheckpointId: projectCriterionGrades.lockedByCheckpointId,
      lockedAt: projectCriterionGrades.lockedAt,
    });
  // The newest row each criterion lost, and its lock: every standing row of a locked criterion carries it.
  const previous = new Map<string, (typeof superseded)[number]>();
  for (const row of superseded) {
    const held = previous.get(row.criterionId);
    if (!held || row.createdAt >= held.createdAt) previous.set(row.criterionId, row);
  }
  return tx
    .insert(projectCriterionGrades)
    .values(
      inputs.map((input) => {
        const lost = previous.get(input.criterionId);
        return {
          ...input,
          // A teacher's, a model's or a token's text: a NUL would refuse the whole write (`storableText`).
          ...(input.rationale ? { rationale: storableText(input.rationale) } : {}),
          id: randomUUID(),
          repoId,
          supersedesId: lost?.id ?? null,
          lockedByCheckpointId: input.lockedByCheckpointId ?? lost?.lockedByCheckpointId ?? null,
          lockedAt: input.lockedAt ?? lost?.lockedAt ?? null,
          createdAt: now,
        };
      }),
    )
    .returning();
}

/**
 * Validate (ADR-106 §8), the writer's own transition: in ONE transaction
 * holding every repository's row, each re-read — frozen for good (`409
 * not_frozen`) and every criterion of `snapshot` with a current row (`409
 * criteria_incomplete` naming every repository and criterion without one:
 * nothing is validated) — then each current proposal superseded by a
 * validated copy (its points, source, rationale, reason and pass) through
 * the same supersede-and-insert; on a released project, the owner's alone
 * (`staff`, {@link assertReleasedOwner}).
 *
 * A repository with something to validate whose machine correction is in
 * progress (#1145, {@link gradingInFlightOf}, read under the lock: a pass
 * claimed or settled before it is seen) is left out — its results would
 * replace the rows validated — and returned: the caller refuses or counts
 * it. Answers, by repository validated, how many rows it validated (0:
 * nothing was left to validate), and the repositories left out.
 */
export async function validateProposals(
  db: Db,
  repoIds: readonly string[],
  snapshot: Pick<ParsedCriteria, "leaves" | "schemaVersion">,
  now: Date,
  staff: Pick<GradeWriter, "owner">,
): Promise<{ validated: Map<string, number>; inProgress: string[] }> {
  return db.transaction(async (tx) => {
    await assertReleasedOwner(tx, repoIds, staff);
    const locked = await lockRepos(tx, repoIds);
    if (locked.length < repoIds.length || locked.some((r) => r.frozenAt === null)) {
      throw new ProjectError("not_frozen", "A repository is validated once its deadline and grace have passed");
    }
    const rows = await tx
      .select()
      .from(projectCriterionGrades)
      .where(and(inArray(projectCriterionGrades.repoId, [...repoIds]), ne(projectCriterionGrades.state, "superseded")));
    const inFlight = await gradingInFlightOf(tx, snapshot, repoIds, now);
    const all = repoIds.map((repoId) => {
      const own = rows.filter((r) => r.repoId === repoId);
      return { repoId, own, validation: repoValidation(snapshot, own) };
    });
    // In progress counts only with something to validate: a validated repository being regraded stays idempotent.
    const busy = (s: (typeof all)[number]) => inFlight.has(s.repoId) && !s.validation.validated;
    const inProgress = all.filter(busy).map((s) => s.repoId);
    const standing = all.filter((s) => !busy(s));
    const incomplete = standing.filter((s) => s.validation.missing.length > 0).map((s) => ({ repoId: s.repoId, missing: s.validation.missing }));
    if (incomplete.length > 0) {
      throw new ProjectError("criteria_incomplete", "A criterion without points is written by a teacher before the validation", { repos: incomplete });
    }
    const validated = new Map<string, number>();
    for (const { repoId, own, validation } of standing) {
      const current = currentCriterionRows(own);
      const inputs = validation.proposed.map((criterionId): CriterionGradeInput => {
        const { points, max, source, rationale, reason, passId, createdBy } = current.get(criterionId)!;
        return { criterionId, points, max, source, state: "validated", rationale, reason, passId, createdBy };
      });
      validated.set(repoId, inputs.length === 0 ? 0 : (await writeLocked(tx, repoId, inputs, now, null)).length);
    }
    return { validated, inProgress };
  });
}
