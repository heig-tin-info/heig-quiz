import { within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/*
 * Driving the inline calendar (`InstantField`, `PeriodField`) in English: its
 * month turned to a date's, a day clicked, a time chosen in its selects.
 */

const monthYearFormat = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" });
const monthOnly = new Intl.DateTimeFormat("en", { month: "long" });

/** The calendar's name for `at`'s month: "October 2026". */
export const monthYear = (at: Date): string => monthYearFormat.format(at);

/** A day of the month the calendar shows, by its number (any language), inside `scope`. */
export const calendarDay = (day: number, scope: HTMLElement = document.body): HTMLElement =>
  within(within(scope).getByRole("grid")).getByRole("button", { name: new RegExp(`\\b${day} \\p{L}+ \\d{4}`, "u") });

/** The instant at `day`, `hour:minute`, of the month after this one, in the browser's zone (ISO). */
export function nextMonth(day: number, hour: number, minute: number): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + 1, day, hour, minute).toISOString();
}

/** Clicks `at`'s day (in the browser's zone) on the calendar inside `scope`, turning its months to it first. */
export async function pickDay(user: UserEvent, scope: HTMLElement, at: Date): Promise<void> {
  const wanted = monthYear(at);
  for (let turns = 0; ; turns++) {
    const shown = within(scope).getByRole("grid").getAttribute("aria-label") ?? "";
    if (shown.toLowerCase() === wanted.toLowerCase()) break;
    if (turns > 36) throw new Error(`the calendar never reached ${wanted}`);
    const forward = Date.parse(`1 ${shown}`) < at.getTime();
    await user.click(within(scope).getByRole("button", { name: forward ? "Next month" : "Previous month" }));
  }
  const name = new RegExp(`\\b${at.getDate()} ${monthOnly.format(at)} ${at.getFullYear()}\\b`);
  await user.click(within(within(scope).getByRole("grid")).getByRole("button", { name }));
}

/** Chooses `hour:minute` for the end labelled `label` (the minute on the five-minute step, or the one shown). */
export async function pickTime(user: UserEvent, scope: HTMLElement, label: string, hour: number, minute: number): Promise<void> {
  await user.selectOptions(within(scope).getByRole("combobox", { name: `${label}, hour` }), String(hour));
  await user.selectOptions(within(scope).getByRole("combobox", { name: `${label}, minutes` }), String(minute));
}

/** The same local time as `at`, `days` later (to the minute, as the calendar keeps it). */
export function daysLater(at: Date | string, days: number): Date {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes());
}
