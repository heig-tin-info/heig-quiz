/**
 * The grading jobs (PLAN-MVP §5.4, docs/05 §5.6).
 *
 * ```
 * POST /close  or  ticker auto-close
 *       └─▶ grading.evaluation { evaluationId }   (one job per request, #273)
 * an exercise's attempt handed in, expired or closed while it runs (ADR-067)
 *       └─▶ grading.evaluation { evaluationId, attemptIds: [that attempt] }
 *           (an exam waits for its close; a reopen stands the attempt's
 *            automatic gradings down, and its next hand-in grades it again)
 *
 * grading.evaluation, for each (attempt × item):
 *    an attempt not finished while the eval runs  → skip: its next hand-in grades it
 *    a validated grading already stands           → skip          (idempotent)
 *    no answer row at all                         → 0, validated, auto  (F-GRADE-01)
 *      … on a paper copy, an item of free zones only → 0, proposed, 'paper_free_zone'
 *        (ADR-125 §14: an essay the staff did not type in; a person decides)
 *    type.grade() returns 'graded'                → validated (or proposed if it says so)
 *    type.grade() returns pending: 'runner'       → grading.runner, low priority
 *    a successful LLM proposal for the same answer → kept, unless a re-grade (ADR-063 §3)
 *    type.grade() returns pending: 'llm'          → grading.llm (no model while the
 *                                                   evaluation runs, nor without a key:
 *                                                   the type then proposes by hand)
 *    then, the grid complete                      → grading_ready, once (`ready.ts`)
 *
 * grading.runner, for one answer (GRADING_RUNNER_CONCURRENCY at a time, default 1):
 *    attempt reopened, or answer rewritten, since → nothing: a later pass sends its own
 *    runner.run() → type.finalizeRunner()         → validated
 *    RunnerUnavailable (the stub, decision D14)   → proposed, reason 'runner_unavailable'
 *    RunnerBusy (queue full, or waited too long)  → rethrown, pg-boss retries (ADR-101)
 *      … on the last try                          → proposed, reason 'runner_busy'
 *    anything else                                → proposed, reason 'runner_error'
 *    (a program that overruns is a result: the runner reports its cases
 *     timed out within the request's budget, never a retry)
 *    then, the grid complete                      → grading_ready, once (`ready.ts`)
 *
 * grading.llm, for one answer (ADR-063):
 *    the answer masked of the evaluation's names → app.llm.grade() → proposed, source 'llm',
 *                                                   its confidence, criteria and model
 *    budget_exhausted                             → proposed, reason 'llm_budget'
 *    no key any more                              → proposed, reason 'llm_not_configured'
 *    anything else                                → proposed, reason 'grader_error'
 *    then, the grid complete                      → grading_ready, once (`ready.ts`)
 * ```
 *
 * Nothing here ever blocks: a machine with no container engine still closes,
 * grades, releases and exports an evaluation containing `code` questions —
 * the code answers simply arrive in the panel as proposals a teacher settles.
 *
 * Requests go through `dispatch.ts`. This file registers the passes.
 * Each lives in its own file:
 * `evaluationPass.ts`, `runnerPass.ts` and `llmPass.ts`, with what they
 * share in `passCommon.ts`.
 */
import type { FastifyInstance } from "fastify";

import type { AppConfig } from "../../config.js";
import {
  GRADING_EVALUATION_QUEUE,
  GRADING_LLM_QUEUE,
  GRADING_RUNNER_QUEUE,
  type JobQueue,
} from "../../jobs.js";
import { runEvaluationGrading } from "./evaluationPass.js";
import { runLlmGrading } from "./llmPass.js";
import type { EvaluationGradingJob, LlmGradingJob, RunnerGradingJob } from "./passCommon.js";
import { runRunnerGrading } from "./runnerPass.js";

export { runEvaluationGrading } from "./evaluationPass.js";
export { runRunnerGrading } from "./runnerPass.js";

/** Two calls at a time: a class of essays in minutes, without a burst the provider would rate-limit. */
const LLM_CONCURRENCY = 2;

/**
 * Registers the three handlers. Called once, from `buildApp`.
 *
 * `grading.runner` takes `GRADING_RUNNER_CONCURRENCY` jobs at a time (one by
 * default, ADR-067): the runner has one FIFO for the grading and the
 * students' Run clicks alike (`RUNNER_CONCURRENCY`), and an exercise graded
 * at every hand-in must never fill it while the class is still running code.
 */
export async function registerGradingJobs(
  app: FastifyInstance,
  queue: JobQueue,
  config: Pick<AppConfig, "GRADING_RUNNER_CONCURRENCY">,
): Promise<void> {
  await queue.createQueue(GRADING_EVALUATION_QUEUE, { retryLimit: 1 });
  await queue.createQueue(GRADING_RUNNER_QUEUE, {
    retryLimit: 2,
    retryBackoff: true,
    retryDelay: 5,
  });
  await queue.work<EvaluationGradingJob>(GRADING_EVALUATION_QUEUE, (data) =>
    runEvaluationGrading(app, data),
  );
  await queue.work<RunnerGradingJob>(GRADING_RUNNER_QUEUE, (data, job) => runRunnerGrading(app, data, job), {
    localConcurrency: config.GRADING_RUNNER_CONCURRENCY,
  });
  // No retry: the provider's SDK already retries a rate limit, and a cap
  // reached now is still reached in a minute (ADR-063 §2).
  await queue.createQueue(GRADING_LLM_QUEUE, { retryLimit: 0 });
  await queue.work<LlmGradingJob>(GRADING_LLM_QUEUE, (data) => runLlmGrading(app, data), {
    localConcurrency: LLM_CONCURRENCY,
  });
}
