/**
 * The shape of a session and the pure rules on it: whom it acts for, what it
 * is confined to, which routes serve it. A leaf, no database and no module:
 * `session.ts` stores and ends sessions, while the guards and the routes
 * read only these.
 */
import type { SessionKind } from "@quiz/contracts";
import { isTrustedClient, type TrustedClient } from "@quiz/domain";

/**
 * What a session is, as the rest of the API sees it (ADR-027); modules read
 * this, never the columns. `actorUserId` is null when the user acts for
 * themself (set on an `impersonation` session, ADR-034); `evaluationId` is
 * set on a confined session only (`seb`, `kiosk`: ADR-027, ADR-051) — or,
 * on a `seb` session of an `online_seb` project, `projectId` instead (D21,
 * M6-07: one activity per confined session).
 */
export interface SessionAuth {
  kind: SessionKind;
  actorUserId: string | null;
  evaluationId: string | null;
  projectId: string | null;
}

/** What a confined session is confined to (D21): ONE evaluation, or ONE project. */
export type Activity = "evaluation" | "project";

/** The activity of a confined session: a project when it names one, an evaluation otherwise. */
export const activityOf = (auth: Pick<SessionAuth, "projectId">): Activity =>
  auth.projectId !== null ? "project" : "evaluation";

export const PORTAL: SessionAuth = { kind: "portal", actorUserId: null, evaluationId: null, projectId: null };

/**
 * A session as a request found it: what it is, plus the end of its Super
 * Powers (ADR-054) — null when they are off. A value in the past never
 * reaches a request: `findSessionUser` expires it first. Whether the
 * request reaches everyone's content is `reachOf` in `modules/guards.ts`,
 * the one reader of this field.
 */
export interface SessionState extends SessionAuth {
  superPowersUntil: Date | null;
  /**
   * The Config Key a `seb` session was launched with (ADR-051 §3); null on
   * every other kind. A project's workspace launch carries it to the portal
   * (D21 point 4): a hash of the student's own `.seb`, not a secret.
   */
  sebConfigKey: string | null;
  /**
   * The station of a `kiosk` session, and the pairing that opened it — its
   * sitting (ADR-089, amendment point 4); null on every other kind. A
   * project's workspace launch from a station carries both to the portal
   * (the `kiosk` claim, ADR-089 §4).
   */
  deviceId: string | null;
  kioskPairingId: string | null;
}

/**
 * THE predicate for "somebody else acts through this session" (ADR-034):
 * read-only outside development, never a body in the room, never a `.seb`.
 * Every site that treats a delegated session apart asks this, not the kind.
 */
export const delegated = (auth: Pick<SessionAuth, "actorUserId"> | null): boolean =>
  (auth?.actorUserId ?? null) !== null;

/**
 * A confined session (ADR-027, ADR-051): one of a trusted client's kinds
 * (`TRUSTED_CLIENTS`: `seb`, `kiosk`), opened for ONE activity — to sit one
 * evaluation, `evaluationId`, or to work in one supervised project's
 * workspace, `projectId` (D21, ADR-089) — and nothing else.
 */
export const confined = <A extends Pick<SessionAuth, "kind">>(
  auth: A | null | undefined,
): auth is A & { kind: TrustedClient } => auth != null && isTrustedClient(auth.kind);

/**
 * What opening a session records beside its {@link SessionAuth}: the proof a
 * confined session is later checked against on every request (ADR-051 §1,
 * `trust.ts`). The Config Key of a `seb` launch (hex), the station of a
 * `kiosk` one and the pairing that opened it (its sitting, ADR-089);
 * absent on every other kind.
 */
export interface NewSession extends SessionAuth {
  sebConfigKey?: string | null;
  deviceId?: string | null;
  kioskPairingId?: string | null;
}

/**
 * The route config of the routes a confined session (`seb`, `kiosk`) may
 * call: sitting its evaluation (ADR-027 §3, ADR-051 §1).
 */
export const SITTING = { sessions: ["portal", "seb", "kiosk"] } as const;

/**
 * The route config of the routes a session confined to a project may call
 * — a `seb` one (D21, M6-07) or a kiosk station's (ADR-089 §4): its
 * project's student page and *Open workspace*. Both require that same
 * project (`trustedProjectSession`). A delegated session may read through
 * the student's seat, but `confinedProjectSession` refuses it a launch.
 * An evaluation's confined session cannot reach either route, just as a
 * project's cannot reach `SITTING`.
 */
export const PROJECT_CONFINED = { sessions: ["portal", "seb", "kiosk"], activities: ["project"] } as const;

/**
 * The route config of **Leave this station** (ADR-089 §3, amendment point
 * 4): a kiosk station's session of a project, and nothing else — not a
 * portal, not a `seb` session, not a station sitting an exam, which ends
 * with its attempt (ADR-051 §7).
 */
export const STATION_PROJECT = { sessions: ["kiosk"], activities: ["project"] } as const;

/** What a route declares of the sessions it serves (`FastifyContextConfig`). */
export interface RouteSessions {
  /** The kinds it serves; absent, `portal` only. */
  sessions?: readonly SessionKind[];
  /** The activities a confined session it serves may be confined to; absent, an evaluation only. */
  activities?: readonly Activity[];
}

/**
 * Whether a route declaring `route` serves the session `auth`: its kind
 * (absent: `portal` only) and, for a confined one, its activity (absent: an
 * evaluation only, ADR-027 — a project's `seb` session reaches only the
 * routes that say `project`, D21). An `impersonation` session is the
 * student's portal, seen by somebody else (ADR-034): it reaches the
 * `portal` routes, and whether it may WRITE through them is the read-only
 * rule of `plugin.ts`, not this.
 */
export function serves(route: RouteSessions, auth: Pick<SessionAuth, "kind" | "projectId">): boolean {
  if (!(route.sessions ?? ["portal"]).includes(auth.kind === "impersonation" ? "portal" : auth.kind)) return false;
  return !confined(auth) || (route.activities ?? ["evaluation"]).includes(activityOf(auth));
}
