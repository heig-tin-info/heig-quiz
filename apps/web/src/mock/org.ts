/** Section 1b — courses, classrooms and rosters. See index.ts for the layout. */
import { ConditionKind, PoolColor } from "@quiz/contracts";
import type {
  AdminTeacher,
  ClassroomDetail,
  ClassroomJournalSignal,
  CourseCondition,
  CourseRole,
  CourseSummary,
  ImpersonationLink,
  RosterEntry,
  StudentClassroom,
} from "@quiz/contracts";
import {
  addMonths,
  currentOrNextSemester,
  matchesEveryWord,
  searchWords,
  semesterMonths,
  STUDENT_SEARCH_LIMIT,
} from "@quiz/domain";
import {
  D,
  H,
  MockError,
  MockPayload,
  MOCK_CONDITIONS,
  flags,
  iso,
  nextId,
  on,
  pick,
  rand,
  refuse,
} from "./runtime";
import { courseConceptRefs, setCourseConceptIds } from "./concept";
import { me } from "./session";

/**
 * ADR-141: what the other mocks report of a classroom's students' work — the
 * evaluation mock its started or released exams and exercises, the project
 * mock its released or graded projects — for the deletion of a classroom or a
 * course, which the server refuses while one holds any.
 */
export type ClassroomWork = { evaluations: number; projects: number; attempts: number; gradedRepos: number; marks: number; released: number };
export const classroomWork: ((classroomId: string) => ClassroomWork)[] = [];

/**
 * What the journal mock answers of a classroom (`mock/journal.ts` sets both,
 * so this file never imports that one): its line on the classroom row
 * (#805), and the refusal of a removal that would take a Quiz-mode journal's
 * pages (F-ORG-09). Until then, no journal.
 */
export const classroomJournal: {
  signal: (classroomId: string) => ClassroomJournalSignal | null;
  removalRefusal: (classroomId: string, url: URL) => MockPayload | null;
} = { signal: () => null, removalRefusal: () => null };

function refuseStudentWork(classroomIds: string[]): void {
  const per = classroomIds.map((id) =>
    classroomWork
      .map((of) => of(id))
      .reduce(
        (a, b) => ({
          evaluations: a.evaluations + b.evaluations,
          projects: a.projects + b.projects,
          attempts: a.attempts + b.attempts,
          gradedRepos: a.gradedRepos + b.gradedRepos,
          marks: a.marks + b.marks,
          released: a.released + b.released,
        }),
        { evaluations: 0, projects: 0, attempts: 0, gradedRepos: 0, marks: 0, released: 0 },
      ),
  );
  const blocking = per.filter((w) => w.evaluations + w.projects > 0);
  if (blocking.length === 0) return;
  const sum = (k: keyof ClassroomWork) => blocking.reduce((n, w) => n + w[k], 0);
  throw refuse(409, "holds_student_work", "It holds students' work or grades", {
    work: {
      classrooms: blocking.length,
      evaluations: sum("evaluations"),
      projects: sum("projects"),
      attempts: sum("attempts"),
      gradedRepos: sum("gradedRepos"),
      marks: sum("marks"),
      released: sum("released"),
    },
  });
}

const FIRST = [
  "Marie", "Lucas", "Léa", "Noah", "Emma", "Gabriel", "Chloé", "Louis", "Camille", "Hugo",
  "Manon", "Nathan", "Zoé", "Ethan", "Alice", "Théo", "Inès", "Jules", "Sarah", "Adam",
  "Julie", "Maxime", "Eva", "Arthur", "Nina", "Samuel", "Lina", "Rafael", "Clara", "Elias",
];
const LAST = [
  "Dupont", "Martin", "Rochat", "Favre", "Bovet", "Chappuis", "Monnier", "Perret", "Girard",
  "Roulet", "Blanc", "Mercier", "Gauthier", "Bonvin", "Delacroix", "Morel", "Vuille",
  "Jaquet", "Berger", "Pittet", "Currat", "Ducret", "Nicollier", "Rey", "Sauter", "Zwahlen",
];

export const slug = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "");

function makeStudents(n: number, claimedRatio: number, prefix: string): RosterEntry[] {
  const out: RosterEntry[] = [];
  const used = new Set<string>();
  for (let i = 0; i < n; i += 1) {
    let prenom = pick(FIRST);
    let nom = pick(LAST);
    while (used.has(`${prenom}${nom}`)) {
      prenom = pick(FIRST);
      nom = pick(LAST);
    }
    used.add(`${prenom}${nom}`);
    const claimed = rand() < claimedRatio;
    out.push({
      id: `${prefix}-s${i + 1}`,
      nom,
      prenom,
      email: `${slug(prenom)}.${slug(nom)}@heig-vd.ch`,
      status: claimed ? "claimed" : "pending",
      conflictFlag: claimed && rand() < 0.04,
      staff: false,
      // One student in ten carries an accommodation: enough that the column
      // is never a wall of dashes, rare enough that it stays exceptional.
      timeBonusPercent: rand() < 0.1 ? pick([25, 33, 50]) : 0,
      note: null,
      lastLoginAt: claimed ? iso(-rand() * 20 * D) : null,
      avatarUrl: null,
      userId: claimed ? `${prefix}-u${i + 1}` : null,
      // PRG1-2026 is the classroom connected to GitHub (`mock/github.ts`):
      // three claimed students in four there have linked their account.
      githubLogin: claimed && prefix === "r1" && i % 4 !== 3 ? `${slug(prenom)}-${slug(nom)}` : null,
    });
  }
  return out;
}

export interface Room {
  id: string;
  name: string;
  period: string;
  periodStart: string | null;
  periodEnd: string | null;
  courseId: string;
  createdAt: string;
  archivedAt: string | null;
  roster: RosterEntry[];
  /** ADR-041 §6: when the teacher turned the drill on (`mock/drill.ts` writes it). */
  drillEnabledAt?: string | null;
}

export interface Course {
  id: string;
  name: string;
  code: string;
  icon?: string | null;
  color?: CourseSummary["color"];
  createdAt: string;
  staff: CourseSummary["staff"];
  /** The mock teacher hid this course from their navigation (#155). */
  hidden?: boolean;
}

/**
 * The mock teacher's seat. `?assistant=1` makes them an assistant of every
 * course (ADR-068), with Pierre Roulet as the owner beside them: the screens
 * an assistant sees, without a second persona.
 */
const MY_ROLE: CourseRole = flags.assistant ? "assistant" : "owner";

export const ME_TEACHER: CourseSummary["staff"][number] = {
  userId: "u-me",
  givenName: "Prof",
  familyName: "Démo",
  email: "teacher@heig-vd.ch",
  avatarUrl: null,
  role: MY_ROLE,
};

const ROULET: CourseSummary["staff"][number] = {
  userId: "u2",
  givenName: "Pierre",
  familyName: "Roulet",
  email: "pierre.roulet@heig-vd.ch",
  avatarUrl: null,
  role: flags.assistant ? "owner" : "assistant",
};

/** A course's staff: the mock teacher, and an owner beside them when they are not one. */
const staffOf = (...others: CourseSummary["staff"]): CourseSummary["staff"] =>
  others.length === 0 && flags.assistant ? [ME_TEACHER, ROULET] : [ME_TEACHER, ...others];

export const courses: Course[] = [
  {
    id: "c1",
    name: "Programmation C",
    code: "PRG1",
    icon: "code",
    color: "blue",
    createdAt: iso(-400 * D),
    staff: staffOf(ROULET),
  },
  {
    id: "c2",
    name: "Systèmes embarqués",
    code: "EMB",
    createdAt: iso(-200 * D),
    staff: staffOf(),
  },
  // A course the teacher no longer teaches, hidden (#155): out of the list
  // until "Show hidden", out of both sidebar sections and of the palette.
  {
    id: "c3",
    name: "Algorithmique",
    code: "ALG",
    createdAt: iso(-800 * D),
    staff: staffOf(),
    hidden: true,
  },
];

/**
 * The semester of the browser's today, and the same one a year back (#156):
 * relative, like every date of the mock, so the sidebar shows the same
 * classrooms whatever day the mock is opened — the ended one leaves it.
 */
const NOW = semesterMonths(currentOrNextSemester(new Date()));
const LAST_YEAR = { start: addMonths(NOW.start, -12), end: addMonths(NOW.end, -12) };

export const rooms: Room[] = [
  {
    id: "r1",
    name: "PRG1-2026",
    period: "2026-A",
    periodStart: NOW.start,
    periodEnd: NOW.end,
    courseId: "c1",
    createdAt: iso(-40 * D),
    archivedAt: null,
    roster: makeStudents(24, 0.85, "r1"),
  },
  {
    id: "r2",
    name: "PRG1-2025",
    period: "2025-A",
    periodStart: LAST_YEAR.start,
    periodEnd: LAST_YEAR.end,
    courseId: "c1",
    createdAt: iso(-400 * D),
    archivedAt: null,
    roster: makeStudents(18, 1, "r2"),
  },
  {
    id: "r3",
    name: "EMB-2026",
    period: "2026-A",
    periodStart: NOW.start,
    periodEnd: NOW.end,
    courseId: "c2",
    createdAt: iso(-30 * D),
    archivedAt: null,
    roster: makeStudents(12, 0.6, "r3"),
  },
  // A name a teacher really gives a classroom, and one that outgrows the
  // 240 px sidebar: the row it lands on has to stay readable (#153).
  {
    id: "r4",
    name: "Prog-C-2026-2027-test",
    period: "2026-A",
    periodStart: null,
    periodEnd: null,
    courseId: "c1",
    createdAt: iso(-5 * D),
    archivedAt: null,
    roster: makeStudents(3, 1, "r4"),
  },
  {
    id: "r5",
    name: "ALG-2024",
    period: "2024-A",
    periodStart: null,
    periodEnd: null,
    courseId: "c3",
    createdAt: iso(-750 * D),
    archivedAt: null,
    roster: makeStudents(20, 1, "r5"),
  },
  // A past year, archived: reached from the course card's "Show archived".
  {
    id: "r6",
    name: "PRG1-2024",
    period: "2024-A",
    periodStart: null,
    periodEnd: null,
    courseId: "c1",
    createdAt: iso(-760 * D),
    archivedAt: iso(-300 * D),
    roster: makeStudents(22, 1, "r6"),
  },
];

/** The mock administrator's address: the role rule's `SUPER_ADMIN_EMAIL`. */
export const ADMIN_EMAIL = "admin@heig-vd.ch";

export const teachers: Omit<AdminTeacher, "codespace" | "admin">[] = [
  {
    id: "t1",
    email: "ada.lovelace@heig-vd.ch",
    givenName: "Ada",
    familyName: "Lovelace",
    avatarUrl: null,
    signedUp: true,
    courses: 3,
    lastLoginAt: iso(-2 * H),
    grantedAt: iso(-400 * D),
  },
  {
    id: "t2",
    email: "grace.hopper@heig-vd.ch",
    givenName: "Grace",
    familyName: "Hopper",
    avatarUrl: null,
    signedUp: true,
    courses: 1,
    lastLoginAt: iso(-30 * D),
    grantedAt: iso(-390 * D),
  },
  {
    id: "t3",
    email: "linus.t@heig-vd.ch",
    givenName: null,
    familyName: null,
    avatarUrl: null,
    signedUp: false,
    courses: 0,
    lastLoginAt: null,
    grantedAt: iso(-1 * D),
  },
  // Colleagues with no seat on any pool: what the invite picker offers.
  {
    id: "t4",
    email: "margaret.hamilton@heig-vd.ch",
    givenName: "Margaret",
    familyName: "Hamilton",
    avatarUrl: null,
    signedUp: true,
    courses: 2,
    lastLoginAt: iso(-3 * D),
    grantedAt: iso(-300 * D),
  },
  {
    id: "t5",
    email: "barbara.liskov@heig-vd.ch",
    givenName: "Barbara",
    familyName: "Liskov",
    avatarUrl: null,
    signedUp: true,
    courses: 1,
    lastLoginAt: iso(-12 * D),
    grantedAt: iso(-250 * D),
  },
  {
    id: "t6",
    email: "dennis.ritchie@heig-vd.ch",
    givenName: "Dennis",
    familyName: "Ritchie",
    avatarUrl: null,
    signedUp: true,
    courses: 4,
    lastLoginAt: iso(-1 * H),
    grantedAt: iso(-500 * D),
  },
  // The administrator's own address, granted for its workspace quota (ADR-047, amendment 2026-11-16).
  {
    id: "t-admin",
    email: ADMIN_EMAIL,
    givenName: "Admin",
    familyName: "Démo",
    avatarUrl: null,
    signedUp: true,
    courses: 1,
    lastLoginAt: iso(-3 * H),
    grantedAt: iso(-1 * D),
  },
];

/**
 * `?many=1`: 8 courses, 30 classrooms, 120 students on the first one — and a
 * staff of twelve on the first course, which is what makes the row of discs
 * hit its cap and show the "+N" the ordinary scene never reaches.
 */
function inflate() {
  rooms[0]!.roster = makeStudents(120, 0.8, "r1");
  const first = courses[0]!;
  for (let i = first.staff.length; i < 12; i += 1) {
    const givenName = FIRST[i]!;
    const familyName = LAST[i]!;
    first.staff.push({
      userId: `u-staff${i + 1}`,
      givenName,
      familyName,
      email: `${slug(givenName)}.${slug(familyName)}@heig-vd.ch`,
      avatarUrl: null,
      role: "assistant",
    });
  }
  const topics = ["Strings", "Structs", "Recursion", "Sorting", "Files", "Makefiles", "Tests", "Pointers"];
  for (let i = courses.length; i < 8; i += 1) {
    courses.push({
      id: `c${i + 1}`,
      name: `Course ${i + 1} — ${topics[i % topics.length]}`,
      code: `C${i + 1}`,
      createdAt: iso(-(20 + i) * D),
      staff: staffOf(),
    });
  }
  for (let i = rooms.length; i < 30; i += 1) {
    const course = courses[i % courses.length]!;
    rooms.push({
      id: `r${i + 1}`,
      name: `${course.code}-${2020 + (i % 7)}`,
      period: `${2020 + (i % 7)}-A`,
      // Undated: the "show all" row of the sidebar needs more than twelve.
      periodStart: null,
      periodEnd: null,
      courseId: course.id,
      createdAt: iso(-(20 + i) * D),
      archivedAt: null,
      roster: makeStudents(6 + (i % 20), 0.7, `r${i + 1}`),
    });
  }
}

/** `?empty=1`: keep the app addressable, but strip every collection. */
function strip() {
  courses.length = 0;
  rooms.length = 0;
  teachers.length = 0;
}

if (flags.many) inflate();
if (flags.empty) strip();

// --- Views ---

/**
 * How many templates a course keeps. The templates live in `./evaluation`,
 * which imports this file: it plugs its count in here rather than this file
 * importing it back.
 */
export const templateCount = { of: (_courseId: string): number => 0 };

/**
 * The reader's role on a course: their seat's, or an owner's for anyone
 * without one (the admin persona, as under Super Powers).
 */
export const myRoleOn = (courseId: string | null | undefined): CourseRole =>
  courses.find((c) => c.id === courseId)?.staff.find((s) => s.userId === ME_TEACHER.userId)?.role ??
  "owner";

const courseSummary = (c: Course): CourseSummary => ({
  id: c.id,
  name: c.name,
  code: c.code,
  icon: c.icon ?? null,
  color: c.color ?? null,
  createdAt: c.createdAt,
  hidden: c.hidden ?? false,
  myRole: myRoleOn(c.id),
  templates: templateCount.of(c.id),
  staff: c.staff,
  classrooms: rooms
    .filter((r) => r.courseId === c.id && !r.archivedAt)
    .map((r) => ({
      id: r.id,
      name: r.name,
      period: r.period,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      courseId: c.id,
      courseName: c.name,
      courseCode: c.code,
      createdAt: r.createdAt,
      archivedAt: r.archivedAt,
      students: r.roster.filter((s) => !s.staff).length,
      claimed: r.roster.filter((s) => !s.staff && s.status === "claimed").length,
      journal: classroomJournal.signal(r.id),
    })),
});

const classroomDetail = (r: Room): ClassroomDetail => {
  const c = courses.find((x) => x.id === r.courseId)!;
  return {
    id: r.id,
    name: r.name,
    period: r.period,
    periodStart: r.periodStart,
    periodEnd: r.periodEnd,
    archivedAt: r.archivedAt,
    drillEnabled: (r.drillEnabledAt ?? null) !== null,
    course: { id: c.id, name: c.name, code: c.code },
    roster: r.roster,
  };
};

export const studentRooms = (): StudentClassroom[] =>
  rooms.slice(0, 2).map((r) => {
    const c = courses.find((x) => x.id === r.courseId)!;
    return {
      id: r.id,
      name: r.name,
      period: r.period,
      courseName: c.name,
      courseCode: c.code,
      teachers: c.staff.map((s) => `${s.givenName} ${s.familyName}`),
      timeBonusPercent: r.id === "r1" ? 25 : 0,
    };
  });

export const courseOr404 = (id: string) => {
  const c = courses.find((x) => x.id === id);
  if (!c) throw new MockError(404, "Course not found");
  return c;
};
/** The students of a classroom, staff excluded, in dashboard-row order. */
export const classroomRoster = (classroomId: string): RosterEntry[] =>
  (rooms.find((r) => r.id === classroomId)?.roster ?? []).filter((s) => !s.staff);

export const roomOr404 = (id: string) => {
  const r = rooms.find((x) => x.id === id);
  if (!r) throw new MockError(404, "Classroom not found");
  return r;
};

// --- Courses ---

on("GET", "/app/api/courses", () => courses.map(courseSummary));
on("POST", "/app/api/courses", (_m, body) => {
  const c: Course = {
    id: nextId("c"),
    name: String(body.name),
    code: String(body.code).toUpperCase(),
    icon: typeof body.icon === "string" ? body.icon : null,
    color: PoolColor.safeParse(body.color).data ?? null,
    createdAt: iso(0),
    staff: [{ ...ME_TEACHER, role: "owner" }],
  };
  courses.push(c);
  return courseSummary(c);
});
on("PATCH", "/app/api/courses/:id", (m, body) => {
  const c = courseOr404(m.groups!.id!);
  if (typeof body.name === "string") c.name = body.name;
  if (typeof body.code === "string") c.code = body.code.toUpperCase();
  if ("icon" in body) c.icon = typeof body.icon === "string" ? body.icon : null;
  if ("color" in body) c.color = PoolColor.safeParse(body.color).data ?? null;
  return courseSummary(c);
});
on("DELETE", "/app/api/courses/:id", (m) => {
  refuseStudentWork(rooms.filter((r) => r.courseId === m.groups!.id).map((r) => r.id));
  const i = courses.findIndex((c) => c.id === m.groups!.id);
  if (i >= 0) {
    const [c] = courses.splice(i, 1);
    for (let k = rooms.length - 1; k >= 0; k -= 1) {
      if (rooms[k]!.courseId === c!.id) rooms.splice(k, 1);
    }
  }
  return undefined;
});
on("POST", "/app/api/courses/:id/hide", (m) => {
  courseOr404(m.groups!.id!).hidden = true;
  return undefined;
});
on("POST", "/app/api/courses/:id/unhide", (m) => {
  courseOr404(m.groups!.id!).hidden = false;
  return undefined;
});
/**
 * `TeacherCandidates`: the teachers who signed in, minus those `seated`
 * holds, matched on name or address — the pool's share sheet and the
 * course's "Add a person" both ask it.
 */
export const teacherCandidates = (seated: (t: (typeof teachers)[number]) => boolean, url: URL) => {
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  return teachers
    .filter((t) => t.signedUp && !seated(t))
    .filter((t) => `${t.givenName ?? ""} ${t.familyName ?? ""} ${t.email}`.toLowerCase().includes(q))
    .slice(0, 10)
    .map((t) => ({
      userId: t.id,
      email: t.email,
      givenName: t.givenName ?? "",
      familyName: t.familyName ?? "",
    }));
};
on("GET", "/app/api/courses/:id/staff/candidates", (m, _body, url) => {
  const c = courseOr404(m.groups!.id!);
  return teacherCandidates((t) => c.staff.some((s) => s.userId === t.id || s.email === t.email), url);
});
on("POST", "/app/api/courses/:id/staff", (m, body) => {
  const c = courseOr404(m.groups!.id!);
  const role: CourseRole = body.role === "owner" ? "owner" : "assistant";
  // Picked in the list (`userId`), or spelled out as an address.
  const picked = body.userId === undefined ? undefined : teachers.find((t) => t.id === body.userId && t.signedUp);
  if (body.userId !== undefined && !picked) {
    throw new MockPayload(409, { error: "unknown_account", message: "No teacher has this account" });
  }
  const email = picked?.email ?? String(body.email).trim().toLowerCase();
  if (c.staff.some((s) => s.email === email)) {
    throw new MockPayload(409, { error: "already_staff", message: "This account is already on the staff" });
  }
  const [prenom = "New", nom = "Member"] = email.split("@")[0]!.split(".");
  const userId = picked?.id ?? nextId("u");
  c.staff.push({
    userId,
    givenName: picked?.givenName ?? prenom,
    familyName: picked?.familyName ?? nom,
    email,
    avatarUrl: null,
    role,
  });
  return { userId, role };
});

/** The server's last-owner rule (ADR-068): the seat, or the 409 that keeps the last owner. */
const seatChange = (c: Course, uid: string, next: CourseRole | "remove") => {
  const seat = c.staff.find((s) => s.userId === uid);
  if (!seat) throw new MockError(404, "Not found");
  const owners = c.staff.filter((s) => s.role === "owner").length;
  if (seat.role === "owner" && next !== "owner" && owners <= 1) {
    throw new MockPayload(409, { error: "last_owner", message: "A course keeps at least one owner" });
  }
  return seat;
};
on("PATCH", "/app/api/courses/:id/staff/:uid", (m, body) => {
  const c = courseOr404(m.groups!.id!);
  const role: CourseRole = body.role === "owner" ? "owner" : "assistant";
  seatChange(c, m.groups!.uid!, role).role = role;
  return { userId: m.groups!.uid, role };
});
on("DELETE", "/app/api/courses/:id/staff/:uid", (m) => {
  const c = courseOr404(m.groups!.id!);
  seatChange(c, m.groups!.uid!, "remove");
  c.staff = c.staff.filter((s) => s.userId !== m.groups!.uid);
  return undefined;
});
// --- The concepts a course declares (F-ORG-12, ADR-081 §8) ---
on("PUT", "/app/api/courses/:id/concepts", (m, body) => {
  const course = courseOr404(m.groups!.id!);
  setCourseConceptIds(course.id, Array.isArray(body.conceptIds) ? (body.conceptIds as string[]) : []);
  return { concepts: courseConceptRefs(course.id) };
});

// --- The course's catalog of conditions (F-ORG-16) ---

/**
 * PRG1's catalog: the first two of the draft exam's conditions came from it
 * (`mock/evaluation.ts` links them), two more wait unticked, and one is
 * archived. The other courses start empty (`?empty=1` empties PRG1's too).
 */
export const MOCK_CATALOG: Record<string, CourseCondition[]> = {
  c1: flags.empty
    ? []
    : [
        { id: "0f6c7a52-6d1f-4c43-9a0e-7f1b8c2d3e41", ...MOCK_CONDITIONS[0]!, archivedAt: null },
        { id: "1a7d8b63-7e2a-4d54-8b1f-8a2c9d3e4f52", ...MOCK_CONDITIONS[1]!, archivedAt: null },
        { id: "2b8e9c74-8f3b-4e65-9c2a-9b3d0e4f5a63", kind: "allowed", text: "Une calculatrice non programmable", archivedAt: null },
        { id: "3c9f0d85-9a4c-4f76-8d3b-0c4e1f5a6b74", kind: "info", text: "Les sorties sont autorisées après 30 minutes", archivedAt: null },
        { id: "4d0a1e96-0b5d-4a87-9e4c-1d5f2a6b7c85", kind: "provided", text: "Une feuille de brouillon", archivedAt: iso(-120 * D) },
      ],
};
const catalogOf = (courseId: string) => (MOCK_CATALOG[courseOr404(courseId).id] ??= []);
const catalogEntry = (m: RegExpMatchArray) => {
  const entry = catalogOf(m.groups!.id!).find((e) => e.id === m.groups!.cid);
  if (!entry) throw new MockError(404, "Not found");
  return entry;
};
on("GET", "/app/api/courses/:id/conditions", (m) => {
  const all = catalogOf(m.groups!.id!);
  return [...all.filter((e) => e.archivedAt === null), ...all.filter((e) => e.archivedAt !== null)];
});
on("POST", "/app/api/courses/:id/conditions", (m, body) => {
  const entry: CourseCondition = {
    id: crypto.randomUUID(),
    kind: ConditionKind.catch("allowed").parse(body.kind),
    text: String(body.text).trim(),
    archivedAt: null,
  };
  catalogOf(m.groups!.id!).push(entry);
  return entry;
});
on("PATCH", "/app/api/courses/:id/conditions/:cid", (m, body) => {
  const entry = catalogEntry(m);
  if (body.kind !== undefined) entry.kind = ConditionKind.catch("allowed").parse(body.kind);
  if (typeof body.text === "string") entry.text = body.text.trim();
  return entry;
});
on("PUT", "/app/api/courses/:id/conditions/order", (m, body) => {
  const all = catalogOf(m.groups!.id!);
  const ids = Array.isArray(body.ids) ? (body.ids as string[]) : [];
  const ordered = ids.map((id) => all.find((e) => e.id === id)!).filter(Boolean);
  all.splice(0, all.length, ...ordered, ...all.filter((e) => !ids.includes(e.id)));
  return undefined;
});
for (const [path, archived] of [["archive", true], ["unarchive", false]] as const) {
  on("POST", `/app/api/courses/:id/conditions/:cid/${path}`, (m) => {
    const entry = catalogEntry(m);
    entry.archivedAt = archived ? (entry.archivedAt ?? iso(0)) : null;
    if (!archived) {
      // Brought back, it goes last, as on the server.
      const all = catalogOf(m.groups!.id!);
      all.splice(all.indexOf(entry), 1);
      all.push(entry);
    }
    return entry;
  });
}

on("POST", "/app/api/courses/:id/classrooms", (m, body) => {
  const c = courseOr404(m.groups!.id!);
  const r: Room = {
    id: nextId("r"),
    name: String(body.name),
    period: String(body.period ?? ""),
    periodStart: typeof body.periodStart === "string" ? body.periodStart : null,
    periodEnd: typeof body.periodEnd === "string" ? body.periodEnd : null,
    courseId: c.id,
    createdAt: iso(0),
    archivedAt: null,
    roster: [],
  };
  rooms.push(r);
  return r;
});

// --- Classrooms ---

on("GET", "/app/api/classrooms/:id", (m) => classroomDetail(roomOr404(m.groups!.id!)));
on("PATCH", "/app/api/classrooms/:id", (m, body) => {
  const r = roomOr404(m.groups!.id!);
  if (typeof body.name === "string") r.name = body.name;
  if (typeof body.period === "string") r.period = body.period;
  if (body.periodStart !== undefined) r.periodStart = (body.periodStart as string | null) ?? null;
  if (body.periodEnd !== undefined) r.periodEnd = (body.periodEnd as string | null) ?? null;
  return classroomDetail(r);
});
on("DELETE", "/app/api/classrooms/:id", (m, _body, url) => {
  refuseStudentWork([m.groups!.id!]);
  // A Quiz-mode journal with pages goes with its classroom only by name (F-ORG-09).
  const refused = classroomJournal.removalRefusal(m.groups!.id!, url);
  if (refused) throw refused;
  const i = rooms.findIndex((r) => r.id === m.groups!.id);
  if (i >= 0) rooms.splice(i, 1);
  return undefined;
});
on("POST", "/app/api/classrooms/:id/archive", (m) => {
  roomOr404(m.groups!.id!).archivedAt = iso(0);
  return undefined;
});
on("POST", "/app/api/classrooms/:id/unarchive", (m) => {
  roomOr404(m.groups!.id!).archivedAt = null;
  return undefined;
});
on("POST", "/app/api/classrooms/:id/self-enroll", (m, _body, url) => {
  const r = roomOr404(m.groups!.id!);
  // ADR-018: a student line holding the address becomes the staff seat only once confirmed.
  const line = r.roster.find((s) => s.email === me?.email);
  if (line && !line.staff) {
    if (url.searchParams.get("convert") !== "1") {
      throw new MockPayload(409, { error: "student_line", message: "A student line holds your address" });
    }
    line.staff = true;
    line.status = "claimed";
  }
  if (me && !line) {
    r.roster.push({
      id: nextId("s"),
      nom: me.familyName,
      prenom: me.givenName,
      email: me.email,
      status: "claimed",
      conflictFlag: false,
      staff: true,
      timeBonusPercent: 0,
      note: null,
      lastLoginAt: iso(0),
      avatarUrl: null,
      userId: me.id,
      githubLogin: null,
    });
  }
  return undefined;
});

// --- Roster ---

on("POST", "/app/api/classrooms/:id/roster", (m, body) => {
  const r = roomOr404(m.groups!.id!);
  const rowsIn = (body.rows as (string | null)[][] | undefined) ?? [];
  for (const row of rowsIn.slice(1)) {
    const [nom, prenom, email, bonus] = row;
    if (!nom || !prenom || !email) continue;
    r.roster.push({
      id: nextId("s"),
      nom,
      prenom,
      email,
      status: "pending",
      conflictFlag: false,
      staff: false,
      timeBonusPercent: Number(bonus ?? 0) || 0,
      note: null,
      lastLoginAt: null,
      avatarUrl: null,
      userId: null,
      githubLogin: null,
    });
  }
  if (rowsIn.length === 0) {
    // CSV text: add three placeholder students so the flow shows something.
    r.roster.push(...makeStudents(3, 0, nextId("s")));
  }
  return { rows: Math.max(rowsIn.length - 1, 3), inserted: Math.max(rowsIn.length - 1, 3), updated: 0 };
});
/**
 * The student search (ADR-133): the school is every first name with every
 * last name of the mock, at HEIG-VD, less who the roster holds already.
 */
const school = FIRST.flatMap((givenName) =>
  LAST.map((familyName) => ({ givenName, familyName, email: `${slug(givenName)}.${slug(familyName)}@heig-vd.ch` })),
);
on("GET", "/app/api/classrooms/:id/roster/candidates", (m, _body, url) => {
  const r = roomOr404(m.groups!.id!);
  const words = searchWords(url.searchParams.get("q") ?? "");
  return school
    .filter((p) => !r.roster.some((s) => s.email === p.email))
    .filter((p) => matchesEveryWord(words, [p.givenName, p.familyName, p.email]))
    .sort((a, b) => a.familyName.localeCompare(b.familyName) || a.givenName.localeCompare(b.givenName))
    .slice(0, STUDENT_SEARCH_LIMIT);
});
on("POST", "/app/api/classrooms/:id/roster/line", (m, body) => {
  const r = roomOr404(m.groups!.id!);
  const email = String(body.email).trim().toLowerCase();
  const picked = body.picked === true ? school.find((p) => p.email === email) : undefined;
  if (body.picked === true && !picked) throw new MockPayload(404, { error: "student_not_found", message: "No such student to add" });
  if (!r.roster.some((s) => s.email === email)) {
    r.roster.push({
      id: nextId("s"),
      nom: picked?.familyName ?? "",
      prenom: picked?.givenName ?? "",
      email,
      status: "pending",
      conflictFlag: false,
      staff: false,
      timeBonusPercent: Number(body.timeBonusPercent ?? 0) || 0,
      note: null,
      lastLoginAt: null,
      avatarUrl: null,
      userId: null,
      githubLogin: null,
    });
  }
  return { ok: true };
});
on("PATCH", "/app/api/classrooms/:id/roster/:eid", (m, body) => {
  const r = roomOr404(m.groups!.id!);
  const s = r.roster.find((x) => x.id === m.groups!.eid);
  if (s) Object.assign(s, body);
  return undefined;
});
on("DELETE", "/app/api/classrooms/:id/roster/:eid", (m) => {
  const r = roomOr404(m.groups!.id!);
  r.roster = r.roster.filter((x) => x.id !== m.groups!.eid);
  return undefined;
});
on("POST", "/app/api/classrooms/:id/roster/:eid/unclaim", (m) => {
  const r = roomOr404(m.groups!.id!);
  const s = r.roster.find((x) => x.id === m.groups!.eid);
  if (s) Object.assign(s, { status: "pending", conflictFlag: false, userId: null });
  return undefined;
});
// ADR-034: the one-time link an admin copies. `?as=student&impersonating=1`
// shows what opening it looks like.
on("POST", "/app/api/classrooms/:id/roster/:eid/impersonation", (): ImpersonationLink => ({
  url: `${window.location.origin}/app/auth/as/mock-${nextId("link")}`,
}));

// --- Student ---

on("GET", "/app/api/student/classrooms", () => studentRooms());
