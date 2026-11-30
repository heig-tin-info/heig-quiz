import { renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EvaluationActivitySummary, ProjectActivitySummary } from "@quiz/contracts";

import { resetShortcuts, useActiveShortcuts } from "../shortcuts";
import { id, liveAt } from "../test/live-fixtures";
import { mockFetch, ok, renderWithProviders } from "../test/render";
import { ActivitiesPage } from "./ActivitiesPage";
import { spanOf } from "./Timeline";

/*
 * The schedule as a gantt (#190, a port of heig-classroom's Timeline): on a
 * wide window, one bar per dated activity around a "now" line; on a phone,
 * the week list instead.
 */

const MIN = 60_000;
const DAYS = 24 * 60 * MIN;
const ROOM = { id: id("classroom", 1), name: "EMB-2026", courseCode: "EMB" };

function activity(n: number, over: Partial<EvaluationActivitySummary> = {}): EvaluationActivitySummary {
  return {
    kind: "evaluation",
    id: id("activity", n),
    title: `Activity ${n}`,
    mode: "exam",
    state: "draft",
    classroom: ROOM,
    takeHome: false,
    clock: "live",
    opensAt: null,
    closesAt: null,
    startedAt: null,
    closedAt: null,
    closedBy: null,
    updatedAt: liveAt(-MIN),
    audienceCount: null,
    ...over,
  };
}

const SERIES = activity(1, {
  title: "Série 4 — deux semaines",
  mode: "exercise",
  takeHome: true,
  state: "running",
  opensAt: liveAt(-9 * DAYS),
  startedAt: liveAt(-9 * DAYS),
  closesAt: liveAt(5 * DAYS),
});
const LOBBY = activity(2, { title: "Quiz 4 — chaînes", state: "lobby" });
const POLL = activity(3, { title: "Which loop?", mode: "poll", state: "running", classroom: null, startedAt: liveAt(-4 * MIN) });
const NEXT = activity(4, { title: "Série 6 — SPI", state: "scheduled", opensAt: liveAt(7 * DAYS), closesAt: liveAt(13 * DAYS) });
const DRAFT = activity(5, { title: "Quiz 1 — undated" });
const DONE = activity(6, { title: "Test 0", state: "released", startedAt: liveAt(-3 * DAYS), closedAt: liveAt(-2 * DAYS) });
const LAB: ProjectActivitySummary = {
  kind: "project",
  id: id("project", 1),
  title: "Labo 2 — pointeurs",
  state: "published",
  phase: "published",
  classroom: ROOM,
  startAt: liveAt(-7 * DAYS),
  deadlineAt: liveAt(7 * DAYS),
  source: { fullName: "heig/lab-source" },
  distribution: { fullName: "heig/lab-squashed" },
  participantCount: 0,
};

describe("spanOf", () => {
  const now = Date.now();
  it("runs an open activity without a closing up to now, and puts an undated one on now", () => {
    expect(spanOf(POLL, now)).toEqual({ s: new Date(POLL.startedAt!).getTime(), d: now });
    expect(spanOf(LOBBY, now)).toEqual({ s: now, d: now });
  });
  it("spans opening to closing, and gives an undated draft no place", () => {
    expect(spanOf(NEXT, now)).toEqual({
      s: new Date(NEXT.opensAt!).getTime(),
      d: new Date(NEXT.closesAt!).getTime(),
    });
    expect(spanOf(DRAFT, now)).toBeNull();
  });
});

describe("the schedule view", () => {
  const original = window.matchMedia;
  // Only the `min-width` queries answer: a phone's `max-width` one would show the cards.
  const wide = (on: boolean) =>
    vi.stubGlobal("matchMedia", (query: string) => ({ ...original(query), matches: on && query.includes("min-width") }));
  beforeEach(() => {
    localStorage.setItem("quiz-activities-view", "schedule");
    localStorage.removeItem("quiz-activities-tab");
  });
  afterEach(() => vi.stubGlobal("matchMedia", original));

  it("draws the gantt on a wide window: every dated activity a bar, the open ones around now", async () => {
    wide(true);
    const user = userEvent.setup();
    const navigate = vi.fn();
    mockFetch({ "GET /app/api/activities": ok([SERIES, LOBBY, POLL, NEXT, DRAFT]) });
    renderWithProviders(<ActivitiesPage navigate={navigate} />);

    // Every lane is a button named by its title, reachable by keyboard; the
    // bar beside it names its state and span, and stays out of the Tab order.
    const lane = await screen.findByRole("button", { name: "Série 4 — deux semaines" });
    const bar = screen.getByRole("button", { name: /^Série 4 — deux semaines, running, / });
    expect(bar).toHaveAttribute("tabindex", "-1");
    expect(lane).not.toHaveAttribute("tabindex");
    // Next week's series is outside the default frame (what is in progress);
    // zooming out brings it in.
    const nextBar = /^Série 6 — SPI, scheduled, /;
    expect(screen.queryByRole("button", { name: nextBar })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Série 6 — SPI" })).toBeInTheDocument(); // its lane
    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByRole("button", { name: nextBar })).toBeInTheDocument();
    expect(screen.getByTestId("timeline-now")).toBeInTheDocument();
    // The draft waits under its own tab, off this one.
    expect(screen.queryByRole("button", { name: "Quiz 1 — undated" })).not.toBeInTheDocument();
    // A classroom row per classroom, the anonymous polls together.
    expect(screen.getByRole("button", { name: /EMB · EMB-2026/, expanded: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /No classroom/, expanded: true })).toBeInTheDocument();

    await user.click(bar);
    expect(navigate).toHaveBeenLastCalledWith({ view: "live", id: SERIES.id });
    navigate.mockClear();
    await user.click(screen.getByRole("button", { name: "Série 6 — SPI" }));
    expect(navigate).toHaveBeenLastCalledWith({ view: "evaluation", id: NEXT.id });
  });

  it("fills a bar by its badge's tone: green open to students, amber awaiting the staff, recessed once over (ADR-104)", async () => {
    wide(true);
    const user = userEvent.setup();
    mockFetch({ "GET /app/api/activities": ok([SERIES, LOBBY, LAB, DONE]) });
    renderWithProviders(<ActivitiesPage navigate={vi.fn()} />);
    const bar = async (name: RegExp) => (await screen.findByRole("button", { name })).className;
    expect(await bar(/^Série 4 — deux semaines, running, /)).toContain("bg-success");
    // A published project is open to the students: green, like a running
    // evaluation, no longer the amber of M3-10.
    expect(await bar(/^Labo 2 — pointeurs, published, /)).toContain("bg-success");
    expect(await bar(/^Quiz 4 — chaînes, lobby, /)).toContain("bg-warning");
    expect(screen.getByText("open to students")).toBeInTheDocument();
    expect(screen.getByText("lobby, paused")).toBeInTheDocument();
    // The badge's outline (released) never reaches the bar: over is over.
    await user.click(screen.getByRole("tab", { name: /Ended/ }));
    const done = await bar(/^Test 0, released, /);
    expect(done).toContain("bg-surface-3");
    expect(done).not.toContain("ring-");
  });

  it("rings a scheduled project in blue like a scheduled evaluation, a draft in preparation dashed (#795)", async () => {
    wide(true);
    const user = userEvent.setup();
    const planned = { ...LAB, id: id("project", 2), title: "Labo 3 — listes", state: "scheduled" as const, phase: "scheduled" as const };
    const preparing = { ...LAB, id: id("project", 3), title: "Labo 4 — arbres", state: "draft" as const, phase: "draft" as const };
    mockFetch({ "GET /app/api/activities": ok([planned, preparing]) });
    renderWithProviders(<ActivitiesPage navigate={vi.fn()} />);
    // A scheduled project is planned: under the current tab (#787); the draft under Drafts.
    const bar = async (name: RegExp) => (await screen.findByRole("button", { name })).className;
    expect(await bar(/^Labo 3 — listes, scheduled, /)).toContain("ring-info");
    await user.click(await screen.findByRole("tab", { name: /Drafts/ }));
    const draft = await bar(/^Labo 4 — arbres, draft, /);
    expect(draft).toContain("border-dashed");
    expect(draft).not.toContain("ring-info");
  });

  it("lends its gestures to the sidebar's strip, not a sentence above the track", async () => {
    wide(true);
    mockFetch({ "GET /app/api/activities": ok([SERIES]) });
    renderWithProviders(<ActivitiesPage navigate={vi.fn()} />);
    await screen.findByRole("button", { name: "Série 4 — deux semaines" });
    const strip = renderHook(() => useActiveShortcuts());
    expect(strip.result.current).toEqual([
      { keys: "Wheel", alternatives: ["Drag"], label: "Pan" },
      { keys: "Ctrl+Wheel", label: "Zoom" },
    ]);
    expect(screen.queryByText(/to pan/)).not.toBeInTheDocument();
    resetShortcuts();
  });

  it("falls back to the week list on a phone", async () => {
    wide(false);
    mockFetch({ "GET /app/api/activities": ok([SERIES, NEXT]) });
    renderWithProviders(<ActivitiesPage navigate={vi.fn()} />);
    expect(await screen.findByText(/This week/)).toBeInTheDocument();
    expect(screen.queryByTestId("timeline-now")).not.toBeInTheDocument();
  });
});
