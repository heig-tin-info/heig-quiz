import type { ProjectGradingRepo } from "@quiz/contracts";

/**
 * The pure rules of the grading screen of a project graded by criteria
 * (ADR-106 §8): which repository comes next, and the screen's ONE primary
 * action — the evaluation grading screen's pattern (`grading/rows.ts`):
 * Validate this repository → Next → Release.
 */

/** A repository still to validate: frozen for good, and not every criterion validated. */
export const toValidate = (repo: ProjectGradingRepo): boolean => repo.frozen && !repo.validation.validated;

/**
 * A repository Validate may take now: to validate, and its machine
 * correction not in progress (#1145) — the CI's run or the AI's review
 * would replace what it validates. *Validate the rest* takes these.
 */
export const validatable = (repo: ProjectGradingRepo): boolean => toValidate(repo) && repo.inFlight === null;

/**
 * The index of the next repository Validate may take after `from`,
 * wrapping around and skipping `from` itself; null when none is left.
 */
export function nextToValidate(repos: readonly ProjectGradingRepo[], from: number): number | null {
  for (let step = 1; step < repos.length; step += 1) {
    const i = (from + step) % repos.length;
    if (validatable(repos[i]!)) return i;
  }
  return null;
}

export type GradingPrimary =
  /** Mark this repository's proposals validated. */
  | { kind: "validate" }
  /**
   * Validate waits: a criterion with no row (a teacher-only one), a
   * repository not frozen yet, or one whose machine correction is in
   * progress (#1145).
   */
  | { kind: "blocked"; reason: "missing" | "notFrozen" | "inFlight" }
  /** This one is validated: on to the next one to validate. */
  | { kind: "next"; index: number }
  /** Every repository is frozen and validated: the release, on the project page. */
  | { kind: "release" };

/**
 * The single accent action of the screen for the repository at `index`:
 * Validate while it has proposals and no criterion without a row; held,
 * saying why, while it is not frozen, its machine correction is in
 * progress, or a criterion has no row (never defaulted to 0); then Next to
 * the following repository Validate may take; Release only once every
 * repository is frozen and validated — held otherwise, saying whether a
 * correction in progress is what is left.
 */
export function gradingPrimary(repos: readonly ProjectGradingRepo[], index: number): GradingPrimary {
  const repo = repos[index];
  if (repo && !repo.validation.validated) {
    if (!repo.frozen) return { kind: "blocked", reason: "notFrozen" };
    if (repo.inFlight !== null) return { kind: "blocked", reason: "inFlight" };
    if (repo.validation.missing.length > 0) return { kind: "blocked", reason: "missing" };
    return { kind: "validate" };
  }
  const next = nextToValidate(repos, index);
  if (next !== null) return { kind: "next", index: next };
  if (repos.every((r) => r.frozen && r.validation.validated)) return { kind: "release" };
  return { kind: "blocked", reason: repos.some((r) => toValidate(r) && r.inFlight !== null) ? "inFlight" : "notFrozen" };
}
