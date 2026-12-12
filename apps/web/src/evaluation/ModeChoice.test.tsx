import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import type { EvaluationDetail } from "@quiz/contracts";

import { EVALUATION_ID, makeEvaluationDetail } from "../test/live-fixtures";
import { mockFetch, ok, renderWithProviders } from "../test/render";
import { evaluationTarget } from "./editTarget";
import { ModeControl } from "./ModeChoice";
import { useConfigPatch } from "./usePatch";

/* ADR-092: the mode is a control while it can change, the badge it was otherwise. */

const detailOf = (
  mode: "exam" | "exercise",
  over: Partial<EvaluationDetail["evaluation"]> = {},
): EvaluationDetail => {
  const detail = makeEvaluationDetail();
  return { ...detail, evaluation: { ...detail.evaluation, mode, ...over } };
};

function Harness({
  detail,
  changeable = true,
  scheduled = false,
}: {
  detail: EvaluationDetail;
  changeable?: boolean;
  scheduled?: boolean;
}) {
  const write = useConfigPatch(evaluationTarget(EVALUATION_ID));
  // The screen re-renders from the answer, as the cache does.
  const [shown, setShown] = useState(detail);
  const patch = {
    mutate: (body: Parameters<typeof write.mutate>[0]) =>
      write.mutate(body, { onSuccess: (answer) => setShown(answer as EvaluationDetail) }),
    error: write.error,
  };
  return <ModeControl config={shown.evaluation} changeable={changeable} scheduled={scheduled} patch={patch} />;
}

const PATCH = `PATCH /app/api/evaluations/${EVALUATION_ID}`;

describe("ModeControl", () => {
  it("is a two-option control that patches only the mode", async () => {
    const detail = detailOf("exam");
    const { calls } = mockFetch({ [PATCH]: ok(detail) });
    renderWithProviders(<Harness detail={detail} />);
    expect(screen.getByRole("radio", { name: "Exam" })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: "Exercise" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ mode: "exercise" }));
  });

  it("is the read-only badge once the mode is frozen", () => {
    mockFetch({});
    renderWithProviders(<Harness detail={detailOf("exam")} changeable={false} />);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByText("Exam")).toBeInTheDocument();
  });

  it("offers the exam while retakes are on, and says the server dropped them", async () => {
    const base = detailOf("exercise");
    const detail = detailOf("exercise", {
      settings: { ...base.evaluation.settings, retakes: { enabled: true, keep: "best", maxAttempts: 3 } },
    });
    // The server answers with the evaluation as it now stands: an exam, its retake rule gone.
    const { retakes: _dropped, ...withoutRetakes } = detail.evaluation.settings;
    const { calls } = mockFetch({ [PATCH]: ok(detailOf("exam", { settings: withoutRetakes })) });
    renderWithProviders(<Harness detail={detail} />);
    expect(screen.getByRole("radio", { name: "Exam" })).toBeEnabled();
    await userEvent.click(screen.getByRole("radio", { name: "Exam" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ mode: "exam" }));
    expect(await screen.findByText("Several attempts removed: an exam takes one attempt.")).toBeInTheDocument();
  });

  it("says so when the server turns retakes on going to an exercise, and nothing when they stay off", async () => {
    const detail = detailOf("exam");
    const answer = detailOf("exercise", {
      settings: { ...detail.evaluation.settings, retakes: { enabled: true, keep: "best", maxAttempts: null } },
    });
    mockFetch({ [PATCH]: ok(answer) });
    renderWithProviders(<Harness detail={detail} />);
    await userEvent.click(screen.getByRole("radio", { name: "Exercise" }));
    expect(await screen.findByText("Several attempts turned on, the best one kept.")).toBeInTheDocument();
  });

  it("says nothing of retakes when a rule switched off stays as stored", async () => {
    const base = detailOf("exercise");
    const off = { ...base.evaluation.settings, retakes: { enabled: false, keep: "best" as const, maxAttempts: null } };
    const { calls } = mockFetch({ [PATCH]: ok(detailOf("exam", { settings: off })) });
    renderWithProviders(<Harness detail={detailOf("exercise", { settings: off })} />);
    await userEvent.click(screen.getByRole("radio", { name: "Exam" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")).toBeDefined());
    await waitFor(() => expect(screen.getByRole("radio", { name: "Exam" })).toBeChecked());
    expect(screen.queryByText(/Several attempts/)).toBeNull();
  });

  it("asks first when the evaluation is scheduled, and writes nothing on Cancel", async () => {
    const detail = detailOf("exam");
    const { calls } = mockFetch({ [PATCH]: ok(detail) });
    renderWithProviders(<Harness detail={detail} scheduled />);
    await userEvent.click(screen.getByRole("radio", { name: "Exercise" }));
    expect(await screen.findByText(/Students already see this evaluation/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(calls.filter((c) => c.method === "PATCH")).toEqual([]);

    await userEvent.click(screen.getByRole("radio", { name: "Exercise" }));
    await userEvent.click(await screen.findByRole("button", { name: /Switch to Exercise/ }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ mode: "exercise" }));
  });

  it("says so when immediate feedback falls back going to an exam", async () => {
    const base = detailOf("exercise");
    const detail = detailOf("exercise", {
      feedbackPolicy: { ...base.evaluation.feedbackPolicy, when: "immediate" },
    });
    // The server answers with the evaluation as it now stands: an exam, feedback at release.
    const answer = detailOf("exam", {
      feedbackPolicy: { ...base.evaluation.feedbackPolicy, when: "on_release" },
    });
    mockFetch({ [PATCH]: ok(answer) });
    renderWithProviders(<Harness detail={detail} />);
    await userEvent.click(screen.getByRole("radio", { name: "Exam" }));
    expect(await screen.findByText(/an exam gives none immediately/)).toBeInTheDocument();
  });
});
