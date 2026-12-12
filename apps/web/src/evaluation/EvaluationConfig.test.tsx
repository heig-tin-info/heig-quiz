import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EvaluationDetail, GradebookColumnSettings } from "@quiz/contracts";

import { PAGE_SIZE } from "../pool/filters";
import { makeClassroomDetail, makeRosterEntry } from "../test/fixtures";
import {
  EVALUATION_ID,
  id,
  makeEvaluationDetail,
  makeItemRow,
} from "../test/live-fixtures";
import { labelIssues } from "../test/labels";
import {
  fail,
  mockFetch,
  noContent,
  ok,
  renderWithProviders,
  type RouteHandler,
} from "../test/render";
import { isoDateTime } from "../ui";
import { EvaluationConfig } from "./EvaluationConfig";

/*
 * The three-step flow of docs/spec/08 §8.2, asserted where it touches the
 * server: adding questions, choosing who drives the clock, and opening the waiting room.
 * Everything else on these screens is a control bound to `PATCH`, which the
 * clock tests cover once for all of them.
 */

const CLASSROOM = id("classroom", 1);
const QUESTION = id("question", 7);
/** The evaluation's gradebook column, from the draft on (ADR-131 §13). */
const URL_COLUMN = `/app/api/classrooms/${CLASSROOM}/gradebook/columns/evaluation/${EVALUATION_ID}`;
const columnSettings = (over: Partial<GradebookColumnSettings> = {}): GradebookColumnSettings => ({
  weight: 100,
  counts: true,
  componentId: null,
  released: false,
  meanPublished: false,
  components: [],
  ...over,
});

function routes(
  detail = makeEvaluationDetail(),
  extra: Record<string, RouteHandler> = {},
): Record<string, RouteHandler> {
  return {
    [`GET /app/api/evaluations/${EVALUATION_ID}`]: ok(detail),
    [`GET /app/api/classrooms/${CLASSROOM}`]: ok(makeClassroomDetail({ id: CLASSROOM })),
    [`GET ${URL_COLUMN}`]: ok(columnSettings()),
    [`GET /app/api/evaluations/${EVALUATION_ID}/pools`]: ok([
      { id: id("pool", 1), name: "PRG1", visibility: "private", ownerId: "u", isPersonal: false, createdAt: detail.evaluation.createdAt, questionCount: 1 },
    ]),
    // The picker asks with the pool screen's own query string (FF-11).
    [`GET /app/api/pools/${id("pool", 1)}/questions?limit=${PAGE_SIZE}`]: ok({
      items: [
        {
          id: QUESTION,
          type: "mcq",
          internalName: "Pointer declaration",
          difficulty: 2,
          concepts: [],
          categoryId: null,
          latestNumber: 1,
          hasDraftChanges: false,
          keyless: false,
          review: null,
          updatedAt: detail.evaluation.createdAt,
          deprecated: false,
        },
      ],
      nextCursor: null,
      total: 1,
    }),
    ...extra,
  };
}

const navigate = vi.fn();

describe("EvaluationConfig", () => {
  it("adds questions from a pool through the picker sheet", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch(
      routes(makeEvaluationDetail({ items: [] }), {
        [`POST /app/api/evaluations/${EVALUATION_ID}/items`]: ok([makeItemRow(0)]),
      }),
    );
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=questions",
    });

    await user.click(await screen.findByRole("button", { name: /add questions/i }));
    const sheet = await screen.findByRole("dialog");
    await user.click(await within(sheet).findByRole("checkbox", { name: /pointer declaration/i }));
    await user.click(within(sheet).getByRole("button", { name: /add 1 question/i }));

    await waitFor(() =>
      expect(
        calls.find((c) => c.method === "POST" && c.url.endsWith("/items")),
      ).toMatchObject({ body: { questionIds: [QUESTION] } }),
    );
  });

  it("shows the stale badge and updates every stale item in one click", async () => {
    const user = userEvent.setup();
    const stale = makeItemRow(1, { versionNumber: 1, latestVersionNumber: 3 });
    const detail = makeEvaluationDetail({
      items: [makeItemRow(0), stale],
      staleItems: [stale.id],
    });
    const { calls } = mockFetch(
      routes(detail, {
        [`POST /app/api/evaluations/${EVALUATION_ID}/items/update-versions`]: ok([]),
      }),
    );
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=questions",
    });

    expect(await screen.findByText(/version 3 available/i)).toBeInTheDocument();
    // #85: the frozen version reads in a column of its own, the newer one beside it.
    const row = screen.getByText(stale.internalName).closest("li")!;
    expect(within(row).getByText("v1")).toBeInTheDocument();
    expect(within(row).getByText("v3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /update it/i }));
    await waitFor(() =>
      expect(calls.some((c) => c.url.endsWith("/items/update-versions"))).toBe(true),
    );
  });

  /*
   * ADR-086: one question, who drives the clock, and one switch, the limit.
   * Each writes the stored pair the table maps it to, and nothing else.
   */
  describe("who drives the clock (ADR-086)", () => {
    const withClock = (
      settings: { timing: "duration" | "deadline" | "manual"; lobby: "skip" | "manual" },
      over: { closesAt?: string | null; when?: "on_release" | "immediate" } = {},
    ) => {
      const base = makeEvaluationDetail().evaluation;
      return makeEvaluationDetail({
        evaluation: {
          ...base,
          mode: "exercise",
          settings: { ...base.settings, ...settings },
          closesAt: over.closesAt ?? null,
          feedbackPolicy: { ...base.feedbackPolicy, when: over.when ?? "on_release" },
        },
      });
    };
    const firstPatch = async (detail: ReturnType<typeof makeEvaluationDetail>, click: () => Promise<void>) => {
      const { calls } = mockFetch(routes(detail, { [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(detail) }));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      await click();
      await waitFor(() => expect(calls.find((c) => c.method === "PATCH")).toBeDefined());
      return calls.find((c) => c.method === "PATCH")!.body;
    };

    it("picking Scheduled keeps the limit and drops the waiting room", async () => {
      const user = userEvent.setup();
      const body = await firstPatch(withClock({ timing: "duration", lobby: "manual" }), async () => {
        await user.click(await screen.findByRole("button", { name: /^automatic/i }));
      });
      expect(body).toEqual({ settings: { timing: "duration", lobby: "skip" } });
    });

    it("turning the limit on in Live keeps the safety deadline, which then cuts the minutes", async () => {
      const future = new Date(Date.now() + 3_600_000).toISOString();
      const user = userEvent.setup();
      const body = await firstPatch(withClock({ timing: "manual", lobby: "manual" }, { closesAt: future }), async () => {
        await user.click(await screen.findByRole("switch", { name: /time limit per student/i }));
      });
      expect(body).toEqual({ settings: { timing: "duration", lobby: "manual" } });
    });

    it("shows a stored end of a Live evaluation with a limit, so it can be seen and cleared (ADR-086)", async () => {
      const future = new Date(Date.now() + 3_600_000).toISOString();
      const detail = withClock({ timing: "duration", lobby: "manual" }, { closesAt: future });
      const { calls } = mockFetch(routes(detail, { [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(detail) }));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      const user = userEvent.setup();
      const backstop = await screen.findByRole("button", { name: /^closes at the latest/i });
      expect(backstop).not.toHaveTextContent(/none/i);
      const minute = screen.getByRole("combobox", { name: "Closes at the latest, minutes" });
      // A stored minute off the five-minute step is shown exactly.
      expect(minute).toHaveValue(String(new Date(future).getMinutes()));
      expect(screen.getByLabelText(/^duration$/i)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /^remove$/i }));
      await waitFor(() =>
        expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ closesAt: null }),
      );
    });

    it("leaves an exercise's stored feedback alone when a waiting room comes (ADR-124)", async () => {
      const user = userEvent.setup();
      const body = await firstPatch(withClock({ timing: "deadline", lobby: "skip" }, { when: "immediate" }), async () => {
        await user.click(await screen.findByRole("button", { name: /^live/i }));
      });
      expect(body).toEqual({ settings: { timing: "manual", lobby: "manual" } });
    });

    it("writes each click of the Scheduled window at once, the ends that changed in one patch", async () => {
      const user = userEvent.setup();
      const base = makeEvaluationDetail().evaluation;
      const detail = makeEvaluationDetail({
        evaluation: {
          ...base,
          settings: { ...base.settings, timing: "deadline", lobby: "skip" },
          opensAt: new Date(2030, 2, 4, 8, 0).toISOString(),
          closesAt: new Date(2030, 2, 11, 18, 0).toISOString(),
        },
      });
      // The server answers with what it stored: the dates just written.
      const { calls } = mockFetch(
        routes(detail, {
          [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: (call) =>
            ok({ ...detail, evaluation: { ...detail.evaluation, ...(call.body as object) } }),
        }),
      );
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      const patches = () => calls.filter((c) => c.method === "PATCH").map((c) => c.body);
      // The first day past the last: both move, in one patch, at once.
      await user.click(await screen.findByRole("button", { name: /\b13 March 2030/ }));
      await waitFor(() =>
        expect(patches()).toEqual([
          { opensAt: new Date(2030, 2, 13, 8, 0).toISOString(), closesAt: new Date(2030, 2, 13, 18, 0).toISOString() },
        ]),
      );
      // The calendar now sets the closing: one end, at once.
      await user.click(screen.getByRole("button", { name: /\b20 March 2030/ }));
      await waitFor(() => expect(patches()).toHaveLength(2));
      expect(patches()[1]).toEqual({ closesAt: new Date(2030, 2, 20, 18, 0).toISOString() });
    });

    it("offers 'Allow drill' among the feedback options, with its own writer", async () => {
      const user = userEvent.setup();
      mockFetch(
        routes(makeEvaluationDetail(), {
          [`GET /app/api/evaluations/${EVALUATION_ID}/drill`]: ok({ allowDrill: false, cards: 0 }),
        }),
      );
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      await user.click(await screen.findByRole("button", { name: /^advanced options$/i }));
      const feedback = screen.getByRole("region", { name: "Feedback and scoring" });
      expect(await within(feedback).findByRole("switch", { name: "Allow practice" })).toBeEnabled();
    });

    it("shows a Scheduled window, and a Live date for the calendar with its safety deadline", async () => {
      mockFetch(routes(withClock({ timing: "deadline", lobby: "skip" })));
      const { unmount } = renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      expect(await screen.findByRole("button", { name: /^opens at/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^closes at/i })).toBeInTheDocument();
      expect(screen.queryByLabelText(/^duration$/i)).toBeNull();
      unmount();

      mockFetch(routes(withClock({ timing: "manual", lobby: "manual" })));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      expect(await screen.findByRole("button", { name: /^planned for/i })).toHaveAccessibleDescription(/calendar only/i);
      expect(screen.getByRole("button", { name: /^closes at the latest none$/i })).toHaveAccessibleDescription(/optional/i);
      expect(screen.getByRole("grid")).toBeInTheDocument();
    });
  });

  /*
   * #178, #254: every click of the Schedule card is a whole value, written at
   * once; a refusal is said in the teacher's language and the stored values
   * come back, so the card never shows a time the server did not take.
   */
  it("writes a planned date at once, translates a refused past time and puts the stored one back (#178, #254)", async () => {
    const user = userEvent.setup();
    const base = makeEvaluationDetail().evaluation;
    const opens = new Date(2030, 9, 1, 8, 0).toISOString();
    const scheduled = makeEvaluationDetail({ evaluation: { ...base, state: "scheduled", opensAt: opens } });
    const { calls } = mockFetch(
      routes(scheduled, {
        [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: fail(409, {
          error: "illegal_transition",
          message: "the opening time has already passed",
          reason: "opens_at_past",
        }),
      }),
    );
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=timing",
    });

    const planned = await screen.findByRole("button", { name: /^planned for/i });
    expect(planned).toHaveTextContent("Tue, 1 Oct 2030");
    await user.click(screen.getByRole("button", { name: /\b3 October 2030/ }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([
        { opensAt: new Date(2030, 9, 3, 8, 0).toISOString() },
      ]),
    );
    expect(await screen.findByText(/its start has passed/i)).toBeInTheDocument();
    await waitFor(() => expect(planned).toHaveTextContent("Tue, 1 Oct 2030"));
  });

  it("never sends an Automatic window with an end missing or reversed, and says why", async () => {
    const user = userEvent.setup();
    const base = makeEvaluationDetail().evaluation;
    const detail = makeEvaluationDetail({
      evaluation: { ...base, settings: { ...base.settings, timing: "deadline", lobby: "skip" }, opensAt: null, closesAt: null },
    });
    const { calls } = mockFetch(routes(detail, { [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(detail) }));
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=timing",
    });
    const today = new Date();
    const name = (d: Date) =>
      new RegExp(`\\b${d.getDate()} ${d.toLocaleString("en", { month: "long" })} ${d.getFullYear()}`);
    await user.click(await screen.findByRole("button", { name: name(today) }));
    expect(await screen.findByText("Saved once the opening and the closing are both set.")).toBeInTheDocument();
    // The same day for the closing: 08:00 to 23:55, a whole window.
    await user.click(screen.getByRole("button", { name: name(today) }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    // A closing hour before the opening's: said, never sent.
    await user.selectOptions(screen.getByRole("combobox", { name: "Closes at, hour" }), "7");
    expect(await screen.findByText(/not saved: “closes at” must come after “opens at”/i)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(1);
  });

  describe("what students get (ADR-086, amendment 2026-12-12)", () => {
    const at = (h: number, m = 0) => new Date(2030, 2, 4, h, m).toISOString();
    const render = (
      over: Partial<EvaluationDetail["evaluation"]>,
      bonus: number[] = [],
      audience: string[] | null = null,
      editable = true,
      closesAtShiftS = 0,
    ) => {
      const base = makeEvaluationDetail();
      const detail = makeEvaluationDetail({ evaluation: { ...base.evaluation, ...over }, audience, editable, closesAtShiftS });
      const roster = [
        ...bonus.map((p, i) => makeRosterEntry({ id: `s${i}`, timeBonusPercent: p })),
        // A staff seat's accommodation never counts (ADR-018).
        makeRosterEntry({ id: "staff", staff: true, timeBonusPercent: 100 }),
      ];
      const { calls } = mockFetch(
        routes(detail, {
          [`GET /app/api/classrooms/${CLASSROOM}`]: ok(makeClassroomDetail({ id: CLASSROOM, roster })),
          [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(detail),
        }),
      );
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      return { calls };
    };
    const block = async () => within(await screen.findByRole("region", { name: "What students get" }));
    const scheduled = { settings: { ...makeEvaluationDetail().evaluation.settings, timing: "duration" as const, lobby: "skip" as const } };

    it("Automatic with a limit: rows by the deadline rule, the class's largest accommodation among them", async () => {
      render({ ...scheduled, opensAt: at(8), closesAt: at(9), durationS: 45 * 60 }, [25, 50]);
      const b = await block();
      expect(b.getByText("To get all of it, start by 08:15 at the latest.")).toBeInTheDocument();
      expect(await b.findByText(/^2 students with an accommodation, up to \+50%\./)).toBeInTheDocument();
      expect(b.getByText("Last full start")).toBeInTheDocument();
      expect(b.getAllByText("Start 2 min later")).toHaveLength(2);
      expect(b.getAllByText("+50%")).toHaveLength(2);
      expect(screen.queryByRole("button", { name: /^close at/i })).toBeNull();
    });

    it("counts only the audience of a partial exam, and shows no accommodation row without one", async () => {
      render({ ...scheduled, opensAt: at(8), closesAt: at(9), durationS: 45 * 60 }, [25], ["nobody"]);
      const b = await block();
      expect(b.getByText("Start at the opening")).toBeInTheDocument();
      expect(b.queryByText(/accommodation/)).toBeNull();
    });

    it("warns of a window equal to the limit and closes it at the opening + limit + 5 min, rounded up, in one click", async () => {
      const user = userEvent.setup();
      const { calls } = render({ ...scheduled, opensAt: at(8), closesAt: at(8, 43), durationS: 43 * 60 });
      expect(await screen.findByText("No margin for latecomers")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Close at 08:50" }));
      await waitFor(() =>
        expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ closesAt: at(8, 50) }),
      );
    });

    it("Live without a limit: says an accommodation gives no extra time", async () => {
      render({ settings: { ...makeEvaluationDetail().evaluation.settings, timing: "manual" }, closesAt: at(10) }, [33]);
      const b = await block();
      expect(await b.findByText(/without a time limit, an accommodation gives no extra time/i)).toBeInTheDocument();
      expect(b.getByText(/if you do not close it, everything stops at/i)).toBeInTheDocument();
    });

    it("Live with a limit: worded from the planned time", async () => {
      render({ opensAt: at(8), closesAt: null, durationS: 30 * 60 }, [50]);
      const b = await block();
      expect(b.getByText("Each attempt lasts 30 min from its own start, latecomers included.")).toBeInTheDocument();
      expect(await b.findByText(/the extra time adds to the limit: 45 min in all/i)).toBeInTheDocument();
      expect(b.getAllByText("If you start at the planned time")).toHaveLength(2);
      expect(b.getByText(/without a closing at the latest, it stays open/i)).toBeInTheDocument();
    });

    it("Live with a limit and a closing at the latest: the closing cuts a late start, never 'latecomers included'", async () => {
      // Planned 08:00, 45 min, closing 08:50: a start at 08:20 gets 30 min, not 45.
      render({ opensAt: at(8), closesAt: at(8, 50), durationS: 45 * 60 }, [50]);
      const b = await block();
      expect(b.getByText("Each attempt lasts 45 min from its own start, but the closing at the latest cuts it short.")).toBeInTheDocument();
      expect(b.queryByText(/latecomers included/i)).toBeNull();
      expect(b.getByText("To get all of it, start by 08:05 at the latest.")).toBeInTheDocument();
      expect(b.getByText("Last full start")).toBeInTheDocument();
      expect(await b.findByText(/the extra time comes after the closing: until 09:12 at the latest/i)).toBeInTheDocument();
    });

    it("Automatic without a limit: counts an accommodation on the announced window, the server's shift taken out (D8)", async () => {
      const user = userEvent.setup();
      // A 60-minute window that "+10 min to all" closed at 09:10 before the start: 50 % of 60 min, not of 70.
      const deadline = { settings: { ...makeEvaluationDetail().evaluation.settings, timing: "deadline" as const, lobby: "skip" as const } };
      render({ ...deadline, opensAt: at(8), closesAt: at(9, 10), durationS: null }, [50], null, true, 600);
      const b = await block();
      expect(await b.findByText(/a share of the whole window \(1 h\): until .*09:40\.$/)).toBeInTheDocument();
      // An end changed on the card: its write resets the shift, so the draft is read without one.
      await user.selectOptions(screen.getByRole("combobox", { name: "Closes at, minutes" }), "20");
      expect(await b.findByText(/a share of the whole window \(1 h 20 min\): until .*10:00\.$/)).toBeInTheDocument();
    });

    it("shows no preview, nor warning, once the configuration is locked: the live dashboard is the truth", async () => {
      render(
        { ...scheduled, state: "running", opensAt: at(8), closesAt: at(8, 45), durationS: 45 * 60 },
        [50],
        null,
        false,
      );
      const opens = await screen.findByRole("button", { name: /^opens at/i });
      expect(opens).toBeDisabled();
      expect(screen.getByRole("combobox", { name: "Closes at, minutes" })).toHaveValue("45");
      expect(screen.queryByRole("region", { name: "What students get" })).toBeNull();
      expect(screen.queryByText("No margin for latecomers")).toBeNull();
    });
  });

  it("the card of the mode in force says the values in force, the other what it means (#87)", async () => {
    const base = makeEvaluationDetail();
    mockFetch(routes({ ...base, evaluation: { ...base.evaluation, durationS: 30 * 60 } }));
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=timing",
    });
    const live = await screen.findByRole("button", { name: /^live/i });
    expect(live).toHaveAttribute("aria-pressed", "true");
    expect(live).toHaveTextContent(/^Live30 minutes each, lobby, started by you/);
    expect(live).not.toHaveTextContent(/45/);
    expect(screen.getByRole("button", { name: /^automatic/i })).toHaveTextContent(/opens and closes at the scheduled dates/i);
    expect(screen.getByRole("switch", { name: /time limit per student/i })).toBeChecked();
  });

  it("brings the minutes back into 1 to 480 before saving them (8 hours at most)", async () => {
    const base = makeEvaluationDetail();
    const detail = { ...base, evaluation: { ...base.evaluation, durationS: 30 * 60 } };
    const { calls } = mockFetch(routes(detail, { [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(detail) }));
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=timing",
    });
    const minutes = await screen.findByLabelText(/^duration$/i);
    expect(minutes).toHaveAttribute("max", "480");
    const patches = () => calls.filter((c) => c.method === "PATCH").map((c) => c.body);

    fireEvent.change(minutes, { target: { value: "600" } });
    fireEvent.blur(minutes);
    expect(minutes).toHaveValue(480);
    await waitFor(() => expect(patches()).toEqual([{ durationS: 480 * 60 }]));

    fireEvent.change(minutes, { target: { value: "0" } });
    fireEvent.blur(minutes);
    expect(minutes).toHaveValue(1);
    await waitFor(() => expect(patches()).toEqual([{ durationS: 480 * 60 }, { durationS: 60 }]));
  });

  /*
   * "Format" is the densest form of the flow: a duration, two dates
   * and three segmented controls, plus everything the advanced disclosure
   * holds. Every caption there has to name a real control.
   */
  it("gives every <label for> of the timing step a control to point at", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=timing",
    });
    expect(await screen.findByRole("button", { name: /^advanced options$/i })).toBeInTheDocument();
    expect(labelIssues()).toEqual([]);
    await user.click(screen.getByRole("button", { name: /^advanced options$/i }));
    await screen.findByRole("radio", { name: /^on release$/i });
    expect(labelIssues()).toEqual([]);
  });

  it("an exam is never offered immediate feedback (F-EVAL-11)", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=timing",
    });
    await user.click(await screen.findByRole("button", { name: /^advanced options$/i }));
    expect(await screen.findByRole("radio", { name: /^on release$/i })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /^right away$/i })).not.toBeInTheDocument();
    expect(screen.getByText(/not available for an exam/i)).toBeInTheDocument();
  });

  // ADR-139: an exam's contestation window, beside the feedback it belongs to.
  describe("the contestation window (ADR-139)", () => {
    const exam = (over: Partial<EvaluationDetail["evaluation"]> = {}) =>
      makeEvaluationDetail({ evaluation: { ...makeEvaluationDetail().evaluation, mode: "exam", ...over } });

    it("offers an exam its days, 7 when never chosen, and saves a new value on leaving the field", async () => {
      const user = userEvent.setup();
      const detail = exam();
      const { calls } = mockFetch(routes(detail, { [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(detail) }));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      await user.click(await screen.findByRole("button", { name: /^advanced options$/i }));
      const days = await screen.findByRole("spinbutton", { name: "Contestations" });
      expect(days).toHaveValue(7);
      await user.clear(days);
      await user.type(days, "0");
      await user.tab();
      await waitFor(() =>
        expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ feedbackPolicy: { contestationDays: 0 } }),
      );
    });

    it("hides it when the results are never shown", async () => {
      const user = userEvent.setup();
      mockFetch(routes(exam({ feedbackPolicy: { ...makeEvaluationDetail().evaluation.feedbackPolicy, when: "none" } })));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      await user.click(await screen.findByRole("button", { name: /^advanced options$/i }));
      expect(await screen.findByRole("radio", { name: /^on release$/i })).toBeInTheDocument();
      expect(screen.queryByRole("spinbutton", { name: "Contestations" })).toBeNull();
    });

    it("says a value out of range under the field, and saves nothing", async () => {
      const user = userEvent.setup();
      const { calls } = mockFetch(routes(exam(), { [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(exam()) }));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      await user.click(await screen.findByRole("button", { name: /^advanced options$/i }));
      const days = await screen.findByRole("spinbutton", { name: "Contestations" });
      await user.clear(days);
      await user.type(days, "99{Enter}");
      expect(days).toHaveAccessibleDescription("From 0 to 60 days.");
      expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    });

    // An unrelease leaves the stored instant: the row stays locked on it, not on the release.
    it("locks it once a window was set, released or not", async () => {
      const user = userEvent.setup();
      mockFetch(routes(exam({ state: "closed", releasedAt: null, contestationClosesAt: "2026-09-17T08:00:00.000Z" })));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      await user.click(await screen.findByRole("button", { name: /^advanced options$/i }));
      expect(await screen.findByRole("spinbutton", { name: "Contestations" })).toBeDisabled();
      expect(screen.getByText("The publication set the window. The results page closes or extends it.")).toBeInTheDocument();
    });
  });

  /*
   * ADR-124: an exercise has no feedback choice — each student sees the
   * whole correction at the hand-in. The row says so, with no control, and a
   * waiting room no longer touches the stored policy.
   */
  describe("an exercise's feedback (ADR-124)", () => {
    const exercise = (lobby: "skip" | "manual", when: "on_release" | "immediate") =>
      makeEvaluationDetail({
        evaluation: {
          ...makeEvaluationDetail().evaluation,
          mode: "exercise",
          // Live, closed by the teacher: its waiting room is an advanced option (ADR-086).
          settings: { ...makeEvaluationDetail().evaluation.settings, timing: "manual", lobby },
          feedbackPolicy: { ...makeEvaluationDetail().evaluation.feedbackPolicy, when },
        },
      });

    it("offers no feedback choice, and says the correction comes at each hand-in", async () => {
      const user = userEvent.setup();
      mockFetch(routes(exercise("manual", "on_release")));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      await user.click(await screen.findByRole("button", { name: /^advanced options$/i }));
      expect(await screen.findByText("At each hand-in, with the answer key and the explanation.")).toBeInTheDocument();
      expect(screen.queryByRole("radio", { name: /^on release$/i })).toBeNull();
      expect(screen.queryByRole("radio", { name: /^right away$/i })).toBeNull();
      expect(screen.queryByRole("switch", { name: /^show the expected answer$/i })).toBeNull();
      expect(screen.queryByRole("switch", { name: /^show the explanation$/i })).toBeNull();
      // Never contested (ADR-139 decision 11).
      expect(screen.queryByRole("spinbutton", { name: "Contestations" })).toBeNull();
    });

    it("leaves the stored policy alone when a waiting room comes, immediate included", async () => {
      const user = userEvent.setup();
      const detail = exercise("skip", "immediate");
      const { calls } = mockFetch(
        routes(detail, { [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(detail) }),
      );
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      await user.click(await screen.findByRole("button", { name: /^advanced options$/i }));
      await user.click(await screen.findByRole("radio", { name: /^manual$/i }));
      await waitFor(() =>
        expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({
          settings: { lobby: "manual" },
        }),
      );
    });
  });

  /*
   * docs/04 §4.4: the evaluation level of the MCQ scoring hierarchy. The
   * select shows the five policies and the row describes the one in force,
   * so a teacher reads what it does without opening the help.
   */
  it("changes the MCQ scoring policy of the evaluation", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch(
      routes(makeEvaluationDetail(), {
        [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(makeEvaluationDetail()),
      }),
    );
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=timing",
    });

    await user.click(await screen.findByRole("button", { name: /^advanced options$/i }));
    const select = await screen.findByRole("combobox", { name: /multiple-answer scoring/i });
    expect(
      screen.getByText(/full marks for exactly the right set of choices/i),
    ).toBeInTheDocument();
    await user.selectOptions(select, "discordance");
    await waitFor(() => {
      const patch = calls.find((c) => c.method === "PATCH");
      expect(patch?.body).toMatchObject({ mcqPolicy: "discordance" });
    });
  });

  it("the launch step opens the waiting room", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch(
      routes(makeEvaluationDetail(), {
        [`POST /app/api/evaluations/${EVALUATION_ID}/state`]: ok({}),
      }),
    );
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=launch",
    });

    await user.click(await screen.findByRole("button", { name: /open the lobby/i }));
    await waitFor(() =>
      expect(calls.find((c) => c.url.endsWith("/state"))).toMatchObject({ body: { to: "lobby" } }),
    );
  });

  it("refuses to launch an evaluation with no question", async () => {
    mockFetch(routes(makeEvaluationDetail({ items: [] })));
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=launch",
    });
    expect(await screen.findByRole("status")).toHaveTextContent(/add at least one question/i);
    expect(screen.getByRole("heading", { name: /not ready yet/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /open the lobby/i })).toBeDisabled();
  });

  /*
   * #76: a common end with no opening time used to reach the launch step,
   * where "Open the waiting room" failed with the server's English message.
   */
  describe("an incomplete timing (#76)", () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const takeHome = () =>
      makeEvaluationDetail({
        evaluation: {
          ...makeEvaluationDetail().evaluation,
          mode: "exercise",
          settings: { ...makeEvaluationDetail().evaluation.settings, timing: "deadline", lobby: "skip" },
          durationS: null,
          opensAt: null,
          // Relative to the clock: a fixed date turns this test red the day it passes.
          closesAt: new Date(Date.now() + 7 * DAY_MS).toISOString(),
        },
      });

    it("keeps 'Go to launch' on the step, and points at the missing field", async () => {
      const user = userEvent.setup();
      mockFetch(routes(takeHome()));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });

      const opensAt = await screen.findByRole("button", { name: /^opens at/i });
      expect(opensAt).not.toHaveAttribute("aria-invalid");
      await user.click(screen.getByRole("button", { name: /^go to launch$/i }));

      expect(screen.queryByRole("button", { name: /open the lobby/i })).toBeNull();
      expect(opensAt).toHaveAttribute("aria-invalid", "true");
      expect(opensAt).toHaveAccessibleDescription(/enter when it opens/i);
      expect(opensAt).toHaveFocus();
      // The closing time is set: only the missing field is marked.
      expect(screen.getByRole("button", { name: /^closes at/i })).not.toHaveAttribute("aria-invalid");

    });

    it("never marks an end that holds a day, picked but not written: a reversed pair has its own line", async () => {
      const user = userEvent.setup();
      const detail = takeHome();
      const close = new Date(Date.now() + 7 * DAY_MS);
      close.setHours(7, 0, 0, 0);
      detail.evaluation.closesAt = close.toISOString();
      const { calls } = mockFetch(routes(detail));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      const opensAt = await screen.findByRole("button", { name: /^opens at/i });
      await user.click(screen.getByRole("button", { name: /^go to launch$/i }));
      expect(opensAt).toHaveAttribute("aria-invalid", "true");
      // The closing's own day for the opening: 08:00, after the closing's 07:00.
      const day = new RegExp(`\\b${close.getDate()} ${close.toLocaleString("en", { month: "long" })} ${close.getFullYear()}, Closes at$`);
      await user.click(screen.getByRole("button", { name: day }));
      expect(opensAt).not.toHaveAttribute("aria-invalid");
      expect(screen.queryByText(/enter when it opens/i)).toBeNull();
      expect(screen.getByText(/not saved: “closes at” must come after “opens at”/i)).toBeInTheDocument();
      expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
    });

    it("asks a live exam without a limit for its safety deadline (ADR-086 §2)", async () => {
      const user = userEvent.setup();
      const base = makeEvaluationDetail().evaluation;
      mockFetch(routes(makeEvaluationDetail({ evaluation: { ...base, settings: { ...base.settings, timing: "manual" } } })));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      const backstop = await screen.findByRole("button", { name: /^closes at the latest/i });
      await user.click(screen.getByRole("button", { name: /^go to launch$/i }));
      expect(backstop).toHaveAttribute("aria-invalid", "true");
      expect(backstop).toHaveAccessibleDescription(/required for an exam\. enter when the exam closes at the latest/i);
      expect(backstop).toHaveFocus();
    });

    it("goes to the launch step once the timing is complete", async () => {
      const user = userEvent.setup();
      const complete = takeHome();
      complete.evaluation.opensAt = new Date(Date.now() - DAY_MS).toISOString();
      mockFetch(routes(complete));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      await user.click(await screen.findByRole("button", { name: /^go to launch$/i }));
      // Scheduled, its start passed: the one action opens the evaluation now (#152, #921).
      expect(await screen.findByRole("button", { name: /^open now$/i })).toBeEnabled();
    });

    it("says what is missing on the launch step reached by its tab, and offers no launch", async () => {
      mockFetch(routes(takeHome()));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=launch",
      });
      expect(await screen.findByRole("status")).toHaveTextContent(/finish the timing in format/i);
      expect(screen.getByText(/enter when it opens/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^open$/i })).toBeDisabled();
      // No start to come: nothing to schedule, only the opening (ADR-086).
      expect(screen.queryByRole("button", { name: /^schedule$/i })).toBeNull();
    });

    it("translates the server's refusal instead of printing it", async () => {
      const user = userEvent.setup();
      mockFetch(
        routes(makeEvaluationDetail(), {
          [`POST /app/api/evaluations/${EVALUATION_ID}/state`]: fail(409, {
            error: "illegal_transition",
            message: "the timing settings are incomplete (F-EVAL-04): opensAt",
            reason: "timing_incomplete",
            missing: ["opensAt"],
          }),
        }),
      );
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=launch",
      });
      await user.click(await screen.findByRole("button", { name: /open the lobby/i }));
      expect(await screen.findByText(/did not change state/i)).toBeInTheDocument();
      expect(screen.getByText(/enter when it opens/i)).toBeInTheDocument();
      expect(screen.queryByText(/F-EVAL-04/)).toBeNull();
    });
  });

  it("freezes the structure once a student has started", async () => {
    mockFetch(routes(makeEvaluationDetail({ editable: false, attemptCount: 3 })));
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=questions",
    });
    expect(await screen.findByText(/the structure is frozen/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add questions/i })).toBeDisabled();
  });

  it("freezes the question list once the evaluation is opened, nobody entered yet (#79)", async () => {
    const base = makeEvaluationDetail();
    mockFetch(
      routes({ ...base, editable: false, evaluation: { ...base.evaluation, state: "running" } }),
    );
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=questions",
    });
    expect(await screen.findByText(/its questions are frozen/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add questions/i })).toBeDisabled();
    for (const remove of screen.getAllByRole("button", { name: /^remove/i })) {
      expect(remove).toBeDisabled();
    }
    for (const points of screen.getAllByRole("spinbutton")) expect(points).toBeDisabled();
  });

  describe("the configuration locks while the evaluation runs (#86)", () => {
    const inState = (state: "running" | "closed", attemptCount: number) => {
      const base = makeEvaluationDetail();
      return {
        ...base,
        editable: false,
        attemptCount,
        evaluation: { ...base.evaluation, state },
      };
    };

    it("disables everything but the feedback, nobody entered yet, and says where time is added", async () => {
      const user = userEvent.setup();
      navigate.mockClear();
      mockFetch(routes(inState("running", 0)));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      expect(await screen.findByText(/locked until it closes/i)).toBeInTheDocument();
      expect(screen.getByText(/use the live dashboard/i)).toBeInTheDocument();
      expect(screen.queryByText(/the structure is frozen/i)).toBeNull();
      expect(screen.getByRole("button", { name: /^live(?! dashboard)/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: /^automatic/i })).toBeDisabled();
      expect(screen.getByRole("switch", { name: /time limit per student/i })).toBeDisabled();
      expect(screen.getByLabelText(/^duration$/i)).toBeDisabled();

      await user.click(screen.getByRole("button", { name: /^advanced options$/i }));
      // A forgotten answer key must be hideable mid-run (#86); the rest stays frozen.
      expect(await screen.findByRole("radio", { name: /^on release$/i })).toBeEnabled();
      expect(screen.getByRole("switch", { name: /show the expected answer/i })).toBeEnabled();
      expect(screen.getByRole("switch", { name: /shuffle the questions/i })).toBeDisabled();
      expect(screen.getByText(/what is not greyed out can still change/i)).toBeInTheDocument();
      // No access code any more (ADR-053).
      expect(screen.queryByRole("textbox", { name: /access code/i })).toBeNull();

      await user.click(screen.getByRole("button", { name: /^live dashboard$/i }));
      expect(navigate).toHaveBeenCalledWith({ view: "live", id: EVALUATION_ID });
    });

    it("keeps the feedback policy editable once closed, before the release", async () => {
      const user = userEvent.setup();
      mockFetch(routes(inState("closed", 3)));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      expect(await screen.findByText(/the structure is frozen/i)).toBeInTheDocument();
      expect(screen.queryByText(/locked until it closes/i)).toBeNull();
      await user.click(screen.getByRole("button", { name: /^advanced options$/i }));
      expect(await screen.findByRole("radio", { name: /^on release$/i })).toBeEnabled();
    });
  });

  it("renders the failed state of its own query", async () => {
    mockFetch({});
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />);
    expect(await screen.findByText(/evaluation not found/i)).toBeInTheDocument();
  });

  /*
   * The three steps say where they lead, by name. "Next" and "Back" were a
   * wizard's words on a screen that is a tab strip.
   */
  it("names the step each navigation button leads to", async () => {
    mockFetch(routes());
    const { unmount } = renderWithProviders(
      <EvaluationConfig id={EVALUATION_ID} navigate={navigate} />,
      { route: "/evaluations/x?step=questions" },
    );
    expect(await screen.findByRole("button", { name: /^go to format$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^next$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^back to/i })).toBeNull();
    unmount();

    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=timing",
    });
    expect(await screen.findByRole("button", { name: /^back to questions$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^go to launch$/i })).toBeInTheDocument();
  });

  /*
   * Renaming lives on the title now: no menu line, no modal, no layer for one
   * word. The four things asserted here are the whole contract — it opens, it
   * saves what was typed through the ordinary PATCH, Escape changes nothing,
   * and a title trimmed to nothing is refused with the old one restored.
   */
  describe("the title renames itself", () => {
    const RENAME = /^rename evaluation: quiz 3/i;

    async function open() {
      const user = userEvent.setup();
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=questions",
      });
      await user.click(await screen.findByRole("button", { name: RENAME }));
      return { user, input: await screen.findByRole("textbox", { name: /^title$/i }) };
    }

    it("saves the new title on Enter, through the ordinary PATCH", async () => {
      const renamed = makeEvaluationDetail();
      renamed.evaluation.title = "Quiz 3 — arrays";
      const { calls } = mockFetch(
        routes(makeEvaluationDetail(), {
          [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(renamed),
        }),
      );
      const { user, input } = await open();

      await user.clear(input);
      await user.type(input, "Quiz 3 — arrays{Enter}");

      await waitFor(() =>
        expect(calls.find((c) => c.method === "PATCH")).toMatchObject({
          body: { title: "Quiz 3 — arrays" },
        }),
      );
      expect(await screen.findByRole("button", { name: /^rename evaluation: quiz 3 — arrays/i }))
        .toBeInTheDocument();
      // The same "Saved" the rest of the app answers a write with.
      expect(await screen.findByText(/^saved$/i)).toBeInTheDocument();
    });

    it("writes nothing when Escape cancels", async () => {
      const { calls } = mockFetch(routes());
      const { user, input } = await open();

      await user.clear(input);
      await user.type(input, "Something else{Escape}");

      expect(await screen.findByRole("button", { name: RENAME })).toBeInTheDocument();
      expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    });

    it("refuses an empty title and puts the old one back", async () => {
      const { calls } = mockFetch(routes());
      const { user, input } = await open();

      await user.clear(input);
      await user.type(input, "   ");
      await user.tab();

      expect(await screen.findByRole("button", { name: RENAME })).toBeInTheDocument();
      expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    });

    it("stays available once a student has started (the title is not frozen)", async () => {
      mockFetch(routes(makeEvaluationDetail({ editable: false, attemptCount: 3 })));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=questions",
      });
      expect(await screen.findByRole("button", { name: RENAME })).toBeEnabled();
    });
  });

  describe("a dated Scheduled draft (#857)", () => {
    const opensAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const dated = (settings: { timing: "deadline" | "manual"; lobby: "skip" | "manual" }) => {
      const base = makeEvaluationDetail().evaluation;
      return makeEvaluationDetail({
        evaluation: { ...base, mode: "exercise", settings: { ...base.settings, ...settings }, opensAt },
      });
    };

    it("keeps the draft badge, says it is not scheduled, and points to Launch without a button", async () => {
      mockFetch(routes(dated({ timing: "deadline", lobby: "skip" })));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      expect(await screen.findByText("draft · not scheduled")).not.toHaveClass("text-info");
      const hint = screen.getByText("Not scheduled yet").closest("[role=status]") as HTMLElement;
      expect(hint).toHaveTextContent(isoDateTime(opensAt));
      expect(hint).toHaveTextContent(/in Launch/);
      expect(within(hint).queryByRole("button")).toBeNull();
    });

    it("leaves the hint to Launch itself, whose primary is Schedule", async () => {
      mockFetch(routes(dated({ timing: "deadline", lobby: "skip" })));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=launch",
      });
      expect(await screen.findByRole("button", { name: /^schedule$/i })).toBeInTheDocument();
      expect(screen.queryByText("Not scheduled yet")).toBeNull();
    });

    it("says a draft whose opening passed did not open, without a button (#921)", async () => {
      const base = makeEvaluationDetail().evaluation;
      const missed = makeEvaluationDetail({
        evaluation: {
          ...base,
          mode: "exercise",
          settings: { ...base.settings, timing: "deadline", lobby: "skip" },
          opensAt: new Date(Date.now() - 86_400_000).toISOString(),
          closesAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      });
      mockFetch(routes(missed));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      expect(await screen.findByText("draft · not scheduled")).toBeInTheDocument();
      const hint = screen.getByText("Not opened").closest("[role=status]") as HTMLElement;
      expect(hint).toHaveTextContent(/Never scheduled, so it did not open/);
      expect(hint).toHaveTextContent(/Open it now in Launch, or move the date/);
      expect(within(hint).queryByRole("button")).toBeNull();
      expect(screen.queryByText("Not scheduled yet")).toBeNull();
      // The Format summary does not state the window as a fact.
      expect(screen.getByText(/Once open, until/)).toBeInTheDocument();
    });

    it("says nothing of the kind for a Live draft, whose date is a calendar hint", async () => {
      mockFetch(routes(dated({ timing: "manual", lobby: "manual" })));
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
        route: "/evaluations/x?step=timing",
      });
      expect(await screen.findByText("draft")).toBeInTheDocument();
      expect(screen.queryByText("Not scheduled yet")).toBeNull();
    });
  });

  it("the launch step offers only the way back", async () => {
    mockFetch(routes());
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=launch",
    });
    expect(
      await screen.findByRole("button", { name: /^back to format$/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^go to /i })).toBeNull();
  });

  /*
   * ADR-131 §13: the column's settings, in the Format step from the draft on,
   * outside the configuration's lock; the row itself is `GradebookSettingRow`'s.
   */
  describe("the Gradebook row", () => {
    const withMode = (mode: "exam" | "exercise" | "poll", over: Partial<ReturnType<typeof makeEvaluationDetail>> = {}) => {
      const base = makeEvaluationDetail();
      return makeEvaluationDetail({ ...over, evaluation: { ...base.evaluation, ...over.evaluation, mode } });
    };
    const timing = () =>
      renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, { route: "/evaluations/x?step=timing" });

    it("draws a draft exam's column, in the mean by default", async () => {
      mockFetch(routes(withMode("exam")));
      timing();
      expect(await screen.findByText("In the mean · weight 100 %")).toBeInTheDocument();
      expect(screen.getByText("Gradebook")).toBeInTheDocument();
    });

    it("draws none for a poll, and reads nothing", async () => {
      const { calls } = mockFetch(routes(withMode("poll")));
      timing();
      expect(await screen.findByRole("button", { name: /^advanced options$/i })).toBeInTheDocument();
      expect(screen.queryByText("Gradebook")).toBeNull();
      expect(calls.some((c) => c.url === URL_COLUMN)).toBe(false);
    });

    it("reads the column again once the mode changed, whose defaults it shows", async () => {
      const user = userEvent.setup();
      const { calls } = mockFetch(
        routes(withMode("exam"), { [`PATCH /app/api/evaluations/${EVALUATION_ID}`]: ok(withMode("exercise")) }),
      );
      timing();
      expect(await screen.findByText("In the mean · weight 100 %")).toBeInTheDocument();
      await user.click(screen.getByRole("radio", { name: "Exercise" }));
      await waitFor(() => expect(calls.filter((c) => c.method === "GET" && c.url === URL_COLUMN)).toHaveLength(2));
    });

    it("stays editable while the configuration is locked", async () => {
      const released = withMode("exam", { editable: false, attemptCount: 12, evaluation: { ...makeEvaluationDetail().evaluation, state: "released" } });
      mockFetch(routes(released));
      timing();
      expect(await screen.findByText(/the structure is frozen/i)).toBeInTheDocument();
      expect(await screen.findByRole("button", { name: "Edit" })).toBeEnabled();
    });
  });
});

/**
 * `@dnd-kit` reorders by comparing the RECTANGLES of the rows, and jsdom runs
 * no layout: every element reports a zero-sized box at the origin, so the
 * keyboard sensor has nowhere to move to and no collision to detect. This
 * stub lays the item rows out in a column — 56 px each, in DOM order — for the
 * duration of the reordering suite. It fakes geometry, nothing else: the
 * sensor, the collision detection and `onDragEnd` are the real ones.
 */
function stubRowLayout() {
  const real = Element.prototype.getBoundingClientRect;
  beforeEach(() => {
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const parent = this.parentElement;
      const row = this.tagName === "LI" && parent ? Array.from(parent.children).indexOf(this) : 0;
      const top = this.tagName === "LI" ? row * 56 : 0;
      const height = this.tagName === "LI" ? 56 : 0;
      return {
        x: 0, y: top, top, left: 0, right: 800, bottom: top + height,
        width: 800, height, toJSON: () => ({}),
      } as DOMRect;
    };
  });
  afterEach(() => {
    Element.prototype.getBoundingClientRect = real;
  });
}

describe("EvaluationConfig — the questions step", () => {
  stubRowLayout();

  const THREE = [makeItemRow(0), makeItemRow(1), makeItemRow(2)];

  function renderQuestions(
    detail = makeEvaluationDetail({ items: THREE }),
    extra: Record<string, RouteHandler> = {},
  ) {
    const mocked = mockFetch(routes(detail, extra));
    renderWithProviders(<EvaluationConfig id={EVALUATION_ID} navigate={navigate} />, {
      route: "/evaluations/x?step=questions",
    });
    return mocked;
  }

  it("offers one named drag handle per row and no arrows", async () => {
    renderQuestions();
    const handles = await screen.findAllByRole("button", { name: /^reorder /i });
    expect(handles).toHaveLength(3);
    for (const handle of handles) {
      expect(handle.tagName).toBe("BUTTON");
      expect(handle).toHaveAttribute("aria-roledescription", "sortable");
    }
    expect(screen.queryByRole("button", { name: /^move (up|down)$/i })).toBeNull();
  });

  it("writes the whole new order in one PUT, from the keyboard alone", async () => {
    const { calls } = renderQuestions(undefined, {
      [`PUT /app/api/evaluations/${EVALUATION_ID}/items/order`]: ok(THREE),
    });

    (await screen.findByRole("button", { name: "Reorder Question 1" })).focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard(" ");

    await waitFor(() => {
      const puts = calls.filter((c) => c.method === "PUT" && c.url.endsWith("/items/order"));
      expect(puts).toHaveLength(1);
      expect(puts[0]?.body).toEqual({
        itemIds: [THREE[1]!.id, THREE[0]!.id, THREE[2]!.id],
      });
    });
    // The list shows the new order before the server has answered.
    const names = screen
      .getAllByRole("listitem")
      .filter((li) => !li.closest("nav"))
      .map((li) => li.textContent ?? "");
    expect(names[0]).toContain("Question 2");
    expect(names[1]).toContain("Question 1");
  });

  it("puts the rows back and says so when the reorder fails", async () => {
    renderQuestions(undefined, {
      [`PUT /app/api/evaluations/${EVALUATION_ID}/items/order`]: fail(409, {
        message: "locked",
      }),
    });

    (await screen.findByRole("button", { name: "Reorder Question 1" })).focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard(" ");

    expect(await screen.findByText(/new order could not be saved/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.getAllByRole("listitem").find((li) => !li.closest("nav"))?.textContent,
      ).toContain("Question 1");
    });
  });

  /*
   * F-EVAL-07 is a boolean on the item; the SCREEN is a separator between two
   * of them. Adding one patches the row above the gap, removing one patches
   * the same row back to false.
   */
  it("adds a milestone in the gap under a row", async () => {
    const user = userEvent.setup();
    const { calls } = renderQuestions(undefined, {
      [`PATCH /app/api/evaluations/${EVALUATION_ID}/items/${THREE[0]!.id}`]: ok(THREE[0]),
    });

    await user.click(
      await screen.findByRole("button", { name: /add a checkpoint after question 1/i }),
    );
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")).toMatchObject({
        body: { milestone: true },
      }),
    );
  });

  it("shows the separator of a milestone item, and removes it", async () => {
    const user = userEvent.setup();
    const flagged = [makeItemRow(0, { milestone: true }), makeItemRow(1), makeItemRow(2)];
    const { calls } = renderQuestions(makeEvaluationDetail({ items: flagged }), {
      [`PATCH /app/api/evaluations/${EVALUATION_ID}/items/${flagged[0]!.id}`]: ok(flagged[0]),
    });

    expect(await screen.findByText(/^checkpoint$/i)).toBeInTheDocument();
    // The gap "+" is gone where a separator already stands.
    expect(screen.queryByRole("button", { name: /add a checkpoint after question 1/i })).toBeNull();
    // ...and there is no per-row switch left to disagree with the separator.
    expect(screen.queryByRole("switch", { name: /checkpoint/i })).toBeNull();

    await user.click(screen.getByRole("button", { name: /remove the checkpoint after question 1/i }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")).toMatchObject({
        body: { milestone: false },
      }),
    );
  });

  it("offers the refresh button only on a row with a newer version", async () => {
    const user = userEvent.setup();
    const stale = makeItemRow(1, { versionNumber: 1, latestVersionNumber: 4 });
    const { calls } = renderQuestions(
      makeEvaluationDetail({ items: [makeItemRow(0), stale], staleItems: [stale.id] }),
      {
        [`POST /app/api/evaluations/${EVALUATION_ID}/items/update-versions`]: ok([]),
      },
    );

    const refresh = await screen.findAllByRole("button", { name: /^use the latest version of/i });
    expect(refresh).toHaveLength(1);
    expect(refresh[0]).toHaveAccessibleName("Use the latest version of Question 2");

    await user.click(refresh[0]!);
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === "POST" && c.url.endsWith("/items/update-versions")),
      ).toMatchObject({ body: { itemIds: [stale.id] } }),
    );
  });

  /*
   * Taking an item out of an evaluation nobody has started takes nothing
   * away: the question stays in its pool. The dialog is what a change to
   * something a class has already answered deserves, and nothing less.
   */
  it("removes an item in one click while no attempt exists", async () => {
    const user = userEvent.setup();
    const { calls } = renderQuestions(undefined, {
      [`DELETE /app/api/evaluations/${EVALUATION_ID}/items/${THREE[0]!.id}`]: noContent(),
    });

    await user.click(
      await screen.findByRole("button", { name: /remove question 1 from the evaluation/i }),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith(THREE[0]!.id))).toBe(true),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
