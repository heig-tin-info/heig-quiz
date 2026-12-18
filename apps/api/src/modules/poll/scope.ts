/** The frozen item and display settings shared by poll commands, views and tallies. */
import type { PollSettings } from "@quiz/contracts";

import type { Db } from "../../db/client.js";
import { isOwnedPoll } from "../../db/schema.js";
import { joinedItems, settingsOf, type EvaluationRecord, type JoinedItem } from "../evaluation/service.js";
import { hasKey, loadConfig, type StoredVersion } from "../pool/service.js";

export interface PollScope {
  evaluation: EvaluationRecord;
  item: JoinedItem;
}

/**
 * The poll's switches as every view carries them, and as `setDisplay` reads
 * them before it writes. `anonymous` is DERIVED — a poll is anonymous exactly
 * when it belongs to no classroom — and never read from the stored settings
 * (ADR-014, addendum 2026-09-27).
 *
 * This is also the ONE place a keyless poll's legacy reveal is read
 * (addendum 2026-09-29): a question without a key has no reveal, and a row
 * stored `revealed` before that addendum meant "the results are shown". It is
 * read as `votes`, never migrated, and the next `setDisplay` writes the
 * normalised pair.
 */
export function pollSettingsOf(scope: PollScope): PollSettings {
  const { evaluation, item } = scope;
  const stored = settingsOf(evaluation).poll;
  const revealed = stored?.revealed ?? false;
  const votes = stored?.votes ?? false;
  const keyed = isKeyed(item);
  const anonymous = isOwnedPoll(evaluation);
  return {
    anonymous,
    revealed: revealed && keyed,
    votes: votes || (!keyed && revealed),
    // ADR-071: guests and a projector are moderated unless the teacher says otherwise.
    moderation: isBrainstorm(item) && (stored?.moderation ?? anonymous),
    // ADR-072: off unless the teacher turned it on.
    ai: isBrainstorm(item) && stored?.ai === true,
  };
}

/**
 * Whether a frozen question version names a right answer. A poll never holds
 * a parameterized version (`assertPollable`), so `loadConfig` reads it as it
 * is — and would throw on a template rather than show one.
 */
export function keyedOf(type: string, version: StoredVersion): boolean {
  return hasKey(type, loadConfig(type, version));
}

export const isBrainstorm = (item: JoinedItem): boolean => item.question.type === "brainstorm";

/** Whether the poll's frozen question names a right answer. */
export function isKeyed(item: JoinedItem): boolean {
  return keyedOf(item.question.type, item.version);
}

/** The single item of a poll, with its frozen version. */
export async function scopeOf(db: Db, evaluation: EvaluationRecord): Promise<PollScope | null> {
  const items = await joinedItems(db, evaluation.id);
  const item = items[0];
  return item ? { evaluation, item } : null;
}
