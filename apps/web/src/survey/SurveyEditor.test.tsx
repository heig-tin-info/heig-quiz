import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { SurveyDetail, SurveyPatch } from "@quiz/contracts";

import { at, DAY, makeClassroomDetail, makeCourseSummary } from "../test/fixtures";
import { mockFetch, ok, renderWithProviders, type RecordedCall } from "../test/render";
import { SurveyPage } from "./SurveyPage";

/*
 * The editor's autosave, held by the page (`useSurveyDraft`, ADR-153 §3):
 * a typed edit is one PATCH of the items, an incomplete item is left out of
 * what is saved while the rest is saved, and Publish sends the last
 * keystrokes before it opens the survey, whose items then freeze.
 */

const ID = "0190d3c4-0000-7000-8000-00000000a502";
const PATH = `/app/api/surveys/${ID}`;

const DRAFT: SurveyDetail = {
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
};

/** The page on DRAFT; a PATCH answers the survey it makes, a publish the open survey. */
function renderEditor() {
  const { calls } = mockFetch({
    [`GET ${PATH}`]: ok(DRAFT),
    "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
    "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    [`PATCH ${PATH}`]: (call) => ok({ ...DRAFT, ...(call.body as SurveyPatch) }),
    [`POST ${PATH}/publish`]: ok({ ...DRAFT, state: "open", participation: { sent: 0, seats: 20 } }),
  });
  renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
  return calls;
}

const patches = (calls: RecordedCall[]) => calls.filter((c) => c.method === "PATCH" && c.url === PATH);
const prompts = (call: RecordedCall) => (call.body as SurveyPatch).items?.map((i) => ("prompt" in i ? i.prompt : null));

describe("the survey editor's autosave", () => {
  it("sends a typed edit as one PATCH of the items", async () => {
    const calls = renderEditor();
    await userEvent.type(await screen.findByRole("textbox", { name: "Question" }), " des séances");
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(prompts(patches(calls)[0]!)).toEqual(["Le rythme des séances"]);
    expect((patches(calls)[0]!.body as SurveyPatch).comments).toBe("never");
  });

  it("saves the other items while one is incomplete, and says it is not saved", async () => {
    const calls = renderEditor();
    const first = await screen.findByRole("textbox", { name: "Question" });
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await userEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Choice/ }));
    expect(await screen.findByText("Not saved until the question and its labels are written.")).toBeInTheDocument();
    // Adding an incomplete item changes nothing the server holds: nothing is sent for it.
    await userEvent.type(first, " des séances");
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(prompts(patches(calls)[0]!)).toEqual(["Le rythme des séances"]);
    expect(screen.getAllByText("Not saved").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
  });

  it("flushes the last keystrokes before Publish", async () => {
    const calls = renderEditor();
    await userEvent.type(await screen.findByRole("textbox", { name: "Question" }), " des séances");
    // Within the autosave's delay: nothing has been sent yet.
    expect(patches(calls)).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(calls.some((c) => c.url === `${PATH}/publish`)).toBe(true));
    const order = calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url}`);
    expect(order).toEqual([`PATCH ${PATH}`, `POST ${PATH}/publish`]);
    expect(prompts(patches(calls)[0]!)).toEqual(["Le rythme des séances"]);
  });
});
