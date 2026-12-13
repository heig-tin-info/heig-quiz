import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { SurveyAnalysisView, SurveyDetail, SurveyResults } from "@quiz/contracts";

import { at, DAY, makeClassroomDetail, makeCourseSummary } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders, type RouteHandler } from "../test/render";
import { SurveyPage } from "./SurveyPage";

/*
 * The AI analysis of a closed survey on the staff's page (ADR-153 §22,
 * F-SURV-35 to 38): absent without a model or under the minimum, a reason
 * under five free texts, the launch's refusal past the model's cap, the launch as a secondary
 * act beside Present, running, failed with its reason, the text written by
 * an AI as plain text, its edit by an explicit Save, and a confirmation
 * before an analysis replaces another.
 */

const ID = "0190d3c4-0000-7000-8000-00000000a701";
const PATH = `/app/api/surveys/${ID}`;
const T1 = "0190d3c4-0000-7000-8000-000000000011";

const DETAIL: SurveyDetail = {
  id: ID,
  classroomId: "r1",
  title: "Bilan du semestre",
  state: "closed",
  comments: "picked",
  opensAt: at(-9 * DAY),
  closesAt: at(-DAY),
  createdAt: at(-10 * DAY),
  updatedAt: at(-DAY),
  items: [{ id: "remarks", type: "text", prompt: "Une remarque ?", maxLength: 1000, required: false }],
  participation: { sent: 12, seats: 20 },
};
const RESULTS: SurveyResults = {
  responses: 12,
  items: [{ itemId: "remarks", answered: 6, tally: null }],
  texts: [{ id: T1, itemId: "remarks", text: "Plus d'exercices.", answer: null, shown: false }],
};
const TEXT = "Le rythme\nLa question 1 montre un rythme jugé adapté.\n\nLes exercices\n**Plus** d'exercices demandés, [lien](https://example.org).";
const view = (over: Partial<SurveyAnalysisView> = {}): SurveyAnalysisView => ({
  offer: "available",
  runningSince: null,
  failure: null,
  analysis: null,
  ...over,
});
const stored = (edited = false): SurveyAnalysisView["analysis"] => ({ text: TEXT, model: "claude-sonnet-5-5", generatedAt: at(-1000), edited });

function renderPage(analysis: RouteHandler, routes: Record<string, RouteHandler> = {}) {
  const { calls } = mockFetch({
    [`GET ${PATH}`]: ok(DETAIL),
    [`GET ${PATH}/results`]: ok(RESULTS),
    [`GET ${PATH}/analysis`]: analysis,
    [`GET ${PATH}/synthesis`]: ok({ offer: "llm_off", runningSince: null, failure: null, synthesis: null }),
    "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
    "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    ...routes,
  });
  renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
  return { calls };
}

const section = () => screen.findByRole("region", { name: "AI analysis" });

describe("the AI analysis of a closed survey", () => {
  it("is absent without a model, Present staying the page's one primary", async () => {
    renderPage(ok(view({ offer: "llm_off" })));
    expect(await screen.findByRole("button", { name: "Present" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("survey-analysis")).toBeNull());
    expect(screen.queryByRole("button", { name: "Analyse with AI" })).toBeNull();
  });

  it("says once why it is not offered under five free texts", async () => {
    renderPage(ok(view({ offer: "too_few_texts" })));
    expect(await within(await section()).findByText("The AI analysis needs at least 5 free texts. This survey has fewer.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Analyse with AI" })).toBeNull();
  });

  it("past the model's cap, says so from the launch's refusal", async () => {
    renderPage(ok(view()), { [`POST ${PATH}/analysis`]: fail(422, { error: "analysis_too_large", message: "too large" }) });
    const s = await section();
    await userEvent.click(within(s).getByRole("button", { name: "Analyse with AI" }));
    expect(await within(s).findByText("The free texts are too long for an AI analysis.")).toBeInTheDocument();
  });

  it("is asked for as a secondary act, then waits while it runs", async () => {
    let current = view();
    const { calls } = renderPage(() => ok(current), {
      [`POST ${PATH}/analysis`]: () => {
        current = view({ runningSince: at(0) });
        return ok(current);
      },
    });
    const s = await section();
    expect(within(s).getByText(/An AI sums up the results and the free texts for the teaching team only/)).toBeInTheDocument();
    const run = within(s).getByRole("button", { name: "Analyse with AI" });
    expect(run.className).not.toBe(screen.getByRole("button", { name: "Present" }).className);
    await userEvent.click(run);
    expect(await within(s).findByText("Analysis in progress…")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST" && c.url === `${PATH}/analysis`)).toHaveLength(1);
  });

  it("says why the last one failed, the quota included, and offers to try again", async () => {
    renderPage(ok(view({ failure: "llm_budget" })));
    const s = await section();
    expect(within(s).getByText("The analysis failed: your daily AI share is used up, try again tomorrow.")).toBeInTheDocument();
    expect(within(s).getByRole("button", { name: "Analyse with AI" })).toBeEnabled();
  });

  it("shows the analysis as plain text, labelled as written by an AI", async () => {
    renderPage(ok(view({ analysis: stored() })));
    const s = await section();
    expect(within(s).getByText("AI")).toBeInTheDocument();
    expect(within(s).queryByText("Edited")).toBeNull();
    // Never Markdown: the asterisks and the link stay as typed, no anchor is drawn.
    expect(within(s).getByText(/\*\*Plus\*\* d'exercices demandés, \[lien\]\(https:\/\/example\.org\)\./)).toBeInTheDocument();
    expect(within(s).queryByRole("link")).toBeNull();
  });

  it("is edited in place and saved by an explicit Save", async () => {
    let current = view({ analysis: stored() });
    const { calls } = renderPage(() => ok(current), {
      [`PUT ${PATH}/analysis`]: (call) => {
        current = view({ analysis: { ...stored(true)!, text: (call.body as { text: string }).text } });
        return ok(current);
      },
    });
    const s = await section();
    await userEvent.click(within(s).getByRole("button", { name: "Edit" }));
    const box = within(s).getByRole("textbox", { name: "AI analysis" });
    await userEvent.clear(box);
    await userEvent.type(box, "Ce que j'en retiens.");
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    await userEvent.click(within(s).getByRole("button", { name: "Save" }));
    expect(await within(s).findByText("Ce que j'en retiens.")).toBeInTheDocument();
    expect(within(s).getByText("Edited")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ text: "Ce que j'en retiens." });
  });

  it("asks before an analysis replaces an edited one, and does nothing when declined", async () => {
    const { calls } = renderPage(ok(view({ analysis: stored(true) })), { [`POST ${PATH}/analysis`]: ok(view({ runningSince: at(0) })) });
    const s = await section();
    await userEvent.click(within(s).getByRole("button", { name: "Analyse again" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("The model writes a new one, and your edits are lost.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    await userEvent.click(within(s).getByRole("button", { name: "Analyse again" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Analyse again" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
  });

  it("words a refused launch", async () => {
    renderPage(ok(view()), { [`POST ${PATH}/analysis`]: fail(409, { error: "analysis_running", message: "running" }) });
    const s = await section();
    await userEvent.click(within(s).getByRole("button", { name: "Analyse with AI" }));
    expect(await within(s).findByText("An analysis of this survey is already in progress.")).toBeInTheDocument();
  });
});
