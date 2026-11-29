/*
 * What a gradebook cell looks like, for the staff's matrix and the student's
 * list alike (F-GBOOK-01, ADR-074, M5-04): a grade as every screen writes it,
 * the school's absence mark as a sigil of its own, a dash for nothing.
 */
import type { GradebookColumnKind, GradebookStaffRow } from "@quiz/contracts";

import { Grade } from "../Grade";
import type { Dict } from "../i18n";
import { Dash, Tip } from "../ui";

/** A column's kind, in words: an exam, an exercise or a project. */
export const MODE_LABEL: Record<GradebookColumnKind, keyof Dict> = {
  exam: "shome.mode.exam",
  exercise: "shome.mode.exercise",
  project: "sgrades.kind.project",
};

/** The school's notation of an absence (`a1.0`, D06) and of an excuse (`-`): the same in every language, on every surface that marks one. */
export const ABSENT_MARK = "a1.0";
export const EXCUSED_MARK = "-";

/**
 * The absence mark, `a1.0` (D06): 1.0 marked as an absence, which counts as
 * 1.0 in the mean. Its colour is its own (`info`, DESIGN.md › The gradebook):
 * a real 1.0 is a grade, in `danger`, and the two must never be read for one
 * another. The sigil is the notation of the school and of the CSV, so it is
 * the same in every language; `why` says in words what it stands for.
 */
export function AbsentSigil({ why }: { why: string }) {
  return (
    <Tip label={why}>
      <span className="inline-flex h-5.5 items-center rounded-md bg-info-soft px-1.5 font-mono text-xs font-semibold text-info">
        {ABSENT_MARK}
        <span className="sr-only"> ({why})</span>
      </span>
    </Tip>
  );
}

/**
 * An excused student's cell (#969): a short `-`, boxed as the absence is
 * so it never reads as an empty cell's faint em dash, in the neutral ink —
 * it counts in no mean, nothing to warn about. `why` names it, in the
 * tooltip and for a screen reader (never shape or colour alone, N-A11Y-03).
 */
export function ExcusedSigil({ why }: { why: string }) {
  return (
    <Tip label={why}>
      <span className="inline-flex h-5.5 min-w-6 items-center justify-center rounded-md bg-surface-3 px-1.5 font-mono text-xs font-semibold text-fg-muted">
        <span aria-hidden>{EXCUSED_MARK}</span>
        <span className="sr-only">{why}</span>
      </span>
    </Tip>
  );
}

/** A grade, or a dash where there is none (a null mean, an empty cell). */
export const GradeOrDash = ({ value, neutral }: { value: number | null; neutral?: boolean }) =>
  value === null ? <Dash /> : <Grade value={value} neutral={neutral} />;

/** A student as the matrix and its dialogs name them. */
export const fullName = (row: Pick<GradebookStaffRow, "prenom" | "nom">) => `${row.prenom} ${row.nom}`.trim();
