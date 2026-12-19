/**
 * What a student writes on a survey (ADR-153 §12, §13): their own answer
 * set, saved partial from any device while the survey takes answers, and
 * sent once every required item is answered. A sent set may be saved
 * again until the close, and stays sent — so it stays complete. The row
 * names the seat and the account that holds it (§12).
 *
 * No audit entry and no live event (§14, §15): the log would keep an
 * author and a time beside the sending.
 */
import { and, eq, sql } from "drizzle-orm";

import type { SurveyAnswerSet } from "@quiz/contracts";
import { GRACE_MS, missingRequiredItems, surveyAnswerSetProblems } from "@quiz/domain";

import { qualified, type Db } from "../../db/client.js";
import { classrooms, enrollments, surveyAnswers, surveys } from "../../db/schema.js";
import { DomainError, notFoundError } from "../http.js";
import { SurveyError } from "./errors.js";

/**
 * Whether a survey takes a student's write now (invariant 5, §13): open,
 * and its close date plus the grace of a write in flight (`GRACE_MS`, the
 * evaluations' own) not passed, by the DATABASE's clock — whether or not
 * the ticker has closed it yet. On a query that has `surveys` in scope.
 */
export const takesAnswers = sql<boolean>`(${qualified(surveys.state)} = 'open' AND now() <= ${qualified(surveys.closesAt)} + interval '1 millisecond' * ${GRACE_MS})`;

/**
 * A failed write's message carries its statement's parameters — the
 * answers beside the seat and the account — and pg's `detail` may carry
 * the row: neither may reach a log (§11, §12). The SQLSTATE and the
 * constraint's name, which carry no data, go on alone.
 */
function scrubbed(err: unknown): Error {
  const fields = [err, (err as { cause?: unknown } | null)?.cause] as ({ code?: unknown; constraint?: unknown } | null)[];
  const named = (key: "code" | "constraint") => fields.map((e) => e?.[key]).find((v): v is string => typeof v === "string");
  const code = named("code");
  const constraint = named("constraint");
  return new Error(`a survey answer write failed${code ? ` (SQLSTATE ${code}${constraint ? `, ${constraint}` : ""})` : ""}`);
}

/**
 * Saves the seat's set, and sends it when `send`. `410 survey_closed` once
 * the survey takes no answers ({@link takesAnswers}); `409
 * classroom_archived`; `422 answers_invalid`; `422 missing_required` for a
 * send, or a save of a sent set, that leaves a required item unanswered.
 *
 * Two locks, each checked under itself. The survey's row `FOR SHARE`: the
 * close, which locks it for update, waits for this write or this write
 * for the close, and then finds it closed — no row is written after its
 * detachment. The seat `FOR NO KEY UPDATE`, still the caller's claimed
 * student seat: a roster write that takes the line away holds it for update
 * (`org`'s `releaseLine`), so a write loaded before it finds the line gone
 * — the 404 of a missing survey — and none lands after its rows were
 * released (§12). The same lock orders the seat's own writes: the stored
 * set is read under it, so a draft saved beside a send reads the send it
 * waited for and stays sent, even when no row existed yet for `FOR UPDATE`
 * to lock (F-SURV-04). It leaves a foreign key's `KEY SHARE` free.
 */
export async function saveAnswers(
  db: Db,
  input: { surveyId: string; enrollmentId: string; userId: string; answers: SurveyAnswerSet; send: boolean },
): Promise<void> {
  const { surveyId, enrollmentId, userId, answers } = input;
  try {
    await db.transaction(async (tx) => {
      const [survey] = await tx
        .select({ items: surveys.items, takes: takesAnswers, archivedAt: classrooms.archivedAt })
        .from(surveys)
        .innerJoin(classrooms, eq(classrooms.id, surveys.classroomId))
        .where(eq(surveys.id, surveyId))
        // The survey alone: a classroom's deletion locks the classroom, then cascades to its surveys.
        .for("share", { of: surveys });
      if (!survey?.takes) throw new SurveyError("survey_closed");
      if (survey.archivedAt !== null) throw new SurveyError("classroom_archived");
      const [seat] = await tx
        .select({ id: enrollments.id })
        .from(enrollments)
        .where(and(eq(enrollments.id, enrollmentId), eq(enrollments.userId, userId), eq(enrollments.staff, false)))
        .for("no key update");
      if (!seat) throw notFoundError("survey");
      const problems = surveyAnswerSetProblems(survey.items, answers);
      if (problems.length > 0) throw new SurveyError("answers_invalid", undefined, { problems });
      const [saved] = await tx
        .select({ sent: surveyAnswers.sent })
        .from(surveyAnswers)
        .where(and(eq(surveyAnswers.surveyId, surveyId), eq(surveyAnswers.enrollmentId, enrollmentId), eq(surveyAnswers.userId, userId)))
        .for("update");
      const sent = input.send || saved?.sent === true;
      const missing = sent ? missingRequiredItems(survey.items, answers) : [];
      if (missing.length > 0) throw new SurveyError("missing_required", undefined, { items: missing });
      await tx
        .insert(surveyAnswers)
        .values({ surveyId, enrollmentId, userId, answers, sent })
        .onConflictDoUpdate({ target: [surveyAnswers.surveyId, surveyAnswers.enrollmentId], set: { userId, answers, sent } });
    });
  } catch (err) {
    // A refusal carries no answer; anything else is the database's.
    throw err instanceof DomainError ? err : scrubbed(err);
  }
}
