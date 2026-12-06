/**
 * `findReadableClassroom` against the real migrations: what its SQL adds to
 * the pure rule `classroomPayload` (tested in `guards.test.ts`) — the staff
 * EXISTS, the Super Powers override (ADR-054), the seat join and its bonus, an unclaimed
 * line, an unknown id, and an impersonation read through the seat alone.
 */
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { PORTAL, type SessionAuth } from "../auth/sessionAuth.js";
import type { Db } from "../db/client.js";
import { courseStaff, enrollments, users } from "../db/schema.js";
import { testDb } from "../test/db.js";
import { seedLive, type Seeded } from "../test/live.js";
import { findReadableClassroom, studentSeat, type Caller } from "./guards.js";

let db: Db;
let mine: Seeded;
let other: Seeded;
const account = (role: "teacher" | "admin" | "student", reach: Caller["reach"] = "seats") => ({
  id: randomUUID(),
  role,
  reach,
});
const teacher = account("teacher");
const outsider = account("teacher");
/** An admin with Super Powers on (ADR-054)... */
const admin = account("admin", "all");
/** ...and one without: a teacher like any other. */
const plainAdmin = account("admin");
const student = account("student");
const unclaimed = account("student");
/** A student account that kept a staff seat on the other course (ADR-013 rule 5). */
const keptSeat = account("student");

const impersonation: SessionAuth = { kind: "impersonation", actorUserId: admin.id, projectId: null, evaluationId: null };
const seb: SessionAuth = { kind: "seb", actorUserId: null, projectId: null, evaluationId: randomUUID() };
const kiosk: SessionAuth = { kind: "kiosk", actorUserId: null, projectId: null, evaluationId: randomUUID() };

beforeAll(async () => {
  db = await testDb();
  for (const { id, role } of [teacher, outsider, admin, plainAdmin, student, unclaimed, keptSeat]) {
    await db.insert(users).values({ id, oidcSub: `test-${id}`, email: `${id}@heig.test`, role });
  }
  mine = await seedLive(db, { teacherId: teacher.id, studentIds: [student.id, keptSeat.id], questions: 0, timeBonusPercent: 25 });
  other = await seedLive(db, { teacherId: outsider.id, studentIds: [], questions: 0 });
  await db.insert(courseStaff).values({ courseId: other.courseId, userId: keptSeat.id });
  // A roster line bearing the account's address, never claimed: no seat.
  await db.insert(enrollments).values({
    id: randomUUID(),
    classroomId: mine.classroomId,
    nom: "Unclaimed",
    prenom: "Student",
    email: `${unclaimed.id}@heig.test`,
  });
});

const read = (caller: Caller, classroomId: string, auth: SessionAuth = PORTAL) =>
  findReadableClassroom(db, caller, auth, classroomId, { studentView: false });

describe("findReadableClassroom", () => {
  it("serves the staff the staff payload, with no seat, and nobody off the staff", async () => {
    const found = await read(teacher, mine.classroomId);
    expect(found).toMatchObject({ payload: "staff", seat: null });
    expect(found!.room.id).toBe(mine.classroomId);
    expect(found!.course.id).toBe(mine.courseId);
    expect(await read(outsider, mine.classroomId)).toBeNull();
  });

  it("serves an admin with Super Powers the staff payload, like `staffAccess` does", async () => {
    expect((await read(admin, other.classroomId))!.payload).toBe("staff");
  });

  it("serves an admin without Super Powers nothing off their seats (ADR-054)", async () => {
    expect(await read(plainAdmin, other.classroomId)).toBeNull();
  });

  it("serves a claimed seat the student payload, with its bonus", async () => {
    expect(await read(student, mine.classroomId)).toMatchObject({
      payload: "student",
      seat: { timeBonusPercent: 25 },
    });
  });

  it("answers null for an unclaimed line and an unknown id", async () => {
    expect(await read(unclaimed, mine.classroomId)).toBeNull();
    expect(await read(teacher, randomUUID())).toBeNull();
  });

  it("serves an impersonation session through the seat alone", async () => {
    // In its own portal session, the account's kept staff seat opens the
    // other course; acting as it, an admin gets the 404 of a missing classroom.
    expect((await read(keptSeat, other.classroomId))!.payload).toBe("staff");
    expect(await read(keptSeat, other.classroomId, impersonation)).toBeNull();
    expect((await read(keptSeat, mine.classroomId, impersonation))!.payload).toBe("student");
  });

  it("names the caller's own seat (ADR-018): none for the staff, student for a student and an impersonation", async () => {
    const seatOf = async (caller: Caller, auth: SessionAuth = PORTAL) => studentSeat((await read(caller, mine.classroomId, auth))!);
    expect(await seatOf(teacher)).toBe("none");
    expect(await seatOf(student)).toBe("student");
    expect(await seatOf(student, impersonation)).toBe("student");
    expect(await seatOf(keptSeat, impersonation)).toBe("student");
  });

  it("refuses a seb session, whoever holds it (ADR-027)", async () => {
    expect(await read(admin, mine.classroomId, seb)).toBeNull();
    expect(await read(teacher, mine.classroomId, seb)).toBeNull();
    expect(await read(student, mine.classroomId, seb)).toBeNull();
  });

  it("refuses a kiosk session, whoever holds it (ADR-051)", async () => {
    expect(await read(admin, mine.classroomId, kiosk)).toBeNull();
    expect(await read(teacher, mine.classroomId, kiosk)).toBeNull();
    expect(await read(student, mine.classroomId, kiosk)).toBeNull();
  });
});
