import { useState } from "react";

import { useT } from "../i18n";
import { Button, FormError, InstantDialog, isPast, toLocalInput } from "../ui";
import { deadlineProblem } from "./draftPatch";
import { refusalMessage } from "./projectPage";

/**
 * A live deadline — a published project's, a repository's own — changed in
 * a dialog (ADR-086, amendment 2026-12-17b): Change opens the calendar on
 * `initial`, and nothing is written before Apply, as the locks, the
 * collection and the eve reminder hang on it. Apply waits for a value other
 * than the one it opened on (the deadline in force, for a repository without
 * its own, is not pinned by a click) and refuses a date gone by, in the
 * words of the server's `deadline_past` (`deadlineProblem`); when the
 * deadline it opens on has already passed, the dialog says so from the
 * start. `error` is the refusal of this dialog's own write.
 *
 * `onApply` writes, asking first what it must (a reopen), and calls `done`
 * once the write landed; Cancel calls `onDismiss`, to forget a refusal.
 */
export function DeadlineChange({
  title,
  fieldLabel,
  description,
  initial,
  disabled,
  pending,
  error,
  onApply,
  onDismiss,
}: {
  /** The dialog's title, and the Change button's accessible name. */
  title: string;
  fieldLabel: string;
  /** Under the time: what a move does. */
  description?: string | undefined;
  /** ISO: the deadline the dialog opens on. */
  initial: string;
  disabled: boolean;
  pending: boolean;
  error: unknown;
  onApply: (at: string, done: () => void) => void;
  onDismiss: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const hint = [isPast(initial) ? t("project.refusal.deadlinePast") : null, description].filter(Boolean).join(" ") || undefined;
  return (
    <>
      <Button variant="secondary" size="sm" aria-label={title} disabled={disabled} onClick={() => setOpen(true)}>
        {t("common.change")}
      </Button>
      {open ? (
        <InstantDialog
          title={title}
          submitLabel={t("common.apply")}
          fieldLabel={fieldLabel}
          description={hint}
          initial={initial}
          refusal={(at) => {
            const problem = deadlineProblem({ startAt: null, deadlineAt: at });
            if (problem) return t(problem);
            // Unchanged: nothing to apply, and nothing to say.
            return toLocalInput(at) === toLocalInput(initial) ? "" : null;
          }}
          endOfWeek
          pending={pending}
          error={<FormError error={error} describe={(e) => refusalMessage(e, t)} />}
          onSubmit={(at) => onApply(at, close)}
          onClose={() => {
            onDismiss();
            close();
          }}
        />
      ) : null}
    </>
  );
}
