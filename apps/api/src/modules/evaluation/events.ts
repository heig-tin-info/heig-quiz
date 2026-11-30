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
import type { Topic } from "@quiz/contracts";

import type { Db } from "../../db/client.js";
import * as bus from "../realtime/bus.js";
import { audienceTopics } from "./audience.js";
import type { EvaluationRecord } from "./shared.js";

/**
 * Who lists `evaluation` BEFORE a write that may change its audience or
 * remove it (ADR-152): its classroom, or its course's staff and its
 * audience's own topics, resolved now, while the audience is still the old
 * one. A draft is listed by its staff alone, who hear the write's own hint:
 * nothing to add, so a draft made partial never tells its classroom.
 */
export async function priorTopics(db: Db, evaluation: EvaluationRecord): Promise<Topic[]> {
  if (evaluation.state === "draft" || evaluation.classroomId === null) return [];
  return evaluation.partialAudience ? audienceTopics(db, evaluation) : bus.homeTopic(evaluation);
}

/**
 * Something about the evaluation's configuration changed: its listing — its
 * classroom's, or for a partial audience its course's staff and its
 * audience's own topics (ADR-152, `bus.listingHint`) —, its own topic, and
 * `before`, who listed it before the write ({@link priorTopics}): a student
 * a narrowing removed refreshes too.
 */
export function evaluationChanged(evaluation: Parameters<typeof bus.listingHint>[1], before: readonly Topic[] = []): void {
  bus.listingHint("evaluations", evaluation, [`evaluation:${evaluation.id}`, ...before]);
}
