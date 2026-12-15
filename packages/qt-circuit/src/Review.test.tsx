/**
 * Review smoke tests.
 *
 * The one property worth a suite of its own is the AUDIENCE: the teacher's
 * reference and the names of the hidden stimuli are a key, and a student's
 * view of the same grading must not carry either (decision D15).
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CircuitReview } from "./Review.js";
import type {
  CircuitDetails,
  CircuitSolution,
  CircuitStudent,
  Schematic,
  SeriesSet,
} from "./schema.js";

vi.mock("./canvas/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./canvas/index.js")>();
  return {
    ...actual,
    SchematicView: ({ schematic }: { schematic: Schematic }) => (
      <div data-testid="schematic-view">{schematic.components.length}</div>
    ),
    Plot: ({ title, hideInput }: { title?: string; hideInput?: boolean }) => (
      <div data-testid="plot" data-hide-input={hideInput === true ? "yes" : "no"}>
        {title}
      </div>
    ),
  };
});

const series = (): SeriesSet => ({ t: [0, 1e-3], vin: [0, 1], vout: [0, 0.5], iout: [0, 0] });

const drawn: Schematic = {
  components: [{ id: "c1", kind: "R", x: 200, y: 200, m: [1, 0, 0, 1], name: "R1", value: "1.59k" }],
  wires: [],
};

const reference: Schematic = {
  components: [
    { id: "c1", kind: "R", x: 200, y: 200, m: [1, 0, 0, 1], name: "R1", value: "1.59k" },
    { id: "c2", kind: "C", x: 300, y: 200, m: [1, 0, 0, 1], name: "C1", value: "100n" },
  ],
  wires: [],
};

const student: CircuitStudent = {
  prompt: "Wire a low-pass filter.",
  palette: { kinds: ["R", "C", "GND"], maxComponents: 4 },
  supplies: { vcc: null, vee: null },
  commonGround: true,
  visibleStimuli: [],
  hiddenCount: 2,
  hiddenPoints: 2,
  canSimulate: false,
  showExpected: false,
  simulationsPerMinute: 10,
};

const solution: CircuitSolution = { reference };

const details: CircuitDetails = {
  mode: "simulation",
  runner: "ok",
  netlist: { components: 1, nets: 2, issues: ["floating_pin:R1.2"] },
  stimuli: [
    { name: "1 kHz", visible: true, points: 1, ok: true, error: 0.012, series: series(), expected: series() },
    { name: "the sneaky one", visible: false, points: 1, ok: false, error: 0.4, series: null, expected: null, reason: "spice_failed" },
  ],
  earned: 1,
  total: 2,
};

function setup(overrides: Partial<React.ComponentProps<typeof CircuitReview>> = {}) {
  render(
    <CircuitReview
      student={student}
      answer={{ schematic: drawn }}
      solution={solution}
      details={details}
      points={1}
      maxPoints={2}
      audience="teacher"
      {...overrides}
    />,
  );
}

describe("CircuitReview, periodic (ADR-155 §5)", () => {
  it("says why a periodic stimulus failed, in words", () => {
    const periodic: CircuitDetails = {
      ...details,
      stimuli: [
        {
          name: "Free run",
          visible: true,
          points: 1,
          ok: false,
          error: null,
          periodic: { measured: "no_oscillation", expected: null, failed: [] },
          series: series(),
          expected: null,
          reason: "no_oscillation",
        },
      ],
    };
    setup({ details: periodic, audience: "student" });
    expect(screen.getByText("No oscillation")).toBeInTheDocument();
  });

  it("pairs a plot with its stimulus by rank, not by name: two stimuli may share one", () => {
    const run = (name: string) => ({ name, visible: true, points: 1, ok: true, error: 0, series: series(), expected: null });
    const tran = { kind: "tran" as const, stopMs: 5, skipMs: 0, points: 500 };
    const twins: CircuitStudent = {
      ...student,
      visibleStimuli: [
        { name: "Run", source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 }, sourceOhms: 0, load: { kind: "open" }, analysis: tran, points: 1 },
        { name: "Run", source: { kind: "none" }, sourceOhms: 0, load: { kind: "open" }, analysis: tran, points: 1 },
      ],
    };
    setup({ student: twins, details: { ...details, stimuli: [run("Run"), run("Run")] } });
    expect(screen.getAllByTestId("plot").map((p) => p.getAttribute("data-hide-input"))).toEqual(["no", "yes"]);
  });
});

describe("CircuitReview", () => {
  it("puts the reference beside the answer, for a teacher", () => {
    setup();
    const views = screen.getAllByTestId("schematic-view");
    expect(views).toHaveLength(2);
    expect(screen.getByText("Reference circuit")).toBeInTheDocument();
  });

  it("reads an ungraded answer as a dash, never as zero points", () => {
    setup({ points: null });
    expect(screen.getByText("— / 2 points")).toBeInTheDocument();
  });

  it("never shows the reference to a student", () => {
    setup({ audience: "student" });
    expect(screen.getAllByTestId("schematic-view")).toHaveLength(1);
    expect(screen.queryByText("Reference circuit")).not.toBeInTheDocument();
  });

  it("numbers a hidden stimulus for a student and names it for a teacher", () => {
    setup({ audience: "student" });
    expect(screen.getByText("#1")).toBeInTheDocument();
    expect(screen.queryByText("the sneaky one")).not.toBeInTheDocument();
  });

  it("names a hidden stimulus for a teacher", () => {
    setup();
    expect(screen.getByText("the sneaky one")).toBeInTheDocument();
  });

  it("turns the stored diagnostics back into sentences", () => {
    setup();
    expect(screen.getByText("Components: 1 · Nets: 2")).toBeInTheDocument();
    expect(screen.getByText("R1.2 was not connected.")).toBeInTheDocument();
  });

  it("shows the score, the verdict, the error and the reason", () => {
    setup();
    expect(screen.getByText("1 / 2 points")).toBeInTheDocument();
    expect(screen.getByText("Passed")).toBeInTheDocument();
    expect(screen.getByText("1.2 %")).toBeInTheDocument();
    expect(screen.getByText("The simulator refused this circuit")).toBeInTheDocument();
  });

  it("plots the stimuli that produced a waveform, and only those", () => {
    setup();
    const plots = screen.getAllByTestId("plot");
    expect(plots).toHaveLength(1);
    expect(plots[0]).toHaveTextContent("1 kHz");
  });

  it("says in one line that the grade is the teacher's", () => {
    setup({
      details: { ...details, mode: "manual", runner: "none" },
    });
    expect(screen.getByText("This circuit is graded by the teacher.")).toBeInTheDocument();
  });

  it("says in one line that the simulator was unavailable", () => {
    setup({ details: { ...details, runner: "unavailable" } });
    expect(
      screen.getByText(
        "The simulator was unavailable; this answer is waiting for a manual grade.",
      ),
    ).toBeInTheDocument();
  });

  it("reads a grading-level marker without pretending it is a breakdown", () => {
    setup({ answer: null, details: null });
    expect(screen.getByText("Not answered.")).toBeInTheDocument();
    expect(screen.queryByTestId("schematic-view")).not.toBeInTheDocument();
  });

  it("reads an AC stimulus's error in dB and degrees, never as a share of a swing", () => {
    const bode: SeriesSet = { kind: "ac", f: [10, 100], magDb: [0, -3], phaseDeg: [0, -45] };
    setup({
      details: {
        ...details,
        stimuli: [
          {
            name: "Bode",
            visible: true,
            points: 1,
            ok: false,
            error: null,
            envelope: { worstDb: 1.84, worstDeg: 12.4, outside: 3 },
            series: bode,
            expected: bode,
          },
          {
            name: "gain only",
            visible: false,
            points: 1,
            ok: true,
            error: null,
            envelope: { worstDb: 0.3, worstDeg: null, outside: 0 },
            series: null,
            expected: null,
          },
        ],
      },
      audience: "student",
    });
    expect(screen.getByText("1.8 dB · 12°")).toBeInTheDocument();
    expect(screen.getByText("0.3 dB")).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    // A hidden sweep that ran is a verdict, not "Not run", even without its curves.
    expect(screen.getByText("Passed")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.queryByText("Not run")).not.toBeInTheDocument();
  });

  it("hides the statement and the reference circuit on request (#109), keeping the answer", () => {
    setup({ sections: { prompt: false, solution: false }, renderMarkdown: (source: string) => <span data-testid="md">{source}</span> });
    expect(screen.queryByTestId("md")).toBeNull();
    expect(screen.getAllByTestId("schematic-view")).toHaveLength(1);
    expect(screen.queryByText("Reference circuit")).toBeNull();
    expect(screen.getByText("the sneaky one")).toBeInTheDocument();
  });
});
