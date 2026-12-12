/**
 * The door between `notify` and the job queue (ADR-030).
 *
 * `notify` is called with a database handle and nothing else — from a route,
 * from a service, from a job — so it cannot reach `app.boss` itself. The
 * outbox is opened once at boot by `registerNotificationJobs`, with the
 * queue; until then (a test, `JOBS_DISABLED=1`, a queue that failed to start)
 * it is closed and an external delivery is simply not made: the bell row
 * stands on its own, and nothing is ever sent inline instead.
 *
 * Enqueuing never throws into the caller. A notification that cannot leave
 * is logged; the business action that caused it has already happened.
 */
import { isDiscreetKind, type NotificationKind, type NotificationPayload } from "@quiz/contracts";

import type { JobQueue } from "../../jobs.js";
import { errorClass } from "../../serviceHealth.js";

export const NOTIFICATION_DELIVERY_QUEUE = "notifications.deliver";

/** The channels that leave the platform; the bell is a row, not a job. */
export type ExternalChannel = "email" | "teams";

/**
 * One delivery: whom, where, and the payload itself — ids and titles, the
 * same as the bell's, so a job never has to find a row the user may have
 * turned off or deleted.
 */
export interface DeliveryJob {
  userId: string;
  channel: ExternalChannel;
  payload: NotificationPayload;
}

interface Log {
  error(obj: object, msg: string): void;
}

interface Outbox {
  queue: JobQueue;
  /** The Teams channel is configured on this platform. */
  teams: boolean;
  log: Log;
}

/**
 * A delivery's error as anything may record it, a log line or the queue (its
 * own log, pg-boss's output): itself, or for a discreet kind (F-SURV-20) a
 * new error that says only its class, which never carries an address or a
 * database key. The one place the discreet rule of the delivery lives.
 */
export function deliveryError(kind: NotificationKind | string, err: unknown): unknown {
  return isDiscreetKind(kind as NotificationKind) ? new Error(`notification delivery failed: ${errorClass(err)}`) : err;
}

/**
 * What a log line of a delivery says of it: the kind, the account (never
 * for a discreet kind) and the error ({@link deliveryError}); the kind
 * stays, so a failure is still counted. The delivery worker binds it to the
 * logger it hands `deliver`, so every line it writes carries it.
 */
export function deliveryLog(kind: NotificationKind | string, { userId, err }: { userId?: string; err?: unknown } = {}): Record<string, unknown> {
  return {
    kind,
    ...(userId === undefined || isDiscreetKind(kind as NotificationKind) ? {} : { userId }),
    ...(err === undefined ? {} : { err: deliveryError(kind, err) }),
  };
}

let outbox: Outbox | null = null;

export function openOutbox(next: Outbox): void {
  outbox = next;
}

export function closeOutbox(): void {
  outbox = null;
}

/** Whether a Teams delivery would be enqueued at all (the link check is skipped otherwise). */
export function teamsOpen(): boolean {
  return outbox?.teams === true;
}

/** Enqueues one job per channel; returns the channels actually enqueued. */
export async function enqueueDeliveries(
  userId: string,
  payload: NotificationPayload,
  channels: readonly ExternalChannel[],
): Promise<ExternalChannel[]> {
  const box = outbox;
  if (!box) return [];
  const sent: ExternalChannel[] = [];
  for (const channel of channels) {
    if (channel === "teams" && !box.teams) continue;
    try {
      await box.queue.send<DeliveryJob>(NOTIFICATION_DELIVERY_QUEUE, { userId, channel, payload });
      sent.push(channel);
    } catch (err) {
      box.log.error({ ...deliveryLog(payload.kind, { userId, err }), channel }, "notification enqueue failed");
    }
  }
  return sent;
}
