import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { LOCALE_INFO, LOCALES } from "@quiz/domain";

import { SettingsPage } from "./SettingsPage";
import { makeMe } from "./test/fixtures";
import { fail, mockFetch, noContent, ok, renderWithProviders } from "./test/render";

/*
 * The preferences that are stored on the ACCOUNT, so they follow the teacher
 * from one machine to the next: the MCQ scoring default of docs/04 §4.4 is
 * one of them, and it is the first level of the three-level hierarchy.
 */
describe("SettingsPage — multiple-answer scoring", () => {
  const routes = { "PATCH /app/api/me": ok({ mcqPolicy: "discordance" }) };

  it("shows the description of the policy in force, and saves a change", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch(routes);
    renderWithProviders(<SettingsPage me={makeMe({ mcqPolicy: null })} />);

    // No preference means the platform's default, proportional (ADR-153),
    // and the row says what that does.
    const select = screen.getByRole("combobox", { name: /multiple-answer scoring/i });
    expect(select).toHaveValue("symmetric");
    expect(
      screen.getByText(/each correct choice ticked earns a share of the points/i),
    ).toBeInTheDocument();

    await user.selectOptions(select, "discordance");
    await waitFor(() => {
      const patch = calls.find((c) => c.method === "PATCH");
      expect(patch?.body).toMatchObject({ mcqPolicy: "discordance" });
    });
  });

  it("offers the five policies, and `inherit` is not one of them", () => {
    mockFetch(routes);
    renderWithProviders(<SettingsPage me={makeMe({ mcqPolicy: "ripkey" })} />);
    const options = screen
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value)
      .filter((v) => v.includes("_") || ["ripkey", "symmetric", "discordance"].includes(v));
    expect(options).toEqual([
      "all_or_nothing",
      "true_false",
      "discordance",
      "symmetric",
      "ripkey",
    ]);
  });

  /*
   * A student creates no evaluation, so the row would be a setting with
   * nothing to set: the page does not show it at all.
   */
  it("is not on a student's settings page", () => {
    mockFetch(routes);
    renderWithProviders(<SettingsPage me={makeMe({ role: "student" })} />);
    expect(
      screen.queryByRole("combobox", { name: /multiple-answer scoring/i }),
    ).not.toBeInTheDocument();
  });
});

describe("SettingsPage — RPN calculator", () => {
  it("is off by default, and saves the switch on the account", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch({ "PATCH /app/api/me": ok({}) });
    renderWithProviders(<SettingsPage me={makeMe({ rpnCalculator: null })} />);
    const toggle = screen.getByRole("switch", { name: "RPN calculator" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await waitFor(() => {
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ rpnCalculator: true });
    });
  });

  it("shows it on when the account has it", () => {
    mockFetch({});
    renderWithProviders(<SettingsPage me={makeMe({ rpnCalculator: true })} />);
    expect(screen.getByRole("switch", { name: "RPN calculator" })).toBeChecked();
  });
});

/*
 * #449: on a phone the bottom bar's Profile slot leads here, and the sidebar
 * that held Administration and the view switch is gone. Both rows sit at the
 * top of the page, under `lg` only (CSS: jsdom draws them at any width).
 */
describe("SettingsPage — the phone's rows", () => {
  it("leads an admin in the teacher UI to the Administration", async () => {
    const user = userEvent.setup();
    mockFetch({});
    const navigate = vi.fn();
    renderWithProviders(<SettingsPage me={makeMe({ role: "admin" })} navigate={navigate} teacherUi />);
    await user.click(screen.getByRole("button", { name: /Administration/ }));
    expect(navigate).toHaveBeenCalledWith({ view: "admin" });
  });

  it("offers no Administration row to a plain teacher, nor to an admin in the student view", () => {
    mockFetch({});
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} navigate={vi.fn()} teacherUi />);
    expect(screen.queryByRole("button", { name: /Administration/ })).toBeNull();
    cleanup();
    renderWithProviders(<SettingsPage me={makeMe({ role: "admin" })} navigate={vi.fn()} teacherUi={false} />);
    expect(screen.queryByRole("button", { name: /Administration/ })).toBeNull();
  });

  it("carries the student-view switch for whoever has one", async () => {
    const user = userEvent.setup();
    mockFetch({});
    const toggle = vi.fn();
    renderWithProviders(
      <SettingsPage me={makeMe()} navigate={vi.fn()} teacherUi onToggleStudentView={toggle} />,
    );
    await user.click(screen.getByRole("radio", { name: "Student" }));
    expect(toggle).toHaveBeenCalled();
  });

  it("draws neither row for a student", () => {
    mockFetch({});
    renderWithProviders(<SettingsPage me={makeMe({ role: "student" })} navigate={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Administration/ })).toBeNull();
    expect(screen.queryByText("View as")).toBeNull();
  });
});

/*
 * ADR-112: the personal data export, a button that fetches the file and
 * saves it as a blob, on the account's own portal session — never on an
 * impersonation nor a confined session; a refusal is a toast, not a file.
 */
describe("SettingsPage — the data export", () => {
  const button = () => screen.queryByRole("button", { name: /download my data/i });
  const session = { evaluationId: null, projectId: null, superPowersUntil: null, superPowersAvailable: false };

  it("fetches the file for the account's own session and saves it under its date", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch({ "GET /app/api/me/export": ok({ version: 1, generatedAt: "2026-10-15T09:00:00.000Z" }) });
    const createObjectURL = vi.fn(() => "blob:export");
    const revokeObjectURL = vi.fn();
    // jsdom has no object URLs: the two functions are stood in for, then put back.
    const original = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const saved: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
    try {
      renderWithProviders(<SettingsPage me={makeMe({ role: "student" })} />);
      await user.click(button()!);
      await waitFor(() => expect(saved).toEqual(["quiz-data-2026-10-15.json"]));
      expect(calls.some((c) => c.method === "GET" && c.url.endsWith("/app/api/me/export"))).toBe(true);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:export");
    } finally {
      click.mockRestore();
      Object.assign(URL, original);
    }
  });

  it("says so in a toast when the hourly limit refuses it, and saves nothing", async () => {
    const user = userEvent.setup();
    mockFetch({ "GET /app/api/me/export": fail(429, { error: "rate_limited" }) });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click");
    try {
      renderWithProviders(<SettingsPage me={makeMe({ role: "student" })} />);
      await user.click(button()!);
      expect(await screen.findByText(/too many downloads in an hour/i)).toBeInTheDocument();
      expect(click).not.toHaveBeenCalled();
    } finally {
      click.mockRestore();
    }
  });

  it("is absent on an impersonation and on a confined session", () => {
    mockFetch({});
    renderWithProviders(
      <SettingsPage me={makeMe({ role: "student", session: { ...session, kind: "impersonation", readOnly: true } })} />,
    );
    expect(button()).not.toBeInTheDocument();
    cleanup();
    mockFetch({});
    renderWithProviders(<SettingsPage me={makeMe({ role: "student", session: { ...session, kind: "seb", readOnly: false } })} />);
    expect(button()).not.toBeInTheDocument();
  });
});

/*
 * ADR-117 §5: the last row of "Your data" anonymizes a student's own
 * account, behind a typed confirmation (their address), on their own portal
 * session only; the page then leaves for the landing page, which says it. A
 * staff account reads who does it instead; a refusal is worded, never the
 * server's English.
 */
describe("SettingsPage — anonymize my account", () => {
  const button = () => screen.queryByRole("button", { name: /anonymize my account/i });
  const own = { kind: "portal" as const, evaluationId: null, projectId: null, readOnly: false, superPowersUntil: null, superPowersAvailable: false };

  it("asks for the address typed, then anonymizes and lands signed out", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch({ "POST /app/api/me/pseudonymize": noContent() });
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });
    try {
      const me = makeMe({ role: "student", session: own });
      renderWithProviders(<SettingsPage me={me} />);
      await user.click(button()!);
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent(/cannot be undone/i);
      const go = screen.getByRole("button", { name: "Anonymize" });
      expect(go).toBeDisabled();
      await user.type(screen.getByRole("textbox", { name: /to confirm/i }), me.email);
      await user.click(go);
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/?anonymized=1"));
      expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/app/api/me/pseudonymize"))).toBe(true);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });

  it("words a refusal", async () => {
    const user = userEvent.setup();
    mockFetch({ "POST /app/api/me/pseudonymize": fail(409, { error: "open_attempt", message: "server words" }) });
    const me = makeMe({ role: "student", session: own });
    renderWithProviders(<SettingsPage me={me} />);
    await user.click(button()!);
    await user.type(await screen.findByRole("textbox", { name: /to confirm/i }), me.email);
    await user.click(screen.getByRole("button", { name: "Anonymize" }));
    expect(await screen.findByText(/an exam is in progress on this account/i)).toBeInTheDocument();
  });

  it("tells a staff account to ask the administrator, with no action", () => {
    mockFetch({});
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher", session: own })} />);
    expect(button()).not.toBeInTheDocument();
    expect(screen.getByText(/anonymized by the administrator/i)).toBeInTheDocument();
  });

  it("is absent when the session is not known to be the person's own portal one", () => {
    mockFetch({});
    renderWithProviders(<SettingsPage me={makeMe({ role: "student" })} />);
    expect(screen.queryByText("Account anonymization")).not.toBeInTheDocument();
  });
});

/*
 * The language picker lists the registry (ADR-140): every language is
 * offered, named in itself, and the choice goes to the account.
 */
describe("SettingsPage — language", () => {
  it("offers every language, named in itself, and saves the choice on the account", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch({ "PATCH /app/api/me": ok({}) });
    renderWithProviders(<SettingsPage me={makeMe()} />);
    const picker = screen.getByRole("combobox", { name: "Language" });
    for (const code of LOCALES) {
      expect(within(picker).getByRole("option", { name: LOCALE_INFO[code].endonym })).toBeInTheDocument();
    }
    await user.selectOptions(picker, "de");
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ locale: "de" }));
    // Shown once its chunk has loaded, never a mixed frame.
    await waitFor(() => expect(document.documentElement.lang).toBe("de"));
    expect(screen.getByRole("combobox", { name: "Sprache" })).toHaveValue("de");
  });
});
