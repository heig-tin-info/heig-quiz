import { eq, inArray, sql } from "drizzle-orm";

import type { AdminScheduledTask } from "@quiz/contracts";

import type { Db } from "../../db/client.js";
import { scheduledTasks } from "../../db/schema.js";
import type { ScheduledTask } from "../../ticker.js";
import { TASK_SCHEDULES } from "./schedules.js";

type Schedule = Pick<ScheduledTask, "key" | "defaultIntervalMinutes">;
const t = scheduledTasks;

const columns = {
  key: t.key,
  enabled: t.enabled,
  intervalMinutes: t.intervalMinutes,
  lastRunAt: t.lastRunAt,
  lastStatus: t.lastStatus,
  lastMessage: t.lastMessage,
  lastDurationMs: t.lastDurationMs,
  lastOkAt: t.lastOkAt,
  nextRunAt: sql`CASE WHEN ${t.enabled}
    THEN coalesce(${t.lastRunAt} + make_interval(mins => ${t.intervalMinutes}), now()) END`.mapWith(
    (v: string | Date | null) => (v === null ? null : new Date(v)),
  ),
};

type Row = typeof scheduledTasks.$inferSelect & { nextRunAt: Date | null };

function toWire(task: Schedule, row: Row): AdminScheduledTask {
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  return {
    key: task.key,
    enabled: row.enabled,
    intervalMinutes: row.intervalMinutes,
    defaultIntervalMinutes: task.defaultIntervalMinutes,
    lastRunAt: iso(row.lastRunAt),
    lastStatus: row.lastStatus,
    lastMessage: row.lastMessage,
    lastDurationMs: row.lastDurationMs,
    lastOkAt: iso(row.lastOkAt),
    nextRunAt: iso(row.nextRunAt),
  };
}

/** The catalog joined to its rows, in the catalog's order. */
export async function listScheduledTasks(
  db: Db,
  catalog: readonly Schedule[] = TASK_SCHEDULES,
): Promise<AdminScheduledTask[]> {
  if (catalog.length === 0) return [];
  const rows = await db
    .select(columns)
    .from(scheduledTasks)
    .where(inArray(t.key, catalog.map((task) => task.key)));
  const byKey = new Map(rows.map((row) => [row.key, row]));
  return catalog.flatMap((task) => {
    const row = byKey.get(task.key);
    return row ? [toWire(task, row)] : [];
  });
}

/** One task joined to its row; `undefined` without a row. */
export async function scheduledTaskRow(
  db: Db,
  task: Schedule,
): Promise<AdminScheduledTask | undefined> {
  const [row] = await db.select(columns).from(scheduledTasks).where(eq(t.key, task.key));
  return row ? toWire(task, row) : undefined;
}
