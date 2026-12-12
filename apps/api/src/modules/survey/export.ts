/**
 * A closed survey's export (ADR-153 §17–§19): two parts, the responses and
 * the free texts, each as JSON (the record: ids and codes) or as CSV (for a
 * spreadsheet, by the application's one writer, `csv.ts`, its fixed words
 * in the reader's language from `@quiz/docexport`, N-I18N-01). Both follow
 * the decision of `surveyResults`: under the minimum they hold no row; an
 * item under it has no column and gives its texts no answer. A response
 * holds no free text, and a text no answer but its own item's (§18).
 */
import { SurveyResponsesExport, SurveyTextsExport, type SurveyExportPart } from "@quiz/contracts";
import type { Labels } from "@quiz/docexport";
import { slugify, surveyResponseRows, surveyShownItemIds, type SurveyAnswerableItem, type SurveyClosedAnswer } from "@quiz/domain";

import { audit, type AuditActor } from "../../audit.js";
import { iso } from "../../clock.js";
import { csvFile, headerLabel, line, points, type NumericField } from "../../csv.js";
import type { Db } from "../../db/client.js";
import type { SurveyRow } from "./errors.js";
import { readSurveyResults } from "./results.js";

export const SURVEY_EXPORT_FORMATS = ["csv", "json"] as const;
export type SurveyExportFormat = (typeof SURVEY_EXPORT_FORMATS)[number];

const CONTENT_TYPE: Record<SurveyExportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  json: "application/json; charset=utf-8",
};

/** Between a choice's labels in one cell: neither the file's `;` nor a comma, which some spreadsheets split on (#1224). */
const CHOICE_SEPARATOR = " | ";

const answerableItems = (row: SurveyRow) => row.items.filter((i): i is SurveyAnswerableItem => i.type !== "intro");

/** A closed answer as a cell: a point as a number, "not applicable", a choice's labels in the item's order then "Other". */
function answerCell(item: SurveyAnswerableItem, answer: SurveyClosedAnswer | null | undefined, l: Labels): string | NumericField {
  if (!answer) return "";
  if ("point" in answer) return points(answer.point);
  if ("notApplicable" in answer) return l.surveyNotApplicable;
  const chosen = item.type === "choice" ? item.options.filter((o) => answer.options.includes(o.id)).map((o) => o.label) : [];
  return [...chosen, ...(answer.other ? [l.surveyOther] : [])].join(CHOICE_SEPARATOR);
}

type Read = Awaited<ReturnType<typeof readSurveyResults>>;

/** The file of one part in one format: its body, built from what the results show. */
function exportBody(row: SurveyRow, part: SurveyExportPart, format: SurveyExportFormat, read: Read, l: Labels): string {
  const items = answerableItems(row);
  if (format === "json") {
    const head = { survey: { id: row.id, title: row.title, closesAt: iso(row.closesAt!) }, items };
    // Indented: a record is read by people too.
    return part === "responses"
      ? JSON.stringify(SurveyResponsesExport.parse({ ...head, responses: surveyResponseRows(read.results, read.responses) }), null, 2)
      : JSON.stringify(SurveyTextsExport.parse({ ...head, texts: read.results.texts.map(({ itemId, text, answer }) => ({ itemId, text, answer })) }), null, 2);
  }
  if (part === "responses") {
    const shown = new Set(surveyShownItemIds(read.results.items));
    const columns = items.filter((i) => shown.has(i.id));
    const rows = surveyResponseRows(read.results, read.responses);
    return csvFile([line(columns.map((i) => headerLabel(i.prompt))), ...rows.map((r) => line(columns.map((i) => answerCell(i, r[i.id], l))))]);
  }
  const byId = new Map(items.map((i) => [i.id, i]));
  return csvFile([
    line([l.question, l.surveyText, l.answer]),
    ...read.results.texts.map((t) => {
      const item = byId.get(t.itemId)!;
      return line([item.prompt, t.text, answerCell(item, t.answer, l)]);
    }),
  ]);
}

/**
 * One part of a closed survey's export, as a file (`409 wrong_state`
 * before the close), audited `survey.export` with no payload: the survey
 * is the entry's subject, and nothing of an answer goes in the log.
 */
export async function exportSurvey(
  db: Db,
  row: SurveyRow,
  input: { part: SurveyExportPart; format: SurveyExportFormat; labels: Labels; actor: AuditActor },
): Promise<{ filename: string; type: string; body: string }> {
  const { part, format } = input;
  const body = exportBody(row, part, format, await readSurveyResults(db, row), input.labels);
  await audit(db, { ...input.actor, action: "survey.export", subjectType: "survey", subjectId: row.id });
  return { filename: `${slugify(`${row.title} ${part}`) || part}.${format}`, type: CONTENT_TYPE[format], body };
}
