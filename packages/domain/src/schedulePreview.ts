/**
 * What students get from a schedule (ADR-086, amendment 2026-12-12): the
 * block "What students get" of the timing step's Schedule card, read off
 * the attempt deadline itself.
 *
 * Every instant here is an `attemptDeadline` of a hypothetical attempt
 * (a start at the opening, the last start that gets the whole limit, a start
 * two minutes later), and every extra time a `bonusSeconds`: the block can
 * never say something the ticker and the autosave gate do not do. No clock
 * is read: the instants come from the schedule the teacher set, and the
 * shift the live controls added to it, as the server stored it. Once the
 * evaluation is no longer editable, the live dashboard is the truth and the
 * card shows no preview.
 */
import type { ClockMode } from "./clockMode.js";
import { announcedWindowS, attemptDeadline, bonusSeconds, type EvaluationTiming } from "./deadline.js";

/** How late the "late" row starts after the last start that gets the whole limit: two minutes. */
export const LATE_START_S = 120;

/** The step the one-click margin lands on, and its margin: five minutes. */
const MARGIN_STEP_S = 300;

/** The window, at most this many limits long, still draws as proportional bars; longer, the bars are slivers. */
const BARS_MAX_RATIO = 8;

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
  /**
   * What the live controls added to `closesAt` (the server's
   * `closes_at_shift_s`): taken back out of the window an accommodation is
   * counted on (D8, #253). 0 for ends the teacher has just changed: the
   * write that carries them resets it.
   */
  closesAtShiftS: number;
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
  /** The window it speaks of (Live: the planned time to the closing at the latest). */
  opensAt: Date;
  closesAt: Date;
  /** The one-click way out: a closing at the opening + the limit + five minutes ({@link marginClosesAt}). */
  margin: Date;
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
  /**
   * A limit per student (`duration` timing): it runs from each start, cut at
   * the closing when there is one. `opensAt` is the opening (Automatic) or
   * the planned time (Live, a plan, not a promise: `clock` says which).
   */
  | {
      kind: "limited";
      clock: ClockMode;
      limitS: number;
      opensAt: Date | null;
      closesAt: Date | null;
      /** Null while an end is missing (Live only). */
      windowS: number | null;
      /** The last start that still gets the whole limit; null without a window longer than it. */
      lastFullStart: Date | null;
      /** From the opening; none without one. */
      rows: ScheduleRow[];
      bars: boolean;
      accommodation: ScheduleAccommodation | null;
      warning: ScheduleWarning | null;
    }
  /** A common end (`deadline` timing): everyone works until the closing; an accommodation is counted on the announced window. */
  | { kind: "deadline"; windowS: number; closesAt: Date; accommodation: ScheduleAccommodation | null }
  /** The teacher closes it (`manual` timing), the safety deadline as a backstop; no accommodation applies. */
  | { kind: "manual"; closesAt: Date | null; accommodation: ScheduleAccommodation | null };

/** What the two ends make: a period that may be written, an Automatic one missing an end, or a closing not after the opening. */
export type PeriodState = "writable" | "incomplete" | "reversed";

/**
 * The one test of a period's two ends, for the preview and for the card that
 * writes them: Automatic needs both ends, Live only refuses a reversed pair
 * (a planned date alone, a closing at the latest alone, are whole).
 */
export function periodState(clock: ClockMode, opensAt: Date | null, closesAt: Date | null): PeriodState {
  if (opensAt !== null && closesAt !== null) return closesAt > opensAt ? "writable" : "reversed";
  return clock === "live" ? "writable" : "incomplete";
}

/**
 * The one-click margin of a window no longer than its limit: the opening,
 * plus the limit, plus five minutes, up to the next multiple of five
 * minutes. On the epoch, which is the reader's clock too: every zone in use
 * is a whole number of quarter hours off UTC.
 */
function marginClosesAt(opensAt: Date, limitS: number): Date {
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
    closesAtShiftS: input.closesAtShiftS,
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
    bonusS: bonusSeconds({ ...input, timeBonusPercent: maxPercent }),
    until: latestStart === null ? null : deadlineOf(input, latestStart, maxPercent),
  };
}

/** A limit per student: its rows by the rule, from the opening (Automatic) or the planned time (Live). */
function limited(input: ScheduleInput, limitS: number): SchedulePreview {
  const { opensAt, closesAt } = input;
  const windowS = windowOf(opensAt, closesAt);
  const percent = input.accommodations.maxPercent;
  // Whether the closing cut an attempt: its end against the same attempt with no closing at all.
  const uncut = { ...input, closesAt: null };
  const row = ([kind, start]: Start, p: number): ScheduleRow => {
    const end = deadlineOf(input, start, p)!;
    return {
      kind,
      percent: p,
      start,
      end,
      workS: (end.getTime() - start.getTime()) / 1000,
      cut: end < deadlineOf(uncut, start, p)!,
    };
  };

  const lastFullStart = windowS !== null && windowS > limitS ? new Date(closesAt!.getTime() - limitS * 1000) : null;
  const starts: Start[] = [];
  if (opensAt !== null) {
    starts.push(["opening", opensAt]);
    if (lastFullStart) starts.push(["lastFull", lastFullStart]);
    // Two minutes after the last full start (after the opening when there is none), while still open.
    const late = new Date((lastFullStart ?? opensAt).getTime() + LATE_START_S * 1000);
    if (closesAt !== null && late < closesAt) starts.push(["late", late]);
  }
  // With an accommodation, the starts that are not the last full one have their twin carrying the largest.
  const twins = percent > 0 ? starts.filter(([kind]) => kind !== "lastFull") : [];

  return {
    kind: "limited",
    clock: input.clock,
    limitS,
    opensAt,
    closesAt,
    windowS,
    lastFullStart,
    rows: [...starts.map((s) => row(s, 0)), ...twins.map((s) => row(s, percent))],
    bars: windowS !== null && windowS <= BARS_MAX_RATIO * limitS,
    // The latest one works: a start at the very end, cut there, the extra time after the cut.
    accommodation: accommodationOf(input, closesAt),
    warning:
      windowS === null || windowS > limitS
        ? null
        : {
            kind: windowS === limitS ? "equal" : "shorter",
            opensAt: opensAt!,
            closesAt: closesAt!,
            margin: marginClosesAt(opensAt!, limitS),
          },
  };
}

type Start = [ScheduleRow["kind"], Date];

/**
 * What students get from this schedule. Automatic needs both ends to say
 * anything; Live says what it can from what is set. A window whose closing
 * is not after its opening is `reversed`, whatever the mode.
 */
export function schedulePreview(input: ScheduleInput): SchedulePreview {
  const period = periodState(input.clock, input.opensAt, input.closesAt);
  if (period !== "writable") return { kind: period };
  const windowS = windowOf(input.opensAt, input.closesAt);

  switch (input.timing) {
    case "duration":
      return input.durationS !== null && input.durationS > 0 ? limited(input, input.durationS) : { kind: "incomplete" };
    case "deadline":
      // A common end with a waiting room (a pair outside ADR-086's table) is read by its timing all the same.
      return windowS === null
        ? { kind: "incomplete" }
        : {
            kind: "deadline",
            // The announced window, the one an accommodation is counted on; never null here, the shift
            // only ever adding to a window already positive.
            windowS: announcedWindowS(input) ?? windowS,
            closesAt: input.closesAt!,
            accommodation: accommodationOf(input, input.opensAt!),
          };
    case "manual":
      // Every attempt ends at the safety deadline whatever its start, or never by itself.
      return { kind: "manual", closesAt: input.closesAt, accommodation: accommodationOf(input, input.closesAt) };
  }
}
