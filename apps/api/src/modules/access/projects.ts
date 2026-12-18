import { and, eq, isNull, sql, type SQL } from "drizzle-orm";

import { PROJECT_LIVE_STATES, PROJECT_VISIBLE_STATES, type ProjectStateName, type TrustedClient } from "@quiz/domain";

import { PORTAL, confined, delegated, type SessionAuth } from "../../auth/sessionAuth.js";
import { qualified, type Db } from "../../db/client.js";
import { classrooms, courses, enrollments, groupSets, projectRepos, projects } from "../../db/schema.js";
import { first } from "../../db/query.js";
import { callerOf, ownPortalSession, routeLoader, staffScoped, type Caller } from "./core.js";
import { findReadableClassroom, type ReadableClassroom } from "./classrooms.js";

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
function findAccessibleProject(db: Db, user: Caller, projectId: string) {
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

// ---------------------------------------------------------------------------
// Group sets (ADR-070, merge task M3-15a): the staff's routes, portal
// sessions only, like the projects'. A set is reached through its
// classroom's course, `staffAccess` in the WHERE; anyone else gets the 404
// of a missing set. A group or a student of it is loaded by the service
// within the set (a group of another set, a line of another classroom: 404).
// ---------------------------------------------------------------------------

/** The set, its classroom and course, if the caller is on the course's staff; null otherwise. */
function findAccessibleGroupSet(db: Db, user: Caller, setId: string) {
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
function visibleProject(): SQL {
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
async function findStudentGroupSet(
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
async function findStudentProject(db: Db, userId: string, projectId: string) {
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
 * a session confined to THIS project ({@link trustedProjectSession}: a
 * `seb` one, D21, or a kiosk station's, ADR-089), which reads it through
 * its own claimed seat, as its portal would: the session only ever
 * narrows. The repository the view shows is the seat's own, read by the
 * `project` module: a staff seat's is its holder's test repository (ADR-077).
 */
export async function findStudentProjectView(
  db: Db,
  user: Caller,
  auth: ProjectAuth,
  projectId: string,
): Promise<StudentProjectScope | null> {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), visibleProject()))
    .limit(1);
  if (!project) return null;
  const here = trustedProjectSession(auth, projectId);
  // Only this project's view admits its trusted client. Keep the actor so
  // a delegated read still needs the student's seat and never gains staff access.
  const reader = here ? { ...PORTAL, actorUserId: here.actorUserId } : auth;
  const room = await findReadableClassroom(db, user, reader, project.classroomId, { studentView: true });
  if (room === null || (here && room.seat === null)) return null;
  return { ...room, project };
}

type ProjectAuth = Pick<SessionAuth, "kind" | "actorUserId" | "projectId"> | null;

/** The session of this project alone, never another project or an evaluation (D21, ADR-089 §4). */
function trustedProjectSession(auth: ProjectAuth, projectId: string) {
  return confined(auth) && auth.projectId === projectId ? auth : null;
}

/** Only the student's own trusted client may launch a workspace (ADR-034). */
export function confinedProjectSession(auth: ProjectAuth, projectId: string): TrustedClient | null {
  const session = trustedProjectSession(auth, projectId);
  return session && !delegated(session) ? session.kind : null;
}

/** {@link findStudentProjectView} for the request's own session, answering the 404 (invariant 6). */
export const studentProjectView = routeLoader((app, req, params: { id: string }) =>
  findStudentProjectView(app.db, callerOf(req), req.auth, params.id),
);
