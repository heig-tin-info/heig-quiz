import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import type { ProjectSummary } from "@quiz/contracts";

import { api, refusedWith } from "../api";
import { useT } from "../i18n";
import { useToast } from "../notify";
import { FIELD_ID } from "./newProject";
import { publicationRefusal, type PlacedRefusal } from "./ProjectDraftPublication";
import { unassignedStudents, type UnassignedStudent, type WriteProject } from "./projectPage";
import { useProjectPatch, useProjectRefresh } from "./useProjectPatch";

/** A settings change can clear a publication refusal, so the two share the same state. */
export function useProjectPublication(id: string, classroomId: string | null, failed: (error: unknown) => void) {
  const t = useT();
  const toast = useToast();
  const refresh = useProjectRefresh(id, classroomId);
  const [unassigned, setUnassigned] = useState<UnassignedStudent[] | null>(null);
  /** Publish refused `409 no_group_set`: said above the page, pointing at the picker, until a set is chosen. */
  const [noSet, setNoSet] = useState(false);
  /** Schedule or Publish refused over a date (`start_past`, `deadline_past`): said under that field of the form. */
  const [dateRefused, setDateRefused] = useState<PlacedRefusal | null>(null);

  const patch = useProjectPatch(id, classroomId, (body) => {
    if (body.groupSetId) setNoSet(false);
    setDateRefused(null);
  });
  /** The page's one write: a refusal is a toast, unless the caller said it in place (`WriteProject`). */
  const write: WriteProject = (body, onError) =>
    patch.mutate(body, {
      onError: (error) => {
        if (onError?.(error) !== true) failed(error);
      },
    });
  /**
   * Publish (from a draft or a scheduled project, F-PROJ-03) and Schedule
   * (ADR-127) refuse alike: the students in no group and the missing set
   * above the page, a date under its field, the rest as a toast.
   */
  const opening = (move: "publish" | "schedule", done: "project.published" | "project.scheduledToast") => ({
    mutationFn: () => api<ProjectSummary>(`/app/api/projects/${id}/${move}`, { method: "POST" }),
    onSuccess: async () => {
      setUnassigned(null);
      setNoSet(false);
      setDateRefused(null);
      await refresh();
      toast(t(done), "success");
    },
    onError: (error: unknown) => {
      const students = unassignedStudents(error);
      const placed = publicationRefusal(error, t);
      if (students) setUnassigned(students);
      else if (refusedWith(error, "no_group_set")) setNoSet(true);
      else if (placed) {
        setDateRefused(placed);
        document.getElementById(placed.place === "start" ? FIELD_ID.start : FIELD_ID.deadline)?.focus();
      } else failed(error);
    },
  });
  const publish = useMutation(opening("publish", "project.published"));
  const schedule = useMutation(opening("schedule", "project.scheduledToast"));
  /** Back to a draft (ADR-127): reversible by Schedule, so nothing is confirmed. */
  const unschedule = useMutation({
    mutationFn: () => api<ProjectSummary>(`/app/api/projects/${id}/unschedule`, { method: "POST" }),
    onSuccess: async () => {
      await refresh();
      toast(t("project.unscheduledToast"), "success");
    },
    onError: failed,
  });

  return { patch, write, publish, schedule, unschedule, unassigned, noSet, dateRefused };
}
