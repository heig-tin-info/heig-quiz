import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AutosaveRequest, AutosaveResponse } from "@quiz/contracts";

import { ApiError } from "../api";
import { fail, mockFetch, ok } from "../test/render";
import { Autosave } from "./autosave";
import { HandInRefused, UnsavedAnswer, useStateWrites } from "./writes";

/*
 * The writes that need every answer on the server first (2026-12-19): the
 * hand-in (F-LIVE-10) and a validation, which at a checkpoint locks every
 * question before it. The autosave is the real one, on a transport the test
 * answers by hand; the state writes go through a stubbed fetch.
 */

const ATTEMPT = "a1";
const BASE = `/app/api/attempts/${ATTEMPT}`;
const serverNow = "2026-09-20T10:00:01.000Z";
const accepted = (revision: number): AutosaveResponse => ({ revision, accepted: true, serverNow });
const closed410 = (reason: string) =>
  fail(410, { error: "attempt_closed", reason, deadlineAt: null, serverNow });
const pausedError = () =>
  new ApiError(410, { error: "attempt_closed", reason: "paused", deadlineAt: null, serverNow });

interface Sent {
  itemId: string;
  body: AutosaveRequest;
  resolve: (r: AutosaveResponse) => void;
  reject: (e: unknown) => void;
}

function setup(routes: Parameters<typeof mockFetch>[0] = {}) {
  const sent: Sent[] = [];
  const saver = new Autosave({
    send: (itemId, body) =>
      new Promise<AutosaveResponse>((resolve, reject) => {
        sent.push({ itemId, body, resolve, reject });
      }),
  });
  const { calls } = mockFetch({
    [`POST ${BASE}/submit`]: ok({ state: "submitted", submittedAt: serverNow, serverNow }),
    [`POST ${BASE}/answers/i3/done`]: ok({ done: true, nextItemId: null, serverNow }),
    ...routes,
  });
  const end = vi.fn();
  const pause = vi.fn();
  const refresh = vi.fn();
  const frozen: boolean[] = [];
  const dispatch = vi.fn();
  const { result } = renderHook(() =>
    useStateWrites({
      attemptId: ATTEMPT,
      preview: false,
      closed: false,
      saver,
      sample: () => {},
      dispatch,
      end,
      pause,
      refresh,
      freeze: (on) => frozen.push(on),
    }),
  );
  const posted = (path: string) => calls.some((c) => c.method === "POST" && c.url === `${BASE}/${path}`);
  return { saver, sent, writes: () => result.current, end, pause, frozen, dispatch, posted };
}

/** Runs `promise` to its end, swallowing its rejection into the return value. */
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved" as const,
    (error: unknown) => error,
  );

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the hand-in (F-LIVE-10)", () => {
  it("waits for a save in flight, and hands in once it is acknowledged", async () => {
    const { saver, sent, writes, end, frozen, posted } = setup();
    saver.change("i1", { text: "last" });
    const done = outcome(writes().submit());
    // The debounce is skipped: the answer leaves now, the hand-in waits.
    expect(sent).toHaveLength(1);
    expect(frozen).toEqual([true]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(posted("submit")).toBe(false);
    sent[0]!.resolve(accepted(1));
    await expect(done).resolves.toBe("resolved");
    expect(posted("submit")).toBe(true);
    expect(end).toHaveBeenCalledWith("submitted");
    expect(frozen).toEqual([true, false]);
  });

  it("sends a failed save again at once, and refuses when it fails again", async () => {
    const { saver, sent, writes, end, frozen, posted } = setup();
    saver.change("i1", { text: "last" });
    await vi.advanceTimersByTimeAsync(300);
    sent[0]!.reject(new TypeError("network"));
    await vi.advanceTimersByTimeAsync(0);
    const done = outcome(writes().submit());
    // Retried now, not after its backoff.
    expect(sent).toHaveLength(2);
    sent[1]!.reject(new TypeError("network"));
    const error = await done;
    expect(error).toBeInstanceOf(HandInRefused);
    expect((error as HandInRefused).reason).toBe("unsaved");
    expect(posted("submit")).toBe(false);
    expect(end).not.toHaveBeenCalled();
    // The questions take input again: the attempt stays open.
    expect(frozen).toEqual([true, false]);
    expect(saver.condition).toBe("open");
  });

  it("refuses after six seconds when a save hangs", async () => {
    const { saver, writes, posted } = setup();
    saver.change("i1", { text: "last" });
    const done = outcome(writes().submit());
    await vi.advanceTimersByTimeAsync(6_000);
    expect(((await done) as HandInRefused).reason).toBe("unsaved");
    expect(posted("submit")).toBe(false);
  });

  it("refuses with the pause as its reason while an answer waits for the resume (D17)", async () => {
    const { saver, sent, writes, posted, end } = setup();
    saver.change("i1", { text: "kept" });
    await vi.advanceTimersByTimeAsync(300);
    sent[0]!.reject(pausedError());
    await vi.advanceTimersByTimeAsync(0);
    const error = await outcome(writes().submit());
    expect((error as HandInRefused).reason).toBe("paused");
    // The pause is not lifted: nothing more left.
    expect(sent).toHaveLength(1);
    expect(posted("submit")).toBe(false);
    expect(end).not.toHaveBeenCalled();

    // After the resume, the answer goes and the hand-in passes.
    saver.resume();
    sent[1]!.resolve(accepted(1));
    await vi.advanceTimersByTimeAsync(0);
    await expect(outcome(writes().submit())).resolves.toBe("resolved");
    expect(posted("submit")).toBe(true);
  });

  it("is not held up by an answer the server refused for good", async () => {
    const { saver, sent, writes, posted } = setup();
    saver.change("i1", { text: "locked" });
    saver.change("i2", { text: "invalid" });
    await vi.advanceTimersByTimeAsync(300);
    sent[0]!.reject(new ApiError(409, { error: "item_locked" }));
    sent[1]!.reject(new ApiError(422, { error: "answer_invalid" }));
    await vi.advanceTimersByTimeAsync(0);
    await expect(outcome(writes().submit())).resolves.toBe("resolved");
    expect(posted("submit")).toBe(true);
  });

  it("ends the attempt with the 410's reason, not as handed in", async () => {
    const { writes, end, pause } = setup({ [`POST ${BASE}/submit`]: closed410("deadline") });
    const error = await outcome(writes().submit());
    expect(error).toBeInstanceOf(ApiError);
    expect(end).toHaveBeenCalledWith("deadline");
    expect(end).not.toHaveBeenCalledWith("submitted");
    expect(pause).not.toHaveBeenCalled();
  });

  it("pauses on a 410 paused, and hands nothing in", async () => {
    const { writes, end, pause } = setup({ [`POST ${BASE}/submit`]: closed410("paused") });
    await outcome(writes().submit());
    expect(pause).toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
  });
});

describe("a checkpoint's validation", () => {
  it("waits for an earlier question's save before it locks it", async () => {
    const { saver, sent, writes, posted, frozen, dispatch } = setup();
    // Question 1 was typed in and its save is still in flight.
    saver.change("i1", { text: "first" });
    await vi.advanceTimersByTimeAsync(300);
    const done = outcome(writes().markDone("i3", true));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(posted("answers/i3/done")).toBe(false);
    expect(frozen).toEqual([true]);
    sent[0]!.resolve(accepted(1));
    await expect(done).resolves.toBe("resolved");
    expect(posted("answers/i3/done")).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ type: "done", itemId: "i3", done: true });
    expect(frozen).toEqual([true, false]);
  });

  it("does not validate while an earlier question's save fails", async () => {
    const { saver, sent, writes, posted, frozen } = setup();
    saver.change("i1", { text: "first" });
    const done = outcome(writes().markDone("i3", true));
    sent[0]!.reject(new TypeError("network"));
    expect(await done).toBeInstanceOf(UnsavedAnswer);
    expect(posted("answers/i3/done")).toBe(false);
    expect(frozen).toEqual([true, false]);
  });
});
