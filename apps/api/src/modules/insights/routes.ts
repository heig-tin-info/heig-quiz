/**
 * HTTP surface of the `insights` module (ADR-150, F-STAT-07; ADR-151), its
 * payloads `packages/contracts/src/insights.ts` (invariant 7).
 *
 * Every classroom is loaded through `staffAccess` (invariant 6) behind the
 * teacher guard, never through `readableClassroom`: there is no student
 * payload. A student and an impersonation session (a student's account) get
 * the role's 403 before anything is loaded, a teacher off the course's staff
 * the 404 of a missing classroom.
 *
 * - `GET …/insights`, the page's read: the caller's own portal session only
 *   (ADR-150 §12). Not audited.
 * - `GET …/insights/assistant`, the token-facing read (ADR-151 §9–§11).
 * - The unlock's four routes (ADR-151 §7, §8): the caller's own portal
 *   session only, `403 session_required` for any token.
 */
import type { FastifyInstance } from "fastify";

import {
  AssistantClassroomInsights,
  AssistantInsightsQuery,
  IdParam,
  InsightsUnlockGrant,
  InsightsUnlockParams,
  InsightsUnlockRequestQuery,
} from "@quiz/contracts";

import { tracer } from "../../audit.js";
import { sessionTeacherGuard } from "../../auth/tokenRoutes.js";
import type { AppConfig } from "../../config.js";
import { assistantClassroom, callerOf, portalClassroom, teacherGuard, withCourseRole } from "../guards.js";
import { notFoundError, teacherRoute } from "../http.js";
import { handleKey } from "./handle.js";
import * as service from "./service.js";
import * as unlocks from "./unlocks.js";

export async function insightsPlugin(app: FastifyInstance, opts: { config: AppConfig }) {
  const requireTeacher = teacherGuard(app);
  const sessionOnly = sessionTeacherGuard(app);
  const teacher = teacherRoute(app);
  const trace = tracer(app);
  const key = handleKey(opts.config.COOKIE_SECRET);
  const staffClassroom = portalClassroom.bind(null, app);

  /** Owners only; the grant takes the caller's OWN seat, Super Powers never standing in (ADR-151 §7). */
  const ownerOf = withCourseRole(app, staffClassroom, (scope) => scope.course.id, "owner");
  const ownSeatOwnerOf = withCourseRole(app, staffClassroom, (scope) => scope.course.id, "owner", { ownSeat: true });

  app.get(
    "/app/api/classrooms/:id/insights",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffClassroom }, ({ scope, now }) => service.classroomInsights(app.db, scope.room, key, now)),
  );

  app.get(
    "/app/api/classrooms/:id/insights/assistant",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, query: AssistantInsightsQuery, load: assistantClassroom.bind(null, app) }, async ({ req, scope, query, now }) => {
      const read = { connection: req.tokenConnection, query, webUrl: opts.config.WEB_URL, now };
      const { insights, unlocked } = await unlocks.assistantInsights(app.db, scope.room, key, read);
      const body = AssistantClassroomInsights.parse(insights);
      // Traced once the answer is known good (ADR-151 §11).
      if (unlocked) await trace(req, "insights.unlocked_read", "classroom", scope.room.id, { ...unlocked, offset: query.offset });
      return body;
    }),
  );

  app.get(
    "/app/api/classrooms/:id/insights/unlocks",
    { preHandler: sessionOnly },
    teacher({ params: IdParam, load: staffClassroom }, ({ scope, now }) => unlocks.listUnlocks(app.db, scope.room, now)),
  );

  app.get(
    "/app/api/classrooms/:id/insights/unlock-request",
    { preHandler: sessionOnly },
    teacher({ params: IdParam, query: InsightsUnlockRequestQuery, load: staffClassroom }, ({ req, scope, query, now }) =>
      unlocks.unlockRequestView(app.db, scope, query.connection, callerOf(req).id, now),
    ),
  );

  app.post(
    "/app/api/classrooms/:id/insights/unlocks",
    { preHandler: sessionOnly },
    teacher({ params: IdParam, body: InsightsUnlockGrant, load: ownSeatOwnerOf }, async ({ req, reply, scope, body, now }) => {
      const { unlock, connection } = await unlocks.grantUnlock(app.db, scope.room, body, callerOf(req).id, now);
      await trace(req, "insights.unlock", "classroom", scope.room.id, {
        unlockId: unlock.id,
        connection,
        level: unlock.level,
        duration: body.duration,
        expiresAt: unlock.expiresAt,
      });
      return reply.code(201).send(unlock);
    }),
  );

  app.delete(
    "/app/api/classrooms/:id/insights/unlocks/:unlockId",
    { preHandler: sessionOnly },
    teacher(
      { params: IdParam, path: InsightsUnlockParams, load: ownerOf },
      async ({ req, reply, scope, path, now }) => {
        const connection = await unlocks.revokeUnlock(app.db, scope.room.id, path.unlockId, now);
        if (!connection) throw notFoundError("unlock");
        await trace(req, "insights.unlock_revoke", "classroom", scope.room.id, { unlockId: path.unlockId, connection });
        return reply.code(204).send();
      },
    ),
  );
}
