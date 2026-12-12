/*
 * The survey reads and writes (ADR-153), the staff's then the student's,
 * one place for their keys and URLs. A write's answer is the survey's page; every write refreshes
 * its classroom's list and the Activities.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import type {
  StudentSurvey,
  SurveyActivitySummary,
  SurveyAnswerSet,
  SurveyAnswersWrite,
  SurveyCreate,
  SurveyDetail,
  SurveyDuplicate,
  SurveyExportPart,
  SurveyPatch,
  SurveyResults,
  SurveyTextMark,
} from "@quiz/contracts";

import { api, usePublicConfig } from "../api";
import {
  activitiesKey,
  classroomSurveysKey,
  studentClassroomKey,
  studentHomeKey,
  studentSurveyKey,
  surveyKey,
  surveyPresentationKey,
  surveyResultsKey,
} from "../queryKeys";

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

// ------------------------------------------------------------ the results (§16–§21)

/** A closed survey's results, for its staff: asked once the page says it is closed (`409 wrong_state` before). */
export function useSurveyResults(id: string, enabled: boolean) {
  return useQuery<SurveyResults>({ queryKey: surveyResultsKey(id), queryFn: () => api(`/app/api/surveys/${id}/results`), enabled });
}

/** The same results with the texts the class sees only (§21): the projection's, never filtered in the browser. */
export function useSurveyPresentation(id: string) {
  return useQuery<SurveyResults>({ queryKey: surveyPresentationKey(id), queryFn: () => api(`/app/api/surveys/${id}/presentation`) });
}

/**
 * A free text shown to the class or hidden (§20, `PUT …/texts/:textId`):
 * the answer is the results, set as they are. Several marks may be in
 * flight; the reply of one may then predate another's, so the last one to
 * settle reads the results again. The projection reads afresh.
 */
export function useSurveyTextMark(id: string) {
  const qc = useQueryClient();
  const mutationKey = ["survey", id, "textMark"];
  return useMutation({
    mutationKey,
    mutationFn: ({ textId, shown }: { textId: string; shown: boolean }) =>
      api<SurveyResults>(`/app/api/surveys/${id}/texts/${textId}`, { method: "PUT", body: JSON.stringify({ shown } satisfies SurveyTextMark) }),
    onSuccess: (results) => {
      if (qc.isMutating({ mutationKey }) <= 1) qc.setQueryData(surveyResultsKey(id), results);
    },
    onSettled: async () => {
      if (qc.isMutating({ mutationKey }) > 1) return;
      await Promise.all([
        qc.invalidateQueries({ queryKey: surveyResultsKey(id) }),
        qc.invalidateQueries({ queryKey: surveyPresentationKey(id) }),
      ]);
    },
  });
}

/** One part of the export as one format (§19): a plain link, the server names and audits the file. */
export const surveyExportPath = (id: string, part: SurveyExportPart, format: "csv" | "json"): string =>
  `/app/api/surveys/${id}/${part}.${format}`;

// ------------------------------------------------------------ the student's

/** One survey as its student reads it (ADR-153 §8): the student view's payload. */
export function useStudentSurvey(id: string) {
  return useQuery<StudentSurvey>({ queryKey: studentSurveyKey(id), queryFn: () => api(`/app/api/student/surveys/${id}`) });
}

/**
 * The student's write (§12): `PUT …/answers` saves the set as it stands
 * (`send` false, the autosave), `POST …/send` sends it. The answer is the
 * page, set as is; the cards that say where the caller stands (the home
 * and the classroom page) are refreshed.
 */
export function useStudentSurveyWrite(id: string, classroomId: string, send: boolean) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (answers: SurveyAnswerSet) =>
      api<StudentSurvey>(`/app/api/student/surveys/${id}/${send ? "send" : "answers"}`, {
        method: send ? "POST" : "PUT",
        body: JSON.stringify({ answers } satisfies SurveyAnswersWrite),
      }),
    onSuccess: async (survey) => {
      qc.setQueryData(studentSurveyKey(id), survey);
      await Promise.all([
        qc.invalidateQueries({ queryKey: studentHomeKey }),
        qc.invalidateQueries({ queryKey: studentClassroomKey(classroomId) }),
      ]);
    },
  });
}
