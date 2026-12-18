/** Question examples, their published versions and the shared sequence for new questions. */
import type { ParametersDraft } from "@quiz/contracts";
import { logicServer } from "@quiz/qt-circuit/server";
import { LOGIC_IEC_LIBRARY, withRoutes } from "@quiz/qt-circuit/canvas";
import type { Schematic } from "@quiz/qt-circuit/client";
import { seedConceptIds } from "./concept";
import { D, iso } from "./runtime";
import { codeimageConfig } from "./codeimage";
import type { DiagramAnswer } from "@quiz/qt-diagram/client";
import { EXAMPLES, type Scene } from "@quiz/diagram/server";
import type { BlocksAnswer } from "@quiz/qt-blocks/client";

export interface MockVersion {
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

export const mcqConfig = (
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

export const shortNumber = (prompt: string, value: number, unit?: string) => ({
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

export const codeConfig = (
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

export const SUM_TEMPLATE = `/* @@lock */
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
