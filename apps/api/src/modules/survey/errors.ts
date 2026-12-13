/**
 * The survey module's refusals (`SurveyErrorCode` of `@quiz/contracts`,
 * worded by the web app), and the row type its files share. A leaf of the
 * module: it imports none of them.
 */
import type { SurveyErrorCode } from "@quiz/contracts";

import type { surveys } from "../../db/schema.js";
import { refusalClass, type Refusal } from "../http.js";

const REFUSALS = {
  wrong_state: [409, "the survey is not in a state that allows this"],
  survey_frozen: [409, "the survey is open or closed: this cannot change any more (ADR-153 §9)"],
  no_items: [422, "the survey asks nothing"],
  dates_required: [422, "a scheduled or open survey needs its dates"],
  opens_past: [422, "the opening is not ahead"],
  closes_before_opens: [422, "the close comes before the opening"],
  closes_past: [422, "the close date is not ahead"],
  // Invariant 5: the database's clock, whether or not the ticker has closed it (§13).
  survey_closed: [410, "the survey takes no answers"],
  answers_invalid: [422, "the answers do not fit the survey's items"],
  missing_required: [422, "a required item is unanswered"],
  preview_only: [403, "a staff member previews a survey and never answers it"],
  classroom_archived: [409, "the classroom is archived: none of its surveys opens or takes answers"],
  comments_never: [409, "the survey shows the class no comment: there is none to show or hide (ADR-153 §20)"],
  // ADR-153 §25, amended: `survey_stale` also the web's Schedule and Publish from an older copy; the first two worded for a token by `assistant.ts`, the third here, for the model to repeat.
  survey_stale: [409, "the survey changed since it was read: read it again"],
  opening_near: [409, "the survey opens within the hour"],
  opens_too_soon: [
    422,
    "An assistant schedules an opening at least one hour after now (the server's clock), so that the teacher can still check it. Nothing was changed.",
  ],
  analysis_unavailable: [409, "the survey is under the minimum of responses or has fewer than five free texts (ADR-153 §22)"],
  analysis_too_large: [422, "the survey's results and free texts are past what the model may read (ADR-153 §22)"],
  analysis_running: [409, "an analysis of this survey is running"],
  synthesis_withdrawn: [409, "a text the class synthesis read was hidden since: only a new synthesis may be shown (ADR-153 §22)"],
} satisfies Record<SurveyErrorCode, Refusal>;

export class SurveyError extends refusalClass("SurveyError", REFUSALS) {}

/** A row of `surveys`. */
export type SurveyRow = typeof surveys.$inferSelect;
