/**
 * Activities (ADR-035 §2): what a classroom hosts for its students. Each kind
 * is owned by its module, keeps its own tables and state machine, and meets
 * the others only here, in a discriminated union on `kind`. There is no
 * shared table and no registry: a new kind adds a member to
 * {@link ActivityKindName} and one to {@link ActivitySummary}, and every
 * `switch` over them that forgets it stops compiling.
 *
 * Three kinds: `evaluation` (exam, exercise, and poll as its `mode`,
 * ADR-014; a poll is a mode of it, never a kind of its own), `project`
 * (F-PROJ; listed by the `project` module from M3-02 on) and `survey`
 * (F-SURV, ADR-153 §1). Only the first two are graded: the gradebook takes
 * its own narrower union, `GradebookActivityKind`.
 */
import { z } from "zod";

import { ClockMode, EvaluationClosedBy, EvaluationMode, EvaluationState } from "./evaluation.js";
import { ProjectActivitySummary } from "./project.js";
import { SurveyActivitySummary } from "./survey.js";

/** The kinds of activity. */
export const ActivityKindName = z.enum(["evaluation", "project", "survey"]);
export type ActivityKindName = z.infer<typeof ActivityKindName>;

/**
 * An evaluation as the Activities section lists it (issue #190): one of a
 * classroom the caller teaches, or one of their own anonymous polls. What it
 * needs to tell "live" (`isLiveNow` in `@quiz/domain`: `state`, `takeHome`,
 * `opensAt`, `updatedAt`) and to place the row in a week (`opensAt`,
 * `startedAt`, `closesAt`), when and how it ended (`closedAt`, `closedBy`),
 * and nothing more: the counts of the classroom
 * list cost a query each and the section does not show them. No template
 * ever: it is never run.
 */
export const EvaluationActivitySummary = z.object({
  kind: z.literal("evaluation"),
  id: z.uuid(),
  title: z.string(),
  mode: EvaluationMode,
  state: EvaluationState,
  /** Null for an anonymous poll, which belongs to no classroom (ADR-014). */
  classroom: z
    .object({ id: z.uuid(), name: z.string(), courseCode: z.string() })
    .nullable(),
  /** An exercise without a waiting room (`isTakeHome`): never "live". */
  takeHome: z.boolean(),
  /** Who drives its clock (`clockChoiceOf`): a Scheduled draft is still not scheduled (#857). */
  clock: ClockMode,
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  /** When its run ended, and whose hand ended it; both null until then. */
  closedAt: z.iso.datetime().nullable(),
  closedBy: EvaluationClosedBy.nullable(),
  updatedAt: z.iso.datetime(),
  /**
   * ADR-152: how many students sit it, when a partial audience (a make-up)
   * does — the person icon's count; null for the whole classroom.
   */
  audienceCount: z.number().int().nullable(),
});
export type EvaluationActivitySummary = z.infer<typeof EvaluationActivitySummary>;

/** One row of `GET /activities`, whatever its kind. */
export const ActivitySummary = z.discriminatedUnion("kind", [
  EvaluationActivitySummary,
  ProjectActivitySummary,
  SurveyActivitySummary,
]);
export type ActivitySummary = z.infer<typeof ActivitySummary>;

/** The kinds and the union's members are one list: `true` or a compile error. */
type SameKinds = [ActivityKindName] extends [ActivitySummary["kind"]]
  ? [ActivitySummary["kind"]] extends [ActivityKindName]
    ? true
    : false
  : false;
const SAME_KINDS: SameKinds = true;
void SAME_KINDS;

export const ActivityList = z.array(ActivitySummary);
export type ActivityList = z.infer<typeof ActivityList>;

/**
 * `GET /activities/stats`: what the summary of the Activities page cannot
 * count from the rows. `studentsInProgress` is the class members (staff
 * seats excluded) of the classrooms holding an open activity, each counted
 * once across classrooms — an anonymous poll has none.
 *
 * `classSizes` is one number per open activity that has a classroom (an
 * anonymous poll has none, so it is absent), in no particular order: the size
 * of that classroom by the same rule (enrollments, not staff, one per email).
 * It is the class an activity is open to, NOT how many are taking part; two
 * activities of one classroom both count its whole class. The Activities
 * summary draws one segment per entry.
 */
export const ActivityStats = z.object({
  studentsInProgress: z.number().int().nonnegative(),
  classSizes: z.array(z.number().int().nonnegative()),
});
export type ActivityStats = z.infer<typeof ActivityStats>;
