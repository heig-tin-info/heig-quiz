/*
 * The dates of the timing step's Schedule card (ADR-086, amendment
 * 2026-12-12): the two ends on an inline calendar, the warning of a window
 * no longer than the limit, and what students get from it all.
 *
 * Every click and every time chosen is a whole value, written AT ONCE when
 * the period it makes may be written (`periodState`), with the ends that
 * changed in one patch. Not on leaving the card: Safari does not focus a
 * clicked button, and the half-typed years of a `datetime-local` (#178)
 * cannot happen with these controls. A period that may not be written is
 * never sent, and the card says what is missing or reversed; a refused write
 * puts the stored values back (#254).
 *
 * The warning and "What students get" are a planning aid: shown only while
 * the configuration is editable. Once it is not, the card shows the stored
 * values, disabled, and the live dashboard is the truth.
 */
import { TriangleAlert, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import type { EvaluationDetail, EvaluationPatch } from "@quiz/contracts";
import {
  accommodationsOf,
  LATE_START_S,
  missingTimingFields,
  periodState,
  schedulePreview,
  type ClockChoice,
  type ClockMode,
  type EvaluationTiming,
  type SchedulePreview,
  type ScheduleRow,
} from "@quiz/domain";

import { useClassroom } from "../course/parts";
import { intlTag, useI18n, useT, type Dict } from "../i18n";
import {
  Alert,
  Badge,
  Button,
  cx,
  EndOfWeek,
  FieldError,
  fieldErrorProps,
  percent,
  PeriodField,
  spanLeft,
  timeOfDay,
  toLocalInput,
  type PeriodValue,
} from "../ui";
import { missingTimingKey, TIMING_FIELD_ID, type TimingField } from "./timing";
import type { ConfigWriter } from "./usePatch";

/** The time a freshly picked first day gets: the morning. */
const START_TIME = "08:00";
/** The minute of the time a freshly picked last day, and "End of week", get: the day's end on the five-minute step. */
const END_MINUTE = 55;
const END_TIME = `23:${END_MINUTE}`;

/** Each clock's words for the ends, and for a start at the opening. */
const WORDS: Record<
  ClockMode,
  { start: keyof Dict; end: keyof Dict; endEmpty: keyof Dict; startHint: keyof Dict | null; opening: keyof Dict }
> = {
  scheduled: { start: "eval.opensAt", end: "eval.closesAt", endEmpty: "ui.range.empty", startHint: null, opening: "eval.plan.row.opening" },
  live: {
    start: "eval.liveDate",
    end: "eval.safetyDeadline",
    endEmpty: "eval.safetyDeadline.none",
    startHint: "eval.liveDate.desc",
    opening: "eval.plan.row.planned",
  },
};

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

const dateOf = (iso: string | null): Date | null => (iso === null ? null : new Date(iso));
/** Whether an end changed, in the reader's minutes: a stored second never makes a write. */
const changed = (a: string | null, b: string | null): boolean => toLocalInput(a) !== toLocalInput(b);

/**
 * An instant of the block: its time alone on the reference day ("10:45"),
 * with a short date on another ("15 Dec 10:45"), in the reader's language
 * and the account's time format.
 */
function useStamp() {
  const { locale } = useI18n();
  const day = new Intl.DateTimeFormat(intlTag(locale), { day: "numeric", month: "short" });
  return (at: Date, ref: Date | null): string =>
    ref !== null && at.toDateString() === ref.toDateString()
      ? timeOfDay(at.getTime())
      : `${day.format(at)} ${timeOfDay(at.getTime())}`;
}

export function ScheduleDates({
  detail,
  patch,
  choice,
  showMissing,
  locked,
  children,
}: {
  detail: EvaluationDetail;
  patch: ConfigWriter<EvaluationPatch>;
  choice: ClockChoice;
  /** The teacher asked for the launch step: an end the launch needs is marked while it is empty (#76). */
  showMissing: boolean;
  locked: boolean;
  /** Under the ends: the time limit. */
  children: ReactNode;
}) {
  const t = useT();
  const { evaluation } = detail;
  const { timing } = evaluation.settings;
  const words = WORDS[choice.mode];
  const stored: PeriodValue = { start: evaluation.opensAt, end: evaluation.closesAt };
  const [draft, setDraft] = useState(stored);
  // A write from elsewhere, or the answer to ours, replaces what the card shows.
  useEffect(() => setDraft({ start: evaluation.opensAt, end: evaluation.closesAt }), [evaluation.opensAt, evaluation.closesAt]);
  const classroom = useClassroom(evaluation.classroomId);

  const stateOf = (p: PeriodValue) => periodState(choice.mode, dateOf(p.start), dateOf(p.end));
  const change = (next: PeriodValue) => {
    setDraft(next);
    if (stateOf(next) !== "writable") return;
    const body: EvaluationPatch = {};
    if (changed(next.start, stored.start)) body.opensAt = next.start;
    if (changed(next.end, stored.end)) body.closesAt = next.end;
    if (Object.keys(body).length === 0) return;
    patch.mutate(body, { onError: () => setDraft(stored) });
  };

  // Read on what the card shows: an end that holds a day is never "missing".
  const missing = new Set(
    showMissing
      ? missingTimingFields({ mode: evaluation.mode, timing, durationS: evaluation.durationS, opensAt: draft.start, closesAt: draft.end })
      : [],
  );
  const end = (field: "opensAt" | "closesAt") => ({
    id: TIMING_FIELD_ID[field],
    ...invalid(missing, field),
    note: missing.has(field) ? <MissingNote field={field} timing={timing} /> : null,
  });
  const examNeedsEnd = evaluation.mode === "exam" && !choice.limited;
  const startLabel = t(words.start);
  const endLabel = t(words.end);
  const state = stateOf(draft);
  const edited = changed(draft.start, stored.start) || changed(draft.end, stored.end);
  const unsaved = edited && state !== "writable";

  const preview = locked
    ? null
    : schedulePreview({
        clock: choice.mode,
        timing,
        opensAt: dateOf(draft.start),
        closesAt: dateOf(draft.end),
        // The server's shift (D8, #253) belongs to the stored ends: the write that carries an end the
        // teacher changed resets it to 0 (`columnsOf`, evaluation writes), so a changed draft has none.
        closesAtShiftS: edited ? 0 : detail.closesAtShiftS,
        durationS: evaluation.durationS,
        accommodations: accommodationsOf(classroom.data?.roster ?? [], detail.audience),
      });

  return (
    <div className="space-y-4">
      <PeriodField
        disabled={locked}
        onChange={change}
        start={{
          ...end("opensAt"),
          label: startLabel,
          value: draft.start,
          emptyLabel: t("ui.range.empty"),
          defaultTime: START_TIME,
          hint: words.startHint ? t(words.startHint) : undefined,
        }}
        end={{
          ...end("closesAt"),
          label: endLabel,
          value: draft.end,
          emptyLabel: t(words.endEmpty),
          defaultTime: END_TIME,
          hint:
            choice.mode === "live"
              ? t(examNeedsEnd ? "eval.safetyDeadline.descExam" : "eval.safetyDeadline.desc")
              : undefined,
          action: locked ? null : (
            <>
              <EndOfWeek minute={END_MINUTE} onPick={(iso) => change({ ...draft, end: iso })} />
              {choice.mode === "live" && draft.end !== null ? (
                <Button variant="ghost" size="sm" className="touch-hit" onClick={() => change({ ...draft, end: null })}>
                  <X /> {t("eval.plan.remove")}
                </Button>
              ) : null}
            </>
          ),
        }}
      >
        <div className="border-t border-line">{children}</div>
      </PeriodField>

      {unsaved ? (
        <p role="status" className="flex items-start gap-1.5 text-[13px] text-fg-muted">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />
          {state === "reversed" ? t("eval.plan.reversed", { start: startLabel, end: endLabel }) : t("eval.plan.incomplete")}
        </p>
      ) : null}

      {preview?.kind === "limited" ? (
        <WindowWarning preview={preview} onMargin={(closesAt) => change({ ...draft, end: closesAt.toISOString() })} />
      ) : null}
      {preview ? <StudentsPreview preview={preview} examNeedsEnd={examNeedsEnd} /> : null}
    </div>
  );
}

type Limited = Extract<SchedulePreview, { kind: "limited" }>;

/** A window no longer than the limit (ADR-086 §3 cuts it), and the one-click margin. */
function WindowWarning({ preview, onMargin }: { preview: Limited; onMargin: (closesAt: Date) => void }) {
  const t = useT();
  const stampOf = useStamp();
  const { warning, opensAt, closesAt } = preview;
  if (!warning || !opensAt || !closesAt) return null;
  const limit = spanLeft(preview.limitS * 1000, t);
  const time = (at: Date) => stampOf(at, opensAt);
  return (
    <Alert
      tone="warning"
      icon={TriangleAlert}
      title={warning.kind === "shorter" ? t("eval.plan.warn.shorter", { limit }) : t("eval.plan.warn.equal")}
      action={
        <Button size="sm" variant="secondary" onClick={() => onMargin(warning.closesAt)}>
          {t("eval.plan.warn.action", { time: time(warning.closesAt) })}
        </Button>
      }
    >
      {warning.kind === "shorter"
        ? t("eval.plan.warn.shorter.body", {
            window: spanLeft(closesAt.getTime() - opensAt.getTime(), t),
            time: time(closesAt),
          })
        : t("eval.plan.warn.equal.body", { time: time(opensAt), limit })}
    </Alert>
  );
}

/**
 * "What students get": the notes the schedule means, the accommodation's
 * last, then, with a limit, hypothetical attempts row by row — on small
 * proportional bars while the window is at most eight limits long. Read off
 * `schedulePreview`, the deadline rule itself; nothing while the window is
 * incomplete or reversed (the card already says so).
 */
function StudentsPreview({ preview, examNeedsEnd }: { preview: SchedulePreview; examNeedsEnd: boolean }) {
  const t = useT();
  const { locale } = useI18n();
  const stampOf = useStamp();
  if (preview.kind === "incomplete" || preview.kind === "reversed") return null;

  const ref = preview.kind === "limited" ? preview.opensAt : null;
  const time = (at: Date) => stampOf(at, ref);
  const span = (s: number) => spanLeft(s * 1000, t);
  const acc = preview.accommodation;
  const notes: string[] = [];
  /** What the largest accommodation gives, said after the count. */
  let accGives = "";

  switch (preview.kind) {
    case "limited": {
      const live = preview.clock === "live";
      if (preview.closesAt === null) {
        // Live only: nothing cuts the limit.
        notes.push(t("eval.plan.live.each", { limit: span(preview.limitS) }), t("eval.plan.live.noSafety"));
        accGives = t("eval.plan.acc.limit", { total: span(preview.limitS + (acc?.bonusS ?? 0)) });
        break;
      }
      if (live) notes.push(t("eval.plan.live.each.cut", { limit: span(preview.limitS) }));
      if (preview.lastFullStart) notes.push(t("eval.plan.window.lastFull", { time: time(preview.lastFullStart) }));
      const closing = live ? (acc ? "eval.plan.live.safety.acc" : "eval.plan.live.safety") : "eval.plan.window.cut";
      notes.push(t(closing, { time: time(preview.closesAt) }));
      if (acc?.until) accGives = t("eval.plan.acc.afterCut", { time: time(acc.until) });
      break;
    }
    case "deadline":
      notes.push(t("eval.plan.deadline.each", { time: time(preview.closesAt) }));
      if (acc?.until) accGives = t("eval.plan.acc.window", { window: span(preview.windowS), time: time(acc.until) });
      break;
    case "manual":
      if (preview.closesAt !== null) notes.push(t("eval.plan.live.safety", { time: time(preview.closesAt) }));
      else if (!examNeedsEnd) notes.push(t("eval.plan.live.noSafety"));
      // bonusSeconds is 0 without a limit: said, rather than left for the class to find out.
      accGives = t("eval.plan.acc.none");
      break;
  }
  if (acc) {
    const plus = `+${percent(acc.percent / 100, locale)}`;
    const count =
      acc.count === 1 ? t("eval.plan.acc.one", { percent: plus }) : t("eval.plan.acc.many", { n: acc.count, percent: plus });
    notes.push(`${count} ${accGives}`);
  }

  const rows = preview.kind === "limited" ? preview.rows : [];
  const scale =
    preview.kind === "limited" && preview.bars && preview.opensAt && rows.length > 0
      ? scaleOf(rows, preview.opensAt, preview.closesAt)
      : null;
  const label = (row: ScheduleRow) =>
    row.kind === "opening"
      ? t(WORDS[preview.kind === "limited" ? preview.clock : "scheduled"].opening)
      : row.kind === "lastFull"
        ? t("eval.plan.row.lastFull")
        : // Two minutes after the last full start, or after the opening when there is none.
          t(preview.kind === "limited" && preview.lastFullStart ? "eval.plan.row.later" : "eval.plan.row.late", {
            n: LATE_START_S / 60,
          });

  return (
    <section aria-labelledby="eval-plan-students" className="space-y-3 rounded-field bg-surface-2 px-4 py-3">
      <h4 id="eval-plan-students" className="text-[13px] font-semibold text-fg">
        {t("eval.plan.students")}
      </h4>
      <ul className="list-disc space-y-1 pl-5 text-[13px] text-fg">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      {rows.length > 0 ? (
        <div className="space-y-2 border-t border-line-strong pt-3">
          <ul className="space-y-2">
            {rows.map((row) => (
              <AttemptRow
                key={`${row.kind}-${row.percent}`}
                row={row}
                label={label(row)}
                time={time}
                scale={scale}
                closesAt={preview.closesAt}
              />
            ))}
          </ul>
          {scale && preview.closesAt ? (
            <p className="text-xs text-fg-muted">{t("eval.plan.bars.legend", { time: time(preview.closesAt) })}</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** The span the bars are drawn on: from the opening to the last end, a little past it. */
function scaleOf(rows: readonly ScheduleRow[], from: Date, closesAt: Date | null) {
  const last = Math.max(...rows.map((r) => r.end.getTime()), closesAt?.getTime() ?? 0);
  const t0 = from.getTime();
  const t1 = t0 + (last - t0) * 1.05;
  return (at: Date) => ((at.getTime() - t0) / (t1 - t0)) * 100;
}

function AttemptRow({
  row,
  label,
  time,
  scale,
  closesAt,
}: {
  row: ScheduleRow;
  label: string;
  /** An instant of the block, against the opening's day. */
  time: (at: Date) => string;
  scale: ((at: Date) => number) | null;
  closesAt: Date | null;
}) {
  const t = useT();
  const { locale } = useI18n();
  const stampOf = useStamp();
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
      <span className="flex min-w-0 flex-[1_1_14rem] flex-wrap items-center gap-x-2 gap-y-0.5">
        {label}
        {row.percent > 0 ? <Badge tone="zinc">{`+${percent(row.percent / 100, locale)}`}</Badge> : null}
      </span>
      {scale ? (
        // Geometry from the data: where the attempt starts and ends on the window's scale.
        <span aria-hidden className="relative h-4 min-w-24 flex-[2_1_12rem]">
          <span className="absolute inset-x-0 top-1.5 h-1 rounded-full bg-line-strong" />
          <span
            className={cx("absolute top-0.5 h-3 rounded-sm", row.cut ? "bg-warning" : "bg-info")}
            style={{ left: `${scale(row.start)}%`, width: `${scale(row.end) - scale(row.start)}%` }}
          />
          {closesAt ? <span className="absolute inset-y-0 w-0.5 bg-fg" style={{ left: `${scale(closesAt)}%` }} /> : null}
        </span>
      ) : null}
      <span className="tabular-nums text-fg-muted">{`${time(row.start)}–${stampOf(row.end, row.start)}`}</span>
      <span className={cx("w-20 text-right font-semibold tabular-nums", row.cut ? "text-warning" : "text-fg")}>
        {spanLeft(row.workS * 1000, t)}
      </span>
    </li>
  );
}
