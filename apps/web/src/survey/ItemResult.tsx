import { Eye, EyeOff } from "lucide-react";

import type { SurveyTally } from "@quiz/contracts";
import { wholePercents } from "@quiz/domain";

import { useI18n, useT } from "../i18n";
import { Badge, BAR_TONES, Bars, cx, percent, SegmentedBar, ToggleChip, type BarTone } from "../ui";
import { scaleLabels } from "./model";
import { answerWords, divergingSpan, scaleThirds, textsHeading, type ItemResults, type SurveyAnswerable } from "./results";

/*
 * One item's results (ADR-153 §16, `mockups/survey-scale.html`), drawn the
 * same on the staff's page and on the wall: a `diverging` scale as a
 * diverging bar about its middle, a `centered` one as a plain
 * distribution, a choice as a bar per option over its respondents, then
 * the item's free texts as the server lists them. Every figure is the
 * server's; an item under its minimum says its count and nothing else.
 */

/** The two densities: the page, read at arm's length, and the wall, read from the back of a room (DESIGN.md, "Projection"). */
export type Density = "page" | "wall";

const SCALE = {
  page: {
    label: "text-sm",
    figure: "text-sm",
    note: "text-xs",
    text: "text-sm",
    heading: "text-xs",
    bar: "h-7",
    choiceBar: "h-2",
    columns: "h-32",
  },
  wall: {
    label: "text-[clamp(16px,1.6vw,26px)]",
    figure: "text-[clamp(16px,1.6vw,26px)]",
    note: "text-[clamp(13px,1.1vw,18px)]",
    text: "text-[clamp(17px,1.6vw,26px)]",
    heading: "text-[clamp(12px,1vw,16px)]",
    bar: "h-[clamp(28px,3.4vw,52px)]",
    choiceBar: "h-[clamp(8px,0.9vw,14px)]",
    columns: "h-[clamp(120px,24vh,280px)]",
  },
} as const satisfies Record<Density, Record<string, string>>;

/** A diverging scale's five tones, low to high: amber, the middle neutral, blue. */
const DIVERGING: readonly BarTone[] = ["warning", "warning-light", "muted", "info-light", "info"];
/** A plain distribution's: the ideal middle in full blue, the rest lighter. */
const CENTERED: readonly BarTone[] = ["info-light", "info-light", "info", "info-light", "info-light"];

type ScaleTally = Extract<SurveyTally, { type: "scale" }>;
type ChoiceTally = Extract<SurveyTally, { type: "choice" }>;

/** The count and the share of one point or option, tabular. */
function Figure({ count, share, density }: { count: number; share: string; density: Density }) {
  return (
    <span className={cx("shrink-0 whitespace-nowrap tabular-nums", SCALE[density].figure)}>
      <span className="font-semibold text-fg">{count}</span> <span className="text-fg-muted">{share}</span>
    </span>
  );
}

/**
 * A scale's tally: its five points over the points expressed (§5), as a
 * diverging bar about the axis of its middle, or, read `centered`, as five
 * columns whose middle is the ideal; each point with its count and its
 * share in whole percent, the three ends summed under the drawing; "Not applicable" and the responses that left it
 * unanswered apart, never in a share.
 */
function ScaleResult({
  item,
  tally,
  answered,
  responses,
  density,
}: {
  item: Extract<SurveyAnswerable, { type: "scale" }>;
  tally: ScaleTally;
  answered: number;
  responses: number;
  density: Density;
}) {
  const t = useT();
  const s = SCALE[density];
  const labels = scaleLabels(item, t);
  const counts = tally.points.map((p) => p.count);
  const expressed = counts.reduce((a, b) => a + b, 0);
  // The server's shares, rounded to whole percents that add up to 100: the legend and the bar read one source.
  const whole = wholePercents(tally.points.map((p) => p.share));
  const thirds = scaleThirds(whole);
  const centered = tally.reading === "centered";
  const tones = centered ? CENTERED : DIVERGING;
  const words = centered
    ? [t("survey.results.below"), t("survey.scale.reading.centered"), t("survey.results.above")]
    : [t("survey.results.low"), t("survey.results.middle"), t("survey.results.high")];
  const span = divergingSpan(tally.points.map((p) => p.share));
  const parts = counts.map((count, i) => ({ tone: tones[i]!, value: count, label: labels[i]! }));
  const { locale } = useI18n();
  const pc = (n: number) => percent(n / 100, locale);
  return (
    <div className="grid gap-x-6 gap-y-4 @2xl:grid-cols-[minmax(0,1fr)_13rem]">
      <div className="min-w-0 space-y-3">
        {centered ? (
          <Bars
            bars={labels.map((label, i) => ({ key: String(i + 1), value: counts[i]!, label, tick: String(i + 1), tone: tones[i] }))}
            caption={item.prompt}
            labelHeader={t("survey.results.point")}
            valueHeader={t("survey.col.answers")}
            showValues
            className={s.columns}
          />
        ) : (
          <div className={cx("relative", s.bar)}>
            <span aria-hidden className="absolute inset-y-[-6px] left-1/2 -ml-px w-0.5 rounded-full bg-fg" />
            <div className="absolute inset-y-0 flex" style={{ left: `${span.start}%`, width: `${span.width}%` }}>
              <SegmentedBar parts={parts} className="h-full !rounded-[4px]" />
            </div>
          </div>
        )}
        <p className={cx("grid grid-cols-3 gap-2 tabular-nums text-fg-muted", s.note)}>
          {words.map((word, i) => (
            <span key={i} className={cx(i === 1 && "text-center", i === 2 && "text-right")}>
              {word} <b className="font-semibold text-fg">{pc(thirds[i]!)}</b>
            </span>
          ))}
        </p>
        <table aria-label={item.prompt} className={cx("w-full border-collapse", s.label)}>
          <tbody>
            {labels.map((label, i) => (
              <tr key={i} className="border-t border-line">
                <th scope="row" className="py-1.5 pr-3 text-left font-normal text-fg-muted">
                  <span className="inline-flex items-center gap-2">
                    <span aria-hidden className={cx("size-2.5 shrink-0 rounded-[3px]", BAR_TONES[tones[i]!])} />
                    {label}
                  </span>
                </th>
                <td className="w-[3.5em] py-1.5 text-right font-semibold tabular-nums text-fg">{counts[i]}</td>
                <td className="w-[4.5em] py-1.5 text-right tabular-nums text-fg-muted">{pc(whole[i]!)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className={cx("h-fit space-y-1.5 rounded-field border border-dashed border-line-strong p-3", s.note)}>
        {item.notApplicable ? (
          <div className="flex justify-between gap-2 text-fg-muted">
            <dt>{t("survey.scale.notApplicable")}</dt>
            <dd className="font-semibold tabular-nums text-fg">{tally.notApplicable}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-2 text-fg-muted">
          <dt>{t("survey.results.noAnswer")}</dt>
          <dd className="font-semibold tabular-nums text-fg">{responses - answered}</dd>
        </div>
        <p className="text-fg-faint">{t("survey.results.expressed", { n: expressed })}</p>
      </dl>
    </div>
  );
}

/** A choice's tally: each option, then "Other" when the item offers it, over the item's respondents (§16). */
function ChoiceResult({
  item,
  tally,
  answered,
  density,
}: {
  item: Extract<SurveyAnswerable, { type: "choice" }>;
  tally: ChoiceTally;
  answered: number;
  density: Density;
}) {
  const t = useT();
  const { locale } = useI18n();
  const s = SCALE[density];
  const labels = new Map(item.options.map((o) => [o.id, o.label]));
  const rows = [
    ...tally.options.map((o) => ({ key: o.optionId, label: labels.get(o.optionId) ?? "", count: o.count, share: o.share })),
    ...(tally.other ? [{ key: "other", label: t("survey.choice.other"), count: tally.other.count, share: tally.other.share }] : []),
  ];
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.key} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className={cx("min-w-0 break-words", s.label)}>{row.label}</span>
              <Figure count={row.count} share={percent(row.share, locale)} density={density} />
            </div>
            <SegmentedBar parts={[{ tone: "info", value: row.share }]} total={1} className={s.choiceBar} />
          </li>
        ))}
      </ul>
      <p className={cx("text-fg-faint", s.note)}>
        {t(item.multiple ? "survey.results.several" : "survey.results.respondents", { n: answered })}
      </p>
    </div>
  );
}

/** The drawing of one item's tally, or the sentence of an item under its minimum (§16); a free text has none. */
export function ItemTally({ entry, responses, density }: { entry: ItemResults; responses: number; density: Density }) {
  const t = useT();
  const { item, result } = entry;
  if (item.type === "text") return null;
  if (result.tally === null) {
    return (
      <p className={cx("text-fg-muted", SCALE[density].label)}>
        {t(item.type === "scale" ? "survey.results.itemUnder.scale" : "survey.results.itemUnder.choice", { n: result.answered })}
      </p>
    );
  }
  if (result.tally.type === "scale" && item.type === "scale") {
    return <ScaleResult item={item} tally={result.tally} answered={result.answered} responses={responses} density={density} />;
  }
  if (result.tally.type === "choice" && item.type === "choice") {
    return <ChoiceResult item={item} tally={result.tally} answered={result.answered} density={density} />;
  }
  return null;
}

/** What marking a text needs: the write, and the texts whose write is on its way. */
export interface TextMarks {
  onMark: (textId: string, shown: boolean) => void;
  pending: ReadonlySet<string>;
}

/**
 * An item's free texts, as the server lists them (§18): each as written,
 * its own item's answer beside it only when the server sent one, never
 * reordered nor grouped. With `marks`, each says whether the class sees it
 * and turns it (§20); a hidden text reads muted.
 */
export function ItemTexts({ entry, density, marks }: { entry: ItemResults; density: Density; marks?: TextMarks | undefined }) {
  const t = useT();
  const s = SCALE[density];
  const { item, texts } = entry;
  // A scale without its comment, a choice without "Other": nothing could be written.
  if (texts.length === 0 && (item.type === "scale" ? !item.comment : item.type === "choice" ? !item.other : false)) return null;
  const shown = texts.filter((x) => x.shown).length;
  return (
    <section className="space-y-2" aria-label={t(textsHeading(item))}>
      <h4 className={cx("flex flex-wrap items-baseline justify-between gap-x-3 font-semibold uppercase tracking-wide text-fg-faint", s.heading)}>
        <span>
          {t(textsHeading(item))} <span className="tabular-nums">({texts.length})</span>
        </span>
        {marks && texts.length > 0 ? (
          <span className="font-medium normal-case tracking-normal tabular-nums">{t("survey.results.shownCount", { n: shown, total: texts.length })}</span>
        ) : null}
      </h4>
      {texts.length === 0 ? (
        <p className={cx("text-fg-muted", s.text)}>{t("survey.results.noText")}</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {texts.map((x) => (
            <li key={x.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0 flex-1 basis-64 space-y-1">
                <p className={cx("whitespace-pre-wrap break-words", s.text, marks && !x.shown && "text-fg-muted")}>{x.text}</p>
                {x.answer ? (
                  <Badge tone="zinc">{answerWords(item, x.answer, t)}</Badge>
                ) : null}
              </div>
              {marks ? (
                <ToggleChip
                  tone="neutral"
                  icon={x.shown ? Eye : EyeOff}
                  // The visible label and the icon say the state; the name stays the
                  // toggle's one question, answered by `aria-pressed`.
                  label={t(x.shown ? "survey.results.shown" : "survey.results.hidden")}
                  aria-label={t("survey.results.shown")}
                  pressed={x.shown}
                  disabled={marks.pending.has(x.id)}
                  onToggle={() => marks.onMark(x.id, !x.shown)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
