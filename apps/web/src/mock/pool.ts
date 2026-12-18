/** Section 2 of the mock — see `index.ts` for the layout. */
import {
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
  conceptMap,
  isVariableName,
  parseCloze,
  reviewPill,
  UNREVIEWED_TYPES,
  poolRoleAllows,
  holdsSeatOnPublic,
  subscriptionState,
} from "@quiz/domain";
import type { PoolRoleName } from "@quiz/domain";
import { circuitServer, logicServer } from "@quiz/qt-circuit/server";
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
import { codeimageConfig } from "./codeimage";
import { richServer } from "@quiz/qt-rich/server";
import { mathServer } from "@quiz/qt-math/server";
import { categorizeServer } from "@quiz/qt-categorize/server";
import { clozeServer } from "@quiz/qt-cloze/server";
import { brainstormServer } from "@quiz/qt-brainstorm/server";
import type { CategorizeConfig } from "@quiz/qt-categorize/client";
import { diagramServer } from "@quiz/qt-diagram/server";
import { blocksServer } from "@quiz/qt-blocks/server";
import type { AnyQuestionTypeServer } from "@quiz/core/server";
import { shortServer } from "@quiz/qt-short/server";
import {
  type MockVersion,
  type MockQuestion,
  mcqConfig,
  shortNumber,
  codeConfig,
  SUM_TEMPLATE,
  makeQuestion,
  questions,
} from "./questionFixtures";
import { studentView, solutionOf, studentSolutionOf, tryAnswer } from "./questionGrading";

export {
  type MockQuestion,
  RC_REFERENCE,
  RC_STUDENT,
  makeQuestion,
  RICH_CONFIG,
  RICH_LEGACY_CONFIG,
  CLOZE_LABELS_TEXT,
  CATEGORIZE_CONFIG,
  CATEGORIZE_ANSWER,
  CATEGORIZE_BIG_CONFIG,
  CATEGORIZE_BIG_RIGHT,
  CATEGORIZE_BIG_MISS,
  DIAGRAM_CONFIG,
  DIAGRAM_ANSWER,
  LOGIC_CONFIG,
  LOGIC_ANSWER,
  LOGIC_PARTIAL_ANSWER,
  LOGIC_SEQ_CONFIG,
  LOGIC_SEQ_ANSWER,
  BLOCKS_CONFIG,
  BLOCKS_ANSWER,
  BLOCKS_STRAIGHT_ANSWER,
  questions,
} from "./questionFixtures";

export {
  NO_RUNNER,
  type MockSchematic,
  EMPTY_SCHEMATIC,
  ngspiceOutcome,
  mockCircuitDetails,
  studentView,
  type CircuitStimulusLike,
  type CodeCaseLike,
  frozenConfig,
  solutionOf,
  studentSolutionOf,
  tryAnswer,
} from "./questionGrading";

// --- 2. Pools, categories, questions (WP7) --------------------------------
//
// The mock carries real French content — C programming and electronics, the
// two courses above — because an empty-looking pool proves nothing about the
// screen that shows it. Student views go through the SAME pure functions the
// server uses (`@quiz/domain`), so the preview and the try panel show what a
// student would actually receive.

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
  for (const key of Object.keys(coursePools)) coursePools[key] = [];
  readLinks.clear();
  mySubscriptions.clear();
  for (const key of Object.keys(subscriberNames)) delete subscriberNames[key];
}

if (flags.many) inflatePool();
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

// --- Pool members (F-POOL-05) ---------------------------------------------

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

