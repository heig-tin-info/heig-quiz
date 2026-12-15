/**
 * The MCP endpoint over the REAL application (ADR-022): the handshake, the
 * catalogue, and one whole authoring session the way a model runs it —
 * course, classroom, pool, three questions of three types, an exercise —
 * through the ordinary routes, with the real question types.
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ApiTokenCreated } from "@quiz/contracts";
import { questionType } from "@quiz/registry/server";

import { auditLog, conceptTagSortings, courseConcepts, evaluations } from "../../db/schema.js";
import { rcSimulationConfig } from "../../test/circuit.js";
import { testServer, type TestServer } from "../../test/http.js";
import { EXPLANATION, PARAMETERIZED, VARIABLES } from "../../test/parameterized.js";
import { SVG_FIXTURES } from "../../test/svg.js";

import { checkConfig, describeQuestionType, questionTypeSummaries } from "./questionTypes.js";
import { injectedApi } from "./service.js";
import { TOOLS, ToolRefusal } from "./tools.js";

let server: TestServer;
let teacher: { id: string; headers: Record<string, string>; token: string };
let rpcId = 0;

async function tokenFor(headers: Record<string, string>) {
  const res = await server.app.inject({
    method: "POST",
    url: "/app/api/me/tokens",
    headers,
    payload: { name: "mcp test" },
  });
  return (res.json() as ApiTokenCreated).token;
}

beforeAll(async () => {
  server = await testServer();
  const signed = await server.signIn("teacher");
  teacher = { ...signed, token: await tokenFor(signed.headers) };
});
afterAll(() => server.close());

async function rpc(method: string, params?: unknown, token = teacher.token) {
  const res = await server.app.inject({
    method: "POST",
    url: "/app/api/mcp",
    headers: { authorization: `Bearer ${token}` },
    payload: { jsonrpc: "2.0", id: ++rpcId, method, ...(params === undefined ? {} : { params }) },
  });
  return res.json() as { result?: any; error?: { code: number; message: string } };
}

/** Calls a tool; returns its parsed JSON result and whether it was an error. */
async function call(name: string, args: Record<string, unknown> = {}, token = teacher.token) {
  const { result, error } = await rpc("tools/call", { name, arguments: args }, token);
  if (error) throw new Error(`${name}: ${error.message}`);
  return { isError: result.isError as boolean, data: JSON.parse(result.content[0].text) };
}

async function ok(name: string, args: Record<string, unknown> = {}) {
  const { isError, data } = await call(name, args);
  expect(isError, `${name}: ${JSON.stringify(data)}`).toBe(false);
  return data;
}

describe("the transport", () => {
  it("refuses a browser session and an anonymous caller with 401", async () => {
    const payload = { jsonrpc: "2.0", id: 1, method: "ping" };
    const cookie = await server.app.inject({ method: "POST", url: "/app/api/mcp", headers: teacher.headers, payload });
    expect(cookie.statusCode).toBe(401);
    const anonymous = await server.app.inject({ method: "POST", url: "/app/api/mcp", payload });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.headers["www-authenticate"]).toContain("Bearer");
  });

  it("answers GET with 405: there is no server stream", async () => {
    const res = await server.app.inject({
      method: "GET",
      url: "/app/api/mcp",
      headers: { authorization: `Bearer ${teacher.token}` },
    });
    expect(res.statusCode).toBe(405);
  });

  it("negotiates the protocol version and announces the tools capability", async () => {
    const { result } = await rpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(result.protocolVersion).toBe("2025-03-26");
    expect(result.capabilities.tools).toBeDefined();
    expect(result.instructions).toContain("link_pool_to_course");
    expect(result.instructions).toContain("create_template");
    expect(result.instructions).toContain("create_project");
    expect(result.instructions).toContain("DRAFT the teacher publishes");
    expect(result.instructions).toContain("`$…$` inline or `$$…$$`");
    expect(result.instructions).toContain("get_classroom_insights");

    const unknown = await rpc("initialize", { protocolVersion: "1999-01-01" });
    expect(unknown.result.protocolVersion).toBe("2025-06-18");
  });

  it("acknowledges a notification with 202 and no body", async () => {
    const res = await server.app.inject({
      method: "POST",
      url: "/app/api/mcp",
      headers: { authorization: `Bearer ${teacher.token}` },
      payload: { jsonrpc: "2.0", method: "notifications/initialized" },
    });
    expect(res.statusCode).toBe(202);
    expect(res.body).toBe("");
  });

  it("answers an unknown method and an unknown tool with JSON-RPC errors", async () => {
    expect((await rpc("resources/list")).error?.code).toBe(-32601);
    expect((await rpc("tools/call", { name: "drop_database", arguments: {} })).error?.code).toBe(-32602);
  });

  it("lists every tool with an object input schema", async () => {
    const { result } = await rpc("tools/list");
    const names = result.tools.map((t: { name: string }) => t.name);
    // Offered here: every tool but the GitHub projects', whose App this server lacks (`ToolFeature`).
    expect(names).toEqual(TOOLS.filter((t) => t.feature !== "github").map((t) => t.name));
    // The closed list of ADR-022 §C: a tool is added there before it is added here.
    expect(TOOLS.map((t) => t.name).sort()).toEqual(
      [
        "list_courses",
        "get_course",
        "list_pools",
        "get_pool",
        "get_pool_question_stats",
        "find_similar_questions",
        "list_questions",
        "get_question",
        "describe_question_types",
        "list_evaluations",
        "get_evaluation",
        "get_journal",
        "get_journal_page",
        "get_classroom_insights",
        "create_course",
        "create_classroom",
        "create_pool",
        "link_pool_to_course",
        "create_category",
        "upload_asset",
        "create_question",
        "update_question",
        // ADR-156 §4–§5: a circuit reference's drawing and simulation.
        "preview_reference",
        "simulate_reference",
        "create_evaluation",
        "add_questions_to_evaluation",
        "update_evaluation",
        "remove_question_from_evaluation",
        "update_evaluation_item_versions",
        "update_evaluation_item",
        "create_poll",
        "list_templates",
        "get_template",
        "create_template",
        "add_questions_to_template",
        "remove_question_from_template",
        "update_template_item_versions",
        "update_template_item",
        "instantiate_template",
        "list_projects",
        "list_project_sources",
        "create_project",
        "get_project_grading",
        "grade_criterion",
        "list_contestations",
        "propose_contestation_resolution",
        "propose_accepted_answer",
        // ADR-153 §25, amended 2026-12-12: offered with surveys on, as here.
        "list_surveys",
        "get_survey",
        "create_survey",
        "update_survey",
        "schedule_survey",
      ].sort(),
    );
    // …and its reading half, the one set annotated read-only.
    const readOnly = result.tools.filter((t: any) => t.annotations.readOnlyHint).map((t: any) => t.name);
    expect(readOnly.sort()).toEqual(
      [
        "list_courses",
        "get_course",
        "list_pools",
        "get_pool",
        "get_pool_question_stats",
        "find_similar_questions",
        "list_questions",
        "get_question",
        "list_evaluations",
        "get_evaluation",
        "get_journal",
        "get_journal_page",
        "get_classroom_insights",
        "describe_question_types",
        "list_templates",
        "get_template",
        // (The project reads are offered with Quiz's GitHub App only: `mcp.projects.db.test.ts`.)
        // Read-only, yet of scope `quiz`: it sends students' words out (ADR-139 §14).
        "list_contestations",
        // Read-only, yet of scope `quiz`: a compile, the runner's budget (ADR-156 §4–§5).
        "preview_reference",
        "simulate_reference",
        "list_surveys",
        "get_survey",
      ].sort(),
    );
    for (const t of result.tools) expect(t.inputSchema.type, t.name).toBe("object");
    // Nothing destructive is exposed but removing an item from a quiz's list,
    // an edit, not a deletion (ADR-022, amendment of 2026-10-29).
    expect(names.some((n: string) => /delete|close|release/.test(n))).toBe(false);
    const removals = ["remove_question_from_evaluation", "remove_question_from_template"];
    expect(names.filter((n: string) => /remove/.test(n)).sort()).toEqual(removals);
    const destructive = result.tools.filter((t: any) => t.annotations.destructiveHint).map((t: any) => t.name);
    // …and scheduling a survey, the one transition a token makes (ADR-022 §C, addendum of 2026-12-12).
    expect(destructive.sort()).toEqual([...removals, "schedule_survey"].sort());
  });
});

describe("a classroom's journal", () => {
  it("reads the staff's journal, each file with its last change, and a page as markdown", async () => {
    const course = await ok("create_course", { name: "Journal", code: "JRN-MCP" });
    const room = await ok("create_classroom", { courseId: course.id, name: "Journal 2026" });
    expect((await ok("get_journal", { classroomId: room.id })).mode).toBeNull();

    const write = (method: "POST" | "PUT", url: string, payload: unknown, headers = {}) =>
      server.app.inject({ method, url: `/app/api/classrooms/${room.id}/journal${url}`, headers: { ...teacher.headers, ...headers }, payload } as never);
    expect((await write("POST", "", { mode: "quiz" })).statusCode).toBe(201);
    expect((await write("POST", "/pages", { path: "010-intro/README.md", title: "Intro" })).statusCode).toBe(201);
    const opened = await ok("get_journal_page", { classroomId: room.id, path: "010-intro/README.md" });
    server.clock.advance(60_000);
    const markdown = "---\ndraft: true\n---\n# Intro\n\nPointers.\n";
    const saved = await write("PUT", "/pages/010-intro/README.md", { markdown, baseVersion: opened.version });
    expect(saved.statusCode, saved.body).toBe(200);
    const png = await write("POST", "/assets/010-intro/fig.png", Buffer.from("PNG"), { "content-type": "image/png" });
    expect(png.statusCode, png.body).toBe(201);

    const journal = await ok("get_journal", { classroomId: room.id });
    expect(journal).toMatchObject({ mode: "quiz", hiddenPaths: ["010-intro/README.md"], url: expect.stringContaining(`/classrooms/${room.id}/journal`) });
    expect(journal.files.map((f: { path: string; kind: string }) => [f.path, f.kind])).toEqual([
      ["010-intro/README.md", "page"],
      ["010-intro/fig.png", "asset"],
      ["README.md", "page"],
    ]);

    const page = await ok("get_journal_page", { classroomId: room.id, path: "010-intro/README.md" });
    expect(page).toMatchObject({ title: "Intro", draft: true, hidden: true, markdown: expect.stringContaining("Pointers.") });
    expect(page).not.toHaveProperty("html");
    expect(page.url).toMatch(/\/journal\/010-intro\/README\.md$/);
    // The date the list gives is the page's own, and the save moved it past the home page's.
    const dated = (path: string) => journal.files.find((f: { path: string }) => f.path === path).updatedAt;
    expect(dated("010-intro/README.md")).toBe(page.updatedAt);
    expect(Date.parse(dated("010-intro/README.md"))).toBeGreaterThan(Date.parse(dated("README.md")));

    const outside = await call("get_journal_page", { classroomId: room.id, path: "../secret.md" });
    expect(outside.data).toMatchObject({ error: "invalid_arguments" });
    // A teacher off the course's staff: the 404 of a missing classroom.
    const colleague = await tokenFor((await server.signIn("teacher")).headers);
    const refused = await call("get_journal", { classroomId: room.id }, colleague);
    expect(refused.data).toMatchObject({ error: "refused", status: 404 });
  });
});

describe("the question-type guide", () => {
  it.each(["mcq", "short", "cloze", "categorize", "diagram", "math", "blocks", "logic", "rich"])("gives a %s example the publication gate accepts", (type) => {
    const guide = describeQuestionType(type) as { example: unknown; configSchema: { type: string } };
    expect(guide.configSchema.type).toBe("object");
    expect(checkConfig(type, guide.example)).toBeNull();
  });

  it("tells every type to write formulas in math mode", () => {
    for (const { type } of questionTypeSummaries()) {
      const { rules } = describeQuestionType(type);
      expect(rules.some((r) => r.includes("`$…$` inline") && r.includes("`$$…$$`"))).toBe(true);
    }
  });

  it("reports a pattern RE2 refuses before anything is published (ADR-099)", () => {
    const example = (describeQuestionType("short") as unknown as { example: Record<string, unknown> }).example;
    const config = { ...example, matchers: [{ kind: "regex", pattern: "a(?=b)", flags: "i", points: 1 }] };
    expect(checkConfig("short", config)).toEqual([{ path: "matchers.0.pattern", message: "regex.unsupported" }]);
    expect(checkConfig("cloze", { configVersion: 2, text: "{{/(a)\\1/}}" })).toEqual([
      { path: "text", message: "regex.unsupported" },
    ]);
  });

  it("appends a circuit's generated rules to its guide, and no other type's", () => {
    expect(describeQuestionType("circuit").rules.join("\n")).toContain('C: 0 "1" (-20,0) left · 1 "2" (20,0) right');
    expect(describeQuestionType("mcq").rules.join("\n")).not.toContain("keyReport");
  });

  it("gives a diagram example that passes the publication checks too (a reference, one kind)", () => {
    const type = questionType("diagram");
    const config = type.configSchema.parse((describeQuestionType("diagram") as { example: unknown }).example);
    expect(type.publicationIssues?.(config)).toEqual([]);
  });
});

describe("a circuit question's reference, read back (#1287)", () => {
  /** One resistor from in+ to out+, the negative ports wired together. */
  const circuit = {
    configVersion: 1,
    prompt: "Reliez l'entrée à la sortie par une résistance.",
    grading: { mode: "manual" },
    reference: {
      components: [{ id: "c1", kind: "R", x: 400, y: 100, m: [1, 0, 0, 1], name: "R1", value: "1k" }],
      wires: [
        { id: "w1", a: { kind: "port", port: "in+" }, b: { kind: "pin", c: "c1", p: 0 }, points: [[0, 100], [360, 100]] },
        { id: "w2", a: { kind: "pin", c: "c1", p: 1 }, b: { kind: "port", port: "out+" }, points: [[440, 100], [800, 100]] },
        { id: "w3", a: { kind: "port", port: "in-" }, b: { kind: "port", port: "out-" }, points: [[0, 400], [800, 400]] },
      ],
    },
  };

  it("answers create_question and update_question with the type's reading of the key, and an mcq with none", async () => {
    const pool = await ok("create_pool", { name: "Électronique" });
    const created = await ok("create_question", { poolId: pool.id, type: "circuit", internalName: "Une résistance", config: circuit });
    expect(created.keyReport).toEqual({ lines: ["in: R1.1, in+", "out: R1.2, out+", "0: in-, out-"], issues: [] });
    const updated = await ok("update_question", { questionId: created.questionId, config: circuit });
    expect(updated.keyReport).toEqual(created.keyReport);
    const mcq = await ok("create_question", { poolId: pool.id, type: "mcq", internalName: "Sans schéma", config: describeQuestionType("mcq").example });
    expect(mcq).not.toHaveProperty("keyReport");
  });

  /** The same circuit written by its connections (ADR-156): the server routes the wires. */
  const byConnections = (connections: unknown[]) => ({
    ...circuit,
    reference: { components: [{ name: "R1", kind: "R", x: 400, y: 100, value: "1k" }], connections },
  });

  it("routes a reference written by its connections, stores it with points, and reads it back", async () => {
    const pool = await ok("create_pool", { name: "Connexions" });
    const created = await ok("create_question", {
      poolId: pool.id,
      type: "circuit",
      internalName: "Par connexions",
      config: byConnections([["in+", "R1.1"], ["R1.2", "out+"], ["in-", "out-"]]),
    });
    expect(created.valid).toBe(true);
    expect(created.keyReport).toEqual({ lines: ["in: R1.1, in+", "out: R1.2, out+", "0: in-, out-"], issues: [] });
    const stored = (await ok("get_question", { questionId: created.questionId })).draft.config.reference;
    expect(stored).not.toHaveProperty("connections");
    expect(stored.components).toEqual([{ id: "c1", kind: "R", x: 400, y: 100, m: [1, 0, 0, 1], name: "R1", value: "1k" }]);
    expect(stored.wires).toEqual([
      { id: "w1", a: { kind: "port", port: "in+" }, b: { kind: "pin", c: "c1", p: 0 }, via: [], points: [[0, 100], [360, 100]] },
      { id: "w2", a: { kind: "pin", c: "c1", p: 1 }, b: { kind: "port", port: "out+" }, via: [], points: [[440, 100], [800, 100]] },
      { id: "w3", a: { kind: "port", port: "in-" }, b: { kind: "port", port: "out-" }, via: [], points: [[0, 400], [800, 400]] },
    ]);
    // update_question takes the same form.
    const updated = await ok("update_question", { questionId: created.questionId, config: byConnections([["in+", "R1.1"], ["R1.2", "out+"]]) });
    expect(updated.keyReport.lines).toEqual(["in: R1.1, in+", "out: R1.2, out+", "0: in-, out-"]);
  });

  it("refuses connections it cannot draw before creating or changing anything, in words", async () => {
    const pool = await ok("create_pool", { name: "Refus" });
    const refused = await call("create_question", {
      poolId: pool.id,
      type: "circuit",
      internalName: "Broche inconnue",
      config: byConnections([["in+", "R1.a"], ["R1.2", "out+"]]),
    });
    expect(refused.isError).toBe(true);
    expect(refused.data.details).toEqual(['reference.connections.0: `R1.a`: a R has no pin "a"; the pins of R1 are R1.1, R1.2']);
    expect((await ok("list_questions", { poolId: pool.id })).total).toBe(0);

    const q = await ok("create_question", { poolId: pool.id, type: "circuit", internalName: "Avant", config: circuit });
    const before = await ok("get_question", { questionId: q.questionId });
    const again = await call("update_question", {
      questionId: q.questionId,
      internalName: "Après",
      config: byConnections([["in+", "R1.1", "R1.2"], ["R1.2", "out+"]]),
    });
    expect(again.isError).toBe(true);
    expect(again.data.details).toEqual(["reference.connections.1: R1.2 is already in connections.0; a pin is in one net only, so merge the two nets"]);
    expect(await ok("get_question", { questionId: q.questionId })).toEqual(before);
  });
});

/** A course with a classroom, a linked pool and two published questions. */
async function courseWithQuestions(code: string) {
  const course = await ok("create_course", { name: code, code });
  const room = await ok("create_classroom", { courseId: course.id, name: `${code} 2026` });
  const pool = await ok("create_pool", { name: code });
  await ok("link_pool_to_course", { courseId: course.id, poolId: pool.id });
  const example = (describeQuestionType("mcq") as { example: unknown }).example;
  const ids: string[] = [];
  for (const n of [1, 2]) {
    const q = await ok("create_question", { poolId: pool.id, type: "mcq", internalName: `${code}-${n}`, config: example });
    ids.push(q.questionId);
  }
  return { course, room, pool, ids };
}

describe("an authoring session", () => {
  it("builds a course, a classroom, a pool, three questions and an exercise", async () => {
    const course = await ok("create_course", { name: "Français", code: "FRA-MCP" });
    const room = await ok("create_classroom", {
      courseId: course.id,
      name: "Français 2026",
      period: "Automne 2026",
      periodStart: "2026-09",
      periodEnd: "2027-01",
    });
    expect(room.url).toContain(`/classrooms/${room.id}`);
    expect([room.periodStart, room.periodEnd]).toEqual(["2026-09", "2027-01"]);
    // Half a period is refused at the tool's own input, with the field named.
    const half = await call("create_classroom", {
      courseId: course.id,
      name: "Moitié",
      periodStart: "2026-09",
    });
    expect(half.isError).toBe(true);
    expect(half.data).toMatchObject({
      error: "invalid_arguments",
      issues: [{ path: "periodEnd" }],
    });
    const pool = await ok("create_pool", { name: "Culture générale" });
    await ok("link_pool_to_course", { courseId: course.id, poolId: pool.id });
    // Idempotent: a second link keeps one entry.
    const linked = await ok("link_pool_to_course", { courseId: course.id, poolId: pool.id });
    expect(linked.map((p: { id: string }) => p.id)).toEqual([pool.id]);

    // A concept the vocabulary lacks is refused before anything is created, unless asked for (ADR-081).
    const unknown = await call("create_question", {
      poolId: pool.id,
      type: "mcq",
      internalName: "fr-unknown-concept",
      config: describeQuestionType("mcq").example,
      concepts: ["figures de style"],
    });
    expect(unknown.isError).toBe(true);
    expect((await ok("list_questions", { poolId: pool.id })).total).toBe(0);
    // A label the admin dropped is refused before anything is created, even with creation asked.
    await server.app.db
      .insert(conceptTagSortings)
      .values({ poolId: pool.id, tag: "vocabulaire", dropReason: "task_kind" });
    const dropped = await call("create_question", {
      poolId: pool.id,
      type: "mcq",
      internalName: "fr-dropped-concept",
      config: describeQuestionType("mcq").example,
      concepts: ["Vocabulaire"],
      createMissing: true,
    });
    expect(dropped.isError).toBe(true);
    expect(JSON.stringify(dropped.data)).toContain("task_kind");
    expect((await ok("list_questions", { poolId: pool.id })).total).toBe(0);
    // A client still holding the tool of before the cut-over: its `tags` are refused, never ignored.
    const stale = await call("create_question", {
      poolId: pool.id,
      type: "mcq",
      internalName: "fr-stale-tags",
      config: describeQuestionType("mcq").example,
      tags: ["vocabulaire"],
    });
    expect(stale.isError).toBe(true);
    expect(stale.data).toMatchObject({ error: "invalid_arguments" });
    expect(JSON.stringify(stale.data)).toContain("tags");
    expect((await ok("list_questions", { poolId: pool.id })).total).toBe(0);

    const ids: string[] = [];
    for (const type of ["mcq", "short", "cloze"] as const) {
      const guide = describeQuestionType(type);
      const q = await ok("create_question", {
        poolId: pool.id,
        type,
        internalName: `fr-${type}`,
        config: guide.example,
        explanation: "Parce que.",
        difficulty: 4,
        // The first creates the concept; the others find it, whatever the case.
        concepts: [type === "mcq" ? "figures de style" : "Figures de style"],
        createMissing: type === "mcq",
      });
      expect(q).toMatchObject({ valid: true, publishedVersion: 1 });
      ids.push(q.questionId);
    }

    const listed = await ok("list_questions", { poolId: pool.id, type: ["mcq", "cloze"] });
    expect(listed.total).toBe(2);
    expect((await ok("list_questions", { poolId: pool.id, concepts: ["figures de style"] })).total).toBe(3);
    expect((await call("list_questions", { poolId: pool.id, concepts: ["nothing like it"] })).isError).toBe(true);
    // The course filter (#599 step 7b): the concepts the course lists; a course the pool is not linked to is a 404.
    const figures = (await ok("get_question", { questionId: ids[0] })).meta.concepts[0].id as string;
    await server.app.db.insert(courseConcepts).values({ courseId: course.id, conceptId: figures, addedBy: teacher.id });
    expect((await ok("list_questions", { poolId: pool.id, courseId: course.id })).total).toBe(3);
    const stranger = await ok("create_course", { name: "Étranger", code: "STRANGER-MCP" });
    const notLinked = await call("list_questions", { poolId: pool.id, courseId: stranger.id });
    expect(notLinked.isError).toBe(true);
    expect(JSON.stringify(notLinked.data)).toContain("404");
    const detail = await ok("get_question", { questionId: ids[0] });
    expect(detail.meta).toMatchObject({
      difficulty: 4,
      concepts: [expect.objectContaining({ label: "figures de style", status: "proposed" })],
    });
    expect(detail.draft.explanation).toBe("Parce que.");

    const evaluation = await ok("create_evaluation", {
      classroomId: room.id,
      title: "Culture générale — exercice",
      mode: "exercise",
      questionIds: ids,
    });
    expect(evaluation.evaluation).toMatchObject({ mode: "exercise", state: "draft" });
    expect(evaluation.items).toHaveLength(3);
    expect(evaluation.url).toContain(`/evaluations/${evaluation.evaluation.id}`);

    // Dates do not schedule it (#921): on the Scheduled clock the result says
    // so, with the link to Launch. A Live draft's date is a calendar hint.
    const day = 86_400_000;
    const dates = {
      opensAt: new Date(Date.now() + day).toISOString(),
      closesAt: new Date(Date.now() + 2 * day).toISOString(),
    };
    const live = await ok("update_evaluation", { evaluationId: evaluation.evaluation.id, ...dates });
    expect(live.notice).toBeUndefined();
    expect(live.url).toContain(`/evaluations/${evaluation.evaluation.id}`);
    const dated = await ok("update_evaluation", {
      evaluationId: evaluation.evaluation.id,
      settings: { ...live.evaluation.settings, timing: "deadline", lobby: "skip" },
    });
    expect(dated.evaluation).toMatchObject({ state: "draft", settings: { timing: "deadline", lobby: "skip" } });
    expect(dated.notice).toMatch(/NOT scheduled/);
    expect(dated.url).toContain(`/evaluations/${evaluation.evaluation.id}`);
  });

  it("cannot add questions to an evaluation once it is opened (issue #79)", async () => {
    const course = await ok("create_course", { name: "Gelé", code: "FROZEN-MCP" });
    const room = await ok("create_classroom", { courseId: course.id, name: "Gelé 2026" });
    const pool = await ok("create_pool", { name: "Gelé" });
    await ok("link_pool_to_course", { courseId: course.id, poolId: pool.id });
    const example = (describeQuestionType("mcq") as { example: unknown }).example;
    const first = await ok("create_question", { poolId: pool.id, type: "mcq", internalName: "frozen-1", config: example });
    const second = await ok("create_question", { poolId: pool.id, type: "mcq", internalName: "frozen-2", config: example });
    const created = await ok("create_evaluation", {
      classroomId: room.id,
      title: "Déjà lancée",
      questionIds: [first.questionId],
    });
    await server.app.db
      .update(evaluations)
      .set({ state: "running" })
      .where(eq(evaluations.id, created.evaluation.id));

    const { isError, data } = await call("add_questions_to_evaluation", {
      evaluationId: created.evaluation.id,
      questionIds: [second.questionId],
    });
    expect(isError).toBe(true);
    expect(data).toMatchObject({ status: 409, body: { error: "items_frozen" } });
    expect((await ok("get_evaluation", { evaluationId: created.evaluation.id })).items).toHaveLength(1);
  });

  it("refuses to link a colleague's public pool the teacher only reads (ADR-013)", async () => {
    const colleague = await server.signIn("teacher");
    const open = await server.app.inject({
      method: "POST",
      url: "/app/api/pools",
      headers: colleague.headers,
      payload: { name: "Publique", isPublic: true },
    });
    const course = await ok("create_course", { name: "Emprunt", code: "BORROW-MCP" });
    const { isError, data } = await call("link_pool_to_course", {
      courseId: course.id,
      poolId: open.json().id,
    });
    expect(isError).toBe(true);
    expect(data).toMatchObject({ status: 403, body: { error: "pool_link_forbidden" } });
    expect((await ok("get_course", { courseId: course.id })).pools).toEqual([]);
    expect((await ok("get_course", { courseId: course.id })).concepts).toEqual([]);
  });

  it("refuses an invalid config with its issues, and creates nothing", async () => {
    const pool = await ok("create_pool", { name: "Brouillons" });
    const { isError, data } = await call("create_question", {
      poolId: pool.id,
      type: "mcq",
      internalName: "broken",
      config: { configVersion: 2, prompt: "?", choices: [{ text: "seul", correct: false }] },
    });
    expect(isError).toBe(true);
    expect(data.details.length).toBeGreaterThan(0);
    expect((await ok("list_questions", { poolId: pool.id })).total).toBe(0);
  });

  it("refuses to publish a simulated circuit whose reference floats, naming the pins and wires (#1287)", async () => {
    const pool = await ok("create_pool", { name: "Filtres" });
    const write = { poolId: pool.id, type: "circuit", internalName: "rc", config: rcSimulationConfig({ wired: false }) };
    const refused = await call("create_question", write);
    expect(refused.isError).toBe(true);
    expect(refused.data.details).toEqual([
      { path: "reference", message: "circuit.reference_floating_pin", params: { refs: "C1.1, C1.2" } },
      { path: "reference", message: "circuit.reference_dangling_wire", params: { refs: "w3, w4" } },
    ]);
    expect((await ok("list_questions", { poolId: pool.id })).total).toBe(0);
    // A draft is still saved, with the same names, and the wired reference publishes.
    const saved = await ok("create_question", { ...write, publish: false });
    expect(saved).toMatchObject({ valid: false, publishedVersion: null });
    expect(saved.issues.map((i: { params: unknown }) => i.params)).toEqual([{ refs: "C1.1, C1.2" }, { refs: "w3, w4" }]);
    const fixed = await ok("update_question", { questionId: saved.questionId, config: rcSimulationConfig({ wired: true }) });
    expect(fixed.publishedVersion).toBe(1);
  });

  describe("images (ADR-134)", () => {
    const mcq = (prompt: string) => ({ ...(describeQuestionType("mcq").example as Record<string, unknown>), prompt });

    it("uploads an SVG through the pool's upload route and hands back its Markdown", async () => {
      const pool = await ok("create_pool", { name: "Figures" });
      const asset = await ok("upload_asset", { poolId: pool.id, svg: SVG_FIXTURES[0]!.bytes.toString("utf8"), alt: "Une [interface]" });
      expect(asset.markdown).toBe(`![Une interface](asset:${asset.assetId})`);
      const [audit] = await server.app.db.select().from(auditLog).where(eq(auditLog.subjectId, asset.assetId));
      expect(audit).toMatchObject({ action: "pool.asset_upload", actorUserId: teacher.id, actorType: "api_key" });
      // The same SVG twice is the same asset.
      expect((await ok("upload_asset", { poolId: pool.id, svg: SVG_FIXTURES[0]!.bytes.toString("utf8") })).assetId).toBe(asset.assetId);

      const q = await ok("create_question", {
        poolId: pool.id,
        type: "mcq",
        internalName: "with-a-figure",
        config: mcq(`Que montre cette figure ?\n\n${asset.markdown}`),
      });
      expect(q.publishedVersion).toBe(1);

      // A refused SVG comes back with the check's code and an English message; nothing is stored.
      const evil = await call("upload_asset", { poolId: pool.id, svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>' });
      expect(evil.isError).toBe(true);
      expect(evil.data).toMatchObject({ status: 415, body: { error: "svg_refused", code: "element", name: "script", message: expect.stringContaining("<script>") } });
    });

    it("refuses a question whose own Markdown holds a foreign image, and writes nothing", async () => {
      const pool = await ok("create_pool", { name: "Images étrangères" });
      for (const [config, explanation] of [
        [mcq("Voici ![schéma](https://example.org/a.png)"), undefined],
        [mcq("Voici ![schéma](data:image/png;base64,AAAA)"), undefined],
        [mcq("Voici <img src=x>"), undefined],
        [mcq("Voici ![schéma][ref]\n\n[ref]: https://example.org/a.png"), undefined],
        [mcq("Bien"), "Voir ![](./figure.svg)"],
      ] as const) {
        const refused = await call("create_question", {
          poolId: pool.id,
          type: "mcq",
          internalName: `foreign-${randomUUID().slice(0, 8)}`,
          config,
          ...(explanation === undefined ? {} : { explanation }),
        });
        expect(refused.isError).toBe(true);
        expect(refused.data.error).toContain("nothing was created");
        expect(refused.data.details[0].message).toContain("upload_asset");
      }
      expect((await ok("list_questions", { poolId: pool.id })).total).toBe(0);
    });

    it("refuses an update with a foreign image before changing even its metadata", async () => {
      const pool = await ok("create_pool", { name: "Mise à jour" });
      const q = await ok("create_question", { poolId: pool.id, type: "mcq", internalName: "avant", config: mcq("Bien") });
      const before = await ok("get_question", { questionId: q.questionId });
      const refused = await call("update_question", {
        questionId: q.questionId,
        internalName: "après",
        difficulty: 5,
        concepts: [],
        config: mcq("Voici ![x](http://example.org/x.png)"),
      });
      expect(refused.isError).toBe(true);
      expect(refused.data.details).toEqual([{ path: "prompt", message: expect.stringContaining("upload_asset") }]);
      const after = await ok("get_question", { questionId: q.questionId });
      expect(after.meta).toEqual(before.meta);
      expect(after.versions).toHaveLength(1);
      // Only what the call sends is checked: a metadata change alone passes.
      expect(await call("update_question", { questionId: q.questionId, internalName: "après", publish: false })).toMatchObject({ isError: false });
    });
  });

  it("writes a parameterized question end to end, and drops its variables on update (ADR-056)", async () => {
    const pool = await ok("create_pool", { name: "Paramétrées" });
    const q = await ok("create_question", {
      poolId: pool.id,
      type: "short",
      internalName: "chute-libre",
      config: PARAMETERIZED.short as Record<string, unknown>,
      explanation: EXPLANATION,
      variables: VARIABLES,
    });
    expect(q.publishedVersion).toBe(1);
    const detail = await ok("get_question", { questionId: q.questionId });
    expect(JSON.stringify(detail)).toContain("[[t]]");
    const listed = await ok("list_questions", { poolId: pool.id });
    expect(JSON.stringify(listed)).toContain('"randomizable":true');
    // A tolerance below half the step of `t` (.2): refused before anything is published.
    const tight = await call("update_question", {
      questionId: q.questionId,
      config: { ...(PARAMETERIZED.short as object), matchers: [{ kind: "number", value: "[[t]]", tolerance: 0.001 }] },
    });
    expect(tight.isError).toBe(true);
    expect(JSON.stringify(tight.data)).toContain("short.tolerance_below_format");
    // null makes it static again: a static key is a number.
    const plain = await ok("update_question", {
      questionId: q.questionId,
      config: { configVersion: 3, prompt: "2 + 2 ?", kind: "number", matchers: [{ kind: "number", value: 4 }] },
      variables: null,
    });
    expect(plain.publishedVersion).toBe(2);
    // A client still holding the tool of before the cut-over: its `tags` are refused, never ignored.
    const stale = await call("update_question", { questionId: q.questionId, tags: ["boucles"] });
    expect(stale.data).toMatchObject({ error: "invalid_arguments" });
    expect(JSON.stringify(await ok("list_questions", { poolId: pool.id }))).toContain('"randomizable":false');
  });

  it("refuses a question from a pool the course does not use", async () => {
    const course = await ok("create_course", { name: "Autre", code: "OTHER-MCP" });
    const room = await ok("create_classroom", { courseId: course.id, name: "Autre 2026" });
    const pool = await ok("create_pool", { name: "Non lié" });
    const q = await ok("create_question", {
      poolId: pool.id,
      type: "mcq",
      internalName: "unlinked",
      config: (describeQuestionType("mcq") as { example: unknown }).example,
    });
    const { isError } = await call("create_evaluation", {
      classroomId: room.id,
      title: "Refusée",
      questionIds: [q.questionId],
    });
    expect(isError).toBe(true);
  });

  it("reaches nothing of another teacher's: a 404 through the tool", async () => {
    const pool = await ok("create_pool", { name: "Privé" });
    const other = await server.signIn("teacher");
    const token = await tokenFor(other.headers);
    const { isError, data } = await call("get_pool", { poolId: pool.id }, token);
    expect(isError).toBe(true);
    expect(data.status).toBe(404);
  });

  it("reads a pool's question statistics through the pool screen's route, and nothing of another teacher's", async () => {
    const pool = await ok("create_pool", { name: "Statistiques" });
    await ok("create_question", {
      poolId: pool.id,
      type: "mcq",
      internalName: "stats-mcq",
      config: (describeQuestionType("mcq") as { example: unknown }).example,
    });
    // Never answered: under the threshold, so absent — the route's rule, not the tool's.
    expect(await ok("get_pool_question_stats", { poolId: pool.id })).toEqual({ items: [] });

    const other = await server.signIn("teacher");
    const { isError, data } = await call("get_pool_question_stats", { poolId: pool.id }, await tokenFor(other.headers));
    expect(isError).toBe(true);
    expect(data.status).toBe(404);
  });

  it("finds an existing question before one is written, through the course's route", async () => {
    const course = await ok("create_course", { name: "Réemploi", code: "REUSE-MCP" });
    const pool = await ok("create_pool", { name: "Réemploi" });
    await ok("link_pool_to_course", { courseId: course.id, poolId: pool.id });
    const example = (describeQuestionType("mcq") as unknown as { example: { prompt: string } }).example;
    const q = await ok("create_question", { poolId: pool.id, type: "mcq", internalName: "reuse-mcq", config: example });

    const found = await ok("find_similar_questions", { courseId: course.id, text: example.prompt });
    expect(found.items[0]).toMatchObject({
      questionId: q.questionId,
      pool: { id: pool.id },
      linked: true,
      canLink: true,
      // Never answered in an exam: withheld, not zero.
      stats: null,
    });
    expect(await ok("find_similar_questions", { courseId: course.id, text: example.prompt, type: "code" })).toEqual({
      items: [],
    });

    // Another teacher: the course is out of reach, the 404 of a missing one.
    const other = await server.signIn("teacher");
    const { isError, data } = await call(
      "find_similar_questions",
      { courseId: course.id, text: example.prompt },
      await tokenFor(other.headers),
    );
    expect(isError).toBe(true);
    expect(data.status).toBe(404);
  });

  it("tells the model to look before writing a question", async () => {
    const { result } = await rpc("initialize", { protocolVersion: "2025-06-18" });
    expect(result.instructions).toContain("find_similar_questions");
    const create = TOOLS.find((t) => t.name === "create_question")!;
    expect(create.description).toContain("find_similar_questions");
  });

  it("tells the model the time in targeted revision is never an exam time (ADR-039 §6b)", () => {
    const stats = TOOLS.find((t) => t.name === "get_pool_question_stats")!;
    expect(stats.description).toContain("`revisionTime` is not an exam time; never add it to a test's duration");
  });

  it("launches an inline opinion poll and returns its join code", async () => {
    const course = await ok("create_course", { name: "Sondages", code: "POLL-MCP" });
    const room = await ok("create_classroom", { courseId: course.id, name: "Sondages 2026" });
    const poll = await ok("create_poll", {
      classroomId: room.id,
      type: "mcq",
      config: {
        configVersion: 2,
        prompt: "Quel auteur lire ensuite ?",
        choices: [{ text: "Camus" }, { text: "Duras" }],
      },
    });
    expect(poll.code).toMatch(/^[A-Z0-9]+$/);

    // Without a classroom: an anonymous poll, open to anyone with the code.
    const open = await ok("create_poll", {
      type: "short",
      config: { configVersion: 2, prompt: "Un mot ?" },
    });
    expect(open.code).toMatch(/^[A-Z0-9]+$/);
    expect(open.code).not.toBe(poll.code);
  });

  it("returns the argument issues when the model sends a malformed call", async () => {
    const { isError, data } = await call("create_course", { name: "" });
    expect(isError).toBe(true);
    expect(data.error).toBe("invalid_arguments");
  });
});

describe("templates first (ADR-022, addendum of 2026-10-01)", () => {
  it("adds questions to a template, and refuses an unpublished one", async () => {
    const { course, pool, ids } = await courseWithQuestions("TPL-ADD");
    const made = await ok("create_template", { courseId: course.id, title: "À compléter", questionIds: [ids[0]] });
    const draft = await ok("create_question", {
      poolId: pool.id,
      type: "mcq",
      internalName: "TPL-ADD-draft",
      config: (describeQuestionType("mcq") as { example: unknown }).example,
      publish: false,
    });

    const refused = await call("add_questions_to_template", { templateId: made.template.id, questionIds: [draft.questionId] });
    expect(refused.isError).toBe(true);
    expect(refused.data).toMatchObject({ status: 422, body: { error: "no_published_version" } });

    const added = await ok("add_questions_to_template", { templateId: made.template.id, questionIds: [ids[1]] });
    expect(added.template).toMatchObject({ id: made.template.id, itemCount: 2 });
    expect(added.template.revision).toBeGreaterThan(made.template.revision);
    expect(added.url).toContain(`/templates/${made.template.id}`);
  });

  it("creates a template of the course, lists it and instantiates it into a classroom", async () => {
    const { course, room, ids } = await courseWithQuestions("TPL-MCP");
    expect(await ok("list_templates", { courseId: course.id })).toEqual([]);

    const made = await ok("create_template", {
      courseId: course.id,
      title: "Examen type",
      mode: "exam",
      questionIds: ids,
    });
    expect(made.template).toMatchObject({ courseId: course.id, mode: "exam", revision: 2, itemCount: 2 });
    expect(made.items).toHaveLength(2);
    expect(made.url).toContain(`/templates/${made.template.id}`);

    const listed = await ok("list_templates", { courseId: course.id });
    expect(listed).toEqual([expect.objectContaining({ id: made.template.id, title: "Examen type", itemCount: 2 })]);
    expect(listed[0].url).toContain(`/templates/${made.template.id}`);

    const instance = await ok("instantiate_template", { templateId: made.template.id, classroomId: room.id });
    expect(instance.evaluation).toMatchObject({ title: "Examen type", mode: "exam", state: "draft" });
    expect(instance.deprecatedItems).toEqual([]);
    expect(instance.url).toContain(`/evaluations/${instance.evaluation.id}`);
    expect((await ok("get_evaluation", { evaluationId: instance.evaluation.id })).items).toHaveLength(2);
  });

  it("refuses an instantiation once the course no longer links the pool (422), and a stranger (404)", async () => {
    const { course, room, ids } = await courseWithQuestions("TPL-UNLINK");
    const made = await ok("create_template", { courseId: course.id, title: "Exercice type", questionIds: ids });
    const unlink = await server.app.inject({
      method: "PUT",
      url: `/app/api/courses/${course.id}/pools`,
      headers: teacher.headers,
      payload: { pools: [] },
    });
    expect(unlink.statusCode).toBe(200);

    const refused = await call("instantiate_template", { templateId: made.template.id, classroomId: room.id });
    expect(refused.isError).toBe(true);
    expect(refused.data).toMatchObject({ status: 422, body: { error: "template_pool_unlinked" } });

    // A classroom of another course, even the teacher's own, is the 404 of one the template does not reach.
    const elsewhere = await courseWithQuestions("TPL-ELSEWHERE");
    const foreign = await call("instantiate_template", { templateId: made.template.id, classroomId: elsewhere.room.id });
    expect(foreign.isError).toBe(true);
    expect(foreign.data.status).toBe(404);

    // No seat on the course's staff: the course is the 404 of a missing one.
    const other = await server.signIn("teacher");
    const stranger = await call("create_template", { courseId: course.id, title: "Intrus" }, await tokenFor(other.headers));
    expect(stranger.isError).toBe(true);
    expect(stranger.data.status).toBe(404);
  });
  it("links a colleague's public pool read-only, keeps modes, and lists only My pools (ADR-095)", async () => {
    const colleague = await server.signIn("teacher");
    const colleagueToken = await tokenFor(colleague.headers);
    const open = (await call("create_pool", { name: "Colleague public", isPublic: true }, colleagueToken)).data;
    const course = await ok("create_course", { name: "Cours lecture", code: "RO-LINK" });

    // Not on the shelf until linked or subscribed, but readable.
    expect((await ok("list_pools")).map((p: { id: string }) => p.id)).not.toContain(open.id);
    await ok("get_pool", { poolId: open.id });

    // The default mode is edit, which a reader's link is refused for; read is accepted without a subscription.
    const refused = await call("link_pool_to_course", { courseId: course.id, poolId: open.id });
    expect(refused.isError).toBe(true);
    expect(refused.data).toMatchObject({ status: 403, body: { error: "pool_link_forbidden" } });
    const linked = await ok("link_pool_to_course", { courseId: course.id, poolId: open.id, mode: "read" });
    expect(linked).toMatchObject([{ id: open.id, mode: "read" }]);
    expect((await ok("list_pools")).map((p: { id: string }) => p.id)).toContain(open.id);

    // Linking another pool keeps the first link in its mode.
    const own = await ok("create_pool", { name: "Mine too" });
    const both = await ok("link_pool_to_course", { courseId: course.id, poolId: own.id });
    expect(Object.fromEntries(both.map((p: { id: string; mode: string }) => [p.id, p.mode]))).toEqual({
      [open.id]: "read",
      [own.id]: "edit",
    });
  });
});

describe("GitHub projects without Quiz's App", () => {
  const PROJECT_TOOLS = ["list_projects", "list_project_sources", "create_project", "get_project_grading", "grade_criterion"];

  it("neither lists nor knows a project tool, as surveys off hide theirs (one mechanism, `ToolFeature`)", async () => {
    const listed = (await rpc("tools/list")).result.tools.map((t: { name: string }) => t.name);
    for (const name of PROJECT_TOOLS) expect(listed, name).not.toContain(name);
    // A tool that also serves an exam stays: its project branch meets the 404 of a missing route.
    expect(listed).toContain("list_contestations");
    const course = await ok("create_course", { name: "Sans GitHub", code: "NO-GH" });
    const room = await ok("create_classroom", { courseId: course.id, name: "Sans GitHub 2026" });
    for (const [name, args] of [
      ["list_projects", { classroomId: room.id }],
      ["create_project", { classroomId: room.id, name: "Lab 1", sourceRepo: "lab", durationMinutes: 10_080 }],
    ] as const) {
      expect((await rpc("tools/call", { name, arguments: args })).error?.message, name).toBe(`Unknown tool: ${name}`);
    }
    expect((await call("list_contestations", { projectId: room.id })).isError).toBe(true);
  });
});

describe("a quiz's items (#960; ADR-022, amendment of 2026-10-29)", () => {
  const itemIds = (detail: { items: { id: string }[] }) => detail.items.map((i) => i.id);

  /** Publishes a new version of the question: an item built before it is now stale. */
  const republish = (questionId: string) => ok("update_question", { questionId, explanation: "Corrigée." });

  for (const home of ["evaluation", "template"] as const) {
    it(`removes, updates and changes the items of ${home === "evaluation" ? "a draft evaluation" : "a template"}`, async () => {
      const { course, room, ids } = await courseWithQuestions(`ITEMS-${home}`);
      const made =
        home === "evaluation"
          ? await ok("create_evaluation", { classroomId: room.id, title: "Brouillon", questionIds: ids })
          : await ok("create_template", { courseId: course.id, title: "Modèle", questionIds: ids });
      const id = made[home].id as string;
      const target = { [`${home}Id`]: id };
      const [first, second] = itemIds(made);
      const read = await ok(`get_${home}`, target);
      expect(itemIds(read)).toEqual([first, second]);

      await republish(ids[0]!);
      expect((await ok(`get_${home}`, target)).staleItems).toEqual([first]);
      const moved = await ok(`update_${home}_item_versions`, target);
      expect(moved.staleItems).toEqual([]);
      expect(moved.url).toContain(`/${home}s/${id}`);

      const changed = await ok(`update_${home}_item`, {
        ...target,
        itemId: second,
        points: 3,
        counting: "bonus",
        milestone: true,
        intro: "Lisez le texte.",
      });
      expect(changed.items.find((i: { id: string }) => i.id === second)).toMatchObject({
        points: 3,
        counting: "bonus",
        milestone: true,
        intro: "Lisez le texte.",
      });
      // Neutralizing is a grading act (ADR-108): refused at the tool's own input, by value and by a stray key.
      for (const stray of [{ counting: "neutralized" }, { neutralized: true }]) {
        const refused = await call(`update_${home}_item`, { ...target, itemId: second, ...stray });
        expect(refused.isError).toBe(true);
        expect(refused.data).toMatchObject({ error: "invalid_arguments" });
      }

      // An item the quiz does not hold is an error, not the route's silent success.
      for (const [name, args] of [
        [`remove_question_from_${home}`, { itemId: randomUUID() }],
        [`update_${home}_item`, { itemId: randomUUID(), points: 1 }],
        [`update_${home}_item_versions`, { itemIds: [randomUUID()] }],
      ] as const) {
        const unknown = await call(name, { ...target, ...args });
        expect(unknown.isError, name).toBe(true);
        expect(unknown.data.error, name).toContain("holds no such item");
      }

      const removed = await ok(`remove_question_from_${home}`, { ...target, itemId: first });
      expect(itemIds(removed)).toEqual([second]);
      expect(removed.url).toContain(`/${home}s/${id}`);
      // The question stays in its pool: removing an item deletes nothing else.
      expect((await ok("get_question", { questionId: ids[0] })).meta.id).toBe(ids[0]);
      if (home === "template") expect(removed.template.revision).toBeGreaterThan(made.template.revision);
    });
  }

  it("refuses to edit the items of an evaluation that is no longer a draft", async () => {
    const { room, ids } = await courseWithQuestions("ITEMS-SCHEDULED");
    const made = await ok("create_evaluation", { classroomId: room.id, title: "Planifiée", questionIds: ids });
    const evaluationId = made.evaluation.id as string;
    const [first] = itemIds(made);
    await server.app.db.update(evaluations).set({ state: "scheduled" }).where(eq(evaluations.id, evaluationId));

    for (const [name, args] of [
      ["remove_question_from_evaluation", { itemId: first }],
      ["update_evaluation_item", { itemId: first, points: 5 }],
      ["update_evaluation_item_versions", {}],
    ] as const) {
      const refused = await call(name, { evaluationId, ...args });
      expect(refused.isError, name).toBe(true);
      expect(refused.data.error, name).toContain("Only a draft evaluation");
    }
    const after = await ok("get_evaluation", { evaluationId });
    expect(itemIds(after)).toEqual(itemIds(made));
    expect(after.items[0].points).toBe(made.items[0].points);
  });

  it("reaches no DELETE route but an item's", async () => {
    const { room, pool, ids } = await courseWithQuestions("ITEMS-DELETE");
    const made = await ok("create_evaluation", { classroomId: room.id, title: "Gardée", questionIds: ids });
    const evaluationId = made.evaluation.id as string;
    const itemPath = `/evaluations/${evaluationId}/items/${made.items[0].id}`;
    const api = injectedApi(server.app, `Bearer ${teacher.token}`, "http://web.test");

    for (const path of [`/pools/${pool.id}`, `/evaluations/${evaluationId}`, `/questions/${ids[0]}`, `${itemPath}/x`]) {
      await expect(api.delete(path), path).rejects.toBeInstanceOf(ToolRefusal);
    }
    await ok("get_pool", { poolId: pool.id });
    expect(itemIds(await ok("get_evaluation", { evaluationId }))).toEqual(itemIds(made));

    // The one list it reaches: an item of an evaluation's (or a template's) list.
    await api.delete(itemPath);
    expect(itemIds(await ok("get_evaluation", { evaluationId }))).toEqual([made.items[1].id]);
  });
});
