/**
 * The `evaluation` module against the real migrations (PLAN-MVP §8, WP5).
 *
 * What is asserted here is the part a screenshot cannot show: the state
 * machine including the moves it REFUSES, the version freeze of F-EVAL-03,
 * and the two doors that close as soon as a student has an attempt. The
 * guards themselves, on plain rows, are `stateMachine.test.ts`; here, what
 * the service and the routes do with them.
 *
 * One server for the whole file: every test seeds its own course, classroom
 * and evaluation (`seedLive`) and signs in its own accounts, so none sees
 * another's rows.
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TransitionRefusal } from "@quiz/contracts";
import { registerForTests } from "@quiz/registry/server";

import type { Db } from "../../db/client.js";
import {
  attempts,
  coursePools,
  enrollments,
  evaluationItems,
  guestParticipants,
  evaluations,
  pools,
  questions,
} from "../../db/schema.js";
import { type Payload, type TestServer, testServer } from "../../test/http.js";
import { fakeShort } from "../../test/fakeType.js";
import { reload, seedLive } from "../../test/live.js";
import { loadConfig, typeOf, type StoredVersion } from "../pool/config.js";
import * as pollService from "../poll/service.js";
import * as poolService from "../pool/service.js";
import * as service from "./service.js";

let server: TestServer;
let db: Db;
let restore: () => void;

const points = (type: string, version: StoredVersion) =>
  typeOf(type).defaultPoints(loadConfig(type, version));

beforeAll(async () => {
  restore = registerForTests(fakeShort);
  server = await testServer();
  db = server.app.db;
});
afterAll(async () => {
  await server.close();
  restore();
});

/** Gives the evaluation an attempt, which is what freezes its structure. */
async function addAttempt(evaluationId: string, userId: string): Promise<string> {
  const id = randomUUID();
  await db.insert(attempts).values({ id, evaluationId, userId, seed: 1 });
  return id;
}

describe("state machine (§5.1)", () => {
  it("walks draft → scheduled → lobby → running ⇄ paused → closed", async () => {
    const seed = await seedLive(db, { opensAt: new Date(server.clock.now().getTime() + 3_600_000) });
    let row = await reload(db, seed.evaluationId);

    row = await service.transition(db, row, "scheduled", server.clock.now());
    expect(row.state).toBe("scheduled");
    row = await service.transition(db, row, "lobby", server.clock.now());
    expect(row.state).toBe("lobby");
    row = await service.applyState(db, row, "running", server.clock.now());
    expect(row.state).toBe("running");
    expect(row.startedAt).not.toBeNull();
    row = await service.applyState(db, row, "paused", server.clock.now());
    expect(row.pausedAt).not.toBeNull();
    row = await service.applyState(db, row, "running", server.clock.now());
    // Resuming clears the pause instant: nothing downstream has to remember
    // which of two "paused_at" values was the current one.
    expect(row.pausedAt).toBeNull();
    row = await service.applyState(db, row, "closed", server.clock.now());
    expect(row.closedAt).not.toBeNull();
    expect(row.closedBy).toBe("teacher");
  });

  it("keeps when and by whom the run closed through a withdrawn release, and forgets both on draft", async () => {
    const seed = await seedLive(db);
    const closedAt = server.clock.now();
    let row = await service.applyState(db, await reload(db, seed.evaluationId), "closed", closedAt, "server");
    row = await service.applyState(db, row, "released", server.clock.now());
    server.clock.advance(3_600_000);
    // `released → closed` is the withdrawal of the release, not a second end.
    row = await service.applyState(db, row, "closed", server.clock.now());
    expect(row.closedAt!.toISOString()).toBe(closedAt.toISOString());
    expect(row.closedBy).toBe("server");
    row = await service.transition(db, row, "draft", server.clock.now());
    expect(row).toMatchObject({ closedAt: null, closedBy: null });
  });


  /*
   * #152: the ticker opens a scheduled evaluation at `opensAt` and at nothing
   * else, so a schedule without one would park it forever. The refusal names
   * its reason, for the launch step to translate.
   */
  it("refuses to schedule without an opening time, and says so (#152)", async () => {
    const teacher = await server.signIn("teacher");
    const seed = await seedLive(server.app.db, { teacherId: teacher.id });
    const url = `/app/api/evaluations/${seed.evaluationId}`;
    const schedule = () =>
      server.app.inject({
        method: "POST",
        url: `${url}/state`,
        headers: teacher.headers,
        payload: { to: "scheduled" },
      });

    const refused = await schedule();
    expect(refused.statusCode).toBe(409);
    expect(TransitionRefusal.parse(refused.json())).toMatchObject({
      error: "illegal_transition",
      reason: "opens_at_missing",
    });

    const opensAt = new Date(server.clock.now().getTime() + 24 * 3_600_000).toISOString();
    const patched = await server.app.inject({
      method: "PATCH",
      url,
      headers: teacher.headers,
      payload: { opensAt },
    });
    expect(patched.statusCode).toBe(200);
    const scheduled = await schedule();
    expect(scheduled.statusCode).toBe(200);
    expect(scheduled.json()).toMatchObject({ state: "scheduled", opensAt });
  });

  it("counts the roster for the launch checklist, never a staff seat (#152)", async () => {
    const teacher = await server.signIn("teacher");
    const seed = await seedLive(server.app.db, { teacherId: teacher.id, students: 2 });
    const seat = (extra: Partial<typeof enrollments.$inferInsert>) =>
      server.app.db.insert(enrollments).values({
        id: randomUUID(),
        classroomId: seed.classroomId,
        nom: "Nom",
        prenom: "Prénom",
        email: `${randomUUID()}@heig.test`,
        ...extra,
      });
    // One student who never signed in and whom the import flagged, and a
    // staff seat without an account: only the first one counts.
    await seat({ conflictFlag: true });
    await seat({ staff: true });

    const detail = await server.app.inject({
      method: "GET",
      url: `/app/api/evaluations/${seed.evaluationId}`,
      headers: teacher.headers,
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().roster).toEqual({ enrolled: 3, unlinked: 1, conflicts: 1 });
  });


  it("keeps a scheduled evaluation schedulable when it is patched (#178, #254)", async () => {
    const teacher = await server.signIn("teacher");
    const now = server.clock.now();
    const hour = 3_600_000;
    const seed = await seedLive(server.app.db, {
      teacherId: teacher.id,
      durationS: null,
      settings: { timing: "deadline" },
      opensAt: new Date(now.getTime() + hour),
      closesAt: new Date(now.getTime() + 2 * hour),
    });
    await service.applyState(server.app.db, await reload(server.app.db, seed.evaluationId), "scheduled", now);
    const patch = (payload: Record<string, unknown>) =>
      server.app.inject({
        method: "PATCH",
        url: `/app/api/evaluations/${seed.evaluationId}`,
        headers: teacher.headers,
        payload,
      });

    const opens = await patch({ opensAt: now.toISOString() });
    expect(opens.statusCode).toBe(409);
    expect(TransitionRefusal.parse(opens.json()).reason).toBe("opens_at_past");
    const closes = await patch({ closesAt: now.toISOString() });
    expect(closes.statusCode).toBe(409);
    expect(TransitionRefusal.parse(closes.json()).reason).toBe("closes_at_past");
    // The rule is applied to the MERGED row: a timing switched by the patch
    // without the duration it needs is refused as well (#254).
    const noDuration = await patch({ settings: { timing: "duration" } });
    expect(noDuration.statusCode).toBe(409);
    expect(TransitionRefusal.parse(noDuration.json())).toMatchObject({
      reason: "timing_incomplete",
      missing: ["durationS"],
    });
    expect((await patch({ opensAt: new Date(now.getTime() + 1).toISOString() })).statusCode).toBe(200);
  });

  // The rule is `stateMachine.test.ts`'s; this proves `transition` reads the
  // attempt count from the database rather than taking one.
  it("reopens a closed evaluation only while an attempt row does not exist", async () => {
    const seed = await seedLive(db);
    let row = await service.applyState(db, await reload(db, seed.evaluationId), "closed", server.clock.now());
    row = await service.transition(db, row, "draft", server.clock.now());
    expect(row.state).toBe("draft");

    await addAttempt(seed.evaluationId, seed.studentIds[0]!);
    const closed = await service.applyState(db, await reload(db, seed.evaluationId), "closed", server.clock.now());
    await expect(service.transition(db, closed, "draft", server.clock.now())).rejects.toMatchObject({
      code: "illegal_transition",
    });
  });

  it("refuses every operation on a poll (decision D7)", async () => {
    const seed = await seedLive(db);
    await db.update(evaluations).set({ mode: "poll" }).where(eq(evaluations.id, seed.evaluationId));
    const row = await reload(db, seed.evaluationId);
    await expect(service.transition(db, row, "scheduled", server.clock.now())).rejects.toMatchObject({
      code: "not_implemented",
      status: 501,
    });
  });
});

describe("items (F-EVAL-02, F-EVAL-03)", () => {
  it("freezes the published version an item was added on", async () => {
    const seed = await seedLive(db, { questions: 1 });
    const rows = await service.itemRows(db, seed.evaluationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.versionNumber).toBe(1);
    expect(rows[0]!.latestVersionNumber).toBe(1);

    // A second publication does NOT move the item; it only makes it stale.
    const [question] = await db
      .select()
      .from(questions)
      .where(eq(questions.id, seed.questionIds[0]!));
    await poolService.putDraft(db, question!, {
      config: { statement: "Reworded", answer: "answer-q0" },
    });
    await poolService.publishQuestion(db, question!, { userId: seed.teacherId });

    const stale = await service.itemRows(db, seed.evaluationId);
    expect(stale[0]!.versionNumber).toBe(1);
    expect(stale[0]!.latestVersionNumber).toBe(2);
    expect(service.staleOf(stale)).toEqual([stale[0]!.id]);

    const updated = await service.updateVersions(
      db,
      await reload(db, seed.evaluationId),
      undefined,
      { attemptCount: 0 },
    );
    expect(updated[0]!.versionNumber).toBe(2);
    expect(service.staleOf(updated)).toEqual([]);
  });

  it("blocks update-versions once an attempt exists (F-EVAL-03)", async () => {
    const seed = await seedLive(db, { questions: 1 });
    await addAttempt(seed.evaluationId, seed.studentIds[0]!);
    await expect(
      service.updateVersions(db, await reload(db, seed.evaluationId), undefined, {
        attemptCount: 1,
      }),
    ).rejects.toMatchObject({ code: "attempts_exist", status: 409 });
  });

  it("refuses a question that has no published version, and one from another course", async () => {
    const seed = await seedLive(db, { questions: 0 });
    const row = await reload(db, seed.evaluationId);
    const { id: draftOnly } = await poolService.createQuestion(db, {
      poolId: seed.poolId,
      type: "short",
      internalName: "never-published",
      createdBy: seed.teacherId,
    });
    await expect(
      service.addItems(db, row, [draftOnly], points, { attemptCount: 0 }),
    ).rejects.toMatchObject({ code: "no_published_version", status: 422 });

    // A question of a pool that is not linked to this course is invisible.
    const other = await seedLive(db, { questions: 1 });
    await expect(
      service.addItems(db, row, [other.questionIds[0]!], points, { attemptCount: 0 }),
    ).rejects.toMatchObject({ code: "question_not_in_course", status: 422 });
  });

  it("offers the picker the course's pools and no other (F-EVAL-01)", async () => {
    const seed = await seedLive(db, { questions: 1 });
    const other = await seedLive(db, { questions: 1 });
    const viewer = { id: seed.teacherId, role: "teacher", reach: "seats" as const };
    const offered = await service.listCoursePools(db, { classroomId: seed.classroomId }, viewer);
    expect(offered.map((p) => p.id)).toEqual([seed.poolId]);
    expect(offered.map((p) => p.id)).not.toContain(other.poolId);
  });

  it("counts a read link only while its pool is public (ADR-095): an orphan row opens nothing", async () => {
    const seed = await seedLive(db, { questions: 1 });
    const other = await seedLive(db, { questions: 1 });
    const viewer = { id: seed.teacherId, role: "teacher", reach: "seats" as const };
    const row = await reload(db, seed.evaluationId);
    // What a race with an unpublication could leave: a read link to a pool that is private.
    await db.insert(coursePools).values({ courseId: seed.courseId, poolId: other.poolId, mode: "read" });
    const offered = await service.listCoursePools(db, { classroomId: seed.classroomId }, viewer);
    expect(offered.map((p) => p.id)).not.toContain(other.poolId);
    await expect(
      service.addItems(db, row, [other.questionIds[0]!], points, { attemptCount: 0 }),
    ).rejects.toMatchObject({ code: "question_not_in_course", status: 422 });
    // Public, the same row counts: the picker offers the pool and its questions can be added.
    await db.update(pools).set({ isPublic: true }).where(eq(pools.id, other.poolId));
    expect((await service.listCoursePools(db, { classroomId: seed.classroomId }, viewer)).map((p) => p.id)).toContain(other.poolId);
    await expect(service.addItems(db, row, [other.questionIds[0]!], points, { attemptCount: 0 })).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ questionId: other.questionIds[0] })]));
  });

  it("reorders in one transaction, without colliding with its own unique index", async () => {
    const seed = await seedLive(db, { questions: 3 });
    const before = await service.itemRows(db, seed.evaluationId);
    const reversed = [...before].reverse().map((i) => i.id);
    const after = await service.reorderItems(
      db,
      await reload(db, seed.evaluationId),
      reversed,
    );
    expect(after.map((i) => i.id)).toEqual(reversed);
    expect(after.map((i) => i.position)).toEqual([0, 1, 2]);
  });

  it("keeps omitted items in position order and positions dense after a stale reorder", async () => {
    const seed = await seedLive(db, { questions: 4 });
    const row = await reload(db, seed.evaluationId);
    const before = await service.itemRows(db, row.id);
    const reversed = [...before].reverse();
    await service.reorderItems(db, row, reversed.map((item) => item.id));
    const first = before[0]!.id;
    const after = await service.reorderItems(db, row, [first, randomUUID(), first]);
    expect(after).toEqual([before[0]!, ...reversed.slice(0, 3)].map((item, position) => ({ ...item, position })));
  });

  it("keeps positions dense after a deletion", async () => {
    const seed = await seedLive(db, { questions: 3 });
    const before = await service.itemRows(db, seed.evaluationId);
    const after = await service.deleteItem(
      db,
      await reload(db, seed.evaluationId),
      before[1]!.id,
    );
    expect(after.map((i) => i.position)).toEqual([0, 1]);
  });

  it("freezes the structure as soon as an attempt exists", async () => {
    const seed = await seedLive(db, { questions: 1 });
    await addAttempt(seed.evaluationId, seed.studentIds[0]!);
    const row = await reload(db, seed.evaluationId);
    const ctx = { attemptCount: 1 };
    await expect(service.addItems(db, row, seed.questionIds, points, ctx)).rejects.toMatchObject({
      code: "locked",
    });
    const items = await service.itemRows(db, seed.evaluationId);
    await expect(
      service.patchItem(db, row, items[0]!.id, { points: 9, counting: "normal" }, ctx),
    ).rejects.toMatchObject({ code: "locked" });
    await expect(service.reorderItems(db, row, [items[0]!.id])).rejects.toMatchObject({ code: "locked" });
    await expect(service.deleteItem(db, row, items[0]!.id)).rejects.toMatchObject({
      code: "locked",
    });
  });
});

describe("the item list freezes once the evaluation is opened (issue #79)", () => {
  /** An evaluation moved straight to `state`, with nobody having entered. */
  async function opened(state: service.EvaluationRecord["state"], questions = 2) {
    const seed = await seedLive(db, { questions });
    await db.update(evaluations).set({ state }).where(eq(evaluations.id, seed.evaluationId));
    return { seed, row: await reload(db, seed.evaluationId) };
  }

  it("refuses every write to the list from the lobby on, with no attempt at all", async () => {
    for (const state of ["lobby", "running", "paused", "closed", "grading", "released"] as const) {
      const { seed, row } = await opened(state);
      const ctx = { attemptCount: 0 };
      const items = await service.itemRows(db, seed.evaluationId);
      const frozen = { code: "items_frozen", status: 409 };
      await expect(
        service.addItems(db, row, seed.questionIds.slice(0, 1), points, ctx),
        state,
      ).rejects.toMatchObject(frozen);
      await expect(service.deleteItem(db, row, items[0]!.id), state).rejects.toMatchObject(
        frozen,
      );
      await expect(
        service.patchItem(db, row, items[0]!.id, { points: 9, counting: "normal" }, ctx),
        state,
      ).rejects.toMatchObject(frozen);
      await expect(
        service.patchItem(db, row, items[0]!.id, { milestone: true }, ctx),
        state,
      ).rejects.toMatchObject(frozen);
      await expect(
        service.reorderItems(db, row, [...items].reverse().map((i) => i.id)),
        state,
      ).rejects.toMatchObject(frozen);
      await expect(service.updateVersions(db, row, undefined, ctx), state).rejects.toMatchObject(
        frozen,
      );
      // Nothing moved.
      expect(await service.itemRows(db, seed.evaluationId), state).toEqual(items);
    }
  });

  it("keeps the list editable while scheduled", async () => {
    const { seed, row } = await opened("scheduled", 3);
    const items = await service.itemRows(db, seed.evaluationId);
    const after = await service.deleteItem(db, row, items[0]!.id);
    expect(after).toHaveLength(2);
  });

  it("thaws when an opened evaluation nobody entered goes back to draft", async () => {
    const { seed, row } = await opened("lobby", 2);
    const draft = await service.transition(db, row, "draft", server.clock.now());
    const items = await service.itemRows(db, seed.evaluationId);
    const after = await service.deleteItem(db, draft, items[0]!.id);
    expect(after).toHaveLength(1);
  });

  it("answers 409 items_frozen on every item route of a running evaluation", async () => {
    const teacher = await server.signIn("teacher");
    const mine = await seedLive(server.app.db, { teacherId: teacher.id, questions: 2 });
    await server.app.db
      .update(evaluations)
      .set({ state: "running", startedAt: server.clock.now() })
      .where(eq(evaluations.id, mine.evaluationId));
    const base = `/app/api/evaluations/${mine.evaluationId}`;
    const itemUrl = `${base}/items/${mine.itemIds[0]}`;
    const frozen = {
      error: "items_frozen",
      message: "the evaluation has been opened: its questions are frozen",
    };
    const writes: [string, "POST" | "PATCH" | "PUT" | "DELETE", string, Payload | undefined][] = [
      ["add items", "POST", `${base}/items`, { questionIds: mine.questionIds.slice(0, 1) }],
      ["patch item", "PATCH", itemUrl, { points: 3, counting: "normal" }],
      ["reorder", "PUT", `${base}/items/order`, { itemIds: [...mine.itemIds].reverse() }],
      ["delete item", "DELETE", itemUrl, undefined],
      ["update versions", "POST", `${base}/items/update-versions`, {}],
    ];
    for (const [name, method, url, payload] of writes) {
      const res = await server.app.inject({
        method,
        url,
        headers: teacher.headers,
        ...(payload === undefined ? {} : { payload }),
      });
      expect(res.statusCode, name).toBe(409);
      expect(res.json(), name).toEqual(frozen);
    }
    const detail = await server.app.inject({ method: "GET", url: base, headers: teacher.headers });
    expect(detail.json().items).toHaveLength(2);
  });
});

describe("the configuration locks while the evaluation runs (#86)", () => {
  async function inState(state: service.EvaluationRecord["state"]) {
    const seed = await seedLive(db);
    await db.update(evaluations).set({ state }).where(eq(evaluations.id, seed.evaluationId));
    return { seed, row: await reload(db, seed.evaluationId) };
  }

  it("refuses every structural field, with nobody entered yet", async () => {
    for (const state of ["running", "paused"] as const) {
      const { seed, row } = await inState(state);
      const ctx = { attemptCount: 0 };
      const refused = [
        { durationS: 60 },
        { settings: { navigation: "forward_only" as const } },
        { opensAt: null },
        { closesAt: null },
        { mcqPolicy: "all_or_nothing" as const },
        { gradingScale: { kind: "linear" as const, rounding: "nearest" as const } },
        // One forbidden field sinks a patch that also carries allowed ones.
        { title: "Mixed", feedbackPolicy: { showKey: false }, durationS: 60 },
      ];
      for (const patch of refused) {
        await expect(
          service.patchEvaluation(db, row, patch, { ...ctx, now: server.clock.now() }),
          `${state} ${JSON.stringify(patch)}`,
        ).rejects.toMatchObject({ code: "running_locked", status: 409 });
      }
      // Nothing was written.
      expect(await reload(db, seed.evaluationId), state).toEqual(row);
    }
  });

  it("keeps the title and the allowlist writable mid-exam", async () => {
    const { row } = await inState("running");
    const next = await service.patchEvaluation(
      db,
      row,
      { title: "Renamed", ipAllowlist: ["10.0.0.0/8"] },
      { attemptCount: 3, now: server.clock.now() },
    );
    expect(next.title).toBe("Renamed");
    expect(next.ipAllowlist).toEqual(["10.0.0.0/8"]);
  });

  it("stores an access code on a poll only: its session code (ADR-053)", async () => {
    const seed = await seedLive(db, { mode: "exam" });
    const setCode = (values: Partial<typeof evaluations.$inferInsert>) =>
      db
        .update(evaluations)
        .set(values)
        .where(eq(evaluations.id, seed.evaluationId))
        .then(
          () => "stored",
          (e: { message?: string; cause?: { message?: string } }) =>
            `${e.message ?? ""} ${e.cause?.message ?? ""}`,
        );
    for (const mode of ["exam", "exercise"] as const) {
      expect(await setCode({ mode, accessCode: "OPEN" }), mode).toContain(
        "evaluations_access_code_poll_ck",
      );
    }
    expect((await reload(db, seed.evaluationId)).accessCode).toBeNull();
    // A poll keeps its session code, and cannot turn back into an exam with it.
    expect(await setCode({ mode: "poll", accessCode: "POLL42" })).toBe("stored");
    expect((await reload(db, seed.evaluationId)).accessCode).toBe("POLL42");
    expect(await setCode({ mode: "exam" })).toContain("evaluations_access_code_poll_ck");
  });

  it("keeps the feedback policy writable mid-run, so a forgotten answer key can be hidden", async () => {
    for (const state of ["running", "paused"] as const) {
      const { row } = await inState(state);
      const next = await service.patchEvaluation(
        db,
        row,
        { feedbackPolicy: { when: "none", showKey: false } },
        { attemptCount: 3, now: server.clock.now() },
      );
      expect(service.storedFeedbackOf(next), state).toMatchObject({ when: "none", showKey: false });
    }
  });

  it("accepts and stores any feedback policy on an exercise mid-run, and reads it as the whole correction (ADR-124)", async () => {
    for (const state of ["running", "paused"] as const) {
      const seed = await seedLive(db, { mode: "exercise" });
      await db
        .update(evaluations)
        .set({ state, settings: { ...service.settingsOf(await reload(db, seed.evaluationId)), lobby: "manual" } })
        .where(eq(evaluations.id, seed.evaluationId));
      const row = await reload(db, seed.evaluationId);
      const next = await service.patchEvaluation(
        db,
        row,
        { feedbackPolicy: { when: "none", showKey: false } },
        { attemptCount: 2, now: server.clock.now() },
      );
      // Stored as sent, for a switch back to an exam; never read for a student.
      expect(service.storedFeedbackOf(next), state).toMatchObject({ when: "none", showKey: false });
      expect(service.feedbackOf(next), state).toMatchObject({
        when: "immediate",
        showAnswer: true,
        showKey: true,
        showExplanation: true,
      });
    }
  });

  it("never patches a poll's feedback, which moves with its reveal", async () => {
    for (const state of ["draft", "running"] as const) {
      const seed = await seedLive(db, { mode: "exercise" });
      await db
        .update(evaluations)
        .set({ mode: "poll", state })
        .where(eq(evaluations.id, seed.evaluationId));
      const row = await reload(db, seed.evaluationId);
      await expect(
        service.patchEvaluation(db, row, { feedbackPolicy: { showKey: true } }, { attemptCount: 1, now: server.clock.now() }),
        state,
      ).rejects.toMatchObject({ code: "poll_feedback_locked", status: 409 });
      expect(await reload(db, seed.evaluationId), state).toEqual(row);

      // The reveal route still moves both halves together.
      const revealed = await pollService.setDisplay(
        db,
        (await pollService.scopeOf(db, row))!,
        { revealed: true },
        new Date(),
      );
      expect(service.storedFeedbackOf(revealed), state).toMatchObject({ showKey: true, showExplanation: true });
      const scope = (await pollService.scopeOf(db, revealed))!;
      expect(pollService.pollSettingsOf(scope).revealed, state).toBe(true);
    }
  });

  it("leaves the configuration open in the lobby, and the feedback policy open once closed", async () => {
    const { row: lobby } = await inState("lobby");
    const moved = await service.patchEvaluation(db, lobby, { durationS: 600 }, { attemptCount: 0, now: server.clock.now() });
    expect(moved.durationS).toBe(600);

    const { row: closed } = await inState("closed");
    const released = await service.patchEvaluation(
      db,
      closed,
      { feedbackPolicy: { when: "none" } },
      { attemptCount: 2, now: server.clock.now() },
    );
    expect(service.storedFeedbackOf(released).when).toBe("none");
    await expect(
      service.patchEvaluation(db, released, { durationS: 60 }, { attemptCount: 2, now: server.clock.now() }),
    ).rejects.toMatchObject({ code: "locked", status: 409 });
  });

  it("says so in the detail and answers 409 running_locked over HTTP", async () => {
    const teacher = await server.signIn("teacher");
    const mine = await seedLive(server.app.db, { teacherId: teacher.id });
    const base = `/app/api/evaluations/${mine.evaluationId}`;
    const before = await server.app.inject({ method: "GET", url: base, headers: teacher.headers });
    expect(before.json().editable).toBe(true);

    await server.app.db
      .update(evaluations)
      .set({ state: "running", startedAt: server.clock.now() })
      .where(eq(evaluations.id, mine.evaluationId));
    const during = await server.app.inject({ method: "GET", url: base, headers: teacher.headers });
    expect(during.json().editable).toBe(false);
    expect(during.json().attemptCount).toBe(0);

    const res = await server.app.inject({
      method: "PATCH",
      url: base,
      headers: teacher.headers,
      payload: { durationS: 60 },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: "running_locked",
      message: "the evaluation is running: its configuration is locked until it closes",
    });

    const restricted = await server.app.inject({
      method: "PATCH",
      url: base,
      headers: teacher.headers,
      payload: { ipAllowlist: ["10.20.0.0/16", "2001:db8::1"] },
    });
    expect(restricted.statusCode).toBe(200);
    expect(restricted.json().evaluation.ipAllowlist).toEqual(["10.20.0.0/16", "2001:db8::1"]);

    // A text prefix is no range (audit L10): refused, never stored.
    const prefix = await server.app.inject({
      method: "PATCH",
      url: base,
      headers: teacher.headers,
      payload: { ipAllowlist: ["10.20."] },
    });
    expect(prefix.statusCode).toBe(400);

    // A stale client's access code (ADR-053) is stripped: alone, it is
    // nothing to update, never a code stored.
    const stale = await server.app.inject({
      method: "PATCH",
      url: base,
      headers: teacher.headers,
      payload: { accessCode: "letmein" },
    });
    expect(stale.statusCode).toBe(400);

    const keyless = await server.app.inject({
      method: "PATCH",
      url: base,
      headers: teacher.headers,
      payload: { feedbackPolicy: { showKey: false } },
    });
    expect(keyless.statusCode).toBe(200);
    expect(keyless.json().evaluation.feedbackPolicy.showKey).toBe(false);
  });
});

describe("patch and duplicate", () => {
  it("accepts a title but refuses a structural change once an attempt exists", async () => {
    const seed = await seedLive(db);
    await addAttempt(seed.evaluationId, seed.studentIds[0]!);
    const row = await reload(db, seed.evaluationId);
    const renamed = await service.patchEvaluation(db, row, { title: "New" }, { attemptCount: 1, now: server.clock.now() });
    expect(renamed.title).toBe("New");
    await expect(
      service.patchEvaluation(db, renamed, { durationS: 60 }, { attemptCount: 1, now: server.clock.now() }),
    ).rejects.toMatchObject({ code: "locked", status: 409 });
  });

  it("stores the categorize policy in the settings and hands it to the grader (ADR-036)", async () => {
    const seed = await seedLive(db);
    let row = await reload(db, seed.evaluationId);
    // Absent on a fresh evaluation: `inherit` questions score per item.
    expect(service.settingsOf(row)).not.toHaveProperty("categorizePolicy");
    expect(service.gradeDefaults(row)).toMatchObject({
      categorize: { policy: "per_item", negativeMarking: false },
    });

    row = await service.patchEvaluation(
      db,
      row,
      { settings: { categorizePolicy: "all_or_nothing", negativeMarking: true } },
      { attemptCount: 0, now: server.clock.now() },
    );
    expect(service.settingsOf(row).categorizePolicy).toBe("all_or_nothing");
    // Negative marking is one rule of the evaluation, for both choice types.
    expect(service.gradeDefaults(row)).toEqual({
      mcq: { policy: row.mcqPolicy, negativeMarking: true, scored: true },
      categorize: { policy: "all_or_nothing", negativeMarking: true },
    });

    // A later patch of another setting leaves it where it was.
    row = await service.patchEvaluation(db, row, { settings: { shuffleItems: true } }, {
      attemptCount: 0,
      now: server.clock.now(),
    });
    expect(service.settingsOf(row).categorizePolicy).toBe("all_or_nothing");
  });

  it("refuses immediate feedback to an exam (F-EVAL-11)", async () => {
    const seed = await seedLive(db);
    const row = await reload(db, seed.evaluationId);
    await expect(
      service.patchEvaluation(db, row, { feedbackPolicy: { when: "immediate" } }, { attemptCount: 0, now: server.clock.now() }),
    ).rejects.toMatchObject({ code: "feedback_not_allowed", status: 422 });
    // Nothing was written: the refusal is not a clamp.
    expect(service.storedFeedbackOf(await reload(db, seed.evaluationId)).when).toBe("on_release");
  });

  /*
   * #78 no longer judges an exercise: its stored policy is never read
   * (ADR-124), so a waiting room and `immediate` may be stored together,
   * from either side. An exam still refuses `immediate`.
   */
  it("accepts a waiting room and immediate together on an exercise, from either side (ADR-124)", async () => {
    const seed = await seedLive(db, { mode: "exercise", settings: { lobby: "skip" } });
    let row = await reload(db, seed.evaluationId);
    row = await service.patchEvaluation(db, row, { feedbackPolicy: { when: "immediate" } }, {
      attemptCount: 0,
      now: server.clock.now(),
    });
    row = await service.patchEvaluation(db, row, { settings: { lobby: "manual" } }, {
      attemptCount: 0,
      now: server.clock.now(),
    });
    expect(service.settingsOf(row).lobby).toBe("manual");
    expect(service.storedFeedbackOf(row).when).toBe("immediate");

    const exam = await seedLive(db, { mode: "exam" });
    await expect(
      service.patchEvaluation(db, await reload(db, exam.evaluationId), { feedbackPolicy: { when: "immediate" } }, {
        attemptCount: 0,
        now: server.clock.now(),
      }),
    ).rejects.toMatchObject({ code: "feedback_not_allowed", status: 422 });
  });


  it("still renames an evaluation stored with a pair the rule now refuses (#78)", async () => {
    const seed = await seedLive(db, { mode: "exercise", settings: { lobby: "manual" } });
    await db
      .update(evaluations)
      .set({ feedbackPolicy: { ...service.storedFeedbackOf(await reload(db, seed.evaluationId)), when: "immediate" } })
      .where(eq(evaluations.id, seed.evaluationId));
    const renamed = await service.patchEvaluation(
      db,
      await reload(db, seed.evaluationId),
      { title: "Renamed", feedbackPolicy: { showKey: true } },
      { attemptCount: 0, now: server.clock.now() },
    );
    expect(renamed.title).toBe("Renamed");
  });

  /*
   * #71, through the real route and its schema: the bug was never in the
   * service's merge but in what the body parsed into — every setting the
   * patch did not name came back at its default and overwrote the stored one.
   */
  it("a patch changes the fields it names and nothing else (#71)", async () => {
    const teacher = await server.signIn("teacher");
    const seed = await seedLive(server.app.db, { teacherId: teacher.id, mode: "exercise" });
    const url = `/app/api/evaluations/${seed.evaluationId}`;
    const send = (payload: Payload) =>
      server.app.inject({ method: "PATCH", url, headers: teacher.headers, payload });

    // The take-home preset: a common end, no waiting room, feedback right away.
    const homework = await send({
      settings: { timing: "deadline", lobby: "skip", shuffleChoices: false },
      feedbackPolicy: { when: "immediate", showKey: true },
    });
    expect(homework.statusCode).toBe(200);

    const shuffled = await send({ settings: { shuffleItems: true } });
    expect(shuffled.statusCode).toBe(200);
    expect(shuffled.json().evaluation.settings).toMatchObject({
      shuffleItems: true,
      timing: "deadline",
      lobby: "skip",
      shuffleChoices: false,
    });

    const keyless = await send({ feedbackPolicy: { showExplanation: true } });
    expect(keyless.json().evaluation.feedbackPolicy).toMatchObject({
      when: "immediate",
      showKey: true,
      showExplanation: true,
    });
  });

  it("duplicates the items on the SAME frozen versions (F-EVAL-14)", async () => {
    const seed = await seedLive(db, { questions: 2 });
    const source = await reload(db, seed.evaluationId);
    const copy = await service.copyEvaluation(db, source, {
      home: { classroomId: seed.classroomId },
      title: "Copy",
      createdBy: seed.teacherId,
    });
    expect(copy.state).toBe("draft");
    const sourceItems = await db
      .select()
      .from(evaluationItems)
      .where(eq(evaluationItems.evaluationId, source.id));
    const copyItems = await db
      .select()
      .from(evaluationItems)
      .where(eq(evaluationItems.evaluationId, copy.id));
    expect(copyItems.map((i) => i.questionVersionId).sort()).toEqual(
      sourceItems.map((i) => i.questionVersionId).sort(),
    );
  });
});

describe("the pool module sees the freeze", () => {
  it("refuses to delete a question an evaluation points at (409 in_use)", async () => {
    const seed = await seedLive(db, { questions: 1 });
    const [question] = await db
      .select()
      .from(questions)
      .where(eq(questions.id, seed.questionIds[0]!));
    await expect(poolService.softDeleteQuestion(db, question!)).rejects.toThrow();
  });
});

describe("duplicate into another classroom, over HTTP (invariant 6)", () => {
  it("answers 404 to a classroom the caller is not staff of", async () => {
    const teacher = await server.signIn("teacher");
    const mine = await seedLive(server.app.db, { teacherId: teacher.id });
    // A classroom of a course someone else teaches.
    const theirs = await seedLive(server.app.db);
    const duplicate = (classroomId: string) =>
      server.app.inject({
        method: "POST",
        url: `/app/api/evaluations/${mine.evaluationId}/duplicate`,
        headers: teacher.headers,
        payload: { classroomId, title: "Copy" },
      });
    const denied = await duplicate(theirs.classroomId);
    expect(denied.statusCode).toBe(404);
    expect(denied.json()).toEqual({ error: "not_found" });
    // Into a classroom of another course of their OWN, the questions must
    // come from pools that course links (F-EVAL-01), as `addItems` asks.
    const other = await seedLive(server.app.db, { teacherId: teacher.id });
    const unlinked = await duplicate(other.classroomId);
    expect(unlinked.statusCode).toBe(422);
    expect(unlinked.json().error).toBe("template_pool_unlinked");
    expect(unlinked.json().items.map((i: { questionId: string }) => i.questionId)).toEqual(
      mine.questionIds,
    );
    // Once that course draws from the pool, the same call goes through.
    await server.app.db
      .insert(coursePools)
      .values({ courseId: other.courseId, poolId: mine.poolId });
    expect((await duplicate(other.classroomId)).statusCode).toBe(201);
  });
});

/**
 * The order of the refusals, which `teacherRoute` in `modules/http.ts` must
 * keep (audit B-02): session and role (the preHandler) → params (404) →
 * scope (the loader's 404) → body (400) → the module's error map.
 */
describe("the order of the refusals, over HTTP", () => {
  it("refuses session, params, scope, body, then maps the service error", async () => {
    const teacher = await server.signIn("teacher");
    const student = await server.signIn("student");
    const stranger = await server.signIn("teacher");
    const mine = await seedLive(server.app.db, { teacherId: teacher.id });
    const itemUrl = `/app/api/evaluations/${mine.evaluationId}/items/${mine.itemIds[0]}`;
    const patch = (url: string, headers: Record<string, string>, payload: Payload) =>
      server.app.inject({ method: "PATCH", url, headers, payload });
    const badBody = { points: "many" };

    expect((await patch("/app/api/evaluations/x/items/y", {}, badBody)).statusCode).toBe(401);
    expect((await patch("/app/api/evaluations/x/items/y", student.headers, badBody)).statusCode).toBe(403);

    const badParams = await patch("/app/api/evaluations/x/items/y", teacher.headers, badBody);
    expect(badParams.statusCode).toBe(404);
    expect(badParams.json()).toEqual({ error: "not_found" });

    // Off the staff, the scope's 404 wins over the malformed body.
    const offStaff = await patch(itemUrl, stranger.headers, badBody);
    expect(offStaff.statusCode).toBe(404);
    expect(offStaff.json()).toEqual({ error: "not_found" });
    const offStaffCreate = await server.app.inject({
      method: "POST",
      url: `/app/api/classrooms/${mine.classroomId}/evaluations`,
      headers: stranger.headers,
      payload: {},
    });
    expect(offStaffCreate.statusCode).toBe(404);

    const malformed = await patch(itemUrl, teacher.headers, badBody);
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().error).toBe("validation");

    // Once an attempt exists, every content write refuses with the service's
    // own 409 — which also proves each route hands the REAL attempt count to
    // the service (a route passing `{ attemptCount: 0 }` would answer 200).
    await server.app.db
      .insert(attempts)
      .values({ id: randomUUID(), evaluationId: mine.evaluationId, userId: mine.studentIds[0]!, seed: 1 });
    const base = `/app/api/evaluations/${mine.evaluationId}`;
    const locked = { error: "locked", message: "an attempt exists: the structure is frozen" };
    const writes: [string, "POST" | "PATCH" | "PUT" | "DELETE", string, Payload | undefined, unknown][] = [
      ["patch evaluation", "PATCH", base, { durationS: 600 }, locked],
      ["add items", "POST", `${base}/items`, { questionIds: mine.questionIds.slice(0, 1) }, locked],
      ["patch item", "PATCH", itemUrl, { points: 3, counting: "normal" }, locked],
      ["reorder", "PUT", `${base}/items/order`, { itemIds: [...mine.itemIds].reverse() }, locked],
      ["delete item", "DELETE", itemUrl, undefined, locked],
      [
        "update versions",
        "POST",
        `${base}/items/update-versions`,
        {},
        { error: "attempts_exist", message: "versions cannot be updated once an attempt exists" },
      ],
    ];
    for (const [name, method, url, payload, expected] of writes) {
      const res = await server.app.inject({
        method,
        url,
        headers: teacher.headers,
        ...(payload === undefined ? {} : { payload }),
      });
      expect(res.statusCode, name).toBe(409);
      expect(res.json(), name).toEqual(expected);
    }
  });
});

describe("the list's Participants (ADR-018, amended 2026-10-13)", () => {
  it("counts each student and poll guest once, a retake included, never a staff rehearsal", async () => {
    const teacher = await server.signIn("teacher");
    const seed = await seedLive(db, { teacherId: teacher.id, students: 2 });
    const [first, second] = seed.studentIds;
    // The first student's retake: two attempt rows, one participant.
    await db.insert(attempts).values({ id: randomUUID(), evaluationId: seed.evaluationId, userId: first!, seed: 1, state: "submitted" });
    await db.insert(attempts).values({ id: randomUUID(), evaluationId: seed.evaluationId, userId: first!, seed: 2, attemptNumber: 2 });
    await addAttempt(seed.evaluationId, second!);
    // The teacher's rehearsal on their staff seat (ADR-018).
    await db.insert(enrollments).values({
      id: randomUUID(),
      classroomId: seed.classroomId,
      nom: "Teacher",
      prenom: "T",
      email: `staff-${randomUUID()}@heig.test`,
      userId: teacher.id,
      staff: true,
    });
    await addAttempt(seed.evaluationId, teacher.id);
    // A poll's guest.
    const guestId = randomUUID();
    await db.insert(guestParticipants).values({ id: guestId, evaluationId: seed.evaluationId, tokenHash: `hash-${guestId}` });
    await db.insert(attempts).values({ id: randomUUID(), evaluationId: seed.evaluationId, guestId, seed: 1 });

    const [row] = (await service.listEvaluations(db, seed.classroomId)).filter((e) => e.id === seed.evaluationId);
    expect(row!.participantCount).toBe(3);
    // The staff's rehearsal still counts where it locks the item list (F-EVAL-26).
    expect(row!.attemptCount).toBe(4);
  });
});

describe("the list's clock (#857)", () => {
  it("says who drives each evaluation's clock, read back from its settings", async () => {
    const teacher = await server.signIn("teacher");
    const seed = await seedLive(db, { teacherId: teacher.id, students: 0 });
    const clockOf = async () =>
      (await service.listEvaluations(db, seed.classroomId)).find((e) => e.id === seed.evaluationId)!.clock;
    await db.update(evaluations).set({ settings: { timing: "manual", lobby: "manual" } }).where(eq(evaluations.id, seed.evaluationId));
    expect(await clockOf()).toBe("live");
    await db.update(evaluations).set({ settings: { timing: "deadline", lobby: "skip" } }).where(eq(evaluations.id, seed.evaluationId));
    expect(await clockOf()).toBe("scheduled");
  });
});

/*
 * The branches of `applyEvaluationPatch` no other test pinned: the row the
 * decision is taken on when the lock is taken for an audience, a row gone
 * under the lock, the triggers of the scheduled guard, and the live shift a
 * timing set from the configuration absorbs.
 */
describe("applying a patch", () => {
  const ctx = () => ({ attemptCount: 0, now: server.clock.now() });

  it("is 404 not_found when the row is gone by the time it is locked", async () => {
    const seed = await seedLive(db, { questions: 0 });
    const loaded = await reload(db, seed.evaluationId);
    await db.delete(evaluations).where(eq(evaluations.id, seed.evaluationId));
    await expect(service.applyEvaluationPatch(db, loaded, { audience: [] }, ctx())).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("judges an audience on the locked row, never on the row loaded earlier (ADR-152 §6)", async () => {
    const seed = await seedLive(db);
    const loaded = await reload(db, seed.evaluationId);
    const [line] = await db.select().from(enrollments).where(eq(enrollments.classroomId, seed.classroomId));
    // Closed between the load and the write: the audience is frozen.
    await db.update(evaluations).set({ state: "closed" }).where(eq(evaluations.id, seed.evaluationId));
    await expect(service.applyEvaluationPatch(db, loaded, { audience: [line!.id] }, ctx())).rejects.toMatchObject({
      code: "audience_frozen",
    });
    expect((await reload(db, seed.evaluationId)).partialAudience).toBe(false);
  });

  it("keeps a scheduled evaluation schedulable when its duration moves, and does not judge a rename", async () => {
    const now = server.clock.now();
    const hour = 3_600_000;
    const seed = await seedLive(db, {
      settings: { timing: "duration" },
      opensAt: new Date(now.getTime() + hour),
    });
    await service.applyState(db, await reload(db, seed.evaluationId), "scheduled", now);
    await expect(
      service.patchEvaluation(db, await reload(db, seed.evaluationId), { durationS: null }, ctx()),
    ).rejects.toMatchObject({ code: "illegal_transition", details: { reason: "timing_incomplete" } });
    // An opening already past is not judged by a patch that touches no timing.
    await db.update(evaluations).set({ opensAt: new Date(now.getTime() - hour) }).where(eq(evaluations.id, seed.evaluationId));
    const renamed = await service.patchEvaluation(db, await reload(db, seed.evaluationId), { title: "Renamed" }, ctx());
    expect(renamed.title).toBe("Renamed");
  });

  it("makes a timing set from the configuration the announced one again, the live shift absorbed (D8, #253)", async () => {
    const seed = await seedLive(db);
    await db.update(evaluations).set({ closesAtShiftS: 300 }).where(eq(evaluations.id, seed.evaluationId));
    // A patch that sets no opening and no close keeps what the live controls added.
    const renamed = await service.patchEvaluation(db, await reload(db, seed.evaluationId), { title: "Renamed", durationS: 600 }, ctx());
    expect(renamed.closesAtShiftS).toBe(300);
    const reopened = await service.patchEvaluation(db, renamed, { opensAt: null }, ctx());
    expect(reopened.closesAtShiftS).toBe(0);
  });
});

/*
 * ADR-086, amendment 2026-12-12: the timing step's "What students get"
 * counts an accommodation on the announced window, so the staff detail
 * carries the live shift; a date written from the configuration resets it.
 */
describe("the live shift in the staff detail", () => {
  it("carries what the live controls added, and 0 once a date is written from the configuration", async () => {
    const teacher = await server.signIn("teacher");
    const seed = await seedLive(server.app.db, { teacherId: teacher.id });
    await server.app.db.update(evaluations).set({ closesAtShiftS: 600 }).where(eq(evaluations.id, seed.evaluationId));
    const url = `/app/api/evaluations/${seed.evaluationId}`;
    const read = await server.app.inject({ method: "GET", url, headers: teacher.headers });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({ editable: true, closesAtShiftS: 600 });
    const closesAt = new Date(server.clock.now().getTime() + 24 * 3_600_000).toISOString();
    const patched = await server.app.inject({ method: "PATCH", url, headers: teacher.headers, payload: { closesAt } });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ closesAtShiftS: 0 });
  });
});
