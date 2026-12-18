import { CircleHelp } from "lucide-react";
import { createContext, useContext, useEffect } from "react";

import { useI18n } from "../i18n";
import { Tip } from "./tooltip";

/**
 * The opener of the help drawer. `HelpProvider` (help.tsx) fills it; outside
 * a provider a "?" is a no-op.
 */
export const HelpContext = createContext<{ open: (key: string) => void }>({ open: () => {} });

/**
 * The "?" beside a title, a label or a section heading. It sits on the text
 * line, and both of its dimensions are decided HERE, once, for every call
 * site — a "?" placed by hand next to one title and not the next is exactly
 * the sloppiness this replaces.
 *
 * Size: 16 px. The icon is read as a mark next to a word, not as an action of
 * its own; at 14 px it disappeared under a 28 px page title, and one step up
 * is enough — a bigger circle beside a 13 px label would outweigh the label.
 *
 * Vertical placement: the icon belongs to ONE LINE of text — the first one of
 * the title it follows, even when that title wraps. Two things put it there:
 *
 *  - the STRUT below, an empty line of the surrounding text inside the
 *    wrapper. It makes the wrapper exactly one line tall, whatever the
 *    line-height around it, so `self-start` lands the icon on the first line
 *    of a wrapped title instead of leaving it floating between the two — and
 *    in a plain text flow (no flex row) it gives the wrapper the text's own
 *    baseline, which is the same alignment by another road;
 *  - the em NUDGE. Centered in that line, the icon still reads as lifted: the
 *    line box is taller than the letters and hangs below them (it carries the
 *    descender space and the leading), so its middle sits above the middle of
 *    what the eye reads. The nudge puts the icon back on the letters, between
 *    the cap-height middle and the x-height middle. In `em` on purpose: the
 *    error it corrects is a fraction of the font size, so the one value holds
 *    at 13 px and at 28 px and no call site has to re-tune it.
 */
export function HelpIcon({
  topic,
  className = "",
  coach,
}: {
  topic: string;
  className?: string;
  /** A coach mark's anchor (`coach/catalog.ts`). */
  coach?: string;
}) {
  const { t } = useI18n();
  const { open } = useContext(HelpContext);
  return (
    <Tip label={t("help.title")} className="inline-flex shrink-0 items-center self-start">
      <span aria-hidden className="w-0 overflow-hidden">
        {"\u200b"}
      </span>
      <button
        type="button"
        aria-label={t("help.title")}
        data-coach={coach}
        onClick={(e) => {
          e.stopPropagation();
          open(topic);
        }}
        className={`inline-flex translate-y-[0.0625em] items-center justify-center rounded-full p-0.5 text-fg-faint transition-colors hover:text-accent ${className}`}
      >
        <CircleHelp className="size-4" />
      </button>
    </Tip>
  );
}

/**
 * The help topic of the mounted screen: the ONE slot its `PageHelpButton`
 * fills while it is mounted, as `screenCommands.ts` does for the palette's
 * commands. The teacher assistant reads it when a question leaves
 * (ADR-080 §2), so the screen's topic is the one its "?" opens, never a
 * second list beside it. One slot: one page header is mounted at a time.
 */
let currentTopic: string | null = null;

export function useCurrentHelpTopic(topic: string): void {
  useEffect(() => {
    currentTopic = topic;
    return () => {
      if (currentTopic === topic) currentTopic = null;
    };
  }, [topic]);
}

/** The mounted screen's help topic, or null when it has none. */
export const currentHelpTopic = (): string | null => currentTopic;

/**
 * The help of a whole page: a round button in the header's action row, as
 * tall as the secondary buttons beside it (34 px) and outlined like them, so
 * it lines up with them instead of with the title. The title changes — it is
 * renamed in place, carries a badge, wraps on a phone — and a "?" riding it
 * never sat right; the action row does not move. `HelpIcon` stays the mark of
 * a section, a field or a dialog, where the help is about the words beside it.
 *
 * `hidden` keeps it in the page but out of sight, of the focus and of a
 * screen reader: a coach mark pointing at it then waits, unread, for the
 * day it shows.
 */
export function PageHelpButton({ topic, hidden = false }: { topic: string; hidden?: boolean }) {
  const { t } = useI18n();
  const { open } = useContext(HelpContext);
  useCurrentHelpTopic(topic);
  const button = (
    <button
      type="button"
      hidden={hidden}
      aria-label={t("help.title")}
      data-coach="page.help"
      onClick={() => open(topic)}
      // The outline and height of a secondary button, written out: `buttonClass`
      // carries a horizontal padding that a square button cannot override
      // (two paddings are settled by stylesheet order, not by writing order).
      className="touch-hit inline-flex size-8.5 shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface text-fg-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg active:scale-97 [&_svg]:size-4"
    >
      <CircleHelp />
    </button>
  );
  return hidden ? button : <Tip label={t("help.title")}>{button}</Tip>;
}
