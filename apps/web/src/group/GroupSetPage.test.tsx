import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { GroupConsequence, GroupSetDetail } from "@quiz/contracts";

import { GROUP_1, GROUP_2, makeSet, ROOM_ID, SET_BASE, SET_ID, student } from "../test/group-fixtures";
import { fail, makeQueryClient, mockFetch, ok, renderWithProviders, type RecordedCall, type RouteHandler } from "../test/render";
import { daysLater, monthYear, pickDay, pickTime } from "../test/calendar";
import { GroupSetPage } from "./GroupSetPage";
import { withMove } from "./groupRules";

/*
 * A group set's page (ADR-070 §3, §6; M3-16a): its states, a move by the
 * menu and by click then click with the PUT it sends, Undo's reverse PUT and
 * its 404, the random formation's preview and cap, a group renamed in place
 * with its refusal, the deletion refused over the projects that follow it,
 * the archived classroom's read-only set, and the French of it; a move that
 * reaches GitHub (M3-16b): its confirmation, confirmed, cancelled, stale,
 * from the menu, click then click and Undo.
 */

/** A project naming the set: a uuid, as `GroupRefusalProjects` parses it. */
const PROJECT = "0190d3c4-0000-7000-8000-0000000000b4";

function routes(set: GroupSetDetail | RouteHandler, extra: Record<string, RouteHandler> = {}) {
  return mockFetch({
    [`GET ${SET_BASE}`]: typeof set === "function" || "status" in set ? (set as RouteHandler) : ok(set),
    [`GET /app/api/classrooms/${ROOM_ID}`]: ok({ id: ROOM_ID, name: "PRG1-2026", course: { id: "co-1", code: "PRG1", name: "Programmation 1" }, roster: [] }),
    ...extra,
  });
}

function renderPage(locale: "en" | "fr" = "en", route = "/") {
  const navigate = vi.fn();
  renderWithProviders(<GroupSetPage classroomId={ROOM_ID} id={SET_ID} navigate={navigate} />, {
    locale,
    route,
    queryClient: makeQueryClient(),
  });
  return { navigate };
}

const writes = (calls: { method: string; url: string; body: unknown }[]) => calls.filter((c) => c.method !== "GET");
/** The answer of a move: the set with the student where the body put them. */
const moveAnswer =
  (base = makeSet()) =>
  (call: RecordedCall) =>
    ok(withMove(base, call.url.split("/").pop()!, (call.body as { groupId: string | null }).groupId));

describe("the page's states", () => {
  it("shows the set: its counts, the students in no group, the groups, the unclaimed marked", async () => {
    routes(makeSet());
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: /Projet final/ })).toBeInTheDocument();
    expect(screen.getByText("2 groups · 2 placed · 3 not placed")).toBeInTheDocument();
    const none = screen.getByRole("region", { name: "No group" });
    expect(within(none).getByRole("button", { name: /^Martin Chloé/ })).toBeInTheDocument();
    expect(within(none).getByRole("button", { name: /^Rochat David.*No sign-in to Quiz yet/ })).toBeInTheDocument();
    // The one primary while someone is in no group, and the secondary.
    expect(screen.getByRole("button", { name: "Form at random" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New group" })).toBeInTheDocument();
  });

  it("has no primary action once everyone is placed", async () => {
    routes(makeSet({ unplaced: [] }));
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: "Form at random" })).toBeNull();
    expect(screen.getByText("Everyone is in a group.")).toBeInTheDocument();
  });

  it("says a 404 is a set that does not exist, or is not the caller's", async () => {
    routes(fail(404, { message: "Not found" }));
    renderPage();
    expect(await screen.findByText("This group set does not exist, or you do not have access to it.")).toBeInTheDocument();
  });

  it("is read-only on an archived classroom: an alert, and no control at all", async () => {
    routes(makeSet({}, { readOnly: true }));
    renderPage();
    expect(await screen.findByText("This classroom is archived: its groups are read-only.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Form at random|New group|More actions|Move .* to…/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Rename group set/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Martin Chloé/ })).toBeNull();
    expect(screen.getByText("Martin Chloé")).toBeInTheDocument();
  });

  it("leads back to the project it was opened from (?fromProject=<id>)", async () => {
    routes(makeSet({ usedBy: [{ id: "p-1", name: "Labo 4", archived: false, follows: true }] }));
    const { navigate } = renderPage("en", "/classrooms/x/groups/y?fromProject=p-1");
    const trail = await screen.findByRole("navigation", { name: "Breadcrumb" });
    const link = within(trail).getByRole("link", { name: "Labo 4" });
    expect(link).toHaveAttribute("href", "/projects/p-1");
    await userEvent.click(link);
    expect(navigate).toHaveBeenCalledWith({ view: "project", id: "p-1" });
  });

  it("wears the classroom's trail: Courses, course, classroom, Groups, the set", async () => {
    routes(makeSet());
    const { navigate } = renderPage();
    const trail = await screen.findByRole("navigation", { name: "Breadcrumb" });
    const names = within(trail).getAllByRole("listitem").filter((li) => li.textContent).map((li) => li.textContent);
    expect(names.slice(0, 4)).toEqual(["Courses", "PRG1", "PRG1-2026", "Groups"]);
    expect(within(trail).getByRole("link", { name: "PRG1" })).toHaveAttribute("href", "/courses/co-1");
    expect(within(trail).getByText(/./, { selector: '[aria-current="page"]' })).toBeInTheDocument();
    await userEvent.click(within(trail).getByRole("link", { name: "Groups" }));
    expect(navigate).toHaveBeenCalledWith({ view: "classroomGroups", id: ROOM_ID });
  });
});

describe("a move", () => {
  it("sends the PUT from the menu, says it with Undo, and Undo sends the reverse PUT", async () => {
    const { calls } = routes(makeSet(), { [`PUT ${SET_BASE}/members/${student(2).enrollmentId}`]: moveAnswer() });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Move Martin Chloé to…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Groupe 2" }));
    expect(await screen.findByText("Martin Chloé moved to Groupe 2")).toBeInTheDocument();
    // Drawn at once, before the answer, then kept.
    expect(within(screen.getByRole("listitem", { name: "Groupe 2" })).getByText("Martin Chloé")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(writes(calls).map((c) => c.body)).toEqual([{ groupId: GROUP_2 }, { groupId: null }]),
    );
    // The reverse move offers no Undo of its own (the first toast leaves on its animation's end, which jsdom never plays).
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
  });

  it("says Cannot undo when the group the student came from is gone (404)", async () => {
    let n = 0;
    routes(makeSet(), {
      [`PUT ${SET_BASE}/members/${student(0).enrollmentId}`]: (call) =>
        (n += 1) === 1 ? moveAnswer()(call) : fail(404, { message: "Not found" }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Move Dupont Alice to…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "No group" }));
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Cannot undo: that group no longer exists.")).toBeInTheDocument();
  });

  it("moves by click then click with the keyboard: Enter on the student, Enter on the group's Move here", async () => {
    const { calls } = routes(makeSet(), { [`PUT ${SET_BASE}/members/${student(4).enrollmentId}`]: moveAnswer() });
    renderPage();
    const emma = await screen.findByRole("button", { name: /^Vuille Emma/ });
    emma.focus();
    await userEvent.keyboard("{Enter}");
    expect(emma).toHaveAttribute("aria-pressed", "true");
    screen.getByRole("button", { name: "Move into Groupe 1" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        expect.objectContaining({ method: "PUT", url: `${SET_BASE}/members/${student(4).enrollmentId}`, body: { groupId: GROUP_1 } }),
      ]),
    );
  });

  it("puts the student back when the move is refused, and says why", async () => {
    routes(makeSet(), {
      [`PUT ${SET_BASE}/members/${student(2).enrollmentId}`]: fail(409, { error: "classroom_archived", message: "x" }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Move Martin Chloé to…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Groupe 2" }));
    expect(await screen.findByText("This classroom is archived: its groups are read-only.")).toBeInTheDocument();
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "No group" })).getByText("Martin Chloé")).toBeInTheDocument(),
    );
  });
});

describe("a write that meets a set changed meanwhile", () => {
  it("says a 404 in the reader's words, never the server's, and reads the set again", async () => {
    const { calls } = routes(makeSet(), {
      [`PUT ${SET_BASE}/members/${student(2).enrollmentId}`]: fail(404, { message: "Not found" }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Move Martin Chloé to…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Groupe 2" }));
    expect(
      await screen.findByText("This group or student is no longer in the set, shown up to date."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Not found")).toBeNull();
    await waitFor(() => expect(calls.filter((c) => c.method === "GET" && c.url === SET_BASE)).toHaveLength(2));
  });
});

describe("the random formation", () => {
  const many = makeSet({
    groups: [],
    unplaced: Array.from({ length: 23 }, (_, i) => ({ ...student(i), enrollmentId: `0190d3c4-0000-7000-8000-00000000e${String(i).padStart(3, "0")}` })),
  }, { maxSize: 3 });

  it("previews the sizes, switches the remainder, caps the size, and sends the body", async () => {
    const { calls } = routes(many, { [`POST ${SET_BASE}/random`]: ok(makeSet({ unplaced: [] })) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Form at random" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("7 groups of 3 · 1 group of 2")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("radio", { name: "Larger groups" }));
    expect(within(dialog).getByText("2 groups of 4 · 5 groups of 3")).toBeInTheDocument();
    expect(within(dialog).getByText("Some groups will be above the maximum size (3).")).toBeInTheDocument();
    const size = within(dialog).getByLabelText("Group size");
    await userEvent.clear(size);
    await userEvent.type(size, "24");
    expect(within(dialog).getByRole("button", { name: "Form the groups" })).toBeDisabled();
    expect(within(dialog).getByText("Choose a size from 1 to 23.")).toBeInTheDocument();
    await userEvent.clear(size);
    await userEvent.type(size, "4");
    await userEvent.click(within(dialog).getByRole("button", { name: "Form the groups" }));
    await waitFor(() => expect(writes(calls).map((c) => c.body)).toEqual([{ size: 4, remainder: "larger" }]));
    expect(await screen.findByText("5 groups formed")).toBeInTheDocument();
  });
});

describe("the groups and the set", () => {
  it("renames a group in place and keeps a duplicate_name refusal under the field", async () => {
    routes(makeSet(), {
      [`PATCH ${SET_BASE}/groups/${GROUP_2}`]: fail(409, { error: "duplicate_name", message: "taken" }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Groupe 2" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByLabelText("Group name");
    await userEvent.clear(field);
    await userEvent.type(field, "Groupe 1{Enter}");
    expect(await screen.findByText("Another group of this set already has this name.")).toBeInTheDocument();
    expect(screen.getByLabelText("Group name")).toHaveAttribute("aria-invalid", "true");
  });

  it("deletes a group after a confirmation", async () => {
    const { calls } = routes(makeSet(), { [`DELETE ${SET_BASE}/groups/${GROUP_2}`]: ok(makeSet()) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Groupe 2" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete group" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(writes(calls).map((c) => c.method)).toEqual(["DELETE"]));
  });

  it("names the projects that refuse the set's deletion (set_in_use), as links", async () => {
    routes(makeSet(), {
      [`DELETE ${SET_BASE}`]: fail(409, {
        error: "set_in_use",
        message: "1 project(s)",
        projects: [{ id: PROJECT, name: "Labo 4 — en binômes" }],
      }),
    });
    const { navigate } = renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "More actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete group set" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("This group set is in use")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Labo 4 — en binômes" }));
    expect(navigate).toHaveBeenCalledWith({ view: "project", id: PROJECT });
  });

  it("names the projects whose group repository refuses a group's deletion (has_repo)", async () => {
    routes(makeSet(), {
      [`DELETE ${SET_BASE}/groups/${GROUP_1}`]: fail(409, {
        error: "has_repo",
        message: "1 project(s)",
        projects: [{ id: PROJECT, name: "Labo 4 — en binômes" }],
      }),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Groupe 1" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete group" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("This group has a repository: it cannot be deleted. Move its members out instead.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Labo 4 — en binômes" })).toBeInTheDocument();
    expect(within(screen.getByRole("listitem", { name: "Groupe 1" })).getByText("Dupont Alice")).toBeInTheDocument();
  });

  it("speaks French", async () => {
    routes(makeSet());
    renderPage("fr");
    expect(await screen.findByRole("button", { name: "Répartir au hasard" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Sans groupe" })).toBeInTheDocument();
    expect(screen.getByText("2 groupes · 2 placés · 3 sans groupe")).toBeInTheDocument();
  });
});

describe("opening the set to its students (F-PROJ-22, M3-17)", () => {
  it("opens it until a date with a binding maximum: the PATCH, the risk said, max_size_required worded", async () => {
    const opened = makeSet({}, { maxSize: 3, openUntil: "2099-06-01T10:00:00.000Z", open: true });
    const { calls } = routes(makeSet(), {
      [`PATCH ${SET_BASE}`]: (call) =>
        (call.body as { maxSize?: number }).maxSize === 50
          ? fail(422, { error: "max_size_required", message: "needed" })
          : ok(opened),
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "More actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Open to students…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/its first repository freezes the groups/)).toBeInTheDocument();
    const submit = within(dialog).getByRole("button", { name: "Open" });
    // No maximum yet: it is required.
    expect(submit).toBeDisabled();
    // A week from now at 23:55, the calendar's day end.
    const user = userEvent.setup();
    const inAWeek = new Date();
    inAWeek.setDate(inAWeek.getDate() + 7);
    expect(within(dialog).getByRole("grid", { name: monthYear(inAWeek) })).toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: "Open until, hour" })).toHaveValue("23");
    expect(within(dialog).getByRole("combobox", { name: "Open until, minutes" })).toHaveValue("55");
    // A day gone by is said under the field, and not sent.
    await pickDay(user, dialog, daysLater(new Date(), -1));
    expect(within(dialog).getByText("Choose a date in the future.")).toBeInTheDocument();
    const target = daysLater(inAWeek, 7);
    await pickDay(user, dialog, target);
    await pickTime(user, dialog, "Open until", 12, 0);
    expect(within(dialog).queryByText("Choose a date in the future.")).toBeNull();
    const max = within(dialog).getByLabelText("Maximum size");
    await userEvent.type(max, "50");
    await userEvent.click(submit);
    expect(await within(dialog).findByText("Set a maximum group size to open the groups to the students.")).toBeInTheDocument();
    await userEvent.clear(max);
    await userEvent.type(max, "3");
    await userEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const patch = writes(calls).at(-1)!;
    const noon = new Date(target.getFullYear(), target.getMonth(), target.getDate(), 12, 0);
    expect(patch.body).toEqual({ openUntil: noon.toISOString(), maxSize: 3 });
    expect(await screen.findByText(/^Open to students until/, { selector: "p.font-semibold" })).toBeInTheDocument();
  });

  it("says until when an open set is open, and closes it", async () => {
    const { calls } = routes(makeSet({}, { maxSize: 2, openUntil: "2099-06-01T10:00:00.000Z", open: true }), {
      [`PATCH ${SET_BASE}`]: ok(makeSet({}, { maxSize: 2 })),
    });
    renderPage();
    expect(await screen.findByText("Groups of at most 2.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close to students" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]!.body).toEqual({ openUntil: null });
    await waitFor(() => expect(screen.queryByText("Groups of at most 2.")).toBeNull());
  });
});

describe("a move that reaches GitHub (ADR-070 §6, M3-16b)", () => {
  const DIGEST = "c".repeat(64);
  const STALE = "d".repeat(64);
  const consequence = (n: number, kind: "lose" | "join", over: Partial<GroupConsequence> = {}): GroupConsequence => ({
    projectId: PROJECT,
    projectName: "Labo 4 — en binômes",
    groupId: kind === "lose" ? GROUP_1 : GROUP_2,
    groupName: kind === "lose" ? "Groupe 1" : "Groupe 2",
    repo: kind === "lose" ? "heig-tin-info/labo-4-groupe-1" : null,
    enrollmentId: student(n).enrollmentId,
    nom: student(n).nom,
    prenom: student(n).prenom,
    kind,
    frozen: false,
    acceptClosed: false,
    ...over,
  });
  /** `409 needs_confirmation` naming Alice leaving Groupe 1's repository and joining Groupe 2's, being created. */
  const asked = (digest = DIGEST) =>
    fail(409, { error: "needs_confirmation", message: "x", consequences: [consequence(0, "lose"), consequence(0, "join")], digest });
  /** The PUT of Alice: refused until it carries `DIGEST`, then answered. */
  const confirmed = (call: RecordedCall) =>
    (call.body as { confirm?: string }).confirm === DIGEST ? moveAnswer()(call) : asked();
  const alice = student(0).enrollmentId;

  it("asks with the consequences named, keeps the move drawn, and confirms with the digest: no Undo then", async () => {
    const { calls } = routes(makeSet(), { [`PUT ${SET_BASE}/members/${alice}`]: confirmed });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Move Dupont Alice to…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Groupe 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm the change on GitHub" });
    expect(within(dialog).getByText("Labo 4 — en binômes")).toBeInTheDocument();
    expect(within(dialog).getByText("heig-tin-info/labo-4-groupe-1")).toBeInTheDocument();
    expect(within(dialog).getByText("Repository being created")).toBeInTheDocument();
    expect(within(dialog).getAllByText("Dupont Alice")).toHaveLength(2);
    // The move stays drawn behind the dialog.
    expect(within(screen.getByRole("listitem", { name: "Groupe 2" })).getByText("Dupont Alice")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm the move" }));
    expect(await screen.findByText("Dupont Alice moved to Groupe 2. GitHub follows.")).toBeInTheDocument();
    expect(writes(calls).map((c) => c.body)).toEqual([{ groupId: GROUP_2 }, { groupId: GROUP_2, confirm: DIGEST }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("keeps the dialog through Escape while the confirmation is in flight: its answer decides", async () => {
    const { fetchMock } = routes(makeSet(), { [`PUT ${SET_BASE}/members/${alice}`]: confirmed });
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    const answer = fetchMock.getMockImplementation()!;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(init?.body ?? "").includes("confirm")) await gate;
        return answer(input, init);
      }),
    );
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Move Dupont Alice to…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Groupe 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm the change on GitHub" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm the move" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Confirm the change on GitHub" })).toBeInTheDocument();
    release();
    expect(await screen.findByText("Dupont Alice moved to Groupe 2. GitHub follows.")).toBeInTheDocument();
    expect(within(screen.getByRole("listitem", { name: "Groupe 2" })).getByText("Dupont Alice")).toBeInTheDocument();
  });

  it("puts the student back on Cancel, and sends nothing more", async () => {
    const { calls } = routes(makeSet(), { [`PUT ${SET_BASE}/members/${alice}`]: asked() });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Move Dupont Alice to…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "No group" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(within(screen.getByRole("listitem", { name: "Groupe 1" })).getByText("Dupont Alice")).toBeInTheDocument(),
    );
    expect(writes(calls)).toHaveLength(1);
  });

  it("names the consequences again when the digest went stale meanwhile", async () => {
    let n = 0;
    // Named with a digest that is stale by the time it comes back: named again, with `DIGEST`.
    routes(makeSet(), { [`PUT ${SET_BASE}/members/${alice}`]: (call) => ((n += 1) === 1 ? asked(STALE) : confirmed(call)) });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Move Dupont Alice to…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Groupe 2" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Confirm the move" }));
    expect(await screen.findByText("The consequences changed meanwhile: check them again.")).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm the move" }));
    expect(await screen.findByText("Dupont Alice moved to Groupe 2. GitHub follows.")).toBeInTheDocument();
  });

  it("asks the same for a move by click then click", async () => {
    routes(makeSet(), { [`PUT ${SET_BASE}/members/${alice}`]: asked() });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /^Dupont Alice/ }));
    await userEvent.click(screen.getByRole("button", { name: "Move into Groupe 2" }));
    expect(await screen.findByRole("dialog", { name: "Confirm the change on GitHub" })).toBeInTheDocument();
  });

  it("asks the same when Undo meets it, and confirms the reverse move", async () => {
    let n = 0;
    const { calls } = routes(makeSet(), {
      [`PUT ${SET_BASE}/members/${alice}`]: (call) => {
        n += 1;
        if (n === 2) return asked();
        return moveAnswer()(call);
      },
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Move Dupont Alice to…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "No group" }));
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm the change on GitHub" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm the move" }));
    await waitFor(() =>
      expect(writes(calls).map((c) => c.body)).toEqual([{ groupId: null }, { groupId: GROUP_1 }, { groupId: GROUP_1, confirm: DIGEST }]),
    );
  });
});
