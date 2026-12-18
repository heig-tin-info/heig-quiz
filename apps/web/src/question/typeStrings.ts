import type { QuestionTypeId } from "@quiz/registry/client";
import {
  mcqEditorStrings,
  mcqGradingStrings,
  mcqKeyStrings,
  mcqPlayerStrings,
  mcqReviewStrings,
} from "@quiz/qt-mcq/client";
import {
  shortEditorStrings,
  shortGradingStrings,
  shortKeyStrings,
  shortPlayerStrings,
  shortReviewStrings,
} from "@quiz/qt-short/client";
import {
  MATH_PROBLEM_KEYS,
  mathEditorStrings,
  mathGradingStrings,
  mathKeyStrings,
  mathPlayerStrings,
  mathProblemStrings,
  mathReviewStrings,
} from "@quiz/qt-math/client";
import {
  richEditorStrings,
  richGradingStrings,
  richKeyStrings,
  richPlayerStrings,
  richReviewStrings,
} from "@quiz/qt-rich/client";
import {
  categorizeEditorStrings,
  categorizeGradingStrings,
  categorizeKeyStrings,
  categorizePlayerStrings,
  categorizeReviewStrings,
} from "@quiz/qt-categorize/client";
import { diagramStrings as DIAGRAM_CANVAS_STRINGS, type DiagramStrings } from "@quiz/diagram/client";
import {
  diagramEditorStrings,
  diagramGradingStrings,
  diagramKeyStrings,
  diagramPlayerStrings,
  diagramReviewStrings,
} from "@quiz/qt-diagram/client";
import {
  brainstormEditorStrings,
  brainstormGradingStrings,
  brainstormPlayerStrings,
  brainstormReviewStrings,
} from "@quiz/qt-brainstorm/client";
import {
  blocksCanvasStrings,
  blocksEditorStrings,
  blocksGradingStrings,
  blocksKeyStrings,
  blocksPlayerStrings,
  blocksReviewStrings,
} from "@quiz/qt-blocks/client";
import {
  clozeEditorStrings,
  clozeGradingStrings,
  clozeKeyStrings,
  clozePlayerStrings,
  clozeReviewStrings,
} from "@quiz/qt-cloze/client";
import {
  EDITOR_STRINGS,
  GRADING_STRINGS,
  IMAGE_EDITOR_STRINGS,
  IMAGE_GRADING_STRINGS,
  IMAGE_PLAYER_STRINGS,
  IMAGE_REVIEW_STRINGS,
  KEY_STRINGS as CODE_KEY_STRINGS,
  PLAYER_STRINGS,
  REVIEW_STRINGS,
} from "@quiz/qt-code/client";
import {
  CANVAS_STRINGS,
  EDITOR_STRINGS as CIRCUIT_EDITOR_STRINGS,
  GRADING_STRINGS as CIRCUIT_GRADING_STRINGS,
  KEY_STRINGS as CIRCUIT_KEY_STRINGS,
  KIND_LABELS,
  PLAYER_STRINGS as CIRCUIT_PLAYER_STRINGS,
  REVIEW_STRINGS as CIRCUIT_REVIEW_STRINGS,
  type CanvasStrings,
  type KindLabels,
  LOGIC_EDITOR_STRINGS,
  LOGIC_GRADING_STRINGS,
  LOGIC_KEY_STRINGS,
  LOGIC_KIND_STRINGS,
  LOGIC_PLAYER_STRINGS,
  LOGIC_REVIEW_STRINGS,
  logicKindLabel,
  type LogicKindStrings,
} from "@quiz/qt-circuit/client";

import type { Dict, TFunction } from "../i18n";

// --- Strings ---------------------------------------------------------------

/**
 * Translates a package's string dictionary key by key: every key `k` of
 * `defaults` is looked up as `<prefix>.<k>` in `i18n/`. Keys whose default
 * is a function are skipped: only the circuit canvas has two (`kind`,
 * `port`), and they are lookups rather than sentences. A parameterised
 * sentence is a `{var}` template on both sides, so it goes through like any
 * other key — `.one` variants included, since a package names them
 * `"<key>.one"` too.
 */
function translated<T extends object>(t: TFunction, defaults: T, prefix: string): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(defaults)) {
    if (typeof value === "function") continue;
    out[key] = t(`${prefix}.${key}` as keyof Dict);
  }
  return out as T;
}

/**
 * The five MCQ scoring policies and their one-line descriptions, shared with
 * the teacher's preferences (`SettingsPage`) and an evaluation's advanced
 * options (`AdvancedDisclosure`). One wording, one place: they live under
 * `mcq.policy.*` in `i18n/`, and the editor's own string keys are mapped
 * onto them here rather than duplicated under `qt.mcq.e`.
 */
const mcqPolicyStrings = (t: TFunction) => ({
  policyInherit: t("mcq.policy.inherit"),
  policyAllOrNothing: t("mcq.policy.all_or_nothing"),
  policyTrueFalse: t("mcq.policy.true_false"),
  policyDiscordance: t("mcq.policy.discordance"),
  policySymmetric: t("mcq.policy.symmetric"),
  policyRipkey: t("mcq.policy.ripkey"),
  policyDescInherit: t("mcq.policy.desc.inherit"),
  policyDescAllOrNothing: t("mcq.policy.desc.all_or_nothing"),
  policyDescTrueFalse: t("mcq.policy.desc.true_false"),
  policyDescDiscordance: t("mcq.policy.desc.discordance"),
  policyDescSymmetric: t("mcq.policy.desc.symmetric"),
  policyDescRipkey: t("mcq.policy.desc.ripkey"),
});

/**
 * The schema messages the MCQ editor raises ITSELF, worded once.
 *
 * `issue.mcq.max_below_correct` is what `question/issues.ts` already shows for
 * the server's copy of that issue; the editor checks the same rule at the
 * keystroke, so it gets the same sentence rather than a second wording of it.
 */
const mcqIssueStrings = (t: TFunction) => ({
  maxBelowCorrect: t("issue.mcq.max_below_correct"),
});

/** The keys of `mcqEditorStrings` the two mappings above answer for. */
export { MATH_PROBLEM_KEYS };

export const MCQ_HOST_MAPPED_KEYS = Object.keys({
  ...mcqPolicyStrings(((k) => String(k)) as TFunction),
  ...mcqIssueStrings(((k) => String(k)) as TFunction),
});

/**
 * The sentences a `math` field says when an expression cannot be read: the
 * editor (a key), the player (the answer) and the review say the same ones,
 * so they are worded once under `qt.math.problem.*` and mapped onto the
 * three dictionaries, as the MCQ policies are.
 */
const mathProblemStringsT = (t: TFunction) => translated(t, mathProblemStrings, "qt.math.problem");
/** A `math` dictionary minus the shared problem keys, which `qt.math.problem.*` answers for. */
const withoutProblems = <T extends object>(defaults: T): Partial<T> =>
  Object.fromEntries(Object.entries(defaults).filter(([key]) => !(MATH_PROBLEM_KEYS as string[]).includes(key))) as Partial<T>;

export const editorStrings = {
  mcq: (t: TFunction) => ({
    ...translated(t, mcqEditorStrings, "qt.mcq.e"),
    ...mcqPolicyStrings(t),
    ...mcqIssueStrings(t),
  }),
  short: (t: TFunction) => translated(t, shortEditorStrings, "qt.short.e"),
  cloze: (t: TFunction) => translated(t, clozeEditorStrings, "qt.cloze.e"),
  code: (t: TFunction) => translated(t, EDITOR_STRINGS, "qt.code.e"),
  circuit: (t: TFunction) => translated(t, CIRCUIT_EDITOR_STRINGS, "qt.circuit.e"),
  logic: (t: TFunction) => translated(t, LOGIC_EDITOR_STRINGS, "qt.logic.e"),
  /*
   * `codeimage` is `code`'s program half plus a picture (ADR-021): `code`'s
   * sentences, translated once under `qt.code.*`, with the image's own on
   * top — including the sentence it deliberately re-words.
   */
  codeimage: (t: TFunction) => ({
    ...translated(t, EDITOR_STRINGS, "qt.code.e"),
    ...translated(t, IMAGE_EDITOR_STRINGS, "qt.codeimage.e"),
  }),
  rich: (t: TFunction) => translated(t, richEditorStrings, "qt.rich.e"),
  categorize: (t: TFunction) => translated(t, categorizeEditorStrings, "qt.categorize.e"),
  diagram: (t: TFunction) => translated(t, diagramEditorStrings, "qt.diagram.e"),
  brainstorm: (t: TFunction) => translated(t, brainstormEditorStrings, "qt.brainstorm.e"),
  math: (t: TFunction) => ({ ...translated(t, withoutProblems(mathEditorStrings), "qt.math.e"), ...mathProblemStringsT(t) }),
  blocks: (t: TFunction) => translated(t, blocksEditorStrings, "qt.blocks.e"),
};

/**
 * The component kinds and the canvas, translated the same way but keyed by
 * something other than a sentence: a `ComponentKind` (`qt.circuit.kind.R`)
 * and the canvas's own dictionary (`qt.circuit.c.*`). They are built once and
 * handed to all three surfaces, because the same twelve words label a palette
 * chip, a symbol and a diagnostic.
 */
export const circuitKindLabels = (t: TFunction): KindLabels =>
  translated(t, KIND_LABELS, "qt.circuit.kind");

export const circuitCanvasStrings = (t: TFunction): CanvasStrings => {
  const kinds = circuitKindLabels(t);
  return {
    ...translated(t, CANVAS_STRINGS, "qt.circuit.c"),
    // The canvas asks for a kind's label through a function; the dictionary
    // above is what answers it, so the palette, the inspector and the chips
    // of the editor all say the same word. The canvas names a kind by a plain
    // string (it is parameterized by its library); `circuit`'s are these.
    kind: (kind) => kinds[kind as keyof KindLabels],
    port: (port) => port,
  };
};

/** `logic`'s kinds (`qt.logic.kind.*`): a gate family, a fan-in, a terminal. */
export const logicKindLabels = (t: TFunction): LogicKindStrings => translated(t, LOGIC_KIND_STRINGS, "qt.logic.kind");

/**
 * `logic` draws on `circuit`'s canvas, so it speaks its words; only the kinds
 * are its own, and it has no port on its border.
 */
export const logicCanvasStrings = (t: TFunction): CanvasStrings => {
  const kinds = logicKindLabels(t);
  return {
    ...translated(t, CANVAS_STRINGS, "qt.circuit.c"),
    kind: (kind) => logicKindLabel(kind, kinds),
    port: (port) => port,
  };
};

/**
 * The kinds' names an editor takes beside its `strings` (`kindLabels`): the
 * same words label its palette chips and the canvas's symbols.
 */
export const KIND_LABELS_OF: Partial<Record<QuestionTypeId, (t: TFunction) => unknown>> = {
  circuit: circuitKindLabels,
  logic: logicKindLabels,
};

/**
 * The diagram engine's own dictionary (`qt.diagram.c.*`): the tools'
 * accessible names, the inspector, the text pane — the words of the canvas
 * that the editor, the player and the review all draw (ADR-046 §1).
 */
export const diagramCanvasStrings = (t: TFunction): DiagramStrings =>
  translated(t, DIAGRAM_CANVAS_STRINGS, "qt.diagram.c");

/**
 * The `blocks` world's words (`qt.blocks.c.*`): the block labels, the run's
 * verdicts and the warehouse, which the editor, the player, the review and
 * the grading column all draw (ADR-103 §9).
 */
export const blocksCanvasStringsOf = (t: TFunction) => translated(t, blocksCanvasStrings, "qt.blocks.c");

/**
 * The canvas dictionary a type's surfaces take beside their `strings`
 * (`canvasStrings`), for the types that have a canvas. Every host — the
 * editor and the review here, the player's `QuestionHost` — reads this one
 * table.
 */
export const CANVAS_STRINGS_OF: Partial<Record<QuestionTypeId, (t: TFunction) => unknown>> = {
  circuit: circuitCanvasStrings,
  logic: logicCanvasStrings,
  diagram: diagramCanvasStrings,
  blocks: blocksCanvasStringsOf,
};

/** The `canvasStrings` prop of a type's surface, or no prop at all. */
export function canvasStringsProp(id: string, t: TFunction): { canvasStrings?: unknown } {
  const strings = CANVAS_STRINGS_OF[id as QuestionTypeId];
  return strings === undefined ? {} : { canvasStrings: strings(t) };
}

export const playerStrings = {
  mcq: (t: TFunction) => translated(t, mcqPlayerStrings, "qt.mcq.p"),
  short: (t: TFunction) => translated(t, shortPlayerStrings, "qt.short.p"),
  cloze: (t: TFunction) => translated(t, clozePlayerStrings, "qt.cloze.p"),
  code: (t: TFunction) => translated(t, PLAYER_STRINGS, "qt.code.p"),
  circuit: (t: TFunction) => translated(t, CIRCUIT_PLAYER_STRINGS, "qt.circuit.p"),
  logic: (t: TFunction) => translated(t, LOGIC_PLAYER_STRINGS, "qt.logic.p"),
  codeimage: (t: TFunction) => ({
    ...translated(t, PLAYER_STRINGS, "qt.code.p"),
    ...translated(t, IMAGE_PLAYER_STRINGS, "qt.codeimage.p"),
  }),
  rich: (t: TFunction) => translated(t, richPlayerStrings, "qt.rich.p"),
  categorize: (t: TFunction) => translated(t, categorizePlayerStrings, "qt.categorize.p"),
  diagram: (t: TFunction) => translated(t, diagramPlayerStrings, "qt.diagram.p"),
  brainstorm: (t: TFunction) => translated(t, brainstormPlayerStrings, "qt.brainstorm.p"),
  math: (t: TFunction) => ({ ...translated(t, withoutProblems(mathPlayerStrings), "qt.math.p"), ...mathProblemStringsT(t) }),
  blocks: (t: TFunction) => translated(t, blocksPlayerStrings, "qt.blocks.p"),
};

export const reviewStrings = {
  mcq: (t: TFunction) => translated(t, mcqReviewStrings, "qt.mcq.r"),
  short: (t: TFunction) => translated(t, shortReviewStrings, "qt.short.r"),
  cloze: (t: TFunction) => translated(t, clozeReviewStrings, "qt.cloze.r"),
  code: (t: TFunction) => translated(t, REVIEW_STRINGS, "qt.code.r"),
  circuit: (t: TFunction) => translated(t, CIRCUIT_REVIEW_STRINGS, "qt.circuit.r"),
  logic: (t: TFunction) => translated(t, LOGIC_REVIEW_STRINGS, "qt.logic.r"),
  // The review shows the player's image panel, so it reads the player's words too.
  codeimage: (t: TFunction) => ({
    ...playerStrings.codeimage(t),
    ...translated(t, REVIEW_STRINGS, "qt.code.r"),
    ...translated(t, IMAGE_REVIEW_STRINGS, "qt.codeimage.r"),
  }),
  rich: (t: TFunction) => translated(t, richReviewStrings, "qt.rich.r"),
  categorize: (t: TFunction) => translated(t, categorizeReviewStrings, "qt.categorize.r"),
  diagram: (t: TFunction) => translated(t, diagramReviewStrings, "qt.diagram.r"),
  brainstorm: (t: TFunction) => translated(t, brainstormReviewStrings, "qt.brainstorm.r"),
  math: (t: TFunction) => ({ ...translated(t, withoutProblems(mathReviewStrings), "qt.math.r"), ...mathProblemStringsT(t) }),
  blocks: (t: TFunction) => translated(t, blocksReviewStrings, "qt.blocks.r"),
};

/**
 * The words the head of a question says for its outcomes
 * (`correction.outcome.*`), which a cloze's key says too under each blank:
 * worded once, mapped onto its dictionary as the MCQ policies are.
 */
const outcomeStrings = (t: TFunction) => ({
  correct: t("correction.outcome.correct"),
  wrong: t("correction.outcome.wrong"),
});

/** The keys of `clozeKeyStrings` the mapping above answers for. */
export const KEY_HOST_MAPPED_KEYS = Object.keys(outcomeStrings(((k) => String(k)) as TFunction));

/**
 * The words of the debrief's answer keys (`QuestionTypeClient.Key`,
 * ADR-109), for the types that draw one: staff words, read by the
 * correction projection and the Results "Questions" tab only.
 */
export const keyStrings = {
  mcq: (t: TFunction) => translated(t, mcqKeyStrings, "qt.mcq.k"),
  cloze: (t: TFunction) => ({ ...translated(t, clozeKeyStrings, "qt.cloze.k"), ...outcomeStrings(t) }),
  short: (t: TFunction) => translated(t, shortKeyStrings, "qt.short.k"),
  math: (t: TFunction) => translated(t, mathKeyStrings, "qt.math.k"),
  categorize: (t: TFunction) => translated(t, categorizeKeyStrings, "qt.categorize.k"),
  // One program key for both: a code image's caption is `code`'s.
  code: (t: TFunction) => translated(t, CODE_KEY_STRINGS, "qt.code.k"),
  codeimage: (t: TFunction) => translated(t, CODE_KEY_STRINGS, "qt.code.k"),
  rich: (t: TFunction) => translated(t, richKeyStrings, "qt.rich.k"),
  diagram: (t: TFunction) => translated(t, diagramKeyStrings, "qt.diagram.k"),
  circuit: (t: TFunction) => translated(t, CIRCUIT_KEY_STRINGS, "qt.circuit.k"),
  logic: (t: TFunction) => translated(t, LOGIC_KEY_STRINGS, "qt.logic.k"),
  blocks: (t: TFunction) => translated(t, blocksKeyStrings, "qt.blocks.k"),
} satisfies Partial<Record<QuestionTypeId, (t: TFunction) => object>>;

/**
 * The words of the grading table's columns (`QuestionTypeClient.grading`,
 * ADR-044): every type gives columns, so every type has words here — a
 * type added to the registry without them is a compile error.
 */
export const gradingStrings: Record<QuestionTypeId, (t: TFunction) => Record<string, string>> = {
  mcq: (t) => translated(t, mcqGradingStrings, "qt.mcq.g"),
  short: (t) => translated(t, shortGradingStrings, "qt.short.g"),
  cloze: (t) => translated(t, clozeGradingStrings, "qt.cloze.g"),
  categorize: (t) => translated(t, categorizeGradingStrings, "qt.categorize.g"),
  code: (t) => translated(t, GRADING_STRINGS, "qt.code.g"),
  // The program half is `code`'s column; the picture adds its own words.
  codeimage: (t) => ({
    ...translated(t, GRADING_STRINGS, "qt.code.g"),
    ...translated(t, IMAGE_GRADING_STRINGS, "qt.codeimage.g"),
  }),
  circuit: (t) => translated(t, CIRCUIT_GRADING_STRINGS, "qt.circuit.g"),
  logic: (t) => translated(t, LOGIC_GRADING_STRINGS, "qt.logic.g"),
  rich: (t) => translated(t, richGradingStrings, "qt.rich.g"),
  diagram: (t) => translated(t, diagramGradingStrings, "qt.diagram.g"),
  brainstorm: (t) => translated(t, brainstormGradingStrings, "qt.brainstorm.g"),
  math: (t) => translated(t, mathGradingStrings, "qt.math.g"),
  /*
   * The column spells the program and names itself in the canvas's words, so
   * it takes the canvas dictionary the surfaces take (`CANVAS_STRINGS_OF`),
   * translated once there, with its own few words on top. The package's
   * `blocksGradingDictionary` is the same union of English defaults: this is
   * its translation, not a second dictionary.
   */
  blocks: (t) => ({
    ...(CANVAS_STRINGS_OF.blocks!(t) as Record<string, string>),
    ...translated(t, blocksGradingStrings, "qt.blocks.g"),
  }),
};
