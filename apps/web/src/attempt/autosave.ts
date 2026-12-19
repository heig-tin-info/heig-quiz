/**
 * The student's autosave, exactly as PLAN-MVP §4.7 specifies its client half.
 *
 * It is a plain class and not a hook on purpose: the rules below are the part
 * worth testing, and a test that has to mount a component to check a backoff
 * is testing React. `useAttempt.ts` is the thin React wrapper around it.
 *
 * The rules, in the order the plan states them:
 *   - 300 ms debounce per item, so a keystroke is not a request;
 *   - at most ONE in-flight request per item; the next one waits, and it
 *     leaves with the LATEST payload, never with the one it was queued with;
 *   - `revision` is a client-local counter that only ever grows — it is what
 *     makes the server's `WHERE answers.revision < EXCLUDED.revision` a
 *     last-writer-wins rule instead of a race;
 *   - a network failure backs off exponentially, capped at 5 s, and the badge
 *     turns `offline` after 3 s without an acknowledgement; the unacked
 *     payloads stay in memory and are replayed on reconnect (N-RES-02);
 *   - `accepted: false` means the server holds something newer: the client
 *     ADOPTS the payload and the revision it was handed, unless the student
 *     typed again since that write left — the newer local edit then wins
 *     (2026-12-19): it leaves at a revision above the server's;
 *   - a request that has not answered after 10 s is aborted and counts as a
 *     network failure, so a hung write is sent again like any other;
 *   - a refusal the server will repeat whatever the timing (a closed list,
 *     {@link REFUSED}) is never retried;
 *   - a `410` stops every write for the attempt. Its `paused` reason is the
 *     one recoverable case (decision D17): the payloads are kept and sent
 *     again when the evaluation resumes.
 *   - `stop(false)` only SUSPENDS the writes and `start()` brings them back;
 *     `stop()` is final and nothing reopens it. React's StrictMode mounts,
 *     unmounts and mounts again while keeping the refs, so a non-final stop
 *     that could not be undone left the player silent for the whole session
 *     while the badge still read "saved".
 *
 * Every response carries `serverNow`, and every one of them is fed to the
 * server clock: the countdown a student watches is corrected by the very
 * requests their own typing generates.
 */
import type { AttemptClosed, AutosaveRequest, AutosaveResponse } from "@quiz/contracts";
import { ANSWER_COORDINATES } from "@quiz/contracts";

import { ApiError, refusalCodeOf } from "../api";
import type { SyncState } from "../ui";

export type { SyncState };

const DEBOUNCE_MS = 300;
const OFFLINE_AFTER_MS = 3_000;
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 5_000;
/**
 * How long one autosave request may hang before it is aborted and handled as
 * a network failure. Twice the backoff cap, so a slow phone network still
 * carries a large answer (a code file); short enough that a hand-in refused
 * because of a hung write finds that write failed, and sendable again, when
 * the student tries a few seconds later. Without it, an in-flight item is
 * never sent again and would hold up every hand-in until the deadline.
 */
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * How long {@link Autosave.saveNow} waits for the pending answers: two
 * autosave backoffs, and short enough that a hung request never reads as a
 * dead button (issue #125). Home and the hand-in share it.
 */
const SAVE_NOW_BOUND_MS = 6_000;

/**
 * The refusals the server would repeat whatever the timing, never retried. A
 * closed list on purpose: any other refusal (401, 403, 5xx, the network) may
 * pass on the next try.
 *   - `discarded`: the item takes no write any more (a crossed checkpoint, a
 *     checked question, one carried over by a partial retake). The payload
 *     is dropped and the player reads the attempt again to show what the
 *     server holds.
 *   - `rejected`: the payload itself is refused. It stays on screen,
 *     `unsaved`, until the next edit of the question; nothing is read again.
 */
type Refusal = "discarded" | "rejected";
const REFUSED: Readonly<Record<string, Refusal>> = {
  item_locked: "discarded",
  item_checked: "discarded",
  item_acquired: "discarded",
  answer_invalid: "rejected",
};

/** Why the pending answers are not all on the server, or that they are. */
export type SaveOutcome = "saved" | "unsaved" | "paused" | "closed";

/**
 * Posts one autosave. Rejecting with a `410` ApiError closes the attempt.
 * `signal` aborts a request that hangs: the transport hands it to `fetch`.
 */
type AutosaveTransport = (
  itemId: string,
  body: AutosaveRequest,
  signal: AbortSignal,
) => Promise<AutosaveResponse>;

interface AutosaveHooks {
  /** The sync badge. Called only when the state actually changes. */
  onState?: (state: SyncState) => void;
  /**
   * `accepted: false` with nothing newer typed since: the server's payload
   * wins and the UI must show it.
   */
  onAdopt?: (itemId: string, payload: unknown, revision: number) => void;
  /**
   * The server will never take this item's answer (a `discarded` refusal): the
   * pending payload is dropped, and the UI reads the attempt again.
   */
  onDiscarded?: (itemId: string) => void;
  /** Every response's `serverNow`, with the round trip that carried it. */
  onServerNow?: (serverNow: string, rttMs: number) => void;
  /** A `410`. `paused` is recoverable, the three others are final. */
  onClosed?: (info: AttemptClosed | null) => void;
}

export interface AutosaveOptions extends AutosaveHooks {
  send: AutosaveTransport;
  debounceMs?: number;
  offlineAfterMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  requestTimeoutMs?: number;
  /** Injectable for the tests; production reads the wall clock. */
  now?: () => number;
}

interface ItemState {
  /** Local monotonic counter; never resets for the life of the attempt. */
  revision: number;
  /** The payload waiting to be acknowledged, if any. */
  pending: unknown;
  hasPending: boolean;
  /** The revision `pending` carries. */
  pendingRevision: number;
  inFlight: boolean;
  debounce: ReturnType<typeof setTimeout> | null;
  retry: ReturnType<typeof setTimeout> | null;
  /** Consecutive failures, for the backoff. */
  failures: number;
  /** The server refused the latest payload for good ({@link REFUSED}), until the next edit. */
  refused: Refusal | null;
}

const newItem = (revision: number): ItemState => ({
  revision,
  pending: null,
  hasPending: false,
  pendingRevision: revision,
  inFlight: false,
  debounce: null,
  retry: null,
  failures: 0,
  refused: null,
});

/** `410` is the one status that means "stop", whatever else went wrong. */
function closedBody(error: unknown): { closed: boolean; info: AttemptClosed | null } {
  if (!(error instanceof ApiError) || error.status !== 410) return { closed: false, info: null };
  const body = error.body as AttemptClosed | null;
  return { closed: true, info: body && body.error === "attempt_closed" ? body : null };
}

export class Autosave {
  private readonly items = new Map<string, ItemState>();
  private readonly options: AutosaveOptions;
  private readonly debounceMs: number;
  private readonly offlineAfterMs: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly requestTimeoutMs: number;
  private readonly now: () => number;
  private state: SyncState = "saved";
  private offline = false;
  private offlineTimer: ReturnType<typeof setTimeout> | null = null;
  /** True between a `410 paused` and the next `resume()` (decision D17). */
  private paused = false;
  /** Writes are suspended. Reversible by `start()` unless `final` is set. */
  private stopped = false;
  /** The attempt is over for good: no `start()` ever undoes this. */
  private final = false;
  /** {@link settle} callers, per item, released once the item is quiet. */
  private readonly waiters = new Map<string, ((saved: boolean) => void)[]>();

  constructor(options: AutosaveOptions) {
    this.options = options;
    this.debounceMs = options.debounceMs ?? DEBOUNCE_MS;
    this.offlineAfterMs = options.offlineAfterMs ?? OFFLINE_AFTER_MS;
    this.backoffBaseMs = options.backoffBaseMs ?? BACKOFF_BASE_MS;
    this.backoffMaxMs = options.backoffMaxMs ?? BACKOFF_MAX_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    this.now = options.now ?? (() => Date.now());
  }

  /** The state the badge shows. */
  get syncState(): SyncState {
    return this.state;
  }

  /** True while at least one payload has not been acknowledged. */
  get dirty(): boolean {
    for (const item of this.items.values()) if (item.hasPending || item.inFlight) return true;
    return false;
  }

  /** Items holding an unacknowledged payload, for the tests and the reporter. */
  get unsaved(): string[] {
    return [...this.items.entries()].filter(([, i]) => i.hasPending).map(([id]) => id);
  }

  /**
   * Adopts the revision `GET /attempts/:id` reported, so the local counter
   * starts ABOVE what the database holds. Without this a reload would send
   * revision 1 for an answer the server already stored at 4, and every write
   * of the resumed attempt would be refused as stale.
   */
  seed(itemId: string, revision: number): void {
    const item = this.items.get(itemId);
    if (item) item.revision = Math.max(item.revision, revision);
    else this.items.set(itemId, newItem(revision));
  }

  revisionOf(itemId: string): number {
    return this.items.get(itemId)?.revision ?? 0;
  }

  /**
   * Whether the answer on screen is newer than the one the server holds at
   * `revision`: typed since, not acknowledged, and not dropped by a refusal
   * (a `discarded` refusal). A refetch keeps such an answer on screen.
   */
  isAhead(itemId: string, revision: number): boolean {
    const item = this.items.get(itemId);
    return item !== undefined && item.refused !== "discarded" && item.revision > revision;
  }

  /** One change of one item's answer: bumps the revision and debounces. */
  change(itemId: string, payload: unknown): void {
    if (this.final) return;
    const item = this.items.get(itemId) ?? newItem(0);
    this.items.set(itemId, item);
    item.revision += 1;
    item.pending = payload;
    item.pendingRevision = item.revision;
    item.hasPending = true;
    item.refused = null;
    if (item.debounce !== null) clearTimeout(item.debounce);
    item.debounce = setTimeout(() => {
      item.debounce = null;
      this.flush(itemId);
    }, this.debounceMs);
    this.publish();
  }

  /**
   * Resolves `true` once this item has nothing left to send — its debounce
   * skipped, the latest payload acknowledged by the server — and `false` as
   * soon as sending it FAILED (the retry is still scheduled, so the newest
   * payload is not on the server yet), or the autosave stopped.
   *
   * What a write that DEPENDS on the answer waits for (issue #89): a
   * validation must lock the answer the student last typed, never an older
   * one, and "I won't answer" right after emptying a field must reach the
   * server after the empty payload. On `false` the caller does NOT proceed.
   * A payload the server refused for good (`refuse`) leaves nothing to
   * send: `true`. It never rejects.
   */
  settle(itemId: string): Promise<boolean> {
    const item = this.items.get(itemId);
    if (this.final) return Promise.resolve(false);
    if (!item || (!item.hasPending && !item.inFlight)) return Promise.resolve(true);
    if (item.debounce !== null) {
      clearTimeout(item.debounce);
      item.debounce = null;
      this.flush(itemId);
    }
    // Waiting out a backoff would leave the student staring at a button
    // that does nothing: a failure already known answers `false` at once.
    if (!item.inFlight && item.failures > 0) return Promise.resolve(false);
    return new Promise((resolve) => {
      const list = this.waiters.get(itemId) ?? [];
      list.push(resolve);
      this.waiters.set(itemId, list);
    });
  }

  /**
   * Where the writes stand: `closed` after a final stop (a `410`, a
   * submission), `paused` between a `410 paused` and the resume, `open`
   * otherwise. What the player's Home button reads to say WHY an answer is
   * not saved (issue #125) — a connection, a pause, or the end.
   */
  get condition(): "open" | "paused" | "closed" {
    return this.final ? "closed" : this.paused ? "paused" : "open";
  }

  /**
   * {@link settle} for every item at once: resolves `true` once nothing is
   * left to send, and `false` AS SOON AS one payload could not be sent — it
   * does not wait on the others, one of which may hang. What the player's
   * Home button waits for before leaving (issue #125): unmounting the player
   * drops this object, and a payload still in its debounce would go with it.
   * Stopped (for good or suspended) or paused, nothing leaves, so it answers
   * at once: `true` only when there is nothing to send. It never rejects;
   * the caller bounds the wait (a request may never answer).
   */
  settleAll(): Promise<boolean> {
    if (this.final || this.paused || this.stopped) return Promise.resolve(!this.dirty);
    const pending = [...this.items.entries()]
      .filter(([, item]) => item.hasPending || item.inFlight)
      .map(([itemId]) => this.settle(itemId));
    if (pending.length === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      let left = pending.length;
      for (const one of pending) {
        void one.then((saved) => {
          if (!saved) resolve(false);
          else if (--left === 0) resolve(true);
        });
      }
    });
  }

  /**
   * Sends now every payload whose last send FAILED and waits for its backoff,
   * without lifting a pause (D17) or resetting the backoff: what an action
   * that needs every answer on the server does before it waits for them.
   */
  private retryFailed(): void {
    if (this.final || this.stopped || this.paused) return;
    for (const [itemId, item] of this.items) {
      if (item.retry === null) continue;
      clearTimeout(item.retry);
      item.retry = null;
      this.flush(itemId);
    }
  }

  /**
   * Every pending answer to the server, now: the failed ones are sent again
   * at once ({@link retryFailed}), then {@link settleAll}, bounded by
   * {@link SAVE_NOW_BOUND_MS} since a request may never answer. `saved` once
   * the server holds them all; otherwise why not: `unsaved` (a failed or
   * hung write), `paused` (kept until the resume), `closed` (never). What
   * Home (issue #125), a validation and the hand-in wait for. Never rejects.
   */
  async saveNow(): Promise<SaveOutcome> {
    this.retryFailed();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const saved = await Promise.race([
      this.settleAll(),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), SAVE_NOW_BOUND_MS);
      }),
    ]);
    clearTimeout(timer);
    if (saved) return "saved";
    const condition = this.condition;
    return condition === "open" ? "unsaved" : condition;
  }

  /**
   * Sends everything pending at once: the reconnection path (N-RES-02) and
   * the resume after a pause (D17). Resets the backoff — the reason to retry
   * now is new information, not another tick of the same failure.
   */
  resume(): void {
    if (this.final || this.stopped) return;
    this.paused = false;
    for (const [itemId, item] of this.items) {
      item.failures = 0;
      if (item.retry !== null) {
        clearTimeout(item.retry);
        item.retry = null;
      }
      if (item.hasPending) this.flush(itemId);
    }
    this.publish();
  }

  /**
   * Stops the writes. `final` (the default) is the end of the attempt — a
   * `410`, a submission, a player that will never come back — and nothing
   * reopens it. `stop(false)` only suspends: the timers are cleared, the
   * pending payloads are kept, and `start()` sends them.
   */
  stop(final = true): void {
    for (const item of this.items.values()) {
      if (item.debounce !== null) clearTimeout(item.debounce);
      if (item.retry !== null) clearTimeout(item.retry);
      item.debounce = null;
      item.retry = null;
    }
    if (this.offlineTimer !== null) clearTimeout(this.offlineTimer);
    this.offlineTimer = null;
    this.stopped = true;
    for (const itemId of [...this.waiters.keys()]) this.release(itemId, false);
    if (final) {
      this.final = true;
      this.state = "closed";
      this.options.onState?.("closed");
    }
  }

  /**
   * Undoes a non-final `stop`, and flushes whatever was waiting. A final stop
   * stays final. This is what the player's mount effect calls: StrictMode
   * runs mount → cleanup → mount on the SAME instance, and without this the
   * second mount would type into an object that never sends again.
   */
  start(): void {
    if (this.final || !this.stopped) return;
    this.stopped = false;
    this.publish();
    for (const [itemId, item] of this.items) if (item.hasPending) this.flush(itemId);
  }

  // --- internals ----------------------------------------------------------

  private flush(itemId: string): void {
    const item = this.items.get(itemId);
    if (!item || this.stopped || this.paused) return;
    if (!item.hasPending || item.inFlight) return;
    const body: AutosaveRequest = {
      payload: item.pending,
      revision: item.pendingRevision,
      clientTs: new Date(this.now()).toISOString(),
      // ADR-097: the choices of the payload are the positions the view shows.
      coordinates: ANSWER_COORDINATES,
    };
    const sentRevision = item.pendingRevision;
    const startedAt = this.now();
    item.inFlight = true;
    this.armOfflineTimer();
    this.publish();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    this.options
      .send(itemId, body, controller.signal)
      .finally(() => clearTimeout(timeout))
      .then(
        (response) => this.acknowledged(itemId, sentRevision, response, startedAt),
        (error: unknown) => this.failed(itemId, sentRevision, error),
      );
  }

  private acknowledged(
    itemId: string,
    sentRevision: number,
    response: AutosaveResponse,
    startedAt: number,
  ): void {
    // A response that lands during a non-final stop is still recorded: the
    // request left, and leaving `inFlight` set would block the item for good.
    const item = this.items.get(itemId);
    if (!item || this.final) return;
    item.inFlight = false;
    item.failures = 0;
    this.options.onServerNow?.(response.serverNow, Math.max(0, this.now() - startedAt));
    // The server holds something newer (another tab). Last-writer-wins BY
    // REVISION: its payload wins, revision included — unless the student
    // typed again since this write left. That edit is on screen and leaves
    // next: it wins, at a revision above the server's (2026-12-19), so this
    // tab's screen and the server never part ways (the other tab shows its
    // own answer until its next write or refetch).
    if (!response.accepted && response.payload !== undefined) {
      if (item.hasPending && item.pendingRevision > sentRevision) {
        if (item.pendingRevision <= response.revision) {
          item.revision = response.revision + 1;
          item.pendingRevision = item.revision;
        }
      } else {
        item.revision = Math.max(item.revision, response.revision);
        this.options.onAdopt?.(itemId, response.payload, response.revision);
      }
    }
    // Anything typed while this request was in flight is still pending, and
    // leaves next with the LATEST payload rather than the queued one.
    if (item.pendingRevision <= sentRevision) item.hasPending = false;
    this.clearOfflineIfSettled();
    this.publish();
    if (item.hasPending) this.flush(itemId);
    if (!item.hasPending && !item.inFlight) this.release(itemId, true);
  }

  private release(itemId: string, saved: boolean): void {
    const list = this.waiters.get(itemId);
    if (!list) return;
    this.waiters.delete(itemId);
    for (const resolve of list) resolve(saved);
  }

  private failed(itemId: string, sentRevision: number, error: unknown): void {
    const item = this.items.get(itemId);
    if (!item || this.final) return;
    item.inFlight = false;
    const code = refusalCodeOf(error);
    const refusal = code === null ? undefined : REFUSED[code];
    if (refusal !== undefined) {
      this.refuse(itemId, item, sentRevision, refusal);
      return;
    }
    this.release(itemId, false);
    const { closed, info } = closedBody(error);
    if (closed) {
      // D17: a pause keeps everything and sends it again on `running`; the
      // three other reasons end the attempt.
      if (info?.reason === "paused") {
        this.paused = true;
        this.offline = true;
        this.publish();
      } else {
        this.stop();
      }
      this.options.onClosed?.(info);
      return;
    }
    // Suspended: the payload stays pending and `start()` is what replays it.
    if (this.stopped) return;
    item.failures += 1;
    const delay = Math.min(
      this.backoffMaxMs,
      this.backoffBaseMs * 2 ** (item.failures - 1),
    );
    if (item.retry !== null) clearTimeout(item.retry);
    item.retry = setTimeout(() => {
      item.retry = null;
      this.flush(itemId);
    }, delay);
    this.publish();
  }

  /**
   * A refusal the server would repeat: never retried, and it holds nothing
   * up — a waiter is released as saved, since there is nothing left to send.
   * `discarded`: the item takes no write any more, the payload goes.
   * `rejected`: the payload stays on screen, `unsaved`, unless the student
   * typed again since it left, which leaves next and may be valid.
   */
  private refuse(itemId: string, item: ItemState, sentRevision: number, refusal: Refusal): void {
    if (item.retry !== null) clearTimeout(item.retry);
    item.retry = null;
    item.failures = 0;
    if (refusal === "rejected" && item.pendingRevision > sentRevision) {
      this.flush(itemId);
      return;
    }
    item.hasPending = false;
    item.pending = null;
    item.refused = refusal;
    this.clearOfflineIfSettled();
    this.publish();
    this.release(itemId, true);
    if (refusal === "discarded") this.options.onDiscarded?.(itemId);
  }

  /** "offline" is 3 s without an acknowledgement, not "a request failed". */
  private armOfflineTimer(): void {
    if (this.offlineTimer !== null || this.offline) return;
    this.offlineTimer = setTimeout(() => {
      this.offlineTimer = null;
      if (this.dirty) {
        this.offline = true;
        this.publish();
      }
    }, this.offlineAfterMs);
  }

  private clearOfflineIfSettled(): void {
    if (this.dirty) return;
    this.offline = false;
    if (this.offlineTimer !== null) {
      clearTimeout(this.offlineTimer);
      this.offlineTimer = null;
    }
  }

  private publish(): void {
    const next: SyncState = this.final
      ? "closed"
      : this.offline
        ? "offline"
        : this.dirty
          ? "saving"
          : [...this.items.values()].some((item) => item.refused === "rejected")
            ? "unsaved"
            : "saved";
    if (next === this.state) return;
    this.state = next;
    this.options.onState?.(next);
  }
}
