import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BarChart3,
  ClipboardCheck,
  Eraser,
  MonitorPlay,
  Pencil,
  PenLine,
  Presentation,
  Send,
  Undo2,
  UserCheck,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";

import type { ResultRow, ReleaseResponse, ResultsView as ResultsPayload } from "@quiz/contracts";
import { histogramBucket, inStatistics, isPassing, type RESULTS_TABS } from "@quiz/domain";

import { api } from "../api";
import { useConfirm } from "../confirm";
import { hasCorrection } from "../evaluation/common";
import { gradingLinks } from "../grading";
import { useT } from "../i18n";
import { useErrorToast, useToast } from "../notify";
import type { Route } from "../router";
import { useSearchParam } from "../router";
import { Trail, useEvaluationCrumbs } from "../Trail";
import { useScreenCommands } from "../screenCommands";
import {
  Actions,
  Alert,
  Button,
  Card,
  Chip,
  EmptyState,
  PageError,
  PageHeader,
  PageSkeleton,
  QueryError,
  RelativeTime,
  Skeleton,
  Tabs,
  type MenuItem,
} from "../ui";
import { ByQuestionView, isNotOver } from "./ByQuestionView";
import { ContestationLine } from "../contestation/ContestationLine";
import { ExportButton } from "./ExportButton";
import { GradeTable, useGradeSort } from "./GradeTable";
import { bucketLabel, Histogram } from "../charts/Histogram";
import { StudentCopy } from "./StudentCopy";
import { GradeStats } from "../charts/GradeStats";
import { Summary } from "../charts/Summary";
import { useIsCourseOwner } from "../course/parts";
import { evaluationKey, resultsKey, resultsViewKey } from "../queryKeys";
import { useEvaluation, useResultsByQuestion } from "../evaluation/api";
import { MakeupLeakNote } from "../evaluation/audience";
import { ExcuseDialog } from "../gradebook/dialogs";
import { PaperEntryDialog } from "../paper/PaperEntryDialog";
import { useStaffWrites } from "../gradebook/useStaffWrites";
import { StaffRowsSwitch, useStaffRows } from "../staffRows";

type Tab = (typeof RESULTS_TABS)[number];

const NO_ROWS: ResultRow[] = [];

/**
 * The results of one evaluation (F-RES-01 to F-RES-03).
 *
 * The ONE primary action is publishing: everything else on the page is a
 * reading. The export is a secondary link, withdrawing a publication lives
 * in the overflow menu as a destructive item, and both the publication and
 * its withdrawal name the evaluation in their confirmation — a teacher with
 * four tabs open must be told WHICH class is about to see its grades.
 *
 * A student's row has a menu of its own (#969): excuse them, so their grade
 * counts in no mean — the gradebook's `excused` mark, written through the
 * gradebook's route and read back by the results' join.
 */
export function ResultsView({
  evaluationId,
  navigate,
}: {
  evaluationId: string;
  navigate: (r: Route) => void;
}) {
  const t = useT();
  const toast = useToast();
  const toastError = useErrorToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [tabParam, setTab] = useSearchParam("tab", "students");
  const tab: Tab = tabParam === "questions" ? "questions" : "students";
  const [releasing, setReleasing] = useState(false);
  /** The student's copy open over the table, by attempt, in the URL. */
  const [copyId, setCopyId] = useSearchParam("copy", "");
  /** The histogram bar the table is filtered to, by its lower bound, in the URL. */
  const [bucketParam, setBucketParam] = useSearchParam("bucket", "");

  const results = useQuery<ResultsPayload>({
    queryKey: resultsViewKey(evaluationId),
    queryFn: () => api(`/app/api/evaluations/${evaluationId}/results`),
  });

  const byQuestion = useResultsByQuestion(evaluationId, { enabled: tab === "questions" });

  const release = useMutation<ReleaseResponse, unknown, boolean>({
    mutationFn: (on) =>
      api(`/app/api/evaluations/${evaluationId}/${on ? "release" : "unrelease"}`, {
        method: "POST",
        body: JSON.stringify(on ? { confirm: true } : {}),
      }),
    onSuccess: (_data, on) => {
      void qc.invalidateQueries({ queryKey: resultsKey(evaluationId) });
      void qc.invalidateQueries({ queryKey: evaluationKey(evaluationId) });
      toast(t(on ? "results.release.done" : "results.unrelease.done"), "success");
    },
    onError: toastError("results.release.failed"),
    onSettled: () => setReleasing(false),
  });

  const view = results.data;
  const title = view?.title ?? "";

  /**
   * The histogram bar the URL names, if any, and the rows it counts: the
   * class, excused students left out, as `resultsView` (api, results service)
   * builds the histogram — the one rule `inStatistics`.
   */
  const bucket = view?.stats.histogram.find((b) => String(b.bucket) === bucketParam)?.bucket ?? null;
  /** A teacher's own walk is a row only when the switch shows it, hidden by default (ADR-018, amended 2026-11-17). */
  const staffRows = useStaffRows("results", view?.rows ?? NO_ROWS);
  const rows = useMemo(() => {
    const all = staffRows.visible;
    return bucket === null ? all : all.filter((r) => inStatistics(r) && histogramBucket(r.grade) === bucket);
  }, [staffRows.visible, bucket]);
  const table = useGradeSort(rows);
  /** The open copy, and ↑ / ↓ through the table's attempts in the order on screen. */
  const copy = useMemo(() => {
    const order = table.sorted.flatMap((r) => (r.attemptId === null ? [] : [{ ...r, attemptId: r.attemptId }]));
    const at = order.findIndex((r) => r.attemptId === copyId);
    if (at < 0) return null;
    const step = (delta: number) => {
      const next = order[at + delta];
      return next === undefined ? undefined : () => setCopyId(next.attemptId);
    };
    return { row: order[at]!, prev: step(-1), next: step(1) };
  }, [table.sorted, copyId, setCopyId]);

  const ask = async (on: boolean) => {
    // ADR-152 §4: released with the key, the questions an open make-up still asks are shown.
    const leaked = on && evaluation.data?.evaluation.feedbackPolicy.showKey ? evaluation.data.openMakeups : [];
    const ok = await confirm({
      title: t(on ? "results.release.confirm.title" : "results.unrelease.confirm.title", { title }),
      message: (
        <>
          {t(on ? "results.release.confirm.body" : "results.unrelease.confirm.body")}
          <MakeupLeakNote makeups={leaked} className="mt-2" />
        </>
      ),
      confirmLabel: t(on ? "results.release.confirm.ok" : "results.unrelease.confirm.ok"),
      danger: !on,
    });
    if (!ok) return;
    setReleasing(true);
    release.mutate(on);
  };

  /**
   * The evaluation, for one thing only: which classroom to go back to. It is
   * an aid, never an error state — the results render perfectly well without
   * it, and the eyebrow simply stays a label until it arrives.
   */
  const evaluation = useEvaluation(evaluationId, { retry: false });
  const classroomId = evaluation.data?.evaluation.classroomId ?? null;
  const crumbs = useEvaluationCrumbs(classroomId, evaluationId, evaluation.data?.evaluation.title);
  // The correction exists once the evaluation is over, or once an exercise's
  // correction is published (ADR-050): `hasCorrection` is the server's own
  // `not_over` rule (`isDebriefOpen`, @quiz/domain), and the evaluation is
  // already here — no by-question fetch just to decide a button.
  const presentable =
    evaluation.data !== undefined && hasCorrection(evaluation.data.evaluation) && (view?.items.length ?? 0) > 0;

  // Releasing and withdrawing are a course owner's (ADR-068): an assistant
  // reads and grades, and is offered neither. Not known yet is not an owner.
  const isOwner = useIsCourseOwner(evaluation.data?.courseId);

  /**
   * The excuse (#969), a gradebook mark on this evaluation's column: offered
   * once the classroom is known, on a student's row (never a teacher's own
   * walk). The server decides who may: over a released grade, an owner.
   */
  const marks = useStaffWrites(classroomId ?? "");
  const [excusing, setExcusing] = useState<ResultRow | null>(null);
  const markColumn = { kind: "evaluation" as const, activityId: evaluationId, title };
  const markStudent = (row: ResultRow) => ({ enrollmentId: row.enrollmentId, name: row.displayName });
  const refreshResults = () => void qc.invalidateQueries({ queryKey: resultsKey(evaluationId) });
  // ADR-125 §17: an exam that has run, prints and is not released takes a paper copy.
  const paperOpen = evaluation.data?.exports.paper === null;
  const [paperFor, setPaperFor] = useState<ResultRow | null>(null);
  const rowActions = (row: ResultRow): MenuItem[] => {
    if (row.staff) return [];
    const paper: MenuItem[] = paperOpen ? [{ label: t("paper.enter"), icon: PenLine, onSelect: () => setPaperFor(row) }] : [];
    if (row.excused === null) {
      return [...paper, { label: t("results.excuse"), icon: UserCheck, onSelect: () => setExcusing(row) }];
    }
    return [
      ...paper,
      { label: t("results.excuse.edit"), icon: Pencil, onSelect: () => setExcusing(row) },
      {
        label: t("results.excuse.clear"),
        icon: Eraser,
        separator: true,
        onSelect: () =>
          void marks.attempt(() => marks.writes.clearMark(markColumn, row.enrollmentId)).then((ok) => ok && refreshResults()),
      },
    ];
  };

  const links = gradingLinks(evaluationId);
  useScreenCommands([
    {
      id: "results:grading",
      effect: "none",
      label: t("palette.openGrading"),
      icon: ClipboardCheck,
      group: "navigate",
      run: () => navigate(links.grading),
    },
    ...(isOwner
      ? [
          {
            id: "results:release",
            effect: "write" as const,
            label: t(view?.released ? "results.release.again" : "results.release"),
            icon: Send,
            group: "action" as const,
            run: () => void ask(true),
          },
        ]
      : []),
  ]);

  if (results.isLoading) {
    return <PageSkeleton body="summary-and-block" />;
  }
  if (results.isError || !view) {
    return (
      <PageError title={t("results.loadFailed")} query={results} />
    );
  }
  /** The CLASS: a teacher's own test walk is a row of the table and not one of its students (ADR-018). */
  const classRows = view.rows.filter((r) => !r.staff);
  /** The rows the statistics count: the class, an excused student left out (#969). */
  const countedRows = view.rows.filter(inStatistics);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={
          <Trail navigate={navigate} items={[...crumbs, { label: t("results.title") }]} />
        }
        title={t("results.title")}
        help="results"
        description={
          view.released && view.releasedAt
            ? (
              <>
                {t("results.released")} <RelativeTime iso={view.releasedAt} />
              </>
            )
            : t("results.notReleased")
        }
        actions={
          <>
            <ExportButton evaluationId={evaluationId} />
            {/* As the evaluation's own page offers it. */}
            <Button variant="secondary" onClick={() => navigate({ view: "live", id: evaluationId })}>
              <MonitorPlay /> {t("eval.dashboard")}
            </Button>
            <Button variant="secondary" onClick={() => navigate(links.grading)}>
              <ClipboardCheck /> {t("results.grading")}
            </Button>
            {presentable ? (
              // The Questions tab on a beamer, for the correction in class.
              <Button variant="secondary" onClick={() => navigate({ view: "correction", evaluationId })}>
                <Presentation /> {t("results.present")}
              </Button>
            ) : null}
            {isOwner ? (
              <Button onClick={() => void ask(true)} loading={releasing}>
                <Send /> {t(view.released ? "results.release.again" : "results.release")}
              </Button>
            ) : null}
          </>
        }
        menu={
          view.released && isOwner ? (
            // One action, so one icon button: `Actions` is what turns a
            // single-item overflow menu into the thing it always was.
            <Actions
              label={t("common.actions")}
              items={[
                {
                  label: t("results.unrelease"),
                  icon: Undo2,
                  danger: true,
                  onSelect: () => void ask(false),
                },
              ]}
            />
          ) : null
        }
      />

      {/* ADR-139: the open contestations (they outlive an unrelease), and a released exam's window. */}
      <ContestationLine
        path={`/app/api/evaluations/${evaluationId}/contestation-window`}
        closesAt={view.contestationClosesAt}
        applies={view.contestationApplies}
        open={view.openContestations}
        isOwner={isOwner}
        onChanged={() => {
          void qc.invalidateQueries({ queryKey: resultsKey(evaluationId) });
          void qc.invalidateQueries({ queryKey: evaluationKey(evaluationId) });
        }}
        onOpenContested={() => navigate({ view: "grading", evaluationId, filter: "contested" })}
      />

      {view.modifiedAfterRelease ? (
        <Alert tone="warning" icon={AlertTriangle} title={t("results.modified")}>
          {t("results.modifiedBody")}
        </Alert>
      ) : null}

      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        label={t("results.title")}
        items={[
          {
            value: "students",
            label: t("results.tab.students"),
            icon: Users,
            count: classRows.length,
          },
          {
            value: "questions",
            label: t("results.tab.questions"),
            icon: BarChart3,
            count: view.items.length,
          },
        ]}
      />

      {tab === "students" ? (
        view.rows.length === 0 ? (
          <Card>
            <EmptyState icon={Users} title={t("results.empty.title")}>
              {t("results.empty.body")}
            </EmptyState>
          </Card>
        ) : (
          <div className="space-y-6">
            <Summary
              title={t("results.histogram.title")}
              chart={
                <Histogram
                  buckets={view.stats.histogram}
                  className="h-40 lg:h-56"
                  selected={bucket}
                  onSelect={(b) => setBucketParam(b === bucket ? "" : String(b))}
                />
              }
              stats={
                <GradeStats
                  description={view.stats}
                  countLabel={t("results.stat.students", { n: view.stats.count })}
                  passing={countedRows.filter((r) => isPassing(r.grade)).length}
                  total={countedRows.length}
                />
              }
            />
            <div className="space-y-2">
              {bucket === null && !staffRows.present ? null : (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {bucket === null ? null : (
                    <Chip
                      label={t("results.filter.bucket", { range: bucketLabel(bucket) })}
                      remove={t("results.filter.clear")}
                      onRemove={() => setBucketParam("")}
                    />
                  )}
                  {/* Rows only: the histogram and the figures above are the class's whatever it says. */}
                  <div className="ml-auto">
                    <StaffRowsSwitch rows={staffRows} />
                  </div>
                </div>
              )}
              <GradeTable
                table={table}
                openId={copy ? copyId : null}
                onOpen={setCopyId}
                // Once released, an excuse over a grade is an owner's (ADR-068): an assistant is not offered it.
                actions={classroomId === null || (view.released && !isOwner) ? undefined : rowActions}
              />
            </div>
            {/* ADR-122: the practice after the due date, counted apart — in no row, no figure above. */}
            {view.practisedCount ? (
              <p className="text-[13px] text-fg-muted">
                {view.practisedCount === 1
                  ? t("results.practised.one")
                  : t("results.practised", { n: view.practisedCount })}
              </p>
            ) : null}
            {paperFor ? (
              <PaperEntryDialog
                evaluationId={evaluationId}
                userId={paperFor.userId}
                name={paperFor.displayName}
                onClose={() => setPaperFor(null)}
                onStart={(date, variant) =>
                  navigate({ view: "paperEntry", evaluationId, user: paperFor.userId, date, variant })
                }
              />
            ) : null}
            {excusing ? (
              <ExcuseDialog
                student={excusing.displayName}
                comment={excusing.excused?.comment ?? null}
                submitting={marks.writes.pending}
                onClose={() => setExcusing(null)}
                onSubmit={async (mark) => {
                  if (!(await marks.putMark(markColumn, markStudent(excusing), mark))) return;
                  setExcusing(null);
                  refreshResults();
                }}
              />
            ) : null}
            {copy ? (
              <StudentCopy
                evaluationId={evaluationId}
                row={copy.row}
                items={view.items}
                onClose={() => setCopyId("")}
                onMove={{ prev: copy.prev, next: copy.next }}
                navigate={navigate}
              />
            ) : null}
          </div>
        )
      ) : byQuestion.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : byQuestion.isError ? (
        <QueryError
          title={t("results.loadFailed")}
          // Before the close the server refuses (ADR-033): say so in the
          // reader's language, never in the server's.
          error={isNotOver(byQuestion.error) ? null : byQuestion.error}
          onRetry={() => void byQuestion.refetch()}
          retrying={byQuestion.isFetching}
          fallback={t(isNotOver(byQuestion.error) ? "results.byQuestion.notOver" : "error.server")}
        />
      ) : (
        <ByQuestionView questions={byQuestion.data ?? []} />
      )}
    </div>
  );
}
