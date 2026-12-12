/**
 * Route guards and access loaders shared by the API modules.
 *
 * Guards are preHandler factories (bound to the Fastify instance once per
 * plugin). Access loaders implement the single authorization motif of the
 * teacher API: load the entity if and only if the current user has access to
 * its course, otherwise reply 404 and return null — indistinguishable from a
 * missing entity.
 *
 * Where a caller cannot answer through a `reply` (the SSE handler, a route
 * that resolves a second entity from its body), the loader is split: a
 * `find…` FINDER returns the entity or null and never touches the reply, and
 * the reply-aware loader is that finder plus the 404. One query, two doors.
 *
 * `holdsCourseSeat` and `classroomStaffIds` live here too: this file owns the
 * `course_staff` predicate, and they read the same seats.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, isNull, ne, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { PgSelect } from "drizzle-orm/pg-core";

import { CONTESTATIONS_CONSENT, EvaluationSettings, type CourseRole, type PoolRole, type StudentSeat } from "@quiz/contracts";
import {
  type CoursePoolMode,
  courseRoleAllows,
  effectiveCourseRole,
  effectivePoolRole,
  ipAllowed,
  poolRoleAllows,
  PROJECT_LIVE_STATES,
  PROJECT_VISIBLE_STATES,
  practiceIgnoresSittingConditions,
  trustedClientsOf,
  type ProjectStateName,
  type TrustedClient,
} from "@quiz/domain";

import { PORTAL, confined, delegated, type SessionAuth, type SessionState } from "../auth/sessionAuth.js";
import { qualified, type Db } from "../db/client.js";
import { Unauthenticated } from "./http.js";
import {
  answers,
  attempts,
  audienceAdmits,
  categories,
  classrooms,
  contestations,
  coursePools,
  courseStaff,
  courses,
  enrollments,
  evaluationItems,
  evaluations,
  gradings,
  groupSets,
  poolMembers,
  poolSubscriptions,
  pools,
  questionVersions,
  questions,
  ownedPollSql,
  projectRepos,
  projects,
  sessions,
  STAFF_ROLES,
  surveys,
  users,
} from "../db/schema.js";
import { first } from "../db/query.js";

/**
 * THE access predicate, on a query that has `courses` in scope: a seat on
 * the course staff, whatever its role. It defines REACH — who sees the
 * course at all, and failing it is a 404 (invariant 6). What a member may DO
 * there is the second step, the seat's role (ADR-068): `requireCourseRole`
 * below, whose refusal is a 403, as for pools.
 *
 * Every loader below, the course listing and the SSE topics go through it:
 * one predicate, one definition of "who may work on this course". `courseId`
 * names the course column when the query reaches it by another way than
 * `courses.id` ({@link managedEvaluationAccess}).
 */
export function staffAccess(userId: string, courseId: AnyColumn | SQL = courses.id): SQL {
  return sql`EXISTS (SELECT 1 FROM ${courseStaff} WHERE ${courseStaff.courseId} = ${courseId} AND ${courseStaff.userId} = ${userId})`;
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

/** The account holds a staff role: the first half of every pool predicate. */
function staffAccount(userId: string): SQL {
  const staff = sql.join(
    STAFF_ROLES.map((role) => sql`${role}`),
    sql`, `,
  );
  return sql`EXISTS (SELECT 1 FROM ${users} WHERE ${qualified(users.id)} = ${userId} AND ${qualified(users.role)} IN (${staff}))`;
}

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

/**
 * What the caller may DO on a course they already reach (ADR-068). THE
 * resolution is the pure rule `effectiveCourseRole` of `@quiz/domain`: an
 * owner under Super Powers, otherwise the seat's role; null without a seat.
 */
async function courseRoleOf(
  db: Db,
  courseId: string,
  user: Pick<Caller, "id" | "reach">,
): Promise<CourseRole | null> {
  if (user.reach === "all") return effectiveCourseRole({ reachesAll: true, seatRole: null });
  const seat = await seatOf(db, courseId, user.id);
  return effectiveCourseRole({ reachesAll: false, seatRole: seat?.role ?? null });
}

/** The user's own seat on the course staff, whatever their reach, or null: Super Powers hold none. */
export async function seatOf(db: Db, courseId: string, userId: string) {
  return first(db
    .select({ role: courseStaff.role })
    .from(courseStaff)
    .where(and(eq(courseStaff.courseId, courseId), eq(courseStaff.userId, userId))));
}

/**
 * The role half of the course motif, the twin of {@link requirePoolRole}.
 * The caller has already been let in by `staffAccess`, so a role they do
 * not hold is `403 owner_required`, NOT 404: they know the course exists.
 * `ownSeat`: the caller's own seat alone counts, Super Powers never stand in
 * for it — for an act that must outlive them, such as the class insights'
 * unlock a token reads afterwards (ADR-151 §7).
 */
export async function requireCourseRole(
  app: FastifyInstance,
  req: FastifyRequest,
  reply: FastifyReply,
  courseId: string,
  needed: CourseRole,
  { ownSeat = false }: { ownSeat?: boolean } = {},
): Promise<CourseRole | null> {
  const caller = callerOf(req);
  const role = await courseRoleOf(app.db, courseId, ownSeat ? { ...caller, reach: "seats" } : caller);
  if (courseRoleAllows(role, needed)) return role;
  await reply
    .code(403)
    .send({ error: "owner_required", message: "Only an owner of this course may do that" });
  return null;
}

/**
 * The account holds a seat on at least one course staff: what makes a
 * teacher (`decideRole`) and what the course kinds of notification are sent
 * to (`tellStaff`, `staffOf`).
 */
export async function holdsCourseSeat(db: Db, userId: string): Promise<boolean> {
  const [seat] = await db
    .select({ courseId: courseStaff.courseId })
    .from(courseStaff)
    .where(eq(courseStaff.userId, userId))
    .limit(1);
  return seat !== undefined;
}

/**
 * The staff seats of a classroom's course (`course_staff`, the rows
 * `staffAccess` reads): the ONE audience of a staff notification about a
 * classroom or what it holds (F-NOTIF-11) — an evaluation's grading, a
 * project's deadline, its organization lost — and of the hints addressed to
 * `teacher:<id>`. A seatless admin is never among them.
 */
export async function classroomStaffIds(db: Db, classroomId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: courseStaff.userId })
    .from(courseStaff)
    .innerJoin(classrooms, eq(classrooms.courseId, courseStaff.courseId))
    .where(eq(classrooms.id, classroomId));
  return [...new Set(rows.map((r) => r.userId))];
}

/** Whether the caller is an owner of the course (ADR-068): for a write whose role requirement depends on its effect. */
export async function isCourseOwner(db: Db, courseId: string, user: Pick<Caller, "id" | "reach">): Promise<boolean> {
  return courseRoleAllows(await courseRoleOf(db, courseId, user), "owner");
}

/**
 * A route loader of invariant 6 with a role step after it: the entity (the
 * loader's own 404), then — when there is one — the `role` step, which
 * answers its own 403 and returns null. It runs INSIDE `load`, so the route
 * wrapper refuses before it parses the body: a malformed body from a caller
 * without the role is a 403 like a well-formed one.
 */
export function withRoleStep<P, S>(
  load: (req: FastifyRequest, reply: FastifyReply, params: P) => Promise<S | null>,
  role: ((req: FastifyRequest, reply: FastifyReply, scope: S) => Promise<boolean>) | undefined,
) {
  if (!role) return load;
  return async (req: FastifyRequest, reply: FastifyReply, params: P): Promise<S | null> => {
    const scope = await load(req, reply, params);
    if (scope === null) return null;
    return (await role(req, reply, scope)) ? scope : null;
  };
}

/**
 * {@link withRoleStep} with {@link requireCourseRole}'s 403 (owner or
 * assistant, ADR-068). `needed` may depend on the loaded entity: a grading
 * write is the owner's once the evaluation is released (§3, amended
 * 2026-10-10). `ownSeat`: see {@link requireCourseRole}.
 */
export function withCourseRole<P, S>(
  app: FastifyInstance,
  load: (req: FastifyRequest, reply: FastifyReply, params: P) => Promise<S | null>,
  courseIdOf: (scope: S) => string,
  needed: CourseRole | ((scope: S) => CourseRole) | undefined,
  opts: { ownSeat?: boolean } = {},
) {
  return withRoleStep(
    load,
    needed &&
      (async (req, reply, scope) => {
        const role = typeof needed === "function" ? needed(scope) : needed;
        return (await requireCourseRole(app, req, reply, courseIdOf(scope), role, opts)) !== null;
      }),
  );
}

/** Teacher only; admins pass too. */
export function teacherGuard(app: FastifyInstance) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const denied = await app.requireSession(req, reply);
    if (denied) return denied;
    if (callerOf(req).role !== "teacher" && callerOf(req).role !== "admin") {
      return reply.code(403).send({ error: "forbidden" });
    }
    return undefined;
  };
}

/**
 * Super admin only — the admin ROLE's own functions (the user and teacher
 * lists, the metrics, the `admin` topic), which never need Super Powers.
 * Reaching somebody else's content is not one of them: that is the caller's
 * `reach` (ADR-054). `hidden`: anyone else gets the 404 of a missing entity
 * rather than a 403, for a route on an entity a non-admin could reach
 * otherwise (invariant 6: the refusal says nothing about the entity).
 *
 * A personal token reaches these routes only if it expires (audit L6, the
 * product owner's decision of 2026-10-10): an endless one gets `403
 * token_expiry_required`, after the role, so it says nothing to a
 * non-admin. The MCP tools keep working with tokens that do.
 */
export function adminGuard(app: FastifyInstance, { hidden = false } = {}) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const denied = await app.requireSession(req, reply);
    if (denied) return denied;
    if (callerOf(req).role !== "admin") {
      return reply.code(hidden ? 404 : 403).send({ error: hidden ? "not_found" : "forbidden" });
    }
    if (req.endlessToken) {
      return reply.code(403).send({
        error: "token_expiry_required",
        message: "An administration route takes a token that expires: create one with a lifetime",
      });
    }
    return undefined;
  };
}

async function notFound(reply: FastifyReply): Promise<null> {
  await reply.code(404).send({ error: "not_found" });
  return null;
}

/**
 * The reply-aware door of a `find…` finder (invariant 6): its entity, or the
 * 404 of a missing one. The access predicate stays in the finder's query.
 * `admit` says which callers are let in at all, BEFORE anything is loaded
 * (anyone else gets the same 404): `any` (the default); `session`, any
 * session but never a token nor the help assistant (`authVia: "session"`);
 * `portal`, the caller's own portal session only ({@link ownPortalSession});
 * or `portalOrToken`, that or a personal or OAuth token (`authVia: "token"`,
 * the MCP server's; never the help assistant's, ADR-022).
 */
type Admit = "any" | "session" | "portal" | "portalOrToken";

function admits(admit: Admit, req: FastifyRequest): boolean {
  if (admit === "any") return true;
  if (admit === "session") return req.authVia === "session";
  return ownPortalSession(req.auth) || (admit === "portalOrToken" && req.authVia === "token");
}

function routeLoader<P, T>(
  find: (app: FastifyInstance, req: FastifyRequest, params: P) => Promise<T | null>,
  { admit = "any" }: { admit?: Admit } = {},
) {
  return async (app: FastifyInstance, req: FastifyRequest, reply: FastifyReply, params: P): Promise<T | null> => {
    if (!admits(admit, req)) return notFound(reply);
    return (await find(app, req, params)) ?? notFound(reply);
  };
}

/**
 * How far a caller reaches (ADR-054): `all` is everyone's content, `seats`
 * is what their own staff seats, pool roles and polls give them — which is
 * where an admin stands too, unless they switched Super Powers on.
 */
export type Reach = "all" | "seats";

/**
 * Who is asking: the fields every access decision reads. `reach` is
 * REQUIRED, so a caller built by hand from `req.user` does not compile:
 * every one goes through {@link callerOf}.
 */
export interface Caller {
  id: string;
  role: string;
  reach: Reach;
}

/**
 * The caller's OWN portal session, pure: not delegated (ADR-034), not a
 * confined one (`seb`, `kiosk`: a whitelist of `portal`, so a new kind is
 * refused too), never a Bearer token (`auth` null). What Super Powers and
 * the GitHub account link (F-GH-05) both require.
 */
export function ownPortalSession(auth: Pick<SessionAuth, "kind" | "actorUserId"> | null): boolean {
  return auth !== null && auth.kind === "portal" && !delegated(auth);
}

/**
 * The preHandler of {@link ownPortalSession}: a session, then `403
 * session_required` for any other caller.
 */
export function ownSessionGuard(app: FastifyInstance) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const denied = await app.requireSession(req, reply);
    if (denied) return denied;
    if (!ownPortalSession(req.auth)) return reply.code(403).send({ error: "session_required" });
    return undefined;
  };
}

/**
 * Who may hold Super Powers at all (ADR-054), pure: an admin, through their
 * {@link ownPortalSession}. The enable and disable routes ask this; so does
 * {@link reachOf}, and `GET /me` (`superPowersAvailable`). Encoded a second
 * time, in SQL, by {@link superPowersHeld}: a change to one is a change to both.
 */
export function mayHoldSuperPowers(
  user: { role: string },
  auth: Pick<SessionAuth, "kind" | "actorUserId"> | null,
): boolean {
  return user.role === "admin" && ownPortalSession(auth);
}

/**
 * THE rule of the reach (ADR-054), pure: everyone's content while the
 * Super Powers of a session that may hold them run by the server's clock
 * (invariant 5); the role alone reaches nothing more than a teacher's seats.
 * Its other encoding, for a user with no session in hand, is the SQL
 * predicate {@link superPowersHeld}: a change to one is a change to both.
 */
export function reachOf(
  user: { role: string },
  auth: Pick<SessionState, "kind" | "actorUserId" | "superPowersUntil"> | null,
  now: Date,
): Reach {
  const on =
    mayHoldSuperPowers(user, auth) &&
    auth!.superPowersUntil !== null &&
    auth!.superPowersUntil.getTime() > now.getTime();
  return on ? "all" : "seats";
}

/**
 * {@link mayHoldSuperPowers} and {@link reachOf} — the same rule, the
 * second encoding of it — read for a user with no session in hand, as a
 * predicate: `userId` holds the `admin` role and one of their own sessions
 * (`portal`, not delegated), live, with Super Powers running, by the
 * database's clock. A change to either encoding is a change to both.
 */
function superPowersHeld(userId: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${sessions} JOIN ${users} ON ${qualified(users.id)} = ${qualified(sessions.userId)}
    WHERE ${qualified(sessions.userId)} = ${userId} AND ${qualified(users.role)} = 'admin'
      AND ${qualified(sessions.kind)} = ${PORTAL.kind} AND ${qualified(sessions.actorUserId)} IS NULL
      AND ${qualified(sessions.expiresAt)} > now() AND ${qualified(sessions.superPowersUntil)} > now())`;
}

/**
 * {@link accessWhere} over {@link staffAccess}, for a user with no session in
 * hand (a server-to-server call on their behalf, the review token route,
 * ADR-129 §7): Super Powers held now ({@link superPowersHeld}), or a seat on
 * the course (`courseId`, in the query's scope) while the account's STORED
 * role is staff, as the pool predicates read it — a seat kept by an account
 * demoted to student opens nothing (ADR-013 rule 5).
 *
 * `role: "owner"` narrows it to what {@link requireCourseRole}`(owner)` lets
 * through (the distribution's review, ADR-147 §5): Super Powers, under which
 * an administrator is an owner (`effectiveCourseRole`, whose SQL twin this
 * is), or an OWNER seat.
 */
export function userReachesCourse(userId: string, courseId: AnyColumn | SQL, role?: "owner"): SQL {
  const seat =
    role === undefined
      ? staffAccess(userId, courseId)
      : sql`EXISTS (SELECT 1 FROM ${courseStaff} WHERE ${courseStaff.courseId} = ${courseId} AND ${courseStaff.userId} = ${userId} AND ${courseStaff.role} = ${role})`;
  return sql`(${superPowersHeld(userId)} OR (${staffAccount(userId)} AND ${seat}))`;
}

/**
 * The caller of an authenticated request: its user, and its reach by
 * {@link reachOf} — computed once, by the session hook (`auth/plugin.ts`),
 * which reads the clock once per request.
 */
export function callerOf(req: FastifyRequest): Caller {
  if (!req.caller) throw new Unauthenticated();
  return req.caller;
}

/**
 * The whole user of an authenticated request, as the session hook resolved
 * it — for a handler that reads more than {@link callerOf} carries (a name,
 * an address, a locale). Both throw {@link Unauthenticated} without one,
 * which answers `requireSession`'s own 401.
 */
export function userOf(req: FastifyRequest): NonNullable<FastifyRequest["user"]> {
  if (!req.user) throw new Unauthenticated();
  return req.user;
}

/** What the session hook stores as `req.caller`. */
export function callerFor(
  user: { id: string; role: string },
  auth: SessionState | null,
  now: Date,
): Caller {
  return { id: user.id, role: user.role, reach: reachOf(user, auth, now) };
}

/**
 * Super Powers on, for a route that needs them beyond the admin role — the
 * link to act as a student (ADR-034, amended by ADR-054). After the route's
 * own guard: the caller is known and may already see the entity, so the
 * refusal is a 403, not a 404.
 */
export function superPowersGuard() {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (callerOf(req).reach === "all") return undefined;
    return reply
      .code(403)
      .send({ error: "super_powers_required", message: "This takes Super Powers" });
  };
}

/**
 * A caller with Super Powers reaches every course and pool; anyone else —
 * an admin without them included — needs a staff seat. Keeping this in one
 * helper is what stops the two rules drifting apart — every query gated by
 * `staffAccess` or `poolAccess` goes through it.
 */
export function accessWhere(user: Pick<Caller, "reach">, predicate: SQL): SQL | undefined {
  return user.reach === "all" ? undefined : predicate;
}

/**
 * "The caller already sees this user somewhere", which is exactly who may
 * fetch their uploaded picture (#318). The front end shows another user's
 * face in three places to a non-admin, and this predicate is their union:
 *   - the staff of a course, on its card (`listCourses`): a fellow seat;
 *   - a classroom's roster (`rosterView`): a seat on the staff of a course
 *     where that user sits a classroom (`enrollments`, claimed);
 *   - the pool list (`listPools`): the OWNER of a pool the caller reaches
 *     through `poolAccess` (ADR-013, amendment of 2026-10-04).
 * Plus the user themselves (the shell, the settings) and any admin, by ROLE,
 * with or without Super Powers (ADR-054 §2): the administration's account
 * lists show every face, and a picture is not a colleague's content. The one
 * "admin overrides" rule that reads `role`, not `reach`.
 * Nothing more: pool member lists show no avatar, so a seat in a shared
 * pool is no reason — only its owner shows. Undefined when nothing needs checking; a caller
 * who fails it gets the 404 of a missing picture (invariant 6).
 */
export function seesUser(user: Caller, subjectId: string): SQL | undefined {
  if (user.id === subjectId || user.role === "admin") return undefined;
  const staffedBySubject = sql`SELECT ${qualified(courseStaff.courseId)} FROM ${courseStaff}
    WHERE ${qualified(courseStaff.userId)} = ${subjectId}`;
  const satBySubject = sql`SELECT ${qualified(classrooms.courseId)} FROM ${enrollments}
    JOIN ${classrooms} ON ${qualified(classrooms.id)} = ${qualified(enrollments.classroomId)}
    WHERE ${qualified(enrollments.userId)} = ${subjectId}`;
  const subjectCourses = sql`${staffedBySubject} UNION ${satBySubject}`;
  return sql`(EXISTS (SELECT 1 FROM ${courses} WHERE ${staffAccess(user.id, qualified(courses.id))} AND ${qualified(courses.id)} IN (${subjectCourses}))
    OR EXISTS (SELECT 1 FROM ${pools} WHERE ${qualified(pools.ownerId)} = ${subjectId} AND ${poolAccess(user.id)}))`;
}

/**
 * THE staff-scoped finder (invariant 6): the first row of `query` that
 * `match` selects, if `staffAccess` holds on its course (`courseId`, in the
 * query's scope) or the caller has Super Powers (`accessWhere`); null
 * otherwise. A query that joins `classrooms` passes `classrooms.courseId`
 * (NOT NULL, a foreign key) and joins `courses` only when its row names it.
 */
async function staffScoped<Q extends { $dynamic(): PgSelect }>(
  user: Caller,
  query: Q,
  match: SQL | undefined,
  courseId: AnyColumn = courses.id,
): Promise<Awaited<ReturnType<Q["$dynamic"]>>[number] | null> {
  return first(query.$dynamic().where(and(match, accessWhere(user, staffAccess(user.id, courseId)))));
}

/*
 * The route loaders below take the `params` the route wrapper has already
 * parsed with its schema from `@quiz/contracts` (a malformed id is the
 * wrapper's 404, indistinguishable from a miss), and answer their own 404.
 */

/** Loads the course if and only if the current user is on its staff. */
export const accessibleCourse = routeLoader((app, req, params: { id: string }) =>
  staffScoped(callerOf(req), app.db.select().from(courses), eq(courses.id, params.id)),
);

/** The classroom + its course if the caller is on its staff; null otherwise. */
export function findAccessibleClassroom(db: Db, user: Caller, classroomId: string) {
  const query = db.select({ room: classrooms, course: courses }).from(classrooms)
    .innerJoin(courses, eq(classrooms.courseId, courses.id));
  return staffScoped(user, query, eq(classrooms.id, classroomId));
}

/** Loads the classroom + its course, gated by the same predicate. */
const classroomOfRequest = (app: FastifyInstance, req: FastifyRequest, params: { id: string }) =>
  findAccessibleClassroom(app.db, callerOf(req), params.id);

export const accessibleClassroom = routeLoader(classroomOfRequest);

// ---------------------------------------------------------------------------
// Projects (F-PROJ, merge task M3-02): the staff's routes, portal sessions
// only. A project is reached through its classroom's course, `staffAccess`
// in the WHERE; an impersonation, a `seb` or `kiosk` session, a Bearer
// token and anyone off the staff get the 404 of a missing project — except
// that the three authoring routes of a classroom (its projects, its sources,
// the creation) also take a personal or OAuth token
// (`assistantClassroom`, ADR-022 addendum of 2026-10-13), and so do
// the three grading routes by criteria (`gradingProject`,
// `gradingProjectRepo`, ADR-022 addendum of 2026-11-10).
// ---------------------------------------------------------------------------

/** The project, its classroom and course, if the caller is on the course's staff; null otherwise. */
export function findAccessibleProject(db: Db, user: Caller, projectId: string) {
  const query = db.select({ project: projects, room: classrooms, course: courses }).from(projects)
    .innerJoin(classrooms, eq(projects.classroomId, classrooms.id))
    .innerJoin(courses, eq(classrooms.courseId, courses.id));
  return staffScoped(user, query, eq(projects.id, projectId));
}

/** {@link findAccessibleProject} for the caller's own portal session, answering the 404 (invariant 6). */
export const accessibleProject = routeLoader(
  (app, req, params: { id: string }) => findAccessibleProject(app.db, callerOf(req), params.id),
  { admit: "portal" },
);

/**
 * A repository of a project the caller reaches (M3-05a): the project under
 * the same `staffAccess` as {@link findAccessibleProject}, in the WHERE, and
 * the repository by its id AND its project's — a repository of another
 * project is as missing as one that does not exist.
 */
export function findAccessibleProjectRepo(db: Db, user: Caller, projectId: string, repoId: string) {
  const query = db
    .select({ project: projects, repo: projectRepos, courseId: classrooms.courseId, classroomArchivedAt: classrooms.archivedAt })
    .from(projectRepos)
    .innerJoin(projects, eq(projectRepos.projectId, projects.id))
    .innerJoin(classrooms, eq(projects.classroomId, classrooms.id));
  return staffScoped(user, query, and(eq(projectRepos.id, repoId), eq(projects.id, projectId)), classrooms.courseId);
}

/** {@link findAccessibleProjectRepo} for the caller's own portal session, answering the 404 (invariant 6). */
export const accessibleProjectRepo = routeLoader(
  (app, req, params: { id: string; rid: string }) =>
    findAccessibleProjectRepo(app.db, callerOf(req), params.id, params.rid),
  { admit: "portal" },
);

/**
 * {@link accessibleProject} and {@link accessibleProjectRepo} for the three
 * routes an MCP client grades by criteria through (ADR-022, addendum of
 * 2026-11-10): the grading screen, a repository's criteria table and a
 * teacher's points for one criterion. A token's owner on the course's staff
 * reaches them as in their own portal session.
 */
export const gradingProject = routeLoader(
  (app, req, params: { id: string }) => findAccessibleProject(app.db, callerOf(req), params.id),
  { admit: "portalOrToken" },
);

export const gradingProjectRepo = routeLoader(
  (app, req, params: { id: string; rid: string }) =>
    findAccessibleProjectRepo(app.db, callerOf(req), params.id, params.rid),
  { admit: "portalOrToken" },
);

/**
 * The staff's classroom loader ({@link accessibleClassroom}: `staffAccess`)
 * admitting the caller's own portal session only: no token of any kind, no
 * impersonation, no confined session gets past it (the 404 of a missing
 * classroom).
 */
export const portalClassroom = routeLoader(classroomOfRequest, { admit: "portal" });

/**
 * {@link portalClassroom} for the classroom routes an MCP client reaches:
 * the three it creates a draft project through (ADR-022, addendum of
 * 2026-10-13) — a classroom's projects, its sources and the creation — and
 * the class insights' token-facing read (ADR-151), and a classroom's
 * surveys and their creation (ADR-153 §25, amended). A token's owner on the
 * course's staff reaches them as in their own portal session; never the
 * help assistant's token (ADR-080 §8); every other project route, and the
 * insights page's own read, stay portal-only.
 */
export const assistantClassroom = routeLoader(classroomOfRequest, { admit: "portalOrToken" });

// ---------------------------------------------------------------------------
// Group sets (ADR-070, merge task M3-15a): the staff's routes, portal
// sessions only, like the projects'. A set is reached through its
// classroom's course, `staffAccess` in the WHERE; anyone else gets the 404
// of a missing set. A group or a student of it is loaded by the service
// within the set (a group of another set, a line of another classroom: 404).
// ---------------------------------------------------------------------------

/** The set, its classroom and course, if the caller is on the course's staff; null otherwise. */
export function findAccessibleGroupSet(db: Db, user: Caller, setId: string) {
  const query = db.select({ set: groupSets, room: classrooms, course: courses }).from(groupSets)
    .innerJoin(classrooms, eq(groupSets.classroomId, classrooms.id))
    .innerJoin(courses, eq(classrooms.courseId, courses.id));
  return staffScoped(user, query, eq(groupSets.id, setId));
}

/** {@link findAccessibleGroupSet} for the caller's own portal session, answering the 404 (invariant 6). */
export const accessibleGroupSet = routeLoader(
  (app, req, params: { id: string }) => findAccessibleGroupSet(app.db, callerOf(req), params.id),
  { admit: "portal" },
);

// ---------------------------------------------------------------------------
// Group sets, the students' side (F-PROJ-22, ADR-070 §8; merge task M3-17).
// A student reads a classroom's sets through its student branch
// (`readableClassroom`, the student payload forced); a set reaches them only
// while it is open or a published project names it ({@link studentVisibleSet}).
// A student WRITES only by their own portal session on a claimed student
// seat ({@link selfFormingSeat}, {@link studentGroupSet}): a teacher in the
// student view, a staff seat, a `seb` or `kiosk` session, a token get the
// 404 of a missing set; an impersonation the 404 in development, and the
// auth plugin's `403 impersonation_read_only` elsewhere (ADR-034).
// ---------------------------------------------------------------------------

/**
 * A set open to its students now (F-PROJ-22): `open_until` ahead by the
 * server's clock, its classroom not archived. On a query that has
 * `group_sets` and `classrooms` in scope.
 */
export function openSet(now: Date): SQL {
  // Never NULL: the read takes it as a boolean column (`open`).
  return sql`(${qualified(groupSets.openUntil)} IS NOT NULL AND ${qualified(groupSets.openUntil)} > ${now.toISOString()}::timestamptz AND ${qualified(classrooms.archivedAt)} IS NULL)`;
}

/** `projects.state` among `states`, as a SQL list of literals (the states are the domain's closed list). */
function projectStateIn(states: readonly ProjectStateName[]): SQL {
  return sql`${qualified(projects.state)} IN (${sql.join(states.map((s) => sql`${s}`), sql`, `)})`;
}

/**
 * A project the students of its classroom see listed: not a draft
 * (`PROJECT_VISIBLE_STATES` — a `scheduled` one is announced, ADR-127) and
 * not archived. On a query that has `projects` in scope.
 */
export function visibleProject(): SQL {
  return sql`(${projectStateIn(PROJECT_VISIBLE_STATES)} AND ${qualified(projects.archivedAt)} IS NULL)`;
}

/**
 * A project open to the students of its classroom: published or locked
 * (`PROJECT_LIVE_STATES`, ADR-127) and not archived. On a query that has
 * `projects` in scope.
 */
export function liveProject(): SQL {
  return sql`(${projectStateIn(PROJECT_LIVE_STATES)} AND ${qualified(projects.archivedAt)} IS NULL)`;
}

/**
 * THE rule of which sets reach a student of their classroom (ADR-070 §8 as
 * amended 2026-10-05, S2): an {@link openSet open} one, or one a
 * {@link liveProject published project} of the classroom names — never a
 * scheduled one before its start (ADR-127 §8). A closed set no such project
 * names never shows. On a query that has `group_sets` and `classrooms` in
 * scope.
 */
export function studentVisibleSet(now: Date): SQL {
  return sql`(${openSet(now)} OR EXISTS (SELECT 1 FROM ${projects} WHERE ${qualified(projects.groupSetId)} = ${qualified(groupSets.id)} AND ${liveProject()}))`;
}

/**
 * THE rule of who forms groups (F-PROJ-22), and of who answers a survey
 * (ADR-153 §8): the caller's own portal session (not delegated, not
 * confined, not a token) on a claimed STUDENT seat of the classroom — a
 * staff seat (ADR-018), hence a teacher in the student view, never does.
 * The writes' loader and the student view's `writable` both ask it.
 */
export function selfFormingSeat(
  auth: Pick<SessionAuth, "kind" | "actorUserId"> | null,
  seat: { staff: boolean } | null,
): boolean {
  return ownPortalSession(auth) && seat !== null && !seat.staff;
}

/**
 * The set, its classroom, its course and the caller's seat, if
 * {@link selfFormingSeat} holds for the caller there and the set reaches its
 * students now; null otherwise.
 */
export async function findStudentGroupSet(
  db: Db,
  userId: string,
  auth: Pick<SessionAuth, "kind" | "actorUserId"> | null,
  setId: string,
  now: Date,
) {
  const [row] = await db
    .select({ set: groupSets, room: classrooms, course: courses, seat: { id: enrollments.id, staff: enrollments.staff } })
    .from(groupSets)
    .innerJoin(classrooms, eq(groupSets.classroomId, classrooms.id))
    .innerJoin(courses, eq(classrooms.courseId, courses.id))
    .innerJoin(enrollments, and(eq(enrollments.classroomId, classrooms.id), eq(enrollments.userId, userId)))
    .where(and(eq(groupSets.id, setId), studentVisibleSet(now)))
    .limit(1);
  return row && selfFormingSeat(auth, row.seat) ? row : null;
}

/** {@link findStudentGroupSet} for the request's own session, answering the 404 (invariant 6). */
export const studentGroupSet = routeLoader((app, req, params: { id: string }) =>
  findStudentGroupSet(app.db, callerOf(req).id, req.auth, params.id, app.clock.now()),
);

/**
 * The student's side of a project (F-PROJ-05, N-SEC-20; merge task M3-03):
 * a project that is not a draft nor archived (a `scheduled` one loads, and
 * Accept refuses it `409 not_started`, ADR-127), of a classroom where the
 * caller holds a claimed seat — a student's, or a teacher's staff seat
 * (ADR-018), which accepts an INDIVIDUAL project to test it (ADR-077; a
 * group project answers it `409 no_group`, staff seats are never placed).
 * Null otherwise: a draft never shows.
 */
export async function findStudentProject(db: Db, userId: string, projectId: string) {
  return first(db
    .select({ project: projects, seat: enrollments, courseId: classrooms.courseId })
    .from(projects)
    .innerJoin(
      enrollments,
      and(eq(enrollments.classroomId, projects.classroomId), eq(enrollments.userId, userId)),
    )
    // An archived classroom takes no new work (product owner, 2026-10-02).
    .innerJoin(classrooms, and(eq(classrooms.id, projects.classroomId), isNull(classrooms.archivedAt)))
    .where(and(eq(projects.id, projectId), visibleProject())));
}

/**
 * {@link findStudentProject} for the caller's own portal session, answering
 * the 404 (invariant 6): an impersonation (the 404 in development; the auth
 * plugin's `403 impersonation_read_only` elsewhere, ADR-034),
 * a Bearer token, a `seb` or `kiosk` session never accept a project.
 */
export const studentProject = routeLoader(
  (app, req, params: { id: string }) => findStudentProject(app.db, callerOf(req).id, params.id),
  { admit: "portal" },
);

/** A project loaded through {@link findStudentProjectView}: the student payload's scope. */
export interface StudentProjectScope extends ReadableClassroom {
  project: typeof projects.$inferSelect;
}

/**
 * The project's student view (F-PROJ-15, N-SEC-20; merge task M3-09a): a
 * project neither draft nor archived (a `scheduled` one included, ADR-127), through its classroom's student
 * branch ({@link findReadableClassroom}, the student payload FORCED) — the
 * course's staff (a teacher in the student view, ADR-018), a claimed seat,
 * an impersonation session through the seat alone (ADR-034); a stranger,
 * and a confined session gets null, the 404 of a missing project — except
 * a session confined to THIS project ({@link confinedProjectSession}: a
 * `seb` one, D21, or a kiosk station's, ADR-089), which reads it through
 * its own claimed seat, as its portal would: the session only ever
 * narrows. The repository the view shows is the seat's own, read by the
 * `project` module: a staff seat's is its holder's test repository (ADR-077).
 */
export async function findStudentProjectView(
  db: Db,
  user: Caller,
  auth: Pick<SessionAuth, "kind" | "actorUserId" | "projectId"> | null,
  projectId: string,
): Promise<StudentProjectScope | null> {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), visibleProject()))
    .limit(1);
  if (!project) return null;
  const here = confinedProjectSession(auth, projectId) !== null;
  const room = await findReadableClassroom(db, user, here ? PORTAL : auth, project.classroomId, { studentView: true });
  if (room === null || (here && room.seat === null)) return null;
  return { ...room, project };
}

/**
 * The trusted client of the session confined to `projectId` the request
 * rides on (D21, ADR-089 §4) — a non-delegated `seb` or `kiosk` session of
 * THIS project, never another's nor an evaluation's —, or null. The one
 * test of a project's confined session: the start route and the student
 * view load through it, and the start's refusal reads the kind it returns.
 */
export function confinedProjectSession(
  auth: Pick<SessionAuth, "kind" | "actorUserId" | "projectId"> | null,
  projectId: string,
): TrustedClient | null {
  return confined(auth) && !delegated(auth) && auth.projectId === projectId ? auth.kind : null;
}

/** {@link findStudentProjectView} for the request's own session, answering the 404 (invariant 6). */
export const studentProjectView = routeLoader((app, req, params: { id: string }) =>
  findStudentProjectView(app.db, callerOf(req), req.auth, params.id),
);

// ---------------------------------------------------------------------------
// The student branch (invariant 6, spec 05 §5.7): the classroom routes a
// student reads — the student's classroom page, the journal.
// ---------------------------------------------------------------------------

/**
 * What a classroom route a student reads serves: the staff payload
 * (everything, drafts included) or the student payload (what a student with
 * a claimed seat reads, N-SEC-12).
 */
export type ClassroomPayload = "staff" | "student";

/** The facts {@link classroomPayload} decides on, loaded in one query. */
export interface ClassroomReadFacts {
  /** A confined session (`seb` or `kiosk`, ADR-027, ADR-051): opened to sit one exam, it reads no classroom. */
  confined: boolean;
  /** An impersonation session (ADR-034): somebody else acts as the user. */
  delegated: boolean;
  /** `staffAccess` holds on the classroom's course, or the caller has Super Powers. */
  staff: boolean;
  /** The caller holds a claimed seat (`enrollments.user_id`) in the classroom. */
  seat: boolean;
  /** The request asks for the student payload (a teacher in the student view, ADR-018). */
  studentView: boolean;
}

/**
 * THE rule of the student branch, pure: which payload the caller gets, or
 * null for the 404 of a missing classroom.
 *
 *   | session        | staff | seat | studentView | payload  |
 *   | seb, kiosk     |   *   |  *   |      *      | 404      |
 *   | impersonation  |   *   | yes  |      *      | student  |
 *   | impersonation  |   *   | no   |      *      | 404      |
 *   | portal/token   | yes   |  *   |     no      | staff    |
 *   | portal/token   | yes   |  *   |     yes     | student  |
 *   | portal/token   | no    | yes  |      *      | student  |
 *   | portal/token   | no    | no   |      *      | 404      |
 *
 * `studentView` only ever narrows: it never turns a seat into staff. An
 * impersonation session reads through the student's seat alone, whatever
 * else that account could otherwise reach (N-SEC-12).
 */
export function classroomPayload(facts: ClassroomReadFacts): ClassroomPayload | null {
  if (facts.confined) return null;
  if (facts.delegated) return facts.seat ? "student" : null;
  if (facts.staff) return facts.studentView ? "student" : "staff";
  return facts.seat ? "student" : null;
}

/**
 * The caller's own seat as the student pages name it (`StudentSeat`,
 * ADR-018): pure, from the seat {@link findReadableClassroom} loaded. An
 * impersonation session reads `student` whatever the line, since the
 * student payload is all it ever gets; otherwise a staff seat is the line's
 * CURRENT `staff` flag (a self-enroll may have converted a student line),
 * and `none` is reachable only by the course's staff (anyone else without a
 * seat has the 404).
 */
export function studentSeat(facts: { delegated: boolean; seat: { staff: boolean } | null }): StudentSeat {
  if (facts.delegated) return "student";
  if (facts.seat === null) return "none";
  return facts.seat.staff ? "staff" : "student";
}

/** A classroom loaded through {@link readableClassroom}. */
export interface ReadableClassroom {
  room: typeof classrooms.$inferSelect;
  course: typeof courses.$inferSelect;
  /** The caller's own claimed seat in it; null for a staff member without one. `staff`: a staff seat (ADR-018), never a student's. */
  seat: { id: string; timeBonusPercent: number; staff: boolean } | null;
  /** An impersonation session (ADR-034) loaded it: {@link studentSeat} names its seat `student`. */
  delegated: boolean;
  /**
   * The caller reached the room through the course's staff access (or Super
   * Powers), in their own name — never set for a delegated session, which
   * is the impersonated student. A staff seat of ADR-152's audiences.
   */
  staff: boolean;
  payload: ClassroomPayload;
}

/**
 * The classroom, its course and the caller's seat if {@link classroomPayload}
 * lets the caller in; null otherwise. One query: the staff seat is an EXISTS
 * of the same `staffAccess` predicate, the student seat a left join.
 */
export async function findReadableClassroom(
  db: Db,
  user: Caller,
  auth: Pick<SessionAuth, "kind" | "actorUserId"> | null,
  classroomId: string,
  { studentView }: { studentView: boolean },
): Promise<ReadableClassroom | null> {
  const [row] = await db
    .select({
      room: classrooms,
      course: courses,
      seat: { id: enrollments.id, timeBonusPercent: enrollments.timeBonusPercent, staff: enrollments.staff },
      staff: sql<boolean>`${accessWhere(user, staffAccess(user.id, classrooms.courseId)) ?? sql`true`}`,
    })
    .from(classrooms)
    .innerJoin(courses, eq(classrooms.courseId, courses.id))
    .leftJoin(
      enrollments,
      and(eq(enrollments.classroomId, classrooms.id), eq(enrollments.userId, user.id)),
    )
    .where(eq(classrooms.id, classroomId))
    .limit(1);
  if (!row) return null;
  const isDelegated = delegated(auth);
  const payload = classroomPayload({
    confined: confinedSession(auth),
    delegated: isDelegated,
    staff: row.staff,
    seat: row.seat !== null,
    studentView,
  });
  return payload === null
    ? null
    : { room: row.room, course: row.course, seat: row.seat, delegated: isDelegated, staff: row.staff && !isDelegated, payload };
}

/**
 * `/classrooms/:id/…` read by a student or the staff: {@link findReadableClassroom}
 * for the request's own session, answering the 404 of a missing classroom.
 * `studentView` is the request's explicit ask for the student payload.
 */
export async function readableClassroom(
  app: FastifyInstance,
  req: FastifyRequest,
  reply: FastifyReply,
  params: { id: string },
  options: { studentView: boolean },
): Promise<ReadableClassroom | null> {
  return (
    (await findReadableClassroom(app.db, callerOf(req), req.auth, params.id, options)) ??
    notFound(reply)
  );
}

/** Loads the roster entry if the current user is on the course's staff. */
export const accessibleEnrollment = routeLoader(async (app, req, params: { id: string; eid: string }) => {
  const query = app.db.select({ enrollment: enrollments }).from(enrollments)
    .innerJoin(classrooms, eq(enrollments.classroomId, classrooms.id));
  const match = and(eq(enrollments.id, params.eid), eq(enrollments.classroomId, params.id));
  return (await staffScoped(callerOf(req), query, match, classrooms.courseId))?.enrollment ?? null;
});

// ---------------------------------------------------------------------------
// Surveys (ADR-153 §8): the staff's routes admit the caller's own portal
// session only, but for the five an assistant writes a survey through
// (§25, amended 2026-12-12): a classroom's list and the creation
// (`assistantClassroom`), a survey's read, edit and schedule
// (`assistantSurvey`), which also take a personal or OAuth token, never the
// help assistant's. The student's writes admit the caller's own portal
// session only. The student's reads go through the student branch, the
// student payload forced, for a session (`admit: "session"`): a portal or
// an impersonation one, a `seb` or `kiosk` session being nobody there. What
// each reader sees is the module's student view.
// ---------------------------------------------------------------------------

/** The survey, its classroom and course, if the caller is on the course's staff; null otherwise. */
export function findAccessibleSurvey(db: Db, user: Caller, surveyId: string) {
  const query = db
    .select({ survey: surveys, room: classrooms, course: courses })
    .from(surveys)
    .innerJoin(classrooms, eq(surveys.classroomId, classrooms.id))
    .innerJoin(courses, eq(classrooms.courseId, courses.id));
  return staffScoped(user, query, eq(surveys.id, surveyId));
}

/** {@link findAccessibleSurvey} for the caller's own portal session, answering the 404 (invariant 6). */
export const accessibleSurvey = routeLoader(
  (app, req, params: { id: string }) => findAccessibleSurvey(app.db, callerOf(req), params.id),
  { admit: "portal" },
);

/** {@link accessibleSurvey}, a personal or OAuth token admitted too: the survey routes an MCP client reaches (§25, amended). */
export const assistantSurvey = routeLoader(
  (app, req, params: { id: string }) => findAccessibleSurvey(app.db, callerOf(req), params.id),
  { admit: "portalOrToken" },
);

/**
 * A session confined to one sitting, fail closed: every kind that is neither
 * the portal nor a delegated (impersonation) session — `seb`, `kiosk`, and
 * any kind added later, not only the ones `confined()` lists. A null auth
 * is an API token, which is not a session at all: not confined here, and
 * refused by whoever admits sessions only. One rule for
 * `findReadableClassroom` and {@link surveyStudentSession}.
 */
export function confinedSession(auth: Pick<SessionAuth, "kind" | "actorUserId"> | null): boolean {
  return auth !== null && auth.kind !== "portal" && !delegated(auth);
}

/**
 * Who reads a student's surveys (§8), as their loaders admit them: a session,
 * never a token nor the help assistant (`admit: "session"`), and among
 * sessions the portal or an impersonation one — never a confined one
 * ({@link confinedSession}). What the Activities' survey cards need, since
 * they lead to those loaders.
 */
export function surveyStudentSession(req: FastifyRequest): boolean {
  return admits("session", req) && req.auth !== null && !confinedSession(req.auth);
}

/** A classroom as a student reads its surveys, through a session only. */
export const surveyClassroom = routeLoader(
  (app, req, params: { id: string }) => findReadableClassroom(app.db, callerOf(req), req.auth, params.id, { studentView: true }),
  { admit: "session" },
);

/** A survey loaded through {@link findStudentSurvey}. */
export interface StudentSurveyScope extends ReadableClassroom {
  survey: typeof surveys.$inferSelect;
}

/** A survey that is not a draft, through its classroom's student branch; null otherwise. */
export async function findStudentSurvey(
  db: Db,
  user: Caller,
  auth: Pick<SessionAuth, "kind" | "actorUserId"> | null,
  surveyId: string,
): Promise<StudentSurveyScope | null> {
  const survey = await first(db.select().from(surveys).where(and(eq(surveys.id, surveyId), ne(surveys.state, "draft"))));
  if (!survey) return null;
  const room = await findReadableClassroom(db, user, auth, survey.classroomId, { studentView: true });
  return room && { ...room, survey };
}

const loadStudentSurvey = (app: FastifyInstance, req: FastifyRequest, params: { id: string }) =>
  findStudentSurvey(app.db, callerOf(req), req.auth, params.id);

/** {@link findStudentSurvey} to read: a portal or an impersonation session. */
export const studentSurvey = routeLoader(loadStudentSurvey, { admit: "session" });

/**
 * {@link findStudentSurvey} to write: the caller's own portal session only,
 * in development too; the seat that answers is `selfFormingSeat`'s.
 */
export const answeredSurvey = routeLoader(loadStudentSurvey, { admit: "portal" });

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

// ---------------------------------------------------------------------------
// Evaluation and attempt loaders (WP5) — same motif as everything above: the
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
