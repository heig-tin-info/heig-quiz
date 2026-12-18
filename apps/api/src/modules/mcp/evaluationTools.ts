import { z } from "zod";
import { EvaluationCreate, EvaluationPatch, EvaluationPreset, ItemPatch, PollQuestionType, UpdateVersions, TemplateInstantiate } from "@quiz/contracts";
import { clockChoiceOf, isUnscheduledDraft } from "@quiz/domain";
import { ToolRefusal, type Api, type Tool, tool, READ, WRITE, Id } from "./tool.js";

/** `update_evaluation`'s fields: the patch's, but the audience (ADR-152, not an assistant's to set in v1). */
const { audience: _audience, ...patchWithoutAudience } = EvaluationPatch.shape;

/** The arguments `create_evaluation` and `create_template` share: what the quiz is. */
const QuizFields = {
  title: EvaluationCreate.shape.title,
  mode: EvaluationPreset.default("exercise"),
  questionIds: z.array(Id).max(200).default([]),
};

/**
 * The shared body of both quiz writers: creates the evaluation or template
 * at `createPath` with the mode's preset, adds the questions through its own
 * item route, and answers its detail with the web app's link. `kind` is both
 * the API's and the web app's path segment.
 */
async function createQuiz(
  api: Api,
  createPath: string,
  kind: "evaluations" | "templates",
  a: z.infer<z.ZodObject<typeof QuizFields>>,
) {
  const created = await api.post(createPath, { title: a.title, mode: a.mode, preset: a.mode });
  if (a.questionIds.length > 0) {
    await api.post(`/${kind}/${created.id}/items`, { questionIds: a.questionIds });
  }
  return { ...(await api.get(`/${kind}/${created.id}`)), url: api.link(`/${kind}/${created.id}`) };
}

/** What `update_evaluation` adds to a dated draft on the Scheduled clock (#921): the model is to pass it on to the teacher. */
const UNSCHEDULED_NOTICE =
  "This evaluation is NOT scheduled: it is still a draft and will not open by itself at opensAt. " +
  "The teacher must schedule it (or open it) in the Launch step of the web app, at `url`.";

/** A quiz whose item list a tool edits (#960): an evaluation of a classroom, or a template of its course. */
type Home = "evaluation" | "template";

/** An edit never crosses a template's link (F-EVAL-26): what each side's tools say of the other. */
const NOT_ACROSS: Record<Home, string> = {
  evaluation:
    "Only this evaluation changes, and only while it is a `draft` (refused otherwise); the template it was " +
    "instantiated from, if any, keeps its own items.",
  template: "Its instances are not changed: they take the new revision only when the teacher pulls it.",
};

/**
 * The shared body of the item tools (#960): refuses an evaluation that is no
 * longer a `draft`, and any item the quiz does not hold — the evaluation's
 * routes answer an unknown item as a success — then runs `write` on the
 * quiz's path and answers its detail with the web app's link.
 */
async function editItems(
  api: Api,
  home: Home,
  id: string,
  itemIds: readonly string[],
  write: (base: string) => Promise<unknown>,
) {
  const base = `/${home}s/${id}`;
  const before = await api.get(base);
  if (home === "evaluation" && before.evaluation.state !== "draft") {
    throw new ToolRefusal(
      `Only a draft evaluation's items are changed here; this one is \`${before.evaluation.state}\`. Nothing was changed.`,
    );
  }
  const held = new Set(before.items.map((i: { id: string }) => i.id));
  const unknown = itemIds.filter((itemId) => !held.has(itemId));
  if (unknown.length > 0) {
    throw new ToolRefusal(
      `The ${home} holds no such item; nothing was changed. Item ids are the \`items\` of get_${home}.`,
      { unknown },
    );
  }
  await write(base);
  return { ...(await api.get(base)), url: api.link(base) };
}

/** The descriptions of a home's item tools; the tools themselves are written out below. */
function itemTexts(home: Home) {
  const noun = home === "evaluation" ? "an evaluation" : "a template";
  return {
    remove:
      `Removes one item from ${noun}: the question as placed there, with its points, intro and frozen version, ` +
      `addressed by its \`itemId\` (the \`items\` of get_${home}; the same question may be there twice). ` +
      "An intro that opens a section (`introScope: following`) moves to the next item instead, when that item " +
      "is in the section and has no intro of its own; otherwise it goes with the item. " +
      "The question stays in its pool. Cannot be undone: adding the question back makes a new item, last, on " +
      `its latest version, with default points. ${NOT_ACROSS[home]} Returns the ${home} with its remaining items.`,
    versions:
      `After update_question, ${noun} still plays the version it was built with; this moves its items to ` +
      `the latest published version of their question (\`staleItems\` of get_${home} lists the items behind). ` +
      `\`itemIds\` limits it to those items; omitted, every stale item. ${NOT_ACROSS[home]}`,
    patch:
      `Changes one item of ${noun}, addressed by its \`itemId\`: \`points\`; \`counting\`, \`normal\` or ` +
      "`bonus` (left out of the total, its points can only lift a student, ADR-052); `milestone`; `intro`, a " +
      "Markdown passage shown before the question (null removes it, and resets its scope); `introScope`, " +
      "`item` (the intro precedes this question only, the default) or `following` (it opens a section: it also " +
      "applies to the following questions, up to the next item whose intro is `following`; shuffled items stay " +
      "inside their section, and the student reads the text before the section's first question). `following` " +
      "needs an intro on the item. Moving items never moves an intro. Neutralizing an item is a grading act, " +
      `done from the web app, never here. ${NOT_ACROSS[home]}`,
  };
}
const EVALUATION_ITEMS = itemTexts("evaluation");
const TEMPLATE_ITEMS = itemTexts("template");
/** `itemIds` of the update-versions tools: absent, every stale item. */
// The tool requires an explicit selection to be nonempty. Omission still means all.
const StaleItemIds = UpdateVersions.shape.itemIds.unwrap().min(1).optional();

export const evaluationTools: Tool[] = [
  tool({
    name: "create_evaluation",
    title: "Create an evaluation",
    description:
      "Creates an evaluation in DRAFT directly in a classroom — `exercise` (practice, never graded: each " +
      "student sees the whole correction after handing in, and may retake it, the best attempt kept, unless the " +
      "teacher turns retakes off) or " +
      "`exam` — and adds the given questions. Call it ONLY when the teacher explicitly asks for an " +
      "evaluation in a classroom; to make a new quiz, use `create_template` instead (and `instantiate_template` " +
      "when they also want it in a class), so the quiz is kept in the course for next year. Every " +
      "question must be PUBLISHED and come from a pool linked to the classroom's course " +
      "(`link_pool_to_course`). Nothing is opened to students: the teacher schedules or starts it from the web app.",
    input: z.object({ classroomId: Id, ...QuizFields }),
    annotations: WRITE,
    run: (api, { classroomId, ...a }) => createQuiz(api, `/classrooms/${classroomId}/evaluations`, "evaluations", a),
  }),

  tool({
    name: "add_questions_to_evaluation",
    title: "Add questions to an evaluation",
    description:
      "Appends published questions to an evaluation still in `draft` or `scheduled`: once it is opened to " +
      "students (lobby or later) its questions are frozen. Each question must come from a pool linked to " +
      "the evaluation's course.",
    input: z.object({ evaluationId: Id, questionIds: z.array(Id).min(1).max(200) }),
    annotations: WRITE,
    run: (api, a) => api.post(`/evaluations/${a.evaluationId}/items`, { questionIds: a.questionIds }),
  }),

  tool({
    name: "update_evaluation",
    title: "Update an evaluation",
    description:
      "Changes an evaluation's title, `mode` (`exam` or `exercise`, only while it is a draft or scheduled with " +
      "no attempt, else 409 `mode_frozen`; nothing but the forced consequences changes with it: `immediate` " +
      "feedback becomes `on_release` for an exam; retakes switched on are removed going to an exam, which refuses " +
      "them in the same patch; an exercise that never set retakes gets the default, several attempts with the best " +
      "kept), settings, feedback policy, grading scale (linear, its rounding) or schedule (`opensAt`, " +
      "`closesAt` as ISO date-times, `durationS` in seconds). Does not start it, and setting `opensAt` or " +
      "`closesAt` does NOT schedule it: it stays a draft that never opens, not even at `opensAt`, until the " +
      "teacher schedules it in the Launch step of the web app (#921). Tell the teacher so, with the returned " +
      "`url`, whenever the result carries a `notice`. While it is running or " +
      "paused, only the title, the IP allowlist and the feedback policy may change " +
        "(an exam never takes `immediate` feedback). An exercise's feedback policy is accepted and ignored: " +
        "an exercise always shows the answer, the key and the explanation once handed in. A poll's feedback " +
        "policy is never patched: it follows the poll's reveal.",
    // ADR-152: who may sit an exam is the web app's to set, never an assistant's (v1).
    input: z.object({ evaluationId: Id, ...patchWithoutAudience }),
    annotations: { ...WRITE, idempotentHint: true },
    run: async (api, { evaluationId, ...body }) => {
      const detail = await api.patch(`/evaluations/${evaluationId}`, body);
      // A dated draft is not a scheduled one (ADR-104, amendment of 2026-10-26): say so, with the way to it.
      const { state, opensAt, settings } = detail.evaluation;
      const unscheduled = isUnscheduledDraft({ state, opensAt, clock: clockChoiceOf(settings).mode });
      return {
        ...detail,
        ...(unscheduled ? { notice: UNSCHEDULED_NOTICE } : {}),
        url: api.link(`/evaluations/${evaluationId}`),
      };
    },
  }),

  tool({
    name: "remove_question_from_evaluation",
    title: "Remove a question from an evaluation",
    description: EVALUATION_ITEMS.remove,
    input: z.object({ evaluationId: Id, itemId: Id }).strict(),
    annotations: { ...WRITE, destructiveHint: true },
    run: (api, { evaluationId, itemId }) =>
      editItems(api, "evaluation", evaluationId, [itemId], (base) => api.delete(`${base}/items/${itemId}`)),
  }),

  tool({
    name: "update_evaluation_item_versions",
    title: "Move an evaluation's items to their latest question version",
    description: EVALUATION_ITEMS.versions,
    input: z.object({ evaluationId: Id, itemIds: StaleItemIds }).strict(),
    annotations: { ...WRITE, idempotentHint: true },
    run: (api, { evaluationId, itemIds }) =>
      editItems(api, "evaluation", evaluationId, itemIds ?? [], (base) =>
        api.post(`${base}/items/update-versions`, { itemIds }),
      ),
  }),

  tool({
    name: "update_evaluation_item",
    title: "Change an item of an evaluation",
    description: EVALUATION_ITEMS.patch,
    input: z.object({ evaluationId: Id, itemId: Id, ...ItemPatch.shape }).strict(),
    annotations: { ...WRITE, idempotentHint: true },
    run: (api, { evaluationId, itemId, ...patch }) =>
      editItems(api, "evaluation", evaluationId, [itemId], (base) => api.patch(`${base}/items/${itemId}`, patch)),
  }),

  // --- Templates (ADR-031; ADR-022, addendum of 2026-10-01) ------------------

  tool({
    name: "list_templates",
    title: "List the templates of a course",
    description:
      "The evaluation templates of a course (ADR-031): reusable exams and exercises kept in the course, " +
      "from which each year's classroom gets its own copy. Check it before `create_template`, so nothing is " +
      "created twice.",
    input: z.object({ courseId: Id }),
    annotations: READ,
    run: async (api, a) =>
      (await api.get(`/courses/${a.courseId}/templates`)).map((t: { id: string }) => ({
        ...t,
        url: api.link(`/templates/${t.id}`),
      })),
  }),

  tool({
    name: "get_template",
    title: "Get a template",
    description:
      "One template of a course: its settings, its `revision` and its items (the questions it holds, with their " +
      "`id`, points and `counting`, as in get_evaluation); `staleItems` lists the items behind their question's " +
      "latest published version.",
    input: z.object({ templateId: Id }),
    annotations: READ,
    run: async (api, a) => ({
      ...(await api.get(`/templates/${a.templateId}`)),
      url: api.link(`/templates/${a.templateId}`),
    }),
  }),

  tool({
    name: "create_template",
    title: "Create a template",
    description:
      "THE default way to make a new quiz, exam or exercise: a template of the COURSE, not an evaluation of " +
      "a classroom, because a quiz is reused year to year and the template keeps it. Creates it with the " +
      "mode's preset (an exercise takes several attempts, the best kept) and adds the given questions. Every " +
      "question must be PUBLISHED and come from a pool " +
      "linked to the course (`link_pool_to_course`). Needs a seat on the course's staff: 404 otherwise, " +
      "like any course the teacher does not staff; do not retry elsewhere. If the questions are refused, " +
      "the template already exists, empty: do not create it again; fix the cause (publish, link the pool), " +
      "then add them with `add_questions_to_template` (its id is in `list_templates`). " +
      "Call `instantiate_template` when the teacher also wants it in a classroom.",
    input: z.object({ courseId: Id, ...QuizFields }),
    annotations: WRITE,
    run: (api, { courseId, ...a }) => createQuiz(api, `/courses/${courseId}/templates`, "templates", a),
  }),

  tool({
    name: "add_questions_to_template",
    title: "Add questions to a template",
    description:
      "Appends published questions to a template; each must come from a pool linked to the template's " +
      `course. ${NOT_ACROSS.template}`,
    input: z.object({ templateId: Id, questionIds: z.array(Id).min(1).max(200) }),
    annotations: WRITE,
    run: async (api, a) => ({
      ...(await api.post(`/templates/${a.templateId}/items`, { questionIds: a.questionIds })),
      url: api.link(`/templates/${a.templateId}`),
    }),
  }),

  tool({
    name: "remove_question_from_template",
    title: "Remove a question from a template",
    description: TEMPLATE_ITEMS.remove,
    input: z.object({ templateId: Id, itemId: Id }).strict(),
    annotations: { ...WRITE, destructiveHint: true },
    run: (api, { templateId, itemId }) =>
      editItems(api, "template", templateId, [itemId], (base) => api.delete(`${base}/items/${itemId}`)),
  }),

  tool({
    name: "update_template_item_versions",
    title: "Move a template's items to their latest question version",
    description: TEMPLATE_ITEMS.versions,
    input: z.object({ templateId: Id, itemIds: StaleItemIds }).strict(),
    annotations: { ...WRITE, idempotentHint: true },
    run: (api, { templateId, itemIds }) =>
      editItems(api, "template", templateId, itemIds ?? [], (base) =>
        api.post(`${base}/items/update-versions`, { itemIds }),
      ),
  }),

  tool({
    name: "update_template_item",
    title: "Change an item of a template",
    description: TEMPLATE_ITEMS.patch,
    input: z.object({ templateId: Id, itemId: Id, ...ItemPatch.shape }).strict(),
    annotations: { ...WRITE, idempotentHint: true },
    run: (api, { templateId, itemId, ...patch }) =>
      editItems(api, "template", templateId, [itemId], (base) => api.patch(`${base}/items/${itemId}`, patch)),
  }),

  tool({
    name: "instantiate_template",
    title: "Instantiate a template in a classroom",
    description:
      "Copies a template into a classroom of the SAME course as a new DRAFT evaluation (the title is the " +
      "template's unless given). A classroom of another course is a 404. A question whose pool the course " +
      "no longer links is refused with 422 `template_pool_unlinked` (relink it with `link_pool_to_course`); " +
      "`deprecatedItems` lists the questions frozen on a deprecated version, a warning only. Nothing is " +
      "opened to students.",
    input: z.object({ templateId: Id, ...TemplateInstantiate.shape }),
    annotations: WRITE,
    run: async (api, { templateId, ...body }) => {
      const made = await api.post(`/templates/${templateId}/instances`, body);
      return { ...made, url: api.link(`/evaluations/${made.evaluation.id}`) };
    },
  }),

  tool({
    name: "create_poll",
    title: "Launch a live poll",
    description:
      "Creates AND STARTS a one-question live poll: participants join with the returned code or " +
      "`joinUrl`. With `classroomId`, only that classroom's students (signed in) and its staff may answer, " +
      "by name; without it, the poll belongs to no classroom and anyone with the code answers anonymously. " +
      "Either pass `questionId` (a published `mcq`, `short` or `brainstorm` question) or write one inline " +
      "with `type` + `config` (not saved in any pool; an opinion poll may have no correct answer). For an " +
      "`mcq` that lets each participant tick several choices, set `config.mode: \"multiple\"` (e.g. " +
      "\"which of these notions have you seen?\", with no correct choice). Only call it when the teacher " +
      "wants to poll NOW.",
    input: z.object({
      classroomId: Id.optional().describe(
        "The classroom whose students answer; omit for an anonymous poll open to anyone with the code",
      ),
      questionId: Id.optional(),
      type: PollQuestionType.optional(),
      config: z.record(z.string(), z.unknown()).optional(),
    }),
    annotations: { ...WRITE, openWorldHint: true },
    run: async (api, a) => {
      const audience = a.classroomId
        ? { kind: "classroom", classroomId: a.classroomId }
        : { kind: "anonymous" };
      let view;
      if (a.questionId) {
        view = await api.post("/polls", { audience, questionId: a.questionId });
      } else if (a.type && a.config) {
        view = await api.post("/polls/inline", { audience, type: a.type, config: a.config });
      } else {
        throw new ToolRefusal("Pass either `questionId`, or both `type` and `config`.");
      }
      // The teacher projects the wall; the participants open `joinUrl`.
      return {
        evaluationId: view.evaluation.id,
        code: view.evaluation.code,
        joinUrl: view.joinUrl,
        projectionUrl: api.link(`/evaluations/${view.evaluation.id}/poll`),
      };
    },
  }),
];
