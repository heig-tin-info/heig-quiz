import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { SurveyPatch, type SurveyComments, type SurveyDetail, type SurveyItem } from "@quiz/contracts";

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
 * A value as the server stores it: parsed by the PATCH's own contract,
 * which trims the texts (a word's trailing space, a paragraph's last new
 * line). A value it refuses is compared as it is.
 */
function storedForm(value: SurveyDraftValue): unknown {
  const parsed = SurveyPatch.safeParse(value);
  return parsed.success ? parsed.data : value;
}

/** A value as JSON with its objects' keys sorted: the same content, whatever order the server stored its keys in. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
  );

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
 * The editor shows the stored survey (§25, amended 2026-12-12: an
 * assistant's token may change a draft behind the page). `version` is the
 * page's one record of the version it last wrote or showed: every reply of
 * the page's PATCH moves it (`useSurveyPatch`), and so does what the draft
 * adopts. While nothing is typed, unsaved or on the wire, a survey read
 * from the server at that version or a later one (the page's mount, the
 * window's focus, a refused move, a write's reply) is adopted when its
 * items or comments differ, never saved back; an older one never is (the
 * cache refuses it too, `useSurvey`), compared as instants. A draft with
 * something unsaved keeps the teacher's copy, and the teacher's save then
 * wins: what the teacher sees is what is stored.
 *
 * `enabled` is false once the survey is open: nothing is watched then, and
 * what was not stored is dropped — said, never silent (`lostOnOpen`).
 */
export function useSurveyDraft(
  survey: SurveyDetail,
  write: (body: SurveyPatch) => Promise<unknown>,
  enabled: boolean,
  version: { current: string },
): SurveyDraft {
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
  // What the draft last adopted from the server, by key: the very reference handed to the autosave as not an edit.
  const adopted = useRef<{ key: string; value: SurveyDraftValue } | null>(null);
  const saved = useMemo(
    () => (adopted.current?.key === savedKey ? adopted.current.value : (JSON.parse(savedKey) as SurveyDraftValue)),
    [savedKey],
  );
  // The value last stored or adopted, by reference: the initial one, each save's body once
  // acknowledged, what an adoption shows. Any other `saved` is an edit, in the very render
  // that shows it — before the autosave's `dirty`, set by its effect, says so.
  const settled = useRef(saved);
  const autosave = useAutosave<SurveyDraftValue>({
    value: saved,
    save: async (body) => {
      await write(body);
      settled.current = body;
    },
    enabled,
  });
  const incomplete = enabled && value.items.some((item) => !itemComplete(item));

  // A survey from the server, not older than the page's version: adopted
  // when nothing is unsaved (an edit, an incomplete item), shown and never
  // saved back. What the draft's own content becomes once stored (trimmed)
  // is the teacher's text, kept as typed: only another content is adopted. Looked at when
  // a survey arrives and when the draft becomes clean (its save landed, an
  // unsaved incomplete item removed), so that a version that arrived
  // meanwhile is shown then, and Schedule names it.
  const { dirty, adopt } = autosave;
  const clean = enabled && !dirty && saved === settled.current && value.items.every(itemComplete);
  useEffect(() => {
    if (!clean || Date.parse(survey.updatedAt) < Date.parse(version.current)) return;
    version.current = survey.updatedAt;
    const next = { items: survey.items, comments: survey.comments };
    if (canonical(next) === canonical(storedForm(saved))) return;
    const key = JSON.stringify(next);
    const shown = JSON.parse(key) as SurveyDraftValue;
    adopt(shown);
    adopted.current = { key, value: shown };
    settled.current = shown;
    setValue(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a stored version arriving, or the draft becoming clean, is what moves it
  }, [survey.updatedAt, clean]);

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
