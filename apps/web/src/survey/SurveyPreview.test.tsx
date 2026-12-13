import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { SurveyDetail } from "@quiz/contracts";

import { at, DAY } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders } from "../test/render";
import { SurveyPreview } from "./SurveyPreview";

/*
 * The staff's preview of a survey (ADR-153 §8, amended 2026-12-13): the
 * student's open face, drawn from the staff's own detail whatever the
 * state, under the preview's banner. The face itself is the student page's
 * (`StudentSurveyPage.test.tsx` covers it); here, what the preview adds:
 * a draft shown, its choices kept in the tab, no write of any kind, Send
 * held, the way back, and a draft without a close date.
 */

const ID = "0190d3c4-0000-7000-8000-00000000c701";
const PATH = `/app/api/surveys/${ID}`;

function draft(over: Partial<SurveyDetail> = {}): SurveyDetail {
  return {
    id: ID,
    classroomId: "r1",
    title: "Retour sur le rythme",
    state: "draft",
    comments: "never",
    opensAt: null,
    closesAt: null,
    createdAt: at(-DAY),
    updatedAt: at(-DAY),
    items: [
      { id: "i", type: "intro", markdown: "# Le cours\n\nUn texte *en italique*." },
      { id: "q", type: "scale", prompt: "Le rythme", preset: "pace", comment: false, notApplicable: false, required: true },
    ],
    participation: null,
    ...over,
  };
}

function renderPreview(reply: ReturnType<typeof ok>) {
  const { calls } = mockFetch({ [`GET ${PATH}`]: reply });
  const navigate = vi.fn();
  renderWithProviders(<SurveyPreview id={ID} navigate={navigate} />);
  return { calls, navigate };
}

describe("the staff's preview of a survey", () => {
  it("shows a draft as its students will answer it, keeps the choices in the tab and writes nothing", async () => {
    const { calls } = renderPreview(ok(draft()));
    expect(await screen.findByRole("heading", { level: 1, name: "Retour sur le rythme" })).toBeInTheDocument();
    // The intro through the students' renderer, never its source.
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Le cours" })).toBeInTheDocument());
    expect(document.querySelector(".md-body em")).toHaveTextContent("en italique");
    // No close date yet: the notice says the same, without one.
    expect(screen.getByText(/^You can change your answers until the close\. After that/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "About right" }));
    expect(screen.getByRole("radio", { name: "About right" })).toBeChecked();
    expect(screen.getByText("Answered: 1 of 1")).toBeInTheDocument();
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    await userEvent.hover(send.parentElement ?? send);
    expect((await screen.findAllByText("A preview sends nothing.")).length).toBeGreaterThan(0);

    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${PATH}`]);
  });

  it("states the preview above everything, with the way back to the survey's page", async () => {
    const { navigate } = renderPreview(ok(draft({ state: "scheduled", opensAt: at(DAY), closesAt: at(8 * DAY) })));
    const banner = screen.getByRole("region", { name: "Preview: answers are not saved" });
    await screen.findByRole("radio", { name: "About right" });
    // A scheduled survey's close date, in the student's sentence; no time left.
    expect(screen.getByText(/^You can change your answers until the close, on /)).toBeInTheDocument();
    expect(screen.queryByText(/left$/)).toBeNull();
    await userEvent.click(within(banner).getByRole("button", { name: "Back to the survey" }));
    expect(navigate).toHaveBeenCalledWith({ view: "survey", id: ID });
  });

  it("answers a missing survey with the staff page's 404", async () => {
    renderPreview(fail(404, { error: "not_found", message: "Not found" }));
    expect(await screen.findByText("Survey not found")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
