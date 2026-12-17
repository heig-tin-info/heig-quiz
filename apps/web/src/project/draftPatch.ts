/*
 * The publication and deadline block of a draft (F-PROJ-03, docs/spec/08
 * §8.2), pure: what the block holds while the teacher fills it, and the one
 * `PATCH` a change amounts to — or none while it is incomplete. A scheduled
 * publication needs its start AND its deadline, in order, so the pair is
 * committed together; a manual one counts its deadline as a date or as a number of
 * days from the publication, and moving from one kind to the other writes
 * nothing until the new value is given. `ProjectDraftPublication.tsx` draws it.
 */
import { MINUTES_PER_DAY, ProjectPatch, type PublishMode, type ProjectDetail } from "@quiz/contracts";
import { deadlineFollowsStart, deadlinePassed } from "@quiz/domain";

import type { Dict } from "../i18n";

/** A manual publication's deadline: a date, or a number of days counted from the publication. */
export type DeadlineKind = "date" | "duration";

/** The block's values: instants (ISO) or null while a field is empty. */
export interface DraftView {
  publishMode: PublishMode;
  /** Manual only: how the deadline is given. */
  kind: DeadlineKind;
  startAt: string | null;
  deadlineAt: string | null;
  /** Whole days, manual and by duration only. */
  days: number | null;
}

export type DraftChange =
  | { type: "mode"; mode: PublishMode }
  | { type: "kind"; kind: DeadlineKind }
  /** A scheduled publication's pair, as the calendar hands it over: whole. */
  | { type: "period"; startAt: string | null; deadlineAt: string | null }
  /** A manual publication's deadline by date. */
  | { type: "deadline"; at: string | null }
  | { type: "days"; days: number | null };

/** The block as the stored draft has it. A manual draft's start and, by duration, its deadline are provisional: not shown. */
export function draftView(
  p: Pick<ProjectDetail, "publishMode" | "startAt" | "deadlineAt" | "durationMinutes">,
): DraftView {
  if (p.publishMode === "scheduled") {
    return { publishMode: "scheduled", kind: "date", startAt: p.startAt, deadlineAt: p.deadlineAt, days: null };
  }
  const byDuration = p.durationMinutes !== null;
  return {
    publishMode: "manual",
    kind: byDuration ? "duration" : "date",
    startAt: null,
    deadlineAt: byDuration ? null : p.deadlineAt,
    days: byDuration ? Math.round(p.durationMinutes! / MINUTES_PER_DAY) : null,
  };
}

/** The block once `change` is made. A switch of mode or kind keeps what still means something in the new one. */
export function applyChange(view: DraftView, change: DraftChange): DraftView {
  switch (change.type) {
    case "mode":
      if (change.mode === view.publishMode) return view;
      // The manual draft's date stays as the deadline on offer; a duration is not a date.
      return change.mode === "scheduled"
        ? { ...view, publishMode: "scheduled", kind: "date", startAt: null, days: null, deadlineAt: view.kind === "date" ? view.deadlineAt : null }
        : { ...view, publishMode: "manual", kind: "date", startAt: null };
    case "kind":
      // The date and the duration exclude each other: the other one starts empty.
      return change.kind === view.kind ? view : { ...view, kind: change.kind, deadlineAt: null, days: null };
    case "period":
      return { ...view, startAt: change.startAt, deadlineAt: change.deadlineAt };
    case "deadline":
      return { ...view, deadlineAt: change.at };
    case "days":
      return { ...view, days: change.days };
  }
}

/** The date fields the block shows for `view`: the pair when scheduled, a manual deadline by date, none by duration. */
export const datesShown = (view: DraftView): ("start" | "deadline")[] =>
  view.publishMode === "scheduled" ? ["start", "deadline"] : view.kind === "date" ? ["deadline"] : [];

/**
 * Why a deadline is not sent, said under it, or null: one already past at
 * `now` (the server's `deadline_past`), or one that does not come after its
 * start, when there is one (`deadline_before_start`); the rules are
 * `@quiz/domain`'s. A past start is not refused here: a creation or a draft
 * may hold one (ADR-127 §10). A `DraftView` is read as is: a manual one has
 * no start, one by duration no deadline.
 */
export function deadlineProblem(
  dates: { startAt: string | null; deadlineAt: string | null },
  now: Date = new Date(),
): DeadlineProblem | null {
  if (dates.deadlineAt === null) return null;
  const deadline = new Date(dates.deadlineAt);
  if (deadlinePassed({ deadlineAt: deadline }, now)) return "project.refusal.deadlinePast";
  if (dates.startAt !== null && !deadlineFollowsStart(new Date(dates.startAt), deadline)) return "project.missing.deadlineOrder";
  return null;
}
export type DeadlineProblem = Extract<keyof Dict, "project.refusal.deadlinePast" | "project.missing.deadlineOrder">;

/** Whole days the schema takes as a duration (`ProjectPatch`'s own bounds), or not. */
export const validDays = (days: number | null): days is number =>
  days !== null && Number.isInteger(days) && ProjectPatch.shape.durationMinutes.safeParse(days * MINUTES_PER_DAY).success;

/**
 * The patch `change` amounts to on `view`, or null while it is incomplete
 * (or writes nothing by itself: a kind switch).
 *
 * - scheduled: the pair, whole — `publishMode`, `startAt`, `deadlineAt` and
 *   no duration — once both dates are filled, the deadline to come and
 *   after the start (`deadlineProblem`);
 * - back to manual: `publishMode` alone, the server resets the start and
 *   keeps the deadline;
 * - manual by date: the deadline, to come, and no duration (a duration given
 *   before becomes a date set by hand);
 * - manual by duration: the duration in minutes, the server recomputes the
 *   provisional deadline.
 */
export function draftPatch(view: DraftView, change: DraftChange, now: Date = new Date()): ProjectPatch | null {
  if (change.type === "kind") return null;
  const next = applyChange(view, change);
  if (next.publishMode === "scheduled") {
    // A switch to scheduled has no start yet, and `days` is not a scheduled field.
    if (change.type === "days" || change.type === "mode") return null;
    return next.startAt && next.deadlineAt && !deadlineProblem(next, now)
      ? { publishMode: "scheduled", startAt: next.startAt, deadlineAt: next.deadlineAt, durationMinutes: null }
      : null;
  }
  // Back to manual: the caller has already settled that the stored mode is scheduled.
  if (change.type === "mode") return { publishMode: "manual" };
  if (next.kind === "duration") return change.type === "days" && validDays(next.days) ? { durationMinutes: next.days * MINUTES_PER_DAY } : null;
  return change.type === "deadline" && next.deadlineAt && !deadlineProblem(next, now)
    ? { deadlineAt: next.deadlineAt, durationMinutes: null }
    : null;
}
