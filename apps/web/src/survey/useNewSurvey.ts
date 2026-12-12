import { wordedRefusal } from "../api";
import { useT } from "../i18n";
import { useToast } from "../notify";
import type { Navigate } from "../router";
import { useCreateSurvey, useSurveysOn } from "./api";
import { SURVEY_REFUSAL } from "./model";

/**
 * "New ▾ › Survey" (ADR-153 §1): a draft under a placeholder title, then its
 * page, where the title is renamed in place. Undefined while surveys are off
 * (`SURVEYS`): the menu offers nothing of them.
 */
export function useNewSurvey(classroomId: string, navigate: Navigate): (() => void) | undefined {
  const t = useT();
  const toast = useToast();
  const on = useSurveysOn();
  const create = useCreateSurvey(classroomId);
  if (!on) return undefined;
  return () =>
    create.mutate(
      { title: t("survey.untitled") },
      {
        onSuccess: (survey) => navigate({ view: "survey", id: survey.id }),
        onError: (error) => toast(wordedRefusal(error, SURVEY_REFUSAL, t), "error"),
      },
    );
}
