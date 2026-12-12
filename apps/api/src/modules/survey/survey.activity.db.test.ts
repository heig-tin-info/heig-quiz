/**
 * A survey as a kind of activity (ADR-153 §1): the `survey` member of the
 * Activities lists — the section's and its classroom's — scoped by
 * `staffAccess` (invariant 6), with the count of §14 and nothing else of the
 * answers; and the `SURVEYS` flag, whose off leaves the module unregistered
 * (its routes the 404 of a route that does not exist) and the web app told.
 *
 * That the gradebook takes no survey is a matter of types, checked by
 * `pnpm typecheck` on the lines marked `@ts-expect-error` below: a survey is
 * not a `GradebookActivityKind`, so it cannot be a `GradedKind` nor reach a
 * gradebook entry.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ActivityList, SurveyActivitySummary, type GradebookActivityKind } from "@quiz/contracts";

import { classrooms } from "../../db/schema.js";
import { testServer, type TestServer } from "../../test/http.js";
import { answer, answersOf, call, ITEMS, openSurvey, surveyWorld, type SurveyWorld } from "../../test/survey.js";
import type { GradebookEntryFacts, GradedKind } from "../activity/kind.js";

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

const surveysOf = async (headers: Record<string, string>) => {
  const res = await call(server, "GET", "/app/api/activities", headers);
  expect(res.statusCode, res.body).toBe(200);
  return ActivityList.parse(res.json()).filter((a) => a.kind === "survey");
};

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
    const res = await call(server, "GET", "/app/api/activities/stats", w.owner.headers);
    expect(res.json()).toMatchObject({ studentsInProgress: 3 });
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
});

describe("the gradebook's kinds", () => {
  it("are an evaluation and a project, never a survey", () => {
    const graded: GradebookActivityKind[] = ["evaluation", "project"];
    // @ts-expect-error a survey has no grade, so no gradebook kind (ADR-153 §1)
    const survey: GradebookActivityKind = "survey";
    // @ts-expect-error nor a graded kind of activity
    type SurveyGraded = GradedKind<"survey">;
    // @ts-expect-error nor the kind of a gradebook entry
    const entry: Pick<GradebookEntryFacts, "kind"> = { kind: "survey" };
    expect([graded, survey, entry]).toHaveLength(3);
    expect(null as SurveyGraded | null).toBeNull();
  });
});
