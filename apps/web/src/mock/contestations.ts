import {
  contestationWindowOpen,
  contestedUnit,
  unitRefusal,
  windowExtendRefusal,
  type AcceptanceRule,
} from "@quiz/domain";
import type { ContestationProposalView } from "@quiz/contracts";
import { D, H, MockError, iso, on, refuse } from "./runtime";
import { STUDENT_PAST_ATTEMPT } from "./student";
import {
  type MockGrading,
  type MockGradingWorld,
  type MockContestation,
  type MockProposal,
  cellKey,
  gradingWorlds,
  gradingWorldOr404,
  standingGrading,
  overrideCell,
  attemptWorldOr404,
} from "./gradingWorld";

// --- ADR-139: contestations -------------------------------------------------
//
// The released exam is contested: the student persona's copy holds one open
// contestation, one accepted with a reply, one refused, and a fourth question
// still open to one; two classmates contested the persona's open question too
// (one open, one refused), so its grading screen shows both kinds. The window
// closes in five days.

export function seedContestations(e: MockGradingWorld) {
  const REASONS = [
    "J'ai donné la bonne valeur, seulement avec une autre notation.\nLe corrigé accepte 0x1F, j'ai écrit 31.",
    "La consigne ne précisait pas l'unité attendue.",
    "Mon raisonnement est juste, seule l'étape finale contient une faute de frappe.",
    "Je pense que ma réponse couvre les deux cas demandés.",
  ];
  e.evaluation.contestationClosesAt = iso(5 * D);
  const below = (attemptId: string) =>
    e.items.filter((item) => {
      const g = standingGrading(e, attemptId, item.id);
      return item.counting !== "neutralized" && g?.state === "validated" && g.points < item.points;
    });
  const mine = below(STUDENT_PAST_ATTEMPT);
  let n = 0;
  const file = (attemptId: string, itemId: string, state: MockContestation["state"], reply: string | null) => {
    n += 1;
    e.contestations.set(cellKey(attemptId, itemId), {
      id: `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`,
      attemptId,
      itemId,
      state,
      reason: REASONS[(n - 1) % REASONS.length]!,
      filedAt: iso(-2 * D + n * H),
      reply,
      resolvedAt: state === "open" ? null : iso(-D + n * H),
    });
  };
  const [open, accepted, refused] = mine;
  if (open) file(STUDENT_PAST_ATTEMPT, open.id, "open", null);
  if (accepted) file(STUDENT_PAST_ATTEMPT, accepted.id, "accepted", "Vous avez raison, la notation hexadécimale est correcte. Les points sont corrigés.");
  if (refused) file(STUDENT_PAST_ATTEMPT, refused.id, "refused", "La réponse attendue est le nombre de bits, pas d'octets.\nRelisez l'énoncé.");
  if (!open) return;
  const others = e.attempts.filter((a) => !a.staff && a.id !== STUDENT_PAST_ATTEMPT && below(a.id).some((i) => i.id === open.id));
  if (others[0]) file(others[0].id, open.id, "open", null);
  if (others[1]) file(others[1].id, open.id, "refused", "Le corrigé demande les deux conditions.");
  if (others[2]) file(others[2].id, open.id, "open", null);
  seedProposals(e, open.id, [STUDENT_PAST_ATTEMPT, others[0]?.id, others[2]?.id]);
}

/**
 * ADR-139 §14: what an AI assistant proposed on the open contestations of
 * the released exam — an acceptance with new points (the persona's), a
 * refusal with its reply, one the grading moved under since (stale), and,
 * on the categorize question, an answer accepted for everyone that would
 * change two other students.
 */
function seedProposals(e: MockGradingWorld, itemId: string, [mine, other, moved]: (string | undefined)[]) {
  const at = (attemptId: string | undefined, id: string) => (attemptId ? e.contestations.get(cellKey(attemptId, id)) : undefined);
  const propose = (c: MockContestation | undefined, p: Omit<MockProposal, "proposedAt" | "gradingId" | "rationale" | "accepted" | "affected"> & Partial<MockProposal>, hours: number) => {
    if (!c) return;
    c.proposal = {
      rationale: null,
      accepted: null,
      affected: null,
      gradingId: standingGrading(e, c.attemptId, c.itemId)?.id ?? null,
      proposedAt: iso(-hours * H),
      ...p,
    };
  };
  const max = e.items.find((i) => i.id === itemId)?.points ?? 3;
  propose(at(mine, itemId), { verdict: "accepted", reply: "La boucle traite bien le cas n = 0, la sortie est juste.\nLe point retiré pour ce cas est rendu.", points: max }, 5);
  propose(at(other, itemId), { verdict: "refused", reply: "Aucun code n'a été rendu pour cette question.\nLa note reste à 0.", points: null }, 4);
  propose(at(moved, itemId), { verdict: "accepted", reply: "L'erreur d'arrondi vient de l'énoncé.", points: max, gradingId: "a-grading-replaced-since" }, 30);
  // The categorize question: a classmate contests the sort of `string`, the proposal accepts it for everyone.
  const sort = e.items.find((i) => i.type === "categorize");
  const student = e.attempts.find((a) => !a.staff && a.id !== STUDENT_PAST_ATTEMPT && a.id !== other && a.id !== moved && standingGrading(e, a.id, sort?.id ?? "") !== null);
  if (!sort || !student) return;
  const n = e.contestations.size + 1;
  const c: MockContestation = {
    id: `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`,
    attemptId: student.id,
    itemId: sort.id,
    state: "open",
    reason: "En C, une chaîne est un tableau de char, manipulé par un pointeur.\nClasser string parmi les pointeurs devrait compter juste.",
    filedAt: iso(-D),
    reply: null,
    resolvedAt: null,
  };
  e.contestations.set(cellKey(student.id, sort.id), c);
  propose(
    c,
    {
      verdict: "accepted",
      reply: "Vous avez raison : en C, une chaîne se manipule par un pointeur sur char. Ce classement compte désormais juste.",
      points: null,
      accepted: { part: "m5p2l6ak", answer: "r5j8g1h4", scope: "everyone", label: "string → Pointeur" },
      affected: 2,
    },
    2,
  );
}

/** The window's closing instant as the server reads it: released only. */
export const contestationWindowOf = (e: MockGradingWorld) =>
  e.evaluation.releasedAt === null || e.evaluation.mode !== "exam" ? null : e.evaluation.contestationClosesAt;

/** The facts the domain's rule reads (`ContestedUnit`) for one cell, from its validated grading in force, as the server's. */
function unitOf(e: MockGradingWorld, attemptId: string, itemId: string) {
  const item = e.items.find((i) => i.id === itemId);
  const g = standingGrading(e, attemptId, itemId);
  return contestedUnit({
    shown: true,
    counted: true,
    counting: item?.counting !== "neutralized",
    grading: g?.state === "validated" ? g : null,
  });
}

export function contestableNow(e: MockGradingWorld, attemptId: string, itemId: string): boolean {
  if (e.contestations.has(cellKey(attemptId, itemId))) return false;
  const closesAt = contestationWindowOf(e);
  const window = { released: e.evaluation.releasedAt !== null, closesAt: closesAt === null ? null : new Date(closesAt) };
  return contestationWindowOpen(window, new Date()) && unitRefusal(unitOf(e, attemptId, itemId)) === null;
}

export const studentContestationOf = (c: MockContestation | undefined) =>
  c ? { state: c.state, reason: c.reason, filedAt: c.filedAt, reply: c.reply, resolvedAt: c.resolvedAt } : null;

/** A proposal as the staff read it: stale once the grading in force is no longer the one it read (ADR-139 §14). */
function proposalView(e: MockGradingWorld, c: MockContestation): ContestationProposalView | null {
  if (!c.proposal || c.state !== "open") return null;
  const { gradingId, ...view } = c.proposal;
  return { ...view, stale: gradingId !== (standingGrading(e, c.attemptId, c.itemId)?.id ?? null) };
}

export const staffContestationOf = (e: MockGradingWorld, c: MockContestation | undefined) =>
  c ? { ...studentContestationOf(c)!, id: c.id, counted: true, proposal: proposalView(e, c) } : null;

/** The open contestations of the class (a teacher's walk left out) that `which` keeps. */
export function openContestations(e: MockGradingWorld, which: (c: MockContestation) => boolean): number {
  const staff = new Set(e.attempts.filter((a) => a.staff).map((a) => a.id));
  return [...e.contestations.values()].filter((c) => c.state === "open" && !staff.has(c.attemptId) && which(c)).length;
}

/** The one answer, as the resolve path writes it: every answer clears the proposal (ADR-139 §14). */
function answerContestation(e: MockGradingWorld, c: MockContestation, verdict: "accepted" | "refused", reply: string, grading: MockGrading | null) {
  c.state = verdict;
  c.reply = reply === "" ? null : reply;
  c.resolvedAt = iso(0);
  c.proposal = null;
  return {
    contestation: staffContestationOf(e, c),
    grading,
    modifiedAfterRelease: grading !== null && e.evaluation.releasedAt !== null,
  };
}

/** The contestation `id` and its world, or the 404 of a missing one. */
function contestationOr404(id: string): { e: MockGradingWorld; c: MockContestation } {
  for (const e of gradingWorlds) {
    const c = [...e.contestations.values()].find((x) => x.id === id);
    if (c) return { e, c };
  }
  throw new MockError(404, "Contestation not found");
}

export function registerContestationRoutes() {
  on("POST", "/app/api/attempts/:id/items/:itemId/contestation", (m, body) => {
    const { e, attempt } = attemptWorldOr404(String(m.groups!.id));
    const itemId = String(m.groups!.itemId);
    if (!e.items.some((i) => i.id === itemId)) throw new MockError(404, "Item not found");
    const key = cellKey(attempt.id, itemId);
    if (e.contestations.has(key)) throw refuse(409, "contestation_exists", "already contested");
    const closesAt = contestationWindowOf(e);
    if (closesAt === null || new Date(closesAt).getTime() <= Date.now()) {
      throw refuse(409, "contestation_closed", "the window is closed");
    }
    const reason = unitRefusal(unitOf(e, attempt.id, itemId));
    if (reason !== null) throw refuse(409, "not_contestable", "not contestable", { reason });
    const c: MockContestation = {
      id: `cccccccc-0000-4000-9000-${String(e.contestations.size + 1).padStart(12, "0")}`,
      attemptId: attempt.id,
      itemId,
      state: "open",
      reason: String(body.reason ?? "").trim(),
      filedAt: iso(0),
      reply: null,
      resolvedAt: null,
    };
    e.contestations.set(key, c);
    return studentContestationOf(c);
  });

  on("POST", "/app/api/contestations/:id/resolve", (m, body) => {
    for (const e of gradingWorlds) {
      const c = [...e.contestations.values()].find((x) => x.id === m.groups!.id);
      if (!c) continue;
      if (c.state !== "open") throw refuse(409, "not_open", "already answered");
      const reply = String(body.reply ?? "").trim();
      const withPoints = body.points !== undefined || body.criteria !== undefined;
      // The contract's rule (`answerExplained`): the server answers it as a 400.
      if ((body.verdict === "refused" || withPoints) && reply === "") throw refuse(400, "validation", "a reply is required");
      let grading: MockGrading | null = null;
      if (withPoints) {
        const g = standingGrading(e, c.attemptId, c.itemId);
        if (!g) throw new MockError(404, "Grading not found");
        grading = overrideCell(e, g, { ...body, comment: reply });
      }
      return answerContestation(e, c, body.verdict === "accepted" ? "accepted" : "refused", reply, grading);
    }
    throw new MockError(404, "Contestation not found");
  });

  /**
   * The owner's confirmation of the proposal the screen showed (`proposedAt`,
   * ADR-139 §14): refused `404 no_proposal` without one, `409 not_open` once
   * answered, `409 proposal_stale` when it is another proposal or the grading
   * moved since; else the resolve path with its values — an accepted answer
   * first (ADR-128's act), then the answer.
   */
  on("POST", "/app/api/contestations/:id/proposal/confirm", (m, body) => {
    const { e, c } = contestationOr404(m.groups!.id!);
    if (c.state !== "open") throw refuse(409, "not_open", "already answered");
    const view = proposalView(e, c);
    if (!view || !c.proposal) throw refuse(404, "no_proposal", "no proposal stands");
    if (view.stale || body.proposedAt !== view.proposedAt) throw refuse(409, "proposal_stale", "the proposal or the grading changed");
    const p = c.proposal;
    if (p.accepted) {
      const rules = e.acceptances.get(c.itemId) ?? [];
      const rule: AcceptanceRule = { part: p.accepted.part, answer: p.accepted.answer, attemptId: p.accepted.scope === "student" ? c.attemptId : null };
      e.acceptances.set(c.itemId, [...rules, rule]);
    }
    let grading: MockGrading | null = null;
    if (p.points !== null) {
      const g = standingGrading(e, c.attemptId, c.itemId);
      if (!g) throw new MockError(404, "Grading not found");
      grading = overrideCell(e, g, { points: p.points, comment: p.reply });
    }
    return answerContestation(e, c, p.verdict, p.reply, grading);
  });

  /** A discard, by any member of the staff: `404 no_proposal` where none stands. */
  on("DELETE", "/app/api/contestations/:id/proposal", (m) => {
    const { c } = contestationOr404(m.groups!.id!);
    if (!c.proposal || c.state !== "open") throw refuse(404, "no_proposal", "no proposal stands");
    c.proposal = null;
    return undefined;
  });

  on("PUT", "/app/api/evaluations/:id/contestation-window", (m, body) => {
    const e = gradingWorldOr404(m.groups!.id!);
    if (e.evaluation.releasedAt === null || e.evaluation.mode !== "exam") {
      throw refuse(409, "window_unavailable", "no window on this evaluation");
    }
    if (body.action === "close") {
      e.evaluation.contestationClosesAt = iso(0);
    } else {
      const until = new Date(String(body.closesAt));
      const reason = windowExtendRefusal(until, new Date());
      if (reason !== null) throw refuse(422, "window_instant", "refused instant", { reason });
      e.evaluation.contestationClosesAt = until.toISOString();
    }
    return { closesAt: e.evaluation.contestationClosesAt };
  });
}
