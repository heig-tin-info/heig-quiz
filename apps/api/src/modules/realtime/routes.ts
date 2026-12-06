/**
 * THE Server-Sent Events stream (ADR-005, PLAN-MVP §4.8).
 *
 * ONE handler, mounted at `/app/api/events` — the path the plan names and the
 * one every client opens; it accepts `?watch=evaluation:<id>` /
 * `?watch=attempt:<id>`.
 *
 * Wire grammar, chosen so both clients read the same stream:
 *   - a HINT goes out as an UNNAMED frame (`data: {…}`), which is what
 *     `EventSource.onmessage` receives — the inherited client reacts to it
 *     exactly as before;
 *   - every typed live event goes out as a NAMED frame (`event: clock`,
 *     `event: dashboard.cell`, …), which an old client ignores and a new one
 *     subscribes to by name.
 *
 * Authorisation is loaded, never checked afterwards (invariant 6): the topic
 * set is computed once at connection time, and `dashboard.*` is dropped for a
 * student connection even when it watches the same `evaluation:<id>`. When a
 * user loses access, `bus.accessRevoked` closes their streams, and the
 * reconnection computes the set again (#248).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ServerResponse } from "node:http";
import { eq } from "drizzle-orm";

import { WatchSubject, isStaffOnly, type ServerEvent } from "@quiz/contracts";

import { iso } from "../../clock.js";
import { classrooms, courses, enrollments, evaluations, pools } from "../../db/schema.js";
import { subscribe, type BusMessage } from "../../events.js";
import { SITTING, confined, delegated } from "../../auth/sessionAuth.js";
import {
  accessWhere,
  callerOf,
  findReachableEvaluation,
  type Caller,
  myPools,
  sitRefusal,
  staffAccess,
  userOf,
} from "../guards.js";
import * as live from "../live/service.js";
import * as bus from "./bus.js";
import { presence } from "./presence.js";

/** `:ping` cadence (ADR-005) and the two `clock` cadences of §4.8. */
const PING_MS = 25_000;
export const CLOCK_MS = 10_000;
export const FAST_CLOCK_MS = 1_000;
/** A stream whose writes stopped reaching the socket is closed (WP5 brief). */
const IDLE_CLOSE_MS = 60_000;
const IDLE_SWEEP_MS = 5_000;
/**
 * How often a fast (attempt) stream re-reads its evaluation's state instead
 * of trusting the `evaluation.state` frames it receives. Every transition
 * into or out of `running`/`paused` is announced by a frame (`live/events.ts`,
 * `live/control.ts`); `draft`/`scheduled`/`lobby` moves may send only a hint,
 * which leaves a stream not running, as it should be. The snapshot seeds the
 * state after the stream is indexed, so a frame cannot fall between the
 * two. But `applyState` itself publishes nothing: a writer
 * that forgot to announce would otherwise freeze the cadence for the life of
 * the stream. What is at stake is the cadence of `clock` frames only — the
 * deadline is the ticker's, never the stream's (invariant 5) — so a stale
 * state for up to 30 s is harmless, and 200 students cost ~7 reads a second
 * instead of ~180.
 */
export const STATE_RECHECK_MS = 30_000;

type Watch =
  | { kind: "evaluation"; evaluationId: string }
  /** The same topic as `evaluation`, watched from inside the room (F-LIVE-02). */
  | { kind: "lobby"; evaluationId: string }
  | { kind: "attempt"; attemptId: string; evaluationId: string };

interface Stream extends bus.OpenStream {
  userId: string;
  /** The session that opened it (`sid_hash`), ended by `bus.sessionsEnded`; null for a bearer token. */
  sid: string | null;
  staff: boolean;
  /**
   * This connection is a BODY IN THE ROOM, and presence counts it (F-LIVE-02,
   * F-LIVE-03). It is not the opposite of `staff`: a teacher who holds a
   * roster seat and walks their own quiz (ADR-018) is both. What decides is
   * the subject — a `lobby:` or one's OWN `attempt:` — plus a claimed seat,
   * which is the same admission `participantOf` gives the attempt routes.
   */
  participant: boolean;
  topics: Set<string>;
  watch: Watch | null;
  res: ServerResponse;
  /** Last write the socket actually accepted; drives the idle close. */
  lastWriteAt: number;
  /**
   * The watched evaluation is `running`: drives the 1 s clock of an attempt
   * stream. Seeded by the snapshot, then kept by the `evaluation.state`
   * frames the stream receives, and re-read every {@link STATE_RECHECK_MS}.
   */
  running: boolean;
  /**
   * Bumped by every `evaluation.state` frame: a database read of the state
   * applies only if no frame arrived while it was in flight, so a stale read
   * never overwrites a fresher frame.
   */
  stateSeq: number;
  close: () => void;
}

const open = bus.openStreams;
/** The applications whose realtime plugin is shutting down. */
const closing = new WeakSet<FastifyInstance>();

function write(stream: Stream, chunk: string, now: number): void {
  const flushed = stream.res.write(chunk);
  // `write` returns false when the chunk is only buffered: a socket that
  // stopped draining stops refreshing `lastWriteAt`, and the sweep closes it.
  if (flushed) stream.lastWriteAt = now;
}

const namedFrame = (event: ServerEvent): string =>
  `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

function sendNamed(stream: Stream, event: ServerEvent, now: number): void {
  write(stream, namedFrame(event), now);
}

/** The inherited hint frame: unnamed, so `EventSource.onmessage` gets it. */
const hintFrame = (message: Extract<BusMessage, { kind: "hint" }>): string =>
  `data: ${JSON.stringify({ type: "hint", kinds: [message.type] })}\n\n`;

/**
 * Whether a data message may reach this stream — the second half of the
 * routing table: a student never receives `dashboard.*`, whatever topic
 * carried it.
 */
function admits(stream: Stream, message: Extract<BusMessage, { kind: "data" }>): boolean {
  if (message.audience === "staff" && !stream.staff) return false;
  return stream.staff || !isStaffOnly(message.event);
}

/** Records the evaluation's state as the stream now knows it. */
function learnState(stream: Stream, state: string): void {
  stream.running = state === "running";
  stream.stateSeq++;
}

/**
 * `topic → streams`, the in-memory table of docs/spec/05 §5.4: a bus message
 * reaches the streams of its topics only, and is serialised once whatever
 * their number.
 */
class TopicIndex {
  private readonly byTopic = new Map<string, Set<Stream>>();

  add(stream: Stream): void {
    for (const topic of stream.topics) {
      let streams = this.byTopic.get(topic);
      if (!streams) this.byTopic.set(topic, (streams = new Set()));
      streams.add(stream);
    }
  }

  delete(stream: Stream): void {
    for (const topic of stream.topics) {
      const streams = this.byTopic.get(topic);
      if (!streams) continue;
      streams.delete(stream);
      if (streams.size === 0) this.byTopic.delete(topic);
    }
  }

  /** Delivers one bus message: one serialisation, one write per admitted stream. */
  dispatch(message: Exclude<BusMessage, { kind: "end" }>): void {
    // Every stream holding at least one of the message's topics, each once.
    const reached = new Set<Stream>();
    for (const topic of message.topics) {
      for (const stream of this.byTopic.get(topic) ?? []) reached.add(stream);
    }
    if (reached.size === 0) return;
    if (message.kind === "close") {
      for (const stream of reached) stream.close();
      return;
    }
    const at = Date.now();
    if (message.kind === "hint") {
      const chunk = hintFrame(message);
      for (const stream of reached) {
        if (stream.userId !== message.except) write(stream, chunk, at);
      }
      return;
    }
    const event = message.event;
    const chunk = namedFrame(event);
    for (const stream of reached) {
      if (!admits(stream, message)) continue;
      if (event.type === "evaluation.state" && stream.watch?.evaluationId === event.evaluationId) {
        learnState(stream, event.state);
      }
      write(stream, chunk, at);
    }
  }
}

/**
 * The topics a connection is subscribed to, by role. Identical to what
 * `modules/events.ts` computed before WP5 folded it in here, plus the two
 * live subjects.
 */
async function topicsOf(app: FastifyInstance, req: FastifyRequest): Promise<Set<string>> {
  // Computed once, at connection, with the reach of that moment: Super
  // Powers switched on or off close the stream (ADR-054), so it comes back
  // with the topics of the new reach.
  const me = callerOf(req);
  const topics = new Set<string>([`user:${me.id}`]);
  if (me.role === "teacher" || me.role === "admin") {
    topics.add(`teacher:${me.id}`);
    // The admin ROLE's own topic (the user lists), with or without Super Powers.
    if (me.role === "admin") topics.add("admin");
    const own = await app.db
      .select({ courseId: courses.id, roomId: classrooms.id })
      .from(courses)
      .leftJoin(classrooms, eq(classrooms.courseId, courses.id))
      .where(accessWhere(me, staffAccess(me.id)));
    for (const row of own) {
      topics.add(`course:${row.courseId}`);
      if (row.roomId) topics.add(`classroom:${row.roomId}`);
    }
    const reachablePools = await app.db
      .select({ id: pools.id })
      .from(pools)
      .where(accessWhere(me, myPools(me.id)));
    for (const pool of reachablePools) topics.add(`pool:${pool.id}`);
  } else {
    const rooms = await app.db
      .select({ id: enrollments.classroomId })
      .from(enrollments)
      .where(eq(enrollments.userId, me.id));
    for (const room of rooms) topics.add(`classroom:${room.id}`);
  }
  return topics;
}

/**
 * A poll's own views are the staff's: its phones read `/app/api/p/:code`
 * and nothing else, and its title is its question's internal name, which a
 * student never reads (invariant 4, #305).
 */
const studentOnPoll = (scope: { evaluation: { mode: string }; staff: boolean }): boolean =>
  scope.evaluation.mode === "poll" && !scope.staff;

/** `?watch=` is authorised against the subject itself, and 404s otherwise. */
async function resolveWatch(
  app: FastifyInstance,
  req: FastifyRequest,
  subject: WatchSubject,
): Promise<{
  watch: Watch;
  evaluation: typeof evaluations.$inferSelect;
  staff: boolean;
  participant: boolean;
  /** A practice attempt's stream (ADR-122, ADR-142 §4). */
  practice?: boolean;
} | null> {
  const separator = subject.indexOf(":");
  const [kind, id] = [subject.slice(0, separator), subject.slice(separator + 1)];
  if (kind === "evaluation") {
    const scope = await findReachableEvaluation(app.db, callerOf(req), id);
    if (!scope || studentOnPoll(scope)) return null;
    return {
      watch: { kind: "evaluation", evaluationId: id },
      evaluation: scope.evaluation,
      staff: scope.staff,
      participant: false,
    };
  }
  if (kind === "lobby") {
    // The SAME authorisation as `evaluation:` — nothing here is a second
    // door. What the subject adds is the side of the room: this connection
    // draws the waiting room, so it receives no `dashboard.*` whoever opened
    // it, and it counts as present when its user holds a seat.
    const scope = await findReachableEvaluation(app.db, callerOf(req), id);
    if (!scope || studentOnPoll(scope)) return null;
    const seat = await live.participantOf(app.db, scope.evaluation, callerOf(req).id);
    return {
      watch: { kind: "lobby", evaluationId: id },
      evaluation: scope.evaluation,
      staff: false,
      participant: seat !== null,
    };
  }
  if (kind === "attempt") {
    const attempt = await live.attemptById(app.db, id);
    if (!attempt) return null;
    const scope = await findReachableEvaluation(app.db, callerOf(req), attempt.evaluationId);
    if (!scope) return null;
    // A student watches their OWN attempt; a staff member watches any of
    // the evaluation's, which is what the dashboard's cell inspector needs.
    // A replaced attempt (ADR-125 §12) is never the student's again.
    if (!scope.staff && (attempt.userId !== callerOf(req).id || attempt.supersededBy !== null)) return null;
    return {
      watch: { kind: "attempt", attemptId: id, evaluationId: attempt.evaluationId },
      evaluation: scope.evaluation,
      staff: scope.staff,
      // Watching one's OWN attempt is sitting the quiz, teacher or not; a
      // staff inspector watching somebody else's row is not in the room.
      participant: attempt.userId === callerOf(req).id,
      practice: attempt.afterDue,
    };
  }
  return null;
}

/** The `snapshot` frame: the whole state of the watched subject, once. */
async function snapshotOf(
  app: FastifyInstance,
  stream: Stream,
  watch: Watch,
  now: Date,
  caller: Caller,
): Promise<ServerEvent | null> {
  const seq = stream.stateSeq;
  const evaluation = await app.db
    .select()
    .from(evaluations)
    .where(eq(evaluations.id, watch.evaluationId))
    .limit(1);
  const row = evaluation[0];
  if (!row) return null;
  // The stream is already indexed: a frame that arrived during this read is
  // fresher than the row, and wins.
  if (stream.stateSeq === seq) learnState(stream, row.state);
  const subject =
    watch.kind === "attempt"
      ? `attempt:${watch.attemptId}`
      : `${watch.kind}:${watch.evaluationId}`;

  if (watch.kind === "attempt") {
    const attempt = await live.attemptById(app.db, watch.attemptId);
    if (!attempt) return null;
    // The same gate as `GET /attempts/:id`: before the start the snapshot is
    // the lobby, question content and all (`attemptOrLobbyView`). A staff
    // inspector holds the teacher routes for the rest.
    const state = stream.staff
      ? await live.attemptView(app.db, row, attempt, now)
      : (await live.attemptOrLobbyView(app.db, row, attempt, now)).view;
    return { type: "snapshot", serverNow: iso(now), subject, state };
  }
  // A `lobby:` connection is in the room whoever opened it, so it gets the
  // lobby snapshot; `stream.staff` is already false for one (`resolveWatch`).
  if (stream.staff) {
    return {
      type: "snapshot",
      serverNow: iso(now),
      subject,
      state: await live.dashboardView(app.db, row, {
        now,
        includeAnswers: false,
        includeResults: false,
        caller,
      }),
    };
  }
  const participant = (await live.participantOf(app.db, row, stream.userId)) ?? {
    userId: stream.userId,
    guestId: null,
    timeBonusPercent: 0,
  };
  return {
    type: "snapshot",
    serverNow: iso(now),
    subject,
    state: await live.lobbyView(app.db, row, participant, now),
  };
}

export async function realtimePlugin(app: FastifyInstance) {
  // ONE bus listener for the whole plugin, routing by topic, rather than one
  // per stream that each tests every message.
  const index = new TopicIndex();
  const unsubscribe = subscribe((message) => {
    if (message.kind !== "end") return index.dispatch(message);
    // Rare (a superseded or ended confined session): a scan of the open streams.
    const ended = new Set(message.sessions);
    for (const stream of [...open]) if (stream.sid !== null && ended.has(stream.sid)) stream.close();
  });

  // One sweep for the whole process: a stream whose writes stopped reaching
  // the socket is dropped, so a dead browser cannot hold a slot for ever.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const stream of [...open]) {
      if (now - stream.lastWriteAt > IDLE_CLOSE_MS) stream.close();
    }
  }, IDLE_SWEEP_MS);
  sweep.unref();
  // `preClose` runs before EVERY `onClose`, the one that flushes the
  // coalescers included: a lobby window flushed at shutdown counts nothing.
  app.addHook("preClose", async () => {
    closing.add(app);
    // End long-lived responses before Fastify waits for them to drain. The
    // final frame distinguishes a graceful restart from a broken network.
    for (const stream of [...open]) stream.close(true);
  });
  app.addHook("onClose", async () => {
    clearInterval(sweep);
    for (const stream of [...open]) stream.close();
    unsubscribe();
  });

  const handler = async (req: FastifyRequest, reply: FastifyReply) => {
    const me = userOf(req);
    const query = (req.query ?? {}) as { watch?: unknown };
    const raw = typeof query.watch === "string" ? query.watch : null;

    let watch: Watch | null = null;
    let staff = me.role === "teacher" || me.role === "admin";
    let participant = false;
    // A confined session streams its evaluation and nothing else (ADR-027, ADR-051).
    if (raw === null && confined(req.auth)) return reply.code(404).send({ error: "not_found" });
    if (raw !== null) {
      // The grammar is a contract (`WatchSubject`), not a `split(":")`:
      // `attempt:not-a-uuid` used to reach the database and answer a 500.
      const subject = WatchSubject.safeParse(raw);
      if (!subject.success) return reply.code(400).send({ error: "validation" });
      const resolved = await resolveWatch(app, req, subject.data);
      // An unreachable subject is a 404, exactly like a missing one — and so
      // is one this session may not sit (ADR-027); staff watching somebody
      // else's room is not sitting it.
      if (!resolved || sitRefusal(req, resolved.evaluation, resolved.staff && !resolved.participant, resolved.practice) !== null) {
        return reply.code(404).send({ error: "not_found" });
      }
      watch = resolved.watch;
      staff = resolved.staff;
      // Somebody acting as the student is not the student in the room: the
      // dashboard must not show them present (ADR-034).
      participant = resolved.participant && !delegated(req.auth);
    }

    // A confined session (`seb`, `kiosk`) hears its evaluation and nothing
    // else (ADR-027, ADR-051): none of the user's topics, so no `classroom:`
    // hint about the roster, the groups or the projects (N-SEC-20, audit
    // 2026-10-10 §6). It always watches (the 404 above), so the topics below
    // are never empty.
    const topics = confined(req.auth) ? new Set<string>() : await topicsOf(app, req);
    if (watch?.kind === "evaluation" || watch?.kind === "lobby") {
      topics.add(`evaluation:${watch.evaluationId}`);
    }
    if (watch?.kind === "attempt") {
      topics.add(`attempt:${watch.attemptId}`);
      // Pause, resume and close arrive on the evaluation topic: an attempt
      // stream that did not hold it would miss the end of its own exam.
      topics.add(`evaluation:${watch.evaluationId}`);
    }

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      // Caddy/nginx: do not buffer this stream (docs/03, flush_interval -1).
      "x-accel-buffering": "no",
    });
    res.write(":connected\n\n");

    let closed = false;
    const stream: Stream = {
      userId: me.id,
      sid: req.sid,
      staff,
      participant,
      topics,
      watch,
      res,
      lastWriteAt: Date.now(),
      running: false,
      stateSeq: 0,
      close: (updating = false) => {
        if (closed) return;
        if (updating) sendNamed(stream, { type: "platform.updating" }, Date.now());
        closed = true;
        open.delete(stream);
        index.delete(stream);
        clearInterval(ping);
        clearInterval(clock);
        if (watch !== null && participant) {
          const change = presence.leave(watch.evaluationId, me.id, app.clock.now());
          if (change) {
            bus.dashboardPresence(change);
            announceLobby(app, watch.evaluationId);
          }
        }
        res.end();
      },
    };
    open.add(stream);
    index.add(stream);

    const ping = setInterval(() => write(stream, ":ping\n\n", Date.now()), PING_MS);
    ping.unref();

    // The clock: 10 s normally, 1 s on an attempt stream while the
    // evaluation is running (docs/07 §7.3). The fast stream still only emits
    // once every 10 s when the evaluation is not running, so a lobby left
    // open overnight costs one frame per ten seconds.
    // Whether it is running is what the stream KNOWS (`stream.running`), not
    // a query per beat; a rare re-read guards that knowledge (STATE_RECHECK_MS).
    const fast = watch?.kind === "attempt";
    let sinceClock = 0;
    let sinceRecheck = 0;
    const clock = setInterval(
      () => {
        if (closed) return;
        const now = app.clock.now();
        sinceClock += fast ? FAST_CLOCK_MS : CLOCK_MS;
        if (fast) {
          sinceRecheck += FAST_CLOCK_MS;
          if (sinceRecheck >= STATE_RECHECK_MS) {
            sinceRecheck = 0;
            void recheckState(app, stream).catch((err: unknown) =>
              app.log.warn({ err }, "sse: state re-read failed"),
            );
          }
        }
        const due = !fast || sinceClock >= CLOCK_MS || stream.running;
        if (!due) return;
        sinceClock = 0;
        sendNamed(stream, { type: "clock", serverNow: iso(now) }, Date.now());
        if (watch !== null && stream.participant) presence.touch(watch.evaluationId, me.id, now);
      },
      fast ? FAST_CLOCK_MS : CLOCK_MS,
    );
    clock.unref();

    req.raw.on("close", () => stream.close());

    // Presence, then the snapshot: the count the student reads already
    // includes them.
    if (watch !== null && participant) {
      const now = app.clock.now();
      const change = presence.join(watch.evaluationId, me.id, now);
      if (change) bus.dashboardPresence(change);
      announceLobby(app, watch.evaluationId);
    }
    if (watch !== null) {
      const snapshot = await snapshotOf(app, stream, watch, app.clock.now(), callerOf(req));
      if (snapshot) sendNamed(stream, snapshot, Date.now());
    }
    return reply;
  };

  const guarded = {
    preHandler: (req: FastifyRequest, reply: FastifyReply) => app.requireSession(req, reply),
    // Background traffic: a stream stays open whether anybody looks (ADR-107).
    config: { ...SITTING, background: true },
  };
  app.get("/app/api/events", guarded, handler);
}

/** The rare re-read of {@link STATE_RECHECK_MS}; a frame that lands meanwhile wins. */
async function recheckState(app: FastifyInstance, stream: Stream): Promise<void> {
  if (stream.watch === null) return;
  const seq = stream.stateSeq;
  const [row] = await app.db
    .select({ state: evaluations.state })
    .from(evaluations)
    .where(eq(evaluations.id, stream.watch.evaluationId))
    .limit(1);
  if (row && stream.stateSeq === seq) learnState(stream, row.state);
}

/**
 * F-LIVE-02: the ring everybody in the lobby watches. Coalesced 1 s, and
 * COUNTED when the window closes: a lobby filling with 200 students costs one
 * count per second, not three queries per connection.
 */
function announceLobby(app: FastifyInstance, evaluationId: string): void {
  bus.lobbyRecount(evaluationId, async () => {
    // A room nobody can watch any more is not worth a query, and at shutdown
    // the window may close on a database that is going away.
    if (closing.has(app)) return null;
    try {
      const [row] = await app.db
        .select()
        .from(evaluations)
        .where(eq(evaluations.id, evaluationId))
        .limit(1);
      if (!row) return null;
      return {
        evaluationId,
        present: presence.count(evaluationId),
        enrolled: await live.enrolledCount(app.db, row),
      };
    } catch (err) {
      app.log.warn({ err }, "sse: lobby count failed");
      return null;
    }
  });
}
