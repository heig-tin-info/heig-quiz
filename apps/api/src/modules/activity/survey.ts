/**
 * The survey kind of activity (F-SURV, ADR-153 §1). An adapter, like
 * `project.ts`: what the `survey` module answers.
 *
 * - `listForTeacher`: the surveys of every classroom the caller holds a
 *   staff seat on, drafts included, archived classrooms left out —
 *   `staffAccess` in the WHERE (invariant 6). What it says of the answers is
 *   the count of §14, never an answer.
 * - `studentCards`: the surveys that are not drafts of the classrooms where
 *   the caller holds a claimed seat, through the survey's student view
 *   (`studentSurveyCards`), its one exit (invariant 4) — where the caller's
 *   own answers stand, never what they are; to an impersonation, whether
 *   the student sent only (§8). Asked only when both conditions hold
 *   (the list of kinds, `service.ts`): surveys on, and a session the survey
 *   module's student reads admit (`surveyStudentSession`).
 *
 * A card kind, not a graded one: a survey has no column in the gradebook.
 */
import { studentSurveyCards, teacherSurveys } from "../survey/service.js";
import type { CardKind } from "./kind.js";

export const surveyActivity: CardKind<"survey"> = {
  kind: "survey",
  listForTeacher: (db, caller) => teacherSurveys(db, caller),
  studentCards: async (db, caller, _now, scope) => ({
    polls: [],
    ...(await studentSurveyCards(db, caller.id, { classroomId: scope.classroomId, delegated: scope.session === "impersonation" })),
  }),
};
