import { audienceAllowedFor, makeupCandidate } from "@quiz/domain";
import { MockPayload, flags, on } from "./runtime";
import { classroomRoster } from "./org";
import {
  EVAL_ROOM,
  type MockEvaluation,
  audienceOf,
  columnSettingsCopy,
  evaluationOr404,
  evaluations,
  makeEvaluation,
  studentLineIds,
  toEvaluation,
  uuid,
} from "./evaluation";

// --- Make-ups (ADR-152) ------------------------------------------------------

/**
 * The mock's marks on a source exam's column, for the candidates' states,
 * by rank among those who did not hand it in: excused, a staff absence,
 * excused, a score, then nothing — the four states of the dialog.
 */
function mockMarkOf(index: number): "excused" | "absent" | "score" | null {
  return (["excused", "absent", "excused", "score"] as const)[index] ?? null;
}

on("GET", "/app/api/evaluations/:id/makeup/candidates", (m) => {
  const e = evaluationOr404(m.groups!.id!);
  if (!audienceAllowedFor(e.mode)) throw new MockPayload(422, { error: "audience_exam_only", message: "an exam only" });
  const audience = audienceOf(e);
  const handedIn = new Set(e.rows.filter((r) => r.state === "submitted" || r.state === "expired").map((r) => r.email));
  let missing = 0;
  const candidates = classroomRoster(e.classroomId)
    .filter((s) => !s.staff && (audience === null || audience.includes(s.id)))
    .sort((a, b) => `${a.nom} ${a.prenom}`.localeCompare(`${b.nom} ${b.prenom}`))
    .flatMap((s) => {
      const taken = handedIn.has(s.email);
      const state = makeupCandidate({ handedIn: taken, mark: taken ? null : mockMarkOf(missing++) });
      return state === null
        ? []
        : [{ enrollmentId: s.id, nom: s.nom, prenom: s.prenom, email: s.email, claimed: s.status === "claimed", state }];
    });
  return { candidates };
});

on("POST", "/app/api/evaluations/:id/makeup", (m, body) => {
  const e = evaluationOr404(m.groups!.id!);
  if (!audienceAllowedFor(e.mode)) throw new MockPayload(422, { error: "audience_exam_only", message: "an exam only" });
  const copy = makeupOf(e, String(body.title), body.audience as string[]);
  evaluations.push(copy);
  columnSettingsCopy.of(e.id, copy.id);
  return toEvaluation(copy);
});

/** A make-up of `e`: a draft duplicate in its classroom, its items carried, sat by `audience`. */
function makeupOf(e: MockEvaluation, title: string, audience: string[]): MockEvaluation {
  const copy = makeEvaluation(e.classroomId, title, "draft", 0, {
    mode: e.mode,
    documents: [...e.documents],
    settings: { ...e.settings },
    feedbackPolicy: { ...e.feedbackPolicy },
    audience: [...new Set(audience)],
    makeupOf: e.id,
  });
  copy.items = e.items.map((i) => ({ ...i, id: uuid() }));
  return copy;
}

/** A make-up of the released entry test, still a draft, for three of its students (the screens of ADR-152). */
function seedMakeup() {
  const source = evaluations.find((e) => e.state === "released" && e.classroomId === EVAL_ROOM);
  const lines = studentLineIds(EVAL_ROOM).slice(0, 3);
  if (!source || lines.length === 0) return;
  evaluations.push(makeupOf(source, `${source.title} – rattrapage`, lines));
}
if (!flags.empty) seedMakeup();
