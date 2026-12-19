/**
 * The criteria table of a repository graded by criteria (ADR-106 §6): the
 * report, rendered on read from the current rows of
 * `project_criterion_grades` by ONE function with an audience — the
 * staff's grading screen (§8) and the student view (§9) — never stored.
 * A rationale is plain text: carried as the string it is, never turned into
 * markup here or anywhere (N-SEC-14's rule); the screens escape it.
 */
import { GRADING_SOURCES, GRADING_STATES } from "./batchable.js";
import { criteriaTotals, type CriteriaLeaf } from "./criteria.js";
import { EVIDENCE_STATUSES } from "./evidence.js";

/**
 * Why a criterion's row is a 0-point proposal (ADR-106 §3, §4): no
 * evidence (an evidence status), the CI's graded run gave none (ADR-119
 * §6: a protected file differs, `ci_tampered`; no accepted run or no
 * valid result, `no_result`; the repository cannot run Actions,
 * `ci_unavailable`), or the LLM pass failed (ADR-063 §2's reasons). Staff
 * only: a student never reads one (§9).
 */
export const CRITERION_REASONS = [
  ...EVIDENCE_STATUSES.filter((s) => s !== "ok"),
  "ci_tampered",
  "no_result",
  "ci_unavailable",
  "llm_budget",
  "llm_not_configured",
  "grader_error",
] as const;
export type CriterionReason = (typeof CRITERION_REASONS)[number];

/** A row's state in the table: none yet, indicative (a student's not-yet-final points), or the row's own. */
export const CRITERIA_TABLE_STATES = ["empty", "indicative", "proposed", "validated"] as const;
export type CriteriaTableState = (typeof CRITERIA_TABLE_STATES)[number];

export type CriteriaTableAudience = "staff" | "student";

/** A stored row, as the table reads it. */
export interface CriterionGradeLike {
  criterionId: string;
  points: number;
  source: (typeof GRADING_SOURCES)[number];
  state: (typeof GRADING_STATES)[number];
  rationale: string | null;
  reason: CriterionReason | null;
  createdAt: Date;
  /** A milestone's lock (§5): set, the final pass and a Regrade leave the row alone; null, unlocked. */
  lockedAt: Date | null;
}

/**
 * Whether a standing row holds its criterion against a machine's proposal
 * (ADR-106 §4, §5): a teacher's row and a milestone's locked row always.
 * Otherwise, against a proposal of a pass holding the Regrade power
 * ({@link regradePower}, ADR-132 §5): its result (points, no failure
 * reason) replaces any machine row, validated ones included, and its
 * failure none. Against any other pass's proposal, a validated row holds.
 */
export function holdsCriterion(
  row: { source: CriterionGradeLike["source"]; state: CriterionGradeLike["state"]; locked: boolean },
  proposal: { regrade: boolean; reason?: CriterionReason | null | undefined },
): boolean {
  if (row.state === "superseded") return false;
  if (row.source === "manual" || row.locked) return true;
  if (proposal.regrade) return proposal.reason != null;
  return row.state === "validated";
}

/**
 * Whether a repository's latest pass that is not a milestone's holds the
 * Regrade power (ADR-132 §5): a Regrade, claimed after the project's last
 * release (or never released). A Regrade claimed before a release loses it
 * at that release; an earlier Regrade, once a later pass is claimed, has
 * none.
 */
export function regradePower(latest: { trigger: string; createdAt: Date }, releasedAt: Date | null): boolean {
  return latest.trigger === "regrade" && (releasedAt === null || releasedAt.getTime() < latest.createdAt.getTime());
}

/** A CI pass with no accepted run this long after its dispatch (its claim, never dispatched) is settled `no_result` (ADR-119 §6, choice d). */
export const CI_RESULT_WAIT_MS = 24 * 3_600_000;

/** What a repository's grading in progress waits for: its CI pass's run, or that pass's LLM review. */
export const GRADING_IN_FLIGHT = ["ci", "review"] as const;
export type GradingInFlight = (typeof GRADING_IN_FLIGHT)[number];

/** A CI pass as {@link gradingInFlight} reads it: a `grade_dispatches` row. */
export interface InFlightPass {
  /** Null: not a CI pass (a schema-2 ledger row), never in flight. */
  nonce: string | null;
  createdAt: Date;
  dispatchedAt: Date | null;
  closedAt: Date | null;
  /** Its LLM review done, on every exit of the review job, or with a close no review follows. */
  reviewedAt: Date | null;
}

/**
 * Whether a repository's machine correction is still in progress (#1145),
 * from its latest pass that is not a milestone's (`latest`), on the
 * server's clock: `ci` while that CI pass is open, until the
 * {@link CI_RESULT_WAIT_MS} after its dispatch the ticker settles it at;
 * `review` once settled while its review is not done, for as long again
 * (a process killed under the job, which is never retried). Null
 * otherwise — no pass, a schema-2 row, or the bound run out: a pass that
 * never comes back never holds the validation for longer.
 */
export function gradingInFlight(latest: InFlightPass | null, now: Date): GradingInFlight | null {
  if (!latest || latest.nonce === null) return null;
  const within = (from: Date) => now.getTime() < from.getTime() + CI_RESULT_WAIT_MS;
  if (latest.closedAt === null) return within(latest.dispatchedAt ?? latest.createdAt) ? "ci" : null;
  return latest.reviewedAt === null && within(latest.closedAt) ? "review" : null;
}

/** One line of the table. `source`, `reason` are the staff's only; `rationale` the student's only after the freeze. */
export interface CriteriaTableRow {
  criterionId: string;
  /** The section's dotted id (`rapport.reponses`); empty at the root. */
  section: string;
  description: string;
  max: number;
  /** A bonus criterion's points, on top of the maximum. */
  bonus?: number | undefined;
  points: number | null;
  state: CriteriaTableState;
  /** Locked by a milestone (§5): both audiences, never the checkpoint itself. */
  locked: boolean;
  source?: (typeof GRADING_SOURCES)[number] | undefined;
  rationale?: string | undefined;
  reason?: CriterionReason | undefined;
}

export interface CriteriaTableOptions {
  audience: CriteriaTableAudience;
  /** The repository's definitive freeze has come. */
  frozen: boolean;
  /** The project is released. */
  released: boolean;
}

/** The row a criterion stands on: its validated row, else its newest proposal; a superseded row never. */
export function currentCriterionRows<R extends CriterionGradeLike>(rows: readonly R[]): Map<string, R> {
  const current = new Map<string, R>();
  for (const row of rows) {
    if (row.state === "superseded") continue;
    const held = current.get(row.criterionId);
    const better =
      !held ||
      (row.state === "validated" && held.state !== "validated") ||
      (row.state === held.state && row.createdAt.getTime() > held.createdAt.getTime());
    if (better) current.set(row.criterionId, row);
  }
  return current;
}

/**
 * The table, one line per criterion of the snapshot in its order. The
 * staff read each row's points, state, source, rationale and reason. A
 * student reads the points, every row not validated-and-released marked
 * `indicative`; both read whether a milestone locked it (`locked`, never
 * which checkpoint); the rationale only after the freeze — provisional until
 * the release, then from the validated rows only; never a source, a reason
 * or a superseded row (§9). Rows of a criterion the snapshot no longer
 * holds are left out.
 */
export function criteriaTable(
  snapshot: { leaves: readonly Pick<CriteriaLeaf, "id" | "sectionPath" | "description" | "maxPoints" | "bonusPoints">[] },
  rows: readonly CriterionGradeLike[],
  options: CriteriaTableOptions,
): CriteriaTableRow[] {
  const current = currentCriterionRows(rows);
  const staff = options.audience === "staff";
  return snapshot.leaves.map((leaf) => {
    const line: CriteriaTableRow = {
      criterionId: leaf.id,
      section: leaf.sectionPath.join("."),
      description: leaf.description,
      max: leaf.maxPoints,
      ...(leaf.bonusPoints === undefined ? {} : { bonus: leaf.bonusPoints }),
      points: null,
      state: "empty",
      locked: false,
    };
    const row = current.get(leaf.id);
    if (!row) return line;
    line.points = row.points;
    line.locked = row.lockedAt !== null;
    if (staff) {
      line.state = row.state === "validated" ? "validated" : "proposed";
      line.source = row.source;
      if (row.rationale !== null) line.rationale = row.rationale;
      if (row.reason !== null) line.reason = row.reason;
      return line;
    }
    // A failed or missing pass graded nothing: obtained stays empty for a student until a teacher validates (§9).
    if (row.reason !== null && row.state !== "validated") {
      line.points = null;
      return line;
    }
    const final = row.state === "validated" && options.released;
    line.state = final ? "validated" : "indicative";
    const rationaleShown = options.frozen && (!options.released || row.state === "validated");
    if (rationaleShown && row.rationale !== null) line.rationale = row.rationale;
    return line;
  });
}

/** Where a repository's validation stands (ADR-106 §8). */
export interface RepoValidation {
  /** Every criterion of the snapshot has a current `validated` row. */
  validated: boolean;
  /** The criteria with no row at all: a teacher-only one waits for a teacher, never defaulted to 0. */
  missing: string[];
  /** The criteria whose current row is a proposal: Validate marks them validated. */
  proposed: string[];
}

/**
 * A repository is **validated** when every criterion of the snapshot has a
 * current `validated` row (ADR-106 §8): no repository state of its own. A
 * row of a criterion the snapshot no longer holds is not counted.
 */
export function repoValidation(snapshot: { leaves: readonly Pick<CriteriaLeaf, "id">[] }, rows: readonly CriterionGradeLike[]): RepoValidation {
  const current = currentCriterionRows(rows);
  const missing: string[] = [];
  const proposed: string[] = [];
  for (const { id } of snapshot.leaves) {
    const row = current.get(id);
    if (!row) missing.push(id);
    else if (row.state !== "validated") proposed.push(id);
  }
  return { validated: missing.length === 0 && proposed.length === 0, missing, proposed };
}

/**
 * The `criteria` final-score source of a repository (ADR-106 §7): the
 * total of its validated rows (`criteriaTotals`: the maximum is the sum of
 * the positive maxima, a penalty subtracted, a bonus on top, clamped) —
 * ONLY for a validated repository; null otherwise, never 0, so the final
 * score falls through to the review, frozen or current score. Null too for
 * a snapshot with no positive maximum: a score needs one.
 */
export function criteriaScore(
  snapshot: { leaves: readonly Pick<CriteriaLeaf, "id" | "maxPoints" | "bonusPoints">[] },
  rows: readonly CriterionGradeLike[],
): { points: number; max: number } | null {
  if (!repoValidation(snapshot, rows).validated) return null;
  const awarded: Record<string, number> = {};
  for (const [id, row] of currentCriterionRows(rows)) awarded[id] = row.points;
  const totals = criteriaTotals(snapshot.leaves, awarded);
  return totals.max > 0 ? { points: totals.points, max: totals.max } : null;
}
