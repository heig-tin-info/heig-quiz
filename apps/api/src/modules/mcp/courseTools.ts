import { z } from "zod";
import { AssistantInsightsQuery, checkPeriodMonths, ClassroomCreate, CourseCreate, encodeJournalPath, JournalPagePath, CoursePoolMode, PoolCreate } from "@quiz/contracts";
import { SMALL_FIGURE_MIN } from "@quiz/domain";
import { type Tool, tool, READ, WRITE, Id } from "./tool.js";

export const courseReads: Tool[] = [
  tool({
    name: "list_courses",
    title: "List courses",
    description:
      "The courses the teacher is on the staff of. A course holds classrooms (a class of students for a " +
      "period) and draws its questions from the pools linked to it. `myRole` is the teacher's role on " +
      "each: an `owner` runs the course (classrooms, linked pools, staff), an `assistant` does the rest.",
    input: z.object({}),
    annotations: READ,
    run: (api) => api.get("/courses"),
  }),

  tool({
    name: "get_course",
    title: "Get a course",
    description: "One course with its staff, its classrooms (ids needed to create an evaluation), its linked pools and the concepts it declares (what the course teaches).",
    input: z.object({ courseId: Id }),
    annotations: READ,
    run: (api, a) => api.get(`/courses/${a.courseId}`),
  }),

  tool({
    name: "list_pools",
    title: "List question pools",
    description:
      "The teacher's pools (\"My pools\"): own, shared with them, reached through a course, or public pools they subscribed to, with their question counts. " +
      "A public pool they have none of those ties to is not listed, but get_pool, list_questions and find_similar_questions still read it.",
    input: z.object({}),
    annotations: READ,
    run: (api) => api.get("/pools"),
  }),

  tool({
    name: "get_pool",
    title: "Get a pool",
    description: "One pool: its detail, the caller's role in it, and its category tree with counts.",
    input: z.object({ poolId: Id }),
    annotations: READ,
    run: async (api, a) => ({
      pool: await api.get(`/pools/${a.poolId}`),
      categories: await api.get(`/pools/${a.poolId}/categories`),
    }),
  }),

  tool({
    name: "get_pool_question_stats",
    title: "Get the statistics of a pool's questions",
    description:
      "How students did on a pool's questions, to pick or fix one (ADR-038). One entry per question with " +
      "enough exam answers or enough students in targeted revision: a question absent from `items` has " +
      "neither, and its figures are withheld, not zero. `n` answers counted, every version pooled, over the exams " +
      "(never an exercise) of EVERY class that used the question (not only the teacher's own); `p` is the mean " +
      "share of the points earned, from 0 to 1, and may be NEGATIVE under negative marking; `n` and `p` are " +
      "null below ten exam answers, and so are `time` and `discrimination`. `since` is the " +
      "last reset (null: never). `time` is the time spent on the question in exams, in whole seconds " +
      "(median, P25, P75, mean, over `time.n` answers), or null below ten timed answers. `discrimination` is " +
      "the corrected point-biserial over exams (`r` from -1 to 1, weak below 0.2, good from 0.3, negative: the " +
      "stronger students do worse, check the key), with the exams and attempts behind it, or null when no exam " +
      "qualifies (ADR-042). `distractors`, on an " +
      "mcq question only, is the whole-percent share of students who picked each option (`correct` marks the " +
      "key) and of `none` (picked nothing), over `distractors.n` answers to the versions whose options are " +
      "the current ones; null below ten such answers, absent when the type has no distractor analysis or the " +
      "entry has no exam figures (ADR-043). `revisionTime` is a separate series: each " +
      "student's first try at the question in targeted revision, on a question they had already met and " +
      "whose key they could see: median and middle half (P25, P75) only, no mean, in whole seconds over " +
      "`revisionTime.n` students, or null below ten students " +
      "(ADR-039 §6b). `revisionTime` is not an exam time; never add it to a test's duration. Aggregates only: " +
      "no student, no individual grade.",
    input: z.object({ poolId: Id }),
    annotations: READ,
    run: (api, a) => api.get(`/pools/${a.poolId}/question-stats`),
  }),
];

export const classroomReads: Tool[] = [
  tool({
    name: "list_evaluations",
    title: "List the evaluations of a classroom",
    description: "The evaluations (exams, exercises, polls) of one classroom, with their state.",
    input: z.object({ classroomId: Id }),
    annotations: READ,
    run: (api, a) => api.get(`/classrooms/${a.classroomId}/evaluations`),
  }),

  tool({
    name: "get_evaluation",
    title: "Get an evaluation",
    description: "One evaluation: settings, schedule and its items (the questions it plays, with their points). " +
      "An item's `counting`: `normal`; `bonus`, left out of the total, its points can only lift a student (ADR-052); " +
      "`neutralized`, left out of the total and of every student's points (ADR-108).",
    input: z.object({ evaluationId: Id }),
    annotations: READ,
    run: (api, a) => api.get(`/evaluations/${a.evaluationId}`),
  }),

  tool({
    name: "get_journal",
    title: "Get the journal of a classroom",
    description:
      "A classroom's journal (its course documentation, held in Quiz or copied from a GitHub repository): " +
      "`mode` (null: the classroom has none), the `repository` of a GitHub-mode one with its last synchronisation, " +
      "the navigation tree, the pages students do not see yet (`hiddenPaths`: drafts, future `visible_from`), and " +
      "`files`, every page and asset with `updatedAt`, the last time its content changed. Read a page with get_journal_page.",
    input: z.object({ classroomId: Id }),
    annotations: READ,
    run: async (api, a) => ({
      ...(await api.get(`/classrooms/${a.classroomId}/journal`)),
      url: api.link(`/classrooms/${a.classroomId}/journal`),
    }),
  }),

  tool({
    name: "get_journal_page",
    title: "Get a page of a classroom's journal",
    description:
      "One page of a classroom's journal: its markdown source, its title, `updatedAt` (the last change of its " +
      "content), `draft` and `visibleFrom`, `hidden` (not served to students right now), its rendering `warnings`, " +
      "and in GitHub mode `editUrl`, where to edit it on github.com.",
    input: z.object({
      classroomId: Id,
      path: JournalPagePath.describe("The page's path in the journal, as get_journal's `files` lists it (`010-intro/README.md`)"),
    }),
    annotations: READ,
    run: async (api, a) => {
      const path = encodeJournalPath(a.path);
      // The rendered HTML says what the markdown says, at many times its size.
      const { html: _html, ...page } = await api.get(`/classrooms/${a.classroomId}/journal/pages/${path}`);
      return { ...page, url: api.link(`/classrooms/${a.classroomId}/journal/${path}`) };
    },
  }),

  tool({
    name: "get_classroom_insights",
    title: "Get the class insights of a classroom",
    description:
      "How a classroom's class is doing, as its staff read it (ADR-150): the gradebook's class mean and each " +
      "component's; each released exam's and project's distribution in date order (n, absences counted 1.0 as the " +
      `gradebook counts them, median, quartiles, min and max, pass share; a column of fewer than ${SMALL_FIGURE_MIN} grades ` +
      "is left out, everywhere); each exercise's take-up (who handed in, retook, practised after the due date); the drill's reach; " +
      "and `associations`, each effort signal (exercises handed in, retakes, practice attempts, drill days and " +
      "reviews) against an outcome (the mean, a component's mean, one exam) with its `n`, the students left out, " +
      "two groups split at the median and Spearman's `rho` from 15 pairs on. An association says what goes with " +
      "what in one small class, NEVER what causes what: word it so. No student row unless `students: true`. The " +
      "rows are PSEUDONYMOUS, under a four-character `handle` the teacher maps to a name on the classroom's " +
      "Statistics page (Grades tab): never try to re-identify a student, never ask for a name, never draft a " +
      "message to one student from them; a message " +
      "to the whole class built from the aggregates is fine. Rows need the course owner's unlock of this classroom " +
      "for THIS connection, given in the web app: while there is none, `students.state` is `locked` with an " +
      "`unlockUrl` — give it to the teacher, say only the course owner can unlock, and wait for them before asking " +
      "again. Unlocked, the rows come one page at a time, sorted by handle: pass `offset: next` for the following " +
      "page, which carries the rows only (`class` comes with the first page). Needs a seat on the course's staff: " +
      "404 otherwise. Give the teacher the returned `url` (the classroom's Statistics page, under its Grades tab).",
    input: z.object({
      classroomId: Id,
      students: z.boolean().optional().describe("true asks for the pseudonymous student rows, which need the owner's unlock."),
      offset: AssistantInsightsQuery.shape.offset.describe("The `next` of the previous page of rows; 0 by default."),
    }),
    annotations: READ,
    run: async (api, a) => ({
      ...(await api.get(`/classrooms/${a.classroomId}/insights/assistant`, { students: a.students ? "1" : undefined, offset: a.offset })),
      url: api.link(`/classrooms/${a.classroomId}/grades/insights`),
    }),
  }),
];

export const courseWrites: Tool[] = [
  tool({
    name: "create_course",
    title: "Create a course",
    description:
      "Creates a course with the teacher as its only staff member. `code` is the school's short " +
      "abbreviation (`FRA1`), a free label another course may share. Check `list_courses` first: " +
      "do not create a course that already exists (same name AND code).",
    input: CourseCreate,
    annotations: WRITE,
    run: (api, a) => api.post("/courses", a),
  }),

  tool({
    name: "create_classroom",
    title: "Create a classroom",
    description:
      "Creates a classroom (one class of students for one period, e.g. `Français 2026`) in a course. " +
      "Evaluations live in a classroom. `period` is a free label; `periodStart` and `periodEnd` date " +
      "it by month (both or neither), which keeps it in the teacher's sidebar only while it runs. " +
      "HEIG-VD semesters: autumn N = `N-09` to `(N+1)-01`, spring N = `N-02` to `N-07`. " +
      "Only an owner of the course may create one (`myRole` of list_courses); an assistant is refused " +
      "with 403 `owner_required`.",
    input: z.object({
      courseId: Id,
      ...ClassroomCreate.shape,
      periodStart: ClassroomCreate.shape.periodStart.describe(
        "First month of the period, `YYYY-MM` (e.g. `2026-09`); with `periodEnd`, or neither. Omitted = undated.",
      ),
      periodEnd: ClassroomCreate.shape.periodEnd.describe(
        "Last month of the period, `YYYY-MM` (e.g. `2027-01`), not before `periodStart`.",
      ),
    }).superRefine(checkPeriodMonths),
    annotations: WRITE,
    run: async (api, { courseId, ...body }) => {
      const room = await api.post(`/courses/${courseId}/classrooms`, body);
      return { ...room, url: api.link(`/classrooms/${room.id}`) };
    },
  }),

  tool({
    name: "create_pool",
    title: "Create a question pool",
    description:
      "Creates a pool owned by the teacher. Not published by default (`isPublic: false`); its visibility is then derived from who has access. Link it to a course with " +
      "`link_pool_to_course` before using its questions in that course's evaluations.",
    input: PoolCreate,
    annotations: WRITE,
    run: async (api, a) => {
      const pool = await api.post("/pools", a);
      return { ...pool, url: api.link(`/pools/${pool.id}`) };
    },
  }),

  tool({
    name: "link_pool_to_course",
    title: "Link a pool to a course",
    description:
      "Makes a pool's questions available to a course's evaluations. Keeps the pools already linked, each in its mode. Idempotent. " +
      "`mode: \"edit\"` (the default) makes the whole course staff contributors of the pool, so it needs the contributor " +
      "or owner role on it: otherwise 403 `pool_link_forbidden`. `mode: \"read\"` leaves the staff readers: use it for a " +
      "colleague's PUBLIC pool, which any course owner may link without subscribing (a pool that is not public is " +
      "refused with 409 `pool_not_public`). A link already there keeps its mode unless this call asks for a stronger one. " +
      "Only an owner of the course may link (`myRole` of list_courses); an assistant is refused with 403 `owner_required`.",
    input: z.object({ courseId: Id, poolId: Id, mode: CoursePoolMode.default("edit") }),
    annotations: { ...WRITE, idempotentHint: true },
    run: async (api, a) => {
      const course = await api.get(`/courses/${a.courseId}`);
      const links = new Map<string, string>(course.pools.map((p: { id: string; mode: string }) => [p.id, p.mode]));
      links.set(a.poolId, a.mode);
      return api.put(`/courses/${a.courseId}/pools`, {
        pools: [...links].map(([poolId, mode]) => ({ poolId, mode })),
      });
    },
  }),

  tool({
    name: "create_category",
    title: "Create a category",
    description: "Creates a category (a folder) in a pool, optionally under a parent category.",
    input: z.object({ poolId: Id, name: z.string().trim().min(1).max(200), parentId: Id.nullable().optional() }),
    annotations: WRITE,
    run: (api, { poolId, ...body }) => api.post(`/pools/${poolId}/categories`, body),
  }),
];
