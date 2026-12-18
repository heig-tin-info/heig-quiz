import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, sql } from "drizzle-orm";

import type { CourseRole, StudentSeat } from "@quiz/contracts";
import { courseRoleAllows, effectiveCourseRole } from "@quiz/domain";

import type { SessionAuth } from "../../auth/sessionAuth.js";
import type { Db } from "../../db/client.js";
import { classrooms, courseStaff, courses, enrollments } from "../../db/schema.js";
import { first } from "../../db/query.js";
import {
  accessWhere,
  callerOf,
  notFound,
  routeLoader,
  staffAccess,
  staffScoped,
  studentSession,
  type StudentSession,
  type Caller,
  withRoleStep,
} from "./core.js";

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
 * The role half of the course motif, the twin of `requirePoolRole`.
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
export function studentSeat(facts: { session: StudentSession; seat: { staff: boolean } | null }): StudentSeat {
  if (facts.session === "impersonation") return "student";
  if (facts.seat === null) return "none";
  return facts.seat.staff ? "staff" : "student";
}

/** A classroom loaded through {@link readableClassroom}. */
export interface ReadableClassroom {
  room: typeof classrooms.$inferSelect;
  course: typeof courses.$inferSelect;
  /** The caller's own claimed seat in it; null for a staff member without one. `staff`: a staff seat (ADR-018), never a student's. */
  seat: { id: string; timeBonusPercent: number; staff: boolean } | null;
  /** Which reader the student views serve (ADR-034, ADR-153 §8). */
  session: StudentSession;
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
  const session = studentSession(auth);
  const isDelegated = session === "impersonation";
  const payload = classroomPayload({
    confined: session === "confined",
    delegated: isDelegated,
    staff: row.staff,
    seat: row.seat !== null,
    studentView,
  });
  return payload === null
    ? null
    : { room: row.room, course: row.course, seat: row.seat, session, staff: row.staff && !isDelegated, payload };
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
