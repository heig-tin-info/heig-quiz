import { studentProjectGroup, type StudentActivityGroup } from "@quiz/domain";
import { ContestationFileBody } from "@quiz/contracts";
import type {
  ProjectAcceptance,
  ProjectGradeRow,
  ProjectInvitationResent,
  ProjectStudentContestation,
  StudentCriteriaRow,
  StudentProject,
  StudentProjectCard,
} from "@quiz/contracts";
import { D, H, MockError, MockPayload, STUDENT_PROJECT_INVITED, flags, iso, now, on, refuse } from "./runtime";

// M3-09a, M3-13 (F-PROJ-04, F-PROJ-05, F-PROJ-07, F-PROJ-15): the student's
// projects of PRG1-2026 under `?projects=1`, one per state of the row's
// button (`docs/merge/05-web.md` §5.3) and of the page: in progress with an
// indicative score (ready), to accept (the project open, no repository), an
// invitation pending, one whose repository GitHub lost, one starting in
// three days, one locked that was never accepted, one released. With
// `?unlinked=1` the persona has no GitHub account, so the open ones lead to
// linking it. Accept (`?provisioning=1`: twenty seconds; `?refused=1`:
// `repo_name_taken`; `?stale=1`: `github_account_stale`) gives the accepting
// card its repository, with the invitation pending, for the rest of the
// page's life; Resend keeps the staff's minute. Hand-written, like the home:
// the teacher's projects of `project.ts` are another persona's world.
// `?notices=1` (M3-09c): the fake stream pushes to the open project's
// repository a moment after the page's first read and hints `projects`, so
// the page's notices can be seen (`arriveStudentProjectActivity`).
export const STUDENT_PROJECT_OPEN = "77777777-7777-4777-8777-777777777701";
export const STUDENT_PROJECT_SOON = "77777777-7777-4777-8777-777777777702";
export const STUDENT_PROJECT_PAST = "77777777-7777-4777-8777-777777777703";
export const STUDENT_PROJECT_ACCEPT = "77777777-7777-4777-8777-777777777704";
export { STUDENT_PROJECT_INVITED };
export const STUDENT_PROJECT_LOCKED = "77777777-7777-4777-8777-777777777706";
export const STUDENT_PROJECT_DELETED = "77777777-7777-4777-8777-777777777707";
/** Locked at the deadline with a repository: its score is frozen, still indicative (M3-14l). */
export const STUDENT_PROJECT_FROZEN = "77777777-7777-4777-8777-777777777708";
/** Past its deadline under the `commit` strategy: the repository stays open, the card never says locked (#958). */
export const STUDENT_PROJECT_COMMIT = "77777777-7777-4777-8777-777777777709";
export const STUDENT_PROJECT_IDS = [
  STUDENT_PROJECT_OPEN,
  STUDENT_PROJECT_SOON,
  STUDENT_PROJECT_PAST,
  STUDENT_PROJECT_ACCEPT,
  STUDENT_PROJECT_INVITED,
  STUDENT_PROJECT_LOCKED,
  STUDENT_PROJECT_DELETED,
  STUDENT_PROJECT_FROZEN,
  STUDENT_PROJECT_COMMIT,
] as const;
/** The student's repository of a project, `<slug>-<login>` in the classroom's organization, the slug from the title's head ("Labo 1 — …" ⇒ `labo-1`). */
const studentRepoName = (title: string) =>
  `heig-tin-info/${title.split(" — ")[0]!.normalize("NFD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase()}-lea-perret`;

/** The projects accepted in this page's life (Accept below), their invitation pending. */
const acceptedHere = new Set<string>();
/** When each invitation was last resent here: the staff's minute (F-PROJ-07). */
const resentAt = new Map<string, number>();
/** The pushes to the open project's repository in this page's life (`?notices=1`): each one scores two points more. */
let pushedHere = 0;

/** `?notices=1` (F-PROJ-21, M3-09c): a push lands on the open project's repository, with its score; the stream then hints `projects`. */
export function arriveStudentProjectActivity(): void {
  pushedHere += 1;
}

/** A card before the state of its work and its workspace, which the view below reads (M3-14i). */
type CardFacts = Omit<StudentProjectCard, "work" | "workspace">;

const cardFacts = (): CardFacts[] => {
  if (!flags.projects || flags.empty) return [];
  const base = {
    kind: "project" as const,
    classroomId: "r1",
    classroomName: "PRG1-2026",
    courseCode: "PRG1",
    githubLinked: !flags.unlinked,
  };
  const repo = (title: string, invitation: "pending" | "accepted") => {
    const fullName = studentRepoName(title);
    return { repoFullName: fullName, repoUrl: `https://github.com/${fullName}`, invitation };
  };
  const none = { invitation: null, repoFullName: null, repoUrl: null };
  const toAccept = (id: string, title: string) =>
    acceptedHere.has(id) ? { status: "in_progress" as const, ...repo(title, "pending") } : { status: "to_accept" as const, ...none };
  return [
    { ...base, id: STUDENT_PROJECT_OPEN, title: "Labo 1 — Pointeurs et tableaux", startAt: iso(-3 * D), deadlineAt: iso(6 * D + 4 * H), status: "in_progress", ...repo("Labo 1", "accepted") },
    { ...base, id: STUDENT_PROJECT_ACCEPT, title: "Labo 2 — Listes chaînées", startAt: iso(-D), deadlineAt: iso(13 * D), ...toAccept(STUDENT_PROJECT_ACCEPT, "Labo 2") },
    { ...base, id: STUDENT_PROJECT_INVITED, title: "Mini-projet — Jeu de la vie", startAt: iso(-2 * D), deadlineAt: iso(27 * D), status: "in_progress", ...repo("Mini-projet", flags.codespace ? "accepted" : "pending") },
    // ^ With `?codespace=1` it runs under Safe Exam Browser (below), where nobody is invited (ADR-047 §2): its view has no invitation.
    // Provisioned, then deleted on GitHub: the card names no repository (M3-09a).
    { ...base, id: STUDENT_PROJECT_DELETED, title: "Labo 1b — Révision des pointeurs", startAt: iso(-5 * D), deadlineAt: iso(2 * D), status: "in_progress", ...none },
    { ...base, id: STUDENT_PROJECT_SOON, title: "Labo 3 — Arbres binaires", startAt: iso(3 * D), deadlineAt: iso(17 * D), ...toAccept(STUDENT_PROJECT_SOON, "Labo 3") },
    { ...base, id: STUDENT_PROJECT_LOCKED, title: "Exercice préliminaire — Compilation", startAt: iso(-30 * D), deadlineAt: iso(-14 * D), status: "locked", ...none },
    { ...base, id: STUDENT_PROJECT_FROZEN, title: "Labo 0b — Débogage", startAt: iso(-25 * D), deadlineAt: iso(-2 * D), status: "locked", ...repo("Labo 0b", "accepted") },
    { ...base, id: STUDENT_PROJECT_COMMIT, title: "Labo 0c — Makefile", startAt: iso(-20 * D), deadlineAt: iso(-1 * D), status: "deadline_passed", ...repo("Labo 0c", "accepted") },
    { ...base, id: STUDENT_PROJECT_PAST, title: "Labo 0 — Prise en main", startAt: iso(-21 * D), deadlineAt: iso(-7 * D), status: "released", ...repo("Labo 0", "accepted") },
  ];
};

/**
 * `?pjcriteria=1` (ADR-106 §9, L-02f): the open, the frozen and the released
 * project are graded by criteria, and their views carry the student's table
 * in each state — before the definitive freeze (points indicative, the llm
 * criteria not graded yet, no rationale), after it (the provisional
 * rationales; the teacher-only criterion still empty), and released (every
 * row validated, the rationales final; 18 / 20 as the release says). On the
 * released one (ADR-139 §13) the tests' criterion may still be contested,
 * three are (awaiting, accepted with its reply, refused), and a fourth was
 * before a reload took it out of the criteria; the window holds two more
 * days, and a reason sent here is kept for the page's life.
 */
const studentCriteria = (card: CardFacts): StudentCriteriaRow[] | null => {
  if (!flags.pjcriteria) return null;
  const state = card.id === STUDENT_PROJECT_OPEN ? "open" : card.id === STUDENT_PROJECT_FROZEN ? "frozen" : card.id === STUDENT_PROJECT_PAST ? "released" : null;
  if (state === null) return null;
  const final = state === "released";
  const leaf = (criterionId: string, description: string, max: number, points: Record<typeof state, number | null>, rationale?: string, locked = false) => {
    const obtained = points[state];
    return {
      criterionId,
      section: criterionId.split(".")[0]!,
      description,
      max,
      points: obtained,
      state: obtained === null ? ("empty" as const) : final ? ("validated" as const) : ("indicative" as const),
      locked,
      // ADR-139 §13: below the top of its range, released, not contested yet, the window open.
      contestable: final && obtained !== null && obtained < max && !studentContestations().some((c) => c.criterionId === criterionId),
      ...(rationale !== undefined && state !== "open" && obtained !== null ? { rationale } : {}),
    };
  };
  return [
    leaf("rendu.compile", "Le programme compile sans avertissement", 2, { open: 2, frozen: 2, released: 2 }),
    leaf("rendu.tests", "Les tests fournis passent", 6, { open: 4, frozen: 5, released: 5.5 }),
    leaf(
      "code.pointeurs",
      "Utilisation correcte des pointeurs et de l'arithmétique des pointeurs",
      4,
      { open: 3.5, frozen: 3.5, released: 3.5 },
      "Les parcours de tableau utilisent l'arithmétique des pointeurs à bon escient.\nDans inverser, l'indice n - i déborde d'une case quand n est pair.",
      true,
    ),
    leaf(
      "code.memoire",
      "Toute mémoire allouée est libérée",
      4,
      { open: null, frozen: 2.5, released: 3.5 },
      "La liste est libérée, mais le tampon de lecture de lire_ligne ne l'est jamais.",
    ),
    leaf(
      "rapport.analyse",
      "Le rapport justifie les choix de conception",
      3,
      { open: null, frozen: 2, released: 2.5 },
      "Le choix d'un tableau dynamique est motivé ; la complexité de l'insertion n'est pas discutée.",
    ),
    leaf("git.commits", "Historique de commits lisible et régulier", 1, { open: null, frozen: null, released: 1 }),
  ];
};

/** The reasons sent from the released project's page in this page's life (ADR-139 §13). */
const filedHere = new Map<string, ProjectStudentContestation>();

/** The released project's contestations (`?pjcriteria=1`): three on its criteria, one on a criterion removed since, and those sent here. */
const studentContestations = (): ProjectStudentContestation[] => {
  if (!flags.pjcriteria) return [];
  const at = (hours: number) => iso(-5 * D + hours * H);
  return [
    ...filedHere.values(),
    {
      criterionId: "code.memoire",
      criterionDescription: "Toute mémoire allouée est libérée",
      pointsAtFiling: 3.5,
      maxAtFiling: 4,
      bonusAtFiling: null,
      state: "open",
      reason: "Le tampon de lire_ligne est libéré dans main, ligne 84, après la boucle de lecture.",
      filedAt: at(40),
      reply: null,
      resolvedAt: null,
    },
    {
      criterionId: "code.pointeurs",
      criterionDescription: "Utilisation correcte des pointeurs et de l'arithmétique des pointeurs",
      pointsAtFiling: 3.5,
      maxAtFiling: 4,
      bonusAtFiling: null,
      state: "accepted",
      reason: "Avec n pair, la boucle s'arrête à n / 2 - 1 : l'indice n - i ne sort jamais du tableau.",
      filedAt: at(20),
      reply: "Vous avez raison, la justification était fausse sur ce point. Les points restent : la fonction inverser ne traite pas le tableau vide.",
      resolvedAt: at(46),
    },
    {
      criterionId: "rapport.analyse",
      criterionDescription: "Le rapport justifie les choix de conception",
      pointsAtFiling: 2.5,
      maxAtFiling: 3,
      bonusAtFiling: null,
      state: "refused",
      reason: "La complexité de l'insertion est discutée dans la conclusion.",
      filedAt: at(22),
      reply: "La conclusion la nomme sans la justifier. Les points restent.",
      resolvedAt: at(50),
    },
    {
      criterionId: "rapport.orthographe",
      criterionDescription: "L'orthographe est soignée",
      pointsAtFiling: 0.5,
      maxAtFiling: 1,
      bonusAtFiling: null,
      state: "open",
      reason: "Le correcteur signale deux fautes, pas huit.",
      filedAt: at(30),
      reply: null,
      resolvedAt: null,
    },
  ];
};

/** The released project graded by criteria: its window, two days left of the seven after its release. */
const contestedHere = (card: CardFacts) => flags.pjcriteria && card.id === STUDENT_PROJECT_PAST;

/**
 * The view of one of the cards above: its repository as the card names it
 * (deleted on the one GitHub lost), a current score on the open one, the
 * frozen score and the release on the past one, nothing yet on a pending
 * invitation.
 */
const studentProjectView = (card: CardFacts): StudentProject => {
  const { invitation, repoFullName, repoUrl, ...facts } = card;
  const sha = (seed: string) => seed.repeat(40).slice(0, 40);
  const released = card.status === "released";
  const criteria = studentCriteria(card);
  // The open project's repository moves with each push of `?notices=1`: another commit, two points more.
  const pushes = card.id === STUDENT_PROJECT_OPEN ? pushedHere : 0;
  const at = released ? iso(-7 * D - 3 * H) : pushes > 0 ? new Date().toISOString() : iso(-2 * H);
  const deleted = card.id === STUDENT_PROJECT_DELETED;
  const url = repoUrl ?? `https://github.com/${studentRepoName(card.title)}`;
  const graded = invitation === "accepted" && !deleted;
  // `?collected=1` (ADR-130): the frozen project, worked online, was collected at its deadline; with
  // `?sebproject=1` or `?stationproject=1`, the confined session's project too, to show the page inside SEB.
  const collectedHere = flags.collected && card.id === STUDENT_PROJECT_FROZEN;
  const collected =
    collectedHere || (flags.collected && (flags.sebproject || flags.stationproject) && card.id === STUDENT_PROJECT_INVITED);
  const repo: StudentProject["repo"] =
    repoFullName === null && !deleted
      ? null
      : {
          fullName: repoFullName ?? studentRepoName(card.title),
          url,
          // The SEB project of `?codespace=1` invites nobody (ADR-047 §2): no invitation at all.
          invitation: flags.codespace && card.id === STUDENT_PROJECT_INVITED ? null : (invitation ?? "accepted"),
          deleted,
          locked: released || card.status === "locked",
          // ADR-139 §13: the released project of `?pjcriteria=1` is a group's repository, whose contestations the group shares.
          group: contestedHere(card),
          lastCommit: graded || deleted ? { sha: sha(`${card.id.slice(-2)}${pushes}`), at } : null,
          commits: graded ? (released ? 23 : 11 + pushes) : 0,
          ciStatus: graded ? "pass" : "none",
          collected,
          run: graded
            ? { sha: sha(`${card.id.slice(-2)}${pushes}`), url: `${url}/actions/runs/${card.id.slice(-4)}`, conclusion: "success", completedAt: at }
            : null,
          score: !graded
            ? null
            : released
              ? { points: 18, max: 20, grade: { grade: 5.5 }, frozen: true }
              : criteria
                ? // Graded by criteria: the CI's `GRADE` is its two checks' points over their 8 (ADR-119 §12), and no grade (`ciShareOnly`).
                  { points: Math.min(8, (card.id === STUDENT_PROJECT_FROZEN ? 7 : 6) + pushes), max: 8, grade: null, frozen: card.status === "locked" }
                : { points: Math.min(40, 34 + 2 * pushes), max: 40, grade: { grade: 5.3 }, frozen: card.status === "locked" || card.status === "deadline_passed" },
        };
  return {
    ...facts,
    seat: flags.staffseat ? ("staff" as const) : ("student" as const),
    gradingMode: criteria === null ? "auto" : "criteria",
    repo,
    release: released
      ? { at: iso(-5 * D), points: 18, max: 20, grade: { grade: 5.5 }, comment: "Très bon travail, attention aux fuites mémoire dans la libération de la liste.", adjustmentComment: null }
      : null,
    criteria,
    contestationClosesAt: contestedHere(card) ? iso(2 * D) : null,
    contestations: contestedHere(card) ? studentContestations() : [],
    // ADR-132 §10: the teacher wrote with their last sync, on the open project and on the frozen one (skipped, told all the same).
    projectUpdate:
      card.id === STUDENT_PROJECT_OPEN || card.id === STUDENT_PROJECT_FROZEN
        ? { text: "Le test 3 attendait un mauvais arrondi : il est corrigé.\nRien à changer dans votre code.", at: iso(-1 * D) }
        : null,
    // `?codespace=1` (ADR-047, M6-06): the open project runs in the workspace, the invited one under Safe Exam Browser;
    // `?pjkiosk=1` (ADR-089): the open one at SEB or kiosk, the invited one at Kiosk only.
    // `?hybrid=1` (ADR-149): the open one at the students' choice.
    // `?collected=1` (ADR-130): the frozen one was worked online.
    workspace: collectedHere
      ? { mode: "online", devices: "any" }
      : !flags.codespace
        ? null
        : card.id === STUDENT_PROJECT_OPEN
          ? flags.pjkiosk
            ? { mode: "online_seb", devices: "either" }
            : { mode: flags.hybrid ? "hybrid" : "online", devices: "any" }
          : card.id === STUDENT_PROJECT_INVITED
            ? { mode: "online_seb", devices: flags.pjkiosk ? "kiosk" : "seb" }
            : null,
    serverNow: new Date().toISOString(),
  };
};

/**
 * The cards with the state of their work (M3-14i) and their workspace, read
 * off their view as the server reads both: once the invitation is accepted,
 * the indicative score left out once released.
 */
const studentProjectCards = (): StudentProjectCard[] =>
  cardFacts().map((card) => {
    const view = studentProjectView(card);
    const repo = card.invitation === "accepted" ? view.repo : null;
    const workspace = view.workspace;
    if (repo === null) return { ...card, work: null, workspace };
    const { lastCommit, commits, ciStatus, score, collected } = repo;
    return { ...card, work: { lastCommit, commits, ciStatus, score: card.status === "released" ? null : score, collected }, workspace };
  });

export function studentProjectGroups() {
  const groups: Record<StudentActivityGroup, StudentProjectCard[]> = { open: [], upcoming: [], past: [] };
  for (const card of studentProjectCards()) {
    const facts = {
      startAt: new Date(card.startAt),
      deadlineAt: new Date(card.deadlineAt),
      released: card.status === "released",
      accepted: card.status === "in_progress",
      locked: card.status === "locked",
      deadlineStrategy: card.status === "deadline_passed" ? ("commit" as const) : ("lock" as const),
    };
    groups[studentProjectGroup(facts, new Date(now))].push(card);
  }
  return groups;
}

// `?projects=1`: the released project, with its release's snapshot (its
// page says the same 18 / 20), and one the teacher excused the student from
// (product owner, 2026-11-06). Each opens the project's page.
export const studentProjectGrades = (): ProjectGradeRow[] =>
  flags.projects
    ? [
        {
          kind: "project",
          projectId: STUDENT_PROJECT_PAST,
          title: "Labo 0 — Prise en main",
          date: iso(-5 * D),
          status: "released",
          counts: true,
          component: flags.components ? "Labo" : null,
          score: { points: 18, totalPoints: 20, grade: 5.5 },
        },
        {
          kind: "project",
          projectId: STUDENT_PROJECT_LOCKED,
          title: "Exercice préliminaire — Compilation",
          date: iso(-13 * D),
          status: "excused",
          counts: false,
          component: null,
          score: null,
        },
      ]
    : [];

const studentProjectOr404 = (id: string | undefined): StudentProjectCard => {
  const found = studentProjectCards().find((p) => p.id === id);
  if (!found) throw new MockError(404, "Not found");
  return found;
};

/** A refusal of Accept or Resend as the API words it: `{ error, message }`, 502 for GitHub failing, 429 for too soon, 409 otherwise. */
const projectRefusal = (code: string) =>
  new MockPayload(
    code === "provision_failed" || code === "invite_failed" ? 502 : code === "resend_too_soon" ? 429 : 409,
    { error: code, message: code },
  );

export function registerStudentProjects(): void {
  on("GET", "/app/api/student/projects/:id", (m): StudentProject => studentProjectView(studentProjectOr404(m.groups!.id)));

  /**
   * ADR-139 §13: a member contests one criterion of the released project,
   * once, while the window holds — the server's refusals: closed, already
   * contested, not contestable with the domain's reason, an unknown criterion.
   */
  on("POST", "/app/api/student/projects/:id/criteria/:criterionId/contestation", (m, raw): ProjectStudentContestation => {
    const view = studentProjectView(studentProjectOr404(m.groups!.id));
    const body = ContestationFileBody.safeParse(raw);
    if (!body.success) throw new MockPayload(400, { error: "validation", message: body.error.message });
    if (view.contestationClosesAt === null || Date.parse(view.contestationClosesAt) <= Date.now()) {
      throw refuse(409, "contestation_closed", "Contestations are closed");
    }
    const criterionId = decodeURIComponent(m.groups!.criterionId!);
    const row = view.criteria?.find((r) => r.criterionId === criterionId);
    if (!row) throw new MockError(404, "Not found");
    if (view.contestations.some((c) => c.criterionId === criterionId)) throw refuse(409, "contestation_exists", "Already contested");
    if (!row.contestable) throw refuse(409, "not_contestable", "Not contestable", { reason: "full_points" });
    const filed: ProjectStudentContestation = {
      criterionId,
      criterionDescription: row.description,
      pointsAtFiling: row.points ?? 0,
      maxAtFiling: row.max,
      bonusAtFiling: row.bonus ?? null,
      state: "open",
      reason: body.data.reason,
      filedAt: new Date().toISOString(),
      reply: null,
      resolvedAt: null,
    };
    filedHere.set(criterionId, filed);
    return filed;
  });

  on("POST", "/app/api/student/projects/:id/accept", async (m): Promise<ProjectAcceptance> => {
    const card = studentProjectOr404(m.groups!.id);
    if (flags.refused) throw projectRefusal("repo_name_taken");
    if (flags.stale) throw projectRefusal("github_account_stale");
    if (card.repoFullName !== null) return { status: "ok", fullName: card.repoFullName, invitationStatus: card.invitation ?? "accepted" };
    if (card.status !== "to_accept") throw projectRefusal("deadline_passed");
    if (Date.parse(card.startAt) > Date.now()) throw projectRefusal("not_started");
    if (!card.githubLinked) throw projectRefusal("github_not_linked");
    // F-PROJ-05: under a minute; `?provisioning=1` lets the waiting button be seen.
    if (flags.provisioning) await new Promise((r) => setTimeout(r, 20_000));
    acceptedHere.add(card.id);
    return { status: "ok", fullName: studentRepoName(card.title), invitationStatus: "pending" };
  });

  on("POST", "/app/api/student/projects/:id/invite", (m): ProjectInvitationResent => {
    const card = studentProjectOr404(m.groups!.id);
    if (card.repoFullName === null) throw projectRefusal("repo_unavailable");
    if (card.invitation !== "pending") throw projectRefusal("invitation_not_pending");
    const last = resentAt.get(card.id);
    if (last !== undefined && Date.now() - last < 60_000) throw projectRefusal("resend_too_soon");
    resentAt.set(card.id, Date.now());
    return { invitationStatus: "pending", resentAt: new Date().toISOString() };
  });
}
