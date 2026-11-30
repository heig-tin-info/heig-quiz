/**
 * The block structure of a cloze TEMPLATE (decision D5): fenced code blocks,
 * paragraphs and GFM tables, read on the sentinel-bearing markdown that
 * `parseCloze` returns. A blank is a sentinel `⸢n⸣` by then, so a `|` inside
 * a dropdown (`{{=a|b}}`) never reaches the row splitter.
 *
 * The web app renders the text with marked (`apps/web/src/markdown/render.ts`);
 * this splitter APPROXIMATES its GFM reading for two readers: the fallback
 * renderer of `@quiz/qt-cloze`, and the cloze publication check, which
 * refuses a body row wider than its header ({@link clozeTableRowTooWide}).
 * GFM splits a row on every unescaped `|`, inside a code span or a formula
 * too, and drops a cell past the header's count, so a pipe left unescaped in
 * `` `printf("%d|")` `` cuts the code in two and pushes the next cell, a
 * blank included, out of the table.
 */

export type TableAlign = "left" | "center" | "right" | null;

export type ClozeBlock =
  | { kind: "code"; content: string }
  | { kind: "paragraph"; content: string }
  | { kind: "table"; header: string[]; rows: string[][]; align: TableAlign[] };

/** A GFM delimiter row: `| --- | :--: |`. What tells a table from a paragraph. */
const DELIMITER = /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/;
const isRow = (line: string) => line.trimStart().startsWith("|");
/** A fence line: ``` or ~~~ (GFM), the marker captured. */
const FENCE = /^\s*(```|~~~)/;

/** Splits one row on its unescaped pipes, dropping the outer ones; `\|` is a literal pipe. */
function cells(line: string): string[] {
  const out: string[] = [];
  let current = "";
  const trimmed = line.trim();
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === "\\" && i + 1 < trimmed.length) {
      current += trimmed[i + 1];
      i += 1;
      continue;
    }
    if (trimmed[i] === "|") {
      out.push(current);
      current = "";
      continue;
    }
    current += trimmed[i];
  }
  out.push(current);
  if (out[0]?.trim() === "") out.shift();
  if (out.length > 0 && out[out.length - 1]?.trim() === "") out.pop();
  return out.map((cell) => cell.trim());
}

function alignOf(cell: string): TableAlign {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return null;
}

/**
 * One run of text, cut into paragraphs and GFM TABLES.
 *
 * A table is not decoration here: a `cloze` hole inside a table cell is the
 * shape predefined choice sets exist for (docs/04 §4.6), and a student shown
 * `| Directe | ⸢3⸣ |` as a line of prose would be reading the source of the
 * question rather than the question.
 */
function paragraphsAndTables(content: string): ClozeBlock[] {
  const out: ClozeBlock[] = [];
  const lines = content.split("\n");
  let buffer: string[] = [];
  const flushText = () => {
    const text = buffer.join("\n");
    buffer = [];
    for (const paragraph of text.split(/\n{2,}/)) {
      if (paragraph.trim() !== "") out.push({ kind: "paragraph", content: paragraph });
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const next = lines[i + 1];
    if (isRow(line) && next !== undefined && isRow(next) && DELIMITER.test(next)) {
      flushText();
      const header = cells(line);
      const align = cells(next).map(alignOf);
      const rows: string[][] = [];
      let j = i + 2;
      for (; j < lines.length && isRow(lines[j]!); j += 1) rows.push(cells(lines[j]!));
      out.push({ kind: "table", header, rows, align });
      i = j - 1;
      continue;
    }
    buffer.push(line);
  }
  flushText();
  return out;
}

/** Fenced code blocks first (their content is verbatim), then tables and paragraphs. */
export function splitClozeBlocks(template: string): ClozeBlock[] {
  const blocks: ClozeBlock[] = [];
  const lines = template.split("\n");
  let buffer: string[] = [];
  /** The open fence's marker, ``` or ~~~; only the same one closes it (GFM). */
  let fence: string | null = null;

  const flush = (kind: "code" | "paragraph") => {
    const content = buffer.join("\n");
    buffer = [];
    if (kind === "code") {
      blocks.push({ kind, content });
      return;
    }
    blocks.push(...paragraphsAndTables(content));
  };

  for (const line of lines) {
    const marker = FENCE.exec(line)?.[1];
    if (marker !== undefined && (fence === null || fence === marker)) {
      flush(fence === null ? "paragraph" : "code");
      fence = fence === null ? marker : null;
      continue;
    }
    buffer.push(line);
  }
  flush(fence === null ? "paragraph" : "code");
  return blocks;
}

/**
 * Whether a table of the template has a body row with more cells than its
 * header: almost always a `|` of the text left unescaped (write `\|`). A row
 * with FEWER cells is fine, GFM fills it with empty ones.
 */
export function clozeTableRowTooWide(template: string): boolean {
  return splitClozeBlocks(template).some(
    (block) => block.kind === "table" && block.rows.some((row) => row.length > block.header.length),
  );
}
