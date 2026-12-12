import { ArrowLeft, Maximize2, Minimize2, Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { SURVEY_MIN_ANSWERS } from "@quiz/domain";
import { prefersReducedMotion } from "@quiz/ui";

import { refusalCodeOf } from "../api";
import { useT } from "../i18n";
import type { Navigate } from "../router";
import { useProjectionTheme } from "../theme";
import { cx, IconButton, isoDateTime, isTyping, Kbd, PageError, Skeleton, useFullscreen } from "../ui";
import { useSurvey, useSurveyPresentation } from "./api";
import { ItemTally, ItemTexts } from "./ItemResult";
import { resultsView, type ResultsView } from "./results";

/**
 * A closed survey's results projected in class (ADR-153 §21, F-SURV-10):
 * `GET /surveys/:id/presentation`, the results with the free texts the
 * class sees only — the server's own list, never the staff's filtered here.
 * Nothing on it is marked (§20): the marks are the results page's.
 *
 * The correction projection's wall (DESIGN.md, "Correction projection"):
 * chrome-less, dark by default, the `clamp()` scale, one viewport-high
 * section per screen, snapped. The first screen is the survey and its
 * count of responses; then one per question. ↓/↑ (PageDown/PageUp, the
 * presenter's clicker, j/k, space) walk them, a stepper of question numbers
 * jumps; F full screen, T theme.
 *
 *   - Type: the projection's scale, the room reads it.
 *   - Color: no accent; the bars are the scale's amber and blue, the
 *     choices `info`, as the poll's.
 *   - Space: a screen per question; tight inside a chart, generous between
 *     the question, its figures and its texts.
 *   - Finish: hairlines, thin bars, no card.
 *
 * Its one action is walking the questions; nothing on it writes.
 * Under the minimum, or with nobody, the first screen says the count and
 * why nothing follows.
 */
export function SurveyPresentation({ id, navigate }: { id: string; navigate: Navigate }) {
  const t = useT();
  const detail = useSurvey(id);
  const presentation = useSurveyPresentation(id);
  const back = () => navigate({ view: "survey", id });

  if (detail.isPending || presentation.isPending) {
    return (
      <main className="flex h-dvh flex-col gap-8 bg-canvas p-[clamp(16px,4vw,64px)] text-fg" aria-busy>
        <Skeleton className="h-6 w-72" />
        <Skeleton className="h-16 w-4/5" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </main>
    );
  }
  const failed = detail.isError ? detail : presentation.isError ? presentation : null;
  if (failed) {
    // Before the close the server refuses (`409 wrong_state`, §16): said in the reader's language.
    const early = refusalCodeOf(failed.error) === "wrong_state";
    return (
      <main className="grid min-h-dvh place-items-center bg-canvas p-4 text-fg">
        <div className="w-full max-w-130">
          <PageError
            title={t("survey.results.loadFailed")}
            error={early ? null : failed.error}
            onRetry={() => void failed.refetch()}
            retrying={failed.isFetching}
            fallback={t(early ? "survey.present.notClosed" : "error.server")}
          />
        </div>
      </main>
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
  const { dark, toggle: toggleTheme } = useProjectionTheme();
  const [fullscreen, toggleFullscreen] = useFullscreen();
  const [current, setCurrent] = useState(0);
  const items = view.kind === "items" ? view.items : [];
  /** The first screen, then one per question. */
  const screens = 1 + items.length;
  const scroller = useRef<HTMLElement>(null);
  const sections = useRef<(HTMLElement | null)[]>([]);

  const go = useCallback(
    (index: number) => {
      const target = Math.max(0, Math.min(screens - 1, index));
      setCurrent(target);
      // The wall scrolls, never the document: `scrollIntoView` would move both,
      // and the sticky strip with the page. Under the 64 px strip.
      const section = sections.current[target];
      if (section) scroller.current?.scrollTo?.({ top: section.offsetTop - 64, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    },
    [screens],
  );

  // Scrolled by hand, the stepper follows the section that holds the middle of the screen.
  useEffect(() => {
    const root = scroller.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) setCurrent(sections.current.indexOf(entry.target as HTMLElement));
      },
      { root, rootMargin: "-45% 0px -45% 0px" },
    );
    for (const section of sections.current) if (section) observer.observe(section);
    return () => observer.disconnect();
  }, [screens]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      if (["arrowdown", "pagedown", "j", " "].includes(k)) {
        e.preventDefault();
        go(current + 1);
      } else if (["arrowup", "pageup", "k"].includes(k)) {
        e.preventDefault();
        go(current - 1);
      } else if (k === "f") {
        e.preventDefault();
        toggleFullscreen();
      } else if (k === "t") {
        e.preventDefault();
        toggleTheme();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, go, toggleFullscreen, toggleTheme]);

  const section = (index: number, label: string, body: ReactNode) => (
    <section
      key={index}
      ref={(el) => {
        sections.current[index] = el;
      }}
      aria-label={label}
      className="flex min-h-[calc(100dvh-4rem)] snap-start flex-col gap-7 border-b border-line pb-8 pt-10"
    >
      {body}
      <footer className="mt-auto flex items-center justify-between gap-4 text-[13px] text-fg-faint max-sm:hidden">
        <span className="flex flex-wrap items-center gap-1.5">
          <Kbd>↓</Kbd> <Kbd>↑</Kbd> {t("survey.present.keys.move")} · <Kbd>F</Kbd> {t("correction.keys.fullscreen")}
        </span>
        <span className="tabular-nums">
          {index + 1} / {screens}
        </span>
      </footer>
    </section>
  );

  const responses = view.kind === "nobody" ? 0 : view.responses;
  const why =
    view.kind === "nobody"
      ? t("survey.results.nobody.desc")
      : view.kind === "under"
        ? t("survey.results.under.desc", { min: SURVEY_MIN_ANSWERS })
        : view.kind === "empty"
          ? t("survey.results.empty.desc")
          : null;

  return (
    <main ref={scroller} className="relative h-dvh snap-y snap-proximity scroll-pt-16 overflow-y-auto bg-canvas text-fg">
      <header className="sticky top-0 z-10 flex h-16 items-center gap-4 border-b border-line bg-canvas/90 px-6 backdrop-blur-sm max-sm:px-4">
        <span className="-ml-2 flex min-w-0 items-center gap-2">
          <IconButton label={t("survey.present.back")} onClick={onBack}>
            <ArrowLeft />
          </IconButton>
          <span className="truncate text-sm font-bold">{title}</span>
        </span>
        {items.length > 0 ? (
          <nav aria-label={t("survey.items")} className="mx-auto flex gap-1.5 max-lg:hidden">
            {items.map((entry, index) => (
              <button
                key={entry.item.id}
                type="button"
                onClick={() => go(index + 1)}
                aria-current={index + 1 === current ? "step" : undefined}
                aria-label={t("survey.item.question", { n: entry.number })}
                className={cx(
                  "grid size-8 place-items-center rounded-full text-xs font-semibold tabular-nums",
                  index + 1 === current ? "bg-surface-3 text-fg" : "text-fg-faint hover:text-fg",
                )}
              >
                {entry.number}
              </button>
            ))}
          </nav>
        ) : null}
        <span className="ml-auto flex items-center gap-2 lg:ml-0">
          <IconButton label={dark ? t("menu.lightTheme") : t("menu.darkTheme")} shortcut="T" onClick={toggleTheme}>
            {dark ? <Sun /> : <Moon />}
          </IconButton>
          <IconButton label={fullscreen ? t("poll.exitFullscreen") : t("poll.fullscreen")} shortcut="F" onClick={toggleFullscreen}>
            {fullscreen ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        </span>
      </header>

      <div className="mx-auto max-w-[1280px] px-8 max-sm:px-4">
        {section(
          0,
          title,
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
          </div>,
        )}
        {view.kind === "items"
          ? items.map((entry, index) =>
              section(
                index + 1,
                t("survey.item.question", { n: entry.number }),
                <>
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
                </>,
              ),
            )
          : null}
      </div>
    </main>
  );
}
