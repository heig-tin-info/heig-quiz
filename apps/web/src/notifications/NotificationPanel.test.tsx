import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Notification } from "@quiz/contracts";

import { UserMenu } from "../Header";
import { makeMe } from "../test/fixtures";
import { mockFetch, ok, renderWithProviders } from "../test/render";
import { isoDateTime } from "../ui";
import { NOTIFICATION_LIMIT } from "./NotificationPanel";

/*
 * The inbox, in the account menu: a count on the avatar, an item that opens
 * a list of sentences, and a click that takes the reader to the pool the
 * sentence is about and marks it read on the way.
 */

const LIST = `/app/api/notifications?limit=${NOTIFICATION_LIMIT}`;

const SHARED: Notification = {
  id: "n1",
  payload: {
    kind: "pool_shared",
    poolId: "p3",
    poolName: "Électronique analogique",
    role: "contributor",
    byName: "Ada Lovelace",
  },
  createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  readAt: null,
};

const INHERITED: Notification = {
  id: "n2",
  payload: {
    kind: "pool_ownership",
    poolId: "p2",
    poolName: "Systèmes embarqués",
    fromName: "Grace Hopper",
  },
  createdAt: new Date(Date.now() - 9 * 86_400_000).toISOString(),
  readAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
};

const renderMenu = (navigate = vi.fn()) =>
  renderWithProviders(
    <UserMenu me={makeMe()} onOpenSettings={vi.fn()} notifications={{ navigate }} />,
  );

/** Opens the account menu, then its "Notifications" item; returns the trigger. */
const openInbox = async (triggerName: string | RegExp = /User menu/) => {
  const trigger = await screen.findByRole("button", { name: triggerName });
  await userEvent.click(trigger);
  await userEvent.click(
    within(screen.getByRole("menu")).getByRole("menuitem", { name: /Notifications/ }),
  );
  return trigger;
};

describe("the inbox in the account menu", () => {
  it("counts the unread ones and writes each kind as a sentence", async () => {
    mockFetch({ [`GET ${LIST}`]: ok({ items: [SHARED, INHERITED], unread: 1 }) });
    renderMenu();

    await openInbox("User menu (1 unread notifications)");
    const panel = screen.getByRole("dialog", { name: "Notifications" });
    expect(
      within(panel).getByText(
        /Ada Lovelace shared the pool “Électronique analogique” with you as contributor\./,
      ),
    ).toBeVisible();
    expect(
      within(panel).getByText(
        /You now own “Systèmes embarqués”, handed over by Grace Hopper\./,
      ),
    ).toBeVisible();
  });

  it("tells a student without a linked GitHub account to link it, and the others as before", async () => {
    const PROJECT = "11111111-1111-4111-8111-111111111111";
    const row = (id: string, extra: object): Notification => ({
      id,
      payload: { kind: "project_published", projectId: PROJECT, projectTitle: "Lab 1", ...extra },
      createdAt: new Date(Date.now() - 3_600_000).toISOString(),
      readAt: null,
    });
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [row("u1", { githubLinked: false }), row("l1", {})], unread: 2 }),
    });
    renderMenu();

    await openInbox("User menu (2 unread notifications)");
    const panel = screen.getByRole("dialog", { name: "Notifications" });
    expect(
      within(panel).getByText(/Link your GitHub account, then accept it to get your repository\./),
    ).toBeVisible();
    expect(
      within(panel).getByText("The project “Lab 1” is published. Accept it to get your repository."),
    ).toBeVisible();
  });

  it("puts the count on the avatar, capped at 9+, and on the menu item", async () => {
    mockFetch({ [`GET ${LIST}`]: ok({ items: [SHARED], unread: 23 }) });
    renderMenu();
    const trigger = await screen.findByRole("button", {
      name: "User menu (23 unread notifications)",
    });
    expect(within(trigger).getByText("9+")).toBeVisible();
    await userEvent.click(trigger);
    expect(within(screen.getByRole("menu")).getByText("23 unread")).toBeVisible();
  });

  it("opens the pool of the one that was picked, and marks it read", async () => {
    const { calls } = mockFetch({
      [`GET ${LIST}`]: ok({ items: [SHARED], unread: 1 }),
      "POST /app/api/notifications/n1/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);

    await openInbox();
    await userEvent.click(screen.getByText(/Ada Lovelace shared the pool/));

    expect(navigate).toHaveBeenCalledWith({ view: "pool", id: "p3" });
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/n1/read"))).toBe(true);
    // The panel is gone: the reader is on the pool now.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("announces released results and opens the feedback of that attempt", async () => {
    const RELEASED: Notification = {
      id: "n3",
      payload: {
        kind: "results_released",
        evaluationId: "e1",
        evaluationTitle: "Test 0 — bases du C",
        attemptId: "a7",
      },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      readAt: null,
    };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [RELEASED], unread: 1 }),
      "POST /app/api/notifications/n3/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    await userEvent.click(
      screen.getByText(/The results of “Test 0 — bases du C” are available\./),
    );
    expect(navigate).toHaveBeenCalledWith({ view: "feedback", attemptId: "a7" });
  });

  it("announces grading to validate and opens the grading panel of that evaluation", async () => {
    const READY: Notification = {
      id: "n4",
      payload: {
        kind: "grading_ready",
        evaluationId: "e2",
        evaluationTitle: "Test 1 — pointeurs",
        count: 7,
      },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      readAt: null,
    };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [READY], unread: 1 }),
      "POST /app/api/notifications/n4/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    await userEvent.click(
      screen.getByText(/Grading of “Test 1 — pointeurs” is finished: 7 proposals to validate\./),
    );
    expect(navigate).toHaveBeenCalledWith({ view: "grading", evaluationId: "e2" });
  });

  // ADR-139 §10: the e-mail's link, `?filter=contested`, in the bell too.
  it("announces contestations and opens the grading panel on its contested filter", async () => {
    const FILED: Notification = {
      id: "n4c",
      payload: { kind: "contestation_filed", evaluationId: "e2", evaluationTitle: "Test 1 — pointeurs", count: 2 },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      readAt: null,
    };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [FILED], unread: 1 }),
      "POST /app/api/notifications/n4c/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    await userEvent.click(screen.getByText(/2 contestations on “Test 1 — pointeurs”\./));
    expect(navigate).toHaveBeenCalledWith({ view: "grading", evaluationId: "e2", filter: "contested" });
  });

  it("counts the questions published in a shared pool, and opens that pool", async () => {
    const one: Notification = {
      id: "n5",
      payload: { kind: "pool_question_added", poolId: "p1", poolName: "Programmation C", count: 1 },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      readAt: null,
    };
    const many: Notification = {
      id: "n6",
      payload: { kind: "pool_question_added", poolId: "p4", poolName: "Réseaux", count: 50 },
      createdAt: new Date(Date.now() - 120_000).toISOString(),
      readAt: null,
    };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [one, many], unread: 2 }),
      "POST /app/api/notifications/n6/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    expect(screen.getByText(/A question published in “Programmation C”\./)).toBeVisible();
    await userEvent.click(screen.getByText(/50 questions published in “Réseaux”\./));
    expect(navigate).toHaveBeenCalledWith({ view: "pool", id: "p4" });
  });

  it("announces the reports on a question and their resolution, and opens the question", async () => {
    const Q = "00000000-0000-4000-8000-000000000001";
    const base = { poolId: "p1", poolName: "Programmation C", questionId: Q, questionName: "ptr-null-check" };
    const reported: Notification = {
      id: "n20",
      payload: { kind: "question_reported", ...base, count: 3 },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      readAt: null,
    };
    const resolved: Notification = {
      id: "n21",
      payload: { kind: "question_report_resolved", ...base },
      createdAt: new Date(Date.now() - 120_000).toISOString(),
      readAt: null,
    };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [reported, resolved], unread: 2 }),
      "POST /app/api/notifications/n20/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    expect(screen.getByText(/Your report on “ptr-null-check” was resolved\./)).toBeVisible();
    await userEvent.click(screen.getByText(/3 reports on “ptr-null-check”\./));
    expect(navigate).toHaveBeenCalledWith({ view: "question", id: Q });
  });

  it("announces a public pool that left the catalogue, in the words of a subscriber and of a course owner, and opens the pools", async () => {
    const withdrawn: Notification = {
      id: "n30",
      payload: { kind: "pool_unpublished", state: "unpublished", poolName: "Fluides", courseName: null },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      readAt: null,
    };
    const course: Notification = {
      id: "n31",
      payload: { kind: "pool_unpublished", state: "course", poolName: "Optique", courseName: "PHY1" },
      createdAt: new Date(Date.now() - 120_000).toISOString(),
      readAt: null,
    };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [withdrawn, course], unread: 2 }),
      "POST /app/api/notifications/n30/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    expect(screen.getByText(/“Optique” left the catalogue: your course “PHY1” no longer draws from it\./)).toBeVisible();
    await userEvent.click(screen.getByText(/“Fluides” left the catalogue: your subscription ended\./));
    expect(navigate).toHaveBeenCalledWith({ view: "pools" });
  });

  it("announces a student's exercises: scheduled opens the home, open opens the attempt", async () => {
    const scheduled: Notification = {
      id: "n7",
      payload: { kind: "activity_scheduled", classroomId: "r1", classroomName: "PRG1-2026", count: 16 },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      readAt: null,
    };
    const open: Notification = {
      id: "n8",
      payload: { kind: "activity_available", activityKind: "evaluation", activityId: "e5", activityTitle: "Série 3" },
      createdAt: new Date(Date.now() - 120_000).toISOString(),
      readAt: null,
    };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [scheduled, open], unread: 2 }),
      "POST /app/api/notifications/n7/read": { status: 204 },
      "POST /app/api/notifications/n8/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    await userEvent.click(screen.getByText("The exercise “Série 3” is open."));
    expect(navigate).toHaveBeenCalledWith({ view: "attempt", evaluationId: "e5" });
    await openInbox();
    await userEvent.click(screen.getByText("16 exercises scheduled in PRG1-2026."));
    expect(navigate).toHaveBeenLastCalledWith({ view: "home" });
  });

  it("reminds a student of a deadline, and opens the attempt", async () => {
    const reminder: Notification = {
      id: "n9",
      payload: { kind: "deadline_approaching", evaluationId: "e6", evaluationTitle: "Série 4" },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      readAt: null,
    };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [reminder], unread: 1 }),
      "POST /app/api/notifications/n9/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    await userEvent.click(
      screen.getByText("“Série 4” closes in less than 24 hours. You have not submitted it yet."),
    );
    expect(navigate).toHaveBeenCalledWith({ view: "attempt", evaluationId: "e6" });
  });

  it("words a survey's opening and its reminder, and opens the student's survey page (ADR-153 §23, F-SURV-15)", async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    const opened: Notification = {
      id: "s1",
      payload: { kind: "activity_available", activityKind: "survey", activityId: "sv1", activityTitle: "Mid-term" },
      createdAt: at,
      readAt: null,
    };
    const reminder: Notification = { id: "s2", payload: { kind: "survey_reminder", surveyId: "sv1", surveyTitle: "Mid-term" }, createdAt: at, readAt: null };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [opened, reminder], unread: 2 }),
      "POST /app/api/notifications/s1/read": { status: 204 },
      "POST /app/api/notifications/s2/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    await userEvent.click(screen.getByText("The questionnaire “Mid-term” is open."));
    expect(navigate).toHaveBeenCalledWith({ view: "survey", id: "sv1" });
    await openInbox();
    await userEvent.click(screen.getByText("“Mid-term” closes in less than 24 hours. You have not sent your answers."));
    expect(navigate).toHaveBeenLastCalledWith({ view: "survey", id: "sv1" });
  });

  it("words an AI assistant's schedule or edit of a survey with its opening, and opens the survey's page (ADR-153 §25)", async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    const opensAt = "2099-03-04T09:30:00.000Z";
    const write = (id: string, change: "scheduled" | "changed"): Notification => ({
      id,
      payload: { kind: "survey_changed_by_assistant", surveyId: "sv2", surveyTitle: "Week 5", change, opensAt },
      createdAt: at,
      readAt: null,
    });
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [write("s3", "scheduled"), write("s4", "changed")], unread: 2 }),
      "POST /app/api/notifications/s3/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    expect(screen.getByText(`An AI assistant changed the questionnaire “Week 5”, which opens on ${isoDateTime(opensAt)}.`)).toBeVisible();
    await userEvent.click(screen.getByText(`An AI assistant scheduled the questionnaire “Week 5”. It opens on ${isoDateTime(opensAt)}.`));
    expect(navigate).toHaveBeenCalledWith({ view: "survey", id: "sv2" });
  });

  it("words a project's notifications and opens the project, or the classroom's settings for a lost organization (F-NOTIF-13)", async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    const invited: Notification = {
      id: "p1",
      payload: { kind: "project_repo_invited", projectId: "pj1", projectTitle: "Lab 1" },
      createdAt: at,
      readAt: null,
    };
    const failed: Notification = {
      id: "p2",
      payload: { kind: "project_provision_failed", projectId: "pj1", projectTitle: "Lab 1", count: 1, reason: "repo_name_taken" },
      createdAt: at,
      readAt: null,
    };
    const lost: Notification = {
      id: "p3",
      payload: { kind: "github_org_lost", classroomId: "c7", classroomName: "PRG1-2026", orgLogin: "heig-prg1" },
      createdAt: at,
      readAt: null,
    };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [invited, failed, lost], unread: 3 }),
      "POST /app/api/notifications/p1/read": { status: 204 },
      "POST /app/api/notifications/p3/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    expect(
      screen.getByText("A student's repository of “Lab 1” could not be created: a repository of that name exists already in the organization."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByText("Your repository for “Lab 1” is ready: accept the invitation on GitHub."));
    expect(navigate).toHaveBeenLastCalledWith({ view: "project", id: "pj1" });
    await openInbox();
    await userEvent.click(
      screen.getByText("The organization heig-prg1 of PRG1-2026 was deleted on GitHub, or the app uninstalled from it."),
    );
    expect(navigate).toHaveBeenLastCalledWith({ view: "classroomSettings", id: "c7" });
  });

  // ADR-139 §13: a project's contestations open where they are read: the member's criteria, the staff's contested repositories.
  it("opens a project's contestation on the student's criteria, a filing on the Grading tab's contested filter", async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    const resolved: Notification = { id: "c1", payload: { kind: "project_contestation_resolved", projectId: "pj1", projectTitle: "Lab 1" }, createdAt: at, readAt: null };
    const filed: Notification = { id: "c2", payload: { kind: "project_contestation_filed", projectId: "pj1", projectTitle: "Lab 1", count: 2 }, createdAt: at, readAt: null };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [resolved, filed], unread: 2 }),
      "POST /app/api/notifications/c1/read": { status: 204 },
      "POST /app/api/notifications/c2/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    await userEvent.click(screen.getByText("Answer to the contestation on “Lab 1”."));
    expect(navigate).toHaveBeenLastCalledWith({ view: "project", id: "pj1", at: "criteria" });
    await openInbox();
    await userEvent.click(screen.getByText("2 contestations on “Lab 1”."));
    expect(navigate).toHaveBeenLastCalledWith({ view: "project", id: "pj1", tab: "grading", filter: "contested" });
  });

  it("names the failing health checks to an administrator, and opens the System status", async () => {
    const alert: Notification = {
      id: "n10",
      payload: {
        kind: "system_alert",
        state: "failing",
        checks: ["disk", "runner"],
      },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      readAt: null,
    };
    mockFetch({
      [`GET ${LIST}`]: ok({ items: [alert], unread: 1 }),
      "POST /app/api/notifications/n10/read": { status: 204 },
    });
    const navigate = vi.fn();
    renderMenu(navigate);
    await openInbox();
    await userEvent.click(screen.getByText("Health checks failing: Disk space, Code runner."));
    expect(navigate).toHaveBeenCalledWith({ view: "admin", tab: "system" });
  });

  describe("a session an administrator opened in the student's name (ADR-034 §6)", () => {
    const OPENED = "2026-10-15T08:00:00.000Z";
    const CLOSED = "2026-10-15T08:20:00.000Z";
    const notice: Notification = {
      id: "n11",
      payload: { kind: "impersonation_ended", actorRole: "admin", openedAt: OPENED, closedAt: CLOSED },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      readAt: null,
    };
    const inbox = () =>
      mockFetch({
        [`GET ${LIST}`]: ok({ items: [notice], unread: 1 }),
        "POST /app/api/notifications/n11/read": { status: 204 },
      });

    it("names the role and both times, and opens the privacy page", async () => {
      inbox();
      const navigate = vi.fn();
      renderMenu(navigate);
      await openInbox();
      await userEvent.click(
        screen.getByText(
          `An administrator opened a session in your name on ${isoDateTime(OPENED)}. It closed on ${isoDateTime(CLOSED)}.`,
        ),
      );
      expect(navigate).toHaveBeenCalledWith({ view: "privacy" });
    });

    it("says the same in French", async () => {
      inbox();
      renderWithProviders(<UserMenu me={makeMe()} onOpenSettings={vi.fn()} notifications={{ navigate: vi.fn() }} />, {
        locale: "fr",
      });
      await openInbox(/Menu du compte/);
      expect(
        screen.getByText(
          `Un administrateur a ouvert une session à votre nom le ${isoDateTime(OPENED)}. Elle s'est fermée le ${isoDateTime(CLOSED)}.`,
        ),
      ).toBeVisible();
    });
  });

  it("marks the whole inbox read from the panel", async () => {
    const { calls } = mockFetch({
      [`GET ${LIST}`]: ok({ items: [SHARED], unread: 1 }),
      "POST /app/api/notifications/read-all": { status: 204 },
    });
    renderMenu();
    await openInbox();
    await userEvent.click(screen.getByRole("button", { name: /Mark all as read/ }));
    expect(calls.some((c) => c.url.endsWith("/notifications/read-all"))).toBe(true);
  });

  it("says so when there is nothing, and offers no count", async () => {
    mockFetch({ [`GET ${LIST}`]: ok({ items: [], unread: 0 }) });
    renderMenu();
    await openInbox("User menu");
    expect(screen.getByText("Nothing new")).toBeVisible();
  });

  it("closes on Escape and hands the focus back to the account menu", async () => {
    mockFetch({ [`GET ${LIST}`]: ok({ items: [SHARED], unread: 1 }) });
    renderMenu();
    const trigger = await openInbox();
    expect(screen.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("is not there without an inbox (a student), and asks for nothing", async () => {
    const { calls } = mockFetch({});
    renderWithProviders(<UserMenu me={makeMe()} onOpenSettings={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "User menu" }));
    expect(
      within(screen.getByRole("menu")).queryByRole("menuitem", { name: /Notifications/ }),
    ).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
