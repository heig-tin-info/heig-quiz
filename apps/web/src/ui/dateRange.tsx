import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";

import { intlTag, useI18n, useT } from "../i18n";
import { pad2, weekStartsOn } from "./dates";
import { cx, IconButton } from "./layers";

/**
 * The month calendar a period is picked on: the day arithmetic and the
 * grid itself, with its keyboard. What a click on a day does, and which end
 * it sets, is the caller's (`PeriodField`, `ui/period.tsx`).
 */

/** A day as `YYYY-MM-DD` in the reader's zone: a plain string, ordered by `<`. */
export type Day = string;

export const dayOf = (d: Date): Day => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
/** Local noon: a day's anchor, safe from the DST edges of midnight. */
export const dateOf = (day: Day): Date => new Date(`${day}T12:00:00`);

export function addDays(day: Day, n: number): Day {
  const d = dateOf(day);
  d.setDate(d.getDate() + n);
  return dayOf(d);
}

/** The same day-of-month `n` months on, clamped to the target month's last day. */
export function addMonths(day: Day, n: number): Day {
  const d = dateOf(day);
  const want = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(want, last));
  return dayOf(d);
}

/**
 * The weeks of the month of `day`, as rows of seven cells, `null` where the
 * row belongs to a neighbouring month. `weekStart`: 0 Sunday, 1 Monday.
 */
export function monthWeeks(day: Day, weekStart: 0 | 1): (Day | null)[][] {
  const first = dateOf(`${day.slice(0, 7)}-01`);
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() - weekStart + 7) % 7;
  const cells: (Day | null)[] = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length }, (_, i) => `${day.slice(0, 7)}-${pad2(i + 1)}`),
  ];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** Where a key of the grid moves the focused day; null for a key the grid does not take. */
export function keyMove(key: string, shift: boolean, day: Day, weekStart: 0 | 1): Day | null {
  const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  const intoWeek = (dateOf(day).getDay() - weekStart + 7) % 7;
  if (key in step) return addDays(day, step[key]!);
  if (key === "PageUp") return addMonths(day, shift ? -12 : -1);
  if (key === "PageDown") return addMonths(day, shift ? 12 : 1);
  if (key === "Home") return addDays(day, -intoWeek);
  if (key === "End") return addDays(day, 6 - intoWeek);
  return null;
}

/**
 * One month as an ARIA grid: the month's name between "previous" and
 * "next", the weekdays, the days. One day is in the tab order (`focus`, the
 * one the arrows move, PageUp/PageDown by month, with Shift by year,
 * Home/End to the week's ends); Enter or Space picks it. The two ends of the
 * period are filled, the days between them tinted, today underlined. The
 * focused day is the caller's, so it can bring the month of an end into
 * view; a keyboard move lands the DOM focus on the day once it is drawn.
 */
export function MonthGrid({
  focus,
  onFocusChange,
  start,
  end,
  startLabel,
  endLabel,
  onPick,
  disabled = false,
}: {
  focus: Day;
  onFocusChange: (day: Day) => void;
  start: Day | null;
  end: Day | null;
  /** Said with a day that is an end ("Monday 14 December 2026, Opens at"). */
  startLabel: string;
  endLabel: string;
  onPick: (day: Day) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const { locale } = useI18n();
  const grid = useRef<HTMLTableElement>(null);
  // Set while a keyboard move waits for its day to be drawn.
  const moved = useRef(false);
  const weekStart = weekStartsOn();
  const today = dayOf(new Date());
  const weeks = monthWeeks(focus, weekStart);

  const { dayName, weekdays, monthFormat } = useMemo(() => {
    const short = new Intl.DateTimeFormat(intlTag(locale), { weekday: "short" });
    const long = new Intl.DateTimeFormat(intlTag(locale), { weekday: "long" });
    return {
      dayName: new Intl.DateTimeFormat(intlTag(locale), { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
      monthFormat: new Intl.DateTimeFormat(intlTag(locale), { month: "long", year: "numeric" }),
      weekdays: Array.from({ length: 7 }, (_, i) => {
        // 2023-01-01 is a Sunday.
        const d = new Date(2023, 0, 1 + ((i + weekStart) % 7), 12);
        return { short: short.format(d).replace(/\.$/, "").slice(0, 3), long: long.format(d) };
      }),
    };
  }, [locale, weekStart]);
  const monthName = monthFormat.format(dateOf(focus));

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${focus}"]`)?.focus();
  }, [focus]);

  const onKeyDown = (e: React.KeyboardEvent, day: Day) => {
    const next = keyMove(e.key, e.shiftKey, day, weekStart);
    if (next === null) return;
    e.preventDefault();
    moved.current = true;
    onFocusChange(next);
  };

  const ranged = !!start && !!end && start < end;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <IconButton label={t("ui.range.prev")} onClick={() => onFocusChange(addMonths(focus, -1))}>
          <ChevronLeft />
        </IconButton>
        <p aria-live="polite" className="text-sm font-semibold capitalize text-fg">
          {monthName}
        </p>
        <IconButton label={t("ui.range.next")} onClick={() => onFocusChange(addMonths(focus, 1))}>
          <ChevronRight />
        </IconButton>
      </div>

      <table ref={grid} role="grid" aria-label={monthName} className="w-full table-fixed border-collapse text-center">
        <thead>
          <tr>
            {weekdays.map((w) => (
              <th key={w.long} scope="col" abbr={w.long} className="pb-1 text-xs font-medium capitalize text-fg-muted">
                {w.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, w) => (
            <tr key={w}>
              {week.map((day, i) => {
                if (!day) return <td key={i} />;
                const isStart = day === start;
                const isEnd = day === end;
                const band = ranged && day >= start && day <= end;
                const edge = isStart || isEnd;
                return (
                  <td
                    key={day}
                    role="gridcell"
                    aria-selected={edge || band}
                    className={cx(
                      "p-0",
                      band && "bg-accent-soft",
                      ranged && isStart && "rounded-l-field",
                      ranged && isEnd && "rounded-r-field",
                    )}
                  >
                    <button
                      type="button"
                      data-day={day}
                      disabled={disabled}
                      tabIndex={day === focus ? 0 : -1}
                      aria-current={day === today ? "date" : undefined}
                      aria-label={[dayName.format(dateOf(day)), isStart ? startLabel : null, isEnd ? endLabel : null]
                        .filter(Boolean)
                        .join(", ")}
                      onClick={() => {
                        onFocusChange(day);
                        onPick(day);
                      }}
                      onKeyDown={(e) => onKeyDown(e, day)}
                      className={cx(
                        "mx-auto flex h-9 w-full max-w-11 items-center justify-center rounded-field text-sm tabular-nums transition-colors pointer-coarse:h-11",
                        "focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default",
                        edge
                          ? "bg-accent font-semibold text-on-fill disabled:opacity-60"
                          : cx(
                              "text-fg enabled:hover:bg-surface-2 disabled:text-fg-faint",
                              day === today && "font-semibold underline underline-offset-4",
                            ),
                      )}
                    >
                      {Number(day.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
