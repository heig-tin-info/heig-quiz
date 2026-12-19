/**
 * The `project` module's payloads (F-PROJ, spec 05 §5.11,
 * docs/merge/03-github-projects.md §3.3). Written by merge task M3-01 with the
 * tables (`apps/api/src/db/project.ts`): the closed values the schema shares,
 * the grading scale, and the project members of the activity unions. Each
 * route's bodies and payloads land with the task that serves them: create
 * and patch with M3-02, the refusals of Accept with M3-03, the review
 * checkpoints with M3-05, the grade runs and the teacher's score with M3-08,
 * the student's project view with M3-09, the groups with M3-15.
 *
 * Words (docs/merge/07-incompatibilities.md §7.4): a project (never an
 * "assignment"), a **score** is points out of a maximum and a **grade** the
 * Swiss 1–6, a **review checkpoint** (never a "milestone"), the **review**
 * slot (heig-classroom's "LLM"), a **release** (heig-classroom's "validate
 * the grades"). heig-classroom's words survive only on GitHub's wire (I16).
 *
 * The `as const` lists are the database's enums (`db/project.ts`), so the
 * two cannot drift; each becomes a zod enum with the payload that first
 * carries it.
 */
import { z } from "zod";

import {
  CI_STATUSES,
  CONTESTATION_DAYS_DEFAULT,
  CRITERIA_TABLE_STATES,
  CRITERION_REASONS,
  GRADING_IN_FLIGHT,
  EVIDENCE_STATUSES,
  GRADING_SOURCES,
  CRITERIA_PARSE_ERROR_CODES,
  CHECKPOINT_NAME_MAX,
  CRITERIA_FILE,
  CRITERION_KINDS,
  DEADLINE_STRATEGIES,
  GRADING_WORKFLOW,
  FINAL_SCORE_SOURCES,
  GRADE_ADJUSTMENT_COMMENT_MAX,
  GRADE_ADJUSTMENT_KINDS,
  GRADE_RUN_KINDS,
  GRADE_RUN_PARSE_STATUSES,
  PROJECT_GRADING_MODES,
  PROJECT_PATCH_FIELDS,
  PROJECT_PHASES,
  PROJECT_PRIMARY_ACTIONS,
  PROJECT_REVIEW_REASONS,
  PROJECT_REVIEW_STATUSES,
  PROJECT_SCALE_KINDS,
  PROJECT_STATES,
  PUBLISH_MODES,
  REPO_ACCESS_STATES,
  REPOS_OPENING_REFUSALS,
  STUDENT_PROJECT_STATUSES,
  SYNC_CHANGES,
  slugify,
  validGradeAdjustment,
  type CommitSeries,
} from "@quiz/domain";

import { ProjectRepoCollection, StudentProjectWorkspace } from "./codespace.js";
import {
  ContestationDays,
  ContestationProposalView,
  refineAnswer,
  AnswerFields,
  StaffContestation,
  StudentContestation,
} from "./contestation.js";
import { BranchName, ProtectedPath, RepoName } from "./gitNames.js";
import { MessageText, SyncMessage } from "./message.js";
import { Rounding } from "./evaluation.js";
import { GroupConfirm } from "./group.js";

// ---------------------------------------------------------- closed values

/**
 * F-PROJ-03 (ADR-127): `draft` → `scheduled` (announced, published by the
 * ticker at its start) → `published` → `locked` (at the deadline).
 */
export const ProjectState = z.enum(PROJECT_STATES);
export type ProjectState = z.infer<typeof ProjectState>;

/**
 * What the staff's badge says (ADR-104, `projectPhase` of `@quiz/domain`):
 * the state — `scheduled` read from the state since ADR-127 — and `locked`
 * refined into `locked` (scores not final) — `deadline_passed` under the
 * `commit` deadline strategy, which leaves the repositories open (#958) —,
 * `graded` (final, the release awaited) and `released`. Derived by the
 * server from the state, the deadline strategy, the frozen
 * repositories and the release; never stored, never a student's.
 */
export const ProjectPhase = z.enum(PROJECT_PHASES);
export type ProjectPhase = z.infer<typeof ProjectPhase>;

/** F-PROJ-02: one commit per branch after the hand-out overlay, or the history as it is. */
export const SOURCE_STRATEGIES = ["squash", "whole"] as const;

export const SourceStrategy = z.enum(SOURCE_STRATEGIES);
export type SourceStrategy = z.infer<typeof SourceStrategy>;
export const DeadlineStrategy = z.enum(DEADLINE_STRATEGIES);
export type DeadlineStrategy = z.infer<typeof DeadlineStrategy>;
export const ProjectGradingMode = z.enum(PROJECT_GRADING_MODES);
export type ProjectGradingMode = z.infer<typeof ProjectGradingMode>;
export const PublishMode = z.enum(PUBLISH_MODES);
export type PublishMode = z.infer<typeof PublishMode>;

/**
 * The defaults of a new project (F-PROJ-01), defined ONCE: the columns'
 * `.default()` in `db/project.ts` and {@link ProjectCreate}'s read them.
 */
export const PROJECT_DEFAULTS = {
  graceMinutes: 30,
  sourceStrategy: "squash",
  deadlineStrategy: "lock",
  gradingMode: "auto",
  publishMode: "manual",
} as const satisfies {
  graceMinutes: number;
  sourceStrategy: (typeof SOURCE_STRATEGIES)[number];
  deadlineStrategy: (typeof DEADLINE_STRATEGIES)[number];
  gradingMode: (typeof PROJECT_GRADING_MODES)[number];
  publishMode: (typeof PUBLISH_MODES)[number];
};

/**
 * The bounds of a project's counts, defined ONCE: the forms' inputs read the
 * days (the schema's own minimum is 15 minutes) and the schemas below read the
 * maximum of both.
 */
export const PROJECT_DURATION_DAYS = { min: 1, max: 400 } as const;
export const PROJECT_GRACE_MAX_MINUTES = 1440;
export const MINUTES_PER_DAY = 1440;

/** A repository's provisioning (F-PROJ-05): `error` is retried by the student. */
export const PROVISION_STATUSES = ["pending", "ok", "error"] as const;
/** The student's invitation to their repository (F-PROJ-07). */
export const INVITATION_STATUSES = ["none", "pending", "accepted"] as const;
/** The sync pull request of a repository's branch (F-PROJ-12): one at most per branch (`project_sync_prs`). */
export const SYNC_PR_STATES = ["open", "merged", "closed"] as const;
/**
 * What the last sync did to a repository (F-PROJ-12, M3-07): a pull request
 * opened, the open one updated (a comment), nothing to send (`up_to_date`),
 * GitHub failing (`failed`, retried by the next sync), or the repository
 * left alone (`skipped`: locked, past its effective deadline, or gone).
 */
export const SYNC_OUTCOMES = ["opened", "updated", "up_to_date", "failed", "skipped"] as const;

/**
 * The App's own commits on a student repository, never a student's work:
 * a protected-file restore (`revert`), a deadline commit, a sync, and the
 * review workflow's own commit (`grader`).
 */
export const BOT_COMMIT_KINDS = ["revert", "deadline", "sync", "grader"] as const;

/**
 * A review dispatch (`grade_dispatches`): the final review after the freeze
 * (`deadline`, `grade-final` on the wire) or a review checkpoint
 * (`checkpoint`, `grade-milestone` on the wire, I16; heig-classroom's
 * `milestone`, which the import maps); a Regrade's graded run of a
 * schema-3 project (`regrade`, `quiz-grade` on the wire with `pass:
 * final`, ADR-119 §6), one row per Regrade.
 */
export const REVIEW_DISPATCH_TRIGGERS = ["deadline", "checkpoint", "regrade"] as const;

// ---------------------------------------------------------- grading scale

/**
 * A project's grading scale (F-PROJ-14, D05, spec 06 no. 49), stored in
 * `projects.grading_scale`. Its own type: an evaluation's `GradingScale`
 * stays linear only (ADR-052). Linear too since ADR-119 §11 removed the
 * preset that read a score out of 6 as the grade; the rounding is the
 * project's own (`projectGrade` of `@quiz/domain`).
 */
export const ProjectGradingScale = z.object({
  kind: z.enum(PROJECT_SCALE_KINDS),
  rounding: Rounding.default("nearest"),
});
export type ProjectGradingScale = z.infer<typeof ProjectGradingScale>;

export const defaultProjectGradingScale = (): ProjectGradingScale =>
  ProjectGradingScale.parse({ kind: "linear" });

// ---------------------------------------------------------- activities

/**
 * A project as the staff's Activities section lists it (ADR-035 §2, the
 * `project` member of `ActivitySummary`). Never an archived one (F-PROJ-16).
 */
export const ProjectActivitySummary = z.object({
  kind: z.literal("project"),
  id: z.uuid(),
  title: z.string(),
  /** The stored state: what the buckets, the sorting and the gantt read. */
  state: ProjectState,
  /** What the badge says ({@link ProjectPhase}): the state, `locked` refined by the freeze and the release. */
  phase: ProjectPhase,
  classroom: z.object({ id: z.uuid(), name: z.string(), courseCode: z.string() }),
  /**
   * Null while nothing is fixed: a draft published by hand has no start, and
   * none either when its deadline is a duration (`projectListDates` of
   * `@quiz/domain`, M3-14a).
   */
  startAt: z.iso.datetime().nullable(),
  deadlineAt: z.iso.datetime().nullable(),
  /** The repositories, for the staff only (F-PROJ-02, N-SEC-20): never on a student's card. */
  source: z.object({ fullName: z.string() }),
  /** Null while the students' repository is being built. */
  distribution: z.object({ fullName: z.string() }).nullable(),
  /**
   * The students behind its provisioned repositories, a group's members
   * each (ADR-018, amended 2026-10-13): never a staff test repository.
   */
  participantCount: z.number().int(),
});
export type ProjectActivitySummary = z.infer<typeof ProjectActivitySummary>;

/** The status word of a student's project (`studentProjectStatus` of `@quiz/domain`). */
export const StudentProjectStatus = z.enum(STUDENT_PROJECT_STATUSES);
export type StudentProjectStatus = z.infer<typeof StudentProjectStatus>;

/** Which roster seat reads a project: a student's, or a teacher's staff seat (ADR-018, ADR-077). */
export const ProjectSeatKind = z.enum(["student", "staff"]);
export type ProjectSeatKind = z.infer<typeof ProjectSeatKind>;

// ---------------------------------------------------------- the lifecycle (M3-02)

/**
 * The files the creation form pre-checks as protected when the source holds
 * them (F-PROJ-01); unchecking `grading.yml` warns.
 */
export const PROTECTED_FILE_SUGGESTIONS = [CRITERIA_FILE, "README.md", GRADING_WORKFLOW] as const;

// ---------------------------------------------------------- grading by criteria (ADR-106 §2)

/**
 * The settings' defaults (ADR-106 §2, §3), applied where they are read:
 * what a project whose `tests_criterion`, `build_command`, `test_command` or
 * `evidence_outputs` is null classifies, runs and keeps. A null tests
 * criterion is pre-filled from the grading workflow's `tests-criterion`
 * input when a snapshot is loaded.
 */
export const PROJECT_CRITERIA_DEFAULTS = {
  testsCriterion: "rendu.all-tests-passed",
  buildCommand: ["make", "prepare"],
  testCommand: ["pytest", "--junitxml=report.xml", "-q"],
  evidenceOutputs: ["report.xml", "build/"],
} as const;

/** The tests criterion a project classifies with: its own, else the default — the one place the default applies. */
export const effectiveTestsCriterion = (project: { testsCriterion: string | null }): string =>
  project.testsCriterion ?? PROJECT_CRITERIA_DEFAULTS.testsCriterion;

/**
 * The settings `classifyCriterion` (`@quiz/domain`) reads from a project:
 * its effective tests criterion and its identity criterion (no default:
 * null is none).
 */
export const criterionSettings = (project: { testsCriterion: string | null; identityCriterion: string | null }) => ({
  testsCriterion: effectiveTestsCriterion(project),
  identityCriterion: project.identityCriterion,
});

/**
 * What `classifyCriterion` reads for a snapshot of `schemaVersion`: the
 * project's settings for a schema-2 snapshot, none (null) for a schema-3
 * one, whose kinds the file alone says (ADR-119 §3, §11). Every caller
 * classifies through this.
 */
export const snapshotSettings = (project: { testsCriterion: string | null; identityCriterion: string | null }, schemaVersion: 2 | 3) =>
  schemaVersion === 2 ? criterionSettings(project) : null;

/** Whether a project's identity criterion is also its effective tests criterion: one criterion, one check (`422 criterion_conflict`). */
export const criterionConflict = (project: { testsCriterion: string | null; identityCriterion: string | null }): boolean => {
  const { testsCriterion, identityCriterion } = criterionSettings(project);
  return identityCriterion !== null && identityCriterion === testsCriterion;
};

/** The settings holding a command the platform runs (ADR-106 §2, §3). */
export const COMMAND_SETTINGS = ["buildCommand", "testCommand"] as const;
export type CommandSetting = (typeof COMMAND_SETTINGS)[number];

/** The argv a project runs for `setting`: its own, else the default — the one place the default applies. */
export const effectiveCommand = (project: { [K in CommandSetting]: readonly string[] | null }, setting: CommandSetting): string[] => [
  ...(project[setting] ?? PROJECT_CRITERIA_DEFAULTS[setting]),
];

/** A criterion's dotted id (`rendu.all-tests-passed`): names without a dot nor a space, joined by dots. */
export const CriterionId = z
  .string()
  .max(300)
  .regex(/^[^.\s]+(\.[^.\s]+)*$/, "not a criterion id");

/**
 * A command as its argv, run without a shell (ADR-106 §2): 1 to 20
 * arguments, none empty, none holding a shell metacharacter or a space —
 * `["make", "prepare"]`, never `["make prepare"]` nor `"make && …"`.
 */
export const ProjectArgv = z
  .array(
    z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^\s;&|`$<>(){}*?!~'"\\]+$/, "an argument holds a shell metacharacter or a space"),
  )
  .min(1)
  .max(20);

/** An evidence output kept after the tests: a relative file, or a directory with its trailing `/`. */
export const EvidencePath = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (p) => !p.includes("\\") && !p.includes("\0") && p.replace(/\/$/, "").split("/").every((part) => part !== "" && part !== "." && part !== ".."),
    "not a relative path",
  );

/** A project's criteria settings as stored (`null`: the default of {@link PROJECT_CRITERIA_DEFAULTS}). */
const ProjectCriteriaSettingsShape = {
  testsCriterion: CriterionId.nullable(),
  /** The criterion graded from the commits' identity and messages (ADR-106 §2); null: none. */
  identityCriterion: CriterionId.nullable(),
  buildCommand: ProjectArgv.nullable(),
  testCommand: ProjectArgv.nullable(),
  evidenceOutputs: z.array(EvidencePath).min(1).max(20).nullable(),
};

/** A project's name: something must be left of it as a slug (`<slug>-<login>`). */
const ProjectName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((name) => slugify(name) !== "", "the name has no letter nor digit");

/** Manual publication: the deadline is publication + 15 minutes … 400 days. */
const DurationMinutes = z.number().int().min(15).max(PROJECT_DURATION_DAYS.max * MINUTES_PER_DAY);
/** Minutes after the deadline before the freeze is definitive (F-PROJ-11). */
const GraceMinutes = z.number().int().min(0).max(PROJECT_GRACE_MAX_MINUTES);
const Instant = z.iso.datetime({ offset: true });


/**
 * `POST /app/api/classrooms/:id/projects` (F-PROJ-01). heig-classroom's
 * rules, without the work mode (F-PROJ-19): a scheduled publication needs an
 * absolute start and deadline; a manual one a deadline OR a duration counted
 * from the publication, and starts when it is published. The source, its
 * branches (by default its default branch; the first becomes the students'
 * default branch) and the source strategy are fixed here, for good
 * (F-PROJ-03 as amended 2026-10-02). `gradingScale` defaults to the linear
 * scale (D05). A group project may name its classroom's group set now or
 * later while a draft (`groupSetId`, ADR-070 §7; `422 unknown_group_set`
 * for a set of another classroom); only in group mode.
 */
export const ProjectCreate = z
  .strictObject({
    name: ProjectName,
    sourceRepo: RepoName,
    branches: z.array(BranchName).min(1).max(10).optional(),
    publishMode: PublishMode.default(PROJECT_DEFAULTS.publishMode),
    startAt: Instant.optional(),
    deadlineAt: Instant.optional(),
    durationMinutes: DurationMinutes.optional(),
    graceMinutes: GraceMinutes.default(PROJECT_DEFAULTS.graceMinutes),
    sourceStrategy: SourceStrategy.default(PROJECT_DEFAULTS.sourceStrategy),
    deadlineStrategy: DeadlineStrategy.default(PROJECT_DEFAULTS.deadlineStrategy),
    // `criteria` reads the handed-out `criteria.yml` at schema 3 first (ADR-119 §9): `422 source_criteria_invalid` otherwise.
    gradingMode: ProjectGradingMode.default(PROJECT_DEFAULTS.gradingMode),
    gradingScale: ProjectGradingScale.optional(),
    protectedFiles: z.array(ProtectedPath).max(50).default([]),
    groupMode: z.boolean().default(false),
    groupSetId: z.uuid().nullable().optional(),
    // ADR-139 §13: the contestation window, in days after the FIRST release (editable until then; read in `criteria` mode only).
    contestationDays: ContestationDays.default(CONTESTATION_DAYS_DEFAULT),
  })
  .superRefine((b, ctx) => {
    // `patchProject` refuses the same on the row (a patch may send either alone).
    if (b.groupSetId && !b.groupMode) {
      ctx.addIssue({ code: "custom", path: ["groupSetId"], message: "A group set only applies to a group project" });
    }
    if (b.branches && new Set(b.branches).size !== b.branches.length) {
      ctx.addIssue({ code: "custom", path: ["branches"], message: "A branch is listed twice" });
    }
    if (b.publishMode === "scheduled") {
      if (!b.startAt || !b.deadlineAt) {
        ctx.addIssue({ code: "custom", path: ["startAt"], message: "A scheduled publication needs a start and a deadline" });
      } else if (Date.parse(b.deadlineAt) <= Date.parse(b.startAt)) {
        ctx.addIssue({ code: "custom", path: ["deadlineAt"], message: "The deadline must come after the start" });
      }
      if (b.durationMinutes !== undefined) {
        ctx.addIssue({ code: "custom", path: ["durationMinutes"], message: "A duration only applies to a manual publication" });
      }
    } else {
      if ((b.deadlineAt === undefined) === (b.durationMinutes === undefined)) {
        ctx.addIssue({ code: "custom", path: ["deadlineAt"], message: "A manual publication needs a deadline or a duration, not both" });
      }
      if (b.startAt !== undefined) {
        ctx.addIssue({ code: "custom", path: ["startAt"], message: "A manual publication starts when it is published" });
      }
    }
  });
export type ProjectCreate = z.infer<typeof ProjectCreate>;

/**
 * `PATCH /app/api/projects/:pid`: any of the fields of
 * `PROJECT_PATCH_FIELDS` (`@quiz/domain`), at least one. What may change in
 * which state is `projectFieldRefusal`; sending a field's current value is
 * never refused (the form posts the whole of it). `durationMinutes: null`
 * turns a manual deadline into an absolute one. `groupSetId` names the
 * classroom's group set the project follows, which makes or replaces its
 * copy (ADR-070 §4); only in group mode (400 otherwise), and `groupMode:
 * false` clears it and deletes the copy.
 */
export const ProjectPatch = z
  .strictObject({
    name: ProjectName.optional(),
    publishMode: PublishMode.optional(),
    startAt: Instant.optional(),
    deadlineAt: Instant.optional(),
    durationMinutes: DurationMinutes.nullable().optional(),
    graceMinutes: GraceMinutes.optional(),
    deadlineStrategy: DeadlineStrategy.optional(),
    gradingMode: ProjectGradingMode.optional(),
    gradingScale: ProjectGradingScale.optional(),
    protectedFiles: z.array(ProtectedPath).max(50).optional(),
    groupMode: z.boolean().optional(),
    groupSetId: z.uuid().nullable().optional(),
    testsCriterion: ProjectCriteriaSettingsShape.testsCriterion.optional(),
    identityCriterion: ProjectCriteriaSettingsShape.identityCriterion.optional(),
    buildCommand: ProjectCriteriaSettingsShape.buildCommand.optional(),
    testCommand: ProjectCriteriaSettingsShape.testCommand.optional(),
    evidenceOutputs: ProjectCriteriaSettingsShape.evidenceOutputs.optional(),
    contestationDays: ContestationDays.optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: "Nothing to update" });
export type ProjectPatch = z.infer<typeof ProjectPatch>;

/** The fields of {@link ProjectPatch}, as `ProjectSummary.editable` names them. */
export const ProjectPatchField = z.enum(PROJECT_PATCH_FIELDS);
export type ProjectPatchField = z.infer<typeof ProjectPatchField>;

/** `GET /app/api/classrooms/:id/projects?archived=1`: the archive instead of the active projects. */
export const ProjectListQuery = z.strictObject({ archived: z.literal("1").optional() });
export type ProjectListQuery = z.infer<typeof ProjectListQuery>;

/**
 * A project for its staff (`GET|PATCH /app/api/projects/:pid`, the create's
 * 201): every setting, the state, the source and distribution repositories
 * — the staff's only, never a student's (N-SEC-20) — and what may still
 * change (`editable`, `projectFieldRefusal`). `distribution` is null while
 * it is being built, or when its build was interrupted (delete the project
 * and create it again). `accepted`: at least one repository exists. A
 * manual draft's `startAt` and `deadlineAt` are provisional (its creation,
 * and the deadline or creation + duration): Publish sets them.
 */
export const ProjectSummary = z.object({
  id: z.uuid(),
  classroomId: z.uuid(),
  name: z.string(),
  slug: z.string(),
  state: ProjectState,
  publishMode: PublishMode,
  startAt: z.iso.datetime(),
  deadlineAt: z.iso.datetime(),
  durationMinutes: z.number().int().nullable(),
  graceMinutes: z.number().int(),
  sourceStrategy: SourceStrategy,
  deadlineStrategy: DeadlineStrategy,
  gradingMode: ProjectGradingMode,
  gradingScale: ProjectGradingScale,
  branches: z.array(z.string()),
  protectedFiles: z.array(z.string()),
  groupMode: z.boolean(),
  /** The group set a group project follows (ADR-070 §4); null when none is chosen yet. */
  groupSetId: z.uuid().nullable(),
  /** Grading by criteria (ADR-106 §2): the settings as stored, null for a default. */
  ...ProjectCriteriaSettingsShape,
  /** ADR-139 §13: the contestation window's days after the first release (0: none). */
  contestationDays: ContestationDays,
  source: z.object({ fullName: z.string() }),
  distribution: z.object({ fullName: z.string() }).nullable(),
  deadlineAppliedAt: z.iso.datetime().nullable(),
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  accepted: z.boolean(),
  editable: z.array(ProjectPatchField),
});
export type ProjectSummary = z.infer<typeof ProjectSummary>;

/**
 * The refusals of the lifecycle, `{ error, message }`, worded by the web
 * app; their statuses are the API's (`modules/project/errors.ts`). The
 * cases a name does not tell:
 *   - `source_not_found` (422) — also a branch the source lacks (the body
 *     then names them, `branches`), a repository GitHub resolves into
 *     another organization, or one of the platform's distribution
 *     repositories;
 *   - `distribution_failed` (502) — the build failed: the row is gone,
 *     nothing was deleted on GitHub (ADR-062);
 *   - `distribution_missing` — a draft whose build is under way, or was
 *     interrupted, cannot be published;
 *   - `deadline_past` (422) — a deadline, or a repository's own deadline,
 *     at or before now; moving a deadline already applied to a later date
 *     is not refused: it reopens the project (F-PROJ-09, M3-05a);
 *   - `start_past` (422) — Schedule, or a scheduled project's start moved,
 *     at or before now: it would be published at the next tick (F-PROJ-03,
 *     ADR-127 §10; a draft may hold a past date);
 *   - `not_draft` — also Schedule asked of a project that is not a draft;
 *     `not_scheduled` — Cancel the schedule asked of a project that is not
 *     scheduled (ADR-127);
 *   - `repo_unavailable` — a repository's lock, unlock or own deadline
 *     asked of a repository that is not provisioned, or was deleted on
 *     GitHub (M3-05a);
 *   - `unassigned_students` — the body names the claimed students in no
 *     group (`students`: enrollment id, nom, prenom, {@link ProjectUnassigned}),
 *     empty when the group project has no group at all;
 *   - `no_group_set` — publishing a group project that names no group set
 *     (ADR-070 §7); `unknown_group_set` (422) — a set that is not one of
 *     the project's classroom.
 * The staff's writes of M3-08b (F-PROJ-07, F-PROJ-08, F-PROJ-14):
 *   - `not_frozen` — a teacher's score before the repository's definitive
 *     freeze, or a release while a live repository is not frozen;
 *   - `to_verify` — a release while a repository's final score rests on a
 *     run to verify (F-PROJ-08; the body names them, `repos`): the
 *     teacher's score settles each;
 *   - `grading_none` — a teacher's score or a release under `grading_mode:
 *     none`;
 *   - `score_max_required` (422) — a score on a repository without a scored
 *     run must come with its maximum; `score_max_mismatch` (422) — a
 *     maximum given beside a scored run's that differs from it;
 *     `score_above_max` (422);
 *   - `invitation_not_pending` — a resend of an individual repository's
 *     invitation that is not pending, or of a group's with every member
 *     (the student's own: the student) already in; `resend_too_soon` (429)
 *     — resent less than a minute ago;
 *     `invite_failed` (502) — GitHub failed the resend.
 * The sync (F-PROJ-12, M3-07; `POST /app/api/projects/:id/sync`):
 *   - `project_archived` — an archived project syncs nothing (a draft syncs
 *     its distribution repository, a locked project its open repositories);
 *   - `sync_in_progress` — a sync of the project is under way (its lease is
 *     held; a failed pass frees it within a minute);
 *   - `source_rewritten` — with the `whole` strategy, the source's history
 *     was rewritten and the distribution repository cannot fast-forward:
 *     nothing was changed; `sync_failed` (502) — the distribution
 *     repository could not be updated: try again.
 * *Resync with the set* (ADR-070 §4, M3-15b-2b; {@link ProjectGroupResync}):
 *   - `released` — a resync once the project is released;
 *   - `project_archived` — also a resync of an archived project;
 *   - `classroom_archived` — a resync in an archived classroom (its sets are
 *     read-only);
 *   - `needs_confirmation` — its consequences not confirmed, or confirmed
 *     by a stale digest: the body is the group routes' (`GroupConsequences`);
 *   - `no_group_set` — a project that follows no set (a draft's resync
 *     is a 204: its copy follows its set);
 *   - `group_sync_pending` — a release while a confirmed resync is not
 *     fully applied by the `group.sync` job (product owner R2).
 * The response schemas of the refusals come with their first consumer
 * (M3-11).
 */
export const PROJECT_REFUSALS = [
  "not_connected",
  "app_not_installed",
  "source_not_found",
  "duplicate_slug",
  "distribution_failed",
  "distribution_missing",
  "deadline_past",
  "start_past",
  "not_draft",
  // ADR-127: Cancel the schedule of a project that is not scheduled.
  "not_scheduled",
  "publish_mode_frozen",
  "strategy_frozen",
  "unassigned_students",
  "repo_unavailable",
  // ADR-070, M3-15a.
  "no_group_set",
  "unknown_group_set",
  // M3-08b.
  "not_frozen",
  "to_verify",
  "grading_none",
  "score_max_required",
  "score_max_mismatch",
  "score_above_max",
  "invitation_not_pending",
  "resend_too_soon",
  "invite_failed",
  // The sync (F-PROJ-12, M3-07).
  "project_archived",
  "sync_in_progress",
  "source_rewritten",
  "sync_failed",
  // M3-15b-2b: *Resync with the set*, and the release waiting for it.
  "released",
  "classroom_archived",
  "needs_confirmation",
  "group_sync_pending",
  // ADR-106 §2: the mode switched to `criteria` (or a reload) on a source
  // whose `criteria.yml` is missing or does not parse; the body names the
  // errors (`errors`, {@link CriteriaError}).
  "criteria_invalid",
  // ADR-119 §9: a creation in `criteria` mode whose handed-out
  // `criteria.yml` is missing or does not parse at schema 3 (422); the body
  // names the errors (`errors`, {@link CriteriaError}).
  "source_criteria_invalid",
  // ADR-106 §5: a snapshot (switch or reload) that tags no criterion with a
  // checkpoint's name; the body names them (`checkpoints`).
  "checkpoint_untagged",
  // ADR-119 §3, §11: a reload whose `criteria.yml` is of another schema
  // version than the snapshot's — fixed when the snapshot was first taken
  // (422, `expected` the snapshot's version).
  "schema_version_fixed",
  // ADR-106 §2: a tests criterion that names no criterion of the snapshot (422).
  "unknown_criterion",
  // ADR-106 §2: an identity criterion that is also the (effective) tests criterion (422, `field: "identityCriterion"`).
  "criterion_conflict",
  // ADR-106 §2: an identity criterion whose leaf is a bonus or a penalty, which no check grades (422, `field: "identityCriterion"`).
  "identity_criterion_invalid",
  // ADR-106 §1: a build or test command that needs the network (422, `field`
  // the setting's name); the evidence run has none.
  "command_needs_network",
  // M6-06: an invitation asked of a project whose work mode invites nobody
  // (`online_seb`, ADR-047 §2); the work mode's own refusals are
  // `WORK_MODE_REFUSALS` (`codespace.ts`).
  "not_invitable",
  // ADR-106 §4: a Regrade of a project not graded by criteria (409; a
  // repository not frozen for good is `not_frozen`), and past the project's
  // three a day (429). ADR-132 §5: a Regrade of a released schema-3 project
  // without its acknowledgement (409).
  "not_criteria",
  "regrade_limit",
  "regrade_released",
  // ADR-106 §8, the grading screen: a teacher's points outside the
  // criterion's range (422); a validation while a criterion has no row
  // (`repos`, {@link CriteriaIncomplete}); a release while a live
  // repository is not validated (`repos`, {@link ProjectReleaseRefusal}).
  "points_out_of_range",
  "criteria_incomplete",
  "not_validated",
  // #1145: a validation of a repository with something to validate whose
  // machine correction is in progress (its CI pass or that pass's review
  // not back, `inFlight` of {@link ProjectGradingRepo}): its results would
  // replace the rows validated (409; *Validate the rest* leaves such a
  // repository out and counts it, `ProjectValidated.inProgress`).
  "grading_in_progress",
  // #1147, *Close now* (`POST …/close`, ADR-064 amendment of 2026-11-18): a
  // project that is not published, or whose deadline has come (409).
  "not_open",
  // ADR-135: a grade adjustment on a repository whose final score has no
  // grade (none yet, no maximum, or the CI's share of a criteria project) (409).
  "no_grade",
  // ADR-139 §13, a criterion's contestation — Lot 1's codes: the window
  // closed or none (409), one per repository and criterion already (409),
  // a criterion that may not be contested (409, `reason`,
  // {@link NotContestable}); the owner's window acts on a project with no
  // window (409) or to an instant refused (422, `reason`,
  // {@link WindowInstantRefused}); an acceptance of a contestation whose
  // criterion left the snapshot, which may only be refused (409). An
  // answer to one already answered is `not_open`.
  "contestation_closed",
  "contestation_exists",
  "not_contestable",
  "window_unavailable",
  "window_instant",
  "criterion_removed",
  // ADR-139 §14, an assistant's proposal: its confirmation when the
  // criterion's row in force moved since it was made (409); a confirmation
  // or a discard where none stands (404).
  "proposal_stale",
  "no_proposal",
  // ADR-139 §14 (product owner, 2026-11-20): a teacher's points for a
  // criterion with an open contestation, written through a token (an MCP
  // client's `grade_criterion`), are refused (409): the assistant proposes.
  "criterion_contested",
  // ADR-139 §14, amendment of 2026-12-11: the platform's analysis of a
  // criterion's contestation while another one runs (409), or on a project
  // whose snapshot is not schema 3 (409).
  "analysis_running",
  "analysis_unavailable",
  // ADR-141: a delete of a project holding a graded repository or released
  // (409); the body is `StudentWorkRefusal`.
  "holds_student_work",
  // ADR-145 §8: a deadline move — the project's or a repository's own — that
  // would reopen a repository while the repositories are open to the
  // students (409): the access is closed first. The opening's own refusals
  // are `REPOS_OPENING_REFUSALS` ({@link ReposOpeningRefusal}).
  "repos_open",
] as const;
export const ProjectErrorCode = z.enum(PROJECT_REFUSALS);
export type ProjectErrorCode = z.infer<typeof ProjectErrorCode>;

// ---------------------------------------------------------- the organization's repositories

/**
 * `GET /app/api/classrooms/:id/projects/sources`: the repositories of the
 * classroom's organization a project may hand out (M3-11's picker), the
 * most recently pushed first; archived ones and the distribution
 * repositories (`…-squashed`, `…-squashed-N`) left out.
 */
export const ProjectSourceRepo = z.object({
  name: z.string(),
  defaultBranch: z.string(),
  private: z.boolean(),
  pushedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type ProjectSourceRepo = z.infer<typeof ProjectSourceRepo>;

export const ProjectSourceParams = z.object({ id: z.uuid(), repo: RepoName });
export type ProjectSourceParams = z.infer<typeof ProjectSourceParams>;

/**
 * The query of `GET …/projects/sources/:repo` (ADR-119 §9): the branch the
 * preview reads (by default the source's default branch, the students'
 * first) and the strategy whose handout it shows (by default `squash`).
 */
export const ProjectSourceQuery = z.strictObject({
  branch: BranchName.optional(),
  strategy: SourceStrategy.optional(),
});
export type ProjectSourceQuery = z.infer<typeof ProjectSourceQuery>;

// ---------------------------------------------------------- the acceptance (M3-03)

export const ProvisionStatus = z.enum(PROVISION_STATUSES);
export type ProvisionStatus = z.infer<typeof ProvisionStatus>;
export const InvitationStatus = z.enum(INVITATION_STATUSES);
export type InvitationStatus = z.infer<typeof InvitationStatus>;

/** An invitation that exists: waiting for the student, or accepted. */
export const SentInvitation = InvitationStatus.exclude(["none"]);
export type SentInvitation = z.infer<typeof SentInvitation>;

/**
 * A member's own access to a repository (F-PROJ-07, ADR-070's amendment of
 * 2026-11-19; `repoAccessState` of `@quiz/domain`): joined, an invitation
 * pending, one a check found gone (`expired`: dropped by GitHub, or
 * declined), or no live grant (`unlinked`). The staff's payload only.
 */
export const RepoAccessState = z.enum(REPO_ACCESS_STATES);
export type RepoAccessState = z.infer<typeof RepoAccessState>;

/**
 * `POST /app/api/student/projects/:id/accept` (F-PROJ-05): the student's OWN
 * repository — their group's in a group project (ADR-048 lot 2, M3-15b),
 * `invitationStatus` then THEIR invitation on it — and nothing else — never the source nor the distribution
 * repository (N-SEC-20). `fullName` is null until the repository exists;
 * `invitationStatus` is the student's invitation on it (F-PROJ-07). A second
 * Accept answers the same row; a repository deleted on GitHub is answered as
 * it stands, never made again.
 */
export const ProjectAcceptance = z.object({
  status: ProvisionStatus,
  fullName: z.string().nullable(),
  invitationStatus: InvitationStatus,
});
export type ProjectAcceptance = z.infer<typeof ProjectAcceptance>;

/**
 * The refusals of Accept, `{ error, message }` (statuses in the API's
 * `modules/project/errors.ts`). Every one but `provision_failed` (502, retry)
 * is a 409:
 *   - `not_started`, `deadline_passed` — judged on the project's dates and
 *     the server's clock, no grace;
 *   - `no_group` — a group project whose copy places the student in no
 *     group (M3-15b): the staff place them in the set;
 *   - `github_not_linked`; `github_account_stale` — the linked account was
 *     deleted, or GitHub refused to invite it (renamed away): relink;
 *   - `app_not_installed` — Quiz's App no longer acts on the project's
 *     organization; `distribution_missing` — nothing to hand out;
 *   - `provision_in_progress` — another Accept of the same repository is
 *     under way, or (M3-15b-2) the student's move out of their group waits
 *     for GitHub: try again in a moment;
 *   - `repo_name_taken` — `<slug>-<login>` names a repository of the
 *     organization this Accept did not make: nothing was done to it;
 *   - `provision_failed` — GitHub failed, or could not tell the account's
 *     login today: try again.
 */
export const PROJECT_ACCEPT_REFUSALS = [
  "not_started",
  "deadline_passed",
  "no_group",
  "github_not_linked",
  "github_account_stale",
  "app_not_installed",
  "distribution_missing",
  "provision_in_progress",
  "repo_name_taken",
  "provision_failed",
] as const;
export const ProjectAcceptErrorCode = z.enum(PROJECT_ACCEPT_REFUSALS);
export type ProjectAcceptErrorCode = z.infer<typeof ProjectAcceptErrorCode>;

// ---------------------------------------------------------- the lifecycle's refusal bodies (M3-11)

/**
 * The body of a lifecycle refusal (`ProjectError`, `modules/project/
 * errors.ts`): its code, the server's English `message` (for logs and API
 * clients; the web app words the code), and, for `source_not_found` on a
 * branch the source lacks, the `branches` it lacks. Read by the new project
 * form (M3-11), its first consumer.
 */
export const ProjectRefusal = z.object({
  error: ProjectErrorCode,
  message: z.string(),
  branches: z.array(z.string()).optional(),
});
export type ProjectRefusal = z.infer<typeof ProjectRefusal>;

// ---------------------------------------------------------- a repository's deadline and lock (M3-05a)

/** `/app/api/projects/:id/repos/:rid/…`: the project, and one of its repositories. */
export const ProjectRepoParams = z.object({ id: z.uuid(), rid: z.uuid() });
export type ProjectRepoParams = z.infer<typeof ProjectRepoParams>;

/**
 * `PUT /app/api/projects/:id/repos/:rid/deadline` (F-PROJ-09, D13 as amended
 * 2026-10-02): the repository's own deadline, an individual extension, or
 * null to follow the project's again. A date must lie ahead (`422
 * deadline_past`); moving it later on a repository whose deadline was
 * applied reopens that repository alone. The roster's extra time (F-ORG-07)
 * never applies to a project.
 */
export const ProjectRepoDeadline = z.strictObject({ deadlineAt: Instant.nullable() });
export type ProjectRepoDeadline = z.infer<typeof ProjectRepoDeadline>;

/**
 * One repository's deadline and lock, for its staff (the answer of the
 * repository's deadline, lock and unlock): `deadlineAt` its own deadline or
 * null, `effectiveDeadlineAt` the one that applies; `deadlineAppliedAt` the
 * provisional freeze, `frozenAt` the definitive one. `locked` is what GitHub
 * was last made to hold, `archived` when the lock fell back to archiving the
 * repository (a plan without rulesets, shown as degraded); `staffLock` the
 * staff's hand — true locked, false unlocked, null the deadline decides —
 * which a lock or an unlock just asked may not have reached GitHub yet.
 * `degraded` (H8, M3-08a): the lock fell back to archiving, or the
 * repository was provisioned without its protection ruleset.
 */
export const ProjectRepoDeadlineState = z.object({
  id: z.uuid(),
  fullName: z.string().nullable(),
  deadlineAt: z.iso.datetime().nullable(),
  effectiveDeadlineAt: z.iso.datetime(),
  deadlineAppliedAt: z.iso.datetime().nullable(),
  frozenAt: z.iso.datetime().nullable(),
  locked: z.boolean(),
  archived: z.boolean(),
  staffLock: z.boolean().nullable(),
  degraded: z.boolean(),
});
export type ProjectRepoDeadlineState = z.infer<typeof ProjectRepoDeadlineState>;

// ---------------------------------------------------------- the staff's project page (M3-08a)

export const CiStatus = z.enum(CI_STATUSES);
export type CiStatus = z.infer<typeof CiStatus>;
export const GradeRunKind = z.enum(GRADE_RUN_KINDS);
export type GradeRunKind = z.infer<typeof GradeRunKind>;
export const GradeRunParseStatus = z.enum(GRADE_RUN_PARSE_STATUSES);
export type GradeRunParseStatus = z.infer<typeof GradeRunParseStatus>;

/**
 * One counted run of `grading.yml` (F-PROJ-10), for the staff: `points` and
 * `max` as the CI reported them (null without a score, `parseStatus` says
 * why; a `malformed` run keeps the reason in `parseDetail`). `afterDeadline`
 * — received after the repository's effective deadline, never the frozen
 * score; `toVerify` — ingested while the protected files were not restored,
 * or on a head whose protected files were (F-PROJ-08).
 */
export const GradeRunView = z.object({
  id: z.uuid(),
  workflowRunId: z.number().int(),
  runAttempt: z.number().int(),
  kind: GradeRunKind,
  conclusion: z.string(),
  headBranch: z.string(),
  headSha: z.string(),
  points: z.number().nullable(),
  max: z.number().nullable(),
  testsPassed: z.number().int().nullable(),
  testsTotal: z.number().int().nullable(),
  parseStatus: GradeRunParseStatus,
  parseDetail: z.string().nullable(),
  /** The CI printed a negative score, counted 0 (M3-14n): `parseDetail` keeps what it printed. Staff only. */
  clamped: z.boolean(),
  afterDeadline: z.boolean(),
  toVerify: z.boolean(),
  completedAt: z.iso.datetime(),
});
export type GradeRunView = z.infer<typeof GradeRunView>;

/** How many runs {@link GradeRunList} carries at most: the newest. */
export const GRADE_RUN_LIST_LIMIT = 100;

/**
 * `GET /app/api/projects/:id/repos/:rid/runs` (F-PROJ-13): a repository's
 * runs, the newest first ({@link GRADE_RUN_LIST_LIMIT} at most), and which
 * of them fill its three slots — the current score, the frozen one, the
 * final review's — by id (null: the slot is empty). Staff only.
 */
export const GradeRunList = z.object({
  currentGradeRunId: z.uuid().nullable(),
  frozenGradeRunId: z.uuid().nullable(),
  reviewGradeRunId: z.uuid().nullable(),
  runs: z.array(GradeRunView),
});
export type GradeRunList = z.infer<typeof GradeRunList>;

/** A score read as a Swiss grade by the project's scale. */
export const ProjectGradeView = z.object({ grade: z.number() });
export type ProjectGradeView = z.infer<typeof ProjectGradeView>;

/**
 * One of a repository's run slots: the run, its score, and its grade (null
 * without points or maximum). Its parse status and `to_verify` are the run
 * list's; the row's flags sum them up.
 */
export const ProjectSlotScore = z.object({
  runId: z.uuid(),
  points: z.number().nullable(),
  max: z.number().nullable(),
  grade: ProjectGradeView.nullable(),
});
export type ProjectSlotScore = z.infer<typeof ProjectSlotScore>;

/**
 * The final score (F-PROJ-14): the teacher's, else the review's, else the
 * frozen one — the current one while nothing is frozen (`resolveFinalScore`
 * of `@quiz/domain`); `source` names it (I42). A teacher's score carries
 * the maximum it was written with (M3-08b); `max` is null only for an
 * imported teacher score on a repository without a scored run. `toVerify`:
 * the run behind the score is to verify (F-PROJ-08) — the release waits for
 * the teacher's score to settle it; never for a teacher's score. `grade`
 * is null for the CI's share of a project graded by criteria (`ciShareOnly`
 * of `@quiz/domain`, the `current` and `frozen` slots' too): the AI and the
 * teacher grade the rest later. Otherwise it is the grade every view shows:
 * the points' grade through the repository's grade adjustment, if any
 * (`adjustGrade`, ADR-135; the base is the adjustment's `base`).
 */
export const ProjectFinalScore = z.object({
  points: z.number(),
  max: z.number().nullable(),
  source: z.enum(FINAL_SCORE_SOURCES),
  toVerify: z.boolean(),
  grade: ProjectGradeView.nullable(),
});
export type ProjectFinalScore = z.infer<typeof ProjectFinalScore>;

/**
 * A repository's grade adjustment for its staff (ADR-135): its `kind` and
 * `value` (a delta, or the pinned grade), the justification, who wrote it
 * and when (`by` the writer's name, null when the view names nobody), the
 * base grade now (`base`, null while the final score has none: the
 * adjustment then applies to nothing) and `moved` — an absolute pin whose
 * base moved since its write, from the base it was written over to the base
 * of now, which the staff keep (written again) or clear; null otherwise.
 * The adjusted grade itself is the final score's `grade`
 * ({@link ProjectFinalScore}). STAFF ONLY: the student reads the released
 * grade and the comment alone.
 */
export const ProjectGradeAdjustment = z.object({
  kind: z.enum(GRADE_ADJUSTMENT_KINDS),
  value: z.number(),
  comment: z.string(),
  by: z.string().nullable(),
  at: z.iso.datetime(),
  base: z.number().nullable(),
  moved: z.object({ from: z.number(), to: z.number() }).nullable(),
});
export type ProjectGradeAdjustment = z.infer<typeof ProjectGradeAdjustment>;

/**
 * What GitHub says of a repository now (F-PROJ-13), from the live-state
 * cache (one minute, served `stale` up to fifteen): the commit count and
 * the check runs of its head (any commit, the App's included). Null when it
 * could not be read in time, or under GitHub's rate limit: the stored state
 * stands alone.
 */
export const ProjectRepoLive = z.object({
  commitCount: z.number().int(),
  checksPassed: z.number().int().nullable(),
  checksTotal: z.number().int().nullable(),
  stale: z.boolean(),
});
export type ProjectRepoLive = z.infer<typeof ProjectRepoLive>;

/**
 * Commits counted by the student's rule (F-PROJ-04), staff only (ADR-136):
 * `n`, and the same commits by the week of their push's receipt — its
 * Monday (`weekStart`, the server's clock, the school's days), as the
 * drill's weeks —, in order, no empty week. `n` is the sum of `weeks`.
 * `CommitSeries` of `@quiz/domain`, which computes it.
 */
export const ProjectCommitSeries = z.object({
  n: z.number().int().nonnegative(),
  weeks: z.array(z.object({ weekStart: z.iso.date(), n: z.number().int().positive() })),
}) satisfies z.ZodType<CommitSeries>;
export type ProjectCommitSeries = z.infer<typeof ProjectCommitSeries>;

export const ProjectReviewStatus = z.enum(PROJECT_REVIEW_STATUSES);
export type ProjectReviewStatus = z.infer<typeof ProjectReviewStatus>;
export const ProjectReviewReason = z.enum(PROJECT_REVIEW_REASONS);
export type ProjectReviewReason = z.infer<typeof ProjectReviewReason>;

/**
 * Where a repository's final review stands (F-PROJ-11, M3-05b; added by
 * M3-08b), from its `grade_dispatches` row (`trigger = deadline`) and its
 * review slot — `reviewState` of `@quiz/domain`:
 *   - `pending` — not frozen for good yet, or frozen and not yet asked;
 *   - `none` — no review will come: an ungraded project, or a freeze with
 *     no frozen run (`reason: no_frozen_run`);
 *   - `skipped` — frozen but degraded (`reason`: `archived` as its lock, or
 *     `protection_suspended`; re-enabling the protection makes it pending
 *     again);
 *   - `unconfirmed` — claimed, GitHub's acceptance never recorded: never
 *     sent again (a manual re-dispatch is a later option);
 *   - `asked` — accepted by GitHub at `askedAt`, of `sha`;
 *   - `done` — the review slot is filled: `runId`.
 */
export const ProjectRepoReview = z.object({
  status: ProjectReviewStatus,
  reason: ProjectReviewReason.nullable(),
  askedAt: z.iso.datetime().nullable(),
  sha: z.string().nullable(),
  runId: z.uuid().nullable(),
});
export type ProjectRepoReview = z.infer<typeof ProjectRepoReview>;

export const SyncPrState = z.enum(SYNC_PR_STATES);
export type SyncPrState = z.infer<typeof SyncPrState>;
export const SyncOutcome = z.enum(SYNC_OUTCOMES);
export type SyncOutcome = z.infer<typeof SyncOutcome>;

/**
 * Where the source's sync stands on a repository (F-PROJ-12, M3-07): the
 * pull request of its DEFAULT branch — the one the row shows; a project
 * handing out several branches has one per branch — by its number and
 * state (`open`, `merged`, `closed`, as GitHub's `pull_request` events kept
 * it), null when none was ever opened; and what the last sync did to the
 * repository (`outcome`, at `at`), null before the first.
 */
export const ProjectRepoSync = z.object({
  pr: z.object({ number: z.number().int(), state: SyncPrState }).nullable(),
  outcome: SyncOutcome.nullable(),
  at: z.iso.datetime().nullable(),
});
export type ProjectRepoSync = z.infer<typeof ProjectRepoSync>;

/**
 * A repository on the staff's project page: its deadline and lock
 * ({@link ProjectRepoDeadlineState}), its provisioning and invitation, the
 * last STUDENT commit and its CI status (as the webhooks stored them), the
 * student's commit count (`commits`), the live counters, the scores (the teacher's with the maximum it was written
 * with, M3-08b), the final review's state (`review`), the release's
 * snapshot, and the flags. `commits` is the student's own count, as their
 * card shows it, from the push receipts alone (`project/commits.ts` of the
 * API), `unattributed` the part of it no member authored (ADR-136);
 * `live.commitCount` is GitHub's total, only the tooltip's source:
 *   - `protectionSuspended` — "protected files in conflict" (F-PROJ-08);
 *   - `toVerify` — the run of one of its three slots is to verify;
 *   - `multiple` — one of its runs printed several `GRADE` annotations (an
 *     alert: a student's code could print one; F-PROJ-10);
 *   - `malformed` — its latest run's score did not parse: the reason, else
 *     null;
 *   - `clamped` — the run of one of its three slots printed a negative
 *     score, counted 0 (M3-14n);
 *   - `deleted` — gone from GitHub (stored, or GitHub's 404 just now);
 *   - `changedAfterRelease` — the grade (adjusted, ADR-135) or the
 *     adjustment's comment differs from the release's snapshot (only once
 *     the project was released).
 */
export const ProjectRepoView = ProjectRepoDeadlineState.extend({
  /**
   * GitHub's id of the repository (`project_repos.github_repo_id`), null
   * until provisioned: what `staffReviewRefusal` reads beside the row's
   * life (ADR-129 §11). The staff's payload only.
   */
  githubRepoId: z.number().int().positive().nullable(),
  provisionStatus: ProvisionStatus,
  provisionError: z.string().nullable(),
  invitationStatus: InvitationStatus,
  acceptedAt: z.iso.datetime(),
  lastCommit: z.object({ sha: z.string(), at: z.iso.datetime().nullable() }).nullable(),
  ciStatus: CiStatus,
  commits: z.number().int().nonnegative(),
  /**
   * Of `commits`, those no member of the repository authored (ADR-136):
   * pushed before the authors were recorded, by an author GitHub matched to
   * no linked account, or by anyone who is not a member — staff included.
   * `commits` minus the members' `authored`.
   */
  unattributed: ProjectCommitSeries,
  live: ProjectRepoLive.nullable(),
  scores: z.object({
    current: ProjectSlotScore.nullable(),
    frozen: ProjectSlotScore.nullable(),
    review: ProjectSlotScore.nullable(),
    teacher: z
      .object({
        points: z.number(),
        max: z.number().nullable(),
        comment: z.string().nullable(),
        gradedAt: z.iso.datetime().nullable(),
      })
      .nullable(),
    final: ProjectFinalScore.nullable(),
    /** The repository's grade adjustment (ADR-135), null without one. */
    adjustment: ProjectGradeAdjustment.nullable(),
    /**
     * The maximum a teacher's score is held to (M3-12b): the scored run's —
     * the one the final score would come from without the teacher —, or
     * null when there is none (pass / fail only, malformed, several
     * annotations, or a run to verify): the teacher then gives their own
     * with the points (`ScoreOverride.max`, else `422 score_max_required`).
     */
    scoreMax: z.number().nullable(),
  }),
  review: ProjectRepoReview,
  sync: ProjectRepoSync,
  released: z.object({ points: z.number().nullable(), max: z.number().nullable() }).nullable(),
  flags: z.object({
    protectionSuspended: z.boolean(),
    toVerify: z.boolean(),
    multiple: z.boolean(),
    malformed: z.string().nullable(),
    clamped: z.boolean(),
    deleted: z.boolean(),
    changedAfterRelease: z.boolean(),
  }),
  /**
   * *Access to revoke* (F-PROJ-13, ADR-070 §4; M3-15b-2): an account
   * recorded on this group repository is not revoked although the copy no
   * longer wants it — a departure the `group.sync` job has not revoked yet,
   * one GitHub refused (retried by the job), or an invitation GitHub would
   * not take back.
   */
  accessToRevoke: z.boolean(),
  /** The online workspace's last collection at a deadline (ADR-130 §7); null when none was ordered. */
  collection: ProjectRepoCollection.nullable(),
  /**
   * An `online_seb` repository frozen for good that holds no work of its
   * student (ADR-145 §7, `nothingToOpen` of `@quiz/domain`): the opening
   * of the repositories leaves it closed. False in any other mode.
   */
  nothingToOpen: z.boolean(),
});
export type ProjectRepoView = z.infer<typeof ProjectRepoView>;

/**
 * A student of the project page: their roster line (`enrollmentId` null for
 * a repository whose student has left the roster since), whether the seat
 * is claimed, and the GitHub account they linked.
 */
export const ProjectStudent = z.object({
  enrollmentId: z.uuid().nullable(),
  userId: z.uuid().nullable(),
  nom: z.string(),
  prenom: z.string(),
  email: z.string(),
  claimed: z.boolean(),
  githubLogin: z.string().nullable(),
});
export type ProjectStudent = z.infer<typeof ProjectStudent>;

/**
 * The copy group a row belongs to in a group project (ADR-070 §4; M3-16b):
 * the project's own group (`project_groups`), its name, and whether it
 * stopped following the set (its deadline, or its repository's, applied).
 */
export const ProjectDetailGroup = z.object({ id: z.uuid(), name: z.string(), stopped: z.boolean() });
export type ProjectDetailGroup = z.infer<typeof ProjectDetailGroup>;

/**
 * One row of the project page: a student and their repository, null when
 * they have not accepted. In a group project, `group` is the copy group the
 * student is in — every member of a group reads its repository, so the
 * page draws one row per group from them —, null for a student in no group
 * of the copy (or holding an individual repository of heig-classroom's lot
 * 1, which is theirs). A group repository no roster student reads any more
 * (its members left the roster, or R1's group kept with no member) is a row
 * of its creator's account (`enrollmentId` null) carrying its group.
 */
export const ProjectDetailRow = z.object({
  student: ProjectStudent,
  repo: ProjectRepoView.nullable(),
  group: ProjectDetailGroup.nullable(),
  /**
   * The student's own access to `repo` on GitHub (their latest live grant,
   * ADR-070's amendment of 2026-11-19), a group's member's or a student's
   * own alike. Null without a repository, for one nobody is invited on
   * (`invitationStatus` none), or for one no roster line reads any more.
   */
  access: RepoAccessState.nullable(),
  /**
   * The commits of `repo.commits` this student authored (ADR-136): those
   * whose author GitHub named as their linked GitHub account, by week. Null
   * without a repository, and for a repository no roster line reads any
   * more, whose account is no member.
   */
  authored: ProjectCommitSeries.nullable(),
  /**
   * A teacher's TEST repository (ADR-077): a staff seat accepted the
   * project. Shown badged, counted nowhere, never graded nor released.
   */
  staff: z.boolean(),
});
export type ProjectDetailRow = z.infer<typeof ProjectDetailRow>;

export const ProjectPrimaryAction = z.enum(PROJECT_PRIMARY_ACTIONS);
export type ProjectPrimaryAction = z.infer<typeof ProjectPrimaryAction>;

/**
 * The source's sync, for the staff (F-PROJ-12, M3-07). `ahead`: the source
 * holds commits on a handed-out branch that the distribution repository
 * lacks — since `pushedAt` (the server's receipt of the push), `commits` of
 * them when the handed-out sha is known (null for a project built before
 * it was recorded, or when GitHub could not count them) — null when the
 * source and the distribution agree, and on a project that cannot sync
 * (archived, its distribution not built): the page offers Sync on `ahead`
 * alone. `inProgress`: a sync holds the
 * project's lease (the page refetches shortly). `syncedAt`: the last pass
 * that finished. `last`: what that pass, and the retries since, did to each
 * repository — the counts of the repositories' last outcomes
 * ({@link ProjectRepoSync}) — null before any sync reached a repository.
 */
export const ProjectSyncState = z.object({
  ahead: z.object({ pushedAt: z.iso.datetime(), commits: z.number().int().nullable() }).nullable(),
  inProgress: z.boolean(),
  syncedAt: z.iso.datetime().nullable(),
  last: z.object({
    opened: z.number().int(),
    updated: z.number().int(),
    upToDate: z.number().int(),
    failed: z.number().int(),
    skipped: z.number().int(),
  }).nullable(),
  /** The teacher's message of the latest sync, as the students read it (ADR-132 §10); null without one. */
  message: SyncMessage.nullable(),
  /**
   * Graded by a schema-3 snapshot (ADR-132 §10): the frozen repositories
   * whose latest final pass or Regrade read an earlier distribution commit
   * than the snapshot's — graded before the latest update; 0 otherwise.
   */
  gradedBefore: z.number().int(),
});
export type ProjectSyncState = z.infer<typeof ProjectSyncState>;

/**
 * `POST /app/api/projects/:id/sync`'s optional body (ADR-132 §10): the
 * teacher's message to the students ({@link MessageText}). One per sync: a
 * different text replaces the previous, and an empty or absent one clears
 * it; ignored on a project its students cannot read yet (a draft).
 */
export const ProjectSyncRequest = z.strictObject({ message: MessageText.optional() });
export type ProjectSyncRequest = z.infer<typeof ProjectSyncRequest>;

/**
 * `GET /app/api/projects/:id/sync/preview` (ADR-132 §10): per handed-out
 * branch, what the next sync would add, modify and delete in the
 * distribution — the sync's own transform, stopped before its commit; under
 * `whole`, the distribution's head against the source's. Each path marked
 * protected; the protected first, at most `SYNC_PREVIEW_PATHS_MAX` per
 * branch, `more` counting the rest. Nothing to send: every branch empty.
 * `protectedGraded`: the project is graded by a schema-3 snapshot, so its
 * protected paths and `criteria.yml` are graded in the distribution's
 * version at the next correction, merged or not (ADR-132 §2).
 * Refused as the sync is (`409 project_archived`, `distribution_missing`,
 * `app_not_installed`, `sync_in_progress`, `source_rewritten`,
 * `502 sync_failed`); it writes nothing.
 */
export const ProjectSyncPreview = z.object({
  protectedGraded: z.boolean(),
  branches: z.array(
    z.object({
      branch: z.string(),
      paths: z.array(z.object({ path: z.string(), change: z.enum(SYNC_CHANGES), protected: z.boolean() })),
      more: z.number().int(),
    }),
  ),
});
export type ProjectSyncPreview = z.infer<typeof ProjectSyncPreview>;

/**
 * `POST /app/api/projects/:id/sync` (F-PROJ-12): the distribution
 * repository was updated in the request, and the pass over the repositories
 * (the `sync/<branch>` refs, the pull requests) is queued — 202. Refused
 * `409 project_archived`, `409 sync_in_progress`, `409 distribution_missing`,
 * `409 source_rewritten`, `502 sync_failed`; never refused for a source that
 * is not ahead (a retry after a failed pass).
 */
export const ProjectSyncAccepted = z.object({ requestedAt: z.iso.datetime() });
export type ProjectSyncAccepted = z.infer<typeof ProjectSyncAccepted>;

/**
 * `GET /app/api/projects/:id` (F-PROJ-13): the project for its staff
 * ({@link ProjectSummary}) and its page — STAFF ONLY, never reused nor
 * filtered for a student (N-SEC-20: the student's projection is M3-09's).
 * `counts`: the live repositories (provisioned, not deleted, the project not
 * archived) and how many of them are definitively frozen — the two figures
 * the release reads. The page's other figures (students, accepted, groups,
 * rows to verify, alerts) are counted by the browser from `rows`
 * (`projectTally`, `apps/web`).
 * `primaryAction` is the server's (`projectPrimaryAction`, `@quiz/domain`).
 * `phase` is the header badge's word, the same as the list's
 * ({@link ProjectPhase}, from the same counts as `primaryAction`).
 * `liveStale`: some live state was served stale, or not read in time —
 * refetch shortly. `sync`: the source's sync ({@link ProjectSyncState}).
 * Rows: the roster by name, then the repositories whose student left it.
 * `groupsDrifted` (F-PROJ-13, ADR-070 §4; M3-15b-2b): a published group
 * project's copy differs from its set where the follow stopped — *Resync
 * with the set* would change something —, whether the project still allows
 * it or not (released, archived). `groupSyncPending` (product owner R2;
 * M3-16b): a confirmed resync is not fully applied by the `group.sync` job
 * yet — the release answers `409 group_sync_pending` meanwhile.
 */
/** Why the course owner may not open the repositories now (ADR-145 §1, `reposOpeningRefusal` of `@quiz/domain`): 409, `owner_required` aside. */
export const ReposOpeningRefusal = z.enum(REPOS_OPENING_REFUSALS);
export type ReposOpeningRefusal = z.infer<typeof ReposOpeningRefusal>;
export { REPOS_OPENING_REFUSALS };

/**
 * The opening of an `online_seb` project's repositories to its students,
 * read-only (ADR-145), for the staff (`POST
 * /app/api/projects/:id/repos/open` and `…/repos/close` answer 204). `openedAt`: since
 * when they are open (the server's clock), null while closed. `openable`:
 * the student repositories the opening reaches (frozen for good, holding
 * their student's work); `nothingToOpen`: those frozen with none, left
 * closed. `sameSource`: the names of the course's other projects, not
 * archived, built on the same source repository and not locked yet — a
 * sitting still to come, which the opening would hand the subject — for
 * the confirmation to name.
 */
export const ProjectReposAccess = z.object({
  openedAt: z.iso.datetime().nullable(),
  openable: z.number().int().nonnegative(),
  nothingToOpen: z.number().int().nonnegative(),
  sameSource: z.array(z.string()),
});
export type ProjectReposAccess = z.infer<typeof ProjectReposAccess>;

export const ProjectDetail = ProjectSummary.extend({
  phase: ProjectPhase,
  releasedAt: z.iso.datetime().nullable(),
  groupsDrifted: z.boolean(),
  groupSyncPending: z.boolean(),
  primaryAction: ProjectPrimaryAction,
  sync: ProjectSyncState,
  counts: z.object({
    live: z.number().int(),
    frozen: z.number().int(),
  }),
  liveStale: z.boolean(),
  rows: z.array(ProjectDetailRow),
  /** The opening of the repositories (ADR-145): an `online_seb` project's; null in any other mode. */
  reposAccess: ProjectReposAccess.nullable(),
});
export type ProjectDetail = z.infer<typeof ProjectDetail>;
// ---------------------------------------------------------- review checkpoints (M3-05b)

/**
 * A checkpoint's name: the tag of `criteria.yml`'s `milestone:` entries and
 * the argument of `score grade --milestone` (a wire name, I16), so shell-
 * and YAML-friendly. The web app derives it from free text (`checkpointTag`).
 */
export const CheckpointName = z
  .string()
  .regex(
    new RegExp(`^[a-z0-9][a-z0-9_-]{0,${CHECKPOINT_NAME_MAX - 1}}$`),
    `lowercase letters, digits, - and _ (at most ${CHECKPOINT_NAME_MAX})`,
  );

/**
 * `POST /app/api/projects/:id/checkpoints` (F-PROJ-11): a name and EITHER an
 * absolute date OR an offset of −365…−1 days from the project's deadline
 * (J−n, calendar days in Europe/Zurich, `checkpointDueAt`; re-resolved when
 * the deadline moves). The resolved date must lie ahead (`422 due_past`) and
 * before the project's deadline (`422 due_after_deadline`).
 */
export const ReviewCheckpointCreate = z
  .strictObject({
    name: CheckpointName,
    dueAt: Instant.optional(),
    offsetDays: z.number().int().min(-365).max(-1).optional(),
  })
  .refine((b) => (b.dueAt === undefined) !== (b.offsetDays === undefined), {
    message: "Give either a date or an offset, not both",
    path: ["dueAt"],
  });
export type ReviewCheckpointCreate = z.infer<typeof ReviewCheckpointCreate>;

/**
 * One review checkpoint, for its staff: `dueAt` its date as resolved,
 * `offsetDays` the J−n it was authored as (null: an absolute date),
 * `dispatchedAt` once its `grade-milestone` dispatch reached every
 * repository it was due to. A checkpoint not dispatched whose date is no
 * longer before the project's deadline (the deadline moved earlier) never
 * fires: it is void, and may be deleted.
 */
export const ReviewCheckpoint = z.object({
  id: z.uuid(),
  name: CheckpointName,
  dueAt: z.iso.datetime(),
  offsetDays: z.number().int().nullable(),
  dispatchedAt: z.iso.datetime().nullable(),
});
export type ReviewCheckpoint = z.infer<typeof ReviewCheckpoint>;

/** `DELETE /app/api/projects/:id/checkpoints/:cid`: the project, and one of its checkpoints. */
export const ProjectCheckpointParams = z.object({ id: z.uuid(), cid: z.uuid() });
export type ProjectCheckpointParams = z.infer<typeof ProjectCheckpointParams>;

/**
 * The refusals of the checkpoints' routes, `{ error, message }` (statuses in
 * the API's `modules/project/errors.ts`): `due_past` and `due_after_deadline`
 * (422) — the resolved date at or before now, or at or after the project's
 * deadline; `duplicate_checkpoint` (409) — the name is taken on the project;
 * `checkpoint_dispatched` (409) — a deletion once a dispatch of it was
 * claimed for any repository (the ledger keeps what was asked of GitHub; a
 * milestone's pass, which locks rows, is claimed there too, ADR-106 §5). On
 * a project graded by criteria,
 * a creation whose name tags no criterion is the lifecycle's
 * `checkpoint_untagged` (409).
 */
export const PROJECT_CHECKPOINT_REFUSALS = ["due_past", "due_after_deadline", "duplicate_checkpoint", "checkpoint_dispatched"] as const;
export const ProjectCheckpointErrorCode = z.enum(PROJECT_CHECKPOINT_REFUSALS);
export type ProjectCheckpointErrorCode = z.infer<typeof ProjectCheckpointErrorCode>;

// ---------------------------------------------------------- the staff's writes (M3-08b)

/**
 * `PATCH /app/api/projects/:id/repos/:rid/score` (F-PROJ-14): the
 * teacher's score, after the repository's definitive freeze (`409
 * not_frozen`) on a graded project (`409 grading_none`). `points` 0…1000,
 * or null to clear the score (the maximum and the comment with it). `max`
 * (product owner, 2026-10-02): required when the repository has no scored
 * run (`422 score_max_required`) and then the score's own; otherwise the
 * scored run's maximum applies and a `max` given must equal it (`422
 * score_max_mismatch`); `points` never exceed it (`422 score_above_max`).
 * Answers {@link ProjectRepoScores}. The course's owner or an assistant
 * before the project's release, its owner alone after it (`403
 * owner_required`, ADR-068 as amended by ADR-135).
 */
export const ScoreOverride = z.strictObject({
  points: z.number().min(0).max(1000).nullable(),
  max: z.number().positive().optional(),
  comment: z.string().max(2000).optional(),
});
export type ScoreOverride = z.infer<typeof ScoreOverride>;

/**
 * `PUT /app/api/projects/:id/repos/:rid/grade-adjustment` (ADR-135): the
 * repository's grade adjustment, set or replaced — `relative` a delta, a
 * multiple of 0.1 within ±5 and never 0; `absolute` a grade 1 … 6 at the
 * tenth (`validGradeAdjustment`, a 400 otherwise) — with its justification,
 * required. On a graded project (`409 grading_none`), a repository frozen
 * for good (`409 not_frozen`) whose final score has a grade (`409
 * no_grade`). Written again, an absolute pin takes the base of now. The
 * course's owner or an assistant before the release, its owner alone after
 * it (`403 owner_required`). `DELETE` on the same path clears it. Both
 * answer {@link ProjectRepoScores}.
 */
export const GradeAdjustmentWrite = z
  .strictObject({
    kind: z.enum(GRADE_ADJUSTMENT_KINDS),
    value: z.number(),
    comment: z.string().trim().min(1).max(GRADE_ADJUSTMENT_COMMENT_MAX),
  })
  .refine(validGradeAdjustment, { message: "A multiple of 0.1: a delta within ±5 and not 0, or a grade within 1 and 6", path: ["value"] });
export type GradeAdjustmentWrite = z.infer<typeof GradeAdjustmentWrite>;

/**
 * The repository's scores as they stand after a write ({@link ScoreOverride},
 * {@link GradeAdjustmentWrite}):
 * the `scores`, `released` and `flags.changedAfterRelease` of its
 * {@link ProjectRepoView}, so the row can be patched in place.
 */
export const ProjectRepoScores = z.object({
  scores: ProjectRepoView.shape.scores,
  released: ProjectRepoView.shape.released,
  changedAfterRelease: z.boolean(),
});
export type ProjectRepoScores = z.infer<typeof ProjectRepoScores>;

/**
 * `POST /app/api/projects/:id/groups/resync` (ADR-070 §4, §6; M3-15b-2b):
 * the copy brought back in step with its set, every stop lifted — a frozen
 * group's members included. The whole difference is named first: `409
 * needs_confirmation` with its consequences (`GroupConsequences`, every
 * frozen repository and every arrival without a repository once Accept is
 * closed named) and their digest, applied once `confirm` sends it back.
 * What touches no repository is applied at once; the rest is the
 * `group.sync` job's, the release refused meanwhile (`409
 * group_sync_pending`). The copy stays stopped: a set's write after it is
 * a drift again. 204, also when there is nothing to resync (a draft).
 */
export const ProjectGroupResync = z.strictObject({ confirm: GroupConfirm.optional() });
export type ProjectGroupResync = z.infer<typeof ProjectGroupResync>;

/**
 * `POST /app/api/projects/:id/release` (F-PROJ-14, D05): the final scores
 * made the students' and the gradebook's, once every live repository is
 * frozen for good (`409 not_frozen`) and no final score is left to verify
 * (`409 to_verify`, `repos` the repository ids; `409 grading_none`). Writes each
 * repository's snapshot (`released` of its row); a release again rewrites
 * it, which clears `changedAfterRelease`. `first`: the project had never
 * been released (the one release the students are notified of, M3-09);
 * `repos` the snapshots written, `scored` those with a final score.
 */
export const ProjectReleaseResult = z.object({
  releasedAt: z.iso.datetime(),
  first: z.boolean(),
  repos: z.number().int(),
  scored: z.number().int(),
});
export type ProjectReleaseResult = z.infer<typeof ProjectReleaseResult>;

/**
 * `POST /app/api/projects/:id/repos/:rid/protection` (F-PROJ-08): the
 * protected files restored again on a repository marked "protected files
 * in conflict"; only restores after it count toward the cap, the runs
 * flagged meanwhile stay to verify, nothing is restored at once. Idempotent
 * on a repository not suspended (`reenabledAt` then the last re-enable, or
 * null). `409 repo_unavailable` for a repository not provisioned, deleted,
 * or of an archived project.
 */
export const ProjectRepoProtection = z.object({ reenabledAt: z.iso.datetime().nullable() });
export type ProjectRepoProtection = z.infer<typeof ProjectRepoProtection>;

/**
 * `POST /app/api/projects/:id/repos/:rid/invite` (F-PROJ-07): the staff
 * resend a PENDING invitation, or a group's to its members still out
 * (`409 invitation_not_pending`; `409
 * repo_unavailable` for a repository not provisioned or deleted), at most
 * once a minute per repository (`429 resend_too_soon`), with the `push`
 * permission (N-SEC-21). `invitationStatus` as GitHub answered: `accepted`
 * when the student already is a collaborator.
 */
export const ProjectInvitationResent = z.object({
  invitationStatus: InvitationStatus,
  resentAt: z.iso.datetime(),
});
export type ProjectInvitationResent = z.infer<typeof ProjectInvitationResent>;

/**
 * `POST /app/api/projects/:id/distribution/access`: the caller's own `pull`
 * on the distribution repository, on demand (ADR-062, amendment of
 * 2026-10-26). `pending`: accept the invitation on GitHub
 * (`invitationsUrl`); `accepted`: the caller already has access.
 */
export const ProjectDistributionAccess = z.object({
  status: SentInvitation,
  invitationsUrl: z.url(),
});
export type ProjectDistributionAccess = z.infer<typeof ProjectDistributionAccess>;

/**
 * Its refusals, `{ error, message }`: `staff_seat_required` (403) — the
 * caller reaches the project through Super Powers, not a staff seat;
 * `distribution_missing` (409) — not built yet; `github_not_linked` (409) —
 * link a GitHub account in Settings first (F-GH-05); `github_account_stale`
 * (409) — the linked account is gone: relink; `app_not_installed` (409);
 * `invite_refused` (422) — GitHub refused the invitation (an organization
 * forbidding outside collaborators); `invite_failed` (502) — GitHub did not
 * answer: try again.
 */
export const PROJECT_DISTRIBUTION_ACCESS_REFUSALS = [
  "staff_seat_required",
  "distribution_missing",
  "github_not_linked",
  "github_account_stale",
  "app_not_installed",
  "invite_refused",
  "invite_failed",
] as const;
export const ProjectDistributionAccessErrorCode = z.enum(PROJECT_DISTRIBUTION_ACCESS_REFUSALS);
export type ProjectDistributionAccessErrorCode = z.infer<typeof ProjectDistributionAccessErrorCode>;

/**
 * The `409 unassigned_students` body of `POST /app/api/projects/:id/publish`
 * (ADR-048): the claimed students of the classroom in no group of the
 * project, by name; empty when the group project has no group at all.
 * Consumed by the project page (M3-12a), which words it.
 */
export const ProjectUnassigned = z.object({
  error: z.literal("unassigned_students"),
  message: z.string(),
  students: z.array(z.object({ enrollmentId: z.uuid(), nom: z.string(), prenom: z.string() })),
});
export type ProjectUnassigned = z.infer<typeof ProjectUnassigned>;

/**
 * The `409` bodies of `POST /app/api/projects/:id/release` that carry
 * data (M3-08b `grades.ts`; worded by the project page, M3-12c):
 * `not_frozen` with the page's counts — the live repositories and how many
 * of them are frozen for good —, `to_verify` with the ids of the live
 * repositories whose final score rests on a run to verify.
 */
export const ProjectReleaseRefusal = z.discriminatedUnion("error", [
  z.object({ error: z.literal("not_frozen"), message: z.string(), live: z.number().int(), frozen: z.number().int() }),
  z.object({ error: z.literal("to_verify"), message: z.string(), repos: z.array(z.uuid()) }),
  // ADR-106 §8: a project graded by criteria, while a live repository is not validated.
  z.object({ error: z.literal("not_validated"), message: z.string(), repos: z.array(z.uuid()) }),
]);
export type ProjectReleaseRefusal = z.infer<typeof ProjectReleaseRefusal>;

// ---------------------------------------------------------- the student's project (M3-09a)

/** The run a student's score comes from: the evaluated commit, its run on GitHub, when it finished. */
export const StudentProjectRun = z.object({
  sha: z.string(),
  url: z.url(),
  conclusion: z.string(),
  completedAt: z.iso.datetime(),
});
export type StudentProjectRun = z.infer<typeof StudentProjectRun>;

/**
 * The score a student reads before the release, INDICATIVE until then
 * (N-SEC-21): the current CI score, or the frozen one (`frozen`) once their
 * deadline is applied — provisional or definitive alike. Graded by the
 * project's scale, except on a project graded by criteria, where it is only
 * the CI's share and has no grade (`ciShareOnly` of `@quiz/domain`). Never
 * the review's nor the teacher's (F-PROJ-15).
 */
export const StudentProjectScore = z.object({
  points: z.number(),
  max: z.number().nullable(),
  grade: ProjectGradeView.nullable(),
  frozen: z.boolean(),
});
export type StudentProjectScore = z.infer<typeof StudentProjectScore>;

/**
 * The state of a student's work on their repository (M3-14i), as the
 * project's student view reads it (F-PROJ-15, N-SEC-20): the commit it
 * stands on and its CI status ({@link StudentProjectRepo}), the number of
 * commits pushed to the repository by no bot by their effective deadline
 * (`studentCommitCount` of `@quiz/domain`, from the server's push
 * receipts: never the App's nor a workflow's commits, never a push after
 * the deadline), and the indicative score.
 */
export const StudentProjectWork = z.object({
  lastCommit: z.object({ sha: z.string(), at: z.iso.datetime().nullable() }).nullable(),
  commits: z.number().int().nonnegative(),
  ciStatus: CiStatus,
  score: StudentProjectScore.nullable(),
  /**
   * The platform collected the online workspace into the repository at its
   * current effective deadline (ADR-130 §7, the deadline the view already
   * carries). Only that fact: nothing of a failed or skipped collection,
   * nothing of how it went, nothing of an earlier deadline's.
   */
  collected: z.boolean(),
});
export type StudentProjectWork = z.infer<typeof StudentProjectWork>;

/**
 * The student's own repository (F-PROJ-15): its name and URL, their
 * OWN invitation (F-PROJ-07) — on a group's repository their own grant,
 * never the group's (an expired one is `pending`: theirs to resend; none
 * recorded is null), never a teammate's (ADR-070's amendment of
 * 2026-11-19) — null when nobody is invited, an `online_seb`
 * project's (ADR-047 §2) until the course owner opens its repositories, and
 * again once closed (ADR-145) —, whether GitHub lost it (`deleted`) or holds it
 * locked, its {@link StudentProjectWork}, and the run their score comes
 * from. Before the deadline, `lastCommit` and
 * `ciStatus` are the last push of theirs and its checks as the webhooks
 * stored them; once their deadline is applied (or passed), they are the
 * SELECTED run's commit and its conclusion read as pass or fail — `success`
 * is `pass`, every other conclusion (a failure, a cancellation, a skip) is
 * `fail` — never a push or a run after the deadline (N-SEC-20), or null and
 * `none` without a selected run (`studentCiReading` of `@quiz/domain`).
 * `score` is null
 * under grading `none`, without a parsed run, and after the deadline when
 * no run in time scored; `run` is null when no run is selected.
 */
export const StudentProjectRepo = StudentProjectWork.extend({
  fullName: z.string(),
  url: z.url(),
  invitation: SentInvitation.nullable(),
  deleted: z.boolean(),
  locked: z.boolean(),
  /** A group's repository (ADR-048), as the staff's grading entry says it: its contestations are the group's (ADR-139 §13). */
  group: z.boolean(),
  run: StudentProjectRun.nullable(),
});
export type StudentProjectRepo = z.infer<typeof StudentProjectRepo>;

/**
 * A published project on the student's Activities — the home and the
 * classroom page (F-PROJ-04, F-ORG-14; the `project` member of
 * `StudentActivityCard`; merge task M3-09a). The student payload: never a
 * draft nor an archived project, never the source or distribution
 * repository, nothing of another student (N-SEC-20). `status`: to accept
 * (or not yet open, which `startAt` tells), in progress once the repository
 * exists, locked after the student's deadline — `deadline_passed` instead
 * under the `commit` strategy while GitHub does not hold the repository
 * locked (#958) —, released once the scores
 * are out. `deadlineAt` is the student's EFFECTIVE deadline: their own
 * extension, else the project's. `githubLinked`, `repoUrl` and
 * `invitation` are the four states of the row's button
 * (`docs/merge/05-web.md` §5.3, drawn by M3-13): not linked, linked
 * without a repository, invitation pending, ready — `repoFullName` and
 * `repoUrl` name the student's own repository once it exists and is not
 * deleted, `invitation` their OWN invitation on it (F-PROJ-07), as the
 * view's repository carries it. The scores are
 * the project's student view's ({@link StudentProject}); the card carries
 * their `work` (M3-14i, heig-classroom's row): the commit it stands on, the
 * number of their commits, the CI status and the indicative score, read as
 * the view reads them — the score never once the scores are released, when
 * the view's final score replaces the indicative one.
 */
export const StudentProjectCard = z.object({
  kind: z.literal("project"),
  id: z.uuid(),
  title: z.string(),
  classroomId: z.uuid(),
  classroomName: z.string(),
  courseCode: z.string(),
  startAt: z.iso.datetime(),
  deadlineAt: z.iso.datetime(),
  status: StudentProjectStatus,
  invitation: SentInvitation.nullable(),
  githubLinked: z.boolean(),
  repoFullName: z.string().nullable(),
  repoUrl: z.url().nullable(),
  /** The state of their work while the repository is live (M3-14i); null otherwise. */
  work: StudentProjectWork.nullable(),
  /**
   * The online workspace (ADR-047, M6-06): the mode and its device level
   * when the project runs in the portal and the feature is on; null
   * otherwise. The card and the page read the same rule.
   */
  workspace: StudentProjectWorkspace.nullable(),
});
export type StudentProjectCard = z.infer<typeof StudentProjectCard>;

/** Why a criterion's row is a 0-point proposal (`CRITERION_REASONS` of `@quiz/domain`): staff only. */
export const CriterionReason = z.enum(CRITERION_REASONS);
export type CriterionReason = z.infer<typeof CriterionReason>;

/**
 * One line of a repository's criteria table (`criteriaTable` of
 * `@quiz/domain`, ADR-106 §6), the staff's audience (the student's is
 * {@link StudentCriteriaRow}): `rationale` is plain text, shown escaped,
 * never rendered as markup.
 */
export const CriteriaTableRow = z.object({
  criterionId: z.string(),
  section: z.string(),
  description: z.string(),
  max: z.number(),
  bonus: z.number().optional(),
  points: z.number().nullable(),
  state: z.enum(CRITERIA_TABLE_STATES),
  /** Locked by a milestone pass (ADR-106 §5): the final pass and a Regrade leave it alone. */
  locked: z.boolean(),
  source: z.enum(GRADING_SOURCES).optional(),
  rationale: z.string().optional(),
  reason: CriterionReason.optional(),
  /**
   * The row was set by a CI pass whose stored results answer it (ADR-119
   * §8): its log is read on demand ({@link CriterionCiLog}); the fraction is
   * the rationale (choice h). Staff only, never in the student's row.
   */
  ciLog: z.literal(true).optional(),
});
export type CriteriaTableRow = z.infer<typeof CriteriaTableRow>;

/**
 * One line of the student's criteria table (ADR-106 §9, N-SEC-20): the
 * `student` audience of `criteriaTable` — criterion, expected (its
 * description), max, obtained (null until a pass or a teacher graded it,
 * and for a failed pass), `indicative` until validated and released, the
 * milestone's lock; the rationale only after the repository's definitive
 * freeze, plain text. Never a row's source, its reason nor its CI log.
 */
export const StudentCriteriaRow = CriteriaTableRow.omit({ source: true, reason: true, ciLog: true }).extend({
  /**
   * ADR-139 §13: the repository may contest this criterion now — the
   * domain's rule (`unitRefusal`) and the window on the server's clock: an
   * offer, which the filing decides again on the database's.
   */
  contestable: z.boolean(),
});
export type StudentCriteriaRow = z.infer<typeof StudentCriteriaRow>;

/**
 * A criterion's contestation as the repository's members read it (ADR-139
 * §13): Lot 1's fields, and the criterion as it read at the filing — its
 * description, its points then, its maximum (negative for a penalty, 0 for
 * a bonus criterion) and its bonus — so it still reads when a reload took
 * the criterion out of the snapshot.
 */
export const ProjectStudentContestation = StudentContestation.extend({
  criterionId: z.string(),
  criterionDescription: z.string(),
  pointsAtFiling: z.number(),
  maxAtFiling: z.number(),
  bonusAtFiling: z.number().nullable(),
});
export type ProjectStudentContestation = z.infer<typeof ProjectStudentContestation>;

/**
 * What the release gave the student (F-PROJ-14): the final score's
 * snapshot, its grade, and the teacher's comment AS THE RELEASE WROTE IT
 * (`released_comment`: a comment written since waits for the next
 * release, like the score it may describe). `points` null when the
 * release found no score for them. `grade` is the ADJUSTED grade and
 * `adjustmentComment` the adjustment's justification as the release wrote
 * it (ADR-135), null without one: never the adjustment's kind, value nor
 * base (a display choice, not a secret: the points and the public scale
 * make the delta deducible).
 */
export const StudentProjectRelease = z.object({
  at: z.iso.datetime(),
  points: z.number().nullable(),
  max: z.number().nullable(),
  grade: ProjectGradeView.nullable(),
  comment: z.string().nullable(),
  adjustmentComment: z.string().nullable(),
});
export type StudentProjectRelease = z.infer<typeof StudentProjectRelease>;

/**
 * `GET /app/api/student/projects/:id` (F-PROJ-15, N-SEC-20): the ONE exit of
 * a project towards a student, loaded through the classroom's student
 * branch (`studentProjectView`, `guards.ts`): the card's facts, the
 * project's grading mode, the caller's own repository (null until they
 * accept — a teacher's staff seat holds its own test repository, ADR-077;
 * a teacher with no seat holds none), and the release once it happened. Never the source nor
 * the distribution repository, another student's anything, a run after the
 * deadline, the review or the teacher's score before the release, nor the
 * staff's flags.
 */
export const StudentProject = StudentProjectCard.omit({ invitation: true, repoFullName: true, repoUrl: true, work: true }).extend({
  /** The caller's own seat; null for a teacher in the student view who holds none (read-only, ADR-077). */
  seat: ProjectSeatKind.nullable(),
  gradingMode: ProjectGradingMode,
  repo: StudentProjectRepo.nullable(),
  release: StudentProjectRelease.nullable(),
  /**
   * The criteria table of their own repository (ADR-106 §9): null unless the
   * project is graded by `criteria` and they hold a repository; final once
   * every row is `validated` (validated and released).
   */
  criteria: z.array(StudentCriteriaRow).nullable(),
  /**
   * "Update from your teacher" (ADR-132 §10): the latest sync's message, to
   * every student of the project, its repository synced or skipped; null
   * without one. Nothing else of the sync: no source, no count.
   */
  projectUpdate: SyncMessage.nullable(),
  /**
   * ADR-139 §13: the contestation window's closing instant — null without
   * one (another mode, not released, or no window chosen) — and the
   * contestations of the caller's OWN repository, the group's on a group
   * repository: what any member filed, every member reads (never who filed
   * it). Nothing of another repository's.
   */
  contestationClosesAt: z.iso.datetime().nullable(),
  contestations: z.array(ProjectStudentContestation),
  serverNow: z.iso.datetime(),
});
export type StudentProject = z.infer<typeof StudentProject>;

// ---------------------------------------------------------- the criteria snapshot (ADR-106 §2)

/**
 * What reading `criteria.yml` from GitHub can meet besides the parser's
 * refusals: no such branch, no such file, a file too large — and, at the
 * switch, a build or test command that needs the network, its path the
 * setting's name (ADR-106 §1: the evidence run has none).
 */
export const CRITERIA_READ_ERROR_CODES = ["branch_missing", "missing_file", "too_large", "command_needs_network"] as const;

/** Every refusal of a criteria file: a closed list, worded by the web in each language (invariant 1). */
export const CriteriaErrorCode = z.enum([...CRITERIA_PARSE_ERROR_CODES, ...CRITERIA_READ_ERROR_CODES]);
export type CriteriaErrorCode = z.infer<typeof CriteriaErrorCode>;

/** One refusal: where (`criteria/rapport/reponses/max_points`, or the file), its code, the values its wording names. */
export const CriteriaError = z.object({
  path: z.string(),
  code: CriteriaErrorCode,
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});
export type CriteriaError = z.infer<typeof CriteriaError>;

/** The body of `409 criteria_invalid`, and of a creation's `422 source_criteria_invalid`. */
export const CriteriaInvalid = z.object({
  error: z.enum(["criteria_invalid", "source_criteria_invalid"]),
  message: z.string(),
  errors: z.array(CriteriaError),
});
export type CriteriaInvalid = z.infer<typeof CriteriaInvalid>;

/** The body of `422 schema_version_fixed`: the snapshot's schema version, the one a reload must parse at. */
export const SchemaVersionFixed = z.object({
  error: z.literal("schema_version_fixed"),
  message: z.string(),
  expected: z.union([z.literal(2), z.literal(3)]),
});
export type SchemaVersionFixed = z.infer<typeof SchemaVersionFixed>;

/** Who proposes a criterion's points (`classifyCriterion` of `@quiz/domain`). */
export const CriterionKind = z.enum(CRITERION_KINDS);
export type CriterionKind = z.infer<typeof CriterionKind>;

export const ProjectCriterion = z.object({
  id: z.string(),
  sectionPath: z.array(z.string()),
  description: z.string(),
  maxPoints: z.number(),
  bonusPoints: z.number().optional(),
  prompt: z.string().optional(),
  /** Its check's argv (schema 3): makes it automatic. */
  command: z.array(z.string()).optional(),
  /** Schema 2's `test` (ADR-106 §2); never in schema 3. */
  test: z.string().optional(),
  milestone: z.string().optional(),
  kind: CriterionKind,
});
export type ProjectCriterion = z.infer<typeof ProjectCriterion>;

/**
 * `GET /app/api/projects/:id/criteria` and the answer of its reload (staff
 * only, N-SEC-20): the last snapshot of the source's `criteria.yml` — null
 * before the first that parsed — each criterion with its kind under the
 * project's settings (which its summary carries), and its totals (`max`:
 * the positive maxima; `bonusMax`).
 */
export const ProjectCriteriaView = z.object({
  snapshot: z
    .object({
      /** The schema the snapshot was first taken at (ADR-119 §3): 2 keeps ADR-106's settings, 3 has none. */
      schemaVersion: z.union([z.literal(2), z.literal(3)]),
      fileSha: z.string(),
      sourceSha: z.string(),
      loadedAt: z.iso.datetime(),
      grading: z.object({
        context: z.string().nullable(),
        student: z.object({ level: z.string().optional(), knows: z.array(z.string()).optional(), learning: z.array(z.string()).optional() }).optional(),
        sources: z.array(z.string()),
      }),
      sections: z.array(z.object({ id: z.string(), path: z.array(z.string()), description: z.string().nullable() })),
      leaves: z.array(ProjectCriterion),
      max: z.number(),
      bonusMax: z.number(),
    })
    .nullable(),
});
export type ProjectCriteriaView = z.infer<typeof ProjectCriteriaView>;

/**
 * The handed-out `criteria.yml` of a source, parsed at schema 3 (ADR-119
 * §9): its criteria, each with its kind, and its totals; or why it does not
 * parse (a schema-2 file included), each error with its path.
 */
export const ProjectSourceCriteria = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    leaves: z.array(ProjectCriterion),
    max: z.number(),
    bonusMax: z.number(),
  }),
  z.object({ ok: z.literal(false), errors: z.array(CriteriaError) }),
]);
export type ProjectSourceCriteria = z.infer<typeof ProjectSourceCriteria>;

/**
 * `GET /app/api/classrooms/:id/projects/sources/:repo?branch=&strategy=`
 * (staff, ADR-119 §9): one source, its branches, the branch read, the tree
 * the students receive from it (after the handout of `strategy`: a path
 * `.studentignore` reserves is absent; capped: `truncated`), the
 * {@link PROTECTED_FILE_SUGGESTIONS} that tree holds, and its
 * `criteria.yml` (null without one).
 */
export const ProjectSourceDetail = z.object({
  name: z.string(),
  defaultBranch: z.string(),
  branches: z.array(z.string()),
  branch: z.string(),
  tree: z.array(z.object({ path: z.string(), type: z.enum(["blob", "tree"]) })),
  truncated: z.boolean(),
  suggestedProtected: z.array(z.enum(PROTECTED_FILE_SUGGESTIONS)),
  criteria: ProjectSourceCriteria.nullable(),
});
export type ProjectSourceDetail = z.infer<typeof ProjectSourceDetail>;

/**
 * The body of `POST /app/api/projects/:id/regrade` and `…/repos/:rid/regrade`
 * (ADR-106 §4), optional: a Regrade of a released schema-3 project replaces
 * validated rows (ADR-132 §5), so it carries the staff's acknowledgement,
 * else `409 regrade_released`.
 */
export const ProjectRegradeRequest = z.strictObject({ releasedAcknowledged: z.literal(true).optional() });
export type ProjectRegradeRequest = z.infer<typeof ProjectRegradeRequest>;

/**
 * The answer of a Regrade (ADR-106 §4), 202: the repositories sent through
 * a new pass — one model call each, what the confirmation's cost estimate
 * counts.
 */
export const ProjectRegradeAccepted = z.object({ repos: z.number().int().nonnegative() });
export type ProjectRegradeAccepted = z.infer<typeof ProjectRegradeAccepted>;

/** A step of an evidence run, as the staff read it: its exit code, never its output. */
const EvidenceStepSummary = z.object({ exitCode: z.number().int().nullable(), timedOut: z.boolean() });

/**
 * `GET /app/api/projects/:id/repos/:rid/criteria` (ADR-106 §6, staff only,
 * N-SEC-20): the repository's criteria table and the summary of its last
 * evidence — its status, the commits, the cases passed, the steps' exit
 * codes; never a file nor an output. `table` is empty without a snapshot.
 */
export const ProjectRepoCriteria = z.object({
  table: z.array(CriteriaTableRow),
  evidence: z
    .object({
      status: z.enum(EVIDENCE_STATUSES),
      reason: z.string().nullable(),
      targetSha: z.string().nullable(),
      distributionSha: z.string().nullable(),
      casesPassed: z.number().int().nonnegative(),
      casesTotal: z.number().int().nonnegative(),
      build: EvidenceStepSummary.nullable(),
      test: EvidenceStepSummary.nullable(),
      createdAt: z.iso.datetime(),
    })
    .nullable(),
});
export type ProjectRepoCriteria = z.infer<typeof ProjectRepoCriteria>;

// ---------------------------------------------------------- the grading screen (ADR-106 §8)

/** `/app/api/projects/:id/repos/:rid/criteria/:criterionId`: one criterion of one repository. */
export const ProjectCriterionParams = ProjectRepoParams.extend({ criterionId: z.string().min(1).max(300) });
export type ProjectCriterionParams = z.infer<typeof ProjectCriterionParams>;

/** A teacher's rationale of a criterion's points: plain text, at most this many characters. */
export const CRITERION_RATIONALE_MAX = 4000;

/**
 * `PUT /app/api/projects/:id/repos/:rid/criteria/:criterionId` (ADR-106
 * §8): a teacher's points for one criterion, with a rationale (plain text,
 * never rendered as markup; none given keeps the rationale of the row it
 * replaces). Written as a `manual` row, still `proposed`: a teacher's edit
 * is not a validation. `points` within the criterion's range
 * — `[max, 0]` for a penalty, `[0, bonus]` for a bonus, `[0, max]` otherwise
 * — else `422 points_out_of_range`; an unknown criterion is a 404; `409
 * not_criteria`, and `409 not_frozen` before the repository's definitive
 * freeze. Answers the repository's {@link ProjectGradingRepo}.
 */
export const CriterionGradeWrite = z.strictObject({
  points: z.number().min(-1000).max(1000),
  rationale: z.string().max(CRITERION_RATIONALE_MAX).optional(),
});
export type CriterionGradeWrite = z.infer<typeof CriterionGradeWrite>;

/**
 * Where a repository's validation stands (`repoValidation` of
 * `@quiz/domain`): validated when every criterion of the snapshot has a
 * validated row; `missing` the criteria with no row (a teacher-only one
 * waits for a teacher), `proposed` those Validate marks validated.
 */
export const RepoValidation = z.object({ validated: z.boolean(), missing: z.array(z.string()), proposed: z.array(z.string()) });
export type RepoValidation = z.infer<typeof RepoValidation>;

/**
 * The latest CI pass of a schema-3 repository (ADR-132 §5, §6), staff only
 * (N-SEC-20): how many files its graded commit holds in the distribution's
 * version instead of the student's, the first of their paths (capped), and
 * its automatic criteria that got no new result while an earlier row
 * stayed, with why.
 */
export const ProjectGradingPass = z.object({
  replaced: z.object({ count: z.number().int().nonnegative(), paths: z.array(z.string()) }),
  kept: z.array(z.object({ criterionId: z.string(), reason: CriterionReason })),
});
export type ProjectGradingPass = z.infer<typeof ProjectGradingPass>;

/**
 * One repository of the grading screen — and the answer of `GET
 * …/repos/:rid/criteria`, the same computation: its criteria table and last
 * evidence ({@link ProjectRepoCriteria}), whose it is, frozen or not, its
 * validation and, once validated, its criteria total (`criteriaScore`); its
 * latest CI pass's trace (null without one).
 */
export const ProjectGradingRepo = ProjectRepoCriteria.extend({
  id: z.uuid(),
  /** The student's name, or the group's. */
  label: z.string(),
  group: z.boolean(),
  /** Frozen for good: its criteria can be graded and validated. */
  frozen: z.boolean(),
  validation: RepoValidation,
  total: z.object({ points: z.number(), max: z.number() }).nullable(),
  /**
   * The grade every view shows (ADR-135): the final score's — the
   * teacher's, else the validated criteria's — through the grade
   * adjustment; null while there is none (the CI's share alone).
   */
  grade: z.number().nullable(),
  adjustment: ProjectGradeAdjustment.nullable(),
  pass: ProjectGradingPass.nullable(),
  /**
   * Its machine correction in progress (#1145, `gradingInFlight` of
   * `@quiz/domain`): its latest CI pass waits for its run (`ci`) or, once
   * settled, for its LLM review (`review`, until `reviewed_at`), each at
   * most 24 h; null otherwise, and on a schema-2 snapshot. While set and
   * the repository has something to validate, Validate is refused (`409
   * grading_in_progress`). Staff only.
   */
  inFlight: z.enum(GRADING_IN_FLIGHT).nullable(),
});
export type ProjectGradingRepo = z.infer<typeof ProjectGradingRepo>;

/**
 * `GET /app/api/projects/:id/grading` (ADR-106 §8, staff only, N-SEC-20):
 * the grading screen — every live student or group repository (a staff
 * test repository excepted, ADR-077). `409 not_criteria` for a project not
 * graded by criteria.
 */
export const ProjectGradingView = z.object({
  project: z.object({
    id: z.uuid(),
    classroomId: z.uuid(),
    name: z.string(),
    deadlineAt: z.iso.datetime(),
    /** The snapshot's schema: 3, a Regrade redoes the machine's correction (ADR-132 §5). */
    schemaVersion: z.union([z.literal(2), z.literal(3)]),
    released: z.boolean(),
  }),
  repos: z.array(ProjectGradingRepo),
});
export type ProjectGradingView = z.infer<typeof ProjectGradingView>;

/**
 * One repository of the grading screen as an MCP client reads it (ADR-022
 * §C, addendum of 2026-11-29): `GET …/grading/handles/:rid`, and each entry
 * of {@link AssistantProjectGrading}. Its TOP LEVEL is an allowlist,
 * picked field by field from the staff's {@link ProjectGradingRepo}, so a
 * field the staff's entry gains later is stripped here; the nested shapes
 * (`table`, `evidence`, `pass`, `validation`) are the staff's own, whole,
 * their free text masked by the service (a criterion's rationale, the
 * evidence's reason, the adjustment's comment). `label` is its members'
 * handles (ADR-150 §11) in handle order, `[student]` for a member without
 * a claimed student seat — never a name, an address, a GitHub login, the
 * repository's GitHub name nor its URL; the adjustment without who made it.
 */
export const AssistantGradingRepo = ProjectGradingRepo.pick({
  id: true,
  group: true,
  frozen: true,
  validation: true,
  table: true,
  evidence: true,
  total: true,
  grade: true,
  pass: true,
  inFlight: true,
}).extend({
  label: z.string(),
  adjustment: ProjectGradeAdjustment.pick({ kind: true, value: true, comment: true, at: true, base: true, moved: true }).nullable(),
});
export type AssistantGradingRepo = z.infer<typeof AssistantGradingRepo>;

/**
 * `GET /app/api/projects/:id/grading/handles` (ADR-022 §C, addendum of
 * 2026-11-29), the read `get_project_grading` forwards to: the grading
 * screen's project and its repositories under their handles, in label
 * order. The staff's `GET …/grading` serves the portal and a token of
 * scope `api` only.
 */
export const AssistantProjectGrading = z.object({
  project: ProjectGradingView.shape.project.pick({
    id: true,
    classroomId: true,
    name: true,
    deadlineAt: true,
    schemaVersion: true,
    released: true,
  }),
  repos: z.array(AssistantGradingRepo),
});
export type AssistantProjectGrading = z.infer<typeof AssistantProjectGrading>;

// ---------------------------------------------------------- contestations (ADR-139 §13)

/**
 * The platform's analysis of a criterion's contestation (ADR-139 §14,
 * amendment of 2026-12-11), staff only: since when one runs (null: none),
 * and why the last one stored no proposal (null: none failed since).
 */
export const ProjectContestationAnalysis = z.object({
  runningSince: z.iso.datetime().nullable(),
  failure: CriterionReason.nullable(),
});
export type ProjectContestationAnalysis = z.infer<typeof ProjectContestationAnalysis>;

/**
 * A criterion's contestation as the course's staff read it: the members'
 * fields, its `id` (the answer's address), its repository, `counted` (the
 * repository is live: not deleted, its project not archived) and
 * `inSnapshot` (the criterion is still in the project's snapshot; out of
 * it, the contestation can only be refused). Never a name: the grading
 * screen's entry of `repoId` names the student or the group.
 */
export const ProjectStaffContestation = ProjectStudentContestation.extend({
  id: StaffContestation.shape.id,
  counted: StaffContestation.shape.counted,
  repoId: z.uuid(),
  inSnapshot: z.boolean(),
  /** The assistant's proposal standing on it (ADR-139 §14), or null; never in a student payload. */
  proposal: StaffContestation.shape.proposal,
  /** The platform's analysis (amendment of 2026-12-11); never in a student payload. */
  analysis: ProjectContestationAnalysis,
});
export type ProjectStaffContestation = z.infer<typeof ProjectStaffContestation>;

/**
 * `GET /app/api/projects/:id/contestations` (staff, portal sessions only —
 * no token reaches it, so nothing of a student's words leaves through the
 * MCP server, ADR-139 §14): the window — `applies` (graded by criteria and
 * released: the owner's acts are offered), its closing instant (the days
 * chosen are `ProjectSummary.contestationDays`) — the OPEN contestations
 * per live repository (the project's is their sum), and every contestation
 * of the project's repositories, open ones first, then the newest.
 */
export const ProjectContestations = z.object({
  applies: z.boolean(),
  /**
   * Whether a member of the staff may ask the platform to analyse an open
   * contestation (ADR-139 §14, amendment of 2026-12-11): a model is
   * configured and the snapshot is schema 3.
   */
  analysis: z.boolean(),
  closesAt: z.iso.datetime().nullable(),
  openByRepo: z.record(z.uuid(), z.number().int().positive()),
  contestations: z.array(ProjectStaffContestation),
});
export type ProjectContestations = z.infer<typeof ProjectContestations>;

/** `POST /app/api/projects/:id/contestations/:cid/resolve`: the project and its contestation. */
export const ProjectContestationParams = z.object({ id: z.uuid(), cid: z.uuid() });
export type ProjectContestationParams = z.infer<typeof ProjectContestationParams>;

/**
 * `POST /app/api/student/projects/:id/criteria/:criterionId/contestation`
 * (`ContestationFileBody`): a member's one request on one criterion of
 * their repository; answers {@link ProjectStudentContestation}.
 */
export const ProjectStudentCriterionParams = z.object({ id: z.uuid(), criterionId: ProjectCriterionParams.shape.criterionId });
export type ProjectStudentCriterionParams = z.infer<typeof ProjectStudentCriterionParams>;

/**
 * `POST /app/api/projects/:id/contestations/:cid/resolve`, the course
 * owner's one answer (ADR-139 §13, decision 9): `accepted` or `refused`,
 * with a reply. An acceptance may carry the criterion's new `points` (and
 * its `rationale`, which keeps the current one when absent), written by the
 * teacher's criterion write in the same transaction — a `manual` row, still
 * proposed: the members read the new points as indicative, and the grade
 * moves at the owner's next release, after the validation. A refusal or new
 * points carry a reply (`proposalRefusal` of `@quiz/domain`). An assistant's
 * proposal (`PUT …/contestations/:cid/proposal`, ADR-139 §14) is the same
 * body, stored until the owner confirms it.
 */
export const ProjectContestationResolveBody = z
  .strictObject({ ...AnswerFields, points: CriterionGradeWrite.shape.points.optional(), rationale: CriterionGradeWrite.shape.rationale })
  .refine((b) => b.points !== undefined || b.rationale === undefined, { message: "a rationale goes with new points", path: ["rationale"] })
  .superRefine((b, ctx) => refineAnswer(ctx, { ...b, points: b.points !== undefined, accepted: false }));
export type ProjectContestationResolveBody = z.infer<typeof ProjectContestationResolveBody>;

/**
 * `POST /app/api/projects/:id/contestations/:cid/analysis` (ADR-139 §14,
 * amendment of 2026-12-11), answered 202: the analysis started, its
 * proposal to come as any other, through the contestations' read.
 */
export const ContestationAnalysisStarted = z.object({ id: z.uuid(), analysis: ProjectContestationAnalysis });
export type ContestationAnalysisStarted = z.infer<typeof ContestationAnalysisStarted>;

/** What the answer did: the contestation as it now stands, and the repository's grading entry when new points were written. */
export const ProjectContestationResolution = z.object({
  contestation: ProjectStaffContestation,
  repo: ProjectGradingRepo.nullable(),
});
export type ProjectContestationResolution = z.infer<typeof ProjectContestationResolution>;

/**
 * One OPEN contestation of a project's criterion as an assistant reads it
 * (ADR-139 §14): an opaque `id` — never a name, an address, a login, the
 * repository nor its id — the criterion as the snapshot holds it (its
 * description, maximum, bonus and `prompt`, the key of an llm criterion),
 * its row in force (points, state, source, rationale and reason, masked as
 * ADR-106 §4 and ADR-119 §7 mask: the roster's and the members' names,
 * addresses and GitHub logins, the organization's login, the repository's
 * name), the points at the filing and the masked `reason`, each capped.
 */
export const AssistantProjectContestation = z.object({
  id: z.uuid(),
  filedAt: z.iso.datetime(),
  reason: z.string(),
  criterion: z.object({
    id: z.string(),
    description: z.string(),
    section: z.array(z.string()),
    max: z.number(),
    bonus: z.number().nullable(),
    prompt: z.string().nullable(),
    inSnapshot: z.boolean(),
  }),
  pointsAtFiling: z.number(),
  grading: z
    .object({
      points: z.number(),
      state: z.string(),
      source: z.string(),
      rationale: z.string().nullable(),
      reason: z.string().nullable(),
    })
    .nullable(),
  proposal: ContestationProposalView.nullable(),
});
export type AssistantProjectContestation = z.infer<typeof AssistantProjectContestation>;

/**
 * `GET /app/api/projects/:id/contestations/open?offset=` (ADR-139 §14), the
 * read `list_contestations` forwards to for a project: its OPEN
 * contestations on live repositories, oldest first, one page from
 * `offset`, `total` and the `next` page's offset (null on the last).
 */
export const AssistantProjectContestations = z.object({
  projectId: z.uuid(),
  name: z.string(),
  total: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  next: z.number().int().positive().nullable(),
  contestations: z.array(AssistantProjectContestation),
});
export type AssistantProjectContestations = z.infer<typeof AssistantProjectContestations>;

/**
 * `GET /app/api/projects/:id/repos/:rid/criteria/:criterionId/ci-log`
 * (ADR-119 §8, staff only, N-SEC-20): the log the CI pass that set the
 * criterion's current row wrote for it, its tail (plain text, shown
 * escaped); null when that row was set by no CI pass, or the run wrote
 * none. Never sent to the model, never in a student's payload.
 */
export const CriterionCiLog = z.object({ log: z.string().nullable() });
export type CriterionCiLog = z.infer<typeof CriterionCiLog>;

/** What marks a commit of the graph: handed out by the distribution, or one of the App's own (a restore, a sync, the deadline's). */
export const COMMIT_MARKS = ["handout", "app"] as const;

/**
 * One commit of a repository's graph (ADR-119 §8). `authorName` is git's
 * author field, which anyone can write: the screen labels it "declared
 * author". `member` is the index in the graph's `members` of the linked
 * member whose GitHub account GitHub matched to the commit; null otherwise.
 * `receivedAt`: the server's receipt of the first push that carried it,
 * when the platform has one.
 */
export const ProjectCommit = z.object({
  sha: z.string(),
  parents: z.array(z.string()),
  message: z.string(),
  authorName: z.string(),
  authoredAt: z.iso.datetime().nullable(),
  member: z.number().int().nonnegative().nullable(),
  receivedAt: z.iso.datetime().nullable(),
  mark: z.enum(COMMIT_MARKS).nullable(),
});
export type ProjectCommit = z.infer<typeof ProjectCommit>;

/** The most commits the graph lists per handed-out branch: past it the graph says it is `truncated`. */
export const COMMIT_GRAPH_MAX_PER_BRANCH = 300;

/** Why a repository has no graph: no GitHub repository (yet, or any more), or GitHub did not answer. */
export const COMMIT_GRAPH_UNAVAILABLE = ["no_repo", "github"] as const;

/**
 * `GET /app/api/projects/:id/repos/:rid/commits` (ADR-119 §8, staff only,
 * N-SEC-20): the commit graph of the handed-out branches, read on demand
 * through the App and cached as the live state (`stale`: served from the
 * cache while it refreshes), never stored, never sent to the model. The
 * members are the repository's linked students (a group's every member),
 * in the order their colours follow.
 */
export const ProjectCommitGraph = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ok"),
    branches: z.array(z.object({ name: z.string(), head: z.string().nullable() })),
    members: z.array(z.object({ name: z.string(), login: z.string().nullable() })),
    commits: z.array(ProjectCommit),
    truncated: z.boolean(),
    stale: z.boolean(),
  }),
  z.object({ status: z.literal("unavailable"), reason: z.enum(COMMIT_GRAPH_UNAVAILABLE) }),
]);
export type ProjectCommitGraph = z.infer<typeof ProjectCommitGraph>;

/** The `422 points_out_of_range` body of a teacher's points: the criterion's range, which the field says. */
export const PointsOutOfRange = z.object({ error: z.literal("points_out_of_range"), message: z.string(), min: z.number(), max: z.number() });
export type PointsOutOfRange = z.infer<typeof PointsOutOfRange>;

/**
 * `POST /app/api/projects/:id/validate` (ADR-106 §8), 202: the repositories
 * this bulk validation validated, and those it skipped because their
 * machine correction is in progress (#1145).
 */
export const ProjectValidated = z.object({ validated: z.number().int().nonnegative(), inProgress: z.number().int().nonnegative() });
export type ProjectValidated = z.infer<typeof ProjectValidated>;

/**
 * The `409 criteria_incomplete` body of a validation (`POST …/repos/:rid/
 * validate` and `POST …/validate`): each repository with the criteria that
 * have no row — a teacher-only criterion is written by a teacher, 0
 * included, never by default. Nothing was validated.
 */
export const CriteriaIncomplete = z.object({
  error: z.literal("criteria_incomplete"),
  message: z.string(),
  repos: z.array(z.object({ repoId: z.uuid(), missing: z.array(z.string()) })),
});
export type CriteriaIncomplete = z.infer<typeof CriteriaIncomplete>;
