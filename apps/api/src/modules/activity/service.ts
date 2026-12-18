/**
 * The activities of every kind, where a page lists them together (ADR-035
 * §2). Each list is the concatenation of the kinds' own; the web app orders
 * and groups the rows itself (`activities/model.ts`).
 *
 * `CARD_KINDS` is a plain list, not a registry: a kind is added here by
 * hand, in the same pull request as its kind (the projects: M3-01, filled
 * by M3-02; the surveys: ADR-153). Every kind gives cards; `GRADED_KINDS`
 * are those of the narrower level (`kind.ts`): a survey is never graded, so
 * it never reaches the gradebook. One flag, one gate at the list: the
 * staff's lists carry the surveys only when the route says so
 * ({@link StaffLists}), the student's cards only when surveys are on
 * and their session can read them.
 */
import { and, eq, inArray } from "drizzle-orm";

import type {
  GradebookActivityKind,
  PracticeCard,
  ActivityStats,
  ActivitySummary,
  StudentActivities,
  StudentClassroomPage,
  StudentHome,
} from "@quiz/contracts";
import { activityBucket } from "@quiz/domain";

import type { SessionAuth } from "../../auth/sessionAuth.js";
import { iso } from "../../clock.js";
import type { Db } from "../../db/client.js";
import { enrollments, evaluationAudience } from "../../db/schema.js";
import type { EvaluationHome } from "../evaluation/service.js";
import { studentSeat, studentSession, surveyStudentSession, type Caller, type ReadableClassroom } from "../guards.js";
import { hasStudentGroupSets, studentGroupSetCards } from "../group/service.js";
import { hasJournal } from "../journal/service.js";
import { studentClassroomHeader } from "../org/service.js";
import { evaluationActivity } from "./evaluation.js";
import type { GradebookColumnFacts, GradebookEntry, StudentGradebookEntry, StudentScope } from "./kind.js";
import { projectActivity } from "./project.js";
import { surveyActivity } from "./survey.js";

const GRADED_KINDS = [evaluationActivity, projectActivity] as const;
const CARD_KINDS = [...GRADED_KINDS, surveyActivity] as const;

/**
 * What the staff's lists may carry beyond the graded kinds: the surveys,
 * only while they are on and to a caller the survey module itself admits —
 * its own portal session (ADR-153 §8; the route decides, `routes.ts`).
 */
export interface StaffLists {
  surveys: boolean;
}

/** `GET /activities`: what the caller manages in their own name, every kind the route lets in. */
export async function listForTeacher(db: Db, caller: Caller, now: Date, lists: StaffLists): Promise<ActivitySummary[]> {
  const kinds = lists.surveys ? CARD_KINDS : GRADED_KINDS;
  return (await Promise.all(kinds.map((k) => k.listForTeacher(db, caller, now)))).flat();
}

/**
 * `GET /activities/stats`: the students of what is open, each once. The
 * classrooms come from the caller's own list, so the scope is the kinds'
 * access predicates and nothing new (invariant 6); "open" is
 * `activityBucket`, the page's own rule. A student is an enrollment that is
 * not a staff seat, known by its email (claimed or not), so one enrolled in
 * two of those classrooms counts once. `classSizes` is each open
 * activity's class size by the same rule — an evaluation of partial
 * audience (ADR-152) counts its audience, never its classroom.
 */
export async function statsForTeacher(db: Db, caller: Caller, now: Date, lists: StaffLists): Promise<ActivityStats> {
  const open = (await listForTeacher(db, caller, now, lists)).filter(
    (a) => activityBucket(a.state) === "open" && a.classroom !== null,
  );
  if (open.length === 0) return { studentsInProgress: 0, classSizes: [] };
  // ADR-152: an evaluation of partial audience counts its audience, never its classroom.
  const audienceOf = (a: ActivitySummary) => (a.kind === "evaluation" ? a.audienceCount : null);
  const classroomIds = [...new Set(open.filter((a) => audienceOf(a) === null).map((a) => a.classroom!.id))];
  const partialIds = open.filter((a) => audienceOf(a) !== null).map((a) => a.id);
  const student = eq(enrollments.staff, false);
  // Distinct by e-mail across classrooms and audiences: a student in two of them counts once.
  const [inRooms, inAudiences] = await Promise.all([
    classroomIds.length === 0
      ? []
      : db
          .selectDistinct({ classroomId: enrollments.classroomId, email: enrollments.email })
          .from(enrollments)
          .where(and(inArray(enrollments.classroomId, classroomIds), student)),
    partialIds.length === 0
      ? []
      : db
          .selectDistinct({ email: enrollments.email })
          .from(evaluationAudience)
          .innerJoin(enrollments, eq(enrollments.id, evaluationAudience.enrollmentId))
          .where(and(inArray(evaluationAudience.evaluationId, partialIds), student)),
  ]);
  const roomSize = new Map<string, number>();
  for (const row of inRooms) roomSize.set(row.classroomId, (roomSize.get(row.classroomId) ?? 0) + 1);
  return {
    studentsInProgress: new Set([...inRooms, ...inAudiences].map((row) => row.email)).size,
    classSizes: open.map((a) => audienceOf(a) ?? roomSize.get(a.classroom!.id) ?? 0),
  };
}

/** What every kind adds to the student's Activities: its cards, the running polls, and the past series (ADR-122). */
type KindCards = Omit<StudentActivities, "groupSets"> & { practice?: PracticeCard[] };

/**
 * The student's Activities, every classroom or one: every kind's groups,
 * concatenated; and the group sets open to them (F-PROJ-22, S3), none to a
 * confined session.
 */
async function studentCards(
  db: Db,
  caller: Caller,
  now: Date,
  scope: StudentScope,
): Promise<StudentActivities & { practice: PracticeCard[] }> {
  const visible = scope.surveys && surveyStudentSession(scope.session) ? CARD_KINDS : GRADED_KINDS;
  const [kinds, groupSets] = await Promise.all([
    Promise.all(visible.map((k): Promise<KindCards> => k.studentCards(db, caller, now, scope))),
    scope.session === "confined" ? [] : studentGroupSetCards(db, caller.id, now, scope.classroomId),
  ]);
  return {
    polls: kinds.flatMap((k) => k.polls),
    groupSets,
    open: kinds.flatMap((k) => k.open),
    upcoming: kinds.flatMap((k) => k.upcoming),
    past: kinds.flatMap((k) => k.past),
    practice: kinds.flatMap((k) => k.practice ?? []),
  };
}

/**
 * `GET /student/home` (F-ORG-14): the Activities of every classroom the
 * caller holds a claimed seat in, every kind — the summary of what is open
 * now and what is coming. The student payload whoever asks: a student, a
 * teacher through their staff seat (ADR-018), an impersonation session. A
 * confined session (`seb`, `kiosk`) gets its evaluations and no project.
 */
export async function studentHome(
  db: Db,
  caller: Caller,
  auth: SessionAuth | null,
  now: Date,
  { codespace = false, surveys = false }: { codespace?: boolean; surveys?: boolean } = {},
): Promise<StudentHome> {
  const session = studentSession(auth);
  const { practice, ...cards } = await studentCards(db, caller, now, { session, codespace, surveys });
  // ADR-122, "Past series": never on a trusted client, which sits one evaluation.
  return { ...cards, practice: session === "confined" ? [] : practice, serverNow: iso(now) };
}

/**
 * `GET /student/classrooms/:id` (F-ORG-15): the student payload of a
 * classroom `scope` loaded through `readableClassroom`, whoever the caller
 * is — a student, a teacher in the student view, an impersonation session.
 * Whether the Journal tab exists is the `journal` module's answer, the
 * Groups tab the `group` module's (a set that reaches the students,
 * F-PROJ-22); a project is listed in Activities like an evaluation, never
 * in a tab of its own.
 */
export async function studentClassroomPage(
  db: Db,
  caller: Caller,
  scope: ReadableClassroom,
  now: Date,
  { codespace = false, surveys = false }: { codespace?: boolean; surveys?: boolean } = {},
): Promise<StudentClassroomPage> {
  // A confined session never reaches this route (`readableClassroom`), so
  // the past series (ADR-122) need no trusted-client guard here.
  const [classroom, { practice, ...activities }, journal, groups] = await Promise.all([
    studentClassroomHeader(db, scope),
    studentCards(db, caller, now, { classroomId: scope.room.id, session: scope.session, codespace, surveys }),
    hasJournal(db, scope.room.id),
    hasStudentGroupSets(db, scope.room.id, now),
  ]);
  return {
    classroom,
    activities,
    practice,
    hasJournal: journal,
    hasGroups: groups,
    seat: studentSeat(scope),
    serverNow: iso(now),
  };
}

/**
 * The gradebook's columns, every kind (M5-03a, F-GBOOK): what each activity
 * of a classroom says of itself, and the staff's cells under it. The staff
 * payload: the classroom is loaded through `staffAccess` first.
 */
export async function gradebookEntries(db: Db, classroomId: string): Promise<GradebookEntry[]> {
  return (await Promise.all(GRADED_KINDS.map((k) => k.gradebookEntries(db, classroomId)))).flat();
}

/**
 * The facts of the activity `kind`/`activityId` of a classroom — or of a
 * template of a course (ADR-131 §15) — whose gradebook column's settings may
 * be written and read, draft included (ADR-131), or null: the kind's own
 * rule. The staff payload: the classroom or the template is loaded through
 * `staffAccess` first.
 */
export async function gradebookColumnFacts(
  db: Db,
  home: EvaluationHome,
  kind: GradebookActivityKind,
  activityId: string,
): Promise<GradebookColumnFacts | null> {
  const owner = GRADED_KINDS.find((k) => k.kind === kind);
  return owner === undefined ? null : owner.columnFacts(db, home, activityId);
}

/**
 * The caller's own gradebook columns and cells, every kind (F-GBOOK-05): the
 * classroom is loaded through `readableClassroom` first, on the caller's
 * claimed student seat.
 */
export async function studentGradebookEntries(
  db: Db,
  userId: string,
  classroomId: string,
  now: Date,
): Promise<StudentGradebookEntry[]> {
  return (await Promise.all(GRADED_KINDS.map((k) => k.studentGradebookEntries(db, userId, classroomId, now)))).flat();
}
