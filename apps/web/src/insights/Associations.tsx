import { Link2 } from "lucide-react";
import { useState } from "react";

import type { ClassroomInsights, InsightAssociation, InsightsStudent } from "@quiz/contracts";
import { ASSOCIATION_MIN_PAIRS, EXCLUSION_REASONS, formatGrade, insightPairs } from "@quiz/domain";

import { countTicks, Scatter, type ScatterDot, type ScatterLevel } from "../charts/Scatter";
import { useT, type TFunction } from "../i18n";
import { Card, cx, HEAT_STEPS, heatStep, SectionHeading, T, Tip } from "../ui";
import {
  EXCLUSION_LABEL,
  formatCount,
  formatRho,
  GRADE_DOMAIN,
  GRADE_TICKS,
  gradeTick,
  outcomeKey,
  outcomeLabel,
  PASS_MARK,
  SIGNAL_LABEL,
  SIGNAL_UNIT,
  studentName,
} from "./labels";

const cellKey = (a: Pick<InsightAssociation, "signal" | "outcome">) => `${a.signal}|${outcomeKey(a.outcome)}`;

/**
 * What goes with the results (ADR-150 §2, §5): a matrix of the associations
 * as the server sent them, an effort per row and a result per column, each
 * cell its Spearman coefficient (a dash under 15 pairs or without
 * variance), tinted by its strength on the heat ramp, its sign read from the
 * figure. A cell selects its scatter: one dot per pair, drawn from the
 * students with `insightPairs` (the server's rule), the two groups' split and
 * means, the followed student ringed; under it, the sentences the
 * association makes. Nothing here is computed again: the coefficient, the
 * groups and who was left out are the server's.
 */
export function Associations({
  data,
  student,
  hideNames,
}: {
  data: ClassroomInsights;
  student: InsightsStudent | null;
  hideNames: boolean;
}) {
  const t = useT();
  const { associations } = data.class;
  const [picked, setPicked] = useState<string | null>(null);
  const none = data.class.columns.length === 0 || associations.length === 0;
  const signals = [...new Set(associations.map((a) => a.signal))];
  const outcomes = [...new Map(associations.map((a) => [outcomeKey(a.outcome), a.outcome] as const)).values()];
  const byCell = new Map(associations.map((a) => [cellKey(a), a] as const));
  const selected = associations.find((a) => cellKey(a) === picked) ?? associations[0];
  return (
    <section className="space-y-3">
      <SectionHeading icon={Link2} title={t("insights.links.title")} description={none ? undefined : t("insights.links.desc")} />
      {none || !selected ? (
        <Card className="p-4 sm:p-5">
          <p className="text-sm text-fg-muted">{t("insights.links.none")}</p>
        </Card>
      ) : (
        <>
          {/* `relative`: the caption is `sr-only`, absolute, and would otherwise lay out past the scroller. */}
          <div className={cx(T.container, "overflow-x-auto rounded-card border border-line bg-surface")}>
            <table className={cx(T.table, "w-full")}>
              <caption className="sr-only">{t("insights.links.caption")}</caption>
              <thead className={T.head}>
                <tr>
                  <th scope="col" className={cx(T.th, "sticky left-0 z-10 bg-surface text-left")}>
                    {t("insights.links.effort")}
                  </th>
                  {outcomes.map((outcome) => (
                    <th key={outcomeKey(outcome)} scope="col" className={cx(T.th, "min-w-18 text-center")}>
                      <Tip label={outcomeLabel(outcome, data, t)}>
                        <span className="block max-w-28 truncate">{outcomeLabel(outcome, data, t, true)}</span>
                      </Tip>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {signals.map((signal) => (
                  <tr key={signal} className={T.row}>
                    <th scope="row" className={cx(T.td, "sticky left-0 z-10 bg-surface text-left font-medium whitespace-nowrap")}>
                      {t(SIGNAL_LABEL[signal])}
                    </th>
                    {outcomes.map((outcome) => {
                      const association = byCell.get(`${signal}|${outcomeKey(outcome)}`);
                      return (
                        <td key={outcomeKey(outcome)} className="px-1 py-1">
                          {association ? (
                            <MatrixCell
                              association={association}
                              name={cellName(association, data, t)}
                              pressed={association === selected}
                              onPress={() => setPicked(cellKey(association))}
                            />
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <AssociationCard data={data} association={selected} student={student} hideNames={hideNames} />
          <p className="px-1 text-[13px] text-fg-muted">{t("insights.links.caution")}</p>
        </>
      )}
    </section>
  );
}

/** A cell's sentence: its coefficient, or why it has none. */
function cellName(association: InsightAssociation, data: ClassroomInsights, t: TFunction): string {
  const words = { signal: t(SIGNAL_LABEL[association.signal]), outcome: outcomeLabel(association.outcome, data, t) };
  if (association.rho !== null) return t("insights.links.cell", { ...words, rho: formatRho(association.rho) });
  return t(association.n < ASSOCIATION_MIN_PAIRS ? "insights.links.cell.few" : "insights.links.cell.flat", words);
}

/** One coefficient of the matrix: a button on the heat ramp of its strength, ringed in the ink when selected. */
function MatrixCell({
  association,
  name,
  pressed,
  onPress,
}: {
  association: InsightAssociation;
  name: string;
  pressed: boolean;
  onPress: () => void;
}) {
  const step = association.rho === null ? 0 : heatStep(Math.abs(association.rho), 1);
  return (
    <Tip label={name} className="flex">
      <button
        type="button"
        aria-pressed={pressed}
        aria-label={name}
        onClick={onPress}
        className={cx(
          "h-8 w-full min-w-14 rounded-[3px] text-[13px] font-semibold tabular-nums transition-[box-shadow]",
          step === 0 ? "bg-surface-2 text-fg-faint" : HEAT_STEPS[step - 1],
          pressed ? "ring-2 ring-fg ring-offset-2 ring-offset-surface" : "hover:ring-1 hover:ring-line-strong",
        )}
      >
        {association.rho === null ? "—" : formatRho(association.rho)}
      </button>
    </Tip>
  );
}

/** The selected association: its scatter beside the sentences it makes. */
function AssociationCard({
  data,
  association,
  student,
  hideNames,
}: {
  data: ClassroomInsights;
  association: InsightAssociation;
  student: InsightsStudent | null;
  hideNames: boolean;
}) {
  const t = useT();
  const { signal, outcome, groups } = association;
  const unit = t(SIGNAL_UNIT[signal]);
  const signalLabel = t(SIGNAL_LABEL[signal]);
  const result = outcomeLabel(outcome, data, t);
  const { pairs } = insightPairs(data.students, signal, outcome);
  // Pairs on the same count and the same quarter of a grade are one dot (a dot is wider than a
  // tenth of a grade); its sentence names each student with their own grade, as the hidden table does.
  const bins = new Map<string, { x: number; y: number; pairs: typeof pairs }>();
  for (const pair of pairs) {
    const y = Math.round(pair.outcome * 4) / 4;
    const key = `${pair.signal}|${y}`;
    const bin = bins.get(key) ?? { x: pair.signal, y, pairs: [] };
    bin.pairs.push(pair);
    bins.set(key, bin);
  }
  const dots: ScatterDot[] = [...bins].map(([key, bin]) => ({
    key,
    x: bin.x,
    y: bin.y,
    count: bin.pairs.length,
    highlighted: bin.pairs.some((p) => p.student === student),
    sentence: t("insights.scatter.dot", {
      x: bin.x,
      unit,
      names: bin.pairs.map((p) => `${studentName(p.student, hideNames)} ${formatGrade(p.outcome)}`).join(", "),
    }),
  }));
  const xTicks = countTicks(Math.max(0, ...pairs.map((p) => p.signal)));
  // Between the two groups: a count is an integer, so the line passes half-way to the next one.
  const split = groups ? (Number.isInteger(groups.threshold) ? groups.threshold + 0.5 : groups.threshold) : null;
  const levels: ScatterLevel[] =
    groups && split !== null
      ? [
          ...(groups.atOrBelow.mean === null ? [] : [{ key: "below", from: xTicks[0]!, to: split, y: groups.atOrBelow.mean, label: formatGrade(groups.atOrBelow.mean), labelAt: "end" as const }]),
          ...(groups.above.mean === null ? [] : [{ key: "above", from: split, to: xTicks.at(-1)!, y: groups.above.mean, label: formatGrade(groups.above.mean), labelAt: "start" as const }]),
        ]
      : [];
  return (
    <Card className="grid gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <Scatter
        dots={dots}
        xTicks={xTicks}
        domain={GRADE_DOMAIN}
        ticks={GRADE_TICKS}
        reference={PASS_MARK}
        formatTick={gradeTick}
        xLabel={signalLabel}
        yLabel={result}
        split={split}
        levels={levels}
        caption={t("insights.scatter.caption", { signal: signalLabel, outcome: result })}
        headers={[t("insights.scatter.student"), signalLabel, result]}
        rows={pairs.map((p) => [p.student.enrollmentId, studentName(p.student, hideNames), [p.signal, formatGrade(p.outcome)]] as const)}
      />
      <div className="space-y-2 text-sm text-fg-muted">
        <p className="text-sm font-semibold text-fg">
          {signalLabel} · {result}
        </p>
        <Sentences association={association} unit={unit} />
        {outcome.kind === "exam" ? <p className="text-[13px]">{t("insights.examNote")}</p> : null}
      </div>
    </Card>
  );
}

/** The association in words: the two groups, the coefficient with its `n`, who was left out and why. */
function Sentences({ association, unit }: { association: InsightAssociation; unit: string }) {
  const t = useT();
  const { groups, rho, n, excluded } = association;
  const side = (key: "above" | "below", part: NonNullable<InsightAssociation["groups"]>["above"]) =>
    part.mean === null
      ? null
      : t(part.n === 1 ? `insights.groups.${key}.one` : `insights.groups.${key}`, {
          threshold: formatCount(groups!.threshold),
          unit,
          n: part.n,
          mean: formatGrade(part.mean),
        });
  const left = EXCLUSION_REASONS.filter((reason) => excluded[reason] > 0).map((reason) => t(EXCLUSION_LABEL[reason], { n: excluded[reason] }));
  return (
    <>
      {groups ? (
        <>
          <p className="text-fg">{side("above", groups.above)}</p>
          <p className="text-fg">{side("below", groups.atOrBelow)}</p>
        </>
      ) : n > 0 ? (
        <p>{t("insights.groups.none")}</p>
      ) : null}
      <p>{rho !== null ? t("insights.rho", { rho: formatRho(rho), n }) : n < ASSOCIATION_MIN_PAIRS ? t("insights.rho.few", { n }) : t("insights.rho.flat")}</p>
      {left.length > 0 ? <p>{t("insights.excluded", { list: left.join(", ") })}</p> : null}
    </>
  );
}
