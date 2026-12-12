import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { SurveyDetail, SurveyPatch } from "@quiz/contracts";

import { at, DAY, makeClassroomDetail, makeCourseSummary } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders, type RecordedCall, type Reply } from "../test/render";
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

/**
 * The page on `detail` (DRAFT by default); a PATCH answers the survey it
 * makes (or `patch`), a publish the open survey. A PATCH's answer waits
 * for `release()` when `hold` is set: a write still in flight.
 */
function renderEditor({ detail = DRAFT, patch, hold = false }: { detail?: SurveyDetail; patch?: Reply; hold?: boolean } = {}) {
  const { calls, fetchMock } = mockFetch({
    [`GET ${PATH}`]: ok(detail),
    "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
    "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    [`PATCH ${PATH}`]: patch ?? ((call) => ok({ ...detail, ...(call.body as SurveyPatch) })),
    [`POST ${PATH}/publish`]: ok({ ...detail, state: "open", participation: { sent: 0, seats: 20 } }),
  });
  let release = () => {};
  if (hold) {
    const gate = new Promise<void>((resolve) => (release = resolve));
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init = {}) => {
      if (init.method === "PATCH") await gate;
      return answer(input, init);
    });
  }
  renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
  /** Whether a PATCH left the page, answered or not. */
  const patchSent = () => fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH");
  return { calls, patchSent, release: () => release() };
}

const patches = (calls: RecordedCall[]) => calls.filter((c) => c.method === "PATCH" && c.url === PATH);
const prompts = (call: RecordedCall) => (call.body as SurveyPatch).items?.map((i) => ("prompt" in i ? i.prompt : null));

describe("the survey editor's autosave", () => {
  it("sends a typed edit as one PATCH of the items", async () => {
    const { calls } = renderEditor();
    await userEvent.type(await screen.findByRole("textbox", { name: "Question" }), " des séances");
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(prompts(patches(calls)[0]!)).toEqual(["Le rythme des séances"]);
    expect((patches(calls)[0]!.body as SurveyPatch).comments).toBe("never");
  });

  it("saves the other items while one is incomplete, and says it is not saved", async () => {
    const { calls } = renderEditor();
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
    const { calls } = renderEditor();
    await userEvent.type(await screen.findByRole("textbox", { name: "Question" }), " des séances");
    // Within the autosave's delay: nothing has been sent yet.
    expect(patches(calls)).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(calls.some((c) => c.url === `${PATH}/publish`)).toBe(true));
    const order = calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url}`);
    expect(order).toEqual([`PATCH ${PATH}`, `POST ${PATH}/publish`]);
    expect(prompts(patches(calls)[0]!)).toEqual(["Le rythme des séances"]);
  });

  it("keeps a stored question's version while it is retyped, and removes it once removed", async () => {
    const { calls } = renderEditor();
    const prompt = await screen.findByRole("textbox", { name: "Question" });
    await userEvent.clear(prompt);
    // Another change makes a save: the question being retyped goes as stored, not dropped.
    await userEvent.click(screen.getByRole("radio", { name: "Picked" }));
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(prompts(patches(calls)[0]!)).toEqual(["Le rythme"]);
    expect((patches(calls)[0]!.body as SurveyPatch).comments).toBe("picked");
    // Removed (incomplete: no confirmation), it leaves the next save.
    await userEvent.click(screen.getByRole("button", { name: /^Actions for/ }));
    await userEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Remove" }));
    await waitFor(() => expect(patches(calls)).toHaveLength(2));
    expect((patches(calls)[1]!.body as SurveyPatch).items).toEqual([]);
  });

  it("saves a stored question being retyped at its new place after a move", async () => {
    const second = { id: "t", type: "text" as const, prompt: "Une remarque", maxLength: 2000, required: false };
    const { calls } = renderEditor({ detail: { ...DRAFT, items: [...DRAFT.items, second] } });
    const [first] = await screen.findAllByRole("textbox", { name: "Question" });
    await userEvent.clear(first!);
    await userEvent.click(screen.getAllByRole("button", { name: "Move down" }).at(-2)!);
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(prompts(patches(calls)[0]!)).toEqual(["Une remarque", "Le rythme"]);
  });
});

describe("a move waits for every write before it (the opening freezes them)", () => {
  const nonGet = (calls: RecordedCall[]) => calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url}`);

  it("publishes a renamed survey under its new title", async () => {
    const { calls, patchSent, release } = renderEditor({ hold: true });
    await userEvent.click(await screen.findByRole("button", { name: /^Rename/ }));
    const title = screen.getByRole("textbox", { name: "Title" });
    await userEvent.clear(title);
    await userEvent.type(title, "Mi-parcours");
    // The click blurs the title, which saves it; the move waits for that write.
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    // The PATCH is in flight (its answer held): nothing else has been sent.
    await waitFor(() => expect(patchSent()).toBe(true));
    expect(calls.some((c) => c.url === `${PATH}/publish`)).toBe(false);
    release();
    await waitFor(() => expect(nonGet(calls)).toEqual([`PATCH ${PATH}`, `POST ${PATH}/publish`]));
    expect(patches(calls)[0]!.body).toEqual({ title: "Mi-parcours" });
  });

  it("publishes after a date written just before", async () => {
    const { calls, patchSent, release } = renderEditor({ hold: true });
    await userEvent.click(await screen.findByRole("button", { name: /End of week/ }));
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    // The PATCH is in flight (its answer held): nothing else has been sent.
    await waitFor(() => expect(patchSent()).toBe(true));
    expect(calls.some((c) => c.url === `${PATH}/publish`)).toBe(false);
    release();
    await waitFor(() => expect(nonGet(calls)).toEqual([`PATCH ${PATH}`, `POST ${PATH}/publish`]));
    expect(Object.keys(patches(calls)[0]!.body as object)).toEqual(["closesAt"]);
  });

  it("does not publish when the write it waits for is refused, and says why", async () => {
    const { calls, release } = renderEditor({ patch: fail(422, { error: "closes_past", message: "closes past" }), hold: true });
    await userEvent.click(await screen.findByRole("button", { name: /End of week/ }));
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    release();
    expect(await screen.findByText("The close date must be in the future.")).toBeInTheDocument();
    expect(calls.some((c) => c.url === `${PATH}/publish`)).toBe(false);
  });
});
