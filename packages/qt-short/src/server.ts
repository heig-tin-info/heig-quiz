/**
 * `@quiz/qt-short/server` — the server half of the `short` type (PLAN-MVP §2.2).
 *
 * No React in this import graph: the API and the grading worker load it.
 */
import { versionedMigrate, tallyKeys, type ParameterSample, type PublicationIssue, type QuestionTypeServer } from "@quiz/core/server";
import { formatStep } from "@quiz/domain";
import { CONFIG_TOO_COMPLEX_KEY, configPatternProblems, PATTERN_PROBLEM_KEY } from "@quiz/domain/regex";
import { describeMatcher } from "@quiz/domain/short";
import { toCanonical } from "./canonical.js";
import { shortAnswerDoc, shortAnswerZone, shortSolutionDoc, shortStatementDoc, shortStudentAnswerDoc } from "./document.js";
import { shortGenerator } from "./generate.js";
import { gradeShort } from "./grade.js";
import {
  defaultShortConstraints,
  defaultShortPrefilters,
  emptyShortDraft,
  SHORT_CONFIG_VERSION,
  ShortAnswerSchema,
  ShortConfigSchema,
  ShortKeylessConfigSchema,
  ShortDetailsSchema,
  ShortSolutionSchema,
  ShortStudentSchema,
  type ShortAnswer,
  type ShortConfig,
  type ShortDetails,
  type ShortSolution,
  type ShortStudent,
} from "./schema.js";
import { isReference, isShortAnswered, NUMERIC_TEXT, SHORT_BARE_REFERENCE } from "./schema.js";

/** A matcher field's number in one draw: a literal, or a variable it names; null otherwise. */
function numberIn(field: unknown, values: Readonly<Record<string, number | string>>): number | null {
  if (typeof field === "number") return field;
  if (typeof field !== "string") return null;
  if (NUMERIC_TEXT.test(field)) return Number(field);
  const name = SHORT_BARE_REFERENCE.exec(field)?.[1];
  const value = name === undefined ? undefined : values[name];
  return typeof value === "number" ? value : null;
}

/**
 * ADR-056 §6: a `number` matcher whose key names ONE variable (`[[t]]`) is
 * refused when, in some gated draw, its tolerance is below half the step of
 * that variable's format at the drawn value — the student who computes the
 * exact answer would be marked wrong against the rounded key. An absolute
 * tolerance is compared with half the step; a relative one is turned into
 * the absolute margin it gives at the drawn key. A key that is an
 * expression (`[[2*t]]`, written with up to six significant figures), a
 * variable without a format, and a tolerance that is an expression are not
 * checked.
 */
export function toleranceIssues(
  template: unknown,
  sample: ParameterSample,
): PublicationIssue[] {
  const matchers = (template as { matchers?: unknown } | null)?.matchers;
  if (!Array.isArray(matchers)) return [];
  return matchers.flatMap((matcher: unknown, index) => {
    const m = matcher as { kind?: unknown; value?: unknown; tolerance?: unknown; toleranceMode?: unknown } | null;
    if (m === null || typeof m !== "object" || m.kind !== "number" || typeof m.value !== "string") return [];
    const name = SHORT_BARE_REFERENCE.exec(m.value)?.[1];
    const format = name === undefined ? undefined : sample.formats[name];
    if (name === undefined || format === undefined || format === "") return [];
    const short = sample.values.some((values) => {
      const key = values[name];
      const tolerance = numberIn(m.tolerance ?? 0, values);
      if (typeof key !== "number" || tolerance === null) return false;
      const step = formatStep(format, key);
      if (step === null) return false;
      const margin = m.toleranceMode === "rel" ? Math.abs(key) * tolerance : tolerance;
      // A hair of slack: 0.005 typed for `.2` is exactly half the step.
      return margin < (step / 2) * (1 - 1e-9);
    });
    return short ? [{ path: ["matchers", index, "tolerance"], message: "short.tolerance_below_format" }] : [];
  });
}

/** A matcher's share of the item when it is not all of it (` (50 %)`), as the math key prints it. */
const worth = (points: number): string => (points >= 1 ? "" : ` (${Math.round(points * 100)} %)`);

/**
 * The key as a teacher reads it: one line per matcher, in evaluation order —
 * the `#n` a review names — with its share of the item when it is not all
 * of it, so a rule worth nothing (a known wrong answer) never reads as an
 * accepted one.
 */
export function expectedAnswers(config: ShortConfig): string[] {
  return config.matchers.map((matcher) => describeMatcher(matcher) + worth(matcher.points));
}

/**
 * The key as a student reads it: the answers that earn something, as the
 * matchers describe them, without their share (a poll's reveal compares
 * what was typed with these very lines). A matcher worth 0 is a known wrong
 * answer, not an accepted one; an `llm` matcher's rubric is the teacher's
 * (ADR-037).
 */
export function acceptedAnswers(config: ShortConfig): string[] {
  return config.matchers.filter((matcher) => matcher.kind !== "llm" && matcher.points > 0).map(describeMatcher);
}

/** The v1 shape, as it was stored: the text options lived on every matcher. */
interface ShortConfigV1 {
  prompt?: unknown;
  kind?: unknown;
  placeholder?: unknown;
  matchers?: unknown;
}

interface ExactV1 {
  kind: "exact";
  value?: unknown;
  caseSensitive?: unknown;
  trim?: unknown;
  collapseSpaces?: unknown;
  points?: unknown;
}

const isExactV1 = (m: unknown): m is ExactV1 =>
  typeof m === "object" && m !== null && (m as { kind?: unknown }).kind === "exact";

/**
 * v1 -> v2 (decision D16: the result is handed to `loadConfig`, which parses;
 * a draft that was invalid in v1 stays invalid in v2, it does not throw here).
 *
 * The two question-level prefilters are read off the FIRST exact matcher,
 * which is the only one a teacher ever configured in practice — the editor
 * showed the same "Case sensitive" box on every row and they all carried the
 * same answer. `collapseSpaces` has no v2 home: collapsing runs of whitespace
 * became unconditional, which is what its `true` default already meant.
 */
export function migrateShortV1(raw: unknown): ShortConfig {
  const v1 = (typeof raw === "object" && raw !== null ? raw : {}) as ShortConfigV1;
  const matchers = Array.isArray(v1.matchers) ? (v1.matchers as unknown[]) : [];
  const firstExact = matchers.find(isExactV1);

  const next: Record<string, unknown> = {
    ...(v1 as Record<string, unknown>),
    configVersion: SHORT_CONFIG_VERSION,
    constraints: defaultShortConstraints(),
    prefilters: {
      trim: typeof firstExact?.trim === "boolean" ? firstExact.trim : true,
      lowercase: typeof firstExact?.caseSensitive === "boolean" ? !firstExact.caseSensitive : true,
    },
    matchers: matchers.map((matcher) => {
      if (!isExactV1(matcher)) return matcher;
      const { caseSensitive: _c, trim: _t, collapseSpaces: _s, ...rest } = matcher;
      return rest;
    }),
  };
  return next as unknown as ShortConfig;
}

/** A config of an earlier shape that the current one holds unchanged, stamped current. */
function stamped(config: unknown): ShortConfig {
  if (config === null || typeof config !== "object" || Array.isArray(config)) return config as ShortConfig;
  return { ...(config as object), configVersion: SHORT_CONFIG_VERSION } as ShortConfig;
}

/**
 * The regex matchers RE2 refuses (ADR-099): first all of them together
 * against the build budget of one question, read on the text, then each.
 */
function regexIssues(config: ShortConfig): PublicationIssue[] {
  const regexes = config.matchers.flatMap((matcher, index) => (matcher.kind === "regex" ? [{ ...matcher, index }] : []));
  const problems = configPatternProblems(regexes);
  if (problems === "too_costly") return [{ path: ["matchers"], message: CONFIG_TOO_COMPLEX_KEY }];
  return regexes.flatMap((matcher, i) => {
    const problem = problems[i];
    return problem ? [{ path: ["matchers", matcher.index, "pattern"], message: PATTERN_PROBLEM_KEY[problem] }] : [];
  });
}

export const shortServer: QuestionTypeServer<
  ShortConfig,
  ShortAnswer,
  ShortStudent,
  ShortSolution,
  ShortDetails
> = {
  id: "short",
  configVersion: SHORT_CONFIG_VERSION,

  configSchema: ShortConfigSchema,
  keylessConfigSchema: ShortKeylessConfigSchema,
  answerSchema: ShortAnswerSchema,
  isAnswered: isShortAnswered,
  studentSchema: ShortStudentSchema,
  solutionSchema: ShortSolutionSchema,
  detailsSchema: ShortDetailsSchema,

  emptyDraft: emptyShortDraft,

  /**
   * Same version: identity, even for an invalid draft (D16). v1: see above.
   * v2 -> v3 changes nothing but the stamp: v3 only widens what a `number`
   * matcher accepts (ADR-056 §4).
   */
  migrate: versionedMigrate("short", SHORT_CONFIG_VERSION, { 1: migrateShortV1, 2: stamped }),

  defaultPoints: () => 1,

  /** Nothing to shuffle: one prompt, one field. */
  shuffleable: () => false,

  /**
   * THE single exit toward a student (invariant 4): the whole `matchers` array
   * is dropped. A student never learns that a blank is graded by a regex, what
   * tolerance a number carries, or how many alternatives are accepted.
   */
  toStudent(config): ShortStudent {
    const student: ShortStudent = {
      prompt: config.prompt,
      kind: config.kind,
      // What the FIELD accepts, never what it expects: a length, a range or a
      // window of dates says nothing about the answer, and the player needs
      // them to enforce the same thing the teacher typed.
      constraints: { ...config.constraints },
    };
    if (config.placeholder !== undefined) student.placeholder = config.placeholder;
    return student;
  },

  toSolution: (config) => ({ expected: expectedAnswers(config) }),

  /**
   * A student's key — the feedback page, a poll's reveal — lists the answers
   * that earn something ({@link acceptedAnswers}): never an `llm` matcher,
   * which reads as its rubric and a rubric is the teacher's whatever the
   * feedback policy (ADR-037), and never a matcher worth 0, which marks a
   * known wrong answer. An empty list stays a list, as `toSolution` gives it
   * for a keyless poll.
   */
  studentSolution: (_solution, config): ShortSolution => ({ expected: acceptedAnswers(config) }),

  /**
   * Phase 2 is not here: an `llm` matcher round-trips through a draft and an
   * import, but a question holding one is refused at publication, one issue
   * per matcher so the editor points at it (`matchShort` never matches it).
   * A regex RE2 refuses is refused here too, and only here (ADR-099): an
   * old version holding one stays readable, the matcher never matching.
   */
  publicationIssues: (config) => [
    ...config.matchers.flatMap((matcher, index): PublicationIssue[] => {
      if (matcher.kind === "llm") return [{ path: ["matchers", index], message: "short.llm_not_available" }];
      if (matcher.kind !== "number") return [];
      // A `[[…]]` left in a key: only a question without variables gets here
      // with one (a parameterized one is checked on its instances), and
      // there nothing will ever replace it (ADR-056 §4).
      return (["value", "tolerance"] as const).flatMap((field) =>
        isReference(matcher[field]) ? [{ path: ["matchers", index, field], message: "short.unresolved_reference" }] : [],
      );
    }),
    ...regexIssues(config),
  ],

  /**
   * ADR-056 §10: a parameterized question's key is a NUMBER. A computed
   * text key (`[[…]]` in an `exact`, `regex`, `date` or `time` value) is
   * refused: string equality cannot hold for a number computed, then
   * formatted.
   */
  parameterIssues(template) {
    const matchers = (template as { matchers?: unknown } | null)?.matchers;
    if (!Array.isArray(matchers)) return [];
    return matchers.flatMap((matcher: unknown, index) => {
      const m = matcher as { kind?: unknown; value?: unknown; pattern?: unknown } | null;
      if (m === null || typeof m !== "object" || m.kind === "number") return [];
      const text = [m.value, m.pattern].filter((t): t is string => typeof t === "string");
      return text.some((t) => t.includes("[[")) ? [{ path: ["matchers", index], message: "short.computed_text_key" }] : [];
    });
  },

  sampleIssues: toleranceIssues,

  hasKey: (config) => config.matchers.length > 0,

  /**
   * `matchedIndex` and `matchedKind` describe WHICH matcher accepted the
   * answer — the rank of an alternative in the key and its nature (`regex`,
   * `numeric`, …). Both go when the key is not published; the normalised
   * text (the student's own) and the fraction stay, which is what the review
   * needs to show the verdict.
   */
  studentDetails(details: ShortDetails, policy): unknown {
    if (policy.showKey) return details;
    const { matchedIndex: _index, matchedKind: _kind, ...rest } = details;
    return rest;
  },

  grade: (config, answer, ctx) => gradeShort(config, answer, ctx.itemPoints),

  /**
   * The live grid (F-DASH-02): what the student typed, whitespace collapsed.
   *
   * A short answer IS one line, so there is nothing to summarise — only to
   * keep on one line. The caller truncates; a newline pasted into the field
   * would otherwise break the row.
   */
  summarizeAnswer: (_config, answer) => answer.text.replace(/\s+/g, " ").trim(),

  /**
   * By the text the student typed, trimmed. A bare string is counted too: it
   * is how a free-text answer was stored before `{ text }`.
   */
  aggregate({ answers }) {
    const keys: string[] = [];
    for (const payload of answers) {
      if (typeof payload === "string") keys.push(payload.trim());
      else if (payload && typeof payload === "object" && "text" in payload) {
        keys.push(String((payload as { text: unknown }).text ?? "").trim());
      }
    }
    return { distribution: tallyKeys(keys) };
  },

  /** The export factory (ADR-121 §2, ADR-125): the statement, the key, an answer, the paper zone. */
  statementDoc: shortStatementDoc,
  solutionDoc: shortSolutionDoc,
  answerDoc: shortAnswerDoc,
  studentAnswerDoc: shortStudentAnswerDoc,
  answerZone: shortAnswerZone,

  /**
   * The search index is teacher-facing (`question_versions.search`), so the
   * expected answers belong in it: a teacher looks for "stdio.h", not for the
   * sentence around it.
   */
  searchText: (config) => [config.prompt, ...config.matchers.map(describeMatcher)].join("\n"),

  toCanonical,

  generator: shortGenerator,
};
