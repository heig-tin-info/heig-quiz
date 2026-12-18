import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, ComponentType, ReactNode, RefCallback } from "react";
import { createPortal } from "react-dom";

import { cx, IconButton as IconButtonBase, iconButtonClass, type IconButtonSize } from "@quiz/ui";

import { useT } from "../i18n";
import { Z } from "./layerStack";

export type IconType = ComponentType<{ className?: string }>;

/** Where a `Tip` opens: above its anchor (flipped below near the top), below it, or at its right. */
export type TipSide = "top" | "bottom" | "right";

/**
 * Instant tooltip (replaces the laggy native `title`): inverted bubble with an
 * arrow, rendered in a portal on hover/focus after 120 ms, flipped below the
 * anchor when it would leave the top edge and clamped to the viewport. Wraps
 * any element; keep the accessible name (`aria-label`) on the control itself —
 * the bubble is aria-hidden. A nullish label and no `media` render the child
 * untouched, and no bubble shows while both are empty.
 * `media` is a picture shown in the SAME bubble, over the label (an avatar
 * enlarged): one bubble, never two stacked ones. `null` means "a picture may
 * come": the wrapper is there already, so the child is not remounted when
 * it arrives.
 * The bubble never takes the focus (portal, `pointer-events-none`, no
 * tabindex) and Escape dismisses it (WCAG 1.4.13). A Tip INSIDE a popup
 * trigger whose panel is open (an ancestor with `aria-haspopup` and
 * `aria-expanded="true"`, a `Popover` or `Menu` trigger) stays shut: the
 * panel says more, and the two would overlap. A plain disclosure row does not
 * silence it. A Tip wrapped AROUND its trigger (`IconButton`, the folded
 * sidebar's avatar) is dismissed by the click that opens the panel, caught
 * on the way down since the trigger keeps its click to itself.
 * `side="right"` opens the bubble beside the anchor, vertically centred: the
 * folded sidebar's icons, where a bubble above would cover the row above.
 * `side="bottom"` opens it below: a toolbar that sits under a bar whose
 * action a bubble above would cover (the document viewer's).
 */
export function Tip({
  label,
  media,
  children,
  className = "inline-flex",
  side = "top",
}: {
  label: string | null | undefined;
  media?: ReactNode;
  children: ReactNode;
  className?: string;
  side?: TipSide;
}) {
  const [tip, setTip] = useState<{
    x: number;
    shift: number;
    top: number;
    bottom: number;
    below: boolean;
  } | null>(null);
  const right = side === "right";
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  // Escape hides the bubble without moving the hover or the focus. Deliberately
  // not part of the layer stack: a tooltip never owns the Escape key.
  useEffect(() => {
    if (!tip) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTip(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tip]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  // The anchor stays put. Move only the bubble, offsetting its arrow by
  // the opposite amount. Measure the layout width, unaffected by tip-in.
  useLayoutEffect(() => {
    const el = bubble.current;
    if (!tip || right || !el) return;
    const clamp = () => {
      const inset = 8 + el.offsetWidth / 2;
      // The stable scrollbar gutter takes space even on a short page.
      const center = Math.max(inset, Math.min(tip.x, document.body.clientWidth - inset));
      const shift = center - tip.x;
      // A tall bubble (a picture, a wrapped label) can need more room below.
      const below = tip.below || (tip.top - 7 - el.offsetHeight < 8 && window.innerHeight - tip.bottom > tip.top);
      if (shift !== tip.shift || below !== tip.below) setTip({ ...tip, shift, below });
    };
    clamp();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(clamp);
    observer.observe(el);
    return () => observer.disconnect();
  }, [tip, right]);
  if (!label && media === undefined) return <>{children}</>;
  const arm = (el: HTMLElement) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if ((!label && !media) || el.closest('[aria-haspopup][aria-expanded="true"]')) return;
      const r = el.getBoundingClientRect();
      setTip({
        x: right ? r.right : Math.min(Math.max(r.left + r.width / 2, 16), document.body.clientWidth - 16),
        shift: 0,
        top: r.top,
        bottom: r.bottom,
        below: side === "bottom" || (!right && r.top < 44),
      });
    }, 120);
  };
  const disarm = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setTip(null);
  };
  return (
    <span
      className={className}
      onMouseEnter={(e) => arm(e.currentTarget)}
      onMouseLeave={disarm}
      onFocus={(e) => arm(e.currentTarget)}
      onBlur={disarm}
      // Capture: a `Menu` trigger inside stops its click from bubbling, and
      // the bubble must still give way to the panel that click opens.
      onClickCapture={disarm}
    >
      {children}
      {tip
        ? createPortal(
            <span
              aria-hidden
              className={`pointer-events-none fixed ${Z.tooltip}`}
              style={
                right
                  ? { left: tip.x + 7, top: (tip.top + tip.bottom) / 2, transform: "translateY(-50%)" }
                  : {
                      left: tip.x + tip.shift,
                      width: "max-content",
                      maxWidth: "calc(100% - 16px)",
                      top: tip.below ? tip.bottom + 7 : tip.top - 7,
                      transform: `translate(-50%, ${tip.below ? "0" : "-100%"})`,
                    }
              }
            >
              <span
                ref={bubble}
                className={cx(
                  "tip-bubble relative block rounded-lg bg-fg text-xs font-medium leading-snug text-canvas",
                  media ? "p-1.5 text-center" : "px-2.5 py-1.5",
                  right ? "origin-left" : tip.below ? "origin-top" : "origin-bottom",
                  !right && "wrap-anywhere",
                  label && label.length > 60 ? "max-w-xs whitespace-normal" : right && "whitespace-nowrap",
                )}
              >
                {media}
                {label && media ? <span className="block px-1 pb-0.5 pt-1.5">{label}</span> : label}
                <span
                  style={right ? undefined : { marginLeft: -tip.shift }}
                  className={cx(
                    "absolute size-2 rotate-45 bg-fg",
                    right
                      ? "-left-1 top-1/2 -translate-y-1/2"
                      : cx("left-1/2 -translate-x-1/2", tip.below ? "-top-1" : "-bottom-1"),
                  )}
                />
              </span>
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}

/**
 * Is this element's text really cut by its ellipsis? A `truncate` label drops
 * what it cannot fit and the reader needs the rest — but ONLY then: a tooltip
 * that repeats a label already fully readable is noise on every row. Pair it
 * with `Tip` and pass the full text as the label only when this says `true`.
 *
 * The answer changes with the width of the frame, so the element is measured
 * again whenever it resizes. The ref is a callback ref rather than a
 * `useRef`: the node may be replaced (wrapping the row in a `Tip` re-parents
 * it), and the measurement has to follow the node that is actually on screen.
 */
export function useTruncated<T extends HTMLElement>(): [RefCallback<T>, boolean] {
  const [node, setNode] = useState<T | null>(null);
  const [truncated, setTruncated] = useState(false);
  useEffect(() => {
    if (!node) return;
    // One pixel of slack: a fractional text width rounds scrollWidth up by
    // itself, and a row that is not clipped must not claim it is.
    const measure = () => setTruncated(node.scrollWidth > node.clientWidth + 1);
    measure();
    // jsdom has no ResizeObserver; the one measurement above still stands.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, truncated];
}

/**
 * {@link IconButton}'s disc as a link to a page OUTSIDE the app, in a new
 * tab (a repository on GitHub, M3-14h): an address one may also copy or
 * open with a modified click, which a button is not. The label is its
 * tooltip and its accessible name; a click on it never opens the row or
 * the card it sits in.
 */
export function IconLink({ label, href, children }: { label: string; href: string; children: React.ReactNode }) {
  return (
    <Tip label={label}>
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        className={iconButtonClass("md")}
      >
        {children}
      </a>
    </Tip>
  );
}

/**
 * Icon-only round button on the shared Tip tooltip (label = accessible name
 * too). The disc, its sizes, `danger` and `active` are `@quiz/ui`'s; this adds
 * the tooltip and the shortcut. With a `disabledReason` the button is
 * disabled and the tooltip says why; a wrapper takes the hover and the focus
 * a disabled button cannot, as `HeldButton` does, and a click on it never
 * reaches the row or the card it sits in.
 */
export function IconButton({
  label,
  shortcut,
  size = "md",
  tipSide,
  disabledReason,
  ...props
}: Omit<ComponentProps<typeof IconButtonBase>, "size" | "label"> & {
  label: string;
  /**
   * The key that does the same thing, as `aria-keyshortcuts` spells it: a
   * letter ("F") or "Space". The tooltip names it in parentheses ("Full
   * screen (F)", "… (Espace)" in French), and assistive technology reads it
   * from the attribute rather than from the name.
   */
  shortcut?: string;
  size?: IconButtonSize;
  /** Where the tooltip opens (`Tip`'s `side`). */
  tipSide?: TipSide;
  /** Why the action cannot be taken now: the button is held, this is its tooltip. */
  disabledReason?: string | null;
}) {
  const t = useT();
  const key = shortcut === "Space" ? t("key.space") : shortcut;
  if (disabledReason) {
    return (
      <Tip label={disabledReason} side={tipSide}>
        <span tabIndex={0} className="rounded-full" onClick={(e) => e.stopPropagation()}>
          <IconButtonBase {...props} label={label} size={size} disabled />
        </span>
      </Tip>
    );
  }
  return (
    <Tip label={key ? `${label} (${key})` : label} side={tipSide}>
      <IconButtonBase {...props} label={label} size={size} aria-keyshortcuts={shortcut} />
    </Tip>
  );
}
