/**
 * The world of the survey tests (ADR-153): a course with an owner and an
 * assistant, a classroom of three students (or `size`) with distinctive names and
 * addresses, the owner's staff seat in it, a second classroom of the same
 * course and one of another course; and the routes as each caller calls
 * them. Test support only.
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { expect } from "vitest";

import type { SurveyAnswerSet, SurveyItem } from "@quiz/contracts";
import { SCALE_POINTS } from "@quiz/domain";

import { classrooms, courseStaff, courses, enrollments, users } from "../db/schema.js";
import type { Actor, Method, Payload, TestServer } from "./http.js";

/** One of each type of item (§3): the scale and the text required. */
export const ITEMS: SurveyItem[] = [
  { id: "welcome", type: "intro", markdown: "Thank you for your time." },
  { id: "pace", type: "scale", prompt: "The pace", preset: "pace", comment: true, notApplicable: true, required: true },
  {
    id: "topics",
    type: "choice",
    prompt: "What to revisit",
    multiple: true,
    options: [
      { id: "ptr", label: "Pointers" },
      { id: "rec", label: "Recursion" },
    ],
    other: true,
    required: false,
  },
  { id: "remarks", type: "text", prompt: "Anything else?", maxLength: 500, required: true },
];

/** A respondent: the account, its seat, and what identifies them. */
export interface Respondent extends Actor {
  enrollmentId: string;
  /** What their answers' free texts carry ({@link answersOf}). */
  tag: string;
  /** Every string that names them: given and family names, address, seat names. */
  names: string[];
}

/** Distinctive answers of `tag`: each free text carries it, so a search finds it. */
export const answersOf = (tag: string, point = 2): SurveyAnswerSet => ({
  pace: { point, comment: `pace-comment-${tag}` },
  topics: { options: ["ptr"], other: `other-label-${tag}` },
  remarks: { text: `remarks-text-${tag}` },
});

/** The free texts {@link answersOf} writes for `tag`. */
export const textsOf = (tag: string) => [`pace-comment-${tag}`, `other-label-${tag}`, `remarks-text-${tag}`];

export interface SurveyWorld {
  owner: Actor;
  assistant: Actor;
  stranger: Actor;
  courseId: string;
  classroomId: string;
  /** Another classroom of the course: a duplicate's target. */
  siblingId: string;
  /** A classroom of another course, none of the callers' staff. */
  foreignId: string;
  students: Respondent[];
  /** A student of the foreign classroom. */
  outsider: Respondent;
  /** The owner's staff seat in the classroom (ADR-018). */
  staffSeatId: string;
}

/** A student with names nobody else has, seated in `classroomId`. */
async function respondent(server: TestServer, classroomId: string, tag: string): Promise<Respondent> {
  const db = server.app.db;
  const email = `addr-${tag}@heig.test`;
  const actor = await server.signIn("student", email);
  const given = `Given${tag}`;
  const family = `Family${tag}`;
  await db.update(users).set({ givenName: given, familyName: family }).where(eq(users.id, actor.id));
  const enrollmentId = randomUUID();
  const nom = `Nom${tag}`;
  const prenom = `Prenom${tag}`;
  await db.insert(enrollments).values({ id: enrollmentId, classroomId, nom, prenom, email, userId: actor.id, claimedAt: new Date() });
  return { ...actor, enrollmentId, tag, names: [given, family, email, nom, prenom] };
}

export async function surveyWorld(server: TestServer, size = 3): Promise<SurveyWorld> {
  const db = server.app.db;
  const owner = await server.signIn("teacher");
  const assistant = await server.signIn("teacher");
  const stranger = await server.signIn("teacher");
  const courseId = randomUUID();
  const foreignCourse = randomUUID();
  await db.insert(courses).values([
    { id: courseId, name: "Programming", code: "PRG" },
    { id: foreignCourse, name: "Physics", code: "PHY" },
  ]);
  await db.insert(courseStaff).values([
    { courseId, userId: owner.id, role: "owner" },
    { courseId, userId: assistant.id, role: "assistant" },
    { courseId: foreignCourse, userId: stranger.id, role: "owner" },
  ]);
  const [classroomId, siblingId, foreignId] = [randomUUID(), randomUUID(), randomUUID()];
  await db.insert(classrooms).values([
    { id: classroomId, courseId, name: "A" },
    { id: siblingId, courseId, name: "B" },
    { id: foreignId, courseId: foreignCourse, name: "Z" },
  ]);
  const tags = Array.from({ length: size }, (_, n) => `qx${String.fromCharCode(97 + n)}${randomUUID().slice(0, 6)}`);
  const students = [];
  for (const tag of tags) students.push(await respondent(server, classroomId, tag));
  const outsider = await respondent(server, foreignId, `qxo${randomUUID().slice(0, 6)}`);
  const staffSeatId = randomUUID();
  await db.insert(enrollments).values({
    id: staffSeatId,
    classroomId,
    nom: "Owner",
    prenom: "Staff",
    email: `owner-seat-${staffSeatId.slice(0, 6)}@heig.test`,
    userId: owner.id,
    claimedAt: new Date(),
    staff: true,
  });
  return { owner, assistant, stranger, courseId, classroomId, siblingId, foreignId, students, outsider, staffSeatId };
}

/** A request as `headers`, its body when there is one. */
export const call = (server: TestServer, method: Method, url: string, headers: Record<string, string>, payload?: Payload) =>
  server.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });

/** An hour from the server's now: the close date of an open survey. */
export const inAnHour = (server: TestServer) => new Date(server.clock.now().getTime() + 3_600_000).toISOString();

/** A survey of the classroom, created and published by the owner through the routes: its id. */
export async function openSurvey(server: TestServer, w: SurveyWorld, over: Record<string, unknown> = {}): Promise<string> {
  const created = await call(server, "POST", `/app/api/classrooms/${w.classroomId}/surveys`, w.owner.headers, {
    title: "Mid-term feedback",
    items: ITEMS,
    closesAt: inAnHour(server),
    ...over,
  });
  expect(created.statusCode, created.body).toBe(201);
  const id = (created.json() as { id: string }).id;
  const published = await call(server, "POST", `/app/api/surveys/${id}/publish`, w.owner.headers);
  expect(published.statusCode, published.body).toBe(200);
  return id;
}

/** `who` saves (`send: false`) or sends their answers: the reply. */
export const answer = (server: TestServer, id: string, who: Actor, answers: SurveyAnswerSet, send = true) =>
  send
    ? call(server, "POST", `/app/api/student/surveys/${id}/send`, who.headers, { answers })
    : call(server, "PUT", `/app/api/student/surveys/${id}/answers`, who.headers, { answers });

/** Every student sends {@link answersOf} their own tag (the first one's point 1, then 2, 3…, round the scale). */
export async function everyoneSends(server: TestServer, id: string, students: Respondent[]): Promise<void> {
  for (const [n, s] of students.entries()) {
    const res = await answer(server, id, s, answersOf(s.tag, (n % SCALE_POINTS) + 1));
    expect(res.statusCode, res.body).toBe(200);
  }
}

/** A survey of the classroom that every student answered ({@link everyoneSends}), closed by the owner: its id. */
export async function closedSurvey(server: TestServer, w: SurveyWorld, over: Record<string, unknown> = {}): Promise<string> {
  const id = await openSurvey(server, w, over);
  await everyoneSends(server, id, w.students);
  const closed = await call(server, "POST", `/app/api/surveys/${id}/close`, w.owner.headers);
  expect(closed.statusCode, closed.body).toBe(200);
  return id;
}
