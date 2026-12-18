import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";

import type { PoolRole } from "@quiz/contracts";
import { effectivePoolRole, poolRoleAllows, type CoursePoolMode } from "@quiz/domain";

import { qualified, type Db } from "../../db/client.js";
import {
  categories,
  coursePools,
  courseStaff,
  evaluationItems,
  evaluations,
  poolMembers,
  poolSubscriptions,
  pools,
  questionVersions,
  questions,
} from "../../db/schema.js";
import { first } from "../../db/query.js";
import { accessWhere, callerOf, routeLoader, staffAccount, type Caller } from "./core.js";

/**
 * Rule 3 of ADR-013, written once: the pool is linked to a course whose staff
 * seat satisfies `match` (a condition on `course_staff`). `poolAccess`, the
 * pool list's role facts, the roles and the derived visibility all read it
 * here. `mode` narrows it to the links of that mode (ADR-095): the staff are
 * contributors through an `edit` link only; the shelf also counts a `read` link, while the pool is public.
 */
export function linkedCourseStaff(match: SQL, mode?: CoursePoolMode): SQL {
  const only = mode ? sql` AND ${qualified(coursePools.mode)} = ${mode}` : sql``;
  return sql`EXISTS (SELECT 1 FROM ${coursePools} JOIN ${courseStaff} ON ${qualified(courseStaff.courseId)} = ${qualified(coursePools.courseId)} WHERE ${qualified(coursePools.poolId)} = ${qualified(pools.id)} AND ${match}${only})`;
}

/**
 * A `course_pools` row that counts (ADR-095): an `edit` link always, a `read`
 * link only while its pool is public. The rule is stated where the rows are
 * read (the course's question picker, what `addItems` pins), never trusted
 * from the rows: an orphan read link on a private pool opens nothing.
 */
export const countingCoursePool: SQL = sql`(${qualified(coursePools.mode)} = 'edit' OR EXISTS (SELECT 1 FROM ${pools} WHERE ${qualified(pools.id)} = ${qualified(coursePools.poolId)} AND ${qualified(pools.isPublic)}))`;

/** The account subscribed to the pool (`pool_subscriptions`, ADR-095). One definition, read by the shelf and by the pool's own state. */
export function subscribed(userId: string): SQL<boolean> {
  return sql<boolean>`EXISTS (SELECT 1 FROM ${poolSubscriptions} WHERE ${qualified(poolSubscriptions.poolId)} = ${qualified(pools.id)} AND ${qualified(poolSubscriptions.userId)} = ${userId})`;
}

/** The account owns the pool, sits on it, or is staff of a course linked to it for editing: ties that hold on a private pool too. */
function writerReach(userId: string): SQL {
  return sql`(${qualified(pools.ownerId)} = ${userId} OR EXISTS (SELECT 1 FROM ${poolMembers} WHERE ${qualified(poolMembers.poolId)} = ${qualified(pools.id)} AND ${qualified(poolMembers.userId)} = ${userId}) OR ${linkedCourseStaff(sql`${qualified(courseStaff.userId)} = ${userId}`, "edit")})`;
}

/**
 * What puts a pool on the account's own shelf (ADR-095). The rule is stated,
 * not trusted from the rows: a subscription or a read link counts only while
 * the pool is public, so a row that survived an unpublication opens nothing.
 */
function ownReach(userId: string): SQL {
  return sql`(${writerReach(userId)} OR (${qualified(pools.isPublic)} AND (${linkedCourseStaff(sql`${qualified(courseStaff.userId)} = ${userId}`)} OR ${subscribed(userId)})))`;
}

/**
 * THE access predicate for a pool, on a query that has `pools` in scope
 * (F-POOL-05, F-POOL-06). A pool is reached by:
 *   - its owner (`pools.owner_id`);
 *   - a named member (`pool_members`), whatever their role;
 *   - every teacher, when the pool is `public` — the pool screen is read-only
 *     for them unless they are also a member (decided in ADR-013);
 *   - anyone on the staff of a course the pool is linked to (`course_pools`).
 *
 * Same motif as `staffAccess` — a caller who fails it gets a 404, never a
 * 403, so the existence of someone else's private pool never leaks. What a
 * caller may DO once they are in is `poolRoleOf` below, and failing THAT is a
 * 403: they already know the pool exists.
 *
 * And the caller's STORED role is staff (`STAFF_ROLES`), whatever branch lets
 * them in: a seat or an ownership kept by an account demoted to student (a
 * login never takes them away, ADR-013 rule 5) opens nothing, nor does a
 * `public` pool — the predicate holds by itself, without `teacherGuard`
 * (invariant 6). That EXISTS is uncorrelated, a primary-key lookup on
 * `users`: PostgreSQL evaluates it once per statement, not per pool row.
 */
export function poolAccess(userId: string): SQL {
  return sql`(${staffAccount(userId)} AND (${qualified(pools.isPublic)} OR ${writerReach(userId)}))`;
}

/**
 * "My pools" (ADR-095): the pools the account owns, sits on, reaches through
 * a linked course or subscribed to. A public pool the account has no such
 * tie to is reachable ({@link poolAccess}) but not on its shelf: the pool
 * list, the realtime topics and the assistant read this one, while loaders
 * and similar-question searches keep reading `poolAccess`.
 */
export function myPools(userId: string): SQL {
  return sql`(${staffAccount(userId)} AND ${ownReach(userId)})`;
}

/**
 * What the caller may DO in a pool they can already see. THE resolution order
 * is the pure rule `effectivePoolRole` of `@quiz/domain` (ADR-013) — this
 * function only loads the facts it needs, so the pool list can resolve the
 * same order in bulk without a second definition of it.
 */
export async function poolRoleOf(
  db: Db,
  pool: Pick<AccessiblePool, "id" | "ownerId" | "isPublic">,
  user: Pick<Caller, "id" | "reach">,
): Promise<PoolRole> {
  if (user.reach === "all" || pool.ownerId === user.id) return "owner";
  const [[member], [seat]] = await Promise.all([
    db
      .select({ role: poolMembers.role })
      .from(poolMembers)
      .where(and(eq(poolMembers.poolId, pool.id), eq(poolMembers.userId, user.id)))
      .limit(1),
    // Rule 3, the one definition: only an `edit` link makes the staff contributors.
    db
      .select({ editLink: linkedCourseStaff(sql`${qualified(courseStaff.userId)} = ${user.id}`, "edit") })
      .from(pools)
      .where(eq(pools.id, pool.id))
      .limit(1),
  ]);
  return effectivePoolRole({
    reachesAll: false,
    isOwner: false,
    memberRole: member?.role ?? null,
    isCourseStaff: seat?.editLink === true,
    isPublic: pool.isPublic,
  });
}

/** An `owner` does everything a `contributor` does, and so on down. */
const roleAllows = poolRoleAllows;

/**
 * The WRITE half of the pool motif, used by every write route of the module.
 *
 * The caller has already been let in by `poolAccess`, so a role they do not
 * hold is answered `403 forbidden`, NOT 404: invariant 6 hides the EXISTENCE
 * of an entity, and this caller can legitimately see it. A 404 here would
 * also leave the SPA unable to tell "the pool is gone" from "you may only
 * read it".
 */
export async function requirePoolRole(
  app: FastifyInstance,
  req: FastifyRequest,
  reply: FastifyReply,
  pool: Pick<AccessiblePool, "id" | "ownerId" | "isPublic">,
  needed: PoolRole,
): Promise<PoolRole | null> {
  const role = await poolRoleOf(app.db, pool, callerOf(req));
  if (roleAllows(role, needed)) return role;
  await reply.code(403).send({
    error: "forbidden",
    message: needed === "owner" ? "Only an owner of this pool may do that" : "Read-only access",
    role,
  });
  return null;
}

// ---------------------------------------------------------------------------
// Pool loaders — same motif, `poolAccess` instead of `staffAccess`.
// ---------------------------------------------------------------------------

type AccessiblePool = typeof pools.$inferSelect;

/** The pool if `poolAccess` holds for the caller; null otherwise. */
export async function findAccessiblePool(
  db: Db,
  user: Caller,
  poolId: string,
): Promise<AccessiblePool | null> {
  return first(db
    .select()
    .from(pools)
    .where(and(eq(pools.id, poolId), accessWhere(user, poolAccess(user.id)))));
}

/** `/pools/:id` */
export const accessiblePool = routeLoader((app, req, params: { id: string }) =>
  findAccessiblePool(app.db, callerOf(req), params.id),
);

type QuestionScope = { question: typeof questions.$inferSelect; pool: AccessiblePool };

/**
 * The question AND its pool if `poolAccess` holds; null otherwise.
 * Soft-deleted questions are found on purpose: hard deletion is a route too.
 */
export async function findAccessibleQuestion(
  db: Db,
  user: Caller,
  questionId: string,
): Promise<QuestionScope | null> {
  return first(db
    .select({ question: questions, pool: pools })
    .from(questions)
    .innerJoin(pools, eq(questions.poolId, pools.id))
    .where(and(eq(questions.id, questionId), accessWhere(user, poolAccess(user.id)))));
}

/**
 * A question written in the poll launcher and never kept (`pool_id` null,
 * ADR-014 addenda 2026-09-23 and 2026-09-27), loaded if and only if the
 * caller LAUNCHED a poll on it (or has Super Powers); null otherwise. It has no
 * pool for `poolAccess` to read, and the polls that froze it are the only
 * thing that ties it to anyone: the launcher's "Recent polls" lists it on
 * exactly this ground, so the two cannot disagree.
 */
export async function findOwnUnsavedPollQuestion(
  db: Db,
  user: Caller,
  questionId: string,
): Promise<typeof questions.$inferSelect | null> {
  const launched = sql`EXISTS (SELECT 1 FROM ${evaluationItems} JOIN ${evaluations} ON ${qualified(evaluations.id)} = ${qualified(evaluationItems.evaluationId)} JOIN ${questionVersions} ON ${qualified(questionVersions.id)} = ${qualified(evaluationItems.questionVersionId)} WHERE ${qualified(questionVersions.questionId)} = ${qualified(questions.id)} AND ${qualified(evaluations.mode)} = 'poll' AND ${qualified(evaluations.createdBy)} = ${user.id})`;
  return first(db
    .select()
    .from(questions)
    .where(and(eq(questions.id, questionId), isNull(questions.poolId), accessWhere(user, launched))));
}

/** `/questions/:id` — so a handler never has to re-check anything. */
export const accessibleQuestion = routeLoader((app, req, params: { id: string }) =>
  findAccessibleQuestion(app.db, callerOf(req), params.id),
);

/** `/categories/:id` — the category AND its pool. */
export const accessibleCategory = routeLoader(async (app, req, params: { id: string }) => {
  return first(app.db
    .select({ category: categories, pool: pools })
    .from(categories)
    .innerJoin(pools, eq(categories.poolId, pools.id))
    .where(and(eq(categories.id, params.id), accessWhere(callerOf(req), poolAccess(callerOf(req).id)))));
});
