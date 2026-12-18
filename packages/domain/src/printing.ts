import type { AnyQuestionTypeServer } from "@quiz/core/server";

/** ADR-125 §5. Each output requires its own combination of hooks. */
const hooks = {
  document: ["statementDoc"],
  handout: ["statementDoc", "answerZone"],
  copy: ["statementDoc", "studentAnswerDoc"],
} as const;

type PrintHooks = Pick<AnyQuestionTypeServer, (typeof hooks)[keyof typeof hooks][number]>;

export function supportsPrint(type: PrintHooks, output: keyof typeof hooks): boolean {
  return hooks[output].every((hook) => type[hook] !== undefined);
}

type PrintRefusal = {
  reason: "poll" | "type";
  types: string[];
};

/** Name each unsupported type once, in item order. Polls never print. */
export function printRefusalFor(
  mode: string,
  types: readonly string[],
  supports: (type: string) => boolean,
): PrintRefusal | null {
  if (mode === "poll") return { reason: "poll", types: [] };
  const missing = [...new Set(types)].filter((type) => !supports(type));
  return missing.length === 0 ? null : { reason: "type", types: missing };
}

/** ADR-125 §11. Only check the handout once the exam itself allows paper entry. */
export function paperEntryRefusal(
  evaluation: { mode: string; state: string; startedAt: Date | string | null },
  handout: () => PrintRefusal | null,
) {
  if (evaluation.mode !== "exam") return { code: "paper_mode" as const, print: null };
  if (evaluation.state === "released") return { code: "paper_released" as const, print: null };
  if (evaluation.startedAt === null) return { code: "paper_not_started" as const, print: null };
  const print = handout();
  return print && { code: "not_printable" as const, print };
}
