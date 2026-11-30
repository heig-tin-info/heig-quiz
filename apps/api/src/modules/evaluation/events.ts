/**
 * Events of the `evaluation` module.
 *
 * The authoring surface is not the live path: a teacher editing items does
 * not need a data frame, so those changes travel as the inherited refresh
 * HINT (ADR-005) on the classroom topic — never, for an evaluation of
 * partial audience, which the classmates outside it must not hear of. Its one data event,
 * `evaluation.state`, is sent by whoever moves the state
 * (`bus.evaluationStateChanged`).
 */
import * as bus from "../realtime/bus.js";

/**
 * Something about the evaluation's configuration changed: its listing — its
 * classroom's, or for a partial audience its course's staff and its
 * audience's own topics (ADR-152, `bus.listingHint`) — and its own topic.
 */
export function evaluationChanged(evaluation: Parameters<typeof bus.listingHint>[1]): void {
  bus.listingHint("evaluations", evaluation, [`evaluation:${evaluation.id}`]);
}
