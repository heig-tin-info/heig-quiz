/** Course templates, classroom instances and their revisions (ADR-031). */
import { DEFAULT_MCQ_SCORE_POLICY, itemListDiff } from "@quiz/domain";
import { TemplatePatch } from "@quiz/contracts";
import { D, MockError, MockPayload, flags, iso, on } from "./runtime";
import { me } from "./session";
import { courses, roomOr404, rooms } from "./org";
import { mockProvided } from "./library";
import {
  type MockEvaluation,
  type MockItem,
  type MockTemplate,
  TEMPLATE_INSTANCE_ID,
  addItemsTo,
  applyConfigPatch,
  assertConfigPatch,
  assertDocuments,
  assertItemListEditable,
  columnSettingsCopy,
  coursePoolList,
  evaluationDetail,
  evaluationOr404,
  evaluations,
  frozenVersion,
  inLinkedPool,
  itemListFacts,
  itemRow,
  latestNumber,
  makeEvaluation,
  patchItemOf,
  removeItemOf,
  reorderItemsOf,
  stale,
  templateOfInstance,
  templateOr404,
  templates,
  toEvaluation,
  totalPointsOf,
  updateVersionsOf,
  uuid,
  withCreationRetakes,
} from "./evaluation";

function makeTemplate(courseId: string, source: MockEvaluation): MockTemplate {
  const shell: MockEvaluation = {
    ...source,
    id: uuid(),
    classroomId: "",
    state: "draft",
    opensAt: null,
    closesAt: null,
    accessCode: null,
    ipAllowlist: [],
    startedAt: null,
    pausedAt: null,
    closedAt: null,
    releasedAt: null,
    correctionPublishedAt: null,
    rows: [],
    present: 0,
    items: source.items.map((item) => ({ ...item, id: uuid() })),
    documents: [...source.documents],
  };
  return { id: shell.id, courseId, revision: 1, shell };
}

const templateSummary = (x: MockTemplate) => ({
  id: x.id,
  courseId: x.courseId,
  title: x.shell.title,
  mode: x.shell.mode === "poll" ? "exam" : x.shell.mode,
  revision: x.revision,
  itemCount: x.shell.items.length,
  totalPoints: totalPointsOf(x.shell),
});

/**
 * `GET /templates/:id` (F-EVAL-25): the template with its configuration, and
 * its items flagged, like the server, when their pool left the course.
 */
export const templateDetail = (x: MockTemplate) => {
  const e = x.shell;
  return {
    template: {
      ...templateSummary(x),
      settings: e.settings,
      gradingScale: e.gradingScale,
      feedbackPolicy: e.feedbackPolicy,
      mcqPolicy: e.mcqPolicy,
      durationS: e.durationS,
    },
    items: e.items.map((i) => ({ ...itemRow(i), poolUnlinked: !inLinkedPool(i, x.courseId) })),
    ...itemListFacts(e),
    documents: mockProvided(x.courseId, e.documents),
  };
};

// Two templates on the first course, so the course card and the "Start from"
// choice of a new evaluation have something to show (none under `?empty=1`).
if (!flags.empty) {
  const room = rooms[0];
  if (room) {
    const exam = makeTemplate(
      room.courseId,
      makeEvaluation(room.id, "Examen final — programmation C", "draft", 8, {
        createdAt: iso(-300 * D),
      }),
    );
    const series = makeTemplate(
      room.courseId,
      makeEvaluation(room.id, "Série d'exercices — pointeurs", "draft", 5, {
        mode: "exercise",
        durationS: null,
        createdAt: iso(-200 * D),
      }),
    );
    templates.push(exam, series);
    // F-EVAL-26: this classroom's series was made from the template at rev. 1,
    // and the template has moved twice since — the question whose pool left
    // the course dropped, a weight changed, a question moved to its latest
    // version — so the list's badge, the launch checklist's warning and the
    // confirmation's summary can be seen without editing anything. (The
    // exam template keeps its unlinked question: its editor shows the flag.)
    instantiate(series, room.id, "Série d'exercices — pointeurs, classe A", {
      id: TEMPLATE_INSTANCE_ID,
      createdAt: iso(-20 * D),
      // The instance's own timing, which a pull never touches.
      durationS: 45 * 60,
    });
    series.shell.items = series.shell.items.filter((i) => inLinkedPool(i, room.courseId));
    series.shell.items.forEach((i, index) => (i.position = index));
    series.shell.items[0]!.points += 1;
    const outdated = series.shell.items.find(stale);
    if (outdated) outdated.versionNumber = latestNumber(outdated);
    series.revision = 3;
  }
}

on("GET", "/app/api/courses/:id/templates", (m) =>
  templates.filter((x) => x.courseId === m.groups!.id).map(templateSummary),
);
on("POST", "/app/api/evaluations/:id/template", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  if (e.mode === "poll") {
    throw new MockPayload(422, { error: "template_poll", message: "a poll cannot be saved as a template" });
  }
  const created = makeTemplate(roomOr404(e.classroomId).courseId, { ...e, title: String(body.title) });
  created.shell.createdAt = iso(0);
  templates.unshift(created);
  columnSettingsCopy.of(e.id, created.id);
  return templateSummary(created);
});
on("DELETE", "/app/api/templates/:id", (m) => {
  const i = templates.findIndex((x) => x.id === m.groups!.id);
  if (i >= 0) templates.splice(i, 1);
  // The instances keep running and lose their link (`ON DELETE SET NULL`).
  for (const e of evaluations) if (e.originTemplateId === m.groups!.id) e.originTemplateId = null;
  return undefined;
});
/** "Instantiate": a draft of the template in `roomId`, recording where it came from. */
function instantiate(
  template: MockTemplate,
  roomId: string,
  title: string,
  extra: Partial<MockEvaluation> = {},
) {
  const made = makeEvaluation(roomId, title, "draft", 0, {
    createdAt: iso(0),
    mode: template.shell.mode,
    settings: template.shell.settings,
    gradingScale: template.shell.gradingScale,
    feedbackPolicy: template.shell.feedbackPolicy,
    mcqPolicy: template.shell.mcqPolicy,
    durationS: template.shell.durationS,
    documents: [...template.shell.documents],
    originTemplateId: template.id,
    originRevision: template.revision,
    ...extra,
  });
  made.items = template.shell.items.map((item) => ({ ...item, id: uuid() }));
  evaluations.push(made);
  return made;
}

on("POST", "/app/api/templates/:id/instances", (m, body) => {
  const template = templateOr404(m.groups!.id!);
  const room = roomOr404(String(body.classroomId));
  if (room.courseId !== template.courseId) throw new MockError(404, "Classroom not found");
  const made = instantiate(template, room.id, String(body.title ?? template.shell.title));
  columnSettingsCopy.of(template.id, made.id);
  return { evaluation: toEvaluation(made), deprecatedItems: [] };
});

// --- Pulling a template revision (F-EVAL-26) ----------------------------------

/** The instance's template, as the server reads it: of the classroom's course, or none. */
function pullSource(e: MockEvaluation): MockTemplate {
  const template = templateOfInstance(e);
  if (!template) {
    throw new MockPayload(409, { error: "no_template", message: "the evaluation has no template to pull from" });
  }
  return template;
}

const itemRefOf = (i: MockItem) => ({
  position: i.position,
  questionId: i.questionId,
  internalName: i.internalName,
});

/** A copy's warning: the items frozen on a version marked deprecated. */
const deprecatedRefs = (items: readonly MockItem[]) => items.filter((i) => frozenVersion(i)?.deprecatedAt).map(itemRefOf);

/** A copy's refusal: the items whose pool the course no longer links. */
const unlinkedRefs = (template: MockTemplate) =>
  template.shell.items.filter((i) => !inLinkedPool(i, template.courseId)).map(itemRefOf);

on("GET", "/app/api/evaluations/:id/pull-template", (m) => {
  const e = evaluationOr404(m.groups!.id!);
  const template = pullSource(e);
  const pullItem = (i: MockItem) => ({
    ...itemRefOf(i),
    versionNumber: i.versionNumber,
    points: i.points,
    milestone: i.milestone,
    counting: i.counting,
    intro: i.intro,
    introScope: i.introScope,
  });
  return {
    templateId: template.id,
    templateTitle: template.shell.title,
    from: e.originRevision,
    to: template.revision,
    ...itemListDiff(e.items.map(pullItem), template.shell.items.map(pullItem)),
    deprecatedItems: deprecatedRefs(template.shell.items),
    unlinkedItems: unlinkedRefs(template),
  };
});

on("POST", "/app/api/evaluations/:id/pull-template", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  const template = pullSource(e);
  if (body.revision !== template.revision) {
    throw new MockPayload(409, {
      error: "template_moved",
      message: "the template has a newer revision than the one confirmed",
      revision: template.revision,
    });
  }
  assertItemListEditable(e);
  const unlinked = unlinkedRefs(template);
  if (unlinked.length > 0) {
    throw new MockPayload(422, {
      error: "template_pool_unlinked",
      message: "some questions are in a pool not linked to the target course",
      items: unlinked,
    });
  }
  if (e.state === "scheduled" && template.shell.items.length === 0) {
    throw new MockPayload(409, {
      error: "illegal_transition",
      message: "an evaluation needs at least one question",
      reason: "no_items",
    });
  }
  // The questions only: everything else of the instance stays its own.
  e.items = template.shell.items.map((item) => ({ ...item, id: uuid() }));
  e.originRevision = template.revision;
  return {
    detail: evaluationDetail(e),
    deprecatedItems: deprecatedRefs(template.shell.items),
  };
});

// --- Editing a template in place (F-EVAL-25) ---------------------------------
//
// The same edits under `/templates/:id/...`, each answering the whole
// `TemplateDetail`, and moving the revision by one when the content moved —
// anything but the title, as on the server (ADR-031, addendum d).

/**
 * The content the revision follows: the items (order, points, milestones,
 * countings, versions) and every stored setting — everything but the title.
 */
const contentOf = (e: MockEvaluation) =>
  JSON.stringify([
    e.mode,
    e.items.map((i) => [i.id, i.points, i.milestone, i.counting, i.intro, i.introScope, i.versionNumber]),
    e.settings,
    e.gradingScale,
    e.feedbackPolicy,
    e.mcqPolicy,
    e.durationS,
    e.documents,
  ]);

/** One write to a template, moving the revision once when the content moved. */
function templateWrite(id: string, edit: (e: MockEvaluation, courseId: string) => void) {
  const template = templateOr404(id);
  const before = contentOf(template.shell);
  edit(template.shell, template.courseId);
  if (contentOf(template.shell) !== before) template.revision += 1;
  return templateDetail(template);
}

on("POST", "/app/api/courses/:id/templates", (m, body) => {
  const course = courses.find((c) => c.id === m.groups!.id);
  if (!course) throw new MockError(404, "Course not found");
  if (body.mode === "poll") {
    throw new MockPayload(422, { error: "template_poll", message: "a poll cannot be a template" });
  }
  const made = makeTemplate(
    course.id,
    withCreationRetakes(
      makeEvaluation("", String(body.title), "draft", 0, {
        mode: (body.mode as MockEvaluation["mode"]) ?? "exam",
        mcqPolicy: me?.mcqPolicy ?? DEFAULT_MCQ_SCORE_POLICY,
        createdAt: iso(0),
      }),
    ),
  );
  templates.unshift(made);
  return templateSummary(made);
});
on("GET", "/app/api/templates/:id", (m) => templateDetail(templateOr404(m.groups!.id!)));
on("GET", "/app/api/templates/:id/pools", (m) =>
  coursePoolList(templateOr404(m.groups!.id!).courseId),
);
on("PATCH", "/app/api/templates/:id", (m, body) =>
  templateWrite(m.groups!.id!, (e) => {
    // The route's own schema: strict, so a run field is a 400 (ADR-031, addendum c).
    const parsed = TemplatePatch.safeParse(body);
    if (!parsed.success) throw new MockError(400, parsed.error.message);
    assertConfigPatch(e, body);
    assertDocuments(templateOr404(m.groups!.id!).courseId, body);
    applyConfigPatch(e, body);
  }),
);
on("POST", "/app/api/templates/:id/items/update-versions", (m, body) =>
  templateWrite(m.groups!.id!, (e) =>
    updateVersionsOf(e, (body.itemIds as string[] | undefined) ?? null),
  ),
);
on("POST", "/app/api/templates/:id/items", (m, body) =>
  templateWrite(m.groups!.id!, (e, courseId) =>
    addItemsTo(e, (body.questionIds as string[] | undefined) ?? [], courseId),
  ),
);
on("PATCH", "/app/api/templates/:id/items/:itemId", (m, body) =>
  templateWrite(m.groups!.id!, (e) => void patchItemOf(e, m.groups!.itemId!, body)),
);
on("PUT", "/app/api/templates/:id/items/order", (m, body) =>
  templateWrite(m.groups!.id!, (e) => reorderItemsOf(e, (body.itemIds as string[]) ?? [])),
);
on("DELETE", "/app/api/templates/:id/items/:itemId", (m) =>
  templateWrite(m.groups!.id!, (e) => removeItemOf(e, m.groups!.itemId!)),
);
