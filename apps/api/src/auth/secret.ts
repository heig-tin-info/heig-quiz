/**
 * The opaque secrets of AU-06: a random 256-bit token handed out once, only
 * its SHA-256 persisted, so a leak of a table does not allow replaying one.
 * Sessions (`session.ts`), API tokens (`tokens.ts`), OAuth (`oauth/`), launch
 * tickets (`launch.ts`) and the Teams link (`modules/notifications/teamsLink.ts`)
 * mint and hash theirs here: a leaf, so none of them imports another for it.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Whether a presented secret is the expected one, in constant time whatever
 * their lengths (audit L19): their SHA-256 digests are compared, never the
 * strings, so neither the content nor the length leaks through the timing.
 */
export function sameSecret(presented: string, expected: string): boolean {
  return timingSafeEqual(Buffer.from(hashToken(presented)), Buffer.from(hashToken(expected)));
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}
