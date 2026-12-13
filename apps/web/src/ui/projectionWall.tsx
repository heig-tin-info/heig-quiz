import { ArrowLeft, Maximize2, Minimize2, Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { prefersReducedMotion } from "@quiz/ui";

import { useT } from "../i18n";
import { useProjectionTheme } from "../theme";
import { Kbd, Skeleton } from "./feedback";
import { cx, IconButton } from "./layers";
import { isTyping, useFullscreen } from "./state";

/*
 * The wall: a screen of results thrown on a beamer (DESIGN.md, "Correction
 * projection"), shared by the correction of an evaluation and the
 * presentation of a survey. Chrome-less, dark by default
 * (`useProjectionTheme`), one viewport-high screen per step, snapped,
 * under a 64 px sticky strip: the way back, the title, a stepper, the
 * caller's controls, theme and full screen.
 *
 * The shell words its own controls (the stepper, theme, full screen, the
 * keys); the caller names the way back and adds its own keys and hints.
 */

/** The height of the sticky strip, which a screen is scrolled under. */
const STRIP = 64;

export interface WallSteps {
  /** The number of screens. */
  count: number;
  /** The screen on view, from 0. */
  current: number;
  /** Moves to a screen, clamped to the first and the last. */
  go: (index: number) => void;
  /** The wall's own scrolling box. */
  scroller: RefObject<HTMLElement | null>;
  /** The ref of screen `index`. */
  register: (index: number) => (el: HTMLElement | null) => void;
}

/**
 * The screens of a wall: which one is on view, and the move to another.
 * A move scrolls the wall's own box and never the document — the browser's
 * `scrollIntoView` scrolls every scrolling ancestor, the document's too,
 * which takes the sticky strip off the top. Scrolled by hand (a wheel, a
 * touchpad), the current screen follows the one that holds the middle.
 */
export function useWallSteps(count: number): WallSteps {
  const [current, setCurrent] = useState(0);
  const scroller = useRef<HTMLElement | null>(null);
  const sections = useRef<(HTMLElement | null)[]>([]);

  const go = useCallback(
    (index: number) => {
      const target = Math.max(0, Math.min(count - 1, index));
      setCurrent(target);
      const section = sections.current[target];
      if (section) scroller.current?.scrollTo?.({ top: section.offsetTop - STRIP, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    },
    [count],
  );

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
  }, [count]);

  const register = useCallback(
    (index: number) => (el: HTMLElement | null) => {
      sections.current[index] = el;
    },
    [],
  );
  // A screen that goes (the class synthesis withdrawn while it is shown, the wall read again) leaves the last one current.
  return { count, current: Math.max(0, Math.min(current, count - 1)), go, scroller, register };
}

/**
 * The wall's keys: ↓, PageDown, j and space to the next screen, ↑, PageUp
 * and k to the previous one (a presenter's clicker sends PageDown/PageUp),
 * and the caller's own (`extra`, by lower-case key). Never while typing,
 * never with a modifier.
 */
function useWallKeys({ current, go, extra = {} }: { current: number; go: (index: number) => void; extra?: Record<string, () => void> }) {
  const keys = useRef(extra);
  keys.current = extra;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      const action = ["arrowdown", "pagedown", "j", " "].includes(k)
        ? () => go(current + 1)
        : ["arrowup", "pageup", "k"].includes(k)
          ? () => go(current - 1)
          : keys.current[k];
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, go]);
}

/** One button of the stepper: the screen it goes to, its short text and its name. */
export interface WallStep {
  screen: number;
  text: ReactNode;
  label: string;
}

/**
 * The wall itself: the scrolling `main`, the sticky strip and the screens
 * (`children`, each a {@link WallScreen}). The strip holds the way back,
 * the title, the stepper (from `lg` up), then `actions`, theme and full
 * screen, then `primary`. It owns the keys (`useWallKeys`): the moves, T
 * for the theme, F for the full screen, and the caller's `keys`.
 */
export function ProjectionWall({
  wall,
  backLabel,
  onBack,
  title,
  steps,
  actions,
  primary,
  keys,
  children,
}: {
  wall: WallSteps;
  /** The way back's name: each screen's own. */
  backLabel: string;
  onBack: () => void;
  title: ReactNode;
  steps: readonly WallStep[];
  actions?: ReactNode;
  primary?: ReactNode;
  /** The caller's own keys, by lower-case key (the correction's R and E). */
  keys?: Record<string, () => void>;
  children: ReactNode;
}) {
  const t = useT();
  const { dark, toggle: toggleTheme } = useProjectionTheme();
  const [fullscreen, toggleFullscreen] = useFullscreen();
  useWallKeys({ current: wall.current, go: wall.go, extra: { ...keys, f: toggleFullscreen, t: toggleTheme } });
  return (
    <main ref={wall.scroller} className="relative h-dvh snap-y snap-proximity scroll-pt-16 overflow-y-auto bg-canvas text-fg">
      <header className="sticky top-0 z-10 flex h-16 items-center gap-4 border-b border-line bg-canvas/90 px-6 backdrop-blur-sm max-sm:px-4">
        <span className="-ml-2 flex min-w-0 items-center gap-2">
          <IconButton label={backLabel} onClick={onBack}>
            <ArrowLeft />
          </IconButton>
          {title}
        </span>
        {steps.length > 0 ? (
          <nav aria-label={t("wall.steps")} className="mx-auto flex gap-1.5 max-lg:hidden">
            {steps.map((step) => (
              <button
                key={step.screen}
                type="button"
                onClick={() => wall.go(step.screen)}
                aria-current={step.screen === wall.current ? "step" : undefined}
                aria-label={step.label}
                className={cx(
                  "grid size-8 place-items-center rounded-full text-xs font-semibold tabular-nums",
                  step.screen === wall.current ? "bg-surface-3 text-fg" : "text-fg-faint hover:text-fg",
                )}
              >
                {step.text}
              </button>
            ))}
          </nav>
        ) : null}
        <span className="ml-auto flex items-center gap-2 lg:ml-0">
          {actions}
          <IconButton label={dark ? t("menu.lightTheme") : t("menu.darkTheme")} shortcut="T" onClick={toggleTheme}>
            {dark ? <Sun /> : <Moon />}
          </IconButton>
          <IconButton label={fullscreen ? t("poll.exitFullscreen") : t("poll.fullscreen")} shortcut="F" onClick={toggleFullscreen}>
            {fullscreen ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
          {primary}
        </span>
      </header>
      {children}
    </main>
  );
}

/**
 * One screen of the wall, snapped, at least the viewport under the strip
 * high; its footer the keys (the moves, then `extraHint`, then F) and
 * "n / total".
 */
export function WallScreen({
  wall,
  index,
  label,
  extraHint,
  children,
}: {
  wall: WallSteps;
  index: number;
  label: string;
  /** The caller's own keys, between the moves and the full screen (the correction's R and E). */
  extraHint?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <section
      ref={wall.register(index)}
      aria-label={label}
      className="flex min-h-[calc(100dvh-4rem)] snap-start flex-col gap-7 border-b border-line pb-8 pt-10"
    >
      {children}
      <footer className="mt-auto flex items-center justify-between gap-4 text-[13px] text-fg-faint max-sm:hidden">
        <span className="flex flex-wrap items-center gap-1.5">
          <Kbd>↓</Kbd> <Kbd>↑</Kbd> {t("wall.keys.move")} · {extraHint}
          <Kbd>F</Kbd> {t("wall.keys.fullscreen")}
        </span>
        <span className="tabular-nums">
          {index + 1} / {wall.count}
        </span>
      </footer>
    </section>
  );
}

/** The wall while its data loads: the strip's and the first screen's shapes. */
export function WallLoading() {
  return (
    <main className="flex h-dvh flex-col gap-8 bg-canvas p-[clamp(16px,4vw,64px)] text-fg" aria-busy>
      <Skeleton className="h-6 w-72" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-16 w-4/5" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
    </main>
  );
}

/** The wall when its data could not be read: the caller's `PageError`, centred. */
export function WallError({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas p-4 text-fg">
      <div className="w-full max-w-130">{children}</div>
    </main>
  );
}
