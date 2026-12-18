/**
 * Whether an evaluation prints (ADR-125 §5): the one pure rule the detail's
 * `exports`, the document routes and the paper attempt all read. The paper's
 * variants are `variants.ts`'s.
 */
import { paperEntryRefusal, printRefusalFor, supportsPrint } from "@quiz/domain";
import type { EvaluationExports, PAPER_ENTRY_REFUSALS, PaperVariantsState, PrintRefusal } from "@quiz/contracts";

/** A paper copy's refusal: its code, and the hand-out's refusal when it does not print (the 409's body). */
interface PaperEntryRefusal {
  code: (typeof PAPER_ENTRY_REFUSALS)[number];
  print: PrintRefusal | null;
}

import { typeOf } from "../pool/service.js";

/** The fields of an item the rule reads. */
interface PrintedItem {
  question: { type: string };
}

/** The server registry stays authoritative, including types registered during tests. */
export const declares = (type: string, document: Parameters<typeof supportsPrint>[1]): boolean =>
  supportsPrint(typeOf(type), document);

/**
 * Why `evaluation` does not make `document`, or `null` when it does: a poll
 * (run on a beamer, never printed), then every type missing a hook, each
 * named once in the items' order. A parameterized item prints: the paper is
 * a variant, which has its draw (ADR-148).
 */
export function printRefusal(
  evaluation: { mode: string },
  items: readonly PrintedItem[],
  document: "document" | "handout",
): PrintRefusal | null {
  return printRefusalFor(evaluation.mode, items.map((i) => i.question.type), (type) => declares(type, document));
}

/**
 * Why `evaluation` takes no paper copy (ADR-125 §11), or `null` when it does:
 * an exam, not released, that has run, and prints. The one rule of the
 * submission, of the entry page's read and of the screens' row action
 * (`EvaluationDetail.exports.paper`).
 */
export function paperRefusal(
  evaluation: { mode: string; state: string; startedAt: Date | null },
  items: readonly PrintedItem[],
): PaperEntryRefusal | null {
  return paperEntryRefusal(evaluation, () => printRefusal(evaluation, items, "handout"));
}

/**
 * The documents' refusals and the paper copy's, for the export sheet and the
 * rows (`EvaluationDetail.exports`), with the paper's `variants` read apart.
 */
export const exportsOf = (
  evaluation: Parameters<typeof paperRefusal>[0],
  items: readonly PrintedItem[],
  variants: PaperVariantsState,
): EvaluationExports => ({
  document: printRefusal(evaluation, items, "document"),
  handout: printRefusal(evaluation, items, "handout"),
  paper: paperRefusal(evaluation, items)?.code ?? null,
  variants,
});
