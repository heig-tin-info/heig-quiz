import { Presentation, TriangleAlert, WandSparkles } from "lucide-react";

import type { SurveySynthesisView } from "@quiz/contracts";
import { SURVEY_ANALYSIS_MIN_TEXTS } from "@quiz/domain";

import { wordedRefusal } from "../api";
import { useConfirm } from "../confirm";
import { useT } from "../i18n";
import { Alert, Badge, Button, Card, FormError, isoDateTime, QueryError, SectionHeading, Skeleton, Switch } from "../ui";
import { useSurveySynthesis, useSurveySynthesisWrite } from "./api";
import { SURVEY_REFUSAL } from "./model";
import { ANALYSIS_FAILURE } from "./SurveyAnalysisSection";

/**
 * The class synthesis of a closed survey (ADR-153 §22, the product owner's
 * decisions of 2026-12-13; F-SURV-26 to 29): beside the AI analysis, a
 * secondary act of the page, whose primary stays Present. Any member of the
 * staff asks; a model reads what the presentation shows (the figures and
 * the texts shown to the class) and writes a few themes for the class,
 * naming nobody. It is never edited: the staff read it, then show it on
 * the presentation with the one switch, write it again, or leave it off.
 *
 * Its states: absent without a model and under the minimum of responses
 * (as the analysis); under `never` and under five texts shown, a sentence
 * says why; offered; running; failed (its reason, the synthesis before it
 * kept); read but not shown; shown; withdrawn (a text it read was hidden
 * since: off the presentation, the switch held, only a new one may be
 * shown); and, beside a standing one, the texts shown since that it does
 * not cover. Writing it again clears the switch, after a confirmation.
 */
export function SurveySynthesisSection({ surveyId }: { surveyId: string }) {
  const t = useT();
  const query = useSurveySynthesis(surveyId);
  if (query.isPending) return <Skeleton className="h-24 w-full" />;
  if (query.isError) return <QueryError title={t("survey.synthesis.loadFailed")} query={query} />;
  const view = query.data;
  if (view.synthesis === null && (view.offer === "llm_off" || view.offer === "under_minimum")) return null;
  return <SynthesisBody surveyId={surveyId} view={view} />;
}

function SynthesisBody({ surveyId, view }: { surveyId: string; view: SurveySynthesisView }) {
  const t = useT();
  const confirm = useConfirm();
  const { launch, show } = useSurveySynthesisWrite(surveyId);
  const running = view.runningSince !== null || launch.isPending;
  const synthesis = view.synthesis;
  const offered = view.offer === "available";

  const start = async () => {
    const replace =
      synthesis === null ||
      (await confirm({
        title: t("survey.synthesis.replace.title"),
        message: t("survey.synthesis.replace.body"),
        confirmLabel: t("survey.synthesis.rerun"),
      }));
    if (replace) launch.mutate();
  };

  const reason =
    view.offer === "comments_never"
      ? t("survey.synthesis.never")
      : view.offer === "too_few_texts"
        ? t("survey.synthesis.tooFewTexts", { min: SURVEY_ANALYSIS_MIN_TEXTS })
        : null;
  const status = running
    ? t("survey.synthesis.running")
    : view.failure !== null
      ? t("survey.synthesis.failed", { reason: t(ANALYSIS_FAILURE[view.failure]) })
      : null;

  return (
    <section className="space-y-3" aria-labelledby="survey-synthesis" data-testid="survey-synthesis">
      <SectionHeading
        icon={Presentation}
        title={<span id="survey-synthesis">{t("survey.synthesis")}</span>}
        actions={
          offered ? (
            <Button size="sm" variant="secondary" loading={running} disabled={running} onClick={() => void start()}>
              {running ? null : <WandSparkles />} {t(synthesis === null ? "survey.synthesis.run" : "survey.synthesis.rerun")}
            </Button>
          ) : null
        }
      />
      {synthesis === null || reason ? <p className="text-sm text-fg-muted">{reason ?? t("survey.synthesis.desc")}</p> : null}
      {status ? (
        <p role="status" className={view.failure !== null && !running ? "text-sm text-danger" : "text-sm text-fg-muted"}>
          {status}
        </p>
      ) : null}
      <FormError error={launch.error ?? show.error} describe={(e) => wordedRefusal(e, SURVEY_REFUSAL, t)} />
      {synthesis ? (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            <Badge tone="blue">{t("grading.source.llm")}</Badge>
            <span>{t("survey.analysis.generatedAt", { date: isoDateTime(synthesis.generatedAt) })}</span>
            <label className="ml-auto flex items-center gap-2 text-sm text-fg">
              <span>{t("survey.synthesis.show")}</span>
              <Switch
                label={t("survey.synthesis.show")}
                checked={synthesis.shown}
                disabled={show.isPending}
                disabledReason={synthesis.withdrawn ? t("survey.refusal.synthesisWithdrawn") : running ? t("survey.synthesis.running") : null}
                onChange={(shown) => show.mutate(shown)}
              />
            </label>
          </div>
          {synthesis.withdrawn ? (
            <Alert tone="warning" icon={TriangleAlert} title={t("survey.synthesis.withdrawn.title")}>
              {t("survey.synthesis.withdrawn.body")}
            </Alert>
          ) : synthesis.uncovered > 0 ? (
            <p className="text-sm text-fg-muted">{t("survey.synthesis.uncovered", { n: synthesis.uncovered })}</p>
          ) : null}
          {/* As stored: its line breaks kept, never Markdown, a link nor HTML. */}
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{synthesis.text}</p>
        </Card>
      ) : null}
    </section>
  );
}
