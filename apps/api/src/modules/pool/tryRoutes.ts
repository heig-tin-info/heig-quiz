/** Previewing a question and trying an answer on it. */
import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";

import {
  IdParam,
  PreviewBody,
  TryBody,
  issuesOf,
  type DraftInstances,
  type DraftPreview,
  type FigureImage,
  type FigureMissing,
  type PreviewResult,
  type PreviewSolution,
  type TryMeasurement,
  type TryResult,
} from "@quiz/contracts";
import {
  RunnerBusy,
  RunnerUnavailable,
  type AuthoringFigure,
  type AuthoringMeasurement,
  type FinalizeContext,
  type GradeContext,
  type GradedResult,
} from "@quiz/core/server";

import { Budget, BUDGET_RETRY_AFTER_S } from "../../budget.js";
import { questions } from "../../db/schema.js";
import { PdfError } from "../../typst/service.js";
import { rateLimited } from "../http.js";
import { answerFromStudent, studentSolutionViewOf, studentViewOf, teacherPreviewView } from "../live/service.js";
import { askGrader } from "../llm/service.js";
import { isParameterized, loadConfig, tryLoadConfig, typeOf } from "./config.js";
import { exampleInstance, explanationOrNull, parameterIssues, previewInstances } from "./instance.js";
import type { VersionRecord } from "./shared.js";
import * as service from "./service.js";
import type { PoolRouteContext } from "./routeContext.js";
import { callerOf } from "../guards.js";

/**
 * Tries per minute and teacher, every try counted (ADR-101): a try may run a
 * program with all its cases on the runner the students share, so it spends
 * a budget, as the preview's gradings do. Far above what a person clicking
 * "Grade" does.
 */
const TRIES_PER_MINUTE = 10;

/** Why a figure has no image, by the PDF service's refusal. */
const FIGURE_MISSING: Readonly<Record<PdfError["code"], FigureMissing>> = {
  pdf_unavailable: "unavailable",
  pdf_busy: "busy",
  pdf_failed: "failed",
};

export function tryRoutes(app: FastifyInstance, ctx: PoolRouteContext): void {
  const { requireTeacher, teacher, onQuestion } = ctx;
  const tries = new Budget();

  /**
   * The config of `"draft"` or of a published number, migrated and parsed,
   * and its explanation (instantiated like the config when parameterized).
   */
  async function configOf(
    reply: FastifyReply,
    question: typeof questions.$inferSelect,
    source: "draft" | number,
  ): Promise<{ config: unknown; explanation: string; parameterized: boolean } | null> {
    const row =
      source === "draft"
        ? await service.draftOf(app.db, question.id)
        : await service.versionRow(app.db, question.id, source);
    if (!row) {
      await reply.code(404).send({ error: "not_found" });
      return null;
    }
    const parameterized = isParameterized(row);
    const outcome = parameterized
      ? tryInstance(question, row)
      : { ...tryLoadConfig(question.type, row), explanation: row.explanation };
    if (!outcome.ok) {
      await reply
        .code(422)
        .send({ error: "config_invalid", message: "This version cannot be rendered", details: outcome.issues });
      return null;
    }
    return { config: outcome.config, explanation: outcome.explanation, parameterized };
  }

  /**
   * A parameterized draft or version is previewed, shown its key and tried
   * as its `exampleInstance`: `draw(params, 0)`, the FIRST of the five draws
   * publication gates and the editor lists (ADR-056 §8), so the Try tab is
   * exactly "Draw 1" and the same numbers on every open. Grading reads the
   * same config, through this one function. A table that cannot draw is the
   * draft's issues, not a 500.
   */
  function tryInstance(question: typeof questions.$inferSelect, row: VersionRecord) {
    try {
      const { version, explanation } = exampleInstance(question.type, row);
      return { ok: true as const, config: loadConfig(question.type, version), explanation };
    } catch (error) {
      const issues = parameterIssues(question.type, row);
      return { ok: false as const, issues: issues.length > 0 ? issues : issuesOf(error) };
    }
  }

  app.post(
    "/app/api/questions/:id/preview",
    // A read behind a POST: no refresh hint on its response (see `app.ts`).
    { preHandler: requireTeacher, config: { readOnly: true } },
    teacher(
      { params: IdParam, body: PreviewBody, optionalBody: true, load: onQuestion() },
      async ({ reply, body, scope }) => {
        const loaded = await configOf(reply, scope.question, body.source);
        if (!loaded) return reply;
        const t = typeOf(scope.question.type);
        return {
          // The type, so a client that has nothing but this payload knows which
          // `Player` to mount (the full-page preview of one question).
          type: scope.question.type,
          // Teacher preview: seed 0 and no shuffle, so the view is stable
          // between two reloads (decision D19). It goes through the ONE student
          // exit of the API (`live/studentView.ts`), like every other payload a
          // student could ever see (invariant 4, WP5).
          student: studentViewOf(scope.question.type, loaded.config, teacherPreviewView(scope.question.id)),
          itemPoints: t.defaultPoints(loaded.config),
          parameterized: loaded.parameterized,
        } satisfies PreviewResult;
      },
    ),
  );

  /**
   * The key of the same view, for the preview's "Show answers": asked for on
   * the click, so the preview above never carries it. The key a student reads
   * once it is shown (ADR-037), not the teacher's whole solution — and the
   * explanation, shown with it (#554). A teacher route: the student view
   * above never carries the explanation (invariant 4).
   */
  app.post(
    "/app/api/questions/:id/preview/solution",
    { preHandler: requireTeacher, config: { readOnly: true } },
    teacher(
      { params: IdParam, body: PreviewBody, optionalBody: true, load: onQuestion() },
      async ({ reply, body, scope }) => {
        const loaded = await configOf(reply, scope.question, body.source);
        if (!loaded) return reply;
        return {
          solution: studentSolutionViewOf(scope.question.type, loaded.config, teacherPreviewView(scope.question.id)),
          explanation: explanationOrNull(loaded.explanation),
        } satisfies PreviewSolution;
      },
    ),
  );

  /**
   * The five instances of a parameterized DRAFT (ADR-056 §8), for the
   * editor's Variables section: the seeds publication gates, drawn on the
   * server, so the browser evaluates nothing and the teacher reads what
   * publication checks. Nothing comes from the client but the question id:
   * the stored draft is read. Each instance goes through the ONE student
   * exit like the preview above, and its key through the preview's "Show
   * answers" path. A draft that would not publish answers with its issues.
   */
  app.post(
    "/app/api/questions/:id/draft/instances",
    { preHandler: requireTeacher, config: { readOnly: true } },
    teacher({ params: IdParam, load: onQuestion() }, async ({ scope }) => {
      const { type, id } = scope.question;
      const row = await service.draftOf(app.db, id);
      const { instances, issues } = previewInstances(type, row);
      const view = teacherPreviewView(id);
      return {
        issues,
        instances: instances.map(({ seed, values, instance }) => {
          const config = loadConfig(type, instance.version);
          return {
            seed,
            values,
            student: studentViewOf(type, config, view),
            solution: studentSolutionViewOf(type, config, view),
            itemPoints: typeOf(type).defaultPoints(config),
            explanation: instance.explanation,
          };
        }),
      } satisfies DraftInstances;
    }),
  );

  /**
   * The PNG of `figure`, or why there is none: drawn by Typst through the
   * PDF service's probe, gate and sandbox, stored nowhere (ADR-156 §4).
   */
  async function draw(figure: AuthoringFigure | null): Promise<{ image: FigureImage | null; figureMissing?: FigureMissing }> {
    if (figure === null) return { image: null };
    try {
      return { image: { mimeType: "image/png", data: (await app.pdf.png(figure.drawing, figure.widthMm)).toString("base64") } };
    } catch (error) {
      if (!(error instanceof PdfError)) throw error;
      return { image: null, figureMissing: FIGURE_MISSING[error.code] };
    }
  }

  /**
   * The key of the stored DRAFT as a figure (ADR-156 §4): the type's reading
   * of it, the drawing's warnings and its PNG, for the author or the
   * authoring assistant to look at before publishing. Read like the draft
   * (`onQuestion`); the image costs a compile, so a token needs `quiz`, not
   * `quiz:read` (ADR-113). A type with no figure answers `422 no_preview`;
   * without Typst the text comes alone, `figureMissing` saying why.
   */
  app.get(
    "/app/api/questions/:id/draft/preview",
    { preHandler: requireTeacher, config: { tokenScope: "quiz" } },
    teacher({ params: IdParam, load: onQuestion() }, async ({ reply, scope }) => {
      const authoring = typeOf(scope.question.type).authoring;
      if (authoring?.preview === undefined) return reply.code(422).send({ error: "no_preview" });
      const { config } = await service.draftOf(app.db, scope.question.id);
      const preview = authoring.preview(config);
      const report = authoring.report(config);
      return {
        report: report === null ? null : { lines: [...report.lines], issues: [...report.issues] },
        lint: [...(preview?.lint ?? [])],
        ...(await draw(preview?.figure ?? null)),
      } satisfies DraftPreview;
    }),
  );

  /** A try's measurements with their plots drawn; `figureMissing` when one could not be (ADR-156 §5). */
  async function measured(measurements: readonly AuthoringMeasurement[]) {
    let figureMissing: FigureMissing | undefined;
    const out: TryMeasurement[] = [];
    for (const m of measurements) {
      const drawn = await draw(m.plot);
      figureMissing = drawn.figureMissing ?? figureMissing;
      out.push({ name: m.name, lines: [...m.lines], values: { ...m.values }, plot: drawn.image });
    }
    return { measurements: out, ...(figureMissing === undefined ? {} : { figureMissing }) };
  }

  /**
   * Teacher rehearsal (F-QST-09): the answer is graded in process and
   * nothing is persisted, {@link TRIES_PER_MINUTE} a minute. A `pending: runner` grading is forwarded to the
   * runner when there is one, and degrades to `runner_unavailable`
   * otherwise (decision D14) — never to a 500. A `pending: llm` grading —
   * an essay or a diagram with a rubric or a reference, when a model is
   * ready — is asked of the model at once, as the teacher, and comes back
   * as the proposal the grading pass would write (ADR-063, amendment of
   * 2026-10-23): how the author tests their rubric before publishing.
   */
  app.post(
    "/app/api/questions/:id/try",
    // A read behind a POST: no refresh hint on its response (see `app.ts`).
    { preHandler: requireTeacher, config: { readOnly: true } },
    teacher(
      { params: IdParam, body: TryBody, optionalBody: true, load: onQuestion() },
      async ({ req, reply, body, scope }) => {
        if (!tries.spend(callerOf(req).id, TRIES_PER_MINUTE, app.clock.now())) {
          return rateLimited(reply, BUDGET_RETRY_AFTER_S);
        }
        try {
          const loaded = await configOf(reply, scope.question, body.source);
          if (!loaded) return reply;
          const t = typeOf(scope.question.type);
          const view = teacherPreviewView(scope.question.id);
          // The key tried as its own answer, and its run measured (ADR-156
          // §5): the same grading and runner path as any try.
          const simulation = body.reference === true ? t.authoring?.simulation : undefined;
          if (body.reference === true && simulation === undefined) return reply.code(422).send({ error: "no_simulation" });
          const sent = simulation === undefined ? body.answer : simulation.answer(loaded.config);
          // Through the one answer entry (ADR-097), the identity under the
          // preview's unshuffled view: the editor's player shows that view.
          const entry =
            sent === undefined || sent === null
              ? { answer: null }
              : answerFromStudent(scope.question.type, loaded.config, view, sent);
          if ("issues" in entry) return reply.code(422).send({ error: "answer_invalid", details: entry.issues });
          const { answer } = entry;
          const base: FinalizeContext = {
            seed: 0,
            itemId: scope.question.id,
            attemptId: randomUUID(),
            itemPoints: t.defaultPoints(loaded.config),
            now: new Date(),
          };
          // `app.runner` is always decorated (`modules/runner/index.ts`); on a
          // machine without a container engine it is the `UnavailableRunner`,
          // whose `run()` rejects with `RunnerUnavailable` (decision D14).
          const runner = app.runner;
          // A model is offered on the same terms as the grading pass's
          // (`offersLlm`): a service, and a key to call it with. Without one
          // the type grades as it can — an essay by hand, as before.
          const llm = app.llm !== null && (await app.llm.ready()) ? app.llm : null;
          const ctx: GradeContext = { ...base, runner, ...(llm ? { llm: true as const } : {}) };
          const result = await t.grade(loaded.config, answer, ctx);
          const solution = t.toSolution(loaded.config, view);

          if (result.kind === "graded") return { ...graded(result, solution), ...(simulation === undefined ? {} : { measurements: [] }) };
          if (result.via === "llm") {
            // The teacher's own trial (ADR-063 §10): billed to them, within
            // their share (purpose `try`), nothing masked — the text leaves
            // as the author typed it, under their responsibility — and
            // nothing stored. A failed call is the pass's proposal of 0 with
            // its reason, never a 500.
            const { request } = result;
            const proposal = await askGrader(llm, request, {
              billedTo: callerOf(req).id,
              purpose: "try",
              own: result.details,
              log: app.log,
              context: { questionId: scope.question.id },
            });
            return { status: "graded", maxPoints: request.maxPoints, solution, manual: true, ...proposal } satisfies TryResult;
          }
          if (!t.finalizeRunner) {
            return { status: "runner_unavailable", reason: "not_configured" } satisfies TryResult;
          }
          // A person waits for it: interactive, under the interactive
          // ceiling, never a background grading's queue (ADR-101).
          const outcome = await runner.run({ ...result.request, priority: "interactive" });
          const final = t.finalizeRunner(
            loaded.config,
            answer,
            { ...base, finalizeState: result.finalizeState },
            outcome,
          );
          if (simulation === undefined) return graded(final, solution);
          return { ...graded(final, solution), ...(await measured(simulation.measure(loaded.config, outcome))) } satisfies TryResult;
        } catch (error) {
          if (error instanceof RunnerUnavailable) {
            return { status: "runner_unavailable", reason: error.reason } satisfies TryResult;
          }
          if (error instanceof RunnerBusy) {
            return { status: "runner_unavailable", reason: "busy" } satisfies TryResult;
          }
          if (error instanceof z.ZodError) {
            return reply.code(422).send({ error: "answer_invalid", details: issuesOf(error) });
          }
          // The rest is the module's tail: `coreFailure`, else a 500.
          throw error;
        }
      },
    ),
  );
}

function graded(result: GradedResult, solution: unknown): TryResult {
  const { points, maxPoints, details } = result;
  return {
    status: "graded",
    points,
    maxPoints,
    details,
    solution,
    // A proposal is not a grade: a person decides it (issue #267).
    ...(result.state === "proposed" ? { manual: true as const } : {}),
    ...(result.state === "proposed" && result.comment ? { comment: result.comment } : {}),
  };
}
