import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Sparkles } from "lucide-react";
import { describe, expect, it } from "vitest";

import type { SurveyAnalysisView } from "@quiz/contracts";

import { at } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders, type RouteHandler } from "../test/render";
import { Button } from "../ui";
import { SurveyAiTextSection } from "./SurveyAiTextSection";

/*
 * The shell of a closed survey's two AI texts (ADR-153 §22), once for both
 * kinds, through the analysis's words: absent without a model, asked for
 * as a secondary act then waiting while it runs, the last failure with its
 * reason, a confirmation before a text is replaced, and a launch's refusal
 * in words. Each kind's own part is its file's (`SurveyAnalysisSection`,
 * `SurveySynthesisSection`).
 */

const ID = "0190d3c4-0000-7000-8000-00000000a701";
const PATH = `/app/api/surveys/${ID}/analysis`;
const view = (over: Partial<SurveyAnalysisView> = {}): SurveyAnalysisView => ({ offer: "available", runningSince: null, failure: null, analysis: null, ...over });
const stored: SurveyAnalysisView["analysis"] = { text: "Le rythme\nAdapté.", model: "claude-sonnet-5-5", generatedAt: at(-1000), edited: false };

function renderShell(get: RouteHandler, routes: Record<string, RouteHandler> = {}) {
  const { calls } = mockFetch({ [`GET ${PATH}`]: get, ...routes });
  renderWithProviders(
    <>
      <Button>Present</Button>
      <SurveyAiTextSection surveyId={ID} kind="staff" icon={Sparkles} replaceMessage={() => "survey.analysis.replace.body"} card={() => ({})} />
    </>,
  );
  return { calls };
}

const section = () => screen.findByRole("region", { name: "AI analysis" });

describe("the AI texts' shell", () => {
  it("is absent without a model", async () => {
    const { calls } = renderShell(ok(view({ offer: "llm_off" })));
    await waitFor(() => expect(calls).toHaveLength(1));
    await waitFor(() => expect(screen.queryByTestId("survey-ai-staff")).toBeNull());
    expect(screen.queryByRole("button", { name: "Analyse with AI" })).toBeNull();
  });

  it("is asked for as a secondary act, then waits while it runs", async () => {
    let current = view();
    const { calls } = renderShell(() => ok(current), {
      [`POST ${PATH}`]: () => {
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
    expect(within(s).getByRole("button", { name: /Analyse with AI/ })).toBeDisabled();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("says why the last one failed, the quota included, and offers to try again", async () => {
    renderShell(ok(view({ failure: "llm_budget" })));
    const s = await section();
    expect(within(s).getByText("The analysis failed: your daily AI share is used up, try again tomorrow.")).toBeInTheDocument();
    expect(within(s).getByRole("button", { name: "Analyse with AI" })).toBeEnabled();
  });

  it("asks before a text is replaced, and does nothing when declined", async () => {
    const { calls } = renderShell(ok(view({ analysis: stored })), { [`POST ${PATH}`]: ok(view({ runningSince: at(0) })) });
    const s = await section();
    await userEvent.click(within(s).getByRole("button", { name: "Analyse again" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("The model writes a new one from the same results.", { exact: false })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    await userEvent.click(within(s).getByRole("button", { name: "Analyse again" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Analyse again" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
  });

  it("words a refused launch", async () => {
    renderShell(ok(view()), { [`POST ${PATH}`]: fail(409, { error: "analysis_running", message: "running" }) });
    const s = await section();
    await userEvent.click(within(s).getByRole("button", { name: "Analyse with AI" }));
    expect(await within(s).findByText("An analysis of this survey is already in progress.")).toBeInTheDocument();
  });
});
