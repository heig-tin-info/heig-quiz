import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StudentSurvey, SurveyAnswerSet, SurveyItem } from "@quiz/contracts";

import { at, DAY } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders, type RecordedCall, type Reply } from "../test/render";
import { GRID_MIN_PX } from "./ScaleGrid";
import { StudentSurveyPage } from "./StudentSurveyPage";

/*
 * The student's answering screen (ADR-153 §4–§10, F-SURV-15): each change
 * saved as it is made, Send after the autosave settled, a required item
 * missing said at the item and above Send, a sent set changed until the
 * close, a staff member's preview and an impersonation that write nothing,
 * and a closed survey read-only.
 */

const ID = "0190d3c4-0000-7000-8000-00000000b601";
const PATH = `/app/api/student/surveys/${ID}`;

const ITEMS: SurveyItem[] = [
  { id: "welcome", type: "intro", markdown: "Thank you for your time." },
  { id: "pace", type: "scale", prompt: "The pace", preset: "pace", comment: true, notApplicable: true, required: true },
  { id: "remarks", type: "text", prompt: "Anything else?", maxLength: 500, required: false },
];

function survey(over: Partial<StudentSurvey> = {}): StudentSurvey {
  return {
    id: ID,
    classroomId: "r1",
    classroomName: "PRG1-2026",
    title: "Mid-term feedback",
    state: "open",
    opensAt: at(-DAY),
    closesAt: at(3 * DAY),
    sent: false,
    started: false,
    reader: "student",
    comments: "picked",
    items: ITEMS,
    answers: {},
    canAnswer: true,
    ...over,
  };
}

/** The page on `read`; a write answers the set it carries, or `put` / `post`. A PUT waits for `release()` when `hold` is set. */
function renderPage(read: StudentSurvey, { put, post, hold = false, strict = false }: { put?: Reply; post?: Reply; hold?: boolean; strict?: boolean } = {}) {
  const echo = (sent: boolean) => (call: RecordedCall) =>
    ok({ ...read, sent: read.sent || sent, started: !(read.sent || sent), answers: (call.body as { answers: SurveyAnswerSet }).answers });
  const { calls, fetchMock } = mockFetch({
    [`GET ${PATH}`]: ok(read),
    [`PUT ${PATH}/answers`]: put ?? echo(false),
    [`POST ${PATH}/send`]: post ?? echo(true),
  });
  let release = () => {};
  if (hold) {
    const gate = new Promise<void>((resolve) => (release = resolve));
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init = {}) => {
      if (init.method === "PUT") await gate;
      return answer(input, init);
    });
  }
  const page = <StudentSurveyPage id={ID} navigate={vi.fn()} />;
  renderWithProviders(strict ? <StrictMode>{page}</StrictMode> : page);
  /** Whether a request of `method` left the page, answered or not. */
  const left = (method: string) => fetchMock.mock.calls.filter(([, init]) => init?.method === method).length;
  return { calls, left, release: () => release(), fetchMock };
}

const writes = (calls: RecordedCall[], method: "PUT" | "POST") => calls.filter((c) => c.method === method && c.url.startsWith(PATH));
const sendButton = () => screen.findByRole("button", { name: "Send" });

/** An intro as the markdown field's toolbar writes it: a heading 1, italic, a literal star the serializer escapes, inline math. */
const RICH_INTRO = "# Le cours\n\nUn texte *en italique*, 5 \\* 3 et $x^2$.";

/** That intro rendered, not shown raw: within `scope`. */
function expectRichIntro(scope: HTMLElement) {
  expect(within(scope).getByRole("heading", { level: 1, name: "Le cours" })).toBeInTheDocument();
  expect(scope.querySelector("em")).toHaveTextContent("en italique");
  expect(scope.querySelector(".katex")).not.toBeNull();
  expect(scope.textContent).toContain("5 * 3");
  for (const raw of ["# Le cours", "*en italique*", "\\*", "$x^2$"]) expect(scope.textContent).not.toContain(raw);
}

describe("the student's answering screen", () => {
  it("renders an intro written with the markdown field's toolbar, never its source", async () => {
    renderPage(survey({ items: [{ id: "welcome", type: "intro", markdown: RICH_INTRO }, ...ITEMS.slice(1)] }));
    // Inside one `waitFor`: the view's HTML is set again once the labels load.
    await waitFor(() => expectRichIntro(screen.getByRole("heading", { level: 1, name: "Le cours" }).closest<HTMLElement>(".md-body")!));
  });

  it("shows the notice before the first item, with the survey's comments setting", async () => {
    renderPage(survey());
    expect(await screen.findByText(/Your answers are anonymous/)).toBeInTheDocument();
    expect(screen.getByText(/The comments the teaching team picks may be shown to the class/)).toBeInTheDocument();
    expect(screen.getByText(/an unusual combination, like the wording of a comment/)).toBeInTheDocument();
  });

  it("writes nothing on opening, its effects run twice (strict mode)", async () => {
    const { left } = renderPage(survey({ answers: { pace: { point: 2 } } }), { strict: true });
    expect(await screen.findByRole("radio", { name: "A little too slow" })).toBeChecked();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(left("PUT")).toBe(0);
  });

  it("saves a chosen point as the student goes, and a comment with it", async () => {
    const { calls } = renderPage(survey());
    await userEvent.click(await screen.findByRole("radio", { name: "About right" }));
    await waitFor(() => expect(writes(calls, "PUT")).toHaveLength(1));
    expect(writes(calls, "PUT")[0]!.body).toEqual({ answers: { pace: { point: 3 } } });
    await userEvent.type(screen.getByRole("textbox", { name: /Comment/ }), "ok");
    await waitFor(() => expect(writes(calls, "PUT").at(-1)!.body).toEqual({ answers: { pace: { point: 3, comment: "ok" } } }));
  });

  it("ticks Not applicable in place of the point, and clears the answer", async () => {
    const { calls } = renderPage(survey({ answers: { pace: { point: 2 } } }));
    expect(await screen.findByRole("radio", { name: "A little too slow" })).toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Not applicable" }));
    expect(screen.getByRole("radio", { name: "A little too slow" })).not.toBeChecked();
    await waitFor(() => expect(writes(calls, "PUT").at(-1)?.body).toEqual({ answers: { pace: { notApplicable: true } } }));
    await userEvent.click(screen.getByRole("button", { name: "Clear my answer" }));
    await waitFor(() => expect(writes(calls, "PUT").at(-1)?.body).toEqual({ answers: {} }));
  });

  it("draws a scale as five points, one chosen at a time, and Clear my answer on the item's header line", async () => {
    renderPage(survey({ answers: { pace: { point: 2 } } }));
    const chosen = await screen.findByRole("radio", { name: "A little too slow" });
    const card = chosen.closest("article")!;
    const points = within(card).getAllByRole("radio");
    expect(points.map((p) => p.closest("label")!.textContent)).toEqual([
      "Much too slow",
      "A little too slow",
      "About right",
      "A little too fast",
      "Much too fast",
    ]);
    expect(points.filter((p) => (p as HTMLInputElement).checked)).toEqual([chosen]);
    // The header line, before the question: "Question 1", then the clear.
    const clear = within(card).getByRole("button", { name: "Clear my answer" });
    expect(clear).toHaveAccessibleDescription("The pace");
    // The item is required: each radio says so, entering the group.
    for (const p of points) expect(p).toBeRequired();
    const legend = within(card).getByText("The pace");
    expect(clear.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(within(card).getByRole("radio", { name: "Much too fast" }));
    expect(points.filter((p) => (p as HTMLInputElement).checked).map((p) => p.closest("label")!.textContent)).toEqual(["Much too fast"]);
    // Cleared, the focus goes back to the first point and the clear goes.
    await userEvent.click(clear);
    expect(points.some((p) => (p as HTMLInputElement).checked)).toBe(false);
    expect(document.activeElement).toBe(points[0]);
    expect(within(card).queryByRole("button", { name: "Clear my answer" })).toBeNull();
  });

  it("never marks a point of a centered scale: the reading is the results', not the student's", async () => {
    const labels = ["Far too little", "Too little", "Just right", "Too much", "Far too much"];
    const custom = (id: string, reading: "centered" | "diverging"): SurveyItem => ({
      id,
      type: "scale",
      prompt: id,
      preset: "custom",
      labels,
      reading,
      comment: false,
      notApplicable: false,
      required: false,
    });
    renderPage(survey({ items: [custom("centered", "centered"), custom("diverging", "diverging")] }));
    await screen.findAllByRole("radio", { name: "Just right" });
    /** Each point as drawn: its checked state, its words, and the classes of the label and of everything in it. */
    const drawn = (prompt: string) =>
      within(screen.getByText(prompt).closest("fieldset")!)
        .getAllByRole("radio")
        .map((radio) => {
          const label = radio.closest("label")!;
          return {
            checked: (radio as HTMLInputElement).checked,
            text: label.textContent,
            classes: [label, ...label.querySelectorAll("*")].map((el) => el.getAttribute("class")),
          };
        });
    const centered = drawn("centered");
    expect(centered.map((p) => p.text)).toEqual(labels);
    expect(centered).toEqual(drawn("diverging"));
    // The middle is drawn like its neighbours, but for the line's ends.
    expect(centered[2]!.classes).toEqual(centered[1]!.classes);
  });

  it("says a required single choice to a screen reader, never on each box of several", async () => {
    const options = [
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ];
    renderPage(
      survey({
        items: [
          { id: "one", type: "choice", prompt: "One", multiple: false, options, other: true, required: true },
          { id: "many", type: "choice", prompt: "Many", multiple: true, options, other: false, required: true },
        ],
      }),
    );
    await screen.findAllByRole("radio");
    for (const radio of screen.getAllByRole("radio")) expect(radio).toBeRequired();
    for (const box of screen.getAllByRole("checkbox")) expect(box).not.toBeRequired();
  });

  it("draws a chosen face in ink on its disc, never in the accent", async () => {
    renderPage(survey({ items: [{ id: "mood", type: "scale", prompt: "Mood", preset: "faces", comment: false, notApplicable: false, required: false }], answers: { mood: { point: 4 } } }));
    expect(await screen.findByRole("radio", { name: "Rather good" })).toBeChecked();
    const card = screen.getByText("Mood").closest("article")!;
    const classes = [...card.querySelectorAll("[class]")].map((el) => el.getAttribute("class")!);
    expect(classes.some((c) => /text-accent\b/.test(c))).toBe(false);
    expect(classes.some((c) => c.includes("group-has-[:checked]/point:text-fg"))).toBe(true);
  });

  it("sends once the write in flight has landed, with what the screen shows", async () => {
    const { calls, left, release } = renderPage(survey(), { hold: true });
    await userEvent.click(await screen.findByRole("radio", { name: "Much too fast" }));
    await userEvent.click(await sendButton());
    // The autosave's PUT is on the wire, its answer held: the send waits.
    await waitFor(() => expect(left("PUT")).toBe(1));
    expect(left("POST")).toBe(0);
    release();
    await waitFor(() => expect(writes(calls, "POST")).toHaveLength(1));
    expect(writes(calls, "POST")[0]!.body).toEqual({ answers: { pace: { point: 5 } } });
    expect(await screen.findByText("Answers sent")).toBeInTheDocument();
    expect(screen.getByText("Each change is saved as you go.")).toBeInTheDocument();
    // Sent, there is nothing more to send: changes are saved into the sent set.
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("sends nothing when the save before it failed on the network", async () => {
    const { fetchMock, left } = renderPage(survey());
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init = {}) => {
      if (init.method === "PUT") throw new TypeError("Failed to fetch");
      return answer(input, init);
    });
    await userEvent.click(await screen.findByRole("radio", { name: "About right" }));
    await userEvent.click(await sendButton());
    await waitFor(() => expect(left("PUT")).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(0));
    expect(left("POST")).toBe(0);
    expect(screen.queryByText("Answers sent")).toBeNull();
  });

  it("sends once on a double click, the flush included", async () => {
    const { calls, left, release } = renderPage(survey(), { hold: true });
    await userEvent.click(await screen.findByRole("radio", { name: "About right" }));
    await userEvent.dblClick(await sendButton());
    await waitFor(() => expect(left("PUT")).toBe(1));
    release();
    await waitFor(() => expect(writes(calls, "POST")).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(left("POST")).toBe(1);
  });

  it("stops a send on the first required item left unanswered, and says so there", async () => {
    const { calls } = renderPage(survey());
    await userEvent.click(await sendButton());
    expect(await screen.findByText("This question needs an answer.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Not sent: 1 required question has no answer.");
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Much too slow" }));
    expect(writes(calls, "POST")).toHaveLength(0);
    // Answered, the item's error goes.
    await userEvent.click(screen.getByRole("radio", { name: "About right" }));
    expect(screen.queryByText("This question needs an answer.")).toBeNull();
  });

  it("marks a missing item by its own rule, never its section's card", async () => {
    renderPage(survey());
    await userEvent.click(await sendButton());
    await screen.findByText("This question needs an answer.");
    const item = screen.getByText("The pace").closest("article")!;
    expect(item.className).toMatch(/before:bg-danger/);
    expect(item.closest("ol")!.className).not.toMatch(/danger/);
    // The item that is not missing has no rule.
    expect(screen.getByText("Anything else?").closest("article")!.className).not.toMatch(/danger/);
  });

  it("puts the items of a section in one card named by its intro, an intro between two sections, outside both", async () => {
    renderPage(
      survey({
        items: [
          { id: "pace", type: "scale", prompt: "The pace", preset: "pace", comment: false, notApplicable: false, required: false },
          { id: "remarks", type: "text", prompt: "Anything else?", maxLength: 500, required: false },
          { id: "labs", type: "intro", markdown: "About the labs." },
          { id: "lab", type: "text", prompt: "The labs?", maxLength: 500, required: false },
        ],
      }),
    );
    await screen.findByText("About the labs.");
    // Before any intro, the card is "Questions"; after one, it is named by its intro.
    const first = screen.getByRole("list", { name: "Questions" });
    const second = screen.getByRole("list", { name: "About the labs." });
    expect(within(first).getAllByRole("listitem")).toHaveLength(2);
    expect(within(first).getByText("The pace")).toBeInTheDocument();
    expect(within(second).getByRole("textbox", { name: "The labs?" })).toBeInTheDocument();
    expect(screen.getByText("About the labs.").closest("ol")).toBeNull();
  });

  it("says the server's missing items at the items, when the send is refused", async () => {
    renderPage(survey({ answers: { pace: { point: 1 } } }), { post: fail(422, { error: "missing_required", message: "missing", items: ["pace"] }) });
    await userEvent.click(await sendButton());
    expect(await screen.findByText("This question needs an answer.")).toBeInTheDocument();
  });

  it("keeps a sent set changeable until the close, and says where a refused save stopped", async () => {
    const { calls } = renderPage(survey({ sent: true, answers: { pace: { point: 3 } } }), {
      put: fail(422, { error: "missing_required", message: "missing", items: ["pace"] }),
    });
    expect(await screen.findByText("Answers sent")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear my answer" }));
    await waitFor(() => expect(writes(calls, "PUT")).toHaveLength(1));
    expect(await screen.findByText("This question needs an answer.")).toBeInTheDocument();
    expect(screen.getByText(/Your sent answers stay as they were/)).toBeInTheDocument();
  });

  it("turns read-only when the server says the survey closed meanwhile", async () => {
    renderPage(survey({ answers: { pace: { point: 3 } } }), { post: fail(410, { error: "survey_closed", message: "closed" }) });
    await userEvent.click(await sendButton());
    expect((await screen.findAllByText(/The survey closed meanwhile/)).length).toBeGreaterThan(0);
    expect(screen.getByRole("radio", { name: "About right" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("lets a staff member's preview click through, saves nothing and holds Send with its reason", async () => {
    const { calls } = renderPage(survey({ reader: "preview", sent: null, started: null, answers: null, canAnswer: false }));
    expect(await screen.findByText("Preview")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "About right" }));
    expect(screen.getByRole("radio", { name: "About right" })).toBeChecked();
    expect(await sendButton()).toBeDisabled();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(writes(calls, "PUT")).toHaveLength(0);
  });

  it("shows an impersonation whether the student sent, never the answers, every control off (§8)", async () => {
    renderPage(survey({ reader: "impersonation", sent: true, started: null, answers: null, canAnswer: false }));
    expect(await screen.findByText("Read only")).toBeInTheDocument();
    expect(screen.getByText("In read-only mode, the answers are not shown.")).toBeInTheDocument();
    expect(screen.getByText("sent")).toBeInTheDocument();
    // "Each change is saved as you go" is the student's, untrue to a read-only reader.
    expect(screen.queryByText("Answers sent")).toBeNull();
    expect(screen.getByRole("radio", { name: "About right" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "About right" })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("announces a scheduled survey without its items", async () => {
    renderPage(survey({ state: "scheduled", opensAt: at(DAY), items: null, answers: null, canAnswer: false }));
    expect(await screen.findByText(/^Opens on/)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("says a closed survey is closed to a preview, never whether anyone sent", async () => {
    renderPage(survey({ reader: "preview", state: "closed", sent: null, started: null, items: null, answers: null, canAnswer: false }));
    expect(await screen.findByText("Survey closed")).toBeInTheDocument();
    expect(screen.queryByText(/sent before the close/)).toBeNull();
    expect(screen.queryByText(/^(sent|not sent)$/)).toBeNull();
  });

  it("holds Send on an open survey that no longer takes answers, and says why", async () => {
    renderPage(survey({ answers: { pace: { point: 3 } }, canAnswer: false }));
    const send = await sendButton();
    expect(send).toBeDisabled();
    await userEvent.hover(send.parentElement ?? send);
    expect((await screen.findAllByText("This survey no longer takes answers.")).length).toBeGreaterThan(0);
  });

  it("says a closed survey is closed, and whether the student sent", async () => {
    renderPage(survey({ state: "closed", sent: true, items: null, answers: null, canAnswer: false }));
    expect(await screen.findByText("Survey closed")).toBeInTheDocument();
    expect(screen.getByText("Your answers were sent before the close.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });
});

describe("consecutive scales on the same scale, as one grid (ADR-153 §3, amended 2026-12-14)", () => {
  const statement = (id: string, prompt: string, required = false): SurveyItem => ({
    id,
    type: "scale",
    prompt,
    preset: "agreement",
    comment: false,
    notApplicable: true,
    required,
  });
  const GRID: SurveyItem[] = [
    { id: "welcome", type: "intro", markdown: "Your use of the platform." },
    statement("complex", "I found it needlessly complex.", true),
    statement("easy", "I found it easy to use.", true),
    statement("help", "I would need help to use it."),
  ];
  const COLUMNS = ["Strongly disagree", "Rather disagree", "Neither agree nor disagree", "Rather agree", "Strongly agree"];
  /** The row of `prompt`: its radio group. */
  const rowGroup = (prompt: string) => screen.getByRole("radiogroup", { name: prompt });

  /** jsdom lays nothing out: the grid's box reports the width it is given here. */
  let width = GRID_MIN_PX;
  beforeEach(() => {
    width = GRID_MIN_PX;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  });
  afterEach(() => vi.restoreAllMocks());

  it("draws one radio group per row, named by its prompt, each radio named by its column alone", async () => {
    renderPage(survey({ items: GRID }));
    const easy = await screen.findByRole("radiogroup", { name: "I found it easy to use." });
    expect(screen.getAllByRole("radiogroup")).toHaveLength(3);
    const radios = within(easy).getAllByRole("radio");
    expect(radios).toHaveLength(5);
    radios.forEach((radio, i) => expect(radio).toHaveAccessibleName(COLUMNS[i]));
    for (const radio of radios) expect(radio).toBeRequired();
    // One name per row: the radios of two rows do not share a group.
    expect(new Set(screen.getAllByRole("radio", { name: "Rather agree" }).map((r) => r.getAttribute("name"))).size).toBe(3);
    // Not applicable is a column of its own, named with the row's prompt.
    expect(screen.getByRole("checkbox", { name: "Not applicable I found it easy to use." })).toBeInTheDocument();
  });

  it("saves a row's point, offers its own clear while it is answered, and clears that row only", async () => {
    const { calls } = renderPage(survey({ items: GRID, answers: { complex: { point: 2 } } }));
    const complex = await screen.findByRole("radiogroup", { name: "I found it needlessly complex." });
    expect(screen.queryByRole("button", { name: "Clear my answer to question 2" })).toBeNull();
    await userEvent.click(within(rowGroup("I found it easy to use.")).getByRole("radio", { name: "Strongly agree" }));
    await waitFor(() => expect(writes(calls, "PUT").at(-1)?.body).toEqual({ answers: { complex: { point: 2 }, easy: { point: 5 } } }));
    await userEvent.click(screen.getByRole("button", { name: "Clear my answer to question 1" }));
    await waitFor(() => expect(writes(calls, "PUT").at(-1)?.body).toEqual({ answers: { easy: { point: 5 } } }));
    expect(document.activeElement).toBe(within(complex).getAllByRole("radio")[0]);
    expect(screen.getByRole("button", { name: "Clear my answer to question 2" })).toBeInTheDocument();
  });

  it("marks a missing row on its own and puts the reader on its first point", async () => {
    renderPage(survey({ items: GRID, answers: { complex: { point: 4 } } }));
    await userEvent.click(await sendButton());
    expect(await screen.findByText("This question needs an answer.")).toBeInTheDocument();
    const easy = rowGroup("I found it easy to use.");
    expect(document.activeElement).toBe(within(easy).getAllByRole("radio")[0]);
    expect(easy).toHaveAccessibleDescription("Required This question needs an answer.");
    // Said once, by the group: not again by each radio.
    expect(within(easy).getAllByRole("radio")[0]).not.toHaveAttribute("aria-describedby");
    // The row takes its own rule; the section's card is not marked.
    expect(easy.closest(`[id^="survey-item-"]`)!.className).toMatch(/before:bg-danger/);
    expect(easy.closest("ol")!.className).not.toMatch(/danger/);
  });

  it("gives the focus back to the same item's same control when the window crosses its width", async () => {
    const resized: (() => void)[] = [];
    const Stub = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        resized.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      renderPage(survey({ items: GRID }));
      within(await screen.findByRole("radiogroup", { name: "I found it easy to use." }))
        .getByRole("radio", { name: "Rather agree" })
        .focus();
      width = GRID_MIN_PX - 1;
      act(() => resized.forEach((callback) => callback()));
      expect(screen.queryAllByRole("radiogroup")).toHaveLength(0);
      const easy = screen.getByText("I found it easy to use.").closest("fieldset")!;
      expect(document.activeElement).toBe(within(easy).getAllByRole("radio")[3]);
    } finally {
      globalThis.ResizeObserver = Stub;
    }
  });

  it("falls back to one réglette per item below its width", async () => {
    width = GRID_MIN_PX - 1;
    renderPage(survey({ items: GRID }));
    await screen.findByText("I found it easy to use.");
    expect(screen.queryAllByRole("radiogroup")).toHaveLength(0);
    expect(screen.getByText("I found it easy to use.").closest("legend")).not.toBeNull();
    expect(screen.getAllByRole("article")).toHaveLength(3);
    // Ordinary items of the section's one card.
    const card = screen.getByRole("list", { name: "Your use of the platform." });
    for (const item of screen.getAllByRole("article")) expect(card).toContainElement(item);
  });

  it("is a block of its section's card, beside the section's other items, with no card of its own", async () => {
    const text: SurveyItem = { id: "more", type: "text", prompt: "Anything else?", maxLength: 500, required: false };
    renderPage(survey({ items: [...GRID, text] }));
    await screen.findByRole("radiogroup", { name: "I found it easy to use." });
    const card = screen.getByRole("list", { name: "Your use of the platform." });
    const [grid, other] = within(card).getAllByRole("listitem");
    expect(within(grid!).getAllByRole("radiogroup")).toHaveLength(3);
    expect(within(other!).getByRole("textbox", { name: "Anything else?" })).toBeInTheDocument();
    // The grid draws no card: its only `article` would be its own.
    expect(within(grid!).queryAllByRole("article")).toHaveLength(0);
  });
});
