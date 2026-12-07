# ADR-078 — The workspace's git relay: Quiz issues a token scoped to one repository, the App key stays on the app VM

## Status

Accepted (2026-10-07, product owner: option B below), revised the same day
after a spec challenge; §7 confirmed by the product owner. Consolidated on
2026-11-08, changing no decision: the amendments of 2026-10-11 (service
tokens, audit M11 and L25; #743) and 2026-10-29 (#958, `commit`) are folded
into §2, [§10](#10-the-service-tokens-quiz-signs-for-the-portal) and
[§11](#11-under-the-commit-strategy-the-workspace-follows-the-repositorys-writability);
the [historical record](history/ADR-078-codespace-git-relay-tokens.md) keeps
the original text and the [correspondence table](#correspondence-of-old-references)
maps it. The 2026-10-14 amendment (M3-14f: the App no longer reads
organization secrets) is folded into the Context's list of the App's
permissions. Two factual updates, no decision: §5 says Quiz's Caddy
fragment filters both paths of §2 (it said "this one path"), and §10's
door says the allow-list is in place and answers 403 to every other
address (it said it waited for the owner, #744). Delivered by merge task M6-10
([task card](../merge/history/09-tasks-delivered.md#m6-10-git-relay-through-quiz-issued-scoped-tokens-adr-078));
its staging checks are tracked in [progress](../merge/PROGRESS.md).
`CLAUDE.md` invariant 15 summarizes this record and points here; the full
summary is under [Consequences](#consequences). Amended 2026-11-14 by
[ADR-129](ADR-129-depot-ouvert-par-l-equipe-dans-l-espace-de-travail.md)
(the staff's review session: a read grant on a reviewed repository, §2,
§6, §9): [§12](#12-amendment-2026-11-14-the-staffs-review-session-adr-129).
Amended 2026-11-16 by [ADR-130](ADR-130-releve-de-l-espace-de-travail-a-l-echeance.md)
(the workspace collected at the deadline): context fact 1 and §7 corrected
(the lock binds the App), §2's relay head narrowed to a SHA-1,
[§13](#13-amendment-2026-11-16-the-collection-at-the-deadline-adr-130).
Amended 2026-11-18 by [ADR-132](ADR-132-mise-a-jour-du-projet-greffee-a-la-correction.md)
§11 (the teacher's update fetched into an `online` workspace): one more use
of the write grant, no rule changed,
[§14](#14-amendment-2026-11-18-the-teachers-update-adr-132).
Amended 2026-11-26 by [ADR-147](ADR-147-depot-de-distribution-dans-l-espace-de-travail.md)
(an owner's read grant on the distribution in every mode, §2 check 3,
§9, §12): [§15](#15-amendment-2026-11-26-the-distributions-review-adr-147).
Extended 2026-11-26 by [ADR-149](ADR-149-mode-de-travail-au-choix.md) §2:
a `hybrid` project's workspace relays as an `online` one's, and §11 applies
to it too; no rule changed.
Amended 2026-12-07 (#1255): the transition ended, heig-classroom's launch
tokens are refused and Quiz is the only issuer,
[§16](#16-amendment-2026-12-07-quiz-the-only-issuer).

Scope: how the online workspace portal (`apps/codespace`, on the engine VM)
reaches a student's GitHub repository — seeding a workspace from it and
relaying the student's pushes from `staging.git` to it — what Quiz
checks before it lets it, and the HS256 tokens of the boundary between
Quiz and the portal. Not the portal's container hardening, the git
channel inside the engine VM, nor the freeze-and-collect exam mode of
ADR-075 (no git channel there).

Relations: settles the question ADR-047's M6-03 amendment (a) left open
("whether Quiz's own App key goes on the engine VM … an ADR at
M6-04/M6-05 decides it"), and with it the seeding note of its M6-06
amendment; ADR-047 carries a pointer. Amends, for `online` projects under
`commit`, the start route's closing rule of ADR-047 §6 (§11). Applies root
invariant 15 (ADR-035, D23, N-SEC-16..18) and ADR-010 to the portal; adds
no secret to ADR-010's list. Reads F-PROJ-09 (the lock and the App's
bypass) and F-PROJ-11 (the receipt time) as they stand.

## Context

In the `online` work mode (ADR-047 as amended 2026-10-07) the student is
invited with `pull` only, and under `online_seb` not at all: the workspace
is the one write path to the repository. A student's `git push` from the
container lands in the session's bare `staging.git` on the engine VM, its
`PushEvent` row is written (the proof of submission, the portal's invariant
10), and a relay job pushes it on to GitHub (`src/git/relay.ts`). The
portal also needs to read the repository once, at the first start of a
session, to seed `staging.git` (`ensureStagingRepo`, lab mode: a mirror of
the student's repository; exam mode: the teacher's template, which is the
project's distribution repository). Quiz's repositories are private by
default, so both directions need a GitHub credential.

heig-classroom's portal held classroom's App private key on the engine VM
(`/etc/codespace/github-app.pem`) and minted installation tokens itself,
one per organization, with every permission of the App. M6-03 refused that
App and imported neither its key nor its forge: the portal ran with
`FORGE_KIND=none`, nothing was relayed, and a private distribution
repository could not seed a workspace. The open question was whether Quiz's
own App key goes on the engine VM.

The engine VM is the platform's most exposed machine: it runs students'
code in containers (hardened, but a container escape is the threat model of
`apps/runner` and `apps/codespace` alike) and serves code-server to the
internet. Quiz's App is installed with "All repositories" on its
organizations (F-GH-03) and holds `administration`, `contents`,
`workflows` and `pull_requests` in write, and reads organization members
and plan, no longer secrets (M3-14f) ([its permissions](../development/github-app.md)). Its key is on the app VM only
(`GITHUB_APP_PRIVATE_KEY_PATH`, ADR-010), and root invariant 15 says it
stays out of the repository and the database, with installation tokens in
memory only.

Three facts of the code, as it stood before this record, bear on what Quiz
must check:

1. **The App bypasses the deadline lock** (F-PROJ-09: the `lock` ruleset
   "blocks pushes on every branch, which the App and the organization's
   administrators bypass"). A relay push made with an App installation
   token is a push by the App: GitHub's lock never refuses it. The `commit`
   strategy leaves the repository open anyway, and the lock is applied
   within 60 s to 5 min of the deadline, not at it.
   *Corrected 2026-11-16 ([ADR-130](ADR-130-releve-de-l-espace-de-travail-a-l-echeance.md)
   §9): wrong. The lock ruleset (`github/lock.ts`) has no bypass actors;
   once applied it refuses every push, a relay's included. The other two
   facts of this item hold.*
2. **Quiz classifies a push by its sender** (`pushedBy`,
   `modules/github/deliveries.ts`). A relayed push has Quiz's App as its
   sender, so without §6 it would be read as the App's own push: not the
   student's last commit, no protected-file check, `push_receipts.is_bot`
   true, and every run on it ineligible for the score (`isEligible`). The
   online student's work would never be graded — contrary to ADR-047's
   consequence "the grading CI … triggers on the relay's pushes exactly as
   on a student's".
3. **The relay force-pushed.** `refspecFor` (`apps/codespace/src/git/relay.ts`)
   wrote `+<sha>:<ref>`. Quiz's App also commits to a student's
   repository — the restore of a protected file (`modules/project/protection.ts`),
   the source sync (`sync.ts`), the deadline commit (`jobs.ts`) — and a
   forced relay would erase those commits on GitHub.

## Decision

### 1. The App key never leaves the app VM (option B)

The portal holds no GitHub App credential, in any environment: the refusal
of `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY_PATH` at startup
(M6-03, `auth/config.ts`) stays, and gains no exception. When the portal
needs GitHub, it asks Quiz, over a signed service route, for an
**installation token scoped to one repository**; Quiz mints it with its
own App on the app VM and hands it over. The portal keeps it in memory and
uses it for that one repository until it expires.

### 2. The service route

`POST /app/codespace/git-token`, on Quiz, registered only when the GitHub
App is configured AND `CODESPACE_URL` is set (as every route of the
`codespace` module: otherwise a 404). Not under `/app/api/`: it is no user
API, and no session cookie or personal API token reaches it.

**The request is the signed token.** `Authorization: Bearer <JWT>`, HS256
over `CODESPACE_LAUNCH_SECRET` — the same secret and the same
`signHs256`/`verifyHs256` as the sync and the launch (ADR-047 §6, M6-01) —
with a body that is empty. Its claims (`GitTokenRequestClaims`, a zod
schema of `packages/contracts/src/codespace.ts`, used by both sides,
invariant 7):

| Claim | Value |
| --- | --- |
| `iss` | `heig-codespace` (the portal) |
| `aud` | `heig-quiz-git-token` — a distinct audience: a launch token (`heig-codespace`), a sync token (`heig-codespace-api`) or any other service token is refused here, and this one is refused everywhere else |
| `iat`, `exp` | `exp - iat` ≤ 60 s; the 30 s leeway of `verifyHs256` |
| `jti` | random, required (`requireJti`); logged by Quiz, and consumed: single use, below |
| `projectId` | the project (the portal's `assignmentId`) |
| `userId` | the Quiz user the workspace belongs to (the launch token's `sub`) |
| `repository` | `owner/name`, as the portal knows it (the launch token's `repo.fullName`, or the sync's `sourceRepo.fullName`) |

Putting the request in the claims binds it to the signature: a token seen
in transit cannot be re-aimed at another repository, and it expires in a
minute.

<a id="amendment-2026-10-11-743-the-relays-requests-are-single-use"></a>

**Single use** (#743, 2026-10-11). Once a request verifies (check 1:
signature, audience, issuer, lifetime, claims), its `jti` is inserted into
`codespace_relay_jtis` (the `codespace` module's table: `jti` primary key,
the request's `exp`, `created_at`; migration `0107`), first thing in the
transaction that reads checks 2 to 5, before any token is minted or head
recorded. The primary key is the guarantee, concurrent presentations
included: a second presentation of the same request is a `401
unauthorized`, like any other refusal of the token, logged at `info` with
its `jti`, not audited. A request captured in transit therefore mints
nothing more than the one call it was signed for. A request that verifies
and is then refused (`404`, `409`, `503`) stays consumed: the portal signs a
fresh one for every call, retries included (`quizForge.ts`). A row is kept
until `exp + HS256_SKEW_SECONDS + 60 s`, the bound of the portal's
`launch_tokens_used` (§10), past which `verifyHs256` refuses the request
anyway. Each call purges the expired rows before it consumes its own, as
the portal does: the table holds a few minutes of requests, and no
scheduled task is needed. All of this holds for both routes of this
section, the token route and the relay declaration below.

**Quiz's checks**, in this order, in one read transaction; the decision is
one pure rule of `@quiz/domain`, `gitTokenRefusal`, built on
`workspaceStartRefusal` so that the start route and the token route cannot
disagree:

1. The token verifies (signature, `alg`, audience, issuer, lifetime, `jti`
   present and not yet consumed); otherwise `401`.
2. The project exists, `userId` names a user, and **a launch token was
   issued to that user for that project** (Quiz's record of launches, §6);
   otherwise `404 not_found`.
3. `repository` is either **the user's own live repository of the
   project** (`isLiveIndividualRepo`: provisioned, not deleted; a staff
   seat's test repository of ADR-077 included) — the grant is then
   `contents: write` — or, **for an `online_seb` project only, the
   project's distribution repository** — the grant is then
   `contents: read`, for seeding the exam workspace from the teacher's
   template (the portal's invariant 11; an `online` workspace mirrors the
   student's own repository and never needs it). Any other repository:
   `404 not_found`. The match is on Quiz's stored name; the
   token is minted on the stored GitHub repository **id**.
4. The project is in an online mode (`online` or `online_seb`; the mode is
   frozen once a workspace was launched, so this only guards a corrupted
   row); otherwise `409 not_online`.
5. **The repository is open**: its effective deadline (its own, else the
   project's, F-PROJ-09) **plus the project's grace** (F-PROJ-01, 30
   minutes by default) is still ahead on the server's clock, the classroom
   is not archived, and the staff have not locked it by hand
   (`project_repos.staff_lock` is not true); otherwise `409 closed`. A
   staff *unlock* after the deadline does not reopen the workspace, as it
   does not reopen the start route: extending the repository's deadline
   does (§8). Why the grace, §7. For an `online` project under the `commit`
   strategy, the bound is the repository's writability instead (§11).
6. The organization's installation is known, not suspended, and GitHub
   answers; otherwise `503 github_unavailable`.

Then Quiz calls `POST /app/installations/{installation_id}/access_tokens`
with the App's JWT and the body
`{ repository_ids: [<id>], permissions: { contents: "write" | "read" } }`
— never `workflows`, `administration`, `pull_requests` nor any other
permission; `metadata: read` comes implicitly — through one function of `apps/api/src/github/app.ts`,
the only place this token is minted.

**The answer** (`GitTokenGrant`, same contracts file), with
`Cache-Control: no-store`:

```json
{
  "token": "ghs_…",
  "expiresAt": "2026-10-07T14:03:11Z",
  "useUntil": "2026-10-07T14:03:11Z",
  "repository": { "fullName": "heig-tin-info/prog-c-lab3-alice", "githubRepoId": 123456789 },
  "permission": "write"
}
```

`expiresAt` is GitHub's (one hour after minting, which GitHub does not let
shorten). `useUntil` is `min(expiresAt, the repository's effective
deadline + the project's grace)` for a write grant (`expiresAt` alone
while §11 lifts the bound), `expiresAt` for a read grant: the portal never
uses the token past it (§3).

**The relay declaration.** Before each relay push, the portal declares
the heads it is about to push on a second, tiny route of the same kind:
`POST /app/codespace/relay-heads`, HS256 over the same secret, audience
`heig-quiz-relay-heads` (refused by the token route, and the token route's
by it), the same `iss`, lifetime, `jti`, `projectId`, `userId` and
`repository` claims, plus `heads: [{ ref, sha }]` (at most 50; a `sha` is
40 hex digits — *2026-11-16: it also took 64, a SHA-256 GitHub never
serves; the contracts now share one `Sha1` schema, ADR-130*). Quiz applies the same checks (`gitTokenRefusal`,
write case) and answers `204`; it records one row per (repository, sha) in
`codespace_relays` (the `codespace` module's table: `github_repo_id`,
`sha`, `ref`, `user_id`, `declared_at`; idempotent on (repository, sha)).
The portal pushes only after the `204`; a refusal is handled as a token
refusal (§3). The declaration is a separate call rather than a claim of the
token request because a token is cached for up to 50 minutes while a
declaration is needed for every push: carrying it on the token request
would mean minting a token per push. How Quiz reads the rows: §6.

**Audit**: each issuance writes `codespace.git_token_issued` (the closed
union of `audit.ts`), subject the project, payload `{ userId, repository,
githubRepoId, permission, expiresAt, jti }` — never the token. A refusal is
logged at `info` with its code and the request's `jti`, not audited (a
portal waiting for a deadline extension retries for hours; §3).

### 3. The portal: a `quiz` forge, a per-repository cache

`FORGE_KIND` gains a fourth value, `quiz`: the `Forge` of `src/git/forge.ts`
whose `authorization(repo)` asks Quiz. It is the default **once the
platform integration is configured**: with `PLATFORM_URL` and
`CODESPACE_LAUNCH_SECRET` set, `FORGE_KIND` defaults to `quiz`; without
them it stays `none`. `none` remains settable explicitly (a portal whose
Quiz has no App). In production the portal refuses `forgejo` (a
development forge whose token would sit on the engine VM) and `github`
(the unconfigured forge, now useless); `quiz` without `PLATFORM_URL` over
`https` is refused there too.

- `pushUrl(repo)` is `https://github.com/<owner>/<name>.git`, credential
  free; `ensureRepo` does nothing (Quiz provisions, `analyse.md` D3).
- **Cache**: in memory only, one entry per (project, user, repository),
  holding the grant. `authorization(repo)` is still called **per relay
  attempt** and per seeding fetch, as the `Forge` contract says. It returns
  the cached token while `now < expiresAt - 10 min` (the refresh margin,
  so that a long push never runs out mid-pack) and `now < useUntil`; past
  the margin it asks Quiz for a new one. **`useUntil` is a hard stop, not a
  refresh point**: the token is used up to `useUntil` and never after it,
  and reaching `useUntil` triggers no new request (when it is the deadline
  plus the grace, Quiz would answer `409 closed` anyway). One request in
  flight per entry (single flight). An entry is dropped at its `useUntil`, when GitHub
  answers `401`/`403` on a push or fetch with it (the next attempt asks
  again, once), and when its session's container is destroyed and no
  `PushEvent` of it is pending. A restart empties the cache; nothing is
  ever written to SQLite, a file, a log or the container.
- **Revocation**: a write token dropped before its `expiresAt` — at its
  `useUntil` in particular — is revoked by the portal
  (`DELETE https://api.github.com/installation/token`, authenticated with
  the token itself), best effort: a failure is logged without the token.
- **Refusals**: `401`, `404` and `409` from Quiz are not outages. The relay
  treats them as it treats `ForgeUnconfiguredError`: the `PushEvent`
  rows stay `pending` with the code in `last_error`, on the slow backoff
  (`UNCONFIGURED_BACKOFF`, up to one attempt an hour), with one `warn` per
  change of cause. `503` and network failures are outages: the ordinary
  backoff, then `failed` once the attempt budget is spent. At seeding, any
  refusal refuses the session with a named cause (`sessions/manager.ts`
  refuses a session whose repository could not be fetched).
- **Declare, then push without force**: §6.
- **The token never reaches git's argv, a URL or a file**: it goes to git
  through `gitAuthEnv` only (`GIT_CONFIG_COUNT`/`KEY_0`/`VALUE_0`, as
  Quiz's `gitRunner({ token })` does), as
  `Authorization: basic base64(x-access-token:<token>)`, and the `quiz`
  forge sets the URL-scoped key `http.https://github.com/.extraheader` (as
  Quiz's `credentialEnv`), so the header is never sent to another host.
  `redactSecrets` (it knows `Authorization:` and `gh?_`) scrubs
  every error message before a log line or `push_events.last_error`; the
  HTTP client that calls Quiz logs neither the response body nor the
  `Authorization` header (`src/logging.ts`). The token never enters a
  student container: seeding and relay run in the portal's process on the
  host, and `CONTAINER_ENV_KEYS` does not change.

### 4. Quiz's side of the redaction

The token exists on the app VM only in the handler's memory, between
GitHub's answer and the reply. Quiz never stores, caches or logs it: the
reply body is not logged (Fastify's request log carries no body; the
`Authorization` header of the request is redacted, ADR-010 §4), the
redaction knows `gh?_` and `x-access-token:` (M1-02), the audit
payload carries no token, and a GitHub error is reported by its status
only. The route's tests search the log and the audit rows for the minted
token.

### 5. The network path

Engine VM → Quiz over **public HTTPS**, to `PLATFORM_URL`
(`https://quiz.chevallier.io`), through the app VM's Caddy on :443. No new
port, no tunnel, no listener on the engine VM: the portal is the client.
As defence in depth, the Caddy fragment of Quiz answers the two paths of
§2 only from the engine VM's address (the mirror of the runner's Caddy,
which accepts only the app VM); the signature stays the authority. The
engine VM reaches `github.com` over HTTPS for the relay itself. A portal
talks to one Quiz: production's portal to production's Quiz, whose App
reaches production organizations only; staging keeps its own App on its
test organization and never the production one (N-SEC-18), and never one
`CODESPACE_LAUNCH_SECRET` for both platforms (M6-03's open point, M6-04).
The opposite direction, Quiz calling the portal's service routes, is §10.

### 6. What Quiz records, how the relay pushes, and how a relayed push is read

- **Launches**: the `codespace` module records, per (project, user), the
  first and last launch token issued (`codespace_launches`, its own table,
  written in the start route's transaction beside `markLaunched`); a staff
  seat's launch is recorded too (it still freezes nothing, ADR-077).
  Check 2 reads it. Nothing in it is a secret.
- **The relay never forces.** `refspecFor` is `<sha>:<ref>`, without
  `+`: a relay push is a fast-forward or nothing, so it can never erase a
  commit of Quiz's App (a restore, a sync, a deadline commit) nor anything
  else on GitHub. A branch deletion is not relayed. On a
  **non-fast-forward rejection** the portal fetches GitHub's head of that
  branch into `staging.git` (with the same token, which reads): **the
  branch in `staging.git` moves to GitHub's head**, dropping the student's
  rejected commit from that branch there, so that the student's next
  `git pull` in the workspace brings Quiz's commit in and their next push
  fast-forwards. The rejected `PushEvent` rows take a terminal state,
  `rejected`, with GitHub's reason: the student sees it in the workspace
  (the status bar extension that reads the session's state) and
  the staff in the project's workspace list. The student's commit is not
  lost: it survives in their workspace clone and in its `PushEvent` (ref
  and sha).
- **Attribution by an explicit expected-relay record.** A webhook push
  whose sender is Quiz's App is the **student's** only when its `after`
  matches a row of `codespace_relays` for that repository — a head the
  portal declared before pushing it (§2). It is then read as a person's
  push: `is_bot` false, the student's last commit, the protected-file
  check (the App restores a protected file the workspace changed, as in
  `free` mode), runs on it eligible for the score. Any other push by the
  App stays the App's. The rule does not depend on when the App
  inserts its own `bot_commits` rows relative to moving the ref (that
  ordering had a known race in the code, out of this record's scope; the
  M6-10 card notes it). The intake reads `codespace_relays` by join (a
  read of another module's table, allowed); it stays one indexed lookup
  within N-SEC-17's 100 ms.
- **Receipt time is Quiz's, not `staging.git`'s.** `staging.git` is not
  "the server" of invariant 5: a push landing there is not received by
  Quiz. The receipt time stays F-PROJ-11's, the moment Quiz receives the
  push webhook from GitHub. The relay's delay — seconds in the ordinary
  case — counts exactly as a home network's delay counts in `free` mode.
  The `PushEvent` row stays the portal's evidence for a dispute; Quiz does
  not read it.

### 7. Why Quiz checks the deadline itself

GitHub's lock is not a guard here: the token is the App's, and the App
bypasses the lock (fact 1 of the context); under `commit` nothing is
locked; the lock lands up to minutes after the deadline; and only Quiz
knows a repository's own, later deadline (the sync sends the project's).
**Until the deadline plus the grace** (decided by the orchestrator on
2026-10-07, confirmed by the product owner the same day). Quiz grants
write tokens, and accepts relay declarations, until the repository's
effective deadline plus the project's grace; after that, `409 closed`. This mirrors
`free` mode, where a push after the deadline is still received and marked
late (F-PROJ-11), never counted in the frozen score. It also keeps the
routine end of a session from leaving pushes stuck: a student who pushes in
the last seconds, or whose relay waits out a short GitHub hiccup, is
relayed within the grace, received late if it is late, and judged by the
receipt time like any other push. A token minted before that limit is
bounded by `useUntil` (§2). For an `online` project under `commit`, the
bound is the repository's writability (§11).

*Corrected 2026-11-16 ([ADR-130](ADR-130-releve-de-l-espace-de-travail-a-l-echeance.md)
§9): the lock does bind the App's tokens. Under `lock`, a relay that reaches
GitHub after the deadline job applied the lock — seconds after the deadline —
is refused (`[remote rejected]`) and takes the terminal `rejected` state; it
is not received late within the grace. Quiz's own check stays needed for the
seconds before the lock, under `commit`, and for a repository's own later
deadline. Work saved but not pushed at the deadline is collected by the
platform (§13).*

What remains: GitHub keeps a token valid until its `expiresAt`, up to an
hour past `useUntil`, and only the portal's discipline (`useUntil`, then
revocation) stops its use. A push made with it then is **received late**
(F-PROJ-11): it never moves the frozen score and the staff see it marked
after the deadline; without a declaration it is not even the student's
(§6). That is the residual exposure accepted with option B.

### 8. Pushes still pending after the grace

A push recorded in `staging.git` but not relayed by the end of the grace
(GitHub or Quiz down for that long) cannot be relayed afterwards: Quiz
answers `409 closed`. Its rows stay `pending` (§3), its `PushEvent` is
the evidence, and the staff decide: extending the repository's own
deadline (F-PROJ-09 (1)) makes Quiz grant again, and the relay resumes by
itself within its backoff, received against the new deadline. Under §11,
the same holds once the repository is locked or archived.

### 9. Blast radius

If the engine VM is compromised — a container escape, the portal's process
— the attacker holds `CODESPACE_LAUNCH_SECRET` and the tokens in memory.
With them they can push to and read **the repository of every student who
launched a workspace on a project still open** (before its effective
deadline plus the grace, or, under the `commit` strategy, while the
repository is writable: §11), contents only, until
`CODESPACE_LAUNCH_SECRET` is rotated, and with the tokens already minted
for at most an hour after that; and read the distribution repositories of
the open `online_seb` projects among them. They cannot touch any
other repository, change settings, rulesets, collaborators, secrets or
workflows (no `workflows` permission: a push that changes
`.github/workflows/` is refused by GitHub), nor reach another organization;
every token they obtain is audited by Quiz.

**The relay declaration is no defence here.** Holding the secret, the
attacker can sign `relay-heads` for any sha on any of those repositories,
and their pushes would then be read as the students' (§6): graded, the
student's last commit. The declaration exists so that Quiz's own App
commits are never misread as a student's, and a student's relayed work is
never misread as the App's; it does not authenticate the portal against
its own compromise. What bounds the damage is the scope above and the
deadline plus the grace (under §11, the lock or the archive).

**Force and deletion.** The portal's no-force rule binds the portal, not an
attacker holding a token. GitHub's guard is the `hgc-protect` ruleset
(`apps/api/src/github/provision.ts`, ADR-047 §2), with two limits: it
covers **only the default branch** (`~DEFAULT_BRANCH`), so a forced push
or a deletion on any other branch is not refused; and it is **absent**
(`ruleset_id` null) where the organization's plan has no rulesets on
private repositories. It has no bypass actors, so where it exists it binds
the App's tokens too. M6-10's staging checks verify on the staging App that
it refuses a forced push made with an App installation token on the default
branch, and record that a non-default branch accepts one.

Under classroom's design
(option A) the same compromise yields the App's private key: every
permission of the App on every repository of every organization that
installed it, until the key is rotated.

<a id="amendment-2026-10-11-service-tokens-bound-to-their-request-single-use"></a>

### 10. The service tokens Quiz signs for the portal

The opposite direction of §2 (security audit M11 and L25, 2026-10-11): the
service tokens Quiz signs for the portal's two routes
(`PUT /api/assignments/:id`, `GET /api/assignments/:id/sessions`, ADR-047),
and the lifetime of every HS256 token of the boundary.

- **Bound to one request (audit L25).** A service token carries `jti`
  (random), `method`, `path` (path and query, as the portal reads
  `request.url`) and, when the request has a body, `bodyHash`: the SHA-256 of
  the body's exact bytes, base64url. The three are `@quiz/domain`'s
  `requestBinding` (pure, Web Crypto), computed by Quiz from the request it
  sends (`portalCall`, `modules/codespace/service.ts`) and by the portal
  from the request it received (its service routes parse JSON as bytes, any
  other content type is a 415); `bindingMismatch` compares them. The shape is
  `ServiceTokenClaims` of `@quiz/contracts`: `iss` is `heig-quiz` and `aud`
  `heig-codespace-api`, nothing else, `method` `GET` or `PUT`. An unbound
  token is refused. (Before, a service token was a two-minute bearer,
  reusable on either route by whoever saw it.)
- **heig-classroom signs no service token for this portal.** Its own
  portal has been stopped since the M6-04 switch and never served a real
  class (`apps/codespace/deploy/RUNBOOK.md`, The switch, step 4); its launch tokens
  stay accepted for the transition (docs/merge/06 §6.2), its service tokens
  are refused. *Superseded by [§16](#16-amendment-2026-12-07-quiz-the-only-issuer):
  its launch tokens are refused too.*
- **Single use.** Once the binding holds, the portal consumes the `jti` in
  `launch_tokens_used`, the launch tokens' table (the primary key is the
  guarantee); a replay is a 401. Quiz signs a fresh token for every call,
  retries included.
- **Rows outlive the token (audit M11).** `verifyHs256` accepts a token
  until `exp + 30 s` (`HS256_SKEW_SECONDS`); a purge at `exp` let a used
  launch link serve again for thirty seconds. A consumed `jti`'s row is
  kept until `exp + 30 s + 60 s`.
- **Lifetimes are capped by the contract.** `exp - iat` must be positive and
  at most `LAUNCH_TOKEN_TTL_SECONDS` (300) for a launch token and
  `SERVICE_TOKEN_TTL_SECONDS` (120) for a service token, as §2 does
  for the relay's requests (60): a token signed for longer is refused before
  it expires, and the purge's bound holds for every row.
- **Deploy skew.** No release accepts both forms (bound and unbound). Both
  apps deploy from the same commit, the application first (`deploy-staging`,
  then `deploy-production` before `deploy-codespace-prod`, `.github/workflows/ci.yml`):
  an old portal ignores the new claims, and a new portal only ever meets the
  new Quiz. Rolling the application back alone leaves the sync and the
  staff's workspace list refused (401) until the portal is rolled back too;
  launches are unaffected. `deploy/smoke.mjs` signs bound tokens.
- **The disk (audit M11).** In code, one push into a staging repository is
  capped by `receive.maxInputSize` (100 MiB, `RECEIVE_MAX_INPUT_BYTES`). The
  rest is the owner's checklist (`apps/codespace/deploy/RUNBOOK.md`, Disk):
  a quota per work volume (XFS project quota or a bounded volume), the
  portal's SQLite on a partition of its own, a free-space alert.
- **The door (audit L25).** Only the application VM calls the service
  routes: a Caddy allow-list on `/api/*` answers 403 to every other address
  (`@service_elsewhere` in `apps/codespace/deploy/Caddyfile`;
  [#744](https://github.com/heig-tin-info/heig-quiz/issues/744),
  `apps/codespace/deploy/RUNBOOK.md`, The service API's door).

<a id="amendment-2026-10-29-958-under-commit-the-workspace-follows-the-repositorys-writability"></a>

### 11. Under the `commit` strategy, the workspace follows the repository's writability

Scope: check 5 of §2, the write grant's `useUntil` (§2), §7, §8 and §9's
bound, for an `online` project whose deadline strategy is `commit`
(F-PROJ-09); and, for the same projects, the start route's closing rule
(ADR-047 §6) and the deadline Quiz sends the portal. Under `lock`, for an
`online_seb` exam, and for every other check, the rest of this record
applies as written.

- **Decision (product owner, 2026-10-29, #958).** Under `commit` ("the
  repositories stay open, a commit marks the deadline") the online
  workspace works and pushes after the deadline exactly as git can: "if
  they can push with git, they can push by the other means too". The
  deadline commit Quiz's App pushes separates the work before the deadline
  from the work after it; a force push that removes it is visible and the
  teacher can contest it.
- **The rule, one for the start route and the relay.**
  `workspaceClosesAt` (`@quiz/domain`, `workMode.ts`) is null for an
  `online` project under `commit` while GitHub keeps the repository
  writable — `writableUnderCommit`, next to `deadlineWantsLock`, the rule
  of what GitHub should hold: no staff lock wanted, no lock held
  (`locked_at` null), the project not archived. Otherwise it is the
  effective deadline (the start route) or the effective deadline plus the
  grace (the relay). With no bound, the start route opens a
  workspace and the relay grants a write token until the repository is
  locked or archived; an archived classroom still closes both, and the
  write grant's `useUntil` is GitHub's `expiresAt` alone (at most an
  hour). A staff lock, a lock GitHub holds or an archived project falls
  back to the deadline, and past it `409 closed`.
- **The portal.** Its `closesAt` (from `CodespaceAssignmentSync.deadlineAt`)
  gates `/launch` and feeds the workspace's countdown; it closes no running
  session. For these projects Quiz sends `deadlineAt: null`
  (`portalDeadline`): the portal treats the assignment as one without a
  deadline — launches always open, no countdown — and Quiz's start route,
  the only issuer of launch tokens, decides student by student. A change of
  the deadline strategy re-syncs the project. The portal's code did not
  change for it.
- **Unchanged.** One repository, `contents` only, at most an hour, kept in
  memory, every issuance audited without the token, an App push counted as
  the student's only when its head was declared (§6). A push relayed after
  the deadline is received late (F-PROJ-11): it never moves the frozen
  score and the staff see it marked after the deadline. An `online_seb`
  exam keeps its deadline everywhere, its read grant on the distribution
  included.
- **What it widens.** §9's blast radius under `commit`: a compromised
  portal reaches the repositories of those projects until they are locked
  or archived, rather than until their deadline plus the grace. The
  deadline commit and the receipt times keep what it could add after the
  deadline apart from the graded work. A token minted before a staff lock
  is no longer cut at the deadline: it may push until its own expiry (at
  most one hour) or until the settle job applies GitHub's lock, whichever
  comes first.
- **Open.** Whether criteria and LLM grading should read commits received
  after the deadline: [06](../spec/06-questions-ouvertes.md), question 61.

<a id="amendment-2026-11-14-the-staffs-review-session"></a>

### 12. Amendment 2026-11-14: the staff's review session (ADR-129)

Scope: §2 (the token route's checks and its claims), §6 (the launch
records) and §9 (the blast radius), for a request that names a reviewed
repository. [ADR-129](ADR-129-depot-ouvert-par-l-equipe-dans-l-espace-de-travail.md)
§7 owns the rule (product owner and orchestrator, 2026-11-14); this section
names what changes here.

- **A read grant for a reviewed repository.** `GitTokenRequestClaims`
  gains an optional `reviewRepoId` (a `project_repos.id`). The token route
  decides a request that carries it by ADR-129 §7 only — a fresh review
  record of that user on that repository (its window: ADR-129 §6), the
  user's staff access re-read at the request, the recorded repository, and
  ADR-129's `staffReviewRefusal` — and grants **read**, `useUntil` =
  `expiresAt`, whatever the work mode, deadline or lock. A request without
  the claim is decided by checks 2–5 above, unchanged: a review launch is
  never a launch of check 2.
- **The relay declaration is unchanged.** `RelayHeadsClaims` gains nothing;
  a declaration naming a repository that is not the user's own is already
  refused by checks 2–3.
- **Launch records (§6).** A review launch writes `codespace_reviews`
  (ADR-129 §6), never `codespace_launches`, and never `markLaunched`.
- **Audit (§2).** A review grant's `codespace.git_token_issued` carries
  `permission: "read"` and `reviewRepoId`; the launch itself is
  `codespace.review_launched` (ADR-129 §8).
- **Blast radius (§9).** A compromised portal may also obtain read tokens
  on a repository a staff member launched a review of, within ADR-129 §6's
  window and while that member's access holds, whatever its mode — `free`
  repositories and frozen exams included —; contents only, never a write.
  ADR-129, Consequences.

<a id="amendment-2026-11-16-the-collection-at-the-deadline"></a>

### 13. Amendment 2026-11-16: the collection at the deadline (ADR-130)

Scope: what the write grant of §2 may be used for, and §9. [ADR-130](ADR-130-releve-de-l-espace-de-travail-a-l-echeance.md)
owns the rule (product owner, 2026-11-16); this section names what changes
here.

- **The condition is unchanged.** When Quiz orders a repository's collection
  (ADR-130 §4), the portal obtains its token exactly as for a relay: the
  same request, checks 2 to 6, a `contents: write` grant on the student's own
  repository. The collection is attempted only within the effective deadline
  plus the grace (under §11, while the repository is writable), so check 5
  needs no exception, and Quiz orders it before the lock.
- **One more use of it.** With that grant the portal pushes one throwaway
  commit to the temporary ref Quiz names in the order
  (`refs/quiz/collect/…`): a new ref, never a branch, never forced, with no
  relay declaration and no `PushEvent`. The branch moves by Quiz's own
  GitHub-signed commit, never by the portal.
- **Blast radius (§9).** The same repositories, the same window, the same
  permission — and one addition: the App signs a tree the portal composed.
  A compromised portal can therefore have the collected commit, signed by
  the App and counted on time, carry any content in the student's own
  files, as a declared relay push of it already could (§9). What it cannot
  have the App sign is a change to a protected file or to
  `.github/workflows/`: before signing, Quiz checks that the pushed tree is
  the one reported and that every entry under the kept paths equals the
  base's, and signs nothing otherwise (ADR-130 §4.3). Only the deadline
  job's collection path writes a `collected` receipt, dated by Quiz
  (ADR-130 §6).

### 14. Amendment 2026-11-18: the teacher's update (ADR-132)

[ADR-132](ADR-132-mise-a-jour-du-projet-greffee-a-la-correction.md) §11
owns the rule. The write grant of §2 serves one more use: fetching, from the
student's own repository, the commit a teacher's sync pushed there, onto a
non-branch ref of the staging repository. The token is obtained exactly as
for a relay (checks 2 to 6, the cache of §3), and only when the staging
repository lacks the commit; a forge with no credentials at all fetches
anonymously, as the seeding does. No rule changes, the read grant
on the distribution stays `online_seb`'s, nothing is written on GitHub, and
§9's blast radius gains nothing.

### 15. Amendment 2026-11-26: the distribution's review (ADR-147)

[ADR-147](ADR-147-depot-de-distribution-dans-l-espace-de-travail.md) §5
owns the rule (product owner, 2026-11-26); this section names what changes
here.

- **Check 3 gains a staff read grant on the distribution, in every mode.**
  `GitTokenRequestClaims` gains an optional `reviewDistribution: true`,
  never beside `reviewRepoId`. A request carrying it is decided by
  ADR-147 §5 only: a fresh `codespace_reviews` record of that user on
  that project with a null repository, the user's ownership of the course
  re-read at the request, the stored distribution's name, and
  `distributionReviewRefusal`;
  the grant is `contents: read` on the stored `distribution_repo_id`,
  `useUntil` = `expiresAt`, whatever the mode, the project's state, the
  deadline or a lock. Without the claim, checks 2–5 hold unchanged, and the
  distribution's read grant of check 3 stays `online_seb`'s seeding.
- **§12** is unchanged for a repository's review; the relay declaration
  gains nothing.
- **Blast radius (§9).** A compromised portal may also obtain read tokens
  on a project's distribution within ADR-129 §6's window after an owner
  launched a session on it, while that ownership holds; small, since every
  student of a published project already reads it, and in a draft or
  scheduled project the handout before publication.

### 16. Amendment 2026-12-07: Quiz, the only issuer

heig-classroom is retired (product owner, 2026-12-07; #1255), and Quiz's
portal instances started on fresh databases (`apps/codespace/deploy/RUNBOOK.md`,
The switch). The transition of docs/merge/06 §6.2 has ended: Quiz
(`heig-quiz`, `QUIZ_CODESPACE_ISSUER` of `@quiz/contracts`) is the only
issuer of launch, review and service tokens, and the portal refuses
heig-classroom's launch tokens like its service tokens. §10's sentence on
heig-classroom's launch tokens no longer holds.

## Consequences

- The relay and private seeding work in production without a GitHub
  credential at rest on the engine VM; the M6-06 note "a private
  distribution repository cannot seed a workspace" is lifted.
- **The rule in brief.** Root `CLAUDE.md` invariant 15 summarizes it and
  points here; `apps/codespace/CLAUDE.md` names the `quiz` forge. The full
  summary, with §11: "The
  online workspace portal (`apps/codespace`) never holds an App credential:
  it obtains from Quiz, through the HS256 service route of ADR-078, an
  installation token scoped to one repository (`contents` only), valid at
  most an hour, which it keeps in memory only and hands to git through the
  environment, never in a URL, argv or file; Quiz issues one only for a
  repository of an online project the student launched, before its effective
  deadline plus the grace, or, for an `online` project under the `commit`
  strategy, while the repository is writable, and audits each issuance
  without the token; an App push counts as the student's only when the
  portal declared its head beforehand — a rule that keeps Quiz's own commits
  from being misread, not a defence against a compromised portal, which
  holds the signing secret."
- Submission depends on two services: Quiz must be up for a relay to
  proceed (a cached token covers up to 50 minutes of a Quiz outage). A Quiz
  outage at the deadline leaves pushes pending, recoverable by §8.
  The workspace was already a submission dependency (ADR-047,
  Consequences).
- Without `workflows`, a student who edits a file under
  `.github/workflows/` in the workspace cannot have any later push relayed
  (GitHub refuses the whole atomic push) until they revert it. That is the
  intended protection of the grading workflow; the refusal surfaces as a
  `rejected` `PushEvent` with GitHub's reason, like a non-fast-forward
  (§6), to the student and to the staff.
- A student whose push is rejected because Quiz's App committed meanwhile
  (a restore, a sync, rarely the deadline commit) must pull before pushing
  again — the ordinary git workflow, visible in the workspace.
- GitHub's limits: one token per repository and hour at most in steady
  state, minted with the App's JWT; negligible beside the 5 000 requests an
  hour per installation (N-PERF-07).
- No new secret (ADR-010 unchanged); one new audit action; three tables
  of the `codespace` module (`codespace_launches`, `codespace_relays`,
  `codespace_relay_jtis`); contracts `GitTokenRequestClaims`, `GitTokenGrant`
  and `RelayHeadsClaims`; one pure rule `gitTokenRefusal`; a change of
  `pushedBy` in the `github` module, with tests that a declared relayed
  push is graded and that any other App push still is not; the relay's
  `refspecFor` without force and its `rejected` state, with tests.

## Alternatives considered

- **A — The App key on the engine VM** (heig-classroom's design: the PEM at
  `/etc/codespace/github-app.pem`, organization-wide installation tokens
  minted by the portal). Rejected: a container escape on the most exposed
  VM compromises every organization that installed Quiz's App, with every
  permission, until rotation; it contradicts invariant 15's intent and
  N-SEC-16/N-SEC-18 (the key on one VM, staging and production apart), and
  two VMs holding the key double what ADR-010's rotation must cover.
- **A second App with contents permission only, its key on the engine VM.**
  Rejected: still a long-lived key on that VM reaching every repository of
  every organization that installs it, a second App to register, install
  and rotate (and its staging twin), and no deadline check at all.
- **C — Quiz as a git proxy**: the portal pushes and fetches through Quiz
  (smart HTTP), Quiz relays to GitHub with a token that never leaves the
  app VM. Zero GitHub credential on the engine VM, and Quiz sees every push
  as it happens (its receipt time could be the push's). Rejected **for
  now** for its cost: a git server or proxy inside the API, pack traffic
  and seeding clones through the 1-vCPU app VM that serves production and
  staging, on the event loop every live evaluation uses. It remains a
  possible later evolution: the portal's `Forge` interface is the seam (a
  forge whose `pushUrl` is Quiz's), and the checks of §2 would carry over
  unchanged.
- **Fine-grained personal access tokens** or a machine user. Rejected: a
  person's long-lived credential, organization-wide, outside the App's
  audit and installation model.
- **Relying on GitHub's lock instead of a deadline check.** Rejected: the
  App bypasses the lock (F-PROJ-09) and the token is the App's (§7).

## Correspondence of old references

§1–§9 keep their numbers. The three amendments, cited by date in code and
documents, resolve as follows; their old anchors are kept on the sections
that hold them now. Their full text is the
[historical record](history/ADR-078-codespace-git-relay-tokens.md).

| Old reference | Current section |
| --- | --- |
| §1–§9 | same numbers |
| §2 "point 8", §8 "point 3" | §8, §3 |
| Amendment 2026-10-11, service tokens bound to their request, single use (audit M11, L25) | [§10](#10-the-service-tokens-quiz-signs-for-the-portal); its bullet "§2's route" in [§2](#2-the-service-route), Single use |
| Amendment 2026-10-11 (#743), the relay's requests are single use | [§2](#2-the-service-route), Single use; check 1 |
| Amendment 2026-10-29 (#958), under `commit` the workspace follows the repository's writability | [§11](#11-under-the-commit-strategy-the-workspace-follows-the-repositorys-writability); its effect in §2 check 5 and `useUntil`, §7, §8, §9 |
| Amendment 2026-10-14 (M3-14f), the App's permissions no longer include organization secrets | [Context](#context), the list of the App's permissions |
| Consequences, "Root `CLAUDE.md`, invariant 15, gains" | [Consequences](#consequences), The rule in brief |
