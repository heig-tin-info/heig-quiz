# Repository layout

One pnpm workspace, TypeScript end to end. Four applications under `apps/`,
the shared code under `packages/`, and everything else at the root. The
schema, the module boundaries and the real-time design are settled in the
[architecture chapter](../spec/05-architecture.md) of the specification; this
page tells you where to find things and which rules a change must respect.

## The map

```
apps/
  api/        Fastify: modules, SSE, jobs, ticker, Drizzle schema + migrations
  web/        React SPA (Vite, Tailwind, TanStack Query)
  runner/     code execution in hardened Podman containers (@quiz/runner)
  codespace/  the online workspace portal: code-server per student, SEB exam
              mode, SQLite (@quiz/codespace, its own CLAUDE.md)
packages/
  core/       the QuestionType contract, the seeded RNG, the runner interface
  registry/   the two static question-type registries (./server, ./client)
  contracts/  zod schemas and payload types shared api <-> web
  domain/     pure business rules: grade scale, deadlines, policies, cloze, roster
  docrender/  the server-side journal renderer
  docexport/  the export factory's document tree, its Markdown renderer
              (ADR-121) and its Typst renderer, ./typst (ADR-125)
  seb/        Safe Exam Browser, pure: typed plist, Config Key, request hashes
  ui/         the shared primitives of the question-type surfaces (@quiz/ui)
  qt-mcq/     question type: multiple choice
  qt-short/   question type: short answer
  qt-cloze/   question type: fill in the blanks
  qt-code/    question types: code graded by the runner, and its variant
              codeimage graded pixel by pixel
  qt-circuit/ question type: two-port schematic, graded by ngspice simulation
  qt-rich/    question type: essay, manual or LLM-proposed grading
  qt-categorize/ question type: cards sorted into columns (ADR-036)
  qt-brainstorm/ question type: a brainstorm poll's ideas (ADR-071)
  diagram/    the diagram engine: scenes, kinds, router, editor (ADR-046)
  qt-diagram/ question type: a diagram, manual or LLM-proposed grading (ADR-046/063)
  qt-math/    question type: a formula in a math field, graded by sampling (ADR-102)
  qt-blocks/  question type: a program of blocks driving a warehouse robot (ADR-103)
docs/
  guide/      the user guide
  spec/       the product specification
  adr/        the architecture decision records
  development/  these pages
  assets/     the screenshots of the guide, light and dark
infra/
  keycloak/   the development realm imported by docker-compose.dev.yml
  engine/     deploy.sh, the engine VM's deploy dispatcher (runner + codespace, M6-04)
scripts/      smoke.sh, the end-to-end HTTP walk; staging-export.sh and
              staging-refresh.sh; changes.mjs and check-changes.mjs, the
              changelog's parser and guard (ADR-087); fetch-typst.mjs, the
              pinned Typst binary of the PDF exports (ADR-125)
changes/      What's new: one entry per pull request (its README, ADR-087)
mockups/      self-contained HTML mockups: the origins of the circuit (circuit.html)
              and diagram (uml.html) editors, the categorize board, the cloze
              labels (ADR-138) and the grading table (ADR-044); survey-scale.html,
              the survey scale item, drawn before its implementation (#1260)
```

This page owns the repository map; `CLAUDE.md` keeps the mandatory working
rules and invariants. Workspace manifests are the source for exact packages
and dependencies. Planned `ui-kit`, `canonical` and `cli` are described by
their spec/merge tasks, not entries in the current tree.

At the root: `Dockerfile` (the application image), `apps/runner/Dockerfile`
(the runner image), `compose.prod.yml`, `compose.staging.yml`, `Caddyfile`,
`Caddyfile.staging` and `deploy.sh` for production and staging (the runbook
is the [deployment page](deployment.md)); `docker-compose.dev.yml` for the optional
development services; `zensical.toml` for this site; `CLAUDE.md` for the
working conventions and the invariants.

## Applications

### `apps/api`

The Fastify monolith ([ADR-001](../adr/ADR-001-monolithe-modulaire.md),
[ADR-002](../adr/ADR-002-stack-backend-fastify.md)). `src/server.ts` loads
the configuration (`src/config.ts`, a zod schema validated at startup),
applies the migrations, builds the app (`src/app.ts`) and starts the ticker
and the jobs. The modules live under `src/modules/`, the schema under
`src/db/`, the migrations under `drizzle/`, the seed under `src/seed/`.

`src/app.ts` also serves `/healthz` and `/metrics`, described on the
[deployment page](deployment.md#7-monitoring).

### `apps/web`

The React single-page application ([ADR-008](../adr/ADR-008-frontend-spa-react.md)),
built with Vite. `src/routePaths.ts` defines the route union and maps routes
to and from URLs. `src/router.ts` re-exports those definitions and connects
React to browser history. `src/api.ts` is the typed client over the contracts,
`src/i18n/` the dictionaries, `src/mock/` the
in-browser API used by `pnpm dev:mock`. Feature directories (`activities`,
`assist`, `attempt`, `calculator`, `changelog`, `coach`, `concepts`,
`course`, `discover`, `documents`, `drill`, `evaluation`, `github`, `gradebook`,
`grading`, `group`, `help`, `journal`, `kiosk`, `library`, `live`, `markdown`,
`notepad`, `notifications`, `oauth`, `pair`, `poll`, `pool`, `preview`,
`project`, `question`, `realtime`, `results`, `runner`, `student`) hold the
screens and their tests;
`src/ui/` holds the generic primitives. The
design rules are in `apps/web/DESIGN.md`, and `.claude/skills/quiz-ui/SKILL.md`
is the checklist a screen goes through before it is declared finished.

### `apps/runner`

The code execution service: Fastify on :3200, `POST /run` and
`GET /health`, one hardened container per request driven over the Podman
socket. It depends on `@quiz/core` only. `apps/runner/README.md` documents
the flags of every container, the request lifecycle, the images under
`images/` and the configuration knobs. Its own image
(`apps/runner/Dockerfile`) ships no engine, only the `podman-remote` client.

### `apps/codespace`

The online workspace portal ([ADR-047](../adr/ADR-047-espace-de-travail-en-ligne.md)),
imported from heig-classroom by merge task M6-03: Fastify on :3100, SQLite
(better-sqlite3, Drizzle, migrations under `drizzle/`), one long-lived
code-server container per (student, assignment) on the engine VM, an SEB
exam mode, and a git channel on an internal bridge. A separate deployable
that imports only `packages/*` (`@quiz/domain` for HS256, `@quiz/contracts`
for the codespace schemas) and knows the platform through two signed HTTP
messages. It has no login of its own and its GitHub relay is off (ADR-047,
M6-03 amendment); its pages are in English and French (`src/web/i18n.ts`).
Its `CLAUDE.md` records its invariants and its two sanctioned divergences
from the runner's. Its own image, `apps/codespace/Dockerfile` (built from
the root context by the CI, `quiz-codespace:<sha>`), runs on the engine VM
as two instances, `prod` and `staging`; `deploy/` holds the quadlet, unit
and Caddy templates, `install.sh` (run by `infra/engine/deploy.sh`),
`bootstrap.sh` and the [runbook](https://github.com/heig-tin-info/heig-quiz/blob/main/apps/codespace/deploy/RUNBOOK.md).
`images/quiz-base/` is the sessions' image, `quiz-base` (ADR-146): built,
tested and published public by its own workflow (`.github/workflows/quiz-base.yml`),
never on the VM; the portal deploy pulls the release `deploy/quiz-base.ref`
pins and tests it there before switching (`deploy/base-image.sh`); `infra/` holds
the network scripts, nftables, AppArmor and seccomp the deploy installs.
The application image does not contain it.

## Packages

| Package | Entry points | What it holds |
| --- | --- | --- |
| `@quiz/core` | `./server`, `./client`, `./rng` | the `QuestionTypeServer` and `QuestionTypeClient` contracts, the `GradeResult` union, the seeded RNG, the `Runner` interface and its request/outcome types |
| `@quiz/registry` | `./server`, `./client` | the two static maps from a question-type id to its implementation |
| `@quiz/contracts` | `.` | one zod schema per route and per SSE event, and the payload types both sides import |
| `@quiz/domain` | `.`, `./<file>` | pure functions with unit tests: the Swiss grade scale, deadlines and time bonus, the MCQ and categorize scoring policies, the cloze parser, the roster import, output comparison, stats, pseudonyms |
| `@quiz/seb` | `.` | Safe Exam Browser, pure and server-side (`node:crypto`): the typed plist of a `.seb` (render and parse), the SEB-JSON rules and the Config Key, `buildSebConfig`, `absoluteRequestUrl`, `expectedHash`, `hashesEqual` (constant time); the Moodle vectors and the 201-key vector (D21, M6-02). The routes stay in `apps/api/src/auth/seb.ts` |
| `@quiz/ui` | `.` | the shared primitives of the question-type surfaces (React as a peer, `@quiz/core` its only dependency; it never imports a `qt-*` package nor `apps/web`) |
| `@quiz/qt-mcq`, `qt-short`, `qt-cloze` | `./server`, `./client` | one question type each: config schema, canonical form, grading on the server; Editor, Player and Review components on the client |
| `@quiz/qt-code` | `./server`, `./client` | two types sharing one program half: `code`, graded by the runner's test cases, and `codeimage`, judged by the picture its stdout draws ([ADR-021](../adr/ADR-021-codeimage-variante-de-code.md)) |
| `@quiz/qt-rich` | `./server`, `./client` | `rich`, shown as "Essay": a text graded against a rubric, by hand or from a language model's proposal (docs/spec/04 §4.8, [ADR-063](../adr/ADR-063-correction-llm.md)) |
| `@quiz/qt-categorize` | `./server`, `./client` | `categorize`, shown as "Categorize": cards sorted into columns, with distractors and an optional order, scored per card or all or nothing, and by the evaluation's negative marking ([ADR-036](../adr/ADR-036-type-classement.md)) |
| `@quiz/diagram` | `./server`, `./client` | the diagram engine: the scene and its schema, the catalogue of eight kinds, the router, the text serialisers (`./server`, no parser); `DiagramEditor` and `DiagramView` (`./client`) ([ADR-046](../adr/ADR-046-type-diagramme.md)) |
| `@quiz/qt-diagram` | `./server`, `./client` | `diagram`, shown as "Diagram": a diagram of the notation the teacher chose, drawn on the engine's canvas and graded by hand beside a reference ([ADR-046](../adr/ADR-046-type-diagramme.md)) |
| `@quiz/qt-circuit` | `./server`, `./client`, `./canvas` | `circuit`, a two-port schematic graded by simulating it with ngspice through the runner's `spice` language ([ADR-019](../adr/ADR-019-simulation-de-circuit.md)); `./canvas` is the schematic editor |
| `@quiz/qt-math` | `./server`, `./client` | `math`, shown as "Math expression": a formula typed in MathLive's math field, stored as LaTeX, parsed on the server by Compute Engine and evaluated by a float interpreter of its own (`@quiz/domain/math`), compared to the accepted answers by their values at sample points drawn from the question, never a computer algebra system; an optional SVG graph (docs/spec/04 §4.16, [ADR-102](../adr/ADR-102-type-expression-mathematique.md)) |
| `@quiz/qt-blocks` | `./server`, `./client` | `blocks`, shown as "Blocks": a program of blocks, assembled in Blockly, that drives a warehouse robot to its dock, run on visible and hidden warehouses by the pure interpreter of `@quiz/domain/blocks`, in the browser and on the server alike; the answer is the package's own syntax tree, never Blockly's, and Blockly (`src/blocklyBundle.ts`) is reached only by a dynamic import (docs/spec/04 §4.17, [ADR-103](../adr/ADR-103-type-blocs.md)) |

### Server and client halves

`@quiz/core/server` contains no React anywhere and is what the API imports.
`@quiz/core/client` describes the browser half of the contract; React
appears there as type-only imports, which `verbatimModuleSyntax` erases, so
the client entry adds no runtime dependency either. Every `qt-*` package
follows the same split: `server.ts` exports the grading and the `toStudent`
projection, `client.tsx` exports the lazy components.

### The registries

`packages/registry` is the one place the API and the web app learn which
question types exist. `src/server.ts` maps `mcq`, `short`, `cloze`,
`code`, `circuit`, `codeimage`, `rich`, `categorize`, `diagram`,
`brainstorm`, `math` and `blocks` to their `*Server` objects; `src/client.ts` does the same for
the components. Registering a type is an import and an entry in each map. The
registry depends on `core` and on the `qt-*` packages; nothing inside `core`
may depend on the registry, or the package graph would cycle (decision D1
in the [MVP plan](../PLAN-MVP.md)).

## API conventions

### Modules

A module is a directory `apps/api/src/modules/<name>/` built around four
files (a module may split its service into cohesive files under its
directory; `service.ts` stays the entry other modules import):

| File | Role |
| --- | --- |
| `routes.ts` | the Fastify routes: parse the input with the contract schema, load the entity through a guard, call the service |
| `service.ts` | the operations, callable from another module, from the seed and from the tests |
| `events.ts` | the SSE events this module publishes |
| `jobs.ts` | the background jobs it registers on the queue |

A module never imports another module's `routes.ts`; it calls its
`service.ts`. The seed (`src/seed/demo.ts`) obeys the same rule: it builds
the demo world through the services, so every row it writes is one the
application would have written.

A module may own files as well as tables: `library` owns
`course_documents` and the content-addressed store
`ASSETS_DIR/documents/<sha[0:2]>/<sha256>` (ADR-144), which only its
daily sweep unlinks; `paper` owns the scans under `ASSETS_DIR/paper/`.

A module may own no table at all: `privacy` composes the student views of
the other modules into the personal data export
([ADR-112](../adr/ADR-112-export-des-donnees-personnelles.md)), through
their `service.ts` only.

Beside the module directories sit a few shared files that are not modules:
`src/modules/guards.ts`, the access predicates every route loads an entity
through; `src/modules/http.ts`, the common replies and the guarded-route
wrappers `studentRoute`/`teacherRoute`; and a small plugin, `avatar.ts`. `src/modules/runner/` is not a module either: it holds the
API-side client of the runner (`http.ts`) and the stub that stands in for it
(`unavailable.ts`).

`src/assetFiles.ts` handles file paths, hashing and byte I/O under
`ASSETS_DIR`. Each module owns its relative paths and database writes.
`library/files.ts` also handles temporary uploads. `src/images.ts` supplies
the inert response headers and detects raster formats. Only the question
asset route accepts SVG, after validation by `pool/svgCheck.ts` (ADR-134).

### Schema and migrations

The Drizzle schema is split by module under `apps/api/src/db/` (`assist.ts`,
`auth.ts`, `changelog.ts`, `codespace.ts`, `concept.ts`, `drill.ts`,
`evaluation.ts`, `github.ts`, `gradebook.ts`, `grading.ts`, `group.ts`,
`journal.ts`, `kiosk.ts`, `library.ts`, `live.ts`, `llm.ts`,
`notifications.ts`, `org.ts`, `poll.ts`, `pool.ts`, `project.ts`,
`review.ts`, `survey.ts`, `system.ts`) and re-exported by `db/schema.ts`; `columns.ts`
holds shared column types and `client.ts` the connection. A table belongs to
one module; another module may read it in a join but never writes it.

Migrations are SQL files under `apps/api/drizzle/`, generated, never
hand-written:

```bash
pnpm db:generate         # drizzle-kit generate: a new NNNN_<name>.sql + meta/
```

They are applied at startup when `MIGRATE_ON_START=1`, which is the default
in development and in the container image, on PGlite and on PostgreSQL
alike. `pnpm --filter @quiz/api db:migrate` applies them by hand against a
real PostgreSQL; it REQUIRES `DATABASE_URL` in the environment and stops
without one, where `pnpm db:generate` only reads the schema and needs no
database at all. Keep migrations additive: production rolls
back by image tag, not by reverse migration (see
[deployment](deployment.md#rollback)).

### Unused exports and dependencies

For an occasional audit from the repository root, run
`pnpm dlx knip@6.56.2 --include-entry-exports --include exports,types,dependencies,unlisted,unresolved`.
The report is advisory. Check candidates with `git grep -w`, including tests,
build scripts and dynamic imports. Preserve package entry points and external
consumers. A helper used only in its own file can stay private. Check the
workspace build and typecheck after narrowing its exports.

### Tests

| Suffix | Where | Runs on |
| --- | --- | --- |
| `*.test.ts` | every package, `apps/runner`, `apps/codespace`, `apps/api` | plain Vitest, no I/O (the portal's git tests run real `git` on temporary repositories) |
| `*.db.test.ts` | `apps/api` | an in-memory PGlite created by `apps/api/src/test/db.ts`, migrated with the real files under `drizzle/`; `testApp()` returns a Fastify stub carrying that database and a `TestClock`, so a deadline is driven by moving the clock rather than by sleeping |
| `*.pg.test.ts` | `apps/api` | a real PostgreSQL named by `TEST_PG_URL`, a database of their own per file (`apps/api/src/test/pg.ts`); skipped without it, run by CI's `test-api-pg` job on PostgreSQL 17 |
| `*.test.tsx` | `apps/web`, the `qt-*` clients | Vitest with jsdom; `apps/web` runs its `.test.ts` files in a plain `node` project and its `.test.tsx` files in a `dom` project |
| `*.leak.test.ts`, `toStudent.test.ts` | `apps/api/src/modules/live`, every `qt-*` | the content-safety tests of invariant 4 |
| `*.int.test.ts` | `apps/runner` | real containers, `pnpm --filter @quiz/runner test:integration`, skipped without Podman |
| listed in `vitest.config.ts` | `apps/codespace` | rootful Podman and a forge, `pnpm --filter @quiz/codespace test:integration` (`CODESPACE_INTEGRATION=1`), never in CI |

On the shared workstation run `VITEST_MAX_WORKERS=4 pnpm -r
--workspace-concurrency=1 test` (one command), following `AGENTS.md`'s memory
guard. The runner integration suite is separate.

PGlite runs one transaction at a time, so a race between two writers (a
lost update, a lock taken too late) cannot happen in a `*.db.test.ts`. Such
a test is a `*.pg.test.ts`: `pgTestDatabase()` creates and migrates a
throwaway database on the server `TEST_PG_URL` names, hands out handles on
pools of their own (`connect("a")`, `connect("b")`), and orders the two
writers with locks rather than sleeps: a third connection holds a row lock
the first writer will wait on (`hold`), `blocked("a")` waits until
PostgreSQL reports that writer waiting, the second one starts and is seen
waiting in turn, then the lock is released. `testServer({ DATABASE_URL })`
runs the whole application on that database, for the world helpers that go
through the routes. Write one when a fix is about concurrency, and check
that it fails with the fix reverted. Locally, against the PostgreSQL of
`docker-compose.dev.yml` (its role may create databases; each file drops its
own at the end):

```bash
docker compose -f docker-compose.dev.yml up -d postgres
TEST_PG_URL=postgres://quiz:quiz@localhost:5432/quiz pnpm --filter @quiz/api test .pg.test.ts
```

The cross-type contract of the question types is one test,
`packages/registry/src/server.test.ts`: for every registered type it runs
`toStudent` on the type's FULL configuration (several seeds, shuffle on and
off) and searches the output for every forbidden key and every secret value,
and it checks the empty draft, `configVersion` and `migrate`. Each `qt-*`
package supplies that configuration from `src/testing.ts`, exported as the
test-only `./testing` subpath (nothing in `apps/*` imports it), with the keys
and values only it must never publish; the helper is `findStudentLeaks`
from `@quiz/core/testing`. A new type does not pass without one. The
package's own `toStudent.test.ts` keeps what is specific to the type.

### Internationalisation

Everything a user reads goes through `t()` from `apps/web/src/i18n/index.tsx`,
teacher screens included. The dictionary is flat: `en` is the source of
truth, and `fr` is declared as `Record<keyof Dict, string>`, so a key added
in English without its French twin fails `pnpm typecheck`. The keys are
written in one file per domain, `src/i18n/en/<domain>.ts` and its twin
`src/i18n/fr/<domain>.ts`, typed by it; `en.ts` and `fr.ts` only spread
them. A key goes to the file that `src/i18n/domains.ts` assigns its first
segment to, and `domains.test.ts` refuses it anywhere else. The `qt-*`
packages carry their own strings in `src/strings.ts`, which the host merges.

German and Italian are translated languages (ADR-140):
`src/i18n/de/<domain>.ts` and `src/i18n/it/<domain>.ts`, typed like the
French, are drafted from the English, not written. A new key, or a key
whose English changed, therefore takes three steps: write its English in
`en/<domain>.ts` and its French in `fr/<domain>.ts`, draft its German and
its Italian from that English in `de/<domain>.ts` and `it/<domain>.ts`
(the same placeholders; Swiss spelling and *Sie* in German, a lowercase
*lei* or an infinitive in Italian; each language's column of the glossary,
spec 01 §1.5), then re-stamp `de.status.json` and `it.status.json` from
`apps/web`: `I18N_STATUS=stamp pnpm exec vitest run src/i18n/status.test.ts`.
A change to the French alone needs neither. Without the stamp,
`status.test.ts` names the keys whose English changed since their draft,
and their files. A person who reviews German records it with
`I18N_STATUS=review=de:pool,qt.mcq.,qt.mcq.r.score` (a domain, a key
prefix ending in a dot, or one key). What is left to review:
`jq '[.[] | select(startswith("r:") | not)] | length' apps/web/src/i18n/de.status.json`.

Adding a language (German was the first, Italian the second, ADR-140 §4)
starts with its entry in `LOCALES` and `LOCALE_INFO`
(`packages/domain/src/locales.ts`: its endonym, its `Intl` tag, and
`origin: "translated"` unless the team writes it), then
follows the compile errors, each a `Record<Locale, …>` to fill: the web
dictionary (`src/i18n/<lang>.ts`, its lazy loader in `index.tsx`, which
`pnpm typecheck` names and `pnpm build` does not, its
`<lang>.status.json` stamped as above), the server's mails and Teams
strings and their date tag (`notifications/templates.ts`; bump
`TEAMS_APP_VERSION`), the printed labels (`Lang` and `LABELS` of
`@quiz/docexport`), the blocks' printed words and Blockly's message pack
(`qt-blocks`), the group names (`domain/groupSets.ts`), the training
course's words, the assistant's fixed replies and the development stub's
words (`domain/assist.ts`), and the tables of the copy lint, the status
test and `domains.test.ts`. A written language also needs its
privacy page (`src/privacy/`); a translated one reads the English. The
picker, the command palette, the Teams package's language files, the help
drawer and the assistant's corpus follow the list on their own; the
workspace portal (`apps/codespace`) does not, and is widened by hand (its
`LANGS`, and the tables of the image's two scripts). A test that needs an
unsupported language uses `xx`, never a real code.

Everything else, code, identifiers, comments, commit messages, ADRs and
this documentation, is in English.

## The invariants

The invariants a change must respect (English everywhere but the UI, one
primary action per screen, no development login in production, `toStudent`
as the only exit of question content, the server's clock, access loaded
through `staffAccess`, contract schemas on every input, pure rules in
`@quiz/domain`, the closed audit union, and the five runner invariants) are
written once, in
[`CLAUDE.md`](https://github.com/heig-tin-info/heig-quiz/blob/main/CLAUDE.md#invariants)
at the root of the repository. A change that needs one of them relaxed is a
change to discuss first, not a `// temporarily` comment. The runner's
hardening flags are documented in
[`apps/runner/README.md`](https://github.com/heig-tin-info/heig-quiz/blob/main/apps/runner/README.md).

## Related reading

- [5. Architecture](../spec/05-architecture.md): the layout, the database
  schema, real-time, the runner, grading.
- [The original reuse of heig-classroom](../spec/history/reuse-heig-classroom.md) (history):
  what was kept, adapted or dropped from the sibling project this
  repository started from.
- [The MVP plan](../PLAN-MVP.md): the decisions numbered D1 to D20 that the
  code comments refer to; the phase-1 work packages and the sections cited
  as "PLAN-MVP §x.y" are in its [archived full copy](../history/PLAN-MVP.md).
