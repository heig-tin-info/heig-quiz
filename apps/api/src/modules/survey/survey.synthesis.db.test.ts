/**
 * The class synthesis of a closed survey (ADR-153 §22, the product owner's
 * decisions of 2026-12-13): offered under `picked` or `all` from the
 * minimum of responses and five texts shown to the class; written by the
 * model from what the presentation shows only, naming nobody; never
 * edited; shown on the presentation only once a member of the staff
 * switches it on, every regeneration clearing that; withdrawn for good
 * when a text it read is hidden, a regeneration the only way back; the
 * presentation checking all of it at every read. Its staff routes refuse
 * every caller but the course's staff in the web app. Its other exits are
 * the anonymity test's.
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { MCP_CONSENT_REVISION, SurveyPresentation, SurveyResults, SurveySynthesisView } from "@quiz/contracts";
import type { SurveyAnswerSet } from "@quiz/domain";

import { createApiToken, mintAssistToken } from "../../auth/tokens.js";
import { loadConfig } from "../../config.js";
import { auditLog, surveyAnalyses } from "../../db/schema.js";
import { sessionOf, testServer, type TestServer } from "../../test/http.js";
import { answer, answersOf, call, closedSurvey, openSurvey, surveyWorld, type SurveyWorld } from "../../test/survey.js";
import { gatewayGrader } from "../llm/grader.js";
import type { LlmProvider, ProviderRequest } from "../llm/provider.js";
import { createLlm, LlmGateway, writeSettings } from "../llm/service.js";

const SECRET = "test-llm-master-key-0123456789abcdef";
let server: TestServer;

/** Every request the fake provider was handed, and its next reply. */
const seen: ProviderRequest<unknown>[] = [];
let reply: () => Promise<unknown> = () => Promise.resolve(null);
const fake: LlmProvider = {
  id: "anthropic",
  converse: () => Promise.reject(new Error("no conversation here")),
  async complete<T>(req: ProviderRequest<T>) {
    seen.push(req as ProviderRequest<unknown>);
    // As the provider: a reply the schema refuses is no value (the gateway asks once more).
    const parsed = req.schema.safeParse(await reply());
    return { value: parsed.success ? parsed.data : null, model: "claude-sonnet-5-5", inputTokens: 100, outputTokens: 50 };
  },
};
const THEMES = { themes: [{ heading: "Le rythme", paragraph: "La plupart trouvent le rythme adapté." }] };
const gateway = () =>
  gatewayGrader(new LlmGateway({ db: server.app.db, clock: server.clock, config: loadConfig({ NODE_ENV: "test", LLM_KEY_SECRET: SECRET }), provider: fake }));
const stub = () => createLlm({ LLM_PROVIDER: "stub" }, null);

beforeAll(async () => {
  server = await testServer({ LLM_KEY_SECRET: SECRET });
  server.clock.set(new Date());
  const admin = await server.signIn("admin");
  await writeSettings(server.app.db, { LLM_KEY_SECRET: SECRET }, { apiKey: "sk-ant-api03-test-key-0123456789-WXYZ" }, admin.id, server.clock.now());
  server.app.llm = null;
});
afterAll(async () => {
  await server.close();
});
afterEach(() => {
  server.app.llm = null;
  seen.length = 0;
  reply = () => Promise.resolve(null);
});

const db = () => server.app.db;
const path = (id: string) => `/app/api/surveys/${id}/synthesis`;
const view = async (id: string, headers: Record<string, string>) => {
  const res = await call(server, "GET", path(id), headers);
  expect(res.statusCode, res.body).toBe(200);
  return SurveySynthesisView.parse(res.json());
};
const ask = (id: string, headers: Record<string, string>) => call(server, "POST", path(id), headers);
const show = (id: string, headers: Record<string, string>, shown = true) => call(server, "PUT", `${path(id)}/shown`, headers, { shown });
const wall = async (id: string, headers: Record<string, string>) => {
  const res = await call(server, "GET", `/app/api/surveys/${id}/presentation`, headers);
  expect(res.statusCode, res.body).toBe(200);
  return SurveyPresentation.parse(res.json());
};
const results = async (id: string, headers: Record<string, string>) =>
  SurveyResults.parse((await call(server, "GET", `/app/api/surveys/${id}/results`, headers)).json());
const mark = (id: string, textId: string, headers: Record<string, string>, shown: boolean) =>
  call(server, "PUT", `/app/api/surveys/${id}/texts/${textId}`, headers, { shown });

/** A closed survey of six students under `all`: eighteen texts, every one shown. */
async function presentable(over: Record<string, unknown> = {}): Promise<{ w: SurveyWorld; id: string }> {
  const w = await surveyWorld(server, 6);
  return { w, id: await closedSurvey(server, w, { comments: "all", ...over }) };
}

/** A synthesis asked for and stored (the job runs inline): its view. */
async function written(id: string, headers: Record<string, string>) {
  const res = await ask(id, headers);
  expect(res.statusCode, res.body).toBe(202);
  const after = await view(id, headers);
  expect(after.synthesis, JSON.stringify(after)).not.toBeNull();
  return after.synthesis!;
}

describe("the offer (§22, 2026-12-13)", () => {
  it("is absent without a model, and the launch answers 503", async () => {
    const { w, id } = await presentable();
    expect((await view(id, w.owner.headers)).offer).toBe("llm_off");
    expect((await ask(id, w.owner.headers)).json()).toEqual({ error: "llm_not_configured" });
  });

  it("is never offered under the setting never, and counts the texts shown under picked", async () => {
    server.app.llm = stub();
    const { w, id } = await presentable({ comments: "never" });
    expect((await view(id, w.owner.headers)).offer).toBe("comments_never");
    expect((await ask(id, w.owner.headers)).json()).toMatchObject({ error: "analysis_unavailable" });

    const picked = await closedSurvey(server, w, { comments: "picked" });
    expect((await view(picked, w.owner.headers)).offer).toBe("too_few_texts");
    expect((await ask(picked, w.owner.headers)).json()).toMatchObject({ error: "analysis_unavailable" });
    const texts = (await results(picked, w.owner.headers)).texts;
    for (const t of texts.slice(0, 5)) expect((await mark(picked, t.id, w.owner.headers, true)).statusCode).toBe(200);
    expect((await view(picked, w.owner.headers)).offer).toBe("available");
  });

  it("holds a lease of its own: a running analysis does not block it", async () => {
    server.app.llm = stub();
    const { w, id } = await presentable();
    const now = server.clock.now();
    await db().insert(surveyAnalyses).values({ surveyId: id, kind: "staff", runningSince: now });
    expect((await call(server, "POST", `/app/api/surveys/${id}/analysis`, w.owner.headers)).json()).toMatchObject({ error: "analysis_running" });
    expect((await ask(id, w.owner.headers)).statusCode).toBe(202);
  });
});

describe("what the model reads (§22, decision 4)", () => {
  it("what the presentation shows only: a hidden text's marker never reaches the prompt; the answers beside the texts are the wall's", async () => {
    server.app.llm = gateway();
    reply = () => Promise.resolve(THEMES);
    const { w, id } = await presentable();
    const hidden = (await results(id, w.owner.headers)).texts[0]!;
    expect((await mark(id, hidden.id, w.owner.headers, false)).statusCode).toBe(200);
    await written(id, w.assistant.headers);
    expect(seen).toHaveLength(1);
    const { system, prompt } = seen[0]!;
    expect(prompt).not.toContain(hidden.text);
    // As many texts as the presentation shows, as many beside an answer as it serves with one (the
    // test's tags are hex, which the mask may take for a handle: counted, not compared word for word).
    const shown = await wall(id, w.owner.headers);
    expect([...prompt.matchAll(/^- "(pace-comment|other-label|remarks-text)-[^"]*"/gm)]).toHaveLength(shown.texts.length);
    expect([...prompt.matchAll(/^- "(pace-comment|other-label|remarks-text)-[^"]*" \[with /gm)]).toHaveLength(shown.texts.filter((t) => t.answer !== null).length);
    // For the class, naming nobody; the shared rules of §18 kept.
    expect(system).toContain("the class will read on the presentation screen");
    expect(system).toContain("Mention no person, masked or not");
    expect(system).toContain("never tie a text to a rare point or option of its question");
    expect(system).not.toContain("for the teaching staff.");
  });
});

describe("the approval and the withdrawal (§22, decisions 2 and 3)", () => {
  it("reaches the presentation only once shown; every regeneration clears it; audited with the kind, and the switch with on or off only", async () => {
    server.app.llm = stub();
    const { w, id } = await presentable();
    const first = await written(id, w.assistant.headers);
    expect(first).toMatchObject({ display: "off", uncovered: 0 });
    expect(first.text).toContain("for the class");
    expect((await wall(id, w.owner.headers)).synthesis).toBeNull();

    expect((await show(id, w.assistant.headers)).statusCode).toBe(200);
    expect((await view(id, w.owner.headers)).synthesis?.display).toBe("shown");
    expect((await wall(id, w.owner.headers)).synthesis).toEqual({ text: first.text });

    await written(id, w.owner.headers);
    expect((await view(id, w.owner.headers)).synthesis?.display).toBe("off");
    expect((await wall(id, w.owner.headers)).synthesis).toBeNull();

    const entries = await db().select().from(auditLog).where(eq(auditLog.subjectId, id));
    const switched = entries.filter((e) => e.action === "survey.synthesis_show");
    expect(switched.map((e) => [e.actorUserId, e.payload])).toEqual([[w.assistant.id, { shown: true }]]);
    const stored = entries.filter((e) => e.action === "survey.analysis").map((e) => e.payload);
    expect(stored).toEqual([
      { kind: "class", model: "development-stub" },
      { kind: "class", model: "development-stub" },
    ]);
  });

  it("is withdrawn when a text it read is hidden, stays off once that text is shown again, and only a regeneration brings it back", async () => {
    server.app.llm = stub();
    const { w, id } = await presentable();
    await written(id, w.owner.headers);
    expect((await show(id, w.owner.headers)).statusCode).toBe(200);
    const text = (await results(id, w.owner.headers)).texts[3]!;

    expect((await mark(id, text.id, w.assistant.headers, false)).statusCode).toBe(200);
    expect((await view(id, w.owner.headers)).synthesis).toMatchObject({ display: "withdrawn" });
    expect((await wall(id, w.owner.headers)).synthesis).toBeNull();

    expect((await mark(id, text.id, w.assistant.headers, true)).statusCode).toBe(200);
    expect((await wall(id, w.owner.headers)).synthesis).toBeNull();
    expect((await show(id, w.owner.headers)).json()).toMatchObject({ error: "synthesis_withdrawn" });

    await written(id, w.owner.headers);
    expect((await view(id, w.owner.headers)).synthesis).toMatchObject({ display: "off" });
    expect((await show(id, w.owner.headers)).statusCode).toBe(200);
    expect((await wall(id, w.owner.headers)).synthesis).not.toBeNull();
  });

  it("is not withdrawn by a text shown since, which it says it does not cover", async () => {
    server.app.llm = stub();
    const w = await surveyWorld(server, 6);
    const id = await closedSurvey(server, w, { comments: "picked" });
    const texts = (await results(id, w.owner.headers)).texts;
    for (const t of texts.slice(0, 5)) await mark(id, t.id, w.owner.headers, true);
    await written(id, w.owner.headers);
    expect((await show(id, w.owner.headers)).statusCode).toBe(200);
    expect((await mark(id, texts[5]!.id, w.owner.headers, true)).statusCode).toBe(200);
    expect((await view(id, w.owner.headers)).synthesis).toMatchObject({ display: "shown", uncovered: 1 });
    expect((await wall(id, w.owner.headers)).synthesis).not.toBeNull();
  });

  it("checks on the server, at the read, that every text it read is still shown, whatever the stored flag says", async () => {
    server.app.llm = stub();
    const { w, id } = await presentable();
    await written(id, w.owner.headers);
    expect((await show(id, w.owner.headers)).statusCode).toBe(200);
    const [row] = await db().select().from(surveyAnalyses).where(and(eq(surveyAnalyses.surveyId, id), eq(surveyAnalyses.kind, "class")));
    // A text it never read, named among those it read: absent from the texts shown, so the synthesis does not stand.
    await db()
      .update(surveyAnalyses)
      .set({ textIds: [...row!.textIds, randomUUID()] })
      .where(and(eq(surveyAnalyses.surveyId, id), eq(surveyAnalyses.kind, "class")));
    expect((await wall(id, w.owner.headers)).synthesis).toBeNull();
  });

  it("never yields an approvable synthesis when a text it read is hidden while the job runs", async () => {
    server.app.llm = gateway();
    const { w, id } = await presentable();
    const text = (await results(id, w.owner.headers)).texts[2]!;
    // The model answers once the teacher has hidden a text the job read.
    reply = async () => {
      expect((await mark(id, text.id, w.assistant.headers, false)).statusCode).toBe(200);
      return THEMES;
    };
    const synthesis = await written(id, w.owner.headers);
    // The job read that text (its id among those it stored). Not its words in the prompt: the world's random tags
    // may share a fragment with another student's name, which the mask replaces.
    const [row] = await db().select().from(surveyAnalyses).where(and(eq(surveyAnalyses.surveyId, id), eq(surveyAnalyses.kind, "class")));
    expect(row!.textIds).toContain(text.id);
    expect(synthesis).toMatchObject({ display: "withdrawn" });
    expect((await show(id, w.owner.headers)).json()).toMatchObject({ error: "synthesis_withdrawn" });
    expect((await wall(id, w.owner.headers)).synthesis).toBeNull();
  });

  it("is taken off the presentation while a new one is written, never shown then", async () => {
    server.app.llm = stub();
    const { w, id } = await presentable();
    await written(id, w.owner.headers);
    expect((await show(id, w.owner.headers)).statusCode).toBe(200);
    // A run holds the lease (the job not yet stored): taking it off holds, showing it again waits.
    await db()
      .update(surveyAnalyses)
      .set({ runningSince: server.clock.now() })
      .where(and(eq(surveyAnalyses.surveyId, id), eq(surveyAnalyses.kind, "class")));
    const off = await show(id, w.assistant.headers, false);
    expect(off.statusCode, off.body).toBe(200);
    expect(SurveySynthesisView.parse(off.json()).synthesis?.display).toBe("off");
    expect((await wall(id, w.owner.headers)).synthesis).toBeNull();
    expect((await show(id, w.owner.headers)).json()).toMatchObject({ error: "analysis_running" });
  });

  it("refuses a reply that echoes a masked mention: asked once more, then the failure, no synthesis", async () => {
    server.app.llm = gateway();
    reply = () => Promise.resolve({ themes: [{ heading: "Le rythme", paragraph: "[student] trouve le rythme rapide." }] });
    const { w, id } = await presentable();
    expect((await ask(id, w.owner.headers)).statusCode).toBe(202);
    expect(seen).toHaveLength(2);
    const after = await view(id, w.owner.headers);
    expect(after).toMatchObject({ synthesis: null, failure: "grader_error" });
    // The analysis's reply is not held to it: the staff read `[staff]` and `[student]` as masks.
    reply = () => Promise.resolve({ themes: [{ heading: "Le rythme", paragraph: "[staff] va trop vite selon un commentaire." }] });
    expect((await call(server, "POST", `/app/api/surveys/${id}/analysis`, w.owner.headers)).statusCode).toBe(202);
    expect((await call(server, "GET", `/app/api/surveys/${id}/analysis`, w.owner.headers)).json()).toMatchObject({ analysis: { edited: false } });
  });

  it("has no edit, and its switch needs a synthesis: the 404 of a missing one", async () => {
    server.app.llm = stub();
    const { w, id } = await presentable();
    expect((await show(id, w.owner.headers)).statusCode).toBe(404);
    await written(id, w.owner.headers);
    expect((await call(server, "PUT", path(id), w.owner.headers, { text: "Mine" })).statusCode).toBe(404);
  });
});

describe("its callers (§22; 05 §5.7)", () => {
  it("is the course's staff's in the web app only: a token, the help assistant, seb, kiosk, an impersonation, a student and a stranger are refused", async () => {
    server.app.llm = stub();
    const { w, id } = await presentable();
    await written(id, w.owner.headers);
    const admin = await server.signInWithSuperPowers();
    const student = w.students[0]!;
    const made = await createApiToken(db(), w.owner.id, { name: "t", expiresInDays: 30, scope: "api", consentRevision: MCP_CONSENT_REVISION });
    const assist = await mintAssistToken(db(), w.owner.id, server.clock.now());
    const callers: [string, Record<string, string>][] = [
      ["token", { authorization: `Bearer ${made.token}` }],
      ["help assistant", { authorization: `Bearer ${assist.token}` }],
      ["seb", await sessionOf(db(), w.owner.id, { kind: "seb" })],
      ["kiosk", await sessionOf(db(), w.owner.id, { kind: "kiosk" })],
      ["impersonation", await sessionOf(db(), student.id, { kind: "impersonation", actorUserId: admin.id })],
      ["student", student.headers],
      ["stranger", w.stranger.headers],
    ];
    for (const [who, headers] of callers) {
      for (const [method, url, payload] of [
        ["GET", path(id)],
        ["POST", path(id)],
        ["PUT", `${path(id)}/shown`, { shown: true }],
        ["GET", `/app/api/surveys/${id}/presentation`],
      ] as const) {
        const res = await call(server, method, url, headers, payload);
        expect([401, 403, 404], `${who} ${method} ${url}: ${res.statusCode} ${res.body}`).toContain(res.statusCode);
      }
    }
    expect((await view(id, w.owner.headers)).synthesis?.display).toBe("off");
  });

  it("an open survey has none: the 409 of its state", async () => {
    server.app.llm = stub();
    const w = await surveyWorld(server, 6);
    const id = await openSurvey(server, w, { comments: "all" });
    const set: SurveyAnswerSet = answersOf(w.students[0]!.tag);
    expect((await answer(server, id, w.students[0]!, set)).statusCode).toBe(200);
    expect((await call(server, "GET", path(id), w.owner.headers)).json()).toMatchObject({ error: "wrong_state" });
  });
});
