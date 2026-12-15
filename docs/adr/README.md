# Architecture decision records

Start here to find a decision without loading the whole archive. This is a
reading index, not another specification. Each record owns its rationale,
status and amendment history.

## Reading protocol

1. Read the relevant [specification chapter](../spec/README.md)
   and check [open questions](../spec/06-questions-ouvertes.md). Repository
   invariants are in `CLAUDE.md`; an unresolved conflict is not permission to
   change a product rule.
2. Pick a topic below. Read the record's **Status** before its **Decision**,
   then follow its named amendments. A later record overrides only the scope
   it explicitly changes; a higher number alone establishes no precedence.
3. Consolidated records put the current rule first and link to historical
   snapshots only for rationale or old section references. Do not load `history/`
   by default. In other records, follow the Reading map when present. Cite the
   full file and section when handing work to another agent.
4. **Accepted is a decision state, not a deployment state.** Check the code
   and tests for implementation. Delivery since the merge is tracked in
   `changes/` (one entry per pull request), and, for the remaining M6 and L
   tasks, in [merge progress](../merge/PROGRESS.md). Imported
   records describe heig-classroom until their Quiz status/addendum adapts them;
   its `GR-`, `GH-`, `AU-` and `NFR-` IDs are not Quiz requirement IDs.

## Topics

Each record appears once below. Cross-topic dependencies live in the records,
so this index does not duplicate their status or maintain a second dependency graph.

### Platform and operations

- [ADR-001 — Modular monolith, single process, optional `WORKER_MODE` split](ADR-001-monolithe-modulaire.md)
- [ADR-002 — Node.js + TypeScript + Fastify backend](ADR-002-stack-backend-fastify.md)
- [ADR-003 — PostgreSQL as the only stateful component, access through an isolated Drizzle ORM](ADR-003-postgresql-drizzle.md)
- [ADR-004 — pg-boss job queue on Postgres](ADR-004-jobs-pg-boss.md)
- [ADR-005 — SSE rather than WebSocket, without `Last-Event-ID` replay](ADR-005-sse-sans-websocket.md)
- [ADR-006 — Deadlines through a single ticker-sweeper, no scheduled one-shot job](ADR-006-deadline-ticker.md)
- [ADR-008 — React + Vite SPA front end, own accessible primitives, no SSR](ADR-008-frontend-spa-react.md)
- [ADR-140 — Interface languages: German and Italian as translated languages, one locale registry](ADR-140-langues-de-l-interface.md)
- [ADR-094 — One scale for form controls: pill for one line, soft square for content](ADR-094-echelle-des-controles.md)
- [ADR-104 — One state grammar for the staff's badges: green open, amber awaited, blue scheduled, outline finished](ADR-104-badges-d-etat-unifies.md)
- [ADR-009 — Deployment on a single VM, Docker Compose, Caddy, provider and off-site backups](ADR-009-deploiement-vm-compose.md)
- [ADR-010 — Secrets outside the repository and outside the database, in an encrypted institutional vault](ADR-010-stockage-secrets.md)
- [ADR-011 — Reconciliation reuses the idempotent webhook handlers](ADR-011-reconciliation-par-les-handlers.md)
- [ADR-016 — The code runner on the codespace VM, behind Caddy, with a shared token](ADR-016-runner-sur-vm-separee.md)
- [ADR-101 — The runner's capacity is budgeted: a budget per request, aged grading, a cap per evaluation](ADR-101-budget-du-runner.md)
- [ADR-028 — A staging environment on the production VM, and promotion by sha](ADR-028-recette-sur-la-meme-vm.md)
- [ADR-030 — Notification channels and delivery rules](ADR-030-canaux-de-notification.md)
- [ADR-087 — What's new: one entry file per pull request, shown once after an update](ADR-087-nouveautes-de-la-plateforme.md)
- [ADR-105 — The training course: one per teacher, four missions on real screens, a progress card derived from the data](ADR-105-cours-d-initiation.md)
- [ADR-120 — A course's code is a free label, no longer unique on the platform](ADR-120-code-de-cours-non-unique.md)
- [ADR-093 — Festive touches: the logo dresses up on a few days of the year](ADR-093-touches-festives.md)
- [ADR-055 — The system status: one registry of health checks, a narrow `/healthz`, a backup report](ADR-055-etat-du-systeme.md)
- [ADR-107 — Platform activity for the administrator: hours of activity per person, read in aggregate only, kept eight days](ADR-107-activite-de-la-plateforme.md)
- [ADR-065 — Connection recovery without reloading student work](ADR-065-reconnection-overlay.md)
- [ADR-110 — The client's version after a deploy: old chunks kept, the new build taken at a safe moment](ADR-110-version-du-client-apres-un-deploiement.md)

### Identity, access and exam confinement

- [ADR-013 — Pool sharing: three roles, one resolution order, succession by seniority](ADR-013-partage-des-pools.md)
- [ADR-095 — Public pool catalogue: subscriptions, read-only course links, unpublishing](ADR-095-catalogue-des-banques-publiques.md)
- [ADR-018 — The real student view and stateless preview](ADR-018-vue-etudiant-reelle.md)
- [ADR-022 — Personal API tokens, and an MCP server that is one more client of the API](ADR-022-jetons-api-et-serveur-mcp.md)
- [ADR-023 — The portal is its own OAuth 2.1 server, so claude.ai and ChatGPT can sign in](ADR-023-serveur-oauth-pour-mcp.md)
- [ADR-113 — Scopes of personal API tokens: MCP by default, the whole API only when asked for and always expiring](ADR-113-portee-des-jetons-personnels.md)
- [ADR-027 — Launch tickets and typed sessions (Safe Exam Browser first)](ADR-027-tickets-de-lancement-et-sessions-typees.md)
- [ADR-034 — Acting as a student: a one-time link, an `impersonation` session, read-only in production](ADR-034-agir-en-tant-qu-etudiant.md)
- [ADR-051 — Attested kiosk stations, paired from the student's phone, beside Safe Exam Browser](ADR-051-postes-kiosque-attestes.md)
- [ADR-089 — Kiosk stations for the online workspace: the station stays on Quiz and frames the portal](ADR-089-kiosque-pour-l-espace-de-travail.md)
- [ADR-053 — Removing the entry codes: the classroom join code and the evaluation access code](ADR-053-retrait-des-codes-d-entree.md)
- [ADR-054 — Super Powers: an admin reaches everyone's content for one hour, on request](ADR-054-super-powers-admin.md)
- [ADR-068 — Course staff roles: owner and assistant](ADR-068-roles-de-l-equipe-du-cours.md)
- [ADR-141 — Deleting what holds students' work is refused; the archive instead](ADR-141-refus-de-supprimer-le-travail-des-etudiants.md)
- [ADR-061 — Login adoption of the accounts imported from heig-classroom](ADR-061-adoption-des-comptes-importes.md)
- [ADR-111 — Login admission: an account is created only for a member of a listed institution or an invited person](ADR-111-admission-a-la-connexion.md)
- [ADR-112 — A person's data export: their own student views gathered in one file, plus three account rows](ADR-112-export-des-donnees-personnelles.md)
- [ADR-117 — Account pseudonymization and the inactivity lifecycle](ADR-117-pseudonymisation-d-un-compte-sur-demande.md)
- [ADR-133 — Finding a student already on the platform: a search within the teacher's school](ADR-133-trouver-un-etudiant-deja-sur-la-plateforme.md)

### Question authoring and types

- [ADR-015 — The browser executes, the server grades: a `runtime` per code question, a command line per case](ADR-015-execution-navigateur-correction-serveur.md)
- [ADR-017 — Moving a question to another pool](ADR-017-deplacement-de-question.md)
- [ADR-019 — Grading a schematic by simulation, not by topology](ADR-019-simulation-de-circuit.md)
- [ADR-155 — Oscillators in a circuit question: a fast-pole op-amp, a start-up kick, no input, a periodic comparison](ADR-155-oscillateurs-de-circuit.md)
- [ADR-075 — The workspace question: an advanced exam question worked in the online workspace, collected by the server](ADR-075-question-espace-de-travail.md) (proposed)
- [ADR-021 — Code image: a variant of `code`, a target in the config, stdout graded whatever the exit](ADR-021-codeimage-variante-de-code.md)
- [ADR-024 — One locked editor, three student tools, a visible cooldown](ADR-024-editeur-verrouille-et-outils-etudiant.md)
- [ADR-096 — Extra files and compiler flags of a program question are public program inputs](ADR-096-fichiers-annexes-publics.md)
- [ADR-036 — Categorize: a new question type, sorting cards into columns](ADR-036-type-classement.md)
- [ADR-040 — Favourite stars on questions: a second per-user preference table](ADR-040-favoris-de-question.md)
- [ADR-046 — Diagram: one editor engine, one question type, eight notations](ADR-046-type-diagramme.md)
- [ADR-056 — Parameterized questions: variables drawn per attempt](ADR-056-questions-parametrees.md)
- [ADR-097 — Transmitted answer and stored answer: a student exchanges choices by displayed position](ADR-097-reponse-transmise-et-reponse-stockee.md)
- [ADR-081 — Concepts replace tags: one instance-wide, bilingual vocabulary, curated by the admin](ADR-081-vocabulaire-de-notions.md)
- [ADR-114 — Proposed relations between concepts: a deterministic pre-pass, then the model, accepted by selection](ADR-114-relations-proposees-entre-notions.md)
- [ADR-116 — The concept map of a pool: a concept counts what its click opens, one level of the hierarchy per view](ADR-116-carte-des-notions-d-une-banque.md)
- [ADR-083 — Frequency-domain stimuli for circuit](ADR-083-stimulus-frequentiel-de-circuit.md)
- [ADR-123 — Logic circuit question type, graded by an in-process simulator](ADR-123-type-circuit-logique.md)
- [ADR-099 — Regex matchers on RE2: linear matching, bounded programs, refused at publication only](ADR-099-moteur-re2-pour-les-expressions-regulieres.md)
- [ADR-102 — Mathematical expression answers: a math field, numerical equivalence, no CAS](ADR-102-type-expression-mathematique.md)
- [ADR-103 — Blocks: a block-programming question type, a warehouse robot graded by a pure interpreter](ADR-103-type-blocs.md)
- [ADR-109 — Each question type draws its own answer key for the debrief](ADR-109-cle-de-correction-par-type.md)
- [ADR-134 — SVG in questions: a strict check that refuses, an MCP upload tool](ADR-134-svg-dans-les-questions.md)
- [ADR-156 — A circuit reference written by its connections, routed by the MCP server; a preview and a simulation for the assistant](ADR-156-reference-de-circuit-par-connexions.md)
- [ADR-138 — Cloze labels: the dropdown blanks shown as labels dragged into the text](ADR-138-etiquettes-du-texte-a-trous.md)

### Evaluations, grading and practice

- [ADR-012 — Grade freezing: receipt time written synchronously, two-step freeze](ADR-012-gel-note-deux-temps.md)
- [ADR-014 — Live polls](ADR-014-sondages-en-direct.md)
- [ADR-071 — The brainstorm poll: short ideas, a bubble cloud, moderated by the teacher](ADR-071-sondage-brainstorm.md)
- [ADR-072 — AI assistance for a brainstorm: a model moderates, corrects and groups ideas live](ADR-072-ia-du-brainstorm.md) (superseded, folded into ADR-071)
- [ADR-020 — Presence is a body in the room, and the Results switch colours it now](ADR-020-presence-et-verdicts-en-direct.md)
- [ADR-025 — Several attempts on an exercise](ADR-025-plusieurs-tentatives-exercice.md)
- [ADR-026 — Negative marking, per evaluation, with the total floored at 0](ADR-026-points-negatifs-par-evaluation.md)
- [ADR-154 — Proportional scoring by default for multiple-answer questions, and the student told](ADR-154-notation-proportionnelle-par-defaut.md)
- [ADR-031 — Evaluation templates at course level](ADR-031-modeles-d-evaluation.md)
- [ADR-032 — Per-user display state lives in `user_course_prefs`](ADR-032-preferences-de-cours-par-utilisateur.md)
- [ADR-033 — The correction projection reads the validated gradings, per attempt](ADR-033-projection-de-la-correction.md)
- [ADR-037 — Teacher-only material in a solution](ADR-037-materiel-reserve-a-l-enseignant.md)
- [ADR-041 — The drill: spaced practice, scheduled by FSRS, rated by correctness and time](ADR-041-entrainement-espace.md)
- [ADR-044 — The grading table: one question at a time, anonymous by default](ADR-044-grille-de-correction.md)
- [ADR-050 — Publishing the correction of an exercise that is still running](ADR-050-publier-la-correction-d-un-exercice.md)
- [ADR-052 — Bonus questions replace the threshold grade scale](ADR-052-questions-bonus.md)
- [ADR-108 — How an item counts: normal, bonus or neutralized, changeable at grading time](ADR-108-comptage-d-un-item-a-la-correction.md)
- [ADR-128 — Accepting an answer at grading time: a rule of the item, applied by every official grading](ADR-128-accepter-une-reponse-a-la-correction.md)
- [ADR-139 — Contesting a grading: one request per question or criterion, answered once by the owner, within a stored window](ADR-139-contestation-d-une-correction.md)
- [ADR-121 — The export factory: a typed record per source, one document tree, a renderer per format](ADR-121-fabrique-d-exports.md)
- [ADR-066 — A wide question beside a pinned rail](ADR-066-question-large-et-rail-fixe.md)
- [ADR-067 — Grading an exercise at hand-in](ADR-067-correction-a-la-remise-des-exercices.md)
- [ADR-069 — A calculator provided on the student's screen](ADR-069-calculatrice-fournie.md)
- [ADR-090 — A notepad provided on the student's screen](ADR-090-calepin-fourni.md)
- [ADR-144 — Documents provided: a course library of PDF and Markdown files, read by the students of an evaluation](ADR-144-documents-fournis.md)
- [ADR-076 — An attempt starts by an explicit Start, not by opening the link](ADR-076-demarrage-explicite-d-une-tentative.md)
- [ADR-079 — The conditions of an evaluation: announced by the teacher, imposed by the platform](ADR-079-conditions-de-l-evaluation.md)
- [ADR-084 — A text before an item: the intro of an evaluation item](ADR-084-texte-avant-un-item.md)
- [ADR-143 — Sections: a text that applies to the following questions](ADR-143-sections-texte-des-questions-suivantes.md)
- [ADR-085 — Confidence in the drill: stated beside the review, never part of a score](ADR-085-confiance-dans-l-entrainement.md)
- [ADR-098 — Student concept mastery: a level per course concept, from reviewed cards only](ADR-098-maitrise-des-notions-par-l-etudiant.md)
- [ADR-115 — Targeted revision by concept: extra practice on the student's own cards, outside FSRS and the level](ADR-115-revision-ciblee-par-notion.md)
- [ADR-086 — Scheduled or Live: who drives the clock, a safety deadline, and a limit cut at the window's end](ADR-086-planifiee-ou-en-direct.md)
- [ADR-088 — The exam integrity journal: leaving the page and pasting from outside, recorded lightly, never proof](ADR-088-journal-d-integrite.md)
- [ADR-091 — Partial retake of an exercise](ADR-091-reprise-partielle-d-un-exercice.md)
- [ADR-092 — Changing the mode of an evaluation: only the mode moves, until students are let in](ADR-092-changer-le-mode-d-une-evaluation.md)
- [ADR-122 — Practice after the due date: an exercise stays open, its practice attempts count nowhere](ADR-122-entrainement-apres-l-echeance.md)
- [ADR-124 — An exercise always shows its correction; a per-question check](ADR-124-un-exercice-montre-toujours-sa-correction.md)
- [ADR-142 — Practice of a released exam: redone blank, counted nowhere, when the teacher allows it](ADR-142-entrainement-sur-un-examen-publie.md)
- [ADR-152 — The partial audience of an exam: a make-up sat by the students named, its own column, nothing copied back](ADR-152-public-partiel-d-un-examen.md)
- [ADR-125 — Paper copies: the hand-out and its answer zones, PDF through Typst, the paper attempt entered by the teacher](ADR-125-copies-papier-pdf-typst.md)
- [ADR-126 — Canvas question types on paper: a closed drawing model, inline SVG, a ruled free frame](ADR-126-types-a-canevas-sur-papier.md)
- [ADR-148 — Paper variants: one stored draw of the whole paper, parameterized questions printed](ADR-148-variantes-papier.md)
- [ADR-150 — Class insights: a staff read of how a class evolves and what goes with its grades, computed at read time](ADR-150-indicateurs-de-la-classe.md)
- [ADR-151 — Class insights over MCP: aggregates, and student rows under the owner's unlock](ADR-151-indicateurs-de-la-classe-par-mcp.md)

### Question analytics

- [ADR-038 — Question statistics in the pool: success rate, and a reset](ADR-038-statistiques-de-question.md)
- [ADR-039 — Time spent per question: a dwell measured by the server](ADR-039-temps-passe-par-question.md)
- [ADR-042 — The discrimination index of a question](ADR-042-indice-de-discrimination.md)
- [ADR-043 — The distractors of a multiple-choice question](ADR-043-analyse-des-distracteurs.md)

### LLM services

- [ADR-045 — The LLM grading service, and its development stub](ADR-045-service-llm-de-correction.md) (superseded, folded into ADR-063)
- [ADR-058 — The LLM gateway: one institutional key, a daily cap, a call log](ADR-058-passerelle-llm.md)
- [ADR-059 — "Generate": the wand of the question editor](ADR-059-generer-la-reponse.md)
- [ADR-060 — The LLM review of the published questions](ADR-060-revue-llm-des-questions.md)
- [ADR-063 — LLM grading of essays and diagrams](ADR-063-correction-llm.md)
- [ADR-118 — Structured criteria for essays: scored in weights by the model, scaled to the item](ADR-118-criteres-structures-des-essais.md)
- [ADR-080 — The teacher assistant: ask the documentation and your own data from any screen](ADR-080-assistant-enseignant.md)
- [ADR-082 — The AI card of the question editor](ADR-082-carte-ia-de-l-editeur.md)

### Classroom merge, projects and journal

- [ADR-007 — Where CI runs: GitHub-hosted runners for Quiz's own CI, Quiz's VMs for no CI job](ADR-007-runner-self-hosted.md)
- [ADR-029 — A UI library shared by Quiz and Classroom](ADR-029-bibliotheque-ui-commune.md) (superseded by ADR-035)
- [ADR-035 — Merging heig-classroom into Quiz: one platform, one roster, activities of several kinds](ADR-035-fusion-de-classroom.md)
- [ADR-047 — Online workspace: no student credential, therefore no write access](ADR-047-espace-de-travail-en-ligne.md)
- [ADR-078 — The workspace's git relay: Quiz issues a token scoped to one repository, the App key stays on the app VM](ADR-078-codespace-git-relay-tokens.md)
- [ADR-129 — The staff's review session: a course's staff open a project repository in the online workspace, read-only](ADR-129-depot-ouvert-par-l-equipe-dans-l-espace-de-travail.md)
- [ADR-130 — The online workspace is collected at the deadline: read confined, committed by the platform, counted on time](ADR-130-releve-de-l-espace-de-travail-a-l-echeance.md)
- [ADR-145 — An `online_seb` project's repositories opened to their students, read-only, by the course owner](ADR-145-depots-seb-ouverts-aux-etudiants.md)
- [ADR-146 — Workspace images: public images pulled by digest, a base the platform publishes, a list per course](ADR-146-images-publiques-de-l-espace-de-travail.md)
- [ADR-147 — The distribution repository opened in the workspace by an owner, and reviews in the project's image](ADR-147-depot-de-distribution-dans-l-espace-de-travail.md)
- [ADR-149 — A fourth work mode: the students' own tools or the online workspace, at their choice](ADR-149-mode-de-travail-au-choix.md)
- [ADR-048 — Group assignments: groups per assignment, formed by the staff, delivered in three lots](ADR-048-projets-de-groupe.md) (superseded, folded into ADR-070)
- [ADR-070 — Group sets: a classroom's reusable groups, which a project follows until its deadline](ADR-070-repartitions-de-groupes.md)
- [ADR-077 — A staff seat accepts a project: the teacher's test repository](ADR-077-depots-de-test-du-personnel.md)
- [ADR-049 — The classroom journal: GitHub holds the content, Postgres holds a read model](ADR-049-journal-source-github.md) (superseded, folded into ADR-057)
- [ADR-057 — The journal in two modes: in Quiz, or in a GitHub repository](ADR-057-journal-two-modes.md)
- [ADR-062 — Building a project's distribution repository, and never deleting on GitHub](ADR-062-depot-de-distribution.md)
- [ADR-064 — A project's deadline: claims, leases and per-repository markers](ADR-064-echeance-des-projets-baux.md)
- [ADR-073 — Syncing a project's source: a lease, one pull request per branch, the handed-out sha](ADR-073-synchronisation-de-la-source.md)
- [ADR-074 — Gradebook: stored marks beside derived absence](ADR-074-carnet-de-notes-marques-stockees.md)
- [ADR-131 — Components of the mean: a course's weighted shares of the gradebook's mean](ADR-131-composantes-de-la-moyenne.md)
- [ADR-100 — GitHub organizations are granted to courses: who may connect, what the staff may read](ADR-100-organisations-github-accordees-aux-cours.md)
- [ADR-106 — Grading a project by criteria on the platform: the criteria as data, the evidence run in `apps/runner`, an LLM pass, a validated report](ADR-106-notation-des-projets-par-criteres.md)
- [ADR-119 — Criteria v3: the CI produces the evidence, the platform publishes the schemas](ADR-119-criteres-v3-preuves-de-la-ci.md)
- [ADR-132 — A project's update reaches the grading, never the student's branch: the graded commit, the machine's correction redone, the teacher's update in the workspace](ADR-132-mise-a-jour-du-projet-greffee-a-la-correction.md)
- [ADR-135 — Project grade adjustment: a delta or a pinned grade after the points' grade, justified, the owner's after the release](ADR-135-ajustement-de-la-note-d-un-projet.md)
- [ADR-136 — Per-member commit attribution: the author GitHub names, resolved at receipt, staff only](ADR-136-attribution-des-commits-par-membre.md)
- [ADR-137 — A repository's own page replaces the row's sheet: its primary by state, its previous and next](ADR-137-page-du-depot.md)
- [ADR-127 — A project's `scheduled` state: armed by Schedule, announced, opened by the ticker](ADR-127-etat-planifie-des-projets.md)
- [ADR-153 — Surveys: a third kind of activity, anonymous through the application, answers detached from identities at the close](ADR-153-questionnaires-anonymes.md)

## Maintaining a record

Use the [template](TEMPLATE.md) for new decisions. Keep one decision per record;
put requirements in the spec, operational commands in the runbook and delivery
progress in `changes/` (the remaining M6 and L tasks: their merge task cards). Link to those sources instead of copying them.

Keep existing IDs, paths and heading anchors stable, except to resolve a
duplicate number, noted in the record's Status (2026-10-09: an anchor list into `history/` may be reduced to a correspondence
table of the cited sections plus bare compatibility anchors). Select an unused ID after
checking both the repository and concurrent branches/PRs; rebase before
merging, and renumber yours if that ID landed meanwhile. For a changed decision,
name the affected section in the new record and add a reciprocal link in the old
record's Status. Use **superseded** only for a whole decision that no longer
applies; otherwise say **amended**, with its scope. A record folded into its
successor keeps its number and path as a short stub whose Status names the
successor and where each living rule went; the successor carries a
correspondence table for the sections code and documents cite, and this
index marks the stub "(superseded, folded into ADR-NNN)". Keep the old
rationale, and mark obsolete instructions where they occur if a reader could
retrieve them alone.
Do not append another implementation diary to an already long record.

Amended 2026-10-09 (rules carried from the archived 2026-10-02 audit):

- A record never restates another record's decision: it links to the record
  that owns it and names the affected points, so the copy cannot drift.
- Records on one topic that settle different trade-offs stay separate (project
  CI runners, ADR-007, and the question runner, ADR-016; the freeze, ADR-012,
  and its application to projects, ADR-064); a repeated reference to an access
  invariant is local rationale, not duplication. Fold only a record whose
  living rules have all moved.
- Consolidating keeps every stated limit explicit — an at-most-once loss
  window, a privacy exception, what a preview does not exercise, a change a
  notification can miss — and never replaces it with a stronger promise.

Add a link under one topic here. The site's Decisions entry points to this index;
there is no separate per-ADR navigation list to update. Build the documentation
and check links before opening the PR. The [2026-10-02 audit](history/AUDIT-2026-10-02.md),
archived, records the reasons for this organization. The
[2026-10-06 simplification audit](../audits/2026-10-06-simplification.md)
was followed by the simplification lots #674 to #696; its ADR condensation
targets (§7) were not applied.
