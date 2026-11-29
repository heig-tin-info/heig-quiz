import { Link2 } from "lucide-react";
import { useState } from "react";

import type { ClassroomInsights, InsightAssociation, InsightsStudent } from "@quiz/contracts";
import { ASSOCIATION_MIN_PAIRS, EXCLUSION_REASONS, formatGrade, insightPairs } from "@quiz/domain";

import { Scatter } from "../charts/Scatter";
import { useT, type TFunction } from "../i18n";
import { Card, cx, heatCell, heatStep, SectionHeading, T, Tip } from "../ui";
import {
  EXCLUSION_LABEL,
  formatRho,
  GRADE_AXIS,
  outcomeKey,
  outcomeLabel,
  SIGNAL_LABEL,
  studentName,
  studentOrder,
  unitOf,
} from "./labels";
import { scatterModel } from "./scatterModel";

const cellKey = (a: Pick<InsightAssociation, "signal" | "outcome">) => `${a.signal}|${outcomeKey(a.outcome)}`;

/**
 * A coefficient's cell: a positive one on the heat ramp of its strength, a
 * negative one on the neutral surfaces (`surface-2`, `surface-3` from 0.4),
 * so the two never share a tint; the sign is written too (`formatRho`). No
 * coefficient: a dashed hairline and a faint dash.
 */
function cellClass(rho: number | null): string {
  if (rho === null) return "border border-dashed border-line-strong text-fg-faint";
  const step = heatStep(Math.abs(rho), 1);
  if (rho > 0) return heatCell(step);
  if (rho < 0) return step >= 3 ? "bg-surface-3 text-fg" : "bg-surface-2 text-fg";
  return "bg-surface-2 text-fg-muted";
}

/**
 * What goes with the results (ADR-150 §2, §5): a matrix of the associations
 * as the server sent them, an effort per row and a result per column, each
 * cell its Spearman coefficient (a dash under 15 pairs or without
 * variance). A cell selects its scatter: one dot per pair, drawn from the
 * students with `insightPairs` (the server's rule), the two halves' split
 * and means, the followed student ringed; beside it, the sentences the
 * association makes. Nothing here is computed again: the coefficient, the
 * halves and who was left out are the server's.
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
          {/* `relative` (`T.container`): the caption is `sr-only`, absolute, and would otherwise lay out past the scroller. */}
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
                    <th scope="row" className={cx(T.td, "sticky left-0 z-10 whitespace-nowrap bg-surface text-left font-medium")}>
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

/** One coefficient of the matrix: a button tinted by its sign and strength (`cellClass`), ringed in the ink when selected. */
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
  return (
    <Tip label={name} className="flex">
      <button
        type="button"
        aria-pressed={pressed}
        aria-label={name}
        onClick={onPress}
        className={cx(
          "h-8 w-full min-w-14 rounded-[3px] text-[13px] font-semibold tabular-nums transition-[box-shadow]",
          cellClass(association.rho),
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
  const signalLabel = t(SIGNAL_LABEL[signal]);
  const result = outcomeLabel(outcome, data, t);
  const order = studentOrder(hideNames);
  const { pairs } = insightPairs(data.students, signal, outcome);
  const model = scatterModel(pairs, groups, order);
  const listed = [...pairs].sort((a, b) => order(a.student, b.student));
  return (
    <Card className="grid gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <Scatter
        dots={model.bins.map((bin) => ({
          key: bin.key,
          x: bin.x,
          y: bin.y,
          count: bin.pairs.length,
          highlighted: bin.pairs.some((p) => p.student === student),
          sentence: t("insights.scatter.dot", {
            x: bin.x,
            unit: unitOf(t, signal, bin.x),
            names: bin.pairs.map((p) => `${studentName(p.student, hideNames)} ${formatGrade(p.outcome)}`).join(", "),
          }),
        }))}
        xTicks={model.xTicks}
        axis={GRADE_AXIS}
        xLabel={signalLabel}
        yLabel={result}
        split={model.split}
        levels={model.levels.map((level) => ({ ...level, label: formatGrade(level.y) }))}
        caption={t("insights.scatter.caption", { signal: signalLabel, outcome: result })}
        headers={[t("insights.scatter.student"), signalLabel, result]}
        rows={listed.map((p) => [p.student.enrollmentId, studentName(p.student, hideNames), [p.signal, formatGrade(p.outcome)]] as const)}
      />
      <div className="space-y-2 text-sm text-fg-muted">
        <p className="text-sm font-semibold text-fg">
          {signalLabel} · {result}
        </p>
        <Sentences association={association} cut={model.cut} />
        {outcome.kind === "exam" ? <p className="text-[13px]">{t("insights.examNote")}</p> : null}
      </div>
    </Card>
  );
}

type Half = NonNullable<InsightAssociation["groups"]>["above"];

/** The association in words: the two halves, the coefficient with its `n`, who was left out and why. */
function Sentences({ association, cut }: { association: InsightAssociation; cut: number | null }) {
  const t = useT();
  const { signal, groups, rho, n, excluded } = association;
  // "no retakes", "more than 1 retake", "2 retakes or fewer".
  const unit = unitOf(t, signal, cut === null || cut === 0 ? 2 : cut);
  const half = (key: "above" | "below" | "zero", part: Half) =>
    part.mean === null
      ? null
      : t(part.n === 1 ? `insights.halves.${key}.one` : `insights.halves.${key}`, { cut: cut ?? 0, unit, n: part.n, mean: formatGrade(part.mean) });
  const left = EXCLUSION_REASONS.filter((reason) => excluded[reason] > 0).map((reason) => {
    const count = excluded[reason];
    const key = EXCLUSION_LABEL[reason];
    return count === 1 && key.one ? t(key.one) : t(key.many, { n: count });
  });
  return (
    <>
      {groups ? (
        <>
          <p className="text-fg">{half("above", groups.above)}</p>
          <p className="text-fg">{half(cut === 0 ? "zero" : "below", groups.atOrBelow)}</p>
        </>
      ) : n > 0 ? (
        <p>{t("insights.halves.none")}</p>
      ) : null}
      <p>{rho !== null ? t("insights.rho", { rho: formatRho(rho), n }) : n < ASSOCIATION_MIN_PAIRS ? t("insights.rho.few", { n }) : t("insights.rho.flat")}</p>
      {left.length > 0 ? <p>{t("insights.excluded", { list: left.join(", ") })}</p> : null}
    </>
  );
}
