import { z } from "zod";
import { CriterionGradeWrite, ProjectCreate } from "@quiz/contracts";
import { type Api, type Tool, tool, READ, WRITE, Id } from "./tool.js";

/** The web page of a project's repository (ADR-137). */
const repoLink = (api: Api, projectId: string, repoId: string) => api.link(`/projects/${projectId}/repos/${repoId}`);

/** One repository's grading under its handle (ADR-022 §C, addendum of 2026-11-29), with its page's `url`. */
async function maskedRepo(api: Api, projectId: string, repoId: string) {
  return { ...(await api.get(`/projects/${projectId}/grading/handles/${repoId}`)), url: repoLink(api, projectId, repoId) };
}

/**
 * `create_project`'s fields: `ProjectCreate`'s, publication left out — a
 * project made here is a draft published by MANUAL publication only, from
 * the web app (ADR-022, addendum of 2026-10-13).
 */
const { publishMode: _publishMode, startAt: _startAt, ...ProjectDraftFields } = ProjectCreate.shape;

export const projectTools: Tool[] = [
  // --- GitHub projects (F-PROJ; ADR-022, addendum of 2026-10-13) ----------

  tool({
    name: "list_projects",
    title: "List the GitHub projects of a classroom",
    description:
      "The GitHub projects (labs handed out as one repository per student or group) of a classroom, drafts " +
      "included, with their state (`draft`, `scheduled` — announced, opening at its start —, `published`, `locked`) and deadline. " +
      "Check it before `create_project`, so nothing is created twice. " +
      "Needs a seat on the course's staff: 404 otherwise.",
    input: z.object({ classroomId: Id }),
    annotations: READ,
    feature: "github",
    run: async (api, a) => {
      return (await api.get(`/classrooms/${a.classroomId}/projects`)).map((p: { id: string }) => ({
        ...p,
        url: api.link(`/projects/${p.id}`),
      }));
    },
  }),

  tool({
    name: "list_project_sources",
    title: "List the source repositories a project may hand out",
    description:
      "The repositories of the classroom's GitHub organization that a project may use as its source (`sourceRepo` " +
      "of `create_project`), with their default branch; students' repositories are left out. A classroom not " +
      "connected to an organization is refused.",
    input: z.object({ classroomId: Id }),
    annotations: READ,
    feature: "github",
    run: async (api, a) => {
      return api.get(`/classrooms/${a.classroomId}/projects/sources`);
    },
  }),

  tool({
    name: "create_project",
    title: "Create a GitHub project",
    description:
      "Creates a GitHub project in a classroom as a DRAFT: nothing reaches the students until the teacher " +
      "publishes it from the web app (manual publication only; the deadline is `deadlineAt`, an ISO date-time, " +
      "or `durationMinutes` counted from the publication — exactly one of them). `sourceRepo` is a name from " +
      "`list_project_sources`; `branches` defaults to its default branch. Creating it ALREADY builds the " +
      "project's distribution repository in the classroom's GitHub organization (a copy of the source, never " +
      "deleted by Quiz), so check `list_projects` first and do not create the same project twice. Needs a seat " +
      "on the course's staff: 404 otherwise.",
    // The contract's cross-field rules (a deadline or a duration, the group set) are the route's: its 400 comes back.
    input: z.object({ classroomId: Id, ...ProjectDraftFields }).strict(),
    annotations: WRITE,
    feature: "github",
    run: async (api, { classroomId, ...body }) => {
      const project = await api.post(`/classrooms/${classroomId}/projects`, { ...body, publishMode: "manual" });
      return { ...project, url: api.link(`/projects/${project.id}`) };
    },
  }),

  // --- Grading a project by criteria (ADR-106 §8; ADR-022, addendum of 2026-11-10)

  tool({
    name: "get_project_grading",
    title: "Read a project's grading by criteria",
    description:
      "The grading screen of a GitHub project graded by criteria: for each student or group repository (its " +
      "`id`, its `label` and the `url` of its page), every criterion of `criteria.yml` with its description, `max` " +
      "(negative for a penalty), `bonus`, current `points` (null without a row), `state`, `source` (`auto` from " +
      "the CI, `llm`, `manual`), `rationale` and `reason`; the last evidence (target sha, tests) and the " +
      "repository's validation (`missing`: the criteria nobody graded yet). A repository is never named: its " +
      "`label` is its student's HANDLE, a four-character code, or a group's members' handles (`[student]` for a " +
      "member who holds no student seat in the classroom); the teacher maps a handle to a person on the classroom's " +
      "Statistics page of the web app (Grades tab), and each repository's `url` opens its page in Quiz, which shows whose it is: " +
      "hand the teacher that link. Names in a rationale or a comment come masked as `[student]`. Never ask for, " +
      "guess nor write a student's name. Pass `repoId` for one " +
      "repository only. `409 not_criteria` for a project not graded by criteria. Needs a seat on the course's " +
      "staff: 404 otherwise.",
    input: z.object({ projectId: Id, repoId: Id.optional() }),
    annotations: READ,
    feature: "github",
    run: async (api, a) => {
      if (a.repoId) return maskedRepo(api, a.projectId, a.repoId);
      const view = await api.get(`/projects/${a.projectId}/grading/handles`);
      return {
        ...view,
        repos: view.repos.map((r: { id: string }) => ({ ...r, url: repoLink(api, a.projectId, r.id) })),
        url: api.link(`/projects/${a.projectId}`),
      };
    },
  }),

  tool({
    name: "grade_criterion",
    title: "Propose the points of one criterion",
    description:
      "Writes a teacher's points for one criterion of one repository of a project graded by criteria (`criterionId` " +
      "and `repoId` from `get_project_grading`), as a PROPOSAL: it replaces the criterion's current row, and the " +
      "teacher validates it from the grading screen — this tool never validates nor releases anything. `points` " +
      "lies in `[0, max]`, `[max, 0]` for a penalty, `[0, bonus]` for a bonus (`422 points_out_of_range`). The " +
      "student sees it AT ONCE on their project page, as indicative points with the `rationale` (like the CI's " +
      "and the LLM's proposals): plain text, factual, addressed to them with \"vous\" in French, never naming " +
      "anyone; none given keeps the current one. On a released project it replaces a validated row until the teacher releases again. `409 not_frozen` before the repository's " +
      "definitive freeze. Needs the owner or assistant role on the course, the owner's alone once the project is released (`403 owner_required`). " +
      "REFUSED on a criterion a student contests (an open contestation, `list_contestations`): `409 criterion_contested` — " +
      "propose its answer with `propose_contestation_resolution` instead, which the owner confirms. Answers the repository's " +
      "criteria as `get_project_grading` reads them, under its handle.",
    input: z
      .object({ projectId: Id, repoId: Id, criterionId: z.string().min(1).max(300), ...CriterionGradeWrite.shape })
      .strict(),
    annotations: { ...WRITE, idempotentHint: true },
    feature: "github",
    run: async (api, { projectId, repoId, criterionId, ...body }) => {
      // The route answers the staff's entry, which names the student: the tool answers the handles' read instead.
      await api.put(`/projects/${projectId}/repos/${repoId}/criteria/${encodeURIComponent(criterionId)}`, body);
      return maskedRepo(api, projectId, repoId);
    },
  }),
];
