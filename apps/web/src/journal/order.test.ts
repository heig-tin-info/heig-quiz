import { describe, expect, it } from "vitest";

import type { JournalNavNode } from "@quiz/contracts";

import { journalOutline, pageNeighbours } from "./order";

/*
 * The journal's reading order (F-JRN-07): one walk of the navigation the
 * client holds, for All pages, the folders' menus and Previous / Next.
 */

const node = (path: string, pagePath: string | null, children: JournalNavNode[] = []): JournalNavNode => ({
  path,
  title: path,
  pagePath,
  children,
});

// Deliberately not in alphabetical order: the walk keeps the navigation's own.
const nav = [
  node("20-b", "20-b/README.md", [node("20-b/10-x.md", "20-b/10-x.md"), node("20-b/05-y.md", "20-b/05-y.md")]),
  node("10-a.md", "10-a.md"),
  node("30-annexes", null, [node("30-annexes/10-tools.md", "30-annexes/10-tools.md")]),
];

const order = (outline: ReturnType<typeof journalOutline>) => outline.map((p) => [p.pagePath, p.depth]);

describe("journalOutline", () => {
  it("puts the home first, then walks depth first, a folder's landing page before its pages", () => {
    expect(order(journalOutline(nav, "README.md"))).toEqual([
      ["README.md", 0],
      ["20-b/README.md", 0],
      ["20-b/10-x.md", 1],
      ["20-b/05-y.md", 1],
      ["10-a.md", 0],
      [null, 0],
      ["30-annexes/10-tools.md", 1],
    ]);
    // The home is no node of the navigation: the reader words it.
    expect(journalOutline(nav, "README.md")[0]!.node).toBeNull();
  });

  it("has no home without one, and starts at the depth asked for", () => {
    expect(order(journalOutline(nav.slice(0, 1), null, 2))).toEqual([
      ["20-b/README.md", 2],
      ["20-b/10-x.md", 3],
      ["20-b/05-y.md", 3],
    ]);
    expect(journalOutline([], null)).toEqual([]);
  });
});

describe("pageNeighbours", () => {
  const outline = journalOutline(nav, "README.md");
  const around = (current: string) => {
    const { previous, next } = pageNeighbours(outline, current);
    return [previous?.pagePath ?? null, next?.pagePath ?? null];
  };

  it("steps through the pages in reading order", () => {
    expect(around("20-b/README.md")).toEqual(["README.md", "20-b/10-x.md"]);
    expect(around("20-b/05-y.md")).toEqual(["20-b/10-x.md", "10-a.md"]);
  });

  it("skips a folder without a landing page", () => {
    expect(around("10-a.md")).toEqual(["20-b/05-y.md", "30-annexes/10-tools.md"]);
    expect(around("30-annexes/10-tools.md")).toEqual(["10-a.md", null]);
  });

  it("has no previous on the first page, and nothing around a page the order does not hold", () => {
    expect(around("README.md")).toEqual([null, "20-b/README.md"]);
    expect(around("elsewhere.md")).toEqual([null, null]);
  });
});
