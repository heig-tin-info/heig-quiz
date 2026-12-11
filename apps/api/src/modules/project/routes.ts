/**
 * HTTP surface of the `project` module, the staff's lifecycle (spec 05
 * §5.11, merge task M3-02): a classroom's projects and their creation, the
 * organization's repository browser, one project's summary, patch, delete,
 * schedule, unschedule (ADR-127), publish, close now (#1147), archive and unarchive. Every body and payload is a schema of
 * `packages/contracts/src/project.ts` (invariant 7).
 *
 * From M3-08a, the staff's reads: the project page (`GET
 * /app/api/projects/:id`, `ProjectDetail`) and a repository's runs. From
 * M3-08b, the staff's writes: the release, and on one repository the
 * teacher's score, the protection re-enabled, an invitation resent; from
 * ADR-135, the grade adjustment.
 *
 * Registered only when Quiz's App is configured (`app.ts`), like the
 * `github` module: without it none of these routes exists. Open to every
 * member of a course's staff (D26 addendum, 2026-10-02).
 *
 * Access is loaded, never checked afterwards (invariant 6): a classroom or
 * a project is reached through its course's `staffAccess`, by the caller's
 * own portal session only (`portalClassroom`, `accessibleProject`); a
 * student, a teacher off the staff, an impersonation, a `seb` or `kiosk`
 * session get the 404 of a missing entity. A classroom's projects, its
 * sources and the creation also take a personal or OAuth token
 * (`assistantClassroom`), so the MCP server creates a draft through
 * them (ADR-022, addendum of 2026-10-13); the grading screen, a
 * repository's criteria table and a teacher's points for one criterion too
 * (`gradingProject`, `gradingProjectRepo`, addendum of 2026-11-10). The
 * MCP tools read the grading under the students' handles, on two routes
 * of their own (`…/grading/handles`, addendum of 2026-11-29): the staff's
 * two grading reads, which name the students, take no token but one of
 * scope `api`.
 *
 * The student's side: Accept (M3-03) and their own resend of an invitation
 * (M3-09a), on a project of a classroom where the caller holds a claimed
 * student seat (`studentProject`), by their own portal session only; the
 * project's student view (M3-09a, `GET /app/api/student/projects/:id`),
 * through the classroom's student branch (`studentProjectView`): the ONE
 * exit of a project towards a student (N-SEC-20). The student's cards on
 * the home and the classroom page are the `activity` module's, drawn from
 * the same `studentView.ts`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import {
  AssistantGradingRepo,
  AssistantProjectContestations,
  AssistantProjectGrading,
  ContestationAnalysisStarted,
  ContestationConfirmBody,
  ContestationProposed,
  OpenContestationsQuery,
  ContestationFileBody,
  ContestationWindow,
  ContestationWindowBody,
  IdParam,
  ProjectAcceptance,
  ProjectContestationParams,
  ProjectContestationResolution,
  ProjectContestationResolveBody,
  ProjectContestations,
  ProjectStudentContestation,
  ProjectStudentCriterionParams,
  ProjectCheckpointParams,
  CriterionCiLog,
  CriterionGradeWrite,
  GradeAdjustmentWrite,
  ProjectCommitGraph,
  ProjectCreate,
  ProjectCriterionParams,
  ProjectDistributionAccess,
  ProjectGradingRepo,
  ProjectGradingView,
  ProjectGroupResync,
  ProjectValidated,
  ProjectListQuery,
  ProjectPatch,
  ProjectRegradeAccepted,
  ProjectRegradeRequest,
  ProjectRepoDeadline,
  ProjectRepoParams,
  ProjectSourceParams,
  ProjectSourceQuery,
  ProjectSyncPreview,
  ProjectSyncRequest,
  ReviewCheckpointCreate,
  ScoreOverride,
} from "@quiz/contracts";

import { actorOf, audit } from "../../audit.js";
import { iso } from "../../clock.js";
import { PROJECT_CONFINED } from "../../auth/sessionAuth.js";
import type { AppConfig } from "../../config.js";
import {
  ASSISTANT_REACH,
  NAMED_GRADES_REACH,
  accessibleProject,
  accessibleProjectRepo,
  callerOf,
  gradingProject,
  gradingProjectRepo,
  isCourseOwner,
  assistantClassroom,
  portalClassroom,
  seatOf,
  studentProject,
  studentProjectView,
  withCourseRole,
  withRoleStep,
} from "../guards.js";
import { codespaceOn, requestCodespaceSync } from "../codespace/service.js";
import * as insights from "../insights/service.js";
import { notFound, studentRoute, teacherRoute } from "../http.js";
import { ownHints } from "../realtime/bus.js";
import { ProjectError } from "./errors.js";
import * as service from "./service.js";
import { registerProjectHandlers } from "./webhooks.js";

/** What the portal's sync payload (`CodespaceAssignmentSync`) derives from: a patch of any of them is synced. */
const PORTAL_FIELDS = ["name", "publishMode", "startAt", "deadlineAt", "durationMinutes", "deadlineStrategy"] as const;

export async function projectPlugin(app: FastifyInstance, opts: { config: AppConfig }) {
  const { config } = opts;
  // Its hints are its own, never `classroom:` (N-SEC-20, `project/events.ts`).
  app.addHook("onRoute", ownHints);
  // GitHub's events on projects (M3-04), on the `github` module's registry.
  registerProjectHandlers();
  const teacher = teacherRoute(app);
  const student = studentRoute(app);
  const session = { preHandler: (req: FastifyRequest, reply: FastifyReply) => app.requireSession(req, reply) };
  const onClassroom = { params: IdParam, load: assistantClassroom.bind(null, app) };
  const onProject = { params: IdParam, load: accessibleProject.bind(null, app) };
  // What reaches the students — the release — is the course owner's call
  // (ADR-068): an assistant gets `403 owner_required`.
  const onOwnedProject = {
    params: IdParam,
    load: withCourseRole(app, accessibleProject.bind(null, app), (scope) => scope.course.id, "owner"),
  };
  // A staff member's own access to the distribution (ADR-062, amendment of
  // 2026-10-26): a seat on the course staff, whatever its role; Super Powers
  // without one get `403 staff_seat_required` (`requireCourseRole` would
  // give them an effective role).
  const onSeatedProject = {
    params: IdParam,
    load: withRoleStep(accessibleProject.bind(null, app), async (req, reply, scope) => {
      if (await seatOf(app.db, scope.course.id, callerOf(req).id)) return true;
      await reply.code(403).send({ error: "staff_seat_required", message: "Only a seat on the course staff may ask for access" });
      return false;
    }),
  };
  // A write of the settings (ADR-068): an owner or an assistant of the course.
  const onStaffedProject = {
    params: IdParam,
    load: withCourseRole(app, accessibleProject.bind(null, app), (scope) => scope.course.id, "assistant"),
  };
  // A grading write by criteria (ADR-106 §8, 05 §5.11) — a validation, a
  // Regrade: an owner or an assistant of the course, the owner alone once
  // the project is released (ADR-139 §13, closing ADR-135 §9's follow-up).
  const releasedOwner = (project: { releasedAt: Date | null }) => (project.releasedAt === null ? "assistant" : "owner");
  const onGradingProject = {
    params: IdParam,
    load: withCourseRole(app, accessibleProject.bind(null, app), (scope) => scope.course.id, (scope) => releasedOwner(scope.project)),
  };
  /** The writer of a grading, and whether they own the course: the writers read the release again under their lock (ADR-135 §9). */
  const gradeWriter = async (req: FastifyRequest, now: Date, courseId: string): Promise<service.GradeWriter> => ({
    actor: actorOf(req),
    userId: callerOf(req).id,
    now,
    owner: await isCourseOwner(app.db, courseId, callerOf(req)),
  });
  // The staff's grading reads name the students beside their points (ADR-022 §C, addendum of 2026-11-29).
  const namedGrading = { ...session, config: NAMED_GRADES_REACH };
  /** The classroom's handles by roster line (ADR-150 §11): the insights module's, never derived here. */
  const handlesOf = (project: { classroomId: string }) => insights.classroomHandles(app.db, project.classroomId, config.COOKIE_SECRET);

  // ------------------------------------------------------------ a classroom's projects

  app.get(
    "/app/api/classrooms/:id/projects",
    session,
    teacher({ ...onClassroom, query: ProjectListQuery }, async ({ query, scope }) =>
      service.classroomProjects(app.db, scope.room.id, query.archived === "1"),
    ),
  );

  app.post(
    "/app/api/classrooms/:id/projects",
    session,
    teacher({ ...onClassroom, body: ProjectCreate }, async ({ req, reply, now, body, scope }) => {
      const row = await service.createProject(app.db, config, {
        classroomId: scope.room.id,
        body,
        caller: callerOf(req),
        actor: actorOf(req),
        now,
        log: req.log,
      });
      // The other staff's lists re-read; the students hear of it only when it is published.
      service.projectsChanged([scope.course.id]);
      return reply.code(201).send(await service.projectSummary(app.db, row, now));
    }),
  );

  /** The organization's repositories a project may hand out (M3-11's picker). */
  app.get(
    "/app/api/classrooms/:id/projects/sources",
    session,
    teacher(onClassroom, async ({ req, scope }) => service.listSources(app.db, config, scope.room.id, callerOf(req))),
  );

  /**
   * One source, and what the students would receive from it (ADR-119 §9):
   * the handed-out tree and its `criteria.yml` parsed at schema 3. The
   * course's staff only (`staffAccess`): anyone else gets the 404 of a
   * missing classroom.
   */
  app.get(
    "/app/api/classrooms/:id/projects/sources/:repo",
    session,
    teacher(
      { params: ProjectSourceParams, query: ProjectSourceQuery, load: portalClassroom.bind(null, app) },
      async ({ req, reply, params, query, scope }) =>
        (await service.sourceDetail(app.db, config, scope.room.id, params.repo, callerOf(req), query)) ?? notFound(reply),
    ),
  );

  // ------------------------------------------------------------ one project

  /**
   * F-PROJ-13: the project page — the summary, the counts, the primary
   * action, one row per student. Staff only, never a student's (N-SEC-20).
   */
  app.get(
    "/app/api/projects/:id",
    session,
    teacher(onProject, async ({ req, now, scope }) =>
      service.projectDetail(app.db, config, scope.project, now, { log: req.log }),
    ),
  );

  app.patch(
    "/app/api/projects/:id",
    session,
    // A write of the settings: the course role (owner or assistant, ADR-068).
    teacher({ ...onStaffedProject, body: ProjectPatch }, async ({ req, now, body, scope }) => {
      // A switch to `criteria` reads the source's file first, outside the row's lock (ADR-106 §1).
      const criteria = await service.criteriaForSwitch(app.db, config, scope.project, body, now);
      const row = await service.patchProject(app.db, scope.project.id, body, actorOf(req), now, criteria);
      // A reopen's locks are lifted by the deadline job, never by 100 calls here (M3-05a).
      if (body.deadlineAt !== undefined) await service.requestDeadlineWork(app, config, row.id);
      // The portal reads the name and the dates of an online project (ADR-047 §6): nothing else moves it.
      if (PORTAL_FIELDS.some((field) => body[field] !== undefined)) await requestCodespaceSync(app, config, row.id);
      return service.projectSummary(app.db, row, now);
    }),
  );

  /**
   * Grading by criteria (ADR-106 §2): the snapshot of the source's
   * `criteria.yml` and the settings, and its reload from the distribution
   * repository's head (`409 criteria_invalid` keeps the last snapshot).
   * The project's staff, like its settings; the reload of a released
   * project is the course owner's (`403 owner_required`, ADR-139 §13: it
   * may take a contested criterion out; a released project's mode is
   * frozen, so in another mode its snapshot grades nothing).
   */
  app.get(
    "/app/api/projects/:id/criteria",
    session,
    teacher(onProject, async ({ scope }) => service.criteriaView(app.db, scope.project)),
  );

  app.post(
    "/app/api/projects/:id/criteria/reload",
    session,
    // A reload may take a criterion out of the snapshot: on a released project, the owner's (ADR-139 §13).
    teacher(onGradingProject, async ({ req, now, scope }) => service.reloadCriteria(app.db, config, scope.project, actorOf(req), now)),
  );

  /**
   * ADR-106 §4: a Regrade of every repository frozen for good — 202 with
   * the counts the confirmation priced; `409 not_criteria`, `409
   * regrade_released` (ADR-132 §5: a released schema-3 project without the
   * acknowledgement), `409 not_frozen`, `429 regrade_limit`. A write: the
   * course role (`requireCourseRole`, owner or assistant; the owner alone
   * once released, ADR-139 §13).
   */
  app.post(
    "/app/api/projects/:id/regrade",
    session,
    teacher({ ...onGradingProject, body: ProjectRegradeRequest, optionalBody: true }, async ({ req, reply, now, body, scope }) =>
      reply.code(202).send(ProjectRegradeAccepted.parse(await service.regrade(app, config, scope.project, null, await gradeWriter(req, now, scope.course.id), body))),
    ),
  );

  /**
   * ADR-106 §8: the grading screen's payload (staff, `409 not_criteria`
   * off the mode), and *Validate the rest as proposed* — 202 with the
   * repositories validated, `409 criteria_incomplete` naming each
   * repository and criterion without a row, `409 not_frozen`. The write:
   * the course role, the owner's alone once released (ADR-139 §13).
   */
  app.get(
    "/app/api/projects/:id/grading",
    namedGrading,
    teacher({ params: IdParam, load: gradingProject.bind(null, app) }, async ({ scope }) => ProjectGradingView.parse(await service.gradingView(app.db, scope.project))),
  );

  /**
   * ADR-022 §C, addendum of 2026-11-29: the grading screen as an MCP client
   * reads it — each repository under its members' handles (ADR-150 §11),
   * the insights page's own codes, parsed through an allowlist. Its
   * repository's entry is `…/grading/handles/:rid`. The caller's portal
   * session, or a personal or OAuth token of any scope; never the help
   * assistant's (`gradingProject`).
   */
  app.get(
    "/app/api/projects/:id/grading/handles",
    session,
    teacher({ params: IdParam, load: gradingProject.bind(null, app) }, async ({ scope }) =>
      AssistantProjectGrading.parse(await service.assistantGradingView(app.db, scope.project, await handlesOf(scope.project))),
    ),
  );

  app.post(
    "/app/api/projects/:id/validate",
    session,
    teacher(onGradingProject, async ({ req, reply, now, scope }) =>
      reply.code(202).send(ProjectValidated.parse(await service.validateProject(app.db, scope.project, await gradeWriter(req, now, scope.course.id)))),
    ),
  );

  /**
   * ADR-139 §13: the contestations of the project's criteria for its staff
   * — the window, the open counts, every contestation. Portal sessions
   * only (`accessibleProject`): no token reaches a student's words before
   * Lot 2's consent (§14), unlike the grading screen.
   */
  app.get(
    "/app/api/projects/:id/contestations",
    session,
    teacher(onProject, async ({ now, scope }) =>
      ProjectContestations.parse(
        await service.projectContestationsView(app.db, scope.project, {
          analysis: app.llm !== null && (await service.analysisApplies(app.db, scope.project)),
          now,
        }),
      ),
    ),
  );

  /**
   * ADR-139 §13: the owner closes the contestation window of a released
   * project graded by criteria now, or extends it (which may reopen it);
   * `409 window_unavailable`, `422 window_instant`. Audited with the act
   * and the instant.
   */
  app.put(
    "/app/api/projects/:id/contestation-window",
    session,
    teacher({ ...onOwnedProject, body: ContestationWindowBody }, async ({ req, now, body, scope }) => {
      const closesAt = await service.changeProjectContestationWindow(app.db, scope.project, body, now);
      await audit(app.db, {
        ...actorOf(req),
        action: "project.contestation_window",
        subjectType: "project",
        subjectId: scope.project.id,
        payload: { action: body.action, closesAt: iso(closesAt) },
      });
      service.projectsChanged([scope.course.id]);
      return ContestationWindow.parse({ closesAt: iso(closesAt) });
    }),
  );

  /**
   * ADR-139 §13, decision 9: the owner's one answer to a contestation of a
   * repository of the project (`403 owner_required` for an assistant,
   * before the body; a 404 for a contestation of another project). Once
   * (`409 not_open`); a refusal or new points carry a reply (a 400); an
   * acceptance of a criterion that left the snapshot is `409
   * criterion_removed`. New points are the teacher's criterion write, in
   * the same transaction. Every member of the repository is told. Audited
   * `project_contestation.resolve` — never a text.
   */
  app.post(
    "/app/api/projects/:id/contestations/:cid/resolve",
    session,
    teacher(
      { params: ProjectContestationParams, body: ProjectContestationResolveBody, load: onOwnedProject.load },
      async ({ req, now, params, body, scope }) => {
        const found = await service.contestationOfProject(app.db, scope.project, params.cid);
        return answerProjectContestation(req, now, scope, found, body);
      },
    ),
  );

  /**
   * The owner's answer to a criterion's contestation and what follows it,
   * shared by the answer above and a proposal's confirmation (`expect`,
   * ADR-139 §14): the write, the audit (the caller the actor — the owner,
   * whoever proposed), every member told.
   */
  async function answerProjectContestation(
    req: FastifyRequest,
    now: Date,
    scope: { project: service.ProjectRow; course: { id: string } },
    { contestation, repo }: Awaited<ReturnType<typeof service.contestationOfProject>>,
    body: ProjectContestationResolveBody,
    expect?: { proposedAt: Date; grade: string | null },
  ) {
    const writer = await gradeWriter(req, now, scope.course.id);
    const outcome = await service.resolveProjectContestation(app.db, {
      project: scope.project,
      contestation,
      repo,
      body,
      writer,
      ...(expect ? { expect } : {}),
    });
    await audit(app.db, {
      ...actorOf(req),
      action: "project_contestation.resolve",
      subjectType: "project_contestation",
      subjectId: contestation.id,
      payload: {
        projectId: scope.project.id,
        repoId: repo.id,
        criterionId: contestation.criterionId,
        verdict: body.verdict,
        points: outcome.graded !== null,
        gradeBefore: outcome.before,
        gradeAfter: outcome.row.gradeAtResolutionId,
        ...(expect ? { proposal: true } : {}),
      },
    });
    await service.tellResolved(app.db, scope.project, repo, scope.course.id);
    return ProjectContestationResolution.parse({ contestation: outcome.contestation, repo: outcome.graded });
  }

  // ADR-139 §14, an assistant's proposals --------------------------------------

  const assistantReach = { ...session, config: ASSISTANT_REACH };

  /**
   * The project's OPEN contestations as an assistant reads them, masked as
   * ADR-106 §4 and ADR-119 §7 mask and capped, a page from `offset`. The
   * staff's own `GET …/contestations` stays portal-only and unmasked.
   */
  app.get(
    "/app/api/projects/:id/contestations/open",
    assistantReach,
    teacher({ params: IdParam, query: OpenContestationsQuery, load: gradingProject.bind(null, app) }, async ({ query, scope }) =>
      AssistantProjectContestations.parse(await service.assistantProjectContestations(app.db, scope.project, query.offset)),
    ),
  );

  /**
   * An assistant's proposal of the owner's answer to a criterion's
   * contestation (the answer's own body): a member of the course's staff,
   * an assistant role included, by a token or the portal. Stored on the
   * contestation, never applied; the members are told nothing. Audited
   * `contestation.propose` (`api_key` through a token), never a text.
   */
  app.put(
    "/app/api/projects/:id/contestations/:cid/proposal",
    assistantReach,
    teacher(
      { params: ProjectContestationParams, body: ProjectContestationResolveBody, load: gradingProject.bind(null, app) },
      async ({ req, now, params, body, scope }) => {
        const { contestation, repo } = await service.contestationOfProject(app.db, scope.project, params.cid);
        const row = await service.proposeProjectResolution(app.db, { project: scope.project, contestation, repo, body, userId: callerOf(req).id, now });
        await audit(app.db, {
          ...actorOf(req),
          action: "contestation.propose",
          subjectType: "project_contestation",
          subjectId: contestation.id,
          payload: {
            kind: "project",
            projectId: scope.project.id,
            repoId: repo.id,
            criterionId: contestation.criterionId,
            verdict: body.verdict,
            points: body.points !== undefined,
            accepted: false,
          },
          at: now,
        });
        service.projectsChanged([scope.course.id]);
        return ContestationProposed.parse({ id: row.id, proposal: service.projectProposalViewOf(row, row.gradeAtProposalId) });
      },
    ),
  );

  /**
   * The owner confirms the proposal they read (`proposedAt`): the answer
   * above with the stored values (`409 not_open`, `409 proposal_stale` once
   * replaced or once the criterion's row in force moved, `404
   * no_proposal`), by their own portal session.
   */
  app.post(
    "/app/api/projects/:id/contestations/:cid/proposal/confirm",
    session,
    teacher(
      { params: ProjectContestationParams, body: ContestationConfirmBody, load: onOwnedProject.load },
      async ({ req, now, params, body, scope }) => {
        const found = await service.contestationOfProject(app.db, scope.project, params.cid);
        const grade = await service.assertProjectConfirmable(app.db, found.contestation, found.repo, body.proposedAt);
        const expect = { proposedAt: found.contestation.proposedAt!, grade };
        return answerProjectContestation(req, now, scope, found, service.confirmationBody(found.contestation), expect);
      },
    ),
  );

  /** A proposal discarded from the portal by a member of the course's staff (`404 no_proposal` when none stands). */
  app.delete(
    "/app/api/projects/:id/contestations/:cid/proposal",
    session,
    teacher({ params: ProjectContestationParams, load: accessibleProject.bind(null, app) }, async ({ reply, params, scope }) => {
      const { contestation } = await service.contestationOfProject(app.db, scope.project, params.cid);
      await service.discardProjectProposal(app.db, contestation.id);
      service.projectsChanged([scope.course.id]);
      return reply.code(204).send();
    }),
  );

  /**
   * ADR-139 §14, amendment of 2026-12-11: a member of the course's staff
   * asks the platform to analyse an open contestation; the model's answer
   * is stored as the proposal an assistant's would be, for the owner to
   * confirm. `503 llm_not_configured` without a model, `409
   * analysis_unavailable` on a project not graded by a schema-3 snapshot,
   * `409 analysis_running`, `409 not_open`. Answered 202 once the lease is
   * taken; the staff's screens are told when it is and when the job ends.
   * Billed to the caller; audited only when a proposal is stored.
   */
  app.post(
    "/app/api/projects/:id/contestations/:cid/analysis",
    session,
    teacher({ params: ProjectContestationParams, load: accessibleProject.bind(null, app) }, async ({ req, reply, now, params, scope }) => {
      if (!app.llm) return reply.code(503).send({ error: "llm_not_configured" });
      const { contestation } = await service.contestationOfProject(app.db, scope.project, params.cid);
      const job = await service.launchContestationAnalysis(app.db, { project: scope.project, contestation, userId: callerOf(req).id, now });
      service.projectsChanged([scope.course.id]);
      await service.sendContestationAnalysis(app, config, job);
      return reply.code(202).send(ContestationAnalysisStarted.parse({ id: contestation.id, analysis: { runningSince: job.lease, failure: null } }));
    }),
  );

  /** The caller's own `pull` on the distribution repository (ADR-062, amendment of 2026-10-26). */
  app.post(
    "/app/api/projects/:id/distribution/access",
    session,
    teacher(onSeatedProject, async ({ req, scope }) =>
      ProjectDistributionAccess.parse(
        await service.requestDistributionAccess(
          app.db,
          config,
          scope.project,
          callerOf(req).id,
          actorOf(req),
          req.log,
        ),
      ),
    ),
  );

  /**
   * D19, F-PROJ-16: the rows only; nothing is deleted on GitHub. Refused,
   * `409 holds_student_work`, once the project holds students' grades
   * (ADR-141, decided under the delete's locks by `deleteProject`).
   */
  app.delete(
    "/app/api/projects/:id",
    session,
    teacher(onProject, async ({ req, reply, scope }) => {
      await service.deleteProject(app.db, scope.project, actorOf(req));
      return reply.code(204).send();
    }),
  );

  /**
   * ADR-127: Schedule arms a draft (announced to the class, published by the
   * ticker at its start); Cancel the schedule takes it back to a draft. The
   * project's staff, like Publish.
   */
  app.post(
    "/app/api/projects/:id/schedule",
    session,
    teacher(onProject, async ({ req, now, scope }) =>
      service.projectSummary(app.db, await service.scheduleProject(app.db, scope.project.id, now, actorOf(req)), now),
    ),
  );

  app.post(
    "/app/api/projects/:id/unschedule",
    session,
    teacher(onProject, async ({ req, now, scope }) =>
      service.projectSummary(app.db, await service.unscheduleProject(app.db, scope.project.id, actorOf(req)), now),
    ),
  );

  /** F-PROJ-03 (ADR-127 §9): a draft or a scheduled project published now; its criteria reloaded (§12). */
  app.post(
    "/app/api/projects/:id/publish",
    session,
    teacher(onProject, async ({ req, now, scope }) => {
      const row = await service.publishProject(app.db, scope.project.id, now, actorOf(req));
      await requestCodespaceSync(app, config, row.id);
      await service.refreshCriteria(app.db, config, row.id, "publish", actorOf(req), now, req.log);
      return service.projectSummary(app.db, row, now);
    }),
  );

  /**
   * #1147 (ADR-064 amendment of 2026-11-18): *Close now* — the deadline
   * brought to the server's now for every repository, the ticker applying it
   * as any deadline (`closeProjectNow`); `409 not_open`, `409
   * project_archived`. The course owner's, like the release (`403
   * owner_required`). The portal reads the deadline of an online project.
   */
  app.post(
    "/app/api/projects/:id/close",
    session,
    teacher(onOwnedProject, async ({ req, now, scope }) => {
      const row = await service.closeProjectNow(app.db, scope.project.id, actorOf(req), now);
      // No `requestDeadlineWork`, unlike the deadline's PATCH: nothing to lift, the ticker applies the deadline at its next pass.
      await requestCodespaceSync(app, config, row.id);
      return service.projectSummary(app.db, row, now);
    }),
  );

  app.post(
    "/app/api/projects/:id/archive",
    session,
    teacher(onProject, async ({ req, now, scope }) => {
      const row = await service.setProjectArchived(app.db, scope.project, true, actorOf(req), now);
      return service.projectSummary(app.db, row, now);
    }),
  );

  app.post(
    "/app/api/projects/:id/unarchive",
    session,
    teacher(onProject, async ({ req, now, scope }) => {
      const row = await service.setProjectArchived(app.db, scope.project, false, actorOf(req), now);
      return service.projectSummary(app.db, row, now);
    }),
  );

  /**
   * F-PROJ-14: the release, the course owner's (ADR-068) — every live repository frozen for good (`409
   * not_frozen`), the project graded (`409 grading_none`); a release again
   * rewrites the snapshots. `releaseProject` sends `project_grade_final`
   * to the students when `first` is true, and never on a release again.
   */
  app.post(
    "/app/api/projects/:id/release",
    session,
    teacher(onOwnedProject, async ({ req, now, scope }) =>
      service.releaseProject(app.db, scope.project.id, actorOf(req), callerOf(req).id, app.clock),
    ),
  );

  /**
   * ADR-145: an `online_seb` project's repositories opened to their
   * students, read-only (`409` with a `REPOS_OPENING_REFUSALS` code), and
   * closed again (whenever they are open); either a no-op when the fact
   * already says so. The course owner's, like the release (`403
   * owner_required`). Each writes the fact and sends the job that brings
   * GitHub to it, and answers 204 at once.
   */
  for (const [path, open] of [["open", true], ["close", false]] as const) {
    app.post(
      `/app/api/projects/:id/repos/${path}`,
      session,
      teacher(onOwnedProject, async ({ req, reply, now, scope }) => {
        await service.setReposOpen(app, config, scope.project.id, open, actorOf(req), now);
        return reply.code(204).send();
      }),
    );
  }

  /**
   * F-PROJ-12 (M3-07): the source's sync — the distribution repository
   * updated in the request, the pass over the repositories (the
   * `sync/<branch>` refs, the pull requests) queued: 202. A draft syncs its
   * distribution only; an archived project is refused.
   */
  app.post(
    "/app/api/projects/:id/sync",
    session,
    teacher({ ...onProject, body: ProjectSyncRequest, optionalBody: true }, async ({ req, reply, now, body, scope }) =>
      reply.code(202).send(await service.requestSync(app, config, scope.project, body, actorOf(req), now, req.log)),
    ),
  );

  /**
   * ADR-132 §10: what the next sync would send, per handed-out branch — the
   * sync's own transform stopped before its commit. Whoever may sync may
   * preview; it writes nothing.
   */
  app.get(
    "/app/api/projects/:id/sync/preview",
    session,
    teacher(onProject, async ({ req, now, scope }) =>
      ProjectSyncPreview.parse(await service.previewSync(app, config, scope.project, now, req.log)),
    ),
  );

  /**
   * ADR-070 §4, §6 (M3-15b-2b): *Resync with the set* — the copy brought
   * back in step with its set, stops lifted, its consequences confirmed by
   * digest (`409 needs_confirmation`); the GitHub part sent to the
   * `group.sync` job. 204, also when there is nothing to resync.
   */
  app.post(
    "/app/api/projects/:id/groups/resync",
    session,
    teacher({ ...onProject, body: ProjectGroupResync }, async ({ req, reply, now, body, scope }) => {
      const done = await service.resyncGroups(app.db, scope.project.id, { confirm: body.confirm, actor: actorOf(req), userId: callerOf(req).id, now });
      if (done) {
        service.projectsChanged([scope.course.id]);
        if (done.due) await service.requestGroupSync(app, config, [scope.project.id]);
      }
      return reply.code(204).send();
    }),
  );

  // ------------------------------------------------------------ one repository (M3-05a)

  const onRepo = { params: ProjectRepoParams, load: accessibleProjectRepo.bind(null, app) };
  // The criteria table and a criterion's points also take a token (ADR-022, addendum of 2026-11-10).
  const onGradedRepo = { params: ProjectRepoParams, load: gradingProjectRepo.bind(null, app) };
  // A criterion's points: the course role, the owner's alone once released (ADR-139 §13).
  const onGradingRepo = {
    params: ProjectRepoParams,
    load: withCourseRole(app, gradingProjectRepo.bind(null, app), (scope) => scope.courseId, (scope) => releasedOwner(scope.project)),
  };
  // A write of a repository's grade — the teacher's score, the grade
  // adjustment (ADR-135), a validation and a Regrade of its criteria
  // (ADR-139 §13): an owner or an assistant of the course, the owner alone
  // once the project is released (ADR-068 as amended by ADR-135, as an
  // evaluation's grading after its release).
  const onGradeRepo = {
    params: ProjectRepoParams,
    load: withCourseRole(app, accessibleProjectRepo.bind(null, app), (scope) => scope.courseId, (scope) => releasedOwner(scope.project)),
  };

  /**
   * ADR-106 §6: the repository's criteria table for its staff — each
   * criterion's current row, source, rationale (plain text) and reason —
   * and its last evidence's summary, never its files.
   */
  app.get(
    "/app/api/projects/:id/repos/:rid/criteria",
    namedGrading,
    teacher(onGradedRepo, async ({ scope }) => ProjectGradingRepo.parse(await service.gradingRepo(app.db, scope.project, scope.repo))),
  );

  /** ADR-022 §C, addendum of 2026-11-29: one repository's entry under its members' handles, as `…/grading/handles` gives it. */
  app.get(
    "/app/api/projects/:id/grading/handles/:rid",
    session,
    teacher(onGradedRepo, async ({ scope }) =>
      AssistantGradingRepo.parse(await service.assistantGradingRepo(app.db, scope.project, scope.repo, await handlesOf(scope.project))),
    ),
  );

  /** ADR-119 §8: a criterion's CI log for its staff, read when its fold opens (a 404 for an unknown criterion). */
  app.get(
    "/app/api/projects/:id/repos/:rid/criteria/:criterionId/ci-log",
    session,
    teacher({ params: ProjectCriterionParams, load: onRepo.load }, async ({ params, scope }) =>
      CriterionCiLog.parse(await service.criterionCiLog(app.db, scope.project, scope.repo, params.criterionId)),
    ),
  );

  /**
   * ADR-119 §8: the repository's commit graph for its staff — the
   * handed-out branches read through the App, cached as the live state,
   * never stored; `unavailable` without a repository or an answer.
   */
  app.get(
    "/app/api/projects/:id/repos/:rid/commits",
    session,
    teacher(onRepo, async ({ req, scope }) =>
      ProjectCommitGraph.parse(await service.repoCommitGraph(app.db, config, scope.project, scope.repo, req.log)),
    ),
  );

  /**
   * ADR-106 §8: a teacher's points for one criterion — a `manual` row,
   * still proposed (`422 points_out_of_range`, a 404 for an unknown
   * criterion, `409 not_criteria`, `409 not_frozen`); and the validation of
   * the repository's proposals (`409 criteria_incomplete` while a criterion
   * has no row). Writes: the course role, the owner's alone once the
   * project is released (ADR-139 §13; `403 owner_required`, read again by
   * the writer under the project's lock). Both answer the repository's
   * entry of the grading screen.
   */
  app.put(
    "/app/api/projects/:id/repos/:rid/criteria/:criterionId",
    session,
    teacher(
      { params: ProjectCriterionParams, body: CriterionGradeWrite, load: onGradingRepo.load },
      async ({ req, now, params, body, scope }) => {
        // ADR-139 §14 (product owner, 2026-11-20): through a token, never on a contested criterion — the
        // student sees this write at once, and their reason reaches the model; the assistant proposes instead.
        if (req.authVia === "token" && (await service.contestedCriterion(app.db, scope.repo.id, params.criterionId))) {
          throw new ProjectError(
            "criterion_contested",
            "A student contests this criterion: propose its answer with propose_contestation_resolution; the course owner confirms it",
          );
        }
        return ProjectGradingRepo.parse(
          await service.gradeCriterion(app.db, scope.project, scope.repo, params.criterionId, body, await gradeWriter(req, now, scope.courseId)),
        );
      },
    ),
  );

  app.post(
    "/app/api/projects/:id/repos/:rid/validate",
    session,
    teacher(onGradeRepo, async ({ req, now, scope }) =>
      ProjectGradingRepo.parse(await service.validateRepo(app.db, scope.project, scope.repo, await gradeWriter(req, now, scope.courseId))),
    ),
  );

  /** ADR-106 §4: a Regrade of one repository frozen for good; as the project's, it counts toward the day's three, and asks the same acknowledgement. */
  app.post(
    "/app/api/projects/:id/repos/:rid/regrade",
    session,
    teacher({ ...onGradeRepo, body: ProjectRegradeRequest, optionalBody: true }, async ({ req, reply, now, body, scope }) =>
      reply.code(202).send(ProjectRegradeAccepted.parse(await service.regrade(app, config, scope.project, scope.repo, await gradeWriter(req, now, scope.courseId), body))),
    ),
  );

  /** F-PROJ-13: a repository's runs, the newest first, and its three slots. Database only. */
  app.get(
    "/app/api/projects/:id/repos/:rid/runs",
    session,
    teacher(onRepo, async ({ scope }) => service.repoRuns(app.db, scope.repo)),
  );

  /** D13 as amended: the repository's own deadline (an individual extension), or the project's again. */
  app.put(
    "/app/api/projects/:id/repos/:rid/deadline",
    session,
    teacher({ ...onRepo, body: ProjectRepoDeadline }, async ({ req, now, body, scope }) => {
      const at = body.deadlineAt === null ? null : new Date(body.deadlineAt);
      await service.setRepoDeadline(app.db, scope.project.id, scope.repo.id, at, actorOf(req), now);
      await service.requestDeadlineWork(app, config, scope.project.id);
      return service.repoDeadline(app.db, scope.repo.id);
    }),
  );

  /** F-PROJ-09: the staff lock or unlock one repository by hand; the deadline job makes GitHub hold it. */
  for (const action of ["lock", "unlock"] as const) {
    app.post(
      `/app/api/projects/:id/repos/:rid/${action}`,
      session,
      teacher(onRepo, async ({ req, scope }) => {
        await service.setStaffLock(app.db, scope.project.id, scope.repo.id, action === "lock", actorOf(req));
        await service.requestDeadlineWork(app, config, scope.project.id);
        return service.repoDeadline(app.db, scope.repo.id);
      }),
    );
  }

  // ------------------------------------------------------------ one repository's writes (M3-08b)

  /** F-PROJ-14: the teacher's score, after the repository's definitive freeze; null clears it. */
  app.patch(
    "/app/api/projects/:id/repos/:rid/score",
    session,
    teacher({ ...onGradeRepo, body: ScoreOverride }, async ({ req, now, body, scope }) =>
      service.overrideScore(app.db, scope.project.id, scope.repo.id, body, await gradeWriter(req, now, scope.courseId)),
    ),
  );

  /** ADR-135: the repository's grade adjustment, set or replaced (`PUT`) or cleared (`DELETE`). */
  app.put(
    "/app/api/projects/:id/repos/:rid/grade-adjustment",
    session,
    teacher({ ...onGradeRepo, body: GradeAdjustmentWrite }, async ({ req, now, body, scope }) =>
      service.adjustRepoGrade(app.db, scope.project.id, scope.repo.id, body, await gradeWriter(req, now, scope.courseId)),
    ),
  );

  app.delete(
    "/app/api/projects/:id/repos/:rid/grade-adjustment",
    session,
    teacher(onGradeRepo, async ({ req, now, scope }) =>
      service.adjustRepoGrade(app.db, scope.project.id, scope.repo.id, null, await gradeWriter(req, now, scope.courseId)),
    ),
  );

  /** F-PROJ-08: the protected files restored again; only the restores from now on count toward the cap. */
  app.post(
    "/app/api/projects/:id/repos/:rid/protection",
    session,
    teacher(onRepo, async ({ req, now, scope }) =>
      service.reenableProtection(app.db, scope.project.id, scope.repo.id, actorOf(req), now),
    ),
  );

  /** F-PROJ-07: a pending invitation sent again with `push`, once a minute at most. */
  app.post(
    "/app/api/projects/:id/repos/:rid/invite",
    session,
    teacher(onRepo, async ({ req, now, scope }) =>
      service.resendInvitation(app.db, config, scope.project.id, scope.repo.id, actorOf(req), now, req.log),
    ),
  );

  // ------------------------------------------------------------ review checkpoints (M3-05b)

  /** F-PROJ-11: the project's review checkpoints, the earliest first. */
  app.get(
    "/app/api/projects/:id/checkpoints",
    session,
    teacher(onProject, async ({ scope }) => service.listCheckpoints(app.db, scope.project.id)),
  );

  /** A checkpoint: a name and a date, absolute or J−n of the deadline; dispatched by the `project.dispatch` job. */
  app.post(
    "/app/api/projects/:id/checkpoints",
    session,
    teacher({ ...onProject, body: ReviewCheckpointCreate }, async ({ req, reply, now, body, scope }) =>
      reply.code(201).send(await service.createCheckpoint(app.db, scope.project.id, body, actorOf(req), now)),
    ),
  );

  /** Refused once a dispatch of it was claimed for any repository (409 `checkpoint_dispatched`). */
  app.delete(
    "/app/api/projects/:id/checkpoints/:cid",
    session,
    teacher({ params: ProjectCheckpointParams, load: accessibleProject.bind(null, app) }, async ({ req, reply, params, scope }) => {
      if (!(await service.deleteCheckpoint(app.db, scope.project.id, params.cid, actorOf(req)))) return notFound(reply);
      return reply.code(204).send();
    }),
  );

  // ------------------------------------------------------------ the student's side (M3-03, M3-09a)

  /**
   * F-PROJ-15: the project as its student reads it — the one exit
   * (N-SEC-20). Through the classroom's student branch: a claimed seat, a
   * teacher in the student view (their staff seat's own test repository,
   * ADR-077; none without a seat), an impersonation session through the seat (ADR-034), a `seb`
   * or kiosk session confined to THIS project through its seat (D21, ADR-089, `PROJECT_CONFINED`); anyone else, any
   * other `seb` or `kiosk` session, gets the 404 of a missing project.
   */
  app.get(
    "/app/api/student/projects/:id",
    { ...session, config: PROJECT_CONFINED },
    student({ params: IdParam, load: studentProjectView.bind(null, app) }, async ({ req, now, scope }) =>
      service.studentProject(app.db, scope, callerOf(req).id, now, { codespace: codespaceOn(config) }),
    ),
  );

  /**
   * F-PROJ-05: the caller's own repository, provisioned in the request.
   * The answer names that repository only (`ProjectAcceptance`, N-SEC-20).
   */
  app.post(
    "/app/api/student/projects/:id/accept",
    session,
    student({ params: IdParam, load: studentProject.bind(null, app) }, async ({ req, now, scope }) =>
      ProjectAcceptance.parse(
        await service.acceptProject(app.db, config, {
          project: scope.project,
          userId: callerOf(req).id,
          enrollmentId: scope.seat.id,
          actor: actorOf(req),
          now,
          log: req.log,
        }),
      ),
    ),
  );

  /**
   * ADR-139 §13: a member contests ONE criterion of their repository, once
   * per repository and criterion, with a reason — on a group's, for the
   * group. A claimed seat, by its own portal session only
   * (`studentProject`: an impersonation, a token, a `seb` or `kiosk`
   * session never file). The service decides on the database's clock and
   * answers every refusal (`contestation_closed`, `contestation_exists`,
   * `not_contestable`, `classroom_archived`, a 404 for an unknown
   * criterion). The course's staff are told, folded per project. Audited
   * `project_contestation.file`, never the reason.
   */
  app.post(
    "/app/api/student/projects/:id/criteria/:criterionId/contestation",
    session,
    student({ params: ProjectStudentCriterionParams, body: ContestationFileBody, load: studentProject.bind(null, app) }, async ({ req, params, body, scope }) => {
      const userId = callerOf(req).id;
      const row = await service.fileProjectContestation(app.db, {
        project: scope.project,
        repo: await service.seatRepo(app.db, scope.project, scope.seat.id),
        seat: { id: scope.seat.id, userId },
        criterionId: params.criterionId,
        reason: body.reason,
      });
      await audit(app.db, {
        ...actorOf(req),
        action: "project_contestation.file",
        subjectType: "project_contestation",
        subjectId: row.id,
        payload: { projectId: scope.project.id, repoId: row.repoId, criterionId: row.criterionId },
      });
      await service.tellFiled(app.db, scope.project, scope.courseId);
      return ProjectStudentContestation.parse(service.studentProjectContestationOf(row));
    }),
  );

  /**
   * F-PROJ-07: the student's own resend of their pending invitation — the
   * staff's rule and minute (`resendInvitation`), through the student's
   * loader, never the staff's route.
   */
  app.post(
    "/app/api/student/projects/:id/invite",
    session,
    student({ params: IdParam, load: studentProject.bind(null, app) }, async ({ req, now, scope }) =>
      service.studentResendInvitation(app.db, config, scope.project, scope.seat.id, actorOf(req), now, req.log),
    ),
  );
}
