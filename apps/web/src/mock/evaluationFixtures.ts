/** Shared evaluation data, seeded once when the evaluation routes load. */
import { evaluationTotal, type IntroScope, type ItemCounting, type McqScorePolicy } from "@quiz/domain";
import type { DashboardAccess } from "@quiz/contracts";
import { MOCK_PROVIDED } from "./documentIds";
import { D, H, flags, iso, mockCalculator, mockNotepad, MOCK_CONDITIONS, now, rand } from "./runtime";
import { type MockQuestion, questions, registerUsedProbe } from "./pool";
import { ME_TEACHER, MOCK_CATALOG, classroomRoster, rooms } from "./org";
import { summaryOf } from "./evaluationAnswers";

// --- 3. Evaluations, live dashboard (WP8) ----------------------------------
//
// Everything a teacher can configure and supervise, with enough data that the
// five states of every surface are reachable without a backend: one
// evaluation per state, and a running one at 24 students × 10 questions —
// the size the grid has to stay usable at (120 × 10 under `?many=1`, which is
// the roster size seeded by org.ts).
//
// The items are frozen on the questions of section 2, by design: the item
// table, the picker, the teacher's preview and the inspect panel of the
// dashboard then all render the same types and French content
// the pool screens show, and there is exactly one place to edit when a
// payload changes.
//
// Ids here are real UUIDs, not "e1": the SSE client validates every frame
// against the `ServerEvent` schema of `@quiz/contracts` (invariant 7) and the
// dashboard snapshot against `DashboardView`, so the mock has to speak the
// same grammar as the server, down to the id format. The one exception is the
// `questionId` an item points at, which is the pool's own `q3` — it never
// travels on the stream.

let uuidSeq = 0;
export const uuid = (): string =>
  `00000000-0000-4000-8000-${(uuidSeq += 1).toString(16).padStart(12, "0")}`;

const ADJECTIVES = ["calme", "vif", "patient", "curieux", "sobre", "franc", "alerte", "serein"];
const ANIMALS = ["héron", "renard", "lynx", "martre", "bouquetin", "chamois", "castor", "milan"];
/** Decision D20: a stable adjective+animal per row, never the student's name. */
const pseudonymOf = (index: number) =>
  `${ADJECTIVES[index % ADJECTIVES.length]} ${ANIMALS[(index * 3) % ANIMALS.length]}`;

/** The questions an evaluation may draw from: published, `p1` first. */
function itemSource(): MockQuestion[] {
  const published = questions.filter((q) => q.deletedAt === null && q.versions.length > 0 && !q.appendedOnly);
  const primary = published.filter((q) => q.poolId === "p1");
  /*
   * The `circuit` question lives in the SECOND pool — a sensor's front end is
   * not a C exercise — and an evaluation that never played it would leave the
   * dashboard, the grading panel and the feedback screen without one. It is
   * spliced in early enough that even a four-item evaluation carries it.
   */
  const circuit = published.filter((q) => q.type === "circuit");
  /*
   * The essay is spliced in the same way, fifth, so the closed and released
   * evaluations the grading panel is built from carry one (issue #192).
   */
  const essay = published.filter((q) => q.type === "rich");
  // The categorize question follows the essay, sixth (docs/04 §4.13), and
  // the code-to-picture one comes seventh, so the two finished evaluations
  // give the grading table every type of question (ADR-044).
  const categorize = published.filter((q) => q.type === "categorize");
  const codeimage = published.filter((q) => q.type === "codeimage");
  // The diagram comes eighth (docs/04 §4.14), after the picture.
  const diagram = published.filter((q) => q.type === "diagram");
  // The blocks question (docs/04 §4.17) and the logic one (§4.18) are no part of this list: the closed
  // evaluation gets it last, after the parameterized one (`mock/grading.ts`),
  // so no item and no draw of the others moves.
  const rest = primary.filter((q) => !["rich", "categorize", "codeimage", "diagram", "blocks", "logic"].includes(q.type));
  if (primary.length === 0) return published;
  return [
    ...rest.slice(0, 2),
    ...circuit,
    ...rest.slice(2, 3),
    ...essay,
    ...categorize,
    ...codeimage,
    ...diagram,
    ...rest.slice(3),
  ];
}

export const poolQuestion = (item: { questionId: string }): MockQuestion | null =>
  questions.find((q) => q.id === item.questionId) ?? null;

export const latestNumber = (item: MockItem, q = poolQuestion(item)) => q?.versions.at(-1)?.number ?? item.versionNumber;
export const frozenVersion = (item: MockItem, q = poolQuestion(item)) => q?.versions.find((v) => v.number === item.versionNumber);
export const stale = (item: MockItem) => latestNumber(item) > item.versionNumber;

/** The mock's player, key and grader all read the last version. Give them
 * only the publication the item froze, even after the teacher republishes. */
export function itemQuestion(item: MockItem): MockQuestion | null {
  const q = poolQuestion(item);
  const frozen = frozenVersion(item, q);
  return q && frozen ? { ...q, versions: [frozen] } : null;
}

interface MockCell {
  itemId: string;
  status: "empty" | "seen" | "in_progress" | "skipped" | "done";
  /**
   * The live verdict of ADR-020: with the "Results" switch on, the real
   * server grades the answer it already holds. The mock fakes it the only
   * way a mock can — deterministically, from the cell's own coordinates —
   * so the screen it draws is the screen the teacher gets.
   */
  verdict: "correct" | "partial" | "wrong" | null;
  /** The share of the points that verdict stands for (#1069). */
  rate: number | null;
  provisional: boolean;
  points: null;
  revision: number;
  summary: string | null;
}

/** A stable verdict per cell, so a re-render never reshuffles the colours. */
export function mockVerdict(seed: number): "correct" | "partial" | "wrong" {
  const n = seed % 10;
  return n < 6 ? "correct" : n < 8 ? "partial" : "wrong";
}

/** The share of the points {@link mockVerdict} stands for: a partial one anywhere from 10 to 90 %. */
export function mockRate(seed: number): number {
  const verdict = mockVerdict(seed);
  return verdict === "correct" ? 1 : verdict === "wrong" ? 0 : 0.1 + ((seed * 37) % 9) / 10;
}

const MOCK_INTRO_FIRST =
  "Lisez les chapitres 8 et 9 du polycopié avant de répondre. **Une seule réponse** par question à choix.";
const MOCK_INTRO_PART2 =
  "## Partie 2 : le code\n\nFin de la première partie. Les questions suivantes portent sur la fonction " +
  "ci-dessous ; gardez-la sous les yeux.\n\n```c\ndouble r_parallele(double r1, double r2)\n{\n" +
  "    return r1 * r2 / (r1 + r2);\n}\n```\n\nUne résistance nulle court-circuite le montage.";

const MOCK_INTRO_PART3 =
  "## Partie 3 — Schémas\n\nLes questions suivantes portent sur les schémas du chapitre 9. " +
  "Gardez le polycopié ouvert à la page 112.";

export interface MockItem {
  id: string;
  position: number;
  points: number;
  milestone: boolean;
  counting: ItemCounting;
  intro: string | null;
  introScope: IntroScope;
  questionId: string;
  questionVersionId: string;
  type: string;
  internalName: string;
  versionNumber: number;
}

export interface MockRowState {
  attemptId: string | null;
  seatId: string;
  userId: string;
  displayName: string;
  /** A teacher walking their own quiz (ADR-018): badged, counted nowhere. */
  staff: boolean;
  lastName: string;
  firstName: string;
  email: string;
  pseudonym: string;
  state: "not_started" | "in_progress" | "submitted" | "expired";
  online: boolean;
  lastSeenAt: string | null;
  deadlineAt: string | null;
  timeBonusPercent: number;
  /** F-EVAL-15: the row shows the latest attempt; this many were taken. */
  attemptCount: number;
  points: null;
  maxPoints: number;
  cells: MockCell[];
  /** ADR-051 §8: how the student sits it — the portal, unless `?seb=1` / `?kiosk=1`. */
  access: DashboardAccess;
  /** ADR-125: the row's attempt was typed in from paper (`mock/paper.ts`); digital when absent. */
  origin?: "digital" | "paper";
}

const PORTAL: DashboardAccess = { kind: "portal", station: null, alert: null };

/**
 * `?kiosk=1`: three students sit on stations — one suspended, one Google
 * cannot attest, one fine; `?seb=1`: one in Safe Exam Browser.
 */
function mockAccess(index: number): DashboardAccess {
  if (flags.kiosk && index === 1) return { kind: "kiosk", station: "Poste de secours n° 7", alert: "suspended" };
  if (flags.kiosk && index === 3) return { kind: "kiosk", station: "Poste de secours n° 8", alert: "unavailable" };
  if (flags.kiosk && index === 5) return { kind: "kiosk", station: "Poste de secours n° 2", alert: null };
  if (flags.seb && index === 2) return { kind: "seb", station: null, alert: null };
  return PORTAL;
}

export interface MockEvaluation {
  id: string;
  classroomId: string;
  title: string;
  mode: "exam" | "exercise" | "poll";
  state:
    | "draft"
    | "scheduled"
    | "lobby"
    | "running"
    | "paused"
    | "closed"
    | "grading"
    | "released";
  settings: Record<string, unknown>;
  gradingScale: Record<string, unknown>;
  feedbackPolicy: Record<string, unknown>;
  mcqPolicy: McqScorePolicy;
  opensAt: string | null;
  closesAt: string | null;
  /** What "+N min" to all added to `closesAt` (`closes_at_shift_s`): reset by a date written from the configuration. */
  closesAtShiftS?: number;
  durationS: number | null;
  accessCode: string | null;
  ipAllowlist: string[];
  startedAt: string | null;
  pausedAt: string | null;
  closedAt: string | null;
  releasedAt: string | null;
  /** ADR-050: an exercise's correction published while it runs. */
  correctionPublishedAt: string | null;
  modifiedAfterRelease: boolean;
  /** ADR-139: the stored closing instant of the contestation window; null while none was set. */
  contestationClosesAt: string | null;
  createdAt: string;
  /** The template it was made from, and the revision its questions came from (ADR-031). */
  originTemplateId: string | null;
  originRevision: number | null;
  /** ADR-144 §7: the ids of its course's documents it provides, in their order. */
  documents: string[];
  /** ADR-148: how many paper variants; none set reads 1. */
  paperVariants?: number;
  /** ADR-152: the roster lines of its partial audience; absent or null, the whole classroom. */
  audience?: string[] | null;
  /** ADR-152 §4: the exam it makes up for. */
  makeupOf?: string | null;
  items: MockItem[];
  rows: MockRowState[];
  present: number;
}

const defaultEvaluationSettings = () => ({
  navigation: "free",
  lobby: "manual",
  shuffleItems: false,
  shuffleChoices: true,
  timing: "duration",
  logVisibility: true,
  requireFullscreen: false,
  // ADR-026, behind the `?negative=1` scene flag.
  ...(flags.negative ? { negativeMarking: true } : {}),
  // ADR-051, behind `?kiosk=1`: the exams accept the stations, and the live
  // grid offers "Assign a station".
  ...(flags.kiosk ? { kiosk: true } : {}),
  ...mockCalculator(),
  ...mockNotepad(),
});

/**
 * The items of an evaluation, frozen on the published questions of the pool.
 */
function makeItems(count: number): MockItem[] {
  const source = itemSource();
  if (source.length === 0) return [];
  return Array.from({ length: count }, (_, i) => {
    const q = source[i % source.length]!;
    const latest = q.versions.at(-1)!;
    // Every third item is frozen one version behind, whenever the question
    // has one: that is the stale badge and the one-click update.
    const frozen = i % 3 === 0 && latest.number > 1 ? latest.number - 1 : latest.number;
    return {
      id: uuid(),
      // 0-based, as `evaluation_items.position` is on the wire: every screen
      // numbers from 1 itself.
      position: i,
      points: q.type === "code" ? 3 : 1 + (i % 3),
      // Two section breaks, the first early enough that the four-item draft
      // shows one: the milestone separator is a shape of the list and has to
      // appear on the screenshot that documents it.
      milestone: i === 1 || i === 4,
      // One bonus question (ADR-052) in a list long enough to keep others
      // that count: the builder's candy toggle and the student's label.
      counting: count >= 4 && i === 2 ? "bonus" : "normal",
      // ADR-084: the instructions before the first question, and a transition
      // after the first section break — the builder's text bands. ADR-143:
      // the transition, and a third part's text, are shared by the questions
      // after them: two sections, their span on the band.
      intro: i === 0 ? MOCK_INTRO_FIRST : i === 2 ? MOCK_INTRO_PART2 : i === 5 ? MOCK_INTRO_PART3 : null,
      introScope: i === 2 || i === 5 ? "following" : "item",
      questionId: q.id,
      questionVersionId: uuid(),
      type: q.type,
      internalName: q.internalName,
      versionNumber: frozen,
    };
  });
}

/** F-EVAL-15, as the server reads it: an exercise whose retakes are on. */
export const retakesOnMock = (e: MockEvaluation): boolean =>
  e.mode === "exercise" &&
  (e.settings as { retakes?: { enabled?: boolean } }).retakes?.enabled === true;

export function makeRows(e: MockEvaluation, started: boolean): MockRowState[] {
  const roster = classroomRoster(e.classroomId);
  const maxPoints = evaluationTotal(e.items);
  const retaking = retakesOnMock(e);
  return roster.map((student, index) => {
    // A deterministic spread: some are ahead, some have not opened it.
    const progress = started ? Math.min(e.items.length, Math.floor(rand() * (e.items.length + 2))) : 0;
    const online = started ? rand() > 0.12 : rand() > 0.3;
    const hasAttempt = started && progress > 0;
    return {
      attemptId: hasAttempt ? uuid() : null,
      seatId: uuid(),
      userId: uuid(),
      displayName: `${student.nom}, ${student.prenom}`,
      staff: false,
      lastName: student.nom,
      firstName: student.prenom,
      email: student.email,
      pseudonym: pseudonymOf(index),
      state: !hasAttempt
        ? "not_started"
        : progress >= e.items.length
          ? "submitted"
          : "in_progress",
      online,
      lastSeenAt: online ? iso(-2000) : hasAttempt ? iso(-40_000) : null,
      // The common close for most of the class, so the grid shows the
      // header's clock and nothing per row (#227). A time bonus carries its
      // share of the window (the duration), and one student got five more minutes: the two
      // cases in which a row shows a countdown of its own.
      deadlineAt: hasAttempt
        ? new Date(
            Date.parse(e.closesAt ?? iso(12 * 60_000)) +
              ((e.durationS ?? 0) * 1000 * student.timeBonusPercent) / 100 +
              (index === 4 ? 5 * 60_000 : 0),
          ).toISOString()
        : null,
      timeBonusPercent: student.timeBonusPercent,
      // An exercise with retakes: every third student is on a later attempt.
      attemptCount: !hasAttempt ? 0 : retaking && index % 3 === 1 ? 2 + (index % 2) : 1,
      points: null,
      maxPoints,
      access: mockAccess(index),
      cells: e.items.map((item, i) => {
        // The states of F-DASH-01 a `free` paper reaches (issue #89): an
        // answer behind the student and where they are, now and then a
        // question left on purpose ("won't answer"), `seen` on the next
        // question for a third of the class (opened, nothing typed) and
        // empty after. `done` is the validation of the locking navigations,
        // which this paper does not use.
        const status: MockCell["status"] =
          i < progress
            ? (index + i) % 7 === 3
              ? "skipped"
              : "in_progress"
            : i === progress && index % 3 === 0
              ? "seen"
              : "empty";
        const question = itemQuestion(item);
        const answered = status === "in_progress";
        return {
          itemId: item.id,
          status,
          verdict: answered ? mockVerdict(index * 7 + i * 3) : null,
          rate: answered ? mockRate(index * 7 + i * 3) : null,
          provisional: answered,
          points: null,
          revision: status === "empty" || status === "seen" ? 0 : 1 + i,
          // `seen` carries nothing on purpose: there is no answer to preview.
          summary:
            answered && question !== null ? summaryOf(question, index + i) : null,
        };
      }),
    };
  });
}

export function makeEvaluation(
  classroomId: string,
  title: string,
  state: MockEvaluation["state"],
  itemCount: number,
  extra: Partial<MockEvaluation> = {},
): MockEvaluation {
  const e: MockEvaluation = {
    id: uuid(),
    classroomId,
    title,
    mode: "exam",
    state,
    settings: defaultEvaluationSettings(),
    gradingScale: { kind: "linear", rounding: "nearest" },
    feedbackPolicy: {
      when: "on_release",
      showAnswer: true,
      // `?showkey=1`: the key is published, an essay's points per criterion with it (ADR-118 §5).
      showKey: flags.showkey === true,
      showExplanation: false,
      showHiddenCaseNames: true,
      showTeacherComment: true,
    },
    // The seeded evaluations were created before ADR-154 and kept their policy;
    // a new one takes the creator's preference or the default in the creation route.
    mcqPolicy: "all_or_nothing",
    opensAt: null,
    closesAt: null,
    durationS: 45 * 60,
    accessCode: null,
    ipAllowlist: [],
    startedAt: null,
    pausedAt: null,
    closedAt: null,
    releasedAt: null,
    correctionPublishedAt: null,
    modifiedAfterRelease: false,
    contestationClosesAt: null,
    createdAt: iso(-10 * D),
    originTemplateId: null,
    originRevision: null,
    documents: [],
    items: [],
    rows: [],
    present: 0,
    ...extra,
  };
  e.items = makeItems(itemCount);
  const started =
    state === "running" || state === "paused" || state === "closed" || state === "released";
  e.rows = makeRows(e, started);
  if (state === "closed" || state === "released") {
    // Nothing is in flight once the ticker has closed everything: no
    // countdown keeps running on a finished quiz.
    for (const row of e.rows) {
      if (row.state === "in_progress") row.state = "expired";
      row.deadlineAt = null;
    }
  }
  e.present = e.rows.filter((r) => r.online).length;
  return e;
}

export const evaluations: MockEvaluation[] = [];

// The pool list's "Used" (ADR-013 §7): a question frozen in an exam or an
// exercise where a student seat, not a staff walk, STARTED an attempt.
registerUsedProbe((questionId) =>
  evaluations.some(
    (e) =>
      e.mode !== "poll" &&
      e.items.some((i) => i.questionId === questionId) &&
      e.rows.some((r) => !r.staff && r.attemptId !== null && r.state !== "not_started"),
  ),
);
/** The draft exercise with retakes (F-EVAL-15), addressable by id. */
export const RETAKE_DRAFT_ID = "eeeeeeee-0000-4000-8000-000000000015";
/** A Scheduled draft exercise whose window is to come (ADR-086), addressable by id. */
export const SCHEDULED_DRAFT_ID = "eeeeeeee-0000-4000-8000-000000000016";
/** The draft made from a template that has moved since (F-EVAL-26), addressable by id. */
export const TEMPLATE_INSTANCE_ID = "eeeeeeee-0000-4000-8000-000000000026";
/** The classroom every seeded evaluation belongs to (`r1`, emptied or not). */
export const EVAL_ROOM = "r1";

/*
 * The finished two come first and are seeded UNCONDITIONALLY. They are the
 * ones section 5 grades, and an empty grading queue or an empty results table
 * is a state of a real evaluation, not of a missing one: under `?empty=1` the
 * classroom has no roster, so they simply carry no item and no attempt.
 *
 * Being first also makes them what the state aliases `closed` and `released`
 * resolve to, which is what the screenshot script deep-links to.
 */
evaluations.push(
  // Nine items: the eighth is the diagram, the ninth the cloze, so the
  // correction draws both.
  makeEvaluation(EVAL_ROOM, "Quiz 0 — prise en main", "closed", 9, {
    startedAt: iso(-20 * D),
    closedAt: iso(-20 * D + H),
  }),
  makeEvaluation(EVAL_ROOM, "Test d'entrée", "released", 8, {
    startedAt: iso(-60 * D),
    closedAt: iso(-60 * D + H),
    releasedAt: iso(-59 * D),
    // Published, then a grading was adjusted: the banner the results page
    // shows when what the students read is no longer what the table says.
    modifiedAfterRelease: true,
  }),
);

function seedEvaluations() {
  const room = rooms[0];
  if (!room) return;
  evaluations.push(
    // ADR-079: the draft exam announces its conditions (the editor's screenshot).
    makeEvaluation(room.id, "Quiz 1 — variables et types", "draft", 4, {
      // ADR-144 §7: two of PRG1's documents provided.
      documents: [...MOCK_PROVIDED],
      // The first two were ticked in PRG1's catalog (F-ORG-16); the rest are one-off.
      settings: {
        ...defaultEvaluationSettings(),
        conditions: MOCK_CONDITIONS.map((c, i) => {
          const entry = MOCK_CATALOG.c1?.[i];
          return i < 2 && entry ? { ...c, catalogId: entry.id } : c;
        }),
      },
    }),
    makeEvaluation(room.id, "Quiz 2 — boucles", "scheduled", 6, {
      opensAt: iso(2 * D),
      closesAt: iso(2 * D + H),
    }),
    makeEvaluation(room.id, "Quiz 4 — chaînes", "lobby", 8),
    makeEvaluation(room.id, "Quiz 3 — pointeurs et tableaux", "running", 10, {
      documents: [MOCK_PROVIDED[0]],
      startedAt: iso(-13 * 60_000),
      closesAt: iso(12 * 60_000),
    }),
    // F-EVAL-15: a draft exercise with retakes on, at a fixed id so the
    // screenshot script can open its timing step (the `draft` alias is the
    // exam above).
    makeEvaluation(room.id, "Série 5 — entraînement libre", "draft", 4, {
      id: RETAKE_DRAFT_ID,
      mode: "exercise",
      durationS: null,
      settings: {
        ...defaultEvaluationSettings(),
        timing: "manual",
        lobby: "skip",
        retakes: { enabled: true, keep: "best", maxAttempts: 3 },
      },
      feedbackPolicy: {
        when: "immediate",
        showAnswer: true,
        showKey: true,
        showExplanation: true,
        showHiddenCaseNames: true,
        showTeacherComment: true,
      },
    }),
    // ADR-086: a Scheduled exercise, 20 minutes each inside a week's window
    // starting tomorrow — the launch step's Schedule (the timing screenshots).
    makeEvaluation(room.id, "Série 6 — à rendre", "draft", 4, {
      id: SCHEDULED_DRAFT_ID,
      mode: "exercise",
      durationS: 20 * 60,
      opensAt: iso(D),
      closesAt: iso(8 * D),
      settings: { ...defaultEvaluationSettings(), timing: "duration", lobby: "skip" },
    }),
    makeEvaluation(room.id, "Exercice — allocation dynamique", "paused", 5, {
      mode: "exercise",
      // F-EVAL-15: several attempts, the best one kept, three at most.
      settings: {
        ...defaultEvaluationSettings(),
        retakes: { enabled: true, keep: "best", maxAttempts: 3 },
      },
      startedAt: iso(-30 * 60_000),
      closesAt: iso(8 * 60_000),
      pausedAt: iso(-60_000),
    }),
  );
}
if (!flags.empty) seedEvaluations();

/**
 * A semester of weekly take-home series in EMB-2026 (#190): what the
 * Activities section is for — the four behind (three published, last week's
 * closed and its results not out: with the closed exam of PRG1, the summary's
 * two to release), this week's open, and the five ahead scheduled. Each
 * opens on a Monday at 08:00 and closes the Sunday after at 23:59.
 */
function seedSeries() {
  const monday = new Date(now);
  monday.setHours(8, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  for (let week = -4; week <= 5; week++) {
    const opens = new Date(monday);
    opens.setDate(opens.getDate() + 7 * week);
    const closes = new Date(opens);
    closes.setDate(closes.getDate() + 6);
    closes.setHours(23, 59, 0, 0);
    const state = week < -1 ? "released" : week < 0 ? "closed" : week === 0 ? "running" : "scheduled";
    const e = makeEvaluation("r3", `Série ${week + 5} — ${SERIES[week + 4]}`, state, 0, {
      mode: "exercise",
      durationS: null,
      settings: { ...defaultEvaluationSettings(), timing: "deadline", lobby: "skip" },
      opensAt: opens.toISOString(),
      closesAt: closes.toISOString(),
      startedAt: week <= 0 ? opens.toISOString() : null,
      closedAt: week < 0 ? closes.toISOString() : null,
      releasedAt: week < -1 ? closes.toISOString() : null,
      createdAt: iso(-40 * D),
    });
    evaluations.push(e);
  }
}
const SERIES = [
  "GPIO",
  "Interruptions",
  "Timers",
  "UART",
  "SPI",
  "I2C",
  "ADC",
  "PWM",
  "DMA",
  "Basse consommation",
];
if (!flags.empty) seedSeries();

/**
 * `?mytest=1` — the teacher joined their own classroom and walked every
 * started evaluation with that staff seat (ADR-018). It is what makes the
 * reset action, the badged row of the live grid, the badged entry of the
 * grading panel and the badged result row reachable in the mock.
 */
function seedStaffTest() {
  for (const room of rooms) {
    if (room.roster.some((s) => s.email === ME_TEACHER.email)) continue;
    room.roster.push({
      id: "s-me",
      nom: ME_TEACHER.familyName,
      prenom: ME_TEACHER.givenName,
      email: ME_TEACHER.email,
      status: "claimed",
      conflictFlag: false,
      staff: true,
      timeBonusPercent: 0,
      note: null,
      lastLoginAt: iso(-H),
      avatarUrl: null,
      userId: ME_TEACHER.userId,
      githubLogin: null,
    });
  }
  for (const e of evaluations) {
    // Only where the class itself has attempts: a teacher's test on a draft
    // nobody has opened is not a state worth mocking.
    if (!e.rows.some((r) => r.attemptId !== null)) continue;
    e.rows.push(staffRow(e));
  }
}

/** The teacher's own row: every question answered and submitted. */
function staffRow(e: MockEvaluation): MockRowState {
  const maxPoints = evaluationTotal(e.items);
  return {
    attemptId: uuid(),
    seatId: uuid(),
    userId: ME_TEACHER.userId,
    displayName: `${ME_TEACHER.familyName}, ${ME_TEACHER.givenName}`,
    staff: true,
    lastName: ME_TEACHER.familyName,
    firstName: ME_TEACHER.givenName,
    email: ME_TEACHER.email,
    pseudonym: "Staff Test",
    state: "submitted",
    online: false,
    lastSeenAt: iso(-5 * 60_000),
    deadlineAt: null,
    timeBonusPercent: 0,
    attemptCount: 1,
    points: null,
    maxPoints,
    access: PORTAL,
    cells: e.items.map((item, i) => ({
      itemId: item.id,
      status: "in_progress" as const,
      verdict: mockVerdict(i * 3),
      rate: mockRate(i * 3),
      provisional: true,
      points: null,
      revision: 1 + i,
      summary: null,
    })),
  };
}
if (flags.mytest && !flags.empty) seedStaffTest();
