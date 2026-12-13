/**
 * A closed survey's results for its staff (ADR-153 §16–§21): what
 * `surveyResults` of `@quiz/domain` lets them see of the detached rows, the
 * class's view of it (§21), and the teacher's mark on a free text (§20).
 * Nothing here reads `survey_answers` or `survey_participations`: a result
 * is built from rows that name nobody (§13).
 */
import { and, asc, eq, sql } from "drizzle-orm";

import { surveyResults, type SurveyResponse, type SurveyResults } from "@quiz/domain";

import { audit, type AuditActor } from "../../audit.js";
import type { Db } from "../../db/client.js";
import { surveyAnalyses, surveyResponses, surveyTexts } from "../../db/schema.js";
import { notFoundError } from "../http.js";
import { SurveyError, type SurveyRow } from "./errors.js";

/** A survey has results once closed only (§16): `409 wrong_state` before. */
function requireClosed(row: SurveyRow): void {
  if (row.state !== "closed") throw new SurveyError("wrong_state");
}

/**
 * A closed survey's results, and the responses they were read from, for
 * the export's rows. Both lists are read by their random ids: an order
 * that owes nothing to the sending, nor to each other.
 */
export async function readSurveyResults(db: Db, row: SurveyRow): Promise<{ results: SurveyResults; responses: SurveyResponse[] }> {
  requireClosed(row);
  const responses = (
    await db.select({ answers: surveyResponses.answers }).from(surveyResponses).where(eq(surveyResponses.surveyId, row.id)).orderBy(asc(surveyResponses.id))
  ).map((r) => r.answers);
  const texts = await db
    .select({ id: surveyTexts.id, itemId: surveyTexts.itemId, text: surveyTexts.text, answer: surveyTexts.answer, shown: surveyTexts.shown })
    .from(surveyTexts)
    .where(eq(surveyTexts.surveyId, row.id))
    .orderBy(asc(surveyTexts.id));
  return { results: surveyResults(row.items, responses, texts), responses };
}

/**
 * The teacher shows a free text to the class or hides it (§20):
 * `409 comments_never` when the setting shows the class none, the 404 of a
 * missing text for one of another survey. Audited `survey.text_mark` when
 * it changes, with the text's id, never the text. A text hidden withdraws
 * the class synthesis that read it, in the same transaction (§22).
 */
export async function markSurveyText(db: Db, row: SurveyRow, input: { textId: string; shown: boolean; actor: AuditActor }): Promise<void> {
  requireClosed(row);
  if (row.comments === "never") throw new SurveyError("comments_never");
  const { shown } = input;
  await db.transaction(async (tx) => {
    const where = and(eq(surveyTexts.id, input.textId), eq(surveyTexts.surveyId, row.id));
    const [text] = await tx.select({ shown: surveyTexts.shown }).from(surveyTexts).where(where).for("update");
    if (!text) throw notFoundError("survey text");
    if (text.shown === shown) return;
    await tx.update(surveyTexts).set({ shown }).where(where);
    // A text hidden withdraws the class synthesis that read it, for good (decision 3 of 2026-12-13): only a regeneration
    // brings it back. After the text's lock, as the synthesis's store takes them (no deadlock).
    if (!shown) {
      await tx
        .update(surveyAnalyses)
        .set({ display: "withdrawn" })
        .where(and(eq(surveyAnalyses.surveyId, row.id), eq(surveyAnalyses.kind, "class"), sql`${surveyAnalyses.textIds} @> ${JSON.stringify([input.textId])}::jsonb`));
    }
    await audit(tx, {
      ...input.actor,
      action: "survey.text_mark",
      subjectType: "survey",
      subjectId: row.id,
      payload: { textId: input.textId, shown },
    });
  });
}
