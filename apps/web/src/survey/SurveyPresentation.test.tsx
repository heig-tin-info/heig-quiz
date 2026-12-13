import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { SurveyDetail, SurveyPresentation as Presented } from "@quiz/contracts";

import { surveyPresentation } from "@quiz/domain";

import type { Route } from "../router";
import { at, DAY, makeClassroomDetail, makeCourseSummary } from "../test/fixtures";
import { fail, makeQueryClient, mockFetch, ok, renderWithProviders, type RouteHandler } from "../test/render";
import { SurveyPage } from "./SurveyPage";
import { SurveyPresentation } from "./SurveyPresentation";

/*
 * The projection of a closed survey (ADR-153 §21, F-SURV-10, F-SURV-25): the
 * server's presentation and nothing else — never the staff's results
 * filtered here —, a screen per question walked from the keyboard, and the
 * count alone under the minimum.
 */

const ID = "0190d3c4-0000-7000-8000-00000000a701";
const PATH = `/app/api/surveys/${ID}`;

const SURVEY: SurveyDetail = {
  id: ID,
  classroomId: "r1",
  title: "Début de semestre",
  state: "closed",
  comments: "picked",
  opensAt: at(-9 * DAY),
  closesAt: at(-DAY),
  createdAt: at(-10 * DAY),
  updatedAt: at(-DAY),
  items: [
    { id: "pace", type: "scale", prompt: "Le rythme des séances", preset: "pace", comment: true, notApplicable: false, required: false },
    { id: "remarks", type: "text", prompt: "Une remarque ?", maxLength: 1000, required: false },
  ],
  participation: { sent: 9, seats: 20 },
};

const PRESENTED: Presented = {
  responses: 9,
  items: [
    {
      itemId: "pace",
      answered: 9,
      tally: { type: "scale", reading: "centered", points: [1, 1, 5, 1, 1].map((count) => ({ count, share: count / 9 })), notApplicable: 0 },
    },
    { itemId: "remarks", answered: 2, tally: null },
  ],
  texts: [{ id: "0190d3c4-0000-7000-8000-000000000011", itemId: "remarks", text: "Merci pour les corrigés.", answer: null, shown: true }],
  synthesis: null,
};

function renderWall(presentation: RouteHandler) {
  const navigate = vi.fn();
  const { calls } = mockFetch({ [`GET ${PATH}`]: ok(SURVEY), [`GET ${PATH}/presentation`]: presentation });
  renderWithProviders(<SurveyPresentation id={ID} navigate={navigate} />);
  return { calls, navigate };
}

describe("the survey's projection", () => {
  it("ends with the class synthesis the server serves, labelled as an AI's from the comments shown, and none when it serves none", async () => {
    renderWall(ok({ ...PRESENTED, synthesis: { text: "Le rythme\nPour la plupart d'entre vous, il convient." } }));
    const last = await screen.findByRole("region", { name: "Class synthesis" });
    expect(within(last).getByText("AI")).toBeInTheDocument();
    expect(within(last).getByText("Written by an AI from the comments shown.")).toBeInTheDocument();
    expect(within(last).getByText(/Pour la plupart d'entre vous, il convient\./)).toBeInTheDocument();
  });

  it("follows a synthesis withdrawn while its screen is shown: the last question becomes current, the same reply moving nothing", async () => {
    let presented: Presented = { ...PRESENTED, synthesis: { text: "Le rythme\nIl convient." } };
    const queryClient = makeQueryClient();
    mockFetch({ [`GET ${PATH}`]: ok(SURVEY), [`GET ${PATH}/presentation`]: () => ok(presented) });
    renderWithProviders(<SurveyPresentation id={ID} navigate={vi.fn()} />, { queryClient });
    const steps = await screen.findByRole("navigation", { name: "Questions" });
    for (let n = 0; n < 3; n += 1) fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(within(steps).getByRole("button", { name: "Class synthesis" })).toHaveAttribute("aria-current", "step");
    // Read again, the same reply: the screen stays where it is.
    await queryClient.refetchQueries({ queryKey: ["survey", ID, "presentation"] });
    expect(within(steps).getByRole("button", { name: "Class synthesis" })).toHaveAttribute("aria-current", "step");
    // Withdrawn meanwhile (a comment it read hidden in another window): its screen goes, the last question is current.
    presented = { ...presented, synthesis: null };
    await queryClient.refetchQueries({ queryKey: ["survey", ID, "presentation"] });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Class synthesis" })).toBeNull());
    expect(within(steps).getByRole("button", { name: "Question 2" })).toHaveAttribute("aria-current", "step");
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(within(steps).getByRole("button", { name: "Question 1" })).toHaveAttribute("aria-current", "step");
  });

  it("has no synthesis screen when the server serves none", async () => {
    renderWall(ok(PRESENTED));
    expect(await screen.findByRole("region", { name: "Question 2" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Class synthesis" })).toBeNull();
  });

  it("shows the count, then a screen per question with the texts the class sees, from the presentation alone", async () => {
    const { calls } = renderWall(ok(PRESENTED));
    expect(await screen.findByRole("heading", { level: 1, name: "Début de semestre" })).toBeInTheDocument();
    expect(screen.getByText("9")).toBeInTheDocument();
    const question = screen.getByRole("region", { name: "Question 1" });
    expect(within(question).getByRole("heading", { name: "Le rythme des séances" })).toBeInTheDocument();
    expect(within(question).getByText("Ideal middle")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Question 2" })).getByText("Merci pour les corrigés.")).toBeInTheDocument();
    // Never the staff's results, never a mark.
    expect(calls.some((c) => c.url.endsWith("/results"))).toBe(false);
    expect(screen.queryByRole("button", { name: "Shown to the class" })).toBeNull();
  });

  it("walks the questions from the keyboard, and leaves for the survey's page", async () => {
    const { navigate } = renderWall(ok(PRESENTED));
    const steps = await screen.findByRole("navigation", { name: "Questions" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(within(steps).getByRole("button", { name: "Question 1" })).toHaveAttribute("aria-current", "step");
    fireEvent.keyDown(window, { key: "PageDown" });
    expect(within(steps).getByRole("button", { name: "Question 2" })).toHaveAttribute("aria-current", "step");
    // Past the last, it stays there.
    fireEvent.keyDown(window, { key: " " });
    expect(within(steps).getByRole("button", { name: "Question 2" })).toHaveAttribute("aria-current", "step");
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(within(steps).getByRole("button", { name: "Question 1" })).toHaveAttribute("aria-current", "step");
    await userEvent.click(screen.getByRole("button", { name: "Back to the survey" }));
    expect(navigate).toHaveBeenCalledWith({ view: "survey", id: ID });
  });

  it("shows the count alone under the minimum, and why", async () => {
    renderWall(ok({ responses: 3, items: [], texts: [] }));
    expect(await screen.findByText("Under 5 responses, only their number is shown.")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Questions" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Question 1" })).toBeNull();
  });

  it("says that results wait for the close", async () => {
    renderWall(fail(409, { error: "wrong_state", message: "wrong state" }));
    expect(await screen.findByText("Results show after the close.")).toBeInTheDocument();
  });

  it("never projects a text hidden since the last visit, not even before it reads afresh", async () => {
    const TEXT = "0190d3c4-0000-7000-8000-000000000011";
    const results = (shown: boolean): Presented => ({ ...PRESENTED, texts: [{ ...PRESENTED.texts[0]!, shown }] });
    let shown = true;
    /** The presentation's replies: the first answered at once, later ones held until released. */
    let calls = 0;
    let release: () => void = () => {};
    mockFetch({
      [`GET ${PATH}`]: ok(SURVEY),
      [`GET ${PATH}/results`]: () => ok(results(shown)),
      [`PUT ${PATH}/texts/${TEXT}`]: (call) => {
        shown = (call.body as { shown: boolean }).shown;
        return ok(results(shown));
      },
      "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
      "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    });
    const answered = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) !== `${PATH}/presentation`) return answered(input, init);
      const body = () => new Response(JSON.stringify(surveyPresentation(results(shown))), { status: 200 });
      calls += 1;
      return calls === 1 ? Promise.resolve(body()) : new Promise<Response>((resolve) => (release = () => resolve(body())));
    });
    /** The page and the wall, one cache, as the router switches them. */
    function Screens() {
      const [route, setRoute] = useState<Route>({ view: "survey", id: ID });
      const navigate = (r: Route) => setRoute(r);
      return route.view === "surveyPresentation" ? <SurveyPresentation id={ID} navigate={navigate} /> : <SurveyPage id={ID} navigate={navigate} />;
    }
    renderWithProviders(<Screens />);
    await userEvent.click(await screen.findByRole("button", { name: "Present" }));
    expect(await screen.findByText("Merci pour les corrigés.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back to the survey" }));
    const chip = within(await screen.findByRole("region", { name: "Answers" })).getByRole("button", { name: "Shown to the class" });
    await userEvent.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute("aria-pressed", "false"));
    await waitFor(() => expect(chip).toBeEnabled());
    expect(chip).toHaveTextContent("Hidden");
    // Every frame from here on is watched for the hidden text.
    let seen = false;
    const watch = new MutationObserver(() => {
      if (document.body.textContent?.includes("Merci pour les corrigés.") && screen.queryByRole("navigation", { name: "Questions" })) seen = true;
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    await userEvent.click(screen.getByRole("button", { name: "Present" }));
    // The wall starts from its skeleton while it reads afresh.
    await waitFor(() => expect(document.querySelector("main[aria-busy]")).not.toBeNull());
    release();
    expect(await screen.findByRole("region", { name: "Question 2" })).toBeInTheDocument();
    watch.disconnect();
    expect(seen).toBe(false);
    expect(screen.queryByText("Merci pour les corrigés.")).toBeNull();
  });
});
