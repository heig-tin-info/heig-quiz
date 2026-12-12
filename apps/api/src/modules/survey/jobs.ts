/**
 * The survey's clock-bound task of the ticker (ADR-006; ADR-153 §7), its
 * steps in order (`surveyTick`): the scheduled surveys whose date has come
 * open, then the open ones past their close date close — the detachment of
 * §13. Each survey is re-read under its lock, so a second process, a
 * restart or a pass caught up after an outage does each once. A student's
 * write past the close date is refused by the database's clock whatever
 * the ticker's delay (`takesAnswers`).
 */
import type { TickTask } from "../../ticker.js";
import { surveyTick } from "./service.js";

export const SURVEY_TASKS: readonly TickTask[] = [
  {
    name: "survey.dates",
    everyMs: 5_000,
    run: async (app) => {
      await surveyTick(app.db, app.clock.now());
    },
  },
];
