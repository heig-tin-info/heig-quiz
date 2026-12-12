# quiz

A HEIG-VD teaching platform: question pools, live evaluations, grading,
practice, classroom journals and GitHub projects. One application monolith,
one PostgreSQL and a separate hardened question runner.

## Working rules and reading order

Read `AGENTS.md` first: each agent uses its own worktree, stages by path and
opens a PR. `main` receives merges only; a push deploys staging, production
requires approval (staging is `quiz.dev.chevallier.io`, ADR-028). Limit test
workers and stop servers you start.

Read [the specification index](docs/spec/README.md), then only the chapters
or sections relevant to the task. Check [unresolved questions](docs/spec/06-questions-ouvertes.md)
before deciding behavior. Use [the ADR topic index](docs/adr/README.md) for
rationale and scoped amendments. Historical snapshots are optional evidence,
not default context or current implementation instructions. Code and tests
establish what exists; a mismatch with an accepted requirement must be
reported, not silently turned into a new product decision.

The remaining post-merge tasks are the M6/L rows of `docs/merge/PROGRESS.md`;
delivery is otherwise tracked in `changes/`. For one of them, read
`docs/merge/README.md`, then its row and its task card (`docs/merge/09-tasks.md`).

## Layout

The [repository map](docs/development/repository.md) owns the detailed layout.
For orientation: `apps/api` is Fastify; `apps/web` is the React SPA;
`apps/runner` executes question code; `apps/codespace` is the online workspace
portal (its own `CLAUDE.md`). `packages/contracts` owns HTTP schemas,
`packages/domain` pure rules, `packages/core` the question-type contracts,
`packages/registry` their static wiring, `packages/qt-*` the types,
`packages/diagram` the diagram engine, `packages/docrender` journal rendering and
`packages/docexport` the export factory's document tree and Markdown renderer (ADR-121).
`mockups/` holds the HTML origins of the circuit and diagram editors, the
categorize board, the cloze labels (ADR-138), the grading table (ADR-044)
and the survey scale item (ADR-153); `extensions/kiosk-attestation/` the kiosk stations' Chrome
extension (ADR-051); `infra/` the Keycloak development realm.

`core` never imports a `qt-*` package: register types through both registry
entry points (`./server`, `./client`). Generic web primitives go in
`apps/web/src/ui/`; `packages/ui` holds primitives shared by question types
and must not import a `qt-*` package or `apps/web`. `ui-kit` (accepted,
ADR-035), then `canonical`, then `cli`, in this order, are planned, not
present: consult the spec/task before implementing them, and do not create
the superseded npm library of ADR-029.

For UI work, read `apps/web/DESIGN.md` and `.claude/skills/quiz-ui/SKILL.md`.
Screenshots are in `docs/assets/screenshots/`. Runner work also requires
`apps/runner/README.md` (hardening, images and integration checks).

## Invariants

Never work around these, not even "temporarily".

1. **English everywhere except UI strings.** Code, identifiers, comments,
   documentation, commit messages, ADRs: English. Only what a user reads is
   translated, and it goes through `t()` in `apps/web/src/i18n/` (one file
   per domain in `en/`, `fr/` and `de/`, assigned by `domains.ts`;
   `index.tsx`) with an entry in every language of `LOCALES`
   (`packages/domain/src/locales.ts`) — teacher surfaces included (N-I18N-01).
   Every dictionary but English is typed `Record<keyof Dict, string>`, so a
   missing key is a compile error. Keep it that way. English and French are
   written, never translated, short, by the Voice rules of
   `apps/web/DESIGN.md` and the glossary of
   `docs/spec/01-glossaire-et-domaine.md` §1.5 (N-I18N-04); the copy lint of
   `apps/web/src/i18n/` refuses what it can detect. The other languages are
   *translated* (`LOCALE_INFO[…].origin`), machine-drafted from the English;
   the rule that no code compares a locale to a literal: ADR-140. A new key,
   or a key whose English changed, also gets a draft in each translated
   language's `<lang>/<domain>.ts` and the re-stamp of its
   `<lang>.status.json` (`I18N_STATUS=stamp`, `src/i18n/status.test.ts`); a
   French-only change needs neither.
2. **One primary action per screen.** If you cannot name the single thing a
   screen is for, the flow is wrong, not the styling. See
   `.claude/skills/quiz-ui/SKILL.md` and `apps/web/DESIGN.md`.
3. **The development login never exists in production.** `AUTH_DEV_LOGIN=1`
   under `NODE_ENV=production` makes `config.ts` throw and the process refuse
   to start, exactly like a dev secret. The same refusal covers a
   `pglite://` database and `KIOSK_ATTESTATION=mock` (ADR-051). The OIDC
   path (Keycloak in dev, Switch edu-ID in production) is the real one and
   stays intact.
4. **Content reaches a student only through the student view of its kind.**
   **Question content never reaches a student except through `toStudent`.**
   One point of exit, in the `studentView` service of the `live` module: it
   strips the internal name, the concepts, the difficulty and the explanation,
   then applies the feedback policy. An exercise's solution reaches its
   student once the item is checked or the attempt handed in (ADR-124),
   through `studentSolutionView`: from `results.studentFeedback` on the
   feedback page, from `results.studentItemCorrection` (one rule,
   `itemCorrectionShown`) in the check's reply and the attempt's view.
   Every question type is tested with a
   full configuration passed through `toStudent`, by forbidden-key list AND
   by searching the serialized output for the answer-key values
   (`docs/spec/05-architecture.md`, 5.7).
   **A student's concept mastery has one exit too**: the student view of the
   `drill` module (ADR-098), which names only the concepts the course declares,
   validated, and only from cards whose key the student may already see — and
   the concepts it offers for targeted revision, the same list (ADR-115).
   **The journal's one exit is the student view of the `journal` module**:
   no draft page, no page whose `visible_from` has not passed (the
   database's clock), no markdown, no blob sha, no warning, no count of what
   is hidden; an asset only when a page of that payload references it
   (N-SEC-12, N-SEC-13). Tested by a draft, a future page and an asset
   referenced by them only, searched for in every student response, for
   each student caller (05 §5.7).
   **A course's document reaches a student only through the student view
   of the `library` module** (ADR-144 §7): one the evaluation of their own
   attempt selected, while the read rule holds (`providedDocumentsReadable`);
   its title, kind and bytes or HTML, nothing else. The conditions state
   their number only (ADR-079). Tested by a document not selected, another
   course's, an exam's practice attempt and a closed attempt, for each
   student caller (05 §5.7).
   **A survey reaches a student only through the student view of the
   `survey` module** (ADR-153 §8): no draft, a scheduled or closed survey
   without its items, the caller's own answers only, and none to an
   impersonation session. Tested by a second student's row, a staff seat's
   preview and an impersonation session, their answer values searched for
   in every student response (05 §5.7).
5. **The server owns the clock.** A deadline is closed by the ticker, never
   by a client. The receipt time of a write is the server's, never the
   browser's. A write arriving after `deadline + 3 s` is refused with
   `410 attempt_closed`.
6. **Access is loaded, never checked afterwards.** One predicate,
   `staffAccess` in `apps/api/src/modules/guards.ts`: a user reaches a
   classroom if and only if they hold a seat on its course's staff, or an admin
   session has active Super Powers (`accessWhere`, ADR-054). An entity is loaded
   only if that holds; otherwise the answer is a 404 indistinguishable from a
   missing entity. What a member may DO on a course is a second step,
   `requireCourseRole` (owner or assistant, ADR-068), inside the loader: a
   403 `owner_required`, as for pools.
   **The student branch** is `readableClassroom`, in the same file (its
   rule is the pure `classroomPayload`), for the classroom routes a student
   reads: the course's staff (through `staffAccess`) get the staff payload,
   unless the request asks for the student payload (a teacher in the
   student view on their staff seat, ADR-018); that parameter can only
   narrow, never widen.
   An impersonation session (ADR-034) gets the student payload whatever it
   asks. A claimed enrollment reads its own classroom (student payload);
   anyone else gets the 404 of a missing classroom. The journal's routes
   serve portal sessions only, never a `seb` session (ADR-027).
   **A `kiosk` session** (ADR-051), like a `seb` one, is confined to one
   exam or one supervised project (ADR-089); it is worth nothing without
   its station's cookie beside it (`trustRefusal`, `auth/trust.ts`), and it
   ends with the attempt or, for a project, at the first of Leave,
   replacement, the effective deadline, its 6 h, the station's
   retirement, its restart (a code requested once freshly attested) —
   each closing the portal session.
7. **Every HTTP input is validated by a schema from `packages/contracts`,**
   and the client uses the same schema. A route change breaks both sides at
   compile time.
8. **Pure rules live in `packages/domain`** — scales, grading policies, cloze
   parsing, roster import, FSRS — with no database access and unit tests.
9. **The audit log is a closed TypeScript union** (`apps/api/src/audit.ts`).
   A typo at a trigger site is a compile error.

### Runner invariants (`apps/runner`)

These invariants bind `apps/runner`. Do not re-derive them, and do not relax
one to make a test simpler. The online workspace (`apps/codespace`) is not held to 11 and
12: its own `CLAUDE.md` has two sanctioned divergences (a persistent work
volume, a git channel on an internal bridge).

10. **No secret inside the container.** No token, no key, no credential
    helper. The set of environment variables passed at `podman run` is a
    CLOSED list, asserted by a test.
11. **The network is closed by construction**: `--network none`. The runner
    of a quiz has no git channel to open, so there is nothing to punch
    through — unlike the codespace it comes from.
12. **Hardening from the very first run**, never "added later":
    `--userns=auto --cap-drop=ALL --security-opt no-new-privileges
    --security-opt seccomp=<profile> --read-only --pids-limit --memory
    --cpus`, tmpfs work directory, wall-clock timeout enforced by the
    service. The exact list is `apps/runner/src/engine.ts`
    (`containerArgs`), asserted flag for flag by `src/engine.test.ts` and
    documented in `apps/runner/README.md` (N-SEC-06). A test that needs an
    option relaxed says so in the docs, not in a comment. **Nothing from the
    host is mounted**: the sources travel in on `podman exec`'s stdin and
    `/work` is a tmpfs. A file name from a request is sanitized to a name —
    never a path. The `project` action (ADR-106 §3) receives ONE
    size-capped tar on stdin and unpacks it inside the tmpfs with every
    entry sanitized: relative, no `..`, no absolute path, no symbolic or
    hard link, no device — else the whole archive is refused; its commands
    are fixed argv arrays, never a shell string; on the way out a link is
    never followed and only regular text files are returned.
13. **Podman in `--remote`**, always
    `podman --remote --url unix://<socket> …`. Without `--remote` the binary
    silently falls back to local rootless mode and every isolation test
    measures something else. Production is a ROOTFUL socket
    (`--userns=auto` always available); a development workstation is the
    user one, where `--userns=auto` is probed once at startup and dropped
    with a log line when the engine cannot do it. gVisor is never a flag of
    `containerArgs` (a `--remote` client rejects `--runtime`): it is the
    default runtime of the runner's own rootful Podman service, and
    `RUNNER_RUNTIME=runsc` makes the runner refuse to start unless a
    container built from `containerArgs` runs under it (`proveRuntime`).
    Socket paths and the gVisor install: `apps/runner/README.md`.
14. **The source sent to the runner is rebuilt server-side** from the
    template and the student's editable regions — never taken as-is. A
    project's source is fetched by the server at a commit the server chose
    from its push receipts (ADR-106 §3), or at the graded commit the
    server built on it (ADR-132 §2), never uploaded by a client.
    The graded run of a v3 project checks out the sha the server
    dispatches, bound by its nonce and a workflow version the distribution
    handed out (ADR-132 §3).

### GitHub invariant (ADR-035, N-SEC-16..18)

15. **Quiz's own GitHub App, and its secrets never at rest.** Quiz talks to
    GitHub only through its own App (D23), never heig-classroom's; staging
    has a separate App on a test organization and never holds the
    production one (N-SEC-18). The App key, webhook secret and
    client secret stay out of the repository and the database (ADR-010);
    installation tokens live in memory only; no token is ever stored nor
    logged, and the redaction knows `x-access-token:` and `gh?_`;
    a token is never in a URL, a file or git's argv: `gitRunner({ token })`
    hands it to git through the environment only; a repository's tarball
    redirects to a `codeload` URL carrying a `token=`, which is never
    logged, stored, nor put in an error payload, and the redaction knows
    `token=` (ADR-106 §3); a graded run's `results` artifact
    redirects to a signed blob URL carrying a `sig=`, under the same rule,
    and the redaction knows `sig=` beside `token=` (ADR-119 §6); the user
    token of an account link reads the account once and is discarded. Under
    `NODE_ENV=production`, `config.ts` refuses to start with an App id whose
    key file is unreadable, a webhook secret under 32 characters, no App
    slug, or no OAuth client id and secret; with no `GITHUB_*` set the
    GitHub features are off and the rest starts. `/webhooks/github` trusts
    nothing before its HMAC over the raw body is verified in constant time.
    The workspace portal (`apps/codespace`) never holds an App credential: it
    gets from Quiz a one-repository, `contents`-only installation token (at
    most an hour, in memory, to git through the environment only), issued only
    under ADR-078's conditions — or, `read` only, for a staff member's review
    session under ADR-129's — and audited without the token. ADR-078 owns
    the full rule set, the declared-head rule included.

### Survey invariant (ADR-153)

16. **A survey answer never reaches the staff with an identity**, through
    anything the application serves: routes, exports, live events, logs,
    the audit, notifications, the personal file. While a survey is open an
    answer is its author's row (`survey_answers`), served by no staff route:
    the staff read a count and a rate. The close detaches the sent rows, in
    one transaction under the survey's lock, into `survey_responses` and
    `survey_texts`, which hold no user, no enrollment and no timestamp,
    under fresh random identifiers and in random order, the free texts
    apart from the respondent's row; every `survey_answers` row of the
    survey is then deleted. A student's write locks the survey and checks
    the database's clock, so nothing is written after the detachment; a row
    follows its author, not the roster line. No audit entry records a
    student's sending, and a failed write logs no answer. Whoever reads the
    database or its backups is outside this promise (§11).
    `survey.anonymity.db.test.ts` asserts it: never add a column, a
    timestamp, an event or a log line that relates a response to a person.

## Development

The [development guide](docs/development/index.md) owns setup, personas and
the optional paths. Use Node as required by `package.json` and the pinned pnpm
version. Build packages before running the apps: they import the workspace
packages' `dist/`.

```bash
corepack enable pnpm && pnpm install --frozen-lockfile
pnpm build
cp .env.example .env
pnpm seed
pnpm dev            # API :3000, Vite :5173 (open it, click Dev login)
```

Local PGlite is single-process: stop the API before seeding. The seed is
idempotent and uses ordinary services, never raw inserts. Production refuses
PGlite, development login and the LLM stub.

```bash
pnpm build && pnpm typecheck
VITEST_MAX_WORKERS=4 pnpm -r --workspace-concurrency=1 test
pnpm dev:mock       # UI only; stop it when finished
pnpm db:generate    # schema changes include the generated migration
```

While iterating, test only the affected files; run the full suite once at the
end with the memory guard of `AGENTS.md`. Use `pnpm smoke` against a seeded
API for an HTTP lifecycle check; `pnpm test:coverage` for the coverage gate.

## Conventions

- Modules of the API live in `apps/api/src/modules/<name>/` with
  `routes.ts`, `service.ts`, `events.ts`, `jobs.ts`; a module may split its
  service into cohesive files under its directory; `service.ts` stays the
  entry other modules import. A module never imports another module's
  `routes.ts`; it calls its `service.ts`.
- The Drizzle schema is split by module under `apps/api/src/db/` and
  re-exported by `db/schema.ts`. A table belongs to one module. Another
  module may read it by join; it never writes it.
- Database tests are `*.db.test.ts` and run on PGlite through
  `apps/api/src/test/db.ts`, against the real migrations.
- Start ADR research at [the topic index](docs/adr/README.md); read each
  record's Status and scoped amendments before applying its Decision.
- A non-trivial decision becomes an ADR in `docs/adr/`, using
  [the template](docs/adr/TEMPLATE.md) and the index's maintenance rules.
- Before declaring a screen finished, look at it: `pnpm dev:mock`, then the
  screenshots (`apps/web/scripts/screenshots.mjs`).
