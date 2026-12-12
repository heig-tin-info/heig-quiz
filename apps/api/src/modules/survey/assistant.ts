/**
 * What a personal or OAuth token may do with a survey (ADR-153 §25, amended
 * 2026-12-12 by the product owner), in one place — the MCP server's
 * `list_surveys`, `get_survey`, `create_survey`, `update_survey` and
 * `schedule_survey` reach the staff's own routes (ADR-022 §C), which call
 * here when the caller is a token:
 *
 * - **It reads the definition only**: its view of the staff's survey and of
 *   a classroom's list never holds `participation`, nor anything else of
 *   §14 — no count, no rate, no result, no comment. Every other survey
 *   route refuses a token (the 404 of its loader).
 * - **It writes what its schemas let through** (`AssistantSurveyCreate`,
 *   `AssistantSurveyPatch`, `SurveySchedule`, chosen at the route's edge):
 *   no date but by its schedule, never the comments setting `all`.
 * - **It writes a draft or a scheduled survey only**, as it last read it
 *   (`surveyAssistantEditRefusal`, under the survey's lock): never an open
 *   or a closed one; a scheduled one under the surveys' consent and while
 *   it opens an hour ahead or more. Its schedule opens an hour after the
 *   server's now at least (`SURVEY_ASSISTANT_LEAD_MS`).
 *
 * After a token's schedule, or its edit of a scheduled survey, the token's
 * owner — and the survey's creator, if another member of the staff — is
 * told (`tellAssistantChanged`). The refusals are worded for the model to
 * repeat.
 */
import type { FastifyRequest } from "fastify";

import { AssistantSurvey, AssistantSurveySummary, SURVEYS_CONSENT, type SurveyActivitySummary } from "@quiz/contracts";
import { surveyAssistantEditRefusal, type SurveyAssistantRefusal } from "@quiz/domain";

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

/** Each refusal as the model repeats it to the teacher (the consent's is the auth hook's own words). */
const WORDS: Readonly<Record<Exclude<SurveyAssistantRefusal, "consent_required">, string>> = {
  wrong_state: `Only a draft or a scheduled survey changes through an assistant; an open or a closed one changes in the web app only. ${NOTHING}`,
  opening_near: `This survey opens within the hour: from now on only the teacher changes it, in the web app. ${NOTHING}`,
  survey_stale:
    "This survey changed since you read it, or you did not pass the `updatedAt` you read: read it again with " +
    `get_survey and show the teacher what changed. ${NOTHING}`,
};

/**
 * The check under the survey's lock of a token's edit or schedule (the
 * service's `admit`): `read`, the `updatedAt` the token passed.
 */
export function admitWrite(req: FastifyRequest, now: Date, read: string | undefined): SurveyAdmit {
  const consent = req.tokenConsent ?? 0;
  return (row) => {
    const refusal = surveyAssistantEditRefusal(row, now, { consent, read });
    if (refusal === "consent_required") throw new DomainError("consent_required", 403, consentRequired(SURVEYS_CONSENT).message);
    if (refusal !== null) throw new SurveyError(refusal, WORDS[refusal]);
  };
}
