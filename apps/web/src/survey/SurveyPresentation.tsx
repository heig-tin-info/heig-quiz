import { SURVEY_MIN_ANSWERS } from "@quiz/domain";

import { refusalCodeOf } from "../api";
import { useT } from "../i18n";
import type { Navigate } from "../router";
import { cx, isoDateTime, Kbd, PageError, ProjectionWall, useWallSteps, WallError, WallLoading, WallScreen } from "../ui";
import { wallLabels } from "../wallLabels";
import { useSurvey, useSurveyPresentation } from "./api";
import { ItemTally, ItemTexts } from "./ItemResult";
import { resultsView, type ResultsView } from "./results";

/**
 * A closed survey's results projected in class (ADR-153 §21, F-SURV-25):
 * `GET /surveys/:id/presentation`, the results with the free texts the
 * class sees only — the server's own list, never the staff's filtered here,
 * and never a copy kept from an earlier visit (`useSurveyPresentation`).
 * Nothing on it is marked (§20): the marks are the results page's.
 *
 * The correction projection's wall (`ProjectionWall`, DESIGN.md,
 * "Correction projection"). The first screen is the survey and its count of
 * responses; then one per question, with its tally at the wall's density
 * and the texts the class sees.
 *
 *   - Type: the projection's scale, the room reads it.
 *   - Color: no accent; the bars are the scale's amber and blue, the
 *     choices `info`, as the poll's.
 *   - Space: a screen per question; tight inside a chart, generous between
 *     the question, its figures and its texts.
 *   - Finish: hairlines, thin bars, no card.
 *
 * Its one action is walking the questions; nothing on it writes. Under the
 * minimum, or with nobody, the first screen says the count and why, and
 * nothing follows.
 */
export function SurveyPresentation({ id, navigate }: { id: string; navigate: Navigate }) {
  const t = useT();
  const detail = useSurvey(id);
  const presentation = useSurveyPresentation(id);
  const back = () => navigate({ view: "survey", id });

  if (detail.isPending || presentation.isPending) return <WallLoading />;
  const failed = detail.isError ? detail : presentation.isError ? presentation : null;
  if (failed) {
    // Before the close the server refuses (`409 wrong_state`, §16): said in the reader's language.
    const early = refusalCodeOf(failed.error) === "wrong_state";
    return (
      <WallError>
        <PageError
          title={t("survey.results.loadFailed")}
          error={early ? null : failed.error}
          onRetry={() => void failed.refetch()}
          retrying={failed.isFetching}
          fallback={t(early ? "survey.present.notClosed" : "error.server")}
        />
      </WallError>
    );
  }
  const survey = detail.data!;
  return <Wall title={survey.title} closesAt={survey.closesAt} view={resultsView(survey.items, presentation.data!)} onBack={back} />;
}

/** The question's step on the wall, by its length: a long question steps down, never truncated (DESIGN.md, "Projection"). */
const promptScale = (prompt: string): string =>
  prompt.length <= 60
    ? "text-[clamp(26px,3.6vw,56px)]"
    : prompt.length <= 140
      ? "text-[clamp(22px,2.8vw,44px)]"
      : "text-[clamp(19px,2.2vw,34px)]";

function Wall({ title, closesAt, view, onBack }: { title: string; closesAt: string | null; view: ResultsView; onBack: () => void }) {
  const t = useT();
  const items = view.kind === "items" ? view.items : [];
  /** The first screen, then one per question. */
  const count = 1 + items.length;
  const wall = useWallSteps(count);
  const hint = (
    <>
      <Kbd>↓</Kbd> <Kbd>↑</Kbd> {t("correction.keys.move")} · <Kbd>F</Kbd> {t("correction.keys.fullscreen")}
    </>
  );
  const responses = view.kind === "nobody" ? 0 : view.responses;
  const why = view.kind === "nobody" ? t("survey.results.nobody.desc") : view.kind === "under" ? t("survey.results.under.desc", { min: SURVEY_MIN_ANSWERS }) : null;

  return (
    <ProjectionWall
      wall={wall}
      labels={wallLabels(t, t("survey.present.back"))}
      onBack={onBack}
      title={<span className="truncate text-sm font-bold">{title}</span>}
      steps={items.map((entry, index) => ({ screen: index + 1, text: entry.number, label: t("survey.item.question", { n: entry.number }) }))}
    >
      <div className="mx-auto max-w-[1280px] px-8 max-sm:px-4">
        <WallScreen wall={wall} index={0} count={count} label={title} hint={hint}>
          <div className="my-auto space-y-6">
            <p className="text-[clamp(13px,1.1vw,18px)] font-semibold uppercase tracking-wide text-fg-faint">
              {t("survey.kind")}
              {closesAt ? ` · ${t("survey.status.closed", { date: isoDateTime(closesAt) })}` : null}
            </p>
            <h1 className="text-[clamp(30px,4.6vw,68px)] font-bold leading-tight tracking-[-0.03em] text-balance">{title}</h1>
            <p className="flex items-baseline gap-3">
              <span className="font-mono text-[clamp(34px,4.2vw,64px)] font-semibold tabular-nums">{responses}</span>
              <span className="text-[clamp(16px,1.6vw,26px)] text-fg-muted">{t("survey.present.responses")}</span>
            </p>
            {why ? <p className="max-w-[60ch] text-[clamp(16px,1.6vw,26px)] text-fg-muted">{why}</p> : null}
          </div>
        </WallScreen>
        {view.kind === "items"
          ? items.map((entry, index) => (
              <WallScreen
                key={entry.item.id}
                wall={wall}
                index={index + 1}
                count={count}
                label={t("survey.item.question", { n: entry.number })}
                hint={hint}
              >
                <div className="space-y-3">
                  <p className="flex flex-wrap items-baseline justify-between gap-x-6 text-[clamp(13px,1.1vw,18px)] font-semibold uppercase tracking-wide text-fg-faint">
                    <span>{t("survey.item.question", { n: entry.number })}</span>
                    <span className="normal-case tracking-normal tabular-nums">{t("survey.results.answered", { n: entry.result.answered })}</span>
                  </p>
                  <h2 className={cx("whitespace-pre-wrap font-bold leading-tight tracking-[-0.02em]", promptScale(entry.item.prompt))}>
                    {entry.item.prompt}
                  </h2>
                </div>
                <div className="@container">
                  <ItemTally entry={entry} responses={view.responses} density="wall" />
                </div>
                {/* The texts the class sees, as the server listed them; none shown, no heading. */}
                {entry.texts.length > 0 ? <ItemTexts entry={entry} density="wall" /> : null}
              </WallScreen>
            ))
          : null}
      </div>
    </ProjectionWall>
  );
}
