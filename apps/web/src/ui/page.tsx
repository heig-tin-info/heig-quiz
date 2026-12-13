import { PenLine } from "lucide-react";
import { Fragment, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";

import { card, NotePanel, prefersReducedMotion } from "@quiz/ui";

import { Button } from "./controls";
import { Fab, type PagePrimary } from "./fab";
import { Skeleton } from "./feedback";
import { cx, HelpIcon, LG_PX, PageHelpButton, Tip, useMinWidth, useTouchPhone, type IconType } from "./layers";
import { rovingIndex } from "./menu";

// Surfaces and page structure.

/**
 * A page of one narrow card centered on the screen, with no shell around it:
 * the doors reached from outside the app — a poll's QR code, an assistant's
 * consent, the Teams link and the Teams tab.
 */
export function GateFrame({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-115 flex-col justify-center px-4 py-10">{children}</main>
  );
}

/**
 * The message of a gate page (`GateFrame`), centred in its card: an icon,
 * the title, a sentence, then whatever the page asks (its one action).
 */
export function GateCard({
  icon,
  title,
  body,
  role,
  children,
}: {
  /** Above the title; a gate without one starts with its title. */
  icon?: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  /** `status` for a gate that reports an outcome (the pairing done). */
  role?: "status";
  children?: ReactNode;
}) {
  return (
    <GateFrame>
      <Card className="px-6 py-8 text-center" role={role}>
        {icon}
        <h1 className={cx("text-lg font-bold tracking-tight", icon !== undefined && "mt-3")}>{title}</h1>
        {body ? <p className="mt-2 text-sm leading-relaxed text-fg-muted">{body}</p> : null}
        {children}
      </Card>
    </GateFrame>
  );
}

/** The accent disc above a gate's title, for the states that ask something of the reader. */
export function GateIcon({ icon: Icon }: { icon: IconType }) {
  return (
    <span className="inline-flex rounded-full bg-accent-soft p-3">
      <Icon className="size-6 text-accent" />
    </span>
  );
}

/** A gate page while what it shows is read: the title and two lines of text. */
export function GateSkeleton() {
  return (
    <GateFrame>
      <Card className="space-y-3 px-6 py-8" aria-busy="true">
        <Skeleton className="mx-auto h-6 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
      </Card>
    </GateFrame>
  );
}

/**
 * The shell's content column (DESIGN.md › Spacing): the reading cap of a page
 * and the side padding inside it from `sm`, as CSS lengths. The shell sets
 * them on `<main>` (`pageColumnVars`), and a page that draws its own width —
 * the pool, which widens by its docked question pane — derives it from them,
 * so the two can never drift apart.
 */
export const PAGE_COLUMN = { cap: "70rem", gutter: "2rem" } as const;

/** The gap between a page's content and the pane docked beside it. */
export const PANE_GAP = "1.5rem";

/**
 * The width of a question's preview docked beside its list (the pool's, an
 * evaluation's or a template's): a share of the row that grows with the
 * window, within bounds. The list drops its read-only columns while it is
 * docked, so the room a wide screen has goes to the question being read.
 */
export const PREVIEW_PANE = "clamp(30rem, 45%, 48rem)";

const READING = `(${PAGE_COLUMN.cap} - 2 * ${PAGE_COLUMN.gutter})`;

/**
 * The box of a `WIDE` route that draws its own width: the shell drops its
 * cap and this box draws it instead, from the same `PAGE_COLUMN`, so that a
 * docked pane (`pane`, its CSS width, or null) can widen the page by exactly
 * its own width and `PANE_GAP` — the pool's question, the grading screen's
 * answer. Every column comes back on a very wide screen; on a narrower one, a
 * table gives them up by `T`'s priorities, measured on its own container.
 *
 * The widened box does not re-centre: it keeps the content's left edge where
 * it was and grows to the right, and only moves left by what the window lacks
 * — a row clicked on a 27" screen stays under the pointer.
 */
export function pageBox(pane: string | null): CSSProperties {
  if (pane === null) return { maxWidth: `calc${READING}`, marginInline: "auto" };
  const widened = `(${READING} + ${PANE_GAP} + ${pane})`;
  return {
    maxWidth: `calc${widened}`,
    marginLeft: `max(0px, min((100% - ${READING}) / 2, 100% - ${widened}))`,
    marginRight: 0,
  };
}

/** `PAGE_COLUMN` as the custom properties `max-w-(--page-cap)` and `sm:px-(--page-gutter)` read. */
export const pageColumnVars = {
  "--page-cap": PAGE_COLUMN.cap,
  "--page-gutter": PAGE_COLUMN.gutter,
} as CSSProperties;

/**
 * The column's box, with `pageColumnVars` on the same element: centred, the
 * phone's padding, the gutter from `sm`. The shell's `<main>` adds its cap
 * (`max-w-(--page-cap)`, none on a `WIDE` route); a full-screen page that
 * reads as one of the frame's (the survey's preview) wears the same.
 */
export const pageColumnClass = "mx-auto w-full px-4 py-6 sm:px-(--page-gutter) lg:py-8";

export function Card({
  className,
  interactive,
  ...rest
}: React.ComponentProps<"div"> & {
  /** Clickable surface: hairline darkens on hover, no movement. */
  interactive?: boolean;
}) {
  return (
    <div
      {...rest}
      className={cx(
        card,
        interactive && "cursor-pointer transition-colors duration-150 hover:border-line-strong hover:bg-surface-2/40",
        className,
      )}
    />
  );
}

/**
 * The note set inside a card (`NotePanel`) is written once, in `@quiz/ui`:
 * the reviews of the question types draw the same one.
 */
export { NotePanel };

/**
 * Title row of a page: one h1, an optional line under it, the actions right.
 * The row on the right always ends the same way: the page's actions, its
 * primary, then the help of the page, then its overflow menu — so "…" stays
 * the last thing on the line and "?" is found in one place on every page.
 *
 * `primary` is the screen's ONE primary action when it creates something
 * (#450): the accent button of the row from `lg`, the floating action button
 * under it (`Fab`), never both. A primary that is not a creation (save,
 * launch, a menu) stays in `actions`.
 */
export function PageHeader({
  eyebrow,
  title,
  description,
  help,
  actions,
  primary,
  menu,
  className = "",
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Help topic (`src/help/<topic>.md`) opened by the "?" of the action row. */
  help?: string;
  actions?: ReactNode;
  /** The screen's primary action, when it creates: a button, or the FAB on a phone. */
  primary?: PagePrimary | undefined;
  /** The page's overflow `Menu`, placed after the help. */
  menu?: ReactNode;
  className?: string;
}) {
  const desktop = useMinWidth(LG_PX);
  const button = primary && desktop ? <PrimaryButton {...primary} /> : null;
  // A page's "?" is a teacher's (no student screen passes `help`), and a
  // phone held in the hand goes without it, as without the help assistant
  // (ADR-080 §7, amendment of 2026-11-24): the fields' "?" stay. Hidden,
  // not removed, so the coach's step on it waits unread.
  const touchPhone = useTouchPhone();
  const pageHelp = touchPhone ? undefined : help;
  const right = actions || button || help || menu;
  // A page whose whole action row is ONE control: on a phone that row takes
  // the full width under the title, so a `w-full` control reads as the
  // button of a student's card does (the student's project page). A row of
  // several controls, or one with help or a menu, keeps its intrinsic width.
  const soleAction = isValidElement(actions) && actions.type !== Fragment && !button && !pageHelp && !menu;
  // Under `lg` the header is a grid: the title and, beside it at the top
  // right, "?" and "…"; the actions on a row of their own under both. The
  // help no longer drops onto a line of its own once the primary left for
  // the FAB. From `lg` the two inner groups are `contents`: one action row,
  // as before.
  return (
    <header
      className={cx(
        "flex flex-wrap items-end justify-between gap-x-6 gap-y-3",
        "max-lg:grid max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:items-start max-lg:gap-x-3",
        className,
      )}
    >
      <div className="min-w-0">
        {eyebrow ? <div className="mb-1.5 text-[13px] text-fg-muted">{eyebrow}</div> : null}
        <h1 className="text-[28px] font-bold leading-tight tracking-[-0.02em]">{title}</h1>
        {description ? <div className="mt-1.5 text-sm text-fg-muted">{description}</div> : null}
      </div>
      {right ? (
        <div className="flex flex-wrap items-center gap-2 max-lg:contents">
          {actions || button ? (
            <div
              className={cx(
                "flex flex-wrap items-center gap-2 lg:contents",
                "max-lg:col-span-2 max-lg:justify-self-start",
                soleAction && "max-sm:w-full max-sm:justify-self-stretch",
              )}
            >
              {actions}
              {button}
            </div>
          ) : null}
          {/* "?" and "…" stay together: beside the title on a phone, at the
              end of the action row from `lg`. */}
          {help || menu ? (
            <span
              hidden={!pageHelp && !menu}
              className="flex items-center gap-2 max-lg:col-start-2 max-lg:row-start-1"
            >
              {help ? <PageHelpButton topic={help} hidden={touchPhone} /> : null}
              {menu}
            </span>
          ) : null}
        </div>
      ) : null}
      {primary && !desktop ? <Fab {...primary} /> : null}
    </header>
  );
}

function PrimaryButton({ icon: Icon, label, onClick, coach }: PagePrimary) {
  return (
    <Button variant="primary" data-coach={coach} onClick={onClick}>
      <Icon /> {label}
    </Button>
  );
}

/**
 * A heading that renames itself where it stands.
 *
 * Renaming used to be a line in an overflow menu that opened a modal holding
 * ONE field — three clicks and a layer for a word. Here the title IS the
 * control: a real `<button>` (so Enter, Space and F2 all reach it, and it has
 * an accessible name that says what pressing it does) which swaps itself for
 * an `<input>` drawn at the heading's own size and weight, so nothing on the
 * line moves. Enter or blur saves, Escape cancels, and a title trimmed to
 * nothing is refused — the old one comes back, because an untitled evaluation
 * is not a thing the product has.
 *
 * The pencil is the discovery: it fades in on hover and on keyboard focus,
 * and it is `aria-hidden` — the button already says "rename" out loud. The
 * button keeps a transparent border so that the swap to the input, which has
 * a real one, does not shift the text by a pixel.
 *
 * It is not a primary action and never takes the accent (DESIGN.md): the
 * primary of the screen it sits on stays what it is.
 *
 * `pending` is the title a save is carrying, shown in place of `value` until
 * the caller's refetch lands: the old title coming back for a frame reads as
 * a failed save. The evaluation, the template, the classroom and the course
 * all rename through this one component.
 */
export function EditableTitle({
  value,
  pending,
  onSave,
  editLabel,
  inputLabel,
  className = "",
}: {
  value: string;
  /** The title a save in flight carries, if any (the mutation's variables). */
  pending?: string | undefined;
  /** Called with the trimmed new title, only when it is non-empty and different. */
  onSave: (next: string) => void;
  /** Accessible name of the button, e.g. `Rename evaluation: Test 0`. */
  editLabel: string;
  /** Accessible name of the input, e.g. `Title`. */
  inputLabel: string;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  // Enter and blur both land on `finish`, and Escape unmounts an input whose
  // blur may still be on its way. One latch per edit, so the second call is a
  // no-op instead of a second save.
  const done = useRef(true);

  const open = () => {
    setDraft(value);
    done.current = false;
    setEditing(true);
  };
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const next = draft.trim();
    if (save && next !== "" && next !== value) onSave(next);
  };

  const type = "text-[28px] font-bold leading-tight tracking-[-0.02em]";

  if (editing) {
    /*
     * The field grows with what is typed instead of taking the whole line: a
     * `w-full` input pushed the state badge onto a second row the moment the
     * editor opened, which is the jump this component exists to avoid. The
     * mirror span sets the grid column to the text's own width, the input
     * lies on top of it, and `max-w-full` keeps a long title inside the
     * header on a phone.
     */
    return (
      // The size sits on the wrapper and the input inherits it: on a touch
      // screen the 16 px floor of fields (`style.css`) keeps `1em`, the title's.
      <span className={cx("-mx-1.5 inline-grid max-w-full min-w-0 align-baseline", type, className)}>
        <span aria-hidden className="invisible col-start-1 row-start-1 min-w-24 overflow-hidden whitespace-pre px-1.5">
          {draft}
        </span>
        <input
          aria-label={inputLabel}
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              finish(true);
            } else if (e.key === "Escape") {
              e.preventDefault();
              finish(false);
            }
          }}
          className="col-start-1 row-start-1 w-full min-w-0 rounded-field border border-accent bg-surface px-1.5 text-fg outline-none ring-3 ring-accent/20"
        />
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-label={editLabel}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === "F2") {
          e.preventDefault();
          open();
        }
      }}
      className={cx(
        // Not a flex row: a long title WRAPS on a phone rather than being cut
        // short, and an inline pencil then trails its last line instead of
        // floating beside the block.
        "group -mx-1.5 max-w-[calc(100%+0.75rem)] rounded-field border border-transparent px-1.5 text-left break-words transition-colors hover:border-line hover:bg-surface-2 focus-visible:border-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent/20",
        type,
        className,
      )}
    >
      {pending ?? value}
      <PenLine
        aria-hidden
        className="hover-reveal ml-2 inline-block size-4 -translate-y-0.5 align-middle text-fg-faint opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </button>
  );
}

/**
 * A titled group inside a card or a panel: a 12 px uppercase eyebrow (h3) over
 * its content, the group named by that visible title. `className` sets the
 * spacing around the group; `divided` puts a hairline between its children
 * (settings rows), and its heading then outranks those 14 px rows: the same
 * uppercase at 14 px semibold in `fg`, not a faint eyebrow under them.
 */
export function Section({
  title,
  className,
  divided = false,
  children,
}: {
  title: ReactNode;
  className?: string;
  divided?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cx("space-y-2", className)}>
      <h3
        id={id}
        className={cx(
          "font-semibold uppercase tracking-wide",
          divided ? "pt-2 text-sm text-fg" : "text-xs text-fg-faint",
        )}
      >
        {title}
      </h3>
      {divided ? <div className="divide-y divide-line">{children}</div> : children}
    </section>
  );
}

/** Heading of a section inside a page or a card (h2 at 16 px). */
export function SectionHeading({
  icon: Icon,
  title,
  count,
  description,
  help,
  actions,
  className = "",
}: {
  icon?: IconType;
  title: ReactNode;
  count?: number;
  description?: ReactNode;
  help?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex flex-wrap items-center gap-x-3 gap-y-2", className)}>
      <div className="flex min-w-0 items-center gap-2">
        {Icon ? <Icon className="size-4 shrink-0 text-fg-faint" /> : null}
        <h2 className="text-base font-bold tracking-tight">{title}</h2>
        {count != null ? <span className="text-sm tabular-nums text-fg-faint">{count}</span> : null}
        {help ? <HelpIcon topic={help} /> : null}
      </div>
      {description ? <p className="basis-full text-sm text-fg-muted sm:basis-auto">{description}</p> : null}
      {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/**
 * One fact of a record inside a `<dl>`: a small muted label over its value
 * (a repository's last commit, a project's source). The grid is the
 * caller's; a fact never sets its own width, and never clips its value — a
 * value that must not wrap truncates itself.
 */
export function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-fg-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-fg">{children}</dd>
    </div>
  );
}

/**
 * Key figure: a small label over a large tabular number. With `onClick` it
 * is a button that leads to what it counts (the Activities summary), with
 * the hover of an interactive `Card`.
 *
 * With `children` it is a tile (DESIGN.md › The project page): the figure,
 * then what qualifies it below — sub-figures, a legend line, a button of
 * their own; its `visual` (a ring) sits beside the figure. A tile with
 * `onClick` is one button leading to what it counts (the Activities
 * summary): its body then holds nothing focusable — a picture, words — and
 * stretches to the tile's height, so a line pushed down with `mt-auto` sits
 * on the tile's bottom edge in a row of tiles.
 */
export function Stat({
  label,
  value,
  hint,
  aside,
  icon: Icon,
  onClick,
  visual,
  children,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  /**
   * A short figure that qualifies the value ("24 students", "19 / 24"), on
   * the label's line, flush right: for a stat in a narrow stacked column,
   * where a `hint` line would make the cards uneven. A sentence is a `hint`.
   */
  aside?: ReactNode;
  icon?: IconType;
  onClick?: () => void;
  /** A small picture beside the figure (a `RingChart`); tile variant. */
  visual?: ReactNode;
  /** The tile's body under the figure; with `onClick`, nothing in it may be focusable. */
  children?: ReactNode;
}) {
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-xs font-medium text-fg-muted">
        {Icon ? <Icon className="size-3.5 shrink-0 text-fg-faint" /> : null}
        {label}
        {aside ? <span className="ml-auto shrink-0 whitespace-nowrap pl-2 tabular-nums text-fg-faint">{aside}</span> : null}
      </span>
      <span className={cx("block", visual ? "mt-1.5 flex items-center justify-between gap-3" : "mt-1")}>
        <span className="block text-[22px] font-bold leading-none tabular-nums tracking-tight">{value}</span>
        {visual}
      </span>
      {hint ? <span className="mt-1.5 block text-xs text-fg-faint">{hint}</span> : null}
    </>
  );
  const box = "rounded-card border border-line bg-surface px-4 py-3";
  if (children && !onClick) {
    return (
      <div className={cx(box, "flex min-w-0 flex-col")}>
        {body}
        <div className="mt-3 space-y-1.5 text-[13px] text-fg-muted">{children}</div>
      </div>
    );
  }
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        box,
        // Top-aligned like the `div` form: a button centres its content.
        "flex w-full min-w-0 flex-col items-stretch justify-start text-left transition-colors duration-150 hover:border-line-strong hover:bg-surface-2/40",
      )}
    >
      {body}
      {children ? <span className="mt-3 flex flex-1 flex-col gap-1.5 text-[13px] text-fg-muted">{children}</span> : null}
    </button>
  ) : (
    <div className={box}>{body}</div>
  );
}

/** Width of the fade drawn over a scrollable edge of a strip. */
const TAB_FADE = "36px";

/** Which edges of a horizontal scroller still hide content. */
export type ScrollEdges = { left: boolean; right: boolean };

/**
 * Which edges of a horizontal scroller still hide content. One pixel of
 * tolerance absorbs the fractional scroll positions a zoomed or
 * high-density viewport produces. Pure: this is the part worth testing.
 */
export function scrollEdges(scrollLeft: number, scrollWidth: number, clientWidth: number): ScrollEdges {
  return {
    left: scrollLeft > 1,
    right: scrollLeft + clientWidth < scrollWidth - 1,
  };
}

/**
 * Fades whichever edge of a horizontal scroller still hides content, so a
 * strip never simply stops at the screen edge (Tabs, the player's stepper).
 * `shape` is anything that changes when the content does: the edges are
 * measured from the rendered strip, not from a count.
 */
export function useScrollFade(
  strip: RefObject<HTMLElement | null>,
  shape: string,
): CSSProperties | undefined {
  return fadeMask(useScrollEdges(strip, shape));
}

/**
 * The edges `useScrollFade` fades, measured on every scroll and resize, for a
 * strip that also shows them otherwise (the journal's chevrons): one
 * measurement, `fadeMask` turning it into the fade.
 */
export function useScrollEdges(strip: RefObject<HTMLElement | null>, shape: string): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>({ left: false, right: false });
  // Layout effect: measuring after paint would show one unfaded frame.
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    const update = () =>
      setEdges((prev) => {
        const next = scrollEdges(el.scrollLeft, el.scrollWidth, el.clientWidth);
        // Same edges, same object: a fresh one would re-render on every scroll.
        return prev.left === next.left && prev.right === next.right ? prev : next;
      });
    update();
    el.addEventListener("scroll", update, { passive: true });
    if (typeof ResizeObserver === "undefined") return () => el.removeEventListener("scroll", update);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [strip, shape]);
  return edges;
}

/** The fade over the hidden edges of a strip, as its style; none when nothing is hidden. */
export function fadeMask(edges: ScrollEdges): CSSProperties | undefined {
  if (!edges.left && !edges.right) return undefined;
  // A mask, not an overlay: it fades whatever the strip holds without laying a
  // canvas-coloured rectangle over it, which would be wrong in dark mode.
  const mask = `linear-gradient(to right, transparent 0, #000 ${edges.left ? TAB_FADE : "0px"}, #000 calc(100% - ${edges.right ? TAB_FADE : "0px"}), transparent 100%)`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/**
 * Scrolls a horizontal strip (never the page, so no `scrollIntoView`) just
 * enough to bring `item` into sight, clear of the fade on the edge it comes
 * from: a strip wider than a phone opens on its selected tab rather than on
 * its first (Tabs), and an entry of the journal's strip reached by Tab is not
 * left under the fade.
 */
export function revealInStrip(box: HTMLElement, item: HTMLElement): void {
  const outer = box.getBoundingClientRect();
  const inner = item.getBoundingClientRect();
  const fade = Number.parseInt(TAB_FADE, 10);
  if (inner.left < outer.left + fade) box.scrollLeft -= outer.left + fade - inner.left;
  else if (inner.right > outer.right - fade) box.scrollLeft += inner.right - outer.right + fade;
}

/**
 * Scrolls a horizontal strip (never the page, so no `scrollIntoView`) so that
 * `item` stands in its middle, with what comes before and after it in sight:
 * the player's stepper, the journal's strip. `animate` is false for the first
 * centring, a jump (a strip sliding from its first entry on every load would
 * be noise); the later ones glide, unless reduced motion is asked for.
 */
export function centreInStrip(box: HTMLElement, item: HTMLElement, animate: boolean): void {
  const offset = item.getBoundingClientRect().left - box.getBoundingClientRect().left;
  box.scrollTo?.({
    left: box.scrollLeft + offset - (box.clientWidth - item.offsetWidth) / 2,
    behavior: animate && !prefersReducedMotion() ? "smooth" : "auto",
  });
}

/**
 * Text tabs with an ink underline; counts sit in `fg-faint`.
 * Roving tabindex: only the selected tab is in the Tab order, ArrowLeft and
 * ArrowRight move and select with wrap, Home and End jump to the ends.
 * Give `idPrefix` ONLY when the panels are rendered through `TabPanel` with
 * the same prefix: each tab then carries `id="<prefix>-tab-<value>"` and
 * `aria-controls="<prefix>-panel-<value>"`, and `TabPanel` is what makes those
 * ids resolve. Without panels, leave `idPrefix` out — an `aria-controls`
 * pointing at nothing is worse than no `aria-controls` at all (W2).
 *
 * On a narrow viewport the strip scrolls: the hidden side is faded out so the
 * fourth tab announces itself instead of just ending at the screen edge, and
 * scroll snapping stops a drag between two tabs.
 *
 * `truncate` caps each label (12 rem) with an ellipsis and its whole text as
 * the tab's `title`: names a teacher wrote (the documents of an evaluation).
 * `trailing` draws beside the strip, told whether the strip overflows — a
 * menu of every tab once they do not all fit (the player's documents).
 */
export function Tabs<V extends string>({
  value,
  onChange,
  items,
  className = "",
  idPrefix,
  label,
  truncate = false,
  trailing,
}: {
  value: V;
  onChange: (v: V) => void;
  /** `coach` names the tab as a coach mark's anchor (`coach/catalog.ts`). */
  items: { value: V; label: string; count?: number; icon?: IconType; coach?: string }[];
  className?: string;
  idPrefix?: string;
  /** Accessible name of the tablist when the surrounding heading is not enough. */
  label?: string;
  /** Labels cut at 12 rem with an ellipsis, the whole one in the tab's `title`. */
  truncate?: boolean;
  /** Beside the strip, given whether the strip overflows. */
  trailing?: (overflows: boolean) => ReactNode;
}) {
  const refs = useRef<Partial<Record<V, HTMLButtonElement | null>>>({});
  const strip = useRef<HTMLDivElement>(null);
  const selected = items.findIndex((it) => it.value === value);
  /**
   * Which tab holds the roving tabindex. A `value` matching no item (a hand
   * edited `?tab=` in the URL) used to leave every tab at `tabIndex={-1}`,
   * which took the whole strip out of the Tab order; the first tab stands in.
   */
  const roving = selected >= 0 ? selected : 0;
  // The fade is measured from the rendered strip, so it has to be recomputed
  // whenever the labels or the counts change, not only their number.
  const mask = useScrollFade(
    strip,
    items.map((it) => `${it.value}\u0000${it.label}\u0000${it.count ?? ""}`).join("|"),
  );
  // The selected tab in sight: a strip wider than a phone opens scrolled to
  // it rather than to its first tab — a classroom's Settings is its fourth,
  // off the strip at 390 px (scene `classroom-settings-github-installed-390`).
  // The strip scrolls, never the page, so no `scrollIntoView`.
  const selectedValue = items[selected]?.value;
  useEffect(() => {
    const tab = selectedValue === undefined ? null : refs.current[selectedValue];
    if (strip.current && tab) revealInStrip(strip.current, tab);
  }, [selectedValue]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const next = rovingIndex(e.key, roving, items.length);
    if (next === null) return;
    e.preventDefault();
    const target = items[next];
    if (!target) return;
    onChange(target.value);
    refs.current[target.value]?.focus();
  };
  return (
    // The hairline lives on the wrapper, so the mask fades the tabs without
    // eating the border that separates them from the panel below.
    <div className={cx("border-b border-line", trailing && "flex items-center gap-1", className)}>
      <div
        ref={strip}
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        // `overflow-y-hidden` on top of the horizontal scroll: the active tab
        // hangs one pixel below the strip (`-mb-px`, so its indicator covers
        // the hairline), and an `overflow-x-auto` strip alone answers that
        // pixel with a vertical scrollbar on hosts that draw them.
        className={cx("flex snap-x snap-proximity gap-1 overflow-x-auto overflow-y-hidden", trailing && "min-w-0 flex-1")}
        style={mask}
      >
        {items.map((it, i) => {
          const Icon = it.icon;
          const active = it.value === value;
          return (
            <button
              key={it.value}
              ref={(el) => {
                refs.current[it.value] = el;
              }}
              type="button"
              role="tab"
              id={idPrefix ? `${idPrefix}-tab-${it.value}` : undefined}
              // Only the selected tab points at a panel: the consumers render
              // one panel at a time, and `aria-controls` on the other three
              // would name ids no element carries (W2).
              aria-controls={idPrefix && active ? `${idPrefix}-panel-${it.value}` : undefined}
              aria-selected={active}
              data-coach={it.coach}
              title={truncate ? it.label : undefined}
              tabIndex={i === roving ? 0 : -1}
              onClick={() => onChange(it.value)}
              className={cx(
                "relative -mb-px inline-flex h-10 shrink-0 snap-start items-center gap-1.5 px-3 text-sm font-medium transition-colors",
                active ? "text-fg" : "text-fg-muted hover:text-fg",
                active && "after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-fg",
              )}
            >
              {Icon ? <Icon className={cx("size-4", truncate && "shrink-0")} /> : null}
              {truncate ? <span className="max-w-48 truncate">{it.label}</span> : it.label}
              {it.count != null ? (
                <span className={cx("text-xs tabular-nums", active ? "text-fg-muted" : "text-fg-faint")}>
                  {it.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {trailing?.(mask !== undefined)}
    </div>
  );
}

/**
 * The panel a `Tabs` strip points at. It exists because `aria-controls` is a
 * promise: a tab announcing `question-panel-edit` to a document that holds no
 * such element tells a screen reader to go somewhere that is not there (W2).
 *
 * `idPrefix` and `value` are the same two strings the strip was given, so the
 * ids line up by construction. `tabIndex={-1}` makes it a focus target
 * without putting it in the Tab order: a shortcut that switches tabs
 * (`Ctrl+Enter` in the question editor) moves the reader into the panel it
 * just opened, which is the whole point of switching.
 */
export function TabPanel({
  idPrefix,
  value,
  children,
  className = "",
  ref,
}: {
  idPrefix: string;
  value: string;
  children: ReactNode;
  className?: string;
  ref?: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      ref={ref}
      id={`${idPrefix}-panel-${value}`}
      role="tabpanel"
      aria-labelledby={`${idPrefix}-tab-${value}`}
      tabIndex={-1}
      className={cx("focus:outline-none", className)}
    >
      {children}
    </div>
  );
}

/**
 * Makes every `<pre>` rendered inside it reachable with the keyboard (W10).
 *
 * A code block that scrolls sideways and holds nothing focusable is invisible
 * to a keyboard: at 390 px a student cannot read past the fold. The blocks in
 * question are emitted by the question-type packages (`qt-code`'s review and
 * player), which this app hosts rather than owns, so the fix is applied here,
 * on the rendered DOM, instead of being duplicated in every package.
 *
 * A MutationObserver and not a plain effect: the packages load lazily behind
 * a `Suspense` INSIDE this subtree, so the tree fills long after this
 * component's last render and an effect here would have run against an empty
 * div. Anything that scrolls sideways gets the `tabindex` axe asks for; a
 * `<pre>` also gets a named group, because a code block is worth announcing
 * and a table wrapper is not.
 */
export function ScrollableCode({
  label,
  children,
  className = "",
}: {
  /** Accessible name of each block, e.g. `t("markdown.codeBlock")`. */
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const mark = () => {
      for (const el of Array.from(
        root.querySelectorAll<HTMLElement>("pre, .overflow-x-auto"),
      )) {
        if (el.getAttribute("tabindex") !== null) continue;
        el.setAttribute("tabindex", "0");
        if (el.tagName !== "PRE") continue;
        // `group`, not `region`: see `markdown/render.ts` — two identically
        // named landmarks on one page are worse than none.
        el.setAttribute("role", "group");
        // A block the package already named keeps its name: "Locked —
        // provided code" says more than "Code block" ever will.
        if (!el.hasAttribute("aria-label")) el.setAttribute("aria-label", label);
      }
    };
    mark();
    const observer = new MutationObserver(mark);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [label]);
  return (
    <div ref={host} className={className}>
      {children}
    </div>
  );
}
