/**
 * A parameterized cloze TEMPLATE against the texts its `[[…]]` may write
 * (ADR-056 §10, issue #1174). A text value is spliced into the authoring
 * text before the cloze grammar reads it, so a value can add, remove, open,
 * close or retype a blank that the template's own checks never saw.
 *
 * Mathjs-free: the API's gate hands in the texts (`textLiterals` of
 * `./parameters.ts`); the grammar is `./cloze.ts`'s, never a copy.
 */
import { clozeHoles, findClozeClosingBraces, parseBlankBody, parseCloze } from "./cloze.js";
import { referenceSpans } from "./parameterNames.js";

/** What a `[[…]]` is read as when its value does not matter: a word, and a number blank's number. */
const NEUTRAL = "0";

/** A template with each `[[…]]` spliced out: the text, and where each one stood in it (by its `[[` offset in the template). */
interface Spliced {
  source: string;
  marks: { pos: number; offset: number }[];
}

/** The template with every closed, unescaped `[[…]]` removed, and the position each leaves in the result. */
function splice(template: string): Spliced {
  let source = "";
  let i = 0;
  const marks: Spliced["marks"] = [];
  for (const span of referenceSpans(template)) {
    if (span.escaped || !span.closed) continue;
    source += template.slice(i, span.from);
    marks.push({ pos: source.length, offset: span.from });
    i = span.to;
  }
  return { source: source + template.slice(i), marks };
}

/** `source` with the mark at index `k` written as `text`, every other mark of `marks` as {@link NEUTRAL}. */
function written(source: string, marks: readonly { pos: number }[], k: number, text: string, from = 0, to = source.length): string {
  let out = "";
  let i = from;
  marks.forEach(({ pos }, j) => {
    out += source.slice(i, pos) + (j === k ? text : NEUTRAL);
    i = pos;
  });
  return out + source.slice(i, to);
}

/** A blank body's kind and weight, or the parse's error key. */
function signature(body: string): string {
  const blank = parseBlankBody(body);
  return typeof blank === "string" ? blank : `${blank.kind}:${blank.weight}`;
}

/** The blanks of a cloze text by kind, in order, and its count of broken holes. */
export function clozeShape(text: string): string {
  const { blanks, errors } = parseCloze(text);
  return `${blanks.map((blank) => blank.kind).join(",")}/${errors.length}`;
}

/** {@link clozeShape} of a template, each `[[…]]` read as a neutral value: what every instance must keep. */
export function clozeTemplateShape(template: string): string {
  const { source, marks } = splice(template);
  return clozeShape(written(source, marks, -1, NEUTRAL));
}

/** An odd run of backslashes at the end: written before a `{{` or a `}}`, it escapes it. */
function escapesNext(text: string): boolean {
  let n = 0;
  while (n < text.length && text[text.length - 1 - n] === "\\") n += 1;
  return n % 2 === 1;
}

/**
 * Whether `text`, written by the `[[…]]` whose `[[` stands at each of
 * `offsets` in `template` (none: it is never written), can change the
 * template's blanks. Anywhere: an
 * opening `{{` the parser reads, or an odd run of backslashes at its end,
 * which would escape a `{{` written right after it (the blank, its key
 * included, would reach the student as text). Inside a blank: also a `}}`,
 * which would close it, and a text that gives the blank another kind or
 * weight (`{{[[w]]}}` with `w = "#3"`, `"=a|b"`, `"/a+/"` or `"2*x"`). A
 * lone brace that completes a brace of the template is not seen here: the
 * shape check of every draw ({@link clozeShape}) catches it.
 */
export function breaksClozeTemplate(template: string): (text: string, offsets: readonly number[]) => boolean {
  const { source, marks } = splice(template);
  // Each reference inside a blank: its blank's body, the marks in it, and its index among them.
  const inBlank = new Map<number, { from: number; to: number; marks: Spliced["marks"]; k: number }>();
  for (const { at, end } of clozeHoles(source)) {
    if (end === -1) continue;
    const inside = marks.filter(({ pos }) => pos >= at + 2 && pos <= end);
    inside.forEach(({ offset }, k) => inBlank.set(offset, { from: at + 2, to: end, marks: inside, k }));
  }
  return (text, offsets) => {
    if (offsets.length === 0) return false; // written nowhere in the text
    const { blanks, errors } = parseCloze(text);
    if (blanks.length > 0 || errors.length > 0 || escapesNext(text)) return true;
    return offsets.some((offset) => {
      const site = inBlank.get(offset);
      if (site === undefined) return false;
      if (findClozeClosingBraces(text, 0) !== -1) return true;
      const body = (value: string) => written(source, site.marks, site.k, value, site.from, site.to);
      return signature(body(text)) !== signature(body(NEUTRAL));
    });
  };
}
