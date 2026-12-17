import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type {
  CourseRole,
  CriteriaTableRow,
  ProjectContestations,
  ProjectDetail,
  ProjectGradingRepo,
  ProjectGradingView,
  ProjectRepoScores,
  ProjectRepoView,
  ProjectStaffContestation,
} from "@quiz/contracts";
import { gradeFromPoints } from "@quiz/domain";

import {
  AHEAD,
  BASE,
  CLASSROOM_ID,
  frozenProject,
  frozenRepo,
  makeCheckpoint,
  makeDraft,
  makeGroup,
  makeProject,
  makeRepo,
  makeRunList,
  PAST,
  PROJECT_ID,
  row,
} from "../test/project-fixtures";
import { coursesKey } from "../queryKeys";
import { isoDateTime } from "../ui";
import { makeCourseSummary } from "../test/fixtures";
import { fail, makeQueryClient, mockFetch, noContent, ok, renderWithProviders, type RouteHandler } from "../test/render";
import { TOURS } from "../coach/catalog";
import { daysLater, pickDay, pickTime } from "../test/calendar";
import { ProjectPage } from "./ProjectPage";

/*
 * The project page (F-PROJ-13, M3-12): its states, the one primary action the
 * server names — Publish a button, Release and Sync a sentence, none no
 * accent —, Publish's 409 with its names, archive and delete with their
 * confirmations, the edits as one PATCH each, the reopen asked first, the
 * table's flags, a row opening its page (ADR-137, `RepoPage.test.tsx`),
 * the checkpoints, the refetch rules, and the French of it all; a group
 * project's rows per group, its drift and *Resync* (M3-16b).
 */

const ROOM = `/app/api/classrooms/${CLASSROOM_ID}`;
/** The project's gradebook column, from the draft on (ADR-131 §13). */
const COLUMN = `${ROOM}/gradebook/columns/project/${PROJECT_ID}`;
const columnSettings = ok({ weight: 40, counts: true, componentId: null, released: false, meanPublished: false, components: [] });
/** A group set of the classroom (ADR-070), a uuid as `ProjectPatch` takes one. */
const SET = "0190d3c4-0000-7000-8000-00000000f001";

/** What the next sync would send (ADR-132 §10): one path of each kind, the protected first, three more beyond the cap. */
const PREVIEW = {
  protectedGraded: true,
  branches: [
    {
      branch: "main",
      paths: [
        { path: "criteria.yml", change: "modified", protected: true },
        { path: "src/util.c", change: "added", protected: false },
        { path: "docs/old.md", change: "deleted", protected: false },
      ],
      more: 3,
    },
  ],
};

/** The page's routes: `project` is the detail served, or a reply / handler of its own. */
function routes(project: ProjectDetail | RouteHandler, extra: Record<string, RouteHandler> = {}) {
  const detail: RouteHandler =
    typeof project === "function" ? project : "status" in project ? project : ok(project);
  return mockFetch({
    [`GET ${BASE}`]: detail,
    [`GET ${ROOM}`]: ok({ id: CLASSROOM_ID, name: "PRG1-2026", archivedAt: null, course: { id: "c1", code: "PRG1", name: "C" }, roster: [] }),
    // What the students receive from the project's first branch (ADR-119 §9).
    [`GET ${ROOM}/projects/sources/prg1-labo-02-pointeurs?branch=main`]: ok({
      name: "prg1-labo-02-pointeurs",
      defaultBranch: "main",
      branches: ["main"],
      branch: "main",
      tree: [
        { path: ".github/workflows/grading.yml", type: "blob" },
        { path: "README.md", type: "blob" },
        { path: "criteria.yml", type: "blob" },
      ],
      truncated: false,
      suggestedProtected: ["criteria.yml", "README.md", ".github/workflows/grading.yml"],
      criteria: null,
    }),
    [`GET ${BASE}/checkpoints`]: ok([]),
    [`GET ${COLUMN}`]: columnSettings,
    // ADR-139 §13: the Grading tab's second read; none by default.
    [`GET ${BASE}/contestations`]: ok(NO_CONTESTATIONS),
    ...extra,
  });
}

/** The Grading tab's contestations, none (ADR-139 §13). */
const NO_CONTESTATIONS: ProjectContestations = { applies: false, analysis: false, closesAt: null, openByRepo: {}, contestations: [] };

/** The page, opened on `tab` (`?tab=`, F-PROJ-13 as amended 2026-10-13); the Summary by default. */
function renderPage(locale: "en" | "fr" = "en", tab?: "repositories" | "grading" | "settings") {
  const navigate = vi.fn();
  const queryClient = makeQueryClient();
  const route = tab ? `/?tab=${tab}` : "/";
  renderWithProviders(<ProjectPage id={makeProject().id} navigate={navigate} />, { locale, queryClient, route });
  return { navigate, queryClient };
}

const status = () => screen.getByTestId("project-status").textContent;
/** An end of a draft's dates, by its label: its day button on the calendar's row (`PeriodField`, `InstantField`). */
const endButton = (label: string) =>
  within(screen.getByRole("group", { name: label })).getByRole("button", { name: new RegExp(`^${label} `) });
/** A day of the calendar's month, by its number. */
const calendarDay = (day: number) =>
  within(screen.getByRole("grid")).getByRole("button", { name: new RegExp(`\\b${day} \\p{L}+ \\d{4}`, "u") });
/** The instant at `day`, `hour:minute`, of the month after this one, in the browser's zone. */
const nextMonth = (day: number, hour: number, minute: number) => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + 1, day, hour, minute).toISOString();
};
const writes = (calls: { method: string; url: string; body: unknown }[]) => calls.filter((c) => c.method !== "GET");

describe("the page's states", () => {
  it("shows a skeleton, then the project", async () => {
    routes(makeProject());
    renderPage();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(await screen.findByRole("heading", { level: 1, name: /Labo 2 — pointeurs/ })).toBeInTheDocument();
    expect(screen.getByText("published")).toBeInTheDocument();
    expect((await screen.findAllByText("PRG1-2026"))[0]).toBeInTheDocument();
  });

  it("wears the server's phase in its header badge, the same word as the list (ADR-104)", async () => {
    routes(frozenProject({ phase: "released", releasedAt: PAST }));
    renderPage();
    const heading = within(await screen.findByRole("heading", { level: 1 }));
    expect(heading.queryByText("locked")).toBeNull();
    expect(heading.getByText("released").className).toContain("ring-current");
  });

  it("says a 404 is a project that does not exist, or is not the caller's, as the classroom does", async () => {
    routes(fail(404, { message: "Not found" }));
    renderPage();
    expect(await screen.findByText("This project does not exist, or it is not open to you.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry/ })).toBeInTheDocument();
  });

  it("keeps a heading and offers a retry when the read fails", async () => {
    routes(fail(500, { message: "boom" }));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Project" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry/ })).toBeInTheDocument();
  });

  it("shows the empty roster with the way to add students", async () => {
    routes(makeProject({ rows: [], counts: { live: 0, frozen: 0 } }));
    const { navigate } = renderPage("en", "repositories");
    expect(await screen.findByText("No student in the roster")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add students" }));
    expect(navigate).toHaveBeenCalledWith({ view: "classroom", id: CLASSROOM_ID, tab: "roster" });
  });

  // M3-14j (pilot): a roster of no student but the teacher's test repository (ADR-077) is a table of that one row, counted nowhere.
  it("draws the teacher's test repository when no student is in the roster", async () => {
    const teacherRow = { ...makeProject().rows[0]!, repo: makeRepo(1), staff: true };
    routes(makeProject({ rows: [teacherRow], counts: { live: 0, frozen: 0 } }));
    renderPage("en", "repositories");
    const region = await screen.findByRole("region", { name: "Repositories" });
    expect(within(region).queryByText("No student in the roster")).toBeNull();
    const rows = within(region.querySelector("table")!).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(1);
    expect(within(rows[0]!).getByText("Teacher")).toBeInTheDocument();
  });
});

// M3-14m (pilot finding 16): the staff cell counts as the student's card does; GitHub's total is the tooltip.
describe("the last commit's count", () => {
  const withRepo = (over: Partial<ProjectRepoView>) => routes(makeProject({ rows: [row(1, makeRepo(1, over))] }));
  const countCell = async (text: string) => {
    renderPage("en", "repositories");
    return await screen.findByText(text);
  };

  it("shows the student's count, and GitHub's total, the App's included, in its tooltip", async () => {
    withRepo({ commits: 3, live: { commitCount: 4, checksPassed: 1, checksTotal: 1, stale: false } });
    const cell = await countCell("3 commits");
    await userEvent.hover(cell);
    expect(await screen.findByText("4 on GitHub, the App's included")).toBeInTheDocument();
  });

  it("says one commit in the singular and hints that GitHub's total may be out of date", async () => {
    withRepo({ commits: 1, live: { commitCount: 2, checksPassed: null, checksTotal: null, stale: true } });
    const cell = await countCell("1 commit");
    await userEvent.hover(cell);
    expect(await screen.findByText("2 on GitHub, the App's included (may be out of date)")).toBeInTheDocument();
  });

  it("keeps the count, with no word about GitHub, when the live cache holds no value", async () => {
    withRepo({ commits: 5, live: null });
    const cell = await countCell("5 commits");
    await userEvent.hover(cell);
    expect(screen.queryByText(/on GitHub/)).toBeNull();
  });
});

describe("the one primary action", () => {
  it("is Publish, as a button, for a draft — and the header says the students see nothing yet", async () => {
    routes(makeDraft());
    renderPage();
    expect(await screen.findByRole("button", { name: /Publish/ })).toBeInTheDocument();
    expect(status()).toMatch(/^Draft, invisible to students/);
  });

  it("is Sync, as a button, when the source is ahead (F-PROJ-12, M3-07): the dialog's preview, then one POST with the message, a toast, the page refreshed", async () => {
    const ahead = { pushedAt: PAST, commits: 3 };
    const { calls } = routes(makeProject({ primaryAction: "sync", sync: { ahead, inProgress: false, syncedAt: null, last: null, message: null, gradedBefore: 0 } }), {
      [`GET ${BASE}/sync/preview`]: ok(PREVIEW),
      [`POST ${BASE}/sync`]: ok({ requestedAt: PAST }),
    });
    renderPage();
    const button = await screen.findByRole("button", { name: "Sync" });
    expect(screen.queryByRole("button", { name: /Publish|Release/ })).toBeNull();
    expect(status()).toBe("The source repository is ahead of the students' copies: a sync is due.");
    expect(screen.getByText(/source 3 commits ahead/)).toBeInTheDocument();
    await userEvent.click(button);
    // The button opens the dialog: nothing is sent before its own Sync.
    const dialog = within(await screen.findByRole("dialog", { name: "Sync the project" }));
    expect(await dialog.findByText("criteria.yml")).toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
    await userEvent.type(dialog.getByLabelText("Message to students"), "  Test 3 fixed  ");
    await userEvent.click(dialog.getByRole("button", { name: "Sync" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([expect.objectContaining({ method: "POST", url: `${BASE}/sync`, body: { message: "Test 3 fixed" } })]),
    );
    expect(await screen.findByText(/^Sync started/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(calls.filter((c) => c.url === BASE && c.method === "GET").length).toBeGreaterThan(1));
  });

  describe("the Sync dialog (ADR-132 §10)", () => {
    const ahead = { pushedAt: PAST, commits: 3 };
    const project = (over: Partial<ProjectDetail["sync"]> = {}, detail: Partial<ProjectDetail> = {}) =>
      makeProject({ primaryAction: "sync", sync: { ahead, inProgress: false, syncedAt: null, last: null, message: null, gradedBefore: 0, ...over }, ...detail });
    const open = async () => {
      await userEvent.click(await screen.findByRole("button", { name: "Sync" }));
      return within(await screen.findByRole("dialog", { name: "Sync the project" }));
    };

    it("groups the paths added, modified and deleted, marks the protected ones, and says both notes for a criteria v3 project", async () => {
      routes(project(), { [`GET ${BASE}/sync/preview`]: ok(PREVIEW) });
      renderPage();
      const dialog = await open();
      await dialog.findByText("criteria.yml");
      for (const heading of ["Added", "Modified", "Deleted"]) expect(dialog.getByRole("heading", { name: new RegExp(`^${heading}`) })).toBeInTheDocument();
      expect(within(dialog.getByText("criteria.yml").closest("li")!).getByText("protected")).toBeInTheDocument();
      expect(within(dialog.getByText("src/util.c").closest("li")!).queryByText("protected")).toBeNull();
      expect(dialog.getByText("And 3 more files.")).toBeInTheDocument();
      expect(dialog.getByTestId("sync-note-protected")).toHaveTextContent("graded in this version for everyone at the next correction, merged or not");
      expect(dialog.getByTestId("sync-note-other")).toHaveTextContent("arrive when the update is merged");
      expect(dialog.getByText(/Do not name the source repository/)).toBeInTheDocument();
    });

    it("keeps the last message unless edited, so a retry never clears it", async () => {
      const { calls } = routes(project({ message: { text: "Test 3 fixed.", at: PAST } }), {
        [`GET ${BASE}/sync/preview`]: ok(PREVIEW),
        [`POST ${BASE}/sync`]: ok({ requestedAt: PAST }),
      });
      renderPage();
      const dialog = await open();
      await dialog.findByText("criteria.yml");
      expect(dialog.getByLabelText("Message to students")).toHaveValue("Test 3 fixed.");
      await userEvent.click(dialog.getByRole("button", { name: "Sync" }));
      await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ body: { message: "Test 3 fixed." } })]));
    });

    it("offers no message on a draft", async () => {
      routes(makeDraft({ sync: { ahead, inProgress: false, syncedAt: null, last: null, message: null, gradedBefore: 0 } }), {
        [`GET ${BASE}/sync/preview`]: ok(PREVIEW),
      });
      renderPage();
      const dialog = await open();
      await dialog.findByText("criteria.yml");
      expect(dialog.queryByLabelText("Message to students")).toBeNull();
      expect(dialog.getByRole("button", { name: "Sync" })).toBeEnabled();
    });

    it("says nothing of grading for a project not graded by its CI, nor the other note when only protected paths change", async () => {
      routes(project(), {
        [`GET ${BASE}/sync/preview`]: ok({ ...PREVIEW, protectedGraded: false }),
      });
      renderPage();
      const dialog = await open();
      await dialog.findByText("criteria.yml");
      expect(dialog.queryByTestId("sync-note-protected")).toBeNull();
      expect(dialog.getByTestId("sync-note-other")).toBeInTheDocument();
    });

    const EMPTY = { protectedGraded: true, branches: [{ branch: "main", paths: [], more: 0 }] };

    it("says it is reading while the preview loads, Sync held", async () => {
      const { fetchMock } = routes(project());
      const served = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation((input, init) =>
        String(input).endsWith("/sync/preview") ? new Promise<Response>(() => undefined) : served(input, init),
      );
      renderPage();
      const dialog = await open();
      expect(dialog.getByText("Reading what the sync would send…")).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "Sync" })).toBeDisabled();
    });

    it("holds Sync when there is nothing to send", async () => {
      routes(project(), { [`GET ${BASE}/sync/preview`]: ok(EMPTY) });
      renderPage();
      const dialog = await open();
      expect(await dialog.findByText("Nothing to send")).toBeInTheDocument();
      expect(dialog.getByText("The distribution already holds the source.")).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "Sync" })).toBeDisabled();
      expect(dialog.queryByLabelText("Message to students")).toBeNull();
    });

    it("lets Sync retry the repositories the last sync could not reach, even with nothing new to send", async () => {
      routes(project({ last: { opened: 0, updated: 2, upToDate: 0, failed: 2, skipped: 0 } }), { [`GET ${BASE}/sync/preview`]: ok(EMPTY) });
      renderPage();
      const dialog = await open();
      expect(await dialog.findByText("Sync retries the 2 repositories the last sync could not reach.")).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "Sync" })).toBeEnabled();
    });

    it("says why the preview failed, in words, offers to retry, and holds Sync", async () => {
      routes(project(), { [`GET ${BASE}/sync/preview`]: fail(409, { error: "source_rewritten", message: "rewritten" }) });
      renderPage();
      const dialog = await open();
      expect(await dialog.findByText("Could not read what the sync would send")).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: /Retry/ })).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "Sync" })).toBeDisabled();
    });

    it("shows the staff the last message, and offers the grading screen when repositories were graded before the update", async () => {
      routes(project({ ahead: null, syncedAt: PAST, message: { text: "Test 3 fixed.\nNothing to change.", at: PAST }, gradedBefore: 4 }, { primaryAction: "none" }));
      const { navigate } = renderPage();
      expect(await screen.findByTestId("project-sync-message")).toHaveTextContent("Test 3 fixed.");
      expect(screen.getByText("4 repositories graded before the latest update")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("link", { name: "Open grading" }));
      expect(navigate).toHaveBeenCalledWith({ view: "projectGrading", id: PROJECT_ID });
    });
  });

  it("offers Sync beside Publish on a draft whose source is ahead, says what the last sync did, and shows the pass under way", async () => {
    routes(
      makeDraft({
        sync: { ahead: { pushedAt: PAST, commits: null }, inProgress: false, syncedAt: null, last: null, message: null, gradedBefore: 0 },
      }),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Sync" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Publish/ })).toBeInTheDocument();
    expect(screen.getByText(/source ahead/)).toBeInTheDocument();
  });

  it("says the last sync's counts, and 'Syncing…' while the pass runs", async () => {
    routes(
      makeProject({
        primaryAction: "none",
        sync: { ahead: { pushedAt: PAST, commits: 1 }, inProgress: true, syncedAt: PAST, last: { opened: 2, updated: 1, upToDate: 3, failed: 0, skipped: 1 }, message: null, gradedBefore: 0 },
      }),
    );
    renderPage();
    const button = await screen.findByRole("button", { name: /Syncing…/ });
    expect(button).toBeDisabled();
    expect(screen.getByTestId("project-sync-last").textContent).toMatch(/^Last sync .*: 2 pull requests opened, 1 updated, 3 up to date, 0 failed, 1 skipped\.$/);
  });

  it("is nothing for an open project: the header states the situation", async () => {
    routes(makeProject());
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: /Publish/ })).toBeNull();
    expect(status()).toMatch(/^Open until /);
    // The counts left the header for the tiles.
    expect(screen.queryByText(/2 students · 1 accepted/)).toBeNull();
    expect(within(screen.getByTestId("project-tiles")).getByText("1 / 2")).toBeInTheDocument();
  });

  it("publishes, then refreshes the page and the lists", async () => {
    const { calls } = routes(makeDraft(), { [`POST ${BASE}/publish`]: ok({ id: makeProject().id }) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Publish/ }));
    await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "POST", url: `${BASE}/publish` })]));
    expect(await screen.findByText("Project published")).toBeInTheDocument();
    // The page is read again; the classroom's lists and the Activities are
    // invalidated (refetched where mounted, which here they are not).
    await waitFor(() => expect(calls.filter((c) => c.url === BASE && c.method === "GET").length).toBeGreaterThan(1));
  });

  it("lists the students in no group when Publish is refused (409 unassigned_students)", async () => {
    routes(makeDraft(), {
      [`POST ${BASE}/publish`]: fail(409, {
        error: "unassigned_students",
        message: "2 student(s) in no group",
        students: [
          { enrollmentId: "0190d3c4-0000-7000-8000-00000000e001", nom: "Dupont", prenom: "Alice" },
          { enrollmentId: "0190d3c4-0000-7000-8000-00000000e002", nom: "Martin", prenom: "Benoît" },
        ],
      }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Publish/ }));
    const alert = (await screen.findByText("Cannot publish: 2 students are in no group")).closest<HTMLElement>(
      "[role=status]",
    )!;
    expect(within(alert).getByText("Dupont Alice")).toBeInTheDocument();
    expect(within(alert).getByText("Martin Benoît")).toBeInTheDocument();
    // No set to place them in: no link.
    expect(within(alert).queryByRole("link")).toBeNull();
  });
});

describe("a start choice and a scheduled project (ADR-127)", () => {
  const LATER = new Date(Date.parse(AHEAD) + 7 * 86_400_000).toISOString();
  const dated = (over: Partial<ProjectDetail> = {}) =>
    makeDraft({ publishMode: "scheduled", startAt: AHEAD, deadlineAt: LATER, primaryAction: "schedule", ...over });
  const scheduled = (over: Partial<ProjectDetail> = {}) =>
    dated({ state: "scheduled", primaryAction: "none", editable: ["name", "startAt", "deadlineAt", "graceMinutes"], ...over });

  it("reads Publish for a start now, and says what it does under the choice", async () => {
    routes(makeDraft());
    renderPage();
    expect(await screen.findByRole("button", { name: /^Publish$/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Schedule/ })).toBeNull();
    expect(screen.getByRole("radio", { name: "Now" })).toBeChecked();
    expect(screen.getByText("Publish opens the project at once.")).toBeInTheDocument();
  });

  it("reads Schedule for a date to come: one POST, a toast, the header saying when it opens", async () => {
    const { calls } = routes(dated(), { [`POST ${BASE}/schedule`]: ok({ id: makeProject().id }) });
    renderPage();
    const button = await screen.findByRole("button", { name: "Schedule" });
    expect(screen.queryByRole("button", { name: /Publish/ })).toBeNull();
    expect(button).toHaveAttribute("data-coach", "project.primary");
    expect(screen.getByRole("radio", { name: "At a date" })).toBeChecked();
    expect(screen.getByText("Schedule announces it to the class. It opens at the start date.")).toBeInTheDocument();
    expect(status()).toMatch(/^Draft, invisible to students\. Schedule it to announce its opening on /);
    await userEvent.click(button);
    await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "POST", url: `${BASE}/schedule` })]));
    expect(await screen.findByText("Project scheduled")).toBeInTheDocument();
  });

  it("says a refused start (422 start_past) under the start field", async () => {
    routes(dated(), { [`POST ${BASE}/schedule`]: fail(422, { error: "start_past", message: "The start has passed" }) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Schedule" }));
    expect(await screen.findByText("The start must be in the future.")).toBeInTheDocument();
    expect(endButton("Start")).toHaveAttribute("aria-invalid", "true");
  });

  it("lists the students in no group when Schedule is refused, as Publish does", async () => {
    routes(dated(), {
      [`POST ${BASE}/schedule`]: fail(409, {
        error: "unassigned_students",
        message: "1 student(s) in no group",
        students: [{ enrollmentId: "0190d3c4-0000-7000-8000-00000000e001", nom: "Dupont", prenom: "Alice" }],
      }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Schedule" }));
    expect(await screen.findByText("Dupont Alice")).toBeInTheDocument();
  });

  it("has no primary once scheduled: the form stays, the choice held on a date, two secondary moves", async () => {
    routes(scheduled());
    renderPage();
    expect(await screen.findByTestId("project-draft-form")).toBeInTheDocument();
    expect(status()).toMatch(/^Scheduled: announced to the class, opens on /);
    expect(screen.queryByRole("button", { name: /^(Publish|Schedule)$/ })).toBeNull();
    expect(document.querySelector('[data-coach="project.primary"]')).toBeNull();
    expect(screen.getByRole("radio", { name: "At a date" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Now" })).toBeDisabled();
    // The start and deadline stay editable while scheduled.
    expect(endButton("Start")).toBeEnabled();
    expect(screen.queryByText("Schedule announces it to the class. It opens at the start date.")).toBeNull();
    expect(screen.getByRole("button", { name: "Publish now" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel schedule" })).toBeInTheDocument();
    // Not a dashboard: no tabs before publication.
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("cancels the schedule without asking: one POST, a toast", async () => {
    const { calls } = routes(scheduled(), { [`POST ${BASE}/unschedule`]: ok({ id: makeProject().id }) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Cancel schedule" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "POST", url: `${BASE}/unschedule` })]));
    expect(await screen.findByText("Schedule cancelled")).toBeInTheDocument();
  });

  it("publishes a scheduled project now through Publish", async () => {
    const { calls } = routes(scheduled(), { [`POST ${BASE}/publish`]: ok({ id: makeProject().id }) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "POST", url: `${BASE}/publish` })]));
    expect(await screen.findByText("Project published")).toBeInTheDocument();
  });

  it("offers neither move on an archived scheduled project", async () => {
    routes(scheduled({ archivedAt: PAST }));
    renderPage();
    await screen.findByTestId("project-draft-form");
    expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel schedule" })).toBeNull();
  });
});

describe("the teacher's tour (M7-01)", () => {
  it("finds every step's anchor on a published project whose source is ahead, the row's on the Repositories tab", async () => {
    routes(
      makeProject({
        primaryAction: "release",
        rows: [row(1, makeRepo(1)), row(2, null)],
        sync: { ahead: { pushedAt: PAST, commits: 2 }, inProgress: false, syncedAt: null, last: null, message: null, gradedBefore: 0 },
      }),
    );
    renderPage();
    await screen.findByRole("button", { name: "Sync" });
    const tour = TOURS.find((t) => t.id === "project")!;
    expect(tour.audience).toBe("teacher");
    const present = () => tour.steps.filter((step) => document.querySelector(step.target) !== null).map((step) => step.id);
    // The Summary: the tab strip names Repositories; a row to open lives in its tab (the tour skips it here).
    expect(present()).toEqual(tour.steps.map((step) => step.id).filter((id) => id !== "project.repo"));
    await userEvent.click(screen.getByRole("tab", { name: "Repositories" }));
    expect(present()).toContain("project.repo");
  });

  it("keeps the primary, the sync and the checkpoints anchors on a draft, which has no repository to show (the tour skips them)", async () => {
    routes(makeDraft({ sync: { ahead: { pushedAt: PAST, commits: 2 }, inProgress: false, syncedAt: null, last: null, message: null, gradedBefore: 0 } }));
    renderPage();
    await screen.findByRole("button", { name: "Sync" });
    const tour = TOURS.find((t) => t.id === "project")!;
    const present = tour.steps.filter((step) => document.querySelector(step.target) !== null).map((step) => step.id);
    expect(present).toEqual(["project.primary", "project.checkpoints", "project.sync"]);
  });

  it("points the primary step at Sync when Sync is the primary action, and keeps one anchor each", async () => {
    routes(makeProject({ primaryAction: "sync", sync: { ahead: { pushedAt: PAST, commits: 1 }, inProgress: false, syncedAt: null, last: null, message: null, gradedBefore: 0 } }));
    renderPage();
    const button = await screen.findByRole("button", { name: "Sync" });
    expect(document.querySelectorAll('[data-coach="project.primary"]')).toHaveLength(1);
    expect(button).toHaveAttribute("data-coach", "project.primary");
    expect(document.querySelector('[data-coach="project.sync"]')).toBeNull();
  });
});

describe("a group project's set (ADR-070, M3-16a)", () => {
  const SETS = `GET ${ROOM}/group-sets`;
  const setSummary = {
    id: SET,
    name: "Binômes",
    maxSize: 2,
    groups: 12,
    placed: 22,
    unplaced: 2,
    createdAt: PAST,
    usedBy: [],
  };

  it("chooses the draft's set with one PATCH", async () => {
    const { calls } = routes(makeDraft({ groupMode: true }), {
      [SETS]: ok([setSummary]),
      [`PATCH ${BASE}`]: ok(makeDraft({ groupMode: true, groupSetId: SET })),
    });
    renderPage();
    await screen.findByRole("option", { name: /^Binômes/ });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Group set" }), SET);
    await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "PATCH", body: { groupSetId: SET } })]));
  });

  it("says Choose a group set first when Publish is refused 409 no_group_set, and points at the picker", async () => {
    routes(makeDraft({ groupMode: true }), {
      [SETS]: ok([setSummary]),
      [`POST ${BASE}/publish`]: fail(409, { error: "no_group_set", message: "no set" }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Publish/ }));
    expect(await screen.findByText("Choose a group set first")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Choose a group set" }));
    expect(screen.getByRole("combobox", { name: "Group set" })).toHaveFocus();
  });

  it("links the students in no group to the set's page, which comes back here", async () => {
    routes(makeDraft({ groupMode: true, groupSetId: SET }), {
      [SETS]: ok([setSummary]),
      [`POST ${BASE}/publish`]: fail(409, {
        error: "unassigned_students",
        message: "1 student(s) in no group",
        students: [{ enrollmentId: "0190d3c4-0000-7000-8000-00000000e001", nom: "Dupont", prenom: "Alice" }],
      }),
    });
    const { navigate } = renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Publish/ }));
    const alert = (await screen.findByText("Cannot publish: 1 students are in no group")).closest("[role=status]") as HTMLElement;
    const link = within(alert).getByRole("link", { name: "Place these students" });
    await userEvent.click(link);
    expect(navigate).toHaveBeenCalledWith({
      view: "groupSet",
      classroomId: CLASSROOM_ID,
      id: SET,
      fromProject: makeProject().id,
    });
  });

  it("says whether a published project's groups still follow the set", async () => {
    routes(makeProject({ groupMode: true, groupSetId: SET, editable: [] }), {
      [SETS]: ok([{ ...setSummary, usedBy: [{ id: makeProject().id, name: "Labo 2", archived: false, follows: false }] }]),
    });
    renderPage();
    expect(await screen.findByText("Its groups stopped following the set at the deadline.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Binômes — 12 groups · 2 not placed" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Group set" })).toBeNull();
  });
});

describe("Close project (#1147)", () => {
  const courses = (myRole: "owner" | "assistant") => ({ "GET /app/api/courses": ok([makeCourseSummary({ id: "c1", myRole })]) });

  it("asks first, saying the deadline, the grace and the lock, then POSTs close", async () => {
    const { calls } = routes(makeProject({ graceMinutes: 30 }), { ...courses("owner"), [`POST ${BASE}/close`]: ok({ id: makeProject().id }) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Close project" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Close “Labo 2 — pointeurs” now?")).toBeInTheDocument();
    expect(within(dialog).getByText(/The repositories are locked, and the work is frozen for grading after 30 min of grace\./)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close project" }));
    await waitFor(() => expect(writes(calls).map((c) => c.url)).toEqual([`${BASE}/close`]));
    expect(await screen.findByText("Project closed")).toBeInTheDocument();
  });

  /** The page with the course list read: the role is known, a missing button is not one still loading. */
  async function settled(project: ProjectDetail, myRole: "owner" | "assistant") {
    routes(project, courses(myRole));
    const { queryClient } = renderPage();
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(queryClient.getQueryState(coursesKey)?.status).toBe("success"));
  }

  it("is not offered to an assistant (the owner's, ADR-068)", async () => {
    await settled(makeProject(), "assistant");
    expect(screen.queryByRole("button", { name: "Close project" })).toBeNull();
  });

  it("is not offered once the deadline has passed", async () => {
    await settled(makeProject({ deadlineAt: PAST }), "owner");
    expect(screen.queryByRole("button", { name: "Close project" })).toBeNull();
  });
});

describe("the overflow menu", () => {
  it("archives after a confirmation, and restores an archived project without one", async () => {
    const { calls } = routes(makeProject(), { [`POST ${BASE}/archive`]: ok({}) });
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Archive “Labo 2 — pointeurs”?")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(writes(calls).map((c) => c.url)).toEqual([`${BASE}/archive`]));
  });

  it("restores an archived project, whose header says so and offers no action", async () => {
    const { calls } = routes(makeProject({ archivedAt: PAST }), { [`POST ${BASE}/unarchive`]: ok({}) });
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(status()).toBe("Archived.");
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Restore" }));
    await waitFor(() => expect(writes(calls).map((c) => c.url)).toEqual([`${BASE}/unarchive`]));
  });

  it("deletes once the name is typed, says GitHub keeps the repositories, and goes back to the classroom", async () => {
    const { calls } = routes(makeProject(), { [`DELETE ${BASE}`]: noContent() });
    const { navigate } = renderPage();
    await screen.findByRole("heading", { level: 1 });
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete project" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/On GitHub, the repositories stay in place/)).toBeInTheDocument();
    const confirm = within(dialog).getByRole("button", { name: "Delete" });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox"), "Labo 2 — pointeurs");
    await userEvent.click(confirm);
    await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "DELETE", url: BASE })]));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ view: "classroom", id: CLASSROOM_ID }));
  });
});

describe("the settings", () => {
  it("renames in place through one PATCH", async () => {
    const { calls } = routes(makeProject(), { [`PATCH ${BASE}`]: ok({}) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Rename project: Labo 2 — pointeurs" }));
    const input = screen.getByRole("textbox", { name: "Name" });
    await userEvent.clear(input);
    await userEvent.type(input, "Labo 2 — pointeurs et tableaux{Enter}");
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        expect.objectContaining({ method: "PATCH", url: BASE, body: { name: "Labo 2 — pointeurs et tableaux" } }),
      ]),
    );
  });

  it("writes the deadline on Apply only, the strategy on change, the protected files on a tick", async () => {
    const user = userEvent.setup();
    const stored = makeProject();
    const { calls } = routes(stored, { [`PATCH ${BASE}`]: ok({}) });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Change the deadline" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the deadline" });
    const target = daysLater(stored.deadlineAt!, 3);
    await pickDay(user, dialog, target);
    await pickTime(user, dialog, "Deadline", 18, 0);
    // A click on the calendar writes nothing: the deadline is live.
    expect(writes(calls)).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    const at = new Date(target.getFullYear(), target.getMonth(), target.getDate(), 18, 0);
    expect(writes(calls)[0]!.body).toEqual({ deadlineAt: at.toISOString() });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await userEvent.click(screen.getByRole("tab", { name: "Settings" }));
    await userEvent.click(screen.getByRole("radio", { name: "Mark with a commit" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(2));
    expect(writes(calls)[1]!.body).toEqual({ deadlineStrategy: "commit" });

    // The source's suggestions are offered; README.md is not protected today.
    await userEvent.click(await screen.findByRole("checkbox", { name: "README.md" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(3));
    expect(writes(calls)[2]!.body).toEqual({
      protectedFiles: ["criteria.yml", ".github/workflows/grading.yml", "README.md"],
    });
  });

  it("draws what the server does not let change as disabled", async () => {
    routes(makeProject({ state: "locked", editable: ["name", "deadlineAt", "protectedFiles"] }));
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByRole("button", { name: "Change the deadline" })).toBeEnabled();
    await userEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByRole("radio", { name: "Lock" })).toBeDisabled();
  });

  it("says a past deadline under the field before sending it, then the server's refusal, the stored one kept", async () => {
    const user = userEvent.setup();
    const stored = makeProject();
    const { calls } = routes(stored, { [`PATCH ${BASE}`]: fail(422, { error: "deadline_past", message: "The deadline has passed" }) });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Change the deadline" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the deadline" });
    await pickDay(user, dialog, daysLater(new Date(), -1));
    expect(within(dialog).getByText("This deadline has already passed.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Apply" })).toBeDisabled();
    expect(writes(calls)).toHaveLength(0);
    // The server's clock decides again.
    await pickDay(user, dialog, daysLater(stored.deadlineAt!, 3));
    await user.click(within(dialog).getByRole("button", { name: "Apply" }));
    expect(await within(dialog).findByText("This deadline has already passed.")).toBeInTheDocument();
    expect(screen.getAllByText(isoDateTime(stored.deadlineAt!)).length).toBeGreaterThan(0);
  });

  it("asks after Apply before a deadline that reopens the project, naming the repositories it reaches", async () => {
    const user = userEvent.setup();
    const applied = makeRepo(1, { deadlineAppliedAt: PAST, frozenAt: PAST, locked: true, effectiveDeadlineAt: PAST });
    const { calls } = routes(
      makeProject({
        state: "locked",
        deadlineAt: PAST,
        deadlineAppliedAt: PAST,
        rows: [row(1, applied), row(2, makeRepo(2, { deadlineAppliedAt: PAST, effectiveDeadlineAt: PAST }))],
        editable: ["name", "deadlineAt", "protectedFiles"],
      }),
      { [`PATCH ${BASE}`]: ok({}) },
    );
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Change the deadline" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the deadline" });
    expect(within(dialog).getByText("Moving it later reopens the project.")).toBeInTheDocument();
    const target = daysLater(new Date(), 10);
    await pickDay(user, dialog, target);
    expect(writes(calls)).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Apply" }));
    const confirm = await screen.findByRole("dialog", { name: "Reopen the project?" });
    expect(within(confirm).getByText(/unlocks 2 repositories/)).toBeInTheDocument();
    // Declined: nothing written, the chosen date still in the dialog.
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(writes(calls)).toHaveLength(0);
    expect(screen.getByRole("dialog", { name: "Change the deadline" })).toBeInTheDocument();
    // Accepted: the one PATCH.
    await user.click(within(dialog).getByRole("button", { name: "Apply" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Reopen the project?" })).getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    const past = new Date(PAST);
    const at = new Date(target.getFullYear(), target.getMonth(), target.getDate(), past.getHours(), past.getMinutes());
    expect(writes(calls)[0]!.body).toEqual({ deadlineAt: at.toISOString() });
  });
});

describe("the repositories", () => {
  const flagged = makeProject({
    rows: [
      row(1, makeRepo(1, { sync: { pr: { number: 12, state: "open" }, outcome: "opened", at: PAST } })),
      row(2, makeRepo(2, { flags: { ...makeRepo(2).flags, protectionSuspended: true, toVerify: true } })),
      row(3, makeRepo(3, { sync: { pr: null, outcome: "failed", at: PAST }, flags: { ...makeRepo(3).flags, multiple: true } })),
      row(4, makeRepo(4, { flags: { ...makeRepo(4).flags, malformed: "::notice title=GRADE::huit/10" } })),
      row(5, makeRepo(5, { degraded: true, archived: true, locked: true })),
      row(6, makeRepo(6, { flags: { ...makeRepo(6).flags, changedAfterRelease: true, clamped: true } })),
      row(7, makeRepo(7, { flags: { ...makeRepo(7).flags, deleted: true } })),
      row(8, makeRepo(8, { deadlineAt: AHEAD, invitationStatus: "pending", lastCommit: null, ciStatus: "none" }), {}, null, "pending"),
      row(9, null),
      row(10, null, { claimed: false }),
      { student: { ...makeProject().rows[0]!.student, enrollmentId: null, nom: "Ancien", prenom: "Élève" }, repo: makeRepo(11), group: null, access: null, authored: null, staff: false },
    ],
  });

  it("draws one row per student with the repository's state as tags", async () => {
    routes(flagged);
    renderPage("en", "repositories");
    const table = (await screen.findByRole("region", { name: "Repositories" })).querySelector("table")!;
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(11);
    const text = (i: number) => rows[i]!.textContent!;
    expect(text(1)).toMatch(/protected files in conflict/);
    expect(text(1)).toMatch(/to verify/);
    expect(text(2)).toMatch(/several GRADE annotations/);
    expect(text(3)).toMatch(/malformed score/);
    expect(text(4)).toMatch(/locked by archiving/);
    expect(text(5)).toMatch(/modified after publication/);
    expect(text(5)).toMatch(/negative CI score counted 0/);
    expect(text(4)).not.toMatch(/negative CI score/);
    expect(text(6)).toMatch(/deleted on GitHub/);
    expect(rows[6]!.className).toMatch(/text-fg-faint/);
    expect(text(7)).toMatch(/own deadline/);
    // A student's own invitation is a tag beside them, as a group member's is (ADR-070, 2026-11-19).
    expect(within(rows[7]!.querySelector("td")!).getByText("invitation pending")).toBeInTheDocument();
    expect(text(8)).toMatch(/not accepted/);
    expect(text(9)).toMatch(/seat not claimed/);
    expect(text(10)).toMatch(/left the roster/);
    // The healthy row carries its score, grade and source.
    expect(text(0)).toMatch(/8\/10/);
    expect(text(0)).toMatch(/5\.0/);
    // The sync (M3-07): the pull request of the row, linked to GitHub; a failed sync in red.
    const pr = within(rows[0]!).getByRole("link", { name: /PR #12 open/ });
    expect(pr).toHaveAttribute("href", "https://github.com/heig-tin-info/labo-2-student-1/pull/12");
    expect(text(2)).toMatch(/sync failed/);
  });

  it("says when GitHub's state is refreshing", async () => {
    routes(makeProject({ liveStale: true }));
    renderPage("en", "repositories");
    expect(await screen.findByText("Refreshing GitHub's state…")).toBeInTheDocument();
  });

  it("opens a row's page by a click and by Enter, a row not accepted yet included, the filter in force carried (ADR-137)", async () => {
    const repo = makeRepo(1, { ciStatus: "fail" });
    routes(makeProject({ rows: [row(1, repo), row(2, null)] }));
    const { navigate } = renderPage("en", "repositories");
    await userEvent.click(await screen.findByRole("row", { name: /Martin Benoît/ }));
    expect(navigate).toHaveBeenLastCalledWith({ view: "projectRepo", id: PROJECT_ID, rowId: repo.id });
    // Not accepted: the row opens by its student's roster line.
    const notAccepted = screen.getByRole("row", { name: /Rochat Chloé/ });
    notAccepted.focus();
    await userEvent.keyboard("{Enter}");
    expect(navigate).toHaveBeenLastCalledWith({ view: "projectRepo", id: PROJECT_ID, rowId: makeProject().rows[1]!.student.enrollmentId });
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();

    routes(makeProject({ rows: [row(1, repo), row(2, null)] }));
    const filtered = vi.fn();
    renderWithProviders(<ProjectPage id={PROJECT_ID} navigate={filtered} />, { route: "/?tab=repositories&filter=ciFail" });
    expect(await screen.findByTestId("project-filter")).toHaveTextContent("Showing: CI failing");
    await userEvent.click(await screen.findByRole("row", { name: /Martin Benoît/ }));
    expect(filtered).toHaveBeenLastCalledWith({ view: "projectRepo", id: PROJECT_ID, rowId: repo.id, filter: "ciFail" });
  });
});

describe("a group project's rows, drift and resync (ADR-070 §4, M3-16b)", () => {
  const SETS = `GET ${ROOM}/group-sets`;
  const RESYNC = `${BASE}/groups/resync`;
  const g1 = makeGroup(1);
  const g2 = makeGroup(2, true);
  const repoA = makeRepo(1, { fullName: "heig-tin-info/labo-2-groupe-1", accessToRevoke: true });
  const orphan = makeRepo(3, { fullName: "heig-tin-info/labo-2-groupe-2" });
  const groupProject = (over: Partial<ProjectDetail> = {}) =>
    makeProject({
      groupMode: true,
      groupSetId: SET,
      editable: [],
      rows: [
        row(0, repoA, {}, g1),
        row(1, repoA, { githubLogin: null }, g1, "unlinked"),
        row(7, repoA, {}, g1, "expired"),
        row(2, null, {}, null),
        row(3, orphan, { enrollmentId: null }, g2, null),
      ],
      counts: { live: 2, frozen: 0 },
      ...over,
    });
  const consequence = (n: number, kind: "lose" | "join", over: Record<string, unknown> = {}) => ({
    // A uuid, as `GroupConsequence` parses one (the fixture's project id is not).
    projectId: "0190d3c4-0000-7000-8000-0000000000b4",
    projectName: "Labo 2",
    groupId: g1.id,
    groupName: "Groupe 1",
    repo: "heig-tin-info/labo-2-groupe-1",
    enrollmentId: `0190d3c4-0000-7000-8000-00000000e00${n}`,
    nom: "Dupont",
    prenom: ["Alice", "Benoît", "Chloé"][n]!,
    kind,
    frozen: true,
    acceptClosed: false,
    ...over,
  });

  it("draws one row per group — its members by name and login, its repository once — then the students in none", async () => {
    routes(groupProject(), { [SETS]: ok([]) });
    renderPage();
    // Counted per group, the staff's test row apart: two groups with a repository, one student in none.
    expect(within(await screen.findByTestId("project-tiles")).getByText(/^\d+ \/ 3$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Repositories" }));
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("columnheader", { name: /Group/ })).toBeInTheDocument();
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.querySelector(".font-semibold")?.textContent)).toEqual(["Groupe 1", "Groupe 2", "Rochat Chloé"]);
    expect(within(rows[0]!).getByText(/Dupont Alice/)).toBeInTheDocument();
    expect(within(rows[0]!).getByText("student-0")).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/Martin Benoît/)).toBeInTheDocument();
    expect(within(rows[0]!).getByText("access to revoke")).toBeInTheDocument();
    // Each member on a line of their own, a tag on those not in, the count beside the name (ADR-070, 2026-11-19).
    expect(rows[0]!.querySelectorAll("li")).toHaveLength(3);
    expect(within(rows[0]!).getByText("1/3 joined")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("no GitHub account")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("invitation expired")).toBeInTheDocument();
    expect(within(rows[0]!).queryByText("invitation pending")).toBeNull();
    expect(within(rows[1]!).getByText("No member")).toBeInTheDocument();
    expect(within(rows[1]!).queryByText(/joined/)).toBeNull();
    expect(within(rows[2]!).getByText("no group")).toBeInTheDocument();
  });

  it("says nothing of a group whose members all joined; a pending member gets an amber tag", async () => {
    const joined = groupProject({ rows: [row(0, repoA, {}, g1), row(1, repoA, {}, g1)] });
    routes(joined, { [SETS]: ok([]) });
    renderPage("en", "repositories");
    let table = await screen.findByRole("table");
    let [first] = within(table).getAllByRole("row").slice(1);
    expect(within(first!).queryByText(/joined/)).toBeNull();
    expect(within(first!).queryByText(/invitation/)).toBeNull();
    cleanup();

    routes(groupProject({ rows: [row(0, repoA, {}, g1), row(1, repoA, {}, g1, "pending")] }), { [SETS]: ok([]) });
    renderPage("fr", "repositories");
    table = await screen.findByRole("table");
    [first] = within(table).getAllByRole("row").slice(1);
    expect(within(first!).getByText("1/2 ont rejoint")).toBeInTheDocument();
    expect(within(first!).getByText("invitation en attente")).toHaveClass("bg-warning-soft");
  });

  it("gives each member their commit count and the group's unattributed ones under its total (ADR-136)", async () => {
    const series = (n: number) => ({ n, weeks: n === 0 ? [] : [{ weekStart: "2026-10-05", n }] });
    // 11 in all: Alice 6, Benoît 0 (no linked account), the unattributed 5.
    const repo = makeRepo(1, { fullName: "heig-tin-info/labo-2-groupe-1", unattributed: series(5) });
    const rows = [row(0, repo, {}, g1, "joined", series(6)), row(1, repo, { githubLogin: null }, g1, "unlinked", series(0))];
    routes(groupProject({ rows }), { [SETS]: ok([]) });
    renderPage("en", "repositories");
    let [first] = within(await screen.findByRole("table")).getAllByRole("row").slice(1);
    const [alice, benoit] = first!.querySelectorAll("li");
    expect(alice).toHaveTextContent(/6 commits/);
    expect(benoit).toHaveTextContent(/0 commits/);
    expect(within(first!).getByText("11 commits")).toBeInTheDocument();
    expect(within(first!).getByText("5 unattributed")).toBeInTheDocument();
    cleanup();

    // Every commit a member's: no unattributed line. In French, one is singular.
    routes(groupProject({ rows: [row(0, { ...repo, unattributed: series(1) }, {}, g1, "joined", series(10))] }), { [SETS]: ok([]) });
    renderPage("fr", "repositories");
    [first] = within(await screen.findByRole("table")).getAllByRole("row").slice(1);
    expect(within(first!).getByText("1 non attribué")).toBeInTheDocument();
    cleanup();
    routes(groupProject({ rows: [row(0, { ...repo, unattributed: series(0) }, {}, g1, "joined", series(11))] }), { [SETS]: ok([]) });
    renderPage("en", "repositories");
    [first] = within(await screen.findByRole("table")).getAllByRole("row").slice(1);
    expect(within(first!).queryByText(/unattributed/)).toBeNull();
    expect(first!.querySelector("li")).toHaveTextContent(/11 commits/);
  });

  it("says the drift with Resync as a secondary, hidden once released or archived", async () => {
    routes(groupProject({ groupsDrifted: true, primaryAction: "release" }), { [SETS]: ok([]) });
    renderPage();
    expect(await screen.findByText("The group set changed since these groups stopped following it")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resync with the set" })).toBeInTheDocument();
    // The page's primary stays the server's.
    expect(screen.getByRole("button", { name: "Release scores" })).toBeInTheDocument();
  });

  it.each([
    ["released", { releasedAt: PAST }],
    ["archived", { archivedAt: PAST }],
  ])("hides the drift once %s", async (_, over) => {
    routes(groupProject({ groupsDrifted: true, ...over }), { [SETS]: ok([]) });
    renderPage("en", "repositories");
    await screen.findByRole("table");
    expect(screen.queryByText("The group set changed since these groups stopped following it")).toBeNull();
    expect(screen.queryByRole("button", { name: "Resync with the set" })).toBeNull();
  });

  it("reads the page again on a 204 applied at once (nothing reaching GitHub), and says it", async () => {
    const { calls } = routes(groupProject({ groupsDrifted: true }), { [SETS]: ok([]), [`POST ${RESYNC}`]: noContent() });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Resync with the set" }));
    expect(await screen.findByText("Groups resynced with the set.")).toBeInTheDocument();
    expect(writes(calls).map((c) => c.body)).toEqual([{}]);
    await waitFor(() => expect(calls.filter((c) => c.url === BASE && c.method === "GET").length).toBeGreaterThan(1));
  });

  it("names the frozen repositories, the arrivals without one and the rest, then confirms with the digest", async () => {
    const digest = "e".repeat(64);
    const { calls } = routes(groupProject({ groupsDrifted: true }), {
      [SETS]: ok([]),
      [`POST ${RESYNC}`]: (call) =>
        (call.body as { confirm?: string }).confirm === digest
          ? noContent()
          : fail(409, {
              error: "needs_confirmation",
              message: "x",
              digest,
              consequences: [
                consequence(0, "lose"),
                consequence(0, "join", { groupId: g2.id, groupName: "Groupe 2", repo: "heig-tin-info/labo-2-groupe-2" }),
                consequence(2, "join", { groupId: g2.id, groupName: "Groupe 3", repo: null, frozen: false, acceptClosed: true }),
              ],
            }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Resync with the set" }));
    const dialog = await screen.findByRole("dialog", { name: "Resync with the group set" });
    const frozen = within(dialog).getByRole("status");
    expect(within(frozen).getByText("Frozen repositories touched after their deadline")).toBeInTheDocument();
    expect(within(frozen).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "heig-tin-info/labo-2-groupe-1",
      "heig-tin-info/labo-2-groupe-2",
    ]);
    expect(within(dialog).getByText("No repository: acceptance is closed")).toBeInTheDocument();
    expect(within(dialog).getByText("Dupont Chloé")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Resync" }));
    expect(await screen.findByText("Groups resynced with the set.")).toBeInTheDocument();
    expect(writes(calls).map((c) => c.body)).toEqual([{}, { confirm: digest }]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["released", "The scores are released: the groups can no longer be resynced."],
    ["project_archived", "This project is archived: neither its source nor its groups can be synced."],
    ["classroom_archived", "This classroom is archived: its group sets are read-only."],
    ["no_group_set", "Choose a group set first"],
  ])("words the resync's refusal %s", async (error, words) => {
    routes(groupProject({ groupsDrifted: true }), { [SETS]: ok([]), [`POST ${RESYNC}`]: fail(409, { error, message: "x" }) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Resync with the set" }));
    expect(await screen.findByText(words)).toBeInTheDocument();
  });

  it("holds Release while a confirmed resync is applied, and says why", async () => {
    routes(groupProject({ primaryAction: "release", groupSyncPending: true }), { [SETS]: ok([]) });
    renderPage();
    expect(await screen.findByRole("button", { name: "Release scores" })).toBeDisabled();
    expect(screen.getByTestId("project-release-waits")).toHaveTextContent("The release waits for the resync of the groups to be applied on GitHub.");
    expect(screen.getByText("Resync in progress on GitHub.")).toBeInTheDocument();
  });
});

describe("the release (F-PROJ-14, M3-12c)", () => {
  it("is the header's one button once the server names it; the confirmation says what a release does; the counts are toasted", async () => {
    const { calls } = routes(frozenProject({ primaryAction: "release" }), {
      [`POST ${BASE}/release`]: ok({ releasedAt: PAST, first: true, repos: 1, scored: 1 }),
    });
    renderPage();
    const button = await screen.findByRole("button", { name: "Release scores" });
    expect(status()).toBe("Every repository is frozen: the scores are final and ready to be released.");
    await userEvent.click(button);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Release the scores?")).toBeInTheDocument();
    expect(within(dialog).getByText(/goes to the gradebook and to the students/)).toBeInTheDocument();
    // Declined: nothing posted.
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(writes(calls)).toHaveLength(0);
    await userEvent.click(button);
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Release" }));
    await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "POST", url: `${BASE}/release` })]));
    expect(await screen.findByText("Scores released: 1 of 1 repositories have one")).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.url === BASE && c.method === "GET").length).toBeGreaterThan(1));
  });

  it("is worded as a release again once released and a score moved, and says the snapshot is rewritten", async () => {
    routes(
      frozenProject({
        primaryAction: "release",
        releasedAt: PAST,
        rows: [row(1, frozenRepo(1, { released: { points: 7, max: 10 }, flags: { ...makeRepo(1).flags, changedAfterRelease: true } }))],
      }),
    );
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Release again" }));
    expect(status()).toMatch(/^Scores released on .*\. Some changed since: release again/);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Release the scores again?")).toBeInTheDocument();
    expect(within(dialog).getByText(/Today's final scores replace the released ones/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Release again" })).toBeInTheDocument();
  });

  it("offers nothing once released with no change, nor on a graded-none project", async () => {
    routes(frozenProject({ releasedAt: PAST }));
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: /Release/ })).toBeNull();
    expect(status()).toMatch(/^Scores released on /);
  });

  it("says why a release was refused: the counts of not_frozen, the names of to_verify, grading_none", async () => {
    let reply = fail(409, { error: "not_frozen", message: "", live: 2, frozen: 1 });
    routes(
      frozenProject({ primaryAction: "release", rows: [row(1, frozenRepo(1)), row(2, frozenRepo(2))] }),
      { [`POST ${BASE}/release`]: () => reply },
    );
    renderPage();
    const attempt = async () => {
      await userEvent.click(await screen.findByRole("button", { name: "Release scores" }));
      await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Release" }));
    };
    await attempt();
    const alert = (await screen.findByText("The scores were not released")).closest<HTMLElement>("[role=status]")!;
    expect(within(alert).getByText("Only 1 of 2 live repositories are frozen for good.")).toBeInTheDocument();
    reply = fail(409, { error: "to_verify", message: "", repos: [frozenRepo(2).id] });
    await attempt();
    expect(await screen.findByText(/The score of Rochat Chloé rests on a run to verify/)).toBeInTheDocument();
    reply = fail(409, { error: "grading_none", message: "" });
    await attempt();
    expect(await screen.findByText("This project is not graded: no score to release.")).toBeInTheDocument();
  });

  it("shows the final review's state per status in the table (its detail is the repository page's)", async () => {
    const sha = "9a3f1c7e2b4d6f8a0c1e3b5d7f9a1c3e5b7d9f1a";
    const rows = [
      // Not frozen: trivially pending, no tag.
      row(1, makeRepo(1)),
      row(2, frozenRepo(2, { review: { status: "pending", reason: null, askedAt: null, sha: null, runId: null } })),
      row(3, frozenRepo(3, { review: { status: "none", reason: "no_frozen_run", askedAt: null, sha: null, runId: null } })),
      row(4, frozenRepo(4, { archived: true, degraded: true, review: { status: "skipped", reason: "archived", askedAt: null, sha: null, runId: null } })),
      row(5, frozenRepo(5, { review: { status: "skipped", reason: "protection_suspended", askedAt: null, sha: null, runId: null } })),
      row(6, frozenRepo(6, { review: { status: "unconfirmed", reason: null, askedAt: null, sha, runId: null } })),
      row(7, frozenRepo(7, { review: { status: "asked", reason: null, askedAt: PAST, sha, runId: null } })),
      row(8, frozenRepo(8)),
    ];
    routes(frozenProject({ rows }));
    renderPage("en", "repositories");
    const table = (await screen.findByRole("region", { name: "Repositories" })).querySelector("table")!;
    const text = within(table).getAllByRole("row").slice(1).map((r) => r.textContent!);
    expect(text[0]).not.toMatch(/review/);
    expect(text[1]).toMatch(/review pending/);
    expect(text[2]).toMatch(/no review/);
    expect(text[3]).toMatch(/no review/);
    expect(text[4]).toMatch(/no review/);
    expect(text[5]).toMatch(/review not confirmed/);
    expect(text[6]).toMatch(/review asked/);
    expect(text[7]).toMatch(/review done/);
  });
});

describe("the review checkpoints", () => {
  it("lists them with their status, void included, and deletes one after a confirmation", async () => {
    const { calls } = routes(makeProject(), {
      [`GET ${BASE}/checkpoints`]: ok([
        makeCheckpoint(1, { dispatchedAt: PAST }),
        makeCheckpoint(2, { name: "late", dueAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), offsetDays: null }),
        makeCheckpoint(3, { name: "soon" }),
      ]),
      [`DELETE ${BASE}/checkpoints/${makeCheckpoint(3).id}`]: noContent(),
    });
    renderPage();
    const region = await screen.findByRole("region", { name: "Lifecycle" });
    expect(await within(region).findByText(/^sent/)).toBeInTheDocument();
    expect(within(region).getByText("void")).toBeInTheDocument();
    expect(within(region).getByText("scheduled")).toBeInTheDocument();
    // The two J−7 checkpoints say so; the dated one does not.
    expect(within(region).getAllByText(/D−7/)).toHaveLength(2);
    // A sent checkpoint has no delete; the others do.
    expect(within(region).queryByRole("button", { name: "Delete checkpoint milestone-1" })).toBeNull();
    await userEvent.click(within(region).getByRole("button", { name: "Delete checkpoint soon" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(writes(calls).map((c) => c.method)).toEqual(["DELETE"]));
    expect(await screen.findByText("Checkpoint deleted")).toBeInTheDocument();
  });

  it("adds one as days before the deadline, sent as a negative offset", async () => {
    const { calls } = routes(makeProject(), { [`POST ${BASE}/checkpoints`]: ok(makeCheckpoint(1)) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    const dialog = await screen.findByRole("dialog");
    const create = within(dialog).getByRole("button", { name: "Create" });
    expect(create).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "milestone-1");
    const days = within(dialog).getByRole("spinbutton", { name: "Days before" });
    await userEvent.clear(days);
    await userEvent.type(days, "5");
    await userEvent.click(create);
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]!.body).toEqual({ name: "milestone-1", offsetDays: -5 });
    expect(await screen.findByText("Checkpoint added")).toBeInTheDocument();
  });

  it("adds one at a date picked on the calendar, a past day said under it and not sent", async () => {
    const user = userEvent.setup();
    const { calls } = routes(makeProject(), { [`POST ${BASE}/checkpoints`]: ok(makeCheckpoint(1)) });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Add" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "milestone-1");
    await user.click(within(dialog).getByRole("radio", { name: "A date" }));
    const create = within(dialog).getByRole("button", { name: "Create" });
    // No day yet: nothing to create.
    expect(create).toBeDisabled();
    await pickDay(user, dialog, daysLater(new Date(), -1));
    expect(within(dialog).getByText("This date has passed.")).toBeInTheDocument();
    expect(create).toBeDisabled();
    const target = daysLater(new Date(), 2);
    await pickDay(user, dialog, target);
    await pickTime(user, dialog, "Date", 10, 30);
    expect(within(dialog).queryByText("This date has passed.")).toBeNull();
    await user.click(create);
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    const at = new Date(target.getFullYear(), target.getMonth(), target.getDate(), 10, 30);
    expect(writes(calls)[0]!.body).toEqual({ name: "milestone-1", dueAt: at.toISOString() });
  });

  it("takes a name typed freely and sends its tag, said under the field (#968)", async () => {
    const { calls } = routes(makeProject(), { [`POST ${BASE}/checkpoints`]: ok(makeCheckpoint(1)) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.type(name, "fin de la séance (2 périodes)");
    expect(name).toHaveAccessibleDescription("Saved as fin-de-la-seance-2-periodes");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]!.body).toEqual({ name: "fin-de-la-seance-2-periodes", offsetDays: -3 });
  });

  it("refuses a name with no letter nor digit under the field, and names the field on a 400", async () => {
    routes(makeProject(), {
      [`POST ${BASE}/checkpoints`]: fail(400, { error: "validation", details: [{ path: ["name"], code: "invalid_format", message: "" }] }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    const create = within(dialog).getByRole("button", { name: "Create" });
    await userEvent.type(name, "(!)");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByText("Needs at least one letter or digit.")).toBeInTheDocument();
    expect(create).toBeDisabled();

    await userEvent.clear(name);
    await userEvent.type(name, "s1");
    expect(name).not.toHaveAttribute("aria-invalid");
    await userEvent.click(create);
    await waitFor(() => expect(name).toHaveAccessibleDescription(/Name refused: lowercase letters, digits, - and _ only\./));
    expect(name).toHaveAttribute("aria-invalid", "true");
  });

  it("says a dispatched checkpoint cannot be deleted (409), and a date past the deadline on add (422)", async () => {
    routes(makeProject(), {
      [`GET ${BASE}/checkpoints`]: ok([makeCheckpoint(1)]),
      [`DELETE ${BASE}/checkpoints/${makeCheckpoint(1).id}`]: fail(409, { error: "checkpoint_dispatched", message: "" }),
      [`POST ${BASE}/checkpoints`]: fail(422, { error: "due_after_deadline", message: "" }),
    });
    renderPage();
    const region = await screen.findByRole("region", { name: "Lifecycle" });
    await userEvent.click(await within(region).findByRole("button", { name: "Delete checkpoint milestone-1" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/already sent to some repositories/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "late");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByText("The date must come before the project's deadline.")).toBeInTheDocument();
  });

  it("is not drawn for a project graded none: no review is ever dispatched", async () => {
    routes(makeProject({ gradingMode: "none" }));
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    // The rail stays (Published, Deadline, Freeze), without a checkpoint nor a Release step.
    const rail = screen.getByRole("region", { name: "Lifecycle" });
    expect(within(rail).queryByRole("button", { name: "Add" })).toBeNull();
    expect(within(rail).queryByText("Release")).toBeNull();
  });
});

describe("the refetch", () => {
  it("polls every 30 s, and once 3 s after a response whose live state was stale", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let stale = true;
      const { calls } = routes((): { status: number; body: unknown } => {
        const body = makeProject({ liveStale: stale });
        stale = false;
        return { status: 200, body };
      });
      renderPage();
      await screen.findByRole("heading", { level: 1 });
      const reads = () => calls.filter((c) => c.method === "GET" && c.url === BASE).length;
      expect(reads()).toBe(1);
      await vi.advanceTimersByTimeAsync(3_100);
      await waitFor(() => expect(reads()).toBe(2));
      // Warm now: the next one is 30 s on, not 3.
      await vi.advanceTimersByTimeAsync(10_000);
      expect(reads()).toBe(2);
      await vi.advanceTimersByTimeAsync(21_000);
      await waitFor(() => expect(reads()).toBe(3));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("in French", () => {
  it("reads the page, its sentence and its tags in French", async () => {
    routes(makeProject({ rows: [row(1, makeRepo(1, { flags: { ...makeRepo(1).flags, toVerify: true } })), row(2, null)] }));
    renderPage("fr");
    await screen.findByRole("heading", { level: 1 });
    expect(status()).toMatch(/^Ouvert jusqu'au /);
    expect(screen.getByText("publié")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Déroulement" })).toBeInTheDocument();
    expect(within(screen.getByRole("tablist")).getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Résumé",
      "Dépôts",
      "Réglages",
    ]);
    await userEvent.click(screen.getByRole("tab", { name: "Dépôts" }));
    expect(screen.getByRole("region", { name: "Dépôts" })).toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("à vérifier")).toBeInTheDocument();
    expect(screen.getByText("non accepté")).toBeInTheDocument();
  });

  it("offers the release and the review's state in French", async () => {
    const repo = frozenRepo(1, { review: { status: "unconfirmed", reason: null, askedAt: null, sha: "abc", runId: null } });
    routes(frozenProject({ primaryAction: "release", rows: [row(1, repo), row(2, null)] }), {
      [`GET ${BASE}/repos/${repo.id}/runs`]: ok(makeRunList({ runs: [] })),
    });
    renderPage("fr", "repositories");
    await userEvent.click(await screen.findByRole("button", { name: "Publier les scores" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Publier les scores ?")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Annuler" }));
    expect(screen.getByText("revue non confirmée")).toBeInTheDocument();
  });
});

describe("the dashboard (tabs, tiles, filter, rail, settings)", () => {
  const tiles = () => screen.getByTestId("project-tiles");
  const repoTable = async () => (await screen.findByRole("region", { name: "Repositories" })).querySelector("table")!;
  const bodyRows = (table: HTMLElement) => within(table).getAllByRole("row").slice(1);

  it("draws the acceptance as a ring with its figure, and the other three tiles", async () => {
    routes(makeProject());
    renderPage();
    const grid = await screen.findByTestId("project-tiles");
    expect(within(grid).getByText("1 / 2")).toBeInTheDocument();
    // Never colour alone: the ring is named by the shares in words.
    expect(within(grid).getByRole("img", { name: "Accepted: 1 ready · 0 pending · 1 not accepted" })).toBeInTheDocument();
    expect(within(grid).getByText("Deadline")).toBeInTheDocument();
    expect(within(grid).getByText("Lock")).toBeInTheDocument();
    expect(within(grid).getByText("30 min")).toBeInTheDocument();
    expect(within(grid).getByText("0 / 1")).toBeInTheDocument();
    expect(within(grid).getByText("Progress")).toBeInTheDocument();
    expect(within(grid).getByText("Source")).toBeInTheDocument();
  });

  // F-PROJ-13 as amended 2026-10-13: a figure of the Summary opens Repositories filtered by it.
  it("opens Repositories filtered by a tile's sub-figure, and 'Show all' clears it; the staff's row is under All only", async () => {
    const staff = { ...row(3, makeRepo(3, { commits: 0, lastCommit: null })), staff: true };
    routes(
      makeProject({
        rows: [row(1, makeRepo(1)), row(2, makeRepo(2, { commits: 0, lastCommit: null })), row(4, null), staff],
      }),
    );
    renderPage();
    const button = within(await screen.findByTestId("project-tiles")).getByRole("button", { name: /no commit/ });
    expect(screen.queryByRole("region", { name: "Repositories" })).toBeNull();
    expect(button).toHaveAttribute("aria-pressed", "false");
    // One student without a commit; the teacher's test repository is not counted.
    expect(button).toHaveTextContent("1");
    await userEvent.click(button);
    expect(screen.getByRole("tab", { name: "Repositories" })).toHaveAttribute("aria-selected", "true");
    expect(window.location.search).toBe("?filter=noCommit&tab=repositories");
    const table = await repoTable();
    expect(bodyRows(table)).toHaveLength(1);
    expect(screen.getByTestId("project-filter")).toHaveTextContent("Showing: no commit");
    await userEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(bodyRows(table)).toHaveLength(4);
    expect(screen.queryByTestId("project-filter")).toBeNull();
    // Back on the Summary, the figure in force reads pressed, and pressing it again clears it there.
    await userEvent.click(screen.getByRole("tab", { name: "Summary" }));
    await userEvent.click(within(tiles()).getByRole("button", { name: /not accepted/ }));
    expect(bodyRows(await repoTable())).toHaveLength(1);
    await userEvent.click(screen.getByRole("tab", { name: "Summary" }));
    const notAccepted = within(tiles()).getByRole("button", { name: /not accepted/ });
    expect(notAccepted).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(notAccepted);
    expect(notAccepted).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("tab", { name: "Summary" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: "Repositories" }));
    expect(bodyRows(await repoTable())).toHaveLength(4);
  });

  it("draws a zero figure disabled, and a figure with rows enabled", async () => {
    routes(makeProject({ rows: [row(1, makeRepo(1, { flags: { ...makeRepo(1).flags, multiple: true } }))] }));
    renderPage();
    await screen.findByTestId("project-tiles");
    const alerts = within(tiles()).getByRole("button", { name: /alerts/ });
    expect(alerts).toBeEnabled();
    const ciFail = within(tiles()).getByRole("button", { name: /CI failing/ });
    expect(ciFail).toBeDisabled();
  });

  it("has no Deadline column; a repository with its own deadline says so in its State cell", async () => {
    routes(makeProject({ rows: [row(1, makeRepo(1, { deadlineAt: AHEAD })), row(2, makeRepo(2))] }));
    renderPage();
    expect(within(await screen.findByTestId("project-tiles")).getByText("With their own deadline")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Repositories" }));
    const table = await repoTable();
    expect(within(table).queryByRole("columnheader", { name: /Deadline/ })).toBeNull();
    const rows = bodyRows(table);
    expect(rows[0]!.textContent).toMatch(/own deadline \d{4}/);
    expect(rows[1]!.textContent).not.toMatch(/own deadline/);
  });

  it("says '0 commits' in amber, and in red once the deadline was applied with nothing received", async () => {
    routes(
      makeProject({
        rows: [
          row(1, makeRepo(1, { commits: 0, lastCommit: null })),
          row(2, makeRepo(2, { commits: 0, lastCommit: null, deadlineAppliedAt: PAST })),
          row(3, makeRepo(3, { commits: 0, deadlineAppliedAt: PAST })),
          row(4, makeRepo(4)),
        ],
      }),
    );
    renderPage("en", "repositories");
    const rows = bodyRows(await repoTable());
    const count = (i: number) => within(rows[i]!).getByText(/commits?$/);
    // The tone matrix is `commitTone`'s unit tests'; here only that the tone reaches the cell.
    expect(count(0).className).toMatch(/text-warning/);
    expect(count(1).className).toMatch(/text-danger/);
    // One cell: sha, when, count.
    expect(rows[3]!.textContent).toMatch(/9a3f1c7.*11 commits/);
  });

  it("leaves a collected repository's '0 commits' plain: it is handed in (ADR-130 §7)", async () => {
    const collection = { outcome: "collected" as const, reason: null, deadlineAt: PAST, at: PAST, unreadable: 0, sha: "c".repeat(40) };
    routes(makeProject({ rows: [row(1, makeRepo(1, { commits: 0, lastCommit: null, deadlineAppliedAt: PAST, collection }))] }));
    renderPage("en", "repositories");
    const [first] = bodyRows(await repoTable());
    const count = within(first!).getByText("0 commits");
    expect(count.className).not.toMatch(/text-warning|text-danger/);
    expect(count.className).toMatch(/text-fg-faint/);
  });

  it("keeps the Score column off a project graded none", async () => {
    routes(makeProject({ gradingMode: "none" }));
    renderPage("en", "repositories");
    expect(within(await repoTable()).queryByRole("columnheader", { name: /Score/ })).toBeNull();
  });

  it("is tabbed — Summary, Repositories, Settings — and adds Grading in criteria mode only", async () => {
    routes(makeProject());
    renderPage();
    const tabNames = async () =>
      within(await screen.findByRole("tablist")).getAllByRole("tab").map((tab) => tab.textContent);
    expect(await tabNames()).toEqual(["Summary", "Repositories", "Settings"]);
    expect(screen.getByRole("tab", { name: "Summary" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toContainElement(screen.getByTestId("project-tiles"));
  });

  it("opens a criteria project's Grading tab; with no repository, it links to the grading screen", async () => {
    routes(makeProject({ gradingMode: "criteria" }), { [`GET ${BASE}/grading`]: ok(gradingView([])) });
    const { navigate } = renderPage("en", "grading");
    expect(await screen.findByRole("tab", { name: "Grading" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("Grading by criteria")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Grading screen" }));
    expect(navigate).toHaveBeenCalledWith({ view: "projectGrading", id: makeProject().id });
  });

  it("falls back on the Summary for a ?tab= this project has not", async () => {
    routes(makeProject({ gradingMode: "auto" }));
    renderPage("en", "grading");
    expect(await screen.findByRole("tab", { name: "Summary" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Grading" })).toBeNull();
    expect(screen.getByTestId("project-tiles")).toBeInTheDocument();
  });

  it("holds the strategy, the protected files and the work mode in the Settings tab", async () => {
    routes(makeProject(), {
      [`GET ${BASE}/workspace`]: ok({ mode: "free", allowed: ["free", "online"], refusal: null, syncedAt: null, syncError: null }),
    });
    renderPage();
    const settings = await screen.findByRole("tab", { name: "Settings" });
    expect(screen.queryByRole("radio", { name: "Mark with a commit" })).toBeNull();
    await userEvent.click(settings);
    expect(window.location.search).toBe("?tab=settings");
    expect(screen.getByRole("radio", { name: "Mark with a commit" })).toBeEnabled();
    expect(await screen.findByRole("checkbox", { name: "README.md" })).toBeInTheDocument();
    expect(await screen.findByRole("radiogroup", { name: "Where students work" })).toBeInTheDocument();
  });

  it("holds the workflows and the criteria protected in criteria mode: they cannot be unticked (ADR-119 §9)", async () => {
    const project = makeProject({
      gradingMode: "criteria",
      protectedFiles: ["README.md", ".github/workflows", "criteria.yml"],
    });
    const { calls } = routes(project, {
      [`GET ${BASE}/criteria`]: ok({ snapshot: null }),
      [`PATCH ${BASE}`]: ok({}),
    });
    renderPage("en", "settings");
    for (const name of [".github/workflows", "criteria.yml"]) {
      const box = await screen.findByRole("checkbox", { name });
      expect(box).toBeChecked();
      expect(box).toBeDisabled();
      await userEvent.click(box);
    }
    expect(writes(calls)).toHaveLength(0);
    // Another file is written without the forced entries: the server keeps them.
    await userEvent.click(screen.getByRole("checkbox", { name: "README.md" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]!.body).toEqual({ protectedFiles: [] });
  });

  it("moves Sync into the source tile beside another primary; the header keeps the one primary action", async () => {
    routes(
      makeProject({
        primaryAction: "release",
        state: "locked",
        sync: { ahead: { pushedAt: PAST, commits: 2 }, inProgress: false, syncedAt: null, last: null, message: null, gradedBefore: 0 },
      }),
    );
    renderPage();
    const sync = await within(await screen.findByTestId("project-tiles")).findByRole("button", { name: "Sync" });
    expect(sync).toHaveAttribute("data-coach", "project.sync");
    expect(document.querySelectorAll('[data-coach="project.primary"]')).toHaveLength(1);
    expect(within(tiles()).getByText("source 2 commits ahead")).toBeInTheDocument();
  });

  it("lists the checkpoints on the rail between Published and Deadline, with Release to come", async () => {
    routes(makeProject(), { [`GET ${BASE}/checkpoints`]: ok([makeCheckpoint(1, { name: "soon" })]) });
    renderPage();
    const rail = await screen.findByRole("region", { name: "Lifecycle" });
    expect(await within(rail).findByText("soon")).toBeInTheDocument();
    const steps = within(rail).getAllByRole("listitem").map((li) => li.textContent);
    expect(steps[0]).toMatch(/^Published/);
    expect(steps[1]).toMatch(/^soon/);
    expect(steps[2]).toMatch(/^Deadline/);
    expect(steps[3]).toMatch(/^Freeze.*30 min grace/);
    expect(steps[4]).toMatch(/^Release.*to come/);
    expect(within(rail).getByRole("button", { name: "Add" })).toBeInTheDocument();
  });

  it("carries the page's one clock on the rail while open: the time left under the deadline and the elapsed bar (#798)", async () => {
    routes(makeProject());
    renderPage();
    const rail = await screen.findByRole("region", { name: "Lifecycle" });
    // Published a week ago, the deadline in two weeks: a third elapsed. The section is
    // up with a skeleton while the checkpoints load; the bar comes with the steps.
    const bar = await within(rail).findByRole("progressbar", { name: "Time elapsed from publication to the deadline" });
    expect(Number(bar.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(33);
    expect(Number(bar.getAttribute("aria-valuenow"))).toBeLessThanOrEqual(34);
    expect(within(rail).getAllByTestId("rail-fill")).toHaveLength(1);
    const deadline = within(rail).getAllByRole("listitem")[1]!;
    expect(deadline.textContent).toMatch(/^Deadline/);
    expect(within(deadline).getByText(/^closes in 1[34] d( \d+ h)?$/)).toBeInTheDocument();
    // The Deadline tile leaves the distance to the rail: one clock on the page.
    expect(within(tiles()).queryByText(/^in \d+ (days|weeks)$/)).toBeNull();
  });

  it("draws no clock on the rail once the deadline is applied", async () => {
    routes(frozenProject());
    renderPage();
    const rail = await screen.findByRole("region", { name: "Lifecycle" });
    await within(rail).findAllByRole("listitem");
    expect(within(rail).queryByRole("progressbar")).toBeNull();
    expect(within(rail).queryByTestId("rail-fill")).toBeNull();
    expect(within(rail).queryByText(/^closes in/)).toBeNull();
  });

  it("offers a new checkpoint on a draft (F-PROJ-01)", async () => {
    routes(makeDraft());
    renderPage();
    const rail = await screen.findByRole("region", { name: "Lifecycle" });
    expect(await within(rail).findByRole("button", { name: "Add" })).toBeInTheDocument();
  });

  it("offers neither a new checkpoint, a deletion nor Sync on an archived project", async () => {
    routes(
      makeProject({
        archivedAt: PAST,
        sync: { ahead: { pushedAt: PAST, commits: 2 }, inProgress: false, syncedAt: null, last: null, message: null, gradedBefore: 0 },
      }),
      { [`GET ${BASE}/checkpoints`]: ok([makeCheckpoint(1, { name: "soon" })]) },
    );
    renderPage();
    const rail = await screen.findByRole("region", { name: "Lifecycle" });
    expect(await within(rail).findByText("soon")).toBeInTheDocument();
    expect(within(rail).queryByRole("button", { name: "Add" })).toBeNull();
    expect(within(rail).queryByRole("button", { name: "Delete checkpoint soon" })).toBeNull();
    expect(within(tiles()).queryByRole("button", { name: "Sync" })).toBeNull();
  });

  it("offers no new checkpoint on a locked project, and greys a void one that can still be deleted", async () => {
    routes(makeProject({ state: "locked" }), {
      [`GET ${BASE}/checkpoints`]: ok([
        makeCheckpoint(1, { name: "late", dueAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), offsetDays: null }),
      ]),
    });
    renderPage();
    const rail = await screen.findByRole("region", { name: "Lifecycle" });
    expect(await within(rail).findByText("will not be sent")).toBeInTheDocument();
    expect(within(rail).queryByRole("button", { name: "Add" })).toBeNull();
    expect(within(rail).getByRole("button", { name: "Delete checkpoint late" })).toBeInTheDocument();
  });
});

/*
 * ADR-131 §13: a graded project's column, set from its draft's form and its
 * Settings tab; the row itself is `GradebookSettingRow`'s.
 */
describe("the Gradebook row", () => {
  it("draws a graded draft's column on its form, outside the advanced options", async () => {
    routes(makeDraft());
    renderPage();
    const form = await screen.findByTestId("project-draft-form");
    expect(await within(form).findByText("In the mean · weight 40 %")).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: /Advanced options/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("draws it on a published project's Settings tab", async () => {
    routes(makeProject());
    renderPage("en", "settings");
    const settings = await screen.findByTestId("project-settings");
    expect(await within(settings).findByText("In the mean · weight 40 %")).toBeInTheDocument();
    expect(await within(settings).findByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  it("draws none for a project not graded, nor reads its column", async () => {
    const { calls } = routes(makeDraft({ gradingMode: "none" }));
    renderPage();
    await screen.findByTestId("project-draft-form");
    expect(screen.queryByText("Gradebook")).toBeNull();
    expect(calls.some((c) => c.url === COLUMN)).toBe(false);
  });

  it("draws none for an archived graded project, nor reads its column", async () => {
    const { calls } = routes(makeProject({ archivedAt: PAST }));
    renderPage("en", "settings");
    await screen.findByTestId("project-settings");
    expect(screen.queryByText("Gradebook")).toBeNull();
    expect(calls.some((c) => c.url === COLUMN)).toBe(false);
  });
});

describe("a draft's form (F-PROJ-01, F-PROJ-03, docs/spec/08 §8.2)", () => {
  const WORKSPACE = `GET ${BASE}/workspace`;
  const workspace = (mode: "free" | "online") =>
    ok({ mode, allowed: mode === "free" ? ["free", "online"] : ["free"], refusal: null, syncedAt: null, syncError: null });
  const fill = (label: string, value: string) => {
    const field = screen.getByLabelText(label);
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  };

  it("is a form, not the dashboard: the work, the publication, the groups, the advanced options and the rail", async () => {
    routes(makeDraft());
    renderPage();
    expect(await screen.findByTestId("project-draft-form")).toBeInTheDocument();
    for (const name of ["Work handed out", "Publication and deadline", "Groups", "Lifecycle"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: /Advanced options/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("project-tiles")).toBeNull();
    expect(screen.queryByRole("region", { name: "Repositories" })).toBeNull();
    // F-PROJ-13 as amended 2026-10-13: a draft stays a configuration form, without tabs.
    expect(screen.queryByRole("tablist")).toBeNull();
    // The facts fixed at creation, and the way to change them.
    expect(screen.getByText(/delete the project and create it again/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /prg1-labo-02-pointeurs/ })).toBeInTheDocument();
  });

  it("says what the deadline form means, and sets the end of the week from the icon beside the date", async () => {
    const { calls } = routes(makeDraft({ durationMinutes: 7 * 1440 }), { [`PATCH ${BASE}`]: ok({}) });
    renderPage();
    expect(await screen.findByText(/Counted from the publication/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "A date" }));
    expect(screen.getByText("Fixed, whatever day you publish.")).toBeInTheDocument();
    expect(screen.queryByText(/Counted from the publication/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "End of week" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]!.body).toMatchObject({ deadlineAt: expect.stringMatching(/T/), durationMinutes: null });
    expect(endButton("Deadline")).not.toHaveTextContent("Not set");
  });

  it("says the distribution repository is missing, and that the draft must be created again", async () => {
    routes(makeDraft({ distribution: null }));
    renderPage();
    expect(await screen.findByText("The distribution repository was not built")).toBeInTheDocument();
    expect(screen.getByText("being built")).toBeInTheDocument();
  });

  it("offers Sync in the header, a secondary button, where the draft's source is ahead", async () => {
    routes(makeDraft({ sync: { ahead: { pushedAt: PAST, commits: 2 }, inProgress: false, syncedAt: null, last: null, message: null, gradedBefore: 0 } }));
    renderPage();
    const sync = await screen.findByRole("button", { name: "Sync" });
    expect(sync).toHaveAttribute("data-coach", "project.sync");
    expect(screen.getByText("source 2 commits ahead")).toBeInTheDocument();
  });

  it("switches to a scheduled publication without writing, then writes the three fields once both dates are filled", async () => {
    const { calls } = routes(makeDraft({ durationMinutes: 7 * 1440 }), { [`PATCH ${BASE}`]: ok({}) });
    renderPage();
    await userEvent.click(await screen.findByRole("radio", { name: "At a date" }));
    expect(writes(calls)).toHaveLength(0);
    // The calendar sets the start, then the deadline: one click each.
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
    await userEvent.click(calendarDay(1));
    expect(writes(calls)).toHaveLength(0);
    await userEvent.click(calendarDay(8));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]!.body).toEqual({
      publishMode: "scheduled",
      startAt: nextMonth(1, 8, 0),
      deadlineAt: nextMonth(8, 23, 55),
      durationMinutes: null,
    });
  });

  describe("the dates on the calendar (ADR-086, amendment 2026-12-17)", () => {
    const at = (day: number, hour: number, minute: number) => new Date(2099, 5, day, hour, minute).toISOString();
    const pair = (over: Partial<ProjectDetail> = {}) =>
      makeDraft({ publishMode: "scheduled", startAt: at(1, 8, 0), deadlineAt: at(20, 23, 55), primaryAction: "schedule", ...over });

    it("keeps the end it sets across a written click: the start, then the deadline", async () => {
      // The server's copy follows each write, as the page reads it again.
      let stored = pair();
      const { calls } = routes(() => ok(stored), {
        [`PATCH ${BASE}`]: (call) => {
          stored = { ...stored, ...(call.body as Partial<ProjectDetail>) };
          return ok({});
        },
      });
      renderPage();
      await screen.findByTestId("project-draft-form");
      const reads = () => calls.filter((c) => c.method === "GET" && c.url === BASE).length;
      const before = reads();
      await userEvent.click(calendarDay(3));
      await waitFor(() => expect(reads()).toBeGreaterThan(before));
      await waitFor(() => expect(endButton("Start")).toHaveTextContent(/3 Jun/));
      await userEvent.click(calendarDay(25));
      await waitFor(() => expect(writes(calls)).toHaveLength(2));
      expect(writes(calls).map((c) => c.body)).toEqual([
        { publishMode: "scheduled", startAt: at(3, 8, 0), deadlineAt: at(20, 23, 55), durationMinutes: null },
        { publishMode: "scheduled", startAt: at(3, 8, 0), deadlineAt: at(25, 23, 55), durationMinutes: null },
      ]);
    });

    it("puts back what is stored when the refusal lands, a write answered meanwhile included", async () => {
      // Two quick clicks: the first written, the second refused once the first's answer is read.
      let stored = pair();
      let patches = 0;
      const { fetchMock } = routes(() => ok(stored), {
        [`PATCH ${BASE}`]: (call) => {
          if (++patches === 2) return fail(422, { error: "deadline_past", message: "The deadline has passed" });
          stored = { ...stored, ...(call.body as Partial<ProjectDetail>) };
          return ok({});
        },
      });
      const answer = fetchMock.getMockImplementation()!;
      const gates: (() => void)[] = [];
      fetchMock.mockImplementation(async (input, init) => {
        if (init?.method === "PATCH") await new Promise<void>((release) => gates.push(release));
        return answer(input, init);
      });
      renderPage();
      await screen.findByTestId("project-draft-form");
      await userEvent.click(calendarDay(3));
      await userEvent.click(calendarDay(25));
      await waitFor(() => expect(gates).toHaveLength(2));
      gates[0]!();
      // The first write's answer read again: the stored pair, the second click not yet answered.
      await waitFor(() => expect(endButton("Deadline")).toHaveTextContent(/20 Jun/));
      gates[1]!();
      expect(await screen.findByText("This deadline has already passed.")).toBeInTheDocument();
      expect(endButton("Start")).toHaveTextContent(/3 Jun/);
      expect(endButton("Deadline")).toHaveTextContent(/20 Jun/);
    });

    it("drops its refusal when the stored dates change from elsewhere", async () => {
      let stored = pair();
      const { calls } = routes(() => ok(stored), {
        [`PATCH ${BASE}`]: fail(422, { error: "start_past", message: "The start has passed" }),
      });
      const { queryClient } = renderPage();
      await screen.findByTestId("project-draft-form");
      await userEvent.click(calendarDay(3));
      expect(await screen.findByText("The start must be in the future.")).toBeInTheDocument();
      stored = pair({ startAt: at(5, 8, 0) });
      const reads = calls.length;
      await act(() => queryClient.invalidateQueries());
      await waitFor(() => expect(calls.length).toBeGreaterThan(reads));
      await waitFor(() => expect(endButton("Start")).toHaveTextContent(/5 Jun/));
      expect(screen.queryByText("The start must be in the future.")).toBeNull();
    });

    it("says a deadline that does not follow the start, and sends nothing for it", async () => {
      const { calls } = routes(pair({ deadlineAt: at(1, 23, 55) }), { [`PATCH ${BASE}`]: ok({}) });
      renderPage();
      await screen.findByTestId("project-draft-form");
      await userEvent.selectOptions(screen.getByRole("combobox", { name: "Start, hour" }), "23");
      await waitFor(() => expect(writes(calls)).toHaveLength(1));
      await userEvent.selectOptions(screen.getByRole("combobox", { name: "Start, minutes" }), "55");
      expect(await screen.findByText("The deadline must come after the start.")).toBeInTheDocument();
      expect(endButton("Deadline")).toHaveAttribute("aria-invalid", "true");
      expect(writes(calls)).toHaveLength(1);
    });

    it("says a refused start under the start field and puts the stored dates back", async () => {
      routes(pair({ state: "scheduled", primaryAction: "none" }), {
        [`PATCH ${BASE}`]: fail(422, { error: "start_past", message: "The start has passed" }),
      });
      renderPage();
      await screen.findByTestId("project-draft-form");
      await userEvent.click(calendarDay(3));
      expect(await screen.findByText("The start must be in the future.")).toBeInTheDocument();
      expect(endButton("Start")).toHaveAttribute("aria-invalid", "true");
      expect(endButton("Start")).toHaveTextContent(/1 Jun/);
    });

    it("puts a manual deadline refused back, said under it", async () => {
      routes(makeDraft({ deadlineAt: at(20, 23, 55) }), {
        [`PATCH ${BASE}`]: fail(422, { error: "deadline_past", message: "The deadline has passed" }),
      });
      renderPage();
      await screen.findByTestId("project-draft-form");
      // One instant: every click sets the deadline, its time kept.
      expect(screen.queryByRole("group", { name: "Start" })).toBeNull();
      await userEvent.click(calendarDay(25));
      expect(await screen.findByText("This deadline has already passed.")).toBeInTheDocument();
      expect(endButton("Deadline")).toHaveTextContent(/20 Jun/);
    });

    it("leaves a refusal of a field no longer shown to the page", async () => {
      routes(makeDraft({ durationMinutes: 7 * 1440 }), {
        [`PATCH ${BASE}`]: fail(422, { error: "deadline_past", message: "The deadline has passed" }),
      });
      renderPage();
      await userEvent.click(await screen.findByRole("radio", { name: "At a date" }));
      await userEvent.click(screen.getByRole("button", { name: "Next month" }));
      await userEvent.click(calendarDay(1));
      await userEvent.click(calendarDay(8));
      // Back to what the server stores, a duration: the refusal is the page's toast.
      expect(await screen.findByLabelText("Duration in days")).toHaveValue(7);
      expect(await screen.findByText("This deadline has already passed.")).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Deadline" })).toBeNull();
    });
  });

  it("writes nothing for days out of bounds, and says so", async () => {
    const { calls } = routes(makeDraft({ durationMinutes: 7 * 1440 }), { [`PATCH ${BASE}`]: ok({}) });
    renderPage();
    await screen.findByLabelText("Duration in days");
    fill("Duration in days", "500");
    expect(await screen.findByText("Enter a number of days, from 1 to 400.")).toBeInTheDocument();
    expect(writes(calls)).toHaveLength(0);
  });

  it("puts a refused switch back to manual on screen as the server stores it: scheduled", async () => {
    const stale = makeDraft({ publishMode: "scheduled", startAt: AHEAD, deadlineAt: new Date(Date.parse(AHEAD) + 86_400_000).toISOString() });
    routes(stale, { [`PATCH ${BASE}`]: fail(422, { error: "deadline_past", message: "The deadline has passed" }) });
    renderPage();
    await userEvent.click(await screen.findByRole("radio", { name: "Now" }));
    expect(await screen.findByText("This deadline has already passed.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "At a date" })).toBeChecked();
    expect(endButton("Start")).toBeInTheDocument();
  });

  it("writes nothing when the mode chosen is the stored one again, and shows the stored deadline", async () => {
    const { calls } = routes(makeDraft({ durationMinutes: 7 * 1440 }), { [`PATCH ${BASE}`]: ok({}) });
    renderPage();
    await userEvent.click(await screen.findByRole("radio", { name: "At a date" }));
    await userEvent.click(screen.getByRole("radio", { name: "Now" }));
    expect(writes(calls)).toHaveLength(0);
    expect(await screen.findByLabelText("Duration in days")).toHaveValue(7);
  });

  it("holds the group switch, with a sentence, while the project works online", async () => {
    routes(makeDraft(), { [WORKSPACE]: workspace("online") });
    renderPage();
    const group = await screen.findByRole("switch", { name: "Groups" });
    await waitFor(() => expect(group).toBeDisabled());
    expect(screen.getByText(/cannot be a group project/)).toBeInTheDocument();
  });

  it("writes the group mode at once, the platform without the portal leaving it free", async () => {
    const { calls } = routes(makeDraft(), { [`PATCH ${BASE}`]: ok({}) });
    renderPage();
    const group = await screen.findByRole("switch", { name: "Groups" });
    await userEvent.click(group);
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]!.body).toEqual({ groupMode: true });
  });

  it("folds the grace, the strategy, the grading, the protected files and the work mode under Advanced options", async () => {
    const { calls } = routes(makeDraft({ graceMinutes: 10 }), {
      [WORKSPACE]: workspace("free"),
      [`PATCH ${BASE}`]: ok({}),
    });
    renderPage();
    const advanced = await screen.findByRole("button", { name: /Advanced options/ });
    // Something differs from the defaults: the count stays in view.
    expect(advanced).toHaveTextContent("1");
    expect(screen.queryByLabelText("Grace")).toBeNull();
    await userEvent.click(advanced);
    expect(screen.getByLabelText("Grace")).toHaveValue(10);
    for (const name of ["Lock", "Mark with a commit", "Automatic", "None"]) {
      expect(screen.getByRole("radio", { name })).toBeEnabled();
    }
    // The scale is linear, no choice (ADR-119 §11).
    expect(screen.queryByRole("radiogroup", { name: "Grade scale" })).toBeNull();
    expect(await screen.findByRole("checkbox", { name: "README.md" })).toBeInTheDocument();
    expect(await screen.findByRole("radiogroup", { name: "Where students work" })).toBeInTheDocument();

    // A grace of 0 is allowed; each is one PATCH.
    fill("Grace", "0");
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]!.body).toEqual({ graceMinutes: 0 });
  });

  it("lists the errors of a refused switch to grading by criteria (ADR-106 §1)", async () => {
    const { calls } = routes(makeDraft(), {
      [WORKSPACE]: workspace("free"),
      [`PATCH ${BASE}`]: fail(409, {
        error: "criteria_invalid",
        message: "criteria.yml is missing or invalid",
        errors: [
          { path: "criteria.yml", code: "missing_file" },
          { path: "criteria/a/max_points", code: "awarded_out_of_range", params: { awarded: 5, max: 4 } },
        ],
      }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Advanced options/ }));
    await userEvent.click(screen.getByRole("radio", { name: "By criteria" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]!.body).toEqual({ gradingMode: "criteria" });
    expect(await screen.findByText("criteria.yml is missing or invalid")).toBeInTheDocument();
    expect(screen.getByText(/the source has no criteria.yml at its root/)).toBeInTheDocument();
    expect(screen.getByText(/5 points lie outside the criterion's range \(4\)/)).toBeInTheDocument();
  });

  it("shows the criteria of a draft graded by criteria, with their kind, and reloads them", async () => {
    const view = {
      snapshot: {
        schemaVersion: 2,
        fileSha: "f1",
        sourceSha: "abcdef123456",
        loadedAt: PAST,
        grading: { context: null, sources: [] },
        sections: [{ id: "rendu", path: ["rendu"], description: null }],
        leaves: [
          { id: "rendu.tests", sectionPath: ["rendu"], description: "Tests pass", maxPoints: 12, kind: "automatic" },
          { id: "rendu.report", sectionPath: ["rendu"], description: "Report", maxPoints: 4, prompt: "p", kind: "llm", milestone: "mid" },
          { id: "rendu.bonus", sectionPath: ["rendu"], description: "Extra", maxPoints: 0, bonusPoints: 1, kind: "teacher" },
        ],
        max: 16,
        bonusMax: 1,
      },
    };
    const { calls } = routes(makeDraft({ gradingMode: "criteria", testsCriterion: "rendu.tests" }), {
      [WORKSPACE]: workspace("free"),
      [`GET ${BASE}/criteria`]: ok(view),
      [`POST ${BASE}/criteria/reload`]: ok(view),
      [`PATCH ${BASE}`]: ok({}),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Advanced options/ }));
    expect(await screen.findByText("Tests pass")).toBeInTheDocument();
    // The identity criterion: none, then one of the snapshot's.
    expect(screen.getByLabelText("Git identity criterion")).toHaveValue("");
    await userEvent.selectOptions(screen.getByLabelText("Git identity criterion"), "rendu.bonus");
    await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "PATCH", url: BASE, body: { identityCriterion: "rendu.bonus" } })]));
    expect(screen.getByText("Read from criteria.yml at abcdef1: 16 points, +1 bonus.")).toBeInTheDocument();
    expect(screen.getByText("AI")).toBeInTheDocument();
    expect(screen.getByText("+1")).toBeInTheDocument();
    expect(screen.getByText("mid")).toBeInTheDocument();
    expect(screen.getByLabelText("Tests criterion")).toHaveValue("rendu.tests");
    expect(screen.getByLabelText("Build command")).toHaveAttribute("placeholder", "make prepare");
    await userEvent.click(screen.getByRole("button", { name: "Reload from source" }));
    await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "PATCH" }), expect.objectContaining({ method: "POST", url: `${BASE}/criteria/reload` })]));
  });

  it("draws none of the schema-2 settings for a schema-3 snapshot (ADR-119 §1)", async () => {
    const view = {
      snapshot: {
        schemaVersion: 3,
        fileSha: "f3",
        sourceSha: "abcdef123456",
        loadedAt: PAST,
        grading: { context: null, sources: [] },
        sections: [{ id: "rendu", path: ["rendu"], description: null }],
        leaves: [{ id: "rendu.tests", sectionPath: ["rendu"], description: "Tests pass", maxPoints: 6, command: ["make", "test"], kind: "automatic" }],
        max: 6,
        bonusMax: 0,
      },
    };
    routes(makeDraft({ gradingMode: "criteria" }), { [WORKSPACE]: workspace("free"), [`GET ${BASE}/criteria`]: ok(view) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Advanced options/ }));
    expect(await screen.findByText("Tests pass")).toBeInTheDocument();
    for (const label of ["Tests criterion", "Git identity criterion", "Build command", "Test command", "Outputs kept"]) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    }
  });

  it("shows the identity criterion's conflict with the tests criterion under its select", async () => {
    const view = {
      snapshot: {
        schemaVersion: 2,
        fileSha: "f",
        sourceSha: "abcdef1234",
        loadedAt: PAST,
        grading: { context: null, sources: [] },
        sections: [{ id: "rendu", path: ["rendu"], description: null }],
        leaves: [{ id: "rendu.tests", sectionPath: ["rendu"], description: "Tests pass", maxPoints: 12, kind: "automatic" }],
        max: 12,
        bonusMax: 0,
      },
    };
    routes(makeDraft({ gradingMode: "criteria", testsCriterion: "rendu.tests" }), {
      [WORKSPACE]: workspace("free"),
      [`GET ${BASE}/criteria`]: ok(view),
      [`PATCH ${BASE}`]: fail(422, { error: "criterion_conflict", message: "conflict", field: "identityCriterion" }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Advanced options/ }));
    await userEvent.selectOptions(await screen.findByLabelText("Git identity criterion"), "rendu.tests");
    expect(await screen.findByText(/The identity criterion cannot be the tests criterion/)).toBeInTheDocument();
    expect(screen.getByLabelText("Git identity criterion")).toHaveAttribute("aria-invalid", "true");
  });

  it("draws every control disabled for an archived draft, and what `editable` does not name", async () => {
    routes(makeDraft({ archivedAt: PAST, editable: ["name"] }));
    renderPage();
    expect(await screen.findByRole("radio", { name: "Now" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Groups" })).toBeDisabled();
  });

  it("shows no provisional date on the rail of a manual draft", async () => {
    routes(makeDraft({ durationMinutes: 7 * 1440 }), {
      [`GET ${BASE}/checkpoints`]: ok([makeCheckpoint(1, { name: "mid", offsetDays: -3 })]),
    });
    renderPage();
    const rail = await screen.findByRole("region", { name: "Lifecycle" });
    expect(await within(rail).findByText("mid")).toBeInTheDocument();
    const steps = within(rail).getAllByRole("listitem").map((li) => li.textContent);
    expect(steps[0]).toMatch(/^Publishedat publication/);
    expect(steps[1]).toMatch(/^midD−3/);
    expect(steps[2]).toMatch(/^Deadline7 days after publication/);
  });
});

// ---------------------------------------------------------------- the Grading tab (ADR-106 §8 as amended 2026-10-13)

/** One criterion's line of a repository's table. */
function criterion(criterionId: string, section: string, max: number, points: number | null, over: Partial<CriteriaTableRow> = {}): CriteriaTableRow {
  return { criterionId, section, description: `About ${criterionId}`, max, points, state: points === null ? "empty" : "validated", locked: false, ...over };
}

/** `rendu` one leaf, `code` two (a section to fold), a penalty. */
function gradingRepo(n: number, label: string, points: [number, number, number, number], over: Partial<ProjectGradingRepo> = {}): ProjectGradingRepo {
  const validated = over.validation?.validated ?? true;
  const state = validated ? "validated" : "proposed";
  return {
    id: `0190d3c4-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`,
    label,
    group: false,
    frozen: true,
    validation: { validated, missing: [], proposed: [] },
    table: [
      criterion("rendu.tests", "rendu", 8, points[0], { state }),
      criterion("code.modules", "code", 2, points[1], { state }),
      criterion("code.memoire", "code", 2, points[2], { state }),
      criterion("rapport.cle", "rapport", -3, points[3], { state }),
    ],
    evidence: null,
    total: validated ? { points: Math.max(0, points[0] + points[1] + points[2] + points[3]), max: 12 } : null,
    // The server's grade (ADR-135): the total's by the linear scale; none until validated.
    grade: validated ? gradeFromPoints(Math.max(0, points[0] + points[1] + points[2] + points[3]), 12, { rounding: "nearest" }) : null,
    adjustment: null,
    pass: null,
    ...over,
  };
}

function gradingView(repos: ProjectGradingRepo[]): ProjectGradingView {
  return { project: { id: makeProject().id, classroomId: CLASSROOM_ID, name: "Labo 2", deadlineAt: PAST, schemaVersion: 3, released: false }, repos };
}

describe("the Grading tab", () => {
  const criteria = (over: Partial<ProjectDetail> = {}) => makeProject({ gradingMode: "criteria", ...over });
  const matrix = async () => within(await screen.findByRole("region", { name: /Criteria by repository/ })).getByRole("table");
  const heads = (table: HTMLElement) => within(table).getAllByRole("columnheader").map((h) => h.textContent);
  const cells = (tr: HTMLElement, n = 4) => within(tr).getAllByRole("cell").slice(0, n).map((c) => c.textContent);

  it("folds the sections by default, unfolds one from its head, and keeps a lone criterion and the penalty apart", async () => {
    routes(criteria(), { [`GET ${BASE}/grading`]: ok(gradingView([gradingRepo(1, "Alice", [8, 2, 1, 0]), gradingRepo(2, "Bob", [4, 1, 0, -3])])) });
    renderPage("en", "grading");
    const table = await matrix();
    // `rendu` holds one criterion: drawn as it, with no button; `code` folded with its maximum; the penalty last.
    expect(heads(table)).toEqual([
      "Student",
      expect.stringMatching(/^rendu\.tests — About rendu\.tests8$/),
      "code4",
      expect.stringMatching(/^rapport\.cle/),
      "Total",
      "Mark",
    ]);
    const code = within(table).getByRole("button", { name: /code/ });
    expect(code).toHaveAttribute("aria-expanded", "false");
    // The folded section's cell is its sum; the total is the payload's.
    expect(cells(within(table).getAllByTestId("matrix-row")[0]!)).toEqual(["8", "3", "0", "11/12"]);
    await userEvent.click(code);
    expect(within(table).getByRole("button", { name: /code/ })).toHaveAttribute("aria-expanded", "true");
    expect(heads(table)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^modules — About code\.modules/), expect.stringMatching(/^memoire/)]),
    );
    expect(cells(within(table).getAllByTestId("matrix-row")[1]!, 5)).toEqual(["4", "1", "0", "-3", "2/12"]);
  });

  it("opens the grading screen on a row's repository, by a click and by Enter", async () => {
    const repos = [gradingRepo(1, "Alice", [8, 2, 1, 0]), gradingRepo(2, "Bob", [4, 1, 0, -3])];
    routes(criteria(), { [`GET ${BASE}/grading`]: ok(gradingView(repos)) });
    const { navigate } = renderPage("en", "grading");
    const rows = within(await matrix()).getAllByTestId("matrix-row");
    await userEvent.click(within(rows[1]!).getByText("Bob"));
    expect(navigate).toHaveBeenLastCalledWith({ view: "projectGrading", id: makeProject().id }, { query: { repo: repos[1]!.id } });
    rows[0]!.focus();
    await userEvent.keyboard("{Enter}");
    expect(navigate).toHaveBeenLastCalledWith({ view: "projectGrading", id: makeProject().id }, { query: { repo: repos[0]!.id } });
    // Unfolding a section is not opening a row.
    navigate.mockClear();
    await userEvent.click(screen.getByRole("button", { name: /code/ }));
    expect(navigate).not.toHaveBeenCalled();
  });

  it("counts the validated repositories only, worst criterion first, the penalty apart", async () => {
    routes(criteria(), {
      [`GET ${BASE}/grading`]: ok(
        gradingView([
          gradingRepo(1, "Alice", [8, 2, 2, 0]),
          gradingRepo(2, "Bob", [4, 2, 2, -3]),
          gradingRepo(3, "Chloé", [0, 0, 0, 0], { validation: { validated: false, missing: [], proposed: ["rendu.tests"] } }),
        ]),
      ),
    });
    renderPage("en", "grading");
    expect(await screen.findByTestId("grading-validated")).toHaveTextContent("Validated repositories: 2 of 3.");
    const bars = within(screen.getByTestId("criteria-bars")).getAllByRole("listitem").map((li) => li.textContent);
    expect(bars).toEqual(["rendu.tests75%", "code100%"]);
    expect(screen.getByTestId("criteria-extras")).toHaveTextContent("rapport.cle · penalty applied in 1 of 2 repositories");
    // Chloé is in the matrix but not validated: her points in italics, no total, no mark.
    const chloe = within(await matrix()).getAllByTestId("matrix-row")[2]!;
    expect(within(chloe).getAllByRole("cell")[0]!.className).toMatch(/italic/);
    expect(within(chloe).getAllByRole("cell").at(-1)!.textContent).toBe("—");
  });

  it("names who is under a bar of the marks, in a card its focus opens, each a way to their grading", async () => {
    const repos = [
      gradingRepo(1, "Alice", [8, 2, 2, 0]), // 12/12: 6.0
      gradingRepo(2, "Dan", [8, 1, 2, 0]), // 11/12: 5.6
      gradingRepo(3, "Bob", [8, 2, 1, 0]), // 11/12: 5.6
      gradingRepo(4, "Eve", [8, 2, 1.5, 0]), // 11.5/12: 5.8
      // Not validated: under no bar.
      gradingRepo(5, "Chloé", [8, 2, 2, 0], { validation: { validated: false, missing: [], proposed: ["rendu.tests"] } }),
    ];
    routes(criteria(), { [`GET ${BASE}/grading`]: ok(gradingView(repos)) });
    const { navigate } = renderPage("en", "grading");
    const bar = await screen.findByRole("button", { name: "5.5–6.0: 3" });
    // An empty bar has no card and takes no focus.
    expect(screen.queryByRole("button", { name: "1.0–1.5: 0" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => bar.focus());
    const card = screen.getByRole("dialog", { name: "5.5–6.0: 3" });
    expect(bar).toHaveAttribute("aria-expanded", "true");
    expect(within(card).getByText("3 repositories")).toBeInTheDocument();
    // The best mark first, then by name; the count above the bar, the rows below it.
    const rows = within(card).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    [
      ["Grade Eve", "5.8"],
      ["Grade Bob", "5.6"],
      ["Grade Dan", "5.6"],
    ].forEach(([name, grade], i) => {
      expect(within(rows[i]!).getByRole("link", { name })).toBeInTheDocument();
      expect(within(rows[i]!).getByText(grade!)).toBeInTheDocument();
    });
    expect(within(card).getByRole("link", { name: "Grade Eve" })).toHaveAttribute("href", expect.stringContaining(`repo=${repos[3]!.id}`));

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bar).toHaveFocus();

    // Enter takes the keyboard into the card, where a row opens its repository's grading.
    act(() => bar.blur());
    act(() => bar.focus());
    await userEvent.keyboard("{Enter}");
    const first = within(screen.getByRole("dialog", { name: "5.5–6.0: 3" })).getByRole("link", { name: "Grade Eve" });
    expect(first).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(navigate).toHaveBeenLastCalledWith({ view: "projectGrading", id: makeProject().id }, { query: { repo: repos[3]!.id } });
  });

  it("says when no repository is validated yet, and names a group project's rows by group", async () => {
    routes(criteria({ groupMode: true }), {
      [`GET ${BASE}/grading`]: ok(
        gradingView([gradingRepo(1, "Binôme A", [8, 2, 2, 0], { group: true, validation: { validated: false, missing: [], proposed: [] } })]),
      ),
    });
    renderPage("en", "grading");
    expect(await screen.findByText("No repository validated yet")).toBeInTheDocument();
    expect(screen.queryByTestId("criteria-bars")).toBeNull();
    expect(heads(await matrix())[0]).toBe("Group");
  });

  describe("the grade adjustment (ADR-135)", () => {
    const adjustUrl = (repo: ProjectGradingRepo) => `${BASE}/repos/${repo.id}/grade-adjustment`;
    const answer = ok({ scores: makeRepo(1).scores, released: null, changedAfterRelease: false });

    it("opens from a row's mark, never the row, names the group's members, previews both kinds, and sends the contract's body", async () => {
      const group = gradingRepo(1, "Binôme A", [8, 2, 1, 0], { group: true }); // 11/12: 5.6
      const rows = [row(1, makeRepo(1, { id: group.id })), row(2, makeRepo(2, { id: group.id }))];
      const { calls } = routes(criteria({ groupMode: true, rows }), {
        [`GET ${BASE}/grading`]: ok(gradingView([group])),
        [`PUT ${adjustUrl(group)}`]: answer,
      });
      const { navigate } = renderPage("en", "grading");
      await userEvent.click(within(await matrix()).getByRole("button", { name: /Adjust the grade of Binôme A/ }));
      expect(navigate).not.toHaveBeenCalled();
      const dialog = screen.getByRole("dialog", { name: "Adjust the grade of Binôme A" });
      expect(within(dialog).getByText("Applies to Martin Benoît, Rochat Chloé.")).toBeInTheDocument();
      const submit = within(dialog).getByRole("button", { name: "Adjust" });
      expect(submit).toBeDisabled();
      expect(within(dialog).queryByRole("button", { name: "Remove the adjustment" })).toBeNull();

      // Relative: the delta, then the justification the contract requires.
      await userEvent.type(within(dialog).getByLabelText("Change"), "0.2");
      expect(within(dialog).getByTestId("grade-adjust-preview")).toHaveTextContent(/5\.6.*5\.8/);
      expect(submit).toBeDisabled();
      await userEvent.type(within(dialog).getByLabelText("Justification"), "Oral defence");
      expect(submit).toBeEnabled();
      // A delta off the tenth is refused before it leaves the browser.
      await userEvent.clear(within(dialog).getByLabelText("Change"));
      await userEvent.type(within(dialog).getByLabelText("Change"), "0.25");
      expect(submit).toBeDisabled();

      // Absolute: the field starts from the base, and pins the grade.
      await userEvent.click(within(dialog).getByRole("radio", { name: "Absolute" }));
      const grade = within(dialog).getByLabelText("Grade");
      expect(grade).toHaveValue(5.6);
      await userEvent.clear(grade);
      await userEvent.type(grade, "4.5");
      expect(within(dialog).getByTestId("grade-adjust-preview")).toHaveTextContent(/5\.6.*4\.5/);
      await userEvent.click(submit);
      await waitFor(() =>
        expect(writes(calls)).toEqual([
          expect.objectContaining({ method: "PUT", url: adjustUrl(group), body: { kind: "absolute", value: 4.5, comment: "Oral defence" } }),
        ]),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(navigate).not.toHaveBeenCalled();
    });

    it("marks an adjusted grade, warns of a moved base, and removes the adjustment", async () => {
      const pinned = gradingRepo(1, "Alice", [8, 2, 1, 0], {
        grade: 4.5,
        adjustment: { kind: "absolute", value: 4.5, comment: "Late, excused", by: "Prof Démo", at: PAST, base: 5.6, moved: { from: 4.1, to: 5.6 } },
      });
      const { calls } = routes(criteria(), {
        [`GET ${BASE}/grading`]: ok(gradingView([pinned])),
        [`DELETE ${adjustUrl(pinned)}`]: answer,
      });
      renderPage("en", "grading");
      const mark = within(await matrix()).getByRole("button", { name: /Adjust the grade of Alice/ });
      expect(mark).toHaveTextContent("4.5");
      expect(within(mark).getByTestId("grade-adjusted")).toHaveTextContent("Base grade moved from 4.1 to 5.6. Late, excused");
      await userEvent.click(mark);
      const dialog = screen.getByRole("dialog", { name: "Adjust the grade of Alice" });
      expect(within(dialog).getByText("Base grade moved from 4.1 to 5.6")).toBeInTheDocument();
      expect(within(dialog).getByRole("radio", { name: "Absolute" })).toBeChecked();
      expect(within(dialog).getByLabelText("Justification")).toHaveValue("Late, excused");
      expect(within(dialog).getByText(/^Adjusted by Prof Démo/)).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove the adjustment" }));
      await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "DELETE", url: adjustUrl(pinned) })]));
    });

    it("words the server's refusal under the fields, the dialog kept open", async () => {
      const alice = gradingRepo(1, "Alice", [8, 2, 1, 0]);
      routes(criteria(), {
        [`GET ${BASE}/grading`]: ok(gradingView([alice])),
        [`PUT ${adjustUrl(alice)}`]: fail(403, { error: "owner_required", message: "Only an owner of this course may do that" }),
      });
      renderPage("en", "grading");
      await userEvent.click(within(await matrix()).getByRole("button", { name: /Adjust the grade of Alice/ }));
      const dialog = screen.getByRole("dialog");
      await userEvent.type(within(dialog).getByLabelText("Change"), "-0.5");
      await userEvent.type(within(dialog).getByLabelText("Justification"), "Copied part");
      await userEvent.click(within(dialog).getByRole("button", { name: "Adjust" }));
      expect(await within(dialog).findByText("The grades are released: only the person who runs the course can change them now.")).toBeInTheDocument();
    });

    it("offers no adjustment on a repository not frozen, nor without a grade", async () => {
      routes(criteria(), {
        [`GET ${BASE}/grading`]: ok(
          gradingView([
            gradingRepo(1, "Alice", [8, 2, 1, 0], { frozen: false }),
            gradingRepo(2, "Bob", [8, 2, 1, 0], { validation: { validated: false, missing: [], proposed: ["rendu.tests"] } }),
          ]),
        ),
      });
      renderPage("en", "grading");
      expect(within(await matrix()).queryByRole("button", { name: /Adjust the grade/ })).toBeNull();
    });
  });

  it("speaks French", async () => {
    routes(criteria(), { [`GET ${BASE}/grading`]: ok(gradingView([gradingRepo(1, "Alice", [8, 2, 2, 0])])) });
    renderPage("fr", "grading");
    expect(await screen.findByTestId("grading-validated")).toHaveTextContent("Dépôts validés : 1 sur 1.");
    const table = within(screen.getByRole("region", { name: /Critères par dépôt/ })).getByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Note" })).toBeInTheDocument();
  });
});

describe("the Grading tab's contestations (ADR-139 §13)", () => {
  const released = (over: Partial<ProjectDetail> = {}) => frozenProject({ gradingMode: "criteria", phase: "released", releasedAt: PAST, ...over });
  const matrix = async () => within(await screen.findByRole("region", { name: /Criteria by repository/ })).getByRole("table");
  const alice = gradingRepo(1, "Alice", [6, 2, 1, 0]);
  const bob = gradingRepo(2, "Bob", [8, 1, 0, -3]);
  const chloe = gradingRepo(3, "Chloé", [8, 2, 2, 0]);
  const contestation = (repo: ProjectGradingRepo, criterionId: string, state: ProjectStaffContestation["state"], n: number): ProjectStaffContestation => ({
    id: `0190d3c4-0000-7000-8000-0000000cc${String(n).padStart(3, "0")}`,
    repoId: repo.id,
    criterionId,
    criterionDescription: `About ${criterionId}`,
    pointsAtFiling: 1,
    maxAtFiling: 2,
    bonusAtFiling: null,
    state,
    reason: "Why",
    filedAt: PAST,
    reply: state === "open" ? null : "Because",
    resolvedAt: state === "open" ? null : PAST,
    counted: true,
    inSnapshot: true,
    proposal: null,
    analysis: { runningSince: null, failure: null },
  });
  const contested: ProjectContestations = {
    applies: true,
    analysis: false,
    closesAt: "2030-01-01T00:00:00.000Z",
    openByRepo: { [alice.id]: 1 },
    contestations: [contestation(alice, "rendu.tests", "open", 1), contestation(bob, "code.memoire", "refused", 2)],
  };
  /** The tab, its reader's role on the course read already — or, `null`, not known (the course list fails). */
  function open(route: string, role: CourseRole | null = "owner") {
    const queryClient = makeQueryClient();
    if (role) queryClient.setQueryData(coursesKey, [makeCourseSummary({ id: "c1", myRole: role })]);
    renderWithProviders(<ProjectPage id={makeProject().id} navigate={vi.fn()} />, { queryClient, route });
  }
  /** The rows' names (the header cell also holds its state and its count for a screen reader). */
  const names = (table: HTMLElement) =>
    within(table)
      .getAllByTestId("matrix-row")
      .map((r) => within(r).getByRole("rowheader").textContent?.match(/^(Alice|Bob|Chloé)/)?.[0]);

  it("marks the contested cells, counts a repository's open ones, and filters on the contested", async () => {
    routes(released(), { [`GET ${BASE}/grading`]: ok(gradingView([alice, bob, chloe])), [`GET ${BASE}/contestations`]: ok(contested) });
    open("/?tab=grading");
    const table = await matrix();
    const [a, b, c] = within(table).getAllByTestId("matrix-row");
    expect(within(a!).getByRole("img", { name: "Contestation awaiting an answer" })).toBeInTheDocument();
    expect(within(a!).getByText("1 open contestation")).toBeInTheDocument();
    // A folded section carries its criteria's mark.
    expect(within(b!).getByRole("img", { name: "Contestation refused" })).toBeInTheDocument();
    expect(within(c!).queryByRole("img", { name: /^Contestation/ })).toBeNull();
    // The window line: the open count, the window, the owner's acts.
    expect(screen.getByText(/^Contestations open until/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Extend/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Close now/ })).toBeInTheDocument();
    // The filter: the contested repositories, open or answered, counted, in the address.
    await userEvent.click(screen.getByRole("radio", { name: "Contested · 2" }));
    expect(names(await matrix())).toEqual(["Alice", "Bob"]);
    expect(window.location.search).toContain("filter=contested");
    await userEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(names(await matrix())).toHaveLength(3);
    // The open count leads to the filter too.
    await userEvent.click(screen.getByRole("button", { name: /1 open contestation/ }));
    expect(names(await matrix())).toEqual(["Alice", "Bob"]);
  });

  it("opens on the contested filter from the bell's address, and says when none is contested", async () => {
    routes(released(), { [`GET ${BASE}/grading`]: ok(gradingView([alice, bob, chloe])), [`GET ${BASE}/contestations`]: ok(contested) });
    open("/?tab=grading&filter=contested");
    expect(names(await matrix())).toEqual(["Alice", "Bob"]);
    cleanup();
    routes(released(), { [`GET ${BASE}/grading`]: ok(gradingView([alice, bob])) });
    open("/?tab=grading&filter=contested");
    expect(await screen.findByText("No contested repository")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Contested" })).toBeChecked();
  });

  it("marks where an assistant prepared an answer, and offers the owner the project's proposals that count (ADR-139 §14)", async () => {
    const offer = (stale = false) => ({
      verdict: "accepted" as const,
      reply: "Because.",
      points: 2,
      rationale: null,
      accepted: null,
      proposedAt: "2026-11-16T09:00:00.000Z",
      stale,
      affected: null,
    });
    const withProposals: ProjectContestations = {
      ...contested,
      openByRepo: { [alice.id]: 1, [bob.id]: 2, [chloe.id]: 1 },
      contestations: [
        { ...contestation(alice, "rendu.tests", "open", 1), proposal: offer() },
        { ...contestation(bob, "code.memoire", "open", 2), proposal: offer() },
        // Left out: a stale one, counted apart, and one on a repository that no longer counts.
        { ...contestation(chloe, "code.style", "open", 3), proposal: offer(true) },
        { ...contestation(bob, "code.nommage", "open", 4), proposal: offer(), counted: false },
      ],
    };
    routes(released(), { [`GET ${BASE}/grading`]: ok(gradingView([alice, bob, chloe])), [`GET ${BASE}/contestations`]: ok(withProposals) });
    open("/?tab=grading");
    const table = await matrix();
    const [a] = within(table).getAllByTestId("matrix-row");
    // The cell's mark and the repository's open count both carry the sign.
    expect(within(a!).getAllByTestId("proposal-mark")).toHaveLength(2);
    expect(within(a!).getAllByText("proposal ready").length).toBe(2);
    // Offered in the contested filter only.
    expect(screen.queryByRole("button", { name: /Confirm the proposals/ })).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Contested · 3" }));
    await userEvent.click(await screen.findByRole("button", { name: "Confirm the proposals (2)" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm the proposals" });
    expect(within(dialog).getByText("The open contestations of this project that carry a proposal.")).toBeVisible();
    expect(within(dialog).getByText("1 out-of-date proposal is left out.")).toBeVisible();
  });

  it("gives an assistant the line without its acts, and no grade adjustment once released", async () => {
    routes(released(), { [`GET ${BASE}/grading`]: ok(gradingView([alice])), [`GET ${BASE}/contestations`]: ok(contested) });
    open("/?tab=grading", "assistant");
    const table = await matrix();
    expect(screen.getByRole("button", { name: /1 open contestation/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Close now/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Extend/ })).toBeNull();
    // The adjustment is held, and says why.
    const held = within(table).getByRole("button", { name: /Adjust the grade of Alice/ });
    expect(held).toBeDisabled();
    expect(held.closest("[data-testid=matrix-mark-held]") ?? held).toBeTruthy();
  });

  it("holds nothing while the reader's role is not known, and offers no owner's act", async () => {
    routes(released(), { [`GET ${BASE}/grading`]: ok(gradingView([alice])), [`GET ${BASE}/contestations`]: ok(contested) });
    open("/?tab=grading", null);
    const table = await matrix();
    expect(within(table).getByRole("button", { name: /Adjust the grade of Alice/ })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Close now/ })).toBeNull();
  });

  it("keeps every repository while the contestations load, never saying none is contested", async () => {
    const { fetchMock } = routes(released(), { [`GET ${BASE}/grading`]: ok(gradingView([alice, bob, chloe])) });
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input, init) => (String(input).endsWith("/contestations") ? new Promise<Response>(() => {}) : answer(input, init)));
    open("/?tab=grading&filter=contested");
    expect(await screen.findByRole("status", { name: /^Loading/ })).toBeInTheDocument();
    expect(screen.queryByText("No contested repository")).toBeNull();
  });

  it("names a failed read of the contestations, the bell's filter showing the whole matrix under it", async () => {
    routes(released(), { [`GET ${BASE}/grading`]: ok(gradingView([alice, bob])), [`GET ${BASE}/contestations`]: fail(500, { message: "boom" }) });
    open("/?tab=grading&filter=contested");
    expect(await screen.findByText("The contestations could not be loaded.")).toBeInTheDocument();
    expect(names(await matrix())).toEqual(["Alice", "Bob"]);
    expect(screen.queryByText("No contested repository")).toBeNull();
  });
});

describe("the contestation window's days (ADR-139 §13)", () => {
  const criteriaRoutes = (project: ProjectDetail) =>
    routes(project, { [`GET ${BASE}/criteria`]: ok({ snapshot: null }), [`PATCH ${BASE}`]: ok({}) });

  it("sets the days beside the grading mode until the release, checked by the contract", async () => {
    const { calls } = criteriaRoutes(makeProject({ gradingMode: "criteria", contestationDays: 7, editable: ["name", "contestationDays"] }));
    renderPage("en", "settings");
    const settings = await screen.findByTestId("project-settings");
    const field = within(settings).getByRole("spinbutton", { name: "Contestations" });
    expect(field).toHaveValue(7);
    expect(within(settings).getByText(/^Days after the scores are first released to contest a criterion/)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: "61" } });
    fireEvent.blur(field);
    expect(within(settings).getByText("From 0 to 60 days.")).toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
    fireEvent.change(field, { target: { value: "0" } });
    fireEvent.blur(field);
    await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "PATCH", body: { contestationDays: 0 } })]));
  });

  it("locks them once the release set the window, and shows none outside criteria mode", async () => {
    criteriaRoutes(frozenProject({ gradingMode: "criteria", phase: "released", releasedAt: PAST, editable: ["name"] }));
    renderPage("en", "settings");
    const settings = await screen.findByTestId("project-settings");
    expect(within(settings).getByRole("spinbutton", { name: "Contestations" })).toBeDisabled();
    expect(within(settings).getByText("Releasing the scores set the window. The Grading tab closes or extends it.")).toBeInTheDocument();
    cleanup();
    routes(makeProject());
    renderPage("en", "settings");
    await screen.findByTestId("project-settings");
    expect(screen.queryByRole("spinbutton", { name: "Contestations" })).toBeNull();
  });

  it("is on a draft's form too", async () => {
    criteriaRoutes(makeDraft({ gradingMode: "criteria" }));
    renderPage();
    const form = await screen.findByTestId("project-draft-form");
    await userEvent.click(within(form).getByRole("button", { name: /Advanced options/ }));
    expect(await screen.findByRole("spinbutton", { name: "Contestations" })).toBeEnabled();
  });
});
