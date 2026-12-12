import { randomBytes } from "node:crypto";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import { eq, sql } from "drizzle-orm";

import { audit } from "../audit.js";
import { surveysOn, type AppConfig } from "../config.js";
import { users } from "../db/schema.js";
import { publish } from "../events.js";
import { errorClass, tracked } from "../serviceHealth.js";
import {
  CoachSeenPatch,
  MePatch,
  CSRF_COOKIE,
  CSRF_HEADER,
  IDLE_HEADER,
  LOGIN_REFUSED_PATH,
  REACTIVATED_PARAM,
  cookieName,
  type Me,
  type PublicConfig,
  type SessionKind,
  type TokenScope,
} from "@quiz/contracts";
import { CONTESTATIONS_CONSENT, SAFE_METHODS, scopeAdmits, SURVEYS_CONSENT, type ScopeTarget } from "@quiz/domain";

import { claimEnrollments } from "../modules/org/service.js";
import { invalid, unauthenticated } from "../modules/http.js";
import { accountOf } from "./account.js";
import { devLoginRoutes } from "./dev.js";
import { impersonationRoutes } from "./impersonation.js";
import { AnonymizedAccountError, loginRefusal, signIn } from "./login.js";
import { OidcProvider, type OidcClaims } from "./oidc.js";
import { OIDC_CALLBACK_PATH } from "./paths.js";
import { returnToOf, safeReturnTo, withParam } from "./returnTo.js";
import { MCP_PATH } from "./oauth/service.js";
import { oauthRoutes } from "./oauth/routes.js";
import { sebRoutes } from "./seb.js";
import { sameSecret } from "./secret.js";
import { trustRefused } from "./trust.js";
import { apiTokenRoutes } from "./tokenRoutes.js";
import { ASSIST_AUDIENCE, findTokenUser, isApiToken, type TokenConnection } from "./tokens.js";
import {
  SESSION_COOKIE,
  createSession,
  deleteSession,
  findSessionUser,
} from "./session.js";
import {
  PORTAL,
  SITTING,
  confined,
  type Activity,
  delegated,
  serves,
  type NewSession,
  type SessionAuth,
  type SessionState,
} from "./sessionAuth.js";
import { superPowersRoutes } from "./superPowers.js";
import { isoOrNull } from "../clock.js";
import { callerFor, callerOf, mayHoldSuperPowers, ownSessionGuard, type Caller, userOf } from "../modules/guards.js";

const LOGIN_STASH_COOKIE = "quiz_login";
const LOGOUT_PATH = "/app/auth/logout";

export type SessionUser = typeof users.$inferSelect;

declare module "fastify" {
  interface FastifyRequest {
    user: SessionUser | null;
    /**
     * How `user` was resolved: a browser session cookie, a personal API
     * token in `Authorization: Bearer` (ADR-022), or the teacher
     * assistant's own token on its in-process calls (ADR-080 §8; its writes,
     * which the teacher confirmed, are audited as `assistant`, P3). Null when
     * anonymous.
     */
    authVia: "session" | "token" | "assistant" | null;
    /**
     * The bearer token of this request never expires (a personal token made
     * with no lifetime): what the administration routes refuse
     * (`adminGuard`, audit L6). False for anything else.
     */
    endlessToken: boolean;
    /**
     * The bearer token's effective scope (ADR-113), already enforced by the
     * hook: what the MCP server lists and lets a tool run. Null for a
     * session, the help assistant's token, or when anonymous.
     */
    tokenScope: TokenScope | null;
    /**
     * The connection the bearer token acts for (ADR-151 §3): its OAuth
     * grant, or the personal token itself — what the class insights' unlock
     * is bound to. Null for a session, the help assistant's token, or when
     * anonymous.
     */
    tokenConnection: TokenConnection | null;
    /**
     * The revision of the consent the bearer token acts under (ADR-139
     * §14): what a route checks itself when its need depends on what it
     * loaded (a scheduled survey's edit, ADR-153 §25). Null for a session
     * or when anonymous.
     */
    tokenConsent: number | null;
    /**
     * The assistant's tool a write of `authVia: "assistant"` runs
     * (`ASSIST_TOOL_HEADER`), for its audit entry; null otherwise.
     */
    assistTool: string | null;
    /**
     * What the browser session is (ADR-027) and its Super Powers (ADR-054);
     * null for a token or when anonymous.
     */
    auth: SessionState | null;
    /** `user` and its reach (ADR-054), set with it; null when anonymous. Read through `callerOf`. */
    caller: Caller | null;
    /**
     * The browser session's id as the server stores it (`sid_hash`, never the
     * token): what ends its event streams (`bus.sessionsEnded`). Null
     * whenever `auth` is.
     */
    sid: string | null;
  }
  interface FastifyContextConfig {
    /**
     * The session kinds this route serves (ADR-027). Absent means `portal`
     * only: a new route is closed to a `seb` session until it says otherwise.
     * An `impersonation` session is served wherever `portal` is (ADR-034).
     */
    sessions?: readonly SessionKind[];
    /**
     * The activities a confined session this route serves may be confined
     * to (D21). Absent means an evaluation only: a `seb` session of a
     * project reaches only the routes that say `project` (`PROJECT_CONFINED`).
     */
    activities?: readonly Activity[];
    /**
     * A `kiosk` session reaches this route only with an attestation checked
     * less than two minutes ago (ADR-051 §6): the submit. Otherwise `423
     * kiosk_attestation_stale`, and the page re-attests and retries once.
     */
    freshAttestation?: boolean;
    /**
     * Traffic a page makes on its own, not its person (ADR-107): the event
     * stream. A request to such a route is never counted as activity.
     */
    background?: boolean;
    /**
     * The token scope this route needs beyond its method's (ADR-113 §2): a
     * read that sends students' words out needs `quiz` (ADR-139 §14), so a
     * `quiz:read` token's GET is refused `403 insufficient_scope`.
     */
    tokenScope?: TokenScope;
    /**
     * The consent revision a token needs here (ADR-139 §14,
     * `CONTESTATIONS_CONSENT`): one granted under an older consent is
     * refused `403 consent_required` — its other routes keep working. A
     * session is never asked.
     */
    tokenConsent?: number;
  }
}

const BEARER = /^Bearer\s+(\S+)$/i;

/** The credential of an `Authorization: Bearer …` header, or null: the one parser (the JSON API, the portal's service routes). */
export function bearerOf(header: string | undefined): string | null {
  return BEARER.exec(header ?? "")?.[1] ?? null;
}

/**
 * Carried by the in-process calls of the MCP tools (`app.inject`), with a
 * secret drawn at boot. An OAuth access token is bound to the MCP endpoint
 * (RFC 8707, ADR-023); this header is how the routes a tool forwards to
 * accept it, and nothing outside the process can produce it.
 */
export const INTERNAL_CALL_HEADER = "x-quiz-internal-call";

/**
 * The tool a confirmed write of the teacher assistant runs (ADR-080 P3,
 * decision 8): read only beside the assistant's own token on an internal
 * call, and only into its audit entries.
 */
export const ASSIST_TOOL_HEADER = "x-quiz-assist-tool";
const TOOL_NAME = /^[a-z_]{1,64}$/;

/** What each consent revision added, as the refusal below names it. */
const CONSENT_REACH: Readonly<Record<number, string>> = {
  [CONTESTATIONS_CONSENT]: "read students' contestations",
  [SURVEYS_CONSENT]: "schedule a questionnaire",
};

/**
 * What a token granted under an older consent is told (ADR-139 §14) where
 * a reach needs `revision`, for its assistant to repeat: `403
 * consent_required`, its other tools still working.
 */
export function consentRequired(revision: number): { error: "consent_required"; message: string } {
  const reach = CONSENT_REACH[revision] ?? "use this tool";
  return {
    error: "consent_required",
    message:
      `This assistant's access was granted before it could ${reach}. Ask the teacher to reconnect the assistant ` +
      "(it asks for consent again), or to create a new token in the settings. Its other tools keep working.",
  };
}

async function authPluginImpl(app: FastifyInstance, opts: { config: AppConfig }) {
  const { config } = opts;
  const provider = new OidcProvider(config, app.log);
  const secure = config.NODE_ENV === "production";
  /**
   * The session pair's names, and the sign-in stash's: `__Host-` prefixed
   * whenever they are `Secure` (audit L8, `cookieName`). Decorated as
   * `app.cookieName` for the tests' cookie headers and the kiosk station's
   * cookie (ADR-089, point 3); the guest and GitHub-link cookies are
   * path-scoped and read by their bare names.
   */
  const named = (base: string) => cookieName(base, secure);
  const sessionCookie = named(SESSION_COOKIE);
  const csrfCookie = named(CSRF_COOKIE);
  const loginStashCookie = named(LOGIN_STASH_COOKIE);
  app.decorate("cookieName", named);
  // Development, and never production (invariant 3): the persona picker, and
  // an impersonation session that may write (ADR-034). One test, one place.
  const development = config.AUTH_DEV_LOGIN && config.NODE_ENV !== "production";
  /**
   * A session's cookie pair, the one place both are set (opened, renewed;
   * cleared at sign-out by {@link clearSessionCookies}):
   * the session itself (`httpOnly`), and the CSRF token the frontend reads
   * for the X-CSRF-Token header (double-submit) — when there is one to set.
   * One scope and one expiry. A confined session's are `Strict` (ADR-051
   * §4): nothing cross-site ever carries one. The portal's stay `Lax`: the
   * OIDC callback is a cross-site navigation (N-SEC-01).
   */
  const setSessionCookies = (
    reply: FastifyReply,
    auth: Pick<SessionAuth, "kind">,
    pair: { token: string; csrf: string | undefined; expires: Date },
  ) => {
    const base = { path: "/", sameSite: confined(auth) ? "strict" : "lax", secure } as const;
    reply.setCookie(sessionCookie, pair.token, { ...base, httpOnly: true, expires: pair.expires });
    if (pair.csrf) reply.setCookie(csrfCookie, pair.csrf, { ...base, httpOnly: false, expires: pair.expires });
  };

  /** The pair's end, at sign-out: both cookies cleared on the path they were set on. */
  const clearSessionCookies = (reply: FastifyReply) => {
    reply.clearCookie(sessionCookie, { path: "/", secure });
    reply.clearCookie(csrfCookie, { path: "/", secure });
  };
  app.decorate("clearSessionCookies", clearSessionCookies);

  // --- Session resolution on every request ---
  app.decorateRequest("user", null);
  app.decorateRequest("authVia", null);
  app.decorateRequest("endlessToken", false);
  app.decorateRequest("tokenScope", null);
  app.decorateRequest("tokenConnection", null);
  app.decorateRequest("tokenConsent", null);
  app.decorateRequest("assistTool", null);
  app.decorateRequest("auth", null);
  app.decorateRequest("caller", null);
  app.decorateRequest("sid", null);
  const internalSecret = randomBytes(32).toString("base64url");
  app.decorate("internalCallSecret", internalSecret);
  const isInternalCall = (req: FastifyRequest) => {
    const raw = req.headers[INTERNAL_CALL_HEADER];
    return typeof raw === "string" && sameSecret(raw, internalSecret);
  };
  app.addHook("preHandler", async (req, reply) => {
    // A bearer token is only ever read on the JSON API (ADR-022). When the
    // header is there it is the WHOLE credential: a bad token is anonymous,
    // it never falls back to a cookie that happens to ride along.
    const bearer = req.url.startsWith("/app/api/")
      ? (bearerOf(req.headers.authorization) ?? undefined)
      : undefined;
    if (bearer !== undefined) {
      if (!isApiToken(bearer)) return;
      const found = await findTokenUser(app.db, bearer, app.clock.now());
      if (!found) return;
      // An OAuth token is good for the resource it was issued for, and for
      // the tool calls made on its behalf — nowhere else. The help
      // assistant's token (ADR-080 §8) has no public resource at all: only
      // its own tools' in-process calls, never the MCP endpoint.
      // Where the request goes, classified once: the MCP endpoint, a tool's
      // in-process call, or any other route.
      const target: ScopeTarget =
        req.url.split("?")[0] === MCP_PATH ? "mcp" : isInternalCall(req) ? "internal" : "elsewhere";
      if (found.audience !== null) {
        const assistant = found.audience === ASSIST_AUDIENCE;
        if (target === "mcp" ? assistant : target !== "internal") return;
      }
      // Then its scope (ADR-113 §2), before any handler, so before anything
      // is loaded: a known caller asking for more than its token reaches is
      // a 403, unlike an OAuth token off its audience above (anonymous, so a
      // 401). The help assistant's token has no scope: its audience is all.
      const route = req.routeOptions.config;
      if (found.scope !== null) {
        const needed = scopeAdmits(found.scope, { target, method: req.method, needs: route.tokenScope });
        if (needed !== null) {
          return reply
            .code(403)
            .header("www-authenticate", `Bearer error="insufficient_scope", scope="${needed}"`)
            .send({ error: "insufficient_scope", message: `This token's scope is ${found.scope}; this call needs ${needed}` });
        }
      }
      // Then its consent (ADR-139 §14): a reach the teacher has not
      // consented to yet — they reconnect the assistant, or make a new token.
      if (route.tokenConsent !== undefined && found.consent < route.tokenConsent) {
        return reply.code(403).send(consentRequired(route.tokenConsent));
      }
      req.user = found.user;
      req.tokenScope = found.scope;
      req.tokenConnection = found.connection;
      req.tokenConsent = found.consent;
      req.endlessToken = found.expiresAt === null;
      if (found.audience === ASSIST_AUDIENCE) {
        req.authVia = "assistant";
        const tool = req.headers[ASSIST_TOOL_HEADER];
        req.assistTool = typeof tool === "string" && TOOL_NAME.test(tool) ? tool : null;
      } else req.authVia = "token";
      req.caller = callerFor(found.user, null, app.clock.now());
      return;
    }
    const token = req.cookies[sessionCookie];
    if (!token) return;
    // A database failure here propagates on purpose: a lookup that cannot run
    // is an outage, not an anonymous visitor. Falling back to "anonymous"
    // would sign every teacher out mid-flow and turn our 5xx into 401.
    const found = await findSessionUser(app.db, token, {
      renewTtlHours: config.SESSION_TTL_HOURS,
      maxAgeHours: config.SESSION_MAX_AGE_HOURS,
      now: app.clock.now(),
    });
    // A cookie the server no longer honours (unknown, expired, past its
    // absolute bound) is cleared, as a sign-out clears it: the browser stops
    // presenting a dead token, and the client sees the anonymous answer.
    // A pseudonymized account's sessions are deleted with its identity
    // (ADR-117); one that survived is refused all the same. A bearer token
    // of one is refused by `findTokenUser` already.
    if (!found || found.user.anonymizedAt !== null) {
      clearSessionCookies(reply);
      return;
    }
    // Default deny (ADR-027): on a route that does not serve its kind, the
    // session is not there at all — anonymous, so a 401 wherever a session
    // is required, and public routes and static files unaffected.
    if (!serves(req.routeOptions.config, found.auth)) return;
    // ADR-051 §1: a confined session is worth something only from the client
    // it was opened in, checked on every request; refused, it is not there —
    // except a suspended station's write and a stale submit, a `423` (§6).
    const { auth, sidHash } = found;
    if (confined(auth)) {
      const session = { auth, sidHash, userId: found.user.id };
      const refused = await trustRefused(app.db, config, session, req, app.clock.now());
      if (refused === "anonymous") return;
      if (refused !== null) return reply.code(423).send({ error: refused });
    }
    // ADR-034: outside development, a session acting as a student reads and
    // never writes — every route, by construction, whether or not it calls
    // `requireSession`. Signing out is the one write it keeps.
    if (
      delegated(found.auth) &&
      !development &&
      !SAFE_METHODS.includes(req.method) &&
      req.routeOptions.url !== LOGOUT_PATH
    ) {
      return reply.code(403).send({
        error: "impersonation_read_only",
        message: "This session acts as a student and is read-only",
      });
    }
    req.user = found.user;
    req.authVia = "session";
    req.auth = found.auth;
    req.caller = callerFor(found.user, found.auth, app.clock.now());
    req.sid = found.sidHash;
    // The person's own request claims the roster lines that wait for them
    // (F-ORG-05, ADR-053 addendum of 2026-10-11) — their own portal session
    // only: never an impersonation (ADR-034), a confined session (ADR-027,
    // ADR-051) or a bearer token. One indexed query when nothing waits;
    // before the handler, so this very request sees the seat. Best-effort: a
    // failed claim is retried by the next request, never fails this one.
    if (found.auth.kind === "portal" && !delegated(found.auth)) {
      try {
        await claimEnrollments(app.db, found.user);
      } catch (err) {
        req.log.error({ err }, "claim on the person's own request failed");
      }
    }
    // The person's own activity (ADR-107): their own session — never an
    // impersonation (ADR-034); a bearer token returned above — on a route
    // that is not background traffic, in a page that is not idle. Never
    // awaited: the writes are the recorder's, beside this request.
    if (!delegated(found.auth) && !req.routeOptions.config.background && req.headers[IDLE_HEADER] === undefined) {
      app.sitePresence.touch(found.user.id, app.clock.now());
    }
    // Mirror the sliding renewal on the cookies, else the browser drops them
    // while the server-side session is still alive.
    if (found.renewedTo) {
      setSessionCookies(reply, found.auth, { token, csrf: req.cookies[csrfCookie], expires: found.renewedTo });
    }
  });

  // --- Reusable guards ---
  /**
   * The double-submit check: the CSRF cookie, when the browser holds one,
   * must equal the header; a session without its CSRF cookie is refused
   * (audit L8), the pair being set and cleared together. A browser with
   * neither has nothing to steal and is let through: the public POSTs (the
   * poll's join and vote, a kiosk station's attestation) call it as it is.
   * The bare names of before the prefix are never read: a fallback would
   * let a sibling host's cookie stand in for ours.
   */
  const csrfRefused = (req: FastifyRequest, reply: FastifyReply): FastifyReply | null => {
    const cookie = req.cookies[csrfCookie];
    const passes = cookie ? cookie === req.headers[CSRF_HEADER] : req.authVia !== "session";
    return passes ? null : reply.code(403).send({ error: "csrf" });
  };
  app.decorate("csrfRefused", csrfRefused);

  app.decorate("requireSession", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user) return unauthenticated(reply);
    // Double-submit anti-CSRF on every mutation. A bearer token is exempt:
    // a browser never attaches one on its own, which is the whole attack.
    if (req.authVia === "session" && !SAFE_METHODS.includes(req.method)) {
      return csrfRefused(req, reply) ?? undefined;
    }
    return undefined;
  });

  /**
   * Opens a browser session for an account: the ONE place session cookies
   * are minted. The OIDC callback and the development persona picker both
   * go through it, so "signed in" means exactly one thing.
   */
  app.decorate(
    "openSession",
    async (reply: FastifyReply, user: SessionUser, auth: NewSession = PORTAL) => {
      const session = await createSession(app.db, user.id, config.SESSION_TTL_HOURS, auth);
      setSessionCookies(reply, auth, { token: session.token, csrf: session.csrf, expires: session.expiresAt });
    },
  );

  // --- Public configuration ---
  /**
   * The only unauthenticated endpoint: what the sign-in screen must know
   * before anyone has a session. No personal data, no secret.
   */
  app.get(
    "/app/api/config",
    async (): Promise<PublicConfig> => ({
      devLogin: development,
      // The probe runs once per process (`typst/service.ts`).
      pdf: (await app.pdf.status()).available,
      surveys: surveysOn(config),
      kiosk:
        config.KIOSK_ATTESTATION === "off"
          ? null
          : {
              extensionId: config.KIOSK_EXTENSION_ID || null,
              mock: config.KIOSK_ATTESTATION === "mock",
            },
    }),
  );

  // --- Routes ---

  app.get("/app/auth/login", async (req, reply) => {
    const { url, codeVerifier, state, nonce } = await provider.beginLogin();
    // `?next=/p/ABC123` (a poll) or `?returnTo=` (the SPA): the same
    // validator, and the path travels in the SIGNED stash cookie beside the
    // PKCE verifier — never in the OIDC `state`, which the IdP echoes back.
    const returnTo = returnToOf(req.query);
    // `Path=/`, which the `__Host-` prefix requires: a stash a sibling host
    // planted could otherwise sign the browser in to the planter's account.
    reply.setCookie(loginStashCookie, JSON.stringify({ codeVerifier, state, nonce, returnTo }), {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure,
      signed: true,
      maxAge: 600,
    });
    return reply.redirect(url, 303);
  });

  app.get(OIDC_CALLBACK_PATH, async (req, reply) => {
    const raw = req.cookies[loginStashCookie];
    const unsigned = raw ? req.unsignCookie(raw) : { valid: false as const, value: null };
    if (!unsigned.valid || !unsigned.value) {
      return reply
        .code(400)
        .send({ error: "login_state", message: "Missing or invalid login state" });
    }
    const stash = JSON.parse(unsigned.value) as {
      codeVerifier: string;
      state: string;
      nonce: string;
      returnTo?: string;
    };
    reply.clearCookie(loginStashCookie, { path: "/", secure });

    const callbackUrl = new URL(req.raw.url ?? "", config.PUBLIC_URL);
    let claims: OidcClaims;
    try {
      // The exchange with the identity provider is what the services' status
      // judges (ADR-055 §6); a missing login state above is the browser's
      // doing, and the door below a policy, so neither counts; nor does
      // `access_denied`, the person cancelling at the provider, which answered.
      claims = await tracked(
        "signin",
        () => provider.completeLogin(callbackUrl, stash),
        (err) => errorClass(err) !== "access_denied",
      );
    } catch (err) {
      req.log.warn({ err }, "OIDC exchange failed");
      return reply.code(401).send({ error: "oidc", message: "Authentication refused" });
    }

    // The door — the staging allowlist (ADR-028 §3), then admission
    // (ADR-111) — is judged before any row is written: a refused login
    // leaves no user and no claims behind. The callback is only ever reached
    // by the browser's navigation back from the IdP, so the refusal is a
    // page, not a JSON body. No audit entry: there is no member to name; the
    // log carries the subject and the reason, never an address.
    const refusal = await loginRefusal(app.db, config, claims);
    if (refusal) {
      req.log.warn({ sub: claims.sub, reason: refusal }, "Login refused at the door");
      return reply.redirect(`${LOGIN_REFUSED_PATH}?reason=${refusal}`, 303);
    }

    let user: SessionUser;
    let reactivated: boolean;
    try {
      ({ reactivated, ...user } = await signIn(app.db, config, claims));
    } catch (err) {
      if (!(err instanceof AnonymizedAccountError)) throw err;
      req.log.warn({ sub: claims.sub }, "Login refused: the account is pseudonymized");
      return reply.redirect(`${LOGIN_REFUSED_PATH}?reason=restricted`, 303);
    }
    await app.openSession(reply, user);
    await audit(app.db, {
      actorUserId: user.id,
      actorType: "user",
      action: "auth.login",
      subjectType: "user",
      subjectId: user.id,
    });
    // ADR-117 §5: a dormant account active again hears it once, on the page it lands on.
    const landing = safeReturnTo(stash.returnTo);
    return reply.redirect(reactivated ? withParam(landing, REACTIVATED_PARAM, "1") : landing, 303);
  });

  await apiTokenRoutes(app);
  await sebRoutes(app, config);
  await oauthRoutes(app, config);
  await impersonationRoutes(app);
  await superPowersRoutes(app);

  // Development persona picker. Registered only when explicitly enabled, and
  // config.ts refuses the flag under NODE_ENV=production.
  if (development) {
    app.log.warn("AUTH_DEV_LOGIN is on: /app/auth/dev opens sessions without an IdP");
    await devLoginRoutes(app, config);
  }

  app.post(
    LOGOUT_PATH,
    { preHandler: (req, reply) => app.requireSession(req, reply) },
    async (req, reply) => {
      const token = req.cookies[sessionCookie];
      // The audit entry is `deleteSession`'s: `auth.logout`, or the end of an impersonation.
      // And `superpowers.disabled` (`logout`) when they were still on (ADR-054).
      if (token) await deleteSession(app.db, token, app.clock.now());
      clearSessionCookies(reply);
      return reply.code(204).send();
    },
  );

  app.get(
    "/app/api/me",
    // Every confined session reads who it is, whatever its activity (D21).
    { preHandler: (req, reply) => app.requireSession(req, reply), config: { ...SITTING, activities: ["evaluation", "project"] } },
    async (req): Promise<Me> => {
      const u = userOf(req);
      return {
        ...(await accountOf(app.db, u)),
        session: {
          kind: req.auth?.kind ?? "portal",
          evaluationId: req.auth?.evaluationId ?? null,
          projectId: req.auth?.projectId ?? null,
          readOnly: delegated(req.auth) && !development,
          superPowersUntil: isoOrNull(
            callerOf(req).reach === "all" ? (req.auth?.superPowersUntil ?? null) : null,
          ),
          superPowersAvailable: mayHoldSuperPowers(u, req.auth),
        },
      };
    },
  );

  // Account preferences persisted server-side, so they follow the user
  // across devices.
  app.patch(
    "/app/api/me",
    { preHandler: (req, reply) => app.requireSession(req, reply) },
    async (req, reply) => {
      // Invariant 7: the body is validated by the contract schema the SPA
      // sends against, never by a hand-rolled chain of `in` checks.
      const parsed = MePatch.safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const patch = parsed.data;
      await app.db.update(users).set(patch).where(eq(users.id, callerOf(req).id));
      const before = userOf(req);
      // The language, the date format and the MCQ policy are read by every
      // tab of the same account. This is the one place a hint to the actor's
      // own topic is wanted, and it is safe: it only refreshes `GET /me`,
      // which emits nothing in return (see the `onResponse` hook in app.ts).
      publish("mutation", [`user:${before.id}`]);
      return {
        locale: patch.locale === undefined ? before.locale : patch.locale,
        dateFormat: patch.dateFormat === undefined ? before.dateFormat : patch.dateFormat,
        mcqPolicy: patch.mcqPolicy === undefined ? before.mcqPolicy : patch.mcqPolicy,
      };
    },
  );

  // The coach marks a user has read. A merge in SQL rather than a
  // read-modify-write: two tabs reporting at once must both be kept.
  app.post(
    "/app/api/me/coach",
    { preHandler: (req, reply) => app.requireSession(req, reply) },
    async (req, reply) => {
      const parsed = CoachSeenPatch.safeParse(req.body ?? {});
      if (!parsed.success) return invalid(reply, parsed.error);
      const body = parsed.data;
      const [row] = await app.db
        .update(users)
        .set({
          coachSeen:
            "reset" in body
              ? []
              : // `x(v)` and not a bare alias: a bare `id` resolves to
                // `users.id` and lifts the aggregate into the UPDATE itself.
                sql`(select coalesce(jsonb_agg(distinct x.v order by x.v), '[]'::jsonb)
                       from jsonb_array_elements_text(${users.coachSeen} || ${JSON.stringify(body.seen)}::jsonb) as x(v))`,
        })
        .where(eq(users.id, callerOf(req).id))
        .returning({ seen: users.coachSeen });
      publish("mutation", [`user:${callerOf(req).id}`]);
      return { seen: row?.seen ?? [] };
    },
  );

  // What's new acknowledged (ADR-087): every entry live until now is seen,
  // on the database's clock, the one that dated the entries. The account's
  // own portal session only: an impersonation is refused here in development
  // too, not only by the read-only rule above.
  app.post("/app/api/me/changelog", { preHandler: ownSessionGuard(app) }, async (req, reply) => {
    await app.db.update(users).set({ changelogSeenAt: sql`now()` }).where(eq(users.id, callerOf(req).id));
    return reply.code(204).send();
  });
}

declare module "fastify" {
  interface FastifyInstance {
    requireSession: (
      req: FastifyRequest,
      reply: FastifyReply,
    ) => Promise<FastifyReply | undefined>;
    /** Mints the session cookies for `user` (the single sign-in path); a portal session by default. */
    openSession: (reply: FastifyReply, user: SessionUser, auth?: NewSession) => Promise<void>;
    /** Clears the session's cookie pair, for a route that ended the session on the server (sign-out, a self-pseudonymization). */
    clearSessionCookies: (reply: FastifyReply) => void;
    /** The value of {@link INTERNAL_CALL_HEADER} for this process. */
    internalCallSecret: string;
    /** The name a first-party cookie of `base` takes on this instance (`cookieName` of `@quiz/contracts`, audit L8). */
    cookieName: (base: string) => string;
    /** The double-submit check of every write, the public POSTs' included: a 403 `csrf` sent, or null. */
    csrfRefused: (req: FastifyRequest, reply: FastifyReply) => FastifyReply | null;
  }
}

/** fastify-plugin: the decorators (request.user, requireSession) must be
 *  visible to the other plugins; without fp they would stay encapsulated. */
export const authPlugin = fp(authPluginImpl, { name: "auth" });
