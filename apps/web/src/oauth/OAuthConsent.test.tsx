import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MCP_CONSENT_REVISION } from "@quiz/contracts";

import { makeMe } from "../test/fixtures";
import { mockFetch, ok, renderWithProviders } from "../test/render";
import { OAuthConsent } from "./OAuthConsent";

const ID = "0190d3c4-0000-7000-8000-0000000000aa";

/*
 * ADR-023, ADR-139 §14: the consent screen says what an assistant may do,
 * students' contestations included, and an approval names the consent this
 * page showed — the bundle's revision.
 */
describe("OAuthConsent", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says the assistant reads contestations masked and only prepares answers, and sends the revision it showed", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, search: "" });
    const { calls } = mockFetch({
      [`GET /app/api/oauth/requests/${ID}`]: ok({
        id: ID,
        clientName: "Claude",
        clientUri: null,
        redirectHost: "claude.ai",
        loopback: false,
        expiresAt: "2099-01-01T00:00:00.000Z",
      }),
      [`POST /app/api/oauth/requests/${ID}/decision`]: ok({ redirectTo: "https://claude.ai/back" }),
    });
    renderWithProviders(<OAuthConsent id={ID} me={makeMe({ role: "teacher" })} />);
    expect(
      await screen.findByText(
        "Read contested questions and criteria with the students' answers and reasons, names and addresses masked. A student may still be recognisable.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Prepare answers to contestations for the course's Teacher role to confirm")).toBeVisible();
    expect(screen.getByText("Send an answer to a contestation")).toBeVisible();
    // ADR-151: the class figures without names, the rows under a code only once unlocked; no grade beside a name.
    expect(
      screen.getByText(
        "Read your classrooms' statistics without names, and each student's row under a code once the course's Teacher role unlocks the classroom for this assistant",
      ),
    ).toBeVisible();
    expect(screen.getByText("Read students' answers outside contestations, or a grade beside a student's name")).toBeVisible();
    // ADR-153 §25 (amended 2026-12-12): questionnaires prepared and scheduled an hour ahead, never their answers.
    expect(
      screen.getByText(
        "Prepare questionnaires and schedule them for your students at least an hour ahead. Your students are notified when one opens. You are notified of each schedule or change, and can still change or delete it before then.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Read a questionnaire's answers or results")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Allow" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({ approve: true, consentRevision: MCP_CONSENT_REVISION }),
    );
  });
});
