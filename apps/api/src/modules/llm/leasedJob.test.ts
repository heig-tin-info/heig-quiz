/**
 * The shell of a leased LLM job (`leasedJob.ts`), on a lease and an app
 * faked to what it reads: the steps it runs, the release it makes, and a
 * failed store logged by its code alone, never the model's text.
 */
import type { FastifyInstance } from "fastify";
import { describe, expect, it, vi } from "vitest";

import { fakeLlm } from "../../test/llm.js";
import { runLlmJob, sendLlmJob, type LlmJobSteps, type LlmLease } from "./leasedJob.js";
import { LlmError } from "./provider.js";

type Job = { lease: string };
const job: Job = { lease: "2026-12-12T10:00:00.000Z" };

function world(options: { held?: boolean; llm?: boolean; boss?: { send: () => Promise<unknown> } } = {}) {
  const released: (string | null)[] = [];
  const logged: unknown[] = [];
  const lease = {
    holds: () => Promise.resolve(options.held ?? true),
    release: (_db: unknown, _job: Job, failure: string | null) => {
      released.push(failure);
      return Promise.resolve();
    },
  } as unknown as LlmLease<Job, string>;
  const log = { error: (...args: unknown[]) => logged.push(args), warn: () => {} };
  const app = { db: {}, llm: options.llm === false ? null : fakeLlm(), log, boss: options.boss ?? null } as unknown as FastifyInstance;
  return { app, lease, released, logged };
}

const steps = (over: Partial<LlmJobSteps<"no_result", string, string, "stored">> = {}): LlmJobSteps<"no_result", string, string, "stored"> => ({
  what: "test job",
  subject: { row: "r1" },
  read: () => Promise.resolve({ request: "material" }),
  call: () => Promise.resolve("the model's text"),
  store: () => Promise.resolve({ kept: "stored" }),
  ...over,
});

describe("runLlmJob", () => {
  it("keeps a stored result without a release", async () => {
    const w = world();
    expect(await runLlmJob(w.app, w.lease, job, steps())).toBe("stored");
    expect(w.released).toEqual([]);
  });

  it("does nothing once the lease is no longer the job's", async () => {
    const w = world({ held: false });
    const read = vi.fn();
    expect(await runLlmJob(w.app, w.lease, job, steps({ read }))).toBe("dropped");
    expect(read).not.toHaveBeenCalled();
    expect(w.released).toEqual([]);
  });

  it("gives the lease back with llm_not_configured without a model, before reading", async () => {
    const w = world({ llm: false });
    const read = vi.fn();
    expect(await runLlmJob(w.app, w.lease, job, steps({ read }))).toBe("llm_not_configured");
    expect(read).not.toHaveBeenCalled();
    expect(w.released).toEqual(["llm_not_configured"]);
  });

  it("gives the lease back with no failure when the read finds nothing to do", async () => {
    const w = world();
    expect(await runLlmJob(w.app, w.lease, job, steps({ read: () => Promise.resolve("dropped") }))).toBe("dropped");
    expect(w.released).toEqual([null]);
  });

  it("records the read's own failure, and a read that throws as grader_error", async () => {
    const w = world();
    expect(await runLlmJob(w.app, w.lease, job, steps({ read: () => Promise.resolve({ failure: "no_result" }) }))).toBe("no_result");
    expect(await runLlmJob(w.app, w.lease, job, steps({ read: () => Promise.reject(new Error("gone")) }))).toBe("grader_error");
    expect(w.released).toEqual(["no_result", "grader_error"]);
  });

  it("maps the call's error through llmFailure", async () => {
    const w = world();
    const call = () => Promise.reject(new LlmError("budget_exhausted"));
    expect(await runLlmJob(w.app, w.lease, job, steps({ call }))).toBe("llm_budget");
    expect(w.released).toEqual(["llm_budget"]);
  });

  it("logs a store that throws by its code alone, never the statement's parameters", async () => {
    const w = world();
    const cause = Object.assign(new Error("insert failed"), { code: "23514" });
    const store = () => Promise.reject(Object.assign(new Error(`Failed query: update … params: the model's text`), { cause }));
    expect(await runLlmJob(w.app, w.lease, job, steps({ store }))).toBe("grader_error");
    expect(w.released).toEqual(["grader_error"]);
    expect(w.logged).toEqual([[{ row: "r1", code: "23514" }, "test job: the result could not be stored"]]);
    expect(JSON.stringify(w.logged)).not.toContain("model's text");
  });

  it("gives the lease back with no failure when the store drops the result", async () => {
    const w = world();
    expect(await runLlmJob(w.app, w.lease, job, steps({ store: () => Promise.resolve("dropped") }))).toBe("dropped");
    expect(w.released).toEqual([null]);
  });
});

describe("sendLlmJob", () => {
  it("runs the job here without a queue", async () => {
    const w = world();
    const run = vi.fn(() => Promise.resolve());
    await sendLlmJob(w.app, "q", job, w.lease, run);
    expect(run).toHaveBeenCalledOnce();
  });

  it("gives the lease back when the send fails", async () => {
    const w = world({ boss: { send: () => Promise.reject(new Error("queue down")) } });
    await expect(sendLlmJob(w.app, "q", job, w.lease, () => Promise.resolve())).rejects.toThrow("queue down");
    expect(w.released).toEqual([null]);
  });
});
