/**
 * What surrounds a survey (ADR-153 §23, §24): the opening told to the
 * classroom's claimed student seats, the one reminder 24 hours before the
 * close to those who have not sent, nothing of either while surveys are
 * off, the bells withdrawn at the close and the deletion, and the personal
 * file (ADR-112): an open survey's own row, a closed one's participation,
 * never a detached answer. That nothing of the reminder reaches the staff,
 * nor a log line, is `survey.anonymity.db.test.ts`'s.
 */
import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { PERSONAL_DATA_EXPORT_PATH, PersonalDataExport, type NotificationPayload } from "@quiz/contracts";

import { SYSTEM_ACTOR } from "../../audit.js";
import type { AppConfig } from "../../config.js";
import { auditLog, classrooms, enrollments, notifications, surveyAnswers, surveyParticipations, surveys, users } from "../../db/schema.js";
import { testServer, type TestServer } from "../../test/http.js";
import { answer, answersOf, call, ITEMS, openSurvey, surveyWorld, textsOf, type Respondent, type SurveyWorld } from "../../test/survey.js";
import { pseudonymizeUser } from "../account/service.js";
import { notifyUsers } from "../notifications/service.js";
import { personalDataExport } from "../privacy/service.js";
import { SURVEY_TASKS } from "./jobs.js";
import { surveyTick } from "./service.js";
import { remindSurveys } from "./notify.js";

// The reminder step, real unless a test makes it fail.
vi.mock("./notify.js", async (real) => {
  const actual = await real<typeof import("./notify.js")>();
  return { ...actual, remindSurveys: vi.fn(actual.remindSurveys) };
});

const HOUR = 3_600_000;
let server: TestServer;
let start: Date;

beforeAll(async () => {
  server = await testServer();
  start = new Date();
  server.clock.set(start);
});
afterAll(async () => {
  await server.close();
});

const db = () => server.app.db;
const at = (hours: number) => new Date(start.getTime() + hours * HOUR);
const ON = { SURVEYS: true } as AppConfig;
const OFF = { SURVEYS: false } as AppConfig;

/** One pass of the survey's tick at `hours` from the start, as `config` says; the clock put back after. */
async function tick(hours: number, config = ON) {
  server.clock.set(at(hours));
  try {
    await SURVEY_TASKS[0]!.run(server.app, config);
  } finally {
    server.clock.set(start);
  }
}

/** A survey of `w`'s classroom, published now and closing `hours` from the start: its id. */
const published = (w: SurveyWorld, hours: number) => openSurvey(server, w, { closesAt: at(hours).toISOString() });

/** Who holds a bell of `kind` about survey `id`, sorted. */
async function told(id: string, kind: "activity_available" | "survey_reminder"): Promise<string[]> {
  const rows = await db()
    .select({ userId: notifications.userId, payload: notifications.payload })
    .from(notifications)
    .where(sql`${notifications.payload}->>'kind' = ${kind} and coalesce(${notifications.payload}->>'surveyId', ${notifications.payload}->>'activityId') = ${id}`);
  return rows.map((r) => r.userId).sort();
}
const ids = (people: { id: string }[]) => people.map((p) => p.id).sort();
const reminded = async (id: string) => (await db().select({ reminded: surveys.reminded }).from(surveys).where(eq(surveys.id, id)))[0]?.reminded;

describe("the opening (§23)", () => {
  it("tells every claimed student seat of the classroom, in the app, never a staff seat nor an unclaimed line", async () => {
    const w = await surveyWorld(server);
    await db().insert(enrollments).values({ id: randomUUID(), classroomId: w.classroomId, nom: "Unclaimed", prenom: "Line", email: `line-${randomUUID().slice(0, 6)}@heig.test` });
    const id = await published(w, 72);
    expect(await told(id, "activity_available")).toEqual(ids(w.students));
    const [row] = await db().select({ payload: notifications.payload }).from(notifications).where(eq(notifications.userId, w.students[0]!.id));
    expect(row!.payload).toEqual({ kind: "activity_available", activityKind: "survey", activityId: id, activityTitle: "Mid-term feedback" } satisfies NotificationPayload);
  });

  it("is told when the ticker opens a scheduled survey, and by nobody while surveys are off, the dates still kept", async () => {
    const w = await surveyWorld(server);
    const schedule = async () => {
      const created = await call(server, "POST", `/app/api/classrooms/${w.classroomId}/surveys`, w.owner.headers, {
        title: "Scheduled",
        items: ITEMS,
        opensAt: at(1).toISOString(),
        closesAt: at(72).toISOString(),
      });
      const id = (created.json() as { id: string }).id;
      expect((await call(server, "POST", `/app/api/surveys/${id}/schedule`, w.owner.headers)).statusCode).toBe(200);
      return id;
    };
    const quiet = await schedule();
    await tick(2, OFF);
    expect((await db().select({ state: surveys.state }).from(surveys).where(eq(surveys.id, quiet)))[0]?.state).toBe("open");
    expect(await told(quiet, "activity_available")).toEqual([]);
    // Off, no reminder either, and the close still detaches.
    await tick(60, OFF);
    expect(await told(quiet, "survey_reminder")).toEqual([]);
    expect(await reminded(quiet)).toBe(false);
    await tick(73, OFF);
    expect((await db().select({ state: surveys.state }).from(surveys).where(eq(surveys.id, quiet)))[0]?.state).toBe("closed");

    const loud = await schedule();
    await tick(2);
    expect(await told(loud, "activity_available")).toEqual(ids(w.students));
  });
});

describe("the reminder (§23, F-SURV-19)", () => {
  it("goes once, 24 hours before the close, to the claimed student seats that have not sent; its bells go at the close", async () => {
    const w = await surveyWorld(server, 4);
    const id = await published(w, 72);
    const [sent, saved, silent, alsoSent] = w.students as [Respondent, Respondent, Respondent, Respondent];
    expect((await answer(server, id, sent, answersOf(sent.tag))).statusCode).toBe(200);
    expect((await answer(server, id, saved, answersOf(saved.tag), false)).statusCode).toBe(200);
    expect((await answer(server, id, alsoSent, answersOf(alsoSent.tag))).statusCode).toBe(200);
    const audited = async () => (await db().select().from(auditLog).where(eq(auditLog.subjectId, id))).length;
    const before = await audited();

    await tick(47);
    expect(await told(id, "survey_reminder")).toEqual([]);
    expect(await reminded(id)).toBe(false);
    await tick(49);
    expect(await told(id, "survey_reminder")).toEqual(ids([saved, silent]));
    expect(await reminded(id)).toBe(true);
    const [bell] = await db().select({ payload: notifications.payload }).from(notifications).where(sql`${notifications.userId} = ${silent.id} and ${notifications.payload}->>'kind' = 'survey_reminder'`);
    expect(bell!.payload).toEqual({ kind: "survey_reminder", surveyId: id, surveyTitle: "Mid-term feedback" } satisfies NotificationPayload);
    // Once: a later pass, even after a send, tells nobody again.
    expect((await answer(server, id, silent, answersOf(silent.tag))).statusCode).toBe(200);
    await tick(50);
    expect(await told(id, "survey_reminder")).toEqual(ids([saved, silent]));
    // No audit entry: nothing of who was reminded is written down (§15).
    expect(await audited()).toBe(before);

    // The close takes the reminder's bells with the answer rows; the opening's stay.
    await tick(73);
    expect(await told(id, "survey_reminder")).toEqual([]);
    expect(await told(id, "activity_available")).toEqual(ids(w.students));
  });

  it("follows the close date in force: none for a window under a day, once for a date moved before or after it went", async () => {
    const w = await surveyWorld(server);
    // Published to close within a day: never reminded.
    const short = await published(w, 10);
    await tick(9);
    expect(await reminded(short)).toBe(false);
    expect(await told(short, "survey_reminder")).toEqual([]);

    // Moved later before it went: due 24 hours before the new date, not the old one.
    const later = await published(w, 72);
    expect((await call(server, "PATCH", `/app/api/surveys/${later}`, w.owner.headers, { closesAt: at(96).toISOString() })).statusCode).toBe(200);
    await tick(49);
    expect(await reminded(later)).toBe(false);
    await tick(73);
    expect(await told(later, "survey_reminder")).toEqual(ids(w.students));

    // Moved later after it went: never again.
    const once = await published(w, 72);
    await tick(49);
    expect(await told(once, "survey_reminder")).toEqual(ids(w.students));
    expect((await call(server, "PATCH", `/app/api/surveys/${once}`, w.owner.headers, { closesAt: at(120).toISOString() })).statusCode).toBe(200);
    await db().delete(notifications).where(sql`${notifications.payload}->>'surveyId' = ${once}`);
    await tick(97);
    expect(await told(once, "survey_reminder")).toEqual([]);
  });

  it("reminds nobody in an archived classroom", async () => {
    const w = await surveyWorld(server);
    const id = await published(w, 72);
    await db().update(classrooms).set({ archivedAt: new Date() }).where(eq(classrooms.id, w.classroomId));
    await tick(49);
    expect(await reminded(id)).toBe(false);
    expect(await told(id, "survey_reminder")).toEqual([]);
  });

  it("never keeps a due survey from closing when it fails", async () => {
    const w = await surveyWorld(server);
    const id = await published(w, 30);
    const [one] = w.students as [Respondent];
    expect((await answer(server, id, one, answersOf(one.tag))).statusCode).toBe(200);
    const error = vi.fn();
    // A database error as the driver throws one: its detail, and its cause's, may print a row.
    const failure = Object.assign(new Error("relation does not exist"), { code: "42P01", detail: `Key (user_id)=(${one.id})`, cause: { detail: one.id } });
    vi.mocked(remindSurveys).mockRejectedValueOnce(failure);
    server.clock.set(at(31));
    try {
      await surveyTick(db(), at(31), { notify: true, log: { error } });
    } finally {
      server.clock.set(start);
    }
    expect((await db().select({ state: surveys.state }).from(surveys).where(eq(surveys.id, id)))[0]?.state).toBe("closed");
    expect(await db().select().from(surveyAnswers).where(eq(surveyAnswers.surveyId, id))).toEqual([]);
    expect(await db().select().from(surveyParticipations).where(eq(surveyParticipations.surveyId, id))).toHaveLength(1);
    // Logged by its code and message, never a detail.
    expect(error).toHaveBeenCalledWith({ code: "42P01", message: "relation does not exist" }, "survey: the reminders failed");
    expect(JSON.stringify(error.mock.calls)).not.toContain(one.id);
  });
});

describe("the sweep of the survey bells (F-SURV-19)", () => {
  it("withdraws a reminder that lands after the close, and a classroom's bells once it is gone", async () => {
    const w = await surveyWorld(server);
    const id = await published(w, 72);
    await tick(73);
    // A reminder that raced the close: inserted after it, withdrawn by the next pass.
    await notifyUsers(db(), [w.students[0]!.id], { kind: "survey_reminder", surveyId: id, surveyTitle: "Mid-term feedback" });
    expect(await told(id, "survey_reminder")).toEqual([w.students[0]!.id]);
    await tick(74);
    expect(await told(id, "survey_reminder")).toEqual([]);
    // A closed survey's opening stays; once its classroom is deleted, it goes.
    expect(await told(id, "activity_available")).toEqual(ids(w.students));
    await db().delete(classrooms).where(eq(classrooms.id, w.classroomId));
    await tick(75);
    expect(await told(id, "activity_available")).toEqual([]);
  });
});

describe("the deletion (§24)", () => {
  it("withdraws the survey's bells", async () => {
    const w = await surveyWorld(server);
    const id = await published(w, 72);
    expect(await told(id, "activity_available")).toHaveLength(w.students.length);
    expect((await call(server, "DELETE", `/app/api/surveys/${id}`, w.owner.headers)).statusCode).toBe(204);
    await tick(1);
    expect(await told(id, "activity_available")).toEqual([]);
  });
});

describe("the personal file (ADR-112, §24)", () => {
  it("holds an open survey's own row and a closed survey's participation, never a detached answer", async () => {
    const w = await surveyWorld(server);
    const [author, silent, leaving] = w.students as [Respondent, Respondent, Respondent];
    const closed = await published(w, 72);
    const closedSet = answersOf(`${author.tag}-closed`);
    expect((await answer(server, closed, author, closedSet)).statusCode).toBe(200);
    expect((await answer(server, closed, leaving, answersOf(`${leaving.tag}-closed`))).statusCode).toBe(200);
    expect((await call(server, "POST", `/app/api/surveys/${closed}/close`, w.owner.headers)).statusCode).toBe(200);
    const open = await published(w, 72);
    const saved = answersOf(`${author.tag}-open`);
    expect((await answer(server, open, author, saved, false)).statusCode).toBe(200);
    expect((await answer(server, open, leaving, answersOf(`${leaving.tag}-open`), false)).statusCode).toBe(200);

    const fileOf = async (who: Respondent) => {
      const res = await call(server, "GET", PERSONAL_DATA_EXPORT_PATH, who.headers);
      expect(res.statusCode, res.body).toBe(200);
      return { body: res.body, file: PersonalDataExport.parse(res.json()) };
    };
    const surveysOf = (file: PersonalDataExport) => file.classrooms.find((c) => c.classroom.id === w.classroomId)!.surveys;

    const own = await fileOf(author);
    const bySurvey = new Map(surveysOf(own.file).map((s) => [s.id, s]));
    expect(bySurvey.get(open)).toMatchObject({ state: "open", sent: false, answers: saved, items: ITEMS });
    expect(bySurvey.get(closed)).toMatchObject({ state: "closed", sent: true, answers: null, items: null });
    // A detached answer belongs to nobody: none of the closed survey's texts is in the file.
    for (const text of textsOf(`${author.tag}-closed`)) expect(own.body).not.toContain(text);

    // A student who never answered: both listed, neither sent nor answered.
    const none = surveysOf((await fileOf(silent)).file);
    expect(none.map((s) => [s.id, s.sent, s.answers]).sort()).toEqual([[closed, false, null], [open, false, null]].sort());

    // A pseudonymized account: its open row went with it, its participation stays.
    await pseudonymizeUser(db(), leaving.id, {
      by: "admin",
      actor: SYSTEM_ACTOR,
      config: { GITHUB_APP_ID: "", GITHUB_APP_PRIVATE_KEY_PATH: "", SUPER_ADMIN_EMAIL: "", STAFF_AFFILIATION_DOMAINS: [] } as unknown as AppConfig,
      log: server.app.log,
      now: server.clock.now(),
    });
    const [user] = await db().select().from(users).where(eq(users.id, leaving.id));
    const file = await personalDataExport(db(), { caller: { id: leaving.id, role: "student", reach: "seats" }, user: user! }, start, { lang: "en", codespace: false, surveys: true });
    const gone = new Map(surveysOf(file).map((s) => [s.id, s]));
    expect(gone.get(open)).toMatchObject({ sent: false, answers: null });
    expect(gone.get(closed)).toMatchObject({ sent: true, answers: null });
    for (const text of [...textsOf(`${leaving.tag}-open`), ...textsOf(`${leaving.tag}-closed`)]) expect(JSON.stringify(file)).not.toContain(text);

    // Off, no survey is in the file: the student is shown none (F-SURV-12).
    const [me] = await db().select().from(users).where(eq(users.id, author.id));
    const offFile = await personalDataExport(db(), { caller: { id: author.id, role: "student", reach: "seats" }, user: me! }, start, { lang: "en", codespace: false, surveys: false });
    expect(surveysOf(offFile)).toEqual([]);
  });
});
