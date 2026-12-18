import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, isNull, ne, sql, type SQL } from "drizzle-orm";

import { EvaluationSettings } from "@quiz/contracts";
import { ipAllowed, practiceIgnoresSittingConditions, trustedClientsOf } from "@quiz/domain";

import { confined } from "../../auth/sessionAuth.js";
import { qualified, type Db } from "../../db/client.js";
import {
  attempts,
  audienceAdmits,
  classrooms,
  courses,
  enrollments,
  evaluations,
  ownedPollSql,
} from "../../db/schema.js";
import { first } from "../../db/query.js";
import { accessWhere, callerOf, routeLoader, staffAccess, staffScoped, type Caller } from "./core.js";

// ---------------------------------------------------------------------------
// Evaluation and attempt loaders (WP5) — the
// entity is LOADED only if access holds, and the failure is a 404 that a
// missing entity would produce too (invariant 6).
// ---------------------------------------------------------------------------

interface EvaluationScope {
  evaluation: typeof evaluations.$inferSelect;
  classroom: typeof classrooms.$inferSelect;
}

/** Loads an evaluation by id for a member of its course's teaching staff. */
const findStaffEvaluation = (app: FastifyInstance, req: FastifyRequest, evaluationId: string): Promise<EvaluationScope | null> => {
  const query = app.db.select({ evaluation: evaluations, classroom: classrooms }).from(evaluations)
    .innerJoin(classrooms, eq(evaluations.classroomId, classrooms.id));
  return staffScoped(callerOf(req), query, eq(evaluations.id, evaluationId), classrooms.courseId);
};

export const loadEvaluation = routeLoader(findStaffEvaluation);

/**
 * {@link loadEvaluation} for the read an MCP client's `list_contestations`
 * forwards to (ADR-139 §14): the caller's own portal session or a personal
 * or OAuth token; never the help assistant's (ADR-080 §8).
 */
export const assistantEvaluation = routeLoader(findStaffEvaluation, { admit: "portalOrToken" });

/**
 * An evaluation TEMPLATE (ADR-031) and its course, for a member of that
 * course's staff; null otherwise. A template is a row of `evaluations` whose
 * `course_id` is set, so the inner join on `courses` through that column is
 * what tells it apart: a classroom's evaluation or a poll never matches.
 */
function findTemplate(db: Db, user: Caller, templateId: string) {
  const query = db.select({ template: evaluations, course: courses }).from(evaluations)
    .innerJoin(courses, eq(evaluations.courseId, courses.id));
  return staffScoped(user, query, eq(evaluations.id, templateId));
}

/** {@link findTemplate}, answering the 404 of a missing template (invariant 6). */
export const loadTemplate = routeLoader((app, req, templateId: string) =>
  findTemplate(app.db, callerOf(req), templateId),
);

type ReachableEvaluation = {
  evaluation: typeof evaluations.$inferSelect;
  staff: boolean;
  /**
   * Whether its classroom is archived, read with the student's seat; `null`
   * on the staff branch, which does not read it (ADR-122: an archived
   * classroom takes no practice attempt).
   */
  archived: boolean | null;
};

/**
 * THE access predicate of an anonymous poll — an evaluation with no
 * classroom AND no course (`evaluations_home_ck`; ADR-014, addendum
 * 2026-09-27; ADR-031) — on a query that has `evaluations` in scope. There
 * is no course and so no staff: the teacher who launched it OWNS it, and
 * nobody else reaches it (an admin with Super Powers, through `accessWhere`). A colleague gets
 * the same 404 as for a poll that does not exist.
 */
function ownedPollAccess(userId: string): SQL {
  // `classroom_id is null` alone is no longer a poll: a template has none
  // either (ADR-031), and its creator must NOT own it through this door.
  return sql`(${ownedPollSql()} and ${qualified(evaluations.createdBy)} = ${userId})`;
}

/**
 * "The caller manages this row", on a query that has `evaluations` in scope
 * and `classrooms` LEFT-joined on its classroom: a staff seat on its course —
 * the classroom's, or a template's own (ADR-031) — or the ownership of an
 * anonymous poll. Undefined with Super Powers, like {@link accessWhere}. For a
 * query that must tell what it may name from what it may only count (the
 * pool-delete refusal), not for loading one entity.
 */
export function managedEvaluationAccess(user: Caller): SQL | undefined {
  return accessWhere(user, ownEvaluationAccess(user));
}

/**
 * {@link managedEvaluationAccess} WITHOUT the Super Powers override: what the
 * caller manages in their own name — a staff seat, or a poll they own. The
 * Activities section (#190) lists exactly this, for an admin as for any
 * teacher: their page is their own work, not the whole platform's.
 */
export function ownEvaluationAccess(user: Caller): SQL {
  const course = sql`coalesce(${qualified(evaluations.courseId)}, ${qualified(classrooms.courseId)})`;
  return sql`(${staffAccess(user.id, course)} OR ${ownedPollAccess(user.id)})`;
}

/**
 * An evaluation the caller MANAGES: through a staff seat on its classroom's
 * course (`staffAccess`), or — a poll with no classroom — as its owner
 * (`ownedPollAccess`). Super Powers reach both. Null otherwise.
 *
 * `loadEvaluation` above keeps the classroom join, and therefore never finds
 * a classroom-less poll: the generic evaluation routes (settings, items,
 * grading, results) have nothing to offer one, and answer it 404. The poll
 * module and the live stream are the two places that load through this.
 */
export async function findManagedEvaluation(
  db: Db,
  user: Caller,
  evaluationId: string,
): Promise<typeof evaluations.$inferSelect | null> {
  const query = db.select({ evaluation: evaluations }).from(evaluations)
    .innerJoin(classrooms, eq(evaluations.classroomId, classrooms.id));
  const row = await staffScoped(user, query, eq(evaluations.id, evaluationId), classrooms.courseId);
  if (row) return row.evaluation;
  return first(db
    .select()
    .from(evaluations)
    .where(
      and(
        eq(evaluations.id, evaluationId),
        ownedPollSql(),
        accessWhere(user, ownedPollAccess(user.id)),
      ),
    ));
}

/**
 * The same evaluation seen from the student side: reachable through a CLAIMED
 * roster seat in its classroom, and nothing else. A staff member also passes,
 * which is what makes the teacher preview, the dashboard and the SSE stream
 * share one predicate — and so does the owner of a poll with no classroom
 * ({@link findManagedEvaluation}), whose projection listens on the stream.
 * A `draft` is the staff's alone: a student who knows its id is answered
 * like a stranger (the student home lists none either, `studentBoard`; a
 * `scheduled` one is a card there, ADR-092 §3). A seat outside the
 * partial audience of an evaluation (ADR-152) holds none of it. Null when
 * none holds.
 */
export async function findReachableEvaluation(
  db: Db,
  user: Caller,
  evaluationId: string,
): Promise<ReachableEvaluation | null> {
  const managed = await findManagedEvaluation(db, user, evaluationId);
  if (managed) return { evaluation: managed, staff: true, archived: null };

  const [student] = await db
    .select({ evaluation: evaluations, archivedAt: classrooms.archivedAt })
    .from(evaluations)
    .innerJoin(
      enrollments,
      and(
        eq(enrollments.classroomId, evaluations.classroomId),
        eq(enrollments.userId, user.id),
        // ADR-152: a seat outside a partial audience reaches nothing — a 404.
        audienceAdmits(evaluations),
      ),
    )
    .innerJoin(classrooms, eq(classrooms.id, evaluations.classroomId))
    .where(and(eq(evaluations.id, evaluationId), ne(evaluations.state, "draft")))
    .limit(1);
  return student ? { evaluation: student.evaluation, staff: false, archived: student.archivedAt !== null } : null;
}

/**
 * ADR-027, ADR-051 §2: why this request may NOT sit `evaluation` — enter it,
 * answer it, watch it as a participant — or `null` when it may. THE rule of
 * the trusted clients:
 * - a confined session (`seb`, `kiosk`) sits its own evaluation and nothing
 *   else, and only while that evaluation still accepts its kind;
 * - any other session sits only an evaluation that accepts no trusted
 *   client, staff included: a teacher rehearses a SEB exam with its `.seb`,
 *   like a student;
 * - nobody sits from outside the room (F-EVAL-12): the IP allow-list holds on
 *   every sitting request, whatever the kind, not only at the entry.
 * `staffWatch` is a staff member watching somebody else (dashboard,
 * inspector), which is not sitting. `practice` is a practice attempt, its
 * entry or its own routes (ADR-122): a confined session never practises, and
 * an EXAM's practice is not its sitting — its trusted clients and its IP
 * allow-list protect the sitting, and are not asked again (ADR-142 §4); an
 * exercise's practice keeps its allow-list (ADR-122 §5). Checked after the
 * loaders of invariant 6; `client` is answered with their 404.
 */
export function sitRefusal(
  req: FastifyRequest,
  evaluation: typeof evaluations.$inferSelect,
  staffWatch: boolean,
  practice = false,
): "client" | "ip" | null {
  const auth = req.auth;
  if (practice && confined(auth)) return "client";
  if (practice && practiceIgnoresSittingConditions(evaluation.mode)) return null;
  // The twin of `trustedClients()` in `evaluation/reads.ts`, computed here
  // from the domain rule so that guards never imports the evaluation facade.
  const clients = trustedClientsOf(evaluation.mode, EvaluationSettings.parse(evaluation.settings));
  const refused = confined(auth)
    ? auth.evaluationId !== evaluation.id || !clients.includes(auth.kind)
    : !staffWatch && clients.length > 0;
  if (refused) return "client";
  if (!staffWatch && !ipAllowed(evaluation.ipAllowlist, req.ip)) return "ip";
  return null;
}

/** `findReachableEvaluation`, answering 404 when it finds nothing. */
export const reachableEvaluation = routeLoader((app, req, evaluationId: string) =>
  findReachableEvaluation(app.db, callerOf(req), evaluationId),
);

/**
 * `/attempts/:id` — the student's own attempt. A teacher does NOT reach a
 * student route: they have `/evaluations/:id/attempts/:attemptId` instead,
 * which is read-only and audited once per opening (`attempt.read`, #875).
 */
export const ownAttempt = routeLoader((app, req, attemptId: string) =>
  findOwnAttempt(app.db, callerOf(req).id, attemptId),
);

/**
 * The attempt and its evaluation if the attempt is `userId`'s own; null
 * otherwise. The query of {@link ownAttempt}, which the personal data export
 * (ADR-112) asks too.
 */
export async function findOwnAttempt(db: Db, userId: string, attemptId: string) {
  return first(db
    .select({ attempt: attempts, evaluation: evaluations })
    .from(attempts)
    .innerJoin(evaluations, eq(attempts.evaluationId, evaluations.id))
    // ADR-125 §12: an attempt a paper copy replaced is never the student's
    // again — not its view, its feedback nor its copy: the 404 of a miss.
    .where(and(eq(attempts.id, attemptId), eq(attempts.userId, userId), isNull(attempts.supersededBy))));
}

/** Any attempt of an evaluation the caller is staff of (dashboard, controls). */
export const staffAttempt = routeLoader(async (app, req, p: { evaluationId: string; attemptId: string }) => {
  const query = app.db.select({ attempt: attempts }).from(attempts)
    .innerJoin(evaluations, eq(attempts.evaluationId, evaluations.id))
    .innerJoin(classrooms, eq(evaluations.classroomId, classrooms.id));
  const match = and(eq(attempts.id, p.attemptId), eq(attempts.evaluationId, p.evaluationId));
  return (await staffScoped(callerOf(req), query, match, classrooms.courseId))?.attempt ?? null;
});

/**
 * An evaluation and one of its attempts, for its staff: the loader of the
 * routes on `/evaluations/:id/attempts/:attemptId` and their kin, bound to
 * the app once per plugin. Each half answers its own 404.
 */
export const loadEvaluationAttempt =
  (app: FastifyInstance) =>
  async (
    req: FastifyRequest,
    reply: FastifyReply,
    p: { id: string; attemptId: string },
  ): Promise<{
    evaluation: typeof evaluations.$inferSelect;
    attempt: typeof attempts.$inferSelect;
    /** The evaluation's course, for a role step (ADR-068). */
    courseId: string;
  } | null> => {
    const scope = await loadEvaluation(app, req, reply, p.id);
    if (!scope) return null;
    const attempt = await staffAttempt(app, req, reply, { evaluationId: p.id, attemptId: p.attemptId });
    return attempt && { evaluation: scope.evaluation, attempt, courseId: scope.classroom.courseId };
  };
