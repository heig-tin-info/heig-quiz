import { z } from "zod";
import { ParametersDraft, QuestionCreate, QuestionPatchFields, SimilarQuestionSearch, type ConceptResolution, type ConceptResolveResponse, type DraftPreview, type FigureMissing, type TryResult } from "@quiz/contracts";
import { filterIds, type LabelResolution } from "@quiz/domain";
import { questionType } from "@quiz/registry/server";
import { SVG_MAX_BYTES } from "../pool/service.js";
import { imageIssues } from "./images.js";
import { checkConfig, describeQuestionType, keyReport, questionTypeSummaries } from "./questionTypes.js";
import { ApiError, WithImages, ToolRefusal, type Api, type Tool, tool, READ, WRITE, Id } from "./tool.js";

/** Why a figure came without its image, in words (`FigureMissing`). */
const FIGURE_MISSING: Record<FigureMissing, string> = {
  unavailable: "this server cannot draw images (no Typst)",
  busy: "the server is drawing too many images; retry shortly",
  failed: "the image could not be drawn",
};

/** Where a tool's figures are (`attached`), or why there are none. */
const figureNote = (attached: string | null, missing: FigureMissing | undefined): string =>
  attached ?? (missing === undefined ? "none" : `none: ${FIGURE_MISSING[missing]}`);

/**
 * Why a key's try was graded without reaching the simulator, by the grading's
 * `details.reason`, in words; another reason is quoted as it is.
 */
const NOT_SIMULATED: Readonly<Record<string, string>> = {
  empty: "the draft has no reference",
  manual: "the draft has no stimulus",
  palette_violation: "the reference uses a part the palette does not offer, or more parts than it allows",
};

/** What a 422 of a key's try means, by its `error`. */
const TRY_REFUSED: Readonly<Record<string, string>> = {
  no_simulation: "This question's type has nothing to simulate; only a circuit question has.",
  config_invalid: "The draft does not satisfy the type's schema, so it cannot be simulated; fix it with update_question (`publish: false`).",
  answer_invalid: "The reference is not a valid answer of its own question; fix it with update_question (`publish: false`).",
};

/**
 * What a question exercises (ADR-081, third addendum §4, addendum §7): the
 * one wording every tool that names concepts shares, so that a client does
 * not recreate what the admin's sorting dropped.
 */
const CONCEPTS_MEANING =
  "Concepts are what the question exercises (`pointers`, `Ohm's law`): never an organisational label " +
  "(a week, an exam, a difficulty, `to-review`) nor a kind of task (code reading, code writing, " +
  "vocabulary, tracing, debugging). The vocabulary is shared by the whole instance, in French and English.";
const Concepts = QuestionPatchFields.shape.concepts.describe(
  `${CONCEPTS_MEANING} Replaces the question's concepts. Each entry is a concept id, a label in either ` +
  "language, or a label with its qualifier (`adresse (mémoire)`). All or nothing: an ambiguous label is " +
  "refused with 422 `concept_ambiguous` and its candidates, an unknown one with 422 `concept_unknown` and " +
  "the close candidates (pick one and retry with its id), a label the admin dropped with 422 `concept_dropped`, " +
  "a new label that another concept answers to as an alias with 409 `concept_exists` naming that concept (use its id).",
);
/** A question's internal name reads as a title in every teacher list, not as an identifier (#691). */
const INTERNAL_NAME_MEANING =
  "A short, meaningful title of at most 7 words, in the language of the conversation " +
  "(`L'île aux yeux bleus`, `Pointer arithmetic on an array`), not a slug nor a code. Unique in the " +
  "pool (case-insensitive), seen by teachers only, never by students.";
const CreateMissing = QuestionPatchFields.shape.createMissing.describe(
  "true creates a `proposed` concept for a label that matches none; false by default: prefer an existing " +
    "concept, and create one only for a real concept the vocabulary lacks. A dropped label is refused even so.",
);

/** The `QuestionPatchFields` present in a tool's arguments, for `PATCH /questions/:id`. */
const metaOf = (args: Record<string, unknown>) =>
  Object.fromEntries(
    Object.keys(QuestionPatchFields.shape)
      .filter((key) => args[key] !== undefined)
      .map((key) => [key, args[key]]),
  );

/**
 * The concept ids a filter names (ADR-081 third addendum §7, `filterIds`):
 * what each word designates — the concept it resolves to, or every homonym
 * — never a close-only candidate. A word that designates nothing is refused
 * with its close candidates, or its drop, rather than silently matching
 * nothing. A read (`GET /concepts/resolve`), so the assistant may filter too.
 */
async function conceptFilter(api: Api, labels: readonly string[] | undefined): Promise<string | undefined> {
  if (!labels?.length) return undefined;
  const params = new URLSearchParams(labels.map((input): [string, string] => ["input", input]));
  const { results } = (await api.get(`/concepts/resolve?${params}`)) as ConceptResolveResponse;
  const designated = results.map((r) => ({ r, ids: filterIds(labelResolution(r)) }));
  const nothing = designated.filter((d) => d.ids.length === 0).map((d) => d.r);
  if (nothing.length > 0) {
    throw new ToolRefusal(
      "A concept designates nothing in the vocabulary; nothing was searched.",
      nothing.map((r) =>
        r.kind === "dropped"
          ? { input: r.input, dropped: r.reason }
          : { input: r.input, didYouMean: r.kind === "unknown" ? r.candidates : [] },
      ),
    );
  }
  return [...new Set(designated.flatMap((d) => d.ids))].join(",");
}

/** A resolution of the route as the domain's rule reads it: ids only. */
function labelResolution(r: ConceptResolution): LabelResolution {
  if (r.kind === "resolved") return { kind: "resolved", id: r.concept.id };
  if (r.kind === "ambiguous") return { kind: "ambiguous", candidates: r.candidates.map((c) => c.id) };
  return { kind: "unknown", candidates: r.kind === "unknown" ? r.candidates.map((c) => c.id) : [] };
}

/**
 * The variables of a parameterized question (ADR-056), as a tool takes them:
 * the table's shape; its rules — names, formats, expressions — are the
 * domain's, which the pre-check (`checkConfig`) and the publication apply.
 */
const Variables = ParametersDraft.nullable()
  .optional()
  .describe(
    "mcq, short (number key) and cloze only: an ordered table of variables `{ rows: [{ name, expr, format }], " +
      "condition? }`, drawn per attempt; null makes the question static. See `describe_question_types`.",
  );

/**
 * Saves the draft, then publishes it unless asked not to; the shared tail of
 * both question writers. The answer carries the type's reading of the key it
 * saved (`keyReport`, a circuit's nets), when the type has one.
 */
async function saveAndPublish(
  api: Api,
  questionId: string,
  type: string,
  draft: { config: unknown; explanation?: string | undefined; variables?: ParametersDraft | null | undefined },
  publish: boolean,
) {
  const saved = await api.put(`/questions/${questionId}/draft`, {
    config: draft.config,
    ...(draft.explanation === undefined ? {} : { explanation: draft.explanation }),
    ...(draft.variables === undefined ? {} : { variables: draft.variables }),
  });
  let version: number | null = null;
  if (publish && saved.valid) {
    const published = await api.post(`/questions/${questionId}/publish`, {});
    version = published.number;
  }
  return {
    questionId,
    valid: saved.valid as boolean,
    issues: saved.issues,
    publishedVersion: version,
    keyReport: keyReport(type, draft.config),
    url: api.link(`/questions/${questionId}`),
  };
}

/**
 * Refuses a question write whose OWN config or explanation holds an image
 * the renderer would not draw (ADR-134, `images.ts`), before any request:
 * the inherited draft is not checked, only what this call sends.
 */
function refuseForeignImages(sent: { config?: unknown; explanation?: string | undefined }, nothing: "created" | "changed") {
  const issues = imageIssues(sent);
  if (issues) throw new ToolRefusal(`An image is not an uploaded asset; nothing was ${nothing}.`, issues);
}

/**
 * The config the tool saves: its input-only form converted to the stored one
 * (a circuit reference written by its connections, ADR-156 §1), before any
 * request, so a refusal leaves nothing behind.
 */
function storedConfig(type: string, config: Record<string, unknown>, nothing: "created" | "changed"): Record<string, unknown> {
  const normalized = questionType(type).authoring?.normalize?.(config);
  if (normalized === undefined) return config;
  if ("issues" in normalized) {
    throw new ToolRefusal(`The config cannot be converted to the form it is stored in; nothing was ${nothing}.`, normalized.issues);
  }
  return normalized.config as Record<string, unknown>;
}

/** `alt` as Markdown image text: one line, no bracket nor backslash to end it early. */
const altText = (alt: string | undefined) => (alt ?? "").replace(/[\r\n]+/g, " ").replace(/[[\]\\]/g, "").trim();

export const questionReads: Tool[] = [
  tool({
    name: "list_questions",
    title: "List the questions of a pool",
    description:
      "Search a pool's questions. `latestNumber` is null for a question never published — only published " +
      "questions can go into an evaluation. Each question lists its `concepts`. Pass `cursor` from the " +
      "previous page to continue. `courseId` keeps the questions of one course's concepts (the concepts it lists, see " +
      "get_course); a course the teacher does not staff or that the pool is not linked to answers 404.",
    input: z.object({
      poolId: Id,
      q: z.string().trim().max(200).optional().describe("Full-text search in names and statements"),
      type: z.array(z.string()).optional(),
      concepts: z
        .array(z.string().trim().min(1).max(120))
        .max(32)
        .optional()
        .describe(
          "Only the questions that exercise one of these concepts or a concept narrower than one: ids or labels in " +
            "either language. A label matches every concept it may designate; one that matches none is refused " +
            "with close candidates.",
        ),
      courseId: Id.optional().describe(
        "Only the questions that exercise a concept this course lists or one narrower than it; the course must be one the teacher staffs and the pool linked to it.",
      ),
      categoryId: Id.optional(),
      limit: z.number().int().min(1).max(200).default(50),
      cursor: z.string().max(200).optional(),
    }),
    annotations: READ,
    run: async (api, a) =>
      api.get(`/pools/${a.poolId}/questions`, {
        course: a.courseId,
        q: a.q,
        type: a.type?.join(","),
        concept: await conceptFilter(api, a.concepts),
        categoryId: a.categoryId,
        limit: a.limit,
        cursor: a.cursor,
      }),
  }),

  tool({
    name: "find_similar_questions",
    title: "Find questions close to one about to be written",
    description:
      "Call it BEFORE create_question with the statement you are about to write, and reuse a close hit " +
      "rather than writing a near-duplicate: reuse makes its exam statistics grow, a copy starts with none. " +
      "Hits come from the course's pools first, then from every pool the teacher reaches (public pools " +
      "included, so other teachers' questions may appear), ranked by shared words with no threshold: judge " +
      "each `excerpt`. `linked`: usable as is in the course's evaluations. `canLink`: call " +
      "link_pool_to_course first (`mode: \"read\"` for a colleague's public pool, which keeps the course staff readers; " +
      "`mode: \"edit\"` makes them contributors of that whole pool). `stats` " +
      "`{ n, p, r }` reads as in get_pool_question_stats (`r`: discrimination); null below ten exam answers, " +
      "whatever the time in revision.",
    input: z.object({
      courseId: Id,
      text: SimilarQuestionSearch.shape.text.describe("The statement to compare, or its gist"),
      type: SimilarQuestionSearch.shape.type,
      limit: SimilarQuestionSearch.shape.limit,
    }),
    annotations: READ,
    run: (api, { courseId, ...query }) => api.get(`/courses/${courseId}/similar-questions`, query),
  }),

  tool({
    name: "get_question",
    title: "Get a question",
    description: "One question: its metadata, its current draft (config and explanation) and its published versions.",
    input: z.object({ questionId: Id }),
    annotations: READ,
    run: (api, a) => api.get(`/questions/${a.questionId}`),
  }),

  tool({
    name: "describe_question_types",
    title: "Describe question types",
    description:
      "How to write the `config` of a question type: its JSON Schema, the authoring rules and an example. " +
      "Call it with a `type` BEFORE creating a question of that type. Without `type`, lists the types.",
    input: z.object({ type: QuestionCreate.shape.type.optional() }),
    annotations: READ,
    run: async (_api, a) => (a.type ? describeQuestionType(a.type) : questionTypeSummaries()),
  }),
];

export const questionWrites: Tool[] = [
  tool({
    name: "upload_asset",
    title: "Upload an SVG image for a question",
    description:
      "Stores an SVG image in a pool and returns the Markdown that shows it, `![alt](asset:<id>)`: put that " +
      "`markdown` in any Markdown field of a question (prompt, choices, explanation…). It is the ONLY way to " +
      "put an image in a question: an `https://` or `data:` image, a file path or raw `<img>` is refused by " +
      "create_question and update_question. SVG only, at most 512 KB (the whole request under 1 MB), and " +
      "checked strictly, refused with the reason otherwise: drawing elements only (svg, g, defs, symbol, use, " +
      "path, rect, circle, ellipse, line, polyline, polygon, text, tspan, textPath, marker, linearGradient, " +
      "radialGradient, stop, clipPath, mask, pattern, style), presentation attributes only, no script, no " +
      "event handler, no image, filter, animation, link nor foreignObject, no title, desc, metadata nor XML " +
      "comment, references only to `#id` of the same SVG, the `xmlns=\"http://www.w3.org/2000/svg\"` root. " +
      "A student taking the question can read the SVG's source: NEVER put the answer, a hint or which choice " +
      "is correct in it, not even hidden. Needs the contributor role on the pool; the same SVG uploaded twice " +
      "is the same asset.",
    input: z
      .object({
        poolId: Id,
        svg: z.string().min(1).max(SVG_MAX_BYTES).describe("The SVG source, `<svg xmlns=\"http://www.w3.org/2000/svg\" …>…</svg>`"),
        alt: z.string().max(300).optional().describe("What the image shows, for a reader who cannot see it"),
      })
      .strict(),
    annotations: { ...WRITE, idempotentHint: true },
    run: async (api, a) => {
      const asset = await api.upload(`/pools/${a.poolId}/assets`, Buffer.from(a.svg, "utf8"));
      return { assetId: asset.id, markdown: `![${altText(a.alt)}](asset:${asset.id})` };
    },
  }),

  tool({
    name: "create_question",
    title: "Create a question",
    description:
      "Creates a question in a pool, saves its config and explanation, and publishes it (unless " +
      "`publish` is false). Call `find_similar_questions` first and reuse a close hit rather than " +
      "writing a duplicate. Call `describe_question_types` for the type first. An invalid config is " +
      "refused with the list of issues and nothing is created. `explanation` is Markdown (formulas " +
      "in `$…$` or `$$…$$`) shown after grading when the evaluation allows it. The answer may carry " +
      "`keyReport`, the type's reading of the key. A circuit's `reference` may be written by its connections, " +
      "routed by the server (see `describe_question_types`).",
    input: z.object({
      poolId: Id,
      type: QuestionCreate.shape.type,
      internalName: QuestionCreate.shape.internalName.describe(INTERNAL_NAME_MEANING),
      config: z.record(z.string(), z.unknown()),
      explanation: z.string().max(20_000).optional(),
      variables: Variables,
      categoryId: Id.nullable().optional(),
      difficulty: QuestionPatchFields.shape.difficulty.describe("1 (easy) to 5 (hard); 3 by default"),
      concepts: Concepts,
      createMissing: CreateMissing,
      publish: z.boolean().default(true),
    })
    // A client still holding the tool of before the cut-over (its `tags`) is refused, not ignored.
    .strict(),
    annotations: WRITE,
    run: async (api, a) => {
      const config = storedConfig(a.type, a.config, "created");
      refuseForeignImages({ config, explanation: a.explanation }, "created");
      if (a.publish) {
        const issues = checkConfig(a.type, config, { explanation: a.explanation, variables: a.variables });
        if (issues) throw new ToolRefusal("The config does not satisfy the type's schema; nothing was created.", issues);
      }
      // The concepts are resolved in the creation's own transaction: a refusal creates nothing.
      const created = await api.post(`/pools/${a.poolId}/questions`, {
        type: a.type,
        internalName: a.internalName,
        categoryId: a.categoryId ?? null,
        ...(a.concepts === undefined ? {} : { concepts: a.concepts, createMissing: a.createMissing ?? false }),
      });
      const id: string = created.meta.id;
      const meta = metaOf({ difficulty: a.difficulty });
      if (Object.keys(meta).length > 0) await api.patch(`/questions/${id}`, meta);
      return saveAndPublish(
        api,
        id,
        a.type,
        { config, explanation: a.explanation, variables: a.variables },
        a.publish,
      );
    },
  }),

  tool({
    name: "update_question",
    title: "Update a question",
    description:
      "Changes a question: its metadata, and/or its draft (config, explanation), then publishes a new " +
      "version (unless `publish` is false). Evaluations and templates keep the version they were built with: " +
      "move their items with update_evaluation_item_versions or update_template_item_versions. A change " +
      "of metadata alone (a rename, the concepts) passes `publish: false`, or it publishes a new version " +
      "of unchanged content. A circuit's `reference` may be written by its connections, as in create_question.",
    input: z.object({
      questionId: Id,
      config: z.record(z.string(), z.unknown()).optional(),
      explanation: z.string().max(20_000).optional(),
      variables: Variables,
      ...QuestionPatchFields.shape,
      internalName: QuestionPatchFields.shape.internalName.describe(INTERNAL_NAME_MEANING),
      concepts: Concepts,
      createMissing: CreateMissing,
      publish: z.boolean().default(true),
    })
    // As `create_question`: a stale client's `tags` are refused, not ignored.
    .strict(),
    annotations: WRITE,
    run: async (api, a) => {
      // Before the metadata PATCH below: a refusal changes nothing at all.
      refuseForeignImages(a, "changed");
      const current = await api.get(`/questions/${a.questionId}`);
      const sent = a.config === undefined ? undefined : storedConfig(current.meta.type, a.config, "changed");
      const meta = metaOf(a);
      if (Object.keys(meta).length > 0) await api.patch(`/questions/${a.questionId}`, meta);
      if (a.config === undefined && a.explanation === undefined && a.variables === undefined && !a.publish) {
        return { questionId: a.questionId, url: api.link(`/questions/${a.questionId}`) };
      }
      const config = sent ?? current.draft?.config;
      if (a.publish) {
        const issues = checkConfig(current.meta.type, config, {
          explanation: a.explanation ?? current.draft?.explanation,
          // Absent: the draft's own table, which the publication will read.
          variables: a.variables === undefined ? current.draft?.variables : a.variables,
        });
        if (issues) throw new ToolRefusal("The config does not satisfy the type's schema; nothing was published.", issues);
      }
      return saveAndPublish(
        api,
        a.questionId,
        current.meta.type,
        { config, explanation: a.explanation, variables: a.variables },
        a.publish,
      );
    },
  }),

  tool({
    name: "preview_reference",
    title: "Preview a question's reference drawing",
    description:
      "Draws the key of a question's stored DRAFT (today a circuit's `reference`) as the paper copy draws it, and " +
      "returns, as JSON text, `keyReport` (the nets in pin names and the wiring issues) and `lint`, the drawing's " +
      "warnings: a label crossed by a wire, parts on each other, wires of different nets crossing, a crossing next to " +
      "a junction dot, a wire over a pin it does not end on; then the drawing as a PNG image, its major grid lines " +
      "numbered. The text is what to act on (not every client shows images). Loop: write the question with " +
      "`publish: false`, read `keyReport`, call this tool and move parts (or steer a route with `via`) until `lint` is " +
      "empty and the drawing looks clean, then simulate_reference, then update_question with `publish: true`. " +
      "Stores nothing.",
    input: z.object({ questionId: Id }),
    annotations: READ,
    // A compile on the shared server: a reading tool, but not a `quiz:read` token's (ADR-113).
    scope: "quiz",
    run: async (api, a) => {
      const preview = (await api.get(`/questions/${a.questionId}/draft/preview`).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 422) {
          throw new ToolRefusal("This question's type has no drawing to preview; only a circuit question has one.");
        }
        throw error;
      })) as DraftPreview;
      let next = "No drawing warning: check the image, then simulate_reference.";
      if (preview.report === null) next = "The draft has no reference to draw: write one with update_question (`publish: false`).";
      else if (preview.lint.length > 0) {
        next = "Fix each lint line by moving parts (a free grid line between parts) or with a `via`, update_question with `publish: false`, and preview again.";
      }
      const value = {
        questionId: a.questionId,
        keyReport: preview.report,
        lint: preview.lint,
        drawing: figureNote(preview.image === null ? null : "attached below as a PNG image", preview.figureMissing),
        next,
        url: api.link(`/questions/${a.questionId}`),
      };
      return new WithImages(value, preview.image === null ? [] : [preview.image]);
    },
  }),

  tool({
    name: "simulate_reference",
    title: "Simulate a question's reference",
    description:
      "Runs the key of a question's stored DRAFT (today a circuit's `reference`) through every stimulus of the draft, " +
      "on the same simulator as the web app's Try tab and within its budget (10 tries a minute per teacher, shared " +
      "with that tab). Returns, per stimulus, measurements read on the full simulation: for `ac`, the passband gain " +
      "(the peak), the −3 dB frequencies below and above it, the slopes in dB per decade; for `tran`, v(out)'s " +
      "minimum, maximum, final value and mean, and when it oscillates its frequency, period and time high and low, " +
      "measured as a `periodic` grading does (ADR-155). Then one PNG plot per stimulus (v(out), v(in) unless the " +
      "stimulus drives nothing, or the magnitude in dB). Compare them with what the teacher asked (a cutoff, a gain, " +
      "a time constant, a frequency) and fix the values before publishing. Stores nothing.",
    input: z.object({ questionId: Id }),
    annotations: READ,
    // It spends the runner's shared budget: not a `quiz:read` token's (ADR-113).
    scope: "quiz",
    run: async (api, a) => {
      const result = (await api.post(`/questions/${a.questionId}/try`, { answer: null, reference: true }).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 429) {
          throw new ToolRefusal(
            "The simulation budget is spent (10 tries a minute per teacher, shared with the web app's Try tab); retry in a minute.",
          );
        }
        const body = error instanceof ApiError && error.status === 422 ? (error.body as { error?: string; details?: unknown } | null) : null;
        const refused = TRY_REFUSED[body?.error ?? ""];
        if (refused !== undefined) throw new ToolRefusal(refused, body?.details);
        throw error;
      })) as TryResult;
      if (result.status === "runner_unavailable") {
        throw new ToolRefusal(
          "No simulator is available on this server right now; retry later, or ask the teacher to try the question in the web app.",
          { reason: result.reason },
        );
      }
      const measurements = result.measurements ?? [];
      const plotted = measurements.flatMap((m) => (m.plot === null ? [] : [{ name: m.name, plot: m.plot }]));
      // Graded without the simulator: the grading's own reason says why.
      const reason = (result.details as { reason?: unknown } | null)?.reason;
      const why = typeof reason === "string" ? (NOT_SIMULATED[reason] ?? `the grading stopped before the simulator (\`${reason}\`)`) : "the grading stopped before the simulator";
      const value = {
        questionId: a.questionId,
        stimuli: measurements.map(({ name, lines, values }) => ({ name, lines, values })),
        ...(measurements.length === 0 ? { note: `Nothing was simulated: ${why}; fix it with update_question.` } : {}),
        plots: figureNote(
          plotted.length === 0 ? null : `attached below as PNG images, in this order: ${plotted.map((p) => p.name).join(", ")}`,
          result.figureMissing,
        ),
        url: api.link(`/questions/${a.questionId}`),
      };
      return new WithImages(value, plotted.map((p) => p.plot));
    },
  }),
];
