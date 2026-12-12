/**
 * What a survey tells its classroom (ADR-153 §23, F-SURV-18, F-SURV-19),
 * through `notifyUsers` of the `notifications` module, AFTER the write it
 * announces has committed, best-effort.
 *
 * - **The opening**: every claimed STUDENT seat of the classroom gets an
 *   `activity_available` of kind `survey`, in the app and by e-mail, never
 *   by Teams (its activity type words an exercise). A survey opens once,
 *   by the winning transition (`publishSurvey`, or the tick's), so no
 *   marker is needed.
 * - **The reminder**: once per survey, 24 hours before the close date in
 *   force (`DEADLINE_REMINDER_MS`), to the claimed student seats whose
 *   holder has not sent. As `notifications/deadline.ts`, the claim IS the
 *   selection: one `UPDATE … RETURNING` sets the survey's marker
 *   (`surveys.reminded`) on every survey due, and the recipients are read
 *   in the same transaction, the claimed surveys' rows locked by it. Its
 *   recipients are the secret it keeps (F-SURV-20): no audit entry, and
 *   nothing returned that a log could count.
 *
 * - **An assistant's schedule or edit of a scheduled survey** (§25,
 *   amended 2026-12-12): the token's owner, and the survey's creator if
 *   another member of the course's staff still, get
 *   `survey_changed_by_assistant` with the opening in force, after each
 *   such write; nobody else.
 *
 * A staff seat is never told of the opening nor reminded: it never answers
 * (§8). With surveys off (`SURVEYS`), nothing here runs: the tick still
 * opens and closes.
 */
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { DEADLINE_REMINDER_MS } from "@quiz/domain";

import type { Db } from "../../db/client.js";
import { classrooms, enrollments, surveyAnswers, surveys } from "../../db/schema.js";
import { classroomStaffIds } from "../guards.js";
import { notifyUsers, type NotifyLog } from "../notifications/service.js";
import type { SurveyRow } from "./errors.js";

/** The opening of `row` to its classroom's claimed student seats. Throws only if the seats cannot be read. */
export async function announceOpened(db: Db, row: Pick<SurveyRow, "id" | "title" | "classroomId">, log?: NotifyLog): Promise<void> {
  const seats = await db
    .selectDistinct({ userId: enrollments.userId })
    .from(enrollments)
    .where(and(eq(enrollments.classroomId, row.classroomId), eq(enrollments.staff, false), isNotNull(enrollments.userId)));
  await notifyUsers(
    db,
    seats.map((s) => s.userId!),
    { kind: "activity_available", activityKind: "survey", activityId: row.id, activityTitle: row.title },
    log,
    ["bell", "email"],
  );
}

/**
 * An assistant scheduled `row`, or changed it while scheduled, with
 * `userId`'s token: its owner checks it while they can still change it, and
 * so does the survey's creator, when another member of the course's staff.
 */
export async function tellAssistantChanged(
  db: Db,
  row: Pick<SurveyRow, "id" | "title" | "opensAt" | "classroomId" | "createdBy">,
  change: "scheduled" | "changed",
  userId: string,
  log?: NotifyLog,
): Promise<void> {
  const creator = row.createdBy !== userId && (await classroomStaffIds(db, row.classroomId)).includes(row.createdBy);
  await notifyUsers(
    db,
    creator ? [userId, row.createdBy] : [userId],
    { kind: "survey_changed_by_assistant", surveyId: row.id, surveyTitle: row.title, change, opensAt: row.opensAt!.toISOString() },
    log,
  );
}

/**
 * The tick's reminder step: claims and tells every reminder due at `now`.
 * Returns nothing a log could count: how many were reminded is how many
 * had not sent.
 */
export async function remindSurveys(db: Db, now: Date, log?: NotifyLog): Promise<void> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const day = sql`${DEADLINE_REMINDER_MS}::bigint * interval '1 millisecond'`;
  const claimed = await db.transaction(async (tx) => {
    const due = await tx
      .update(surveys)
      .set({ reminded: true })
      .from(classrooms)
      .where(
        and(
          eq(classrooms.id, surveys.classroomId),
          eq(surveys.state, "open"),
          eq(surveys.reminded, false),
          sql`${classrooms.archivedAt} is null`,
          sql`${surveys.closesAt} - ${day} <= ${at} and ${at} < ${surveys.closesAt}`,
          // The window rule (ADR-030 §d): a survey open less than a day before its close is never reminded.
          sql`${surveys.opensAt} <= ${surveys.closesAt} - ${day}`,
        ),
      )
      .returning({ id: surveys.id, title: surveys.title, classroomId: surveys.classroomId });
    if (due.length === 0) return [];
    const recipients = await tx
      .selectDistinct({ surveyId: surveys.id, userId: enrollments.userId })
      .from(surveys)
      .innerJoin(enrollments, eq(enrollments.classroomId, surveys.classroomId))
      .where(
        and(
          inArray(
            surveys.id,
            due.map((d) => d.id),
          ),
          eq(enrollments.staff, false),
          isNotNull(enrollments.userId),
          // Sent by the line's holder: a row of a former claimant is not this seat's (§12).
          sql`not exists (select 1 from ${surveyAnswers} where ${surveyAnswers.surveyId} = ${surveys.id}
            and ${surveyAnswers.enrollmentId} = ${enrollments.id}
            and ${surveyAnswers.userId} = ${enrollments.userId} and ${surveyAnswers.sent})`,
        ),
      );
    return due.map((d) => ({ ...d, userIds: recipients.filter((r) => r.surveyId === d.id).map((r) => r.userId!) }));
  });
  // One fan-out per survey, so one that fails does not silence the others.
  for (const survey of claimed) {
    await notifyUsers(db, survey.userIds, { kind: "survey_reminder", surveyId: survey.id, surveyTitle: survey.title }, log, ["bell", "email"]);
  }
}
