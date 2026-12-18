import type { JoinedItem } from "../evaluation/service.js";
import { staffViews } from "../live/studentView.js";
import { isParameterized, typeOf, writtenConfig } from "../pool/service.js";

/**
 * Whether an item's answers export as Markdown (F-EXP-01, ADR-121 §2): its
 * type renders a statement and an answer, and the question is not
 * parameterized — each attempt would have its own statement and key.
 */
export function exportsText(type: string, version: { variables: { rows: readonly unknown[] } | null }): boolean {
  const t = typeOf(type);
  return t.statementDoc !== undefined && t.answerDoc !== undefined && !isParameterized(version);
}

/**
 * The panel's expected row: the question as written, through the type's own
 * views, seed 0 and no shuffle, like every view of the panel (ADR-056 §9 for
 * a parameterized one, `example` when only an instance could be drawn).
 * Staff-only, like the queue and the answers export (F-EXP-01).
 */
export function expectedViews(item: JoinedItem): { student: unknown; solution: unknown; example: boolean } {
  const { config, example } = writtenConfig(item.question.type, item.version);
  return { ...staffViews(item.question.type, config, item.item.id), example };
}
