/**
 * The Typst renderer (ADR-121 §7, ADR-125 §1): a {@link Document} into the
 * source of one PDF, and the assets it may draw. Pure: no file, no process,
 * no clock; the API's adapter (`apps/api/src/typst/`) loads the assets,
 * puts {@link drawable} before the source and compiles it.
 *
 * Every block kind of the tree is mapped; the fixed words are the
 * document's language, `LABELS[doc.lang]`, as the Markdown renderer words
 * them. The provenance of ADR-121 §5 goes in twice: as a `<provenance>`
 * metadata (`query(<provenance>)`) and as the PDF's own title and author.
 */
import {
  number,
  type AnswerZone,
  type Block,
  type Choices,
  type Document,
  type DrawingBlock,
  type TestLine,
} from "../document.js";
import { PX_MM, toSvg, type Drawing } from "../drawing.js";
import { labelled, LABELS, type Labels } from "../labels.js";
import { rawBlock, typstLine, typstString, typstTable, typstText, typstValue } from "./escape.js";
import { markdownToTypst, typstContext, type AssetRef, type TypstContext } from "./markdown.js";
import { BOOKLETS, MARGIN_MM, PAGE_MM, pageSetup, PREAMBLE } from "./template.js";

export interface RenderedTypst {
  /** `main.typ`, without its {@link drawable} line. */
  source: string;
  /** The images it may draw, each once: the caller copies those it can to `assets/<id>` of the compile root. */
  assets: AssetRef[];
  /** Formulas printed as their LaTeX source, for the caller's log. */
  warnings: number;
  /** Formulas converted into Typst maths: a failed compile is retried with none (`math: "raw"`). */
  formulas: number;
}

export interface TypstOptions {
  /** `raw`: every formula as its LaTeX source, the second try after a compile that failed. */
  math?: TypstContext["math"];
}

/**
 * The line the caller puts before the source: the asset ids it copied into
 * the compile root. An image of any other id prints its alt text.
 */
export const drawable = (ids: readonly string[]): string => `#let drawable = ${typstValue(ids)}\n`;

const tableOf = (header: readonly string[], rows: readonly (readonly string[])[]) =>
  typstTable(header.map(typstLine), rows.map((row) => row.map(typstLine)));

/** A program's tests, worded like the Markdown's. */
function testsBlock(lines: readonly TestLine[], l: Labels): string {
  if (lines.length === 0) return typstText(l.noTests);
  const passed = lines.filter((t) => t.ok).length;
  return [
    typstText(labelled(l, l.testsPassed, `${passed}/${lines.length}`)),
    tableOf(
      [l.test, l.visibility, l.result, l.points],
      lines.map((t) => [t.name, t.visible ? l.visible : l.hidden, t.ok ? l.passed : l.failed, number(t.points)]),
    ),
  ].join("\n\n");
}

/**
 * The choices beside their boxes, a grid of box, letter and text; each box
 * one of the preamble's four named shapes (`circle-ticked`). Keyed
 * (`id`, a hand-out's statement), the grid is its item's paper zone, of
 * kind `choices` in the manifest (ADR-125 §6).
 */
function choicesBlock(b: Choices, ctx: TypstContext): string {
  const shape = b.multiple ? "square" : "circle";
  const cells = b.items.map(({ label, text }, at) =>
    [
      `[#${shape}-${b.checked.includes(at) ? "ticked" : "empty"}]`,
      `[#strong[${typstLine(label)}\\.]]`,
      `[${markdownToTypst(text, ctx)}]`,
    ].join(", "),
  );
  const grid = `choices(${cells.join(",\n  ")})`;
  return b.id === undefined ? `#${grid}` : `#zone(${typstString(b.id)}, "choices", ${grid})`;
}

/** The millimetres of a free frame when its type names none. */
const FREE_MM = 40;

/** `value` rounded into `[min, max]`; `fallback` when it is absent or not a finite number. */
const bounded = (value: number | undefined, min: number, max: number, fallback: number): number =>
  value !== undefined && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;

/** Millimetres per drawing unit when a block names no width (ADR-126 §5): the drawing model's own. */
export { PX_MM };

/** The width of the text column. */
export const COLUMN_MM = PAGE_MM.width - 2 * MARGIN_MM;

/** The height of the page body: no figure is taller (ADR-126 §5). */
export const BODY_MM = PAGE_MM.height - 2 * MARGIN_MM;

/**
 * The printed width of `drawing`, in millimetres (ADR-126 §5): `widthMm`, else
 * one pixel per unit; never wider than the column, and narrowed so its height
 * stays within `maxHeightMm`, the page body at most.
 */
export function printedWidthMm(drawing: Drawing, widthMm?: number, maxHeightMm?: number): number {
  const [, , w, h] = drawing.viewBox;
  const maxHeight = maxHeightMm !== undefined && Number.isFinite(maxHeightMm) && maxHeightMm > 0 ? Math.min(maxHeightMm, BODY_MM) : BODY_MM;
  let width = widthMm !== undefined && Number.isFinite(widthMm) && widthMm > 0 ? widthMm : w * PX_MM;
  width = Math.min(width, COLUMN_MM, (maxHeight * w) / h);
  return Math.max(1, Math.round(width * 10) / 10);
}

/** The pitch of a frame's ruling: 4 mm when its type names none, within these bounds (ADR-126 §3). */
const PITCH_MM = { fallback: 4, min: 2, max: 20 } as const;

/**
 * A figure (ADR-126 §1–§2): its SVG inline, as a string literal the preamble's
 * `figsvg` hands to `image(bytes(…), format: "svg")` — no file, nothing in the
 * compile root. A drawing `toSvg` refuses prints its alt text.
 */
function drawingBlock(b: DrawingBlock): string {
  const svg = toSvg(b.drawing);
  if (!svg.ok) return `#emph[${typstLine(b.alt)}]`;
  return `#figsvg(${typstString(svg.svg)}, ${typstString(b.alt)}, ${printedWidthMm(b.drawing, b.widthMm, b.maxHeightMm)})`;
}

/**
 * The starter under a free frame (ADR-126 §4): greyed, at a fixed scale of
 * one pixel per unit — never shrunk, the frame clips it — so a producer that
 * sets the pitch to its grid times {@link PX_MM} stays on the printed grid;
 * absent when `toSvg` refuses it.
 */
function underlay(drawing: Drawing): string | null {
  const svg = toSvg(drawing, { greyed: true });
  return svg.ok ? `(${typstString(svg.svg)}, ${Math.round(drawing.viewBox[2] * PX_MM * 1000) / 1000})` : null;
}

/** A free frame: plain (ADR-125 §6), or ruled, with its starter (ADR-126 §3–§4). */
function freeShape(z: AnswerZone): string {
  const args = [`${bounded(z.heightMm, 10, 240, FREE_MM)}mm`];
  if (z.ruling !== undefined) {
    const pitch = Number.isFinite(z.ruling.pitchMm) ? z.ruling.pitchMm : PITCH_MM.fallback;
    args.push(`ruling: ${z.ruling.kind === "lines" ? '"lines"' : '"grid"'}`);
    args.push(`pitch: ${Math.round(Math.min(PITCH_MM.max, Math.max(PITCH_MM.min, pitch)) * 1000) / 1000}mm`);
  }
  const under = z.underlay === undefined ? null : underlay(z.underlay);
  if (under !== null) args.push(`under: ${under}`);
  return `free(${args.join(", ")})`;
}

/** An answer space, keyed for the manifest (ADR-125 §6). */
function zoneBlock(z: AnswerZone, index: number, l: Labels): string {
  const id = typstString(z.id ?? `zone-${index}`);
  const shape = (() => {
    switch (z.zone) {
      case "bubbles":
        return `bubbles(${typstValue(z.labels ?? [])})`;
      case "lines":
        // At most a page of lines, at most a page of frame: a bad value never breaks the source.
        return `lines(${bounded(z.lines, 1, 40, 1)})`;
      case "free":
        return freeShape(z);
      case "name":
        return `names(${typstString(l.name)}, ${typstString(l.firstName)})`;
    }
  })();
  return `#zone(${id}, ${typstString(z.zone)}, ${shape})`;
}

function block(b: Block, l: Labels, ctx: TypstContext, zones: { n: number }): string {
  switch (b.kind) {
    case "heading":
      // The aside at the line's end, lighter, outside the heading: a PDF bookmark holds the heading alone.
      return b.aside === undefined
        ? `#heading(level: ${b.level})[${typstLine(b.text)}]`
        : `#headed(${b.level}, [${typstLine(b.aside)}], [${typstLine(b.text)}])`;
    case "markdown":
      return markdownToTypst(b.text, ctx);
    case "code":
      return rawBlock(b.lang, b.text.replace(/\n$/, ""));
    case "list":
      return b.items.length === 0 ? "" : `#list(${b.items.map((i) => `[${typstLine(i)}]`).join(", ")})`;
    case "table":
      return tableOf(b.header, b.rows);
    case "tests":
      return testsBlock(b.tests, l);
    case "choices":
      return choicesBlock(b, ctx);
    case "points":
      return typstText(labelled(l, l.points, `${b.earned === null ? l.notGraded : number(b.earned)} / ${number(b.max)}`));
    case "separator":
      return "#separator";
    case "drawing":
      return drawingBlock(b);
    case "answerZone":
      return zoneBlock(b, zones.n++, l);
    case "booklet": {
      const id = typstString(b.id);
      const inner = b.blocks.map((one) => block(one, l, ctx, zones)).filter((s) => s !== "");
      return [`#booklet-start(${id}, [${typstLine(b.label)}])`, ...inner, `#booklet-end(${id})`].join("\n\n");
    }
  }
}

/** Every block of `blocks`, a booklet's in its place. */
const flatBlocks = (blocks: readonly Block[]): Block[] => blocks.flatMap((b) => (b.kind === "booklet" ? b.blocks : [b]));

/** The document's title: its first level-1 heading, else its kind. */
const titleOf = (doc: Document): string =>
  flatBlocks(doc.blocks).find((b): b is Extract<Block, { kind: "heading" }> => b.kind === "heading" && b.level === 1)
    ?.text ?? doc.provenance.kind;

/** The whole `main.typ` of `doc`, but its {@link drawable} line. */
export function renderTypst(doc: Document, options: TypstOptions = {}): RenderedTypst {
  const labels = LABELS[doc.lang];
  const ctx = typstContext(options.math);
  const zones = { n: 0 };
  const body = doc.blocks
    .map((b) => block(b, labels, ctx, zones))
    .filter((s) => s !== "")
    .join("\n\n");
  const { kind, version, source, attempts, generatedAt, app } = doc.provenance;
  const provenance = typstValue({ export: { kind, format: "pdf", version }, source, attempts, generatedAt, app });
  return {
    source: [
      BOOKLETS.trim(),
      pageSetup(typstString(titleOf(doc).replace(/\s+/g, " ").trim()), typstString(doc.lang), typstString(labels.pageShort)),
      PREAMBLE.trim(),
      `#metadata(${provenance}) <provenance>`,
      body,
      "",
    ].join("\n\n"),
    assets: [...ctx.assets.values()],
    warnings: ctx.warnings,
    formulas: ctx.formulas,
  };
}

/** The white margin around a {@link drawingPage}, in millimetres. */
const PAGE_MARGIN_MM = 3;

/**
 * The whole `main.typ` of ONE figure on a page of its own size, white,
 * `widthMm` wide (ADR-156 §4: the preview an authoring assistant looks at,
 * compiled to PNG). `null` when `toSvg` refuses the drawing.
 */
export function drawingPage(drawing: Drawing, widthMm: number): string | null {
  const svg = toSvg(drawing);
  if (!svg.ok) return null;
  const width = Math.max(1, Math.min(1000, Math.round(widthMm * 10) / 10));
  return [
    `#set page(width: auto, height: auto, margin: ${PAGE_MARGIN_MM}mm, fill: white)`,
    `#image(bytes(${typstString(svg.svg)}), format: "svg", width: ${width}mm)`,
    "",
  ].join("\n");
}
