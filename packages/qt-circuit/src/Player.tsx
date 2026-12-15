/**
 * The student's view of a `circuit` question (docs/spec/04 §4.11).
 *
 * The ONE thing this screen is for is the drawing: the canvas is the primary
 * surface, everything else is a line of support around it. "Simulate" is
 * SECONDARY on purpose — a student who never presses it can still answer, and
 * a student who presses it is only checking what they already drew.
 *
 * The strip under the canvas is the whole ergonomics of the type: a netlist
 * extracted at every keystroke says what is still floating, and the same
 * issues light the pins they name. Nothing there is a grade; the answer is
 * saved either way.
 *
 * "Simulate" is optional. With `RUNNER_MODE=stub` — the default until a
 * machine with Podman exists (decision D14) — `onSimulate` resolves with
 * `"unavailable"` and the panel says so in one calm line.
 *
 * EXPAND, as in the `diagram` player (ADR-046 addendum): when the host lends
 * a layer (`PlayerProps.Expand`), a button opens the canvas and its strip
 * over the page; under 1024 px the inline canvas is a picture that opens it.
 * `ExpandableCanvas` of `@quiz/ui` is that behaviour, shared by both.
 */
import { useMemo, useState } from "react";

import { fmt, plural, resolveStrings } from "@quiz/core/client";
import type { PlayerProps } from "@quiz/core/client";
import type { SimulateOutcome } from "@quiz/core/server";

import { CIRCUIT_LIBRARY, Plot, SchematicEditor, SchematicView, type CanvasStrings } from "./canvas/index.js";
import { parseSimulation, type SimulationResult } from "./grade.js";
import { formatValue, LIBRARY, offeredKinds, PORT_IDS, type PortId } from "./library.js";
import { extractNets, type NetlistIssue } from "./netlist.js";
import { biasOf, drivesNothing, isInputFree, isPeriodic, type CircuitAnswer, type CircuitStudent, type Load, type Source, type StudentStimulus } from "./schema.js";
import { PLAYER_STRINGS, type CircuitPlayerStrings } from "./strings.js";
import { badge, Button, card, cx, ExpandableCanvas, hint, isLocked, markdown, sectionTitle } from "@quiz/ui";

import { strip } from "./styles.js";

interface CircuitPlayerProps extends PlayerProps<CircuitStudent, CircuitAnswer> {
  /**
   * Runs the VISIBLE stimuli and resolves with the runner's outcome, whose
   * cases are those stimuli in order, and the reference curves the server
   * reduced beside them when the question publishes them (audit L11). The
   * host posts to `POST /attempts/:id/simulate`, which assembles the netlist
   * server-side (invariant 14); nothing about the simulation is ever stored
   * in the answer.
   */
  onSimulate?: ((answer: CircuitAnswer) => Promise<SimulateOutcome>) | undefined;
  /** Alias of `readOnly`, for hosts that speak in disabled controls. */
  disabled?: boolean | undefined;
  strings?: Partial<CircuitPlayerStrings> | undefined;
  /** The canvas has a dictionary of its own; the host translates it too. */
  canvasStrings?: Partial<CanvasStrings> | undefined;
}

type SimState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "unavailable" }
  | { status: "rate_limited" }
  | { status: "failed" }
  | { status: "done"; results: SimulationResult[] };

/** One netlist issue in the student's words. */
function sentence(issue: NetlistIssue, s: CircuitPlayerStrings): string {
  switch (issue.code) {
    case "floating_pin":
      return fmt(s.issueFloatingPin, { ref: issue.ref });
    case "unconnected_port":
      return fmt(s.issueUnconnectedPort, { ref: issue.ref });
    case "dangling_wire":
      return fmt(s.issueDanglingWire, { ref: issue.ref });
    case "no_ground":
      return s.issueNoGround;
    case "missing_value":
      return fmt(s.issueMissingValue, { ref: issue.ref });
    case "invalid_value":
      return fmt(s.issueInvalidValue, { ref: issue.ref });
    case "value_out_of_range":
      return fmt(s.issueValueOutOfRange, { ref: issue.ref });
    case "duplicate_name":
      return fmt(s.issueDuplicateName, { ref: issue.ref });
    case "too_many_components":
      return s.issueTooManyComponents;
    case "kind_not_allowed":
      return fmt(s.issueKindNotAllowed, { ref: issue.ref });
    default:
      return issue.ref;
  }
}

/** `Sine 1 V @ 1 kHz · load 10 kΩ · 5 ms`: what a stimulus is, in one line. */
function describeSource(source: Source, s: CircuitPlayerStrings): string {
  switch (source.kind) {
    case "none":
      return s.srcNone;
    case "dc":
      return fmt(s.srcDc, { volts: formatValue(source.volts) });
    case "sine":
      return fmt(s.srcSine, {
        amplitude: formatValue(source.amplitude),
        frequency: `${formatValue(source.frequencyHz)}Hz`,
      });
    case "pulse":
      return fmt(s.srcPulse, {
        low: formatValue(source.low),
        high: formatValue(source.high),
        frequency: `${formatValue(source.frequencyHz)}Hz`,
      });
    case "step":
      return fmt(s.srcStep, {
        from: formatValue(source.from),
        to: formatValue(source.to),
        atMs: formatValue(source.atMs),
      });
  }
}

function describeLoad(load: Load, s: CircuitPlayerStrings): string {
  switch (load.kind) {
    case "open":
      return s.loadOpen;
    case "resistor":
      return fmt(s.loadResistor, { value: formatValue(load.ohms) });
    case "capacitor":
      return fmt(s.loadCapacitor, { value: formatValue(load.farads) });
  }
}

/**
 * `Bode 10Hz → 100kHz · bias 0 V · open output` for an AC stimulus: the
 * analysis first, because it says what the plot will be, then the operating
 * point the circuit is linearised around.
 */
function describeStimulus(stimulus: StudentStimulus, s: CircuitPlayerStrings): string {
  const { analysis, source } = stimulus;
  if (analysis.kind === "ac") {
    return [
      fmt(s.sweep, {
        from: `${formatValue(analysis.fStartHz)}Hz`,
        to: `${formatValue(analysis.fStopHz)}Hz`,
      }),
      fmt(s.srcBias, { volts: formatValue(biasOf(source)) }),
      describeLoad(stimulus.load, s),
    ].join(" · ");
  }
  return [
    describeSource(source, s),
    describeLoad(stimulus.load, s),
    fmt(s.window, { ms: formatValue(analysis.stopMs) }),
    ...(isPeriodic(analysis) ? [s.comparedPeriodic] : []),
  ].join(" · ");
}

export function CircuitPlayer({
  student,
  answer,
  onChange,
  readOnly,
  disabled,
  onSimulate,
  strings,
  canvasStrings,
  renderMarkdown,
  Expand,
  onCanvasShortcuts,
}: CircuitPlayerProps) {
  const s = resolveStrings(PLAYER_STRINGS, strings);
  const locked = isLocked(readOnly, disabled);
  const [sim, setSim] = useState<SimState>({ status: "idle" });

  const schematic = useMemo(
    () => answer?.schematic ?? { components: [], wires: [] },
    [answer],
  );

  /*
   * The netlist is extracted at every keystroke, not on a button: the strip
   * it feeds is what tells a student that a pin is still in the air, and a
   * diagnostic that only appears when you ask for it is a diagnostic nobody
   * reads. It is the SAME extractor the grader runs (`netlist.ts`), so what
   * the strip says is what the grade will be based on.
   */
  const netlist = useMemo(
    () =>
      extractNets(schematic, {
        commonGround: student.commonGround,
        palette: student.palette,
        supplies: student.supplies,
        // The student knows the visible stimuli only: when none of them
        // drives the input, the free input is the question, not a mistake.
        inputFree: isInputFree(student.visibleStimuli),
      }),
    [schematic, student.commonGround, student.palette, student.supplies, student.visibleStimuli],
  );

  /*
   * An issue names a pin as `R1.2` — a designator and a PIN NAME, because
   * that is what a student reads on the symbol. The canvas wants the instance
   * and the pin INDEX, so the two are reconciled here, through the library
   * that owns the pin order.
   */
  const { highlightPins, highlightPorts } = useMemo(() => {
    const pins: { c: string; p: number }[] = [];
    const ports: PortId[] = [];
    for (const issue of netlist.issues) {
      if (issue.code === "unconnected_port") {
        if ((PORT_IDS as readonly string[]).includes(issue.ref)) ports.push(issue.ref as PortId);
        continue;
      }
      const dot = issue.ref.lastIndexOf(".");
      const name = dot === -1 ? issue.ref : issue.ref.slice(0, dot);
      const pinName = dot === -1 ? null : issue.ref.slice(dot + 1);
      const component = schematic.components.find((c) => c.name === name);
      if (component === undefined) continue;
      if (pinName === null) {
        pins.push({ c: component.id, p: 0 });
        continue;
      }
      const index = LIBRARY[component.kind].pins.findIndex((pin) => pin.name === pinName);
      if (index >= 0) pins.push({ c: component.id, p: index });
    }
    return { highlightPins: pins, highlightPorts: ports };
  }, [netlist.issues, schematic.components]);

  async function simulate() {
    if (onSimulate === undefined) return;
    setSim({ status: "running" });
    try {
      const outcome = await onSimulate({ schematic });
      if (outcome === "unavailable") {
        setSim({ status: "unavailable" });
        return;
      }
      if (outcome === "rate_limited") {
        setSim({ status: "rate_limited" });
        return;
      }
      setSim({ status: "done", results: parseSimulation(student, outcome) });
    } catch {
      setSim({ status: "failed" });
    }
  }

  const empty = schematic.components.length === 0 && schematic.wires.length === 0;
  const results = sim.status === "done" ? sim.results : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="whitespace-pre-wrap text-sm text-fg">
        {markdown(renderMarkdown, student.prompt)}
      </div>

      <ExpandableCanvas
        Expand={Expand}
        title={s.schematic}
        strings={s}
        locked={locked}
        preview={
          <SchematicView
            schematic={schematic}
            library={CIRCUIT_LIBRARY}
            height={280}
            flaggedPins={highlightPins}
            flaggedPorts={highlightPorts}
            {...(canvasStrings === undefined ? {} : { strings: canvasStrings })}
          />
        }
      >
        {(expanded) => (
          <div className={cx("flex flex-col gap-2", expanded && "h-full")}>
            <SchematicEditor
              aria-label={s.schematic}
              library={CIRCUIT_LIBRARY}
              value={schematic}
              onChange={(next) => onChange({ schematic: next })}
              palette={{
                kinds: offeredKinds(student.palette, student.supplies),
                maxComponents: student.palette.maxComponents,
              }}
              readOnly={locked}
              highlightPins={highlightPins}
              highlightPorts={highlightPorts}
              {...(expanded ? { height: "fill" as const } : {})}
              {...(canvasStrings === undefined ? {} : { strings: canvasStrings })}
              onShortcuts={onCanvasShortcuts}
            />
            {/*
             * One line, never a panel: it sits UNDER the drawing and must not
             * compete with it. The count first, because it is the budget; then
             * what is still wrong, in the order the extractor found it.
             */}
            <div className={strip} role="status">
              <span className={badge(netlist.counted > student.palette.maxComponents ? "danger" : "neutral")}>
                {fmt(s.components, { n: netlist.counted, max: student.palette.maxComponents })}
              </span>
              {/*
               * An untouched box is not a box full of mistakes: every port is
               * "unconnected" before the first wire, and a student who has drawn
               * nothing is told so by the canvas itself. The strip only speaks
               * once there is something to say about.
               */}
              {empty || netlist.issues.length === 0 ? (
                empty ? null : (
                  <span className="text-success">{s.complete}</span>
                )
              ) : (
                netlist.issues.map((issue, i) => (
                  <span key={`${issue.code}-${issue.ref}-${i}`} className="text-warning">
                    {sentence(issue, s)}
                  </span>
                ))
              )}
            </div>
          </div>
        )}
      </ExpandableCanvas>

      <section className={cx(card, "flex flex-col gap-3 p-4")}>
        <div className="flex flex-wrap items-center gap-3">
          <h3 className={sectionTitle}>{s.stimuli}</h3>
          {/*
           * Secondary, and to the right: the primary action of this screen is
           * the circuit above, and a filled button here would claim to be the
           * thing the student came for.
           */}
          {student.canSimulate && onSimulate !== undefined ? (
            <Button
              size="sm"
              className="ml-auto"
              disabled={locked || empty || sim.status === "running"}
              onClick={() => void simulate()}
            >
              {sim.status === "running" ? s.simulating : s.simulate}
            </Button>
          ) : null}
        </div>

        {student.visibleStimuli.length === 0 ? (
          <p className={hint}>{s.noStimuli}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {student.visibleStimuli.map((stimulus, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-2 text-[13px]">
                <span className="font-medium text-fg">{stimulus.name}</span>
                <span className="text-fg-muted">{describeStimulus(stimulus, s)}</span>
              </li>
            ))}
          </ul>
        )}

        {student.canSimulate && onSimulate !== undefined ? (
          <p className={hint}>{s.simulateHint}</p>
        ) : null}
        {empty && student.canSimulate && onSimulate !== undefined ? (
          <p className={hint}>{s.simulateNothing}</p>
        ) : null}

        {/* D14: a runner that is not there is a configuration, so it gets one
            calm line and never the red of a failure. */}
        {sim.status === "unavailable" ? (
          <p role="status" className="rounded-field bg-warning-soft px-3 py-2 text-[13px] text-warning">
            {s.simulateUnavailable}
          </p>
        ) : null}
        {sim.status === "rate_limited" ? (
          <p role="status" className="rounded-field bg-warning-soft px-3 py-2 text-[13px] text-warning">
            {s.simulateRateLimited}
          </p>
        ) : null}
        {sim.status === "failed" ? (
          <p role="status" className="rounded-field bg-danger-soft px-3 py-2 text-[13px] text-danger">
            {s.simulateFailed}
          </p>
        ) : null}

        {results === null ? null : (
          // One plot is a wide plot: a waveform read in half a column is a
          // waveform nobody can read. Two or more share the row.
          <div className={cx("grid gap-3", results.length > 1 && "sm:grid-cols-2")}>
            {results.map((result, i) => {
              const stimulus = student.visibleStimuli[i];
              return result.series === null ? (
                <p key={i} className={hint}>
                  {fmt(s.plot, { name: result.name })} — {s.noSeries}
                </p>
              ) : (
                <Plot
                  key={i}
                  title={fmt(s.plot, { name: result.name })}
                  series={result.series}
                  height={180}
                  {...(student.showExpected && result.expected !== null
                    ? { expected: result.expected }
                    : {})}
                  hideInput={stimulus !== undefined && drivesNothing(stimulus)}
                  periodic={result.periodic}
                  {...(canvasStrings === undefined ? {} : { strings: canvasStrings })}
                />
              );
            })}
          </div>
        )}

        {student.hiddenCount > 0 ? (
          <p className={hint}>{plural(s, "hiddenStimuli", student.hiddenCount, {
              count: student.hiddenCount,
              points: student.hiddenPoints,
            })}</p>
        ) : null}
      </section>
    </div>
  );
}

export default CircuitPlayer;
