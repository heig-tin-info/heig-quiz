/** Project scenarios (see project.ts), built lazily and shared by all the staff views. */
import { PROJECT_DEFAULTS, type GradeRunView, type ProjectSummary, type RosterEntry } from "@quiz/contracts";
import {
  checkpointDueAt,
  editableProjectFields,
  projectBeforePublication,
  projectHasColumn,
  roundPoints,
  withForcedProtected,
} from "@quiz/domain";

import { SET_PAIRS, setGroupsOf } from "./groups";
import { classroomRoster, courses, rooms, type ClassroomWork } from "./org";
import { D, flags, H, iso, MockError, now, refuse, role } from "./runtime";
import { isLive, lifeOf, sha, type CopyGroup, type MockProject, type MockRepo } from "./projectModel";
import { CI_CRITERION, finalOf, SAMPLE_LEAVES, seedCriteria } from "./projectGrading";
import { seedContestations } from "./projectContestations";

/** PRG1-2026's organization, as `github.ts` names it (which this section, above it, cannot read). */
const ORG = "heig-tin-info";
const PROTECTED = ["criteria.yml", "README.md", ".github/workflows/grading.yml"];
/** The seeded message of the last sync (ADR-132 §10), the same on the staff's page and the students'. */
const MOCK_SYNC_MESSAGE = "Test 3 expected the wrong rounding: it is fixed, and criteria.yml now gives it 2 points.\nNothing to change in your code.";

/**
 * The group project's id: a uuid, as the refusals naming the projects of a
 * set parse them (`GroupRefusalProjects`).
 */
const PJ_GROUP = "0190d3c4-0000-7000-8000-0000000000b4";
/** The published group projects on the pairs (M3-16b): one following them, one stopped at its deadline. */
const PJ_GROUP_LIVE = "0190d3c4-0000-7000-8000-0000000000b5";
const PJ_GROUP_STOPPED = "0190d3c4-0000-7000-8000-0000000000b6";
/** `?pjcriteria=1`: the projects graded by criteria (ADR-106), frozen and open — and released, contested (ADR-139 §13). */
const PJ_CRITERIA = "0190d3c4-0000-7000-8000-0000000000c1";
const PJ_CRITERIA_OPEN = "0190d3c4-0000-7000-8000-0000000000c2";
const PJ_CRITERIA_RELEASED = "0190d3c4-0000-7000-8000-0000000000c3";

const SEEDS: {
  id: string;
  title: string;
  state: ProjectSummary["state"];
  start: number;
  deadline: number;
  groupSet?: string;
  durationMinutes?: number;
  /** A locked project whose release is still awaited: `graded` on the lists (ADR-104). */
  unreleased?: true;
  /** `?pjstates=1`: what differs from a plain project (archived, graded `none`, no distribution), one seed each. */
  summary?: Partial<ProjectSummary>;
  /** `?pjstates=1`: nobody accepted yet. */
  noRepos?: true;
  /** An `online_seb` lab test (ADR-145): its repositories closed to the students until the owner opens them. */
  seb?: true;
}[] = [
  { id: "pj-draft", title: "Labo 3 — listes chaînées", state: "draft", start: 7 * D, deadline: 21 * D },
  // Scheduled (ADR-127): announced to the class, published by the ticker at its start.
  { id: "pj-scheduled", title: "Labo 4 — fichiers", state: "scheduled", start: 2 * D, deadline: 16 * D },
  // A draft published by hand, its deadline a duration: the list shows no date at all (M3-14a).
  { id: "pj-draft-manual", title: "Labo 5 — arbres", state: "draft", start: 0, deadline: 14 * D, durationMinutes: 14 * 24 * 60 },
  { id: "pj-published", title: "Labo 2 — pointeurs", state: "published", start: -7 * D, deadline: 7 * D },
  { id: "pj-locked", title: "Labo 1 — premiers pas en C", state: "locked", start: -35 * D, deadline: -7 * D },
  // Frozen, every score final, the release awaited: the amber `graded` badge beside the released one.
  { id: "pj-graded", title: "Labo 0 — prise en main", state: "locked", start: -21 * D, deadline: -2 * D, unreleased: true },
  // Past its deadline under the `commit` strategy, its scores not final (graded `none`): `deadline passed`, never `locked` (#958).
  { id: "pj-commit", title: "Labo 0c — Makefile", state: "locked", start: -20 * D, deadline: -1 * D, unreleased: true, summary: { deadlineStrategy: "commit", gradingMode: "none" } },
  // ADR-145: a lab test sat under Safe Exam Browser, released, its repositories still closed to the students.
  { id: "pj-seb", title: "Test de labo 1 — sous SEB", state: "locked", start: -9 * D, deadline: -8 * D, seb: true },
  // `?groups=1`: group projects following PRG1-2026's pairs — a draft, a published one, one stopped.
  ...(flags.groups
    ? [
        { id: PJ_GROUP, title: "Labo 4 — en binômes", state: "draft" as const, start: 14 * D, deadline: 28 * D, groupSet: SET_PAIRS },
        { id: PJ_GROUP_LIVE, title: "Mini-projet — en binômes", state: "published" as const, start: -10 * D, deadline: 10 * D, groupSet: SET_PAIRS },
        { id: PJ_GROUP_STOPPED, title: "Labo 0 — en binômes", state: "locked" as const, start: -40 * D, deadline: -12 * D, groupSet: SET_PAIRS },
      ]
    : []),
  // `?pjstates=1`: the states nobody could look at — archived, nobody accepted, graded `none`, a draft with no distribution.
  ...(flags.pjstates
    ? [
        { id: "pj-archived", title: "Labo 6 — archivé", state: "published" as const, start: -30 * D, deadline: 14 * D, summary: { archivedAt: iso(-3 * D) } },
        { id: "pj-nobody", title: "Labo 7 — personne n'a accepté", state: "published" as const, start: -1 * D, deadline: 14 * D, noRepos: true as const },
        { id: "pj-ungraded", title: "Labo 8 — sans note", state: "published" as const, start: -7 * D, deadline: 7 * D, summary: { gradingMode: "none" as const } },
        { id: "pj-nodist", title: "Labo 9 — sans distribution", state: "draft" as const, start: 7 * D, deadline: 21 * D, summary: { distribution: null } },
      ]
    : []),
];

/**
 * `?pjcriteria=1` (ADR-106 §8): graded by criteria — one frozen and awaiting
 * its validation, one still open, and one released five days ago whose
 * criteria are contested (ADR-139 §13: open contestations on two
 * repositories, an accepted and a refused one, one on a criterion a reload
 * took out of the snapshot; the window open two more days). Read at each
 * seeding, not at import, so a test may turn the flag on for its own scenes
 * only.
 */
const CRITERIA_SEEDS: (typeof SEEDS)[number][] = [
  { id: PJ_CRITERIA, title: "Labo 00 — par critères", state: "locked", start: -21 * D, deadline: -3 * D, unreleased: true, summary: { gradingMode: "criteria", gradingScale: { kind: "linear", rounding: "nearest" } } },
  { id: PJ_CRITERIA_OPEN, title: "Labo 01 — par critères", state: "published", start: -3 * D, deadline: 9 * D, summary: { gradingMode: "criteria" } },
  { id: PJ_CRITERIA_RELEASED, title: "Labo 02 — par critères, publié", state: "locked", start: -30 * D, deadline: -12 * D, summary: { gradingMode: "criteria" } },
];
/** The seeds in force: the criteria ones with their flag. */
const seedsNow = () => [...SEEDS, ...(flags.pjcriteria ? CRITERIA_SEEDS : [])];

const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/**
 * A repository's id, a uuid: the contracts name repositories that way
 * (`ProjectReleaseRefusal.repos`, parsed strictly by the page), so a seeded
 * id is built from the seed's rank and the student's (999: the student who
 * left the roster).
 */
const repoId = (seed: (typeof SEEDS)[number], n: number) =>
  `0190d3c4-0000-7000-8000-${String([...SEEDS, ...CRITERIA_SEEDS].indexOf(seed) + 1).padStart(4, "0")}${String(n).padStart(8, "0")}`;

/** One run of `grading.yml`, as the ingestion stored it. */
function run(
  repo: string,
  n: number,
  at: number,
  over: Partial<GradeRunView> = {},
): GradeRunView {
  return {
    id: `${repo}-run-${n}`,
    workflowRunId: 7_000_000 + n,
    runAttempt: 1,
    kind: "ci",
    conclusion: "success",
    headBranch: "main",
    headSha: sha(n),
    points: 8,
    max: 10,
    testsPassed: 8,
    testsTotal: 10,
    parseStatus: "ok",
    parseDetail: null,
    clamped: false,
    afterDeadline: false,
    toVerify: false,
    completedAt: iso(at),
    ...over,
  };
}

/** A repository's name on GitHub: `<slug>-<login>` in the classroom's organization (F-PROJ-05). */
const repoName = (slug: string, student: RosterEntry) =>
  `${ORG}/${slug}-${(student.githubLogin ?? `${student.prenom}-${student.nom}`).toLowerCase()}`;

/** A repository of the mock from what names it, every other field at its quiet default: provisioned, accepted, open, nothing run. */
function mockRepo(over: Pick<MockRepo, "id" | "enrollmentId" | "student" | "fullName" | "acceptedAt"> & Partial<MockRepo>): MockRepo {
  return {
    provisionStatus: "ok",
    provisionError: null,
    invitationStatus: "accepted",
    lastCommit: null,
    ciStatus: "none",
    live: null,
    deadlineAt: null,
    deadlineAppliedAt: null,
    frozenAt: null,
    locked: false,
    archived: false,
    staffLock: null,
    degraded: false,
    teacher: null,
    released: null,
    adjustment: null,
    releasedGrade: null,
    protectionSuspended: false,
    deleted: false,
    runs: [],
    currentRunId: null,
    frozenRunId: null,
    reviewRunId: null,
    dispatch: null,
    resentAt: null,
    syncPr: null,
    syncOutcome: null,
    syncAt: null,
    groupId: null,
    accessToRevoke: false,
    ...over,
  };
}

/**
 * The repositories of a group project (M3-16b): one per group but every
 * fourth of a stopped one, every third of a following one (nobody accepted
 * there), named `<slug>-groupe-k` and created by the group's first member;
 * a stopped project's are frozen, locked and reviewed; a following one's
 * second repository has an access to revoke, its fifth a pending invitation.
 */
function seedGroupRepos(seed: (typeof SEEDS)[number], project: ProjectSummary, groups: CopyGroup[], roster: RosterEntry[]): MockRepo[] {
  if (projectBeforePublication(seed.state)) return [];
  const locked = seed.state === "locked";
  return groups.flatMap((g, k) => {
    const creator = roster.find((s) => s.id === g.members[0]);
    if (!creator || k % (locked ? 4 : 3) === (locked ? 3 : 2)) return [];
    const id = repoId(seed, k + 1);
    // One linked member still out of an open group's repository whose other member is in: the invitation expired (Groupe 7).
    const out = locked || k !== 6 ? undefined : g.members.slice(1).find((line) => roster.find((s) => s.id === line)?.githubLogin);
    const latest = run(id, 2, seed.start + (k + 2) * 6 * H, { points: 5 + (k % 6), testsPassed: 5 + (k % 6) });
    const runs = [latest, run(id, 1, seed.start + D, { points: 3, testsPassed: 3, headSha: sha(k * 5) })];
    const repo = mockRepo({
      id,
      enrollmentId: creator.id,
      student: creator,
      fullName: `${ORG}/${project.slug}-groupe-${k + 1}`,
      acceptedAt: iso(seed.start + k * H),
      lastCommit: { sha: latest.headSha, at: latest.completedAt },
      ciStatus: k % 7 === 4 ? "fail" : "pass",
      live: { commitCount: 14 + 3 * k, checksPassed: 1, checksTotal: 1, stale: false },
      deadlineAppliedAt: locked ? project.deadlineAt : null,
      frozenAt: locked ? iso(seed.deadline + 30 * 60_000) : null,
      locked,
      runs,
      currentRunId: latest.id,
      frozenRunId: locked ? latest.id : null,
      dispatch: locked ? { sha: latest.headSha, dispatchedAt: iso(seed.deadline + 31 * 60_000) } : null,
      groupId: g.id,
      accessToRevoke: !locked && k === 1,
      invitationStatus: !locked && k === 4 ? "pending" : "accepted",
      memberAccess: out === undefined ? undefined : { [out]: "expired" },
    });
    if (locked) {
      const review = run(id, 9, seed.deadline + 40 * 60_000, { kind: "review", points: 60 + (k % 7) * 5, max: 100, testsPassed: null, testsTotal: null, headSha: latest.headSha });
      runs.unshift(review);
      repo.reviewRunId = review.id;
    }
    return [repo];
  });
}

/**
 * A stopped copy the set has drifted from since the deadline (M3-16b): in
 * the copy, the first member of Groupe 1 and of Groupe 2 are swapped (two
 * frozen repositories each lose one and gain one), and the second member of
 * Groupe 4 — a group with no repository — is still in Groupe 3: the resync
 * takes them out of a third frozen repository into a group without one,
 * Accept being closed (R3).
 */
function driftedCopy(groups: CopyGroup[]): CopyGroup[] {
  const copy = groups.map((g) => ({ ...g, members: [...g.members], stopped: true }));
  const [g1, g2, g3, g4] = copy;
  if (g1?.members[0] && g2?.members[0]) [g1.members[0], g2.members[0]] = [g2.members[0], g1.members[0]];
  const late = g4?.members[1];
  if (g3 && g4 && late) {
    g4.members = g4.members.filter((m) => m !== late);
    g3.members.push(late);
  }
  return copy;
}

/**
 * The repositories of a seeded project: one per claimed student but every
 * tenth (not accepted), each variant decided by the student's rank so the
 * screenshots never move; a locked project's are all frozen and locked.
 */
function seedRepos(seed: (typeof SEEDS)[number], project: ProjectSummary, roster: RosterEntry[]): MockRepo[] {
  // Nobody accepts before publication: a scheduled project has no repository either (ADR-127).
  if (projectBeforePublication(seed.state)) return [];
  const locked = seed.state === "locked";
  const deadline = Date.parse(project.deadlineAt);
  const repos: MockRepo[] = [];
  const claimed = roster.filter((s) => s.status === "claimed");
  claimed.forEach((student, i) => {
    if (i % 10 === 0) return;
    const id = repoId(seed, i + 1);
    const variant = i % 12;
    const runs: GradeRunView[] = [];
    const base = mockRepo({
      id,
      enrollmentId: student.id,
      student,
      fullName: repoName(project.slug, student),
      acceptedAt: iso(seed.start + i * H),
      lastCommit: { sha: sha(i * 7 + 1), at: iso(seed.start + (i + 1) * 6 * H) },
      ciStatus: "pass",
      live: { commitCount: 3 + i, checksPassed: 1, checksTotal: 1, stale: false },
      deadlineAppliedAt: locked ? project.deadlineAt : null,
      frozenAt: locked ? iso(seed.deadline + 30 * 60_000) : null,
      locked,
      runs,
    });
    // `?ahead=1`: the published project was synced three days ago — a pull request open, merged,
    // one updated, one that failed —, and the source moved since (M3-07).
    if (flags.ahead && !locked && variant !== 1 && variant !== 2) {
      const prNumber = 3 + (i % 5);
      Object.assign(
        base,
        variant === 7 || variant === 9
          ? { syncOutcome: "skipped" }
          : variant === 3
            ? { syncOutcome: "failed", syncPr: { number: prNumber, state: "open" } }
            : variant % 3 === 0
              ? { syncOutcome: "up_to_date", syncPr: { number: prNumber, state: "merged" } }
              : variant % 3 === 1
                ? { syncOutcome: "opened", syncPr: { number: prNumber, state: "open" } }
                : { syncOutcome: "updated", syncPr: { number: prNumber, state: "open" } },
        { syncAt: iso(-3 * D) },
      );
    }
    const scored = (n: number, at: number, over: Partial<GradeRunView> = {}) => {
      const r = run(id, n, at, over);
      runs.unshift(r);
      return r;
    };
    // A first run a day in, a better one later: the current score is the latest.
    scored(1, seed.start + D, { points: 4, max: 10, testsPassed: 4, headSha: sha(i * 7) });
    const latest = scored(2, seed.start + (i + 1) * 6 * H + 20 * 60_000, { points: 6 + (i % 5), testsPassed: 6 + (i % 5) });
    base.currentRunId = latest.id;
    switch (variant) {
      case 1:
        if (!locked) Object.assign(base, { provisionStatus: "pending", invitationStatus: "none", lastCommit: null, ciStatus: "none", live: null, runs: [], currentRunId: null });
        break;
      case 2:
        if (!locked) Object.assign(base, { invitationStatus: "pending", lastCommit: null, ciStatus: "none", live: { commitCount: 1, checksPassed: null, checksTotal: null, stale: true }, runs: [], currentRunId: null });
        break;
      case 3:
        base.ciStatus = "fail";
        latest.conclusion = "failure";
        latest.points = 3;
        latest.testsPassed = 3;
        base.currentRunId = scored(3, seed.start + (i + 2) * 6 * H, { points: 0, max: 10, clamped: true, parseDetail: "-2/10" }).id;
        break;
      case 4:
        base.protectionSuspended = !locked;
        latest.toVerify = true;
        break;
      case 5:
        scored(3, seed.start + (i + 2) * 6 * H, { points: null, max: null, parseStatus: "multiple", parseDetail: "2 GRADE annotations" });
        break;
      case 6:
        scored(3, seed.start + (i + 2) * 6 * H, { points: null, max: null, parseStatus: "malformed", parseDetail: "::notice title=GRADE::huit/10" });
        break;
      case 7:
        base.deleted = true;
        base.live = null;
        break;
      case 8:
        if (!locked) base.deadlineAt = iso(seed.deadline + 7 * D);
        break;
      case 9:
        Object.assign(base, { locked: true, staffLock: true });
        break;
      case 10:
        base.degraded = true;
        if (locked) base.archived = true;
        break;
      case 11:
        scored(3, seed.start + (i + 3) * 6 * H, { kind: "review", points: 7, max: 10, testsPassed: null, testsTotal: null, headSha: latest.headSha });
        break;
      default:
        break;
    }
    if (locked && !base.deleted) {
      base.frozenRunId = base.currentRunId;
      // The final review, claimed at the definitive freeze (F-PROJ-11); none on a degraded lock.
      // On `i === 2` GitHub's acceptance was never recorded: "not confirmed", never sent again.
      // On `i === 4` (variant 4: a restored head, the frozen run to verify) the review was asked
      // but its run is to verify too and never fills the slot (F-PROJ-11 as amended): the final
      // score rests on the frozen run, and only the teacher's score settles it.
      // Graded by criteria (ADR-106 §10): nothing is dispatched to the repository.
      if (!base.archived && base.currentRunId && project.gradingMode === "auto") {
        base.dispatch = { sha: latest.headSha, dispatchedAt: i === 2 ? null : iso(seed.deadline + 31 * 60_000) };
        if (i !== 2 && i !== 4) {
          const review = scored(9, seed.deadline + 40 * 60_000, { kind: "review", points: 60 + (i % 7) * 5, max: 100, testsPassed: null, testsTotal: null, headSha: latest.headSha });
          base.reviewRunId = review.id;
        }
      }
      // A late push: in the history, never the frozen score.
      if (i % 4 === 1) scored(8, seed.deadline + 2 * H, { points: 10, max: 10, testsPassed: 10, afterDeadline: true, headSha: sha(i * 7 + 2) });
      // The teacher's score settles the repository whose frozen run is to verify (variant 4, F-PROJ-14 amended):
      // written with the review's maximum, the scored run the final score would otherwise come from.
      if (i === 4) base.teacher = { points: 72, max: 100, comment: "Excellent travail sur la gestion mémoire.", gradedAt: iso(-6 * D) };
      // Released five days ago at the final score of the day; on `i === 5` the review came in after it.
      // `?unreleased=1`, or a seed awaiting its release: not released yet — Release is the page's one action.
      if (!flags.unreleased && !seed.unreleased) {
        const frozenRun = runs.find((r) => r.id === base.frozenRunId)!;
        const final = finalOf(base);
        base.released =
          i === 5 ? { points: frozenRun.points, max: frozenRun.max } : { points: final?.points ?? null, max: final?.max ?? null };
      }
    }
    // Graded `none`: no run is scored (F-PROJ-09).
    if (project.gradingMode === "none") {
      runs.length = 0;
      Object.assign(base, { currentRunId: null, ciStatus: "none" });
    }
    repos.push(base);
  });
  // One repository whose student left the roster since.
  const gone: RosterEntry = {
    ...claimed[0]!,
    id: "gone",
    nom: "Ancien",
    prenom: "Élève",
    email: "eleve.ancien@heig-vd.ch",
    githubLogin: "eleve-ancien",
  };
  const goneId = repoId(seed, 999);
  repos.push(
    mockRepo({
      id: goneId,
      enrollmentId: null,
      student: gone,
      fullName: repoName(project.slug, gone),
      acceptedAt: iso(seed.start + 2 * H),
      lastCommit: { sha: sha(99), at: iso(seed.start + 3 * D) },
      ciStatus: "pass",
      deadlineAppliedAt: locked ? project.deadlineAt : null,
      frozenAt: locked ? iso(seed.deadline + 30 * 60_000) : null,
      locked,
      runs: [run(goneId, 1, seed.start + 3 * D, { points: 5, testsPassed: 5 })],
      currentRunId: `${goneId}-run-1`,
      frozenRunId: locked ? `${goneId}-run-1` : null,
      dispatch: locked ? { sha: sha(99), dispatchedAt: iso(seed.deadline + 31 * 60_000) } : null,
    }),
  );
  // Graded by criteria: a run's `GRADE` is the CI's own criteria over THEIR maximum (ADR-119 §12), the sample's tests criterion.
  if (project.gradingMode === "criteria") {
    const ciMax = SAMPLE_LEAVES.find((leaf) => leaf.id === CI_CRITERION)!.maxPoints;
    for (const r of repos.flatMap((repo) => repo.runs)) {
      if (r.kind === "ci" && r.points !== null && r.max !== null) Object.assign(r, { points: roundPoints((r.points * ciMax) / r.max), max: ciMax });
    }
  }
  return repos;
}

const PROJECTS = new Map<string, MockProject>();

/** The seeded projects of `r1`, built once `?projects=1` asks for them. */
function seeded(): MockProject[] {
  const room = rooms.find((r) => r.id === "r1");
  if (!flags.projects || !room || room.archivedAt !== null) return [];
  const course = courses.find((c) => c.id === room.courseId);
  for (const seed of seedsNow()) {
    if (PROJECTS.has(seed.id)) continue;
    const name = slug(seed.title);
    const summary: ProjectSummary = {
      id: seed.id,
      classroomId: room.id,
      name: seed.title,
      slug: name,
      state: seed.state,
      publishMode: seed.id === "pj-draft" || seed.state === "scheduled" ? "scheduled" : "manual",
      startAt: iso(seed.start),
      deadlineAt: iso(seed.deadline),
      durationMinutes: seed.durationMinutes ?? null,
      graceMinutes: PROJECT_DEFAULTS.graceMinutes,
      sourceStrategy: "squash",
      deadlineStrategy: "lock",
      gradingMode: "auto",
      gradingScale: { kind: "linear", rounding: "nearest" },
      branches: ["main"],
      protectedFiles: PROTECTED,
      groupMode: false,
      groupSetId: null,
      testsCriterion: null,
      identityCriterion: null,
      buildCommand: null,
      testCommand: null,
      evidenceOutputs: null,
    contestationDays: 7,
      source: { fullName: `${ORG}/${name.replace(/^labo-(\d)-.*$/, "prg1-labo-0$1")}-${name.split("-").slice(2).join("-")}` },
      distribution: { fullName: `${ORG}/${name}-squashed` },
      deadlineAppliedAt: seed.state === "locked" ? iso(seed.deadline) : null,
      archivedAt: null,
      createdAt: iso(seed.start - 2 * D),
      accepted: seed.state === "published" || seed.state === "locked",
      editable: [],
    };
    const releasedAt = seed.state === "locked" && !flags.unreleased && !seed.groupSet && !seed.unreleased ? iso(-5 * D) : null;
    summary.editable = editableProjectFields(lifeOf(summary, releasedAt), new Date(now));
    // `?groups=1`: the draft is a group project with no set yet; the group seeds follow the pairs.
    if (flags.groups && seed.id === "pj-draft") summary.groupMode = true;
    if (seed.groupSet) Object.assign(summary, { groupMode: true, groupSetId: seed.groupSet });
    Object.assign(summary, seed.summary);
    summary.protectedFiles = withForcedProtected(summary.protectedFiles, summary.gradingMode);
    const following = seed.groupSet ? setGroupsOf(seed.groupSet).map((g) => ({ ...g, stopped: false })) : [];
    const copy = seed.groupSet && seed.state === "locked" ? driftedCopy(following) : null;
    const project: MockProject = {
      summary,
      classroom: { id: room.id, name: room.name, courseCode: course?.code ?? "" },
      // The stopped group project waits for its release: the resync is still allowed (M3-16b).
      releasedAt,
      contestationClosesAt: null,
      repos: seed.groupSet
        ? seedGroupRepos(seed, summary, copy ?? following, classroomRoster(room.id))
        : seed.noRepos
          ? []
          : seedRepos(seed, summary, classroomRoster(room.id)),
      checkpoints: [],
      read: false,
      copy,
      resyncReads: 0,
      // `?ahead=1`: the source moved two hours ago, on the draft and the published project (M3-07).
      sync:
        flags.ahead && seed.state !== "locked"
          ? { aheadAt: iso(-2 * H), aheadCommits: seed.state === "draft" ? null : 3, syncedAt: seed.state === "draft" ? null : iso(-3 * D), inProgressReads: 0, message: null, gradedBefore: 0 }
          : { aheadAt: null, aheadCommits: null, syncedAt: null, inProgressReads: 0, message: null, gradedBefore: 0 },
    };
    const deadline = new Date(summary.deadlineAt);
    // Graded `none`: no checkpoint fires (F-PROJ-09).
    project.checkpoints =
      summary.gradingMode !== "auto"
        ? []
        : seed.state === "published"
        ? [
            { id: `${seed.id}-cp1`, name: "milestone-1", dueAt: checkpointDueAt(deadline, -7).toISOString(), offsetDays: -7, dispatchedAt: iso(-1 * H) },
            { id: `${seed.id}-cp2`, name: "milestone-2", dueAt: checkpointDueAt(deadline, -2).toISOString(), offsetDays: -2, dispatchedAt: null },
          ]
        : seed.state === "locked"
          ? [
              { id: `${seed.id}-cp1`, name: "mid-term", dueAt: checkpointDueAt(deadline, -7).toISOString(), offsetDays: -7, dispatchedAt: iso(seed.deadline - 7 * D + 60_000) },
              // The deadline was moved earlier after this one was set: void.
              { id: `${seed.id}-cp2`, name: "final-check", dueAt: iso(seed.deadline + D), offsetDays: null, dispatchedAt: null },
            ]
          : [];
    PROJECTS.set(seed.id, project);
    // ADR-145: nobody invited under SEB; the third student accepted and never worked (absent): nothing to open there.
    if (seed.seb) {
      project.reposOpenedAt = null;
      for (const r of project.repos) r.invitationStatus = "none";
      Object.assign(project.repos[2] ?? {}, { lastCommit: null, live: { commitCount: 1, checksPassed: null, checksTotal: null, stale: false }, ciStatus: "none" });
    }
    // Graded by criteria (ADR-106): the snapshot, and the passes' rows of every frozen repository.
    if (summary.gradingMode === "criteria") seedCriteria(project);
    if (seed.id === PJ_CRITERIA_RELEASED) seedContestations(project);
    // The locked one was synced with a message after its grading (ADR-132 §10): its frozen repositories were graded before.
    if (seed.id === PJ_CRITERIA) {
      Object.assign(project.sync, {
        syncedAt: iso(-1 * D),
        message: { text: MOCK_SYNC_MESSAGE, at: iso(-1 * D) },
        gradedBefore: project.repos.filter((r) => r.frozenAt !== null && isLive(project, r)).length,
      });
      // Past their deadline: the sync skipped every repository (`syncSkips`).
      for (const r of project.repos) Object.assign(r, { syncOutcome: "skipped", syncAt: iso(-1 * D) });
    }
  }
  return seedsNow().map((s) => PROJECTS.get(s.id)!);
}

/** The projects created in this page's life (M3-11's form, `projectNew.ts`), any classroom. */
const CREATED: MockProject[] = [];

export function mockProjects(): MockProject[] {
  return [...seeded(), ...CREATED];
}

/** A project the new project form created, a draft on the lists from now on. */
export function addMockProject(summary: ProjectSummary, classroom: MockProject["classroom"]): void {
  const project: MockProject = {
    summary,
    classroom,
    releasedAt: null,
    contestationClosesAt: null,
    repos: [],
    checkpoints: [],
    read: false,
    sync: { aheadAt: null, aheadCommits: null, syncedAt: null, inProgressReads: 0, message: null, gradedBefore: 0 },
    copy: null,
    resyncReads: 0,
  };
  CREATED.push(project);
  PROJECTS.set(summary.id, project);
}

/**
 * `?notices=1` (F-PROJ-21, M3-09c): what the next re-read of "Labo 2 —
 * pointeurs" finds changed — three pushes, two of them scored, one
 * acceptance — so the page's notices can be seen. The fake stream calls
 * it a moment after the page's first read, then hints `projects`; nothing
 * without `?projects=1`, nor for the student persona.
 */
export function arriveProjectActivity(): void {
  seeded();
  const p = PROJECTS.get("pj-published");
  if (!p) return;
  const at = new Date().toISOString();
  p.repos
    .filter((r) => r.enrollmentId !== null && r.provisionStatus === "ok" && r.invitationStatus === "accepted" && !r.deleted && r.runs.length > 0)
    .slice(0, 3)
    .forEach((r, i) => {
      r.lastCommit = { sha: sha(500 + i), at };
      if (r.live) r.live = { ...r.live, commitCount: r.live.commitCount + 1 };
      if (i < 2) {
        const captured = run(r.id, 50 + i, 0, { points: 9, testsPassed: 9, headSha: r.lastCommit.sha });
        r.runs.unshift(captured);
        r.currentRunId = captured.id;
      }
    });
  const taken = new Set(p.repos.map((r) => r.enrollmentId));
  const student = classroomRoster(p.summary.classroomId).find((s) => s.status === "claimed" && !taken.has(s.id));
  if (!student) return;
  p.repos.push(
    mockRepo({
      id: repoId(SEEDS.find((s) => s.id === "pj-published")!, 900),
      enrollmentId: student.id,
      student,
      fullName: repoName(p.summary.slug, student),
      acceptedAt: at,
      invitationStatus: "pending",
      live: { commitCount: 1, checksPassed: null, checksTotal: null, stale: false },
    }),
  );
}

/** One project of the staff persona, or the 404 of a missing one (a student reads the same 404, invariant 6). */
export function projectOr404(id: string): MockProject {
  seeded();
  const p = PROJECTS.get(id);
  if (role === "student" || !p) throw new MockError(404, "Not found");
  return p;
}

/** A project's name, as a course image names its users (ADR-146, `workspaceImages.ts`); the id when unknown. */
export function mockProjectName(id: string): string {
  seeded();
  return PROJECTS.get(id)?.summary.name ?? id;
}

/**
 * A project's column as the gradebook's settings read it (`columnFacts`,
 * ADR-131 §13): graded and not archived, in any state, a draft's included;
 * null otherwise (`gradebook.ts`).
 */
export function projectColumnOf(id: string): { classroomId: string; released: boolean } | null {
  seeded();
  const p = PROJECTS.get(id);
  if (!p || !projectHasColumn(p.summary)) return null;
  return { classroomId: p.summary.classroomId, released: p.releasedAt !== null };
}

/** Like the server (ADR-141): a graded repository (a score, an adjustment, a counted run) or the release. */
const gradedReposOf = (p: MockProject) => p.repos.filter((r) => r.teacher !== null || r.adjustment !== null || r.runs.length > 0).length;
const holdsStudentWork = (p: MockProject) => p.releasedAt !== null || gradedReposOf(p) > 0;

export function classroomProjectWork(classroomId: string): ClassroomWork {
  const held = [...PROJECTS.values()].filter((p) => p.summary.classroomId === classroomId && holdsStudentWork(p));
  return {
    evaluations: 0,
    projects: held.length,
    attempts: 0,
    gradedRepos: held.reduce((n, p) => n + gradedReposOf(p), 0),
    marks: 0,
    released: held.filter((p) => p.releasedAt !== null).length,
  };
}

export function removeMockProject(p: MockProject): void {
  if (holdsStudentWork(p)) {
    const work = { classrooms: 1, evaluations: 0, projects: 1, attempts: 0, gradedRepos: gradedReposOf(p), marks: 0, released: p.releasedAt ? 1 : 0 };
    throw refuse(409, "holds_student_work", "The project holds students' grades", { work });
  }
  PROJECTS.delete(p.summary.id);
  const created = CREATED.indexOf(p);
  const seed = SEEDS.findIndex((s) => s.id === p.summary.id);
  if (created >= 0) CREATED.splice(created, 1);
  if (seed >= 0) SEEDS.splice(seed, 1);
  const criteriaSeed = CRITERIA_SEEDS.findIndex((s) => s.id === p.summary.id);
  if (criteriaSeed >= 0) CRITERIA_SEEDS.splice(criteriaSeed, 1);
}
