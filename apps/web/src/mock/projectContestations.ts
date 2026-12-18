/** Project contestations, proposals and the release window (ADR-139 §13–14). */
import {
  ContestationWindowBody,
  ProjectContestationResolveBody,
  type ContestationAnalysisStarted,
  type ContestationProposalView,
  type ContestationWindow,
  type ProjectContestationResolution,
  type ProjectContestations,
  type ProjectGradingRepo,
  type ProjectStaffContestation,
} from "@quiz/contracts";
import { windowExtendRefusal } from "@quiz/domain";

import { D, H, iso, MockError, MockPayload, on, refuse } from "./runtime";
import { isLive, type MockProject } from "./projectModel";
import {
  currentRowsOf,
  finalOf,
  gradeCriterion,
  gradeOf,
  gradingRepoOf,
  ownerOnly,
  SAMPLE_LEAVES,
} from "./projectGrading";

/**
 * A criterion's contestation as the mock keeps it: the staff's reading less
 * what is read off the project at each request, and an AI assistant's
 * proposal (ADR-139 §14) with the criterion's row in force it read.
 */
type MockContestation = Omit<ProjectStaffContestation, "counted" | "inSnapshot" | "proposal" | "analysis"> & {
  proposal?: (Omit<ContestationProposalView, "stale"> & { rowAt: number | null }) | null;
  /** The platform's analysis (ADR-139 §14, amendment of 2026-12-11); none when absent. */
  analysis?: ProjectStaffContestation["analysis"];
};

/** How long the mock's analysis runs before its proposal stands. */
const ANALYSIS_MS = 4_000;

/** The criterion's row in force of a contestation, by its write's instant: what a proposal read. */
function rowAtOf(p: MockProject, c: Pick<MockContestation, "repoId" | "criterionId">): number | null {
  const r = p.repos.find((x) => x.id === c.repoId);
  return r ? (currentRowsOf(r).get(c.criterionId)?.createdAt.getTime() ?? null) : null;
}

/** The contestations of each project, by project id. */
const CONTESTATIONS = new Map<string, MockContestation[]>();

/** A criterion a reload took out of the snapshot after it was contested. */
const REMOVED_CRITERION = { id: "rapport.orthographe", description: "L'orthographe est soignée", maxPoints: 1 };

/**
 * Labo 02's contestations, its release five days ago and its window open two
 * more days: two open (a report's answers, the memory), an accepted one with
 * its reply, a refused penalty, and one on a criterion no longer in the
 * snapshot, which can only be refused.
 */
export function seedContestations(p: MockProject): void {
  p.contestationClosesAt = iso(2 * D);
  // Released at each repository's validated score.
  for (const r of p.repos) {
    const final = finalOf(r);
    r.released = { points: final?.points ?? null, max: final?.max ?? null };
    r.releasedGrade = final ? gradeOf(p, r).releasable : { grade: null, adjustmentComment: null, points: null, max: null };
  }
  const at = (hours: number) => iso(-5 * D + hours * H);
  const seeds: { i: number; criterionId: string; state: MockContestation["state"]; reason: string; reply: string | null; filed: number; resolved: number | null }[] = [
    {
      i: 1,
      criterionId: "rapport.reponses",
      state: "open",
      reason: "La question 6 est traitée à la page 3 du rapport, dans la section « Portée ».\nLa justification dit qu'elle est vague, mais elle cite les deux cas demandés.",
      reply: null,
      filed: 30,
      resolved: null,
    },
    { i: 2, criterionId: "code.memoire", state: "open", reason: "Le tampon de lire_ligne est libéré dans main, ligne 84.", reply: null, filed: 52, resolved: null },
    {
      i: 3,
      criterionId: "code.style.nommage",
      state: "accepted",
      reason: "Les noms courts (i, n) sont des indices de boucle, comme le demande la convention du cours.",
      reply: "Vous avez raison : la convention admet ces noms. Le point est rendu.",
      filed: 20,
      resolved: 44,
    },
    {
      i: 5,
      criterionId: "rapport.cle-privee",
      state: "refused",
      reason: "La clé a été supprimée dans un commit après l'échéance.",
      reply: "La clé était dans le commit corrigé, celui de l'échéance. La pénalité reste.",
      filed: 26,
      resolved: 50,
    },
    { i: 0, criterionId: REMOVED_CRITERION.id, state: "open", reason: "Le correcteur orthographique signale deux fautes, pas huit.", reply: null, filed: 60, resolved: null },
  ];
  const list: MockContestation[] = [];
  seeds.forEach((c, n) => {
    const r = p.repos[c.i];
    if (!r || r.frozenAt === null || !isLive(p, r)) return;
    const leaf = SAMPLE_LEAVES.find((l) => l.id === c.criterionId);
    const row = currentRowsOf(r).get(c.criterionId);
    list.push({
      id: `0190d3c4-0000-7000-8000-0000000cc${String(n + 1).padStart(3, "0")}`,
      repoId: r.id,
      criterionId: c.criterionId,
      criterionDescription: leaf?.description ?? REMOVED_CRITERION.description,
      pointsAtFiling: row?.points ?? 0.5,
      maxAtFiling: leaf?.maxPoints ?? REMOVED_CRITERION.maxPoints,
      bonusAtFiling: leaf?.bonusPoints ?? null,
      state: c.state,
      reason: c.reason,
      filedAt: at(c.filed),
      reply: c.reply,
      resolvedAt: c.resolved === null ? null : at(c.resolved),
    });
  });
  // ADR-139 §14: an AI assistant's proposals on the two open contestations of criteria still in the snapshot.
  const proposed = (criterionId: string, proposal: Omit<ContestationProposalView, "stale" | "proposedAt" | "accepted" | "affected">, hours: number) => {
    const c = list.find((x) => x.criterionId === criterionId && x.state === "open");
    if (c) c.proposal = { ...proposal, accepted: null, affected: null, proposedAt: iso(-hours * H), rowAt: rowAtOf(p, c) };
  };
  proposed(
    "rapport.reponses",
    {
      verdict: "accepted",
      reply: "La question 6 est bien traitée page 3, avec les deux cas demandés.\nLe critère passe à 2 points.",
      points: 2,
      rationale: "Les neuf points de l'énoncé ont une réponse. La question 6 cite les deux cas de portée demandés.",
    },
    3,
  );
  proposed(
    "code.memoire",
    {
      verdict: "refused",
      reply: "Le tampon est libéré dans main, mais pas sur le chemin d'erreur de lire_ligne.\nLa fuite reste, le point aussi.",
      points: null,
      rationale: null,
    },
    6,
  );
  // The platform's analysis (amendment of 2026-12-11): the criterion gone from the snapshot failed for the day's budget.
  const gone = list.find((x) => x.criterionId === REMOVED_CRITERION.id);
  if (gone) gone.analysis = { runningSince: null, failure: "llm_budget" };
  CONTESTATIONS.set(p.summary.id, list);
}

/** The staff's reading: whether its repository is live, its criterion still in the snapshot. */
function staffContestation(p: MockProject, c: MockContestation): ProjectStaffContestation {
  const r = p.repos.find((x) => x.id === c.repoId);
  const { proposal, analysis, ...rest } = c;
  return {
    ...rest,
    counted: r !== undefined && isLive(p, r),
    inSnapshot: SAMPLE_LEAVES.some((l) => l.id === c.criterionId),
    proposal: proposalOf(p, c),
    analysis: analysis ?? { runningSince: null, failure: null },
  };
}

/** The proposal as the staff read it: stale once the criterion's row in force moved (ADR-139 §14). */
function proposalOf(p: MockProject, c: MockContestation): ContestationProposalView | null {
  if (!c.proposal || c.state !== "open") return null;
  const { rowAt, ...view } = c.proposal;
  return { ...view, stale: rowAt !== rowAtOf(p, c) };
}

/** A released project graded by criteria: where a window applies and the owner's acts are offered. */
const windowApplies = (p: MockProject) => p.summary.gradingMode === "criteria" && p.releasedAt !== null;

export function registerProjectContestations(projectOr404: (id: string) => MockProject): void {
  on("GET", "/app/api/projects/:id/contestations", (m): ProjectContestations => {
    const p = projectOr404(m.groups!.id!);
    const list = (CONTESTATIONS.get(p.summary.id) ?? [])
      .map((c) => staffContestation(p, c))
      .sort((a, b) => Number(b.state === "open") - Number(a.state === "open") || b.filedAt.localeCompare(a.filedAt));
    const openByRepo: Record<string, number> = {};
    for (const c of list) if (c.state === "open" && c.counted) openByRepo[c.repoId] = (openByRepo[c.repoId] ?? 0) + 1;
    return {
      applies: windowApplies(p),
      analysis: p.summary.gradingMode === "criteria",
      closesAt: p.contestationClosesAt,
      openByRepo,
      contestations: list,
    };
  });

  /** The owner's one answer: once (`409 not_open`), never an acceptance of a criterion gone (`409 criterion_removed`); new points through the criterion write. */
  on("POST", "/app/api/projects/:id/contestations/:cid/resolve", (m, raw): ProjectContestationResolution => {
    const p = projectOr404(m.groups!.id!);
    const c = (CONTESTATIONS.get(p.summary.id) ?? []).find((x) => x.id === m.groups!.cid);
    if (!c) throw new MockError(404, "Not found");
    ownerOnly();
    const parsed = ProjectContestationResolveBody.safeParse(raw);
    if (!parsed.success) throw new MockPayload(400, { error: "validation", message: parsed.error.message });
    const body = parsed.data;
    if (c.state !== "open") throw refuse(409, "not_open", "The contestation already has its answer");
    const leaf = SAMPLE_LEAVES.find((l) => l.id === c.criterionId);
    if (body.verdict === "accepted" && !leaf) throw refuse(409, "criterion_removed", "The criterion left the snapshot: refuse it");
    const r = p.repos.find((x) => x.id === c.repoId);
    let repo: ProjectGradingRepo | null = null;
    if (body.points !== undefined && leaf && r) {
      gradeCriterion(r, leaf, { points: body.points, rationale: body.rationale });
      repo = gradingRepoOf(p, r);
    }
    Object.assign(c, { state: body.verdict, reply: body.reply === "" ? null : body.reply, resolvedAt: iso(0), proposal: null });
    return { contestation: staffContestation(p, c), repo };
  });

  /** A project's contestation, or the 404 of a missing one. */
  function projectContestationOr404(m: RegExpMatchArray): [MockProject, MockContestation] {
    const p = projectOr404(m.groups!.id!);
    const c = (CONTESTATIONS.get(p.summary.id) ?? []).find((x) => x.id === m.groups!.cid);
    if (!c) throw new MockError(404, "Not found");
    return [p, c];
  }

  /**
   * The owner's confirmation of the proposal the screen showed (`proposedAt`,
   * ADR-139 §14): `404 no_proposal`, `409 not_open`, `409 proposal_stale`
   * (another proposal, or the criterion's row moved), then the resolve path
   * with its values.
   */
  on("POST", "/app/api/projects/:id/contestations/:cid/proposal/confirm", (m, raw): ProjectContestationResolution => {
    const [p, c] = projectContestationOr404(m);
    ownerOnly();
    if (c.state !== "open") throw refuse(409, "not_open", "The contestation already has its answer");
    const view = proposalOf(p, c);
    if (!view || !c.proposal) throw refuse(404, "no_proposal", "No proposal stands");
    if (view.stale || raw.proposedAt !== view.proposedAt) throw refuse(409, "proposal_stale", "The proposal or the criterion's grading changed");
    const leaf = SAMPLE_LEAVES.find((l) => l.id === c.criterionId);
    if (view.verdict === "accepted" && !leaf) throw refuse(409, "criterion_removed", "The criterion left the snapshot: refuse it");
    const r = p.repos.find((x) => x.id === c.repoId);
    let repo: ProjectGradingRepo | null = null;
    if (view.points !== null && leaf && r) {
      gradeCriterion(r, leaf, { points: view.points, ...(view.rationale === null ? {} : { rationale: view.rationale }) });
      repo = gradingRepoOf(p, r);
    }
    Object.assign(c, { state: view.verdict, reply: view.reply === "" ? null : view.reply, resolvedAt: iso(0), proposal: null });
    return { contestation: staffContestation(p, c), repo };
  });

  /**
   * The platform's analysis (ADR-139 §14, amendment of 2026-12-11): `409
   * analysis_running` while one runs, `409 not_open` once answered; a few
   * seconds later, a proposal as the stub's — the criterion's best, or a
   * refusal when it holds it already.
   */
  on("POST", "/app/api/projects/:id/contestations/:cid/analysis", (m): ContestationAnalysisStarted => {
    const [p, c] = projectContestationOr404(m);
    if (c.state !== "open") throw refuse(409, "not_open", "The contestation already has its answer");
    if (c.analysis?.runningSince) throw refuse(409, "analysis_running", "An analysis is running");
    const analysis = { runningSince: iso(0), failure: null };
    c.analysis = analysis;
    setTimeout(() => {
      const leaf = SAMPLE_LEAVES.find((l) => l.id === c.criterionId);
      const best = leaf ? (leaf.bonusPoints ?? Math.max(0, leaf.maxPoints)) : null;
      const accept = best !== null && c.pointsAtFiling < best;
      c.proposal = {
        verdict: accept ? "accepted" : "refused",
        reply: accept
          ? "La fonction citée fait bien ce que le critère demande : le point est rendu."
          : "Le dépôt ne montre pas ce que la contestation affirme. Les points restent.",
        points: accept ? best : null,
        rationale: accept ? "La fonction citée dans la contestation couvre le critère." : null,
        accepted: null,
        affected: null,
        proposedAt: iso(0),
        rowAt: rowAtOf(p, c),
      };
      c.analysis = { runningSince: null, failure: null };
    }, ANALYSIS_MS);
    return { id: c.id, analysis };
  });

  /** A discard, by any member of the staff: `404 no_proposal` where none stands. */
  on("DELETE", "/app/api/projects/:id/contestations/:cid/proposal", (m) => {
    const [, c] = projectContestationOr404(m);
    if (!c.proposal || c.state !== "open") throw refuse(404, "no_proposal", "No proposal stands");
    c.proposal = null;
    return undefined;
  });

  /** The owner's two acts on the window: close it now, or move its end ahead (`422 window_instant`), on a released criteria project only. */
  on("PUT", "/app/api/projects/:id/contestation-window", (m, raw): ContestationWindow => {
    const p = projectOr404(m.groups!.id!);
    ownerOnly();
    if (!windowApplies(p)) throw refuse(409, "window_unavailable", "The project takes no contestations");
    const body = ContestationWindowBody.parse(raw);
    if (body.action === "close") p.contestationClosesAt = iso(0);
    else {
      const reason = windowExtendRefusal(new Date(body.closesAt), new Date());
      if (reason) throw refuse(422, "window_instant", "The instant is refused", { reason });
      p.contestationClosesAt = new Date(body.closesAt).toISOString();
    }
    return { closesAt: p.contestationClosesAt };
  });
}
