/**
 * A survey as a kind of activity (ADR-153 §1): the `survey` member of the
 * Activities lists — the section's and its classroom's — scoped by
 * `staffAccess` (invariant 6), with the count of §14 and nothing else of the
 * answers; listed only to the caller's own portal session, as the survey
 * module serves them (§8); and the `SURVEYS` flag, whose off leaves the
 * module unregistered (its routes the 404 of a route that does not exist),
 * the Activities without a survey, the web app told, and the ticker still
 * closing what was open.
 *
 * That the gradebook takes no survey is a matter of types, checked by
 * `pnpm typecheck` on the lines marked `@ts-expect-error` below: a survey is
 * not a `GradebookActivityKind`, so it cannot be a `GradedKind` nor reach a
 * gradebook entry.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  ActivityList,
  ActivityStats,
  MCP_CONSENT_REVISION,
  SurveyActivitySummary,
  type ApiTokenCreated,
  type GradebookActivityKind,
} from "@quiz/contracts";

import { SYSTEM_ACTOR } from "../../audit.js";
import type { AppConfig } from "../../config.js";
import { classrooms, surveyAnswers, surveyResponses, surveys } from "../../db/schema.js";
import { testServer, type TestServer } from "../../test/http.js";
import { answer, answersOf, call, inAnHour, ITEMS, openSurvey, surveyWorld, type SurveyWorld } from "../../test/survey.js";
import type { GradebookEntryFacts, GradedKind } from "../activity/kind.js";
import { saveAnswers } from "./answers.js";
import { TICK_TASKS } from "../../ticker.js";
import { createSurvey, publishSurvey } from "./service.js";

let server: TestServer;
let w: SurveyWorld;

beforeAll(async () => {
  server = await testServer();
  server.clock.set(new Date());
  w = await surveyWorld(server);
});
afterAll(async () => {
  await server.close();
});

const surveysOf = async (headers: Record<string, string>, on: TestServer = server) => {
  const res = await call(on, "GET", "/app/api/activities", headers);
  expect(res.statusCode, res.body).toBe(200);
  return ActivityList.parse(res.json()).filter((a) => a.kind === "survey");
};
const statsOf = async (headers: Record<string, string>, on: TestServer = server) =>
  ActivityStats.parse((await call(on, "GET", "/app/api/activities/stats", headers)).json());

describe("the survey member of the Activities (§1, §14)", () => {
  it("lists the caller's classrooms' surveys, a draft without a count, an open one with the count of §14", async () => {
    const draft = await call(server, "POST", `/app/api/classrooms/${w.classroomId}/surveys`, w.owner.headers, { title: "Draft", items: ITEMS });
    expect(draft.statusCode, draft.body).toBe(201);
    const draftId = (draft.json() as { id: string }).id;
    const openId = await openSurvey(server, w);
    expect((await answer(server, openId, w.students[0]!, answersOf(w.students[0]!.tag))).statusCode).toBe(200);
    // Saved, not sent: not counted (§14).
    expect((await answer(server, openId, w.students[1]!, answersOf(w.students[1]!.tag), false)).statusCode).toBe(200);

    for (const who of [w.owner, w.assistant]) {
      const rows = await surveysOf(who.headers);
      expect(rows.find((r) => r.id === draftId)).toMatchObject({ state: "draft", participation: null, opensAt: null });
      expect(rows.find((r) => r.id === openId)).toMatchObject({
        kind: "survey",
        state: "open",
        classroom: { id: w.classroomId, name: "A", courseCode: "PRG" },
        participation: { sent: 1, seats: 3 },
      });
    }
    // The classroom's tab says the same, in the same shape.
    const tab = await call(server, "GET", `/app/api/classrooms/${w.classroomId}/surveys`, w.assistant.headers);
    const listed = SurveyActivitySummary.array().parse(tab.json());
    expect(listed.find((r) => r.id === openId)?.participation).toEqual({ sent: 1, seats: 3 });
    // Nothing of the answers themselves.
    expect(JSON.stringify(listed)).not.toContain(w.students[0]!.tag);
  });

  it("never lists another course's surveys, nor an archived classroom's", async () => {
    expect(await surveysOf(w.stranger.headers)).toEqual([]);
    const there = await call(server, "POST", `/app/api/classrooms/${w.siblingId}/surveys`, w.owner.headers, { title: "There" });
    expect(there.statusCode).toBe(201);
    const thereId = (there.json() as { id: string }).id;
    expect((await surveysOf(w.owner.headers)).map((r) => r.id)).toContain(thereId);
    await server.app.db.update(classrooms).set({ archivedAt: new Date() }).where(eq(classrooms.id, w.siblingId));
    expect((await surveysOf(w.owner.headers)).map((r) => r.id)).not.toContain(thereId);
  });

  it("counts an open survey's class among the students in progress, as any open activity's", async () => {
    await openSurvey(server, w, { title: "Counted" });
    expect(await statsOf(w.owner.headers)).toMatchObject({ studentsInProgress: 3 });
  });

  it("lists and counts no survey in the Activities section to a personal token (§8; its tools read a classroom's list, §25)", async () => {
    await openSurvey(server, w, { title: "Not through a token" });
    const minted = await call(server, "POST", "/app/api/me/tokens", w.owner.headers, {
      name: "activities",
      scope: "api",
      expiresInDays: 30,
      consentRevision: MCP_CONSENT_REVISION,
    });
    expect(minted.statusCode, minted.body).toBe(201);
    const bearer = { authorization: `Bearer ${(minted.json() as ApiTokenCreated).token}` };
    expect(await surveysOf(bearer)).toEqual([]);
    expect(await statsOf(bearer)).toEqual({ studentsInProgress: 0, classSizes: [] });
    // The same owner's own session sees them.
    expect((await surveysOf(w.owner.headers)).length).toBeGreaterThan(0);
  });
});

describe("the SURVEYS flag", () => {
  it("off, every survey route is the 404 of a route that does not exist, and the web app is told", async () => {
    const off = await testServer({ SURVEYS: "0" });
    try {
      const teacher = await off.signIn("teacher");
      const id = "00000000-0000-4000-8000-000000000000";
      for (const [method, url] of [
        ["GET", `/app/api/classrooms/${id}/surveys`],
        ["POST", `/app/api/classrooms/${id}/surveys`],
        ["GET", `/app/api/surveys/${id}`],
        ["POST", `/app/api/surveys/${id}/close`],
        ["GET", `/app/api/student/surveys/${id}`],
      ] as const) {
        const res = await off.app.inject({ method, url, headers: teacher.headers });
        expect([url, res.statusCode]).toEqual([url, 404]);
      }
      expect((await off.app.inject({ method: "GET", url: "/app/api/config" })).json()).toMatchObject({ surveys: false });
    } finally {
      await off.close();
    }
    expect((await server.app.inject({ method: "GET", url: "/app/api/config" })).json()).toMatchObject({ surveys: true });
  });

  it("off, a survey left from while it was on is in no Activities, and the ticker still closes and detaches it", async () => {
    const off = await testServer({ SURVEYS: "0" });
    try {
      off.clock.set(new Date());
      const ow = await surveyWorld(off);
      const db = off.app.db;
      const now = off.clock.now();
      const created = await createSurvey(db, {
        classroomId: ow.classroomId,
        body: { title: "Left open", items: ITEMS, closesAt: inAnHour(off) },
        createdBy: ow.owner.id,
        actor: SYSTEM_ACTOR,
        now,
      });
      await publishSurvey(db, created.id, SYSTEM_ACTOR, now);
      const [first] = ow.students;
      await saveAnswers(db, { surveyId: created.id, enrollmentId: first!.enrollmentId, userId: first!.id, answers: answersOf(first!.tag), send: true });

      expect(await surveysOf(ow.owner.headers, off)).toEqual([]);
      expect(await statsOf(ow.owner.headers, off)).toEqual({ studentsInProgress: 0, classSizes: [] });

      // The ticker's own task, registered whatever the flag: the close and its detachment (§13) do not wait for it.
      off.clock.set(new Date(now.getTime() + 2 * 3_600_000));
      const dates = TICK_TASKS.find((t) => t.name === "survey.dates")!;
      await dates.run(off.app, { SURVEYS: false } as unknown as AppConfig);
      const [row] = await db.select({ state: surveys.state }).from(surveys).where(eq(surveys.id, created.id));
      expect(row?.state).toBe("closed");
      expect(await db.select().from(surveyResponses).where(eq(surveyResponses.surveyId, created.id))).toHaveLength(1);
      expect(await db.select().from(surveyAnswers).where(eq(surveyAnswers.surveyId, created.id))).toEqual([]);
    } finally {
      await off.close();
    }
  });
});

describe("the gradebook's kinds", () => {
  // Checked by the compiler, not at run time: each line below is an error unless a survey stays out.
  it("are an evaluation and a project, never a survey", () => {
    // @ts-expect-error a survey has no grade, so no gradebook kind (ADR-153 §1)
    const survey: GradebookActivityKind = "survey";
    // @ts-expect-error nor a graded kind of activity
    type SurveyGraded = GradedKind<"survey">;
    // @ts-expect-error nor the kind of a gradebook entry
    const entry: Pick<GradebookEntryFacts, "kind"> = { kind: "survey" };
    void [survey, entry, null as SurveyGraded | null];
  });
});
