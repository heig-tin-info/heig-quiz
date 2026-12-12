/**
 * The writes of the `evaluation` module: create, patch, delete, and the
 * narrow writers the other modules call.
 */
import { randomUUID } from "node:crypto";

import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import {
  EvaluationSettings,
  FeedbackPolicy,
  defaultFeedbackPolicy,
  defaultGradingScale,
  defaultSettings,
  type EvaluationMode,
  type EvaluationPatch,
  type EvaluationPreset,
  type RetakeSettings,
  ReleasedGrades,
  negativeMarkingOf,
  conditionsOf,
  retakesOf,
} from "@quiz/contracts";
import {
  type Audience,
  audienceAllowedFor,
  requestedAudience,
  afterDueRefusal,
  allowDrillWritable,
  calculatorAllowedFor,
  notepadAllowedFor,
  conditionsAllowedFor,
  CONFIG_LIVE_STATES,
  type ConfigLock,
  configLock,
  courseRoleAllows,
  type CourseRoleName,
  isFeedbackAllowed,
  logVisibilityDefault,
  drillAllowedOn,
  defaultRetakesFor,
  feedbackWhenFor,
  modeChangeable,
  negativeMarkingAllowedFor,
  OVER_STATES,
  providedDocumentsAllowedFor,
  retakesAfterModeChange,
  retakesAllowedFor,
  retakeScopeFits,
  isLiveState,
  patchFieldWritable,
  sameRetakeRule,
  studentWorkOf,
} from "@quiz/domain";

import type { Db, Tx } from "../../db/client.js";
import {
  attempts,
  evaluationItems,
  evaluations,
  officialAttempt,
  questionVersions,
  questions,
} from "../../db/schema.js";
import {
  type EvaluationHome,
  type EvaluationRecord,
  type ItemRecord,
  type DbOrTx,
  EvaluationError,
  type EvaluationErrorCode,
  questionRefused,
} from "./shared.js";
import { assertStaysScheduled } from "./stateMachine.js";
import {
  attemptCount as countAttempts,
  byId,
  deletionRole,
  evaluationWork,
  settingsOf,
  storedFeedbackOf,
  preferredMcqPolicy,
} from "./reads.js";
import { latestPublished } from "./items.js";
import { setProvidedDocuments } from "./providedDocuments.js";
import { setAudience, writeAudience } from "./audience.js";

/**
 * The two presets of §4.3. An exam is timed, forward-only-ish and silent
 * until release; an exercise is open and gives feedback immediately.
 */
function presetSettings(preset: EvaluationPreset): {
  settings: EvaluationSettings;
  feedbackPolicy: FeedbackPolicy;
} {
  if (preset === "exercise") {
    return {
      settings: EvaluationSettings.parse({ timing: "manual", lobby: "skip", navigation: "free" }),
      feedbackPolicy: FeedbackPolicy.parse({
        when: "immediate",
        showKey: true,
        showExplanation: true,
      }),
    };
  }
  return { settings: defaultSettings(), feedbackPolicy: defaultFeedbackPolicy() };
}

export async function createEvaluation(
  db: Db,
  input: EvaluationHome & {
    title: string;
    mode: EvaluationMode;
    preset?: EvaluationPreset | undefined;
    /** ADR-041 §2: the teacher's choice at creation; absent is the mode's default. */
    allowDrill?: boolean | undefined;
    /** ADR-152: a classroom's evaluation's partial audience; absent or empty, the whole classroom. */
    audience?: readonly string[] | undefined;
    createdBy: string;
  },
): Promise<EvaluationRecord> {
  if (input.mode === "poll") throw new EvaluationError("not_implemented");
  const audience = requestedAudience(input.audience ?? []);
  if (audience !== null && (!("classroomId" in input) || !audienceAllowedFor(input.mode))) throw new EvaluationError("audience_exam_only");
  const preset = presetSettings(input.preset ?? (input.mode === "exercise" ? "exercise" : "exam"));
  const retakes = defaultRetakesFor(input.mode);
  const id = randomUUID();
  // The creator's preference SEEDS the evaluation and is then forgotten:
  // changing the preference later never moves an evaluation that exists.
  const mcqPolicy = await preferredMcqPolicy(db, input.createdBy);
  await db.transaction(async (tx) => {
    await tx.insert(evaluations).values({
      id,
      // A classroom's draft, or a course's empty template (F-EVAL-24) at revision 1.
      ...("courseId" in input
        ? { courseId: input.courseId, revision: 1 }
        : { classroomId: input.classroomId }),
      title: input.title,
      mode: input.mode,
      state: "draft",
      // Whatever the preset, the integrity journal follows the MODE (ADR-088 §2),
      // and so do the retakes: only an exercise is created with them on
      // (ADR-025 §2, amended 2026-12-12), never an exam sent the exercise preset.
      settings: {
        ...preset.settings,
        logVisibility: logVisibilityDefault(input.mode),
        ...(retakes === undefined ? {} : { retakes }),
        ...(input.allowDrill === undefined ? {} : { allowDrill: input.allowDrill }),
      },
      gradingScale: defaultGradingScale(),
      feedbackPolicy: preset.feedbackPolicy,
      mcqPolicy,
      createdBy: input.createdBy,
    });
    if (audience !== null && "classroomId" in input) await writeAudience(tx, id, input.classroomId, audience);
  });
  return (await byId(db, id))!;
}

/**
 * The POLL path (F-LIVE-13, ADR-014): one question, created AND started in
 * the same call, with the session code already on it.
 *
 * It lives here rather than in `modules/poll/` because `evaluations` and
 * `evaluation_items` are this module's tables and no other module writes
 * them (CLAUDE.md, Conventions). {@link createEvaluation} keeps refusing
 * `mode: "poll"`: a poll is never authored item by item, so the generic
 * route has nothing to offer it.
 *
 * Deliberate differences from {@link addItems}: the question is NOT required
 * to sit in a pool of the classroom's course — a poll runs a question of the
 * teacher's personal pool, which is linked to nothing — and the two writes
 * are one transaction, so a poll is never half-created.
 *
 * `classroomId` null is the anonymous poll (ADR-014, addendum 2026-09-27):
 * it belongs to no classroom and `createdBy` owns it — the schema's
 * `evaluations_home_ck` refuses any other evaluation without a classroom.
 */
export async function createPollEvaluation(
  db: Db,
  input: {
    classroomId: string | null;
    title: string;
    createdBy: string;
    questionId: string;
    accessCode: string;
    defaultPoints: (type: string, version: typeof questionVersions.$inferSelect) => number;
    now: Date;
  },
): Promise<{ evaluation: EvaluationRecord; item: ItemRecord }> {
  const [question] = await db
    .select()
    .from(questions)
    .where(eq(questions.id, input.questionId))
    .limit(1);
  if (!question || question.deletedAt !== null) throw questionRefused("question_not_in_course", input.questionId);
  const version = (await latestPublished(db, [input.questionId])).get(input.questionId);
  if (!version) throw questionRefused("no_published_version", input.questionId);

  // The exercise preset, plus the reveal switch. `immediate` feedback with
  // the key HELD BACK: the reveal is the teacher's act, and it moves
  // `settings.poll.revealed` and `feedbackPolicy.showKey` together. Whether
  // the poll is anonymous is not a setting: it is `classroomId` being null.
  const settings: EvaluationSettings = EvaluationSettings.parse({
    ...presetSettings("exercise").settings,
    poll: { revealed: false, votes: false },
  });
  const feedbackPolicy: FeedbackPolicy = FeedbackPolicy.parse({
    when: "immediate",
    showAnswer: true,
    showKey: false,
    showExplanation: false,
  });

  const id = randomUUID();
  const itemId = randomUUID();
  const mcqPolicy = await preferredMcqPolicy(db, input.createdBy);
  await db.transaction(async (tx) => {
    await tx.insert(evaluations).values({
      id,
      classroomId: input.classroomId,
      title: input.title,
      mode: "poll",
      // A poll opens on the spot: there is no lobby, no schedule and no
      // draft to review (glossary §1.4).
      state: "running",
      settings,
      gradingScale: defaultGradingScale(),
      feedbackPolicy,
      mcqPolicy,
      accessCode: input.accessCode,
      startedAt: input.now,
      createdBy: input.createdBy,
      createdAt: input.now,
      updatedAt: input.now,
    });
    await tx.insert(evaluationItems).values({
      id: itemId,
      evaluationId: id,
      position: 0,
      questionVersionId: version.id,
      points: input.defaultPoints(question.type, version),
      milestone: false,
      createdAt: input.now,
    });
  });
  const [item] = await db
    .select()
    .from(evaluationItems)
    .where(eq(evaluationItems.id, itemId))
    .limit(1);
  return { evaluation: (await byId(db, id))!, item: item! };
}

/**
 * The settings a mode refuses: switching one on where `allowedFor` says no
 * is refused, switching it off always passes. An exam is one sitting
 * (F-EVAL-15); a poll is tallied, not graded (ADR-026), and provides no
 * calculator (ADR-069), no notepad (ADR-090) and no conditions to sit
 * under (ADR-079).
 */
const MODE_SETTINGS: readonly {
  code: EvaluationErrorCode;
  on: (settings: EvaluationSettings) => boolean;
  allowedFor: (mode: EvaluationMode) => boolean;
  why: string;
}[] = [
  { code: "retakes_not_allowed", on: (s) => retakesOf(s).enabled, allowedFor: retakesAllowedFor, why: "takes one attempt (F-EVAL-15)" },
  { code: "negative_marking_not_allowed", on: negativeMarkingOf, allowedFor: negativeMarkingAllowedFor, why: "has no score to penalise (ADR-026)" },
  { code: "calculator_not_allowed", on: (s) => (s.calculator ?? "none") !== "none", allowedFor: calculatorAllowedFor, why: "provides no calculator (ADR-069)" },
  { code: "notepad_not_allowed", on: (s) => (s.notepad ?? "none") !== "none", allowedFor: notepadAllowedFor, why: "provides no notepad (ADR-090)" },
  { code: "conditions_not_allowed", on: (s) => conditionsOf(s).length > 0, allowedFor: conditionsAllowedFor, why: "has no conditions (ADR-079)" },
];

/**
 * What a patch may still touch is `configLock`'s to say (`@quiz/domain`):
 * everything while nothing locks the configuration; the title, the access
 * control and the feedback policy once an attempt exists (F-EVAL-03), and
 * while the evaluation runs (#86) — access must stay fixable mid-exam, for a
 * student the allowlist locks out, and a forgotten answer key hideable —
 * and, on a running exercise, settings that only widen the retake rule
 * (`patchFieldWritable`, ADR-025 §2 amended 2026-11-27). The
 * in-class rule on `immediate` (#78) below applies in every state. A poll's
 * feedback is never patched: it moves with the reveal (`poll_feedback_locked`).
 */
export async function patchEvaluation(
  db: DbOrTx,
  loaded: EvaluationRecord,
  patch: EvaluationPatch,
  ctx: PatchContext,
): Promise<EvaluationRecord> {
  return (await applyEvaluationPatch(db, loaded, patch, ctx)).row;
}

type PatchContext = {
  attemptCount: number;
  now: Date;
  /**
   * ADR-051 §2: the kiosk path exists (`KIOSK_ATTESTATION` is not `off`),
   * as the route knows from the configuration. Absent: it does not.
   */
  kioskAvailable?: boolean;
};

/** The columns of `evaluations` a patch writes. */
type Columns = Partial<typeof evaluations.$inferInsert>;

/** The mode a patch leaves behind, and whether it moves the stored one. */
type ModeChange = { mode: EvaluationMode; changed: boolean };

/**
 * {@link patchEvaluation}, with what the audit needs beside the row: the
 * retake rule a running exercise held and the one the patch left
 * (ADR-025 §2, amended 2026-11-27), both read on the row the decision was
 * made on; null when the rule did not move under the lock.
 */
export async function applyEvaluationPatch(
  db: DbOrTx,
  loaded: EvaluationRecord,
  patch: EvaluationPatch,
  ctx: PatchContext,
): Promise<{
  row: EvaluationRecord;
  retakesWidened: { from: RetakeSettings; to: RetakeSettings } | null;
  /** ADR-152: the audience before and after, when the patch moved it. */
  audience: { before: Audience; after: Audience } | null;
}> {
  const { row, attemptTotal } = await decisionRow(db, loaded, patch, ctx.attemptCount);
  const change = modeChangeOf(row, patch, attemptTotal);
  const lock = configLock(row.state, attemptTotal);
  assertPatchWritable(row, patch, lock, change.mode);
  const settings = patchedSettings(row, patch, change, ctx.kioskAvailable);
  const feedbackPolicy = patchedFeedback(row, patch, change, settings);
  const next: Columns = {
    updatedAt: new Date(),
    ...columnsOf(patch),
    ...(change.changed ? { mode: change.mode } : {}),
    ...(settings === undefined ? {} : { settings }),
    ...(feedbackPolicy === undefined ? {} : { feedbackPolicy }),
  };
  assertStillSchedulable(row, patch, change, next, ctx.now);
  if (patch.documents !== undefined) await setProvidedDocuments(db, row, patch.documents);
  const audience = await patchedAudience(db, row, patch, change);
  await db.update(evaluations).set(next).where(eq(evaluations.id, row.id));
  const written = (await byId(db, row.id))!;
  const from = retakesOf(settingsOf(row));
  const to = retakesOf(settingsOf(written));
  return { row: written, retakesWidened: lock === "running" && !sameRetakeRule(from, to) ? { from, to } : null, audience };
}

/**
 * The row a patch is judged on, with its attempt count: the route's read, or
 * the row LOCKED `FOR UPDATE` with its attempts counted again, when the patch
 * touches what a concurrent write could move between the read and the write.
 * The one place the lock is decided. The caller hands a transaction for an
 * evaluation (the template path already holds one).
 *
 * - ADR-092: a change of mode, its state and its attempts read again under
 *   the lock (as `pullTemplate` does): a ticker move to the lobby or a first
 *   attempt between the load and this write must not let the mode land on a
 *   sat evaluation. The ONE place of the exemption: sending the mode the row
 *   already has is no change (an MCP client may), so it is neither locked
 *   nor refused.
 * - ADR-025 §2 (amended 2026-11-27): the settings of an evaluation students
 *   are sitting, so two widenings, or a widening and the ticker's close, are
 *   decided one after the other: each on what the other wrote, never on the
 *   route's earlier read.
 * - ADR-152 §6: an audience — a narrowing and the ticker's move to the lobby
 *   are decided one after the other.
 */
async function decisionRow(
  db: DbOrTx,
  loaded: EvaluationRecord,
  patch: EvaluationPatch,
  attemptCount: number,
): Promise<{ row: EvaluationRecord; attemptTotal: number }> {
  const mustLock =
    (patch.mode !== undefined && patch.mode !== loaded.mode) ||
    (patch.settings !== undefined && isLiveState(loaded.state)) ||
    patch.audience !== undefined;
  if (!mustLock) return { row: loaded, attemptTotal: attemptCount };
  const [locked] = await db.select().from(evaluations).where(eq(evaluations.id, loaded.id)).for("update");
  if (!locked) throw new EvaluationError("not_found");
  return { row: locked, attemptTotal: await countAttempts(db, locked.id) };
}

/**
 * ADR-092: the mode the patch leaves, frozen once students may be in
 * (`modeChangeable`, `409 mode_frozen`). The mode the row already has is no
 * change.
 */
function modeChangeOf(row: EvaluationRecord, patch: EvaluationPatch, attemptTotal: number): ModeChange {
  const changed = patch.mode !== undefined && patch.mode !== row.mode;
  if (changed && !modeChangeable(row.mode, row.state, attemptTotal)) throw new EvaluationError("mode_frozen");
  return { mode: patch.mode ?? row.mode, changed };
}

/**
 * What the configuration's lock leaves a patch (`patchFieldWritable`:
 * `409 locked`, or `running_locked` while it runs), a poll's feedback (never
 * patched: it moves with the reveal), and the mode gate of the provided
 * documents.
 */
function assertPatchWritable(row: EvaluationRecord, patch: EvaluationPatch, lock: ConfigLock | null, mode: EvaluationMode): void {
  const merged = () => ({ stored: settingsOf(row), next: EvaluationSettings.parse({ ...settingsOf(row), ...patch.settings }) });
  // The mode and the audience have rules of their own (ADR-092, ADR-152), not the configuration's lock.
  if (Object.keys(patch).some((k) => k !== "mode" && k !== "audience" && !patchFieldWritable(lock, row.mode, k, merged))) {
    throw new EvaluationError(lock === "running" ? "running_locked" : "locked");
  }
  if (row.mode === "poll" && patch.feedbackPolicy !== undefined) throw new EvaluationError("poll_feedback_locked");
  // ADR-144 §7: the selection lives in its own table, not in the settings
  // `MODE_SETTINGS` reads, so its mode gate is here. A change of mode never
  // reaches a poll (`modeChangeable`), so no stored selection meets one.
  if (patch.documents !== undefined && patch.documents.length > 0 && !providedDocumentsAllowedFor(mode)) {
    throw new EvaluationError("documents_not_allowed");
  }
}

/**
 * The settings the patch leaves — the stored ones with the patch's merged
 * over them — or undefined when neither the settings nor the mode move. They
 * are judged against the mode the write leaves behind: a change of mode runs
 * every gate against the new one.
 */
function patchedSettings(
  row: EvaluationRecord,
  patch: EvaluationPatch,
  { mode, changed }: ModeChange,
  kioskAvailable: boolean | undefined,
): EvaluationSettings | undefined {
  if (patch.settings === undefined && !changed) return undefined;
  // ADR-092 (amended 2026-12-12): the STORED retake rule follows the mode —
  // dropped on the way to an exam when it was on, the exercise default
  // written when none was ever expressed — before the patch's own settings
  // are merged, so a rule the patch sends is judged as sent.
  const { retakes: storedRetakes, ...stored } = settingsOf(row);
  const retakes = changed ? retakesAfterModeChange(mode, storedRetakes) : storedRetakes;
  const settings = EvaluationSettings.parse({ ...stored, ...(retakes === undefined ? {} : { retakes }), ...patch.settings });
  if (changed) {
    // ADR-041 §2: the drill is frozen at what the old mode gave it, so the
    // change does not silently flip it.
    settings.allowDrill = drillAllowedOn(row.mode, settings.allowDrill);
    // ADR-142 §1: the practice switch does not cross a change of mode — an
    // exercise's open default must not become an exam's opened practice.
    delete settings.afterDue;
  }
  for (const { code, on, allowedFor, why } of MODE_SETTINGS) {
    if (on(settings) && !allowedFor(mode)) throw new EvaluationError(code, `an evaluation of mode "${mode}" ${why}`);
  }
  // ADR-091: a partial retake needs free navigation; leaving either half
  // inconsistent is refused, whichever moved.
  if (!retakeScopeFits(mode, retakesOf(settings), settings.navigation)) {
    throw new EvaluationError("retake_scope_navigation");
  }
  // No kiosk path, no kiosk exam (ADR-051 §2): switching it on is refused,
  // switching it off — or patching anything else — always passes, so an
  // exam left on after the platform turned the kiosk off can be fixed.
  // A stored kiosk becoming an exam is a kiosk exam switched on.
  const kioskOn = patch.settings?.kiosk === true || (changed && mode === "exam" && settings.kiosk === true);
  if (kioskOn && kioskAvailable !== true) throw new EvaluationError("kiosk_unavailable");
  return settings;
}

/**
 * The feedback policy the patch leaves — the stored one with the patch's
 * merged over it — or undefined when neither the policy nor the mode move.
 * `settings` is what {@link patchedSettings} returned.
 */
function patchedFeedback(
  row: EvaluationRecord,
  patch: EvaluationPatch,
  { mode, changed }: ModeChange,
  settings: EvaluationSettings | undefined,
): FeedbackPolicy | undefined {
  const lobby = () => (settings ?? settingsOf(row)).lobby;
  let policy: FeedbackPolicy | undefined;
  if (patch.feedbackPolicy !== undefined || changed) {
    const merged = FeedbackPolicy.parse({ ...storedFeedbackOf(row), ...patch.feedbackPolicy });
    // ADR-092: the one forced consequence of a change of mode on feedback.
    // `immediate` falls back where the new mode refuses it, unless the patch
    // chose a `when` itself (then the check below judges it). Nothing is
    // ever turned on. SEB and kiosk stay stored, inert outside an exam.
    const fallback = feedbackWhenFor({ mode, lobby: lobby() }, merged.when);
    policy = changed && patch.feedbackPolicy?.when === undefined ? { ...merged, when: fallback } : merged;
  }
  // The pair the patch LEAVES behind is checked against `isFeedbackAllowed`
  // (F-EVAL-11): `immediate` is refused on an exam (open question 5); an
  // exercise's stored policy is accepted, never read (ADR-124). For a change
  // of mode the server applies the fallback itself (above, ADR-092). A patch
  // that touches neither half passes, so a row stored before the rule can
  // still be renamed.
  if (patch.feedbackPolicy?.when !== undefined || patch.settings?.lobby !== undefined || changed) {
    const when = (policy ?? storedFeedbackOf(row)).when;
    if (!isFeedbackAllowed({ mode, lobby: lobby() }, when)) {
      throw new EvaluationError("feedback_not_allowed", `feedback "${when}" is not allowed for an exam (F-EVAL-11)`);
    }
  }
  return policy;
}

/** The columns a patch writes as sent; {@link assertStillSchedulable} judges the timing ones on a scheduled row. */
function columnsOf(patch: EvaluationPatch): Columns {
  const next: Columns = {};
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.gradingScale !== undefined) next.gradingScale = patch.gradingScale;
  if (patch.mcqPolicy !== undefined) next.mcqPolicy = patch.mcqPolicy;
  if (patch.ipAllowlist !== undefined) next.ipAllowlist = patch.ipAllowlist;
  if (patch.opensAt !== undefined) next.opensAt = patch.opensAt === null ? null : new Date(patch.opensAt);
  if (patch.closesAt !== undefined) next.closesAt = patch.closesAt === null ? null : new Date(patch.closesAt);
  // A timing set from the configuration is the announced one again (D8, #253):
  // whatever the live controls had added is now part of it.
  if (patch.opensAt !== undefined || patch.closesAt !== undefined) next.closesAtShiftS = 0;
  if (patch.durationS !== undefined) next.durationS = patch.durationS;
  return next;
}

/**
 * A scheduled evaluation stays one the guard would schedule (#178, #254):
 * cleared, the ticker would never open it; moved into the past, it would
 * open it, or close it, at its next pass. Judged on the row as `next` leaves
 * it, when the patch moves its mode or its timing.
 */
function assertStillSchedulable(row: EvaluationRecord, patch: EvaluationPatch, { changed }: ModeChange, next: Columns, now: Date): void {
  if (row.state !== "scheduled") return;
  const timingMoved =
    changed ||
    patch.opensAt !== undefined ||
    patch.closesAt !== undefined ||
    patch.durationS !== undefined ||
    patch.settings?.timing !== undefined;
  if (timingMoved) assertStaysScheduled({ ...row, ...next } as EvaluationRecord, now);
}

/**
 * ADR-152 §6: the audience the patch leaves — sent, or kept across a change
 * of mode — judged against the mode it leaves, on the decision row; null
 * when neither moves, or when it is the audience already stored.
 */
async function patchedAudience(
  db: DbOrTx,
  row: EvaluationRecord,
  patch: EvaluationPatch,
  { mode, changed }: ModeChange,
): Promise<{ before: Audience; after: Audience } | null> {
  if (patch.audience === undefined && !changed) return null;
  return setAudience(db, row, mode, patch.audience === undefined ? undefined : requestedAudience(patch.audience));
}

/**
 * ADR-141: the refusal of deleting an exam or an exercise that holds
 * students' work — `409 holds_student_work`, whatever the caller's role —
 * or null. Read through `evaluationWork`, which locks the row: called inside
 * the delete's transaction, its answer holds until the delete.
 */
export async function studentWorkRefusal(db: DbOrTx, evaluationId: string): Promise<EvaluationError | null> {
  const work = studentWorkOf({ evaluations: await evaluationWork(db, { evaluationId }), projects: [] });
  return work && new EvaluationError("holds_student_work", undefined, { work });
}

/**
 * The delete, with what refuses it decided again under the row's lock
 * (ADR-141; ADR-068 §3, amended 2026-10-10): the route's loader counted the
 * attempts already, but a student may start between that count and the
 * delete, within the same request. The row is locked `FOR UPDATE` before the
 * count, and creating an attempt takes `FOR KEY SHARE` on that row (its
 * foreign key), which conflicts: an attempt inserted first is counted here,
 * one inserted after waits and then finds no evaluation. Students' work
 * refuses it first, for every role; then the role. `role` is the caller's.
 */
export async function deleteEvaluation(db: Db, row: EvaluationRecord, role: CourseRoleName): Promise<void> {
  await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(evaluations).where(eq(evaluations.id, row.id)).for("update");
    if (!locked) return;
    const refusal = await studentWorkRefusal(tx, row.id);
    if (refusal) throw refusal;
    if (!courseRoleAllows(role, await deletionRole(tx, locked))) throw new EvaluationError("owner_required");
    await tx.delete(evaluations).where(eq(evaluations.id, row.id));
  });
}

// --- Narrow writers for the other modules ----------------------------------
//
// `evaluations` and `evaluation_items` belong to this module (CLAUDE.md,
// Conventions). What `live`, `poll`, `results` and `grading` need to change
// on them goes through one of these, each carrying its own `updatedAt` bump,
// rather than through an UPDATE of their own.

/**
 * The shared deadline of a `deadline`-timed evaluation. `live.extendTime` and `live.resumeEvaluation`: `closes_at` moved by
 * `seconds` IN the statement, so two concurrent moves both count, and the row
 * returned as committed — the caller publishes that, never the record it
 * loaded before (a pause or a resume may have landed in between). Null when
 * there was no `closes_at`.
 *
 * `fromNow`, before the start (#178): an end already past is moved from
 * `now`, so "+10 min" on an end gone an hour ago means ten minutes from now.
 *
 * The whole move, the jump to `now` included, is added to `closes_at_shift_s`,
 * so the announced window — the base of the accommodation (D8, #253) — does
 * not grow with it.
 */
export async function extendClosesAt(
  db: DbOrTx,
  id: string,
  seconds: number,
  now: Date,
  fromNow = false,
): Promise<EvaluationRecord | null> {
  const base = fromNow
    ? sql`greatest(${evaluations.closesAt}, ${now.toISOString()}::timestamptz)`
    : sql`${evaluations.closesAt}`;
  const [row] = await db
    .update(evaluations)
    .set({
      closesAt: sql`${base} + make_interval(secs => ${seconds})`,
      // Evaluated on the row as it was: the distance the end moves.
      closesAtShiftS: sql`${evaluations.closesAtShiftS} + round(extract(epoch from ${base} + make_interval(secs => ${seconds}) - ${evaluations.closesAt}))::int`,
      updatedAt: now,
    })
    .where(and(eq(evaluations.id, id), isNotNull(evaluations.closesAt)))
    .returning();
  return row ?? null;
}

/**
 * `live.extendUntil` (F-LIVE-11, ADR-086 amendment 2026-11-19): `closes_at`
 * moved to EXACTLY `until` by {@link extendClosesAt}, which adds the distance
 * to `closes_at_shift_s` (the announced window, D8, #253, does not grow).
 * Inside the caller's transaction: the row is locked `FOR UPDATE` until it
 * commits, and `check` (the caller's rule, which throws to refuse and returns
 * the end it validated) and the distance both read it as it stands then,
 * never as the request loaded it, so a "+5 min" landing in between can never
 * make the target overshoot.
 */
export async function moveClosesAtTo(
  tx: Tx,
  id: string,
  until: Date,
  now: Date,
  check: (locked: EvaluationRecord) => Date,
): Promise<{ row: EvaluationRecord | null; previousClosesAt: Date }> {
  const [locked] = await tx.select().from(evaluations).where(eq(evaluations.id, id)).for("update");
  if (!locked) throw new EvaluationError("not_found");
  const previousClosesAt = check(locked);
  const seconds = (until.getTime() - previousClosesAt.getTime()) / 1000;
  return { row: await extendClosesAt(tx, id, seconds, now), previousClosesAt };
}

/** `poll.setDisplay`: the poll switches and the feedback policy, moved together. */
export async function setPollSettings(
  db: DbOrTx,
  id: string,
  values: Required<Pick<typeof evaluations.$inferInsert, "settings" | "feedbackPolicy">>,
  now: Date,
): Promise<void> {
  await db
    .update(evaluations)
    .set({ ...values, updatedAt: now })
    .where(eq(evaluations.id, id));
}

/** `409 allow_drill_locked`: "Allow drill" is editable until the release, and never on a poll. */
export class AllowDrillLocked extends EvaluationError {
  constructor(reason: "released" | "poll") {
    super("allow_drill_locked", `Allow drill cannot change on this evaluation (${reason})`, { reason });
  }
}

/**
 * `drill`'s switch on an evaluation (ADR-041 §10, item 3): `settings.allowDrill`,
 * writable whatever the configuration lock says — attempts and a run do not
 * freeze it — until the release, whose cards it decides. The one write of
 * the settings outside {@link patchEvaluation}. A poll never has it.
 */
export async function setAllowDrill(
  db: DbOrTx,
  row: EvaluationRecord,
  allowDrill: boolean,
  now: Date,
): Promise<EvaluationRecord> {
  // The one rule (`@quiz/domain`); the conditional update below closes the
  // race with a release landing between the load and the write.
  if (!allowDrillWritable(row.mode, row.state)) {
    throw new AllowDrillLocked(row.mode === "poll" ? "poll" : "released");
  }
  const [updated] = await db
    .update(evaluations)
    .set({
      settings: sql`${evaluations.settings} || jsonb_build_object('allowDrill', ${allowDrill}::boolean)`,
      updatedAt: now,
    })
    .where(and(eq(evaluations.id, row.id), sql`${evaluations.state} <> 'released'`))
    .returning();
  if (!updated) throw new AllowDrillLocked("released");
  return updated;
}

/** `409 after_due_locked`: a poll has no practice (ADR-122, ADR-142). */
export class AfterDueLocked extends EvaluationError {
  constructor() {
    super("after_due_locked", "a poll takes no practice attempts");
  }
}

/**
 * The teacher's practice switch (ADR-122 §1, ADR-142 §1): `settings.afterDue`,
 * writable at ANY state — it is a visibility switch, not a frozen setting,
 * and the configuration lock does not apply to it. The second write of the
 * settings outside {@link patchEvaluation}, beside {@link setAllowDrill}. An
 * exercise or an exam; an exam's opens only under a stored feedback policy
 * that shows the key at the release (`afterDueRefusal`,
 * `422 practice_key_hidden`); the open rule re-checks the policy on every
 * read, so a policy changed since the load opens nothing.
 */
export async function setAfterDue(
  db: DbOrTx,
  row: EvaluationRecord,
  afterDue: "open" | "hidden",
  now: Date,
): Promise<EvaluationRecord> {
  const refusal = afterDueRefusal({ mode: row.mode, afterDue, feedback: storedFeedbackOf(row) });
  if (refusal === "mode") throw new AfterDueLocked();
  if (refusal === "key_hidden") throw new EvaluationError("practice_key_hidden");
  // On the mode judged: a poll never gets the key. A policy changed since
  // the load needs no lock — the open rule re-reads it on every read.
  const [updated] = await db
    .update(evaluations)
    .set({
      settings: sql`${evaluations.settings} || jsonb_build_object('afterDue', ${afterDue}::text)`,
      updatedAt: now,
    })
    .where(and(eq(evaluations.id, row.id), eq(evaluations.mode, row.mode)))
    .returning();
  if (!updated) throw new EvaluationError("not_found");
  return updated;
}

/**
 * `results.releaseResults`: the frozen grades (docs/05 §5.3) and the state
 * they imply. `contestationClosesAt` (ADR-139) is written only where none
 * is stored yet: the release that opens a window sets its instant once, and
 * a re-release never moves it.
 */
export async function setRelease(
  db: DbOrTx,
  id: string,
  release: { releasedAt: Date; releasedGrades: ReleasedGrades; contestationClosesAt: Date | null },
  now: Date,
): Promise<void> {
  const { contestationClosesAt, ...rest } = release;
  await db
    .update(evaluations)
    .set({
      ...rest,
      modifiedAfterRelease: false,
      state: "released",
      updatedAt: now,
      ...(contestationClosesAt === null
        ? {}
        : { contestationClosesAt: sql`coalesce(${evaluations.contestationClosesAt}, ${contestationClosesAt.toISOString()}::timestamptz)` }),
    })
    .where(eq(evaluations.id, id));
}

/**
 * ADR-139: the owner's two acts on a contestation window — close it now, or
 * move its closing instant to `closesAt` — on a RELEASED exam only, which
 * the UPDATE says again: `false` when no such row matched (the caller
 * refuses). The caller checked the policy and the instant.
 */
export async function setContestationWindow(db: DbOrTx, id: string, closesAt: Date, now: Date): Promise<boolean> {
  const rows = await db
    .update(evaluations)
    .set({ contestationClosesAt: closesAt, updatedAt: now })
    .where(and(eq(evaluations.id, id), eq(evaluations.mode, "exam"), isNotNull(evaluations.releasedAt)))
    .returning({ id: evaluations.id });
  return rows.length > 0;
}

/** `results.unreleaseResults`: the release pair, cleared (the state moves separately). */
export async function clearRelease(db: DbOrTx, id: string, now: Date): Promise<void> {
  await db
    .update(evaluations)
    .set({ releasedAt: null, releasedGrades: null, modifiedAfterRelease: false, updatedAt: now })
    .where(eq(evaluations.id, id));
}

/**
 * `results.publishCorrection` (ADR-050): stamps the instant the correction
 * of a running exercise was published. The caller has refused an exam and a
 * poll with a worded reason; the UPDATE says `exercise` again so that no other
 * caller can ever stamp an exam, and its other conditions make a close or a
 * second publication committing in between seen: `true` for
 * exactly the one call that published, `false` otherwise (already published,
 * or not running — the caller re-reads the row to say which).
 */
export async function setCorrectionPublished(db: DbOrTx, id: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(evaluations)
    .set({ correctionPublishedAt: now, updatedAt: now })
    .where(
      and(
        eq(evaluations.id, id),
        eq(evaluations.mode, "exercise"),
        isNull(evaluations.correctionPublishedAt),
        inArray(evaluations.state, [...CONFIG_LIVE_STATES]),
      ),
    )
    .returning({ id: evaluations.id });
  return rows.length > 0;
}

/** A grade read from the frozen snapshot rather than recomputed. */
export interface CachedGrade {
  points: number;
  totalPoints: number;
  grade: number;
}

/**
 * The grade of `userId`'s attempt as frozen in `released_grades`, while the
 * snapshot is still what the validated gradings say (docs/01 §5: the grade
 * "is cached when the results are released"; audit D-06).
 *
 * `null` means "compute it live": nothing is released, a correction landed
 * after the release (`modified_after_release`, F-GRADE-09 — the students see
 * the NEW grade), or the snapshot has no row for this student and attempt
 * (a seat that joined after the release, a teacher's own test, ADR-018).
 */
export function cachedGrade(
  evaluation: Pick<EvaluationRecord, "releasedAt" | "releasedGrades" | "modifiedAfterRelease">,
  userId: string,
  attemptId: string | null,
): CachedGrade | null {
  return cachedGrades(evaluation)(userId, attemptId);
}

/**
 * {@link cachedGrade} for many students of one evaluation: the snapshot is
 * parsed and indexed ONCE, and each lookup is then a map read.
 */
export function cachedGrades(
  evaluation: Pick<EvaluationRecord, "releasedAt" | "releasedGrades" | "modifiedAfterRelease">,
): (userId: string, attemptId: string | null) => CachedGrade | null {
  const none = () => null;
  if (evaluation.releasedAt === null || evaluation.modifiedAfterRelease) return none;
  const snapshot = ReleasedGrades.safeParse(evaluation.releasedGrades);
  if (!snapshot.success) return none;
  const { totalPoints } = snapshot.data;
  const rows = new Map(
    snapshot.data.rows.map((r) => [`${r.userId}:${r.attemptId}`, r] as const),
  );
  return (userId, attemptId) => {
    const row = rows.get(`${userId}:${attemptId}`);
    return row ? { points: row.points, totalPoints, grade: row.grade } : null;
  };
}

/**
 * F-GRADE-09: a correction landed after the release. Whether the evaluation
 * IS released is read by the UPDATE itself, not from a record the caller
 * loaded earlier: a release or a withdrawal that commits in between is seen
 * (the row lock makes PostgreSQL re-check the predicate). Returns whether the
 * evaluation was released, i.e. whether the flag now stands.
 */
export async function setModifiedAfterRelease(db: DbOrTx, id: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(evaluations)
    .set({ modifiedAfterRelease: true, updatedAt: now })
    .where(and(eq(evaluations.id, id), isNotNull(evaluations.releasedAt)))
    .returning({ id: evaluations.id });
  return rows.length > 0;
}

/**
 * The same flag, raised by the grading writer for every RELEASED evaluation
 * that owns one of `attemptIds`, in the writer's own transaction (audit D-06
 * review): a validated grading changes a published grade whoever wrote it —
 * a teacher, the automatic pass or the runner job — and the frozen
 * `released_grades` stops being served the moment it does (`cachedGrade`).
 * One conditional UPDATE: nothing released, nothing written.
 */
export async function flagReleasedEvaluationsOf(
  db: DbOrTx,
  attemptIds: readonly string[],
  now: Date,
): Promise<void> {
  if (attemptIds.length === 0) return;
  await db
    .update(evaluations)
    .set({ modifiedAfterRelease: true, updatedAt: now })
    .where(
      and(
        isNotNull(evaluations.releasedAt),
        eq(evaluations.modifiedAfterRelease, false),
        inArray(
          evaluations.id,
          db
            .select({ id: attempts.evaluationId })
            .from(attempts)
            // A practice attempt's grading (ADR-122) changes no published grade.
            .where(and(inArray(attempts.id, [...attemptIds]), officialAttempt)),
        ),
      ),
    );
}

/**
 * The claim of `grading_ready` (#286): true for exactly one caller per
 * completed grid. Refused before the close — a retake graded alone mid-run
 * (ADR-025) completes nothing — and read by the UPDATE
 * itself, so the state and the marker are those of the row NOW, not those
 * of a record the caller loaded when its job started. A closed evaluation
 * never runs again (`closed → draft` needs no attempt, and clears the
 * marker), so a claim taken is always the claim of the current close.
 */
export async function claimGradingReady(db: DbOrTx, id: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(evaluations)
    .set({ gradingReadyAt: now })
    .where(
      and(
        eq(evaluations.id, id),
        isNull(evaluations.gradingReadyAt),
        // After the close (`OVER_STATES`): the states the migration `0033_grading_ready_claim` backfills.
        inArray(evaluations.state, [...OVER_STATES]),
      ),
    )
    .returning({ id: evaluations.id });
  return rows.length > 0;
}

/**
 * Gives the evaluation its `grading_ready` again: a re-grade empties an
 * item's cells, and the pass that fills them completes a new grid. Called in
 * the re-grade's own transaction.
 */
export async function clearGradingReady(db: DbOrTx, id: string): Promise<void> {
  await db.update(evaluations).set({ gradingReadyAt: null }).where(eq(evaluations.id, id));
}

/**
 * A regrade onto another published version of the same question (F-GRADE-06).
 * `evaluation_items` has no `updatedAt` of its own.
 */
export async function retargetItemVersion(
  db: DbOrTx,
  itemId: string,
  questionVersionId: string,
): Promise<void> {
  await db
    .update(evaluationItems)
    .set({ questionVersionId })
    .where(eq(evaluationItems.id, itemId));
}
