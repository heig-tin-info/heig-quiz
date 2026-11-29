# ADR-151 — Class insights over MCP: aggregates, and student rows under the owner's unlock

## Status

Proposed (2026-11-29). Decisions 1 to 5 are the product owner's
(2026-11-29); decisions 6 to 13 are defaults of the orchestrator and the
implementer within them, which the product owner may revisit.

Scope: the MCP tool `get_classroom_insights`, its route
`GET /app/api/classrooms/:id/insights/assistant`, and the course owner's
unlock of a classroom's student rows for one connection (`insights_unlocks`).

Relations: carries out and amends [ADR-150](ADR-150-indicateurs-de-la-classe.md)
§13. Amends [ADR-022](ADR-022-jetons-api-et-serveur-mcp.md) §C and its
Consequences, the Deferred list of [ADR-080](ADR-080-assistant-enseignant.md)
§8, F-LLM-06, F-STAT-07, N-DATA-05 and N-DATA-07; records an acceptance under
open question 43. Depends on ADR-022 §C, addendum of 2026-11-29 (project
grading under the handle), which comes before it. Leaves the scopes of
[ADR-113](ADR-113-portee-des-jetons-personnels.md) and the consent revision
of [ADR-139](ADR-139-contestation-d-une-correction.md) §14 unchanged.

## Context

ADR-150 keeps the class insights page to the teacher's own portal session
(§12): it names the students beside their grades and their effort. A
teacher who works with an MCP assistant asked for the same read there. What
an MCP client reads leaves the platform for its model's provider, and the
platform can see neither where it goes nor whether the model runs on the
teacher's own machine. It can decide what a token reads, and make the choice
to send more an explicit act of the teacher.

## Decision

1. **No name with a grade leaves on a model's word** (product owner). Sending
   students' names and grades to an external model is not acceptable (Swiss
   nLPD, Vaud LPrD). A teacher may run a model locally, so student rows leave
   over MCP only after the teacher's explicit, informed authorization, given
   out of band in the web app: never by the model, never by a tool call.
2. **Aggregates without any unlock** (product owner). The tool returns the
   `class` part of the insights, no student row and no name, to any assistant
   token (`quiz` and `quiz:read`: a reading tool). No consent revision: the
   unlock of a classroom is the consent for its rows.
3. **An unlock is one classroom and one connection** (product owner): an
   OAuth grant (every hourly access token of one connected assistant) or a
   personal token, never an access-token row. The course's owner gives it,
   for 1 hour, 24 hours or 7 days (24 hours preselected), revocable, audited.
4. **Unlocked rows are pseudonymous** (product owner): the handle of ADR-150
   §11 in place of the seat and the names. No named level in this version;
   the `level` column holds a CHECK of its one value, `handle`.
5. **A second, token-facing route** (product owner). The page's route stays
   portal-only (ADR-150 §12).
6. **The link names the connection, in plain.** Asked for the rows without an
   unlock, the route answers `students: { state: "locked", unlockUrl }`, the
   web app's `/classrooms/:id/grades/insights/unlock?connection=<o|t>.<id>` (`o` a
   grant, `t` a personal token), the calling connection. The link holds ids
   only, never expires and is worth nothing without the owner's own session:
   the grant's checks (decision 7) carry the security. A forged link can only
   name another live connection of the owner's, which the page names and the
   owner confirms.
7. **The grant is the owner's act, in their own browser.** `POST
   …/insights/unlocks` takes the connection and a duration of the closed list.
   The caller's own portal session only (the guard of `/me/tokens`: a token
   is `403 session_required`; the loader `portalClassroom`: no impersonation,
   no `seb` or `kiosk` session); CSRF as every session write. The connection
   must be the caller's and live, else the `404` of a missing one; the caller
   must hold an OWNER seat of their own (`requireCourseRole`'s `ownSeat`):
   an assistant of the staff, and Super Powers without a seat, are `403
   owner_required` (a token never carries Super Powers, ADR-054). One row per
   classroom and connection: a grant again overwrites it, so a shorter
   duration shortens it; a revocation deletes it, the audit log keeping the
   history.
8. **What the page reads.** The standing unlocks of a classroom (the
   connection's kind and name, who granted, when, until when), to any member
   of its staff; a connection named by a link (its kind, name and creation,
   with the classroom and the course), to its owner only. An owner revokes;
   Super Powers may revoke.
9. **The token-facing read** admits a personal or OAuth token of a member of
   the staff, or the member's own portal session (`assistantClassroom`,
   formerly `projectsAuthoringClassroom`); the help assistant's token gets
   the `404` of a missing classroom, as does anyone off the staff. An `api`
   token is treated like any token (a default: it reads the gradebook
   anyway, ADR-113). A portal session reads the aggregates and is refused the
   rows, `403 connection_required`: it has no connection, and the page shows
   it its rows. Under a standing unlock, each row goes through the contract's
   allowlist (the seat and the names dropped), sorted by handle, never in
   the roster's alphabetical order.
10. **Small figures and size.** On this route, locked or unlocked and on
    every page (`assistantView`), a column with fewer than five grades, its
    absences left out (`SMALL_FIGURE_MIN`), does not exist: it is absent from
    the columns, every association whose outcome is that exam is absent, and
    its key is absent from every row's cells and signals before it. Its title
    alone may name its one student (an individual retake), and its counts
    would give its nulled figures back (an absence counts 1.0 in `n`). A
    side of an association's groups with fewer than five students has no
    mean, and a component held by fewer than five students (a mean of
    theirs) has no class mean, and the count of passing students is null
    when fewer than five hold a mean, and so is the class mean (a class of
    one would give its one student's mean away). The students' own means and component
    means are left as they are: they still weigh the hidden column. The class
    mean and the passing count are read over the staff's gradebook means,
    whether or not the mean is published to the students. The page keeps
    everything. The rows come in pages within 24,000 characters
    (`assistantPage`, the budget of the contestations and of the help
    assistant's tool results), measured over the rows (the first page also
    carries `class`), with `total`, `offset` and `next`. Nothing is cut: a
    class of 100 with ten columns weighs about 2,000 characters a row, so
    dropping a field would not fit and dropping rows would lose them
    silently.
11. **Audit.** `insights.unlock` and `insights.unlock_revoke` (the owner),
    and `insights.unlocked_read` for every read that returned rows, written
    once the answer passed its contract (the token's owner, as `api_key`):
    each names the classroom, the unlock, the connection and the level,
    never a row, a handle nor a figure. One entry per read, not the read
    tracer's one per window, which would fold two connections of one teacher.
    An aggregate read is not audited.
12. **The ends of an unlock.** Its expiry, by the server's clock; its
    revocation; its connection revoked (it authenticates nothing, and is no
    longer listed) or purged (cascade); its classroom deleted (cascade). It
    is served only while its granter holds an OWNER seat on the course: a
    demotion or a lost seat suspends it, and a promotion or a seat given back
    within its duration revives it.
13. **The tool, and the help assistant.** `get_classroom_insights({
    classroomId, students?, offset? })` adds the page's `url`. Its
    description says what the aggregates are; that an association says what
    goes with what in one small class, never what causes what; that the rows
    are handles the teacher maps on the page, never to be re-identified,
    never asked for by name, never the ground of a message to one student;
    and that, locked, the assistant hands the teacher the `unlockUrl` and
    waits. The help assistant gains nothing: its allowlist is unchanged and
    its token is refused. The connection reaches the request through the
    auth hook (`findTokenUser`, `req.tokenConnection`); a connection's
    liveness is the auth module's (`ownLiveConnection`).

## Consequences

- ADR-022 §C gains a reading tool; its "no student data" consequence now
  reads: a classroom's aggregates without names, and its rows under a handle
  once its owner unlocked them for that connection. ADR-080 §8's results
  reader stays the help assistant's.
- No grant or token is asked to consent again; the consent screen's lines
  change with the web change, as for `create_project` (#788).
- One table, `insights_unlocks` (migration `0166_insights_unlocks`),
  additive; ADR-150 §9's "nothing stored" holds for the figures.
- The web side (the same pull request's second part) carries the unlock
  page the link opens, the list and revocation at the end of the
  classroom's Statistics page, the consent screen's and the token form's
  lines, and the privacy page's sentence (N-DATA-07).

**Known limits.**

- The server cannot verify that a model is local: the mechanism records the
  teacher's decision, it does not enforce where the rows go.
- A handle is the same for every connection and for the whole stay of a seat
  (ADR-150 §11), and the project grading tool labels its repositories by the
  same handle, a group's by its members' (ADR-022 §C, addendum of
  2026-11-29, project grading under the handle): a client may join a row
  and a repository by handle, which is intended, and a provider that receives several reads can build a profile
  per handle over the semester.
- An OAuth grant is a client account, not a conversation: every conversation
  of that client reads the rows while the unlock stands. A reconnection is a
  new grant and drops the unlock.
- The connection's name on the unlock page is the client's own claim.
- Accepted: the minimum and maximum of a column of five grades or more are
  single students' grades, without a name. The class mean and the passing
  count are the staff's gradebook means, published to the students or not:
  an assistant reads a mean the students have not seen; both are null while
  fewer than five students hold a mean.
- An exercise's take-up counts (handed in, retakes, practice after the due
  date) are not filtered by size: an exercise a teacher titled after one
  student would show that student's effort counts.
- The reminder on the unlock page states the teacher's responsibility; its
  wording is owed to the school's data protection officer. The product
  owner's statement of 2026-11-29 also named a processing whose data stay
  under control; the reminder names the local model alone until the
  officer's wording says how that second case is recognised.

## Alternatives considered

- **A signed link (an HMAC over the connection and an expiry).** It proves the
  connection asked, which no check needs: the grant takes the owner's own
  session, an owner's seat and a live connection of theirs, and a link
  naming another of their connections is shown to them before they confirm.
  It costs a key, an expiry and a refusal for an expired link.
- **A stored request, like `oauth_requests`.** A table, a purge and a write on
  the assistant's GET, for the same guarantee.
- **An unlock per teacher, for all their connections.** A token made for a
  script would read rows unlocked for a local model.
- **A tool that asks for, or grants, the unlock.** The model would be the one
  acting; decision 1 puts the act out of band.
- **A consent revision.** Every existing grant would reconnect for aggregates
  that name nobody, and it would still not be a per-classroom decision.
- **Masking the names in the page's payload for tokens.** One route serving
  two payloads by caller is the drift ADR-150 §12 keeps out.
