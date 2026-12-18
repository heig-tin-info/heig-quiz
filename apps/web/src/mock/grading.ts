/**
 * Section 5 of the mock. Seed the shared grading worlds once and register
 * grading, results and contestation routes here in their dispatch order.
 */
import {
  acceptanceReach,
  acceptanceScopes,
  evaluationTotal,
  isBatchable,
  itemPoints,
  sameTable,
  scoresNegatively,
  rulesForAttempt,
  type AcceptanceRule,
} from "@quiz/domain";
import { BREAKDOWN_KEY } from "@quiz/contracts";
import type { ItemCounting } from "@quiz/contracts";
import { MockError, iso, on, refuse } from "./runtime";
import { evaluationOr404, itemQuestion, retargetItem } from "./evaluation";
import { ME_TEACHER } from "./org";
import {
  type MockQuestion,
  frozenConfig,
  questions,
  solutionOf,
  studentView,
  tryAnswer,
  versionRow,
} from "./pool";
import {
  type MockEvalItem,
  type MockAttempt,
  type MockGrading,
  type MockGradingWorld,
  cellKey,
  MOCK_SERVERS,
  criteriaOfQuestion,
  criteriaOfItem,
  breakdownFor,
  isFall,
  fallValues,
  fallNamed,
  attemptConfig,
  fallExplanation,
  gradeAccepted,
  mockCodeDetails,
  halfPoints,
  nextGradingId,
  gradingWorlds,
  seedGradingWorlds,
  gradingWorldOr404,
  standingGrading,
  negativeOf,
  mockFigures,
  overrideCell,
} from "./gradingWorld";
import { registerResultRoutes } from "./results";
import {
  seedContestations,
  staffContestationOf,
  openContestations,
  registerContestationRoutes,
} from "./contestations";

export { studentDetailsOf } from "./results";

seedGradingWorlds(seedContestations);

function gradingEntry(e: MockGradingWorld, attempt: MockAttempt, item: MockEvalItem, anonymous: boolean) {
  const q = itemQuestion(item)!;
  const config = attemptConfig(q, attempt.id);
  const key = cellKey(attempt.id, item.id);
  const answer = e.answers.get(key) ?? null;
  const grading = standingGrading(e, attempt.id, item.id);
  const chain = e.gradings.get(key) ?? [];
  const solution =
    q.type === "code"
      ? mockCodeDetails(config, 1).solution
      : (tryAnswer(q, config, answer, e.evaluation.mcqPolicy, negativeOf(e.evaluation)) as { solution?: unknown }).solution ??
        null;
  return {
    answerId: answer === null ? null : `${key}-ans`,
    attemptId: attempt.id,
    itemId: item.id,
    // Anonymous, no label at all (ADR-044); the names only on request.
    label: anonymous ? null : attempt.displayName,
    guest: null,
    staff: attempt.staff,
    // The mock's one staff walk is the reader's own (ADR-018, amended 2026-11-17).
    mine: attempt.staff,
    // One attempt per student in this mock: no retake number, and it counts.
    attemptNumber: null,
    kept: true,
    answer,
    ...(isFall(q)
      ? { values: fallNamed(fallValues(attempt.id)), explanation: fallExplanation(q, attempt.id) }
      : {}),
    student: studentView(q, config),
    solution,
    grading,
    ...(MOCK_SERVERS[q.type]?.acceptance ? { parts: partsOf(q, config, answer) } : {}),
    contestation: staffContestationOf(e, e.contestations.get(key)),
    history: [...chain]
      .reverse()
      .map((g) => ({
        id: g.id,
        points: g.points,
        maxPoints: g.maxPoints,
        source: g.source,
        state: g.state,
        gradedAt: g.gradedAt,
        comment: g.comment,
        regradeNote: g.regradeNote,
      })),
  };
}

/** What of an answer an acceptance can name, as the API's `partsOf` (ADR-128). */
function partsOf(q: MockQuestion, config: Record<string, unknown>, answer: unknown) {
  const hook = MOCK_SERVERS[q.type]?.acceptance;
  if (!hook || answer === null) return [];
  return hook.given(config, answer).map((p) => ({ ...p, label: hook.label(config, p.part, p.answer) ?? p.answer }));
}

/** The queue item's `acceptance` (ADR-128), for a type that takes one. */
function itemAcceptance(e: MockGradingWorld, item: MockEvalItem, q: MockQuestion) {
  const hook = MOCK_SERVERS[q.type]?.acceptance;
  if (!hook) return {};
  const config = frozenConfig(q);
  return {
    acceptance: {
      scopes: [...acceptanceScopes({ parameterized: isFall(q), singleAnswer: hook.singleAnswer?.(config) === true })],
      accepted: (e.acceptances.get(item.id) ?? []).map((r) => ({
        ...r,
        label: hook.label(config, r.part, r.answer) ?? r.answer,
      })),
    },
  };
}

on("GET", "/app/api/evaluations/:id/grading", (m, _body, url) => {
  const e = gradingWorldOr404(m.groups!.id!);
  const itemId = url.searchParams.get("itemId");
  const anonymous = url.searchParams.get("anonymous") !== "0";
  const items = itemId ? e.items.filter((i) => i.id === itemId) : e.items;
  const pairs = items.flatMap((i) => e.attempts.map((a) => ({ a, i })));
  const figures = mockFigures(e, items.map((i) => i.id)).byItem;

  const entries = pairs.map(({ a, i }) => gradingEntry(e, a, i, anonymous));

  let validated = 0;
  let proposed = 0;
  for (const { a, i } of pairs) {
    const g = standingGrading(e, a.id, i.id);
    if (g?.state === "validated") validated += 1;
    else if (g?.state === "proposed") proposed += 1;
  }
  return {
    items: items.map((i) => {
      const q = itemQuestion(i)!;
      const version = q.versions.at(-1)!;
      return {
        id: i.id,
        position: i.position,
        internalName: i.internalName,
        type: i.type,
        points: i.points,
        minPoints: scoresNegatively(i.type, negativeOf(e.evaluation), i.counting) ? -i.points : 0,
        criteria: criteriaOfQuestion(q).map(({ id, title, weight }) => ({ id, title, weight })),
        explanation: version.explanation || null,
        // The server's rule (`exportsText`): the types with export hooks, never a parameterized item.
        exportable: i.type === "code" && !isFall(q),
        ...itemAcceptance(e, i, q),
        agreement: figures.get(i.id)!.agreement,
        ...(isFall(q) && version.variables
          ? {
              parameters: {
                variables: version.variables,
                // The question as written: its `[[…]]` left as text.
                template: { student: studentView(q, version.config), solution: solutionOf(q), example: false },
              },
            }
          : {}),
      };
    }),
    entries,
    counts: {
      total: pairs.length,
      validated,
      proposed,
      missing: pairs.length - validated - proposed,
    },
  };
});

/** Every question with its state (#107): two counters per question. */
on("GET", "/app/api/evaluations/:id/grading/steps", (m) => {
  const e = gradingWorldOr404(m.groups!.id!);
  return {
    steps: e.items.map((i) => ({
      key: i.id,
      total: e.attempts.length,
      validated: e.attempts.filter((a) => standingGrading(e, a.id, i.id)?.state === "validated")
        .length,
      contested: openContestations(e, (c) => c.itemId === i.id),
    })),
  };
});

/** A PDF of the mock: an empty page under `name`. */
const mockPdf = (name: string) =>
  new Response("%PDF-1.7\n%mock\n%%EOF\n", {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${name}"` },
  });

// ADR-125: the config says the mock makes PDFs, so every PDF button downloads one.
on("GET", "/app/api/evaluations/:id/items/:itemId/answers.pdf", (m) => {
  gradingWorldOr404(m.groups!.id!);
  return mockPdf("answers.pdf");
});
for (const name of ["document", "handout"]) {
  on("GET", `/app/api/evaluations/:id/${name}.pdf`, (m) => {
    evaluationOr404(m.groups!.id!);
    return mockPdf(`${name}.pdf`);
  });
}
on("GET", "/app/api/evaluations/:id/results/attempts/:attemptId/copy.pdf", (m) => {
  gradingWorldOr404(m.groups!.id!);
  return mockPdf("copy.pdf");
});
// The student's own documents (ADR-112 amendment of 2026-11-03): their copy, a past series' blank print.
on("GET", "/app/api/attempts/:id/copy.pdf", () => mockPdf("my-copy.pdf"));
on("GET", "/app/api/student/evaluations/:id/handout.pdf", () => mockPdf("handout.pdf"));

on("GET", "/app/api/evaluations/:id/grading/progress", (m) => {
  const e = gradingWorldOr404(m.groups!.id!);
  const total = e.attempts.length * e.items.length;
  let done = 0;
  for (const a of e.attempts) {
    for (const i of e.items) if (standingGrading(e, a.id, i.id)) done += 1;
  }
  return { done, total, pending: { runner: total - done, llm: 0 }, failed: 0 };
});

on("POST", "/app/api/evaluations/:id/grading/run", (m) => {
  const e = gradingWorldOr404(m.groups!.id!);
  // The pass settles every cell it left pending, exactly as the real one does.
  for (const a of e.attempts) {
    for (const i of e.items) {
      const key = cellKey(a.id, i.id);
      if ((e.gradings.get(key) ?? []).length > 0) continue;
      const q = itemQuestion(i)!;
      const built = mockCodeDetails(frozenConfig(q), a.ability);
      e.gradings.set(key, [
        {
          id: nextGradingId(),
          answerId: `${key}-ans`,
          attemptId: a.id,
          itemId: i.id,
          points: halfPoints(built.fraction * i.points),
          maxPoints: i.points,
          source: "auto",
          state: "proposed",
          details: built.details,
          confidence: "medium",
          comment: null,
          gradedBy: null,
          gradedAt: iso(0),
          supersedesId: null,
          regradeNote: null,
        },
      ]);
    }
  }
  return { evaluationId: e.evaluation.id, itemIds: e.items.map((i) => i.id), queued: false };
});

function validateChain(e: MockGradingWorld, g: MockGrading, given?: { id: string; points: number }[]) {
  const criteria = criteriaOfItem(e, g.itemId);
  const graded = criteria.length > 0 ? breakdownFor(criteria, g.maxPoints, g.details, given) : null;
  if (given && !graded) throw refuse(422, "criteria_invalid", "the points per criterion do not match the item's criteria");
  if (graded) {
    g.details = { ...(g.details as Record<string, unknown> | null), [BREAKDOWN_KEY]: graded.breakdown };
    if (given && graded.total !== g.points) {
      g.points = graded.total;
      g.source = "manual";
    }
  }
  g.state = "validated";
  e.evaluation.modifiedAfterRelease = e.evaluation.releasedAt !== null ? true : e.evaluation.modifiedAfterRelease;
  return g;
}

on("POST", "/app/api/gradings/:id/validate", (m, body) => {
  for (const e of gradingWorlds) {
    for (const chain of e.gradings.values()) {
      const g = chain.find((x) => x.id === m.groups!.id);
      if (g) return validateChain(e, g, body.criteria as { id: string; points: number }[] | undefined);
    }
  }
  throw new MockError(404, "Grading not found");
});

on("POST", "/app/api/gradings/:id/override", (m, body) => {
  for (const e of gradingWorlds) {
    for (const chain of e.gradings.values()) {
      const g = chain.find((x) => x.id === m.groups!.id && x.state !== "superseded");
      if (g) return overrideCell(e, g, body);
    }
  }
  throw new MockError(404, "Grading not found");
});

on("POST", "/app/api/answers/:answerId/gradings", (m, body) => {
  const key = String(m.groups!.answerId).replace(/-ans$/, "");
  for (const e of gradingWorlds) {
    const chain = e.gradings.get(key);
    const g = chain?.find((x) => x.state !== "superseded");
    if (g) return overrideCell(e, g, body);
  }
  throw new MockError(404, "Answer not found");
});

on("POST", "/app/api/evaluations/:id/grading/validate-batch", (m, body) => {
  const e = gradingWorldOr404(m.groups!.id!);
  let validated = 0;
  for (const [key, chain] of e.gradings) {
    const g = chain.find((x) => x.state === "proposed");
    // The API's rule: a 0-point placeholder (an essay) waits for a person.
    if (!g || !isBatchable(g)) continue;
    if (body.itemId && !key.endsWith(`:${String(body.itemId)}`)) continue;
    if (body.source && g.source !== body.source) continue;
    if (body.confidence && g.confidence !== body.confidence) continue;
    validateChain(e, g);
    validated += 1;
  }
  return { validated };
});

/** The versions the regrade sheet offers, newest first, and the frozen one. */
on("GET", "/app/api/evaluations/:id/items/:itemId/versions", (m) => {
  const e = gradingWorldOr404(m.groups!.id!);
  const item = e.evaluation.items.find((i) => i.id === m.groups!.itemId);
  const question = item ? questions.find((q) => q.id === item.questionId) : undefined;
  if (!item || !question) throw new MockError(404, "Item not found");
  return {
    frozenNumber: item.versionNumber,
    versions: question.versions.map(versionRow).reverse(),
  };
});

on("POST", "/app/api/evaluations/:id/items/:itemId/regrade", (m, body) => {
  const e = gradingWorldOr404(m.groups!.id!);
  const itemId = String(m.groups!.itemId);
  const item = e.items.find((i) => i.id === itemId);
  if (!item) throw new MockError(404, "Item not found");
  if (body.toVersionNumber != null) {
    const question = questions.find((q) => q.id === item.questionId);
    const target = question?.versions.find((v) => v.number === Number(body.toVersionNumber));
    if (!target) throw new MockError(404, "Version not found");
    const frozen = itemQuestion(item)?.versions.at(-1);
    if (!sameTable(frozen?.variables ?? null, target.variables)) {
      throw refuse(409, "variables_changed", "the version declares other variables than the item's");
    }
    retargetItem(item, target.number);
  }
  const note = String(body.note ?? "");
  for (const [key, chain] of e.gradings) {
    if (!key.endsWith(`:${itemId}`)) continue;
    const standing = chain.find((x) => x.state !== "superseded");
    if (!standing) continue;
    standing.state = "superseded";
    chain.push({
      ...standing,
      id: nextGradingId(),
      source: "auto",
      state: "proposed",
      confidence: "medium",
      comment: null,
      gradedBy: null,
      gradedAt: iso(0),
      supersedesId: standing.id,
      regradeNote: note,
    });
  }
  if (e.evaluation.releasedAt !== null) e.evaluation.modifiedAfterRelease = true;
  return { evaluationId: e.evaluation.id, itemIds: [itemId], queued: false };
});

/**
 * ADR-108: how an item counts, changed at grading time — the server's gates
 * (a frozen list, a total that stays above 0), its "modified after
 * publication" once released.
 */
on("PUT", "/app/api/evaluations/:id/items/:itemId/counting", (m, body) => {
  const e = gradingWorldOr404(m.groups!.id!);
  const itemId = String(m.groups!.itemId);
  const counting = body.counting as ItemCounting;
  const graded = e.items.find((i) => i.id === itemId);
  if (!graded) throw new MockError(404, "Item not found");
  const next = e.items.map((i) => (i.id === itemId ? { ...i, counting } : i));
  if (evaluationTotal(next) <= 0) {
    throw refuse(409, "illegal_transition", "no question would count", { reason: "no_graded_points" });
  }
  const changed = graded.counting !== counting;
  graded.counting = counting;
  if (changed && e.evaluation.releasedAt !== null) e.evaluation.modifiedAfterRelease = true;
  return { counting, modifiedAfterRelease: changed && e.evaluation.releasedAt !== null };
});

/**
 * ADR-128: accept an answer (`PUT`) or stop (`DELETE`), then re-grade the
 * answers it reaches through the type's own `grade`, a manual override left
 * alone — the API's `changeAcceptance`, on the mock's world.
 */
for (const method of ["PUT", "DELETE"] as const) {
  on(method, "/app/api/evaluations/:id/items/:itemId/acceptances", (m, body) => {
    const e = gradingWorldOr404(m.groups!.id!);
    const item = e.items.find((i) => i.id === String(m.groups!.itemId));
    const q = item ? itemQuestion(item) : undefined;
    if (!item || !q) throw new MockError(404, "Item not found");
    if (!MOCK_SERVERS[q.type]?.acceptance) throw refuse(409, "acceptance_unavailable", "this question cannot accept an answer");
    const rule: AcceptanceRule = {
      part: String(body.part),
      answer: String(body.answer),
      attemptId: (body.attemptId as string | null) ?? null,
    };
    const rules = e.acceptances.get(item.id) ?? [];
    const same = (r: AcceptanceRule) => r.part === rule.part && r.answer === rule.answer && r.attemptId === rule.attemptId;
    const accept = method === "PUT";
    const changed = accept !== rules.some(same);
    e.acceptances.set(item.id, accept ? (changed ? [...rules, rule] : rules) : rules.filter((r) => !same(r)));
    if (!changed) return { accepted: accept, regraded: 0, unchanged: 0, modifiedAfterRelease: false };
    const config = frozenConfig(q);
    const { reached, unchanged } = acceptanceReach(
      e.attempts.map((a) => ({
        attemptId: a.id,
        given: partsOf(q, config, e.answers.get(cellKey(a.id, item.id)) ?? null),
        manual: standingGrading(e, a.id, item.id)?.source === "manual",
      })),
      rule,
    );
    let regraded = 0;
    for (const attemptId of reached) {
      const chain = e.gradings.get(cellKey(attemptId, item.id)) ?? [];
      const standing = chain.find((g) => g.state !== "superseded");
      if (!standing) continue;
      const accepted = rulesForAttempt(e.acceptances.get(item.id) ?? [], { id: attemptId, practice: false });
      const graded = gradeAccepted(
        q,
        config,
        e.answers.get(cellKey(attemptId, item.id)) ?? null,
        item,
        attemptId,
        accepted,
        negativeOf(e.evaluation),
      );
      const fraction = graded.maxPoints > 0 ? graded.points / graded.maxPoints : 0;
      standing.state = "superseded";
      chain.push({
        ...standing,
        id: nextGradingId(),
        points: itemPoints(halfPoints(fraction * item.points)),
        source: "auto",
        state: "validated",
        details: graded.details,
        confidence: null,
        comment: null,
        gradedAt: new Date().toISOString(),
        supersedesId: standing.id,
      });
      regraded += 1;
    }
    const modifiedAfterRelease = regraded > 0 && e.evaluation.releasedAt !== null;
    if (modifiedAfterRelease) e.evaluation.modifiedAfterRelease = true;
    return { accepted: accept, regraded, unchanged: unchanged.length, modifiedAfterRelease };
  });
}

registerResultRoutes();

/*
 * A route of section 3, registered here because it is the one evaluation
 * route that also touches a GRADING WORLD, which is built on top of the
 * evaluations rather than beside them.
 */
/**
 * ADR-018: the teacher throws away their OWN staff test attempt. The mock
 * holds the same three conditions the server loads — a seat, a STAFF seat,
 * and their own row — so the button disappears here for the same reasons.
 */
on("DELETE", "/app/api/evaluations/:id/attempt", (m) => {
  const e = evaluationOr404(m.groups!.id!);
  const mine = e.rows.find((r) => r.staff && r.userId === ME_TEACHER.userId);
  if (!mine) return { deleted: false };
  e.rows = e.rows.filter((r) => r !== mine);
  // The grading world is derived from the rows, so its copy goes too.
  const world = gradingWorlds.find((w) => w.evaluation.id === e.id);
  if (world) world.attempts = world.attempts.filter((a) => a.id !== mine.attemptId);
  return { deleted: true };
});

registerContestationRoutes();
