/**
 * HTTP surface of the `evaluation` module (PLAN-MVP §4.3).
 *
 * Authoring only. The operational transitions (start, pause, resume, close,
 * extend) are `live` routes, because what they really move is the attempts;
 * `POST /state` here covers `draft`, `scheduled` and `lobby`.
 *
 * Every body is parsed by a schema from `@quiz/contracts` (invariant 7),
 * every entity is loaded by a guard that answers 404 (invariant 6), and every
 * write is audited (invariant 9).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";

import {
  EvaluationAfterDueBody,
  EvaluationCreate,
  EvaluationDelete,
  EvaluationDocumentRecord,
  EvaluationDuplicate,
  EvaluationMakeup,
  EvaluationPatch,
  EvaluationStateBody,
  HandoutRecord,
  IdParam,
  ItemParam,
  ItemPatch,
  ItemsAdd,
  ItemsOrder,
  PaperPdfQuery,
  PaperVariantQuery,
  PaperVariantsBody,
  TemplateCreate,
  TemplateInstantiate,
  TemplateNew,
  TemplatePatch,
  TemplatePull,
  UpdateVersions,
  type EvaluationDetail,
  type MakeupCandidates,
  type TemplateDetail,
  type TemplateInstance,
  type TemplatePullResult,
} from "@quiz/contracts";
import type { Document } from "@quiz/docexport";
import { type Audience, audienceAllowedFor, requestedAudience, type Locale } from "@quiz/domain";

import type { AppConfig } from "../../config.js";
import { actorOf, tracer, type AuditAction } from "../../audit.js";
import { EXPORT_FORMATS, sendExport, type ExportFormat } from "../../documents/files.js";
import { hasKey } from "../pool/config.js";
import { exampleConfig } from "../pool/service.js";
import {
  accessibleCourse,
  callerOf,
  findAccessibleClassroom,
  loadEvaluation,
  loadTemplate,
  requireCourseRole,
  teacherGuard,
} from "../guards.js";
import * as gradebook from "../gradebook/service.js";
import { notFound, readerLang, readerLocale, sendFailure, teacherRoute } from "../http.js";
import * as live from "../live/service.js";
import {
  basenameOf,
  everyVariant,
  evaluationDocument,
  evaluationDocumentTree,
  handout,
  handoutTree,
  type Found,
} from "./document.js";
import { evaluationChanged, priorTopics } from "./events.js";
import { resolveAudiencesWith } from "../realtime/bus.js";
import * as service from "./service.js";
import * as templates from "./templates.js";

export async function evaluationPlugin(app: FastifyInstance, opts: { config: AppConfig }) {
  const requireTeacher = teacherGuard(app);
  // ADR-152: where the listing of a partial evaluation is hinted — its course's staff and its audience, never its classroom.
  resolveAudiencesWith((evaluation) => service.audienceTopics(app.db, evaluation));
  /** ADR-051 §2: whether an exam may be switched to kiosk stations. */
  const kioskAvailable = opts.config.KIOSK_ATTESTATION !== "off";

  /**
   * A template gone between the loader and the write is exactly the loader's
   * 404 (invariant 6), not an error envelope with a message.
   */
  function arms(reply: FastifyReply, error: unknown): FastifyReply | null {
    return error instanceof templates.TemplateGone ? notFound(reply) : null;
  }

  const teacher = teacherRoute(app, arms);

  /** The audit entry every write of this module leaves behind. */
  const trace = tracer(app);

  const detail = async (
    req: FastifyRequest,
    row: service.EvaluationRecord,
    courseId: string,
  ): Promise<EvaluationDetail> =>
    service.evaluationDetail(
      app.db,
      row,
      callerOf(req),
      // The lobby ring's denominator, a rule of the `live` module (#152).
      await live.enrolledCount(app.db, row),
      courseId,
      readerLang(req),
    );

  // A question kept after an opinion poll has no key: polls only. Shared by
  // evaluations and templates, like `service.defaultPoints` (F-EVAL-02). A
  // parameterized question's structure is its example instance's (ADR-056).
  const keyed = (type: string, version: service.JoinedItem["version"]) =>
    hasKey(type, exampleConfig(type, version));

  // The loaders of invariant 6, each answering its own 404.
  const staffClassroom = async (req: FastifyRequest, reply: FastifyReply, p: { id: string }) => {
    const scope = await findAccessibleClassroom(app.db, callerOf(req), p.id);
    if (scope) return scope;
    await notFound(reply);
    return null;
  };
  const staffEvaluation = (req: FastifyRequest, reply: FastifyReply, p: { id: string }) =>
    loadEvaluation(app, req, reply, p.id);
  /**
   * The delete's loader (ADR-068 §3, amended 2026-10-10): the role it needs
   * depends on the evaluation's state — an owner's once a student attempt, a
   * release or a published correction exists (`evaluationDeletionRole`) —
   * and is checked before the body, so an assistant naming the wrong title
   * is still `403 owner_required`, never `409 confirm_mismatch`. The caller's
   * role travels on, for the delete to decide again under the row's lock.
   * Before the role, students' work (ADR-141): no role deletes an exam or an
   * exercise a student started or that was released, so an assistant learns
   * the `409 holds_student_work` an owner would get, not a 403.
   */
  const deletableEvaluation = async (req: FastifyRequest, reply: FastifyReply, p: { id: string }) => {
    const scope = await staffEvaluation(req, reply, p);
    if (!scope) return null;
    const refusal = await service.studentWorkRefusal(app.db, scope.evaluation.id);
    if (refusal) {
      sendFailure(reply, refusal, app.clock.now());
      return null;
    }
    const needed = await service.deletionRole(app.db, scope.evaluation);
    const role = await requireCourseRole(app, req, reply, scope.classroom.courseId, needed);
    return role && { ...scope, role };
  };

  /**
   * One write of the evaluation's content (B-09): what is legal depends on
   * whether an attempt exists, so the count is read first and handed to the
   * service; then the audit entry and the SSE refresh, in that order. The
   * refresh reaches who listed it before the write and who lists the row
   * the write left (`rowOf`, the patch's: its audience may have moved,
   * ADR-152).
   */
  async function contentWrite<T>(
    req: FastifyRequest,
    evaluation: service.EvaluationRecord,
    action: AuditAction,
    payload: unknown,
    write: (ctx: { attemptCount: number }) => Promise<T>,
    rowOf: (result: T) => service.EvaluationRecord = () => evaluation,
  ): Promise<T> {
    const attemptCount = await service.attemptCount(app.db, evaluation.id);
    const before = await priorTopics(app.db, evaluation);
    const result = await write({ attemptCount });
    await trace(req, action, "evaluation", evaluation.id, payload);
    evaluationChanged(rowOf(result), before);
    return result;
  }

  /**
   * A copy of `source` into `room` (a duplicate, a make-up): the copy, its
   * audit entries — the audience it is sat by when partial (ADR-152) —, its
   * gradebook column's settings carried (ADR-131 §13), its hint.
   */
  async function copyInto(
    req: FastifyRequest,
    now: Date,
    from: { evaluation: service.EvaluationRecord; classroom: { courseId: string } },
    room: { id: string; courseId: string; archivedAt: Date | null },
    title: string,
    makeup?: { audience: Audience; of: string },
  ): Promise<service.EvaluationRecord> {
    const { row, audience } = await service.copyWithAudience(app.db, from.evaluation, {
      home: { classroomId: room.id },
      title,
      createdBy: callerOf(req).id,
      ...(makeup ? { makeup } : {}),
    });
    await trace(req, makeup ? "evaluation.makeup" : "evaluation.duplicate", "evaluation", row.id, { from: from.evaluation.id });
    if (audience !== null) await trace(req, "evaluation.audience", "evaluation", row.id, { before: null, after: audience });
    await carryColumn(req, now, from.evaluation.id, from.classroom.courseId, { room, courseId: room.courseId, activityId: row.id });
    evaluationChanged(row);
    return row;
  }

  /**
   * A copy's gradebook column settings, carried from its source `fromId` of
   * course `fromCourseId` (ADR-131 §13, §15) — a duplicate's, an instance's,
   * a template saved — by the `gradebook` module, which owns them: from
   * here, not from this module's service, which the gradebook reaches
   * through `activity`. Not in the copy's transaction: should this fail (a
   * component deleted or the classroom archived meanwhile), the request
   * answers that failure while the copy stands, valid, and reads its mode's
   * defaults. `to.room` is the copy's classroom, null for a template; an
   * archived classroom's gradebook is read-only, so nothing is carried there.
   */
  async function carryColumn(
    req: FastifyRequest,
    now: Date,
    fromId: string,
    fromCourseId: string,
    to: { room: { id: string; archivedAt: Date | null } | null; courseId: string; activityId: string },
  ): Promise<void> {
    if (to.room !== null && to.room.archivedAt !== null) return;
    await gradebook.copyColumnSettings(
      app.db,
      fromId,
      fromCourseId,
      { room: to.room, course: { id: to.courseId }, activityId: to.activityId },
      { actor: actorOf(req), userId: callerOf(req).id, now },
    );
  }

  /** The audit payload of a patch: the fields sent, and the mode when it changes (ADR-092). */
  const auditPatch = (before: service.EvaluationRecord, body: { mode?: string | undefined }) => ({
    fields: Object.keys(body),
    ...(body.mode !== undefined && body.mode !== before.mode ? { mode: { from: before.mode, to: body.mode } } : {}),
  });

  // --- Collection --------------------------------------------------------

  app.get(
    "/app/api/classrooms/:id/evaluations",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffClassroom }, ({ scope }) =>
      service.listEvaluations(app.db, scope.room.id),
    ),
  );

  app.post(
    "/app/api/classrooms/:id/evaluations",
    // Its own hint (`evaluationChanged`): a partial audience is never told to the classroom (ADR-152, N-SEC-20).
    { preHandler: requireTeacher, config: { ownHints: true } },
    teacher(
      { params: IdParam, body: EvaluationCreate, load: staffClassroom },
      async ({ req, reply, body, scope }) => {
        const row = await service.createEvaluation(app.db, {
          classroomId: scope.room.id,
          title: body.title,
          mode: body.mode,
          preset: body.preset,
          allowDrill: body.allowDrill,
          audience: body.audience,
          createdBy: callerOf(req).id,
        });
        await trace(req, "evaluation.create", "evaluation", row.id, {
          title: row.title,
          mode: row.mode,
        });
        // The lines the writer validated and wrote (ADR-152), never read back.
        const audience = requestedAudience(body.audience ?? []);
        if (audience !== null) await trace(req, "evaluation.audience", "evaluation", row.id, { before: null, after: [...audience].sort() });
        evaluationChanged(row);
        return reply.code(201).send(service.toEvaluation(row));
      },
    ),
  );

  // --- One evaluation ----------------------------------------------------

  app.get(
    "/app/api/evaluations/:id",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffEvaluation }, ({ req, scope }) =>
      detail(req, scope.evaluation, scope.classroom.courseId),
    ),
  );

  /**
   * The evaluation's two documents (ADR-121 step 3, ADR-125), each as
   * Markdown, as a PDF or as its record: the staff "statement with key" and
   * the hand-out (student views in the paper's order), both worded in the
   * reader's language. Staff only, like the answers export; `409 not_printable {
   * reason, types }` for an evaluation that does not print. `?variant=` names
   * the paper variant (ADR-148), 1 by default, `422 variant_unknown` beyond
   * the count; a PDF may take `all`, every variant on its own pages.
   */
  interface Served<R> {
    /** The file's stem, before a variant's letter. */
    stem: string;
    build: (evaluation: service.EvaluationRecord, now: Date, variant: number) => Promise<Found<R>>;
    tree: (found: Found<R>, lang: Locale) => Document;
    schema: z.ZodType<R>;
  }
  const documents = {
    document: {
      stem: "key",
      build: (evaluation, now, variant) => evaluationDocument(app.db, evaluation, { now, variant }),
      tree: evaluationDocumentTree,
      schema: EvaluationDocumentRecord,
    } satisfies Served<EvaluationDocumentRecord>,
    handout: {
      stem: "handout",
      build: (evaluation, now, variant) => handout(app.db, evaluation, { now, variant }),
      tree: handoutTree,
      schema: HandoutRecord,
    } satisfies Served<HandoutRecord>,
  };
  async function serveDocument<R>(
    served: Served<R>,
    { reply, evaluation, now, format, lang, variant }: { reply: FastifyReply; evaluation: service.EvaluationRecord; now: Date; format: ExportFormat; lang: Locale; variant: number | "all" },
  ) {
    const count = variant === "all" ? await service.paperVariantCount(app.db, evaluation.id) : 1;
    if (variant !== "all" || count === 1) {
      const found = await served.build(evaluation, now, variant === "all" ? 1 : variant);
      return sendExport(reply, format, found, served.schema, () => served.tree(found, lang));
    }
    const founds: Found<R>[] = [];
    for (let number = 1; number <= count; number += 1) founds.push(await served.build(evaluation, now, number));
    const all = { record: founds[0]!.record, basename: basenameOf(evaluation, `${served.stem}-all`) };
    return sendExport(reply, "pdf", all, served.schema, () => everyVariant(founds.map((found) => served.tree(found, lang))));
  }
  const routeDocument = <R>(name: string, served: Served<R>) => {
    for (const format of EXPORT_FORMATS) {
      app.get(
        `/app/api/evaluations/:id/${name}.${format}`,
        { preHandler: requireTeacher },
        teacher(
          { params: IdParam, query: format === "pdf" ? PaperPdfQuery : PaperVariantQuery, load: staffEvaluation },
          ({ req, reply, now, query, scope }) =>
            serveDocument(served, { reply, evaluation: scope.evaluation, now, format, lang: readerLocale(req), variant: query.variant }),
        ),
      );
    }
  };
  routeDocument("document", documents.document);
  routeDocument("handout", documents.handout);

  /**
   * The paper's variants (ADR-148), from the export sheet: how many (`PUT`,
   * the missing made, the highest removed) and Redraw (`POST …/redraw`, every
   * seed drawn again, every stored value cleared). Any member of the course,
   * like the documents; Redraw and fewer refused once the evaluation opened
   * (`409 variants_locked`), and more than one where nothing varies
   * (`422 variants_identical`). Audited without a seed; the detail answers.
   */
  app.put(
    "/app/api/evaluations/:id/paper-variants",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: PaperVariantsBody, load: staffEvaluation },
      async ({ req, now, body, scope }) => {
        const { from, to } = await service.setPaperVariantCount(app.db, scope.evaluation, body.count, now);
        if (from !== to) await trace(req, "evaluation.paper_variants", "evaluation", scope.evaluation.id, { from, to });
        return detail(req, scope.evaluation, scope.classroom.courseId);
      },
    ),
  );

  app.post(
    "/app/api/evaluations/:id/paper-variants/redraw",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffEvaluation }, async ({ req, now, scope }) => {
      const count = await service.redrawPaperVariants(app.db, scope.evaluation, now);
      // Nothing printed yet, nothing drawn again: nothing to trace.
      if (count > 0) await trace(req, "evaluation.paper_redraw", "evaluation", scope.evaluation.id, { count });
      return detail(req, scope.evaluation, scope.classroom.courseId);
    }),
  );

  /** The pools the question picker offers: the course's own (F-EVAL-01). */
  app.get(
    "/app/api/evaluations/:id/pools",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffEvaluation }, ({ req, scope }) =>
      service.listCoursePools(app.db, { classroomId: scope.classroom.id }, callerOf(req)),
    ),
  );

  app.patch(
    "/app/api/evaluations/:id",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: EvaluationPatch, load: staffEvaluation },
      async ({ req, now, body, scope }) => {
        const { row, retakesWidened, audience } = await contentWrite(
          req,
          scope.evaluation,
          "evaluation.update",
          auditPatch(scope.evaluation, body),
          (ctx) =>
            // A transaction: a change of mode, or the settings of a run, lock
            // the row and decide on it (ADR-092; ADR-025 §2, amended 2026-11-27).
            app.db.transaction((tx) => service.applyEvaluationPatch(tx, scope.evaluation, body, { ...ctx, now, kioskAvailable })),
          (patched) => patched.row,
        );
        // ADR-025 §2 (amended 2026-11-27): a retake rule widened while
        // students sit the exercise has an entry of its own — the update's
        // `fields` say only that the settings moved.
        if (retakesWidened) await trace(req, "evaluation.retakes_widened", "evaluation", row.id, retakesWidened);
        // ADR-152: who may sit the exam changed — an entry of its own, like the retakes.
        if (audience) await trace(req, "evaluation.audience", "evaluation", row.id, audience);
        // ADR-092: a scheduled exam that becomes an exercise is announced as
        // the move to scheduled would have, once (the marker claims it);
        // `announceMove` itself keeps to a scheduled exercise.
        if (row.mode !== scope.evaluation.mode) {
          await service.announceMove(app.db, row, now);
        }
        return detail(req, row, scope.classroom.courseId);
      },
    ),
  );

  /**
   * ADR-122, ADR-142: "Practice after the due date", the one writer of
   * `settings.afterDue`. An exercise's or an exam's, editable at any state —
   * the close and the release included: it opens or hides the practice,
   * nothing a student already did moves. Any member of the course, like
   * "Allow drill". An exam's opens only under a policy that shows the key
   * (`422 practice_key_hidden`).
   */
  app.put(
    "/app/api/evaluations/:id/after-due",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: EvaluationAfterDueBody, load: staffEvaluation },
      async ({ req, now, body, scope }) => {
        const row = await service.setAfterDue(app.db, scope.evaluation, body.afterDue, now);
        await trace(req, "evaluation.after_due", "evaluation", row.id, { afterDue: body.afterDue });
        evaluationChanged(row);
        return detail(req, row, scope.classroom.courseId);
      },
    ),
  );

  app.delete(
    "/app/api/evaluations/:id",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: EvaluationDelete, optionalBody: true, load: deletableEvaluation },
      async ({ req, reply, body, scope }) => {
        // Naming the evaluation is the confirmation: a destructive action is
        // never one click away from a live grid.
        if (body.confirmTitle !== scope.evaluation.title) {
          return reply.code(409).send({ error: "confirm_mismatch" });
        }
        // ADR-152: who lists it, resolved while its audience still exists.
        const before = await priorTopics(app.db, scope.evaluation);
        await service.deleteEvaluation(app.db, scope.evaluation, scope.role);
        await trace(req, "evaluation.delete", "evaluation", scope.evaluation.id, {
          title: scope.evaluation.title,
        });
        evaluationChanged(scope.evaluation, before);
        return reply.code(204).send();
      },
    ),
  );

  app.post(
    "/app/api/evaluations/:id/duplicate",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: EvaluationDuplicate, load: staffEvaluation },
      async ({ req, reply, now, body, scope }) => {
        // A copy into another classroom is a write there: it goes through the
        // same predicate, so a teacher cannot seed a room they cannot reach.
        let room = scope.classroom;
        if (body.classroomId !== undefined && body.classroomId !== room.id) {
          const other = await findAccessibleClassroom(app.db, callerOf(req), body.classroomId);
          if (!other) return notFound(reply);
          room = other.room;
        }
        const row = await copyInto(req, now, scope, room, body.title);
        return reply.code(201).send(service.toEvaluation(row));
      },
    ),
  );

  // --- Make-ups (ADR-152) ---------------------------------------------------

  /** The make-up dialog's candidates: the source exam's students who did not hand it in, and the excused. */
  app.get(
    "/app/api/evaluations/:id/makeup/candidates",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffEvaluation }, async ({ scope }) => {
      if (!audienceAllowedFor(scope.evaluation.mode)) throw new service.EvaluationError("audience_exam_only");
      const answer: MakeupCandidates = { candidates: await service.makeupCandidates(app.db, scope.evaluation) };
      return answer;
    }),
  );

  /**
   * "Organise a make-up": a duplicate of the exam in its own classroom, sat
   * by the lines named, its gradebook column's settings carried so it never
   * silently counts nowhere (ADR-131 §13). Nothing is written to the source.
   */
  app.post(
    "/app/api/evaluations/:id/makeup",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: EvaluationMakeup, load: staffEvaluation },
      async ({ req, reply, now, body, scope }) => {
        if (!audienceAllowedFor(scope.evaluation.mode)) throw new service.EvaluationError("audience_exam_only");
        const makeup = { audience: requestedAudience(body.audience), of: scope.evaluation.id };
        const row = await copyInto(req, now, scope, scope.classroom, body.title, makeup);
        return reply.code(201).send(service.toEvaluation(row));
      },
    ),
  );

  // --- Items -------------------------------------------------------------

  app.post(
    "/app/api/evaluations/:id/items",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: ItemsAdd, load: staffEvaluation },
      ({ req, body, scope }) =>
        contentWrite(
          req,
          scope.evaluation,
          "evaluation.items_update",
          { added: body.questionIds.length },
          (ctx) =>
            service.addItems(app.db, scope.evaluation, body.questionIds, service.defaultPoints, ctx, keyed),
        ),
    ),
  );

  app.patch(
    "/app/api/evaluations/:id/items/:itemId",
    { preHandler: requireTeacher },
    teacher(
      { params: ItemParam, body: ItemPatch, load: staffEvaluation },
      ({ req, params, body, scope }) =>
        contentWrite(
          req,
          scope.evaluation,
          "evaluation.items_update",
          { itemId: params.itemId },
          (ctx) => service.patchItem(app.db, scope.evaluation, params.itemId, body, ctx),
        ),
    ),
  );

  app.put(
    "/app/api/evaluations/:id/items/order",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: ItemsOrder, load: staffEvaluation },
      ({ req, body, scope }) =>
        contentWrite(req, scope.evaluation, "evaluation.items_update", { reordered: true }, (ctx) =>
          service.reorderItems(app.db, scope.evaluation, body.itemIds, ctx),
        ),
    ),
  );

  app.delete(
    "/app/api/evaluations/:id/items/:itemId",
    { preHandler: requireTeacher },
    teacher({ params: ItemParam, load: staffEvaluation }, async ({ req, reply, params, scope }) => {
      await contentWrite(
        req,
        scope.evaluation,
        "evaluation.items_update",
        { removed: params.itemId },
        () => service.deleteItem(app.db, scope.evaluation, params.itemId),
      );
      return reply.code(204).send();
    }),
  );

  /** F-EVAL-03: the one-click "use the latest version", while it is still legal. */
  app.post(
    "/app/api/evaluations/:id/items/update-versions",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: UpdateVersions, optionalBody: true, load: staffEvaluation },
      ({ req, body, scope }) =>
        contentWrite(
          req,
          scope.evaluation,
          "evaluation.items_versions",
          { itemIds: body.itemIds ?? "all" },
          (ctx) => service.updateVersions(app.db, scope.evaluation, body.itemIds, ctx),
        ),
    ),
  );

  // --- State ---------------------------------------------------------------

  app.post(
    "/app/api/evaluations/:id/state",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: EvaluationStateBody, load: staffEvaluation },
      async ({ req, now, body, scope }) => {
        const row = await service.transition(app.db, scope.evaluation, body.to, now);
        await trace(req, "evaluation.state", "evaluation", row.id, {
          from: scope.evaluation.state,
          to: row.state,
        });
        evaluationChanged(row);
        return service.toEvaluation(row);
      },
    ),
  );

  // --- Templates (ADR-031) --------------------------------------------------
  //
  // A template is reached through its COURSE's staff (`loadTemplate`), never
  // through `loadEvaluation`, whose classroom join cannot find one: none of
  // the generic routes above ever sees a template.

  const staffTemplate = (req: FastifyRequest, reply: FastifyReply, p: { id: string }) =>
    loadTemplate(app, req, reply, p.id);

  app.get(
    "/app/api/courses/:id/templates",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, load: (req, reply, p) => accessibleCourse(app, req, reply, p) },
      ({ scope }) => templates.listTemplates(app.db, scope.id),
    ),
  );

  /** "Save as template": the evaluation, into its course, without anything of a run. */
  app.post(
    "/app/api/evaluations/:id/template",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: TemplateCreate, load: staffEvaluation },
      async ({ req, reply, now, body, scope }) => {
        const courseId = scope.classroom.courseId;
        const { template, previousOrigin } = await templates.saveAsTemplate(app.db, scope.evaluation, {
          courseId,
          title: body.title,
          createdBy: callerOf(req).id,
        });
        await trace(req, "template.create", "evaluation", template.id, {
          from: scope.evaluation.id,
          courseId,
          title: template.title,
          previousOrigin,
        });
        // The evaluation's gradebook settings, kept for its instances (ADR-131 §15).
        await carryColumn(req, now, scope.evaluation.id, courseId, { room: null, courseId, activityId: template.id });
        return reply.code(201).send(await templates.templateOf(app.db, template));
      },
    ),
  );

  /** F-EVAL-24: a new, empty template of the course, at revision 1. */
  app.post(
    "/app/api/courses/:id/templates",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: TemplateNew, load: (req, reply, p) => accessibleCourse(app, req, reply, p) },
      async ({ req, reply, body, scope }) => {
        const row = await templates.createTemplate(app.db, {
          courseId: scope.id,
          title: body.title,
          mode: body.mode,
          preset: body.preset,
          createdBy: callerOf(req).id,
        });
        // No `from`: an empty template copies nothing (ADR-031, addendum b).
        await trace(req, "template.create", "evaluation", row.id, {
          courseId: scope.id,
          title: row.title,
          mode: row.mode,
        });
        return reply.code(201).send(await templates.templateOf(app.db, row));
      },
    ),
  );

  // --- Editing a template in place (F-EVAL-25) ------------------------------
  //
  // Parallel to the evaluation routes above, loaded by `loadTemplate` only
  // (ADR-031, addendum c), and sharing their SERVICE functions: every write
  // goes through `templates.editTemplate`, which runs it under the template's
  // row lock and moves the revision once when the content moved. A template
  // has no classroom, hence no SSE topic: nothing is published.

  const templateDetail = (req: FastifyRequest, row: service.EvaluationRecord): Promise<TemplateDetail> =>
    templates.templateDetail(app.db, row, callerOf(req), readerLang(req));

  /** One audited write to a template; `change` says what the request did. */
  async function templateWrite(
    req: FastifyRequest,
    template: service.EvaluationRecord,
    change: Record<string, unknown>,
    write: Parameters<typeof templates.editTemplate>[2],
  ): Promise<TemplateDetail> {
    const { row, revised } = await templates.editTemplate(app.db, template, write);
    await trace(req, "template.update", "evaluation", row.id, {
      ...change,
      revised,
      revision: row.revision,
    });
    return templateDetail(req, row);
  }

  app.get(
    "/app/api/templates/:id",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffTemplate }, ({ req, scope }) =>
      templateDetail(req, scope.template),
    ),
  );

  /** The pools the question picker offers: the course's own (F-EVAL-01). */
  app.get(
    "/app/api/templates/:id/pools",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffTemplate }, ({ req, scope }) =>
      service.listCoursePools(app.db, { courseId: scope.course.id }, callerOf(req)),
    ),
  );

  app.patch(
    "/app/api/templates/:id",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: TemplatePatch, load: staffTemplate },
      ({ req, now, body, scope }) =>
        templateWrite(req, scope.template, auditPatch(scope.template, body), (tx, row, ctx) =>
          service.patchEvaluation(tx, row, body, { ...ctx, now, kioskAvailable }),
        ),
    ),
  );

  app.post(
    "/app/api/templates/:id/items",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: ItemsAdd, load: staffTemplate },
      ({ req, body, scope }) =>
        templateWrite(req, scope.template, { added: body.questionIds.length }, (tx, row, ctx) =>
          service.addItems(tx, row, body.questionIds, service.defaultPoints, ctx, keyed),
        ),
    ),
  );

  app.patch(
    "/app/api/templates/:id/items/:itemId",
    { preHandler: requireTeacher },
    teacher(
      { params: ItemParam, body: ItemPatch, load: staffTemplate },
      ({ req, params, body, scope }) =>
        templateWrite(req, scope.template, { itemId: params.itemId, fields: Object.keys(body) }, (tx, row, ctx) =>
          service.patchItem(tx, row, params.itemId, body, ctx),
        ),
    ),
  );

  app.put(
    "/app/api/templates/:id/items/order",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: ItemsOrder, load: staffTemplate },
      ({ req, body, scope }) =>
        templateWrite(req, scope.template, { reordered: true }, (tx, row, ctx) =>
          service.reorderItems(tx, row, body.itemIds, ctx),
        ),
    ),
  );

  /** Unlike an evaluation's (204), answers the detail: the revision may have moved. */
  app.delete(
    "/app/api/templates/:id/items/:itemId",
    { preHandler: requireTeacher },
    teacher({ params: ItemParam, load: staffTemplate }, ({ req, params, scope }) =>
      templateWrite(req, scope.template, { removed: params.itemId }, (tx, row) =>
        service.deleteItem(tx, row, params.itemId),
      ),
    ),
  );

  /** F-EVAL-03's "use the latest version", on a template: one revision for the lot. */
  app.post(
    "/app/api/templates/:id/items/update-versions",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: UpdateVersions, optionalBody: true, load: staffTemplate },
      ({ req, body, scope }) =>
        templateWrite(req, scope.template, { versions: body.itemIds ?? "all" }, (tx, row, ctx) =>
          service.updateVersions(tx, row, body.itemIds, ctx),
        ),
    ),
  );

  /** Its instances keep running and lose their link to it. */
  app.delete(
    "/app/api/templates/:id",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffTemplate }, async ({ req, reply, scope }) => {
      await templates.deleteTemplate(app.db, scope.template);
      await trace(req, "template.delete", "evaluation", scope.template.id, {
        courseId: scope.course.id,
        title: scope.template.title,
      });
      return reply.code(204).send();
    }),
  );

  /**
   * "Instantiate" into a classroom of the SAME course. A classroom of another
   * course — even one the caller is staff of — is the 404 of a classroom this
   * template does not reach.
   */
  app.post(
    "/app/api/templates/:id/instances",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: TemplateInstantiate, load: staffTemplate },
      async ({ req, reply, now, body, scope }) => {
        const room = await findAccessibleClassroom(app.db, callerOf(req), body.classroomId);
        if (!room || room.room.courseId !== scope.course.id) return notFound(reply);
        const made = await templates.instantiateTemplate(app.db, scope.template, {
          classroomId: room.room.id,
          title: body.title ?? scope.template.title,
          createdBy: callerOf(req).id,
        });
        await trace(req, "template.instantiate", "evaluation", made.evaluation.id, {
          templateId: scope.template.id,
          // The revision copied, read under the template's lock (ADR-031, addendum e).
          revision: made.evaluation.originRevision,
          classroomId: room.room.id,
        });
        // The template's gradebook settings, which the instance inherits (ADR-131 §15).
        await carryColumn(req, now, scope.template.id, scope.course.id, { room: room.room, courseId: scope.course.id, activityId: made.evaluation.id });
        evaluationChanged(made.evaluation);
        const answer: TemplateInstance = {
          evaluation: service.toEvaluation(made.evaluation),
          deprecatedItems: made.deprecatedItems,
        };
        return reply.code(201).send(answer);
      },
    ),
  );

  // --- Pulling a template revision into an instance (F-EVAL-26) -------------
  //
  // On the EVALUATION, loaded by `loadEvaluation` (staff of the classroom's
  // course, invariant 6); the template is read by the service only as a
  // template of that same course. A template id here is a 404: the loader's
  // classroom join cannot find one.

  /** The confirmation's two-way summary: what the pull would change in the questions. */
  app.get(
    "/app/api/evaluations/:id/pull-template",
    { preHandler: requireTeacher },
    teacher({ params: IdParam, load: staffEvaluation }, ({ scope }) =>
      templates.templatePullPreview(app.db, scope.evaluation, scope.classroom.courseId),
    ),
  );

  app.post(
    "/app/api/evaluations/:id/pull-template",
    { preHandler: requireTeacher },
    teacher(
      { params: IdParam, body: TemplatePull, load: staffEvaluation },
      async ({ req, body, scope }) => {
        const pulled = await templates.pullTemplate(app.db, scope.evaluation, {
          courseId: scope.classroom.courseId,
          revision: body.revision,
        });
        await trace(req, "template.pull", "evaluation", scope.evaluation.id, {
          templateId: pulled.templateId,
          from: pulled.from,
          to: pulled.to,
        });
        // A change of the evaluation's content, like any item write: open
        // editors and dashboards refetch.
        evaluationChanged(pulled.row);
        const answer: TemplatePullResult = {
          detail: await detail(req, pulled.row, scope.classroom.courseId),
          deprecatedItems: pulled.deprecatedItems,
        };
        return answer;
      },
    ),
  );

  // "See it as a student" moved to `modules/preview` (issue #75): the same
  // `POST /evaluations/:id/preview`, now with a fresh seed and a grading.
}
