/**
 * The opaque handle of a student seat on the class insights (ADR-150 §11):
 * four characters of an alphabet without look-alikes (no 0/O, 1/I/L), shown
 * in place of the name when the page is projected with the names hidden.
 *
 * Keyed: an HMAC-SHA-256 of the enrollment id under a key derived by HKDF
 * from `COOKIE_SECRET` (the motif of `llm/crypto.ts`, its own `info`), so
 * nobody who knows a seat's id — nor its rank in the roster, which it never
 * reads — can compute it.
 *
 * Unique in the classroom: the seats take their first free candidate in
 * enrollment-id order; candidate k is the HMAC of `<id>:<k>`. Stable while
 * the roster is: a seat that arrives or leaves can move the handle of a seat
 * it collides with (about one chance in 10⁶ per pair), and rotating
 * `COOKIE_SECRET` renews every handle — which only changes labels.
 */
import { createHmac, hkdfSync } from "node:crypto";

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const LENGTH = 4;
const INFO = "quiz/insights-handle/v1";

/** The handles' key, derived once from the server's secret. */
export function handleKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), INFO, 32));
}

function candidate(key: Buffer, enrollmentId: string, k: number): string {
  const digest = createHmac("sha256", key).update(`${enrollmentId}:${k}`).digest();
  return Array.from(digest.subarray(0, LENGTH), (byte) => ALPHABET[byte % ALPHABET.length]).join("");
}

/** The handle of each seat, by enrollment id, unique among `enrollmentIds`. */
export function seatHandles(key: Buffer, enrollmentIds: readonly string[]): Map<string, string> {
  const taken = new Set<string>();
  const out = new Map<string, string>();
  for (const id of [...enrollmentIds].sort()) {
    let k = 0;
    let handle = candidate(key, id, k);
    while (taken.has(handle)) handle = candidate(key, id, ++k);
    taken.add(handle);
    out.set(id, handle);
  }
  return out;
}
