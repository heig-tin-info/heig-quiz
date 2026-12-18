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
 * The shared route machinery lives in access/core.ts. Domain loaders
 * depend on it directly and are exposed to other modules through this file.
 */
import { sql, type SQL } from "drizzle-orm";
import { qualified } from "../db/client.js";
import { classrooms, courseStaff, courses, enrollments, pools } from "../db/schema.js";
import { staffAccess, type Caller } from "./access/core.js";
import { poolAccess } from "./access/pools.js";

export {
  withRoleStep,
  teacherGuard,
  adminGuard,
  type Reach,
  type Caller,
  ownPortalSession,
  ownSessionGuard,
  mayHoldSuperPowers,
  reachOf,
  userReachesCourse,
  callerOf,
  userOf,
  callerFor,
  superPowersGuard,
  accessWhere,
  studentSession,
  type StudentSession,
  staffAccess,
} from "./access/core.js";
export * from "./access/classrooms.js";
export * from "./access/projects.js";
export * from "./access/surveys.js";
export * from "./access/pools.js";
export * from "./access/evaluations.js";
export * from "./access/grading.js";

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
