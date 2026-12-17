/**
 * The window's media queries, and the page's own theme, read one way for the
 * app and the question types alike. Where `matchMedia` does not exist (a
 * test, the server) the answer is the caller's `fallback`: the layout it
 * would rather draw there.
 */
import { useCallback, useSyncExternalStore } from "react";

const supported = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function";

/** True when `query` matches, following the window as it changes. */
export function useMediaQuery(query: string, fallback = false): boolean {
  // Stable per query: a new function each render would resubscribe each render.
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!supported()) return () => {};
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => (supported() ? window.matchMedia(query).matches : fallback),
    () => fallback,
  );
}

/** Whether the reader asked for no motion (`prefers-reduced-motion`); false where it cannot be asked. */
export function prefersReducedMotion(): boolean {
  return supported() && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Whether the page is drawn dark (`html.dark`, which the web app's theme sets),
 * following it as it changes. A surface that paints its own colours (Monaco,
 * a canvas) reads it here, or it keeps the theme it was first drawn in (#1293).
 */
export function usePageDark(): boolean {
  return useSyncExternalStore(subscribePageClass, readPageDark, () => false);
}

const readPageDark = (): boolean =>
  typeof document !== "undefined" && document.documentElement.classList.contains("dark");

function subscribePageClass(onChange: () => void): () => void {
  if (typeof MutationObserver === "undefined" || typeof document === "undefined") return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}
