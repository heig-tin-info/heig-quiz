import { Users } from "lucide-react";
import { useMemo } from "react";

import type { ClassroomInsights, InsightsStudent } from "@quiz/contracts";
import { DRILL_SIGNALS } from "@quiz/domain";

import { GradeOrDash } from "../gradebook/cells";
import { useT, type Dict } from "../i18n";
import { caseInsensitiveCompare, cx, Dash, pressable, SectionHeading, T, TableHead, Tip, useSortableTable, type Column } from "../ui";
import { studentName, studentOrder } from "./labels";

type Key = "name" | "mean" | "exercises" | "retakes" | "practised" | "drillDays" | "drillReviews";

/** The figure of each column but the name and the mean: a signal over the whole period, the drill's over its last 30 days. */
const FIGURE = {
  exercises: "exercisesHandedIn",
  retakes: "retakes",
  practised: "practiceAttempts",
  drillDays: "drillDays30",
  drillReviews: "drillReviews30",
} as const satisfies Partial<Record<Key, keyof InsightsStudent["signals"]>>;

const LABEL: Record<keyof typeof FIGURE, keyof Dict> = {
  exercises: "insights.students.col.exercises",
  retakes: "insights.signal.retakes",
  practised: "insights.signal.practiceAttempts",
  drillDays: "insights.students.col.drillDays",
  drillReviews: "insights.students.col.drillReviews",
};

/**
 * One row per student, in roster order until a head is pressed (ADR-150
 * §8: no rank, no percentile, nothing that orders the class by itself) —
 * by handle while names are hidden, so the order of the codes does not
 * spell the roster out (§11).
 * At most seven columns, the drill's two only where the classroom has the
 * drill; an opted-out student's drill cells are a dash that says why.
 * Pressing a row follows that student in the charts, pressing it again lets
 * go (`selected`, kept by the page in the address). Row cards on a phone.
 */
export function StudentsTable({
  data,
  selected,
  onSelect,
  hideNames,
}: {
  data: ClassroomInsights;
  selected: string | null;
  onSelect: (enrollmentId: string | null) => void;
  hideNames: boolean;
}) {
  const t = useT();
  const drill = data.class.drill.active;
  const exercises = data.class.exercises.length;
  const rows = useMemo(() => [...data.students].sort(studentOrder(hideNames)), [data.students, hideNames]);
  const table = useSortableTable<InsightsStudent, Key>(
    rows,
    (row, key) =>
      key === "name" ? (hideNames ? row.handle : `${row.nom} ${row.prenom}`) : key === "mean" ? row.mean : row.signals[FIGURE[key]],
    null,
    caseInsensitiveCompare,
  );
  const figures = (Object.keys(FIGURE) as (keyof typeof FIGURE)[]).filter(
    (key) => drill || !(DRILL_SIGNALS as readonly string[]).includes(FIGURE[key]),
  );
  const columns: Column<Key>[] = [
    { key: "name", label: t("gbook.col.student"), stack: "main" },
    { key: "mean", label: t("gbook.col.mean"), right: true, stack: "sub" },
    ...figures.map((key): Column<Key> => ({ key, label: t(LABEL[key]), right: true, stack: "sub" })),
  ];
  return (
    <section className="space-y-3">
      <SectionHeading
        icon={Users}
        title={t("insights.students.title")}
        count={data.students.length}
        description={[t("insights.students.desc"), drill ? t("insights.students.drillDesc") : null].filter(Boolean).join(" ")}
      />
      <div className={cx(T.container, "overflow-x-auto rounded-card border border-line bg-surface")}>
        <table role="table" className={cx(T.table, T.stack.table)}>
          <TableHead columns={columns} sort={table.sort} onToggle={table.toggle} />
          <tbody role="rowgroup">
            {table.sorted.map((row) => {
              const current = row.enrollmentId === selected;
              return (
                <tr
                  key={row.enrollmentId}
                  // A row that selects: `pressable` makes it a focusable `row` that Enter and Space press.
                  {...pressable(() => onSelect(current ? null : row.enrollmentId), "row")}
                  aria-current={current ? "true" : undefined}
                  className={cx(T.row, T.stack.row, T.rowHover, "cursor-pointer aria-[current]:bg-surface-2")}
                >
                  <td role="cell" className={cx(T.td, T.stack.main)}>
                    <span className="inline-flex max-w-full items-center gap-2">
                      <span className="truncate font-semibold">{studentName(row, hideNames)}</span>
                      {hideNames ? null : <Handle handle={row.handle} />}
                    </span>
                  </td>
                  <td role="cell" className={cx(T.td, T.stack.sub, "text-right font-semibold tabular-nums")}>
                    <span className={cx(T.stack.label, "font-normal")}>{t("gbook.col.mean")}</span>
                    <GradeOrDash value={row.mean} />
                  </td>
                  {figures.map((key) => {
                    const value = row.signals[FIGURE[key]];
                    return (
                      <td key={key} role="cell" className={cx(T.td, T.stack.sub, "text-right tabular-nums")}>
                        <span className={T.stack.label}>{t(LABEL[key])}</span>
                        {value === null ? (
                          <Tip label={t("insights.students.optedOut")}>
                            <span>
                              <Dash />
                              <span className="sr-only">{t("insights.students.optedOut")}</span>
                            </span>
                          </Tip>
                        ) : key === "exercises" ? (
                          t("insights.exercises.handedIn", { n: value, total: exercises })
                        ) : (
                          value
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The opaque code beside a name: what the page shows in its place once names are hidden (ADR-150 §11). */
export function Handle({ handle }: { handle: string }) {
  const t = useT();
  return (
    <Tip label={t("insights.handle.help")}>
      <span className="shrink-0 rounded-md bg-surface-3 px-1.5 font-mono text-[11px] font-medium leading-5 text-fg-muted">{handle}</span>
    </Tip>
  );
}
