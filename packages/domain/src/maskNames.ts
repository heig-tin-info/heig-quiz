/**
 * The masking of student answers before they reach an LLM provider
 * (N-DATA-05, ADR-063 §4): the names and e-mail addresses of the people of
 * an evaluation, wherever a student typed them, become {@link MASK}; those
 * of a course's staff, where a caller tells them apart, {@link STAFF_MASK}.
 */

import { foldForSearch } from "./studentSearch.js";

/** What replaces a name; the grading prompt explains it to the model. */
export const MASK = "[student]";

/**
 * Under this many letters a name part ALONE is not masked: "Le" or "Do" are
 * words of every French essay. Beside the rest of its name it is: "Wu Li",
 * or a compound family name such as "Le Gall", goes whole, whatever the
 * length of its parts.
 */
const MIN_PART = 3;

export interface MaskedPerson {
  givenName: string;
  familyName: string;
  email: string;
}

/** A handle shorter than this would mask a variable named `a` everywhere. */
const MIN_HANDLE = 2;

/** A word: letters, with their combining marks. A hyphen or an apostrophe separates two. */
const WORD = /\p{L}[\p{L}\p{M}]*/gu;
/** What may stand between two words of one name: spaces, a hyphen, an apostrophe. */
const NAME_GAP = /^[\s\-'’]+$/u;

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordsOf = (text: string): string[] => (text.match(WORD) ?? []).map(foldForSearch);

interface Token {
  start: number;
  end: number;
  word: string;
}

/** Whether `name` is spelled by the tokens from `at` on, one name's gaps between them. */
function spells(text: string, tokens: Token[], at: number, name: string[]): boolean {
  if (at + name.length > tokens.length) return false;
  return name.every((word, k) => {
    const token = tokens[at + k]!;
    if (token.word !== word) return false;
    return k === 0 || NAME_GAP.test(text.slice(tokens[at + k - 1]!.end, token.start));
  });
}

/** What replaces the name of a member of the course's staff, where the caller tells them apart (ADR-153 §22). */
export const STAFF_MASK = "[staff]";

/** The masks as written, which a later pass leaves alone. */
const MASK_WORDS: ReadonlySet<string> = new Set([MASK, STAFF_MASK]);

/** One group's terms: name parts, full names as word lists, and the terms matched whole. */
interface Terms {
  parts: Set<string>;
  names: string[][];
  whole: string[];
}

function termsOf(people: readonly MaskedPerson[], handles: readonly string[]): Terms {
  const parts = new Set<string>();
  const names: string[][] = [];
  const emails: string[] = [];
  for (const p of people) {
    const given = wordsOf(p.givenName);
    const family = wordsOf(p.familyName);
    for (const word of [...given, ...family]) if (word.length >= MIN_PART) parts.add(word);
    if (given.length > 0 && family.length > 0) names.push([...given, ...family], [...family, ...given]);
    // A compound name alone ("Le Gall", "Jean Marc") is one name too.
    for (const compound of [given, family]) if (compound.length > 1) names.push(compound);
    if (p.email.trim() !== "") emails.push(p.email.trim());
  }
  const whole = [...new Set([...emails, ...handles.map((h) => h.trim()).filter((h) => h.length >= MIN_HANDLE)])];
  return { parts, names, whole };
}

/** What else a text is masked of, beside its people: their handles, and a course's staff with theirs. */
export interface MaskOptions {
  handles?: readonly string[];
  staff?: readonly MaskedPerson[];
  staffHandles?: readonly string[];
}

/**
 * The text with every person's full name (given then family, or family then
 * given, any length), every part of a name of {@link MIN_PART} letters or
 * more, and every e-mail address replaced by {@link MASK}: whole words only,
 * ignoring case and accents. A name that is also an ordinary word (Pascal,
 * Max) is masked everywhere: a lost word costs less than a leaked name.
 * `handles` — identifiers written as one token, a GitHub login, a
 * repository's name (ADR-106 §4) — go whole like an e-mail address,
 * wherever no letter or digit touches them (`labo-00-jdoe` loses `jdoe`),
 * ignoring case; one of fewer than {@link MIN_HANDLE} characters is kept.
 * `staff`, the members of a course's staff, and `staffHandles`, their
 * handles, are masked the same way by {@link STAFF_MASK} (ADR-153 §22), so
 * that the model tells a teacher from a student without reading either's
 * name; a word that names both is masked as a student's.
 */
export function maskNames(text: string, people: readonly MaskedPerson[], options: MaskOptions = {}): string {
  const { handles = [], staff = [], staffHandles = [] } = options;
  const groups: [Terms, string][] = [
    [termsOf(people, handles), MASK],
    [termsOf(staff, staffHandles), STAFF_MASK],
  ];
  // Matched whole, a term keeps its group's mask; the people's first.
  const wholeMask = new Map<string, string>();
  for (const [terms, mask] of groups) for (const term of terms.whole) if (!wholeMask.has(term.toLowerCase())) wholeMask.set(term.toLowerCase(), mask);
  // The longest first: a login inside a repository's name or an address goes with it.
  const whole = [...wholeMask.keys()].sort((a, b) => b.length - a.length);
  const unmailed =
    whole.length > 0
      ? text.replace(
          new RegExp(`(?<![\\p{L}\\p{N}])(?:${whole.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu"),
          (found) => wholeMask.get(found.toLowerCase()) ?? MASK,
        )
      : text;

  const tokens = [...unmailed.matchAll(WORD)].map((m) => ({ start: m.index, end: m.index + m[0].length, word: foldForSearch(m[0]) }));
  // A mask already written (an address's) is never masked again: a person named "Staff" leaves `[staff]` alone.
  const written = (t: Token) => unmailed[t.start - 1] === "[" && unmailed[t.end] === "]" && MASK_WORDS.has(unmailed.slice(t.start - 1, t.end + 1));
  const masked: (string | null)[] = tokens.map((t) => (written(t) ? "" : null));
  for (const [terms, mask] of groups) {
    tokens.forEach((t, i) => {
      if (masked[i] === null && terms.parts.has(t.word)) masked[i] = mask;
    });
    tokens.forEach((_, i) => {
      for (const name of terms.names) {
        if (!spells(unmailed, tokens, i, name)) continue;
        for (let k = i; k < i + name.length; k += 1) masked[k] ??= mask;
      }
    });
  }

  let out = "";
  let from = 0;
  tokens.forEach((t, i) => {
    const mask = masked[i];
    if (!mask) return;
    out += unmailed.slice(from, t.start) + mask;
    from = t.end;
  });
  return out + unmailed.slice(from);
}

/** A person of a project's classroom or repository, as the masking reads them. */
export interface ProjectPerson {
  givenName: string;
  familyName: string;
  email: string;
  /** Their GitHub login, when they linked one. */
  login?: string | null;
}

/**
 * What a project's LLM pass masks (ADR-106 §4, N-DATA-05), as
 * {@link maskNames} takes it: every person of the classroom's roster and of
 * the repository — their names, e-mail addresses and GitHub logins — and
 * `handles`, the repository's own names (its owner, its name: a student's
 * carries their login, a group's may carry its members').
 */
export function projectMaskTerms(
  people: readonly ProjectPerson[],
  handles: readonly string[],
): { people: MaskedPerson[]; handles: string[] } {
  return {
    people: people.map((p) => ({ givenName: p.givenName, familyName: p.familyName, email: p.email })),
    handles: [...people.flatMap((p) => (p.login ? [p.login] : [])), ...handles],
  };
}
