/** Section 2 of the mock — see `index.ts` for the layout. */
import {
  AI_KEY,
  JUSTIFICATION_KEY,
  PoolColor,
  type DraftInstances,
  type ParametersDraft,
  type QuestionReview,
  type QuestionStats,
  type ConceptSuggestions,
  type GenerateTarget,
  type PoolConceptMap,
  type ReviewList,
  type ZodIssueLite,
} from "@quiz/contracts";
import {
  DEFAULT_MCQ_SCORE_POLICY,
  conceptMap,
  describeBlank,
  displayName,
  isVariableName,
  matchBlank,
  mcqFraction,
  parseCloze,
  splitTemplate,
  reviewPill,
  truncateSelection,
  UNREVIEWED_TYPES,
  poolRoleAllows,
  holdsSeatOnPublic,
  scaleCriteria,
  subscriptionState,
} from "@quiz/domain";
import type {
  McqScorePolicy,
  PoolRoleName,
} from "@quiz/domain";
/*
 * The `circuit` type's own extractor and parser, used here for the reason the
 * mock uses `@quiz/domain`'s formulas: a grading whose waveforms were invented
 * by hand would prove the markup and nothing about the feature. Both are pure
 * functions over a schematic and a runner outcome, so they cost the mock
 * bundle nothing.
 *
 * They come from `/server`, not `/client`: this file IS the server while
 * `VITE_MOCK=1`, and `./client` no longer re-exports them precisely so that
 * the grading path stays out of the real app's initial chunk (P-07).
 */
import {
  circuitServer,
  extractNets,
  logicServer,
  parseSimulation,
} from "@quiz/qt-circuit/server";
import { LOGIC_IEC_LIBRARY, withRoutes } from "@quiz/qt-circuit/canvas";
import type {
  CircuitStudent,
  LogicConfig,
  Schematic,
  StimulusDetail,
} from "@quiz/qt-circuit/client";
import {
  DEFAULT_CHANNEL_ENABLED,
  notificationKindsFor,
  NotificationEmailPut,
  NotificationPreferencePut,
  type Notification,
  type NotificationEmail,
  type NotificationSettings,
  type TeamsLinkPreview,
  type TeamsTabState,
} from "@quiz/contracts";
import { broaderEdges, conceptRefs, courseConceptRefs, coveredByCourse, coveredConceptIds, seedConceptIds, unknownConceptIds } from "./concept";
import {
  D,
  H,
  MockError,
  MockPayload,
  MockValidation,
  flags,
  iso,
  nextId,
  on,
  params,
  teamsScene,
} from "./runtime";
import {
  ME_TEACHER,
  courseOr404,
  rooms,
  teacherCandidates,
  teachers,
} from "./org";
import {
  me,
} from "./session";
import { CodeConfig, defaultCodePoints } from "@quiz/qt-code/client";
import { codeimageConfig, codeimageStudentView, codeimageTryDetails } from "./codeimage";
/*
 * The `rich` type's own server half: it has no formula to mirror, and its
 * `toStudent` is the one place the rubric and the model answer are dropped,
 * so the mock calls it rather than restating it.
 */
import { richServer } from "@quiz/qt-rich/server";
import { mathServer } from "@quiz/qt-math/server";
import type { RichConfig } from "@quiz/qt-rich/client";
import type { MathConfig } from "@quiz/qt-math/client";
/* `categorize` likewise: its `toStudent` drops the key, its grade is the real one. */
import { categorizeServer } from "@quiz/qt-categorize/server";
import { clozeServer } from "@quiz/qt-cloze/server";
import { brainstormServer } from "@quiz/qt-brainstorm/server";
import type { BrainstormConfig } from "@quiz/qt-brainstorm/client";
import type { CategorizeAnswer, CategorizeConfig } from "@quiz/qt-categorize/client";
/* `diagram` likewise: graded by hand, and its `toStudent` drops the reference. */
import { diagramServer } from "@quiz/qt-diagram/server";
import type { DiagramAnswer, DiagramConfig } from "@quiz/qt-diagram/client";
import { EXAMPLES, type Scene } from "@quiz/diagram/server";
/* `blocks` likewise: its `toStudent` keeps the hidden warehouses home, its grade is the domain's run. */
import { blocksServer } from "@quiz/qt-blocks/server";
import type { BlocksAnswer, BlocksConfig } from "@quiz/qt-blocks/client";
import type { AnyQuestionTypeServer, LlmGradeRequest, RunnerService } from "@quiz/core/server";
import { shortServer } from "@quiz/qt-short/server";

/** `rich` never runs anything; its grade context still names a runner. */
export const NO_RUNNER: RunnerService = {
  run: () => Promise.reject(new Error("the mock has no runner")),
  health: () => Promise.resolve({ ok: false, languages: [], queued: 0, avgMs: null }),
};

// --- 2. Pools, categories, questions (WP7) --------------------------------
//
// The mock carries real French content — C programming and electronics, the
// two courses above — because an empty-looking pool proves nothing about the
// screen that shows it. Student views go through the SAME pure functions the
// server uses (`@quiz/domain`), so the preview and the try panel show what a
// student would actually receive.

interface MockVersion {
  number: number;
  publishedAt: string;
  publishedBy: string | null;
  changeNote: string | null;
  deprecatedAt: string | null;
  deprecationNote: string | null;
  config: Record<string, unknown>;
  explanation: string;
  configVersion: number;
  /** The variables table it was published with (ADR-056); null when static. */
  variables: ParametersDraft | null;
}

export interface MockQuestion {
  id: string;
  poolId: string;
  type: "mcq" | "short" | "cloze" | "code" | "circuit" | "codeimage" | "rich" | "categorize" | "diagram" | "brainstorm" | "math" | "blocks" | "logic";
  internalName: string;
  categoryId: string | null;
  difficulty: number;
  randomizable: boolean;
  /** Concept ids (ADR-081): a question shows them as `ConceptRef`s (`conceptRefs`). */
  concepts: string[];
  deletedAt: string | null;
  updatedAt: string;
  draft: { config: Record<string, unknown>; explanation: string; variables: ParametersDraft | null };
  versions: MockVersion[];
  /**
   * Appended to the closed evaluation by `mock/grading.ts` only: no
   * evaluation draws it from the pool (`itemSource`), so no item moves.
   */
  appendedOnly?: true;
}

interface MockPool {
  id: string;
  name: string;
  /** A lucide icon name (`poolIcons.ts`), or null for the default. */
  icon: string | null;
  /** A `PoolColor` name (#213), or null for grey, the default. */
  color: PoolColor | null;
  isPublic: boolean;
  description: string;
  descriptionSource: "owner" | "ai";
  /** The domain the model inferred from the pool's concepts (ADR-095); empty until inferred. */
  domainFr?: string;
  domainEn?: string;
  ownerId: string;
  isPersonal: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A seat on a pool (F-POOL-05); the OWNER account holds the first one. */
interface MockMember {
  userId: string;
  email: string;
  givenName: string;
  familyName: string;
  role: PoolRoleName;
  addedAt: string;
}

interface MockCategory {
  id: string;
  poolId: string;
  parentId: string | null;
  name: string;
  position: number;
}

/**
 * Three pools, because the card has three facts to show and one pool cannot
 * show them: one private and mine, one PUBLIC and mine, and one owned by a
 * colleague and shared with me as a contributor — which is the only way the
 * owner's name, the role and the "Leave" item of the menu are ever on screen.
 */
export const pools: MockPool[] = [
  { id: "p1", name: "Programmation C", icon: "code", color: "blue", isPublic: false, description: "Pointeurs, mémoire dynamique et chaînes de caractères : les questions du cours de C, du premier TP à l'examen.", descriptionSource: "owner", ownerId: "u-me", isPersonal: false, createdAt: iso(-300 * D), updatedAt: iso(-2 * H) },
  { id: "p2", name: "Systèmes embarqués", icon: "cpu", color: "teal", isPublic: true, description: "", descriptionSource: "owner", domainFr: "Systèmes embarqués", domainEn: "Embedded systems", ownerId: "u-me", isPersonal: false, createdAt: iso(-120 * D), updatedAt: iso(-6 * D) },
  { id: "p3", name: "Électronique analogique", icon: "circuit-board", color: null, isPublic: false, description: "Diodes, transistors et amplificateurs opérationnels.", descriptionSource: "ai", ownerId: "t1", isPersonal: false, createdAt: iso(-60 * D), updatedAt: iso(-30 * 60_000) },
  // The personal pool (F-POOL-01): created by the first "Keep this
  // question" after a poll (ADR-014, addenda item 6); the launcher's "Pick a
  // question" tab lists it and nothing else.
  // A colleague's public pool I neither sit on nor subscribed to (ADR-095): the catalogue lists it.
  { id: "p4", name: "Mécanique des fluides", icon: "waves", color: "blue", isPublic: true, description: "Hydrostatique, Bernoulli et pertes de charge : une cinquantaine de questions d'examen.", descriptionSource: "owner", domainFr: "Mécanique des fluides", domainEn: "Fluid mechanics", ownerId: "t2", isPersonal: false, createdAt: iso(-90 * D), updatedAt: iso(-3 * D) },
  { id: "p0", name: "Polls", icon: "message-circle-question", color: null, isPublic: false, description: "", descriptionSource: "owner", ownerId: "u-me", isPersonal: true, createdAt: iso(-20 * D), updatedAt: iso(-2 * D) },
];

const ADA = { userId: "t1", email: "ada.lovelace@heig-vd.ch", givenName: "Ada", familyName: "Lovelace" };
const GRACE = { userId: "t2", email: "grace.hopper@heig-vd.ch", givenName: "Grace", familyName: "Hopper" };
export const ME_MEMBER = {
  userId: "u-me",
  email: ME_TEACHER.email,
  givenName: ME_TEACHER.givenName,
  familyName: ME_TEACHER.familyName,
};

/** `pool_members`, owner first, then in the order the seats were given. */
export const poolMembers: Record<string, MockMember[]> = {
  p1: [
    { ...ME_MEMBER, role: "owner", addedAt: iso(-300 * D) },
    { ...ADA, role: "contributor", addedAt: iso(-40 * D) },
    { ...GRACE, role: "reader", addedAt: iso(-12 * D) },
  ],
  p2: [{ ...ME_MEMBER, role: "owner", addedAt: iso(-120 * D) }],
  p4: [{ ...GRACE, role: "owner", addedAt: iso(-90 * D) }],
  p0: [{ ...ME_MEMBER, role: "owner", addedAt: iso(-20 * D) }],
  // The one pool this browser only READS: the pool screen then draws no
  // create, edit, duplicate, delete or bulk action (F-POOL-05).
  p3: [
    { ...ADA, role: "owner", addedAt: iso(-60 * D) },
    { ...ME_MEMBER, role: "reader", addedAt: iso(-3 * D) },
  ],
};

/**
 * The bell's inbox: newest first, one unread and one already read, so both
 * halves of a row are on screen at once. `?many=1` floods it, which is the
 * only way to see the badge give up counting ("9+").
 */
const notifications: Notification[] = [
  {
    id: "n1",
    payload: {
      kind: "pool_shared",
      poolId: "p3",
      poolName: "Électronique analogique",
      role: "reader",
      byName: "Ada Lovelace",
    },
    createdAt: iso(-3 * D),
    readAt: null,
  },
  {
    // The released quiz of the student home (`student.ts`, which this file
    // may not import): the row opens the feedback page that really exists.
    id: "n0",
    payload: {
      kind: "results_released",
      evaluationId: "11111111-1111-4111-8111-111111111113",
      evaluationTitle: "Quiz 2 — Tableaux et chaînes",
      attemptId: "22222222-2222-4222-8222-222222222223",
    },
    createdAt: iso(-2 * H),
    readAt: null,
  },
  {
    // Folded per classroom (ADR-030 §e): one entry that counts, no names.
    id: "n3",
    payload: { kind: "student_joined", classroomId: "r1", classroomName: "PRG1-2026", count: 3 },
    createdAt: iso(-40 * 60_000),
    readAt: null,
  },
  {
    // Folded per pool (ADR-030 §e): a colleague's afternoon of publishing.
    id: "n5",
    payload: { kind: "pool_question_added", poolId: "p1", poolName: "Programmation C", count: 12 },
    createdAt: iso(-3 * H),
    readAt: null,
  },
  // The administrators' own kind (ADR-055 §5), for the admin persona only:
  // already read, so the badge of every other admin scene stays as it was.
  ...(me?.role === "admin"
    ? [
        {
          id: "n6",
          payload: {
            kind: "system_alert",
            state: "failing",
            checks: ["runner", "disk"],
          },
          createdAt: iso(-20 * 60_000),
          readAt: iso(-15 * 60_000),
        } satisfies Notification,
      ]
    : []),
  // A session an administrator opened in the student's name (ADR-034 §6),
  // for the student persona only, and already read for the same reason.
  ...(me?.role === "student"
    ? [
        {
          id: "n7",
          payload: {
            kind: "impersonation_ended",
            actorRole: "admin",
            openedAt: iso(-26 * H),
            closedAt: iso(-25.5 * H),
          },
          createdAt: iso(-25.5 * H),
          readAt: iso(-20 * H),
        } satisfies Notification,
      ]
    : []),
  {
    id: "n4",
    payload: { kind: "roster_conflict", classroomId: "r1", classroomName: "PRG1-2026", count: 1 },
    createdAt: iso(-5 * D),
    readAt: iso(-4 * D),
  },
  {
    id: "n2",
    payload: {
      kind: "pool_ownership",
      poolId: "p2",
      poolName: "Systèmes embarqués",
      fromName: "Grace Hopper",
    },
    createdAt: iso(-9 * D),
    readAt: iso(-8 * D),
  },
];
// Newest first, as the API lists them.
notifications.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

export const categories: MockCategory[] = [
  { id: "k1", poolId: "p1", parentId: null, name: "Pointeurs", position: 0 },
  { id: "k2", poolId: "p1", parentId: "k1", name: "Arithmétique", position: 0 },
  { id: "k3", poolId: "p1", parentId: "k1", name: "Allocation dynamique", position: 1 },
  { id: "k4", poolId: "p1", parentId: null, name: "Tableaux", position: 1 },
  { id: "k5", poolId: "p1", parentId: null, name: "Fichiers", position: 2 },
  // Longer than the sidebar: the name a teacher really gives a chapter, and
  // the one the truncation tooltip is for.
  { id: "k-num", poolId: "p1", parentId: null, name: "Numération et codage des entiers", position: 3 },
  { id: "k6", poolId: "p2", parentId: null, name: "Capteurs", position: 0 },
  { id: "k7", poolId: "p2", parentId: null, name: "Bus I²C", position: 1 },
  { id: "k8", poolId: "p3", parentId: null, name: "Amplificateurs", position: 0 },
  { id: "k9", poolId: "p3", parentId: null, name: "Filtres", position: 1 },
];

/** `course_pools`: which pools a course draws from. */
export const coursePools: Record<string, string[]> = { c1: ["p1"], c2: ["p2"] };

/** The `read` links among them (ADR-095), as `courseId:poolId`; every other link is `edit`. */
export const readLinks = new Set<string>();

/** The teachers subscribed to each public pool, by name (ADR-095); this browser's own are in `mySubscriptions`. */
export const subscriberNames: Record<string, string[]> = { p2: ["Ada Lovelace", "Grace Hopper"] };
export const mySubscriptions = new Set<string>();

const mcqConfig = (
  prompt: string,
  choices: [string, boolean][],
  over: Record<string, unknown> = {},
) => ({
  configVersion: 2,
  prompt,
  choices: choices.map(([text, correct]) => ({ text, correct })),
  mode: "single",
  // The default: the evaluation that plays the question decides.
  policy: "inherit",
  shuffleChoices: true,
  ...over,
});

/** The v2 defaults of a `short` config, for a mock question that omits them. */
const shortConstraints = (config: Record<string, unknown>) => ({
  minLength: 0,
  maxLength: 255,
  integer: false,
  ...((config.constraints ?? {}) as Record<string, unknown>),
});

const shortPrefilter = (config: Record<string, unknown>) => {
  const p = { trim: true, lowercase: true, ...((config.prefilters ?? {}) as Record<string, unknown>) };
  return (raw: string): string => {
    let out = raw.normalize("NFC");
    if (p.trim) out = out.trim();
    if (p.lowercase) out = out.toLocaleLowerCase("fr");
    return out;
  };
};

const shortNumber = (prompt: string, value: number, unit?: string) => ({
  configVersion: 2,
  prompt,
  kind: "number",
  constraints: { min: 0, integer: true },
  prefilters: { trim: true, lowercase: true },
  ...(unit ? { placeholder: unit } : {}),
  matchers: [
    {
      kind: "number",
      value,
      tolerance: 0,
      toleranceMode: "abs",
      unitRequired: false,
      points: 1,
      ...(unit ? { unit } : {}),
    },
  ],
});

const codeConfig = (
  prompt: string,
  template: string,
  cases: {
    name: string;
    args?: string[];
    stdin: string;
    expected: string;
    compareStdout?: boolean;
    expectedExitCode?: number | null;
    visible: boolean;
  }[],
  reference = "",
  runtime: "backend" | "runno" = "backend",
) => ({
  configVersion: 1,
  prompt,
  language: "c",
  runtime,
  template,
  files: [],
  action: "run",
  compileArgs: "-Wall -Werror",
  limits: { timeMs: 2000, memoryMb: 128, outputKb: 64 },
  runsPerMinute: 10,
  allOrNothing: false,
  referenceSolution: reference,
  tests: {
    mode: "io",
    compare: { trimTrailing: true, ignoreCase: false, numeric: null },
    cases: cases.map((c) => ({
      args: [],
      compareStdout: true,
      expectedExitCode: 0,
      ...c,
      points: 1,
      timeMs: null,
    })),
  },
});

/**
 * The RC low-pass of the `circuit` question below, drawn on the 20-unit grid
 * of `@quiz/qt-circuit`: R1 from `in+` to `out+`, C1 from that node down to
 * the `in-` / `out-` rail. It is the TEACHER's reference; the student's
 * answer further down is the same circuit with the capacitor left floating,
 * because the diagnostics strip is what the screenshot has to show.
 */
export const RC_REFERENCE: Schematic = {
  components: [
    { id: "c1", kind: "R", x: 300, y: 100, m: [1, 0, 0, 1], name: "R1", value: "1.59k" },
    { id: "c2", kind: "C", x: 480, y: 180, m: [0, 1, -1, 0], name: "C1", value: "100n" },
  ],
  wires: [
    { id: "w1", a: { kind: "port", port: "in+" }, b: { kind: "pin", c: "c1", p: 0 }, via: [], points: [[0, 100], [260, 100]] },
    { id: "w2", a: { kind: "pin", c: "c1", p: 1 }, b: { kind: "port", port: "out+" }, via: [], points: [[340, 100], [800, 100]] },
    { id: "w3", a: { kind: "pin", c: "c2", p: 0 }, b: { kind: "free", x: 480, y: 100 }, via: [], points: [[480, 160], [480, 100]] },
    { id: "w4", a: { kind: "pin", c: "c2", p: 1 }, b: { kind: "port", port: "in-" }, via: [], points: [[480, 200], [480, 400], [0, 400]] },
    { id: "w5", a: { kind: "free", x: 480, y: 400 }, b: { kind: "port", port: "out-" }, via: [], points: [[480, 400], [800, 400]] },
  ],
};

/** The same circuit with its ground wires missing: C1's lower pin hangs in the air. */
export const RC_STUDENT: Schematic = {
  components: RC_REFERENCE.components,
  wires: RC_REFERENCE.wires.filter((w) => w.id !== "w4" && w.id !== "w5"),
};

const circuitConfig = (
  prompt: string,
  over: Record<string, unknown> = {},
) => ({
  configVersion: 1,
  prompt,
  palette: { kinds: ["R", "C", "L", "GND"], maxComponents: 4 },
  supplies: { vcc: null, vee: null },
  commonGround: true,
  stimuli: [
    {
      name: "sinus 1 kHz",
      source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 },
      sourceOhms: 0,
      load: { kind: "resistor", ohms: 1_000_000 },
      analysis: { kind: "tran", stopMs: 5, skipMs: 0, points: 500 },
      points: 2,
      visible: true,
    },
    {
      name: "sinus 10 kHz",
      source: { kind: "sine", amplitude: 1, frequencyHz: 10_000, offset: 0 },
      sourceOhms: 0,
      load: { kind: "resistor", ohms: 1_000_000 },
      analysis: { kind: "tran", stopMs: 1, skipMs: 0, points: 500 },
      points: 1,
      visible: false,
    },
  ],
  reference: RC_REFERENCE,
  grading: {
    mode: "manual",
    tolerance: 0.05,
    bode: { magDb: 1, floorDb: 60, phaseDeg: 10 },
    rubric:
      "Résistance en série, condensateur en parallèle sur la sortie, produit R·C cohérent avec 1 kHz.",
  },
  showExpected: false,
  simulationsPerMinute: 10,
  ...over,
});

/**
 * REAL ngspice output, shortened from the transient of
 * `packages/qt-circuit/src/test/ngspice-rc-lowpass.stdout.txt`: the header
 * line and a hundred of its rows, in the exact format `parseSimulation`
 * reads. A hand-written table would prove the markup and nothing else.
 */
const NGSPICE_RC_LOWPASS = `
Note: No compatibility mode selected!


Circuit: * rc low-pass

Doing analysis at TEMP = 27.000000 and TNOM = 27.000000


Initial Transient Solution
--------------------------

Node                                   Voltage
----                                   -------
in                                           0
out                                          0
outl                                         0
vmeas#branch                                 0
vin#branch                                   0

 time            v(in)           v(out)          i(Vmeas)       
 0.00000000e+00  0.00000000e+00  0.00000000e+00  0.00000000e+00 
 1.00000000e-05  6.27763719e-02  2.10456606e-03  2.10456606e-09 
 2.00000000e-05  1.25280781e-01  7.88837779e-03  7.88837779e-09 
 3.00000000e-05  1.87304773e-01  1.69362232e-02  1.69362232e-08 
 4.00000000e-05  2.48589559e-01  2.91907519e-02  2.91907519e-08 
 5.00000000e-05  3.08893275e-01  4.44036884e-02  4.44036884e-08 
 6.00000000e-05  3.67977931e-01  6.23272898e-02  6.23272898e-08 
 7.00000000e-05  4.25610346e-01  8.27145789e-02  8.27145789e-08 
 8.00000000e-05  4.81563071e-01  1.05319618e-01  1.05319618e-07 
 9.00000000e-05  5.35615287e-01  1.29897823e-01  1.29897823e-07 
 1.00000000e-04  5.87553674e-01  1.56206311e-01  1.56206311e-07 
 1.10000000e-04  6.37173255e-01  1.84004280e-01  1.84004280e-07 
 1.20000000e-04  6.84278205e-01  2.13053413e-01  2.13053413e-07 
 1.30000000e-04  7.28682621e-01  2.43118312e-01  2.43118312e-07 
 1.40000000e-04  7.70211259e-01  2.73966943e-01  2.73966943e-07 
 1.50000000e-04  8.08700226e-01  3.05371103e-01  3.05371103e-07 
 1.60000000e-04  8.43997622e-01  3.37106899e-01  3.37106899e-07 
 1.70000000e-04  8.75964145e-01  3.68955232e-01  3.68955232e-07 
 1.80000000e-04  9.04473638e-01  4.00702292e-01  4.00702292e-07 
 1.90000000e-04  9.29413587e-01  4.32140049e-01  4.32140049e-07 
 2.00000000e-04  9.50685565e-01  4.63066746e-01  4.63066746e-07 
 2.10000000e-04  9.68205621e-01  4.93287389e-01  4.93287389e-07 
 2.20000000e-04  9.81904612e-01  5.22614224e-01  5.22614224e-07 
 2.30000000e-04  9.91728474e-01  5.50867206e-01  5.50867206e-07 
 2.40000000e-04  9.97638437e-01  5.77874456e-01  5.77874456e-07 
 2.50000000e-04  9.99611177e-01  6.03472698e-01  6.03472698e-07 
 2.60000000e-04  9.97638908e-01  6.27507681e-01  6.27507681e-07 
 2.70000000e-04  9.91729414e-01  6.49834571e-01  6.49834571e-07 
 2.80000000e-04  9.81906017e-01  6.70318328e-01  6.70318328e-07 
 2.90000000e-04  9.68207486e-01  6.88834054e-01  6.88834054e-07 
 3.00000000e-04  9.50687882e-01  7.05267305e-01  7.05267305e-07 
 3.10000000e-04  9.29416347e-01  7.19514385e-01  7.19514385e-07 
 3.20000000e-04  9.04476831e-01  7.31482596e-01  7.31482596e-07 
 3.30000000e-04  8.75967758e-01  7.41090462e-01  7.41090462e-07 
 3.40000000e-04  8.44001640e-01  7.48267913e-01  7.48267913e-07 
 3.50000000e-04  8.08704633e-01  7.52956434e-01  7.52956434e-07 
 3.60000000e-04  7.70216039e-01  7.55109177e-01  7.55109177e-07 
 3.70000000e-04  7.28687754e-01  7.54691033e-01  7.54691033e-07 
 3.80000000e-04  6.84283671e-01  7.51678662e-01  7.51678662e-07 
 3.90000000e-04  6.37179033e-01  7.46060490e-01  7.46060490e-07 
 4.00000000e-04  5.87559741e-01  7.37836661e-01  7.37836661e-07 
 4.10000000e-04  5.35621619e-01  7.27018945e-01  7.27018945e-07 
 4.20000000e-04  4.81569643e-01  7.13630614e-01  7.13630614e-07 
 4.30000000e-04  4.25617131e-01  6.97706270e-01  6.97706270e-07 
 4.40000000e-04  3.67984903e-01  6.79291638e-01  6.79291638e-07 
 4.50000000e-04  3.08900407e-01  6.58443316e-01  6.58443316e-07 
 4.60000000e-04  2.48596822e-01  6.35228488e-01  6.35228488e-07 
 4.70000000e-04  1.87312139e-01  6.09724601e-01  6.09724601e-07 
 4.80000000e-04  1.25288221e-01  5.82019000e-01  5.82019000e-07 
 4.90000000e-04  6.27698471e-02  5.52208532e-01  5.52208532e-07 
 5.00000000e-04  3.74936500e-06  5.20399114e-01  5.20399114e-07 
 5.10000000e-04 -6.27623631e-02  4.86705268e-01  4.86705268e-07 
 5.20000000e-04 -1.25280781e-01  4.51249627e-01  4.51249627e-07 
 5.30000000e-04 -1.87304773e-01  4.14162407e-01  4.14162407e-07 
 5.40000000e-04 -2.48589559e-01  3.75580857e-01  3.75580857e-07 
 5.50000000e-04 -3.08893275e-01  3.35648680e-01  3.35648680e-07 
 5.60000000e-04 -3.67977931e-01  2.94515433e-01  2.94515433e-07 
 5.70000000e-04 -4.25610346e-01  2.52335901e-01  2.52335901e-07 
 5.80000000e-04 -4.81563071e-01  2.09269463e-01  2.09269463e-07 
 5.90000000e-04 -5.35615287e-01  1.65479428e-01  1.65479428e-07 
 6.00000000e-04 -5.87553674e-01  1.21132369e-01  1.21132369e-07 
 6.10000000e-04 -6.37173255e-01  7.63974383e-02  7.63974383e-08 
 6.20000000e-04 -6.84278205e-01  3.14456758e-02  3.14456758e-08 
 6.30000000e-04 -7.28682621e-01 -1.35506848e-02 -1.35506848e-08 
 6.40000000e-04 -7.70211259e-01 -5.84189189e-02 -5.84189189e-08 
 6.50000000e-04 -8.08700226e-01 -1.02986511e-01 -1.02986511e-07 
 6.60000000e-04 -8.43997622e-01 -1.47081853e-01 -1.47081853e-07 
 6.70000000e-04 -8.75964145e-01 -1.90534940e-01 -1.90534940e-07 
 6.80000000e-04 -9.04473638e-01 -2.33178056e-01 -2.33178056e-07 
 6.90000000e-04 -9.29413587e-01 -2.74846451e-01 -2.74846451e-07 
 7.00000000e-04 -9.50685565e-01 -3.15379005e-01 -3.15379005e-07 
 7.10000000e-04 -9.68205621e-01 -3.54618879e-01 -3.54618879e-07 
 7.20000000e-04 -9.81904612e-01 -3.92414144e-01 -3.92414144e-07 
 7.30000000e-04 -9.91728474e-01 -4.28618393e-01 -4.28618393e-07 
 7.40000000e-04 -9.97638437e-01 -4.63091329e-01 -4.63091329e-07 
 7.50000000e-04 -9.99611177e-01 -4.95699332e-01 -4.95699332e-07 
 7.60000000e-04 -9.97638908e-01 -5.26315991e-01 -5.26315991e-07 
 7.70000000e-04 -9.91729414e-01 -5.54822617e-01 -5.54822617e-07 
 7.80000000e-04 -9.81906017e-01 -5.81108716e-01 -5.81108716e-07 
 7.90000000e-04 -9.68207486e-01 -6.05072437e-01 -6.05072437e-07 
 8.00000000e-04 -9.50687882e-01 -6.26620977e-01 -6.26620977e-07 
 8.10000000e-04 -9.29416347e-01 -6.45670956e-01 -6.45670956e-07 
 8.20000000e-04 -9.04476831e-01 -6.62148756e-01 -6.62148756e-07 
 8.30000000e-04 -8.75967758e-01 -6.75990812e-01 -6.75990812e-07 
 8.40000000e-04 -8.44001640e-01 -6.87143873e-01 -6.87143873e-07 
 8.50000000e-04 -8.08704633e-01 -6.95565215e-01 -6.95565215e-07 
 8.60000000e-04 -7.70216039e-01 -7.01222817e-01 -7.01222817e-07 
 8.70000000e-04 -7.28687754e-01 -7.04095491e-01 -7.04095491e-07 
 8.80000000e-04 -6.84283671e-01 -7.04172969e-01 -7.04172969e-07 
 8.90000000e-04 -6.37179033e-01 -7.01455951e-01 -7.01455951e-07 
 9.00000000e-04 -5.87559741e-01 -6.95956103e-01 -6.95956103e-07 
 9.10000000e-04 -5.35621619e-01 -6.87696016e-01 -6.87696016e-07 
 9.20000000e-04 -4.81569643e-01 -6.76709121e-01 -6.76709121e-07 
 9.30000000e-04 -4.25617131e-01 -6.63039558e-01 -6.63039558e-07 
 9.40000000e-04 -3.67984903e-01 -6.46742008e-01 -6.46742008e-07 
 9.50000000e-04 -3.08900407e-01 -6.27881479e-01 -6.27881479e-07 
 9.60000000e-04 -2.48596822e-01 -6.06533051e-01 -6.06533051e-07 
 9.70000000e-04 -1.87312139e-01 -5.82781583e-01 -5.82781583e-07 
 9.80000000e-04 -1.25288221e-01 -5.56721381e-01 -5.56721381e-07 
 9.90000000e-04 -6.27698471e-02 -5.28455828e-01 -5.28455828e-07 
No. of Data Rows : 512
Note: Simulation executed from .control section 
`;

export type MockSchematic = Schematic;
export const EMPTY_SCHEMATIC: Schematic = { components: [], wires: [] };

/** One runner case carrying the transient above. */
const ngspiceCase = () => ({
  exitCode: 0,
  stdout: NGSPICE_RC_LOWPASS,
  stderr: "",
  ms: 340,
  timedOut: false,
  oom: false,
  truncated: false,
});

/** A `RunnerOutcome` for `n` decks, which is what `POST /simulate` answers. */
export const ngspiceOutcome = (n: number) => ({
  compile: { ok: true, stdout: "", stderr: "", ms: 0 },
  cases: Array.from({ length: n }, ngspiceCase),
});

/**
 * `gradings.details` for a circuit answer: the visible stimuli carry the
 * waveforms the parser read out of the transient above, the hidden ones carry
 * none (they were never run in this mock), and the mode stays `manual` —
 * which is what a deployment without a container engine produces (D14).
 */
export function mockCircuitDetails(
  student: CircuitStudent,
  stimuli: CircuitStimulusLike[],
  schematic: MockSchematic,
): { fraction: number; details: Record<string, unknown> } {
  // The diagnostics are EXTRACTED from the answer, never invented: the mock
  // runs the same `extractNets` the grader does, so a screenshot shows the
  // sentence a student would really get.
  const netlist = extractNets(schematic, {
    commonGround: student.commonGround,
    palette: student.palette,
    supplies: student.supplies,
  });
  const ok = netlist.issues.length === 0 && netlist.counted > 0;
  const parsed = ok ? parseSimulation(student, ngspiceOutcome(student.visibleStimuli.length)) : [];
  let visibleSeen = 0;
  const details: StimulusDetail[] = stimuli.map((st) => {
    const visible = st.visible !== false;
    const read = visible && ok ? (parsed[visibleSeen++] ?? null) : null;
    return {
      name: st.name,
      visible,
      points: st.points,
      ok,
      // Nothing was compared when the netlist did not come out, so there is
      // no distance to report — `—`, not a number a teacher would trust.
      error: ok ? 0.012 : null,
      series: read?.series ?? null,
      expected: null,
      ...(ok ? {} : { reason: netlist.counted === 0 ? "not_run" : "floating_pin" }),
    };
  });
  const total = stimuli.reduce((sum, st) => sum + st.points, 0);
  return {
    fraction: ok ? 1 : 0,
    details: {
      mode: "manual",
      runner: ok ? "ok" : "none",
      netlist: {
        components: netlist.counted,
        nets: netlist.nets.length,
        issues: netlist.issues.map((i) => `${i.code}:${i.ref}`),
      },
      stimuli: details,
      earned: ok ? total : 0,
      total,
    },
  };
}

const SUM_TEMPLATE = `/* @@lock */
#include <stddef.h>
#include <stdio.h>

int somme(const int *t, size_t n) {
/* @@endlock */
    /* à compléter : l'opérateur [] est interdit */
    return 0;
/* @@lock */
}

int main(void) {
    int t[5] = {10, 20, 30, 40, 50};
    printf("%d\\n", somme(t, 5));
    return 0;
}
/* @@endlock */
`;

let questionSeq = 0;
export function makeQuestion(
  init: Omit<MockQuestion, "id" | "versions" | "draft" | "deletedAt" | "updatedAt"> & {
    config: Record<string, unknown>;
    explanation?: string;
    variables?: ParametersDraft | null;
    published?: { number: number; changeNote: string; daysAgo: number }[];
    draftChanges?: boolean;
    /**
     * A fixed id, outside the sequence: a question added after the others
     * were numbered, so that every `qN` the screenshots and the tests name
     * keeps pointing at the same question.
     */
    id?: string;
  },
): MockQuestion {
  const { config, explanation = "", variables = null, published = [], draftChanges = false, id, ...rest } = init;
  if (id === undefined) questionSeq += 1;
  const versions: MockVersion[] = published.map((v) => ({
    number: v.number,
    publishedAt: iso(-v.daysAgo * D),
    publishedBy: "u-me",
    changeNote: v.changeNote,
    deprecatedAt: null,
    deprecationNote: null,
    config,
    explanation,
    configVersion: 1,
    variables,
  }));
  return {
    ...rest,
    id: id ?? `q${questionSeq}`,
    deletedAt: null,
    updatedAt: iso(-(draftChanges ? 1 : (published.at(-1)?.daysAgo ?? 30)) * D),
    draft: { config, explanation, variables },
    versions,
  };
}

/** The essay of the mock: a rubric, a model answer and a limit of half a page. */
export const RICH_CONFIG: Record<string, unknown> = {
  configVersion: 2,
  prompt:
    "Expliquez en quelques phrases pourquoi une **récursion infinie** fait planter un programme C, " +
    "et ce que le système d'exploitation y voit.",
  rubric: "Ignorer l'orthographe. Un terme anglais correct compte.",
  // Structured criteria (ADR-118): the question is worth the sum of the weights, 4.
  criteria: [
    { id: "pq4n7c2k", title: "La pile est bornée", weight: 2, prompt: "Chaque appel empile un cadre, et la pile a une taille bornée. 1 point si un seul des deux est dit." },
    { id: "gx8r1m5d", title: "La page de garde", weight: 1, prompt: "Le dépassement touche une page non allouée, la page de garde." },
    { id: "sv3b9e6w", title: "Le signal", weight: 1, prompt: "Le noyau envoie SIGSEGV, le programme s'arrête." },
  ],
  reference:
    "Chaque appel empile un cadre (adresse de retour, variables locales). La pile ayant une " +
    "taille fixe, une récursion sans fin finit par écrire au-delà, dans une page de garde non " +
    "allouée : le processeur lève une faute de page que le noyau transforme en `SIGSEGV`.",
  maxChars: 1500,
  format: "markdown",
};

/**
 * An essay written before criteria (ADR-118): its whole barème is the free
 * rubric, points and common mistakes included. The editor offers "Convert to
 * criteria", which the mock answers with `mockEssayTarget`.
 */
export const RICH_LEGACY_CONFIG: Record<string, unknown> = {
  configVersion: 2,
  prompt: "Décrivez le rôle de la **pile** d'un programme C et ce qui se passe quand elle déborde.",
  rubric: [
    "Barème (10 points)",
    "",
    "- 4 pts : la pile garde un cadre par appel (adresse de retour, variables locales).",
    "- 3 pts : la pile a une taille bornée.",
    "- 3 pts : le débordement touche la page de garde, le noyau envoie `SIGSEGV`.",
    "",
    "Erreurs fréquentes : confondre pile et tas ; citer le signal sans dire d'où il vient.",
    "",
    "Ignorer l'orthographe.",
  ].join("\n"),
  criteria: [],
  maxChars: 2000,
  format: "markdown",
};

/**
 * The categorize question of the mock (docs/04 §4.13): the "C types" of
 * `mockups/categorize.html`. Three columns, eight targets and one distractor
 * (`string`, which C does not have). The ids are opaque, as the editor mints them.
 */
/**
 * ADR-138: a cloze whose dropdowns are shown as LABELS, in the pool
 * (`q-labels`) and in the student's attempt (item 13). Two groups, the types
 * and the formats, in a code fence, and a typed blank after it.
 */
export const CLOZE_LABELS_TEXT =
  "Complétez les déclarations et l'affichage.\n\n" +
  "```c\n" +
  "{{=int|char|double}} n = 42;\n" +
  "{{int|=char|double}} c = 'A';\n" +
  "{{int|char|=double}} x = 0.5;\n" +
  'printf("{{=%d|%c|%f}} {{%d|=%c|%f}} {{%d|%c|=%f}}\\n", n, c, x);\n' +
  "```\n\n" +
  "La fonction d'affichage est déclarée dans l'en-tête {{stdio.h|<stdio.h>}}.";

/**
 * Eight cards: the most the grading table gives a column each
 * (`CATEGORIZE_GRADING_MAX_COLUMNS`), so the mock's table shows them.
 */
export const CATEGORIZE_CONFIG: Record<string, unknown> = {
  configVersion: 1,
  prompt: "Classez chaque type C selon ce qu'il représente.",
  columns: [
    { id: "k3v8a1c2", label: "Entier", cards: ["m1x0q7ta", "m8n5c3ud"] },
    { id: "p7w2d5e9", label: "Virgule flottante", cards: ["m2t6e1vf", "m9y3f8wg"] },
    { id: "r5j8g1h4", label: "Pointeur", cards: ["m6u4h2xh", "m0i7j5yi", "m3o1k9zj"] },
  ],
  cards: [
    { id: "m1x0q7ta", text: "`int`" },
    { id: "m8n5c3ud", text: "`size_t`" },
    { id: "m2t6e1vf", text: "`double`" },
    { id: "m9y3f8wg", text: "`float`" },
    { id: "m6u4h2xh", text: "`char *`" },
    { id: "m0i7j5yi", text: "`void *`" },
    { id: "m3o1k9zj", text: "`int (*)(void)`" },
    { id: "m5p2l6ak", text: "`string`" },
  ],
  ordered: false,
  shuffleCards: true,
  shuffleColumns: false,
  policy: "inherit",
};

/** A student's partly right answer to {@link CATEGORIZE_CONFIG}, the one of the mockup. */
export const CATEGORIZE_ANSWER = {
  columns: {
    k3v8a1c2: ["m1x0q7ta", "m8n5c3ud", "m0i7j5yi"],
    p7w2d5e9: ["m2t6e1vf", "m9y3f8wg"],
    r5j8g1h4: ["m6u4h2xh", "m3o1k9zj", "m5p2l6ak"],
  },
};

/**
 * A categorize question past eight cards (ADR-128): the grading table gives
 * it one summary column, and a card is accepted from the answer panel.
 */
export const CATEGORIZE_BIG_CONFIG: Record<string, unknown> = {
  configVersion: 1,
  prompt: "Classez chaque fonction de la bibliothèque standard selon son en-tête.",
  columns: [
    { id: "hstdio01", label: "`stdio.h`", cards: ["fprintf1", "fscanf01", "fgets001"] },
    { id: "hstdlib1", label: "`stdlib.h`", cards: ["malloc01", "free0001", "qsort001"] },
    { id: "hstring1", label: "`string.h`", cards: ["strlen01", "memcpy01", "strcmp01"] },
  ],
  cards: [
    { id: "fprintf1", text: "`fprintf`" },
    { id: "fscanf01", text: "`fscanf`" },
    { id: "fgets001", text: "`fgets`" },
    { id: "malloc01", text: "`malloc`" },
    { id: "free0001", text: "`free`" },
    { id: "qsort001", text: "`qsort`" },
    { id: "strlen01", text: "`strlen`" },
    { id: "memcpy01", text: "`memcpy`" },
    { id: "strcmp01", text: "`strcmp`" },
    { id: "atoi0001", text: "`atoi`" },
  ],
  ordered: false,
  shuffleCards: true,
  shuffleColumns: false,
  policy: "per_item",
};

/** The right answer to {@link CATEGORIZE_BIG_CONFIG}, and a near miss: `memcpy` in `stdlib.h`, `atoi` placed there too. */
export const CATEGORIZE_BIG_RIGHT = {
  columns: {
    hstdio01: ["fprintf1", "fscanf01", "fgets001"],
    hstdlib1: ["malloc01", "free0001", "qsort001"],
    hstring1: ["strlen01", "memcpy01", "strcmp01"],
  },
};
export const CATEGORIZE_BIG_MISS = {
  columns: {
    hstdio01: ["fprintf1", "fscanf01", "fgets001"],
    hstdlib1: ["malloc01", "free0001", "qsort001", "memcpy01", "atoi0001"],
    hstring1: ["strlen01", "strcmp01"],
  },
};

/** A scene under ids of its own: the engine's examples number theirs, a starter must not share them. */
const reid = (scene: Scene, prefix: string, keep: (id: string) => boolean = () => true): Scene => {
  const id = (old: string) => `${prefix}${old.slice(1)}`;
  const nodes = scene.nodes.filter((n) => keep(n.id));
  const kept = new Set(nodes.map((n) => n.id));
  return {
    nodes: nodes.map((n) => ({ ...n, id: id(n.id) })),
    links: scene.links.filter((l) => kept.has(l.a) && kept.has(l.b)).map((l) => ({ ...l, id: id(l.id), a: id(l.a), b: id(l.b) })),
  };
};

/**
 * The diagram question of the mock (docs/04 §4.14): the class diagram of
 * `mockups/uml.html` as the reference, and its two abstractions as the
 * starter, under ids of their own.
 */
const DIAGRAM_STARTER = reid(EXAMPLES.class, "s", (id) => id === "n001" || id === "n002");
export const DIAGRAM_CONFIG: Record<string, unknown> = {
  configVersion: 1,
  prompt:
    "Complétez le **diagramme de classes** : un `Cercle` et un `Rectangle` sont des `Figure`, " +
    "chaque figure a une `Couleur`, et un `Dessin` contient des formes.",
  kind: "class",
  reference: reid(EXAMPLES.class, "r"),
  starter: DIAGRAM_STARTER,
  rubric: "- **1 pt** : les deux héritages vers `Figure`.\n- **1 pt** : la composition `Dessin` ◆— `Forme`, multiplicités comprises.",
};

/** A student's answer: the starter, a circle that inherits, and a rectangle not linked yet. */
export const DIAGRAM_ANSWER: DiagramAnswer = {
  scene: {
    nodes: [
      ...DIAGRAM_STARTER.nodes,
      { id: "a0000001", t: "class", x: 180, y: 460, name: "Cercle", body: ["- rayon : double", "---", "+ aire() : double"] },
      { id: "a0000002", t: "class", x: 520, y: 460, name: "Rectangle", body: ["- largeur : double", "- hauteur : double"] },
    ],
    links: [...DIAGRAM_STARTER.links, { id: "a0000003", type: "inh", a: "a0000001", b: "s002" }],
  },
};

/**
 * The blocks question of the mock (docs/04 §4.17): the warehouses of the
 * prototype, three visible and two hidden, and the wall follower as the
 * reference, which reaches every dock. The starter only works on the first
 * warehouse, which is the point: the student must read the sensors.
 */
const WALL_FOLLOWER = [
  {
    kind: "repeat_until_dock",
    body: [
      {
        kind: "if_sensor",
        sensor: "free",
        where: "front",
        then: [{ kind: "forward" }],
        else: [{ kind: "turn", dir: "right" }],
      },
    ],
  },
];
/**
 * The `logic` question (docs/04 §4.18): the majority of three inputs, its
 * expression the key, the IEC symbols. Its answers are drawn on the type's
 * own grid and routed by the canvas's own router, as the editor stores them.
 */
export const LOGIC_CONFIG: Record<string, unknown> = {
  configVersion: 1,
  prompt:
    "Un système de vote à trois juges allume le voyant $m$ quand **au moins deux** juges sur trois " +
    "appuient sur leur bouton $a$, $b$ ou $c$. Réalisez la fonction avec au plus six portes.",
  symbols: "iec",
  inputs: ["a", "b", "c"],
  outputs: [{ name: "m", expression: "a*b + a*c + b*c" }],
  palette: { kinds: ["AND", "OR", "NOT", "NAND", "NOR"], maxGates: 6 },
};

const logicPart = (id: string, kind: string, x: number, y: number, name: string) => ({
  id,
  kind,
  x,
  y,
  m: [1, 0, 0, 1] as [1, 0, 0, 1],
  name,
  value: "",
});
const pinEnd = (c: string, p: number) => ({ kind: "pin" as const, c, p });
const logicWires = (pairs: [string, number, string, number][]) =>
  pairs.map(([c1, p1, c2, p2], i) => ({ id: `w${i + 1}`, a: pinEnd(c1, p1), b: pinEnd(c2, p2), via: [], points: [] }));

/** Three ANDs into an OR: the majority, right on every row. */
export const LOGIC_ANSWER = {
  schematic: withRoutes(
    {
      components: [
        logicPart("c1", "IN", 100, 160, "a"),
        logicPart("c2", "IN", 100, 260, "b"),
        logicPart("c3", "IN", 100, 360, "c"),
        logicPart("c4", "OUT", 700, 260, "m"),
        logicPart("c5", "AND2", 300, 140, "U1"),
        logicPart("c6", "AND2", 300, 260, "U2"),
        logicPart("c7", "AND2", 300, 380, "U3"),
        logicPart("c8", "OR3", 520, 260, "U4"),
      ],
      wires: logicWires([
        ["c1", 0, "c5", 0],
        ["c1", 0, "c6", 0],
        ["c2", 0, "c5", 1],
        ["c2", 0, "c7", 0],
        ["c3", 0, "c6", 1],
        ["c3", 0, "c7", 1],
        ["c5", 2, "c8", 0],
        ["c6", 2, "c8", 1],
        ["c7", 2, "c8", 2],
        ["c8", 3, "c4", 0],
      ]),
    },
    LOGIC_IEC_LIBRARY,
  ),
};

/** The same circuit without its third AND: wrong on the one row where only b and c vote. */
export const LOGIC_PARTIAL_ANSWER = {
  schematic: withRoutes(
    {
      components: LOGIC_ANSWER.schematic.components.filter((c) => c.id !== "c7"),
      wires: LOGIC_ANSWER.schematic.wires
        .filter((w) => w.a.c !== "c7" && w.b.c !== "c7")
        .map((w) => ({ ...w, points: [] })),
    },
    LOGIC_IEC_LIBRARY,
  ),
};

/**
 * The sequential `logic` question (§4.18, phase 2): a divide-by-two, its
 * test vectors the key — the clock pulsed four times, `q` toggling from 0.
 */
export const LOGIC_SEQ_CONFIG: Record<string, unknown> = {
  configVersion: 1,
  prompt:
    "Réalisez un **diviseur de fréquence par deux** : la sortie $q$ change d'état à chaque front montant " +
    "de l'horloge $clk$. Les bascules partent de 0.",
  symbols: "iec",
  mode: "sequential",
  inputs: ["clk"],
  outputs: [{ name: "q" }],
  vectors: "clk q\n0   0\nC   1\nC   0\nC   1\nC   0\n",
  palette: { kinds: ["NOT", "DFF", "JKFF", "TFF"], maxGates: 2 },
};

/** A D flip-flop whose Q̄ feeds its D: right on every step. */
export const LOGIC_SEQ_ANSWER = {
  schematic: withRoutes(
    {
      components: [
        logicPart("c1", "IN", 100, 300, "clk"),
        logicPart("c2", "OUT", 600, 240, "q"),
        logicPart("c3", "DFF", 360, 260, "U1"),
      ],
      wires: logicWires([
        ["c1", 0, "c3", 1],
        ["c3", 3, "c3", 0],
        ["c3", 2, "c2", 0],
      ]),
    },
    LOGIC_IEC_LIBRARY,
  ),
};

export const BLOCKS_CONFIG: Record<string, unknown> = {
  configVersion: 1,
  prompt:
    "Le robot de l'entrepôt doit rejoindre le **quai de chargement** sans heurter un rayonnage. " +
    "Votre programme sera exécuté dans **plusieurs entrepôts** dont il ne connaît pas le plan : " +
    "il doit se servir de ses capteurs plutôt que compter les cases. Chaque déplacement consomme une unité de batterie.",
  world: { kind: "warehouse" },
  toolbox: ["forward", "turn", "repeat", "repeat_until_dock", "if_sensor"],
  starter: [{ kind: "repeat", times: 7, body: [{ kind: "forward" }] }],
  referenceSolution: WALL_FOLLOWER,
  cases: [
    { name: "Allée dégagée", map: ["..#..#..", "........", ">......D", "...#..#.", "........", "........"], battery: 40, visible: true, points: 1 },
    { name: "Rayonnage sur l'allée", map: ["......D.", ">..#....", "........", "........"], battery: 40, visible: true, points: 1 },
    { name: "Quai au nord", map: ["^...D", ".#.#.", "....."], battery: 20, visible: true, points: 1 },
    { name: "caché A", map: ["........", "..#..#..", "...#.#..", ">.##...D", "........"], battery: 60, visible: false, points: 1 },
    { name: "caché B", map: ["......", ".#..#.", ".....v", "...#..", "D....."], battery: 30, visible: false, points: 1 },
  ],
  allOrNothing: false,
};

/** A student's answer: the wall follower, the program that reaches every dock. */
export const BLOCKS_ANSWER: BlocksAnswer = { program: WALL_FOLLOWER as BlocksAnswer["program"] };
/** Straight ahead, eight cells: what counting cells gives — the first warehouse only. */
export const BLOCKS_STRAIGHT_ANSWER: BlocksAnswer = {
  program: [{ kind: "repeat", times: 8, body: [{ kind: "forward" }] }],
};

export const questions: MockQuestion[] = [
  makeQuestion({
    poolId: "p1",
    type: "code",
    internalName: "ptr-arith-01",
    categoryId: "k2",
    difficulty: 3,
    randomizable: false,
    concepts: seedConceptIds(["Pointeur", "Arithmétique des pointeurs"]),
    config: codeConfig(
      "Écrivez la fonction `somme` qui retourne la somme des `n` premiers éléments de `t`.\n\nL'opérateur d'indexation `[]` est **interdit** : utilisez l'arithmétique des pointeurs.",
      SUM_TEMPLATE,
      [
        { name: "cas nominal", stdin: "", expected: "150", visible: true },
        { name: "tableau vide", stdin: "", expected: "0", visible: false },
        { name: "valeurs négatives", stdin: "", expected: "-6", visible: false },
      ],
      "    int s = 0;\n    for (const int *p = t; p < t + n; p++) s += *p;\n    return s;\n",
    ),
    explanation:
      "`p + 1` avance d'un `int`, soit `sizeof(int)` octets. La boucle s'arrête quand le pointeur atteint `t + n`.",
    published: [
      { number: 1, changeNote: "Première version", daysAgo: 60 },
      { number: 2, changeNote: "Ajout d'un cas caché sur le tableau vide", daysAgo: 20 },
      { number: 3, changeNote: "Énoncé reformulé", daysAgo: 2 },
    ],
    draftChanges: true,
  }),
  makeQuestion({
    poolId: "p1",
    type: "mcq",
    internalName: "ptr-null-check",
    categoryId: "k1",
    difficulty: 2,
    randomizable: false,
    concepts: seedConceptIds(["Pointeur", "Sécurité"]),
    config: mcqConfig(
      "Soit `int *p;` déclaré dans une fonction, sans initialisation. Que vaut `p` ?",
      [
        ["`NULL`", false],
        ["Une valeur indéterminée : le lire est un comportement indéfini", true],
        ["`0` sur toute machine conforme à C17", false],
        ["L'adresse de la fonction englobante", false],
      ],
    ),
    explanation:
      "Une variable automatique n'est pas initialisée : `p` contient ce qui traînait sur la pile.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 21 }],
  }),
  makeQuestion({
    poolId: "p1",
    type: "short",
    internalName: "sizeof-ptr-64",
    categoryId: "k1",
    difficulty: 1,
    randomizable: false,
    concepts: seedConceptIds(["Pointeur", "sizeof"]),
    config: shortNumber(
      "Sur une machine 64 bits (LP64), que vaut `sizeof(int *)` ? Répondez en octets.",
      8,
      "octets",
    ),
    explanation: "Une adresse tient sur 64 bits, soit 8 octets, quel que soit le type pointé.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 40 }],
  }),
  makeQuestion({
    poolId: "p1",
    type: "cloze",
    internalName: "malloc-tableau",
    categoryId: "k3",
    difficulty: 3,
    randomizable: false,
    concepts: seedConceptIds(["Allocation dynamique", "Pointeur", "Fuite mémoire"]),
    /*
     * The question the rich cloze editor was built for: a dropdown inside a
     * TABLE cell. The `|` of the hole is exactly the character a markdown row
     * is split on, and it survives because the editor takes it out of the row
     * before the table lexer sees it (markdown/clozeHole.ts) and the domain
     * parser replaces the whole hole by a sentinel before markdown runs at all
     * (decision D5).
     */
    config: {
      configVersion: 2,
      text:
        "Pour allouer un tableau de `n` entiers on écrit `int *t = {{malloc|calloc}}(n * sizeof({{int}}));`, " +
        "puis on libère la mémoire avec {{=free|delete|dispose}}.\n\n" +
        // A list among the holes: the cloze text is markdown like any prompt
        // (issue #100), in the player, the review and the grading panel alike.
        "- une allocation ratée renvoie `NULL` ;\n" +
        "- un bloc se libère une seule fois.\n\n" +
        "| Fonction | Met la mémoire à zéro |\n" +
        "| -------- | --------------------- |\n" +
        "| `malloc` | {{oui|=non}}          |\n" +
        "| `calloc` | {{=oui|non}}          |",
      caseSensitive: false,
      shuffleOptions: true,
    },
    explanation: "`malloc` renvoie `void *` ; en C la conversion est implicite et le cast est inutile.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 12 }],
  }),
  // ADR-138: the dropdowns shown as LABELS (`CLOZE_LABELS_TEXT`).
  makeQuestion({
    id: "q-labels",
    poolId: "p1",
    type: "cloze",
    internalName: "types-et-formats",
    categoryId: "k1",
    difficulty: 2,
    randomizable: false,
    concepts: seedConceptIds(["Types"]),
    config: {
      configVersion: 2,
      text: CLOZE_LABELS_TEXT,
      caseSensitive: false,
      shuffleOptions: true,
      presentation: "labels",
    },
    explanation: "`%d` affiche un `int`, `%c` un `char` et `%f` un `double`.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 5 }],
  }),
  makeQuestion({
    poolId: "p1",
    type: "mcq",
    internalName: "array-decay",
    categoryId: "k4",
    difficulty: 3,
    randomizable: false,
    concepts: seedConceptIds(["Tableau", "Pointeur"]),
    config: mcqConfig(
      "Dans `void f(int t[10])`, que vaut `sizeof(t)` à l'intérieur de `f` sur une machine 64 bits ?",
      [
        ["40, la taille du tableau", false],
        ["8, la taille d'un pointeur", true],
        ["10, le nombre d'éléments", false],
        ["4, la taille d'un `int`", false],
      ],
    ),
    explanation: "Un paramètre tableau se convertit en pointeur : `int t[10]` y est exactement `int *t`.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 30 }],
    draftChanges: true,
  }),
  makeQuestion({
    poolId: "p1",
    type: "mcq",
    internalName: "fopen-modes",
    categoryId: "k5",
    difficulty: 2,
    randomizable: false,
    concepts: seedConceptIds(["Fichier"]),
    // The one MULTIPLE-answer question of the mock: two keys, so the scoring
    // card of the editor is shown whole — the policy, the answer limit and
    // the shuffling exception all live there and single mode hides two of
    // the three.
    config: mcqConfig(
      "Quels modes de `fopen` permettent d'écrire dans un fichier **sans** effacer son contenu ?",
      [
        ['`"a"`', true],
        ['`"a+"`', true],
        ['`"w"`', false],
        ['`"w+"`', false],
      ],
      { mode: "multiple", policy: "symmetric" },
    ),
    explanation:
      "`\"a\"` et `\"a+\"` écrivent à la fin du fichier ; `\"w\"` et `\"w+\"` le tronquent à l'ouverture.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 55 }],
  }),
  makeQuestion({
    poolId: "p1",
    type: "code",
    internalName: "strcpy-overflow",
    categoryId: "k4",
    difficulty: 4,
    randomizable: false,
    concepts: seedConceptIds(["Tableau", "Sécurité"]),
    config: codeConfig(
      "Le programme ci-dessous déborde d'un tampon. Corrigez-le sans changer la taille de `dest`.",
      "#include <stdio.h>\n#include <string.h>\n\nint main(void) {\n    char dest[8];\n    const char *src = \"bonjour tout le monde\";\n    strcpy(dest, src);\n    printf(\"%s\\n\", dest);\n    return 0;\n}\n",
      [{ name: "troncature", stdin: "", expected: "bonjour", visible: true }],
    ),
    explanation: "`strncpy` ne termine pas toujours la chaîne : il faut écrire le `\\0` soi-même.",
  }),
  // A parameterized question (ADR-056): the falling ball of the ADR, its
  // values drawn per attempt; the editor's Variables section and its five
  // draws (`mockDraws`), and the list's "Parameterized" pill.
  makeQuestion({
    id: "q-fall",
    poolId: "p2",
    type: "short",
    internalName: "chute-libre-planete",
    categoryId: "k6",
    difficulty: 2,
    randomizable: true,
    concepts: seedConceptIds(["Accéléromètre", "MRUA"]),
    config: {
      configVersion: 3,
      prompt:
        "L'accéléromètre d'une sonde mesure la chute libre d'une bille lâchée de [[h]] m, " +
        "sur une planète où $g = [[g]]\\,\\mathrm{m/s^2}$. Combien de temps dure la chute ? Répondez en secondes.",
      kind: "number",
      constraints: { min: 0, integer: false },
      prefilters: { trim: true, lowercase: true },
      placeholder: "s",
      matchers: [
        { kind: "number", value: "[[t]]", tolerance: 0.01, toleranceMode: "abs", unit: "s", unitRequired: false, points: 1 },
      ],
    },
    variables: {
      rows: [
        { name: "h", expr: "randint(10, 100)", format: "int" },
        { name: "g", expr: "choice([3.71, 9.81, 24.79])", format: ".2" },
        { name: "t", expr: "sqrt(2*h/g)", format: ".2" },
      ],
      condition: "t > 1.5",
    },
    explanation: "Un MRUA depuis le repos : $h = \\tfrac{1}{2} g t^2$, d'où $t = \\sqrt{2h/g} = [[t]]$ s.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 3 }],
  }),
  makeQuestion({
    poolId: "p2",
    type: "circuit",
    internalName: "filtre-capteur-rc",
    categoryId: "k6",
    difficulty: 3,
    randomizable: false,
    concepts: seedConceptIds(["Filtre", "Capteur", "Circuit RC"]),
    config: circuitConfig(
      "La sortie analogique du capteur est bruitée au-delà de quelques kilohertz. " +
        "Câblez entre l'entrée et la sortie du quadripôle un filtre **passe-bas** du " +
        "premier ordre, de fréquence de coupure 1 kHz.",
    ),
    explanation:
      "f = 1 / (2 π R C). Avec R = 1,59 kΩ et C = 100 nF, f ≈ 1 kHz. " +
      "La sortie se prend aux bornes du condensateur.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 9 }],
  }),
  makeQuestion({
    poolId: "p2",
    type: "short",
    internalName: "loi-ohm-led",
    categoryId: "k6",
    difficulty: 1,
    randomizable: false,
    concepts: seedConceptIds(["Électronique", "Résistance"]),
    config: shortNumber(
      "Une LED rouge (chute de 2,0 V) est alimentée en 5,0 V à travers une résistance de 200 Ω. Quel courant la traverse, en mA ?",
      15,
      "mA",
    ),
    explanation: "I = (5,0 − 2,0) / 200 = 15 mA.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 18 }],
  }),
  makeQuestion({
    poolId: "p2",
    type: "mcq",
    internalName: "i2c-adressage",
    categoryId: "k7",
    difficulty: 2,
    randomizable: false,
    concepts: seedConceptIds(["I2C", "Bus"]),
    config: mcqConfig(
      "Sur un bus I²C en adressage 7 bits, combien de périphériques distincts peut-on adresser au maximum ?",
      [
        ["128, moins les adresses réservées", true],
        ["127, l'adresse 0 étant interdite", false],
        ["256", false],
        ["Autant que de fils SDA disponibles", false],
      ],
    ),
    explanation: "7 bits donnent 128 adresses, dont seize sont réservées par la spécification.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 9 }],
  }),
  makeQuestion({
    poolId: "p2",
    type: "cloze",
    internalName: "adc-resolution",
    categoryId: "k6",
    difficulty: 3,
    randomizable: false,
    concepts: seedConceptIds(["Conversion analogique-numérique", "Mesure"]),
    config: {
      configVersion: 2,
      text: "Un convertisseur analogique-numérique de {{#12}} bits découpe sa pleine échelle en {{#4096}} paliers. Sous 3,3 V, un palier vaut environ {{#0.8:0.05}} mV.",
      caseSensitive: false,
      shuffleOptions: true,
    },
    explanation: "2^12 = 4096 paliers ; 3,3 V / 4096 ≈ 0,8 mV.",
  }),

  /*
   * `p3` — the pool this browser only READS (`poolMembers`). Its questions
   * exist so the read-only screen has something to show: without rows it is
   * an empty state, and an empty state shows none of the actions the role is
   * supposed to have taken away.
   */
  makeQuestion({
    poolId: "p3",
    type: "mcq",
    internalName: "ao-gain-inverseur",
    categoryId: "k8",
    difficulty: 2,
    randomizable: false,
    concepts: seedConceptIds(["Amplificateur", "Gain"]),
    config: mcqConfig(
      "Un montage inverseur a `R1 = 1 kΩ` en entrée et `R2 = 10 kΩ` en contre-réaction. Quel est son gain ?",
      [
        ["-10", true],
        ["+10", false],
        ["-0,1", false],
        ["+11", false],
      ],
    ),
    explanation: "Le gain d'un inverseur vaut `-R2 / R1`, soit -10.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 45 }],
  }),
  makeQuestion({
    poolId: "p3",
    type: "short",
    internalName: "ao-slew-rate",
    categoryId: "k8",
    difficulty: 3,
    randomizable: false,
    concepts: seedConceptIds(["Amplificateur"]),
    config: shortNumber(
      "Un AOP a un slew rate de 0,5 V/µs. Quelle est la durée minimale d'un front de 5 V ? Répondez en µs.",
      10,
      "µs",
    ),
    explanation: "5 V / 0,5 V·µs⁻¹ = 10 µs.",
    published: [
      { number: 1, changeNote: "Première version", daysAgo: 30 },
      { number: 2, changeNote: "Unité précisée dans l'énoncé", daysAgo: 8 },
    ],
  }),
  makeQuestion({
    poolId: "p3",
    type: "cloze",
    internalName: "filtre-rc-passe-bas",
    categoryId: "k9",
    difficulty: 2,
    randomizable: false,
    concepts: seedConceptIds(["Filtre", "Gain"]),
    config: {
      configVersion: 2,
      text: "Un RC série est un filtre {{passe-bas|passe-haut}} dont la fréquence de coupure vaut 1 / (2π{{RC}}).",
      caseSensitive: false,
      shuffleOptions: true,
    },
    explanation: "La sortie est prise aux bornes du condensateur : les hautes fréquences y tombent.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 16 }],
  }),
  makeQuestion({
    poolId: "p3",
    type: "mcq",
    internalName: "filtre-ordre-pente",
    categoryId: "k9",
    difficulty: 4,
    randomizable: false,
    concepts: seedConceptIds(["Filtre"]),
    config: mcqConfig("Quelle est la pente d'atténuation d'un filtre passif du second ordre ?", [
      ["-20 dB/décade", false],
      ["-40 dB/décade", true],
      ["-6 dB/octave", false],
      ["-3 dB/décade", false],
    ]),
    explanation: "Chaque ordre ajoute -20 dB/décade ; le second ordre en donne -40.",
  }),
  /*
   * The `codeimage` question (ADR-021). Its target is set: the editor shows
   * it, and "Try the reference solution" answers through `tryAnswer` with the
   * picture the reference draws. Published, and spliced seventh by
   * `itemSource` (`evaluation.ts`), so the grading table has one to show.
   * Last in the list, so the ids of the questions above do not move.
   */
  makeQuestion({
    poolId: "p1",
    type: "codeimage",
    internalName: "carres-concentriques",
    categoryId: "k4",
    difficulty: 2,
    randomizable: false,
    concepts: seedConceptIds(["Boucle", "Image"]),
    config: codeimageConfig(),
    explanation: "La distance au bord le plus proche est min(x, y, 15 − x, 15 − y).",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 4 }],
  }),
  /*
   * The `rich` question, an essay graded by hand (issue #192). Last in the
   * list for the reason `codeimage` is; `itemSource` in `evaluation.ts`
   * splices it into the evaluations so the grading panel has one to show.
   */
  makeQuestion({
    poolId: "p1",
    type: "rich",
    internalName: "redaction-pile",
    categoryId: "k1",
    difficulty: 3,
    randomizable: false,
    concepts: seedConceptIds(["Pile", "Adresse (mémoire)"]),
    config: RICH_CONFIG,
    explanation: "La pile est bornée : une récursion sans fin finit par toucher la page de garde.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 6 }],
  }),
  /*
   * The `categorize` question (docs/04 §4.13), last for the reason `rich` is;
   * `itemSource` in `evaluation.ts` splices it into the evaluations too.
   */
  makeQuestion({
    poolId: "p1",
    type: "categorize",
    internalName: "types-c-classement",
    categoryId: "k1",
    difficulty: 1,
    randomizable: false,
    concepts: seedConceptIds(["Types"]),
    config: CATEGORIZE_CONFIG,
    explanation: "`string` n'existe pas en C : une chaîne est un tableau de `char`.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 5 }],
  }),
  /*
   * The `diagram` question (docs/04 §4.14), last for the reason `rich` is;
   * `itemSource` in `evaluation.ts` splices it into the evaluations too.
   */
  makeQuestion({
    poolId: "p1",
    type: "diagram",
    internalName: "figures-diagramme-classes",
    categoryId: "k1",
    difficulty: 2,
    randomizable: false,
    concepts: seedConceptIds(["UML", "Héritage", "Diagramme de classes"]),
    config: DIAGRAM_CONFIG,
    explanation: "`Figure` réalise `Forme` ; `Cercle` et `Rectangle` en héritent.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 3 }],
  }),
  /*
   * The `blocks` question (docs/04 §4.17), under an id of its own so the
   * numbered ones after it keep theirs; `itemSource` in `evaluation.ts`
   * splices it into the evaluations after the diagram.
   */
  makeQuestion({
    id: "q-blocks",
    poolId: "p1",
    type: "blocks",
    internalName: "robot-entrepot-capteurs",
    categoryId: "k1",
    difficulty: 2,
    randomizable: false,
    concepts: seedConceptIds(["Boucle"]),
    config: BLOCKS_CONFIG,
    explanation: "Longer le mur à droite mène au quai quelle que soit la disposition des rayonnages.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 2 }],
  }),
  /*
   * The `logic` question (docs/04 §4.18), under an id of its own, appended
   * to the closed evaluation like the blocks one (`mock/grading.ts`).
   */
  makeQuestion({
    id: "q-logic",
    poolId: "p1",
    type: "logic",
    internalName: "vote-majorite-trois-juges",
    categoryId: "k1",
    difficulty: 2,
    randomizable: false,
    concepts: [],
    // Keyed by the teacher's majority drawn as the reference (same truth table as its expression):
    // the editor, the review and the grading panel show the circuit. Parsed, as the API stores it.
    config: logicServer.configSchema.parse({ ...LOGIC_CONFIG, keyFrom: "reference", reference: LOGIC_ANSWER.schematic }),
    explanation: "La sortie vaut 1 dès que deux entrées valent 1 : $m = ab + ac + bc$, trois ET et un OU.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 1 }],
  }),
  /* The sequential `logic` question (§4.18, phase 2): in no evaluation, the editor's and the attempt's last item. */
  makeQuestion({
    id: "q-logic-seq",
    poolId: "p1",
    type: "logic",
    internalName: "diviseur-par-deux",
    categoryId: "k1",
    difficulty: 2,
    randomizable: false,
    concepts: [],
    config: logicServer.configSchema.parse({ ...LOGIC_SEQ_CONFIG, reference: LOGIC_SEQ_ANSWER.schematic }),
    explanation: "Une bascule D dont $\\bar{Q}$ revient sur $D$ change d'état à chaque front.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 1 }],
  }),
  /*
   * An essay from before criteria (ADR-118), its barème in the rubric: the
   * editor's "Convert to criteria". Under an id of its own, last, so no id
   * above moves.
   */
  makeQuestion({
    id: "q-rich-legacy",
    poolId: "p1",
    type: "rich",
    internalName: "pile-bareme-libre",
    categoryId: "k1",
    difficulty: 2,
    randomizable: false,
    concepts: seedConceptIds(["Pile"]),
    config: RICH_LEGACY_CONFIG,
    explanation: "",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 30 }],
  }),
  /* Past eight cards (ADR-128): appended to the closed evaluation only (`mock/grading.ts`). Last, so no id above moves. */
  makeQuestion({
    id: "q-sort-big",
    appendedOnly: true,
    poolId: "p1",
    type: "categorize",
    internalName: "en-tetes-bibliotheque",
    categoryId: "k1",
    difficulty: 2,
    randomizable: false,
    concepts: [],
    config: CATEGORIZE_BIG_CONFIG,
    explanation: "`atoi` est déclarée dans `stdlib.h` ; elle ne fait pas partie du classement.",
    published: [{ number: 1, changeNote: "Première version", daysAgo: 1 }],
  }),
];

/**
 * Three questions kept after a poll, in the personal pool. The last one was
 * an opinion poll: no key, so it runs a poll again and never an evaluation
 * (`keyless`, ADR-014 addenda item 6).
 */
questions.push(
  makeQuestion({
    poolId: "p0",
    type: "mcq",
    internalName: "Que vaut sizeof(char) en C ?",
    categoryId: null,
    difficulty: 2,
    randomizable: false,
    concepts: [],
    config: mcqConfig("Que vaut `sizeof(char)` en C, quelle que soit l'architecture ?", [
      ["`1`", true],
      ["`2`", false],
      ["`4`", false],
      ["Cela dépend de l'architecture", false],
    ]),
    published: [{ number: 1, changeNote: "", daysAgo: 20 }],
  }),
  makeQuestion({
    poolId: "p0",
    type: "short",
    internalName: "Combien de bits dans un octet ?",
    categoryId: null,
    difficulty: 1,
    randomizable: false,
    concepts: [],
    config: shortNumber("Combien de bits dans un octet ?", 8),
    published: [{ number: 1, changeNote: "", daysAgo: 9 }],
  }),
  makeQuestion({
    poolId: "p0",
    type: "mcq",
    internalName: "Le rythme des laboratoires vous convient-il ?",
    categoryId: null,
    difficulty: 1,
    randomizable: false,
    concepts: [],
    config: mcqConfig("Le rythme des laboratoires vous convient-il ?", [
      ["Trop lent", false],
      ["Juste bien", false],
      ["Trop rapide", false],
    ]),
    published: [{ number: 1, changeNote: "", daysAgo: 2 }],
  }),
);

/**
 * One published version is deprecated, like one question is unpublished: the
 * amber badge of the pool table, of the evaluation's question picker and of
 * its item table is then a state of the data rather than a prop.
 */
const deprecated = questions.find((q) => q.internalName === "fopen-modes")?.versions.at(-1);
if (deprecated) {
  deprecated.deprecatedAt = iso(-3 * D);
  deprecated.deprecationNote = "Remplacée par une question sur les modes binaires.";
}

/** `?many=1`: a pool long enough to need the cursor and the "load more" row. */
function inflatePool() {
  const topics = [
    ["boucles", "Une boucle `for` qui compte à rebours", "Boucle"],
    ["chaines", "Longueur d'une chaîne sans `strlen`", "Chaîne de caractères"],
    ["structs", "Taille d'une structure alignée", "Structure"],
    ["recursion", "Factorielle récursive", "Récursivité"],
    ["makefile", "Une règle implicite de `make`", "Makefile"],
    ["bits", "Masquage d'un bit de poids faible", "Opérations bit à bit"],
  ];
  for (let i = 0; i < 60; i += 1) {
    const [tag, title, concept] = topics[i % topics.length]!;
    questions.push(
      makeQuestion({
        poolId: "p1",
        type: (["mcq", "short", "cloze", "code"] as const)[i % 4]!,
        internalName: `${tag}-${String(i + 1).padStart(2, "0")}`,
        categoryId: categories[i % 5]!.id,
        difficulty: (i % 5) + 1,
        randomizable: false,
        concepts: seedConceptIds([concept!]),
        config:
          i % 4 === 0
            ? mcqConfig(`${title} — que se passe-t-il ?`, [
                ["Le programme compile et affiche la bonne valeur", true],
                ["Le programme ne compile pas", false],
              ])
            : i % 4 === 1
              ? shortNumber(`${title} — combien d'itérations ?`, 10 + i)
              : i % 4 === 2
                ? {
                    configVersion: 2,
                    text: `${title} : le compteur vaut {{#${i}}} à la sortie.`,
                    caseSensitive: false,
                    shuffleOptions: true,
                  }
                : codeConfig(`${title}`, SUM_TEMPLATE, [
                    { name: "cas nominal", stdin: "", expected: "150", visible: true },
                  ]),
        published: [{ number: 1, changeNote: "Première version", daysAgo: (i % 40) + 1 }],
      }),
    );
  }
}

/** `?empty=1`: one pool with nothing in it, so the empty states are reachable. */
function stripPool() {
  questions.length = 0;
  categories.length = 0;
  pools.length = 0;
  for (const key of Object.keys(poolMembers)) delete poolMembers[key];
  notifications.length = 0;
  for (const key of Object.keys(coursePools)) coursePools[key] = [];
  readLinks.clear();
  mySubscriptions.clear();
  for (const key of Object.keys(subscriberNames)) delete subscriberNames[key];
}

/**
 * `?notify=1`: a student joins PRG1-2026 shortly after the page loads — the
 * folded entry is bumped (count + 1, a fresh `createdAt`, unread again), and
 * the fake stream sends the `notifications` hint, so the toast of the App
 * channel can be seen without a backend (`index.ts`).
 */
export function arriveNotification(): void {
  const index = notifications.findIndex((n) => n.id === "n3");
  if (index < 0) return;
  const [entry] = notifications.splice(index, 1);
  if (entry?.payload.kind !== "student_joined") return;
  notifications.unshift({
    ...entry,
    payload: { ...entry.payload, count: entry.payload.count + 1 },
    createdAt: new Date().toISOString(),
    readAt: null,
  });
}

/** `?many=1`: an inbox the badge cannot count on one hand. */
function inflateNotifications() {
  for (let i = 0; i < 12; i += 1) {
    notifications.push({
      id: `n${i + 10}`,
      payload: {
        kind: "pool_shared",
        poolId: "p1",
        poolName: `Banque ${i + 1}`,
        role: i % 2 === 0 ? "reader" : "contributor",
        byName: i % 3 === 0 ? "Grace Hopper" : "Ada Lovelace",
      },
      createdAt: iso(-(i + 1) * H),
      readAt: null,
    });
  }
  notifications.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

if (flags.many) {
  inflatePool();
  inflateNotifications();
}
if (flags.empty) stripPool();

/**
 * The questions this browser's teacher starred (F-POOL-10): a personal set,
 * so one `Set` for the one user the mock plays. Three of `p1` to start with —
 * one of them a draft, so the picker's "Add favourites" has something to skip.
 */
export const stars = new Set<string>(
  questions
    .filter((q) => ["ptr-arith-01", "malloc-tableau", "strcpy-overflow"].includes(q.internalName))
    .map((q) => q.id),
);

// --- Views -----------------------------------------------------------------

const liveQuestions = (poolId: string) => questions.filter((q) => q.poolId === poolId);

/** The caller's own seat on a pool; the owner account always has one. */
const myMembership = (poolId: string): MockMember | undefined =>
  (poolMembers[poolId] ?? []).find((m) => m.userId === (me?.id ?? "u-me"));

/** The owner's member row, or this browser's teacher on a pool it just created. */
const poolOwner = (pool: MockPool): { givenName: string; familyName: string } | null =>
  (poolMembers[pool.id] ?? []).find((m) => m.userId === pool.ownerId) ??
  (pool.ownerId === (me?.id ?? "u-me") && me ? me : null);

/**
 * The pool list's "Used" (ADR-013 §7), answered by the evaluation mock, which
 * holds the items and the attempts. It registers the answer rather than this
 * file importing it: `evaluation.ts` imports this file and seeds its
 * evaluations from `questions` while it loads, so importing it back makes it
 * run first whenever this file is the entry (`contract.test.ts`) and read
 * `questions` before it exists.
 */
let usedByStudents: (questionId: string) => boolean = () => false;
export function registerUsedProbe(probe: (questionId: string) => boolean): void {
  usedByStudents = probe;
}

/** The visibility the API derives: published, else shared when someone else holds a seat, else private. */
const derivedVisibility = (pool: MockPool): "private" | "shared" | "public" =>
  pool.isPublic
    ? "public"
    : (poolMembers[pool.id] ?? []).some((m) => m.userId !== pool.ownerId)
      ? "shared"
      : "private";

export const poolSummary = (pool: MockPool) => {
  const owner = poolOwner(pool);
  const live = liveQuestions(pool.id).filter((q) => !q.deletedAt);
  // The server sends the caller's EFFECTIVE role; a pool with no member row
  // at all is one this browser just created, so it is theirs. The mock plays
  // no Super Powers, so the held role is the same.
  const role =
    myMembership(pool.id)?.role ?? (pool.ownerId === (me?.id ?? "u-me") ? "owner" : "reader");
  return {
    ...pool,
    visibility: derivedVisibility(pool),
    questionCount: live.length,
    usedCount: live.filter((q) => usedByStudents(q.id)).length,
    role,
    heldRole: role,
    ownerName: owner ? `${owner.givenName} ${owner.familyName}` : "—",
    ownerGivenName: owner?.givenName ?? "",
    ownerFamilyName: owner?.familyName ?? "",
    ownerAvatarUrl: null,
    memberCount: (poolMembers[pool.id] ?? []).filter((m) => m.userId !== pool.ownerId).length,
    domainFr: pool.domainFr ?? "",
    domainEn: pool.domainEn ?? "",
    subscriberCount: pool.isPublic ? (subscriberNames[pool.id] ?? []).length + (mySubscriptions.has(pool.id) ? 1 : 0) : 0,
    subscription: subscriptionState({
      isPublic: pool.isPublic,
      isOwner: pool.ownerId === (me?.id ?? "u-me"),
      memberRole: myMembership(pool.id)?.role ?? null,
      subscribed: mySubscriptions.has(pool.id),
    }),
  };
};

/** "My pools" (ADR-095): owned, sat on, drawn by a course, or subscribed to. */
const onMyShelf = (pool: MockPool): boolean =>
  pool.ownerId === (me?.id ?? "u-me") ||
  myMembership(pool.id) !== undefined ||
  mySubscriptions.has(pool.id) ||
  Object.values(coursePools).some((ids) => ids.includes(pool.id));

interface TreeNode extends MockCategory {
  children: TreeNode[];
}

const categoryTree = (poolId: string): TreeNode[] => {
  const nodes = new Map<string, TreeNode>();
  const rows = categories
    .filter((c) => c.poolId === poolId)
    .sort((a, b) => a.position - b.position);
  for (const row of rows) nodes.set(row.id, { ...row, children: [] });
  const roots: TreeNode[] = [];
  for (const row of rows) {
    const node = nodes.get(row.id)!;
    const parent = row.parentId ? nodes.get(row.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
};

/** A reader's order of concepts, the server's `byLabel`: by label, then id. */
const byRefLabel = (a: { label: string; id: string }, b: { label: string; id: string }) =>
  a.label.localeCompare(b.label) || a.id.localeCompare(b.id);

/**
 * The pool's concepts counted with their narrower ones (ADR-116 §1): the
 * server's `conceptMap` over the live questions' links (a merged concept
 * followed, as the server's merge rewrites them) and the vocabulary's
 * broader edges, each node with its concept as the reader sees it.
 */
const poolConceptNodes = (poolId: string) => {
  const links = liveQuestions(poolId)
    .filter((q) => !q.deletedAt)
    .flatMap((q) => conceptRefs(q.concepts).map((c) => ({ question: q.id, concept: c.id })));
  const map = conceptMap(links, broaderEdges());
  const refs = new Map(conceptRefs(map.nodes.map((n) => n.id)).map((c) => [c.id, c]));
  return { nodes: map.nodes.map((n) => ({ ...n, concept: refs.get(n.id)! })), broader: map.broader };
};

/**
 * `PoolDetail.concepts`: the concepts the pool's live questions use, each
 * with its covered count (ADR-116 §8), by label then id as the server.
 */
const poolConcepts = (poolId: string) =>
  poolConceptNodes(poolId)
    .nodes.filter((n) => n.linked)
    .map((n) => ({ concept: n.concept, count: n.covered }))
    .sort((a, b) => byRefLabel(a.concept, b.concept));

// --- The LLM review (ADR-060): two remarks on ptr-null-check, ptr-arith-01
// clean; the pool `p1` asked for the night's review. `?empty=1`: none.
const reviewedPools = new Set<string>(flags.empty ? [] : ["p1"]);
const reviews = new Map<string, QuestionReview>(
  flags.empty
    ? []
    : [
        [
          "q2",
          {
            versionNumber: 1,
            state: "findings",
            reviewedAt: iso(-8 * H),
            findings: [
              {
                severity: "warn",
                path: "prompt",
                message: "L'énoncé ne dit pas si `p` est une variable locale ou globale ; une globale serait initialisée à NULL, et le choix A deviendrait juste.",
                fix: { from: "déclaré dans une fonction", to: "déclaré localement dans une fonction" },
              },
              {
                severity: "notice",
                path: "explanation",
                message: "Accord : « indéterminé » devrait être « indéterminée » (une valeur).",
                fix: { from: "valeur indéterminé ", to: "valeur indéterminée " },
              },
            ],
          },
        ],
        ["q1", { versionNumber: 3, state: "clean", reviewedAt: iso(-8 * H), findings: [] }],
      ],
);
/** The review of the latest published version, if it is the one reviewed. */
const reviewOfLatest = (q: MockQuestion): QuestionReview | null => {
  const review = reviews.get(q.id);
  return review && review.versionNumber === q.versions.at(-1)?.number ? review : null;
};
const reviewPillOf = (q: MockQuestion) => {
  const review = reviewOfLatest(q);
  return review ? reviewPill(review.state, review.findings) : null;
};

// --- Reports on a question (issue #680): one open report from a colleague on
// ptr-null-check, one already resolved. `?empty=1`: none. The mock user writes
// in every pool, so it sees all of them and may resolve.
interface MockReport {
  id: string;
  questionId: string;
  reporterName: string | null;
  mine: boolean;
  message: string;
  createdAt: string;
  resolvedAt: string | null;
  resolvedByName: string | null;
  resolution: string;
}
const reportsOf = new Map<string, MockReport[]>(
  flags.empty
    ? []
    : [
        [
          "q1",
          [
            {
              id: "00000000-0000-4000-8000-0000000000a1",
              questionId: "q1",
              reporterName: "Marc Dupont",
              mine: false,
              message: "La réponse B est aussi correcte si le pointeur est initialisé à NULL.",
              createdAt: iso(-3 * H),
              resolvedAt: null,
              resolvedByName: null,
              resolution: "",
            },
            {
              id: "00000000-0000-4000-8000-0000000000a2",
              questionId: "q1",
              reporterName: "Lea Rochat",
              mine: false,
              message: "Faute de frappe dans l'énoncé.",
              createdAt: iso(-48 * H),
              resolvedAt: iso(-40 * H),
              resolvedByName: "Yves Chevallier",
              resolution: "Corrigé, merci.",
            },
          ],
        ],
      ],
);
const openReportsOf = (q: MockQuestion) => (reportsOf.get(q.id) ?? []).filter((r) => !r.resolvedAt).length;

const questionRow = (q: MockQuestion) => ({
  id: q.id,
  type: q.type,
  internalName: q.internalName,
  difficulty: q.difficulty,
  concepts: conceptRefs(q.concepts),
  categoryId: q.categoryId,
  latestNumber: q.versions.at(-1)?.number ?? null,
  hasDraftChanges:
    q.versions.length === 0 ||
    JSON.stringify(q.versions.at(-1)!.config) !== JSON.stringify(q.draft.config),
  updatedAt: q.updatedAt,
  deprecated: q.versions.at(-1)?.deprecatedAt !== null && q.versions.length > 0,
  deletedAt: q.deletedAt,
  keyless: isKeyless(q),
  starred: stars.has(q.id) && q.deletedAt === null,
  randomizable: q.randomizable,
  review: reviewPillOf(q),
  openReports: openReportsOf(q),
});

/**
 * The latest published version holds no key: a question kept after an
 * opinion poll. Polls only — the API refuses it in an evaluation.
 */
export function isKeyless(q: MockQuestion): boolean {
  const latest = q.versions.at(-1);
  if (!latest) return false;
  const config = latest.config as Record<string, unknown>;
  if (q.type === "mcq") {
    return !((config.choices ?? []) as { correct: boolean }[]).some((c) => c.correct);
  }
  if (q.type === "short") return ((config.matchers ?? []) as unknown[]).length === 0;
  return false;
}

const questionMeta = (q: MockQuestion) => ({
  id: q.id,
  poolId: q.poolId,
  type: q.type,
  internalName: q.internalName,
  categoryId: q.categoryId,
  difficulty: q.difficulty,
  randomizable: q.randomizable,
  concepts: conceptRefs(q.concepts),
  createdBy: "u-me",
  originQuestionId: null,
  deletedAt: q.deletedAt,
  updatedAt: q.updatedAt,
});

export const versionRow = (v: MockVersion) => ({
  number: v.number,
  publishedAt: v.publishedAt,
  publishedBy: v.publishedBy,
  changeNote: v.changeNote,
  deprecatedAt: v.deprecatedAt,
  deprecationNote: v.deprecationNote,
});

/** What the editor loads: the meta, the draft, the versions and the latest one. */
export const questionDetail = (q: MockQuestion) => ({
  meta: questionMeta(q),
  draft: {
    config: q.draft.config,
    explanation: q.draft.explanation,
    variables: q.draft.variables,
    configVersion: 1,
    updatedAt: q.updatedAt,
    valid: draftIssues(q).length === 0,
  },
  versions: q.versions.map(versionRow),
  latestPublished: q.versions.length ? versionRow(q.versions.at(-1)!) : null,
  keyless: isKeyless(q),
  review: reviewOfLatest(q),
});

/** Only these types vary the default weight. Keep the hand-picked weights
 * of seeded scenes separate from edits made through the mock API. */
type WeightedType = Pick<AnyQuestionTypeServer, "configSchema" | "defaultPoints">;
const weightedTypes: Partial<Record<MockQuestion["type"], WeightedType>> = {
  code: { configSchema: CodeConfig, defaultPoints: defaultCodePoints },
  blocks: blocksServer,
  circuit: circuitServer,
  cloze: clozeServer,
  rich: richServer,
};

export function itemDefaultPoints(type: MockQuestion["type"], config: Record<string, unknown>): number {
  const server = weightedTypes[type];
  if (!server) return 1;
  // Unlike the API, this mock does not draw a parameterized instance here.
  // A template requiring substitution before validation keeps one point.
  const parsed = server.configSchema.safeParse(config);
  return parsed.success ? server.defaultPoints(parsed.data) : 1;
}

/** The types whose own schema and publication gate the mock runs as they stand. */
const SCHEMA_CHECKED: Partial<Record<MockQuestion["type"], AnyQuestionTypeServer>> = {
  diagram: diagramServer,
  blocks: blocksServer,
  logic: logicServer,
};

/**
 * A deliberately small stand-in for `configSchema.parse` (decision D16): it
 * catches the mistakes a teacher actually makes on these screens, so the
 * "publication refused" path is reachable in the mock.
 */
export function draftIssues(
  q: MockQuestion,
  options: { keyOptional?: boolean } = {},
): ZodIssueLite[] {
  const config = q.draft.config as Record<string, unknown>;
  const out: ZodIssueLite[] = [];
  const prompt = typeof config.prompt === "string" ? config.prompt : "";
  if (q.type !== "cloze" && prompt.trim() === "") {
    out.push({ path: ["prompt"], code: "too_small", message: "Too small", origin: "string", limit: 1 });
  }
  if (q.type === "mcq") {
    const choices = (config.choices ?? []) as { text: string; correct: boolean }[];
    // An opinion poll asks without a key (`keylessConfigSchema`, ADR-014).
    if (!options.keyOptional && !choices.some((c) => c.correct)) {
      out.push({ path: ["choices"], code: "custom", message: "mcq.no_correct_choice" });
    }
    if (config.mode === "single" && choices.filter((c) => c.correct).length > 1) {
      out.push({ path: ["choices"], code: "custom", message: "mcq.single_needs_one" });
    }
    // A cap below the key set makes the full mark unreachable. The editor
    // says so at the keystroke; this is the SERVER's copy of it, so the mock
    // answers a save the way the API does.
    if (
      typeof config.maxSelections === "number" &&
      config.maxSelections < choices.filter((c) => c.correct).length
    ) {
      out.push({ path: ["maxSelections"], code: "custom", message: "mcq.max_below_correct" });
    }
    choices.forEach((choice, i) => {
      if (choice.text.trim() === "") {
        out.push({
          path: ["choices", String(i), "text"],
          code: "too_small",
          message: "Too small",
          origin: "string",
          limit: 1,
        });
      }
    });
  }
  if (q.type === "categorize") {
    const { columns, cards } = config as unknown as CategorizeConfig;
    const empty = (path: string[]) => out.push({ path, code: "too_small", message: "Too small", origin: "string", limit: 1 });
    columns.forEach((column, i) => column.label === "" && empty(["columns", String(i), "label"]));
    cards.forEach((card, i) => card.text === "" && empty(["cards", String(i), "text"]));
    if (!columns.some((column) => column.cards.length > 0)) {
      out.push({ path: ["columns"], code: "custom", message: "categorize.no_target" });
    }
  }
  const server = SCHEMA_CHECKED[q.type];
  if (server) {
    // The type's own gate: its custom schema keys (a map, a battery), or,
    // once the schema passes, what publication asks beyond it.
    const parsed = server.configSchema.safeParse(config);
    const found = parsed.success
      ? (server.publicationIssues?.(parsed.data) ?? [])
      : parsed.error.issues.filter((issue) => issue.code === "custom");
    for (const issue of found) out.push({ path: issue.path.map(String), code: "custom", message: issue.message });
  }
  if (q.type === "cloze") {
    const parse = parseCloze(String(config.text ?? ""));
    if (parse.blanks.length === 0) {
      out.push({ path: ["text"], code: "custom", message: "cloze.no_blank" });
    }
  }
  return out;
}

/**
 * The table's own mistakes the mock can see without an evaluator: a name
 * the domain refuses (`isVariableName`, mathjs-free), an empty expression.
 * The API says much more (`validateParameters`); this is enough to put an
 * issue on a row.
 */
function variablesIssues(variables: ParametersDraft | null): ZodIssueLite[] {
  return (variables?.rows ?? []).flatMap((row) => [
    ...(isVariableName(row.name)
      ? []
      : [{ path: ["variables", row.name], code: "custom" as const, message: "parameters.bad_name" }]),
    ...(row.expr.trim() === ""
      ? [{ path: ["variables", row.name], code: "custom" as const, message: "parameters.empty_expression" }]
      : []),
  ]);
}

/** Every `[[name]]` of a text replaced by its value; an unknown name stays as written. */
export const fillText = (text: string, byName: Record<string, string>): string =>
  text.replace(/\[\[\s*([A-Za-z_]\w*)\s*\]\]/g, (all, name: string) => byName[name] ?? all);

/** {@link fillText} on every string of a JSON value: a template made an instance. */
export const fillVariables = <T,>(json: T, byName: Record<string, string>): T =>
  JSON.parse(JSON.stringify(json), (_k, v: unknown) => (typeof v === "string" ? fillText(v, byName) : v)) as T;

/**
 * `POST /questions/:id/draft/instances` (ADR-056 §8), without mathjs: the
 * web bundle never carries the evaluator, and neither does its mock. Five
 * canned draws of the falling ball (`h`, `g`, and `t` computed from them);
 * any other variable reads its draw's number. Each `[[name]]` of the draft
 * is replaced, then the instance goes through the same stand-ins as the
 * preview.
 */
function mockDraws(q: MockQuestion): DraftInstances {
  const variables = q.draft.variables;
  if (variables === null || variables.rows.length === 0) return { instances: [], issues: [] };
  const issues = variablesIssues(variables);
  if (issues.length > 0) return { instances: [], issues };
  const FALLS: [number, number][] = [[42, 9.81], [87, 3.71], [40, 24.79], [63, 9.81], [30, 3.71]];
  const instances = FALLS.map(([h, g], seed) => {
    const known: Record<string, string> = { h: String(h), g: g.toFixed(2), t: Math.sqrt((2 * h) / g).toFixed(2) };
    const values = variables.rows.map((row) => ({ name: row.name, value: known[row.name] ?? String(seed + 1) }));
    const byName = Object.fromEntries(values.map((v) => [v.name, v.value]));
    const config = fillVariables(q.draft.config, byName);
    const parsed = q.type === "short" ? shortServer.configSchema.safeParse(config) : null;
    // The instance as a question of its own: the key hooks read its config, never the template's.
    const instance: MockQuestion = { ...q, versions: [], draft: { ...q.draft, config } };
    const solution = parsed?.success
      ? shortServer.toSolution(parsed.data, { seed: 0, itemId: q.id, shuffle: false })
      : solutionOf(instance);
    return {
      seed,
      values,
      student: studentView(q, config),
      solution: studentSolutionOf(instance, solution),
      itemPoints: 1,
      explanation: fillText(q.draft.explanation, byName),
    };
  });
  return { instances, issues: [] };
}

/** `toStudent`, as the server's registry would do it (seed 0, no shuffle). */
export function studentView(q: MockQuestion, config: Record<string, unknown>): unknown {
  switch (q.type) {
    case "brainstorm":
      return brainstormServer.toStudent(config as BrainstormConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "mcq": {
      const choices = (config.choices ?? []) as { text: string }[];
      return {
        prompt: config.prompt,
        choices: choices.map((c, id) => ({ id, text: c.text })),
        mode: config.mode,
        ...(config.maxSelections === undefined ? {} : { maxSelections: config.maxSelections }),
      };
    }
    case "short":
      return {
        prompt: config.prompt,
        kind: config.kind,
        // Not part of the key: what the FIELD takes (`toStudent` in
        // `@quiz/qt-short/server` sends the same thing).
        constraints: shortConstraints(config),
        ...(config.placeholder === undefined ? {} : { placeholder: config.placeholder }),
      };
    case "cloze":
      // The type's own `toStudent`: it adds the labels presentation (ADR-138).
      return clozeServer.toStudent(clozeServer.configSchema.parse(config), { seed: 0, itemId: q.id, shuffle: false });
    case "circuit": {
      const stimuli = (config.stimuli ?? []) as CircuitStimulusLike[];
      const visible = stimuli.filter((st) => st.visible !== false);
      const hidden = stimuli.filter((st) => st.visible === false);
      return {
        prompt: config.prompt,
        palette: config.palette,
        supplies: config.supplies,
        commonGround: config.commonGround !== false,
        // The reference and the hidden stimuli stop HERE, exactly as
        // `toStudent` stops them server-side (invariant 4).
        visibleStimuli: visible.map((st) => ({
          name: st.name,
          source: st.source,
          sourceOhms: st.sourceOhms ?? 0,
          load: st.load,
          analysis: st.analysis,
          points: st.points,
        })),
        hiddenCount: hidden.length,
        hiddenPoints: hidden.reduce((sum, st) => sum + st.points, 0),
        canSimulate: visible.length > 0,
        showExpected: config.showExpected === true,
        simulationsPerMinute: config.simulationsPerMinute ?? 10,
      };
    }
    case "codeimage":
      return codeimageStudentView(config);
    case "rich":
      return richServer.toStudent(config as RichConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "math":
      return mathServer.toStudent(config as MathConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "categorize":
      return categorizeServer.toStudent(config as CategorizeConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "diagram":
      return diagramServer.toStudent(config as DiagramConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "blocks":
      return blocksServer.toStudent(config as BlocksConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "logic":
      return logicServer.toStudent(config as unknown as LogicConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "code": {
      const cases = ((config.tests as { cases?: CodeCaseLike[] })?.cases ?? []) as CodeCaseLike[];
      const visible = cases.filter((c) => c.visible);
      const hidden = cases.filter((c) => !c.visible);
      return {
        prompt: config.prompt,
        language: config.language,
        runtime: config.runtime ?? "backend",
        segments: splitTemplate(String(config.template ?? ""), "c"),
        limits: config.limits,
        runsPerMinute: config.runsPerMinute,
        visibleCases: visible.map((c) => ({
          name: c.name,
          args: c.args ?? [],
          stdin: c.stdin,
          expected: c.compareStdout === false ? "" : c.expected,
          compareStdout: c.compareStdout ?? true,
          expectedExitCode: c.expectedExitCode === undefined ? 0 : c.expectedExitCode,
          points: c.points,
        })),
        hiddenCount: hidden.length,
        hiddenPoints: hidden.reduce((sum, c) => sum + c.points, 0),
        files: [],
        compileArgs: "",
        allOrNothing: config.allOrNothing === true,
      };
    }
  }
}

export interface CircuitStimulusLike {
  name: string;
  source: unknown;
  sourceOhms?: number;
  load: unknown;
  analysis: unknown;
  points: number;
  visible?: boolean;
}

export interface CodeCaseLike {
  name: string;
  args?: string[];
  stdin: string;
  expected: string;
  compareStdout?: boolean;
  expectedExitCode?: number | null;
  visible: boolean;
  points: number;
}

/**
 * `POST /try`, in the browser. Grading is deliberately naive — it exists so
 * the panel has something true to render — and `code` answers the same
 * `runner_unavailable` a machine without a container engine answers
 * (decision D14).
 */
/**
 * The applied MCQ policy (docs/04 §4.4): the question's own, or the
 * evaluation's when it says `inherit`, or the platform's default when there
 * is no evaluation at all — which is what the teacher's Try panel is.
 */
function mcqPolicyOf(
  config: Record<string, unknown>,
  evaluationPolicy: McqScorePolicy | null,
): McqScorePolicy {
  if (config.mode === "single") return "all_or_nothing";
  const own = config.policy;
  if (typeof own === "string" && own !== "inherit") return own as McqScorePolicy;
  return evaluationPolicy ?? DEFAULT_MCQ_SCORE_POLICY;
}


/*
 * The two adapters the rest of the mock reads a question through. They live
 * here, with the question they describe, rather than in `evaluation.ts`
 * where the frozen item needs them: `tryAnswer` below is their first caller,
 * and a pool that had to import the evaluations to grade a try would be a
 * cycle in the module graph.
 */
/** The config an item is frozen on: the last published one, or the draft. */
export const frozenConfig = (q: MockQuestion): Record<string, unknown> =>
  q.versions.at(-1)?.config ?? q.draft.config;

/** The key, in the shape each type's `Review` reads (`solutionSchema`). */
export function solutionOf(q: MockQuestion): unknown {
  const config = frozenConfig(q);
  switch (q.type) {
    case "brainstorm":
      return null;
    case "mcq": {
      const choices = (config.choices ?? []) as { correct: boolean }[];
      return { correct: choices.flatMap((c, i) => (c.correct ? [i] : [])) };
    }
    case "short": {
      const matchers = (config.matchers ?? []) as { value?: unknown }[];
      return { expected: matchers.map((m) => String(m.value)) };
    }
    case "cloze": {
      const parse = parseCloze(String(config.text ?? ""));
      return { blanks: parse.blanks.map((b) => ({ index: b.index, expected: describeBlank(b) })) };
    }
    case "code": {
      const tests = (config.tests ?? {}) as { compare?: unknown; cases?: CodeCaseLike[] };
      return {
        referenceSolution: String(config.referenceSolution ?? ""),
        cases: (tests.cases ?? []).map((c) => ({
          name: c.name,
          args: c.args ?? [],
          stdin: c.stdin,
          expected: c.expected,
          compareStdout: c.compareStdout ?? true,
          expectedExitCode: c.expectedExitCode === undefined ? 0 : c.expectedExitCode,
          points: c.points,
          visible: c.visible,
        })),
        compare: tests.compare,
      };
    }
    case "codeimage":
      return {
        referenceSolution: String(config.referenceSolution ?? ""),
        image: config.image,
        target: config.target,
      };
    case "circuit":
      return { reference: config.reference ?? null };
    case "rich":
      return richServer.toSolution(config as RichConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "math":
      return mathServer.toSolution(config as MathConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "categorize":
      return categorizeServer.toSolution(config as CategorizeConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "diagram":
      return diagramServer.toSolution(config as DiagramConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "blocks":
      return blocksServer.toSolution(config as BlocksConfig, { seed: 0, itemId: q.id, shuffle: false });
    case "logic":
      return logicServer.toSolution(config as unknown as LogicConfig, { seed: 0, itemId: q.id, shuffle: false });
  }
}

/** The types whose key holds teacher-only material: their own `studentSolution` hook. */
const STUDENT_SOLUTION_HOOKS: Partial<Record<string, AnyQuestionTypeServer>> = {
  rich: richServer,
  short: shortServer,
  diagram: diagramServer,
  blocks: blocksServer,
};

/**
 * The key as a STUDENT reads it, the API's `studentSolutionView` (ADR-037):
 * the type's own hook, when it has one. `code`'s hook is written out (its
 * server half needs Node): the visible cases only, never a hidden one (#998).
 */
export function studentSolutionOf(q: MockQuestion, solution: unknown): unknown {
  if (solution === null || solution === undefined) return null;
  if (q.type === "code") {
    const key = solution as { cases?: { visible: boolean }[] };
    return key.cases === undefined ? key : { ...key, cases: key.cases.filter((c) => c.visible) };
  }
  const server = STUDENT_SOLUTION_HOOKS[q.type];
  return server?.studentSolution ? server.studentSolution(solution, frozenConfig(q)) : solution;
}

export function tryAnswer(
  q: MockQuestion,
  config: Record<string, unknown>,
  answer: unknown,
  evaluationPolicy: McqScorePolicy | null = null,
  negativeMarking = false,
): unknown {
  if (q.type === "code") return { status: "runner_unavailable", reason: "not_configured" };
  // An essay or a diagram is a proposal the teacher decides: the model's
  // when the type asks for one (a rubric or a reference, and something
  // written; ADR-063, amendment of 2026-10-23), else the type's 0 points.
  if (q.type === "rich" || q.type === "diagram") {
    // The points the Try asks at: the type's default, as the API's (ADR-118: the sum of an essay's weights).
    const itemPoints =
      q.type === "rich" ? richServer.defaultPoints(config as RichConfig) : diagramServer.defaultPoints(config as DiagramConfig);
    const ctx = { seed: 0, itemId: q.id, attemptId: "", itemPoints, now: new Date(), runner: NO_RUNNER, llm: true as const };
    const graded = (
      q.type === "rich"
        ? richServer.grade(config as RichConfig, (answer as { text: string } | null) ?? null, ctx)
        : diagramServer.grade(config as DiagramConfig, (answer as DiagramAnswer | null) ?? null, ctx)
    ) as
      | { kind: "graded"; points: number; maxPoints: number; details: unknown; state?: string }
      | { kind: "pending"; request: LlmGradeRequest; details?: unknown };
    if (graded.kind === "pending") {
      const { maxPoints, criteria: asked = [] } = graded.request;
      const justification = "Development stub, not a model: the answer covers part of the rubric.";
      // Three quarters of every criterion, in its weight units, then scaled like `askGrader` (ADR-118).
      const scaled = scaleCriteria(
        asked.map((c) => ({ weight: c.weight, earned: Math.round(c.weight * 0.75 * 4) / 4 })),
        maxPoints,
      );
      const points = asked.length > 0 ? scaled.total : Math.round(maxPoints * 0.75 * 4) / 4;
      const criteria =
        asked.length > 0
          ? scaled.criteria.map((c, i) => ({ id: asked[i]!.id, criterion: asked[i]!.title, ...c, comment: justification }))
          : [{ criterion: "Coverage of the rubric", points, maxPoints, comment: justification }];
      const ai = { model: "development-stub", criteria };
      const details = { ...(graded.details as object), [JUSTIFICATION_KEY]: justification, [AI_KEY]: ai };
      return { status: "graded", points, maxPoints, details, solution: solutionOf(q), manual: true, confidence: "medium" };
    }
    return {
      status: "graded",
      points: graded.points,
      maxPoints: graded.maxPoints,
      details: graded.details,
      solution: solutionOf(q),
      ...(graded.state === "proposed" ? { manual: true } : {}),
    };
  }
  // `logic` likewise: the domain's simulator over the whole truth table.
  if (q.type === "logic") {
    const graded = logicServer.grade(config as unknown as LogicConfig, (answer as { schematic: never } | null) ?? null, {
      seed: 0,
      itemId: q.id,
      attemptId: "",
      itemPoints: 1,
      now: new Date(),
      runner: NO_RUNNER,
    }) as { points: number; maxPoints: number; details: unknown; state?: string };
    return {
      status: "graded",
      points: graded.points,
      maxPoints: graded.maxPoints,
      details: graded.details,
      solution: solutionOf(q),
      ...(graded.state === "proposed" ? { manual: true } : {}),
    };
  }
  // `blocks` is graded by its own server half: the domain's run on every warehouse.
  if (q.type === "blocks") {
    const graded = blocksServer.grade(config as BlocksConfig, (answer as BlocksAnswer | null) ?? null, {
      seed: 0,
      itemId: q.id,
      attemptId: "",
      itemPoints: 1,
      now: new Date(),
      runner: NO_RUNNER,
    }) as { points: number; maxPoints: number; details: unknown };
    return { status: "graded", points: graded.points, maxPoints: graded.maxPoints, details: graded.details, solution: solutionOf(q) };
  }
  // `categorize` is graded by its own server half, the evaluation's negative marking included.
  if (q.type === "categorize") {
    const graded = categorizeServer.grade(
      config as CategorizeConfig,
      (answer as CategorizeAnswer | null) ?? null,
      {
        seed: 0,
        itemId: q.id,
        attemptId: "",
        itemPoints: 1,
        now: new Date(),
        runner: NO_RUNNER,
        ...(negativeMarking ? { defaults: { categorize: { policy: "per_item", negativeMarking: true } } } : {}),
      },
    ) as { points: number; maxPoints: number; details: unknown };
    return {
      status: "graded",
      points: graded.points,
      maxPoints: graded.maxPoints,
      details: graded.details,
      solution: solutionOf(q),
    };
  }
  /*
   * `codeimage` answers the picture its reference draws — which is what the
   * editor's "Use as target" needs to be looked at in the mock. A student
   * answer tried from the preview gets the same picture: the mock has no
   * compiler to run what was typed.
   */
  if (q.type === "codeimage") {
    const details = codeimageTryDetails(config);
    return {
      status: "graded",
      points: Math.round((details.matching / details.pixelCount) * 100) / 100,
      maxPoints: 1,
      details,
      solution: solutionOf(q),
    };
  }
  /*
   * `circuit` does NOT answer `runner_unavailable`: the mock has a real
   * ngspice transient to hand, so the teacher's "Simulate the reference" and
   * the try panel's review both show the waveforms a working deployment
   * would. The mode stays `manual`, so the verdict is still the teacher's.
   */
  if (q.type === "circuit") {
    const stimuli = (config.stimuli ?? []) as CircuitStimulusLike[];
    const student = studentView(q, config) as CircuitStudent;
    const schematic =
      (answer as { schematic?: MockSchematic } | null)?.schematic ?? EMPTY_SCHEMATIC;
    const built = mockCircuitDetails(student, stimuli, schematic);
    const total = stimuli.reduce((sum, st) => sum + st.points, 0);
    return {
      status: "graded",
      points: Math.round(built.fraction * total * 100) / 100,
      maxPoints: total,
      details: built.details,
      solution: solutionOf(q),
      // The server's `manual` mode proposes, and a person decides (issue #267).
      // An empty schematic is a settled 0 there, as it is here.
      ...(((config.grading as { mode?: string } | undefined)?.mode ?? "manual") === "manual" &&
      schematic.components.length > 0
        ? { manual: true }
        : {}),
    };
  }
  if (q.type === "mcq") {
    const choices = (config.choices ?? []) as { text: string; correct: boolean }[];
    const correct = choices.flatMap((c, i) => (c.correct ? [i] : []));
    // The five formulas come from `@quiz/domain`, never reimplemented here:
    // the mock must score exactly what the server would.
    const policy = mcqPolicyOf(config, evaluationPolicy);
    const { selected, truncated } = truncateSelection(
      (answer as { selected?: number[] } | null)?.selected ?? [],
      (config.maxSelections as number | undefined) ?? null,
    );
    const score = mcqFraction({
      correct,
      selected,
      choiceCount: choices.length,
      policy,
      negativeMarking,
    });
    return {
      status: "graded",
      points: Math.round(score.fraction * 100) / 100,
      maxPoints: 1,
      details: {
        policy,
        ...(negativeMarking ? { negativeMarking: true } : {}),
        correct,
        selected,
        c: score.c,
        w: score.w,
        C: score.C,
        W: score.W,
        fraction: score.fraction,
        truncated,
      },
      solution: { correct },
    };
  }
  if (q.type === "short") {
    const matchers = (config.matchers ?? []) as { kind: string; value?: unknown }[];
    // The v2 prefilters, applied to the answer AND to every expected text,
    // exactly as `@quiz/qt-short` does it.
    const filter = shortPrefilter(config);
    const text = filter(String((answer as { text?: string } | null)?.text ?? ""));
    const index = matchers.findIndex((m) =>
      m.kind === "number"
        ? Number(text.replace(",", ".")) === Number(m.value)
        : text === filter(String(m.value)),
    );
    return {
      status: "graded",
      points: index >= 0 ? 1 : 0,
      maxPoints: 1,
      details: {
        matchedIndex: index >= 0 ? index : null,
        matchedKind: index >= 0 ? matchers[index]!.kind : null,
        normalized: text,
        fraction: index >= 0 ? 1 : 0,
      },
      solution: { expected: matchers.map((m) => String(m.value)) },
    };
  }
  const parse = parseCloze(String(config.text ?? ""));
  const given = ((answer as { blanks?: (string | null)[] } | null)?.blanks ?? []) as (string | null)[];
  const perBlank = parse.blanks.map((blank, i) => ({
    index: blank.index,
    weight: blank.weight,
    kind: blank.kind,
    ok: matchBlank(blank, given[i] ?? null, config.caseSensitive === true),
    given: given[i] ?? null,
    expected: describeBlank(blank),
  }));
  const earned = perBlank.filter((b) => b.ok).reduce((sum, b) => sum + b.weight, 0);
  const total = parse.blanks.reduce((sum, b) => sum + b.weight, 0) || 1;
  return {
    status: "graded",
    points: Math.round((earned / total) * 100) / 100,
    maxPoints: 1,
    details: { perBlank, earned, total, fraction: earned / total },
    solution: { blanks: parse.blanks.map((b) => ({ index: b.index, expected: describeBlank(b) })) },
  };
}

// --- Routes ----------------------------------------------------------------

export const poolOr404 = (id: string) => {
  const pool = pools.find((p) => p.id === id);
  if (!pool) throw new MockError(404, "Pool not found");
  return pool;
};
export const questionOr404 = (id: string) => {
  const q = questions.find((x) => x.id === id);
  if (!q) throw new MockError(404, "Question not found");
  return q;
};

/**
 * `PUT` / `DELETE /questions/star`, registered before `/questions/:id`: the
 * mock matches in order, and `star` would otherwise read as an id.
 */
for (const method of ["PUT", "DELETE"] as const) {
  on(method, "/app/api/questions/star", (_m, body) => {
    const ids = (body.questionIds as string[] | undefined) ?? [];
    for (const id of ids) questionOr404(id);
    for (const id of ids) {
      if (method === "PUT") stars.add(id);
      else stars.delete(id);
    }
    return undefined;
  });
}

on("DELETE", "/app/api/pools/:id/stars", (m) => {
  const pool = poolOr404(m.groups!.id!);
  let cleared = 0;
  for (const q of liveQuestions(pool.id)) {
    if (q.deletedAt === null && stars.delete(q.id)) cleared += 1;
  }
  return { cleared };
});

// An admin with Super Powers (ADR-054) sees the private pools of other teachers too.
on("GET", "/app/api/pools", () =>
  pools.filter((p) => me?.session?.superPowersUntil != null || onMyShelf(p)).map(poolSummary),
);
/** A colour the real API would accept, or grey. */
const poolColor = (value: unknown): PoolColor | null => PoolColor.safeParse(value).data ?? null;

/** The catalogue (ADR-095): public pools only, every word found in the name, description, domain or a concept label; the most followed first. */
on("GET", "/app/api/pools/catalogue", (_m, _body, url) => {
  const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const words = fold(url.searchParams.get("q") ?? "").split(/\s+/).filter(Boolean);
  const concepts = (pool: MockPool) => poolConcepts(pool.id).map((c) => c.concept.label);
  return pools
    .filter((p) => p.isPublic)
    .filter((p) => {
      const haystack = fold([p.name, p.description, p.domainFr ?? "", p.domainEn ?? "", ...concepts(p)].join(" "));
      return words.every((w) => haystack.includes(w));
    })
    .map(poolSummary)
    .sort((a, b) => b.subscriberCount + b.memberCount - (a.subscriberCount + a.memberCount) || a.name.localeCompare(b.name));
});

on("POST", "/app/api/pools", (_m, body) => {
  const pool: MockPool = {
    id: nextId("p"),
    name: String(body.name),
    icon: typeof body.icon === "string" ? body.icon : null,
    color: poolColor(body.color),
    isPublic: body.isPublic === true,
    description: "",
    descriptionSource: "owner",
    ownerId: "u-me",
    isPersonal: false,
    createdAt: iso(0),
    updatedAt: iso(0),
  };
  pools.push(pool);
  poolMembers[pool.id] = [{ ...ME_MEMBER, role: "owner", addedAt: iso(0) }];
  return poolSummary(pool);
});
/** The linked courses the demo user staffs (every mock course): `PoolDetail.filterCourses`. */
const filterCourses = (pool: MockPool) =>
  Object.entries(coursePools)
    .filter(([, ids]) => ids.includes(pool.id))
    .map(([courseId]) => {
      const course = courseOr404(courseId);
      return { id: course.id, name: course.name, code: course.code };
    });

on("GET", "/app/api/pools/:id", (m) => {
  const pool = poolOr404(m.groups!.id!);
  return {
    pool: poolSummary(pool),
    role: poolSummary(pool).role,
    categories: categoryTree(pool.id),
    concepts: poolConcepts(pool.id),
    questionCount: liveQuestions(pool.id).filter((q) => !q.deletedAt).length,
    subscription: poolSummary(pool).subscription,
    filterCourses: filterCourses(pool),
    courseConceptIds: [...new Set(filterCourses(pool).flatMap((c) => coveredByCourse(c.id)))],
    subscribers: pool.isPublic && holdsSeatOnPublic(poolSummary(pool).subscription) ? poolSummary(pool).subscriberCount : null,
  };
});
/** `GET /pools/:id/concept-map` (ADR-116 §7): every concept the pool reaches, by label, and the broader edges among them. */
on("GET", "/app/api/pools/:id/concept-map", (m): PoolConceptMap => {
  const { nodes, broader } = poolConceptNodes(poolOr404(m.groups!.id!).id);
  return {
    nodes: nodes.map(({ concept, covered, own }) => ({ concept, covered, own })).sort((a, b) => byRefLabel(a.concept, b.concept)),
    broader,
  };
});
on("GET", "/app/api/pools/:id/unpublish-impact", (m) => {
  const pool = poolOr404(m.groups!.id!);
  const readCourses = Object.keys(coursePools).filter((c) => readLinks.has(`${c}:${pool.id}`)).length;
  return { subscribers: poolSummary(pool).subscriberCount, readCourses, templates: readCourses > 0 ? 1 : 0 };
});
on("GET", "/app/api/pools/:id/subscribers", (m) => {
  const pool = poolOr404(m.groups!.id!);
  return { subscribers: (subscriberNames[pool.id] ?? []).map((name) => ({ name })) };
});
on("PUT", "/app/api/pools/:id/subscription", (m) => {
  const pool = poolOr404(m.groups!.id!);
  if (!pool.isPublic) throw new MockError(409, "Only a public pool can be subscribed to.");
  mySubscriptions.add(pool.id);
  return undefined;
});
on("DELETE", "/app/api/pools/:id/subscription", (m) => {
  mySubscriptions.delete(poolOr404(m.groups!.id!).id);
  return undefined;
});
on("PATCH", "/app/api/pools/:id", (m, body) => {
  const pool = poolOr404(m.groups!.id!);
  if (typeof body.name === "string") pool.name = body.name;
  // `icon: null` is a real value (the default icon), so the key being THERE
  // is what decides, not its truthiness.
  if ("icon" in body) pool.icon = typeof body.icon === "string" ? body.icon : null;
  if ("color" in body) pool.color = poolColor(body.color);
  if (typeof body.isPublic === "boolean") {
    if (body.isPublic && pool.isPersonal) throw new MockError(409, "A personal pool cannot be published.");
    // Unpublishing drops the subscriptions and the read links (ADR-095).
    if (!body.isPublic && pool.isPublic) {
      delete subscriberNames[pool.id];
      mySubscriptions.delete(pool.id);
      for (const key of [...readLinks]) {
        if (key.endsWith(`:${pool.id}`)) {
          readLinks.delete(key);
          const course = key.split(":")[0]!;
          coursePools[course] = (coursePools[course] ?? []).filter((id) => id !== pool.id);
        }
      }
    }
    pool.isPublic = body.isPublic;
  }
  if (typeof body.description === "string") {
    pool.description = body.description;
    pool.descriptionSource = body.descriptionFromAi === true ? "ai" : "owner";
  }
  pool.updatedAt = iso(0);
  return poolSummary(pool);
});
/** The AI's proposal: written nowhere until the owner accepts it with a PATCH. */
on("POST", "/app/api/pools/:id/description/propose", (m) => {
  const pool = poolOr404(m.groups!.id!);
  return { description: `Questions of the pool "${pool.name}": a short summary the AI proposes from its concepts.` };
});
on("DELETE", "/app/api/pools/:id", (m) => {
  const i = pools.findIndex((p) => p.id === m.groups!.id);
  if (i >= 0) pools.splice(i, 1);
  delete poolMembers[m.groups!.id!];
  return undefined;
});

// --- Pool members and the bell (F-POOL-05) --------------------------------

const linkMode = (courseId: string, poolId: string): "edit" | "read" =>
  readLinks.has(`${courseId}:${poolId}`) ? "read" : "edit";

/** `PoolMembers`, which is also what the two write routes answer with. */
const memberList = (pool: MockPool) => ({
  visibility: derivedVisibility(pool),
  courses: Object.entries(coursePools)
    .filter(([, ids]) => ids.includes(pool.id))
    .map(([courseId]) => {
      const course = courseOr404(courseId);
      return { id: course.id, name: course.name, code: course.code, mode: linkMode(courseId, pool.id) };
    }),
  // The owner's row first, whatever order the seats were given in.
  members: [...(poolMembers[pool.id] ?? [])]
    .sort((a, b) => Number(b.userId === pool.ownerId) - Number(a.userId === pool.ownerId))
    .map((mem) => ({ ...mem, isOwner: mem.userId === pool.ownerId })),
});

on("GET", "/app/api/pools/:id/members", (m) => memberList(poolOr404(m.groups!.id!)));
/** `TeacherCandidates`: the teachers with an account, not yet seated, by name or address. */
on("GET", "/app/api/pools/:id/candidates", (m, _body, url) => {
  const pool = poolOr404(m.groups!.id!);
  const seated = new Set([pool.ownerId, ...(poolMembers[pool.id] ?? []).map((mem) => mem.userId)]);
  return teacherCandidates((t) => seated.has(t.id), url);
});
on("POST", "/app/api/pools/:id/members", (m, body) => {
  const pool = poolOr404(m.groups!.id!);
  const email = String(body.email ?? "").trim().toLowerCase();
  // Picked in the list (`userId`), or spelled out as an address.
  const found = teachers.find((t) =>
    body.userId !== undefined ? t.id === body.userId : t.email.toLowerCase() === email,
  );
  if (!found) throw new MockError(404, "No teacher account with this e-mail.");
  const rows = (poolMembers[pool.id] ??= []);
  if (rows.some((mem) => mem.userId === found.id)) {
    throw new MockError(409, "This teacher already has access to the pool.");
  }
  rows.push({
    userId: found.id,
    email: found.email,
    givenName: found.givenName ?? found.email.split(".")[0] ?? "",
    familyName: found.familyName ?? "",
    role: (body.role as MockMember["role"] | undefined) ?? "reader",
    addedAt: iso(0),
  });
  return memberList(pool);
});
on("PATCH", "/app/api/pools/:id/members/:userId", (m, body) => {
  const pool = poolOr404(m.groups!.id!);
  const row = (poolMembers[pool.id] ?? []).find((mem) => mem.userId === m.groups!.userId);
  if (!row) throw new MockError(404, "Member not found");
  row.role = body.role as MockMember["role"];
  return memberList(pool);
});
on("DELETE", "/app/api/pools/:id/members/:userId", (m) => {
  const pool = poolOr404(m.groups!.id!);
  const rows = poolMembers[pool.id] ?? [];
  const i = rows.findIndex((mem) => mem.userId === m.groups!.userId);
  if (i >= 0) rows.splice(i, 1);
  // Leaving a pool someone else owns takes it off my shelf.
  if (m.groups!.userId === (me?.id ?? "u-me") && pool.ownerId !== (me?.id ?? "u-me")) {
    const p = pools.findIndex((x) => x.id === pool.id);
    if (p >= 0) pools.splice(p, 1);
  }
  return undefined;
});

/** `NotificationList`: the capped page, and the unread count of the WHOLE inbox. */
const notificationList = (limit = 30) => ({
  items: notifications.slice(0, limit),
  unread: notifications.filter((n) => n.readAt === null).length,
});

on("GET", "/app/api/notifications", (_m, _body, url) =>
  notificationList(Number(url.searchParams.get("limit") ?? 30)),
);
// Both writes answer with the inbox as it now stands, like the API: the bell
// adopts the reply instead of asking for the list a second time.
on("POST", "/app/api/notifications/:id/read", (m) => {
  const row = notifications.find((n) => n.id === m.groups!.id);
  if (!row) throw new MockError(404, "Notification not found");
  row.readAt ??= iso(0);
  return notificationList();
});
on("POST", "/app/api/notifications/read-all", () => {
  for (const row of notifications) row.readAt ??= iso(0);
  return notificationList();
});

/**
 * The channels of the notifications (ADR-030): every kind × channel on,
 * except the e-mail of a shared pool, so an off switch is on screen. Teams is
 * configured and not linked: the settings show the app to download and the
 * steps. `/teams/link?token=<43 characters>` is the link page of a pending
 * link; confirming it links Teams here. A token that starts with `expired`
 * has expired. `/teams?teams=<scene>` is the tab inside a fake Teams
 * (`teams.ts`), whose endpoint answers below.
 */
/**
 * The notification address (F-NOTIF-01): the institutional one by default,
 * and the private login address of edu-ID beside it, so the settings show
 * the select.
 */
const INSTITUTIONAL_EMAIL = me?.email ?? "lea.rochat@heig-vd.ch";
const notificationEmail = (choice: string | null): NotificationEmail => ({
  address: choice ?? INSTITUTIONAL_EMAIL,
  defaultAddress: INSTITUTIONAL_EMAIL,
  options: [
    { email: INSTITUTIONAL_EMAIL, institutional: true },
    { email: INSTITUTIONAL_EMAIL.replace(/@.*$/, "@bluewin.ch"), institutional: false },
  ],
});

const notificationSettings: NotificationSettings = {
  // The per-kind defaults, with one toggle moved: pool_shared by e-mail.
  matrix: {
    ...structuredClone(DEFAULT_CHANNEL_ENABLED),
    pool_shared: { ...DEFAULT_CHANNEL_ENABLED.pool_shared, email: false },
  },
  // The mock's teacher and admin hold a course seat and no student seat:
  // the staff kinds only.
  kinds: notificationKindsFor({ role: me?.role ?? "student", studentSeat: false, staffSeat: false, courseSeat: true, platform: { github: true, surveys: flags.surveys === true } }),
  email: notificationEmail(null),
  teams: { available: true, linkedAt: null, teamsName: null, teamsUsername: null },
};

on("GET", "/app/api/notifications/settings", () => notificationSettings);
on("PUT", "/app/api/notifications/preferences", (_m, body) => {
  const pref = NotificationPreferencePut.parse(body);
  notificationSettings.matrix[pref.kind][pref.channel] = pref.enabled;
  return notificationSettings;
});
on("PUT", "/app/api/notifications/email", (_m, body) => {
  const { email } = NotificationEmailPut.parse(body);
  const chosen = email?.trim().toLowerCase() ?? null;
  if (chosen !== null && !notificationSettings.email.options.some((o) => o.email === chosen)) {
    throw new MockPayload(400, { error: "email_not_known" });
  }
  notificationSettings.email = notificationEmail(chosen);
  return notificationSettings;
});
const TEAMS_NAME = "Léa Rochat (HEIG-VD)";
const TEAMS_USERNAME = "lea.rochat@heig-vd.ch";
on("POST", "/app/api/notifications/teams/link/preview", (_m, body): TeamsLinkPreview => {
  if (String(body.token ?? "").startsWith("expired")) throw new MockError(404, "link_invalid");
  return {
    teamsName: TEAMS_NAME,
    teamsUsername: TEAMS_USERNAME,
    tenantId: "a372f724-c0b2-4ea0-abfb-0eb8c6f84e40",
    expiresAt: iso(15 * 60_000),
  };
});
on("POST", "/app/api/notifications/teams/link", () => {
  notificationSettings.teams = {
    available: true,
    linkedAt: iso(0),
    teamsName: TEAMS_NAME,
    teamsUsername: TEAMS_USERNAME,
  };
  return notificationSettings;
});
on("DELETE", "/app/api/notifications/teams", () => {
  notificationSettings.teams = { available: true, linkedAt: null, teamsName: null, teamsUsername: null };
  return notificationSettings;
});
// The tab inside Teams, for the fake Teams of `teams.ts` (`?teams=`).
on("POST", "/app/api/notifications/teams/tab", (): TeamsTabState => {
  if (teamsScene === "refused") throw new MockPayload(403, { error: "tenant_not_allowed" });
  if (teamsScene === "linked" || teamsScene === "target") {
    return { state: "linked", accountName: me ? displayName(me) : "Léa Rochat" };
  }
  return { state: "unlinked", linkUrl: `${window.location.origin}/teams/link?token=${"T".repeat(43)}` };
});
on("POST", "/app/api/pools/:id/categories", (m, body) => {
  const pool = poolOr404(m.groups!.id!);
  const parentId = (body.parentId as string | null | undefined) ?? null;
  const category: MockCategory = {
    id: nextId("k"),
    poolId: pool.id,
    parentId,
    name: String(body.name),
    position: categories.filter((c) => c.poolId === pool.id && c.parentId === parentId).length,
  };
  categories.push(category);
  return category;
});
on("GET", "/app/api/pools/:id/categories", (m) => {
  const pool = poolOr404(m.groups!.id!);
  const live = liveQuestions(pool.id).filter((q) => !q.deletedAt);
  const count = (id: string | null) => live.filter((q) => q.categoryId === id).length;
  type CountNode = TreeNode & { questionCount: number; children: CountNode[] };
  const withCounts = (nodes: TreeNode[]): CountNode[] =>
    nodes.map((n) => ({ ...n, questionCount: count(n.id), children: withCounts(n.children) }));
  return { categories: withCounts(categoryTree(pool.id)), rootQuestionCount: count(null) };
});
on("PATCH", "/app/api/categories/:id", (m, body) => {
  const category = categories.find((c) => c.id === m.groups!.id);
  if (!category) throw new MockError(404, "Category not found");
  if (typeof body.name === "string") category.name = body.name;
  if (body.parentId !== undefined) category.parentId = body.parentId as string | null;
  if (typeof body.position === "number") category.position = body.position;
  return category;
});
on("PUT", "/app/api/pools/:id/categories/order", (m, body) => {
  const pool = poolOr404(m.groups!.id!);
  for (const item of (body.items ?? []) as { id: string; parentId: string | null; position: number }[]) {
    const category = categories.find((c) => c.id === item.id && c.poolId === pool.id);
    if (category) {
      category.parentId = item.parentId;
      category.position = item.position;
    }
  }
  return categoryTree(pool.id);
});
on("DELETE", "/app/api/categories/:id", (m) => {
  const id = m.groups!.id!;
  const gone = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of categories) {
      if (c.parentId && gone.has(c.parentId) && !gone.has(c.id)) {
        gone.add(c.id);
        grew = true;
      }
    }
  }
  for (let i = categories.length - 1; i >= 0; i -= 1) {
    if (gone.has(categories[i]!.id)) categories.splice(i, 1);
  }
  for (const q of questions) if (q.categoryId && gone.has(q.categoryId)) q.categoryId = null;
  return undefined;
});

/**
 * The search of the pool screen over `candidates`, filtered and sorted as
 * `GET /pools/:id/questions` reads its query string — shared with the poll
 * launcher's "From pools" (`poll.ts`), as the API shares `filterWhere`.
 */
export function searchQuestions(candidates: MockQuestion[], params: URLSearchParams): MockQuestion[] {
  const list = params.getAll("type").flatMap((v) => v.split(","));
  const concepts = coveredConceptIds(params.getAll("concept").flatMap((v) => v.split(",")));
  const difficulties = params.getAll("difficulty").flatMap((v) => v.split(",")).map(Number);
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const categoryId = params.get("categoryId");
  const includeDeleted = params.get("includeDeleted") === "1";
  const starred = params.get("starred") === "1";
  // `versionMin` / `versionMax` are bounds on the highest PUBLISHED number,
  // so a draft-only question (no number at all) matches neither of them.
  const versionMin = params.get("versionMin");
  const versionMax = params.get("versionMax");
  const sort = params.get("sort") ?? "updated";
  const dir = params.get("dir") === "asc" ? 1 : -1;

  /** What the sorted column holds for one question, as a comparable value. */
  const rank = (question: MockQuestion): string | number => {
    switch (sort) {
      case "name":
        return question.internalName.toLowerCase();
      case "type":
        return question.type;
      case "difficulty":
        return question.difficulty;
      case "version":
        // A draft sorts below v1, which is where a teacher looks for it.
        return question.versions.at(-1)?.number ?? 0;
      default:
        return question.updatedAt;
    }
  };

  return candidates
    .filter((question) => includeDeleted || question.deletedAt === null)
    .filter((question) => !starred || (stars.has(question.id) && question.deletedAt === null))
    .filter((question) => list.length === 0 || list.includes(question.type))
    .filter((question) => concepts.length === 0 || question.concepts.some((x) => concepts.includes(x)))
    .filter((question) => difficulties.length === 0 || difficulties.includes(question.difficulty))
    .filter((question) => categoryId === null || question.categoryId === categoryId)
    .filter((question) => {
      if (versionMin === null && versionMax === null) return true;
      const number = question.versions.at(-1)?.number ?? null;
      if (number === null) return false;
      return (
        (versionMin === null || number >= Number(versionMin)) &&
        (versionMax === null || number <= Number(versionMax))
      );
    })
    .filter(
      (question) =>
        q === "" ||
        question.internalName.toLowerCase().includes(q) ||
        JSON.stringify(question.draft.config).toLowerCase().includes(q),
    )
    .sort((a, b) => {
      const x = rank(a);
      const y = rank(b);
      const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      // The internal name breaks a tie, so a page never re-shuffles under a
      // cursor that encodes the order it was cut in.
      return (cmp === 0 ? a.internalName.localeCompare(b.internalName) : cmp) * dir;
    });
}

on("GET", "/app/api/pools/:id/questions", (m, _body, url) => {
  const pool = poolOr404(m.groups!.id!);
  const limit = Number(url.searchParams.get("limit") ?? 25);
  const cursor = url.searchParams.get("cursor");
  const courseId = url.searchParams.get("course");
  // A course the pool is not linked to is a missing one, as on the server.
  if (courseId !== null && !filterCourses(pool).some((c) => c.id === courseId)) {
    throw new MockPayload(404, { error: "not_found" });
  }
  const covered = courseId === null ? null : coveredByCourse(courseId);
  const matching = searchQuestions(liveQuestions(pool.id), url.searchParams).filter(
    (q) => covered === null || q.concepts.some((x) => covered.includes(x)),
  );
  const start = cursor ? matching.findIndex((x) => x.id === cursor) + 1 : 0;
  const page = matching.slice(start, start + limit);
  const next = start + limit < matching.length ? page.at(-1)!.id : null;
  return { items: page.map(questionRow), nextCursor: next, total: matching.length };
});

on("POST", "/app/api/pools/:id/questions", (m, body) => {
  const pool = poolOr404(m.groups!.id!);
  const type = String(body.type) as MockQuestion["type"];
  const created = makeQuestion({
    poolId: pool.id,
    type,
    internalName: String(body.internalName),
    categoryId: (body.categoryId as string | null | undefined) ?? null,
    difficulty: 3,
    randomizable: false,
    concepts: [],
    config: emptyConfig(type),
  });
  created.updatedAt = iso(0);
  questions.push(created);
  return questionDetail(created);
});

/**
 * The `emptyDraft()` of each type, as the API pre-fills it: the shape and the
 * defaults, with NO content. It does not validate, and that is intended —
 * decision D16 stores a draft whatever it holds.
 */
export function emptyConfig(type: MockQuestion["type"]): Record<string, unknown> {
  switch (type) {
    case "mcq":
      return mcqConfig("", [
        ["", true],
        ["", false],
      ]);
    case "short":
      return {
        configVersion: 2,
        prompt: "",
        kind: "text",
        constraints: { minLength: 0, maxLength: 255, integer: false },
        prefilters: { trim: true, lowercase: true },
        matchers: [{ kind: "exact", value: "", points: 1 }],
      };
    case "cloze":
          return { configVersion: 2, text: "", caseSensitive: false, shuffleOptions: true };
    case "code":
      return codeConfig("", "", [{ name: "", stdin: "", expected: "", visible: true }]);
    case "codeimage":
      return { ...codeimageConfig(), prompt: "", template: "", referenceSolution: "", target: null };
    case "rich":
      return { ...richServer.emptyDraft() };
    case "categorize":
      return { ...categorizeServer.emptyDraft() };
    case "diagram":
      return { ...diagramServer.emptyDraft() };
    case "blocks":
      return { ...blocksServer.emptyDraft() };
    case "logic":
      return { ...logicServer.emptyDraft() };
    case "brainstorm":
      return { ...brainstormServer.emptyDraft() };
    case "math":
      return { ...mathServer.emptyDraft() };
    case "circuit":
      return {
        configVersion: 1,
        prompt: "",
        palette: { kinds: ["R", "C", "L", "D", "GND"], maxComponents: 10 },
        supplies: { vcc: null, vee: null },
        commonGround: true,
        stimuli: [],
        reference: null,
        grading: { mode: "manual", tolerance: 0.05, rubric: "" },
        showExpected: false,
        simulationsPerMinute: 10,
      };
  }
}

on("GET", "/app/api/questions/:id", (m) => questionDetail(questionOr404(m.groups!.id!)));
on("PATCH", "/app/api/questions/:id", (m, body) => {
  const q = questionOr404(m.groups!.id!);
  if (typeof body.internalName === "string") q.internalName = body.internalName;
  if (body.categoryId !== undefined) q.categoryId = body.categoryId as string | null;
  if (typeof body.difficulty === "number") q.difficulty = body.difficulty;
  if (body.tags !== undefined) {
    throw new MockPayload(400, { error: "validation", message: "tags_removed" });
  }
  if (Array.isArray(body.concepts)) {
    // The web app sends ids only (the picker creates); the mock resolves nothing else.
    const ids = [...new Set(body.concepts as string[])];
    const missing = unknownConceptIds(ids);
    if (missing.length > 0) throw new MockPayload(422, { error: "concept_not_found", ids: missing });
    q.concepts = ids;
  }
  q.updatedAt = iso(0);
  return questionMeta(q);
});
on("PUT", "/app/api/questions/:id/draft", (m, body) => {
  const q = questionOr404(m.groups!.id!);
  q.draft = {
    config: (body.config ?? {}) as Record<string, unknown>,
    explanation: typeof body.explanation === "string" ? body.explanation : q.draft.explanation,
    // ADR-056: absent keeps the table, null makes the question static again.
    variables: body.variables === undefined ? q.draft.variables : (body.variables as ParametersDraft | null),
  };
  q.updatedAt = iso(0);
  const issues = [...draftIssues(q), ...variablesIssues(q.draft.variables)];
  return { updatedAt: q.updatedAt, valid: issues.length === 0, issues };
});
// "Generate answers" (ADR-059): no model, and no merge either — that is the
// types' own, tested in `qt-*`. An MCQ's empty rows get a canned distractor
// so the screenshots show something; every type an empty explanation written.
// `types` is a hand copy of the server's generator list: `contract.test`
// checks its shape, not its content. `?nollm=1`: no model at all.
on("GET", "/app/api/generate/availability", () =>
  flags.nollm
    ? { available: false, types: [] }
    : { available: true, types: ["mcq", "short", "rich", "categorize", "code", "codeimage"] },
);
on("POST", "/app/api/questions/:id/generate", (m, body) => {
  questionOr404(m.groups!.id!);
  const config = { ...((body.config ?? {}) as Record<string, unknown>) };
  const explanationAsIs = typeof body.explanation === "string" ? body.explanation : "";
  // An essay's targets (ADR-118): a canned prompt for one criterion, a canned split of the rubric.
  const target = body.target as GenerateTarget | undefined;
  if (target !== undefined) return { config: mockEssayTarget(config, target), explanation: explanationAsIs };
  if (Array.isArray(config.choices)) {
    config.choices = (config.choices as { text: string; correct: boolean }[]).map((c) =>
      c.text.trim() === "" ? { text: "Une adresse au hasard, différente à chaque exécution", correct: false } : c,
    );
  }
  // A code question: one more case, its output left to a runner the mock has not.
  const tests = config.tests as { cases?: Record<string, unknown>[] } | undefined;
  const program = Array.isArray(tests?.cases);
  if (program) {
    config.tests = {
      ...tests,
      cases: [
        ...tests!.cases!,
        { name: "valeurs négatives", args: [], stdin: "-3 1", expected: "", compareStdout: true, expectedExitCode: 0, visible: false, points: 1, timeMs: null },
      ],
    };
  }
  const explanation =
    typeof body.explanation === "string" && body.explanation.trim() !== ""
      ? body.explanation
      : "Une variable locale non initialisée a une valeur indéterminée : la lire est un comportement indéfini.";
  return { config, explanation, ...(program ? { incomplete: "runner_unavailable" } : {}) };
});
/**
 * The essay wand's two targets, canned and deterministic: one criterion's
 * prompt names its title and weight; a legacy rubric becomes the three
 * criteria of `RICH_LEGACY_CONFIG`'s grading scheme, and its global line stays the
 * rubric. The merge rules themselves are `qt-rich`'s, tested there.
 */
function mockEssayTarget(config: Record<string, unknown>, target: GenerateTarget): Record<string, unknown> {
  const criteria = Array.isArray(config.criteria) ? (config.criteria as { id: string; title: string; weight: number; prompt: string }[]) : [];
  if (target.kind === "criterionPrompt") {
    const criterion = criteria.find((c) => c.id === target.id);
    if (!criterion || criterion.title.trim() === "") throw new MockPayload(400, { error: "target_unavailable" });
    const prompt =
      `La réponse explique « ${criterion.title.trim()} » avec ses propres mots et dit pourquoi c'est le cas : ` +
      `${criterion.weight} pt. Énoncer le fait sans l'expliquer vaut la moitié du poids.`;
    return { ...config, criteria: criteria.map((c) => (c.id === criterion.id ? { ...c, prompt } : c)) };
  }
  if (target.kind !== "criteriaFromRubric") throw new MockPayload(400, { error: "generate_unsupported" });
  if (criteria.length > 0 || typeof config.rubric !== "string" || config.rubric.trim() === "") {
    throw new MockPayload(400, { error: "target_unavailable" });
  }
  return {
    ...config,
    criteria: [
      { id: "mkcv1a2b", title: "Rôle de la pile", weight: 4, prompt: "La pile garde un cadre par appel : adresse de retour et variables locales. 2 pts si un seul des deux est nommé." },
      { id: "mkcv3c4d", title: "Taille bornée", weight: 3, prompt: "La pile a une taille fixe, quelques mégaoctets. Confondre pile et tas ne rapporte rien." },
      { id: "mkcv5e6f", title: "Signal reçu", weight: 3, prompt: "Le dépassement touche une page de garde et le noyau envoie SIGSEGV. Le nom du signal seul vaut 1 pt." },
    ],
    rubric: "Ignorer l'orthographe.",
  };
}

// "Suggest concepts" (ADR-081 sixth addendum §6): canned, from the vocabulary.
// Two concepts the question does not hold, one close-only "did you mean" and
// one new label, so that the screenshots show every kind of row.
on("POST", "/app/api/questions/:id/suggest-concepts", (m): ConceptSuggestions => {
  const q = questionOr404(m.groups!.id!);
  const fr = typeof document !== "undefined" && document.documentElement.lang === "fr";
  const free = conceptRefs(seedConceptIds(["Pointeur", "Tableau", "Allocation dynamique", "Fuite mémoire"])).filter(
    (c) => !q.concepts.includes(c.id),
  );
  const reasons = fr
    ? ["L'énoncé la mentionne directement.", "Les choix s'appuient dessus.", "Une notion voisine que la formulation évoque."]
    : ["The statement mentions it directly.", "The choices rely on it.", "A neighbouring idea the wording hints at."];
  const [first, second, third] = free;
  return {
    existing: [
      ...(first ? [{ concept: first, reason: reasons[0]! }] : []),
      ...(second ? [{ concept: second, reason: reasons[1]! }] : []),
      ...(third ? [{ concept: third, reason: reasons[2]!, asked: { label: fr ? "Allocation mémoire" : "Memory allocation", qualifier: "" } }] : []),
    ],
    created: [{ label: fr ? "Déréférencement" : "Dereferencing", qualifier: "", reason: fr ? "Le concept central de la question manque au vocabulaire." : "The question's central idea is missing from the vocabulary." }],
  };
});
function poolReviewList(poolId: string): ReviewList {
  const latest = liveQuestions(poolId).filter((q) => q.versions.length > 0 && !UNREVIEWED_TYPES.has(q.type));
  const reviewed = latest.filter((q) => reviewOfLatest(q) !== null);
  return {
    enabled: reviewedPools.has(poolId),
    reviewed: reviewed.length,
    pending: latest.length - reviewed.length,
    items: reviewed
      .filter((q) => reviewOfLatest(q)!.state === "findings")
      .map((q) => ({ questionId: q.id, internalName: q.internalName, type: q.type, review: reviewOfLatest(q)! })),
  };
}
on("GET", "/app/api/pools/:id/reviews", (m) => poolReviewList(poolOr404(m.groups!.id!).id));
on("PUT", "/app/api/pools/:id/review", (m, body) => {
  const poolId = poolOr404(m.groups!.id!).id;
  if (body.enabled === true) reviewedPools.add(poolId);
  else reviewedPools.delete(poolId);
  return poolReviewList(poolId);
});
on("GET", "/app/api/questions/:id/reports", (m) => {
  const q = questionOr404(m.groups!.id!);
  return [...(reportsOf.get(q.id) ?? [])].sort((a, b) => Number(!!a.resolvedAt) - Number(!!b.resolvedAt));
});
on("POST", "/app/api/questions/:id/reports", (m, body) => {
  const q = questionOr404(m.groups!.id!);
  const report: MockReport = {
    id: crypto.randomUUID(),
    questionId: q.id,
    reporterName: null,
    mine: true,
    message: String(body.message),
    createdAt: iso(0),
    resolvedAt: null,
    resolvedByName: null,
    resolution: "",
  };
  reportsOf.set(q.id, [report, ...(reportsOf.get(q.id) ?? [])]);
  return report;
});
on("POST", "/app/api/questions/:id/reports/:reportId/resolve", (m, body) => {
  const q = questionOr404(m.groups!.id!);
  const report = reportsOf.get(q.id)?.find((r) => r.id === m.groups!.reportId);
  if (!report) throw new MockError(404, "not_found");
  report.resolvedAt = iso(0);
  report.resolvedByName = "Yves Chevallier";
  report.resolution = String(body.reply ?? "");
  return { ok: true };
});
on("POST", "/app/api/questions/:id/review", (m) => {
  const q = questionOr404(m.groups!.id!);
  const number = q.versions.at(-1)?.number;
  if (number === undefined) throw new MockError(400, "not_published");
  // Always a remark, so "Review now" in the editor's AI card (ADR-082) has a
  // result to show; the clean line is the stored review of `ptr-arith-01`.
  const review: QuestionReview = {
    versionNumber: number,
    state: "findings",
    reviewedAt: iso(0),
    findings: [
      {
        severity: "notice",
        path: "explanation",
        message: "L'explication ne dit pas pourquoi les autres réponses sont fausses.",
        fix: null,
      },
    ],
  };
  reviews.set(q.id, review);
  return review;
});
on("POST", "/app/api/questions/:id/review/ignore", (m) => {
  const q = questionOr404(m.groups!.id!);
  const review = reviewOfLatest(q);
  if (!review) throw new MockError(400, "no_review");
  review.state = "ignored";
  return review;
});
on("POST", "/app/api/questions/:id/review/fix", (m, body) => {
  const q = questionOr404(m.groups!.id!);
  const review = reviewOfLatest(q);
  const finding = review?.findings[Number(body.finding)];
  if (!review || !finding?.fix) throw new MockError(400, "no_fix");
  // The mock applies nothing to the draft: what a fix does is the server's, tested there.
  finding.applied = body.undo !== true;
  return review;
});
on("POST", "/app/api/questions/:id/publish", (m, body) => {
  const q = questionOr404(m.groups!.id!);
  const issues = draftIssues(q);
  if (issues.length > 0) {
    throw new MockValidation("Fix the draft before publishing", issues);
  }
  const version: MockVersion = {
    number: (q.versions.at(-1)?.number ?? 0) + 1,
    publishedAt: iso(0),
    publishedBy: "u-me",
    changeNote: typeof body.changeNote === "string" ? body.changeNote : null,
    deprecatedAt: null,
    deprecationNote: null,
    config: q.draft.config,
    explanation: q.draft.explanation,
    configVersion: 1,
    variables: q.draft.variables,
  };
  q.versions.push(version);
  // ADR-056 §1: derived at publication, never patched.
  q.randomizable = (q.draft.variables?.rows.length ?? 0) > 0;
  return versionRow(version);
});
on("POST", "/app/api/questions/:id/versions/:number/restore", (m) => {
  const q = questionOr404(m.groups!.id!);
  const version = q.versions.find((v) => v.number === Number(m.groups!.number));
  if (!version) throw new MockError(404, "Version not found");
  q.draft = { config: version.config, explanation: version.explanation, variables: version.variables };
  q.updatedAt = iso(0);
  return questionDetail(q);
});
on("POST", "/app/api/questions/:id/versions/:number/deprecate", (m, body) => {
  const q = questionOr404(m.groups!.id!);
  const version = q.versions.find((v) => v.number === Number(m.groups!.number));
  if (!version) throw new MockError(404, "Version not found");
  version.deprecatedAt = iso(0);
  version.deprecationNote = String(body.note ?? "");
  return versionRow(version);
});
/**
 * The id of a mock question, by its pool and internal name; "" under
 * `?empty=1`, where the pool holds none and the entry keyed on it is never read.
 */
const mockQuestionId = (poolId: string, name: string) =>
  liveQuestions(poolId).find((q) => q.internalName === name)?.id ?? "";

/**
 * The item analysis of ADR-038, as the server shapes it: only the questions
 * with ten answers or more appear. The first three questions of `p1` carry
 * a high, a NEGATIVE and a middling rate; the first of `p3` — the pool this
 * browser only reads — one more, so the reader's panel (no reset) is on
 * screen too. Every other question is below the threshold. The time spent
 * (ADR-039) shows on the first and the third; the second and `p3`'s have too
 * few timed exam answers for it. The discrimination (ADR-042) is good on the
 * first, INVERSE on the second, weak on the third and absent on `p3`'s.
 * The distractors (ADR-043) of the second, a single-choice question: a
 * wrong option picked more than the key, and one nobody picks; `fopen-modes`
 * shows a multiple-choice question's (the shares add up past 100), and
 * `array-decay` an mcq with too few answers on its current choices.
 * The time in targeted revision (ADR-039 §6b) shows on the first; the
 * others have too few students for it, and `strcpy-overflow` is listed for
 * it alone, with no exam statistics yet.
 */
const questionStats = new Map<string, QuestionStats>([
  ...liveQuestions("p1")
    .slice(0, 3)
    .map((q, i) => [q.id, [
      {
        n: 24,
        p: 0.73,
        since: null,
        time: { n: 21, meanS: 95, medianS: 80, p25S: 52, p75S: 121 },
        discrimination: { r: 0.46, evaluations: 2, n: 21 },
        revisionTime: { n: 14, medianS: 45, p25S: 31, p75S: 66 },
      },
      {
        n: 12,
        p: -0.08,
        since: null,
        time: null,
        discrimination: { r: -0.18, evaluations: 1, n: 12 },
        distractors: {
          n: 12,
          multiple: false,
          options: [
            { text: "`NULL`", correct: false, share: 50 },
            { text: "Une valeur indéterminée : le lire est un comportement indéfini", correct: true, share: 33 },
            { text: "`0` sur toute machine conforme à C17", correct: false, share: 8 },
            { text: "L'adresse de la fonction englobante", correct: false, share: 0 },
          ],
          none: 8,
        },
        revisionTime: null,
      },
      {
        n: 31,
        p: 0.41,
        since: iso(-40 * D),
        time: { n: 30, meanS: 540, medianS: 412, p25S: 260, p75S: 700 },
        discrimination: { r: 0.12, evaluations: 3, n: 30 },
        revisionTime: null,
      },
    ][i]!] as const),
  [
    mockQuestionId("p1", "fopen-modes"),
    {
      n: 20,
      p: 0.62,
      since: null,
      time: null,
      discrimination: null,
      distractors: {
        n: 20,
        multiple: true,
        options: [
          { text: '`"a"`', correct: true, share: 85 },
          { text: '`"a+"`', correct: true, share: 70 },
          { text: '`"w"`', correct: false, share: 15 },
          { text: '`"w+"`', correct: false, share: 5 },
        ],
        none: 5,
      },
      revisionTime: null,
    },
  ],
  [
    mockQuestionId("p1", "array-decay"),
    { n: 15, p: 0.6, since: null, time: null, discrimination: null, distractors: null, revisionTime: null },
  ],
  [
    mockQuestionId("p1", "strcpy-overflow"),
    {
      n: null,
      p: null,
      since: null,
      time: null,
      discrimination: null,
      revisionTime: { n: 11, medianS: 196, p25S: 140, p75S: 290 },
    },
  ],
  ...liveQuestions("p3")
    .slice(0, 1)
    .map((q) => [q.id, { n: 18, p: 0.56, since: null, time: null, discrimination: null, revisionTime: null }] as const),
]);

on("GET", "/app/api/pools/:id/question-stats", (m) => {
  const pool = poolOr404(m.groups!.id!);
  return {
    items: liveQuestions(pool.id).flatMap((q) => {
      const stats = questionStats.get(q.id);
      return stats ? [{ questionId: q.id, ...stats }] : [];
    }),
  };
});
on("POST", "/app/api/questions/:id/stats/reset", (m) => {
  const q = questionOr404(m.groups!.id!);
  if (!poolRoleAllows(poolSummary(poolOr404(q.poolId)).role, "contributor")) throw new MockError(403, "Read-only access");
  questionStats.delete(q.id);
  return { since: iso(0) };
});
on("DELETE", "/app/api/questions/:id", (m) => {
  const q = questionOr404(m.groups!.id!);
  q.deletedAt = iso(0);
  return undefined;
});
on("POST", "/app/api/questions/:id/copy", (m, body) => {
  const q = questionOr404(m.groups!.id!);
  const copy = makeQuestion({
    poolId: String(body.targetPoolId ?? q.poolId),
    type: q.type,
    internalName: `${q.internalName}-copie`,
    categoryId: q.categoryId,
    difficulty: q.difficulty,
    randomizable: q.randomizable,
    concepts: [...q.concepts],
    config: q.draft.config,
    explanation: q.draft.explanation,
  });
  copy.updatedAt = iso(0);
  questions.push(copy);
  return questionDetail(copy);
});


on("POST", "/app/api/questions/:id/preview", (m, body) => {
  const q = questionOr404(m.groups!.id!);
  const source = body.source ?? "draft";
  const config =
    source === "draft"
      ? q.draft.config
      : (q.versions.find((v) => v.number === Number(source))?.config ?? q.draft.config);
  const issues = draftIssues(q);
  if (source === "draft" && issues.length > 0) {
    throw new MockValidation("This version cannot be rendered", issues);
  }
  const parameterized = (q.draft.variables?.rows.length ?? 0) > 0;
  return { type: q.type, student: studentView(q, config), itemPoints: 1, parameterized };
});
on("POST", "/app/api/questions/:id/draft/instances", (m) => mockDraws(questionOr404(m.groups!.id!)));
on("POST", "/app/api/questions/:id/preview/solution", (m) => {
  const q = questionOr404(m.groups!.id!);
  return { solution: studentSolutionOf(q, solutionOf(q)), explanation: q.draft.explanation || null };
});
on("POST", "/app/api/questions/:id/try", (m, body) => {
  const q = questionOr404(m.groups!.id!);
  const source = body.source ?? "draft";
  const config =
    source === "draft"
      ? q.draft.config
      : (q.versions.find((v) => v.number === Number(source))?.config ?? q.draft.config);
  return tryAnswer(q, config, body.answer);
});
on("POST", "/app/api/pools/:id/assets", (m) => {
  poolOr404(m.groups!.id!);
  const id = nextId("a");
  return { id, url: `/app/api/assets/${id}`, mime: "image/png", bytes: 12_345, width: 640, height: 360 };
});

// The course side of `course_pools` (F-POOL-05).
on("GET", "/app/api/courses/:id", (m) => {
  const course = courseOr404(m.groups!.id!);
  return {
    course: { id: course.id, name: course.name, code: course.code },
    staff: course.staff.map((s) => ({
      userId: s.userId,
      givenName: s.givenName,
      familyName: s.familyName,
      email: s.email,
      role: s.role,
    })),
    pools: (coursePools[course.id] ?? [])
      .map((poolId) => pools.find((p) => p.id === poolId))
      .filter((p): p is MockPool => p !== undefined)
      .map((p) => ({ ...poolSummary(p), mode: linkMode(course.id, p.id) })),
    classrooms: rooms
      .filter((r) => r.courseId === course.id)
      .map((r) => ({
        id: r.id,
        name: r.name,
        period: r.period,
        periodStart: r.periodStart,
        periodEnd: r.periodEnd,
        archivedAt: r.archivedAt,
      })),
    concepts: courseConceptRefs(course.id),
  };
});
on("PUT", "/app/api/courses/:id/pools", (m, body) => {
  const course = courseOr404(m.groups!.id!);
  // A link keeps its mode unless the body asks for a stronger one (ADR-095).
  const asked = (body.pools as { poolId: string; mode: "edit" | "read" }[] | undefined) ?? [];
  const next = new Map<string, "edit" | "read">();
  for (const { poolId, mode } of asked) {
    const held = coursePools[course.id]?.includes(poolId) ? linkMode(course.id, poolId) : null;
    const wanted = next.get(poolId) ?? held ?? mode;
    next.set(poolId, wanted === "edit" || mode === "edit" ? "edit" : "read");
  }
  for (const key of [...readLinks]) if (key.startsWith(`${course.id}:`)) readLinks.delete(key);
  for (const [poolId, mode] of next) if (mode === "read") readLinks.add(`${course.id}:${poolId}`);
  coursePools[course.id] = [...next.keys()];
  return coursePools[course.id]!
    .map((poolId) => pools.find((p) => p.id === poolId))
    .filter((p): p is MockPool => p !== undefined)
    .map((p) => ({ ...poolSummary(p), mode: linkMode(course.id, p.id) }));
});

