# Data protection

This page describes what the platform does with the personal data of its users, students and teachers. It is written for a reader responsible for data protection at the school as much as for a teacher. It is based on the code and the deployment documentation as they stand: every statement points to a file of the [repository](https://github.com/heig-tin-info/heig-quiz), and what could not be established from them is marked **To be confirmed**.

## Framework and approach

The platform is used by teachers of the HEIG-VD, a public institution of the canton of Vaud and a member of the HES-SO. The reference text is the Vaud law on the protection of personal data (Loi vaudoise sur la protection des données personnelles, LPrD, BLV 172.65). The European GDPR is not the reference. Whether a revision of the LPrD is under way, and what it would change for this page: **To be confirmed**.

This page does not say whether the processing meets that law; judging it is not the role of a piece of software's documentation. It describes, in good faith, what is in place, what is not, and what remains to be checked. The section [Known limits](#known-limits) lists what is missing; the gaps are tracked in issue [#274](https://github.com/heig-tin-info/heig-quiz/issues/274). The rules the platform is meant to follow are the N-DATA requirements of the specification (`docs/spec/03-exigences-non-fonctionnelles.md`).

The person responsible for this processing on the school's side is confirmed: the HEIG-VD's records officer (product owner, 2026-11-05, issue [#681](https://github.com/heig-tin-info/heig-quiz/issues/681)). The platform's administrator answers that officer if a request arrives. Whether the HEIG-VD is formally the controller and the platform's operator its processor is one of the questions the records officer escalated to the school's Direction (below): **To be confirmed**, as is any declaration to an authority.

**The records officer's written answers (October 2026)** to the question sent on 2026-10-13:

- exam copies are kept two years from the close of the evaluation (directive 11.04.05 of the HEIG-VD's records directive of 28 May 2024);
- eliminating them needs a disposal form (bordereau) agreed by the Archives cantonales vaudoises, and the same principle holds for what is kept online;
- the school has no validated list of tools;
- three questions were escalated to the school's Direction and have no answer yet: how a tool is validated, the HEIG-VD as controller and the operator as processor, and the transfers to the United States (Anthropic, GitHub).

Applying the two-year period to the platform's attempts, and keeping the register of eliminations a bordereau needs, is issue [#1027](https://github.com/heig-tin-info/heig-quiz/issues/1027).

## Words used on this page

Pool
:   A teacher's collection of questions, used by the evaluations of the courses it is linked to.

Staff seat
:   A teacher's place on a course's staff, as owner or assistant; it is what gives access to the course's classrooms and students.

Drill
:   Spaced practice: a student reviews, at growing intervals, questions already met in an evaluation.

Super Powers
:   A one-hour switch by which the application administrator reaches every course and classroom of the platform.

Kiosk station
:   One of the school's Chromebooks locked on the platform, on which a student sits an exam after pairing it with their phone.

## In short

- Sign-in goes through Switch edu-ID; the platform has no password of its own.
- A teacher reaches the students of a course only through a seat on that course's staff; a student sees only their own work.
- Data is kept until a teacher deletes it (N-DATA-03). A few kinds of data have a shorter, automatic retention (the integrity journal, the drill, the help assistant, the hours of activity, GitHub's notifications, a project's evidence files). Nothing is deleted when a student finishes their studies. An account is never deleted. Decided on 2026-11-05 and not yet delivered: an unused one will be pseudonymized, its identity leaving and its work staying (ADR-117, [Accounts](#accounts)).
- Content, including some student answers and student code with the names masked, is sent to an AI model (Anthropic) through one gateway that logs every call.
- A survey's answers are stored with the student's account only while the survey is open; at its close they are detached from every identity, and the teaching team sees a count while it is open and results only from five responses ([Surveys](#surveys)).
- The servers are rented from Hetzner: the application machine in Nuremberg (Germany), the code machine and the off-site encrypted copy of the backups in Helsinki (Finland). Nothing is hosted in Switzerland.
- Reads of personal data are mostly not traced: only the opening of one student's paper by the staff, an administrator's reading of help-assistant conversations and an AI assistant's reading of a classroom's student rows in the class insights are.

## Personal data

The platform receives data from three sources: Switch edu-ID at sign-in, the class list imported by the teacher, and what people do on the platform. The tables live in the PostgreSQL schema under `apps/api/src/db/`; the column "Kept until" says what deletes the data, and "a teacher deletes" means the deletion of the evaluation, classroom, course or project it belongs to (see [Retention](#retention-and-deletion)).

### Identity and account

| Data | Where | Source | Kept until |
| --- | --- | --- | --- |
| edu-ID identifiers (`sub`, `swissEduPersonUniqueID`), first name, last name, e-mail address, picture address, last sign-in, preferences | `users` (`db/auth.ts`) | edu-ID, at every sign-in (`auth/oidc.ts`, `auth/login.ts`) | Replaced when the account is pseudonymized ([Accounts](#accounts)); the row is never deleted |
| Every e-mail address seen for the account (institutional, private, linked) | `user_emails` (`db/auth.ts`) | edu-ID | Until the account is pseudonymized, even once an affiliation ends |
| Everything edu-ID sent at the last sign-in, affiliations included, unfiltered | `user_idp_claims` (`db/auth.ts`) | edu-ID | Replaced at each sign-in, removed when the account is pseudonymized |
| Role grants (an address granted the teacher role) | `teacher_grants` (`db/auth.ts`) | administrator | Until revoked |
| Uploaded profile picture | `avatars` (`db/auth.ts`) | the user | Until the user removes it |
| Sessions (a hash of the cookie only, kind, expiry) | `sessions` (`db/auth.ts`) | server | Deleted every ten minutes once expired |
| API tokens and AI-assistant authorisations (hashes only) | `api_tokens`, `oauth_*` (`db/auth.ts`) | the user | Until revoked; expired OAuth rows are deleted every hour |
| A course owner's unlocks of a classroom's student rows for one AI assistant: the classroom, the connection, who gave it, when, until when (ADR-151) | `insights_unlocks` (`db/insights.ts`) | teacher | Kept once expired; deleted at a revocation, with the classroom or with the connection; the audit log keeps the trace of every unlock and revocation |
| Notifications, preferences, the link to a Microsoft Teams account (tenant, object id, Teams name) | `notifications`, `notification_preferences`, `teams_links` (`db/notifications.ts`) | server, Teams | Until the account is pseudonymized; the user may remove the Teams link |
| Hours of activity: one row per person and hour in which their own session reached the server | `presence_hours` (`db/presence.ts`, ADR-107) | server | Eight days |
| Last activity: the time of the last request of their own session | `presence_last_seen` (`db/presence.ts`) | server | Until the account is pseudonymized |
| Linked GitHub account: GitHub id and login, date of the link | `github_accounts` (`db/github.ts`) | the user, through GitHub | Until the user removes the link |

`user_idp_claims` is kept unfiltered on purpose: the code gives the diagnosis of sign-in problems as the reason (`apps/api/src/auth/claims.ts`). It is displayed nowhere and no route exposes it. Which claims edu-ID actually releases for HEIG-VD accounts, the picture included: **To be confirmed**.

### Classrooms and evaluations

| Data | Where | Source | Kept until |
| --- | --- | --- | --- |
| Class list seat: last name, first name, e-mail address, extra time, the teacher's free-form note (never shown to the student) | `enrollments` (`db/org.ts`) | roster import by the teacher (`packages/domain/src/roster.ts`) | The student is removed from the list, or a teacher deletes |
| Attempts: start, deadline, hand-in, extra time, last sign of life, the question on screen and since when (ADR-039) | `attempts` (`db/live.ts`) | server | A teacher deletes |
| Answers, questions marked for review | `answers` (`db/live.ts`) | the student | A teacher deletes |
| Attempt journal: reconnections, pauses, extensions, code runs; and, while the evaluation's **Log leaving the page and pasting** is on, leaving the page and pasting from outside it (the length, never the content) | `attempt_events` (`db/live.ts`, ADR-088) | the student's browser (`apps/web/src/attempt/signals.ts`) and the server | Leaving the page and pastes: the release of the grades, or six months after the close; the rest: a teacher deletes |
| Gradings: points, the teacher's comment, the history of changes, an AI proposal and its justification | `gradings` (`db/grading.ts`) | automatic grading, AI proposal, teacher | A teacher deletes |
| Released grades, a snapshot per student | `evaluations.released_grades` (`db/evaluation.ts`) | release of the results | A teacher deletes |
| Gradebook marks (absent, a mark entered by hand) | `gradebook_marks` (`db/gradebook.ts`) | teacher | The student leaves the list, or a teacher deletes |
| Drill: per question practised, the scheduler's state; per review, the rating, right or wrong, active time, the answer given, the device class (touch or mouse) | `drill_cards`, `drill_reviews` (`db/drill.ts`, ADR-041) | the student | Five years, or sooner if a teacher deletes |
| Targeted revision: per round, the concept, start and end, the cards answered and answered right; per answer, right or wrong and the time it took (never the answer itself, nor a confidence) | `drill_revision_rounds`, `drill_revision_answers` (`db/drill.ts`, ADR-115) | the student | Five years from the round's start, or sooner if a teacher deletes |
| Poll participants without an account (a hash of a cookie; no name or pseudonym is asked for, F-AUTH-05, 06 no. 18) and their answers | `guest_participants` (`db/live.ts`) | the browser | 30 days after the poll closed; the poll's results stay, frozen (below) |
| Kiosk pairing: which student sat which exam on which school Chromebook, who approved it | `kiosk_pairings` (`db/kiosk.ts`, ADR-051) | the student's phone, the supervisor | Never deleted automatically |

### Projects, GitHub and the journal

| Data | Where | Source | Kept until |
| --- | --- | --- | --- |
| Which student accepted which repository, the GitHub accounts invited to it, groups | `project_repos`, `project_repo_access`, `student_groups`, `project_groups` (`db/project.ts`, `db/group.ts`) | the student, the teacher | A teacher deletes the project or classroom; the repositories themselves stay on GitHub |
| Receipt time, head and commit count of each push | `push_receipts` (`db/github.ts`) | GitHub | A teacher deletes |
| CI runs, scores, the teacher's score and comment; for a project graded by criteria, the evidence of each graded commit (test results, outputs, files) and the proposed and validated points per criterion with their rationales | `project_grade_runs`, `project_evidence`, `project_criterion_grades` (`db/project.ts`, ADR-106) | GitHub, AI proposal, teacher | Evidence files, commits and build and test output: six months after the release (`modules/project/evidence.ts`); the test cases and their statuses, and the rest: a teacher deletes |
| GitHub's notifications to the platform (webhooks) | `webhook_deliveries` (`db/github.ts`) | GitHub | Content erased once processed and 30 days after receipt |
| Online workspace: launches per student and project | `codespace_launches` (`db/codespace.ts`, ADR-078) | server | A teacher deletes the project |
| Classroom journal: pages, files, revisions with their author | `journal_*` (`db/journal.ts`) | teacher, or a copy of a GitHub repository | The journal or classroom is deleted |

### Surveys

A survey (ADR-153, [Surveys](surveys.md)) keeps its answers in two forms: the student's own row while it is open, detached rows from its close. The tables are in `apps/api/src/db/survey.ts`; one test asserts that no table of the closed survey relates a response or a text to a person (`apps/api/src/modules/survey/survey.anonymity.db.test.ts`, invariant 16 of `CLAUDE.md`).

| Data | Where | Source | Kept until |
| --- | --- | --- | --- |
| The survey: title, questions, comments setting, dates, its creator, whether its reminder went (a flag, no time, no person), from its close the number of claimed student seats it counted (a number, no person) | `surveys` | teacher | A teacher deletes |
| While it is open, each student's answers, saved or sent, with the class list line and the account | `survey_answers` | the student | The close, which detaches the sent rows and deletes them all; sooner, the student's removal from the class list, a seat turned into a staff seat, or the account's pseudonymization |
| From the close, one row per respondent: a random identifier and the closed answers (points, options, "Not applicable"), with no user, no class list line and no time, written in random order | `survey_responses` | the close | A teacher deletes the survey or its classroom |
| From the close, each free text (a comment, an "Other" label, a text answer) beside its own question's answer only, in another random order, with no link to a response; whether the class sees it | `survey_texts` | the close, teacher | A teacher deletes the survey or its classroom |
| Who sent: the survey, the class list line and the account, with no time | `survey_participations` | the close | A teacher deletes the survey or its classroom, or the student's line is removed from the class list |
| The AI analysis and the class synthesis (one row each, by `kind`): the text, the model, the staff member who asked, when, the identifiers of the texts it read; for the analysis whether it was edited, for the synthesis whether it is shown on the presentation or withdrawn | `survey_analyses` | AI model, teacher | Replaced when asked again; deleted with the survey |

`survey_participations` serves the student's own card ("sent" or "not sent"), the student's copy of their data, and an administrator's support session in the student's name; no route serves it to the staff. A closed survey's response count is read from `survey_responses`, over the seats its close counted. The analysis and the synthesis relate a member of the staff to a text, never a respondent to anything.

### AI, logs and traces

| Data | Where | Source | Kept until |
| --- | --- | --- | --- |
| Each call to the AI model: purpose, model, token counts, estimated cost, the person it was made for; never the content | `llm_calls` (`db/llm.ts`, ADR-058) | server | Never deleted automatically |
| The help assistant's conversations: a teacher's questions and the answers | `assist_conversations`, `assist_exchanges` (`db/assist.ts`, ADR-080) | teacher, AI model | 30 days, or sooner if the teacher deletes them |
| Audit log: actor, action, subject, a JSON payload | `audit_log` (`db/auth.ts`, `apps/api/src/audit.ts`) | server | Never changed; three years from each entry (decided on 2026-11-05, ADR-003 §5, not yet delivered: until then never deleted) |
| heig-classroom's audit log, imported as it was | `legacy_classroom_audit_log` (`db/auth.ts`) | the heig-classroom migration | Three years from each entry, like the audit log (ADR-003 §5, amendment of 2026-11-05); read by no route |
| Technical log of each request: method, address with secrets masked, host, IP address | the containers' output (`apps/api/src/redact.ts`) | request | See [Technical logs](#technical-logs) |

The IP address is not stored in the database, with one exception: a refused Safe Exam Browser access writes it to the audit log (`apps/api/src/auth/seb.ts`). The platform records neither the browser in use (only the drill's device class), nor keystrokes, nor the content of a paste, nor any audience measurement beyond the hours of activity, which the administrator reads only as counts.

The time on each question never leaves the server: no screen shows it, to the student or to the teacher; only the pool statistics use it, as an aggregate (see [Statistics](#statistics)). The same holds for the time of each answer in a round of targeted revision: only a student's first try at a question enters that question's statistics, as an aggregate of at least ten students (ADR-039 §6b).

### How a student enters a classroom

The class list is the only way into a classroom: there is no join code (ADR-053). A seat is attached to an account only when the student opens Quiz themselves, at sign-in or at their next request, with an address edu-ID sent that matches the address on the list (`apps/api/src/auth/claims.ts`, `apps/api/src/modules/org/roster.ts`). Importing a list attaches no one.

## Purposes

The data is used to:

- identify the person and give them access to their classrooms;
- run evaluations: the clock, extra time, saving the answers, the attempt journal the teacher follows;
- grade, automatically, with an AI proposal the teacher validates, or by the teacher, and release the results;
- run projects in GitHub repositories and the online workspace;
- schedule the drill, the spaced practice of questions already met, and show its activity to the teacher;
- ask a classroom's students for their opinion through anonymous surveys, and show the teaching team the class's results;
- send notifications, when they are enabled;
- produce statistics, per evaluation and per classroom for the teacher, and per question in a pool;
- keep a trace of changes (the audit log) and diagnose failures (the technical log, the hours of activity).

The code contains no advertising and no commercial use. The platform loads no analytics script, and no font, library or image from a third party: everything is served by the server itself, except the one fetch of the Teams tab described under [Security measures](#security-measures) (`apps/api/src/csp.ts`).

## Who reaches what

### Students

A student sees their classrooms, the evaluations opened there, their own answers and, once released, their results and the feedback the teacher chose to give. They see neither the list of their classmates nor their answers: every access is filtered on their own account (`apps/api/src/modules/guards.ts`). Question content reaches them only through one filter that removes the answer key and the teacher's notes (`toStudent`, `docs/spec/05-architecture.md` §5.7).

### Teachers

A teacher reaches the data of a course only through a seat on that course's staff. The check is made when the data is loaded; without a seat, the answer is the same as if the course did not exist (`staffAccess` in `apps/api/src/modules/guards.ts`).

Within a staff, every member reaches every classroom of the course, past years included. Each holds a role (ADR-068): only an **owner** adds or removes a colleague, changes a role, or publishes or withdraws results; an **assistant** works in the classrooms.

When a classroom has the drill, its staff see each student's drill activity: the questions practised, the sessions, the recall rate and its progress, and, for each student, their rounds of targeted revision: how many, the date of the last one, the concepts revised, the cards answered and the cards answered right (`apps/api/src/modules/drill/teacher.ts`; never a card, a question or an answer of a round, ADR-115). Students are told so in their drill tab and on the **Data and privacy** page. A student may leave the drill of a classroom; what was recorded before stays visible, and the teacher sees that the student left (ADR-041 §8).

A survey is the exception to the rule above (ADR-153 §11–§14): a seat on the course's staff gives no access to who answered what. While a survey is open, the staff read how many students sent their answers over the classroom's claimed student seats, nothing else: no name of who sent, no answer, no live event per sending. From its close they read the results, only from five responses (`SURVEY_MIN_ANSWERS`, `packages/domain/src/survey.ts`), each question's distribution only from five answers, and every free text as written, never beside its author's other answers. A teacher in the student view previews a survey and sends nothing. An administrator with Super Powers reads what the staff read.

A teacher who can read a question pool, a pool shared with them or a public one included, sees the aggregated statistics of its questions over every exam that used them, other teachers' classes included, and apart from them the time students take on them in targeted revision (see [Statistics](#statistics)).

Profile pictures are served only to someone who already sees that person: a colleague on a course staff, the staff of a course where the person sits a classroom, anyone who can read a pool the person owns (a public pool included), the person themselves and the administrator (`seesUser` in `apps/api/src/modules/guards.ts`). A student never receives another student's picture.

A teacher who connects an external AI assistant to the platform (see [AI assistants](assistants.md)) gives it access to courses, pools and evaluations, the names and addresses of a course's staff included; none of its tools reaches a classroom's list of students, and none labels a grade with a student's name. A project's grading by criteria reaches it with each repository's points and grade under its students' codes (those of the classroom's Statistics page), never their names, e-mail addresses, GitHub logins nor the repository's GitHub name, and its rationales and comments masked like an open contestation's, the commit authors' names as set in git included (see [AI assistants](assistants.md#project-grading)). The mask misses a name spelled otherwise than the class list, a nickname typed by a teacher, a file name a student chose quoted in a refusal and a GitHub error message; a code is stable while the class list is, so an assistant can follow one student across a class's projects without a name. It reads a classroom's class insights as figures for the whole class, with no name; each student's row (grades, means and effort) reaches it under the same code, never a name, only once the course's owner has unlocked that classroom for that one assistant, on the page the assistant's link opens, for one hour, a day or a week (the classroom's Statistics page, under its Grades tab, lists the unlocks in force and revokes them) (ADR-151, [AI assistants](assistants.md#class-insights)), so it can put a student's row and their repositories together, without a name. The unlock is meant for a model the teacher runs on their own machine; the platform cannot check where the assistant sends what it reads. The in-app help assistant differs on one point: it can also read the final results of the teacher's own classrooms, students' names included (see [Anthropic, the AI model](#anthropic-the-ai-model)).

### The application administrator

One account, named in the server configuration, holds the administrator role (`SUPER_ADMIN_EMAIL`, `apps/api/src/roles.ts`). By default it reaches no more than a teacher: the courses whose staff it is on. It reaches every course and classroom only while it has switched on **Super Powers** in its own browser session: one hour, not extendable, never for an API token or a connected assistant, and the switching on, off and the end are written to the audit log (ADR-054). Without them, it sees the list of all accounts, with their pictures and each account's last activity, and, in the **Activity** tab, the number of people active per hour over the last seven days, as counts only (ADR-107).

To help a student with a problem they report, the administrator, with Super Powers on, may open a view of that student's account (ADR-034): a one-time link, valid five minutes, opens at most one hour as the student. In production that view is read only: it cannot answer or submit anything (`apps/api/src/auth/plugin.ts`). Its start and end are written to the audit log under the administrator's name. Once the session has ended, however it ended, the student is told in the app (never by e-mail or Teams) that an administrator opened a session in their name, with when it was opened and closed: the role, never the person, and no exception for an exam incident. The notification is on by default and can be switched off in **Settings** (ADR-034 §6, amended 2026-10-15). The student help and the **Data and privacy** page say that this can happen and that the student is told afterwards (`apps/web/src/help/student-home.md`, `apps/web/src/privacy/privacy.md`).

Such a session sees whether the student sent a survey, and the survey's reminder among the student's notifications; never whether they saved answers without sending, never an answer, and it sends nothing (ADR-153 §8 and §14, amended 2026-12-12 by the product owner, for support). It is the one place where the application relates a person to a survey for anyone but that person: an administrator who opened such a session for each student in turn would learn who answered, never what.

### The system administrators

Whoever administers the machines reaches the database, the backups and the logs, hence all the data, through system tools (SSH, `psql`) that the platform does not trace. The deployment runbook describes the policy: one personal account per person, sign-in by key only, no root sign-in on the application machine and, on the code machine, root only for the deployment's forced commands, and `sudo` writing who did what to a log kept for a limited period (`docs/development/deployment.md`, *Human access*; [Technical logs](#technical-logs)). Which persons hold these accounts on the production machines, today: **To be confirmed**.

### What is traced

The audit log (`apps/api/src/audit.ts`) records the actions that change something: sign-ins, class list imports and edits, gradings, releases, Super Powers, a view opened as a student, grants. A database trigger refuses any change or deletion of its rows (migration `0096_audit_log_immutable`, ADR-003 §5). Decided on 2026-11-05 (ADR-003 §5 amendment, N-SEC-09): an entry is kept three years, after which a daily job deletes it, the only deletion the trigger will let through; no entry is ever changed. The provenance of a grade in the log goes after three years; the grade stays. It traces these reads only:

- a member of a course's staff, or the administrator with Super Powers, opening one student's paper, from the live dashboard (the whole paper or one of its answers, the grid's hover preview included) or from a row of the grade table (`attempt.read`). It is one entry per opening, not per request: the same person's reads of the same paper are recorded at most once every 15 minutes, a window kept in the server's memory, so a restart may record one more;
- an administrator reading a teacher's help-assistant conversations (`assist.read`);
- an AI assistant reading a classroom's student rows in the class insights, once unlocked: one entry per read, naming the classroom and the assistant's connection, never what it read (`insights.unlocked_read`, ADR-151); the unlock and its revocation are recorded too;
- a person downloading their own data (`privacy.export`, counts only, ADR-112).

For a survey, the audit log records the staff's actions only (`survey.*`): created, scheduled, opened, its close moved, edited by an AI assistant's token, closed, duplicated, deleted, exported, a text shown or hidden, an analysis or a class synthesis stored, the synthesis shown on the presentation or taken off. Each entry names the survey and who acted, with the facts of the action: the classroom of a new survey, the dates of a schedule, the close of an opening, the old and new close dates, the number of responses kept at the close, a duplicate's source and classroom, a deleted survey's title and state, an export's part and format, a text's identifier and whether it is shown, the kind and model of an AI text, whether the class synthesis was shown or taken off (`survey.synthesis_show`), the names of the fields an AI assistant's token changed; never a text nor an answer. A student's saving or sending writes no entry and no live event, and neither does the reminder: its kind is discreet (`DISCREET_KINDS`), so no audit entry, no count in the ticker's report and no log line names its recipient (F-SURV-20). Like every request, a student's saving or sending leaves a line in the technical log, with the address (which carries the survey's identifier), the time and the IP address, never an answer ([Technical logs](#technical-logs)), and counts in that student's hours of activity.

The reads of a whole class are not traced, by decision (product owner, 2026-10-15, issue #875): one question's answers across the class, the grading table, the grade table, the per-question view and the CSV export. Nor are the grading history of one answer and the class lists. Who looked at those is recorded nowhere.

## Third parties

| Service | Role | What it receives | Where |
| --- | --- | --- | --- |
| Switch edu-ID | Identity provider | The sign-in; it is the one that sends the identity | Switzerland (Switch) |
| Hetzner Online (cloud servers) | Hosting | Everything: the application machine holds the database, the backups and the logs (see [Hosting](#hosting-and-location)) | Germany (application machine, Nuremberg) and Finland (code machine, Helsinki) |
| Hetzner Storage Box, Helsinki | Off-site copy of the backups | Encrypted archives only, which it cannot read | Helsinki, Finland |
| Anthropic (Claude) | AI model, once an administrator has stored a key | Question content; some student answers and student code, masked of names; a teacher's assistant questions and what it reads (below) | A United States company; where the requests are processed: **To be confirmed** |
| GitHub | Projects and journals, for a classroom connected to an organisation | The repositories the platform creates for students and the invitations of their linked GitHub accounts; a journal kept in a repository is only read | A United States company (Microsoft); where the data is held: **To be confirmed** |
| Scaleway Transactional Email (Paris region by default) | E-mail notifications, when enabled | The recipient's address, the title of the evaluation or name of the pool; never a grade (`apps/api/src/modules/notifications/`) | France (Paris) by default |
| Microsoft Teams | Notifications, for a linked account | A notification with the title concerned; limited to the authorised organisations | The tenant's Microsoft 365 region: **To be confirmed** |
| Google (Chrome Verified Access) | Proves a kiosk station is one of the school's Chromebooks (ADR-051) | The station's response to a challenge; no student data (`apps/api/src/modules/kiosk/attestation.ts`) | A United States company; where it is processed: **To be confirmed** |
| The host of the edu-ID picture | Source of a portrait not uploaded | A request from the server, which then serves the picture itself: a browser never contacts that host (`apps/api/src/modules/avatar.ts`) | Wherever edu-ID's picture address points |

Anthropic, GitHub and Google are United States companies: sending data to them is a transfer outside Switzerland and Europe, and no agreement specific to the platform covers it: only each provider's standard terms apply. Where each of them processes the data: **To be confirmed**.

E-mails and Teams messages carry titles, names of classrooms and pools, counts, and sometimes a colleague's name ("{name} shared the pool … with you"); never a grade or a question's content (`apps/api/src/modules/notifications/templates.ts`). Whether e-mail and Teams are enabled in production: **To be confirmed**.

### Anthropic, the AI model

Every call goes through one gateway on the platform's one key, stored encrypted (`apps/api/src/modules/llm/gateway.ts`, ADR-058). Each call is logged with its purpose, model, token counts and cost, never its content (`llm_calls`). What leaves, by purpose:

| Purpose | Triggered by | What is sent | Masking |
| --- | --- | --- | --- |
| Generating a question's answer, describing a pool, suggesting concepts, sorting concepts, a public pool's domain label (ADR-059, ADR-081, ADR-095) | A teacher or the administrator; the domain label also when a pool is published and in the nightly pass (`modules/pool/domain.ts`) | Question content, concept labels, pool names; never a student's data | Not needed |
| Nightly review of published questions (ADR-060) | A pool owner who turned it on | Question content | Not needed |
| Proposing a grade for essays and diagrams (ADR-063) | Automatically, after an evaluation closes | Statement, rubric, model answer, the student's answer | Names and e-mail addresses of the classroom's students and of whoever sat are replaced by `[student]` (`packages/domain/src/maskNames.ts`); no identifier, evaluation or classroom is sent |
| Moderating a brainstorm's ideas (ADR-072) | A teacher who turned the AI assistance on | The question and the ideas, under throwaway ids | Names of the roster and of the joined accounts masked; an anonymous guest's idea leaves as typed, which the page says beforehand |
| Grading a project by criteria (ADR-106 §4) | A grading pass of the project: at a milestone, at the repository's freeze, or a regrade | The files the criteria name, test results, build outputs of the student's repository | The classroom roster's and the repository members' names, e-mail addresses and GitHub logins masked; a criterion that judges an identity is never sent (`apps/api/src/modules/project/reviewPass.ts`) |
| Analysing a closed survey (ADR-153 §22) | A member of the course's staff, on a closed survey with at least five responses and five free texts; billed to that member's daily share | The questions' wording, the results as the staff's page shows them, and the free texts, each beside its own question's answer only where that page shows one; never a response row, the survey's title, the course's or the classroom's name | The names, e-mail addresses and GitHub logins of the classroom's class list replaced by `[student]`, the course's staff by `[staff]` (`maskNames`); a former student, an administrator outside the staff, another name and an address not on those lists leave as written. A text over 1,500 characters is cut; past 120,000 characters the analysis is refused |
| A closed survey's class synthesis (ADR-153 §22, 2026-12-13) | A member of the course's staff, on a closed survey under **Picked** or **All** with at least five responses and five texts shown to the class; billed to that member's daily share | Only what the presentation shows the class: the questions' wording, the figures and the texts shown, each beside its own question's answer only where the results show one; never a hidden text, a response row, the survey's title, the course's or the classroom's name | The same masks as the analysis; the model is told to mention no person, masked or not, and a reply that repeats a mask is refused; it is shown only by a staff member's own act, who is asked to read it first |
| The teacher's help assistant (ADR-080) | A teacher's question | The documentation, the kind and ids of the screen, the question as typed, and what its read tools return, **the names and final results of the teacher's own classrooms included** | None; the panel says so before anything is asked |

The proposals of an AI grading are shown to the teacher, who validates the grade; for an essay or a diagram the student reads only the comment the teacher writes or accepts; for a project graded by criteria the student reads the rationales, marked provisional until the release. No model is called while an evaluation runs, except for a brainstorm. A survey's analysis is read by its course's staff only, never projected nor exported, and reaches no student. Its class synthesis is never edited and reaches the class only on the presentation, once a member of the staff has shown it, and only while every text it read is still shown; it is never exported and reaches no student's own screen. The help assistant is never offered to a student, nor during a sitting in Safe Exam Browser or on a kiosk station. Its questions and answers are stored 30 days (above); an answer may quote a student's name or grade, which then stays in that teacher's conversation until the 30 days pass, even if the student left the class list.

Separately, a project's **final review** may run in the student repository's own CI, on the organisation's key (`ANTHROPIC_API_KEY`), and then sends the student's code to Anthropic from GitHub, outside the platform (N-DATA-05, F-PROJ-11). That key is the organisation's own: Quiz neither holds nor checks it. A project graded by criteria dispatches no review to its repository: its review goes through the platform (above). *Amended 2026-11-14 (product owner): that CI review is retired, and Quiz no longer needs or asks for the organisation's secret. A project in the `auto` mode whose organisation still holds the secret may still be reviewed from its repository's checks on GitHub, until the organisation deletes the secret; this exception closes then.*

Whether Anthropic keeps what it receives (a no-retention agreement), and whether a European or local model is required: **To be confirmed** (open question 43 of `docs/spec/06-questions-ouvertes.md`, deferred to a data-protection review by the product owner).

### GitHub

The platform talks to GitHub through its own GitHub App only. The App's keys stay out of the repository and the database, the access tokens GitHub issues are kept in memory, never stored nor logged, and the token of an account link reads the account once and is discarded (N-SEC-16 to N-SEC-18, ADR-035). Linking a GitHub account is never a way to sign in. Deleting a project or a classroom deletes the platform's rows, never a repository on GitHub, which stays the organisation's to keep or delete (F-PROJ-16).

## Hosting and location

The platform runs on two virtual machines rented from Hetzner (`docs/development/deployment.md`, ADR-009, ADR-016):

- the **application machine** carries the application, the PostgreSQL database, the daily database dumps and the technical logs. It also hosts two other services (heig-classroom and evaluation-tb) under separate accounts. The database is not exposed on the network;
- the **code machine** runs the code students submit for a question, in isolated containers: no network, no secret, nothing of the machine mounted, limits on memory, processes and time (`apps/runner/README.md`). It receives the program and its test data, with no student name or identifier (`packages/core/src/runner.ts`). The same machine runs the **online workspace** of projects (`apps/codespace`, ADR-047), which keeps a working directory per student and project, and a small database of its users (name, e-mail address) and sessions.

The specification asks for "a server in Europe" (N-DATA-01). The application machine is in Hetzner's Nuremberg datacenter (Germany), the code machine in Helsinki (Finland). Hosting in Switzerland is an option the product owner will decide on (open question 56 of `docs/spec/06-questions-ouvertes.md`).

A **staging** environment runs on the application machine under a separate system account. It receives a copy of the production data that is **pseudonymised on the production side before it leaves**: names, e-mail addresses, edu-ID identifiers, pictures, GitHub logins, the teacher's notes, the audit payloads and the notifications are replaced or emptied; grades, answers, content and the free text people wrote in them stay real (`scripts/staging-pseudonymize.sql`, ADR-028, update of 2026-10-11). Three things stay real as well: the accounts on the keep list (`STAGING_KEEP_EMAILS`, the product owner's and testers'), left untouched with their addresses, roster rows and GitHub account; the GitHub organisation logins and repository names, which name a person when the App was installed on a personal account; and the help assistant's conversations, which may quote students' names and grades. Only the addresses on its sign-in allowlist can sign in, and its reference configuration turns off e-mail and Teams notifications.

## Retention and deletion

**Data is kept until a teacher deletes it** (N-DATA-03), except for the kinds below, which are deleted automatically by the platform's scheduled tasks (`apps/api/src/modules/system/catalog.ts`). Nothing is deleted when a student completes or leaves their studies. An account is never deleted; its identity has its own lifecycle ([Accounts](#accounts), N-DATA-08).

Automatic deletions:

| Data | Deleted | Where |
| --- | --- | --- |
| Expired sessions | Every ten minutes | `apps/api/src/auth/session.ts` |
| Expired AI-assistant authorisations | Every hour | `apps/api/src/auth/oauth/service.ts` |
| Leaving the page and pastes (integrity journal) | At the release of the grades; six months after the close if never released | `apps/api/src/modules/live/integrity.ts`, ADR-088 |
| Drill reviews and cards | Five years after the review, or after the card's last review | `apps/api/src/modules/drill/jobs.ts`, ADR-041 |
| Rounds of targeted revision, with their answers | Five years after the round started | `apps/api/src/modules/drill/jobs.ts`, ADR-115 |
| Help-assistant conversations | 30 days after each exchange | `apps/api/src/modules/assist/jobs.ts`, ADR-080 |
| Hours of activity | After eight days | `apps/api/src/modules/presence/jobs.ts`, ADR-107 |
| Content of GitHub's notifications | 30 days after processing | `apps/api/src/modules/github/deliveries.ts` |
| Evidence files, commits and build and test output of a project graded by criteria (the test cases and statuses stay) | Six months after its release | `apps/api/src/modules/project/evidence.ts`, ADR-106 |
| A poll's participants without an account, with their attempts, answers and gradings (the accounts' answers stay) | 30 days after the poll closed | `apps/api/src/modules/poll/service.ts` (`poll.purge_guests`), ADR-014 |
| A survey's answers as their authors' rows: the sent ones become detached responses and texts, every row is deleted, the unsent ones included | At the survey's close | `apps/api/src/modules/survey/service.ts`, ADR-153 §13 |
| The bells of a survey's reminder | Once the survey is closed or deleted, at the ticker's next pass | `apps/api/src/modules/survey/jobs.ts`, F-SURV-19 |

Before a poll's participants without an account are deleted, the poll's results are copied, frozen, so that the teacher keeps the tally, the ideas of a brainstorm and the counts they saw (`poll_frozen_results`, `db/poll.ts`; product owner, 2026-10-15, issue [#873](https://github.com/heig-tin-info/heig-quiz/issues/873)). The copy links no answer to a person, but **what participants typed stays in it**: the short answers, the brainstorm ideas, and the teacher's marks and the AI's corrections keyed by those ideas (`poll_idea_marks`). A participant who typed their own name, or something that identifies them, is still identifiable there. The copy goes with its poll, and an anonymous poll belongs to no classroom: no screen deletes it. After the purge, a brainstorm can no longer be moderated.

Deletions by a teacher:

| Action | Effect |
| --- | --- |
| Deleting an evaluation | Its attempts, answers, attempt journals, gradings, notifications, and the drill cards it gave rise to are deleted, with the answers of revision rounds on those cards (the rounds and their counts stay) |
| Deleting a classroom or a course | The same for all its evaluations and projects, plus the class list and the classroom's drill data, its revision rounds included |
| Deleting a project | Its rows on the platform; nothing on GitHub |
| Deleting a survey (the course owner) | Its answers, open or detached, its participations, its analysis and its class synthesis; the audit log keeps the survey's id, title and state |
| Removing a student from the class list | Their seat, gradebook marks, group memberships and repository-access rows go (their GitHub access is revoked first), with their answers to every open survey of the classroom and the record that they sent a closed one (its detached answers stay, linked to nobody); their attempts, answers, grades and drill data stay |
| Archiving a classroom | Nothing is deleted: the classroom is only hidden |

What is never deleted automatically: the accounts' rows (their identity is pseudonymized, [Accounts](#accounts)), the AI call log, the kiosk pairings, and the online workspace's users (name, e-mail address) and working directories (no deletion of them is in the repository). The audit log, which keeps among others the name and address of a student removed from a class list, and the imported heig-classroom audit log keep each entry three years.

### Accounts

Decided on 2026-11-05 (product owner, ADR-117, N-DATA-08), and delivered by the changes that follow that decision; production runs the daily job only once the operator turns it on (`ACCOUNT_LIFECYCLE`). A student account with no activity for two years — the latest of its last sign-in, its last request and the last use of its tokens; a session an administrator opened in its name does not count — receives one e-mail, at its notification address and at its edu-ID login address when they differ, pointing first to **Download my data**. The account is then *dormant*. A reminder follows nine months later, and the job pseudonymizes it at the later of twelve months after the first e-mail and three months after the reminder, at most twenty accounts a day. Any use of the account before then (signing in, a token, a page opened under a live session) makes it active again. A student may also pseudonymize their own account sooner, from **Settings**, with a typed confirmation. The administrator, with Super Powers on, may pseudonymize any account, one at a time, with a typed confirmation, for instance on a request the records officer relays; a staff account is pseudonymized only so, and its pools pass to their next member (ADR-013 §5). Nothing is pseudonymized while the account has an exam attempt in progress or a place in a classroom that is still running.

Pseudonymizing an account replaces its names, e-mail addresses, edu-ID identifiers, picture, GitHub and Teams links and the e-mail of the class-list lines it claimed, and removes its sessions, tokens, hours of activity, notifications and preferences. GitHub access is revoked first, as a roster removal does; if that fails, nothing is written. Then, in one transaction under a row lock, the guards are checked again and the wipe runs. If that second check refuses (a sign-in or an exam attempt raced it), the account keeps its data but has lost its GitHub repository access, which the student recovers through *Request access*; accepted, the window is milliseconds. Its attempts, answers, gradings, grades, project results and drill data stay under the same id, for the teachers' view over several years. It is not deletion: the audit log (three years), the backups (about four months), GitHub commits and repository names, the scan of a paper copy (which may carry the handwritten name), the class lists as the teacher imported them, the help assistant's conversations (30 days) and the online workspace's own database (handled by hand) still hold the identity, and the operator can re-identify the account until they go. A later sign-in with the same edu-ID creates a new, empty account, through admission (ADR-111).

### Backups

A deleted piece of data stays in the backups until they rotate (`docs/development/deployment.md` §6, ADR-009):

| Copy | Where | Encryption | Kept |
| --- | --- | --- | --- |
| Daily database dump | On the application machine itself | None | 30 days |
| Hetzner's backup of the whole machine | Hetzner | **To be confirmed** | 7 days; that it is enabled: **To be confirmed** |
| Nightly off-site copy of every backup of the machine (borg, append-only) | Hetzner Storage Box, Helsinki | Encrypted before it leaves (`repokey-blake2`); the key is on the application machine and in the administrators' vault | 7 daily, 4 weekly and 3 monthly archives (about three months of archives), pruned by hand from the operator's workstation |
| Online workspace data | Pulled daily onto the application machine, then in the off-site copy | Not described | 14 archives on the application machine |

Through the monthly off-site archives, a deleted piece of data can therefore survive about four months after its deletion (each archive holds the last 30 days of dumps, and archives are kept about three months), up to five months when the copy is pruned once a month; the specification states about four months (N-DATA-03). That retention holds only when someone runs the pruning by hand (`scripts/offsite-backup/prune.sh`, "once a month is enough" in the runbook): the application machine cannot remove an archive, so without pruning the archives accumulate and nothing leaves the off-site copy. The staging copy keeps it until its next refresh.

### Technical logs

The machines keep their logs for a limited period, set in the platform's configuration and applied by the administrator. Each period is an upper bound, never a promise that a line is still there:

| Log | Kept |
| --- | --- |
| The application's technical log, with each request's IP address (application machine), and the database's | About 30 days: the limit is a size meant to hold a month of usual traffic, not a date, so a quiet month keeps lines longer and a busy one shorter; each update of the platform also starts the application's afresh |
| The online workspace's web server access log, with each request's IP address (code machine) | At most 30 days per closed file; the file being written is closed only once full, so on a quiet site its oldest lines can be older |
| Each machine's system journal: the code runner, the online workspace's own log with each request's IP address, the web server's error messages (which name the client's IP address) | At most about 30 days, or less if the journal reaches its size limit |
| Who used administrator rights (`sudo`) and the SSH sign-ins, on each machine | At most about 180 days: longer on purpose, it is the trace of the administrators' actions |

Hetzner's backup of a machine, where it is enabled, holds its disk, logs included, for 7 days: there, each period is up to 7 days longer. The platform's own web server sites write no access log; the web server configuration the machines share with other services is not the platform's, and the administrator checks that it keeps no access log longer.

## Statistics

No statistic is stored: every one is computed, when displayed, from the nominative data.

**Per evaluation.** Mean, grade distribution, success rate of each question, distribution of the answers (`apps/api/src/modules/results/service.ts`), for the course's staff only, assistants included, who read the nominative data anyway: the grade table, each copy, the nominative CSV export and the live grid (ADR-068 §2). No student route returns a class aggregate of an evaluation: a student reads their own feedback, their own grades with no average, and their own cells of the gradebook, with their own mean once the teacher publishes it. No minimum group size is therefore applied (product owner, 2026-10-15, issue [#874](https://github.com/heig-tin-info/heig-quiz/issues/874)), as already settled for the drill's aggregates within a classroom (settled question 28 (l)). One exception is a deliberate switch: a poll's tally reaches every phone once the teacher turns on **Show votes** (ADR-014, addendum of 2026-09-29). While an exercise runs, the teacher may publish its correction (ADR-050): the class view then shows the same aggregates, with no names, and may be projected; for a short-answer question it lists the answers as typed.

**In a small class, a projected aggregate names its students.** The aggregates reach the room only when a teacher projects them: the class debrief (F-RES-03, ADR-033), the live dashboard with names hidden, whose per-question totals and answer columns stay readable under pseudonyms (F-DASH-02, F-DASH-04, F-DASH-07), and an exercise's published correction, which counts the papers handed in so far, so two loads one paper apart show that paper's answers. With two or three students, a distribution or a success rate tells the room who answered what; a short answer shown as typed can identify its author in a class of any size. In a very small class, prefer not to project the debrief or the dashboard, and read a short-answer question's answers before projecting them.

**Per question, in a pool** (ADR-038, ADR-039, ADR-042, ADR-043). Success rate, time spent, discrimination, and the share of each option of a multiple-choice question, over every exam that used the question, all years and classrooms, never an exercise nor a staff member's test (`apps/api/src/modules/stats/`). They are aggregated (N-DATA-06): below ten answers the server sends nothing (`QUESTION_STATS_MIN_N`, `packages/domain/src/stats.ts`); no minimum, maximum or standard deviation is shown; option shares are whole percentages. Anyone who can read the pool sees them. One residual risk is accepted (ADR-038): comparing a question's figures before and after one more answer reveals that answer's points, not whose it is.

**Time in targeted revision, per question in a pool** (ADR-039 §6b). Apart from the exam figures and never added to them: the time of each student's first try at the question in a round of targeted revision (ADR-115), one value per student, over every classroom and year (`apps/api/src/modules/stats/service.ts`, `firstRevisionPassesOf`). Below ten distinct students the server sends nothing (`REVISION_TIME_MIN_STUDENTS`); the median and the middle half only, with no mean. The same readers see it. Its residual risk differs from the exam figures': a classroom's staff see when each of their students last revised and are often readers of the pool, so comparing the figure before and after one student's round lets them tie a change of the median to that student. Without a mean, the exact recovery that always worked is gone, but the median, and sometimes a quartile, can still equal that student's first-try time or bound it between two published values: the staff may sometimes read or bound it. Accepting this risk is an assumption the product owner may change (ADR-039 §6b). A classroom's drill rows and its per-classroom drill views stay with that classroom's staff (settled question 28 (j)); only this anonymous aggregate reaches the pool. The students are told on the **Data and privacy** page.

**Per classroom, the class insights** (ADR-150). For the course's staff only, assistants included: each released exam's and project's distribution, each exercise's take-up, the drill's reach, and whether a student's effort goes with their results. The effort is counted per student: the exercises handed in, the retakes, the practice attempts after the due date and, where the classroom has the drill, the days and reviews of drill; a student who left the drill is left out of the drill figures. The page is nominative, like the gradebook it is computed from, and carries a short code per student so that it can be shown with the names hidden; it ranks nobody. It shows no stated confidence, no time per question, no hours of activity, no integrity journal and no commit, and the page is served to the teacher's own browser session only, never to an API token or a connected assistant (`apps/api/src/modules/insights/`). A connected assistant reads the same figures through a route of its own: the class's figures, without names, and each student's row under its short code only once the course's owner has unlocked that classroom for that assistant (ADR-151). Nothing is stored. No minimum group size applies, as for the per-evaluation figures; in a small class, a figure shown with the names hidden can still point to a student.

**A survey's results** (ADR-153 §16–§18). A closed survey's results are computed when displayed, by one pure rule (`surveyResults`, `packages/domain/src/survey.ts`) that the page, the presentation, the export and the AI analysis all read: nothing under five responses but their count, a question's distribution only from five answers, a free text beside its own question's answer only when five responses gave that answer and the texts without one still hide among five possible authors, an "Other" choice in an exported row only when five responses chose it, and no crossing of two questions. Unlike the evaluations' figures, they are anonymous to the staff too. The residual risk is the one every survey has: in a small class, an unusual combination of answers in a response row, or the wording of a comment, can point at its author.

The drill's view for the teacher is per student, by the product owner's choice (ADR-041 §8). During an evaluation the teacher's dashboard may show a pseudonym (an adjective and an animal) instead of the name, for instance when projected (`packages/domain/src/pseudonym.ts`); it is a display choice, the data stays nominative.

## Security measures

Sign-in and sessions:

- no password of the platform's own: sign-in goes through Switch edu-ID (OIDC with PKCE, `apps/api/src/auth/oidc.ts`);
- the session is a random value of which the server keeps only a hash; the cookie is out of reach of the page's JavaScript, sent over HTTPS only in production, and expires at most 12 hours after the last activity with the reference configuration (`apps/api/src/auth/session.ts`);
- requests that change something are protected against cross-site request forgery (`apps/api/src/auth/plugin.ts`);
- the development sign-in, which lets anyone pick a fictitious identity, stops the server from starting in production, as does a test database (`apps/api/src/config.ts`);
- API tokens and AI-assistant authorisations are stored as hashes only (ADR-022, ADR-023);
- a personal API token reaches what its owner chose at its creation: by default the MCP server's tools only, which never label a grade with a student's name (a classroom's class figures carry no name, its rows and a project's grading come under a short code) and return students' answers only in the open contestations, names masked; the whole API only for a token made for a script, which always expires (ADR-113);
- the content security policy admits only the site's own scripts and images; the one exception is the Microsoft Teams tab, which may fetch Microsoft's list of Teams hosts from `res.cdn.office.net` (`apps/api/src/csp.ts`).

Network and storage:

- traffic between the browser and the server is encrypted (HTTPS with HSTS); so is the traffic to the code machine, which accepts only the application machine (`Caddyfile`, `apps/runner/deploy/Caddyfile`);
- the database is reached only by the application, over a network internal to the machine;
- secrets are in files reserved to the service account, never in the repository or the database; the AI key is stored encrypted (ADR-010, ADR-058);
- the off-site copy is encrypted before it leaves, and the application machine can add archives to it but not remove one (ADR-009);
- SSH by key only, no root sign-in except the code machine's forced deployment commands, `fail2ban` and a provider firewall (the operator's access policy);
- students' code runs in containers with no network, no secret and no access to the machine's files (`apps/runner/README.md`).

The technical logs on the machines are kept for a limited period ([Technical logs](#technical-logs)). Not established from the repository: the encryption of the machines' disks and of Hetzner's backups (**To be confirmed**).

## Students' rights and whom to contact

The platform's **Data and privacy** page (`/privacy`, N-DATA-07) tells students, in French and in English, what this chapter describes, in their words: what is recorded, why, for how long, who sees it, the AI model and the other services, and whom to ask. It is public, the same signed in or not, and linked from the account menu, the signed-out landing page and the command palette's Help group. Its text lives in `apps/web/src/privacy/privacy.md` and `privacy.fr.md`; a change described in this chapter that a student would notice belongs there too.

What the platform lets a student do today:

| Need | In the application |
| --- | --- |
| See their profile | Yes: name, e-mail address, role, last sign-in (**Settings**) |
| See their results and gradings | Yes, once released, as far as the evaluation allows |
| See their attempt journal | No: only the teacher sees it; the student is told, by the evaluation's conditions and a message, that leaving the page and pasting are recorded (ADR-088) |
| See their drill activity as the teacher sees it | No: the student sees their own sessions; their rounds of targeted revision, yes, each with its concept, dates and counts, from which the teacher's totals are made |
| Stop the drill | Yes, per classroom: nothing more is counted; what was recorded stays visible to the teacher and is kept five years |
| Export their data | Partly: **Download my data** (**Settings**) gives, in one JSON file, everything the platform shows them, plus their verified e-mail addresses, hours of activity and last activity (ADR-112). For a survey: an open one's questions with their own answers, a closed one's "sent" or "not sent", never a detached answer. Not what only the teacher sees (the attempt journal, a note on the class list, the edu-ID claims, the audit log) |
| Read, change or erase a survey answer | Yes while the survey is open, on its page; from its close, no one can, the student included, since the answer is no longer linked to them. The student reads this before answering |
| Correct their name or address | Not in the platform: they come from edu-ID and are updated at every sign-in; a mistake in the class list is corrected by the teacher |
| Delete their data | Their profile picture, their Teams link and their GitHub link. Decided on 2026-11-05, not yet delivered: pseudonymize their own account (**Settings**, typed confirmation, ADR-117), their identity leaving and their results staying without their name |

For any request (access, copy, correction or deletion), the student turns first to the course's teacher, who can correct a class list or delete an evaluation. The student's own file (above) holds what they can see; extracting everything the platform holds about a student is possible through no feature of the application: only direct access to the database allows it, so a full access request goes through the teacher or the HEIG-VD's records officer. An account is never deleted; once the action decided on 2026-11-05 is delivered, a student who wants their identity gone pseudonymizes their own account ([Accounts](#accounts)).

The institutional contact for these requests is the HEIG-VD's records officer, whom the platform's administrator answers. The supervisory authority to name: **To be confirmed**.

## Known limits

These points are known; the open ones are tracked in issue [#274](https://github.com/heig-tin-info/heig-quiz/issues/274). None is scheduled unless the issue says otherwise.

Retention and deletion:

- no general retention period and nothing deleted when a student leaves: only the specific periods listed above apply;
- the account lifecycle and the student's own action in **Settings** are decided (2026-11-05, ADR-117) but not yet delivered: until they are, an account's identity, its e-mail addresses and edu-ID information are kept with no time limit;
- accounts are pseudonymized, never anonymized: until the audit log's three years and the backups' four months run out, the operator can re-identify one, and GitHub repository names, paper scans and the teachers' class lists keep the name;
- the lifecycle e-mail may reach nobody (an address that no longer works); the account is pseudonymized a year later all the same;
- a staff account is pseudonymized only when the administrator does it: its identity has no time limit otherwise;
- removing a student from a class list leaves their attempts, answers, grades, drill data and released-grade snapshot in the database;
- the audit log contains names and addresses for three years; its protection against change prevents removing them sooner, and a grade's provenance goes with them;
- the AI call log, the notifications, the kiosk pairings and the online workspace's working directories have no retention period;
- the frozen results of a poll keep what its participants without an account typed, with no time limit: an anonymous poll belongs to no classroom, and no screen deletes it;
- the off-site copy's four to five months hold only if it is pruned by hand; otherwise its archives keep everything.

Surveys:

- while a survey is open its answers are stored with the student's account, and a nightly dump taken then keeps them for the backups' horizon (about four months); whoever reads the database or the backups is outside the promise of anonymity, a residual risk the product owner accepted (ADR-153 §11);
- after the close the answers are kept one row per respondent, so an unusual combination of answers, or a comment's wording, can point at its author in a small class;
- an administrator's session in a student's name sees whether that student sent a survey (ADR-153 §14, amended 2026-12-12);
- a student's saving and sending, like every request, leave a line in the technical log with the survey's identifier in the address, the time and the IP address (never an answer), kept about 30 days and read by the system administrators only;
- the rights of access, correction and erasure of a survey answer end at its close, by construction; the legal wording of the promise is owed to the data protection review (open question 43).

Statistics:

- the per-evaluation statistics apply no minimum group size, by decision (product owner, 2026-10-15, #874): they are staff-only, and the residual risk is what a teacher projects in a small class (see [Statistics](#statistics));
- the pool statistics have a threshold of ten answers, but comparing them before and after one new answer reveals that answer's points; the time in targeted revision (ten students, no mean) has no exact recovery that always works, but a classroom's staff, who see when each student revised, may sometimes read or bound that student's first-try time from the change of the median.

Access and traceability:

- most reads are not traced, neither the teachers' nor the administrator's: only the opening of one student's paper (at most once per person and paper every 15 minutes), the administrator's reading of help-assistant conversations and an AI assistant's reading of unlocked student rows in the class insights are; the reads of a whole class (one question's answers across the class, the grading table, the grade table, the per-question view, the CSV export), the grading history of one answer and the class lists are not, by decision (product owner, 2026-10-15, issue #875);
- direct access to the machines and the database is not traced by the platform;
- the audit log's protection is a database trigger; the application connects as the database's owner role, which could drop it, and emptying the whole table (TRUNCATE) is not covered;
- the student is told that an administrator opened a session in their name only once it has ended, not while it is open, and not at all if they switched that notification off; two sessions open at the same time in the same student's name can each read the other's notification, and, being read only in production, cannot mark it read;
- a personal API token with full API access carries all its owner's rights, students' grades included; every token created before 2026-10-15 has that access, and one made then without expiry keeps it until its owner revokes it (ADR-113).

Informing the student:

- the data export (N-DATA-04, ADR-112) holds what the student can see, not everything the platform holds about them: under a feedback policy that hides answers it holds no answer of theirs for that evaluation, and the attempt journal, the teacher's notes and the edu-ID claims stay out; the **Data and privacy** page sends every other request (a correction, a deletion, a full copy) to the course's teacher, and names no institutional contact;
- the **Data and privacy** page is written by hand from this chapter: nothing checks that the two agree, nor that its durations follow the constants in the code.

AI model:

- no no-retention agreement with Anthropic is recorded, and the help assistant sends students' names and final results unmasked (open question 43);
- masking replaces the names known to the platform; a name written differently, or a third person's name in an answer or a repository, leaves as written;
- once a course's owner unlocks a classroom's class insights for an AI assistant, its rows leave for wherever that assistant's model runs, which the platform cannot check; a row's short code is the same for every assistant, the whole semester and a project's grading, so a provider that receives several reads can build a profile per code over the semester (ADR-151). The wording of the reminder the owner reads before unlocking is owed to the data protection officer.

Hosting:

- nothing is hosted in Switzerland; the application machine is in Germany, the code machine and the off-site copy in Finland;
- the daily database dumps sit unencrypted on the machine they protect;
- the off-site copy's key is on the application machine: whoever takes that machine can also read the data deleted since, up to the archives' retention (ADR-009).

## Working hypotheses

Pending the answers listed in [To be confirmed](#to-be-confirmed), the following hypotheses were formed on 2026-10-13 from public sources. They are hypotheses, not legal advice; a question was sent to the HEIG-VD on the controller, the applicable law and the transfers, answered in part in October 2026 ([Framework and approach](#framework-and-approach)).

**Applicable law and controller.**

- The HEIG-VD's own privacy policy relies on the LPrD, names the HEIG-VD as the controller of its processing and the Vaud data protection authority (APDI) as the supervisory authority; it names no data protection officer ([HEIG-VD, privacy policy](https://heig-vd.ch/politique-de-confidentialite)).
- The LPrD also applies to a private person entrusted with a public task, for that task (art. 3 para. 2 let. e LPrD).
- Hypothesis A (most likely): an evaluation that counts towards a grade is part of the HEIG-VD's public task, so its processing falls under the LPrD, supervised by the APDI. The platform's author operates it in practice, with no formal mandate from the school; that mandate is the gap.
- Hypothesis B: what lies outside official teaching (accounts, free practice, shared pools) falls on the author as a private person, under the federal data protection act (LPD) and the federal commissioner (FDPIC).

**How long a grade can be contested.** Under the Vaud law on universities (LHEV, art. 79 to 82) and the canton's 2026 summary ([État de Vaud, FAQ](https://www.vd.ch/fileadmin/user_upload/themes/formation/Voies_droit_par_les_HE_2026_FAQ.pdf)):

1. a complaint to the school's direction within 10 days of the decision; the direction decides within 20 days;
2. an appeal to the cantonal department (DEF) within 10 days;
3. an appeal to the HES-SO intercantonal appeals commission within 30 days.

An uncontested grade is therefore final within weeks; a pending case can last a year or two. Hypothesis: the data of an evaluation must outlive any pending case, not every evaluation for years.

**Length of studies.** A bachelor of the HES-SO Engineering and Architecture domain lasts at most 12 semesters, six years (regulation of the bachelor programmes of the domain, art. 2).

**Retention of exam copies elsewhere.**

| Institution | Rule |
| --- | --- |
| EPFL, internal directive on examinations (version of 2023) | Bachelor 4 years 6 months, master 3 years 6 months, first year 6 months |
| UNIL, Faculty of Geosciences and Environment, 2026 memo | No automatic archiving; after the 30-day appeal period the teacher may ask for archiving; a five-year period is mentioned |
| HEIG-VD, privacy policy | "For some data, the retention period is for example ten years", exams not specified |
| Vaud archiving act (LArch) | Each authority keeps a retention schedule signed with the cantonal archives |

Hypotheses: if the HEIG-VD falls under the LArch, its retention schedule sets the period for exam documents, and the school's records office, rather than a data protection officer, can say which. About five years after an evaluation is a defensible period (close to the EPFL's, it covers the appeals and most courses of study). Since the platform keeps everything until the teacher deletes it, nothing is lost too early; the opposite risk, keeping without limit, conflicts with the principle of proportionality.

**Transfers outside Switzerland.** Germany and Finland are in the European Union, which Switzerland recognises as offering adequate protection. For the United States, since 15 September 2024 the Swiss-U.S. Data Privacy Framework covers certified companies only: GitHub (Microsoft) and Google are certified; whether Anthropic is must be checked. A Vaud public body may have stricter rules on cloud services. These points come from general knowledge and are to be verified.

## To be confirmed

- Whether a revision of the LPrD is under way, and its effect on this page.
- Where Anthropic, GitHub and Google, United States companies, process the data (no agreement specific to the platform covers these transfers).
- Whether the HEIG-VD is formally the controller and the operator its processor (escalated to the school's Direction), and any declaration to the cantonal authority.
- How the two years the records officer gave for exam copies apply to the platform's attempts and grades, and the register of eliminations (issue [#1027](https://github.com/heig-tin-info/heig-quiz/issues/1027)).
- Whether Hetzner's machine backup is enabled; the encryption of the disks and of those backups.
- Who holds personal accounts with administrator rights on the production machines.
- Whether e-mail and Teams notifications are enabled in production.
- Which claims edu-ID releases for HEIG-VD accounts, the picture included.
- Anthropic's retention of what it receives, and whether a European or local model is required.
