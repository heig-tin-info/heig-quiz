import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { SurveyDetail, SurveyResults, SurveySynthesisView } from "@quiz/contracts";

import { at, DAY, makeClassroomDetail, makeCourseSummary } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders, type RouteHandler } from "../test/render";
import { SurveyPage } from "./SurveyPage";

/*
 * The class synthesis of a closed survey on the staff's page (ADR-153 §22,
 * 2026-12-13, F-SURV-26 to 29): absent without a model, a reason under
 * `never` and under five texts shown, the launch a secondary act beside
 * Present, running, failed, read but not shown, shown by the one switch,
 * withdrawn (the switch held, a new one asked for), the texts shown since
 * it was written, never an edit, and a confirmation before a new one.
 */

const ID = "0190d3c4-0000-7000-8000-00000000a701";
const PATH = `/app/api/surveys/${ID}`;

const DETAIL: SurveyDetail = {
  id: ID,
  classroomId: "r1",
  title: "Bilan du semestre",
  state: "closed",
  comments: "all",
  opensAt: at(-9 * DAY),
  closesAt: at(-DAY),
  createdAt: at(-10 * DAY),
  updatedAt: at(-DAY),
  items: [{ id: "remarks", type: "text", prompt: "Une remarque ?", maxLength: 1000, required: false }],
  participation: { sent: 12, seats: 20 },
};
const RESULTS: SurveyResults = { responses: 12, items: [{ itemId: "remarks", answered: 6, tally: null }], texts: [] };
const TEXT = "Le rythme\nPour la plupart d'entre vous, le rythme est adapté.";
const view = (over: Partial<SurveySynthesisView> = {}): SurveySynthesisView => ({
  offer: "available",
  runningSince: null,
  failure: null,
  synthesis: null,
  ...over,
});
const stored = (over: Partial<NonNullable<SurveySynthesisView["synthesis"]>> = {}): SurveySynthesisView["synthesis"] => ({
  text: TEXT,
  model: "claude-sonnet-5-5",
  generatedAt: at(-1000),
  shown: false,
  withdrawn: false,
  uncovered: 0,
  ...over,
});

function renderPage(synthesis: RouteHandler, routes: Record<string, RouteHandler> = {}) {
  const { calls } = mockFetch({
    [`GET ${PATH}`]: ok(DETAIL),
    [`GET ${PATH}/results`]: ok(RESULTS),
    [`GET ${PATH}/analysis`]: ok({ offer: "llm_off", runningSince: null, failure: null, analysis: null }),
    [`GET ${PATH}/synthesis`]: synthesis,
    "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
    "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    ...routes,
  });
  renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
  return { calls };
}

const section = () => screen.findByRole("region", { name: "Class synthesis" });
const toggle = (s: HTMLElement) => within(s).getByRole("switch", { name: "Show on the presentation" });

describe("the class synthesis of a closed survey", () => {
  it("is absent without a model, Present staying the page's one primary", async () => {
    renderPage(ok(view({ offer: "llm_off" })));
    expect(await screen.findByRole("button", { name: "Present" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("survey-synthesis")).toBeNull());
  });

  it("says why it is not offered: no comment shown under never, too few shown otherwise", async () => {
    renderPage(ok(view({ offer: "comments_never" })));
    expect(await within(await section()).findByText("The class sees no comment, so there is nothing to sum up for it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write with AI" })).toBeNull();
  });

  it("asks for five comments shown under picked or all", async () => {
    renderPage(ok(view({ offer: "too_few_texts" })));
    expect(
      await within(await section()).findByText("The synthesis needs at least 5 comments shown to the class. Show more in the results."),
    ).toBeInTheDocument();
  });

  it("is asked for as a secondary act, then waits while it runs", async () => {
    let current = view();
    const { calls } = renderPage(() => ok(current), {
      [`POST ${PATH}/synthesis`]: () => {
        current = view({ runningSince: at(0) });
        return ok(current);
      },
    });
    const s = await section();
    expect(within(s).getByText(/the results and the comments it sees, naming no one\./)).toBeInTheDocument();
    const run = within(s).getByRole("button", { name: "Write with AI" });
    expect(run.className).not.toBe(screen.getByRole("button", { name: "Present" }).className);
    await userEvent.click(run);
    expect(await within(s).findByText("Synthesis in progress…")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST" && c.url === `${PATH}/synthesis`)).toHaveLength(1);
  });

  it("says why the last one failed", async () => {
    renderPage(ok(view({ failure: "grader_error" })));
    expect(within(await section()).getByText("The synthesis failed: the model did not answer.")).toBeInTheDocument();
  });

  it("is read off the presentation, with no edit, then shown by the one switch", async () => {
    let current = view({ synthesis: stored() });
    const { calls } = renderPage(() => ok(current), {
      [`PUT ${PATH}/synthesis/shown`]: (call) => {
        current = view({ synthesis: stored({ shown: (call.body as { shown: boolean }).shown }) });
        return ok(current);
      },
    });
    const s = await section();
    expect(within(s).getByText("AI")).toBeInTheDocument();
    expect(within(s).getByText(/Pour la plupart d'entre vous/)).toBeInTheDocument();
    expect(within(s).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(toggle(s)).toHaveAttribute("aria-checked", "false");
    await userEvent.click(toggle(s));
    await waitFor(() => expect(toggle(s)).toHaveAttribute("aria-checked", "true"));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ shown: true });
  });

  it("when withdrawn, says why, holds the switch and offers a new one", async () => {
    renderPage(ok(view({ synthesis: stored({ withdrawn: true }) })));
    const s = await section();
    expect(within(s).getByText("Taken off the presentation")).toBeInTheDocument();
    expect(within(s).getByText("A comment it read is now hidden. Write it again to show it.")).toBeInTheDocument();
    expect(toggle(s)).toBeDisabled();
    expect(within(s).getByRole("button", { name: "Write again" })).toBeEnabled();
  });

  it("says how many comments shown since it does not cover", async () => {
    renderPage(ok(view({ synthesis: stored({ shown: true, uncovered: 2 }) })));
    expect(within(await section()).getByText("Comments shown since, not in this synthesis: 2.")).toBeInTheDocument();
  });

  it("asks before a new one replaces it, and does nothing when declined", async () => {
    const { calls } = renderPage(ok(view({ synthesis: stored({ shown: true }) })), { [`POST ${PATH}/synthesis`]: ok(view({ runningSince: at(0) })) });
    const s = await section();
    await userEvent.click(within(s).getByRole("button", { name: "Write again" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("The model writes a new one. It stays off the presentation until you show it.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    await userEvent.click(within(s).getByRole("button", { name: "Write again" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Write again" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
  });

  it("words a refused switch", async () => {
    renderPage(ok(view({ synthesis: stored() })), { [`PUT ${PATH}/synthesis/shown`]: fail(409, { error: "synthesis_withdrawn", message: "withdrawn" }) });
    const s = await section();
    await userEvent.click(toggle(s));
    expect(await within(s).findByText("A comment this synthesis read is now hidden. Write a new one to show it.")).toBeInTheDocument();
  });
});
