/**
 * The dashboard read model (F-DASH-01..04) and the inspector of one
 * attempt. Imported through `./service.ts`.
 */
import { and, asc, eq, gt, inArray } from "drizzle-orm";

import type {
  AttemptInspect,
  AttemptState,
  DashboardAccess,
  DashboardView,
  ItemAnswers,
  Verdict,
} from "@quiz/contracts";
import { shuffle } from "@quiz/core/rng";
import {
  TRUSTED_CLIENTS,
  attemptTotal,
  countsAsCompleted,
  displayName,
  evaluationTotal,
  kioskAttestationState,
  kioskWatchOf,
  rateOf,
  round2,
  uniquePseudonyms,
  type ItemCounting,
} from "@quiz/domain";

import { iso, isoOrNull } from "../../clock.js";
import type { Db } from "../../db/client.js";
import { answers, attemptEvents, attempts, classrooms, enrollments, kioskDevices, officialAttempt, sessions, staffShownNom } from "../../db/schema.js";
import { isCourseOwner, type Caller } from "../guards.js";
import {
  gradeDefaults,
  seatsOf,
  sebUnlockPasswordOf,
  staffRosterWithAttempt,
  trustedClients,
  type EvaluationRecord,
  type JoinedItem,
} from "../evaluation/service.js";
import { joinedItems } from "../evaluation/service.js";
import * as events from "./events.js";
import {
  pairKey,
  standingGradings,
  verdictOf,
  type GradingRecord,
  type PairKey,
} from "../grading/service.js";
import { presence } from "../realtime/presence.js";
import { solutionView, studentView } from "./studentView.js";
import { answersOf, type AnswerRecord, type AttemptRecord } from "./access.js";
import { reopenRefusal, reopenRole } from "./closing.js";
import { answerSummarizer, answeredBy, liveGrader, cellStatus } from "./autosave.js";
import { incidentOut, incidentsFrom, incidentsOf, journalOn } from "./incidents.js";
import { attemptOwnerName } from "./names.js";
import { itemInstance } from "../pool/service.js";

// --- Dashboard read model (F-DASH-01..04) ---------------------------------

export async function dashboardView(
  db: Db,
  evaluation: EvaluationRecord,
  input: {
    now: Date;
    includeAnswers: boolean;
    includeResults: boolean;
    /** Who reads the grid: its Reopen is theirs to offer (`reopenRole`, audit L9). */
    caller: Pick<Caller, "id" | "reach">;
  },
): Promise<DashboardView> {
  const items = await joinedItems(db, evaluation.id);
  const roster = await db
    .select({
      seatId: enrollments.id,
      userId: enrollments.userId,
      nom: staffShownNom,
      prenom: enrollments.prenom,
      email: enrollments.email,
      timeBonusPercent: enrollments.timeBonusPercent,
    })
    .from(enrollments)
    .where(
      and(seatsOf(evaluation), eq(enrollments.staff, false)),
    )
    .orderBy(asc(staffShownNom), asc(enrollments.prenom));
  /*
   * The teacher's own test walk, under the class and never among it
   * (ADR-018). It is here because a teacher who is testing wants to watch
   * their own row light up like anybody else's; it is LAST and flagged
   * because everything this grid totals is about the class.
   */
  const staffRoster = await staffRosterWithAttempt(db, evaluation);
  const seats = [
    ...roster.map((entry) => ({ ...entry, staff: false })),
    ...staffRoster.map((entry) => ({ ...entry, staff: true })),
  ];

  // First attempt first, so the map below ends on each student's LATEST
  // attempt: the one the grid shows (F-EVAL-15). The earlier attempts of an
  // exercise are counted, and reached from the grading panel.
  const attemptRows = await db
    .select()
    .from(attempts)
    // A practice attempt after the due date (ADR-122) is no row of the grid.
    .where(and(eq(attempts.evaluationId, evaluation.id), officialAttempt))
    .orderBy(asc(attempts.attemptNumber));
  const byUser = new Map(attemptRows.map((a) => [a.userId, a]));
  const attemptCounts = new Map<string | null, number>();
  for (const a of attemptRows) attemptCounts.set(a.userId, (attemptCounts.get(a.userId) ?? 0) + 1);
  const shown = new Set([...byUser.values()].map((a) => a.id));
  const earlier = new Set(attemptRows.filter((a) => !shown.has(a.id)).map((a) => a.id));
  // The badge of each row (ADR-088 §7): one query for the whole grid.
  const incidents = await incidentsOf(db, [...byUser.values()], input.now);

  const answerRows =
    shown.size === 0
      ? []
      : await db
          .select()
          .from(answers)
          .where(inArray(answers.attemptId, [...shown]));
  const byAttempt = new Map<string, Map<string, AnswerRecord>>();
  for (const row of answerRows) {
    let map = byAttempt.get(row.attemptId);
    if (!map) {
      map = new Map();
      byAttempt.set(row.attemptId, map);
    }
    map.set(row.itemId, row);
  }

  // The grades of the grid (F-DASH-01): every grading still standing, in one
  // query. A proposal shows as `pending`, a validated one as its verdict.
  const standing: ReadonlyMap<PairKey, GradingRecord> = await standingGradings(db, evaluation.id);

  // A claimed seat is named after its account, as it always was; an unclaimed
  // one after its roster entry, until the student signs in.
  const pseudonyms = uniquePseudonyms(
    evaluation.id,
    roster.map((r) => r.userId ?? r.seatId),
  );
  const online = presence.online(evaluation.id);
  const access = await accessOf(db, evaluation.id, input.now);
  const maxPoints = evaluationTotal(items.map((i) => i.item));

  // One summarizer per QUESTION (see `answerSummarizer`), built only when the
  // teacher actually asked for the answers.
  const summarize = new Map<string, ReturnType<typeof answerSummarizer>>(
    input.includeAnswers ? items.map((item) => [item.item.id, answerSummarizer(item)]) : [],
  );
  // "Does it hold an answer?", once per QUESTION too (issue #89).
  const holds = new Map(items.map((item) => [item.item.id, answeredBy(item)]));

  /*
   * One live grader per QUESTION (ADR-020), built only when the teacher asked
   * for the results — the type and its configuration are parsed once per
   * column and reused down it, exactly like the summarizer above. A column
   * whose type is graded by the runner has no entry at all, so its cells cost
   * nothing.
   */
  const preview = new Map<string, NonNullable<ReturnType<typeof liveGrader>>>();
  if (input.includeResults) {
    for (const item of items) {
      const grader = liveGrader(item, evaluation, input.now);
      if (grader) preview.set(item.item.id, grader);
    }
  }
  /** The live rate of each item, over the CLASS rows only (ADR-018). */
  const liveRates = new Map<string, number[]>();

  /*
   * EVERY seat is a row, claimed or not. A roster imported from a list is a
   * class of unclaimed entries until each student signs in once; leaving them
   * out read "Nobody on the roster" in front of twenty students who simply
   * had not logged in yet.
   */
  const rows: DashboardView["rows"] = await Promise.all(
    seats.map(async (entry) => {
      const userId = entry.userId;
      const attempt = userId === null ? null : (byUser.get(userId) ?? null);
      const answered = attempt ? (byAttempt.get(attempt.id) ?? new Map()) : new Map();
      return {
        attemptId: attempt?.id ?? null,
        seatId: entry.seatId,
        userId,
        staff: entry.staff,
        displayName: displayName({ givenName: entry.prenom, familyName: entry.nom, email: entry.email }),
        pseudonym: pseudonyms.get(userId ?? entry.seatId) ?? "—",
        state: (attempt?.state ?? "not_started") as AttemptState,
        online: userId !== null && online.has(userId),
        lastSeenAt: isoOrNull(
          (userId === null ? null : presence.lastSeenAt(evaluation.id, userId)) ??
            attempt?.presentAt ??
            null,
        ),
        deadlineAt: isoOrNull(attempt?.deadlineAt ?? null),
        timeBonusPercent: entry.timeBonusPercent,
        attemptCount: userId === null ? 0 : (attemptCounts.get(userId) ?? 0),
        points: attempt ? pointsOf(standing, attempt.id, items) : null,
        maxPoints,
        cells: await Promise.all(
          items.map(async (item) => {
            const answer: AnswerRecord | null = answered.get(item.item.id) ?? null;
            const grading = attempt
              ? (standing.get(pairKey(attempt.id, item.item.id)) ?? null)
              : null;
            // A grading on record always wins: a preview never overwrites a
            // teacher's validated verdict, nor a proposal awaiting their eyes.
            let verdict: Verdict | null = grading ? verdictOf(grading) : null;
            let rate = grading && verdict !== "pending" ? rateOf(grading.points, grading.maxPoints) : null;
            let provisional = false;
            if (grading === null && attempt !== null && answer !== null && answer.payload !== null) {
              const graded = await preview.get(item.item.id)?.(attempt, answer.payload);
              if (graded) {
                verdict = graded.verdict;
                rate = graded.rate;
                provisional = true;
                if (!entry.staff && graded.rate !== null) {
                  const rates = liveRates.get(item.item.id) ?? [];
                  rates.push(graded.rate);
                  liveRates.set(item.item.id, rates);
                }
              }
            }
            return {
              itemId: item.item.id,
              status: cellStatus(
                answer,
                answer !== null && (holds.get(item.item.id)?.(answer.payload) ?? false),
              ),
              verdict,
              provisional,
              rate,
              points: grading && grading.state === "validated" ? grading.points : null,
              revision: answer?.revision ?? 0,
              summary:
                answer && attempt ? (summarize.get(item.item.id)?.(answer.payload, attempt) ?? null) : null,
            };
          }),
        ),
        access: (userId === null ? undefined : access.get(userId)) ?? PORTAL_ACCESS,
        incidents: attempt ? (incidents.get(attempt.id)?.length ?? 0) : 0,
        origin: attempt?.origin ?? "digital",
      };
    }),
  );

  // Every denominator below is the CLASS: a teacher testing their own quiz
  // must not move the completion of a question or its success rate.
  const classRows = rows.filter((r) => !r.staff);
  const started = classRows.filter((r) => r.attemptId !== null).length;
  // The rates are those of the grid: the staff tests (ADR-018) and the
  // earlier attempts of a retaking student (F-EVAL-15) count in none.
  const staffAttempts = new Set([
    ...rows.filter((r) => r.staff && r.attemptId !== null).map((r) => r.attemptId!),
    ...earlier,
  ]);
  return {
    evaluation: {
      id: evaluation.id,
      state: evaluation.state,
      startedAt: isoOrNull(evaluation.startedAt),
      pausedAt: isoOrNull(evaluation.pausedAt),
      closesAt: isoOrNull(evaluation.closesAt),
      serverNow: iso(input.now),
      reopenable: reopenRefusal(evaluation) === null && (await mayReopenFinished(db, evaluation, input.caller)),
      journalOn: journalOn(evaluation),
      // Drawn here if no file was downloaded yet: the teacher sees it first.
      sebUnlockPassword: trustedClients(evaluation).includes("seb") ? await sebUnlockPasswordOf(db, evaluation) : null,
    },
    items: items.map((i) => ({
      id: i.item.id,
      position: i.item.position,
      points: i.item.points,
      type: i.question.type,
      internalName: i.question.internalName,
      milestone: i.item.milestone,
    })),
    rows,
    totals: items.map((item) => {
      // Completion counts the questions the student has DEALT with —
      // answered, skipped on purpose or validated (issue #89) — by the rule
      // the grid applies to its own frames (`@quiz/domain`).
      const done = classRows.filter((r) => {
        const status = r.cells.find((c) => c.itemId === item.item.id)?.status;
        return status !== undefined && countsAsCompleted(status);
      }).length;
      const graded = successRateOf(standing, item.item.id, staffAttempts);
      // Before anything is graded, the live rate of the answers that CAN be
      // graded now (ADR-020) — flagged, so the footer says which it is.
      const live = liveRates.get(item.item.id) ?? [];
      const provisional = graded === null && live.length > 0;
      return {
        itemId: item.item.id,
        completion: started === 0 ? 0 : round2(done / started),
        successRate: provisional
          ? round2(live.reduce((a, b) => a + b, 0) / live.length)
          : graded,
        provisional,
      };
    }),
  };
}

const PORTAL_ACCESS: DashboardAccess = { kind: "portal", station: null, alert: null };

/**
 * How each student sits `evaluationId` now (ADR-051 §8): their live confined
 * session — one at a time (§4) — and, on a station, its label and whether
 * its attestation suspends the sitting or cannot be checked. A student with
 * none is in the portal.
 */
async function accessOf(db: Db, evaluationId: string, now: Date): Promise<Map<string, DashboardAccess>> {
  const rows = await db
    .select({ userId: sessions.userId, kind: sessions.kind, device: kioskDevices })
    .from(sessions)
    .leftJoin(kioskDevices, eq(sessions.deviceId, kioskDevices.id))
    .where(
      and(
        eq(sessions.evaluationId, evaluationId),
        inArray(sessions.kind, TRUSTED_CLIENTS),
        gt(sessions.expiresAt, now),
      ),
    );
  const access = new Map<string, DashboardAccess>();
  for (const { userId, kind, device } of rows) {
    if (kind === "seb") {
      access.set(userId, { kind, station: null, alert: null });
    } else if (kind === "kiosk" && device) {
      const watch = kioskWatchOf(kioskAttestationState(device, now));
      access.set(userId, { kind, station: device.label, alert: watch === "ok" ? null : watch });
    }
  }
  return access;
}

/**
 * The validated points of one attempt; `null` while nothing is graded yet.
 * The total is `attemptTotal`'s, floored at 0 like every other (ADR-026).
 */
function pointsOf(
  standing: ReadonlyMap<PairKey, GradingRecord>,
  attemptId: string,
  items: readonly JoinedItem[],
): number | null {
  const points: { points: number; counting: ItemCounting }[] = [];
  for (const item of items) {
    const grading = standing.get(pairKey(attemptId, item.item.id));
    if (grading?.state === "validated") points.push({ points: grading.points, counting: item.item.counting });
  }
  return points.length === 0 ? null : attemptTotal(points);
}

/**
 * The mean of `points / maxPoints` over the validated gradings of one item,
 * excluding the attempts of `skip` — the staff tests of ADR-018.
 */
function successRateOf(
  standing: ReadonlyMap<PairKey, GradingRecord>,
  itemId: string,
  skip: ReadonlySet<string>,
): number | null {
  let sum = 0;
  let n = 0;
  for (const grading of standing.values()) {
    if (grading.itemId !== itemId || grading.state !== "validated") continue;
    if (skip.has(grading.attemptId)) continue;
    if (grading.maxPoints <= 0) continue;
    sum += grading.points / grading.maxPoints;
    n += 1;
  }
  return n === 0 ? null : round2(sum / n);
}

/** F-DASH-05: one attempt opened in read mode, key included (teacher only). */
export async function attemptInspect(
  db: Db,
  evaluation: EvaluationRecord,
  attempt: AttemptRecord,
  now: Date,
): Promise<AttemptInspect> {
  const items = await joinedItems(db, evaluation.id);
  const answered = await answersOf(db, attempt.id);
  // A teacher only ever inspects an attempt of THEIR evaluation, and a poll
  // has no inspector; the guest branch is there so the type is honest.
  const { displayName } = await attemptOwnerName(db, attempt);
  const ownerId = attempt.userId ?? attempt.id;
  // The attempt's journal, read once, in time order: the incidents are
  // derived from it, and the raw list shows its latest 200 rows.
  const journal = await db
    .select()
    .from(attemptEvents)
    .where(eq(attemptEvents.attemptId, attempt.id))
    .orderBy(asc(attemptEvents.at), asc(attemptEvents.id));
  const incidents = incidentsFrom(journal, attempt, now).map(incidentOut);
  return {
    attempt: {
      id: attempt.id,
      userId: ownerId,
      displayName,
      pseudonym: uniquePseudonyms(evaluation.id, [ownerId]).get(ownerId) ?? "—",
      state: attempt.state,
      startedAt: isoOrNull(attempt.startedAt),
      deadlineAt: isoOrNull(attempt.deadlineAt),
      submittedAt: isoOrNull(attempt.submittedAt),
      origin: attempt.origin,
      supersededBy: attempt.supersededBy,
    },
    items: items.map((entry) => {
      const answer = answered.get(entry.item.id);
      return {
        item: itemHead(entry),
        ...staffAnswer(evaluation, entry, attempt, answer),
        markedDone: answer?.markedDone ?? false,
      };
    }),
    events: journal
      .slice(-200)
      .reverse()
      .map((e) => ({ kind: e.kind, at: iso(e.at), details: e.details })),
    incidents,
    serverNow: iso(now),
  };
}

/**
 * F-DASH-07: one question of the grid opened for the whole class — every
 * student's answer to it, on the attempt the grid shows (the latest,
 * F-EVAL-15). Null when the item is not one of this evaluation's: the route
 * answers the 404 of a missing item (invariant 6). One query for the
 * attempts, one for their answers to this item: never one per student.
 */
export async function itemAnswers(
  db: Db,
  evaluation: EvaluationRecord,
  itemId: string,
  now: Date,
): Promise<ItemAnswers | null> {
  const entry = (await joinedItems(db, evaluation.id)).find((e) => e.item.id === itemId);
  if (!entry) return null;
  // First attempt first, so the map ends on each student's latest one — the
  // dashboard's own rule (`dashboardView`).
  const attemptRows = await db
    .select()
    .from(attempts)
    // A practice attempt after the due date (ADR-122) is no row of the grid.
    .where(and(eq(attempts.evaluationId, evaluation.id), officialAttempt))
    .orderBy(asc(attempts.attemptNumber));
  const latest = [...new Map(attemptRows.map((a) => [a.userId ?? a.id, a])).values()];
  const answerRows =
    latest.length === 0
      ? []
      : await db
          .select()
          .from(answers)
          .where(and(eq(answers.itemId, itemId), inArray(answers.attemptId, latest.map((a) => a.id))));
  const byAttempt = new Map(answerRows.map((a) => [a.attemptId, a]));
  return {
    item: itemHead(entry),
    answers: latest.map((attempt) => ({
      attemptId: attempt.id,
      ...staffAnswer(evaluation, entry, attempt, byAttempt.get(attempt.id)),
    })),
    serverNow: iso(now),
  };
}

/** An item as the staff's readers name it. */
function itemHead(entry: JoinedItem) {
  return {
    id: entry.item.id,
    position: entry.item.position,
    points: entry.item.points,
    type: entry.question.type,
    internalName: entry.question.internalName,
  };
}

/**
 * One student's answer to one item, as the staff read it: the student's own
 * instance (ADR-056), their answer and the key — the one shape of the
 * inspector and of the question view.
 */
function staffAnswer(
  evaluation: EvaluationRecord,
  entry: JoinedItem,
  attempt: AttemptRecord,
  answer: AnswerRecord | undefined,
) {
  const { version } = itemInstance(entry, attempt);
  return {
    // The teacher's order, as the grid cell and its tooltip letter the
    // answer: "A" in the inspection is the "A" of the cell, whatever order
    // this student was served (ADR-033, addendum 2026-10-01).
    studentConfig: studentView({
      type: entry.question.type,
      version,
      seed: attempt.seed,
      itemId: entry.item.id,
      shuffle: false,
      defaults: gradeDefaults(evaluation),
    }),
    answer: answer?.payload ?? null,
    revision: answer?.revision ?? 0,
    skipped: answer?.skipped ?? false,
    solution: solutionView({
      type: entry.question.type,
      version,
      seed: attempt.seed,
      itemId: entry.item.id,
    }),
  };
}

/**
 * Whether the caller may reopen this evaluation's finished attempts: every
 * member, unless the policy showed the key at the hand-in, which makes it
 * the course owner's (`reopenRole`; every finished state reads the same,
 * hence `submitted`).
 */
async function mayReopenFinished(db: Db, evaluation: EvaluationRecord, caller: Pick<Caller, "id" | "reach">) {
  if (reopenRole(evaluation, "submitted") !== "owner") return true;
  if (evaluation.classroomId === null) return false;
  const [room] = await db
    .select({ courseId: classrooms.courseId })
    .from(classrooms)
    .where(eq(classrooms.id, evaluation.classroomId))
    .limit(1);
  return room !== undefined && (await isCourseOwner(db, room.courseId, caller));
}
