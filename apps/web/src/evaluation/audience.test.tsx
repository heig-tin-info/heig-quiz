import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EvaluationDetail } from "@quiz/contracts";

import { makeClassroomDetail, makeRosterEntry } from "../test/fixtures";
import { makeEvaluationDetail } from "../test/grading-fixtures";
import { fail, mockFetch, ok, renderWithProviders } from "../test/render";
import { FormError } from "../ui";
import { AudienceCount, AudienceSetting, MakeupLeakNote } from "./audience";
import { evaluationTarget } from "./editTarget";
import { useConfigPatch } from "./usePatch";

/*
 * The partial audience of an exam (ADR-152 §6) on the staff's screens: the
 * "Students concerned" row, whose boxes follow the domain's rule by state
 * (free in draft, only growing while open, frozen once over), the person
 * icon of a list row, and the warning of an open make-up.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

const ROSTER = makeClassroomDetail({
  roster: [
    makeRosterEntry({ id: "a", nom: "Blanc", prenom: "Ana", email: "ana@heig-vd.ch" }),
    makeRosterEntry({ id: "b", nom: "Favre", prenom: "Bea", email: "bea@heig-vd.ch" }),
    makeRosterEntry({ id: "c", nom: "Morel", prenom: "Cyril", email: "cyril@heig-vd.ch", status: "pending", userId: null }),
    // A staff seat is always in, never listed (ADR-018).
    makeRosterEntry({ id: "s", nom: "Prof", prenom: "Ada", email: "ada@heig-vd.ch", staff: true }),
  ],
});

const exam = (state: EvaluationDetail["evaluation"]["state"], audience: string[] | null): EvaluationDetail => {
  const detail = makeEvaluationDetail();
  return { ...detail, audience, evaluation: { ...detail.evaluation, state, partialAudience: audience !== null } };
};

function Harness({ detail }: { detail: EvaluationDetail }) {
  const patch = useConfigPatch(evaluationTarget(detail.evaluation.id));
  return <AudienceSetting detail={detail} patch={patch} />;
}

const routes = (reply = ok(exam("draft", null))) => ({
  "GET /app/api/classrooms/r1": ok(ROSTER),
  "PATCH /app/api/evaluations/e1": reply,
});

const box = (name: RegExp) => screen.getByRole("checkbox", { name });
const patched = (calls: { method: string; body: unknown }[]) => calls.filter((c) => c.method === "PATCH").map((c) => c.body);

describe("the Students concerned row", () => {
  it("in draft, says the whole classroom, then sends nothing until a first student is ticked", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch(routes(ok(exam("draft", ["b"]))));
    renderWithProviders(<Harness detail={exam("draft", null)} />);
    expect(screen.getByRole("radio", { name: "Whole classroom" })).toBeChecked();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Some students" }));
    expect(screen.getByText("Tick the students concerned. Until then, the whole classroom sits it.")).toBeVisible();
    // The roster's students, unclaimed included; never a staff seat.
    expect(await screen.findByRole("checkbox", { name: /Ana Blanc/ })).not.toBeChecked();
    expect(box(/Cyril Morel/)).toBeEnabled();
    expect(screen.queryByRole("checkbox", { name: /Ada Prof/ })).toBeNull();
    expect(patched(calls)).toEqual([]);
    await user.click(box(/Bea Favre/));
    await vi.waitFor(() => expect(patched(calls)).toEqual([{ audience: ["b"] }]));
  });

  it("in draft, unticks freely and goes back to the whole classroom with an empty list", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch(routes());
    renderWithProviders(<Harness detail={exam("draft", ["a", "b"])} />);
    expect(await screen.findByRole("checkbox", { name: /Ana Blanc/ })).toBeChecked();
    expect(screen.getByText("2 of 3. The others do not see this exam.")).toBeVisible();
    await user.click(box(/Ana Blanc/));
    await vi.waitFor(() => expect(patched(calls)).toEqual([{ audience: ["b"] }]));
    await user.click(screen.getByRole("radio", { name: "Whole classroom" }));
    await vi.waitFor(() => expect(patched(calls)).toEqual([{ audience: ["b"] }, { audience: [] }]));
  });

  it("while it runs, only adds: a ticked student is locked, an unticked one may join", async () => {
    const user = userEvent.setup();
    const { calls } = mockFetch(routes());
    renderWithProviders(<Harness detail={exam("running", ["a"])} />);
    expect(await screen.findByRole("checkbox", { name: /Ana Blanc/ })).toBeDisabled();
    expect(box(/Bea Favre/)).toBeEnabled();
    expect(screen.getByText("The exam is open: students can be added, not removed.")).toBeVisible();
    await user.click(box(/Bea Favre/));
    await vi.waitFor(() => expect(patched(calls)).toEqual([{ audience: ["a", "b"] }]));
  });

  it("while it runs for the whole classroom, refuses to narrow it to some students", () => {
    mockFetch(routes());
    renderWithProviders(<Harness detail={exam("lobby", null)} />);
    expect(screen.getByRole("radio", { name: "Some students" })).toBeDisabled();
  });

  it("once over, is frozen", async () => {
    mockFetch(routes());
    renderWithProviders(<Harness detail={exam("closed", ["a"])} />);
    expect(await screen.findByRole("checkbox", { name: /Ana Blanc/ })).toBeDisabled();
    expect(box(/Bea Favre/)).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Whole classroom" })).toBeDisabled();
    expect(screen.getByText("The exam is over: the students concerned are frozen.")).toBeVisible();
  });

  it("filters a long roster by name or address", async () => {
    const user = userEvent.setup();
    const many = makeClassroomDetail({
      roster: Array.from({ length: 12 }, (_, i) =>
        makeRosterEntry({ id: `l${i}`, nom: `Nom${i}`, prenom: "Prénom", email: `p${i}@heig-vd.ch` }),
      ),
    });
    mockFetch({ "GET /app/api/classrooms/r1": ok(many) });
    renderWithProviders(<Harness detail={exam("draft", ["l3"])} />);
    await user.type(await screen.findByRole("searchbox", { name: "Search a student" }), "nom1");
    // Nom1, Nom10, Nom11.
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    await user.clear(screen.getByRole("searchbox", { name: "Search a student" }));
    await user.type(screen.getByRole("searchbox", { name: "Search a student" }), "zzz");
    expect(screen.getByText("No student matches “zzz”.")).toBeVisible();
  });

  it("words the server's refusal of a change (as the timing step's FormError shows it)", async () => {
    const user = userEvent.setup();
    mockFetch({
      "GET /app/api/classrooms/r1": ok(ROSTER),
      "PATCH /app/api/evaluations/e1": fail(409, { error: "audience_frozen", message: "frozen" }),
    });
    function WithError({ detail }: { detail: EvaluationDetail }) {
      const patch = useConfigPatch(evaluationTarget(detail.evaluation.id));
      return (
        <>
          <AudienceSetting detail={detail} patch={patch} />
          <FormError error={patch.error} />
        </>
      );
    }
    renderWithProviders(<WithError detail={exam("draft", ["a"])} />);
    await user.click(await screen.findByRole("checkbox", { name: /Bea Favre/ }));
    expect(await screen.findByText("The exam is over: the students concerned are frozen.")).toBeVisible();
  });
});

describe("the checklist of an empty classroom", () => {
  it("says there is nobody to tick", async () => {
    const user = userEvent.setup();
    mockFetch({ "GET /app/api/classrooms/r1": ok(makeClassroomDetail({ roster: [] })) });
    renderWithProviders(<Harness detail={exam("draft", null)} />);
    await user.click(screen.getByRole("radio", { name: "Some students" }));
    expect(await screen.findByText("The classroom has no student yet.")).toBeVisible();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});

describe("the person icon of a partial audience", () => {
  it("shows the count and says it in words; nothing for the whole classroom", () => {
    const { rerender } = renderWithProviders(<AudienceCount count={null} />);
    expect(screen.queryByText(/students? only/)).toBeNull();
    rerender(<AudienceCount count={3} />);
    expect(screen.getByText("3")).toBeVisible();
    expect(screen.getByText("For 3 students only")).toBeInTheDocument();
    rerender(<AudienceCount count={1} />);
    expect(screen.getByText("For 1 student only")).toBeInTheDocument();
  });
});

describe("the warning of an open make-up", () => {
  it("names the make-ups, and is silent without one", () => {
    const { rerender } = renderWithProviders(<MakeupLeakNote makeups={[]} />);
    expect(screen.queryByText(/make-up/)).toBeNull();
    rerender(<MakeupLeakNote makeups={[{ title: "TE1-2" }]} />);
    expect(screen.getByText("Make-up still to be sat: “TE1-2”. It shares these questions.")).toBeVisible();
    rerender(<MakeupLeakNote makeups={[{ title: "TE1-2" }, { title: "TE1-3" }]} />);
    expect(screen.getByText("Make-ups still to be sat: “TE1-2”, “TE1-3”. They share these questions.")).toBeVisible();
  });
});
