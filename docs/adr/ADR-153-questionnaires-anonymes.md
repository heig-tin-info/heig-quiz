# ADR-153 — Surveys: a third kind of activity, anonymous through the application, answers detached from identities at the close

## Status

Accepted (2026-12-13, #1260; proposed 2026-12-12). Decisions 1, 3 to 5, 8,
10 to 14, 16 to 20 and 22 are the product owner's (2026-12-12, question 79
included); the others are the orchestrator's, taken on the values the
specification challenge assumed, and open to revision.

Amended 2026-12-12 (§8, §14), by the product owner: an impersonation
session sees whether the impersonated student sent a survey. The
implementation's review proposed hiding it, since an administrator
impersonating each student in turn then knows who answered; asked with
that consequence stated, the owner chose to show it, as the foundation
did, for support. What it sees stops there: never whether the student
saved without sending, never an answer.

Scope: the `survey` activity of a classroom — its items, its life cycle, who
answers, what the staff may ever read of an answer, its results, its export,
its presentation to the class and its AI analysis.

Relations: amends [ADR-035](ADR-035-fusion-de-classroom.md) §2 (a third kind;
the gradebook's own kind union), [ADR-141](ADR-141-refus-de-supprimer-le-travail-des-etudiants.md)
§1 (a survey holds no students' work), [ADR-104](ADR-104-badges-d-etat-unifies.md)
§10 (a survey's badges), [ADR-030](ADR-030-canaux-de-notification.md) (two rules),
[ADR-071](ADR-071-sondage-brainstorm.md) §9 and [ADR-058](ADR-058-passerelle-llm.md)
§1 (a notice and a purpose), [ADR-112](ADR-112-export-des-donnees-personnelles.md)
(what the personal file holds of a survey),
[ADR-034](ADR-034-agir-en-tant-qu-etudiant.md) (an impersonation session
never reads a survey's answers) and [ADR-018](ADR-018-vue-etudiant-reelle.md)
(a staff seat previews and never sends), and
[ADR-117](ADR-117-pseudonymisation-d-un-compte-sur-demande.md) with N-DATA-08
(what a pseudonymization deletes).
Follows the state vocabulary of [ADR-127](ADR-127-etat-planifie-des-projets.md)
and the minimum-pairs rule of [ADR-150](ADR-150-indicateurs-de-la-classe.md).
The reciprocal notes in those records land with the pull request that
implements each amendment.

Amended 2026-12-12 (§23, §24): the rules are F-SURV-18 to F-SURV-21 and
ADR-030's two rows. That a survey's notifications never go to Teams (its
activity type words an exercise, and a new one would make every user
upload the app again), so that the opening and the reminder go in the app
and by e-mail, are choices made during the implementation and reported to
the product owner on 2026-12-12, not the product owner's decisions. The
reminder's marker is the survey's, a
boolean with no time; its date is the close date in force, under the
window rule of the other reminders, and it is never sent twice. The ticker
sweeps the survey bells that lost their reason: a reminder's once its
survey is closed, any once its survey is gone. The reminder is a discreet
kind: who receives it is known through the application to nobody but its
recipient and a session opened in their name, which sees whether they
sent under the product owner's decision on §8 and §14 (F-SURV-20).
The personal file lists a scheduled survey's card too, and no survey
while `SURVEYS` is off.

Amended 2026-12-12 (§8, §25), by the product owner, who answered the
specification challenge's four questions: an MCP client writes and
schedules a survey. (1) A token reads the definition only: a survey's
title, state, dates, items and comments setting, and a classroom's list;
never the count, the rate, the results, the comments nor an analysis.
(2) It creates a draft, edits a draft or a scheduled survey, and
schedules one, never publishing it at once: the opening lies an hour
after the server's now at least, the teacher is notified with the link
and can still change or delete it in the web app before the opening.
(3) Scheduling needs a new consent revision (ADR-139 §14's mechanism):
a token granted before it creates and edits a draft only. (4) Never an
open survey: moving the close, closing, duplicating, deleting and
unscheduling stay in the web app. The rules are F-SURV-30 to F-SURV-34
and ADR-022's addendum of 2026-12-12. Readings the decisions left open,
reported to the product owner and not decided by them: two assumptions
taken during the implementation, that a token never sets the comments
setting `all` and never changes a scheduled survey within the hour before
its opening (its edit of a scheduled survey needs the new consent too);
and the coordinator's readings of decision 2, each for the product owner
to confirm: the teacher's safeguard covers every token write on a
scheduled survey, not the schedule alone (each is made on the `updatedAt`
the token read, is audited as the token's, and is notified to the token's
owner); the survey's creator is notified too, when another member of the
course's staff still; and the bell of that notification cannot be
switched off (its e-mail stays the recipient's choice), so that the
consent's "you are notified" holds whatever the settings say.

Amended 2026-12-12 (§15, §22), by the product owner (four decisions) and
by the orchestrator (readings, marked as such in §22): the AI analysis is
the teacher's only, nothing of it projected; the students' names are
masked as `[student]` and the course's staff's as `[staff]`; it needs the
minimum of responses and five free texts; past a cap it is refused with
its reason, a long text cut with a visible mark, never sampled.

Amended 2026-12-13 (§15, §22), by the product owner (four decisions) and
by the coordinator (readings, marked as such in §22): the class synthesis.
A second AI text, written from what the presentation shows only, never
edited, reaches the presentation once a member of the staff shows it, and
is withdrawn for good when a text it read is hidden. Precision (a) of
2026-12-12, "nothing is projected", is overturned for this text alone.

Amended 2026-12-13 (§14), by the product owner: a closed survey's rate is
over the claimed student seats its close counted, never the roster's
current count; the surveys closed before got the larger of their
classroom's claimed student seats at the migration and their responses
kept.

Amended 2026-12-13 (§8), at the product owner's request: the staff see any
survey as its students will answer it. The staff page's Preview, in every
state, opens `/surveys/:id/preview`, a page of its own built in the browser
from the staff's survey detail (`GET /surveys/:id`): the student's open
face (the notice, every item, Send held), drawn by the one component the
student's page draws, its choices kept in the tab, nothing written. It
reads the definition only, never a count, a result or a text (§11). The
student view is unchanged: a draft still reaches no student route, and a
scheduled survey none of its items. Rejected: serving a draft's items to
the student view's `preview` reader, which would open the student exit to
a survey no student may read (F-SURV-03, F-SURV-15) and widen the one
exit of invariant 4 for a staff need the staff's own route already meets.

Amended 2026-12-14 (§4), on the product owner's approval of a mockup: the
student's scale is a réglette, five circles on a line with each label
under its point, in place of five answer cards; a scale of words turns
into a vertical list where the item is narrow, and the faces stay a row
of five at every width. A chosen face stays ink, on an `accent-soft`
disc: a happy face drawn red read as a contradiction. The reading of a
scale (`diverging`, `centered`) is the results' alone and marks no point
for the student. "Clear my answer" moves to the item's header line.
Presentation only: the items, the answers and the student view are
unchanged (`mockups/survey-scale.html`, F-SURV-15).

Amended 2026-12-14 (§3, §4), by the product owner: a grid is how
consecutive scales sharing a scale are presented; there is no `matrix`
item type. A maximal run of two or more scale items that follow each
other with nothing in between is drawn as one grid, automatically, with
no switch in the editor: the same preset (for `custom`, the five labels
equal string for string), the same "Not applicable" on every row, no
comment, and no prompt holding a line break. Any other item breaks the
run. Required may differ per row; the reading is no part of the rule and
is never drawn. Faces are allowed: their pictograms and words head the
columns, plain points fill the cells. Each row stays its item: its own
answer, its own radio group, its own Required and its own error. Where
the grid does not fit, its items are drawn one by one, each in its own
card. Presentation only: the items, the answers, the results and the
student view are unchanged (F-SURV-15).

Amended 2026-12-14 (§4), by the product owner: the answering screen draws
a card per section, not per item. A section is the run of items between
two intros (or before the first, or after the last); its items share one
card, separated by hairlines, and the intro's Markdown stays above it,
outside. A grid is a block of its section's card, and where it does not
fit its items are ordinary items of that card. A missing item is marked
by its own rule and its error, never the card. Presentation only, as
above (F-SURV-15).

## Context

A teacher wants to ask a classroom how the course is going: satisfaction,
pace, workload, what to revisit. An external form cannot both restrict
answers to the enrolled students, one answer each, and keep the answers
anonymous. Quiz holds the roster and the sign-in, so it can.

A survey is not an evaluation. There is no right answer, no grade and no
grading screen: its end leads the teacher to result metrics, a portable
download and a screen to present to the class. Every reader of an
evaluation, on the other hand, joins `attempts.user_id`: the dashboard, the
grading, the integrity journal, the gradebook, the class insights, the
audit. Lodging an anonymous answer there would mean proving that none of
those paths leaks.

The specification challenge of 2026-12-12 showed that two unlinked tables
written when a student sends do not make an answer anonymous: the two rows
share a transaction, their physical order follows the order of sending, and
the nightly dumps keep both. It also showed that a list of who answered,
read beside results that move, gives each answer back its author.

## Decision

### Kind and words

1. **A survey is a third kind of activity**, `survey`, with its own API
   module (`apps/api/src/modules/survey/`) and its own tables. It is not a
   mode of `evaluations`. `ActivityKindName` gains `survey`; the gradebook
   takes a narrower union of its own (`evaluation | project`), and the
   gradebook members of `ActivityKind` become those of the kinds that are
   graded, so that no gradebook code compiles with a survey. A survey has
   no grade, no gradebook column, no place in the class insights, the drill
   or the statistics of a pool, and no SEB or kiosk entry.
2. **The words**: survey, « questionnaire », "Fragebogen", "questionario"
   (glossary §1.5). « Sondage », "Umfrage" and "sondaggio" stay the live
   poll's and are never used for a survey.

### Items

3. **A closed union of item types** in `packages/domain` (pure rules:
   validation of an answer, tallies) and `packages/contracts` (schemas):
   `scale`, `choice`, `text` and `intro`. They are not pool questions and
   not `qt-*` types: an item has no version, concept, difficulty nor key. A
   `choice` is single or multiple and may offer "Other" with a free label.
   A `text` is a few lines. An `intro` is a Markdown text between items.
   `matrix` (several statements on one scale) and `number` wait: a number
   such as "20 h a week" identifies a respondent in a class of 25, and a
   `choice` of ranges does its job.
4. **A scale has five points, each labelled, with an explicit midpoint.**
   Its labels come from a preset — `faces` (pictograms and their words),
   `satisfaction`, `agreement`, `pace` — or are the teacher's (`custom`). A
   preset's labels are stored as keys and translated through `t()`; custom
   labels are teacher content. The satisfaction preset rates the object
   (« Très insatisfaisant » … « Très satisfaisant »), so that no label
   agrees with the respondent's gender. A scale is `diverging` (two poles,
   as satisfaction) or `centered` (the optimum is the middle, as pace),
   which decides how its results are drawn (§16); the teacher chooses it
   for a custom scale, `diverging` by default. It may carry an optional
   comment, and "Not applicable" for an item whose relevance varies between
   respondents: shown apart from the five points, a missing value, never a
   midpoint. There is no "I don't know". The presentation follows
   `mockups/survey-scale.html`, which the product owner validates before
   the type is implemented.
5. **Every item is optional unless the teacher marks it required.**
   Nothing is preselected and a chosen answer can be cleared; there is no
   "skip" action nor state. A comment without a chosen point is kept as a
   comment and does not answer its scale. An unanswered item and "Not
   applicable" are counted beside the results, each on its own, and enter
   no share and no mean.
6. **An item keeps its identifier** when its survey is duplicated, so that
   the same question asked twice can be compared later. Duplicating a
   survey (into the same classroom or another of the caller's courses) is
   the only reuse of this version; course-level templates wait.

### Life cycle and who answers

7. **Four states**, the vocabulary of ADR-127: `draft` → `scheduled` →
   `open` → `closed`. A close date is mandatory and the ticker closes
   (invariant 5); the teacher may also close now. A close date may be moved
   while the survey is open. A closed survey never reopens. In an archived
   classroom, as a project's, a survey is neither scheduled nor published
   and takes no student's write (`409 classroom_archived`); the ticker
   still closes an open one at its date.
8. **A claimed student seat of the classroom answers**, including a student
   enrolled while the survey is open, from a portal session only: never a
   `seb` or `kiosk` session, nor a token. A staff seat in the student view
   previews the survey and never sends: its answer could be neither
   excluded nor recognised once detached. An impersonation session sees
   the card, the survey's state and whether the student sent (the open
   row's `sent`, or the participation once closed), never whether they
   saved without sending (`started` is not told) nor what they answered,
   and never sends (amended 2026-12-12; the exception of §14). There is
   one access path: the student's reads load through `readableClassroom`,
   and the survey's student view, a pure rule, reads no answer for a
   loaded classroom that is `delegated` (nor for the Activities' cards of
   an impersonation session); a write asks for
   the caller's own portal session on a claimed seat that is not a staff
   seat, the group sets' write rule (`selfFormingSeat`), in development
   too. A read creates no row. Every route of the module refuses a token
   (the 404, §25), but the five staff routes the MCP tools reach (amended
   2026-12-12, §25), which answer a token the definition only. The student's reads admit a portal or an impersonation
   session, through `readableClassroom` once the token is refused; every
   other route, the staff's included, admits the caller's own portal
   session only. *Amended 2026-12-13: the staff also preview any survey,
   a draft included, on a staff route of their own built from the staff's
   detail (`/surveys/:id/preview`); it reads no student route and writes
   nothing.*
9. **Frozen at the opening**: the items, the comments setting (§20) and the
   notice (§10). A draft or a scheduled survey is edited freely; an open
   one changes its close date only.
10. **The notice** is read before the first item and says: that the staff
    never see who answered what; that the teacher reads comments as
    written; whether comments may be shown to the class; that comments may
    be analysed by an AI model (always said, since such a notice is never
    retroactive, ADR-071 §9); that answers left unsent at the close are
    destroyed; and that once the survey is closed an answer can no longer
    be read back, corrected nor erased by anyone, its author included;
    and that the answers are kept one row per respondent, so that an
    unusual combination of answers, like a comment's wording, can point at
    its author.

### Anonymity

11. **The promise and its limit.** No answer reaches a staff member or an
    administrator, Super Powers included, with an identity, through
    anything the application serves: routes, exports, live events, logs,
    audit, notifications, the personal file. Whoever reads the database or
    its backups is outside the promise: a residual risk the product owner
    accepted, which the privacy page states. Its legal wording goes to the
    data-protection audit, with question 43.
12. **While a survey is open, an answer is a row of its author**
    (`survey_answers`: survey, enrollment, the account that claimed it,
    the answers, sent or not). The student reads and changes it from any
    device, which is what "come back and continue" requires. No staff
    route serves it. A roster line outlives its claimant, so the row
    follows the person, not the line: removing, unclaiming or
    re-addressing a line, or turning it into a staff seat, deletes its
    rows of every open survey in the same transaction, and so does the
    account's pseudonymization (a write in flight at that moment may still
    land, under the pseudonym). Answers are validated in
    `packages/domain` before the write, and the table carries no
    constraint on their content: a database error must never print a row.
13. **Answers are detached at the close**, in one transaction under the
    survey's lock, by the job that closes it:
    - each sent row whose account still holds its line as a claimed
      student seat becomes a row of `survey_responses` (a fresh random
      identifier — a version 4 UUID, never one that carries a time or an
      order, whatever the codebase's default becomes: the architecture
      names UUID v7 —, the survey, the closed answers),
      inserted in random order, with no user, no enrollment and no
      timestamp;
    - each free text becomes a row of `survey_texts` (the survey, the item,
      the text, the answer of its own item), in another random order, with
      no link to a response;
    - who sent is kept as `survey_participations` (survey, enrollment,
      account), without a timestamp, for the student's card and the
      response rate;
    - every row of `survey_answers` of the survey is deleted, the unsent
      ones with the others.
    Nothing in time or in order then relates a participation to a
    response: they were all written at once. Since the row is its
    author's until the close, a sent answer may be changed until then.
    A student's write of their row locks its survey for share and checks
    under that lock, by the database's clock, that the survey is `open`
    and that its close date plus 3 s has not passed; otherwise `410
    survey_closed` (invariant 5). §12's deletions take the same lock and
    are never refused. The close takes the survey for update,
    so no row of a survey is written after its detachment.
14. **During the opening the staff read a count and a rate**, nothing else:
    no result, no name of who answered, and no live event per sending. The
    reminder (§23) is addressed by the server. One exception (amended
    2026-12-12): an administrator's impersonation session sees whether the
    impersonated student sent (§8); nothing else relates a person to a
    survey for the staff. It is bounded by ADR-034 and ADR-054: only an
    admin with active Super Powers issues the link, the session's start
    and end are audited (`impersonation.started`, naming the student), it
    lives a fixed hour, and outside development it writes nothing.
    *Amended 2026-12-13: the rate is `sent / seats`, over the classroom's
    claimed student seats now while the survey is open; once closed, the
    responses kept over the seats its close counted, which never move
    again.*
15. **The audit log records the staff's actions only** — created, opened,
    closed, date moved, deleted, exported, comment shown or hidden,
    analysis requested —, as `survey.*` members of the closed union.
    *Amended 2026-12-12 (§22): the analysis is `survey.analysis`, written
    when an analysis is stored, the requester its actor and the model its
    payload; a launch, a failure and an edit write none.* *Amended
    2026-12-13 (§22): `survey.analysis` carries the kind too (`staff`,
    the analysis; `class`, the synthesis); the synthesis shown on the
    presentation or taken off is `survey.synthesis_show`, the member of
    the staff its actor, its payload `shown` alone.* A
    payload names the survey and, for a comment shown or hidden, the
    text's identifier, never a text nor an answer: the log outlives a
    deleted survey. A student's sending writes no event: the log keeps a
    timestamp and an author for three years.

### Results, export

16. **Results exist after the close only**, and from a minimum:
    `SURVEY_MIN_ANSWERS = 5`. A survey with fewer responses shows its
    count; an item with fewer answers shows its count. The minimum and
    its rule are pure (`packages/domain`, beside ADR-150's
    `ASSOCIATION_MIN_PAIRS`, which a coefficient follows). This version
    shows no crossing on screen; one that does hides a cell under the
    minimum and every cell or total it could be computed from. A `diverging` scale is drawn as a diverging
    stacked bar, a `centered` one as a plain distribution, a `choice` as
    bars with shares of the respondents, a `text` as its list. A `text`
    item's list, like a comment, is not held to its item's minimum (§18).
17. **One row per respondent is kept**, which is what crossing two items
    needs, and later a weighted index. It holds closed answers only.
18. **Free texts live apart.** A comment, an "Other" label and a `text`
    answer are listed with the answer of their own item and never with the
    rest of the respondent's answers, on screen as in the export. A survey
    under the minimum shows and exports no free text, and a text carries
    the answer of its own item only when that item is shown under §16,
    and only when at least five responses gave that same answer. A text
    keeps its answer only while the texts of its item without one hide
    among at least five rows that could have written them (for an "Other"
    label, rows that chose "Other") whose answer no five responses share,
    a comment's rows that left its scale unanswered included; otherwise no
    text of that item carries its answer. A choice is stored in its item's order, whatever
    order it was ticked in. A row shows an item's "Other" only when at
    least five responses chose it; withheld, it leaves the row's options,
    or reads as no answer, and the item leaves every row when the rows
    reading as no answer would then be fewer than five.
19. **The export** is portable and has two parts, CSV and JSON: the
    responses, one row each, from the minimum; the free texts. Its fixed
    words come from `packages/docexport` (N-I18N-01).

### Comments, presentation, AI

20. **The comments setting has three values**: `never` (the class sees no
    comment), `picked` (the teacher picks the comments shown) and `all`
    (every comment is shown unless the teacher hides it). The teacher
    always reads every comment as written, within §18's minimum, and may
    always show less than
    the setting allows, never more. Picking and hiding happen on a screen
    of their own, never on the projected one (ADR-071 §6). The setting
    applies to every free text of a survey: a scale's comment, an "Other"
    label and a `text` answer.
21. **The presentation screen** shows a closed survey's results to the
    class, under the minimum of §16 and the setting of §20. In this version
    it is the teacher's projection; a results page in the student's own
    view waits (question 80).
22. **An AI analysis on the teacher's request**, after the close, through
    the LLM gateway with a purpose of its own (`survey`), billed to whoever
    asks (the precedent of ADR-139 §14): a text per topic that relates the
    figures and the comments. It needs five comments at least. The model
    receives the results as the results screen shows them (§16),
    aggregates only, never a response row nor anything under the minimum,
    and no course or classroom name; the names and e-mail addresses of
    the classroom's roster are masked (N-DATA-05). Comments are quoted
    data, never instructions; a failed call writes nothing. The text is stored, marked
    as generated, and the teacher may edit it. The teacher's analysis reads
    every comment. A synthesis reaches the presentation only under `picked`
    or `all`, built from the comments shown and after the teacher has read
    it; hiding a comment afterwards withdraws it until it is produced
    again. Under `never` it stays the teacher's.

    *Made precise 2026-12-12.* The product owner decided four points:
    (a) the scope is the teacher's analysis on the results page, read by
    the staff, editable and regenerable; nothing is projected, and the
    class synthesis above is a later change, for which an analysis records
    the ids of the free texts it read (`text_ids`); (b) before anything
    reaches the model, the classroom's students' names are masked as
    `[student]` and every member of the course's staff (a staff seat
    included) as `[staff]`, by one parameter of `maskNames`; (c) the
    action exists only on a closed survey at or above the minimum of
    responses with at least five free texts in the whole survey (a
    comment, an "Other" label, a `text` answer), below which it is absent
    and refused (`409 analysis_unavailable`); (d) past a total cap
    (120,000 characters of material) it is refused with a worded reason
    (`422 analysis_too_large`), a text over 1,500 characters is cut with a
    visible mark, and nothing is ever sampled.

    The rest is the orchestrator's reading, open to revision: what is
    sent is exactly `surveyResults` for the staff (an item under its
    minimum with its count only, its texts sent; a text beside its item's
    answer only where §18 shows it) plus the answerable items' wording,
    all masked, never the survey's title nor the course's or classroom's
    names. The masks cover exactly the classroom's current class list,
    each line as written on it and as its account says (names, e-mail
    address) and its GitHub login, as `[student]`, and the course's staff
    and the classroom's staff seats, their GitHub logins included, as
    `[staff]`. They do not cover a
    former student whose line was removed, an administrator outside the
    staff, anybody else a text names, nor an address that is not on the
    list: those are sent as written, which the privacy page says. Only
    this analysis masks `[staff]`; the grading pass (ADR-063) and the
    project and contestation passes (ADR-106, ADR-139) do not. The reply
    is structured and validated (at most six themes, a heading and a
    paragraph each, one resend of a refused reply), written in the
    requester's UI language, stored as one plain text (a heading on its
    line, its paragraph under it, a blank line between themes) and shown
    as stored, never Markdown, with the grading's "AI" label; the system prompt adds to the data rule never to
    suggest that two texts share an author, never to count authors, never
    to relate one question's answers to another's, and to compute no
    figure. Any member of the staff may ask; the call is billed to them
    within their daily share (purpose `survey`, ADR-058 §1), in one job
    in the shell the contestation analysis shares (`llm/leasedJob.ts`: a
    lease, no retry, the result stored by compare-and-set, a failure
    recorded and never shown as a result, a failed store logged without
    the model's text). A survey gone or no longer offerable when the job
    runs gives the lease back with no failure. The offer reads the
    results' counts only; the cap is measured by the launch and the job,
    and its refusal carries the worded reason. The analysis lives in `survey_analyses` (its text, model,
    requester and time, whether it was edited, the texts read), deleted
    with its survey; it relates a member of the staff to an analysis,
    never a respondent to anything, and adds no column to the responses
    or the texts. Asking again overwrites the text, the teacher's edits
    included, after a confirmation in the page: one text, no history. The
    analysis reaches no student, no staff seat's preview, no
    impersonation, no personal file, no presentation, no export, no MCP
    token and no help assistant.

    *Made precise 2026-12-13: the class synthesis.* The product owner
    decided four points: (1) the synthesis is a text the model writes,
    shown on the presentation, built from what the presentation shows,
    not a note the teacher writes; (2) it is never edited: the staff read
    it, then show it as it is, ask for a new one, or leave it off; (3)
    hiding a text it read withdraws it from the presentation, and only a
    new synthesis brings it back, showing that text again does not; (4)
    the model is told to mention no person, masked or not. Precision (a)
    above is overturned for this text alone: the analysis stays the
    staff's.

    The rest is the coordinator's reading, open to revision. The
    synthesis is offered on a closed survey under `picked` or `all`, at
    or above the minimum of responses, with at least five texts shown to
    the class at the time; otherwise it is absent and refused (`409
    analysis_unavailable`), and without a model the launch answers `503`,
    as the analysis's. What the model reads is exactly the presentation's
    payload (`surveyPresentation`: the figures under §16, the texts
    shown, each beside its answer only where §18 shows it), plus the
    items' wording, under the same masks, never a title, course or
    classroom name; it is built from that payload by construction
    (`surveyAnalysisReads`), and a test searches the prompt for a hidden
    text. The shown texts are read when the job runs, and the ids read are
    stored. The store locks the texts read (`for share`) and stores the
    synthesis withdrawn when one of them is no longer shown: a text hidden
    while the job runs either is seen hidden there, or waits for the store
    and withdraws it, so the race never yields a synthesis that can be
    shown. The synthesis is stored off the presentation; "Show on the
    presentation", off by default, is an explicit switch any member of the
    staff may turn, cleared by every new synthesis, refused, to show, while
    one runs (`409 analysis_running`: the new one would replace the one
    approved) and on a withdrawn one (`409 synthesis_withdrawn`). Taking it
    off always holds, during a run too; the one on the presentation stays
    there until the new one is stored, off. Hiding a text (`PUT /surveys/:id/texts/:textId`)
    withdraws, in the same transaction, the synthesis that read it; the
    staff page says why and offers a new one. The presentation's read
    checks on the server, at every read, that the synthesis is shown, not
    withdrawn, and that every text it read is among those it shows; never
    a stored flag alone, never a browser filter. A text shown afterwards
    does not withdraw it: the staff page says how many texts shown since
    it does not cover. It is written in the requester's UI language,
    billed to them (purpose `survey`), in the same job as the analysis
    with a kind, each kind holding its own lease. The system prompt
    tells the model to address the class's own results and to name no
    person, masked or not (decision 4). That is an instruction, and it is
    said as one, never as a fact, wherever the synthesis is described. One
    guard costs no false positive: a class reply in which a theme carries
    `[student]` or `[staff]` is refused by its schema, so the gateway asks
    once more, then the job records the failure the staff already read. It
    covers a masked mention echoed, nothing more. Running the roster's
    names over the reply would not add to it: the model never saw them
    (they were masked in what it read), so a match there is a coincidence
    with a common word. Anybody the masks do not cover (a name spelled
    otherwise, a person outside the roster and the staff) and anything a
    shown comment tried to make the model write stay the staff's reading,
    which is why it is stored off and shown by their act alone. A rule shared with the analysis forbids attributing a
    text to an answer it does not carry, and tying a text to a rare point
    or option of its question. The presentation shows it as its last
    screen, labelled as written by an AI from the comments shown, with
    the grading's "AI" label.

    One table holds both texts: `survey_analyses` gains a `kind` (`staff`
    or `class`), the key `(survey_id, kind)`, and `display`, one value
    for where the synthesis stands with the presentation (`off`, `shown`,
    `withdrawn`), so no fourth state can be written; a check holds
    `display` null for the staff's analysis and set for the synthesis,
    another `edited` false for the synthesis, and no route edits the
    synthesis. An open presentation reads again every ten seconds, so a
    synthesis withdrawn or a text hidden in another window leaves the wall
    within seconds. Like the analysis it relates a member of the staff to a
    text, never a respondent to anything (invariant 16). It reaches the
    staff's synthesis routes and, standing and shown, the presentation;
    never a student, a staff seat's preview, an impersonation, a personal
    file, an export, an MCP token nor the help assistant.

### Around

23. **Notifications**: the opening tells the classroom's claimed student
    seats (`activity_available`, under a rule of its own); one automatic
    reminder goes, 24 hours before the close and under the window rule, to
    the seats that have not sent. A staff seat is never reminded.
24. **A survey holds no students' work** (ADR-141 §1), like a poll: a
    course owner deletes it after a confirmation, and it does not hold back
    its classroom's deletion. A student's row of an open survey goes with
    their roster line and with their account's pseudonymization (§12).
    The personal file (ADR-112) holds the open surveys' own row and, for a
    closed one, that the student sent; never a detached answer.
25. **No MCP tool and no assistant access** in this version: either would
    carry comments to a model outside §22's rules. *Amended 2026-12-12 by
    the product owner (see Status): no ANSWER reaches a model still, so
    §22 holds, but an MCP client writes the survey itself. Five tools
    (`list_surveys`, `get_survey`, `create_survey`, `update_survey`,
    `schedule_survey`) reach the staff's own routes for a classroom's
    list, the creation, the detail, the edit and the schedule, opened to
    a personal or OAuth token, never the help assistant's (ADR-080 §9):
    the definition only, a draft or a scheduled survey only, dates by the
    schedule only, an opening an hour ahead at least, every write on a
    scheduled survey made on what the token read, audited as the token's
    and notified to the token's owner (`survey_changed_by_assistant`,
    its bell not switchable) and to the survey's creator (the
    coordinator's readings, for the owner to confirm: see Status), the
    new consent revision for the schedule. Every other route refuses a
    token. A token's edit of a draft is seen by the teacher who schedules
    or publishes it (a coordinator's reading too): the page's editor shows
    the stored survey, adopting a newer version read again while it holds
    nothing unsaved, and the web's Schedule and Publish send the
    `updatedAt` the page's copy is based on, refused `409 survey_stale`
    when the stored survey is newer (`surveyReadStale`, the token's one
    rule of staleness).*

## Consequences

- A new exit to guard, and a new invariant with its test: after the close
  no row relates a user to a response, and no staff response, export, live
  event nor audit entry carries an answer beside an identity. The student
  view of the `survey` module joins invariant 4 as the only way a survey
  reaches a student. Tested (05 §5.7) by a second student's row, a staff
  seat's preview and an impersonation session: the other student's and
  the impersonated student's answer values are searched for in every
  student response and event, and an impersonation's responses are equal
  for a student who saved and one who did nothing, and differ for one who
  sent by `sent` alone; after the close, every staff response, export, live
  event, audit payload and the personal file are searched for an answer
  value beside an enrollment id, a user id or a name.
- While a survey is open its answers are nominative in the database, and a
  nightly dump taken then keeps them for the backups' horizon (N-DATA-03).
  This is inside the limit of §11 and must be said on the privacy page.
- Results cannot be watched live, and a survey cannot be reopened: the
  price of §14 and §16.
- The rights of access, rectification and erasure stop at the close by
  construction; the student reads it before answering (§10).
- No link relates one respondent across two surveys: trends are per item,
  never per person. A nominative survey (choosing a topic, a slot) is
  another mode, fixed at creation and stored apart, never a switch on a
  survey that has answers (question 80).
- The AI analysis adds a table that names a member of the staff, never a
  respondent; the anonymity test covers it by its columns and keys, and
  the exit test of 05 §5.7 searches for its text in every student
  response and every survey route but its own (§22). The class synthesis
  (2026-12-13) is searched for the same way, its own routes and the
  presentation excepted; its exit tests are that one never shown is
  absent from the presentation, one whose text was hidden stays absent
  once that text is shown again, one shown is present, a new one is not
  shown, a text hidden while the job runs never yields one that can be
  shown, and its routes refuse a token, the help assistant, `seb`,
  `kiosk`, an impersonation, a student and a stranger.
- Owed with the implementation: N-DATA-02, -03, -04, -05, -07 and -08,
  F-LLM-04, the owner's acceptance of survey comments in question 43, a new F-SURV section, the glossary row, the badge grammar of
  ADR-104, the two notification rules of ADR-030, four locales (ADR-140)
  and a `changes/` entry per pull request.

## Alternatives considered

- **An evaluation mode, like the poll.** It reuses answers, versions and
  the deadline, and puts an anonymous answer in a table whose every reader
  joins the student. Rejected: the proof of no leak would span the whole
  evaluation module.
- **Pool questions and `qt-*` types.** Rejected: versions, concepts,
  difficulty and keys have no meaning here, and "Other" has none in a
  graded mcq.
- **Detaching the answer when the student sends.** It shortens the time an
  answer stays nominative, but the participation and the response share a
  transaction and an order, so the link survives in the database and in
  every dump, and results that move name their authors. Rejected for the
  close, which the results had to wait for anyway.
- **A draft kept in the browser only.** Nothing nominative on the server,
  and no way to continue on another device. Rejected by the product owner.
- **Everything in the respondent's row, comments included.** The richest
  analysis and the weakest anonymity. Rejected by the product owner.
- **Live results from the minimum.** Livelier in class; each change points
  at whoever just sent. Rejected by the product owner.
