import type { LucideIcon } from "lucide-react";
import { WandSparkles } from "lucide-react";
import type { ReactNode } from "react";

import type { SurveyAnalysisFailure, SurveyAnalysisView, SurveySynthesisView } from "@quiz/contracts";
import { SURVEY_ANALYSIS_MIN_TEXTS, type SurveyAnalysisKind } from "@quiz/domain";

import { wordedRefusal } from "../api";
import { useConfirm } from "../confirm";
import { useT, type Dict } from "../i18n";
import { Badge, Button, Card, FormError, isoDateTime, QueryError, SectionHeading, Skeleton } from "../ui";
import { useSurveyAiLaunch, useSurveyAiText, type SurveyAiView } from "./api";
import { SURVEY_REFUSAL } from "./model";

/** Why the last analysis or synthesis failed, in the words of the page. */
export const ANALYSIS_FAILURE: Record<SurveyAnalysisFailure, keyof Dict> = {
  llm_budget: "survey.analysis.failure.llm_budget",
  llm_not_configured: "survey.analysis.failure.llm_not_configured",
  grader_error: "survey.analysis.failure.grader_error",
};

/** Each kind's words, spelled whole (the unread-key check reads literals). */
const WORDS = {
  staff: {
    title: "survey.analysis",
    desc: "survey.analysis.desc",
    run: "survey.analysis.run",
    rerun: "survey.analysis.rerun",
    running: "survey.analysis.running",
    failed: "survey.analysis.failed",
    tooFewTexts: "survey.analysis.tooFewTexts",
    loadFailed: "survey.analysis.loadFailed",
    replaceTitle: "survey.analysis.replace.title",
  },
  class: {
    title: "survey.synthesis",
    desc: "survey.synthesis.desc",
    run: "survey.synthesis.run",
    rerun: "survey.synthesis.rerun",
    running: "survey.synthesis.running",
    failed: "survey.synthesis.failed",
    tooFewTexts: "survey.synthesis.tooFewTexts",
    loadFailed: "survey.synthesis.loadFailed",
    replaceTitle: "survey.synthesis.replace.title",
  },
} as const satisfies Record<SurveyAnalysisKind, Record<string, keyof Dict>>;

/** A kind's stored text, as its view carries it. */
export type SurveyAiTextOf = {
  staff: NonNullable<SurveyAnalysisView["analysis"]>;
  class: NonNullable<SurveySynthesisView["synthesis"]>;
};
const textOf = <K extends SurveyAnalysisKind>(view: SurveyAiView[K]): SurveyAiTextOf[K] | null =>
  ("analysis" in view ? view.analysis : view.synthesis) as SurveyAiTextOf[K] | null;

/** What a kind puts in the shell's card: labels before the date, actions after it, a notice above the text, and a body in its place. */
export interface SurveyAiTextCard {
  tags?: ReactNode;
  actions?: ReactNode;
  notice?: ReactNode;
  body?: ReactNode;
}

/**
 * The shell of a closed survey's two AI texts (ADR-153 §22): the teacher's
 * analysis and the class synthesis, each a secondary act of the page,
 * whose primary stays Present. Absent with nothing stored and no model,
 * or under the minimum of responses (the results say so); otherwise its
 * description or why it is not offered (`comments_never`, too few texts);
 * the button that asks for it, or again after a confirmation; a line while
 * it runs and one for the last failure, the text before it kept; the
 * launch's worded refusal; and the text in a card labelled as the AI's
 * (the grading's own label), shown as stored: line breaks kept, never
 * Markdown. What differs is the kind's (`card`).
 */
export function SurveyAiTextSection<K extends SurveyAnalysisKind>(props: {
  surveyId: string;
  kind: K;
  icon: LucideIcon;
  /** The confirmation's message before a text is replaced. */
  replaceMessage: (text: SurveyAiTextOf[K]) => keyof Dict;
  /** The kind's parts of the card, by its text and whether one is being written. */
  card: (text: SurveyAiTextOf[K], running: boolean) => SurveyAiTextCard;
  /** The run button is hidden (the analysis while it is edited). */
  runHidden?: boolean;
  /** Called as a new text is asked for (the analysis drops its draft). */
  onLaunch?: () => void;
}) {
  const t = useT();
  const query = useSurveyAiText(props.surveyId, props.kind);
  if (query.isPending) return <Skeleton className="h-24 w-full" />;
  if (query.isError) return <QueryError title={t(WORDS[props.kind].loadFailed)} query={query} />;
  const view = query.data;
  // Nothing to offer and nothing stored: the section is not there (the results say why under the minimum).
  if (textOf<K>(view) === null && (view.offer === "llm_off" || view.offer === "under_minimum")) return null;
  return <AiTextBody {...props} view={view} />;
}

function AiTextBody<K extends SurveyAnalysisKind>({
  surveyId,
  kind,
  icon,
  replaceMessage,
  card,
  runHidden = false,
  onLaunch,
  view,
}: Parameters<typeof SurveyAiTextSection<K>>[0] & { view: SurveyAiView[K] }) {
  const t = useT();
  const confirm = useConfirm();
  const launch = useSurveyAiLaunch(surveyId, kind);
  const words = WORDS[kind];
  const running = view.runningSince !== null || launch.isPending;
  const text = textOf<K>(view);
  const parts = text ? card(text, running) : {};

  const start = async () => {
    const replace =
      text === null ||
      (await confirm({ title: t(words.replaceTitle), message: t(replaceMessage(text)), confirmLabel: t(words.rerun) }));
    if (!replace) return;
    onLaunch?.();
    launch.mutate();
  };

  const reason =
    view.offer === "comments_never"
      ? t("survey.synthesis.never")
      : view.offer === "too_few_texts"
        ? t(words.tooFewTexts, { min: SURVEY_ANALYSIS_MIN_TEXTS })
        : null;
  const status = running ? t(words.running) : view.failure !== null ? t(words.failed, { reason: t(ANALYSIS_FAILURE[view.failure]) }) : null;

  return (
    <section className="space-y-3" aria-labelledby={`survey-ai-${kind}`} data-testid={`survey-ai-${kind}`}>
      <SectionHeading
        icon={icon}
        title={<span id={`survey-ai-${kind}`}>{t(words.title)}</span>}
        actions={
          view.offer === "available" && !runHidden ? (
            <Button size="sm" variant="secondary" loading={running} disabled={running} onClick={() => void start()}>
              {running ? null : <WandSparkles />} {t(text === null ? words.run : words.rerun)}
            </Button>
          ) : null
        }
      />
      {text === null || reason ? <p className="text-sm text-fg-muted">{reason ?? t(words.desc)}</p> : null}
      {status ? (
        <p role="status" className={view.failure !== null && !running ? "text-sm text-danger" : "text-sm text-fg-muted"}>
          {status}
        </p>
      ) : null}
      <FormError error={launch.error} describe={(e) => wordedRefusal(e, SURVEY_REFUSAL, t)} />
      {text ? (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            <Badge tone="blue">{t("grading.source.llm")}</Badge>
            {parts.tags}
            <span>{t("survey.analysis.generatedAt", { date: isoDateTime(text.generatedAt) })}</span>
            {parts.actions}
          </div>
          {parts.notice}
          {/* As stored: its line breaks kept, never Markdown, a link nor HTML. */}
          {parts.body ?? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text.text}</p>}
        </Card>
      ) : null}
    </section>
  );
}
