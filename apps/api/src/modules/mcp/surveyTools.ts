import { z } from "zod";
import { AssistantSurveyCreate, AssistantSurveyPatch, SurveyItems, SurveySchedule } from "@quiz/contracts";
import { ToolRefusal, type Api, type Tool, tool, READ, WRITE, Id } from "./tool.js";

/**
 * What every survey tool says of a survey (ADR-153, §25 amended 2026-12-12):
 * an anonymous questionnaire, and what an assistant never reads.
 */
const SURVEY_MEANING =
  "A survey is an anonymous QUESTIONNAIRE of a classroom (« questionnaire » in French, never « sondage »; not a " +
  "live poll): its students answer it on their own between its opening and its close, and the teaching staff never " +
  "learn who answered what. An assistant reads its definition only — title, state, dates, items, comments setting — " +
  "never its answers, how many answered, the rate, the results nor the comments, and changes only a `draft` or a " +
  "`scheduled` survey; publishing it now, moving an open survey's close, closing, duplicating and deleting are the " +
  "teacher's, in the web app.";

/** A survey's items, as the tools take them: the contract's, worded for the model. */
const SurveyItemsInput = SurveyItems.describe(
  "The whole list of items, in order (it replaces the current one). Each has a stable `id` (letters, digits, `_`, " +
    "`-`, unique in the survey) and a `type`: `scale` (`prompt`, `preset` faces|satisfaction|agreement|pace with " +
    "fixed labels, or `custom` with exactly five `labels` and an optional `reading` diverging|centered; `comment`, " +
    "`notApplicable`, `required` booleans), `choice` (`prompt`, `multiple`, `options` [{id, label}] with unique ids, " +
    "`other` for a free \"Other\", `required`), `text` (`prompt`, `maxLength` up to 2000: a few lines, `required`) " +
    "or `intro` (`markdown` shown between items, asks nothing). Every item is optional unless `required`. Ask what " +
    "the teacher wants to learn; never ask for a name or anything that identifies a student.",
);

/** What a token writes is the contract's (`AssistantSurveyCreate`, `AssistantSurveyPatch`); the tools only word it. */
const assistantWords = {
  items: SurveyItemsInput.optional(),
  comments: AssistantSurveyCreate.shape.comments.describe(
    "What the class may see of the students' comments after the close: `never` (the default) or `picked` (only " +
      "those the teacher picks). `all` is set in the web app only.",
  ),
};

/** A survey as a tool answers it: the route's, with the web app's page. */
const surveyOut = (api: Api, survey: { id: string }) => ({ ...survey, url: api.link(`/surveys/${survey.id}`) });

export const surveyTools: Tool[] = [
  // --- Surveys (ADR-153 §25, amended 2026-12-12) ----------------------------

  tool({
    name: "list_surveys",
    title: "List a classroom's surveys",
    description:
      `${SURVEY_MEANING} Lists a classroom's surveys (\`classroomId\` from \`get_course\`), newest first: id, title, ` +
      "state (`draft`, `scheduled`, `open`, `closed`), opening and close dates, and each one's `url` in the web app. " +
      "Never a count of answers. Needs a seat on the course's staff: 404 otherwise.",
    input: z.object({ classroomId: Id }),
    annotations: READ,
    feature: "surveys",
    run: async (api, { classroomId }) => {
      const surveys = (await api.get(`/classrooms/${classroomId}/surveys`)) as { id: string }[];
      return { surveys: surveys.map((survey) => surveyOut(api, survey)) };
    },
  }),

  tool({
    name: "get_survey",
    title: "Read a survey's definition",
    description:
      `${SURVEY_MEANING} Reads one survey: title, state, dates, comments setting, its items in order, \`updatedAt\` ` +
      "(what `schedule_survey` asks for) and its `url`. Never its answers nor any count. Needs a seat on the " +
      "course's staff: 404 otherwise.",
    input: z.object({ surveyId: Id }),
    annotations: READ,
    feature: "surveys",
    run: async (api, { surveyId }) => surveyOut(api, await api.get(`/surveys/${surveyId}`)),
  }),

  tool({
    name: "create_survey",
    title: "Create a survey as a draft",
    description:
      `${SURVEY_MEANING} Creates a survey in a classroom as a DRAFT, without dates: nothing reaches the students. ` +
      "Look first with `list_surveys`, so that it is not created twice. Dates are set only by `schedule_survey`. " +
      "Give the teacher the returned `url`. Needs a seat on the course's staff: 404 otherwise.",
    input: AssistantSurveyCreate.extend({ classroomId: Id, ...assistantWords }),
    annotations: WRITE,
    feature: "surveys",
    run: async (api, { classroomId, ...body }) => surveyOut(api, await api.post(`/classrooms/${classroomId}/surveys`, body)),
  }),

  tool({
    name: "update_survey",
    title: "Edit a draft or scheduled survey",
    description:
      `${SURVEY_MEANING} Changes a survey's \`title\`, \`items\` (the whole list, replaced) or \`comments\` setting, ` +
      "only while it is a `draft`, or `scheduled` with its opening an hour away or more; never its dates nor its " +
      "state (`schedule_survey` sets the dates). A scheduled survey keeps at least one item that asks something. " +
      "Refused for an open or a closed survey (`409 wrong_state`), within the hour before its opening (`409 " +
      "opening_near`); a scheduled survey's edit needs the consent that names surveys (`403 consent_required`: the " +
      "teacher reconnects the assistant or makes a new token). A scheduled survey's edit needs the `updatedAt` you " +
      "read with `get_survey` (`409 survey_stale` if it changed since: read it again and show the teacher what " +
      "changed); the teacher, and the survey's creator, are notified of it. Relay a refusal's `message` to the " +
      "teacher. Returns the survey and its `url`.",
    input: AssistantSurveyPatch.extend({
      surveyId: Id,
      ...assistantWords,
      updatedAt: AssistantSurveyPatch.shape.updatedAt.describe(
        "The survey's `updatedAt` as you last read it: required on a scheduled survey, checked whenever given.",
      ),
    }),
    annotations: { ...WRITE, idempotentHint: true },
    feature: "surveys",
    run: async (api, { surveyId, ...body }) => {
      const { updatedAt: _read, ...fields } = body;
      if (Object.values(fields).every((v) => v === undefined)) throw new ToolRefusal("Nothing to change: pass a title, items or comments.");
      return surveyOut(api, await api.patch(`/surveys/${surveyId}`, body));
    },
  }),

  tool({
    name: "schedule_survey",
    title: "Schedule a survey's opening",
    description:
      `${SURVEY_MEANING} Schedules a draft survey, or moves a scheduled one, to open at \`opensAt\` and close at ` +
      "`closesAt` (ISO date-times with their offset): the classroom's students are notified when it opens and " +
      "answer it until it closes. Call it ONLY once " +
      "the teacher has said, in this conversation, to schedule it with these dates. The opening is at least one " +
      "hour after now, by the server's clock (`422 opens_too_soon`), and the close after it; the survey needs an item " +
      "that asks something. Pass the `updatedAt` you read with `get_survey`: if the survey changed since, it is " +
      "refused `409 survey_stale` — read it again and show the teacher what changed. The teacher is notified, with " +
      "the link, and so is the survey's creator; they can still change or delete it in the web app until it opens. " +
      "Never for an open or a closed survey, nor within the hour before a scheduled one's opening. Needs the consent that names surveys: an " +
      "older one is refused `403 consent_required` (the teacher reconnects the assistant or makes a new token). " +
      "Relay a refusal's `message`; give the teacher the returned `url`.",
    input: z.object({ surveyId: Id, ...SurveySchedule.shape }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    feature: "surveys",
    run: async (api, { surveyId, ...at }) => surveyOut(api, await api.post(`/surveys/${surveyId}/schedule`, at)),
  }),
];
