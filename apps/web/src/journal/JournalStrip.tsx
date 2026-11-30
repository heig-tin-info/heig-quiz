import { BookOpen, ChevronDown, ChevronLeft, ChevronRight, EyeOff, List } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import type { JournalNavNode } from "@quiz/contracts";
import { prefersReducedMotion } from "@quiz/ui";

import { useT, type TFunction } from "../i18n";
import {
  centreInStrip,
  cx,
  fadeMask,
  IconButton,
  isPlainClick,
  ItemMark,
  Menu,
  revealInStrip,
  useScrollEdges,
  type MenuItem,
} from "../ui";
import { journalOutline, type JournalPlace } from "./order";

/**
 * The navigation of a journal (F-JRN-06), as a strip of page links above the
 * page: the journal's home, then the repository's top level, one entry per
 * page or folder. A folder is a menu of its pages, deeper levels indented —
 * the label a link to its landing page and a chevron opening the menu when it
 * has one, the whole entry the menu when it has none (a folder without a
 * landing page never navigates).
 *
 * Links, not tabs: a `<nav>` of real `href`s with `aria-current="page"`, so a
 * middle click opens a page in a tab and a plain click is routed in the app
 * (through `navigate`, and so through the editor's leave guard).
 *
 * Subordinate to the classroom's tabs above it (their 2 px ink underline):
 * 13 px, no underline; the entry being read — the page, or the folder that
 * holds it — is the ONE accent of the reader, the `accent-soft` chip. Too
 * many entries for the width scroll sideways under a fade, with no native
 * scrollbar: the current one is centred, a mouse gets a chevron on each
 * hidden side, and All pages, beside the strip, lists the whole journal in
 * reading order (`journalOutline`). A page hidden from students (staff
 * payload only) carries an eye, on its own entry, never summed up on a folder.
 */
export function JournalStrip({
  nodes,
  homePath,
  current,
  hiddenPaths,
  hrefOf,
  onOpen,
}: {
  nodes: JournalNavNode[];
  homePath: string | null;
  /** The page being read. */
  current: string;
  /** The pages the students do not see; empty in the student payload. */
  hiddenPaths: ReadonlySet<string>;
  /** The reader's address of a page. */
  hrefOf: (pagePath: string) => string;
  onOpen: (pagePath: string) => void;
}) {
  const t = useT();
  const strip = useRef<HTMLUListElement>(null);
  const edges = useScrollEdges(strip, `${homePath}|${nodes.map((n) => `${n.path}\u0000${n.title}`).join("|")}`);
  const overflows = edges.left || edges.right;
  // The entry being read stands in the middle of the strip, the weeks before
  // and after it in sight: a jump on load, a glide on navigation. A width
  // change (All pages coming in, which narrows the strip) re-centres it with
  // a jump: the reader did not move.
  const centredOn = useRef<string | null>(null);
  useEffect(() => {
    const box = strip.current;
    const chip = box?.querySelector<HTMLElement>("[data-current]");
    if (!box || !chip) return;
    centreInStrip(box, chip, centredOn.current !== null && centredOn.current !== current);
    centredOn.current = current;
  }, [current, nodes, overflows]);

  const eye = (pagePath: string | null) => hiddenMark(pagePath, hiddenPaths, t);

  /** A link of the strip; a folder's label (`folder`) carries no eye: its pages do, in its menu. */
  const link = (
    pagePath: string,
    label: string,
    selected: boolean,
    { icon = null, folder = false }: { icon?: ReactNode; folder?: boolean } = {},
  ) => (
    <a
      href={hrefOf(pagePath)}
      title={label}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        onOpen(pagePath);
      }}
      aria-current={pagePath === current ? "page" : undefined}
      className={cx(entry(selected), folder && "pr-1")}
    >
      {icon}
      <span className={LABEL}>{label}</span>
      {folder ? null : <ItemMark mark={eye(pagePath)} className="opacity-70" />}
    </a>
  );

  const pageItem = (pagePath: string, label: string, depth: number): MenuItem => ({
    label,
    href: hrefOf(pagePath),
    onSelect: () => onOpen(pagePath),
    depth,
    current: pagePath === current,
    mark: eye(pagePath),
  });
  /** Places of the reading order as menu items; a folder without a landing page is a heading. */
  const itemsOf = (places: JournalPlace[]): MenuItem[] =>
    places.map((place) =>
      place.pagePath !== null
        ? pageItem(place.pagePath, nodeTitle(place.node, t), place.depth)
        : { label: nodeTitle(place.node, t), heading: true, depth: place.depth },
    );
  /** A folder's menu: its landing page first, else straight its pages (the entry already names it). */
  const menuOf = (node: JournalNavNode) =>
    itemsOf(node.pagePath !== null ? journalOutline([node], null) : journalOutline(node.children, null));

  /** A chevron's page of scroll: most of the strip's width, so the entry cut at the edge stays in sight. */
  const scrollStrip = (direction: -1 | 1) => {
    const box = strip.current;
    box?.scrollBy?.({ left: direction * box.clientWidth * 0.8, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  return (
    <nav aria-label={t("journal.nav")}>
      <div className="touch-group flex items-center gap-1">
        <div className="relative min-w-0 flex-1">
          <ul
            ref={strip}
            // No native scrollbar (a Windows one drew a bar under the strip): the
            // fade says there is more, a chevron scrolls there with a mouse.
            className="flex gap-1 overflow-x-auto overflow-y-hidden p-0.5 [scrollbar-width:none] pointer-coarse:py-2 [&::-webkit-scrollbar]:hidden"
            style={fadeMask(edges)}
            // An entry reached by Tab comes out of the fade, so its ring is seen.
            // The keyboard's only: moving the strip under a pointer pressing an
            // entry would land its click elsewhere.
            onFocus={(event) => {
              const box = strip.current;
              const entry = event.target.closest("li");
              if (box && entry && event.target.matches(":focus-visible")) revealInStrip(box, entry);
            }}
          >
            {homePath !== null ? (
              <Entry selected={current === homePath}>
                {link(homePath, t("journal.home"), current === homePath, {
                  icon: <BookOpen className="size-3.5 shrink-0" aria-hidden />,
                })}
              </Entry>
            ) : null}
            {nodes.map((node) => {
              const selected = current === node.pagePath || current.startsWith(`${node.path}/`);
              const title = nodeTitle(node, t);
              if (node.children.length === 0) {
                return node.pagePath !== null ? (
                  <Entry key={node.path} selected={selected}>
                    {link(node.pagePath, title, selected)}
                  </Entry>
                ) : null;
              }
              const menuLabel = t("journal.folderPages", { name: title });
              return (
                <Entry key={node.path} selected={selected}>
                  {node.pagePath !== null ? link(node.pagePath, title, selected, { folder: true }) : null}
                  <Menu
                    align="start"
                    label={menuLabel}
                    items={menuOf(node)}
                    trigger={
                      <button
                        type="button"
                        title={title}
                        aria-label={node.pagePath !== null ? menuLabel : undefined}
                        aria-current={selected && current !== node.pagePath ? "true" : undefined}
                        className={cx(entry(selected), node.pagePath !== null && "px-1")}
                      >
                        {node.pagePath === null ? <span className={LABEL}>{title}</span> : null}
                        <ChevronDown className="size-3.5 shrink-0 opacity-70" aria-hidden />
                      </button>
                    }
                  />
                </Entry>
              );
            })}
          </ul>
          <StripChevron side="left" shown={edges.left} onClick={() => scrollStrip(-1)} />
          <StripChevron side="right" shown={edges.right} onClick={() => scrollStrip(1)} />
        </div>
        {overflows ? (
          <Menu
            align="end"
            label={t("journal.allPages")}
            items={itemsOf(journalOutline(nodes, homePath))}
            trigger={
              <IconButton size="sm" label={t("journal.allPages")}>
                <List />
              </IconButton>
            }
          />
        ) : null}
      </div>
    </nav>
  );
}

/** What an entry is called: a node's title, or "Untitled"; the home (no node) by its word. */
export function nodeTitle(node: JournalNavNode | null, t: TFunction): string {
  return node === null ? t("journal.home") : (node.title ?? t("journal.untitled"));
}

/** The eye of a page hidden from students; `hiddenPaths` is empty in the student payload. */
export function hiddenMark(pagePath: string | null, hiddenPaths: ReadonlySet<string>, t: TFunction): MenuItem["mark"] {
  return pagePath !== null && hiddenPaths.has(pagePath) ? { icon: EyeOff, label: t("journal.hiddenPage") } : undefined;
}

/**
 * A mouse's stand-in for the swipe: a chevron over the strip's edge while
 * entries hide on that side, scrolling it by most of its width. Never under a
 * coarse pointer (the finger swipes), out of the Tab order and hidden from
 * assistive technology: every entry is a Tab stop already.
 */
function StripChevron({ side, shown, onClick }: { side: "left" | "right"; shown: boolean; onClick: () => void }) {
  if (!shown) return null;
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      // A press leaves the focus where it was: this button is nobody's stop.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cx(
        "absolute inset-y-0 my-auto hidden h-7 w-6 items-center justify-center rounded-field bg-canvas text-fg-faint transition-colors hover:bg-surface-2 hover:text-fg mouse:flex",
        side === "left" ? "left-0" : "right-0",
      )}
    >
      <Icon className="size-4" />
    </button>
  );
}

/**
 * One control of the strip, 28 px tall at 13 px; inside the chip it takes the
 * chip's colours. A finger gets 44 px (`touch-hit`), inside the strip's
 * padding, which grows under a coarse pointer so the scroller does not clip it.
 */
const entry = (selected: boolean) =>
  cx(
    "touch-hit inline-flex h-7 items-center gap-1.5 rounded-field px-2.5 text-[13px] whitespace-nowrap transition-colors",
    !selected && "text-fg-muted hover:bg-surface-2 hover:text-fg",
  );
/** A long title is cut, never wrapped: the full one is in the entry's `title`. */
const LABEL = "max-w-[12rem] truncate";

/** An entry of the strip: the chip when it holds the page being read. */
function Entry({ selected, children }: { selected: boolean; children: ReactNode }) {
  return (
    <li
      data-current={selected || undefined}
      // `touch-group`: a folder's link and its chevron stand apart under a finger.
      className={cx("touch-group flex shrink-0 items-center rounded-field", selected && "bg-accent-soft font-medium text-accent")}
    >
      {children}
    </li>
  );
}
