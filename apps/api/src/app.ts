import { existsSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import fastifyCookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { sql } from "drizzle-orm";
import { collectDefaultMetrics, Gauge, Registry } from "prom-client";

import { AvatarMime, BUILD_HEADER, type HealthProbe } from "@quiz/contracts";
import type { Clock } from "./clock.js";
import { registerReadTrace } from "./audit.js";
import { githubLinkPlugin } from "./auth/githubLink.js";
import { authPlugin } from "./auth/plugin.js";
import { sameSecret } from "./auth/secret.js";
import { requestLog } from "./redact.js";
import { retainAssets } from "./staticHistory.js";
import { systemClock } from "./clock.js";
import { surveysOn, type AppConfig } from "./config.js";
import { registerSecurityHeaders } from "./csp.js";
import { createDb } from "./db/client.js";
import { publish } from "./events.js";
import { githubApp } from "./github/app.js";
import { registerHttpMetrics } from "./httpMetrics.js";
import { activityPlugin } from "./modules/activity/routes.js";
import { Unauthenticated, unauthenticated } from "./modules/http.js";
import { accountPlugin } from "./modules/account/routes.js";
import { adminPlugin } from "./modules/admin/routes.js";
import { createPresenceRecorder } from "./modules/presence/service.js";
import { adminGuard } from "./modules/guards.js";
import { avatarPlugin } from "./modules/avatar.js";
import { registerCodespaceJobs } from "./modules/codespace/jobs.js";
import { codespacePlugin } from "./modules/codespace/routes.js";
import { conceptPlugin } from "./modules/concept/routes.js";
import { codespaceOn } from "./modules/codespace/service.js";
import { drillPlugin } from "./modules/drill/routes.js";
import { registerDrillHooks } from "./modules/drill/service.js";
import { evaluationPlugin } from "./modules/evaluation/routes.js";
import { registerGithubJobs } from "./modules/github/jobs.js";
import { githubPlugin } from "./modules/github/routes.js";
import { gradingPlugin } from "./modules/grading/routes.js";
import { registerGradingJobs } from "./modules/grading/jobs.js";
import { gradebookPlugin } from "./modules/gradebook/routes.js";
import { insightsPlugin } from "./modules/insights/routes.js";
import { groupPlugin } from "./modules/group/routes.js";
import { registerJournalJobs } from "./modules/journal/jobs.js";
import { journalPlugin } from "./modules/journal/routes.js";
import { createKioskAttestor } from "./modules/kiosk/attestation.js";
import { registerKioskJobs } from "./modules/kiosk/jobs.js";
import { kioskPlugin } from "./modules/kiosk/routes.js";
import { livePlugin } from "./modules/live/routes.js";
import { assistPlugin } from "./modules/assist/routes.js";
import { bundledChangelog } from "./modules/changelog/bundle.js";
import { changelogPlugin } from "./modules/changelog/routes.js";
import { syncChangelog } from "./modules/changelog/service.js";
import { llmPlugin } from "./modules/llm/routes.js";
import { createLlm, LlmGateway } from "./modules/llm/service.js";
import { previewPlugin } from "./modules/preview/routes.js";
import { mcpPlugin } from "./modules/mcp/routes.js";
import { registerNotificationJobs } from "./modules/notifications/jobs.js";
import { notificationsPlugin } from "./modules/notifications/routes.js";
import { orgPlugin } from "./modules/org/routes.js";
import { pollPlugin } from "./modules/poll/routes.js";
import { privacyPlugin } from "./modules/privacy/routes.js";
import { registerProjectJobs } from "./modules/project/jobs.js";
import { registerPollJobs } from "./modules/poll/ai.js";
import { registerSurveyJobs } from "./modules/survey/jobs.js";
import { projectPlugin } from "./modules/project/routes.js";
import { poolPlugin } from "./modules/pool/routes.js";
import { readableAssets } from "./modules/pool/service.js";
import { flushCoalescers, openStreamCount } from "./modules/realtime/bus.js";
import { realtimePlugin } from "./modules/realtime/routes.js";
import { paperPlugin } from "./modules/paper/routes.js";
import { libraryPlugin } from "./modules/library/routes.js";
import { resultsPlugin } from "./modules/results/routes.js";
import { createRunner } from "./modules/runner/index.js";
import { statsPlugin } from "./modules/stats/routes.js";
import { surveyPlugin } from "./modules/survey/routes.js";
import { trainingPlugin } from "./modules/training/routes.js";
import { registerSystemJobs } from "./modules/system/jobs.js";
import { healthz, seedScheduledTasks } from "./modules/system/service.js";
import { startJobs, type JobQueue } from "./jobs.js";
import { startTicker } from "./ticker.js";
import { PdfService } from "./typst/service.js";


/** A file of pdf.js's data, under `pdfjs/<version>/` (ADR-144 §6). */
const PDFJS_FILE = /[\\/]pdfjs[\\/][^\\/]+[\\/]/;

export interface AppDeps {
  config: AppConfig;
  /**
   * The server clock (invariant 5). Production passes nothing and gets the
   * system clock; a test passes a `TestClock` and drives every deadline,
   * grace window and pause shift without waiting for the wall clock.
   */
  clock?: Clock;
}

export async function buildApp({ config, clock }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // Never put credentials in the logs.
      redact: ["req.headers.authorization", "req.headers.cookie", 'req.headers["x-api-key"]'],
      // Nor a one-time secret carried by a URL (`redact.ts`).
      serializers: { req: requestLog },
    },
    // ONE hop, named by its address (ADR-009, `TRUSTED_PROXIES`). `true`
    // would make `req.ip` the LEFT-MOST X-Forwarded-For entry, which is the
    // value the client itself sent — Caddy appends, it does not replace —
    // and the `ipAllowlist` of F-EVAL-12 would be one header away.
    trustProxy: config.TRUSTED_PROXIES,
  });

  const handle = createDb(config.DATABASE_URL, app.log);
  app.decorate("db", handle.db);
  app.decorate("clock", clock ?? systemClock);
  // The build's commit, named once in every export's provenance (ADR-121 §5); null when unknown.
  app.decorate("commitSha", config.COMMIT_SHA || null);
  // One runner for the whole process, chosen once by RUNNER_MODE. Everything
  // that grades code takes `app.runner` and never reads the configuration.
  app.decorate("runner", createRunner(config));
  // The gateway of ADR-058: off without LLM_KEY_SECRET, else a real model
  // with the key an administrator stored, logged and capped.
  const llmGateway = new LlmGateway({ db: handle.db, clock: clock ?? systemClock, config });
  app.decorate("llmGateway", llmGateway);
  // The grading service (ADR-063): the stub of LLM_PROVIDER, else the gateway's; null sends nothing.
  app.decorate("llm", createLlm(config, llmGateway));
  // The PDF renderer (ADR-125): its probe runs once, at boot (`server.ts`) or on first use.
  app.decorate(
    "pdf",
    new PdfService(config, app.log, (ids, reader) => readableAssets(handle.db, config.ASSETS_DIR, ids, reader)),
  );
  // At most one station attestor, chosen once by KIOSK_ATTESTATION (ADR-051);
  // null is `off`, and then no kiosk route exists. A test may swap it.
  app.decorate("kioskAttestor", createKioskAttestor(config, app.log));
  // ADR-107: the hours of activity, written beside the requests, never in their way.
  app.decorate("sitePresence", createPresenceRecorder(handle.db, app.log));
  app.addHook("onClose", async () => {
    // Anything still inside a coalescing window is emitted before the bus
    // goes away, so a shutdown never eats the last dashboard frame.
    flushCoalescers();
    await app.sitePresence.settled();
    await handle.close();
  });

  // A 5xx must never carry the failure detail to the browser: Drizzle wraps
  // every pg failure in a `Failed query: <SQL>\nparams: <values>` message and
  // Fastify's default handler puts that message in the body. Same `{error}`
  // shape as the routes, no `message`: there is nothing actionable to say to
  // the caller. `cause` is logged next to `err` because pino's serializer
  // folds the cause chain into the message but drops the cause's own fields
  // — and for pg those (SQLSTATE `code`, `severity`) are the diagnosis.
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err instanceof Unauthenticated) return unauthenticated(reply);
    const status = err.statusCode ?? 500;
    if (status < 500) return reply.send(err);
    req.log.error({ err, cause: err.cause }, "request failed");
    return reply.code(status).send({ error: "internal_error" });
  });

  // The CSP and the framing header, on every response (N-SEC-02, `csp.ts`).
  registerSecurityHeaders(app, config.CODESPACE_URL);

  // The scrape registry, and the HTTP metrics fed by a hook that must come
  // before every route (N-OPS-02, `httpMetrics.ts`).
  const registry = new Registry();
  registerHttpMetrics(app, registry);
  // Issue #875: the window of the audited reads, one for every plugin.
  registerReadTrace(app);

  // Roster import: the CSV arrives as-is in req.body.
  app.addContentTypeParser(["text/csv", "text/plain"], { parseAs: "string" }, (_req, body, done) =>
    done(null, body),
  );
  // Avatars: raw binary image (<= 1 MB, default Fastify limit). The accepted
  // set is `AvatarMime`, the same one `modules/avatar.ts` enforces (B-19).
  app.addContentTypeParser([...AvatarMime.options], { parseAs: "buffer" }, (_req, body, done) =>
    done(null, body),
  );
  // Server-rendered HTML forms (the development persona picker is the only
  // one): a plain field map, no nesting, no array syntax.
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_req, body, done) => {
      try {
        done(null, Object.fromEntries(new URLSearchParams(body as string)));
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  // Every successful HTTP mutation under a SHARED scope emits an SSE refresh
  // hint (ADR-005): a pool, a classroom or a course is read by people who did
  // not do the write, and that is the whole point of a hint.
  //
  // There is deliberately NO catch-all `else`. A hint addressed to the
  // actor's own `user:<id>` topic reaches the very tab that issued the
  // request, `useLiveUpdates` answers any hint with `invalidateQueries()`, and
  // a route that is a READ BEHIND A POST then re-issues itself for ever.
  // `POST /evaluations/:id/attempt` is exactly that shape (deviation W5-14:
  // the student asks, the server decides lobby or player), and the fallback
  // turned "Start now" into ~215 requests per second on the student's tab,
  // each invalidation cancelling the in-flight refetch so the lobby never
  // advanced. `config: { readOnly: true }` still exists for the same family
  // one scope up (`POST /questions/:id/preview`, `/try`).
  //
  // The `else` bucket was audited route by route before it went. Most of it
  // already publishes its own, better-addressed hint — the question and
  // category routes through `poolChanged`, the evaluation ones through
  // `evaluationChanged`/`stateChanged`, the grading and release ones through
  // `gradingChanged`/`resultsChanged` — and every screen invalidates its own
  // queries after its own mutation anyway. The four that had nothing left say
  // so themselves now: `PATCH /me` and the avatar (the actor's own topic, and
  // safe because they only refresh GETs), the admin teacher list (`admin`,
  // which reaches every administrator and not just the actor), and
  // `POST /pools`, whose brand-new pool has no `pool:<id>` subscriber yet.
  //
  // A route that publishes its own, better-addressed hints says so
  // (`config.ownHints`, `realtime/bus.ts#ownHints`) and is skipped: a
  // classroom's projects, group sets and gradebook hint the course's staff
  // and the students concerned, NEVER `classroom:<id>`, which every student
  // of the classroom hears (N-SEC-20; audit 2026-10-10, §6).
  app.addHook("onResponse", async (req, reply) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
    if (reply.statusCode >= 400 || !req.user) return;
    if (req.routeOptions.config.readOnly || req.routeOptions.config.ownHints) return;
    const pool = /^\/app\/api\/pools\/([0-9a-f-]{36})/.exec(req.url);
    const classroom = /^\/app\/api\/classrooms\/([0-9a-f-]{36})/.exec(req.url);
    const course = /^\/app\/api\/courses\/([0-9a-f-]{36})/.exec(req.url);
    if (pool) publish("mutation", [`pool:${pool[1]}`]);
    else if (classroom) publish("mutation", [`classroom:${classroom[1]}`]);
    else if (course) publish("mutation", [`course:${course[1]}`, `teacher:${req.user.id}`]);
    else if (req.url.startsWith("/app/api/courses")) publish("mutation", [`teacher:${req.user.id}`]);
  });

  // ADR-110: the build the API runs, so a tab of an older one knows it is
  // stale. A signed-in caller only: `/healthz` and a signed-out answer never
  // name the commit (audit L21).
  if (config.COMMIT_SHA) {
    app.addHook("onSend", async (req, reply) => {
      if (req.user && /^\/(app\/)?api\//.test(req.url)) reply.header(BUILD_HEADER, config.COMMIT_SHA);
    });
  }

  await app.register(fastifyCookie, { secret: config.COOKIE_SECRET });
  await app.register(authPlugin, { config });
  await app.register(realtimePlugin);
  await app.register(adminPlugin, { config });
  await app.register(llmPlugin, { config });
  // The teacher assistant (ADR-080): its corpus loaded once, at boot.
  await app.register(assistPlugin, { config });
  await app.register(avatarPlugin);
  await app.register(changelogPlugin);
  await app.register(orgPlugin, { config });
  // Without Quiz's GitHub App (D23) none of its routes exists: a 404.
  if (githubApp(config)) await app.register(githubPlugin, { config });
  // Projects drive GitHub through the App: no App, no project route (M3-02).
  if (githubApp(config)) await app.register(projectPlugin, { config });
  // The online workspace (ADR-047, M6-06): projects only, and only with a portal; otherwise a 404.
  if (githubApp(config) && codespaceOn(config)) await app.register(codespacePlugin, { config });
  // A classroom's group sets (ADR-070): always; their moves on GitHub need the App (M3-15b-2).
  await app.register(groupPlugin, { config });
  // A classroom's gradebook (F-GBOOK, ADR-074): reads the activities, needs no GitHub.
  await app.register(gradebookPlugin);
  await app.register(insightsPlugin, { config });
  await app.register(poolPlugin, { config });
  await app.register(pollPlugin, { config });
  if (app.kioskAttestor) await app.register(kioskPlugin, { config });
  await app.register(evaluationPlugin, { config });
  await app.register(activityPlugin, { config });
  // The journal: a Quiz-mode one needs no App (ADR-057); its GitHub routes do.
  await app.register(journalPlugin, { config });
  await app.register(livePlugin, { config });
  await app.register(previewPlugin);
  await app.register(gradingPlugin);
  await app.register(resultsPlugin);
  await app.register(paperPlugin, { config });
  // A course's library of documents (ADR-144): staff routes only in this first step.
  await app.register(libraryPlugin, { config });
  await app.register(statsPlugin);
  // ADR-153: off unless `SURVEYS` is set, the whole module at once.
  if (surveysOn(config)) await app.register(surveyPlugin);
  // The vocabulary of concepts (ADR-081): the registry alone, connected to nothing yet.
  await app.register(conceptPlugin);
  await app.register(drillPlugin);
  // The training course of a new teacher (ADR-105): provisioned on request, its progress derived.
  await app.register(trainingPlugin);
  // The personal data export (ADR-112): a composition of the student views above.
  await app.register(privacyPlugin, { config });
  // The end of an account's identity, by its person or an administrator (ADR-117 §5, §6).
  await app.register(accountPlugin, { config });
  // The drill listens to the release and to the end of an attempt (ADR-041
  // §1): wired here, once, never by an import's side effect.
  registerDrillHooks();
  await app.register(notificationsPlugin, { config });
  await app.register(mcpPlugin, { config });
  // GitHub account linking (M2-03): no route at all while GitHub is off.
  if (githubApp(config)) await app.register(githubLinkPlugin, { config });

  // Job queue + ticker. A database that is unreachable at boot does not kill
  // the server: healthz stays degraded until restart. Every step below only
  // logs its failure, and the ticker starts WHATEVER happened to them: the
  // live clock (invariant 5) never depends on a queue or on a registration.
  const runWorkers = config.WORKER_MODE !== "web";
  const step = async (what: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (err) {
      app.log.error({ err }, `${what} failed`);
    }
  };
  let queue: JobQueue | null = null;
  await step("job queue start — jobs disabled", async () => {
    queue = await startJobs(app, {
      databaseUrl: config.DATABASE_URL,
      embedded: handle.embedded,
      runWorkers,
      disabled: config.JOBS_DISABLED,
    });
  });
  const started: JobQueue | null = queue;
  if (started) {
    // The grading queues and their handlers (PLAN-MVP §5.4). Without a queue
    // — `JOBS_DISABLED=1`, or a database that was unreachable at boot — the
    // grading pass runs inline at the call site instead of being dropped.
    await step("grading jobs registration", () => registerGradingJobs(app, started, config));
    // The e-mail and Teams deliveries (ADR-030). Without a queue they are not
    // made at all — the bell row stands alone, nothing is sent inline.
    await step("notification jobs registration", () =>
      registerNotificationJobs(app, started, config),
    );
    // The scheduled tasks' worker (D10). Without a queue the ticker runs a
    // claimed task inline instead.
    await step("system jobs registration", () => registerSystemJobs(app, started, config));
    // A brainstorm's AI passes (ADR-072). Without a queue a pass runs inline.
    await step("poll jobs registration", () => registerPollJobs(app, started));
    // A survey's AI analysis (ADR-153 §22). Without a queue it runs inline.
    await step("survey jobs registration", () => registerSurveyJobs(app, started));
    // The close of a kiosk station's project sitting (ADR-089), whatever
    // KIOSK_ATTESTATION and KIOSK_PROJECTS say: the kill switch never stops
    // a close. Without a queue the kiosk sweep closes inline.
    await step("kiosk jobs registration", () => registerKioskJobs(app, started, config));
    // The webhook worker (M2-04), only with Quiz's App: without it there is no intake.
    if (githubApp(config)) {
      await step("github jobs registration", () => registerGithubJobs(app, started, config));
      await step("journal jobs registration", () => registerJournalJobs(app, started, config));
      await step("project jobs registration", () => registerProjectJobs(app, started, config));
      if (codespaceOn(config)) {
        await step("codespace jobs registration", () => registerCodespaceJobs(app, started, config));
      }
    }
  }
  // The rows of the scheduled catalog (D10), once. A database down at boot
  // leaves them missing: the ticker then claims nothing until a restart.
  await step("scheduled tasks seeding", () => seedScheduledTasks(app.db));
  // What's new (ADR-087): the build's entries dated by the first boot that
  // serves them. A database down at boot dates them at the next restart.
  await step("changelog sync", () => syncChangelog(app.db, bundledChangelog(), config.COMMIT_SHA || null));
  if (runWorkers) startTicker(app, config);

  // The legacy URL resolver is retired (database remediation plan §6.4), but
  // browsers cached the permanent 308s that sent classroom.chevallier.io's old
  // links here: they land on the home, not on the SPA's not-found page.
  app.get("/legacy/classroom/*", (_req, reply) => reply.redirect("/", 302));

  // Built SPA served by the monolith (ADR-009: single image, frontend included).
  if (config.STATIC_DIR && existsSync(config.STATIC_DIR)) {
    const build = resolve(config.STATIC_DIR);
    const roots = [build];
    // ADR-110: the chunks of earlier builds, served after the current one's.
    // A history that cannot be kept costs old tabs their chunks, never the boot.
    if (config.STATIC_HISTORY_DIR) {
      const history = resolve(config.STATIC_HISTORY_DIR);
      await step("static history", async () => {
        await retainAssets(build, history);
        roots.push(history);
      });
    }
    await app.register(fastifyStatic, {
      root: roots,
      // ADR-110: Vite names every file of `assets/` after its content, so it
      // never changes; `index.html` names the build, and is asked again each time.
      // pdf.js's data sits in a folder of its version (ADR-144 §6): it never changes either.
      setHeaders: (reply, path) => {
        if (path.endsWith("index.html")) reply.header("cache-control", "no-cache");
        else if (basename(dirname(path)) === "assets" || PDFJS_FILE.test(path)) {
          reply.header("cache-control", "public, max-age=31536000, immutable");
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      // SPA fallback for navigation; API surfaces keep their JSON 404, and so
      // does a missing chunk: HTML in its place crashes the tab that asked.
      // So does a missing file of pdf.js's data (`/pdfjs/`, a character map,
      // a font): HTML in its place would be parsed as one.
      const notPage = ["/app/", "/api/", "/assets/", "/pdfjs/"].some((p) => req.url.startsWith(p));
      if (req.method === "GET" && !notPage) return reply.sendFile("index.html", build);
      return reply.code(404).send({ error: "not_found" });
    });
  }

  // --- Observability ---
  collectDefaultMetrics({ register: registry });
  const dbUp = new Gauge({
    name: "quiz_database_up",
    help: "1 if the database answers SELECT 1",
    registers: [registry],
  });

  // N-OPS-02: the active real-time connections, read at scrape time.
  new Gauge({
    name: "quiz_sse_connections",
    help: "Server-sent event streams open in this process",
    registers: [registry],
    collect() {
      this.set(openStreamCount());
    },
  });

  async function checkDatabase(): Promise<boolean> {
    try {
      await handle.db.execute(sql`SELECT 1`);
      dbUp.set(1);
      return true;
    } catch {
      dbUp.set(0);
      return false;
    }
  }

  /** The `METRICS_TOKEN` bearer, compared in constant time (audit L19). */
  const scraper = (req: FastifyRequest) =>
    config.METRICS_TOKEN !== "" && sameSecret(req.headers.authorization ?? "", `Bearer ${config.METRICS_TOKEN}`);

  /**
   * Public: the status and the probe's alarm (`HealthProbe`). The coarse
   * words are the scraper's and an administrator's (`HealthResponse`;
   * ADR-055 as amended for audit L21). The work behind it is `healthz`'s,
   * memoised a few seconds. The answer depends on the credential, so no
   * cache keeps one caller's for another (`no-store`).
   */
  app.get("/healthz", async (req, reply) => {
    const body = await healthz(app, config, checkDatabase);
    const detailed = scraper(req) || req.user?.role === "admin";
    const probeOnly: HealthProbe = { status: body.status, attention: body.attention };
    return reply
      .code(body.status === "ok" ? 200 : 503)
      .header("cache-control", "no-store")
      .send(detailed ? body : probeOnly);
  });

  /**
   * The scrape endpoint is NOT public (the default collectors publish the
   * command line, the versions and the memory profile of the process): a
   * `METRICS_TOKEN` bearer for Prometheus, an admin session otherwise.
   */
  const metricsGuard = async (req: FastifyRequest, reply: FastifyReply) => {
    if (scraper(req)) return undefined;
    return adminGuard(app)(req, reply);
  };

  app.get("/metrics", { preHandler: metricsGuard }, async (_req, reply) => {
    await checkDatabase();
    return reply.type(registry.contentType).send(await registry.metrics());
  });

  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    db: ReturnType<typeof createDb>["db"];
    /** `COMMIT_SHA`, or null: the build an export names (ADR-121 §5). */
    commitSha: string | null;
  }
  interface FastifyContextConfig {
    /** A read served by a non-GET verb: no refresh hint on its response. */
    readOnly?: boolean;
    /** The route publishes its own refresh hints: the generic one stays silent (`realtime/bus.ts#ownHints`). */
    ownHints?: boolean;
  }
}
