/**
 * 5c. The projects (F-PROJ-01, F-PROJ-03, F-PROJ-13; M3-10, M3-12): a
 * classroom's projects as the staff's lists read them
 * (`ProjectActivitySummary`), one project's page (`ProjectDetail`), a
 * repository's runs (`GradeRunList`), the review checkpoints, and every
 * write the page makes — rename, deadline, strategy and protected files
 * (`PATCH`), publish, archive, restore, delete, a repository's own deadline,
 * its lock and unlock, the teacher's score, the release, a pending
 * invitation resent, the protection re-enabled (M3-12b, M3-12c) —, all
 * checked by `contract.test.ts`. The fixtures seed grading and contestations
 * on demand. We pass their routes the staff lookup here, so both share
 * the same 404 and neither imports the fixtures back.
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
  criterionConflict,
  GradeAdjustmentWrite,
  ProjectGroupResync,
  ProjectPatch,
  ProjectReleaseRefusal,
  ProjectSyncRequest,
  ReviewCheckpointCreate,
  ScoreOverride,
  type GradeRunList,
  type GroupConsequence,
  type ProjectActivitySummary,
  type ProjectCommitSeries,
  type ProjectDetail,
  type ProjectDetailGroup,
  type ProjectDetailRow,
  type ProjectDistributionAccess,
  type ProjectInvitationResent,
  type ProjectReleaseResult,
  type ProjectRepoDeadlineState,
  type ProjectRepoProtection,
  type ProjectReposAccess,
  type ProjectRepoScores,
  type ProjectRepoView,
  type ProjectSummary,
  type ProjectSyncAccepted,
  type ProjectSyncPreview,
  type RepoAccessState,
  type ReposOpeningRefusal,
  type ReviewCheckpoint,
} from "@quiz/contracts";
import {
  changedAfterRelease,
  checkpointDueAt,
  checkpointRefusal,
  closeRefusal,
  draftStartsLater,
  editableProjectFields,
  localDate,
  openingOf,
  patchedDraftDates,
  previewPaths,
  projectBeforePublication,
  projectFieldRefusal,
  projectIsLive,
  projectIsVisible,
  projectListDates,
  projectPhase,
  projectPrimaryAction,
  projectScoreGrade,
  proratedByTests,
  reposOpeningRefusal,
  teacherScoreMax,
  weekOf,
  withForcedProtected,
  type FinalScoreSource,
  type OpenableRepo,
  type ProjectDatesChange,
  type SyncPathChange,
} from "@quiz/domain";

import {
  confirmationNeeded,
  isSetOf,
  lineUuid,
  mockDigest,
  provideMoveConsequences,
  provideSetUses,
  setGroupsOf,
  unplacedClaimed,
} from "./groups";
import { classroomRoster, classroomWork, rooms } from "./org";
import { D, flags, H, iso, MockError, MockPayload, nextId, now, on, refuse, role } from "./runtime";
import { isLive, lifeOf, sha, type CopyGroup, type MockProject, type MockRepo } from "./projectModel";
import {
  finalOf,
  gradeOf,
  loadCriteria,
  ownerOnReleased,
  registerProjectGrading,
  reviewOf,
  runMaxOf,
  SAMPLE_LEAVES,
  slot,
  unvalidatedOf,
} from "./projectGrading";
import { registerProjectContestations } from "./projectContestations";
import {
  classroomProjectWork,
  mockProjects,
  projectOr404,
  removeMockProject,
} from "./projectFixtures";

export { addMockProject, arriveProjectActivity, mockProjectName, projectColumnOf, projectOr404 } from "./projectFixtures";

/** What a set is used by (ADR-070 §4): the projects naming it, archived or not, following or stopped. */
provideSetUses((setId) =>
  mockProjects()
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
  mockProjects()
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
  return mockProjects()
    .filter((p) => (p.summary.archivedAt !== null) === archived)
    .map(activityOf);
}

/** A classroom's projects, for its staff; anyone else reads the 404 of a missing classroom. */
on("GET", "/app/api/classrooms/:id/projects", (m, _b, url) => {
  const id = m.groups!.id!;
  if (role === "student" || !rooms.some((r) => r.id === id)) throw new MockError(404, "Not found");
  return projectActivities(url.searchParams.get("archived") === "1").filter((p) => p.classroom.id === id);
});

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
    loadCriteria(p, -2 * H);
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

registerProjectGrading(projectOr404);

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

classroomWork.push(classroomProjectWork);

on("DELETE", "/app/api/projects/:id", (m) => {
  const p = projectOr404(m.groups!.id!);
  removeMockProject(p);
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

registerProjectContestations(projectOr404);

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
