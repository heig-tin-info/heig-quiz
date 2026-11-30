import type { MouseEvent } from "react";

import { isPlainClick } from "../ui";

/**
 * A link of the reader to one of its pages: a plain click is routed in the
 * app (`open`, through `navigate` and so through the editor's leave guard);
 * a middle or modified click stays the browser's, which follows the `href`.
 */
export function openInApp(event: MouseEvent, open: () => void): void {
  if (!isPlainClick(event)) return;
  event.preventDefault();
  open();
}

/** A link's props for a page of the reader: its real address, and `openInApp` on click. */
export function routedLink(href: string, open: () => void) {
  return { href, onClick: (event: MouseEvent) => openInApp(event, open) };
}
