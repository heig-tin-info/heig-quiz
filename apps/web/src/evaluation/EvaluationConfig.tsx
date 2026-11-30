import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CalendarClock,
  CalendarPlus,
  ClipboardCheck,
  Copy,
  Download,
  Eye,
  FileStack,
  FileText,
  MonitorPlay,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useState } from "react";

import { audienceAllowedFor, EVALUATION_STEPS, isEvaluationOver, itemListLock } from "@quiz/domain";

import { api } from "../api";
import { useConfirm } from "../confirm";
import { gradingLinks } from "../grading";
import { useT, type Dict } from "../i18n";
import { useErrorToast, useToast } from "../notify";
import type { Route } from "../router";
import { routeToPath, useSearchParam } from "../router";
import { Trail, useEvaluationCrumbs } from "../Trail";
import { enterStudentView } from "../studentView";
import { studentWorkIn, useStudentWorkRefusal } from "../studentWork";
import {
  Alert,
  Badge,
  Button,
  cx,
  EditableTitle,
  FormError,
  isoDateTime,
  Menu,
  PageError,
  PageHeader,
  PageSkeleton,
  pageBox,
  TabPanel,
  Tabs,
  useNow,
} from "../ui";
import { deleteGate, evaluationBadgeLabel, scheduleFactsOf, schedulingPhase, stateStyle, type SchedulingPhase } from "./common";
import { evaluationTarget } from "./editTarget";
import { ExportSheet } from "./ExportSheet";
import { useItemPane } from "./ItemPreview";
import { MakeupDialog } from "./MakeupDialog";
import { AudienceCount } from "./audience";
import { ItemsStep } from "./ItemsStep";
import { LaunchStep } from "./LaunchStep";
import { missingTiming, TIMING_FIELD_ID } from "./timing";
import { TimingStep } from "./TimingStep";
import { SaveAsTemplateDialog, useDuplicateErrorToast } from "./templates";
import { useConfigPatch, useRenameEvaluation } from "./usePatch";
import { evaluationKey, evaluationsKey } from "../queryKeys";
import { useClassroom, useCourseRole } from "../course/parts";
import { useEvaluation } from "./api";

/**
 * The three-screen configuration of docs/spec/08 §8.2: choose the questions,
 * set the time, start. They are tabs and not a wizard with a locked order — a
 * teacher preparing next week's quiz opens it six times and lands on the step
 * they left, which a wizard would make them walk through again. The step
 * lives in `?step=`, so that reload keeps it and a link can point at it.
 *
 * The one primary action belongs to the STEP, never to the page HEADER: "Add
 * questions" on the first, the clock mode on the second, "Open the waiting room" on
 * the third. The header therefore holds no primary at all — a breadcrumb, the
 * title (which renames itself in place), the state, the help and the overflow
 * menu. The foot of the frame carries the way FORWARD, which names the step it
 * leads to; on Launch it carries only the way back, because the primary there
 * is the launch itself.
 *
 * The header used to carry two more buttons and both are gone. "Preview as
 * student" opened a read-only sheet of the whole evaluation; "View as student"
 * walked the real thing. The second is now the `Teacher | Student` switch of
 * the application frame (ADR-018's addendum), reachable from every page
 * instead of this one, and with it gone the read-only sheet was the lesser
 * half of a pair that no longer exists. "Preview" came back (issue #75,
 * ADR-018's fourth addendum) as a different thing: a stateless walk of the
 * whole evaluation, in a tab of its own, answerable and graded at the end.
 */

type Step = (typeof EVALUATION_STEPS)[number];

function isStep(value: string): value is Step {
  return (EVALUATION_STEPS as readonly string[]).includes(value);
}

/** What the steps before Launch say of a dated draft nobody scheduled, by its phase (#857, #921). */
const SCHEDULING_HINT: Record<SchedulingPhase, { title: keyof Dict; body: keyof Dict }> = {
  toSchedule: { title: "eval.unscheduled.title", body: "eval.unscheduled.body" },
  missed: { title: "eval.missed.title", body: "eval.missed.body" },
  over: { title: "eval.missedOver.title", body: "eval.missedOver.body" },
};

export function EvaluationConfig({ id, navigate }: { id: string; navigate: (r: Route) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();
  const toastError = useErrorToast();
  const [rawStep, setStep] = useSearchParam("step", "questions");
  const step: Step = isStep(rawStep) ? rawStep : "questions";
  /** The teacher tried "Go to launch" with the timing incomplete (#76). */
  const [timingChecked, setTimingChecked] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  /** The export sheet is open (ADR-125). */
  const [exporting, setExporting] = useState(false);
  /** The make-up dialog is open (ADR-152). */
  const [organising, setOrganising] = useState(false);
  const pane = useItemPane();
  const now = useNow();

  const detail = useEvaluation(id);
  const patch = useConfigPatch(evaluationTarget(id));
  const classroomId = detail.data?.evaluation.classroomId ?? null;
  const { rename } = useRenameEvaluation(id, classroomId);
  const crumbs = useEvaluationCrumbs(classroomId, id, detail.data?.evaluation.title);
  const classroom = useClassroom(classroomId);
  const myRole = useCourseRole(detail.data?.courseId);

  const duplicateFailed = useDuplicateErrorToast();
  const duplicate = useMutation({
    mutationFn: (title: string) =>
      api<{ id: string }>(`/app/api/evaluations/${id}/duplicate`, {
        method: "POST",
        body: JSON.stringify({ title }),
      }),
    onSuccess: async (row) => {
      if (classroomId) await qc.invalidateQueries({ queryKey: evaluationsKey(classroomId) });
      navigate({ view: "evaluation", id: row.id });
    },
    onError: duplicateFailed,
  });
  /** The teacher throws away their own staff test so they can walk it again. */
  const resetAttempt = useMutation({
    mutationFn: () => api(`/app/api/evaluations/${id}/attempt`, { method: "DELETE" }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: evaluationKey(id) });
      toast(t("eval.resetAttempt.done"), "success");
    },
    onError: toastError("eval.resetAttempt.failed"),
  });

  const refused = useStudentWorkRefusal();
  const remove = useMutation({
    mutationFn: (confirmTitle: string) =>
      api(`/app/api/evaluations/${id}`, {
        method: "DELETE",
        body: JSON.stringify({ confirmTitle }),
      }),
    onSuccess: async () => {
      if (classroomId) {
        await qc.invalidateQueries({ queryKey: evaluationsKey(classroomId) });
        navigate({ view: "classroom", id: classroomId });
      } else {
        navigate({ view: "home" });
      }
    },
    // A student started it since the page was read (ADR-141): said, and the page read again.
    onError: (error) => {
      void qc.invalidateQueries({ queryKey: evaluationKey(id) });
      refused("evaluation", { otherwise: () => {} })(error);
    },
  });

  // A wide route (`WIDE` in App.tsx): the page draws its own box, which the
  // preview docked beside the question list widens (`useItemPane`).
  if (detail.isLoading) {
    return (
      <div style={pageBox(null)}>
        <PageSkeleton header="title-and-bar" />
      </div>
    );
  }
  if (detail.isError || !detail.data) {
    return (
      <div style={pageBox(null)}>
      <PageError title={t("eval.notFound")} query={detail} />
      </div>
    );
  }

  const data = detail.data;
  const evaluation = data.evaluation;
  const links = gradingLinks(id);
  const self = data.self;
  const scheduleFacts = scheduleFactsOf(evaluation);
  const phase = schedulingPhase(scheduleFacts, now);

  /*
   * The title, renamed from the heading itself. The same `PATCH` every other
   * control of the screen sends, and the same schema the route validates —
   * a title trimmed to nothing, or longer than the column, never leaves the
   * browser. `title` is one of the few fields the server still accepts once a
   * student has started (SAFE_FIELDS), so the affordance stays on a frozen
   * evaluation: what is frozen there is the structure, not its name.
   */
  /*
   * "Go to launch" is where an incomplete timing is caught (#76), not the
   * launch button two screens later: the teacher stays on the step that
   * holds the missing field, every such field is marked with what to enter,
   * and the focus lands on the first one. The server applies the same rule
   * (`missingTimingFields`) when it refuses to open the waiting room.
   */
  const goToLaunch = () => {
    // Only an evaluation still to be opened has something to fix here; a
    // live or closed one goes to its launch step, which then leads to the
    // dashboard.
    const opening = evaluation.state === "draft" || evaluation.state === "scheduled";
    const missing = opening ? missingTiming(evaluation) : [];
    if (missing.length === 0) {
      setStep("launch");
      return;
    }
    setTimingChecked(true);
    document.getElementById(TIMING_FIELD_ID[missing[0]!])?.focus();
  };

  /**
   * `noopener`, like every other `target="_blank"`: the preview needs nothing
   * from this page, and this page keeps its own state (the step, a half-typed
   * field) while the teacher walks the quiz in the other tab.
   */
  const openPreview = () => {
    window.open(routeToPath({ view: "evaluationPreview", id }), "_blank", "noopener");
  };

  /*
   * "Open my copy" (ADR-018, amended 2026-11-17): the teacher's own walk,
   * read where a student reads theirs, the feedback page in the student
   * view. Its way back is this page; the feedback page also offers the
   * class's results. Only with a staff seat and an attempt of it.
   */
  const ownAttempt = self.staffSeat ? self.attemptId : null;
  const openMyCopy = (attemptId: string) => {
    enterStudentView({ view: "evaluation", id });
    navigate({ view: "feedback", attemptId });
  };


  return (
    <div className="w-full space-y-6" style={pane.box(step === "questions")}>
      <PageHeader
        eyebrow={
          classroomId ? (
            <Trail navigate={navigate} items={crumbs} />
          ) : null
        }
        title={
          <span className="flex flex-wrap items-baseline gap-3">
            <EditableTitle
              value={evaluation.title}
              onSave={rename}
              editLabel={t("eval.rename.of", { title: evaluation.title })}
              inputLabel={t("eval.titleLabel")}
            />
            <Badge {...stateStyle(evaluation.state)}>{evaluationBadgeLabel(scheduleFacts, t)}</Badge>
            {/* ADR-152: sat by some students only, as on its list row. */}
            {data.audience === null ? null : <AudienceCount count={data.audience.length} />}
          </span>
        }
        help="evaluation"
        actions={
          <>
            {/* Issue #75: walk the whole evaluation as a student, statelessly,
                in any state — in a new tab, so this page stays open to be
                edited while the preview runs. Secondary: the primary belongs
                to the step, never to the header. */}
            <Button variant="secondary" onClick={openPreview}>
              <Eye /> {t("eval.preview")}
            </Button>
            {ownAttempt === null ? null : (
              <Button variant="secondary" onClick={() => openMyCopy(ownAttempt)}>
                <FileText /> {t("eval.openMyCopy")}
              </Button>
            )}
            {/* WP10: once it is closed, the correction is where this screen
                leads — the configuration is history at that point. */}
            {isEvaluationOver(evaluation.state) ? (
              <Button variant="secondary" onClick={() => navigate(links.grading)}>
                <ClipboardCheck /> {t("eval.grading")}
              </Button>
            ) : null}
          </>
        }
        menu={
          <Menu
            label={t("common.actions")}
            items={[
              ...(isEvaluationOver(evaluation.state)
                ? [
                    {
                      label: t("eval.results"),
                      icon: BarChart3,
                      onSelect: () => navigate(links.results),
                    },
                  ]
                : []),
              {
                label: t("eval.dashboard"),
                icon: MonitorPlay,
                onSelect: () => navigate({ view: "live", id }),
              },
              {
                label: t("eval.duplicate"),
                icon: Copy,
                onSelect: () =>
                  duplicate.mutate(t("eval.duplicateTitle", { title: evaluation.title })),
              },
              // ADR-152: a make-up of an exam, in its classroom; secondary, so a menu item.
              ...(audienceAllowedFor(evaluation.mode) && classroomId
                ? [{ label: t("eval.makeup"), icon: CalendarPlus, onSelect: () => setOrganising(true) }]
                : []),
              // ADR-125: the hand-out and the statement with key; a poll is never printed.
              ...(evaluation.mode === "poll"
                ? []
                : [{ label: t("eval.export"), icon: Download, onSelect: () => setExporting(true) }]),
              // ADR-031: keep this evaluation at the course level, for every
              // classroom of the course to start from.
              ...(classroom.data
                ? [
                    {
                      label: t("templates.save"),
                      icon: FileStack,
                      onSelect: () => setSavingTemplate(true),
                    },
                  ]
                : []),
              /*
               * The teacher's own test attempt, thrown away so the walk can
               * be done again (ADR-018). It only exists when there is one,
               * and it lives in the overflow beside the other destructive
               * item rather than as a fourth button in the header: the
               * action tiers of DESIGN.md allow three secondaries, and the
               * red of a destructive action belongs to the dialog it opens.
               */
              ...(self.attemptId !== null && self.staffSeat
                ? [
                    {
                      label: t("eval.resetAttempt"),
                      icon: RotateCcw,
                      danger: true,
                      separator: true,
                      onSelect: async () => {
                        if (
                          await confirm({
                            title: t("eval.resetAttempt.title"),
                            message: t("eval.resetAttempt.message"),
                            confirmLabel: t("eval.resetAttempt.confirm"),
                            danger: true,
                          })
                        ) {
                          resetAttempt.mutate();
                        }
                      },
                    },
                  ]
                : []),
              {
                label: t("eval.delete"),
                icon: Trash2,
                danger: true,
                separator: self.attemptId === null || !self.staffSeat,
                // Students' work refuses it to everyone (ADR-141), then the role decides (ADR-068 §3).
                ...deleteGate(data, myRole, t),
                onSelect: async () => {
                  if (
                    await confirm({
                      title: t("eval.deleteConfirm", { name: evaluation.title }),
                      confirmLabel: t("common.delete"),
                      danger: true,
                    })
                  ) {
                    remove.mutate(evaluation.title);
                  }
                },
              },
            ]}
          />
        }
      />

      <Tabs
        value={step}
        onChange={(v) => setStep(v)}
        label={t("eval.step.of", { n: 3 })}
        idPrefix="eval-step"
        items={[
          { value: "questions", label: t("eval.step.questions"), count: data.items.length },
          { value: "timing", label: t("eval.step.timing") },
          { value: "launch", label: t("eval.step.launch") },
        ]}
      />

      {/*
       * A Scheduled draft with its dates set is still a draft (#857): it
       * opens by itself only once scheduled, and did not open if its date
       * passed (#921). Said on the steps before Launch, without a button:
       * the step frame's own "Go to Launch" is the way there, and Launch's
       * primary stays its one action.
       */}
      {step !== "launch" && phase ? (
        <Alert icon={CalendarClock} title={t(SCHEDULING_HINT[phase].title)}>
          {t(SCHEDULING_HINT[phase].body, { date: isoDateTime(evaluation.opensAt!) })}
        </Alert>
      ) : null}

      <FormError error={studentWorkIn(remove.error) ? null : remove.error} title={t("eval.saveFailed")} />

      <TabPanel idPrefix="eval-step" value={step}>
        {step === "questions" ? (
          <ItemsStep
            target={evaluationTarget(id)}
            detail={data}
            // The server's rule (issue #79): frozen once a student has an
            // attempt OR once the evaluation has been opened.
            lock={itemListLock(evaluation.state, data.attemptCount)}
            navigate={navigate}
            pane={pane}
          />
        ) : step === "timing" ? (
          <TimingStep
            detail={data}
            patch={patch}
            showMissing={timingChecked}
            onOpenDashboard={() => navigate({ view: "live", id })}
          />
        ) : (
          <LaunchStep detail={data} navigate={navigate} onStep={setStep} />
        )}
      </TabPanel>

      {/*
       * The two buttons NAME the step they lead to. "Next" and "Back" said
       * only that there was one more screen; a teacher who came back to a
       * half-configured quiz had to read the tab strip to find out which. The
       * forward one is the primary of the step frame and the backward one is
       * always secondary — on Launch the primary belongs to the launch action
       * itself, so the frame keeps only the way back.
       */}
      <div className={cx("flex gap-2", step === "questions" ? "justify-end" : "justify-between")}>
        {step === "questions" ? null : (
          <Button
            variant="secondary"
            onClick={() => setStep(step === "timing" ? "questions" : "timing")}
          >
            <ArrowLeft />
            {step === "timing" ? t("eval.backTo.questions") : t("eval.backTo.timing")}
          </Button>
        )}
        {step === "launch" ? null : (
          <Button onClick={() => (step === "questions" ? setStep("timing") : goToLaunch())}>
            {step === "questions" ? t("eval.goTo.timing") : t("eval.goTo.launch")}
            <ArrowRight />
          </Button>
        )}
      </div>

      {savingTemplate && classroom.data && classroomId ? (
        <SaveAsTemplateDialog
          evaluationId={id}
          classroomId={classroomId}
          title={evaluation.title}
          course={classroom.data.course}
          onClose={() => setSavingTemplate(false)}
        />
      ) : null}
      {exporting ? <ExportSheet evaluationId={id} title={evaluation.title} onClose={() => setExporting(false)} /> : null}
      {organising && classroomId ? (
        <MakeupDialog
          source={{ id, title: evaluation.title, classroomId }}
          navigate={navigate}
          onClose={() => setOrganising(false)}
        />
      ) : null}
    </div>
  );
}
