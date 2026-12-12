import type { UseQueryResult } from "@tanstack/react-query";
import { BarChart3, ListX, ShieldCheck, UserX } from "lucide-react";
import { useState } from "react";

import type { SurveyDetail, SurveyResults } from "@quiz/contracts";
import { SURVEY_MIN_ANSWERS } from "@quiz/domain";

import { wordedRefusal } from "../api";
import { useT } from "../i18n";
import { useToast } from "../notify";
import { QueryError } from "../queryError";
import { EmptyState, SectionHeading, Skeleton } from "../ui";
import { useSurveyTextMark } from "./api";
import { ItemCard } from "./ItemEditors";
import { ItemTally, ItemTexts, type TextMarks } from "./ItemResult";
import { SURVEY_REFUSAL } from "./model";
import { marksTexts, resultsView, type ResultsView } from "./results";

/**
 * A closed survey's results on the staff's page (ADR-153 §16–§20,
 * F-SURV-09, F-SURV-10): what `GET /surveys/:id/results` lets the staff
 * see, item by item in the survey's order, and on each free text whether
 * the class sees it. Under the minimum the count alone, worded; a survey
 * nobody answered says so.
 *
 * The marks are this screen's, never the projection's (§20): under
 * `picked` and `all` each text turns shown or hidden (only the default
 * differs, written at the close), under `never` a sentence says the class
 * sees none and nothing turns.
 */
export function SurveyResultsSection({ survey, results }: { survey: SurveyDetail; results: UseQueryResult<SurveyResults> }) {
  const t = useT();
  if (results.isPending) {
    return (
      <section className="space-y-4" aria-busy>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </section>
    );
  }
  if (results.isError) return <QueryError title={t("survey.results.loadFailed")} query={results} />;
  return <ResultsBody survey={survey} view={resultsView(survey.items, results.data)} />;
}

function ResultsBody({ survey, view }: { survey: SurveyDetail; view: ResultsView }) {
  const t = useT();
  const toast = useToast();
  const mark = useSurveyTextMark(survey.id);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const marks: TextMarks | undefined = marksTexts(survey.comments)
    ? {
        pending,
        onMark: (textId, shown) => {
          setPending((p) => new Set(p).add(textId));
          // `mutateAsync`: the callbacks of `mutate` fire for the latest call only, and several marks may be on their way.
          mark
            .mutateAsync({ textId, shown })
            .catch((error: unknown) => toast(wordedRefusal(error, SURVEY_REFUSAL, t), "error"))
            .finally(() =>
              setPending((p) => {
                const next = new Set(p);
                next.delete(textId);
                return next;
              }),
            );
        },
      }
    : undefined;

  const heading = <SectionHeading icon={BarChart3} title={t("survey.results")} />;
  switch (view.kind) {
    case "nobody":
      return (
        <section className="space-y-4">
          {heading}
          <EmptyState icon={UserX} title={t("survey.results.nobody.title")}>
            {t("survey.results.nobody.desc")}
          </EmptyState>
        </section>
      );
    case "under":
      return (
        <section className="space-y-4">
          {heading}
          <EmptyState icon={ShieldCheck} title={t("survey.results.under.title", { n: view.responses })}>
            {t("survey.results.under.desc", { min: SURVEY_MIN_ANSWERS })}
          </EmptyState>
        </section>
      );
    case "empty":
      return (
        <section className="space-y-4">
          {heading}
          <EmptyState icon={ListX} title={t("survey.results.empty.title")}>
            {t("survey.results.empty.desc")}
          </EmptyState>
        </section>
      );
    case "items":
      return (
        <section className="space-y-4" aria-labelledby="survey-results">
          <div className="space-y-1">
            <SectionHeading icon={BarChart3} title={<span id="survey-results">{t("survey.results")}</span>} count={view.items.length} />
            <p className="text-sm text-fg-muted">{t(`survey.results.marks.${survey.comments}`)}</p>
          </div>
          {view.items.map((entry, i) => (
            <ItemCard
              key={entry.item.id}
              heading={`${t("survey.item.question", { n: entry.number })} · ${t(`survey.type.${entry.item.type}`)}`}
              index={i}
              count={view.items.length}
            >
              <div className="@container space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <p className="min-w-0 whitespace-pre-wrap font-medium">{entry.item.prompt}</p>
                  <span className="shrink-0 text-sm tabular-nums text-fg-muted">{t("survey.results.answered", { n: entry.result.answered })}</span>
                </div>
                <ItemTally entry={entry} responses={view.responses} density="page" />
                <ItemTexts entry={entry} density="page" marks={marks} />
              </div>
            </ItemCard>
          ))}
        </section>
      );
  }
}
