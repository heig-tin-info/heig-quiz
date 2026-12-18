import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { TransitionRefusal, type DashboardRow } from "@quiz/contracts";

import { ApiError, api } from "../api";
import { useConfirm } from "../confirm";
import { useT } from "../i18n";
import { useErrorToast, useToast } from "../notify";
import { dashboardKey, evaluationKey } from "../queryKeys";
import type { LiveControls } from "./LiveHeader";
import type { LiveToggles } from "./toggles";

/** The class and row actions share a refresh of the current grid and evaluation (F-LIVE-11). */
export function useLiveControls(
  id: string,
  toggles: LiveToggles,
  canPause: boolean,
  extendUntil: LiveControls["extendUntil"],
) {
  const t = useT();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const toastError = useErrorToast();
  const toast = useToast();

  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: dashboardKey(id, toggles.answers, toggles.results) });
    void qc.invalidateQueries({ queryKey: evaluationKey(id) });
  }, [qc, id, toggles.answers, toggles.results]);

  const control = useMutation({
    mutationFn: (v: { path: string; body?: unknown }) =>
      api(`/app/api/evaluations/${id}/${v.path}`, {
        method: "POST",
        body: JSON.stringify(v.body ?? {}),
      }),
    onSuccess: refresh,
    // A refused control (a 409 illegal transition, a lost session) must say
    // so: a silent failure is a button that "has no effect" (#77). A start
    // past the common end (#178) says what to press instead: the timing is
    // locked in the waiting room, the extension is not.
    onError: (error) =>
      error instanceof ApiError &&
      TransitionRefusal.safeParse(error.body).data?.reason === "closes_at_past"
        ? toast(t("live.closesAtPast"), "error")
        : toastError("live.controlFailed")(error),
  });
  const { mutate: mutateAttempt } = useMutation({
    mutationFn: (v: { attemptId: string; action: "close" | "reopen" }) =>
      api(`/app/api/evaluations/${id}/attempts/${v.attemptId}/${v.action}`, {
        method: "POST",
        body: JSON.stringify({}),
      }),
    onSuccess: refresh,
    onError: toastError("live.controlFailed"),
  });

  /**
   * Closing and reopening ONE student are the two row actions that change
   * somebody else's exam, so they ask first — the same rule as closing the
   * whole evaluation, and the reason `window.confirm` is banned.
   */
  const confirmAttempt = useCallback(
    (row: DashboardRow, action: "close" | "reopen", name: string) => {
      if (row.attemptId === null) return;
      const attemptId = row.attemptId;
      void (async () => {
        if (
          await confirm({
            title: t(action === "close" ? "live.row.closeConfirm" : "live.row.reopenConfirm", {
              name,
            }),
            confirmLabel: t(action === "close" ? "live.row.close" : "live.row.reopen"),
            danger: action === "close",
          })
        ) {
          mutateAttempt({ attemptId, action });
        }
      })();
    },
    [confirm, t, mutateAttempt],
  );

  const controls: LiveControls = {
    busy: control.isPending,
    canPause,
    start: () => control.mutate({ path: "start", body: { confirm: true } }),
    pause: () => control.mutate({ path: "pause" }),
    resume: () => control.mutate({ path: "resume" }),
    extend: (minutes) => control.mutate({ path: "extend", body: { minutes, scope: "all" } }),
    extendUntil,
    close: () => {
      void (async () => {
        if (
          await confirm({
            title: t("live.closeAllConfirm"),
            confirmLabel: t("live.closeAll"),
            danger: true,
          })
        ) {
          control.mutate({ path: "close" });
        }
      })();
    },
  };

  // The row actions, stable: the grid's rows are memoised, and a callback
  // rebuilt on every render would re-render all of them.
  const mutateControl = control.mutate;
  const extendRow = useCallback(
    (row: DashboardRow) =>
      mutateControl({
        path: "extend",
        body: { minutes: 5, scope: "attempt", attemptId: row.attemptId },
      }),
    [mutateControl],
  );
  // The grid hands back the name it showed: depending on `nameOf`, which
  // changes with the rows, would re-render every row on every live answer.
  const closeRow = useCallback(
    (row: DashboardRow, name: string) => confirmAttempt(row, "close", name),
    [confirmAttempt],
  );
  const reopenRow = useCallback(
    (row: DashboardRow, name: string) => confirmAttempt(row, "reopen", name),
    [confirmAttempt],
  );

  return { controls, refresh, extendRow, closeRow, reopenRow };
}
