/*
 * The staff's survey reads and writes (ADR-153), one place for their keys
 * and URLs. A write's answer is the survey's page; every write refreshes
 * its classroom's list and the Activities.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import type { SurveyActivitySummary, SurveyCreate, SurveyDetail, SurveyDuplicate, SurveyPatch } from "@quiz/contracts";

import { api, usePublicConfig } from "../api";
import { activitiesKey, classroomSurveysKey, surveyKey } from "../queryKeys";

/**
 * Whether the platform has surveys (`SURVEYS`, the public configuration):
 * false while the configuration loads or failed — off, the web app offers
 * nothing of them, and their routes answer 404.
 */
export const useSurveysOn = (): boolean => usePublicConfig().data?.surveys === true;

/** A classroom's surveys, for its staff; nothing is asked while surveys are off. */
export function useClassroomSurveys(classroomId: string, enabled: boolean) {
  return useQuery<SurveyActivitySummary[]>({
    queryKey: classroomSurveysKey(classroomId),
    queryFn: () => api(`/app/api/classrooms/${classroomId}/surveys`),
    enabled,
  });
}

/** One survey, the staff's page. */
export function useSurvey(id: string) {
  return useQuery<SurveyDetail>({ queryKey: surveyKey(id), queryFn: () => api(`/app/api/surveys/${id}`) });
}

/** A survey's lists: its classroom's and the Activities. */
function invalidateSurveyLists(qc: QueryClient, classroomId: string | null) {
  return Promise.all([
    classroomId ? qc.invalidateQueries({ queryKey: classroomSurveysKey(classroomId) }) : null,
    qc.invalidateQueries({ queryKey: activitiesKey }),
  ]);
}

/**
 * The one writer of a survey (`PATCH /surveys/:id`): the page is set from
 * the answer — the editor reads back what it wrote, without a second read —
 * and the lists are refreshed.
 */
export function useSurveyPatch(id: string, classroomId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SurveyPatch) => api<SurveyDetail>(`/app/api/surveys/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: async (detail) => {
      qc.setQueryData(surveyKey(id), detail);
      await invalidateSurveyLists(qc, classroomId);
    },
  });
}

/** A move of the life cycle (`POST /surveys/:id/<move>`): the answer is the survey after it. */
export function useSurveyMove(id: string, classroomId: string | null, move: "schedule" | "publish" | "close") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<SurveyDetail>(`/app/api/surveys/${id}/${move}`, { method: "POST" }),
    onSuccess: async (detail) => {
      qc.setQueryData(surveyKey(id), detail);
      await invalidateSurveyLists(qc, classroomId);
    },
  });
}

/** A new draft in `classroomId` (`POST /classrooms/:id/surveys`): the answer names it, for its page. */
export function useCreateSurvey(classroomId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SurveyCreate) =>
      api<SurveyDetail>(`/app/api/classrooms/${classroomId}/surveys`, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => invalidateSurveyLists(qc, classroomId),
  });
}

/** A draft copy (§6), in the same classroom or `classroomId`: the answer names it, for its page. */
export function useDuplicateSurvey(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SurveyDuplicate) =>
      api<SurveyDetail>(`/app/api/surveys/${id}/duplicate`, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: (copy) => invalidateSurveyLists(qc, copy.classroomId),
  });
}

/** The course owner's deletion (§24): its lists are refreshed; the caller leaves its page. */
export function useDeleteSurvey(id: string, classroomId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>(`/app/api/surveys/${id}`, { method: "DELETE" }),
    onSuccess: () => invalidateSurveyLists(qc, classroomId),
  });
}
