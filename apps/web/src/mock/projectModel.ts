/** The mutable project and repository shared by the project mock and its grading and contestation screens. */
import type {
  GradeRunView,
  ProjectRepoSync,
  ProjectRepoView,
  ProjectSummary,
  RepoAccessState,
  ReviewCheckpoint,
  RosterEntry,
  SyncMessage,
} from "@quiz/contracts";
import type { GradeAdjustment, ProjectLifeLike, ReleasedGrade } from "@quiz/domain";

/** A repository of the mock, mutable: what the page's writes change. */
export interface MockRepo {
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
export interface CopyGroup {
  id: string;
  name: string;
  members: string[];
  stopped: boolean;
}

export interface MockProject {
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
export const sha = (n: number) => (0x9a3f1c00 + n * 0x1f3d7).toString(16).padStart(8, "0").repeat(5).slice(0, 40);

/** A live repository: provisioned, not deleted, its project not archived (`LIVE` of `deadline.ts`). */
export const isLive = (p: MockProject, r: MockRepo) => r.provisionStatus === "ok" && !r.deleted && p.summary.archivedAt === null;

/** The facts of a summary the patch rule reads (`lifeOf` of the API). */
export function lifeOf(s: ProjectSummary, releasedAt: string | null): ProjectLifeLike {
  return { state: s.state, deadlineAt: new Date(s.deadlineAt), released: releasedAt !== null, gradingMode: s.gradingMode };
}
