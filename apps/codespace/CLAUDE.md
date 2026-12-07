# apps/codespace — the online workspace portal

`@quiz/codespace`: VS Code in the browser (code-server) inside hardened
rootful Podman containers, one per (student, assignment), with an SEB exam
mode. A separate deployable on the engine VM, beside `apps/runner`: it
imports only `packages/*` (`@quiz/domain` for HS256, `@quiz/seb` for the SEB hashes, `@quiz/contracts` for
the codespace schemas, `@quiz/core/tar` and `@quiz/core/runner` for the tar header helpers and the
path rule it shares with the runner, `@quiz/core/oci` for the anonymous registry reads of an
image's admission) and talks to the platform through two HS256-signed
HTTP messages (ADR-047). Imported from heig-classroom's `apps/codespace` at
classroom `a676c8c` (merge task M6-03).

The root `CLAUDE.md` and `AGENTS.md` apply here. Of the root invariants,
only 11 and 12 are relaxed, on exactly the two points below; everything else
(1 included: every page in English and French, and German and Italian beside them) binds this app as it is. Read [ADR-047](../../docs/adr/ADR-047-espace-de-travail-en-ligne.md)
and its M6-03 amendment, then [docs/merge/06-codespace-seb-infra.md](../../docs/merge/06-codespace-seb-infra.md)
§6.2–§6.4.

## Where to read

| Kind | Documents |
| --- | --- |
| Reference | [docs/history/analyse.md](docs/history/analyse.md) (decisions D1–D8), [docs/history/integration-classroom.md](docs/history/integration-classroom.md) (the platform boundary, written for heig-classroom), [docs/setup-workstation.md](docs/setup-workstation.md), [images/quiz-base/README.md](images/quiz-base/README.md) (the sessions' image, its contract and its releases), [src/git/README.md](src/git/README.md) (the Git channel), [src/seb/README.md](src/seb/README.md) (the SEB verification; its `.seb` and Config Key sections are history since M6-07), [infra/net/README.md](infra/net/README.md) (the closed network) |
| History, superseded in places | [project.md](project.md), [docs/history/milestone-0.md](docs/history/milestone-0.md), [docs/history/v1.md](docs/history/v1.md), [docs/history/leads.md](docs/history/leads.md), [docs/proof-b-manual.md](docs/proof-b-manual.md) |

These documents describe heig-classroom's portal: read *classroom* as the
platform, and ignore what they say about the portal's own OIDC login, its
Start button, its teacher dashboard and its YAML seed (all removed, below).

## What M6-03 changed, and what is inert

- **No login of its own.** No `/auth/*`, no home page with a Start button,
  no `/teacher/sessions`, no standalone `/exam/:id/start` (it answers 404):
  a user exists only through the platform's launch token (`/launch`), and
  a teacher sees sessions in Quiz, which calls
  `GET /api/assignments/:id/sessions` with a service token. Without
  `CODESPACE_LAUNCH_SECRET` the portal opens no session at all.
- **The GitHub relay goes through Quiz** ([ADR-078](../../docs/adr/ADR-078-codespace-git-relay-tokens.md),
  M6-10). The portal holds no GitHub App credential: `GITHUB_APP_ID` and
  `GITHUB_APP_PRIVATE_KEY_PATH` are refused at startup in every
  environment (root invariant 15), and classroom's App-backed GitHub forge
  was not imported. The `quiz` forge (`src/git/quizForge.ts`) — the
  default once `PLATFORM_URL` and `CODESPACE_LAUNCH_SECRET` are set —
  asks Quiz (`POST /app/codespace/git-token`) for an installation token
  scoped to one repository, `contents` only, kept in memory until 10
  minutes before it expires and never past its `useUntil` (the deadline
  plus the grace; for an `online` project under `commit`, the token's expiry
  while the repository is writable), handed to git through the environment only; it
  declares each head (`POST /app/codespace/relay-heads`) before a relay
  push that is never forced (`<sha>:<ref>`, no deletion relayed). A
  non-fast-forward is a terminal `rejected` `PushEvent`, shown in the
  status bar (`GET /git/<session>/push-status` on the git channel) and in
  Quiz's workspace list. `none` (also the default without the platform)
  relays nothing; `github` is the unconfigured forge (public clone URLs,
  no relay) and `forgejo` the development one, both refused in production.
- `PLATFORM_URL` replaced `CLASSROOM_URL`, which is no longer read; every
  token, launch, review or service, comes from one issuer, `heig-quiz`
  (ADR-078, amendment of 2026-10-11). heig-classroom is retired: Quiz's
  instances started on fresh databases (deploy/RUNBOOK.md), so its
  compatibility leftovers went with it (the assignment's `targetRepo`,
  `targetRepoPattern` and `uploadPack`, migration 0009): a session's
  repository is the one its launch token brought (`sessions.targetRepo`),
  and upload-pack is allowed to every session.
- `src/seb/` moved onto `packages/seb` at M6-07 (D21): the platform builds
  every `.seb`; the portal keeps the `/launch` check (`verify.ts`, the
  Config Key from the token's `seb` claim, Browser Exam Keys optional) and
  the proxy's cookie check (`check.ts`). No `/exam/:id.seb` any more.
- **Not imported**: heig-classroom's `deploy/` and `docs/deploy.md` (its VM
  recipe, which wrote a configuration this portal refuses and copied
  classroom's App key) and its end-to-end script (it drove the removed
  login and seed). Comments that cite "classroom's `deploy/`" or
  "classroom's `docs/deploy.md`" point to `~/heig-classroom/apps/codespace`.
- **Deployed since M6-04**: two instances, `prod` and `staging`, on the
  engine VM (ADR-016's M6-04 amendment, [deploy/RUNBOOK.md](deploy/RUNBOOK.md)).
  `CODESPACE_INSTANCE` names an instance; its session containers carry its
  name and label, and an engine lists only its own (`engine/instance.test.ts`).
  The sessions' image, `quiz-base` (`images/quiz-base`, ADR-146), is
  never built on the VM: its own workflow (`quiz-base.yml`) tests and
  publishes it, public; the prod deploy pulls the release
  `deploy/quiz-base.ref` pins, by digest, and switches both instances
  only once its tests passed there (`deploy/base-image.sh`, RUNBOOK §7).
- **Pages in English, French, German and Italian** (`src/web/i18n.ts`, the
  language from `Accept-Language`, English when the browser names none of
  the portal's `LANGS`, as on the platform; ADR-140 §4): `en` is the
  dictionary, `fr`, `de` and `it` are typed `Record<keyof typeof en, string>`, so
  a missing translation is a compile error. The portal keeps its own list
  and parser, not `@quiz/domain`'s registry. Every sentence a person reads
  goes through `t()`.
- **The request log** writes no header and masks `token=` in URLs
  (`src/logging.ts`): a launch token is a live credential.

## Sanctioned divergences from the root invariants

Root invariants 11 and 12 bind `apps/runner`. This portal diverges from
them on exactly two points, and on nothing else:

1. **A persistent work volume.** `-v <workDir>:/work:U`, one directory per
   (student, assignment) under `VOLUMES_ROOT`, kept across container
   restarts and after the session closes (with the root timer's
   `shadow.git` snapshots). The runner's `/work` is a tmpfs and nothing from the host is
   mounted; here the student's work must survive the container. A staff
   member's **review session** ([ADR-129](../../docs/adr/ADR-129-depot-ouvert-par-l-equipe-dans-l-espace-de-travail.md),
   accepted 2026-11-14; ADR-147 adds the project's distribution repository
   as a target, assignment `review-dist-<projectId>`) has one directory per (staff member, repository),
   removed when the session closes and swept at startup, never snapshotted:
   narrower than this divergence, not a third one. The `review-` prefix is
   the portal's own (`REVIEW_ASSIGNMENT_PREFIX`; the sync answers
   `400 reserved_id`), and the sweep never removes a `review-*` directory
   whose assignment row exists with `reviewOf` null; one with no row at all
   is swept (rows go before directories, so a crash leaves exactly those;
   ADR-129 §10, correction of 2026-11-15). The deadline collection's reader
   (invariant 15) mounts a volume read-only, never `:U`, with `--network
   none`: narrower than both divergences, not a third one. So is an image's
   admission container (invariant 16): nothing mounted, `/work` a tmpfs,
   `--network none`.
2. **A git channel on an internal bridge.** Containers run on the Podman
   network `codespace` (`--internal --disable-dns`, subnet `10.77.0.0/24`,
   gateway `10.77.0.254`), started with `--dns=none --add-host
   portal.internal:10.77.0.254`, instead of `--network none`. The only
   reachable surface is the portal's git channel on the gateway, port 9418,
   authenticated by the container's source address; the two fixed nftables
   rules of `infra/nft/codespace.nft` forbid inter-container traffic and
   every other host port.

Everything else of 10–13 holds: the closed environment list
(`CONTAINER_ENV_KEYS`, tested), the hardening flags from the first run
(with two additions, not relaxations: `apparmor=codespace` and a tmpfs in
`mode=1777`), the runner's seccomp profile with one rule added, `ptrace` for
gdb (`infra/seccomp/codespace.json`, held to it by `src/seccomp.test.ts`,
M6-05), `podman --remote` on the rootful socket. Exam mode seeds from the teacher's template, in the spirit
of 14. The freeze-and-collect exam mode of M6-08 (ADR-075) drops the git
channel divergence for its containers.

## The portal's own invariants

1. **No secret inside the student container.** No token, no key, no
   credential helper. The closed list of variables set at `podman run` is
   `CONTAINER_ENV_KEYS` (`src/sessions/manager.ts`): four `CODESPACE_*`
   for the status bar extension (a session gets three at most: `CODESPACE_SEB`
   replaces `CODESPACE_RETURN_URL` under SEB), four `GIT_{AUTHOR,COMMITTER}_{NAME,EMAIL}`
   for the student's git identity. None is a secret; a unit test and
   `images/quiz-base/test.sh` § 6 assert there is no other one. Adding a key is
   done in that list, with its test.
2. **The network is closed by construction** (divergence 2 above): the
   `codespace-anchor` container (label `heig-codespace.role=anchor`) keeps
   the bridge alive; never delete it, never count it as a session. No
   per-session firewall rule. The collection's readers
   (`heig-codespace.role=reader`, invariant 15) and the admission
   containers (`heig-codespace.role=admission`, invariant 16) run
   `--network none`.
3. **Hardening from the very first `podman run`**: the exact options are in
   `images/quiz-base/run-hardened.sh` and `src/engine/` reuses them as they
   are. A test that needs an option relaxed says so in the docs, not in a
   comment. `CODESPACE_APPARMOR_PROFILE` empty drops the AppArmor flag (a
   host without AppArmor, the WSL2 workstation).
4. **`TRUSTED_PROXY_IPS` is required in production.** The exam cookie is
   bound to `request.ip`; behind a local reverse proxy, without the list,
   every student is 127.0.0.1 and the binding never fires. `loadConfig()` refuses to start;
   the boolean `TRUST_PROXY` is development only and refused in production.
5. **`SEB_VERIFIER=simulated` is refused in production**, by `loadConfig()`
   and again by `createSebVerifier`; a test asserts both.
6. **The proxy to code-server never reads a SEB header.** It knows only the
   session cookie (rotated on every opening, resumption and close) and the
   exam cookie bound to the client address. The SEB verification happens
   once, on `GET /launch`.
7. **A launch token is used only once.** Its `jti` is consumed by inserting
   a row into `launch_tokens_used` before any other check: the primary key
   is the guarantee. A token refused for any other reason is burnt. A
   service token is single use too, and bound to its request; the purge and
   lifetime rules: [ADR-078, amendment of 2026-10-11](../../docs/adr/ADR-078-codespace-git-relay-tokens.md#amendment-2026-10-11-service-tokens-bound-to-their-request-single-use).
8. **The quota is per teacher, across all assignments**, counted on
   `sessions.teacherId` in the live states. Resuming a live session does
   not consult it. A review session (ADR-129) counts against the project's
   quota holder too, with at most `REVIEW_SESSIONS_PER_HOLDER` (2, a portal
   constant) live review sessions per holder, and at most one per staff
   member: a new review, once the quota allows it, closes the staff
   member's previous one.
9. **A token grants no role.** Every portal account is born from a launch
   token as a student, or from a review launch token (ADR-129, audience
   `heig-codespace-review`, `GET /review` only) as a staff member's own
   account, still with no role; nothing writes `users.role` any more. A
   review session is never listed among a project's sessions
   (`GET /api/assignments/:id/sessions`) and never pushes: its staging
   repository refuses `git-receive-pack` and its GitHub token is read-only,
   so no `PushEvent` and no relay exist.
10. **`PushEvent` before relay.** A push's `PushEvent` row is written before
    any relay attempt (none while the relay is off): it is the proof of
    submission. The relay never forces and never deletes a branch
    (ADR-078 §6); a GitHub token never reaches argv, a URL, a file, SQLite,
    a log line or a container.
11. **The exam staging repository is seeded from the teacher's template**,
    never from the student's repository. A review session (ADR-129) is
    no exam session: it mirrors the reviewed repository, and an
    `online_seb` one only once its deadline is applied.
12. **The platform owns the `.seb`** (D21, M6-07): it builds the file,
    whose `startURL` is the platform's one-time ticket and whose URL filter
    allows the platform, the portal and the platform's
    `SEB_EXTRA_ALLOWED_HOSTS`; the student's Config Key reaches `/launch`
    signed in the launch token (`seb` claim). An exam token without it is
    refused, unless it carries a `kiosk` claim instead (ADR-089), which
    skips the SEB header check.
13. **The host never reads nor runs git on a student's `.git`** (audit
    L23). Of `work/.git` the host knows one thing, whether it exists
    (`inspectWorkspace`, an `lstat`); it reads none of its contents. Host
    git runs only on the repository the same call creates, in a `work/` the
    portal's uid owns and no group nor other may write. Everything else —
    an existing `.git` of any kind, or a `work/` already the container's —
    is completed and configured inside the container (`completionScript`,
    `identityScript`, through `engine.exec`), as the student.
14. **The port proxy is closed and code-server's answers are filtered** on
    the origin every session shares (audit L24). code-server runs with
    `--disable-proxy`; the proxy refuses `/proxy/<port>/` and
    `/absproxy/<port>/` (403), drops `Set-Cookie` and
    `Service-Worker-Allowed` from every upstream answer, and serves
    `/vscode-remote-resource` with `CSP: default-src 'none'; sandbox` and
    `nosniff`; `quiz-base` ships no notebook support (its contract check,
    `--base` only). A course image derived from it may bring notebooks
    back ([ADR-146 §9](../../docs/adr/ADR-146-images-publiques-de-l-espace-de-travail.md)):
    it then controls what code-server serves on the shared origin, a risk
    the product owner accepted for that course's own sessions and, since
    the staff's review sessions run the project's image
    ([ADR-147](../../docs/adr/ADR-147-depot-de-distribution-dans-l-espace-de-travail.md)
    §6, §8), for a staff member's browser across courses and the students'
    notebook outputs shown there; the platform's own runs (the default, the
    collection's reader, the review wipe, the admission) are always
    `quiz-base`. Gaps and the full fix: [ADR-047, amendment of 2026-10-11](../../docs/adr/ADR-047-espace-de-travail-en-ligne.md#amendment-2026-10-11-one-origin-for-every-session-audit-l24).
15. **Nothing published comes from a host-side read of `work/`**
    ([ADR-130, correction of 2026-11-16](../../docs/adr/ADR-130-releve-de-l-espace-de-travail-a-l-echeance.md#correction-2026-11-16-the-collection-reads-through-a-confined-reader),
    which gives the reason). Whatever leaves the engine VM reads `work/`
    through the confined reader (`engine/reader.ts`) and treats its output
    as data (`git/workArchive.ts`); what it publishes is something the
    student can read already. The host itself only asks whether `work/`
    exists (`git/hostReads.test.ts`). The portal takes no snapshot:
    `shadow.git` is the sandboxed root timer's, untrusted, exported with the
    daily backup (deploy/RUNBOOK.md). The reader is the platform's, not a
    session: not in the quota, removed on every exit path, swept at startup.
16. **Only admitted digests run, and nothing is pulled at a start**
    ([ADR-146](../../docs/adr/ADR-146-images-publiques-de-l-espace-de-travail.md)).
    Every container the portal starts carries `--pull=never` (`PULL_NEVER`)
    and `--user 1000:1000` (`SESSION_USER`), `run-hardened.sh` too; an image
    reaches the engine only by a deploy or an admission, pulled by digest.
    A null `imageRef` runs the default (`CODESPACE_DEFAULT_IMAGE`, the
    platform's own, admitted at startup without a check); any other
    reference runs only once `admitted_images` holds it `ready` under that
    very reference (one row per reference), else the start is refused
    (`ImageNotAdmittedError`, a page of its own, no container) — and so is
    an image the store no longer holds. The reader, the review wipe and the
    admission containers run the default, never a course's image; a review
    session (ADR-129, and an owner's on the distribution repository,
    ADR-147) runs the image its token's `image` claim names, the default
    when null, refused like any other start when not admitted. The sync stores a reference
    not admitted; a running container keeps the image it started with
    (`sessions.image`). The admission (`images/admission.ts`) reads the
    registry anonymously, decides on the manifest (`manifestVerdict`: the
    first uncompressed layers against a released `quiz-base`,
    `CODESPACE_BASE_RELEASES`, never a label; `User`, `Entrypoint`, `Cmd`;
    the size ceiling), keeps the free-disk floor before every pull, then
    runs the BASE's contract check, read from the base's own image and
    piped over stdin, in an admission container (`engine/admission.ts`, a
    helper of `engine/helper.ts` like the reader) under a session's
    hardening, `--network none`, nothing mounted: no session, not in the
    quota, removed on every exit path, swept at startup. **The portal never
    removes an image**: staging and production share the store, so an
    un-admission removes the row only and the administrator frees disk by
    hand. Admission catches accidents, not the image's author: protection
    is the run time's flags.

## Commands

```bash
pnpm --filter @quiz/codespace build
pnpm --filter @quiz/codespace typecheck
VITEST_MAX_WORKERS=4 pnpm --filter @quiz/codespace test   # unit: no Podman, no forge
pnpm --filter @quiz/codespace test:integration            # rootful Podman + Forgejo; never in CI
```

The unit suite needs `git` (the git channel and staging tests run real git
on temporary repositories) and nothing else. The integration suite needs
`sudo infra/net/setup.sh` (the `codespace` network and nftables), the
sessions' image (`images/build.sh`, then `images/quiz-base/test.sh` and its
two siblings, README § Testing; `CODESPACE_DEFAULT_IMAGE` in `.env` naming
the tag it built, `CODESPACE_IMAGE` its alias), the rootful socket `/run/podman/podman.sock` (the
user in the `podman` group, docs/setup-workstation.md) and, for the relay,
the Forgejo of `infra/compose.dev.yml` with `FORGE_KIND=forgejo`. The portal
listens on :3100 (`pnpm --filter @quiz/codespace dev`, with
`apps/codespace/.env` from `.env.example`). This component is privileged;
the nftables rules are the only expected use of sudo.

## Conventions

- Any code-server, Podman or nftables option whose existence has not been
  verified in the pinned version is marked `TODO(verify)` with the version.
- Decisions go into the repository's `docs/adr/` (the portal has none of
  its own). Do not modify `project.md` (history).
- Schema changes: `pnpm --filter @quiz/codespace db:generate` writes the
  SQLite migration into `drizzle/`; `src/db/client.ts` applies them on open.
