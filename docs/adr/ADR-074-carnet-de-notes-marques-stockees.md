# ADR-074 — Gradebook: stored marks beside derived absence

## Status

Accepted (2026-10-05; the rules of D06 settled on 2026-10-01 by the product
owner, the stored marks, the two sources of an absence and the override rule
on 2026-10-05 by the product owner and the orchestrator of the merge).
Implemented by merge task M5-03a (`apps/api/src/modules/gradebook/`, domain
rules in `packages/domain/src/gradebook.ts`, migration `0075_gradebook`); the
CSV export is M5-03b and the screens M5-04.
Amended 2026-11-30 by [ADR-152](ADR-152-public-partiel-d-un-examen.md) (product owner): §1, a fifth state of a cell, **not concerned** — a student outside the partial audience of a column's evaluation: no grade, no mark, no derived absence, in no mean, greyed for the staff, empty in the CSV, the column never listed to them; and the amendment of 2026-10-29, point 3: a make-up is its own evaluation and column, its score is never copied over the source's `excused` mark.

Scope: F-GBOOK-01..06 (F-GBOOK-01 amended the same day), the `gradebook`
module, and the gradebook entries of the `ActivityKind` registry.

Amended 2026-10-08 (product owner, #545): the unit of a column's weight
(§6, §7) and the class means; see *Amendment of 2026-10-08* at the end of
the Decision.

Relations: completes D06 (`docs/merge/08-decisions.md`) and spec 06 no. 48
(`docs/spec/history/settled-questions.md`, "how a teacher marks an absence by
hand", settled here); reads the releases of
[ADR-012](ADR-012-gel-note-deux-temps.md) (evaluations: `released_grades`;
projects: the frozen score and its release, F-PROJ-14) without changing
them; the student exit follows F-RES-04 and spec 05 §5.7.

Amended 2026-10-09: the consequence on the student's global Grades page records M5-04's decision instead of deferring to it.

Amended 2026-10-10 (security audit L1, following [ADR-068](ADR-068-roles-de-l-equipe-du-cours.md) §3 of the same day): §9 only — a mark over a derived absence of a released column is an owner's act.

Amended 2026-10-13 (product owner, #803): §7's student exit only — a column's `counts` flag (the boolean alone) reaches the student before the mean is published; the weight still does not. See *Amendment of 2026-10-13* at the end of the Decision.

Amended 2026-10-14 (product owner): an archived project has no column, for the staff and the students; see *Amendment of 2026-10-14* at the end of the Decision.

Amended 2026-10-29 (product owner, #969): a third stored mark, `excused`, which takes a cell out of every mean; the results page reads it and sets it. See *Amendment of 2026-10-29* at the end of the Decision.

Amended 2026-11-16 by [ADR-131](ADR-131-composantes-de-la-moyenne.md) (product owner): §6, §7, §9 and the amendments of 2026-10-08 and 2026-10-13 — a course's components of the mean make the mean two-level; once the course has one, a counted column in no component counts in no mean, in every classroom; a student reads the name of each counting column's component always, its weight and means with the published mean only; the CSV gains the components; an archived gradebook's read-only covers the classroom's own writes, not the course's components. §6 too (ADR-131 §13): a column's settings are read and written from the activity's draft on, stored and inert until the column appears; a duplicate carries them.

## Context

D06 made the gradebook one table per classroom: a column per evaluation or
project, a weight per column, a mean to the tenth, no ranking, the mean shown
to students only if the teacher publishes it. Two gaps remained.

1. The school's grade tool writes `a1.0` for an absent student: 1.0, counted,
   marked as an absence. Quiz already gives a student who never took a
   released evaluation the scale minimum (F-RES-02), but nothing says that
   cell is an absence, and a teacher has no way to mark one by hand (an
   exercise nobody opened is not an absence; a student excused from an exam
   is not either).
2. A student who never accepted a project has no repository, so no row holds
   a score for them. M3-01 deferred it: "never accepted: an empty cell that
   does not count, until a teacher sets a score" (F-GBOOK-01, no. 48).

## Decision

1. **A cell is a grade, an absence or empty.** An absence is 1.0 shown with a
   sigil and a colour of its own (never colour alone, N-A11Y-03), which
   counts as 1.0 in the mean. An empty cell has no grade and is left out of
   the mean. The rules are pure, in `@quiz/domain` (`gradebook.ts`).

2. **Two sources of an absence, both shown with the sigil.**
   - *Derived, computed, never stored*: a **released exam** the student did
     not take (no attempt, or none handed in). A released **exercise** not
     taken is an **empty** cell, not an absence.
   - *Stored*: a staff **mark** `absent`.

3. **Stored marks** (`gradebook_marks`: classroom, column, roster line, `kind`
   `absent` | `score`, points and maximum for a score, an optional staff-only
   comment, who and when; unique per column and student). Staff only, on a
   claimed student seat. A `score` converts with the activity's own scale (an
   evaluation's, a project's): it is also **the teacher's score for a student
   who never accepted a project**, which fills the gap of M3-01. Leaving the
   roster deletes the student's marks with their line.

4. **A mark wins over anything beneath it.** A teacher may replace a real
   grade (a regrade by hand, an excused absence), but deliberately: putting a
   mark where a real grade lies is `409 grade_exists` unless the request says
   `override: true`; replacing a mark already there needs no new override;
   clearing one is explicit (`DELETE`) and gives the cell back to the
   activity. Every set and clear is audited with its **before and after**
   (`gradebook.mark_set`, `gradebook.mark_cleared`).

5. **Marks reach a student only once the column is released** (the evaluation
   released, the project released) and, for an evaluation, only where the
   feedback policy does not withhold its grade: under the policy `none` the
   student reads no grade, a mark included. Before the release, a mark is
   staff-only and out of the mean. A student never reads a mark's comment or
   points, nor any source.

6. **Columns.** A column exists per exam, exercise and graded project that is
   no draft; a poll never has one. Exams and projects **count** by default,
   exercises are **opt-in**, per column (the `counts` flag: the teacher
   includes the exercises they choose, not all of them at once). A column's
   **weight** is 0 to 10 at the tenth, 1 by default (*amended 2026-10-08:
   a whole percentage 0 to 100, 100 % by default, below*). A stored column row
   (`gradebook_columns`, exactly one of `evaluation_id` / `project_id`) is
   made by the first write that names it; an activity without one has the
   defaults. `position` lets the teacher order columns; the default order is
   the activity's date.

7. **The mean** is the weighted mean of the **released** columns that count
   and in which the student has a grade (an absence is a 1.0), computed from
   the **displayed, tenth-rounded cell grades** in integer tenths (so a half
   tenth rounds up exactly), rounded to the tenth. No ranking. It is shown to
   students only if the teacher **publishes it** (`gradebook_settings`, off by
   default): until then the key is absent from the student's JSON, not null.
   A student's mean is computed from what they are shown: a grade withheld or
   merely indicative is not in it.

8. **The gradebook reads, it never grades.** The activity kinds answer through
   `ActivityKind.gradebookEntries` and `studentGradebookEntries`: an
   evaluation's cells are the results (`resultsView`, a student's the rows of
   their Grades page, `studentGrades`, under F-RES-04); a project's the live
   final score of the staff's page (`repoScores` through `releasableScore`,
   graded by `scoreGrade`, with its source and whether it changed after the
   release), a student's the release's snapshot. `gradebook` imports neither
   `results` nor `project`. A column follows its activity (F-GBOOK-03).

9. **Access.** The staff table loads the classroom through `staffAccess` (404
   for anyone else); the student's cells through `readableClassroom` with the
   student payload forced (a teacher in the student view and an impersonation
   get the student shape, empty for a staff seat; a `seb` or `kiosk` session
   gets nothing). Settings and marks are open to every member of the staff,
   an assistant included (ADR-068: a classroom's settings), with one
   exception (orchestrator, 2026-10-05, following the owner-only release and
   correction publication of ADR-068 §3): publishing, **changing or clearing a mark over a real grade on a
   released column** (a published correction; `override: true`) is an
   **owner's** act, `403 owner_required` for an assistant. So is setting, changing or
   clearing a mark over a **derived absence** of a released column (amended 2026-10-10,
   security audit L1: the a1.0 the release published is a released grade, though
   `hasGrade` stays false so the owner's mark there asks no override and F-GBOOK-01 is
   unchanged). Marks on a column not released, and a mark over an empty cell, stay open
   to every member; what makes a grade
   final stays the activity's own release. An **archived** classroom's
   gradebook is read-only (`409 classroom_archived`). The settings are audited
   (`gradebook.column_updated`, `gradebook.mean_published`,
   `gradebook.mean_unpublished`).

### Amendment of 2026-10-08 (product owner, #545)

Scope: the weight of §6 and the mean of §7; the staff's table and its CSV
gain the class means. Everything else stands.

1. **A weight is a whole percentage, 0 to 100, 100 % by default**
   (`gradebook_columns.weight` `integer`, check 0..100, default 100;
   `GradebookWeight` in `@quiz/contracts` on both sides). It is read
   more easily than a coefficient, and it is shown in the column's header
   ("Exam · 40 %").
2. **Weights are relative, not a budget.** They need not sum to 100: a
   student's mean is Σ(wᵢ·gᵢ) / Σ(wᵢ) over the released columns that count
   and in which they have a grade, as §7 says, in integers (percent ×
   tenths) so the half tenth still rounds up exactly. Ten quizzes at 10 %
   and an exam at 100 % make the exam half of the mean. A column with no
   grade for the student is skipped and the others renormalised (F-GBOOK-02
   as written, not a 0); 0 % keeps the column in view and out of the mean;
   all weights at 0 % give no mean.
3. **Class means, staff only.** A released column's class mean is the plain
   mean of the grades its cells count as — an absence (derived or marked)
   as 1.0, exactly as a student's mean counts it; an empty cell left out —,
   null before the release. The class's overall mean is the plain mean of
   the students' means, a student without one left out. Both are computed
   on read (`classMean`, `@quiz/domain`), never stored, never in a student
   payload. The CSV gains a `weight` line under its header and a last
   `class_mean` line (F-GBOOK-04).
4. **The student's view is unchanged**: the mean only when published, and
   with it each column's weight (now in percent) and counted flag, as §7
   and F-GBOOK-05 had it (*amended 2026-10-13: the counted flag reaches the
   student always, the weight still with the mean only; below*).
5. **Migration** (`0089_gradebook_weight_percent`). A coefficient 2 next to
   1s meant double weight; ×100 would give 200, outside the new range. So
   each classroom is **normalised to its largest weight**: the weights are
   taken in tenths (exact), divided by the classroom's largest — never less
   than the old default 1 — and multiplied by 100, rounded to the whole
   percent. A classroom whose weights never exceeded 1 is thus ×100 exactly;
   one with a 2 beside 1s becomes 100 % beside 50 %. In such a classroom an
   activity without a stored column weighed the old default 1, which the
   new default would turn into 100 %: the migration stores those columns
   (the activities of `gradebookEntries`: exams and exercises that are no
   draft, graded projects that are no draft, with their kind's `counts`) at
   1 first, so the normalisation reaches them. Relative weights are kept
   within each classroom; only rounding to the whole percent can move a
   mean, slightly. In a classroom normalised from a largest weight above 1,
   an activity created later (or still a draft at migration time) gets the
   new default 100 %, that is the classroom's top weight, not the old
   default's normalised share. (Production held no stored column on the
   day.)
6. The weight change stays audited as `gradebook.column_updated`, its
   before and after now in percent. Duplicating a classroom copies no
   gradebook column (none did before), so no weight either.

### Amendment of 2026-10-13 (product owner, Yves Chevallier, #803)

Scope: what the student's exit carries of a column's settings (§7 and
point 4 of the amendment of 2026-10-08). Everything else stands.

1. **Whether a column counts reaches the student always.** The student's
   cells (`GradebookStudentColumn.counts`) and every row of the global
   Grades page (`EvaluationGradeRow.counts`, `ProjectGradeRow.counts`) carry
   the column's **effective** `counts`: the stored column's flag when a row
   exists, otherwise the kind's default of §6 (`countsByDefault`: an exam
   and a project count, an exercise does not). The boolean alone, before
   the mean is published too.
2. **The weight stays withheld** until the teacher publishes the mean, as
   before; the class means stay staff-only.
3. **Why.** A student read every exercise's released grade beside the
   exams', in the same red under 4, and took practice for a verdict. The
   two pages now draw what counts ("Count toward your average") apart from
   what does not ("Indicative"), whose grades are in the ink (F-ORG-14,
   F-RES-04, F-GBOOK-05); the groups are named by the flag, never by a kind,
   since an exam the teacher leaves out is indicative too. Grouping by the evaluation's mode would
   have been simpler but wrong for an exercise the teacher includes in the
   mean, which is not indicative; grouping by the flag tells the student
   what the teacher decided, which is the student's to know (it says how
   they are graded), while the weight — the share of each column in a mean
   the teacher has not chosen to show — stays the teacher's until then.

### Amendment of 2026-10-14 (product owner, Yves Chevallier)

Scope: which projects have a column (§6). Everything else stands.

1. **An archived project has no column**, in the staff's table, the CSV,
   the class means and the student's cells alike, released or not; a mark
   on it is a 404 like any column the table does not name. One filter, in
   `gradebookProjects`, which every reader goes through.
2. **Nothing stored is touched**: its `gradebook_columns` row and its
   marks stay, and come back unchanged when the project is restored.
3. **Why.** A project archived minutes after its creation, never graded,
   sat as an empty column beside the real one. Archiving already takes a
   project out of every list (F-PROJ-16), and the gradebook is one. Hiding
   only the empty ones was considered and declined: one rule, the list's.
   The cost is that archiving a released project silently changes the
   students' means, so the archive confirmation says so, as a dangerous
   action (F-PROJ-16).

### Amendment of 2026-10-29 (product owner, Yves Chevallier, #969)

Scope: what a cell is (§1), the kinds of a stored mark (§3), what reaches
a student (§5), the mean (§7) and the class means (amendment of 2026-10-08,
point 3), the CSV (F-GBOOK-04), and the results page of an evaluation
(F-RES-01, F-RES-02), which now reads one kind of mark. Everything else
stands, the override rule (§4) and the owner's role (§9) included.

1. **A third mark kind, `excused`** (`GRADEBOOK_MARK_KINDS`; no points,
   like `absent`; migration `0124_gradebook_mark_excused` widens the shape
   check). In the school's tool an unjustified absence is `1.0` and counts,
   a justified one is written `a1.0` and does not; here `absent` stays the
   first (1.0, counts) and `excused` is the second. The word, not the
   school's sigil, since Quiz already uses `a1.0` for the counted absence.
2. **An excused cell counts in no mean**: not the student's, not the
   column's class mean — like an empty cell, but named. The staff's cell
   shows a short boxed `-` whose accessible name and tooltip say "Excused"
   (N-A11Y-03); an empty cell keeps its faint em dash.
3. **Setting it** follows the marks' rules unchanged: over a real grade
   (a student sick during the exam) it needs `override: true`, and on a
   released column the owner's role (§9); it may be set before the release;
   clearing it is explicit; every set and clear is audited with before and
   after (`gradebook.mark_set`, `gradebook.mark_cleared`). A later mark
   replaces it like any mark, without an override. *Amended 2026-11-30
   ([ADR-152](ADR-152-public-partiel-d-un-examen.md)): a make-up is its own evaluation and column, sat by its partial
   audience; its score is never copied over this mark.*
4. **The results page reads it by join** (`gradebook_marks` stays the
   gradebook's, which alone writes it). An excused row stays listed and
   badged, with its staff-only comment; it is left out of the grade
   statistics and the histogram (`inStatistics`, `@quiz/domain`, the one
   rule the web's filter by histogram bar shares), its grade is an empty
   cell in the CSV. The per-item success rates and the question statistics
   (ADR-038) keep the attempt: only the grade statistics exclude it. A row's
   menu sets it, with an optional comment, through the gradebook's own
   route; the gradebook's cell menu sets it too.
5. **The student reads "Excused"** once the column is released, whatever the
   feedback policy (no grade lies behind it to withhold): the Grades page's
   row has the status `excused` and no score, the classroom's Grades tab the
   cell `excused`; on both it sits with what does not count (its `counts` is false), since it counts in no mean. Never the comment; before the release, nothing (§5).
   The attempt's own pages are unchanged, as for any mark: its feedback
   page, the home card and a `results_updated` notice still show the grade
   the attempt earned, since the mark changes what counts, not what was
   done.
6. **The CSV** writes an excused cell empty, in the gradebook's file and in
   the results' grade column; the school's tool has no code for it.

## Consequences

- A teacher can express "absent", "excused" and "graded by hand" without
  editing the activity, and the audit says who changed what.
- The student exit is one more place where unreleased values must never
  appear: a test searches every student response (student, teacher in the
  student view, impersonation) for an unreleased grade, a mark's comment and
  another student's data.
- Two stored kinds of column settings: a column nobody touched has no row.
- The student's global Grades page (`/grades`) keeps its own rows
  (`StudentGrades`, `GET /app/api/student/results`): M5-04 decided not to
  move it onto the gradebook, whose cells carry no status, feedback link nor
  pending count (D06 note of 2026-10-01; card M5-04, "As delivered").

## Alternatives considered

- **Store the derived absence as a row at release.** Rejected: a row per
  student per exam would go stale when a student is excused, a retake lands
  or a regrade changes who took the exam; a computed cell cannot disagree
  with the results.
- **A classroom-wide switch for counting exercises.** Rejected: a teacher
  counts the exercises they grade, not all of them; the per-column flag
  carries the same default with finer control.
- **Mark only on empty cells.** Rejected: an excused absence or a regrade
  replaces a real grade; the explicit `override` keeps that deliberate.
- **Show the mean to students whenever one exists.** Rejected by D06: the
  teacher publishes it, off by default.
