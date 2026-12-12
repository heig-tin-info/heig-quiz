import { Archive, ClipboardList, FolderGit2, MessageSquareHeart, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { ClassroomTable, startOf, typeOfRow, type ClassroomRow, type RowContext } from "./activities/ClassroomTable";
import { isScheduled, type ActivityType } from "./activities/model";
import { TYPE_ICON } from "./activities/views";
import { useEvaluations } from "./evaluation/api";
import { useEvaluationRowActions } from "./evaluation/rowActions";
import { githubAbsent } from "./github/api";
import { useT, type Dict } from "./i18n";
import { useClassroomProjects, useProjectRename } from "./project/classroomProjects";
import type { Route } from "./router";
import { useClassroomSurveys, useSurveysOn } from "./survey/api";
import {
  Button,
  Card,
  EmptyState,
  QueryError,
  SectionHeading,
  Segmented,
  Skeleton,
  ToggleChip,
  usePersistentChoice,
  type ButtonVariant,
  type IconType,
} from "./ui";

/** The doors of the empty tab: "New evaluation" and, where a project has one, "Project". */
export interface ActivityDoors {
  /** Opens the page's "New evaluation" dialog. */
  onNew: () => void;
  /** The header menu's "Project" (`newProjectAction`); absent where a project has no door. */
  newProject?: { description?: string; onSelect: () => void } | null;
  /** The header menu's "Survey" (`useNewSurvey`); absent while surveys are off. */
  newSurvey?: () => void;
  /**
   * `secondary` on the training classroom while the progress card's button
   * is the screen's one accent (ADR-105 §4, the same demotion as the
   * header's "New ▾").
   */
  newVariant?: ButtonVariant;
}

/** Grouped (one table per kind) or All (one table), remembered per browser. */
type Layout = "grouped" | "all";
const LAYOUTS: readonly Layout[] = ["grouped", "all"];
const LAYOUT_KEY = "quiz-activities-layout";

/** The Grouped tables, in this order, each with its heading's words. */
const GROUP_ORDER: readonly ActivityType[] = ["exam", "exercise", "project", "survey", "poll"];
const GROUP_TITLE: Record<ActivityType, keyof Dict> = {
  exam: "activities.group.exam",
  exercise: "activities.group.exercise",
  project: "project.group",
  survey: "survey.group",
  poll: "activities.group.poll",
};

/** All's order until a label is clicked: what has no start yet (drafts) first, then the latest start. */
function byStart(rows: readonly ClassroomRow[]): ClassroomRow[] {
  const at = (row: ClassroomRow) => {
    const start = startOf(row);
    return start === null ? Infinity : Date.parse(start);
  };
  // Two undated rows give NaN: a tie, kept in the order handed.
  return [...rows].sort((a, b) => at(b) - at(a) || 0);
}

function Section({
  id,
  icon,
  title,
  count,
  children,
}: {
  id: string;
  icon: IconType;
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <SectionHeading icon={icon} title={<span id={id}>{title}</span>} count={count} />
      {children}
    </section>
  );
}

/** The tab with no activity at all: the header's "New ▾" folded open. */
function EmptyActivities({ doors }: { doors: ActivityDoors }) {
  const t = useT();
  return (
    <Card>
      <EmptyState
        icon={ClipboardList}
        title={t("eval.empty.title")}
        action={
          /* An empty tab has room to show both doors, the evaluation still the primary. */
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant={doors.newVariant ?? "primary"} onClick={doors.onNew}>
              <Plus /> {t("eval.new")}
            </Button>
            {doors.newProject ? (
              <Button variant="secondary" title={doors.newProject.description} onClick={doors.newProject.onSelect}>
                <FolderGit2 /> {t("project.new")}
              </Button>
            ) : null}
            {doors.newSurvey ? (
              <Button variant="secondary" onClick={doors.newSurvey}>
                <MessageSquareHeart /> {t("survey.new")}
              </Button>
            ) : null}
          </div>
        }
      />
    </Card>
  );
}

/** One table per kind, in `GROUP_ORDER`; a kind with no row draws none. */
function GroupedTables({ rows, ctx }: { rows: readonly ClassroomRow[]; ctx: RowContext }) {
  const t = useT();
  return GROUP_ORDER.map((kind) => {
    const shown = rows.filter((row) => typeOfRow(row) === kind);
    return shown.length === 0 ? null : (
      <Section key={kind} id={`classroom-${kind}`} icon={TYPE_ICON[kind]} title={t(GROUP_TITLE[kind])} count={shown.length}>
        <ClassroomTable layout={kind} rows={shown} ctx={ctx} />
      </Section>
    );
  });
}

/** Everything in one table. */
function AllTable({ rows, ctx }: { rows: readonly ClassroomRow[]; ctx: RowContext }) {
  const t = useT();
  if (rows.length === 0) return null;
  return (
    <Section id="classroom-activities" icon={ClipboardList} title={t("activities.title")} count={rows.length}>
      <ClassroomTable layout="all" rows={byStart(rows)} ctx={ctx} />
    </Section>
  );
}

/**
 * The archived projects (#864), which every list leaves out: behind the
 * archived classrooms' toggle (`ArchivedClassrooms`), shown only when there
 * is one, each row opening the page where the project is restored.
 */
function ArchivedProjects({ classroomId, ctx }: { classroomId: string; ctx: RowContext }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const rows = useClassroomProjects(classroomId, true).data ?? [];
  if (rows.length === 0) return null;
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <ToggleChip
          icon={Archive}
          tone="neutral"
          label={t("project.showArchived", { n: rows.length })}
          pressed={shown}
          onToggle={() => setShown((v) => !v)}
        />
      </div>
      {shown ? (
        <Section id="classroom-archived" icon={Archive} title={t("project.group.archived")} count={rows.length}>
          <ClassroomTable layout="project" rows={rows} ctx={{ ...ctx, archived: true }} />
        </Section>
      ) : null}
    </div>
  );
}

/**
 * A classroom's Activities tab: its evaluations, its projects (M3-10) and its surveys (ADR-153),
 * as one table per kind — exams, exercises, projects, polls, a kind with no
 * row drawing none — or as one table of everything (Grouped / All). Above
 * them, the "Scheduled" filter (#787): what is already in the pipe, both
 * kinds at once, for the teacher who plans ahead. Pressed, each table keeps
 * its scheduled rows, and a table with none leaves the page as an empty
 * kind does.
 *
 * The chip shows only where it can find something (the two lists' own
 * reads, cached: no request of its own), and the filter holds only while it
 * does — a scheduled exam that opens leaves the filter, it never empties
 * the tab, and the chip comes back unpressed. Not remembered: a filter a
 * teacher forgot would hide what runs.
 *
 * No button with rows: "New ▾" is in the page header, the tab's one primary
 * (#295). The empty state, drawn only when the classroom has neither an
 * evaluation nor a project, folds it open. The projects' list draws nothing
 * while it loads or on a platform without the App (404): most classrooms
 * never use GitHub, and a skeleton that collapses to nothing would be a
 * jump on every visit.
 */
export function ClassroomActivities({
  classroomId,
  navigate,
  doors,
}: {
  classroomId: string;
  navigate: (r: Route) => void;
  doors: ActivityDoors;
}) {
  const t = useT();
  const [pressed, setPressed] = useState(false);
  const [layout, setLayout] = usePersistentChoice(LAYOUT_KEY, LAYOUTS, "grouped");
  const evaluationList = useEvaluations(classroomId);
  const projectList = useClassroomProjects(classroomId);
  const surveyList = useClassroomSurveys(classroomId, useSurveysOn());
  const ctx: RowContext = {
    navigate,
    evaluation: useEvaluationRowActions(classroomId, navigate),
    project: useProjectRename(classroomId),
  };
  const evaluationRows = evaluationList.data ?? [];
  const projectRows = projectList.data ?? [];
  const surveyRows = surveyList.data ?? [];
  const any = evaluationRows.some(isScheduled) || projectRows.some(isScheduled) || surveyRows.some(isScheduled);
  const scheduledOnly = pressed && any;
  // Once the filter has dropped, it stays off for the visit: a row scheduled
  // later must not bring back a filter the teacher no longer sees as on.
  useEffect(() => {
    if (!any) setPressed(false);
  }, [any]);

  const all: ClassroomRow[] = [...evaluationRows, ...projectRows, ...surveyRows];
  const rows = scheduledOnly ? all.filter(isScheduled) : all;
  const projectsFailed = projectList.isError && !githubAbsent(projectList.error);

  const tables = () => {
    if (evaluationList.isLoading) return <Skeleton className="h-40 w-full" />;
    if (evaluationList.isSuccess && all.length === 0 && !projectList.isLoading && !surveyList.isLoading) {
      return <EmptyActivities doors={doors} />;
    }
    if (layout === "all") return <AllTable rows={rows} ctx={ctx} />;
    return <GroupedTables rows={rows} ctx={ctx} />;
  };

  return (
    <div className="space-y-3">
      {all.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          {any ? (
            <ToggleChip
              label={t("activities.filter.scheduled")}
              pressed={scheduledOnly}
              onToggle={() => setPressed(!scheduledOnly)}
            />
          ) : null}
          {/* One row has nothing to group. */}
          {all.length < 2 ? null : (
            <Segmented
              name="activities-layout"
              label={t("activities.layout")}
              value={layout}
              onChange={setLayout}
              options={LAYOUTS.map((l) => ({ value: l, label: t(`activities.layout.${l}`) }))}
            />
          )}
        </div>
      ) : null}
      <div className="space-y-8">
        {/* A failed read still says so, filter or not. */}
        {evaluationList.isError ? (
          <Section id="classroom-evaluations" icon={ClipboardList} title={t("eval.title")}>
            <QueryError title={t("eval.notFound")} query={evaluationList} />
          </Section>
        ) : null}
        {tables()}
        {projectsFailed ? <QueryError title={t("project.loadFailed")} query={projectList} /> : null}
        {surveyList.isError ? <QueryError title={t("survey.loadFailed")} query={surveyList} /> : null}
        {projectList.isSuccess ? <ArchivedProjects classroomId={classroomId} ctx={ctx} /> : null}
      </div>
      {ctx.evaluation.layers}
      {ctx.project.layers}
    </div>
  );
}
