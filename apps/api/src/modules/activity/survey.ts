/**
 * The survey kind of activity (F-SURV, ADR-153 §1). An adapter, like
 * `project.ts`: what the `survey` module answers.
 *
 * - `listForTeacher`: the surveys of every classroom the caller holds a
 *   staff seat on, drafts included, archived classrooms left out —
 *   `staffAccess` in the WHERE (invariant 6). What it says of the answers is
 *   the count of §14, never an answer.
 *
 * A listed kind only: a survey is not graded, so it is no `GradedKind`, and
 * the student's cards wait for the student's side of the surveys.
 */
import { teacherSurveys } from "../survey/service.js";
import type { ActivityKind } from "./kind.js";

export const surveyActivity: ActivityKind<"survey"> = {
  kind: "survey",
  listForTeacher: (db, caller) => teacherSurveys(db, caller),
};
