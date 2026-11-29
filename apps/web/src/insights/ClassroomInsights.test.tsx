import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ClassroomInsights as Insights, type InsightsStudent } from "@quiz/contracts";
import { EXERCISE_SIGNALS, INSIGHT_SIGNALS, insightAssociations, isPassing, type InsightOutcome } from "@quiz/domain";

import { fail, makeQueryClient, mockFetch, ok, renderWithProviders } from "../test/render";
import { ClassroomInsights } from "./ClassroomInsights";
import { formatRho, shortTitle } from "./labels";

/*
 * The class insights (ADR-150): the page draws what the server sent — the
 * tiles, the evolution, the students in roster order with no rank, the
 * matrix as sent — follows a student in the address, hides the names behind
 * the handles, and renders its empty, partial and failed states.
 */

const ROOM = "0190d3c4-0000-7000-8000-0000000000a1";
const EXAM = "0190d3c4-0000-7000-8000-0000000000c1";
const PROJECT = "0190d3c4-0000-7000-8000-0000000000c2";
const EXERCISE = "0190d3c4-0000-7000-8000-0000000000d1";
const URL = `/app/api/classrooms/${ROOM}/insights`;
const seat = (i: number) => `0190d3c4-0000-7000-8000-${String(i).padStart(12, "0")}`;

const NAMES = ["Alice Dupont", "Bob Favre", "Chloé Girard", "David Huber", "Eva Imhof", "Félix Jaquet"];
/** Their handles, in roster order: sorted, they are not. */
const HANDLES = ["MQ7T", "B2KX", "WZ4C", "D9RN", "HT3P", "A8VE"];

/** Six students: the third absent on the exam, the last one out of the drill. */
function students(): InsightsStudent[] {
  return NAMES.map((name, i) => {
    const [prenom, nom] = name.split(" ") as [string, string];
    const grade = 3 + i * 0.5;
    const signals = {
      exercisesHandedIn: i % 3,
      retakes: i,
      practiceAttempts: i % 2,
      ...(i === 5
        ? { drillDays: null, drillReviews: null, drillDays30: null, drillReviews30: null }
        : { drillDays: i, drillReviews: 4 * i, drillDays30: i, drillReviews30: 3 * i }),
    };
    return {
      enrollmentId: seat(i + 1),
      handle: HANDLES[i]!,
      nom,
      prenom,
      mean: grade,
      componentMeans: {},
      cells: {
        [EXAM]: i === 2 ? { kind: "absent", grade: 1 } : { kind: "grade", grade },
        [PROJECT]: { kind: "grade", grade: 4.5 },
      },
      signals,
      signalsBefore: { [EXAM]: signals },
    };
  });
}

function payload(over: { columns?: boolean; students?: InsightsStudent[]; drill?: boolean } = {}): Insights {
  const rows = over.students ?? students();
  const outcomes: InsightOutcome[] = [{ kind: "mean" }, ...(over.columns === false ? [] : [{ kind: "exam" as const, activityId: EXAM }])];
  const drill = over.drill ?? true;
  return Insights.parse({
    asOf: "2026-11-29T10:00:00.000Z",
    class: {
      students: rows.length,
      classMean: rows.length ? 4.2 : null,
      passing: rows.filter((s) => s.mean !== null && isPassing(s.mean)).length,
      components: [],
      columns:
        over.columns === false
          ? []
          : [
              { activityId: EXAM, title: "Test 1 — Pointeurs", date: "2026-10-01T08:00:00.000Z", componentId: null, classMean: 3.9, mode: "exam", countsInMean: true, n: 6, absent: 1, excused: 0, median: 4, p25: 3.5, p75: 4.5, min: 1, max: 5.5, passShare: 0.5 },
              { activityId: PROJECT, title: "Labo 1", date: "2026-10-20T08:00:00.000Z", componentId: null, classMean: 4.5, mode: "project", countsInMean: false, n: 6, absent: 0, excused: 0, median: 4.5, p25: 4.5, p75: 4.5, min: 4.5, max: 4.5, passShare: 1 },
            ],
      exercises: [{ activityId: EXERCISE, title: "Exercices — Boucles", dueAt: "2026-10-10T20:00:00.000Z", handedIn: 4, retook: 3, practised: 2, retakes: 7, practiceAttempts: 3 }],
      drill: { active: drill, activeLast30: 4, optedOut: 1 },
      associations: insightAssociations(rows, drill ? INSIGHT_SIGNALS : EXERCISE_SIGNALS, outcomes),
    },
    students: rows,
  });
}

function renderPage(reply: ReturnType<typeof ok> | ReturnType<typeof fail>, route = "/classrooms/r/grades/insights", locale: "en" | "fr" = "en") {
  mockFetch({ [`GET ${URL}`]: reply });
  const navigate = vi.fn();
  renderWithProviders(<ClassroomInsights id={ROOM} navigate={navigate} />, { queryClient: makeQueryClient(), route, locale });
  return navigate;
}

/** The students table's row of `name` (a hidden table of a chart names the student too). */
async function studentRow(name: string): Promise<HTMLElement> {
  const cells = await screen.findAllByText(name);
  return cells.map((cell) => cell.closest("tr")).find((row) => row?.getAttribute("tabindex") === "0")!;
}

describe("ClassroomInsights", () => {
  afterEach(() => localStorage.removeItem("quiz-insights-names"));

  it("draws the tiles, the evolution, the exercises, and the students in roster order with no rank", async () => {
    renderPage(ok(payload()));
    expect(await screen.findByRole("heading", { level: 1, name: "Statistics" })).toBeVisible();
    // The students who have a mean of 4 or more: 4.0, 4.5, 5.0, 5.5.
    expect(screen.getByRole("img", { name: "Mean of 4 or more: 4 of 6" })).toBeVisible();
    // The column's bubble and name: its title, date and figures, its absence.
    expect(screen.getByRole("button", { name: /^Test 1 — Pointeurs, .*: mean 3\.9, median 4\.0, from 1\.0 to 5\.5, 6 grades · 1 absent$/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Labo 1, .* · out of the mean$/ })).toBeVisible();
    expect(screen.getByText("Exercices — Boucles")).toBeVisible();
    const table = screen.getAllByRole("table").find((t) => within(t).queryByRole("columnheader", { name: /Practice days/ }))!;
    const names = within(table).getAllByRole("row").slice(1).map((row) => row.textContent ?? "");
    expect(names.map((n) => NAMES.findIndex((name) => n.startsWith(name)))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(document.body.textContent).not.toMatch(/\brank\b|percentile|\btop\b/i);
    // The opted-out student's drill cells say why.
    expect(within(table).getAllByText("Opted out of practice").length).toBeGreaterThan(0);
  });

  it("opens an exam's results and a project's page from its column", async () => {
    const navigate = renderPage(ok(payload()));
    await userEvent.click(await screen.findByRole("button", { name: /^Test 1 — Pointeurs/ }));
    expect(navigate).toHaveBeenCalledWith({ view: "results", evaluationId: EXAM });
    await userEvent.click(screen.getByRole("button", { name: /^Labo 1/ }));
    expect(navigate).toHaveBeenCalledWith({ view: "project", id: PROJECT });
  });

  it("follows a student in the address, marks their absence instead of drawing it, and lets go", async () => {
    renderPage(ok(payload()));
    const row = await studentRow("Chloé Girard");
    await userEvent.click(row);
    expect(new URLSearchParams(window.location.search).get("student")).toBe(seat(3));
    expect(row).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("In the charts")).toBeVisible();
    expect(screen.getByText("a1.0")).toBeInTheDocument();
    await userEvent.click(row);
    expect(new URLSearchParams(window.location.search).get("student")).toBeNull();
  });

  it("puts the handle wherever a name stands once names are hidden, attributes included, and lists by handle", async () => {
    renderPage(ok(payload()), `/classrooms/r/grades/insights?student=${seat(1)}`);
    expect(await studentRow("Alice Dupont")).toBeVisible();
    // A cell with pairs, so the scatter's dots (and their names) are drawn.
    await userEvent.click(screen.getByRole("button", { name: /^Retakes and Mean: / }));
    await userEvent.click(screen.getByRole("switch", { name: "Hide names" }));
    await waitFor(() => expect(screen.queryByText("Alice Dupont")).toBeNull());
    for (const name of NAMES) {
      for (const part of name.split(" ")) expect(document.body.innerHTML).not.toContain(part);
    }
    expect(screen.getAllByText("MQ7T").length).toBeGreaterThan(0);
    // The rows by handle, not in the roster's (alphabetical) order.
    const table = screen.getAllByRole("table").find((t) => within(t).queryByRole("columnheader", { name: /Practice days/ }))!;
    const codes = within(table).getAllByRole("row").slice(1).map((row) => row.textContent!.slice(0, 4));
    expect(codes).toEqual([...HANDLES].sort());
    expect(codes).not.toEqual(HANDLES);
  });

  it("renders the matrix as sent and the selected association's sentences", async () => {
    const data = payload();
    renderPage(ok(data));
    const first = data.class.associations[0]!;
    const cell = await screen.findByRole("button", { name: /^Exercises handed in and Mean: / });
    expect(cell).toHaveAttribute("aria-pressed", "true");
    // Six pairs: no coefficient, said with its n.
    expect(first.rho).toBeNull();
    expect(cell).toHaveTextContent("—");
    expect(screen.getByText("No coefficient under 15 students: 6 here.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /^Retakes and Test 1 — Pointeurs: / }));
    expect(screen.getByText(/^Left out: 1 absent\.$/)).toBeVisible();
    expect(screen.getByText("For an exam, the effort is counted up to its start.")).toBeVisible();
  });

  it("writes a negative coefficient with its minus on a neutral surface, and a half of one student at zero", async () => {
    const data = payload();
    // The first cell, as a server could send it: a negative link, one student who handed nothing in.
    data.class.associations[0] = {
      ...data.class.associations[0]!,
      n: 20,
      rho: -0.42,
      groups: { threshold: 0, atOrBelow: { n: 1, mean: 3.5 }, above: { n: 19, mean: 4.4 } },
      excluded: { noOutcome: 0, absent: 1, excused: 0, signalMissing: 0 },
    };
    renderPage(ok(data));
    const cell = await screen.findByRole("button", { name: /^Exercises handed in and Mean: / });
    expect(cell).toHaveTextContent("\u22120.42");
    expect(cell.className).toContain("bg-surface-3");
    expect(cell.className).not.toMatch(/bg-heat/);
    expect(screen.getByText("19 students with more than 0 exercises handed in average 4.4.")).toBeVisible();
    expect(screen.getByText("1 student with no exercises handed in: 3.5.")).toBeVisible();
    expect(screen.getByText("Spearman \u22120.42 over 20 students.")).toBeVisible();
    expect(screen.getByText("Left out: 1 absent.")).toBeVisible();
  });

  it("words the tiles' rings so that a count of one agrees, in French too", async () => {
    // One student, a mean of 4.5, who handed in the one exercise and practised.
    const data = payload({ students: students().slice(3, 4), columns: false });
    data.class.exercises[0]!.handedIn = 1;
    data.class.drill = { active: true, activeLast30: 1, optedOut: 0 };
    renderPage(ok(data), undefined, "fr");
    expect(await screen.findByRole("img", { name: "Moyenne de 4 ou plus\u202f: 1 sur 1" })).toBeVisible();
    expect(screen.getByRole("img", { name: "Exercices rendus\u202f: 1 sur 1" })).toBeVisible();
    expect(screen.getByRole("img", { name: "Entraînement ces 30 derniers jours\u202f: 1 sur 1" })).toBeVisible();
  });

  it("keeps the exercises and the students without a released column, one line for each chart", async () => {
    renderPage(ok(payload({ columns: false, drill: false })));
    expect(await screen.findByText("No exam or project released yet.")).toBeVisible();
    expect(screen.getByText("The associations need a released exam or project.")).toBeVisible();
    expect(screen.getByText("Exercices — Boucles")).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: /Practice days/ })).toBeNull();
  });

  it("says so when the classroom has no student", async () => {
    renderPage(ok(payload({ students: [], columns: false })));
    expect(await screen.findByText("No students in this classroom")).toBeVisible();
  });

  it("offers a retry when the read fails", async () => {
    renderPage(fail(500, { message: "boom" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Could not load the statistics." })).toBeVisible();
    expect(screen.getByRole("button", { name: /retry/i })).toBeVisible();
  });
});

describe("the insights' labels", () => {
  it("writes a coefficient's sign, the minus typographic", () => {
    expect(formatRho(-0.42)).toBe("\u22120.42");
    expect(formatRho(0.3)).toBe("+0.30");
    expect(formatRho(0)).toBe("0.00");
  });

  it("cuts a column's title at its first separator", () => {
    expect(shortTitle("Test 2 — Pointeurs")).toBe("Test 2");
    expect(shortTitle("Examen 1 : numération")).toBe("Examen 1");
    expect(shortTitle("Labo 1")).toBe("Labo 1");
  });
});
