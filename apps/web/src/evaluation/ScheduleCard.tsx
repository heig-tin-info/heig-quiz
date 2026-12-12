/*
 * The dates of the timing step's Schedule card (ADR-086, amendment
 * 2026-12-12): the two ends on an inline calendar, the warning of a window
 * no longer than the limit, and what students get from it all.
 *
 * Every click and every time chosen is a whole value, written AT ONCE when
 * the period it makes is writable — Automatic: both ends, the closing after
 * the opening; Live: anything but a reversed pair, the planned date alone
 * included — with the ends that changed in one patch. Not on leaving the
 * card: Safari does not focus a clicked button, and the half-typed years of
 * a `datetime-local` (#178) cannot happen with these controls. A period that
 * is not writable is never sent, and the card says what is missing or
 * reversed; a refused write puts the stored values back (#254).
 */
import { TriangleAlert, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import type { EvaluationDetail, EvaluationPatch } from "@quiz/contracts";
import {
  accommodationsOf,
  LATE_START_S,
  schedulePreview,
  type ClockChoice,
  type ScheduleAccommodation,
  type SchedulePreview,
  type ScheduleRow,
  type ScheduleWarning,
} from "@quiz/domain";

import { useClassroom } from "../course/parts";
import { intlTag, useI18n, useT, type TFunction } from "../i18n";
import {
  Alert,
  Badge,
  Button,
  cx,
  EndOfWeek,
  fieldErrorProps,
  percent,
  PeriodField,
  spanLeft,
  timeOfDay,
  toLocalInput,
  type PeriodEnd,
  type PeriodValue,
} from "../ui";
import { TIMING_FIELD_ID, type TimingField } from "./timing";
import type { ConfigWriter } from "./usePatch";

/** The time a freshly picked first day gets: the morning. */
const START_TIME = "08:00";
/** The time a freshly picked last day gets: the day's end, on the five-minute step. */
const END_TIME = "23:55";
const END_MINUTE = 55;

/** Whether this period may be written: Automatic needs a whole window, Live only refuses a reversed pair. */
export function periodWritable(p: PeriodValue, live: boolean): boolean {
  if (p.start !== null && p.end !== null) return Date.parse(p.end) > Date.parse(p.start);
  return live;
}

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
  missing,
  locked,
  note,
  children,
}: {
  detail: EvaluationDetail;
  patch: ConfigWriter<EvaluationPatch>;
  choice: ClockChoice;
  missing: ReadonlySet<TimingField>;
  locked: boolean;
  /** The launch's "missing" note of a field (#76). */
  note: (field: TimingField) => ReactNode;
  /** Under the ends: the time limit. */
  children: ReactNode;
}) {
  const t = useT();
  const { evaluation } = detail;
  const live = choice.mode === "live";
  const stored: PeriodValue = { start: evaluation.opensAt, end: evaluation.closesAt };
  const [draft, setDraft] = useState(stored);
  // A write from elsewhere, or the answer to ours, replaces what the card shows.
  useEffect(() => setDraft({ start: evaluation.opensAt, end: evaluation.closesAt }), [evaluation.opensAt, evaluation.closesAt]);

  const classroom = useClassroom(evaluation.classroomId);
  const accommodations = accommodationsOf(classroom.data?.roster ?? [], detail.audience);

  const change = (next: PeriodValue) => {
    setDraft(next);
    if (!periodWritable(next, live)) return;
    const body: EvaluationPatch = {};
    // "Changed" in the reader's minutes: a stored second never makes a write.
    if (toLocalInput(next.start) !== toLocalInput(stored.start)) body.opensAt = next.start;
    if (toLocalInput(next.end) !== toLocalInput(stored.end)) body.closesAt = next.end;
    if (Object.keys(body).length === 0) return;
    patch.mutate(body, { onError: () => setDraft(stored) });
  };

  const startLabel = t(live ? "eval.liveDate" : "eval.opensAt");
  const endLabel = t(live ? "eval.safetyDeadline" : "eval.closesAt");
  const end = (field: "opensAt" | "closesAt"): Pick<PeriodEnd, "id" | "note" | "aria-invalid" | "aria-describedby"> => ({
    id: TIMING_FIELD_ID[field],
    ...fieldErrorProps(TIMING_FIELD_ID[field], missing.has(field) ? field : null),
    note: missing.has(field) ? note(field) : null,
  });
  const examNeedsEnd = evaluation.mode === "exam" && !choice.limited;

  const unsaved =
    (toLocalInput(draft.start) !== toLocalInput(stored.start) || toLocalInput(draft.end) !== toLocalInput(stored.end)) &&
    !periodWritable(draft, live);
  const reversed = draft.start !== null && draft.end !== null && Date.parse(draft.end) <= Date.parse(draft.start);

  const preview = schedulePreview({
    clock: choice.mode,
    timing: evaluation.settings.timing,
    opensAt: draft.start === null ? null : new Date(draft.start),
    closesAt: draft.end === null ? null : new Date(draft.end),
    durationS: evaluation.durationS,
    accommodations,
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
          hint: live ? t("eval.liveDate.desc") : undefined,
        }}
        end={{
          ...end("closesAt"),
          label: endLabel,
          value: draft.end,
          emptyLabel: t(live ? "eval.safetyDeadline.none" : "ui.range.empty"),
          defaultTime: END_TIME,
          hint: live ? t(examNeedsEnd ? "eval.safetyDeadline.descExam" : "eval.safetyDeadline.desc") : undefined,
          action: locked ? null : (
            <>
              <EndOfWeek minute={END_MINUTE} onPick={(iso) => change({ ...draft, end: iso })} />
              {live && draft.end !== null ? (
                <Button variant="ghost" size="sm" onClick={() => change({ ...draft, end: null })}>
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
          {reversed ? t("eval.plan.reversed", { start: startLabel, end: endLabel }) : t("eval.plan.incomplete")}
        </p>
      ) : null}

      {"warning" in preview && preview.warning ? (
        <WindowWarning
          warning={preview.warning}
          preview={preview}
          disabled={locked}
          onMargin={(closesAt) => change({ ...draft, end: closesAt.toISOString() })}
        />
      ) : null}

      <StudentsPreview preview={preview} examNeedsEnd={examNeedsEnd} />
    </div>
  );
}

type LimitedPreview = Extract<SchedulePreview, { kind: "window" | "live" }>;

/** A window no longer than the limit (ADR-086 §3 cuts it), and the one-click margin. */
function WindowWarning({
  warning,
  preview,
  disabled,
  onMargin,
}: {
  warning: ScheduleWarning;
  preview: LimitedPreview;
  disabled: boolean;
  onMargin: (closesAt: Date) => void;
}) {
  const t = useT();
  const stampOf = useStamp();
  const opensAt = preview.kind === "window" ? preview.opensAt : preview.plannedAt!;
  const closesAt = preview.closesAt!;
  const limit = spanLeft(preview.limitS * 1000, t);
  const time = (at: Date) => stampOf(at, opensAt);
  return (
    <Alert
      tone="warning"
      icon={TriangleAlert}
      title={warning.kind === "shorter" ? t("eval.plan.warn.shorter", { limit }) : t("eval.plan.warn.equal")}
      action={
        disabled ? null : (
          <Button size="sm" variant="secondary" onClick={() => onMargin(warning.closesAt)}>
            {t("eval.plan.warn.action", { time: time(warning.closesAt) })}
          </Button>
        )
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

/** The count of the students with an accommodation, and the largest: the head of every accommodation note. */
function accommodationCount(a: ScheduleAccommodation, t: TFunction, plus: string): string {
  return a.count === 1 ? t("eval.plan.acc.one", { percent: plus }) : t("eval.plan.acc.many", { n: a.count, percent: plus });
}

/**
 * "What students get": the notes the schedule means, then, with a limit,
 * hypothetical attempts row by row — on small proportional bars while the
 * window is at most eight limits long. Read off `schedulePreview`, the
 * deadline rule itself; nothing while the window is incomplete or reversed
 * (the card already says so).
 */
export function StudentsPreview({ preview, examNeedsEnd }: { preview: SchedulePreview; examNeedsEnd: boolean }) {
  const t = useT();
  const { locale } = useI18n();
  const stampOf = useStamp();
  if (preview.kind === "incomplete" || preview.kind === "reversed") return null;

  const ref = preview.kind === "window" ? preview.opensAt : preview.kind === "live" ? preview.plannedAt : null;
  const time = (at: Date) => stampOf(at, ref);
  const plus = (p: number) => `+${percent(p / 100, locale)}`;
  const span = (s: number) => spanLeft(s * 1000, t);
  const acc = preview.accommodation;
  const accHead = acc ? accommodationCount(acc, t, plus(acc.percent)) : null;

  const notes: string[] = [];
  const safety = (closesAt: Date | null, withAcc: boolean) => {
    if (closesAt !== null) {
      notes.push(t(withAcc ? "eval.plan.live.safety.acc" : "eval.plan.live.safety", { time: time(closesAt) }));
    } else if (!examNeedsEnd) {
      notes.push(t("eval.plan.live.noSafety"));
    }
  };
  switch (preview.kind) {
    case "window":
      if (preview.lastFullStart) notes.push(t("eval.plan.window.lastFull", { time: time(preview.lastFullStart) }));
      notes.push(t("eval.plan.window.cut", { time: time(preview.closesAt) }));
      if (acc && accHead) notes.push(`${accHead} ${t("eval.plan.acc.afterCut", { time: time(acc.until!) })}`);
      break;
    case "deadline":
      notes.push(t("eval.plan.deadline.each", { time: time(preview.closesAt) }));
      if (acc && accHead) {
        notes.push(`${accHead} ${t("eval.plan.acc.window", { window: span(preview.windowS), time: time(acc.until!) })}`);
      }
      break;
    case "live":
      notes.push(t("eval.plan.live.each", { limit: span(preview.limitS) }));
      if (acc && accHead) notes.push(`${accHead} ${t("eval.plan.acc.limit", { total: span(preview.limitS + acc.bonusS) })}`);
      safety(preview.closesAt, acc !== null);
      break;
    case "manual":
      safety(preview.closesAt, false);
      // bonusSeconds is 0 without a limit: said, rather than left for the class to find out.
      if (acc && accHead && acc.bonusS === 0) notes.push(`${accHead} ${t("eval.plan.acc.none")}`);
      break;
  }

  const rows = preview.kind === "window" || preview.kind === "live" ? preview.rows : [];
  const bars = rows.length > 0 && (preview.kind === "window" || preview.kind === "live") && preview.bars;
  const closesAt = preview.closesAt;

  return (
    <section aria-labelledby="eval-plan-students" className="space-y-3 rounded-field bg-surface-2 px-4 py-3">
      <h4 id="eval-plan-students" className="text-[13px] font-semibold text-fg">
        {t("eval.plan.students")}
      </h4>
      {notes.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-[13px] text-fg">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      {rows.length > 0 ? (
        <div className="space-y-2 border-t border-line-strong pt-3">
          <ul className="space-y-2">
            {rows.map((row) => (
              <AttemptRow
                key={`${row.kind}-${row.percent}`}
                row={row}
                live={preview.kind === "live"}
                afterLastFull={preview.kind === "window" && preview.lastFullStart !== null}
                range={(r) => `${time(r.start)}–${stampOf(r.end, r.start)}`}
                plus={plus}
                span={span}
                scale={bars ? scaleOf(rows, ref!, closesAt) : null}
                closesAt={closesAt}
              />
            ))}
          </ul>
          {bars && closesAt ? (
            <p className="text-xs text-fg-muted">{t("eval.plan.bars.legend", { time: time(closesAt) })}</p>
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
  live,
  afterLastFull,
  range,
  plus,
  span,
  scale,
  closesAt,
}: {
  row: ScheduleRow;
  live: boolean;
  afterLastFull: boolean;
  range: (row: ScheduleRow) => string;
  plus: (percent: number) => string;
  span: (s: number) => string;
  scale: ((at: Date) => number) | null;
  closesAt: Date | null;
}) {
  const t = useT();
  const label =
    row.kind === "opening"
      ? t(live ? "eval.plan.row.planned" : "eval.plan.row.opening")
      : row.kind === "lastFull"
        ? t("eval.plan.row.lastFull")
        : // Two minutes after the last full start, or after the opening when there is none.
          t(afterLastFull ? "eval.plan.row.later" : "eval.plan.row.late", { n: LATE_START_S / 60 });
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
      <span className="flex min-w-0 flex-[1_1_14rem] flex-wrap items-center gap-x-2 gap-y-0.5">
        {label}
        {row.percent > 0 ? <Badge tone="zinc">{plus(row.percent)}</Badge> : null}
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
      <span className="tabular-nums text-fg-muted">{range(row)}</span>
      <span className={cx("w-20 text-right font-semibold tabular-nums", row.cut ? "text-warning" : "text-fg")}>
        {span(row.workS)}
      </span>
    </li>
  );
}
