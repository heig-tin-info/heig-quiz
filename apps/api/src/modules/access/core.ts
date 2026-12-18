import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { PgSelect } from "drizzle-orm/pg-core";

import { PORTAL, delegated, type SessionAuth, type SessionState } from "../../auth/sessionAuth.js";
import { qualified } from "../../db/client.js";
import { STAFF_ROLES, courseStaff, courses, sessions, users } from "../../db/schema.js";
import { first } from "../../db/query.js";
import { notFound as sendNotFound, Unauthenticated } from "../http.js";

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

export async function notFound(reply: FastifyReply): Promise<null> {
  await sendNotFound(reply);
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

export function routeLoader<P, T>(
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
 * `role: "owner"` narrows it to what `requireCourseRole(owner)` lets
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
 * How a caller reads a classroom and its activities (ADR-034, ADR-153 §8).
 * A token may read projects but never surveys. Only portal sessions and
 * impersonations are recognised here. A new kind stays confined, even if
 * delegated, until its access is decided.
 */
export type StudentSession = "portal" | "impersonation" | "token" | "confined";

export function studentSession(auth: Pick<SessionAuth, "kind" | "actorUserId"> | null): StudentSession {
  if (auth === null) return "token";
  if (auth.kind === "portal") return delegated(auth) ? "impersonation" : "portal";
  if (auth.kind === "impersonation" && delegated(auth)) return "impersonation";
  return "confined";
}

/**
 * THE access predicate, on a query that has `courses` in scope: a seat on
 * the course staff, whatever its role. It defines REACH — who sees the
 * course at all, and failing it is a 404 (invariant 6). What a member may DO
 * there is the second step, the seat's role (ADR-068): `requireCourseRole`
 * in classrooms.ts, whose refusal is a 403, as for pools.
 *
 * Staff loaders, the course listing and the SSE topics go through it:
 * one predicate, one definition of "who may work on this course". `courseId`
 * names the course column when the query reaches it by another way than
 * `courses.id` (see `managedEvaluationAccess` in evaluations.ts).
 */
export function staffAccess(userId: string, courseId: AnyColumn | SQL = courses.id): SQL {
  return sql`EXISTS (SELECT 1 FROM ${courseStaff} WHERE ${courseStaff.courseId} = ${courseId} AND ${courseStaff.userId} = ${userId})`;
}

/** The account holds a staff role: the first half of every pool predicate. */
export function staffAccount(userId: string): SQL {
  const staff = sql.join(
    STAFF_ROLES.map((role) => sql`${role}`),
    sql`, `,
  );
  return sql`EXISTS (SELECT 1 FROM ${users} WHERE ${qualified(users.id)} = ${userId} AND ${qualified(users.role)} IN (${staff}))`;
}

/**
 * THE staff-scoped finder (invariant 6): the first row of `query` that
 * `match` selects, if `staffAccess` holds on its course (`courseId`, in the
 * query's scope) or the caller has Super Powers (`accessWhere`); null
 * otherwise. A query that joins `classrooms` passes `classrooms.courseId`
 * (NOT NULL, a foreign key) and joins `courses` only when its row names it.
 */
export async function staffScoped<Q extends { $dynamic(): PgSelect }>(
  user: Caller,
  query: Q,
  match: SQL | undefined,
  courseId: AnyColumn = courses.id,
): Promise<Awaited<ReturnType<Q["$dynamic"]>>[number] | null> {
  return first(query.$dynamic().where(and(match, accessWhere(user, staffAccess(user.id, courseId)))));
}
