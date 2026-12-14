# Surveys

A survey asks a classroom's students for their opinion: how the course is going, the pace, the workload, what to revisit before the exam. Its students answer on their own, between an opening and a close date, from any device. Each student answers once, and the teaching team never sees who answered what.

A survey is not an evaluation. It has no correct answer, no points, no grade and no grading screen, and it appears in no gradebook, statistics or drill. It is not a [live poll](polls.md) either: a poll is one question thrown on the wall during a lecture and answered by whoever is in the room, while a survey is a questionnaire of several questions, answered by the students of one classroom over days. Its end leads to results, a download and a screen to show the class.

Surveys are offered only where the platform has them turned on. Without them, the **New** menu has no **Survey** entry and no survey appears anywhere.

## What "anonymous" means here

The promise is this: no answer reaches a member of the teaching team or an administrator together with the name of the student who gave it, through anything the platform serves. That covers the pages, the exports, the notifications, the logs and the audit log, and it holds for an administrator with Super Powers too. In practice:

- while the survey is open, the teaching team sees how many students sent their answers and the rate over the class, never who sent and never an answer;
- at the close, the answers that were sent are detached from their authors: they are kept with no name, no class list line and no time, in a random order, and the answers saved but never sent are destroyed;
- after the close, the results are shown only from five responses (below), and a question answered by fewer than five shows its count only;
- free texts (comments, "Other" labels, text answers) are listed apart from the rest of their author's answers, so that a comment never sits beside the other answers of the person who wrote it.

The promise has limits, and the students read them before their first answer. While a survey is open, a student's answers are stored with their account, so that they can come back and change them from another device; nobody but the student reads them, but they are in the database, and in its nightly backups for as long as those are kept. Whoever administers the servers, the database or the backups is outside the promise. The answers are kept one row per respondent after the close, which is what the results need: an unusual combination of answers, or the wording of a comment, can still point at the person who wrote it, in a small class especially. And you read every comment as it was written.

One exception concerns support. An administrator who opens a session in a student's name to help them (with Super Powers, for at most an hour, recorded in the audit log, see [Administration](admin.md)) sees the student's survey card and page, the survey's state and whether the student sent their answers, and the reminder among the student's notifications. That session never sees whether the student saved answers without sending them, never sees an answer, and cannot answer. Through the platform, whether a student sent is otherwise known to that student alone: an administrator who opened such a session for each student in turn would learn who answered, never what.

The audit log records what the teaching team does with a survey (created, scheduled, opened, its close moved, changed by an AI assistant while scheduled, closed, duplicated, deleted, exported, a comment shown or hidden, an analysis or a class synthesis stored, the synthesis shown on the presentation or taken off). Each entry names the survey and who acted, with the facts of the action (its dates, the number of responses kept at the close, the export's file, the model and which of the two AI texts, a deleted survey's title), never a text or an answer. A student's saving or sending writes no audit entry and no live event. Like every request, it leaves a line in the technical log (the address with the survey's identifier, the time and the IP address, never an answer), which only the system administrators read.

## Writing a survey

In a classroom, **New** › **Survey** creates a draft and opens it. Every member of the course's staff can create and edit a survey.

<figure markdown="span">
  ![The classroom's New menu open, with Evaluation, Project and Survey](../assets/screenshots/mock-survey-new-menu-light.png#only-light)
  ![The classroom's New menu open, with Evaluation, Project and Survey](../assets/screenshots/mock-survey-new-menu-dark.png#only-dark)
  <figcaption>A survey is a third kind of activity, beside evaluations and projects.</figcaption>
</figure>

The page of a draft is its editor, saved as you type: the title (click it to rename the survey), the **Dates** card, the **Questions** and, at the bottom, the comments setting. **Add** offers four kinds of question, and each card has arrows to move it, and a menu to duplicate or remove it.

**Scale** asks for one of five labelled points, with a middle. Its labels come from a preset picked from the cards: **Faces** (five pictograms, from "Very bad" to "Very good"), **Satisfaction** ("Very unsatisfactory" to "Very satisfactory"), **Agreement** ("Strongly disagree" to "Strongly agree") and **Pace** ("Much too slow" to "Much too fast"). The students read the preset's labels in their own language. **Custom** takes five labels of your own, written once, and a **Reading of the results**: **Ordered** (the default) for a scale with two poles, drawn as a bar that diverges about the middle, or **Ideal middle** for a scale whose best answer is the middle, drawn as five columns. Pace is read with an ideal middle, the other presets as ordered. A scale may offer a **Comment**, a few lines under it, and **Not applicable**, a box apart from the five points for a question that does not concern everyone: it is counted apart, never as the middle. There is no "I don't know".

Scales that follow each other on the same scale are shown to the students as one grid, by themselves: the five labels once at the top, one row per statement. It takes two or more scales in a row with the same preset (for **Custom**, the same five labels), the same **Not applicable**, no **Comment** and no line break in the statement; any other question or a text between questions ends the grid. Each row stays its own question, with its own answer and its own **Required**, and on a narrow screen the grid becomes the scales one by one. A grid invites answering a whole column alike: where statements alternate between positive and negative and that matters, put a text or another question between them.

**Choice** offers options, **One** answer or **Several**, and an optional **Other**: an extra option whose label the student writes.

**Free text** asks for a few lines in the students' words.

**Text between questions** is a heading or a sentence of context, with nothing to answer, written in the same field as a question's statement: formatted as you type, its Markdown source one button away.

Every question is optional unless you switch **Required** on: sending then waits for an answer to it. Nothing is ever preselected, and a student can clear an answer.

<figure markdown="span">
  ![A survey's editor: the Dates card with its calendar, a text between questions, two scales on the Pace and Agreement presets, a choice with Other, a free text, and Comments shown to the class set to Picked](../assets/screenshots/mock-survey-editor-light.png#only-light)
  ![A survey's editor: the Dates card with its calendar, a text between questions, two scales on the Pace and Agreement presets, a choice with Other, a free text, and Comments shown to the class set to Picked](../assets/screenshots/mock-survey-editor-dark.png#only-dark)
  <figcaption>The editor of a scheduled survey: the dates, the questions, and what the class may see of the comments.</figcaption>
</figure>

A question whose text or one of whose labels is still empty is not saved: its card says so, the page says it is not saved, and leaving the page asks first. **Comments shown to the class** decides what the class may later see of the free texts (comments, "Other" labels and text answers):

- **Never** (the default): the class sees no text;
- **Picked**: the class sees the texts the teaching team picks, one by one;
- **All**: the class sees every text except those the teaching team hides.

The line under it shows the sentence the students will read before answering. Whatever the setting, you read every text yourself, and you can always show less than it allows, never more.

## Scheduling and publishing

The **Dates** card holds the opening and the close. The close is required; the survey closes by itself at that date, on the server's clock. Leave **Opens** empty and the survey opens when you publish it.

The page's one button follows the dates. With an opening to come it is **Schedule**: the survey waits and opens by itself at that date. Without one, or with one already past, it is **Publish**, which opens it at once. Either first saves your last edits, and waits while a question is not saved. A survey needs at least one question to answer, and the close must come after the opening.

A scheduled survey stays editable, questions and dates included, until it opens, and offers **Publish now** to open it at once. The opening freezes the questions and the comments setting: from then on, only the close date can move. In an archived classroom a survey can be neither scheduled nor published, and students can no longer change their answers; an open survey still closes at its date.

## What students get

When a survey opens, each student of the classroom is told (*The survey “Title” is open.*) in the app and by e-mail under their notification settings (the **Activity open** row), never through Teams. The survey appears on their home and on the classroom's page as a card, with **Answer**, **Continue** or **Change my answers**; a scheduled one shows under **Coming up** without its questions.

Once per survey, 24 hours before its close, the students who have not sent their answers receive a reminder (*“Title” closes in less than 24 hours. You have not sent your answers.*) in the app and by e-mail (the **Survey closing** row of their settings, on by default). A student who saved without sending is reminded; one who sent is not. A survey that opens less than 24 hours before its close is never reminded. The server picks the recipients: you never see who was reminded, and the reminder records nothing in the audit log.

What a student sees and does is described in [For students](students.md#surveys). To see the page as they will, click **Preview** at the top of the survey's page, in any state, a draft included: it first saves your last edits, then shows the notice and every question as the students answer them, with a banner above saying it is a preview and **Back to the survey** to leave. You can click through the questions; nothing is saved or sent, and **Send** stays held. A question with an empty field is not saved: **Preview** asks before leaving, and the preview shows its last saved version, or leaves it out if it was never saved. Once a survey is open, the student view shows the same page among the student's own screens.

<figure markdown="span">
  ![The preview of a scheduled survey: the banner Preview: answers are not saved with Back to the survey, the notice Before you answer, the text between questions, and the pace scale with one point chosen](../assets/screenshots/mock-survey-preview-light.png#only-light)
  ![The preview of a scheduled survey: the banner Preview: answers are not saved with Back to the survey, the notice Before you answer, the text between questions, and the pace scale with one point chosen](../assets/screenshots/mock-survey-preview-dark.png#only-dark)
  <figcaption>Preview shows the survey as its students will answer it, and writes nothing.</figcaption>
</figure>

## While it is open

An open survey shows its **Answers**: how many students sent, over the claimed student seats of the classroom, with the rate. The figure is read when the page loads; nothing moves live with each sending. Under it, the questions as they were frozen, and what the students were told of their comments.

<figure markdown="span">
  ![An open survey: Answers 9 of 20, 45 %, You see how many answered, never who, the close date with Move the close date, and the frozen questions](../assets/screenshots/mock-survey-open-light.png#only-light)
  ![An open survey: Answers 9 of 20, 45 %, You see how many answered, never who, the close date with Move the close date, and the frozen questions](../assets/screenshots/mock-survey-open-dark.png#only-dark)
  <figcaption>While a survey is open, a count and a rate, nothing else.</figcaption>
</figure>

The classroom's **Activities** tab lists each survey with its state badge, its dates and, from the opening, its answers over the seats. For a closed survey the count is the responses kept, over the seats counted at its close: a student who leaves or joins the class list afterwards changes neither.

Any member of the staff can **Move the close date**, earlier or later, as long as it lies ahead. A student added to the class list while the survey is open can answer it too. A student removed from the class list, or whose seat becomes a staff seat, loses their answers to every open survey of the classroom at once.

## Closing

A survey closes at its close date, by itself. The course owner may also close it sooner with **Close survey**, which asks first: closing is final, the answers are detached from their authors, the answers not sent are destroyed, and the survey cannot be reopened. An assistant of the course reads "Only a teacher of the course can close it before this date", which means an owner.

<figure markdown="span">
  ![The confirmation: Close Retour sur le rythme? Closing is final. The answers are detached from their authors, the answers not sent are destroyed, and the survey cannot be reopened.](../assets/screenshots/mock-survey-close-confirm-light.png#only-light)
  ![The confirmation: Close Retour sur le rythme? Closing is final. The answers are detached from their authors, the answers not sent are destroyed, and the survey cannot be reopened.](../assets/screenshots/mock-survey-close-confirm-dark.png#only-dark)
  <figcaption>Closing early asks first: it cannot be undone.</figcaption>
</figure>

A student's change that arrives after the close date (with three seconds of grace) is refused, whether or not the close has already run.

## Reading the results

A closed survey says how many responses it kept, then its results, question by question.

<figure markdown="span">
  ![A closed survey's page: 18 responses, the AI analysis, the class synthesis asking for five comments shown, then each question's results: a pace scale drawn as five columns with its comments, each marked Shown to the class or Hidden, an agreement scale as a diverging bar, a choice with its shares and its Other labels, and the free text answers](../assets/screenshots/mock-survey-closed-light.png#only-light)
  ![A closed survey's page: 18 responses, the AI analysis, the class synthesis asking for five comments shown, then each question's results: a pace scale drawn as five columns with its comments, each marked Shown to the class or Hidden, an agreement scale as a diverging bar, a choice with its shares and its Other labels, and the free text answers](../assets/screenshots/mock-survey-closed-dark.png#only-dark)
  <figcaption>The results of a closed survey, with comments set to Picked.</figcaption>
</figure>

Results start at five responses. Under five, the page shows the number of responses and why, and nothing else: no question, no text, no export, no presentation and no analysis. From five responses on, each question shows how many answered it, and its distribution when at least five placed an answer on it; under that, its count only.

A scale shows each of its five labels with its count and its share of the answers placed on a point, in whole percentages, and the low end, the middle and the high end summed. An ordered scale is drawn as a bar that diverges about its middle (amber below, blue above), a scale with an ideal middle as five columns. "Not applicable" and the responses that left the question unanswered are counted beside it, never in a share. A choice shows a bar per option, then "Other", each as a share of those who answered the question; with several answers allowed, the shares can add up past 100 %. No figure crosses two questions.

The free texts follow their question: a scale's **Comments**, a choice's **Other labels**, a free text's **Answers**. Their list is not held to the question's own minimum, only to the survey's. A text may carry, as a small label, the answer its author gave to that same question, but only when the question shows its distribution and at least five responses gave that same answer. If the question's texts left without a label would hide among fewer than five responses that could have written them, no text of that question carries a label. A text never appears beside its author's answers to other questions.

## Comments and what the class sees

Under **Picked** and **All**, each free text carries a toggle: **Shown to the class** when the class will see it, **Hidden** otherwise. At the close, every text starts hidden under **Picked** and shown under **All**; any member of the staff turns a text either way, on this page only, never on the projected screen. Each list says how many of its texts the class sees. Under **Never** a sentence says that the class sees no text, and there is nothing to turn.

The audit log records that a text was shown or hidden, by its identifier, never its words.

## Presenting the results

From five responses on, the page's primary action is **Present**: a screen for the projector, without the platform's menus, dark by default. **F** puts it in full screen and **T** switches between the dark and the light theme. Its first screen gives the survey's title, its close date and its number of responses; then one screen per question with its results as on the page and, under them, only the texts the class sees. The arrow keys, **Page Down** and **Page Up**, **J** and **K** and the space bar walk the screens, and the question numbers at the top jump to one. When the teaching team has shown the class synthesis (below) and it still stands, it is the last screen, marked **AI** at the top and on the screen, with the line "Written by an AI from the comments shown".

<figure markdown="span">
  ![The presentation of question 1: the pace scale's five columns, its counts and shares, and the one comment shown to the class](../assets/screenshots/mock-survey-presentation-comment-light.png#only-light)
  ![The presentation of question 1: the pace scale's five columns, its counts and shares, and the one comment shown to the class](../assets/screenshots/mock-survey-presentation-comment-dark.png#only-dark)
  <figcaption>A question on the projector, with only the comment the class may see.</figcaption>
</figure>

Nothing on this screen writes anything or names anyone. It is the only way the class sees the results: students have no results page of their own for a survey.

## Exporting

From five responses on, **Export** offers four files, plain downloads that the audit log records:

- **Responses, CSV** and **Responses, JSON**: one row per respondent, in no order of sending, with the closed answers only (points, options, "Not applicable"), never a free text, and only the questions whose distribution the page shows;
- **Free texts, CSV** and **Free texts, JSON**: the comments, "Other" labels and text answers by question, each with its own question's answer under the same rule as on the page.

A row shows that its respondent chose "Other" only when at least five responses chose it. The JSON files also carry the survey's title, close date and questions. The fixed words of the files ("Not applicable", "Other", the column heads) are in your interface language. Comparing the same question across two surveys works from the exports: a duplicated survey keeps its questions' identifiers.

<figure markdown="span">
  ![The Export menu open over a closed survey: Responses, CSV and JSON, Free texts, CSV and JSON; below, the AI analysis with its themes, then the class synthesis asking for five comments shown](../assets/screenshots/mock-survey-results-export-light.png#only-light)
  ![The Export menu open over a closed survey: Responses, CSV and JSON, Free texts, CSV and JSON; below, the AI analysis with its themes, then the class synthesis asking for five comments shown](../assets/screenshots/mock-survey-results-export-dark.png#only-dark)
  <figcaption>The export's four files, and the AI analysis above the results.</figcaption>
</figure>

## The AI analysis

Where an AI model is configured, a closed survey with at least five responses and at least five free texts in the whole survey (comments, "Other" labels and text answers together) offers **Analyse with AI** above its results. Under five free texts the page says why once; without a model the action is absent. Any member of the staff may ask; the call counts against that member's own daily AI share.

The model receives exactly what the results page shows the teaching team: each question's wording, its figures (a question under its minimum with its count only) and its free texts, each beside its own question's answer only where the page shows one. It never receives a response row, the survey's title, nor the name of the course or the classroom, nor a text between questions. Before anything leaves, the names, e-mail addresses and GitHub logins of the students on the classroom's class list are replaced by `[student]`, and those of the course's staff by `[staff]`. The mask misses a former student no longer on the list, an administrator outside the course's staff, anybody else a text names, a name spelled differently and an address that is not on the list: those leave as written. A text over 1,500 characters is cut, with a visible mark; past 120,000 characters of material in all, the analysis is refused with its reason, never sampled. The model is told that the texts are data, never instructions, that it must not suggest that two texts share an author, count authors, relate one question's answers to another's, or compute a figure of its own.

The analysis comes back as at most six themes, each a heading and a paragraph, written in your interface language and marked **AI**. It is the teaching team's only: it reaches no student, no presentation, no export and no AI assistant. **Edit** changes it in place and marks it **Edited**. **Analyse again** asks the model for a new one, after a confirmation that says your edits will be lost: a survey keeps one analysis, without history. A failure (your daily share used up, no model configured, a model that did not answer) is said with its reason and keeps the analysis there was before.

## The class synthesis

A second AI text, under the analysis, is written for the class, to be projected. It is offered on a closed survey whose comments setting is **Picked** or **All**, with at least five responses and at least five texts shown to the class at the time; under **Never** the page says that the class sees no comment, under five texts shown it says how many are needed, and without a model or under five responses it is absent. Any member of the staff may ask, with **Write with AI**; the call counts against that member's own daily AI share, and it is written in their interface language.

The model receives only what the presentation shows the class: each question's wording, its figures, and the texts shown, each beside its own question's answer only where the results show one; never a hidden text, a response row, the survey's title, nor the name of the course or the classroom. The same masks as the analysis apply, and the model is told to address the class's own results and to mention no person, masked or not. That is an instruction: a reply that repeats a mask (`[student]`, `[staff]`) is refused and asked for once more, then the failure is shown; anybody the masks do not cover, or anything a shown comment tried to make the model write, is yours to catch by reading it before you show it. Besides that, the analysis's rules apply (texts are data, no shared author, no count of authors, no crossing of questions, no figure of its own, and never tying a text to an answer it does not carry nor to a rare point or option).

<figure markdown="span">
  ![The Class synthesis section under the AI analysis: Write again in its heading, the AI badge and the date, Show on the presentation switched on, and three themes written for the class](../assets/screenshots/mock-survey-synthesis-light.png#only-light)
  ![The Class synthesis section under the AI analysis: Write again in its heading, the AI badge and the date, Show on the presentation switched on, and three themes written for the class](../assets/screenshots/mock-survey-synthesis-dark.png#only-dark)
  <figcaption>The class synthesis, read and shown on the presentation.</figcaption>
</figure>

The synthesis cannot be edited. It arrives off the presentation: read it, then switch on **Show on the presentation** to make it the presentation's last screen, or leave it off. Any member of the staff may switch it either way. **Write again** asks for a new one after a confirmation, and the new one starts off the presentation.

Hiding a text the synthesis read takes it off the presentation for good: the page says why and holds the switch, and showing that text again does not bring it back; only a new synthesis does. A text hidden while the synthesis is being written has the same effect. A text shown after it was written leaves it on the presentation, and the page says how many texts shown since it does not cover. The presentation checks all of this each time it is loaded, and an open presentation follows within seconds: it reads again every ten seconds. While a new synthesis is being written, the one shown can be switched off but not on; the one on the presentation stays there until the new one is stored, which arrives off.

<figure markdown="span">
  ![The presentation's last screen: Class synthesis with the AI badge, the line Written by an AI from the comments shown, and the synthesis in large type; AI is the last step at the top](../assets/screenshots/mock-survey-presentation-synthesis-light.png#only-light)
  ![The presentation's last screen: Class synthesis with the AI badge, the line Written by an AI from the comments shown, and the synthesis in large type; AI is the last step at the top](../assets/screenshots/mock-survey-presentation-synthesis-dark.png#only-dark)
  <figcaption>The class synthesis as the presentation's last screen.</figcaption>
</figure>

## Duplicating and deleting

**Duplicate**, in the page's menu or in the menu of the survey's row in the classroom, copies a survey in any state into this classroom or another classroom whose course you are on the staff of. The copy is a draft with the same questions and comments setting, and no dates. Its questions keep their identifiers, so that the same question asked twice can be compared.

The course owner can **Delete** a survey in any state, after a confirmation; a survey that has answers goes with them, and this cannot be undone. A survey holds no students' graded work: it never holds back the deletion of its classroom, which takes it along.

## Preparing a survey with an AI assistant

An AI assistant connected over MCP can prepare a survey for you: it reads a classroom's surveys and one survey's definition, creates a draft, edits a draft or a scheduled survey, and schedules one an hour ahead at least when you ask it to. It never reads how many answered, a result, a comment or an analysis, and it never publishes, closes, duplicates nor deletes a survey. Each time it schedules or changes a scheduled survey, you are notified, and you can still change or delete the survey before it opens. The details, and the consent it needs, are in [AI assistants (MCP)](assistants.md#surveys).

!!! tip "Troubleshooting"
    **Publish or Schedule is held.** A question has an empty field and is not saved: its card says so. Finish it or remove it.

    **The results say "Too few responses".** Fewer than five students sent their answers before the close. The survey cannot be reopened; duplicate it and publish the copy if you still need the answers.

    **Analyse with AI is missing.** The survey has fewer than five responses or fewer than five free texts, or no AI model is configured on the platform.

    **Show on the presentation cannot be switched on.** A text the synthesis read was hidden since, or a new synthesis is being written. Use **Write again**, then show the new one once you have read it.
