/**
 * What the `library` module's service and its student view both read: its
 * refusals, a document's row type, and where a document's file lives in the
 * content-addressed store and how it is served (ADR-144 §4, §5). A leaf of
 * the module: it imports neither of them.
 */
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { DocumentKind, DocumentUploadRefusal } from "@quiz/contracts";

import { pathForHash, safeJoin } from "../../assetFiles.js";
import type { courseDocuments } from "../../db/schema.js";
import { refusalClass, type Refusal } from "../http.js";

const REFUSALS = {
  document_unsupported: [415, "a document is a PDF or a Markdown file"],
  file_too_large: [413, "the file is too large"],
  quota_exceeded: [409, "the course's documents would go past its quota"],
  // The row outlived its file: a staging copy holds the rows only, or a disk was lost.
  file_missing: [404, "the document's file is missing"],
  // ADR-144 §7: a template of the course or an evaluation not yet over
  // provides it; the body names them (`DocumentInUse`).
  document_in_use: [409, "an evaluation or a template still provides this document"],
} satisfies Record<DocumentUploadRefusal | "file_missing" | "document_in_use", Refusal>;

export class LibraryError extends refusalClass("LibraryError", REFUSALS) {}

/** A row of `course_documents`. */
export type DocumentRow = typeof courseDocuments.$inferSelect;

/** Uploads and the daily sweep share the same document tree. */
export const DOCUMENTS_DIR = "documents";
export const TEMP_SHARD = "tmp";

/** A document's file, relative to `ASSETS_DIR`, rebuilt from its hash: its own subtree, never the pool's images. */
export const documentPath = (sha256: string) => `${DOCUMENTS_DIR}/${pathForHash(sha256)}`;

/** The type a document's bytes are served as. */
const MIME: Record<DocumentKind, string> = {
  pdf: "application/pdf",
  markdown: "text/markdown; charset=utf-8",
};

/** The document's file, to stream: its absolute path, size and type, or `404 file_missing`. */
export async function documentFile(
  assetsDir: string,
  row: DocumentRow,
): Promise<{ path: string; size: number; type: string; filename: string }> {
  const path = safeJoin(assetsDir, documentPath(row.sha256));
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw new LibraryError("file_missing");
  return { path, size: info.size, type: MIME[row.kind], filename: row.filename };
}


/** A stream written to a temporary file by {@link streamToTemp}: where, its hash, its size, its first bytes. */
export interface TempFile {
  /** Absolute, under `ASSETS_DIR`: {@link placeTemp} moves it, {@link dropTemp} removes it. */
  path: string;
  sha256: string;
  bytes: number;
  /** The first {@link HEAD_BYTES} bytes (fewer for a shorter file): enough for a magic number. */
  head: Buffer;
}

const HEAD_BYTES = 16;

/**
 * Streams `source` into a new file of `ASSETS_DIR/documents/tmp`
 * while hashing it, so a large upload never sits whole in memory. The
 * directory is on the same file system as the store: {@link placeTemp} is
 * a rename. On any failure the partial file is removed and the error thrown.
 */
export async function streamToTemp(assetsDir: string, source: Readable): Promise<TempFile> {
  const dir = safeJoin(assetsDir, `${DOCUMENTS_DIR}/${TEMP_SHARD}`);
  await mkdir(dir, { recursive: true });
  const path = join(dir, randomUUID());
  const hash = createHash("sha256");
  let bytes = 0;
  const heads: Buffer[] = [];
  let headLength = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      bytes += chunk.length;
      if (headLength < HEAD_BYTES) {
        const piece = chunk.subarray(0, HEAD_BYTES - headLength);
        heads.push(piece);
        headLength += piece.length;
      }
      done(null, chunk);
    },
  });
  try {
    await pipeline(source, tap, createWriteStream(path, { flags: "wx" }));
  } catch (error) {
    await dropTemp(path);
    throw error;
  }
  return { path, sha256: hash.digest("hex"), bytes, head: Buffer.concat(heads) };
}

/** Moves a {@link streamToTemp} file to its document path, replacing what is there. */
export async function placeTemp(assetsDir: string, temp: TempFile): Promise<string> {
  const full = safeJoin(assetsDir, documentPath(temp.sha256));
  await mkdir(dirname(full), { recursive: true });
  await rename(temp.path, full);
  return full;
}

/** Removes a temporary file; one already moved or gone is no error. */
export async function dropTemp(path: string): Promise<void> {
  await rm(path, { force: true });
}
