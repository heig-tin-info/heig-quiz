import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { SurveyDetail } from "@quiz/contracts";

import { at, DAY, makeClassroomDetail, makeCourseSummary } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders, type RouteHandler } from "../test/render";
import { SurveyPage } from "./SurveyPage";

/*
 * The survey page's one primary action per state (ADR-127 §2, ADR-153):
 * Publish or Schedule on a draft, Publish now as a secondary on a scheduled
 * one, the course owner's Close behind a confirmation on an open one, and
 * nothing on a closed one — and a refusal said in its own words.
 */

const ID = "0190d3c4-0000-7000-8000-00000000a501";
const PATH = `/app/api/surveys/${ID}`;

function survey(over: Partial<SurveyDetail> = {}): SurveyDetail {
  return {
    id: ID,
    classroomId: "r1",
    title: "Retour sur le rythme",
    state: "draft",
    comments: "never",
    opensAt: null,
    closesAt: at(7 * DAY),
    createdAt: at(-DAY),
    updatedAt: at(-DAY),
    items: [{ id: "q", type: "scale", prompt: "Le rythme", preset: "pace", comment: false, notApplicable: false, required: true }],
    participation: null,
    ...over,
  };
}

function renderPage(detail: SurveyDetail, { role = "owner", routes = {} }: { role?: "owner" | "assistant"; routes?: Record<string, RouteHandler> } = {}) {
  const { calls } = mockFetch({
    [`GET ${PATH}`]: ok(detail),
    "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
    "GET /app/api/courses": ok([makeCourseSummary({ myRole: role })]),
    ...routes,
  });
  renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
  return calls;
}

/** The header's buttons, by name. */
const actions = async () => {
  await screen.findByRole("heading", { name: /Retour sur le rythme/ });
  return screen.queryAllByRole("button").map((b) => b.textContent?.trim());
};

describe("the survey page's primary action", () => {
  it("publishes a draft without an opening date", async () => {
    const calls = renderPage(survey(), { routes: { [`POST ${PATH}/publish`]: ok(survey({ state: "open", participation: { sent: 0, seats: 20 } })) } });
    const names = await actions();
    expect(names).toContain("Publish");
    expect(names).not.toContain("Schedule");
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === `${PATH}/publish`)).toBe(true));
  });

  it("schedules a draft whose opening is to come", async () => {
    renderPage(survey({ opensAt: at(DAY) }));
    const names = await actions();
    expect(names).toContain("Schedule");
    expect(names).not.toContain("Publish");
  });

  it("offers Publish now, as a secondary, on a scheduled survey", async () => {
    renderPage(survey({ state: "scheduled", opensAt: at(DAY) }));
    const names = await actions();
    expect(names).toContain("Publish now");
    expect(names).not.toContain("Schedule");
    expect(names).not.toContain("Publish");
  });

  it("says a refusal in its own words", async () => {
    renderPage(survey({ items: [] }), {
      routes: { [`POST ${PATH}/publish`]: fail(422, { error: "no_items", message: "no items" }) },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Add a question first: a survey needs at least one.")).toBeInTheDocument();
  });

  it("closes an open survey after saying that closing is final", async () => {
    const calls = renderPage(survey({ state: "open", opensAt: at(-DAY), participation: { sent: 9, seats: 20 } }), {
      routes: { [`POST ${PATH}/close`]: ok(survey({ state: "closed", participation: { sent: 9, seats: 20 } })) },
    });
    expect(await screen.findByText("9 of 20")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Close survey" }));
    const dialog = await screen.findByRole("dialog", { name: "Close Retour sur le rythme?" });
    expect(within(dialog).getByText(/Closing is final/)).toBeInTheDocument();
    expect(within(dialog).getByText(/cannot be reopened/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close survey" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === `${PATH}/close`)).toBe(true));
  });

  it("leaves the close to the course owner", async () => {
    renderPage(survey({ state: "open", opensAt: at(-DAY), participation: { sent: 9, seats: 20 } }), { role: "assistant" });
    expect(await screen.findByText("Only a teacher of the course can close it before this date.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close survey" })).toBeNull();
  });

  it("shows a closed survey's count and, under the minimum, no action", async () => {
    renderPage(survey({ state: "closed", opensAt: at(-9 * DAY), closesAt: at(-DAY), participation: { sent: 3, seats: 20 } }), {
      routes: { [`GET ${PATH}/results`]: ok({ responses: 3, items: [], texts: [] }) },
    });
    expect(await screen.findByText("3 of 20")).toBeInTheDocument();
    expect(await screen.findByText("Too few responses")).toBeInTheDocument();
    const names = await actions();
    for (const name of ["Publish", "Schedule", "Publish now", "Close survey", "Move the close date", "Present", "Export"]) expect(names).not.toContain(name);
  });

  it("says an edit not stored yet was lost when the survey opened meanwhile (the ticker)", async () => {
    let state: SurveyDetail = survey({ state: "scheduled", opensAt: at(DAY) });
    const patched: unknown[] = [];
    mockFetch({
      [`GET ${PATH}`]: () => ok(state),
      [`PATCH ${PATH}`]: (call) => {
        patched.push(call.body);
        return fail(409, { error: "survey_frozen", message: "frozen" });
      },
      "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
      "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    });
    const { queryClient } = renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
    await userEvent.type(await screen.findByRole("textbox", { name: "Question" }), " des séances");
    // Before the autosave's delay, the ticker opens the survey and the page reads it open.
    state = survey({ state: "open", opensAt: at(-1000), participation: { sent: 0, seats: 20 } });
    await queryClient.invalidateQueries();
    expect(await screen.findByText("The survey opened meanwhile: your last change was not saved.")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(patched).toEqual([]);
  });

  it("says nothing of a loss when the survey opens with every edit stored", async () => {
    let state: SurveyDetail = survey({ state: "scheduled", opensAt: at(DAY) });
    mockFetch({
      [`GET ${PATH}`]: () => ok(state),
      "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
      "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    });
    const { queryClient } = renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
    await screen.findByRole("textbox", { name: "Question" });
    state = survey({ state: "open", opensAt: at(-1000), participation: { sent: 0, seats: 20 } });
    await queryClient.invalidateQueries();
    expect(await screen.findByText("0 of 20")).toBeInTheDocument();
    expect(screen.queryByText(/opened meanwhile/)).toBeNull();
  });

  it("answers a missing survey with its own 404", async () => {
    mockFetch({ [`GET ${PATH}`]: fail(404, { error: "not_found", message: "Not found" }) });
    renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
    expect(await screen.findByText("Survey not found")).toBeInTheDocument();
  });
});
