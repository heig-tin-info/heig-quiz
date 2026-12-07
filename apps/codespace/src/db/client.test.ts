/**
 * The drizzle-kit migrations are the only source of the physical schema since
 * V1 (`git/db.ts` is gone). This test asserts that the database opened by
 * `openDb` does carry the four entities of the framing document, and that
 * `push_events` — the table written by P3 — has not drifted.
 *
 * Fifth table since the classroom integration: `launch_tokens_used`. It is not
 * an entity of the framing document but a uniqueness register — a consumed
 * `jti` and its expiry date — whose primary key *is* the single-use guarantee
 * of the launch token.
 *
 * Sixth since ADR-089: `closed_sittings`, the durable revocation of a kiosk
 * sitting's exam cookies. Seventh since ADR-146: `admitted_images`, the
 * images the portal may run.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { migrationsFolder, openDb } from "./client.js";
import { assignments, pushEvents, sessions, users } from "./schema.js";

describe("migrations", () => {
  it("creates exactly the four entities of the framing document, plus the token register, the closed sittings and the admitted images", () => {
    const handle = openDb(":memory:");
    const rows = handle.db.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' ORDER BY name",
    );
    expect(rows.map((r) => r.name)).toEqual([
      "admitted_images",
      "assignments",
      "closed_sittings",
      "launch_tokens_used",
      "push_events",
      "sessions",
      "users",
    ]);
    handle.close();
  });

  it("keeps the columns the Git channel writes", () => {
    const handle = openDb(":memory:");
    const columns = handle.db
      .all<{ name: string }>("PRAGMA table_info(push_events)")
      .map((c) => c.name);
    for (const expected of [
      "id",
      "session_id",
      "student",
      "assignment",
      "ref",
      "sha",
      "old_sha",
      "received_at",
      "state",
      "attempts",
      "next_attempt_at",
      "relayed_at",
      "last_error",
    ]) {
      expect(columns).toContain(expected);
    }
    handle.close();
  });

  it("accepts the four entities and their constraints", () => {
    const handle = openDb(":memory:");
    const now = new Date();
    handle.db
      .insert(users)
      .values({
        id: "u1",
        oidcSub: "sub",
        login: "student",
        email: "s@x",
        displayName: "S",
        role: "student",
        createdAt: now,
      })
      .run();
    handle.db
      .insert(assignments)
      .values({
        id: "tp",
        title: "TP",
        mode: "lab",
        beks: ["a", "b"],
        createdAt: now,
      })
      .run();
    handle.db
      .insert(sessions)
      .values({
        id: "s1",
        userId: "u1",
        student: "student",
        assignmentId: "tp",
        volumeDir: "/v",
        state: "running",
        createdAt: now,
        lastSeen: now,
        cookieToken: "t",
        sebVerified: false,
      })
      .run();
    handle.db
      .insert(pushEvents)
      .values({
        id: "p1",
        sessionId: "s1",
        student: "student",
        assignment: "tp",
        ref: "refs/heads/main",
        sha: "a".repeat(40),
        oldSha: null,
        receivedAt: now,
      })
      .run();

    // The JSON comes back typed, not as a string.
    const assignment = handle.db.select().from(assignments).get();
    expect(assignment?.beks).toEqual(["a", "b"]);
    // The timestamps come back as Date, not as numbers.
    expect(handle.db.select().from(sessions).get()?.lastSeen).toBeInstanceOf(Date);

    // Foreign key: a session without an assignment is refused.
    expect(() =>
      handle.db
        .insert(sessions)
        .values({
          id: "s2",
          userId: "u1",
          student: "student",
          assignmentId: "nonexistent",
          volumeDir: "/v",
          state: "running",
          createdAt: now,
          lastSeen: now,
          cookieToken: "t",
          sebVerified: false,
        })
        .run(),
    ).toThrow();

    // Uniqueness of the institutional identifier: two accounts do not share a
    // volume directory.
    expect(() =>
      handle.db
        .insert(users)
        .values({
          id: "u2",
          oidcSub: "other",
          login: "student",
          email: "s2@x",
          displayName: "S2",
          role: "student",
          createdAt: now,
        })
        .run(),
    ).toThrow();

    handle.close();
  });

  it("0008 drops the rollback-only assignments.image and keeps every row, its session included", () => {
    // A database as the portal left it at 0007: the journal cut there.
    const dir = mkdtempSync(join(tmpdir(), "codespace-0008-"));
    const at0007 = join(dir, "drizzle");
    cpSync(migrationsFolder(), at0007, { recursive: true });
    const journalPath = join(at0007, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
    const cut = journal.entries.findIndex((e) => e.tag === "0008_drop_assignment_image");
    expect(cut).toBeGreaterThan(0);
    writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut) }));
    const path = join(dir, "codespace.sqlite");
    const imageRef = `ghcr.io/heig/lab@sha256:${"c".repeat(64)}`;
    try {
      const before = openDb(path, { migrationsFolder: at0007 });
      before.db.run(sql`INSERT INTO users (id, oidc_sub, login, email, role, created_at) VALUES ('u1', 'sub', 'student', 's@x', 'student', 0)`);
      before.db.run(
        sql`INSERT INTO assignments (id, title, mode, image, image_ref, upload_pack, beks, refresh_on_open, created_at)
            VALUES ('tp', 'TP', 'lab', 'codespace/c-dev:4.137.0', ${imageRef}, 1, '["k"]', 1, 0)`,
      );
      before.db.run(
        sql`INSERT INTO sessions (id, user_id, student, assignment_id, volume_dir, state, created_at, last_seen, cookie_token, image)
            VALUES ('s1', 'u1', 'student', 'tp', '/v', 'running', 0, 0, 't', 'codespace/c-dev:4.137.0')`,
      );
      before.close();

      const after = openDb(path);
      const columns = after.db.all<{ name: string }>("PRAGMA table_info(assignments)").map((c) => c.name);
      expect(columns).not.toContain("image");
      expect(columns).toContain("image_ref");
      expect(after.db.select().from(assignments).get()).toMatchObject({ id: "tp", imageRef, beks: ["k"], refreshOnOpen: true });
      // The session's own image is another column, untouched; its foreign key still holds.
      expect(after.db.select().from(sessions).get()).toMatchObject({ id: "s1", assignmentId: "tp", image: "codespace/c-dev:4.137.0" });
      expect(after.db.all("PRAGMA foreign_key_check")).toEqual([]);
      // A new assignment needs no image.
      after.db.insert(assignments).values({ id: "tp2", title: "TP2", createdAt: new Date() }).run();
      after.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("0009 drops heig-classroom's assignment columns and keeps every row, the session's own target repository included", () => {
    // A database as the portal left it at 0008: the journal cut there.
    const dir = mkdtempSync(join(tmpdir(), "codespace-0009-"));
    const at0008 = join(dir, "drizzle");
    cpSync(migrationsFolder(), at0008, { recursive: true });
    const journalPath = join(at0008, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
    const cut = journal.entries.findIndex((e) => e.tag === "0009_drop_assignment_compat");
    expect(cut).toBeGreaterThan(0);
    writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut) }));
    const path = join(dir, "codespace.sqlite");
    const targetRepo = { fullName: "org/tp-student", defaultBranch: "main" };
    try {
      const before = openDb(path, { migrationsFolder: at0008 });
      before.db.run(sql`INSERT INTO users (id, oidc_sub, login, email, role, created_at) VALUES ('u1', 'sub', 'student', 's@x', 'student', 0)`);
      // What Quiz's sync wrote: upload-pack on, no target on the assignment.
      before.db.run(
        sql`INSERT INTO assignments (id, title, mode, upload_pack, target_repo, target_repo_pattern, beks, refresh_on_open, created_at)
            VALUES ('tp', 'TP', 'lab', 1, NULL, NULL, '["k"]', 1, 0)`,
      );
      before.db.run(
        sql`INSERT INTO sessions (id, user_id, student, assignment_id, volume_dir, state, created_at, last_seen, cookie_token, target_repo)
            VALUES ('s1', 'u1', 'student', 'tp', '/v', 'running', 0, 0, 't', ${JSON.stringify(targetRepo)})`,
      );
      before.close();

      const after = openDb(path);
      const columns = after.db.all<{ name: string }>("PRAGMA table_info(assignments)").map((c) => c.name);
      for (const gone of ["upload_pack", "target_repo", "target_repo_pattern"]) expect(columns).not.toContain(gone);
      expect(after.db.select().from(assignments).get()).toMatchObject({ id: "tp", beks: ["k"], refreshOnOpen: true });
      // The session's target repository is another column, untouched; its foreign key still holds.
      expect(after.db.select().from(sessions).get()).toMatchObject({ id: "s1", assignmentId: "tp", targetRepo });
      expect(after.db.all("PRAGMA foreign_key_check")).toEqual([]);
      after.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("is replayable: opening twice does not replay the migrations", () => {
    const first = openDb(":memory:");
    first.close();
    const second = openDb(":memory:");
    expect(second.db.all("SELECT 1 AS ok")).toEqual([{ ok: 1 }]);
    second.close();
  });
});
