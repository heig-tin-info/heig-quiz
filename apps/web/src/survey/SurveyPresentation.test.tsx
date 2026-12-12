import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { SurveyDetail, SurveyResults } from "@quiz/contracts";

import { at, DAY } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders, type RouteHandler } from "../test/render";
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

const PRESENTED: SurveyResults = {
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
};

function renderWall(presentation: RouteHandler) {
  const navigate = vi.fn();
  const { calls } = mockFetch({ [`GET ${PATH}`]: ok(SURVEY), [`GET ${PATH}/presentation`]: presentation });
  renderWithProviders(<SurveyPresentation id={ID} navigate={navigate} />);
  return { calls, navigate };
}

describe("the survey's projection", () => {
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
    expect(await screen.findByText(/Under 5 responses, only their number is shown/)).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Questions" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Question 1" })).toBeNull();
  });

  it("says that results wait for the close", async () => {
    renderWall(fail(409, { error: "wrong_state", message: "wrong state" }));
    expect(await screen.findByText("The results exist once the survey is closed.")).toBeInTheDocument();
  });
});
