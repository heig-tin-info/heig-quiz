# Grading and results

Closing an evaluation starts the grading. Most of it is automatic; your part is to validate what the machine proposes, adjust the cases it cannot judge, then publish. This page follows that order: what happens at the close, the grading panel, the results page, publishing.

## What happens at the close

The moment an evaluation is closed, by you or by the server at the last deadline, every answer of a deterministic type is graded: multiple choice, short answer and fill in the blanks are scored on the spot and come back already validated. Code answers are sent to the runner, which compiles and runs each one against the question's test cases in an isolated container; their gradings come back as validated too once the runner has spoken. Code-to-picture and circuit answers go to the runner too, to draw the picture or simulate the schematic. A categorize question is scored on the spot, and so is a blocks question: its program runs on every warehouse on the server, by the same interpreter the player uses, and needs no runner. An essay or a diagram is proposed a grade by the platform's language model when one is configured, else it waits for you as a proposal of 0 points (an empty one, or a diagram's starter handed back untouched, is a validated zero); see [Essays, diagrams and AI proposals](#essays-diagrams-and-ai-proposals). A missing answer is worth 0 and the entry says so (**No answer**, graded zero).

While some answers of the question you are on have not been graded — still at the runner, or left by a grader that could not decide — a banner above the table counts them and offers **Run grading**, which starts the pass again on that question. The command palette runs it on the whole evaluation.

## The grading panel

<figure markdown="span">
  ![The grading table of a multiple-choice question](../assets/screenshots/grading-light.png#only-light)
  ![The grading table of a multiple-choice question](../assets/screenshots/grading-dark.png#only-dark)
  <figcaption>One question at a time: the expected answer on top, then every student's answer as a row.</figcaption>
</figure>

Open it from the classroom row of a closed evaluation, from **Go to grading** on the dashboard, or from the **Grading panel** button on the results page. The subtitle states the job: **Validate the proposals, adjust what needs it, then publish.**

### One question at a time

You grade question by question: one item across the whole class. Grading twenty answers to the same question in a row is how you stay consistent, and it is the order in which an odd answer key becomes obvious. To look at one student's whole paper, open the results page.

The card at the top says which question you are on, **Question 1 of 9**, with its type, its points, its internal name and how many answers are still **to validate** (or **All validated**). **Question 1 of 9** opens the list of every question with what each one still asks for; the chevrons at the card's edges move to the previous or next question. Under it, a stepper shows every question of the evaluation: a filled circle is a question whose answers are all validated, and a click jumps to it.

### The table

Each row is one student's answer. It starts with a verdict square: a solid green check for full marks, a striped green square for partial credit, a red cross for no credit (a missing answer or a negative score included), and a dashed **?** for an answer nothing has judged yet — still at the runner, or an essay waiting for a grade by hand; its tooltip says which. Then come the answer's own columns, the **Points** and the row's actions.

The columns depend on the question type. A multiple choice gets one narrow column per choice, headed by its letter as in the editor (hover the letter for the choice's text, or click the question's name above the table for its whole statement): a ticked choice is filled green when it is correct and red when it is not, and a correct choice left out is drawn dashed. A short answer gets one column with the text typed, tinted by its verdict. A fill-in-the-blanks question gets one column per blank.

A categorize question gets one column per card, headed by the card: each cell names the column the student put it in, green where the card belongs there and red where it does not, and a dash for a card left out. With more than eight cards, one column counts the cards placed right instead (`7/9 right`); open the row to see the board. A code question gets one wide column with the program the student wrote, the parts they could edit, and a chip counting the tests passed (`3/4 tests`), or `runner…` while the runner still owes the verdict. A program longer than five lines is folded: click it to unfold it in place, click again to fold it; the row does not open. A code-to-picture question adds the picture the program drew, as a small thumbnail beside the program. A blocks question gets one wide column too: the program spelled as indented text, one block a line, in your language, folded after five lines like code, beside a chip counting the warehouses where the robot reached the dock (`4/5 docks`). A circuit shows what the schematic holds (`3 parts · 4 wires`) and how many stimuli it passed; hover the chip for the ones that failed, and open the row for the drawing. An essay shows its first three lines as plain text. A diagram shows its size, `7 elements · 6 links`, and no picture: open the row to see the student's diagram above your reference, and the two text forms (the student's and the reference's) in two tabs, where a missing link or a wrong multiplicity reads at a glance.

The first row, on a blue background, is the **Expected answer**: the correct choices, the accepted answers, the key of each blank, the column of each card, the reference solution of a program (with the target picture) or of a blocks question, what the reference circuit holds, the size of the reference diagram, or the model answer of an essay (else its rubric). Its two buttons **Edit question** and **Re-grade** are there for the moment you notice the key is wrong.

Click any column header to sort by it, click again to reverse the order, a third time to go back to the table's own order. Rows with the same value keep their relative order.

### Filters and anonymity

The row under the question card narrows the table: **All** or **To validate** (with its count); **Graded by** **Any**, **Rules**, **AI** or **Teacher**; and, once **AI** is picked, a **Confidence** filter. These filters are remembered by your browser from one visit to the next.

**Anonymise** is on every time you open the panel. The student's name is not even sent to your browser: the Student column is simply absent, and the rows are shuffled in an order drawn for this visit, which stays the same while you work — a validation never makes a row jump. Two things still show on a row, because they are not names: the attempt number of an exercise a student retook (`#2`, in green for the attempt that counts), and a **Teacher** badge on a teacher's own test run. Switch **Anonymise** off to see a **Student** column, sorted by name.

## What each type shows

Clicking a row, or pressing **Enter** on it, opens the answer on the right: the statement as the student saw it, their answer with the score and how it was computed, the question's explanation (the same one a student reads if the feedback policy allows it), and the history of its gradings. **↑** and **↓** move to the previous or next row without closing it. On a wide screen the answer opens beside the table, which narrows and stays in view: click another row, or use the arrows, to read the next answer. It stays open when you change question (**←** / **→**, or the question bar), and then shows the new question's statement and key; only **Escape** or **✕** closes it. On a narrower screen it opens over the table.

A multiple choice lists the choices with the ticked ones highlighted and the correct ones flagged `Correct`, then the score with its breakdown: `Score 1 / 1 · Correct choices ticked 1/1 · Wrong choices ticked 0/3`. A question with several correct answers is scored by the policy of the evaluation or of the question, described in [Question types](question-types.md).

<figure markdown="span">
  ![Grading a short-answer question](../assets/screenshots/grading-short-light.png#only-light)
  ![Grading a short-answer question](../assets/screenshots/grading-short-dark.png#only-dark)
  <figcaption>A short answer: the text typed, tinted by its verdict, and the accepted answers on the expected row.</figcaption>
</figure>

A short answer shows **Your answer** with an `Accepted` or rejected flag, which matcher accepted it (`Matched by #1 · exact`), and the list of **Accepted answers**. Sort the table by the answer column to bring identical spellings together: when the automatic pass rejected one you would accept, you see all of them at once.

<figure markdown="span">
  ![Grading a fill-in-the-blanks question](../assets/screenshots/grading-cloze-light.png#only-light)
  ![Grading a fill-in-the-blanks question](../assets/screenshots/grading-cloze-dark.png#only-dark)
  <figcaption>Fill in the blanks: one column per blank in the table, the text with the student's words in the answer.</figcaption>
</figure>

A fill-in-the-blanks question renders the text with the student's words in the blanks, then a table with one row per blank: **Blank**, **Your answer** with its verdict, **Expected**. The score line adds `Weighted blanks 3/3`, since a blank may weigh more than another.

<figure markdown="span">
  ![Grading a code question with its test cases](../assets/screenshots/grading-code-light.png#only-light)
  ![Grading a code question with its test cases](../assets/screenshots/grading-code-dark.png#only-dark)
  <figcaption>A code question: each program in one wide column, folded after five lines, beside the tests it passed.</figcaption>
</figure>

Opened, a code question shows the points earned, then one row per test case: **Case**, **Arguments**, **Expected**, **Got**, **Verdict** (`Passed` or failed) and **Points**. A case marked `Hidden case` was never shown to the student. When the source did not compile, the view says **Compilation failed** and shows the **Compiler output** instead of the table; a program that died shows `Crashed`. The **Reference solution** is displayed underneath so you can compare without opening the question.

<figure markdown="span">
  ![Grading a categorize question, one column per card](../assets/screenshots/grading-categorize-light.png#only-light)
  ![Grading a categorize question, one column per card](../assets/screenshots/grading-categorize-dark.png#only-dark)
  <figcaption>A categorize question: one column per card, naming the column the student chose, green where it belongs and red where it does not.</figcaption>
</figure>

A categorize question is scored on the spot, card by card, and its gradings arrive validated: the striped squares are the partial scores. Opened, it shows the student's board, each card marked right or wrong, and the score line `Placed cards right 7/7`.

A blocks question arrives validated, warehouse by warehouse. Opened, it shows the student's program on a read-only workspace, the table of warehouses with each verdict (**Dock reached**, **Collision**, **Battery empty**, **Endless loop** or **Stopped short**), the selected warehouse drawn with the path the robot took, hidden ones included, and the **Reference solution** underneath. A student sees a hidden warehouse in full only when the expected answer is shown. Sort the table by the program column to bring identical programs together.

<figure markdown="span">
  ![Grading a code-to-picture question](../assets/screenshots/grading-codeimage-light.png#only-light)
  ![Grading a code-to-picture question](../assets/screenshots/grading-codeimage-dark.png#only-dark)
  <figcaption>A code-to-picture question: the program, and the picture it drew once the runner has run it.</figcaption>
</figure>

A code-to-picture question draws the picture the program printed beside its source, the target picture on the expected row. Until the runner has run the program, the picture is `runner…` and the row is a **?**.

<figure markdown="span">
  ![Grading a circuit](../assets/screenshots/grading-circuit-light.png#only-light)
  ![Grading a circuit](../assets/screenshots/grading-circuit-dark.png#only-dark)
  <figcaption>A circuit: what each schematic holds; the chip counts the stimuli passed once the simulator has run, `simulator…` until then.</figcaption>
</figure>

A circuit shows what each schematic holds, and a chip that counts the stimuli it passed once the simulator (the runner's) has run it. Opened, it shows the drawing and, once simulated, the student's and the reference's curves side by side. A circuit graded by hand gets the curves too, for your eyes, and a 0-point proposal for you to settle.

### Essays, diagrams and AI proposals

<figure markdown="span">
  ![Grading essays with the AI's proposals](../assets/screenshots/grading-essay-light.png#only-light)
  ![Grading essays with the AI's proposals](../assets/screenshots/grading-essay-dark.png#only-dark)
  <figcaption>An essay: the first three lines of each answer, the model answer on the expected row, and under each score the AI's confidence.</figcaption>
</figure>

When the platform has a language model configured, every written essay and every drawn diagram is sent to it a few minutes after the close, without you pressing anything: the statement, your rubric, the model answer (for a diagram, the reference and the answer in their text form: PlantUML, Mermaid or DOT) and the answer, with the names of the class masked. It proposes points per criterion, a total, a confidence and a short justification. A free drawing, which has no text form, waits for you; a circuit is never sent, its simulation grades it. Without a model, each essay and diagram arrives as a 0-point proposal to read and grade.

You remain the grader: a proposal is never final until you validate it. The justification and the points per criterion are for you alone: they appear in the open answer as **The AI's justification, never shown to the student**, with the name of the model under them, and a validation does not turn them into the comment a student reads. To pass the justification on, open **Adjust** and press **Use the AI's justification**: it fills the comment, which you edit before saving.

A proposal is asked once: closing again, or a retake, keeps it; a **Re-grade** asks the model again. When the platform's daily spending cap is reached half-way, the rest of the answers say so and wait for **Run grading**, the next day or once an administrator has raised the cap.

<figure markdown="span">
  ![An AI proposal opened, with its justification](../assets/screenshots/grading-ai-justification-light.png#only-light)
  ![An AI proposal opened, with its justification](../assets/screenshots/grading-ai-justification-dark.png#only-dark)
  <figcaption>An AI proposal opened: the answer beside the criteria and the model answer, then the model's justification, for your eyes only.</figcaption>
</figure> Under the points the row then reads `AI · High`, `AI · Medium` or `AI · Low`, beside a wand that stays once you validate it; the **Graded by** filter set to **AI** adds a **Confidence** filter, so you can validate the confident proposals together and read the others one by one. A proposal is never final until you validate it. No model is called while an evaluation is running.

**How often you agreed with the AI.** Once you have validated some of a question's AI proposals, the question bar reads **AI: 12 of 15 unchanged**: of the answers that hold both a proposal and a validated grade, how many kept the proposal's points. Its tooltip gives the mean difference, in points, where you changed them, and the same count for each confidence the model stated. A validation that only moves points between an essay's criteria, the total unchanged, counts as unchanged; after a re-grade, the comparison is with the new proposal. Your own test run is left out. It is a reading for you and your colleagues of the course, shown nowhere else.

<figure markdown="span">
  ![The question bar of an essay: AI: 4 of 6 unchanged, its tooltip open](../assets/screenshots/mock-agreement-grading-light.png#only-light)
  ![The question bar of an essay: AI: 4 of 6 unchanged, its tooltip open](../assets/screenshots/mock-agreement-grading-dark.png#only-dark)
  <figcaption>The AI's agreement with you on this question, the detail in the tooltip.</figcaption>
</figure>

!!! note
    The screenshots on this page come from the demo world, graded by a development stand-in that proposes a grade from the rubric's words and says so in every justification.

## Acting on an answer

**Validate** takes a proposal as it stands. It appears on the rows still waiting for you, and at the foot of the open answer; automatic gradings are already validated. A proposal worth 0 points that no grader stood behind — an essay waiting to be read, a program the runner never ran — is never validated as it stands: its row offers **Grade** instead, which opens the answer on the adjustment form, and **V** leaves it alone.

<figure markdown="span">
  ![Adjusting a grading: points and a comment](../assets/screenshots/grading-override-light.png#only-light)
  ![Adjusting a grading: points and a comment](../assets/screenshots/grading-override-dark.png#only-dark)
  <figcaption>Adjusting a grading: the points and a mandatory comment the student may read.</figcaption>
</figure>

**Adjust**, on a row or at the foot of the open answer, opens **Adjust this grading** under the answer. Enter the **Points** (between 0 and the item's maximum) and a **Comment**. The comment is mandatory, and it is the one comment the student may read with their result if the feedback policy shows comments: a student who reads a grade different from the machine's deserves to know why. **Save and validate** stores it as a manual grading and validates it. The grading it replaces is never deleted: it stays in the answer's **Grading history**.

An essay with **criteria** is adjusted criterion by criterion. **Adjust** lists each criterion with its weight, the AI's points and its sentence when it proposed, and a points field bounded by the criterion's share of the item's points; the **Total** is their sum, which you never type. Validating an essay, one answer at a time or with **Validate 4**, keeps the points of each criterion with the grading, and the open answer then shows them under **Points per criterion**, below the answer, each with the AI's sentence when it proposed. When the evaluation shows the expected answer, the student reads the same list on their results, the titles and the points only: the AI's sentences, the prompts and the weights stay yours.

<figure markdown="span">
  ![The primary button offering to validate the four AI proposals of an essay](../assets/screenshots/grading-batch-light.png#only-light)
  ![The primary button offering to validate the four AI proposals of an essay](../assets/screenshots/grading-batch-dark.png#only-dark)
  <figcaption>On an essay the AI has graded, <strong>Validate 4</strong> validates its four proposals in one click.</figcaption>
</figure>

The one red button of the screen, at the end of the filter row, says what comes next. While the table shows proposals it reads **Validate 4**: it validates the proposals shown, those of the filters you picked included (above ten, it asks first), and a toast counts what was validated; each grading stays editable. An essay or a program proposed at 0 points with nothing behind it (no grader could judge it) is never validated in a batch: read it and grade it. A proposal that states a confidence, an AI's zero included, is. Once every answer of the question is validated, the button becomes **Next question**, and on the last question **Results**. While what is left can only be graded by hand, it stays in place, greyed out, and its tooltip says why.

### Accept an answer

Sometimes an answer the key counts wrong deserves the point: a dropdown keyed `int` where `invalid` is defensible too. On a fill-in-the-blanks question, hover a dropdown or text cell the key counts wrong (or move to its row with the keyboard): a small seal appears right after the answer. Clicking it opens a card, **Count “invalid” as right**, which counts the answers concerned and how many of them you already adjusted by hand. Choose **All these answers** (every student who gave the same answer to that blank) or **This answer only**, then **Accept**. The answers concerned are graded again at once: the blank counts right, fully, and its cell turns green with the seal. The question in the pool is not changed.

"The same answer" is what the blank itself compares: a text is folded and its spaces collapsed as its matching does, keeping the case when the question is case-sensitive; a dropdown is the option chosen, whatever the order it was shown in. Number and regular-expression blanks cannot be accepted. On a question with variables, every student has their own key: only **This answer only** is offered.

On a categorize question, a card is accepted where the student put it: its column, for every student who put it there or for this answer only. When the order counts, the column and the rank are accepted for this answer only, since a rank moves with every card above it. A card left out of the columns cannot be accepted. An accepted card counts as right whatever the scoring: an all-or-nothing answer may become fully right, and a placed card no longer costs points under negative marking. Past eight cards, the table shows one column counting the cards right and how many are accepted; open the answer to accept a card under **Accept an answer**.

The accepted answers are listed, with the seal, beside the key on the expected row. They stay with the evaluation's question: an answer handed in later, a paper copy, a retake and the instant check of an exercise are graded with them, and so is a **Re-grade**; a re-grade onto a version that no longer holds the blank or the option drops the acceptance and its note says so. A practice attempt after the due date and the drill keep the pool's key. A grading you adjusted by hand is left as it is. An accepted answer keeps a green seal after it; the same seal opens the card again, which then offers **Stop accepting**. The open answer lists its answers to accept too, under **Accept an answer**.

The rules are those of the question's counting: once the evaluation has started, never on a poll, and once the results are published, only the course's teacher; the students whose grade changes are then told. Copies of the evaluation do not carry the accepted answers.

### Re-grade a question

**Re-grade**, on the expected row, runs the automatic grading again on every attempt of this item. The sheet lists the question's published versions, each with its change note, and a **Note, kept with every new grading**, which is mandatory and travels with each grading it produces. The gradings it replaces stay in the history, marked `Re-graded` with your note. The results page and, if they were published, the students' grades follow.

When the key itself is wrong, the round trip is short:

1. **Edit question** (the pencil on the expected row) opens the question editor. The header's way back reads **Back to grading**.
2. Fix the question and **Publish** it. Publishing takes you straight back to the grading table, on the same question.
3. The expected row now shows **Re-grade** as a **New version** button, with the tooltip **A newer version is published — re-grade**. Click it: the sheet already has the newest version selected. Write the note and confirm.

**Edit question** is offered only to someone who may edit the question's pool (a contributor or its owner). A teaching assistant on the course staff who may not write the pool sees **Re-grade** alone, and asks the pool's owner for the fix.

If the results are already published, the sheet says so before you confirm: re-grading updates the grades the students already see, and marks the results **Modified after publication**.

### When the runner is unavailable

If the runner cannot be reached when the evaluation closes, the code answers are not lost, nor the code-to-picture and circuit ones: each one comes back as a proposal worth `0 / 5` with the message **The answer could not be run automatically; it is waiting for a manual grade.** and a **Grading note** that says the runner was unavailable (never a raw code). The banner above the table counts them and offers **Run grading**. Once the runner is back, **Run grading** sends them again and the proposals are replaced by real verdicts. If it will not be back in time, open each one and **Adjust** it by hand (a zero included, with its comment). The same happens, with a note saying so, when the runner was saturated.

### Shortcuts

The keys of the grading panel are listed in the sidebar while you are on it.

| Key | Action |
| --- | --- |
| `←` `→` | Previous or next question |
| `↑` `↓` | Previous or next row, the expected row first; moves the open answer too |
| `Enter` | Open the selected row |
| `V` | Validate the selected row's proposal |
| `A` | Adjust the selected row |
| `Esc` | Close the open answer |

## The results page

<figure markdown="span">
  ![The results by student, before publication](../assets/screenshots/results-light.png#only-light)
  ![The results by student, before publication](../assets/screenshots/results-dark.png#only-dark)
  <figcaption>The Students tab: four figures, the distribution, and one row per student.</figcaption>
</figure>

### Students

The **Students** tab opens on four figures: **Mean**, **Median**, **Standard deviation** and **Pass rate**, the share of students at 4.0 or above, with the count under it (`3 / 6`). The **Grade distribution** histogram follows, in half-grade buckets from 1 to 6: red below 4.0, orange from 4.0 to 4.5, green above.

Then one row per student on the roster: **Student**, **E-mail**, **Points**, **Grade**, **Time** used, and the **State** of their attempt: `submitted` by the student, `expired` by the server at the deadline, `in progress` or `not started` for an attempt the close has not caught up with yet, or `absent` for a student who never connected. An absent student has 0 points and the grade 1.0, so that the class figures are honest.

**Excusing a student.** A student absent for a valid reason, or sick during the exam, can be let off: open the menu at the end of their row and choose **Excuse…**, with an optional comment only the staff read. The row stays, marked **Excused**, but their grade leaves the four figures, the distribution and every mean, the classroom's gradebook included; the per-question success rates keep their answers. In the CSV their grade is an empty cell. The student sees **Excused** once the results are published. Excusing a student who has a grade asks you to confirm, and once the results are published only an owner of the course may do it. **Edit the excuse…** and **Remove the excuse** are in the same menu; the gradebook's cell offers the same mark. An excused student can then sit a make-up: see [Organising a make-up](evaluations.md#organising-a-make-up).

### The grade

The grade maps the points onto the Swiss scale, `1 + 5 × points / total`, capped at 6. The total leaves out the bonus questions (see [Evaluations](evaluations.md#bonus-questions)), whose points only lift a student: a score may read `21 / 18` and the grade stays 6.0. The result lies between 1.0 and 6.0 and is rounded to the tenth, to the nearest by default. In the CSV export, a bonus question's column is marked `(bonus)` and the total includes its points.

It is computed from the validated gradings, never typed in: adjust one grading in the panel and the row moves. A proposal not yet validated does not count.

<figure markdown="span">
  ![The results by question with success rate and distribution](../assets/screenshots/results-questions-light.png#only-light)
  ![The results by question with success rate and distribution](../assets/screenshots/results-questions-dark.png#only-dark)
  <figcaption>The Questions tab: one block per item, meant to be scrolled through with the class.</figcaption>
</figure>

### Questions

The **Questions** tab lists one block per item in quiz order, headed by its type, its number of answers and its **Success rate**. Each block shows **Question and answer key** drawn as the projection draws it, answers revealed: for a multiple choice every choice with a bar of the papers that ticked it (green on a right choice, red on a wrong one) and their count; for a short answer the values the class typed; for a cloze each blank with its key and a right / wrong bar. Any other type shows the question as the student saw it, followed by what the class answered when the type groups answers (the accuracy of a code image, for instance). A code question adds its reference solution and each test case with the number of papers that passed it; every question adds its explanation.

Beside the success rate, a question shows **AI: n of m unchanged** where you validated AI proposals, and **n contested** where students contested its grading; hover either for the detail. Under the summary, the same for the whole evaluation: **AI proposals unchanged** over those compared, with the mean difference and each confidence, and **Contested answers** over the graded answers, with how many are open, accepted and refused, and for each source of the contested grades (automatic, AI, manual) how many were contested and how many accepted. Neither appears when there is nothing to count, and neither is ever shown to a student nor projected.

<figure markdown="span">
  ![The Questions tab of a published exam: the AI's agreement and the contestations under the summary](../assets/screenshots/mock-agreement-results-light.png#only-light)
  ![The Questions tab of a published exam: the AI's agreement and the contestations under the summary](../assets/screenshots/mock-agreement-results-dark.png#only-dark)
  <figcaption>The whole exam's figures under the summary, and each question's beside its success rate.</figcaption>
</figure>

**Present**, in the header of the page, opens the same questions full screen, dark, one screen per question, for the beamer. It appears once the evaluation is closed — or, for an exercise, once you have published its correction from the live dashboard; while the exercise is still running it counts only the papers handed in, and its header says how many (**Handed in so far**). Each question shows how the class fared in one bar — full marks, partial, wrong, no answer — and its success rate; a multiple choice gives a bar per choice with the number of papers that ticked it, a short answer the answers the class wrote, a cloze each blank, a code question each test case. The answers and their colours stay hidden until you press **R** (or **Reveal the answers**), so the room can think first — the choices' bars already show, in grey, how the class voted; **E** shows the explanation, **↓** and **↑** move between questions, **F** goes full screen. Hover a bar for its exact figures. Only validated gradings count: an answer still waiting for your validation is not on the wall.

### Export CSV

**Export CSV** downloads one row per student: `email`, `last_name`, `first_name`, one column per item named after the question's internal name with the points earned, `total` and `grade`. The file uses semicolons and starts with a UTF-8 byte-order mark, so Excel opens it directly with the accents intact and without an import dialog.

## Publishing the results

<figure markdown="span">
  ![The confirmation before publishing the results](../assets/screenshots/results-release-confirm-light.png#only-light)
  ![The confirmation before publishing the results](../assets/screenshots/results-release-confirm-dark.png#only-dark)
  <figcaption>Publishing asks once; from then on every student of the classroom sees their grade.</figcaption>
</figure>

Until you publish, a student who opens their results sees **Results not published yet**. **Publish results** asks **Publish the results of "Test 0"?** and reminds you that **Every student of this classroom sees their grade and the feedback the policy allows.** Confirm with **Publish**.

What a student sees then follows the feedback policy of the evaluation: their points per question and their grade always; their own answer, the expected answer if **Show the expected answer** is on, the explanation if **Show the explanation** is on, and the comment you wrote on any adjusted grading. With the feedback set to **None**, they see the grade and nothing else. On an exercise they already had the whole correction at each hand-in; publishing adds the grade.

<figure markdown="span">
  ![The results page after publication](../assets/screenshots/results-released-light.png#only-light)
  ![The results page after publication](../assets/screenshots/results-released-dark.png#only-dark)
  <figcaption>After publication, the page says when, and offers to publish again or to withdraw.</figcaption>
</figure>

Once published, the subtitle reads **Published just now** and the primary button becomes **Publish again**. If a grading changes after that, through **Adjust** or a re-grade, a banner says **Modified after publication**: the students already read the recomputed grades (F-GRADE-09), and the banner reminds you that they changed since you published. **Publish again** takes the new grades as the published ones and removes the banner. The menu beside the button offers **Withdraw the publication**, which takes the grades back out of sight until you publish again; the gradings themselves are untouched.

### A grade in two steps

The grade of an attempt is frozen twice, in plain words: a provisional grade at the close, a final one at the release. When the evaluation closes, the automatic pass produces a grade you can already read on the results page, and every adjustment, validation or re-grade moves it. When you publish, that grade is snapshotted with the instant of publication: what the student reads is that snapshot, not a live computation, and a later change only reaches them through **Publish again**. The state of the evaluation moves to `released` and the publication is written to the audit log.

The two-step freeze is inherited from the sibling classroom project, where it settles disputes about deadlines; see [ADR-012](../adr/ADR-012-gel-note-deux-temps.md) for the reasoning. Here the practical rule is simpler: nothing a student reads changes without you pressing **Publish** once more.

!!! warning
    Publishing is per evaluation, not per student. Check the **To validate** filter of the grading panel before you publish: an unvalidated proposal counts for nothing in the grade, and a student whose code answers were waiting for the runner would read a grade computed without them.

!!! tip
    Keep the CSV. A grade in the platform can change with a re-grade; the file you exported on the day of the publication is the record you announced to the class.

## Contestations

After the results of an exam are published, a student may contest the grading of one question, once, with a reason in plain text (at most 2,000 characters). An exercise and a poll are never contested.

**The window.** In the advanced options of an exam, beside the feedback, **Contestations** sets how many days after the publication a question may be contested: 7 by default, 0 for none, at most 60. It is hidden when the feedback is **None**, and locked once the results are published: the publication fixes the closing instant. From then on the results page shows **Contestations open until** the date, or **Contestations closed**. The course's Teacher role can **Close now** (the open contestations stay to answer) or **Extend** to a later date, at most 90 days ahead, which reopens a closed window. Where the publication set none (0 days, or the feedback changed afterwards), the line reads **No contestation window** and offers **Open a window**.

<figure markdown="span">
  ![The results page of a published exam: 2 open contestations, the window's end, Extend and Close now](../assets/screenshots/mock-contest-results-light.png#only-light)
  ![The results page of a published exam: 2 open contestations, the window's end, Extend and Close now](../assets/screenshots/mock-contest-results-dark.png#only-dark)
  <figcaption>The open contestations lead to the grading panel; the window line carries the owner's two acts.</figcaption>
</figure>

**Where they show.** The results page counts the **open contestations** and leads to the grading panel on them; a student's row carries their count. The gradebook flags the exam's column with the same count, so a grade is not sent on while it may still move. Nothing is suspended: the grade stays published and exported. You are told in the bell (**Contestation filed**, off by e-mail by default), and the notification opens the grading panel on its **Contested** filter.

<figure markdown="span">
  ![The grading panel on the Contested filter, an answer open with its reason and the form to answer it](../assets/screenshots/mock-contest-grading-light.png#only-light)
  ![The grading panel on the Contested filter, an answer open with its reason and the form to answer it](../assets/screenshots/mock-contest-grading-dark.png#only-dark)
  <figcaption>Answering a contestation: a reply, and new points if you accept with a correction.</figcaption>
</figure>

**In the grading panel.** A question holding open contestations is marked in the question bar with their count, and the state filter gains **Contested**, which shows the contested answers, open or answered. The address `?filter=contested` opens it directly, on the first question holding an open contestation. A contested row carries a small `contested` mark, or `accepted` / `refused` once answered. The open answer shows the contestation above the student's answer, with its date. While **Anonymise** is on, the reason is folded behind **Show the reason**: read the answer first.

**Answering** is the course's Teacher role's alone, once; an assistant reads the contestation, and the panel says who answers. Under the answer, **Answer to the contestation** offers:

- **Refuse**, with a reply, which is mandatory;
- **Accept**, with or without a reply. An acceptance may leave the points as they are (the comment was wrong, or you changed how the question counts). Switch **Change the points** on to give new points in the same act: they are written as an adjustment whose comment is the reply, which is then mandatory.

The answer is final. The student is told, and reads the verdict and your reply on their results page. To correct every student at once, use the panel's own tools before a bare acceptance: accept an answer, re-grade, or change how the question counts.

**Proposals from an AI assistant.** An assistant you connected over MCP may read the open contestations, names masked, and store a proposed answer on each ([AI assistants](assistants.md#contestations)). A contested row with a proposal carries a small robot after its `contested` mark. In the open answer, **AI assistant's proposal** stands above **Answer to the contestation**, in a dashed box: the proposed verdict, the reply, the new points, or the answer to accept, its scope and how many other students it would change. Its text is the model's, never yours until you confirm it. **Confirm** answers the contestation exactly as proposed, as if you had answered it (the student is told at once); **Edit** restarts your answer from the proposal's reply and points, where you choose Refuse or Accept yourself (an accepted answer has no Edit: confirm or discard it); **Discard** removes it (any member of the staff may). A proposal made before the grading changed says so and cannot be confirmed. If an assistant replaces a proposal while you read it, the panel shows the new one with a warning, and **Confirm** waits until you click **I have read it**.

<figure markdown="span">
  ![An open contestation with an AI assistant's proposal above the answer form: accept, new points, the proposed reply, Discard, Edit and Confirm](../assets/screenshots/mock-contest-proposal-light.png#only-light)
  ![An open contestation with an AI assistant's proposal above the answer form: accept, new points, the proposed reply, Discard, Edit and Confirm](../assets/screenshots/mock-contest-proposal-dark.png#only-dark)
  <figcaption>An assistant's proposal, applied only when you confirm it. (Mock data.)</figcaption>
</figure>

On the **Contested** filter, **Confirm the proposals (n)** confirms the proposals of the question on screen in one go (those of attempts that still count). Its dialog counts what will happen (accepted, refused, points changed, other students re-graded by an accepted answer) and leaves out the stale ones; each proposal is then confirmed on its own, and the summary says which could not be, and why.
