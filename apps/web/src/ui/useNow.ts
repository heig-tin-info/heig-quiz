import { useEffect, useState } from "react";

/** One shared timer per interval, and who listens to it. */
const tickers = new Map<number, { timer: ReturnType<typeof setInterval>; listeners: Set<() => void> }>();

function onTick(intervalMs: number, listener: () => void): () => void {
  let ticker = tickers.get(intervalMs);
  if (!ticker) {
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
      for (const l of listeners) l();
    }, intervalMs);
    ticker = { timer, listeners };
    tickers.set(intervalMs, ticker);
  }
  ticker.listeners.add(listener);
  return () => {
    ticker.listeners.delete(listener);
    if (ticker.listeners.size > 0) return;
    clearInterval(ticker.timer);
    tickers.delete(intervalMs);
  };
}

/**
 * The app's one ticking clock: re-renders the caller every `intervalMs` with
 * `read()` — the browser's time by default, the SERVER's on the live path
 * (`useServerClock().now`, which must be stable). Every caller of an interval
 * shares one timer and moves in the same tick, so two countdowns on a screen
 * never disagree by a second. Call it in the LEAF that shows the time: the
 * component that calls it re-renders with every tick, and so does everything
 * under it.
 */
export function useNow(intervalMs = 30_000, read: () => number = Date.now): number {
  const [now, setNow] = useState(read);
  useEffect(() => {
    // A new clock is read at once, not a tick later.
    setNow(read());
    return onTick(intervalMs, () => setNow(read()));
  }, [intervalMs, read]);
  return now;
}
