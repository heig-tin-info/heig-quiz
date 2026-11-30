import { describe, expect, it } from "vitest";

import { parseCloze } from "./cloze.js";
import { clozeTableRowTooWide, splitClozeBlocks } from "./clozeBlocks.js";

/** The check as publication runs it: on the sentinel template, never on the raw text. */
const tooWide = (text: string) => clozeTableRowTooWide(parseCloze(text).template);

describe("splitClozeBlocks", () => {
  it("separates fenced code, paragraphs and tables", () => {
    const blocks = splitClozeBlocks("a\n\nb\n```c\nint x;\n```\n| h | i |\n| :-- | --: |\n| 1 | 2 |\nafter");
    expect(blocks).toEqual([
      { kind: "paragraph", content: "a" },
      { kind: "paragraph", content: "b" },
      { kind: "code", content: "int x;" },
      { kind: "table", header: ["h", "i"], rows: [["1", "2"]], align: ["left", "right"] },
      { kind: "paragraph", content: "after" },
    ]);
  });

  it("reads the alignment of each delimiter cell", () => {
    const [table] = splitClozeBlocks("| a | b | c | d |\n| --- | :-- | :-: | --: |");
    expect(table).toEqual({ kind: "table", header: ["a", "b", "c", "d"], rows: [], align: [null, "left", "center", "right"] });
  });

  it("keeps an escaped pipe inside its cell", () => {
    const [table] = splitClozeBlocks("| a | b |\n| - | - |\n| `x\\|y` | z |");
    expect(table).toMatchObject({ rows: [["`x|y`", "z"]] });
  });

  it("reads a ~~~ fence as code, closed only by its own marker", () => {
    expect(splitClozeBlocks("a\n~~~c\nx\n```\ny\n~~~\nb")).toEqual([
      { kind: "paragraph", content: "a" },
      { kind: "code", content: "x\n```\ny" },
      { kind: "paragraph", content: "b" },
    ]);
  });

  it("reads a fence left open to the end as code", () => {
    expect(splitClozeBlocks("```\n| a | b |\n| - | - |\n| 1 | 2 | 3 |")).toEqual([
      { kind: "code", content: "| a | b |\n| - | - |\n| 1 | 2 | 3 |" },
    ]);
  });
});

describe("clozeTableRowTooWide", () => {
  const header = "| Call | Output |\n| ---- | ------ |\n";

  it("flags a row cut by a pipe left unescaped in a code span", () => {
    expect(tooWide(`${header}| \`printf("v=%-*.1f|", 6, g);\` | {{/^v=2\\.7 *\\|$/}} |`)).toBe(true);
  });

  it("accepts the same row with the pipe escaped", () => {
    expect(tooWide(`${header}| \`printf("v=%-*.1f\\|", 6, g);\` | {{/^v=2\\.7 *\\|$/}} |`)).toBe(false);
  });

  it("never counts a pipe inside a blank", () => {
    expect(tooWide(`${header}| a | {{=on|off|idle}} |\n| b | {{x|y}} |`)).toBe(false);
  });

  it("flags a row cut by a pipe left unescaped in a formula", () => {
    expect(tooWide(`${header}| $|x|$ | {{1}} |`)).toBe(true);
    expect(tooWide(`${header}| $\\|x\\|$ | {{1}} |`)).toBe(false);
  });

  it("ignores a table inside a fenced code block, ``` or ~~~", () => {
    expect(tooWide(`{{x}}\n\`\`\`\n${header}| a | b | c |\n\`\`\``)).toBe(false);
    expect(tooWide(`{{x}}\n~~~\n${header}| a | b | c |\n~~~`)).toBe(false);
  });

  it("accepts a normal table, and a row with fewer cells than the header", () => {
    expect(tooWide(`${header}| a | {{b}} |\n| c |`)).toBe(false);
    expect(tooWide("no table {{here}}")).toBe(false);
  });
});
