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

const order = (outline: ReturnType<typeof journalOutline>) =>
  outline.map((p) => [p.pagePath, p.depth, p.parent?.path ?? null]);

describe("journalOutline", () => {
  it("puts the home first, then walks depth first, a folder's landing page before its pages", () => {
    expect(order(journalOutline(nav, "README.md"))).toEqual([
      ["README.md", 0, null],
      ["20-b/README.md", 0, null],
      ["20-b/10-x.md", 1, "20-b"],
      ["20-b/05-y.md", 1, "20-b"],
      ["10-a.md", 0, null],
      [null, 0, null],
      // A folder without a landing page is still the parent of its pages.
      ["30-annexes/10-tools.md", 1, "30-annexes"],
    ]);
    // The home is no node of the navigation: the reader words it.
    expect(journalOutline(nav, "README.md")[0]!.node).toBeNull();
  });

  it("names the immediate parent at any depth, and has no home without one", () => {
    const deep = [node("a", "a/README.md", [node("a/b", null, [node("a/b/c.md", "a/b/c.md")])])];
    expect(order(journalOutline(deep, null))).toEqual([
      ["a/README.md", 0, null],
      [null, 1, "a"],
      ["a/b/c.md", 2, "a/b"],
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
