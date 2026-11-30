import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MakeupCandidate } from "@quiz/contracts";

import { fail, mockFetch, ok, renderWithProviders } from "../test/render";
import { MakeupDialog } from "./MakeupDialog";

/*
 * "Organise a make-up" (ADR-152, F-EVAL-38): the excused ticked by default,
 * each candidate's state on the source, a warning under a ticked state the
 * make-up will not replace, and the POST of the title and the ticked lines.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

const SOURCE = { id: "e1", title: "TE1", classroomId: "r1" };
const CANDIDATES = `GET /app/api/evaluations/${SOURCE.id}/makeup/candidates`;
const MAKEUP = `POST /app/api/evaluations/${SOURCE.id}/makeup`;

const candidate = (over: Partial<MakeupCandidate> & Pick<MakeupCandidate, "enrollmentId" | "state">): MakeupCandidate => ({
  nom: "Rochat",
  prenom: "Lucas",
  email: `${(over.nom ?? "x").toLowerCase()}@heig-vd.ch`,
  claimed: true,
  ...over,
});

const LIST = [
  candidate({ enrollmentId: "00000000-0000-4000-8000-00000000000a", nom: "Blanc", prenom: "Ana", state: "excused" }),
  candidate({ enrollmentId: "00000000-0000-4000-8000-00000000000b", nom: "Favre", prenom: "Bea", state: "absent" }),
  candidate({ enrollmentId: "00000000-0000-4000-8000-00000000000c", nom: "Morel", prenom: "Cyril", state: "score" }),
  candidate({ enrollmentId: "00000000-0000-4000-8000-00000000000d", nom: "Perret", prenom: "Dana", state: "not_taken", claimed: false }),
];

const box = (name: RegExp) => screen.getByRole("checkbox", { name });

describe("the make-up dialog", () => {
  it("ticks the excused only, and shows each student's state on the source", async () => {
    mockFetch({ [CANDIDATES]: ok({ candidates: LIST }) });
    renderWithProviders(<MakeupDialog source={SOURCE} navigate={() => {}} onClose={() => {}} />);
    expect(await screen.findByRole("checkbox", { name: /Ana Blanc/ })).toBeChecked();
    expect(box(/Bea Favre/)).not.toBeChecked();
    expect(box(/Cyril Morel/)).not.toBeChecked();
    expect(box(/Dana Perret/)).not.toBeChecked();
    const dialog = screen.getByRole("dialog");
    for (const word of ["Excused", "Absent", "Points set", "Not handed in"]) {
      expect(within(dialog).getByText(word)).toBeVisible();
    }
    // An unclaimed line is offered too, and says it.
    expect(within(dialog).getByText(/No sign-in to Quiz yet/)).toBeVisible();
    expect(within(dialog).getByText("1 of 4 selected")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("TE1 – make-up");
    expect(within(dialog).getByText(/starts with this exam's questions/)).toBeVisible();
  });

  it("warns under a ticked state the make-up will not replace, never under an excused one", async () => {
    const user = userEvent.setup();
    mockFetch({ [CANDIDATES]: ok({ candidates: LIST }) });
    renderWithProviders(<MakeupDialog source={SOURCE} navigate={() => {}} onClose={() => {}} />);
    await screen.findByRole("checkbox", { name: /Ana Blanc/ });
    expect(screen.queryByText(/stays and counts/)).toBeNull();
    await user.click(box(/Bea Favre/));
    expect(screen.getByText("The absence (a1.0) on “TE1” stays and counts.")).toBeVisible();
    // Read with the box, not only seen under it.
    expect(box(/Bea Favre/)).toHaveAccessibleDescription("The absence (a1.0) on “TE1” stays and counts.");
    expect(box(/Ana Blanc/)).not.toHaveAccessibleDescription();
    await user.click(box(/Cyril Morel/));
    expect(screen.getByText("The points set on “TE1” stay: both grades count.")).toBeVisible();
    await user.click(box(/Dana Perret/));
    expect(screen.getAllByText(/stays and counts|both grades count/)).toHaveLength(2);
  });

  it("posts the title and the ticked lines, then opens the new draft", async () => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    const onClose = vi.fn();
    const { calls } = mockFetch({
      [CANDIDATES]: ok({ candidates: LIST }),
      [MAKEUP]: { status: 201, body: { id: "e9" } },
    });
    renderWithProviders(<MakeupDialog source={SOURCE} navigate={navigate} onClose={onClose} />);
    await screen.findByRole("checkbox", { name: /Ana Blanc/ });
    await user.click(box(/Dana Perret/));
    const title = screen.getByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "TE1-2");
    await user.click(screen.getByRole("button", { name: "Create make-up" }));
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ view: "evaluation", id: "e9" }));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ title: "TE1-2", audience: ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000d"] });
    expect(onClose).toHaveBeenCalled();
  });

  it("cannot create with nobody ticked", async () => {
    const user = userEvent.setup();
    mockFetch({ [CANDIDATES]: ok({ candidates: LIST }) });
    renderWithProviders(<MakeupDialog source={SOURCE} navigate={() => {}} onClose={() => {}} />);
    await user.click(await screen.findByRole("checkbox", { name: /Ana Blanc/ }));
    expect(screen.getByRole("button", { name: "Create make-up" })).toBeDisabled();
  });

  it("says when every student handed the exam in, and when the list fails", async () => {
    mockFetch({ [CANDIDATES]: ok({ candidates: [] }) });
    const { unmount } = renderWithProviders(<MakeupDialog source={SOURCE} navigate={() => {}} onClose={() => {}} />);
    expect(await screen.findByText("Every student handed this exam in.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Create make-up" })).toBeDisabled();
    unmount();
    mockFetch({ [CANDIDATES]: fail(500, { message: "boom" }) });
    renderWithProviders(<MakeupDialog source={SOURCE} navigate={() => {}} onClose={() => {}} />);
    expect(await screen.findByText("The students could not be loaded.")).toBeVisible();
  });
});
