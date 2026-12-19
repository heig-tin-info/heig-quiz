import { CalendarCheck2, Timer } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import type { DateFormat } from "@quiz/contracts";
import { IconButton as IconButtonBase } from "@quiz/ui";

import { intlTag, useI18n, useT, type Locale, type TFunction } from "../i18n";
import { cx, Tip, useNow } from "./layers";

// Dates: the account's date format, absolute and relative times.

/** Account preference adopted in App.tsx; module-level on purpose — date
    formatting is plain string work, every view re-renders through the `me`
    query when the preference changes. */
let dateFormat: DateFormat = "iso";
export function setDateFormat(f: DateFormat | null | undefined) {
  dateFormat = f ?? "iso";
}

/** The first day of a calendar week for this reader: Sunday for the `us` format, Monday elsewhere. */
export const weekStartsOn = (): 0 | 1 => (dateFormat === "us" ? 0 : 1);

/** A number on two digits, zero-padded: a month, a day, an hour, a minute. */
export const pad2 = (n: number) => String(n).padStart(2, "0");

/** The date and the time of a moment, apart, in an explicit format. */
function datePartsAs(iso: string, f: DateFormat): { date: string; time: string } {
  const d = new Date(iso);
  const [Y, M, D] = [d.getFullYear(), pad2(d.getMonth() + 1), pad2(d.getDate())];
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  switch (f) {
    case "eu":
      return { date: `${D}.${M}.${Y}`, time: hm };
    case "uk":
      return { date: `${D}/${M}/${Y}`, time: hm };
    case "us":
      return {
        date: `${M}/${D}/${Y}`,
        time: `${d.getHours() % 12 || 12}:${pad2(d.getMinutes())} ${d.getHours() < 12 ? "AM" : "PM"}`,
      };
    default:
      return { date: `${Y}-${M}-${D}`, time: hm };
  }
}

/** A date-time in an explicit format (used by the settings preview). */
export function formatDateTimeAs(iso: string, f: DateFormat): string {
  const { date, time } = datePartsAs(iso, f);
  return `${date} ${time}`;
}

/** An hour of the day as the account writes it, for a list of hours: "14", "2 PM". */
export function hourLabel(hour: number): string {
  return dateFormat === "us" ? `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}` : pad2(hour);
}

/** The local time of day of an instant, in the account's format: "14:05", "2:05 PM". */
export function timeOfDay(ms: number): string {
  return datePartsAs(new Date(ms).toISOString(), dateFormat).time;
}

/**
 * A local date-time ("2026-12-14T10:00", what the calendar's grid and selects
 * read) from an ISO instant, in the reader's own zone; "" for none. Written
 * from the local getters, never by shifting the clock by the zone's offset:
 * a shift that crosses a DST transition lands an hour off.
 */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** The ISO instant of a local date-time (`toLocalInput`'s form), or null when it is empty or invalid. */
export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * The minute of the day's end every default of the UI makes (a freshly picked
 * last day, "End of week", a week from now): 23:55, on the five-minute step
 * the calendar's times are picked in (ADR-086, amendments 2026-12-12 and
 * 2026-12-17), so a default is always one of its options.
 */
export const PERIOD_END_MINUTE = 55;

/** Whether an instant has come, on this browser's clock: a date picked in the past, said before it is sent (the server decides again). */
export const isPast = (iso: string, now: number = Date.now()): boolean => Date.parse(iso) <= now;

/**
 * The coming Sunday at 23:55 in the browser's zone, as an ISO instant:
 * today on a Sunday, next week once it has passed.
 */
export function endOfWeek(now = new Date()): string {
  const at = new Date(now);
  at.setDate(at.getDate() + ((7 - at.getDay()) % 7));
  at.setHours(23, PERIOD_END_MINUTE, 0, 0);
  if (at <= now) at.setDate(at.getDate() + 7);
  return at.toISOString();
}

/**
 * A deadline's shortcut to {@link endOfWeek}, beside its time (a
 * `PeriodEnd`'s `action`): an icon named "End of week", its tooltip the
 * moment it sets.
 */
export function EndOfWeek({ onPick, disabled = false }: { onPick: (iso: string) => void; disabled?: boolean }) {
  const t = useT();
  const at = endOfWeek();
  return (
    <Tip label={disabled ? null : t("time.endOfWeek.tip", { when: isoDateTime(at) })}>
      {/* The base button: the web one would make its label the tooltip, and the tooltip here is the date. */}
      <IconButtonBase label={t("time.endOfWeek")} disabled={disabled} onClick={() => onPick(endOfWeek())}>
        <CalendarCheck2 />
      </IconButtonBase>
    </Tip>
  );
}

/** The browser's time zone: where the reader's day begins and ends, and what a picked time means. */
export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Local date-time in the user's preferred format; ISO `2026-09-01 08:00` by default. */
export function isoDateTime(iso: string): string {
  return formatDateTimeAs(iso, dateFormat);
}

/**
 * The same moment as {@link isoDateTime}, date and time apart, for a sentence
 * that puts a word between them ("Started on {date} at {time}").
 */
export function isoDateParts(iso: string): { date: string; time: string } {
  return datePartsAs(iso, dateFormat);
}

/** "5 Oct", "5 oct.", in the interface language: a week by its Monday, a calendar date read in UTC (the drill's weeks, a repository's). */
export function weekLabel(weekStart: string, locale: Locale): string {
  return new Intl.DateTimeFormat(intlTag(locale), { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${weekStart}T00:00:00Z`),
  );
}

/**
 * A share, 0 to 1, as a whole percentage in the interface language: "85%",
 * "85 %". Beside the date formats because it is the same kind of thing — a
 * number written the way the reader's language writes it.
 */
export function percent(rate: number, locale: Locale): string {
  return new Intl.NumberFormat(intlTag(locale), { style: "percent", maximumFractionDigits: 0 }).format(rate);
}

/**
 * "30 minutes ago", "il y a 2 jours", "in 3 hours" — `Intl.RelativeTimeFormat`
 * in the interface language, with the largest unit that is not zero. Under a
 * minute it is "just now" (a key, since Intl has no word for it). Pure, so
 * it is testable; the component below feeds it the clock.
 */
export function relativeTime(
  iso: string,
  now: number,
  locale: Locale,
  t: (key: "time.now") => string,
  /** "short" for a tight column: "il y a 3 j", "5 hr. ago". */
  style: Intl.RelativeTimeFormatStyle = "long",
): string {
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  if (abs < 45_000) return t("time.now");
  const rtf = new Intl.RelativeTimeFormat(intlTag(locale), { numeric: "auto", style });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 365 * 86_400_000],
    ["month", 30 * 86_400_000],
    ["week", 7 * 86_400_000],
    ["day", 86_400_000],
    ["hour", 3_600_000],
    ["minute", 60_000],
  ];
  for (const [unit, ms] of units) {
    if (abs >= ms || unit === "minute") {
      return rtf.format(Math.round(diff / ms), unit);
    }
  }
  return t("time.now");
}

/**
 * A date as a distance ("an hour ago"), the full local date-time in a `Tip`
 * on hover and focus, and the machine-readable value in `<time>`. This is
 * how a date is written anywhere a teacher scans a list: the distance is
 * what they compare, the exact stamp is one hover away. Re-renders once a
 * minute so "just now" ages without a reload.
 */
export function RelativeTime({ iso, className = "" }: { iso: string; className?: string }) {
  const t = useT();
  const { locale } = useI18n();
  const now = useNow(MINUTE);
  return (
    <Stamp iso={iso} className={className}>
      {relativeTime(iso, now, locale, t)}
    </Stamp>
  );
}

/** One minute, in ms: the tick of every minute clock (`useNow(MINUTE)`). */
export const MINUTE = 60_000;

/**
 * A moment written as something else (a distance, a time left): the full
 * local date-time in a `Tip` on hover and focus, the machine-readable value
 * in `<time>`, focusable because a tooltip nobody can reach is not there.
 */
function Stamp({ iso, className = "", children }: { iso: string; className?: string; children: ReactNode }) {
  return (
    <Tip label={isoDateTime(iso)}>
      <time dateTime={iso} tabIndex={0} className={cx("tabular-nums", className)}>
        {children}
      </time>
    </Tip>
  );
}

/** One second, in ms: the tick of {@link TimeLeft} in its last ten minutes. */
export const SECOND = 1_000;

/** The longest delay `setTimeout` takes before it overflows and fires at once. */
const MAX_TIMEOUT = 2 ** 31 - 1;

/** Under this much time left, {@link timeLeft} counts the seconds too. */
const SECONDS_BAND = 10 * MINUTE;

/**
 * The time left before `iso`, compact, in two units (ADR-104 §3, amended
 * 2026-10-13, #794): days and hours from a day ("2 d 5 h"), hours and
 * minutes under a day ("1 h 40 min"), minutes alone under an hour
 * ("35 min"), minutes and seconds in the last ten minutes ("9 min 32 s",
 * "45 s"). A second unit that is zero is left out ("2 d", "3 h"). Floored,
 * never rounded up: a badge never promises more than what is left. Never
 * negative either: a deadline just passed (the server's +3 s grace of
 * invariant 5, a project's lock within the minute, F-PROJ-09) reads "0 s"
 * until the state catches up. Pure, so it is testable; {@link TimeLeft}
 * feeds it the clock.
 */
export function timeLeft(iso: string, now: number, t: TFunction): string {
  return spanLeft(new Date(iso).getTime() - now, t);
}

/** A span of `ms`, written as {@link timeLeft} writes what is left; a negative span is "0 s". */
export function spanLeft(span: number, t: TFunction): string {
  const ms = Math.max(0, span);
  const totalSeconds = Math.floor(ms / SECOND);
  const totalMinutes = Math.floor(ms / MINUTE);
  if (ms < SECONDS_BAND) {
    const s = totalSeconds % 60;
    if (totalMinutes === 0) return t("time.left.seconds", { n: s });
    return s === 0 ? t("time.left.minutes", { n: totalMinutes }) : t("time.left.minSec", { m: totalMinutes, s });
  }
  if (totalMinutes < 60) return t("time.left.minutes", { n: totalMinutes });
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 24) {
    const m = totalMinutes % 60;
    return m === 0
      ? t("time.left.hours", { n: totalHours })
      : t("time.left.hourMin", { h: totalHours, m, mm: String(m).padStart(2, "0") });
  }
  const d = Math.floor(totalHours / 24);
  const h = totalHours % 24;
  return h === 0 ? t("time.left.days", { n: d }) : t("time.left.dayHour", { d, h });
}

/** Whether {@link timeLeft} shows seconds for `iso` at `now`: the last ten minutes, before the deadline. */
function inSecondsBand(iso: string, now: number): boolean {
  const ms = new Date(iso).getTime() - now;
  return ms > 0 && ms < SECONDS_BAND;
}

/**
 * The time left on a deadline, as a timer glyph and {@link timeLeft}'s
 * figure inside a state badge (ADR-104), on a {@link Stamp} like
 * {@link RelativeTime}, with the sentence ("closes in 3 h") for a screen
 * reader, so the icon is never the only thing that says what the number is.
 * Ticks by itself, never the page: on the shared minute timer of `useNow`,
 * and on the shared second timer only in the last ten minutes, where the
 * figure counts seconds. Nothing for a null `iso`, so a badge composes
 * "label, then the time left if any" in one line.
 */
export function TimeLeft({ iso, className = "" }: { iso: string | null; className?: string }) {
  const t = useT();
  // Whether the figure counts seconds: read once at mount, then switched on
  // by a timer exactly at the ten-minute mark, and off past the deadline.
  const [fast, setFast] = useState(() => iso !== null && inSecondsBand(iso, Date.now()));
  useEffect(() => {
    if (iso === null) return;
    const left = Date.parse(iso) - Date.now();
    setFast(left > 0 && left < SECONDS_BAND);
    const delay = left - SECONDS_BAND;
    // setTimeout overflows past 2^31-1 ms (~24.8 days): a deadline that far
    // is re-armed when the badge mounts again, long before it matters.
    if (delay < 0 || delay >= MAX_TIMEOUT) return;
    const timer = setTimeout(() => setFast(true), delay);
    return () => clearTimeout(timer);
  }, [iso]);
  const now = useNow(fast ? SECOND : MINUTE);
  // Only the deadline turns it off: `now` may still be the minute timer's
  // last reading, older than the ten-minute mark, when `fast` turns on.
  useEffect(() => {
    if (fast && iso !== null && Date.parse(iso) <= now) setFast(false);
  }, [fast, iso, now]);
  if (iso === null) return null;
  const left = timeLeft(iso, now, t);
  return (
    <Stamp iso={iso} className={cx("inline-flex items-center gap-0.5", className)}>
      <Timer aria-hidden className="size-3" />
      <span aria-hidden>{left}</span>
      <span className="sr-only">{t("time.closesIn", { time: left })}</span>
    </Stamp>
  );
}

/** "labo-02-quadratic" → "Labo 02 Quadratic" (default assignment/classroom name). */
export function humanize(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
