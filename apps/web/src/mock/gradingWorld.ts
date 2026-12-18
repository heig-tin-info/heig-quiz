import {
  evaluationFigures,
  clozePart,
  itemPoints,
  negativeMarkingOn,
  parseCloze,
  round2,
  scaleCriteria,
  rulesForAttempt,
  validatedBreakdown,
  type AcceptanceRule,
  type DeclaredCriterion,
} from "@quiz/domain";
import { AI_KEY, aiOf, BREAKDOWN_KEY, JUSTIFICATION_KEY } from "@quiz/contracts";
import type { ContestationProposalView, GradingConfidence, GradingSource, GradingState } from "@quiz/contracts";
import type { AnyQuestionTypeServer } from "@quiz/core/server";
import { blocksServer } from "@quiz/qt-blocks/server";
import { categorizeServer } from "@quiz/qt-categorize/server";
import { clozeServer } from "@quiz/qt-cloze/server";
import { mcqServer } from "@quiz/qt-mcq/server";
import { richServer } from "@quiz/qt-rich/server";
import { shortServer } from "@quiz/qt-short/server";
import type { CircuitStudent } from "@quiz/qt-circuit/client";
import { H, MockError, iso, pick, rand, refuse } from "./runtime";
import {
  type MockEvaluation,
  RICH_LONG_ANSWER,
  RICH_SHORT_ANSWER,
  evaluationOr404,
  evaluations,
  itemQuestion,
} from "./evaluation";
import { IMAGE_REFERENCE, IMAGE_STUDENT_ATTEMPT, codeimageTryDetails, studentAttemptPixels } from "./codeimage";
import {
  BLOCKS_ANSWER,
  CATEGORIZE_BIG_MISS,
  CATEGORIZE_BIG_RIGHT,
  LOGIC_ANSWER,
  LOGIC_PARTIAL_ANSWER,
  BLOCKS_STRAIGHT_ANSWER,
  CATEGORIZE_ANSWER,
  type CircuitStimulusLike,
  DIAGRAM_ANSWER,
  type CodeCaseLike,
  EMPTY_SCHEMATIC,
  type MockQuestion,
  type MockSchematic,
  RC_REFERENCE,
  RC_STUDENT,
  mockCircuitDetails,
  fillText,
  fillVariables,
  frozenConfig,
  questions,
  studentView,
  tryAnswer,
  NO_RUNNER,
} from "./pool";
import { STUDENT_ATTEMPT, STUDENT_PAST_ATTEMPT } from "./student";

// --- 5. Grading, results and the student's feedback (WP10) ----------------
//
// The second half of an evaluation's life, layered on top of section 3 rather
// than beside it: a GRADING WORLD is derived from one evaluation of that
// section — its items, its dashboard rows — and holds what the first half has
// no use for, the answers handed in and the chain of gradings on each cell.
//
// Two of them, so both halves of the story are reachable: the `closed`
// evaluation is still being graded (proposals waiting, a few cells the runner
// never settled), and the `released` one is published and fully validated.
// Because the ids are the evaluation's own, `/evaluations/<id>/grading` opened
// from the classroom list is the same screen as the one the panel links to.
//
// The gradings are generated from a per-student ability so the histogram and
// the per-question success rates look like a real class rather than a uniform
// cloud, and the answers go through the SAME `tryAnswer` the try panel uses,
// so what the panel renders is what the type would really have produced.
//
// Scene flags: `empty` leaves the two evaluations with no item and no attempt
// at all (the empty queue and the empty results table), `many` grows the
// class with the classroom's roster.

export type MockEvalItem = MockEvaluation["items"][number];

export interface MockAttempt {
  id: string;
  userId: string;
  displayName: string;
  /** A teacher's own test walk (ADR-018). */
  staff: boolean;
  lastName: string;
  firstName: string;
  email: string;
  state: "submitted" | "expired";
  durationS: number;
  ability: number;
}

export interface MockGrading {
  id: string;
  answerId: string | null;
  attemptId: string;
  itemId: string;
  points: number;
  maxPoints: number;
  source: GradingSource;
  state: GradingState;
  details: unknown;
  confidence: GradingConfidence | null;
  comment: string | null;
  gradedBy: string | null;
  gradedAt: string;
  supersedesId: string | null;
  regradeNote: string | null;
}

export interface MockGradingWorld {
  /** The evaluation of section 3 this is the second half of. */
  evaluation: MockEvaluation;
  items: MockEvalItem[];
  attempts: MockAttempt[];
  /** `attemptId:itemId` -> what the student handed in (absent when blank). */
  answers: Map<string, unknown>;
  /** `attemptId:itemId` -> the chain, oldest first, at most one standing. */
  gradings: Map<string, MockGrading[]>;
  /** Item id -> the answers accepted at grading time (ADR-128). */
  acceptances: Map<string, AcceptanceRule[]>;
  /** `attemptId:itemId` -> the student's contestation of the cell (ADR-139). */
  contestations: Map<string, MockContestation>;
}

/** ADR-139: one student's contestation of one cell, open or answered. */
export interface MockContestation {
  id: string;
  attemptId: string;
  itemId: string;
  state: "open" | "accepted" | "refused";
  reason: string;
  filedAt: string;
  reply: string | null;
  resolvedAt: string | null;
  /** An AI assistant's proposal standing on it (ADR-139 §14), and the grading in force it read; null: none. */
  proposal?: MockProposal | null;
}

/** A proposal as the mock keeps it: the staff's reading less `stale`, read off the grading in force at each request. */
export interface MockProposal extends Omit<ContestationProposalView, "stale"> {
  gradingId: string | null;
}

export const cellKey = (attemptId: string, itemId: string) => `${attemptId}:${itemId}`;

/**
 * The server halves the mock runs for real: in the debrief (ADR-033), their
 * `isAnswered` and their per-attempt `aggregate`; in grading, an essay's
 * `gradingCriteria` as the API reads it (ADR-118 §6). `code` is not one —
 * its server half holds the grader, which needs Node — so its case tally is
 * summed from the mock details below.
 */
export const MOCK_SERVERS: Record<string, AnyQuestionTypeServer | undefined> = {
  mcq: mcqServer,
  short: shortServer,
  cloze: clozeServer,
  categorize: categorizeServer,
  blocks: blocksServer,
  rich: richServer,
};

/** A question's criteria, from its type's hook on the published config; none without one. */
export function criteriaOfQuestion(q: MockQuestion | null): DeclaredCriterion[] {
  const hook = q ? MOCK_SERVERS[q.type]?.gradingCriteria : undefined;
  return hook ? [...hook(frozenConfig(q!))] : [];
}

export function criteriaOfItem(e: MockGradingWorld, itemId: string): DeclaredCriterion[] {
  const item = e.items.find((i) => i.id === itemId);
  return criteriaOfQuestion(item ? itemQuestion(item) : null);
}

/** The model's sentence per criterion, by how much of it the answer earned. */
const ESSAY_SENTENCES = [
  "Not addressed.",
  "Mentioned, not explained.",
  "Explained in part.",
  "Fully explained.",
];

/**
 * What the AI proposes for an essay with criteria, as `askGrader` writes it
 * (ADR-118): each criterion scored in its weight units by the student's
 * ability, scaled to the item's points, keyed by the criterion's id.
 */
function essayProposal(criteria: DeclaredCriterion[], itemPoints: number, ability: number, chars: number) {
  const earned = criteria.map((c, i) => {
    // A little spread between criteria, so the rows do not all read alike.
    const share = Math.min(1, Math.max(0, ability + (i % 2 === 0 ? 0.1 : -0.15)));
    return Math.round(c.weight * share * 4) / 4;
  });
  const scaled = scaleCriteria(
    criteria.map((c, i) => ({ weight: c.weight, earned: earned[i]! })),
    itemPoints,
  );
  const ai = {
    model: "claude-sonnet-5-5",
    criteria: criteria.map((c, i) => ({
      id: c.id,
      criterion: c.title,
      ...scaled.criteria[i]!,
      comment: ESSAY_SENTENCES[Math.min(3, Math.round((earned[i]! / c.weight) * 3))]!,
    })),
  };
  return {
    points: scaled.total,
    details: {
      reason: "llm",
      chars,
      [JUSTIFICATION_KEY]: "The answer names the mechanism; the signal is only implied.",
      [AI_KEY]: ai,
    } as Record<string, unknown>,
  };
}

/**
 * The validated breakdown a validation writes (ADR-118 §6): the teacher's
 * points per criterion, else the proposal's when it names every criterion.
 * `null` when nothing matches, as the API never writes a partial one.
 */
export function breakdownFor(
  criteria: DeclaredCriterion[],
  itemPoints: number,
  details: unknown,
  given?: { id: string; points: number }[],
) {
  const scored = given ?? aiOf(details)?.criteria.map((c) => ({ id: c.id ?? "", points: c.points })) ?? [];
  return validatedBreakdown(criteria, itemPoints, scored);
}

// --- A parameterized question (ADR-056 §9) ---------------------------------
//
// The pool's falling ball (`q-fall`, src/mock/questionFixtures.ts), appended to the
// `closed` evaluation so the grading table, its panel and the class debrief
// show a parameterized question. The mock has no evaluator (mathjs stays on
// the server): each attempt's `h` and `g` come from a hash of its id — never
// from `rand()`, so the rest of the mock world draws exactly what it drew
// before — `t` is computed from them, and the template is filled by the
// pool's own `fillVariables`.

const FALL: MockQuestion | undefined = questions.find((q) => q.id === "q-fall");

export const isFall = (q: { id: string }) => q.id === "q-fall";

/*
 * The blocks question (`q-blocks`, docs/04 §4.17), appended to the `closed`
 * evaluation after the falling ball for the same reason: its answers come
 * from each attempt's `ability`, never from `rand()`, so nothing else the
 * mock draws moves, and no scene's question index either.
 */
const BLOCKS: MockQuestion | undefined = questions.find((q) => q.id === "q-blocks");
/* The logic question (`q-logic`, docs/04 §4.18), appended after it the same way. */
const LOGIC: MockQuestion | undefined = questions.find((q) => q.id === "q-logic");
/*
 * A cloze (`malloc-tableau`), appended last the same way, so the grading
 * table shows an answer accepted at grading time (ADR-128).
 */
const CLOZE: MockQuestion | undefined = questions.find((q) => q.type === "cloze" && q.internalName === "malloc-tableau");
/* A categorize past eight cards (`q-sort-big`), appended last: a summary column, accepted from the panel (ADR-128). */
const SORT_BIG: MockQuestion | undefined = questions.find((q) => q.id === "q-sort-big");

/**
 * A cloze answer from an attempt's ability alone: the able half fill every
 * blank right; the others take the option after the key in each dropdown —
 * the one `seededAcceptances` accepts — and miss every other text blank.
 */
function clozeAppendedAnswer(q: MockQuestion, ability: number): unknown {
  const good = ability >= 0.6;
  return {
    blanks: parseCloze(String(frozenConfig(q).text ?? "")).blanks.map((blank) => {
      if (blank.kind === "select") {
        const key = blank.correct[0] ?? 0;
        return String(good ? key : (key + 1) % Math.max(1, blank.options.length));
      }
      if (blank.kind === "text") return good || blank.index % 2 === 0 ? (blank.answers[0] ?? "") : "delete";
      return null;
    }),
  };
}

/**
 * A question appended to the `closed` evaluation, graded in a pass of its own
 * that draws nothing from `rand()`: what differs is its item id's suffix, its
 * points, each attempt's answer (`null`: blank) and whether a grading is left
 * to validate.
 */
interface Appended {
  question: MockQuestion;
  suffix: string;
  points: number;
  answer: (attempt: MockAttempt, attemptIndex: number, key: string) => unknown;
  proposed: (key: string) => boolean;
}

const APPENDED: Appended[] = [
  ...(FALL
    ? [
        {
          question: FALL,
          suffix: "00000000fa11",
          points: 2,
          // One student left it blank; the others answered from their own values.
          answer: (attempt: MockAttempt, attemptIndex: number, key: string) =>
            attemptIndex === 2 ? null : { text: fallAnswer(fallValues(attempt.id), attempt.ability, fallHash(key)) },
          // A few left to validate while the evaluation is being graded.
          proposed: (key: string) => fallHash(key) % 5 === 0,
        },
      ]
    : []),
  ...(BLOCKS
    ? [
        {
          question: BLOCKS,
          suffix: "0000000b10c5",
          points: 3,
          // One student left it blank; the able half read the sensors, the rest counted cells.
          answer: (attempt: MockAttempt, attemptIndex: number) =>
            attemptIndex === 3 ? null : attempt.ability >= 0.6 ? BLOCKS_ANSWER : BLOCKS_STRAIGHT_ANSWER,
          // Validated at once: the run is the grade (ADR-103 §2).
          proposed: () => false,
        },
      ]
    : []),
  ...(LOGIC
    ? [
        {
          question: LOGIC,
          suffix: "0000000a1061",
          points: 2,
          // The able half wired the whole majority, the rest forgot the third AND.
          answer: (attempt: MockAttempt) => (attempt.ability >= 0.6 ? LOGIC_ANSWER : LOGIC_PARTIAL_ANSWER),
          // Validated at once: the simulation is the grade (ADR-123 §6).
          proposed: () => false,
        },
      ]
    : []),
  ...(CLOZE
    ? [
        {
          question: CLOZE,
          suffix: "00000000c10e",
          points: 3,
          answer: (attempt: MockAttempt, attemptIndex: number) =>
            attemptIndex === 4 ? null : clozeAppendedAnswer(CLOZE, attempt.ability),
          proposed: () => false,
        },
      ]
    : []),
  ...(SORT_BIG
    ? [
        {
          question: SORT_BIG,
          suffix: "00000000b169",
          points: 2,
          answer: (attempt: MockAttempt) => (attempt.ability >= 0.6 ? CATEGORIZE_BIG_RIGHT : CATEGORIZE_BIG_MISS),
          proposed: () => false,
        },
      ]
    : []),
];
const isAppended = (q: { id: string }) => APPENDED.some((a) => a.question.id === q.id);

interface FallValues {
  h: number;
  g: number;
  t: number;
}

/** FNV-1a, for a stable draw per attempt that consumes nothing of `rand()`. */
function fallHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const round2Fall = (x: number) => Math.round(x * 100) / 100;

/** The values of an attempt (`null`: the example, seed 0), the condition `t > 1.5` held. */
export function fallValues(attemptId: string | null): FallValues {
  if (attemptId === null) return { h: 42, g: 9.81, t: 2.93 };
  const n = fallHash(attemptId);
  const g = [3.71, 9.81, 24.79][n % 3]!;
  let h = 10 + ((n >>> 3) % 91);
  while (Math.sqrt((2 * h) / g) <= 1.5) h += 10;
  return { h, g, t: round2Fall(Math.sqrt((2 * h) / g)) };
}

/** The values as the grading queue sends them: in the table's order, each with its format. */
export const fallNamed = (v: FallValues) => [
  { name: "h", value: String(v.h) },
  { name: "g", value: v.g.toFixed(2) },
  { name: "t", value: v.t.toFixed(2) },
];

const byNameOf = (v: FallValues) => Object.fromEntries(fallNamed(v).map((x) => [x.name, x.value]));

/** The config one attempt read (`null`: the example's), an instance for the parameterized question. */
export function attemptConfig(q: MockQuestion, attemptId: string | null): Record<string, unknown> {
  return isFall(q) ? fillVariables(frozenConfig(q), byNameOf(fallValues(attemptId))) : frozenConfig(q);
}

/** The parameterized question's explanation, instantiated; null for any other. */
export function fallExplanation(q: MockQuestion, attemptId: string | null): string | null {
  const template = q.versions.at(-1)?.explanation ?? "";
  return isFall(q) ? fillText(template, byNameOf(fallValues(attemptId))) : null;
}

/**
 * One attempt's answer to the parameterized question, from ITS values: the
 * right fall time, or a classic mistake (the factor 2 or the square root
 * forgotten) — so alike numbers are right for one student, wrong for another.
 */
function fallAnswer(v: FallValues, ability: number, n: number): string {
  if ((n % 100) / 100 < ability) return v.t.toFixed(2);
  return n % 2 === 0 ? round2Fall(Math.sqrt(v.h / v.g)).toFixed(2) : round2Fall((2 * v.h) / v.g).toFixed(2);
}

/**
 * ADR-128: the `closed` evaluation's first cloze arrives with one answer
 * accepted — the dropdown option every student who missed it chose
 * (`mockAnswer` picks the one after the key) — so the table shows the
 * seal, and the key's row the accepted answer. Drawn from nothing random.
 */
function seededAcceptances(items: MockEvalItem[], allValidated: boolean): Map<string, AcceptanceRule[]> {
  const out = new Map<string, AcceptanceRule[]>();
  if (allValidated) return out;
  for (const item of items) {
    const q = itemQuestion(item);
    if (q?.type !== "cloze") continue;
    const blank = parseCloze(String(frozenConfig(q).text ?? "")).blanks.find((b) => b.kind === "select");
    if (blank?.kind !== "select") continue;
    const wrong = ((blank.correct[0] ?? 0) + 1) % Math.max(1, blank.options.length);
    out.set(item.id, [{ part: clozePart(blank.index), answer: String(wrong), attemptId: null }]);
    break;
  }
  // The categorize questions: `string` accepted among the pointers (the
  // closed evaluation's board, eight cards), and `atoi`, a distractor,
  // accepted in `stdlib.h` (the board past eight cards).
  for (const item of items) {
    const q = itemQuestion(item);
    const rule = q ? CATEGORIZE_SEEDS[q.internalName] : undefined;
    if (rule) out.set(item.id, [rule]);
  }
  return out;
}

const CATEGORIZE_SEEDS: Record<string, AcceptanceRule> = {
  "types-c-classement": { part: "m5p2l6ak", answer: "r5j8g1h4", attemptId: null },
  "en-tetes-bibliotheque": { part: "atoi0001", answer: "hstdlib1", attemptId: null },
};

/** One answer through its type's own `grade`, with the acceptances in force (ADR-128). */
export function gradeAccepted(
  q: MockQuestion,
  config: Record<string, unknown>,
  answer: unknown,
  item: MockEvalItem,
  attemptId: string,
  accepted: { part: string; answer: string }[],
  negativeMarking = false,
): { points: number; maxPoints: number; details: unknown } {
  const graded = MOCK_SERVERS[q.type]!.grade(config, answer, {
    seed: 0,
    itemId: item.id,
    attemptId,
    itemPoints: 1,
    now: new Date(),
    runner: NO_RUNNER,
    accepted,
    // As `tryAnswer` grades a categorize under the evaluation's negative marking.
    ...(negativeMarking ? { defaults: { categorize: { policy: "per_item", negativeMarking: true } } } : {}),
  }) as { points: number; maxPoints: number; details: unknown };
  return graded;
}

/** The answer a student of the given ability would have handed in. */
function mockAnswer(q: MockQuestion, config: Record<string, unknown>, ability: number): unknown {
  if (q.type === "mcq") {
    const choices = (config.choices ?? []) as { text: string; correct: boolean }[];
    const right = choices.findIndex((c) => c.correct);
    const wrong = choices.findIndex((c) => !c.correct);
    return { selected: [rand() < ability ? right : wrong] };
  }
  if (q.type === "short") {
    return { text: rand() < ability ? "8" : pick(["4", "64", "16"]) };
  }
  if (q.type === "cloze") {
    const parse = parseCloze(String(config.text ?? ""));
    return {
      blanks: parse.blanks.map((blank) => {
        const good = rand() < ability;
        switch (blank.kind) {
          case "select":
            return String(good ? (blank.correct[0] ?? 0) : ((blank.correct[0] ?? 0) + 1) % Math.max(1, blank.options.length));
          case "number":
            return String(good ? blank.value : blank.value + 1);
          case "regex":
            return good ? "int" : "float";
          default:
            return good ? (blank.answers[0] ?? "") : "delete";
        }
      }),
    };
  }
  if (q.type === "circuit") {
    // The wrong half of the class left the capacitor's lower pin in the air,
    // which is the mistake this type actually produces.
    return { schematic: rand() < ability ? RC_REFERENCE : RC_STUDENT };
  }
  if (q.type === "rich") {
    return { text: rand() < ability ? RICH_LONG_ANSWER : RICH_SHORT_ANSWER };
  }
  if (q.type === "categorize") {
    const key = (config.columns ?? []) as { id: string; cards: string[] }[];
    return rand() < ability ? { columns: Object.fromEntries(key.map((c) => [c.id, c.cards])) } : CATEGORIZE_ANSWER;
  }
  if (q.type === "codeimage") {
    return { regions: [rand() < ability ? IMAGE_REFERENCE : IMAGE_STUDENT_ATTEMPT] };
  }
  if (q.type === "diagram") {
    return rand() < ability ? { scene: config.reference } : DIAGRAM_ANSWER;
  }
  // Short programs and long ones, so the table's box shows its five-line
  // clamp on some rows and not on others.
  const good = rand() < ability;
  return {
    regions: [pick(good ? CODE_GOOD : CODE_BAD)],
    lastRun: null,
  };
}

const CODE_GOOD = [
  "    int s = 0;\n    for (const int *p = t; p < t + n; p++) s += *p;\n    return s;\n",
  "    /* parcours par pointeur, sans [] */\n    int s = 0;\n    const int *fin = t + n;\n" +
    "    for (const int *p = t; p < fin; p++) {\n        s += *p;\n    }\n    return s;\n",
];
const CODE_BAD = [
  "    int s = 0;\n    for (size_t i = 0; i <= n; i++) s += t[i];\n    return s;\n",
  "    int s = 0;\n    size_t i = 0;\n    while (i <= n) {\n        s = s + *(t + i);\n" +
    "        i++;\n    }\n    printf(\"%d\\n\", s);\n    return s;\n",
];

/** `code` never reaches a runner here, so its case-by-case detail is built. */
export function mockCodeDetails(config: Record<string, unknown>, ability: number) {
  const cases = ((config.tests as { cases?: CodeCaseLike[] })?.cases ?? []) as CodeCaseLike[];
  const results = cases.map((c, i) => {
    const ok = rand() < ability;
    // The first case fails on a stray leading space — the difference only
    // the whitespace glyphs and the diff view show (#553); the others on a
    // plainly wrong value.
    const wrong = i === 0 ? ` ${c.expected}` : "0";
    return {
      name: c.name,
      visible: c.visible,
      points: c.points,
      ok,
      exitCode: 0,
      ms: 12 + Math.round(rand() * 40),
      timedOut: false,
      oom: false,
      expected: c.expected,
      actual: ok ? c.expected : wrong,
      stderr: "",
    };
  });
  const earned = results.reduce((s, c) => (c.ok ? s + c.points : s), 0);
  const total = results.reduce((s, c) => s + c.points, 0) || 1;
  return {
    details: {
      runner: "ok",
      compile: { ok: true, stderr: "", ms: 180 },
      cases: results,
      earned,
      total,
      sourceSha256: "0".repeat(64),
    },
    fraction: earned / total,
    solution: {
      referenceSolution: String(config.referenceSolution ?? ""),
      cases: cases.map((c) => ({
        name: c.name,
        stdin: c.stdin,
        expected: c.expected,
        points: c.points,
        visible: c.visible,
      })),
      compare: (config.tests as { compare?: unknown })?.compare ?? {},
    },
  };
}

/**
 * Half a point is the finest grain a teacher grades at, and it keeps the
 * table free of the 7.01 a chain of fractions produces.
 */
export const halfPoints = (n: number) => Math.round(n * 2) / 2;

let gradingSeq = 0;
export const nextGradingId = () => `g${(gradingSeq += 1)}`;

/**
 * An essay the model proposed for and a teacher then validated (ADR-118,
 * ADR-139 §15): the proposal stays in the history, superseded, and the
 * validation is either its copy (`llm`, the teacher's `gradedBy`) or, one
 * cell in four, the teacher's points — a criterion moved by half a point,
 * `manual`. Decided by the attempt's index, never by `rand()`, so nothing
 * else the mock draws moves.
 */
function validatedProposal(
  base: MockGrading,
  criteria: DeclaredCriterion[],
  itemPoints: number,
  attemptIndex: number,
): MockGrading[] {
  const confidence: GradingConfidence =
    base.confidence ?? (attemptIndex % 5 === 0 ? "low" : attemptIndex % 2 === 0 ? "medium" : "high");
  const { [BREAKDOWN_KEY]: _validated, ...proposed } = base.details as Record<string, unknown>;
  const proposal: MockGrading = { ...base, state: "superseded", confidence, details: proposed };
  const scored = aiOf(proposed)?.criteria.map((c) => ({ id: c.id ?? "", points: c.points })) ?? [];
  const first = scored[0];
  const max = criteria[0] ? (validatedBreakdown(criteria, itemPoints, scored)?.breakdown[0]?.maxPoints ?? 0) : 0;
  const changed = attemptIndex % 4 === 1 && first !== undefined;
  const given = changed
    ? [{ ...first, points: first.points + 0.5 <= max ? first.points + 0.5 : Math.max(0, first.points - 0.5) }, ...scored.slice(1)]
    : scored;
  const split = validatedBreakdown(criteria, itemPoints, given);
  return [
    proposal,
    {
      ...proposal,
      id: nextGradingId(),
      points: changed && split ? split.total : base.points,
      source: changed ? "manual" : "llm",
      state: "validated",
      details: { ...proposed, [BREAKDOWN_KEY]: split?.breakdown },
      gradedBy: "u-me",
      gradedAt: iso(-45 * 60_000 + attemptIndex * 1000),
      supersedesId: proposal.id,
    },
  ];
}

/**
 * The grading world of one evaluation of section 3.
 *
 * It is DERIVED from that evaluation, never parallel to it: the items are its
 * items and the attempts are its dashboard rows, so an id that works in
 * `/evaluations/<id>` works in `/evaluations/<id>/grading` too, and the queue
 * grades the very questions the configuration screen lists.
 */
export function buildGradingWorld(
  evaluation: MockEvaluation,
  options: {
    allValidated: boolean;
    pinnedAttemptId?: string;
    /** The rows whose attempts are graded; every row by default. */
    rows?: MockEvaluation["rows"];
  },
): MockGradingWorld {
  // Keep the evaluation's item references so regrades and counting edits have one owner.
  const items = evaluation.items.filter((item) => itemQuestion(item) !== null);

  // One attempt per dashboard row that has one. A row without an attempt is a
  // student who never opened it, and stays one: the results table lists them
  // as absent (deviation W6-10) instead of inventing a second class.
  const attempts: MockAttempt[] = [];
  (options.rows ?? evaluation.rows).forEach((row) => {
    if (row.attemptId === null) return;
    // The student persona's own attempt is pinned on the first row, so the
    // `past` card of their home and the player's finished screen link to a
    // feedback page that really exists — on the very evaluation the teacher
    // is grading two tabs away.
    if (attempts.length === 0 && options.pinnedAttemptId) row.attemptId = options.pinnedAttemptId;
    attempts.push({
      id: row.attemptId,
      userId: row.userId,
      displayName: row.displayName,
      staff: row.staff,
      lastName: row.lastName,
      firstName: row.firstName,
      email: row.email,
      state: row.state === "submitted" ? "submitted" : "expired",
      durationS: 600 + Math.round(rand() * 1500),
      // A class, not a cloud: a few who have it, a few who do not, most in
      // between. The histogram below is the point of the spread.
      ability: Math.min(0.98, Math.max(0.1, 0.4 + rand() * 0.55)),
    });
  });

  const answers = new Map<string, unknown>();
  const gradings = new Map<string, MockGrading[]>();
  const acceptances = seededAcceptances(items, options.allValidated);

  attempts.forEach((attempt, attemptIndex) => {
    items.forEach((item, itemIndex) => {
      const q = itemQuestion(item)!;
      // Its own pass below: nothing of `rand()` is spent on it.
      if (isAppended(q)) return;
      const config = frozenConfig(q);
      const key = cellKey(attempt.id, item.id);
      // Two students in thirty left this question untouched.
      const blank = rand() < 0.06;
      const answer = blank ? null : mockAnswer(q, config, attempt.ability);
      const answerId = blank ? null : `${key}-ans`;
      if (!blank) answers.set(key, answer);

      let points: number;
      let details: unknown;
      let source: MockGrading["source"] = "auto";
      let state: MockGrading["state"] = "validated";
      let confidence: MockGrading["confidence"] = null;
      let comment: string | null = null;

      if (blank) {
        points = 0;
        details = null;
      } else if (q.type === "code") {
        const built = mockCodeDetails(config, attempt.ability);
        points = halfPoints(built.fraction * item.points);
        details = built.details;
      } else if (q.type === "codeimage") {
        // The mock has no compiler: the picture is the one the program
        // above would print, drawn by the same function in TypeScript.
        const good = (answer as { regions: string[] }).regions[0] === IMAGE_REFERENCE;
        const built = codeimageTryDetails(config, good ? undefined : studentAttemptPixels);
        // The share of cells right, unrounded: a picture off by its middle
        // rings is partial credit, not a full mark rounded up.
        points = round2((built.matching / built.pixelCount) * item.points);
        details = built;
      } else if (q.type === "circuit") {
        // A circuit is graded on the ITEM's points, not on its stimuli's, so
        // the fraction is what travels — as it does for every other type.
        const built = mockCircuitDetails(
          studentView(q, config) as CircuitStudent,
          (config.stimuli ?? []) as CircuitStimulusLike[],
          (answer as { schematic?: MockSchematic } | null)?.schematic ?? EMPTY_SCHEMATIC,
        );
        points = halfPoints(built.fraction * item.points);
        details = built.details;
      } else {
        const accepted = rulesForAttempt(acceptances.get(item.id) ?? [], { id: attempt.id, practice: false });
        const graded =
          accepted.length > 0
            ? gradeAccepted(q, config, answer, item, attempt.id, accepted, negativeOf(evaluation))
            : (tryAnswer(q, config, answer, evaluation.mcqPolicy, negativeOf(evaluation)) as {
                points: number;
                maxPoints: number;
                details: unknown;
              });
        // Each branch of the try grades on its own scale (an essay at the
        // sum of its weights, ADR-118): read as a fraction, then the item's.
        const fraction = graded.maxPoints > 0 ? graded.points / graded.maxPoints : 0;
        // Stored raw, as the server writes it (ADR-108).
        points = itemPoints(halfPoints(fraction * item.points));
        details = graded.details;
      }

      // An essay or a diagram is graded by hand (issue #192, ADR-046): the
      // type proposes 0, and only a teacher turns it into points — already
      // done once released.
      const byHand = q.type === "rich" || q.type === "diagram";
      // With criteria and an AI, an essay comes back as the model's proposal (ADR-118).
      const criteria = criteriaOfQuestion(q);
      if (criteria.length > 0 && !blank) {
        const text = (answer as { text?: string } | null)?.text ?? "";
        const proposal = essayProposal(criteria, item.points, attempt.ability, text.length);
        points = proposal.points;
        details = proposal.details;
        source = "llm";
        if (options.allValidated) {
          details = { ...proposal.details, [BREAKDOWN_KEY]: breakdownFor(criteria, item.points, details)?.breakdown };
        } else {
          state = "proposed";
          confidence = attempt.ability > 0.7 ? "high" : "medium";
        }
      } else if (byHand && !blank) {
        if (options.allValidated) {
          points = halfPoints(attempt.ability * item.points);
          source = "manual";
        } else {
          state = "proposed";
        }
      }

      // `code` needs the teacher's eyes in the MVP (the stub runner cannot
      // settle it on its own), and every fourth answer of the two longest
      // questions is still a proposal waiting to be validated.
      if (!options.allValidated && !blank && !byHand) {
        const proposeRate = q.type === "code" ? 0.55 : itemIndex >= items.length - 2 ? 0.3 : 0.08;
        if (rand() < proposeRate) {
          state = "proposed";
          confidence = pick(["high", "high", "medium", "low"]);
          if (q.type === "code") comment = "runner_unavailable";
        }
      }

      // One cell in twenty carries the teacher's own grading, with the
      // comment F-GRADE-05 makes mandatory and the grading it replaced.
      const history: MockGrading[] = [];
      const id0 = nextGradingId();
      const base: MockGrading = {
        id: id0,
        answerId,
        attemptId: attempt.id,
        itemId: item.id,
        points,
        maxPoints: item.points,
        source,
        state,
        details,
        confidence,
        comment,
        gradedBy: null,
        gradedAt: iso(-2 * H + attemptIndex * 1000),
        supersedesId: null,
        regradeNote: null,
      };

      // An essay with criteria is overridden by them (ADR-118 §6): no bare bump.
      if (!blank && rand() < 0.05 && criteria.length === 0) {
        const bumped = Math.min(item.points, Math.round((points + 1) * 100) / 100);
        history.push({ ...base, state: "superseded" });
        history.push({
          ...base,
          id: nextGradingId(),
          points: bumped,
          source: "manual",
          state: "validated",
          confidence: null,
          comment: "Le raisonnement est juste, la notation attendue était trop stricte.",
          gradedBy: "u-me",
          gradedAt: iso(-30 * 60_000 + attemptIndex * 1000),
          supersedesId: id0,
        });
      } else if (source === "llm" && !blank && (options.allValidated || attemptIndex % 3 === 0)) {
        // Released, every essay; closed, one in three already validated.
        history.push(...validatedProposal(base, criteria, item.points, attemptIndex));
      } else {
        history.push(base);
      }

      // Runner-pending: no standing grading at all, so the panel shows the
      // cell as still waiting (the `pending` verdict).
      if (!options.allValidated && (q.type === "code" || q.type === "codeimage") && rand() < 0.1) {
        gradings.set(key, []);
        return;
      }
      gradings.set(key, history);
    });
  });

  for (const appended of APPENDED) {
    const q = appended.question;
    for (const item of items.filter((i) => i.questionId === q.id)) {
      for (const [attemptIndex, attempt] of attempts.entries()) {
        const key = cellKey(attempt.id, item.id);
        const answer = appended.answer(attempt, attemptIndex, key);
        if (answer !== null) answers.set(key, answer);
        const accepted = rulesForAttempt(acceptances.get(item.id) ?? [], { id: attempt.id, practice: false });
        const graded =
          answer === null
            ? { points: 0, details: null }
            : accepted.length > 0
              ? gradeAccepted(q, attemptConfig(q, attempt.id), answer, item, attempt.id, accepted, negativeOf(evaluation))
              : (tryAnswer(q, attemptConfig(q, attempt.id), answer) as { points: number; details: unknown });
        const proposed = !options.allValidated && graded.points > 0 && appended.proposed(key);
        gradings.set(key, [
          {
            id: nextGradingId(),
            answerId: answer === null ? null : `${key}-ans`,
            attemptId: attempt.id,
            itemId: item.id,
            points: round2(graded.points * item.points),
            maxPoints: item.points,
            source: "auto",
            state: proposed ? "proposed" : "validated",
            details: graded.details,
            confidence: proposed ? "high" : null,
            comment: null,
            gradedBy: null,
            gradedAt: iso(-2 * H + attemptIndex * 1000),
            supersedesId: null,
            regradeNote: null,
          },
        ]);
      }
    }
  }

  return { evaluation, items, attempts, answers, gradings, acceptances, contestations: new Map() };
}

/**
 * The two graded evaluations, keyed on the very evaluations of section 3 that
 * the classroom list shows as `closed` and `released` — there is ONE set of
 * evaluations in this mock, and this is the second half of two of them.
 */
export const gradingWorlds: MockGradingWorld[] = [];

export function seedGradingWorlds(seedContestations: (world: MockGradingWorld) => void) {
  const closed = evaluations.find((e) => e.state === "closed");
  const released = evaluations.find((e) => e.state === "released");
  // The appended questions, the closed evaluation's last items, in order (`APPENDED`).
  for (const { question, suffix, points } of APPENDED) {
    if (!closed || closed.items.length === 0) break;
    closed.items.push({
      ...closed.items.at(-1)!,
      id: `iiiiiiii-0000-4000-8000-${suffix}`,
      position: closed.items.length,
      points,
      milestone: false,
      counting: "normal",
      questionId: question.id,
      questionVersionId: `vvvvvvvv-0000-4000-8000-${suffix}`,
      type: question.type,
      internalName: question.internalName,
      versionNumber: 1,
    });
  }
  if (closed)
    gradingWorlds.push(
      buildGradingWorld(closed, { allValidated: false, pinnedAttemptId: STUDENT_ATTEMPT }),
    );
  if (released) {
    const world = buildGradingWorld(released, { allValidated: true, pinnedAttemptId: STUDENT_PAST_ATTEMPT });
    seedContestations(world);
    gradingWorlds.push(world);
  }
}

/** Resolves an id OR a state alias (section 3), then its grading world. */
export const gradingWorldOr404 = (key: string): MockGradingWorld => {
  const evaluation = evaluationOr404(key);
  const world = gradingWorlds.find((w) => w.evaluation.id === evaluation.id);
  if (!world) throw new MockError(404, "Evaluation not graded");
  return world;
};

/** The grading that counts, or `null` while the pass has not settled the cell. */
export function standingGrading(e: MockGradingWorld, attemptId: string, itemId: string): MockGrading | null {
  const chain = e.gradings.get(cellKey(attemptId, itemId)) ?? [];
  return chain.find((g) => g.state !== "superseded") ?? null;
}

/** ADR-026: the evaluation scores its choice questions negatively (never a poll). */
export function negativeOf(evaluation: MockEvaluation): boolean {
  return negativeMarkingOn(
    evaluation.mode,
    (evaluation.settings as { negativeMarking?: boolean }).negativeMarking,
  );
}

/**
 * The rows of the agreement figures (ADR-139 §15), read as the API reads
 * them — per cell of the class (a staff seat left out), the model's latest
 * proposal (`llm`, no `gradedBy`) against the validated grading in force;
 * the contestations, each by the source of the grading standing now (the
 * mock keeps no grading at filing) — and assembled by the domain.
 */
export function mockFigures(e: MockGradingWorld, itemIds: readonly string[]) {
  const cls = e.attempts.filter((a) => !a.staff);
  const compared = cls.flatMap((a) =>
    itemIds.flatMap((itemId) => {
      const chain = e.gradings.get(cellKey(a.id, itemId)) ?? [];
      const inForce = chain.find((g) => g.state === "validated");
      const proposal = chain.filter((g) => g.source === "llm" && g.gradedBy === null).at(-1);
      return inForce && proposal?.confidence
        ? [{ itemId, proposal: proposal.points, inForce: inForce.points, confidence: proposal.confidence }]
        : [];
    }),
  );
  const filed = [...e.contestations.values()]
    .filter((c) => cls.some((a) => a.id === c.attemptId))
    .map((c) => ({ itemId: c.itemId, state: c.state, source: standingGrading(e, c.attemptId, c.itemId)?.source ?? null }));
  const graded = new Map(
    itemIds.map((itemId) => [itemId, cls.filter((a) => standingGrading(e, a.id, itemId)?.state === "validated").length]),
  );
  return evaluationFigures(itemIds, compared, filed, graded);
}

export function overrideCell(e: MockGradingWorld, g: MockGrading, body: Record<string, unknown>) {
  const chain = e.gradings.get(cellKey(g.attemptId, g.itemId))!;
  // The API's rule (ADR-118 §6): an essay with criteria is overridden by
  // them, the model's reply kept beside the new breakdown; any other item
  // writes `{ manual: true }`.
  const criteria = criteriaOfItem(e, g.itemId);
  const given = body.criteria as { id: string; points: number }[] | undefined;
  const graded = criteria.length > 0 ? breakdownFor(criteria, g.maxPoints, null, given ?? []) : null;
  if ((criteria.length > 0) !== (given !== undefined) || (given && !graded)) {
    throw refuse(422, "criteria_invalid", "the points per criterion do not match the item's criteria");
  }
  const previous = (g.details ?? {}) as Record<string, unknown>;
  g.state = "superseded";
  const next: MockGrading = {
    ...g,
    id: nextGradingId(),
    points: graded ? graded.total : Number(body.points ?? 0),
    details: graded
      ? {
          ...(AI_KEY in previous ? { [AI_KEY]: previous[AI_KEY] } : {}),
          ...(JUSTIFICATION_KEY in previous ? { [JUSTIFICATION_KEY]: previous[JUSTIFICATION_KEY] } : {}),
          manual: true,
          [BREAKDOWN_KEY]: graded.breakdown,
        }
      : { manual: true },
    source: "manual",
    state: "validated",
    confidence: null,
    comment: String(body.comment ?? ""),
    gradedBy: "u-me",
    gradedAt: iso(0),
    supersedesId: g.id,
  };
  chain.push(next);
  if (e.evaluation.releasedAt !== null) e.evaluation.modifiedAfterRelease = true;
  return next;
}

export function attemptWorldOr404(attemptId: string) {
  const e = gradingWorlds.find((x) => x.attempts.some((a) => a.id === attemptId));
  if (!e) throw new MockError(404, "Attempt not found");
  return { e, attempt: e.attempts.find((a) => a.id === attemptId)! };
}
