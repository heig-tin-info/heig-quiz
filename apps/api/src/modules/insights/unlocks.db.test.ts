/**
 * The class insights over MCP (ADR-151) over the real application, through
 * the MCP endpoint the way an assistant calls them.
 *
 * The world: one classroom of three claimed students under distinctive
 * names, a released exam and a component of the mean; the course's owner,
 * an assistant of its staff, a teacher off it, an administrator. Each test
 * mints its own connections, so no unlock outlives its test. What it pins:
 * the aggregates for any assistant token, a column of fewer than five grades
 * absent from all of it, and
 * nobody off the staff; the rows locked behind a link that names the calling
 * connection, which only that connection's owner resolves; the grant refused
 * to every caller but the owner on their own seat in their own portal
 * session; under the unlock, the rows of THAT connection only (an OAuth
 * grant's every access token), never a name nor a seat, sorted by handle,
 * keyed by the classroom's activities and components only; the ends of an
 * unlock, a demotion included; the audit entries; the page's own read still
 * closed to every token.
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  AssistantClassroomInsights,
  ClassroomInsights,
  InsightsUnlock,
  InsightsUnlockRequestView,
  InsightsUnlocks,
  MCP_CONSENT_REVISION,
  type ApiTokenCreated,
  type AssistantInsightsStudents,
  type TokenScope,
} from "@quiz/contracts";
import { ASSISTANT_PAGE_CHARS } from "@quiz/domain";
import { registerForTests } from "@quiz/registry/server";

import { refresh } from "../../auth/oauth/service.js";
import { hashToken } from "../../auth/session.js";
import { mintAssistToken } from "../../auth/tokens.js";
import { auditLog, classrooms, courseStaff, enrollments, evaluations, gradebookComponents, insightsUnlocks, oauthClients, oauthGrants } from "../../db/schema.js";
import { fakeShort } from "../../test/fakeType.js";
import { sessionOf, testServer, type Actor, type TestServer } from "../../test/http.js";
import { seedLive, type Seeded } from "../../test/live.js";
import * as evaluationService from "../evaluation/service.js";
import { injectedApi } from "../mcp/service.js";

const WEB = "http://web.test";
const HOUR = 3_600_000;

let server: TestServer;
let restore: () => void;
let owner: Actor;
let assistant: Actor;
let outsider: Actor;
let admin: Actor;
let students: Actor[];
let seed: Seeded;
let componentId: string;
let retakeId: string;
const RETAKE_TITLE = "Individual retake Zuberbuehler0";
/** Every seat's ids, names and addresses: none may reach an assistant. */
let secrets: string[];

const db = () => server.app.db;

async function mint(who: Actor, scope: TokenScope = "quiz", name = "Claude Desktop"): Promise<ApiTokenCreated> {
  const res = await server.app.inject({
    method: "POST",
    url: "/app/api/me/tokens",
    headers: who.headers,
    payload: { name, scope, expiresInDays: 30, consentRevision: MCP_CONSENT_REVISION },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as ApiTokenCreated;
}

/** `get_classroom_insights` through the MCP endpoint, as an assistant calls it. */
async function tool(token: string, args: Record<string, unknown> = {}) {
  const res = await server.app.inject({
    method: "POST",
    url: "/app/api/mcp",
    headers: { authorization: `Bearer ${token}` },
    payload: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "get_classroom_insights", arguments: { classroomId: seed.classroomId, ...args } },
    },
  });
  expect(res.statusCode, res.body).toBe(200);
  const { result } = res.json() as { result: { isError: boolean; content: { text: string }[] } };
  return { isError: result.isError, text: result.content[0]!.text, data: JSON.parse(result.content[0]!.text) };
}

/** A read the tool answered, parsed by its contract. */
async function insightsOf(token: string, args: Record<string, unknown> = {}) {
  const { isError, text, data } = await tool(token, args);
  expect(isError, text).toBe(false);
  expect(data.url).toBe(`${WEB}/classrooms/${args["classroomId"] ?? seed.classroomId}/grades/insights`);
  return { text, insights: AssistantClassroomInsights.parse(data) };
}

const stateOf = async (token: string) => (await insightsOf(token, { students: true })).insights.students?.state;

/** The connection the locked read's link names. */
async function linkOf(token: string): Promise<string> {
  const { insights } = await insightsOf(token, { students: true });
  expect(insights.students?.state).toBe("locked");
  const url = new URL((insights.students as { unlockUrl: string }).unlockUrl);
  expect(url.origin + url.pathname).toBe(`${WEB}/classrooms/${seed.classroomId}/grades/insights/unlock`);
  return url.searchParams.get("connection")!;
}

const insightsUrl = (path: string, classroomId = seed.classroomId) => `/app/api/classrooms/${classroomId}/insights/${path}`;

const view = (headers: Record<string, string>, connection: string) =>
  server.app.inject({ method: "GET", url: insightsUrl(`unlock-request?connection=${encodeURIComponent(connection)}`), headers });

const grant = (headers: Record<string, string>, connection: string, duration = "24h", classroomId = seed.classroomId) =>
  server.app.inject({ method: "POST", url: insightsUrl("unlocks", classroomId), headers, payload: { connection, duration } });

async function granted(connection: string, duration = "24h") {
  const res = await grant(owner.headers, connection, duration);
  expect(res.statusCode, res.body).toBe(201);
  return InsightsUnlock.parse(res.json());
}

/** A fresh token of the owner's, unlocked: its token and its unlock. */
async function unlockedToken(duration = "24h") {
  const minted = await mint(owner);
  return { ...minted, unlock: await granted(await linkOf(minted.token), duration) };
}

async function listed(headers = owner.headers) {
  const res = await server.app.inject({ method: "GET", url: insightsUrl("unlocks"), headers });
  expect(res.statusCode, res.body).toBe(200);
  return InsightsUnlocks.parse(res.json());
}

const listedIds = async () => (await listed()).map((unlock) => unlock.id);

const revoke = (headers: Record<string, string>, id: string) => server.app.inject({ method: "DELETE", url: insightsUrl(`unlocks/${id}`), headers });

const auditOf = (action: "insights.unlock" | "insights.unlock_revoke" | "insights.unlocked_read", unlockId: string) =>
  db()
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.action, action), eq(auditLog.subjectId, seed.classroomId)))
    .then((rows) => rows.filter((row) => (row.payload as { unlockId?: string }).unlockId === unlockId));

const setRole = (role: "owner" | "assistant") =>
  db().update(courseStaff).set({ role }).where(and(eq(courseStaff.courseId, seed.courseId), eq(courseStaff.userId, owner.id)));

/** An OAuth grant of `userId` (ADR-023), and fresh access tokens of it, minted the way a refresh mints them. */
async function oauthConnection(userId: string) {
  const clientId = `client-${randomUUID()}`;
  await db().insert(oauthClients).values({ id: clientId, kind: "dcr", name: "Claude", redirectUris: ["https://claude.ai/api/mcp/auth_callback"] });
  const grantId = randomUUID();
  let refreshToken = `quiz_ort_${randomUUID()}`;
  await db().insert(oauthGrants).values({
    id: grantId,
    userId,
    clientId,
    scope: "quiz",
    resource: "http://localhost:3000/app/api/mcp",
    refreshHash: hashToken(refreshToken),
    expiresAt: new Date(server.clock.now().getTime() + 90 * 24 * HOUR),
    consentRevision: MCP_CONSENT_REVISION,
  });
  const access = async () => {
    const issued = await refresh(db(), { refreshToken, clientId, resource: undefined, now: server.clock.now() });
    refreshToken = issued.refresh_token;
    return issued.access_token;
  };
  return { grantId, access };
}

beforeAll(async () => {
  restore = registerForTests(fakeShort);
  server = await testServer({ WEB_URL: WEB });
  server.clock.set("2026-11-29T09:00:00.000Z");
  owner = await server.signIn("teacher");
  assistant = await server.signIn("teacher");
  outsider = await server.signIn("teacher");
  admin = await server.signIn("admin");
  students = await Promise.all([0, 1, 2, 3, 4, 5].map(() => server.signIn("student")));
  seed = await seedLive(db(), { teacherId: owner.id, studentIds: students.map((s) => s.id), questions: 1 });
  await db().insert(courseStaff).values({ courseId: seed.courseId, userId: assistant.id, role: "assistant" });
  componentId = randomUUID();
  await db().insert(gradebookComponents).values({ id: componentId, courseId: seed.courseId, name: "Cours", createdAt: new Date(), updatedAt: new Date() });
  const seats = await db().select().from(enrollments).where(eq(enrollments.classroomId, seed.classroomId));
  for (const [i, seat] of seats.entries()) {
    await db().update(enrollments).set({ nom: `Zuberbuehler${i}`, prenom: `Philippa${i}` }).where(eq(enrollments.id, seat.id));
  }
  secrets = seats.flatMap((seat, i) => [seat.id, seat.userId!, seat.email, `Zuberbuehler${i}`, `Philippa${i}`]);
  // A released exam: a column of five grades and an absence, its cells and the signals before it.
  await db().update(evaluations).set({ state: "released", releasedAt: server.clock.now() }).where(eq(evaluations.id, seed.evaluationId));
  const ordered = [...seats].sort((a, b) => a.nom.localeCompare(b.nom));
  for (const seat of ordered.slice(0, 5)) await mark(seed.evaluationId, seat.id);
  // An individual retake, released, named after its one student: a column an assistant never sees.
  const created = await evaluationService.createEvaluation(db(), { classroomId: seed.classroomId, title: RETAKE_TITLE, mode: "exam", createdBy: owner.id });
  retakeId = created.id;
  await db().update(evaluations).set({ state: "released", releasedAt: server.clock.now() }).where(eq(evaluations.id, retakeId));
  await mark(retakeId, ordered[0]!.id);
});

/** A teacher's grade of 8/10 in a column of the gradebook. */
async function mark(evaluationId: string, enrollmentId: string) {
  const res = await server.app.inject({
    method: "PUT",
    url: `/app/api/classrooms/${seed.classroomId}/gradebook/columns/evaluation/${evaluationId}/marks/${enrollmentId}`,
    headers: owner.headers,
    payload: { kind: "score", points: 8, max: 10, override: true },
  });
  expect(res.statusCode, res.body).toBe(200);
}

afterAll(async () => {
  await server.close();
  restore();
});

describe("the aggregates, for any assistant token", () => {
  it("hands a quiz, a quiz:read and an api token the class part, no student row and no name", async () => {
    for (const scope of ["quiz", "quiz:read"] as const) {
      const { text, insights } = await insightsOf((await mint(owner, scope)).token);
      expect(insights.students).toBeUndefined();
      expect(insights.class?.students).toBe(6);
      expect(insights.class?.columns.map((c) => c.activityId)).toEqual([seed.evaluationId]);
      for (const secret of secrets) expect(text).not.toContain(secret);
    }
    // A full API token calls the route itself, from outside.
    const direct = await server.app.inject({
      method: "GET",
      url: insightsUrl("assistant"),
      headers: { authorization: `Bearer ${(await mint(owner, "api")).token}` },
    });
    expect(direct.statusCode, direct.body).toBe(200);
    expect(Object.keys(direct.json()).sort()).toEqual(["asOf", "class"]);
    for (const secret of secrets) expect(direct.body).not.toContain(secret);
    // No aggregate read is audited.
    expect(await db().select().from(auditLog).where(eq(auditLog.action, "insights.unlocked_read"))).toHaveLength(0);
  });

  it("hides a column of fewer than five grades, its associations and its keys, which the page keeps", async () => {
    const page = await server.app.inject({ method: "GET", url: `/app/api/classrooms/${seed.classroomId}/insights`, headers: owner.headers });
    const full = ClassroomInsights.parse(page.json());
    expect(full.class.columns.map((c) => c.activityId).sort()).toEqual([seed.evaluationId, retakeId].sort());
    expect(page.body).toContain(RETAKE_TITLE);
    const { token } = await unlockedToken();
    for (const offset of [0, 1]) {
      const { text, insights } = await insightsOf(token, { students: true, offset });
      for (const hidden of [RETAKE_TITLE, retakeId]) expect(text).not.toContain(hidden);
      if (offset === 0) {
        expect(insights.class!.columns.map((c) => c.activityId)).toEqual([seed.evaluationId]);
        expect(insights.class!.columns[0]).toMatchObject({ n: 6, absent: 1, min: expect.any(Number), max: expect.any(Number) });
      }
    }
    // Locked, the same.
    const locked = await tool((await mint(owner)).token);
    for (const hidden of [RETAKE_TITLE, retakeId]) expect(locked.text).not.toContain(hidden);
  });

  it("gives no class mean nor passing count for a class of fewer than five means, which the page gives", async () => {
    const small = await seedLive(db(), { teacherId: owner.id, students: 2, questions: 1 });
    await db().update(evaluations).set({ state: "released", releasedAt: server.clock.now() }).where(eq(evaluations.id, small.evaluationId));
    const page = ClassroomInsights.parse((await server.app.inject({ method: "GET", url: `/app/api/classrooms/${small.classroomId}/insights`, headers: owner.headers })).json());
    expect(page.class.passing).toBe(0);
    expect(page.class.classMean).not.toBeNull();
    const { insights } = await insightsOf((await mint(owner)).token, { classroomId: small.classroomId });
    // Two means: the class mean would be two students' grades, one each of them in a class of one.
    expect(insights.class?.passing).toBeNull();
    expect(insights.class?.classMean).toBeNull();
  });

  it("answers a teacher off the staff the 404 of a missing classroom", async () => {
    const stranger = (await mint(outsider)).token;
    const real = await tool(stranger);
    const missing = await tool(stranger, { classroomId: randomUUID() });
    expect(real.data).toMatchObject({ error: "refused", status: 404 });
    expect(real.text).toBe(missing.text);
  });

  it("refuses the help assistant's token, and serves a portal session the aggregates but never rows", async () => {
    const assist = await mintAssistToken(db(), owner.id, server.clock.now());
    await expect(injectedApi(server.app, `Bearer ${assist.token}`, WEB).get(`/classrooms/${seed.classroomId}/insights/assistant`)).rejects.toMatchObject({
      status: 404,
    });
    expect((await server.app.inject({ method: "GET", url: insightsUrl("assistant"), headers: owner.headers })).statusCode).toBe(200);
    const rows = await server.app.inject({ method: "GET", url: insightsUrl("assistant?students=1"), headers: owner.headers });
    expect(rows.statusCode).toBe(403);
    expect(rows.json()).toMatchObject({ error: "connection_required" });
  });

  it("keeps the page's own read closed to every token, an OAuth connection's included", async () => {
    const { access } = await oauthConnection(owner.id);
    const bearers = [(await mint(owner)).token, (await mint(owner, "quiz:read")).token, (await mint(owner, "api")).token, await access()];
    for (const bearer of bearers) {
      await expect(injectedApi(server.app, `Bearer ${bearer}`, WEB).get(`/classrooms/${seed.classroomId}/insights`)).rejects.toMatchObject({ status: 404 });
    }
  });
});

describe("the rows, locked", () => {
  it("hands a link naming the calling connection, no row, nothing stored", async () => {
    const minted = await mint(owner);
    const before = await db().select().from(insightsUnlocks);
    const { text } = await insightsOf(minted.token, { students: true });
    expect(await linkOf(minted.token)).toBe(`t.${minted.id}`);
    for (const secret of secrets) expect(text).not.toContain(secret);
    expect(text).not.toContain(minted.token);
    expect(await db().select().from(insightsUnlocks)).toEqual(before);
  });

  it("resolves the connection for its owner only, while it lives", async () => {
    const minted = await mint(owner);
    const ref = await linkOf(minted.token);
    const shown = await view(owner.headers, ref);
    expect(shown.statusCode, shown.body).toBe(200);
    expect(InsightsUnlockRequestView.parse(shown.json())).toEqual({
      classroom: { id: seed.classroomId, name: "A" },
      course: { id: seed.courseId, name: "Programmation C" },
      connection: { kind: "token", name: "Claude Desktop", createdAt: minted.createdAt },
    });
    // Someone else's connection, a grant id that does not exist, a malformed one.
    const theirs = `t.${(await mint(assistant)).id}`;
    for (const missing of [theirs, `o.${minted.id}`, `t.${randomUUID()}`]) {
      const res = await view(owner.headers, missing);
      expect(res.statusCode, missing).toBe(404);
      expect(res.json()).toMatchObject({ error: "not_found" });
    }
    expect((await view(owner.headers, `x.${minted.id}`)).statusCode).toBe(400);
    // Someone else on the staff: not their connection. Off the staff: the classroom's 404.
    expect((await view(assistant.headers, ref)).statusCode).toBe(404);
    expect((await view(outsider.headers, ref)).statusCode).toBe(404);
    // A token never resolves one, nor lists the unlocks.
    const bearer = { authorization: `Bearer ${(await mint(owner, "api")).token}` };
    expect((await view(bearer, ref)).json()).toMatchObject({ error: "session_required" });
    expect((await server.app.inject({ method: "GET", url: insightsUrl("unlocks"), headers: bearer })).statusCode).toBe(403);
    // Revoked, it names nothing.
    await server.app.inject({ method: "DELETE", url: `/app/api/me/tokens/${minted.id}`, headers: owner.headers });
    expect((await view(owner.headers, ref)).statusCode).toBe(404);
    expect((await grant(owner.headers, ref)).statusCode).toBe(404);
  });
});

describe("the grant", () => {
  it("is refused to a staff assistant, a bearer token, an impersonation and Super Powers without a seat", async () => {
    const assistantToken = await mint(assistant);
    const theirs = await linkOf(assistantToken.token);
    const byAssistant = await grant(assistant.headers, theirs);
    expect(byAssistant.statusCode).toBe(403);
    expect(byAssistant.json()).toMatchObject({ error: "owner_required" });

    const ownerToken = await mint(owner);
    const ref = await linkOf(ownerToken.token);
    const byToken = await grant({ authorization: `Bearer ${(await mint(owner, "api")).token}` }, ref);
    expect(byToken.statusCode).toBe(403);
    expect(byToken.json()).toMatchObject({ error: "session_required" });
    const impersonation = await sessionOf(db(), students[0]!.id, { kind: "impersonation", actorUserId: admin.id });
    expect((await grant(impersonation, ref)).statusCode).toBe(403);
    // Another owner's connection: not the caller's.
    expect((await grant(owner.headers, `t.${(await mint(assistant)).id}`)).statusCode).toBe(404);
    // An administrator with Super Powers reaches the classroom, not an owner's seat: even for their own token.
    const powered = await server.signInWithSuperPowers();
    const adminToken = await mint(powered);
    const theirOwn = `t.${adminToken.id}`;
    expect((await view(powered.headers, theirOwn)).statusCode).toBe(200);
    const bySuperPowers = await grant(powered.headers, theirOwn);
    expect(bySuperPowers.statusCode).toBe(403);
    expect(bySuperPowers.json()).toMatchObject({ error: "owner_required" });
    expect((await grant(owner.headers, ref, "30d")).statusCode).toBe(400);
    for (const { id } of [assistantToken, ownerToken, adminToken]) {
      expect(await db().select().from(insightsUnlocks).where(eq(insightsUnlocks.tokenId, id))).toHaveLength(0);
    }
  });

  it("unlocks THAT connection's rows: handles only, sorted, keyed by the classroom's own ids; audited", async () => {
    const { token, id, unlock } = await unlockedToken();
    expect(unlock).toMatchObject({
      connection: { kind: "token", name: "Claude Desktop" },
      level: "handle",
      grantedBy: { userId: owner.id },
      expiresAt: new Date(server.clock.now().getTime() + 24 * HOUR).toISOString(),
    });
    expect(await listed()).toContainEqual(unlock);
    expect(await listed(assistant.headers)).toContainEqual(unlock);

    const { text, insights } = await insightsOf(token, { students: true });
    const rows = insights.students;
    expect(rows).toMatchObject({ state: "unlocked", total: 6, offset: 0, next: null, expiresAt: unlock.expiresAt });
    if (rows?.state !== "unlocked") throw new Error("locked");
    const handles = rows.rows.map((row) => row.handle);
    expect(handles).toEqual([...handles].sort());
    expect(new Set(handles).size).toBe(6);
    for (const row of rows.rows) {
      expect(Object.keys(row).sort()).toEqual(["cells", "componentMeans", "handle", "mean", "signals", "signalsBefore"]);
      // Every key is an activity or a component of the classroom: never a seat's or a person's.
      expect(Object.keys(row.cells)).toEqual([seed.evaluationId]);
      expect(Object.keys(row.signalsBefore)).toEqual([seed.evaluationId]);
      expect(Object.keys(row.componentMeans)).toEqual([componentId]);
    }
    for (const secret of secrets) expect(text).not.toContain(secret);
    // Past the last row, an empty page, without the class part.
    const past = (await insightsOf(token, { students: true, offset: 6 })).insights;
    expect(past.class).toBeUndefined();
    expect(past.students).toMatchObject({ state: "unlocked", offset: 6, next: null, rows: [] });

    // Another token of the same teacher, and a read-only one, are other connections: locked.
    expect(await stateOf((await mint(owner)).token)).toBe("locked");
    expect(await stateOf((await mint(owner, "quiz:read")).token)).toBe("locked");

    const [given] = await auditOf("insights.unlock", unlock.id);
    expect(given).toMatchObject({
      actorUserId: owner.id,
      actorType: "user",
      subjectType: "classroom",
      payload: { connection: { kind: "token", id }, level: "handle", duration: "24h" },
    });
    const reads = await auditOf("insights.unlocked_read", unlock.id);
    expect(reads).toHaveLength(2);
    expect(reads[0]).toMatchObject({ actorUserId: owner.id, actorType: "api_key", payload: { connection: { kind: "token", id }, level: "handle", offset: 0 } });
    for (const handle of handles) expect(JSON.stringify(reads)).not.toContain(handle);
  });

  it("binds an OAuth connection by its grant: a fresh access token of it stays unlocked", async () => {
    const { grantId, access } = await oauthConnection(owner.id);
    const first = await access();
    const ref = await linkOf(first);
    expect(ref).toBe(`o.${grantId}`);
    const unlock = await granted(ref);
    expect(unlock.connection).toEqual({ kind: "oauth", name: "Claude" });
    expect(await stateOf(first)).toBe("unlocked");
    expect(await stateOf(await access())).toBe("unlocked");
    // A reconnection is a new grant: locked.
    expect(await stateOf(await (await oauthConnection(owner.id)).access())).toBe("locked");
    // Disconnected from the settings: listed no more; purged: gone with its grant.
    expect((await server.app.inject({ method: "DELETE", url: `/app/api/me/connections/${grantId}`, headers: owner.headers })).statusCode).toBe(204);
    expect(await listedIds()).not.toContain(unlock.id);
    await db().delete(oauthGrants).where(eq(oauthGrants.id, grantId));
    expect(await db().select().from(insightsUnlocks).where(eq(insightsUnlocks.id, unlock.id))).toHaveLength(0);
  });

  it("keeps one row per classroom and connection: granted again, a shorter duration shortens it", async () => {
    const { id, unlock } = await unlockedToken("7d");
    const shorter = await granted(`t.${id}`, "1h");
    expect(shorter.id).toBe(unlock.id);
    expect(shorter.expiresAt).toBe(new Date(server.clock.now().getTime() + HOUR).toISOString());
    expect(await db().select().from(insightsUnlocks).where(eq(insightsUnlocks.tokenId, id))).toHaveLength(1);
  });

  it("hands a big class's rows a page at a time, within the budget over the rows", async () => {
    const big = await seedLive(db(), { teacherId: owner.id, students: 150, questions: 1 });
    await db().update(evaluations).set({ state: "released", releasedAt: server.clock.now() }).where(eq(evaluations.id, big.evaluationId));
    const minted = await mint(owner);
    expect((await grant(owner.headers, `t.${minted.id}`, "1h", big.classroomId)).statusCode).toBe(201);
    let offset: number | null = 0;
    let seen = 0;
    while (offset !== null) {
      const page: AssistantInsightsStudents | undefined = (await insightsOf(minted.token, { classroomId: big.classroomId, students: true, offset })).insights.students;
      if (page?.state !== "unlocked") throw new Error("locked");
      expect(JSON.stringify(page.rows).length).toBeLessThanOrEqual(ASSISTANT_PAGE_CHARS + page.rows.length + 1);
      seen += page.rows.length;
      offset = page.next;
    }
    expect(seen).toBe(150);
    expect((await insightsOf(minted.token, { classroomId: big.classroomId, students: true })).insights.students).toMatchObject({ next: expect.any(Number) });
  });
});

describe("the end of an unlock", () => {
  it("ends at its expiry, by the server's clock", async () => {
    const { token, unlock } = await unlockedToken("1h");
    expect(await stateOf(token)).toBe("unlocked");
    server.clock.advance(HOUR);
    expect(await stateOf(token)).toBe("locked");
    expect(await listedIds()).not.toContain(unlock.id);
  });

  it("ends when an owner revokes it, never an assistant nor a token; Super Powers may; audited", async () => {
    const { token, id, unlock } = await unlockedToken();
    const byAssistant = await revoke(assistant.headers, unlock.id);
    expect(byAssistant.statusCode).toBe(403);
    expect(byAssistant.json()).toMatchObject({ error: "owner_required" });
    expect((await revoke({ authorization: `Bearer ${(await mint(owner, "api")).token}` }, unlock.id)).statusCode).toBe(403);
    expect((await revoke(owner.headers, unlock.id)).statusCode).toBe(204);
    expect((await revoke(owner.headers, unlock.id)).statusCode).toBe(404);
    expect(await stateOf(token)).toBe("locked");
    expect(await db().select().from(insightsUnlocks).where(eq(insightsUnlocks.id, unlock.id))).toHaveLength(0);
    const [revoked] = await auditOf("insights.unlock_revoke", unlock.id);
    expect(revoked).toMatchObject({ actorUserId: owner.id, actorType: "user", payload: { connection: { kind: "token", id } } });
    const other = await unlockedToken();
    expect((await revoke((await server.signInWithSuperPowers()).headers, other.unlock.id)).statusCode).toBe(204);
  });

  it("holds while the granter is an owner: a demotion suspends it, a promotion within its duration revives it", async () => {
    const { token, unlock } = await unlockedToken();
    await setRole("assistant");
    try {
      expect(await stateOf(token)).toBe("locked");
      expect((await listed(assistant.headers)).map((u) => u.id)).not.toContain(unlock.id);
    } finally {
      await setRole("owner");
    }
    expect(await stateOf(token)).toBe("unlocked");
    expect(await listedIds()).toContain(unlock.id);
    // Off the staff, the classroom is a 404; a seat given back revives it.
    await db().delete(courseStaff).where(and(eq(courseStaff.courseId, seed.courseId), eq(courseStaff.userId, owner.id)));
    expect((await tool(token, { students: true })).data).toMatchObject({ error: "refused", status: 404 });
    await db().insert(courseStaff).values({ courseId: seed.courseId, userId: owner.id, role: "owner" });
    expect(await stateOf(token)).toBe("unlocked");
  });

  it("ends with its token, revoked, and with its classroom, deleted", async () => {
    const { id, unlock } = await unlockedToken();
    expect((await server.app.inject({ method: "DELETE", url: `/app/api/me/tokens/${id}`, headers: owner.headers })).statusCode).toBe(200);
    expect(await listedIds()).not.toContain(unlock.id);
    await db().delete(classrooms).where(eq(classrooms.id, seed.classroomId));
    expect(await db().select().from(insightsUnlocks).where(eq(insightsUnlocks.classroomId, seed.classroomId))).toHaveLength(0);
  });
});
