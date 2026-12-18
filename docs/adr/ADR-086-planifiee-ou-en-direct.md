# ADR-086 — Scheduled or Live: who drives the clock, a safety deadline, and a limit cut at the window's end

## Status

Accepted (2026-10-08, issue #555; the product owner settled the issue's four
open questions the same day: an optional safety deadline in Live, the Live
date a calendar hint only, a limit cut at the end of a Scheduled window, the
names Scheduled / Live, « Planifiée / En direct »). No migration.

Amended 2026-10-09 (product owner): §1, the time limit per student is at
most 8 hours (`EVALUATION_DURATION_MAX_MINUTES`, `@quiz/contracts`), down
from the 24 hours the patch accepted.

Amended 2026-10-14 (product owner, #857): the names of §1 — the Scheduled
mode is labelled "Automatic" / « Automatique » on screen
([amendment](#amendment-2026-10-14-the-scheduled-mode-is-labelled-automatic)).

Amended 2026-11-19 (product owner): the live controls may move `closesAt`
to a chosen date as well, later only, on a running evaluation whose attempts
hang off it
([amendment](#amendment-2026-11-19-extend-until-a-date)).

Amended 2026-12-12 (product owner), presentation only: the time fields of
§1 in one Schedule card, an inline calendar, a five-minute step, a computed
"What students get" and a one-click margin
([amendment](#amendment-2026-12-12-the-schedule-card)). §3 is unchanged.

Amended 2026-12-17 (product owner), presentation only, scope §2 of the
2026-12-12 amendment: a project's start and deadline on the new project
page and in a draft's publication block use the same inline calendar; a
published project's deadline keeps `DateField`
([amendment](#amendment-2026-12-17-a-projects-dates-on-the-calendar)).

Amended 2026-12-17b (product owner), presentation only, replacing §5 of the
2026-12-17 amendment: every other date the staff pick (a published
project's deadline, a repository's own, the checkpoints, a group set's
opening, the live "Until a date", a survey's close moved, a contestation
window) is on the same calendar, a live value in a dialog written on Apply;
`DateField` is removed, the journal's `visible_from` stays a native field
([amendment](#amendment-2026-12-17b-the-remaining-dates-on-the-calendar)).

Scope: the time part of the configuration screen of an evaluation and of a
template (step 2, "Format"), the action of the launch step, the
stored `timing` × `lobby` × `opensAt` / `closesAt` / `durationS` they map
to, the attempt deadline (`attemptDeadline`), the readiness and past-time
rules (`missingTimingFields`, `pastTiming`), and the live controls that move
`closesAt` (`extendTime`, `extendUntil`, `resumeEvaluation`).

Amended 2026-10-27 (product owner): the presentation setting is withdrawn
(F-EVAL-08, one question per screen always), so what §1 says a mode change
leaves alone no longer includes it.

Amended by [ADR-092](ADR-092-changer-le-mode-d-une-evaluation.md)
(2026-10-09): the mode is editable until students are let in; a change reapplies
no preset and leaves the clock fields alone (`assertStaysScheduled` holds).
*Amended 2026-12-12: one exception to "reapplies no preset", the retake
rule, which follows the mode (ADR-092, amendment of 2026-12-12).*

Relations: amends F-EVAL-04 (an exam may be closed by the teacher when it
has a safety deadline), F-EVAL-05 (the extra time is added after the cut),
F-EVAL-06 (the waiting room is a Live setting) and F-LIVE-12 (a late
student's limit is cut at the end); the deadlines
it adds are swept by the ticker of [ADR-006](ADR-006-deadline-ticker.md),
whose rule (server clock, `deadline + 3 s`, `410 attempt_closed`) is
unchanged. Replaces the two named presets of the step (docs/spec/08 §8.2,
"Préréglages nommés").

Amended 2026-11-02 by [ADR-122](ADR-122-entrainement-apres-l-echeance.md): the due date of an exercise still closes it — the ticker, the reminders, the results and the release are unchanged — but no longer ends its use: once over, it may stay open to practice attempts, on their own deadline (the time limit per student, never cut at `closes_at`, or eight hours), which count nowhere.

## Context

Step 2 exposed three independent settings: `timing` (Per student / Common
end / I close it), `lobby` (none / automatic / you start) and the dates and
duration, under two preset cards that wrote a handful of them at once. The
labels said the model, not the intent: a newcomer could not tell "Common
end" from "I close it", some combinations were traps (an end set but
ignored, a schedule that skipped the waiting room the teacher believed
set), and the refusals leaked the model ("with a common end, extra time is
counted from the opening time").

Three gaps sat under the labels. `manual` had no deadline at all, so a
teacher-led exercise had no backstop if the teacher forgot to close it, and
an exam could not be teacher-led. A `duration` attempt ignored `closesAt`:
a student who started a minute before the end of a window got the full
duration, and the ticker kept the evaluation running until they finished.
And the launch step's "Schedule…" scheduled a teacher-led evaluation, which
opened its waiting room by itself at a time nobody asked it to.

## Decision

### 1. One question, then one switch

The step asks **who drives the clock?** — **Scheduled** (the platform opens
and closes it between a start and an end; students work without the
teacher; no waiting room) or **Live** (the teacher opens the waiting room,
starts and closes) — then **Time limit per student** (a number of minutes,
at most 8 hours (product owner, 2026-10-09), or none). The mode is never stored: `clockChoiceOf` (`@quiz/domain`) reads
it back from `timing` and `lobby`, and `clockPatch` writes them, so every
evaluation and template saved before keeps working and shows the mode its
settings mean.

| Choice | `timing` | `lobby` | Fields shown |
| --- | --- | --- | --- |
| Scheduled, no limit | `deadline` | `skip` | start, end |
| Scheduled, with limit | `duration` | `skip` | start, end, minutes |
| Live, no limit | `manual` | `manual` | date (a hint), safety deadline |
| Live, with limit | `duration` | `manual` | date (a hint), safety deadline, minutes |

Every choice shows the end (`closesAt`): the ticker closes on it whatever
the timing, so an end the screen hid would still be enforced, and a stored
one is always visible and clearable. Live's waiting room may be `auto`, or
`skip` without a limit, from the advanced options; it is kept when the mode
stays Live. `duration` + `skip` is Scheduled with a limit (the store cannot
tell it from a waiting-room-less Live with a limit, so Live does not offer
that pair). A pair outside the table (`deadline` with a waiting room) reads
as Live without a limit and is rewritten by the next choice. Picking a mode
writes the clock only: the dates stay the teacher's, and the navigation, the
presentation, the shuffles and the feedback keep what the creation preset
(`exam`, `exercise`) or the teacher set — except that the feedback falls back
to `on_release` in the same patch when a waiting room appears (F-EVAL-11,
#78). A limit turned on with no duration stored starts at 45 minutes.

### 2. A safety deadline in Live

`timing: "manual"` and `closesAt` may coexist: the ticker closes such an
evaluation at `closesAt` exactly as it closes a common end. The attempts
hang off it (`attemptDeadline` = `closesAt` + the attempt's own extra time;
no accommodation, nothing nominal being announced), so the autosave gate
refuses a write after `closesAt + 3 s` with `410 attempt_closed`, and a
"+N min" to everybody or a pause moves `closesAt` itself, as in `deadline`
timing (`anchoredOnClosesAt`). An **exam** in `manual` timing needs one —
F-EVAL-04's "an exam must end by itself" — so `missingTimingFields` asks for
`closesAt` instead of refusing the timing (the `timing` missing field is
gone from `TransitionRefusal`). An exercise may omit it. Live with a limit
may carry one too (`duration` with a waiting room and a `closesAt`): it then
cuts the minutes as §3 says.

A past `closesAt` refuses to schedule or open whatever the timing
(`pastTiming`, #178): the ticker closes on it whatever the timing. Before the
start, "+N min" to everybody moves `closesAt` whatever the timing — the way
out of a waiting room whose end went by — and the dashboard says so whatever
the timing.

### 3. A limit is cut at the end

In `duration` timing with a `closesAt`, an attempt's nominal end (start +
duration) is cut at `closesAt`, and the accommodation and the attempt's own
extra time are added after the cut: a student who starts ten minutes before
the end has ten minutes, plus their roster extra time (F-EVAL-05), which
carries them past `closesAt` exactly as in `deadline` timing. A pause the
student sat through is part of their extra time and pushes their end; a
pause before they started does not, since they had not begun. While the
evaluation runs, "+N min" to everybody goes to each attempt and does not
move `closesAt` (the end of a Scheduled window stays where it was
announced); before the start, it moves `closesAt` instead and carries the
minutes alone, never both, so a student cut at the end is not given them
twice. Before this record the end did not cut the attempt (the ticker waited
for the last attempt's own deadline): an existing `duration` evaluation with
a `closesAt` is now cut there, and an attempt reopened after the deploy has
its deadline recomputed under this rule.

### 4. The Live date is a hint; Scheduled is what schedules

In Live, `opensAt` places the evaluation in the calendar and nothing more:
the launch step offers no Schedule, and the teacher opens the waiting room.
Opening a waiting room at that time by itself is a later follow-up. In
Scheduled, while the start is still to come, **Schedule** is the launch
step's one action (the date is the timing step's, so no dialog asks for it
again) and **Open now** the secondary one; once the start has passed, the
action is **Open**. An evaluation already `scheduled` with a waiting room,
from before this record, keeps opening it at `opensAt`, and **Back to
draft** still unschedules it.

## Consequences

- One question a newcomer can answer, and fewer traps: every mode shows the
  end the server enforces, and only the fields its mode means.
- A teacher-led exam is possible, with an end the server enforces; a
  teacher-led exercise gets an optional backstop.
- Cutting the limit at the end changes the deadline of existing `duration`
  evaluations that carry a `closesAt` and were sat late in their window;
  the student is told, the conditions listing the closing instant beside the
  duration (`imposedConditions`).
- The presets' pedagogic side effects (shuffling and continuous layout for
  homework, immediate feedback) are no longer one click on step 2; the
  creation preset still sets them.
- The rule is read in one place on both sides: `clockMode.ts` and
  `deadline.ts` in `@quiz/domain`, unit-tested row by row and round trip.


## Alternatives considered

- **Store the mode** as a new column or setting. Rejected: it would duplicate
  what `timing` and `lobby` already say and need a migration of every row.
- **Keep the presets beside the mode.** Rejected: two cards that write the
  clock next to two cards that choose it is the confusion the issue is
  about.
- **Let a late student finish their duration past the window.** Rejected
  by the product owner: the window is the promise a Scheduled evaluation
  makes, and the ticker would keep it open for one student.
- **Auto-open a Live waiting room at its date.** Deferred: the date stays a
  hint until a teacher asks for it.

## Amendment 2026-10-14: the Scheduled mode is labelled "Automatic"

Decided by the product owner on 2026-10-14, after #857: a teacher who chose
« Planifiée » and set the dates read the exercise as planned, while it was
a draft that opens only once **Schedule** moves it to `scheduled` (§4).
One word named the mode, the state and the action.

1. **The mode's label names who drives the clock**, not the act: "Automatic"
   / « Automatique », beside "Live" / « En direct ». The state `scheduled`
   ("scheduled" / « planifiée ») and the launch action **Schedule** /
   « Planifier » keep their words.
2. **Its description no longer states the opening as a fact**: "Opens and
   closes by itself between its dates, once scheduled in Launch; students
   work without you." / « S'ouvre et se ferme d'elle-même entre ses dates,
   une fois planifiée dans Démarrage ; les étudiants travaillent sans
   vous. »
3. **Only the words change.** The internal value stays `scheduled`
   (`ClockMode`, `clockChoiceOf`), as do the i18n keys, the contracts and
   the stored settings; the identifiers and this record's prose keep
   "Scheduled" for the mode.

## Amendment 2026-11-19: extend until a date

Decided by the product owner on 2026-11-19: once an evaluation runs, its
timing is locked (F-EVAL-03, #86), and "+1 / +5 / +10 min" was the only way
to push the end of an exercise series by days. The Extend menu of the live
dashboard offers **Until a date…** / « Jusqu'à une date… » as well
(F-LIVE-11).

1. **Where.** `running` only: not paused (a pause has its own shift), not
   in the waiting room, and never on a `closed` or `released` evaluation
   (`409 evaluation_finished`): no extension reopens. Only where the
   attempts hang off `closesAt` (`anchoredOnClosesAt`, §2): `deadline`
   timing, or `manual` with a safety deadline, and `closesAt` set. One rule,
   `@quiz/domain#extendUntilRefusal`, hides the item and refuses the
   request (`409 extend_until_refused`, with its `reason`).
2. **`duration` timing is a known limit.** Each attempt there ends at its
   own start plus the limit, cut at `closesAt` (§3); moving the end to a
   date would need every attempt's deadline recomputed. Not offered.
3. **Later only, within a horizon, for the whole class.** The date must be
   strictly later than the current end and than now, else
   `422 until_not_later`, and at most 366 days after the later of the two
   (`EXTEND_UNTIL_HORIZON_DAYS`), else `422 until_too_far`: a typo of a
   century never reaches the stored shift. One rule, `untilRefusal`, for the
   field and the request. There is no date for one attempt.
4. **The target is absolute, computed at the commit.** In one transaction,
   the evaluation's row is locked, the rule and the target are checked on
   it, `closes_at` is moved by the distance from the locked end to exactly
   the date, and the `in_progress` attempts move by that same distance
   (`moveClosesAtTo`): a "+5 min" landing between the request and the write
   cannot make it overshoot, and the end never moves without the attempts.
5. **The accommodation base is unchanged.** The distance is added to
   `closes_at_shift_s`, as for "+N min", so the announced window (decision
   D8, #253) does not grow.
6. **No notification.** A moved end does not resend the deadline reminder
   (F-NOTIF-06); the connected screens read the new end from the usual
   frames (`stateChanged`, `deadlineChanged`). Audited as
   `evaluation.extend` with `{ until, previousClosesAt, seconds, scope,
   updated }`; each attempt's journal gets `time_added` with `{ seconds,
   until }` (`{ seconds, minutes }` for the minutes).

## Amendment 2026-12-12: the Schedule card

Decided by the product owner on 2026-12-12, on an approved mock: the
teacher set the dates in a popover, the minutes in another row, and had to
work out alone what a window shorter than the limit, or an accommodation,
would do to the class. Presentation only: the stored fields, the rule of
§3 and the API are unchanged.

1. **One card.** Under the two mode cards, the fields of §1 — the two ends
   and the time limit per student — sit in one card, Schedule /
   « Planification », the same in Automatic and in Live. The limit is a
   switch inside it; its minutes show only while it is on, a free number
   written when the field is left, as before. The template editor has no
   dates: its card holds the limit alone.
2. **An inline calendar.** One month grid, always shown, with the two ends
   beside it: « Ouverture » / « Fermeture » in Automatic, « Prévue le » (a
   hint: the teacher opens it) / « Fermeture au plus tard » in Live, the
   second optional there and removable, required for an exam without a
   limit as before (`missingTimingFields`). Clicking an end hands the
   calendar to it; the days between the two ends are tinted; a first day
   past the last drags the last one along. Each click, time chosen or
   one-click margin is a whole value, written at once when the period it
   makes may be written (Automatic: both ends, the closing after the
   opening; Live: anything but a reversed pair); otherwise nothing is sent
   and the card says what is missing or reversed. A refused write puts the
   stored values back (#254). The project pages keep the popover-less
   `DateField` with free minutes. *(Amended 2026-12-17: only a published
   project's deadline does; see
   [the amendment](#amendment-2026-12-17-a-projects-dates-on-the-calendar).
   Amended 2026-12-17b: none does any more; see
   [the amendment](#amendment-2026-12-17b-the-remaining-dates-on-the-calendar).)*
3. **A five-minute step, on screen only.** A time is picked as an hour and
   a minute among 00 to 55. The server accepts any minute, as before: a
   stored time off the step (old rows, 23:59, the live controls, the MCP)
   is shown exactly, offered as one more option, and changed only when the
   teacher changes that end. A freshly picked last day, and the card's
   "End of week", give 23:55; a first day keeps 08:00.
4. **What students get.** A block under the ends, computed by one pure
   rule, `schedulePreview` (`@quiz/domain`), from `attemptDeadline` and
   `bonusSeconds` themselves: with a limit, hypothetical starts (at the
   opening, or Live's planned time; then, when there is a closing, the last
   start that keeps the whole limit and two minutes later), each but the
   last full start with its twin for the classroom's largest accommodation
   (`accommodationsOf`: the students concerned, staff seats never, a partial
   exam's audience only), as proportional bars while the window is at most
   eight limits long. A Live limit with a closing at the latest is said to
   be cut by it, as in Automatic; "latecomers included" only without one.
   Without a limit, Automatic says everyone works until the closing and an
   accommodation is a share of the announced window (D8); Live without a
   limit says an accommodation gives no extra time (`bonusSeconds` is 0).
   The block, and the warning below, are a planning aid shown only while
   the configuration is editable (`EvaluationDetail.editable`). On a
   running, paused, closed or attempt-locked evaluation the card shows the
   stored values, disabled, and no preview: the live dashboard is the truth
   there. While it is editable, the live "+N min" of a scheduled or lobby
   evaluation (`extendClosesAt` with `fromNow`) may already have moved the
   end: the staff detail carries the stored shift
   (`EvaluationDetail.closesAtShiftS`, never in a student payload) and the
   rule takes it, so an accommodation is counted on the announced window
   (D8, #253) and the window the note prints is that one. A draft whose
   ends differ from the stored ones is read with a shift of 0, the write
   that carries them resetting it on the server.
5. **The one-click margin.** When a limit, both ends and a window no
   longer than the limit coincide, a warning offers to close at the
   opening + the limit + 5 minutes, rounded up to the next multiple of 5
   minutes (`marginClosesAt`). There is no option for lateness not to cut
   the limit: §3 stands.

## Amendment 2026-12-17: a project's dates on the calendar

Decided by the product owner on 2026-12-17: the new project page asked for
its dates in a `datetime-local` field, unlike the evaluations' and the
surveys' Schedule card. Presentation only: the stored fields, the API and
the project's lifecycle (ADR-127) are unchanged. Scope: §2 of the
2026-12-12 amendment, its last sentence.

1. **The same calendar.** A scheduled publication's start and deadline,
   on the new project page and in a draft's (or a scheduled project's)
   publication block, are a period on the inline calendar (`PeriodField`).
   A manual publication's deadline by date, one instant with no window
   around it, is `InstantField`: the same month grid and the same end row,
   one end, which every click sets. A deadline counted in days is
   unchanged.
2. **The same step and defaults.** A first day gets 08:00, a freshly
   picked deadline day and "End of week" 23:55; a stored 23:59 is shown
   as it is (§3 of the 2026-12-12 amendment).
3. **What is refused before sending.** A deadline already past is said
   under it and not sent, in the words of the server's `deadline_past`;
   so is a scheduled pair whose deadline does not come after its start. A
   past start is not: a creation or a draft may hold one (ADR-127 §10),
   the server judges a scheduled project's.
4. **Written at once in a draft.** Each click of the draft's block is
   written at once, the pair whole (`draftPatch`), as the Schedule card's;
   a refused write puts the stored values back and says why under the
   field it concerns (#254), or leaves it to the page's message when that
   field is no longer shown.
5. **Out of scope.** A published project's deadline (its Summary, a
   repository's own deadline), the checkpoints and the group sets keep
   `DateField`. *(Replaced by
   [the amendment 2026-12-17b](#amendment-2026-12-17b-the-remaining-dates-on-the-calendar).)*

## Amendment 2026-12-17b: the remaining dates on the calendar

Decided by the product owner on 2026-12-17, the same day as the amendment
above, whose §5 it replaces: the dates left out of it, and the shared
one-instant dialog, were still `datetime-local` fields, so a teacher met two
ways of picking a date. Presentation only: the stored fields, the routes,
their refusals and the rules that compute a date (`contestationClosesAt`,
a checkpoint's J−n) are unchanged, and a computed instant is shown as it
is.

1. **A live value is never written on a click.** A published project's
   deadline (the Summary's tile) and a repository's own deadline (its
   page's rail) are live: the locks, the collection and the eve reminder
   hang on them, so an intermediate click on the grid could lock the
   repositories. They are shown as a date with **Change** beside it, which
   opens a dialog holding `InstantField`; nothing is written before its
   **Apply**. The reopen confirmation of a passed deadline moved later
   (`isReopen`, `reopenedRepos`) comes after Apply, as it came after the
   field before; declined, the dialog stays open on the chosen date. Apply
   waits for a value other than the one the dialog opened on (a repository
   without its own deadline opens on the project's, which a click must not
   pin), refuses a date gone by in the words of `deadline_past`, and a
   deadline already passed says so as the dialog opens. The dialog shows
   every refusal of its write; Follow the project's (a repository's own
   deadline removed) is unchanged, its refusal a toast. No popover: the
   dialog is the existing one-instant dialog (§2), in one component for
   both (`DeadlineChange`).
2. **The one-instant dialog on the calendar.** `InstantDialog`, the live
   "Until a date" (amendment 2026-11-19), a survey's close moved (ADR-153)
   and a contestation window's end (ADR-139), holds `InstantField` instead
   of a `datetime-local` field, with the same contract: it opens on
   `initial` (a minute off the step, 14:37, is shown as one more option),
   keeps its submit off while `refusal` words the chosen instant, and says
   it under the field once it changed. Its `min` and `max` are removed: no
   day of the grid is disabled, and a bound is the caller's `refusal`, in
   words (the live end's and the contestation window's already refused
   both; a survey's close keeps only its own "in the future", the 366 days
   having been an attribute of the field, never a rule of the server). The
   dialog is 760 px wide
   (`FormDialog`'s `wide`), so the month sits beside its time as on a page;
   on a phone they stack.
3. **Checkpoints and group sets.** A dated checkpoint and a group set's
   opening, already in a `FormDialog`, put `InstantField` in it directly. A
   day gone by is not disabled either: it is said under the field and not
   sent (`due_past`'s words for a checkpoint, the opening's own for a group
   set); the server judges the rest (`due_after_deadline`).
4. **23:55 for every default the screen makes.** "End of week", a week
   from now (a group set's opening) and a freshly picked day give 23:55,
   on the five-minute step (`PERIOD_END_MINUTE`); 23:59 is no longer a
   default anywhere.
5. **What stays native.** A journal page's `visible_from` keeps its
   `datetime-local` field: it is front-matter text that keeps its offset,
   may hold something other than a date (it then falls back to a text
   field), and decides what students see; the calendar would rewrite it.
6. **`DateField` removed.** Its reason (#178: a `datetime-local` reports a
   complete value at each keystroke of the year, each one a past time the
   server refuses) no longer applies: the calendar has no half-typed state,
   every pick is a whole value (`ui/period.tsx`), and a live value waits for
   Apply.
