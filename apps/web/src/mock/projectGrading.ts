/** Repository scores, criteria snapshots and grading (ADR-106, ADR-135). */
import {
  CriteriaIncomplete,
  CriterionGradeWrite,
  ProjectRegradeRequest,
  snapshotSettings,
  type CriterionCiLog,
  type ProjectCommit,
  type ProjectCommitGraph,
  type ProjectCriteriaView,
  type ProjectCriterion,
  type ProjectGradingRepo,
  type ProjectGradingView,
  type ProjectRegradeAccepted,
  type ProjectRepoReview,
  type ProjectRepoView,
  type ProjectValidated,
} from "@quiz/contracts";
import {
  adjustGrade,
  awardedRange,
  classifyCriterion,
  criteriaScore,
  criteriaTable,
  criteriaTotals,
  currentCriterionRows,
  projectScoreGrade,
  repoValidation,
  resolveFinalScore,
  reviewState,
  type CriterionGradeLike,
  type ReleasedGrade,
} from "@quiz/domain";

import { D, flags, H, iso, MockError, MockPayload, now, on, refuse } from "./runtime";
import { isLive, sha, type MockProject, type MockRepo } from "./projectModel";

/** A slot's score, from the run it names. */
export function slot(repo: MockRepo, id: string | null) {
  const r = id ? repo.runs.find((x) => x.id === id) : undefined;
  return r ? { runId: r.id, points: r.points, max: r.max } : null;
}

const runOf = (repo: MockRepo, id: string | null) => (id ? (repo.runs.find((x) => x.id === id) ?? null) : null);

/** The slots a final score is resolved from: the review's, the frozen, the current run. */
const slotRuns = (repo: MockRepo) => ({
  reviewScore: runOf(repo, repo.reviewRunId),
  frozenScore: runOf(repo, repo.frozenRunId),
  score: runOf(repo, repo.currentRunId),
});

/** The final score as the server resolves it: the teacher's (with its own maximum), else the review's, else the frozen (or current) one. */
export function finalOf(repo: MockRepo) {
  return resolveFinalScore({
    teacherPoints: repo.teacher?.points ?? null,
    teacherMax: repo.teacher?.max ?? null,
    criteriaScore: criteriaScoreOf(repo),
    ...slotRuns(repo),
  });
}

/** The maximum a teacher's score is held to (`teacherRunMax` of the API): the scored run's, none when it is to verify. */
export function runMaxOf(repo: MockRepo): number | null {
  const scored = resolveFinalScore({ criteriaScore: criteriaScoreOf(repo), ...slotRuns(repo) });
  return scored && !scored.toVerify ? scored.max : null;
}

/** The final review's state (`reviewState` of `@quiz/domain`), from the repository and its ledger row. */
export function reviewOf(p: MockProject, r: MockRepo): ProjectRepoReview {
  const state = reviewState({
    gradingMode: p.summary.gradingMode,
    frozenAt: r.frozenAt ? new Date(r.frozenAt) : null,
    frozenGradeRunId: r.frozenRunId,
    reviewGradeRunId: r.reviewRunId,
    archivedAt: r.archived ? new Date(r.frozenAt ?? now) : null,
    protectionSuspendedAt: r.protectionSuspended ? new Date(now - H) : null,
    dispatch: r.dispatch
      ? { sha: r.dispatch.sha, dispatchedAt: r.dispatch.dispatchedAt ? new Date(r.dispatch.dispatchedAt) : null }
      : null,
  });
  return { ...state, askedAt: state.askedAt?.toISOString() ?? null };
}

/**
 * A repository's grade as the server gives it (`repoScores`, ADR-135): the
 * final score's grade by the project's scale, through the adjustment; the
 * adjustment's view; what a release would write of them.
 */
export function gradeOf(p: MockProject, r: MockRepo) {
  const final = finalOf(r);
  const base = final ? (projectScoreGrade(p.summary, final.source, final.points, final.max)?.grade ?? null) : null;
  const adjusted = adjustGrade(base, r.adjustment);
  const adjustment: ProjectRepoView["scores"]["adjustment"] = r.adjustment && {
    kind: r.adjustment.kind,
    value: r.adjustment.value,
    comment: r.adjustment.comment,
    by: r.adjustment.by,
    at: r.adjustment.at,
    base: adjusted?.base ?? null,
    moved: adjusted?.moved ?? null,
  };
  const grade = adjusted?.grade ?? null;
  const releasable: ReleasedGrade = {
    grade,
    adjustmentComment: grade !== null && r.adjustment ? r.adjustment.comment : null,
    points: final?.points ?? null,
    max: final?.max ?? null,
  };
  return { final: final && { ...final, grade: adjusted && { grade: adjusted.grade } }, adjustment, releasable };
}

// ---------------------------------------------------------------- grading by criteria (ADR-106 §2)

/**
 * Labo 00's criteria, shortened: what a switch or a reload reads in the mock.
 * `code` nests two sections beside a leaf of its own, so the matrix of the
 * Grading tab has a tree to fold (ADR-106 §2); 20 points, a penalty and a bonus.
 */
export const SAMPLE_LEAVES: Omit<ProjectCriterion, "kind">[] = [
  { id: "rendu.all-tests-passed", sectionPath: ["rendu"], description: "Les tests automatiques passent", maxPoints: 8, prompt: "…" },
  { id: "code.structure.modules", sectionPath: ["code", "structure"], description: "Le programme est découpé en modules cohérents", maxPoints: 2, prompt: "…" },
  { id: "code.structure.entetes", sectionPath: ["code", "structure"], description: "Chaque module a un en-tête minimal et protégé", maxPoints: 1, prompt: "…" },
  { id: "code.style.nommage", sectionPath: ["code", "style"], description: "Les identificateurs sont explicites et cohérents", maxPoints: 1, prompt: "…" },
  { id: "code.style.format", sectionPath: ["code", "style"], description: "Le code est formaté de façon uniforme", maxPoints: 1, prompt: "…" },
  { id: "code.memoire", sectionPath: ["code"], description: "Toute mémoire allouée est libérée", maxPoints: 1, prompt: "…" },
  { id: "rapport.reponses", sectionPath: ["rapport"], description: "Le rapport répond aux neuf points de l'énoncé", maxPoints: 3, prompt: "…" },
  { id: "rapport.presentation", sectionPath: ["rapport"], description: "Le rapport est bien présenté", maxPoints: 1, prompt: "…", milestone: "mid" },
  { id: "rapport.redaction", sectionPath: ["rapport"], description: "La rédaction est soignée", maxPoints: 1, prompt: "…" },
  { id: "rapport.cle-privee", sectionPath: ["rapport"], description: "Aucune clé SSH privée dans le dépôt", maxPoints: -3, prompt: "…" },
  { id: "git.commits", sectionPath: ["git"], description: "L'historique Git est propre, l'identité configurée", maxPoints: 1 },
  { id: "bonus.proactivite", sectionPath: ["bonus"], description: "Au-delà du minimum demandé", maxPoints: 0, bonusPoints: 1, prompt: "…" },
];

/** The snapshots, by project. */
const CRITERIA = new Map<string, Omit<NonNullable<ProjectCriteriaView["snapshot"]>, "leaves" | "max" | "bonusMax">>();

function sampleSnapshot(loadedAt: string) {
  const sections = ["rendu", "code", "code.structure", "code.style", "rapport", "git", "bonus"].map((id) => ({ id, path: id.split("."), description: null }));
  return { schemaVersion: 2 as const, fileSha: "3f1c2a9", sourceSha: "9b4e7d21c0a5", loadedAt, grading: { context: null, sources: [] }, sections };
}

function criteriaViewOf(p: MockProject): ProjectCriteriaView {
  const snap = CRITERIA.get(p.summary.id);
  if (!snap) return { snapshot: null };
  // The sample is a schema-2 snapshot: the project's settings classify it.
  const settings = snapshotSettings(p.summary, 2);
  return {
    snapshot: {
      ...snap,
      ...criteriaTotals(SAMPLE_LEAVES, {}),
      leaves: SAMPLE_LEAVES.map((leaf) => ({ ...leaf, kind: classifyCriterion(leaf, settings) })),
    },
  };
}

/** `?criteriafail=1`: the source holds no `criteria.yml`. */
const criteriaMissing = () =>
  refuse(409, "criteria_invalid", "criteria.yml is missing or invalid", { errors: [{ path: "criteria.yml", code: "missing_file" }] });

export function loadCriteria(p: MockProject, offsetMs: number): void {
  if (flags.criteriafail) throw criteriaMissing();
  CRITERIA.set(p.summary.id, sampleSnapshot(iso(offsetMs)));
}

// ---------------------------------------------------------------- the grading screen (ADR-106 §7, §8)

/** A row of `project_criterion_grades`, as the mock keeps it. */
type MockCriterionRow = CriterionGradeLike & { max: number };

/** The rows of each repository graded by criteria, superseded ones included; absent for any other repository. */
const CRITERION_ROWS = new Map<string, MockCriterionRow[]>();

export function currentRowsOf(r: MockRepo) {
  return currentCriterionRows(CRITERION_ROWS.get(r.id) ?? []);
}

/** The last evidence of each repository graded by criteria. */
const EVIDENCE = new Map<string, NonNullable<ProjectGradingRepo["evidence"]>>();

/** The machine correction in progress of a repository (#1145): `?regrading=1`'s seed, held for good. */
const IN_FLIGHT = new Map<string, NonNullable<ProjectGradingRepo["inFlight"]>>();
const inFlightOf = (r: MockRepo): ProjectGradingRepo["inFlight"] => IN_FLIGHT.get(r.id) ?? null;

/** In progress with something to validate: what Validate refuses and *Validate the rest* leaves out (#1145). */
const busy = (p: MockProject, r: MockRepo) => inFlightOf(r) !== null && !gradingRepoOf(p, r).validation.validated;
const SNAPSHOT = { leaves: SAMPLE_LEAVES };

const RATIONALES: Record<string, string[]> = {
  "rapport.reponses": [
    "Les neuf points sont traités ; la réponse au point 6 reste vague sur la portée des variables.",
    "Les réponses 3 et 7 manquent. Le rapport cite <script>alert(1)</script> tel quel.",
    "Sept points sur neuf : la compilation séparée et le rôle du Makefile ne sont pas expliqués.",
  ],
  "rapport.presentation": ["Titres, listes et code mis en forme proprement.", "Pas de titre, le code n'est pas en bloc."],
  "rapport.redaction": ["Rédaction claire, sans faute notable.", "Plusieurs phrases inachevées."],
  "rapport.cle-privee": ["Aucune clé privée trouvée dans le dépôt.", "Une clé id_ed25519 est présente à la racine du dépôt."],
  "bonus.proactivite": ["Rien au-delà de l'énoncé.", "Des tests supplémentaires dans tests/extra."],
};

/**
 * `?pjcriteria=1`: what the passes left on every frozen repository of a
 * project graded by criteria — the tests' row, the model's proposals with
 * their rationale (one quoting a script, shown as text), a failed pass
 * (`llm_budget`) on one; every third repository already validated, the
 * teacher-only `git.commits` written by the teacher there and nowhere else;
 * the tests' row of every other repository locked by a milestone (§5).
 */
export function seedCriteria(p: MockProject): void {
  CRITERIA.set(p.summary.id, sampleSnapshot(p.summary.deadlineAt));
  p.repos.forEach((r, i) => {
    if (r.frozenAt === null || !isLive(p, r)) return;
    const at = new Date(Date.parse(r.frozenAt) + 20 * 60_000);
    // Released, every repository was validated first (the release's gate).
    const validated = i % 3 === 0 || p.releasedAt !== null;
    const failed = i === 4 && p.releasedAt === null;
    const rows: MockCriterionRow[] = [];
    const add = (criterionId: string, points: number, source: MockCriterionRow["source"], rationale: string | null = null) => {
      const leaf = SAMPLE_LEAVES.find((l) => l.id === criterionId)!;
      rows.push({ criterionId, points, max: leaf.maxPoints, source, state: validated ? "validated" : "proposed", rationale, reason: null, createdAt: at, lockedAt: null });
    };
    const tests = [8, 6, 4, 7, 8, 5][i % 6]!;
    add("rendu.all-tests-passed", tests, "auto");
    if (i % 2 === 0) rows.at(-1)!.lockedAt = at;
    const pick = (id: string, k: number) => RATIONALES[id]![k % RATIONALES[id]!.length]!;
    if (failed) {
      for (const id of SAMPLE_LEAVES.filter((l) => l.prompt !== undefined && l.id !== "rendu.all-tests-passed").map((l) => l.id)) {
        rows.push({ criterionId: id, points: 0, max: SAMPLE_LEAVES.find((l) => l.id === id)!.maxPoints, source: "llm", state: "proposed", rationale: null, reason: "llm_budget", createdAt: at, lockedAt: null });
      }
    } else {
      add("code.structure.modules", [2, 1.5, 1, 2, 0.5][i % 5]!, "llm");
      add("code.structure.entetes", i % 3 === 2 ? 0 : 1, "llm");
      add("code.style.nommage", [1, 0.5, 1, 0][i % 4]!, "llm");
      add("code.style.format", i % 5 === 3 ? 0.5 : 1, "llm");
      add("code.memoire", [1, 0, 0.5][i % 3]!, "llm");
      add("rapport.reponses", [3, 1.5, 2.5, 1][i % 4]!, "llm", pick("rapport.reponses", i));
      add("rapport.presentation", i % 2 === 0 ? 1 : 0.5, "llm", pick("rapport.presentation", i));
      add("rapport.redaction", i % 2 === 0 ? 1 : 0.5, "llm", pick("rapport.redaction", i));
      add("rapport.cle-privee", i % 7 === 5 ? -3 : 0, "llm", pick("rapport.cle-privee", i % 7 === 5 ? 1 : 0));
      add("bonus.proactivite", i % 4 === 1 ? 1 : 0, "llm", pick("bonus.proactivite", i % 4 === 1 ? 1 : 0));
    }
    if (validated) add("git.commits", 1, "manual", "Identité configurée, messages clairs.");
    CRITERION_ROWS.set(r.id, rows);
    // `?regrading=1` (#1145): a Regrade under way, the CI of the second repository still out, the AI of the third.
    if (flags.regrading && p.releasedAt === null && (i === 1 || i === 2)) IN_FLIGHT.set(r.id, i === 1 ? "ci" : "review");
    // ADR-135: one validated repository adjusted by a delta after a talk, another pinned over a base that moved since.
    const adjustedAt = new Date(at.getTime() + D).toISOString();
    if (i === 0) {
      r.adjustment = {
        kind: "relative",
        value: -0.4,
        baseAtWrite: null,
        comment: "Défense orale : la libération de la liste chaînée n'est pas expliquée.",
        by: "Prof Démo",
        at: adjustedAt,
      };
    }
    if (i === 3) {
      r.adjustment = { kind: "absolute", value: 4.5, baseAtWrite: 4.1, comment: "Rendu tardif excusé, certificat médical.", by: "Prof Démo", at: adjustedAt };
    }
    EVIDENCE.set(r.id, {
      status: "ok",
      reason: null,
      targetSha: r.lastCommit?.sha ?? sha(i),
      distributionSha: sha(500),
      casesPassed: Math.round((tests * 12) / 8),
      casesTotal: 12,
      build: { exitCode: 0, timedOut: false },
      test: { exitCode: tests === 8 ? 0 : 1, timedOut: false },
      createdAt: at.toISOString(),
    });
  });
}

/** The `criteria` source of a repository (`criteriaScore`): null until it is validated, and off the mode. */
function criteriaScoreOf(r: MockRepo): { points: number; max: number } | null {
  const rows = CRITERION_ROWS.get(r.id);
  return rows ? criteriaScore(SNAPSHOT, rows) : null;
}

/** The live repositories of a project graded by criteria that are not validated: what the release waits for. */
export function unvalidatedOf(p: MockProject): string[] {
  if (p.summary.gradingMode !== "criteria") return [];
  return p.repos.filter((r) => isLive(p, r) && !repoValidation(SNAPSHOT, CRITERION_ROWS.get(r.id) ?? []).validated).map((r) => r.id);
}

/** The criterion the mock's CI checks. */
export const CI_CRITERION = "rendu.all-tests-passed";

/** A test runner's tail as the CI's log keeps it: `passed` of `total` cases, the failures named; a script quoted, shown as text. */
function ciLog(passed: number, total: number): string {
  const cases = ["parse_empty_line", "parse_quoted", "split_words", "trim_spaces", "join_lines", "count_words", "upper_case", "reverse"];
  const lines = ["$ make test", "gcc -Wall -Wextra -std=c11 -o build/tests tests/*.c src/*.c", "./build/tests"];
  cases.slice(0, total).forEach((name, i) => {
    lines.push(`[ RUN      ] ${name}`);
    lines.push(i < passed ? `[       OK ] ${name}` : `[  FAILED  ] ${name}: expected "<script>a b</script>", got "a"`);
  });
  lines.push(`${passed}/${total} tests passed`);
  return lines.join("\n");
}

/**
 * `GET …/repos/:rid/commits` (ADR-119 §8): a history with a merge — the
 * handed-out commit, the student's work on the default branch and on a
 * branch merged back, a commit whose declared author is no member (neutral),
 * the App's deadline commit — every repository the same shape.
 */
function commitGraphOf(r: MockRepo): ProjectCommitGraph {
  const accepted = Date.parse(r.acceptedAt);
  const hours = (h: number) => new Date(accepted + h * H).toISOString();
  const name = `${r.student.prenom} ${r.student.nom}`;
  const commit = (n: number, parents: number[], message: string, authorName: string, h: number, extra: Partial<ProjectCommit> = {}): ProjectCommit => ({
    sha: sha(900 + n),
    parents: parents.map((p) => sha(900 + p)),
    message,
    authorName,
    authoredAt: hours(h),
    member: authorName === name ? 0 : null,
    receivedAt: hours(h + 0.05),
    mark: null,
    ...extra,
  });
  return {
    status: "ok",
    branches: [{ name: "main", head: sha(908) }],
    members: [{ name, login: r.student.githubLogin ?? null }],
    commits: [
      commit(8, [7], "Deadline", "quiz-app[bot]", 170, { mark: "app" }),
      commit(7, [6], "Answer the report's questions 3 to 9", name, 160),
      commit(6, [4, 5], "Merge branch 'parser'", name, 140),
      commit(5, [3], "Handle quoted words in the parser\n\nA quoted word keeps its spaces.", name, 120),
      commit(4, [2], "Fix the Makefile's test target", "Léa Martin", 100),
      commit(3, [2], "Split the line into words", name, 60),
      commit(2, [1], "Read a line from stdin", name, 30),
      commit(1, [], "Initial commit", "HEIG-VD", -48, { mark: "handout", receivedAt: hours(0) }),
    ],
    truncated: false,
    stale: false,
  };
}

export function gradingRepoOf(p: MockProject, r: MockRepo): ProjectGradingRepo {
  const rows = CRITERION_ROWS.get(r.id) ?? [];
  return {
    id: r.id,
    label: `${r.student.nom} ${r.student.prenom}`,
    group: false,
    frozen: r.frozenAt !== null,
    validation: repoValidation(SNAPSHOT, rows),
    table: criteriaTable(SNAPSHOT, rows, { audience: "staff", frozen: r.frozenAt !== null, released: p.releasedAt !== null }).map((row) =>
      // The tests' row was set by a CI pass with a log (ADR-119 §8), read by `…/ci-log`.
      row.criterionId === CI_CRITERION && row.source === "auto" && row.points !== null ? { ...row, ciLog: true as const } : row,
    ),
    evidence: EVIDENCE.get(r.id) ?? null,
    total: criteriaScore(SNAPSHOT, rows),
    grade: gradeOf(p, r).final?.grade?.grade ?? null,
    adjustment: gradeOf(p, r).adjustment,
    pass: passOf(p, r),
    inFlight: inFlightOf(r),
  };
}

/**
 * The latest CI pass's trace (ADR-132 §5, §6): every frozen repository's
 * graded commit took the distribution's tests and `criteria.yml`, a second
 * one's also its README; the failed repository's run gave no result for
 * its tests' row, which stayed.
 */
function passOf(p: MockProject, r: MockRepo): ProjectGradingRepo["pass"] {
  const i = p.repos.indexOf(r);
  if (r.frozenAt === null) return null;
  const paths = ["criteria.yml", "tests/test_parser.c", "tests/test_words.c", ...(i % 2 === 1 ? ["README.md"] : [])];
  return {
    replaced: { count: paths.length, paths },
    kept: i === 4 ? [{ criterionId: CI_CRITERION, reason: "ci_unavailable" }] : [],
  };
}

/** The course owner's act: an assistant (`?assistant=1`) is refused `403 owner_required`. */
export function ownerOnly(): void {
  if (flags.assistant) throw refuse(403, "owner_required", "Only an owner of this course may do that");
}

/** ADR-139 §13: on a released project every criterion write is the course owner's. */
export function ownerOnReleased(p: MockProject): void {
  if (p.releasedAt !== null) ownerOnly();
}

/** A repository of `p` frozen for good, or the refusal the server answers. */
function frozenRepoOr409(p: MockProject, rid: string): MockRepo {
  const r = p.repos.find((x) => x.id === rid);
  if (!r) throw new MockError(404, "Not found");
  if (r.frozenAt === null) throw refuse(409, "not_frozen", "The repository is not frozen for good");
  return r;
}

/** The writer's rule (`writeCriterionGrades`): a teacher's or a validated row supersedes whatever stands on its criterion. */
function writeRow(r: MockRepo, row: MockCriterionRow): void {
  const rows = CRITERION_ROWS.get(r.id) ?? [];
  let lockedAt: Date | null = null;
  for (const old of rows) {
    if (old.criterionId !== row.criterionId || old.state === "superseded") continue;
    old.state = "superseded";
    lockedAt = old.lockedAt ?? lockedAt;
  }
  // A row superseding a milestone's locked one keeps the lock (ADR-106 §5).
  rows.push({ ...row, lockedAt: row.lockedAt ?? lockedAt });
  CRITERION_ROWS.set(r.id, rows);
}

/** `409 criteria_incomplete` naming each repository and its criteria without a row; nothing is validated. */
function refuseIncomplete(p: MockProject, repos: MockRepo[]): void {
  const incomplete = repos
    .map((r) => ({ repoId: r.id, missing: gradingRepoOf(p, r).validation.missing }))
    .filter((x) => x.missing.length > 0);
  if (incomplete.length > 0) {
    throw new MockPayload(409, CriteriaIncomplete.parse({ error: "criteria_incomplete", message: "A criterion has no row", repos: incomplete }));
  }
}

/** Every current proposal of `r` as a validated row. */
function validateRepo(r: MockRepo): boolean {
  const current = currentRowsOf(r);
  const proposed = [...current.values()].filter((row) => row.state === "proposed");
  for (const row of proposed) writeRow(r, { ...row, state: "validated", createdAt: new Date() });
  return proposed.length > 0;
}

/** The teacher's criterion write (`gradeCriterion`): within its range, a `manual` row still proposed, its rationale kept when none is given. */
export function gradeCriterion(r: MockRepo, leaf: (typeof SAMPLE_LEAVES)[number], body: { points: number; rationale?: string | undefined }): void {
  const [min, max] = awardedRange(leaf);
  if (body.points < min || body.points > max) throw refuse(422, "points_out_of_range", "The points lie outside the criterion's range", { min, max });
  const before = currentRowsOf(r).get(leaf.id);
  writeRow(r, {
    criterionId: leaf.id,
    points: body.points,
    max: leaf.maxPoints,
    source: "manual",
    state: "proposed",
    rationale: body.rationale ?? before?.rationale ?? null,
    reason: null,
    createdAt: new Date(),
    lockedAt: null,
  });
}

/** A Regrade of a released project without its acknowledgement: `409 regrade_released` (ADR-132 §5). */
function refuseUnacknowledged(p: MockProject, raw: unknown): void {
  if (p.releasedAt !== null && !ProjectRegradeRequest.parse(raw ?? {}).releasedAcknowledged) {
    throw refuse(409, "regrade_released", "The project is released: confirm the regrade");
  }
}

export function registerProjectGrading(projectOr404: (id: string) => MockProject): void {
  on("GET", "/app/api/projects/:id/criteria", (m) => criteriaViewOf(projectOr404(m.groups!.id!)));

  on("POST", "/app/api/projects/:id/criteria/reload", (m) => {
    const p = projectOr404(m.groups!.id!);
    // ADR-139 §13: a released project's reload is the owner's.
    ownerOnReleased(p);
    loadCriteria(p, 0);
    return criteriaViewOf(p);
  });

  /** A project graded by criteria, or `409 not_criteria`. */
  function criteriaProjectOr409(id: string): MockProject {
    const p = projectOr404(id);
    if (p.summary.gradingMode !== "criteria" || !CRITERIA.has(p.summary.id)) throw refuse(409, "not_criteria", "The project is not graded by criteria");
    return p;
  }

  on("GET", "/app/api/projects/:id/grading", (m): ProjectGradingView => {
    const p = criteriaProjectOr409(m.groups!.id!);
    return {
      // The screen's CI logs are a schema-3 pass's (ADR-119 §8): its Regrade redoes the machine's correction (ADR-132 §5).
      project: { id: p.summary.id, classroomId: p.summary.classroomId, name: p.summary.name, deadlineAt: p.summary.deadlineAt, schemaVersion: 3, released: p.releasedAt !== null },
      repos: p.repos
        .filter((r) => isLive(p, r))
        .map((r) => gradingRepoOf(p, r))
        .sort((a, b) => a.label.localeCompare(b.label, "fr")),
    };
  });

  on("GET", "/app/api/projects/:id/repos/:rid/criteria/:criterionId/ci-log", (m): CriterionCiLog => {
    const p = criteriaProjectOr409(m.groups!.id!);
    const r = p.repos.find((x) => x.id === m.groups!.rid!);
    if (!r) throw new MockError(404, "Not found");
    const row = gradingRepoOf(p, r).table.find((x) => x.criterionId === decodeURIComponent(m.groups!.criterionId!));
    return { log: row?.ciLog && row.points !== null ? ciLog(row.points, row.max) : null };
  });

  on("GET", "/app/api/projects/:id/repos/:rid/commits", (m): ProjectCommitGraph => {
    const r = projectOr404(m.groups!.id!).repos.find((x) => x.id === m.groups!.rid!);
    if (!r) throw new MockError(404, "Not found");
    return r.deleted ? { status: "unavailable", reason: "no_repo" } : commitGraphOf(r);
  });

  on("PUT", "/app/api/projects/:id/repos/:rid/criteria/:criterionId", (m, raw): ProjectGradingRepo => {
    const p = criteriaProjectOr409(m.groups!.id!);
    const leaf = SAMPLE_LEAVES.find((l) => l.id === decodeURIComponent(m.groups!.criterionId!));
    if (!leaf) throw new MockError(404, "Not found");
    ownerOnReleased(p);
    const r = frozenRepoOr409(p, m.groups!.rid!);
    gradeCriterion(r, leaf, CriterionGradeWrite.parse(raw));
    return gradingRepoOf(p, r);
  });

  on("POST", "/app/api/projects/:id/repos/:rid/validate", (m): ProjectGradingRepo => {
    const p = criteriaProjectOr409(m.groups!.id!);
    ownerOnReleased(p);
    const r = frozenRepoOr409(p, m.groups!.rid!);
    if (busy(p, r)) throw refuse(409, "grading_in_progress", "The repository's grading is in progress");
    refuseIncomplete(p, [r]);
    validateRepo(r);
    return gradingRepoOf(p, r);
  });

  on("POST", "/app/api/projects/:id/validate", (m): ProjectValidated => {
    const p = criteriaProjectOr409(m.groups!.id!);
    ownerOnReleased(p);
    const frozen = p.repos.filter((r) => isLive(p, r) && r.frozenAt !== null);
    if (frozen.length === 0) throw refuse(409, "not_frozen", "No repository is frozen for good");
    // #1145: a repository with something to validate whose correction is in progress is left out, counted.
    const repos = frozen.filter((r) => !busy(p, r));
    refuseIncomplete(p, repos);
    return { validated: repos.filter(validateRepo).length, inProgress: frozen.length - repos.length };
  });

  on("POST", "/app/api/projects/:id/repos/:rid/regrade", (m, raw): ProjectRegradeAccepted => {
    const p = criteriaProjectOr409(m.groups!.id!);
    ownerOnReleased(p);
    frozenRepoOr409(p, m.groups!.rid!);
    refuseUnacknowledged(p, raw);
    return { repos: 1 };
  });

  on("POST", "/app/api/projects/:id/regrade", (m, raw): ProjectRegradeAccepted => {
    const p = criteriaProjectOr409(m.groups!.id!);
    ownerOnReleased(p);
    refuseUnacknowledged(p, raw);
    return { repos: p.repos.filter((r) => isLive(p, r) && r.frozenAt !== null).length };
  });
}
