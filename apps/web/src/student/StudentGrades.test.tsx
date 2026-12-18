import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { EvaluationGradeRow, GradeGroup } from "@quiz/contracts";

import { fail, mockFetch, ok, renderWithProviders } from "../test/render";
import { StudentGrades } from "./StudentGrades";

/*
 * The student's Grades (F-ORG-14, F-RES-04): the page draws what the server
 * says and computes nothing — a grade only where the row carries one, a row
 * that opens only where it names an attempt.
 */

const URL = "GET /app/api/student/results";

const row = (over: Partial<EvaluationGradeRow> & Pick<EvaluationGradeRow, "evaluationId" | "title">): EvaluationGradeRow => ({
  kind: "evaluation",
  mode: "exam",
  date: "2026-09-20T10:00:00.000Z",
  status: "released",
  feedbackAttemptId: null,
  counts: (over.mode ?? "exam") === "exam",
  component: null,
  score: null,
  ...over,
});

const groups: GradeGroup[] = [
  {
    classroom: {
      id: "r1",
      name: "PRG1-2026",
      courseCode: "PRG1",
      courseName: "Programmation C",
      period: "2026-A",
      archived: false,
    },
    rows: [
      row({ evaluationId: "e1", title: "Quiz 3bis", status: "pending" }),
      row({
        evaluationId: "e2",
        title: "Quiz 2",
        feedbackAttemptId: "a2",
        score: { points: 8.5, totalPoints: 12, grade: 4.5, pendingCount: 0 },
      }),
      // Released under the policy `none`: the server sends no score.
      row({ evaluationId: "e3", title: "Série 8", mode: "exercise", status: "withheld" }),
      // Readable before the release: points, indicative, no grade.
      row({
        evaluationId: "e5",
        title: "Série 2",
        mode: "exercise",
        status: "available",
        feedbackAttemptId: "a5",
        score: { points: 7, totalPoints: 10, grade: null, pendingCount: 0 },
      }),
    ],
  },
  {
    classroom: {
      id: "r6",
      name: "PRG1-2024",
      courseCode: "PRG1",
      courseName: "Programmation C",
      period: "2024-A",
      archived: true,
    },
    rows: [row({ evaluationId: "e4", title: "Examen final", status: "missed", score: { points: 0, totalPoints: 40, grade: 1, pendingCount: 0 } })],
  },
];

const render = (navigate = vi.fn()) => ({
  navigate,
  ...renderWithProviders(<StudentGrades navigate={navigate} />),
});

/** The table row of `title` (the desktop rendering; the phone list repeats it). */
const tableRow = async (title: string) =>
  within((await screen.findAllByText(title))[0]!.closest("tr") as HTMLElement);

describe("the student's Grades", () => {
  it("groups by classroom, names the course and period, and marks an archived classroom", async () => {
    mockFetch({ [URL]: ok(groups) });
    render();
    expect(await screen.findByRole("heading", { level: 2, name: "PRG1-2026" })).toBeInTheDocument();
    expect(screen.getByText("PRG1 — Programmation C · 2026-A")).toBeInTheDocument();
    const archived = screen.getByRole("heading", { level: 2, name: /PRG1-2024/ });
    expect(within(archived).getByText("archived")).toBeInTheDocument();
  });

  it("prints the points and the grade the server sent, and a dash where it sent none", async () => {
    mockFetch({ [URL]: ok(groups) });
    render();
    const released = await tableRow("Quiz 2");
    expect(released.getByText("8.5 / 12")).toBeInTheDocument();
    expect(released.getByText("4.5")).toBeInTheDocument();
    expect(released.getByText("released")).toBeInTheDocument();
    for (const title of ["Quiz 3bis", "Série 8"]) {
      expect((await tableRow(title)).getAllByText("—")).toHaveLength(2);
    }
    expect((await tableRow("Quiz 3bis")).getByText("pending")).toBeInTheDocument();
    expect((await tableRow("Série 8")).getByText("grade withheld")).toBeInTheDocument();
    expect((await tableRow("Examen final")).getByText("not taken")).toBeInTheDocument();
  });

  it("says excused where the teacher excused the student, no points nor grade (#969)", async () => {
    // The server sends an excused exam with `counts: false`: it counts in no mean.
    const excused: GradeGroup[] = [
      {
        ...groups[0]!,
        rows: [
          row({ evaluationId: "e2", title: "Quiz 2", score: { points: 8.5, totalPoints: 12, grade: 4.5, pendingCount: 0 } }),
          row({ evaluationId: "e7", title: "Quiz 0", status: "excused", counts: false }),
        ],
      },
    ];
    mockFetch({ [URL]: ok(excused) });
    render();
    const line = await tableRow("Quiz 0");
    expect(line.getByText("excused")).toBeInTheDocument();
    expect(line.getAllByText("—")).toHaveLength(2);
    // Drawn under "Indicative", never with what counts toward the average.
    const indicative = screen.getByRole("region", { name: "Indicative" });
    expect(within(indicative).getAllByText("Quiz 0").length).toBeGreaterThan(0);
    expect(within(screen.getByRole("region", { name: "In the average" })).queryByText("Quiz 0")).toBeNull();
  });

  it("prints the points read before the release as indicative, and no grade", async () => {
    mockFetch({ [URL]: ok(groups) });
    render();
    const early = await tableRow("Série 2");
    expect(early.getByText("7 / 10")).toBeInTheDocument();
    expect(early.getByText("indicative")).toBeInTheDocument();
    expect(early.getByText("results ready")).toBeInTheDocument();
    expect(early.queryByText("—")).toBeNull();
  });

  it("opens the feedback of a row that names an attempt, and of no other", async () => {
    mockFetch({ [URL]: ok(groups) });
    const { navigate } = render();
    await userEvent.click((await tableRow("Quiz 2")).getByText("Quiz 2"));
    expect(navigate).toHaveBeenCalledWith({ view: "feedback", attemptId: "a2" });
    navigate.mockClear();
    await userEvent.click((await tableRow("Série 8")).getByText("Série 8"));
    expect(navigate).not.toHaveBeenCalled();
  });

  it("prints a released project's score out of its maximum, its grade, and opens the project's page", async () => {
    const project: GradeGroup = {
      ...groups[0]!,
      rows: [
        {
          kind: "project",
          projectId: "p1",
          title: "Lab 2",
          date: "2026-09-25T10:00:00.000Z",
          status: "released",
          counts: true,
          component: null,
          score: { points: 15, totalPoints: 20, grade: 4.8 },
        },
      ],
    };
    mockFetch({ [URL]: ok([project]) });
    const { navigate } = render();
    const lab = await tableRow("Lab 2");
    expect(lab.getAllByText("Project").length).toBeGreaterThan(0);
    expect(lab.getByText("15 / 20")).toBeInTheDocument();
    expect(lab.getByText("4.8")).toBeInTheDocument();
    expect(lab.getByText("released")).toBeInTheDocument();
    await userEvent.click(lab.getByText("Lab 2"));
    expect(navigate).toHaveBeenCalledWith({ view: "project", id: "p1" });
  });

  it("says excused on a project's row, no points nor grade, in no mean (product owner, 2026-11-06)", async () => {
    const project: GradeGroup = {
      ...groups[0]!,
      rows: [
        row({ evaluationId: "e2", title: "Quiz 2", score: { points: 8.5, totalPoints: 12, grade: 4.5, pendingCount: 0 } }),
        { kind: "project", projectId: "p2", title: "Lab 3", date: "2026-09-26T10:00:00.000Z", status: "excused", counts: false, component: null, score: null },
      ],
    };
    mockFetch({ [URL]: ok([project]) });
    const { navigate } = render();
    const lab = await tableRow("Lab 3");
    expect(lab.getByText("excused")).toBeInTheDocument();
    expect(lab.getAllByText("—")).toHaveLength(2);
    expect(within(screen.getByRole("region", { name: "Indicative" })).getAllByText("Lab 3").length).toBeGreaterThan(0);
    await userEvent.click(lab.getByText("Lab 3"));
    expect(navigate).toHaveBeenCalledWith({ view: "project", id: "p2" });
  });

  it("draws what counts first, then what does not count, its grades indicative in the ink (#803)", async () => {
    const room: GradeGroup = {
      ...groups[0]!,
      rows: [
        row({ evaluationId: "x1", title: "Série 1", mode: "exercise", score: { points: 3, totalPoints: 10, grade: 2.5, pendingCount: 0 } }),
        // An exercise the teacher counts in the mean: with the exams, its grade in its band's colour.
        row({ evaluationId: "x2", title: "Série bonus", mode: "exercise", counts: true, score: { points: 3, totalPoints: 10, grade: 2.5, pendingCount: 0 } }),
        row({ evaluationId: "e1", title: "Quiz 1", score: { points: 9, totalPoints: 10, grade: 5.5, pendingCount: 0 } }),
      ],
    };
    mockFetch({ [URL]: ok([room]) });
    render();
    const counting = await screen.findByRole("region", { name: "In the average" });
    const aside = screen.getByRole("region", { name: "Indicative" });
    expect(within(aside).getByText(/Not counted in your average unless your teacher includes them/)).toBeInTheDocument();
    // What counts comes first.
    expect(counting.compareDocumentPosition(aside)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(counting).getAllByText("Série bonus").length).toBeGreaterThan(0);
    expect(within(counting).getAllByText("Quiz 1").length).toBeGreaterThan(0);
    expect(within(aside).queryAllByText("Série bonus")).toHaveLength(0);
    expect(within(counting).getAllByText("2.5")[0]!.className).toContain("text-danger");
    expect(within(aside).getAllByText("2.5")[0]!.className).not.toContain("text-danger");
    expect(within(aside).queryByText("indicative")).toBeNull();
  });

  it("names the component of the mean a row counts in, in its caption, and nothing where there is none (ADR-131 §11)", async () => {
    const room: GradeGroup = {
      ...groups[0]!,
      rows: [
        row({ evaluationId: "c1", title: "Quiz 2", component: "Cours", score: { points: 8.5, totalPoints: 12, grade: 4.5, pendingCount: 0 } }),
        row({ evaluationId: "c2", title: "Quiz 4" }),
      ],
    };
    mockFetch({ [URL]: ok([room]) });
    render();
    const quiz = await tableRow("Quiz 2");
    // Under the title at every width: beside kind and date where their columns have left, alone where they show.
    expect(quiz.getByText("Exam · 2026-09-20 · Cours")).toBeInTheDocument();
    expect(quiz.getByText("Cours")).toBeInTheDocument();
    expect((await tableRow("Quiz 4")).queryByText(/Cours/)).toBeNull();
    // The phone's card says it too; no sub-group, no mean.
    expect(screen.getAllByText("Exam · 2026-09-20 · Cours")).toHaveLength(2);
    expect(screen.queryByText("Mean")).toBeNull();
  });

  it("shows the published weight with the component on desktop and phone, including zero (#1323)", async () => {
    const rows = [
      row({ evaluationId: "a", title: "Quiz A", component: "Cours", weight: 10 }),
      row({ evaluationId: "b", title: "Quiz B", weight: 0 }),
      row({ evaluationId: "c", title: "Quiz C" }),
    ];
    mockFetch({ [URL]: ok([{ ...groups[0]!, rows }]) });
    render();
    expect((await tableRow("Quiz A")).getByText("Weight 10 %")).toBeInTheDocument();
    expect(screen.getAllByText("Weight 10 %")).toHaveLength(2);
    expect((await tableRow("Quiz B")).getByText("Weight 0 %")).toBeInTheDocument();
    expect((await tableRow("Quiz C")).queryByText(/Weight/)).toBeNull();
  });

  it("draws no empty group", async () => {
    mockFetch({ [URL]: ok([groups[1]!]) });
    render();
    expect(await screen.findByRole("region", { name: "In the average" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Indicative" })).toBeNull();
  });

  it("says there is nothing yet", async () => {
    mockFetch({ [URL]: ok([]) });
    render();
    expect(await screen.findByText("No grades yet")).toBeInTheDocument();
  });

  it("shows the query error with a retry", async () => {
    mockFetch({ [URL]: fail(500, "boom") });
    render();
    expect(await screen.findByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});
