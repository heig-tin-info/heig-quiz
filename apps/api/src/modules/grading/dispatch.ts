import type { FastifyInstance } from "fastify";

import { GRADING_EVALUATION_QUEUE } from "../../jobs.js";
import { checkGrading, enqueueCheckRun, runEvaluationGrading, writeCheckGrading } from "./evaluationPass.js";
import type { EvaluationGradingJob } from "./passCommon.js";
import type { GradingRecord } from "./records.js";

/**
 * Enqueues the pass, or runs it inline when this process has no queue.
 *
 * A missing queue is a real configuration (`JOBS_DISABLED=1`, and every route
 * test), not a failure: the honest behaviour there is to do the work rather
 * than to drop it silently. The queue is what makes it durable, not what
 * makes it happen.
 *
 * Every request is its own job, never deduplicated (#273). The payloads are
 * not interchangeable — a retake's pass covers one attempt, a re-grade one
 * item with its note, the close's the whole evaluation — so
 * collapsing two of them loses the scope of one; that is how a pending retake
 * pass used to swallow the close's pass and leave attempts ungraded. Nothing
 * needs the dedupe either:
 *
 *   - a pass is idempotent: a validated cell is skipped, a proposal is
 *     superseded by an identical new row (only its `gradedAt` differs), and
 *     `grading_ready` goes out once per complete grid (`ready.ts`);
 *   - passes do not overlap: pg-boss takes the jobs of a queue one at a time
 *     per process (`localConcurrency` 1), in order of creation, and so does
 *     the in-process queue — so a retake pass sent while the evaluation ran
 *     always runs before the close's pass;
 *   - were two processes ever to work the queue (`WORKER_MODE` split), two
 *     passes racing on one cell end in one of two ways. The loser's write
 *     starts after the winner's commit: it silently supersedes the winner's
 *     grading with its own, identical, automatic one. Or the two overlap:
 *     they collide on `gradings_pair_validated_uq`, the loser throws, and
 *     its retry (`retryLimit: 1`) skips what the winner validated.
 *
 * The cost is a redundant pass when a button is pressed twice: bounded, and
 * cheap next to losing one.
 */
export async function enqueueEvaluationGrading(
  app: FastifyInstance,
  job: EvaluationGradingJob,
): Promise<boolean> {
  const queue = app.boss;
  if (!queue) {
    await runEvaluationGrading(app, job);
    return false;
  }
  await queue.send(GRADING_EVALUATION_QUEUE, job);
  return true;
}

/**
 * The grading of a checked, frozen answer: the instant verdict written, or
 * `null` for one to come (a runner's, the hand-in's). A failure after the
 * mark is logged and answered `null`: the question stays checked, and the
 * hand-in's pass grades the cell.
 */
export async function gradeChecked(
  app: FastifyInstance,
  cell: Parameters<typeof checkGrading>[1],
): Promise<GradingRecord | null> {
  try {
    const graded = await checkGrading(app, cell);
    if (graded === null) return null;
    if ("write" in graded) return await writeCheckGrading(app, graded);
    await enqueueCheckRun(app, graded.runner);
    return null;
  } catch (err) {
    app.log.error({ err, itemId: cell.item.item.id }, "check: not graded after the mark; the hand-in grades the cell");
    return null;
  }
}
