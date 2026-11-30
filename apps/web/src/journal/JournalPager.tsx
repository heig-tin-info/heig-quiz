import { useT } from "../i18n";
import { cx, isPlainClick, ItemMark } from "../ui";
import { hiddenMark, nodeTitle } from "./JournalStrip";
import type { JournalPlace } from "./order";

/**
 * Previous and Next under the page's sheet, on the canvas (F-JRN-07): the
 * pages around it in reading order (`pageNeighbours`), so a reader goes on
 * from the foot of a page without climbing back to the strip. Two plain
 * links, no accent and no button: the reader's one accent is the strip's
 * chip, and a student has no primary action there. Side by side from `sm`,
 * stacked under it; Next keeps the right-hand column when there is no
 * Previous. Routed in the app on a plain click like the strip's links, so the
 * editor's leave guard still applies.
 */
export function JournalPager({
  previous,
  next,
  hiddenPaths,
  hrefOf,
  onOpen,
}: {
  previous: JournalPlace | null;
  next: JournalPlace | null;
  /** The pages the students do not see; empty in the student payload. */
  hiddenPaths: ReadonlySet<string>;
  hrefOf: (pagePath: string) => string;
  onOpen: (pagePath: string) => void;
}) {
  const t = useT();
  if (!previous && !next) return null;

  const turn = (place: JournalPlace, direction: "previous" | "next") => {
    const pagePath = place.pagePath!;
    const title = nodeTitle(place.node, t);
    return (
      <a
        href={hrefOf(pagePath)}
        title={title}
        onClick={(event) => {
          if (!isPlainClick(event)) return;
          event.preventDefault();
          onOpen(pagePath);
        }}
        className={cx(
          "flex min-w-0 flex-col gap-0.5 rounded-card px-4 py-3 transition-colors hover:bg-surface-2",
          direction === "next" && "items-end text-right sm:col-start-2",
        )}
      >
        {/* Two blocks (flex items): a browser names the link "Previous <title>", a space between. */}
        <span className="text-xs text-fg-muted">{t(direction === "previous" ? "journal.previous" : "journal.next")}</span>
        <span className="flex max-w-full items-center gap-1.5 text-sm font-medium text-fg">
          <span className="truncate">{title}</span>
          <ItemMark mark={hiddenMark(pagePath, hiddenPaths, t)} className="text-fg-faint" />
        </span>
      </a>
    );
  };

  return (
    <nav aria-label={t("journal.pager")} className="grid gap-2 sm:grid-cols-2">
      {previous ? turn(previous, "previous") : null}
      {next ? turn(next, "next") : null}
    </nav>
  );
}
