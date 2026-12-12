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
import { surveyAnswers, surveys } from "../../db/schema.js";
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
 * the row: neither may reach a log (§11, §12). The SQLSTATE goes on alone.
 */
function scrubbed(err: unknown): Error {
  const code = [err, (err as { cause?: unknown } | null)?.cause]
    .map((e) => (e as { code?: unknown } | null)?.code)
    .find((c) => typeof c === "string");
  return new Error(`a survey answer write failed${code ? ` (SQLSTATE ${code})` : ""}`);
}

/**
 * Saves the seat's set, and sends it when `send`. `410 survey_closed` once
 * the survey takes no answers ({@link takesAnswers}); `422
 * answers_invalid`; `422 missing_required` for a send, or a save of a sent
 * set, that leaves a required item unanswered. The survey's row is locked
 * `FOR SHARE` and checked under that lock: the close, which locks it for
 * update, waits for this write or this write for the close, and then finds
 * it closed — no row is written after its detachment.
 */
export async function saveAnswers(
  db: Db,
  input: { surveyId: string; enrollmentId: string; userId: string; answers: SurveyAnswerSet; send: boolean },
): Promise<void> {
  const { surveyId, enrollmentId, userId, answers } = input;
  try {
    await db.transaction(async (tx) => {
      const [survey] = await tx
        .select({ items: surveys.items, takes: takesAnswers })
        .from(surveys)
        .where(eq(surveys.id, surveyId))
        .for("share");
      if (!survey?.takes) throw new SurveyError("survey_closed");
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
    throw err instanceof SurveyError ? err : scrubbed(err);
  }
}
