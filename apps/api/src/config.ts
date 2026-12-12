import { accessSync, constants, statSync } from "node:fs";
import { resolve } from "node:path";

import { z } from "zod";

import { DEFAULT_DOCUMENT_MAX_BYTES } from "@quiz/contracts";

/** A boolean switch: `1` or `true` turns it on, anything else leaves it off. */
const flag = (fallback: "" | "1" = "") =>
  z
    .string()
    .default(fallback)
    .transform((v) => v === "1" || v === "true");

/** A comma-separated list: trimmed, lowercased, empty entries dropped. */
const csvList = (v: string): string[] =>
  v
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e !== "");

/** `RUNNER_RUNS_PER_EVALUATION` by default, and what a caller naming no cap gets (`live/runs.ts`). */
export const RUNS_PER_EVALUATION = 4;

/**
 * Configuration via environment variables, validated at startup (fail-fast).
 * Secrets only travel through the environment (ADR-010).
 */
/**
 * The shortest secret accepted, in characters: the LLM master key, the
 * codespace launch secret (ADR-047 §5), and in production the webhook secret
 * (N-SEC-16), the cookie key and the runner and metrics bearers (audit L19).
 */
export const SECRET_MIN = 32;

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** ADR-001: `all` (default) | `web` | `worker`; roles can split without code changes. */
  WORKER_MODE: z.enum(["all", "web", "worker"]).default("all"),
  /**
   * Either a real PostgreSQL URL (`postgres://…`, production and CI) or
   * `pglite://<dir>` — an embedded Postgres persisted on disk, which is what
   * makes `pnpm dev` work on a laptop without Docker. The directory is
   * relative to the working directory unless absolute.
   */
  DATABASE_URL: z.string().default("pglite://.data/pglite"),
  /** Apply Drizzle migrations at startup (container deployment, and dev). */
  MIGRATE_ON_START: flag("1"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  /** Public URL of the portal (base for OIDC/OAuth redirect URIs). */
  PUBLIC_URL: z.string().default("http://localhost:3000"),

  /**
   * Where a BROWSER reaches the SPA — the base of the poll join link behind
   * the QR code (F-LIVE-13, ADR-014).
   *
   * Empty means `PUBLIC_URL`, which is already the right answer in both
   * shipped setups: in production the monolith serves the built SPA itself,
   * and in development `.env.example` points `PUBLIC_URL` at the Vite origin
   * that proxies `/app`. Set it only when the two differ — typically
   * `WEB_URL=http://<lan-ip>:5173`, so a real phone can scan the code
   * instead of `localhost`.
   */
  WEB_URL: z.string().default(""),

  /**
   * The hosts whose Client ID Metadata Documents the OAuth server fetches
   * (ADR-023): an MCP client identified by an `https://` client_id is only
   * believed when that URL is on one of these hosts, so the server never
   * fetches an address a stranger chose. Comma-separated host names. Any
   * other client registers itself instead (RFC 7591).
   */
  OAUTH_CIMD_HOSTS: z.string().default("claude.ai,claude.com,chatgpt.com"),

  /**
   * The addresses Caddy reaches the API from — and NOTHING else.
   *
   * `req.ip` is the room restriction of F-EVAL-12 and the address the journal
   * records, so it must be the address the reverse proxy actually saw. Caddy
   * APPENDS to `X-Forwarded-For`, so the right-most entry is the real one and
   * the left-most is whatever the client typed: fastify walks the chain from
   * the socket and stops at the first hop that is not trusted, which gives
   * the right answer exactly when this list holds the proxy and no client.
   *
   * Comma-separated addresses, CIDRs or the names `loopback`, `linklocal`,
   * `uniquelocal`. The default covers both shipped deployments: a native
   * Caddy on `localhost:3000` and the container of `compose.prod.yml`, whose
   * peer is the Docker bridge gateway. Never add a range a STUDENT machine
   * can sit on — that is what would make the header forgeable again.
   */
  TRUSTED_PROXIES: z.string().min(1).default("loopback,172.16.0.0/12"),

  /** Directory of the built SPA (apps/web/dist); empty = API only (Vite dev). */
  STATIC_DIR: z.string().default(""),
  /**
   * Where the hashed files of earlier builds (`assets/`) are kept, so a tab
   * still running one can load its lazy chunks after a deploy (ADR-110).
   * Empty: only the current build is served.
   */
  STATIC_HISTORY_DIR: z.string().default(""),

  /**
   * Where uploaded question images live (F-QST-06). Files are named after
   * their sha256, so the directory is content-addressed and a backup is a
   * plain `rsync`. Relative to the working directory unless absolute.
   */
  ASSETS_DIR: z.string().default(".data/assets"),
  /**
   * The report the `backup` service writes after each dump (ADR-055): a
   * small JSON file in a directory of its own, mounted read-only here — the
   * dumps themselves never are. Empty (development, staging): the system
   * status says "not configured".
   */
  BACKUP_STATUS_FILE: z.string().default(""),
  /** The deployed commit, baked into the image by CI (Dockerfile); empty elsewhere. */
  COMMIT_SHA: z.string().default(""),
  COMMIT_DATE: z.string().default(""),
  /** Hard cap on one uploaded image, in bytes (PLAN-MVP §4.2: 5 MB). */
  ASSETS_MAX_BYTES: z.coerce.number().int().min(1024).max(50_000_000).default(5_000_000),
  /** Hard cap on the scan of a paper copy, in bytes (ADR-125 §15: 25 MB). */
  PAPER_SCAN_MAX_BYTES: z.coerce.number().int().min(1024).max(100_000_000).default(25_000_000),
  /** Hard cap on one document of a course's library, in bytes (ADR-144: 50 MB). */
  DOCUMENT_MAX_BYTES: z.coerce.number().int().min(1024).max(100_000_000).default(DEFAULT_DOCUMENT_MAX_BYTES),

  /**
   * The Typst binary every PDF is compiled with (ADR-125 §1): a name looked
   * up on PATH or an absolute path. The image installs a pinned static one
   * (`scripts/fetch-typst.mjs`); without it the PDF buttons are hidden and a
   * PDF route answers `503 pdf_unavailable` (ADR-125 §3).
   */
  TYPST_BIN: z.string().trim().min(1).default("typst"),
  /** The most one compile may take before it is killed (ADR-125 §2). */
  PDF_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(60_000).default(20_000),
  /**
   * The address space one compile may reserve, through `prlimit --as` where
   * the host has it (ADR-125 §2). Address space, not resident memory: Typst
   * maps more than it touches, and 128 MB is too little for its threads.
   */
  PDF_MAX_MEMORY_MB: z.coerce.number().int().min(256).max(4096).default(1024),

  /**
   * Skip the job queue entirely. The tests point the API at a database that
   * is not there on purpose (`app.test.ts` checks that /healthz degrades
   * instead of crashing), and pg-boss answers that by retrying the
   * connection and printing an ECONNREFUSED stack trace every time. There is
   * nothing to diagnose in those traces and they drown the real output, so
   * the test helpers set this flag and `startJobs` returns cleanly.
   */
  JOBS_DISABLED: flag(),

  /**
   * The account lifecycle (ADR-117 §3, §10): `1` lets the daily
   * `accounts.lifecycle` task send the inactivity notices and reminders and
   * pseudonymize the accounts whose notice is a year old. `0`, the default,
   * makes it do nothing: off on staging and on a workstation, whose mailer
   * may only log, so nobody's account goes without the e-mail that announced
   * it. Production turns it on when the operator decides.
   */
  ACCOUNT_LIFECYCLE: z
    .enum(["0", "1"])
    .default("0")
    .transform((v) => v === "1"),

  /**
   * Surveys (ADR-153), off unless set: read only through {@link surveysOn}.
   * Until the results screens exist a teacher could close a survey and find
   * nothing, so the feature stays off in production while it is built, and
   * on on staging. Off, the `survey` module is not registered: its routes
   * answer the 404 of a route that does not exist, and the public
   * configuration tells the web app to offer nothing of it.
   */
  SURVEYS: flag(),

  /** Deadline ticker period, in milliseconds (docs/spec/05, 5.4). */
  TICK_MS: z.coerce.number().int().min(100).max(600_000).default(1000),

  // --- OIDC: local Keycloak in dev, Switch edu-ID in production. ---
  OIDC_ISSUER: z.string().default("http://localhost:8080/realms/quiz-dev"),
  OIDC_CLIENT_ID: z.string().default("quiz"),
  OIDC_CLIENT_SECRET: z.string().default("dev-secret-not-for-production"),
  /**
   * `private_key_jwt` client authentication (recommended by SWITCH):
   * path to a PKCS8 private key whose public JWK is registered in the
   * Resource Registry. Empty = client_secret (dev Keycloak).
   */
  OIDC_PRIVATE_KEY_PATH: z.string().default(""),
  OIDC_PRIVATE_KEY_KID: z.string().default("quiz-eduid-2026"),

  /**
   * Development login (`GET /app/auth/dev`): a persona picker that opens a
   * normal session without any identity provider. NEVER in production — see
   * the refusal below, which is the same mechanism as the dev-value one.
   */
  AUTH_DEV_LOGIN: flag(),

  /**
   * Attested kiosk stations (ADR-051 §5). `off` — the default — means no
   * kiosk path at all: the kiosk routes answer 404 and an exam is not offered
   * the setting. `google` checks each station with Chrome Verified Access;
   * `mock` accepts `mock:<device id>` for development and the end-to-end
   * tests and, like the development login, is refused in production below.
   */
  KIOSK_ATTESTATION: z.enum(["google", "mock", "off"]).default("off"),
  /**
   * Kiosk stations for supervised projects (ADR-089, amendment of
   * 2026-11-15, point 1), off by default: read only through
   * {@link kioskProjectsOn}. It gates NEW choices of a level that accepts a
   * station; a project that already holds one keeps it, and its stations
   * keep working. The kill switch stays `KIOSK_ATTESTATION=off`. On in
   * production since 2026-11-15, the owner's decision (ADR-089, Status).
   */
  KIOSK_PROJECTS: flag(),
  /**
   * The `google` attestation (ADR-051 §5, N-SEC-19). The key file is the
   * Verified Access service account's JSON key — a secret, kept outside the
   * repository and the database (ADR-010), read only when a token is needed;
   * the access token it buys lives in memory only. The customer id is the
   * Workspace whose Chromebooks are admitted, the enrollment domain Google's
   * `expectedIdentity`, and the extension id the companion extension the
   * `/kiosk` page talks to. In production all four are required with
   * `google` (below).
   */
  KIOSK_VA_KEY_FILE: z.string().trim().default(""),
  KIOSK_GOOGLE_CUSTOMER_ID: z.string().trim().default(""),
  KIOSK_ENROLLMENT_DOMAIN: z.string().trim().default(""),
  KIOSK_EXTENSION_ID: z.string().trim().default(""),

  /**
   * Safe Exam Browser's Config Key header, checked on every request of a
   * `seb` session (ADR-051 §3). Off — the default — a mismatch is only
   * audited (`auth.seb_config_key_mismatch`) and the request proceeds; on,
   * the request is anonymous. Turned on once a real SEB has been seen sending
   * the header on `fetch` and `EventSource` (proof B). The launch refuses a
   * bad header either way.
   */
  SEB_CONFIG_KEY_ENFORCE: flag(),
  /**
   * Hosts every `.seb` Quiz builds lets SEB's URL filter reach beside Quiz's
   * own (and, for a project, the workspace portal's): a comma-separated list
   * of host names, `*` wildcards allowed (`*.eduid.ch`), never a scheme or a
   * path (D21, M6-07). Empty by default; an evaluation's file is then the
   * one ADR-027 pinned, byte for byte.
   */
  SEB_EXTRA_ALLOWED_HOSTS: z
    .string()
    .default("")
    .transform(csvList)
    .refine((hosts) => hosts.every((h) => /^[a-z0-9*]([a-z0-9*.-]*[a-z0-9*])?(:\d{1,5})?$/.test(h)), {
      message: "host names only, comma-separated (no scheme, no path)",
    })
    // `*` or `*.*` would open SEB's URL filter to the whole web.
    .refine((hosts) => hosts.every((h) => /[a-z0-9]/.test(h.split(":")[0]!)), {
      message: "a host made of wildcards only opens every site",
    }),

  /** Signs the login state cookies (not the sessions, which live in the database). */
  COOKIE_SECRET: z.string().min(16).default("dev-cookie-secret-change-me"),
  /**
   * Session idle timeout (12 h by default). Sessions renew while in use
   * (sliding expiry), so this bounds the inactivity gap, not the total
   * signed-in time. 720 h = 30 days.
   */
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(12),
  /**
   * The absolute bound on a session, from its creation (audit 2026-10-10,
   * §6): the sliding renewal never carries it past this, and a session that
   * reached it is ended at its next request however recently it was used.
   * 720 h = 30 days; at most a year.
   */
  SESSION_MAX_AGE_HOURS: z.coerce.number().int().min(1).max(8760).default(720),
  /**
   * Code runner (PLAN-MVP §1.7, decision D14). `stub` everywhere until a
   * machine with Podman exists: `run()` throws `RunnerUnavailable`, grading
   * degrades to a proposed grade, and nothing blocks. `http` talks to the
   * runner service and then `RUNNER_URL` is required.
   */
  RUNNER_MODE: z.enum(["stub", "http"]).default("stub"),
  RUNNER_URL: z.string().default(""),
  /**
   * Shared secret sent as `Authorization: Bearer` to the runner (ADR-016).
   * The runner lives on another machine in production, behind TLS: the
   * token is what keeps it from being a free compute service for whoever
   * finds the address. Required in production when `RUNNER_MODE=http`.
   */
  RUNNER_TOKEN: z.string().default(""),
  /**
   * The most an INTERACTIVE run may take once the runner starts it (a Run
   * click, a teacher's preview run, the wand's settle), compilation and every
   * case included: sent as the request's `budgetMs`, which the runner
   * enforces by reporting the cases past it as timed out. A grading run gets
   * its full budget. The API waits that budget plus a queue allowance
   * (`modules/runner/http.ts`, ADR-101). At least 26 s: a 20 s build and
   * three round trips, or the ceiling would cut every build short.
   */
  RUNNER_TIMEOUT_MS: z.coerce.number().int().min(26_000).max(120_000).default(30_000),
  /**
   * Interactive runs of ONE evaluation in the runner at once (N-SEC-07's
   * per-evaluation limit, ADR-101): past it a student's Run answers "busy,
   * try again in a moment" and spends nothing of their budget. In memory,
   * like `inFlight` (ADR-001: one process). The product owner sets the
   * value against the runner's `RUNNER_CONCURRENCY`.
   */
  RUNNER_RUNS_PER_EVALUATION: z.coerce.number().int().min(1).max(64).default(RUNS_PER_EVALUATION),
  /**
   * Runner jobs of the background grading (`grading.runner`) this process
   * runs at once (ADR-067). An exercise grades every hand-in while it runs,
   * and the runner serves the grading and the students' Run clicks from ONE
   * queue of its own (`RUNNER_CONCURRENCY`): one grading run at a time
   * leaves the other slots to the students.
   */
  GRADING_RUNNER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),

  /**
   * LLM grading (F-GRADE-02, ADR-045, ADR-063). `none` — the default —
   * grades through the gateway (`LLM_KEY_SECRET` below) when it is on and
   * holds a key; with the gateway off, nothing is sent to any model and an
   * answer is graded by hand (`modules/llm/service.ts`). `stub` is a
   * DETERMINISTIC fake provider (a keyword count, `modules/llm/stub.ts`) that
   * lets development, the seed and the tests show AI proposals with a
   * confidence; like the development login, it is refused in production below.
   */
  LLM_PROVIDER: z.enum(["none", "stub"]).default("none"),

  /**
   * The LLM gateway (ADR-058): the MASTER key that encrypts the provider key
   * an administrator enters in the console (AES-256-GCM, `modules/llm/
   * crypto.ts`). Empty — the default — turns the gateway off: nothing can be
   * stored nor sent. A secret of ADR-010 (environment file, age vault), at
   * least 32 characters; production refuses a development value. Changing it
   * loses only the stored provider key, which is entered again. The grading
   * pass goes through this gateway too, unless `LLM_PROVIDER` is `stub`.
   */
  LLM_KEY_SECRET: z
    .string()
    .default("")
    .refine((s) => s === "" || s.length >= SECRET_MIN, `must be at least ${SECRET_MIN} characters`),
  /** The most the console may set as the daily spending cap, in USD (ADR-058 §5). */
  LLM_DAILY_CAP_MAX_USD: z.coerce.number().positive().default(100),

  /**
   * Bearer token for `GET /metrics` (Prometheus, N-OPS). Empty — the default
   * — means the endpoint is open to an ADMIN SESSION only; it is never
   * public, because the default metrics carry the process's command line,
   * versions and memory profile.
   */
  METRICS_TOKEN: z.string().default(""),

  /**
   * Super administrator: the only email managed through the environment.
   * Teachers are managed in the database, from the admin screen.
   */
  SUPER_ADMIN_EMAIL: z.string().default(""),

  /**
   * Who may sign in (ADR-028): a comma-separated list of addresses, and of
   * `@domain` entries matching a whole domain. Empty — the default, and
   * production — admits everyone the IdP authenticates. The staging
   * environment sets it, so that a copy of the production data is reached by
   * the developers only. The super administrator passes it all the same
   * (`loginRefusal`, auth/login.ts).
   */
  LOGIN_ALLOWLIST: z.string().default(""),

  /**
   * Login admission (ADR-111): bare domains, comma-separated. Empty — the
   * default — admits everyone; `eduid.ch` is refused.
   */
  LOGIN_DOMAINS: z
    .string()
    .default("")
    .transform(csvList)
    .refine((list) => !list.includes("eduid.ch"), "eduid.ch would admit every edu-ID account")
    .refine(
      (list) => list.every((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)),
      "bare domain names only (heig-vd.ch), no @, no scheme",
    ),

  /**
   * The institutions whose `staff` affiliation makes a teacher without an
   * invitation (roles.ts): the scopes of `eduPersonScopedAffiliation`,
   * comma-separated. edu-ID lets any home organization assert `staff`, so
   * an unlisted scope — and an unscoped `staff` — is not enough. HEIG-VD
   * staff arrive as `staff@hes-so.ch` (observed on production).
   */
  STAFF_AFFILIATION_DOMAINS: z
    .string()
    .default("heig-vd.ch,hes-so.ch")
    .transform(csvList),

  // --- Notification channels (ADR-030) ---

  /**
   * Transactional e-mail through Scaleway TEM, the provider of heig-classroom.
   * Without BOTH credentials the mailer runs dry: every e-mail is logged,
   * none is sent — which is what development and the tests want.
   */
  SCW_SECRET_KEY: z.string().default(""),
  SCW_DEFAULT_PROJECT_ID: z.string().default(""),
  MAIL_FROM: z.string().default("no-reply@chevallier.io"),
  MAIL_FROM_NAME: z.string().default("HEIG Quiz"),
  MAIL_REGION: z.string().default("fr-par"),

  /**
   * Microsoft Teams: the multi-tenant Entra application "HEIG Quiz"
   * (docs/development/teams.md). The users upload its Teams app themselves;
   * its one permission, `TeamsActivity.Send.User`, is resource-specific and
   * consented by each user at install — no tenant administrator is involved.
   * The channel exists only when both are set; otherwise the settings say
   * Teams is not available and its routes answer 404 or 503.
   */
  TEAMS_CLIENT_ID: z.string().trim().default(""),
  TEAMS_CLIENT_SECRET: z.string().trim().default(""),
  /**
   * The Microsoft 365 organizations (Entra tenant ids, comma-separated)
   * whose Teams accounts may be linked: the tab mints no link for anyone
   * else, and the link page refuses it again. EMPTY ADMITS EVERY TENANT —
   * anybody who uploads the app could then send a HEIG user a link to their
   * own Teams account — which is acceptable for a test app and nowhere else (ADR-030).
   * Parsed once, here, into lower-cased ids; `tenantAllowed` (teamsLink.ts)
   * is the one reader.
   */
  TEAMS_ALLOWED_TENANTS: z
    .string()
    .default("")
    .transform(csvList),

  // --- GitHub (ADR-035, N-SEC-16) ---

  /**
   * Quiz's OWN GitHub App (decision D23): never heig-classroom's, and in
   * staging a separate App on a test organization (N-SEC-18). No App id
   * — the default — means the GitHub features are off and everything else
   * starts as usual. The key is a PEM file outside the repository and the
   * database (ADR-010); its path is made absolute below.
   */
  GITHUB_APP_ID: z.string().trim().default(""),
  GITHUB_APP_PRIVATE_KEY_PATH: z.string().trim().default(""),
  /** The App's URL name: the install link, and the bot login `<slug>[bot]`. */
  GITHUB_APP_SLUG: z.string().trim().default(""),
  /** HMAC key of `/webhooks/github` (N-SEC-17). */
  GITHUB_WEBHOOK_SECRET: z.string().trim().default(""),
  /** The App's own user-to-server OAuth, for account linking (no OAuth App). */
  GITHUB_APP_CLIENT_ID: z.string().trim().default(""),
  GITHUB_APP_CLIENT_SECRET: z.string().trim().default(""),

  // --- Online workspace portal (apps/codespace, ADR-047) ---

  /**
   * The portal's base URL. Empty (the default) means the feature does not
   * exist: its routes answer 404 and its jobs do nothing. Set, it needs the
   * secret below, in every environment (see `loadConfig`).
   */
  CODESPACE_URL: z
    .string()
    .trim()
    .default("")
    .refine((v) => v === "" || /^https?:\/\/[^\s/]+/i.test(v), "must be an http(s) URL"),
  /**
   * HS256 key shared with the portal, for the launch and service tokens
   * (M6-01). Environment only (ADR-010): never in the database, a payload or
   * a log. At least `SECRET_MIN` characters.
   */
  CODESPACE_LAUNCH_SECRET: z.string().trim().default(""),
});

/**
 * Production refusals of the short secrets (audit L19): the cookie signing
 * key, and the runner and metrics bearers when they are in use. Every one in
 * one message, so an operator fixes the file once.
 */
function shortSecrets(env: AppConfig): string[] {
  const inUse = [
    ["COOKIE_SECRET", env.COOKIE_SECRET],
    ...(env.RUNNER_MODE === "http" ? [["RUNNER_TOKEN", env.RUNNER_TOKEN.trim()] as const] : []),
    ...(env.METRICS_TOKEN === "" ? [] : [["METRICS_TOKEN", env.METRICS_TOKEN] as const]),
  ] as const;
  return inUse.filter(([, value]) => value.length < SECRET_MIN).map(([key]) => key);
}

/**
 * Production refusals of the GitHub App (N-SEC-16). No App id: GitHub is
 * off, nothing to refuse. With one, a key that cannot be read, a missing
 * slug or OAuth client, or a brute-forceable webhook secret fail later, on a student's
 * repository: refuse them at boot. Returns the reason, or null.
 */
function githubRefusal(env: AppConfig): string | null {
  if (env.GITHUB_APP_ID === "") return null;
  if (!readableFile(env.GITHUB_APP_PRIVATE_KEY_PATH)) {
    return "GITHUB_APP_PRIVATE_KEY_PATH must be a readable key file";
  }
  if (env.GITHUB_APP_SLUG === "") return "GITHUB_APP_SLUG is required";
  // The account link's code exchange (F-GH-05, M2-03).
  if (env.GITHUB_APP_CLIENT_ID === "" || env.GITHUB_APP_CLIENT_SECRET === "") {
    return "GITHUB_APP_CLIENT_ID and GITHUB_APP_CLIENT_SECRET are required";
  }
  if (env.GITHUB_WEBHOOK_SECRET.length < SECRET_MIN) {
    return `GITHUB_WEBHOOK_SECRET must be at least ${SECRET_MIN} characters`;
  }
  return null;
}

function readableFile(path: string): boolean {
  if (path === "") return false;
  try {
    accessSync(resolve(path), constants.R_OK);
    return statSync(resolve(path)).isFile();
  } catch {
    return false;
  }
}

export type AppConfig = z.infer<typeof EnvSchema>;

/** `pglite://<dir>` → the resolved data directory; null for a real Postgres. */
export function pgliteDir(databaseUrl: string): string | null {
  if (!databaseUrl.startsWith("pglite://")) return null;
  const raw = databaseUrl.slice("pglite://".length) || ".data/pglite";
  return resolve(raw);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  if (parsed.data.NODE_ENV === "production") {
    // With `private_key_jwt` (edu-ID) the client secret is never sent, so its
    // dev default is not a secret in use and is not what to refuse.
    const secretsInUse = [
      ...(parsed.data.OIDC_PRIVATE_KEY_PATH
        ? []
        : [["OIDC_CLIENT_SECRET", "not-for-production"] as const]),
      ["COOKIE_SECRET", "change-me"] as const,
      ["LLM_KEY_SECRET", "change-me"] as const,
    ];
    for (const [key, marker] of secretsInUse) {
      if (parsed.data[key].includes(marker)) {
        throw new Error(`Invalid configuration: dev ${key} forbidden in production`);
      }
    }
    // A persona picker in production is an open door, whatever the reason
    // given for turning it on: refuse to boot rather than serve it.
    if (parsed.data.AUTH_DEV_LOGIN) {
      throw new Error("Invalid configuration: dev AUTH_DEV_LOGIN forbidden in production");
    }
    // A station nobody attested is a laptop that says it is a station: the
    // mock attestation is a development fixture, whatever the reason given.
    if (parsed.data.KIOSK_ATTESTATION === "mock") {
      throw new Error("Invalid configuration: dev KIOSK_ATTESTATION (mock) forbidden in production");
    }
    // A `google` attestation that cannot run would answer "unavailable" to
    // every station, and one without the customer id would admit none: refuse
    // to start rather than discover it on the day of an exam.
    // Every problem in one message: an operator fixes the file once.
    if (parsed.data.KIOSK_ATTESTATION === "google") {
      const problems = [
        ...(readable(parsed.data.KIOSK_VA_KEY_FILE) ? [] : ["KIOSK_VA_KEY_FILE is unreadable"]),
        ...(["KIOSK_GOOGLE_CUSTOMER_ID", "KIOSK_ENROLLMENT_DOMAIN", "KIOSK_EXTENSION_ID"] as const)
          .filter((key) => parsed.data[key] === "")
          .map((key) => `${key} is missing`),
      ];
      if (problems.length > 0) {
        throw new Error(`Invalid configuration (KIOSK_ATTESTATION=google): ${problems.join("; ")}`);
      }
    }
    // A grade no model produced must never reach a real student: the stub
    // provider is a development fixture, whatever the reason given.
    if (parsed.data.LLM_PROVIDER === "stub") {
      throw new Error("Invalid configuration: dev LLM_PROVIDER (stub) forbidden in production");
    }
    // The embedded database is a single-process file store with no backup
    // path: it is a development convenience, never a deployment.
    if (pgliteDir(parsed.data.DATABASE_URL)) {
      throw new Error("Invalid configuration: dev DATABASE_URL (pglite) forbidden in production");
    }
    // An empty tenant list admits every Microsoft 365 organization: fine for
    // a test app, never in production (ADR-030, consent phishing).
    if (teamsEnabled(parsed.data) && parsed.data.TEAMS_ALLOWED_TENANTS.length === 0) {
      throw new Error("Invalid configuration: TEAMS_ALLOWED_TENANTS is required in production when Teams is on");
    }
    // A GitHub App whose key cannot be read, whose webhook secret can be
    // brute-forced or whose slug is unknown fails later, on a student's
    // repository: refuse it at boot instead (N-SEC-16).
    const github = githubRefusal(parsed.data);
    if (github) throw new Error(`Invalid configuration: ${github}`);
    const short = shortSecrets(parsed.data);
    if (short.length > 0) {
      throw new Error(`Invalid configuration: ${short.join(", ")} must be at least ${SECRET_MIN} characters in production`);
    }
  }
  // An idle timeout longer than the absolute bound would never be reached:
  // a configuration that says two contradictory things is refused.
  if (parsed.data.SESSION_TTL_HOURS > parsed.data.SESSION_MAX_AGE_HOURS) {
    throw new Error("Invalid configuration: SESSION_TTL_HOURS must not exceed SESSION_MAX_AGE_HOURS");
  }
  // A portal URL without a signing key would mint nothing the portal accepts
  // (or, worse, a guessable one): refused in development too. The answer
  // there is to leave both unset (the feature is off) or set a real secret.
  if (parsed.data.CODESPACE_URL !== "" && parsed.data.CODESPACE_LAUNCH_SECRET.length < SECRET_MIN) {
    throw new Error(
      `Invalid configuration: CODESPACE_URL requires CODESPACE_LAUNCH_SECRET of at least ${SECRET_MIN} characters`,
    );
  }
  // `http` without an address is a runner that is silently never called: the
  // process refuses to start rather than grade every code question by hand
  // without saying so.
  if (parsed.data.RUNNER_MODE === "http" && parsed.data.RUNNER_URL.trim() === "") {
    throw new Error("Invalid configuration: RUNNER_URL is required when RUNNER_MODE=http");
  }
  // A runner reached over the network without a token would answer anyone:
  // in production the two sides must share one (ADR-016).
  if (
    parsed.data.NODE_ENV === "production" &&
    parsed.data.RUNNER_MODE === "http" &&
    parsed.data.RUNNER_TOKEN.trim() === ""
  ) {
    throw new Error("Invalid configuration: RUNNER_TOKEN is required when RUNNER_MODE=http");
  }
  return {
    ...parsed.data,
    // Empty means "the SPA is served where the API is" (production).
    WEB_URL: (parsed.data.WEB_URL || parsed.data.PUBLIC_URL).replace(/\/+$/, ""),
    PUBLIC_URL: parsed.data.PUBLIC_URL.replace(/\/+$/, ""),
    // Made absolute at load time, like the PEM path below: the asset store
    // must not follow the process around.
    ASSETS_DIR: resolve(parsed.data.ASSETS_DIR),
    RUNNER_URL: parsed.data.RUNNER_URL.trim().replace(/\/+$/, ""),
    CODESPACE_URL: parsed.data.CODESPACE_URL.replace(/\/+$/, ""),
    RUNNER_TOKEN: parsed.data.RUNNER_TOKEN.trim(),
    SCW_SECRET_KEY: parsed.data.SCW_SECRET_KEY.trim(),
    SCW_DEFAULT_PROJECT_ID: parsed.data.SCW_DEFAULT_PROJECT_ID.trim(),
    SUPER_ADMIN_EMAIL: parsed.data.SUPER_ADMIN_EMAIL.trim().toLowerCase(),
    LOGIN_ALLOWLIST: csvList(parsed.data.LOGIN_ALLOWLIST).join(","),
    // PEM path made absolute at load time: the process no longer depends on
    // its launch directory (ADR-010, secret in a file).
    OIDC_PRIVATE_KEY_PATH: parsed.data.OIDC_PRIVATE_KEY_PATH
      ? resolve(parsed.data.OIDC_PRIVATE_KEY_PATH)
      : "",
    GITHUB_APP_PRIVATE_KEY_PATH: parsed.data.GITHUB_APP_PRIVATE_KEY_PATH
      ? resolve(parsed.data.GITHUB_APP_PRIVATE_KEY_PATH)
      : "",
    KIOSK_VA_KEY_FILE: parsed.data.KIOSK_VA_KEY_FILE ? resolve(parsed.data.KIOSK_VA_KEY_FILE) : "",
  };
}

/** A path this process can read; an empty one is not. */
function readable(path: string): boolean {
  if (path === "") return false;
  try {
    accessSync(resolve(path), constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/** Scaleway credentials present: e-mails are really sent (otherwise logged). */
export function mailEnabled(
  config: Pick<AppConfig, "SCW_SECRET_KEY" | "SCW_DEFAULT_PROJECT_ID">,
): boolean {
  return config.SCW_SECRET_KEY !== "" && config.SCW_DEFAULT_PROJECT_ID !== "";
}

/** The Teams channel exists: its Entra application is configured (ADR-030). */
export function teamsEnabled(config: Pick<AppConfig, "TEAMS_CLIENT_ID" | "TEAMS_CLIENT_SECRET">): boolean {
  return config.TEAMS_CLIENT_ID !== "" && config.TEAMS_CLIENT_SECRET !== "";
}

/**
 * THE predicate of `KIOSK_PROJECTS` (ADR-089, amendment of 2026-11-15,
 * point 1): kiosk stations exist at all, and are offered to projects. Read
 * in exactly two places — the setting's write (a change TO a level that
 * accepts a station is `422 kiosk_unavailable` otherwise) and the staff's
 * work-mode payload (`kioskOffered`). Nothing of a station's path reads it:
 * the flag gates new choices, it is not a kill switch.
 */
export function kioskProjectsOn(config: Pick<AppConfig, "KIOSK_ATTESTATION" | "KIOSK_PROJECTS">): boolean {
  return config.KIOSK_ATTESTATION !== "off" && config.KIOSK_PROJECTS;
}

/** THE predicate of `SURVEYS` (ADR-153): the `survey` module is registered, and the web app offers surveys. */
export function surveysOn(config: Pick<AppConfig, "SURVEYS">): boolean {
  return config.SURVEYS;
}

/**
 * Whether a login revealing `emails` (normalized) passes the staging
 * allowlist. An empty allowlist admits everyone; otherwise one address must
 * be listed, or belong to a listed `@domain`.
 */
export function loginAllowed(config: AppConfig, emails: readonly string[]): boolean {
  if (config.LOGIN_ALLOWLIST === "") return true;
  const entries = new Set(config.LOGIN_ALLOWLIST.split(","));
  return emails.some((email) => {
    const at = email.lastIndexOf("@");
    return entries.has(email) || (at > 0 && entries.has(email.slice(at)));
  });
}
