import { useId, useMemo, useState, type ReactNode } from "react";

import { inputClass, inputSize, label as fieldLabel } from "@quiz/ui";

import { intlTag, useI18n, useT } from "../i18n";
import { Select } from "./controls";
import { dateOf, dayOf, MonthGrid, type Day } from "./monthGrid";
import { fromLocalInput, hourLabel, pad2, PERIOD_END_MINUTE, toLocalInput } from "./dates";
import { cx } from "./layers";

/**
 * A period on an INLINE month calendar, each end a day and a time (the
 * timing step's Schedule card, ADR-086 amendment 2026-12-12; a survey's
 * dates; a project's start and deadline, amendment 2026-12-17). Its
 * one-end sibling, `InstantField`, picks a single instant on the same
 * calendar and the same end row (a project's deadline alone, and every
 * other instant the staff pick: `InstantDialog`, amendment 2026-12-17b).
 *
 * The calendar sets one end at a time: the one whose day was clicked last,
 * the start at first. Picking the first day moves on to the last; a first
 * day past the last drags the last day along (its time kept), and a last
 * day before the first drags the first. Times are picked in five-minute
 * steps, hours then minutes; a stored minute off the step (23:59, a time
 * the live controls or the MCP set) is shown exactly, as one more option,
 * and stays until the teacher picks another.
 *
 * The component is controlled: every click and every choice is a whole new
 * value, handed to `onChange` at once — there is no half-typed state to wait
 * out, as a `datetime-local` has (#178). Whether to write it, and how to undo
 * a refusal, is the caller's.
 *
 * Each end's day button keeps the end's DOM id, so a "missing" marker and the
 * launch check's focus land on it (#76).
 */

/** The minutes a time is picked from: 00 to 55, every five. */
export const MINUTE_STEPS = Array.from({ length: 12 }, (_, i) => i * 5);

/** The minutes offered for an end at `minute`: the steps, and `minute` itself when it is off them. */
export function minuteOptions(minute: number | null): number[] {
  return minute === null || MINUTE_STEPS.includes(minute)
    ? MINUTE_STEPS
    : [...MINUTE_STEPS, minute].sort((a, b) => a - b);
}

type PeriodEndName = "start" | "end";

/** The time a freshly picked first day gets: the morning. */
export const PERIOD_START_TIME = "08:00";
/** The time a freshly picked last day gets: the day's end on the five-minute step (`PERIOD_END_MINUTE`). */
export const PERIOD_END_TIME = `23:${PERIOD_END_MINUTE}`;

/** What a period's write carries: the ends that changed, under the names the evaluation and survey patches give them. */
export interface PeriodPatch {
  opensAt?: string | null;
  closesAt?: string | null;
}

/** Whether an end changed, in the reader's minutes: a stored second never makes a write. */
const endChanged = (a: string | null, b: string | null): boolean => toLocalInput(a) !== toLocalInput(b);

/**
 * The card's copy of a period stored elsewhere, written at once: `change`
 * shows a whole new value and, when `writable` lets it, writes the ends
 * that changed in one patch; a refused write puts back the value stored
 * when the refusal comes, a write answered meanwhile included. A write from
 * elsewhere, or the answer to ours, replaces the copy.
 * `edited` says the copy differs from what is stored.
 */
export function usePeriodDraft(
  stored: PeriodValue,
  write: (patch: PeriodPatch, onRefused: (error: unknown) => void) => void,
  { writable = () => true, onRefused }: { writable?: (value: PeriodValue) => boolean; onRefused?: (error: unknown) => void } = {},
) {
  const [draft, setDraft] = useState(stored);
  const { start, end } = stored;
  // The stored ends the copy follows; `null` after a refusal, so the next render shows what is stored then.
  const key = `${start}|${end}`;
  const [shownKey, setShownKey] = useState<string | null>(key);
  if (shownKey !== key) {
    setShownKey(key);
    setDraft({ start, end });
  }
  const change = (next: PeriodValue) => {
    setDraft(next);
    if (!writable(next)) return;
    const patch: PeriodPatch = {};
    if (endChanged(next.start, start)) patch.opensAt = next.start;
    if (endChanged(next.end, end)) patch.closesAt = next.end;
    if (Object.keys(patch).length === 0) return;
    write(patch, (error) => {
      setShownKey(null);
      onRefused?.(error);
    });
  };
  const edited = endChanged(draft.start, start) || endChanged(draft.end, end);
  return { draft, change, edited };
}

/** The period as instants, in ISO; an end not set is null. */
export interface PeriodValue {
  start: string | null;
  end: string | null;
}

/** A local date-time ("2026-12-14T10:00", `toLocalInput`), "" for none: what the grid and the selects read. */
type Local = string;

const withDay = (local: Local, day: Day, fallbackTime: string): Local => `${day}T${local.slice(11) || fallbackTime}`;
/** `local`'s day at another time. */
const withTime = (local: Local, hour: number, minute: number): Local => `${local.slice(0, 10)}T${pad2(hour)}:${pad2(minute)}`;

/** The value a click on `day` makes, `active` being the end it sets; the next click always sets the end. */
function pickDay(
  value: { start: Local; end: Local },
  active: PeriodEndName,
  day: Day,
  defaults: { start: string; end: string },
): { start: Local; end: Local } {
  if (active === "start") {
    const start = withDay(value.start, day, defaults.start);
    const end = value.end && value.end.slice(0, 10) < day ? withDay(value.end, day, defaults.end) : value.end;
    return { start, end };
  }
  const end = withDay(value.end, day, defaults.end);
  const start = value.start && value.start.slice(0, 10) > day ? withDay(value.start, day, defaults.start) : value.start;
  return { start, end };
}

export interface PeriodEnd {
  /** DOM id of this end's day button: the focus target of a missing-field check. */
  id: string;
  label: string;
  value: string | null;
  /** What the day button says while the end is not set ("Not set", "None"). */
  emptyLabel: string;
  /** The time a day picked for this end gets while it has none ("08:00", "23:55"). */
  defaultTime: string;
  /** One line under the end: what it means. */
  hint?: ReactNode;
  /** Beside the time: a shortcut that sets the end, a Remove. */
  action?: ReactNode;
  /** Under the end: the launch's "missing" note (#76). */
  note?: ReactNode;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}

export function PeriodField({
  start,
  end,
  disabled = false,
  onChange,
  children,
}: {
  start: PeriodEnd;
  end: PeriodEnd;
  disabled?: boolean;
  /** Every change, whole: the day clicked, a time chosen. */
  onChange: (next: PeriodValue) => void;
  /** Under the two ends, in their column (the time limit). */
  children?: ReactNode;
}) {
  const t = useT();
  const local = { start: toLocalInput(start.value), end: toLocalInput(end.value) };
  const [active, setActive] = useState<PeriodEndName>("start");
  const [focus, setFocus] = useState<Day>(() => (local.start || local.end).slice(0, 10) || dayOf(new Date()));

  const emit = (next: { start: Local; end: Local }) => {
    if (next.start === local.start && next.end === local.end) return;
    onChange({ start: fromLocalInput(next.start), end: fromLocalInput(next.end) });
  };
  const pick = (day: Day) => {
    emit(pickDay(local, active, day, { start: start.defaultTime, end: end.defaultTime }));
    setActive("end");
  };
  const enter = (which: PeriodEndName) => {
    setActive(which);
    const day = local[which].slice(0, 10);
    if (day) setFocus(day);
  };
  const setTime = (which: PeriodEndName, hour: number, minute: number) => emit({ ...local, [which]: withTime(local[which], hour, minute) });

  const current = active === "start" ? start : end;
  return (
    <CalendarBeside
      calendar={
        <>
          <MonthGrid
            focus={focus}
            onFocusChange={setFocus}
            start={local.start.slice(0, 10) || null}
            end={local.end.slice(0, 10) || null}
            startLabel={start.label}
            endLabel={end.label}
            onPick={pick}
            disabled={disabled}
          />
          {disabled ? null : (
            <p role="status" className="text-xs text-fg-muted">
              {t("ui.range.pick", { label: current.label })}
            </p>
          )}
        </>
      }
    >
      <EndRow end={start} local={local.start} active={active === "start"} disabled={disabled} onEnter={() => enter("start")} onTime={(h, m) => setTime("start", h, m)} />
      <EndRow end={end} local={local.end} active={active === "end"} disabled={disabled} onEnter={() => enter("end")} onTime={(h, m) => setTime("end", h, m)} />
      {children}
    </CalendarBeside>
  );
}

/**
 * One instant on the same inline calendar, for a value that has no window
 * around it (a manual project's deadline): every click on a day sets it,
 * keeping its time (or `end.defaultTime` while it has none), and its row
 * is the period's end row — its day button brings its month into view.
 * Controlled like `PeriodField`: each change is handed to `onChange` whole.
 */
export function InstantField({
  end,
  disabled = false,
  onChange,
  children,
}: {
  end: PeriodEnd;
  disabled?: boolean;
  /** Every change: the day clicked, a time chosen. */
  onChange: (next: string | null) => void;
  /** Under the end, in its column. */
  children?: ReactNode;
}) {
  const local = toLocalInput(end.value);
  const day = local.slice(0, 10);
  const [focus, setFocus] = useState<Day>(() => day || dayOf(new Date()));
  const emit = (next: Local) => {
    if (next !== local) onChange(fromLocalInput(next));
  };
  return (
    <CalendarBeside
      calendar={
        <MonthGrid
          focus={focus}
          onFocusChange={setFocus}
          start={null}
          end={day || null}
          startLabel=""
          endLabel={end.label}
          onPick={(picked) => emit(withDay(local, picked, end.defaultTime))}
          disabled={disabled}
        />
      }
    >
      <EndRow
        end={end}
        local={local}
        disabled={disabled}
        onEnter={() => day && setFocus(day)}
        onTime={(h, m) => emit(withTime(local, h, m))}
      />
      {children}
    </CalendarBeside>
  );
}

/** The calendar beside its ends: the month on the left, the rows on the right, under it on a narrow column. */
function CalendarBeside({ calendar, children }: { calendar: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-8 gap-y-5">
      <div className="min-w-0 max-w-sm flex-[1_1_18rem] space-y-1">{calendar}</div>
      <div className="min-w-0 flex-[999_1_20rem] space-y-4">{children}</div>
    </div>
  );
}

/**
 * One end: its label, its day (a button that hands the calendar to it), its
 * time, then its hint. `active` says which end of a period the calendar
 * sets, pressed and ringed; a lone instant has no other end, so none.
 */
function EndRow({
  end,
  local,
  active,
  disabled,
  onEnter,
  onTime,
}: {
  end: PeriodEnd;
  local: Local;
  active?: boolean;
  disabled: boolean;
  onEnter: () => void;
  onTime: (hour: number, minute: number) => void;
}) {
  const t = useT();
  const { locale } = useI18n();
  const labelId = useId();
  const hintId = useId();
  const dayFormat = useMemo(
    () => new Intl.DateTimeFormat(intlTag(locale), { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
    [locale],
  );
  const day = local.slice(0, 10);
  const hour = day ? Number(local.slice(11, 13)) : null;
  const minute = day ? Number(local.slice(14, 16)) : null;
  const describedBy = [end.hint ? hintId : null, end["aria-describedby"]].filter(Boolean).join(" ") || undefined;
  return (
    <div role="group" aria-labelledby={labelId} className="space-y-1.5">
      <span id={labelId} className={fieldLabel}>
        {end.label}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          id={end.id}
          disabled={disabled}
          aria-pressed={disabled || active === undefined ? undefined : active}
          aria-labelledby={`${labelId} ${end.id}`}
          aria-invalid={end["aria-invalid"]}
          aria-describedby={describedBy}
          onClick={onEnter}
          className={cx(
            inputClass,
            inputSize.md,
            "flex min-w-0 flex-[1_1_11rem] items-center text-left tabular-nums pointer-coarse:h-11",
            // The end the calendar sets: an ink ring outside the border, which stays free for a missing end's danger.
            active && !disabled && "ring-2 ring-fg ring-offset-2 ring-offset-surface",
            !day && "text-fg-faint!",
          )}
        >
          <span className="truncate">{day ? dayFormat.format(dateOf(day)) : end.emptyLabel}</span>
        </button>
        <span className="flex items-center gap-1">
          <Select
            aria-label={t("ui.period.hour", { label: end.label })}
            disabled={disabled || hour === null}
            value={hour === null ? "" : String(hour)}
            onChange={(e) => onTime(Number(e.target.value), minute!)}
            width="w-[5.5rem]"
            className="tabular-nums"
          >
            {hour === null ? <option value="">--</option> : null}
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {hourLabel(h)}
              </option>
            ))}
          </Select>
          <span aria-hidden className="text-fg-muted">
            :
          </span>
          <Select
            aria-label={t("ui.period.minute", { label: end.label })}
            disabled={disabled || minute === null}
            value={minute === null ? "" : String(minute)}
            onChange={(e) => onTime(hour!, Number(e.target.value))}
            width="w-[4.75rem]"
            className="tabular-nums"
          >
            {minute === null ? <option value="">--</option> : null}
            {minuteOptions(minute).map((m) => (
              <option key={m} value={m}>
                {pad2(m)}
              </option>
            ))}
          </Select>
        </span>
        {end.action}
      </div>
      {end.hint ? (
        <p id={hintId} className="text-xs text-fg-muted">
          {end.hint}
        </p>
      ) : null}
      {end.note}
    </div>
  );
}
