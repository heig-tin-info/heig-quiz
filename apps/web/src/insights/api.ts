/*
 * The read of the class insights (ADR-150, F-STAT-07): one staff route,
 * `GET /app/api/classrooms/:id/insights`, served to the teacher's own
 * portal session only. Nothing is written from the page.
 */
import { useQuery } from "@tanstack/react-query";

import type { ClassroomInsights } from "@quiz/contracts";

import { api } from "../api";
import { classroomInsightsKey } from "../queryKeys";

export function useClassroomInsights(classroomId: string) {
  return useQuery<ClassroomInsights>({
    queryKey: classroomInsightsKey(classroomId),
    queryFn: () => api(`/app/api/classrooms/${classroomId}/insights`),
  });
}
