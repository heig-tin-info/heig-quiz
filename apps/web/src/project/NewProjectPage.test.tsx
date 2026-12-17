import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { ProjectSourceDetail, ProjectSourceRepo, ProjectSummary } from "@quiz/contracts";

import { makeQueryClient, mockFetch, fail, ok, renderWithProviders, type RouteHandler } from "../test/render";
import { NewProjectPage } from "./NewProjectPage";

/*
 * The new project (F-PROJ-01, M3-11): the novice's three fields and what
 * they send by default — the source's suggested protected files included —,
 * the advanced options, a date or a duration never both, each refusal where
 * it belongs, no second create while the first builds, and the way out on
 * success.
 */

const ROOM = "r1";
const BASE = `/app/api/classrooms/${ROOM}`;
const SOURCES: ProjectSourceRepo[] = [
  { name: "prg1-labo-04", defaultBranch: "main", private: true, pushedAt: "2026-10-01T08:00:00Z" },
  { name: "prg1-libre", defaultBranch: "master", private: false, pushedAt: null },
];
const DETAIL: ProjectSourceDetail = {
  name: "prg1-labo-04",
  defaultBranch: "main",
  branches: ["main", "solution"],
  tree: [
    { path: ".github/workflows/grading.yml", type: "blob" },
    { path: "README.md", type: "blob" },
    { path: "criteria.yml", type: "blob" },
    { path: "src", type: "tree" },
    { path: "src/arbre.c", type: "blob" },
  ],
  branch: "main",
  truncated: false,
  suggestedProtected: ["criteria.yml", "README.md", ".github/workflows/grading.yml"],
  criteria: null,
};
const SUMMARY = { id: "11111111-1111-4111-8111-111111111111" } as ProjectSummary;

function routes(post: RouteHandler = ok(SUMMARY), extra: Record<string, RouteHandler> = {}) {
  return mockFetch({
    [`GET ${BASE}`]: ok({ id: ROOM, name: "PRG1-2026", course: { id: "co-1", code: "PRG1", name: "Programmation 1" }, roster: [] }),
    [`GET ${BASE}/projects/sources`]: ok(SOURCES),
    [`GET ${BASE}/projects/sources/prg1-labo-04`]: ok(DETAIL),
    // The handout read again for another strategy (ADR-119 §9).
    [`GET ${BASE}/projects/sources/prg1-labo-04?strategy=whole`]: ok(DETAIL),
    [`POST ${BASE}/projects`]: post,
    ...extra,
  });
}

function renderPage(locale: "en" | "fr" = "en") {
  const navigate = vi.fn();
  const queryClient = makeQueryClient();
  renderWithProviders(<NewProjectPage classroomId={ROOM} navigate={navigate} />, { locale, queryClient });
  return { navigate, queryClient };
}

/** The instant at `day` of the month after this one, `hour:minute` in the browser's zone. */
function nextMonth(day: number, hour: number, minute: number): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + 1, day, hour, minute).toISOString();
}

/** A day of the calendar's month, by its number. */
const calendarDay = (day: number) =>
  within(screen.getByRole("grid")).getByRole("button", { name: new RegExp(`\\b${day} \\p{L}+ \\d{4}`, "u") });

/** The deadline picked on the calendar: the 15th of next month, at the day's default end (23:55). */
async function pickDeadline() {
  await userEvent.click(screen.getByRole("button", { name: "Next month" }));
  await userEvent.click(calendarDay(15));
}

/** An end's day button, by its label: the one control a refusal of that end describes. */
const endButton = (label: string) => screen.getByRole("button", { name: new RegExp(`^${label} `) });

/** The novice's three fields, filled; the deadline next month, in the browser's zone. */
async function fillNovice() {
  await userEvent.type(await screen.findByLabelText("Name"), "Labo 4");
  await userEvent.selectOptions(await screen.findByLabelText("Source repository"), "prg1-labo-04");
  await pickDeadline();
  // The source's detail is read as soon as it is picked.
  await screen.findByText(/Default branch main/);
}

const posted = (calls: { method: string; body: unknown }[]) =>
  calls.filter((c) => c.method === "POST").map((c) => c.body as Record<string, unknown>);

describe("the new project form", () => {
  it("asks the novice three things and sends the defaults, the suggested protected files included", async () => {
    const { calls } = routes();
    renderPage();
    await fillNovice();
    // Advanced stays folded: none of its settings is on the page.
    expect(screen.queryByText("Branches")).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "History" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    const body = posted(calls)[0]!;
    expect(body).toMatchObject({
      name: "Labo 4",
      sourceRepo: "prg1-labo-04",
      branches: ["main"],
      protectedFiles: ["criteria.yml", "README.md", ".github/workflows/grading.yml"],
      publishMode: "manual",
      graceMinutes: 30,
      sourceStrategy: "squash",
      deadlineStrategy: "lock",
      gradingMode: "auto",
      groupMode: false,
    });
    expect(body.deadlineAt).toBe(nextMonth(15, 23, 55));
    expect(body).not.toHaveProperty("startAt");
    expect(body).not.toHaveProperty("durationMinutes");
  });

  it("names the project after the source picked, never over a name typed (#821)", async () => {
    routes();
    renderPage();
    const name = await screen.findByLabelText("Name");
    const source = await screen.findByLabelText("Source repository");
    await userEvent.selectOptions(source, "prg1-labo-04");
    expect(name).toHaveValue("Prg1 Labo 04");
    await userEvent.selectOptions(source, "prg1-libre");
    expect(name).toHaveValue("Prg1 Libre");
    await userEvent.clear(name);
    await userEvent.type(name, "Labo 4");
    await userEvent.selectOptions(source, "prg1-labo-04");
    expect(name).toHaveValue("Labo 4");
  });

  it("says what is missing and sends nothing", async () => {
    const { calls } = routes();
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Create" }));
    expect(await screen.findByText("Give the project a name, with at least one letter or digit.")).toBeInTheDocument();
    expect(screen.getByText("Choose the repository to hand out.")).toBeInTheDocument();
    expect(screen.getByText("Enter the deadline.")).toBeInTheDocument();
    expect(endButton("Deadline")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Name")).toHaveFocus();
    expect(posted(calls)).toHaveLength(0);
  });

  it("sends the advanced options, and warns when grading.yml is unprotected", async () => {
    const { calls } = routes();
    renderPage();
    await fillNovice();
    await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
    await userEvent.click(screen.getByRole("button", { name: "solution" }));
    expect(screen.getByText(/The first one chosen, main,/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Whole history" }));
    await userEvent.click(screen.getByRole("radio", { name: "Mark with a commit" }));
    const grace = screen.getByLabelText("Grace");
    await userEvent.clear(grace);
    await userEvent.type(grace, "60");
    expect(screen.queryByText(/workflow can be changed by students/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: ".github/workflows/grading.yml" }));
    expect(screen.getByText(/workflow can be changed by students/)).toBeInTheDocument();
    // Group mode is offered (M3-16a), off by default: no set is asked for.
    expect(screen.getByRole("switch", { name: "Groups" })).not.toBeChecked();
    expect(screen.queryByRole("combobox", { name: "Group set" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    expect(posted(calls)[0]).toMatchObject({
      branches: ["main", "solution"],
      sourceStrategy: "whole",
      deadlineStrategy: "commit",
      graceMinutes: 60,
      protectedFiles: ["criteria.yml", "README.md"],
      groupMode: false,
    });
    expect(posted(calls)[0]).not.toHaveProperty("groupSetId");
    expect(posted(calls)[0]).not.toHaveProperty("gradingScale");
  });

  it("holds a date or a duration, and a start only when scheduled — never a start with a duration", async () => {
    const { calls } = routes();
    renderPage();
    await fillNovice();
    await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
    await userEvent.click(screen.getByRole("radio", { name: "A duration" }));
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Duration in days"), "14");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    expect(posted(calls)[0]).toMatchObject({ publishMode: "manual", durationMinutes: 14 * 1440 });
    expect(posted(calls)[0]).not.toHaveProperty("deadlineAt");
  });

  it("asks a start and a deadline for a scheduled publication, and offers no duration", async () => {
    const { calls } = routes();
    renderPage();
    await fillNovice();
    await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
    await userEvent.click(screen.getByRole("radio", { name: "A duration" }));
    await userEvent.click(screen.getByRole("radio", { name: "At a date" }));
    expect(screen.queryByRole("radiogroup", { name: "Deadline as" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Duration in days")).not.toBeInTheDocument();
    // The deadline picked by hand stays, on the period's calendar.
    expect(endButton("Deadline")).toHaveTextContent(/15/);
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Enter the start.")).toBeInTheDocument();
    expect(endButton("Start")).toHaveFocus();
    // The calendar sets the start first: the deadline's own day, at 23:55 too, is no deadline after it.
    await userEvent.click(calendarDay(15));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Start, hour" }), "23");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Start, minutes" }), "55");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("The deadline must come after the start.")).toBeInTheDocument();
    expect(posted(calls)).toHaveLength(0);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Start, hour" }), "8");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    const body = posted(calls)[0]!;
    expect(body).toMatchObject({ publishMode: "scheduled", startAt: nextMonth(15, 8, 55), deadlineAt: nextMonth(15, 23, 55) });
    expect(body).not.toHaveProperty("durationMinutes");
  });

  it("says a deadline already past before sending, and takes a past start (ADR-127 §10)", async () => {
    const { calls } = routes();
    renderPage();
    await userEvent.type(await screen.findByLabelText("Name"), "Labo 4");
    await userEvent.selectOptions(await screen.findByLabelText("Source repository"), "prg1-labo-04");
    await screen.findByText(/Default branch main/);
    await userEvent.click(screen.getByRole("button", { name: "Previous month" }));
    await userEvent.click(calendarDay(1));
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("This deadline has already passed.")).toBeInTheDocument();
    expect(endButton("Deadline")).toHaveFocus();
    expect(posted(calls)).toHaveLength(0);
    // Scheduled from a past start to a deadline to come: sent as is.
    await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
    await userEvent.click(screen.getByRole("radio", { name: "At a date" }));
    await userEvent.click(calendarDay(1));
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
    await userEvent.click(calendarDay(15));
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    const now = new Date();
    expect(posted(calls)[0]).toMatchObject({
      publishMode: "scheduled",
      startAt: new Date(now.getFullYear(), now.getMonth() - 1, 1, 8, 0).toISOString(),
      deadlineAt: nextMonth(15, 23, 55),
    });
  });

  it.each([
    [
      "source_not_found",
      fail(422, { error: "source_not_found", message: "x" }),
      "Source repository",
      /can no longer be handed out/,
    ],
    [
      "source_not_found with branches",
      fail(422, { error: "source_not_found", message: "x", branches: ["solution"] }),
      "Source repository",
      /no longer has the branch solution/,
    ],
    ["deadline_past", fail(422, { error: "deadline_past", message: "x" }), "Deadline", /already passed/],
    ["duplicate_slug", fail(409, { error: "duplicate_slug", message: "x" }), "Name", /Too many projects/],
  ])("says %s under its field", async (_, reply, label, text) => {
    routes(reply);
    renderPage();
    await fillNovice();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    const message = await screen.findByText(text);
    // A date's control is its day button.
    const control = label === "Deadline" ? endButton(label) : screen.getByLabelText(label);
    expect(control).toHaveAttribute("aria-describedby", message.closest("[id]")!.id);
  });

  it("unfolds the branches when the source lacks one", async () => {
    routes(fail(422, { error: "source_not_found", message: "x", branches: ["solution"] }));
    renderPage();
    await fillNovice();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("button", { name: "solution" })).toBeInTheDocument();
  });

  it("keeps the values after a failed build, says what stays on GitHub, and retries", async () => {
    let attempt = 0;
    const { calls } = routes(() =>
      ++attempt === 1 ? fail(502, { error: "distribution_failed", message: "x" }) : ok(SUMMARY),
    );
    const { navigate } = renderPage();
    await fillNovice();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    const alert = (await screen.findByText("The distribution repository could not be built")).closest("[role=status]")!;
    expect(within(alert as HTMLElement).getByText(/stays on GitHub/)).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Labo 4");
    await userEvent.click(within(alert as HTMLElement).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ view: "project", id: SUMMARY.id }));
    expect(posted(calls)).toHaveLength(2);
    expect(posted(calls)[1]).toEqual(posted(calls)[0]);
  });

  it("says the ordinary failure for anything else", async () => {
    routes(fail(500, { message: "boom" }));
    renderPage();
    await fillNovice();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Creation failed.")).toBeInTheDocument();
  });

  it("disables the form once sent, with one honest label, so nothing is created twice", async () => {
    const { calls, fetchMock } = routes();
    const answer = fetchMock.getMockImplementation()!;
    let release: () => void = () => {};
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method === "POST") await new Promise<void>((resolve) => (release = resolve));
      return answer(input, init);
    });
    renderPage();
    await fillNovice();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    const building = await screen.findByRole("button", { name: /Building the distribution repository/ });
    expect(building).toBeDisabled();
    expect(screen.getByLabelText("Name")).toBeDisabled();
    fireEvent.submit(building.closest("form")!);
    release();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Building/ })).not.toBeInTheDocument());
    expect(posted(calls)).toHaveLength(1);
  });

  it("opens the project on success, the classroom's projects and the Activities invalidated", async () => {
    routes();
    const { navigate, queryClient } = renderPage();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await fillNovice();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ view: "project", id: SUMMARY.id }));
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toContainEqual(["classroom", ROOM, "projects"]);
    expect(keys).toContainEqual(["activities"]);
  });

  it.each([
    ["not_connected", "This classroom is not connected to GitHub"],
    ["app_not_installed", "Quiz's GitHub App is not installed on this organization"],
  ])("leads a classroom refused %s to its Settings' connect sheet", async (code, title) => {
    routes(undefined, { [`GET ${BASE}/projects/sources`]: fail(409, { error: code, message: "x" }) });
    const { navigate } = renderPage();
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Connect this classroom to GitHub" }));
    expect(navigate).toHaveBeenCalledWith({ view: "classroomSettings", id: ROOM, connect: true });
  });

  it("waits for a source still being read when Create is pressed, its protected files sent", async () => {
    const { calls, fetchMock } = routes();
    const answer = fetchMock.getMockImplementation()!;
    let release: () => void = () => {};
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).endsWith("/sources/prg1-labo-04")) await new Promise<void>((resolve) => (release = resolve));
      return answer(input, init);
    });
    renderPage();
    await userEvent.type(await screen.findByLabelText("Name"), "Labo 4");
    await userEvent.selectOptions(await screen.findByLabelText("Source repository"), "prg1-labo-04");
    await pickDeadline();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(posted(calls)).toHaveLength(0);
    expect(screen.queryByText("Could not read this repository.")).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    expect(posted(calls)[0]).toMatchObject({ protectedFiles: DETAIL.suggestedProtected });
  });

  it("says a source that could not be read, with its retry", async () => {
    const { calls } = routes(undefined, { [`GET ${BASE}/projects/sources/prg1-labo-04`]: fail(500, { message: "boom" }) });
    renderPage();
    await userEvent.type(await screen.findByLabelText("Name"), "Labo 4");
    await userEvent.selectOptions(await screen.findByLabelText("Source repository"), "prg1-labo-04");
    await pickDeadline();
    expect(await screen.findByText("Could not read this repository.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    // No body without the source's detail: its protected files would be lost.
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(posted(calls)).toHaveLength(0);
  });

  it("says an empty organization", async () => {
    routes(undefined, { [`GET ${BASE}/projects/sources`]: ok([]) });
    renderPage();
    expect(await screen.findByText("This organization has no repository yet")).toBeInTheDocument();
  });

  it("says a failed read of the organization, with its retry", async () => {
    routes(undefined, { [`GET ${BASE}/projects/sources`]: fail(500, { message: "boom" }) });
    renderPage();
    expect(await screen.findByText("Could not load the organization's repositories")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry/ })).toBeInTheDocument();
  });

  describe("a source with a criteria.yml (ADR-119 §9)", () => {
    const leaf = (id: string, kind: "automatic" | "llm" | "teacher", maxPoints: number) => ({
      id,
      sectionPath: ["rendu"],
      description: `About ${id}`,
      maxPoints,
      kind,
    });
    const GRADED: ProjectSourceDetail = {
      ...DETAIL,
      criteria: {
        ok: true,
        leaves: [leaf("rendu.tests", "automatic", 6), leaf("rendu.rapport", "llm", 4), leaf("rendu.style", "teacher", 2)],
        max: 12,
        bonusMax: 0,
      },
    };
    const graded = (post?: RouteHandler, detail: ProjectSourceDetail = GRADED) =>
      routes(post, { [`GET ${BASE}/projects/sources/prg1-labo-04`]: ok(detail) });

    it("previews the criteria, preselects grading by criteria and forces the workflows and the criteria", async () => {
      const { calls } = graded();
      renderPage();
      await fillNovice();
      const preview = await screen.findByTestId("source-criteria");
      expect(within(preview).getByRole("switch", { name: "Grade by criteria" })).toBeChecked();
      expect(within(preview).getByText("Read from criteria.yml: 12 points, +0 bonus.")).toBeInTheDocument();
      const rows = within(preview).getAllByRole("row").slice(1);
      expect(rows.map((r) => within(r).getAllByRole("cell").map((c) => c.textContent))).toEqual([
        ["rendu", "testsAbout rendu.tests", "6", "Automatic"],
        ["rendu", "rapportAbout rendu.rapport", "4", "AI"],
        ["rendu", "styleAbout rendu.style", "2", "Teacher"],
      ]);
      // The forced entries are ticked and held in the tree.
      await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
      for (const name of [".github/workflows", "criteria.yml"]) {
        const box = screen.getByRole("checkbox", { name });
        expect(box).toBeChecked();
        expect(box).toBeDisabled();
      }
      // Under the forced directory, its content is held too.
      expect(screen.getByRole("checkbox", { name: ".github/workflows/grading.yml" })).toBeDisabled();
      await userEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => expect(posted(calls)).toHaveLength(1));
      expect(posted(calls)[0]).toMatchObject({
        gradingMode: "criteria",
        protectedFiles: ["criteria.yml", "README.md", ".github/workflows/grading.yml", ".github/workflows"],
      });
    });

    it("lets the teacher grade otherwise, which frees the forced entries", async () => {
      const { calls } = graded();
      renderPage();
      await fillNovice();
      await userEvent.click(await screen.findByRole("switch", { name: "Grade by criteria" }));
      await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
      expect(screen.getByRole("checkbox", { name: "criteria.yml" })).toBeEnabled();
      await userEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => expect(posted(calls)).toHaveLength(1));
      expect(posted(calls)[0]).toMatchObject({ gradingMode: "auto", protectedFiles: DETAIL.suggestedProtected });
    });

    it("shows a file that does not parse with its errors, and the server's refusal under the criteria", async () => {
      const errors = [{ path: "schema_version", code: "schema_version" as const, params: { expected: 3 } }];
      graded(fail(422, { error: "source_criteria_invalid", message: "x", errors }), { ...DETAIL, criteria: { ok: false, errors } });
      renderPage();
      await fillNovice();
      const preview = await screen.findByTestId("source-criteria");
      expect(within(preview).getByText("criteria.yml is missing or invalid")).toBeInTheDocument();
      expect(within(preview).getByText("schema_version")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Create" }));
      // Refused: the form stays, the errors under the criteria, no generic failure.
      await waitFor(() => expect(screen.getByRole("button", { name: "Create" })).toBeEnabled());
      expect(screen.queryByText("Something went wrong on the server.")).not.toBeInTheDocument();
    });
  });

  it("reads in French", async () => {
    routes();
    renderPage("fr");
    expect(await screen.findByRole("heading", { name: "Nouveau projet" })).toBeInTheDocument();
    expect(await screen.findByLabelText("Dépôt source")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Créer" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Options avancées" })).toBeInTheDocument();
  });
});
