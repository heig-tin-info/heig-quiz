/**
 * What a personal or OAuth token may do with a survey (ADR-153 §25, amended
 * 2026-12-12 by the product owner), in one place — the MCP server's
 * `list_surveys`, `get_survey`, `create_survey`, `update_survey` and
 * `schedule_survey` reach the staff's own routes (ADR-022 §B), which call
 * here when the caller is a token:
 *
 * - **It reads the definition only**: its view of the staff's survey and of
 *   a classroom's list never holds `participation`, nor anything else of
 *   §14 — no count, no rate, no result, no comment. Every other survey
 *   route refuses a token (the 404 of its loader).
 * - **It writes a draft or a scheduled survey only**, never an open or a
 *   closed one; a scheduled one only while it opens an hour ahead or
 *   more, and under the surveys' consent (`SURVEYS_CONSENT`), which its
 *   schedule needs too (the route's `tokenConsent`).
 * - **Its dates go through its schedule only**, which opens an hour after
 *   the server's now at least, carries the `updatedAt` it read, and tells
 *   the token's owner (`tellAssistantScheduled`). A creation or an edit
 *   sets no date, and never the comments setting `all`.
 *
 * The refusals are worded for the model to repeat. A portal session is
 * never held to any of this: these functions return their input or
 * nothing for it.
 */
import type { FastifyRequest } from "fastify";

import {
  AssistantSurvey,
  AssistantSurveySummary,
  type SurveyActivitySummary,
  SurveySchedule,
  type SurveyPatch,
  type SurveyScheduleBody,
} from "@quiz/contracts";
import {
  surveyAssistantEditRefusal,
  surveyAssistantFieldsRefusal,
  surveyAssistantOpensRefusal,
  SURVEYS_CONSENT,
  type SurveyAssistantRefusal,
} from "@quiz/domain";

import { consentRequired } from "../../auth/plugin.js";
import { DomainError } from "../http.js";
import { SurveyError, type SurveyRow } from "./errors.js";
import { surveySummary, type SurveyAdmit } from "./service.js";

/** Whether the caller is a personal or OAuth token (never the help assistant's, which no survey route admits). */
export const byToken = (req: FastifyRequest): boolean => req.authVia === "token";

/** A survey as a token reads it: the definition, no count. */
export function assistantSurvey(row: SurveyRow): AssistantSurvey {
  return AssistantSurvey.parse({ ...surveySummary(row), items: row.items });
}

/** A classroom's surveys as a token lists them: each row without its count. */
export function assistantSummaries(rows: readonly SurveyActivitySummary[]): AssistantSurveySummary[] {
  return rows.map(({ participation: _count, ...row }) => AssistantSurveySummary.parse(row));
}

const NOTHING = "Nothing was changed.";

/** Each refusal as the model repeats it to the teacher. */
const WORDS: Readonly<Record<SurveyAssistantRefusal, string>> = {
  wrong_state: `Only a draft or a scheduled survey changes through an assistant; an open or a closed one changes in the web app only. ${NOTHING}`,
  opening_near: `This survey opens within the hour: from now on only the teacher changes it, in the web app. ${NOTHING}`,
  opens_too_soon:
    "An assistant schedules an opening at least one hour after now (the server's clock), so that the teacher can " +
    `still check it. ${NOTHING}`,
  dates_by_schedule: `An assistant sets a survey's dates only by scheduling it (schedule_survey). ${NOTHING}`,
  comments_all:
    "Showing the class every comment (`all`) is the teacher's choice, made in the web app; an assistant sets " +
    `\`never\` or \`picked\`. ${NOTHING}`,
};

const refuse = (code: SurveyAssistantRefusal | null) => {
  if (code !== null) throw new SurveyError(code, WORDS[code]);
};

/** A token's creation or edit: no date, never `all` comments. */
export function admitFields(req: FastifyRequest, body: SurveyPatch): void {
  if (byToken(req)) refuse(surveyAssistantFieldsRefusal(body));
}

/**
 * The schedule's dates, if its body has them (`{}` is the web's schedule of
 * a draft dated beforehand); a token's always, the opening an hour ahead
 * or more — checked before anything is loaded.
 */
export function admitSchedule(req: FastifyRequest, body: SurveyScheduleBody, now: Date): SurveySchedule | undefined {
  const at = Object.keys(body).length === 0 ? undefined : SurveySchedule.parse(body);
  if (!byToken(req)) return at;
  if (at === undefined) {
    throw new SurveyError(
      "dates_required",
      `An assistant schedules with \`opensAt\`, \`closesAt\` and the \`updatedAt\` it read (get_survey). ${NOTHING}`,
    );
  }
  refuse(surveyAssistantOpensRefusal(new Date(at.opensAt), now));
  return at;
}

/**
 * The check under the survey's lock of a token's edit or schedule (the
 * service's `admit`), or nothing for a session: a draft, or a survey
 * scheduled an hour ahead or more, which an older consent may not touch.
 */
export function admitWrite(req: FastifyRequest, now: Date): SurveyAdmit | undefined {
  if (!byToken(req)) return undefined;
  const consent = req.tokenConsent ?? 0;
  return (row) => {
    refuse(surveyAssistantEditRefusal(row, now));
    if (row.state === "scheduled" && consent < SURVEYS_CONSENT) {
      throw new DomainError("consent_required", 403, consentRequired(SURVEYS_CONSENT).message);
    }
  };
}
