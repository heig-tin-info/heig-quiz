import { act, render, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";

import { build } from "../build";
import { AUTOSAVE_DELAY_MS, useAutosave } from "./autosave";

/** A promise whose resolution the test controls, to hold a save in flight. */
function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAutosave", () => {
  // ADR-110: an unsaved draft keeps a stale tab on its build; leaving sends it.
  it("holds the tab until the draft is saved, and sends it on unmount", async () => {
    vi.useFakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const { rerender, unmount } = renderHook(({ v }) => useAutosave({ value: v, save }), {
      initialProps: { v: "a" },
    });
    expect(build.isHeld()).toBe(false);
    rerender({ v: "ab" });
    expect(build.isHeld()).toBe(true);
    await act(async () => unmount());
    expect(save).toHaveBeenCalledWith("ab");
    expect(build.isHeld()).toBe(false);
  });

  it("keeps its hold across the follow-up save, even once unmounted", async () => {
    vi.useFakeTimers();
    const first = deferred();
    const second = deferred();
    const save = vi
      .fn<(v: string) => Promise<void>>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const { rerender, unmount } = renderHook(({ v }) => useAutosave({ value: v, save }), {
      initialProps: { v: "a" },
    });
    rerender({ v: "ab" });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    rerender({ v: "abc" });
    unmount();
    // The first PUT lands; the second leaves without a gap in the hold.
    await act(async () => first.resolve());
    expect(save).toHaveBeenLastCalledWith("abc");
    expect(build.isHeld()).toBe(true);
    await act(async () => second.resolve());
    expect(build.isHeld()).toBe(false);
  });

  it("saves nothing until something changes", async () => {
    vi.useFakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const { result } = renderHook(() => useAutosave({ value: "a", save }));
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 4);
    });
    expect(save).not.toHaveBeenCalled();
    expect(result.current.state).toBe("saved");
  });

  it("saves nothing under StrictMode, whose effects run twice on mount", async () => {
    vi.useFakeTimers();
    const save = vi.fn((_: string) => Promise.resolve());
    // `render`, not `renderHook`'s wrapper: only a component under StrictMode has its effects run twice.
    let dirty: boolean | undefined;
    function Editor({ v }: { v: string }) {
      dirty = useAutosave({ value: v, save }).dirty;
      return null;
    }
    const { rerender } = render(
      <StrictMode>
        <Editor v="a" />
      </StrictMode>,
    );
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 4);
    });
    expect(save).not.toHaveBeenCalled();
    expect(dirty).toBe(false);
    rerender(
      <StrictMode>
        <Editor v="ab" />
      </StrictMode>,
    );
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(save.mock.calls).toEqual([["ab"]]);
  });

  it("takes the first value once enabled as the server's, not as an edit", async () => {
    vi.useFakeTimers();
    const save = vi.fn((_: string) => Promise.resolve());
    const { rerender } = renderHook(({ v, on }) => useAutosave({ value: v, save, enabled: on }), {
      initialProps: { v: "", on: false },
    });
    rerender({ v: "loaded", on: true });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 4);
    });
    expect(save).not.toHaveBeenCalled();
    rerender({ v: "edited", on: true });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(save.mock.calls).toEqual([["edited"]]);
  });

  it("drops what a failed save left pending once disabled: no hold, no save on unmount", async () => {
    vi.useFakeTimers();
    const save = vi.fn((_: string) => Promise.reject(new Error("closed")));
    const { rerender, result, unmount } = renderHook(({ v, on }) => useAutosave({ value: v, save, enabled: on }), {
      initialProps: { v: "a", on: true },
    });
    rerender({ v: "b", on: true });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(result.current.dirty).toBe(true);
    expect(build.isHeld()).toBe(true);
    // The draft can no longer be written (a survey closed: 410): the page disables the hook.
    rerender({ v: "b", on: false });
    expect(result.current.dirty).toBe(false);
    expect(result.current.state).toBe("saved");
    expect(build.isHeld()).toBe(false);
    await expect(result.current.flush()).resolves.toBe(true);
    await act(async () => unmount());
    expect(save).toHaveBeenCalledTimes(1);
    expect(build.isHeld()).toBe(false);
  });

  it("saves nothing when enabled again on the same value, then saves the next edit", async () => {
    vi.useFakeTimers();
    const save = vi.fn((_: string) => Promise.resolve());
    const { rerender } = renderHook(({ v, on }) => useAutosave({ value: v, save, enabled: on }), {
      initialProps: { v: "a", on: true },
    });
    rerender({ v: "a", on: false });
    rerender({ v: "a", on: true });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 4);
    });
    expect(save).not.toHaveBeenCalled();
    rerender({ v: "ab", on: true });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(save.mock.calls).toEqual([["ab"]]);
  });

  it("keeps a waiting save's delay when the delay changes", async () => {
    vi.useFakeTimers();
    const save = vi.fn((_: string) => Promise.resolve());
    const { rerender } = renderHook(({ v, delay }) => useAutosave({ value: v, save, delay }), {
      initialProps: { v: "a", delay: AUTOSAVE_DELAY_MS },
    });
    rerender({ v: "ab", delay: AUTOSAVE_DELAY_MS });
    rerender({ v: "ab", delay: AUTOSAVE_DELAY_MS * 2 });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(save.mock.calls).toEqual([["ab"]]);
  });

  it("debounces: three keystrokes, one request, the last value", async () => {
    vi.useFakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const { rerender, result } = renderHook(({ v }) => useAutosave({ value: v, save }), {
      initialProps: { v: "a" },
    });
    rerender({ v: "ab" });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    rerender({ v: "abc" });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    rerender({ v: "abcd" });
    expect(save).not.toHaveBeenCalled();
    expect(result.current.state).toBe("saving");
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("abcd");
    expect(result.current.state).toBe("saved");
    expect(result.current.dirty).toBe(false);
  });

  it("keeps one request in flight and sends the latest value afterwards", async () => {
    vi.useFakeTimers();
    const first = deferred();
    const save = vi
      .fn<(v: string) => Promise<void>>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementation(() => Promise.resolve());
    const { rerender } = renderHook(({ v }) => useAutosave({ value: v, save }), {
      initialProps: { v: "a" },
    });
    rerender({ v: "b" });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(save).toHaveBeenCalledTimes(1);

    // Two more edits while the first save is still on the wire.
    rerender({ v: "c" });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    rerender({ v: "d" });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve();
      await first.promise;
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("d");
  });

  it("does not save a value adopted from the server, and still saves the next edit", async () => {
    vi.useFakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const { rerender, result } = renderHook(({ v }) => useAutosave({ value: v, save }), {
      initialProps: { v: { text: "a" } },
    });
    const fromServer = { text: "published" };
    result.current.adopt(fromServer);
    rerender({ v: fromServer });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 4);
    });
    expect(save).not.toHaveBeenCalled();
    expect(result.current.dirty).toBe(false);
    expect(result.current.state).toBe("saved");

    rerender({ v: { text: "edited" } });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ text: "edited" });
  });

  it("Ctrl+S does not wait for the delay", async () => {
    vi.useFakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const { rerender, result } = renderHook(({ v }) => useAutosave({ value: v, save }), {
      initialProps: { v: "a" },
    });
    rerender({ v: "b" });
    await act(async () => {
      result.current.flush();
    });
    expect(save).toHaveBeenCalledWith("b");
    expect(result.current.state).toBe("saved");
  });

  it("reports offline on a failure and keeps the value dirty", async () => {
    vi.useFakeTimers();
    const save = vi
      .fn<(v: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue();
    const { rerender, result } = renderHook(({ v }) => useAutosave({ value: v, save }), {
      initialProps: { v: "a" },
    });
    rerender({ v: "b" });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(result.current.state).toBe("offline");
    expect(result.current.dirty).toBe(true);

    await act(async () => {
      result.current.flush();
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.state).toBe("saved");
  });

  it("flush resolves once the LATEST value is acknowledged, not the one in flight", async () => {
    vi.useFakeTimers();
    let release: () => void = () => undefined;
    const save = vi
      .fn<(v: string) => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
      .mockResolvedValue();
    const { rerender, result } = renderHook(({ v }) => useAutosave({ value: v, save }), {
      initialProps: { v: "a" },
    });
    rerender({ v: "b" });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    rerender({ v: "c" });
    let saved: boolean | undefined;
    await act(async () => {
      void result.current.flush().then((ok) => (saved = ok));
    });
    // "b" is still on the wire: "c" waits for it, and so does the caller.
    expect(saved).toBeUndefined();
    await act(async () => {
      release();
    });
    expect(save).toHaveBeenLastCalledWith("c");
    expect(saved).toBe(true);
  });

  it("flush resolves false when the save fails, and true when there is nothing to send", async () => {
    vi.useFakeTimers();
    const save = vi.fn<(v: string) => Promise<void>>().mockRejectedValue(new Error("offline"));
    const { rerender, result } = renderHook(({ v }) => useAutosave({ value: v, save }), {
      initialProps: { v: "a" },
    });
    await expect(result.current.flush()).resolves.toBe(true);
    rerender({ v: "b" });
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.flush();
    });
    expect(saved).toBe(false);
  });
});
