/**
 * 5c. The projects (F-PROJ-01, F-PROJ-03, F-PROJ-13; M3-10, M3-12): a
 * classroom's projects as the staff's lists read them
 * (`ProjectActivitySummary`), one project's page (`ProjectDetail`), a
 * repository's runs (`GradeRunList`), the review checkpoints, and every
 * write the page makes — rename, deadline, strategy and protected files
 * (`PATCH`), publish, archive, restore, delete, a repository's own deadline,
 * its lock and unlock, the teacher's score, the release, a pending
 * invitation resent, the protection re-enabled (M3-12b, M3-12c) —, all
 * checked by `contract.test.ts`.
 * `GET /classrooms/:id/projects` is served here; the Activities section's
 * rows are added by `poll.ts`, which serves `GET /activities`, through
 * {@link projectActivities}.
 *
 * Scene flag `?projects=1`: PRG1-2026 (`r1`, connected to GitHub in
 * `github.ts`) has three projects, one per state — a draft starting next
 * week (every row "not accepted"), a published one due next week whose rows
 * walk every state a repository can be in, and one locked at last week's
 * deadline, every repository frozen, released five days ago with one score
 * changed since (the server then names Release as the primary action) and
 * the "score is the grade" scale falling back on scores out of 100.
 * `?unassigned=1`: publishing the draft is refused `409 unassigned_students`
 * with three names. `?groups=1` (ADR-070, M3-16a): the draft is a group
 * project that names no set yet (Publish answers `409 no_group_set`), and a
 * second draft, "Labo 4 — en binômes", follows PRG1-2026's pairs
 * (`groups.ts`, which asks this section what its sets are used by). M3-16b
 * adds two published group projects on the pairs, one row per group: "Mini-projet
 * — en binômes" follows them (a move touching one of its repositories is
 * confirmed first, one repository has an access to revoke), and "Labo 0 —
 * en binômes", locked and not released, stopped at its deadline with a
 * copy the set has drifted from — its resync names three frozen
 * repositories and an arrival without one, and the release waits while the
 * confirmed resync is applied (two reads). `?unreleased=1`: the locked project is not released yet,
 * so Release is its one action. Without `?projects=1` no classroom has a project, so the
 * default scenes are what they were. The other classrooms are not connected:
 * "New ▾ › Project" there leads to the Settings' connect sheet.
 *
 * The page's first read of a project says `liveStale: true` — the live
 * state of its repositories was not all read in time —, the next ones not:
 * the page's one early refetch is seen once per project. `?notices=1`
 * (M3-09c): the fake stream moves the published project's repositories a
 * moment after the first read and hints `projects`, so the page's notices
 * can be seen (`arriveProjectActivity`).
 */
import {
  ContestationWindowBody,
  type ContestationAnalysisStarted,
  type ContestationProposalView,
  CriteriaIncomplete,
  CriterionGradeWrite,
  criterionConflict,
  GradeAdjustmentWrite,
  snapshotSettings,
  PROJECT_DEFAULTS,
  ProjectContestationResolveBody,
  ProjectGroupResync,
  ProjectPatch,
  ProjectRegradeRequest,
  ProjectReleaseRefusal,
  ProjectSyncRequest,
  ReviewCheckpointCreate,
  ScoreOverride,
  type GradeRunList,
  type GroupConsequence,
  type GradeRunView,
  type ProjectActivitySummary,
  type ProjectCommitSeries,
  type ProjectCriteriaView,
  type ProjectContestationResolution,
  type ProjectContestations,
  type ProjectStaffContestation,
  type ContestationWindow,
  type CriterionCiLog,
  type ProjectCommit,
  type ProjectCommitGraph,
  type ProjectCriterion,
  type ProjectDetail,
  type ProjectDetailGroup,
  type ProjectDetailRow,
  type ProjectDistributionAccess,
  type ProjectGradingRepo,
  type ProjectGradingView,
  type ProjectRegradeAccepted,
  type ProjectValidated,
  type ProjectInvitationResent,
  type ProjectReleaseResult,
  type ProjectRepoDeadlineState,
  type ProjectRepoProtection,
  type ProjectReposAccess,
  type ReposOpeningRefusal,
  type ProjectRepoReview,
  type ProjectRepoScores,
  type ProjectRepoSync,
  type ProjectRepoView,
  type ProjectSyncAccepted,
  type ProjectSyncPreview,
  type RepoAccessState,
  type SyncMessage,
  type ProjectSummary,
  type ReviewCheckpoint,
  type RosterEntry,
} from "@quiz/contracts";
import {
  adjustGrade,
  awardedRange,
  changedAfterRelease,
  checkpointDueAt,
  checkpointRefusal,
  classifyCriterion,
  closeRefusal,
  criteriaScore,
  criteriaTable,
  criteriaTotals,
  currentCriterionRows,
  draftStartsLater,
  localDate,
  editableProjectFields,
  projectBeforePublication,
  projectIsLive,
  projectIsVisible,
  patchedDraftDates,
  previewPaths,
  projectFieldRefusal,
  projectHasColumn,
  projectListDates,
  projectPhase,
  projectPrimaryAction,
  projectScoreGrade,
  proratedByTests,
  resolveFinalScore,
  repoValidation,
  openingOf,
  reposOpeningRefusal,
  reviewState,
  roundPoints,
  teacherScoreMax,
  weekOf,
  windowExtendRefusal,
  withForcedProtected,
  type CriterionGradeLike,
  type FinalScoreSource,
  type GradeAdjustment,
  type OpenableRepo,
  type ProjectDatesChange,
  type ReleasedGrade,
  type ProjectLifeLike,
  type SyncPathChange,
} from "@quiz/domain";

import {
  confirmationNeeded,
  isSetOf,
  lineUuid,
  mockDigest,
  provideMoveConsequences,
  provideSetUses,
  SET_PAIRS,
  setGroupsOf,
  unplacedClaimed,
} from "./groups";
import { classroomRoster, classroomWork, courses, rooms } from "./org";
import { D, flags, H, iso, MockError, MockPayload, nextId, now, on, refuse, role } from "./runtime";

/** PRG1-2026's organization, as `github.ts` names it (which this section, above it, cannot read). */
const ORG = "heig-tin-info";
const PROTECTED = ["criteria.yml", "README.md", ".github/workflows/grading.yml"];
/** The seeded message of the last sync (ADR-132 §10), the same on the staff's page and the students'. */
const MOCK_SYNC_MESSAGE = "Test 3 expected the wrong rounding: it is fixed, and criteria.yml now gives it 2 points.\nNothing to change in your code.";

/** A repository of the mock, mutable: what the page's writes change. */
interface MockRepo {
  id: string;
  enrollmentId: string | null;
  student: RosterEntry;
  fullName: string;
  provisionStatus: ProjectRepoView["provisionStatus"];
  provisionError: string | null;
  invitationStatus: ProjectRepoView["invitationStatus"];
  acceptedAt: string;
  lastCommit: { sha: string; at: string | null } | null;
  ciStatus: ProjectRepoView["ciStatus"];
  live: ProjectRepoView["live"];
  deadlineAt: string | null;
  deadlineAppliedAt: string | null;
  frozenAt: string | null;
  locked: boolean;
  archived: boolean;
  staffLock: boolean | null;
  degraded: boolean;
  teacher: ProjectRepoView["scores"]["teacher"];
  released: ProjectRepoView["released"];
  /** The grade adjustment as stored (ADR-135), with its comment, writer and date. */
  adjustment: (GradeAdjustment & { comment: string; by: string | null; at: string }) | null;
  /** What the release wrote of the grade (`released_grade`, `released_adjustment_comment`); null before it. */
  releasedGrade: ReleasedGrade | null;
  protectionSuspended: boolean;
  deleted: boolean;
  runs: GradeRunView[];
  /** The three slots, by run id. */
  currentRunId: string | null;
  frozenRunId: string | null;
  reviewRunId: string | null;
  /** The final review's ledger row (`trigger = deadline`): claimed, and confirmed by GitHub or not. */
  dispatch: { sha: string; dispatchedAt: string | null } | null;
  /** When the staff last resent the invitation (F-PROJ-07): once a minute. */
  resentAt: number | null;
  /** The sync pull request of the default branch, and what the last sync did here (F-PROJ-12, M3-07). */
  syncPr: ProjectRepoSync["pr"];
  syncOutcome: ProjectRepoSync["outcome"];
  syncAt: string | null;
  /** A group's repository (M3-16b): its set group's id, which the copy groups of the mock keep. */
  groupId: string | null;
  /** An access GitHub has not revoked yet (ADR-070 §4). */
  accessToRevoke: boolean;
  /** A group member's own access when it is not what the row says (ADR-070, 2026-11-19), by roster line. */
  memberAccess?: Record<string, RepoAccessState>;
}

/** A group of a project's copy (ADR-070 §4): the set group's id and name, its members' roster lines, stopped or following. */
interface CopyGroup {
  id: string;
  name: string;
  members: string[];
  stopped: boolean;
}

interface MockProject {
  summary: ProjectSummary;
  classroom: { id: string; name: string; courseCode: string };
  releasedAt: string | null;
  /** ADR-139 §13: the contestation window's closing instant, set by the first release of a criteria project. */
  contestationClosesAt: string | null;
  repos: MockRepo[];
  checkpoints: ReviewCheckpoint[];
  /** The page read it once already: the live state is warm. */
  read: boolean;
  /**
   * The source's sync (F-PROJ-12, M3-07): the source ahead since `aheadAt`
   * by `aheadCommits`, the last pass, and the pass under way — a POST
   * leaves it in progress for one read, then the next read settles it.
   */
  sync: { aheadAt: string | null; aheadCommits: number | null; syncedAt: string | null; inProgressReads: number; message: SyncMessage | null; gradedBefore: number };
  /** A group project's stopped copy; null while it follows its set (it is then the set's groups). */
  copy: CopyGroup[] | null;
  /** A confirmed resync the job is applying (R2): pending for this many reads more. */
  resyncReads: number;
  /** An `online_seb` project (ADR-145): since when its repositories are open to the students, null while closed; absent otherwise. */
  reposOpenedAt?: string | null;
}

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
const sha = (n: number) => (0x9a3f1c00 + n * 0x1f3d7).toString(16).padStart(8, "0").repeat(5).slice(0, 40);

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

/** A slot's score, from the run it names. */
function slot(repo: MockRepo, id: string | null) {
  const r = id ? repo.runs.find((x) => x.id === id) : undefined;
  return r ? { runId: r.id, points: r.points, max: r.max } : null;
}

const runOf = (repo: MockRepo, id: string | null) => (id ? (repo.runs.find((x) => x.id === id) ?? null) : null);

/** The slots a final score is resolved from: the review's, the frozen, the current run. */
const slotRuns = (repo: MockRepo) => ({
  reviewScore: runOf(repo, repo.reviewRunId),
  frozenScore: runOf(repo, repo.frozenRunId),
  score: runOf(repo, repo.currentRunId),
});

/** The final score as the server resolves it: the teacher's (with its own maximum), else the review's, else the frozen (or current) one. */
function finalOf(repo: MockRepo) {
  return resolveFinalScore({
    teacherPoints: repo.teacher?.points ?? null,
    teacherMax: repo.teacher?.max ?? null,
    criteriaScore: criteriaScoreOf(repo),
    ...slotRuns(repo),
  });
}

/** The maximum a teacher's score is held to (`teacherRunMax` of the API): the scored run's, none when it is to verify. */
function runMaxOf(repo: MockRepo): number | null {
  const scored = resolveFinalScore({ criteriaScore: criteriaScoreOf(repo), ...slotRuns(repo) });
  return scored && !scored.toVerify ? scored.max : null;
}

/** The final review's state (`reviewState` of `@quiz/domain`), from the repository and its ledger row. */
function reviewOf(p: MockProject, r: MockRepo): ProjectRepoReview {
  const state = reviewState({
    gradingMode: p.summary.gradingMode,
    frozenAt: r.frozenAt ? new Date(r.frozenAt) : null,
    frozenGradeRunId: r.frozenRunId,
    reviewGradeRunId: r.reviewRunId,
    archivedAt: r.archived ? new Date(r.frozenAt ?? now) : null,
    protectionSuspendedAt: r.protectionSuspended ? new Date(now - H) : null,
    dispatch: r.dispatch
      ? { sha: r.dispatch.sha, dispatchedAt: r.dispatch.dispatchedAt ? new Date(r.dispatch.dispatchedAt) : null }
      : null,
  });
  return { ...state, askedAt: state.askedAt?.toISOString() ?? null };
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

/** What a set is used by (ADR-070 §4): the projects naming it, archived or not, following or stopped. */
provideSetUses((setId) =>
  [...seeded(), ...CREATED]
    .filter((p) => p.summary.groupSetId === setId)
    .map((p) => ({
      id: p.summary.id,
      name: p.summary.name,
      archived: p.summary.archivedAt !== null,
      follows: p.summary.archivedAt === null && p.summary.deadlineAppliedAt === null,
    })),
);

/** A group project's copy: its stopped groups, or its set's as they stand while it follows. */
function copyOf(p: MockProject): CopyGroup[] {
  if (!p.summary.groupMode || p.summary.groupSetId === null) return [];
  return p.copy ?? setGroupsOf(p.summary.groupSetId).map((g) => ({ ...g, stopped: false }));
}

/** A copy's groups as one comparable string: a stopped copy has drifted when its set's differs. */
const copyKey = (groups: { id: string; name: string; members: string[] }[]): string =>
  JSON.stringify(groups.map((g) => [g.id, g.name, [...g.members].sort()]));

const groupRepo = (p: MockProject, groupId: string | null) => (groupId === null ? undefined : p.repos.find((r) => r.groupId === groupId));

/** One GitHub consequence of a write (ADR-070 §6), as `GroupConsequence` names it. */
function consequence(p: MockProject, group: CopyGroup | { id: string; name: string }, line: string, kind: "lose" | "join", over: Partial<GroupConsequence> = {}): GroupConsequence {
  const student = classroomRoster(p.summary.classroomId).find((s) => s.id === line);
  return {
    projectId: p.summary.id,
    projectName: p.summary.name,
    groupId: group.id,
    groupName: group.name,
    repo: groupRepo(p, group.id)?.fullName ?? null,
    enrollmentId: lineUuid(line),
    nom: student?.nom ?? "",
    prenom: student?.prenom ?? "",
    kind,
    frozen: false,
    acceptClosed: false,
    ...over,
  };
}

/** A set's move reaches the repositories of the published projects that FOLLOW it (ADR-070 §4): who loses, who joins. */
provideMoveConsequences((setId, line, from, to) =>
  [...seeded(), ...CREATED]
    .filter((p) => p.summary.groupSetId === setId && projectIsLive(p.summary.state) && p.summary.archivedAt === null && p.copy === null)
    .flatMap((p) => {
      const groups = copyOf(p);
      const named = (id: string | null) => groups.find((g) => g.id === id);
      return [
        ...(groupRepo(p, from) ? [consequence(p, named(from)!, line, "lose")] : []),
        ...(groupRepo(p, to) ? [consequence(p, named(to)!, line, "join")] : []),
      ];
    }),
);

/**
 * What *Resync with the set* would do to a stopped copy (M3-15b-2b): each
 * student whose copy group is not their set group loses the frozen
 * repository of the first and joins the second's — flagged `acceptClosed`
 * when it has none (R3).
 */
function resyncConsequences(p: MockProject): GroupConsequence[] {
  if (p.copy === null || p.summary.groupSetId === null) return [];
  const set = setGroupsOf(p.summary.groupSetId);
  const placeIn = (groups: { id: string; name: string; members: string[] }[], line: string) => groups.find((g) => g.members.includes(line));
  const lines = new Set([...p.copy, ...set].flatMap((g) => g.members));
  return [...lines].flatMap((line) => {
    const was = placeIn(p.copy!, line);
    const now = placeIn(set, line);
    if (was?.id === now?.id) return [];
    return [
      ...(was && groupRepo(p, was.id) ? [consequence(p, was, line, "lose", { frozen: true })] : []),
      ...(now ? [consequence(p, now, line, "join", groupRepo(p, now.id) ? { frozen: true } : { acceptClosed: true })] : []),
    ];
  });
}

/**
 * The release's readiness, as the API counts it over the live repositories
 * (`releaseCounts` of `deadline.ts`, the `unverified` of `detail.ts`): what
 * the primary action and the phase both read (ADR-104).
 */
function readinessOf(p: MockProject) {
  const live = p.repos.filter((r) => isLive(p, r));
  return {
    state: p.summary.state,
    publishMode: p.summary.publishMode,
    deadlineStrategy: p.summary.deadlineStrategy,
    gradingMode: p.summary.gradingMode,
    live: live.length,
    frozen: live.filter((r) => r.frozenAt !== null).length,
    unverified: live.filter((r) => finalOf(r)?.toVerify === true).length,
    unvalidated: unvalidatedOf(p).length,
    released: p.releasedAt !== null,
  };
}

const activityOf = (p: MockProject): ProjectActivitySummary => ({
  kind: "project",
  id: p.summary.id,
  title: p.summary.name,
  state: p.summary.state,
  phase: projectPhase(readinessOf(p)),
  classroom: p.classroom,
  ...projectListDates(p.summary),
  source: p.summary.source,
  distribution: p.summary.distribution,
  // Like the server: the provisioned repositories, an archived project's included.
  participantCount: p.repos.filter((r) => r.provisionStatus === "ok" && !r.deleted).length,
});

/** Every project the staff persona's lists show: none without `?projects=1`, but those created; the archive aside. */
export function projectActivities(archived = false): ProjectActivitySummary[] {
  return [...seeded(), ...CREATED]
    .filter((p) => (p.summary.archivedAt !== null) === archived)
    .map(activityOf);
}

/** A classroom's projects, for its staff; anyone else reads the 404 of a missing classroom. */
on("GET", "/app/api/classrooms/:id/projects", (m, _b, url) => {
  const id = m.groups!.id!;
  if (role === "student" || !rooms.some((r) => r.id === id)) throw new MockError(404, "Not found");
  return projectActivities(url.searchParams.get("archived") === "1").filter((p) => p.classroom.id === id);
});

/** One project of the staff persona, or the 404 of a missing one (a student reads the same 404, invariant 6). */
export function projectOr404(id: string): MockProject {
  seeded();
  const p = PROJECTS.get(id);
  if (role === "student" || !p) throw new MockError(404, "Not found");
  return p;
}

/**
 * A project's column as the gradebook's settings read it (`columnFacts`,
 * ADR-131 §13): graded and not archived, in any state, a draft's included;
 * null otherwise (`gradebook.ts`).
 */
/** A project's name, as a course image names its users (ADR-146, `workspaceImages.ts`); the id when unknown. */
export function mockProjectName(id: string): string {
  seeded();
  return PROJECTS.get(id)?.summary.name ?? id;
}

export function projectColumnOf(id: string): { classroomId: string; released: boolean } | null {
  seeded();
  const p = PROJECTS.get(id);
  if (!p || !projectHasColumn(p.summary)) return null;
  return { classroomId: p.summary.classroomId, released: p.releasedAt !== null };
}

/** A live repository: provisioned, not deleted, its project not archived (`LIVE` of `deadline.ts`). */
const isLive = (p: MockProject, r: MockRepo) => r.provisionStatus === "ok" && !r.deleted && p.summary.archivedAt === null;

/** A repository as the opening reads it (ADR-145): its student's work, a commit of theirs (the mock keeps no receipts). */
const openableOf = (r: MockRepo): OpenableRepo => ({
  groupId: r.groupId,
  provisionStatus: r.provisionStatus,
  fullName: r.fullName,
  deletedAt: r.deleted ? iso(0) : null,
  frozenAt: r.frozenAt,
  work: commitsOf(r) > 0,
});

/** An `online_seb` project's opening (ADR-145), as the server reads it (`reposOpening`); null in another mode. */
function reposAccessOf(p: MockProject): { view: ProjectReposAccess; refusal: ReposOpeningRefusal | null } | null {
  if (p.reposOpenedAt === undefined) return null;
  const facts = p.repos.filter((r) => isLive(p, r)).map(openableOf);
  const { live, frozen } = readinessOf(p);
  const openable = facts.filter((f) => openingOf(f) === "open").length;
  return {
    refusal: reposOpeningRefusal({
      workMode: "online_seb",
      gradingMode: p.summary.gradingMode,
      projectArchived: p.summary.archivedAt !== null,
      classroomArchived: false,
      released: p.releasedAt !== null,
      live,
      frozen,
      openable,
    }),
    view: { openedAt: p.reposOpenedAt, openable, nothingToOpen: facts.filter((f) => openingOf(f) === "nothing").length, sameSource: ["Test de labo 1 — rattrapage"] },
  };
}

function deadlineState(p: MockProject, r: MockRepo): ProjectRepoDeadlineState {
  return {
    id: r.id,
    fullName: r.fullName,
    deadlineAt: r.deadlineAt,
    effectiveDeadlineAt: r.deadlineAt ?? p.summary.deadlineAt,
    deadlineAppliedAt: r.deadlineAppliedAt,
    frozenAt: r.frozenAt,
    locked: r.locked,
    archived: r.archived,
    staffLock: r.staffLock,
    degraded: r.degraded,
  };
}

/** GitHub's id once provisioned: a stable number drawn from the mock's own id. */
export const githubRepoIdOf = (r: MockRepo): number | null =>
  r.provisionStatus === "ok" ? [...r.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1_000_000_000, 7) + 1 : null;

/**
 * The online workspace's collection at the deadline (ADR-130 §7), with
 * `?collected=1`: for the individual repositories whose deadline was
 * applied, one state each in turn, so the page shows them all.
 */
function mockCollection(p: MockProject, r: MockRepo): ProjectRepoView["collection"] {
  if (!flags.collected || r.groupId !== null || r.deadlineAppliedAt === null) return null;
  const deadlineAt = p.summary.deadlineAt;
  const at = iso(new Date(deadlineAt).getTime() + 25_000);
  const states: ProjectRepoView["collection"][] = [
    { outcome: "collected", reason: null, deadlineAt, at, unreadable: 0, sha: sha(7) },
    { outcome: "unchanged", reason: null, deadlineAt, at, unreadable: 0, sha: null },
    { outcome: "collected", reason: null, deadlineAt, at, unreadable: 2, sha: sha(8) },
    { outcome: "failed", reason: "timeout", deadlineAt, at, unreadable: null, sha: null },
    { outcome: "too_late", reason: null, deadlineAt, at, unreadable: null, sha: null },
    { outcome: null, reason: null, deadlineAt, at, unreadable: null, sha: null },
    { outcome: "no_snapshot", reason: null, deadlineAt, at, unreadable: null, sha: null },
    // ADR-149 §2: at the students' choice, a last push from the student's machine is not collected over.
    { outcome: "last_push_local", reason: null, deadlineAt, at, unreadable: null, sha: null },
  ];
  return states[p.repos.indexOf(r) % states.length]!;
}

/**
 * A repository's grade as the server gives it (`repoScores`, ADR-135): the
 * final score's grade by the project's scale, through the adjustment; the
 * adjustment's view; what a release would write of them.
 */
function gradeOf(p: MockProject, r: MockRepo) {
  const final = finalOf(r);
  const base = final ? (projectScoreGrade(p.summary, final.source, final.points, final.max)?.grade ?? null) : null;
  const adjusted = adjustGrade(base, r.adjustment);
  const adjustment: ProjectRepoView["scores"]["adjustment"] = r.adjustment && {
    kind: r.adjustment.kind,
    value: r.adjustment.value,
    comment: r.adjustment.comment,
    by: r.adjustment.by,
    at: r.adjustment.at,
    base: adjusted?.base ?? null,
    moved: adjusted?.moved ?? null,
  };
  const grade = adjusted?.grade ?? null;
  const releasable: ReleasedGrade = {
    grade,
    adjustmentComment: grade !== null && r.adjustment ? r.adjustment.comment : null,
    points: final?.points ?? null,
    max: final?.max ?? null,
  };
  return { final: final && { ...final, grade: adjusted && { grade: adjusted.grade } }, adjustment, releasable };
}

function repoView(p: MockProject, r: MockRepo): ProjectRepoView {
  // As the server grades them (`projectScoreGrade`): none for the CI's share of a project graded by criteria.
  const graded = (s: { runId: string; points: number | null; max: number | null } | null, source: FinalScoreSource) =>
    s ? { ...s, grade: projectScoreGrade(p.summary, source, s.points, s.max) } : null;
  const { final, adjustment, releasable } = gradeOf(p, r);
  const latest = r.runs[0];
  return {
    ...deadlineState(p, r),
    githubRepoId: githubRepoIdOf(r),
    provisionStatus: r.provisionStatus,
    provisionError: r.provisionError,
    invitationStatus: r.invitationStatus,
    acceptedAt: r.acceptedAt,
    lastCommit: r.lastCommit,
    ciStatus: r.ciStatus,
    // The student's count: GitHub's total less the App's initial commit (the mock keeps no receipts).
    commits: commitsOf(r),
    // Nobody reading it: all unattributed. `detailOf` gives the readers theirs.
    unattributed: mockSeries(commitsOf(r), Date.parse(p.summary.startAt), 3),
    live: p.read ? r.live : null,
    scores: {
      current: graded(slot(r, r.currentRunId), "ci"),
      frozen: graded(slot(r, r.frozenRunId), "ci"),
      review: graded(slot(r, r.reviewRunId), "review"),
      teacher: r.teacher,
      final,
      adjustment,
      scoreMax: runMaxOf(r),
    },
    review: reviewOf(p, r),
    sync: { pr: r.syncPr, outcome: r.syncOutcome, at: r.syncAt },
    released: r.released,
    flags: {
      protectionSuspended: r.protectionSuspended,
      toVerify: [r.currentRunId, r.frozenRunId, r.reviewRunId].some((id) => r.runs.find((x) => x.id === id)?.toVerify),
      multiple: r.runs.some((x) => x.parseStatus === "multiple"),
      malformed: latest?.parseStatus === "malformed" ? latest.parseDetail : null,
      clamped: [r.currentRunId, r.frozenRunId, r.reviewRunId].some((id) => r.runs.find((x) => x.id === id)?.clamped),
      deleted: r.deleted,
      changedAfterRelease: r.releasedGrade !== null && changedAfterRelease(true, releasable, r.releasedGrade),
    },
    accessToRevoke: r.accessToRevoke,
    collection: mockCollection(p, r),
    nothingToOpen: p.reposOpenedAt !== undefined && isLive(p, r) && openingOf(openableOf(r)) === "nothing",
  };
}

/**
 * The pass a POST …/sync left under way, settled by the read after the next
 * (the API's job): every live repository not locked nor past its deadline
 * gets its pull request opened or updated, the others are skipped; the
 * source is no longer ahead.
 */
function settleSync(p: MockProject): void {
  if (p.sync.inProgressReads === 0) return;
  if (--p.sync.inProgressReads > 0) return;
  const at = iso(0);
  let next = 10;
  for (const r of p.repos) {
    const open = isLive(p, r) && !r.locked && Date.parse(r.deadlineAt ?? p.summary.deadlineAt) > now;
    if (!open) Object.assign(r, { syncOutcome: "skipped", syncAt: at });
    else if (r.syncPr?.state === "open") Object.assign(r, { syncOutcome: "updated", syncAt: at });
    else Object.assign(r, { syncOutcome: "opened", syncPr: { number: next++, state: "open" }, syncAt: at });
  }
  Object.assign(p.sync, { aheadAt: null, aheadCommits: null, syncedAt: at });
}

/**
 * A student's own access to the repository they read (ADR-070, 2026-11-19):
 * none when nobody is invited on it, unlinked without a linked account, else
 * what the mock seeded for them, else the row's.
 */
function accessOf(repo: MockRepo, student: { id: string; githubLogin: string | null }): RepoAccessState | null {
  if (repo.invitationStatus === "none") return null;
  if (student.githubLogin === null) return "unlinked";
  return repo.memberAccess?.[student.id] ?? (repo.invitationStatus === "pending" ? "pending" : "joined");
}

/** The student's count: GitHub's total less the App's initial commit (the mock keeps no receipts). */
const commitsOf = (r: MockRepo): number => (r.live ? Math.max(0, r.live.commitCount - 1) : 0);

/**
 * `n` commits as a series (ADR-136), spread over the weeks from `from` (the
 * project's start) to this one: more of them as the deadline nears, a quiet
 * week now and then, decided by `salt` so the screenshots never move.
 */
function mockSeries(n: number, from: number, salt = 0): ProjectCommitSeries {
  const span = Math.max(1, Math.min(12, Math.floor((now - Math.min(from, now)) / (7 * D)) + 1));
  const weights = Array.from({ length: span }, (_, i) => (span > 2 && (i + salt) % 4 === 3 ? 0 : 1 + i + ((i * 7 + salt) % 3)));
  const total = weights.reduce((a, b) => a + b, 0);
  const counts = weights.map((w) => Math.floor((n * w) / total));
  // What the rounding left goes to the latest weeks that have any.
  for (let left = n - counts.reduce((a, b) => a + b, 0), i = span - 1; left > 0; i = (i - 1 + span) % span) {
    if (weights[i]! > 0) {
      counts[i]! += 1;
      left -= 1;
    }
  }
  const week = (ago: number) => weekOf(localDate(new Date(now - ago * 7 * D)));
  return { n, weeks: counts.flatMap((c, i) => (c > 0 ? [{ weekStart: week(span - 1 - i), n: c }] : [])) };
}

/** Each joined reader's share of the count (ADR-136), in roster order: a student alone authors most of it, a group splits it; the rest is unattributed. */
const AUTHORED = { alone: [0.9], group: [0.55, 0.35, 0.15] };

/** A teacher's test repository (ADR-077): the staff seat's row, modelled on `repo`'s state, badged by the page. */
function staffTestRow(p: MockProject, repo: MockRepo): ProjectDetailRow {
  const view = repoView(p, repo);
  const fullName = `${repo.fullName.split("/")[0]}/${p.summary.slug}-claire-martin-test`;
  return {
    group: null,
    staff: true,
    student: {
      enrollmentId: "11111111-1111-4111-8111-1111111111aa",
      userId: "11111111-1111-4111-8111-1111111111bb",
      nom: "Martin",
      prenom: "Claire",
      email: "claire.martin@heig-vd.ch",
      claimed: true,
      githubLogin: "claire-martin-test",
    },
    repo: { ...view, id: `${view.id}-staff`, fullName },
    access: "joined",
    authored: null,
  };
}

function detailOf(p: MockProject): ProjectDetail {
  settleSync(p);
  const roster = classroomRoster(p.summary.classroomId);
  // A group project (M3-16b): each student reads their copy group's repository; an individual one, their own.
  const copy = copyOf(p);
  const groupOfLine = new Map(copy.flatMap((g) => g.members.map((line) => [line, g] as const)));
  const byEnrollment = new Map(p.repos.filter((r) => r.enrollmentId && r.groupId === null).map((r) => [r.enrollmentId!, r]));
  const groupView = (g: CopyGroup | undefined): ProjectDetailGroup | null => (g ? { id: g.id, name: g.name, stopped: g.stopped } : null);
  const rows: ProjectDetailRow[] = [
    ...roster
      .slice()
      .sort((a, b) => `${a.nom} ${a.prenom}`.localeCompare(`${b.nom} ${b.prenom}`))
      .map((s) => {
        const group = groupOfLine.get(s.id);
        const repo = p.summary.groupMode ? groupRepo(p, group?.id ?? null) : byEnrollment.get(s.id);
        return {
          group: groupView(group),
          student: {
            enrollmentId: s.id,
            userId: s.userId,
            nom: s.nom,
            prenom: s.prenom,
            email: s.email,
            claimed: s.status === "claimed",
            githubLogin: s.githubLogin,
          },
          repo: repo ? repoView(p, repo) : null,
          access: repo ? accessOf(repo, s) : null,
          authored: null as ProjectCommitSeries | null,
          staff: false,
        };
      }),
    // The repositories no roster student reads: a student who left, or a group no one is in any more.
    ...p.repos
      .filter((r) => (r.groupId === null ? r.enrollmentId === null : !copy.some((g) => g.id === r.groupId && g.members.length > 0)))
      .map((r) => ({
        group: groupView(copy.find((g) => g.id === r.groupId)),
        student: {
          enrollmentId: null,
          userId: r.student.userId,
          nom: r.student.nom,
          prenom: r.student.prenom,
          email: r.student.email,
          claimed: true,
          githubLogin: r.student.githubLogin,
        },
        repo: repoView(p, r),
        access: null,
        authored: null,
        staff: false,
      })),
  ];
  // Who authored the commits (ADR-136): each repository's readers on the roster, a member not in the repository none.
  for (const repo of p.repos) {
    const read = rows.filter((row) => row.repo?.id === repo.id && row.student.enrollmentId !== null);
    let left = commitsOf(repo);
    const authored = read.map((row, k) => {
      const shares = read.length === 1 ? AUTHORED.alone : AUTHORED.group;
      const n = row.access === "joined" && row.student.claimed ? Math.min(Math.round(commitsOf(repo) * (shares[k] ?? 0.1)), left) : 0;
      left -= n;
      return n;
    });
    const from = Date.parse(p.summary.startAt);
    read.forEach((row, k) =>
      Object.assign(row, { authored: mockSeries(authored[k]!, from, k), repo: { ...row.repo!, unattributed: mockSeries(left, from, 3) } }),
    );
  }
  const drifted = p.copy !== null && p.summary.groupSetId !== null && copyKey(p.copy) !== copyKey(setGroupsOf(p.summary.groupSetId));
  const pending = p.resyncReads > 0;
  if (pending) p.resyncReads -= 1;
  const readiness = readinessOf(p);
  const views = rows.map((r) => r.repo).filter((r): r is ProjectRepoView => r !== null);
  const counts = { live: readiness.live, frozen: readiness.frozen };
  const detail: ProjectDetail = {
    ...p.summary,
    phase: projectPhase(readiness),
    releasedAt: p.releasedAt,
    primaryAction: projectPrimaryAction({
      ...readiness,
      archived: p.summary.archivedAt !== null,
      startsLater: draftStartsLater({ publishMode: p.summary.publishMode, startAt: new Date(p.summary.startAt) }, new Date(now)),
      sourceAhead: p.sync.aheadAt !== null,
      changedAfterRelease: views.filter((r) => r.flags.changedAfterRelease).length,
      reposOpenable: p.reposOpenedAt === null && reposAccessOf(p)?.refusal === null,
    }),
    counts,
    reposAccess: reposAccessOf(p)?.view ?? null,
    sync: {
      ahead: p.sync.aheadAt === null ? null : { pushedAt: p.sync.aheadAt, commits: p.sync.aheadCommits },
      inProgress: p.sync.inProgressReads > 0,
      syncedAt: p.sync.syncedAt,
      last:
        p.repos.some((r) => r.syncOutcome !== null)
          ? {
              opened: p.repos.filter((r) => r.syncOutcome === "opened").length,
              updated: p.repos.filter((r) => r.syncOutcome === "updated").length,
              upToDate: p.repos.filter((r) => r.syncOutcome === "up_to_date").length,
              failed: p.repos.filter((r) => r.syncOutcome === "failed").length,
              skipped: p.repos.filter((r) => r.syncOutcome === "skipped").length,
            }
          : null,
      message: p.sync.message,
      gradedBefore: p.sync.gradedBefore,
    },
    // Stale only when there was live state to read.
    liveStale: !p.read && readiness.live > 0,
    // A stopped copy the set moved away from since (M3-16b); a confirmed resync owed for two reads (R2).
    groupsDrifted: drifted && projectIsLive(p.summary.state),
    groupSyncPending: pending,
    // `?staffrepo=1`: the teacher's own test repository (ADR-077), after the students', counted nowhere above.
    rows: flags.staffrepo && !p.summary.groupMode && p.repos[0] ? [...rows, staffTestRow(p, p.repos[0])] : rows,
  };
  p.read = true;
  return detail;
}

/**
 * *Resync with the set* (ADR-070 §4, M3-15b-2b): refused once released or
 * archived; with GitHub consequences, `409 needs_confirmation` until the
 * digest comes back; then (a 204 either way) the copy takes the set's
 * groups — still stopped — and, if anything reached GitHub, the job owes
 * it for two reads (R2).
 */
on("POST", "/app/api/projects/:id/groups/resync", (m, raw) => {
  const p = projectOr404(m.groups!.id!);
  const parsed = ProjectGroupResync.safeParse(raw);
  if (!parsed.success) throw new MockPayload(400, { error: "validation", message: parsed.error.message });
  if (projectBeforePublication(p.summary.state)) return undefined;
  if (!p.summary.groupMode || p.summary.groupSetId === null) throw refuse(409, "no_group_set", "The project follows no group set");
  if (p.summary.archivedAt !== null) throw refuse(409, "project_archived", "An archived project resyncs nothing");
  if (p.releasedAt !== null) throw refuse(409, "released", "The project is released");
  const consequences = resyncConsequences(p);
  if (consequences.length > 0 && parsed.data.confirm !== mockDigest(consequences)) throw confirmationNeeded(consequences);
  // Applied: the copy takes the set's groups, still stopped; what reaches GitHub is owed for two reads.
  if (p.copy !== null) p.copy = setGroupsOf(p.summary.groupSetId).map((g) => ({ ...g, stopped: true }));
  if (consequences.length > 0) p.resyncReads = 2;
  return undefined;
});

/** The source's sync (F-PROJ-12, M3-07): 202, the pass settled by the read after the next. */
on("POST", "/app/api/projects/:id/sync", (m, raw) => {
  const p = projectOr404(m.groups!.id!);
  const parsed = ProjectSyncRequest.safeParse(raw ?? {});
  if (!parsed.success) throw new MockPayload(400, { error: "validation", message: parsed.error.message });
  syncRefusal(p);
  p.sync.inProgressReads = 2;
  // ADR-132 §10: the latest message replaces the previous (the same text keeps its date), none clears it; never on a draft.
  const text = projectIsVisible(p.summary.state) ? parsed.data.message || null : null;
  p.sync.message = text === null ? null : text === p.sync.message?.text ? p.sync.message : { text, at: iso(0) };
  const answer: ProjectSyncAccepted = { requestedAt: iso(0) };
  return answer;
});

/** What the sync and its preview refuse alike. */
function syncRefusal(p: MockProject): void {
  if (p.summary.archivedAt !== null) throw refuse(409, "project_archived", "An archived project syncs nothing");
  if (p.summary.distribution === null) throw refuse(409, "distribution_missing", "The distribution repository is not built");
  if (p.sync.inProgressReads > 0) throw refuse(409, "sync_in_progress", "A sync is under way");
}

/**
 * The sync's preview (ADR-132 §10): a sample of each kind while the source
 * is ahead — the protected files of the project among them —, nothing to
 * send otherwise (`?syncempty=1` too).
 */
on("GET", "/app/api/projects/:id/sync/preview", (m): ProjectSyncPreview => {
  const p = projectOr404(m.groups!.id!);
  syncRefusal(p);
  if (flags.distfail) throw refuse(502, "sync_failed", "Updating the distribution repository failed: try again");
  const changes: SyncPathChange[] =
    p.sync.aheadAt === null || flags.syncempty
      ? []
      : [
          { path: "src/main.c", change: "modified" },
          { path: "src/util.c", change: "added" },
          { path: "tests/test_rounding.c", change: "modified" },
          { path: "docs/old-notes.md", change: "deleted" },
          ...p.summary.protectedFiles.filter((f) => f.split("/").pop()!.includes(".")).map((path) => ({ path, change: "modified" as const })),
        ];
  return {
    // The mock's criteria projects play a schema-3 one here (ADR-132 §2), though their sample snapshot says 2.
    protectedGraded: p.summary.gradingMode === "criteria",
    branches: p.summary.branches.map((branch) => ({ branch, ...previewPaths(changes, p.summary.protectedFiles) })),
  };
});

/** The caller's own `pull` on the distribution (#899): invited at the first click, already in at the next. */
const distributionAsked = new Set<string>();
on("POST", "/app/api/projects/:id/distribution/access", (m): ProjectDistributionAccess => {
  const p = projectOr404(m.groups!.id!);
  if (p.summary.distribution === null) throw refuse(409, "distribution_missing", "The distribution repository is not built");
  const status = distributionAsked.has(p.summary.id) ? "accepted" : "pending";
  distributionAsked.add(p.summary.id);
  return { status, invitationsUrl: `https://github.com/${p.summary.distribution.fullName}/invitations` };
});

on("GET", "/app/api/projects/:id", (m) => detailOf(projectOr404(m.groups!.id!)));

/** The patch rules of `lifecycle.ts`: a field outside `editable` is refused, a past deadline too; a later one reopens. */
on("PATCH", "/app/api/projects/:id", (m, raw) => {
  const p = projectOr404(m.groups!.id!);
  const parsed = ProjectPatch.safeParse(raw);
  if (!parsed.success) throw new MockPayload(400, { error: "validation", message: parsed.error.message });
  const body = parsed.data;
  const s = p.summary;
  for (const [field, value] of Object.entries(body)) {
    if (value === undefined || JSON.stringify(value) === JSON.stringify((s as Record<string, unknown>)[field])) continue;
    const code = projectFieldRefusal(lifeOf(s, p.releasedAt), field as ProjectSummary["editable"][number], new Date(now), value);
    if (code) throw refuse(409, code, `${field} cannot change now`);
  }
  // The dates the patch leaves: the rule of the API's `patchProject` (`patchedDraftDates`).
  const changed: ProjectDatesChange = {};
  if (body.publishMode !== undefined && body.publishMode !== s.publishMode) changed.publishMode = body.publishMode;
  if (body.startAt !== undefined && body.startAt !== s.startAt) changed.startAt = new Date(body.startAt);
  if (body.deadlineAt !== undefined && body.deadlineAt !== s.deadlineAt) changed.deadlineAt = new Date(body.deadlineAt);
  if (body.durationMinutes !== undefined && body.durationMinutes !== s.durationMinutes) changed.durationMinutes = body.durationMinutes;
  const dates = patchedDraftDates(
    { state: s.state, publishMode: s.publishMode, startAt: new Date(s.startAt), deadlineAt: new Date(s.deadlineAt), durationMinutes: s.durationMinutes },
    changed,
    new Date(now),
  );
  if (!dates.ok) {
    const refusals = {
      deadline_past: [422, "The deadline has passed"],
      start_past: [422, "The start has passed"],
      duration_needs_manual: [400, "A duration only applies to a manual publication"],
      deadline_before_start: [400, "The deadline must come after the start"],
    } as const;
    const [status, message] = refusals[dates.refusal];
    throw refuse(status, status === 400 ? "validation" : dates.refusal, message);
  }
  if (body.publishMode !== undefined) s.publishMode = body.publishMode;
  s.startAt = dates.startAt.toISOString();
  if (body.durationMinutes !== undefined) s.durationMinutes = body.durationMinutes;
  if (dates.deadlineAt.getTime() !== Date.parse(s.deadlineAt)) {
    // The reopen (F-PROJ-09): the project and the repositories at its deadline.
    if (s.state === "locked") {
      s.state = "published";
      s.deadlineAppliedAt = null;
      for (const r of p.repos) {
        if (r.deadlineAt !== null || !isLive(p, r)) continue;
        r.deadlineAppliedAt = null;
        r.frozenAt = null;
        r.frozenRunId = null;
        r.reviewRunId = null;
        r.staffLock = null;
        r.locked = false;
        r.archived = false;
      }
    }
    s.deadlineAt = dates.deadlineAt.toISOString();
    for (const c of p.checkpoints) {
      if (c.offsetDays !== null && c.dispatchedAt === null) c.dueAt = checkpointDueAt(new Date(s.deadlineAt), c.offsetDays).toISOString();
    }
  }
  // ADR-070 §7: a group project names a set of its own classroom; leaving group mode clears it.
  if (body.groupSetId && !isSetOf(s.classroomId, body.groupSetId)) {
    throw refuse(422, "unknown_group_set", "The group set is not one of the project's classroom");
  }
  if (body.groupMode !== undefined) {
    s.groupMode = body.groupMode;
    if (!body.groupMode) s.groupSetId = null;
  }
  if (body.groupSetId !== undefined) {
    if (body.groupSetId !== null && !s.groupMode) throw refuse(400, "validation", "A group set only applies to a group project");
    s.groupSetId = body.groupSetId;
  }
  if (body.name !== undefined) s.name = body.name;
  if (body.deadlineStrategy !== undefined) s.deadlineStrategy = body.deadlineStrategy;
  if (body.protectedFiles !== undefined) s.protectedFiles = body.protectedFiles;
  if (body.graceMinutes !== undefined) s.graceMinutes = body.graceMinutes;
  if (body.contestationDays !== undefined) s.contestationDays = body.contestationDays;
  if (body.gradingMode === "criteria" && s.gradingMode !== "criteria") {
    // ADR-106 §1: the switch reads the source's file; `?criteriafail=1` stands for one missing.
    if (flags.criteriafail) throw criteriaMissing();
    CRITERIA.set(p.summary.id, sampleSnapshot(iso(-2 * H)));
  }
  if (body.gradingMode !== undefined) s.gradingMode = body.gradingMode;
  // ADR-119 §9: in `criteria` mode the workflows and the criteria stay protected.
  s.protectedFiles = withForcedProtected(s.protectedFiles, s.gradingMode);
  for (const field of ["testsCriterion", "identityCriterion"] as const) {
    const id = body[field];
    if (id && !SAMPLE_LEAVES.some((leaf) => leaf.id === id)) {
      throw refuse(422, "unknown_criterion", `The ${field} names no criterion of the snapshot`, { field });
    }
  }
  const identity = SAMPLE_LEAVES.find((leaf) => leaf.id === body.identityCriterion);
  if (identity && !proratedByTests(identity)) {
    throw refuse(422, "identity_criterion_invalid", "The identity criterion is a bonus or a penalty", { field: "identityCriterion" });
  }
  const touched = body.testsCriterion !== undefined || body.identityCriterion !== undefined;
  if (
    touched &&
    criterionConflict({
      testsCriterion: body.testsCriterion === undefined ? s.testsCriterion : body.testsCriterion,
      identityCriterion: body.identityCriterion === undefined ? s.identityCriterion : body.identityCriterion,
    })
  ) {
    throw refuse(422, "criterion_conflict", "The identity criterion is the tests criterion", { field: "identityCriterion" });
  }
  for (const key of ["testsCriterion", "identityCriterion", "buildCommand", "testCommand", "evidenceOutputs"] as const) {
    if (body[key] !== undefined) (s as Record<string, unknown>)[key] = body[key];
  }
  if (body.gradingScale !== undefined) s.gradingScale = body.gradingScale;
  s.editable = editableProjectFields(lifeOf(s, p.releasedAt), new Date(now));
  return s;
});

// ---------------------------------------------------------------- grading by criteria (ADR-106 §2)

/** The facts of a summary the patch rule reads (`lifeOf` of the API). */
function lifeOf(s: ProjectSummary, releasedAt: string | null): ProjectLifeLike {
  return { state: s.state, deadlineAt: new Date(s.deadlineAt), released: releasedAt !== null, gradingMode: s.gradingMode };
}

/**
 * Labo 00's criteria, shortened: what a switch or a reload reads in the mock.
 * `code` nests two sections beside a leaf of its own, so the matrix of the
 * Grading tab has a tree to fold (ADR-106 §2); 20 points, a penalty and a bonus.
 */
const SAMPLE_LEAVES: Omit<ProjectCriterion, "kind">[] = [
  { id: "rendu.all-tests-passed", sectionPath: ["rendu"], description: "Les tests automatiques passent", maxPoints: 8, prompt: "…" },
  { id: "code.structure.modules", sectionPath: ["code", "structure"], description: "Le programme est découpé en modules cohérents", maxPoints: 2, prompt: "…" },
  { id: "code.structure.entetes", sectionPath: ["code", "structure"], description: "Chaque module a un en-tête minimal et protégé", maxPoints: 1, prompt: "…" },
  { id: "code.style.nommage", sectionPath: ["code", "style"], description: "Les identificateurs sont explicites et cohérents", maxPoints: 1, prompt: "…" },
  { id: "code.style.format", sectionPath: ["code", "style"], description: "Le code est formaté de façon uniforme", maxPoints: 1, prompt: "…" },
  { id: "code.memoire", sectionPath: ["code"], description: "Toute mémoire allouée est libérée", maxPoints: 1, prompt: "…" },
  { id: "rapport.reponses", sectionPath: ["rapport"], description: "Le rapport répond aux neuf points de l'énoncé", maxPoints: 3, prompt: "…" },
  { id: "rapport.presentation", sectionPath: ["rapport"], description: "Le rapport est bien présenté", maxPoints: 1, prompt: "…", milestone: "mid" },
  { id: "rapport.redaction", sectionPath: ["rapport"], description: "La rédaction est soignée", maxPoints: 1, prompt: "…" },
  { id: "rapport.cle-privee", sectionPath: ["rapport"], description: "Aucune clé SSH privée dans le dépôt", maxPoints: -3, prompt: "…" },
  { id: "git.commits", sectionPath: ["git"], description: "L'historique Git est propre, l'identité configurée", maxPoints: 1 },
  { id: "bonus.proactivite", sectionPath: ["bonus"], description: "Au-delà du minimum demandé", maxPoints: 0, bonusPoints: 1, prompt: "…" },
];

/** The snapshots, by project. */
const CRITERIA = new Map<string, Omit<NonNullable<ProjectCriteriaView["snapshot"]>, "leaves" | "max" | "bonusMax">>();

function sampleSnapshot(loadedAt: string) {
  const sections = ["rendu", "code", "code.structure", "code.style", "rapport", "git", "bonus"].map((id) => ({ id, path: id.split("."), description: null }));
  return { schemaVersion: 2 as const, fileSha: "3f1c2a9", sourceSha: "9b4e7d21c0a5", loadedAt, grading: { context: null, sources: [] }, sections };
}

function criteriaViewOf(p: MockProject): ProjectCriteriaView {
  const snap = CRITERIA.get(p.summary.id);
  if (!snap) return { snapshot: null };
  // The sample is a schema-2 snapshot: the project's settings classify it.
  const settings = snapshotSettings(p.summary, 2);
  return {
    snapshot: {
      ...snap,
      ...criteriaTotals(SAMPLE_LEAVES, {}),
      leaves: SAMPLE_LEAVES.map((leaf) => ({ ...leaf, kind: classifyCriterion(leaf, settings) })),
    },
  };
}

/** `?criteriafail=1`: the source holds no `criteria.yml`. */
const criteriaMissing = () =>
  refuse(409, "criteria_invalid", "criteria.yml is missing or invalid", { errors: [{ path: "criteria.yml", code: "missing_file" }] });

on("GET", "/app/api/projects/:id/criteria", (m) => criteriaViewOf(projectOr404(m.groups!.id!)));

on("POST", "/app/api/projects/:id/criteria/reload", (m) => {
  const p = projectOr404(m.groups!.id!);
  // ADR-139 §13: a released project's reload is the owner's.
  ownerOnReleased(p);
  if (flags.criteriafail) throw criteriaMissing();
  CRITERIA.set(p.summary.id, sampleSnapshot(iso(0)));
  return criteriaViewOf(p);
});

// ---------------------------------------------------------------- the grading screen (ADR-106 §7, §8)

/** A row of `project_criterion_grades`, as the mock keeps it. */
type MockCriterionRow = CriterionGradeLike & { max: number };

/** The rows of each repository graded by criteria, superseded ones included; absent for any other repository. */
const CRITERION_ROWS = new Map<string, MockCriterionRow[]>();
/** The last evidence of each repository graded by criteria. */
const EVIDENCE = new Map<string, NonNullable<ProjectGradingRepo["evidence"]>>();
const SNAPSHOT = { leaves: SAMPLE_LEAVES };

const RATIONALES: Record<string, string[]> = {
  "rapport.reponses": [
    "Les neuf points sont traités ; la réponse au point 6 reste vague sur la portée des variables.",
    "Les réponses 3 et 7 manquent. Le rapport cite <script>alert(1)</script> tel quel.",
    "Sept points sur neuf : la compilation séparée et le rôle du Makefile ne sont pas expliqués.",
  ],
  "rapport.presentation": ["Titres, listes et code mis en forme proprement.", "Pas de titre, le code n'est pas en bloc."],
  "rapport.redaction": ["Rédaction claire, sans faute notable.", "Plusieurs phrases inachevées."],
  "rapport.cle-privee": ["Aucune clé privée trouvée dans le dépôt.", "Une clé id_ed25519 est présente à la racine du dépôt."],
  "bonus.proactivite": ["Rien au-delà de l'énoncé.", "Des tests supplémentaires dans tests/extra."],
};

/**
 * `?pjcriteria=1`: what the passes left on every frozen repository of a
 * project graded by criteria — the tests' row, the model's proposals with
 * their rationale (one quoting a script, shown as text), a failed pass
 * (`llm_budget`) on one; every third repository already validated, the
 * teacher-only `git.commits` written by the teacher there and nowhere else;
 * the tests' row of every other repository locked by a milestone (§5).
 */
function seedCriteria(p: MockProject): void {
  CRITERIA.set(p.summary.id, sampleSnapshot(p.summary.deadlineAt));
  p.repos.forEach((r, i) => {
    if (r.frozenAt === null || !isLive(p, r)) return;
    const at = new Date(Date.parse(r.frozenAt) + 20 * 60_000);
    // Released, every repository was validated first (the release's gate).
    const validated = i % 3 === 0 || p.releasedAt !== null;
    const failed = i === 4 && p.releasedAt === null;
    const rows: MockCriterionRow[] = [];
    const add = (criterionId: string, points: number, source: MockCriterionRow["source"], rationale: string | null = null) => {
      const leaf = SAMPLE_LEAVES.find((l) => l.id === criterionId)!;
      rows.push({ criterionId, points, max: leaf.maxPoints, source, state: validated ? "validated" : "proposed", rationale, reason: null, createdAt: at, lockedAt: null });
    };
    const tests = [8, 6, 4, 7, 8, 5][i % 6]!;
    add("rendu.all-tests-passed", tests, "auto");
    if (i % 2 === 0) rows.at(-1)!.lockedAt = at;
    const pick = (id: string, k: number) => RATIONALES[id]![k % RATIONALES[id]!.length]!;
    if (failed) {
      for (const id of SAMPLE_LEAVES.filter((l) => l.prompt !== undefined && l.id !== "rendu.all-tests-passed").map((l) => l.id)) {
        rows.push({ criterionId: id, points: 0, max: SAMPLE_LEAVES.find((l) => l.id === id)!.maxPoints, source: "llm", state: "proposed", rationale: null, reason: "llm_budget", createdAt: at, lockedAt: null });
      }
    } else {
      add("code.structure.modules", [2, 1.5, 1, 2, 0.5][i % 5]!, "llm");
      add("code.structure.entetes", i % 3 === 2 ? 0 : 1, "llm");
      add("code.style.nommage", [1, 0.5, 1, 0][i % 4]!, "llm");
      add("code.style.format", i % 5 === 3 ? 0.5 : 1, "llm");
      add("code.memoire", [1, 0, 0.5][i % 3]!, "llm");
      add("rapport.reponses", [3, 1.5, 2.5, 1][i % 4]!, "llm", pick("rapport.reponses", i));
      add("rapport.presentation", i % 2 === 0 ? 1 : 0.5, "llm", pick("rapport.presentation", i));
      add("rapport.redaction", i % 2 === 0 ? 1 : 0.5, "llm", pick("rapport.redaction", i));
      add("rapport.cle-privee", i % 7 === 5 ? -3 : 0, "llm", pick("rapport.cle-privee", i % 7 === 5 ? 1 : 0));
      add("bonus.proactivite", i % 4 === 1 ? 1 : 0, "llm", pick("bonus.proactivite", i % 4 === 1 ? 1 : 0));
    }
    if (validated) add("git.commits", 1, "manual", "Identité configurée, messages clairs.");
    CRITERION_ROWS.set(r.id, rows);
    // ADR-135: one validated repository adjusted by a delta after a talk, another pinned over a base that moved since.
    const adjustedAt = new Date(at.getTime() + D).toISOString();
    if (i === 0) {
      r.adjustment = {
        kind: "relative",
        value: -0.4,
        baseAtWrite: null,
        comment: "Défense orale : la libération de la liste chaînée n'est pas expliquée.",
        by: "Prof Démo",
        at: adjustedAt,
      };
    }
    if (i === 3) {
      r.adjustment = { kind: "absolute", value: 4.5, baseAtWrite: 4.1, comment: "Rendu tardif excusé, certificat médical.", by: "Prof Démo", at: adjustedAt };
    }
    EVIDENCE.set(r.id, {
      status: "ok",
      reason: null,
      targetSha: r.lastCommit?.sha ?? sha(i),
      distributionSha: sha(500),
      casesPassed: Math.round((tests * 12) / 8),
      casesTotal: 12,
      build: { exitCode: 0, timedOut: false },
      test: { exitCode: tests === 8 ? 0 : 1, timedOut: false },
      createdAt: at.toISOString(),
    });
  });
}

/** The `criteria` source of a repository (`criteriaScore`): null until it is validated, and off the mode. */
function criteriaScoreOf(r: MockRepo): { points: number; max: number } | null {
  const rows = CRITERION_ROWS.get(r.id);
  return rows ? criteriaScore(SNAPSHOT, rows) : null;
}

/** The live repositories of a project graded by criteria that are not validated: what the release waits for. */
function unvalidatedOf(p: MockProject): string[] {
  if (p.summary.gradingMode !== "criteria") return [];
  return p.repos.filter((r) => isLive(p, r) && !repoValidation(SNAPSHOT, CRITERION_ROWS.get(r.id) ?? []).validated).map((r) => r.id);
}

/** The criterion the mock's CI checks. */
const CI_CRITERION = "rendu.all-tests-passed";

/** A test runner's tail as the CI's log keeps it: `passed` of `total` cases, the failures named; a script quoted, shown as text. */
function ciLog(passed: number, total: number): string {
  const cases = ["parse_empty_line", "parse_quoted", "split_words", "trim_spaces", "join_lines", "count_words", "upper_case", "reverse"];
  const lines = ["$ make test", "gcc -Wall -Wextra -std=c11 -o build/tests tests/*.c src/*.c", "./build/tests"];
  cases.slice(0, total).forEach((name, i) => {
    lines.push(`[ RUN      ] ${name}`);
    lines.push(i < passed ? `[       OK ] ${name}` : `[  FAILED  ] ${name}: expected "<script>a b</script>", got "a"`);
  });
  lines.push(`${passed}/${total} tests passed`);
  return lines.join("\n");
}

/**
 * `GET …/repos/:rid/commits` (ADR-119 §8): a history with a merge — the
 * handed-out commit, the student's work on the default branch and on a
 * branch merged back, a commit whose declared author is no member (neutral),
 * the App's deadline commit — every repository the same shape.
 */
function commitGraphOf(r: MockRepo): ProjectCommitGraph {
  const accepted = Date.parse(r.acceptedAt);
  const hours = (h: number) => new Date(accepted + h * H).toISOString();
  const name = `${r.student.prenom} ${r.student.nom}`;
  const commit = (n: number, parents: number[], message: string, authorName: string, h: number, extra: Partial<ProjectCommit> = {}): ProjectCommit => ({
    sha: sha(900 + n),
    parents: parents.map((p) => sha(900 + p)),
    message,
    authorName,
    authoredAt: hours(h),
    member: authorName === name ? 0 : null,
    receivedAt: hours(h + 0.05),
    mark: null,
    ...extra,
  });
  return {
    status: "ok",
    branches: [{ name: "main", head: sha(908) }],
    members: [{ name, login: r.student.githubLogin ?? null }],
    commits: [
      commit(8, [7], "Deadline", "quiz-app[bot]", 170, { mark: "app" }),
      commit(7, [6], "Answer the report's questions 3 to 9", name, 160),
      commit(6, [4, 5], "Merge branch 'parser'", name, 140),
      commit(5, [3], "Handle quoted words in the parser\n\nA quoted word keeps its spaces.", name, 120),
      commit(4, [2], "Fix the Makefile's test target", "Léa Martin", 100),
      commit(3, [2], "Split the line into words", name, 60),
      commit(2, [1], "Read a line from stdin", name, 30),
      commit(1, [], "Initial commit", "HEIG-VD", -48, { mark: "handout", receivedAt: hours(0) }),
    ],
    truncated: false,
    stale: false,
  };
}

function gradingRepoOf(p: MockProject, r: MockRepo): ProjectGradingRepo {
  const rows = CRITERION_ROWS.get(r.id) ?? [];
  return {
    id: r.id,
    label: `${r.student.nom} ${r.student.prenom}`,
    group: false,
    frozen: r.frozenAt !== null,
    validation: repoValidation(SNAPSHOT, rows),
    table: criteriaTable(SNAPSHOT, rows, { audience: "staff", frozen: r.frozenAt !== null, released: p.releasedAt !== null }).map((row) =>
      // The tests' row was set by a CI pass with a log (ADR-119 §8), read by `…/ci-log`.
      row.criterionId === CI_CRITERION && row.source === "auto" && row.points !== null ? { ...row, ciLog: true as const } : row,
    ),
    evidence: EVIDENCE.get(r.id) ?? null,
    total: criteriaScore(SNAPSHOT, rows),
    grade: gradeOf(p, r).final?.grade?.grade ?? null,
    adjustment: gradeOf(p, r).adjustment,
    pass: passOf(p, r),
  };
}

/**
 * The latest CI pass's trace (ADR-132 §5, §6): every frozen repository's
 * graded commit took the distribution's tests and `criteria.yml`, a second
 * one's also its README; the failed repository's run gave no result for
 * its tests' row, which stayed.
 */
function passOf(p: MockProject, r: MockRepo): ProjectGradingRepo["pass"] {
  const i = p.repos.indexOf(r);
  if (r.frozenAt === null) return null;
  const paths = ["criteria.yml", "tests/test_parser.c", "tests/test_words.c", ...(i % 2 === 1 ? ["README.md"] : [])];
  return {
    replaced: { count: paths.length, paths },
    kept: i === 4 ? [{ criterionId: CI_CRITERION, reason: "ci_unavailable" }] : [],
  };
}

/** A project graded by criteria, or `409 not_criteria`. */
function criteriaProjectOr409(id: string): MockProject {
  const p = projectOr404(id);
  if (p.summary.gradingMode !== "criteria" || !CRITERIA.has(p.summary.id)) throw refuse(409, "not_criteria", "The project is not graded by criteria");
  return p;
}

/** The course owner's act: an assistant (`?assistant=1`) is refused `403 owner_required`. */
function ownerOnly(): void {
  if (flags.assistant) throw refuse(403, "owner_required", "Only an owner of this course may do that");
}

/** ADR-139 §13: on a released project every criterion write is the course owner's. */
function ownerOnReleased(p: MockProject): void {
  if (p.releasedAt !== null) ownerOnly();
}

/** A repository of `p` frozen for good, or the refusal the server answers. */
function frozenRepoOr409(p: MockProject, rid: string): MockRepo {
  const r = p.repos.find((x) => x.id === rid);
  if (!r) throw new MockError(404, "Not found");
  if (r.frozenAt === null) throw refuse(409, "not_frozen", "The repository is not frozen for good");
  return r;
}

/** The writer's rule (`writeCriterionGrades`): a teacher's or a validated row supersedes whatever stands on its criterion. */
function writeRow(r: MockRepo, row: MockCriterionRow): void {
  const rows = CRITERION_ROWS.get(r.id) ?? [];
  let lockedAt: Date | null = null;
  for (const old of rows) {
    if (old.criterionId !== row.criterionId || old.state === "superseded") continue;
    old.state = "superseded";
    lockedAt = old.lockedAt ?? lockedAt;
  }
  // A row superseding a milestone's locked one keeps the lock (ADR-106 §5).
  rows.push({ ...row, lockedAt: row.lockedAt ?? lockedAt });
  CRITERION_ROWS.set(r.id, rows);
}

/** `409 criteria_incomplete` naming each repository and its criteria without a row; nothing is validated. */
function refuseIncomplete(p: MockProject, repos: MockRepo[]): void {
  const incomplete = repos
    .map((r) => ({ repoId: r.id, missing: gradingRepoOf(p, r).validation.missing }))
    .filter((x) => x.missing.length > 0);
  if (incomplete.length > 0) {
    throw new MockPayload(409, CriteriaIncomplete.parse({ error: "criteria_incomplete", message: "A criterion has no row", repos: incomplete }));
  }
}

/** Every current proposal of `r` as a validated row. */
function validateRepo(r: MockRepo): boolean {
  const current = currentCriterionRows(CRITERION_ROWS.get(r.id) ?? []);
  const proposed = [...current.values()].filter((row) => row.state === "proposed");
  for (const row of proposed) writeRow(r, { ...row, state: "validated", createdAt: new Date() });
  return proposed.length > 0;
}

on("GET", "/app/api/projects/:id/grading", (m): ProjectGradingView => {
  const p = criteriaProjectOr409(m.groups!.id!);
  return {
    // The screen's CI logs are a schema-3 pass's (ADR-119 §8): its Regrade redoes the machine's correction (ADR-132 §5).
    project: { id: p.summary.id, classroomId: p.summary.classroomId, name: p.summary.name, deadlineAt: p.summary.deadlineAt, schemaVersion: 3, released: p.releasedAt !== null },
    repos: p.repos
      .filter((r) => isLive(p, r))
      .map((r) => gradingRepoOf(p, r))
      .sort((a, b) => a.label.localeCompare(b.label, "fr")),
  };
});

on("GET", "/app/api/projects/:id/repos/:rid/criteria/:criterionId/ci-log", (m): CriterionCiLog => {
  const p = criteriaProjectOr409(m.groups!.id!);
  const r = p.repos.find((x) => x.id === m.groups!.rid!);
  if (!r) throw new MockError(404, "Not found");
  const row = gradingRepoOf(p, r).table.find((x) => x.criterionId === decodeURIComponent(m.groups!.criterionId!));
  return { log: row?.ciLog && row.points !== null ? ciLog(row.points, row.max) : null };
});

on("GET", "/app/api/projects/:id/repos/:rid/commits", (m): ProjectCommitGraph => {
  const r = projectOr404(m.groups!.id!).repos.find((x) => x.id === m.groups!.rid!);
  if (!r) throw new MockError(404, "Not found");
  return r.deleted ? { status: "unavailable", reason: "no_repo" } : commitGraphOf(r);
});

on("PUT", "/app/api/projects/:id/repos/:rid/criteria/:criterionId", (m, raw): ProjectGradingRepo => {
  const p = criteriaProjectOr409(m.groups!.id!);
  const leaf = SAMPLE_LEAVES.find((l) => l.id === decodeURIComponent(m.groups!.criterionId!));
  if (!leaf) throw new MockError(404, "Not found");
  ownerOnReleased(p);
  const r = frozenRepoOr409(p, m.groups!.rid!);
  gradeCriterion(r, leaf, CriterionGradeWrite.parse(raw));
  return gradingRepoOf(p, r);
});

/** The teacher's criterion write (`gradeCriterion`): within its range, a `manual` row still proposed, its rationale kept when none is given. */
function gradeCriterion(r: MockRepo, leaf: (typeof SAMPLE_LEAVES)[number], body: { points: number; rationale?: string | undefined }): void {
  const [min, max] = awardedRange(leaf);
  if (body.points < min || body.points > max) throw refuse(422, "points_out_of_range", "The points lie outside the criterion's range", { min, max });
  const before = currentCriterionRows(CRITERION_ROWS.get(r.id) ?? []).get(leaf.id);
  writeRow(r, {
    criterionId: leaf.id,
    points: body.points,
    max: leaf.maxPoints,
    source: "manual",
    state: "proposed",
    rationale: body.rationale ?? before?.rationale ?? null,
    reason: null,
    createdAt: new Date(),
    lockedAt: null,
  });
}

on("POST", "/app/api/projects/:id/repos/:rid/validate", (m): ProjectGradingRepo => {
  const p = criteriaProjectOr409(m.groups!.id!);
  ownerOnReleased(p);
  const r = frozenRepoOr409(p, m.groups!.rid!);
  refuseIncomplete(p, [r]);
  validateRepo(r);
  return gradingRepoOf(p, r);
});

on("POST", "/app/api/projects/:id/validate", (m): ProjectValidated => {
  const p = criteriaProjectOr409(m.groups!.id!);
  ownerOnReleased(p);
  const repos = p.repos.filter((r) => isLive(p, r) && r.frozenAt !== null);
  if (repos.length === 0) throw refuse(409, "not_frozen", "No repository is frozen for good");
  refuseIncomplete(p, repos);
  return { validated: repos.filter(validateRepo).length };
});

/** A Regrade of a released project without its acknowledgement: `409 regrade_released` (ADR-132 §5). */
function refuseUnacknowledged(p: MockProject, raw: unknown): void {
  if (p.releasedAt !== null && !ProjectRegradeRequest.parse(raw ?? {}).releasedAcknowledged) {
    throw refuse(409, "regrade_released", "The project is released: confirm the regrade");
  }
}

on("POST", "/app/api/projects/:id/repos/:rid/regrade", (m, raw): ProjectRegradeAccepted => {
  const p = criteriaProjectOr409(m.groups!.id!);
  ownerOnReleased(p);
  frozenRepoOr409(p, m.groups!.rid!);
  refuseUnacknowledged(p, raw);
  return { repos: 1 };
});

on("POST", "/app/api/projects/:id/regrade", (m, raw): ProjectRegradeAccepted => {
  const p = criteriaProjectOr409(m.groups!.id!);
  ownerOnReleased(p);
  refuseUnacknowledged(p, raw);
  return { repos: p.repos.filter((r) => isLive(p, r) && r.frozenAt !== null).length };
});

/** What Publish and Schedule refuse alike (ADR-127 §6): the distribution, the groups. */
function openingRefusal(p: MockProject): void {
  const s = p.summary;
  if (s.distribution === null) throw refuse(409, "distribution_missing", "The distribution repository is not built");
  if (s.groupMode && s.groupSetId === null) throw refuse(409, "no_group_set", "A group project needs a group set");
  const left = s.groupMode && s.groupSetId !== null ? unplacedClaimed(s.groupSetId) : [];
  if (flags.unassigned || left.length > 0) {
    // `ProjectUnassigned` wants uuids; the mock's roster ids are not, so each student gets one of its rank.
    const students = (left.length > 0 ? left : classroomRoster(s.classroomId).filter((x) => x.status === "claimed"))
      .slice(0, 3)
      .map((x, i) => ({ enrollmentId: `0190d3c4-0000-7000-8000-${String(i + 1).padStart(12, "0")}`, nom: x.nom, prenom: x.prenom }));
    throw refuse(409, "unassigned_students", `${students.length} student(s) in no group`, { students });
  }
}

/** A draft or a scheduled project published now: its start is now (ADR-127 §9). */
on("POST", "/app/api/projects/:id/publish", (m) => {
  const p = projectOr404(m.groups!.id!);
  const s = p.summary;
  if (s.state !== "draft" && s.state !== "scheduled") throw refuse(409, "not_draft", "Only a draft is published");
  openingRefusal(p);
  s.state = "published";
  s.startAt = iso(0);
  if (s.durationMinutes !== null) s.deadlineAt = iso(s.durationMinutes * 60_000);
  s.editable = editableProjectFields(lifeOf(s, p.releasedAt), new Date(now));
  return s;
});

/** ADR-127: a draft whose date lies ahead armed; `start_past` otherwise. */
on("POST", "/app/api/projects/:id/schedule", (m) => {
  const p = projectOr404(m.groups!.id!);
  const s = p.summary;
  if (s.state !== "draft") throw refuse(409, "not_draft", "Only a draft is scheduled");
  openingRefusal(p);
  if (!draftStartsLater({ publishMode: s.publishMode, startAt: new Date(s.startAt) }, new Date(now))) {
    throw refuse(422, "start_past", "The project has no start ahead");
  }
  s.state = "scheduled";
  s.editable = editableProjectFields(lifeOf(s, p.releasedAt), new Date(now));
  return s;
});

on("POST", "/app/api/projects/:id/unschedule", (m) => {
  const p = projectOr404(m.groups!.id!);
  const s = p.summary;
  if (s.state !== "scheduled") throw refuse(409, "not_scheduled", "The project is not scheduled");
  s.state = "draft";
  s.editable = editableProjectFields(lifeOf(s, p.releasedAt), new Date(now));
  return s;
});

/**
 * #1147: Close now — the deadline becomes now, the extensions ahead taken
 * back; then what the ticker does at once on the server: the project and
 * the repositories at its deadline applied (locked under `lock`).
 */
on("POST", "/app/api/projects/:id/close", (m) => {
  const p = projectOr404(m.groups!.id!);
  const s = p.summary;
  const refusal = closeRefusal({ state: s.state, deadlineAt: new Date(s.deadlineAt), archived: s.archivedAt !== null }, new Date(now));
  if (refusal) throw refuse(409, refusal, "The project cannot be closed");
  s.deadlineAt = iso(0);
  s.state = "locked";
  s.deadlineAppliedAt = s.deadlineAt;
  for (const r of p.repos) {
    if (r.deadlineAt !== null && Date.parse(r.deadlineAt) > now) r.deadlineAt = null;
    if (r.deadlineAt !== null || !isLive(p, r)) continue;
    r.deadlineAppliedAt = s.deadlineAt;
    r.locked = s.deadlineStrategy === "lock";
  }
  s.editable = editableProjectFields(lifeOf(s, p.releasedAt), new Date(now));
  return s;
});

const setArchived = (id: string, on: boolean) => {
  const p = projectOr404(id);
  p.summary.archivedAt = on ? iso(0) : null;
  return p.summary;
};
on("POST", "/app/api/projects/:id/archive", (m) => setArchived(m.groups!.id!, true));
on("POST", "/app/api/projects/:id/unarchive", (m) => setArchived(m.groups!.id!, false));

/** Like the server (ADR-141): a graded repository (a score, an adjustment, a counted run) or the release. */
const gradedReposOf = (p: MockProject) => p.repos.filter((r) => r.teacher !== null || r.adjustment !== null || r.runs.length > 0).length;
const holdsStudentWork = (p: MockProject) => p.releasedAt !== null || gradedReposOf(p) > 0;
classroomWork.push((classroomId) => {
  const held = [...PROJECTS.values()].filter((p) => p.summary.classroomId === classroomId && holdsStudentWork(p));
  return {
    evaluations: 0,
    projects: held.length,
    attempts: 0,
    gradedRepos: held.reduce((n, p) => n + gradedReposOf(p), 0),
    marks: 0,
    released: held.filter((p) => p.releasedAt !== null).length,
  };
});

on("DELETE", "/app/api/projects/:id", (m) => {
  const p = projectOr404(m.groups!.id!);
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
  return undefined;
});

/** A repository the deadline and lock routes act on, or `409 repo_unavailable`. */
function liveRepoOr409(m: RegExpMatchArray): [MockProject, MockRepo] {
  const p = projectOr404(m.groups!.id!);
  const r = p.repos.find((x) => x.id === m.groups!.rid);
  if (!r) throw new MockError(404, "Not found");
  if (!isLive(p, r)) throw refuse(409, "repo_unavailable", "The repository is not available");
  return [p, r];
}

on("PUT", "/app/api/projects/:id/repos/:rid/deadline", (m, body) => {
  const [p, r] = liveRepoOr409(m);
  const at = body.deadlineAt as string | null;
  if (at !== null && Date.parse(at) <= now) throw refuse(422, "deadline_past", "The deadline has passed");
  const effective = Date.parse(at ?? p.summary.deadlineAt);
  if (r.deadlineAppliedAt !== null && effective > now) {
    r.deadlineAppliedAt = null;
    r.frozenAt = null;
    r.frozenRunId = null;
    r.reviewRunId = null;
    r.locked = r.staffLock ?? false;
    r.archived = false;
  }
  r.deadlineAt = at;
  return deadlineState(p, r);
});

const setLock = (m: RegExpMatchArray, on: boolean) => {
  const [p, r] = liveRepoOr409(m);
  r.staffLock = on;
  r.locked = on;
  if (!on) r.archived = false;
  return deadlineState(p, r);
};
on("POST", "/app/api/projects/:id/repos/:rid/lock", (m) => setLock(m, true));

on("POST", "/app/api/projects/:id/repos/:rid/unlock", (m) => setLock(m, false));

/**
 * The teacher's score (F-PROJ-14, M3-08b): after the definitive freeze on a
 * graded project; its maximum the scored run's, else the teacher's own
 * (`teacherScoreMax`); null clears it. Answers the row's scores, laid over it.
 */
on("PATCH", "/app/api/projects/:id/repos/:rid/score", (m, raw) => {
  const p = projectOr404(m.groups!.id!);
  const r = p.repos.find((x) => x.id === m.groups!.rid);
  if (!r) throw new MockError(404, "Not found");
  const parsed = ScoreOverride.safeParse(raw);
  if (!parsed.success) throw new MockPayload(400, { error: "validation", message: parsed.error.message });
  if (p.summary.gradingMode === "none") throw refuse(409, "grading_none", "The project is not graded");
  if (r.frozenAt === null) throw refuse(409, "not_frozen", "The repository is not frozen yet");
  const body = parsed.data;
  if (body.points === null) {
    r.teacher = null;
  } else {
    const max = teacherScoreMax(body.points, body.max, runMaxOf(r));
    if ("refusal" in max) throw refuse(422, max.refusal, "The score is refused");
    r.teacher = { points: body.points, max: max.max, comment: body.comment?.trim() || null, gradedAt: iso(0) };
  }
  const view = repoView(p, r);
  const scores: ProjectRepoScores = { scores: view.scores, released: view.released, changedAfterRelease: view.flags.changedAfterRelease };
  return scores;
});

/**
 * The grade adjustment (ADR-135): as the teacher's score, after the
 * definitive freeze on a graded project, and a grade to adjust (`409
 * no_grade`); an absolute pin takes the base of now. DELETE clears it.
 * Answers the row's scores. The owner rule after the release is the server's:
 * an assistant's (`?assistant=1`) on a released project gets `403 owner_required`.
 */
function adjustRepoGrade(m: { groups?: Record<string, string | undefined> }, raw: unknown, clear: boolean): ProjectRepoScores {
  const p = projectOr404(m.groups!.id!);
  const r = p.repos.find((x) => x.id === m.groups!.rid);
  if (!r) throw new MockError(404, "Not found");
  const parsed = clear ? null : GradeAdjustmentWrite.safeParse(raw);
  if (parsed && !parsed.success) throw new MockPayload(400, { error: "validation", message: parsed.error.message });
  ownerOnReleased(p);
  if (p.summary.gradingMode === "none") throw refuse(409, "grading_none", "The project is not graded");
  if (r.frozenAt === null) throw refuse(409, "not_frozen", "The repository is not frozen yet");
  if (parsed) {
    const base = gradeOf(p, r).adjustment?.base ?? gradeOf(p, r).final?.grade?.grade ?? null;
    if (base === null) throw refuse(409, "no_grade", "The repository has no grade to adjust");
    r.adjustment = { kind: parsed.data.kind, value: parsed.data.value, baseAtWrite: base, comment: parsed.data.comment, by: "Prof Démo", at: iso(0) };
  } else {
    r.adjustment = null;
  }
  const view = repoView(p, r);
  return { scores: view.scores, released: view.released, changedAfterRelease: view.flags.changedAfterRelease };
}
on("PUT", "/app/api/projects/:id/repos/:rid/grade-adjustment", (m, raw) => adjustRepoGrade(m, raw, false));
on("DELETE", "/app/api/projects/:id/repos/:rid/grade-adjustment", (m) => adjustRepoGrade(m, null, true));

// ---------------------------------------------------------------- contestations (ADR-139 §13)

/**
 * A criterion's contestation as the mock keeps it: the staff's reading less
 * what is read off the project at each request, and an AI assistant's
 * proposal (ADR-139 §14) with the criterion's row in force it read.
 */
type MockContestation = Omit<ProjectStaffContestation, "counted" | "inSnapshot" | "proposal" | "analysis"> & {
  proposal?: (Omit<ContestationProposalView, "stale"> & { rowAt: number | null }) | null;
  /** The platform's analysis (ADR-139 §14, amendment of 2026-12-11); none when absent. */
  analysis?: ProjectStaffContestation["analysis"];
};

/** How long the mock's analysis runs before its proposal stands. */
const ANALYSIS_MS = 4_000;

/** The criterion's row in force of a contestation, by its write's instant: what a proposal read. */
function rowAtOf(p: MockProject, c: Pick<MockContestation, "repoId" | "criterionId">): number | null {
  const r = p.repos.find((x) => x.id === c.repoId);
  return r ? (currentCriterionRows(CRITERION_ROWS.get(r.id) ?? []).get(c.criterionId)?.createdAt.getTime() ?? null) : null;
}

/** The contestations of each project, by project id. */
const CONTESTATIONS = new Map<string, MockContestation[]>();

/** A criterion a reload took out of the snapshot after it was contested. */
const REMOVED_CRITERION = { id: "rapport.orthographe", description: "L'orthographe est soignée", maxPoints: 1 };

/**
 * Labo 02's contestations, its release five days ago and its window open two
 * more days: two open (a report's answers, the memory), an accepted one with
 * its reply, a refused penalty, and one on a criterion no longer in the
 * snapshot, which can only be refused.
 */
function seedContestations(p: MockProject): void {
  p.contestationClosesAt = iso(2 * D);
  // Released at each repository's validated score.
  for (const r of p.repos) {
    const final = finalOf(r);
    r.released = { points: final?.points ?? null, max: final?.max ?? null };
    r.releasedGrade = final ? gradeOf(p, r).releasable : { grade: null, adjustmentComment: null, points: null, max: null };
  }
  const at = (hours: number) => iso(-5 * D + hours * H);
  const seeds: { i: number; criterionId: string; state: MockContestation["state"]; reason: string; reply: string | null; filed: number; resolved: number | null }[] = [
    {
      i: 1,
      criterionId: "rapport.reponses",
      state: "open",
      reason: "La question 6 est traitée à la page 3 du rapport, dans la section « Portée ».\nLa justification dit qu'elle est vague, mais elle cite les deux cas demandés.",
      reply: null,
      filed: 30,
      resolved: null,
    },
    { i: 2, criterionId: "code.memoire", state: "open", reason: "Le tampon de lire_ligne est libéré dans main, ligne 84.", reply: null, filed: 52, resolved: null },
    {
      i: 3,
      criterionId: "code.style.nommage",
      state: "accepted",
      reason: "Les noms courts (i, n) sont des indices de boucle, comme le demande la convention du cours.",
      reply: "Vous avez raison : la convention admet ces noms. Le point est rendu.",
      filed: 20,
      resolved: 44,
    },
    {
      i: 5,
      criterionId: "rapport.cle-privee",
      state: "refused",
      reason: "La clé a été supprimée dans un commit après l'échéance.",
      reply: "La clé était dans le commit corrigé, celui de l'échéance. La pénalité reste.",
      filed: 26,
      resolved: 50,
    },
    { i: 0, criterionId: REMOVED_CRITERION.id, state: "open", reason: "Le correcteur orthographique signale deux fautes, pas huit.", reply: null, filed: 60, resolved: null },
  ];
  const list: MockContestation[] = [];
  seeds.forEach((c, n) => {
    const r = p.repos[c.i];
    if (!r || r.frozenAt === null || !isLive(p, r)) return;
    const leaf = SAMPLE_LEAVES.find((l) => l.id === c.criterionId);
    const row = currentCriterionRows(CRITERION_ROWS.get(r.id) ?? []).get(c.criterionId);
    list.push({
      id: `0190d3c4-0000-7000-8000-0000000cc${String(n + 1).padStart(3, "0")}`,
      repoId: r.id,
      criterionId: c.criterionId,
      criterionDescription: leaf?.description ?? REMOVED_CRITERION.description,
      pointsAtFiling: row?.points ?? 0.5,
      maxAtFiling: leaf?.maxPoints ?? REMOVED_CRITERION.maxPoints,
      bonusAtFiling: leaf?.bonusPoints ?? null,
      state: c.state,
      reason: c.reason,
      filedAt: at(c.filed),
      reply: c.reply,
      resolvedAt: c.resolved === null ? null : at(c.resolved),
    });
  });
  // ADR-139 §14: an AI assistant's proposals on the two open contestations of criteria still in the snapshot.
  const proposed = (criterionId: string, proposal: Omit<ContestationProposalView, "stale" | "proposedAt" | "accepted" | "affected">, hours: number) => {
    const c = list.find((x) => x.criterionId === criterionId && x.state === "open");
    if (c) c.proposal = { ...proposal, accepted: null, affected: null, proposedAt: iso(-hours * H), rowAt: rowAtOf(p, c) };
  };
  proposed(
    "rapport.reponses",
    {
      verdict: "accepted",
      reply: "La question 6 est bien traitée page 3, avec les deux cas demandés.\nLe critère passe à 2 points.",
      points: 2,
      rationale: "Les neuf points de l'énoncé ont une réponse. La question 6 cite les deux cas de portée demandés.",
    },
    3,
  );
  proposed(
    "code.memoire",
    {
      verdict: "refused",
      reply: "Le tampon est libéré dans main, mais pas sur le chemin d'erreur de lire_ligne.\nLa fuite reste, le point aussi.",
      points: null,
      rationale: null,
    },
    6,
  );
  // The platform's analysis (amendment of 2026-12-11): the criterion gone from the snapshot failed for the day's budget.
  const gone = list.find((x) => x.criterionId === REMOVED_CRITERION.id);
  if (gone) gone.analysis = { runningSince: null, failure: "llm_budget" };
  CONTESTATIONS.set(p.summary.id, list);
}

/** The staff's reading: whether its repository is live, its criterion still in the snapshot. */
function staffContestation(p: MockProject, c: MockContestation): ProjectStaffContestation {
  const r = p.repos.find((x) => x.id === c.repoId);
  const { proposal, analysis, ...rest } = c;
  return {
    ...rest,
    counted: r !== undefined && isLive(p, r),
    inSnapshot: SAMPLE_LEAVES.some((l) => l.id === c.criterionId),
    proposal: proposalOf(p, c),
    analysis: analysis ?? { runningSince: null, failure: null },
  };
}

/** The proposal as the staff read it: stale once the criterion's row in force moved (ADR-139 §14). */
function proposalOf(p: MockProject, c: MockContestation): ContestationProposalView | null {
  if (!c.proposal || c.state !== "open") return null;
  const { rowAt, ...view } = c.proposal;
  return { ...view, stale: rowAt !== rowAtOf(p, c) };
}

/** A released project graded by criteria: where a window applies and the owner's acts are offered. */
const windowApplies = (p: MockProject) => p.summary.gradingMode === "criteria" && p.releasedAt !== null;

on("GET", "/app/api/projects/:id/contestations", (m): ProjectContestations => {
  const p = projectOr404(m.groups!.id!);
  const list = (CONTESTATIONS.get(p.summary.id) ?? [])
    .map((c) => staffContestation(p, c))
    .sort((a, b) => Number(b.state === "open") - Number(a.state === "open") || b.filedAt.localeCompare(a.filedAt));
  const openByRepo: Record<string, number> = {};
  for (const c of list) if (c.state === "open" && c.counted) openByRepo[c.repoId] = (openByRepo[c.repoId] ?? 0) + 1;
  return {
    applies: windowApplies(p),
    analysis: p.summary.gradingMode === "criteria",
    closesAt: p.contestationClosesAt,
    openByRepo,
    contestations: list,
  };
});

/** The owner's one answer: once (`409 not_open`), never an acceptance of a criterion gone (`409 criterion_removed`); new points through the criterion write. */
on("POST", "/app/api/projects/:id/contestations/:cid/resolve", (m, raw): ProjectContestationResolution => {
  const p = projectOr404(m.groups!.id!);
  const c = (CONTESTATIONS.get(p.summary.id) ?? []).find((x) => x.id === m.groups!.cid);
  if (!c) throw new MockError(404, "Not found");
  ownerOnly();
  const parsed = ProjectContestationResolveBody.safeParse(raw);
  if (!parsed.success) throw new MockPayload(400, { error: "validation", message: parsed.error.message });
  const body = parsed.data;
  if (c.state !== "open") throw refuse(409, "not_open", "The contestation already has its answer");
  const leaf = SAMPLE_LEAVES.find((l) => l.id === c.criterionId);
  if (body.verdict === "accepted" && !leaf) throw refuse(409, "criterion_removed", "The criterion left the snapshot: refuse it");
  const r = p.repos.find((x) => x.id === c.repoId);
  let repo: ProjectGradingRepo | null = null;
  if (body.points !== undefined && leaf && r) {
    gradeCriterion(r, leaf, { points: body.points, rationale: body.rationale });
    repo = gradingRepoOf(p, r);
  }
  Object.assign(c, { state: body.verdict, reply: body.reply === "" ? null : body.reply, resolvedAt: iso(0), proposal: null });
  return { contestation: staffContestation(p, c), repo };
});

/** A project's contestation, or the 404 of a missing one. */
function projectContestationOr404(m: RegExpMatchArray): [MockProject, MockContestation] {
  const p = projectOr404(m.groups!.id!);
  const c = (CONTESTATIONS.get(p.summary.id) ?? []).find((x) => x.id === m.groups!.cid);
  if (!c) throw new MockError(404, "Not found");
  return [p, c];
}

/**
 * The owner's confirmation of the proposal the screen showed (`proposedAt`,
 * ADR-139 §14): `404 no_proposal`, `409 not_open`, `409 proposal_stale`
 * (another proposal, or the criterion's row moved), then the resolve path
 * with its values.
 */
on("POST", "/app/api/projects/:id/contestations/:cid/proposal/confirm", (m, raw): ProjectContestationResolution => {
  const [p, c] = projectContestationOr404(m);
  ownerOnly();
  if (c.state !== "open") throw refuse(409, "not_open", "The contestation already has its answer");
  const view = proposalOf(p, c);
  if (!view || !c.proposal) throw refuse(404, "no_proposal", "No proposal stands");
  if (view.stale || raw.proposedAt !== view.proposedAt) throw refuse(409, "proposal_stale", "The proposal or the criterion's grading changed");
  const leaf = SAMPLE_LEAVES.find((l) => l.id === c.criterionId);
  if (view.verdict === "accepted" && !leaf) throw refuse(409, "criterion_removed", "The criterion left the snapshot: refuse it");
  const r = p.repos.find((x) => x.id === c.repoId);
  let repo: ProjectGradingRepo | null = null;
  if (view.points !== null && leaf && r) {
    gradeCriterion(r, leaf, { points: view.points, ...(view.rationale === null ? {} : { rationale: view.rationale }) });
    repo = gradingRepoOf(p, r);
  }
  Object.assign(c, { state: view.verdict, reply: view.reply === "" ? null : view.reply, resolvedAt: iso(0), proposal: null });
  return { contestation: staffContestation(p, c), repo };
});

/**
 * The platform's analysis (ADR-139 §14, amendment of 2026-12-11): `409
 * analysis_running` while one runs, `409 not_open` once answered; a few
 * seconds later, a proposal as the stub's — the criterion's best, or a
 * refusal when it holds it already.
 */
on("POST", "/app/api/projects/:id/contestations/:cid/analysis", (m): ContestationAnalysisStarted => {
  const [p, c] = projectContestationOr404(m);
  if (c.state !== "open") throw refuse(409, "not_open", "The contestation already has its answer");
  if (c.analysis?.runningSince) throw refuse(409, "analysis_running", "An analysis is running");
  const analysis = { runningSince: iso(0), failure: null };
  c.analysis = analysis;
  setTimeout(() => {
    const leaf = SAMPLE_LEAVES.find((l) => l.id === c.criterionId);
    const best = leaf ? (leaf.bonusPoints ?? Math.max(0, leaf.maxPoints)) : null;
    const accept = best !== null && c.pointsAtFiling < best;
    c.proposal = {
      verdict: accept ? "accepted" : "refused",
      reply: accept
        ? "La fonction citée fait bien ce que le critère demande : le point est rendu."
        : "Le dépôt ne montre pas ce que la contestation affirme. Les points restent.",
      points: accept ? best : null,
      rationale: accept ? "La fonction citée dans la contestation couvre le critère." : null,
      accepted: null,
      affected: null,
      proposedAt: iso(0),
      rowAt: rowAtOf(p, c),
    };
    c.analysis = { runningSince: null, failure: null };
  }, ANALYSIS_MS);
  return { id: c.id, analysis };
});

/** A discard, by any member of the staff: `404 no_proposal` where none stands. */
on("DELETE", "/app/api/projects/:id/contestations/:cid/proposal", (m) => {
  const [, c] = projectContestationOr404(m);
  if (!c.proposal || c.state !== "open") throw refuse(404, "no_proposal", "No proposal stands");
  c.proposal = null;
  return undefined;
});

/** The owner's two acts on the window: close it now, or move its end ahead (`422 window_instant`), on a released criteria project only. */
on("PUT", "/app/api/projects/:id/contestation-window", (m, raw): ContestationWindow => {
  const p = projectOr404(m.groups!.id!);
  ownerOnly();
  if (!windowApplies(p)) throw refuse(409, "window_unavailable", "The project takes no contestations");
  const body = ContestationWindowBody.parse(raw);
  if (body.action === "close") p.contestationClosesAt = iso(0);
  else {
    const reason = windowExtendRefusal(new Date(body.closesAt), new Date());
    if (reason) throw refuse(422, "window_instant", "The instant is refused", { reason });
    p.contestationClosesAt = new Date(body.closesAt).toISOString();
  }
  return { closesAt: p.contestationClosesAt };
});

/**
 * The release (F-PROJ-14, D05): every live repository frozen for good, no
 * final score left to verify; a snapshot per repository, rewritten by a
 * release again. A non-live repository's score to verify is released as none.
 */
on("POST", "/app/api/projects/:id/release", (m) => {
  const p = projectOr404(m.groups!.id!);
  if (p.summary.gradingMode === "none") throw refuse(409, "grading_none", "The project is not graded");
  if (p.resyncReads > 0) throw refuse(409, "group_sync_pending", "A confirmed resync of the groups is still applied");
  const live = p.repos.filter((r) => isLive(p, r));
  const frozen = live.filter((r) => r.frozenAt !== null);
  // The two refusals that carry data, in the shape the page parses (`ProjectReleaseRefusal`).
  if (live.length === 0 || frozen.length < live.length) {
    const body = ProjectReleaseRefusal.parse({ error: "not_frozen", message: "Some live repositories are not frozen", live: live.length, frozen: frozen.length });
    throw new MockPayload(409, body);
  }
  // ADR-106 §8: graded by criteria, every live repository validated first.
  const unvalidated = unvalidatedOf(p);
  if (unvalidated.length > 0) {
    throw new MockPayload(409, ProjectReleaseRefusal.parse({ error: "not_validated", message: "Some repositories are not validated", repos: unvalidated }));
  }
  const toVerify = live.filter((r) => finalOf(r)?.toVerify).map((r) => r.id);
  if (toVerify.length > 0) {
    const body = ProjectReleaseRefusal.parse({ error: "to_verify", message: "Some final scores are to verify", repos: toVerify });
    throw new MockPayload(409, body);
  }
  const first = p.releasedAt === null;
  let scored = 0;
  for (const r of p.repos) {
    const resolved = finalOf(r);
    const final = resolved && (isLive(p, r) || !resolved.toVerify) ? resolved : null;
    r.released = { points: final?.points ?? null, max: final?.max ?? null };
    r.releasedGrade = final ? gradeOf(p, r).releasable : { grade: null, adjustmentComment: null, points: null, max: null };
    if (final) scored += 1;
  }
  p.releasedAt = iso(0);
  // ADR-139 §13: the first release of a criteria project stores the window's end, its days after now; a release again never moves it.
  if (p.summary.gradingMode === "criteria" && p.contestationClosesAt === null && p.summary.contestationDays > 0) {
    p.contestationClosesAt = iso(p.summary.contestationDays * D);
  }
  const result: ProjectReleaseResult = { releasedAt: p.releasedAt, first, repos: p.repos.length, scored };
  return result;
});

/**
 * ADR-145: an `online_seb` project's repositories opened to their students
 * (the openable ones invited, `pending`), and closed again (every one back
 * to `none`), 204 each; a no-op when the fact already says so, as the
 * server. The refusals are the domain's.
 */
on("POST", "/app/api/projects/:id/repos/open", (m) => {
  const p = projectOr404(m.groups!.id!);
  if (p.reposOpenedAt) return;
  const opening = reposAccessOf(p);
  const refusal = opening === null ? "not_supervised" : opening.refusal;
  if (refusal) throw refuse(409, refusal, refusal);
  p.reposOpenedAt = iso(0);
  for (const r of p.repos) if (isLive(p, r) && openingOf(openableOf(r)) === "open") r.invitationStatus = "pending";
});
on("POST", "/app/api/projects/:id/repos/close", (m) => {
  const p = projectOr404(m.groups!.id!);
  if (!p.reposOpenedAt) return;
  p.reposOpenedAt = null;
  for (const r of p.repos) r.invitationStatus = "none";
});

/** The protected files restored again (F-PROJ-08): a no-op on a repository not suspended. */
on("POST", "/app/api/projects/:id/repos/:rid/protection", (m) => {
  const [, r] = liveRepoOr409(m);
  const answer: ProjectRepoProtection = { reenabledAt: r.protectionSuspended ? iso(0) : null };
  r.protectionSuspended = false;
  return answer;
});

/** A pending invitation resent by the staff (F-PROJ-07), or a group's whatever its row says, at most once a minute. */
on("POST", "/app/api/projects/:id/repos/:rid/invite", (m) => {
  const [, r] = liveRepoOr409(m);
  if (r.invitationStatus !== "pending" && r.groupId === null) throw refuse(409, "invitation_not_pending", "The invitation is not pending");
  if (r.resentAt !== null && Date.now() - r.resentAt < 60_000) throw refuse(429, "resend_too_soon", "Resent less than a minute ago");
  r.resentAt = Date.now();
  const answer: ProjectInvitationResent = { invitationStatus: "pending", resentAt: iso(0) };
  return answer;
});

on("GET", "/app/api/projects/:id/repos/:rid/runs", (m): GradeRunList => {
  const p = projectOr404(m.groups!.id!);
  const r = p.repos.find((x) => x.id === m.groups!.rid);
  if (!r) throw new MockError(404, "Not found");
  return { currentGradeRunId: r.currentRunId, frozenGradeRunId: r.frozenRunId, reviewGradeRunId: r.reviewRunId, runs: r.runs };
});

on("GET", "/app/api/projects/:id/checkpoints", (m) => projectOr404(m.groups!.id!).checkpoints);

on("POST", "/app/api/projects/:id/checkpoints", (m, raw) => {
  const p = projectOr404(m.groups!.id!);
  const parsed = ReviewCheckpointCreate.safeParse(raw);
  if (!parsed.success) throw new MockPayload(400, { error: "validation", message: parsed.error.message });
  const body = parsed.data;
  if (p.checkpoints.some((c) => c.name === body.name)) throw refuse(409, "duplicate_checkpoint", "The name is taken");
  const deadline = new Date(p.summary.deadlineAt);
  const dueAt = body.offsetDays !== undefined ? checkpointDueAt(deadline, body.offsetDays) : new Date(body.dueAt!);
  const why = checkpointRefusal(dueAt, deadline, new Date(now));
  if (why) throw refuse(422, why, why === "due_past" ? "The date has passed" : "The date is after the deadline");
  const checkpoint: ReviewCheckpoint = {
    id: nextId("cp-"),
    name: body.name,
    dueAt: dueAt.toISOString(),
    offsetDays: body.offsetDays ?? null,
    dispatchedAt: null,
  };
  p.checkpoints.push(checkpoint);
  return checkpoint;
});

on("DELETE", "/app/api/projects/:id/checkpoints/:cid", (m) => {
  const p = projectOr404(m.groups!.id!);
  const c = p.checkpoints.find((x) => x.id === m.groups!.cid);
  if (!c) throw new MockError(404, "Not found");
  if (c.dispatchedAt !== null) throw refuse(409, "checkpoint_dispatched", "A dispatch of it was claimed");
  p.checkpoints.splice(p.checkpoints.indexOf(c), 1);
  return undefined;
});
