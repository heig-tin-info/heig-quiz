/**
 * The class insights of a classroom (ADR-150, F-STAT-07), a page of its
 * Grades tab (`/classrooms/:id/grades/insights`) for the course's staff: how
 * the class evolves, who works, and whether the exercises and the drill go
 * with the graded results. A READING page: no primary action in its header
 * (the Drill tab's precedent). The server computes every figure
 * (`GET /classrooms/:id/insights`); the scatter's dots are drawn from the
 * students with the same rule it used (`insightPairs`).
 *
 * The four decisions:
 *   - Type: the contrast is the 22 px figures of the tiles against the
 *     13 px tables and the 11 px axes; a section title is 16 px bold.
 *   - Color: no accent but the focus ring. A column wears its component's
 *     `--chart-n` slot (neutral without components), the matrix the heat
 *     ramp of `info`, the scatter's dots `info`; the student followed is the
 *     ink (`fg`), never a hue of its own.
 *   - Space: tight inside a chart's card (12–16), 32 between sections; the
 *     tiles 12 apart.
 *   - Finish: hairline cards on `surface`, no shadow; a bubble is the only
 *     floating layer.
 *
 * Names are shown by default (product owner); "Hide names", remembered per
 * browser, puts each student's opaque handle in every place a name stands —
 * the table, the bubbles, the strip — for a page projected in class. The
 * student followed rides in the address (`?student=`), so Back and a reload
 * keep it.
 */
import { BarChart3, Users } from "lucide-react";

import type { ClassroomInsights as Insights, InsightsStudent } from "@quiz/contracts";

import { GradeOrDash } from "../gradebook/cells";
import { useT } from "../i18n";
import { useSearchParam, type Route } from "../router";
import { Trail, useClassroomCrumbs } from "../Trail";
import { Button, Card, Chip, EmptyState, PageError, PageHeader, PageSkeleton, RingChart, Stat, Switch, usePersistentChoice } from "../ui";
import { useClassroomInsights } from "./api";
import { Associations } from "./Associations";
import { Evolution } from "./Evolution";
import { gradeOrDash, studentName } from "./labels";
import { Handle, StudentsTable } from "./StudentsTable";
import { UnlocksSection } from "./UnlocksSection";

const NAMES = ["shown", "hidden"] as const;

export function ClassroomInsights({ id, navigate }: { id: string; navigate: (r: Route) => void }) {
  const t = useT();
  const insights = useClassroomInsights(id);
  const [names, setNames] = usePersistentChoice("quiz-insights-names", NAMES, "shown");
  const hideNames = names === "hidden";
  const [followed, setFollowed] = useSearchParam("student", "");
  const crumbs = useClassroomCrumbs(id);

  if (insights.isLoading) return <PageSkeleton body="summary-and-block" />;
  if (insights.isError || !insights.data) return <PageError title={t("insights.loadFailed")} query={insights} />;
  const data = insights.data;
  const student = data.students.find((s) => s.enrollmentId === followed) ?? null;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={
          <Trail
            navigate={navigate}
            // The classroom, then its Grades tab, where the page was opened from.
            items={[...crumbs, { label: t("gbook.tab"), route: { view: "classroomGrades", id } }, { label: t("insights.title") }]}
          />
        }
        title={t("insights.title")}
        help="insights"
        actions={
          <label className="flex items-center gap-2 text-[13px] font-medium text-fg-muted">
            <Switch checked={hideNames} onChange={(hide) => setNames(hide ? "hidden" : "shown")} label={t("insights.hideNames")} />
            <span aria-hidden>{t("insights.hideNames")}</span>
          </label>
        }
      />
      {data.class.students === 0 ? (
        <Card>
          <EmptyState
            icon={Users}
            title={t("insights.empty.title")}
            action={
              <Button variant="secondary" onClick={() => navigate({ view: "classroom", id, tab: "roster" })}>
                {t("insights.empty.action")}
              </Button>
            }
          >
            {t("insights.empty.body")}
          </EmptyState>
        </Card>
      ) : (
        <>
          {student ? (
            <FollowedStrip student={student} hideNames={hideNames} onClear={() => setFollowed("")} />
          ) : null}
          <Tiles data={data} />
          <Evolution data={data} student={student} hideNames={hideNames} navigate={navigate} />
          <Associations data={data} student={student} hideNames={hideNames} />
          {/* Last: a roster of a hundred would push the associations out of reach. */}
          <StudentsTable data={data} selected={student?.enrollmentId ?? null} onSelect={(next) => setFollowed(next ?? "")} hideNames={hideNames} />
          {/* ADR-151: the assistants that read the students' rows under their codes, last; absent while none does. */}
          <UnlocksSection classroomId={id} />
        </>
      )}
    </div>
  );
}

/** The student the charts follow, pinned under the top of the window while the page scrolls, and the way to let go. */
function FollowedStrip({ student, hideNames, onClear }: { student: InsightsStudent; hideNames: boolean; onClear: () => void }) {
  const t = useT();
  return (
    <div className="sticky top-(--sticky-top) z-10 -mx-1 flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface/95 px-3 py-2 backdrop-blur-sm">
      <BarChart3 aria-hidden className="size-4 text-fg-faint" />
      <span className="text-[13px] text-fg-muted">{t("insights.selected")}</span>
      <Chip label={studentName(student, hideNames)} remove={t("insights.selected.clear")} onRemove={onClear} />
      {hideNames ? null : <Handle handle={student.handle} />}
      <span className="ml-auto text-[13px] font-semibold tabular-nums">
        <GradeOrDash value={student.mean} />
      </span>
    </div>
  );
}

/** The summary: the class mean, who passes on it, the exercises handed in, the drill's reach (only where it is active). */
function Tiles({ data }: { data: Insights }) {
  const t = useT();
  const { students, exercises, drill, components, classMean, passing } = data.class;
  const withMean = data.students.filter((s) => s.mean !== null).length;
  const possible = students * exercises.length;
  const handedIn = exercises.reduce((sum, e) => sum + e.handedIn, 0);
  const ring = (value: number, total: number, sentence: string) => (
    <RingChart
      parts={[{ value, tone: "success" }]}
      total={total}
      track
      size={48}
      thickness={6}
      holeClassName="text-[11px]"
      hole={total > 0 ? Math.round((value / total) * 100) : 0}
      sentence={sentence}
    />
  );
  return (
    <div className={`grid grid-cols-2 gap-3 ${drill.active ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
      <Stat
        label={t("insights.tile.mean")}
        value={<GradeOrDash value={classMean} />}
        hint={components.length > 0 ? components.map((c) => `${c.name} ${gradeOrDash(c.classMean)}`).join(" · ") : undefined}
      />
      <Stat
        label={t("insights.tile.passing")}
        value={withMean > 0 ? `${passing} / ${withMean}` : "—"}
        visual={
          withMean > 0
            ? ring(passing, withMean, t("insights.tile.passing.sentence", { passing, total: withMean }))
            : undefined
        }
        hint={withMean < students ? t("insights.tile.passing.hint", { n: students - withMean }) : undefined}
      />
      <Stat
        label={t("insights.signal.exercisesHandedIn")}
        value={possible > 0 ? `${handedIn} / ${possible}` : "—"}
        visual={possible > 0 ? ring(handedIn, possible, t("insights.tile.exercises.sentence", { done: handedIn, total: possible })) : undefined}
        hint={
          exercises.length === 0
            ? t("insights.tile.exercises.none")
            : t(exercises.length === 1 ? "insights.tile.exercises.hint.one" : "insights.tile.exercises.hint", { n: exercises.length })
        }
      />
      {drill.active ? (
        <Stat
          label={t("insights.tile.drill")}
          value={`${drill.activeLast30} / ${students}`}
          visual={ring(
            drill.activeLast30,
            students,
            t("insights.tile.drill.sentence", { active: drill.activeLast30, total: students }),
          )}
          hint={
            drill.optedOut > 0
              ? t(drill.optedOut === 1 ? "insights.tile.drill.optedOut.one" : "insights.tile.drill.optedOut", { n: drill.optedOut })
              : undefined
          }
        />
      ) : null}
    </div>
  );
}
