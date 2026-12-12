/**
 * The fixture of the WP5 tests: a course, a classroom, a roster, a pool with
 * published questions, and an evaluation whose items are frozen on them.
 *
 * Everything goes through the REAL paths (`pool/service.ts` publishes,
 * `evaluation/service.ts` adds the items), so a test never asserts against a
 * hand-built row that the production code would have written differently.
 * The question type is the fake of `./fakeType.ts`, registered through
 * `registerForTests`: the tests own its behaviour completely.
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import type { EvaluationMode, EvaluationSettings } from "@quiz/contracts";

import type { TestClock } from "../clock.js";
import type { Db } from "../db/client.js";
import {
  classrooms,
  coursePools,
  courseStaff,
  courses,
  enrollments,
  evaluations,
  pools,
  questions,
  users,
} from "../db/schema.js";
import {
  answerToStudent,
  attemptItemView,
  beginAttempt,
  closeEvaluation,
  ensureAttempt,
  enterEvaluation,
  participantOf,
  saveAnswer,
  submitAttempt,
} from "../modules/live/service.js";
import * as evaluationService from "../modules/evaluation/service.js";
import { loadConfig, typeOf } from "../modules/pool/config.js";
import * as poolService from "../modules/pool/service.js";
import type { InstanceAttempt } from "../modules/pool/service.js";

interface SeedOptions {
  teacherId?: string;
  /** Existing user ids to enrol; otherwise `students` accounts are created. */
  studentIds?: string[];
  students?: number;
  questions?: number;
  mode?: EvaluationMode;
  settings?: Partial<EvaluationSettings>;
  durationS?: number | null;
  opensAt?: Date | null;
  closesAt?: Date | null;
  /** Accommodation of the FIRST student, in percent (F-ORG-07). */
  timeBonusPercent?: number;
}

export interface Seeded {
  courseId: string;
  classroomId: string;
  poolId: string;
  teacherId: string;
  studentIds: string[];
  evaluationId: string;
  questionIds: string[];
  itemIds: string[];
}

async function makeUser(db: Db, role: "teacher" | "student"): Promise<string> {
  const id = randomUUID();
  await db.insert(users).values({
    id,
    oidcSub: `test-${id}`,
    email: `${role}-${id.slice(0, 8)}@heig.test`,
    givenName: "Test",
    familyName: role,
    role,
  });
  return id;
}

/**
 * One published question: by default of the fake `short` type, with a known
 * answer (`answer-<name>`); `content` names another type and its config.
 */
export async function publishQuestion(
  db: Db,
  poolId: string,
  ownerId: string,
  name: string,
  content?: { type: string; config: unknown },
): Promise<string> {
  const { id } = await poolService.createQuestion(db, {
    poolId,
    type: content?.type ?? "short",
    internalName: name,
    createdBy: ownerId,
  });
  const [question] = await db.select().from(questions).where(eq(questions.id, id));
  await poolService.putDraft(db, question!, {
    config: content?.config ?? { statement: `Statement of ${name}`, answer: `answer-${name}` },
  });
  await poolService.publishQuestion(db, question!, { userId: ownerId });
  return id;
}

/**
 * The retake rule of an exercise WITHOUT retakes, said explicitly: a new
 * exercise takes retakes by default (ADR-025 §2, amended 2026-12-12), so a
 * world that means one attempt per student (a reopen, an attempt count)
 * switches the rule off in `settings`.
 */
export const NO_RETAKES = { enabled: false, keep: "best", maxAttempts: null } as const;

export async function seedLive(db: Db, options: SeedOptions = {}): Promise<Seeded> {
  const teacherId = options.teacherId ?? (await makeUser(db, "teacher"));
  const studentIds =
    options.studentIds ??
    (await Promise.all(
      Array.from({ length: options.students ?? 2 }, () => makeUser(db, "student")),
    ));

  const courseId = randomUUID();
  await db.insert(courses).values({ id: courseId, name: "Programmation C", code: `PRG-${courseId}` });
  await db.insert(courseStaff).values({ courseId, userId: teacherId });

  const classroomId = randomUUID();
  await db.insert(classrooms).values({ id: classroomId, courseId, name: "A", period: "2026-A" });

  for (const [index, userId] of studentIds.entries()) {
    await db.insert(enrollments).values({
      id: randomUUID(),
      classroomId,
      nom: `Nom${index}`,
      prenom: `Prenom${index}`,
      email: `student-${index}-${classroomId.slice(0, 6)}@heig.test`,
      userId,
      claimedAt: new Date(),
      timeBonusPercent: index === 0 ? (options.timeBonusPercent ?? 0) : 0,
    });
  }

  const poolId = randomUUID();
  await db.insert(pools).values({ id: poolId, name: "Pool", ownerId: teacherId });
  await db.insert(coursePools).values({ courseId, poolId });

  const questionIds: string[] = [];
  for (let i = 0; i < (options.questions ?? 2); i++) {
    questionIds.push(await publishQuestion(db, poolId, teacherId, `q${i}`));
  }

  const evaluation = await evaluationService.createEvaluation(db, {
    classroomId,
    title: "Test évaluation",
    mode: options.mode ?? "exam",
    createdBy: teacherId,
  });
  await db
    .update(evaluations)
    .set({
      settings: { ...evaluationService.settingsOf(evaluation), ...(options.settings ?? {}) },
      durationS: options.durationS === undefined ? 1800 : options.durationS,
      opensAt: options.opensAt ?? null,
      closesAt: options.closesAt ?? null,
    })
    .where(eq(evaluations.id, evaluation.id));
  const stored = (await evaluationService.byId(db, evaluation.id))!;

  const items =
    questionIds.length === 0
      ? []
      : await evaluationService.addItems(
          db,
          stored,
          questionIds,
          (type, version) =>
            typeOf(type).defaultPoints(
              loadConfig(type, version),
            ),
          { attemptCount: 0 },
        );

  return {
    courseId,
    classroomId,
    poolId,
    teacherId,
    studentIds,
    evaluationId: evaluation.id,
    questionIds,
    itemIds: items.map((i) => i.id),
  };
}

/** Reloads the evaluation row; every service call takes the fresh one. */
export async function reload(db: Db, evaluationId: string) {
  return (await evaluationService.byId(db, evaluationId))!;
}

/**
 * Every student of `s` hands its exercise in at `now`, through the live
 * module's attempt path: its `onAttemptsEnded` hook creates the drill cards.
 */
export async function handIn(db: Db, s: Seeded, now: Date): Promise<void> {
  const evaluation = await evaluationService.applyState(db, await reload(db, s.evaluationId), "running", now);
  for (const userId of s.studentIds) {
    const participant = (await participantOf(db, evaluation, userId))!;
    const attempt = await beginAttempt(db, evaluation, await ensureAttempt(db, evaluation, participant, now), participant, now);
    await submitAttempt(db, evaluation, attempt, now);
  }
}

/**
 * The explicit Start of a participant (ADR-076): enters with `start: true`,
 * which always answers an attempt or the lobby, never the ready screen.
 */
export async function enterStarted(db: Db, input: Omit<Parameters<typeof enterEvaluation>[1], "start">) {
  const result = await enterEvaluation(db, { ...input, start: true });
  if (result.kind === "ready") throw new Error("a started entry never answers ready");
  return result;
}

/**
 * ADR-097: a CANONICAL answer as the student of `attempt` sends it — the
 * positions its view shows the choices at — for a test that states its
 * answers in the teacher's order. Send it with the `coordinates` marker.
 */
export async function shownAnswer(
  db: Db,
  evaluationId: string,
  itemId: string,
  attempt: InstanceAttempt,
  canonical: unknown,
): Promise<unknown> {
  const evaluation = (await evaluationService.byId(db, evaluationId))!;
  const entry = (await evaluationService.joinedItem(db, evaluationId, itemId))!;
  const { type, config, view } = attemptItemView(evaluation, entry, attempt);
  return answerToStudent(type, config, view, canonical);
}

/**
 * A closed evaluation of a fresh {@link seedLive}: each student opened an
 * attempt, one millisecond apart (the panel orders attempts by creation),
 * and answered the items for which `answer` returns a payload; `null` leaves
 * an item untouched.
 */
export async function closedWithAnswers(
  db: Db,
  clock: TestClock,
  options: SeedOptions,
  answer: (student: number, item: number) => unknown,
) {
  const seed = await seedLive(db, options);
  let evaluation = await evaluationService.applyState(db, await reload(db, seed.evaluationId), "running", clock.now());
  const items = await evaluationService.joinedItems(db, evaluation.id);
  const attempts = [];
  for (const [index, userId] of seed.studentIds.entries()) {
    clock.advance(1);
    const participant = (await participantOf(db, evaluation, userId))!;
    const created = await ensureAttempt(db, evaluation, participant, clock.now());
    const attempt = await beginAttempt(db, evaluation, created, participant, clock.now());
    for (const [itemIndex, item] of items.entries()) {
      const payload = answer(index, itemIndex);
      if (payload === null) continue;
      await saveAnswer(db, { evaluation, attempt, itemId: item.item.id, payload, revision: 1, now: clock.now() });
    }
    attempts.push(attempt);
  }
  evaluation = await closeEvaluation(db, evaluation, clock.now());
  return { seed, evaluation, items, attempts };
}
