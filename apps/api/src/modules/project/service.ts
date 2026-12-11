/**
 * The `project` module (F-PROJ, ADR-035, spec 05 §5.11,
 * docs/merge/03-github-projects.md §3.3): the entry other modules import.
 * It owns the tables of `db/project.ts`; it reads the `github` module's
 * organizations and links by join and purges push receipts through its
 * service (`purgeProjectReceipts`), never writing them itself.
 *
 * From M3-02: the lifecycle (`lifecycle.ts`), the staff's views
 * (`views.ts`), the organization's repository browser (`sources.ts`).
 * From M3-03: a student's Accept and its provisioning (`accept.ts`).
 * From M3-04: GitHub's events on projects (`webhooks.ts`, registered by
 * the plugin), the grading pipeline (`grading.ts`, `ingestCompletedRun`,
 * the one path M3-06 reuses), the protected files (`protection.ts`).
 * From M3-05a: the deadline's rules and what moving it does
 * (`deadline.ts`: the reopen, a repository's own deadline, the staff's
 * lock), and what applies it (`jobs.ts`: the ticker's claims, the
 * `project.deadline` job).
 * From M3-08a: the staff's project page and a repository's runs
 * (`detail.ts`).
 * From M3-05b: the review dispatches (`review.ts`: the final review per
 * repository, the checkpoints', the `project.dispatch` job, its own lease
 * — `lease.ts`, shared with the deadline's) and the checkpoints' authoring
 * (`checkpoints.ts`).
 * From M3-08b: the staff's writes — the teacher's score and the release
 * (`grades.ts`), the protection re-enabled (`protection.ts`), an
 * invitation resent (`invitation.ts`).
 * From M3-09a: the project's student view (`studentView.ts`), the ONE exit
 * of a project towards a student (N-SEC-20): their cards, their project's
 * page, their own resend of an invitation.
 * From M3-15a: a group project's copy of its group set (`groupCopy.ts`),
 * which the `group` module steps in its own transaction, never writing
 * these tables itself (ADR-070 §4).
 * From M3-07: the source's sync (`sync.ts`): the source ahead, the staff's
 * request updating the distribution repository and the leased
 * `project.sync` pass over the repositories, the App's pull requests.
 * From M3-15b-1: a group's repository at Accept (`accept.ts`), whose
 * repository is whose through the copy (`groupRepos.ts`, N-SEC-20), and the
 * accounts let in (`access.ts`): recorded at each invitation, invited when a
 * student links GitHub (`auth/githubLink.ts`), revoked before the roster's
 * writes take a line or its account away and guarded in their transaction
 * (`revokeEnrollmentAccess`, `releaseLine`, `RevokeFailed`: the `org`
 * service).
 * From M3-15b-2: each copy group's stop (`stopGroups`), the set's moves
 * that reach a group with a repository left to the `group.sync` job
 * (`groupSync.ts`, its own lease) after their consequences are confirmed
 * (`ConfirmationNeeded`), and *access to revoke* on the project page.
 * From M3-15b-2b: *Resync with the set* and the drift (`groupResync.ts`).
 * From M6-06: the work mode (`setWorkMode`, ADR-047 as amended
 * 2026-10-07), which the `codespace` module's route calls, and the
 * invitation's permission by mode (`collaboratorPermission`).
 * From ADR-106 §2: grading by criteria — the snapshot of the source's
 * `criteria.yml` (`criteria.ts`) and the mode switch; §3, the evidence run
 * (`evidence.ts`, the `project.evidence` job) and the automatic criteria's rows;
 * §4, §6: the LLM pass (`reviewPass.ts`, the `project.review` job), the final
 * pass at the freeze (`jobs.ts`), a Regrade and the staff's criteria table
 * (`regrade.ts`); §8, the teacher's grading screen and the validation
 * (`criteriaGrading.ts`), the release waiting for it (`grades.ts`).
 * From #899: a staff member's own read access to the distribution
 * repository, on demand (`distributionAccess.ts`).
 * From ADR-139 §13: a criterion's contestation — the members' filing, the
 * owner's answer and window acts, the staff's reading
 * (`contestations.ts`); its table, `project_contestations`, is this
 * module's.
 */
export { acceptProject } from "./accept.js";
export { createCheckpoint, deleteCheckpoint, listCheckpoints } from "./checkpoints.js";
export { requestDistributionAccess } from "./distributionAccess.js";
export { criteriaForSwitch, criteriaView, refreshCriteria, reloadCriteria } from "./criteria.js";
export {
  assistantGradingRepo,
  assistantGradingView,
  criterionCiLog,
  gradeCriterion,
  gradingRepo,
  gradingView,
  validateProject,
  validateRepo,
} from "./criteriaGrading.js";
export {
  changeProjectContestationWindow,
  contestedCriterion,
  contestationOfProject,
  fileProjectContestation,
  openProjectContestations,
  projectContestationsView,
  projectProposalViewOf,
  resolveProjectContestation,
  staffProjectContestationOf,
  studentProjectContestationOf,
  tellFiled,
  tellResolved,
} from "./contestations.js";
export {
  assertProjectConfirmable,
  assistantProjectContestations,
  confirmationBody,
  discardProjectProposal,
  proposalAudit,
  proposeProjectResolution,
} from "./proposals.js";
export { launchContestationAnalysis, sendContestationAnalysis } from "./contestationAnalysis.js";
export { repoCommitGraph } from "./commitGraph.js";
export { regrade } from "./regrade.js";
export { projectDetail, repoRuns } from "./detail.js";
export { closeProjectNow, repoDeadline, setRepoDeadline, setStaffLock } from "./deadline.js";
export { adjustRepoGrade, overrideScore, releaseProject, type GradeWriter } from "./grades.js";
export {
  columnProject,
  gradebookProjects,
  projectLiveScores,
  studentProjectGrades,
  type StudentProjectGrade,
} from "./gradebook.js";
export { projectsChanged } from "./events.js";
export { ConfirmationNeeded, copiesBefore, followingCopies, RepoGroupTouched, setFrozen, stepCopies, stopProjects } from "./groupCopy.js";
export { requestGroupSync } from "./groupSync.js";
export { seatRepo } from "./groupRepos.js";
export { resyncGroups } from "./groupResync.js";
export { inviteOnGithubLink, releaseLine, revokeEnrollmentAccess, RevokeFailed, type RevokeVia } from "./access.js";
export { resendInvitation } from "./invitation.js";
export { reenableProtection } from "./protection.js";
export { setReposOpen } from "./reposAccess.js";
export { requestDeadlineWork } from "./jobs.js";
export {
  createProject,
  deleteProject,
  patchProject,
  publishProject,
  scheduleProject,
  setProjectArchived,
  setWorkMode,
  unscheduleProject,
} from "./lifecycle.js";
export { projectWork, type ProjectWorkScope } from "./studentWork.js";
export { listSources, sourceDetail } from "./sources.js";
export { studentProject, studentProjectCards, studentResendInvitation } from "./studentView.js";
export { previewSync, requestSync } from "./sync.js";
export { classroomProjects, projectSummary, teacherProjects, type ProjectRow } from "./views.js";
