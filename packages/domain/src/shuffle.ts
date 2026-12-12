/**
 * A uniform shuffle on an injected integer source: `crypto.randomInt` in
 * production, a fixed sequence in a test that asserts the permutation.
 */

/** `randomInt(max)`: an integer in [0, max), as `crypto.randomInt`. */
export type RandomInt = (max: number) => number;

/** A copy of `items` in a uniformly random order (Fisher–Yates on `randomInt`). */
export function shuffle<T>(items: readonly T[], randomInt: RandomInt): T[] {
  const deck = [...items];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck;
}
