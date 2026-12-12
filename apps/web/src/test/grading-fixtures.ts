import type {
  ByQuestion,
  EvaluationDetail,
  Grading,
  GradingEntry,
  GradingQueue,
  GradingQueueItem,
  GradingSteps,
  ResultsView,
  StudentFeedback,
  StudentFeedbackItem,
} from "@quiz/contracts";

/**
 * Fixtures of the grading and results screens (WP10). A file of their own
 * rather than `test/fixtures.ts`, so the shared file stays the shape three
 * work packages agreed on — but under `test/`, because test data has no
 * business sitting in the source tree of a feature.
 */

const MCQ_STUDENT = {
  prompt: "What is `sizeof(int *)` on LP64?",
  choices: [
    { id: 0, text: "4" },
    { id: 1, text: "8" },
  ],
  mode: "single",
};

const MCQ_SOLUTION = { correct: [1] };

const MCQ_DETAILS = {
  policy: "all_or_nothing",
  correct: [1],
  selected: [1],
  c: 1,
  w: 0,
  C: 1,
  W: 1,
  fraction: 1,
};

export function makeGrading(over: Partial<Grading> = {}): Grading {
  return {
    id: "g1",
    answerId: "ans1",
    attemptId: "a1",
    itemId: "i1",
    points: 2,
    maxPoints: 2,
    source: "auto",
    state: "proposed",
    details: MCQ_DETAILS,
    confidence: "high",
    comment: null,
    gradedBy: null,
    gradedAt: "2026-09-01T08:00:00.000Z",
    supersedesId: null,
    regradeNote: null,
    ...over,
  };
}

export function makeEntry(over: Partial<GradingEntry> = {}): GradingEntry {
  const grading = over.grading === undefined ? makeGrading() : over.grading;
  return {
    answerId: "ans1",
    attemptId: "a1",
    itemId: "i1",
    // Anonymous, as the server sends it by default (ADR-044).
    label: null,
    guest: null,
    staff: false,
    mine: false,
    attemptNumber: null,
    kept: true,
    answer: { selected: [1] },
    student: MCQ_STUDENT,
    solution: MCQ_SOLUTION,
    history: [],
    contestation: null,
    ...over,
    grading,
  };
}

/** A queue's item as a test writes it: no agreement figures unless it says so (ADR-139 §15). */
type QueueItemFixture = Omit<GradingQueueItem, "agreement"> & Partial<Pick<GradingQueueItem, "agreement">>;

export function makeQueue(
  entries: GradingEntry[],
  { items, ...over }: Partial<Omit<GradingQueue, "items">> & { items?: QueueItemFixture[] } = {},
): GradingQueue {
  const proposed = entries.filter((e) => e.grading?.state === "proposed").length;
  const validated = entries.filter((e) => e.grading?.state === "validated").length;
  return {
    // `position` is 0-based, exactly as the API stores and serves it.
    items: (items ?? [{ id: "i1", position: 0, internalName: "sizeof-ptr", type: "mcq", points: 2 }]).map((item) => ({
      agreement: null,
      ...item,
    })),
    entries,
    counts: {
      total: entries.length,
      validated,
      proposed,
      missing: entries.length - validated - proposed,
    },
    ...over,
  };
}

/**
 * `GET …/grading/steps`: one step per question, each with its two counters.
 * `total` defaults to `validated`, so a step reads "all validated" unless it
 * says otherwise.
 */
export function makeSteps(
  steps: (Partial<GradingSteps["steps"][number]> & { key: string })[],
): GradingSteps {
  return {
    steps: steps.map((s) => {
      const validated = s.validated ?? 0;
      return { ...s, validated, total: s.total ?? validated, contested: s.contested ?? 0 };
    }),
  };
}

export function makeEvaluationDetail(over: Partial<EvaluationDetail> = {}): EvaluationDetail {
  return {
    evaluation: {
      id: "e1",
      classroomId: "r1",
      title: "Quiz 3",
      mode: "exam",
      state: "closed",
      settings: {
        navigation: "free",
        lobby: "manual",
        shuffleItems: false,
        shuffleChoices: true,
        timing: "duration",
        logVisibility: true,
        requireFullscreen: false,
      },
      gradingScale: { kind: "linear", rounding: "nearest" },
      feedbackPolicy: {
        when: "on_release",
        showAnswer: true,
        showKey: true,
        showExplanation: true,
        showHiddenCaseNames: false,
        showTeacherComment: true,
      },
      mcqPolicy: "all_or_nothing",
      opensAt: null,
      closesAt: null,
      durationS: null,
      accessCode: null,
      ipAllowlist: [],
      startedAt: null,
      pausedAt: null,
      closedAt: "2026-09-01T09:00:00.000Z",
      releasedAt: null,
      modifiedAfterRelease: false,
      contestationClosesAt: null,
      correctionPublishedAt: null,
      createdAt: "2026-09-01T08:00:00.000Z",
      originRevision: null,
      allowDrill: false,
      afterDueOpen: false,
      partialAudience: false,
      makeupOf: null,
    },
    items: [
      {
        id: "i1",
        position: 0,
        points: 2,
        milestone: false,
        counting: "normal",
        intro: null,
        introScope: "item",
        questionId: "q1",
        questionVersionId: "v1",
        type: "mcq",
        internalName: "sizeof-ptr",
        versionNumber: 1,
        latestVersionNumber: 1,
        deprecated: false,
        difficulty: 2,
      },
      {
        id: "i2",
        position: 1,
        points: 3,
        milestone: false,
        counting: "normal",
        intro: null,
        introScope: "item",
        questionId: "q2",
        questionVersionId: "v2",
        type: "mcq",
        internalName: "array-decay",
        versionNumber: 1,
        latestVersionNumber: 1,
        deprecated: false,
        difficulty: 2,
      },
    ],
    concepts: {},
    totalPoints: 5,
    staleItems: [],
    attemptCount: 2,
    deletionRole: "owner",
    holdsStudentWork: false,
    editable: false,
    closesAtShiftS: 0,
    self: { seat: false, staffSeat: false, attemptId: null },
    editableQuestionIds: ["q1", "q2"],
    roster: { enrolled: 24, unlinked: 0, conflicts: 0 },
    templateRevision: null,
    courseId: "c1",
    exports: { document: null, handout: null, paper: "paper_not_started", variants: { count: 1, varies: true, locked: false } },
    documents: [],
    audience: null,
    openMakeups: [],
    ...over,
  };
}

let userSeq = 0;
function row(displayName: string, points: number, grade: number, over: Partial<ResultsView["rows"][number]> = {}) {
  const [firstName = "", lastName = ""] = displayName.split(" ");
  userSeq += 1;
  return {
    userId: `u${userSeq}`,
    enrollmentId: `00000000-0000-4000-8000-${String(userSeq).padStart(12, "0")}`,
    displayName,
    lastName,
    firstName,
    email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@heig-vd.ch`,
    attemptId: `a${userSeq}`,
    perItem: { i1: points },
    points,
    grade,
    durationS: 600,
    state: "submitted" as const,
    staff: false,
    excused: null as ResultsView["rows"][number]["excused"],
    origin: "digital" as const,
    openContestations: 0,
    ...over,
  };
}

export function makeResultsView(over: Partial<ResultsView> = {}): ResultsView {
  userSeq = 0;
  const rows = [
    row("Zoe Blanc", 5, 6),
    row("Adam Perret", 1, 2),
    row("Marie Rochat", 3, 4),
    row("Noah Currat", 0, 1, { attemptId: null, durationS: null, state: "absent", perItem: {} }),
  ];
  return {
    evaluationId: "e1",
    title: "Quiz 3",
    totalPoints: 5,
    scale: { kind: "linear", rounding: "nearest" },
    released: false,
    releasedAt: null,
    modifiedAfterRelease: false,
    contestationApplies: false,
    openContestations: 0,
    contestationClosesAt: null,
    items: [
      { id: "i1", position: 0, internalName: "sizeof-ptr", type: "mcq", points: 5, counting: "normal", successRate: 0.6 },
    ],
    rows,
    stats: {
      count: 4,
      mean: 3.25,
      median: 3,
      stdev: 1.92,
      min: 1,
      max: 6,
      histogram: [
        { bucket: 1, count: 1 },
        { bucket: 1.5, count: 0 },
        { bucket: 2, count: 1 },
        { bucket: 2.5, count: 0 },
        { bucket: 3, count: 0 },
        { bucket: 3.5, count: 0 },
        { bucket: 4, count: 1 },
        { bucket: 4.5, count: 0 },
        { bucket: 5, count: 0 },
        { bucket: 5.5, count: 0 },
        { bucket: 6, count: 1 },
      ],
    },
    ...over,
  };
}

export function makeFeedback(over: Partial<Extract<StudentFeedback, { available: true }>> = {}) {
  return {
    available: true as const,
    evaluation: { id: "e1", title: "Quiz 3", releasedAt: "2026-09-10T08:00:00.000Z" },
    attemptId: "a1",
    points: 4,
    totalPoints: 5,
    grade: 5 as number | null,
    pendingCount: 0,
    items: [
      {
        itemId: "i1",
        position: 0,
        type: "mcq",
        points: 2,
        maxPoints: 2,
        verdict: "correct" as const,
        student: MCQ_STUDENT,
        answer: { selected: [1] },
        solution: MCQ_SOLUTION,
        explanation: "An address is 64 bits wide.",
        details: MCQ_DETAILS,
        comment: "Clean answer.",
        contestation: null as StudentFeedbackItem["contestation"],
        contestable: false,
      },
    ],
    contestationClosesAt: null as string | null,
    ...over,
  };
}

/** One question of the Results "Questions" tab and of the projected correction (F-RES-03). */
export function makeByQuestion(over: Partial<ByQuestion> & Pick<ByQuestion, "item">): ByQuestion {
  return {
    papers: 0,
    student: null,
    solution: null,
    explanation: null,
    outcomes: { correct: 0, partial: 0, wrong: 0, blank: 0 },
    distribution: [],
    casePassRate: [],
    successRate: null,
    avgMs: null,
    figures: NO_FIGURES,
    totalFigures: NO_FIGURES,
    ...over,
  };
}

/** A question nobody's grading was compared nor contested on (ADR-139 §15). */
export const NO_FIGURES: ByQuestion["figures"] = { agreement: null, contestations: null };

/** The `item` of a `ByQuestion`: one point, named `q-<position>` unless told otherwise. */
export const byQuestionItem = (
  position: number,
  type: string,
  internalName = `q-${position}`,
): ByQuestion["item"] => ({
  id: `i${position}`,
  position,
  internalName,
  type,
  points: 1,
  counting: "normal",
  successRate: null,
});
