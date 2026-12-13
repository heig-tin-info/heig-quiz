import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { SurveyComments, SurveyDetail, SurveyItem, SurveyResults } from "@quiz/contracts";

import { at, DAY, makeClassroomDetail, makeCourseSummary } from "../test/fixtures";
import { fail, mockFetch, ok, renderWithProviders, type RouteHandler } from "../test/render";
import { SurveyPage } from "./SurveyPage";

/*
 * A closed survey's results on the staff's page (ADR-153 §16–§20,
 * F-SURV-09, F-SURV-10, F-SURV-22..24): every state of the results — loading,
 * nobody, under the minimum, an error, the results —, the
 * marks of the free texts by the comments setting, and the page's Present
 * and Export only when there is something to show.
 */

const ID = "0190d3c4-0000-7000-8000-00000000a601";
const PATH = `/app/api/surveys/${ID}`;
const T1 = "0190d3c4-0000-7000-8000-000000000001";
const T2 = "0190d3c4-0000-7000-8000-000000000002";
const T3 = "0190d3c4-0000-7000-8000-000000000003";

const ITEMS: SurveyItem[] = [
  { id: "hello", type: "intro", markdown: "Merci." },
  { id: "labs", type: "scale", prompt: "Les laboratoires aident", preset: "agreement", comment: true, notApplicable: true, required: false },
  { id: "pace", type: "scale", prompt: "Le rythme", preset: "pace", comment: false, notApplicable: false, required: false },
  {
    id: "topics",
    type: "choice",
    prompt: "Quels sujets revoir ?",
    multiple: true,
    options: [
      { id: "ptr", label: "Pointeurs" },
      { id: "rec", label: "Récursivité" },
    ],
    other: true,
    required: false,
  },
  { id: "remarks", type: "text", prompt: "Une remarque ?", maxLength: 1000, required: false },
];

function survey(comments: SurveyComments = "picked", items: SurveyItem[] = ITEMS): SurveyDetail {
  return {
    id: ID,
    classroomId: "r1",
    title: "Début de semestre",
    state: "closed",
    comments,
    opensAt: at(-9 * DAY),
    closesAt: at(-DAY),
    createdAt: at(-10 * DAY),
    updatedAt: at(-DAY),
    items,
    participation: { sent: 12, seats: 20 },
  };
}

const counted = (count: number, base: number) => ({ count, share: count / base });

function results(shown: { [id: string]: boolean } = {}): SurveyResults {
  return {
    responses: 12,
    items: [
      {
        itemId: "labs",
        answered: 11,
        tally: { type: "scale", reading: "diverging", points: [1, 2, 2, 4, 1].map((n) => counted(n, 10)), notApplicable: 1 },
      },
      { itemId: "pace", answered: 3, tally: null },
      {
        itemId: "topics",
        answered: 10,
        tally: { type: "choice", options: [{ optionId: "ptr", ...counted(7, 10) }, { optionId: "rec", ...counted(4, 10) }], other: counted(2, 10) },
      },
      { itemId: "remarks", answered: 2, tally: null },
    ],
    texts: [
      { id: T1, itemId: "labs", text: "Les énoncés sont clairs.", answer: { point: 4 }, shown: shown[T1] ?? false },
      { id: T2, itemId: "remarks", text: "Merci pour les corrigés.", answer: null, shown: shown[T2] ?? true },
      { id: T3, itemId: "remarks", text: "Plus d'exercices.", answer: null, shown: shown[T3] ?? false },
    ],
  };
}

function renderPage(detail: SurveyDetail, reply: RouteHandler, routes: Record<string, RouteHandler> = {}) {
  const navigate = vi.fn();
  const { calls } = mockFetch({
    [`GET ${PATH}`]: ok(detail),
    [`GET ${PATH}/results`]: reply,
    // No model: the AI analysis (§22) is absent, its own file says the rest.
    [`GET ${PATH}/analysis`]: ok({ offer: "llm_off", runningSince: null, failure: null, analysis: null }),
    [`GET ${PATH}/synthesis`]: ok({ offer: "llm_off", runningSince: null, failure: null, synthesis: null }),
    "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
    "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    ...routes,
  });
  renderWithProviders(<SurveyPage id={ID} navigate={navigate} />);
  return { calls, navigate };
}

describe("the results of a closed survey", () => {
  it("draws each question in the survey's order, with Present as the primary and the export as a menu", async () => {
    const { navigate } = renderPage(survey(), ok(results()));
    const section = await screen.findByRole("region", { name: "Results" });
    expect(within(section).getByText("Les laboratoires aident")).toBeInTheDocument();
    // The diverging scale: its three ends, its five points, Not applicable and No answer apart.
    expect(within(section).getByText("Points 1 and 2")).toBeInTheDocument();
    expect(within(section).getByText("Strongly agree")).toBeInTheDocument();
    expect(within(section).getByText("Shares of the 10 answers on a point.")).toBeInTheDocument();
    // An item under its own minimum says its count and nothing else.
    expect(within(section).getByText("Answers: 3. Too few placed on the scale to show the distribution.")).toBeInTheDocument();
    expect(within(section).queryByText("About right")).toBeNull();
    // A choice: its options then Other, over the respondents.
    expect(within(section).getByText("Pointeurs")).toBeInTheDocument();
    expect(within(section).getByText(/Several options possible: the total may pass 100%/)).toBeInTheDocument();
    // A text keeps the answer the server gave it, and nothing else.
    expect(within(within(section).getByRole("region", { name: "Comments" })).getByText("Rather agree")).toBeInTheDocument();
    // The questions are not listed a second time.
    expect(screen.queryByText("Frozen since the opening.")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Present" }));
    expect(navigate).toHaveBeenCalledWith({ view: "surveyPresentation", id: ID });
    await userEvent.click(screen.getByRole("button", { name: /Export/ }));
    const links = screen.getAllByRole("menuitem").map((a) => a.getAttribute("href"));
    expect(links).toEqual([`${PATH}/responses.csv`, `${PATH}/responses.json`, `${PATH}/texts.csv`, `${PATH}/texts.json`]);
  });

  it("says when nobody answered, and offers nothing to present or export", async () => {
    renderPage(survey(), ok({ responses: 0, items: [], texts: [] }));
    expect(await screen.findByText("No responses")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Present" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
  });

  it("shows the count alone under the minimum, with why, and the questions as they were asked", async () => {
    renderPage(survey(), ok({ responses: 4, items: [], texts: [] }));
    expect(await screen.findByText("Too few responses")).toBeInTheDocument();
    expect(screen.getByText("Under 5 responses, only their number is shown.")).toBeInTheDocument();
    expect(screen.queryByText("Points 1 and 2")).toBeNull();
    expect(screen.queryByRole("button", { name: "Present" })).toBeNull();
    expect(screen.getByText("Frozen since the opening.")).toBeInTheDocument();
  });

  it("says the results could not be loaded and asks again", async () => {
    let failing = true;
    const { calls } = renderPage(survey(), () => (failing ? fail(500, { error: "boom", message: "Server down" }) : ok(results())));
    expect(await screen.findByText("The results could not be loaded")).toBeInTheDocument();
    failing = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("region", { name: "Results" })).toBeInTheDocument();
    expect(calls.filter((c) => c.url === `${PATH}/results`).length).toBeGreaterThan(1);
  });

  it("shows a skeleton while the results load", async () => {
    mockFetch({
      [`GET ${PATH}`]: ok(survey()),
      "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
      "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    });
    const answered = globalThis.fetch;
    // The results never arrive.
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith("/results") ? new Promise<Response>(() => {}) : answered(input, init),
    );
    renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
    await screen.findByRole("heading", { name: /Début de semestre/ });
    await waitFor(() => expect(document.querySelector("[aria-busy]")).not.toBeNull());
    expect(screen.queryByRole("button", { name: "Present" })).toBeNull();
  });

  it("asks no results of a survey that is still open", async () => {
    const { calls } = renderPage({ ...survey(), state: "open", closesAt: at(DAY) }, ok(results()));
    expect(await screen.findByText("12 of 20")).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith("/results"))).toBe(false);
    expect(screen.queryByRole("region", { name: "Results" })).toBeNull();
  });
});

describe("the marks of the free texts (§20)", () => {
  /** The server's reply to a mark: the results with that text turned. */
  const marking = (calls: { method: string; url: string; body: unknown }[]) => (call: { url: string; body: unknown }) => {
    calls.push({ method: "PUT", url: call.url, body: call.body });
    const textId = call.url.split("/").pop()!;
    return ok(results({ [textId]: (call.body as { shown: boolean }).shown }));
  };

  /** A moderation chip: one fixed name, the state in `aria-pressed`, its visible text saying the state. */
  const SHOWN = "Shown to the class";
  const chipIn = (region: HTMLElement, pressed: boolean) =>
    within(region)
      .getAllByRole("button", { name: SHOWN })
      .find((b) => b.getAttribute("aria-pressed") === String(pressed))!;

  it("under picked, turns a text shown, and back, its visible text saying its state", async () => {
    const puts: { method: string; url: string; body: unknown }[] = [];
    let current = results();
    renderPage(survey("picked"), () => ok(current), {
      [`PUT ${PATH}/texts/${T1}`]: (call) => {
        const reply = marking(puts)(call);
        current = reply.body as SurveyResults;
        return reply;
      },
    });
    expect(await screen.findByText("The class sees only the texts you show. They start hidden.")).toBeInTheDocument();
    const comments = screen.getByRole("region", { name: "Comments" });
    const chip = within(comments).getByRole("button", { name: SHOWN });
    expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(chip).toHaveTextContent("Hidden");
    await userEvent.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute("aria-pressed", "true"));
    expect(chip).toHaveTextContent("Shown to the class");
    await userEvent.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute("aria-pressed", "false"));
    expect(chip).toHaveTextContent("Hidden");
    expect(puts.map((p) => p.body)).toEqual([{ shown: true }, { shown: false }]);
    // The count of what the class sees, at a glance.
    expect(within(screen.getByRole("region", { name: "Answers" })).getByText("1 of 2 shown to the class")).toBeInTheDocument();
  });

  it("keeps both of two marks in flight when the first answers last", async () => {
    // The server's state, and the replies: each reply holds its own mark only, as it was read.
    let state = results();
    const replies: Record<string, () => void> = {};
    mockFetch({
      [`GET ${PATH}`]: ok(survey("picked")),
      "GET /app/api/classrooms/r1": ok(makeClassroomDetail()),
      "GET /app/api/courses": ok([makeCourseSummary({ myRole: "owner" })]),
    });
    const answered = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `${PATH}/results`) return Promise.resolve(new Response(JSON.stringify(state), { status: 200 }));
      if (init?.method === "PUT") {
        const textId = url.split("/").pop()!;
        const shown = (JSON.parse(String(init.body)) as { shown: boolean }).shown;
        state = { ...state, texts: state.texts.map((x) => (x.id === textId ? { ...x, shown } : x)) };
        const own = results({ [textId]: shown, [T2]: true });
        return new Promise<Response>((resolve) => {
          replies[textId] = () => resolve(new Response(JSON.stringify(own), { status: 200 }));
        });
      }
      return answered(input, init);
    });
    renderWithProviders(<SurveyPage id={ID} navigate={vi.fn()} />);
    const comments = await screen.findByRole("region", { name: "Comments" });
    const answers = screen.getByRole("region", { name: "Answers" });
    const first = chipIn(comments, false);
    const second = chipIn(answers, false);
    await userEvent.click(first);
    await userEvent.click(second);
    // Both in flight: both held.
    expect(first).toBeDisabled();
    expect(second).toBeDisabled();
    replies[T3]!();
    await waitFor(() => expect(second).toBeEnabled());
    replies[T1]!();
    // The first's reply knows nothing of the second: the results are read again, and both stand.
    await waitFor(() => expect(first).toHaveAttribute("aria-pressed", "true"));
    await waitFor(() => expect(within(answers).getAllByRole("button", { name: SHOWN }).map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "true"]));
    expect(within(answers).queryByText("Hidden")).toBeNull();
  });

  it("under all, every text can be hidden", async () => {
    renderPage(survey("all"), ok(results({ [T1]: true, [T3]: true })));
    expect(await screen.findByText("The class sees every text you do not hide.")).toBeInTheDocument();
    const chips = screen.getAllByRole("button", { name: SHOWN });
    expect(chips.map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "true", "true"]);
    expect(chips.map((c) => c.textContent)).toEqual([SHOWN, SHOWN, SHOWN]);
  });

  it("under never, says what the setting does and offers no mark", async () => {
    renderPage(survey("never"), ok(results({ [T2]: false })));
    expect(await screen.findByText("The class sees no text: the presentation shows the figures only.")).toBeInTheDocument();
    expect(screen.getByText("Merci pour les corrigés.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: SHOWN })).toBeNull();
    expect(screen.queryByText("Hidden")).toBeNull();
  });

  it("says a refused mark in its own words", async () => {
    renderPage(survey("picked"), ok(results()), {
      [`PUT ${PATH}/texts/${T1}`]: fail(409, { error: "comments_never", message: "never" }),
    });
    const comments = await screen.findByRole("region", { name: "Comments" });
    await userEvent.click(within(comments).getByRole("button", { name: SHOWN }));
    expect(await screen.findByText("This survey shows no text to the class.")).toBeInTheDocument();
  });
});
