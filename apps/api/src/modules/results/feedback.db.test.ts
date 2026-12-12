/**
 * The feedback policy over the REAL question types (finding H1 of the
 * security review, docs/05 §5.7).
 *
 * `gradings.details` is the one payload that does not travel through
 * `toStudent`: it is written by the grader FOR THE TEACHER and holds the
 * correct choices, the expected blanks, the matcher that fired and the hidden
 * cases' output. This file walks one evaluation with one question of each of
 * five types through `GET /attempts/:id/feedback`, once with
 * `showKey: false` and once with `showKey: true`, and asserts the key is
 * absent in the first and present in the second.
 *
 * Nothing is faked here: the configs are real, the answers go through the
 * autosave route, and the grading is the automatic pass the close enqueues.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FeedbackPolicy, type EvaluationMode } from "@quiz/contracts";
import { finalizeRunnerCode, type CodeConfig, type CodeDetails } from "@quiz/qt-code/server";
import { registerForTests } from "@quiz/registry/server";

import { evaluations, questions } from "../../db/schema.js";
import { type Payload, testServer, type TestServer } from "../../test/http.js";
import { NO_RETAKES, seedLive, reload } from "../../test/live.js";
import { addItems, byId, applyState, joinedItems } from "../evaluation/service.js";
import { writeGrading } from "../grading/service.js";
import { loadConfig, typeOf } from "../pool/config.js";
import * as poolService from "../pool/service.js";
import { type Db } from "../../db/client.js";
import { testDatabase } from "../../test/db.js";
import { fakeShort } from "../../test/fakeType.js";
import { evaluationRows } from "../../test/grades.js";
import * as grading from "../grading/service.js";
import * as live from "../live/service.js";
import * as service from "./service.js";

let server: TestServer;
let teacher: { id: string; headers: Record<string, string> };
let student: { id: string; headers: Record<string, string> };
let built: Awaited<ReturnType<typeof gradedEvaluation>>;

/** Where the attempt's view shows "Paris", the key: the student names choices by position (ADR-097). */
const paris = (student: unknown): number =>
  (student as { choices: { id: number; text: string }[] }).choices.find((c) => c.text === "Paris")!.id;

/** The key values the student must never read while `showKey` is false. */
const MCQ_CORRECT = 0;
const CLOZE_EXPECTED = "Lutece";
const HIDDEN_CASE_NAME = "hidden-limit";
const HIDDEN_EXPECTED = "HIDDEN-EXPECTED-42";
const HIDDEN_STDIN = "HIDDEN-STDIN-MARKER";
const HIDDEN_ARG = "--hidden-arg-marker";
/** What the program printed on the hidden case: its run, never a student's to read. */
const HIDDEN_ACTUAL = "HIDDEN-ACTUAL-OUT";
/** The essay of the exercise below (ADR-037): criteria the teacher's, a model answer published. */
const ESSAY_RUBRIC = "RUBRIC-SECRET 2 pts: names the guard page";
const ESSAY_REFERENCE = "The stack grows down into unmapped memory.";

const CONFIGS: Record<string, unknown> = {
  mcq: {
    configVersion: 2,
    prompt: "Which one is the capital of France?",
    // Six, so the attempt's shuffle (on by default) almost never leaves them
    // in order: once in 720 — see "the review's order" below.
    choices: [
      { text: "Paris", correct: true },
      { text: "Lyon", correct: false },
      { text: "Marseille", correct: false },
      { text: "Toulouse", correct: false },
      { text: "Nice", correct: false },
      { text: "Nantes", correct: false },
    ],
    mode: "single",
  },
  short: {
    configVersion: 2,
    prompt: "Capital of France?",
    kind: "text",
    matchers: [
      { kind: "exact", value: "Lutece" },
      { kind: "exact", value: "Paris" },
    ],
  },
  cloze: {
    configVersion: 1,
    text: `The capital of France is {{${CLOZE_EXPECTED}}}.`,
  },
  code: {
    configVersion: 1,
    prompt: "Print 42.",
    language: "c",
    template: "int main(void) { return 0; }",
    tests: {
      mode: "io",
      cases: [
        { name: "shown", stdin: "", expected: "shown-output", visible: true, points: 1 },
        { name: HIDDEN_CASE_NAME, args: [HIDDEN_ARG], stdin: HIDDEN_STDIN, expected: HIDDEN_EXPECTED, visible: false, points: 1 },
      ],
    },
  },
  // Typed column by column, as teachers do: the teacher's order of the
  // cards IS the key's, which the attempt's shuffle hides (ADR-036).
  categorize: {
    configVersion: 1,
    prompt: "Sort the C types.",
    columns: [
      { id: "colint", label: "Integer", cards: ["cdint", "cdsize", "cdlong"] },
      { id: "colflt", label: "Floating point", cards: ["cddbl", "cdflt"] },
      { id: "colptr", label: "Pointer", cards: ["cdchp", "cdvdp", "cdfnp"] },
    ],
    cards: [
      { id: "cdint", text: "int" },
      { id: "cdsize", text: "size_t" },
      { id: "cdlong", text: "long" },
      { id: "cddbl", text: "double" },
      { id: "cdflt", text: "float" },
      { id: "cdchp", text: "char *" },
      { id: "cdvdp", text: "void *" },
      { id: "cdfnp", text: "int (*)(void)" },
    ],
    ordered: false,
    shuffleCards: true,
    shuffleColumns: false,
    policy: "inherit",
  },
  rich: {
    configVersion: 1,
    prompt: "Why does a stack overflow crash a C program?",
    rubric: ESSAY_RUBRIC,
    reference: ESSAY_REFERENCE,
  },
};

const ANSWERS: Record<string, unknown> = {
  short: { text: "Paris" },
  cloze: { blanks: ["Paris"] },
  code: { regions: ["return 42;"] },
  categorize: { columns: { colint: ["cdint"] } },
};

const get = (url: string, headers: Record<string, string>) =>
  server.app.inject({ method: "GET", url, headers });
const post = (url: string, headers: Record<string, string>, payload?: Payload) =>
  server.app.inject({ method: "POST", url, headers, ...(payload === undefined ? {} : { payload }) });

/** One published question of `type`, with the config above. */
async function publish(poolId: string, type: string): Promise<string> {
  const db = server.app.db;
  const { id } = await poolService.createQuestion(db, {
    poolId,
    type,
    internalName: `feedback-${type}`,
    createdBy: teacher.id,
  });
  const [question] = await db.select().from(questions).where(eq(questions.id, id));
  await poolService.putDraft(db, question!, { config: CONFIGS[type] });
  await poolService.publishQuestion(db, question!, { userId: teacher.id });
  return id;
}

/**
 * One evaluation with the five types, answered, closed (which grades it) and
 * released. The `code` cell is finalised by hand from a runner outcome: the
 * test runner is the unavailable stub (decision D14), and what is under test
 * is the redaction of a real `CodeDetails`, not the runner.
 */
async function gradedEvaluation() {
  const db = server.app.db;
  const seed = await seedLive(db, {
    teacherId: teacher.id,
    studentIds: [student.id],
    questions: 0,
  });

  const questionIds: string[] = [];
  for (const type of ["mcq", "short", "cloze", "code", "categorize"]) {
    questionIds.push(await publish(seed.poolId, type));
  }
  await addItems(
    db,
    (await byId(db, seed.evaluationId))!,
    questionIds,
    (type, version) =>
      typeOf(type).defaultPoints(
        loadConfig(type, version),
      ),
    { attemptCount: 0 },
  );

  await post(`/app/api/evaluations/${seed.evaluationId}/start`, teacher.headers, { confirm: true });
  const entered = await post(`/app/api/evaluations/${seed.evaluationId}/attempt/start`, student.headers, {});
  const view = entered.json().view as {
    attempt: { id: string };
    items: { id: string; type: string; student: unknown }[];
  };
  const itemOf = (type: string) => view.items.find((i) => i.type === type)!.id;
  /** The student view of `type` as this attempt was served it. */
  const servedOf = (type: string) => view.items.find((i) => i.type === type)!.student;

  for (const item of view.items) {
    const saved = await server.app.inject({
      method: "PUT",
      url: `/app/api/attempts/${view.attempt.id}/answers/${item.id}`,
      headers: student.headers,
      payload: {
        payload: item.type === "mcq" ? { selected: [paris(item.student)] } : ANSWERS[item.type],
        revision: 1,
        coordinates: "position",
        clientTs: server.clock.now().toISOString(),
      },
    });
    expect(saved.statusCode).toBe(200);
  }

  // Closing runs the automatic pass inline (no queue in a route test).
  await post(`/app/api/evaluations/${seed.evaluationId}/close`, teacher.headers);

  const codeItem = itemOf("code");
  const details = codeDetails();
  await writeGrading(db, {
    attemptId: view.attempt.id,
    itemId: codeItem,
    answerId: null,
    points: 1,
    maxPoints: 2,
    source: "auto",
    state: "validated",
    details,
    now: server.clock.now(),
  });

  await post(`/app/api/evaluations/${seed.evaluationId}/release`, teacher.headers, { confirm: true });
  return { seed, attemptId: view.attempt.id, itemOf, servedOf };
}

/** A real `CodeDetails`: the pure second half of the `code` grading. */
function codeDetails(): CodeDetails {
  const config = typeOf("code").configSchema.parse(CONFIGS["code"]) as CodeConfig;
  const graded = finalizeRunnerCode(
    config,
    { regions: ["return 42;"] },
    {
      seed: 0,
      itemId: "00000000-0000-4000-8000-000000000000",
      attemptId: "00000000-0000-4000-8000-000000000001",
      itemPoints: 2,
      now: server.clock.now(),
    },
    {
      compile: { ok: true, stdout: "", stderr: "", ms: 3 },
      cases: [
        { exitCode: 0, stdout: "shown-output", stderr: "", ms: 1, timedOut: false, oom: false, truncated: false },
        { exitCode: 0, stdout: HIDDEN_ACTUAL, stderr: "", ms: 1, timedOut: false, oom: false, truncated: false },
      ],
    },
  );
  return graded.details;
}

/** The feedback of one item, by question type. */
async function feedbackOf(type: string): Promise<Record<string, unknown>> {
  const res = await get(`/app/api/attempts/${built.attemptId}/feedback`, student.headers);
  expect(res.statusCode).toBe(200);
  expect(res.json().available).toBe(true);
  const itemId = built.itemOf(type);
  return (res.json().items as Record<string, unknown>[]).find((i) => i["itemId"] === itemId)!;
}

/** Rewrites the policy of the evaluation under test. */
async function setPolicy(patch: Partial<FeedbackPolicy>): Promise<void> {
  await server.app.db
    .update(evaluations)
    .set({ feedbackPolicy: FeedbackPolicy.parse(patch) })
    .where(eq(evaluations.id, built.seed.evaluationId));
}

beforeAll(async () => {
  server = await testServer();
  teacher = await server.signIn("teacher");
  student = await server.signIn("student");
  built = await gradedEvaluation();
});
afterAll(async () => {
  await server.close();
});

describe("the answer key never rides in `details` (H1)", () => {
  beforeAll(() => setPolicy({ showKey: false }));

  it("hides the correct choices of an mcq", async () => {
    const item = await feedbackOf("mcq");
    const details = item["details"] as Record<string, unknown>;
    expect(details["correct"]).toBeUndefined();
    // The student's own score stays: it IS the feedback. Their ticks go with
    // the key — canonical indices would name the teacher's order (ADR-097);
    // the review reads them in the answer, in the attempt's order.
    expect(details["selected"]).toBeUndefined();
    expect(item["answer"]).toEqual({ selected: [paris(built.servedOf("mcq"))] });
    expect(details["fraction"]).toBe(1);
    expect(item["solution"]).toBeNull();
  });

  it("hides the expected value of every cloze blank", async () => {
    const item = await feedbackOf("cloze");
    const details = item["details"] as { perBlank: Record<string, unknown>[] };
    expect(details.perBlank).toHaveLength(1);
    expect(details.perBlank[0]!["expected"]).toBeUndefined();
    // The verdict stays; what they should have typed does not, nor what they
    // typed, which the answer carries (ADR-097: a dropdown's is canonical).
    expect(details.perBlank[0]!["given"]).toBeUndefined();
    expect(item["answer"]).toEqual({ blanks: ["Paris"] });
    expect(details.perBlank[0]!["ok"]).toBe(false);
    expect(JSON.stringify(item["details"])).not.toContain(CLOZE_EXPECTED);
  });

  it("hides which matcher accepted a short answer", async () => {
    const item = await feedbackOf("short");
    const details = item["details"] as Record<string, unknown>;
    expect(details["matchedIndex"]).toBeUndefined();
    expect(details["matchedKind"]).toBeUndefined();
    expect(details["fraction"]).toBe(1);
  });

  it("keeps a code question's hidden case opaque and its visible case whole", async () => {
    await setPolicy({ showKey: false, showHiddenCaseNames: false });
    const item = await feedbackOf("code");
    const details = item["details"] as { cases: Record<string, unknown>[] };
    const [shown, hidden] = details.cases;
    expect(shown!["name"]).toBe("shown");
    // The visible case publishes its expected output already (deviation W3-4).
    expect(shown!["expected"]).toBe("shown-output");
    expect(hidden!["name"]).toBe("#2");
    expect(hidden!["ok"]).toBe(false);
    expect(hidden!["expected"]).toBeUndefined();
    expect(hidden!["actual"]).toBeUndefined();
    expect(JSON.stringify(details)).not.toContain(HIDDEN_CASE_NAME);
    expect(JSON.stringify(details)).not.toContain(HIDDEN_EXPECTED);
  });
});

describe("`showKey: true` publishes the key the teacher chose to publish", () => {
  beforeAll(() => setPolicy({ showKey: true }));

  it("gives every type its breakdown whole", async () => {
    const mcq = (await feedbackOf("mcq"))["details"] as Record<string, unknown>;
    expect(mcq["correct"]).toEqual([MCQ_CORRECT]);

    const cloze = (await feedbackOf("cloze"))["details"] as {
      perBlank: Record<string, unknown>[];
    };
    expect(cloze.perBlank[0]!["expected"]).toBe(CLOZE_EXPECTED);

    // Which short matcher took the answer stays out even here: the student's
    // key lists only the answers that earn something, the rank counts them all.
    const short = (await feedbackOf("short"))["details"] as Record<string, unknown>;
    expect(short["matchedIndex"]).toBeUndefined();
    expect(short["matchedKind"]).toBeUndefined();
    expect(short["fraction"]).toBeDefined();

    // …and the solutions travel with it.
    expect((await feedbackOf("mcq"))["solution"]).toEqual({ correct: [MCQ_CORRECT] });
  });

  it("keeps a code question's hidden case the teacher's: a shown key is the reference and the visible cases (#998)", async () => {
    for (const showHiddenCaseNames of [true, false]) {
      await setPolicy({ showKey: true, showHiddenCaseNames });
      const res = await get(`/app/api/attempts/${built.attemptId}/feedback`, student.headers);
      expect(res.statusCode).toBe(200);
      // The whole response is searched, not the code item alone.
      for (const secret of [HIDDEN_STDIN, HIDDEN_ARG, HIDDEN_EXPECTED, HIDDEN_ACTUAL]) {
        expect(res.body, secret).not.toContain(secret);
      }
      expect(res.body.includes(HIDDEN_CASE_NAME)).toBe(showHiddenCaseNames);
      const code = await feedbackOf("code");
      const solution = code["solution"] as { cases: { name: string }[] };
      expect(solution.cases.map((c) => c.name)).toEqual(["shown"]);
      const details = code["details"] as { cases: Record<string, unknown>[] };
      expect(details.cases[0]).toMatchObject({ name: "shown", expected: "shown-output", actual: "shown-output" });
      expect(details.cases[1]).toEqual({
        name: showHiddenCaseNames ? HIDDEN_CASE_NAME : "#2",
        visible: false,
        points: 1,
        ok: false,
        failure: "failed",
      });
    }
  });

  it("gives the staff's copy the hidden case whole: the full key and the breakdown (#998)", async () => {
    // The student's policy is irrelevant to the staff's copy; the most closed one proves it.
    await setPolicy({ showKey: false, showHiddenCaseNames: false });
    const res = await get(
      `/app/api/evaluations/${built.seed.evaluationId}/results/attempts/${built.attemptId}/copy.json`,
      teacher.headers,
    );
    expect(res.statusCode).toBe(200);
    const code = (res.json().items as Record<string, unknown>[]).find((i) => i["itemId"] === built.itemOf("code"))!;
    const solution = code["solution"] as { cases: Record<string, unknown>[] };
    expect(solution.cases.map((c) => c["name"])).toEqual(["shown", HIDDEN_CASE_NAME]);
    expect(solution.cases[1]).toMatchObject({ args: [HIDDEN_ARG], stdin: HIDDEN_STDIN, expected: HIDDEN_EXPECTED, visible: false });
    const details = code["details"] as { cases: Record<string, unknown>[] };
    expect(details.cases[1]).toMatchObject({ name: HIDDEN_CASE_NAME, expected: HIDDEN_EXPECTED, actual: HIDDEN_ACTUAL });
  });
});

describe("the review's order (ADR-033, addendum 2026-10-01)", () => {
  /** The ids of an mcq's choices or a categorize question's cards, in order. */
  const order = (student: unknown): unknown[] => {
    const view = student as { choices?: { id: unknown }[]; cards?: { id: unknown }[] };
    return (view.choices ?? view.cards ?? []).map((x) => x.id);
  };

  it("is the teacher's once the key is published: the letters are the wall's", async () => {
    await setPolicy({ showKey: true });
    expect(order((await feedbackOf("mcq"))["student"])).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("is the attempt's while the key is hidden: the teacher's would tell it", async () => {
    await setPolicy({ showKey: false });
    for (const type of ["mcq", "categorize"]) {
      expect(order((await feedbackOf(type))["student"]), type).toEqual(order(built.servedOf(type)));
    }
  });
});

describe("an essay's grading criteria stay the teacher's (ADR-037)", () => {
  it("shows a student the model answer right after hand-in, never the rubric", async () => {
    const db = server.app.db;
    // The `exercise` preset: immediate feedback WITH the key.
    const seed = await seedLive(db, {
      teacherId: teacher.id,
      studentIds: [student.id],
      questions: 0,
      mode: "exercise",
      durationS: null,
    });
    const exercise = (await byId(db, seed.evaluationId))!;
    expect(exercise.feedbackPolicy).toMatchObject({ when: "immediate", showKey: true });
    const [item] = await addItems(db, exercise, [await publish(seed.poolId, "rich")], () => 2, {
      attemptCount: 0,
    });

    await post(`/app/api/evaluations/${seed.evaluationId}/start`, teacher.headers, { confirm: true });
    const entered = await post(`/app/api/evaluations/${seed.evaluationId}/attempt/start`, student.headers, {});
    const attemptId = entered.json().view.attempt.id as string;
    const saved = await server.app.inject({
      method: "PUT",
      url: `/app/api/attempts/${attemptId}/answers/${item!.id}`,
      headers: student.headers,
      payload: {
        payload: { text: "It runs into the guard page." },
        revision: 1,
        clientTs: server.clock.now().toISOString(),
      },
    });
    expect(saved.statusCode).toBe(200);
    const submitted = await post(`/app/api/attempts/${attemptId}/submit`, student.headers, { confirm: true });
    expect(submitted.statusCode).toBe(200);

    const feedback = await get(`/app/api/attempts/${attemptId}/feedback`, student.headers);
    expect(feedback.statusCode).toBe(200);
    expect(feedback.json().available).toBe(true);
    const essay = (feedback.json().items as Record<string, unknown>[])[0]!;
    expect(essay["solution"]).toEqual({ reference: ESSAY_REFERENCE });
    expect(feedback.body).not.toContain("RUBRIC-SECRET");

    // The grading panel keeps both: it is the teacher's.
    const panel = await get(
      `/app/api/evaluations/${seed.evaluationId}/grading?by=question&itemId=${item!.id}`,
      teacher.headers,
    );
    expect(panel.statusCode).toBe(200);
    const [entry] = panel.json().entries as { solution: unknown }[];
    expect(entry!.solution).toEqual({ rubric: ESSAY_RUBRIC, reference: ESSAY_REFERENCE });
  });
});

describe("a blocks question's hidden warehouses stay the teacher's (#998, ADR-103 amendment of 2026-11-04)", () => {
  /** The wall follower: it reaches the dock of every warehouse below. */
  const WALL_FOLLOWER = [
    {
      kind: "repeat_until_dock",
      body: [
        {
          kind: "if_sensor",
          sensor: "free",
          where: "front",
          then: [{ kind: "forward" }],
          else: [{ kind: "turn", dir: "right" }],
        },
      ],
    },
  ];
  /** The hidden warehouses' distinctive rows and batteries, found in no visible one. */
  const HIDDEN_MAP = ["^...D", ".#.#.", ">.##...D", "...#.#.."];
  const HIDDEN_BATTERIES = ['"battery":23', '"battery":61'];

  it("shows the student the visible warehouse and the verdicts, never a hidden map or trail", async () => {
    const db = server.app.db;
    CONFIGS["blocks"] = {
      configVersion: 1,
      prompt: "Bring the robot to the dock.",
      world: { kind: "warehouse" },
      toolbox: ["forward", "turn", "repeat", "repeat_until_dock", "if_sensor"],
      starter: [{ kind: "repeat", times: 7, body: [{ kind: "forward" }] }],
      referenceSolution: WALL_FOLLOWER,
      cases: [
        { name: "Clear aisle", map: ["..#..#..", "........", ">......D", "...#..#."], battery: 40, visible: true, points: 1 },
        { name: "Hidden north-east", map: ["^...D", ".#.#.", "....."], battery: 23, visible: false, points: 2 },
        {
          name: "Trapped corridor",
          map: ["........", "..#..#..", "...#.#..", ">.##...D", "........"],
          battery: 61,
          visible: false,
          points: 3,
        },
      ],
      allOrNothing: false,
    };
    // An exercise: it always shows its key (ADR-124).
    const seed = await seedLive(db, {
      teacherId: teacher.id,
      studentIds: [student.id],
      questions: 0,
      mode: "exercise",
      durationS: null,
    });
    const exercise = (await byId(db, seed.evaluationId))!;
    const [item] = await addItems(db, exercise, [await publish(seed.poolId, "blocks")], () => 6, { attemptCount: 0 });
    await post(`/app/api/evaluations/${seed.evaluationId}/start`, teacher.headers, { confirm: true });
    const entered = await post(`/app/api/evaluations/${seed.evaluationId}/attempt/start`, student.headers, {});
    const attemptId = entered.json().view.attempt.id as string;
    const saved = await server.app.inject({
      method: "PUT",
      url: `/app/api/attempts/${attemptId}/answers/${item!.id}`,
      headers: student.headers,
      payload: { payload: { program: WALL_FOLLOWER }, revision: 1, clientTs: server.clock.now().toISOString() },
    });
    expect(saved.statusCode).toBe(200);
    const submitted = await post(`/app/api/attempts/${attemptId}/submit`, student.headers, { confirm: true });
    expect(submitted.statusCode).toBe(200);

    const feedback = await get(`/app/api/attempts/${attemptId}/feedback`, student.headers);
    expect(feedback.statusCode).toBe(200);
    const blocks = (feedback.json().items as Record<string, unknown>[])[0]!;
    expect((blocks["solution"] as { cases: { name: string }[] }).cases.map((c) => c.name)).toEqual(["Clear aisle"]);
    const details = blocks["details"] as { cases: Record<string, unknown>[] };
    // The stored default opens the hidden names (D15); the rest is the verdict.
    expect(details.cases[1]).toEqual({ name: "Hidden north-east", visible: false, points: 2, ok: true, reason: "dock" });
    expect(details.cases[0]).toHaveProperty("trail");
    // The whole response is searched.
    for (const secret of [...HIDDEN_MAP, ...HIDDEN_BATTERIES]) expect(feedback.body, secret).not.toContain(secret);

    // The staff's copy keeps everything: the hidden maps and their trails.
    const copy = await get(
      `/app/api/evaluations/${seed.evaluationId}/results/attempts/${attemptId}/copy.json`,
      teacher.headers,
    );
    expect(copy.statusCode).toBe(200);
    // The export is indented: searched in its compact form, as the secrets are written.
    const compact = JSON.stringify(copy.json());
    for (const secret of [...HIDDEN_MAP, ...HIDDEN_BATTERIES]) expect(compact, secret).toContain(secret);
  });
});

/**
 * What a student reads of an attempt whose cells are not all graded yet
 * (F-RES-04): the validated points, how many questions are still pending,
 * and no grade — a pending cell is not a zero. An exercise shows points
 * alone before its release; an exam shows nothing before its close, even
 * under a legacy `immediate` policy (`feedbackGate`).
 */
describe("pending cells", () => {
  let db: Db;
  let restore: () => void;
  const now = new Date("2026-09-20T09:00:00.000Z");

  beforeAll(async () => {
    restore = registerForTests(fakeShort);
    ({ db } = await testDatabase());
  });
  afterAll(() => restore());

  /**
   * A running evaluation of three questions under `immediate` (written
   * directly for an exam: the legacy row the contracts now refuse), and one
   * student's attempt, answered and handed in.
   */
  async function handedIn(mode: EvaluationMode) {
    const seed = await seedLive(db, {
      students: 1,
      questions: 3,
      mode,
      ...(mode === "exercise"
        ? { durationS: null, settings: { timing: "manual", lobby: "skip", retakes: NO_RETAKES } }
        : {}),
    });
    await db
      .update(evaluations)
      .set({
        feedbackPolicy: {
          when: "immediate",
          showAnswer: true,
          showKey: true,
          showExplanation: false,
          showHiddenCaseNames: false,
          showTeacherComment: true,
        },
      })
      .where(eq(evaluations.id, seed.evaluationId));
    const evaluation = await applyState(db, await reload(db, seed.evaluationId), "running", now);
    const items = await joinedItems(db, evaluation.id);
    const studentId = seed.studentIds[0]!;
    const participant = (await live.participantOf(db, evaluation, studentId))!;
    const created = await live.ensureAttempt(db, evaluation, participant, now);
    const attempt = await live.beginAttempt(db, evaluation, created, participant, now);
    for (const [index, item] of items.entries()) {
      await live.saveAnswer(db, {
        evaluation,
        attempt,
        itemId: item.item.id,
        payload: `answer-q${index}`,
        revision: 1,
        now,
      });
    }
    const submitted = await live.submitAttempt(db, evaluation, attempt, now);
    return { evaluationId: evaluation.id, items, attempt: submitted, studentId };
  }

  /** One cell's grading: `validated` counts, `proposed` (a runner, an LLM) does not. */
  async function grade(
    built: Awaited<ReturnType<typeof handedIn>>,
    index: number,
    points: number,
    state: "validated" | "proposed" = "validated",
  ) {
    const item = built.items[index]!.item;
    await grading.writeGrading(db, {
      attemptId: built.attempt.id,
      itemId: item.id,
      answerId: null,
      points,
      maxPoints: item.points,
      source: state === "validated" ? "manual" : "auto",
      state,
      details: { manual: true },
      now,
    });
  }

  async function feedbackOf(built: Awaited<ReturnType<typeof handedIn>>) {
    const attempt = (await live.attemptById(db, built.attempt.id))!;
    return service.studentFeedback(db, await reload(db, built.evaluationId), attempt, now);
  }

  describe("pending cells on the student's feedback (F-RES-04)", () => {
    it("an exercise: the validated points and the pending count, never a grade before release", async () => {
      const built = await handedIn("exercise");
      const total = built.items.reduce((sum, i) => sum + i.item.points, 0);
      await grade(built, 0, built.items[0]!.item.points);
      // A proposal is not a grade: the cell stays pending.
      await grade(built, 1, 0, "proposed");

      const page = await feedbackOf(built);
      if (!page.available) throw new Error(`unavailable: ${page.reason}`);
      expect(page.grade).toBeNull();
      expect(page.points).toBe(built.items[0]!.item.points);
      expect(page.totalPoints).toBe(total);
      expect(page.pendingCount).toBe(2);
      expect(page.items.map((i) => i.points)).toEqual([built.items[0]!.item.points, null, null]);

      // The Grades page repeats exactly those points, and the same count.
      const [row] = evaluationRows(await live.studentGrades(db, built.studentId, now));
      expect(row).toMatchObject({
        status: "available",
        score: { points: built.items[0]!.item.points, totalPoints: total, grade: null, pendingCount: 2 },
      });

      // Every cell validated: still points only, the exercise is not released.
      await grade(built, 1, 0);
      await grade(built, 2, 0);
      const graded = await feedbackOf(built);
      if (!graded.available) throw new Error("unreachable");
      expect(graded.pendingCount).toBe(0);
      expect(graded.grade).toBeNull();
    });

    it("an exercise released with every cell validated carries its grade", async () => {
      const built = await handedIn("exercise");
      for (const [index, item] of built.items.entries()) await grade(built, index, item.item.points);
      const evaluation = await live.closeEvaluation(db, await reload(db, built.evaluationId), now);
      await service.releaseResults(db, evaluation, now);

      const page = await feedbackOf(built);
      if (!page.available) throw new Error("unreachable");
      expect(page.pendingCount).toBe(0);
      expect(page.grade).toBe(6);
    });

    it("an exam under a legacy immediate policy: nothing before the close", async () => {
      const built = await handedIn("exam");
      await grade(built, 0, built.items[0]!.item.points);

      expect(await feedbackOf(built)).toEqual({
        available: false,
        reason: "exam_open",
        evaluation: { id: built.evaluationId, title: expect.any(String) },
      });
      // The drill's key follows the same gate.
      expect(service.keyShownTo(await reload(db, built.evaluationId), "submitted")).toBe(false);
      const [row] = evaluationRows(await live.studentGrades(db, built.studentId, now));
      expect(row).toMatchObject({ status: "pending", score: null, feedbackAttemptId: null });

      // Closed: the policy applies — the validated points, no grade while pending.
      await live.closeEvaluation(db, await reload(db, built.evaluationId), now);
      const closed = await feedbackOf(built);
      if (!closed.available) throw new Error(`unavailable: ${closed.reason}`);
      expect(closed.pendingCount).toBe(2);
      expect(closed.grade).toBeNull();
      expect(closed.points).toBe(built.items[0]!.item.points);
      expect(service.keyShownTo(await reload(db, built.evaluationId), "submitted")).toBe(true);
    });
  });
});
