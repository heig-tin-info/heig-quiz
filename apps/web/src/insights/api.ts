/*
 * The reads and writes of the class insights (ADR-150, ADR-151), each on its
 * route of `apps/api/src/modules/insights/routes.ts`, all served to the
 * teacher's own portal session only:
 * - `GET …/insights`, the page's read;
 * - `GET …/insights/unlocks`, the standing unlocks of the classroom's rows;
 * - `GET …/insights/unlock-request?connection=`, what an unlock link names;
 * - `POST …/insights/unlocks` and `DELETE …/insights/unlocks/:unlockId`, the
 *   course owner's grant and revocation, which refresh the list.
 * A body is built by the route's own schema (invariant 7).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  InsightsUnlockGrant,
  InsightsUnlockRequestQuery,
  type ClassroomInsights,
  type InsightsUnlock,
  type InsightsUnlockDuration,
  type InsightsUnlockRequestView,
} from "@quiz/contracts";

import { api } from "../api";
import { classroomInsightsKey, insightsUnlockRequestKey, insightsUnlocksKey } from "../queryKeys";

export function useClassroomInsights(classroomId: string) {
  return useQuery<ClassroomInsights>({
    queryKey: classroomInsightsKey(classroomId),
    queryFn: () => api(`/app/api/classrooms/${classroomId}/insights`),
  });
}

export function useInsightsUnlocks(classroomId: string) {
  return useQuery<InsightsUnlock[]>({
    queryKey: insightsUnlocksKey(classroomId),
    queryFn: () => api(`/app/api/classrooms/${classroomId}/insights/unlocks`),
  });
}

/**
 * What the link names, when it is well formed (`enabled`); not retried: a 404
 * is an answer (another account's connection, a disconnected one, a course
 * off the caller's staff). The query is the route's own schema's.
 */
export function useUnlockRequest(classroomId: string, connection: string, enabled: boolean) {
  return useQuery<InsightsUnlockRequestView>({
    queryKey: insightsUnlockRequestKey(classroomId, connection),
    queryFn: () => {
      const query = new URLSearchParams(InsightsUnlockRequestQuery.parse({ connection }));
      return api(`/app/api/classrooms/${classroomId}/insights/unlock-request?${query}`);
    },
    enabled,
    retry: false,
  });
}

export function useGrantUnlock(classroomId: string) {
  const qc = useQueryClient();
  return useMutation<InsightsUnlock, unknown, { connection: string; duration: InsightsUnlockDuration }>({
    mutationFn: (grant) =>
      api(`/app/api/classrooms/${classroomId}/insights/unlocks`, {
        method: "POST",
        body: JSON.stringify(InsightsUnlockGrant.parse(grant)),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: insightsUnlocksKey(classroomId) }),
  });
}

export function useRevokeUnlock(classroomId: string) {
  const qc = useQueryClient();
  return useMutation<unknown, unknown, string>({
    mutationFn: (unlockId) => api(`/app/api/classrooms/${classroomId}/insights/unlocks/${unlockId}`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: insightsUnlocksKey(classroomId) }),
  });
}
