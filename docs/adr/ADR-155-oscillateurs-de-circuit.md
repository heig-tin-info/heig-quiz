# ADR-155 — Oscillators in a circuit question: a fast-pole op-amp, a start-up kick, no input, a periodic comparison

## Status

Accepted (2026-12-15, the owner, with every recommendation of this record), for issue #1287 (the assistant authors electronics
questions: an astable at 2 kHz, a monostable, a Wien bridge).

Scope: the op-amp model every `circuit` deck emits (`packages/qt-circuit/src/spice.ts`),
a `none` source for a circuit that drives itself, and a `periodic` comparison of a
transient stimulus, with its tolerances, details and student feedback.

Relations: amends [ADR-019](ADR-019-simulation-de-circuit.md) §1 (a transient
stimulus may be judged by measurement instead of by waveform), §4 (the op-amp
model) and §6 (the reduced reference of a Simulate run carries a periodic
stimulus's measures, §5 below); extends [ADR-083](ADR-083-stimulus-frequentiel-de-circuit.md) by the same
pattern (a field of the analysis, its tolerances in the grading block);
amends `docs/spec/04-types-de-questions.md` §4.11.

## Context

The owner wants the MCP assistant to write the electronics questions of a
first-year course, and four of the first ones asked for are a 2 s integrator, a
2 kHz oscillator, a second-order passive band-pass and a monostable. The two
linear ones work today. The two others do not, for three independent reasons.

**The ideal op-amp of ADR-019 §4 cannot oscillate, and cannot switch reliably.**
It is one `E … TABLE` line: an instantaneous transfer with a 100 µV knee, a gain
of 150 000, no time constant. A relaxation oscillator (an op-amp with positive
feedback and an RC on its inverting input) has an operating point at 0 V that is
unstable, and ngspice simply stays on it: the transient is a flat line, forever.
A Wien bridge stays flat for the same reason. Worse, a circuit that must flip
between the rails, a Schmitt trigger or a monostable, aborts mid-run with
`Timestep too small … trouble with node "eu1_int2"` (the internal node of the
XSPICE `pwl` device ngspice 42 builds for a `TABLE`): with no delay in the loop,
the regenerative switch is an infinitely fast event the step control cannot
resolve. A differentiator driven by a square wave chatters at 245 kHz between
the rails, a numerical artefact the student would read as physics.

**A circuit with no input has nowhere to go.** Every stimulus drives `in+` with
a source. An oscillator has no input; the question would show a permanent
`unconnected_port in+` warning in the student's netlist strip (it does not
affect the grade: only `too_many_components` and `kind_not_allowed` zero it, as
a palette violation).

**A free-running signal cannot be graded by waveform.** ADR-019 §1 compares
`v(out)` sample by sample. Two correct oscillators whose first edge falls 0.1 ms
apart are out of phase for the whole window, and the RMS distance between two
squares in antiphase is the whole swing. The phase of a free-running oscillator
is an accident of its start-up, not something a student builds; its frequency,
its levels and its duty cycle are.

### Why the obvious fixes fail

A pole in the op-amp gives the loop the delay it lacks, but on its own it does
not start anything. With a pole τ and a loop gain Aβ, the fast unstable mode
grows at λ = Aβ/τ, about 10¹³ s⁻¹ for τ = 1 ns: the implicit (trapezoidal) step
of ngspice, far longer than 1/λ, does not follow it but tracks a quasi-static
equilibrium instead. Worked by hand on the step equations, an input offset k
leaves the pole node at y = −2k after one step: any small disturbance inside the
linear region is absorbed. The oscillator then starts only through the circuit's
own slow unstable mode, whose time constant is the timing RC, from whatever seed
the disturbance left: start ≈ RC·ln(Vsat / seed). A perturbation of the loop's
STATE (an initial condition on a node) is likewise cancelled by the bias point,
unless it is held, and holding it changes the bias point of every stable
circuit too (measured below). What survives is a disturbance of the op-amp's
INPUT, brief and small, present in every deck, and a pole that makes the
regenerative switch a finite event.

### Experiments

Each case below was drawn as a schematic, routed by the editor's router,
extracted by `extractNets` and emitted by `buildNetlist` exactly as a question
would be, then run in `localhost/quiz-runner-spice:latest` (ngspice 42) through
`podman --remote`, `--network none --cpus 1 --memory 512m`. The op-amp line was
rewritten per candidate model; a run counts as failed when ngspice exits
non-zero (an aborted run still prints a full-length table padded with zeros, so
the exit code is the only reliable signal, as `readCase` already assumes). The
harness lives outside the repository (phase A changes no production code); its
decks are reproduced in the appendix.

The candidate retained (§1 below) is called *new*. "Twin" is an equivalent
circuit with other values (the same RC products, the same ratios), compared to
its twin by `compareSeries` under the same model: it measures whether grading a
correct but different answer stays exact.

| Circuit | Today | New (τ = 1 ns) | New (τ = 0.1 ns) |
|---|---|---|---|
| Astable 2 kHz (R1 = R2 = 10k, R3 = 22.76k, C = 10n), no input | flat 0 V | f = 2000.0 Hz, ±15 V, first edge at 4.67 ms; twin RMS 5·10⁻¹⁰ | same: f = 2000.0, twin 4·10⁻¹⁰ |
| Function generator (Schmitt + integrator), 5 kHz, no input | flat 0 V | f = 5000.0, triangle ±7.48 V, square ±15 V, first edge 0.96 ms | f = 5000.1 |
| Monostable (100 nF, 10k, diode clamp, triggered at 100 Hz) | aborts (`Timestep too small`) | pulses 726, 735, 735 µs (theory 739) | same |
| Schmitt trigger, ±1 V sine | aborts | f = 1000, ±15 V; twin 1.2·10⁻⁹ | same; twin 7·10⁻¹⁰ |
| Wien bridge 2 kHz, K = 3.1 | flat 0 V | starts at 32 ms, f = 1975.7 | same, f = 1975.6 |
| Wien bridge 2 kHz, K = 3.5 | flat 0 V | starts at 6.2 ms, f = 1881 (clipped) | same |
| Sallen-Key low-pass 5 kHz, sine | reference | RMS vs today 5.6·10⁻⁵ | 6.1·10⁻⁵ |
| Sallen-Key, ±1 V square | reference | 1.5·10⁻⁵ | 1.5·10⁻⁵ |
| Inverting ×10, square | reference | 4.2·10⁻⁵ | 1.7·10⁻⁵ |
| Integrator RC = 1 ms, step | reference | 4.7·10⁻¹⁰ | 4.4·10⁻¹⁰ |
| Integrator 2 s, step over 1 s | reference | 5·10⁻¹¹ | 1.3·10⁻¹² |
| Comparator, ±1 V sine | rails exactly ±15 | rails 15.04 (trapezoidal ringing), RMS vs today 0.062, twin 0 | rails 15.006, RMS 0.050, twin 0 |
| Differentiator, ±1 V square | 245 kHz chatter between the rails | clean spikes | clean spikes |
| Sallen-Key AC 10 Hz to 1 GHz | reference | worst 2·10⁻⁸ dB | 0 dB, 0.0002° |
| Inverting ×10 AC to 1 GHz | reference | 9·10⁻⁷ dB, 0.026° | 9·10⁻⁹ dB, 0.0026° |
| Integrator AC to 1 GHz | reference | ≤ 4·10⁻⁸ dB | 0 dB |
| Differentiator AC (RC = 100 µs) | reference | +0.02 dB at 10 MHz, +2.1 dB at 100 MHz, −15.5 dB at 1 GHz | 0.002 dB at 10 MHz, 0.2 dB at 100 MHz, worst 0.83 dB / 35° near 400 MHz |

The candidates that were measured and dropped:

| Candidate | What happened |
|---|---|
| Pole only (no kick) | astable and Wien flat, as predicted |
| Current pulse into the pole node | starts late and irregularly (5 periods in 8 ms), the pulse being absorbed |
| `.ic v(pole) = 1 mV` (or 1 µV), i.e. a held initial condition | the astable starts in 2 ms, but the bias point of every circuit moves: Sallen-Key square off by 5 % RMS even at 1 µV, an integrator driven by a square goes from saturated to a 0–1 V triangle, the monostable loses its first pulse |
| A saturating input kick (30 V, 1 ns) | astables start at once (15 periods in 8 ms), but the 2 s integrator aborts at 2.2 ns, a Wien bridge clips at 3 V instead of the rails, an integrator keeps a 4·10⁻⁵ V offset |
| Plain `TABLE` (no leak) with pole and 1 mV kick | the Wien bridge with K = 3.1 aborts; with τ = 0.1 ns the Sallen-Key square aborts |
| Leak `TABLE` without a pole | the monostable and the Schmitt trigger still abort |
| `tanh` B-source instead of `TABLE` | starts, but frequencies off by 0.2 % to 6 %: a B-source gets no breakpoint step control at the switch |
| `.options method=gear` (global) | also cures the differentiator chatter and the comparator ringing, but shifts results (Wien K = 3.1 starts at 69 ms instead of 32, Sallen-Key RMS vs today 6·10⁻⁴) and a BJT astable aborts; not needed with the leak |
| A second, unity-slope `TABLE` after the pole, to clamp the output exactly at the rails | the XSPICE `pwl` smooths around its breakpoints: the rails become ±14.25 V |
| Larger or longer kicks (10 mV × 10 ns, 1 mV × 1 µs, 100 mV × 10 ns) | all pass; start 20 to 30 % sooner, integrator disturbance up to 5·10⁻⁷ V instead of 10⁻⁹ |

A BJT astable (no op-amp, 5 V) does not complete in reasonable time under any
model (148 000 steps, about 6 s); it is outside this record.

**What the periodic measure needs.** On the full `linearize` table, with the
crossings of the mid level interpolated linearly, the astable's frequency reads
2000.0 Hz with 2000 points over 8 ms (a step of T/125) and 1998.9 to 2003.2 Hz
with 500 points (T/31): 0.16 %. Its high and low durations read 252/248 µs, a
±0.8 % asymmetry that comes from the step and reverses under `gear`. On the
250-point decimated series the grading stores, the same astable reads 2008 Hz,
and the Wien bridge (138 periods in a 70 ms window) reads 515 Hz: decimation
aliases a fast oscillation. The measure must therefore be taken on the full
table, as ADR-083 does for the Bode envelope.

## Decision

1. **Every op-amp is an instance of one generated subcircuit**, in transient and
   in AC, for the reference and for the answer alike. `spice.ts` emits the op-amp
   as `X<name> <-> <+> <out> opamp_ideal` (the element letter moves from `E` to
   `X`) and adds one card per deck, through the model-card mechanism the diodes
   already use:

   ```
   .subckt opamp_ideal inm inp out
   Vkick kick 0 PWL(0 0 5e-10 1e-3 1e-9 0)
   Eamp x 0 TABLE {V(inp,inm)+V(kick)} = (-100, vee-1e-3) (-1e-4, vee) (1e-4, vcc) (100, vcc+1e-3)
   Rpole x y 1
   Cpole y 0 1e-10
   Eout out 0 y 0 1
   .ends opamp_ideal
   ```

   with `vee`/`vcc` the question's rails as today (±15 V by default). Three
   changes to ADR-019 §4, each needed:
   - a **pole** of τ = 0.1 ns (1 Ω, 100 pF) behind the clamp, which turns the
     regenerative switch into a finite event the step control resolves;
   - a **leak** beyond the rails: past ±100 V of differential input the output
     still moves, by 1 mV per 100 V, so the Jacobian is never exactly flat; this
     is what keeps a Wien bridge and a Sallen-Key square from aborting;
   - a **start-up kick**, below.

   The subcircuit's names are local to it, so no designator of the student's
   can collide with `Vkick` or `Rpole`. The open-loop gain, the 100 µV knee and
   the rails are those of ADR-019; the model is still ideal for every question a
   first-year course asks below 10 MHz.

2. **The start-up kick is an input offset of 1 mV for 1 ns, at t = 0, inside
   the model.** It is deterministic (the same deck gives the same curve), it is
   in every deck whether the circuit oscillates or not, and it needs neither a
   global `uic` (which would skip the operating point of every circuit and give
   every biased amplifier a start-up transient) nor an `.ic` (whose hold moves
   the bias point, measured above). Its trace on a stable circuit is at most a
   few nanovolts. In AC the PWL source has no AC magnitude and changes nothing.

   The consequence an author must know: a relaxation oscillator grows from that
   seed through its own timing constant, and its first edge comes after roughly
   20 times that RC (4.7 ms for the 2 kHz astable, whose timing RC is
   0.23 ms); a Wien bridge takes longer the closer its gain is to 3 (6 ms at
   K = 3.5, 32 ms at K = 3.1). `skipMs` must cover it: the editor's hint and
   the MCP guidance give one figure, about 25 time constants, which leaves a
   margin. The editor's Try panel (§7) shows a window that misses it.

3. **A source may be `none`: the circuit drives itself.** `{ kind: "none" }`
   joins the source union. The deck then ties the input to the reference
   through 1 TΩ (`Rin in <inRef> 1e12`, and `inn` to node 0 the same way when
   `commonGround` is off) instead of a `Vin`, and `sourceOhms` is ignored (the
   editor hides the field). An AC stimulus already refuses it
   (`circuit.ac_needs_dc_source`). When there is a VISIBLE stimulus and every
   visible stimulus is `none`, `extractNets` does not report `in+` and `in-` as
   `unconnected_port` (a new `ExtractOptions` flag the type passes), so the
   student's strip shows no warning for a port the question leaves free; a
   question that mixes `none` with driven visible stimuli keeps the warning.
   The rule reads the visible stimuli only, in the player and in the graded
   diagnosis alike: a hidden driven stimulus must not show through as a
   warning the student never saw while drawing (invariant 4). The plot hides
   `v(in)` for a `none` stimulus.

4. **A transient stimulus may be judged by measurement:
   `analysis.compare: "waveform" | "periodic"`.** `waveform` is ADR-019 §1 and the
   default; a missing field is `waveform`, the canonical file omits it, no
   `configVersion` changes (ADR-083 §1's pattern). The field sits in the
   analysis because the student must know how a stimulus is judged, so it
   reaches the student with the visible stimulus; its tolerances sit in the
   grading block, which `toStudent` strips.

   Under `periodic`, the student's run and the reference's are each measured on
   the full ngspice table, from `skipMs` to `stopMs`:
   - `high` and `low`, the maximum and the minimum of `v(out)`;
   - the crossings of the mid level `(high + low) / 2`, with a hysteresis of
     ±10 % of the swing, linearly interpolated;
   - `period`, the mean interval between the first and the last rising
     crossing, and `frequencyHz` its inverse;
   - `highS` and `lowS`, the mean time spent above and below the mid level per
     period.

   The stimulus passes when `highS` and `lowS` are each within
   `grading.periodic.time` (relative, default 0.05) of the reference's, which
   also bounds the period, and `high` and `low` are each within
   `grading.periodic.level` (default 0.05) times the reference's swing. Both
   tolerances range from 0.001 to 1, like `tolerance`.

   A run with fewer than two full periods in the window is not measurable. For
   the student it is a failed stimulus with the reason `no_oscillation` (no
   swing, or no crossing) or `too_few_periods`; for the reference it is
   `reference_failed`, and the grading is stored `proposed` (ADR-019 §7). The
   comparison is meaningful only with enough samples per period; the editor's
   guidance asks for at least three periods in the window and at least 50
   points per period (so at most 40 periods with the 2000-point ceiling).

5. **What the student reads.** A periodic stimulus's details carry
   `periodic: { measured, expected, failed }`: the student's own
   `frequencyHz`, `high`, `low`, `highS`, `lowS`, or why the run has none
   (`no_oscillation`, `too_few_periods`); the reference's under exactly
   the rule that publishes the expected curve (`showExpected`, or a released key
   under `showKey`); and which of `time` and `level` failed. A hidden stimulus
   keeps only its verdict and reason, as today. `error` carries the worst
   relative deviation, so a teacher's grading table still sorts by it. The
   Simulate button measures the student's own run with the same pure function
   (the student's raw table is theirs, ADR-019 §6 as amended) and shows the five
   numbers under the plot; with `showExpected`, beside the reference's, which
   the server reads on the reference's FULL table and hands back beside its
   decimated curve (`{ series, periodic }`, amending ADR-019 §6: the reduced
   reference carries those measures, never the deck nor its raw output).

6. **A monostable is judged better by `periodic`.** Triggered by a periodic
   pulse, it is periodic: its frequency is the trigger's, its `lowS` (or
   `highS`) is the pulse width, and `time: 0.05` judges that width to 5 %. The
   waveform rule judges it too, but with a meaning that moves with the trigger
   period: a 5 % RMS tolerance on a 735 µs pulse every 10 ms allows a width error
   of about 25 µs (3.4 %), and less as the period grows. `waveform` stays the
   default; the editor and the MCP guidance recommend `periodic` for
   oscillators, monostables and comparators driven by a periodic source, and
   `skipMs` past the first pulse (which starts from the operating point and is
   1 % shorter).

7. **The surfaces it touches.** The circuit schema (`Source`, `TranAnalysis`,
   `Grading.periodic`, `StimulusDetail.periodic`); the editor's source picker
   (a `none` choice), a waveform/periodic control in the transient fields and
   the two tolerances in the grading fields, with their strings in `en`, `fr`,
   `de` and `it`; the student's plot and the review; the paper export (a `none`
   source reads "no input"; a periodic stimulus says "period and levels
   compared"); the MCP description of the type; spec §4.11 and the
   status of ADR-019. The editor's Try panel, which already simulates the
   reference, shows `too_few_periods` on a periodic stimulus whose window
   misses the start-up, and the measured frequency when it does not, so the
   author sees the start-up problem before publishing.

## Consequences

Grading simulates the reference and the answer under the same model, so every
question stays consistent with itself: a correct answer that matched its
reference before still matches it (the stable circuits move by 10⁻⁵ of their
swing or less, far under any tolerance), and the comparator's rails move by
6 mV out of 15 V in both runs alike. Gradings already stored are not
recomputed. A REgrade of an existing question runs under the new model; a
question whose reference aborted before (a Schmitt trigger, a monostable) or
chattered (a differentiator on a square) now simulates correctly, which is a
correction, not a regression.

Circuits that could not be asked become askable: astables, function
generators, Wien bridges, monostables, Schmitt triggers. The ngspice time of the
slowest case measured is 0.2 s.

The price is in the deck. The five golden decks that contain an op-amp change
(`every-kind-every-orientation`, random #1, #4, #5, #17), as do the two unit
tests that pin the `E` letter and the `TABLE` line and the integration test that
expects the comparator's rails within 0.5 mV (6 mV now). A deck read by a
teacher in a grading panel shows a `.subckt` instead of one line.

A relaxation oscillator starts after about twenty timing constants (the
guidance says 25, for a margin), and an author
who leaves `skipMs` at its default will see the reference fail with
`too_few_periods`, not a silent wrong grade. Above roughly 10 MHz the pole is
visible in an AC sweep of a circuit that relies on the op-amp's full gain at
high frequency (the differentiator: 0.2 dB at 100 MHz); reference and answer
share it, and no first-year Bode plot goes there.

`periodic` measures levels by the extremes, so an output with a large overshoot
is judged by its overshoot; for the ideal op-amp this is the rail. Phase, and
anything in the waveform's shape between the crossings, is not compared: a
triangle and a sine of the same frequency and peaks pass each other. A teacher
who cares about shape keeps `waveform` and makes the circuit driven.

## Alternatives considered

1. **Keep today's model and add only a kick.** Without a pole the Schmitt
   trigger and the monostable still abort, so the kick alone would make
   oscillators start and leave switching circuits broken.
2. **A realistic op-amp (finite gain-bandwidth, slew rate, a vendor
   macro-model).** It would oscillate, but every first-year question would then
   be about a 741, not an ideal op-amp, and ADR-019 §4's reasoning still holds.
   The 0.1 ns pole is a numerical device, not a bandwidth.
3. **A larger pole (1 ns or 10 ns).** 1 ns passes every case too, with more
   margin from stiffness, but rings 40 mV over the rails and moves the
   differentiator's AC curve by 2 dB at 100 MHz; 10 ns moves it by 3.8 dB at
   100 MHz and 0.26° on a plain inverting amplifier at 1 GHz. 0.1 ns is the
   closest to today's ideal that still switches.
4. **`.ic` on the pole node, a current pulse, a saturating kick, a global
   `uic`.** Measured or argued above: they move the bias point of stable
   circuits, start irregularly, or abort a slow integrator.
5. **A `tanh` transfer, a wider knee, `method=gear`, an output clamp.** Less
   accurate at the switch, a lower gain for every question, a global change of
   integration method, or rails that are no longer the rails.
6. **Grade an oscillator by a frequency only.** A square at the right frequency
   but between 0 and 15 V, or with a 10 % duty cycle, would pass. The levels and
   the two durations are what a course asks of an astable.
7. **A cross-correlation, or aligning the phases before the RMS.** It keeps
   the waveform rule but makes its tolerance depend on how the two signals were
   aligned, and on the decimated series it aliases fast oscillations; the
   measures are what the course states and what the feedback can show.
8. **A separate `kind: "periodic"` analysis.** It would duplicate the
   transient's fields and its editor; the analysis is a transient either way,
   and only its judgement differs.

## Appendix: the decks

The 2 kHz astable as the experiment emitted it under the retained model
(`R3`/`C1` on the inverting input, `R1`/`R2` divider on the non-inverting one,
no input):

```
* quiz circuit
XU1 n1 n2 out opamp_ideal
R1 out n2 1e+4
R2 n2 0 1e+4
R3 out n1 2.276e+4
C1 n1 0 1e-8
.subckt opamp_ideal inm inp out
Vkick kick 0 PWL(0 0 5e-10 1e-3 1e-9 0)
Eamp x 0 TABLE {V(inp,inm)+V(kick)} = (-100, -1.5001e+1) (-1e-4, -1.5e+1) (1e-4, 1.5e+1) (100, 1.5001e+1)
Rpole x y 1
Cpole y 0 1e-10
Eout out 0 y 0 1
.ends opamp_ideal
Rin in 0 1e+12
Rload out outl 1e+12
Vmeas outl 0 0
.tran 4e-6 1e-2 2e-3
.control
set wr_vecnames
set wr_singlescale
run
linearize v(in) v(out) i(Vmeas)
wrdata /dev/stdout v(in) v(out) i(Vmeas)
.endc
.end
```

Today's line for the same op-amp, which leaves the output at 0 V for the whole
10 ms:

```
EU1 out 0 TABLE {V(n2,n1)} = (-1e-4, -1.5e+1) (1e-4, 1.5e+1)
```

The other cases, with the extracted nets checked by hand: the function
generator (U1 non-inverting Schmitt, R1 = 10k from the triangle, R2 = 20k
feedback; U2 integrator, 10k and 10 nF; f = R2 / (4·R1·R·C)); the monostable
(10k/10k divider on `+`, 100 nF and a clamp diode on `−`, 10k from the output;
triggered through 1 nF, 10k and a diode by a 0 → −10 V pulse at 100 Hz, 1 %
duty); the Schmitt trigger (10k/10k, then 100k/100k with 2.2k in series as its
twin); the Wien bridge (7.958k and 10 nF, Rf = 21k or 25k over 10k); the
Sallen-Key (10k, 10k, 4.502 nF, 2.251 nF); the integrators (10k/100 nF, and 200k/
10 µF for 2 s); the differentiator (10 nF, 10k).
