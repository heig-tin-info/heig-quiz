/*
 * How the class insights (ADR-150) name what the server sent: the signals
 * and their units, the reasons a student is left out, an outcome, a student
 * with or without their name, and a column's colour. Words only: every
 * figure is the server's or `@quiz/domain`'s.
 */
import type { ClassroomInsights, InsightOutcome, InsightSignal, InsightsStudent } from "@quiz/contracts";
import { formatGrade, type ExclusionReason } from "@quiz/domain";

import type { Dict, TFunction } from "../i18n";

/** The pass mark, drawn dashed on every grade axis. */
export const PASS_MARK = 4;
/** The Swiss scale, the vertical axis of both charts. */
export const GRADE_DOMAIN = [1, 6] as const;
export const GRADE_TICKS = [1, 2, 3, 4, 5, 6] as const;
export const gradeTick = (tick: number) => String(tick);

/** A signal as a row of the matrix and an axis. */
export const SIGNAL_LABEL: Record<InsightSignal, keyof Dict> = {
  exercisesHandedIn: "insights.signal.exercisesHandedIn",
  retakes: "insights.signal.retakes",
  practiceAttempts: "insights.signal.practiceAttempts",
  drillDays: "insights.signal.drillDays",
  drillReviews: "insights.signal.drillReviews",
  drillDays30: "insights.signal.drillDays30",
  drillReviews30: "insights.signal.drillReviews30",
};

/** A signal as the unit of a count in a sentence ("4 retakes"). */
export const SIGNAL_UNIT: Record<InsightSignal, keyof Dict> = {
  exercisesHandedIn: "insights.unit.exercisesHandedIn",
  retakes: "insights.unit.retakes",
  practiceAttempts: "insights.unit.practiceAttempts",
  drillDays: "insights.unit.drillDays",
  drillReviews: "insights.unit.drillReviews",
  drillDays30: "insights.unit.drillDays30",
  drillReviews30: "insights.unit.drillReviews30",
};

/** Why a student is no pair of an association, as a count ("2 absent"). */
export const EXCLUSION_LABEL: Record<ExclusionReason, keyof Dict> = {
  noOutcome: "insights.excluded.noOutcome",
  absent: "insights.excluded.absent",
  excused: "insights.excluded.excused",
  signalMissing: "insights.excluded.signalMissing",
};

/**
 * A column's short name under the chart's axis: what comes before the first
 * " — ", " : " or ": " of its title ("Test 2 — Pointeurs" is "Test 2"), the
 * whole title otherwise. The full title is in the bubble and the hidden table.
 */
export function shortTitle(title: string): string {
  const cut = /\s+[—–-]\s+|\s*:\s+/.exec(title);
  return cut && cut.index > 0 ? title.slice(0, cut.index) : title;
}

/** A count as a sentence writes it: an integer as is, a median between two counts to the tenth. */
export const formatCount = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

/** A coefficient to two decimals, as the server rounded it. */
export const formatRho = (rho: number) => rho.toFixed(2);

/** A grade, or a dash where there is none. */
export const gradeOrDash = (value: number | null) => (value === null ? "—" : formatGrade(value));

/** The student as the page names them: their name, or their opaque handle once names are hidden. */
export const studentName = (student: Pick<InsightsStudent, "prenom" | "nom" | "handle">, hidden: boolean) =>
  hidden ? student.handle : `${student.prenom} ${student.nom}`.trim();

/** One key per outcome: the matrix's column and the selected cell. */
export const outcomeKey = (outcome: InsightOutcome) =>
  outcome.kind === "mean" ? "mean" : outcome.kind === "component" ? `component:${outcome.componentId}` : `exam:${outcome.activityId}`;

/** An outcome's name: the mean, a component's name, an exam's title (`short` under a column head). */
export function outcomeLabel(outcome: InsightOutcome, data: ClassroomInsights, t: TFunction, short = false): string {
  if (outcome.kind === "mean") return t("gbook.col.mean");
  if (outcome.kind === "component") return data.class.components.find((c) => c.id === outcome.componentId)?.name ?? "";
  const title = data.class.columns.find((c) => c.activityId === outcome.activityId)?.title ?? "";
  return short ? shortTitle(title) : title;
}

/**
 * The colour of a component's columns: the categorical palette in the order
 * the cloze groups take it, green and red (the verdict's) left out
 * (DESIGN.md › The cloze labels), past six the neutral ink.
 */
const SLOTS = [1, 2, 7, 5, 4, 3] as const;
export function componentColour(componentId: string | null, components: ClassroomInsights["class"]["components"]): string | undefined {
  const at = components.findIndex((c) => c.id === componentId);
  const slot = at < 0 ? undefined : SLOTS[at];
  return slot === undefined ? undefined : `var(--chart-${slot})`;
}
