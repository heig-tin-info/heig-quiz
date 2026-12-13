import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { notificationKindsFor, type NotificationKind, type NotificationSettings } from "@quiz/contracts";

import { SettingsPage } from "../SettingsPage";
import { makeMe } from "../test/fixtures";
import { mockFetch, ok, renderWithProviders } from "../test/render";

/*
 * Where each kind of notification goes (ADR-030): the grid of the kinds the
 * account receives (the server's `kinds`, #277), the address e-mails go to,
 * and the Teams link.
 */

const STUDENT = notificationKindsFor({ role: "student", studentSeat: false, staffSeat: false, courseSeat: false, platform: { github: true, surveys: false } });
const TEACHER = notificationKindsFor({ role: "teacher", studentSeat: false, staffSeat: false, courseSeat: false, platform: { github: true, surveys: false } });
const TEACHER_ON_A_ROSTER = notificationKindsFor({ role: "teacher", studentSeat: true, staffSeat: false, courseSeat: false, platform: { github: true, surveys: false } });

const ALL_ON = { bell: true, email: true, teams: true };
const OFF = { available: false, linkedAt: null, teamsName: null, teamsUsername: null };
const UNLINKED = { available: true, linkedAt: null, teamsName: null, teamsUsername: null };
const LINKED = {
  available: true,
  linkedAt: "2026-09-20T08:00:00.000Z",
  teamsName: "Léa Rochat (HEIG-VD)",
  teamsUsername: "lea.rochat@heig-vd.ch",
};

const ONE_ADDRESS: NotificationSettings["email"] = {
  address: "lea@heig.test",
  defaultAddress: "lea@heig.test",
  options: [{ email: "lea@heig.test", institutional: false }],
};
const TWO_ADDRESSES = (choice: string | null): NotificationSettings["email"] => ({
  address: choice ?? "lea.rochat@heig-vd.ch",
  defaultAddress: "lea.rochat@heig-vd.ch",
  options: [
    { email: "lea.rochat@heig-vd.ch", institutional: true },
    { email: "lea@gmail.com", institutional: false },
  ],
});

function settings(
  teams: NotificationSettings["teams"],
  kinds: NotificationKind[] = TEACHER,
  email: NotificationSettings["email"] = ONE_ADDRESS,
): NotificationSettings {
  return {
    matrix: {
      results_released: ALL_ON,
      activity_scheduled: { bell: true, email: false, teams: false },
      activity_available: ALL_ON,
      deadline_approaching: ALL_ON,
      survey_reminder: { bell: true, email: true, teams: false },
      survey_changed_by_assistant: { bell: true, email: true, teams: false },
      results_updated: { bell: true, email: false, teams: false },
      contestation_resolved: ALL_ON,
      contestation_filed: { bell: true, email: false, teams: false },
      project_contestation_resolved: ALL_ON,
      project_contestation_filed: { bell: true, email: false, teams: false },
      pool_shared: { ...ALL_ON, email: false },
      pool_ownership: ALL_ON,
      student_joined: { bell: true, email: false, teams: false },
      roster_conflict: ALL_ON,
      grading_ready: ALL_ON,
      pool_question_added: { bell: true, email: false, teams: false },
      question_reported: { bell: true, email: false, teams: false },
      question_report_resolved: ALL_ON,
      pool_unpublished: ALL_ON,
      system_alert: { bell: true, email: true, teams: false },
      project_scheduled: { bell: true, email: false, teams: false },
      project_published: { bell: true, email: false, teams: false },
      project_deadline_reminder: ALL_ON,
      project_repo_invited: ALL_ON,
      project_grade_final: ALL_ON,
      project_deadline_applied: { bell: true, email: false, teams: false },
      project_provision_failed: ALL_ON,
      github_org_lost: ALL_ON,
      impersonation_ended: { bell: true, email: false, teams: false },
      account_dormant: { bell: false, email: true, teams: false },
    },
    kinds,
    email,
    teams,
  };
}

const GET = "GET /app/api/notifications/settings";

describe("the notification settings", () => {
  it("shows a student the kinds they receive, and no Teams column when Teams is off", async () => {
    mockFetch({ [GET]: ok(settings(OFF, STUDENT)) });
    renderWithProviders(<SettingsPage me={makeMe({ role: "student" })} />);

    const grid = await screen.findByRole("table", { name: "Notifications" });
    expect(within(grid).getAllByRole("rowheader")).toHaveLength(STUDENT.length);
    expect(within(grid).getByText("Results released")).toBeVisible();
    expect(within(grid).getByText("Exercise scheduled")).toBeVisible();
    expect(within(grid).getByText("Activity open")).toBeVisible();
    expect(within(grid).getByText("Deadline approaching")).toBeVisible();
    expect(within(grid).getByText("Results updated")).toBeVisible();
    // A session opened in their name (ADR-034 §6): the app only, switchable there.
    expect(within(grid).getByRole("switch", { name: "Session opened in your name: App" })).toHaveAttribute("aria-checked", "true");
    expect(within(grid).queryByRole("switch", { name: "Session opened in your name: Email" })).toBeNull();
    expect(within(grid).queryByText("Grading to validate")).toBeNull();
    expect(within(grid).queryByRole("columnheader", { name: "Teams" })).toBeNull();
    expect(screen.getByText("Sent to lea@heig.test.")).toBeVisible();
    expect(screen.getByText("Not available on this platform yet.")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Download the Teams app" })).toBeNull();
  });

  it("saves one toggle of the grid", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch({
      [GET]: ok(settings(UNLINKED)),
      "PUT /app/api/notifications/preferences": ok(settings(UNLINKED)),
    });
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} />);

    const grid = await screen.findByRole("table", { name: "Notifications" });
    expect(within(grid).getAllByRole("rowheader")).toHaveLength(TEACHER.length);
    const shared = within(grid).getByRole("switch", { name: "Pool shared with you: Email" });
    expect(shared).toHaveAttribute("aria-checked", "false");
    await user.click(shared);
    await waitFor(() => {
      const put = calls.find((c) => c.method === "PUT");
      expect(put?.body).toEqual({ kind: "pool_shared", channel: "email", enabled: true });
    });
  });

  it("says the one address as text, and offers the account's addresses in a select that saves at once (F-NOTIF-01)", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch({
      [GET]: ok(settings(UNLINKED, TEACHER, TWO_ADDRESSES(null))),
      "PUT /app/api/notifications/email": ok(settings(UNLINKED, TEACHER, TWO_ADDRESSES("lea@gmail.com"))),
    });
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} />);

    const select = await screen.findByRole("combobox", { name: "Email for notifications" });
    expect(select).toHaveValue("lea.rochat@heig-vd.ch");
    expect(screen.getByText("Your institutional address by default.")).toBeVisible();
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "lea.rochat@heig-vd.ch (institutional)",
      "lea@gmail.com",
    ]);
    await user.selectOptions(select, "lea@gmail.com");
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ email: "lea@gmail.com" }));
    await waitFor(() => expect(select).toHaveValue("lea@gmail.com"));
  });

  it("says where e-mails go, not the institutional default, when no address is institutional", async () => {
    const email: NotificationSettings["email"] = {
      address: "lea@gmail.com",
      defaultAddress: "lea@gmail.com",
      options: [
        { email: "lea@gmail.com", institutional: false },
        { email: "lea@old-school.ch", institutional: false },
      ],
    };
    mockFetch({ [GET]: ok(settings(UNLINKED, TEACHER, email)) });
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} />);

    expect(await screen.findByRole("combobox", { name: "Email for notifications" })).toHaveValue("lea@gmail.com");
    expect(screen.getByText("Sent to lea@gmail.com.")).toBeVisible();
    expect(screen.queryByText("Your institutional address by default.")).toBeNull();
  });

  it("goes back to the default when the default address is picked", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch({
      [GET]: ok(settings(UNLINKED, TEACHER, TWO_ADDRESSES("lea@gmail.com"))),
      "PUT /app/api/notifications/email": ok(settings(UNLINKED, TEACHER, TWO_ADDRESSES(null))),
    });
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} />);

    const select = await screen.findByRole("combobox", { name: "Email for notifications" });
    expect(select).toHaveValue("lea@gmail.com");
    await user.selectOptions(select, "lea.rochat@heig-vd.ch");
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ email: null }));
  });

  /*
   * #277: a kind sent to student seats only is a row for a teacher only while
   * the account holds one (on a colleague's roster); otherwise it controls
   * nothing (ADR-030 §f).
   */
  it("lists the survey's reminder only on a platform with surveys (ADR-153 §23)", async () => {
    const withSurveys = notificationKindsFor({ role: "student", studentSeat: true, staffSeat: false, courseSeat: false, platform: { github: true, surveys: true } });
    mockFetch({ [GET]: ok(settings(UNLINKED, withSurveys)) });
    renderWithProviders(<SettingsPage me={makeMe({ role: "student" })} />);

    const grid = await screen.findByRole("table", { name: "Notifications" });
    expect(within(grid).getByText("Activity open")).toBeVisible();
    const reminder = within(grid).getByText("Questionnaire closing").closest('[role="row"]') as HTMLElement;
    expect(within(reminder).getByText("A questionnaire you have not sent closes within 24 hours.")).toBeVisible();
    // Never by Teams (`KIND_CHANNELS`): a dash, no switch.
    expect(within(reminder).getAllByRole("switch")).toHaveLength(2);
  });

  it("shows no bell switch for what an AI assistant scheduled or changed: always sent, the e-mail still a choice (ADR-153 §25)", async () => {
    const withSurveys = notificationKindsFor({ role: "teacher", studentSeat: false, staffSeat: false, courseSeat: true, platform: { github: true, surveys: true } });
    mockFetch({ [GET]: ok(settings(UNLINKED, withSurveys)) });
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} />);
    const grid = await screen.findByRole("table", { name: "Notifications" });
    const row = within(grid).getByText("Questionnaire changed by an AI assistant").closest('[role="row"]') as HTMLElement;
    expect(within(row).getByTestId("locked-survey_changed_by_assistant-bell")).toHaveTextContent("Always sent, cannot be turned off");
    // The e-mail's switch alone; Teams is a dash.
    expect(within(row).getAllByRole("switch")).toHaveLength(1);
    expect(within(row).getByRole("switch", { name: "Questionnaire changed by an AI assistant: Email" })).toBeVisible();
  });

  it("shows a teacher the student kinds only while they hold a student seat", async () => {
    mockFetch({ [GET]: ok(settings(UNLINKED, TEACHER)) });
    const first = renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} />);
    const grid = await screen.findByRole("table", { name: "Notifications" });
    expect(within(grid).queryByText("Results released")).toBeNull();
    expect(within(grid).queryByText("Deadline approaching")).toBeNull();
    expect(within(grid).getByText("Grading to validate")).toBeVisible();
    first.unmount();

    mockFetch({ [GET]: ok(settings(UNLINKED, TEACHER_ON_A_ROSTER)) });
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} />);
    const seated = await screen.findByRole("table", { name: "Notifications" });
    expect(within(seated).getAllByRole("rowheader")).toHaveLength(TEACHER_ON_A_ROSTER.length);
    expect(within(seated).getByText("Results released")).toBeVisible();
  });

  it("offers the Teams app and the steps until Teams is linked, its switches off meanwhile", async () => {
    mockFetch({ [GET]: ok(settings(UNLINKED)) });
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} />);
    const grid = await screen.findByRole("table", { name: "Notifications" });
    const teams = within(grid).getByRole("switch", { name: "Pool shared with you: Teams" });
    expect(teams).toBeDisabled();
    expect(teams).toHaveAttribute("aria-checked", "false");

    const download = screen.getByRole("link", { name: "Download the Teams app" });
    expect(download).toHaveAttribute("href", "/app/api/notifications/teams/app.zip");
    expect(download).toHaveAttribute("download");
    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveTextContent("Download the Teams app");
    expect(steps[1]).toHaveTextContent("Upload a customised app");
    expect(steps[2]).toHaveTextContent("Link to my Quiz account");
  });

  it("names the linked Teams account, and disconnects it", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch({
      [GET]: ok(settings(LINKED)),
      "DELETE /app/api/notifications/teams": ok(settings(UNLINKED)),
    });
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} />);

    const grid = await screen.findByRole("table", { name: "Notifications" });
    expect(within(grid).getByRole("switch", { name: "Pool shared with you: Teams" })).toBeEnabled();
    expect(screen.getByText(/Linked to Léa Rochat \(HEIG-VD\) \(lea\.rochat@heig-vd\.ch\) since/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Download the Teams app" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    expect(await screen.findByRole("link", { name: "Download the Teams app" })).toBeVisible();
  });

  /*
   * #198: ONE place for everything a user is told. The App channel is the
   * bell and the toast; the per-browser "Pop-up alerts" card is gone, and
   * the two kinds it held are rows of the grid, with their own defaults.
   */
  it("lists App, Email and Teams, the roster kinds as rows, and no pop-up alerts card", async () => {
    mockFetch({ [GET]: ok(settings(LINKED)) });
    renderWithProviders(<SettingsPage me={makeMe({ role: "teacher" })} />);
    const grid = await screen.findByRole("table", { name: "Notifications" });
    expect(within(grid).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Notifications",
      "App",
      "Email",
      "Teams",
    ]);
    const joined = (channel: string) =>
      within(grid).getByRole("switch", { name: `Student joined: ${channel}` });
    expect(joined("App")).toHaveAttribute("aria-checked", "true");
    expect(joined("Email")).toHaveAttribute("aria-checked", "false");
    expect(joined("Teams")).toHaveAttribute("aria-checked", "false");
    expect(within(grid).getByRole("switch", { name: "Roster entry to decide: Email" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.queryByText(/pop-up alerts/i)).toBeNull();
    expect(screen.queryByText(/this browser only/i)).toBeNull();
  });

  it("gives an administrator the platform health, by app and e-mail, never Teams (ADR-055 §5)", async () => {
    const ADMIN = notificationKindsFor({ role: "admin", studentSeat: false, staffSeat: false, courseSeat: false, platform: { github: true, surveys: true } });
    mockFetch({ [GET]: ok(settings(LINKED, ADMIN)) });
    renderWithProviders(<SettingsPage me={makeMe({ role: "admin" })} />);
    const grid = await screen.findByRole("table", { name: "Notifications" });
    const health = (channel: string) => within(grid).queryByRole("switch", { name: `Platform health: ${channel}` });
    expect(health("App")).toHaveAttribute("aria-checked", "true");
    expect(health("Email")).toHaveAttribute("aria-checked", "true");
    expect(health("Teams")).toBeNull();
    expect(within(grid).getByText("Not sent there")).toBeInTheDocument();
  });

  it("offers a retry when the settings cannot be read", async () => {
    mockFetch({ [GET]: { status: 500, body: { error: "internal_error" } } });
    renderWithProviders(<SettingsPage me={makeMe({ role: "student" })} />);
    expect(await screen.findByRole("button", { name: /retry/i })).toBeVisible();
  });
});
