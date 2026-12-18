import type { FastifyInstance, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";

import { CONTESTATIONS_CONSENT } from "@quiz/contracts";

import { answers, attempts, classrooms, contestations, evaluations, gradings } from "../../db/schema.js";
import { callerOf, routeLoader, staffScoped } from "./core.js";

/**
 * What the routes of an MCP client's contestation tools reach (ADR-139 §14),
 * declared on each: a token of scope `quiz` — a `quiz:read` token's GET is
 * refused too, it sends students' words out — granted under the consent
 * that names contestations (`403 consent_required` below it). A portal
 * session is never asked.
 */
export const ASSISTANT_REACH = { tokenScope: "quiz", tokenConsent: CONTESTATIONS_CONSENT } as const;

/**
 * What a staff read that names students beside their grades declares when
 * it also takes a token (ADR-022 §C, addendum of 2026-11-29): a token of
 * scope `api` only, so a `quiz` or `quiz:read` token — an MCP tool's
 * in-process call included — gets `403 insufficient_scope`. The project's
 * grading screen and a repository's criteria; an MCP client reads them
 * under the students' handles on routes of their own.
 */
export const NAMED_GRADES_REACH = { tokenScope: "api" } as const;

// ---------------------------------------------------------------------------
// Grading loaders (WP6) — an answer and a grading are reached through the
// evaluation they belong to, by the same predicate as everything above, and
// an unreachable one is a 404 (invariant 6).
// ---------------------------------------------------------------------------

interface AnswerScope {
  answer: typeof answers.$inferSelect;
  attempt: typeof attempts.$inferSelect;
  evaluation: typeof evaluations.$inferSelect;
  /** The evaluation's course, for the role step of a grading write (ADR-068). */
  courseId: string;
}

/** `/answers/:answerId/…` — teacher side (the grading panel). */
export const staffAnswer = routeLoader((app, req, answerId: string): Promise<AnswerScope | null> => {
  const query = app.db
    .select({ answer: answers, attempt: attempts, evaluation: evaluations, courseId: classrooms.courseId }).from(answers)
    .innerJoin(attempts, eq(answers.attemptId, attempts.id))
    .innerJoin(evaluations, eq(attempts.evaluationId, evaluations.id))
    .innerJoin(classrooms, eq(evaluations.classroomId, classrooms.id));
  return staffScoped(callerOf(req), query, eq(answers.id, answerId), classrooms.courseId);
});

interface GradingScope {
  grading: typeof gradings.$inferSelect;
  evaluation: typeof evaluations.$inferSelect;
  /** As {@link AnswerScope}. */
  courseId: string;
}

/** `/gradings/:id/…` — the same motif, from the grading itself. */
export const staffGrading = routeLoader((app, req, gradingId: string): Promise<GradingScope | null> => {
  const query = app.db.select({ grading: gradings, evaluation: evaluations, courseId: classrooms.courseId }).from(gradings)
    .innerJoin(attempts, eq(gradings.attemptId, attempts.id))
    .innerJoin(evaluations, eq(attempts.evaluationId, evaluations.id))
    .innerJoin(classrooms, eq(evaluations.classroomId, classrooms.id));
  return staffScoped(callerOf(req), query, eq(gradings.id, gradingId), classrooms.courseId);
});

interface ContestationScope {
  contestation: typeof contestations.$inferSelect;
  attempt: typeof attempts.$inferSelect;
  evaluation: typeof evaluations.$inferSelect;
  /** As {@link AnswerScope}. */
  courseId: string;
}

const findStaffContestation = (app: FastifyInstance, req: FastifyRequest, contestationId: string): Promise<ContestationScope | null> => {
  const query = app.db
    .select({ contestation: contestations, attempt: attempts, evaluation: evaluations, courseId: classrooms.courseId })
    .from(contestations)
    .innerJoin(attempts, eq(contestations.attemptId, attempts.id))
    .innerJoin(evaluations, eq(attempts.evaluationId, evaluations.id))
    .innerJoin(classrooms, eq(evaluations.classroomId, classrooms.id));
  return staffScoped(callerOf(req), query, eq(contestations.id, contestationId), classrooms.courseId);
};

/** `/contestations/:id/…` (ADR-139) — the same motif, from the contestation's attempt. */
export const staffContestation = routeLoader(findStaffContestation);

/**
 * {@link staffContestation} for an assistant's proposal (ADR-139 §14): the
 * caller's own portal session or a personal or OAuth token — the MCP
 * server's; never the help assistant's (ADR-080 §8), never a `seb` session.
 */
export const proposingContestation = routeLoader(findStaffContestation, { admit: "portalOrToken" });

/** {@link staffContestation} for the owner's confirmation of a proposal and its discard: the caller's own portal session only, never a token. */
export const portalContestation = routeLoader(findStaffContestation, { admit: "portal" });
