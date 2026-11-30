import type { JournalNavNode } from "@quiz/contracts";

/**
 * The reading order of a journal (F-JRN-07): what its menus list and what
 * Previous and Next step through, from the navigation the client already
 * holds. The student payload's navigation lists only the pages a student may
 * read (N-SEC-12), so nothing derived from it can name a hidden page; and the
 * navigation comes sorted (F-JRN-06), so the order is never sorted here.
 */

/** One place of the order: the home, a page, or a folder without a landing page. */
export interface JournalPlace {
  /** The node; null for the journal's home, which the navigation does not hold. */
  node: JournalNavNode | null;
  /** The page it opens; null for a folder without a landing page, a heading that is no stop. */
  pagePath: string | null;
  /** How deep in the tree, from the `depth` the walk started at. */
  depth: number;
}

/**
 * The home first when there is one, then every node depth first, a folder's
 * landing page before what the folder holds.
 */
export function journalOutline(nodes: readonly JournalNavNode[], homePath: string | null, depth = 0): JournalPlace[] {
  const walk = (node: JournalNavNode, at: number): JournalPlace[] => [
    { node, pagePath: node.pagePath, depth: at },
    ...node.children.flatMap((child) => walk(child, at + 1)),
  ];
  return [
    ...(homePath !== null ? [{ node: null, pagePath: homePath, depth }] : []),
    ...nodes.flatMap((node) => walk(node, depth)),
  ];
}

/**
 * The pages before and after `current` in the reading order (the folders
 * without a landing page skipped): none before the first, none after the
 * last, neither for a page the order does not hold.
 */
export function pageNeighbours(
  outline: readonly JournalPlace[],
  current: string,
): { previous: JournalPlace | null; next: JournalPlace | null } {
  const pages = outline.filter((place) => place.pagePath !== null);
  const at = pages.findIndex((place) => place.pagePath === current);
  if (at < 0) return { previous: null, next: null };
  return { previous: pages[at - 1] ?? null, next: pages[at + 1] ?? null };
}
