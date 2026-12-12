import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  EvaluationCard,
  PracticeCard,
  StudentClassroomPage,
  StudentPollCard,
  StudentProjectCard,
  StudentSurveyActivityCard,
} from "@quiz/contracts";

import { fail, mockFetch, ok, renderWithProviders } from "../test/render";
import { mostUrgent, StudentClassroom } from "./StudentClassroom";

/*
 * The student's page of one classroom (F-ORG-15, M5-02). The Journal tab
 * shows exactly when the classroom has a journal (M4-05), which a platform
 * without Quiz's App never reports. `StudentClassroom.journal.test.tsx`
 * covers the tab itself.
 */

const card = (over: Partial<EvaluationCard>): EvaluationCard & { kind: "evaluation" } => ({
  kind: "evaluation",
  id: "e1",
  title: "Quiz 3 — Pointeurs",
  mode: "exam",
  state: "running",
  classroomId: "r1",
  classroomName: "PRG1-2026",
  courseCode: "PRG1",
  opensAt: null,
  closesAt: null,
  durationS: 1200,
  attemptId: null,
  attemptState: null,
  attemptStartedAt: null,
  grade: null,
  deadlineAt: null,
  retakes: null,
  results: "none",
  trustedClients: [],
  conditions: null,
  ...over,
});

const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

const classroomPage = (over: Partial<StudentClassroomPage> = {}): StudentClassroomPage => ({
  classroom: {
    id: "r1",
    name: "PRG1-2026",
    period: "2026-A",
    courseName: "Programmation C",
    courseCode: "PRG1",
    teachers: ["Prof Démo", "Pierre Roulet"],
    timeBonusPercent: 25,
    archived: false,
  },
  activities: {
    polls: [],
    groupSets: [],
    open: [
      card({ id: "e-late", title: "Série 3 — Pointeurs", mode: "exercise", closesAt: inMinutes(3 * 24 * 60) }),
      card({ id: "e-soon", title: "Quiz 3 — Pointeurs", closesAt: inMinutes(20) }),
    ],
    upcoming: [card({ id: "e-next", title: "Série 4 — Récursivité", state: "scheduled", opensAt: inMinutes(600) })],
    past: [
      card({
        id: "e-past",
        title: "Quiz 2 — Tableaux",
        state: "released",
        attemptId: "a2",
        attemptState: "submitted",
        results: "available",
      }),
    ],
  },
  practice: [],
  hasJournal: false,
  hasGroups: false,
  seat: "student",
  serverNow: new Date().toISOString(),
  ...over,
});

const practiceCard = (over: Partial<PracticeCard>): PracticeCard => ({
  id: "e-over",
  title: "Série 2 — Boucles",
  classroomId: "r1",
  classroomName: "PRG1-2026",
  courseCode: "PRG1",
  closedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  openAttemptId: null,
  count: 0,
  printable: true,
  last: null,
  ...over,
});

const URL_R1 = "GET /app/api/student/classrooms/r1";

const render = (navigate = vi.fn()) => ({
  navigate,
  ...renderWithProviders(<StudentClassroom id="r1" tab="activities" navigate={navigate} />),
});

/** The card holding `title`. */
const cardOf = async (title: string) =>
  within((await screen.findByText(title)).closest("div.rounded-card") as HTMLElement);

describe("the student classroom page", () => {
  it("names the classroom, its course, period and teachers, and the student's time bonus", async () => {
    mockFetch({ [URL_R1]: ok(classroomPage()) });
    const { navigate } = render();
    expect(await screen.findByRole("heading", { level: 1, name: "PRG1-2026" })).toBeVisible();
    expect(screen.getByText("PRG1 — Programmation C · 2026-A")).toBeVisible();
    expect(screen.getByText("Taught by Prof Démo, Pierre Roulet")).toBeVisible();
    expect(screen.getByText("Extra time: +25%")).toBeVisible();
    expect(screen.queryByText("archived")).toBeNull();

    // The student's trail: their Courses, then the classroom as the current page; never a staff link.
    const trail = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(trail).getByText("PRG1-2026")).toHaveAttribute("aria-current", "page");
    // The full trail and the phone's way back: both lead to the student's Courses.
    expect(within(trail).getAllByRole("link")).toHaveLength(2);
    await userEvent.click(within(trail).getByRole("link", { name: "Courses" }));
    expect(navigate).toHaveBeenCalledWith({ view: "studentCourses" });
  });

  it("badges a teacher's staff seat, and says its attempts count in no class result (ADR-018)", async () => {
    mockFetch({ [URL_R1]: ok(classroomPage({ seat: "staff" })) });
    render();
    await screen.findByRole("heading", { level: 1, name: /PRG1-2026/ });
    expect(screen.getByText("staff")).toBeVisible();
    expect(screen.getByText("Your attempts here count in no class result.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Join as student" })).toBeNull();
  });

  it("makes Join as student the one primary of a teacher without a seat, and joins (ADR-018)", async () => {
    const seatless = classroomPage({
      seat: "none",
      activities: { polls: [], groupSets: [], open: [], upcoming: [], past: [] },
    });
    let joined = false;
    const { calls } = mockFetch({
      [URL_R1]: () => ok(joined ? classroomPage({ seat: "staff" }) : seatless),
      "POST /app/api/classrooms/r1/self-enroll": () => {
        joined = true;
        return ok({ ok: true });
      },
    });
    render();
    const join = await screen.findByRole("button", { name: "Join as student" });
    expect(screen.getByText("You hold no seat in this classroom")).toBeVisible();
    // The page's one primary: no activity button competes with it.
    expect([...document.querySelectorAll("button.bg-accent")]).toEqual([join]);
    await userEvent.click(join);
    expect(await screen.findByText("Your attempts here count in no class result.")).toBeVisible();
    expect(calls.filter((c) => c.method === "POST").map((c) => c.url)).toEqual(["/app/api/classrooms/r1/self-enroll"]);
  });

  it("asks before turning the student line holding the teacher's address into their seat", async () => {
    const seatless = classroomPage({
      seat: "none",
      activities: { polls: [], groupSets: [], open: [], upcoming: [], past: [] },
    });
    const { calls } = mockFetch({
      [URL_R1]: ok(seatless),
      "POST /app/api/classrooms/r1/self-enroll": fail(409, { error: "student_line" }),
      "POST /app/api/classrooms/r1/self-enroll?convert=1": ok({ ok: true }),
    });
    render();
    await userEvent.click(await screen.findByRole("button", { name: "Join as student" }));
    expect(await screen.findByText("Your address is on the roster")).toBeVisible();
    expect(calls.some((c) => c.url.endsWith("?convert=1"))).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Use this line" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/app/api/classrooms/r1/self-enroll?convert=1")).toBe(true));
  });

  it("converts nothing when the teacher declines", async () => {
    const { calls } = mockFetch({
      [URL_R1]: ok(classroomPage({ seat: "none", activities: { polls: [], groupSets: [], open: [], upcoming: [], past: [] } })),
      "POST /app/api/classrooms/r1/self-enroll": fail(409, { error: "student_line" }),
    });
    render();
    await userEvent.click(await screen.findByRole("button", { name: "Join as student" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(calls.some((c) => c.url.endsWith("?convert=1"))).toBe(false);
  });

  it("says an archived classroom is archived", async () => {
    const page = classroomPage();
    mockFetch({ [URL_R1]: ok({ ...page, classroom: { ...page.classroom, archived: true } }) });
    render();
    expect(await screen.findByText("archived")).toBeVisible();
  });

  it("groups the activities, and lights ONE button: the open one that closes first", async () => {
    mockFetch({ [URL_R1]: ok(classroomPage()) });
    const { navigate } = render();
    await screen.findByText("Quiz 3 — Pointeurs");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Open now",
      "Coming up",
      "Past evaluations",
    ]);

    const soon = (await cardOf("Quiz 3 — Pointeurs")).getByRole("button", { name: "Start" });
    const late = (await cardOf("Série 3 — Pointeurs")).getByRole("button", { name: "Start" });
    const review = (await cardOf("Quiz 2 — Tableaux")).getByRole("button", { name: "See my results" });
    expect(soon).toHaveClass("bg-accent");
    for (const other of [late, review]) expect(other).not.toHaveClass("bg-accent");
    expect(document.querySelectorAll("button.bg-accent")).toHaveLength(1);

    // The page is the classroom's: no row repeats its name.
    expect(screen.queryByText("PRG1 · PRG1-2026")).toBeNull();

    await userEvent.click(soon);
    expect(navigate).toHaveBeenCalledWith({ view: "attempt", evaluationId: "e-soon" });
  });

  it("lists the Past series to practise (ADR-122), beside the official attempt in Past, never in the accent (#1004)", async () => {
    const page = classroomPage();
    // The exercise is in both lists: its practice in the Past series, its official attempt in Past.
    const over = card({
      id: "e-over",
      title: "Série 2 — Boucles",
      mode: "exercise",
      state: "released",
      attemptId: "a-over",
      attemptState: "submitted",
      results: "available",
    });
    mockFetch({
      [URL_R1]: ok({
        ...page,
        activities: { ...page.activities, past: [...page.activities.past, over] },
        practice: [practiceCard({})],
      }),
    });
    const { navigate } = render();
    await screen.findAllByText("Série 2 — Boucles");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Open now",
      "Coming up",
      "Practice on past evaluations",
      "Past evaluations",
    ]);
    const rows = screen.getAllByText("Série 2 — Boucles").map((el) => within(el.closest("div.rounded-card") as HTMLElement));
    expect(rows).toHaveLength(2);
    // The page is the classroom's: no "course · classroom" line.
    expect(screen.queryByText("PRG1 · PRG1-2026")).toBeNull();

    // The official attempt keeps its Review button in Past.
    const official = rows.find((r) => r.queryByRole("button", { name: "See my results" }) !== null);
    expect(official).toBeDefined();
    const practise = rows.flatMap((r) => r.queryAllByRole("button", { name: "Practise" }));
    expect(practise).toHaveLength(1);
    expect(practise[0]).not.toHaveClass("bg-accent");
    expect(document.querySelectorAll("button.bg-accent")).toHaveLength(1);
    await userEvent.click(practise[0]!);
    expect(navigate).toHaveBeenCalledWith({ view: "attempt", evaluationId: "e-over", practice: true });
  });

  it("says there is nothing to do, and leaves out the empty groups", async () => {
    mockFetch({ [URL_R1]: ok(classroomPage({ activities: { polls: [], groupSets: [], open: [], upcoming: [], past: [] } })) });
    render();
    expect(await screen.findByText("Nothing to do in this classroom right now")).toBeVisible();
    expect(screen.queryByText("Coming up")).toBeNull();
    expect(screen.queryByText("Past evaluations")).toBeNull();
    expect(document.querySelectorAll("button.bg-accent")).toHaveLength(0);
  });

  it("shows the Journal tab in a production build, for a classroom that has one (M4-05)", async () => {
    mockFetch({ [URL_R1]: ok(classroomPage({ hasJournal: true })) });
    render();
    expect(await screen.findByRole("tab", { name: "Journal" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Activities" })).toHaveAttribute("aria-selected", "true");
  });

  it("shows Activities and Grades alone where the classroom has no journal, as without Quiz's App", async () => {
    mockFetch({ [URL_R1]: ok(classroomPage({ hasJournal: false })) });
    render();
    await screen.findByRole("heading", { level: 1, name: "PRG1-2026" });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Activities", "Grades"]);
    expect(screen.queryByRole("tab", { name: "Journal" })).toBeNull();
  });

  it("opens the Grades tab on its own address, and reads the gradebook there (F-GBOOK-05, M5-04)", async () => {
    mockFetch({ [URL_R1]: ok(classroomPage()), "GET /app/api/student/classrooms/r1/gradebook": ok({ classroomId: "r1", columns: [], cells: {} }) });
    const { navigate } = render();
    await userEvent.click(await screen.findByRole("tab", { name: "Grades" }));
    expect(navigate).toHaveBeenCalledWith({ view: "classroomGrades", id: "r1" });
  });

  it("draws the student's gradebook under the Grades tab, selected", async () => {
    mockFetch({
      [URL_R1]: ok(classroomPage()),
      "GET /app/api/student/classrooms/r1/gradebook": ok({ classroomId: "r1", columns: [], cells: {} }),
    });
    renderWithProviders(<StudentClassroom id="r1" tab="grades" navigate={vi.fn()} />);
    expect(await screen.findByText("No grades yet")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Grades" })).toHaveAttribute("aria-selected", "true");
  });

  it("draws the Groups tab while a set reaches the students, and its row in Open now, never the accent (F-PROJ-22)", async () => {
    const groupSets = [
      {
        id: "0190d3c4-0000-7000-8000-0000000000b1",
        classroomId: "r1",
        classroomName: "PRG1-2026",
        courseCode: "PRG1",
        name: "Projet final",
        openUntil: "2026-10-08T21:59:00.000Z",
        myGroup: null,
      },
    ];
    const page = classroomPage({ hasGroups: true });
    mockFetch({ [URL_R1]: ok({ ...page, activities: { ...page.activities, groupSets } }) });
    const { navigate } = render();
    const tab = await screen.findByRole("tab", { name: "Groups" });
    expect(screen.queryByRole("tab", { name: "Journal" })).toBeNull();
    const row = screen.getByText(/^Form your group until/).closest("div.rounded-card") as HTMLElement;
    expect(within(row).getByText("Projet final")).toBeInTheDocument();
    expect(within(row).getByText("You are in no group yet")).toBeInTheDocument();
    const choose = within(row).getByRole("button", { name: "Choose a group" });
    expect(choose.className).not.toContain("bg-accent");
    // The one accent stays the most urgent activity's.
    expect(document.querySelectorAll("button.bg-accent")).toHaveLength(1);
    await userEvent.click(choose);
    expect(navigate).toHaveBeenCalledWith({ view: "classroomGroups", id: "r1" });
    await userEvent.click(tab);
    expect(navigate).toHaveBeenLastCalledWith({ view: "classroomGroups", id: "r1" });
  });

  it("reads a 404 as a classroom that does not exist, with the way back to Courses", async () => {
    mockFetch({ [URL_R1]: fail(404, { message: "Not found" }) });
    const { navigate } = render();
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "This classroom does not exist, or you do not have access to it.",
      }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Back to courses" }));
    expect(navigate).toHaveBeenCalledWith({ view: "studentCourses" });
  });

  it("shows any other failure with a retry", async () => {
    mockFetch({ [URL_R1]: fail(500, { message: "Boom" }) });
    render();
    expect(await screen.findByRole("heading", { level: 1, name: "Could not load this classroom" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  });
});

// Product owner, 2026-10-01: the Coming up group by day, as on the home.
describe("the classroom page's Coming up group, by day", () => {
  // Sunday 4 October 2026, 20:00 local: tomorrow is next week's Monday.
  const at = (day: number, hh: number) => new Date(2026, 9, day, hh, 0).toISOString();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 9, 4, 20, 0));
  });
  afterEach(() => vi.useRealTimers());

  it("files the cards under their day, and draws no empty one", async () => {
    const upcoming = [
      card({ id: "e-tue", title: "Série 5 — Tris", state: "scheduled", opensAt: at(6, 8) }),
      card({ id: "e-mon", title: "Série 4 — Récursivité", state: "scheduled", opensAt: at(5, 8) }),
    ];
    mockFetch({ [URL_R1]: ok(classroomPage({ activities: { polls: [], groupSets: [], open: [], upcoming, past: [] } })) });
    render();
    await screen.findByText("Série 4 — Récursivité");
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Tomorrow", "Later"]);
    expect(within(screen.getByRole("list", { name: "Tomorrow" })).getByText("Série 4 — Récursivité")).toBeVisible();
    expect(within(screen.getByRole("list", { name: "Later" })).getByText("Série 5 — Tris")).toBeVisible();
    expect(screen.queryByText("Today")).toBeNull();
    expect(screen.queryByText("This week")).toBeNull();
  });
});

describe("mostUrgent", () => {
  const poll: StudentPollCard = { id: "p1", code: "ABC123", classroomId: "r1", classroomName: "PRG1-2026", courseCode: "PRG1" };

  it("is nothing when nothing is open", () => {
    expect(mostUrgent({ polls: [], open: [] })).toBeNull();
  });

  it("takes the card to do whose deadline comes first, the attempt's before the closing", () => {
    const open = [
      card({ id: "a", closesAt: inMinutes(60) }),
      card({ id: "b", closesAt: inMinutes(120), attemptState: "in_progress", deadlineAt: inMinutes(10) }),
    ];
    expect(mostUrgent({ polls: [poll], open })).toBe("b");
  });

  it("puts a running poll before a card with no deadline, and that card before a retake", () => {
    const open = [
      card({ id: "retake", closesAt: inMinutes(5), attemptId: "a1", attemptState: "submitted" }),
      card({ id: "free", closesAt: null }),
    ];
    expect(mostUrgent({ polls: [poll], open })).toBe("p1");
    expect(mostUrgent({ polls: [], open })).toBe("free");
    expect(mostUrgent({ polls: [], open: [open[0]!] })).toBe("retake");
  });

  it("keeps the server's order on a tie", () => {
    expect(mostUrgent({ polls: [], open: [card({ id: "x" }), card({ id: "y" })] })).toBe("x");
  });

  // M3-13: a project counts by its deadline while it asks something of the
  // student — to accept, to link GitHub, to accept the invitation; a ready
  // repository asks nothing and never takes the accent (F-ORG-15).
  it("ranks a project to accept by its deadline, and never a ready one", () => {
    const toAccept = project({ id: "pj-accept", deadlineAt: inMinutes(30) });
    const ready = project({
      id: "pj-ready",
      status: "in_progress",
      invitation: "accepted",
      repoFullName: "heig/labo-1-lea",
      repoUrl: "https://github.com/heig/labo-1-lea",
      work: null,
      deadlineAt: inMinutes(5),
    });
    const quiz = card({ id: "e", closesAt: inMinutes(60) });
    expect(mostUrgent({ polls: [], open: [quiz, toAccept] })).toBe("pj-accept");
    expect(mostUrgent({ polls: [], open: [quiz, ready] })).toBe("e");
    expect(mostUrgent({ polls: [], open: [ready] })).toBeNull();
    expect(mostUrgent({ polls: [], open: [ready, project({ id: "pj-link", githubLinked: false, deadlineAt: inMinutes(90) })] })).toBe("pj-link");
  });

  // ADR-153: a survey not sent yet ranks with the cards that have no grade at stake, whatever
  // its close; a sent one asks nothing (its changes are optional) and is never ranked.
  it("ranks a survey not sent after a card with a deadline, and never a sent one", () => {
    const toAnswer = survey({ id: "sv", closesAt: inMinutes(5) });
    const sent = survey({ id: "sv-sent", sent: true });
    const quiz = card({ id: "e", closesAt: inMinutes(60) });
    expect(mostUrgent({ polls: [], open: [toAnswer, quiz] })).toBe("e");
    expect(mostUrgent({ polls: [], open: [toAnswer] })).toBe("sv");
    expect(mostUrgent({ polls: [], open: [sent] })).toBeNull();
  });
});

const survey = (over: Partial<StudentSurveyActivityCard>): StudentSurveyActivityCard => ({
  kind: "survey",
  id: "sv",
  classroomId: "r1",
  classroomName: "PRG1-2026",
  courseCode: "PRG1",
  title: "Mid-term feedback",
  state: "open",
  opensAt: inMinutes(-60),
  closesAt: inMinutes(600),
  sent: false,
  started: false,
  ...over,
});

const project = (over: Partial<StudentProjectCard>): StudentProjectCard => ({
  kind: "project",
  id: "pj",
  title: "Labo 1 — Pointeurs",
  classroomId: "r1",
  classroomName: "PRG1-2026",
  courseCode: "PRG1",
  startAt: inMinutes(-60),
  deadlineAt: inMinutes(600),
  status: "to_accept",
  invitation: null,
  githubLinked: true,
  repoFullName: null,
  repoUrl: null,
  work: null,
  workspace: null,
  ...over,
});

describe("the project rows of the classroom page (M3-13)", () => {
  it("lights the project to accept when its deadline comes first, and draws a ready one as a link", async () => {
    const page = classroomPage();
    page.activities.open = [
      card({ id: "e-late", title: "Série 3 — Pointeurs", mode: "exercise", closesAt: inMinutes(3 * 24 * 60) }),
      project({ id: "pj-accept", title: "Labo 2 — Listes", deadlineAt: inMinutes(120) }),
      project({
        id: "pj-ready",
        title: "Labo 1 — Pointeurs",
        status: "in_progress",
        invitation: "accepted",
        repoFullName: "heig/labo-1-lea",
        repoUrl: "https://github.com/heig/labo-1-lea",
        deadlineAt: inMinutes(30),
      }),
    ];
    mockFetch({ [URL_R1]: ok(page) });
    render();
    const accept = (await cardOf("Labo 2 — Listes")).getByRole("button", { name: "Accept" });
    expect(accept).toHaveClass("bg-accent");
    expect(document.querySelectorAll(".bg-accent")).toHaveLength(1);
    const open = (await cardOf("Labo 1 — Pointeurs")).getByRole("link", { name: "Open repository" });
    expect(open).toHaveAttribute("href", "https://github.com/heig/labo-1-lea");
    expect((await cardOf("Série 3 — Pointeurs")).getByRole("button", { name: "Start" })).not.toHaveClass("bg-accent");
  });
});

/*
 * The Past group, which the classroom page keeps once the home's Past moved
 * to the Grades page (F-ORG-14, 2026-10-01): its line and its one button,
 * the shared `pastLine` and `useCardActions().review`. In French, as the
 * home tested them.
 */
describe("the classroom page's Past group (issue #203, F-EVAL-15)", () => {
  const renderFr = (past: EvaluationCard[], navigate = vi.fn()) => {
    const activities = { polls: [], groupSets: [], open: [], upcoming: [], past: past.map((c) => ({ ...c, kind: "evaluation" as const })) };
    mockFetch({ [URL_R1]: ok(classroomPage({ activities })) });
    renderWithProviders(<StudentClassroom id="r1" tab="activities" navigate={navigate} />, { locale: "fr" });
    return navigate;
  };

  const retaking = (over: Partial<EvaluationCard["retakes"] & object> = {}) =>
    card({
      id: "e9",
      title: "Série 3 — Entraînement",
      mode: "exercise",
      attemptId: "a9",
      attemptState: "submitted",
      retakes: {
        keep: "best",
        maxAttempts: 3,
        scope: "all",
        attemptCount: 2,
        canRetake: false,
        kept: { attemptId: "a8", attemptNumber: 1, score: { points: 7.5, totalPoints: 10, pendingCount: 0 } },
        ...over,
      },
    });

  // WP10: the one student results page, `/attempts/:id/feedback`.
  it("opens a past attempt's feedback", async () => {
    const navigate = renderFr([
      card({ id: "e3", title: "Quiz 2 — Tableaux", state: "released", attemptId: "a3", attemptState: "submitted", results: "available" }),
    ]);
    await userEvent.click(await screen.findByRole("button", { name: "Voir mes résultats" }));
    expect(navigate).toHaveBeenCalledWith({ view: "feedback", attemptId: "a3" });
  });

  // Issue #203: no button that leads to "not published yet".
  it("says the results are not out, with no button, when the server has none to show", async () => {
    renderFr([
      // Handed in while the quiz still runs, `on_release`.
      card({ id: "e5", title: "Quiz 4", attemptId: "a5", attemptState: "submitted", results: "pending" }),
      // Its time ran out, and the teacher closed it without releasing.
      card({ id: "e6", title: "Quiz 5", state: "closed", attemptId: "a6", attemptState: "expired", results: "pending" }),
      // Closed under `none`: nothing will ever be published, so no "yet".
      card({ id: "e7", title: "Quiz 6", state: "closed", attemptId: "a7", attemptState: "submitted", results: "none" }),
    ]);
    const quiz4 = await cardOf("Quiz 4");
    expect(quiz4.getByText("rendue")).toBeInTheDocument();
    expect(quiz4.getByText("résultats à venir")).toBeInTheDocument();
    const quiz5 = await cardOf("Quiz 5");
    expect(quiz5.getByText("temps écoulé")).toBeInTheDocument();
    expect(quiz5.getByText("résultats à venir")).toBeInTheDocument();
    expect((await cardOf("Quiz 6")).getByText("rendue")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Voir mes résultats" })).toBeNull();
  });

  // Issue #203: with none left the server lists it under Past, and the
  // button follows `results`.
  it("shows the kept score once no attempt is left, results only when available", async () => {
    const navigate = renderFr([
      retaking({ attemptCount: 3, keep: "last" }),
      { ...retaking({ attemptCount: 3 }), id: "e10", title: "Série 2 — Tableaux", state: "closed", results: "available" },
    ]);
    expect(await screen.findByText("Dernier résultat 7.5 / 10")).toBeInTheDocument();
    expect(screen.getAllByText("tentatives : 3 sur 3").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Recommencer" })).toBeNull();
    expect((await cardOf("Série 3 — Entraînement")).queryByRole("button")).toBeNull();
    await userEvent.click((await cardOf("Série 2 — Tableaux")).getByRole("button", { name: "Voir mes résultats" }));
    expect(navigate).toHaveBeenCalledWith({ view: "feedback", attemptId: "a8" });
  });

  it("prints no score the feedback policy hides", async () => {
    renderFr([
      {
        ...retaking({ kept: { attemptId: "a8", attemptNumber: 1, score: null } }),
        state: "closed",
        results: "pending",
      },
    ]);
    expect(await screen.findByText("tentatives : 2 sur 3")).toBeInTheDocument();
    expect(screen.getByText("résultats à venir")).toBeInTheDocument();
    expect(screen.queryByText(/score/)).toBeNull();
  });
});
