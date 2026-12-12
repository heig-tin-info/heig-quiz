# ADR-025 — Several attempts on an exercise

## Status

Accepted (2026-09-25, issue #92, with `@quiz/domain/retake`,
`apps/api/src/modules/grading/kept.ts`, migration
`0015_exercise_retakes.sql` and `POST /evaluations/:id/retake`). Settles
open question 12 of `docs/spec/06-questions-ouvertes.md`. Amended
2026-09-30 (§3): the pool's question statistics no longer read exercises.
Amended 2026-09-30 by ADR-050: §4's score-only masking is lifted once the
teacher publishes the correction of the exercise. Amended 2026-10-02 by
ADR-067: §4's grading at hand-in now covers every exercise, retakes or not.

Amended by [ADR-053](ADR-053-retrait-des-codes-d-entree.md): the evaluation access code is
removed, making §2's retake exemption moot. The network allowlist still
applies on every entry.

Amended 2026-10-09 by [ADR-091](ADR-091-reprise-partielle-d-un-exercice.md):
§2's blank retake becomes one choice of `settings.retakes.scope` — a retake
may ask only the questions to review, carrying the acquired ones over — and
§4's score-only view gains, under that scope, a per-question standing
(acquired, to review, awaiting correction) with no points, answer or key.

Corrected 2026-10-09: this record cited ADR-012 for the release snapshot.
ADR-012 is the grade freeze of projects, which reaches evaluations by
analogy only (its addendum of 2026-09-30); the release snapshot
(`released_grades`) is specified in `docs/spec/05-architecture.md` §5.3 and
F-RES-04.

Amended 2026-10-09: the Rollback section is removed (the runbook owns procedures); its one lasting fact is a Consequence.

Amended 2026-11-02 by [ADR-122](ADR-122-entrainement-apres-l-echeance.md): once the exercise is over, a student may start PRACTICE attempts on it, which §1's rule of retakes while running does not govern; a practice attempt is never the kept attempt, never counts against the maximum, and is read by none of the results §3 lists.

Amended 2026-11-02 by [ADR-124](ADR-124-un-exercice-montre-toujours-sa-correction.md): §4 only — the score-only view between two attempts is lifted. A student reads the whole correction of each attempt at its hand-in (verdict, points, answer, key, explanation), retakes open or not, whatever the stored feedback policy; the refusal `retakes_open` is removed. Grading at hand-in is unchanged.

Amended 2026-11-23 by [ADR-142](ADR-142-entrainement-sur-un-examen-publie.md) (issue #1037): an exam keeps one OFFICIAL attempt per student; once its results are released, and if its teacher allows it, a student who handed it in may start practice attempts on it, which count nowhere (ADR-122 §4) and are never a retake (§2's `422 retakes_not_allowed` on an exam is unchanged).

Amended 2026-11-27 (§2, §5, Consequences; product owner): while an exercise
is `running` or `paused`, its retake rule is no longer wholly frozen — it may
be WIDENED, and only widened. See the amendment in §2.

Amended 2026-12-12 (§2, §5, Consequences; product owner): a new exercise is
created with the rule ON, the best attempt kept, no maximum; absent still
reads as one attempt. A change of mode moves the stored rule
([ADR-092](ADR-092-changer-le-mode-d-une-evaluation.md), amendment of
2026-12-12). See the amendment in §2.

## Context

F-EVAL-15 asks that an `exercise` may allow several attempts, keeping the
best or the last one. Until now the platform held exactly one attempt per
student per evaluation, and the database said so: the unique index
`attempts_evaluation_user_uq` on `(evaluation_id, user_id)` was the
mechanism of the idempotent `POST /evaluations/:id/attempt` (two tabs share
one seed and one deadline), and every reader — the student home, the live
grid, the grading panel, the results, the CSV, the release snapshot
(`released_grades`), the statistics, the staff attempt of ADR-018 — joined `attempts`
on `(evaluation, user)` and expected one row.

The product owner answered the design questions on the issue: the teacher
chooses `best` or `last` per evaluation, and an optional maximum; after each
attempt the student sees the score only, not the correction; hand- and
LLM-graded answers simply wait for the teacher; statistics as simple as
possible; the student sees the kept score and the number of attempts.

## Decision

### 1. Numbered attempts, one unfinished at a time, in the schema

`attempts.attempt_number` (default 1) replaces the one-attempt index by
`attempts_evaluation_user_number_uq (evaluation_id, user_id, attempt_number)`.
A partial unique index `attempts_evaluation_user_open_uq (evaluation_id,
user_id) WHERE state IN ('not_started', 'in_progress')` keeps "at most one
unfinished attempt per student" a property of the database.

Entering stays idempotent: the first attempt is always inserted as number 1
with `ON CONFLICT DO NOTHING`, exactly as before. A retake inserts n + 1 the
same way, so two concurrent clicks create one row and the loser enters the
attempt the winner opened. Guests (polls) keep their own index and one
attempt.

The migration adds the column with its default, so every existing row is
attempt 1; the old index guaranteed one row per (evaluation, user), so both
new indexes hold on production data by construction, and the old index is
dropped last, in the same transaction.

### 2. The rule is the domain's, the setting is the evaluation's

`settings.retakes = { enabled, keep: "best" | "last", maxAttempts | null }`
(absent = one attempt, so stored evaluations parse unchanged). It is a
structural setting: frozen once an attempt exists and while the evaluation
runs, like the rest of `settings`. The server refuses `enabled` on an exam
(`422 retakes_not_allowed`).

*Amended 2026-12-12 (product owner): an exercise is CREATED with the rule
on — `{ enabled: true, keep: "best", maxAttempts: null }`, the scope absent
(`all`), `exerciseRetakesDefault` of `@quiz/domain`. `createEvaluation`
writes it when the created evaluation's mode is `exercise`, whatever preset
the request names, so a classroom's evaluation, a course's template
(F-EVAL-24) and the MCP `create_evaluation` and `create_template` get it
alike; an exam sent the exercise preset and a poll never do. Existing rows
are untouched (no migration): an evaluation or a template stored without
the rule, and an instance of such a template, keep one attempt. The absent
rule keeps one more meaning, "never expressed", which a change of mode
reads: on the way to an exam a rule switched on is dropped rather than
refused, and on the way to an exercise an absent rule becomes the default
([ADR-092](ADR-092-changer-le-mode-d-une-evaluation.md), amendment of
2026-12-12). The refusal above still answers a patch that sends a rule
switched on to an exam.*

*Amended 2026-11-27 (product owner): while an EXERCISE runs (`configLock`
`running`: `running` or `paused`), the rule may be widened, and nothing else
of `settings` moves. A case met in class: an exercise launched without
retakes, its students handed in their one attempt and could not redo it.
One pure rule, `retakesWidening(stored, next)` (`@quiz/domain`), read by the
`evaluation` service and by the configuration screen alike, with
`retakesWidenableUnder(lock, mode)` saying where it applies; the service
and the browser mock judge a patch's settings through `patchFieldWritable`
and `settingsWidenRetakesOnly`:*

- *a rule switched off is one attempt, whatever it still stores of an
  earlier choice;*
- *allowed: switching it on, with any maximum (2 or more, or none), and the
  kept attempt (`best` by default) and the scope (`all` or `to_review`,
  ADR-091) chosen at that moment — the only moment they are chosen under
  the lock; once on, a higher maximum, no limit being the highest;*
- *refused: switching it off, a lower maximum, another kept attempt or
  another scope once on (`409 running_locked`, as any other change under
  the lock). A patch's settings are merged over the stored ones; every
  other setting the merge leaves must equal the stored one, so a client
  that sends the whole settings back passes, and one carrying any other
  change is refused whole; a rule left off must stay exactly as stored. The
  decision, the merge and the write are made on the row read again `FOR
  UPDATE` (with its attempts counted again), so two widenings in a row, or
  a widening and the ticker's close, are judged one after the other;*
- *`to_review` still needs free navigation (`422 retake_scope_navigation`);
  an exam stays one sitting: under the lock its settings are refused
  whole, retakes included, and outside it `422 retakes_not_allowed`
  stands;*
- *the `attempts` lock (closed, grading, released with attempts) is
  unchanged: after the close, practice after the due date (ADR-122) is the
  way back in;*
- *no notification to the students, nothing written back to the template
  the exercise came from; the write is audited `evaluation.retakes_widened`
  with the rule before and after, beside its `evaluation.update`.*

*Students who handed in before the widening read the correction of their
attempt at its hand-in (ADR-124): that this key may help their retake is
accepted, as it is for every retake of an exercise. On the screen, switching
the rule on under the lock opens an unsaved draft of the whole rule, sent
by Save; once on, only the maximum moves, upwards.*

`retakeRefusal` (`@quiz/domain`) says whether a student may start another
attempt now: the exercise allows retakes, the evaluation is `running` (not
paused, not closed), its common end (`closesAt`) has not come, the student
has a first attempt, the latest one is finished (`submitted` or `expired`),
and the maximum — which counts the first attempt — is not reached. The
server applies it on `POST /evaluations/:id/retake` (`409 retake_refused`
with the reason); the student home reads the same answer to offer the
button. The access code is not asked again (the first attempt admitted the
student); the network allowlist is, like on every entry. *Moot since [ADR-053](ADR-053-retrait-des-codes-d-entree.md)
(2026-09-30): there is no access code any more.*

A retake is a new row with a new seed: a new item order and newly shuffled
choices on the same frozen question versions, blank, started at once.
*Amended by ADR-091 (2026-10-09): under `scope: "to_review"` a retake may
carry the questions acquired in the previous attempt over; "Redo
everything" remains this blank retake.*

The rule is read again inside a transaction that holds the evaluation row
`FOR SHARE`, and the attempt is inserted already `in_progress` in that same
transaction; `closeEvaluation` flips the state to `closed` BEFORE it expires
the open attempts. The flip needs the row lock, so a retake racing the
teacher's Close either commits first and is expired with the others, or
reads `closed` and is refused — never a blank attempt left open on a closed
evaluation, graded 0 at the close and then kept as the "last".

### 3. The CURRENT attempt is the latest; the attempt that COUNTS is the kept one

Everything that serves a student or shows a live row reads the latest
attempt: `attemptOf`, the student home, the lobby count, the live grid (one
row per student, with an `attemptCount` and a badge). Everything that is a
RESULT reads the kept attempt: `keptAttempt` (`@quiz/domain`) picks, among
the finished attempts, the best score (a tie goes to the latest) or the
last; with no finished attempt it falls back to the latest. The results
table, the grade, the CSV, the release snapshot (`released_grades` freezes the kept
attempt's grade and id), the student's result cards and the per-question
statistics all go through `keptAttempts` / `studentAttempts`
(`grading/kept.ts`).

Statistics per question count the kept attempts only — one per student, the
ones the grades come from. It is the simplest consistent choice; learning
curves over every attempt can come later without a schema change.

*Amendment (2026-09-30): this holds for the per-question figures of an
exercise's Results page, which still read the kept attempt. The POOL's
question statistics (ADR-038, ADR-043), which came later, count exams only
and never read an exercise, for the reason given in ADR-038 §2.*

### 4. Every attempt is graded; the student reads the score only

An attempt of an exercise with retakes is graded alone as soon as it ends —
handed in, expired by the ticker, or closed by the teacher — by the usual
pass (`grading.evaluation` with `attemptIds`), because its score is what
the student decides a retake on. Deterministic types are validated at once;
hand- and LLM-graded answers stay proposals for the teacher, and the score
says `pending`. The close of the evaluation grades every attempt as before.

While such an exercise is open (`lobby`, `running`, `paused`), the feedback
of a finished attempt is `available: false, reason: "retakes_open"` with the
attempt's validated points and nothing else — no item, verdict, answer or
key — whatever the feedback policy says, including `none`: enabling retakes
is the teacher's consent to the score, without which a retake is pointless.
Once the evaluation is closed the policy applies unchanged: `immediate`
shows the correction then, `on_release` at release. The correction of
attempt 1 would otherwise be the key of attempt 2.

*Amended by ADR-050 (2026-09-30): once the teacher publishes the correction
of the exercise (`correction_published_at`), the masking is lifted and the
policy applies as if released — `on_release` and `immediate` show the
correction, the key per `showKey` — while the retakes go on; under `none`
the score stays. From then on every attempt is graded at hand-in, retakes
or not. That the key of attempt n−1 may now help attempt n is accepted: the
teacher chose to publish.*

*Amended by ADR-091 (2026-10-09): under `scope: "to_review"` the student
also reads, beside the score, each question's standing — acquired, to
review, awaiting correction — and nothing else of it, whatever the policy.*

*Amended by ADR-067 (2026-10-02): every attempt of an exercise is graded
alone at hand-in while it runs, with or without retakes and whatever the
feedback policy; an exam is graded at its close.*

*Amended by ADR-124 (2026-11-02): the score-only masking above no longer
applies — each attempt shows its whole correction at the hand-in, whatever
the stored policy, and `retakes_open` is removed.*

### 5. Teacher screens

The live grid shows each student's latest attempt, badged `attempt n`, and
its success rates count those rows only. The grading panel lists every
attempt; a student with several is labelled `· #n` (a number, readable in
both languages). Reopening an attempt is refused on an exercise with
retakes (`409 retakes_enabled`) and not offered in the grid: the student
retakes instead, and a reopened attempt that was already graded would keep
its first grades. *Amended 2026-11-27: once a running exercise's rule is
widened on (§2), the refusal applies from then on, with no special case; an
attempt reopened before is handed in normally.* *Amended 2026-12-12: since a
new exercise is created with retakes on (§2), the refusal covers every new
exercise unless its teacher switches the rule off.* The staff attempt of ADR-018 is unchanged: its reset
deletes every attempt of the teacher's own seat.

Closing ONE attempt from the grid (F-LIVE-11) stays available, and on such
an exercise the student may then start a retake of their own. This is
intended: closing a single attempt ends that attempt, not the student's
right to retake — the teacher who wants a student to stop closes the
evaluation, or sets a maximum.

The student home offers **Try again** as the card's one action; under
`keep: "last"` it asks first ("your last attempt counts, even if lower"),
because a retake can lower the result. The kept score on the card follows
the same visibility as the feedback page: shown while the exercise takes
retakes, and after its close only when the feedback policy lets the results
through (`scoreVisible`).

## Consequences

- Readers that join `attempts` for one row per student now say which one:
  `isLatestAttempt` (a `NOT EXISTS` on a higher number) in the joins of the
  student home and of the staff roster, `ORDER BY attempt_number DESC` in
  `attemptOf`. A new reader must choose too.
- The state column is in a partial index predicate, so a state change is no
  longer a HOT update; physical row order moves more. One test that relied
  on it (two attempts created on the same instant) now spaces them.
- A student who used their last attempt, or whose laptop died mid-attempt,
  cannot be reopened on such an exercise. *Amended 2026-11-27: the teacher
  may now raise or lift the maximum while it runs (§2).*
- The home card, not the end-of-attempt screen, carries the Retake action:
  the player (`Player.tsx`, `ClosedScreen.tsx`) is unchanged. *Superseded
  by the addendum below (issues #120, #121).*
- Reopening an attempt is refused on an exercise with retakes
  (`409 retakes_enabled`), and the grid does not offer it. *Amended
  2026-12-12: by default, that is every new exercise (§2).*
- The evaluation list counts STUDENTS who took the evaluation
  (`count(distinct owner)`), not attempt rows.
- Migration `0015` is not undone by redeploying the previous code: the old
  code does not run on the new schema at all, since its
  `ON CONFLICT (evaluation_id, user_id)` has no matching unique index after
  `0015`, so every first entry into an evaluation would fail. Restoring the
  one-attempt index first requires deleting the retakes, a decision about
  students' results.

### Addendum (2026-09-25, issues #120, #121): the score page carries the retake

On such an exercise, the end of an attempt — handed in, or its time up —
no longer shows the hand-in screen ("your answers are with your teacher",
wrong in this mode): the player forwards to the student's results page,
which shows the score and offers **Try again** as its one action, or says in
a line why no other attempt may start (maximum reached, the common end
passed, the exercise paused) — or offers to resume the attempt already open.
A teacher's close keeps the hand-in screen: no retake follows it. Exams and
exercises without retakes are unchanged.

The results page does not recompute the rule: `FeedbackPending` carries
`retake` (`RetakeStatus`) next to the score while the reason is
`retakes_open`, with `refusal` evaluated by `retakeRefusal` exactly as
`POST /evaluations/:id/retake` does. The home card and the results page
share one client implementation (`apps/web/src/student/retake.ts`): the
confirmation under `keep: "last"`, the call, and the hand-over to the
attempt route. That hand-over is the fix of #120: `/take/:id` reads its
attempt through a query cached per evaluation, so the entry of the attempt
just handed in was rendered first, and the player — bound to that attempt's
id — never moved to the new one. The retake now drops every cached entry of
the evaluation and seeds the retake's own answer in its place, and the
player is keyed by the attempt id, so a new attempt always mounts a new
player (state, autosave and stream topic).

## Alternatives considered

- **A `superseded` flag or a `current` boolean** instead of a number: the
  number orders the attempts, labels them for the teacher and makes the
  retake insert idempotent by itself; a flag needs a two-row update.
- **Keeping one row and resetting it** for a retake: loses the earlier
  answers and their grades, which the `best` rule needs.
- **Requiring `immediate` feedback for retakes**, or showing the correction
  between attempts: the product owner chose the score only; the correction
  would give the next attempt its key.
- **Statistics over every attempt**: closer to "how students learn", but
  the success rates would no longer be those of the grades; left for later.
- **Grading retakes only at the close**: the student would retake blind.
