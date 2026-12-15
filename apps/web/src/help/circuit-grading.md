# Grading a circuit

A circuit question is marked in one of two ways. The choice is not about
how strict you are; it is about what the question asks for. A language model
never grades a circuit: the simulation is the grading.

## You

You open the answer and give the marks yourself. The screen still shows what
the netlist read — what was left floating, which value could not be parsed —
and the waveforms, if the question has stimuli and a simulator was available.
This is the right mode for a question about a topology, a drawing convention
or an explanation, and it is the only one that costs nothing to publish.

## Simulation

Every stimulus is simulated twice, once on the student's circuit and once on
your reference, and the two output waveforms are compared. A stimulus passes
when the distance between them stays under the **tolerance**, expressed as a
share of the reference's peak-to-peak swing: 5 % is forgiving, 1 % asks for
the exact component values.

A stimulus set to **Bode plot** sweeps a band of frequencies instead, around
the DC bias you give, and compares the gain and the phase of the output. It
passes when the student's curve stays within the **gain tolerance** (1 dB by
default) and the **phase tolerance** (10°, or none) of yours at every
frequency. Where your curve falls more than the **floor** (60 dB) under its
own peak, the student's output only has to stay as low. A Bode plot is a
small-signal view: keep it for filters and amplifiers working in their linear
range.

This mode needs a reference circuit and at least one stimulus, and the
question will not publish without them. A student whose circuit cannot be
turned into a netlist — a floating pin, a value out of range — scores nothing
on that stimulus, and the reason is shown to them.

## Oscillators, monostables and comparators

An oscillator's phase depends on how it started, so comparing its waveform
point by point would fail a correct circuit. Set the stimulus's
**Comparison** to **Period and levels** instead: the output is measured after
the skip, and its frequency, its high and low levels and the time it spends
high and low are compared with your reference's. The times must stay within
the **time tolerance** of yours, and the levels within the **level
tolerance** of your swing, 5 % each by default. Choose it for an oscillator,
a monostable triggered by a periodic pulse, or a comparator or Schmitt
trigger driven by a periodic signal.

An oscillator has no input: choose the **None** source. It starts by
itself, after about 25 of its time constants, so set **Skip** past that,
keep at least three periods after it, and enough **Samples** for 50 per
period. **Simulate the reference** shows what your circuit measures before
you publish. If your reference does not oscillate in the window, a grading
is left for you to check instead of being validated. The student sees the
measured frequency, levels and times under their plot, and yours beside them
only when the question shows the expected waveform.

## Hidden stimuli

A hidden stimulus is graded like any other, but a student does not see its
name, its parameters or its waveform: they are told how many there are and
what they are worth, exactly as for the hidden test cases of a code question.
The one exception is an evaluation that shows the expected answer: its
feedback then shows every stimulus, hidden ones included.
