/** Section 4 of the mock — see `index.ts` for the layout. */
import { placeIntros, studentProjectGroup, type StudentActivityGroup } from "@quiz/domain";
import { ContestationFileBody, evaluationConditionsOf } from "@quiz/contracts";
import type {
  AttemptView,
  AutosaveResponse,
  CheckResponse,
  ItemCorrection,
  EvaluationCard,
  EvaluationGradeRow,
  ProjectGradeRow,
  GradeGroup,
  LobbyView,
  ReadyView,
  PracticeCard,
  AttemptEntry,
  ProjectAcceptance,
  ProjectInvitationResent,
  StudentClassroomPage,
  StudentSeat,
  StudentGrades,
  StudentHome as StudentHomeData,
  StudentProject,
  StudentProjectCard,
  StudentCriteriaRow,
  ProjectStudentContestation,
} from "@quiz/contracts";
import {
  D,
  H,
  MockError,
  MockPayload,
  flags,
  iso,
  mockCalculator,
  mockNotepad,
  MOCK_CONDITIONS,
  now,
  on,
  refuse,
  role,
  scene,
  STUDENT_EVAL,
  STUDENT_PROJECT_INVITED,
} from "./runtime";
import {
  BLOCKS_CONFIG,
  LOGIC_CONFIG,
  LOGIC_PARTIAL_ANSWER,
  LOGIC_SEQ_ANSWER,
  LOGIC_SEQ_CONFIG,
  CATEGORIZE_CONFIG,
  CLOZE_LABELS_TEXT,
  DIAGRAM_CONFIG,
  RC_STUDENT,
  RICH_CONFIG,
  ngspiceOutcome,
} from "./pool";
import { OSCILLATOR_PAYLOAD, ngspiceAstableOutcome } from "./oscillator";
import { codeimageConfig, codeimageRunOutcome, codeimageStudentView } from "./codeimage";
import type { AnyQuestionTypeServer, StudentView } from "@quiz/core/server";
import { richServer } from "@quiz/qt-rich/server";
import { categorizeServer } from "@quiz/qt-categorize/server";
import { clozeServer } from "@quiz/qt-cloze/server";
import { diagramServer } from "@quiz/qt-diagram/server";
import { blocksServer } from "@quiz/qt-blocks/server";
import { logicServer } from "@quiz/qt-circuit/server";
import { mcqServer } from "@quiz/qt-mcq/server";
import { pollOfTeacher, teacherPolls } from "./poll";
import { hasMockJournal } from "./journal";
import { hasStudentGroups, studentGroupSetCards } from "./groups";
import { MOCK_PROVIDED } from "./documentIds";
import { findEvaluation } from "./evaluation";
import { mockStudentDocuments } from "./library";
import { roomOr404, studentRooms } from "./org";
import { me } from "./session";
import { studentSurveyCards } from "./survey";

// --- 4. The student: home, lobby and player (WP9) --------------------------
//
// The student persona's scenes: a home with three evaluations, the lobby, a
// running attempt holding one question of every MVP type, a pause and a
// closure. `?scene=` (read in section 0) picks which one the fake backend
// serves:
//
//   ?scene=lobby | ready | running | paused | closed | extend | single | marks
//          | forward | exercise | intro | intro-forward | section | partial
//          (running by default)
//
// `partial` is a partial retake of an exercise (ADR-091): Q1 and Q4 were
// acquired in the previous attempt and come back read-only, marked
// "Acquired"; the student stands on Q1.
//
// `intro` gives Q1 and Q4 the teacher's text before them (ADR-084): the
// paper opens on the passage screen. `intro-forward` is the same paper under
// `forward_only` navigation, where a text once passed cannot be reopened.
// `section` (ADR-143) keeps Q1's text and makes Q4's and Q8's shared by the
// questions after them: two sections, indented in the question list.
//
// `ready` is a running evaluation the student has not started (ADR-076): the
// entry route answers the ready screen until `POST …/attempt/start`.
//
// `marks` is the question list of issue #89 with every state at once:
// answered, "won't answer", flagged, and nothing yet. `forward` is the same
// paper in `forward_only`, its first question validated and closed, so the
// "Validate and continue" step is on screen.
//
// `exercise` is the `running` paper as an EXERCISE: the player's bar then
// opens with its Home button (issue #125), which an exam never has.
//
// `single` serves the SAME attempt cut down to its first question: the
// one-question evaluation the player draws without a progress strip and
// without previous / next.
//
// `extend` is the teacher granting time: the fake stream pushes an
// `attempt.deadline` four seconds in, which is the only way to see the
// countdown jump without a backend.
//
// This one evaluation is NOT one of section 3's: it is the student's side of
// the story, with its own uuid, its own attempt and payloads written by hand
// rather than derived from a pool question — the player is the only screen
// that shows all four types at once, and the four are chosen to be read side
// by side. The teacher's evaluations stay addressable at the same time, so
// `/evaluations/running/live` and `/take/1111…` both work in one browser.
export { STUDENT_EVAL };
const STUDENT_EVAL_NEXT = "11111111-1111-4111-8111-111111111112";
const STUDENT_EVAL_PAST = "11111111-1111-4111-8111-111111111113";
const STUDENT_EVAL_NEXT_TODAY = "11111111-1111-4111-8111-111111111121";
const STUDENT_EVAL_NEXT_TOMORROW = "11111111-1111-4111-8111-111111111122";
const STUDENT_EVAL_NEXT_WEEK = "11111111-1111-4111-8111-111111111123";
export const STUDENT_ATTEMPT = "22222222-2222-4222-8222-222222222222";
export const STUDENT_PAST_ATTEMPT = "22222222-2222-4222-8222-222222222223";
/** F-EVAL-15: an exercise the student already sat twice and may sit again. */
export const STUDENT_EVAL_RETAKE = "11111111-1111-4111-8111-111111111114";
export const STUDENT_RETAKE_ATTEMPT = "22222222-2222-4222-8222-222222222224";
/** Issue #203: a quiz handed in while it still runs, results not out yet. */
const STUDENT_EVAL_HANDED_IN = "11111111-1111-4111-8111-111111111115";
const STUDENT_HANDED_IN_ATTEMPT = "22222222-2222-4222-8222-222222222225";
/**
 * An exercise under the immediate policy, handed in, not released, two of its
 * questions still waiting for a grading: points only, no grade (F-RES-04).
 */
export const STUDENT_EARLY_ATTEMPT = "22222222-2222-4222-8222-222222222226";
const studentItem = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** The evaluation's state follows the scene; everything else is fixed. */
const studentEvaluationState = () =>
  scene === "lobby"
    ? ("lobby" as const)
    : scene === "paused"
      ? ("paused" as const)
      : ("running" as const);

/** The type of the attempt's question n, at index n − 1. */
const STUDENT_TYPES = [
  "mcq",
  "cloze",
  "short",
  "code",
  "circuit",
  "codeimage",
  "rich",
  "categorize",
  "diagram",
  "blocks",
  "logic",
  "logic",
  "cloze",
] as const;

/**
 * The questions of the attempt whose CONFIG the mock holds, with the server
 * half that reads it and the view this student was served: their student
 * view is the type's own `toStudent`, and a check (ADR-124 §3) reads their
 * key from the same half (`toSolution`, `studentSolution`), as the API does. `code`, `circuit` and `codeimage` are not among them — their
 * server halves need Node — so a check of one keys nothing.
 */
interface StudentKeyed {
  server: AnyQuestionTypeServer;
  config: unknown;
  view: StudentView;
}
const STUDENT_KEYED: Partial<Record<number, StudentKeyed>> = {
  /*
   * The mcq whose choices hold a FENCED BLOCK, which is what the rich editor
   * can now write into one (markdown/tiptap.ts): a lead line and a snippet,
   * rendered by `MarkdownView` inside the label of the choice. A bulleted
   * list and a numbered one, nested, in the prompt: the lists a teacher
   * writes in the editor have to reach the player as lists (issue #100).
   */
  1: {
    server: mcqServer,
    config: mcqServer.configSchema.parse({
      configVersion: 2,
      prompt:
        "Quel extrait affiche **l'adresse** de la variable `x` ?\n\n" +
        "- `x` est un `int` local ;\n" +
        "- l'adresse s'affiche avec `%p` :\n" +
        "  1. convertie en `void *`,\n" +
        "  2. sans autre calcul.",
      mode: "single",
      shuffleChoices: false,
      choices: [
        { text: 'Avec l\'opérateur d\'adresse :\n\n```c\nprintf("%p\\n", (void *)&x);\n```', correct: true },
        { text: 'Avec l\'opérateur d\'indirection :\n\n```c\nprintf("%p\\n", (void *)*x);\n```' },
        { text: 'En convertissant la valeur :\n\n```c\nprintf("%p\\n", (void *)x);\n```' },
        { text: 'Avec une fonction de la bibliothèque :\n\n```c\nprintf("%p\\n", addr(x));\n```' },
      ],
    }),
    view: { seed: 0, itemId: "1", shuffle: false },
  },
  /*
   * A dropdown inside a TABLE CELL has to reach the player exactly as an
   * inline one does, which only the real `toStudent` can show.
   */
  2: {
    server: clozeServer,
    config: clozeServer.configSchema.parse({
      configVersion: 2,
      text:
        "Complétez la phrase.\n\n- L'orthographe des noms propres n'est pas notée ;\n- les unités s'écrivent au pluriel.\n\n" +
        "La loi d'{{Ohm|ohm}} relie la tension et le courant : pour un conducteur ohmique, " +
        "U = {{R|la résistance}} × I, où la tension U s'exprime en {{=volts|ampères|ohms|watts}}.\n\n" +
        "| Grandeur | Unité |\n" +
        "| --- | --- |\n" +
        "| Résistance | {{=ohms|volts|ampères}} |\n" +
        "| Courant | {{ohms|volts|=ampères}} |",
      shuffleOptions: false,
    }),
    view: { seed: 0, itemId: "student-item-2", shuffle: false },
  },
  7: { server: richServer, config: RICH_CONFIG, view: { seed: 0, itemId: "7", shuffle: false } },
  8: { server: categorizeServer, config: CATEGORIZE_CONFIG, view: { seed: 11, itemId: "8", shuffle: true } },
  9: { server: diagramServer, config: DIAGRAM_CONFIG, view: { seed: 0, itemId: "9", shuffle: false } },
  10: { server: blocksServer, config: BLOCKS_CONFIG, view: { seed: 0, itemId: "10", shuffle: false } },
  11: { server: logicServer, config: logicServer.configSchema.parse(LOGIC_CONFIG), view: { seed: 0, itemId: "11", shuffle: false } },
  12: { server: logicServer, config: logicServer.configSchema.parse(LOGIC_SEQ_CONFIG), view: { seed: 0, itemId: "12", shuffle: false } },
  /*
   * ADR-138: the cloze shown as LABELS, shuffled: the tray shows each group
   * in its first blank's served order.
   */
  13: {
    server: clozeServer,
    config: clozeServer.configSchema.parse({ configVersion: 2, text: CLOZE_LABELS_TEXT, presentation: "labels" }),
    view: { seed: 5, itemId: "student-item-13", shuffle: true },
  },
};

/** Question n's student view, by its type's own `toStudent`. */
const keyedStudent = (n: number): unknown => {
  const keyed = STUDENT_KEYED[n]!;
  return keyed.server.toStudent(keyed.config, keyed.view);
};

/** ADR-124 §3: the explanations a check shows, for the questions that have one. */
const STUDENT_EXPLANATIONS: Partial<Record<number, string>> = {
  1: "`&x` donne l'adresse de `x`, et `%p` attend un `void *` : d'où la conversion.",
  4: "En parallèle, $R = \\frac{R_1 R_2}{R_1 + R_2}$ : le dénominateur est une **somme**, pas une différence.",
};

/** One question of each MVP type, in French, as `toStudent` would publish it. */
const studentPayloads: Record<number, unknown> = {
  1: keyedStudent(1),
  2: keyedStudent(2),
  3: {
    prompt:
      "Sur une machine 64 bits compilant en LP64 :\n\n- un `long` occupe 8 octets ;\n- un pointeur aussi.\n\nCombien d'octets occupe un `int` en C ?",
    kind: "number",
    placeholder: "4",
  },
  /*
   * The one question of the mock that really RUNS. `runtime: "runno"` sends it
   * to the browser runner (`src/runner/`), so `pnpm dev:mock` — no API, no
   * container engine, nothing — compiles this C with clang.wasm and executes
   * the three cases for real. Which is the only honest way to look at the
   * screen: a stubbed outcome shows the markup, not the feature.
   *
   * The program takes its input from the COMMAND LINE, and the third case
   * checks nothing but the exit code, so the two things the case shape gained
   * are both on screen.
   */
  4: {
    prompt:
      // A list under a `whitespace-pre-wrap` host: the blank lines marked
      // writes between blocks must not show (issue #100).
      "Corrigez r_parallele pour qu'elle renvoie la résistance équivalente de deux résistances en parallèle, en ohms. Les deux valeurs arrivent sur la ligne de commande.\n\n- Un court-circuit doit renvoyer 0 ;\n- un appel sans les deux arguments doit sortir avec le code 2.",
    language: "c",
    runtime: "runno",
    segments: [
      {
        kind: "locked",
        index: null,
        text: "/* Résistance équivalente de deux résistances en parallèle, en ohms. */\n#include <stdio.h>\n#include <stdlib.h>\n",
      },
      {
        kind: "editable",
        index: 0,
        text: "double r_parallele(double r1, double r2)\n{\n    if (r1 == 0 || r2 == 0)\n        return 0;\n    return r1 * r2 / (r1 - r2);\n}\n",
      },
      {
        kind: "locked",
        index: null,
        text: 'int main(int argc, char **argv)\n{\n    if (argc != 3) {\n        fprintf(stderr, "usage: %s R1 R2\\n", argv[0]);\n        return 2;\n    }\n    printf("%.2f\\n", r_parallele(atof(argv[1]), atof(argv[2])));\n    return 0;\n}\n',
      },
    ],
    limits: { timeMs: 2000, memoryMb: 128, outputKb: 64 },
    runsPerMinute: 10,
    visibleCases: [
      {
        name: "deux résistances égales",
        args: ["100", "100"],
        stdin: "",
        expected: "50.00",
        compareStdout: true,
        expectedExitCode: 0,
        points: 1,
      },
      {
        name: "court-circuit",
        args: ["0", "470"],
        stdin: "",
        expected: "0.00",
        compareStdout: true,
        expectedExitCode: 0,
        points: 1,
      },
      {
        name: "arguments manquants",
        args: [],
        stdin: "",
        expected: "",
        compareStdout: false,
        expectedExitCode: 2,
        points: 1,
      },
    ],
    hiddenCount: 3,
    hiddenPoints: 3,
    files: [],
    compileArgs: "",
    allOrNothing: false,
  },
  /*
   * The `circuit` item: the student view of the pool question above, written
   * out here because this attempt is not built from the pool. What is NOT in
   * it is the point — no reference, no hidden stimulus, no tolerance
   * (invariant 4) — and `canSimulate` is what puts the button on the screen.
   */
  5: {
    prompt:
      "La sortie analogique du capteur est bruitée au-delà de quelques kilohertz. " +
      "Câblez entre l'entrée et la sortie du quadripôle un filtre **passe-bas** du " +
      "premier ordre, de fréquence de coupure 1 kHz.",
    palette: { kinds: ["R", "C", "L", "GND"], maxComponents: 4 },
    supplies: { vcc: null, vee: null },
    commonGround: true,
    visibleStimuli: [
      {
        name: "sinus 1 kHz",
        source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 },
        sourceOhms: 0,
        load: { kind: "resistor", ohms: 1_000_000 },
        analysis: { kind: "tran", stopMs: 5, skipMs: 0, points: 500 },
        points: 2,
      },
    ],
    hiddenCount: 1,
    hiddenPoints: 1,
    canSimulate: true,
    showExpected: false,
    simulationsPerMinute: 10,
    ...(flags.oscillator ? OSCILLATOR_PAYLOAD : {}),
  },
  /*
   * The `codeimage` item (ADR-021): the pool question's student view — the
   * target travels, the reference solution does not. Its runtime is the
   * server's, so "Run" goes through `POST /attempts/:id/simulate` below and
   * draws the mock's own picture of the student's attempt.
   */
  6: codeimageStudentView(codeimageConfig()),
  /*
   * The `rich` item (issue #192): an essay, whose rubric and model answer the
   * student view never carries — the pool question's own `toStudent`.
   */
  7: keyedStudent(7),
  /*
   * The `categorize` item (docs/04 §4.13): the columns without their key,
   * the cards in this student's shuffled order — the type's own `toStudent`.
   */
  8: keyedStudent(8),
  /*
   * The `diagram` item (docs/04 §4.14): the kind and the starter, never the
   * reference — the type's own `toStudent`.
   */
  9: keyedStudent(9),
  /*
   * The `blocks` item (docs/04 §4.17): the visible warehouses and the
   * starter; the hidden warehouses as a count, never their maps — the type's
   * own `toStudent`.
   */
  10: keyedStudent(10),
  /*
   * The `logic` item (docs/04 §4.18): the names of the inputs and of the
   * output, never its expression — the type's own `toStudent`.
   */
  11: keyedStudent(11),
  // The sequential `logic` item (§4.18, phase 2): never a vector.
  12: keyedStudent(12),
  // The cloze shown as labels (ADR-138).
  13: keyedStudent(13),
};

/** The attempt's mutable half: what the student typed, and where they are. */
interface StoredAnswer {
  payload: unknown;
  revision: number;
  done: boolean;
  skipped?: boolean;
  flagged?: boolean;
  /** ADR-124 §3: checked, locked since, and the correction the check answered. */
  correction?: ItemCorrection;
}
const studentAnswers = new Map<string, StoredAnswer>();
/*
 * The circuit item opens with something already on the canvas — the RC with
 * its ground wires missing. An empty box would show the empty state and
 * nothing else, and the strip under the drawing is half of what this type IS.
 */
studentAnswers.set(studentItem(5), { payload: { schematic: RC_STUDENT }, revision: 1, done: false });
// The logic item opens on a circuit with its third AND missing: play mode has something to light.
studentAnswers.set(studentItem(11), { payload: LOGIC_PARTIAL_ANSWER, revision: 1, done: false });
// The sequential one opens on its divide-by-two: play mode has a flip-flop to clock.
studentAnswers.set(studentItem(12), { payload: LOGIC_SEQ_ANSWER, revision: 1, done: false });
// The essay opens half written, so the counter under the field has something to count.
studentAnswers.set(studentItem(7), {
  payload: {
    text:
      "Chaque appel de fonction empile un **cadre** : l'adresse de retour et les variables locales.\n\n" +
      "La pile a une taille fixe. Une récursion sans condition d'arrêt finit par",
  },
  revision: 1,
  done: false,
});
let studentPosition: string | null = studentItem(1);
// ADR-143: the section of question 4 untouched, so its text is still to read.
if (scene === "section") for (const n of [4, 5, 6, 7]) studentAnswers.delete(studentItem(n));
/** ADR-084: the passages of `?scene=intro`, by question number. */
const STUDENT_INTROS: Record<number, string> = {
  1:
    "## Avant de commencer\n\nLisez les chapitres 8 et 9 du polycopié (**pointeurs** et **lois de Kirchhoff**). " +
    "Les trois premières questions portent sur le chapitre 8.\n\n- Une seule réponse par question à choix\n- Le code se compile en C17",
  4:
    "## Partie 2 — Code\n\nLes questions suivantes demandent d'écrire du code. Relisez votre fonction avant de continuer : " +
    "`r_parallele` doit gérer une résistance nulle.",
};
/** ADR-143: the texts of `?scene=section` that open a section, by question number. */
const STUDENT_SECTIONS: Record<number, string> = {
  4: STUDENT_INTROS[4]!,
  8:
    "## Partie 3 — Schémas\n\nLes questions 8 à 13 portent sur les schémas du chapitre 9 : " +
    "circuits, diagrammes et blocs. Gardez le polycopié ouvert à la page 112.",
};

/** What the server places before each question of the paper (`placeIntros`), and the section of each. */
const studentPlaced = (numbers: readonly number[]) => {
  const items = numbers.map((n) => {
    const section = scene === "section" ? STUDENT_SECTIONS[n] : undefined;
    const own = scene === "intro" || scene === "intro-forward" || scene === "section" ? STUDENT_INTROS[n] : undefined;
    return section !== undefined
      ? { id: studentItem(n), intro: section, introScope: "following" as const }
      : { id: studentItem(n), intro: own ?? null, introScope: "item" as const };
  });
  return placeIntros(items, items, (item) => item).map((placed, rank) => ({ ...placed, n: numbers[rank]! }));
};

if (scene === "marks" || scene === "forward") {
  // Q1 answered, Q2 left on purpose, Q3 flagged and still empty (where the
  // student is), Q4 flagged with an answer; Q5 answered, Q6 untouched.
  studentAnswers.set(studentItem(1), {
    payload: { selected: [1] },
    revision: 2,
    done: scene === "forward",
  });
  studentAnswers.set(studentItem(2), { payload: null, revision: 0, done: false, skipped: true });
  studentAnswers.set(studentItem(3), { payload: null, revision: 0, done: false, flagged: true });
  studentAnswers.set(studentItem(4), {
    payload: {
      regions: [
        "double r_parallele(double r1, double r2)\n{\n    if (r1 == 0 || r2 == 0)\n        return 0;\n    return r1 * r2 / (r1 + r2);\n}\n",
      ],
    },
    revision: 3,
    done: false,
    flagged: true,
  });
  studentPosition = studentItem(scene === "forward" ? 2 : 3);
}
// `exercise`: the code question holds the student's (wrong) fix, so it can
// be checked as it stands (ADR-124 §3).
if (scene === "exercise") {
  studentAnswers.set(studentItem(4), {
    payload: {
      regions: [
        "double r_parallele(double r1, double r2)\n{\n    if (r1 == 0 || r2 == 0)\n        return 0;\n    return r1 * r2 / (r1 - r2);\n}\n",
      ],
    },
    revision: 1,
    done: false,
  });
}
/** ADR-091: the questions `?scene=partial` carried over from the previous attempt. */
const PARTIAL_ACQUIRED = new Set([1, 4]);
if (scene === "partial") {
  studentAnswers.set(studentItem(1), { payload: { selected: [1] }, revision: 2, done: false });
  studentAnswers.set(studentItem(4), {
    payload: {
      regions: [
        "double r_parallele(double r1, double r2)\n{\n    if (r1 == 0 || r2 == 0)\n        return 0;\n    return r1 * r2 / (r1 + r2);\n}\n",
      ],
    },
    revision: 3,
    done: false,
  });
  studentPosition = studentItem(1);
}
/** The scenes served as an exercise rather than an exam. */
const exerciseScene = scene === "exercise" || scene === "partial";
export const BASE_DEADLINE = now + 14 * 60_000 + 32_000;
export let studentDeadline = BASE_DEADLINE;
/**
 * The fake SSE stream (`index.ts`) grants time on `?scene=extend`, which is
 * the only write to the deadline from outside this section.
 */
export const setStudentDeadline = (at: number) => {
  studentDeadline = at;
};

/** The settings of the student's evaluation, which every one of its views states. */
const studentSettings = (): AttemptView["evaluation"]["settings"] => ({
  navigation: scene === "forward" || scene === "intro-forward" ? "forward_only" : "free",
  lobby: "manual",
  shuffleItems: false,
  shuffleChoices: true,
  timing: "duration",
  logVisibility: true,
  requireFullscreen: false,
  ...(flags.negative ? { negativeMarking: true } : {}),
  // Issue #270, ADR-051: `?seb=1`, `?kiosk=1` — the trusted clients of the exam.
  ...(flags.seb ? { safeExamBrowser: true } : {}),
  ...(flags.kiosk ? { kiosk: true } : {}),
  ...mockCalculator(),
  ...mockNotepad(),
  // ADR-091: the exercise of `?scene=partial` retakes the questions to review.
  ...(scene === "partial"
    ? { retakes: { enabled: true, keep: "best", maxAttempts: 3, scope: "to_review" } as const }
    : {}),
});

/**
 * ADR-079: what the server builds for this student — 20 minutes, a third
 * more. `kiosk`: the `/pair` mock's exam is a kiosk one whatever `?kiosk=`.
 */
export const studentConditions = (kiosk = false) =>
  evaluationConditionsOf({
    mode: exerciseScene ? "exercise" : "exam",
    settings: { ...studentSettings(), ...(kiosk ? { kiosk } : {}), conditions: flags.empty ? [] : MOCK_CONDITIONS },
    durationS: 20 * 60,
    closesAt: null,
    timeBonusPercent: 33,
    // ADR-144 §7: two of PRG1's documents, counted (none under `?empty=1`).
    documentCount: flags.empty ? 0 : mockStudentDocuments(MOCK_PROVIDED).length,
  });

/** What the student may read now (ADR-144 §7): the selection while the attempt runs, none otherwise. */
const studentDocuments = () =>
  flags.empty || scene === "closed" || scene === "paused" ? [] : mockStudentDocuments(MOCK_PROVIDED);

/** What question n is worth. */
const studentItemPoints = (n: number): number => (n === 4 ? 5 : n === 5 || n === 7 ? 3 : n === 3 ? 1 : 2);

/** The question numbers of the paper, in its order. */
const studentNumbers = (): number[] => (scene === "single" ? [1] : STUDENT_TYPES.map((_, i) => i + 1));

export const studentAttemptView = (): AttemptView => ({
  conditions: studentConditions(),
  documents: studentDocuments(),
  attempt: {
    id: STUDENT_ATTEMPT,
    // `closed` is the deadline case of F-LIVE-07: the server expired the
    // attempt while the evaluation itself is still running for the others.
    state: scene === "closed" ? "expired" : "in_progress",
    startedAt: iso(-6 * 60_000),
    deadlineAt: new Date(studentDeadline).toISOString(),
    lastItemId: studentPosition,
    serverNow: new Date().toISOString(),
    preview: false,
    readOnly: scene === "closed",
  },
  evaluation: {
    id: STUDENT_EVAL,
    title: "Quiz 3 — Pointeurs et lois fondamentales",
    mode: exerciseScene ? "exercise" : "exam",
    state: studentEvaluationState(),
    settings: studentSettings(),
    feedbackPolicy: {
      when: "on_release",
      showAnswer: true,
      showKey: false,
      showExplanation: false,
      showHiddenCaseNames: true,
      showTeacherComment: true,
    },
    pausedAt: scene === "paused" ? iso(-30_000) : null,
    totalPoints: 10,
  },
  items: studentPlaced(studentNumbers()).map(({ n, intro, sectionIntro, section }) => {
    const stored = studentAnswers.get(studentItem(n));
    return {
      id: studentItem(n),
      position: n - 1,
      points: studentItemPoints(n),
      type: STUDENT_TYPES[n - 1]!,
      milestone: n === 3,
      // The circuit, a bonus question (ADR-052): the player's label.
      counting: n === 5 ? ("bonus" as const) : ("normal" as const),
      intro,
      section,
      sectionIntro,
      // ADR-026: what `toStudent` adds to a choice question under negative marking.
      student:
        n === 1 && flags.negative
          ? { ...(studentPayloads[n] as object), negativeMarking: true }
          : studentPayloads[n],
      answer: stored?.payload ?? null,
      revision: stored?.revision ?? 0,
      markedDone: stored?.done ?? false,
      skipped: stored?.skipped ?? false,
      flagged: stored?.flagged ?? false,
      // `forward_only` closes a validated question (F-LIVE-08).
      locked: scene === "forward" && stored?.done === true,
      acquired: scene === "partial" && PARTIAL_ACQUIRED.has(n),
      // ADR-124 §3: a checked question comes back locked, with its correction.
      checked: stored?.correction !== undefined,
      correction: stored?.correction ?? null,
    };
  }),
});

export const studentLobbyView = (): LobbyView => ({
  evaluation: {
    id: STUDENT_EVAL,
    title: "Quiz 3 — Pointeurs et lois fondamentales",
    state: "lobby",
  },
  conditions: studentConditions(),
  present: 18,
  enrolled: 24,
  serverNow: new Date().toISOString(),
});

/** `days` from today, at hh:mm on the browser's clock. */
const localAt = (days: number, hh: number, mm: number): string => {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  d.setHours(hh, mm, 0, 0);
  return d.toISOString();
};

/** Later today: 23:30, or ten minutes from now once that is less than half an hour away. */
const todayLater = (): string => {
  const late = localAt(0, 23, 30);
  return Date.parse(late) - now > 30 * 60_000 ? late : iso(10 * 60_000);
};

/** A scheduled card of PRG1-2026, opening at `opensAt`. */
const upcomingCard = (
  id: string,
  title: string,
  mode: "exam" | "exercise",
  opensAt: string,
): EvaluationCard => ({
  id,
  title,
  mode,
  state: "scheduled",
  classroomId: "r1",
  classroomName: "PRG1-2026",
  courseCode: "PRG1",
  opensAt,
  closesAt: new Date(Date.parse(opensAt) + (mode === "exam" ? 45 * 60_000 : 7 * D)).toISOString(),
  durationS: mode === "exam" ? 30 * 60 : null,
  attemptId: null,
  attemptState: null,
  attemptStartedAt: null,
  grade: null,
  deadlineAt: null,
  retakes: null,
  results: "none",
  trustedClients: [],
  conditions: null,
});

/** The evaluations' half of the home, as the `live` module answers it: the cards before they are tagged. */
interface EvaluationHome {
  polls: StudentHomeData["polls"];
  open: EvaluationCard[];
  upcoming: EvaluationCard[];
  past: EvaluationCard[];
}

const evaluationHome = (): EvaluationHome => {
  if (flags.empty) {
    return { polls: [], open: [], upcoming: [], past: [] };
  }
  const room = { classroomId: "r1", classroomName: "PRG1-2026", courseCode: "PRG1" };
  return {
    // Issue #163: the running polls of the student's classroom, like the API
    // lists them — a classroom's poll, running, whose roster holds this
    // account. An anonymous poll and an ended one are on no home. A poll the
    // teacher persona launches for PRG1-2026 in this tab shows up here too.
    polls: teacherPolls.flatMap((tp) => {
      const poll = pollOfTeacher(tp);
      return tp.classroomId === room.classroomId &&
        poll !== null &&
        poll.state === "running" &&
        !poll.anonymous &&
        poll.offRoster !== true
        ? [{ id: tp.id, code: tp.code, ...room }]
        : [];
    }),
    open: [
      {
        id: STUDENT_EVAL,
        title: "Quiz 3 — Pointeurs et lois fondamentales",
        mode: "exam",
        state: studentEvaluationState(),
        ...room,
        opensAt: iso(-6 * 60_000),
        closesAt: iso(14 * 60_000),
        durationS: 20 * 60,
        attemptId: scene === "lobby" ? null : STUDENT_ATTEMPT,
        attemptState: scene === "lobby" ? null : "in_progress",
        attemptStartedAt: scene === "lobby" ? null : iso(-5 * 60_000),
        grade: null,
        deadlineAt: scene === "lobby" ? null : new Date(studentDeadline).toISOString(),
        retakes: null,
        results: "pending",
        // Issue #270: `?seb=1` makes this exam a Safe Exam Browser one;
        // ADR-051: `?kiosk=1` a kiosk-station one (both: either).
        trustedClients: [...(flags.seb ? ["seb" as const] : []), ...(flags.kiosk ? ["kiosk" as const] : [])],
        // ADR-079 §7: a trusted-client card carries the conditions the SEB dialog states.
        conditions: flags.seb || flags.kiosk ? studentConditions() : null,
      },
      {
        id: STUDENT_EVAL_RETAKE,
        title: "Série 3 — Pointeurs, entraînement",
        mode: "exercise",
        state: "running",
        ...room,
        opensAt: iso(-2 * D),
        closesAt: iso(5 * D),
        durationS: null,
        attemptId: STUDENT_RETAKE_ATTEMPT,
        attemptState: "submitted",
        attemptStartedAt: iso(-D),
        grade: null,
        deadlineAt: null,
        retakes: {
          keep: "best",
          maxAttempts: 3,
          // ADR-091: the card opens the results page, where the choice is.
          scope: "to_review",
          attemptCount: 2,
          canRetake: true,
          kept: {
            attemptId: STUDENT_RETAKE_ATTEMPT,
            attemptNumber: 2,
            score: { points: 7.5, totalPoints: 10, pendingCount: 0 },
          },
        },
        // Between two attempts the page shows the correction (ADR-124).
        results: "available",
        trustedClients: [],
        conditions: null,
      },
    ],
    // Grouped by day on the page (Today, Tomorrow, This week, Later): one
    // card per bucket, dated on the browser's clock so that every bucket is
    // drawn whatever the day — but "This week", from Friday on, as in reality.
    upcoming: [
      upcomingCard(STUDENT_EVAL_NEXT, "Série 4 — Récursivité", "exercise", localAt(10, 10, 15)),
      upcomingCard(STUDENT_EVAL_NEXT_TODAY, "Quiz 4 — Structures", "exam", todayLater()),
      upcomingCard(STUDENT_EVAL_NEXT_TOMORROW, "Série 3bis — Chaînes", "exercise", localAt(1, 8, 30)),
      upcomingCard(STUDENT_EVAL_NEXT_WEEK, "Quiz 5 — Fichiers", "exam", localAt(2, 14, 0)),
    ],
    past: [
      // Issue #203: handed in, the quiz still running, `on_release`. Past for
      // the student (nothing left to do), and no button: nothing to read yet.
      {
        id: STUDENT_EVAL_HANDED_IN,
        title: "Quiz 3bis — Allocation dynamique",
        mode: "exam",
        state: "running",
        ...room,
        opensAt: iso(-40 * 60_000),
        closesAt: iso(20 * 60_000),
        durationS: 30 * 60,
        attemptId: STUDENT_HANDED_IN_ATTEMPT,
        attemptState: "submitted",
        attemptStartedAt: iso(-35 * 60_000),
        grade: null,
        deadlineAt: iso(-5 * 60_000),
        retakes: null,
        results: "pending",
        trustedClients: [],
        conditions: null,
      },
      {
        id: STUDENT_EVAL_PAST,
        title: "Quiz 2 — Tableaux et chaînes",
        mode: "exam",
        state: "released",
        ...room,
        opensAt: iso(-8 * D),
        closesAt: iso(-8 * D + 20 * 60_000),
        durationS: 20 * 60,
        attemptId: STUDENT_PAST_ATTEMPT,
        attemptState: "submitted",
        attemptStartedAt: iso(-8 * D),
        grade: null,
        deadlineAt: null,
        retakes: null,
        results: "available",
        trustedClients: [],
        conditions: null,
      },
    ],
  };
};

// M3-09a, M3-13 (F-PROJ-04, F-PROJ-05, F-PROJ-07, F-PROJ-15): the student's
// projects of PRG1-2026 under `?projects=1`, one per state of the row's
// button (`docs/merge/05-web.md` §5.3) and of the page: in progress with an
// indicative score (ready), to accept (the project open, no repository), an
// invitation pending, one whose repository GitHub lost, one starting in
// three days, one locked that was never accepted, one released. With
// `?unlinked=1` the persona has no GitHub account, so the open ones lead to
// linking it. Accept (`?provisioning=1`: twenty seconds; `?refused=1`:
// `repo_name_taken`; `?stale=1`: `github_account_stale`) gives the accepting
// card its repository, with the invitation pending, for the rest of the
// page's life; Resend keeps the staff's minute. Hand-written, like the home:
// the teacher's projects of `project.ts` are another persona's world.
// `?notices=1` (M3-09c): the fake stream pushes to the open project's
// repository a moment after the page's first read and hints `projects`, so
// the page's notices can be seen (`arriveStudentProjectActivity`).
export const STUDENT_PROJECT_OPEN = "77777777-7777-4777-8777-777777777701";
export const STUDENT_PROJECT_SOON = "77777777-7777-4777-8777-777777777702";
export const STUDENT_PROJECT_PAST = "77777777-7777-4777-8777-777777777703";
export const STUDENT_PROJECT_ACCEPT = "77777777-7777-4777-8777-777777777704";
export { STUDENT_PROJECT_INVITED };
export const STUDENT_PROJECT_LOCKED = "77777777-7777-4777-8777-777777777706";
export const STUDENT_PROJECT_DELETED = "77777777-7777-4777-8777-777777777707";
/** Locked at the deadline with a repository: its score is frozen, still indicative (M3-14l). */
export const STUDENT_PROJECT_FROZEN = "77777777-7777-4777-8777-777777777708";
/** Past its deadline under the `commit` strategy: the repository stays open, the card never says locked (#958). */
export const STUDENT_PROJECT_COMMIT = "77777777-7777-4777-8777-777777777709";
export const STUDENT_PROJECT_IDS = [
  STUDENT_PROJECT_OPEN,
  STUDENT_PROJECT_SOON,
  STUDENT_PROJECT_PAST,
  STUDENT_PROJECT_ACCEPT,
  STUDENT_PROJECT_INVITED,
  STUDENT_PROJECT_LOCKED,
  STUDENT_PROJECT_DELETED,
  STUDENT_PROJECT_FROZEN,
  STUDENT_PROJECT_COMMIT,
] as const;
/** The student's repository of a project, `<slug>-<login>` in the classroom's organization, the slug from the title's head ("Labo 1 — …" ⇒ `labo-1`). */
const studentRepoName = (title: string) =>
  `heig-tin-info/${title.split(" — ")[0]!.normalize("NFD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase()}-lea-perret`;

/** The projects accepted in this page's life (Accept below), their invitation pending. */
const acceptedHere = new Set<string>();
/** When each invitation was last resent here: the staff's minute (F-PROJ-07). */
const resentAt = new Map<string, number>();
/** The pushes to the open project's repository in this page's life (`?notices=1`): each one scores two points more. */
let pushedHere = 0;

/** `?notices=1` (F-PROJ-21, M3-09c): a push lands on the open project's repository, with its score; the stream then hints `projects`. */
export function arriveStudentProjectActivity(): void {
  pushedHere += 1;
}

/** A card before the state of its work and its workspace, which the view below reads (M3-14i). */
type CardFacts = Omit<StudentProjectCard, "work" | "workspace">;

const cardFacts = (): CardFacts[] => {
  if (!flags.projects || flags.empty) return [];
  const base = {
    kind: "project" as const,
    classroomId: "r1",
    classroomName: "PRG1-2026",
    courseCode: "PRG1",
    githubLinked: !flags.unlinked,
  };
  const repo = (title: string, invitation: "pending" | "accepted") => {
    const fullName = studentRepoName(title);
    return { repoFullName: fullName, repoUrl: `https://github.com/${fullName}`, invitation };
  };
  const none = { invitation: null, repoFullName: null, repoUrl: null };
  const toAccept = (id: string, title: string) =>
    acceptedHere.has(id) ? { status: "in_progress" as const, ...repo(title, "pending") } : { status: "to_accept" as const, ...none };
  return [
    { ...base, id: STUDENT_PROJECT_OPEN, title: "Labo 1 — Pointeurs et tableaux", startAt: iso(-3 * D), deadlineAt: iso(6 * D + 4 * H), status: "in_progress", ...repo("Labo 1", "accepted") },
    { ...base, id: STUDENT_PROJECT_ACCEPT, title: "Labo 2 — Listes chaînées", startAt: iso(-D), deadlineAt: iso(13 * D), ...toAccept(STUDENT_PROJECT_ACCEPT, "Labo 2") },
    { ...base, id: STUDENT_PROJECT_INVITED, title: "Mini-projet — Jeu de la vie", startAt: iso(-2 * D), deadlineAt: iso(27 * D), status: "in_progress", ...repo("Mini-projet", flags.codespace ? "accepted" : "pending") },
    // ^ With `?codespace=1` it runs under Safe Exam Browser (below), where nobody is invited (ADR-047 §2): its view has no invitation.
    // Provisioned, then deleted on GitHub: the card names no repository (M3-09a).
    { ...base, id: STUDENT_PROJECT_DELETED, title: "Labo 1b — Révision des pointeurs", startAt: iso(-5 * D), deadlineAt: iso(2 * D), status: "in_progress", ...none },
    { ...base, id: STUDENT_PROJECT_SOON, title: "Labo 3 — Arbres binaires", startAt: iso(3 * D), deadlineAt: iso(17 * D), ...toAccept(STUDENT_PROJECT_SOON, "Labo 3") },
    { ...base, id: STUDENT_PROJECT_LOCKED, title: "Exercice préliminaire — Compilation", startAt: iso(-30 * D), deadlineAt: iso(-14 * D), status: "locked", ...none },
    { ...base, id: STUDENT_PROJECT_FROZEN, title: "Labo 0b — Débogage", startAt: iso(-25 * D), deadlineAt: iso(-2 * D), status: "locked", ...repo("Labo 0b", "accepted") },
    { ...base, id: STUDENT_PROJECT_COMMIT, title: "Labo 0c — Makefile", startAt: iso(-20 * D), deadlineAt: iso(-1 * D), status: "deadline_passed", ...repo("Labo 0c", "accepted") },
    { ...base, id: STUDENT_PROJECT_PAST, title: "Labo 0 — Prise en main", startAt: iso(-21 * D), deadlineAt: iso(-7 * D), status: "released", ...repo("Labo 0", "accepted") },
  ];
};

/**
 * `?pjcriteria=1` (ADR-106 §9, L-02f): the open, the frozen and the released
 * project are graded by criteria, and their views carry the student's table
 * in each state — before the definitive freeze (points indicative, the llm
 * criteria not graded yet, no rationale), after it (the provisional
 * rationales; the teacher-only criterion still empty), and released (every
 * row validated, the rationales final; 18 / 20 as the release says). On the
 * released one (ADR-139 §13) the tests' criterion may still be contested,
 * three are (awaiting, accepted with its reply, refused), and a fourth was
 * before a reload took it out of the criteria; the window holds two more
 * days, and a reason sent here is kept for the page's life.
 */
const studentCriteria = (card: CardFacts): StudentCriteriaRow[] | null => {
  if (!flags.pjcriteria) return null;
  const state = card.id === STUDENT_PROJECT_OPEN ? "open" : card.id === STUDENT_PROJECT_FROZEN ? "frozen" : card.id === STUDENT_PROJECT_PAST ? "released" : null;
  if (state === null) return null;
  const final = state === "released";
  const leaf = (criterionId: string, description: string, max: number, points: Record<typeof state, number | null>, rationale?: string, locked = false) => {
    const obtained = points[state];
    return {
      criterionId,
      section: criterionId.split(".")[0]!,
      description,
      max,
      points: obtained,
      state: obtained === null ? ("empty" as const) : final ? ("validated" as const) : ("indicative" as const),
      locked,
      // ADR-139 §13: below the top of its range, released, not contested yet, the window open.
      contestable: final && obtained !== null && obtained < max && !studentContestations().some((c) => c.criterionId === criterionId),
      ...(rationale !== undefined && state !== "open" && obtained !== null ? { rationale } : {}),
    };
  };
  return [
    leaf("rendu.compile", "Le programme compile sans avertissement", 2, { open: 2, frozen: 2, released: 2 }),
    leaf("rendu.tests", "Les tests fournis passent", 6, { open: 4, frozen: 5, released: 5.5 }),
    leaf(
      "code.pointeurs",
      "Utilisation correcte des pointeurs et de l'arithmétique des pointeurs",
      4,
      { open: 3.5, frozen: 3.5, released: 3.5 },
      "Les parcours de tableau utilisent l'arithmétique des pointeurs à bon escient.\nDans inverser, l'indice n - i déborde d'une case quand n est pair.",
      true,
    ),
    leaf(
      "code.memoire",
      "Toute mémoire allouée est libérée",
      4,
      { open: null, frozen: 2.5, released: 3.5 },
      "La liste est libérée, mais le tampon de lecture de lire_ligne ne l'est jamais.",
    ),
    leaf(
      "rapport.analyse",
      "Le rapport justifie les choix de conception",
      3,
      { open: null, frozen: 2, released: 2.5 },
      "Le choix d'un tableau dynamique est motivé ; la complexité de l'insertion n'est pas discutée.",
    ),
    leaf("git.commits", "Historique de commits lisible et régulier", 1, { open: null, frozen: null, released: 1 }),
  ];
};

/** The reasons sent from the released project's page in this page's life (ADR-139 §13). */
const filedHere = new Map<string, ProjectStudentContestation>();

/** The released project's contestations (`?pjcriteria=1`): three on its criteria, one on a criterion removed since, and those sent here. */
const studentContestations = (): ProjectStudentContestation[] => {
  if (!flags.pjcriteria) return [];
  const at = (hours: number) => iso(-5 * D + hours * H);
  return [
    ...filedHere.values(),
    {
      criterionId: "code.memoire",
      criterionDescription: "Toute mémoire allouée est libérée",
      pointsAtFiling: 3.5,
      maxAtFiling: 4,
      bonusAtFiling: null,
      state: "open",
      reason: "Le tampon de lire_ligne est libéré dans main, ligne 84, après la boucle de lecture.",
      filedAt: at(40),
      reply: null,
      resolvedAt: null,
    },
    {
      criterionId: "code.pointeurs",
      criterionDescription: "Utilisation correcte des pointeurs et de l'arithmétique des pointeurs",
      pointsAtFiling: 3.5,
      maxAtFiling: 4,
      bonusAtFiling: null,
      state: "accepted",
      reason: "Avec n pair, la boucle s'arrête à n / 2 - 1 : l'indice n - i ne sort jamais du tableau.",
      filedAt: at(20),
      reply: "Vous avez raison, la justification était fausse sur ce point. Les points restent : la fonction inverser ne traite pas le tableau vide.",
      resolvedAt: at(46),
    },
    {
      criterionId: "rapport.analyse",
      criterionDescription: "Le rapport justifie les choix de conception",
      pointsAtFiling: 2.5,
      maxAtFiling: 3,
      bonusAtFiling: null,
      state: "refused",
      reason: "La complexité de l'insertion est discutée dans la conclusion.",
      filedAt: at(22),
      reply: "La conclusion la nomme sans la justifier. Les points restent.",
      resolvedAt: at(50),
    },
    {
      criterionId: "rapport.orthographe",
      criterionDescription: "L'orthographe est soignée",
      pointsAtFiling: 0.5,
      maxAtFiling: 1,
      bonusAtFiling: null,
      state: "open",
      reason: "Le correcteur signale deux fautes, pas huit.",
      filedAt: at(30),
      reply: null,
      resolvedAt: null,
    },
  ];
};

/** The released project graded by criteria: its window, two days left of the seven after its release. */
const contestedHere = (card: CardFacts) => flags.pjcriteria && card.id === STUDENT_PROJECT_PAST;

/**
 * The view of one of the cards above: its repository as the card names it
 * (deleted on the one GitHub lost), a current score on the open one, the
 * frozen score and the release on the past one, nothing yet on a pending
 * invitation.
 */
const studentProjectView = (card: CardFacts): StudentProject => {
  const { invitation, repoFullName, repoUrl, ...facts } = card;
  const sha = (seed: string) => seed.repeat(40).slice(0, 40);
  const released = card.status === "released";
  const criteria = studentCriteria(card);
  // The open project's repository moves with each push of `?notices=1`: another commit, two points more.
  const pushes = card.id === STUDENT_PROJECT_OPEN ? pushedHere : 0;
  const at = released ? iso(-7 * D - 3 * H) : pushes > 0 ? new Date().toISOString() : iso(-2 * H);
  const deleted = card.id === STUDENT_PROJECT_DELETED;
  const url = repoUrl ?? `https://github.com/${studentRepoName(card.title)}`;
  const graded = invitation === "accepted" && !deleted;
  // `?collected=1` (ADR-130): the frozen project, worked online, was collected at its deadline; with
  // `?sebproject=1` or `?stationproject=1`, the confined session's project too, to show the page inside SEB.
  const collectedHere = flags.collected && card.id === STUDENT_PROJECT_FROZEN;
  const collected =
    collectedHere || (flags.collected && (flags.sebproject || flags.stationproject) && card.id === STUDENT_PROJECT_INVITED);
  const repo: StudentProject["repo"] =
    repoFullName === null && !deleted
      ? null
      : {
          fullName: repoFullName ?? studentRepoName(card.title),
          url,
          // The SEB project of `?codespace=1` invites nobody (ADR-047 §2): no invitation at all.
          invitation: flags.codespace && card.id === STUDENT_PROJECT_INVITED ? null : (invitation ?? "accepted"),
          deleted,
          locked: released || card.status === "locked",
          // ADR-139 §13: the released project of `?pjcriteria=1` is a group's repository, whose contestations the group shares.
          group: contestedHere(card),
          lastCommit: graded || deleted ? { sha: sha(`${card.id.slice(-2)}${pushes}`), at } : null,
          commits: graded ? (released ? 23 : 11 + pushes) : 0,
          ciStatus: graded ? "pass" : "none",
          collected,
          run: graded
            ? { sha: sha(`${card.id.slice(-2)}${pushes}`), url: `${url}/actions/runs/${card.id.slice(-4)}`, conclusion: "success", completedAt: at }
            : null,
          score: !graded
            ? null
            : released
              ? { points: 18, max: 20, grade: { grade: 5.5 }, frozen: true }
              : criteria
                ? // Graded by criteria: the CI's `GRADE` is its two checks' points over their 8 (ADR-119 §12), and no grade (`ciShareOnly`).
                  { points: Math.min(8, (card.id === STUDENT_PROJECT_FROZEN ? 7 : 6) + pushes), max: 8, grade: null, frozen: card.status === "locked" }
                : { points: Math.min(40, 34 + 2 * pushes), max: 40, grade: { grade: 5.3 }, frozen: card.status === "locked" || card.status === "deadline_passed" },
        };
  return {
    ...facts,
    seat: flags.staffseat ? ("staff" as const) : ("student" as const),
    gradingMode: criteria === null ? "auto" : "criteria",
    repo,
    release: released
      ? { at: iso(-5 * D), points: 18, max: 20, grade: { grade: 5.5 }, comment: "Très bon travail, attention aux fuites mémoire dans la libération de la liste.", adjustmentComment: null }
      : null,
    criteria,
    contestationClosesAt: contestedHere(card) ? iso(2 * D) : null,
    contestations: contestedHere(card) ? studentContestations() : [],
    // ADR-132 §10: the teacher wrote with their last sync, on the open project and on the frozen one (skipped, told all the same).
    projectUpdate:
      card.id === STUDENT_PROJECT_OPEN || card.id === STUDENT_PROJECT_FROZEN
        ? { text: "Le test 3 attendait un mauvais arrondi : il est corrigé.\nRien à changer dans votre code.", at: iso(-1 * D) }
        : null,
    // `?codespace=1` (ADR-047, M6-06): the open project runs in the workspace, the invited one under Safe Exam Browser;
    // `?pjkiosk=1` (ADR-089): the open one at SEB or kiosk, the invited one at Kiosk only.
    // `?hybrid=1` (ADR-149): the open one at the students' choice.
    // `?collected=1` (ADR-130): the frozen one was worked online.
    workspace: collectedHere
      ? { mode: "online", devices: "any" }
      : !flags.codespace
        ? null
        : card.id === STUDENT_PROJECT_OPEN
          ? flags.pjkiosk
            ? { mode: "online_seb", devices: "either" }
            : { mode: flags.hybrid ? "hybrid" : "online", devices: "any" }
          : card.id === STUDENT_PROJECT_INVITED
            ? { mode: "online_seb", devices: flags.pjkiosk ? "kiosk" : "seb" }
            : null,
    serverNow: new Date().toISOString(),
  };
};

/**
 * The cards with the state of their work (M3-14i) and their workspace, read
 * off their view as the server reads both: once the invitation is accepted,
 * the indicative score left out once released.
 */
const studentProjectCards = (): StudentProjectCard[] =>
  cardFacts().map((card) => {
    const view = studentProjectView(card);
    const repo = card.invitation === "accepted" ? view.repo : null;
    const workspace = view.workspace;
    if (repo === null) return { ...card, work: null, workspace };
    const { lastCommit, commits, ciStatus, score, collected } = repo;
    return { ...card, work: { lastCommit, commits, ciStatus, score: card.status === "released" ? null : score, collected }, workspace };
  });

/** The home as the `activity` module serves it: every kind, tagged, the projects grouped by the domain's rule (M3-09a). */
const studentHome = (): StudentHomeData => {
  const home = evaluationHome();
  const tag = (cards: EvaluationCard[]) => cards.map((c) => ({ kind: "evaluation" as const, ...c }));
  const groups: Record<StudentActivityGroup, StudentProjectCard[]> = { open: [], upcoming: [], past: [] };
  for (const card of studentProjectCards()) {
    const facts = {
      startAt: new Date(card.startAt),
      deadlineAt: new Date(card.deadlineAt),
      released: card.status === "released",
      accepted: card.status === "in_progress",
      locked: card.status === "locked",
      deadlineStrategy: card.status === "deadline_passed" ? ("commit" as const) : ("lock" as const),
    };
    groups[studentProjectGroup(facts, new Date(now))].push(card);
  }
  // ADR-153: the survey cards, under `?surveys=1`.
  const surveys = studentSurveyCards();
  return {
    polls: home.polls,
    groupSets: flags.empty ? [] : studentGroupSetCards(),
    open: [...tag(home.open), ...groups.open, ...surveys.open],
    upcoming: [...tag(home.upcoming), ...groups.upcoming, ...surveys.upcoming],
    past: [...tag(home.past), ...groups.past, ...surveys.past],
    practice: flags.empty ? [] : practiceCards(),
    serverNow: new Date().toISOString(),
  };
};

on("GET", "/app/api/student/home", studentHome);

// --- ADR-122: practice after the due date ----------------------------------
//
// Two exercises of the student's classroom that are over and open to
// practice ("Past series"): one practised twice, its last score shown; one
// with a practice attempt still open, which the card resumes; and a released
// exam the student took, open to practice by its teacher (ADR-142). The practice
// route answers the ready screen until Start, then the player's attempt,
// marked practice.
export const STUDENT_PRACTICE_A = "11111111-1111-4111-8111-111111111131";
const STUDENT_PRACTICE_B = "11111111-1111-4111-8111-111111111132";
const STUDENT_PRACTICE_EXAM = "11111111-1111-4111-8111-111111111133";
export const STUDENT_PRACTICE_ATTEMPT = "22222222-2222-4222-8222-222222222231";

const practiceCards = (): PracticeCard[] => [
  {
    id: STUDENT_PRACTICE_A,
    title: "Série 2 — Boucles et conditions",
    classroomId: "r1",
    classroomName: "PRG1-2026",
    courseCode: "PRG1",
    closedAt: iso(-12 * D),
    openAttemptId: null,
    count: 2,
    printable: true,
    last: {
      attemptId: STUDENT_PRACTICE_ATTEMPT,
      finishedAt: iso(-2 * D),
      score: { points: 7.5, totalPoints: 10, pendingCount: 0 },
    },
  },
  {
    id: STUDENT_PRACTICE_B,
    title: "Série 1 — Types et expressions",
    classroomId: "r1",
    classroomName: "PRG1-2026",
    courseCode: "PRG1",
    closedAt: iso(-19 * D),
    openAttemptId: STUDENT_ATTEMPT,
    count: 0,
    // A series holding a type with no paper form: no printer on its row.
    printable: false,
    last: null,
  },
  // ADR-142: a released exam the student took, open to practice — never printed.
  {
    id: STUDENT_PRACTICE_EXAM,
    title: "Quiz 1 — Pointeurs",
    classroomId: "r1",
    classroomName: "PRG1-2026",
    courseCode: "PRG1",
    closedAt: iso(-26 * D),
    openAttemptId: null,
    count: 0,
    printable: false,
    last: null,
  },
];

let practiceStarted = false;
const practiceReadyView = (id: string): ReadyView => ({
  evaluation: { id, title: practiceCards().find((c) => c.id === id)?.title ?? "Série 2 — Boucles et conditions" },
  conditions: evaluationConditionsOf({
    mode: "exercise",
    settings: { ...studentSettings(), timing: "duration", logVisibility: false, retakes: { enabled: true, keep: "best", maxAttempts: null } },
    durationS: 8 * 3600,
    closesAt: null,
    timeBonusPercent: 0,
    documentCount: 0,
  }),
});
const practiceAttemptView = (): AttemptView => {
  const view = studentAttemptView();
  return {
    ...view,
    attempt: { ...view.attempt, deadlineAt: iso(8 * 3600_000), practice: true },
    evaluation: { ...view.evaluation, mode: "exercise", state: "closed" },
  };
};

on("POST", "/app/api/evaluations/:id/practice", (m): AttemptEntry =>
  practiceStarted || m.groups!.id === STUDENT_PRACTICE_B
    ? { kind: "attempt", view: practiceAttemptView() }
    : { kind: "ready", view: practiceReadyView(m.groups!.id!) },
);
on("POST", "/app/api/evaluations/:id/practice/start", (): AttemptEntry => {
  practiceStarted = true;
  return { kind: "attempt", view: practiceAttemptView() };
});

const studentProjectOr404 = (id: string | undefined): StudentProjectCard => {
  const found = studentProjectCards().find((p) => p.id === id);
  if (!found) throw new MockError(404, "Not found");
  return found;
};

on("GET", "/app/api/student/projects/:id", (m): StudentProject => studentProjectView(studentProjectOr404(m.groups!.id)));

/**
 * ADR-139 §13: a member contests one criterion of the released project,
 * once, while the window holds — the server's refusals: closed, already
 * contested, not contestable with the domain's reason, an unknown criterion.
 */
on("POST", "/app/api/student/projects/:id/criteria/:criterionId/contestation", (m, raw): ProjectStudentContestation => {
  const view = studentProjectView(studentProjectOr404(m.groups!.id));
  const body = ContestationFileBody.safeParse(raw);
  if (!body.success) throw new MockPayload(400, { error: "validation", message: body.error.message });
  if (view.contestationClosesAt === null || Date.parse(view.contestationClosesAt) <= Date.now()) {
    throw refuse(409, "contestation_closed", "Contestations are closed");
  }
  const criterionId = decodeURIComponent(m.groups!.criterionId!);
  const row = view.criteria?.find((r) => r.criterionId === criterionId);
  if (!row) throw new MockError(404, "Not found");
  if (view.contestations.some((c) => c.criterionId === criterionId)) throw refuse(409, "contestation_exists", "Already contested");
  if (!row.contestable) throw refuse(409, "not_contestable", "Not contestable", { reason: "full_points" });
  const filed: ProjectStudentContestation = {
    criterionId,
    criterionDescription: row.description,
    pointsAtFiling: row.points ?? 0,
    maxAtFiling: row.max,
    bonusAtFiling: row.bonus ?? null,
    state: "open",
    reason: body.data.reason,
    filedAt: new Date().toISOString(),
    reply: null,
    resolvedAt: null,
  };
  filedHere.set(criterionId, filed);
  return filed;
});

/** A refusal of Accept or Resend as the API words it: `{ error, message }`, 502 for GitHub failing, 429 for too soon, 409 otherwise. */
const projectRefusal = (code: string) =>
  new MockPayload(
    code === "provision_failed" || code === "invite_failed" ? 502 : code === "resend_too_soon" ? 429 : 409,
    { error: code, message: code },
  );

on("POST", "/app/api/student/projects/:id/accept", async (m): Promise<ProjectAcceptance> => {
  const card = studentProjectOr404(m.groups!.id);
  if (flags.refused) throw projectRefusal("repo_name_taken");
  if (flags.stale) throw projectRefusal("github_account_stale");
  if (card.repoFullName !== null) return { status: "ok", fullName: card.repoFullName, invitationStatus: card.invitation ?? "accepted" };
  if (card.status !== "to_accept") throw projectRefusal("deadline_passed");
  if (Date.parse(card.startAt) > Date.now()) throw projectRefusal("not_started");
  if (!card.githubLinked) throw projectRefusal("github_not_linked");
  // F-PROJ-05: under a minute; `?provisioning=1` lets the waiting button be seen.
  if (flags.provisioning) await new Promise((r) => setTimeout(r, 20_000));
  acceptedHere.add(card.id);
  return { status: "ok", fullName: studentRepoName(card.title), invitationStatus: "pending" };
});

on("POST", "/app/api/student/projects/:id/invite", (m): ProjectInvitationResent => {
  const card = studentProjectOr404(m.groups!.id);
  if (card.repoFullName === null) throw projectRefusal("repo_unavailable");
  if (card.invitation !== "pending") throw projectRefusal("invitation_not_pending");
  const last = resentAt.get(card.id);
  if (last !== undefined && Date.now() - last < 60_000) throw projectRefusal("resend_too_soon");
  resentAt.set(card.id, Date.now());
  return { invitationStatus: "pending", resentAt: new Date().toISOString() };
});

// F-ORG-14, F-RES-04: the student's Grades — the home's Past of every
// classroom, by classroom, newest first, written by hand like the home: one
// row of each status, an archived classroom (PRG1-2024) last. The grade is
// on a row only where the server would let the student read it. `?many=1`
// is a whole term of weekly series; `?empty=1` nothing finished yet.
on("GET", "/app/api/student/results", (): StudentGrades => {
  if (flags.empty) return [];
  let seq = 0;
  const current = studentRooms()[0]!;
  const header = (over: Partial<GradeGroup["classroom"]>): GradeGroup["classroom"] => ({
    id: current.id,
    name: current.name,
    courseCode: current.courseCode,
    courseName: current.courseName,
    period: current.period,
    archived: false,
    ...over,
  });
  const row = (over: Partial<EvaluationGradeRow> & Pick<EvaluationGradeRow, "title" | "status">): EvaluationGradeRow => {
    // The mode's default (ADR-074 §6): an exam counts, an exercise does not.
    const counts = over.counts ?? (over.mode ?? "exam") === "exam";
    return {
      kind: "evaluation",
      evaluationId: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
      mode: "exam",
      date: iso(-D),
      feedbackAttemptId: null,
      counts,
      // `?components=1` (ADR-131): PRG1's evaluations that count are in its "Cours" (`mock/gradebook.ts`).
      component: flags.components && counts ? "Cours" : null,
      score: null,
      ...over,
    };
  };
  const score = (points: number, totalPoints: number) => ({
    points,
    totalPoints,
    grade: Math.round((1 + (5 * points) / totalPoints) * 10) / 10,
    pendingCount: 0,
  });
  const series = flags.many
    ? Array.from({ length: 12 }, (_, i) =>
        row({
          title: `Série ${12 - i} — exercices hebdomadaires`,
          mode: "exercise",
          status: "released",
          date: iso(-(10 + 7 * i) * D),
          // The mock's one readable feedback page (`mock/grading.ts`).
          feedbackAttemptId: STUDENT_PAST_ATTEMPT,
          score: score(10 - (i % 5) * 1.5, 10),
        }),
      )
    : [];
  // `?projects=1`: the released project, with its release's snapshot (its
  // page says the same 18 / 20), and one the teacher excused the student from
  // (product owner, 2026-11-06). Each opens the project's page.
  const projectRows: ProjectGradeRow[] = flags.projects
    ? [
        {
          kind: "project",
          projectId: STUDENT_PROJECT_PAST,
          title: "Labo 0 — Prise en main",
          date: iso(-5 * D),
          status: "released",
          counts: true,
          component: flags.components ? "Labo" : null,
          score: { points: 18, totalPoints: 20, grade: 5.5 },
        },
        {
          kind: "project",
          projectId: STUDENT_PROJECT_LOCKED,
          title: "Exercice préliminaire — Compilation",
          date: iso(-13 * D),
          status: "excused",
          counts: false,
          component: null,
          score: null,
        },
      ]
    : [];
  return [
    {
      classroom: header({}),
      rows: [
        // Handed in, the quiz still running, `on_release` (issue #203).
        row({ evaluationId: STUDENT_EVAL_HANDED_IN, title: "Quiz 3bis — Allocation dynamique", status: "pending", date: iso(-35 * 60_000) }),
        // An exercise under the immediate policy: readable, not released —
        // its points, indicative, no grade, and two questions still pending.
        row({
          title: "Série 2 — Tableaux",
          mode: "exercise",
          status: "available",
          date: iso(-3 * D),
          feedbackAttemptId: STUDENT_EARLY_ATTEMPT,
          score: { points: 7, totalPoints: 10, grade: null, pendingCount: 2 },
        }),
        row({
          evaluationId: STUDENT_EVAL_PAST,
          title: "Quiz 2 — Tableaux et chaînes",
          status: "released",
          date: iso(-8 * D),
          feedbackAttemptId: STUDENT_PAST_ATTEMPT,
          score: score(8.5, 12),
        }),
        // A released exercise below 4: practice, its grade indicative, in the ink (#803).
        row({ title: "Série 1 — Variables", mode: "exercise", status: "released", date: iso(-12 * D), score: score(5, 10) }),
        // An exercise the teacher included in the mean: it sits with the exams (ADR-074 §6).
        row({ title: "Série bonus — Récursivité", mode: "exercise", counts: true, status: "released", date: iso(-10 * D), score: score(7, 10) }),
        // Released, never taken: the scale minimum (F-RES-02).
        row({ title: "Quiz 1 — Types et opérateurs", status: "missed", date: iso(-15 * D), score: score(0, 10) }),
        // Excused by the teacher (#969): no grade, in no mean.
        row({ title: "Quiz 0 — Prise en main", status: "excused", counts: false, date: iso(-20 * D) }),
        ...series,
        ...projectRows,
        // Newest first, as the server sorts them.
      ].sort((a, b) => b.date.localeCompare(a.date)),
    },
    {
      classroom: header({ id: "r6", name: "PRG1-2024", period: "2024-A", archived: true }),
      rows: [
        // Under the policy `none`: released, and the grade not shared.
        row({ title: "Série 8 — Fichiers", mode: "exercise", status: "withheld", date: iso(-320 * D) }),
        row({
          title: "Examen final — Programmation C",
          status: "released",
          date: iso(-330 * D),
          score: score(31, 40),
        }),
        row({ title: "Série 7 — Listes chaînées", mode: "exercise", status: "submitted", date: iso(-340 * D) }),
      ],
    },
  ];
});

// M5-01: the student's classroom page — the home narrowed to the classroom,
// under the Courses card as its header. `?journal=1` gives PRG1-2026 (`r1`,
// `JOURNAL_ROOM` of `mock/journal.ts`) its Journal tab.
/**
 * The caller's own seat (ADR-018): a student's line for the student persona;
 * for the staff in the student view, the roster line holding their address
 * (staff once Join as student wrote it). Without one the persona walks as if
 * seated (`staff`), as every student-view scene expects, except under the
 * `noseat` scene: `none`, until Join as student.
 */
function mockSeat(classroomId: string): StudentSeat {
  if (role === "student") return "student";
  const line = roomOr404(classroomId).roster.find((s) => s.email === me?.email);
  if (line === undefined) return scene === "noseat" ? "none" : "staff";
  return line.staff ? "staff" : "student";
}

on("GET", "/app/api/student/classrooms/:id", (m): StudentClassroomPage => {
  const id = m.groups!.id!;
  const header = studentRooms().find((r) => r.id === id);
  if (!header) throw new MockError(404, "Not found");
  const home = studentHome();
  const seat = mockSeat(id);
  // The staff without a seat read the header and no card, as on the server.
  const inRoom = <T extends { classroomId: string }>(cards: T[]) =>
    seat === "none" ? [] : cards.filter((c) => c.classroomId === id);
  return {
    classroom: { ...header, archived: false },
    activities: {
      polls: inRoom(home.polls),
      groupSets: inRoom(home.groupSets),
      open: inRoom(home.open),
      upcoming: inRoom(home.upcoming),
      past: inRoom(home.past),
    },
    practice: inRoom(home.practice ?? []),
    hasJournal: hasMockJournal(id),
    hasGroups: hasStudentGroups(id),
    seat,
    serverNow: home.serverNow,
  };
});

// F-EVAL-15: the retake opens a fresh attempt; the mock hands back the one
// attempt view it has, which is what the player then enters.
on("POST", "/app/api/evaluations/:id/retake", () => ({
  kind: "attempt",
  view: studentAttemptView(),
}));

// Issue #203: the player's own attempt is `on_release` and never released in
// the mock, so the Handed-in screen offers Back to home alone.
on("GET", `/app/api/attempts/${STUDENT_ATTEMPT}/feedback`, () => ({
  available: false,
  reason: "results_pending",
  evaluation: { id: STUDENT_EVAL, title: "Quiz 3 — Pointeurs et lois fondamentales" },
}));

/** ADR-076: the `ready` scene stays on the ready screen until Start is pressed. */
let readyStarted = false;
export const studentReadyView = (): ReadyView => ({
  evaluation: {
    id: STUDENT_EVAL,
    title: "Quiz 3 — Pointeurs et lois fondamentales",
  },
  conditions: studentConditions(),
});

on("POST", "/app/api/evaluations/:id/attempt", (m) => {
  // ADR-018: the staff without a seat get the stranger's 404 until they join.
  const classroomId = findEvaluation(m.groups!.id!)?.classroomId;
  if (scene === "noseat" && role !== "student" && classroomId !== undefined && mockSeat(classroomId) === "none") {
    throw new MockPayload(404, { error: "not_found", message: "Not found" });
  }
  return scene === "lobby"
    ? { kind: "lobby", view: studentLobbyView() }
    : scene === "ready" && !readyStarted
      ? { kind: "ready", view: studentReadyView() }
      : { kind: "attempt", view: studentAttemptView() };
});

on("POST", "/app/api/evaluations/:id/attempt/start", () => {
  readyStarted = true;
  return scene === "lobby"
    ? { kind: "lobby", view: studentLobbyView() }
    : { kind: "attempt", view: studentAttemptView() };
});

// Like the API: the lobby until the evaluation starts, the attempt after.
on("GET", "/app/api/attempts/:id", () =>
  scene === "lobby"
    ? { kind: "lobby", view: studentLobbyView() }
    : { kind: "attempt", view: studentAttemptView() },
);

/** ADR-124 §3: every write to a checked question is refused, as the API refuses it. */
function assertUnchecked(itemId: string): void {
  if (studentAnswers.get(itemId)?.correction !== undefined) {
    throw refuse(409, "item_checked", "this question was checked: it is locked for this attempt");
  }
}

/** The autosave's write, which the check makes first with the same body. */
function writeStudentAnswer(itemId: string, body: Record<string, unknown>): AutosaveResponse {
  assertUnchecked(itemId);
  const revision = Number(body.revision ?? 1);
  const stored = studentAnswers.get(itemId);
  // The same last-writer-wins rule as the server: a lower revision is stale
  // and comes back with what is stored (§4.7).
  if (stored && stored.revision >= revision) {
    return {
      revision: stored.revision,
      payload: stored.payload,
      accepted: false,
      serverNow: new Date().toISOString(),
    };
  }
  studentAnswers.set(itemId, {
    ...(stored ?? { done: false }),
    payload: body.payload,
    revision,
    skipped: emptyPayload(body.payload) ? (stored?.skipped ?? false) : false,
  });
  return { revision, accepted: true, serverNow: new Date().toISOString() };
}

/**
 * The server's rule of an answer that holds nothing (issue #89), roughly:
 * the mock cannot ask the type, so anything non-null counts, which is right
 * for every payload the player sends but an empty mcq selection.
 */
const emptyPayload = (payload: unknown): boolean =>
  payload === null ||
  payload === undefined ||
  (typeof payload === "object" &&
    Array.isArray((payload as { selected?: unknown }).selected) &&
    (payload as { selected: unknown[] }).selected.length === 0);

on("PUT", "/app/api/attempts/:id/answers/:itemId", (m, body): AutosaveResponse =>
  writeStudentAnswer(m.groups!.itemId!, body),
);

/** Question n of the attempt, from its item id: the inverse of `studentItem`. */
const studentItemNumber = (itemId: string): number => STUDENT_TYPES.findIndex((_, i) => studentItem(i + 1) === itemId) + 1;

/**
 * The correction of a checked question: the key and the explanation as the
 * API sends them (the key through the type's `studentSolution`), and a
 * verdict from a fixed table rather than a grading run in the browser —
 * question 1 (the mcq) right on its first choice and wrong otherwise, every
 * other question pending, as a runner's or a teacher's verdict would be.
 */
function studentCorrection(n: number, payload: unknown): ItemCorrection {
  const maxPoints = studentItemPoints(n);
  const keyed = STUDENT_KEYED[n];
  const whole = keyed ? keyed.server.toSolution(keyed.config, keyed.view) : null;
  const server = keyed?.server;
  const shown = {
    maxPoints,
    solution: keyed && whole !== null && server?.studentSolution ? server.studentSolution(whole, keyed.config) : whole,
    explanation: STUDENT_EXPLANATIONS[n] ?? null,
    details: null,
  };
  if (n !== 1) return { ...shown, verdict: "pending", points: null };
  const right = (payload as { selected?: number[] }).selected?.[0] === 0;
  return { ...shown, verdict: right ? "correct" : "wrong", points: right ? maxPoints : 0 };
}

/**
 * `POST /attempts/:id/answers/:itemId/check` (ADR-124 §3), in the server's
 * order: off an exercise `409 not_checkable`; the answer written by the
 * autosave's path (a checked question refuses it, `409 item_checked`); an
 * empty one `422 nothing_to_check`; then marked checked, with its
 * correction. `?scene=closed` answers the `410` of an attempt past its time.
 */
on("POST", "/app/api/attempts/:id/answers/:itemId/check", (m, body): CheckResponse => {
  if (!exerciseScene) throw refuse(409, "not_checkable", "only a question of an exercise is checked");
  if (scene === "closed") throw refuse(410, "attempt_closed", "attempt closed: deadline", { reason: "deadline" });
  const itemId = m.groups!.itemId!;
  const reply = writeStudentAnswer(itemId, body);
  const stored = studentAnswers.get(itemId);
  if (!stored || emptyPayload(stored.payload)) {
    throw refuse(422, "nothing_to_check", "an empty question cannot be checked");
  }
  const correction = studentCorrection(studentItemNumber(itemId), stored.payload);
  studentAnswers.set(itemId, { ...stored, correction });
  return { ...reply, correction };
});

on("POST", "/app/api/attempts/:id/answers/:itemId/done", (m, body) => {
  const itemId = m.groups!.itemId!;
  const stored = studentAnswers.get(itemId) ?? { payload: null, revision: 0, done: false };
  const done = body.done === true;
  studentAnswers.set(itemId, { ...stored, done });
  return { done, nextItemId: null, serverNow: new Date().toISOString() };
});

on("POST", "/app/api/attempts/:id/answers/:itemId/skip", (m, body) => {
  const itemId = m.groups!.itemId!;
  assertUnchecked(itemId);
  const stored = studentAnswers.get(itemId) ?? { payload: null, revision: 0, done: false };
  const skipped = body.skipped === true;
  studentAnswers.set(itemId, { ...stored, skipped });
  return { skipped, serverNow: new Date().toISOString() };
});

on("POST", "/app/api/attempts/:id/answers/:itemId/flag", (m, body) => {
  const itemId = m.groups!.itemId!;
  assertUnchecked(itemId);
  const stored = studentAnswers.get(itemId) ?? { payload: null, revision: 0, done: false };
  const flagged = body.flagged === true;
  studentAnswers.set(itemId, { ...stored, flagged });
  return { flagged, serverNow: new Date().toISOString() };
});

on("POST", "/app/api/attempts/:id/position", (_m, body) => {
  // `null`: no question on screen; the bookmark stays (ADR-039).
  if (typeof body.itemId === "string") studentPosition = body.itemId;
  return undefined;
});

on("POST", "/app/api/attempts/:id/submit", () => ({
  state: "submitted",
  submittedAt: new Date().toISOString(),
  serverNow: new Date().toISOString(),
}));

on("POST", "/app/api/attempts/:id/events", () => undefined);

/*
 * The BACKEND run. The mock's code question asks for the browser instead
 * (`runtime: "runno"`), so this answers only when the browser runner cannot —
 * no `/runtimes` on this deployment, or a question that says `backend`. A free
 * try (`stdin` in the body) gets one case back, the way the API answers it.
 */
/**
 * `POST /attempts/:id/simulate` (WP11): ngspice on the platform runner.
 *
 * It answers an `InteractiveOutcome` — the student's deck per VISIBLE
 * stimulus, raw and in order, and `reference` curves only when the question
 * overlays them (none here) — and the `circuit` player parses it
 * (`parseSimulation`). The
 * stdout below is a real transient, so the plot on the screen is a real RC
 * low-pass and not a drawing of one.
 *
 * Both graceful paths are reachable: `?fail=1` answers the `503` of a
 * deployment with no container engine (decision D14), and the fourth press
 * in one page answers the `429` of the per-attempt budget (N-SEC-07) —
 * a real budget rather than a flag, because that is how a student meets it.
 * `?slow=1` already delays every call, which is the running state.
 */
let simulationsSpent = 0;
on("POST", "/app/api/attempts/:id/simulate", (_m, body): unknown => {
  if (flags.fail) throw new MockError(503, "runner_unavailable");
  simulationsSpent += 1;
  if (simulationsSpent > 3) throw new MockError(429, "rate_limited");
  // The same generic route runs a `codeimage` program (ADR-021): the raw
  // outcome of one run, whose stdout is the picture.
  if ((body as { itemId?: string } | undefined)?.itemId === studentItem(6)) {
    return codeimageRunOutcome();
  }
  return flags.oscillator ? ngspiceAstableOutcome() : ngspiceOutcome(1);
});

on("POST", "/app/api/attempts/:id/run", (m, body): unknown => {
  const free = body as { stdin?: string; args?: string[]; compileOnly?: boolean } | undefined;
  // The Compile button: a build and no case, like the real route.
  if (free?.compileOnly === true) {
    return {
      requestId: "33333333-3333-4333-8333-333333333335",
      result: { status: "ok", compile: { ok: true, stderr: "" }, cases: [] },
    };
  }
  if (free?.stdin !== undefined) {
    return {
      requestId: "33333333-3333-4333-8333-333333333334",
      result: {
        status: "ok",
        compile: { ok: true, stderr: "" },
        cases: [
          {
            name: "stdin",
            ok: true,
            stdout: `${(free.args ?? []).join(" ")}\n`,
            expected: "",
            ms: 4,
            timedOut: false,
          },
        ],
      },
    };
  }
  return {
  requestId: "33333333-3333-4333-8333-333333333333",
  result: {
    status: "ok",
    compile: { ok: true, stderr: "" },
    cases: [
      {
        name: "deux résistances égales",
        ok: false,
        stdout: "-inf",
        expected: "50.00",
        ms: 3,
        timedOut: false,
      },
      {
        name: "court-circuit",
        ok: true,
        stdout: "0.00",
        expected: "0.00",
        ms: 2,
        timedOut: false,
      },
    ],
  },
  };
});
