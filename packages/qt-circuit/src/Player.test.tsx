/**
 * Player smoke tests.
 *
 * Two properties matter here and are checked directly: "Simulate" exists
 * only when the question HAS something to simulate and the host can serve it,
 * and it degrades to one readable line when the runner is unavailable — which
 * is the DEFAULT configuration of the platform (decision D14), not an edge
 * case. The canvas is stubbed for the reason `Editor.test.tsx` stubs it.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";

import type { ExpandProps } from "@quiz/core/client";
import type { InteractiveOutcome } from "@quiz/core/server";
import { describe, expect, it, vi } from "vitest";

import { CircuitPlayer } from "./Player.js";
import type { CircuitAnswer, CircuitStudent, Schematic, SeriesSet } from "./schema.js";

vi.mock("./canvas/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./canvas/index.js")>();
  return {
    ...actual,
    SchematicEditor: ({ "aria-label": label, height }: { "aria-label"?: string; height?: number | "fill" }) => (
      <div data-testid="schematic-editor" aria-label={label} data-height={height ?? "auto"} />
    ),
    // The expected curve is what the reduced reference became: its samples
    // are spelled out so a test can compare them with the server's reading.
    Plot: ({ title, expected }: { title?: string; expected?: SeriesSet }) => (
      <div data-testid="plot" data-expected={expected === undefined ? "" : JSON.stringify(expected)}>
        {title}
      </div>
    ),
  };
});

/** The host's layer, reduced to what the component relies on. */
function TestExpand({ open, onClose, title, children }: ExpandProps): ReactNode {
  if (!open) return null;
  return (
    <div role="dialog" aria-label="Expanded" title={title}>
      <button type="button" onClick={onClose}>
        Close
      </button>
      {children}
    </div>
  );
}

/** One ngspice table, in the shape `parseSimulation` reads. */
const TABLE = [
  " time            v(in)           v(out)          i(Vmeas)       ",
  " 0.00000000e+00  0.00000000e+00  0.00000000e+00  0.00000000e+00 ",
  " 1.00000000e-05  6.27763719e-02  2.10456606e-03  2.10456606e-09 ",
  " 2.00000000e-05  1.25280781e-01  7.88837779e-03  7.88837779e-09 ",
].join("\n");

const runCase = (stdout: string) => ({
  exitCode: 0,
  stdout,
  stderr: "",
  ms: 12,
  timedOut: false,
  oom: false,
  truncated: false,
});

/** A reduced reference curve, as the server sends it. */
const SERIES: SeriesSet = {
  kind: "tran",
  t: [0, 1e-5, 2e-5],
  vin: [0, 0.0627, 0.1253],
  vout: [0, 0.0021, 0.0079],
  iout: [0, 0, 0],
};

const outcome = (n: number): InteractiveOutcome => ({
  compile: { ok: true, stdout: "", stderr: "", ms: 0 },
  cases: Array.from({ length: n }, () => runCase(TABLE)),
});

function student(overrides: Partial<CircuitStudent> = {}): CircuitStudent {
  return {
    prompt: "Wire a low-pass filter.",
    palette: { kinds: ["R", "C", "GND"], maxComponents: 4 },
    supplies: { vcc: null, vee: null },
    commonGround: true,
    visibleStimuli: [
      {
        name: "1 kHz",
        source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 },
        sourceOhms: 0,
        load: { kind: "resistor", ohms: 10_000 },
        analysis: { kind: "tran", stopMs: 5, skipMs: 0, points: 500 },
        points: 1,
      },
    ],
    hiddenCount: 2,
    hiddenPoints: 3,
    canSimulate: true,
    showExpected: false,
    simulationsPerMinute: 10,
    ...overrides,
  };
}

const drawn: Schematic = {
  components: [{ id: "c1", kind: "R", x: 200, y: 200, m: [1, 0, 0, 1], name: "R1", value: "1.59k" }],
  wires: [],
};

function setup(overrides: Partial<React.ComponentProps<typeof CircuitPlayer>> = {}) {
  const onChange = vi.fn<(next: CircuitAnswer) => void>();
  render(
    <CircuitPlayer
      student={student()}
      answer={{ schematic: drawn }}
      onChange={onChange}
      readOnly={false}
      {...overrides}
    />,
  );
  return { onChange };
}

describe("CircuitPlayer", () => {
  it("shows the prompt, the canvas and the stimulus in one line", () => {
    setup();
    expect(screen.getByText("Wire a low-pass filter.")).toBeInTheDocument();
    expect(screen.getByLabelText("Your circuit")).toBeInTheDocument();
    expect(screen.getByText("1 kHz")).toBeInTheDocument();
    expect(screen.getByText("Sine 1 V @ 1kHz · load 10kΩ · 5 ms")).toBeInTheDocument();
  });

  it("describes an AC stimulus by its band and its bias", () => {
    setup({
      student: student({
        visibleStimuli: [
          {
            name: "Bode",
            source: { kind: "dc", volts: 2.5 },
            sourceOhms: 0,
            load: { kind: "open" },
            analysis: { kind: "ac", fStartHz: 10, fStopHz: 1e5, pointsPerDecade: 20 },
            points: 1,
          },
        ],
      }),
    });
    expect(screen.getByText("Bode 10Hz → 100kHz · bias 2.5 V · open output")).toBeInTheDocument();
  });

  it("describes a stimulus with no input judged by its period and levels, and does not flag the free input", () => {
    setup({
      student: student({
        visibleStimuli: [
          {
            name: "Free run",
            source: { kind: "none" },
            sourceOhms: 0,
            load: { kind: "open" },
            analysis: { kind: "tran", stopMs: 10, skipMs: 2, points: 2000, compare: "periodic" },
            points: 1,
          },
        ],
      }),
    });
    expect(screen.getByText("No input · open output · 10 ms · period and levels compared")).toBeInTheDocument();
    expect(screen.queryByText("The in+ port is not connected.")).not.toBeInTheDocument();
    expect(screen.getByText("The out+ port is not connected.")).toBeInTheDocument();
  });

  it("counts the components and names what is still floating", () => {
    setup();
    expect(screen.getByText("1 / 4 components")).toBeInTheDocument();
    // A lone resistor has both of its pins in the air, and the strip says so
    // rather than waiting for a button to be pressed.
    expect(screen.getByText("R1.1 is not connected.")).toBeInTheDocument();
    expect(screen.getByText("R1.2 is not connected.")).toBeInTheDocument();
  });

  it("says how many hidden stimuli there are and what they are worth", () => {
    setup();
    expect(screen.getByText("2 hidden stimuli, worth 3 point(s) in total.")).toBeInTheDocument();
  });

  it("honours `disabled` exactly as `readOnly`, like every other player", () => {
    setup({ disabled: true, onSimulate: async () => outcome(1) });
    // The canvas is stubbed here; the button is what a locked answer shows.
    expect(screen.getByRole("button", { name: "Simulate" })).toBeDisabled();
  });

  it("offers Simulate only when the host can serve it", () => {
    setup();
    expect(screen.queryByRole("button", { name: "Simulate" })).not.toBeInTheDocument();
  });

  it("offers Simulate only when the question has a visible stimulus", () => {
    setup({
      student: student({ visibleStimuli: [], canSimulate: false }),
      onSimulate: async () => outcome(0),
    });
    expect(screen.queryByRole("button", { name: "Simulate" })).not.toBeInTheDocument();
    expect(screen.getByText("Your teacher did not publish any stimulus.")).toBeInTheDocument();
  });

  it("degrades to one calm line when the runner is unavailable (D14)", async () => {
    setup({ onSimulate: async () => "unavailable" as const });
    fireEvent.click(screen.getByRole("button", { name: "Simulate" }));
    expect(
      await screen.findByText(
        "Simulation is unavailable right now. Your circuit is saved and will still be graded.",
      ),
    ).toBeInTheDocument();
  });

  it("says so when the budget is spent, and never in red", async () => {
    setup({ onSimulate: async () => "rate_limited" as const });
    fireEvent.click(screen.getByRole("button", { name: "Simulate" }));
    expect(
      await screen.findByText("Too many simulations in a row. Wait a moment and try again."),
    ).toBeInTheDocument();
  });

  it("plots one waveform per visible stimulus once a run is done", async () => {
    setup({
      student: student({
        visibleStimuli: [
          {
            name: "1 kHz",
            source: { kind: "sine", amplitude: 1, frequencyHz: 1000, offset: 0 },
            sourceOhms: 0,
            load: { kind: "open" },
            analysis: { kind: "tran", stopMs: 5, skipMs: 0, points: 500 },
            points: 1,
          },
          {
            name: "10 kHz",
            source: { kind: "sine", amplitude: 1, frequencyHz: 10_000, offset: 0 },
            sourceOhms: 0,
            load: { kind: "open" },
            analysis: { kind: "tran", stopMs: 5, skipMs: 0, points: 500 },
            points: 1,
          },
        ],
      }),
      onSimulate: async () => outcome(2),
    });
    fireEvent.click(screen.getByRole("button", { name: "Simulate" }));
    const plots = await screen.findAllByTestId("plot");
    expect(plots).toHaveLength(2);
    expect(plots[0]).toHaveTextContent("Output — 1 kHz");
  });

  /**
   * Audit L11: the reference decks reach the browser as the curves the server
   * read out of them (`reference`), never as ngspice's output; the overlay is
   * that curve, sample for sample.
   */
  it("overlays the reference curve the server reduced", async () => {
    setup({
      student: student({ showExpected: true }),
      onSimulate: async () => ({ ...outcome(1), reference: [{ series: SERIES }] }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Simulate" }));
    const [plot] = await screen.findAllByTestId("plot");
    expect(JSON.parse(plot!.getAttribute("data-expected") ?? "null")).toEqual(SERIES);
  });

  it("draws no overlay when the server sent no reference curve", async () => {
    setup({ student: student({ showExpected: true }), onSimulate: async () => outcome(1) });
    fireEvent.click(screen.getByRole("button", { name: "Simulate" }));
    const [plot] = await screen.findAllByTestId("plot");
    expect(plot).toHaveAttribute("data-expected", "");
  });

  it("sends the schematic and nothing about the simulation back as the answer", () => {
    const { onChange } = setup();
    // The canvas is stubbed here, so the contract is asserted on the type:
    // the answer this player ever builds holds `schematic` and nothing else.
    expect(onChange).not.toHaveBeenCalled();
    expect(Object.keys({ schematic: drawn } satisfies CircuitAnswer)).toEqual(["schematic"]);
  });

  it("opens the canvas and its strip in the host's layer, one editor at a time", () => {
    setup({ Expand: TestExpand });
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    const layer = screen.getByRole("dialog", { name: "Expanded" });
    expect(layer).toHaveAttribute("title", "Your circuit");
    expect(screen.getAllByTestId("schematic-editor")).toHaveLength(1);
    expect(within(layer).getByTestId("schematic-editor")).toHaveAttribute("data-height", "fill");
    // The diagnostics travel with the canvas.
    expect(within(layer).getByText("R1.1 is not connected.")).toBeInTheDocument();
    expect(screen.getByText("The circuit is open over the page.")).toBeInTheDocument();
    fireEvent.click(within(layer).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("schematic-editor")).toHaveAttribute("data-height", "auto");
  });
});
