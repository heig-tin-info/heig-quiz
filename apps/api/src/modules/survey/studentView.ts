/**
 * THE student view of a survey (ADR-153; invariant 4): the only place a
 * survey is shaped for a student. A student reads the classroom's surveys
 * that are not drafts — a scheduled one announced without its items —,
 * whether THEY saved or sent, and while a survey is open its items and
 * their own saved answers. Never another student's answers, a count, nor
 * anything of the staff's.
 *
 * Who reads decides what (§8), by a pure rule ({@link surveyReader}): a
 * student on their own seat reads their answers and writes them; a staff
 * member in the student view previews; an impersonation session (the
 * loaded classroom's `session`) reads the cards, the survey's state, its
 * items and whether the student sent — never whether they saved without
 * sending, never what they answered (the product owner's decision of
 * 2026-12-12, §8, §14's one exception). A preview is told nothing of
 * where answers stand. The loaders (`surveyClassroom`, `studentSurvey`) refuse a
 * Bearer token, a `seb` or `kiosk` session; the Activities' cards
 * ({@link studentSurveyCards}) reach the same sessions only
 * (`surveyStudentSession`, the activity module's list).
 */
import { and, desc, eq, inArray, ne, or } from "drizzle-orm";

import type { PersonalDataSurvey, StudentSurvey, StudentSurveyActivityCard, StudentSurveyCard } from "@quiz/contracts";
import type { StudentActivityGroup } from "@quiz/domain";

import type { SessionAuth } from "../../auth/sessionAuth.js";
import { isoOrNull } from "../../clock.js";
import type { Db } from "../../db/client.js";
import { classrooms, courses, enrollments, surveyAnswers, surveyParticipations, surveys } from "../../db/schema.js";
import { selfFormingSeat, type ReadableClassroom, type StudentSurveyScope } from "../guards.js";
import { takesAnswers } from "./answers.js";
import { SurveyError, type SurveyRow } from "./errors.js";

type Auth = Pick<SessionAuth, "kind" | "actorUserId"> | null;

/** The readers of §8: who answers, who previews, who impersonates. */
export type SurveyReader = "student" | "preview" | "impersonation";

export function surveyReader(auth: Auth, scope: Pick<ReadableClassroom, "session" | "seat">): SurveyReader {
  if (scope.session === "impersonation") return "impersonation";
  return selfFormingSeat(auth, scope.seat) ? "student" : "preview";
}

/** The seat that answers (`selfFormingSeat`), or `403 preview_only` (§8). */
export function answeringSeat(auth: Auth, scope: ReadableClassroom): string {
  if (surveyReader(auth, scope) !== "student") throw new SurveyError("preview_only");
  return scope.seat!.id;
}

/** The seat of the reader, held by `userId`: whose rows the view reads. */
interface Reading {
  seatId: string;
  userId: string;
}

/** Where the reader's own answers stand on a survey: none, saved (`started`), or sent. */
type Standing = "started" | "sent";

/**
 * Where each reading's answers stand on its surveys: a row while open —
 * sent or only saved —, a participation once closed (sent). Of the seat
 * AND of the account, so that a line claimed since by someone else reads
 * nothing. Whether, never what: no answer is read.
 */
async function standings(db: Db, readings: readonly Reading[], surveyIds: string[]): Promise<Map<string, Standing>> {
  if (readings.length === 0 || surveyIds.length === 0) return new Map();
  // One pair per seat: a seat comes once per survey of its classroom.
  const pairs = [...new Map(readings.map((r) => [`${r.seatId}:${r.userId}`, r])).values()];
  const ofReader = (table: typeof surveyAnswers | typeof surveyParticipations) =>
    or(...pairs.map((r) => and(eq(table.enrollmentId, r.seatId), eq(table.userId, r.userId))));
  const [open, closed] = await Promise.all([
    db
      .select({ id: surveyAnswers.surveyId, sent: surveyAnswers.sent })
      .from(surveyAnswers)
      .where(and(ofReader(surveyAnswers), inArray(surveyAnswers.surveyId, surveyIds))),
    db
      .select({ id: surveyParticipations.surveyId })
      .from(surveyParticipations)
      .where(and(ofReader(surveyParticipations), inArray(surveyParticipations.surveyId, surveyIds))),
  ]);
  return new Map<string, Standing>([
    ...open.map((r): [string, Standing] => [r.id, r.sent ? "sent" : "started"]),
    ...closed.map((r): [string, Standing] => [r.id, "sent"]),
  ]);
}

/**
 * What a reader is told of where answers stand (§8): the student, both
 * whether they sent and whether they saved; an impersonation session,
 * whether the student sent only (the product owner's decision of
 * 2026-12-12, for support); a staff seat's preview, nothing.
 */
type Told = "all" | "sent" | "none";

/** A survey's card; `stand` is where the reading's answers stand, survey by survey. */
function card(row: SurveyRow, stand: ReadonlyMap<string, Standing>, told: Told): StudentSurveyCard {
  const standing = stand.get(row.id);
  return {
    id: row.id,
    classroomId: row.classroomId,
    title: row.title,
    // The loaders and the lists never serve a draft.
    state: row.state as StudentSurveyCard["state"],
    opensAt: isoOrNull(row.opensAt),
    closesAt: isoOrNull(row.closesAt),
    sent: told === "none" ? null : standing === "sent",
    started: told === "all" ? standing === "started" : null,
  };
}

/** The student seat whose rows the view reads — the reader's own, or the impersonated student's; none for a staff seat. */
const readingOf = (scope: Pick<ReadableClassroom, "seat">, userId: string): Reading | null =>
  scope.seat && !scope.seat.staff ? { seatId: scope.seat.id, userId } : null;

/** What the loaded reader is told (§8). */
const toldOf = (scope: Pick<ReadableClassroom, "session">, reading: Reading | null): Told =>
  reading === null ? "none" : scope.session === "impersonation" ? "sent" : "all";

/** The classroom's surveys a student reads: every one but a draft, newest first. */
const listedSurveys = (db: Db, scope: Pick<ReadableClassroom, "room">) =>
  db
    .select()
    .from(surveys)
    .where(and(eq(surveys.classroomId, scope.room.id), ne(surveys.state, "draft")))
    .orderBy(desc(surveys.createdAt));

/** `GET /app/api/student/classrooms/:id/surveys`, for every reader. */
export async function studentSurveys(db: Db, scope: ReadableClassroom, userId: string): Promise<StudentSurveyCard[]> {
  const rows = await listedSurveys(db, scope);
  const reading = readingOf(scope, userId);
  const stand = await standings(db, reading ? [reading] : [], rows.map((r) => r.id));
  return rows.map((row) => card(row, stand, toldOf(scope, reading)));
}

/** `GET /app/api/student/surveys/:id`: the answers the student's own, never an impersonation's (§8). */
export async function studentSurvey(db: Db, auth: Auth, scope: StudentSurveyScope, userId: string): Promise<StudentSurvey> {
  const { survey } = scope;
  const reader = surveyReader(auth, scope);
  const student = reader === "student";
  const open = survey.state === "open";
  const [own] =
    student && open
      ? await db
          .select({ answers: surveyAnswers.answers })
          .from(surveyAnswers)
          .where(and(eq(surveyAnswers.surveyId, survey.id), eq(surveyAnswers.enrollmentId, scope.seat!.id), eq(surveyAnswers.userId, userId)))
      : [];
  // The write's own two conditions: the survey takes answers, its classroom is not archived.
  const [takes] = student && scope.room.archivedAt === null ? await db.select({ takes: takesAnswers }).from(surveys).where(eq(surveys.id, survey.id)) : [];
  const reading = readingOf(scope, userId);
  const stand = await standings(db, reading ? [reading] : [], [survey.id]);
  return {
    ...card(survey, stand, toldOf(scope, reading)),
    classroomName: scope.room.name,
    reader,
    comments: survey.comments,
    items: open ? survey.items : null,
    answers: own?.answers ?? null,
    canAnswer: takes?.takes === true,
  };
}

/** The group of the student's Activities a survey's state puts it in (§7). */
const GROUP: Record<StudentSurveyCard["state"], StudentActivityGroup> = { scheduled: "upcoming", open: "open", closed: "past" };

export type StudentSurveyCards = Record<StudentActivityGroup, StudentSurveyActivityCard[]>;

/**
 * The surveys of the student's Activities (ADR-153 §1, §8), the home's and
 * a classroom page's: every survey that is not a draft of the classrooms
 * where `userId` holds a claimed seat — `classroomId` alone for the
 * classroom page, loaded through `readableClassroom` first —, through
 * those seats, as {@link studentSurveys} shapes them. A staff seat's card
 * is not told where answers stand (a preview never answers: `sent` and
 * `started` null); an impersonation's (`delegated`, §8) is told whether
 * the student sent, never whether they saved (`started` null). `delegated`
 * has no default: every caller says which session reads.
 * Open by close date, coming up by opening, past the latest close first.
 */
export async function studentSurveyCards(
  db: Db,
  userId: string,
  { classroomId, delegated }: { classroomId?: string | undefined; delegated: boolean },
): Promise<StudentSurveyCards> {
  const rows = await db
    .select({ survey: surveys, classroomName: classrooms.name, courseCode: courses.code, seat: { id: enrollments.id, staff: enrollments.staff } })
    .from(enrollments)
    .innerJoin(classrooms, eq(enrollments.classroomId, classrooms.id))
    .innerJoin(courses, eq(classrooms.courseId, courses.id))
    .innerJoin(surveys, and(eq(surveys.classroomId, classrooms.id), ne(surveys.state, "draft")))
    .where(and(eq(enrollments.userId, userId), classroomId === undefined ? undefined : eq(enrollments.classroomId, classroomId)));
  const told = (seat: { staff: boolean }): Told => (seat.staff ? "none" : delegated ? "sent" : "all");
  const readings = rows.flatMap(({ seat }) => (seat.staff ? [] : [{ seatId: seat.id, userId }]));
  const stand = await standings(db, readings, rows.map((r) => r.survey.id));
  const groups: StudentSurveyCards = { open: [], upcoming: [], past: [] };
  for (const { survey, classroomName, courseCode, seat } of rows) {
    const shaped = card(survey, stand, told(seat));
    groups[GROUP[shaped.state]].push({ ...shaped, kind: "survey", classroomName, courseCode });
  }
  const ms = (iso: string | null) => (iso === null ? 0 : Date.parse(iso));
  const by = (key: "opensAt" | "closesAt", sign: 1 | -1) => (a: StudentSurveyActivityCard, b: StudentSurveyActivityCard) =>
    sign * (ms(a[key]) - ms(b[key]));
  groups.open.sort(by("closesAt", 1));
  groups.upcoming.sort(by("opensAt", 1));
  groups.past.sort(by("closesAt", -1));
  return groups;
}

/**
 * Every survey {@link studentSurveys} lists, each as {@link studentSurvey}
 * shows it to the student reader of the classroom already loaded: the
 * personal file's (ADR-112, ADR-153 §24). None for any other reader (a
 * staff seat's preview, an impersonation), whom the file never serves:
 * so where the answers stand is always told.
 */
export async function studentSurveyViews(db: Db, auth: Auth, scope: ReadableClassroom, userId: string): Promise<PersonalDataSurvey[]> {
  if (surveyReader(auth, scope) !== "student") return [];
  const views: PersonalDataSurvey[] = [];
  for (const survey of await listedSurveys(db, scope)) {
    const view = await studentSurvey(db, auth, { ...scope, survey }, userId);
    // The student reader is told both (`toldOf`): the narrowing the type cannot see.
    if (view.reader === "student" && view.sent !== null && view.started !== null) views.push({ ...view, reader: view.reader, sent: view.sent, started: view.started });
  }
  return views;
}
