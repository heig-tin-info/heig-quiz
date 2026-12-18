import { useCallback, useEffect, useRef, useState } from "react";

import { build, useHold } from "./build";
import { answeringAt, parsePath, routeToPath, withQuery, type Route } from "./routePaths";

export * from "./routePaths";

/**
 * How a screen moves the app. `replace` swaps the current history entry
 * instead of pushing one: a page that only ever forwards (the player of a
 * finished retake attempt, which goes to the score) must not be a Back
 * target that bounces the student forward again.
 *
 * The router's own resolves true once the app moved, false when the leave
 * guard kept it on the screen (the assistant says which, ADR-080 P2b); a
 * caller that does not care ignores it, and a stand-in may return nothing.
 */
export type Navigate = (r: Route, options?: NavigateOptions) => void | Promise<boolean>;

export interface NavigateOptions {
  replace?: boolean;
  /**
   * Query parameters the route itself does not carry, added to its address
   * (the pool's search `?q=`, a results tab): the assistant's way to open a
   * screen already filtered (ADR-080 P2b). The screen reads them with
   * `useSearchParam`, as it reads its own.
   */
  query?: Readonly<Record<string, string>>;
}

/**
 * What asks before the app leaves a screen that holds unsaved work (the
 * journal's editor, M4-06): resolves true to leave. One at a time — the
 * screen on view — and null while nothing is at stake.
 */
export type LeaveGuard = () => Promise<boolean>;
let leaveGuard: LeaveGuard | null = null;

/**
 * Asks `ask` before any navigation away while `dirty`: an in-app link or
 * `navigate` (held until it answers), Back and Forward (undone, then redone
 * once it answers yes), and a reload or a closed tab (the browser's own
 * prompt, which is all a page may do there).
 */
export function useLeaveGuard(dirty: boolean, ask: LeaveGuard): void {
  const askRef = useRef(ask);
  askRef.current = ask;
  // ADR-110: unsaved work holds this tab on its build until the screen goes.
  useHold(dirty);
  useEffect(() => {
    if (!dirty) return;
    const guard: LeaveGuard = () => askRef.current();
    leaveGuard = guard;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      if (leaveGuard === guard) leaveGuard = null;
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [dirty]);
}

/**
 * Fired by `useSearchParam` right after it rewrote the query string, and by
 * `navigate` once it moved. `history.replaceState` and `pushState` emit no
 * `popstate`, so two hooks reading the same parameter — the sidebar's
 * category tree and the pool page it drives — each kept their own copy and
 * never saw the other's write. One event, dispatched on `window`, is what
 * makes the query string the single source of truth.
 */
const SEARCH_PARAM_EVENT = "quiz:searchparam";

/** The address on view, query included, as the router last showed it. */
const here = () => window.location.pathname + window.location.search;

export function useRoute(): [Route, Navigate] {
  const [route, setRoute] = useState<Route>(() => parsePath(window.location.pathname));
  const shown = useRef(here());
  useEffect(() => {
    const onPop = () => {
      const guard = leaveGuard;
      if (guard === null) {
        // ADR-110: a stale tab takes the new build on its way to the next
        // screen; the browser has moved already, so a reload lands there. An
        // anchor of the same page (`#…`) is no new screen.
        if (here() !== shown.current && build.mayLoad(answeringAt(shown.current))) {
          build.load(here(), true);
          return;
        }
        shown.current = here();
        setRoute(parsePath(window.location.pathname));
        return;
      }
      // The browser has moved already: put the page back, then ask.
      window.history.pushState(null, "", shown.current);
      void guard().then((ok) => {
        if (!ok) return;
        leaveGuard = null;
        window.history.back();
      });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const navigate = useCallback<Navigate>((r, options) => {
    const path = withQuery(routeToPath(r), options?.query);
    const go = () => {
      // ADR-110: a stale tab loads the new build with the next screen, never
      // from a page where the student answers nor past a leave guard (its
      // screen holds the build until it unmounts).
      if (path !== here() && build.mayLoad(answeringAt(here()))) {
        build.load(path, options?.replace);
        return;
      }
      // The whole address, query included: a click on the page on view
      // drops its `?tab=` too, and lands where the route says.
      if (path !== here()) {
        if (options?.replace) window.history.replaceState(null, "", path);
        else window.history.pushState(null, "", path);
        // No `popstate` either: without this, a page that stays mounted (one
        // classroom to the next) kept the old address's `?tab=`.
        window.dispatchEvent(new Event(SEARCH_PARAM_EVENT));
      }
      shown.current = here();
      setRoute(r);
    };
    const guard = leaveGuard;
    if (guard === null || path === window.location.pathname) {
      go();
      return Promise.resolve(true);
    }
    return guard().then((ok) => {
      if (!ok) return false;
      leaveGuard = null;
      go();
      return true;
    });
  }, []);
  return [route, navigate];
}

/**
 * One query-string parameter as state (tabs inside a page, the selected
 * category of a pool). Reading survives a reload; writing replaces the entry
 * so Back still leaves the page.
 *
 * It listens to `popstate` — Back and Forward move between pages that carry a
 * `?tab=` of their own, and without this the value stayed on whatever the
 * previous page had selected — and to `SEARCH_PARAM_EVENT`, so every instance
 * on the screen re-reads the URL whenever any of them writes it.
 */
export function useSearchParam(name: string, fallback: string): [string, (v: string) => void] {
  const read = useCallback(
    () => new URLSearchParams(window.location.search).get(name) ?? fallback,
    [name, fallback],
  );
  const [value, setValue] = useState(read);
  useEffect(() => {
    const sync = () => setValue(read());
    window.addEventListener("popstate", sync);
    window.addEventListener(SEARCH_PARAM_EVENT, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(SEARCH_PARAM_EVENT, sync);
    };
  }, [read]);
  const set = useCallback(
    (v: string) => {
      const params = new URLSearchParams(window.location.search);
      if (v === fallback) params.delete(name);
      else params.set(name, v);
      const q = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (q ? `?${q}` : ""));
      setValue(v);
      // After the URL changed, never before: a listener reads `location`.
      window.dispatchEvent(new Event(SEARCH_PARAM_EVENT));
    },
    [name, fallback],
  );
  return [value, set];
}

/**
 * A one-time word a redirect left in the address (`?github=` of a GitHub
 * link, `?reactivated` of a sign-in, `?anonymized` of the landing page): its
 * value, or null, and the address without it, the rest of the query and the
 * fragment kept, so a reload or a shared link never says it again.
 */
export function takeSearchParam(name: string): string | null {
  const url = new URL(window.location.href);
  const value = url.searchParams.get(name);
  if (value === null) return null;
  url.searchParams.delete(name);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  return value;
}

/**
 * The first of `names` the address carried when the page loaded, read once
 * and taken out of it by {@link takeSearchParam} after the render (React may
 * run a state initializer twice). Null when none was there.
 */
export function useOneTimeParam(names: readonly string[]): string | null {
  const [found] = useState(() => names.find((n) => new URLSearchParams(window.location.search).has(n)) ?? null);
  useEffect(() => {
    if (found !== null) takeSearchParam(found);
  }, [found]);
  return found;
}
