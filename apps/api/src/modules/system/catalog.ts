import type { ScheduledTask } from "../../ticker.js";
import { runHealthAlerts } from "./alerts.js";
import { TASK_SCHEDULES } from "./schedules.js";

/** Attach the health handler without making the schedule depend on it. */
export const SCHEDULED_TASKS: readonly ScheduledTask[] = TASK_SCHEDULES.map((task) =>
  task.key === "health.checks" ? { ...task, run: (app, config) => runHealthAlerts(app, config) } : task,
);
