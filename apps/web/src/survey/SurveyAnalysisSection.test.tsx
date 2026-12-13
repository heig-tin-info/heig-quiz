import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { SurveyAnalysisView, SurveyDetail, SurveyResults } from "@quiz/contracts";

import { at, DAY, makeClassroomDetail, makeCourseSummary } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders, type RouteHandler } from "../test/render";
import { SurveyPage } from "./SurveyPage";

/*
 * The AI analysis of a closed survey on the staff's page (ADR-153 §22,
 * F-SURV-35 to 38), its own part (the shell's is `SurveyAiTextSection`'s):
 * a reason under five free texts, the launch's refusal past the model's
 * cap, the text written by an AI as plain text, its edit by an explicit
 * Save, and the confirmation that says the edits are lost.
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

  it("says before replacing an edited analysis that the edits are lost", async () => {
    renderPage(ok(view({ analysis: stored(true) })));
    await userEvent.click(within(await section()).getByRole("button", { name: "Analyse again" }));
    expect(within(await screen.findByRole("dialog")).getByText("The model writes a new one, and your edits are lost.")).toBeInTheDocument();
  });

});
