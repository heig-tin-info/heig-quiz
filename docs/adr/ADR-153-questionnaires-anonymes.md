# ADR-153 — Surveys: a third kind of activity, anonymous through the application, answers detached from identities at the close

## Status

Proposed (2026-12-12, #1260). Decisions 1, 3 to 5, 8, 10 to 14, 16 to 20 and
22 are the product owner's (2026-12-12, question 79 included); the others
are the orchestrator's, taken on the values the specification challenge
assumed, and open to revision.

Scope: the `survey` activity of a classroom — its items, its life cycle, who
answers, what the staff may ever read of an answer, its results, its export,
its presentation to the class and its AI analysis.

Relations: amends [ADR-035](ADR-035-fusion-de-classroom.md) §2 (a third kind;
the gradebook's own kind union), [ADR-141](ADR-141-refus-de-supprimer-le-travail-des-etudiants.md)
§1 (a survey holds no students' work), [ADR-104](ADR-104-badges-d-etat-unifies.md)
(a survey's badges), [ADR-030](ADR-030-canaux-de-notification.md) (two rules),
[ADR-071](ADR-071-sondage-brainstorm.md) §9 and [ADR-058](ADR-058-passerelle-llm.md)
§1 (a notice and a purpose), [ADR-112](ADR-112-export-des-donnees-personnelles.md)
(what the personal file holds of a survey),
[ADR-034](ADR-034-agir-en-tant-qu-etudiant.md) (an impersonation session
never reads a survey's answers) and [ADR-018](ADR-018-vue-etudiant-reelle.md)
(a staff seat previews and never sends).
Follows the state vocabulary of [ADR-127](ADR-127-etat-planifie-des-projets.md)
and the minimum-pairs rule of [ADR-150](ADR-150-indicateurs-de-la-classe.md).
The reciprocal notes in those records land with the pull request that
implements each amendment.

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
   while the survey is open. A closed survey never reopens.
8. **A claimed student seat of the classroom answers**, including a student
   enrolled while the survey is open, from a portal session only: never a
   `seb` or `kiosk` session, nor a token. A staff seat in the student view
   previews the survey and never sends: its answer could be neither
   excluded nor recognised once detached. An impersonation session sees
   the card and its state, never the content of the answers, and never
   sends.
9. **Frozen at the opening**: the items, the comments setting (§16) and the
   notice (§10). A draft or a scheduled survey is edited freely; an open
   one changes its close date only.
10. **The notice** is read before the first item and says: that the staff
    never see who answered what; that the teacher reads comments as
    written; whether comments may be shown to the class; that comments may
    be analysed by an AI model (always said, since such a notice is never
    retroactive, ADR-071 §9); that answers left unsent at the close are
    destroyed; and that once the survey is closed an answer can no longer
    be read back, corrected nor erased by anyone, its author included.

### Anonymity

11. **The promise and its limit.** No answer reaches a staff member or an
    administrator, Super Powers included, with an identity, through
    anything the application serves: routes, exports, live events, logs,
    audit, notifications, the personal file. Whoever reads the database or
    its backups is outside the promise: a residual risk the product owner
    accepted, which the privacy page states. Its legal wording goes to the
    data-protection officer (question 43).
12. **While a survey is open, an answer is a row of its author**
    (`survey_answers`: survey, enrollment, the answers, sent or not). The
    student reads and changes it from any device until they send it, which
    is what "come back and continue" requires. No staff route serves it.
13. **Answers are detached at the close**, in one transaction under the
    survey's lock, by the job that closes it:
    - each sent row becomes a row of `survey_responses` (a random
      identifier, the survey, the closed answers), inserted in random
      order, with no user, no enrollment and no timestamp;
    - each free text becomes a row of `survey_texts` (the survey, the item,
      the text, the answer of its own item), in another random order, with
      no link to a response;
    - who sent is kept as `survey_participations` (survey, enrollment),
      without a timestamp, for the student's card and the response rate;
    - every row of `survey_answers` of the survey is deleted, the unsent
      ones with the others.
    Nothing in time or in order then relates a participation to a
    response: they were all written at once. Since the row is its
    author's until the close, a sent answer may be changed until then.
14. **During the opening the staff read a count and a rate**, nothing else:
    no result, no name of who answered, and no live event per sending. The
    reminder (§21) is addressed by the server.
15. **The audit log records the staff's actions only** — created, opened,
    closed, date moved, deleted, exported, comment shown or hidden,
    analysis requested. A student's sending writes no event: the log keeps
    a timestamp and an author for three years.

### Results, export

16. **Results exist after the close only**, and from a minimum:
    `SURVEY_MIN_ANSWERS = 5`. A survey with fewer responses shows its
    count; an item with fewer answers shows its count; a cell of a crossing
    under the minimum is not shown; a coefficient follows ADR-150's
    `ASSOCIATION_MIN_PAIRS`. A `diverging` scale is drawn as a diverging
    stacked bar, a `centered` one as a plain distribution, a `choice` as
    bars with shares of the respondents, a `text` as its list.
17. **One row per respondent is kept**, which is what crossing two items
    needs, and later a weighted index. It holds closed answers only.
18. **Free texts live apart.** A comment, an "Other" label and a `text`
    answer are listed with the answer of their own item and never with the
    rest of the respondent's answers, on screen as in the export.
19. **The export** is portable and has two parts, CSV and JSON: the
    responses, one row each, from the minimum; the free texts. Its fixed
    words come from `packages/docexport` (N-I18N-01).

### Comments, presentation, AI

20. **The comments setting has three values**: `never` (the class sees no
    comment), `picked` (the teacher picks the comments shown) and `all`
    (every comment is shown unless the teacher hides it). The teacher
    always reads every comment as written, and may always show less than
    the setting allows, never more. Picking and hiding happen on a screen
    of their own, never on the projected one (ADR-071 §6).
21. **The presentation screen** shows a closed survey's results to the
    class, under the minimum of §16 and the setting of §20. In this version
    it is the teacher's projection; a results page in the student's own
    view waits (question 80).
22. **An AI analysis on the teacher's request**, after the close, through
    the LLM gateway with a purpose of its own (`survey`), billed to whoever
    asks (the precedent of ADR-139 §14): a text per topic that relates the
    figures and the comments. It needs five comments at least; the names of
    the classroom's roster are masked; comments are quoted data, never
    instructions; a failed call writes nothing. The text is stored, marked
    as generated, and the teacher may edit it. The teacher's analysis reads
    every comment. A synthesis reaches the presentation only under `picked`
    or `all`, built from the comments shown and after the teacher has read
    it; hiding a comment afterwards withdraws it until it is produced
    again. Under `never` it stays the teacher's.

### Around

23. **Notifications**: the opening tells the classroom's claimed student
    seats (`activity_available`, under a rule of its own); one automatic
    reminder goes, 24 hours before the close and under the window rule, to
    the seats that have not sent. A staff seat is never reminded.
24. **A survey holds no students' work** (ADR-141 §1), like a poll: a
    course owner deletes it after a confirmation, and it does not hold back
    its classroom's deletion. A student's unsent or not-yet-detached row
    goes with their enrollment and with their account's pseudonymization.
    The personal file (ADR-112) holds the open surveys' own row and, for a
    closed one, that the student sent; never a detached answer.
25. **No MCP tool and no assistant access** in this version: either would
    carry comments to a model outside §22's rules.

## Consequences

- A new exit to guard, and a new invariant with its test: after the close
  no row relates a user to a response, and no staff response, export, live
  event nor audit entry carries an answer beside an identity. The student
  view of the `survey` module joins invariant 4 as the only way a survey
  reaches a student.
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
- Owed with the implementation: N-DATA-02, -03, -04, -05 and -07,
  F-LLM-04, a new F-SURV section, the glossary row, the badge grammar of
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
