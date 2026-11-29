import { TrendingUp } from "lucide-react";

import type { ClassroomInsights, InsightColumn, InsightsStudent } from "@quiz/contracts";
import { formatGrade } from "@quiz/domain";

import { SpreadChart, type OverlayPoint, type SpreadColumn } from "../charts/SpreadChart";
import { ABSENT_MARK, EXCUSED_MARK } from "../gradebook/cells";
import { useT, type Dict, type TFunction } from "../i18n";
import type { Route } from "../router";
import { Card, cx, Dash, isoDateParts, SectionHeading, SegmentedBar, T, TableHead, type Column } from "../ui";
import { componentColour, GRADE_AXIS, gradeOrDash, shortTitle, studentName } from "./labels";

type Components = ClassroomInsights["class"]["components"];

/** The hidden table of the evolution, after the activity's title: each header and the figure under it, once. */
const FIGURES: readonly (readonly [keyof Dict, (column: InsightColumn) => string | number])[] = [
  ["insights.fig.date", (c) => isoDateParts(c.date).date],
  ["gbook.col.mean", (c) => gradeOrDash(c.classMean)],
  ["insights.fig.median", (c) => gradeOrDash(c.median)],
  ["insights.fig.q1", (c) => gradeOrDash(c.p25)],
  ["insights.fig.q3", (c) => gradeOrDash(c.p75)],
  ["insights.fig.min", (c) => gradeOrDash(c.min)],
  ["insights.fig.max", (c) => gradeOrDash(c.max)],
  ["insights.fig.grades", (c) => c.n],
  ["insights.mark.absent", (c) => c.absent],
  ["insights.mark.excused", (c) => c.excused],
];

/**
 * How the class evolves (ADR-150 §4): the released exams and projects in
 * date order, each column's spread and mean (`SpreadChart`), the followed
 * student's grades over them, and under it each exercise's take-up. A
 * column opens its activity: an exam's results, a project's page.
 */
export function Evolution({
  data,
  student,
  hideNames,
  navigate,
}: {
  data: ClassroomInsights;
  student: InsightsStudent | null;
  hideNames: boolean;
  navigate: (r: Route) => void;
}) {
  const t = useT();
  const { columns, components } = data.class;
  const open = (key: string) => {
    const column = columns.find((c) => c.activityId === key);
    if (column) navigate(column.mode === "project" ? { view: "project", id: key } : { view: "results", evaluationId: key });
  };
  return (
    <section className="space-y-3">
      <SectionHeading icon={TrendingUp} title={t("insights.evolution.title")} description={columns.length > 0 ? t("insights.evolution.desc") : undefined} />
      <Card className="p-4 sm:p-5">
        {columns.length === 0 ? (
          <p className="text-sm text-fg-muted">{t("insights.evolution.none")}</p>
        ) : (
          <SpreadChart
            columns={columns.map((column) => spreadColumn(column, components, t))}
            overlay={student ? { label: studentName(student, hideNames), points: overlayOf(student, columns, t) } : null}
            axis={GRADE_AXIS}
            legend={{
              series: components.map((component) => ({ label: component.name, colour: componentColour(component.id, components) })),
              box: t("insights.legend.box"),
              whisker: t("insights.legend.whisker"),
              mean: t("insights.tile.mean"),
              reference: t("insights.legend.pass"),
              muted: columns.some((c) => !c.countsInMean) ? t("insights.legend.outOfMean") : undefined,
            }}
            caption={t("insights.evolution.caption")}
            headers={[t("insights.fig.activity"), ...FIGURES.map(([key]) => t(key))]}
            onSelect={open}
          />
        )}
      </Card>
      <ExerciseTable data={data} />
    </section>
  );
}

function spreadColumn(column: InsightColumn, components: Components, t: TFunction): SpreadColumn {
  const date = isoDateParts(column.date).date;
  const { median, p25, p75, min, max } = column;
  const spread = median !== null && p25 !== null && p75 !== null && min !== null && max !== null ? { median, p25, p75, min, max } : null;
  const head =
    spread === null || column.classMean === null
      ? t("insights.column.empty", { title: column.title, date })
      : t(column.n === 1 ? "insights.column.sentence.one" : "insights.column.sentence", {
          title: column.title,
          date,
          mean: gradeOrDash(column.classMean),
          median: gradeOrDash(median),
          min: gradeOrDash(min),
          max: gradeOrDash(max),
          n: column.n,
        });
  const count = (n: number, one: keyof Dict, many: keyof Dict) => (n === 0 ? null : n === 1 ? t(one) : t(many, { n }));
  const sentence = [
    head,
    components.find((c) => c.id === column.componentId)?.name ?? null,
    count(column.absent, "insights.excluded.absent.one", "insights.excluded.absent"),
    count(column.excused, "insights.excluded.excused.one", "insights.excluded.excused"),
    column.countsInMean ? null : t("insights.column.outOfMean"),
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    key: column.activityId,
    tick: shortTitle(column.title),
    sub: date,
    label: column.title,
    sentence,
    colour: componentColour(column.componentId, components),
    muted: !column.countsInMean,
    spread,
    mean: column.classMean,
    figures: FIGURES.map(([, figure]) => figure(column)),
  };
}

/** The followed student's grades over the columns: an absence or an excuse is a mark at the foot, never the 1.0 it counts as. */
function overlayOf(student: InsightsStudent, columns: readonly InsightColumn[], t: TFunction): Record<string, OverlayPoint> {
  return Object.fromEntries(
    columns.map((column): [string, OverlayPoint] => {
      const cell = student.cells[column.activityId];
      if (cell?.kind === "absent") return [column.activityId, { mark: ABSENT_MARK, label: t("insights.mark.absent") }];
      if (cell?.kind === "excused") return [column.activityId, { mark: EXCUSED_MARK, label: t("insights.mark.excused") }];
      return [column.activityId, cell?.kind === "grade" && cell.grade !== null ? { value: cell.grade, label: formatGrade(cell.grade) } : null];
    }),
  );
}

type ExerciseKey = "title" | "due" | "handedIn" | "retook" | "practised";

/**
 * Each exercise's take-up (ADR-150 §1): the students who handed in an
 * official attempt (a bar of the class and the count), who retook it, who
 * practised after its due date. Its score is never shown here (ADR-124 §1).
 * Row cards on a phone.
 */
function ExerciseTable({ data }: { data: ClassroomInsights }) {
  const t = useT();
  const { exercises, students } = data.class;
  if (exercises.length === 0) return <p className="px-1 text-sm text-fg-muted">{t("insights.exercises.none")}</p>;
  const columns: Column<ExerciseKey>[] = [
    { key: "title", label: t("insights.exercises.col.title"), stack: "main" },
    { key: "due", label: t("insights.exercises.col.due"), stack: "sub" },
    { key: "handedIn", label: t("insights.exercises.col.handedIn"), stack: "sub", className: "w-56" },
    { key: "retook", label: t("insights.signal.retakes"), right: true, stack: "sub" },
    { key: "practised", label: t("insights.signal.practiceAttempts"), right: true, stack: "sub" },
  ];
  return (
    <div className="space-y-2">
      {/* A sub-heading of the section (DESIGN.md › The gradebook: 14 px semibold). */}
      <div className="flex flex-wrap items-baseline gap-x-2 px-1">
        <h3 className="text-sm font-semibold">{t("insights.exercises.title")}</h3>
        <span className="text-sm tabular-nums text-fg-faint">{exercises.length}</span>
        <p className="text-[13px] text-fg-muted">{t("insights.exercises.desc")}</p>
      </div>
      <div className={cx(T.container, "overflow-x-auto rounded-card border border-line bg-surface")}>
        <table role="table" className={cx(T.table, T.stack.table)}>
          <TableHead columns={columns} />
          <tbody role="rowgroup">
            {exercises.map((exercise) => (
              <tr role="row" key={exercise.activityId} className={cx(T.row, T.stack.row)}>
                <td role="cell" className={cx(T.td, T.stack.main, "font-semibold")}>
                  {exercise.title}
                </td>
                <td role="cell" className={cx(T.td, T.stack.sub, "tabular-nums text-fg-muted")}>
                  <span className={T.stack.label}>{t("insights.exercises.col.due")}</span>
                  {exercise.dueAt ? isoDateParts(exercise.dueAt).date : <Dash />}
                </td>
                <td role="cell" className={cx(T.td, T.stack.sub)}>
                  <span className="flex items-center gap-2">
                    <span className={cx(T.stack.label, "shrink-0")}>{t("insights.exercises.col.handedIn")}</span>
                    <span className="w-24 shrink-0 @max-md:w-16">
                      <SegmentedBar parts={[{ tone: "info", value: exercise.handedIn }]} total={students} />
                    </span>
                    <span className="whitespace-nowrap tabular-nums">
                      {t("insights.exercises.handedIn", { n: exercise.handedIn, total: students })}
                    </span>
                  </span>
                </td>
                <td role="cell" className={cx(T.td, T.stack.sub, "text-right tabular-nums")}>
                  <span className={T.stack.label}>{t("insights.signal.retakes")}</span>
                  {exercise.retook}
                </td>
                <td role="cell" className={cx(T.td, T.stack.sub, "text-right tabular-nums")}>
                  <span className={T.stack.label}>{t("insights.signal.practiceAttempts")}</span>
                  {exercise.practised}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
