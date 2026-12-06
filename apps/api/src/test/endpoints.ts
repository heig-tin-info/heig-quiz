/**
 * The fakes of an HTTP API (the fake GitHub's repositories, the journal's
 * writes) as a table of endpoints: one entry per endpoint, tried in order.
 */

/** One endpoint: a method, the path it answers (exact, or a RegExp whose named groups the answer gets), and its answer. */
export type Endpoint<C> = readonly [
  method: string,
  pattern: string | RegExp,
  answer: (params: Readonly<Record<string, string>>, context: C) => Response | undefined,
];

/** The answer of the first endpoint of `table` matching `method` and `path`; undefined when none does. */
export function dispatch<C>(table: readonly Endpoint<C>[], method: string, path: string, context: C): Response | undefined {
  for (const [verb, pattern, answer] of table) {
    if (verb !== method) continue;
    if (pattern === path) return answer({}, context);
    const match = typeof pattern === "string" ? null : pattern.exec(path);
    if (match) return answer(match.groups ?? {}, context);
  }
  return undefined;
}
