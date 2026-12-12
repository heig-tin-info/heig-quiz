/**
 * The delivery job of the notification channels (ADR-030): one job per
 * notification and channel, enqueued by `notify` through the outbox.
 *
 * A job renders the message in the recipient's language at the moment it
 * runs, and sends it. A failure THROWS, and the queue retries it with
 * backoff (pg-boss; the in-process development queue only logs). What is
 * not a failure returns quietly: an account gone or anonymized, an empty
 * address, a Teams link removed since — there is nobody left to retry for.
 * So does a Graph answer that a retry cannot change (403, 404): logged.
 */
import type { FastifyInstance } from "fastify";

import { eq } from "drizzle-orm";

import { ACCOUNT_KINDS, NOTIFICATION_AUDIENCE, NotificationPayload } from "@quiz/contracts";

import { teamsEnabled, type AppConfig } from "../../config.js";
import type { Db } from "../../db/client.js";
import { users } from "../../db/schema.js";
import { normalizeEmail } from "../../identity.js";
import type { JobQueue } from "../../jobs.js";
import type { ScheduledTask } from "../../ticker.js";
import { sendDeadlineReminders } from "./deadline.js";
import { createMailer, type Mailer } from "./mailer.js";
import {
  closeOutbox,
  deliveryError,
  deliveryLog,
  NOTIFICATION_DELIVERY_QUEUE,
  openOutbox,
  type DeliveryJob,
} from "./outbox.js";
import { notificationAddress, teamsLinkOf } from "./service.js";
import { createTeamsClient, TeamsError, type TeamsClient } from "./teams.js";
import { isTeamsPayload, teamsActivity } from "./teamsApp.js";
import { tenantAllowed, type AllowedTenants } from "./teamsLink.js";
import { isOutboundPayload, mailLocale, renderNotification } from "./templates.js";

export interface DeliveryDeps {
  db: Db;
  /** Where a browser reaches the SPA: the base of every link in a message. */
  webUrl: string;
  mailer: Mailer;
  /** Null when Teams is not configured on this platform. */
  teams: TeamsClient | null;
  /** The Teams app's id (`TEAMS_CLIENT_ID`): the deep links of its activities. */
  teamsAppId: string;
  /** `TEAMS_ALLOWED_TENANTS`: a link of a tenant no longer listed is not delivered to. */
  tenants: AllowedTenants;
  /** Bound to the delivery by the worker (`deliveryLog`): a line adds only its own fields. */
  log: { info(obj: object, msg: string): void; warn(obj: object, msg: string): void };
}

/** Performs one delivery. Exported for the tests, which pass fakes for both transports. */
export async function deliver(deps: DeliveryDeps, job: DeliveryJob): Promise<void> {
  const [user] = await deps.db
    .select({ locale: users.locale, anonymizedAt: users.anonymizedAt, role: users.role, email: users.email })
    .from(users)
    .where(eq(users.id, job.userId))
    .limit(1);
  if (!user || user.anonymizedAt) return;
  // Never deliver a payload the catalogue cannot read: dropped, as the bell
  // drops such a row — a retry would meet the same payload.
  const parsed = NotificationPayload.safeParse(job.payload);
  if (!parsed.success) {
    deps.log.warn({}, "notification payload no longer parses, not delivered");
    return;
  }
  const payload = parsed.data;
  // An admin kind reaches admins only: a role lost since the send is not told.
  if (NOTIFICATION_AUDIENCE[payload.kind] === "admin" && user.role !== "admin") return;
  // A kind kept in the app (`KIND_CHANNELS`) has no words here: `notifyMany`
  // never enqueues one, and a stray job is dropped.
  if (!isOutboundPayload(payload)) return;
  const message = renderNotification(payload, mailLocale(user.locale), deps.webUrl);

  if (job.channel === "email") {
    // The account's notification address (`address.ts`), resolved now: a
    // choice changed after the send is honoured. A kind about the account
    // itself (ADR-117 §4) also goes to the login address when it differs.
    const address = (await notificationAddress(deps.db, job.userId))?.address;
    const candidates = [address, ...(ACCOUNT_KINDS.includes(payload.kind) ? [normalizeEmail(user.email)] : [])];
    for (const recipient of new Set(candidates.filter((a): a is string => !!a))) {
      await deps.mailer.send({ to: recipient, subject: message.subject, text: message.text, html: message.html });
    }
    return;
  }

  // `notifyMany` never enqueues Teams for a kind `KIND_CHANNELS` keeps out of
  // it; the guard also narrows the payload to the kinds with an activity type.
  if (!deps.teams || !isTeamsPayload(payload)) return;
  const link = await teamsLinkOf(deps.db, { userId: job.userId });
  if (!link) return;
  if (!tenantAllowed(deps.tenants, link.tenantId)) {
    // The organization was removed from the list since the link was made:
    // nothing is sent, and a retry would meet the same list.
    deps.log.warn({ tenantId: link.tenantId }, "teams notification skipped: tenant not allowed");
    return;
  }
  try {
    await deps.teams.notify(
      { tenantId: link.tenantId, aadObjectId: link.aadObjectId },
      teamsActivity(deps.teamsAppId, payload, message),
    );
  } catch (err) {
    // The app is not installed for that user (or its permission was not
    // granted, or a policy forbids it), or the user is gone: a retry would
    // meet the same answer. Logged, dropped; the link STAYS — reinstalling
    // the app is the user's fix, and nothing tells us they removed it.
    if (err instanceof TeamsError && err.permanent) {
      deps.log.warn(
        { status: err.status, code: err.code },
        "teams notification refused for good, not retried",
      );
      return;
    }
    throw err;
  }
  deps.log.info({}, "teams notification sent");
}

/** Registers the queue and its worker, and opens the outbox. Called once, from `buildApp`. */
export async function registerNotificationJobs(
  app: FastifyInstance,
  queue: JobQueue,
  config: AppConfig,
): Promise<void> {
  await queue.createQueue(NOTIFICATION_DELIVERY_QUEUE, {
    retryLimit: 5,
    retryBackoff: true,
    retryDelay: 30,
  });
  const teams = teamsEnabled(config);
  const deps: DeliveryDeps = {
    db: app.db,
    webUrl: config.WEB_URL,
    mailer: createMailer(config, app.log),
    teams: teams ? createTeamsClient(config) : null,
    teamsAppId: config.TEAMS_CLIENT_ID,
    tenants: config.TEAMS_ALLOWED_TENANTS,
    log: app.log,
  };
  await queue.work<DeliveryJob>(NOTIFICATION_DELIVERY_QUEUE, async (job) => {
    try {
      // Every line `deliver` writes names the delivery as `deliveryLog` says, and nothing more.
      await deliver({ ...deps, log: app.log.child(deliveryLog(job.payload.kind, { userId: job.userId })) }, job);
    } catch (err) {
      app.log.warn({ ...deliveryLog(job.payload.kind, { userId: job.userId, err }), channel: job.channel }, "notification delivery failed");
      // What records it next (the queue's own log, pg-boss's output) gets no more than the line above.
      throw deliveryError(job.payload.kind, err);
    }
  });
  openOutbox({ queue, teams, log: app.log });
  app.addHook("onClose", async () => closeOutbox());
}

/**
 * The notification's scheduled task (ADR-006, D10): the
 * `deadline_approaching` scan (ADR-030 §d). A reminder due "24 hours before"
 * needs no one-second cadence; the scan is idempotent (its markers are the
 * claim), so a late or repeated pass costs nothing and a restart catches up.
 */
export const NOTIFICATION_TASKS: ScheduledTask[] = [
  {
    key: "notifications.deadline_reminders",
    defaultIntervalMinutes: 1,
    run: async (app) =>
      `${(await sendDeadlineReminders(app.db, app.clock.now(), app.log)).length} reminders sent`,
  },
];
