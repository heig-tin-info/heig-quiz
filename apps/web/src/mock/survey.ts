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
 * of each type and 9 of its 20 students' answers sent, a second open one
 * the student persona has sent, and a closed one with 18 responses.
 * Without it the Activities show no survey and the routes answer the 404
 * of a platform with surveys off, as the server does.
 *
 * The student's side (F-SURV-15, F-SURV-16): the cards of the home and the
 * classroom page ({@link studentSurveyCards}), one survey's page and its
 * two writes, as the student view serves them — the reader is the student
 * persona, a teacher in the student view (a preview) or, under
 * `?impersonating=1`, an impersonation session, which reads no answers and
 * is told whether the student sent, never whether they saved.
 * The required and shape rules are the domain's, as on the server.
 */
import type {
  StudentSurvey,
  StudentSurveyActivityCard,
  SurveyActivitySummary,
  SurveyAnswerSet,
  SurveyDetail,
  SurveyItem,
  SurveyPatch,
} from "@quiz/contracts";
import { hasAnswerableItem, missingRequiredItems, surveyAnswerSetProblems, surveyDatesRefusal, type StudentActivityGroup } from "@quiz/domain";

import { courses, rooms, studentRooms } from "./org";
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
seed("s5", { title: "Bilan du laboratoire 3", state: "open", comments: "never", items: ITEMS.slice(0, 3), opensAt: iso(-3 * D), closesAt: iso(4 * D), createdAt: iso(-4 * D) }, 12);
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

// ------------------------------------------------------------ the student's

/** The student persona's own row of each open survey (§12): its answers, and whether it was sent. */
const MINE = new Map<string, { answers: SurveyAnswerSet; sent: boolean }>([
  ["s5", { answers: { pace: { point: 3 }, labs: { notApplicable: true } }, sent: true }],
]);
/** Closed surveys the persona had sent: the participation the close keeps, never the answers. */
const SENT_BEFORE_CLOSE = new Set(["s4"]);

/** Who reads, as `surveyReader` says (§8): an impersonation, a staff member's preview, or the student. */
const reader = (): StudentSurvey["reader"] => (flags.impersonating ? "impersonation" : role === "student" ? "student" : "preview");

/** Surveys off: the 404 of a route that does not exist. A draft is no survey to a student. */
function studentSurveyOr404(id: string): MockSurvey {
  if (!flags.surveys) throw new MockError(404, "Not found");
  const s = SURVEYS.get(id);
  if (!s || s.detail.state === "draft" || !studentRooms().some((r) => r.id === s.detail.classroomId)) throw new MockError(404, "Not found");
  return s;
}

/** Where the reader's answers stand: none for a preview (§8). */
/** Where the answers stand, as the reader is told (§8): a preview nothing, an impersonation whether sent. */
function standing(s: MockSurvey): { sent: boolean | null; started: boolean | null } {
  const who = reader();
  if (who === "preview") return { sent: null, started: null };
  const mine = MINE.get(s.detail.id);
  const sent = s.detail.state === "closed" ? SENT_BEFORE_CLOSE.has(s.detail.id) : (mine?.sent ?? false);
  if (who === "impersonation") return { sent, started: null };
  return { sent, started: s.detail.state === "open" && mine !== undefined && !mine.sent };
}

function cardOf(s: MockSurvey): StudentSurveyActivityCard {
  const d = s.detail;
  const room = rooms.find((r) => r.id === d.classroomId)!;
  const course = courses.find((c) => c.id === room.courseId);
  return {
    kind: "survey",
    id: d.id,
    classroomId: d.classroomId,
    classroomName: room.name,
    courseCode: course?.code ?? "",
    title: d.title,
    state: d.state as StudentSurveyActivityCard["state"],
    opensAt: d.opensAt,
    closesAt: d.closesAt,
    ...standing(s),
  };
}

const GROUP = { scheduled: "upcoming", open: "open", closed: "past" } as const satisfies Record<StudentSurveyActivityCard["state"], StudentActivityGroup>;

/** The survey cards of the student's home or of one classroom's page, by group: none while surveys are off. */
export function studentSurveyCards(classroomId?: string): Record<StudentActivityGroup, StudentSurveyActivityCard[]> {
  const out: Record<StudentActivityGroup, StudentSurveyActivityCard[]> = { open: [], upcoming: [], past: [] };
  if (!flags.surveys) return out;
  const mine = new Set(studentRooms().map((r) => r.id));
  for (const s of SURVEYS.values()) {
    const d = s.detail;
    if (d.state === "draft" || !mine.has(d.classroomId) || (classroomId !== undefined && d.classroomId !== classroomId)) continue;
    const card = cardOf(s);
    out[GROUP[card.state]].push(card);
  }
  return out;
}

function studentSurvey(s: MockSurvey): StudentSurvey {
  const d = s.detail;
  const who = reader();
  const open = d.state === "open";
  const { kind: _kind, courseCode: _code, ...card } = cardOf(s);
  return {
    ...card,
    reader: who,
    comments: d.comments,
    items: open ? d.items : null,
    answers: open && who === "student" ? (MINE.get(d.id)?.answers ?? {}) : null,
    canAnswer: open && who === "student",
  };
}

on("GET", "/app/api/student/classrooms/:id/surveys", (m) => {
  if (!flags.surveys) throw new MockError(404, "Not found");
  const id = m.groups!.id!;
  if (!studentRooms().some((r) => r.id === id)) throw new MockError(404, "Not found");
  const cards = studentSurveyCards(id);
  return [...cards.open, ...cards.upcoming, ...cards.past].map(({ kind: _k, classroomName: _n, courseCode: _c, ...card }) => card);
});

on("GET", "/app/api/student/surveys/:id", (m) => studentSurvey(studentSurveyOr404(m.groups!.id!)));

/** The student's write, as `saveAnswers` decides it (§12): the reader, the state, the shape, then the required items. */
function write(send: boolean) {
  return (m: RegExpMatchArray, body: Record<string, unknown>) => {
    const s = studentSurveyOr404(m.groups!.id!);
    const who = reader();
    if (who === "impersonation") throw refuse(403, "impersonation_read_only", "read only");
    if (who === "preview") throw refuse(403, "preview_only", "a preview sends nothing");
    if (s.detail.state !== "open") throw refuse(410, "survey_closed", "the survey is closed");
    const answers = (body.answers ?? {}) as SurveyAnswerSet;
    const problems = surveyAnswerSetProblems(s.detail.items, answers);
    if (problems.length > 0) throw refuse(422, "answers_invalid", "answers invalid", { problems });
    const sent = MINE.get(s.detail.id)?.sent ?? false;
    const missing = missingRequiredItems(s.detail.items, answers);
    if ((send || sent) && missing.length > 0) throw refuse(422, "missing_required", "a required item is unanswered", { items: missing });
    if (send && !sent) s.sent += 1;
    MINE.set(s.detail.id, { answers, sent: sent || send });
    return studentSurvey(s);
  };
}
on("PUT", "/app/api/student/surveys/:id/answers", write(false));
on("POST", "/app/api/student/surveys/:id/send", write(true));
