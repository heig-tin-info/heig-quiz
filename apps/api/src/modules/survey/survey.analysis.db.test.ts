/**
 * The teacher's AI analysis of a closed survey (ADR-153 §22, decisions of
 * 2026-12-12): offered from the minimum of responses and five free texts,
 * refused past the model's cap; what the model reads (the staff's results,
 * the items' wording, the texts, every name masked — the students' as
 * `[student]`, the staff's as `[staff]` —, no title, course or classroom);
 * billed to the requester under `survey`; stored by the job, edited by the
 * staff, regenerated over the edit; its failures recorded; audited without
 * a word of it; gone with its survey. Its exits are the anonymity test's.
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { SurveyAnalysisView, SurveyResults } from "@quiz/contracts";
import { SURVEY_ANALYSIS_CUT, SURVEY_ANALYSIS_MATERIAL_MAX, type SurveyAnswerSet, type SurveyItem } from "@quiz/domain";

import { loadConfig } from "../../config.js";
import { auditLog, enrollments, githubAccounts, llmCalls, surveyAnalyses, surveys, surveyTexts, users } from "../../db/schema.js";
import { sessionOf, testServer, type TestServer } from "../../test/http.js";
import { answer, answersOf, call, closedSurvey, openSurvey, surveyWorld, type Respondent, type SurveyWorld } from "../../test/survey.js";
import { gatewayGrader } from "../llm/grader.js";
import { LlmError, type LlmProvider, type ProviderRequest } from "../llm/provider.js";
import { createLlm, LlmGateway, writeSettings } from "../llm/service.js";
import { SURVEY_IS_DATA } from "../llm/surveyAnalyst.js";
import { LLM_JOB_LEASE_MS } from "../llm/leasedJob.js";
import { launchSurveyAnalysis, runSurveyAnalysis } from "./analysis.js";

const SECRET = "test-llm-master-key-0123456789abcdef";
let server: TestServer;

/** Every request the fake provider was handed, and its next reply (or failure). */
const seen: ProviderRequest<unknown>[] = [];
let reply: () => Promise<unknown> = () => Promise.resolve(null);
const fake: LlmProvider = {
  id: "anthropic",
  converse: () => Promise.reject(new Error("no conversation here")),
  async complete<T>(req: ProviderRequest<T>) {
    seen.push(req as ProviderRequest<unknown>);
    return { value: (await reply()) as T, model: "claude-sonnet-5-5", inputTokens: 100, outputTokens: 50 };
  },
};
const THEMES = { themes: [{ heading: "  Le rythme ", paragraph: "La question 1 montre un rythme  jugé adapté." }, { heading: "Les pointeurs", paragraph: "À revoir." }] };
const gateway = () =>
  gatewayGrader(new LlmGateway({ db: server.app.db, clock: server.clock, config: loadConfig({ NODE_ENV: "test", LLM_KEY_SECRET: SECRET }), provider: fake }));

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
const path = (id: string) => `/app/api/surveys/${id}/analysis`;
const view = async (id: string, headers: Record<string, string>) => {
  const res = await call(server, "GET", path(id), headers);
  expect(res.statusCode, res.body).toBe(200);
  return SurveyAnalysisView.parse(res.json());
};
const ask = (id: string, headers: Record<string, string>) => call(server, "POST", path(id), headers);

/** A closed survey of six students, every one of them writing three texts: eighteen. */
async function analysable(over: Record<string, unknown> = {}): Promise<{ w: SurveyWorld; id: string }> {
  const w = await surveyWorld(server, 6);
  return { w, id: await closedSurvey(server, w, over) };
}

describe("the offer (§22)", () => {
  it("is absent without a model, and the launch answers 503", async () => {
    const { w, id } = await analysable();
    expect((await view(id, w.owner.headers)).offer).toBe("llm_off");
    expect((await ask(id, w.owner.headers)).json()).toEqual({ error: "llm_not_configured" });
  });

  it("needs the minimum of responses, then five free texts; refuses otherwise", async () => {
    server.app.llm = createLlm({ LLM_PROVIDER: "stub" }, null);
    const small = await surveyWorld(server);
    const under = await closedSurvey(server, small);
    expect((await view(under, small.owner.headers)).offer).toBe("under_minimum");
    expect((await ask(under, small.owner.headers)).json()).toMatchObject({ error: "analysis_unavailable" });

    // Six responses, four free texts: a scale and a choice with nothing to write but one text item.
    const w = await surveyWorld(server, 6);
    const items: SurveyItem[] = [
      { id: "pace", type: "scale", prompt: "The pace", preset: "pace", comment: false, notApplicable: false, required: true },
      { id: "remarks", type: "text", prompt: "Anything else?", maxLength: 500, required: false },
    ];
    const id = await openSurvey(server, w, { items });
    for (const [n, s] of w.students.entries()) {
      const set: SurveyAnswerSet = { pace: { point: 3 }, ...(n < 4 ? { remarks: { text: `remark ${n}` } } : {}) };
      expect((await answer(server, id, s, set)).statusCode).toBe(200);
    }
    expect((await call(server, "POST", `/app/api/surveys/${id}/close`, w.owner.headers)).statusCode).toBe(200);
    expect((await view(id, w.owner.headers)).offer).toBe("too_few_texts");
    expect((await ask(id, w.owner.headers)).statusCode).toBe(409);
  });

  it("refuses an analysis past the model's cap, never a sample", async () => {
    server.app.llm = createLlm({ LLM_PROVIDER: "stub" }, null);
    const w = await surveyWorld(server, 6);
    const items: SurveyItem[] = Array.from({ length: 14 }, (_, n) => ({ id: `t${n}`, type: "text", prompt: `Text ${n}`, maxLength: 2000, required: true }));
    const id = await openSurvey(server, w, { items });
    for (const s of w.students) {
      const set = Object.fromEntries(items.map((i) => [i.id, { text: `${s.tag} ${"long ".repeat(390)}` }]));
      expect((await answer(server, id, s, set)).statusCode).toBe(200);
    }
    expect((await call(server, "POST", `/app/api/surveys/${id}/close`, w.owner.headers)).statusCode).toBe(200);
    expect(14 * 6 * 1500).toBeGreaterThan(SURVEY_ANALYSIS_MATERIAL_MAX);
    // The offer reads the counts only; the launch measures the material and refuses it.
    expect((await view(id, w.owner.headers)).offer).toBe("available");
    const res = await ask(id, w.owner.headers);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: "analysis_too_large" });
    expect(await db().select().from(surveyAnalyses).where(eq(surveyAnalyses.surveyId, id))).toEqual([]);
  });

  it("is the course's staff's only: a stranger gets the 404, a student and an impersonation are refused; an open survey the 409", async () => {
    const { w, id } = await analysable();
    const admin = await server.signInWithSuperPowers();
    const student = w.students[0]!;
    const impersonation = await sessionOf(db(), student.id, { kind: "impersonation", actorUserId: admin.id });
    // A stranger gets the loader's 404; a student's own session and an impersonation are refused before any loading.
    for (const [headers, refusals] of [[w.stranger.headers, [404]], [student.headers, [403, 404]], [impersonation, [403, 404]]] as const) {
      for (const method of ["GET", "POST", "PUT"] as const) {
        const res = await call(server, method, path(id), headers, method === "PUT" ? { text: "x" } : undefined);
        expect(refusals, `${method} ${res.body}`).toContain(res.statusCode);
      }
    }
    const open = await openSurvey(server, w);
    expect((await call(server, "GET", path(open), w.owner.headers)).json()).toMatchObject({ error: "wrong_state" });
  });
});

describe("what the model reads (§22, N-DATA-05)", () => {
  it("the staff's results, the wording and the texts, every name masked, no title, course nor classroom; in the requester's language, billed to them", async () => {
    server.app.llm = gateway();
    reply = () => Promise.resolve(THEMES);
    const w = await surveyWorld(server, 6);
    const [first, second] = w.students as [Respondent, Respondent];
    // Names as people have them: the world's carry digits, which split a word.
    await db().update(users).set({ givenName: "Philomène", familyName: "Brodard" }).where(eq(users.id, second.id));
    await db().update(enrollments).set({ prenom: "Philo", nom: "Brodard-Rey" }).where(eq(enrollments.id, second.enrollmentId));
    await db().insert(githubAccounts).values({ userId: second.id, githubUserId: 7_100_000 + Math.floor(Math.random() * 1_000_000), login: "pbrodard-dev" });
    await db().update(users).set({ givenName: "Hortense", familyName: "Vuilleumier" }).where(eq(users.id, w.owner.id));
    // The owner holds the classroom's staff seat: a staff seat's login is [staff], never [student].
    await db().insert(githubAccounts).values({ userId: w.owner.id, githubUserId: 8_100_000 + Math.floor(Math.random() * 1_000_000), login: "hvuilleu-gh" });
    await db().update(users).set({ givenName: "Ottavio", familyName: "Zanetti", locale: "fr" }).where(eq(users.id, w.assistant.id));
    const [owner] = await db().select().from(users).where(eq(users.id, w.owner.id));
    const id = await openSurvey(server, w, { title: "Bilan Programmation Vuilleumier" });
    for (const [n, s] of w.students.entries()) {
      const set = answersOf(s.tag, (n % 5) + 1);
      if (s === first) set.pace = { point: 1, comment: `Merci Philomène Brodard-Rey (pbrodard-dev) et Mme Vuilleumier (${owner!.email}, hvuilleu-gh); Ottavio aussi.` };
      expect((await answer(server, id, s, set)).statusCode).toBe(200);
    }
    expect((await call(server, "POST", `/app/api/surveys/${id}/close`, w.owner.headers)).statusCode).toBe(200);

    const res = await ask(id, w.assistant.headers);
    expect(res.statusCode, res.body).toBe(202);
    expect(seen).toHaveLength(1);
    const { system, prompt } = seen[0]!;
    const serialized = JSON.stringify({ system, prompt });
    const leaks = [...w.students.flatMap((s) => s.names), "Philomène", "Philo", "Brodard", "pbrodard", "Hortense", "Vuilleumier", "hvuilleu", "Ottavio", "Zanetti", owner!.email, "Programming", "Bilan"];
    for (const leak of leaks) expect(serialized, leak).not.toContain(leak);
    expect(prompt).toContain('"Merci [student] [student]-[student] ([student]) et Mme [staff] ([staff], [staff]); [staff] aussi."');
    // The wording and what the results show: the shares as given, a text beside its own answer only where they show it.
    expect(prompt).toContain('Question 1 (scale): "The pace"');
    expect(prompt).toContain("A scale of 5 points whose middle (3) is the ideal.");
    expect(prompt).toMatch(/- point 3 "About right": \d+ \(\d+%\)/);
    expect(prompt).toContain('Question 2 (choice): "What to revisit"');
    expect(prompt).toContain('Labels written for "Other" (6):');
    expect(prompt).toContain('Question 3 (text): "Anything else?"');
    // Each student's remark, its tag masked where it spells a part of their name.
    expect(prompt).toContain("Answers (6):");
    expect(prompt.match(/^- "remarks-text-/gm)).toHaveLength(6);
    expect(prompt).not.toContain("Thank you for your time.");
    expect(system).toContain(SURVEY_IS_DATA);
    expect(system).toMatch(/Never suggest that two texts share an author, never count authors/);
    expect(system).toMatch(/Write in Français\.$/);
    const calls = await db().select().from(llmCalls).where(eq(llmCalls.purpose, "survey"));
    expect(calls.map((c) => c.userId)).toEqual([w.assistant.id]);

    // Stored as one plain text, tidied, unedited; every text read recorded; audited with the model only.
    const shown = await view(id, w.owner.headers);
    expect(shown).toMatchObject({ offer: "available", runningSince: null, failure: null });
    expect(shown.analysis).toMatchObject({ text: "Le rythme\nLa question 1 montre un rythme jugé adapté.\n\nLes pointeurs\nÀ revoir.", model: "claude-sonnet-5-5", edited: false });
    const [stored] = await db().select().from(surveyAnalyses).where(eq(surveyAnalyses.surveyId, id));
    const texts = await db().select({ id: surveyTexts.id }).from(surveyTexts).where(eq(surveyTexts.surveyId, id));
    expect([...stored!.textIds].sort()).toEqual(texts.map((t) => t.id).sort());
    expect(stored!.requestedBy).toBe(w.assistant.id);
    const entries = await db().select().from(auditLog).where(and(eq(auditLog.action, "survey.analysis"), eq(auditLog.subjectId, id)));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorUserId: w.assistant.id, payload: { model: "claude-sonnet-5-5" } });
  });

  it("cuts a long text with a visible mark", async () => {
    server.app.llm = gateway();
    reply = () => Promise.resolve(THEMES);
    const w = await surveyWorld(server, 6);
    const items: SurveyItem[] = [{ id: "remarks", type: "text", prompt: "Anything else?", maxLength: 2000, required: true }];
    const id = await openSurvey(server, w, { items });
    for (const s of w.students) expect((await answer(server, id, s, { remarks: { text: `${s.tag} ${"word ".repeat(380)}` } })).statusCode).toBe(200);
    expect((await call(server, "POST", `/app/api/surveys/${id}/close`, w.owner.headers)).statusCode).toBe(200);
    expect((await ask(id, w.owner.headers)).statusCode).toBe(202);
    expect(seen[0]!.prompt.split(SURVEY_ANALYSIS_CUT).length - 1).toBe(6);
  });
});

describe("§18 against the prompt", () => {
  it("sends a text beside its answer only where the staff's results show it, and no tally under an item's minimum", async () => {
    server.app.llm = gateway();
    reply = () => Promise.resolve(THEMES);
    const w = await surveyWorld(server, 7);
    const items: SurveyItem[] = [
      { id: "pace", type: "scale", prompt: "The pace", preset: "pace", comment: true, notApplicable: false, required: true },
      { id: "labs", type: "scale", prompt: "The labs", preset: "agreement", comment: false, notApplicable: false, required: false },
      { id: "load", type: "scale", prompt: "The load", preset: "pace", comment: true, notApplicable: false, required: true },
    ];
    const id = await openSurvey(server, w, { items });
    for (const [n, s] of w.students.entries()) {
      // One rare answer (point 1) among six common ones (point 3), each with a comment; the labs answered twice only.
      const set: SurveyAnswerSet = {
        pace: n === 0 ? { point: 1, comment: "rare-pace-comment" } : { point: 3, comment: `common-pace-comment-${n}` },
        ...(n < 2 ? { labs: { point: 5 } } : {}),
        // Seven alike: the results show each comment beside its answer.
        load: { point: 3, comment: `load-comment-${n}` },
      };
      expect((await answer(server, id, s, set)).statusCode).toBe(200);
    }
    expect((await call(server, "POST", `/app/api/surveys/${id}/close`, w.owner.headers)).statusCode).toBe(200);
    expect((await ask(id, w.owner.headers)).statusCode).toBe(202);
    const prompt = seen[0]!.prompt;

    // The rare answer's text arrives alone; nothing on the prompt says "point 1" beside a text.
    expect(prompt).toContain('- "rare-pace-comment"\n');
    expect(prompt).not.toMatch(/rare-pace-comment" \[with/);
    // The labs under their minimum: the count, no tally.
    const labs = prompt.slice(prompt.indexOf('Question 2 (scale): "The labs"'), prompt.indexOf('Question 3 (scale): "The load"'));
    expect(labs).toContain("Answered by 2 of the 7 responses.");
    expect(labs).toContain("Too few answers to show their distribution");
    expect(labs).not.toMatch(/Shares|point 5/);
    // The prompt's `[with …]` lines are exactly the texts the staff's results serve with their answer.
    const results = SurveyResults.parse((await call(server, "GET", `/app/api/surveys/${id}/results`, w.owner.headers)).json());
    const withAnswer = results.texts.filter((t) => t.answer !== null).map((t) => t.text).sort();
    const withLines = [...prompt.matchAll(/^- "([^"]*)" \[with /gm)].map((m) => m[1]!).sort();
    expect(withLines).toEqual(withAnswer);
    expect(withLines.length).toBeGreaterThan(0);
  });
});

describe("the analysis's life (§22)", () => {
  it("is edited by the staff, regenerated over the edit, and its failures recorded without losing it", async () => {
    server.app.llm = createLlm({ LLM_PROVIDER: "stub" }, null);
    const { w, id } = await analysable();
    expect((await call(server, "PUT", path(id), w.owner.headers, { text: "Mine" })).statusCode).toBe(404);
    expect((await ask(id, w.owner.headers)).statusCode).toBe(202);
    const generated = (await view(id, w.owner.headers)).analysis!;
    expect(generated).toMatchObject({ model: "development-stub", edited: false });
    expect(generated.text).toContain("Development stub");

    const edited = await call(server, "PUT", path(id), w.assistant.headers, { text: "  Ce que j'en retiens.  " });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(SurveyAnalysisView.parse(edited.json()).analysis).toMatchObject({ text: "Ce que j'en retiens.", edited: true });

    // A failure keeps the analysis stored, and says why.
    server.app.llm = gateway();
    reply = () => Promise.reject(new LlmError("budget_exhausted"));
    expect((await ask(id, w.owner.headers)).statusCode).toBe(202);
    expect(await view(id, w.owner.headers)).toMatchObject({ failure: "llm_budget", runningSince: null, analysis: { text: "Ce que j'en retiens.", edited: true } });
    reply = () => Promise.reject(new Error("boom"));
    expect((await ask(id, w.owner.headers)).statusCode).toBe(202);
    expect((await view(id, w.owner.headers)).failure).toBe("grader_error");

    // Asked again: the model's text over the edit, unedited, the failure cleared.
    reply = () => Promise.resolve(THEMES);
    expect((await ask(id, w.owner.headers)).statusCode).toBe(202);
    expect(await view(id, w.owner.headers)).toMatchObject({ failure: null, analysis: { text: expect.stringContaining("Le rythme"), edited: false } });
    expect(await db().select().from(auditLog).where(and(eq(auditLog.action, "survey.analysis"), eq(auditLog.subjectId, id)))).toHaveLength(2);
  });

  it("keeps two analyses apart by its lease; a lease past its time is taken again", async () => {
    server.app.llm = createLlm({ LLM_PROVIDER: "stub" }, null);
    const { w, id } = await analysable();
    const now = server.clock.now();
    await db().insert(surveyAnalyses).values({ surveyId: id, runningSince: now, text: "Before", model: "m", generatedAt: now });
    expect((await view(id, w.owner.headers)).runningSince).toBe(now.toISOString());
    expect((await ask(id, w.owner.headers)).json()).toMatchObject({ error: "analysis_running" });
    expect((await call(server, "PUT", path(id), w.owner.headers, { text: "x" })).json()).toMatchObject({ error: "analysis_running" });
    await db()
      .update(surveyAnalyses)
      .set({ runningSince: new Date(now.getTime() - LLM_JOB_LEASE_MS - 1) })
      .where(eq(surveyAnalyses.surveyId, id));
    expect((await view(id, w.owner.headers)).runningSince).toBeNull();
    expect((await ask(id, w.owner.headers)).statusCode).toBe(202);
    expect((await view(id, w.owner.headers)).analysis!.text).toContain("Development stub");
  });

  it("gives the lease back with no failure when its survey is gone before the job runs", async () => {
    server.app.llm = createLlm({ LLM_PROVIDER: "stub" }, null);
    const { w, id } = await analysable();
    const [row] = await db().select().from(surveys).where(eq(surveys.id, id));
    const job = await launchSurveyAnalysis(db(), { row: row!, kind: "staff", userId: w.owner.id, locale: "en", now: server.clock.now() });
    // Reopened by hand: no longer a closed survey to analyse.
    await db().update(surveys).set({ state: "open" }).where(eq(surveys.id, id));
    expect(await runSurveyAnalysis(server.app, job)).toBe("dropped");
    expect(await db().select().from(surveyAnalyses).where(eq(surveyAnalyses.surveyId, id))).toMatchObject([{ runningSince: null, failure: null, text: null }]);
  });

  it("goes with its survey", async () => {
    server.app.llm = createLlm({ LLM_PROVIDER: "stub" }, null);
    const { w, id } = await analysable();
    expect((await ask(id, w.owner.headers)).statusCode).toBe(202);
    expect((await call(server, "DELETE", `/app/api/surveys/${id}`, w.owner.headers)).statusCode).toBe(204);
    expect(await db().select().from(surveyAnalyses).where(eq(surveyAnalyses.surveyId, id))).toEqual([]);
    expect((await call(server, "GET", path(randomUUID()), w.owner.headers)).statusCode).toBe(404);
  });
});

