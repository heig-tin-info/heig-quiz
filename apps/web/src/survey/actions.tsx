import { Copy, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import type { SurveyActivitySummary, SurveyDetail } from "@quiz/contracts";

import { wordedRefusal } from "../api";
import { useConfirm } from "../confirm";
import { useClassroomOwner, useCourses } from "../course/parts";
import { useT } from "../i18n";
import { useToast } from "../notify";
import type { Navigate } from "../router";
import { FormDialog, Menu, Select, type MenuItem } from "../ui";
import { useDeleteSurvey, useDuplicateSurvey } from "./api";
import { SURVEY_REFUSAL } from "./model";

/** What the menu needs of a survey: its page's detail or its classroom's row. */
type SurveyRef = Pick<SurveyDetail, "id" | "title" | "participation"> & { classroomId: string };

/** A classroom row's survey, as `useSurveyActions` takes it. */
export const surveyRefOf = (row: SurveyActivitySummary): SurveyRef => ({
  id: row.id,
  title: row.title,
  participation: row.participation,
  classroomId: row.classroom.id,
});

/**
 * The overflow menu of a survey (ADR-153 §6, §24), on its page and on its
 * classroom's row alike: Duplicate, which asks where and opens the copy,
 * and the course owner's Delete, which asks first and says whether answers
 * go with it. `dialog` is the duplicate's, rendered by the caller;
 * `onDeleted` is where the caller goes once the survey is gone; `before`,
 * the page's, sends its last edits before the copy is made, and false
 * keeps the copy from being made.
 */
export function useSurveyActions(
  survey: SurveyRef,
  navigate: Navigate,
  { onDeleted, before }: { onDeleted?: () => void; before?: () => Promise<boolean> } = {},
): { items: MenuItem[]; dialog: ReactNode } {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const { id, classroomId } = survey;
  const owner = useClassroomOwner(classroomId);
  const [duplicating, setDuplicating] = useState(false);
  const duplicate = useDuplicateSurvey(id);
  const remove = useDeleteSurvey(id, classroomId);
  const failed = (error: unknown) => toast(wordedRefusal(error, SURVEY_REFUSAL, t), "error");

  const onDuplicate = async (target: string) => {
    if (before && !(await before())) return;
    duplicate.mutate(target === classroomId ? {} : { classroomId: target }, {
      onSuccess: (copy) => {
        setDuplicating(false);
        toast(t("survey.duplicated"), "success");
        navigate({ view: "survey", id: copy.id });
      },
      onError: failed,
    });
  };
  const onDelete = async () => {
    if (
      await confirm({
        title: t("survey.delete.confirm.title", { name: survey.title }),
        message: t(survey.participation === null ? "survey.delete.confirm.body" : "survey.delete.confirm.answers"),
        confirmLabel: t("common.delete"),
        danger: true,
      })
    ) {
      remove.mutate(undefined, {
        onSuccess: () => {
          toast(t("survey.deleted"), "success");
          onDeleted?.();
        },
        onError: failed,
      });
    }
  };

  return {
    items: [
      { label: t("survey.duplicate"), icon: Copy, onSelect: () => setDuplicating(true) },
      ...(owner === true
        ? [{ label: t("common.delete"), icon: Trash2, danger: true, separator: true, onSelect: () => void onDelete() }]
        : []),
    ],
    dialog: duplicating ? (
      <DuplicateDialog
        classroomId={classroomId}
        pending={duplicate.isPending}
        onDuplicate={(target) => void onDuplicate(target)}
        onClose={() => setDuplicating(false)}
      />
    ) : null,
  };
}

/**
 * Duplicate (§6), into this classroom — the one it opens on — or another
 * the caller holds a staff seat in (the course list's classrooms, archived
 * ones left out). The copy is a draft, its items' ids kept, no dates.
 */
function DuplicateDialog({
  classroomId,
  pending,
  onDuplicate,
  onClose,
}: {
  classroomId: string;
  pending: boolean;
  onDuplicate: (target: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const courses = useCourses();
  const rooms = (courses.data ?? []).flatMap((c) => c.classrooms.map((r) => ({ id: r.id, label: `${c.code} · ${r.name}` })));
  const [target, setTarget] = useState(classroomId);
  return (
    <FormDialog
      title={t("survey.duplicate.title")}
      submitLabel={t("survey.duplicate")}
      submitting={pending}
      canSubmit={rooms.some((r) => r.id === target)}
      onSubmit={() => onDuplicate(target)}
      onClose={onClose}
    >
      <Select label={t("survey.duplicate.classroom")} value={target} onChange={(e) => setTarget(e.target.value)} disabled={!courses.data}>
        {rooms.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      </Select>
      <p className="mt-2 text-sm text-fg-muted">{t("survey.duplicate.desc")}</p>
    </FormDialog>
  );
}

/** The "…" of a survey's row in its classroom's Activities: the page's menu (`useSurveyActions`). */
export function SurveyRowMenu({ row, navigate }: { row: SurveyActivitySummary; navigate: Navigate }) {
  const t = useT();
  const actions = useSurveyActions(surveyRefOf(row), navigate);
  return (
    // A click in the menu or its dialog must not also open the row under it.
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      <Menu label={t("live.row.actions", { name: row.title })} items={actions.items} />
      {actions.dialog}
    </span>
  );
}
