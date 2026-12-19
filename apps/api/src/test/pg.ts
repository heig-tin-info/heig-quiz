/**
 * A REAL PostgreSQL, for what PGlite cannot show: two transactions at once.
 * PGlite has one connection and runs one transaction at a time, so a lost
 * update between two writers never happens there; a `*.pg.test.ts` file
 * runs its writers on two pools of a real server instead.
 *
 * `TEST_PG_URL` names a disposable server whose role may CREATE DATABASE
 * (`docker-compose.dev.yml`'s, CI's `postgres` service); unset, the
 * `*.pg.test.ts` files skip (`describe.skipIf(!hasPg)`). Each file gets a
 * database of its own, migrated with the real chain through `createDb`'s
 * migrator, and dropped at the end.
 *
 * The interleaving is driven by locks, never by sleeping: a third
 * connection holds a row lock that writer `a` will wait on (`hold`); `a`
 * starts and the test waits until PostgreSQL reports it blocked
 * (`blocked`, from `pg_blocking_pids`); writer `b` starts and is seen
 * blocked in turn (on `a`, or on the held lock); the lock is released and
 * both settle. What each writer had read by then is fixed by where it
 * blocked, whatever the scheduler does next.
 */
import { randomUUID } from "node:crypto";

import pg from "pg";

import { createDb, type Db } from "../db/client.js";
import { MIGRATIONS_DIR } from "../paths.js";

const TEST_PG_URL = process.env["TEST_PG_URL"] ?? "";

/** Whether the run names a PostgreSQL server: the `*.pg.test.ts` files skip otherwise. */
export const hasPg = TEST_PG_URL.startsWith("postgres");

/** How long `blocked` waits for a writer to queue on a lock before it fails the test. */
const BLOCKED_TIMEOUT_MS = 10_000;

export interface PgTestDatabase {
  /** The database's URL: `testServer({ DATABASE_URL: url })` runs the application on it. */
  url: string;
  /** A handle on a pool of its own, its connections named `name` in `pg_stat_activity`. */
  connect: (name: string) => Db;
  /**
   * Runs `statement` (a `SELECT … FOR SHARE`, `FOR UPDATE`…) in a
   * transaction left open on a connection of its own: the lock is held
   * until `release` commits it.
   */
  hold: (statement: string, params?: unknown[]) => Promise<{ release: () => Promise<void> }>;
  /** Resolves once a connection named `name` waits on a lock; fails after {@link BLOCKED_TIMEOUT_MS}. */
  blocked: (name: string) => Promise<void>;
  /** Ends every pool and drops the database. */
  drop: () => Promise<void>;
}

/** `TEST_PG_URL` with another database, and a name for its connections. */
function urlOf(database: string, applicationName?: string): string {
  const url = new URL(TEST_PG_URL);
  url.pathname = `/${database}`;
  if (applicationName) url.searchParams.set("application_name", applicationName);
  return url.toString();
}

/** A fresh, migrated database on `TEST_PG_URL`'s server. */
export async function pgTestDatabase(): Promise<PgTestDatabase> {
  const name = `quiz_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const admin = new pg.Client({ connectionString: TEST_PG_URL });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  const url = urlOf(name);
  const migrator = createDb(url);
  try {
    await migrator.migrate(MIGRATIONS_DIR);
  } catch (err) {
    await migrator.close();
    await dropDatabase(name);
    throw err;
  }
  await migrator.close();
  // The production wiring, as testDatabase() gives it (test/db.ts); imported
  // here, at the call, for the same reason: a file that mocks a module the
  // drill service pulls in must have finished loading first.
  const { registerDrillHooks } = await import("../modules/drill/service.js");
  registerDrillHooks();

  const closers: (() => Promise<void>)[] = [];
  // The lock holder and the observer: two connections, since a transaction
  // reads `pg_stat_activity` once and keeps that snapshot to its end.
  const control = new pg.Pool({ connectionString: urlOf(name, "quiz-test-control"), max: 2 });
  closers.push(() => control.end());

  return {
    url,
    connect(applicationName) {
      const handle = createDb(urlOf(name, applicationName));
      closers.push(handle.close);
      return handle.db;
    },
    async hold(statement, params = []) {
      const client = await control.connect();
      await client.query("BEGIN");
      await client.query(statement, params);
      return {
        async release() {
          await client.query("COMMIT");
          client.release();
        },
      };
    },
    async blocked(applicationName) {
      const until = Date.now() + BLOCKED_TIMEOUT_MS;
      for (;;) {
        const { rowCount } = await control.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1 AND cardinality(pg_blocking_pids(pid)) > 0",
          [applicationName],
        );
        if (rowCount) return;
        if (Date.now() > until) throw new Error(`connection ${applicationName} never waited on a lock`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
    async drop() {
      for (const close of closers.reverse()) await close();
      await dropDatabase(name);
    },
  };
}

async function dropDatabase(name: string): Promise<void> {
  const admin = new pg.Client({ connectionString: TEST_PG_URL });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}
