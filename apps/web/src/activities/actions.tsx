import { useMutation, useQueryClient } from "@tanstack/react-query";
import { GitBranch, Pencil, Square, Users } from "lucide-react";

import type { ActivitySummary, PollTeacherView, ProjectActivitySummary } from "@quiz/contracts";

import { api } from "../api";
import { useConfirm, type ConfirmOptions } from "../confirm";
import { evaluationLinkItems } from "../evaluation/common";
import { useT, type TFunction } from "../i18n";
import { useErrorToast } from "../notify";
import { activitiesKey, pollKey } from "../queryKeys";
import type { Route } from "../router";
import { Actions, IconLink, Menu, repoHref, type MenuItem } from "../ui";
import { typeOf } from "./model";

/** The confirmation of ending a poll, on its projection as in a list. */
export const endPollConfirmation = (t: TFunction): ConfirmOptions => ({
  title: t("poll.endConfirm"),
  confirmLabel: t("poll.end"),
  danger: true,
});

/**
 * Ending a poll from the Activities section (#190): the projection's own
 * confirmation (`endPollConfirmation`) and the same route. Only a poll ends from a
 * list: closing an exam expires every attempt and starts the grading, and
 * that stays on its dashboard, behind its own confirmation.
 */
export function useEndPoll(): { end: (row: ActivitySummary) => void; pending: string | null } {
  const t = useT();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const failed = useErrorToast();
  const mutation = useMutation({
    mutationFn: (id: string) =>
      api<PollTeacherView>(`/app/api/evaluations/${id}/poll/end`, { method: "POST", body: "{}" }),
    onSuccess: (data, id) => {
      qc.setQueryData(pollKey(id), data);
      void qc.invalidateQueries({ queryKey: activitiesKey });
    },
    onError: failed("activities.endFailed"),
  });
  return {
    end: (row) =>
      void (async () => {
        if (await confirm(endPollConfirmation(t))) mutation.mutate(row.id);
      })(),
    pending: mutation.isPending ? (mutation.variables ?? null) : null,
  };
}

/** A running poll: the one activity a list may end. */
export const endable = (row: ActivitySummary) => typeOf(row) === "poll" && row.state === "running";

/**
 * The overflow menu of one row, on every view: where else the activity
 * leads (the click on the row goes to its kind's `home`), and End for a
 * running poll. Always a menu, never icon buttons: its length follows the
 * state, and a row that flickers between shapes under the pointer is worse
 * than one more click (`Actions` › `menu`). A project's two repositories
 * on GitHub are links in sight on the row (M3-14h, product owner: the menu
 * of M3-14a hid them), always the same two, so nothing flickers; its one
 * place is its page (M3-12), so it has no menu; where the list offers
 * `onRename` (the classroom's projects, #804), a Rename icon button stands
 * beside the links (`Actions`: one action is a button).
 */
export function ActivityMenu({
  row,
  navigate,
  onEnd,
  onRename,
}: {
  row: ActivitySummary;
  navigate: (r: Route) => void;
  /** Only a poll ends from a list. */
  onEnd?: (row: ActivitySummary) => void;
  /** A project's "Rename", where the list renames its rows (#804). */
  onRename?: (row: ProjectActivitySummary) => void;
}) {
  const t = useT();
  // A survey's moves are on its page (ADR-153); its classroom's row has the page's menu (`SurveyRowMenu`).
  if (row.kind === "survey") return null;
  if (row.kind === "project") {
    if (!onRename) return <ProjectRepoLinks row={row} />;
    return (
      <span className="inline-flex items-center">
        <ProjectRepoLinks row={row} />
        <Actions
          label={t("live.row.actions", { name: row.title })}
          items={[{ label: t("common.rename"), icon: Pencil, onSelect: () => onRename(row) }]}
        />
      </span>
    );
  }
  const items: MenuItem[] = [
    ...evaluationLinkItems(row, t, navigate),
    ...(endable(row)
      ? [{ label: t("poll.end"), icon: Square, danger: true, separator: true, onSelect: () => onEnd?.(row) }]
      : []),
  ];
  return (
    // A click in the menu must not also open the row under it.
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      <Menu label={t("live.row.actions", { name: row.title })} items={items} />
    </span>
  );
}

/**
 * A project's source and distribution repositories on GitHub (F-PROJ-02,
 * staff only: the staff's lists alone carry them), as two icon links named
 * by their tooltip. While the distribution is being built its place stays
 * empty, so the rows keep their links in one column.
 */
function ProjectRepoLinks({ row }: { row: ProjectActivitySummary }) {
  const t = useT();
  return (
    <span className="touch-group inline-flex items-center gap-0.5">
      <IconLink label={t("project.source")} href={repoHref(row.source.fullName)}>
        <GitBranch />
      </IconLink>
      {row.distribution ? (
        <IconLink label={t("project.distribution")} href={repoHref(row.distribution.fullName)}>
          <Users />
        </IconLink>
      ) : (
        <span className="size-8" aria-hidden />
      )}
    </span>
  );
}

