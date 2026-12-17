import { useId, useState, type ReactNode } from "react";

import { useHold } from "../build";
import { useT } from "../i18n";
import { Button, Field, FieldError, fieldErrorProps } from "./controls";
import { EndOfWeek, isoDateTime, toLocalInput } from "./dates";
import { Modal } from "./layers";
import { InstantField, PERIOD_END_TIME } from "./period";

/**
 * The short form in a dialog: a title, one to three fields, Cancel and the
 * one action that names what it does ("Create course", "Save").
 *
 * It owns the footer every such dialog used to write out by hand — Cancel
 * always reads `common.cancel`, the submit button carries the pending spinner
 * and is disabled until `canSubmit` — and it places the `error` slot after
 * the fields, where the reader's eye is when the click fails.
 *
 * It is NOT the way a longer form gets a dialog: DESIGN.md › Sheet/Dialog
 * sends everything past three fields to a `Sheet`, and this component has no
 * `size` on purpose. A fourth field is the sign to move the form, not to
 * widen the dialog. One field is wider than the others, the inline calendar
 * (`InstantField`): `wide` gives it the room to lay its month beside its
 * time, as on a page.
 */
export function FormDialog({
  title,
  onClose,
  onSubmit,
  submitLabel,
  submitting,
  canSubmit = true,
  danger,
  error,
  dense,
  wide,
  children,
}: {
  title: string;
  onClose: () => void;
  onSubmit: () => void;
  /** The verb of the action ("Create", "Save"), never "OK". */
  submitLabel: string;
  /** The mutation is in flight: spinner, and the button is disabled. */
  submitting?: boolean;
  /** False while a required field is empty. */
  canSubmit?: boolean;
  /** The action destroys or retires something: the submit button is `danger`. */
  danger?: boolean;
  /** What went wrong on submit, shown under the fields (`<FormError>`). */
  error?: ReactNode;
  /** 12 px between the rows instead of 16, for a body that is one row. */
  dense?: boolean;
  /** A field is the inline calendar (`InstantField`): 760 px, its month beside its time. */
  wide?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  // ADR-110: an open form is work a reload would lose.
  useHold(true);
  return (
    <Modal
      title={title}
      size={wide ? "lg" : "md"}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            onClick={onSubmit}
            loading={submitting}
            disabled={!canSubmit}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <div className={dense ? "space-y-3" : "space-y-4"}>
        {children}
        {error}
      </div>
    </Modal>
  );
}

/**
 * A dialog of ONE text field: a name to give or change ("Rename", "New
 * folder"). It owns the field's draft, opens it on `initial` with the text
 * selected (a rename usually replaces the whole name), and submits on Enter
 * as on the button.
 *
 * `valid` is the route's own schema (invariant 7), so a value the server
 * would refuse never leaves the browser.
 * The submit stays disabled while the value is the one it opened on: saving
 * an unchanged name is not an action. `onSubmit` receives the value trimmed;
 * the caller closes the dialog when its write succeeds.
 */
export function TextFieldDialog({
  title,
  label,
  initial,
  submitLabel,
  valid,
  submitting,
  onSubmit,
  onClose,
}: {
  title: string;
  /** The field's label ("Title", "Name"). */
  label: string;
  initial: string;
  /** The verb of the action ("Rename", "Create"), never "OK". */
  submitLabel: string;
  valid: (value: string) => boolean;
  submitting?: boolean;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const next = value.trim();
  const canSubmit = next !== initial.trim() && valid(value);
  const submit = () => {
    if (canSubmit && !submitting) onSubmit(next);
  };
  return (
    <FormDialog
      title={title}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={submitLabel}
      submitting={submitting}
      canSubmit={canSubmit}
      dense
    >
      <Field
        label={label}
        fullWidth
        autoFocus
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) submit();
        }}
      />
    </FormDialog>
  );
}

/**
 * A dialog of ONE instant to choose, on the inline calendar
 * (`InstantField`, in the reader's own time, its minutes every five): the
 * live "Extend until a date" (F-LIVE-11), a survey's close moved, a
 * contestation window's end (ADR-139), a published project's deadline and a
 * repository's own (ADR-086, amendment 2026-12-17b). Nothing is written
 * before its submit: a click on the grid only changes what it shows.
 *
 * It opens on `initial` (a minute off the step stays as it is, one more
 * option) and keeps the submit off while `refusal` words the chosen instant,
 * or while it falls outside `min`..`max` — said under the field once it
 * changed from what it opened on, so the value it opens on is never a
 * mistake. The grid disables no day: a bound is a refusal, in words. The
 * server decides again: its refusal is `error`.
 */
export function InstantDialog({
  title,
  submitLabel,
  fieldLabel,
  description,
  initial,
  min,
  max,
  refusal,
  endOfWeek = false,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  title: string;
  /** The verb of the action ("Extend", "Apply"). */
  submitLabel: string;
  fieldLabel: string;
  /** Under the time: what stands now ("Current end: …"), or what a move does. */
  description?: ReactNode;
  /** ISO instants; outside `min`..`max` is refused in words, after `refusal`. */
  initial: string;
  min?: string;
  max?: string;
  /** Why the chosen instant cannot be taken, in the reader's words; null when it can. */
  refusal: (iso: string) => string | null;
  /** A deadline: the "End of week" shortcut beside the time. */
  endOfWeek?: boolean;
  pending: boolean;
  error: ReactNode;
  onSubmit: (iso: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const [chosen, setChosen] = useState(initial);
  const at = Date.parse(chosen);
  const refused =
    refusal(chosen) ??
    (min !== undefined && at < Date.parse(min)
      ? t("ui.instant.min", { when: isoDateTime(min) })
      : max !== undefined && at > Date.parse(max)
        ? t("ui.instant.max", { when: isoDateTime(max) })
        : null);
  const shown = toLocalInput(chosen) === toLocalInput(initial) ? null : refused;
  return (
    <FormDialog
      title={title}
      onClose={onClose}
      submitLabel={submitLabel}
      submitting={pending}
      canSubmit={refused === null}
      onSubmit={() => refused === null && onSubmit(chosen)}
      error={error}
      wide
    >
      <InstantField
        end={{
          id,
          label: fieldLabel,
          value: chosen,
          emptyLabel: t("ui.range.empty"),
          defaultTime: PERIOD_END_TIME,
          hint: description,
          action: endOfWeek ? <EndOfWeek onPick={setChosen} /> : undefined,
          note: <FieldError id={id}>{shown}</FieldError>,
          ...fieldErrorProps(id, shown),
        }}
        onChange={(next) => next !== null && setChosen(next)}
      />
    </FormDialog>
  );
}
