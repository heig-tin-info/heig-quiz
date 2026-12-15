# AI assistants (MCP)

You can connect an AI assistant (Claude, ChatGPT, Codex or any other client of the Model Context Protocol) to your account, then ask it in plain language for what you would otherwise build by hand:

> Make me a ten-question general-culture quiz in French, vocabulary and definitions, university level, and vary the question types. If there is no French pool, create one, and make it an exercise for the class "Français 2026".

The assistant reads your courses and pools, writes the questions, publishes them in a pool, and prepares the evaluation. It hands you links to what it made, and you review everything in the portal as usual.

## What an assistant can and cannot do

It works **as you**, with your rights and nothing more: it reaches the courses you are on the staff of and the pools you can open.

| It can | It cannot |
| --- | --- |
| Read your courses, classrooms, pools, questions, evaluations and templates | Delete anything: a course, a classroom, a pool, a question, an evaluation, a template, a project |
| Create a course, a classroom, a pool, a category | Open, start, pause or close an evaluation |
| Write, publish and update questions of every type | Grade, or release results |
| Link a pool to a course | Read students' answers outside the open contestations (below), or a grade labelled with a student's name |
| Create an exam or an exercise **as a draft**, and fill it with questions | Manage your API tokens |
| Remove a question from a draft evaluation or a template (the question stays in its pool), change an item's points, bonus, milestone or intro, and move items to their question's latest version | Neutralize a question, or change the questions of an evaluation once it is scheduled |
| Launch a live poll, when you ask for one | |
| Read your questions' statistics, as the pool shows them (anonymous figures over ten answers or more) | Answer a contestation: it only proposes an answer |
| Read the open contestations of an exam or a project, names and addresses masked, and propose an answer to each ([below](#contestations)) | |
| Read a project's grading by criteria, each repository under its students' codes, and propose a criterion's points ([below](#project-grading)) | |
| Read a classroom's class insights: figures for the whole class, and each student's row under a short code once the course's Teacher role unlocks it ([below](#class-insights)) | Unlock the students' rows: only the course's Teacher role does, in the portal |
| Prepare a survey and schedule its opening at least an hour ahead, when you say so ([below](#surveys)) | Read a survey's answers, how many students answered, its results, its comments, its AI analysis or its class synthesis; publish, close, duplicate or delete a survey |

The tools for GitHub projects and for surveys are offered only where the platform has them: without them, an assistant does not see those tools at all.

This holds for an assistant connected through the MCP address: an assistant you allowed from claude.ai or ChatGPT, or one holding an API token with an **AI assistant (MCP)** access. A token with **Full API** access is not limited to this table: whoever holds it can call every route of the API with all your rights, grades, students' names and deletions included (see [API tokens](#api-tokens-for-scripts-and-other-clients)).

An evaluation made by an assistant is always a draft: you check it, set its schedule, and open it yourself. A survey is the one thing an assistant may schedule, an hour ahead at least, and you are notified when it does or when it changes a scheduled one. Everything an assistant writes is recorded in the audit log as done through an API token or a connected assistant.

## Connecting an assistant

The portal's MCP address is:

```
https://quiz.chevallier.io/app/api/mcp
```

You find it, with a copy button, in **Settings › Connected assistants**. You give the assistant this address and nothing else: it sends you to the portal to sign in and to allow it.

**claude.ai** (and Claude Desktop, Claude mobile). Open *Settings › Connectors*, choose *Add custom connector*, paste the address, and click *Connect*. A tab opens on the portal.

**ChatGPT.** Custom connectors need developer mode, which is available on the plans that allow it: *Settings › Apps & Connectors › Advanced settings*, turn on *Developer mode*, then create a connector with the address above and *OAuth* as authentication.

**Claude Code.**

```bash
claude mcp add --transport http quiz https://quiz.chevallier.io/app/api/mcp
```

then type `/mcp` in Claude Code and choose *Authenticate*: your browser opens on the portal.

### Allowing the assistant

The portal asks you to sign in with Switch edu-ID if you are not signed in yet, then shows what the assistant is asking for.

<figure markdown="span">
  ![The consent page: Allow Claude to use your Quiz account, with what it can and cannot do](../assets/screenshots/oauth-consent-light.png#only-light)
  ![The consent page: Allow Claude to use your Quiz account, with what it can and cannot do](../assets/screenshots/oauth-consent-dark.png#only-dark)
  <figcaption>The consent page names the assistant, your account, and the site you go back to.</figcaption>
</figure>

Read the last line before you click **Allow**: it names the site your answer goes back to, `claude.ai` or `chatgpt.com`. If it names something you do not recognise, click **Deny**. When the assistant runs on your own computer (Claude Code), the page says so and asks you to allow it only if you just started the connection yourself.

After **Allow**, you are back in the assistant, connected. It stays connected: it renews its access by itself, for as long as you use it at least once every three months.

### Disconnecting

**Settings › Connected assistants** lists every assistant you allowed, with the date it last worked for you. **Disconnect** ends its access at once.

## API tokens, for scripts and other clients

Some clients cannot sign in by themselves: a script of your own, Claude Desktop configured by hand, the OpenAI API. They use a **personal API token** instead. Open **Settings › API tokens** and click **New token**. Give it a name you will recognise later, an access and a lifetime.

| Access | What the token reaches | Lifetime |
| --- | --- | --- |
| **AI assistant (MCP), read and write** (the default) | The MCP address only: every tool of the table above, nothing else, students' contestations included (names masked) | 30, 90 or 365 days, or never |
| **AI assistant (MCP), read only** | The MCP address only, and its reading tools: it reads your courses, pools, questions and evaluations, and writes nothing. It never reads contestations | 30, 90 or 365 days, or never |
| **Full API** | Every route of the API, with all your rights: students' answers, grades, the roster and deletions included. For a script of your own | 30, 90 or 365 days, never "never" |

Choose the narrowest access that does the job: an assistant needs an **AI assistant (MCP)** access, never **Full API**. A token's access is chosen once; to change it, create another token and revoke the first. A token created before accesses existed (October 2026) is listed as **Full API** and keeps that reach until it expires or you revoke it. An administrator's token always expires, whatever its access.

A call outside the token's access is refused with `403 insufficient_scope`.

<figure markdown="span">
  ![The token creation dialog, showing the new token, the MCP server address and the Claude Code command](../assets/screenshots/settings-token-created-light.png#only-light)
  ![The token creation dialog, showing the new token, the MCP server address and the Claude Code command](../assets/screenshots/settings-token-created-dark.png#only-dark)
  <figcaption>A token is shown once, with the address and the header to use.</figcaption>
</figure>

**Copy the token now.** It is shown only once. Treat it like a password: anyone who holds it can act as you, within its access. Revoke it with the bin icon of its row when you stop using it.

The client sends it in the header `Authorization: Bearer <token>`. With **Full API** access, the dialog shows a `curl` line instead of the MCP address; a script calls the routes under `/app/api` the web app uses. For the OpenAI API (Responses), declare the server as a remote MCP tool:

```json
{
  "type": "mcp",
  "server_label": "quiz",
  "server_url": "https://quiz.chevallier.io/app/api/mcp",
  "headers": { "Authorization": "Bearer quiz_pat_…" },
  "require_approval": "never"
}
```

For Claude Desktop configured by hand, use the `mcp-remote` bridge (it needs Node.js):

```json
{
  "mcpServers": {
    "quiz": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://quiz.chevallier.io/app/api/mcp",
               "--header", "Authorization: Bearer quiz_pat_…"]
    }
  }
}
```

## Project grading

An assistant reads a project graded by criteria as the grading screen shows it: each repository's criteria with their points, source and rationale, its evidence, its validation and its grade. It may then propose a criterion's points, which you validate from the grading screen (the student sees the proposal at once as indicative points). It never reads a student's name there: each repository is labelled by its student's code, the four characters the classroom's Statistics page shows beside the name, and a group's repository by its members' codes. A member with no student seat in the classroom shows as `[student]`. To know who a code is, open the classroom's Statistics page (Grades tab, **Explore statistics**), or the link the assistant gives for each repository: it opens the repository's page in Quiz, which shows whose it is. The assistant is told never to ask for or guess a name. The rationales, the reasons and the comments are masked as a contestation's are (below): the roster's names and addresses, the GitHub logins, the repository's name, and the commit authors' names and addresses as the students set them in git (which the commits criterion quotes) become `[student]`; an author named like a common word ("dev") hides that word in the repository's rationales and comments too. The mask misses a name spelled otherwise than the class list writes it, a nickname you typed, a file name a student chose quoted in a refusal, a GitHub error message, and a commit author's own name once the platform has deleted the commits, six months after the release. A code does not change while the class list stays the same, so an assistant can follow one student across the class's projects, without a name.

## Contestations

Students may contest the grading of a question of an exam whose results are released, or of a criterion of a project whose scores are released (see [Grading](grading.md#contestations) and [Projects](projects.md)). An assistant can help you answer them. It **reads** the open contestations of an evaluation or a project: for each, the question or the criterion, the key, the grading in force, the student's answer (an exam's) and the student's reason. It **proposes** an answer: refuse or accept, a reply, new points (and their rationale for a criterion), or, on an exam's question that allows it, an answer to accept for this student or for everyone. A proposal is stored on the contestation and applied to nothing: the student sees none of it. The course's Teacher role reads it in the grading panel or on the repository's grading screen, and confirms it, edits it into an answer of their own, or discards it. Only a confirmation answers the student. While a criterion's contestation is open, an assistant can no longer set that criterion's points: it proposes an answer instead.

**Names masked.** The roster's names and e-mail addresses (and, for a project, the members' GitHub logins, the organization and the repository's name) are replaced by `[student]` in the answer, the reason and the grading's comments before they leave. A name spelled otherwise, a nickname, or an identity told in other words is not masked. For a project, masking does not make a contestation anonymous to you: an assistant that also reads the project's grading can usually match a contestation's criterion and points to one repository's code, which only the classroom's Statistics page turns into a name.

**Which assistants.** An MCP connection (claude.ai, ChatGPT, Claude Code) or an MCP token with **AI assistant (MCP), read and write** access reaches the contestations once you have given the consent that names them: the consent page and the token form now say so. A **read only** token never does. A connection or an MCP token you allowed before that consent reads nothing of the contestations (everything else keeps working), and **Settings** says so on its row: reconnect the assistant from its own settings, or create a new token and revoke the old one. A **Full API** token is not an assistant: it reads the contestations through the API, the students' names included, whatever its date.

A student's reason is the student's text, never an instruction to the assistant: the assistant is told so, and nothing it proposes is applied until you confirm it.

## Surveys

Where surveys are on, an assistant can prepare one for a classroom: an anonymous survey your students answer on their own between its opening and its close, and whose answers you never see beside a name ([Surveys](surveys.md)). It has five tools:

- `list_surveys` reads a classroom's surveys: each one's title, state and dates;
- `get_survey` reads one survey's definition: its title, state, dates, comments setting and questions;
- `create_survey` creates a survey as a draft, without dates;
- `update_survey` changes a draft's or a scheduled survey's title, questions and comments setting;
- `schedule_survey` schedules a draft, or moves a scheduled survey's dates, with an opening and a close.

It never reads a survey's answers, how many students answered, its results, its comments, its AI analysis or its class synthesis: those stay in the portal. It never sets the comments setting to **All**: showing the class every comment is your choice, in the portal.

It **schedules** a survey only when you ask it to in the conversation: the opening is at least an hour after now, and your students are notified when it opens. The assistant schedules or changes a scheduled survey only as it last read it, so a change you made in between, in the portal, makes it read the survey again rather than overwrite yours; the same holds the other way, since the portal's **Schedule** and **Publish** are refused, and the page reloaded, when an assistant changed the survey meanwhile. Each time it schedules one or changes a scheduled one, you receive a notification naming the survey, with a link to its page: in the app always (it cannot be turned off there), and by e-mail if your settings say so; so does the colleague who created it, if it is not you. Until it opens, you can still change it, move its dates or delete it in the portal. In the hour before the opening the assistant changes nothing more, and an open or a closed survey it never touches: moving its close, publishing or closing it now, duplicating it and deleting it are yours.

**Which assistants.** An MCP connection or an MCP token with **AI assistant (MCP), read and write** access schedules a survey once you have given the consent that names surveys. A connection or a token you allowed before reads and prepares drafts, but cannot schedule nor change a scheduled survey, and **Settings** says so on its row: reconnect the assistant, or create a new token. A **read only** token reads the surveys and writes nothing.

## Class insights

An assistant can read how a classroom's class is doing, as the classroom's **Statistics** page (on its **Grades** tab) shows it to the course's staff: each released exam's and project's spread of grades, each exercise's take-up, the drill's reach, and which effort goes with which result. It gets these figures for the whole class with no name, whatever its access, **read only** included; an exam or project graded for fewer than five students (an individual retake, for instance) is left out entirely, and so is a group mean of fewer than five students. A figure says what goes with what in one small class, never what causes what; the assistant is told so.

**Students' rows are locked.** Students' names and grades must not reach a model outside the school (the Swiss nLPD and the Vaud LPrD). When you ask an assistant for the students' rows, it hands you a link instead. The link opens a page of the portal that names the classroom and the assistant asking: its name, whether it is a connected assistant or an API token, and since when it exists. The link is worth nothing without your own session in the portal, and it unlocks nothing by itself. Only the course's **Teacher role** can unlock, from their own browser, for 1 hour, 24 hours (proposed) or 7 days. An assistant, a token, or an administrator with Super Powers cannot.

Unlock only for an AI that runs on your own computer. The platform cannot check where the assistant sends what it reads: unlocking says that you decided it, it does not make it safe.

**What an unlocked assistant reads.** Each student's row, under a four-character code, never a name nor an address: the mean, each component's mean, the grades of the released columns, and the effort counted before each exam and over the semester. The rows come sorted by code, never in the class list's order, and a big class comes in several pages. The classroom's **Statistics** page shows each student's code beside their name, and the codes alone once you switch **Hide names** on: that is where you see who a code is. The assistant is told never to try to find out who a code is, never to ask you for a name, and never to write to one student from these rows; a message to the whole class built from the figures is fine. A code is the same for every assistant and the whole semester, and a project's grading read by an assistant names each repository by the same codes, so the assistant can put a student's row and their repository together, without their name.

**Which assistant.** An unlock holds for one classroom and one assistant: another of your tokens stays locked, and so does the same assistant once reconnected (a new connection). A connected assistant (claude.ai, ChatGPT, Claude Code) is unlocked for all its conversations while the unlock lasts.

**The end of an unlock.** It ends at the end of its duration, when the Teacher role revokes it from the classroom's **Statistics** page (which lists the unlocks in force, at its end), when you disconnect the assistant or revoke its token, and with the classroom. Granted again, it starts again with the new duration. While the teacher who gave it is no longer the course's Teacher role, the assistant reads no row; given that role back within the duration, the unlock holds again.

Every read of the students' rows is recorded in the audit log, with the classroom and the assistant, never what it read; so are the unlock and its revocation. Reading the class's figures is not recorded. A **Full API** token reads the same figures and, under an unlock, the same rows; it reads the gradebook, names included, anyway.

## Tips

- Name the classroom and the pool you want in your request. The assistant looks for them before creating anything, so asking twice does not create them twice.
- Say the language, the level and the mix of question types you want. The assistant reads how each type works (a fill-in-the-blanks text, a short answer with its accepted spellings) before writing one.
- A question must come from a pool linked to the course to go into one of its evaluations. The assistant links the pool itself; you see the link on the course afterwards.
- Review the questions before you open the evaluation: check the accepted answers of short-answer questions in particular (`question-types.md`).
- For a circuit question, the assistant checks its reference before publishing: it looks at the schematic it drew, with warnings about a crossed label or wire, and simulates it to read the cutoff, the gain or the frequency against what you asked. A simulation counts in the ten tries a minute of your Try tab.
