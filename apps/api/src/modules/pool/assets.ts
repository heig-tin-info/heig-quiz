/** Question asset metadata and deduplication (F-QST-06, ADR-134). */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { AssetMime } from "@quiz/contracts";

import { pathForHash, sha256Of, writeAsset } from "../../assetFiles.js";
import type { Db } from "../../db/client.js";
import { assets } from "../../db/schema.js";
import type { ImageFacts } from "../../images.js";

/** The only types a question may embed; `AssetMime` is the one list (B-19). */
export function isAllowedMime(mime: string): mime is AssetMime {
  return AssetMime.safeParse(mime).success;
}

/**
 * Content-addressed storage: the same bytes as an earlier upload are one
 * row and one file, whoever uploaded them first, and nothing is written a
 * second time (`fresh: false`). A concurrent upload of the same bytes that
 * wins the insert is read back the same way.
 */
export async function storeAsset(
  db: Db,
  assetsDir: string,
  upload: { bytes: Buffer; facts: ImageFacts; ownerId: string; poolId: string },
): Promise<{ row: typeof assets.$inferSelect; fresh: boolean }> {
  const { bytes, facts } = upload;
  const sha256 = sha256Of(bytes);
  const path = pathForHash(sha256);
  const [existing] = await db.select().from(assets).where(eq(assets.sha256, sha256)).limit(1);
  if (existing) return { row: existing, fresh: false };
  await writeAsset(assetsDir, path, bytes);
  const [created] = await db
    .insert(assets)
    .values({
      id: randomUUID(),
      ownerId: upload.ownerId,
      poolId: upload.poolId,
      sha256,
      mime: facts.mime,
      bytes: bytes.length,
      width: facts.width,
      height: facts.height,
      path,
    })
    .onConflictDoNothing({ target: assets.sha256 })
    .returning();
  if (created) return { row: created, fresh: true };
  const [raced] = await db.select().from(assets).where(eq(assets.sha256, sha256)).limit(1);
  return { row: raced!, fresh: false };
}
