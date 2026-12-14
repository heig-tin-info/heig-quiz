/**
 * A run of scales sharing their scale, answered as one grid (ADR-153 §3,
 * amended 2026-12-14; DESIGN.md, "The survey, the student's side"). Which
 * items form a grid is `answerBlocks`'; this draws one.
 *
 * The five labels head the columns once; each statement is a row: its
 * number, its prompt, five points, "Not applicable" when the scale offers
 * it, and a clear while it is answered. A row is its own radio group named
 * by its prompt, each radio named by its column alone: one Tab stop per
 * row, the arrows within it. A missing row is marked on its own, never the
 * card, and carries the item's DOM id, so the page puts the reader there.
 *
 * The grid needs room: below `GRID_MIN_PX` of width it is not drawn, and
 * each item is the card of its own réglette (`AnswerItem`), exactly as when
 * it stands alone. The width is the element's, measured, never the
 * viewport's.
 */
import { Eraser } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";

import type { SurveyAnswerSet } from "@quiz/contracts";
import type { SurveyItemAnswer } from "@quiz/domain";

import { useT } from "../i18n";
import { Badge, Checkbox, cx, FieldError, fieldErrorProps, IconButton } from "../ui";
import { AnswerItem, FOCUS_RING, PointMark } from "./AnswerItems";
import { clearedAnswer, itemDomId, pickPoint, setNotApplicable, type ScaleItem } from "./answering";
import { scaleLabels } from "./model";
import { Face } from "./ScalePicture";

/**
 * The narrowest card that holds the grid: a 200 px prompt, five 92 px
 * columns, the 92 px "Not applicable" column, the 36 px clear and the
 * card's padding (52 rem).
 */
export const GRID_MIN_PX = 832;

/** The columns of the header and of every row: the prompt, the five points, "Not applicable", the clear. */
const COLUMNS = {
  plain: "grid-cols-[minmax(0,1fr)_460px_36px]",
  withNa: "grid-cols-[minmax(0,1fr)_460px_92px_36px]",
} as const;

/** "Not applicable"'s column, set apart from the five points by a dashed rule. */
const NA_COLUMN = "border-l border-dashed border-line-strong";

/** Whether the element is at least `px` wide, followed as it resizes. */
function useWiderThan<E extends HTMLElement>(px: number) {
  const ref = useRef<E>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= px);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [px]);
  return [ref, wide] as const;
}

export function ScaleGrid({
  items,
  numbers,
  answers,
  onChange,
  disabled,
  missing,
}: {
  /** Two or more scales on the same scale, as `answerBlocks` grouped them. */
  items: readonly ScaleItem[];
  /** Each question's number among those that ask something. */
  numbers: ReadonlyMap<string, number>;
  answers: SurveyAnswerSet;
  onChange: (itemId: string, next: SurveyItemAnswer) => void;
  disabled: boolean;
  /** The required items a send found missing. */
  missing: readonly string[];
}) {
  const [box, wide] = useWiderThan<HTMLDivElement>(GRID_MIN_PX);
  return (
    <div ref={box}>
      {wide ? (
        <Grid items={items} numbers={numbers} answers={answers} onChange={onChange} disabled={disabled} missing={missing} />
      ) : (
        <div className="space-y-4">
          {items.map((item) => (
            <AnswerItem
              key={item.id}
              item={item}
              number={numbers.get(item.id) ?? 0}
              answer={answers[item.id]}
              onChange={(next) => onChange(item.id, next)}
              disabled={disabled}
              missing={missing.includes(item.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Grid({
  items,
  numbers,
  answers,
  onChange,
  disabled,
  missing,
}: {
  items: readonly ScaleItem[];
  numbers: ReadonlyMap<string, number>;
  answers: SurveyAnswerSet;
  onChange: (itemId: string, next: SurveyItemAnswer) => void;
  disabled: boolean;
  missing: readonly string[];
}) {
  const t = useT();
  const id = useId();
  const first = items[0]!;
  const faces = first.preset === "faces";
  const notApplicable = first.notApplicable;
  const labels = scaleLabels(first, t).map((label, i) => label || t("survey.scale.point", { n: i + 1 }));
  const columns = notApplicable ? COLUMNS.withNa : COLUMNS.plain;
  const head = (i: number) => `${id}-h${i}`;
  const naHead = `${id}-na`;
  return (
    <article className="rounded-card border border-line bg-surface px-4 pb-2 sm:px-5">
      {/* The column heads, once: read through each radio's name, not as loose text. */}
      <div aria-hidden className={cx("sticky top-0 z-[1] grid items-end border-b border-line bg-surface pt-4 pb-2", columns)}>
        <span />
        {/* Words sit on the rule; faces line up at the top, their words under them. */}
        <span className={cx("grid grid-cols-5", faces ? "items-start" : "items-end")}>
          {labels.map((label, i) => (
            <span key={i} id={head(i)} className="flex flex-col items-center gap-1 px-1 text-center text-xs leading-snug text-balance break-words text-fg-muted">
              {faces ? <Face point={i} className="size-6" /> : null}
              {label}
            </span>
          ))}
        </span>
        {notApplicable ? (
          <span id={naHead} className={cx(NA_COLUMN, "self-stretch px-1 text-center text-xs leading-snug text-balance text-fg-muted flex items-end justify-center")}>
            {t("survey.scale.notApplicable")}
          </span>
        ) : null}
        <span />
      </div>
      {items.map((item, row) => (
        <GridRow
          key={item.id}
          item={item}
          number={numbers.get(item.id) ?? 0}
          answer={answers[item.id] ?? {}}
          onChange={(next) => onChange(item.id, next)}
          disabled={disabled}
          missing={missing.includes(item.id)}
          columns={columns}
          head={head}
          naHead={naHead}
          first={row === 0}
        />
      ))}
    </article>
  );
}

function GridRow({
  item,
  number,
  answer,
  onChange,
  disabled,
  missing,
  columns,
  head,
  naHead,
  first,
}: {
  item: ScaleItem;
  number: number;
  answer: SurveyItemAnswer;
  onChange: (next: SurveyItemAnswer) => void;
  disabled: boolean;
  missing: boolean;
  columns: string;
  head: (i: number) => string;
  naHead: string;
  first: boolean;
}) {
  const t = useT();
  const name = useId();
  const promptId = useId();
  const requiredId = useId();
  const errorId = useId();
  const row = useRef<HTMLDivElement>(null);
  const error = missing ? t("survey.answer.needed") : null;
  const cleared = clearedAnswer(item, answer);
  const required = item.required && answer.notApplicable !== true;
  const described = [item.required ? requiredId : null, error ? `${errorId}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div
      ref={row}
      id={itemDomId(item.id)}
      className={cx(
        "relative grid items-center py-1",
        columns,
        !first && "border-t border-line",
        // A missing row is marked by its own red rule, never the whole card.
        missing && "before:absolute before:inset-y-1 before:-left-3 before:w-0.5 before:rounded-full before:bg-danger sm:before:-left-3.5",
      )}
    >
      <div className="flex min-w-0 gap-2.5 py-2 pr-4">
        <span className="pt-px text-xs font-semibold tabular-nums text-fg-faint">{number}</span>
        <div className="min-w-0 space-y-1">
          <p id={promptId} className="text-sm leading-snug font-medium text-fg">
            {item.prompt}
          </p>
          {item.required ? (
            <span id={requiredId} className="block">
              <Badge tone="zinc">{t("survey.item.required")}</Badge>
            </span>
          ) : null}
          <FieldError id={errorId}>{error}</FieldError>
        </div>
      </div>
      <div role="radiogroup" aria-labelledby={promptId} aria-describedby={described} aria-required={required || undefined} className="grid grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <label
            key={i}
            className={cx(
              "group/point grid h-12 place-items-center rounded-field transition-colors",
              FOCUS_RING,
              disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-surface-2",
            )}
          >
            <input
              type="radio"
              name={name}
              checked={answer.point === i + 1}
              required={required}
              disabled={disabled}
              onChange={() => onChange(pickPoint(answer, i + 1))}
              aria-labelledby={head(i)}
              className="sr-only"
              {...fieldErrorProps(errorId, error)}
            />
            <PointMark faces={false} index={i} />
          </label>
        ))}
      </div>
      {item.notApplicable ? (
        <div className={cx(NA_COLUMN, "flex min-h-12 items-center justify-center self-stretch")}>
          <Checkbox
            label={null}
            aria-labelledby={`${naHead} ${promptId}`}
            checked={answer.notApplicable === true}
            disabled={disabled}
            onChange={(e) => onChange(setNotApplicable(answer, e.target.checked))}
          />
        </div>
      ) : null}
      {/* Reserved even when empty, so the row never reflows. */}
      <div className="flex justify-center">
        {cleared ? (
          <IconButton
            size="sm"
            label={t("survey.answer.clearRow", { n: number })}
            disabled={disabled}
            onClick={() => {
              onChange(cleared);
              row.current?.querySelector<HTMLInputElement>("input[type=radio]")?.focus();
            }}
          >
            <Eraser />
          </IconButton>
        ) : null}
      </div>
    </div>
  );
}
