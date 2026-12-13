/**
 * A closed survey's two AI texts (ADR-153 §22), one mechanism with a
 * kind: the teacher's analysis (`staff`, decisions of 2026-12-12), read by
 * the staff, editable, never projected; and the class synthesis (`class`,
 * decisions of 2026-12-13), written from what the presentation shows,
 * never edited, shown on the presentation only once a member of the staff
 * switches it on, and withdrawn for good when a text it read is hidden
 * (`markSurveyText`) — only a regeneration brings it back. A member of the
 * course's staff asks; a model reads; the few themes are stored as plain
 * text. Nothing of either is exported nor shown to a student but the
 * standing synthesis on the presentation ({@link presentedSynthesis}).
 *
 * - What is sent ({@link analysisMaterial}) is exactly what the kind reads
 *   (`surveyAnalysisReads`): `surveyResults` for the staff (§16, §18), the
 *   presentation's payload for the class — the figures under §16 and the
 *   texts shown, each beside its answer only where §18 shows it —, plus the
 *   items' wording, every word masked ({@link surveyMask}). Never the
 *   survey's title, the course's nor the classroom's name. A long text is
 *   cut with a visible mark; past `SURVEY_ANALYSIS_MATERIAL_MAX` characters
 *   it is refused (`422 analysis_too_large`), never sampled.
 * - The launch ({@link launchSurveyAnalysis}) takes the kind's lease by one
 *   conditional upsert (`409 analysis_running` while one holds it; the two
 *   kinds' leases are apart), from the minimum of responses and five free
 *   texts — for the class, five texts shown and a setting other than
 *   `never` — (`409 analysis_unavailable`).
 * - The job ({@link runSurveyAnalysis}, `survey.analysis`, no retry) runs in
 *   the shell of `llm/leasedJob.ts`: one model call billed to the requester
 *   (purpose `survey`, within their daily share, ADR-058), its themes stored
 *   by compare-and-set on the lease over the text before (the teacher's
 *   edits included: the web asks first; a synthesis's approval cleared),
 *   audited `survey.analysis` with the kind and the model, the requester
 *   the actor. A synthesis is stored withdrawn when a text it read was
 *   hidden while it ran. A failure is recorded (`failure`), never shown as
 *   a text, and audits nothing; a survey gone, or no longer offerable,
 *   gives the lease back with none.
 */
import type { FastifyInstance } from "fastify";
import { and, eq, inArray, sql } from "drizzle-orm";

import type { SurveyAnalysisView, SurveySynthesisView } from "@quiz/contracts";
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
  surveyAnalysisReads,
  surveySynthesisOffer,
  synthesisStands,
  wholePercents,
  type SurveyAnalysisKind,
  type LlmFailure,
  type Locale,
  type MaskedPerson,
  type SurveyAnswerableItem,
  type SurveyClosedAnswer,
  type SurveyResults,
} from "@quiz/domain";

import { audit, type AuditActor } from "../../audit.js";
import { iso } from "../../clock.js";
import type { Db } from "../../db/client.js";
import { classrooms, courseStaff, enrollments, githubAccounts, surveyAnalyses, surveys, surveyTexts, users } from "../../db/schema.js";
import { SURVEY_ANALYSIS_QUEUE } from "../../jobs.js";
import { notFoundError } from "../http.js";
import { LLM_JOB_LEASE_MS, llmLease, runLlmJob, sendLlmJob, type LlmJobRead, type LlmJobStore, type LlmLease } from "../llm/leasedJob.js";
import type { SurveyAnalysisOutcome as ModelOutcome, SurveyAnalysisTheme } from "../llm/service.js";
import { SurveyError, type SurveyRow } from "./errors.js";
import { readSurveyResults } from "./results.js";

/** The `survey.analysis` job's data: the survey and the kind, the lease it holds, who asked, in which language. */
export interface SurveyAnalysisJob {
  surveyId: string;
  kind: SurveyAnalysisKind;
  /** `running_since` as the launch wrote it: the job's identity. */
  lease: string;
  /** The member of the staff who asked: billed, and the actor of the audit. */
  userId: string;
  /** The requester's language: the analysis is written in it. */
  locale: Locale;
}

/** What a job came to: stored, dropped (its lease lost, or nothing to analyse any more), or why it failed. */
export type SurveyAnalysisOutcome = "stored" | "dropped" | LlmFailure;

/** One kind's row of a survey. */
const kindRow = (surveyId: string, kind: SurveyAnalysisKind) => and(eq(surveyAnalyses.surveyId, surveyId), eq(surveyAnalyses.kind, kind))!;

/** A survey's lease for one kind (`running_since`, `failure`): one model call's (`LLM_JOB_LEASE_MS`). */
const lease: LlmLease<SurveyAnalysisJob, LlmFailure> = llmLease({
  table: surveyAnalyses,
  since: "runningSince",
  failure: "failure",
  ms: LLM_JOB_LEASE_MS,
  row: (job) => kindRow(job.surveyId, job.kind),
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

/** What the model reads of a survey, measured: the material, the questions it numbers, the texts it holds. */
type AnalysisRequest = { material: string; questions: number; textIds: string[] };

/** Whether a kind may be asked for, by the results' counts alone (and, for the class, the setting). */
const offerOf = (row: SurveyRow, results: SurveyResults, kind: SurveyAnalysisKind) =>
  kind === "class" ? surveySynthesisOffer(results, row.comments) : surveyAnalysisOffer(results);

/** The request of a closed survey for a kind, or why there is none: not offered, or `too_large` past the cap. */
async function readRequest(db: Db, row: SurveyRow, kind: SurveyAnalysisKind): Promise<AnalysisRequest | "unavailable" | "too_large"> {
  const { results } = await readSurveyResults(db, row);
  if (offerOf(row, results, kind) !== "available") return "unavailable";
  const read = analysisMaterial(row.items, surveyAnalysisReads(results, kind), await surveyMask(db, row));
  return read.material.length > SURVEY_ANALYSIS_MATERIAL_MAX ? "too_large" : read;
}

/** A kind's stored row, and whether its run still holds the lease at `now`. */
async function storedOf(db: Db, row: SurveyRow, kind: SurveyAnalysisKind, now: Date) {
  const [stored] = await db.select().from(surveyAnalyses).where(kindRow(row.id, kind));
  return { stored, runningSince: stored && lease.live(stored.runningSince, now) ? iso(stored.runningSince) : null };
}

/**
 * A closed survey's analysis as its staff read it: the offer (by the
 * results' counts alone), the run, the last failure and the text. `409
 * wrong_state` before the close. Read every 5 s while one runs: it reads
 * no roster and renders nothing.
 */
export async function surveyAnalysisView(app: FastifyInstance, row: SurveyRow, now: Date): Promise<SurveyAnalysisView> {
  const { results } = await readSurveyResults(app.db, row);
  const { stored, runningSince } = await storedOf(app.db, row, "staff", now);
  return {
    offer: app.llm === null ? "llm_off" : surveyAnalysisOffer(results),
    runningSince,
    failure: stored?.failure ?? null,
    analysis:
      stored?.text != null && stored.generatedAt !== null
        ? { text: stored.text, model: stored.model ?? "", generatedAt: iso(stored.generatedAt), edited: stored.edited }
        : null,
  };
}

/**
 * A closed survey's class synthesis as its staff read it: the offer, the
 * run, the last failure, and the synthesis with its approval, its
 * withdrawal and how many texts shown to the class it does not cover
 * (shown since it was written). `409 wrong_state` before the close.
 */
export async function surveySynthesisView(app: FastifyInstance, row: SurveyRow, now: Date): Promise<SurveySynthesisView> {
  const { results } = await readSurveyResults(app.db, row);
  const { stored, runningSince } = await storedOf(app.db, row, "class", now);
  const read = new Set(stored?.textIds ?? []);
  return {
    offer: app.llm === null ? "llm_off" : surveySynthesisOffer(results, row.comments),
    runningSince,
    failure: stored?.failure ?? null,
    synthesis:
      stored?.text != null && stored.generatedAt !== null
        ? {
            text: stored.text,
            model: stored.model ?? "",
            generatedAt: iso(stored.generatedAt),
            shown: stored.shown,
            withdrawn: stored.withdrawn,
            uncovered: surveyAnalysisReads(results, "class").texts.filter((t) => !read.has(t.id)).length,
          }
        : null,
  };
}

/**
 * Takes the survey's lease for a kind (`409 analysis_running` while one
 * holds it), its last failure cleared: when the kind is offered (`409
 * analysis_unavailable`), within the model's cap (`422
 * analysis_too_large`). The job's data.
 */
export async function launchSurveyAnalysis(
  db: Db,
  input: { row: SurveyRow; kind: SurveyAnalysisKind; userId: string; locale: Locale; now: Date },
): Promise<SurveyAnalysisJob> {
  const { row, kind, userId, locale, now } = input;
  const request = await readRequest(db, row, kind);
  if (request === "too_large") throw new SurveyError("analysis_too_large");
  if (request === "unavailable") throw new SurveyError("analysis_unavailable");
  const a = surveyAnalyses;
  const [taken] = await db
    .insert(a)
    .values({ surveyId: row.id, kind, runningSince: now })
    .onConflictDoUpdate({ target: [a.surveyId, a.kind], set: { runningSince: now, failure: null }, setWhere: lease.free(now) })
    .returning({ runningSince: a.runningSince });
  if (!taken) throw new SurveyError("analysis_running");
  return { surveyId: row.id, kind, lease: now.toISOString(), userId, locale };
}

/** The themes as the one plain text the staff read and edit: a heading on its line, its paragraph under it, a blank line between. */
export const analysisText = (themes: readonly SurveyAnalysisTheme[]): string => themes.map((t) => `${t.heading}\n${t.paragraph}`).join("\n\n");

/**
 * The `survey.analysis` job (`runLlmJob`), of either kind: one model call,
 * its themes stored over the text before by compare-and-set on the lease,
 * or its failure recorded. Nothing when the lease is no longer the job's;
 * a survey gone, or the kind no longer offered, gives the lease back with
 * no failure: there is nothing the staff could act on. The class
 * synthesis reads the texts shown when the job runs.
 */
export function runSurveyAnalysis(app: FastifyInstance, job: SurveyAnalysisJob): Promise<SurveyAnalysisOutcome> {
  return runLlmJob<SurveyAnalysisJob, LlmFailure, AnalysisRequest, ModelOutcome>(app, lease, job, {
    subject: { job: SURVEY_ANALYSIS_QUEUE, survey: job.surveyId, kind: job.kind },
    read: async (): Promise<LlmJobRead<AnalysisRequest, LlmFailure>> => {
      const [row] = await app.db.select().from(surveys).where(eq(surveys.id, job.surveyId));
      if (row?.state !== "closed") return "dropped";
      const request = await readRequest(app.db, row, job.kind);
      return typeof request === "string" ? "dropped" : { request };
    },
    call: (llm, request) =>
      llm.analyseSurvey(
        { audience: job.kind, language: LOCALE_INFO[job.locale].endonym, questions: request.questions, material: request.material },
        job.userId,
      ),
    store: (outcome, request) => store(app, job, { text: analysisText(outcome.themes), model: outcome.model, textIds: request.textIds }),
  });
}

/**
 * The text written over the one before, the lease still the job's and
 * given back with it, and audited; dropped otherwise. A class synthesis
 * is stored unapproved, and withdrawn when a text it read is no longer
 * shown: the texts it read are locked first (`for share`), so a text
 * hidden meanwhile either is seen hidden here, or waits for this write
 * and withdraws it (`markSurveyText` locks the text, then the synthesis).
 */
async function store(app: FastifyInstance, job: SurveyAnalysisJob, stored: { text: string; model: string; textIds: string[] }): Promise<LlmJobStore<LlmFailure>> {
  return app.db.transaction(async (tx) => {
    let withdrawn = false;
    if (job.kind === "class" && stored.textIds.length > 0) {
      const read = await tx
        .select({ shown: surveyTexts.shown })
        .from(surveyTexts)
        .where(and(eq(surveyTexts.surveyId, job.surveyId), inArray(surveyTexts.id, stored.textIds)))
        .for("share");
      withdrawn = read.length < stored.textIds.length || read.some((t) => !t.shown);
    }
    const [done] = await tx
      .update(surveyAnalyses)
      .set({ ...stored, edited: false, shown: false, withdrawn, requestedBy: job.userId, generatedAt: app.clock.now(), runningSince: null, failure: null })
      .where(lease.held(job))
      .returning({ surveyId: surveyAnalyses.surveyId });
    if (!done) return "dropped";
    await audit(tx, {
      actorUserId: job.userId,
      actorType: "user",
      action: "survey.analysis",
      subjectType: "survey",
      subjectId: job.surveyId,
      payload: { kind: job.kind, model: stored.model },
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
 * The class synthesis has no edit (decision 2 of 2026-12-13).
 */
export async function editSurveyAnalysis(db: Db, row: SurveyRow, text: string, now: Date): Promise<void> {
  const { stored } = await storedOf(db, row, "staff", now);
  if (!stored || stored.text === null) throw notFoundError("survey analysis");
  if (lease.live(stored.runningSince, now)) throw new SurveyError("analysis_running");
  await db.update(surveyAnalyses).set({ text, edited: true }).where(kindRow(row.id, "staff"));
}

/**
 * A member of the staff shows the class synthesis on the presentation, or
 * takes it off (§22, 2026-12-13): the 404 of a missing analysis before one
 * is stored, `409 analysis_running` while a new one is written (it would
 * replace the one approved), `409 synthesis_withdrawn` to show one a
 * hidden text withdrew. Audited `survey.synthesis_show` when it changes:
 * `shown`, nothing else.
 */
export async function showSurveySynthesis(db: Db, row: SurveyRow, input: { shown: boolean; actor: AuditActor; now: Date }): Promise<void> {
  const { shown, actor, now } = input;
  await db.transaction(async (tx) => {
    const [stored] = await tx.select().from(surveyAnalyses).where(kindRow(row.id, "class")).for("update");
    if (!stored || stored.text === null) throw notFoundError("survey analysis");
    if (lease.live(stored.runningSince, now)) throw new SurveyError("analysis_running");
    if (shown && stored.withdrawn) throw new SurveyError("synthesis_withdrawn");
    if (stored.shown === shown) return;
    await tx.update(surveyAnalyses).set({ shown }).where(kindRow(row.id, "class"));
    await audit(tx, { ...actor, action: "survey.synthesis_show", subjectType: "survey", subjectId: row.id, payload: { shown } });
  });
}

/**
 * The class synthesis as the presentation shows it, or null (§22): only
 * when it stands — approved, not withdrawn, and every text it read still
 * among `shownTextIds`, the texts this very presentation shows. Checked
 * here at every read, never left to a stored flag alone nor to the browser.
 */
export async function presentedSynthesis(db: Db, row: SurveyRow, shownTextIds: ReadonlySet<string>): Promise<{ text: string } | null> {
  const [stored] = await db.select().from(surveyAnalyses).where(kindRow(row.id, "class"));
  if (!stored || stored.text === null) return null;
  return synthesisStands(stored, shownTextIds) ? { text: stored.text } : null;
}

/**
 * A free text hidden from the class withdraws the class synthesis that
 * read it, for good (decision 3 of 2026-12-13): off the presentation, and
 * only a regeneration brings it back. In the hiding's transaction.
 */
export async function withdrawSynthesisOf(tx: Pick<Db, "update">, surveyId: string, textId: string): Promise<void> {
  await tx
    .update(surveyAnalyses)
    .set({ shown: false, withdrawn: true })
    .where(and(kindRow(surveyId, "class"), sql`${surveyAnalyses.textIds} @> ${JSON.stringify([textId])}::jsonb`));
}
