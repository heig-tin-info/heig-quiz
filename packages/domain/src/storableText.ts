/**
 * What PostgreSQL refuses in a string: a NUL (`text` rejects the byte 0x00,
 * `jsonb` the escape `\u0000`), and a lone surrogate — half of a UTF-16 pair
 * — that `jsonb` rejects as an escape (`\ud800`).
 */
const UNSTORABLE = /\0|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * `text` as PostgreSQL stores it, in a `text` column or inside `jsonb`:
 * each NUL and each lone surrogate replaced by U+FFFD, the character a
 * reader sees where something was not text; anything else unchanged. For
 * what a program, a CI run or a model wrote, before any write: one such
 * character would refuse the whole statement.
 *
 * Not the journal's rule: `cleanSource` of `packages/docrender/src/render.ts`
 * deletes a NUL from a page's markdown, on purpose, and is versioned with the
 * renderer; the two are not to be merged.
 */
export function storableText(text: string): string {
  return text.replace(UNSTORABLE, "�");
}
