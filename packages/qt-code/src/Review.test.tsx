import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { finalizeRunnerCode, studentDetails } from "./grade.js";
import { CodeReview } from "./Review.js";
import type { CodeAnswer, CodeDetails, CodeReviewDetails } from "./schema.js";
import { codeServer } from "./server.js";
import { codeConfig, FINALIZE_CTX, outcome } from "./test/fixtures.js";

const config = codeConfig();
const student = codeServer.toStudent(config, { seed: 7, itemId: "i", shuffle: false });
const answer: CodeAnswer = { regions: ["#include <stdio.h>\n", "    return 6;\n"] };

/** One passing visible case, one failing visible case, one passing hidden case. */
const graded = finalizeRunnerCode(
  config,
  answer,
  FINALIZE_CTX,
  outcome([{ stdout: "6\n" }, { stdout: "nope" }, { stdout: "5 (hidden-expected-marker)" }]),
);

function setup(details: CodeReviewDetails | null, props: Partial<React.ComponentProps<typeof CodeReview>> = {}) {
  render(
    <CodeReview
      student={student}
      answer={answer}
      solution={null}
      details={details}
      points={graded.points}
      maxPoints={10}
      audience="student"
      {...props}
    />,
  );
}

describe("CodeReview", () => {
  it("shows the score and one row per case", () => {
    setup(studentDetails(graded.details));
    expect(screen.getByText("7.5 / 10 points")).toBeInTheDocument();
    expect(screen.getByText("three items")).toBeInTheDocument();
    // The first visible case and the hidden one passed; the second failed.
    expect(screen.getAllByText("Passed")).toHaveLength(2);
    expect(screen.getByText("Failed")).toBeInTheDocument();
  });

  it("reads an ungraded answer as a dash, never as zero points", () => {
    setup(studentDetails(graded.details), { points: null });
    expect(screen.getByText("— / 10 points")).toBeInTheDocument();
  });

  it("names the check that failed once the key travelled with the details", () => {
    setup(graded.details, {
      audience: "teacher",
      solution: codeServer.toSolution(config, { seed: 0, itemId: "i", shuffle: false }),
    });
    // The failing visible case printed "nope" and left with 0: the exit code
    // is the one the case wanted, so the output is what did not hold.
    expect(screen.getByText("Output differs")).toBeInTheDocument();
    // And the hidden case's command line is a teacher's to see.
    expect(screen.getByText("--secret-hidden-arg")).toBeInTheDocument();
  });

  it("shows each hidden case as a row, named #n while the names are closed (ADR-096 §5)", () => {
    setup(studentDetails(graded.details));
    // The third case, hidden: its masked name, its badge, its verdict, its points.
    const row = screen.getByText("#3").closest("tr")!;
    expect(within(row).getByText("Hidden case")).toBeInTheDocument();
    expect(within(row).getByText("Passed")).toBeInTheDocument();
    expect(within(row).getByText("2 / 2")).toBeInTheDocument();
    // Its command line is a neutral dash: closed, never read from a key.
    expect(row.querySelectorAll("td")[1]?.textContent).toBe("—");
    // Never its name, its arguments nor its expected output.
    expect(screen.queryByText("negative-values")).toBeNull();
    expect(screen.queryByText("--secret-hidden-arg")).toBeNull();
    expect(screen.queryByText("5 (hidden-expected-marker)")).toBeNull();
  });

  it("names them once the feedback policy opens them (docs/06 Q8)", () => {
    // The teacher's FULL key beside them, hidden case included: a verdict
    // alone never reads its command line from it, even by its open name.
    setup(studentDetails(graded.details, { showHiddenCaseNames: true }), {
      solution: codeServer.toSolution(config, { seed: 0, itemId: "i", shuffle: false }),
    });
    expect(screen.getByText("negative-values")).toBeInTheDocument();
    expect(screen.getByText("Hidden case")).toBeInTheDocument();
    // Even then, the expected output and the arguments of a hidden case stay closed.
    expect(screen.queryByText("5 (hidden-expected-marker)")).toBeNull();
    expect(screen.queryByText("--secret-hidden-arg")).toBeNull();
  });

  it("words a hidden case by its coarse category, and never reads no exit code as a crash (ADR-096)", () => {
    const hiddenFailing = (run: { exitCode?: number | null; timedOut?: boolean }) =>
      studentDetails(
        finalizeRunnerCode(
          config,
          answer,
          FINALIZE_CTX,
          outcome([{ stdout: "6\n" }, { stdout: "nope" }, { stdout: "wrong", ...run }]),
        ).details,
        { showHiddenCaseNames: true },
      );
    setup(hiddenFailing({ exitCode: 1 }));
    // The visible failure and the hidden one both read "Failed"; no "Crashed".
    expect(screen.getAllByText("Failed")).toHaveLength(2);
    expect(screen.queryByText("Crashed")).toBeNull();
  });

  it("words a case that never ran the same, visible or hidden: Failed, not Crashed", () => {
    // The runner reported the first case only (the request ran out of time).
    const cut = finalizeRunnerCode(config, answer, FINALIZE_CTX, outcome([{ stdout: "6\n" }])).details;
    setup(cut, { audience: "teacher" });
    expect(screen.getAllByText("Failed")).toHaveLength(2);
    expect(screen.queryByText("Crashed")).toBeNull();
  });

  it("names a hidden case's timeout from the category alone", () => {
    const details = studentDetails(
      finalizeRunnerCode(
        config,
        answer,
        FINALIZE_CTX,
        outcome([{ stdout: "6\n" }, { stdout: "6\n" }, { exitCode: null, timedOut: true }]),
      ).details,
      { showHiddenCaseNames: true },
    );
    setup(details);
    expect(screen.getByText("Timed out")).toBeInTheDocument();
  });

  it("draws a diff for a visible case only, never for a hidden one (#553)", () => {
    const { container } = render(
      <CodeReview
        student={student}
        answer={answer}
        solution={null}
        details={studentDetails(graded.details, { showHiddenCaseNames: true })}
        points={graded.points}
        maxPoints={10}
        audience="student"
      />,
    );
    try {
      fireEvent.click(screen.getByRole("radio", { name: "Diff" }));
      // The failing visible case: its expected line removed, "nope" added.
      const ops = [...container.querySelectorAll("[data-op]")].map((e) => e.getAttribute("data-op"));
      expect(ops).toEqual(["removed", "added"]);
      // The hidden case gains no diff: its expected output stays closed.
      expect(screen.getByText("negative-values")).toBeInTheDocument();
      expect(screen.queryByText("5 (hidden-expected-marker)")).toBeNull();
    } finally {
      localStorage.clear();
    }
  });

  it("shows everything to a teacher", () => {
    setup(graded.details, { audience: "teacher" });
    expect(screen.getByText("negative-values")).toBeInTheDocument();
    // Expected AND actual output of the hidden case: the teacher sees both.
    expect(screen.getAllByText("5 (hidden-expected-marker)")).toHaveLength(2);
  });

  it("puts the compiler output first when the build failed", () => {
    const failed = finalizeRunnerCode(
      config,
      answer,
      FINALIZE_CTX,
      outcome([], { ok: false, stderr: "main.c:7: error: expected ';' before '}'" }),
    );
    setup(failed.details, { points: 0 });
    expect(screen.getByText("Compilation failed")).toBeInTheDocument();
    expect(screen.getByLabelText("Compiler output").textContent).toContain("expected ';'");
  });

  it("says when the answer is waiting for a human", () => {
    setup({ ...graded.details, runner: "unavailable" });
    expect(
      screen.getByText("The runner was unavailable; this answer is waiting for a manual grade."),
    ).toBeInTheDocument();
  });

  it("renders the reference solution only when the host passes one", () => {
    setup(studentDetails(graded.details));
    expect(screen.queryByText("Reference solution")).toBeNull();

    setup(studentDetails(graded.details), {
      solution: codeServer.toSolution(config, { seed: 0, itemId: "i", shuffle: false }),
    });
    expect(screen.getByText("Reference solution")).toBeInTheDocument();
  });

  it("says so when nothing was answered at all", () => {
    setup(null, { answer: null });
    expect(screen.getByText("Not answered.")).toBeInTheDocument();
  });

  // ADR-124 §3: a checked answer whose run is still to come has not failed.
  it("says nothing failed of an answer not graded yet, and shows the program and the key already", () => {
    setup(null, { points: null, solution: codeServer.toSolution(config, { seed: 0, itemId: "i", shuffle: false }) });
    expect(screen.getByText(student.prompt)).toBeInTheDocument();
    expect(screen.queryByText(/could not be run/)).toBeNull();
    expect(screen.queryByText("Not answered.")).toBeNull();
    // The student's own region, inside the template's locked lines.
    expect(screen.getByText("Submitted code")).toBeInTheDocument();
    expect(screen.getByText(/return 6;/)).toBeInTheDocument();
    expect(screen.getByText("Reference solution")).toBeInTheDocument();
  });

  it("shows the student's program under the cases too", () => {
    setup(studentDetails(graded.details));
    expect(screen.getByText("Submitted code")).toBeInTheDocument();
  });

  it("says a graded answer with no breakdown could not be run", () => {
    setup(null);
    expect(screen.getByText(/could not be run/)).toBeInTheDocument();
  });

  /*
   * `gradings.details` is a union: this type's breakdown, or a grading-level
   * marker written when no type ever ran. A marker has no `cases`, and
   * reading it as a breakdown used to blank the whole feedback page.
   */
  it("survives a grading-level marker where a breakdown was expected", () => {
    setup({ reason: "config_unreadable" } as unknown as CodeDetails, { answer: null });
    expect(screen.getByText("Not answered.")).toBeInTheDocument();
    expect(screen.getByText(student.prompt)).toBeInTheDocument();
  });

  it("renders the statement through the host's markdown renderer", () => {
    setup(studentDetails(graded.details), {
      renderMarkdown: (source) => <em data-testid="md">{source}</em>,
    });
    expect(screen.getByTestId("md")).toHaveTextContent(student.prompt);
  });

  it("falls back to plain text, and still states the question with no details", () => {
    setup(null, { answer: null });
    expect(screen.queryByTestId("md")).toBeNull();
    expect(screen.getByText(student.prompt)).toBeInTheDocument();
  });

  it("hides the statement and the reference solution on request (#109), keeping the cases", () => {
    setup(graded.details, {
      audience: "teacher",
      solution: codeServer.toSolution(config, { seed: 0, itemId: "i", shuffle: false }),
      sections: { prompt: false, solution: false },
      renderMarkdown: (source: string) => <span data-testid="md">{source}</span>,
    });
    expect(screen.queryByTestId("md")).toBeNull();
    expect(screen.queryByText("Reference solution")).toBeNull();
    expect(screen.getAllByText("Passed").length).toBeGreaterThan(0);
  });
});
