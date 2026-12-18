import {
  attemptTotal,
  debrief,
  describe,
  inStatistics,
  evaluationTotal,
  histogram,
  correctionPublishRefusal,
  effectiveFeedbackPolicy,
  feedbackGradeShown,
  isDebriefOpen,
  round2,
  contestationDaysOf,
  contestationWindowApplies,
  type AttemptTally,
} from "@quiz/domain";
import { FeedbackPolicy, TEACHER_ONLY_DETAIL_KEYS } from "@quiz/contracts";
import { maskHiddenCases, type ItemAggregate, type StudentDetailsPolicy } from "@quiz/core/server";
import { richServer } from "@quiz/qt-rich/server";
import { D, MockError, MockPayload, flags, iso, on } from "./runtime";
import { evaluationOr404, itemQuestion } from "./evaluation";
import { studentSolutionOf, studentView, tryAnswer } from "./pool";
import {
  STUDENT_EARLY_ATTEMPT,
  STUDENT_EVAL_RETAKE,
  STUDENT_PAST_ATTEMPT,
  STUDENT_PRACTICE_A,
  STUDENT_PRACTICE_ATTEMPT,
  STUDENT_RETAKE_ATTEMPT,
} from "./student";
import {
  type MockAttempt,
  type MockGrading,
  type MockGradingWorld,
  cellKey,
  MOCK_SERVERS,
  isFall,
  attemptConfig,
  fallExplanation,
  mockCodeDetails,
  buildGradingWorld,
  gradingWorlds,
  gradingWorldOr404,
  standingGrading,
  negativeOf,
  mockFigures,
  attemptWorldOr404,
} from "./gradingWorld";
import { contestationWindowOf, contestableNow, studentContestationOf, openContestations } from "./contestations";

/** The server's total: bonus and neutralized items left out (ADR-052, ADR-108). */
const gradedTotalPointsOf = (e: MockGradingWorld) => evaluationTotal(e.items);

function gradeOf(points: number, total: number): number {
  return total <= 0 ? 1 : Math.min(6, Math.max(1, Math.round((1 + (5 * points) / total) * 10) / 10));
}

function attemptPoints(e: MockGradingWorld, attemptId: string): { points: number; perItem: Record<string, number> } {
  const perItem: Record<string, number> = {};
  for (const item of e.items) {
    const g = standingGrading(e, attemptId, item.id);
    if (g && g.state === "validated") perItem[item.id] = g.points;
  }
  // The server's one total: each cell as it counts (ADR-108), floored at 0
  // under negative marking (ADR-026).
  const cells = e.items.flatMap((i) => (i.id in perItem ? [{ points: perItem[i.id]!, counting: i.counting }] : []));
  return { points: attemptTotal(cells), perItem };
}

/** A roster line's id for a mock user: what a gradebook mark addresses (`.../marks/:eid`). */
const seatOf = (userId: string) => `00000000-0000-4000-9000-${[...userId].map((c) => c.charCodeAt(0) % 10).join("").padStart(12, "0").slice(-12)}`;

/**
 * An excused student (#969): the gradebook's mark, read by the results view.
 * The mock excuses the first student of a released world, for the screen.
 */
const excusedOf = (e: MockGradingWorld, userId: string) =>
  e.evaluation.releasedAt !== null && e.attempts.find((a) => !a.staff)?.userId === userId
    ? { comment: "Certificat medical" }
    : null;

function resultsView(e: MockGradingWorld) {
  const total = gradedTotalPointsOf(e);
  const rows = e.attempts.map((a) => {
    const { points, perItem } = attemptPoints(e, a.id);
    return {
      userId: a.userId,
      displayName: a.displayName,
      lastName: a.lastName,
      firstName: a.firstName,
      email: a.email,
      attemptId: a.id,
      perItem,
      points,
      grade: gradeOf(points, total),
      durationS: a.durationS,
      state: a.state,
      staff: a.staff,
      enrollmentId: seatOf(a.userId),
      excused: excusedOf(e, a.userId),
      origin: e.evaluation.rows.find((r) => r.userId === a.userId)?.origin ?? ("digital" as const),
      openContestations: openContestations(e, (c) => c.attemptId === a.id),
    };
  });
  // The students who never opened it: a 1.0 that belongs in the table and in
  // the statistics (deviation W6-10). They are the dashboard rows without an
  // attempt, so the absent count of the results matches the live grid's.
  e.evaluation.rows.forEach((row) => {
    if (row.attemptId !== null) return;
    rows.push({
      userId: row.userId,
      displayName: row.displayName,
      lastName: row.lastName,
      firstName: row.firstName,
      email: row.email,
      attemptId: null as unknown as string,
      perItem: {},
      points: 0,
      grade: 1,
      durationS: null as unknown as number,
      state: "absent" as MockAttempt["state"],
      staff: row.staff,
      enrollmentId: seatOf(row.userId),
      excused: excusedOf(e, row.userId),
      origin: "digital" as const,
      openContestations: 0,
    });
  });
  // The class, and only the class: a teacher's own test is a row of the
  // table and of nothing else (ADR-018).
  const grades = rows.filter(inStatistics).map((r) => r.grade);
  const stats = describe(grades);
  return {
    evaluationId: e.evaluation.id,
    title: e.evaluation.title,
    totalPoints: total,
    scale: { kind: "linear", rounding: "nearest" },
    released: e.evaluation.releasedAt !== null,
    releasedAt: e.evaluation.releasedAt,
    modifiedAfterRelease: e.evaluation.modifiedAfterRelease,
    items: e.items.map((i) => {
      const scores = e.attempts
        .filter((a) => !a.staff)
        .map((a) => standingGrading(e, a.id, i.id))
        .filter((g): g is MockGrading => g !== null && g.state === "validated");
      return {
        id: i.id,
        position: i.position,
        internalName: i.internalName,
        type: i.type,
        points: i.points,
        counting: i.counting,
        successRate:
          scores.length === 0
            ? null
            : round2(scores.reduce((s, g) => s + g.points / g.maxPoints, 0) / scores.length),
      };
    }),
    rows,
    stats: { ...stats, histogram: histogram(grades) },
    // ADR-122: an exercise over and open to practice shows who practised since.
    // `?practised=1` shows the line on the mock's graded evaluations, exams in the fiction.
    practisedCount: flags.practised || e.evaluation.mode === "exercise" ? 3 : 0,
    // ADR-139: the class's open contestations, and the window of a released exam.
    openContestations: openContestations(e, () => true),
    contestationClosesAt: e.evaluation.releasedAt === null ? null : e.evaluation.contestationClosesAt,
    contestationApplies: contestationWindowApplies({
      exam: e.evaluation.mode === "exam",
      released: e.evaluation.releasedAt !== null,
      when: FeedbackPolicy.parse(e.evaluation.feedbackPolicy).when,
    }),
  };
}

function attemptAggregate(type: string, answer: unknown, details: unknown): ItemAggregate {
  const server = MOCK_SERVERS[type];
  if (server?.aggregate) return server.aggregate({ answers: [answer], details: [details] });
  const cases = (details as { cases?: { name: string; ok: boolean }[] } | null)?.cases ?? [];
  return { casePassRate: cases.map((c) => ({ name: c.name, passed: c.ok ? 1 : 0, total: 1 })) };
}

/**
 * The student's exercises, read before any release: the released world's
 * page, seen as an exercise, whose correction shows at each hand-in
 * (ADR-124) — points only, no grade (F-RES-04), the last `pending` questions
 * waiting for a grading. The Grades page's early row, the retake between two
 * attempts (the next one offered beside the correction, ADR-091's standings
 * with it) and the latest practice after the due date (ADR-122).
 */
const EXERCISE_PAGES: Record<string, { evaluationId?: string; title: string; pending: number; review?: true; extra?: object }> = {
  [STUDENT_EARLY_ATTEMPT]: { title: "Série 2 — Tableaux", pending: 2 },
  [STUDENT_RETAKE_ATTEMPT]: {
    evaluationId: STUDENT_EVAL_RETAKE,
    title: "Série 3 — Pointeurs, entraînement",
    pending: 0,
    review: true,
    extra: {
      // Two of three attempts taken: the page offers the third (issues #120, #121).
      retake: {
        evaluationId: STUDENT_EVAL_RETAKE,
        keep: "best",
        maxAttempts: 3,
        attemptCount: 2,
        refusal: null,
        // ADR-091: redo the questions to review, or everything.
        scope: "to_review",
      },
    },
  },
  [STUDENT_PRACTICE_ATTEMPT]: {
    evaluationId: STUDENT_PRACTICE_A,
    title: "Série 2 — Boucles et conditions",
    pending: 1,
    extra: { practice: true },
  },
};

function feedbackPage(attemptId: string) {
  const { e, attempt } = attemptWorldOr404(attemptId);
  // The server's rule: an exercise shows its correction at the hand-in (ADR-124).
  const policy = effectiveFeedbackPolicy(e.evaluation.mode, FeedbackPolicy.parse(e.evaluation.feedbackPolicy));
  const released = e.evaluation.releasedAt !== null;
  if (!released && policy.when !== "immediate") {
    return {
      available: false as const,
      reason: "results_pending",
      evaluation: { id: e.evaluation.id, title: e.evaluation.title },
    };
  }
  const copy = copyOf(e, attempt);
  const shown = { showKey: policy.showKey, showHiddenCaseNames: policy.showHiddenCaseNames };
  const closesAt = contestationWindowOf(e);
  return {
    available: true as const,
    evaluation: { id: e.evaluation.id, title: e.evaluation.title, releasedAt: e.evaluation.releasedAt },
    ...copy,
    items: copy.items.map((item) => ({
      ...item,
      details: studentDetailsOf(item.type, item.details, shown),
      // ADR-139 §7: the student's own contestation, and whether the question may be contested now.
      contestation: studentContestationOf(e.contestations.get(cellKey(attempt.id, item.itemId))),
      contestable: contestableNow(e, attempt.id, item.itemId),
    })),
    contestationClosesAt: closesAt,
    // The server's rule (F-RES-04): released, and no question pending.
    grade: feedbackGradeShown({ released, pendingCount: copy.pendingCount }) ? copy.grade : null,
  };
}

/**
 * A grading's details as the server's `filterDetails` hands them to a
 * student, its rules borrowed, none of its own: the teacher-only keys
 * stripped, then, without the key, the essay's own hook (which drops the
 * validated points per criterion, ADR-118 §5). A `code` case goes through the
 * shared hidden-case rule its hook applies under every policy (ADR-096, #998):
 * its server half needs Node, and the mock's runs never crash, so a hidden
 * failure is the coarse "failed".
 */
export function studentDetailsOf(type: string, details: unknown, policy: StudentDetailsPolicy): unknown {
  if (details === null || typeof details !== "object") return details ?? null;
  const stripped = Object.fromEntries(
    Object.entries(details).filter(([key]) => !TEACHER_ONLY_DETAIL_KEYS.includes(key)),
  );
  const cases = (stripped as { cases?: { name: string; visible: boolean; points: number; ok: boolean }[] }).cases;
  if (type === "code" && cases !== undefined) {
    const coarse = (c: { ok: boolean }) => (c.ok ? {} : { failure: "failed" as const });
    return { ...stripped, cases: maskHiddenCases(cases, policy.showHiddenCaseNames, coarse) };
  }
  return type === "rich" && !policy.showKey
    ? richServer.studentDetails!(stripped as Parameters<NonNullable<typeof richServer.studentDetails>>[0], policy)
    : stripped;
}

/** One attempt's copy with everything shown: the teacher's, and the feedback's once released. */
function copyOf(e: MockGradingWorld, attempt: MockAttempt) {
  const { points } = attemptPoints(e, attempt.id);
  const total = gradedTotalPointsOf(e);
  const pendingCount = e.items.filter((item) => !standingGrading(e, attempt.id, item.id)).length;
  return {
    attemptId: attempt.id,
    origin: e.evaluation.rows.find((r) => r.attemptId === attempt.id)?.origin ?? ("digital" as const),
    supersededBy: null,
    points,
    totalPoints: total,
    grade: gradeOf(points, total),
    pendingCount,
    items: e.items.map((item) => {
      const q = itemQuestion(item)!;
      const config = attemptConfig(q, attempt.id);
      const key = cellKey(attempt.id, item.id);
      const answer = e.answers.get(key) ?? null;
      const grading = standingGrading(e, attempt.id, item.id);
      const solution =
        q.type === "code"
          ? mockCodeDetails(config, 1).solution
          : (tryAnswer(q, config, answer, e.evaluation.mcqPolicy, negativeOf(e.evaluation)) as { solution?: unknown }).solution ?? null;
      return {
        itemId: item.id,
        position: item.position,
        type: item.type,
        points: grading ? grading.points : null,
        maxPoints: item.points,
        counting: item.counting,
        verdict: grading
          ? grading.points >= item.points
            ? "correct"
            : grading.points > 0
              ? "partial"
              : "wrong"
          : null,
        student: studentView(q, config),
        answer,
        // The student's key: an essay's rubric stays the teacher's (ADR-037).
        solution: studentSolutionOf(q, solution),
        explanation: fallExplanation(q, attempt.id) ?? (q.versions.at(-1)?.explanation || null),
        details: grading?.details ?? null,
        comment: grading?.comment ?? null,
      };
    }),
  };
}

export function registerResultRoutes() {
  on("GET", "/app/api/evaluations/:id/results", (m) => resultsView(gradingWorldOr404(m.groups!.id!)));

  on("GET", "/app/api/evaluations/:id/results/by-question", (m) => {
    const e = gradingWorldOr404(m.groups!.id!);
    if (
      !isDebriefOpen({
        state: e.evaluation.state,
        correctionPublished: e.evaluation.correctionPublishedAt !== null,
      })
    ) {
      throw new MockPayload(409, { error: "not_over", message: "the evaluation is not over" });
    }
    const view = resultsView(e);
    const papers = e.attempts.filter((a) => !a.staff).length;
    const figures = mockFigures(e, e.items.map((i) => i.id));
    return e.items.map((item, index) => {
      const q = itemQuestion(item)!;
      // A parameterized question projects its example instance (ADR-056 §9).
      const config = attemptConfig(q, null);
      const server = MOCK_SERVERS[q.type];
      // As `byQuestion` does it: one tally per attempt of the class, a blank
      // for no answer (or one that holds nothing), nothing at all for an
      // answer still waiting for its grading to be validated.
      const tallies: AttemptTally[] = [];
      for (const attempt of e.attempts.filter((a) => !a.staff)) {
        const answer = e.answers.get(cellKey(attempt.id, item.id));
        if (answer === undefined || (server !== undefined && !server.isAnswered(answer))) {
          tallies.push({ grading: null, aggregate: {} });
          continue;
        }
        const grading = standingGrading(e, attempt.id, item.id);
        if (grading?.state !== "validated") continue;
        tallies.push({ grading, aggregate: attemptAggregate(q.type, answer, grading.details) });
      }
      const { outcomes, successRate, distribution, casePassRate } = debrief(tallies);
      return {
        item: view.items[index]!,
        papers,
        ...(isFall(q) ? { parameterized: true } : {}),
        student: studentView(q, config),
        solution:
          q.type === "code"
            ? mockCodeDetails(config, 1).solution
            : (tryAnswer(q, config, null) as { solution?: unknown }).solution ?? null,
        explanation: fallExplanation(q, null) ?? (q.versions.at(-1)?.explanation || null),
        outcomes,
        // Grouped by verdict only: no group by what was written holds.
        distribution: isFall(q) ? [] : distribution,
        casePassRate,
        successRate,
        avgMs: null,
        figures: figures.byItem.get(item.id)!,
        totalFigures: figures.total,
      };
    });
  });

  on("POST", "/app/api/evaluations/:id/release", (m) => {
    const e = gradingWorldOr404(m.groups!.id!);
    e.evaluation.releasedAt = iso(0);
    // Publishing moves the evaluation itself, so the classroom list, the
    // configuration header and the student's home all agree one call later.
    e.evaluation.state = "released";
    e.evaluation.modifiedAfterRelease = false;
    // ADR-139 §1: the release that finds no window opens one, if one applies; a re-release keeps it.
    const policy = FeedbackPolicy.parse(e.evaluation.feedbackPolicy);
    if (
      e.evaluation.contestationClosesAt === null &&
      contestationWindowApplies({ exam: e.evaluation.mode === "exam", released: true, when: policy.when }) &&
      contestationDaysOf(policy) > 0
    ) {
      e.evaluation.contestationClosesAt = iso(contestationDaysOf(policy) * D);
    }
    return {
      releasedAt: e.evaluation.releasedAt,
      rows: e.attempts.filter((a) => !a.staff).length,
      released: true,
    };
  });

  /**
   * ADR-050: the correction of an open exercise. The debrief reads a grading
   * world, so publishing builds one from the papers handed in so far, graded —
   * the attempts still being written are not in it, as the server counts them.
   */
  on("POST", "/app/api/evaluations/:id/publish-correction", (m) => {
    const evaluation = evaluationOr404(m.groups!.id!);
    const refusal = correctionPublishRefusal(evaluation);
    if (refusal === "exam" || refusal === "poll") {
      throw new MockPayload(422, {
        error: "correction_not_allowed",
        reason: refusal,
        message: "never published early",
      });
    }
    if (evaluation.correctionPublishedAt !== null) {
      return { correctionPublishedAt: evaluation.correctionPublishedAt, queued: 0 };
    }
    if (refusal !== null) {
      throw new MockPayload(409, { error: "correction_not_open", message: "not open" });
    }
    evaluation.correctionPublishedAt = iso(0);
    const handedIn = evaluation.rows.filter((r) => r.state === "submitted" || r.state === "expired");
    if (!gradingWorlds.some((w) => w.evaluation.id === evaluation.id)) {
      gradingWorlds.push(buildGradingWorld(evaluation, { allValidated: true, rows: handedIn }));
    }
    return { correctionPublishedAt: evaluation.correctionPublishedAt, queued: handedIn.length };
  });

  on("POST", "/app/api/evaluations/:id/unrelease", (m) => {
    const e = gradingWorldOr404(m.groups!.id!);
    e.evaluation.releasedAt = null;
    e.evaluation.state = "closed";
    e.evaluation.modifiedAfterRelease = false;
    return { releasedAt: null, rows: 0, released: false };
  });

  on("GET", "/app/api/evaluations/:id/results/attempts/:attemptId", (m) => {
    const e = gradingWorldOr404(m.groups!.id!);
    const attempt = e.attempts.find((a) => a.id === m.groups!.attemptId);
    if (!attempt) throw new MockError(404, "Attempt not found");
    return copyOf(e, attempt);
  });

  on("GET", "/app/api/attempts/:id/feedback", (m) => {
    const attemptId = String(m.groups!.id);
    const page = EXERCISE_PAGES[attemptId];
    if (page) {
      const released = feedbackPage(STUDENT_PAST_ATTEMPT);
      if (!released.available) return released;
      const items = released.items.map((item, index, all) =>
        index < all.length - page.pending ? item : { ...item, points: null, verdict: null, details: null, comment: null },
      );
      // ADR-091: where each question stands, in the student's order, beside the retake.
      const review = page.review
        ? {
            review: items.map((item, rank) => ({
              itemId: item.itemId,
              rank,
              standing: item.points === null ? "pending" : item.points >= item.maxPoints ? "acquired" : "to_review",
            })),
          }
        : {};
      return {
        ...released,
        evaluation: {
          id: page.evaluationId ?? released.evaluation.id,
          title: page.title,
          releasedAt: null,
        },
        attemptId,
        points: items.reduce((sum, item) => sum + (item.points ?? 0), 0),
        grade: null,
        pendingCount: page.pending,
        // An exercise is never contested (ADR-139 decision 11).
        items: items.map((item) => ({ ...item, contestation: null, contestable: false })),
        contestationClosesAt: null,
        ...page.extra,
        ...review,
      };
    }
    return feedbackPage(attemptId);
  });
}
