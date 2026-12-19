/**
 * `@quiz/qt-cloze/server` — the server half of the `cloze` type (PLAN-MVP §2.3).
 *
 * No React in this import graph: the API and the grading worker load it.
 */
import {
  versionedMigrate,
  tallyKeys,
  type ParameterText,
  type PublicationIssue,
  type QuestionTypeServer,
  type StudentView,
  type TallyEntry,
} from "@quiz/core/server";
import {
  CLOZE_MAX_LABEL_GROUPS,
  clozeAcceptedLabel,
  clozeAnswerIdentity,
  clozeLabelGroups,
  clozePart,
  clozePartIndex,
  clozeStudentTemplate,
  describeBlank,
  matchBlank,
  parseCloze,
  selectOptionOrder,
  type ClozeBlank,
} from "@quiz/domain/cloze";
import { clozeTableRowTooWide } from "@quiz/domain/clozeBlocks";
import { breaksClozeTemplate, clozeShape, clozeTemplateShape } from "@quiz/domain/clozeParameters";
import { CONFIG_TOO_COMPLEX_KEY, configPatternProblems, PATTERN_PROBLEM_KEY } from "@quiz/domain/regex";
import { toCanonical } from "./canonical.js";
import { clozeAnswerDoc, clozeAnswerZone, clozeSolutionDoc, clozeStatementDoc, clozeStudentAnswerDoc } from "./document.js";
import { gradeClozeAnswer } from "./grade.js";
import {
  CLOZE_CONFIG_VERSION,
  CLOZE_MAX_BLANKS,
  ClozeAnswerSchema,
  ClozeConfigSchema,
  ClozeDetailsSchema,
  ClozeSolutionSchema,
  ClozeStudentSchema,
  emptyClozeDraft,
  isLabels,
  type ClozeAnswer,
  type ClozeConfig,
  type ClozeDetails,
  type ClozeSolution,
  type ClozeStudent,
} from "./schema.js";
import { isClozeAnswered } from "./schema.js";

/** Does this text hold at least one dropdown, the only shuffleable thing here? */
export function hasSelectBlank(config: ClozeConfig): boolean {
  return parseCloze(config.text).blanks.some((blank) => blank.kind === "select");
}

/**
 * What the labels presentation needs of a text (ADR-138): a dropdown to make
 * labels of, labels a tray can tell apart inside a blank (a drop looks its
 * label up by text), and no more groups than there are hues and shapes.
 */
function labelIssues(blanks: readonly ClozeBlank[]): PublicationIssue[] {
  const issue = (message: string): PublicationIssue => ({ path: ["text"], message });
  const issues: PublicationIssue[] = [];
  if (!blanks.some((blank) => blank.kind === "select")) issues.push(issue("cloze.labels_no_dropdown"));
  if (blanks.some((blank) => blank.kind === "select" && new Set(blank.options).size < blank.options.length)) {
    issues.push(issue("cloze.labels_duplicate_option"));
  }
  if (clozeLabelGroups(blanks).length > CLOZE_MAX_LABEL_GROUPS) issues.push(issue("cloze.labels_too_many_groups"));
  return issues;
}

/** Whether `view` shuffles this config's dropdowns: the view's switch AND the question's own. */
const shufflesOptions = (config: ClozeConfig, view: StudentView): boolean => view.shuffle && config.shuffleOptions;

/** A dropdown's value: a non-negative decimal integer, nothing else. */
const OPTION_VALUE = /^\d+$/;

/**
 * ADR-097: each dropdown's value of `blanks` passed through `map`, given that
 * dropdown's display order in `view` (position `p` shows option `order[p]`).
 * A typed blank and an empty dropdown travel untouched; `undefined` marks a
 * value that names no option — not a decimal integer, or out of range.
 */
function mapDropdowns(
  config: ClozeConfig,
  view: StudentView,
  blanks: readonly (string | null)[],
  map: (order: readonly number[], value: number) => number | undefined,
): (string | null | undefined)[] {
  const parse = parseCloze(config.text);
  const shuffles = shufflesOptions(config, view);
  return blanks.map((given, index) => {
    const blank = parse.blanks[index];
    if (blank?.kind !== "select" || given === null || given.trim() === "") return given;
    const value = given.trim();
    if (!OPTION_VALUE.test(value)) return undefined;
    const mapped = map(selectOptionOrder(blank, view.seed, view.itemId, shuffles), Number(value));
    return mapped === undefined || mapped < 0 ? undefined : String(mapped);
  });
}

/** The config path of the cloze text, the only string whose `[[…]]` the grammar reads. */
const isTextPath = (path: readonly (string | number)[]) => path.length === 1 && path[0] === "text";

export const clozeServer: QuestionTypeServer<
  ClozeConfig,
  ClozeAnswer,
  ClozeStudent,
  ClozeSolution,
  ClozeDetails
> = {
  id: "cloze",
  configVersion: CLOZE_CONFIG_VERSION,

  configSchema: ClozeConfigSchema,
  answerSchema: ClozeAnswerSchema,
  isAnswered: isClozeAnswered,
  studentSchema: ClozeStudentSchema,
  solutionSchema: ClozeSolutionSchema,
  detailsSchema: ClozeDetailsSchema,

  emptyDraft: emptyClozeDraft,

  /**
   * Same version: identity, even for an invalid draft (D16). v1 → v2 is the
   * identity plus the version stamp — the two shapes are the same (schema.ts
   * says why the number moved anyway).
   */
  migrate: versionedMigrate("cloze", CLOZE_CONFIG_VERSION, {
    1: (config) => {
      const v1 = (typeof config === "object" && config !== null ? config : {}) as Record<string, unknown>;
      return { ...v1, configVersion: CLOZE_CONFIG_VERSION } as unknown as ClozeConfig;
    },
  }),

  /** One point per blank is the least surprising default for a teacher. */
  defaultPoints: (config) => Math.max(1, parseCloze(config.text).blanks.length),

  /** Only the dropdowns can be shuffled; a text field has no order. */
  shuffleable: (config) => config.shuffleOptions && hasSelectBlank(config),

  /**
   * THE single exit toward a student (invariant 4). The template carries
   * sentinels instead of blanks, and every `text`, `number` and `regex` blank
   * collapses to an opaque input: no answer, no pattern, no tolerance.
   */
  toStudent(config, view): ClozeStudent {
    const student = clozeStudentTemplate(parseCloze(config.text), view.seed, view.itemId, shufflesOptions(config, view));
    // ADR-138: the labels presentation adds this one word and nothing else.
    return isLabels(config) ? { ...student, presentation: "labels" } : student;
  },

  /**
   * ADR-097: a dropdown's value is the option's displayed POSITION on the
   * wire and its canonical index in storage (D4); a typed blank is the same
   * in both. A position the view does not have refuses the answer.
   */
  fromStudentAnswer(config, view, answer) {
    const blanks = mapDropdowns(config, view, answer.blanks, (order, position) => order[position]);
    return blanks.includes(undefined) ? null : { blanks: blanks as (string | null)[] };
  },

  /** A stored value that names no option comes back empty: it must not be read as a position. */
  toStudentAnswer: (config, view, answer) => ({
    blanks: mapDropdowns(config, view, answer.blanks, (order, canonical) => order.indexOf(canonical)).map(
      (given) => given ?? null,
    ),
  }),

  toSolution: (config) => ({
    blanks: parseCloze(config.text).blanks.map((blank) => ({
      index: blank.index,
      expected: describeBlank(blank),
    })),
  }),

  /**
   * `perBlank[].expected` is the key, blank by blank. The verdict, the weight
   * and what the student typed stay: they are the feedback — and so does
   * `accepted` (ADR-128), which only qualifies the verdict it sits beside
   * ("right, accepted at grading") and names no answer of the key. The expected
   * value only travels when the teacher publishes the key, and so does
   * `given`: a dropdown's is its canonical option index (D4), which would
   * name options by the teacher's order (ADR-097). The review reads what the
   * student wrote in the answer itself, in the coordinates of their view.
   */
  studentDetails(details: ClozeDetails, policy): unknown {
    if (policy.showKey) return details;
    return {
      ...details,
      perBlank: details.perBlank.map(({ expected: _expected, given: _given, ...rest }) => rest),
    };
  },

  grade: (config, answer, ctx) => gradeClozeAnswer(config, answer, ctx.itemPoints, ctx.accepted),

  /**
   * ADR-128: a text blank or a dropdown can be accepted, never a number nor
   * a regex. A text blank's identity is its text as the blank's matching
   * compares it; a dropdown's, the canonical option (`clozeAnswerIdentity`).
   */
  acceptance: {
    given(config, answer) {
      return parseCloze(config.text).blanks.flatMap((blank) => {
        const given = answer.blanks[blank.index] ?? null;
        const identity = clozeAnswerIdentity(blank, given, config.caseSensitive);
        if (identity === null) return [];
        return [{ part: clozePart(blank.index), answer: identity, right: matchBlank(blank, given, config.caseSensitive) }];
      });
    },
    label(config, part, answer) {
      const index = clozePartIndex(part);
      const blank = index === null ? undefined : parseCloze(config.text).blanks[index];
      return blank === undefined ? null : clozeAcceptedLabel(blank, answer, config.caseSensitive);
    },
  },

  /**
   * The regex blanks RE2 refuses (ADR-099): first all of them together
   * against the build budget of one question, read on the text, then one
   * issue per blank. Here and not in the schema: the schema is every read's,
   * and a version published under JavaScript's engine stays readable, that
   * blank never matching. The schema has already refused a text past
   * {@link CLOZE_MAX_BLANKS}; the slice keeps the work bounded whoever calls.
   * Then a table row wider than its header (`clozeTableRowTooWide`, read on
   * the sentinel template), and what the labels presentation needs.
   */
  publicationIssues(config) {
    const parse = parseCloze(config.text);
    const blanks = parse.blanks.slice(0, CLOZE_MAX_BLANKS);
    const regexes = blanks.flatMap((blank) => (blank.kind === "regex" ? [blank] : []));
    const problems = configPatternProblems(regexes);
    const rest: PublicationIssue[] = [
      // A publication check, not a schema rule: a version already published with such a row stays playable.
      ...(clozeTableRowTooWide(parse.template) ? [{ path: ["text"], message: "cloze.table_row_too_wide" }] : []),
      ...(isLabels(config) ? labelIssues(blanks) : []),
    ];
    if (problems === "too_costly") return [{ path: ["text"], message: CONFIG_TOO_COMPLEX_KEY }, ...rest];
    return [
      ...problems.flatMap((problem) => (problem ? [{ path: ["text"], message: PATTERN_PROBLEM_KEY[problem] }] : [])),
      ...rest,
    ];
  },

  /**
   * ADR-056 §10, as for `short`: a parameterized question's key is a number.
   * A `[[…]]` inside a regex blank would make every student's instance a
   * pattern of its own — one more build per student, and a text compared
   * with a formatted number. The number blank (`{{#[[x]]}}`) is the way.
   *
   * Shown as labels (ADR-138), a dropdown option holds no `[[…]]` either: a
   * label is looked up by its text, and two options could render alike on
   * some draws.
   *
   * Nor may a text a `[[…]]` writes change the blanks on some draw (#1174,
   * `breaksClozeTemplate`), past every check of the template's own blanks.
   * One issue per row or field that holds such a text.
   */
  parameterIssues(template, texts) {
    const text = (template as { text?: unknown } | null)?.text;
    if (typeof text !== "string") return [];
    const blanks = parseCloze(text).blanks;
    const issues: PublicationIssue[] = [];
    if (blanks.some((blank) => blank.kind === "regex" && blank.pattern.includes("[["))) {
      issues.push({ path: ["text"], message: "cloze.computed_regex_key" });
    }
    if (isLabels(template) && blanks.some((blank) => blank.kind === "select" && blank.options.some((option) => option.includes("[[")))) {
      issues.push({ path: ["text"], message: "cloze.computed_label" });
    }
    const breaks = breaksClozeTemplate(text);
    const inText = (sites: ParameterText["sites"]) => sites.flatMap((site) => (isTextPath(site.path) ? [site.offset] : []));
    const broken = new Map(texts.filter((t) => breaks(t.text, inText(t.sites))).map((t) => [JSON.stringify(t.path), t.path]));
    for (const path of broken.values()) issues.push({ path, message: "cloze.computed_blank" });
    return issues;
  },

  /**
   * The draw-time guard of #1174: an instance keeps its template's blanks,
   * by kind and in order (each `[[…]]` of the template read as a neutral
   * value). Whatever the static check above cannot see — a lone brace
   * completing one of the text — fails here, and the draw falls back.
   */
  instanceIssues(template, instance) {
    const text = (template as { text?: unknown } | null)?.text;
    const drawn = (instance as { text?: unknown } | null)?.text;
    if (typeof text !== "string" || typeof drawn !== "string") return [];
    return clozeTemplateShape(text) === clozeShape(drawn) ? [] : [{ path: ["text"], message: "cloze.computed_blank" }];
  },

  /**
   * The live grid (F-DASH-02): the blanks in order, joined by " · ".
   *
   * A dropdown stores the CANONICAL option index as a decimal string
   * (decision D4), which would read as "2 · 0 · 1" in the teacher's column —
   * three numbers that mean nothing. So a `select` blank is resolved back to
   * its label here. An untouched blank is an em dash, because the POSITION of
   * what is missing is half of what the teacher is reading.
   */
  summarizeAnswer(config, answer) {
    const blanks = parseCloze(config.text).blanks;
    return answer.blanks
      .map((value, index) => {
        if (value === null || value.trim() === "") return "—";
        const blank = blanks[index];
        if (blank?.kind === "select") {
          const option = blank.options[Number(value)];
          if (option !== undefined) return option;
        }
        return value.trim();
      })
      .join(" · ");
  },

  /**
   * Per blank, by the text the student typed (`"1: Galilee"`), which is what
   * makes "everybody wrote the same wrong word" visible. Each blank is judged
   * alone, by the verdict its grading recorded for it.
   */
  aggregate({ answers, details }) {
    const keys: Omit<TallyEntry, "count">[] = [];
    for (const [row, payload] of answers.entries()) {
      if (!payload || typeof payload !== "object" || !("blanks" in payload)) continue;
      const blanks = (payload as { blanks: unknown }).blanks;
      if (!Array.isArray(blanks)) continue;
      const verdicts = ClozeDetailsSchema.shape.perBlank.safeParse(
        (details[row] as ClozeDetails | null | undefined)?.perBlank,
      ).data;
      for (const [index, value] of blanks.entries()) {
        const label = String(value ?? "");
        const ok = verdicts?.find((blank) => blank.index === index)?.ok;
        keys.push({ key: `${index}: ${label}`, label, part: index, ...(ok === undefined ? {} : { correct: ok }) });
      }
    }
    return { distribution: tallyKeys(keys) };
  },

  /** The export factory (ADR-121 §2, ADR-125): the statement, the key, an answer, the paper zones. */
  statementDoc: clozeStatementDoc,
  solutionDoc: clozeSolutionDoc,
  answerDoc: clozeAnswerDoc,
  studentAnswerDoc: clozeStudentAnswerDoc,
  answerZone: clozeAnswerZone,

  /** The authoring text, blanks included: every answer a cloze holds is in it. */
  searchText: (config) => config.text,

  toCanonical,

  // ADR-080 P3: the text, whose `{{…}}` blanks (the key) the assistant keeps verbatim.
  assistText: { fields: [{ path: "text", label: "statement" }] },
};
