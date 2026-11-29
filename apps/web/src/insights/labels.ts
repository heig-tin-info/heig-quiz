/*
 * How the class insights (ADR-150) name what the server sent: the signals
 * and their units, the reasons a student is left out, an outcome, a student
 * with or without their name, and a column's colour. Words only: every
 * figure is the server's or `@quiz/domain`'s.
 */
import type { ClassroomInsights, InsightOutcome, InsightSignal, InsightsStudent } from "@quiz/contracts";
import { formatGrade, MAX_GRADE, MIN_GRADE, PASS_GRADE, type ExclusionReason } from "@quiz/domain";
import { CATEGORICAL_HUES } from "@quiz/ui";

import type { PlotAxis } from "../charts/plot";
import { fullName } from "../gradebook/cells";
import type { Dict, TFunction } from "../i18n";

/** The Swiss scale as both charts' vertical axis: every whole grade, the pass mark dashed. */
export const GRADE_AXIS: PlotAxis = {
  domain: [MIN_GRADE, MAX_GRADE],
  ticks: Array.from({ length: MAX_GRADE - MIN_GRADE + 1 }, (_, i) => MIN_GRADE + i),
  reference: PASS_GRADE,
  format: String,
};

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

/** A signal as the unit of a count in a sentence ("4 retakes", "1 retake"). */
export const SIGNAL_UNIT: Record<InsightSignal, { many: keyof Dict; one: keyof Dict }> = {
  exercisesHandedIn: { many: "insights.unit.exercisesHandedIn", one: "insights.unit.exercisesHandedIn.one" },
  retakes: { many: "insights.unit.retakes", one: "insights.unit.retakes.one" },
  practiceAttempts: { many: "insights.unit.practiceAttempts", one: "insights.unit.practiceAttempts.one" },
  drillDays: { many: "insights.unit.drillDays", one: "insights.unit.drillDays.one" },
  drillReviews: { many: "insights.unit.drillReviews", one: "insights.unit.drillReviews.one" },
  drillDays30: { many: "insights.unit.drillDays30", one: "insights.unit.drillDays30.one" },
  drillReviews30: { many: "insights.unit.drillReviews30", one: "insights.unit.drillReviews30.one" },
};

/** The unit of `count` of a signal, singular for one. */
export const unitOf = (t: TFunction, signal: InsightSignal, count: number) => t(count === 1 ? SIGNAL_UNIT[signal].one : SIGNAL_UNIT[signal].many);

/** Why a student is no pair of an association, as a count ("2 absent"), its singular where the language needs one. */
export const EXCLUSION_LABEL: Record<ExclusionReason, { many: keyof Dict; one?: keyof Dict }> = {
  noOutcome: { many: "insights.excluded.noOutcome" },
  absent: { many: "insights.excluded.absent", one: "insights.excluded.absent.one" },
  excused: { many: "insights.excluded.excused", one: "insights.excluded.excused.one" },
  signalMissing: { many: "insights.excluded.signalMissing", one: "insights.excluded.signalMissing.one" },
};

/** A count of students left out for `reason` ("2 absent", "1 absent"), its singular where the language has one. */
export const countLabel = (t: TFunction, reason: ExclusionReason, n: number) => {
  const label = EXCLUSION_LABEL[reason];
  return n === 1 && label.one ? t(label.one) : t(label.many, { n });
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

/**
 * A coefficient to two decimals, as the server rounded it, its sign always
 * written: a plus, or the typographic minus, so a negative never reads as a
 * positive (DESIGN.md › Class insights).
 */
export const formatRho = (rho: number) => (rho > 0 ? `+${rho.toFixed(2)}` : rho < 0 ? `\u2212${Math.abs(rho).toFixed(2)}` : rho.toFixed(2));

/** A grade, or a dash where there is none. */
export const gradeOrDash = (value: number | null) => (value === null ? "—" : formatGrade(value));

/** The student as the page names them: their name, or their opaque handle once names are hidden. */
export const studentName = (student: Pick<InsightsStudent, "prenom" | "nom" | "handle">, hidden: boolean) =>
  hidden ? student.handle : fullName(student);

/**
 * The order the students are listed in: the roster's (the server's) while
 * names show; by handle once they are hidden, so the order of the codes says
 * nothing of the names behind them (ADR-150 §11).
 */
export const studentOrder = (hidden: boolean) => (a: Pick<InsightsStudent, "handle">, b: Pick<InsightsStudent, "handle">) =>
  hidden ? a.handle.localeCompare(b.handle) : 0;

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

/** The colour of a component's columns: the product's categorical order (`CATEGORICAL_HUES`), past six the neutral ink. */
export function componentColour(componentId: string | null, components: ClassroomInsights["class"]["components"]): string | undefined {
  const at = components.findIndex((c) => c.id === componentId);
  const hue = at < 0 ? undefined : CATEGORICAL_HUES[at];
  return hue === undefined ? undefined : `var(${hue})`;
}
