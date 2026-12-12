import { Sparkles, WandSparkles } from "lucide-react";
import { useState } from "react";

import { SURVEY_ANALYSIS_TEXT_LIMIT, type SurveyAnalysisFailure, type SurveyAnalysisView } from "@quiz/contracts";
import { SURVEY_ANALYSIS_MIN_TEXTS } from "@quiz/domain";

import { wordedRefusal } from "../api";
import { useConfirm } from "../confirm";
import { useT, type Dict } from "../i18n";
import { useToast } from "../notify";
import { Badge, Button, Card, FormError, isoDateTime, QueryError, SectionHeading, Skeleton, Textarea } from "../ui";
import { useSurveyAnalysis, useSurveyAnalysisWrite } from "./api";
import { SURVEY_REFUSAL } from "./model";

/** Why the last analysis failed, in the words of the page. */
const FAILURE: Record<SurveyAnalysisFailure, keyof Dict> = {
  llm_budget: "survey.analysis.failure.llm_budget",
  llm_not_configured: "survey.analysis.failure.llm_not_configured",
  grader_error: "survey.analysis.failure.grader_error",
};

/**
 * The AI analysis of a closed survey (ADR-153 §22, F-SURV-26 to 29): a
 * secondary act of the page, whose primary stays Present. Any member of the
 * staff asks; a model reads the results and the free texts, names masked,
 * and writes their main themes for the staff — never projected, exported
 * nor shown to the class. Absent without a model and under the minimum of
 * responses (the results say so); under five free texts, or past what the
 * model may read, a sentence says why. While it runs the button waits and
 * a line says so; a failure is said with its reason, the analysis before
 * it kept. The text is plain, labelled as written by an AI, edited in
 * place by an explicit Save; asking again replaces it, edits included,
 * after a confirmation.
 */
export function SurveyAnalysisSection({ surveyId }: { surveyId: string }) {
  const t = useT();
  const query = useSurveyAnalysis(surveyId);
  if (query.isPending) return <Skeleton className="h-24 w-full" />;
  if (query.isError) return <QueryError title={t("survey.analysis.loadFailed")} query={query} />;
  const view = query.data;
  // Nothing to offer and nothing stored: the section is not there (the results say why under the minimum).
  if (view.analysis === null && (view.offer === "llm_off" || view.offer === "under_minimum")) return null;
  return <AnalysisBody surveyId={surveyId} view={view} />;
}

function AnalysisBody({ surveyId, view }: { surveyId: string; view: SurveyAnalysisView }) {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const { launch, edit } = useSurveyAnalysisWrite(surveyId);
  const [draft, setDraft] = useState<string | null>(null);
  const running = view.runningSince !== null || launch.isPending;
  const analysis = view.analysis;
  const offered = view.offer === "available";

  const start = async () => {
    const replace =
      analysis === null ||
      (await confirm({
        title: t("survey.analysis.replace.title"),
        message: t(analysis.edited ? "survey.analysis.replace.edited" : "survey.analysis.replace.body"),
        confirmLabel: t("survey.analysis.rerun"),
      }));
    if (replace) {
      setDraft(null);
      launch.mutate();
    }
  };
  const save = () => {
    if (draft === null) return;
    edit.mutate(draft, {
      onSuccess: () => {
        setDraft(null);
        toast(t("survey.analysis.saved"), "success");
      },
    });
  };

  const reason =
    view.offer === "too_few_texts" ? t("survey.analysis.tooFewTexts", { min: SURVEY_ANALYSIS_MIN_TEXTS }) : view.offer === "too_large" ? t("survey.analysis.tooLarge") : null;
  const status = running
    ? t("survey.analysis.running")
    : view.failure !== null
      ? t("survey.analysis.failed", { reason: t(FAILURE[view.failure]) })
      : null;

  return (
    <section className="space-y-3" aria-labelledby="survey-analysis" data-testid="survey-analysis">
      <SectionHeading
        icon={Sparkles}
        title={<span id="survey-analysis">{t("survey.analysis")}</span>}
        actions={
          offered && draft === null ? (
            <Button size="sm" variant="secondary" loading={running} disabled={running} onClick={() => void start()}>
              {running ? null : <WandSparkles />} {t(analysis === null ? "survey.analysis.run" : "survey.analysis.rerun")}
            </Button>
          ) : null
        }
      />
      {analysis === null ? <p className="text-sm text-fg-muted">{reason ?? t("survey.analysis.desc")}</p> : reason ? <p className="text-sm text-fg-muted">{reason}</p> : null}
      {status ? (
        <p role="status" className={view.failure !== null && !running ? "text-sm text-danger" : "text-sm text-fg-muted"}>
          {status}
        </p>
      ) : null}
      <FormError error={launch.error} describe={(e) => wordedRefusal(e, SURVEY_REFUSAL, t)} />
      {analysis ? (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            <Badge tone="blue">{t("survey.analysis.byAi")}</Badge>
            {analysis.edited ? <Badge tone="zinc">{t("survey.analysis.edited")}</Badge> : null}
            <span>{t("survey.analysis.generatedAt", { date: isoDateTime(analysis.generatedAt) })}</span>
            {draft === null && !running ? (
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setDraft(analysis.text)}>
                {t("common.edit")}
              </Button>
            ) : null}
          </div>
          {draft === null ? (
            <AnalysisText text={analysis.text} />
          ) : (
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
          )}
        </Card>
      ) : null}
    </section>
  );
}

/**
 * The analysis as plain text — the model's words and the staff's, never
 * Markdown, a link nor HTML —, read as the themes it was stored as: a
 * block per blank-line-separated part, its first line set as the heading.
 */
function AnalysisText({ text }: { text: string }) {
  return (
    <div className="space-y-3 break-words text-sm leading-relaxed">
      {text.split(/\n\s*\n/).map((block, i) => {
        const [heading = "", ...rest] = block.split("\n");
        return (
          <div key={i}>
            <p className="font-semibold">{heading}</p>
            {rest.length > 0 ? <p className="whitespace-pre-wrap">{rest.join("\n")}</p> : null}
          </div>
        );
      })}
    </div>
  );
}
