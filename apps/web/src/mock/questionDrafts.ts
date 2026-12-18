/** Question drafts, from the editor's initial config through validation and trial answers. */
import type { ConceptSuggestions, DraftInstances, GenerateTarget, ParametersDraft, ZodIssueLite } from "@quiz/contracts";
import type { AnyQuestionTypeServer } from "@quiz/core/server";
import { isVariableName, parseCloze } from "@quiz/domain";
import { circuitServer, logicServer } from "@quiz/qt-circuit/server";
import { CodeConfig, defaultCodePoints } from "@quiz/qt-code/client";
import { richServer } from "@quiz/qt-rich/server";
import { mathServer } from "@quiz/qt-math/server";
import { categorizeServer } from "@quiz/qt-categorize/server";
import { clozeServer } from "@quiz/qt-cloze/server";
import { brainstormServer } from "@quiz/qt-brainstorm/server";
import type { CategorizeConfig } from "@quiz/qt-categorize/client";
import { diagramServer } from "@quiz/qt-diagram/server";
import { blocksServer } from "@quiz/qt-blocks/server";
import { shortServer } from "@quiz/qt-short/server";
import { codeimageConfig } from "./codeimage";
import { conceptRefs, seedConceptIds } from "./concept";
import { codeConfig, mcqConfig, type MockQuestion } from "./questionFixtures";
import { studentView, solutionOf, studentSolutionOf, tryAnswer } from "./questionGrading";
import { flags, iso, MockPayload, MockValidation, on } from "./runtime";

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

// The pool owns the lookup and registers each group at its place in the route table.
export function registerDraftRoutes(questionOr404: (id: string) => MockQuestion): void {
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
}

export function registerPreviewRoutes(questionOr404: (id: string) => MockQuestion): void {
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
}
