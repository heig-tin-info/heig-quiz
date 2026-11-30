# ADR-152 — The partial audience of an exam: a make-up sat by the students named, its own column, nothing copied back

## Status

Proposed (2026-11-30). Decisions 1 to 6 are the product owner's; §7 was not
objected to in the specification challenge; §8 are the implementer's, open to
revision. The web client (the make-up dialog, the audience editor, the
release and practice warnings) ships in a following pull request.

Scope: who may sit, read and be graded on an evaluation of a classroom — the
one seat predicate of invariant 6 and every reader of the roster beside it —,
the make-up ("rattrapage") built from an exam, and the gradebook cell of a
student an evaluation does not concern (F-EVAL-38).

Relations: amends [ADR-074](ADR-074-carnet-de-notes-marques-stockees.md)
(§1, a new cell state; the amendment of 2026-10-29 §3, "a make-up's score
replaces it"), [ADR-131](ADR-131-composantes-de-la-moyenne.md) §13 (a
make-up carries the column's settings), [ADR-150](ADR-150-indicateurs-de-la-classe.md)
§4–5 (a column's population), [ADR-142](ADR-142-entrainement-sur-un-examen-publie.md)
§3 (the warning of an open make-up), [ADR-018](ADR-018-vue-etudiant-reelle.md)
(a staff seat is always in an audience) and the scope of N-SEC-20 (the
listing hints of a partial evaluation). Leaves the impersonation of
[ADR-034](ADR-034-agir-en-tant-qu-etudiant.md) unchanged: it follows the
impersonated seat.

## Context

A teacher organises a make-up, TE1-2, for the students absent from the exam
TE1 with a justified reason. Until now an evaluation is sat by its whole
classroom: a make-up had to live in a classroom of its own, or be opened to
every student and policed by hand, and its grade had nowhere to go but a
mark typed into TE1's column. The gradebook already names a justified
absence (`excused`, ADR-074 amendment of 2026-10-29), which takes the cell
out of every mean; what is missing is an evaluation that only some students
of a classroom see, sit and are graded on.

The risk is the one of invariant 6: every reader that joins an evaluation to
its classroom's roster — the student's home, their Grades, the gradebook,
the lobby ring, the reminders, the class insights, the realtime hints —
would hand the make-up to students it does not concern, unless all of them
read the audience through one predicate.

## Decision

1. **An evaluation may have a partial audience**: a closed list of roster
   lines (enrollments) of its classroom. An empty list in a request is the
   whole classroom, today's behaviour, unchanged. In this version only an
   exam takes one (`422 audience_exam_only` on an exercise or a poll, at
   creation, in a patch, and on a change of mode that would leave one on a
   non-exam); the stored shape is generic (open question 78).
2. **Nothing is written to the source.** A make-up is an evaluation of its
   own, with its own gradebook column, which only its audience sees. TE1
   keeps the `excused` mark of its absent students; the platform never
   copies a grade back. The make-up dialog of the web app warns of it.
3. **The make-up dialog's candidates** (`GET /evaluations/:id/makeup/candidates`):
   every non-staff roster line of the source exam's classroom — of its
   audience, if it has one — without a handed-in official attempt on the
   source (submitted or expired; a paper copy is handed in, F-PAPER-*), and
   every line carrying the `excused` mark on the source's column. Each
   carries its state on the source: `excused`, `absent` (a staff mark),
   `score` (a staff mark) or `not_taken`; only the excused are ticked by
   default, and a ticked `absent` or `score` line is flagged, since the
   make-up will not replace what stands in its source cell — rules of the
   state the web reads from `@quiz/domain` (`makeupCandidate`,
   `makeupPreselected`, `makeupStateWarns`), never fields of the reply.
4. **The leak of questions is a warning only.** A make-up records the exam
   it makes up for (`makeup_of`, a nullable reference, `on delete set
   null`). The staff's read of an exam lists its make-ups that share at
   least one question with it and are not over yet (`openMakeups`): the
   release with the key and the blank practice of ADR-142 warn while one
   is listed; nothing is refused.
5. **The gradebook.** The cell of a student outside a column's audience is
   **not concerned**: greyed on the staff's table, no grade, no mark, no
   derived absence, out of every mean — the student's, the components'
   (ADR-131) and the class's —, empty in the CSV. A mark on it is refused
   with the `404` of a staff seat's line; clearing a mark left from before
   the student left a draft's audience stays possible. The column is never
   listed to that student: not on the Grades tab, the Grades page, the home
   or Activities. The derived `a1.0` of a released exam not taken applies
   within its audience only.
6. **Editing the audience** (`PATCH /evaluations/:id`, `audience`): free in
   draft and scheduled; from the lobby to the close it may only grow —
   adding is allowed, removing anyone is refused (`409 audience_narrowed`),
   and narrowing a whole classroom to a list too, since
   `participantOfAttempt` falls back to no extra time when a seat no longer
   matches; frozen from the close on (`409 audience_frozen`). Sending the
   audience it already has is no change, never refused. A student added to
   the roster later is not in the audience (a closed list); a roster line
   deleted leaves it by cascade, its attempt kept as today.
7. **Values taken in the challenge** (not objected to):
   - the audience is a list of enrollment ids (foreign keys, cascade on
     delete), so an unclaimed line may be named and reaches the make-up
     once claimed;
   - a staff seat (ADR-018) is always in an audience and never counted in
     it; an impersonation session (ADR-034) is the impersonated seat;
   - the audience is in **the one seat predicate** (`audienceAdmits`, read
     by `seatsOf`, the student loader `findReachableEvaluation` and the
     student rows `studentEvaluationRows`; its pure form `admits`,
     `@quiz/domain`, is what the gradebook, its marks' hints and the blank
     print of a past series read, pinned on the same seats by
     `audience.db.test.ts`): a student outside it gets the
     `404` of a missing evaluation everywhere. The readers that bypass
     `seatsOf` read it too: the gradebook's rows, the lobby ring
     (`enrolledCounts`), the Activities' class sizes, the deadline
     reminders, the announcements, the class insights (a column's
     population is its audience; a student outside it is counted neither
     absent nor excused). A test in the style of invariant 4 searches every
     response a student outside the audience reads for the make-up's id
     and title;
   - the refresh hints of a partial evaluation's listing go to its
     course's staff (`course:<id>`) and to its audience's own `user:`
     topics, never to `classroom:<id>` (the scope of N-SEC-20 widens to
     them); a gradebook column's hints reach its audience only;
   - "Organise a make-up" (`POST /evaluations/:id/makeup`, a title and the
     lines) is a duplicate of the exam in the same classroom with the
     audience set: it carries the items and the column's settings (weight,
     counted, component; ADR-131 §13, F-EVAL-14), so it never silently
     counts nowhere. A duplicate into the same classroom keeps a partial
     audience; a duplicate into another classroom and Save as template drop
     it, like a classroom's roster has no meaning elsewhere (F-EVAL-14,
     F-EVAL-18). A template pull (F-EVAL-26) leaves it;
   - exams are never announced (ADR-030), so no notification changes;
     MCP's `create_evaluation` and `update_evaluation` take no audience in
     this version, MCP reads may show the audience count;
   - the staff's reads expose the audience: the evaluation's
     `partialAudience` and `makeupOf`, its detail's `audience` (the
     enrollment ids, null for the whole classroom) and `openMakeups`, the
     classroom list's and the Activities' `audienceCount`.
8. **Choices made by the implementer** (2026-11-30):
   - a flag beside the list (`evaluations.partial_audience`), not the
     list's emptiness: a partial audience whose every line left the roster
     admits no student, never the whole class;
   - a staff seat's line in a request is `422 audience_unknown`, like a line
     of another classroom: it is always in, never listed;
   - the lobby and the pause take the widen-only rule of the run: students
     may be in the room from the lobby on;
   - a change of audience is audited (`evaluation.audience`, before and
     after as enrollment ids), beside a creation, a duplicate or a make-up
     (`evaluation.makeup`) that writes one;
   - a write that may move the audience (a patch, a delete) hints who
     listed the evaluation BEFORE it too, resolved before the write, and
     who lists it after: a student a narrowing or a deletion removes
     refreshes. A draft is listed by its staff alone, so a draft made
     partial never hints its classroom; a scheduled whole-class exam made
     partial hints it once, a bare refresh with no id, so the students left
     out drop its card;
   - the create route publishes its own hint (`ownHints`), so the generic
     mutation hint of `app.ts` stays silent for EVERY creation, partial or
     not: the route's own hint reaches the same classroom for a whole-class
     one;
   - a duplicate into the same classroom keeps the make-up link with the
     audience, so the source still warns of it;
   - the candidates read and the make-up are refused on a source that is
     not an exam (`422 audience_exam_only`), whatever its state.
   - "Organise a make-up" is offered on an exam in any state (the
     coordinator's choice, 2026-11-30, reported to the product owner): an absence announced in advance (military
     service, say) lets the teacher prepare the make-up before the exam is
     sat. Every student is then a candidate and none is ticked, since
     nobody is excused yet; the dialog's one action stays off until one
     is. The web offers it in the exam's Actions menu only (F-EVAL-38).

## Consequences

The make-up is an ordinary exam for everything else — SEB, kiosk, the IP
list, paper copies (F-PAPER-05 reads the seat predicate), grading, release,
contestations — so no other module learns a new mode. The price is one more
condition in every roster reader, held in one predicate and pinned by a
search test; a reader added later that joins an evaluation to its
classroom's roster without it would leak a make-up, which the leak test of
`audience.db.test.ts` is there to catch on the student pages it walks.

The source exam's results are untouched: a teacher who wants the make-up to
replace TE1 in the mean leaves TE1's excused marks and weighs the make-up's
column, or uses the components of the mean. The make-up's column counts by
the settings it carried.

## Alternatives considered

- **A make-up's score copied into the source column** (the 2026-10-29
  amendment's "a make-up's score replaces it"): rejected by the product
  owner — two copies of one grade drift, and a mark hides the make-up's own
  results page.
- **A classroom of its own for the make-up**: no new rule, but a second
  roster to keep, the students' extra time copied by hand, and a second
  gradebook the mean does not read.
- **The audience as a group set** (F-PROJ-22): deferred (open question 78);
  a group set is a project's partition, not a list of absent students.
- **The audience inside the settings JSON**: no foreign key, so a deleted
  roster line would linger and an unclaimed one could not be named safely.
