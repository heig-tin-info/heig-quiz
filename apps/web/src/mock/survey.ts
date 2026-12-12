/**
 * 5e. The surveys (ADR-153): a classroom's surveys as the staff's lists read
 * them (`SurveyActivitySummary`), one survey's page (`SurveyDetail`) and
 * every write it makes — the edits (`PATCH`), schedule, publish, close,
 * duplicate and delete. The two reads are parsed with their schemas by
 * `behaviour.test.ts` under the flag (`contract.test.ts` runs without it, so
 * it lists them as unchecked). The Activities section's rows are added by `poll.ts`, which serves
 * `GET /activities`, through {@link surveyActivities}.
 *
 * Scene flag `?surveys=1`: surveys are on (`session.ts`'s public
 * configuration), and PRG1-2026 (`r1`) has one survey in each state — an
 * empty draft, a scheduled one opening tomorrow, an open one with one item
 * of each type and 9 of its 20 students' answers sent, and a closed one
 * with 18 responses. Without it the Activities show no survey and the
 * routes answer the 404 of a platform with surveys off, as the server does.
 */
import type { SurveyActivitySummary, SurveyDetail, SurveyItem, SurveyPatch } from "@quiz/contracts";
import { hasAnswerableItem, surveyDatesRefusal } from "@quiz/domain";

import { courses, rooms } from "./org";
import { D, flags, H, iso, MockError, nextId, on, refuse, role } from "./runtime";

/** One item of each type (§3), the scale on the pace preset, the choice with "Other". */
const ITEMS: SurveyItem[] = [
  { id: "welcome", type: "intro", markdown: "Merci de prendre cinq minutes. Vos réponses aident à ajuster la suite du cours." },
  { id: "pace", type: "scale", prompt: "Le rythme des séances", preset: "pace", comment: true, notApplicable: false, required: true },
  { id: "labs", type: "scale", prompt: "Les laboratoires vous aident à comprendre la matière.", preset: "agreement", comment: false, notApplicable: true, required: false },
  {
    id: "topics",
    type: "choice",
    prompt: "Quels sujets revoir avant l'examen ?",
    multiple: true,
    options: [
      { id: "ptr", label: "Pointeurs" },
      { id: "rec", label: "Récursivité" },
      { id: "mem", label: "Allocation dynamique" },
    ],
    other: true,
    required: false,
  },
  { id: "remarks", type: "text", prompt: "Une remarque pour l'équipe enseignante ?", maxLength: 1000, required: false },
];

interface MockSurvey {
  detail: SurveyDetail;
  /** Sent so far (open) or responses kept (closed). */
  sent: number;
}

const SURVEYS = new Map<string, MockSurvey>();

function seed(id: string, over: Partial<SurveyDetail>, sent = 0): void {
  SURVEYS.set(id, {
    sent,
    detail: {
      id,
      classroomId: "r1",
      title: "Questionnaire",
      state: "draft",
      comments: "never",
      opensAt: null,
      closesAt: null,
      createdAt: iso(-10 * D),
      updatedAt: iso(-D),
      items: [],
      participation: null,
      ...over,
    },
  });
}

seed("s1", { title: "Retour sur les laboratoires", createdAt: iso(-H) });
seed("s2", {
  title: "Mi-semestre",
  state: "scheduled",
  comments: "picked",
  items: ITEMS,
  opensAt: iso(D),
  closesAt: iso(8 * D),
  createdAt: iso(-2 * D),
});
seed("s3", { title: "Retour sur le rythme", state: "open", comments: "all", items: ITEMS, opensAt: iso(-2 * D), closesAt: iso(3 * D), createdAt: iso(-5 * D) }, 9);
seed("s4", { title: "Début de semestre", state: "closed", items: ITEMS.slice(0, 3), opensAt: iso(-30 * D), closesAt: iso(-23 * D), createdAt: iso(-32 * D) }, 18);

const seatsOf = (classroomId: string) => (rooms.find((r) => r.id === classroomId)?.roster ?? []).filter((s) => !s.staff && s.status === "claimed").length;

/** The page's survey: §14's count from the opening on, never before. */
function detailOf(s: MockSurvey): SurveyDetail {
  const { detail } = s;
  const counted = detail.state === "open" || detail.state === "closed";
  return { ...detail, participation: counted ? { sent: s.sent, seats: seatsOf(detail.classroomId) } : null };
}

/** The Activities rows of every survey of a classroom that is not archived. */
export function surveyActivities(): SurveyActivitySummary[] {
  if (!flags.surveys) return [];
  return [...SURVEYS.values()].flatMap((s): SurveyActivitySummary[] => {
    const d = detailOf(s);
    const room = rooms.find((r) => r.id === d.classroomId);
    if (!room || room.archivedAt !== null) return [];
    const course = courses.find((c) => c.id === room.courseId);
    return [
      {
        kind: "survey",
        id: d.id,
        title: d.title,
        state: d.state,
        classroom: { id: room.id, name: room.name, courseCode: course?.code ?? "" },
        opensAt: d.opensAt,
        closesAt: d.closesAt,
        participation: d.participation,
      },
    ];
  });
}

/** Surveys off, or not the staff: the 404 of a route that does not exist. */
function guard(): void {
  if (!flags.surveys || role === "student") throw new MockError(404, "Not found");
}

function surveyOr404(id: string): MockSurvey {
  guard();
  const s = SURVEYS.get(id);
  if (!s) throw new MockError(404, "Not found");
  return s;
}

const touch = (s: MockSurvey, over: Partial<SurveyDetail>) => {
  s.detail = { ...s.detail, ...over, updatedAt: new Date().toISOString() };
  return detailOf(s);
};

/** The server's date rule for `state`, on the stored dates. */
function requireDates(s: MockSurvey, state: "scheduled" | "open") {
  const at = (v: string | null) => (v === null ? null : new Date(v));
  const refusal = surveyDatesRefusal(state, { opensAt: at(s.detail.opensAt), closesAt: at(s.detail.closesAt) }, new Date());
  if (refusal) throw refuse(422, refusal, refusal);
}

on("GET", "/app/api/classrooms/:id/surveys", (m) => {
  guard();
  const id = m.groups!.id!;
  if (!rooms.some((r) => r.id === id)) throw new MockError(404, "Not found");
  return surveyActivities().filter((s) => s.classroom.id === id);
});

on("POST", "/app/api/classrooms/:id/surveys", (m, body) => {
  guard();
  const classroomId = m.groups!.id!;
  const id = nextId("s");
  seed(id, { classroomId, title: String(body.title), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  return detailOf(SURVEYS.get(id)!);
});

on("GET", "/app/api/surveys/:id", (m) => detailOf(surveyOr404(m.groups!.id!)));

on("PATCH", "/app/api/surveys/:id", (m, body) => {
  const s = surveyOr404(m.groups!.id!);
  const patch = body as SurveyPatch;
  if (s.detail.state === "closed") throw refuse(409, "survey_frozen", "frozen");
  if (s.detail.state === "open" && Object.keys(patch).some((k) => k !== "closesAt")) throw refuse(409, "survey_frozen", "frozen");
  const over: Partial<SurveyDetail> = {};
  if (patch.title !== undefined) over.title = patch.title;
  if (patch.items !== undefined) over.items = patch.items;
  if (patch.comments !== undefined) over.comments = patch.comments;
  if (patch.opensAt !== undefined) over.opensAt = patch.opensAt;
  if (patch.closesAt !== undefined) over.closesAt = patch.closesAt;
  const before = s.detail;
  s.detail = { ...s.detail, ...over };
  if (s.detail.state !== "draft") {
    try {
      requireDates(s, s.detail.state === "open" ? "open" : "scheduled");
    } catch (e) {
      s.detail = before;
      throw e;
    }
  }
  return touch(s, {});
});

on("POST", "/app/api/surveys/:id/schedule", (m) => {
  const s = surveyOr404(m.groups!.id!);
  if (s.detail.state !== "draft") throw refuse(409, "wrong_state", "wrong state");
  if (!hasAnswerableItem(s.detail.items)) throw refuse(409, "no_items", "no items");
  requireDates(s, "scheduled");
  return touch(s, { state: "scheduled" });
});

on("POST", "/app/api/surveys/:id/publish", (m) => {
  const s = surveyOr404(m.groups!.id!);
  if (s.detail.state !== "draft" && s.detail.state !== "scheduled") throw refuse(409, "wrong_state", "wrong state");
  if (!hasAnswerableItem(s.detail.items)) throw refuse(409, "no_items", "no items");
  requireDates(s, "open");
  return touch(s, { state: "open", opensAt: new Date().toISOString() });
});

on("POST", "/app/api/surveys/:id/close", (m) => {
  const s = surveyOr404(m.groups!.id!);
  if (s.detail.state !== "open") throw refuse(409, "wrong_state", "wrong state");
  return touch(s, { state: "closed", closesAt: new Date().toISOString() });
});

on("POST", "/app/api/surveys/:id/duplicate", (m, body) => {
  const s = surveyOr404(m.groups!.id!);
  const id = nextId("s");
  const classroomId = typeof body.classroomId === "string" ? body.classroomId : s.detail.classroomId;
  seed(id, {
    classroomId,
    title: s.detail.title,
    items: s.detail.items,
    comments: s.detail.comments,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  return detailOf(SURVEYS.get(id)!);
});

on("DELETE", "/app/api/surveys/:id", (m) => {
  surveyOr404(m.groups!.id!);
  SURVEYS.delete(m.groups!.id!);
  return undefined;
});
