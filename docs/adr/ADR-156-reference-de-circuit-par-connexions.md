# ADR-156 — A circuit reference written by its connections, routed by the MCP server; a preview and a simulation for the assistant

## Status

Accepted (2026-12-15, the product owner's decisions on #1287).

Scope: what the MCP server's question writers accept for a `circuit`
reference, and two tools that let an assistant check one.

Relations: amends [ADR-022](ADR-022-jetons-api-et-serveur-mcp.md) §C (the
input of `create_question` and `update_question`; §4 and §5 add two tools
to its closed list); relies on [ADR-019](ADR-019-simulation-de-circuit.md)
(the stored schematic is the answer and the key),
[ADR-126](ADR-126-types-a-canevas-sur-papier.md) (`schematicFigure`, drawn
by Typst), [ADR-101](ADR-101-budget-du-runner.md) §6 and
[ADR-113](ADR-113-portee-des-jetons-personnels.md).

## Context

A teacher asked an assistant, through the MCP server, for a 5 kHz
second-order Sallen-Key low-pass question. The reference it wrote was a
poor drawing, and part of it was another circuit: a model writes a stored
reference (`schema.ts`, `Schematic`) as components and wires whose `points`
are polylines in canvas units, and connectivity is read from those points
alone (docs/spec/04 §4.11). Every wire end must fall exactly on a pin whose
offset depends on the kind and the orientation, every T-junction must end
on a wire, and nothing tells the model where its wire went. The previous
step of #1287 (ADR-022's amendment of 2026-12-15) gave it the pin table and
the reference's nets read back in pin names (`keyReport`): it can now see a
mistake, but it still has to draw by coordinates.

A prototype routed the wires itself from pin names with the editor's router
(`canvas/router.ts`): the nets came out right at the first try. Wiring a net
of three or more members as several pin-to-pin wires, however, laid wires
on top of each other and lost the T's junction dot. Routing the second and
later members of a net to a point of the wire already drawn, the
extractor's T-junction rule, gave a clean drawing.

## Decision

1. **The connections form, MCP input only.** `create_question` and
   `update_question` accept a circuit `reference` written as
   `{ components, connections }`: each component `{ name, kind, x, y,
   orientation | m, value }` with no `id` (generated, `c1`…; one given is
   ignored), `orientation` one of `right`, `down`, `left`, `up`, `flip`,
   `mirror`; each connection one NET, the list of its members by pin name
   (`R2.1`, `U1.+`, `U1.out`), a port by its name (`in+`…), a one-pin
   terminal by its designator (`G1`), or `{ pins, via }` where `via` gives
   waypoints for the branch that reaches a member. A net has 2 to 12
   members (a ground with more parts uses GND symbols). The tool converts it
   before any request; the REST contract (`Wire` in `schema.ts`) is
   unchanged, the stored form is the ordinary one with `wires` and
   `points`, which `get_question` returns and which a write may still send.
   `points` stay the geometry of record and nothing routes at grading. The
   conversion is a pure function of `qt-circuit` (`connections.ts`), offered
   through the question-type contract's authoring aid
   (`AuthoringAid.normalize`, `@quiz/core`), so the API reaches it through
   the registry and never imports the type.

2. **How a net is drawn.** Each net is a tree: its two ports first when it
   has two (a ground rail), else the pair the cheapest route joins, pin to
   pin; then, of the members not yet drawn, the one whose cheapest route to
   the tree costs least, ending free on that tree point (a T, which the
   figure dots). A route never passes through a body, a pin, a port or a
   vertex of a wire already drawn, never runs along another wire (the grid
   router's `forbidden` orientations: it may cross one, at right angles,
   with no dot), and never ends on another net's wire, which would short
   the two, nor crosses its own. It goes around the labels when it can.
   Every choice is weighed by the grid router's own cost (steps, corners,
   a wrong-side arrival at a pin, crossings, labels), among a few nearest
   candidates only. The nets are routed in the order given; the result is
   deterministic. Each wire's corners are stored as its `via`, so the
   editor, which re-routes every wire on each committed edit, draws it
   again unchanged while no part moves.

   The conversion runs synchronously in the API process, beside live
   exams whose writes have a 3 s grace (invariant 5), so it is bounded:
   besides the net's cap and the few candidates, the whole conversion
   spends at most a budget of the grid router's work and refuses once it
   is spent. The unit is a node expansion, and each search is charged its
   window's arrays up front, so that the units follow the time on any
   machine (`SEARCH_BUDGET`, 250 000: the guide's circuits spend 2 000 to
   10 000; the whole budget is about a tenth of a second on a workstation
   and was ten times that on a loaded CI runner; the MCP server has no
   per-token rate limit, so parallel calls add up). Its test asserts the
   units the costliest input spends, not a wall clock.

3. **The drawing is checked, and a refusal says what to do.** The routed
   schematic's nets are extracted again and compared with the request, by
   pin label, the harness's own ties added (every `GND` symbol, and `in-`
   with `out-` under a common ground, are one net, as are the `VCC` and the
   `VEE` symbols); no canonical form beyond that. Any difference refuses
   the write, and nothing is created or changed. The refusals, one line
   each, name a designator that names nothing (with the components and the
   ports), a pin name the kind lacks (with the pins it has), a pin in two
   nets, a waypoint for a pin outside its net, a member no route reaches
   (the net and the member, "move a part, or give a `via`"), a net of more
   than 12 members, a circuit too large to draw within the budget ("place
   the parts closer, or simplify it"), and drawn nets that differ from the
   asked ones (both listed).

4. **A preview** (`preview_reference`). A reading tool returns the
   reference of a question as an image content (PNG), drawn by Typst,
   which the API container already runs (`apps/api/src/typst/compile.ts`,
   its sandbox and gate, a PNG at 150 ppi), from `schematicFigure` as the
   paper copy draws it (ADR-126), its major grid lines numbered, from the
   STORED draft, through a route the web app could call too
   (`GET /app/api/questions/:id/draft/preview`, read like the draft). It
   stores nothing. The text stays the primary channel: `keyReport` and the
   drawing's lint, warnings that refuse nothing, each saying what to move
   (a label crossed by a wire, a wire through a body, two parts' bodies or
   labels on each other, wires of different nets crossing, counted and
   placed, a crossing within a grid step of a junction dot, a wire over a
   pin it does not end on). Without Typst the text comes alone and says
   so. The compile is a shared resource, so it needs the scope `quiz` too.

5. **A simulation** (`simulate_reference`). A tool simulates the reference
   through the existing `POST /questions/:id/try` route, its body's
   `reference: true` trying the key as its own answer, under its limits
   (ADR-101 §6: 10 a minute per teacher, shared with the web app's Try
   tab; past them the tool says to retry in a minute), and needs the scope
   `quiz`, not `quiz:read` (ADR-113), since it spends the runner's budget.
   The try's run is the grading's, so each stimulus is simulated twice
   (the answer's deck and the reference's, the same circuit): accepted,
   rather than a flag in the grading contract for a few milliseconds of
   ngspice. It returns measurements computed on the full table of the
   answer's run: for `ac`, the passband gain (the peak) and its frequency,
   the −3 dB frequencies below and above it (interpolated in log f), the
   slopes over the first and the last decade; for `tran`, v(out)'s minimum,
   maximum, final value and mean, and, when it oscillates, its frequency
   and time high and low as a `periodic` grading measures them (ADR-155
   §4's `measurePeriodic`, over the run after `skipMs`); and a PNG plot
   per stimulus, on the scales of the student's chart, without v(in) when
   the stimulus drives nothing (a `none` source, ADR-155 §3). A case that printed no table
   fails by the grading's own rule, with its log. Each of the two tools
   joins ADR-022 §C's closed list.

6. **Out of scope.** An illustration asset drawn from a circuit reference
   (an image in a question's prompt) would show the key of a circuit
   question to its students: a separate issue, not this record.

## Consequences

- A model writes topology, which it does well, and the server draws, the
  same way every time; a write that would store another circuit than the
  one asked is refused before anything is saved.
- The drawing is still only as good as the placement, which stays the
  model's. A crowded placement may be refused (a member unreachable) or
  drawn with crossings; the guide tells the model how to lay a circuit out
  and how to steer a route with `via`, and §4 lets it see the result.
- The check is steered, not gated: the guide and the tools' descriptions
  give the model a loop (write with `publish: false`, read `keyReport`,
  preview until the lint is empty, simulate and compare with what the
  teacher asked, then publish), and `create_question` still publishes by
  default. Nothing of either tool reaches a student: both are staff
  routes, and the reference is the key.
- The routing shares the editor's search (`@quiz/domain/gridRouter`),
  which gains three optional things: `forbidden` orientations, a leg's
  `cost` and `found`, and a budget of expansions; the editor and the
  diagram pass none, so their routes do not change. Moving a part in the
  editor re-routes its wires with the editor's own rules, as for any
  hand-drawn schematic.
- The guide (`describe_question_types circuit`) recommends the connections
  form, with a complete Sallen-Key that a test converts and reads back net
  for net, and documents the stored form as what `get_question` returns.

## Alternatives considered

- **Let the REST contract take connections, or route at grading.**
  Rejected: the stored polyline is what the student's canvas and the
  extractor read (ADR-019), and a netlist that depends on a router at
  grading time would change with the router.
- **A netlist without geometry, the figure drawn at render time.** Rejected
  for the same reason: the reference is also a schematic shown on the
  student's canvas under a shown key (ADR-037) and edited by the teacher,
  which needs stored geometry.
- **Route each connection as a pin-to-pin wire.** The prototype's first
  try: wires laid over each other and T's with no dot.
- **Only cost, not forbid, running along another net's wire.** Rejected:
  a free end landing on another net's wire joins the two nets, and a wire
  laid along another hides which one a reader follows.
