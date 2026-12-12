/**
 * The survey's clock-bound tasks of the ticker (ADR-006; ADR-153 §7): a
 * scheduled survey opens at its date, an open one closes at its close date
 * — the detachment of §13. Each is a claim re-read at every pass (a
 * conditional UPDATE, the survey's lock), so a second process, a restart or
 * a pass caught up after an outage does each once. A student's write past
 * the close date is refused by the database's clock whatever the ticker's
 * delay (`takesAnswers`).
 */
import type { TickTask } from "../../ticker.js";
import { closeDueSurveys, openDueSurveys } from "./service.js";

export const SURVEY_TASKS: TickTask[] = [
  {
    name: "survey.open_due",
    everyMs: 5_000,
    run: async (app) => {
      await openDueSurveys(app.db, app.clock.now());
    },
  },
  {
    name: "survey.close_due",
    everyMs: 5_000,
    run: async (app) => {
      await closeDueSurveys(app.db, app.clock.now());
    },
  },
];
