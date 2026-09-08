import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, open as openFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * File storage, behind a deliberately narrow interface.
 *
 * Today it writes to local disk. At deploy time it becomes OVH Object Storage
 * or another S3-compatible bucket, and the only thing that should have to
 * change is this file. That is why callers get `put`, `open`, `remove` and a
 * storage key back, and never a filesystem path they could join, guess or
 * leak into a URL.
 *
 * Two areas, with different rules:
 *
 *   private  identity documents, police vetting, working with children
 *            checks. Written under web/var/, which Next does not serve, and
 *            readable only through an authed route that checks who is asking.
 *   public   profile photos, which are meant to be seen.
 *
 * The separation is physical, not a convention: a private file has no URL at
 * all. web/var/ is gitignored, and nothing in it is ever inside web/public/.
 */

export type StorageArea = "private" | "public";

/**
 * The directory the two areas live under.
 *
 * `web/var/` on the VPS and in development, which is what every comment in
 * this file describes and what `.gitignore` and LAUNCH.md's backup section
 * both name. `STORAGE_ROOT` overrides it, and there is exactly one reason it
 * exists: a Vercel function's own filesystem is read-only apart from `/tmp`,
 * so `put()` would throw `EROFS` the first time anybody uploaded a document
 * or a bank transfer slip. Set to `/tmp/lemon-storage` there (DEPLOY-VERCEL.md
 * does it), an upload succeeds and the flow can be demonstrated.
 *
 * What that does NOT give you is storage. `/tmp` belongs to one function
 * instance and is gone when it is recycled, so a file written by one request
 * may simply not be there for the next, and the row in `bank_transfer_slips`
 * or `teacher_documents` will outlive it. `open()` already answers null for a
 * file that is gone (the comment above it says so, for the backup-restore
 * case), so the failure is a 404 on the viewer route rather than a crash.
 * A real deployment gets a real bucket: this file is the one place that has
 * to change, which is the whole reason it exists.
 */
const STORAGE_ROOT = process.env.STORAGE_ROOT ?? path.join(process.cwd(), "var");

/** Where the two areas live, relative to the storage root. */
const ROOTS: Record<StorageArea, string> = {
  private: path.join(STORAGE_ROOT, "uploads"),
  public: path.join(STORAGE_ROOT, "public-uploads"),
};

export type StoredFile = {
  /** Opaque handle. Store this, never a path. */
  key: string;
  size: number;
  contentType: string;
  originalFilename: string;
  /** SHA-256 of the bytes, so a duplicate upload is recognisable. */
  checksum: string;
};

/* ── What we accept ─────────────────────────────────────────────────────── */

/**
 * Documents are photographs of paperwork, so images and PDFs only.
 *
 * SVG is deliberately absent. An SVG is a document that can carry script, and
 * serving one from our own origin would hand an attacker a same-origin page.
 * The same reasoning keeps HTML out.
 */
export const DOCUMENT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"] as const;

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "application/pdf": ".pdf",
};

export type UploadRejection =
  | { ok: false; reason: "empty"; message: string }
  | { ok: false; reason: "too_large"; message: string }
  | { ok: false; reason: "type"; message: string };

export type UploadCheck = { ok: true } | UploadRejection;

/** Runs before anything touches the disk. */
export function checkUpload(
  file: File,
  { accept, maxBytes }: { accept: readonly string[]; maxBytes: number },
): UploadCheck {
  if (!file || file.size === 0) {
    return { ok: false, reason: "empty", message: "That file appears to be empty." };
  }
  if (file.size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    return {
      ok: false,
      reason: "too_large",
      message: `That file is larger than ${mb}MB. Please upload a smaller copy.`,
    };
  }
  if (!accept.includes(file.type)) {
    return {
      ok: false,
      reason: "type",
      message:
        accept === PHOTO_TYPES
          ? "Please upload a JPG, PNG or WebP image."
          : "Please upload a photo or a PDF.",
    };
  }
  return { ok: true };
}

/* ── Keys ───────────────────────────────────────────────────────────────── */

/**
 * A key is `<area>/<prefix>/<uuid><ext>` and nothing else.
 *
 * The uuid is ours, never the uploader's filename, so nothing a user types
 * can reach the filesystem. `resolve` re-validates the shape on the way back
 * out, which means a tampered key cannot walk out of the storage root even if
 * it somehow reaches us from the database.
 */
const KEY_RE = /^[a-z0-9-]+\/[0-9a-f-]{36}(\.[a-z0-9]{1,6})?$/;

function makeKey(prefix: string, contentType: string) {
  return `${prefix}/${randomUUID()}${EXTENSIONS[contentType] ?? ""}`;
}

function resolve(area: StorageArea, key: string) {
  if (!KEY_RE.test(key)) throw new Error(`Refusing to resolve a malformed storage key: ${key}`);

  const root = ROOTS[area];
  const full = path.resolve(root, key);

  /* Belt and braces. The regex already forbids "..", but a path that escapes
     the root must never be opened, whatever the reason. */
  if (!full.startsWith(path.resolve(/*turbopackIgnore: true*/ root) + path.sep)) {
    throw new Error("Refusing to resolve a storage key outside its root");
  }
  return full;
}

/* ── The interface an S3 driver would implement ─────────────────────────── */

export async function put({
  area,
  prefix,
  file,
}: {
  area: StorageArea;
  /** Groups files by purpose, e.g. "teacher-documents" or "profiles". */
  prefix: string;
  file: File;
}): Promise<StoredFile> {
  const key = makeKey(prefix, file.type);
  const full = resolve(area, key);

  await mkdir(path.dirname(full), { recursive: true });

  const bytes = Buffer.from(await file.arrayBuffer());
  await writeFile(full, bytes);

  return {
    key,
    size: bytes.byteLength,
    contentType: file.type,
    originalFilename: file.name,
    checksum: createHash("sha256").update(bytes).digest("hex"),
  };
}

/**
 * Opens a stored file for streaming back to an authorised caller.
 *
 * Returns null when it is gone, which is a real case: the database row can
 * outlive the file if a backup restore only covered Postgres.
 */
export async function open(area: StorageArea, key: string) {
  let full: string;
  try {
    full = resolve(area, key);
  } catch {
    return null;
  }

  try {
    const info = await stat(/*turbopackIgnore: true*/ full);
    if (!info.isFile()) return null;

    /* readableWebStream() is the streaming API the Next 16 docs use for
       returning a file from a Route Handler, and it hands back the Web
       ReadableStream a Response wants without the file ever being held whole
       in memory. The handle closes when the stream is fully read. */
    const handle = await openFile(/*turbopackIgnore: true*/ full);
    const body = handle.readableWebStream() as ReadableStream<Uint8Array>;
    return { body, size: info.size };
  } catch {
    return null;
  }
}

export async function remove(area: StorageArea, key: string) {
  try {
    await rm(resolve(area, key), { force: true });
  } catch {
    /* A file that is already gone is the state we wanted. */
  }
}

/** Where an operator should point their backups. Used by INTEGRATION.md. */
export function storageRoots() {
  return { ...ROOTS };
}
