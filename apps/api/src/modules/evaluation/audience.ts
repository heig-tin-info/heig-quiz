/**
 * The partial audience of an evaluation and its make-ups (ADR-152): the one
 * writer of `evaluation_audience`, `partial_audience` and `makeup_of`, and
 * the staff's reads of them. Who may SIT an evaluation is not decided here
 * but in the one seat predicate (`audienceAdmits`, read by `seatsOf`, the
 * student loader and the student rows): this file only keeps the list it
 * reads.
 */
import { and, asc, count, eq, inArray, isNotNull, notInArray, sql } from "drizzle-orm";

import type { MakeupCandidate, Topic } from "@quiz/contracts";
import {
  type Audience,
  audienceRefusal,
  FINISHED_ATTEMPT_STATES,
  makeupCandidate,
  makeupStateWarns,
  modeKeepsAudience,
  OVER_STATES,
  sameAudience,
} from "@quiz/domain";

import {
  attempts,
  audienceAdmits,
  classrooms,
  enrollments,
  evaluationAudience,
  evaluationItems,
  evaluations,
  gradebookColumns,
  gradebookMarks,
  officialAttempt,
  questionVersions,
} from "../../db/schema.js";
import { EvaluationError, type DbOrTx, type EvaluationRecord } from "./shared.js";

/** The roster lines of an evaluation's partial audience, or null for the whole classroom. */
export async function audienceOf(db: DbOrTx, row: Pick<EvaluationRecord, "id" | "partialAudience">): Promise<string[] | null> {
  if (!row.partialAudience) return null;
  const rows = await db
    .select({ id: evaluationAudience.enrollmentId })
    .from(evaluationAudience)
    .where(eq(evaluationAudience.evaluationId, row.id))
    .orderBy(asc(evaluationAudience.enrollmentId));
  return rows.map((r) => r.id);
}

/** The roster lines of each partial audience, by evaluation; absent for the whole classroom. */
export async function audienceSets(db: DbOrTx, rows: readonly Pick<EvaluationRecord, "id" | "partialAudience">[]): Promise<Map<string, Set<string>>> {
  const ids = rows.filter((r) => r.partialAudience).map((r) => r.id);
  if (ids.length === 0) return new Map();
  const lines = await db
    .select({ id: evaluationAudience.evaluationId, enrollmentId: evaluationAudience.enrollmentId })
    .from(evaluationAudience)
    .where(inArray(evaluationAudience.evaluationId, ids));
  const sets = new Map(ids.map((id) => [id, new Set<string>()]));
  for (const line of lines) sets.get(line.id)!.add(line.enrollmentId);
  return sets;
}

/** How many students each partial audience holds, by evaluation (staff seats never counted); absent for the whole classroom. */
export async function audienceCounts(db: DbOrTx, rows: readonly Pick<EvaluationRecord, "id" | "partialAudience">[]): Promise<Map<string, number>> {
  const ids = rows.filter((r) => r.partialAudience).map((r) => r.id);
  if (ids.length === 0) return new Map();
  const counted = await db
    .select({ id: evaluationAudience.evaluationId, n: count() })
    .from(evaluationAudience)
    .innerJoin(enrollments, eq(enrollments.id, evaluationAudience.enrollmentId))
    .where(and(inArray(evaluationAudience.evaluationId, ids), eq(enrollments.staff, false)))
    .groupBy(evaluationAudience.evaluationId);
  const byId = new Map(counted.map((c) => [c.id, c.n]));
  return new Map(ids.map((id) => [id, byId.get(id) ?? 0]));
}

/**
 * Writes `audience` on an evaluation of `classroomId`, replacing what it had:
 * every id must be a student line of that classroom — a staff seat is always
 * in and never listed, another classroom's line is unknown
 * (`422 audience_unknown`). The rule of WHEN it may change is the caller's
 * ({@link setAudience}); this is the write alone.
 */
export async function writeAudience(db: DbOrTx, evaluationId: string, classroomId: string, audience: Audience): Promise<void> {
  if (audience !== null && audience.length > 0) {
    const [found] = await db
      .select({ n: count() })
      .from(enrollments)
      .where(and(inArray(enrollments.id, [...audience]), eq(enrollments.classroomId, classroomId), eq(enrollments.staff, false)));
    if ((found?.n ?? 0) !== audience.length) throw new EvaluationError("audience_unknown");
  }
  await db.delete(evaluationAudience).where(eq(evaluationAudience.evaluationId, evaluationId));
  if (audience !== null && audience.length > 0) {
    await db.insert(evaluationAudience).values(audience.map((enrollmentId) => ({ evaluationId, enrollmentId })));
  }
  await db.update(evaluations).set({ partialAudience: audience !== null, updatedAt: new Date() }).where(eq(evaluations.id, evaluationId));
}

/**
 * The patch of an evaluation's audience (ADR-152 §6), on the row LOCKED by
 * the caller's transaction — a ticker's move to the lobby or to the close
 * between the route's read and this write must not let a narrowing land on
 * a sat evaluation. `mode` is the mode the patch leaves behind. Returns the
 * audience before and after, for the audit; null when nothing moved.
 */
export async function setAudience(
  db: DbOrTx,
  locked: EvaluationRecord,
  mode: EvaluationRecord["mode"],
  after: Audience,
): Promise<{ before: Audience; after: Audience } | null> {
  const before = await audienceOf(db, locked);
  const refusal = audienceRefusal({ mode, state: locked.state, before, after });
  if (refusal) throw new EvaluationError(refusal);
  if (sameAudience(before, after)) return null;
  await writeAudience(db, locked.id, locked.classroomId!, after);
  return { before, after: after === null ? null : [...after].sort() };
}

/** A change of mode that would leave a partial audience on anything but an exam (`422 audience_exam_only`). */
export async function assertModeKeepsAudience(db: DbOrTx, row: EvaluationRecord, mode: EvaluationRecord["mode"]): Promise<void> {
  if (!modeKeepsAudience(mode, await audienceOf(db, row))) throw new EvaluationError("audience_exam_only");
}

/**
 * ADR-152 §3: the make-up dialog's list for the source exam `source` — its
 * student lines (its own audience's, if it has one) without a handed-in
 * official attempt (a paper copy is one), and every excused one, each with
 * its state on the source. The source's gradebook column is read by join,
 * never written: nothing is ever written back to the source.
 */
export async function makeupCandidates(db: DbOrTx, source: EvaluationRecord): Promise<MakeupCandidate[]> {
  const handedIn = db
    .select({ userId: attempts.userId })
    .from(attempts)
    .where(and(eq(attempts.evaluationId, source.id), officialAttempt, inArray(attempts.state, [...FINISHED_ATTEMPT_STATES])));
  const rows = await db
    .select({
      enrollmentId: enrollments.id,
      nom: enrollments.nom,
      prenom: enrollments.prenom,
      email: enrollments.email,
      userId: enrollments.userId,
      handedIn: sql<boolean>`(${and(isNotNull(enrollments.userId), inArray(enrollments.userId, handedIn))})`,
      mark: gradebookMarks.kind,
    })
    .from(enrollments)
    .leftJoin(gradebookColumns, eq(gradebookColumns.evaluationId, source.id))
    .leftJoin(gradebookMarks, and(eq(gradebookMarks.columnId, gradebookColumns.id), eq(gradebookMarks.enrollmentId, enrollments.id)))
    .where(and(eq(enrollments.classroomId, source.classroomId!), audienceAdmits(source), eq(enrollments.staff, false)))
    .orderBy(asc(enrollments.nom), asc(enrollments.prenom), asc(enrollments.email));
  return rows.flatMap((r): MakeupCandidate[] => {
    const candidate = makeupCandidate({ handedIn: r.handedIn, mark: r.mark });
    if (candidate === null) return [];
    return [
      {
        enrollmentId: r.enrollmentId,
        nom: r.nom,
        prenom: r.prenom,
        email: r.email,
        claimed: r.userId !== null,
        state: candidate.state,
        preselected: candidate.preselected,
        warn: makeupStateWarns(candidate.state),
      },
    ];
  });
}

/**
 * ADR-152 §4: the make-ups of `row` not over yet that share at least one
 * question with it — what its release with the key, or its blank practice
 * (ADR-142), would show early to students who may still sit them.
 */
export async function openMakeupsOf(db: DbOrTx, row: Pick<EvaluationRecord, "id">): Promise<{ id: string; title: string; state: EvaluationRecord["state"] }[]> {
  const makeups = await db
    .select({ id: evaluations.id, title: evaluations.title, state: evaluations.state })
    .from(evaluations)
    .where(and(eq(evaluations.makeupOf, row.id), notInArray(evaluations.state, [...OVER_STATES])))
    .orderBy(asc(evaluations.createdAt));
  if (makeups.length === 0) return [];
  const questionsOf = (ids: string[]) =>
    db
      .selectDistinct({ evaluationId: evaluationItems.evaluationId, questionId: questionVersions.questionId })
      .from(evaluationItems)
      .innerJoin(questionVersions, eq(questionVersions.id, evaluationItems.questionVersionId))
      .where(inArray(evaluationItems.evaluationId, ids));
  const [own, theirs] = await Promise.all([questionsOf([row.id]), questionsOf(makeups.map((m) => m.id))]);
  const shared = new Set(own.map((q) => q.questionId));
  const sharing = new Set(theirs.filter((q) => shared.has(q.questionId)).map((q) => q.evaluationId));
  return makeups.filter((m) => sharing.has(m.id));
}

/**
 * ADR-152, N-SEC-20: where a partial evaluation's listing hints go — its
 * course's staff (`course:<id>`) and the claimed lines of its audience
 * (`user:<id>`), NEVER `classroom:<id>`, where every classmate listens. The
 * bus asks it through the resolver this module registers (`realtime/bus.ts`).
 */
export async function audienceTopics(db: DbOrTx, evaluation: { id: string; classroomId: string | null }): Promise<Topic[]> {
  if (evaluation.classroomId === null) return [];
  const evaluationId = evaluation.id;
  // By the classroom, not the evaluation: a deleted one still tells its course's staff.
  const [room] = await db.select({ courseId: classrooms.courseId }).from(classrooms).where(eq(classrooms.id, evaluation.classroomId));
  if (!room) return [];
  const users = await db
    .select({ userId: enrollments.userId })
    .from(evaluationAudience)
    .innerJoin(enrollments, eq(enrollments.id, evaluationAudience.enrollmentId))
    .where(and(eq(evaluationAudience.evaluationId, evaluationId), isNotNull(enrollments.userId)));
  return [`course:${room.courseId}`, ...users.map((u) => `user:${u.userId!}` as const)];
}
