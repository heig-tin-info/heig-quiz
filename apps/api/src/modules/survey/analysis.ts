/**
 * The teacher's AI analysis of a closed survey (ADR-153 §22, decisions of
 * 2026-12-12): a member of the course's staff asks, a model reads the
 * staff's results and every free text, and its few themes are stored as
 * plain text for the staff, who may edit it or ask again. Nothing of it is
 * projected, exported, nor shown to a student: the class synthesis of §22
 * waits, and `text_ids` keeps which texts an analysis read for it.
 *
 * - What is sent ({@link analysisMaterial}) is exactly what `surveyResults`
 *   gives the staff (§16, §18) — an item under its minimum with its count
 *   only, a text beside its own item's answer only where the results show
 *   it —, plus the items' wording, every word masked ({@link surveyMask}).
 *   Never the survey's title, the course's nor the classroom's name. A long
 *   text is cut with a visible mark; past `SURVEY_ANALYSIS_MATERIAL_MAX`
 *   characters the analysis is refused (`422 analysis_too_large`), never
 *   sampled.
 * - The launch ({@link launchSurveyAnalysis}) takes the survey's lease by one
 *   conditional upsert (`409 analysis_running` while one holds it), from the
 *   minimum of responses and five free texts (`409 analysis_unavailable`).
 * - The job ({@link runSurveyAnalysis}, `survey.analysis`, no retry) runs in
 *   the shell of `llm/leasedJob.ts`: one model call billed to the requester
 *   (purpose `survey`, within their daily share, ADR-058), its themes stored
 *   by compare-and-set on the lease over the analysis before (the teacher's
 *   edits included: the web asks first), audited `survey.analysis` with the
 *   model, the requester the actor. A failure is recorded (`failure`),
 *   never shown as an analysis, and audits nothing; a survey gone, or no
 *   longer offerable, gives the lease back with none.
 */
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";

import type { SurveyAnalysisView } from "@quiz/contracts";
import {
  answerableItems,
  cutSurveyText,
  LOCALE_INFO,
  maskNames,
  SCALE_PRESET_LABELS,
  scaleReading,
  SURVEY_ANALYSIS_MATERIAL_MAX,
  SURVEY_MIN_ANSWERS,
  surveyAnalysisOffer,
  wholePercents,
  type LlmFailure,
  type Locale,
  type MaskedPerson,
  type SurveyAnswerableItem,
  type SurveyClosedAnswer,
  type SurveyResults,
} from "@quiz/domain";

import { audit } from "../../audit.js";
import { iso } from "../../clock.js";
import type { Db } from "../../db/client.js";
import { classrooms, courseStaff, enrollments, githubAccounts, surveyAnalyses, surveys, users } from "../../db/schema.js";
import { SURVEY_ANALYSIS_QUEUE } from "../../jobs.js";
import { notFoundError } from "../http.js";
import { LLM_JOB_LEASE_MS, llmLease, runLlmJob, sendLlmJob, type LlmJobRead, type LlmJobStore, type LlmLease } from "../llm/leasedJob.js";
import type { SurveyAnalysisOutcome as ModelOutcome, SurveyAnalysisTheme } from "../llm/service.js";
import { SurveyError, type SurveyRow } from "./errors.js";
import { readSurveyResults } from "./results.js";

/** The `survey.analysis` job's data: the survey, the lease it holds, who asked, in which language. */
export interface SurveyAnalysisJob {
  surveyId: string;
  /** `running_since` as the launch wrote it: the job's identity. */
  lease: string;
  /** The member of the staff who asked: billed, and the actor of the audit. */
  userId: string;
  /** The requester's language: the analysis is written in it. */
  locale: Locale;
}

/** What a job came to: stored, dropped (its lease lost, or nothing to analyse any more), or why it failed. */
export type SurveyAnalysisOutcome = "stored" | "dropped" | LlmFailure;

/** A survey's analysis lease (`running_since`, `failure`): one model call's (`LLM_JOB_LEASE_MS`). */
const lease: LlmLease<SurveyAnalysisJob, LlmFailure> = llmLease({
  table: surveyAnalyses,
  id: surveyAnalyses.surveyId,
  since: "runningSince",
  failure: "failure",
  ms: LLM_JOB_LEASE_MS,
  key: (job) => job.surveyId,
});

/** A text with the classroom's and the course's people masked. */
type Mask = (text: string) => string;

/**
 * The mask of a survey's texts (N-DATA-05, §22): the classroom's current
 * class list — each line as written on it and as its account says, and
 * its GitHub login — as `[student]`; a staff seat's line and every member
 * of the course's staff, with their GitHub logins, as `[staff]`. Not
 * masked: a former student whose line was removed, an administrator
 * outside the staff, anybody else a text names, an address that is not on
 * the list.
 */
async function surveyMask(db: Db, row: SurveyRow): Promise<Mask> {
  const [roster, staff] = await Promise.all([
    db
      .select({
        prenom: enrollments.prenom,
        nom: enrollments.nom,
        email: enrollments.email,
        staff: enrollments.staff,
        account: { givenName: users.givenName, familyName: users.familyName, email: users.email },
        login: githubAccounts.login,
      })
      .from(enrollments)
      .leftJoin(users, eq(users.id, enrollments.userId))
      .leftJoin(githubAccounts, eq(githubAccounts.userId, enrollments.userId))
      .where(eq(enrollments.classroomId, row.classroomId)),
    db
      .select({ givenName: users.givenName, familyName: users.familyName, email: users.email, login: githubAccounts.login })
      .from(classrooms)
      .innerJoin(courseStaff, eq(courseStaff.courseId, classrooms.courseId))
      .innerJoin(users, eq(users.id, courseStaff.userId))
      .leftJoin(githubAccounts, eq(githubAccounts.userId, users.id))
      .where(eq(classrooms.id, row.classroomId)),
  ]);
  const lines = (staffSeats: boolean): MaskedPerson[] =>
    roster
      .filter((r) => r.staff === staffSeats)
      .flatMap((r) => [{ givenName: r.prenom, familyName: r.nom, email: r.email }, ...(r.account ? [r.account] : [])]);
  const logins = (rows: readonly { login: string | null }[]) => rows.flatMap((r) => (r.login ? [r.login] : []));
  const options = {
    handles: logins(roster.filter((r) => !r.staff)),
    staff: [...lines(true), ...staff],
    staffHandles: logins([...roster.filter((r) => r.staff), ...staff]),
  };
  const students = lines(false);
  return (text) => maskNames(text, students, options);
}

/** A text quoted as data: one JSON string, so no line of it reads as the prompt's. */
const quote = (text: string): string => JSON.stringify(text);

/** A closed answer, in words: a point and its label, "not applicable", a choice's options then "Other". */
function answerWords(item: SurveyAnswerableItem, answer: SurveyClosedAnswer, labels: readonly string[] | null, mask: Mask): string {
  if ("point" in answer) return `point ${answer.point}${labels ? ` (${quote(mask(labels[answer.point - 1]!))})` : ""}`;
  if ("notApplicable" in answer) return "not applicable";
  const options = item.type === "choice" ? item.options.filter((o) => answer.options.includes(o.id)).map((o) => quote(mask(o.label))) : [];
  return [...options, ...(answer.other ? ["Other"] : [])].join(", ") || "no option";
}

/**
 * The survey as the model reads it: per question, its wording, what the
 * results show of it (its count; its figures from the minimum), then its
 * free texts — all masked, each text cut past its limit. No title, no
 * course, no classroom. With the ids of the texts it holds.
 */
export function analysisMaterial(items: SurveyRow["items"], results: SurveyResults, mask: Mask): { material: string; questions: number; textIds: string[] } {
  const answerable = answerableItems(items);
  const byId = new Map(results.items.map((r) => [r.itemId, r]));
  const blocks = answerable.map((item, n) => {
    const result = byId.get(item.id);
    const labels = item.type === "scale" ? (item.preset === "custom" ? (item.labels ?? null) : SCALE_PRESET_LABELS[item.preset]) : null;
    const lines = [`Question ${n + 1} (${item.type}): ${quote(mask(item.prompt))}`];
    lines.push(`Answered by ${result?.answered ?? 0} of the ${results.responses} responses.`);
    const tally = result?.tally ?? null;
    if (item.type === "scale") {
      lines.push(
        scaleReading(item) === "centered"
          ? "A scale of 5 points whose middle (3) is the ideal."
          : "A scale of 5 points, ordered from 1 to 5.",
      );
    }
    if (tally?.type === "scale" && item.type === "scale") {
      const expressed = tally.points.reduce((sum, p) => sum + p.count, 0);
      const percents = wholePercents(tally.points.map((p) => p.share));
      lines.push(`Shares of the ${expressed} answers on a point:`);
      tally.points.forEach((p, i) => lines.push(`- point ${i + 1}${labels ? ` ${quote(mask(labels[i]!))}` : ""}: ${p.count} (${percents[i]}%)`));
      if (item.notApplicable) lines.push(`Not applicable: ${tally.notApplicable}.`);
    } else if (tally?.type === "choice" && item.type === "choice") {
      lines.push(`Shares of the ${result!.answered} who answered${item.multiple ? ", several options possible (the shares may add up past 100%)" : ""}:`);
      for (const o of tally.options) {
        const label = item.options.find((x) => x.id === o.optionId)?.label ?? o.optionId;
        lines.push(`- ${quote(mask(label))}: ${o.count} (${Math.round(o.share * 100)}%)`);
      }
      if (tally.other) lines.push(`- Other: ${tally.other.count} (${Math.round(tally.other.share * 100)}%)`);
    } else if (item.type !== "text") {
      lines.push(`Too few answers to show their distribution (under ${SURVEY_MIN_ANSWERS}).`);
    }
    const texts = results.texts.filter((t) => t.itemId === item.id);
    if (texts.length > 0) {
      const kind = item.type === "scale" ? "Comments" : item.type === "choice" ? "Labels written for \"Other\"" : "Answers";
      lines.push(`${kind} (${texts.length}):`);
      for (const t of texts) {
        const answer = t.answer === null ? "" : ` [with ${answerWords(item, t.answer, labels, mask)}]`;
        lines.push(`- ${quote(cutSurveyText(mask(t.text)))}${answer}`);
      }
    }
    return lines.join("\n");
  });
  return {
    material: [`Responses: ${results.responses}.`, ...blocks].join("\n\n"),
    questions: answerable.length,
    textIds: results.texts.map((t) => t.id),
  };
}

/** What the model reads of a survey, measured: the material, the questions it numbers, the texts it holds; or why there is nothing to send. */
type AnalysisRequest = { material: string; questions: number; textIds: string[] };

/** The request of a closed survey, or why there is none: the offer when it is not available, `too_large` past the cap. */
async function readRequest(db: Db, row: SurveyRow): Promise<AnalysisRequest | "unavailable" | "too_large"> {
  const { results } = await readSurveyResults(db, row);
  if (surveyAnalysisOffer(results) !== "available") return "unavailable";
  const read = analysisMaterial(row.items, results, await surveyMask(db, row));
  return read.material.length > SURVEY_ANALYSIS_MATERIAL_MAX ? "too_large" : read;
}

/**
 * A closed survey's analysis as its staff read it: the offer (by the
 * results' counts alone), the run, the last failure and the text. `409
 * wrong_state` before the close. Read every 5 s while one runs: it reads
 * no roster and renders nothing.
 */
export async function surveyAnalysisView(app: FastifyInstance, row: SurveyRow, now: Date): Promise<SurveyAnalysisView> {
  const { results } = await readSurveyResults(app.db, row);
  const [stored] = await app.db.select().from(surveyAnalyses).where(eq(surveyAnalyses.surveyId, row.id));
  return {
    offer: app.llm === null ? "llm_off" : surveyAnalysisOffer(results),
    runningSince: stored && lease.live(stored.runningSince, now) ? iso(stored.runningSince) : null,
    failure: stored?.failure ?? null,
    analysis:
      stored?.text != null && stored.generatedAt !== null
        ? { text: stored.text, model: stored.model ?? "", generatedAt: iso(stored.generatedAt), edited: stored.edited }
        : null,
  };
}

/**
 * Takes the survey's lease for an analysis (`409 analysis_running` while
 * one holds it), its last failure cleared: from the minimum of responses
 * and five free texts (`409 analysis_unavailable`), within the model's cap
 * (`422 analysis_too_large`). The job's data.
 */
export async function launchSurveyAnalysis(db: Db, input: { row: SurveyRow; userId: string; locale: Locale; now: Date }): Promise<SurveyAnalysisJob> {
  const { row, userId, locale, now } = input;
  const request = await readRequest(db, row);
  if (request === "too_large") throw new SurveyError("analysis_too_large");
  if (request === "unavailable") throw new SurveyError("analysis_unavailable");
  const a = surveyAnalyses;
  const [taken] = await db
    .insert(a)
    .values({ surveyId: row.id, runningSince: now })
    .onConflictDoUpdate({ target: a.surveyId, set: { runningSince: now, failure: null }, setWhere: lease.free(now) })
    .returning({ runningSince: a.runningSince });
  if (!taken) throw new SurveyError("analysis_running");
  return { surveyId: row.id, lease: now.toISOString(), userId, locale };
}

/** The themes as the one plain text the staff read and edit: a heading on its line, its paragraph under it, a blank line between. */
export const analysisText = (themes: readonly SurveyAnalysisTheme[]): string => themes.map((t) => `${t.heading}\n${t.paragraph}`).join("\n\n");

/**
 * The `survey.analysis` job (`runLlmJob`): one model call, its themes
 * stored over the analysis before by compare-and-set on the lease, or its
 * failure recorded. Nothing when the lease is no longer the job's; a
 * survey gone, or no longer offerable, gives the lease back with no
 * failure: there is nothing the staff could act on.
 */
export function runSurveyAnalysis(app: FastifyInstance, job: SurveyAnalysisJob): Promise<SurveyAnalysisOutcome> {
  return runLlmJob<SurveyAnalysisJob, LlmFailure, AnalysisRequest, ModelOutcome>(app, lease, job, {
    subject: { job: SURVEY_ANALYSIS_QUEUE, survey: job.surveyId },
    read: async (): Promise<LlmJobRead<AnalysisRequest, LlmFailure>> => {
      const [row] = await app.db.select().from(surveys).where(eq(surveys.id, job.surveyId));
      if (row?.state !== "closed") return "dropped";
      const request = await readRequest(app.db, row);
      return typeof request === "string" ? "dropped" : { request };
    },
    call: (llm, request) =>
      llm.analyseSurvey({ language: LOCALE_INFO[job.locale].endonym, questions: request.questions, material: request.material }, job.userId),
    store: (outcome, request) => store(app, job, { text: analysisText(outcome.themes), model: outcome.model, textIds: request.textIds }),
  });
}

/** The analysis written over the one before, the lease still the job's and given back with it, and audited; dropped otherwise. */
async function store(app: FastifyInstance, job: SurveyAnalysisJob, stored: { text: string; model: string; textIds: string[] }): Promise<LlmJobStore<LlmFailure>> {
  return app.db.transaction(async (tx) => {
    const [done] = await tx
      .update(surveyAnalyses)
      .set({ ...stored, edited: false, requestedBy: job.userId, generatedAt: app.clock.now(), runningSince: null, failure: null })
      .where(lease.held(job))
      .returning({ surveyId: surveyAnalyses.surveyId });
    if (!done) return "dropped";
    await audit(tx, {
      actorUserId: job.userId,
      actorType: "user",
      action: "survey.analysis",
      subjectType: "survey",
      subjectId: job.surveyId,
      payload: { model: stored.model },
    });
    return "kept";
  });
}

/** Sends the job, or (no queue) runs it here; a send that fails gives the lease back (`sendLlmJob`). */
export async function sendSurveyAnalysis(app: FastifyInstance, job: SurveyAnalysisJob): Promise<void> {
  await sendLlmJob(app, SURVEY_ANALYSIS_QUEUE, job, lease, () => runSurveyAnalysis(app, job));
}

/**
 * The teacher's edit of the analysis (§22): its whole text, marked edited.
 * The 404 of a missing analysis before one is stored, `409
 * analysis_running` while one runs (its result would replace the edit).
 */
export async function editSurveyAnalysis(db: Db, row: SurveyRow, text: string, now: Date): Promise<void> {
  const [stored] = await db.select().from(surveyAnalyses).where(eq(surveyAnalyses.surveyId, row.id));
  if (!stored || stored.text === null) throw notFoundError("survey analysis");
  if (lease.live(stored.runningSince, now)) throw new SurveyError("analysis_running");
  await db.update(surveyAnalyses).set({ text, edited: true }).where(eq(surveyAnalyses.surveyId, row.id));
}
