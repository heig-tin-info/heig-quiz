/**
 * The class insights of a classroom (ADR-150): `GET
 * /app/api/classrooms/:id/insights`, a staff read on `staffAccess`. Computed
 * at read time, never stored; the population is the classroom's current
 * student seats, a staff seat out of every figure (ADR-018); a column
 * appears only once released.
 *
 * Two parts, kept apart so that an aggregate-only reader can drop the
 * second whole:
 * - `class`: the class's aggregates — the means, each released exam's and
 *   project's distribution, each exercise's effort, the drill's, and the
 *   associations of an effort signal with an outcome;
 * - `students`: one row per student seat, nominative, in roster order, with
 *   an opaque `handle` for a page shown with the names hidden. No rank, no
 *   percentile anywhere.
 *
 * What a signal counts, who is a pair of an association and the coefficient
 * are the rules of `@quiz/domain` (`insights.ts`): the page draws its
 * scatter plots from `students` with the same functions.
 */
import { z } from "zod";

import { EXCLUSION_REASONS, INSIGHT_SIGNALS, INSIGHTS_UNLOCK_DURATIONS, INSIGHTS_UNLOCK_LEVELS } from "@quiz/domain";

import { IdParam, PageOffset, PersonRef } from "./common.js";
import { GradebookColumn, GradebookColumnKind, GradebookStaffCell, GradebookStaffComponent, GradebookStaffRow } from "./gradebook.js";
import { ConnectionKind } from "./tokens.js";

export const InsightSignal = z.enum(INSIGHT_SIGNALS);
export type InsightSignal = z.infer<typeof InsightSignal>;

/** Every signal of a student over one period; null is MISSING (a drill opt-out, or no drill in the classroom), never zero. */
export const InsightSignals = z.record(InsightSignal, z.number().int().nonnegative().nullable());
export type InsightSignals = z.infer<typeof InsightSignals>;

/** What an association correlates a signal with: the overall mean, a component's mean (ADR-131), or one released exam. */
export const InsightOutcome = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("mean") }),
  z.object({ kind: z.literal("component"), componentId: z.uuid() }),
  z.object({ kind: z.literal("exam"), activityId: z.uuid() }),
]);
export type InsightOutcome = z.infer<typeof InsightOutcome>;

/** A side of the two-group comparison: its students and their mean outcome, to the tenth. */
const GroupSide = z.object({ n: z.number().int().nonnegative(), mean: z.number().nullable() });

/** One association of a signal with an outcome: never a p-value, and the coefficient only from 15 pairs on. */
export const InsightAssociation = z.object({
  signal: InsightSignal,
  outcome: InsightOutcome,
  /** The pairs. */
  n: z.number().int().nonnegative(),
  /** The students left out, each once, by reason. */
  excluded: z.record(z.enum(EXCLUSION_REASONS), z.number().int().nonnegative()),
  /** Spearman's rank coefficient, to two decimals; null under 15 pairs or without variance. */
  rho: z.number().min(-1).max(1).nullable(),
  /** Split at the median of the signal, a tie at the median below; null when a side is empty. */
  groups: z
    .object({ threshold: z.number(), atOrBelow: GroupSide, above: GroupSide })
    .nullable(),
});
export type InsightAssociation = z.infer<typeof InsightAssociation>;

/** A released exam's or project's column, as the gradebook lists it, with the spread of its grades. */
export const InsightColumn = GradebookColumn.pick({ activityId: true, title: true, date: true, componentId: true, classMean: true }).extend({
  mode: GradebookColumnKind.exclude(["exercise"]),
  /** Whether the column counts toward a mean (`countsInMean`, ADR-131 §4). */
  countsInMean: z.boolean(),
  /** The grades, an absence counted 1.0 (as `classMean` counts it) and counted in `absent` too. */
  n: z.number().int().nonnegative(),
  absent: z.number().int().nonnegative(),
  excused: z.number().int().nonnegative(),
  /** The same grades' spread; null with none. */
  median: z.number().nullable(),
  p25: z.number().nullable(),
  p75: z.number().nullable(),
  min: z.number().nullable(),
  max: z.number().nullable(),
  /** The share of the grades at 4.0 or more, 0 to 1. */
  passShare: z.number().min(0).max(1).nullable(),
});
export type InsightColumn = z.infer<typeof InsightColumn>;

/** An exercise of the classroom and what the class did on it (ADR-150 §1); its score is never shown here. */
export const InsightExercise = z.object({
  activityId: z.uuid(),
  title: z.string(),
  /** Its due date (`closesAt`), null without one. */
  dueAt: z.iso.datetime().nullable(),
  /** Students who handed in an official attempt. */
  handedIn: z.number().int().nonnegative(),
  /** Students who handed in a retake. */
  retook: z.number().int().nonnegative(),
  /** Students who handed in a practice attempt after the due date (ADR-122). */
  practised: z.number().int().nonnegative(),
  retakes: z.number().int().nonnegative(),
  practiceAttempts: z.number().int().nonnegative(),
});
export type InsightExercise = z.infer<typeof InsightExercise>;

/** The class's aggregates: what a reader without the students' rows may hold. */
export const InsightsClass = z.object({
  /** The classroom's student seats: the population of every figure. */
  students: z.number().int().nonnegative(),
  /** The gradebook's class mean, and each component's (ADR-131). */
  classMean: z.number().nullable(),
  /** The students whose mean passes (`isPassing`); those without a mean are in neither this nor its complement. */
  passing: z.number().int().nonnegative(),
  components: z.array(GradebookStaffComponent),
  /** In date order. */
  columns: z.array(InsightColumn),
  /** In date order. */
  exercises: z.array(InsightExercise),
  drill: z.object({
    /** The drill is on in the classroom, or a review was ever counted: only then are the drill signals and their associations given. */
    active: z.boolean(),
    /** Students with a review in the last 30 days, an opted-out one left out. */
    activeLast30: z.number().int().nonnegative(),
    optedOut: z.number().int().nonnegative(),
  }),
  associations: z.array(InsightAssociation),
});
export type InsightsClass = z.infer<typeof InsightsClass>;

/** One student seat, nominative: staff only. Its means are the gradebook's row's. */
export const InsightsStudent = GradebookStaffRow.pick({ enrollmentId: true, nom: true, prenom: true, mean: true, componentMeans: true }).extend({
  /** A short opaque code, unique in the classroom and stable while the roster and the server's secret are, for the page shown with the names hidden. */
  handle: z.string(),
  /** By activity id: one cell per column of `class.columns`, an absence and an excuse told apart. */
  cells: z.record(z.string(), GradebookStaffCell.pick({ kind: true, grade: true })),
  /** The signals over the whole period, to `asOf`. */
  signals: InsightSignals,
  /** By exam activity id: the signals measured before that exam's start. */
  signalsBefore: z.record(z.string(), InsightSignals),
});
export type InsightsStudent = z.infer<typeof InsightsStudent>;

/** `GET /app/api/classrooms/:id/insights`. */
export const ClassroomInsights = z.object({
  /** The server's now: the end of the whole period and of the last 30 days. */
  asOf: z.iso.datetime(),
  class: InsightsClass,
  /** In roster order (last, then first name). */
  students: z.array(InsightsStudent),
});
export type ClassroomInsights = z.infer<typeof ClassroomInsights>;

// --- Over MCP (ADR-151) --------------------------------------------------
//
// A second, token-facing route, `GET /app/api/classrooms/:id/insights/assistant`:
// the class's aggregates for any assistant token, and the student rows only
// under the course owner's unlock of THAT classroom for THAT connection,
// under their handle — never a name nor a seat.

export const InsightsUnlockDuration = z.enum(INSIGHTS_UNLOCK_DURATIONS);
export type InsightsUnlockDuration = z.infer<typeof InsightsUnlockDuration>;
export const InsightsUnlockLevel = z.enum(INSIGHTS_UNLOCK_LEVELS);

/**
 * A connection as the unlock link names it (ADR-151 §6): `o.<grant id>` for
 * a connected assistant, `t.<token id>` for a personal token. Ids only:
 * worth nothing without its owner's own session.
 */
export const InsightsConnectionRef = z.string().regex(/^[ot]\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

/** `GET …/insights/assistant`: the rows only when asked for, from `offset` (the `next` of the previous page). */
export const AssistantInsightsQuery = PageOffset.extend({ students: z.enum(["0", "1"]).optional() });
export type AssistantInsightsQuery = z.infer<typeof AssistantInsightsQuery>;

/** A student row as an assistant reads it under an unlock: THE allowlist — its handle, never its seat nor a name. */
export const AssistantInsightsStudent = InsightsStudent.omit({ enrollmentId: true, nom: true, prenom: true });
export type AssistantInsightsStudent = z.infer<typeof AssistantInsightsStudent>;

/** The class part as an assistant reads it: `passing` is null, as `classMean` then is, when fewer than `SMALL_FIGURE_MIN` students hold a mean. */
export const AssistantInsightsClass = InsightsClass.extend({ passing: InsightsClass.shape.passing.nullable() });
export type AssistantInsightsClass = z.infer<typeof AssistantInsightsClass>;

/** The student rows asked for: locked, with the page the teacher opens; or one page of them, sorted by handle. */
export const AssistantInsightsStudents = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("locked"),
    /** The web app's page where the course owner unlocks the rows for this connection. */
    unlockUrl: z.url(),
  }),
  z.object({
    state: z.literal("unlocked"),
    /** When the unlock ends. */
    expiresAt: z.iso.datetime(),
    /** Every student row of the classroom. */
    total: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative(),
    /** The `offset` of the next page; null on the last. */
    next: z.number().int().positive().nullable(),
    rows: z.array(AssistantInsightsStudent),
  }),
]);
export type AssistantInsightsStudents = z.infer<typeof AssistantInsightsStudents>;

/**
 * `GET /app/api/classrooms/:id/insights/assistant`: `class` on the first
 * page only (`offset` 0); `students` when asked for. Both as an assistant
 * reads them (`assistantView`, ADR-151 §10): a column of fewer than five
 * grades is in neither.
 */
export const AssistantClassroomInsights = ClassroomInsights.pick({ asOf: true }).extend({
  class: AssistantInsightsClass.optional(),
  students: AssistantInsightsStudents.optional(),
});
export type AssistantClassroomInsights = z.infer<typeof AssistantClassroomInsights>;

const NamedRef = z.object({ id: z.uuid(), name: z.string() });

/** `GET /app/api/classrooms/:id/insights/unlock-request?connection=…`: what the unlock page shows before the owner decides. */
export const InsightsUnlockRequestQuery = z.strictObject({ connection: InsightsConnectionRef });
export const InsightsUnlockRequestView = z.object({
  classroom: NamedRef,
  course: NamedRef,
  /** The connection that asked: its kind, the name its client gave or the token's, and when it was made. */
  connection: z.object({ kind: ConnectionKind, name: z.string(), createdAt: z.iso.datetime() }),
});
export type InsightsUnlockRequestView = z.infer<typeof InsightsUnlockRequestView>;

/** `POST /app/api/classrooms/:id/insights/unlocks`: the owner's unlock of the connection the page named. */
export const InsightsUnlockGrant = z.strictObject({ connection: InsightsConnectionRef, duration: InsightsUnlockDuration });
export type InsightsUnlockGrant = z.infer<typeof InsightsUnlockGrant>;

/** A standing unlock of the classroom, as its page lists it (and as the grant answers it). */
export const InsightsUnlock = z.object({
  id: z.uuid(),
  connection: z.object({ kind: ConnectionKind, name: z.string() }),
  level: InsightsUnlockLevel,
  grantedBy: PersonRef.pick({ userId: true, givenName: true, familyName: true }),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type InsightsUnlock = z.infer<typeof InsightsUnlock>;

/** `GET /app/api/classrooms/:id/insights/unlocks`: the standing ones, the latest first. */
export const InsightsUnlocks = z.array(InsightsUnlock);

/** `DELETE /app/api/classrooms/:id/insights/unlocks/:unlockId`. */
export const InsightsUnlockParams = IdParam.extend({ unlockId: z.uuid() });
