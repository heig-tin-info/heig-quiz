/**
 * The contract step of paper variants, `0169_drop_evaluation_paper_seed`
 * (ADR-148, decision 2), read from the shipped SQL on a database where the
 * column is back. Its backfill is `0164`'s statement: every `paper_seed`
 * without its variant 1 becomes one with no values; a variant 1 already
 * there is kept; an evaluation never printed gets nothing. Then the column
 * is gone.
 */
import { readFileSync } from "node:fs";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { testDatabase } from "../test/db.js";
import { seedLive } from "../test/live.js";
import { paperVariants } from "./schema.js";

const MIGRATION = new URL("../../drizzle/0169_drop_evaluation_paper_seed.sql", import.meta.url);

let client: PGlite;
const ids = { printed: "", never: "", already: "" };

beforeAll(async () => {
  const database = await testDatabase();
  client = database.client;
  const { db } = database;
  for (const key of Object.keys(ids) as (keyof typeof ids)[]) {
    ids[key] = (await seedLive(db, { students: 0, questions: 0 })).evaluationId;
  }
  // `0169` undone: the column as the migration finds it.
  await client.exec(`ALTER TABLE "evaluations" ADD COLUMN "paper_seed" integer`);
  await client.query(`UPDATE "evaluations" SET "paper_seed" = 1234567 WHERE "id" = $1`, [ids.printed]);
  await client.query(`UPDATE "evaluations" SET "paper_seed" = 7654321 WHERE "id" = $1`, [ids.already]);
  await db.insert(paperVariants).values({ evaluationId: ids.already, number: 1, seed: 42 });
  await client.exec(readFileSync(MIGRATION, "utf8"));
});

describe("0169_drop_evaluation_paper_seed", () => {
  it("makes every seed still without its variant 1 one, with no values, then drops the column", async () => {
    const { rows } = await client.query<{ evaluation_id: string; number: number; seed: number; instances: unknown }>(
      `SELECT "evaluation_id", "number", "seed", "instances" FROM "paper_variants" WHERE "evaluation_id" = ANY($1)`,
      [Object.values(ids)],
    );
    const byId = new Map(rows.map((row) => [row.evaluation_id, row]));
    expect(rows).toHaveLength(2);
    expect(byId.get(ids.printed)).toEqual({ evaluation_id: ids.printed, number: 1, seed: 1234567, instances: {} });
    expect(byId.get(ids.already)).toMatchObject({ number: 1, seed: 42 });
    expect(byId.has(ids.never)).toBe(false);
    const columns = await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'evaluations' AND column_name = 'paper_seed'`,
    );
    expect(columns.rows).toEqual([]);
  });
});
