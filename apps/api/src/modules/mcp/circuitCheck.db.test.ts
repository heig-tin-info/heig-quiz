/**
 * The two tools an assistant checks a circuit reference with before it
 * publishes (ADR-156 §4–§5), over the REAL application: `preview_reference`
 * draws the stored draft's reference and lints the drawing,
 * `simulate_reference` tries it as its own answer on the runner and measures
 * the full output. The lint itself is `qt-circuit`'s (`lint.test.ts`). Both read the draft like the editor (another teacher
 * gets the 404 of a missing question), both need a `quiz` token, and
 * neither stores anything.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ApiTokenCreated, TokenScope } from "@quiz/contracts";
import type { RunnerOutcome, RunnerRequest } from "@quiz/core/server";

import { typstProbe } from "../../test/pdf.js";
import { testServer, type TestServer } from "../../test/http.js";

/** Whether this machine draws (CI always does: a missing Typst fails there, as in `test/pdf.ts`). */
const draws = typstProbe.available || Boolean(process.env["CI"]);

let server: TestServer;
let owner: { id: string; headers: Record<string, string> };
const tokens = {} as Record<"owner" | "reader" | "other", string>;
let rpcId = 0;

async function mint(headers: Record<string, string>, scope: TokenScope = "quiz") {
  const res = await server.app.inject({ method: "POST", url: "/app/api/me/tokens", headers, payload: { name: `check ${scope}`, scope } });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as ApiTokenCreated).token;
}

beforeAll(async () => {
  server = await testServer();
  owner = await server.signIn("teacher");
  tokens.owner = await mint(owner.headers);
  tokens.reader = await mint(owner.headers, "quiz:read");
  tokens.other = await mint((await server.signIn("teacher")).headers);
});
afterAll(() => server.close());

/** A tool's whole answer: its JSON text, and its image contents. */
async function call(name: string, args: Record<string, unknown>, token = tokens.owner) {
  const res = await server.app.inject({
    method: "POST",
    url: "/app/api/mcp",
    headers: { authorization: `Bearer ${token}` },
    payload: { jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } },
  });
  const { result } = res.json() as { result: { isError: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[] } };
  const [text, ...rest] = result.content;
  return { isError: result.isError, data: JSON.parse(text!.text!), images: rest };
}

async function ok(name: string, args: Record<string, unknown>, token = tokens.owner) {
  const answer = await call(name, args, token);
  expect(answer.isError, `${name}: ${JSON.stringify(answer.data)}`).toBe(false);
  return answer;
}

/** The guide's 5 kHz Sallen-Key low-pass, written by its connections, with one AC sweep. */
const sallenKey = {
  configVersion: 1,
  prompt: "Dessinez un filtre de Sallen-Key passe-bas d'ordre deux, de fréquence de coupure $5\\,\\text{kHz}$.",
  palette: { kinds: ["R", "C", "OPAMP", "GND"], maxComponents: 8 },
  stimuli: [
    {
      name: "Bode",
      source: { kind: "dc", volts: 0 },
      load: { kind: "open" },
      analysis: { kind: "ac", fStartHz: 10, fStopHz: 1_000_000, pointsPerDecade: 20 },
    },
  ],
  grading: { mode: "simulation" },
  reference: {
    components: [
      { name: "R1", kind: "R", x: 160, y: 100, value: "3.183k" },
      { name: "R2", kind: "R", x: 300, y: 100, value: "3.183k" },
      { name: "C1", kind: "C", x: 400, y: 40, value: "10n" },
      { name: "C2", kind: "C", x: 360, y: 200, orientation: "down", value: "10n" },
      { name: "U1", kind: "OPAMP", x: 480, y: 120, orientation: "flip" },
      { name: "RA", kind: "R", x: 440, y: 300, orientation: "down", value: "10k" },
      { name: "RB", kind: "R", x: 520, y: 220, value: "5.858k" },
    ],
    connections: [
      ["in-", "out-", "C2.2", "RA.2"],
      ["in+", "R1.1"],
      ["R1.2", "R2.1", "C1.1"],
      ["R2.2", "C2.1", "U1.+"],
      ["U1.-", "RA.1", "RB.1"],
      ["U1.out", "RB.2", "C1.2", "out+"],
    ],
  },
};

async function draftQuestion(config: unknown, internalName: string) {
  const pool = await ok("create_pool", { name: `Circuits ${internalName}` });
  const created = await ok("create_question", { poolId: pool.data.id, type: "circuit", internalName, config, publish: false });
  return created.data.questionId as string;
}

describe("preview_reference (ADR-156 §4)", () => {
  it("draws the stored draft's reference as a PNG beside its nets and an empty lint", async () => {
    const questionId = await draftQuestion(sallenKey, "Sallen-Key aperçu");
    const { data, images } = await ok("preview_reference", { questionId });
    expect(data.keyReport.lines).toContain("out: C1.2, U1.out, RB.2, out+");
    expect(data.keyReport.issues).toEqual([]);
    expect(data.lint).toEqual([]);
    if (draws) {
      expect(images).toHaveLength(1);
      expect(images[0]).toMatchObject({ type: "image", mimeType: "image/png" });
      expect(Buffer.from(images[0]!.data!, "base64").subarray(1, 4).toString("latin1")).toBe("PNG");
      expect(data.drawing).toBe("attached below as a PNG image");
    } else {
      expect(images).toEqual([]);
      expect(data.drawing).toMatch(/^none: this server cannot draw images/);
    }
    // Nothing is stored: no asset, no new version.
    const question = await ok("get_question", { questionId });
    expect(question.data.versions).toEqual([]);
  });

  it("refuses another teacher's question as missing, a reading token, and a type with no drawing", async () => {
    const questionId = await draftQuestion(sallenKey, "Sallen-Key d'un autre");
    const other = await call("preview_reference", { questionId }, tokens.other);
    expect(other).toMatchObject({ isError: true, data: { error: "refused", status: 404 } });
    const reader = await call("preview_reference", { questionId }, tokens.reader);
    expect(reader).toMatchObject({ isError: true, data: { error: "insufficient_scope", needed: "quiz" } });
    // The route itself: the owner's session reads it, another teacher's does not.
    const route = `/app/api/questions/${questionId}/draft/preview`;
    expect((await server.app.inject({ method: "GET", url: route, headers: owner.headers })).statusCode).toBe(200);
    const stranger = await server.signIn("teacher");
    expect((await server.app.inject({ method: "GET", url: route, headers: stranger.headers })).statusCode).toBe(404);
    const pool = await ok("create_pool", { name: "QCM" });
    const mcq = await ok("create_question", {
      poolId: pool.data.id,
      type: "mcq",
      internalName: "Sans schéma",
      config: { configVersion: 1, prompt: "Deux plus deux ?", choices: [{ text: "4", correct: true }, { text: "5", correct: false }] },
      publish: false,
    });
    expect(await call("preview_reference", { questionId: mcq.data.questionId })).toMatchObject({
      isError: true,
      data: { error: "This question's type has no drawing to preview; only a circuit question has one." },
    });
  });
});

/** ngspice's AC table of a 5 kHz Butterworth low-pass, as the AC control block prints it. */
function butterworthTable(fc: number): string {
  const rows: string[] = [];
  for (let i = 0; i <= 100; i += 1) {
    const f = 10 * 10 ** (i / 20);
    const x = f / fc;
    const magnitude = 1 / Math.hypot(1 - x * x, Math.SQRT2 * x);
    rows.push([f, magnitude, 0].map((v) => v.toExponential(8)).join("  "));
  }
  return ["", " frequency       vmag            vph            ", ...rows, ""].join("\n");
}

describe("simulate_reference (ADR-156 §5)", () => {
  it("says no simulator is there when the runner is the stub, and why nothing ran without a reference", async () => {
    const questionId = await draftQuestion(sallenKey, "Sallen-Key sans simulateur");
    expect(await call("simulate_reference", { questionId })).toMatchObject({
      isError: true,
      data: { error: expect.stringMatching(/^No simulator is available/), details: { reason: "not_configured" } },
    });
    // Graded in process, before the simulator: the grading's reason, in words.
    const empty = await draftQuestion({ ...sallenKey, grading: { mode: "manual" }, reference: null }, "Sans référence");
    const { data } = await ok("simulate_reference", { questionId: empty });
    expect(data).toMatchObject({ stimuli: [], note: "Nothing was simulated: the draft has no reference; fix it with update_question.", plots: "none" });
  });

  it("tries the reference as its own answer and measures the full sweep: −3 dB at 5 kHz, −40 dB per decade", async () => {
    const questionId = await draftQuestion(sallenKey, "Sallen-Key simulé");
    const app = server.app as unknown as { runner: unknown };
    const stub = app.runner;
    const requests: RunnerRequest[] = [];
    app.runner = {
      run: async (request: RunnerRequest): Promise<RunnerOutcome> => {
        requests.push(request);
        return {
          compile: { ok: true, stdout: "", stderr: "", ms: 0 },
          cases: request.cases.map(() => ({ exitCode: 0, stdout: butterworthTable(5000), stderr: "", ms: 5, timedOut: false, oom: false, truncated: false })),
        };
      },
      health: async () => ({ ok: true, languages: ["spice"], queued: 0, avgMs: 1 }),
    };
    try {
      const { data, images } = await ok("simulate_reference", { questionId });
      // The try runs the answer's deck and the reference's: the same circuit twice (ADR-156 §5).
      expect(requests).toHaveLength(1);
      expect(requests[0]!.cases.map((c) => c.name)).toEqual(["s0", "r0"]);
      expect(requests[0]!.priority).toBe("interactive");
      const [bode] = data.stimuli;
      expect(bode.name).toBe("Bode");
      expect(bode.lines[2]).toBe("slope over the first decade 0 dB/decade, over the last -40 dB/decade");
      expect(bode.lines[1]).toBe("no −3 dB point below it in the sweep; −3 dB above it at 4.99 kHz");
      expect(bode.values.highCutHz / 5000).toBeCloseTo(1, 2);
      expect(bode.values.highSlopeDbPerDecade).toBeCloseTo(-40, 0);
      if (draws) {
        expect(images).toHaveLength(1);
        expect(data.plots).toBe("attached below as PNG images, in this order: Bode");
      } else {
        expect(images).toEqual([]);
        expect(data.plots).toMatch(/^none: this server cannot draw images/);
      }
      // A reading token may not spend the runner's budget.
      expect(await call("simulate_reference", { questionId }, tokens.reader)).toMatchObject({ isError: true, data: { error: "insufficient_scope" } });
      expect(await call("simulate_reference", { questionId }, tokens.other)).toMatchObject({ isError: true, data: { status: 404 } });
      // The tries of a minute are the web app's Try tab's too: past them, retry later.
      let last = await call("simulate_reference", { questionId });
      for (let i = 0; i < 10 && !last.isError; i += 1) last = await call("simulate_reference", { questionId });
      expect(last).toMatchObject({ isError: true, data: { error: expect.stringMatching(/budget is spent.*retry in a minute/) } });
    } finally {
      app.runner = stub;
    }
  });
});
