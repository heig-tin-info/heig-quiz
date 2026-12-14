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
 * The results (F-SURV-09, F-SURV-10): the closed survey's detached rows
 * and free texts ({@link DETACHED}), read through the domain's own rule
 * (`surveyResults`, `surveyPresentation`) as the server reads them, and a
 * text's mark; a second closed survey has three responses, under the
 * minimum. The export's four files are plain links the mock does not
 * serve.
 *
 * The AI analysis (§22, F-SURV-35 to 38): the closed survey has one,
 * written two hours ago; asked again, it runs for four seconds and the
 * stub's text replaces it. The survey under the minimum offers none.
 *
 * The class synthesis (§22, 2026-12-13, F-SURV-26 to 29): the closed
 * survey shows two texts, too few to offer one. Under `?synthesis=1` it
 * shows six and has a synthesis on the presentation, which a text hidden
 * withdraws and a text shown since leaves standing; asked again, it runs
 * four seconds and comes back off the presentation. `?synthesisfail=1`:
 * the same six texts and a run that failed; `?synthesisnever=1`: the
 * survey shows the class no text.
 *
 * The student's side (F-SURV-15, F-SURV-16): the cards of the home and the
 * classroom page ({@link studentSurveyCards}), one survey's page and its
 * two writes, as the student view serves them — the reader is the student
 * persona, a teacher in the student view (a preview) or, under
 * `?impersonating=1`, an impersonation session, which reads no answers and
 * is told whether the student sent, never whether they saved.
 * The required and shape rules are the domain's, as on the server.
 */
import {
  SurveyPatch,
  type StudentSurvey,
  type SurveyAnalysisView,
  type SurveyPresentation,
  type SurveySynthesisView,
  type StudentSurveyActivityCard,
  type SurveyActivitySummary,
  type SurveyAnswerSet,
  type SurveyDetail,
  type SurveyItem,
} from "@quiz/contracts";
import {
  hasAnswerableItem,
  missingRequiredItems,
  surveyAnswerSetProblems,
  surveyDatesRefusal,
  surveyPresentation,
  surveyAnalysisOffer,
  surveyAnalysisOfferOf,
  surveyResults,
  synthesisStands,
  type StudentActivityGroup,
  type SurveyResponse,
  type SurveyTextResult,
} from "@quiz/domain";

import { courses, rooms, studentRooms } from "./org";
import { D, flags, H, iso, MockError, MockPayload, nextId, on, refuse, role } from "./runtime";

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

/**
 * The answering survey's items: `ITEMS` with two more statements on the
 * agreement scale after the labs' one, then a text and a pair of faces
 * with "Not applicable", so that the student's page shows two grids and
 * two sections (ADR-153 §3, §4, amended 2026-12-14).
 */
const GRID_ITEMS: SurveyItem[] = [
  ...ITEMS.slice(0, 3),
  { id: "slides", type: "scale", prompt: "Les supports de cours sont clairs.", preset: "agreement", comment: false, notApplicable: true, required: false },
  { id: "returns", type: "scale", prompt: "Les retours sur les exercices arrivent à temps.", preset: "agreement", comment: false, notApplicable: true, required: true },
  { id: "feeling", type: "intro", markdown: "Et maintenant, votre ressenti." },
  { id: "moodLecture", type: "scale", prompt: "Comment vous sentez-vous en cours ?", preset: "faces", comment: false, notApplicable: true, required: false },
  { id: "moodLab", type: "scale", prompt: "Comment vous sentez-vous en laboratoire ?", preset: "faces", comment: false, notApplicable: true, required: false },
  ...ITEMS.slice(3),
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
seed("s3", { title: "Retour sur le rythme", state: "open", comments: "all", items: GRID_ITEMS, opensAt: iso(-2 * D), closesAt: iso(3 * D), createdAt: iso(-5 * D) }, 9);
seed("s5", { title: "Bilan du laboratoire 3", state: "open", comments: "never", items: ITEMS.slice(0, 3), opensAt: iso(-3 * D), closesAt: iso(4 * D), createdAt: iso(-4 * D) }, 12);
seed("s4", { title: "Début de semestre", state: "closed", comments: "picked", items: ITEMS, opensAt: iso(-30 * D), closesAt: iso(-23 * D), createdAt: iso(-32 * D) }, 18);
seed("s6", { title: "Bilan du projet", state: "closed", comments: "all", items: ITEMS.slice(0, 3), opensAt: iso(-20 * D), closesAt: iso(-14 * D), createdAt: iso(-21 * D) }, 3);

/** A row's answers, item by item: a point, "na" for not applicable, a choice's options (`+` for "Other"), or nothing. */
type Row = [pace: number | null, labs: number | "na" | null, topics: string | null];

/** The 18 responses of `s4`, in no order of sending (the server reads them by their random ids). */
const S4_ROWS: Row[] = [
  [3, 4, "ptr"], [3, 5, "ptr rec"], [4, 4, "mem"], [3, 3, "ptr +"], [2, 4, "rec"], [3, "na", "ptr mem"],
  [4, 5, "ptr"], [3, 4, null], [5, 2, "rec mem"], [3, 4, "ptr"], [4, 3, "+"], [3, 4, "ptr rec mem"],
  [2, 5, "mem"], [3, "na", "ptr"], [4, 4, "rec +"], [3, 1, "ptr"], [3, 4, null], [null, null, "mem"],
];

function response([pace, labs, topics]: Row): SurveyResponse {
  const r: SurveyResponse = {};
  if (pace !== null) r.pace = { point: pace };
  if (labs !== null) r.labs = labs === "na" ? { notApplicable: true } : { point: labs };
  if (topics !== null) {
    const words = topics.split(" ");
    r.topics = { options: words.filter((w) => w !== "+"), other: words.includes("+") };
  }
  return r;
}

/** A free text of `s4`: its id, its item, its words, its own item's answer as detached, whether the class sees it. */
const text = (id: string, itemId: string, words: string, answer: SurveyTextResult["answer"], shown = false): SurveyTextResult => ({
  id,
  itemId,
  text: words,
  answer,
  shown,
});

/**
 * What the close of each closed survey detached (§13): rows that name
 * nobody, the free texts apart (§18). Under `picked` a text starts hidden;
 * two are shown already.
 */
const DETACHED = new Map<string, { responses: SurveyResponse[]; texts: SurveyTextResult[] }>([
  [
    "s4",
    {
      responses: S4_ROWS.map(response),
      texts: [
        text("t01", "pace", "Le rythme convient, mais les deux dernières séances étaient denses.", { point: 3 }, true),
        text("t02", "pace", "Un peu plus de temps sur les exercices en classe.", { point: 3 }),
        text("t03", "pace", "Parfois trop rapide quand on passe aux pointeurs.", { point: 4 }),
        text("t04", "pace", "Bien.", { point: 3 }),
        text("t05", "pace", "Les pauses arrivent au bon moment.", { point: 3 }),
        text("t06", "topics", "Les fichiers", { options: ["ptr"], other: true }),
        text("t07", "topics", "Le débogage avec gdb", { options: [], other: true }),
        text("t08", "topics", "Les structures", { options: ["rec"], other: true }),
        text("t09", "remarks", "Les corrigés publiés le soir même aident beaucoup.", null, true),
        text("t10", "remarks", "J'aimerais un exercice de révision par semaine.", null),
        text("t11", "remarks", "La salle est froide le matin.", null),
        text("t12", "remarks", "Merci pour les exemples au tableau.", null),
      ],
    },
  ],
  [
    "s6",
    {
      responses: [{ pace: { point: 3 } }, { pace: { point: 4 }, labs: { point: 4 } }, { pace: { point: 3 } }],
      texts: [text("t21", "pace", "Bon rythme.", { point: 3 }, true)],
    },
  ],
]);
/** `?synthesis=1`, `?synthesisfail=1`: four more texts of `s4` shown, six in all — enough for a class synthesis. */
const SYNTHESIS_TEXTS = ["t01", "t02", "t03", "t05", "t09", "t10"];
if (flags.synthesis || flags.synthesisfail) for (const t of DETACHED.get("s4")!.texts) t.shown ||= SYNTHESIS_TEXTS.includes(t.id);
if (flags.synthesisnever) SURVEYS.get("s4")!.detail.comments = "never";

/** A closed survey's results, as `readSurveyResults` builds them: the domain's rule over its detached rows. */
function resultsOf(s: MockSurvey) {
  if (s.detail.state !== "closed") throw refuse(409, "wrong_state", "wrong state");
  const detached = DETACHED.get(s.detail.id) ?? { responses: [], texts: [] };
  return surveyResults(s.detail.items, detached.responses, detached.texts);
}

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

on("PATCH", "/app/api/surveys/:id", (m, raw) => {
  const s = surveyOr404(m.groups!.id!);
  // Parsed as the server does: the contract trims the texts.
  const parsed = SurveyPatch.safeParse(raw);
  if (!parsed.success) throw new MockPayload(400, { error: "validation", message: parsed.error.message });
  const patch = parsed.data;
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

on("GET", "/app/api/surveys/:id/results", (m) => resultsOf(surveyOr404(m.groups!.id!)));
/** What the class sees (§21), and the class synthesis when it stands (§22): checked here as the server does. */
on("GET", "/app/api/surveys/:id/presentation", (m): SurveyPresentation => {
  const s = surveyOr404(m.groups!.id!);
  const shown = surveyPresentation(resultsOf(s));
  const stored = SYNTHESES.get(s.detail.id);
  const stands = stored !== undefined && synthesisStands(stored, new Set(shown.texts.map((t) => t.id)));
  return { ...shown, synthesis: stands ? { text: stored.text } : null };
});

/** A text shown or hidden (§20): `409 comments_never` under `never`, the 404 of a missing text for another survey's. */
on("PUT", "/app/api/surveys/:id/texts/:textId", (m, body) => {
  const s = surveyOr404(m.groups!.id!);
  resultsOf(s);
  if (s.detail.comments === "never") throw refuse(409, "comments_never", "comments never");
  const found = DETACHED.get(s.detail.id)?.texts.find((x) => x.id === m.groups!.textId);
  if (!found) throw new MockError(404, "Not found");
  found.shown = body.shown === true;
  // A text hidden withdraws the class synthesis that read it (§22, 2026-12-13).
  const synthesis = SYNTHESES.get(s.detail.id);
  if (!found.shown && synthesis?.textIds.includes(found.id)) SYNTHESES.set(s.detail.id, { ...synthesis, display: "withdrawn" });
  return resultsOf(s);
});

// ------------------------------------------------------------ the AI analysis (§22)

/** The analyses stored, by survey: the closed survey's, as the model would have written it. */
const ANALYSES = new Map<string, NonNullable<SurveyAnalysisView["analysis"]>>([
  [
    "s4",
    {
      text: [
        "Le rythme",
        "À la question 1, 59 % jugent le rythme adapté et 23 % un peu trop rapide. Un commentaire trouve les deux dernières séances denses, un autre demande plus de temps pour les exercices en classe, un troisième trouve le passage aux pointeurs trop rapide.",
        "",
        "Les sujets à revoir",
        "À la question 3, les pointeurs viennent en tête (56 %), devant l'allocation dynamique (38 %) et la récursivité (31 %). Les libellés « Autre » citent les fichiers, le débogage avec gdb et les structures.",
        "",
        "Les laboratoires",
        "À la question 2, la plupart trouvent que les laboratoires aident à comprendre la matière : 53 % plutôt d'accord et 20 % tout à fait d'accord.",
        "",
        "Les remarques",
        "Les corrigés publiés le soir même et les exemples au tableau sont appréciés. Une remarque demande un exercice de révision par semaine, une autre signale une salle froide le matin.",
      ].join("\n"),
      model: "claude-sonnet-5-5",
      generatedAt: iso(-2 * H),
      edited: false,
    },
  ],
]);
/** When an analysis was asked for, by survey: it runs four seconds. */
const RUNNING = new Map<string, number>();
const ANALYSIS_RUNS_MS = 4_000;

/** The analysis's view (§22): a run past its time ends with the stub's text, which replaces the one before. */
function analysisOf(s: MockSurvey): SurveyAnalysisView {
  const results = resultsOf(s);
  const started = RUNNING.get(s.detail.id);
  if (started !== undefined && Date.now() - started >= ANALYSIS_RUNS_MS) {
    RUNNING.delete(s.detail.id);
    ANALYSES.set(s.detail.id, {
      text: "Le mock\nUne analyse du mock, pas d'un modèle : elle ne lit aucun texte.",
      model: "development-stub",
      generatedAt: new Date().toISOString(),
      edited: false,
    });
  }
  const running = RUNNING.get(s.detail.id);
  return {
    offer: surveyAnalysisOffer(results),
    runningSince: running === undefined ? null : new Date(running).toISOString(),
    failure: null,
    analysis: ANALYSES.get(s.detail.id) ?? null,
  };
}

on("GET", "/app/api/surveys/:id/analysis", (m) => analysisOf(surveyOr404(m.groups!.id!)));

on("POST", "/app/api/surveys/:id/analysis", (m) => {
  const s = surveyOr404(m.groups!.id!);
  const view = analysisOf(s);
  if (view.offer !== "available") throw refuse(409, "analysis_unavailable", "unavailable");
  if (view.runningSince !== null) throw refuse(409, "analysis_running", "running");
  RUNNING.set(s.detail.id, Date.now());
  return analysisOf(s);
});

on("PUT", "/app/api/surveys/:id/analysis", (m, body) => {
  const s = surveyOr404(m.groups!.id!);
  const view = analysisOf(s);
  if (view.analysis === null) throw new MockError(404, "Not found");
  if (view.runningSince !== null) throw refuse(409, "analysis_running", "running");
  ANALYSES.set(s.detail.id, { ...view.analysis, text: String(body.text).trim(), edited: true });
  return analysisOf(s);
});

// ------------------------------------------------------------ the class synthesis (§22, 2026-12-13)

type MockSynthesis = Omit<NonNullable<SurveySynthesisView["synthesis"]>, "uncovered"> & { textIds: string[] };

/** The syntheses stored, by survey: under `?synthesis=1`, the closed survey's, on the presentation, written from its six texts. */
const SYNTHESES = new Map<string, MockSynthesis>(
  flags.synthesis
    ? [
        [
          "s4",
          {
            text: [
              "Le rythme",
              "Pour la plupart d'entre vous, le rythme est adapté (59 % à la question 1). Les commentaires trouvent les dernières séances denses et demandent plus de temps pour les exercices en classe, surtout au passage aux pointeurs.",
              "",
              "Les sujets à revoir",
              "À la question 3, les pointeurs viennent en tête (56 %), devant l'allocation dynamique (38 %) et la récursivité (31 %).",
              "",
              "Ce que vous demandez",
              "Les corrigés publiés le soir même sont appréciés, et un exercice de révision par semaine est demandé.",
            ].join("\n"),
            model: "claude-sonnet-5-5",
            generatedAt: iso(-H),
            display: "shown",
            textIds: SYNTHESIS_TEXTS,
          },
        ],
      ]
    : [],
);
/** When a synthesis was asked for, by survey: it runs four seconds, as the analysis. */
const SYNTHESIS_RUNNING = new Map<string, number>();
/** `?synthesisfail=1`: the closed survey's last run failed (the model did not answer), until it is asked again. */
const SYNTHESIS_FAILED = new Set<string>(flags.synthesisfail ? ["s4"] : []);

/** The synthesis's view: a run past its time ends with the stub's text, off the presentation, over the one before. */
function synthesisOf(s: MockSurvey): SurveySynthesisView {
  const results = resultsOf(s);
  const shownIds = surveyPresentation(results).texts.map((t) => t.id);
  const started = SYNTHESIS_RUNNING.get(s.detail.id);
  if (started !== undefined && Date.now() - started >= ANALYSIS_RUNS_MS) {
    SYNTHESIS_RUNNING.delete(s.detail.id);
    SYNTHESES.set(s.detail.id, {
      text: "Le mock\nUne synthèse du mock, pas d'un modèle : elle ne lit aucun texte.",
      model: "development-stub",
      generatedAt: new Date().toISOString(),
      display: "off",
      textIds: shownIds,
    });
  }
  const running = SYNTHESIS_RUNNING.get(s.detail.id);
  const stored = SYNTHESES.get(s.detail.id);
  return {
    offer: surveyAnalysisOfferOf("class", results, s.detail.comments),
    runningSince: running === undefined ? null : new Date(running).toISOString(),
    failure: SYNTHESIS_FAILED.has(s.detail.id) ? "grader_error" : null,
    synthesis: stored
      ? {
          text: stored.text,
          model: stored.model,
          generatedAt: stored.generatedAt,
          display: stored.display,
          uncovered: shownIds.filter((id) => !stored.textIds.includes(id)).length,
        }
      : null,
  };
}

on("GET", "/app/api/surveys/:id/synthesis", (m) => synthesisOf(surveyOr404(m.groups!.id!)));

on("POST", "/app/api/surveys/:id/synthesis", (m) => {
  const s = surveyOr404(m.groups!.id!);
  const view = synthesisOf(s);
  if (view.offer !== "available") throw refuse(409, "analysis_unavailable", "unavailable");
  if (view.runningSince !== null) throw refuse(409, "analysis_running", "running");
  SYNTHESIS_FAILED.delete(s.detail.id);
  SYNTHESIS_RUNNING.set(s.detail.id, Date.now());
  return synthesisOf(s);
});

on("PUT", "/app/api/surveys/:id/synthesis/shown", (m, body) => {
  const s = surveyOr404(m.groups!.id!);
  const view = synthesisOf(s);
  const stored = SYNTHESES.get(s.detail.id);
  if (!stored) throw new MockError(404, "Not found");
  // As the server: refused to show while a new one is written or once withdrawn; taking it off always holds.
  if (body.shown === true && view.runningSince !== null) throw refuse(409, "analysis_running", "running");
  if (body.shown === true && stored.display === "withdrawn") throw refuse(409, "synthesis_withdrawn", "withdrawn");
  if (stored.display !== "withdrawn") SYNTHESES.set(s.detail.id, { ...stored, display: body.shown === true ? "shown" : "off" });
  return synthesisOf(s);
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
