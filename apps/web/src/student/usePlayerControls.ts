import { useCallback, useEffect, useState } from "react";

import type { AttemptClosed } from "@quiz/contracts";

import type { PlayerItem, PlayerState } from "../attempt/playerReducer";
import { refusalCodeOf, type ApiError } from "../api";
import type { SaveOutcome } from "../attempt/autosave";
import { HandInRefused, UnsavedAnswer } from "../attempt/useAttempt";
import { useConfirm } from "../confirm";
import { useT } from "../i18n";
import { useToast } from "../notify";
import { useShortcuts } from "../shortcuts";
import { modKey } from "../ui";
import type { PlayerSession } from "./Player";
import { emptyAnswerOf } from "./QuestionHost";

/**
 * What the player's buttons and keys DO, apart from how they look: validate
 * (behind its confirmation), check (ADR-124 §3: no confirmation, the hint
 * under the question says it locks), skip, flag, clear, hand in, and the
 * keyboard.
 * Each one says in a toast when its write did not land; none of them decides
 * that the attempt is over — the session does, from the server.
 *
 * The keyboard: `Alt + ←/→` moves, `Ctrl + Enter` validates where validating
 * exists. Alt and Ctrl, not bare arrows: every question type has a field, and
 * a player that steals the arrow keys cannot be used to write.
 */
export function usePlayerControls({
  session,
  item,
  readOnly,
  canValidate,
  blank,
  notepad = false,
}: {
  session: PlayerSession;
  item: PlayerItem | undefined;
  readOnly: boolean;
  /** The condition of the Validate button, so `Ctrl+Enter` never asks for more. */
  canValidate: boolean;
  /** The question holds no answer: the confirmation says it closes empty. */
  blank: boolean;
  /** The evaluation provides a notepad, which a checkpoint empties (ADR-090). */
  notepad?: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const { state, dispatch, markDone, skip, flag, submit, setAnswer, check: checkItem } = session;
  const [submitting, setSubmitting] = useState(false);
  // Why the last hand-in was not sent, said in its dialog, which stays open.
  const [refusal, setRefusal] = useState<HandInRefusal | null>(null);
  const [checking, setChecking] = useState(false);
  // The validation step is named for what it closes: an empty question is
  // left blank, not validated (F-LIVE-08).
  const validateLabel = t(blank ? "player.validateBlank" : "player.validate");

  const validate = useCallback(async () => {
    if (!item || !canValidate) return;
    // Irreversible, so it asks first: in `forward_only` the question closes
    // for good, at a checkpoint everything before it does too.
    const ok = await confirm({
      title: t("player.validate.title"),
      message:
        state.navigation === "milestones"
          ? t(notepad ? "conditions.navigation.milestones.bodyNotepad" : "conditions.navigation.milestones.body")
          : t(blank ? "player.validateBlank.body" : "player.validate.body"),
      confirmLabel: validateLabel,
      // Irreversible: Enter right after Ctrl+Enter must not validate for good.
      focusCancel: true,
    });
    if (!ok) return;
    try {
      await markDone(item.id, true);
    } catch (error) {
      const key = validateFailure(error);
      if (key !== null) toast(t(key), "error");
    }
  }, [item, canValidate, blank, notepad, validateLabel, state.navigation, confirm, t, markDone, toast]);

  const check = useCallback(async () => {
    if (!item || readOnly || !checkItem) return;
    setChecking(true);
    try {
      await checkItem(item.id, state.answers[item.id] ?? null);
    } catch (error) {
      toast(t(checkFailure(error)), "error");
    } finally {
      setChecking(false);
    }
  }, [item, readOnly, checkItem, state.answers, toast, t]);

  /** A write that may fail, for a question that is still open. */
  const onOpenItem = useCallback(
    (write: (item: PlayerItem) => Promise<void>) => async () => {
      if (!item || readOnly) return;
      try {
        await write(item);
      } catch {
        toast(t("player.saveFailed"), "error");
      }
    },
    [item, readOnly, toast, t],
  );
  const toggleSkip = onOpenItem((i) => skip(i.id, !i.skipped));
  const toggleFlag = onOpenItem((i) => flag(i.id, !i.flagged));
  const clear = useCallback(() => {
    if (item) setAnswer(item.id, emptyAnswerOf(item.type, item.student), false);
  }, [item, setAnswer]);

  // F-LIVE-10: an answer not on the server yet keeps the attempt open, and
  // the dialog says so in place of the confirmation's promise; a 410 that
  // ended the attempt is the end screen's to say.
  const handIn = useCallback(async () => {
    setRefusal(null);
    try {
      await submit();
    } catch (error) {
      const why = notHandedIn(error);
      if (why === "unsaved" || why === "paused") {
        setRefusal(why);
        return;
      }
      if (why === null) toast(t("player.submitFailed"), "error");
    }
    setSubmitting(false);
  }, [submit, toast, t]);

  // `Alt` and `Ctrl` are held on purpose: the bare keys belong to whatever
  // field the student is typing in.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (submitting) return;
      if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        dispatch({ type: "move", delta: e.key === "ArrowRight" ? 1 : -1 });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void validate();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dispatch, validate, submitting]);

  // The same keys, for the sidebar strip. The zen player runs outside the
  // Shell and therefore shows no strip of its own; registering them anyway
  // costs nothing and keeps the day the frame comes back one line of work.
  useShortcuts([
    // A one-question attempt has nowhere to move: offering the two arrows
    // would teach a shortcut that does nothing.
    ...(state.items.length > 1
      ? [
          { keys: "Alt+←", label: t("player.command.prev") },
          { keys: "Alt+→", label: t("player.command.next") },
        ]
      : []),
    // Only where there is something to validate: a shortcut that does
    // nothing on this paper is one the student learns for nothing.
    ...(state.navigation === "free"
      ? []
      : [{ keys: `${modKey()}+Enter`, label: t("player.validate") }]),
  ]);

  return {
    check,
    checking,
    validateLabel,
    submitting,
    refusal,
    openSubmit: () => {
      setRefusal(null);
      setSubmitting(true);
    },
    cancelSubmit: () => setSubmitting(false),
    handIn,
    validate,
    toggleSkip,
    toggleFlag,
    clear,
  };
}

/** Why a hand-in was not sent while the attempt stays open: its dialog says it. */
export type HandInRefusal = Exclude<SaveOutcome, "saved" | "closed">;

/**
 * Why a hand-in did not go: an answer not saved or a pause (its dialog says
 * so), the attempt over (`closed`: the end screen says it), or a plain
 * failure (null: a toast).
 */
function notHandedIn(error: unknown): HandInRefusal | "closed" | null {
  if (error instanceof HandInRefused) return error.reason;
  return closedBy(error);
}

/** A 410's reason, as the player tells it: a pause, or an end. Null for any other error. */
function closedBy(error: unknown): "paused" | "closed" | null {
  if (refusalCodeOf(error) !== "attempt_closed") return null;
  return closedReason(error) === "paused" ? "paused" : "closed";
}

/**
 * What the toast says of a validation that did not land; null when the
 * attempt ended meanwhile, which the end screen says.
 */
function validateFailure(error: unknown) {
  const why = error instanceof UnsavedAnswer ? error.reason : closedBy(error);
  switch (why) {
    case "unsaved":
      return "player.validateUnsaved" as const;
    case "paused":
      return "player.validatePaused" as const;
    case "closed":
      return null;
    default:
      return "player.validateFailed" as const;
  }
}

const closedReason = (error: unknown) => ((error as ApiError).body as AttemptClosed | null)?.reason;

/** What the toast says of a check that did not land (ADR-124 §3). */
function checkFailure(error: unknown) {
  if (error instanceof UnsavedAnswer) return "player.validateUnsaved" as const;
  switch (refusalCodeOf(error)) {
    case "item_checked":
      return "player.check.already" as const;
    case "nothing_to_check":
      return "player.check.empty" as const;
    case "attempt_closed": {
      // A pause is not an end: its overlay says so, and the check can wait.
      return closedReason(error) === "paused" ? ("player.check.failed" as const) : ("player.check.closed" as const);
    }
    default:
      return "player.check.failed" as const;
  }
}
