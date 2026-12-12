/*
 * The "missing" marker of a timing field (#76), for every screen that shows
 * one: the evaluation's timing step and the settings it shares with the
 * template editor.
 */
import type { EvaluationTiming } from "@quiz/domain";

import { useT } from "../i18n";
import { FieldError, fieldErrorProps } from "../ui";
import { missingTimingKey, TIMING_FIELD_ID, type TimingField } from "./timing";

/**
 * The line under a field the launch needs (#76): quiet until the teacher has
 * tried to go on to the launch step, then one sentence that says what to
 * enter, tied to the control by `aria-describedby` (`FieldError`).
 */
export function MissingNote({ field, timing }: { field: TimingField; timing: EvaluationTiming }) {
  const t = useT();
  return (
    <FieldError id={TIMING_FIELD_ID[field]} className="max-w-52">
      {t(missingTimingKey(field, timing))}
    </FieldError>
  );
}

/** `aria-invalid` and the note's id, for a control whose field is missing (#76). */
export function invalid(missing: ReadonlySet<TimingField>, field: TimingField) {
  return fieldErrorProps(TIMING_FIELD_ID[field], missing.has(field) ? field : null);
}
