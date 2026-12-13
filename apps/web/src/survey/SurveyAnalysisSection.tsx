import { Sparkles } from "lucide-react";
import { useState } from "react";

import { SURVEY_ANALYSIS_TEXT_LIMIT } from "@quiz/domain";

import { wordedRefusal } from "../api";
import { useT } from "../i18n";
import { useToast } from "../notify";
import { Badge, Button, FormError, Textarea } from "../ui";
import { useSurveyAnalysisEdit } from "./api";
import { SURVEY_REFUSAL } from "./model";
import { SurveyAiTextSection } from "./SurveyAiTextSection";

/**
 * The AI analysis of a closed survey (ADR-153 §22, F-SURV-35 to 38), in
 * the AI texts' shell: a model reads the results and the free texts, names
 * masked, and writes their main themes for the staff — never projected,
 * exported nor shown to the class. Its own part is the edit: in place, by
 * an explicit Save, marked edited; asking again replaces it, edits
 * included, after a confirmation that says so.
 */
export function SurveyAnalysisSection({ surveyId }: { surveyId: string }) {
  const t = useT();
  const toast = useToast();
  const edit = useSurveyAnalysisEdit(surveyId);
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    if (draft === null) return;
    edit.mutate(draft, {
      onSuccess: () => {
        setDraft(null);
        toast(t("survey.analysis.saved"), "success");
      },
    });
  };

  return (
    <SurveyAiTextSection
      surveyId={surveyId}
      kind="staff"
      icon={Sparkles}
      runHidden={draft !== null}
      onLaunch={() => setDraft(null)}
      replaceMessage={(analysis) => (analysis.edited ? "survey.analysis.replace.edited" : "survey.analysis.replace.body")}
      card={(analysis, running) => ({
        tags: analysis.edited ? <Badge tone="zinc">{t("survey.analysis.edited")}</Badge> : null,
        actions:
          draft === null && !running ? (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setDraft(analysis.text)}>
              {t("common.edit")}
            </Button>
          ) : null,
        body:
          draft === null ? null : (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <Textarea
                aria-label={t("survey.analysis")}
                value={draft}
                maxLength={SURVEY_ANALYSIS_TEXT_LIMIT}
                rows={Math.min(24, Math.max(8, draft.split("\n").length + 1))}
                onChange={(e) => setDraft(e.target.value)}
                autoFocus
              />
              <FormError error={edit.error} describe={(e) => wordedRefusal(e, SURVEY_REFUSAL, t)} />
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)} disabled={edit.isPending}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" size="sm" variant="secondary" loading={edit.isPending} disabled={draft.trim() === ""}>
                  {t("common.save")}
                </Button>
              </div>
            </form>
          ),
      })}
    />
  );
}
