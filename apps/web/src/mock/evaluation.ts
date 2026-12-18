/** Section 3 of the mock — see `index.ts` for the layout. */
import {
  DEFAULT_MCQ_SCORE_POLICY,
  countsAsCompleted, providedDocumentsAllowedFor,
  trustedClientsOf,
  evaluationDeletionRole,
  evaluationTotal,
  configLock,
  isConfigEditable,
  isFeedbackAllowed,
  itemListLock,
  reorderEvaluationItems,
  missingTimingFields,
  modeChangeable,
  defaultRetakesFor,
  retakesAfterModeChange,
  retakesAllowedFor,
  type RetakePolicy,
  patchFieldWritable,
  feedbackWhenFor,
  drillAllowedOn,
  afterDueOpen,
  afterDueRefusal,
  type AfterDueSetting,
  pastTiming,
  poolRoleAllows,
  round2,
  clockChoiceOf,
  type ClockSettings,
  textOnRemoval,
  evaluationHoldsStudentWork,
  paperEntryRefusal,
  printRefusalFor,
  paperVariantsLocked,
  variantCountRefusal,
  variesOnPaper,
  audienceRefusal,
  isEvaluationOver,
  requestedAudience,
} from "@quiz/domain";
import type {
  EvaluationTiming,
  FeedbackWhen,
  LobbyName,
  McqScorePolicy,
} from "@quiz/domain";
import {
  FeedbackPolicy,
  EvaluationSettings,
  type DocumentUse,
  type EvaluationExports,
  type IntegrityIncident,
} from "@quiz/contracts";
import { documentTypes, handoutTypes } from "virtual:mock-print-types";
// This module fills `documentHolders`, so `library.ts` reads the selections without importing it.
import { documentHolders, mockProvided } from "./library";
import {
  MockError,
  MockPayload,
  flags,
  iso,
  on,
  refuse,
} from "./runtime";
import {
  MockQuestion,
  categories,
  coursePools,
  isKeyless,
  itemDefaultPoints,
  poolOr404,
  poolSummary,
  questionOr404,
  questions,
  solutionOf,
} from "./pool";
import {
  classroomRoster,
  classroomWork,
  courses,
  roomOr404,
  rooms,
  templateCount,
} from "./org";
import {
  me,
} from "./session";
import { conceptRefs } from "./concept";
import { answerOf, studentConfigOf } from "./evaluationAnswers";
import {
  type MockEvaluation,
  type MockItem,
  type MockRowState,
  evaluations,
  frozenVersion,
  itemQuestion,
  latestNumber,
  makeEvaluation,
  poolQuestion,
  retakesOnMock,
  stale,
  uuid,
} from "./evaluationFixtures";

export { RICH_LONG_ANSWER, RICH_SHORT_ANSWER, summaryOf } from "./evaluationAnswers";
export {
  type MockEvaluation,
  type MockItem,
  EVAL_ROOM,
  RETAKE_DRAFT_ID,
  SCHEDULED_DRAFT_ID,
  TEMPLATE_INSTANCE_ID,
  evaluations,
  frozenVersion,
  itemQuestion,
  latestNumber,
  makeEvaluation,
  makeRows,
  mockRate,
  mockVerdict,
  stale,
  uuid,
} from "./evaluationFixtures";

/** The stored retake rule of `e`, written, or removed when `undefined`. */
function setRetakes(e: MockEvaluation, retakes: RetakePolicy | undefined): void {
  const { retakes: _old, ...rest } = e.settings;
  e.settings = retakes === undefined ? rest : { ...rest, retakes };
}

/** `createEvaluation`'s rule: a new exercise takes several attempts (ADR-025 §2, amended 2026-12-12). */
export function withCreationRetakes(e: MockEvaluation): MockEvaluation {
  setRetakes(e, defaultRetakesFor(e.mode));
  return e;
}

/** The running evaluation is the one the fake stream keeps moving. */
const runningEvaluation = () => evaluations.find((e) => e.state === "running") ?? null;

/**
 * Mock-only affordance: an evaluation is addressable by its STATE as well as
 * by its id, so `/evaluations/running/live` and `/evaluations/lobby` are
 * stable URLs for the screenshot script and for a quick look. The real API
 * only knows uuids, and so does every id the mock puts on the wire.
 */
export const aliased = new Map<string, string>();
export const findEvaluation = (key: string): MockEvaluation | null => {
  const byId = evaluations.find((x) => x.id === key);
  if (byId) return byId;
  // An alias is resolved ONCE and then pinned to the evaluation it found.
  // Otherwise pausing `/evaluations/running/live` moves that evaluation out
  // of the `running` state, the next request on the same URL matches nothing,
  // and the dashboard that just issued the command gets a 404 (W17).
  const pinned = aliased.get(key);
  if (pinned !== undefined) return evaluations.find((x) => x.id === pinned) ?? null;
  const byState = evaluations.find((x) => x.state === key) ?? null;
  if (byState) aliased.set(key, byState.id);
  return byState;
};

export const evaluationOr404 = (id: string) => {
  const e = findEvaluation(id);
  if (!e) throw new MockError(404, "Evaluation not found");
  return e;
};

/** The server's total: bonus and neutralized items left out (ADR-052, ADR-108). */
export const totalPointsOf = (e: MockEvaluation) => evaluationTotal(e.items);
const attemptCountOf = (e: MockEvaluation) => e.rows.filter((r) => r.attemptId !== null).length;
/** Like the server: the staff's rehearsals do not count (ADR-068 §3). */
const deletionRoleOf = (e: MockEvaluation) =>
  evaluationDeletionRole({
    mode: e.mode,
    released: e.releasedAt !== null,
    correctionPublished: e.correctionPublishedAt !== null,
    studentAttempts: e.rows.filter((r) => !r.staff && r.attemptId !== null).length,
  });

/** Like the server (ADR-141): a student's attempt, or the release, of an exam or an exercise; never a poll. */
const startedOf = (e: MockEvaluation) => e.rows.filter((r) => !r.staff && r.attemptId !== null).length;
const holdsStudentWorkOf = (e: MockEvaluation) =>
  evaluationHoldsStudentWork({ mode: e.mode, released: e.releasedAt !== null, attemptsWithWork: startedOf(e), scoreMarks: 0 });
classroomWork.push((classroomId) => {
  const held = evaluations.filter((e) => e.classroomId === classroomId && holdsStudentWorkOf(e));
  return {
    evaluations: held.length,
    projects: 0,
    attempts: held.reduce((n, e) => n + startedOf(e), 0),
    gradedRepos: 0,
    marks: 0,
    released: held.filter((e) => e.releasedAt !== null).length,
  };
});

/** The stored practice switch (ADR-122), absent when unset. */
const afterDueOf = (e: MockEvaluation): AfterDueSetting | undefined =>
  e.settings["afterDue"] === "open" || e.settings["afterDue"] === "hidden" ? e.settings["afterDue"] : undefined;

export const toEvaluation = (e: MockEvaluation) => ({
  id: e.id,
  classroomId: e.classroomId,
  title: e.title,
  mode: e.mode,
  state: e.state,
  settings: e.settings,
  // The server's `drillAllowed` (ADR-041 §2): the setting, else the mode's default.
  allowDrill:
    e.mode !== "poll" &&
    (typeof e.settings["allowDrill"] === "boolean" ? e.settings["allowDrill"] : e.mode === "exercise"),
  // The server's `practiceOpen` (ADR-122, ADR-124, ADR-142): the switch, else
  // the mode's default, and an exam's under its stored policy.
  afterDueOpen: afterDueOpen({
    mode: e.mode,
    afterDue: afterDueOf(e),
    safeExamBrowser: e.settings["safeExamBrowser"] === true,
    kiosk: e.settings["kiosk"] === true,
    feedback: FeedbackPolicy.parse(e.feedbackPolicy),
  }),
  gradingScale: e.gradingScale,
  feedbackPolicy: e.feedbackPolicy,
  mcqPolicy: e.mcqPolicy,
  opensAt: e.opensAt,
  closesAt: e.closesAt,
  durationS: e.durationS,
  accessCode: e.accessCode,
  ipAllowlist: e.ipAllowlist,
  startedAt: e.startedAt,
  pausedAt: e.pausedAt,
  closedAt: e.closedAt,
  releasedAt: e.releasedAt,
  correctionPublishedAt: e.correctionPublishedAt,
  modifiedAfterRelease: e.modifiedAfterRelease,
  contestationClosesAt: e.contestationClosesAt,
  createdAt: e.createdAt,
  originRevision: e.originRevision,
  // ADR-152: a flag beside the list, as on the server.
  partialAudience: audienceOf(e) !== null,
  makeupOf: e.makeupOf ?? null,
});

/** ADR-152: the ids of a classroom's student lines, the staff seats left out (always in, never listed). */
export const studentLineIds = (classroomId: string): string[] =>
  classroomRoster(classroomId).filter((s) => !s.staff).map((s) => s.id);

/** ADR-152: the stored audience, the lines that left the roster dropped (the server's cascade). */
export function audienceOf(e: MockEvaluation): string[] | null {
  if (e.audience == null) return null;
  const lines = new Set(studentLineIds(e.classroomId));
  return e.audience.filter((id) => lines.has(id));
}

/** ADR-152: the person icon's count; null for the whole classroom. */
export const audienceCountOf = (e: MockEvaluation): number | null => audienceOf(e)?.length ?? null;

/** ADR-152 §4: its make-ups that share a question with it and are not over. */
const openMakeupsOf = (e: MockEvaluation) =>
  evaluations
    .filter(
      (x) =>
        x.makeupOf === e.id &&
        !isEvaluationOver(x.state) &&
        x.items.some((i) => e.items.some((j) => j.questionId === i.questionId)),
    )
    .map((x) => ({ id: x.id, title: x.title, state: x.state }));

/**
 * THE template of an instance, as the server reads it (F-EVAL-26): its
 * origin, provided it is a template of the classroom's own course — what the
 * badge's revision and the pull both go through.
 */
export function templateOfInstance(e: MockEvaluation): MockTemplate | null {
  const courseId = rooms.find((r) => r.id === e.classroomId)?.courseId;
  return templates.find((x) => x.id === e.originTemplateId && x.courseId === courseId) ?? null;
}

const templateRevisionOf = (e: MockEvaluation): number | null => templateOfInstance(e)?.revision ?? null;

/**
 * The server's `inLinkedPool` (F-EVAL-01): the item's question sits in a pool
 * the course links. A question with no pool left is as unlinked as one whose
 * pool left the course.
 */
export function inLinkedPool(item: MockItem, courseId: string): boolean {
  return linkedQuestion(poolQuestion(item), courseId);
}

function linkedQuestion(q: MockQuestion | null, courseId: string): q is MockQuestion {
  return q !== null && (coursePools[courseId] ?? []).includes(q.poolId);
}

/** Who drives its clock, read back from its settings as the server does (#857). */
export const clockOf = (e: MockEvaluation) => clockChoiceOf(e.settings as Pick<ClockSettings, "timing" | "lobby">).mode;

const evaluationSummary = (e: MockEvaluation) => ({
  id: e.id,
  classroomId: e.classroomId,
  title: e.title,
  mode: e.mode,
  state: e.state,
  itemCount: e.items.length,
  totalPoints: totalPointsOf(e),
  attemptCount: attemptCountOf(e),
  // Like the server: the students who took it, never a staff seat (ADR-018).
  participantCount: e.rows.filter((r) => !r.staff && r.attemptId !== null).length,
  deletionRole: deletionRoleOf(e),
  holdsStudentWork: holdsStudentWorkOf(e),
  clock: clockOf(e),
  opensAt: e.opensAt,
  closesAt: e.closesAt,
  startedAt: e.startedAt,
  createdAt: e.createdAt,
  originRevision: e.originRevision,
  templateRevision: templateRevisionOf(e),
  audienceCount: audienceCountOf(e),
});

/**
 * The reader's own seat and test attempt (ADR-018). The seat is read off the
 * classroom roster, exactly as the server reads it off `enrollments`, so
 * clicking "Join as student" here really changes what the button does next.
 */
const selfOf = (e: MockEvaluation) => {
  const seat = (rooms.find((r) => r.id === e.classroomId)?.roster ?? []).find(
    (s) => me !== null && s.email.toLowerCase() === me.email.toLowerCase(),
  );
  return {
    seat: seat !== undefined,
    staffSeat: seat?.staff ?? false,
    attemptId: e.rows.find((r) => r.staff)?.attemptId ?? null,
  };
};

/**
 * The launch checklist's roster counts (#152), read off the classroom roster
 * as the server reads `enrollments`: class seats only for the two flags, and
 * the lobby ring's denominator — the class plus the staff seats that took an
 * attempt — for `enrolled`.
 */
const rosterOf = (e: MockEvaluation) => {
  const seats = (rooms.find((r) => r.id === e.classroomId)?.roster ?? []).filter((s) => !s.staff);
  return {
    enrolled: seats.length + e.rows.filter((r) => r.staff && r.attemptId !== null).length,
    unlinked: seats.filter((s) => s.userId === null).length,
    conflicts: seats.filter((s) => s.conflictFlag).length,
  };
};

/** Publication and deprecation can both change while the item stays frozen. */
export function itemRow(item: MockItem) {
  const q = poolQuestion(item);
  return {
    ...item,
    difficulty: q?.difficulty ?? 2,
    latestVersionNumber: latestNumber(item, q),
    deprecated: Boolean(frozenVersion(item, q)?.deprecatedAt),
  };
}

/** What an item list says about itself, for an evaluation and a template alike. */
export const itemListFacts = (e: MockEvaluation) => ({
  concepts: Object.fromEntries(
    e.items.map((i) => [i.questionId, conceptRefs(poolQuestion(i)?.concepts ?? [])]),
  ),
  totalPoints: totalPointsOf(e),
  staleItems: e.items.filter(stale).map((i) => i.id),
  // Like the server: the questions whose pool this reader may write (#127).
  editableQuestionIds: e.items.flatMap((i) => {
    const q = poolQuestion(i);
    return q && q.poolId && poolRoleAllows(poolSummary(poolOr404(q.poolId)).role, "contributor") ? [q.id] : [];
  }),
});

export const evaluationDetail = (e: MockEvaluation) => ({
  evaluation: toEvaluation(e),
  items: e.items.map(itemRow),
  ...itemListFacts(e),
  attemptCount: attemptCountOf(e),
  // Like the server: the students who took it, never a staff seat (ADR-018).
  participantCount: e.rows.filter((r) => !r.staff && r.attemptId !== null).length,
  deletionRole: deletionRoleOf(e),
  holdsStudentWork: holdsStudentWorkOf(e),
  editable: isConfigEditable(e.state, attemptCountOf(e)),
  closesAtShiftS: e.closesAtShiftS ?? 0,
  self: selfOf(e),
  roster: rosterOf(e),
  templateRevision: templateRevisionOf(e),
  courseId: rooms.find((r) => r.id === e.classroomId)?.courseId ?? "",
  exports: exportsOf(e),
  documents: mockProvided(mockCourseOf(e), e.documents),
  audience: audienceOf(e),
  openMakeups: openMakeupsOf(e),
});

/** The course of an evaluation, or of a template's shell (which no classroom holds). */
export const mockCourseOf = (e: MockEvaluation): string =>
  rooms.find((r) => r.id === e.classroomId)?.courseId ?? templates.find((x) => x.shell === e)?.courseId ?? "";

const exportsOf = (e: MockEvaluation): EvaluationExports => {
  const types = e.items.map((item) => item.type);
  const document = printRefusalFor(e.mode, types, (type) => documentTypes.has(type));
  const handout = printRefusalFor(e.mode, types, (type) => handoutTypes.has(type));
  return { document, handout, paper: paperEntryRefusal(e, () => handout)?.code ?? null, variants: mockVariants(e) };
};

/** Like the server's `paperVariantsState` (ADR-148): the count, whether papers can differ, whether they are fixed. */
export const mockVariants = (e: MockEvaluation): EvaluationExports["variants"] => ({
  count: e.paperVariants ?? 1,
  varies: variesOnPaper(
    { shuffleItems: e.settings["shuffleItems"] === true, shuffleChoices: e.settings["shuffleChoices"] === true },
    e.items.some((item) => (frozenVersion(item)?.variables?.rows.length ?? 0) > 0),
  ),
  locked: paperVariantsLocked(e.state),
});

/** Whether the evaluation keeps the integrity journal (`integrityJournalOn`). */
const journalOnMock = (e: MockEvaluation) => e.mode !== "poll" && e.settings["logVisibility"] === true;

/**
 * The integrity incidents of one row (ADR-088 §7), deterministic by its
 * place in the class: most rows have none; a few left the page once, one
 * twice with a paste between, one is away right now.
 */
function mockIncidents(e: MockEvaluation, row: MockRowState): IntegrityIncident[] {
  if (row.attemptId === null || row.staff || !journalOnMock(e)) return [];
  const index = e.rows.indexOf(row);
  // A few students, each at their own moment.
  const shift = index * 23_000;
  switch (index % 8) {
    case 1:
      return [{ kind: "left", at: iso(-9 * 60_000 - shift), durationMs: 42_000 }];
    case 3:
      return [
        { kind: "left", at: iso(-14 * 60_000 - shift), durationMs: 125_000 },
        { kind: "paste", at: iso(-11 * 60_000 - shift), length: 312, afterFocusLoss: true },
        { kind: "left", at: iso(-4 * 60_000 - shift), durationMs: 6_000 },
      ];
    case 6:
      return row.state === "in_progress" ? [{ kind: "left", at: iso(-37_000), durationMs: null }] : [];
    default:
      return [];
  }
}

/** `GET /evaluations/:id/incidents`: every row's incidents, in time order. */
export const evaluationIncidents = (e: MockEvaluation) => ({
  incidents: e.rows
    .flatMap((row) =>
      mockIncidents(e, row).map((incident) => ({
        attemptId: row.attemptId!,
        userId: row.userId,
        displayName: row.displayName,
        pseudonym: row.pseudonym,
        incident,
      })),
    )
    .sort((a, b) => Date.parse(a.incident.at) - Date.parse(b.incident.at)),
  serverNow: iso(0),
});

export const dashboardView = (e: MockEvaluation, includeAnswers: boolean) => {
  // Every denominator is the CLASS: a teacher's own test walk is a row and
  // not a total (ADR-018).
  const classRows = e.rows.filter((r) => !r.staff);
  const started = classRows.filter((r) => r.attemptId !== null).length;
  return {
    evaluation: {
      id: e.id,
      state: e.state,
      startedAt: e.startedAt,
      pausedAt: e.pausedAt,
      closesAt: e.closesAt,
      serverNow: iso(0),
      // The server's `reopenRefusal`: retakes on, or the correction published.
      reopenable: !retakesOnMock(e) && e.correctionPublishedAt === null,
      journalOn: journalOnMock(e),
      // The server draws one per evaluation; the mock shows a fixed one (`?seb=1` too).
      sebUnlockPassword: flags.seb || trustedClientsOf(e.mode, e.settings).includes("seb") ? "cde234" : null,
    },
    items: e.items.map((i) => ({
      id: i.id,
      position: i.position,
      points: i.points,
      type: i.type,
      internalName: i.internalName,
      milestone: i.milestone,
    })),
    rows: e.rows.map((r) => ({
      ...r,
      cells: r.cells.map((c) => ({ ...c, summary: includeAnswers ? c.summary : null })),
      incidents: mockIncidents(e, r).length,
      origin: r.origin ?? ("digital" as const),
    })),
    totals: e.items.map((item) => {
      const done = classRows.filter((r) => {
        const status = r.cells.find((c) => c.itemId === item.id)?.status;
        return status !== undefined && countsAsCompleted(status);
      }).length;
      const graded = classRows
        .map((r) => r.cells.find((c) => c.itemId === item.id))
        .filter((c) => c?.verdict != null);
      const rate =
        graded.length === 0
          ? null
          : round2(
              graded.reduce((sum, c) => sum + (c!.rate ?? 0), 0) / graded.length,
            );
      return {
        itemId: item.id,
        completion: started === 0 ? 0 : round2(done / started),
        successRate: rate,
        provisional: rate !== null,
      };
    }),
  };
};

export const attemptInspect = (e: MockEvaluation, attemptId: string) => {
  const row = e.rows.find((r) => r.attemptId === attemptId);
  if (!row) throw new MockError(404, "Attempt not found");
  // The seed the row's cells were summarised with (`makeRows`), so the paper
  // read here is the answer the cell's glyph and its tooltip describe.
  const rowIndex = e.rows.indexOf(row);
  return {
    attempt: {
      id: attemptId,
      userId: row.userId,
      displayName: row.displayName,
      pseudonym: row.pseudonym,
      state: row.state,
      startedAt: e.startedAt,
      deadlineAt: row.deadlineAt,
      submittedAt: row.state === "submitted" ? iso(-60_000) : null,
      origin: row.origin ?? ("digital" as const),
      supersededBy: null,
    },
    items: e.items.flatMap((item, i) => {
      const q = itemQuestion(item);
      if (q === null) return [];
      const cell = row.cells.find((c) => c.itemId === item.id);
      return [{
        item: {
          id: item.id,
          position: item.position,
          points: item.points,
          type: item.type,
          internalName: item.internalName,
        },
        studentConfig: studentConfigOf(q),
        answer:
          cell && (cell.status === "in_progress" || cell.status === "done")
            ? answerOf(q, rowIndex + i)
            : null,
        revision: cell?.revision ?? 0,
        markedDone: cell?.status === "done",
        skipped: cell?.status === "skipped",
        solution: solutionOf(q),
      }];
    }),
    events: [{ kind: "visibility" as const, at: iso(-120_000), details: null }],
    incidents: mockIncidents(e, row),
    serverNow: iso(0),
  };
};

/**
 * F-DASH-07: one question's answers for the class, read from the same papers
 * the inspector reads — so a card says what the cell and its paper say.
 */
export const itemAnswers = (e: MockEvaluation, itemId: string) => {
  const item = e.items.find((i) => i.id === itemId);
  if (!item) throw new MockError(404, "Item not found");
  const answers = e.rows.flatMap((row) => {
    if (row.attemptId === null) return [];
    const entry = attemptInspect(e, row.attemptId).items.find((i) => i.item.id === itemId);
    if (!entry) return [];
    const { item: _item, markedDone: _done, ...answer } = entry;
    return [{ attemptId: row.attemptId, ...answer }];
  });
  return {
    item: {
      id: item.id,
      position: item.position,
      points: item.points,
      type: item.type,
      internalName: item.internalName,
    },
    answers,
    serverNow: iso(0),
  };
};

// --- Routes: evaluations --------------------------------------------------

on("GET", "/app/api/classrooms/:id/evaluations", (m) =>
  evaluations.filter((e) => e.classroomId === m.groups!.id).map(evaluationSummary),
);
on("POST", "/app/api/classrooms/:id/evaluations", (m, body) => {
  const e = makeEvaluation(
    roomOr404(m.groups!.id!).id,
    String(body.title),
    "draft",
    0,
    {
      mode: (body.mode as MockEvaluation["mode"]) ?? "exam",
      // Seeded from the creator's preference, exactly like `createEvaluation`.
      mcqPolicy: me?.mcqPolicy ?? DEFAULT_MCQ_SCORE_POLICY,
    },
  );
  withCreationRetakes(e);
  evaluations.push(e);
  return toEvaluation(e);
});
on("GET", "/app/api/evaluations/:id", (m) => evaluationDetail(evaluationOr404(m.groups!.id!)));

// ADR-148: the paper's variants, their count and Redraw, held by the server's rules.
on("PUT", "/app/api/evaluations/:id/paper-variants", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  const state = mockVariants(e);
  const to = Number(body.count);
  const refusal = variantCountRefusal(state.count, to, { varies: state.varies, locked: state.locked });
  if (refusal === "variants_identical") throw new MockPayload(422, { error: refusal, message: "nothing varies" });
  if (refusal) throw new MockPayload(409, { error: refusal, message: "the variants are fixed since the exam opened" });
  e.paperVariants = to;
  return evaluationDetail(e);
});
on("POST", "/app/api/evaluations/:id/paper-variants/redraw", (m) => {
  const e = evaluationOr404(m.groups!.id!);
  if (mockVariants(e).locked) throw new MockPayload(409, { error: "variants_locked", message: "the variants are fixed since the exam opened" });
  return evaluationDetail(e);
});

// ADR-122, ADR-142: practice after the due date, its own writer, editable at any state.
on("PUT", "/app/api/evaluations/:id/after-due", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  const afterDue = body.afterDue === "open" ? "open" : "hidden";
  const refusal = afterDueRefusal({ mode: e.mode, afterDue, feedback: FeedbackPolicy.parse(e.feedbackPolicy) });
  if (refusal === "mode") {
    throw new MockPayload(409, { error: "after_due_locked", message: "a poll takes no practice attempts" });
  }
  if (refusal === "key_hidden") {
    throw new MockPayload(422, { error: "practice_key_hidden", message: "an exam's practice needs its correction at the release" });
  }
  e.settings["afterDue"] = afterDue;
  return evaluationDetail(e);
});
/** The picker's pools: the course's own, like the server (F-EVAL-01), by name. */
export const coursePoolList = (courseId: string) =>
  (coursePools[courseId] ?? [])
    .map((id) => poolSummary(poolOr404(id)))
    .sort((a, b) => a.name.localeCompare(b.name));

on("GET", "/app/api/evaluations/:id/pools", (m) =>
  coursePoolList(roomOr404(evaluationOr404(m.groups!.id!).classroomId).courseId),
);
on("PATCH", "/app/api/evaluations/:id", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  // #86: what a patch may touch is the domain's `configLock`, as on the server.
  const lock = configLock(e.state, attemptCountOf(e));
  // ADR-092: the mode has its own cutoff and code.
  if (body.mode !== undefined && body.mode !== e.mode && !modeChangeable(e.mode, e.state, attemptCountOf(e))) {
    throw new MockPayload(409, { error: "mode_frozen", message: "the mode can no longer change (ADR-092)" });
  }
  // ADR-025 §2 (amended 2026-11-27): a running exercise's settings may carry
  // a widened retake rule, and nothing else changed, as on the server.
  const stored = () => EvaluationSettings.parse(e.settings);
  const merged = () => ({ stored: stored(), next: EvaluationSettings.parse({ ...stored(), ...(body.settings as object) }) });
  if (Object.keys(body).some((k) => k !== "mode" && k !== "audience" && !patchFieldWritable(lock, e.mode, k, merged))) {
    throw new MockPayload(
      409,
      lock === "running"
        ? {
            error: "running_locked",
            message: "the evaluation is running: its configuration is locked until it closes",
          }
        : { error: "locked", message: "an attempt exists: the structure is frozen" },
    );
  }
  // A poll's feedback moves with its reveal, through the poll route only (#86).
  if (e.mode === "poll" && body.feedbackPolicy !== undefined) {
    throw new MockPayload(409, {
      error: "poll_feedback_locked",
      message: "a poll's feedback follows its reveal: use the poll's reveal route",
    });
  }
  assertConfigPatch(e, body);
  assertDocuments(roomOr404(e.classroomId).courseId, body);
  const audience = Array.isArray(body.audience) ? assertAudience(e, body.audience as string[]) : undefined;
  applyConfigPatch(e, body);
  if (audience !== undefined) e.audience = audience;
  if ("opensAt" in body) e.opensAt = body.opensAt as string | null;
  if ("closesAt" in body) e.closesAt = body.closesAt as string | null;
  // Like the server: a timing set from the configuration is the announced one again (D8, #253).
  if ("opensAt" in body || "closesAt" in body) e.closesAtShiftS = 0;
  return evaluationDetail(e);
});

/**
 * ADR-152 §6: the audience a patch asks for, judged as the server judges it
 * (`audienceRefusal`): known non-staff lines of the classroom, an exam's
 * only, free in draft and scheduled, widen-only while open, frozen once over.
 */
function assertAudience(e: MockEvaluation, ids: string[]): string[] | null {
  const after = requestedAudience(ids);
  const lines = new Set(studentLineIds(e.classroomId));
  if (after !== null && after.some((id) => !lines.has(id))) {
    throw new MockPayload(422, { error: "audience_unknown", message: "a line is not one of the classroom's students" });
  }
  const refusal = audienceRefusal({ mode: e.mode, state: e.state, before: audienceOf(e), after });
  if (refusal) {
    throw new MockPayload(refusal === "audience_exam_only" ? 422 : 409, { error: refusal, message: `audience refused: ${refusal}` });
  }
  return after === null ? null : [...after];
}

/**
 * The server's refusals of a configuration patch that do not depend on a run
 * (F-EVAL-15, F-EVAL-11): an evaluation's and a template's alike.
 */
export function assertConfigPatch(e: MockEvaluation, body: Record<string, unknown>): void {
  // ADR-144 §7: a poll provides no documents, an empty list excepted.
  if (Array.isArray(body.documents) && body.documents.length > 0 && !providedDocumentsAllowedFor(e.mode)) {
    throw new MockPayload(422, { error: "documents_not_allowed", message: "a poll provides no documents (ADR-144)" });
  }
  const settings = body.settings as
    | { lobby?: LobbyName; retakes?: { enabled?: boolean } }
    | undefined;
  // ADR-079: a poll has no conditions, as on the server.
  if (e.mode === "poll" && Array.isArray(body.settings && (body.settings as { conditions?: unknown }).conditions)) {
    if (((body.settings as { conditions: unknown[] }).conditions).length > 0) {
      throw new MockPayload(422, {
        error: "conditions_not_allowed",
        message: `an evaluation of mode "${e.mode}" has no conditions (ADR-079)`,
      });
    }
  }
  // ADR-092: every gate runs against the mode the write leaves behind.
  const mode = (body.mode as MockEvaluation["mode"] | undefined) ?? e.mode;
  // F-EVAL-15: an exam takes one attempt, as on the server. A change of mode
  // drops a stored rule that is on (`applyConfigPatch`), so only the patch's
  // own rule can be refused.
  if (settings?.retakes?.enabled === true && !retakesAllowedFor(mode)) {
    throw new MockPayload(422, {
      error: "retakes_not_allowed",
      message: `an evaluation of mode "${mode}" takes one attempt (F-EVAL-15)`,
    });
  }
  const feedback = body.feedbackPolicy as { when?: FeedbackWhen } | undefined;
  // F-EVAL-11: the server refuses `immediate` on an exam (`isFeedbackAllowed`),
  // and writes nothing. A change of mode brings its own fallback
  // (`applyConfigPatch`), unless the patch chose a policy.
  if (feedback?.when !== undefined || settings?.lobby !== undefined) {
    const lobby = settings?.lobby ?? (e.settings as { lobby: LobbyName }).lobby;
    const when = feedback?.when ?? (e.feedbackPolicy as { when: FeedbackWhen }).when;
    if (!isFeedbackAllowed({ mode, lobby }, when)) {
      throw new MockPayload(422, {
        error: "feedback_not_allowed",
        message: `feedback "${when}" is not allowed for an exam (F-EVAL-11)`,
      });
    }
  }
}

/** ADR-144 §7: every selected document is one of the course's, else the server's `422 document_unknown`. */
export function assertDocuments(courseId: string, body: Record<string, unknown>): void {
  if (!Array.isArray(body.documents)) return;
  const known = new Set(mockProvided(courseId, body.documents as string[]).map((d) => d.id));
  if ((body.documents as string[]).some((id) => !known.has(id))) {
    throw new MockPayload(422, { error: "document_unknown", message: "a selected document is not in this course's library" });
  }
}

/**
 * ADR-144 §7: the evaluations and templates that provide a document — what
 * the library mock's `usedBy` and its delete refusal read.
 */
function mockDocumentUses(documentId: string): DocumentUse[] {
  return [
    ...evaluations
      .filter((e) => e.documents.includes(documentId))
      .map((e) => ({ evaluationId: e.id, title: e.title, state: e.state, template: false })),
    ...templates
      .filter((x) => x.shell.documents.includes(documentId))
      .map((x) => ({ evaluationId: x.id, title: x.shell.title, state: "draft" as const, template: true })),
  ];
}

/** A deleted document leaves every selection, by the database's cascade. */
function dropMockDocument(documentId: string): void {
  for (const e of [...evaluations, ...templates.map((x) => x.shell)]) {
    e.documents = e.documents.filter((id) => id !== documentId);
  }
}

// The library mock reads both through its hook (`documentHolders`, `mock/library.ts`).
documentHolders.uses = mockDocumentUses;
documentHolders.drop = dropMockDocument;

/** The fields an evaluation and a template share, written. */
export function applyConfigPatch(e: MockEvaluation, body: Record<string, unknown>): void {
  if (typeof body.title === "string") e.title = body.title;
  if (Array.isArray(body.documents)) e.documents = [...(body.documents as string[])];
  // ADR-092: only the forced consequences, no preset (the server's rule).
  const modeChanged = typeof body.mode === "string" && body.mode !== e.mode; // the single no-op exemption
  const from = e.mode;
  if (modeChanged) e.mode = body.mode as MockEvaluation["mode"];
  // ADR-092 (amended 2026-12-12): the stored retake rule follows the mode, before the patch's own.
  if (modeChanged) setRetakes(e, retakesAfterModeChange(e.mode, (e.settings as { retakes?: RetakePolicy }).retakes));
  if (body.settings) e.settings = { ...e.settings, ...(body.settings as object) };
  // The drill is frozen at what the old mode gave it, unless the patch set it.
  if (modeChanged) {
    const { allowDrill } = e.settings as { allowDrill?: boolean };
    e.settings = { ...e.settings, allowDrill: drillAllowedOn(from, allowDrill) };
  }
  const feedback = body.feedbackPolicy as { when?: FeedbackWhen } | undefined;
  if (body.feedbackPolicy || modeChanged) {
    const merged = { ...e.feedbackPolicy, ...((body.feedbackPolicy as object | undefined) ?? {}) } as { when: FeedbackWhen };
    // `immediate` falls back where the new mode refuses it, unless the patch chose a `when`.
    const lobby = (e.settings as { lobby: LobbyName }).lobby;
    e.feedbackPolicy = {
      ...merged,
      when: modeChanged && feedback?.when === undefined ? feedbackWhenFor({ mode: e.mode, lobby }, merged.when) : merged.when,
    };
  }
  if (body.gradingScale) e.gradingScale = body.gradingScale as Record<string, unknown>;
  if (body.mcqPolicy) e.mcqPolicy = body.mcqPolicy as McqScorePolicy;
  if ("durationS" in body) e.durationS = body.durationS as number | null;
}
on("DELETE", "/app/api/evaluations/:id", (m) => {
  const e = evaluationOr404(m.groups!.id!);
  if (holdsStudentWorkOf(e)) {
    const work = { classrooms: 1, evaluations: 1, projects: 0, attempts: startedOf(e), gradedRepos: 0, marks: 0, released: e.releasedAt ? 1 : 0 };
    throw refuse(409, "holds_student_work", "It holds students' work or grades", { work });
  }
  const i = evaluations.findIndex((x) => x.id === e.id);
  if (i >= 0) evaluations.splice(i, 1);
  return undefined;
});
on("POST", "/app/api/evaluations/:id/duplicate", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  const copy = makeEvaluation(e.classroomId, String(body.title), "draft", e.items.length, {
    mode: e.mode,
    // ADR-144 §7: within the course, the selection is copied.
    documents: [...e.documents],
  });
  evaluations.push(copy);
  columnSettingsCopy.of(e.id, copy.id);
  return toEvaluation(copy);
});

// --- Templates (ADR-031) ---------------------------------------------------
//
// A template is an evaluation kept at the course level. Here it is a shell
// evaluation that no classroom lists, plus the few fields the list shows;
// "Use in a classroom" copies the shell into a new draft, like the server.

export interface MockTemplate {
  id: string;
  courseId: string;
  revision: number;
  shell: MockEvaluation;
}

export const templates: MockTemplate[] = [];

/**
 * A column's settings carried from one evaluation or template to its copy
 * (ADR-131 §13, §15), by id: `gradebook.ts` keeps them and sets this, since
 * it imports this file and not the other way round.
 */
export const columnSettingsCopy = { of: (_from: string, _to: string): void => undefined };
templateCount.of = (courseId) => templates.filter((x) => x.courseId === courseId).length;

export const templateOr404 = (id: string) => {
  const found = templates.find((x) => x.id === id);
  if (!found) throw new MockError(404, "Template not found");
  return found;
};

/**
 * The item-list gate of the API (issue #79), with the same codes: the screen
 * disables its controls, and a stale tab that still tries is refused here
 * exactly as it would be for real.
 */
const ATTEMPTS_REFUSAL = {
  locked: "an attempt exists: the structure is frozen",
  attempts_exist: "versions cannot be updated once an attempt exists",
} as const;

export function assertItemListEditable(
  e: MockEvaluation,
  onAttempts: keyof typeof ATTEMPTS_REFUSAL = "locked",
): void {
  const lock = itemListLock(e.state, attemptCountOf(e));
  if (lock === "attempts") {
    throw new MockPayload(409, { error: onAttempts, message: ATTEMPTS_REFUSAL[onAttempts] });
  }
  if (lock === "opened") {
    throw new MockPayload(409, {
      error: "items_frozen",
      message: "the evaluation has been opened: its questions are frozen",
    });
  }
}

// --- Item lists, an evaluation's or a template's -----------------------------
//
// The edits themselves, written once: the evaluation routes gate them with
// the item-list lock, the template routes move the revision after them.

export function retargetItem(item: MockItem, number: number): void {
  if (number === item.versionNumber) return;
  item.versionNumber = number;
  item.questionVersionId = uuid(); // The item preview cache follows this key.
}

export function updateVersionsOf(e: MockEvaluation, ids: string[] | null): void {
  for (const item of e.items) {
    if (ids !== null && !ids.includes(item.id)) continue;
    retargetItem(item, latestNumber(item));
  }
}

export function addItemsTo(e: MockEvaluation, questionIds: string[], courseId: string): void {
  // Validate the entire batch before changing the evaluation or template.
  const additions = questionIds.map((questionId, index): MockItem => {
    const q = poolQuestion({ questionId });
    if (!linkedQuestion(q, courseId) || q.deletedAt !== null) {
      throw new MockPayload(422, { error: "question_not_in_course", message: `question ${questionId} is not in a pool of this course` });
    }
    const latest = q.versions.at(-1);
    if (!latest) {
      throw new MockPayload(422, { error: "no_published_version", message: `question ${q.id} has no published version` });
    }
    // A question kept after an opinion poll has no key: polls only.
    if (isKeyless(q)) {
      throw new MockPayload(422, {
        error: "question_keyless",
        message: `question ${q.id} has no correct answer: polls only`,
      });
    }
    return {
      id: uuid(),
      position: e.items.length + index,
      points: itemDefaultPoints(q.type, latest.config),
      milestone: false,
      counting: "normal",
      intro: null,
      introScope: "item",
      questionId: q.id,
      questionVersionId: uuid(),
      type: q.type,
      internalName: q.internalName,
      versionNumber: latest.number,
    };
  });
  e.items.push(...additions);
}

export function patchItemOf(e: MockEvaluation, itemId: string, body: Record<string, unknown>) {
  const item = e.items.find((i) => i.id === itemId);
  if (!item) throw new MockError(404, "Item not found");
  if (typeof body.points === "number") item.points = body.points;
  if (typeof body.milestone === "boolean") item.milestone = body.milestone;
  if (body.counting === "normal" || body.counting === "bonus") item.counting = body.counting;
  if (typeof body.intro === "string" || body.intro === null) {
    item.intro = typeof body.intro === "string" && body.intro.trim() !== "" ? body.intro : null;
  }
  // ADR-143: a scope belongs to a text; the API's 422 without one.
  if (body.introScope === "item" || body.introScope === "following") item.introScope = body.introScope;
  if (item.intro === null) {
    if (body.introScope === "following") {
      throw new MockPayload(422, { error: "intro_scope_without_text", message: "only an item with a text can open a section" });
    }
    item.introScope = "item";
  }
  return item;
}

export function reorderItemsOf(e: MockEvaluation, order: string[]): void {
  e.items = reorderEvaluationItems(e.items, order);
  e.items.forEach((i, index) => (i.position = index));
}

export function removeItemOf(e: MockEvaluation, itemId: string): void {
  // ADR-143: a section's text moves to the next item when it may.
  const { moveTo } = textOnRemoval(e.items, itemId, (i) => i);
  const removed = e.items.find((i) => i.id === itemId);
  const heir = e.items.find((i) => i.id === moveTo);
  if (removed && heir) Object.assign(heir, { intro: removed.intro, introScope: removed.introScope });
  e.items = e.items.filter((i) => i.id !== itemId);
  e.items.forEach((i, index) => (i.position = index));
}

on("POST", "/app/api/evaluations/:id/items/update-versions", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  assertItemListEditable(e, "attempts_exist");
  updateVersionsOf(e, (body.itemIds as string[] | undefined) ?? null);
  return e.items.map(itemRow);
});
on("POST", "/app/api/evaluations/:id/items", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  assertItemListEditable(e);
  addItemsTo(e, (body.questionIds as string[] | undefined) ?? [], roomOr404(e.classroomId).courseId);
  return e.items.map(itemRow);
});
on("PATCH", "/app/api/evaluations/:id/items/:itemId", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  assertItemListEditable(e);
  return itemRow(patchItemOf(e, m.groups!.itemId!, body));
});
on("PUT", "/app/api/evaluations/:id/items/order", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  assertItemListEditable(e);
  reorderItemsOf(e, (body.itemIds as string[]) ?? []);
  return e.items.map(itemRow);
});
on("DELETE", "/app/api/evaluations/:id/items/:itemId", (m) => {
  const e = evaluationOr404(m.groups!.id!);
  assertItemListEditable(e);
  removeItemOf(e, m.groups!.itemId!);
  return undefined;
});

on("POST", "/app/api/evaluations/:id/state", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  // The server's readiness refusals (`guardTransition`), with the same
  // body, so the launch step's translated messages can be seen here (#76).
  if (body.to !== "draft") {
    if (e.items.length === 0) {
      throw new MockPayload(409, {
        error: "illegal_transition",
        message: "an evaluation needs at least one question",
        reason: "no_items",
      });
    }
    const missing = missingTimingFields({
      mode: e.mode,
      timing: (e.settings as { timing: EvaluationTiming }).timing,
      durationS: e.durationS,
      opensAt: e.opensAt,
      closesAt: e.closesAt,
    });
    if (missing.length > 0) {
      throw new MockPayload(409, {
        error: "illegal_transition",
        message: `the timing settings are incomplete (F-EVAL-04): ${missing.join(", ")}`,
        reason: "timing_incomplete",
        missing,
      });
    }
  }
  if (body.to === "scheduled" && e.opensAt === null) {
    throw new MockPayload(409, {
      error: "illegal_transition",
      message: "a scheduled evaluation needs an opening time",
      reason: "opens_at_missing",
    });
  }
  const past = pastTiming(
    e,
    e.state,
    body.to as MockEvaluation["state"],
    new Date(),
  );
  if (past) {
    throw new MockPayload(409, { error: "illegal_transition", message: past, reason: past });
  }
  e.state = body.to as MockEvaluation["state"];
  return toEvaluation(e);
});

/*
 * `POST /questions/move` is a route of section 2, and it is registered here
 * because it is the one pool route that reads the EVALUATIONS playing a
 * question (ADR-017's 409). Keeping it in `pool.ts` would make the pool
 * import the evaluations that are built on top of it.
 */
/**
 * `POST /questions/move` (ADR-017): the question keeps its id and changes
 * pool. The mock reproduces the three refusals the screens branch on — a
 * classroom that plays the question while the target pool is not one of its
 * course's, a course this browser is not staff of, and a name already taken
 * there — because each of them is a different dialog.
 */
on("POST", "/app/api/questions/move", (_m, body) => {
  const ids = ((body.questionIds as string[]) ?? []).filter((id, i, all) => all.indexOf(id) === i);
  const moving = ids.map(questionOr404);
  const target = poolOr404(String(body.targetPoolId));
  const writable = (poolId: string) => poolRoleAllows(poolSummary(poolOr404(poolId)).role, "contributor");
  if (!writable(target.id) || moving.some((q) => !writable(q.poolId))) {
    throw new MockError(403, "Read-only access");
  }
  const categoryId = (body.categoryId as string | null | undefined) ?? null;
  if (categoryId !== null && !categories.some((c) => c.id === categoryId && c.poolId === target.id)) {
    throw new MockError(404, "Category not found");
  }

  // Which courses play one of these questions without drawing from the target.
  const blocking = new Map<string, Record<string, unknown>>();
  for (const evaluation of evaluations) {
    if (!evaluation.items.some((item) => ids.includes(item.questionId))) continue;
    const room = rooms.find((r) => r.id === evaluation.classroomId);
    const course = courses.find((c) => c.id === room?.courseId);
    if (!room || !course) continue;
    if ((coursePools[course.id] ?? []).includes(target.id)) continue;
    const entry = blocking.get(course.id) ?? {
      courseId: course.id,
      courseName: course.name,
      courseCode: course.code,
      classrooms: [] as { id: string; name: string }[],
      // As the server does (ADR-068): a seat reaches the course, an owner's links to it.
      reached: course.staff.some((s) => s.userId === (me?.id ?? "u-me")),
      mayLink: course.staff.some((s) => s.userId === (me?.id ?? "u-me") && s.role === "owner"),
    };
    const listed = entry.classrooms as { id: string; name: string }[];
    if (!listed.some((x) => x.id === room.id)) listed.push({ id: room.id, name: room.name });
    blocking.set(course.id, entry);
  }
  const blocked = [...blocking.values()];
  // As the server does: a course the caller cannot open is named by its code only.
  const asSeen = ({ reached, ...c }: Record<string, unknown>) =>
    reached === true
      ? c
      : { courseId: null, courseName: null, courseCode: c.courseCode, classrooms: [], mayLink: false };
  let linkedCourseIds: string[] = [];
  if (blocked.length > 0) {
    if (body.linkCourses !== true) {
      throw new MockPayload(409, {
        error: "pool_not_linked",
        message: "This question is used by a classroom whose course does not draw from that pool",
        courses: blocked.map(asSeen),
        names: [],
      });
    }
    const forbidden = blocked.filter((c) => c.mayLink !== true);
    if (forbidden.length > 0) {
      throw new MockPayload(409, {
        error: "course_forbidden",
        message: "Only an owner of that course may add this pool to it",
        courses: forbidden.map(asSeen),
        names: [],
      });
    }
    linkedCourseIds = blocked.map((c) => String(c.courseId));
    for (const courseId of linkedCourseIds) {
      coursePools[courseId] = [...new Set([...(coursePools[courseId] ?? []), target.id])];
    }
  }

  const taken = questions
    .filter((q) => q.poolId === target.id && !q.deletedAt && !ids.includes(q.id))
    .map((q) => q.internalName.toLowerCase());
  const clashing = moving
    .filter((q) => taken.includes(q.internalName.toLowerCase()))
    .map((q) => q.internalName);
  if (clashing.length > 0) {
    throw new MockPayload(409, {
      error: "name_taken",
      message: "That internal name is already taken in the target pool",
      courses: [],
      names: clashing,
    });
  }

  for (const q of moving) {
    q.poolId = target.id;
    q.categoryId = categoryId;
    q.updatedAt = iso(0);
  }
  return {
    moved: moving.length,
    questionIds: ids,
    targetPoolId: target.id,
    categoryId,
    linkedCourseIds,
  };
});
