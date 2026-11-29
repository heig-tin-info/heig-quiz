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

/** What the link names; not retried: a 404 is an answer (another account's connection, or a disconnected one). */
export function useUnlockRequest(classroomId: string, connection: string) {
  return useQuery<InsightsUnlockRequestView>({
    queryKey: insightsUnlockRequestKey(classroomId, connection),
    queryFn: () => api(`/app/api/classrooms/${classroomId}/insights/unlock-request?connection=${encodeURIComponent(connection)}`),
    enabled: connection !== "",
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
