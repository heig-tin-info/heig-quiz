import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Copy, Download, FileStack, Pencil, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { EvaluationPatch, type EvaluationSummary } from "@quiz/contracts";
import { audienceAllowedFor } from "@quiz/domain";

import { api } from "../api";
import { useConfirm } from "../confirm";
import { useClassroom, useCourseRole } from "../course/parts";
import { useT } from "../i18n";
import { useErrorToast } from "../notify";
import { evaluationsKey } from "../queryKeys";
import type { Route } from "../router";
import { useStudentWorkRefusal } from "../studentWork";
import { TextFieldDialog, type MenuItem } from "../ui";
import { deleteGate, evaluationLinkItems } from "./common";
import { ExportSheet } from "./ExportSheet";
import { MakeupDialog } from "./MakeupDialog";
import { SaveAsTemplateDialog, useDuplicateErrorToast } from "./templates";
import { PullTemplateDialog } from "./templatePull";
import { useRenameEvaluation } from "./usePatch";

/**
 * "Rename" from a row's menu (#804): the title alone, without opening the
 * evaluation. The heading's own rename (`useRenameEvaluation`), so the same
 * schema, the same toast, and any state — a running exam's title changes for
 * its students as it does from the heading.
 */
function RenameEvaluationDialog({
  evaluation,
  classroomId,
  onClose,
}: {
  evaluation: Pick<EvaluationSummary, "id" | "title">;
  classroomId: string;
  onClose: () => void;
}) {
  const t = useT();
  const { rename, pending } = useRenameEvaluation(evaluation.id, classroomId);
  return (
    <TextFieldDialog
      title={t("eval.rename.of", { title: evaluation.title })}
      label={t("eval.titleLabel")}
      initial={evaluation.title}
      submitLabel={t("common.rename")}
      valid={(title) => EvaluationPatch.safeParse({ title }).success}
      submitting={pending}
      onSubmit={(title) => rename(title, onClose)}
      onClose={onClose}
    />
  );
}

/**
 * What an evaluation row of the classroom's Activities tab does besides
 * opening (`ClassroomActivities`): its overflow menu, the template pull its
 * badge opens (F-EVAL-26), and the dialogs those lead to (`layers`, drawn
 * once beside the tables). The menu is the same whichever table holds the
 * row: where else it leads, Rename (#804), Duplicate, Organise a make-up
 * (an exam's, ADR-152), Save as template
 * (never a poll's, `422 template_poll`), Export (its documents, ADR-125;
 * never a poll's, which nobody prints) and Delete, greyed out with its
 * reason where students' work (ADR-141) or the course role (ADR-068 §3)
 * does not allow it.
 */
export interface EvaluationRowActions {
  /** The row's overflow menu. */
  menuItems: (row: EvaluationSummary) => MenuItem[];
  /** Opens the template pull of the row of this id (its badge's door). */
  pull: (id: string) => void;
  /** The dialogs, drawn once beside the tables. */
  layers: ReactNode;
}

export function useEvaluationRowActions(classroomId: string, navigate: (r: Route) => void): EvaluationRowActions {
  const t = useT();
  const qc = useQueryClient();
  const confirm = useConfirm();
  /** The row whose template pull is being confirmed (F-EVAL-26). */
  const [pulling, setPulling] = useState<string | null>(null);
  /** The row being saved as a template of the course (ADR-031). */
  const [savingTemplate, setSavingTemplate] = useState<EvaluationSummary | null>(null);
  /** The row being renamed (#804). */
  const [renaming, setRenaming] = useState<EvaluationSummary | null>(null);
  /** The row whose documents are offered (ADR-125). */
  const [exporting, setExporting] = useState<EvaluationSummary | null>(null);
  /** The exam a make-up is being organised for (ADR-152). */
  const [organising, setOrganising] = useState<EvaluationSummary | null>(null);
  const classroom = useClassroom(classroomId);
  const myRole = useCourseRole(classroom.data?.course.id);

  const invalidate = () => qc.invalidateQueries({ queryKey: evaluationsKey(classroomId) });
  const duplicateFailed = useDuplicateErrorToast();
  const duplicate = useMutation({
    mutationFn: (row: EvaluationSummary) =>
      api(`/app/api/evaluations/${row.id}/duplicate`, {
        method: "POST",
        body: JSON.stringify({ title: t("eval.duplicateTitle", { title: row.title }) }),
      }),
    onSuccess: invalidate,
    onError: duplicateFailed,
  });
  const refused = useStudentWorkRefusal();
  const toastError = useErrorToast();
  const remove = useMutation({
    mutationFn: (row: EvaluationSummary) =>
      api(`/app/api/evaluations/${row.id}`, {
        method: "DELETE",
        body: JSON.stringify({ confirmTitle: row.title }),
      }),
    onSuccess: invalidate,
    // A student started it since the list was read (ADR-141): said, and the list read again.
    onError: (error) => {
      void invalidate();
      refused("evaluation", { otherwise: toastError("eval.saveFailed") })(error);
    },
  });

  const menuItems = (row: EvaluationSummary): MenuItem[] => [
    ...evaluationLinkItems(row, t, navigate),
    { label: t("common.rename"), icon: Pencil, onSelect: () => setRenaming(row) },
    { label: t("eval.duplicate"), icon: Copy, onSelect: () => duplicate.mutate(row) },
    ...(audienceAllowedFor(row.mode) ? [{ label: t("eval.makeup"), icon: CalendarPlus, onSelect: () => setOrganising(row) }] : []),
    ...(row.mode === "poll" || !classroom.data
      ? []
      : [{ label: t("templates.save"), icon: FileStack, onSelect: () => setSavingTemplate(row) }]),
    ...(row.mode === "poll" ? [] : [{ label: t("eval.export"), icon: Download, onSelect: () => setExporting(row) }]),
    {
      label: t("eval.delete"),
      icon: Trash2,
      danger: true,
      separator: true,
      ...deleteGate(row, myRole, t),
      onSelect: async () => {
        if (
          await confirm({
            title: t("eval.deleteConfirm", { name: row.title }),
            confirmLabel: t("common.delete"),
            danger: true,
          })
        ) {
          remove.mutate(row);
        }
      },
    },
  ];

  const layers = (
    <>
      {savingTemplate && classroom.data ? (
        <SaveAsTemplateDialog
          evaluationId={savingTemplate.id}
          classroomId={classroomId}
          title={savingTemplate.title}
          course={classroom.data.course}
          onClose={() => setSavingTemplate(null)}
        />
      ) : null}
      {renaming ? (
        <RenameEvaluationDialog evaluation={renaming} classroomId={classroomId} onClose={() => setRenaming(null)} />
      ) : null}
      {exporting ? (
        <ExportSheet evaluationId={exporting.id} title={exporting.title} onClose={() => setExporting(null)} />
      ) : null}
      {organising ? (
        <MakeupDialog
          source={{ id: organising.id, title: organising.title, classroomId }}
          navigate={navigate}
          onClose={() => setOrganising(null)}
        />
      ) : null}
      {pulling ? (
        <PullTemplateDialog evaluationId={pulling} classroomId={classroomId} onClose={() => setPulling(null)} />
      ) : null}
    </>
  );

  return { menuItems, pull: setPulling, layers };
}
