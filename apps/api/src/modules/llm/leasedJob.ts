/**
 * The shell of an LLM job a member of the staff launches on one row (the
 * contestation analysis of ADR-139 §14, the survey analysis of ADR-153
 * §22): a lease on the row, one job without retry, one model call billed
 * to the launcher, the result stored by compare-and-set on the lease, a
 * failure recorded on the row, never shown as a result.
 *
 * - {@link llmLease}: the row's lease — whether it holds (`live`), its SQL
 *   negation for the launch's conditional write (`free`), the job's own
 *   predicate (`held`), and its release with the failure.
 * - {@link runLlmJob}: the held check, a null model's release, the module's
 *   `read`, its `call`, its `store`; the release on anything but a stored
 *   result. A store that throws (a database error, whose message carries
 *   the statement's parameters, the model's text among them) is logged by
 *   its code alone and released as `grader_error`.
 * - {@link sendLlmJob}: the queue, or (no queue: `JOBS_DISABLED=1`, the
 *   tests) the job run here; a send that fails gives the lease back.
 *
 * Each module keeps what is its own: the launch's checks, what the model
 * reads, the call, and how a result is stored.
 */
import type { FastifyInstance } from "fastify";
import { and, eq, getTableColumns, isNull, lt, or, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

import type { LlmFailure } from "@quiz/domain";

import type { Db } from "../../db/client.js";
import { LLM_COMPLETE_MAX_MS } from "./anthropic.js";
import { llmFailure, type GradingLlm } from "./service.js";

/**
 * How long the lease of a job that makes one model call holds: past it,
 * the job is taken for dead and another may start. It outlasts the call
 * (`LLM_COMPLETE_MAX_MS`: 60 s, the SDK's one retry, and the gateway's one
 * resend of a reply its schema refused) by two minutes for the database
 * and the job's own reads. A job that does more (a download) adds its
 * bound; outlasting the slowest job keeps a second launch from billing the
 * model twice.
 */
export const LLM_JOB_LEASE_MS = LLM_COMPLETE_MAX_MS + 2 * 60_000;

/** A job's data: at least the lease it holds, the time its launch wrote. */
export interface LeasedJob {
  lease: string;
}

export interface LlmLease<J extends LeasedJob, F extends string> {
  /** Whether a job taken at `since` still holds the lease at `now`. */
  live: (since: Date | null, now: Date) => since is Date;
  /** No job holds the lease at `now`: {@link live}'s negation in SQL, for the launch's conditional write. */
  free: (now: Date) => SQL;
  /** The row's lease is still `job`'s. */
  held: (job: J) => SQL;
  /** Whether the row's lease is still `job`'s, read now. */
  holds: (db: Db, job: J) => Promise<boolean>;
  /** Gives the lease back, with why when the job failed; nothing when it is no longer the job's. */
  release: (db: Db, job: J, failure: F | null) => Promise<void>;
}

/** The property of `table` that holds `column`: an update's `set` names it. */
function keyOf(table: PgTable, column: PgColumn): string {
  const found = Object.entries(getTableColumns(table)).find(([, c]) => c === column);
  if (!found) throw new Error(`no column ${column.name} in its table`);
  return found[0];
}

/** The lease of `table`'s rows: `since` the launch's time, `failure` the last job's reason, `key` the job's row. */
export function llmLease<J extends LeasedJob, F extends string>(spec: {
  table: PgTable;
  id: PgColumn;
  since: PgColumn;
  failure: PgColumn;
  ms: number;
  key: (job: J) => string;
}): LlmLease<J, F> {
  const { table, id, since, failure, ms, key } = spec;
  const sinceKey = keyOf(table, since);
  const failureKey = keyOf(table, failure);
  const held = (job: J) => and(eq(id, key(job)), eq(since, new Date(job.lease)))!;
  return {
    live: (at, now): at is Date => at !== null && now.getTime() - at.getTime() < ms,
    free: (now) => or(isNull(since), lt(since, new Date(now.getTime() - ms)))!,
    held,
    holds: async (db, job) => (await db.select({ id }).from(table).where(held(job))).length > 0,
    release: async (db, job, reason) => {
      await db
        .update(table)
        .set({ [sinceKey]: null, [failureKey]: reason } as never)
        .where(held(job));
    },
  };
}

/** What a module's `read` gives: the request to send, a failure to record, or nothing to do (`dropped`: the lease given back with no failure). */
export type LlmJobRead<R, F extends string> = { request: R } | { failure: F } | "dropped";

/** What a module's `store` gives: the result kept (`kept`, the lease given back with it), or why not. */
export type LlmJobStore<S extends string, F extends string> = { kept: S } | "dropped" | F;

/** The steps of one job: its name and row for the logs, then what it reads, asks and stores. */
export interface LlmJobSteps<F extends string, R, O, S extends string> {
  what: string;
  subject: Record<string, string>;
  read: () => Promise<LlmJobRead<R, F>>;
  call: (llm: GradingLlm, request: R) => Promise<O>;
  store: (outcome: O, request: R) => Promise<LlmJobStore<S, F>>;
}

/**
 * Runs a leased job: nothing when the lease is no longer the job's; the
 * lease given back with `llm_not_configured` without a model; then `read`,
 * `call` (its error mapped by `llmFailure`) and `store`. Anything but a
 * kept result gives the lease back, with the failure when there is one.
 */
export async function runLlmJob<J extends LeasedJob, F extends string, R, O, S extends string>(
  app: FastifyInstance,
  lease: LlmLease<J, F | LlmFailure>,
  job: J,
  steps: LlmJobSteps<F, R, O, S>,
): Promise<S | "dropped" | F | LlmFailure> {
  if (!(await lease.holds(app.db, job))) return "dropped";
  const llm = app.llm;
  const result = llm ? await settle(app, steps, llm) : "llm_not_configured";
  if (typeof result === "object") return result.kept;
  await lease.release(app.db, job, result === "dropped" ? null : result);
  return result;
}

/** The read, the call and the store, every error made a failure. */
async function settle<F extends string, R, O, S extends string>(
  app: FastifyInstance,
  steps: LlmJobSteps<F, R, O, S>,
  llm: GradingLlm,
): Promise<LlmJobStore<S, F | LlmFailure>> {
  let read: LlmJobRead<R, F>;
  try {
    read = await steps.read();
  } catch (err) {
    app.log.error({ err, ...steps.subject }, `${steps.what} failed`);
    return "grader_error";
  }
  if (read === "dropped") return "dropped";
  if ("failure" in read) return read.failure;
  let outcome: O;
  try {
    outcome = await steps.call(llm, read.request);
  } catch (err) {
    const reason = llmFailure(err);
    if (reason === "grader_error") app.log.error({ err, ...steps.subject }, `${steps.what}: llm call failed`);
    return reason;
  }
  try {
    return await steps.store(outcome, read.request);
  } catch (err) {
    // Never `err` itself: a database error's message carries the statement's parameters, the model's text among them.
    app.log.error({ ...steps.subject, code: errorCode(err) }, `${steps.what}: the result could not be stored`);
    return "grader_error";
  }
}

/** A database error's SQLSTATE, on the error or on its cause (drizzle wraps the driver's): never its message. */
function errorCode(err: unknown): string | null {
  for (let e = err, depth = 0; e && typeof e === "object" && depth < 3; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return null;
}

/**
 * Sends the job to `queue`, or (no queue: `JOBS_DISABLED=1`, the tests)
 * runs it here. A send that fails gives the lease back: no job would ever
 * end it.
 */
export async function sendLlmJob<J extends LeasedJob>(
  app: FastifyInstance,
  queue: string,
  job: J,
  lease: Pick<LlmLease<J, never>, "release">,
  run: () => Promise<unknown>,
): Promise<void> {
  if (!app.boss) {
    await run();
    return;
  }
  try {
    await app.boss.send(queue, job);
  } catch (err) {
    await lease.release(app.db, job, null);
    throw err;
  }
}
