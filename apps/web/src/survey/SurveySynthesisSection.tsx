import { Presentation, TriangleAlert } from "lucide-react";

import { wordedRefusal } from "../api";
import { useT } from "../i18n";
import { Alert, FormError, Switch } from "../ui";
import { useSurveySynthesisShow } from "./api";
import { SURVEY_REFUSAL } from "./model";
import { SurveyAiTextSection } from "./SurveyAiTextSection";

/**
 * The class synthesis of a closed survey (ADR-153 §22, the product owner's
 * decisions of 2026-12-13; F-SURV-26 to 29), in the AI texts' shell: a
 * model reads what the presentation shows (the figures and the texts shown
 * to the class) and writes a few themes for the class, asked to name no
 * one. It is never edited: the staff read it, then show it on the
 * presentation with the one switch, write it again, or leave it off.
 *
 * Its own part: under `never` a sentence says why it is not offered; the
 * switch, held only while it is off and cannot be shown (withdrawn, or a
 * new one being written, which would replace it); withdrawn (a text it
 * read was hidden since: off the presentation, only a new one may be
 * shown); and, beside a standing one, the texts shown since that it does
 * not cover. Writing it again turns it off, after a confirmation.
 */
export function SurveySynthesisSection({ surveyId }: { surveyId: string }) {
  const t = useT();
  const show = useSurveySynthesisShow(surveyId);
  return (
    <SurveyAiTextSection
      surveyId={surveyId}
      kind="class"
      icon={Presentation}
      replaceMessage={() => "survey.synthesis.replace.body"}
      card={(synthesis, running) => {
        const held =
          synthesis.display === "withdrawn"
            ? t("survey.refusal.synthesisWithdrawn")
            : synthesis.display === "off" && running
              ? t("survey.synthesis.running")
              : null;
        return {
          actions: (
            <label className="ml-auto flex items-center gap-2 text-sm text-fg">
              <span>{t("survey.synthesis.show")}</span>
              <Switch
                label={t("survey.synthesis.show")}
                checked={synthesis.display === "shown"}
                disabled={show.isPending}
                disabledReason={held}
                onChange={(shown) => show.mutate(shown)}
              />
            </label>
          ),
          notice: (
            <>
              <FormError error={show.error} describe={(e) => wordedRefusal(e, SURVEY_REFUSAL, t)} />
              {synthesis.display === "withdrawn" ? (
                <Alert tone="warning" icon={TriangleAlert} title={t("survey.synthesis.withdrawn.title")}>
                  {t("survey.synthesis.withdrawn.body")}
                </Alert>
              ) : synthesis.uncovered > 0 ? (
                <p className="text-sm text-fg-muted">{t("survey.synthesis.uncovered", { n: synthesis.uncovered })}</p>
              ) : null}
            </>
          ),
        };
      }}
    />
  );
}
