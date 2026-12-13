/*
 * The survey reads and writes (ADR-153), the staff's then the student's,
 * one place for their keys and URLs. A write's answer is the survey's page; every write refreshes
 * its classroom's list and the Activities.
 */
import { replaceEqualDeep, useMutation, useMutationState, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import type {
  StudentSurvey,
  SurveyActivitySummary,
  SurveyAnalysisEdit,
  SurveyAnalysisView,
  SurveyAnswerSet,
  SurveyAnswersWrite,
  SurveyCreate,
  SurveyDetail,
  SurveyDuplicate,
  SurveyExportPart,
  SurveyMoveBody,
  SurveyPatch,
  SurveyPresentation,
  SurveyResults,
  SurveySynthesisShow,
  SurveySynthesisView,
  SurveyTextMark,
} from "@quiz/contracts";
import type { SurveyAnalysisKind } from "@quiz/domain";

import { api, refusalCodeOf, usePublicConfig } from "../api";
import {
  activitiesKey,
  classroomSurveysKey,
  studentClassroomKey,
  studentHomeKey,
  studentSurveyKey,
  surveyAnalysisKey,
  surveyKey,
  surveyPresentationKey,
  surveyResultsKey,
  surveySynthesisKey,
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

/** The later of two stored versions (`updatedAt`), compared as instants. */
export const newerVersion = (a: string, b: string): string => (Date.parse(b) > Date.parse(a) ? b : a);

/**
 * A survey's cached detail never goes back to an older stored version: a
 * read sent before a write and answered after it, or a write's reply
 * settling after a later one's, is dropped, so that the page and its
 * editor read the same, newest, truth. A write's reply passes through it
 * too (`setQueryData` applies the query's own sharing).
 */
function newestSurvey(cached: unknown, next: unknown): unknown {
  const before = cached as SurveyDetail | undefined;
  const after = next as SurveyDetail;
  if (before !== undefined && Date.parse(before.updatedAt) > Date.parse(after.updatedAt)) return before;
  return replaceEqualDeep(before, after);
}

/** One survey, the staff's page. */
export function useSurvey(id: string) {
  return useQuery<SurveyDetail>({ queryKey: surveyKey(id), queryFn: () => api(`/app/api/surveys/${id}`), structuralSharing: newestSurvey });
}

/** A survey's lists: its classroom's and the Activities. */
function invalidateSurveyLists(qc: QueryClient, classroomId: string | null) {
  return Promise.all([
    classroomId ? qc.invalidateQueries({ queryKey: classroomSurveysKey(classroomId) }) : null,
    qc.invalidateQueries({ queryKey: activitiesKey }),
  ]);
}

/**
 * The one writer of a survey (`PATCH /surveys/:id`), the title's and dates'
 * as the editor's: the page is set from the answer — the editor reads back
 * what it wrote, without a second read — and the lists are refreshed.
 * `version` is the version the page last wrote or showed, which Schedule
 * and Publish send: each answer moves it to the later of the two.
 */
export function useSurveyPatch(id: string, classroomId: string | null, version: { current: string }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SurveyPatch) => api<SurveyDetail>(`/app/api/surveys/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: async (detail) => {
      version.current = newerVersion(version.current, detail.updatedAt);
      qc.setQueryData(surveyKey(id), detail);
      await invalidateSurveyLists(qc, classroomId);
    },
  });
}

/**
 * A move of the life cycle (`POST /surveys/:id/<move>`): the answer is the
 * survey after it. Schedule and Publish send the `updatedAt` the page's
 * copy is based on; refused `409 survey_stale` (the survey changed
 * elsewhere), the survey is read again, for the editor to show it.
 */
export function useSurveyMove(id: string, classroomId: string | null, move: "schedule" | "publish" | "close") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body?: SurveyMoveBody) =>
      api<SurveyDetail>(`/app/api/surveys/${id}/${move}`, { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) }),
    onSuccess: async (detail) => {
      qc.setQueryData(surveyKey(id), detail);
      await invalidateSurveyLists(qc, classroomId);
    },
    onError: (error) => {
      if (refusalCodeOf(error) === "survey_stale") void qc.invalidateQueries({ queryKey: surveyKey(id) });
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

/** How often an open presentation reads again: a text hidden or a synthesis withdrawn in another window reaches the wall within it. */
const PRESENTATION_POLL_MS = 10_000;

/**
 * The same results with the texts the class sees only (§21): the
 * projection's, never filtered in the browser. Kept for no time once the
 * wall leaves (`gcTime: 0`): a wall opened again starts from its skeleton
 * and reads afresh, so a text hidden meanwhile is never projected from a
 * stale copy, whether the wall is reached by Present, the back button or a
 * reload. A wall left open in another window reads afresh every
 * {@link PRESENTATION_POLL_MS} and when it is focused (DESIGN.md, "The
 * survey page (staff)"); the same answer keeps the same objects
 * (structural sharing), so the wall does not move.
 */
export function useSurveyPresentation(id: string) {
  return useQuery<SurveyPresentation>({
    queryKey: surveyPresentationKey(id),
    queryFn: () => api(`/app/api/surveys/${id}/presentation`),
    gcTime: 0,
    refetchInterval: PRESENTATION_POLL_MS,
  });
}

/** The texts whose mark is on its way, for a survey. */
const textMarkKey = (id: string) => [...surveyKey(id), "textMark"] as const;

/**
 * A free text shown to the class or hidden (§20, `PUT …/texts/:textId`).
 * Several marks may be in flight, and a reply may predate another mark:
 * when the last one settles, its reply is set as the results if no other
 * mark ran beside it, and the results are read again otherwise — one or
 * the other, never both. `pending` is the texts whose mark is on its way.
 * The projection keeps no copy to correct (`useSurveyPresentation`).
 */
export function useSurveyTextMark(id: string) {
  const qc = useQueryClient();
  const mutationKey = textMarkKey(id);
  /** Whether another mark ran beside one of those in flight since the last settled. */
  const overlapped = useRef(false);
  const mutation = useMutation({
    mutationKey,
    mutationFn: ({ textId, shown }: { textId: string; shown: boolean }) =>
      api<SurveyResults>(`/app/api/surveys/${id}/texts/${textId}`, { method: "PUT", body: JSON.stringify({ shown } satisfies SurveyTextMark) }),
    onMutate: () => {
      if (qc.isMutating({ mutationKey }) > 1) overlapped.current = true;
    },
    onSettled: async (reply) => {
      if (qc.isMutating({ mutationKey }) > 1) return;
      const alone = !overlapped.current;
      overlapped.current = false;
      // The class synthesis reads the texts shown: a hidden one withdraws it, a shown one changes what it covers.
      void qc.invalidateQueries({ queryKey: surveySynthesisKey(id) });
      if (alone && reply) qc.setQueryData(surveyResultsKey(id), reply);
      else await qc.invalidateQueries({ queryKey: surveyResultsKey(id) });
    },
  });
  const pending = useMutationState({
    filters: { mutationKey, status: "pending" },
    select: (m) => (m.state.variables as { textId: string } | undefined)?.textId ?? "",
  });
  return { mark: mutation.mutateAsync, pending: new Set(pending) as ReadonlySet<string> };
}

// ------------------------------------------------------------ the AI analysis (§22)

/**
 * While an AI text is written, how often it is read again: a job that dies
 * (a worker killed, a restart) sends no hint, and its lease ends with the
 * clock only, so the page asks until the server says it no longer runs.
 */
const AI_TEXT_POLL_MS = 5_000;

/** A closed survey's two AI texts (§22), by kind: the teacher's analysis and the class synthesis. */
export type SurveyAiView = { staff: SurveyAnalysisView; class: SurveySynthesisView };
/** A kind's stored text, as its view carries it. */
export type SurveyAiTextOf = { staff: NonNullable<SurveyAnalysisView["analysis"]>; class: NonNullable<SurveySynthesisView["synthesis"]> };

/** Each kind's key, path, and where its view holds its text (a mapped type, so that a kind's entry is read by a generic kind). */
const AI_TEXT: {
  [K in SurveyAnalysisKind]: { key: (id: string) => readonly unknown[]; path: string; text: (view: SurveyAiView[K]) => SurveyAiTextOf[K] | null };
} = {
  staff: { key: surveyAnalysisKey, path: "analysis", text: (view) => view.analysis },
  class: { key: surveySynthesisKey, path: "synthesis", text: (view) => view.synthesis },
};

/** A kind's stored text in its view, or null before one. */
export const surveyAiTextOf = <K extends SurveyAnalysisKind>(kind: K, view: SurveyAiView[K]): SurveyAiTextOf[K] | null => AI_TEXT[kind].text(view);

/** A closed survey's AI text of a kind, for its staff: whether it may be asked for, the one running, the last failure, the text. */
export function useSurveyAiText<K extends SurveyAnalysisKind>(id: string, kind: K) {
  return useQuery<SurveyAiView[K]>({
    queryKey: AI_TEXT[kind].key(id),
    queryFn: () => api(`/app/api/surveys/${id}/${AI_TEXT[kind].path}`),
    refetchInterval: (query) => (query.state.data?.runningSince ? AI_TEXT_POLL_MS : false),
  });
}

/** Sets a kind's view as the server answered it, or reads it again after a refusal (one running meanwhile, a survey moved on). */
function useAiTextReply<K extends SurveyAnalysisKind>(id: string, kind: K) {
  const qc = useQueryClient();
  return {
    onSuccess: (view: SurveyAiView[K]) => qc.setQueryData(AI_TEXT[kind].key(id), view),
    onError: () => qc.invalidateQueries({ queryKey: AI_TEXT[kind].key(id) }),
  };
}

/** Asks for a kind's text (`POST`, 202): the answer is its view, set as is. */
export function useSurveyAiLaunch<K extends SurveyAnalysisKind>(id: string, kind: K) {
  return useMutation({ mutationFn: () => api<SurveyAiView[K]>(`/app/api/surveys/${id}/${AI_TEXT[kind].path}`, { method: "POST" }), ...useAiTextReply(id, kind) });
}

/** The staff's edit of the analysis (`PUT`): the answer is its view. */
export function useSurveyAnalysisEdit(id: string) {
  const { onSuccess } = useAiTextReply(id, "staff");
  return useMutation({
    mutationFn: (text: string) =>
      api<SurveyAnalysisView>(`/app/api/surveys/${id}/analysis`, { method: "PUT", body: JSON.stringify({ text } satisfies SurveyAnalysisEdit) }),
    onSuccess,
  });
}

/** The class synthesis shown on the presentation or taken off (`PUT …/shown`): the answer is its view; a refusal reads it again. */
export function useSurveySynthesisShow(id: string) {
  return useMutation({
    mutationFn: (shown: boolean) =>
      api<SurveySynthesisView>(`/app/api/surveys/${id}/synthesis/shown`, { method: "PUT", body: JSON.stringify({ shown } satisfies SurveySynthesisShow) }),
    ...useAiTextReply(id, "class"),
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
