import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { focusManager, notifyManager, QueryClient } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SurveyPatch, type SurveyDetail } from "@quiz/contracts";

import { surveyKey } from "../queryKeys";
import { at, DAY, makeClassroomDetail, makeCourseSummary } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders, type RouteHandler } from "../test/render";
import { SurveyPage } from "./SurveyPage";

/*
 * jsdom implements `Range` but none of its layout methods, which ProseMirror
 * calls while mapping the intro's rich surface to coordinates (as in
 * `RichText.test.tsx`, where the same stubs say why they are not global).
 */
if (typeof Range !== "undefined") {
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}
document.elementFromPoint ??= () => null;

/*
 * The survey page's one primary action per state (ADR-127 §2, ADR-153):
 * Publish or Schedule on a draft, Publish now as a secondary on a scheduled
 * one, the course owner's Close behind a confirmation on an open one, and
 * nothing on a closed one — and a refusal said in its own words.
 */

const ID = "0190d3c4-0000-7000-8000-00000000a501";
const PATH = `/app/api/surveys/${ID}`;

function survey(over: Partial<SurveyDetail> = {}): SurveyDetail {
  return {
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
    ...over,
  };
}

function renderPage(detail: SurveyDetail, { role = "owner", routes = {} }: { role?: "owner" | "assistant"; routes?: Record<string, RouteHandler> } = {}) {
  const { calls } = mockFetch({
    [`GET ${PATH}`]: ok(detail),
    "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
    "GET /app/api/courses": ok([makeCourseSummary({ myRole: role })]),
    ...routes,
  });
  renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
  return calls;
}

/** The header's buttons, by name. */
const actions = async () => {
  await screen.findByRole("heading", { name: /Retour sur le rythme/ });
  return screen.queryAllByRole("button").map((b) => b.textContent?.trim());
};

describe("the survey page's primary action", () => {
  it("publishes a draft without an opening date", async () => {
    const calls = renderPage(survey(), { routes: { [`POST ${PATH}/publish`]: ok(survey({ state: "open", participation: { sent: 0, seats: 20 } })) } });
    const names = await actions();
    expect(names).toContain("Publish");
    expect(names).not.toContain("Schedule");
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === `${PATH}/publish`)).toBe(true));
  });

  it("schedules a draft whose opening is to come", async () => {
    renderPage(survey({ opensAt: at(DAY) }));
    const names = await actions();
    expect(names).toContain("Schedule");
    expect(names).not.toContain("Publish");
  });

  it("offers Publish now, as a secondary, on a scheduled survey", async () => {
    renderPage(survey({ state: "scheduled", opensAt: at(DAY) }));
    const names = await actions();
    expect(names).toContain("Publish now");
    expect(names).not.toContain("Schedule");
    expect(names).not.toContain("Publish");
  });

  it("says a refusal in its own words", async () => {
    renderPage(survey({ items: [] }), {
      routes: { [`POST ${PATH}/publish`]: fail(422, { error: "no_items", message: "no items" }) },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Add a question first: a survey needs at least one.")).toBeInTheDocument();
  });

  it("closes an open survey after saying that closing is final", async () => {
    const calls = renderPage(survey({ state: "open", opensAt: at(-DAY), participation: { sent: 9, seats: 20 } }), {
      routes: { [`POST ${PATH}/close`]: ok(survey({ state: "closed", participation: { sent: 9, seats: 20 } })) },
    });
    expect(await screen.findByText("9 of 20")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Close survey" }));
    const dialog = await screen.findByRole("dialog", { name: "Close Retour sur le rythme?" });
    expect(within(dialog).getByText(/Closing is final/)).toBeInTheDocument();
    expect(within(dialog).getByText(/cannot be reopened/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close survey" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === `${PATH}/close`)).toBe(true));
  });

  it("leaves the close to the course owner", async () => {
    renderPage(survey({ state: "open", opensAt: at(-DAY), participation: { sent: 9, seats: 20 } }), { role: "assistant" });
    expect(await screen.findByText("Only a teacher of the course can close it before this date.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close survey" })).toBeNull();
  });

  it("shows a closed survey's count and, under the minimum, no action", async () => {
    renderPage(survey({ state: "closed", opensAt: at(-9 * DAY), closesAt: at(-DAY), participation: { sent: 3, seats: 20 } }), {
      routes: { [`GET ${PATH}/results`]: ok({ responses: 3, items: [], texts: [] }) },
    });
    expect(await screen.findByText("3 of 20")).toBeInTheDocument();
    expect(await screen.findByText("Too few responses")).toBeInTheDocument();
    const names = await actions();
    for (const name of ["Publish", "Schedule", "Publish now", "Close survey", "Move the close date", "Present", "Export"]) expect(names).not.toContain(name);
  });

  it("says an edit not stored yet was lost when the survey opened meanwhile (the ticker)", async () => {
    let state: SurveyDetail = survey({ state: "scheduled", opensAt: at(DAY) });
    const patched: unknown[] = [];
    mockFetch({
      [`GET ${PATH}`]: () => ok(state),
      [`PATCH ${PATH}`]: (call) => {
        patched.push(call.body);
        return fail(409, { error: "survey_frozen", message: "frozen" });
      },
      "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
      "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    });
    const { queryClient } = renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
    await userEvent.type(await screen.findByRole("textbox", { name: "Question" }), " des séances");
    // Before the autosave's delay, the ticker opens the survey and the page reads it open.
    state = survey({ state: "open", opensAt: at(-1000), participation: { sent: 0, seats: 20 } });
    await queryClient.invalidateQueries();
    expect(await screen.findByText("The survey opened meanwhile: your last change was not saved.")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(patched).toEqual([]);
  });

  it("says nothing of a loss when the survey opens with every edit stored", async () => {
    let state: SurveyDetail = survey({ state: "scheduled", opensAt: at(DAY) });
    mockFetch({
      [`GET ${PATH}`]: () => ok(state),
      "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
      "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    });
    const { queryClient } = renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
    await screen.findByRole("textbox", { name: "Question" });
    state = survey({ state: "open", opensAt: at(-1000), participation: { sent: 0, seats: 20 } });
    await queryClient.invalidateQueries();
    expect(await screen.findByText("0 of 20")).toBeInTheDocument();
    expect(screen.queryByText(/opened meanwhile/)).toBeNull();
  });

  it("answers a missing survey with its own 404", async () => {
    mockFetch({ [`GET ${PATH}`]: fail(404, { error: "not_found", message: "Not found" }) });
    renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
    expect(await screen.findByText("Survey not found")).toBeInTheDocument();
  });
});

/*
 * The editor shows the stored survey (ADR-153 §25, amended 2026-12-12): an
 * assistant's token may change a draft behind the page. An untouched editor
 * adopts what the server reads again, without saving it back; a dirty one
 * keeps the teacher's copy, whose save then wins; and a move from an older
 * version is refused, the survey shown again.
 */
describe("the editor shows the stored survey", () => {
  afterEach(() => {
    focusManager.setFocused(undefined);
    notifyManager.setScheduler((callback) => setTimeout(callback, 0));
  });

  const PROMPT = "Le rythme";
  /** The page's query client, for a detail delivered by hand. */
  let live: QueryClient;
  const changed = (prompt: string, updatedAt: string) =>
    survey({ opensAt: at(DAY), updatedAt, items: [{ id: "q", type: "scale", prompt, preset: "pace", comment: false, notApplicable: false, required: true }] });

  /**
   * The page under StrictMode, its survey read again whenever the window
   * regains focus, as in the app. `hold` may keep a call's answer, already
   * computed (a write already stored), until the test releases it.
   */
  function renderLive(
    read: () => SurveyDetail,
    routes: Record<string, RouteHandler> = {},
    hold: (method: string, body: Record<string, unknown>) => Promise<void> | null = () => null,
  ) {
    const { calls, fetchMock } = mockFetch({
      [`GET ${PATH}`]: () => ok(read()),
      "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
      "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
      ...routes,
    });
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init = {}) => {
      const reply = await answer(input, init);
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      await hold(init.method ?? "GET", body);
      return reply;
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    live = queryClient;
    renderWithProviders(
      <StrictMode>
        <SurveyPage id={ID} navigate={vi.fn()} />
      </StrictMode>,
      { queryClient },
    );
    return calls;
  }
  const refocus = () =>
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
  const question = () => screen.findByRole("textbox", { name: "Question" });

  it("adopts a change made elsewhere when the window regains focus, and sends no PATCH", async () => {
    let stored = changed(PROMPT, at(-DAY));
    const calls = renderLive(() => stored);
    expect(await question()).toHaveValue(PROMPT);
    stored = changed("Le rythme des séances", at(-1000));
    await refocus();
    await waitFor(async () => expect(await question()).toHaveValue("Le rythme des séances"));
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(calls.filter((c) => c.method === "PATCH")).toEqual([]);
  });

  it("keeps a dirty editor's copy, whose save then wins", async () => {
    let stored = changed(PROMPT, at(-DAY));
    const calls = renderLive(() => stored, {
      [`PATCH ${PATH}`]: (call) => {
        stored = { ...stored, ...(call.body as Partial<SurveyDetail>), updatedAt: at(0) };
        return ok(stored);
      },
    });
    await userEvent.type(await question(), " ici");
    // Before the autosave's delay, an assistant's change arrives with the focus.
    stored = changed("Changé ailleurs", at(-1000));
    await refocus();
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    expect(await question()).toHaveValue(`${PROMPT} ici`);
    const [sent] = calls.filter((c) => c.method === "PATCH");
    expect(sent!.body).toMatchObject({ items: [{ prompt: `${PROMPT} ici` }] });
  });

  /** A reply held until the test releases it. */
  function gate() {
    let release = () => {};
    const opened = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { opened, release: () => act(async () => release()) };
  }
  /** The server's stamps: each write stored after the one before. */
  let stamps = 0;
  const stamp = () => at(++stamps * 1000);
  const patches = (calls: { method: string; body: unknown }[]) =>
    calls.filter((c) => c.method === "PATCH").map((c) => c.body as { title?: string; items?: { prompt: string }[] });
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  const rename = async (title: string) => {
    await userEvent.click(screen.getByRole("button", { name: /^Rename / }));
    const input = await screen.findByRole("textbox", { name: "Title" });
    await userEvent.clear(input);
    await userEvent.type(input, title);
    await userEvent.tab();
  };
  /** A PATCH stored as it arrives. */
  const storing = (state: { stored: SurveyDetail }) => (call: { body: unknown }) => {
    state.stored = { ...state.stored, ...(call.body as Partial<SurveyDetail>), updatedAt: stamp() };
    return ok(state.stored);
  };

  it("keeps the typed text when a read sent before its save lands after it", async () => {
    let stored = changed(PROMPT, at(-DAY));
    const held = gate();
    let holdReads = false;
    const calls = renderLive(
      () => stored,
      {
        [`PATCH ${PATH}`]: (call) => {
          stored = { ...stored, ...(call.body as Partial<SurveyDetail>), updatedAt: stamp() };
          return ok(stored);
        },
      },
      (method) => (method === "GET" && holdReads ? held.opened : null),
    );
    await question();
    // The focus sends a read of the version before the save; it lands after the save's reply.
    holdReads = true;
    await refocus();
    await userEvent.type(await question(), " ici");
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    await settle();
    await held.release();
    await settle();
    expect(await question()).toHaveValue(`${PROMPT} ici`);
    await userEvent.type(await question(), "!");
    await waitFor(() => expect(patches(calls)).toHaveLength(2));
    for (const body of patches(calls)) expect(body.items![0]!.prompt).toMatch(/^Le rythme ici/);
  });

  it("schedules from the newest version the page wrote, a title written while the editor's save was on the wire", async () => {
    const state = { stored: changed(PROMPT, at(-DAY)) };
    const held = gate();
    const calls = renderLive(
      () => state.stored,
      {
        [`PATCH ${PATH}`]: storing(state),
        [`POST ${PATH}/schedule`]: (call) =>
          (call.body as { updatedAt?: string }).updatedAt === state.stored.updatedAt
            ? ok({ ...state.stored, state: "scheduled" })
            : fail(409, { error: "survey_stale", message: "stale" }),
      },
      // The editor's save is stored first, its reply held; the title's, stored after it, answers at once.
      (method, body) => (method === "PATCH" && body.items ? held.opened : null),
    );
    await userEvent.type(await question(), " ici");
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    await rename("Nouveau titre");
    await waitFor(() => expect(patches(calls)).toHaveLength(2));
    await settle();
    await held.release();
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "Schedule" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.filter((c) => c.method === "POST")).toEqual([expect.objectContaining({ body: { updatedAt: state.stored.updatedAt } })]);
    await settle();
    expect(screen.queryByText(/changed elsewhere/)).toBeNull();
  });

  it("keeps the typed text and the new title when the older write's reply settles last", async () => {
    const state = { stored: changed(PROMPT, at(-DAY)) };
    const held = gate();
    const calls = renderLive(
      () => state.stored,
      { [`PATCH ${PATH}`]: storing(state) },
      // The title is stored first, its reply held; the editor's save, stored after it, answers at once.
      (method, body) => (method === "PATCH" && body.title ? held.opened : null),
    );
    await question();
    await rename("Nouveau titre");
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    await userEvent.type(await question(), " ici");
    await waitFor(() => expect(patches(calls)).toHaveLength(2));
    await settle();
    await held.release();
    await settle();
    expect(await question()).toHaveValue(`${PROMPT} ici`);
    expect(screen.getByRole("button", { name: "Rename Nouveau titre" })).toBeInTheDocument();
    await userEvent.type(await question(), "!");
    await waitFor(() => expect(patches(calls)).toHaveLength(3));
    expect(patches(calls)[2]!.items![0]!.prompt).toBe(`${PROMPT} ici!`);
  });

  it("keeps a keystroke typed in the frame where another version lands, and saves it", async () => {
    let stored = changed(PROMPT, at(-DAY));
    const calls = renderLive(() => stored, {
      [`PATCH ${PATH}`]: (call) => {
        stored = { ...stored, ...(call.body as Partial<SurveyDetail>), updatedAt: stamp() };
        return ok(stored);
      },
    });
    const field = await question();
    // A token's version, its render queued (the cache's observers told at once), then one
    // character: both land in the same render, before the autosave's effect has seen the edit.
    notifyManager.setScheduler((callback) => callback());
    act(() => {
      live.setQueryData(surveyKey(ID), changed("Changé ailleurs", at(-1000)));
      fireEvent.change(field, { target: { value: `${PROMPT}x` } });
    });
    expect(await question()).toHaveValue(`${PROMPT}x`);
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(patches(calls)[0]!.items![0]!.prompt).toBe(`${PROMPT}x`);
    await settle();
    expect(await question()).toHaveValue(`${PROMPT}x`);
  });

  it("shows another version once an unsaved incomplete question is removed, and schedules without a second refusal", async () => {
    let stored = changed(PROMPT, at(-DAY));
    const refusals: string[] = [];
    const calls = renderLive(() => stored, {
      [`POST ${PATH}/schedule`]: (call) => {
        if ((call.body as { updatedAt?: string }).updatedAt === stored.updatedAt) return ok({ ...stored, state: "scheduled" });
        refusals.push("survey_stale");
        return fail(409, { error: "survey_stale", message: "stale" });
      },
    });
    await question();
    // A question added, never complete, so never stored.
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await userEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Free text/ }));
    // An assistant's version arrives meanwhile: the editor, not clean, keeps its copy.
    stored = changed("Changé ailleurs", at(-1000));
    await refocus();
    await settle();
    await userEvent.click(screen.getAllByRole("button", { name: /^Actions for/ }).at(-1)!);
    await userEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Remove" }));
    await settle();
    for (let attempt = 0; attempt < 2 && screen.queryByRole("button", { name: "Schedule" }); attempt += 1) {
      await userEvent.click(screen.getByRole("button", { name: "Schedule" }));
      await settle();
    }
    expect(await question()).toHaveValue("Changé ailleurs");
    expect(refusals.length).toBeLessThan(2);
    expect(patches(calls)).toEqual([]);
  });

  /** A PATCH stored as the server does: its body parsed by the contract, which trims the texts. */
  const normalising = (state: { stored: SurveyDetail }) => (call: { body: unknown }) => {
    state.stored = { ...state.stored, ...(SurveyPatch.parse(call.body) as Partial<SurveyDetail>), updatedAt: stamp() };
    return ok(state.stored);
  };

  it("keeps the space typed at a word's end when the server stores the question trimmed", async () => {
    const state = { stored: changed(PROMPT, at(-DAY)) };
    const calls = renderLive(() => state.stored, { [`PATCH ${PATH}`]: normalising(state) });
    await userEvent.type(await question(), " des ");
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    await settle();
    expect(state.stored.items[0]).toMatchObject({ prompt: "Le rythme des" });
    await userEvent.type(await question(), "séances");
    expect(await question()).toHaveValue("Le rythme des séances");
    await waitFor(() => expect(patches(calls)).toHaveLength(2));
    expect(state.stored.items[0]).toMatchObject({ prompt: "Le rythme des séances" });
  });

  /** A survey whose first item is a text between questions, `markdown`, before the scale question. */
  const withIntro = (markdown: string, updatedAt = at(-DAY)) => {
    const base = changed(PROMPT, updatedAt);
    return { ...base, items: [{ id: "i", type: "intro" as const, markdown }, ...base.items] };
  };
  /** The intro's rich surface (a contenteditable named by the field's label). */
  const introSurface = () => screen.getAllByRole("textbox", { name: "Text" })[0]!;
  /** The caret at the end of the intro's text, through the DOM selection ProseMirror reads. */
  const caretAtEnd = () => {
    const el = introSurface();
    el.focus();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last: Node | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) last = node;
    const range = document.createRange();
    range.setStart(last!, last!.textContent!.length);
    range.collapse(true);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  };
  /** Keys one at a time, ProseMirror reading each from the DOM before the next (jsdom has no input pipeline). */
  const typeSlowly = async (keys: string) => {
    for (const key of keys) {
      await userEvent.keyboard(key);
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    }
  };
  const introSent = (calls: { method: string; body: unknown }[]) =>
    patches(calls).map((b) => (b.items as unknown as { type: string; markdown?: string }[] | undefined)?.find((i) => i.type === "intro")?.markdown);

  it("opens a hand-written intro in the markdown field without saving it", async () => {
    const OWNER = "Merci de répondre à **Quiz, la plateforme** avant vendredi.\n\n## Votre usage\n\nVos réponses restent « anonymes ».\n\n* un point\n* un autre\n";
    const calls = renderLive(() => withIntro(OWNER));
    expect(await screen.findByRole("heading", { name: "Votre usage" })).toBeInTheDocument();
    expect(introSurface()).toHaveAttribute("contenteditable", "true");
    await act(() => new Promise((resolve) => setTimeout(resolve, 800)));
    expect(patches(calls)).toEqual([]);
    expect(screen.getAllByText("Saved").length).toBeGreaterThan(0);
    expect(screen.queryByText("Not saved")).toBeNull();
  });

  it("keeps the space typed at the intro's end when the server stores its save trimmed", async () => {
    const state = { stored: withIntro("Merci.") };
    const calls = renderLive(() => state.stored, { [`PATCH ${PATH}`]: normalising(state) });
    await screen.findByRole("heading", { name: /Retour sur le rythme/ });
    caretAtEnd();
    await typeSlowly(" de ");
    // The pause outlasts the save: what is stored is trimmed, the space typed stays on screen.
    await act(() => new Promise((resolve) => setTimeout(resolve, 800)));
    // The serializer itself sends no trailing space: nothing for the server to trim.
    expect(introSent(calls).at(-1)).toBe("Merci. de");
    expect(state.stored.items[0]).toMatchObject({ markdown: "Merci. de" });
    await typeSlowly("tout");
    await waitFor(() => expect(introSent(calls).at(-1)).toContain("tout"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(introSurface()).toHaveTextContent("Merci. de tout");
    expect(state.stored.items[0]).toMatchObject({ markdown: "Merci. de tout" });
  });

  it("keeps the space typed at the end of the intro's source when the server stores it trimmed", async () => {
    const state = { stored: withIntro("Merci.") };
    const calls = renderLive(() => state.stored, { [`PATCH ${PATH}`]: normalising(state) });
    await screen.findByRole("heading", { name: /Retour sur le rythme/ });
    await userEvent.click(screen.getAllByRole("button", { name: "Markdown source" })[0]!);
    const source = () => screen.getAllByRole("textbox", { name: "Text" })[0]!;
    await userEvent.type(source(), " de ");
    await waitFor(() => expect(introSent(calls).at(-1)).toBe("Merci. de "));
    await settle();
    expect(state.stored.items[0]).toMatchObject({ markdown: "Merci. de" });
    await userEvent.type(source(), "tout");
    expect(source()).toHaveValue("Merci. de tout");
    await waitFor(() => expect(state.stored.items[0]).toMatchObject({ markdown: "Merci. de tout" }));
  });

  it("keeps a new paragraph begun at the intro's end when the server stores the save trimmed", async () => {
    const state = { stored: withIntro("Merci.") };
    const calls = renderLive(() => state.stored, { [`PATCH ${PATH}`]: normalising(state) });
    await screen.findByRole("heading", { name: /Retour sur le rythme/ });
    caretAtEnd();
    await userEvent.keyboard("{Enter}");
    await act(() => new Promise((resolve) => setTimeout(resolve, 800)));
    await typeSlowly("Suite.");
    await waitFor(() => expect(introSent(calls).at(-1)).toMatch(/Suite\./));
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(introSurface().querySelectorAll("p")).toHaveLength(2);
    expect(state.stored.items[0]).toMatchObject({ markdown: "Merci.\n\nSuite." });
  });

  it("shows in the rich surface an intro changed elsewhere while the editor is clean, and sends nothing", async () => {
    let stored = withIntro("Merci.");
    const calls = renderLive(() => stored);
    expect(await screen.findByText("Merci.")).toBeInTheDocument();
    stored = withIntro("## Changé ailleurs\n\nPar l'assistant.", at(-1000));
    await refocus();
    expect(await screen.findByRole("heading", { name: "Changé ailleurs" })).toBeInTheDocument();
    expect(within(introSurface()).getByText("Par l'assistant.")).toBeInTheDocument();
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(patches(calls)).toEqual([]);
  });

  it("says an intro over its limit is not saved, and sends none of it", async () => {
    const calls = renderLive(() => withIntro("Merci."));
    await screen.findByRole("heading", { name: /Retour sur le rythme/ });
    await userEvent.click(screen.getAllByRole("button", { name: "Markdown source" })[0]!);
    const source = screen.getAllByRole("textbox", { name: "Text" })[0]!;
    fireEvent.change(source, { target: { value: "x".repeat(10_001) } });
    expect(await screen.findByText("At most 10000 characters (10001 now).")).toBeInTheDocument();
    expect(screen.getAllByText("Not saved").length).toBeGreaterThan(0);
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(patches(calls)).toEqual([]);
  });

  it("schedules nothing from a stale base: says so and shows the stored survey", async () => {
    let stored = changed(PROMPT, at(-DAY));
    const base = stored.updatedAt;
    const calls = renderLive(() => stored, {
      [`POST ${PATH}/schedule`]: () => {
        stored = changed("Changé par l'assistant", at(-1000));
        return fail(409, { error: "survey_stale", message: "stale" });
      },
    });
    expect(await question()).toHaveValue(PROMPT);
    await userEvent.click(screen.getByRole("button", { name: "Schedule" }));
    expect(await screen.findByText("This survey changed elsewhere: read it again before you schedule or publish it.")).toBeInTheDocument();
    await waitFor(async () => expect(await question()).toHaveValue("Changé par l'assistant"));
    expect(calls.filter((c) => c.method === "POST")).toEqual([expect.objectContaining({ url: `${PATH}/schedule`, body: { updatedAt: base } })]);
    expect(screen.getByRole("button", { name: "Schedule" })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(calls.filter((c) => c.method === "PATCH")).toEqual([]);
  });
});
