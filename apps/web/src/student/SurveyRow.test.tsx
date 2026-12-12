import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { StudentSurveyActivityCard } from "@quiz/contracts";

import { makeMe } from "../test/fixtures";
import { mockFetch, ok, renderWithProviders } from "../test/render";
import { SurveyRow } from "./SurveyRow";

/*
 * A survey's card among the student's Activities (ADR-153 §7, F-SURV-16):
 * per state, where the student's answers stand and nothing else, and one
 * button while it is open — the accent only while something is owed.
 */

const inHours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();
const card = (over: Partial<StudentSurveyActivityCard> = {}): StudentSurveyActivityCard => ({
  kind: "survey",
  id: "sv1",
  classroomId: "r1",
  classroomName: "PRG1-2026",
  courseCode: "PRG1",
  title: "Mid-term feedback",
  state: "open",
  opensAt: inHours(-24),
  closesAt: inHours(48),
  sent: false,
  started: false,
  ...over,
});

function renderRow(c: StudentSurveyActivityCard, me = makeMe({ role: "student" })) {
  mockFetch({ "GET /app/api/me": ok(me) });
  const navigate = vi.fn();
  renderWithProviders(<SurveyRow card={c} now={Date.now()} navigate={navigate} primary />);
  return navigate;
}

const impersonation = makeMe({
  role: "student",
  session: {
    kind: "impersonation",
    evaluationId: null,
    projectId: null,
    readOnly: true,
    superPowersUntil: null,
    superPowersAvailable: false,
  },
});

describe("a survey's card", () => {
  it("asks an open survey's answers, by its close, and opens its page", async () => {
    const navigate = renderRow(card());
    expect(screen.getByText("to answer")).toBeInTheDocument();
    expect(screen.getByText(/left$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(navigate).toHaveBeenCalledWith({ view: "survey", id: "sv1" });
  });

  it("says a draft is waiting, and continues it", () => {
    renderRow(card({ started: true }));
    expect(screen.getByText("in progress")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
  });

  it("says a sent survey may change until its close, never with the accent", () => {
    renderRow(card({ sent: true }));
    expect(screen.getByText("sent")).toBeInTheDocument();
    expect(screen.getByText(/^Changeable until/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change my answers" }).className).not.toMatch(/bg-accent\b/);
  });

  it("announces a scheduled survey with no button", () => {
    renderRow(card({ state: "scheduled", opensAt: inHours(30) }));
    expect(screen.getByText(/^Starts in|^Opens in/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says a closed survey closed, and whether the student sent", () => {
    renderRow(card({ state: "closed", closesAt: inHours(-5) }));
    expect(screen.getByText("not sent")).toBeInTheDocument();
    expect(screen.getByText(/^Closed on/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("tells an impersonation nothing of where the answers stand: no badge, the time left, View (§8)", async () => {
    renderRow(card(), impersonation);
    expect(await screen.findByRole("button", { name: "View" })).toBeInTheDocument();
    expect(screen.queryByText("to answer")).toBeNull();
    expect(screen.getByText(/left$/)).toBeInTheDocument();
  });

  it("says no status to an impersonation on a closed survey either", async () => {
    renderRow(card({ state: "closed", closesAt: inHours(-5) }), impersonation);
    await waitFor(() => expect(screen.queryByText("not sent")).toBeNull());
    expect(screen.getByText(/^Closed on/)).toBeInTheDocument();
  });
});
