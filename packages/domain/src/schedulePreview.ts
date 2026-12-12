/**
 * What students get from a schedule (ADR-086, amendment 2026-12-12): the
 * block "What students get" of the timing step's Schedule card, read off
 * the attempt deadline itself.
 *
 * Every instant here is an `attemptDeadline` of a hypothetical attempt
 * (a start at the opening, the last start that gets the whole limit, a start
 * two minutes later), and every extra time a `bonusSeconds`: the block can
 * never say something the ticker and the autosave gate do not do. No clock
 * is read: the instants come from the schedule the teacher set.
 */
import type { ClockMode } from "./clockMode.js";
import { attemptDeadline, bonusSeconds, type EvaluationTiming } from "./deadline.js";

/** How late the "late" row starts after the last start that gets the whole limit: two minutes. */
export const LATE_START_S = 120;

/** The step the one-click margin lands on, and its margin: five minutes. */
export const MARGIN_STEP_S = 300;

/** The window, at most this many limits long, still draws as proportional bars; longer, the bars are slivers. */
export const BARS_MAX_RATIO = 8;

/** The accommodations of the students concerned: how many have one, and the largest. */
export interface Accommodations {
  count: number;
  /** The largest accommodation, in percent of the nominal duration (0 when `count` is 0). */
  maxPercent: number;
}

/**
 * The accommodations of the students an evaluation concerns, from its
 * classroom's roster: the staff's seats never (ADR-018), and only the
 * audience of a partial-audience exam (ADR-152, `null` the whole classroom).
 */
export function accommodationsOf(
  roster: readonly { id: string; staff: boolean; timeBonusPercent: number }[],
  audience: readonly string[] | null,
): Accommodations {
  const concerned = audience === null ? null : new Set(audience);
  const percents = roster
    .filter((line) => !line.staff && (concerned === null || concerned.has(line.id)) && line.timeBonusPercent > 0)
    .map((line) => line.timeBonusPercent);
  return { count: percents.length, maxPercent: percents.length === 0 ? 0 : Math.max(...percents) };
}

export interface ScheduleInput {
  /** Who drives the clock: it says, with a limit, whether the opening is a promise or a plan. */
  clock: ClockMode;
  timing: EvaluationTiming;
  opensAt: Date | null;
  closesAt: Date | null;
  durationS: number | null;
  accommodations: Accommodations;
}

/** One hypothetical attempt, as the deadline rule ends it. */
export interface ScheduleRow {
  /** A start at the opening (Live: at the planned time), the last start that gets the whole limit, or two minutes after it. */
  kind: "opening" | "lastFull" | "late";
  /** The accommodation it carries, in percent (0: none). */
  percent: number;
  start: Date;
  /** `attemptDeadline` of an attempt started at `start`. */
  end: Date;
  /** What it works, from `start` to `end`, in seconds. */
  workS: number;
  /** The window's end cut the limit (ADR-086 §3). */
  cut: boolean;
}

/** The window is no longer than the limit (Live: from the planned time to the closing at the latest). */
export interface ScheduleWarning {
  kind: "equal" | "shorter";
  /** The one-click way out: a closing at the opening + the limit + five minutes ({@link marginClosesAt}). */
  closesAt: Date;
}

/** What an accommodation gives the students concerned; `null` when none of them has one. */
export interface ScheduleAccommodation {
  count: number;
  percent: number;
  /** `bonusSeconds` of the largest one: 0 in `manual` timing, where nothing nominal is announced. */
  bonusS: number;
  /** The latest instant one of them works until, whatever their start; null without any deadline. */
  until: Date | null;
}

export type SchedulePreview =
  /** Automatic without both ends, or a limit without its minutes: nothing to tell yet. */
  | { kind: "incomplete" }
  /** Both ends set, the closing not after the opening. */
  | { kind: "reversed" }
  /** A limit per student (`duration` timing), Automatic: the limit runs from each start, cut at the closing. */
  | {
      kind: "window";
      limitS: number;
      windowS: number;
      opensAt: Date;
      closesAt: Date;
      /** The last start that still gets the whole limit; null when the window is not longer than it. */
      lastFullStart: Date | null;
      rows: ScheduleRow[];
      bars: boolean;
      accommodation: ScheduleAccommodation | null;
      warning: ScheduleWarning | null;
    }
  /** A limit per student, Live: from each student's own start, if the teacher starts at the planned time. */
  | {
      kind: "live";
      limitS: number;
      plannedAt: Date | null;
      closesAt: Date | null;
      /** From the planned time; none without one. */
      rows: ScheduleRow[];
      bars: boolean;
      accommodation: ScheduleAccommodation | null;
      warning: ScheduleWarning | null;
    }
  /** A common end (`deadline` timing): everyone works until the closing; an accommodation is counted on the announced window. */
  | { kind: "deadline"; windowS: number; closesAt: Date; accommodation: ScheduleAccommodation | null }
  /** The teacher closes it (`manual` timing), the safety deadline as a backstop; no accommodation applies. */
  | { kind: "manual"; closesAt: Date | null; accommodation: ScheduleAccommodation | null };

/**
 * The one-click margin of a window no longer than its limit: the opening,
 * plus the limit, plus five minutes, up to the next multiple of five
 * minutes. On the epoch, which is the reader's clock too: every zone in use
 * is a whole number of quarter hours off UTC.
 */
export function marginClosesAt(opensAt: Date, limitS: number): Date {
  const step = MARGIN_STEP_S * 1000;
  return new Date(Math.ceil((opensAt.getTime() + (limitS + MARGIN_STEP_S) * 1000) / step) * step);
}

/** The window's length in seconds; `null` while an end is missing. */
const windowOf = (opensAt: Date | null, closesAt: Date | null): number | null =>
  opensAt === null || closesAt === null ? null : (closesAt.getTime() - opensAt.getTime()) / 1000;

/** THE rule, for an attempt of this schedule started at `start` with `percent` of accommodation. */
function deadlineOf(input: ScheduleInput, start: Date, percent: number): Date | null {
  return attemptDeadline({
    timing: input.timing,
    opensAt: input.opensAt,
    closesAt: input.closesAt,
    // The window as the teacher sets it now: nothing has moved it yet.
    closesAtShiftS: 0,
    durationS: input.durationS,
    timeBonusPercent: percent,
    startedAt: start,
    extraS: 0,
  });
}

/**
 * The largest accommodation of the students concerned. `latestStart` is the
 * start whose attempt ends last (null: none ends by itself, so no "until").
 */
function accommodationOf(input: ScheduleInput, latestStart: Date | null): ScheduleAccommodation | null {
  const { count, maxPercent } = input.accommodations;
  if (count === 0) return null;
  return {
    count,
    percent: maxPercent,
    bonusS: bonusSeconds({ ...input, closesAtShiftS: 0, timeBonusPercent: maxPercent }),
    until: latestStart === null ? null : deadlineOf(input, latestStart, maxPercent),
  };
}

function warningOf(input: ScheduleInput, limitS: number, windowS: number | null): ScheduleWarning | null {
  if (windowS === null || windowS > limitS) return null;
  return { kind: windowS === limitS ? "equal" : "shorter", closesAt: marginClosesAt(input.opensAt!, limitS) };
}

/** A limit per student: its rows by the rule, from the opening (Automatic) or the planned time (Live). */
function limited(input: ScheduleInput, limitS: number): SchedulePreview {
  const { opensAt, closesAt } = input;
  const windowS = windowOf(opensAt, closesAt);
  const percent = input.accommodations.count > 0 ? input.accommodations.maxPercent : 0;
  const row = (kind: ScheduleRow["kind"], start: Date, p: number): ScheduleRow => {
    const end = deadlineOf(input, start, p)!;
    return {
      kind,
      percent: p,
      start,
      end,
      workS: (end.getTime() - start.getTime()) / 1000,
      cut: closesAt !== null && start.getTime() + limitS * 1000 > closesAt.getTime(),
    };
  };
  // With an accommodation, each row has its twin carrying the largest one.
  const withTwin = (kind: ScheduleRow["kind"], start: Date, twin: boolean) =>
    twin && percent > 0 ? [row(kind, start, 0), row(kind, start, percent)] : [row(kind, start, 0)];
  const bars = windowS !== null && windowS <= BARS_MAX_RATIO * limitS;
  const warning = warningOf(input, limitS, windowS);

  if (input.clock === "live") {
    return {
      kind: "live",
      limitS,
      plannedAt: opensAt,
      closesAt,
      rows: opensAt === null ? [] : withTwin("opening", opensAt, true),
      bars,
      // Each student's own start: only a closing at the latest makes one end last.
      accommodation: accommodationOf(input, closesAt),
      warning,
    };
  }

  const open = opensAt!;
  const close = closesAt!;
  const lastFullStart = windowS! > limitS ? new Date(close.getTime() - limitS * 1000) : null;
  const lateStart = new Date(Math.max(open.getTime(), close.getTime() - limitS * 1000) + LATE_START_S * 1000);
  const late = lateStart < close;
  const rows = [
    row("opening", open, 0),
    ...(lastFullStart ? [row("lastFull", lastFullStart, 0)] : []),
    ...(late ? [row("late", lateStart, 0)] : []),
    ...(percent > 0 ? [row("opening", open, percent)] : []),
    ...(percent > 0 && late ? [row("late", lateStart, percent)] : []),
  ];
  return {
    kind: "window",
    limitS,
    windowS: windowS!,
    opensAt: open,
    closesAt: close,
    lastFullStart,
    rows,
    bars,
    // The latest one works: a start at the very end, cut there, the extra time after the cut.
    accommodation: accommodationOf(input, close),
    warning,
  };
}

/**
 * What students get from this schedule. Automatic needs both ends to say
 * anything; Live says what it can from what is set. A window whose closing
 * is not after its opening is `reversed`, whatever the mode.
 */
export function schedulePreview(input: ScheduleInput): SchedulePreview {
  const windowS = windowOf(input.opensAt, input.closesAt);
  if (windowS !== null && windowS <= 0) return { kind: "reversed" };
  const automatic = input.clock === "scheduled";
  if (automatic && windowS === null) return { kind: "incomplete" };

  switch (input.timing) {
    case "duration":
      return input.durationS !== null && input.durationS > 0 ? limited(input, input.durationS) : { kind: "incomplete" };
    case "deadline":
      // A common end with a waiting room (a pair outside ADR-086's table) is read by its timing all the same.
      return windowS === null
        ? { kind: "incomplete" }
        : { kind: "deadline", windowS, closesAt: input.closesAt!, accommodation: accommodationOf(input, input.opensAt!) };
    case "manual":
      // Every attempt ends at the safety deadline whatever its start, or never by itself.
      return { kind: "manual", closesAt: input.closesAt, accommodation: accommodationOf(input, input.closesAt) };
  }
}
