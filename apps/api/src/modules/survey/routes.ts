/**
 * HTTP surface of the `survey` module (ADR-153). Every body and payload is a
 * schema of `packages/contracts/src/survey.ts` (invariant 7).
 *
 * The staff's: a classroom's surveys and their creation, one survey's
 * detail, patch, schedule, publish, close now, duplicate and delete. Access
 * is loaded (invariant 6): the classroom or the survey through its course's
 * `staffAccess`, by the caller's own portal session only (`portalClassroom`,
 * `accessibleSurvey`) — anyone else, an impersonation, a `seb` or `kiosk`
 * session get the 404 of a missing entity. Five of them also take a
 * personal or OAuth token (`assistantClassroom`, `assistantSurvey`; §25,
 * amended 2026-12-12), what the MCP server's survey tools reach: the
 * classroom's list and the creation, the detail, the patch and the
 * schedule. To a token they answer the definition only and hold its writes
 * to `assistant.ts`'s rules; the schedule needs the surveys' consent.
 * Every other route refuses a token, an `api` one included. Close now and delete are the
 * course owner's (`403 owner_required`, as a project's close); the rest is
 * every member's. What they read of the answers is a count (§14) until the
 * close; then the results, the presentation, the export and a text's mark
 * (`results.ts`, `export.ts`), each `409 wrong_state` before it (§16).
 *
 * The student's: their classroom's surveys and one survey, through the
 * student branch (`surveyClassroom`, `studentSurvey`: a portal or an
 * impersonation session); their answers saved and sent, by their own
 * portal session on a student seat (`answeredSurvey`, then
 * `answeringSeat`). Shaped by `studentView.ts` alone (invariant 4). A save
 * or a send is neither audited nor published (§14, §15).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import {
  IdParam,
  StudentSurvey,
  SURVEYS_CONSENT,
  SURVEY_EXPORT_PARTS,
  SurveyAnswersWrite,
  SurveyCreate,
  SurveyDetail,
  SurveyDuplicate,
  SurveyPatch,
  SurveyResults,
  SurveyScheduleBody,
  SurveyTextMark,
  SurveyTextParam,
} from "@quiz/contracts";
import { LABELS } from "@quiz/docexport";
import { slugify, surveyPresentation } from "@quiz/domain";

import { actorOf } from "../../audit.js";
import { csvFilename } from "../../csv.js";
import { CONTENT_TYPE } from "../../documents/files.js";
import {
  accessibleSurvey,
  answeredSurvey,
  assistantClassroom,
  assistantSurvey,
  callerOf,
  findAccessibleClassroom,
  portalClassroom,
  studentSurvey,
  surveyClassroom,
  withCourseRole,
  type StudentSurveyScope,
} from "../guards.js";
import { notFound, readerLocale, sendAttachment, sendCsv, studentRoute, teacherRoute } from "../http.js";
import { saveAnswers } from "./answers.js";
import { admitFields, admitSchedule, admitWrite, assistantSummaries, assistantSurvey as tokenView, byToken } from "./assistant.js";
import { exportSurvey, SURVEY_EXPORT_FORMATS } from "./export.js";
import { tellAssistantScheduled } from "./notify.js";
import { markSurveyText, readSurveyResults } from "./results.js";
import * as service from "./service.js";
import * as view from "./studentView.js";

export async function surveyPlugin(app: FastifyInstance) {
  const teacher = teacherRoute(app);
  const student = studentRoute(app);
  const session = { preHandler: (req: FastifyRequest, reply: FastifyReply) => app.requireSession(req, reply) };
  const onClassroom = { params: IdParam, load: portalClassroom.bind(null, app) };
  const onSurvey = { params: IdParam, load: accessibleSurvey.bind(null, app) };
  const onOwnedSurvey = {
    params: IdParam,
    load: withCourseRole(app, accessibleSurvey.bind(null, app), (scope) => scope.course.id, "owner"),
  };
  const detail = (row: service.SurveyRow) => service.surveyDetail(app.db, row).then((d) => SurveyDetail.parse(d));
  /** The routes a token reaches too (§25, amended), and what each answers it: the definition, never a count. */
  const onAssistantClassroom = { params: IdParam, load: assistantClassroom.bind(null, app) };
  const onAssistantSurvey = { params: IdParam, load: assistantSurvey.bind(null, app) };
  const shown = (req: FastifyRequest, row: service.SurveyRow) => (byToken(req) ? tokenView(row) : detail(row));

  // ------------------------------------------------------------ the staff's

  app.get(
    "/app/api/classrooms/:id/surveys",
    session,
    teacher(onAssistantClassroom, async ({ req, scope }) => {
      const rows = await service.classroomSurveys(app.db, scope.room.id);
      return byToken(req) ? assistantSummaries(rows) : rows;
    }),
  );

  app.post(
    "/app/api/classrooms/:id/surveys",
    session,
    teacher({ ...onAssistantClassroom, body: SurveyCreate }, async ({ req, reply, now, body, scope }) => {
      admitFields(req, body);
      const row = await service.createSurvey(app.db, { classroomId: scope.room.id, body, createdBy: callerOf(req).id, actor: actorOf(req), now });
      return reply.code(201).send(await shown(req, row));
    }),
  );

  app.get("/app/api/surveys/:id", session, teacher(onAssistantSurvey, ({ req, scope }) => shown(req, scope.survey)));

  app.patch(
    "/app/api/surveys/:id",
    session,
    teacher({ ...onAssistantSurvey, body: SurveyPatch }, async ({ req, now, body, scope }) => {
      admitFields(req, body);
      return shown(req, await service.patchSurvey(app.db, scope.survey.id, body, actorOf(req), now, admitWrite(req, now)));
    }),
  );

  /**
   * The schedule: the web's, of a draft whose dates are set; or with its
   * dates (`SurveySchedule`), a token's always — the surveys' consent, an
   * opening an hour ahead, its owner told after the commit (§25, amended).
   */
  app.post(
    "/app/api/surveys/:id/schedule",
    { ...session, config: { tokenConsent: SURVEYS_CONSENT } },
    teacher({ ...onAssistantSurvey, body: SurveyScheduleBody, optionalBody: true }, async ({ req, now, body, scope }) => {
      const at = admitSchedule(req, body, now);
      const row = await service.scheduleSurvey(app.db, scope.survey.id, actorOf(req), now, { at, admit: admitWrite(req, now) });
      if (byToken(req)) await tellAssistantScheduled(app.db, row, callerOf(req).id, req.log);
      return shown(req, row);
    }),
  );

  app.post(
    "/app/api/surveys/:id/publish",
    session,
    teacher(onSurvey, async ({ req, now, scope }) => detail(await service.publishSurvey(app.db, scope.survey.id, actorOf(req), now))),
  );

  /** Close now (§7): the detachment of §13, at once. */
  app.post(
    "/app/api/surveys/:id/close",
    session,
    teacher(onOwnedSurvey, async ({ req, now, scope }) => detail(await service.closeSurveyNow(app.db, scope.survey.id, actorOf(req), now))),
  );

  /** §6: a draft copy, into this classroom or another the caller reaches as staff (else the 404 of a missing classroom). */
  app.post(
    "/app/api/surveys/:id/duplicate",
    session,
    teacher({ ...onSurvey, body: SurveyDuplicate, optionalBody: true }, async ({ req, reply, now, body, scope }) => {
      const target = body.classroomId === undefined ? scope.room : (await findAccessibleClassroom(app.db, callerOf(req), body.classroomId))?.room;
      if (!target) return notFound(reply);
      const row = await service.duplicateSurvey(app.db, scope.survey, { classroomId: target.id, createdBy: callerOf(req).id, actor: actorOf(req), now });
      return reply.code(201).send(await detail(row));
    }),
  );

  /** §24: a survey holds no students' work; the course owner deletes it in any state. */
  app.delete(
    "/app/api/surveys/:id",
    session,
    teacher(onOwnedSurvey, async ({ req, reply, scope }) => {
      await service.deleteSurvey(app.db, scope.survey, actorOf(req));
      return reply.code(204).send();
    }),
  );

  // ------------------------------------------------------------ the results (§16–§21)

  /** A closed survey's results (`409 wrong_state` before), seen through `view`. */
  const results = (row: service.SurveyRow, view = (r: SurveyResults) => r) =>
    readSurveyResults(app.db, row).then((r) => SurveyResults.parse(view(r.results)));

  /** What the results screen shows: under the minimum, the count alone (§16); every text, and whether the class sees it. */
  app.get("/app/api/surveys/:id/results", session, teacher(onSurvey, ({ scope }) => results(scope.survey)));

  /** The teacher's projection (§21): the same results, the texts the class may see only (§20). */
  app.get(
    "/app/api/surveys/:id/presentation",
    session,
    teacher(onSurvey, ({ scope }) => results(scope.survey, surveyPresentation)),
  );

  /** A free text shown to the class or hidden (§20); the results again. */
  app.put(
    "/app/api/surveys/:id/texts/:textId",
    session,
    teacher({ params: SurveyTextParam, body: SurveyTextMark, load: onSurvey.load }, async ({ req, params, body, scope }) => {
      await markSurveyText(app.db, scope.survey, { textId: params.textId, shown: body.shown, actor: actorOf(req) });
      return results(scope.survey);
    }),
  );

  /** §19: the responses and the free texts, each as CSV or JSON. */
  for (const part of SURVEY_EXPORT_PARTS) {
    for (const format of SURVEY_EXPORT_FORMATS) {
      app.get(
        `/app/api/surveys/:id/${part}.${format}`,
        session,
        teacher(onSurvey, async ({ req, reply, scope }) => {
          const body = await exportSurvey(app.db, scope.survey, { part, format, labels: LABELS[readerLocale(req)], actor: actorOf(req) });
          const name = `${scope.survey.title} ${part}`;
          return format === "csv"
            ? sendCsv(reply, csvFilename(name, part), body)
            : sendAttachment(reply, CONTENT_TYPE.json, `${slugify(name) || part}.json`, body);
        }),
      );
    }
  }

  // ------------------------------------------------------------ the student's

  app.get(
    "/app/api/student/classrooms/:id/surveys",
    session,
    student({ params: IdParam, load: surveyClassroom.bind(null, app) }, ({ req, scope }) =>
      view.studentSurveys(app.db, scope, callerOf(req).id),
    ),
  );

  const read = (req: FastifyRequest, scope: StudentSurveyScope) =>
    view.studentSurvey(app.db, req.auth, scope, callerOf(req).id).then((s) => StudentSurvey.parse(s));

  app.get(
    "/app/api/student/surveys/:id",
    session,
    student({ params: IdParam, load: studentSurvey.bind(null, app) }, ({ req, scope }) => read(req, scope)),
  );

  /** The answers saved (`send: false`) or saved and sent: the same body, the same refusals but one. */
  const write = (send: boolean) =>
    student({ params: IdParam, body: SurveyAnswersWrite, load: answeredSurvey.bind(null, app) }, async ({ req, body, scope }) => {
      const enrollmentId = view.answeringSeat(req.auth, scope);
      await saveAnswers(app.db, { surveyId: scope.survey.id, enrollmentId, userId: callerOf(req).id, answers: body.answers, send });
      return read(req, scope);
    });

  app.put("/app/api/student/surveys/:id/answers", session, write(false));
  app.post("/app/api/student/surveys/:id/send", session, write(true));
}
