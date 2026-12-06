/**
 * HTTP surface of the `live` module (PLAN-MVP §4.4).
 *
 * Two audiences, two halves:
 *   - the STUDENT routes (`/attempts/:id/…`) are the ones that must be fast
 *     and unambiguous under a deadline: every one of them carries `serverNow`
 *     back, and every write goes through the gate of §4.7;
 *   - the TEACHER routes (`/evaluations/:id/…`) are the operational
 *     transitions of §5.1, each audited (F-LIVE-11) and each propagated as a
 *     typed SSE event.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import {
  AttemptDocumentParam,
  AttemptEventBody,
  AttemptParam,
  AnswerParam,
  AttemptEntry,
  AttemptStartBody,
  AutosaveRequest,
  CheckRequest,
  DashboardQuery,
  ExtendBody,
  FlagBody,
  IdParam,
  ItemParam,
  MarkDoneBody,
  PositionBody,
  RetakeBody,
  RunBody,
  SimulateBody,
  SkipBody,
  StartBody,
  SubmitBody,
  isIntegrityEventKind,
  type CheckResponse,
  type DocumentHtml,
  type ExtendResponse,
  type FlagResponse,
  type ResetAttemptResponse,
  type RunAccepted,
  type SkipResponse,
  type SubmitResponse,
} from "@quiz/contracts";
import type { InteractiveOutcome } from "@quiz/core/server";

import { readTracer, tracer, type AuditAction } from "../../audit.js";
import { SITTING, confined, delegated } from "../../auth/sessionAuth.js";
import { iso } from "../../clock.js";
import type { AppConfig } from "../../config.js";
import {
  callerOf,
  loadEvaluation,
  loadEvaluationAttempt,
  ownAttempt,
  reachableEvaluation,
  sitRefusal,
  staffAttempt,
  teacherGuard,
  withCourseRole,
} from "../guards.js";
import { notFound, rateLimited, sendRanged, studentRoute, teacherRoute } from "../http.js";
import * as evaluationService from "../evaluation/service.js";
import * as library from "../library/service.js";
import { presence } from "../realtime/presence.js";
import * as events from "./events.js";
import * as service from "./service.js";

/** Rate limit of the journal route (F-EVAL-13): 60 entries a minute. */
const EVENTS_PER_MINUTE = 60;

export async function livePlugin(
  app: FastifyInstance,
  opts: { config: Pick<AppConfig, "RUNNER_RUNS_PER_EVALUATION" | "ASSETS_DIR"> },
) {
  const requireSession = (req: FastifyRequest, reply: FastifyReply) =>
    app.requireSession(req, reply);
  const requireTeacher = teacherGuard(app);

  const trace = tracer(app);
  const traceRead = readTracer(app);
  const student = studentRoute(app, service.liveFailureArms);
  const teacher = teacherRoute(app, service.liveFailureArms);

  // The loaders of invariant 6, each answering its own 404 — and, for the
  // routes that sit an evaluation, the same 404 when this session may not
  // sit it (ADR-027), or the player's `403 ip_not_allowed` when the request
  // comes from outside the room (F-EVAL-12). Every sitting route passes
  // here, so a session cookie carried out of the room neither enters, nor
  // reads, nor writes.
  function sitting<S extends { evaluation: Parameters<typeof sitRefusal>[1] }>(
    req: FastifyRequest,
    reply: FastifyReply,
    scope: S | null,
    practice: boolean,
  ): S | null {
    if (!scope) return null;
    // `false`: a sitting route is never a staff watch, whoever calls it. A
    // practice attempt's own routes, and the practice entry, sit a practice
    // (ADR-122, ADR-142 §4).
    const refusal = sitRefusal(req, scope.evaluation, false, practice);
    if (refusal === null) return scope;
    if (refusal === "ip") reply.code(403).send({ error: "ip_not_allowed" });
    else notFound(reply);
    return null;
  }
  const own = async (req: FastifyRequest, reply: FastifyReply, p: { id: string }) => {
    const scope = await ownAttempt(app, req, reply, p.id);
    return sitting(req, reply, scope, scope?.attempt.afterDue === true);
  };
  /** The routes a `seb` session may call: sitting its evaluation, nothing else. */
  const sit = { preHandler: requireSession, config: SITTING };
  const staffEvaluation = (req: FastifyRequest, reply: FastifyReply, p: { id: string }) =>
    loadEvaluation(app, req, reply, p.id);
  const staffEvaluationAttempt = loadEvaluationAttempt(app);
  const reopenableAttempt = withCourseRole(app, staffEvaluationAttempt, (s) => s.courseId, (s) =>
    service.reopenRole(s.evaluation, s.attempt.state),
  );

  // =========================================================================
  // Student side
  // =========================================================================

  // The student's home, `GET /app/api/student/home`, is the `activity`
  // module's since M3-09a: it lists every kind of activity.

  /**
   * F-LIVE-01, ADR-076. Entering is not starting: a participant with no
   * attempt on a running evaluation is answered `ready` and nothing is
   * written (no row, no presence, no lobby event). A `seb` or `kiosk`
   * session begins directly, its pairing being the explicit act. Idempotent.
   */
  const entry = (explicit: boolean) =>
    student(
      {
        params: IdParam,
        body: AttemptStartBody,
        optionalBody: true,
        load: async (req, reply, p) =>
          sitting(req, reply, await reachableEvaluation(app, req, reply, p.id), false),
      },
      async ({ req, reply, now, scope }) => {
        const participant = await service.participantOf(app.db, scope.evaluation, callerOf(req).id);
        // A CLAIMED roster seat is the whole admission, staff or not: a teacher
        // who joined their own classroom walks the real flow (ADR-018), and a
        // teacher who did not holds no seat and gets the 404 a stranger gets.
        if (!participant) return notFound(reply);
        const result = await service.enterEvaluation(app.db, {
          evaluation: scope.evaluation,
          participant,
          now,
          // The explicit Start, or a trusted client whose pairing was the act.
          start: explicit || confined(req.auth),
        });
        if (result.kind !== "ready") {
          events.lobbyChanged(
            scope.evaluation.id,
            presence.count(scope.evaluation.id),
            await service.enrolledCount(app.db, scope.evaluation),
          );
        }
        // The answer is the view and nothing else: the attempt row (seed,
        // drawn values) never leaves the service (invariant 4).
        const { attempt: _row, ...answer } = result;
        return answer satisfies AttemptEntry;
      },
    );
  app.post("/app/api/evaluations/:id/attempt", sit, entry(false));
  /** ADR-076: the explicit Start of the ready screen. Same loader, same guards. */
  app.post("/app/api/evaluations/:id/attempt/start", sit, entry(true));

  /**
   * F-EVAL-15 (ADR-025): another attempt on an exercise that allows several.
   * The rule is the server's (`retakeRefusal`); a refusal is `409
   * retake_refused` with its reason. A success answers what entering does,
   * on the NEW attempt, so the player opens on it directly.
   *
   * ADR-091: `{ scope: "to_review" }` asks only the questions to review and
   * carries the acquired ones over; `409 retake_refused` (`scope_all`, `nothing_to_review`) when the
   * teacher kept every question or nothing is left to review. No body is
   * `all`, as before.
   */
  app.post(
    "/app/api/evaluations/:id/retake",
    { preHandler: requireSession },
    student(
      {
        params: IdParam,
        body: RetakeBody,
        optionalBody: true,
        load: async (req, reply, p) =>
          sitting(req, reply, await reachableEvaluation(app, req, reply, p.id), false),
      },
      async ({ req, reply, now, scope, body }) => {
        const participant = await service.participantOf(app.db, scope.evaluation, callerOf(req).id);
        if (!participant) return notFound(reply);
        const attempt = await service.retakeAttempt(app.db, {
          evaluation: scope.evaluation,
          participant,
          scope: body.scope,
          now,
        });
        await trace(req, "attempt.retake", "attempt", attempt.id, {
          evaluationId: scope.evaluation.id,
          attemptNumber: attempt.attemptNumber,
          scope: body.scope,
          acquired: attempt.acquiredItemIds.length,
        });
        return service.attemptOrLobbyView(app.db, scope.evaluation, attempt, now, participant);
      },
    ),
  );

  /**
   * ADR-122: practice after the due date. `…/practice` writes nothing: it
   * resumes the student's unfinished practice attempt or answers the ready
   * screen of a new one (its conditions, no content); `…/practice/start`
   * starts a new one — `409 practice_refused` with its reason where the rule
   * refuses, `429 rate_limited` within a minute of the previous one. The same
   * loader as the entry: a claimed seat, the network allowlist — not an
   * exam's, whose practice is not its sitting (ADR-142 §4).
   */
  const practiceScope = async (req: FastifyRequest, reply: FastifyReply, p: { id: string }) => {
    const scope = sitting(req, reply, await reachableEvaluation(app, req, reply, p.id), true);
    if (!scope) return null;
    // A CLAIMED roster seat, as for the entry; anyone else gets its 404.
    const participant = await service.participantOf(app.db, scope.evaluation, callerOf(req).id);
    if (!participant) {
      await notFound(reply);
      return null;
    }
    return { evaluation: scope.evaluation, archived: scope.archived, participant };
  };
  const practiceRoute = { params: IdParam, body: AttemptStartBody, optionalBody: true as const, load: practiceScope };
  // Not `SITTING`: a confined session (`seb`, `kiosk`) never practises —
  // an exercise asking for a trusted client is hidden after its due date,
  // and an exam's practice is sat from the portal (ADR-142 §4).
  app.post(
    "/app/api/evaluations/:id/practice",
    { preHandler: requireSession },
    student(practiceRoute, async ({ now, scope }) =>
      (await service.practiceEntry(app.db, { ...scope, now })) satisfies AttemptEntry,
    ),
  );
  app.post(
    "/app/api/evaluations/:id/practice/start",
    { preHandler: requireSession },
    student(practiceRoute, async ({ req, now, scope }) => {
      const { row, created } = await service.startPractice(app.db, { ...scope, now });
      if (created) {
        await trace(req, "attempt.practice", "attempt", row.id, {
          evaluationId: scope.evaluation.id,
          attemptNumber: row.attemptNumber,
        });
      }
      const view = await service.attemptView(app.db, scope.evaluation, row, now, scope.participant);
      return { kind: "attempt", view } satisfies AttemptEntry;
    }),
  );

  /**
   * ADR-018: a teacher throws away their OWN staff test attempt.
   *
   * `POST /evaluations/:id/attempt` is idempotent per participant, so
   * without this a teacher tests a quiz exactly once and then has no way
   * back into the flow. Three things make it safe, and the service loads all
   * three rather than checking them afterwards (invariant 6): the caller is
   * staff of the course (the guard), the seat they hold in the classroom is
   * a STAFF seat, and the attempt deleted is keyed on their own user id. A
   * student's attempt is therefore unreachable from here, at any state, and
   * the `410 attempt_closed` gate does not apply: this is not a write into
   * somebody's exam, it is a teacher erasing their own rehearsal.
   */
  app.delete(
    "/app/api/evaluations/:id/attempt",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffEvaluation }, async ({ req, scope }) => {
      const result = await service.resetOwnStaffAttempt(app.db, scope.evaluation, callerOf(req).id);
      if (result.deleted) {
        await trace(req, "attempt.staff_reset", "evaluation", scope.evaluation.id, {
          attemptId: result.attemptId,
        });
      }
      return { deleted: result.deleted } satisfies ResetAttemptResponse;
    }),
  );

  /**
   * F-LIVE-06: the whole state back, answers and position included — but
   * only once the evaluation has started. Before that it answers the LOBBY,
   * exactly as `POST /evaluations/:id/attempt` does: an attempt id is not a
   * key to the questions (see `attemptOrLobbyView`).
   */
  app.get(
    "/app/api/attempts/:id",
    sit,
    student({ params: IdParam, load: own }, async ({ req, now, scope }) => {
      // A sign of life only counts while the attempt is live: a submitted
      // student refreshing this page must not show up as online on the grid.
      // Nor does somebody acting as the student (ADR-034).
      if (!delegated(req.auth) && service.isOpen(scope.evaluation, scope.attempt, now)) {
        await service.markPresent(app.db, scope.attempt.id, now);
      }
      return service.attemptOrLobbyView(app.db, scope.evaluation, scope.attempt, now);
    }),
  );

  /** §4.7 — the autosave. One statement, three 410 reasons, always `serverNow`. */
  app.put(
    "/app/api/attempts/:id/answers/:itemId",
    sit,
    student({ params: AnswerParam, body: AutosaveRequest, load: own }, ({ now, params, body, scope }) =>
      service.saveAnswer(app.db, {
        evaluation: scope.evaluation,
        attempt: scope.attempt,
        itemId: params.itemId,
        payload: body.payload,
        revision: body.revision,
        coordinates: body.coordinates,
        now,
      }),
    ),
  );

  /**
   * ADR-124 §3: check one question of an exercise — the autosave's body,
   * written first, then the verdict (at once, or `pending` for a runner or
   * an essay), the key and the explanation. The question is locked for the
   * rest of the attempt. `409 not_checkable` off an exercise, `409
   * item_checked` a second time, `422 nothing_to_check` on an empty one, and
   * the `410` of every write.
   */
  app.post(
    "/app/api/attempts/:id/answers/:itemId/check",
    sit,
    student({ params: AnswerParam, body: CheckRequest, load: own }, async ({ now, params, body, scope }) =>
      (await service.checkItem(app, {
        evaluation: scope.evaluation,
        attempt: scope.attempt,
        itemId: params.itemId,
        payload: body.payload,
        revision: body.revision,
        coordinates: body.coordinates,
        now,
      })) satisfies CheckResponse,
    ),
  );

  /** F-LIVE-08: validate — "Validate and continue", crossing a checkpoint. */
  app.post(
    "/app/api/attempts/:id/answers/:itemId/done",
    sit,
    student(
      { params: AnswerParam, body: MarkDoneBody, load: own },
      async ({ now, params, body, scope }) => {
        const result = await service.markDone(app.db, {
          evaluation: scope.evaluation,
          attempt: scope.attempt,
          itemId: params.itemId,
          done: body.done,
          now,
        });
        return { ...result, serverNow: iso(now) };
      },
    ),
  );

  /** Issue #89: "I won't answer this question", or taking it back. */
  app.post(
    "/app/api/attempts/:id/answers/:itemId/skip",
    sit,
    student(
      { params: AnswerParam, body: SkipBody, load: own },
      async ({ now, params, body, scope }) => {
        const result = await service.setSkipped(app.db, {
          evaluation: scope.evaluation,
          attempt: scope.attempt,
          itemId: params.itemId,
          skipped: body.skipped,
          now,
        });
        return { ...result, serverNow: iso(now) } satisfies SkipResponse;
      },
    ),
  );

  /** Issue #89: the review flag. Staff see it on the grid; nobody else does. */
  app.post(
    "/app/api/attempts/:id/answers/:itemId/flag",
    sit,
    student(
      { params: AnswerParam, body: FlagBody, load: own },
      async ({ now, params, body, scope }) => {
        const result = await service.setFlagged(app.db, {
          evaluation: scope.evaluation,
          attempt: scope.attempt,
          itemId: params.itemId,
          flagged: body.flagged,
          now,
        });
        return { ...result, serverNow: iso(now) } satisfies FlagResponse;
      },
    ),
  );

  /**
   * F-LIVE-06, ADR-039: the question on screen, or none. The bookmark of a
   * reload and the dwell of the statistics, both on the server's clock; a
   * delegated session (ADR-034) moves the bookmark only.
   */
  app.post(
    "/app/api/attempts/:id/position",
    // `{ itemId }`: a uuid or null.
    { ...sit, bodyLimit: 1024 },
    student(
      { params: IdParam, body: PositionBody, load: own },
      async ({ req, reply, now, body, scope }) => {
        service.assertOpen(scope.evaluation, scope.attempt, now);
        await service.reportShown(app.db, {
          evaluation: scope.evaluation,
          attempt: scope.attempt,
          itemId: body.itemId,
          now,
          track: !delegated(req.auth),
        });
        return reply.code(204).send();
      },
    ),
  );

  /**
   * F-LIVE-10. On a kiosk station, only with an attestation under two
   * minutes old (ADR-051 §6, the session hook's `423 kiosk_attestation_stale`).
   */
  app.post(
    "/app/api/attempts/:id/submit",
    { ...sit, config: { ...SITTING, freshAttestation: true } },
    student({ params: IdParam, body: SubmitBody, load: own }, async ({ now, scope }) => {
      // An exercise with retakes grades the attempt this request finished.
      const row = await service.submitAttempt(app.db, scope.evaluation, scope.attempt, now, app);
      return {
        state: row.state,
        submittedAt: iso(row.submittedAt ?? now),
        serverNow: iso(now),
      } satisfies SubmitResponse;
    }),
  );

  /** F-EVAL-13: the journal. Bounded, never blocking, never a 4xx storm. */
  app.post(
    "/app/api/attempts/:id/events",
    // A journal entry is a few dozen bytes (`AttemptEventBody`).
    { ...sit, bodyLimit: 4096 },
    student(
      { params: IdParam, body: AttemptEventBody, load: own },
      async ({ req, reply, now, body, scope }) => {
        // The journal follows the attempt: once it is over, it stops growing.
        service.assertOpen(scope.evaluation, scope.attempt, now);
        // ADR-088: an integrity event the evaluation, the session or the
        // attempt (a practice one, ADR-122) does not keep is answered like a
        // stored one, and dropped.
        if (isIntegrityEventKind(body.kind) && !service.storesIntegrityEvent(scope.evaluation, req.auth, scope.attempt)) {
          return reply.code(204).send();
        }
        const since = new Date(now.getTime() - 60_000);
        // A paste's flag is the server's, from its own journal (ADR-088 §4).
        if (body.kind === "paste") {
          await service.recordPaste(app.db, scope.attempt.id, body.details.length, now, since);
          return reply.code(204).send();
        }
        const used = await service.countRecentEvents(app.db, scope.attempt.id, body.kind, since);
        if (used >= EVENTS_PER_MINUTE) {
          return rateLimited(reply, 60);
        }
        await service.logAttemptEvent(
          app.db,
          scope.attempt.id,
          body.kind,
          "details" in body ? body.details : null,
          now,
        );
        // A reconnection is also a sign of life for the dashboard.
        if (body.kind === "reconnect" && !delegated(req.auth)) {
          await service.markPresent(app.db, scope.attempt.id, now);
        }
        return reply.code(204).send();
      },
    ),
  );

  /**
   * The student's Run button. With `RUNNER_MODE=stub` — every development
   * machine and CI runner — this answers `503 runner_unavailable`, which is a
   * configuration and not a failure (decision D14).
   */
  app.post(
    "/app/api/attempts/:id/run",
    sit,
    student({ params: IdParam, body: RunBody, load: own }, async ({ reply, now, body, scope }) => {
      const outcome = await service.runVisibleCases(app.db, {
        runner: app.runner,
        runsPerEvaluation: opts.config.RUNNER_RUNS_PER_EVALUATION,
        evaluation: scope.evaluation,
        attempt: scope.attempt,
        itemId: body.itemId,
        regions: body.regions,
        stdin: body.stdin,
        args: body.args,
        compileOnly: body.compileOnly,
        now,
      });
      // 202: the authoritative delivery is the `runner.result` SSE frame; the
      // body repeats it so a client without a stream still works. A FRESH
      // literal, not `outcome` itself: only a literal gets the excess-property
      // check, so a field added to the service's return type cannot leak onto
      // the wire without this line being edited too.
      return reply
        .code(202)
        .send({ requestId: outcome.requestId, result: outcome.result } satisfies RunAccepted);
    }),
  );

  /**
   * The student's Simulate button (ADR-019). Generic: any question type that
   * implements `interactiveRequest` gets this route, and the outcome comes
   * back for the client half of that type to read, reduced by the type
   * (ADR-019 §6).
   *
   * `200` and not `202`: there is no SSE frame behind it, so the response is
   * the delivery. With `RUNNER_MODE=stub` it answers `503
   * runner_unavailable`, which is a configuration and not a failure
   * (decision D14).
   */
  app.post(
    "/app/api/attempts/:id/simulate",
    sit,
    student({ params: IdParam, body: SimulateBody, load: own }, async ({ reply, now, body, scope }) => {
      const outcome = await service.simulateAnswer(app.db, {
        runner: app.runner,
        runsPerEvaluation: opts.config.RUNNER_RUNS_PER_EVALUATION,
        evaluation: scope.evaluation,
        attempt: scope.attempt,
        itemId: body.itemId,
        answer: body.answer,
        now,
      });
      return reply.code(200).send(outcome satisfies InteractiveOutcome);
    }),
  );

  /**
   * ADR-144 §7, F-LIVE-15: a document the evaluation of the caller's own
   * attempt provides, through the library's student view — the one exit
   * (invariant 4), which applies the read rule. Every refusal is the 404 of
   * a missing document: not the caller's attempt (`own`, a superseded one
   * included), a confined session of another evaluation (`sitting`), the
   * rule false (the lobby, a pause, a closed or expired attempt, an exam's
   * blank practice), a document not selected or of another course, or the
   * other kind's route. Nothing is audited, no attempt event written.
   */
  const provided = async (
    reply: FastifyReply,
    scope: NonNullable<Awaited<ReturnType<typeof own>>>,
    documentId: string,
    kind: "pdf" | "markdown",
    now: Date,
  ) => {
    const document = await library.providedDocument(app.db, scope, documentId, now);
    if (document?.kind === kind) return document;
    notFound(reply);
    return null;
  };

  /** A PDF's bytes, with `Range`, inert (`sendRanged`). */
  app.get(
    "/app/api/attempts/:id/documents/:documentId/file",
    sit,
    student({ params: AttemptDocumentParam, load: own }, async ({ req, reply, now, params, scope }) => {
      const document = await provided(reply, scope, params.documentId, "pdf", now);
      if (!document) return reply;
      return sendRanged(req, reply, await library.providedFile(opts.config.ASSETS_DIR, document));
    }),
  );

  /** A Markdown document as rendered at upload. */
  app.get(
    "/app/api/attempts/:id/documents/:documentId/html",
    sit,
    student({ params: AttemptDocumentParam, load: own }, async ({ reply, now, params, scope }) => {
      const document = await provided(reply, scope, params.documentId, "markdown", now);
      if (!document) return reply;
      return library.providedHtml(document) satisfies DocumentHtml;
    }),
  );

  // =========================================================================
  // Teacher side
  // =========================================================================

  app.get(
    "/app/api/evaluations/:id/dashboard",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, query: DashboardQuery, load: staffEvaluation }, async ({ req, now, query, scope }) =>
      service.dashboardView(app.db, scope.evaluation, {
        now,
        includeAnswers: query.includeAnswers,
        includeResults: query.results,
        caller: callerOf(req),
      }),
    ),
  );

  /** One transition per route, so the audit log reads like the event it is. */
  function control(
    path: string,
    action: AuditAction,
    move: (
      evaluation: evaluationService.EvaluationRecord,
      now: Date,
    ) => Promise<evaluationService.EvaluationRecord>,
    to: "running" | "paused" | "closed",
  ) {
    app.post(
      `/app/api/evaluations/:id/${path}`,
      { preHandler: requireTeacher },
      teacher(
        {
          params: IdParam,
          // Only `start` has a body, and it is validated, not read.
          ...(path === "start" ? { body: StartBody, optionalBody: true } : {}),
          load: staffEvaluation,
        },
        async ({ req, now, scope }) => {
          // The legality of the move is the evaluation module's table; the
          // side effects on the attempts are this module's.
          evaluationService.guardTransition(scope.evaluation, to, {
            items: await evaluationService.itemRows(app.db, scope.evaluation.id),
            attemptCount: await evaluationService.attemptCount(app.db, scope.evaluation.id),
            now,
          });
          const row = await move(scope.evaluation, now);
          await trace(req, action, "evaluation", row.id, { from: scope.evaluation.state, to });
          return evaluationService.toEvaluation(row);
        },
      ),
    );
  }

  control("start", "evaluation.start", (e, now) => service.startEvaluation(app.db, e, now), "running");
  control("pause", "evaluation.pause", (e, now) => service.pauseEvaluation(app.db, e, now), "paused");
  control("resume", "evaluation.resume", (e, now) => service.resumeEvaluation(app.db, e, now), "running");
  control("close", "evaluation.close", (e, now) => service.closeEvaluation(app.db, e, now, "teacher", app), "closed");

  /** F-LIVE-11/12. */
  app.post(
    "/app/api/evaluations/:id/extend",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: ExtendBody, load: staffEvaluation },
      async ({ req, reply, now, body, scope }) => {
        if ("until" in body) {
          // ADR-086 amendment 2026-11-19: the class's end, to a chosen instant.
          const until = new Date(body.until);
          const moved = await service.extendUntil(app.db, scope.evaluation, until, now);
          await trace(req, "evaluation.extend", "evaluation", scope.evaluation.id, {
            until: until.toISOString(),
            previousClosesAt: iso(moved.previousClosesAt),
            seconds: moved.seconds,
            scope: "all",
            updated: moved.updated,
          });
          return { updated: moved.updated, serverNow: iso(now) } satisfies ExtendResponse;
        }
        if (body.scope === "attempt") {
          const target = await staffAttempt(app, req, reply, { evaluationId: scope.evaluation.id, attemptId: body.attemptId! });
          if (!target) return reply;
        }
        const updated = await service.extendTime(
          app.db,
          scope.evaluation,
          {
            minutes: body.minutes,
            attemptId: body.scope === "attempt" ? body.attemptId : undefined,
          },
          now,
        );
        await trace(req, "evaluation.extend", "evaluation", scope.evaluation.id, {
          minutes: body.minutes,
          scope: body.scope,
          attemptId: body.attemptId ?? null,
          updated,
        });
        return { updated, serverNow: iso(now) } satisfies ExtendResponse;
      },
    ),
  );

  /**
   * F-DASH-05: one student's paper, opened from the dashboard or fetched by
   * its grid's hover; audited once per opening (#875, `attempt.read`).
   */
  app.get(
    "/app/api/evaluations/:id/attempts/:attemptId",
    { preHandler: requireTeacher },
    teacher({ params: AttemptParam, load: staffEvaluationAttempt }, async ({ req, now, scope }) => {
      const view = await service.attemptInspect(app.db, scope.evaluation, scope.attempt, now);
      await traceRead(req, "attempt.read", "attempt", scope.attempt.id, {
        evaluationId: scope.evaluation.id,
        view: "live",
      });
      return view;
    }),
  );

  /** ADR-088 §7: every attempt's integrity incidents, in time order. */
  app.get(
    "/app/api/evaluations/:id/incidents",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffEvaluation }, ({ now, scope }) =>
      service.evaluationIncidents(app.db, scope.evaluation, now),
    ),
  );

  /**
   * F-DASH-07: one question for the whole class. The evaluation is loaded
   * through the staff predicate first; an item that is not one of its own
   * answers the same 404 as a missing one.
   */
  app.get(
    "/app/api/evaluations/:id/items/:itemId/answers",
    { preHandler: requireTeacher },
    teacher({ params: ItemParam, load: staffEvaluation }, async ({ reply, now, params, scope }) => {
      const view = await service.itemAnswers(app.db, scope.evaluation, params.itemId, now);
      return view ?? notFound(reply);
    }),
  );

  /** Closing ONE student (F-LIVE-11) — the grid keeps running for everybody else. */
  app.post(
    "/app/api/evaluations/:id/attempts/:attemptId/close",
    { preHandler: requireTeacher },
    teacher({ params: AttemptParam, load: staffEvaluationAttempt }, async ({ req, now, scope }) => {
      const row = await service.closeAttempt(app.db, scope.evaluation, scope.attempt, now, app);
      await trace(req, "attempt.close", "attempt", row.id, { evaluationId: scope.evaluation.id });
      return { state: row.state, serverNow: iso(now) };
    }),
  );

  /**
   * …and giving it back, with the deadline recomputed from the original
   * start. Once the policy has shown the student the key, it is the course
   * owner's (`reopenRole`, ADR-068 §3, audit L9): an assistant gets `403
   * owner_required` from the loader, and the owner's reopening is audited
   * with its derogation.
   */
  app.post(
    "/app/api/evaluations/:id/attempts/:attemptId/reopen",
    { preHandler: requireTeacher },
    teacher({ params: AttemptParam, load: reopenableAttempt }, async ({ req, now, scope }) => {
      const { row, derogation } = await service.reopenAttempt(app.db, scope.evaluation, scope.attempt, now);
      await trace(req, "attempt.reopen", "attempt", row.id, {
        evaluationId: scope.evaluation.id,
        ...(derogation ? { derogation } : {}),
      });
      return {
        state: row.state,
        deadlineAt: row.deadlineAt === null ? null : iso(row.deadlineAt),
        serverNow: iso(now),
      };
    }),
  );
}
