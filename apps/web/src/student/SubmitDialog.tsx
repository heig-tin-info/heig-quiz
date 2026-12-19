/**
 * "Hand in your answers?" (F-LIVE-10).
 *
 * A confirmation, so a dialog and not a sheet (DESIGN.md). It names the one
 * fact a student cannot see from the progress strip — how many questions are
 * still without an answer — because that is the reason to say "not yet", and
 * it says that nothing can be changed afterwards, because that is the reason
 * to say "yes" only once.
 *
 * The confirming button is `primary` and not `danger`: handing in is the
 * normal end of an attempt, not a destruction.
 *
 * A hand-in that was NOT sent because an answer is not on the server yet
 * (2026-12-19) keeps the dialog open with a danger alert that says so, and
 * why: the confirming button is then the way to try again, and nothing on
 * screen may read as handed in.
 */
import { useState } from "react";
import { CircleAlert } from "lucide-react";

import { useT } from "../i18n";
import { Alert, Button, Modal } from "../ui";
import type { HandInRefusal } from "./usePlayerControls";

export function SubmitDialog({
  open,
  unanswered,
  finish,
  refusal = null,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  /** Why the last confirmation handed nothing in; null before the first, or after it went through. */
  refusal?: HandInRefusal | null;
  /** The title and the confirmation where the hand-in is not a student's (a paper copy, ADR-125). */
  finish?: string;
  /** Questions with no answer at all, as the player counts them. */
  unanswered: number;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  return (
    <Modal
      title={finish ?? t("player.submit.title")}
      size="sm"
      onClose={busy ? () => {} : onCancel}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            autoFocus
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onConfirm().finally(() => setBusy(false));
            }}
          >
            {busy ? t("player.submitting") : (finish ?? t("player.submit.confirm"))}
          </Button>
        </>
      }
    >
      {refusal !== null ? (
        <div className="mb-3">
          <Alert tone="danger" icon={CircleAlert} title={t("player.submit.refused")}>
            {t(refusal === "paused" ? "player.submit.refusedPaused" : "player.submit.refusedUnsaved")}
          </Alert>
        </div>
      ) : null}
      <p className="text-sm leading-relaxed text-fg-muted">
        {unanswered === 0
          ? t("player.submit.bodyAll")
          : unanswered === 1
            ? t("player.submit.bodyOne")
            : t("player.submit.body", { n: unanswered })}
      </p>
    </Modal>
  );
}
