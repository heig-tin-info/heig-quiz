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

import { and, asc, count, desc, eq, inArray, isNotNull, lte } from "drizzle-orm";

import type { SurveyCreate, SurveyDetail, SurveyParticipation, SurveyPatch, SurveySummary } from "@quiz/contracts";
import {
  detachSurveyAnswers,
  hasAnswerableItem,
  SURVEY_PATCH_FIELDS,
  surveyDatesRefusal,
  surveyFieldFrozen,
  type SurveyStateName,
} from "@quiz/domain";

import { audit, SYSTEM_ACTOR, type AuditActor } from "../../audit.js";
import { iso, isoOrNull } from "../../clock.js";
import type { Db, Tx } from "../../db/client.js";
import {
  enrollments,
  surveyAnswers,
  surveyParticipations,
  surveyResponses,
  surveys,
  surveyTexts,
} from "../../db/schema.js";
import { notFoundError } from "../http.js";
import { SurveyError, type SurveyRow } from "./errors.js";

export { SurveyError, type SurveyRow } from "./errors.js";

/**
 * The randomness of the detachment's two orders: a cryptographic source, in
 * [0, 1). A test passes its own to assert the permutation.
 */
export const cryptoRandom = (): number => randomInt(2 ** 47) / 2 ** 47;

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

const counted = async (rows: Promise<{ n: number }[]>) => (await rows)[0]?.n ?? 0;

/**
 * §14: from the opening on, how many sent — the sent rows while open, the
 * responses once closed — over the classroom's claimed student seats.
 */
async function participation(db: Db, row: SurveyRow): Promise<SurveyParticipation | null> {
  if (row.state === "draft" || row.state === "scheduled") return null;
  const sent =
    row.state === "open"
      ? db.select({ n: count() }).from(surveyAnswers).innerJoin(enrollments, SENT_BY_SEAT_HOLDER).where(eq(surveyAnswers.surveyId, row.id))
      : db.select({ n: count() }).from(surveyResponses).where(eq(surveyResponses.surveyId, row.id));
  const seats = db
    .select({ n: count() })
    .from(enrollments)
    .where(and(eq(enrollments.classroomId, row.classroomId), isNotNull(enrollments.userId), eq(enrollments.staff, false)));
  return { sent: await counted(sent), seats: await counted(seats) };
}

export async function surveyDetail(db: Db, row: SurveyRow): Promise<SurveyDetail> {
  return { ...surveySummary(row), items: row.items, participation: await participation(db, row) };
}

export async function classroomSurveys(db: Db, classroomId: string): Promise<SurveySummary[]> {
  const rows = await db.select().from(surveys).where(eq(surveys.classroomId, classroomId)).orderBy(desc(surveys.createdAt), asc(surveys.id));
  return rows.map(surveySummary);
}

const dateOf = (value: string | null | undefined, current: Date | null) =>
  value === undefined ? current : value === null ? null : new Date(value);

/** A draft (§7): its comments setting `never` unless said (decided by the implementer). */
export async function createSurvey(
  db: Db,
  input: { classroomId: string; body: SurveyCreate; createdBy: string; actor: AuditActor; now: Date },
): Promise<SurveyRow> {
  const { body, now } = input;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(surveys)
      .values({
        id: randomUUID(),
        classroomId: input.classroomId,
        title: body.title,
        items: body.items ?? [],
        comments: body.comments ?? "never",
        opensAt: dateOf(body.opensAt, null),
        closesAt: dateOf(body.closesAt, null),
        createdBy: input.createdBy,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await audit(tx, { ...input.actor, action: "survey.create", subjectType: "survey", subjectId: row!.id, payload: { classroomId: input.classroomId } });
    return row!;
  });
}

/** The survey's row under its lock: every transition, and the detachment, serialize on it. */
async function lockedSurvey(tx: Tx, surveyId: string): Promise<SurveyRow> {
  const [row] = await tx.select().from(surveys).where(eq(surveys.id, surveyId)).for("update");
  if (!row) throw notFoundError("survey");
  return row;
}

function requireDates(state: Exclude<SurveyStateName, "closed">, dates: Pick<SurveyRow, "opensAt" | "closesAt">, now: Date) {
  const refusal = surveyDatesRefusal(state, dates, now);
  if (refusal !== null) throw new SurveyError(refusal);
}

/**
 * `PATCH`: a field its state freezes is `409 survey_frozen` (§9), and so
 * is every field of an open survey past its close date, which the ticker
 * is about to close; the dates of a scheduled or open survey stay valid. Moving an open survey's
 * close date is audited (§15); a draft's edits are not.
 */
export async function patchSurvey(db: Db, surveyId: string, body: SurveyPatch, actor: AuditActor, now: Date): Promise<SurveyRow> {
  return db.transaction(async (tx) => {
    const row = await lockedSurvey(tx, surveyId);
    const fields = SURVEY_PATCH_FIELDS.filter((field) => body[field] !== undefined);
    // Past its close date, an open survey only waits for the ticker: moving the date would reopen it (§7).
    const closing = row.state === "open" && row.closesAt !== null && row.closesAt <= now;
    if (fields.some((field) => closing || surveyFieldFrozen(row.state, field))) throw new SurveyError("survey_frozen");
    if (fields.length === 0 || row.state === "closed") return row;
    const dates = { opensAt: dateOf(body.opensAt, row.opensAt), closesAt: dateOf(body.closesAt, row.closesAt) };
    requireDates(row.state, dates, now);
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

/** A draft announced, opened by the ticker at its date (§7); `409 wrong_state` otherwise. */
export async function scheduleSurvey(db: Db, surveyId: string, actor: AuditActor, now: Date): Promise<SurveyRow> {
  return db.transaction(async (tx) => {
    const row = await lockedSurvey(tx, surveyId);
    if (row.state !== "draft") throw new SurveyError("wrong_state");
    if (!hasAnswerableItem(row.items)) throw new SurveyError("no_items");
    requireDates("scheduled", row, now);
    const [next] = await tx.update(surveys).set({ state: "scheduled", updatedAt: now }).where(eq(surveys.id, row.id)).returning();
    await audit(tx, {
      ...actor,
      action: "survey.schedule",
      subjectType: "survey",
      subjectId: row.id,
      payload: { opensAt: iso(row.opensAt!), closesAt: iso(row.closesAt!) },
    });
    return next!;
  });
}

/** A draft or a scheduled survey opened now, its close date ahead; `409 wrong_state` otherwise. */
export async function publishSurvey(db: Db, surveyId: string, actor: AuditActor, now: Date): Promise<SurveyRow> {
  return db.transaction(async (tx) => {
    const row = await lockedSurvey(tx, surveyId);
    if (row.state !== "draft" && row.state !== "scheduled") throw new SurveyError("wrong_state");
    if (!hasAnswerableItem(row.items)) throw new SurveyError("no_items");
    requireDates("open", row, now);
    const [next] = await tx.update(surveys).set({ state: "open", opensAt: now, updatedAt: now }).where(eq(surveys.id, row.id)).returning();
    await audit(tx, { ...actor, action: "survey.open", subjectType: "survey", subjectId: row.id, payload: { closesAt: iso(row.closesAt!) } });
    return next!;
  });
}

/**
 * The close (§13), in ONE transaction under the survey's lock: the sets
 * sent by their seat's holder detached into responses and texts, each
 * inserted in its own random order under a fresh v4 id (never the answer
 * row's); who sent kept as participations; every answer row of the survey
 * deleted, sent or not. A student's write takes the same
 * lock (`answers.ts`), so none lands between the read and the delete.
 * Null, and nothing done, when the survey is not open: a second run is a
 * no-op. The close date becomes now when it was still ahead (Close now).
 */
export async function closeSurvey(
  db: Db,
  surveyId: string,
  actor: AuditActor,
  now: Date,
  random: () => number = cryptoRandom,
): Promise<SurveyRow | null> {
  return db.transaction(async (tx) => {
    const row = await lockedSurvey(tx, surveyId);
    if (row.state !== "open") return null;
    const sent = await tx
      .select({ enrollmentId: surveyAnswers.enrollmentId, userId: surveyAnswers.userId, answers: surveyAnswers.answers })
      .from(surveyAnswers)
      .innerJoin(enrollments, SENT_BY_SEAT_HOLDER)
      .where(eq(surveyAnswers.surveyId, row.id));
    const { responses, texts } = detachSurveyAnswers(row.items, sent.map((s) => s.answers), random);
    // One multi-row INSERT each: the rows land in the order given, the random one.
    if (responses.length > 0) {
      await tx.insert(surveyResponses).values(responses.map((answers) => ({ id: randomUUID(), surveyId: row.id, answers })));
    }
    if (texts.length > 0) {
      await tx.insert(surveyTexts).values(texts.map((t) => ({ id: randomUUID(), surveyId: row.id, ...t })));
    }
    if (sent.length > 0) {
      // By enrollment id, an order that owes nothing to the sending nor to the responses'.
      const who = sent.map(({ enrollmentId, userId }) => ({ surveyId: row.id, enrollmentId, userId }));
      who.sort((a, b) => (a.enrollmentId < b.enrollmentId ? -1 : 1));
      await tx.insert(surveyParticipations).values(who);
    }
    await tx.delete(surveyAnswers).where(eq(surveyAnswers.surveyId, row.id));
    const closesAt = row.closesAt !== null && row.closesAt < now ? row.closesAt : now;
    const [next] = await tx.update(surveys).set({ state: "closed", closesAt, updatedAt: now }).where(eq(surveys.id, row.id)).returning();
    await audit(tx, { ...actor, action: "survey.close", subjectType: "survey", subjectId: row.id, payload: { responses: responses.length } });
    return next!;
  });
}

/** Close now (§7): `409 wrong_state` unless the survey is open. */
export async function closeSurveyNow(db: Db, surveyId: string, actor: AuditActor, now: Date): Promise<SurveyRow> {
  const row = await closeSurvey(db, surveyId, actor, now);
  if (row === null) throw new SurveyError("wrong_state");
  return row;
}

/**
 * The ticker's openings: every scheduled survey whose date has come. The
 * conditional UPDATE is the claim, so two processes open each once.
 */
export async function openDueSurveys(db: Db, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const opened = await tx
      .update(surveys)
      .set({ state: "open", updatedAt: now })
      .where(and(eq(surveys.state, "scheduled"), lte(surveys.opensAt, now)))
      .returning();
    for (const row of opened) {
      await audit(tx, { ...SYSTEM_ACTOR, action: "survey.open", subjectType: "survey", subjectId: row.id, payload: { closesAt: isoOrNull(row.closesAt) } });
    }
    return opened.length;
  });
}

/** The ticker's closes: every open survey past its close date, each by {@link closeSurvey}. */
export async function closeDueSurveys(db: Db, now: Date, random: () => number = cryptoRandom): Promise<number> {
  const due = await db
    .select({ id: surveys.id })
    .from(surveys)
    .where(and(eq(surveys.state, "open"), lte(surveys.closesAt, now)));
  let closed = 0;
  for (const { id } of due) if (await closeSurvey(db, id, SYSTEM_ACTOR, now, random)) closed++;
  return closed;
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
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(surveys)
      .values({
        id: randomUUID(),
        classroomId: input.classroomId,
        title: source.title,
        items: source.items,
        comments: source.comments,
        createdBy: input.createdBy,
        createdAt: input.now,
        updatedAt: input.now,
      })
      .returning();
    await audit(tx, {
      ...input.actor,
      action: "survey.duplicate",
      subjectType: "survey",
      subjectId: row!.id,
      payload: { from: source.id, classroomId: input.classroomId },
    });
    return row!;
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
}

/**
 * §12: a roster line leaves its claimant — removed, unclaimed, re-addressed,
 * turned into a staff seat — and its rows of the open surveys go with it,
 * in the `org` module's transaction (`afterRevocation`). Their surveys are
 * locked `FOR SHARE` first, as a student's write locks them, so that the
 * deletion never races a close; it is never refused.
 */
export async function releaseSurveyAnswers(tx: Tx, enrollmentId: string): Promise<void> {
  const held = tx.select({ id: surveyAnswers.surveyId }).from(surveyAnswers).where(eq(surveyAnswers.enrollmentId, enrollmentId));
  await tx.select({ id: surveys.id }).from(surveys).where(inArray(surveys.id, held)).for("share");
  await tx.delete(surveyAnswers).where(eq(surveyAnswers.enrollmentId, enrollmentId));
}
