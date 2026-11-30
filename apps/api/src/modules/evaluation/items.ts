/** The item list of an evaluation, the pools it draws from, and the copy. */
import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import type { ItemPatch, ItemRow, PoolSummary, TemplateItemRef } from "@quiz/contracts";
import {
  copiedCounting,
  evaluationTotal,
  itemListLock,
  lacksGradedPoints,
  textOnRemoval,
  type Audience,
  type ItemCounting,
} from "@quiz/domain";

import type { Db } from "../../db/client.js";
import {
  coursePools,
  classrooms,
  evaluationItems,
  evaluations,
  pools,
  questionVersions,
  questions,
} from "../../db/schema.js";
import { exampleConfig, listPools, typeOf } from "../pool/service.js";
import {
  type EvaluationRecord,
  type DbOrTx,
  type EvaluationHome,
  assertItemListEditable,
  EvaluationError,
  questionRefused,
} from "./shared.js";
import { copyProvidedDocuments } from "./providedDocuments.js";
import { audienceOf, writeAudience } from "./audience.js";
import { attemptCount, byId, classroomIdOf, type JoinedItem, joinedItems, itemRows } from "./reads.js";
import type { ItemRecord } from "./shared.js";
import { countingCoursePool, type Caller } from "../guards.js";

/**
 * THE pools a home may draw questions from (F-EVAL-01, ADR-031 addendum c):
 * those linked to its course — a template's own, or its classroom's. The one
 * source behind `addItems`, the picker, every copy into a classroom and a
 * template's `poolUnlinked` flag.
 */
export async function coursePoolIds(db: DbOrTx, home: EvaluationHome): Promise<Set<string>> {
  const rows =
    "courseId" in home
      ? await db
          .select({ poolId: coursePools.poolId })
          .from(coursePools)
          .where(and(eq(coursePools.courseId, home.courseId), countingCoursePool))
      : await db
          .select({ poolId: coursePools.poolId })
          .from(classrooms)
          .innerJoin(coursePools, eq(coursePools.courseId, classrooms.courseId))
          .where(and(eq(classrooms.id, home.classroomId), countingCoursePool));
  return new Set(rows.map((r) => r.poolId));
}

/** THE test of F-EVAL-01: the question sits in one of the course's pools. */
export function inLinkedPool(question: { poolId: string | null }, linked: Set<string>): boolean {
  return question.poolId !== null && linked.has(question.poolId);
}

/** Where a row lives: its course for a template, its classroom otherwise. */
function homeOf(row: EvaluationRecord): EvaluationHome {
  return row.courseId !== null ? { courseId: row.courseId } : { classroomId: classroomIdOf(row) };
}

/**
 * The pools the question picker offers (F-EVAL-01): exactly the ones linked
 * to the course, the same set `addItems` enforces — a pool the teacher
 * reaches but the course does not draw from would only end in
 * `422 question_not_in_course`.
 */
export async function listCoursePools(
  db: Db,
  home: EvaluationHome,
  viewer: Caller,
): Promise<PoolSummary[]> {
  const ids = await coursePoolIds(db, home);
  if (ids.size === 0) return [];
  return listPools(db, inArray(pools.id, [...ids]), viewer);
}

/** The latest PUBLISHED version of each question, or null when there is none. */
export async function latestPublished(
  db: DbOrTx,
  questionIds: string[],
): Promise<Map<string, typeof questionVersions.$inferSelect>> {
  if (questionIds.length === 0) return new Map();
  const rows = await db
    .select()
    .from(questionVersions)
    .where(
      and(inArray(questionVersions.questionId, questionIds), isNotNull(questionVersions.number)),
    )
    .orderBy(asc(questionVersions.questionId), desc(questionVersions.number));
  const out = new Map<string, typeof questionVersions.$inferSelect>();
  for (const row of rows) if (!out.has(row.questionId)) out.set(row.questionId, row);
  return out;
}

/**
 * F-EVAL-02: the type decides an item's default weight, from the config it
 * owns — this module never looks inside a config. A parameterized question's
 * structure is its example instance's (ADR-056). THE `defaultPoints` every
 * caller of {@link addItems} hands it: the routes, the seed, the training.
 */
export const defaultPoints = (type: string, version: typeof questionVersions.$inferSelect): number =>
  typeOf(type).defaultPoints(exampleConfig(type, version));

async function nextPosition(db: DbOrTx, evaluationId: string): Promise<number> {
  const [row] = await db
    .select({ max: sql<number | null>`max(${evaluationItems.position})` })
    .from(evaluationItems)
    .where(eq(evaluationItems.evaluationId, evaluationId));
  return (row?.max === null || row?.max === undefined ? -1 : Number(row.max)) + 1;
}

/**
 * Adds questions at the end, each frozen on its current published version
 * (F-EVAL-03). Points default to `type.defaultPoints` and the presence of a
 * key to `type.hasKey` — both supplied by the caller, so this file never
 * imports the registry. A version without a key is refused
 * (`422 question_keyless`): only a poll runs one.
 */
export async function addItems(
  db: DbOrTx,
  row: EvaluationRecord,
  questionIds: string[],
  defaultPoints: (type: string, version: typeof questionVersions.$inferSelect) => number,
  ctx: { attemptCount: number },
  keyed: (type: string, version: typeof questionVersions.$inferSelect) => boolean = () => true,
): Promise<ItemRow[]> {
  assertItemListEditable(row, ctx);
  const allowed = await coursePoolIds(db, homeOf(row));
  const found = await db.select().from(questions).where(inArray(questions.id, questionIds));
  const byQuestion = new Map(found.map((q) => [q.id, q]));
  const versions = await latestPublished(db, questionIds);

  let position = await nextPosition(db, row.id);
  const values: (typeof evaluationItems.$inferInsert)[] = [];
  for (const questionId of questionIds) {
    const question = byQuestion.get(questionId);
    if (!question || question.deletedAt !== null || !inLinkedPool(question, allowed)) {
      throw questionRefused("question_not_in_course", questionId);
    }
    const version = versions.get(questionId);
    if (!version) throw questionRefused("no_published_version", questionId);
    if (!keyed(question.type, version)) throw questionRefused("question_keyless", questionId);
    values.push({
      id: randomUUID(),
      evaluationId: row.id,
      position: position++,
      questionVersionId: version.id,
      points: defaultPoints(question.type, version),
      milestone: false,
    });
  }
  if (values.length > 0) await db.insert(evaluationItems).values(values);
  return itemRows(db, row.id);
}

export async function patchItem(
  db: DbOrTx,
  row: EvaluationRecord,
  itemId: string,
  patch: ItemPatch,
  ctx: { attemptCount: number },
): Promise<ItemRow[]> {
  assertItemListEditable(row, ctx);
  const next: Partial<typeof evaluationItems.$inferInsert> = {};
  if (patch.points !== undefined) next.points = patch.points;
  if (patch.milestone !== undefined) next.milestone = patch.milestone;
  if (patch.counting !== undefined) next.counting = patch.counting;
  if (patch.intro !== undefined) next.intro = patch.intro;
  if (patch.introScope !== undefined) next.introScope = patch.introScope;
  // ADR-143: a scope belongs to a text. Removing the text resets it; a
  // section is never opened by an item left without one.
  if (patch.intro === null) {
    if (patch.introScope === "following") throw new EvaluationError("intro_scope_without_text");
    next.introScope = "item";
  }
  // Opening a section on the text the item already holds: the UPDATE itself
  // requires that text, so no read can race the write into the check.
  const needsText = next.introScope === "following" && patch.intro === undefined;
  const written = await db
    .update(evaluationItems)
    .set(next)
    .where(
      and(
        eq(evaluationItems.id, itemId),
        eq(evaluationItems.evaluationId, row.id),
        needsText ? isNotNull(evaluationItems.intro) : undefined,
      ),
    )
    .returning({ id: evaluationItems.id });
  if (needsText && written.length === 0) throw new EvaluationError("intro_scope_without_text");
  return itemRows(db, row.id);
}

/**
 * The grading-time counting act (ADR-108): an item becomes `normal`, `bonus`
 * or `neutralized` AFTER the item list froze — the opposite gate of
 * {@link patchItem}'s. Never on a poll, never down to a total of 0
 * (`no_graded_points`, as the readiness check says it). Only the item's
 * `counting` is written; the stored gradings are never touched, the sums
 * apply it (`countedPoints`), so it is reversible any number of times. Under
 * the evaluation's row lock, so two concurrent changes cannot both pass the
 * total check. Returns the counting it replaced, or null for an item the
 * evaluation does not hold.
 */
export async function setItemCounting(
  tx: DbOrTx,
  row: EvaluationRecord,
  itemId: string,
  counting: ItemCounting,
): Promise<ItemCounting | null> {
  if (row.mode === "poll") throw new EvaluationError("counting_poll");
  // The item first, then the evaluation: the order of every grading writer,
  // which locks the item (ADR-128 §13) before it flags the evaluation
  // modified after release. The other way round, the two deadlock.
  await tx.select({ id: evaluationItems.id }).from(evaluationItems).where(eq(evaluationItems.id, itemId)).for("no key update");
  const [locked] = await tx.select().from(evaluations).where(eq(evaluations.id, row.id)).for("update");
  if (!locked) return null;
  const items = await tx
    .select({ id: evaluationItems.id, points: evaluationItems.points, counting: evaluationItems.counting })
    .from(evaluationItems)
    .where(eq(evaluationItems.evaluationId, row.id));
  const item = items.find((i) => i.id === itemId);
  if (!item) return null;
  if (itemListLock(locked.state, await attemptCount(tx, row.id)) === null) {
    throw new EvaluationError("counting_not_frozen");
  }
  const next = items.map((i) => (i.id === itemId ? { ...i, counting } : i));
  if (lacksGradedPoints(locked.mode, evaluationTotal(next))) {
    throw new EvaluationError(
      "illegal_transition",
      "no question would count towards the total (ADR-052, ADR-108)",
      { reason: "no_graded_points" },
    );
  }
  if (item.counting !== counting) {
    await tx.update(evaluationItems).set({ counting }).where(eq(evaluationItems.id, itemId));
  }
  return item.counting;
}

/**
 * Removes one item. Its text goes with it — unless it opens a section and
 * the next item, in the same section, has none: the text then moves there
 * (ADR-143, `textOnRemoval`), so the section survives its first question.
 * One transaction under the evaluation's row lock (a template's is already
 * held by `editTemplate`): the move, the removal and the renumbering land
 * together or not at all. The gate is read under the lock, attempts
 * recounted there: a count read before it may be stale (as in
 * `setItemCounting`).
 */
export async function deleteItem(
  db: DbOrTx,
  row: EvaluationRecord,
  itemId: string,
): Promise<ItemRow[]> {
  await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(evaluations).where(eq(evaluations.id, row.id)).for("update");
    if (!locked) return;
    assertItemListEditable(locked, { attemptCount: await attemptCount(tx, row.id) });
    const items = await tx
      .select()
      .from(evaluationItems)
      .where(eq(evaluationItems.evaluationId, row.id))
      .orderBy(asc(evaluationItems.position));
    const removed = items.find((item) => item.id === itemId);
    if (!removed) return;
    const { moveTo } = textOnRemoval(items, itemId, (item) => item);
    await tx.delete(evaluationItems).where(eq(evaluationItems.id, itemId));
    if (moveTo !== null) {
      await tx
        .update(evaluationItems)
        .set({ intro: removed.intro, introScope: removed.introScope })
        .where(eq(evaluationItems.id, moveTo));
    }
    // Positions stay dense: the grid, the CSV export and `forward_only` all
    // read `position` as an index, not as an opaque sort key.
    await renumber(tx, row.id, items.filter((item) => item.id !== itemId).map((item) => item.id));
  });
  return itemRows(db, row.id);
}

/**
 * Two-phase renumbering: every row is first pushed out of the way, then
 * given its final position. `(evaluation_id, position)` is unique and NOT
 * deferrable (see `db/evaluation.ts`), so a one-pass UPDATE would collide
 * with itself on any swap.
 */
async function renumber(db: DbOrTx, evaluationId: string, orderedIds: string[]): Promise<void> {
  if (orderedIds.length === 0) return;
  await db.transaction(async (tx) => {
    await tx
      .update(evaluationItems)
      .set({ position: sql`${evaluationItems.position} + 100000` })
      .where(eq(evaluationItems.evaluationId, evaluationId));
    for (const [index, id] of orderedIds.entries()) {
      await tx
        .update(evaluationItems)
        .set({ position: index })
        .where(
          and(eq(evaluationItems.id, id), eq(evaluationItems.evaluationId, evaluationId)),
        );
    }
  });
}

export async function reorderItems(
  db: DbOrTx,
  row: EvaluationRecord,
  itemIds: string[],
  ctx: { attemptCount: number },
): Promise<ItemRow[]> {
  assertItemListEditable(row, ctx);
  const existing = await db
    .select({ id: evaluationItems.id })
    .from(evaluationItems)
    .where(eq(evaluationItems.evaluationId, row.id));
  const known = new Set(existing.map((e) => e.id));
  // Anything the caller forgot keeps its relative place at the end, so a
  // stale browser tab can never drop an item by omitting it.
  const ordered = [...itemIds.filter((id) => known.has(id))];
  for (const id of existing.map((e) => e.id)) if (!ordered.includes(id)) ordered.push(id);
  await renumber(db, row.id, ordered);
  return itemRows(db, row.id);
}

/**
 * The one-click "update to the latest version" of F-EVAL-03. Refused as soon
 * as an attempt exists — a student who already answered would silently be
 * answering another question — and once the evaluation is opened (#79).
 */
export async function updateVersions(
  db: DbOrTx,
  row: EvaluationRecord,
  itemIds: string[] | undefined,
  ctx: { attemptCount: number },
): Promise<ItemRow[]> {
  assertItemListEditable(row, ctx, "attempts_exist");
  const joined = await joinedItems(db, row.id);
  const targets = itemIds === undefined ? joined : joined.filter((j) => itemIds.includes(j.item.id));
  const versions = await latestPublished(db, [...new Set(targets.map((j) => j.question.id))]);
  for (const target of targets) {
    const latest = versions.get(target.question.id);
    if (!latest || latest.id === target.version.id) continue;
    await db
      .update(evaluationItems)
      .set({ questionVersionId: latest.id })
      .where(eq(evaluationItems.id, target.item.id));
  }
  return itemRows(db, row.id);
}

/** An item as a refusal names it: where it sits and which question it plays. */
export function itemRef(j: JoinedItem): TemplateItemRef {
  return { position: j.item.position, questionId: j.question.id, internalName: j.question.internalName };
}

/** The items frozen on a version since marked deprecated: a copy's warning, never a refusal. */
export const deprecatedRefs = (joined: readonly JoinedItem[]): TemplateItemRef[] =>
  joined.filter((j) => j.version.deprecatedAt !== null).map(itemRef);

/** The items whose question sits in no pool of `linked` (F-EVAL-01). */
export const unlinkedRefs = (joined: readonly JoinedItem[], linked: Set<string>): TemplateItemRef[] =>
  joined.filter((j) => !inLinkedPool(j.question, linked)).map(itemRef);

/**
 * F-EVAL-01, the rule `addItems` enforces, for every copy of items INTO A
 * CLASSROOM — a duplicate, an instance, a pull: its course must link the pool
 * of every question, or the copy is refused and names them. The course's
 * links are read, not locked: a pool unlinked in that instant leaves one copy
 * still playing it, like an item added just before.
 */
export async function assertPoolsLinked(
  db: DbOrTx,
  home: { classroomId: string },
  joined: readonly JoinedItem[],
): Promise<void> {
  const unlinked = unlinkedRefs(joined, await coursePoolIds(db, home));
  if (unlinked.length > 0) throw new EvaluationError("template_pool_unlinked", undefined, { items: unlinked });
}

/**
 * A template pull (F-EVAL-26): the evaluation's items REPLACED by copies of
 * `items`. The old items go, and with them — by cascade — any answer or
 * grading on them, which is why the caller holds the evaluation's row lock
 * and has seen no attempt under it (`assertItemListEditable`).
 */
export async function replaceItems(
  tx: DbOrTx,
  evaluationId: string,
  items: readonly ItemRecord[],
): Promise<void> {
  await tx.delete(evaluationItems).where(eq(evaluationItems.evaluationId, evaluationId));
  await copyItems(tx, evaluationId, items);
}

/**
 * THE copy of an item list into `evaluationId`: the SAME frozen versions,
 * points, order, milestones, countings (a neutralized item comes back normal,
 * `copiedCounting`, ADR-108) and intros with their scopes (ADR-084, ADR-143), under new ids — copying must never silently
 * upgrade a question. Written by `copyEvaluation` and by a template pull
 * (F-EVAL-26), inside the caller's transaction.
 */
export async function copyItems(
  tx: DbOrTx,
  evaluationId: string,
  items: readonly ItemRecord[],
): Promise<void> {
  if (items.length === 0) return;
  await tx.insert(evaluationItems).values(
    items.map((item) => ({
      id: randomUUID(),
      evaluationId,
      position: item.position,
      questionVersionId: item.questionVersionId,
      points: item.points,
      milestone: item.milestone,
      counting: copiedCounting(item.counting),
      intro: item.intro,
      introScope: item.introScope,
    })),
  );
}

/**
 * THE copy of an evaluation into a new draft: its settings, grade scale,
 * feedback and MCQ policies, duration, and its items — the SAME frozen
 * versions, points, order, milestones and bonus items (never a neutralization,
 * ADR-108) — and the documents it provides, when the copy stays in the
 * course (ADR-144 §7). Duplicate, "Save as template" and
 * "Instantiate" differ only in the home and the origin. A copy into a
 * course is a template, at revision 1, and carries nothing of a run (dates,
 * IP list); a copy into a classroom keeps them — a template has none to
 * give. No copy carries a poll's session code: a code names one session
 * (ADR-014), and an exam or an exercise has none (ADR-053). A copy into
 * its own classroom keeps a partial audience and its make-up link (ADR-152);
 * into another classroom or a course, it drops both — or takes the
 * `audience` and `makeupOf` a make-up hands it. One transaction: a copy is
 * never half-made.
 */
export async function copyEvaluation(db: DbOrTx, row: EvaluationRecord, target: CopyTarget): Promise<EvaluationRecord> {
  return (await copyWithAudience(db, row, target)).row;
}

interface CopyTarget {
    home: EvaluationHome;
    title: string;
    createdBy: string;
    /** An instance records the template and the revision it came from. */
    origin?: { templateId: string; revision: number };
    /** A make-up (ADR-152): the audience it is sat by, and the exam it makes up for. */
    makeup?: { audience: Audience; of: string };
}

/**
 * {@link copyEvaluation}, with the partial audience it wrote (ADR-152): null
 * for the whole classroom — the make-up's and the duplicate's audit read it.
 */
export async function copyWithAudience(
  db: DbOrTx,
  row: EvaluationRecord,
  target: CopyTarget,
): Promise<{ row: EvaluationRecord; audience: Audience }> {
  const id = randomUUID();
  const joined = await joinedItems(db, row.id);
  // ADR-152: who sits the copy — the make-up's audience, the source's own in its own classroom, else the whole classroom.
  const sameRoom = "classroomId" in target.home && target.home.classroomId === row.classroomId;
  const audience = target.makeup ? target.makeup.audience : sameRoom ? await audienceOf(db, row) : null;
  const makeupOf = target.makeup ? target.makeup.of : sameRoom ? row.makeupOf : null;
  // A copy into a classroom — of this course or of another — draws only from
  // the pools its course links.
  if ("classroomId" in target.home) await assertPoolsLinked(db, target.home, joined);
  const home =
    "courseId" in target.home
      ? { courseId: target.home.courseId, revision: 1 }
      : {
          classroomId: target.home.classroomId,
          opensAt: row.opensAt,
          closesAt: row.closesAt,
          ipAllowlist: row.ipAllowlist,
          originTemplateId: target.origin?.templateId ?? null,
          originRevision: target.origin?.revision ?? null,
          makeupOf,
        };
  let written: Audience = null;
  await db.transaction(async (tx) => {
    await tx.insert(evaluations).values({
      id,
      ...home,
      title: target.title,
      mode: row.mode,
      state: "draft",
      settings: row.settings,
      gradingScale: row.gradingScale,
      feedbackPolicy: row.feedbackPolicy,
      mcqPolicy: row.mcqPolicy,
      durationS: row.durationS,
      createdBy: target.createdBy,
    });
    await copyItems(tx, id, joined.map((j) => j.item));
    // ADR-144 §7: the documents of the copy's course — all of them within
    // the course, none into another.
    await copyProvidedDocuments(tx, row.id, id, target.home);
    if (audience !== null && "classroomId" in target.home) written = await writeAudience(tx, id, target.home.classroomId, audience);
  });
  return { row: (await byId(db, id))!, audience: written };
}
