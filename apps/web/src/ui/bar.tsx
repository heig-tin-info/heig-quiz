import type { ReactNode } from "react";

import { useT } from "../i18n";
import { cx, Tip } from "./layers";
import { Popover } from "./popover";

// Bar: one horizontal bar cut into parts, for counts that add up to a whole;
// Bars: a row of vertical bars, one count each (a distribution, a series).

/** The meaning of a part, never a raw colour (DESIGN.md, "Correction projection"). */
export type BarTone = "success" | "partial" | "danger" | "warning" | "warning-light" | "muted" | "info" | "info-light" | "fg";

export const BAR_TONES: Record<BarTone, string> = {
  success: "bg-success",
  // Partial credit is green HATCHED over the track: the same family as full
  // credit, told apart by texture as well as by tone.
  partial: "bg-[repeating-linear-gradient(135deg,var(--success)_0_5px,transparent_5px_9px)]",
  danger: "bg-danger",
  warning: "bg-warning",
  muted: "bg-fg-faint/50",
  // A share with no verdict: the choices picked on a question of the pool (ADR-043).
  info: "bg-info",
  // A survey scale's results (ADR-153 §16, `mockups/survey-scale.html`): a
  // diverging pair, amber below the middle and blue above, never red against
  // green (nobody is marked wrong); the lighter step of each is the point
  // next to the middle, which itself is `muted`. A plain distribution's
  // points take `info-light`, its ideal middle `info`.
  "warning-light": "bg-[color-mix(in_srgb,var(--warning)_38%,var(--surface))]",
  "info-light": "bg-[color-mix(in_srgb,var(--info)_38%,var(--surface))]",
  // Ink: a measure with no verdict, such as the time a project has used (the Activities summary).
  fg: "bg-fg",
};

/** "wrong: 4 · no answer: 1": the non-empty labelled parts, spelled out. */
function partsLabel(t: ReturnType<typeof useT>, parts: readonly BarPart[]): string {
  return parts
    .filter((p) => p.value > 0 && p.label)
    .map((p) => t("bar.part", { word: p.label!, n: p.value }))
    .join(" · ");
}

export interface BarPart {
  tone: BarTone;
  value: number;
  /** What the part counts ("wrong"). A bar whose parts all say it speaks. */
  label?: string;
}

/**
 * A thin segmented bar: each part takes its share of `total` (the sum of the
 * parts by default; what is left of a larger total stays the empty track).
 * The parts are parted by 2 px gaps, so a colour is never the only thing that
 * tells two of them apart.
 *
 * The figures are never printed beside it — the bar is the one reading — but
 * they are one hover or one Tab away: when every part has a `label`, the bar
 * spells its non-empty parts out ("wrong: 4 · no answer: 1"), as the bubble
 * AND as its accessible name. Without labels it is decoration, hidden from
 * assistive technology, and says nothing more than the text next to it.
 *
 * The height is the caller's (`className`, e.g. `h-2`). An empty part draws
 * nothing, not even its gap.
 */
export function SegmentedBar({
  parts,
  total,
  className = "h-2",
}: {
  parts: readonly BarPart[];
  total?: number;
  className?: string;
}) {
  const t = useT();
  const label = parts.every((p) => p.label) ? partsLabel(t, parts) : "";
  const sum = parts.reduce((s, p) => s + p.value, 0);
  const rest = Math.max(0, (total ?? sum) - sum);
  const bar = (
    <span
      {...(label ? { role: "img", tabIndex: 0, "aria-label": label } : { "aria-hidden": true })}
      className={cx("flex w-full gap-0.5 overflow-hidden rounded-full bg-surface-3", className)}
    >
      {parts.map((part, index) =>
        part.value > 0 ? (
          <span
            key={index}
            className={cx("min-w-0 basis-0", BAR_TONES[part.tone])}
            style={{ flexGrow: part.value }}
          />
        ) : null,
      )}
      {rest > 0 ? <span className="min-w-0 basis-0" style={{ flexGrow: rest }} /> : null}
    </span>
  );
  return label ? (
    <Tip label={label} className="flex w-full">
      {bar}
    </Tip>
  ) : (
    bar
  );
}

/** A bar that is a button (`onSelect` of `Bars` and `StackedBars`). */
const BAR_BUTTON =
  "rounded-t-[4px] transition-opacity duration-150 enabled:hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export interface BarDatum {
  key: string;
  value: number;
  /** The row of the hidden table: what the bar stands for ("3.5–4.0", "Sep 21"). */
  label: string;
  /** Under the bar; empty for none, when the axis would not fit every label. */
  tick?: string;
  /** The bar's own tooltip, on hover. */
  title?: string;
  /** A semantic fill instead of the neutral ink (a grade range's band). */
  tone?: BarTone | undefined;
  /**
   * What the bar counts, in full: a card (`Popover`, on hover or focus) for
   * a staff chart that names who is under it. Without `onSelect` only; a
   * bar with a value only, an empty one stays inert.
   */
  detail?: ReactNode;
}

/**
 * Above this, the bar's card opens upward (`Popover`'s `height`): its
 * padding, a header and nine rows and a half, the most the grading tab's
 * card shows (16.5 rem, `BinCard`) before its list scrolls.
 */
const DETAIL_HEIGHT = 360;

/**
 * Under a chart of `Bars` or `StackedBars`: the ticks of its axis, and the
 * same figures as a real table, visually hidden — a screen reader gets the
 * data, not a shape. A row is its key, its label and its figures.
 */
function ChartAxis({
  ticks,
  caption,
  headers,
  rows,
}: {
  ticks: readonly (readonly [key: string, tick: string])[];
  caption: string;
  headers: readonly string[];
  rows: readonly (readonly [key: string, label: string, values: readonly number[]])[];
}) {
  return (
    <>
      <div className="mt-1.5 flex gap-0.5 border-t border-line pt-1.5 sm:gap-1" aria-hidden>
        {ticks.map(([key, tick]) => (
          <span
            key={key}
            className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center text-[10px] tabular-nums text-fg-faint"
          >
            {tick}
          </span>
        ))}
      </div>
      <ChartTable caption={caption} headers={headers} rows={rows} />
    </>
  );
}

/**
 * The figures of a chart as a real table, visually hidden: a screen reader
 * gets the data, not a shape. Every chart of the app publishes its figures
 * through it (`Bars`, `StackedBars`, `SpreadChart`, `Scatter`). A row is its
 * key, its header and its cells.
 */
export function ChartTable({
  caption,
  headers,
  rows,
}: {
  caption: string;
  headers: readonly string[];
  rows: readonly (readonly [key: string, label: string, values: readonly ReactNode[]])[];
}) {
  return (
    // `sr-only` and nothing else: a width utility beside it wins by
    // stylesheet order and turns the hidden table into 1440 px of
    // absolutely positioned overflow.
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          {headers.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([key, label, values]) => (
          <tr key={key}>
            <th scope="row">{label}</th>
            {values.map((v, i) => (
              <td key={i}>{v}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Vertical bars on one axis, one count each: plain `<div>`s on the tokens
 * rather than a chart library — a bar whose height is a percentage survives
 * every width the page has. Neutral ink, not the accent: a chart is a
 * reading, not the thing to press; a bar that is a verdict (a grade range
 * failing, borderline or passing) may take a semantic `tone`. An empty bar
 * keeps a 2 px stub so the axis reads, a non-empty one at least 6 px so it
 * is never mistaken for one.
 *
 * The bars are `aria-hidden`, and the same numbers are published as a real
 * table, visually hidden: a screen reader gets the data, not a shape.
 *
 * `onSelect` turns each non-empty bar into a button named by its label and
 * count, as `StackedBars` does. `selected` marks one bar pressed and ringed
 * (a shape, never a colour alone, N-A11Y-03) and fades the others; pressed,
 * it stays a button even when empty, so a choice can always be undone.
 *
 * A bar's `detail` (without `onSelect`) hangs a card on it instead: each
 * non-empty bar that has one becomes a button named by its label and count,
 * opening the card on hover, focus or a tap. The other bars stay hidden.
 */
export function Bars({
  bars,
  caption,
  labelHeader,
  valueHeader,
  showValues = false,
  onSelect,
  selected = null,
  className = "h-32",
}: {
  bars: readonly BarDatum[];
  /** The hidden table's caption: what the chart is. */
  caption: string;
  labelHeader: string;
  valueHeader: string;
  /** The count above each bar: for a few bars, where every figure matters. */
  showValues?: boolean;
  onSelect?: ((key: string) => void) | undefined;
  /** The key of the chosen bar, with `onSelect`. */
  selected?: string | null | undefined;
  /** The height of the plot. */
  className?: string;
}) {
  const t = useT();
  const top = Math.max(1, ...bars.map((b) => b.value));
  const column = "flex h-full min-w-0 flex-1 flex-col justify-end gap-1";
  const hasDetail = (b: BarDatum) => !onSelect && b.detail != null && b.value > 0;
  // A bar with a card is a control: the row is no longer decoration, its plain bars are.
  const interactive = Boolean(onSelect) || bars.some(hasDetail);
  return (
    <div>
      <div className={cx("flex items-end gap-0.5 sm:gap-1", className)} aria-hidden={interactive ? undefined : true}>
        {bars.map((b, index) => {
          const shape = (
            <>
              {showValues ? (
                <span className="text-center text-[11px] tabular-nums text-fg-faint">{b.value || ""}</span>
              ) : null}
              <span
                className={cx("w-full rounded-t-[4px]", b.value === 0 ? "bg-surface-3" : b.tone ? BAR_TONES[b.tone] : "bg-fg-muted")}
                style={{ height: `${Math.max(b.value === 0 ? 2 : 6, (b.value / top) * 100)}%` }}
              />
            </>
          );
          if (hasDetail(b)) {
            const name = t("bar.part", { word: b.label, n: b.value });
            return (
              <Popover
                key={b.key}
                open="hover"
                label={name}
                // Toward the middle of the chart, so the card never leaves it on the far side.
                align={index < bars.length / 2 ? "start" : "end"}
                height={DETAIL_HEIGHT}
                anchorClassName="flex h-full min-w-0 flex-1"
                trigger={
                  <button
                    type="button"
                    aria-label={name}
                    className={cx(column, BAR_BUTTON, "aria-expanded:opacity-80")}
                  >
                    {shape}
                  </button>
                }
              >
                {b.detail}
              </Popover>
            );
          }
          if (!onSelect) {
            return (
              <div key={b.key} title={b.title} className={column} aria-hidden={interactive ? true : undefined}>
                {shape}
              </div>
            );
          }
          const pressed = selected === b.key;
          return (
            <button
              key={b.key}
              type="button"
              title={b.title}
              aria-label={t("bar.part", { word: b.label, n: b.value })}
              aria-pressed={pressed}
              disabled={b.value === 0 && !pressed}
              onClick={() => onSelect(b.key)}
              className={cx(
                column,
                BAR_BUTTON,
                pressed && "ring-2 ring-fg ring-offset-2 ring-offset-surface",
                selected !== null && !pressed && "opacity-40",
              )}
            >
              {shape}
            </button>
          );
        })}
      </div>
      <ChartAxis
        ticks={bars.map((b) => [b.key, b.tick ?? ""])}
        caption={caption}
        headers={[labelHeader, valueHeader]}
        rows={bars.map((b) => [b.key, b.label, [b.value]])}
      />
    </div>
  );
}

export interface StackedBarDatum {
  key: string;
  /** The row of the hidden table, and the bar's accessible name ("Question 3"). */
  label: string;
  /** Under the bar. */
  tick: string;
  /** Bottom to top; each `label` is a column of the hidden table. */
  parts: readonly BarPart[];
}

/**
 * `Bars` whose every bar is cut into parts, each the share of its bar's own
 * total: a row of 100 % columns, for counts over the same papers (how the
 * class fared on each question). The tones are `SegmentedBar`'s, so a
 * question's column reads as its bar in the correction. A part spells its
 * count on hover, and `onSelect` turns each bar into a button.
 *
 * As `Bars`, the shape is decoration and the figures a hidden table.
 */
export function StackedBars({
  bars,
  caption,
  labelHeader,
  onSelect,
  className = "h-32",
}: {
  bars: readonly StackedBarDatum[];
  caption: string;
  labelHeader: string;
  onSelect?: (key: string) => void;
  className?: string;
}) {
  const t = useT();
  return (
    <div>
      <div className={cx("flex items-stretch gap-0.5 sm:gap-1", className)}>
        {bars.map((b) => {
          const sum = b.parts.reduce((s, p) => s + p.value, 0);
          const tip = partsLabel(t, b.parts);
          const stack = (
            <span className="flex h-full w-full flex-col-reverse gap-0.5 overflow-hidden rounded-t-[4px] bg-surface-3">
              {b.parts.map((part, index) =>
                part.value > 0 ? (
                  <span
                    key={index}
                    className={cx("min-h-0 basis-0", BAR_TONES[part.tone])}
                    style={{ flexGrow: part.value }}
                  />
                ) : null,
              )}
              {sum === 0 ? <span className="flex-1" /> : null}
            </span>
          );
          return (
            <Tip key={b.key} label={tip ? `${b.label} — ${tip}` : b.label} className="flex min-w-0 flex-1">
              {onSelect ? (
                <button
                  type="button"
                  aria-label={b.label}
                  onClick={() => onSelect(b.key)}
                  className={cx("flex w-full", BAR_BUTTON)}
                >
                  {stack}
                </button>
              ) : (
                <span aria-hidden className="flex w-full">
                  {stack}
                </span>
              )}
            </Tip>
          );
        })}
      </div>
      <ChartAxis
        ticks={bars.map((b) => [b.key, b.tick])}
        caption={caption}
        headers={[labelHeader, ...(bars[0]?.parts.map((p) => p.label ?? "") ?? [])]}
        rows={bars.map((b) => [b.key, b.label, b.parts.map((p) => p.value)])}
      />
    </div>
  );
}

/**
 * What each mark of a chart stands for, under it: a swatch and a word per
 * entry, 12 px muted, wrapping. Hidden from assistive technology: the
 * chart's hidden table (`ChartTable`) carries what it says.
 */
export function ChartLegend({ items }: { items: readonly { label: string; swatch: ReactNode }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted" aria-hidden>
      {items.map((item, index) => (
        // By position: two entries may share a word (two components of the same name).
        <li key={index} className="inline-flex items-center gap-1.5">
          <span className="inline-flex size-3 items-center justify-center">{item.swatch}</span>
          {item.label}
        </li>
      ))}
    </ul>
  );
}

/** What each tone of a bar chart stands for, under it: its fill as the swatch. */
export function BarLegend({ parts }: { parts: readonly { tone: BarTone; label: string }[] }) {
  return <ChartLegend items={parts.map((p) => ({ label: p.label, swatch: <span className={cx("size-2.5 rounded-[3px]", BAR_TONES[p.tone])} /> }))} />;
}
