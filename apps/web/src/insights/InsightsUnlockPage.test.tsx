import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { InsightsUnlock, InsightsUnlockRequestView } from "@quiz/contracts";

import { fail, makeQueryClient, mockFetch, ok, renderWithProviders } from "../test/render";
import { InsightsUnlockPage } from "./InsightsUnlockPage";
import { UnlocksSection } from "./UnlocksSection";

/*
 * ADR-151 §6–§8: the page an assistant's link opens names who asks, what it
 * would read and what the owner answers for; Unlock posts the chosen
 * duration and says until when; a link of another account's connection is
 * explained; a staff member who is no teacher of the course gets no button.
 * The Statistics page lists the standing unlocks, Revoke for an owner.
 */

const ROOM = "0190d3c4-0000-7000-8000-0000000000a1";
const COURSE = "0190d3c4-0000-7000-8000-0000000000b1";
const REF = "o.0190d3c4-0000-7000-8000-0000000000c1";
const BASE = `/app/api/classrooms/${ROOM}/insights`;
const REQUEST = `GET ${BASE}/unlock-request?connection=${encodeURIComponent(REF)}`;
const ROUTE = `/classrooms/${ROOM}/grades/insights/unlock?connection=${REF}`;

const view = InsightsUnlockRequestView.parse({
  classroom: { id: ROOM, name: "PRG1-2026" },
  course: { id: COURSE, name: "Programmation 1" },
  connection: { kind: "oauth", name: "Claude Desktop", createdAt: "2026-11-17T10:00:00.000Z" },
});
const unlock = InsightsUnlock.parse({
  id: "0190d3c4-0000-7000-8000-0000000000d1",
  connection: { kind: "oauth", name: "Claude Desktop" },
  level: "handle",
  grantedBy: { userId: "0190d3c4-0000-7000-8000-0000000000e1", givenName: "Ada", familyName: "Lovelace" },
  createdAt: "2026-11-29T10:00:00.000Z",
  expiresAt: "2026-12-06T10:00:00.000Z",
});
/** The classroom and the course list: the caller's role on its course (`useClassroomOwner`). */
const courses = (myRole: "owner" | "assistant") => ({
  [`GET /app/api/classrooms/${ROOM}`]: ok({ id: ROOM, name: "PRG1-2026", course: { id: COURSE, code: "PRG1", name: "Programmation 1" } }),
  "GET /app/api/courses": ok([{ id: COURSE, myRole, classrooms: [] }]),
});

function renderPage(routes: Parameters<typeof mockFetch>[0], route = ROUTE) {
  const fetched = mockFetch(routes);
  renderWithProviders(<InsightsUnlockPage id={ROOM} navigate={vi.fn()} />, { queryClient: makeQueryClient(), route });
  return fetched;
}

describe("InsightsUnlockPage", () => {
  it("names who asks and what it would read, and posts the chosen duration", async () => {
    const { calls } = renderPage({ [REQUEST]: ok(view), [`POST ${BASE}/unlocks`]: ok(unlock), ...courses("owner") });
    expect(await screen.findByText("Claude Desktop")).toBeVisible();
    expect(screen.getByText("The name is the one the assistant gave itself.")).toBeVisible();
    expect(screen.getByText("Asks for PRG1-2026, course Programmation 1.")).toBeVisible();
    expect(
      screen.getByText("Each student's grades and means, and how much they practised (exercises handed in, retakes, practice after the due date, practice sessions), under a code: no name, no address."),
    ).toBeVisible();
    expect(screen.getByText("Unlock only for an AI you run yourself, on your own machine.")).toBeVisible();
    expect(screen.getByText("Quiz cannot check where that assistant sends them.")).toBeVisible();
    // 24 hours preselected; 7 days chosen.
    expect(screen.getByRole("radio", { name: "24 hours" })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: "7 days" }));
    await userEvent.click(await screen.findByRole("button", { name: "Unlock" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ connection: REF, duration: "7d" }));
    expect(await screen.findByText(/^Unlocked until /)).toBeVisible();
    expect(screen.getByText("Ask your assistant again: it now reads the rows under their codes.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Unlock" })).toBeNull();
  });

  it("explains a link that names no connection of this account", async () => {
    renderPage({ [REQUEST]: fail(404, { error: "not_found" }), ...courses("owner") });
    expect(await screen.findByText("No request to show")).toBeVisible();
    expect(screen.getByText("This link names another account's assistant or a disconnected one, or you are not on this course's staff.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open the statistics" })).toHaveAttribute("href", `/classrooms/${ROOM}/grades/insights`);
  });

  it("explains a link without its connection the same way, asking nothing of the server", async () => {
    const { calls } = renderPage(courses("owner"), `/classrooms/${ROOM}/grades/insights/unlock`);
    expect(await screen.findByText("No request to show")).toBeVisible();
    expect(calls.some((c) => c.url.includes("unlock-request"))).toBe(false);
  });

  it("shows a staff member who is no teacher of the course the request, and no Unlock", async () => {
    renderPage({ [REQUEST]: ok(view), ...courses("assistant") });
    expect(await screen.findByText("Only the course's Teacher role can unlock its students' rows.")).toBeVisible();
    expect(screen.getByText("Claude Desktop")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Unlock" })).toBeNull();
  });

  it("words the server's owner_required when the list said owner (Super Powers without a seat)", async () => {
    renderPage({ [REQUEST]: ok(view), [`POST ${BASE}/unlocks`]: fail(403, { error: "owner_required" }), ...courses("owner") });
    await userEvent.click(await screen.findByRole("button", { name: "Unlock" }));
    expect(await screen.findByText("Only the course's Teacher role can unlock its students' rows.")).toBeVisible();
  });
});

describe("UnlocksSection", () => {
  const owner = courses;

  it("lists the standing unlocks, and revokes one for a teacher of the course", async () => {
    let list = [unlock];
    const { calls } = mockFetch({
      [`GET ${BASE}/unlocks`]: () => ok(list),
      [`DELETE ${BASE}/unlocks/${unlock.id}`]: () => {
        list = [];
        return { status: 204 };
      },
      ...owner("owner"),
    });
    renderWithProviders(<UnlocksSection classroomId={ROOM} />, { queryClient: makeQueryClient() });
    expect(await screen.findByText("Claude Desktop")).toBeVisible();
    expect(screen.getByText(/^Unlocked by Ada Lovelace until /)).toBeVisible();
    await userEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    // The list empties, and the section goes with it.
    await waitFor(() => expect(screen.queryByText("Claude Desktop")).toBeNull());
  });

  it("offers no Revoke to a staff member who is no teacher of the course", async () => {
    mockFetch({ [`GET ${BASE}/unlocks`]: ok([unlock]), ...owner("assistant") });
    renderWithProviders(<UnlocksSection classroomId={ROOM} />, { queryClient: makeQueryClient() });
    expect(await screen.findByText("Claude Desktop")).toBeVisible();
    // Once the role is known: the classroom and the course list were read.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Revoke" })).toBeNull());
  });

  it("draws nothing while no assistant is unlocked", async () => {
    const { calls } = mockFetch({ [`GET ${BASE}/unlocks`]: ok([]), ...owner("owner") });
    const { container } = renderWithProviders(<UnlocksSection classroomId={ROOM} />, { queryClient: makeQueryClient() });
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/insights/unlocks"))).toBe(true));
    await waitFor(() => expect(container.querySelector("section")).toBeNull());
    expect(screen.queryByText("Unlocked assistants")).toBeNull();
  });
});
