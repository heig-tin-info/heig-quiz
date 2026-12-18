/**
 * The scheduled catalog (D10): every minutes-scale periodic task of the
 * server, with its default period. The ONE place it is assembled; the rest
 * of the application reaches it through this module's `service.ts` and
 * `jobs.ts`.
 *
 * A module contributes its tasks as a list, so the order stays readable and
 * neither the ticker nor this module knows any domain: `POLL_TASKS` ends the
 * polls left without an answer for 12 hours and deletes a poll's anonymous
 * participants 30 days after it closed, its results frozen first (#873,
 * N-DATA-03), `NOTIFICATION_TASKS` reminds
 * the students of an evaluation closing within 24 hours (ADR-030 §d),
 * `DRILL_TASKS` purges the drill data past its five-year retention
 * (N-DATA-03). `health.checks` is this module's own: the health registry,
 * run every five minutes, telling the administrators of a check that fails
 * or recovers (ADR-055 §5, `alerts.ts`). `GITHUB_TASKS` replays and purges the
 * webhook deliveries (ADR-011, M2-04); `RECONCILE_TASKS` catches up the
 * projects' runs, invitations and repositories GitHub's webhooks missed
 * (ADR-011, N-RES-08, M3-06); `REVIEW_TASKS` reviews the questions of the
 * pools that asked, at night (ADR-060 §5); `ASSIST_TASKS` deletes the
 * assistant's messages past their 30 days (ADR-080 §6); `LIVE_SCHEDULED_TASKS`
 * deletes the integrity journal of the evaluations closed six months ago and
 * never released (ADR-088); `TRAINING_TASKS` installs the training course's
 * content into its public pool (ADR-105 §2); `PRESENCE_TASKS` deletes the
 * hours of activity past their eight days (ADR-107); `PAPER_TASKS` sweeps the
 * scans of the paper copies whose attempt is gone (ADR-125 §15); `LIBRARY_TASKS`
 * sweeps the documents' files no course names any more (ADR-144); `ACCOUNT_TASKS`
 * runs the student accounts' lifecycle (ADR-117 §10); `audit.purge`
 * deletes the audit rows past their three years (ADR-003 §5, N-SEC-09). A new task also adds its key to
 * `SCHEDULED_TASK_KEYS` (`@quiz/contracts`) and its names to the web's
 * dictionaries.
 */
import { purgeAuditLog } from "../../audit.js";
import { purgeOAuth } from "../../auth/oauth/service.js";
import { purgeExpiredSessions } from "../../auth/session.js";
import type { ScheduledTask } from "../../ticker.js";
import { ACCOUNT_TASKS } from "../account/jobs.js";
import { ASSIST_TASKS } from "../assist/jobs.js";
import { DRILL_TASKS } from "../drill/jobs.js";
import { GITHUB_TASKS } from "../github/jobs.js";
import { LIBRARY_TASKS } from "../library/jobs.js";
import { LIVE_SCHEDULED_TASKS } from "../live/jobs.js";
import { NOTIFICATION_TASKS } from "../notifications/jobs.js";
import { PAPER_TASKS } from "../paper/jobs.js";
import { POLL_TASKS } from "../poll/jobs.js";
import { PRESENCE_TASKS } from "../presence/jobs.js";
import { REVIEW_TASKS } from "../pool/jobs.js";
import { RECONCILE_TASKS } from "../project/reconcile.js";
import { TRAINING_TASKS } from "../training/jobs.js";

const BACKGROUND_TASKS: readonly ScheduledTask[] = [
  {
    key: "sessions.purge",
    defaultIntervalMinutes: 10,
    run: async (app) => `${await purgeExpiredSessions(app.db, app.clock.now())} expired sessions deleted`,
  },
  {
    // ADR-023: spent requests and hourly access tokens, dead grants, and
    // self-registered clients that never got as far as a grant.
    key: "oauth.purge",
    defaultIntervalMinutes: 60,
    run: async (app) => `${await purgeOAuth(app.db, app.clock.now())} OAuth rows deleted`,
  },
  {
    // ADR-003 §5: the audit log belongs to no module (`src/audit.ts`).
    key: "audit.purge",
    defaultIntervalMinutes: 24 * 60,
    run: async (app) => `${await purgeAuditLog(app.db)} audit rows deleted`,
  },
  ...POLL_TASKS,
  ...NOTIFICATION_TASKS,
  ...DRILL_TASKS,
  ...GITHUB_TASKS,
  ...RECONCILE_TASKS,
  ...REVIEW_TASKS,
  ...ASSIST_TASKS,
  ...LIVE_SCHEDULED_TASKS,
  ...TRAINING_TASKS,
  ...PRESENCE_TASKS,
  ...PAPER_TASKS,
  ...LIBRARY_TASKS,
  ...ACCOUNT_TASKS,
];

// The health check reads the same schedule as the admin page. Its own
// handler is attached in catalog.ts, after the checks have been defined.
export const TASK_SCHEDULES = [
  ...BACKGROUND_TASKS,
  { key: "health.checks", defaultIntervalMinutes: 5 },
] as const;
