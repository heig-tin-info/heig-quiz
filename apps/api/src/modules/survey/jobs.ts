/**
 * The survey's clock-bound task of the ticker (ADR-006; ADR-153 §7), its
 * steps in order (`surveyTick`): the scheduled surveys whose date has come
 * open, then the reminders due go (§23, only with surveys on: off, nothing
 * about a survey is notified), then the open ones past their close date
 * close — the detachment of §13 —, then the survey bells without a reason
 * are withdrawn (F-SURV-19). Each survey is re-read under its lock, so a
 * second process, a restart or a pass caught up after an outage does each
 * once. The sweep runs every pass, whatever the switch: its partial index
 * bounds it to the survey bells. A student's
 * write past the close date is refused by the database's clock whatever
 * the ticker's delay (`takesAnswers`).
 */
import type { FastifyInstance } from "fastify";

import { surveysOn } from "../../config.js";
import { SURVEY_ANALYSIS_QUEUE, type JobQueue } from "../../jobs.js";
import type { TickTask } from "../../ticker.js";
import { runSurveyAnalysis, type SurveyAnalysisJob } from "./analysis.js";
import { surveyTick } from "./service.js";

export const SURVEY_TASKS: readonly TickTask[] = [
  {
    name: "survey.dates",
    everyMs: 5_000,
    run: async (app, config) => {
      await surveyTick(app.db, app.clock.now(), { notify: surveysOn(config), log: app.log });
    },
  },
];

/** The worker of `survey.analysis` (ADR-153 §22), registered with the other queues (`app.ts`): no retry, a failure is recorded on the analysis. */
export async function registerSurveyJobs(app: FastifyInstance, queue: JobQueue): Promise<void> {
  await queue.createQueue(SURVEY_ANALYSIS_QUEUE, { retryLimit: 0 });
  await queue.work<SurveyAnalysisJob>(SURVEY_ANALYSIS_QUEUE, async (job) => {
    await runSurveyAnalysis(app, job);
  });
}
