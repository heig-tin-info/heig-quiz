import { Eye, EyeOff, ListChecks } from "lucide-react";
import { useState } from "react";

import { isEvaluationOpen } from "@quiz/domain";

import { useT } from "../i18n";
import type { Route } from "../router";
import {
  Button,
  EmptyState,
  Kbd,
  PageError,
  ProjectionWall,
  useWallSteps,
  WallError,
  WallLoading,
  WallScreen,
} from "../ui";
import { wallLabels } from "../wallLabels";
import { isNotOver } from "./ByQuestionView";
import { CorrectionQuestion } from "./CorrectionQuestion";
import { useEvaluation, useResultsByQuestion } from "../evaluation/api";

/**
 * The correction of a graded evaluation, projected in class (F-RES-03,
 * ADR-033): the Results "Questions" tab on a beamer, fed by the same
 * endpoint and the same cache.
 *
 * One viewport-high section per question, snapped; ↑/↓ (PageUp/PageDown, the
 * presenter's clicker, j/k, space) walk them, a stepper of question numbers
 * jumps. The wall is the shared `ProjectionWall` (`ui/projectionWall.tsx`):
 * chrome-less and dark by default, like the poll projection.
 *
 *   - Type: the projection's `clamp()` scale — the room reads it.
 *   - Color: one accent use, the primary "Reveal the answers". Green, red and
 *     amber are the verdicts, never a decoration.
 *   - Space: a screen per question; tight inside a choice, generous between
 *     the head, the statement and the answers.
 *   - Finish: hairlines between rows, thin bars, no card.
 *
 * The ONE primary action is revealing the answers (R): the screen opens with
 * the key and the verdicts hidden, so the room can think before it is told.
 * The explanation (E) is a second, quieter switch, offered only on a question
 * that has one.
 */
export function CorrectionProjection({
  evaluationId,
  navigate,
}: {
  evaluationId: string;
  navigate: (r: Route) => void;
}) {
  const t = useT();
  const [revealed, setRevealed] = useState(false);
  const [explained, setExplained] = useState(false);

  const questions = useResultsByQuestion(evaluationId);
  // The title, and nothing else: the screen works without it.
  const evaluation = useEvaluation(evaluationId, { retry: false });

  const list = questions.data ?? [];
  const wall = useWallSteps(list.length);
  const hasExplanation = list[wall.current]?.explanation != null;

  const back = () => navigate({ view: "results", evaluationId });
  const title = evaluation.data?.evaluation.title;
  const stillOpen = evaluation.data !== undefined && isEvaluationOpen(evaluation.data.evaluation.state);
  const handedIn = stillOpen ? (list[0]?.papers ?? 0) : null;

  if (questions.isLoading) return <WallLoading />;
  if (questions.isError) {
    // Before the close the server refuses (ADR-033): say so in the reader's
    // language rather than in the server's.
    const early = isNotOver(questions.error);
    return (
      <WallError>
        <PageError
          title={t("correction.loadFailed")}
          error={early ? null : questions.error}
          onRetry={() => void questions.refetch()}
          retrying={questions.isFetching}
          fallback={t(early ? "results.byQuestion.notOver" : "error.server")}
        />
      </WallError>
    );
  }

  return (
    <ProjectionWall
      wall={wall}
      labels={wallLabels(t, t("correction.back"))}
      onBack={back}
      title={
        <>
          <span className="truncate text-sm font-bold">
            {t("correction.title")}
            {title ? ` · ${title}` : null}
          </span>
          {/* A published correction of an exercise still open (ADR-050):
              the papers counted are those handed in so far, read on load. */}
          {handedIn !== null ? (
            <span className="shrink-0 text-[13px] tabular-nums text-fg-muted max-sm:hidden">
              · {t("correction.handedIn", { n: handedIn })}
            </span>
          ) : null}
        </>
      }
      steps={list.map((_, index) => ({ screen: index, text: index + 1, label: t("correction.question", { n: index + 1 }) }))}
      keys={{ r: () => setRevealed((on) => !on), e: () => setExplained((on) => !on) }}
      actions={
        hasExplanation ? (
          <Button size="sm" variant="secondary" aria-pressed={explained} onClick={() => setExplained((on) => !on)}>
            {t("correction.explanation")}
          </Button>
        ) : null
      }
      primary={
        <Button size="sm" onClick={() => setRevealed((on) => !on)}>
          {revealed ? <EyeOff /> : <Eye />} {t(revealed ? "correction.hide" : "correction.reveal")}
        </Button>
      }
    >
      {list.length === 0 ? (
        <div className="mx-auto max-w-130 p-8">
          <EmptyState icon={ListChecks} title={t("results.byQuestion.empty.title")}>
            {t("results.byQuestion.empty.body")}
          </EmptyState>
        </div>
      ) : (
        <div className="mx-auto max-w-[1280px] px-8 max-sm:px-4">
          {list.map((q, index) => (
            <WallScreen
              key={q.item.id}
              wall={wall}
              index={index}
              count={list.length}
              label={t("correction.question", { n: index + 1 })}
              hint={
                <>
                  <Kbd>↓</Kbd> <Kbd>↑</Kbd> {t("correction.keys.move")} · <Kbd>R</Kbd> {t("correction.keys.reveal")} · <Kbd>E</Kbd>{" "}
                  {t("correction.keys.explanation")} · <Kbd>F</Kbd> {t("correction.keys.fullscreen")}
                </>
              }
            >
              <CorrectionQuestion q={q} number={index + 1} revealed={revealed} explained={explained} />
            </WallScreen>
          ))}
        </div>
      )}
    </ProjectionWall>
  );
}
