/**
 * The cloze parser and grader (docs/04 §4.6, PLAN-MVP §2.3, decisions D4/D5).
 *
 * This module is the SINGLE source of truth for the `{{…}}` grammar: the editor
 * preview, `toStudent` and the grader all call it, so what the teacher sees,
 * what the student plays and what is graded can never drift.
 *
 * Decision D5: a blank is replaced in the markdown by the sentinel
 * `⸢<index>⸣` (U+2E22 / U+2E23) instead of splitting the text into fragments.
 * The markdown keeps its block structure — lists, tables and fenced code blocks
 * survive — and the renderer only has to swap sentinel text nodes for input
 * components, including inside a code fence.
 *
 * Decision D4: a `select` blank stores the CANONICAL option index as a decimal
 * string, so shuffling never changes a stored answer. What the student SENDS
 * and reads is the option's displayed position instead (ADR-097, amending
 * D4): `toStudent` names each option by its position (`selectOptionOrder`),
 * and the type's server half converts at the API's single entry and exit.
 */
import { shuffle, streamSeed } from "@quiz/core/rng";
import {
  applyTextOptions,
  exactKey,
  matchExact,
  matchNumber,
  matchRegex,
  normalizeInput,
  type ToleranceMode,
} from "./short.js";

export const CLOZE_SENTINEL_OPEN = "⸢";
export const CLOZE_SENTINEL_CLOSE = "⸣";

export function clozeSentinel(index: number): string {
  return `${CLOZE_SENTINEL_OPEN}${index}${CLOZE_SENTINEL_CLOSE}`;
}

/** Matches one sentinel; the capture group is the blank index. Use with the `g` flag when splitting. */
export const CLOZE_SENTINEL_PATTERN = "⸢(\\d+)⸣";

export type ClozeBlank =
  | { index: number; weight: number; kind: "text"; answers: string[] }
  | {
      index: number;
      weight: number;
      kind: "select";
      options: string[];
      correct: number[];
    }
  | { index: number; weight: number; kind: "number"; value: number; tolerance: number; mode: ToleranceMode }
  | { index: number; weight: number; kind: "regex"; pattern: string; flags: string };

export interface ClozeError {
  /** Character offset of the offending `{{` in the source text. */
  at: number;
  /** i18n key, not a sentence. */
  message: string;
}

export interface ClozeParse {
  /** Markdown with each blank replaced by its sentinel. */
  template: string;
  blanks: ClozeBlank[];
  errors: ClozeError[];
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

/**
 * Parses the authoring text. Always total: a malformed blank lands in
 * `errors` and is rendered literally, never thrown, because a teacher must be
 * able to leave a question half-written (decision D16).
 */
export function parseCloze(text: string): ClozeParse {
  // An author typing a raw sentinel would otherwise conjure a phantom input in
  // the player, so the two code points never survive the parse.
  const source = text.split(CLOZE_SENTINEL_OPEN).join("").split(CLOZE_SENTINEL_CLOSE).join("");
  const blanks: ClozeBlank[] = [];
  const errors: ClozeError[] = [];
  let template = "";
  let i = 0;
  // Between two holes, the only syntax left is the escaped opening `\{{`.
  const literal = (to?: number) => source.slice(i, to).split("\\{{").join("{{");

  for (const { at, end } of clozeHoles(source)) {
    template += literal(at);
    if (end === -1) {
      errors.push({ at, message: "cloze.unterminated" });
      template += "{{";
      i = at + 2;
      continue;
    }
    const parsed = parseBlankBody(source.slice(at + 2, end), blanks.length);
    if (typeof parsed === "string") {
      errors.push({ at, message: parsed });
      template += source.slice(at, end + 2);
    } else {
      blanks.push(parsed);
      template += clozeSentinel(parsed.index);
    }
    i = end + 2;
  }
  template += literal();

  return { template, blanks, errors };
}

/**
 * Index of the first unescaped `}}` at or after `from`, or -1.
 *
 * Exported because the rich editor tokenizes the very same hole
 * (`apps/web/src/markdown/tiptap.ts`): the grammar has ONE implementation, and
 * a second one in the editor is exactly how the preview and the grader drift.
 */
export function findClozeClosingBraces(s: string, from: number): number {
  for (let j = from; j < s.length; j++) {
    if (s[j] === "\\") {
      j += 1;
      continue;
    }
    if (s.startsWith("}}", j)) return j;
  }
  return -1;
}

/**
 * The holes of `source`, in order, as the grammar delimits them: `at` is the
 * offset of the `{{`, `end` that of its `}}`, -1 when unterminated (the
 * parse then reads on after the `{{`). The escaped `\{{` opens none. The
 * one walk of the grammar: `parseCloze` and the checks of a parameterized
 * template (`./clozeParameters.ts`) both read it.
 */
export function clozeHoles(source: string): { at: number; end: number }[] {
  const holes: { at: number; end: number }[] = [];
  let i = 0;
  while (i < source.length) {
    if (source.startsWith("\\{{", i)) {
      i += 3;
      continue;
    }
    if (!source.startsWith("{{", i)) {
      i += 1;
      continue;
    }
    const end = findClozeClosingBraces(source, i + 2);
    holes.push({ at: i, end });
    i = end === -1 ? i + 2 : end + 2;
  }
  return holes;
}

/**
 * Reads ONE hole at the head of `src`, for a markdown tokenizer that walks a
 * string left to right (marked, in the rich editor).
 *
 * `body` is `null` for the escaped opening `\{{`, which the grammar renders as
 * two literal braces; `undefined` comes back when `src` does not start on a
 * hole at all — an unterminated `{{` included, which `parseCloze` reports as
 * `cloze.unterminated` rather than swallowing the rest of the text.
 */
export function matchClozeHole(src: string): { raw: string; body: string | null } | undefined {
  if (src.startsWith("\\{{")) return { raw: "\\{{", body: null };
  if (!src.startsWith("{{")) return undefined;
  const end = findClozeClosingBraces(src, 2);
  if (end === -1) return undefined;
  return { raw: src.slice(0, end + 2), body: src.slice(2, end) };
}

/**
 * Reads ONE blank body — what sits between the braces — into a blank, or
 * returns an i18n key describing why it is invalid.
 *
 * Exported because the blank EDITOR of the rich text field fills its fields
 * from it (`BlankPopover` in `apps/web`): the popup reads a body with the very
 * function the grader reads it with, and writes it back with `formatBlank`
 * below, so a hole the teacher edited can never mean something else than what
 * the card showed.
 */
export function parseBlankBody(body: string, index = 0): ClozeBlank | string {
  const { weight, rest } = stripWeight(body);
  if (rest.trim() === "") return "cloze.empty_blank";
  const head: BlankHead = { index, weight };
  if (rest.startsWith("#")) return parseNumberBlank(rest, head);
  const regexMatch = REGEX_BLANK.exec(rest);
  if (regexMatch !== null) return parseRegexBlank(regexMatch[1]!, regexMatch[2]!, head);
  return parseChoiceBlank(splitAlternatives(rest), head);
}

/** What every blank carries whatever its kind: its position and its weight. */
interface BlankHead {
  index: number;
  weight: number;
}

/** `/pattern/flags`, the whole body. */
const REGEX_BLANK = /^\/([\s\S]*)\/([A-Za-z]*)$/;

/** Splits an optional `2*` weight prefix off a body; the weight is 1 without one. */
function stripWeight(body: string): { weight: number; rest: string } {
  const weightMatch = /^(\d+(?:\.\d+)?)\*/.exec(body);
  if (weightMatch === null) return { weight: 1, rest: body };
  return { weight: Number(weightMatch[1]), rest: body.slice(weightMatch[0].length) };
}

/** `#value` or `#value:tolerance`, the tolerance absolute or `%` relative; `,` is a decimal point. */
function parseNumberBlank(rest: string, head: BlankHead): ClozeBlank | string {
  const m = /^#(-?\d+(?:[.,]\d+)?)(?::(\d+(?:[.,]\d+)?)(%?))?$/.exec(rest.trim());
  if (m === null) return "cloze.invalid_number";
  const value = Number(m[1]!.replace(",", "."));
  const rawTolerance = m[2] === undefined ? 0 : Number(m[2].replace(",", "."));
  const relative = m[3] === "%";
  return {
    ...head,
    kind: "number",
    value,
    tolerance: relative ? rawTolerance / 100 : rawTolerance,
    mode: relative ? "rel" : "abs",
  };
}

/**
 * A regular expression, whatever its pattern and flags: whether RE2 accepts
 * them is a PUBLICATION matter (`patternProblem`, the type's
 * `publicationIssues`), never the parse's. The parse is also every read's —
 * the student's view, grading — and a version published under JavaScript's
 * engine must stay readable: its refused pattern keeps its blank, its
 * numbering and its sentinel (rendered literally, it would reach the
 * student), and simply never matches. Nor does a read compile anything.
 */
function parseRegexBlank(pattern: string, flags: string, head: BlankHead): ClozeBlank {
  return { ...head, kind: "regex", pattern, flags };
}

/**
 * The `|`-separated alternatives: a `select` as soon as one of them is marked
 * `=` (the correct options), a `text` of accepted answers otherwise.
 */
function parseChoiceBlank(alternatives: string[], head: BlankHead): ClozeBlank | string {
  if (alternatives.some((a) => a.startsWith("="))) return parseSelectBlank(alternatives, head);
  const answers = alternatives.map((a) => unescapeBlank(a).trim()).filter((a) => a !== "");
  if (answers.length === 0) return "cloze.empty_blank";
  return { ...head, kind: "text", answers };
}

/** A drop-down: every alternative is an option, and the `=` ones are correct. */
function parseSelectBlank(alternatives: string[], head: BlankHead): ClozeBlank | string {
  const options: string[] = [];
  const correct: number[] = [];
  for (const alternative of alternatives) {
    const isCorrect = alternative.startsWith("=");
    const label = unescapeBlank(isCorrect ? alternative.slice(1) : alternative).trim();
    if (label === "") return "cloze.empty_option";
    if (isCorrect) correct.push(options.length);
    options.push(label);
  }
  return { ...head, kind: "select", options, correct };
}

/** Splits on unescaped `|`. */
function splitAlternatives(s: string): string[] {
  const out: string[] = [];
  let current = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && i + 1 < s.length) {
      current += s[i]! + s[i + 1]!;
      i += 1;
      continue;
    }
    if (s[i] === "|") {
      out.push(current);
      current = "";
      continue;
    }
    current += s[i];
  }
  out.push(current);
  return out;
}

/**
 * A backslash before ASCII PUNCTUATION is that character, inside a blank.
 *
 * The four the grammar table names — `\|`, `\}`, `\*`, `\\` — are the ones a
 * teacher meets. The rule is wider than the table because `formatBlank` below
 * has to be TOTAL: an answer that happens to start with `#`, `/` or `=` would
 * otherwise turn the blank into a number, a regex or a dropdown the teacher
 * never asked for, and the popup would write a body the grader reads
 * differently. Word characters are left alone, so `\d` in a regex — which is
 * not unescaped anyway — and `C:\dir` in an answer keep their backslash.
 */
function unescapeBlank(s: string): string {
  return s.replace(/\\([!-\/:-@[-`{-~])/g, "$1");
}

/** The inverse, for `formatBlank`: what can never travel raw inside a blank. */
function escapeBlank(s: string): string {
  return s.replace(/([\\|}])/g, "\\$1");
}

/**
 * The inverse of `parseBlankBody`: the body a blank would be written as,
 * braces excluded.
 *
 * It is what the blank editor of the rich text field saves, which is why it is
 * here and not in `apps/web`: writing the grammar a second time next to the
 * popup is exactly how what a teacher fills in and what the grader reads would
 * drift. `cloze.test.ts` asserts the round trip on every kind.
 *
 * A regex pattern travels VERBATIM — escaping inside it would change the
 * expression, not protect it — so a pattern holding `}}` cannot be written as
 * a hole. The popup refuses that one by re-parsing what it is about to save.
 */
export function formatBlank(blank: ClozeBlank): string {
  const weight = blank.weight === 1 ? "" : `${blank.weight}*`;
  return weight + blankBody(blank);
}

function blankBody(blank: ClozeBlank): string {
  switch (blank.kind) {
    case "number": {
      if (blank.tolerance === 0) return `#${blank.value}`;
      if (blank.mode === "rel") {
        // The fraction is stored, the percent is written: 0.05 → `5%`, without
        // the 5.000000000000001 a bare multiplication leaves behind.
        return `#${blank.value}:${Number((blank.tolerance * 100).toFixed(6))}%`;
      }
      return `#${blank.value}:${blank.tolerance}`;
    }
    case "regex":
      return `/${blank.pattern}/${blank.flags}`;
    case "text":
      return blank.answers.map((a, i) => guardHead(escapeBlank(a), i === 0)).join("|");
    case "select":
      return blank.options
        .map((label, i) => {
          const escaped = escapeBlank(label);
          // A CORRECT option opens with the `=` the grammar reads as the mark,
          // so a label of its own starting with `=` simply doubles it: `==a`
          // strips one mark and unescapes to `=a`.
          if (blank.correct.includes(i)) return `=${guardHead(escaped, i === 0, true)}`;
          return guardHead(escaped, i === 0);
        })
        .join("|");
  }
}

/**
 * Protects the characters that only mean something at the HEAD of a body: the
 * `=` of a dropdown mark, and — on the first alternative alone, which is where
 * the parser looks — the `#` of a number, the `/` of a regex and the `*` of a
 * leading weight.
 */
function guardHead(s: string, first: boolean, afterMark = false): string {
  let out = s;
  if (out.startsWith("=")) out = `\\${out}`;
  if (!first) return out;
  if (!afterMark) {
    if (out.startsWith("#") || out.startsWith("/")) out = `\\${out}`;
    const weight = /^\d+(?:\.\d+)?\*/.exec(out);
    if (weight !== null) out = `${out.slice(0, weight[0].length - 1)}\\*${out.slice(weight[0].length)}`;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Student view
// ---------------------------------------------------------------------------

export type ClozeStudentBlank =
  | { index: number; weight: number; kind: "input"; numeric: boolean }
  | { index: number; weight: number; kind: "select"; options: { id: number; label: string }[] };

export interface ClozeStudent {
  template: string;
  blanks: ClozeStudentBlank[];
}

/**
 * The student-facing projection. `text`, `number` and `regex` all collapse to
 * `kind: "input"` — `numeric` only drives `inputmode="decimal"` — so a student
 * cannot tell a regex blank from a plain one and no pattern, tolerance or
 * answer ever leaves the server.
 *
 * A dropdown option's `id` is its displayed POSITION, never its canonical
 * index (ADR-097): the order the teacher typed the options in tends to be the
 * key's, so a canonical id would name the right option to anyone reading the
 * network tab.
 *
 * `shuffleOptions` must already be the AND of the evaluation switch and the
 * question's own `shuffleOptions` flag.
 */
export function clozeStudentTemplate(
  parse: ClozeParse,
  seed: number,
  itemId: string,
  shuffleOptions: boolean,
): ClozeStudent {
  const blanks = parse.blanks.map((blank): ClozeStudentBlank => {
    if (blank.kind !== "select") {
      return { index: blank.index, weight: blank.weight, kind: "input", numeric: blank.kind === "number" };
    }
    const options = selectOptionOrder(blank, seed, itemId, shuffleOptions).map((canonical, id) => ({
      id,
      label: blank.options[canonical] ?? "",
    }));
    return { index: blank.index, weight: blank.weight, kind: "select", options };
  });
  return { template: parse.template, blanks };
}

/**
 * The display order of one dropdown, as canonical option indices: position
 * `p` on the student's screen shows option `order[p]`. Recomputed from
 * `(seed, itemId, "options:<blank>")`, never stored (decision D19).
 */
export function selectOptionOrder(
  blank: { index: number; options: readonly string[] },
  seed: number,
  itemId: string,
  shuffleOptions: boolean,
): number[] {
  const canonical = blank.options.map((_, index) => index);
  return shuffleOptions ? shuffle(canonical, streamSeed(seed, itemId, `options:${blank.index}`)) : canonical;
}

// ---------------------------------------------------------------------------
// Labels presentation (ADR-138)
// ---------------------------------------------------------------------------

/**
 * At most this many label groups in a question shown as labels: each group
 * has a hue and a shape of its own, and the design system defines six.
 */
export const CLOZE_MAX_LABEL_GROUPS = 6;

/** One group of the tray: the dropdown blanks offering the same labels. */
export interface ClozeLabelGroup {
  /** The blanks of the group, by index, in the order of the text. */
  blanks: number[];
  /** The group's labels, in the order of its first blank's options, each once. */
  labels: string[];
}

/**
 * The label groups of a cloze shown as labels (ADR-138): dropdown blanks that
 * offer the same SET of labels, order ignored, form one group; the groups come
 * in order of first appearance. Derived, never declared — the teacher writes
 * ordinary dropdowns.
 *
 * Takes the editor's parsed blanks (`options` are strings) and the player's
 * served ones (`options` are `{ id, label }`), so both read the same groups;
 * every other kind of blank is ignored. A group's labels keep the order of its
 * first blank's options: on the player that is the order the student was
 * served, already shuffled when shuffling is on.
 */
export function clozeLabelGroups(blanks: readonly (ClozeBlank | ClozeStudentBlank)[]): ClozeLabelGroup[] {
  const groups = new Map<string, ClozeLabelGroup>();
  for (const blank of blanks) {
    if (blank.kind !== "select") continue;
    const labels = [
      ...new Set(blank.options.map((option: string | { label: string }) => (typeof option === "string" ? option : option.label))),
    ];
    // The set's key: its labels sorted, joined by a character no label holds.
    const key = [...labels].sort().join("\u0000");
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { blanks: [blank.index], labels });
    else group.blanks.push(blank.index);
  }
  return [...groups.values()];
}

// ---------------------------------------------------------------------------
// Grading
// ---------------------------------------------------------------------------

export interface ClozeBlankResult {
  index: number;
  weight: number;
  kind: ClozeBlank["kind"];
  ok: boolean;
  given: string | null;
  /**
   * The key for this blank. Teacher-facing: `clozeServer.studentDetails`
   * removes it from the breakdown a student receives unless the feedback
   * policy publishes the key (`showKey`), and the `results` module strips it
   * again on the way out.
   */
  expected: string;
  /**
   * The blank is right only because the teacher accepted this answer at
   * grading time (ADR-128): `ok` is then true, and the score counts it as
   * any right blank. Absent otherwise.
   */
  accepted?: true;
}

export interface ClozeGrade {
  perBlank: ClozeBlankResult[];
  earned: number;
  total: number;
  fraction: number;
}

/**
 * The answers accepted at grading time (ADR-128), blank by blank: the blank's
 * index to the identities ({@link clozeAnswerIdentity}) counted right there.
 */
export type ClozeAccepted = ReadonlyMap<number, ReadonlySet<string>>;

export function gradeCloze(
  parse: ClozeParse,
  blanks: readonly (string | null)[],
  caseSensitive: boolean,
  accepted: ClozeAccepted = new Map(),
): ClozeGrade {
  const perBlank = parse.blanks.map((blank): ClozeBlankResult => {
    const given = blanks[blank.index] ?? null;
    const result = {
      index: blank.index,
      weight: blank.weight,
      kind: blank.kind,
      ok: matchBlank(blank, given, caseSensitive),
      given,
      expected: describeBlank(blank),
    };
    if (result.ok) return result;
    const identity = clozeAnswerIdentity(blank, given, caseSensitive);
    return identity !== null && accepted.get(blank.index)?.has(identity) === true
      ? { ...result, ok: true, accepted: true }
      : result;
  });
  const total = perBlank.reduce((s, b) => s + b.weight, 0);
  const earned = perBlank.reduce((s, b) => (b.ok ? s + b.weight : s), 0);
  return { perBlank, earned, total, fraction: total > 0 ? earned / total : 0 };
}

export function matchBlank(blank: ClozeBlank, given: string | null, caseSensitive: boolean): boolean {
  if (given === null) return false;
  const trimmed = applyTextOptions(normalizeInput(given));
  if (trimmed === "") return false;
  switch (blank.kind) {
    case "text":
      return blank.answers.some((a) => matchExact(given, a, { caseSensitive }));
    case "number":
      return matchNumber(given, { value: blank.value, tolerance: blank.tolerance, toleranceMode: blank.mode });
    case "regex":
      return matchRegex(given, blank.pattern, blank.flags);
    case "select": {
      const id = Number(trimmed);
      return Number.isInteger(id) && blank.correct.includes(id);
    }
  }
}

// ---------------------------------------------------------------------------
// Acceptance at grading time (ADR-128)
// ---------------------------------------------------------------------------

/** The part an acceptance names for blank `index`: `b<index>`, as the paper's answer zones name it. */
export const clozePart = (index: number): string => `b${index}`;

/** The blank a part names, or null when it names none. */
export function clozePartIndex(part: string): number | null {
  const m = /^b(\d+)$/.exec(part);
  return m === null ? null : Number(m[1]);
}

/**
 * The identity of what a student gave in `blank` (ADR-128 §3): two answers
 * with the same identity are "the same answer", which an acceptance counts
 * right for everyone who gave it.
 *
 *   - a text blank: the text as the blank's own matching compares it
 *     ({@link exactKey}) — normalised, and folded unless the question is
 *     case-sensitive, where the case is kept;
 *   - a dropdown: the CANONICAL option index (D4, ADR-097), whatever order
 *     the student's dropdown was shuffled in;
 *   - a number or a regex blank: `null`, never accepted — a number has its
 *     tolerance and a pattern is already a rule.
 *
 * `null` too for an empty blank, or a dropdown value that names no option.
 */
export function clozeAnswerIdentity(blank: ClozeBlank, given: string | null, caseSensitive: boolean): string | null {
  if (given === null) return null;
  switch (blank.kind) {
    case "text": {
      const key = exactKey(given, { caseSensitive });
      return key === "" ? null : key;
    }
    case "select": {
      const value = given.trim();
      if (!/^\d+$/.test(value)) return null;
      const index = Number(value);
      return index < blank.options.length ? String(index) : null;
    }
    case "number":
    case "regex":
      return null;
  }
}

/**
 * What a teacher reads for the accepted `answer` of `blank` — a dropdown's
 * option label, a text blank's text — or `null` when `answer` is no identity
 * this blank can hold: a blank that cannot be accepted, an option the
 * question no longer has (a regrade onto another version drops it, ADR-128).
 */
export function clozeAcceptedLabel(blank: ClozeBlank, answer: string, caseSensitive: boolean): string | null {
  const identity = clozeAnswerIdentity(blank, answer, caseSensitive);
  if (identity !== answer) return null;
  return blank.kind === "select" ? (blank.options[Number(answer)] ?? null) : answer;
}

/**
 * What joins a blank's accepted alternatives in `describeBlank`: a reader
 * that lists them one by one (the grading table) splits on it.
 */
export const BLANK_ALTERNATIVES_SEPARATOR = " | ";

/** Human rendering of the key, for the teacher panel and the revealed solution. */
export function describeBlank(blank: ClozeBlank): string {
  switch (blank.kind) {
    case "text":
      return blank.answers.join(BLANK_ALTERNATIVES_SEPARATOR);
    case "select":
      return blank.correct.map((i) => blank.options[i] ?? "").join(BLANK_ALTERNATIVES_SEPARATOR);
    case "number":
      if (blank.tolerance === 0) return String(blank.value);
      return blank.mode === "rel"
        ? `${blank.value} ± ${blank.tolerance * 100} %`
        : `${blank.value} ± ${blank.tolerance}`;
    case "regex":
      return `/${blank.pattern}/${blank.flags}`;
  }
}
