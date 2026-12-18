/**
 * Life cycle of a session: creation or resumption, heartbeat, garbage
 * collection, reconciliation with Podman. `shadow.git` is written by the
 * sandboxed root timer only (`deploy/shadow-snapshot.sh`), never by the
 * portal: a host-side read of `work/` (the portal's invariant 15).
 *
 * Invariants held here:
 *  - a single live session per (student, assignment) pair — analyse.md D5;
 *  - the staging repository of an assignment in exam mode is seeded from the
 *    teacher's template, never from the student's repository —
 *    portal invariant 11, enforced by `stagingSourceFor` in staging.ts;
 *  - the anchor container is never seen: the engine only returns the
 *    containers carrying the session label;
 *  - a staff member's review session (ADR-129 §10) is read-only and
 *    ephemeral: its directory removed when it closes and swept
 *    at startup;
 *  - the teacher's update (ADR-132 §11) reaches a `lab` staging repository
 *    on a non-branch ref, in the background of a start and of the
 *    platform's sync, never holding either.
 */
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { eq } from "drizzle-orm";

import type { Engine } from "../engine/index.js";
import type { Db } from "../db/client.js";
import type { AssignmentRepoRef, AssignmentRow, SessionRow, UserRow } from "../db/schema.js";
import { sessions } from "../db/schema.js";
import { ImageNotAdmittedError, type ImageAdmissions } from "../images/admission.js";
import {
  redactSecrets,
  stagingPaths,
  type ForgeOwner,
  type RepoRef,
  type SessionLookup,
  type StagingSession,
} from "../git/index.js";

import { launch, resumeWorkspace } from "./launch.js";
import { refreshFromForge, refreshUpdate, sessionUpdateOf } from "./staging.js";
import {
  REVIEW_ASSIGNMENT_PREFIX,
  deleteDeadReviews,
  findAnySession,
  findAssignment,
  findLiveSession,
  findSession,
  isReview,
  listLiveSessions,
  targetRepoOfSession,
  updateSession,
} from "./store.js";

export { CONTAINER_ENV_KEYS, containerEnvFor, gitIdentityOf } from "./launch.js";
export {
  WorkspaceBootstrapError,
  defaultBranchOf,
  forgeOwnerOf,
  repoRefFromUrl,
  sessionUpdateOf,
  shortCauseOf,
  stagingSourceFor,
} from "./staging.js";

export interface ManagerOptions {
  db: Db;
  engine: Engine;
  volumesRoot: string;
  /** Grace period after the last heartbeat before the container is destroyed. */
  graceMs: number;
  gcIntervalMs: number;
  healthTimeoutMs: number;
  /** Host of the `origin` remote written into the workspace: `portal.internal`. */
  gitRemoteHost: string;
  gitRemotePort: number;
  /**
   * Public origin of the platform (`PLATFORM_URL`) and of the portal
   * (`PUBLIC_URL`). They serve exactly one purpose: the return URL passed to
   * the container for the status-bar extension's "Close" button
   * (`images/quiz-base/extension`). Empty, no URL is passed on and the button does
   * not appear.
   */
  platformUrl?: string;
  publicUrl?: string;
  /**
   * The platform's image (`CODESPACE_DEFAULT_IMAGE`, ADR-146 §3): what an
   * assignment without an `imageRef` runs, resolved at each start, and the
   * review wipe's container. The manager is its one owner: every `run`
   * names its image.
   */
  defaultImage: string;
  /**
   * The admitted set (ADR-146 §5): an image starts only when it is the
   * default or admitted `ready` under the reference the assignment names,
   * and the store holds it.
   */
  images: Pick<ImageAdmissions, "runnable" | "markUsed">;
  log: {
    info: (o: object, m: string) => void;
    warn: (o: object, m: string) => void;
    error: (o: object, m: string) => void;
  };
}

export interface StartResult {
  session: SessionRow;
  /** True if a container was launched (new or resumed session). */
  launched: boolean;
  /** Milliseconds between the `podman run` and the container's `/healthz`. */
  healthyInMs: number | null;
  /** The cookie token, returned once: it has no reason to come out again. */
  cookieToken: string;
}

/**
 * What the caller brings in addition to the (student, assignment) pair.
 * Everything is optional for the manager; the platform's launch token, the
 * only caller since the standalone Start button went (M6-03), sets them all.
 */
export interface StartOptions {
  /** The session was born from an SEB verification (invariant 5). */
  sebVerified?: boolean;
  /** Teacher who carries the quota, copied from the assignment. */
  teacherId?: string | null;
  /** `jti` of the launch token, for the audit trail. */
  launchJti?: string | null;
  /** Student repository brought by the token: the relay's target and a `lab` mirror's source. */
  targetRepo?: AssignmentRepoRef | null;
  /**
   * The kiosk sitting of a station's launch (ADR-089), null for any other
   * launch: the opener the close of that sitting looks for
   * (`sessions/sittings.ts`).
   */
  openedBySitting?: string | null;
}

export interface SessionManager {
  start(user: UserRow, assignment: AssignmentRow, opts?: StartOptions): Promise<StartResult>;
  /** Restarts the container if it has vanished; otherwise does nothing. */
  ensureRunning(sessionId: string): Promise<SessionRow>;
  close(sessionId: string, reason: string): Promise<void>;
  touch(sessionId: string, at?: Date): void;
  /** Checks a session's cookie token, in constant time. */
  checkCookie(session: SessionRow, token: string | undefined): boolean;
  reconcile(): Promise<{ resumed: number; stopped: number; orphans: number }>;
  collect(now?: Date): Promise<{ closed: number }>;
  /**
   * At startup, after `reconcile`: removes every review directory and every
   * review assignment row without a live session (ADR-129 §10).
   */
  sweepReviews(): Promise<{ directories: number; assignments: number }>;
  startTimers(): void;
  stopTimers(): Promise<void>;
  /** For `git/httpBackend.ts`: the container's address authenticates the session. */
  readonly lookup: SessionLookup;
  /**
   * For `git/relay.ts`: where to relay an event's pushes. The session decides:
   * it carries the token's repository.
   */
  repoOfEvent(row: { sessionId?: string; student: string; assignment: string }): RepoRef | undefined;
  /**
   * The teacher's update into the staging repository of every running
   * session of the assignment, one after the other (ADR-132 §11): what the
   * platform's sync triggers. A closed session gets it at its next opening.
   */
  refreshUpdates(assignmentId: string): Promise<void>;
}

export interface ManagerDeps extends ManagerOptions {
  /** Clone URL of a student's target repository, for the mirror in lab mode. */
  forgeUrlOf?: (repo: RepoRef) => string;
  /**
   * The forge's `Authorization` header for the given repository. A student
   * repository provisioned by the platform is **private**: without it, the seeding
   * `git fetch` is refused and the workspace opens empty. Throws
   * `ForgeUnconfiguredError` when the forge has no credentials: the fetch is
   * then attempted anonymously, which is enough for a public repository, and
   * the cause is kept for the error page should the fetch fail.
   */
  forgeAuthorization?: (repo: RepoRef, owner: ForgeOwner, url: string) => Promise<string>;
  /** The seeding fetch that used an authorization is over (`Forge.settle`). */
  forgeSettle?: (authorization: string) => void;
  /** GitHub refused the credential of a fetch: the forge forgets it (`Forge.invalidate`). */
  forgeInvalidate?: (repo: RepoRef, owner: ForgeOwner) => void;
  /**
   * Whether a push of (student, assignment) still waits for the relay
   * (`PushEventStore.hasPending`). Without it, a staging repository is
   * never refreshed from the forge: the safe side.
   */
  pendingRelay?: (student: string, assignment: string) => Promise<boolean>;
  /**
   * A session closed: the forge may forget its credentials when nothing of
   * the workspace waits for the relay (ADR-078 §3).
   */
  onSessionClosed?: (owner: ForgeOwner) => void | Promise<void>;
}

/**
 * Empties `/work` from inside a review session's container, as its user
 * (ADR-129 §10). After `:U` the work tree belongs to the container's UID
 * range, and the portal — root in its own container with every capability
 * dropped — may not unlink inside it; this is the in-container route the
 * portal already takes for what it does not own (`completionScript`).
 * `find -delete` never follows a symbolic link (`-P`, the default); the
 * `chmod` first undoes a directory the session made read-only.
 */
export const REVIEW_WIPE_ARGV = [
  "sh",
  "-c",
  "chmod -R u+rwX /work 2>/dev/null; find /work -mindepth 1 -delete",
] as const;

/**
 * A fresh proxy cookie token. 32 bytes from the CSPRNG, base64url so that
 * it needs no escaping in a `Set-Cookie`.
 *
 * Audit L3 of 2026-09-18: the token used to be handed out unchanged on
 * every resume, so a copy of `cs_session` taken once stayed valid for the
 * whole life of the volume — weeks, across every close and reopen. Every
 * route that opens or resumes a session now issues a new one and sets it on
 * the response, which retires the previous value on the spot. Within one
 * browser this is invisible (the new `Set-Cookie` replaces the old value
 * for every tab); a copy taken to another browser or another machine stops
 * working at the next launch, and the proxy answers its "Session non
 * autorisée" page.
 */
function newCookieToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * The close of a kiosk sitting (ADR-089, `sessions/sittings.ts`): every
 * session that sitting opened LAST gets a fresh cookie token nobody holds,
 * which retires the station's `cs_session`, and forgets its opener. A
 * session another browser resumed since names no sitting: untouched.
 * Returns how many sessions were rotated.
 */
export function rotateSittingOpener(db: Pick<Db, "select" | "update">, sitting: string): number {
  const opened = db.select({ id: sessions.id }).from(sessions).where(eq(sessions.openedBySitting, sitting)).all();
  for (const { id } of opened) {
    db.update(sessions).set({ cookieToken: newCookieToken(), openedBySitting: null }).where(eq(sessions.id, id)).run();
  }
  return opened.length;
}

export function createSessionManager(opts: ManagerDeps): SessionManager {
  const { db, engine, log } = opts;
  let gcTimer: NodeJS.Timeout | null = null;
  /** One session at a time: two concurrent `start` calls launch only one container. */
  const inFlight = new Map<string, Promise<SessionRow>>();

  function assignmentOf(session: SessionRow): AssignmentRow {
    const row = findAssignment(db, session.assignmentId);
    if (!row) throw new Error(`assignment ${session.assignmentId} not found`);
    return row;
  }

  /**
   * The image a container of `assignment` starts on, now (ADR-146 §6): its
   * `imageRef`, else the default as it is today. One not admitted under that
   * very reference, or no longer in the store, throws
   * {@link ImageNotAdmittedError}, before anything is prepared. Computed once
   * per start path, then handed down.
   */
  async function imageOf(assignment: AssignmentRow): Promise<string> {
    const image = assignment.imageRef ?? opts.defaultImage;
    if (!(await opts.images.runnable(image))) throw new ImageNotAdmittedError(image);
    return image;
  }

  /**
   * Removes a review session's directory, `<VOLUMES_ROOT>/<login>/review-<id>/`
   * (ADR-129 §10). `fs.rm` never follows a link. What the host may not
   * unlink — the work tree, the container's after `:U` — is emptied first
   * from inside a container with the same hardened run as a session's
   * (`engine.run`, then {@link REVIEW_WIPE_ARGV}, then `rm`), when the
   * session's own container is gone already. False when something stays:
   * the next startup sweep tries again.
   */
  async function removeReviewDir(student: string, assignmentId: string): Promise<boolean> {
    const paths = stagingPaths(opts.volumesRoot, student, assignmentId);
    const removed = () =>
      rm(paths.dir, { recursive: true, force: true }).then(
        () => true,
        () => false,
      );
    if (await removed()) return true;
    const name = engine.containerName(`wipe-${randomUUID()}`);
    try {
      await engine.run({ sessionId: `wipe-${assignmentId}`, name, workDir: paths.workDir, image: opts.defaultImage });
      await engine.exec(name, [...REVIEW_WIPE_ARGV]);
    } catch (err) {
      log.warn({ student, assignment: assignmentId, err: redactSecrets(String((err as Error).message ?? err)) }, "emptying a review directory failed");
    } finally {
      await engine.rm(name);
    }
    if (await removed()) return true;
    log.warn({ student, assignment: assignmentId }, "review directory left behind; the next startup sweep tries again");
    return false;
  }

  /** Fields the launch token brings, set both at creation and at resumption. */
  function launchPatch(startOpts: StartOptions): Partial<SessionRow> {
    const patch: Partial<SessionRow> = {};
    if (startOpts.teacherId !== undefined) patch.teacherId = startOpts.teacherId;
    if (startOpts.launchJti !== undefined) patch.launchJti = startOpts.launchJti;
    if (startOpts.targetRepo !== undefined) patch.targetRepo = startOpts.targetRepo;
    if (startOpts.openedBySitting !== undefined) patch.openedBySitting = startOpts.openedBySitting;
    return patch;
  }

  async function startInner(
    user: UserRow,
    assignment: AssignmentRow,
    startOpts: StartOptions,
  ): Promise<StartResult> {
    const sebVerified = startOpts.sebVerified ?? false;
    const patch = launchPatch(startOpts);
    // One row per (student, assignment) pair, whatever its state: this is what
    // makes the session id **stable for the lifetime of the volume**, hence the
    // `origin` remote written into `work/` still valid after a close and a
    // reopen. The portal could not rewrite it: after the first `:U`,
    // `work/.git/config` no longer belongs to it.
    const existing = findAnySession(db, user.login, assignment.id);
    const paths = stagingPaths(opts.volumesRoot, user.login, assignment.id);

    if (existing) {
      // D5: every new opening comes back to the live session.
      const alive =
        existing.state === "running" &&
        existing.containerName !== null &&
        (await engine.inspect(existing.containerName))?.state === "running";
      if (alive) {
        await resumeWorkspace(opts, existing, assignment, user, paths);
        // A resume is an opening too (ADR-149 §7): the student pulls what their machine pushed. Then the
        // teacher's update: one git at a time on the staging repository, neither throws, the start awaits neither.
        void refreshFromForge(opts, existing, assignment).then(() => refreshUpdate(opts, existing, assignment));
        // L3: a resume is a new opening, so it is a new token.
        const touched = updateSession(db, existing.id, {
          ...patch,
          lastSeen: new Date(),
          cookieToken: newCookieToken(),
        });
        return {
          session: touched,
          launched: false,
          healthyInMs: null,
          cookieToken: touched.cookieToken,
        };
      }
      // An image not admitted refuses the start before anything changes (ADR-146 §5).
      const image = await imageOf(assignment);
      // Rotated here, before the relaunch, and not after it: if the relaunch
      // fails the session falls back to `stopped` with the old token already
      // retired, which is the safe side of the choice — nobody was handed the
      // new one either, and the next start issues yet another.
      const revived = updateSession(db, existing.id, {
        ...patch,
        state: "starting",
        sebVerified: sebVerified || existing.sebVerified,
        lastSeen: new Date(),
        cookieToken: newCookieToken(),
      });
      try {
        const { session, healthyInMs } = await launch(opts, revived, assignment, image);
        void refreshUpdate(opts, session, assignment);
        log.info({ sessionId: session.id, student: user.login }, "session resumed on its volume");
        return { session, launched: true, healthyInMs, cookieToken: revived.cookieToken };
      } catch (err) {
        // The session stays resumable: its volume is intact and nothing was
        // launched. `stopped` keeps it live in the sense of D5, unlike `failed`
        // which would take it out of the (student, assignment) pair.
        updateSession(db, existing.id, { state: "stopped", containerIp: null, containerId: null });
        throw err;
      }
    }

    // No session row for an image not admitted: nothing was opened (ADR-146 §5).
    const image = await imageOf(assignment);
    const id = randomUUID();
    const cookieToken = newCookieToken();
    const now = new Date();
    const [created] = db
      .insert(sessions)
      .values({
        id,
        userId: user.id,
        student: user.login,
        assignmentId: assignment.id,
        volumeDir: paths.dir,
        state: "starting",
        createdAt: now,
        lastSeen: now,
        cookieToken,
        sebVerified,
        teacherId: startOpts.teacherId ?? assignment.teacherId,
        launchJti: startOpts.launchJti ?? null,
        targetRepo: startOpts.targetRepo ?? null,
        openedBySitting: startOpts.openedBySitting ?? null,
      })
      .returning()
      .all();
    if (!created) throw new Error("session creation returned no row");
    try {
      const { session, healthyInMs } = await launch(opts, created, assignment, image);
      void refreshUpdate(opts, session, assignment);
      log.info({ sessionId: session.id, student: user.login }, "session created");
      return { session, launched: true, healthyInMs, cookieToken };
    } catch (err) {
      updateSession(db, id, { state: "failed" });
      throw err;
    }
  }

  const manager: SessionManager = {
    async start(user, assignment, startOpts = {}) {
      const key = `${user.login} ${assignment.id}`;
      const pending = inFlight.get(key);
      if (pending) {
        const session = await pending;
        return {
          session,
          launched: false,
          healthyInMs: null,
          cookieToken: session.cookieToken,
        };
      }
      let resolve!: (s: SessionRow) => void;
      let reject!: (e: unknown) => void;
      const shared = new Promise<SessionRow>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      // Without this `catch`, a start failure with no second caller becomes an
      // unhandled rejection and kills the process.
      shared.catch(() => undefined);
      inFlight.set(key, shared);
      try {
        const result = await startInner(user, assignment, startOpts);
        resolve(result.session);
        return result;
      } catch (err) {
        reject(err);
        throw err;
      } finally {
        inFlight.delete(key);
      }
    },

    async ensureRunning(sessionId) {
      const session = findSession(db, sessionId);
      if (!session) throw new Error(`session ${sessionId} unknown`);
      if (session.state === "closed" || session.state === "failed") {
        throw new Error(`session ${sessionId} closed`);
      }
      const name = session.containerName ?? engine.containerName(session.id);
      const info = await engine.inspect(name);
      if (info?.state === "running" && info.ip) {
        if (info.ip !== session.containerIp || session.state !== "running") {
          return updateSession(db, session.id, {
            state: "running",
            containerIp: info.ip,
            containerId: info.id,
            containerName: info.name,
          });
        }
        return session;
      }
      // Dead container, live session: relaunch on the same volume.
      log.warn({ sessionId }, "container missing for a live session, relaunching");
      const assignment = assignmentOf(session);
      const image = await imageOf(assignment);
      const { session: relaunched } = await launch(opts, session, assignment, image);
      return relaunched;
    },

    async close(sessionId, reason) {
      const session = findSession(db, sessionId);
      if (!session) return;
      const assignment = findAssignment(db, session.assignmentId);
      const review = assignment !== undefined && isReview(assignment);
      const name = session.containerName ?? engine.containerName(session.id);
      if (review) {
        // No persistent volume (ADR-129 §10): the work tree is emptied by
        // its own container while it still runs. A container already gone
        // fails here; `removeReviewDir` then takes over.
        await engine.exec(name, [...REVIEW_WIPE_ARGV]).catch(() => "");
      }
      await engine.stop(name);
      await engine.rm(name);
      updateSession(db, sessionId, {
        state: "closed",
        containerIp: null,
        containerId: null,
        // L3: closing retires the token too. The proxy already refuses a
        // `closed` session, but a session is reopened on the same row and the
        // old cookie must not come back to life with it.
        cookieToken: newCookieToken(),
      });
      if (review) {
        await removeReviewDir(session.student, session.assignmentId);
        log.info({ sessionId, reason }, "review session closed, directory removed");
      } else {
        log.info({ sessionId, reason }, "session closed, volume kept");
      }
      await Promise.resolve(opts.onSessionClosed?.({ assignment: session.assignmentId, student: session.student })).catch(
        (err: unknown) => log.warn({ sessionId, err: redactSecrets(String((err as Error).message ?? err)) }, "forgetting the session's credentials failed"),
      );
    },

    touch(sessionId, at = new Date()) {
      db.update(sessions).set({ lastSeen: at }).where(eq(sessions.id, sessionId)).run();
    },

    checkCookie(session, token) {
      if (!token) return false;
      const a = Buffer.from(session.cookieToken, "utf8");
      const b = Buffer.from(token, "utf8");
      if (a.length !== b.length) return false;
      return timingSafeEqual(a, b);
    },

    async reconcile() {
      const containers = await engine.listSessions();
      const bySession = new Map(containers.map((c) => [c.sessionId ?? "", c]));
      const live = listLiveSessions(db);
      let resumed = 0;
      let stopped = 0;
      let orphans = 0;

      for (const session of live) {
        const container = bySession.get(session.id);
        if (container && container.state === "running" && container.ip) {
          updateSession(db, session.id, {
            state: "running",
            containerId: container.id,
            containerName: container.name,
            containerIp: container.ip,
          });
          resumed += 1;
          continue;
        }
        if (container) await engine.rm(container.name || container.id);
        // Volume kept: the session is resumed at the next access.
        updateSession(db, session.id, { state: "stopped", containerIp: null, containerId: null });
        stopped += 1;
      }

      const liveIds = new Set(live.map((s) => s.id));
      for (const container of containers) {
        if (container.sessionId && liveIds.has(container.sessionId)) continue;
        await engine.rm(container.name || container.id);
        orphans += 1;
      }
      log.info({ resumed, stopped, orphans }, "Podman ↔ database reconciliation");
      return { resumed, stopped, orphans };
    },

    async collect(now = new Date()) {
      const deadline = now.getTime() - opts.graceMs;
      let closed = 0;
      for (const session of listLiveSessions(db)) {
        if (session.lastSeen.getTime() > deadline) continue;
        await manager.close(session.id, "grace period elapsed");
        closed += 1;
      }
      return { closed };
    },

    async sweepReviews() {
      const started = Date.now();
      const removedAssignments = deleteDeadReviews(db);
      // The directories, read from the disk: also those whose row is gone.
      // `withFileTypes` never follows a link, and only directories count. A
      // directory named like a review is removed only when no assignment of
      // that name exists or it IS a review: a synchronized project's volume
      // is a student's work, never swept, whatever its name.
      let removedDirectories = 0;
      const logins = await readdir(opts.volumesRoot, { withFileTypes: true }).catch(() => []);
      for (const login of logins) {
        if (!login.isDirectory()) continue;
        const entries = await readdir(join(opts.volumesRoot, login.name), { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
          if (!entry.isDirectory() || !entry.name.startsWith(REVIEW_ASSIGNMENT_PREFIX)) continue;
          const assignment = findAssignment(db, entry.name);
          if (assignment && !isReview(assignment)) continue;
          if (findLiveSession(db, login.name, entry.name)) continue;
          try {
            if (await removeReviewDir(login.name, entry.name)) removedDirectories += 1;
          } catch {
            // An identifier `stagingPaths` refuses: not a directory the portal made.
          }
        }
      }
      log.info(
        { directories: removedDirectories, assignments: removedAssignments, ms: Date.now() - started },
        "review sweep",
      );
      return { directories: removedDirectories, assignments: removedAssignments };
    },

    startTimers() {
      if (!gcTimer) {
        gcTimer = setInterval(() => {
          void manager
            .collect()
            .catch((err: unknown) => log.error({ err }, "garbage collection failed"));
        }, opts.gcIntervalMs);
        gcTimer.unref();
      }
    },

    async stopTimers() {
      if (gcTimer) clearInterval(gcTimer);
      gcTimer = null;
    },

    lookup: {
      async bySessionId(sessionId: string): Promise<StagingSession | undefined> {
        const session = findSession(db, sessionId);
        if (!session || session.containerIp === null) return undefined;
        if (session.state !== "running" && session.state !== "starting") return undefined;
        const assignment = findAssignment(db, session.assignmentId);
        if (!assignment) return undefined;
        const repo = targetRepoOfSession(session);
        const update = sessionUpdateOf(session, assignment);
        return {
          sessionId: session.id,
          student: session.student,
          assignment: session.assignmentId,
          containerIp: session.containerIp,
          readOnly: isReview(assignment),
          ...(repo ? { targetRepo: repo } : {}),
          ...(update ? { update } : {}),
        };
      },
    },

    async refreshUpdates(assignmentId) {
      const assignment = findAssignment(db, assignmentId);
      if (!assignment) return;
      const running = listLiveSessions(db).filter((s) => s.assignmentId === assignmentId && s.state === "running");
      for (const session of running) await refreshUpdate(opts, session, assignment);
    },

    repoOfEvent(row) {
      const assignment = findAssignment(db, row.assignment);
      // A deliberate second wall (ADR-129 §10): a review session never pushes
      // (`serviceAllowed` refuses it), and should a row ever name one, it has
      // no relay destination, so nothing reaches the forge.
      if (assignment && isReview(assignment)) return undefined;
      // The launch token's repository, which the session carries. The session
      // is looked up by its id, not by the pair, because it survives its own
      // closing: the relay must stay correct right after the container has
      // been destroyed. No session, no destination.
      const session = row.sessionId ? findSession(db, row.sessionId) : undefined;
      return session ? targetRepoOfSession(session) : undefined;
    },
  };

  return manager;
}
