/**
 * Everything the zen player needs, in one hook.
 *
 * It ties together the four things that must agree on a running attempt:
 *   - the state (`playerReducer`), restored from `GET /attempts/:id` so a
 *     reload brings back the answers AND the position (F-LIVE-06);
 *   - the autosave (`Autosave`), which owns every write and the sync badge;
 *   - the server clock, fed by every `serverNow` that comes back — the
 *     attempt view, each autosave response and the `clock` frame the stream
 *     sends every second on a running attempt (invariant 5);
 *   - the stream, which is how a deadline change, a pause and a closure
 *     reach a student who is typing (§4.8).
 *
 * The rest lives beside it, one concern per file: the state writes
 * (`writes.ts`), the run (`run.ts`), the journal and the position
 * (`signals.ts`).
 *
 * A checked question of an exercise whose verdict is still `pending`
 * (ADR-124 §3: a runner's verdict lands after the check) has the attempt
 * read again every few seconds, for a minute at most after the check (a
 * reload does not), the way the feedback page waits for the hand-in's grading.
 *
 * The clock is handed out, never ticked here: `clock` is the server's time
 * as a stable function, and the countdown that shows it re-reads it once a
 * second by itself. A hook that ticked would re-render the whole player —
 * the code editor, the circuit canvas — every second, for one number.
 *
 * Nothing here decides anything the server has not: a lock, a deadline and a
 * closure all come from the API. The client's job is to never offer what the
 * server would refuse, and to never lose what the student wrote.
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import type {
  AttemptClosed,
  AttemptOrLobby,
  AttemptView,
  AutosaveResponse,
  EvaluationState,
} from "@quiz/contracts";

import { api } from "../api";
import { endAttemptLocalState } from "./localState";
import { useEventStream } from "../realtime/useEventStream";
import { useServerClock } from "../realtime/useServerClock";
import { Autosave, type SaveOutcome, type SyncState } from "./autosave";
import {
  emptyPlayerState,
  playerReducer,
  type PlayerAction,
  type PlayerState,
} from "./playerReducer";
import { useAttemptRun, type RunFn } from "./run";
import { useDocumentVisible, useJournal, useOnlineResume, usePosition, type Report } from "./signals";
import { useStateWrites, type StateWrites } from "./writes";
import { attemptKey } from "../queryKeys";

export { HandInRefused, UnsavedAnswer } from "./writes";

/** Why the attempt stopped accepting writes. `null` while it is running. */
interface ClosedInfo {
  reason: AttemptClosed["reason"];
}

export interface UseAttempt extends StateWrites {
  state: PlayerState;
  view: AttemptView | null;
  query: UseQueryResult<AttemptOrLobby>;
  sync: SyncState;
  /**
   * The server's time as best the client knows it — a stable function, read
   * by the countdown on its own tick (`useNow`), never a ticking value.
   */
  clock: () => number;
  deadlineAt: number | null;
  /** Non-null once the attempt is over: the player turns read-only. */
  closed: ClosedInfo | null;
  /** The teacher pressed pause (decision D17): everything is buffered. */
  paused: boolean;
  /**
   * A validation or the hand-in waits for the answers to reach the server:
   * the questions take no input until it is answered, so no keystroke slips
   * in between the wait and the write.
   */
  frozen: boolean;
  dispatch: (action: PlayerAction) => void;
  /**
   * `answered`: the payload holds something (the type's `isAnswered`). The
   * caller knows the type; an answer takes back an "I won't answer".
   */
  setAnswer: (itemId: string, payload: unknown, answered?: boolean) => void;
  run: RunFn;
  /** F-EVAL-13: the journal. Never blocks, never surfaces an error. */
  report: Report;
  /**
   * Issue #125: sends every pending answer now (`Autosave.saveNow`, bounded).
   * `saved` once the server holds them all; otherwise why not — `unsaved` (a
   * failed or hung write: the network, the server), `paused` (the teacher
   * paused: kept until the resume), `closed` (the attempt ended: they never
   * will be). What leaving the player waits for; it never rejects.
   */
  flush: () => Promise<SaveOutcome>;
}

/** The re-reading of the attempt while a checked question awaits its verdict. */
const CHECK_POLL_MS = 3_000;
const CHECK_POLLS = 20;

const reasonOfState = (state: AttemptView["attempt"]["state"]): AttemptClosed["reason"] | null =>
  state === "submitted" ? "submitted" : state === "expired" ? "deadline" : null;

/** An evaluation in one of these states takes no more writes from anyone. */
const evaluationOver = (state: EvaluationState) => state === "closed" || state === "grading";

export function useAttempt(attemptId: string, initial?: AttemptView): UseAttempt {
  const [state, dispatch] = useReducer(playerReducer, emptyPlayerState);
  const [sync, setSync] = useState<SyncState>("saved");
  const [closed, setClosed] = useState<ClosedInfo | null>(null);
  const [paused, setPaused] = useState(false);
  // A ref beside the state: a keystroke in the render before the freeze
  // shows must not slip through either.
  const [frozen, setFrozen] = useState(false);
  const frozenRef = useRef(false);
  const freeze = useCallback((on: boolean) => {
    frozenRef.current = on;
    setFrozen(on);
  }, []);
  // The autosave outlives every render; its hook reads the latest callback.
  const discardedRef = useRef<(itemId: string) => void>(() => {});
  const [deadlineAt, setDeadlineAt] = useState<number | null>(null);
  const { sample, now: clock } = useServerClock();
  const autosave = useRef<Autosave | null>(null);
  const preview = initial?.attempt.preview === true;
  // ADR-122: a practice attempt lives on an exercise that is over; only its
  // own deadline, its hand-in or the server's 410 ends it.
  const practice = initial?.attempt.practice === true;
  const visible = useDocumentVisible();
  // Bumped on every reconnection of the stream: the position goes out again.
  const [reopened, setReopened] = useState(0);

  const query = useQuery<AttemptOrLobby>({
    queryKey: attemptKey(attemptId),
    queryFn: () => api<AttemptOrLobby>(`/app/api/attempts/${attemptId}`),
    ...(initial ? { initialData: { kind: "attempt", view: initial } } : {}),
    // The stream is the live channel; this is only the safety net of §6.5.
    refetchInterval: 60_000,
    staleTime: 5_000,
  });
  // The route answers the LOBBY while the evaluation has not started: an
  // attempt id never carries question content by itself (API finding C1).
  // There is nothing to play in that case, and the entry query of
  // `student/Attempt.tsx` is what puts the student back on the lobby screen.
  const view = query.data?.kind === "attempt" ? query.data.view : null;

  // --- The autosave, one per attempt ---------------------------------------
  if (autosave.current === null) {
    autosave.current = new Autosave({
      send: (itemId, body, signal) =>
        api<AutosaveResponse>(`/app/api/attempts/${attemptId}/answers/${itemId}`, {
          method: "PUT",
          body: JSON.stringify(body),
          signal,
        }),
      onState: setSync,
      onAdopt: (itemId, payload) => dispatch({ type: "adopt", itemId, payload }),
      // Locked, checked or acquired since: the screen shows what the server holds.
      onDiscarded: (itemId) => discardedRef.current(itemId),
      onServerNow: (iso, rttMs) => sample(iso, rttMs),
      onClosed: (info) => {
        if (info?.reason === "paused") {
          setPaused(true);
          return;
        }
        setClosed({ reason: info?.reason ?? "deadline" });
        if (info?.deadlineAt) setDeadlineAt(Date.parse(info.deadlineAt));
      },
    });
  }
  const saver = autosave.current;
  // `start()` on every mount, a NON-final stop on every unmount. StrictMode
  // runs mount → cleanup → mount while keeping the ref, so a stop that could
  // not be undone silenced the autosave for the whole session (the badge kept
  // saying "saved" and no `PUT …/answers/:itemId` ever left the browser).
  useEffect(() => {
    saver.start();
    return () => saver.stop(false);
  }, [saver]);

  /** The attempt is over: read-only, and the autosave stops for good. */
  const end = useCallback(
    (reason: AttemptClosed["reason"]) => {
      setClosed({ reason });
      saver.stop();
    },
    [saver],
  );
  const pause = useCallback(() => setPaused(true), []);

  // ADR-090: the notepad goes with the attempt, at every end seen here —
  // submitted, deadline, evaluation closed — however it was learnt; and
  // what the documents panel kept of the attempt with it (ADR-144 §7).
  useEffect(() => {
    if (closed === null) return;
    endAttemptLocalState(attemptId);
  }, [closed, attemptId]);

  // --- Adopting a fresh view ----------------------------------------------
  useEffect(() => {
    if (!view) return;
    // Read before `seed` raises the local revisions to the view's: an item
    // still above it holds keystrokes the server has not acknowledged (and
    // has not dropped for good: the view's answer then wins).
    const unsaved = new Set(
      view.items.filter((item) => saver.isAhead(item.id, item.revision)).map((item) => item.id),
    );
    dispatch({ type: "load", view, unsaved });
    for (const item of view.items) saver.seed(item.id, item.revision);
    sample(view.attempt.serverNow);
    setDeadlineAt(view.attempt.deadlineAt === null ? null : Date.parse(view.attempt.deadlineAt));
    setPaused(view.evaluation.state === "paused");
    const reason = reasonOfState(view.attempt.state);
    if (reason !== null) end(reason);
    else if (!practice && evaluationOver(view.evaluation.state)) end("evaluation_closed");
  }, [view, saver, sample, end, practice]);

  const report = useJournal(attemptId, preview);

  // --- The stream ----------------------------------------------------------
  useEventStream({
    enabled: !preview,
    watch: `attempt:${attemptId}`,
    onEvent: (event) => {
      switch (event.type) {
        case "clock":
        case "snapshot":
          // A snapshot is metadata only: arriving while the student types,
          // it must not replace what they typed. The answers come back on a
          // reload.
          sample(event.serverNow);
          break;
        case "attempt.deadline":
          sample(event.serverNow);
          setDeadlineAt(event.deadlineAt === null ? null : Date.parse(event.deadlineAt));
          break;
        case "attempt.closed":
          sample(event.serverNow);
          end(
            event.closedBy === "student"
              ? "submitted"
              : event.closedBy === "teacher"
                ? "evaluation_closed"
                : "deadline",
          );
          break;
        case "evaluation.state":
          sample(event.serverNow);
          if (event.state === "paused") {
            setPaused(true);
          } else if (event.state === "running") {
            setPaused(false);
            // D17: what was buffered during the pause goes out now.
            saver.resume();
            // ADR-144 §7: the view read during the pause lists no documents;
            // the resume gives them back at once, not at the next poll.
            void query.refetch();
          } else if (!practice && evaluationOver(event.state)) {
            end("evaluation_closed");
          }
          break;
        default:
          // The page's one connection carries every frame of the grammar
          // (hints, runner results, lobby counts…); none is the player's.
          break;
      }
    },
    // Not on the first open: only a connection that was lost and came back
    // has answers to replay and a reconnection to journal (F-EVAL-13).
    onReopen: () => {
      report({ kind: "reconnect" });
      setReopened((n) => n + 1);
      saver.resume();
      void query.refetch();
    },
  });

  useOnlineResume(saver, preview);
  usePosition(attemptId, state.items[state.index]?.id ?? null, {
    live: !preview && closed === null && !paused,
    visible,
    resend: reopened,
  });

  const setAnswer = useCallback(
    (itemId: string, payload: unknown, answered?: boolean) => {
      if (closed !== null || frozenRef.current) return;
      dispatch({ type: "answer", itemId, payload, ...(answered === undefined ? {} : { answered }) });
      if (!preview) saver.change(itemId, payload);
    },
    [closed, saver, preview],
  );

  const { refetch } = query;
  // Never cancels a read under way: on a slow network the polls below would
  // otherwise restart one another and none would land.
  const refresh = useCallback(() => void refetch({ cancelRefetch: false }), [refetch]);
  // A dropped answer gives way to the server's: the view held now at once,
  // then the attempt read again. The refetch alone may change nothing: an
  // unchanged view is the same object, and the screen would keep the
  // dropped text.
  const discarded = useCallback(
    (itemId: string) => {
      const held = view?.items.find((item) => item.id === itemId);
      if (held) dispatch({ type: "adopt", itemId, payload: held.answer });
      refresh();
    },
    [view, refresh],
  );
  useEffect(() => {
    discardedRef.current = discarded;
  }, [discarded]);
  const {
    markDone,
    skip,
    flag,
    check: checkWrite,
    submit,
  } = useStateWrites({
    attemptId,
    preview,
    closed: closed !== null,
    saver,
    sample,
    dispatch,
    end,
    pause,
    refresh,
    freeze,
  });

  // ADR-124 §3: a verdict to come is read again, a bounded number of times
  // after the last check; a reload does not poll (the 60 s safety net reads it).
  const [polls, setPolls] = useState(0);
  const check = useCallback(
    async (itemId: string, answer: unknown) => {
      await checkWrite(itemId, answer);
      setPolls(CHECK_POLLS);
    },
    [checkWrite],
  );
  const awaiting = state.items.some((item) => item.checked && item.correction?.verdict === "pending");
  useEffect(() => {
    if (!awaiting || closed !== null || preview || polls <= 0) return;
    const timer = setTimeout(() => {
      setPolls((n) => n - 1);
      refresh();
    }, CHECK_POLL_MS);
    return () => clearTimeout(timer);
  }, [awaiting, closed, preview, polls, refresh]);
  const run = useAttemptRun(attemptId);

  const flush = useCallback(() => saver.saveNow(), [saver]);

  return useMemo(
    () => ({
      state,
      view,
      query,
      sync,
      clock,
      deadlineAt,
      closed,
      paused,
      frozen,
      dispatch,
      setAnswer,
      markDone,
      skip,
      flag,
      check,
      submit,
      run,
      report,
      flush,
    }),
    [
      state,
      view,
      query,
      sync,
      clock,
      deadlineAt,
      closed,
      paused,
      frozen,
      setAnswer,
      markDone,
      skip,
      flag,
      check,
      submit,
      run,
      report,
      flush,
    ],
  );
}
