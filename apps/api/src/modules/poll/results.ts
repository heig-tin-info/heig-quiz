/** Poll results for the live views, moderation, history and guest retention (ADR-014, ADR-071). */
import { and, count, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { POLL_SHORT_CAP, type PollTally } from "@quiz/contracts";
import { pollTally, type IdeaMark, type PollType } from "@quiz/domain";

import type { Db } from "../../db/client.js";
import { answers, attempts, gradings, pollFrozenResults, pollIdeaMarks } from "../../db/schema.js";
import type { DbOrTx, EvaluationRecord } from "../evaluation/service.js";
import { loadConfig } from "../pool/service.js";
import { isBrainstorm, pollSettingsOf, scopeOf, type PollScope } from "./scope.js";

/**
 * What a poll's results are computed from: how many joined, and every
 * answer's payload. Read from the stored answers until the guests are purged,
 * from the frozen copy after (#873, ADR-014 amendment 2026-10-15) — so every
 * reader computes the same results before and after the purge. `frozenAt` is
 * the purge's instant, null while the results still move.
 */
interface ResultsSource {
  joined: number;
  payloads: unknown[];
  frozenAt: Date | null;
}

/** The stored answers, as they stand: what the purge freezes. */
export async function storedResults(db: DbOrTx, scope: PollScope): Promise<ResultsSource> {
  const [joined] = await db
    .select({ n: count() })
    .from(attempts)
    .where(eq(attempts.evaluationId, scope.evaluation.id));
  const rows = await db
    .select({ payload: answers.payload })
    .from(answers)
    .innerJoin(attempts, eq(answers.attemptId, attempts.id))
    .where(and(eq(attempts.evaluationId, scope.evaluation.id), eq(answers.itemId, scope.item.item.id)));
  return { joined: joined?.n ?? 0, payloads: rows.map((r) => r.payload), frozenAt: null };
}

async function resultsOf(db: Db, scope: PollScope): Promise<ResultsSource> {
  const [frozen] = await db
    .select({
      joined: pollFrozenResults.joined,
      payloads: pollFrozenResults.payloads,
      frozenAt: pollFrozenResults.frozenAt,
    })
    .from(pollFrozenResults)
    .where(eq(pollFrozenResults.evaluationId, scope.evaluation.id));
  return frozen ?? storedResults(db, scope);
}

/** The tally of a loaded poll, and when its results were frozen (null while they move). */
export async function tallyOfScope(db: Db, scope: PollScope): Promise<{ tally: PollTally; frozenAt: Date | null }> {
  const [{ joined, payloads, frozenAt }, marks] = await Promise.all([
    resultsOf(db, scope),
    isBrainstorm(scope.item) ? marksOf(db, scope.evaluation.id) : [],
  ]);
  const type = scope.item.question.type as PollType;
  let choiceCount = 0;
  if (type === "mcq") {
    const config = loadConfig(type, scope.item.version) as { choices?: unknown[] };
    choiceCount = Array.isArray(config.choices) ? config.choices.length : 0;
  }
  const tally = pollTally({
    type,
    choiceCount,
    joined,
    payloads,
    shortCap: POLL_SHORT_CAP,
    marks,
    moderation: pollSettingsOf(scope).moderation,
  });
  return { tally, frozenAt };
}

/** The counts the projection draws, computed the same way for both exits. */
export async function tallyOf(db: Db, evaluation: EvaluationRecord): Promise<PollTally> {
  const scope = await scopeOf(db, evaluation);
  if (!scope) return { joined: 0, answered: 0, choices: [], answers: [], ideas: [], pending: 0 };
  return (await tallyOfScope(db, scope)).tally;
}

/** Every answer to the poll's one item: stored, or frozen once the guests were purged. */
export async function payloadsOf(db: Db, scope: PollScope): Promise<unknown[]> {
  return (await resultsOf(db, scope)).payloads;
}

export async function marksOf(db: Db, evaluationId: string): Promise<IdeaMark[]> {
  return db
    .select({
      key: pollIdeaMarks.ideaKey,
      status: pollIdeaMarks.status,
      mergedInto: pollIdeaMarks.mergedInto,
      label: pollIdeaMarks.label,
      correction: pollIdeaMarks.correction,
      source: pollIdeaMarks.source,
    })
    .from(pollIdeaMarks)
    .where(eq(pollIdeaMarks.evaluationId, evaluationId));
}

/** Per purged poll among `evaluationIds`, its frozen counts (#873): they replace the stored ones. */
export type FrozenCounts = Map<string, { answered: number; correct: number | null }>;

export async function frozenCountsOf(db: Db, evaluationIds: readonly string[]): Promise<FrozenCounts> {
  const rows = await db
    .select({
      evaluationId: pollFrozenResults.evaluationId,
      answered: sql<number>`jsonb_array_length(${pollFrozenResults.payloads})::int`,
      correct: pollFrozenResults.correct,
    })
    .from(pollFrozenResults)
    .where(inArray(pollFrozenResults.evaluationId, [...evaluationIds]));
  return new Map(rows.map(({ evaluationId, ...counts }) => [evaluationId, counts]));
}

/** Per poll, its answers: the stored ones counted, or the frozen count of a purged poll. */
export async function answeredCounts(
  db: Db,
  evaluationIds: readonly string[],
  frozen: FrozenCounts,
): Promise<Map<string, number>> {
  const stored = await db
    .select({ evaluationId: attempts.evaluationId, n: count() })
    .from(answers)
    .innerJoin(attempts, eq(answers.attemptId, attempts.id))
    .where(inArray(attempts.evaluationId, [...evaluationIds]))
    .groupBy(attempts.evaluationId);
  const counts = new Map(stored.map((r) => [r.evaluationId, r.n]));
  for (const [evaluationId, { answered }] of frozen) counts.set(evaluationId, answered);
  return counts;
}

/**
 * Per poll, the answers the grading pass gave full marks — validated gradings
 * only —, absent for a poll it graded nothing of: what the launcher's outcome
 * reads, and what the purge freezes.
 */
export function storedCorrect(db: DbOrTx, evaluationIds: readonly string[]) {
  return db
    .select({
      evaluationId: attempts.evaluationId,
      correct: sql<number>`(count(*) filter (where ${gradings.maxPoints} > 0 and ${gradings.points} >= ${gradings.maxPoints}))::int`,
    })
    .from(gradings)
    .innerJoin(attempts, eq(gradings.attemptId, attempts.id))
    .where(
      and(
        inArray(attempts.evaluationId, [...evaluationIds]),
        eq(gradings.state, "validated"),
        isNotNull(gradings.answerId),
      ),
    )
    .groupBy(attempts.evaluationId);
}

/** {@link storedCorrect}, the frozen count replacing it for a purged poll. */
export async function correctCounts(
  db: Db,
  evaluationIds: readonly string[],
  frozen: FrozenCounts,
): Promise<Map<string, number>> {
  const counts = new Map((await storedCorrect(db, evaluationIds)).map((r) => [r.evaluationId, r.correct]));
  for (const [evaluationId, { correct }] of frozen) {
    if (correct === null) counts.delete(evaluationId);
    else counts.set(evaluationId, correct);
  }
  return counts;
}
