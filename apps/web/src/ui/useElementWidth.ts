import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * An element's own width in pixels (`clientWidth`), followed as it resizes:
 * a component that lays itself out by the room it is given, not by the
 * viewport's. 0 until measured; jsdom has no layout and, without a
 * `ResizeObserver`, keeps the one measurement.
 */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
