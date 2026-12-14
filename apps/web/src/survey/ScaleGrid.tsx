/**
 * A run of scales sharing their scale, answered as one grid (ADR-153 §3,
 * amended 2026-12-14; DESIGN.md, "The survey, the student's side"). Which
 * items form a grid is `answerBlocks`'; this draws one.
 *
 * The five labels head the columns once; each statement is a row: its
 * number, its prompt, five points, "Not applicable" when the scale offers
 * it, and a clear while it is answered. A row is its own radio group named
 * by its prompt, each radio named by its column alone: one Tab stop per
 * row, the arrows within it. A missing row is marked on its own, by the
 * item's rule (`MISSING_RULE`), never the card, and carries the item's DOM
 * id, so the page puts the reader there.
 *
 * The grid is a block of its section's card (`SurveyAnswerFace`), with no
 * card of its own: its head and rows span the card, inset as an item is.
 * It needs room: below `GRID_MIN_PX` of its own width it is not drawn, and
 * its items are drawn as they stand alone (`children`, each its réglette),
 * ordinary items of the same card. A swap between the two keeps the focus
 * on the same item's same control.
 */
import { Eraser } from "lucide-react";
import { useId, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";

import type { SurveyAnswerSet } from "@quiz/contracts";
import type { SurveyItemAnswer } from "@quiz/domain";

import { useT } from "../i18n";
import { Badge, Checkbox, cx, errorDomId, FieldError, IconButton, useElementWidth } from "../ui";
import { FOCUS_RING, MISSING_RULE, PointMark } from "./AnswerItems";
import { clearedAnswer, itemDomId, pickPoint, scaleRequired, setNotApplicable, type ScaleItem } from "./answering";
import { pointLabels } from "./model";
import { Face } from "./ScalePicture";

/** The columns, in px: the prompt's least, each of the five points, "Not applicable", the clear; an item's side padding (`sm:px-6`). */
const PROMPT_MIN_PX = 200;
const POINT_PX = 92;
const NA_PX = 92;
const CLEAR_PX = 36;
const INSET_PX = 24;

/** The narrowest box that holds the grid: every column, and the inset on both sides. */
export const GRID_MIN_PX = PROMPT_MIN_PX + 5 * POINT_PX + NA_PX + CLEAR_PX + 2 * INSET_PX;

/** The template of the head and of every row. */
const columnsOf = (notApplicable: boolean) =>
  `minmax(${PROMPT_MIN_PX}px, 1fr) ${5 * POINT_PX}px ${notApplicable ? `${NA_PX}px ` : ""}${CLEAR_PX}px`;

/** "Not applicable"'s column, set apart from the five points by a dashed rule. */
const NA_COLUMN = "self-stretch border-l border-dashed border-line-strong";

/**
 * A row's controls scroll clear of the sticky head and of what sits above
 * it (8 rem: more than a head of four lines of words, or of a face over
 * three), so a row reached by Shift+Tab is never hidden under it (WCAG 2.4.11).
 */
const CLEAR_OF_HEAD = "[&_button]:scroll-mt-[calc(var(--sticky-top)+8rem)] [&_input]:scroll-mt-[calc(var(--sticky-top)+8rem)]";

type GridProps = {
  /** Two or more scales on the same scale, as `answerBlocks` grouped them. */
  items: readonly ScaleItem[];
  /** Each question's number among those that ask something. */
  numbers: ReadonlyMap<string, number>;
  answers: SurveyAnswerSet;
  onChange: (itemId: string, next: SurveyItemAnswer) => void;
  disabled: boolean;
  /** The required items a send found missing. */
  missing: readonly string[];
};

/** A focused control, by its item, its kind and its rank there: what a swap of layout gives the focus back to. */
type FocusMark = { holder: string; type: string; index: number };

/** Where the focus is inside `box`, if it is: a clear button counts as its row's first point. */
function focusMark(box: HTMLElement | null): FocusMark | null {
  const focused = document.activeElement;
  if (!box || !(focused instanceof HTMLElement) || !box.contains(focused)) return null;
  const holder = focused.closest<HTMLElement>(`[id^="${itemDomId("")}"]`);
  if (!holder) return null;
  const type = focused instanceof HTMLInputElement ? focused.type : "radio";
  return { holder: holder.id, type, index: Math.max(0, [...holder.querySelectorAll(`input[type="${type}"]`)].indexOf(focused)) };
}

export function ScaleGrid({ children, ...grid }: GridProps & { /** The items as they stand alone: drawn where the grid does not fit. */ children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const wide = useElementWidth(box) >= GRID_MIN_PX;
  // The render that swaps the layout still sees the old one in the DOM: it
  // notes the focused control, and the swap gives the same item's same
  // control the focus back (its old one is gone with the layout). Reading
  // the DOM and writing refs during render is deliberate: an effect would run
  // after the commit has already removed the focused control.
  const drawn = useRef(wide);
  const focus = useRef<FocusMark | null>(null);
  if (drawn.current !== wide) {
    drawn.current = wide;
    focus.current = focusMark(box.current);
  }
  useLayoutEffect(() => {
    const mark = focus.current;
    focus.current = null;
    if (!mark) return;
    document.getElementById(mark.holder)?.querySelectorAll<HTMLInputElement>(`input[type="${mark.type}"]`)[mark.index]?.focus();
  }, [wide]);

  return <div ref={box}>{wide ? <Grid {...grid} /> : <div className="divide-y divide-line">{children}</div>}</div>;
}

function Grid({ items, numbers, answers, onChange, disabled, missing }: GridProps) {
  const t = useT();
  const id = useId();
  const first = items[0]!;
  const faces = first.preset === "faces";
  const notApplicable = first.notApplicable;
  // The head and every row: the same columns, inset as an item is.
  const columns = { gridTemplateColumns: columnsOf(notApplicable), paddingInline: INSET_PX };
  const head = (i: number) => `${id}-h${i}`;
  const naHead = `${id}-na`;
  return (
    <div className="pb-2">
      {/* The column heads, once: read through each radio's name, not as loose text. */}
      <div aria-hidden style={columns} className="sticky top-(--sticky-top) z-[1] grid items-end border-b border-line bg-surface pt-4 pb-2">
        <span />
        {/* Words sit on the rule; faces line up at the top, their words under them. */}
        <span className={cx("grid grid-cols-5", faces ? "items-start" : "items-end")}>
          {pointLabels(first, t).map((label, i) => (
            <span key={i} id={head(i)} className="flex flex-col items-center gap-1 px-1 text-center text-xs leading-snug text-balance break-words text-fg-muted">
              {faces ? <Face point={i} className="size-6" /> : null}
              {label}
            </span>
          ))}
        </span>
        {notApplicable ? (
          <span
            id={naHead}
            // Under faces, its word on the line of theirs: below the 24 px pictogram and its 4 px gap.
            className={cx(NA_COLUMN, "flex justify-center px-1 text-center text-xs leading-snug text-balance text-fg-muted", faces ? "items-start pt-7" : "items-end")}
          >
            {t("survey.scale.notApplicable")}
          </span>
        ) : null}
        <span />
      </div>
      <div className="divide-y divide-line">
        {items.map((item) => (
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
          />
        ))}
      </div>
    </div>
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
}: {
  item: ScaleItem;
  number: number;
  answer: SurveyItemAnswer;
  onChange: (next: SurveyItemAnswer) => void;
  disabled: boolean;
  missing: boolean;
  columns: CSSProperties;
  head: (i: number) => string;
  naHead: string;
}) {
  const t = useT();
  const name = useId();
  const promptId = useId();
  const requiredId = useId();
  const errorId = useId();
  const row = useRef<HTMLDivElement>(null);
  const error = missing ? t("survey.answer.needed") : null;
  const cleared = clearedAnswer(item, answer);
  const required = scaleRequired(item, answer);
  // Required and the error are said once, by the group (which alone is invalid), never again by each radio.
  const described = [item.required ? requiredId : null, error ? errorDomId(errorId) : null].filter(Boolean).join(" ") || undefined;
  return (
    <div
      ref={row}
      id={itemDomId(item.id)}
      style={columns}
      className={cx(
        "relative grid items-center py-1",
        CLEAR_OF_HEAD,
        missing && MISSING_RULE,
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
      <div
        role="radiogroup"
        aria-labelledby={promptId}
        aria-describedby={described}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        className="grid grid-cols-5"
      >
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
            />
            <PointMark faces={false} index={i} />
          </label>
        ))}
      </div>
      {item.notApplicable ? (
        <div className={cx(NA_COLUMN, "flex min-h-12 items-center justify-center")}>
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
