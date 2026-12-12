/**
 * The survey tools of the MCP server (ADR-153 §25, amended 2026-12-12 by
 * the product owner; ADR-022 §C) over the REAL application: the endpoint,
 * the token's scope and consent, the five staff routes a token now reaches
 * and what each answers it.
 *
 * The product owner's four decisions, each held here: a token reads the
 * definition only (never a count, a rate, a result or a comment, searched
 * for in every body a token gets, open and closed surveys included); it
 * creates and edits a draft or a scheduled survey, and SCHEDULES one an
 * hour ahead at least, its owner told; scheduling needs the surveys'
 * consent; it never touches an open survey. Every other route still
 * refusing a token is `survey.db.test.ts`'s.
 */
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AssistantSurvey, AssistantSurveySummary, MCP_CONSENT_REVISION, SURVEYS_CONSENT, type ApiTokenCreated, type TokenScope } from "@quiz/contracts";
import { SURVEY_ASSISTANT_LEAD_MS } from "@quiz/domain";

import { mintAssistToken } from "../../auth/tokens.js";
import { auditLog, notifications, surveys } from "../../db/schema.js";
import { testServer, type Actor, type TestServer } from "../../test/http.js";
import { answersOf, call as send, closedSurvey, ITEMS, openSurvey, surveyWorld, textsOf, type SurveyWorld } from "../../test/survey.js";
import { injectedApi } from "./service.js";

let server: TestServer;
let w: SurveyWorld;

beforeAll(async () => {
  server = await testServer();
  server.clock.set(new Date());
  w = await surveyWorld(server);
});
afterAll(() => server.close());

const db = () => server.app.db;
const HOUR = SURVEY_ASSISTANT_LEAD_MS;
const later = (ms: number) => new Date(server.clock.now().getTime() + ms).toISOString();
const FIVE = ["list_surveys", "get_survey", "create_survey", "update_survey", "schedule_survey"];

/** A token of `who`, made by a form that showed `consentRevision` (the current one by default). */
async function mint(scope: TokenScope, who: Actor = w.owner, consentRevision = MCP_CONSENT_REVISION): Promise<string> {
  const res = await send(server, "POST", "/app/api/me/tokens", who.headers, { name: `survey ${scope}`, scope, expiresInDays: 30, consentRevision });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as ApiTokenCreated).token;
}

let rpcId = 0;
async function rpc(token: string, method: string, params?: unknown, on: TestServer = server) {
  const res = await on.app.inject({
    method: "POST",
    url: "/app/api/mcp",
    headers: { authorization: `Bearer ${token}` },
    payload: { jsonrpc: "2.0", id: ++rpcId, method, ...(params === undefined ? {} : { params }) },
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as { result?: any; error?: { message: string } };
}

async function tool(token: string, name: string, args: Record<string, unknown> = {}) {
  const { result } = await rpc(token, "tools/call", { name, arguments: args });
  return { isError: result.isError as boolean, text: result.content[0].text as string, data: JSON.parse(result.content[0].text) };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const auditOf = (subjectId: string, action: string) =>
  db().select().from(auditLog).where(and(eq(auditLog.subjectId, subjectId), eq(auditLog.action, action as never)));
const bellsOf = (kind: string) =>
  db().select().from(notifications).where(sql`${notifications.payload}->>'kind' = ${kind}`);

/** A draft made by `token` through `create_survey`: its id and `updatedAt`. */
async function draft(token: string, title = "Course feedback") {
  const made = await tool(token, "create_survey", { classroomId: w.classroomId, title, items: ITEMS });
  expect(made.isError, made.text).toBe(false);
  return made.data as AssistantSurvey & { url: string };
}

describe("the tools are offered where surveys are on", () => {
  it("lists the five to a full MCP token, the two reads to a reading one, schedule_survey marked destructive", async () => {
    const listed = (await rpc(await mint("quiz"), "tools/list")).result.tools as { name: string; annotations: Record<string, boolean> }[];
    for (const name of FIVE) expect(listed.map((t) => t.name)).toContain(name);
    expect(listed.find((t) => t.name === "schedule_survey")!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(listed.find((t) => t.name === "get_survey")!.annotations).toMatchObject({ readOnlyHint: true });
    const reading = ((await rpc(await mint("quiz:read"), "tools/list")).result.tools as { name: string }[]).map((t) => t.name);
    expect(FIVE.filter((name) => reading.includes(name))).toEqual(["list_surveys", "get_survey"]);
    // The server's instructions say what a survey is and what the assistant never reads.
    const init = (await rpc(await mint("quiz"), "initialize", { protocolVersion: "2025-06-18" })).result;
    expect(init.instructions).toMatch(/anonymous questionnaire/);
    expect(init.instructions).toMatch(/never its answers/);
  });

  it("off, neither lists nor knows them, and their routes do not exist", async () => {
    const off = await testServer({ SURVEYS: "0" });
    try {
      const teacher = await off.signIn("teacher");
      const minted = await off.app.inject({
        method: "POST",
        url: "/app/api/me/tokens",
        headers: teacher.headers,
        payload: { name: "off", scope: "quiz", expiresInDays: 30, consentRevision: MCP_CONSENT_REVISION },
      });
      const token = (minted.json() as ApiTokenCreated).token;
      const names = ((await rpc(token, "tools/list", undefined, off)).result.tools as { name: string }[]).map((t) => t.name);
      expect(names.filter((name) => FIVE.includes(name))).toEqual([]);
      expect(names).toContain("list_courses");
      const answered = await rpc(token, "tools/call", { name: "get_survey", arguments: { surveyId: w.classroomId } }, off);
      expect(answered.error?.message).toBe("Unknown tool: get_survey");
    } finally {
      await off.close();
    }
  });
});

describe("the definition only (decision 1)", () => {
  it("creates a draft without dates, reads it and lists it, each with its page's url, audited as a token's", async () => {
    const token = await mint("quiz");
    const made = await draft(token);
    expect(made).toMatchObject({ state: "draft", opensAt: null, closesAt: null, comments: "never", items: ITEMS });
    expect(made.url).toMatch(new RegExp(`/surveys/${made.id}$`));
    expect(Object.keys(made)).not.toContain("participation");
    const { url: _url, ...read } = (await tool(token, "get_survey", { surveyId: made.id })).data;
    expect(AssistantSurvey.strict().parse(read)).toMatchObject({ id: made.id, items: ITEMS });
    const listed = await tool(token, "list_surveys", { classroomId: w.classroomId });
    const row = (listed.data.surveys as (AssistantSurveySummary & { url: string })[]).find((s) => s.id === made.id)!;
    expect(row).toMatchObject({ state: "draft", url: expect.stringContaining(`/surveys/${made.id}`) });
    const [audited] = await auditOf(made.id, "survey.create");
    expect(audited).toMatchObject({ actorType: "api_key", actorUserId: w.owner.id });
  });

  it("never hands a token a count, a rate, a result or a comment, open and closed surveys included", async () => {
    const open = await openSurvey(server, w, { title: "Open one" });
    for (const s of w.students.slice(0, 2)) expect((await send(server, "POST", `/app/api/student/surveys/${open}/send`, s.headers, { answers: answersOf(s.tag) })).statusCode).toBe(200);
    const closed = await closedSurvey(server, w, { title: "Closed one", comments: "all" });
    const token = await mint("quiz");
    const api = await mint("api");
    const bodies: string[] = [];
    for (const [name, args] of [
      ["list_surveys", { classroomId: w.classroomId }],
      ["get_survey", { surveyId: open }],
      ["get_survey", { surveyId: closed }],
      ["update_survey", { surveyId: open, title: "x" }],
      ["update_survey", { surveyId: closed, title: "x" }],
      ["schedule_survey", { surveyId: closed, opensAt: later(2 * HOUR), closesAt: later(3 * HOUR), updatedAt: later(0) }],
    ] as const) {
      bodies.push((await tool(token, name, args)).text);
    }
    // A Full API token on the same routes, from outside the process: the same token view.
    for (const url of [`/app/api/classrooms/${w.classroomId}/surveys`, `/app/api/surveys/${open}`, `/app/api/surveys/${closed}`]) {
      const res = await send(server, "GET", url, bearer(api));
      expect(res.statusCode, res.body).toBe(200);
      bodies.push(res.body);
    }
    const all = bodies.join("\n");
    expect(all).toContain(open);
    expect(all).toContain(closed);
    for (const needle of ["participation", '"sent"', '"seats"', '"results"', '"texts"', '"responses"']) expect(all, needle).not.toContain(needle);
    for (const s of w.students) for (const text of textsOf(s.tag)) expect(all, text).not.toContain(text);
    // The portal's own reads still carry the count.
    const own = await send(server, "GET", `/app/api/surveys/${open}`, w.owner.headers);
    expect(own.json()).toMatchObject({ participation: { sent: 2 } });
  });
});

describe("a draft or a scheduled survey, never an open one (decisions 2 and 4)", () => {
  it("edits a draft's title, items and comments, never its dates nor the comments setting all", async () => {
    const token = await mint("quiz");
    const made = await draft(token);
    const edited = await tool(token, "update_survey", { surveyId: made.id, title: "Mid-term feedback", comments: "picked", items: ITEMS.slice(1) });
    expect(edited.isError, edited.text).toBe(false);
    expect(edited.data).toMatchObject({ title: "Mid-term feedback", comments: "picked", items: ITEMS.slice(1) });
    expect((await tool(token, "update_survey", { surveyId: made.id })).data).toMatchObject({ error: expect.stringMatching(/Nothing to change/) });
    // The tools' schema refuses them; the route refuses them to any token.
    expect((await tool(token, "update_survey", { surveyId: made.id, comments: "all" })).data).toMatchObject({ error: "invalid_arguments" });
    expect((await tool(token, "update_survey", { surveyId: made.id, opensAt: later(2 * HOUR) })).data).toMatchObject({ error: "invalid_arguments" });
    expect((await tool(token, "create_survey", { classroomId: w.classroomId, title: "x", closesAt: later(HOUR) })).data).toMatchObject({ error: "invalid_arguments" });
    const api = bearer(await mint("api"));
    const refused = async (method: "POST" | "PATCH", url: string, payload: object) => {
      const res = await send(server, method, url, api, payload);
      return [res.statusCode, (res.json() as { error: string }).error, (res.json() as { message: string }).message];
    };
    expect(await refused("PATCH", `/app/api/surveys/${made.id}`, { comments: "all" })).toEqual([422, "comments_all", expect.stringMatching(/teacher's choice/)]);
    expect(await refused("PATCH", `/app/api/surveys/${made.id}`, { closesAt: later(2 * HOUR) })).toEqual([422, "dates_by_schedule", expect.stringMatching(/schedule_survey/)]);
    expect(await refused("POST", `/app/api/classrooms/${w.classroomId}/surveys`, { title: "x", opensAt: later(2 * HOUR) })).toEqual([422, "dates_by_schedule", expect.anything()]);
    expect(await refused("POST", `/app/api/classrooms/${w.classroomId}/surveys`, { title: "x", comments: "all" })).toEqual([422, "comments_all", expect.anything()]);
    const [row] = await db().select().from(surveys).where(eq(surveys.id, made.id));
    expect(row).toMatchObject({ comments: "picked", opensAt: null, closesAt: null });
  });

  it("refuses an open and a closed survey, worded for the model, and changes nothing", async () => {
    const token = await mint("quiz");
    const open = await openSurvey(server, w, { title: "Running" });
    const closed = await closedSurvey(server, w, { title: "Done" });
    for (const id of [open, closed]) {
      const edit = await tool(token, "update_survey", { surveyId: id, title: "Renamed" });
      expect(edit.data).toMatchObject({ error: "refused", status: 409, body: { error: "wrong_state", message: expect.stringMatching(/draft or a scheduled survey/) } });
      const [row] = await db().select({ title: surveys.title }).from(surveys).where(eq(surveys.id, id));
      expect(row!.title).not.toBe("Renamed");
    }
    const moved = await tool(token, "schedule_survey", { surveyId: open, opensAt: later(2 * HOUR), closesAt: later(3 * HOUR), updatedAt: later(0) });
    expect(moved.data).toMatchObject({ status: 409, body: { error: "wrong_state" } });
  });
});

describe("schedule_survey (decision 2)", () => {
  it("schedules an hour ahead or more, the dates it read, the token's owner told with the link, audited as a token's", async () => {
    const token = await mint("quiz", w.assistant);
    const made = await draft(token, "Scheduled by the assistant");
    const at = { surveyId: made.id, opensAt: later(2 * HOUR), closesAt: later(26 * HOUR), updatedAt: made.updatedAt };
    expect((await tool(token, "schedule_survey", { ...at, opensAt: later(HOUR - 60_000) })).data).toMatchObject({
      status: 422,
      body: { error: "opens_too_soon", message: expect.stringMatching(/one hour after now/) },
    });
    expect((await tool(token, "schedule_survey", { ...at, closesAt: later(HOUR) })).data).toMatchObject({ status: 422, body: { error: "closes_before_opens" } });
    expect((await tool(token, "schedule_survey", { ...at, updatedAt: later(-5000) })).data).toMatchObject({ status: 409, body: { error: "survey_stale" } });
    const before = await bellsOf("survey_scheduled_by_assistant");
    const done = await tool(token, "schedule_survey", at);
    expect(done.isError, done.text).toBe(false);
    expect(done.data).toMatchObject({ id: made.id, state: "scheduled", opensAt: at.opensAt, closesAt: at.closesAt, url: expect.stringContaining(`/surveys/${made.id}`) });
    const [audited] = await auditOf(made.id, "survey.schedule");
    expect(audited).toMatchObject({ actorType: "api_key", actorUserId: w.assistant.id, payload: { opensAt: at.opensAt, closesAt: at.closesAt } });
    // The token's owner, a member of the staff, and nobody else: not the course's owner, not a student.
    const told = (await bellsOf("survey_scheduled_by_assistant")).filter((n) => !before.some((b) => b.id === n.id));
    expect(told.map((n) => [n.userId, n.payload])).toEqual([
      [w.assistant.id, { kind: "survey_scheduled_by_assistant", surveyId: made.id, surveyTitle: "Scheduled by the assistant", opensAt: at.opensAt }],
    ]);

    // Moved again, with what it read since: scheduled still, the owner told again.
    const read = (await tool(token, "get_survey", { surveyId: made.id })).data as AssistantSurvey;
    const again = await tool(token, "schedule_survey", { ...at, opensAt: later(3 * HOUR), updatedAt: read.updatedAt });
    expect(again.data).toMatchObject({ state: "scheduled", opensAt: later(3 * HOUR) });
    expect((await bellsOf("survey_scheduled_by_assistant")).filter((n) => n.userId === w.assistant.id && (n.payload as { surveyId: string }).surveyId === made.id)).toHaveLength(2);
    // Its edits stand while the opening is an hour away; within the hour they are the teacher's.
    expect((await tool(token, "update_survey", { surveyId: made.id, title: "Still editable" })).isError).toBe(false);
    const now = server.clock.now();
    server.clock.advance(2 * HOUR + 60_000);
    try {
      expect((await tool(token, "update_survey", { surveyId: made.id, title: "Too late" })).data).toMatchObject({ status: 409, body: { error: "opening_near" } });
      const fresh = ((await tool(token, "get_survey", { surveyId: made.id })).data as AssistantSurvey).updatedAt;
      expect((await tool(token, "schedule_survey", { ...at, opensAt: later(2 * HOUR), closesAt: later(5 * HOUR), updatedAt: fresh })).data).toMatchObject({
        status: 409,
        body: { error: "opening_near" },
      });
      // The teacher's own session still changes it.
      expect((await send(server, "PATCH", `/app/api/surveys/${made.id}`, w.owner.headers, { title: "The teacher's" })).statusCode).toBe(200);
    } finally {
      server.clock.set(now);
    }
  });

  it("refuses a survey that asks nothing, as the web's schedule does", async () => {
    const token = await mint("quiz");
    const made = (await tool(token, "create_survey", { classroomId: w.classroomId, title: "Intro only", items: [ITEMS[0]] })).data as AssistantSurvey;
    const res = await tool(token, "schedule_survey", { surveyId: made.id, opensAt: later(2 * HOUR), closesAt: later(3 * HOUR), updatedAt: made.updatedAt });
    expect(res.data).toMatchObject({ status: 422, body: { error: "no_items" } });
  });

  it("a session schedules a draft with its dates in one step too, and moves a scheduled one; the stale is refused", async () => {
    const res = await send(server, "POST", `/app/api/classrooms/${w.classroomId}/surveys`, w.owner.headers, { title: "Web", items: ITEMS });
    const made = res.json() as AssistantSurvey;
    // The clock moves, so the schedule's `updatedAt` is not the creation's.
    server.clock.advance(1000);
    const schedule = (payload: object) => send(server, "POST", `/app/api/surveys/${made.id}/schedule`, w.owner.headers, payload);
    const first = await schedule({ opensAt: later(60_000), closesAt: later(HOUR), updatedAt: made.updatedAt });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toMatchObject({ state: "scheduled", participation: null });
    expect((await schedule({ opensAt: later(120_000), closesAt: later(HOUR), updatedAt: made.updatedAt })).json()).toMatchObject({ error: "survey_stale" });
    const moved = await schedule({ opensAt: later(120_000), closesAt: later(HOUR), updatedAt: (first.json() as AssistantSurvey).updatedAt });
    expect(moved.json()).toMatchObject({ state: "scheduled", opensAt: later(120_000) });
    // The session is never held to the hour, and its schedule tells nobody.
    expect((await bellsOf("survey_scheduled_by_assistant")).filter((n) => (n.payload as { surveyId: string }).surveyId === made.id)).toEqual([]);
  });
});

describe("the consent and the reach (decision 3)", () => {
  it("lets an older consent create and edit a draft, refuses it a schedule and a scheduled survey's edit", async () => {
    const old = await mint("quiz", w.owner, SURVEYS_CONSENT - 1);
    const made = await draft(old, "Under the older consent");
    expect((await tool(old, "update_survey", { surveyId: made.id, title: "Renamed" })).isError).toBe(false);
    const read = (await tool(old, "get_survey", { surveyId: made.id })).data as AssistantSurvey;
    const refused = await tool(old, "schedule_survey", { surveyId: made.id, opensAt: later(2 * HOUR), closesAt: later(3 * HOUR), updatedAt: read.updatedAt });
    expect(refused.data).toMatchObject({ status: 403, body: { error: "consent_required", message: expect.stringMatching(/schedule a questionnaire.*reconnect the assistant/) } });
    expect((await db().select({ state: surveys.state }).from(surveys).where(eq(surveys.id, made.id)))[0]!.state).toBe("draft");
    const fresh = await mint("quiz");
    expect((await tool(fresh, "schedule_survey", { surveyId: made.id, opensAt: later(2 * HOUR), closesAt: later(3 * HOUR), updatedAt: read.updatedAt })).isError).toBe(false);
    expect((await tool(old, "update_survey", { surveyId: made.id, title: "Again" })).data).toMatchObject({ status: 403, body: { error: "consent_required" } });
    expect((await tool(fresh, "update_survey", { surveyId: made.id, title: "Again" })).isError).toBe(false);
  });

  it("a reading token writes nothing; a stranger, the help assistant's token and another course's classroom get the 404", async () => {
    const reading = await mint("quiz:read");
    expect((await tool(reading, "create_survey", { classroomId: w.classroomId, title: "x" })).data).toMatchObject({ error: "insufficient_scope" });
    const made = await draft(await mint("quiz"), "Reach");
    const stranger = await mint("quiz", w.stranger);
    expect((await tool(stranger, "get_survey", { surveyId: made.id })).data).toMatchObject({ status: 404 });
    expect((await tool(stranger, "list_surveys", { classroomId: w.classroomId })).data).toMatchObject({ status: 404 });
    expect((await tool(await mint("quiz"), "create_survey", { classroomId: w.foreignId, title: "x" })).data).toMatchObject({ status: 404 });
    const assist = await mintAssistToken(db(), w.owner.id, server.app.clock.now());
    const helper = injectedApi(server.app, `Bearer ${assist.token}`, "http://web.test");
    await expect(helper.get(`/surveys/${made.id}`)).rejects.toMatchObject({ status: 404 });
    await expect(helper.get(`/classrooms/${w.classroomId}/surveys`)).rejects.toMatchObject({ status: 404 });
  });
});
