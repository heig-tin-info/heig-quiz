/** Shared file operations under ASSETS_DIR. Each module chooses its relative paths. */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

/** `ab/abcdef…` — one directory level, so no directory ever holds 100k files. */
export function pathForHash(sha256: string): string {
  return join(sha256.slice(0, 2), sha256);
}

export function sha256Of(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Writes the bytes under `ASSETS_DIR`. The caller handles deduplication
 * and owns the database row.
 */
export async function writeAsset(
  assetsDir: string,
  relativePath: string,
  bytes: Buffer,
): Promise<void> {
  const full = safeJoin(assetsDir, relativePath);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, bytes);
}

export async function readAsset(assetsDir: string, relativePath: string): Promise<Buffer> {
  return readFile(safeJoin(assetsDir, relativePath));
}

/**
 * `path` comes from the database, but a stored value is still an input:
 * anything that escapes `ASSETS_DIR` is refused rather than read.
 */
export function safeJoin(assetsDir: string, relativePath: string): string {
  const base = resolve(assetsDir);
  const full = resolve(base, relativePath);
  if (full !== base && !full.startsWith(base + sep)) {
    throw new Error("asset path escapes the asset directory");
  }
  return full;
}
