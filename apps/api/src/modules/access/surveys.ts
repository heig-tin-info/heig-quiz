import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq, ne } from "drizzle-orm";

import type { SessionAuth } from "../../auth/sessionAuth.js";
import type { Db } from "../../db/client.js";
import { classrooms, courses, surveys } from "../../db/schema.js";
import { first } from "../../db/query.js";
import { admits, callerOf, confinedSession, routeLoader, staffScoped, type Caller } from "./core.js";
import { findReadableClassroom, type ReadableClassroom } from "./classrooms.js";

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
