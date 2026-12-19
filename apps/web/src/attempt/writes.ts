/**
 * The attempt's state writes beside the answers: validate, skip, flag, check
 * (ADR-124 §3), hand in. Each one is a single POST whose answer carries `serverNow` (fed to the
 * server clock), and none of them decides anything the server has not — a
 * `410` is how the client learns that the attempt is over or paused.
 */
import { useCallback } from "react";

import {
  ANSWER_COORDINATES,
  CheckRequest,
  CheckResponse,
  FlagBody,
  FlagResponse,
  MarkDoneBody,
  MarkDoneResponse,
  SkipBody,
  SkipResponse,
  SubmitBody,
  SubmitResponse,
  type AttemptClosed,
} from "@quiz/contracts";

import { ApiError, api, refusedWith } from "../api";
import type { Autosave, SaveOutcome } from "./autosave";
import type { PlayerAction } from "./playerReducer";

/**
 * A write that depends on the answer (a validation, a skip) was not sent:
 * the latest answer is not on the server yet — `unsaved` (the network, the
 * server), or `paused`, kept until the resume (D17). The player says so and
 * keeps the question open (issue #89).
 */
export class UnsavedAnswer extends Error {
  constructor(readonly reason: "unsaved" | "paused" = "unsaved") {
    super(`the latest answer is not saved yet: ${reason}`);
  }
}

/**
 * The hand-in was not sent (F-LIVE-10, 2026-12-19): an answer is not on the
 * server yet — `unsaved` (the network, the server), `paused` (kept until the
 * resume, D17) — or the attempt is over already (`closed`). The attempt
 * stays open in the first two cases, and the player says why.
 */
export class HandInRefused extends Error {
  constructor(readonly reason: Exclude<SaveOutcome, "saved">) {
    super(`not handed in: ${reason}`);
  }
}

export interface StateWrites {
  /** F-LIVE-08: validate — "Validate and continue", crossing a checkpoint. */
  markDone: (itemId: string, done: boolean) => Promise<void>;
  /** Issue #89: "I won't answer this question", or taking it back. */
  skip: (itemId: string, skipped: boolean) => Promise<void>;
  /** Issue #89: the review flag. */
  flag: (itemId: string, flagged: boolean) => Promise<void>;
  /**
   * ADR-124 §3: check a question of an exercise — its correction, and the
   * question locked for the rest of the attempt. `answer` is the one on
   * screen, which the check writes first.
   */
  check: (itemId: string, answer: unknown) => Promise<void>;
  submit: () => Promise<void>;
}

export function useStateWrites({
  attemptId,
  preview,
  closed,
  saver,
  sample,
  dispatch,
  end,
  pause,
  refresh,
  freeze,
}: {
  attemptId: string;
  /** The teacher's walk of their own quiz: nothing is written. */
  preview: boolean;
  /** The attempt stopped accepting writes. */
  closed: boolean;
  saver: Autosave;
  sample: (serverNow: string) => void;
  dispatch: (action: PlayerAction) => void;
  /** The attempt is over, for `reason`: read-only from now on. */
  end: (reason: AttemptClosed["reason"]) => void;
  /** The teacher paused (D17): writes are buffered until the resume. */
  pause: () => void;
  /** Reads the attempt again: the server knows something this client does not. */
  refresh: () => void;
  /** Turns the questions read-only (`true`) or back. */
  freeze: (on: boolean) => void;
}): StateWrites {
  const base = `/app/api/attempts/${attemptId}`;

  /**
   * A write that needs EVERY answer on the server first: the questions take
   * no input from the start of the wait until the write is answered, so a
   * keystroke between the two cannot be left behind.
   */
  const frozenWhile = useCallback(
    async <T,>(write: () => Promise<T>): Promise<T> => {
      freeze(true);
      try {
        return await write();
      } finally {
        freeze(false);
      }
    },
    [freeze],
  );

  /**
   * A `410` on one of the state writes below means what it means on the
   * autosave: a pause keeps the attempt (D17), the three other reasons end
   * it. The error is rethrown either way, so the button that asked can say
   * its write did not land.
   */
  const post = useCallback(
    async (path: string, body: unknown): Promise<unknown> => {
      try {
        return await api(`${base}/${path}`, { method: "POST", body: JSON.stringify(body) });
      } catch (error) {
        if (error instanceof ApiError && error.status === 410) {
          const reason = (error.body as AttemptClosed | null)?.reason;
          if (reason === "paused") pause();
          else end(reason ?? "deadline");
        }
        throw error;
      }
    },
    [base, end, pause],
  );

  const markDone = useCallback(
    async (itemId: string, done: boolean) => {
      if (closed || preview) {
        dispatch({ type: "done", itemId, done });
        return;
      }
      // Validation locks the question, and a checkpoint every question
      // before it: what the student typed last must be on the server before
      // they close — every pending answer, not this one only. If it is not (a
      // failed write still failing, a hung one) the questions stay open and
      // the caller says so, rather than locking an older answer for good.
      // Closed meanwhile, there is nothing to say: the end screen shows.
      const response = await frozenWhile(async () => {
        const saved = await saver.saveNow();
        if (saved === "closed") return null;
        if (saved !== "saved") throw new UnsavedAnswer(saved);
        return MarkDoneResponse.parse(
          await post(`answers/${itemId}/done`, MarkDoneBody.parse({ done })),
        );
      });
      if (response === null) return;
      sample(response.serverNow);
      dispatch({ type: "done", itemId, done: response.done });
    },
    [closed, preview, saver, frozenWhile, post, sample, dispatch],
  );

  const skip = useCallback(
    async (itemId: string, skipped: boolean) => {
      if (closed) return;
      if (preview) {
        dispatch({ type: "skip", itemId, skipped });
        return;
      }
      // The empty payload that made the question skippable must land BEFORE
      // the skip, or the server still sees the answer it held and refuses.
      if (!(await saver.settle(itemId))) throw new UnsavedAnswer();
      const response = SkipResponse.parse(
        await post(`answers/${itemId}/skip`, SkipBody.parse({ skipped })),
      );
      sample(response.serverNow);
      dispatch({ type: "skip", itemId, skipped: response.skipped });
    },
    [closed, preview, saver, post, sample, dispatch],
  );

  const flag = useCallback(
    async (itemId: string, flagged: boolean) => {
      if (closed) return;
      // Optimistic: a flag is a note to self, and a toggle that lags a round
      // trip behind the click reads as a missed click. Put back on failure.
      dispatch({ type: "flag", itemId, flagged });
      if (preview) return;
      try {
        const response = FlagResponse.parse(
          await post(`answers/${itemId}/flag`, FlagBody.parse({ flagged })),
        );
        sample(response.serverNow);
      } catch (error) {
        dispatch({ type: "flag", itemId, flagged: !flagged });
        throw error;
      }
    },
    [closed, preview, post, sample, dispatch],
  );

  const check = useCallback(
    async (itemId: string, answer: unknown) => {
      if (closed || preview) return;
      // What is checked is what the student last wrote: it must be on the
      // server first, or a pending autosave would land on a locked question.
      if (!(await saver.settle(itemId))) throw new UnsavedAnswer();
      const revision = saver.revisionOf(itemId) + 1;
      let response: CheckResponse;
      try {
        response = CheckResponse.parse(
          await post(
            `answers/${itemId}/check`,
            CheckRequest.parse({
              payload: answer,
              revision,
              clientTs: new Date().toISOString(),
              coordinates: ANSWER_COORDINATES,
            }),
          ),
        );
      } catch (error) {
        // Checked already (another tab): the attempt holds its correction.
        if (refusedWith(error, "item_checked")) refresh();
        throw error;
      }
      sample(response.serverNow);
      saver.seed(itemId, response.revision);
      // A stale revision is not an error: the server checked what it holds,
      // and the screen shows it. The autosave's rule that a newer local edit
      // wins cannot apply here: the check LOCKED the question on the
      // server's payload and its correction is of that payload, so no later
      // write can win. An edit typed during the check is refused
      // `item_checked` and dropped by the autosave.
      if (!response.accepted && response.payload !== undefined) {
        dispatch({ type: "adopt", itemId, payload: response.payload });
      }
      dispatch({ type: "check", itemId, correction: response.correction });
    },
    [closed, preview, saver, post, sample, dispatch, refresh],
  );

  // F-LIVE-10: the hand-in waits for every pending answer, and is not sent
  // while one is unconfirmed — a payload waiting for its retry would be
  // refused `attempt_closed` once the attempt is handed in. A payload the
  // server refused for good (`autosave.ts`) holds nothing up.
  const submit = useCallback(async () => {
    if (!preview) {
      const response = await frozenWhile(async () => {
        const saved = await saver.saveNow();
        if (saved !== "saved") throw new HandInRefused(saved);
        return SubmitResponse.parse(await post("submit", SubmitBody.parse({ confirm: true })));
      });
      sample(response.serverNow);
    }
    end("submitted");
  }, [preview, frozenWhile, saver, post, sample, end]);

  return { markDone, skip, flag, check, submit };
}
