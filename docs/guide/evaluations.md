# Evaluations

An evaluation is an ordered list of questions taken from the pools of a course, played by one classroom under a set of rules: how long, in what order, with what feedback. This page walks through creating one and configuring it. Running it in front of the class is covered in [Running an evaluation](live.md), and what comes after in [Grading and results](grading.md).

## Create an evaluation

Open the classroom and its **Activities** tab (see [Classrooms](classrooms.md)), then click **New evaluation**. Give it a **Title** and pick a **Mode**:

- **Exam**: graded, taken in one sitting, no feedback before you release the results.
- **Exercise**: practice, its mark indicative only: each student sees the whole correction (answer key and explanation included) as soon as they hand in, and may try again (**Several attempts**, on by default); it starts Live, open until you close it, and **Automatic** gives it a deadline.

The mode is not a lock. It picks the starting settings and decides which feedback timings are offered, and everything else stays yours to change. Until somebody starts, the mode itself changes from the header of the configuration: an exercise turned exam loses its **Several attempts**, and an exam turned exercise gets them, unless you had switched them off; a note says what moved. Click **Create evaluation**: the new evaluation opens in `draft` on its first step.

The configuration screen has three tabs, **Questions**, **Format** and **Launch**. They are tabs, not a wizard: you can come back to any of them, and the step is part of the address (`?step=timing`), so a bookmark or a shared link lands on the right one. The title in the header renames itself: click it, type, press Enter.

## Step 1: Questions

<figure markdown="span">
  ![The Questions step of a draft evaluation with five items](../assets/screenshots/eval-questions-light.png#only-light)
  ![The Questions step of a draft evaluation with five items](../assets/screenshots/eval-questions-dark.png#only-dark)
  <figcaption>Step 1 lists the items in the order the student will read them, each with its points.</figcaption>
</figure>

### Add questions

Click **Add questions**. The sheet lists the published questions of the pools linked to this course (see [Pools](pools.md)), with a **Pool** selector, a type and difficulty filter and a search field. Tick the ones you want, then **Add 3 questions**: they are appended to the list. Only published questions can be added: a draft in the pool never reaches a student.

Each row shows the question's internal name, its type and the version it was frozen on (`v1`, `v2`...). The footer sums it up: `5 questions · 11 points`.

### Points

Every item carries a number of points, in the **pts** field of its row. The default depends on the type: 1 point for a multiple choice or a short answer, one point per blank for a fill-in-the-blanks question, and one point per test case for a code question. In the screenshot the code question is worth 5 and the cloze 3 for that reason. Change the value and it is saved when you leave the field; the total at the bottom follows.

### Reorder

Drag the grip at the left of a row to move it. From the keyboard: focus the grip, press `Space` to pick the row up, move it with the arrow keys, press `Space` again to drop it.

### Milestones

A milestone is a line drawn across the list. For the student, everything above the line closes once they pass it: they confirm, then they cannot go back to those questions. It is the tool for a quiz whose second part gives away the answers of the first.

Hover the space between two rows and click **Add a milestone** to put one there. A milestone belongs to the row above it and travels with that row when you drag it. The **×** on the separator removes it. Milestones only act when the navigation is set to **Milestones** in the advanced options (below); otherwise they are drawn but not enforced.

### A text before a question

Some evaluations need words that are not a question: the instructions at the start ("read chapters 8 and 9 of the handout, then answer"), a transition ("end of part 1: the next questions are code"), a passage to memorise. Hover the space between two rows (or the top of the list, for the first question) and click **Text** to write one in markdown. It is shown to the student as a page of its own just before that question, with a **Continue** button; it adds no question and no points. The text belongs to the question below it and travels with it when you drag it. Its band in the list shows the text's title (its first heading) and its first paragraph; click the band to read the whole text as the student will, and again to fold it. The pencil edits it and the **×** removes it.

In the student's question list the text has an entry of its own, a smaller dot just before its question, named by its first heading (**Text** when it has none); the questions keep their numbers. That heading stays in the list for the whole attempt, before the student reaches the text and after it is closed: never put what is to be memorised in it. Under **Free** navigation the student opens the text again from that entry. Under **Forward only** and **Milestones**, once they press Continue the entry is closed and the text cannot be reopened from the player, which is what a "memorise this, then answer" needs: put a milestone on the question before and the text on the question after. One limit: the player remembers the passage only while the page is open, so a student who reloads before answering that question sees the text again. The text is copied with the questions by a duplicate and a template, frozen with them once the evaluation is opened, and never shown in grading, results or feedback.

#### A text shared with the following questions

Turn on **Also applies to the following questions, until the next shared text** in the text's editor to make it the text of a part: it then covers its question and every question after it, up to the next shared text or the end of the list. Its band says which questions it covers (**Shared text, questions 5 to 7**) and a thin line runs beside them. A text before a single question inside a part stays a text of that question and does not end the part.

With **Shuffle the questions**, each part keeps its place and only its questions are shuffled among themselves; the questions before the first shared text are shuffled among themselves too. The student reads the shared text before the first question of the part they meet, whichever it is: a student who jumps straight to the third question of the part reads the text first. Under **Free** navigation they read it again from its entry in the question list, which sets the part's questions slightly in under it; Continue brings them back to the question they were on.

Dragging a question moves its text with it, shared or not: nothing else moves. Removing the first question of a part hands its shared text to the next question when that one has no text of its own; otherwise the text goes with the question, and the dialog says which questions lose it. Removing a shared text, or turning its switch off, leaves its questions to the shared text above, or to none. When the first question of a part drawn by the shuffle has a text of its own, the student reads the shared text first, then that question's text.

### Bonus questions

The candy button beside a row's points makes that question a **bonus**: the row says `bonus`, and its points no longer count in the evaluation's total. They can only lift a student: someone with every point of an 18-point test plus a 3-point bonus reads `21 / 18`, and the grade is still capped at 6. Under negative marking a bonus question is scored like the others — a wrong tick still lowers its score — but its score never goes below 0. The student sees **Bonus question** on the question, in the player and on the feedback page. Like the points, the flag is fixed once the evaluation is opened or somebody has started, and an evaluation whose every question is a bonus cannot be opened: at least one question must count.

### Frozen versions and the update banner

Adding a question freezes it on its current published version. If you publish a newer version of that question later, this evaluation does not change behind your back: the row shows `version 2 available` and a banner above the list says **One question has a newer published version.** or **3 questions have a newer published version.** Click the refresh button on one row to move that item forward, or **Update it** / **Update 3 questions** in the banner to move them all.

This is only offered while nobody has started. Once an attempt exists, the versions are locked and the way to apply a corrected key is **Re-grade this question** in the grading panel, described in [Grading and results](grading.md).

### Remove an item

The bin at the end of a row takes the item out of this evaluation. The question itself stays in its pool.

!!! tip
    Walk the evaluation after assembling the list, with the **Teacher / Student** switch at the bottom of the sidebar: you get the real thing — the waiting room, the player, the countdown — and it catches a question that reads well in the pool but makes no sense in this order.

## Step 2: Format

<figure markdown="span">
  ![The Format step of a live evaluation with a time limit](../assets/screenshots/eval-timing-light.png#only-light)
  ![The Format step of a live evaluation with a time limit](../assets/screenshots/eval-timing-dark.png#only-dark)
  <figcaption>Step 2 asks who drives the clock, then whether each student has a time limit.</figcaption>
</figure>

### Who drives the clock?

Two cards carry this step ([ADR-086](../adr/ADR-086-planifiee-ou-en-direct.md)). The card in force sums up what is set; the other says what it means.

- **Automatic**: once you schedule it in **Launch**, the platform opens the evaluation at **Opens at** and closes it at **Closes at**, by itself. Both are picked on one calendar: click the first day, then the last, and set the time of each end; the dates are written when you close the calendar. Students enter and work without you; there is no waiting room. Without a time limit, everybody works until **Closes at**: an exercise series, homework.
- **Live**: you open the waiting room and press **Start**; the evaluation ends when you close it from the dashboard. **Planned for** only places it in the calendar: nothing opens by itself at that time. **Closes at the latest** is an optional safety deadline at which the platform closes it whatever happens, with or without a time limit; an exam without a time limit must have one, since an exam must end by itself.

### Time limit per student

One switch under the cards. On, each student gets the same **Duration**, in minutes,, counted from their own start; a late student gets the full limit. The limit is cut at the end — **Closes at**, or a live safety deadline: a student who starts ten minutes before the end has ten minutes, whatever the limit says.

Extra time granted on the roster (see [Students](students.md)) applies on top of the minutes: a student with `+25 % time` gets 56 minutes out of 45. Their extra time also goes past the end that cuts the limit, and past a scheduled **Closes at**; only the safety deadline of a live evaluation without a limit is the same for everybody.

What the two answers store:

| Choice | Stored timing | Waiting room | Fields |
| --- | --- | --- | --- |
| Automatic, no limit | common end | none | **Opens at**, **Closes at** |
| Automatic, with a limit | per student | none | **Opens at**, **Closes at**, **Duration** |
| Live, no limit | closed by you | **You start** | **Planned for**, **Closes at the latest** |
| Live, with a limit | per student | **You start** | **Planned for**, **Closes at the latest**, **Duration** |

Picking a mode changes the time and the waiting room only; an exercise keeps showing its correction at each hand-in.

### Several attempts (exercises)

An **exercise** shows a **Several attempts** switch under the timing, on for a new exercise (the best attempt kept, no maximum); an exam never does, it is one sitting. An exercise created before this default, or made from a template that never set the switch, keeps one attempt. Switched on:

- once a student has handed in (or run out of time), their home page offers **Try again** for as long as the exercise is open: until its common end, or until you close it. Each attempt starts blank, with the questions in a new order and the choices shuffled again;
- after each attempt the student sees its whole correction — points, answer key, explanation — and decides on a retake with it in hand;
- **Result kept** decides which attempt counts in the grades, the CSV export, the published results and the per-question statistics of the results (the pool's question statistics count exams only): the **Best** (a tie goes to the latest) or the **Last**;
- **Maximum** caps the number of attempts, the first one included; empty means no limit;
- **Questions asked again**: **All**, or **To review**. With **To review**, the student's results page offers **Redo the questions to review (n)** first and **Redo everything** second, and lists each question as *Acquired*, *To review* or *Awaiting correction*. A partial retake is a new attempt that counts against the maximum: the questions at full marks come back read-only with their answer and points, the others are asked again with new values. It needs **free** navigation (Advanced options); a question awaiting your correction is asked again. Your later override on an earlier attempt is not copied into a retake already started.

Every attempt is graded by the usual pass as soon as it ends; an answer that needs you (an open answer) waits in the grading panel, where each attempt of a student who retook the exercise is listed with its number (`· #2`). The live dashboard shows each student's latest attempt with an **attempt n** badge, and offers no **Reopen** there: the student tries again instead. Like the other rules of the evaluation, the setting is frozen once somebody has started.

### Gradebook

An exam or an exercise shows a **Gradebook** row under the timing card (an exercise's under **Several attempts**): whether it counts in the classroom's mean, in which component of the mean when the course has some, and its weight. **Edit** sets them from the draft on, with the same dialog as the classroom's **Grades** tab; an exam counts by default, an exercise does not. The row is not frozen with the rest: once the results are released and students see their mean, a change asks first. A template's **Settings** tab holds the same row: every evaluation made from the template starts with its settings, and **Save as template** keeps the evaluation's.

### Advanced options

Everything else lives behind **Advanced options**, folded by default. A novice never has to open it to run a first quiz; the settings are, in order:

- **Students concerned** (exams only): **Whole classroom**, the default, or **Some students**, ticked on the roster's list (a student who has not signed in yet can be ticked too). The others never see the exam: not on their home, not in their grades, and its gradebook column reads *not concerned* for them, in no mean. You change the list freely until the exam opens; once it is open you can only add students; once it is over the list is frozen. See [Organising a make-up](#organising-a-make-up).
- **Navigation**: **Free** (the student moves between questions as they like), **Forward only** (a validated question is never reopened) or **Milestones** (going past a milestone locks everything before it).
- **Waiting room** (Live only): **You start** (everybody waits on the ring until you press **Start**), **Automatic** (everybody waits, and it starts by itself once the whole roster is there) or, without a time limit, **None** (a student who opens the evaluation starts straight away).
- **Shuffle the questions**: a different order per student, stable across reloads.
- **Shuffle the choices**: applies to the question types that allow it.
- **Log leaving the page and pasting** and **Recommend full screen**: nothing is blocked, the journal is yours on the dashboard. The journal records when a student leaves the page and comes back, and when they paste a text of at least 20 characters that was not copied on the page itself — its length only, never its content. It is a hint, never proof: on by default for an exam, off for an exercise, deleted when you release the grades.
- **Calculator provided** (not on a poll): **None**, **Standard** (the four operations, square, square root, percent) or **Scientific** (trigonometry, logarithms, powers and parentheses, laid out like a scientific calculator, without the percent key). The student opens it from a button at the bottom right of the player; the waiting room says it is there. It provides a calculator and forbids none: a student who must not use their own needs [Safe Exam Browser](#safe-exam-browser) or a [kiosk station](#kiosk-stations).
- **Documents provided** (not on a poll): the documents of the course's library students may read during the evaluation, ticked under **Choose**, ten at most, in the order you tick them. Students read them in a panel beside the questions while their attempt is open; the conditions state how many. An empty library links to the course's **Documents** tab.
- **Feedback**: on an exam, **None** (the student never sees a correction here) or **On release** (nothing until you publish the results), and two separate switches decide what it carries: **Show the expected answer** and **Show the explanation**. An exercise has no choice: each student sees the whole correction at each hand-in. Your comment on an adjusted grading is always part of it.
- **Practice after the due date** (beside **Allow practice**): once an exercise is over, its students may sit it again blank as often as they like; it is on by default. On an exam it is off by default and can be turned on only under **On release** with **Show the expected answer**: once you publish the results, the students who took the exam may redo it blank, as practice. A practice attempt never counts: not the grade, the results table, the gradebook nor the statistics. Safe Exam Browser, the kiosk and the IP list protect the sitting, not the practice, which students do from home. Hiding the key later suspends the practice: the switch stays on with **Suspended**, you can still turn it off, and showing the key again reopens it. Withdrawing the release stops new practice attempts.
- **Multiple-answer scoring**: the policy every multiple-choice item of this evaluation uses when the student ticks only some of several correct answers, unless the question names its own. **Exact**, **True/false**, **Distance**, **Proportional** or **Ripkey**, seeded from your preference in **Settings**, **Proportional** without one; a question with a single correct answer is always all or nothing. The formulas are in [Question types](question-types.md). The last choice, **Negative marking** (not on a poll), replaces every policy: on every multiple-choice and categorize question, a wrong answer costs points and no answer costs nothing. The total never goes below 0, and students are told in the waiting room and on each question concerned. The policy chosen before is kept: choose it again to leave negative marking.
- **Categorize scoring** (shown once the evaluation holds a categorize question, and hidden under negative marking): the policy of every categorize item set to **Inherited**, **Per card** (each card earns its share) or **Exact** (all the points for a perfect board only). The formulas are in [Question types](question-types.md#categorize).
- **Allowed devices** (exams only): where the students may sit the exam — **Any device**, **Safe Exam Browser**, **SEB or kiosk station** or **Kiosk station only**. See [Allowed devices](#allowed-devices) below.

!!! note
    A Live evaluation's waiting room and the feedback policy sit under **Advanced options**, not on the main card. Open the disclosure to change them.

### Allowed devices

On an exam, **Allowed devices** under **Advanced options** is one choice of four:

| Choice | The exam is sat |
| --- | --- |
| **Any device** | in the student's usual browser, from the portal |
| **Safe Exam Browser** | in [Safe Exam Browser](#safe-exam-browser) only |
| **SEB or kiosk station** | in Safe Exam Browser or on a [kiosk station](#kiosk-stations); either is accepted |
| **Kiosk station only** | on one of the school's kiosk stations only |

The two kiosk choices are offered only where the platform administrator has set the stations up ([Kiosk stations](../development/kiosk.md)). With any choice but **Any device**, the portal alone never opens the exam. The choice is frozen once the exam runs.

### Safe Exam Browser

An exam can require Safe Exam Browser (SEB), the locked-down browser that keeps the student inside the exam. Choose **Safe Exam Browser** (or **SEB or kiosk station**) under **Allowed devices**.

What changes for the students:

- The card of the exam on their home no longer opens it: its button, **Open in Safe Exam Browser**, shows the steps (install SEB, download the exam file, open it) and hands out the file.
- The button appears once the exam is open (from its scheduled opening, or when you open it). The file is personal, works once and expires after 5 minutes. Opening it starts SEB straight on the exam, **without signing in again**: in its waiting room if it has one, until you press **Start** (or until the whole roster is there, with an automatic waiting room), then on the questions.
- The exam cannot be sat from an ordinary browser, and inside SEB nothing else of the platform is reachable. After handing in, the screen offers one button, **Quit Safe Exam Browser**, which closes SEB; the line under it gives the keyboard shortcut, **Ctrl+Q** on Windows and **⌘Q** on Mac, which asks for the exam's SEB password. SEB's own task bar, and its Quit button, are hidden. The results are read later from the portal.

Each exam has its own **SEB password**, six characters drawn by the platform. When SEB shows its lock screen, it asks for this password before the exam resumes; the quit shortcut asks for it too. The password is on the exam's live screen, under **SEB password**, hidden until you click it, since that screen is often projected. Type it on the student's machine yourself rather than reading it out to the room. It is the same for the whole exam and does not change.

To try it yourself before the class does, give yourself a seat with **Join as student** in the classroom (a seat badged as a staff test), switch to the student view and download the file like a student. Plan a first run on a real machine of the room: SEB must be installed there, and its version is what the students will use.

#### What Safe Exam Browser proves, and what it does not

SEB runs on the student's own laptop, a machine the school does not control. The platform checks what it can from there, and no more:

- **Checked.** SEB sends a hash of its configuration (the *Config Key*) with its requests. The platform refuses a launch whose hash does not match the exam file. The same hash is checked on every request that follows (answers, the waiting room, hand-in), and a request whose hash does not match is refused, the audit log recording it: an exam opened with a tampered or substituted configuration stops working. A real SEB was tried through a whole attempt (October 2026) and sends the hash on all of them. The session SEB opens reaches this one exam only, the file works once, and a new launch ends the previous session. Leaving the exam page and pasting from outside it are recorded in the attempt's integrity journal.
- **Not checked.** That the SEB program itself is genuine: on a laptop the school does not control, the platform cannot vouch for it.

In practice, the Config Key stops the accidental and the casual: the exam file opened in an ordinary browser, or a student without SEB. It is not a guarantee against a determined student, and nothing on the laptop prevents a second device either, a phone or another computer beside it.

So treat SEB as one layer, not as the guarantee: keep the room supervised, and shuffle the questions and choices or draw [parameterized questions](parameterized-questions.md), so that answers are not worth sharing. When the stakes call for a device the school vouches for, choose **Kiosk station only**: a [kiosk station](#kiosk-stations) is a Chromebook managed by the school, which Google attests before and during the exam.

### Kiosk stations

The school keeps Chromebooks locked in kiosk mode as exam stations: a fallback for a student whose laptop fails, or the way a whole room sits an exam. Choose **Kiosk station only**, or **SEB or kiosk station** for stations as a fallback beside Safe Exam Browser, under **Allowed devices**; both choices are offered only where the platform administrator has set the stations up ([Kiosk stations](../development/kiosk.md)).

What the students do:

- A station shows its name (the one on its sticker), a code such as `BCDF-GHJK` and a QR code. The student scans the QR code with their phone, where they are signed in to the portal, checks that the phone shows the name of the station in front of them, picks the exam and presses **Start on this station**. The exam opens on the station within a few seconds, in its waiting room if it has one.
- On their home, the card of a stations-only exam says **Enter a station's code**, for a student who prefers typing the code to scanning it.
- After the hand-in, the station goes back to its start screen by itself. The results are read later from the portal.

A student without a phone reads the station's code to you. On the exam's dashboard, their row has an **Assign a station** button (a monitor with a check) while the exam is open: type the **Code shown on the station** and press **Assign**. The dialog confirms with the station's name, and the station opens the exam for them: the same pairing, approved by you instead of their phone. They still sit as themselves.

On the dashboard, a student on a station is shown with the station's name beside theirs. A red **suspended** pill (Google refused to vouch for the station, or it stopped checking in) means the answers already saved are kept but new ones are refused until the station passes its next check, which lifts the suspension by itself; you are also told once, "…'s station is suspended: it could not prove its integrity.". The student's screen says **This station is suspended**. If it does not recover within a minute, move the student to another station. An amber **not attested** pill means the platform cannot reach Google: nothing is suspended and the exam goes on.

!!! tip
    Rehearse on a station with a seat of your own (**Join as student**) before the first real exam.

## Step 3: Launch

<figure markdown="span">
  ![The Launch step with its summary and the two actions](../assets/screenshots/eval-launch-light.png#only-light)
  ![The Launch step with its summary and the two actions](../assets/screenshots/eval-launch-dark.png#only-dark)
  <figcaption>Step 3 sums the evaluation up and offers one action: open the waiting room now, or schedule it.</figcaption>
</figure>

The summary shows four figures: **Questions**, **Points**, **Time** and **Feedback**. Read them once; if one surprises you, the tab to fix it is one click away. Below, one primary action, which depends on who drives the clock:

- **Live**: **Open the waiting room** moves the evaluation to `lobby` right now and takes you to the dashboard. Students see it on their home page and gather on the ring. With the waiting room set to **None**, the button is **Open** and they start as soon as they enter. A Live evaluation is never scheduled: its date is for the calendar.
- **Automatic**, while **Opens at** is still to come: **Schedule** moves it to `scheduled`. Until then it is a draft, and its badge says `draft · not scheduled`: its dates alone open nothing. At that instant the server starts it by itself, without anyone logged in, and closes it at **Closes at** the same way. **Open now** beside it opens it at once instead. Once **Opens at** has passed, the one action is **Open**. **Back to draft** unschedules a scheduled evaluation.

An evaluation with no question cannot be opened or scheduled.

<figure markdown="span">
  ![A scheduled evaluation with its scheduled badge](../assets/screenshots/eval-scheduled-light.png#only-light)
  ![A scheduled evaluation with its scheduled badge](../assets/screenshots/eval-scheduled-dark.png#only-dark)
  <figcaption>A scheduled evaluation stays editable and opens on its own at the announced time.</figcaption>
</figure>

### Renaming it

The title in the header is the control. Click it — or focus it and press Enter or F2 — and it becomes a field at the same size; **Enter** or clicking away saves, **Escape** cancels, and an empty title is refused and the old one comes back. The name is one of the few things you can still change once a student has started.

## The states of an evaluation

| State | How it gets there | What students see |
| --- | --- | --- |
| `draft` | Creation, or **Back to draft** | Nothing |
| `scheduled` | **Schedule it** | Nothing until **Opens at** |
| `lobby` | **Open the waiting room**, or the server at **Opens at** | The waiting room ring and the announced duration |
| `running` | **Start** on the dashboard, an automatic waiting room filling up, or the server when there is no waiting room | The questions and their own countdown |
| `paused` | **Pause** on the dashboard | Their countdown frozen; **Resume** brings it back |
| `closed` | **Close** on the dashboard, or the server once every deadline has passed | Their attempt handed in; nothing more until you publish |
| `released` | **Publish results** on the results page | Their grade and the feedback the policy allows |

Once an evaluation is running, every control lives on the dashboard: pausing, extending, closing. The **Launch** tab only offers **Go to the dashboard**.

## What can still change once someone has started

As soon as one attempt exists, the banner **A student has already started: the structure is frozen.** appears on the first two steps. Frozen: the list of questions, their versions, their points and order, the milestones, the bonus flags, the timing mode and duration, the waiting room, the navigation, the presentation, the shuffling, and the scoring policy. Anything that decides what a student sees or what an answer is worth is fixed, so that every student plays the same evaluation.

Still editable: the feedback policy and its two switches. You can decide after the fact to show the explanation with the results, or to hide the key.

!!! warning
    A student who has started keeps the version of each question they started with. If a key turns out to be wrong, fix the question in its pool, publish it, then use **Re-grade this question** in the grading panel against the new version. Do not delete and recreate the evaluation: its attempts go with it.

## Organising a make-up

**Organise a make-up**, in an exam's **Actions** menu, in any state of the exam, creates a new exam in the same classroom for the students you tick. The dialog lists the students who did not hand the exam in, and those you excused: the excused are ticked by default (an absence announced before the exam is sat can be prepared too, with nobody ticked yet), and each row shows the student's state on the exam (**Excused**, **Absent**, **Points set**, **Not handed in**). Ticking a student whose absence or points are recorded on the exam shows a warning: nothing is written back to the original exam, so that absence or grade stays and still counts.

The make-up starts as a draft with the exam's questions, its settings and its gradebook column's settings, and its page opens once created: change its questions before it opens, since the students who sat the first exam may share them. Its students are its **Students concerned** (see [Advanced options](#advanced-options)); it has its own gradebook column, and the classroom list shows it with a person icon and the number of students.

While a make-up sharing its questions is not over, the original exam's **Show the expected answer** and **Practice after the due date** switches, and the confirmation of **Publish results** with the key, name it in a warning. Nothing is refused: you decide when the questions may be shown.

## Printing the exam on paper

**Export…**, in the evaluation's menu, downloads the **Hand-out** to print and the **Statement with answer key**, as PDF, Markdown or JSON. A paper copy is typed back in with **Enter a paper copy**, on the student's row of the live dashboard or of the results.

### Variants

When the questions or the choices are shuffled, or a question is [parameterized](parameterized-questions.md), the sheet offers **Variants**: from 1 to 26 papers, lettered A to Z, each in its own order and with its own numbers, so that neighbours do not hold the same sheet. Set their number with **−** and **+**; **Variant** then picks what the downloads hold: **All variants** in one PDF, each starting on a right-hand page, or one variant in any format. With several variants, every page reads "Variant C · p. 2/4", and the key of a variant matches that variant's hand-out only. A student printing a past series always gets variant A, without a label.

**Redraw** gives every variant a new order and new numbers: papers already printed no longer match, so print them again. Once the exam has opened, its waiting room included, Redraw and fewer variants are refused: a printed stack may already be in the students' hands. More variants are still possible, and an exam moved back to draft frees them again.

When you enter a paper copy of an exam with several variants, the dialog first asks for the copy's variant, the letter in the footer of its pages; the entry shows that variant's paper and is graded against its key.
