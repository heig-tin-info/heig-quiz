/**
 * The `survey` module (ADR-153): a classroom's surveys for its staff — the
 * list, the detail, the life cycle `draft → scheduled → open → closed` (§7)
 * —, the ticker's opening and close, and the detachment of the answers at
 * the close (§13). The student's side is `studentView.ts` (what a student
 * reads) and `answers.ts` (what a student writes).
 *
 * What the staff read of the answers is a count (§14): `participation`, and
 * nothing else of `survey_answers`, ever.
 */
import { randomInt, randomUUID } from "node:crypto";

import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lte, type SQL } from "drizzle-orm";

import type {
  SurveyActivitySummary,
  SurveyCreate,
  SurveyDetail,
  SurveyParticipation,
  SurveyPatch,
  SurveySchedule,
  SurveySummary,
} from "@quiz/contracts";
import {
  detachSurveyAnswers,
  hasAnswerableItem,
  surveyDatesRefusal,
  surveyEditState,
  surveyFieldFrozen,
  surveyReadStale,
  type RandomInt,
  type SurveyStateName,
} from "@quiz/domain";

import { audit, SYSTEM_ACTOR, type AuditActor } from "../../audit.js";
import { iso, isoOrNull } from "../../clock.js";
import type { Db, Tx } from "../../db/client.js";
import {
  classrooms,
  courses,
  enrollments,
  surveyAnswers,
  surveyParticipations,
  surveyResponses,
  surveys,
  surveyTexts,
} from "../../db/schema.js";
import { staffAccess, type Caller } from "../guards.js";
import { notFoundError } from "../http.js";
import { stderrLog, sweepSurveyNotifications, type NotifyLog } from "../notifications/service.js";
import { SurveyError, type SurveyRow } from "./errors.js";
import { announceOpened, remindSurveys } from "./notify.js";

export { SurveyError, type SurveyRow } from "./errors.js";
// The student's Activities read a survey's cards through the module's entry (ADR-153 §1),
// and the personal file its views (ADR-112, ADR-153 §24): the student view (invariant 4).
export { studentSurveyCards, studentSurveyViews } from "./studentView.js";

export function surveySummary(row: SurveyRow): SurveySummary {
  return {
    id: row.id,
    classroomId: row.classroomId,
    title: row.title,
    state: row.state,
    comments: row.comments,
    opensAt: isoOrNull(row.opensAt),
    closesAt: isoOrNull(row.closesAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/**
 * A sent row that is detached at the close (§13): its account still holds
 * its line as a claimed student seat. A row whose line left its account
 * went with it already (`releaseSurveyAnswers`); this holds whatever path
 * changed the line.
 */
const SENT_BY_SEAT_HOLDER = and(
  eq(surveyAnswers.sent, true),
  eq(enrollments.id, surveyAnswers.enrollmentId),
  eq(enrollments.userId, surveyAnswers.userId),
  eq(enrollments.staff, false),
);

/** A count per key, as a map: what a grouped `count()` returns. */
const countsBy = async (rows: Promise<{ key: string; n: number }[]>) => new Map((await rows).map((r) => [r.key, r.n]));

/**
 * The claimed student seats of each classroom of `rooms` (§14): what an
 * open survey's rate is over, and what its close freezes (`seats_at_close`).
 */
const seatCounts = (db: Db | Tx, rooms: string[]) =>
  countsBy(
    db
      .select({ key: enrollments.classroomId, n: count() })
      .from(enrollments)
      .where(and(inArray(enrollments.classroomId, rooms), isNotNull(enrollments.userId), eq(enrollments.staff, false)))
      .groupBy(enrollments.classroomId),
  );

/**
 * §14: from the opening on, how many sent over how many seats; null
 * before. While open, the sent rows over the classroom's claimed student
 * seats now; once closed, the responses kept over the seats its close
 * counted, both frozen. For many surveys at once, three grouped counts
 * whatever their number: the Activities list every survey of the caller's
 * classrooms.
 */
async function participations(
  db: Db,
  rows: readonly Pick<SurveyRow, "id" | "state" | "classroomId" | "seatsAtClose">[],
): Promise<Map<string, SurveyParticipation>> {
  const counted = rows.filter((r) => r.state === "open" || r.state === "closed");
  if (counted.length === 0) return new Map();
  const ids = (state: SurveyStateName) => counted.filter((r) => r.state === state).map((r) => r.id);
  const [open, closed] = [ids("open"), ids("closed")];
  const rooms = [...new Set(counted.filter((r) => r.state === "open").map((r) => r.classroomId))];
  const [sentOpen, sentClosed, seatsNow] = await Promise.all([
    open.length === 0
      ? new Map<string, number>()
      : countsBy(
          db
            .select({ key: surveyAnswers.surveyId, n: count() })
            .from(surveyAnswers)
            .innerJoin(enrollments, SENT_BY_SEAT_HOLDER)
            .where(inArray(surveyAnswers.surveyId, open))
            .groupBy(surveyAnswers.surveyId),
        ),
    closed.length === 0
      ? new Map<string, number>()
      : countsBy(
          db
            .select({ key: surveyResponses.surveyId, n: count() })
            .from(surveyResponses)
            .where(inArray(surveyResponses.surveyId, closed))
            .groupBy(surveyResponses.surveyId),
        ),
    rooms.length === 0 ? new Map<string, number>() : seatCounts(db, rooms),
  ]);
  const sent = new Map([...sentOpen, ...sentClosed]);
  // A closed survey's seats are never null (`surveys_seats_at_close_ck`).
  const seatsOf = (r: (typeof counted)[number]) => (r.state === "closed" ? r.seatsAtClose : seatsNow.get(r.classroomId)) ?? 0;
  return new Map(counted.map((r) => [r.id, { sent: sent.get(r.id) ?? 0, seats: seatsOf(r) }]));
}

export async function surveyDetail(db: Db, row: SurveyRow): Promise<SurveyDetail> {
  const participation = (await participations(db, [row])).get(row.id) ?? null;
  return { ...surveySummary(row), items: row.items, participation };
}

/** The Activities rows of the surveys `where` selects, newest first: the classroom named, the count of §14. */
async function activityRows(db: Db, where: SQL | undefined): Promise<SurveyActivitySummary[]> {
  const rows = await db
    .select({
      id: surveys.id,
      title: surveys.title,
      state: surveys.state,
      opensAt: surveys.opensAt,
      closesAt: surveys.closesAt,
      seatsAtClose: surveys.seatsAtClose,
      classroomId: classrooms.id,
      classroomName: classrooms.name,
      courseCode: courses.code,
    })
    .from(surveys)
    .innerJoin(classrooms, eq(classrooms.id, surveys.classroomId))
    .innerJoin(courses, eq(courses.id, classrooms.courseId))
    .where(where)
    .orderBy(desc(surveys.createdAt), asc(surveys.id));
  const counts = await participations(db, rows);
  return rows.map((r) => ({
    kind: "survey" as const,
    id: r.id,
    title: r.title,
    state: r.state,
    classroom: { id: r.classroomId, name: r.classroomName, courseCode: r.courseCode },
    opensAt: isoOrNull(r.opensAt),
    closesAt: isoOrNull(r.closesAt),
    participation: counts.get(r.id) ?? null,
  }));
}

/** `GET /app/api/classrooms/:id/surveys`: the classroom loaded under `staffAccess` by the route (invariant 6). */
export function classroomSurveys(db: Db, classroomId: string): Promise<SurveyActivitySummary[]> {
  return activityRows(db, eq(surveys.classroomId, classroomId));
}

/**
 * The Activities section (`surveyActivity.listForTeacher`): the surveys of
 * every classroom the caller holds a staff seat on — an admin's own too,
 * never the platform's —, drafts included, archived classrooms left out, as
 * a project's. The scope is `staffAccess` in the WHERE (invariant 6).
 */
export function teacherSurveys(db: Db, caller: Caller): Promise<SurveyActivitySummary[]> {
  return activityRows(db, and(staffAccess(caller.id), isNull(classrooms.archivedAt)));
}

const dateOf = (value: string | null | undefined, current: Date | null) =>
  value === undefined ? current : value === null ? null : new Date(value);

type NewSurvey = Pick<typeof surveys.$inferInsert, "classroomId" | "title" | "items" | "comments" | "opensAt" | "closesAt" | "createdBy">;

/** A draft (§7) in its own transaction's `tx`: the caller writes its own audit entry. */
async function insertSurvey(tx: Tx, values: NewSurvey, now: Date): Promise<SurveyRow> {
  const [row] = await tx
    .insert(surveys)
    .values({ id: randomUUID(), ...values, createdAt: now, updatedAt: now })
    .returning();
  return row!;
}

export async function createSurvey(
  db: Db,
  input: { classroomId: string; body: SurveyCreate; createdBy: string; actor: AuditActor; now: Date },
): Promise<SurveyRow> {
  const { body, classroomId } = input;
  return db.transaction(async (tx) => {
    const row = await insertSurvey(
      tx,
      {
        classroomId,
        title: body.title,
        items: body.items ?? [],
        comments: body.comments,
        opensAt: dateOf(body.opensAt, null),
        closesAt: dateOf(body.closesAt, null),
        createdBy: input.createdBy,
      },
      input.now,
    );
    await audit(tx, { ...input.actor, action: "survey.create", subjectType: "survey", subjectId: row.id, payload: { classroomId } });
    return row;
  });
}

/** The survey's row under its lock, or null once deleted: every transition, and the detachment, serialize on it. */
async function lockSurvey(tx: Tx, surveyId: string): Promise<SurveyRow | null> {
  const [row] = await tx.select().from(surveys).where(eq(surveys.id, surveyId)).for("update");
  return row ?? null;
}

async function lockedSurvey(tx: Tx, surveyId: string): Promise<SurveyRow> {
  const row = await lockSurvey(tx, surveyId);
  if (!row) throw notFoundError("survey");
  return row;
}

/**
 * An archived classroom opens no survey (`409 classroom_archived`, as a
 * project's schedule): its students could no longer answer it. Its open
 * surveys still close at their date.
 */
async function requireLiveClassroom(tx: Tx, classroomId: string): Promise<void> {
  const [room] = await tx.select({ archivedAt: classrooms.archivedAt }).from(classrooms).where(eq(classrooms.id, classroomId)).for("share");
  if (room?.archivedAt != null) throw new SurveyError("classroom_archived");
}

function requireDates(state: Exclude<SurveyStateName, "closed">, dates: Pick<SurveyRow, "opensAt" | "closesAt">, now: Date, leadMs = 0) {
  const refusal = surveyDatesRefusal(state, dates, now, leadMs);
  if (refusal !== null) throw new SurveyError(refusal);
}

/**
 * A check of the survey as it stands under its lock, before a write, which
 * it refuses by throwing: a token's rules (`assistant.ts`, ADR-153 §25), or
 * a session's {@link admitRead}.
 */
export type SurveyAdmit = (row: SurveyRow) => void;

/**
 * The web's Schedule and Publish (§25, amended 2026-12-12): `409
 * survey_stale` when the survey stored is newer than the page's copy
 * (`read`, its `updatedAt`), so that a teacher never moves a version the
 * page did not show — a token's edit of a draft, for one. No `read` (a page
 * loaded before it was sent), no check.
 */
export const admitRead =
  (read: string | undefined): SurveyAdmit =>
  (row) => {
    if (surveyReadStale(read, row.updatedAt)) throw new SurveyError("survey_stale");
  };

/**
 * `PATCH`: a field its state freezes is `409 survey_frozen` (§9) — an
 * open survey past its close date reads as closed (`surveyEditState`) —;
 * the dates of a scheduled or open survey stay valid. The fields are the
 * body's own keys, so a field added to `SurveyPatch` meets the freeze. Moving an open survey's
 * close date is audited (§15); a draft's or a scheduled survey's edits are
 * not here (a token's edit of a scheduled survey is, by its route, §25).
 */
export async function patchSurvey(
  db: Db,
  surveyId: string,
  body: SurveyPatch,
  actor: AuditActor,
  now: Date,
  admit?: SurveyAdmit,
): Promise<SurveyRow> {
  return db.transaction(async (tx) => {
    const row = await lockedSurvey(tx, surveyId);
    admit?.(row);
    const state = surveyEditState(row.state, row.closesAt, now);
    const fields = Object.keys(body);
    if (fields.some((field) => surveyFieldFrozen(state, field))) throw new SurveyError("survey_frozen");
    if (fields.length === 0 || state === "closed") return row;
    const dates = { opensAt: dateOf(body.opensAt, row.opensAt), closesAt: dateOf(body.closesAt, row.closesAt) };
    requireDates(state, dates, now);
    // A scheduled survey keeps what its schedule required.
    if (row.state === "scheduled" && body.items && !hasAnswerableItem(body.items)) throw new SurveyError("no_items");
    const [next] = await tx
      .update(surveys)
      .set({ ...dates, title: body.title, items: body.items, comments: body.comments, updatedAt: now })
      .where(eq(surveys.id, row.id))
      .returning();
    if (row.state === "open" && next!.closesAt!.getTime() !== row.closesAt!.getTime()) {
      await audit(tx, {
        ...actor,
        action: "survey.close_date",
        subjectType: "survey",
        subjectId: row.id,
        payload: { from: iso(row.closesAt!), to: iso(next!.closesAt!) },
      });
    }
    return next!;
  });
}

/**
 * A draft announced, opened by the ticker at its date (§7); `409
 * wrong_state` otherwise. With `at`, its dates set in the same step, on a
 * draft or a survey already scheduled (moved): a token's schedule (§25,
 * amended 2026-12-12), whose `admit` checks it is the survey its caller
 * read and whose opening lies `leadMs` ahead at least. One path, whoever
 * schedules: the items, the classroom and the dates are checked alike.
 */
export async function scheduleSurvey(
  db: Db,
  surveyId: string,
  actor: AuditActor,
  now: Date,
  { at, admit, leadMs = 0 }: { at?: Pick<SurveySchedule, "opensAt" | "closesAt">; admit?: SurveyAdmit; leadMs?: number } = {},
): Promise<SurveyRow> {
  return db.transaction(async (tx) => {
    const row = await lockedSurvey(tx, surveyId);
    admit?.(row);
    if (row.state !== "draft" && !(at && row.state === "scheduled")) throw new SurveyError("wrong_state");
    if (!hasAnswerableItem(row.items)) throw new SurveyError("no_items");
    await requireLiveClassroom(tx, row.classroomId);
    const dates = at ? { opensAt: new Date(at.opensAt), closesAt: new Date(at.closesAt) } : { opensAt: row.opensAt, closesAt: row.closesAt };
    requireDates("scheduled", dates, now, leadMs);
    const [next] = await tx
      .update(surveys)
      .set({ state: "scheduled", ...dates, updatedAt: now })
      .where(eq(surveys.id, row.id))
      .returning();
    await audit(tx, {
      ...actor,
      action: "survey.schedule",
      subjectType: "survey",
      subjectId: row.id,
      payload: { opensAt: iso(dates.opensAt!), closesAt: iso(dates.closesAt!) },
    });
    return next!;
  });
}

/** `row` opened at `now`, its lock held: audited `survey.open`, by `actor`. */
async function markOpen(tx: Tx, row: SurveyRow, actor: AuditActor, now: Date): Promise<SurveyRow> {
  const [next] = await tx.update(surveys).set({ state: "open", opensAt: now, updatedAt: now }).where(eq(surveys.id, row.id)).returning();
  await audit(tx, { ...actor, action: "survey.open", subjectType: "survey", subjectId: row.id, payload: { closesAt: isoOrNull(row.closesAt) } });
  return next!;
}

/**
 * A draft or a scheduled survey opened now, its close date ahead; `409
 * wrong_state` otherwise. Its classroom's students are told after the
 * commit (§23): a route that reaches this exists only with surveys on.
 */
export async function publishSurvey(
  db: Db,
  surveyId: string,
  actor: AuditActor,
  now: Date,
  { admit }: { admit?: SurveyAdmit } = {},
): Promise<SurveyRow> {
  const opened = await db.transaction(async (tx) => {
    const row = await lockedSurvey(tx, surveyId);
    admit?.(row);
    if (row.state !== "draft" && row.state !== "scheduled") throw new SurveyError("wrong_state");
    if (!hasAnswerableItem(row.items)) throw new SurveyError("no_items");
    await requireLiveClassroom(tx, row.classroomId);
    requireDates("open", row, now);
    return markOpen(tx, row, actor, now);
  });
  await telling(stderrLog, opened, () => announceOpened(db, opened));
  return opened;
}

/**
 * Telling an opening, which must not stop what follows (a reply, the
 * closes): a failure is logged with the error and the survey. Its error
 * carries no row: `notifyUsers` reduces a delivery's own.
 */
async function telling(log: NotifyLog, row: Pick<SurveyRow, "id">, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (err) {
    log.error({ err, surveyId: row.id }, "survey: telling the opening failed");
  }
}

/**
 * The reminders' pass, which must not stop the closes: a failure is logged
 * by the database error's code and message, never its `detail`, which may
 * print a row (F-SURV-20); the claim's statements can raise no constraint
 * violation, and `notifyUsers` reduces a delivery's own.
 */
async function reminding(log: NotifyLog, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (err) {
    const chain = [err, (err as { cause?: unknown } | null)?.cause].filter((e): e is { code?: unknown; message?: unknown } => typeof e === "object" && e !== null);
    const failed = chain.find((e) => typeof e.code === "string") ?? chain[0];
    log.error({ code: failed?.code, message: failed?.message }, "survey: the reminders failed");
  }
}

/**
 * The close (§13), in ONE transaction under the survey's lock: the sets
 * sent by their seat's holder detached into responses and texts, each
 * inserted in its own random order under a fresh v4 id (never the answer
 * row's); who sent kept as participations; every answer row of the survey
 * deleted, sent or not; the classroom's claimed student seats counted into
 * `seats_at_close` (§14). The one path to `closed`: the ticker's and Close
 * now both come here. A student's write takes the same lock
 * (`answers.ts`), so none lands between the read and the delete.
 *
 * `due` is the ticker's: the survey closes only if its close date has
 * come, re-read under the lock — a date moved later since the ticker's
 * selection keeps it open. Without it, Close now: the close date becomes
 * now when it was still ahead. Null, and nothing done, when the survey is
 * gone, not open, or (`due`) not due: a second run is a no-op.
 */
export async function closeSurvey(
  db: Db,
  surveyId: string,
  input: { actor: AuditActor; now: Date; due: boolean; randomInt?: RandomInt },
): Promise<SurveyRow | null> {
  const { now, randomInt: draw = randomInt } = input;
  const closed = await db.transaction(async (tx) => {
    const row = await lockSurvey(tx, surveyId);
    if (row?.state !== "open") return null;
    if (input.due && (row.closesAt === null || row.closesAt > now)) return null;
    const sent = await tx
      .select({ enrollmentId: surveyAnswers.enrollmentId, userId: surveyAnswers.userId, answers: surveyAnswers.answers })
      .from(surveyAnswers)
      .innerJoin(enrollments, SENT_BY_SEAT_HOLDER)
      .where(eq(surveyAnswers.surveyId, row.id))
      // A fixed order, which owes nothing to the sending: the shuffle's output is then its draws' alone.
      .orderBy(asc(surveyAnswers.enrollmentId));
    const { responses, texts } = detachSurveyAnswers(row.items, sent.map((s) => s.answers), draw);
    // One multi-row INSERT each: the rows land in the order given, the random one.
    if (responses.length > 0) {
      await tx.insert(surveyResponses).values(responses.map((answers) => ({ id: randomUUID(), surveyId: row.id, answers })));
    }
    if (texts.length > 0) {
      // Each text's default for the class (§20): the setting, frozen since the opening.
      const shown = row.comments === "all";
      await tx.insert(surveyTexts).values(texts.map((t) => ({ id: randomUUID(), surveyId: row.id, ...t, shown })));
    }
    if (sent.length > 0) {
      // By enrollment id, as read: an order that owes nothing to the sending nor to the responses'.
      await tx.insert(surveyParticipations).values(sent.map(({ enrollmentId, userId }) => ({ surveyId: row.id, enrollmentId, userId })));
    }
    await tx.delete(surveyAnswers).where(eq(surveyAnswers.surveyId, row.id));
    const closesAt = row.closesAt !== null && row.closesAt < now ? row.closesAt : now;
    // The rate's seats, frozen with its responses (§14): the count an open survey reads.
    const seatsAtClose = (await seatCounts(tx, [row.classroomId])).get(row.classroomId) ?? 0;
    const [next] = await tx
      .update(surveys)
      .set({ state: "closed", closesAt, seatsAtClose, updatedAt: now })
      .where(eq(surveys.id, row.id))
      .returning();
    await audit(tx, { ...input.actor, action: "survey.close", subjectType: "survey", subjectId: row.id, payload: { responses: responses.length } });
    return next!;
  });
  return closed;
}

/** Close now (§7): `409 wrong_state` unless the survey is open. */
export async function closeSurveyNow(db: Db, surveyId: string, actor: AuditActor, now: Date): Promise<SurveyRow> {
  const row = await closeSurvey(db, surveyId, { actor, now, due: false });
  if (row === null) throw new SurveyError("wrong_state");
  return row;
}

/**
 * The ticker's pass (ADR-006; §7), in order: every scheduled survey whose
 * date has come opens — one in an archived classroom waits, scheduled —,
 * then the reminders due are sent (§23), then every open survey past its
 * close date closes, then the survey bells without a reason are withdrawn
 * (`sweepSurveyNotifications`, F-SURV-19). The sweep walks every survey
 * opening bell still stored, through their partial index: `notifications`
 * has no retention, so they accumulate until their survey goes; a later
 * retention of the bells shortens that walk. Each survey is re-read under its
 * lock, so a second process, a date moved meanwhile or a survey deleted
 * meanwhile is a no-op. Telling the opening and the reminders are guarded:
 * their failure never keeps a survey from closing. `notify`: surveys are
 * on (`SURVEYS`); off, a survey's opening is told to nobody — its link
 * would lead to a 404 — and no reminder goes, while the dates still open,
 * close and detach. Returns how many opened and closed, never how many
 * were reminded.
 */
export async function surveyTick(
  db: Db,
  now: Date,
  { notify, log = stderrLog }: { notify: boolean; log?: NotifyLog },
): Promise<{ opened: number; closed: number }> {
  const scheduled = await db
    .select({ id: surveys.id })
    .from(surveys)
    .innerJoin(classrooms, eq(classrooms.id, surveys.classroomId))
    .where(and(eq(surveys.state, "scheduled"), lte(surveys.opensAt, now), isNull(classrooms.archivedAt)));
  let opened = 0;
  for (const { id } of scheduled) {
    const row = await db.transaction(async (tx) => {
      const locked = await lockSurvey(tx, id);
      if (locked?.state !== "scheduled" || locked.opensAt === null || locked.opensAt > now) return null;
      return markOpen(tx, locked, SYSTEM_ACTOR, now);
    });
    if (!row) continue;
    opened++;
    if (notify) await telling(log, row, () => announceOpened(db, row, log));
  }
  if (notify) await reminding(log, () => remindSurveys(db, now, log));
  const due = await db
    .select({ id: surveys.id })
    .from(surveys)
    .where(and(eq(surveys.state, "open"), lte(surveys.closesAt, now)));
  let closed = 0;
  for (const { id } of due) if (await closeSurvey(db, id, { actor: SYSTEM_ACTOR, now, due: true })) closed++;
  await sweepSurveyNotifications(db);
  return { opened, closed };
}

/**
 * A draft copy of `source` in `classroomId` (§6): its title, items — their
 * ids kept — and comments setting; no dates.
 */
export async function duplicateSurvey(
  db: Db,
  source: SurveyRow,
  input: { classroomId: string; createdBy: string; actor: AuditActor; now: Date },
): Promise<SurveyRow> {
  const { classroomId } = input;
  return db.transaction(async (tx) => {
    const row = await insertSurvey(
      tx,
      { classroomId, title: source.title, items: source.items, comments: source.comments, opensAt: null, closesAt: null, createdBy: input.createdBy },
      input.now,
    );
    await audit(tx, { ...input.actor, action: "survey.duplicate", subjectType: "survey", subjectId: row.id, payload: { from: source.id, classroomId } });
    return row;
  });
}

/**
 * A survey holds no students' work (§24, ADR-141 §1): deleted in any state,
 * its rows with it (cascade).
 */
export async function deleteSurvey(db: Db, row: SurveyRow, actor: AuditActor): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(surveys).where(eq(surveys.id, row.id));
    await audit(tx, { ...actor, action: "survey.delete", subjectType: "survey", subjectId: row.id, payload: { title: row.title, state: row.state } });
  });
  // Its bells point at nothing now (§24): the tick's next sweep withdraws them.
}

/**
 * §12, §24: an answer follows its author. A roster line that leaves its
 * claimant — removed, unclaimed, re-addressed, turned into a staff seat
 * (`org`'s `afterRevocation`, `{ enrollmentId }`) — or an account
 * pseudonymized (`account`'s `pseudonymizeUser`, `{ userId }`) takes its
 * rows of the open surveys with it, in the caller's transaction, never
 * refused. Their surveys are locked `FOR SHARE` first, as a student's
 * write locks them, so the deletion waits for a close holding one, or the
 * close for it. A student's write is serialized with a roster change by
 * the line itself: the roster write holds it `FOR UPDATE`, the student's
 * write re-reads it `FOR SHARE` (`answers.ts`).
 */
export async function releaseSurveyAnswers(tx: Tx, of: { enrollmentId: string } | { userId: string }): Promise<void> {
  const whose = "enrollmentId" in of ? eq(surveyAnswers.enrollmentId, of.enrollmentId) : eq(surveyAnswers.userId, of.userId);
  const held = tx.select({ id: surveyAnswers.surveyId }).from(surveyAnswers).where(whose);
  await tx.select({ id: surveys.id }).from(surveys).where(inArray(surveys.id, held)).for("share");
  await tx.delete(surveyAnswers).where(whose);
}
