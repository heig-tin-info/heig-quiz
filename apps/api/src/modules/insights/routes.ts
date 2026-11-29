/**
 * HTTP surface of the `insights` module (ADR-150, F-STAT-07): one staff
 * read, whose payload is `ClassroomInsights` of
 * `packages/contracts/src/insights.ts` (invariant 7).
 *
 * The classroom is loaded through `staffAccess` (invariant 6) behind the
 * teacher guard, never through `readableClassroom`: there is no student
 * payload. A student and an impersonation session (a student's account) get
 * the role's 403 before anything is loaded, a teacher off the course's staff
 * the 404 of a missing classroom. The caller's own portal session only
 * (`portalClassroom`, ADR-150 §12): the payload names students beside
 * their grades and effort, so no token reaches it — not a personal token of
 * any scope, not the help assistant's. Any member of the staff reads it, an
 * assistant included (ADR-068). Nothing is written, so nothing is audited.
 */
import type { FastifyInstance } from "fastify";

import { IdParam } from "@quiz/contracts";

import type { AppConfig } from "../../config.js";
import { portalClassroom, teacherGuard } from "../guards.js";
import { teacherRoute } from "../http.js";
import { handleKey } from "./handle.js";
import * as service from "./service.js";

export async function insightsPlugin(app: FastifyInstance, opts: { config: AppConfig }) {
  const requireTeacher = teacherGuard(app);
  const teacher = teacherRoute(app);
  const key = handleKey(opts.config.COOKIE_SECRET);

  app.get(
    "/app/api/classrooms/:id/insights",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: portalClassroom.bind(null, app) }, ({ scope, now }) =>
      service.classroomInsights(app.db, scope.room, key, now),
    ),
  );
}
