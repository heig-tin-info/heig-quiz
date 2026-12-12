/**
 * THE student view of a survey (ADR-153; invariant 4): the only place a
 * survey is shaped for a student. A student reads the classroom's surveys
 * that are not drafts — a scheduled one announced without its items —,
 * whether THEY sent, and while a survey is open its items and their own
 * saved answers. Never another student's answers, a count, nor anything of
 * the staff's.
 *
 * Who reads decides what (§8), by a pure rule ({@link surveyReader}): a
 * student on their own seat reads their answers and writes them; a staff
 * member in the student view previews; an impersonation session (the
 * loaded classroom `delegated`) reads the cards and the items, never the
 * answers. The loaders (`surveyClassroom`, `studentSurvey`) refuse a
 * Bearer token, a `seb` or `kiosk` session.
 */
import { and, desc, eq, inArray, ne } from "drizzle-orm";

import type { StudentSurvey, StudentSurveyCard } from "@quiz/contracts";

import type { SessionAuth } from "../../auth/sessionAuth.js";
import { isoOrNull } from "../../clock.js";
import type { Db } from "../../db/client.js";
import { surveyAnswers, surveyParticipations, surveys } from "../../db/schema.js";
import { selfFormingSeat, type ReadableClassroom, type StudentSurveyScope } from "../guards.js";
import { takesAnswers } from "./answers.js";
import { SurveyError, type SurveyRow } from "./errors.js";

type Auth = Pick<SessionAuth, "kind" | "actorUserId"> | null;

/** The readers of §8: who answers, who previews, who impersonates. */
export type SurveyReader = "student" | "preview" | "impersonation";

export function surveyReader(auth: Auth, scope: Pick<ReadableClassroom, "delegated" | "seat">): SurveyReader {
  if (scope.delegated) return "impersonation";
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

/**
 * Of `surveyIds`, those the reader sent: a sent row while open, a
 * participation once closed — of the seat AND of the account, so that a
 * line claimed since by someone else reads "not sent".
 */
async function sentBy(db: Db, reading: Reading | null, surveyIds: string[]): Promise<Set<string>> {
  if (reading === null || surveyIds.length === 0) return new Set();
  const [open, closed] = await Promise.all([
    db
      .select({ id: surveyAnswers.surveyId })
      .from(surveyAnswers)
      .where(
        and(
          eq(surveyAnswers.enrollmentId, reading.seatId),
          eq(surveyAnswers.userId, reading.userId),
          eq(surveyAnswers.sent, true),
          inArray(surveyAnswers.surveyId, surveyIds),
        ),
      ),
    db
      .select({ id: surveyParticipations.surveyId })
      .from(surveyParticipations)
      .where(
        and(
          eq(surveyParticipations.enrollmentId, reading.seatId),
          eq(surveyParticipations.userId, reading.userId),
          inArray(surveyParticipations.surveyId, surveyIds),
        ),
      ),
  ]);
  return new Set([...open, ...closed].map((r) => r.id));
}

function card(row: SurveyRow, sent: boolean): StudentSurveyCard {
  return {
    id: row.id,
    classroomId: row.classroomId,
    title: row.title,
    // The loaders and the list never serve a draft.
    state: row.state as StudentSurveyCard["state"],
    opensAt: isoOrNull(row.opensAt),
    closesAt: isoOrNull(row.closesAt),
    sent,
  };
}

/** The reader's seat, when it is a student's: an impersonated student's too, for "sent". */
const readingOf = (scope: Pick<ReadableClassroom, "seat">, userId: string): Reading | null =>
  scope.seat && !scope.seat.staff ? { seatId: scope.seat.id, userId } : null;

/** `GET /app/api/student/classrooms/:id/surveys`, for every reader. */
export async function studentSurveys(db: Db, scope: ReadableClassroom, userId: string): Promise<StudentSurveyCard[]> {
  const rows = await db
    .select()
    .from(surveys)
    .where(and(eq(surveys.classroomId, scope.room.id), ne(surveys.state, "draft")))
    .orderBy(desc(surveys.createdAt));
  const sent = await sentBy(db, readingOf(scope, userId), rows.map((r) => r.id));
  return rows.map((row) => card(row, sent.has(row.id)));
}

/** `GET /app/api/student/surveys/:id`: the answers the student's own, never an impersonation's (§8). */
export async function studentSurvey(db: Db, auth: Auth, scope: StudentSurveyScope, userId: string): Promise<StudentSurvey> {
  const { survey } = scope;
  const student = surveyReader(auth, scope) === "student";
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
  const sent = await sentBy(db, readingOf(scope, userId), [survey.id]);
  return {
    ...card(survey, sent.has(survey.id)),
    comments: survey.comments,
    items: open ? survey.items : null,
    answers: own?.answers ?? null,
    canAnswer: takes?.takes === true,
  };
}
