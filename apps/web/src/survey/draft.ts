import { useCallback, useMemo, useRef, useState } from "react";

import type { SurveyComments, SurveyDetail, SurveyItem, SurveyPatch } from "@quiz/contracts";

import { useConfirm } from "../confirm";
import { useT } from "../i18n";
import { useAutosave } from "../question/autosave";
import { useLeaveGuard } from "../router";
import type { SyncState } from "../ui";
import { itemComplete } from "./model";

/** What the editor saves as one: the items and the comments setting (§9 freezes both at the opening). */
export interface SurveyDraftValue {
  items: SurveyItem[];
  comments: SurveyComments;
}

export interface SurveyDraft {
  value: SurveyDraftValue;
  setItems: (items: SurveyItem[]) => void;
  setComments: (comments: SurveyComments) => void;
  /** Some item is not complete yet: it is not saved, and leaving the page asks first. */
  incomplete: boolean;
  /** The editor's badge: the autosave's, or "not saved" while an item is incomplete. */
  state: SyncState;
  /** Sends what the delay still holds; true once the server has it (`useAutosave`). */
  flush: () => Promise<boolean>;
  /** Lets the page go without asking: the survey is gone (its deletion). */
  release: () => void;
  /**
   * The survey opened (the ticker, or another tab) while an edit was not
   * stored yet: the opening froze the items without it, and the page says so.
   */
  lostOnOpen: boolean;
}

/**
 * The draft of a draft or a scheduled survey (ADR-153 §3–§5, §20), held by
 * its page so that a move of the life cycle can flush it first: the
 * opening freezes the items, so Publish and Schedule never leave an edit
 * behind.
 *
 * Saved as it is typed (`useAutosave`: half a second after the last change,
 * one request at a time). What is saved is the complete items, in their
 * order, and the comments setting. An item still incomplete — its question
 * or a label empty, which the contract refuses — is saved as the server
 * holds it: a stored item being retyped keeps its stored version, in the
 * draft's order, so that neither a save nor an opening by the ticker in the
 * meantime drops it; one never stored is left out until it is complete.
 * The rest is saved meanwhile; the badge says "not saved" and leaving the
 * page asks. A removed item leaves the draft, so the next save removes it.
 *
 * The draft is the editor's own copy from the moment the page opens: what
 * it saves is what the teacher typed, never overwritten by a save's answer.
 * `enabled` is false once the survey is open: nothing is watched then, and
 * what was not stored is dropped — said, never silent (`lostOnOpen`).
 */
export function useSurveyDraft(survey: SurveyDetail, write: (body: SurveyPatch) => Promise<unknown>, enabled: boolean): SurveyDraft {
  const t = useT();
  const confirm = useConfirm();
  const [value, setValue] = useState<SurveyDraftValue>({ items: survey.items, comments: survey.comments });
  // Keyed by content: typing in an incomplete item changes nothing that is saved, so sends nothing.
  const stored = new Map(survey.items.map((item) => [item.id, item]));
  const kept = value.items.flatMap((item) => {
    if (itemComplete(item)) return [item];
    const before = stored.get(item.id);
    return before === undefined ? [] : [before];
  });
  const savedKey = JSON.stringify({ items: kept, comments: value.comments });
  const saved = useMemo(() => JSON.parse(savedKey) as SurveyDraftValue, [savedKey]);
  const autosave = useAutosave<SurveyDraftValue>({ value: saved, save: write, enabled });
  const incomplete = enabled && value.items.some((item) => !itemComplete(item));

  // The render where `enabled` turns false still sees the edit not stored
  // (the autosave drops it in its effect, after this render): remember it.
  const [wasEnabled, setWasEnabled] = useState(enabled);
  const [lostOnOpen, setLostOnOpen] = useState(false);
  if (wasEnabled !== enabled) {
    setWasEnabled(enabled);
    if (!enabled && (autosave.dirty || value.items.some((item) => !itemComplete(item)))) setLostOnOpen(true);
  }

  const released = useRef(false);
  const askLeave = useCallback(
    () =>
      released.current
        ? Promise.resolve(true)
        : confirm({
            title: t("survey.leave.title"),
            message: t("survey.leave.body"),
            confirmLabel: t("survey.leave.action"),
            danger: true,
          }),
    [confirm, t],
  );
  useLeaveGuard(incomplete, askLeave);

  return {
    value,
    setItems: (items) => setValue((v) => ({ ...v, items })),
    setComments: (comments) => setValue((v) => ({ ...v, comments })),
    incomplete,
    state: incomplete && autosave.state === "saved" ? "unsaved" : autosave.state,
    flush: autosave.flush,
    release: () => {
      released.current = true;
    },
    lostOnOpen,
  };
}
