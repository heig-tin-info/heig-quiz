/**
 * HTTP surface of the `survey` module (ADR-153). Every body and payload is a
 * schema of `packages/contracts/src/survey.ts` (invariant 7).
 *
 * The staff's: a classroom's surveys and their creation, one survey's
 * detail, patch, schedule, publish, close now, duplicate and delete. Access
 * is loaded (invariant 6): the classroom or the survey through its course's
 * `staffAccess`, by the caller's own portal session only (`portalClassroom`,
 * `accessibleSurvey`) — anyone else, an impersonation, a `seb` or `kiosk`
 * session get the 404 of a missing entity.
 *
 * Five of them also take a personal or OAuth token (`assistantClassroom`,
 * `assistantSurvey`; §25, amended 2026-12-12), what the MCP server's survey
 * tools reach: the classroom's list and the creation, the detail, the
 * patch and the schedule. A write's body is chosen at the route's edge by
 * its caller (`byCaller`): the web's schema for a session, a token's
 * (`AssistantSurveyCreate`, `AssistantSurveyPatch`, `SurveySchedule`) for a
 * token, whose rules are `assistant.ts`'s. To a token they answer the
 * definition only. They declare no `tokenScope` of their own (unlike
 * ADR-139 §14's `ASSISTANT_REACH`): the method's rule is the right one,
 * since their reads send no student's word out — a survey's definition is
 * the staff's own text, so `quiz:read` reads it — and their writes need
 * `quiz`; an `api` token reaches them as it reaches every staff route, held
 * to the same token rules. The schedule declares the surveys' consent
 * (`tokenConsent`). Every other route refuses a token, an `api` one
 * included. Close now and delete are the
 * course owner's (`403 owner_required`, as a project's close); the rest is
 * every member's. What they read of the answers is a count (§14) until the
 * close; then the results, the presentation, the export and a text's mark
 * (`results.ts`, `export.ts`), each `409 wrong_state` before it (§16), and
 * the AI texts (`analysis.ts`, §22): the analysis, which no other route
 * serves, and the class synthesis, which reaches the class only through
 * the presentation, approved and standing.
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
  AssistantSurveyCreate,
  AssistantSurveyPatch,
  IdParam,
  StudentSurvey,
  SURVEYS_CONSENT,
  SURVEY_EXPORT_PARTS,
  SurveyAnalysisEdit,
  SurveyAnalysisView,
  SurveyAnswersWrite,
  SurveyCreate,
  SurveyDetail,
  SurveyDuplicate,
  SurveyPatch,
  SurveyPresentation,
  SurveyResults,
  SurveySchedule,
  SurveyMoveBody,
  SurveySynthesisShow,
  SurveySynthesisView,
  SurveyTextMark,
  SurveyTextParam,
} from "@quiz/contracts";
import { LABELS } from "@quiz/docexport";
import { slugify, SURVEY_ASSISTANT_LEAD_MS, surveyPresentation } from "@quiz/domain";

import { actorOf, tracer } from "../../audit.js";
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
import {
  editSurveyAnalysis,
  launchSurveyAnalysis,
  presentedSynthesis,
  sendSurveyAnalysis,
  showSurveySynthesis,
  surveyAnalysisView,
  surveySynthesisView,
} from "./analysis.js";
import { saveAnswers } from "./answers.js";
import { admitWrite, assistantSummaries, assistantSurvey as tokenView, byToken } from "./assistant.js";
import { exportSurvey, SURVEY_EXPORT_FORMATS } from "./export.js";
import { tellAssistantChanged } from "./notify.js";
import { markSurveyText, readSurveyResults } from "./results.js";
import * as service from "./service.js";
import * as view from "./studentView.js";

export async function surveyPlugin(app: FastifyInstance) {
  const teacher = teacherRoute(app);
  const trace = tracer(app);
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
  type Handler = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
  /** One route, two edges: the web's body and loader for a session, a token's for a token. */
  const byCaller = (web: Handler, token: Handler): Handler => (req, reply) => (byToken(req) ? token : web)(req, reply);

  // ------------------------------------------------------------ the staff's

  app.get(
    "/app/api/classrooms/:id/surveys",
    session,
    teacher(onAssistantClassroom, async ({ req, scope }) => {
      const rows = await service.classroomSurveys(app.db, scope.room.id);
      return byToken(req) ? assistantSummaries(rows) : rows;
    }),
  );

  /** The creation, a session's or a token's: the body differs, not the work. */
  type CreateCtx = { req: FastifyRequest; reply: FastifyReply; now: Date; body: SurveyCreate; scope: { room: { id: string } } };
  const create = async ({ req, reply, now, body, scope }: CreateCtx) => {
    const row = await service.createSurvey(app.db, { classroomId: scope.room.id, body, createdBy: callerOf(req).id, actor: actorOf(req), now });
    return reply.code(201).send(await shown(req, row));
  };
  app.post(
    "/app/api/classrooms/:id/surveys",
    session,
    byCaller(teacher({ ...onClassroom, body: SurveyCreate }, create), teacher({ ...onAssistantClassroom, body: AssistantSurveyCreate }, create)),
  );

  app.get("/app/api/surveys/:id", session, teacher(onAssistantSurvey, ({ req, scope }) => shown(req, scope.survey)));

  /**
   * A token's edit (§25, amended): of a draft or a scheduled survey as it
   * read it; a scheduled one's is audited (the fields' names only) and told
   * to the token's owner and the survey's creator.
   */
  app.patch(
    "/app/api/surveys/:id",
    session,
    byCaller(
      teacher({ ...onSurvey, body: SurveyPatch }, async ({ req, now, body, scope }) =>
        detail(await service.patchSurvey(app.db, scope.survey.id, body, actorOf(req), now)),
      ),
      teacher({ ...onAssistantSurvey, body: AssistantSurveyPatch }, async ({ req, now, body: { updatedAt, ...body }, scope }) => {
        const row = await service.patchSurvey(app.db, scope.survey.id, body, actorOf(req), now, admitWrite(req, now, updatedAt));
        const fields = Object.keys(body).toSorted();
        if (row.state === "scheduled" && fields.length > 0) {
          await trace(req, "survey.update", "survey", row.id, { fields });
          await tellAssistantChanged(app.db, row, "changed", callerOf(req).id, req.log);
        }
        return tokenView(row);
      }),
    ),
  );

  /**
   * The schedule: the web's, of a draft whose dates are set, with no body;
   * a token's, with its dates and the `updatedAt` it read — the surveys'
   * consent, an opening an hour ahead, told after the commit (§25, amended).
   */
  app.post(
    "/app/api/surveys/:id/schedule",
    { ...session, config: { tokenConsent: SURVEYS_CONSENT } },
    byCaller(
      teacher({ ...onSurvey, body: SurveyMoveBody, optionalBody: true }, async ({ req, now, body, scope }) =>
        detail(await service.scheduleSurvey(app.db, scope.survey.id, actorOf(req), now, { admit: service.admitRead(body.updatedAt) })),
      ),
      teacher({ ...onAssistantSurvey, body: SurveySchedule }, async ({ req, now, body: { updatedAt, ...at }, scope }) => {
        const admit = admitWrite(req, now, updatedAt);
        const row = await service.scheduleSurvey(app.db, scope.survey.id, actorOf(req), now, { at, admit, leadMs: SURVEY_ASSISTANT_LEAD_MS });
        await tellAssistantChanged(app.db, row, "scheduled", callerOf(req).id, req.log);
        return tokenView(row);
      }),
    ),
  );

  app.post(
    "/app/api/surveys/:id/publish",
    session,
    teacher({ ...onSurvey, body: SurveyMoveBody, optionalBody: true }, async ({ req, now, body, scope }) =>
      detail(await service.publishSurvey(app.db, scope.survey.id, actorOf(req), now, { admit: service.admitRead(body.updatedAt) })),
    ),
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

  /**
   * The teacher's projection (§21): the same results, the texts the class
   * may see only (§20), and the class synthesis when it stands (§22: shown
   * by the staff, not withdrawn, every text it read among those shown here).
   */
  app.get(
    "/app/api/surveys/:id/presentation",
    session,
    teacher(onSurvey, async ({ scope }) => {
      const shown = surveyPresentation((await readSurveyResults(app.db, scope.survey)).results);
      const synthesis = await presentedSynthesis(app.db, scope.survey, new Set(shown.texts.map((t) => t.id)));
      return SurveyPresentation.parse({ ...shown, synthesis });
    }),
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

  // ------------------------------------------------------------ the AI analysis (§22)

  const analysis = (row: service.SurveyRow, now: Date) => surveyAnalysisView(app, row, now).then((v) => SurveyAnalysisView.parse(v));

  /** Whether an analysis may be asked for, the one running, the last failure, the text: the staff's only. */
  app.get("/app/api/surveys/:id/analysis", session, teacher(onSurvey, ({ now, scope }) => analysis(scope.survey, now)));

  /**
   * A member of the course's staff asks for the analysis, written in their
   * language: `503 llm_not_configured` without a model, `409
   * analysis_unavailable`, `422 analysis_too_large`, `409
   * analysis_running`. Answered 202 once the lease is taken; billed to the
   * caller; audited when an analysis is stored.
   */
  app.post(
    "/app/api/surveys/:id/analysis",
    session,
    teacher(onSurvey, async ({ req, reply, now, scope }) => {
      if (!app.llm) return reply.code(503).send({ error: "llm_not_configured" });
      const job = await launchSurveyAnalysis(app.db, { row: scope.survey, kind: "staff", userId: callerOf(req).id, locale: readerLocale(req), now });
      await sendSurveyAnalysis(app, job);
      return reply.code(202).send(await analysis(scope.survey, app.clock.now()));
    }),
  );

  /** The teacher's edit of the analysis, its whole text: the 404 of a missing analysis before one, `409 analysis_running` during one. */
  app.put(
    "/app/api/surveys/:id/analysis",
    session,
    teacher({ ...onSurvey, body: SurveyAnalysisEdit }, async ({ now, body, scope }) => {
      await editSurveyAnalysis(app.db, scope.survey, body.text, now);
      return analysis(scope.survey, now);
    }),
  );

  // ------------------------------------------------------------ the class synthesis (§22, 2026-12-13)

  const synthesis = (row: service.SurveyRow, now: Date) => surveySynthesisView(app, row, now).then((v) => SurveySynthesisView.parse(v));

  /** Whether a class synthesis may be asked for, the one running, the last failure, the text and its approval: the staff's only. */
  app.get("/app/api/surveys/:id/synthesis", session, teacher(onSurvey, ({ now, scope }) => synthesis(scope.survey, now)));

  /**
   * A member of the course's staff asks for a class synthesis, written in
   * their language from what the presentation shows: as the analysis's
   * launch, its refusals included. Stored unapproved; billed to the caller.
   */
  app.post(
    "/app/api/surveys/:id/synthesis",
    session,
    teacher(onSurvey, async ({ req, reply, now, scope }) => {
      if (!app.llm) return reply.code(503).send({ error: "llm_not_configured" });
      const job = await launchSurveyAnalysis(app.db, { row: scope.survey, kind: "class", userId: callerOf(req).id, locale: readerLocale(req), now });
      await sendSurveyAnalysis(app, job);
      return reply.code(202).send(await synthesis(scope.survey, app.clock.now()));
    }),
  );

  /** Any member of the staff shows the class synthesis on the presentation, or takes it off; audited. */
  app.put(
    "/app/api/surveys/:id/synthesis/shown",
    session,
    teacher({ ...onSurvey, body: SurveySynthesisShow }, async ({ req, now, body, scope }) => {
      await showSurveySynthesis(app.db, scope.survey, { shown: body.shown, actor: actorOf(req), now });
      return synthesis(scope.survey, now);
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
