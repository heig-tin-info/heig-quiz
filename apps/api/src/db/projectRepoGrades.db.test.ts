/**
 * `project_repo_grades` against the real migrations: `writeGrades`, its one
 * writer (exact points, a sparse row, an adjustment written and cleared
 * whole), and the contract step of the database remediation's Phase 4
 * (`0168_contract_project_repo_grades`), read from the shipped SQL: it drops
 * `project_repos`' old grading columns and the triggers of `0151` that kept
 * them equal, and leaves every value of `project_repo_grades` as it was.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import type { Db } from "./client.js";
import { projectRepoGrades, projectRepos } from "./schema.js";
import { writeGrades } from "../modules/project/repoGrades.js";
import { testDatabase } from "../test/db.js";
import { seedLive } from "../test/live.js";
import { gradedProject, repoGradesRow } from "../test/project.js";

const statements = (file: string) => readFileSync(new URL(`../../drizzle/${file}`, import.meta.url), "utf8").split("--> statement-breakpoint");

/**
 * `0168` undone: `project_repos` as the migration finds it in production —
 * the old columns, their check and foreign keys, and `0151`'s two functions
 * and triggers as shipped, which copy every write of the new table there.
 */
const UNDO = `
  ALTER TABLE "project_repos"
    ADD COLUMN "teacher_points" double precision, ADD COLUMN "teacher_max" double precision,
    ADD COLUMN "teacher_comment" text,
    ADD COLUMN "teacher_graded_by" uuid CONSTRAINT "project_repos_teacher_graded_by_users_id_fk" REFERENCES "users"("id"),
    ADD COLUMN "teacher_graded_at" timestamp with time zone,
    ADD COLUMN "grade_adjust_kind" text, ADD COLUMN "grade_adjust_value" double precision,
    ADD COLUMN "grade_adjust_base" double precision, ADD COLUMN "grade_adjust_comment" text,
    ADD COLUMN "grade_adjusted_by" uuid CONSTRAINT "project_repos_grade_adjusted_by_users_id_fk" REFERENCES "users"("id"),
    ADD COLUMN "grade_adjusted_at" timestamp with time zone,
    ADD COLUMN "released_points" double precision, ADD COLUMN "released_max" double precision,
    ADD COLUMN "released_grade" double precision, ADD COLUMN "released_comment" text,
    ADD COLUMN "released_adjustment_comment" text,
    ADD CONSTRAINT "project_repos_grade_adjust_whole" CHECK (num_nonnulls("grade_adjust_kind", "grade_adjust_value",
      "grade_adjust_base", "grade_adjust_comment", "grade_adjusted_by", "grade_adjusted_at") IN (0, 6));
  ${statements("0151_project_repo_grades.sql")
    .filter((s) => /CREATE (FUNCTION|TRIGGER)/.test(s))
    .join("\n")}`;

/** The sixteen old columns, as `UNDO` re-adds them. */
const OLD_COLUMNS = [...UNDO.matchAll(/ADD COLUMN "(\w+)"/g)].map((m) => m[1]!);

const NOW = new Date("2026-11-21T10:00:00Z");

let db: Db;
let client: PGlite;
let classroomId: string;
let teacherId: string;
let studentId: string;

/** A bare repository of its own project: no grading. */
async function repo(): Promise<string> {
  const project = await gradedProject(db, { classroomId, name: "Lab", createdBy: teacherId, released: false });
  const id = randomUUID();
  await db.insert(projectRepos).values({ id, projectId: project.id, userId: studentId, acceptedAt: NOW });
  return id;
}

/** A point column as stored, exactly. */
async function exact(repoId: string, column: string): Promise<string | null> {
  const { rows } = await client.query<{ v: string | null }>(`SELECT ${column}::text AS v FROM project_repo_grades WHERE repo_id = $1`, [repoId]);
  return rows[0]?.v ?? null;
}

const write = (repoId: string, values: Parameters<typeof writeGrades>[2]) => db.transaction((tx) => writeGrades(tx, repoId, values));

beforeAll(async () => {
  ({ db, client } = await testDatabase());
  const seeded = await seedLive(db, { students: 1, questions: 0 });
  classroomId = seeded.classroomId;
  teacherId = seeded.teacherId;
  studentId = seeded.studentIds[0]!;
});

describe("writeGrades", () => {
  it("keeps a JavaScript number exactly", async () => {
    const id = await repo();
    await write(id, { teacherPoints: 1 / 3, teacherMax: 1, teacherComment: "A third", teacherGradedBy: teacherId, teacherGradedAt: NOW });
    expect((await repoGradesRow(db, id))!.teacherPoints).toBe(1 / 3);
    expect(await exact(id, "teacher_points")).toBe("0.3333333333333333");
  });

  it("writes an adjustment whole, refuses half of one, and deletes the row once cleared", async () => {
    const id = await repo();
    const adjustment = { gradeAdjustKind: "relative", gradeAdjustValue: -0.5, gradeAdjustBase: 5.5, gradeAdjustComment: "Late", gradeAdjustedBy: teacherId, gradeAdjustedAt: NOW } as const;
    await write(id, adjustment);
    await expect(db.update(projectRepoGrades).set({ gradeAdjustComment: null }).where(eq(projectRepoGrades.repoId, id))).rejects.toThrow();
    await write(id, Object.fromEntries(Object.keys(adjustment).map((key) => [key, null])));
    expect(await repoGradesRow(db, id)).toBeUndefined();
  });

  it("clears a group without creating a row, and without touching another group", async () => {
    const cleared = { teacherPoints: null, teacherMax: null, teacherComment: null, teacherGradedBy: null, teacherGradedAt: null };
    const bare = await repo();
    await write(bare, cleared);
    expect(await repoGradesRow(db, bare)).toBeUndefined();

    const graded = await repo();
    await write(graded, { teacherPoints: 6, teacherMax: 10, teacherComment: "Ok", teacherGradedBy: teacherId, teacherGradedAt: NOW });
    await write(graded, { releasedPoints: 6, releasedMax: 10, releasedGrade: 4 });
    await write(graded, cleared);
    expect(await repoGradesRow(db, graded)).toMatchObject({ teacherPoints: null, releasedPoints: 6, releasedGrade: 4 });
  });

  it("goes with its repository", async () => {
    const id = await repo();
    await write(id, { releasedPoints: 8, releasedMax: 10, releasedGrade: 4.5 });
    await db.delete(projectRepos).where(eq(projectRepos.id, id));
    expect(await repoGradesRow(db, id)).toBeUndefined();
  });
});

describe("0168_contract_project_repo_grades", () => {
  const table = async () => (await client.query<{ row: string }>(`SELECT g::text AS row FROM project_repo_grades g ORDER BY repo_id`)).rows.map((r) => r.row);

  it("drops the old columns, their check and keys, the triggers and their functions, and keeps every grade", async () => {
    await client.exec(UNDO);
    // Production before the contract: the grading in both copies, a noisy float8 sum among it.
    const [released, adjusted] = [await repo(), await repo()];
    await write(released, { releasedPoints: 0.1 + 0.2, releasedMax: 20, releasedGrade: 4.4, releasedComment: "Well done" });
    await write(adjusted, { gradeAdjustKind: "absolute", gradeAdjustValue: 5, gradeAdjustBase: 4.6, gradeAdjustComment: "Pinned", gradeAdjustedBy: teacherId, gradeAdjustedAt: NOW });
    const { rows: copied } = await client.query(`SELECT released_points FROM project_repos WHERE id = $1`, [released]);
    expect(copied).toEqual([{ released_points: 0.1 + 0.2 }]);
    const before = await table();

    await client.transaction(async (tx) => {
      for (const statement of statements("0168_contract_project_repo_grades.sql")) await tx.exec(statement);
    });

    expect(await table()).toEqual(before);
    expect(await exact(released, "released_points")).toBe("0.30000000000000004");
    expect(OLD_COLUMNS).toHaveLength(16);
    const { rows: columns } = await client.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'project_repos' AND column_name = ANY($1)`,
      [OLD_COLUMNS],
    );
    expect(columns).toEqual([]);
    const { rows: leftovers } = await client.query(
      `SELECT tgname AS name FROM pg_trigger WHERE tgname LIKE 'project_repo_grades_%'
       UNION ALL SELECT proname FROM pg_proc WHERE proname LIKE 'project_repo_grades_%'
       UNION ALL SELECT conname FROM pg_constraint WHERE conrelid = 'project_repos'::regclass
         AND conname IN ('project_repos_grade_adjust_whole', 'project_repos_teacher_graded_by_users_id_fk', 'project_repos_grade_adjusted_by_users_id_fk')`,
    );
    expect(leftovers).toEqual([]);
    // The code writes on: no trigger left to reach a dropped column.
    await write(adjusted, { teacherPoints: 3, teacherMax: 4, teacherComment: "After", teacherGradedBy: teacherId, teacherGradedAt: NOW });
    expect(await repoGradesRow(db, adjusted)).toMatchObject({ teacherPoints: 3, gradeAdjustValue: 5 });
  });
});
