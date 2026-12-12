import { useCallback, useEffect, useRef, useState } from "react";

import { build, useHold } from "../build";
import type { SyncState } from "../ui";

/**
 * Draft autosave (F-QST-02): 500 ms after the last change, one request in
 * flight at a time, and a visible state.
 *
 * Two rules make it trustworthy rather than merely automatic:
 *
 * - **single flight**. While a `PUT /draft` is on the wire, further edits
 *   only mark the draft dirty; the next request leaves when the first comes
 *   back, carrying the LATEST value. Two overlapping saves would let the
 *   slower one land last and resurrect an older config.
 * - **a failure is not silence**. The badge turns `offline` and the value
 *   stays dirty, so the next change — or `Ctrl+S` — tries again.
 *
 * The hook owns no value: it watches one, which the editor holds.
 */
export const AUTOSAVE_DELAY_MS = 500;

export interface Autosave {
  /** What `SyncBadge` shows: saved / saving / offline. */
  state: SyncState;
  /**
   * `Ctrl+S`: sends what is pending now instead of waiting for the delay.
   * Resolves once the server has acknowledged the LATEST value — `true` —
   * or a save failed — `false`; never rejects. A caller that reads the draft
   * back from the server (the try routes) awaits it.
   *
   * A value dropped by disabling the hook is reported (`false`) only to the
   * flushes already waiting for it; a flush called afterwards finds nothing
   * pending and resolves `true`. Deliberately: a read-only reader's flush
   * (`QuestionEditor`'s `goTo`) must not be held by what it cannot write.
   */
  flush: () => Promise<boolean>;
  /** True while something is typed but not yet acknowledged. */
  dirty: boolean;
}

/** What the owner of the watched value gets on top of what the header shows. */
export interface AutosaveControl<T> extends Autosave {
  /**
   * "This value came FROM the server": call it with the very reference about
   * to be handed back as `value`, and that change is not saved. A draft the
   * server sent is already stored; writing it back is not an edit — it only
   * moves the draft's `updatedAt` past the publication and makes a question
   * published a second ago show "unpublished changes" (#72, #74).
   */
  adopt: (value: T) => void;
}

export function useAutosave<T>({
  value,
  save,
  delay = AUTOSAVE_DELAY_MS,
  enabled = true,
}: {
  /** The draft. A new reference means "the teacher changed something". */
  value: T;
  save: (value: T) => Promise<unknown>;
  delay?: number;
  /** False while the question is still loading, or read-only. */
  enabled?: boolean;
}): AutosaveControl<T> {
  const [state, setState] = useState<SyncState>("saved");
  const [dirty, setDirty] = useState(false);
  const latest = useRef(value);
  const pending = useRef(false);
  const inFlight = useRef(false);
  /** The `flush()` promises waiting for the chain of saves to settle. */
  const waiters = useRef<((saved: boolean) => void)[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(save);
  const delayRef = useRef(delay);
  // Refs, not dependencies: the effect below must fire on a value change and
  // on nothing else, or a new `save` closure or `delay` would clear the
  // debounce of a waiting save without arming it again.
  saveRef.current = save;
  delayRef.current = delay;
  latest.current = value;

  const settle = useCallback((saved: boolean) => {
    const settled = waiters.current;
    waiters.current = [];
    for (const resolve of settled) resolve(saved);
  }, []);

  /**
   * ADR-110: the chain of saves holds the tab from its first PUT until
   * nothing is pending or a save failed — across the follow-up PUT, which
   * `api`'s own hold leaves uncovered for a moment, and past an unmount.
   */
  const chain = useRef<(() => void) | null>(null);
  const endChain = useCallback(() => {
    chain.current?.();
    chain.current = null;
  }, []);

  const run = useCallback(() => {
    if (!pending.current || inFlight.current) return;
    pending.current = false;
    inFlight.current = true;
    chain.current ??= build.hold();
    setState("saving");
    void saveRef.current(latest.current).then(
      () => {
        inFlight.current = false;
        if (pending.current) run();
        else {
          endChain();
          setDirty(false);
          setState("saved");
          settle(true);
        }
      },
      () => {
        inFlight.current = false;
        // Still dirty: the value was never acknowledged, so the next edit or
        // Ctrl+S sends it again rather than losing it.
        pending.current = true;
        endChain();
        setState("offline");
        settle(false);
      },
    );
  }, [settle, endChain]);

  // The last value the server handed over (`adopt`): matched by reference.
  const adopted = useRef<{ value: T } | null>(null);
  const adopt = useCallback((next: T) => {
    adopted.current = { value: next };
  }, []);

  /** The last value seen while enabled; none while disabled. */
  const seen = useRef<{ value: T } | null>(null);
  useEffect(() => {
    if (!enabled) {
      // Nothing is watched while disabled: the values are placeholders, or
      // the draft can no longer be written (read-only, closed). What was
      // still pending is dropped, so that it neither holds the tab nor
      // leaves on unmount, and a `flush()` waiting for it hears it failed.
      seen.current = null;
      if (pending.current) {
        pending.current = false;
        setDirty(false);
        setState("saved");
        settle(false);
      }
      return;
    }
    // The first value seen once enabled is what the SERVER sent: saving it
    // back would write a draft nobody edited and show "saving" on a freshly
    // opened question. Compared by reference, not counted, so that an effect
    // run twice for the same value (StrictMode) is no edit either.
    if (seen.current === null || seen.current.value === value) {
      seen.current = { value };
      return;
    }
    seen.current = { value };
    if (adopted.current !== null && adopted.current.value === value) {
      adopted.current = null;
      return;
    }
    pending.current = true;
    setDirty(true);
    setState("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      run();
    }, delayRef.current);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [value, enabled, run, settle]);

  // Leaving the editor sends what the delay still held, which unmounting
  // used to drop; the chain of saves holds the tab from there (ADR-110).
  // While mounted, unsaved work holds it too: the delay, and a failed save.
  useEffect(
    () => () => {
      if (pending.current) run();
    },
    [run],
  );
  useHold(dirty);

  const flush = useCallback((): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!pending.current && !inFlight.current) return Promise.resolve(true);
    const settled = new Promise<boolean>((resolve) => waiters.current.push(resolve));
    run();
    return settled;
  }, [run]);

  return { state, flush, dirty, adopt };
}
