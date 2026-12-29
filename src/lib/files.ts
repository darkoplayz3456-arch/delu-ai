import { db, DATA_ROOT } from './db';
import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import { mkdir, readFile, rm, stat } from 'fs/promises';
import { writeFileSync, mkdirSync, createWriteStream } from 'fs';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import path from 'path';
import crypto from 'crypto';
import type { AttachmentRef, FileKind, ZipEntryInfo } from './types';
import {
  archiveFormatForName,
  extractArchiveToDir,
  isTextualEntryName,
  listArchive,
  probeArchive,
  readArchiveEntry,
  ARCHIVE_LIST_MAX_ENTRIES,
} from './zipfs';

export const UPLOAD_ROOT = path.join(DATA_ROOT, 'uploads');

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100MB per regular uploaded file (big photos / videos)
const MAX_ARCHIVE_UPLOAD_BYTES = 200 * 1024 * 1024; // 200MB for archives (zip / tar / tar.gz / tgz)
const MAX_ZIP_ENTRIES = 6_000;
const MAX_ZIP_UNCOMPRESSED = 1024 * 1024 * 1024; // 1GB total extracted
const MAX_ENTRY_BYTES = 128 * 1024 * 1024; // 128MB per single entry (decompressed)
/** Fresh-upload grace window: the composer previews files before a message is sent. */
const FRESH_UPLOAD_GRACE_MS = 30 * 60 * 1000;

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'rst', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'ini',
  'cfg', 'conf', 'env', 'log', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'pyi', 'rb', 'go',
  'rs', 'java', 'kt', 'kts', 'swift', 'c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'php', 'sh', 'bash',
  'zsh', 'fish', 'sql', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'xml', 'svg', 'vue',
  'svelte', 'gradle', 'properties', 'dockerfile', 'makefile', 'gitignore', 'prisma', 'r', 'm',
  'pl', 'lua', 'bat', 'ps1', 'helm', 'tf', 'proto', 'graphql', 'ipynb', 'license', 'readme',
]);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'avi', 'mkv', 'm4v', 'mpg', 'mpeg', '3gp', 'flv', 'wmv']);

const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus', 'wma', 'webma', 'aiff', 'amr']);

function ext(name: string): string {
  const base = name.split('/').pop() ?? name;
  const parts = base.split('.');
  return parts.length > 1 ? parts.pop()!.toLowerCase() : base.toLowerCase();
}

function classify(name: string, mime: string): FileKind {
  const e = ext(name);
  if (mime.startsWith('image/') || IMAGE_EXTENSIONS.has(e)) return 'image';
  if (mime.startsWith('video/') || VIDEO_EXTENSIONS.has(e)) return 'video';
  if (mime.startsWith('audio/') || AUDIO_EXTENSIONS.has(e)) return 'audio';
  if (mime.includes('zip') || e === 'zip' || archiveFormatForName(name, mime)) return 'zip';
  if (TEXT_EXTENSIONS.has(e) || mime.startsWith('text/') || mime.includes('json') || mime.includes('xml')) return 'text';
  return 'other';
}

function sanitizeZipPath(p: string): string | null {
  const normalized = p.replace(/\\/g, '/');
  if (!normalized || normalized.endsWith('/')) return null; // directory
  const segments = normalized.split('/').filter((s) => s && s !== '.');
  if (segments.some((s) => s === '..')) return null;
  if (!segments.length) return null;
  return segments.join('/');
}

function newId(): string {
  return 'f' + crypto.randomBytes(12).toString('hex');
}

export interface StoredFileData {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: FileKind;
  storagePath: string;
  entries: ZipEntryInfo[];
}

/* ---------------------------------------------------------------------------
 * Streaming ZIP extraction — the big-zip fix.
 *
 * The old path decompressed the ENTIRE archive into one in-memory map via
 * unzipSync(), silently dropped entries >30MB, capped at 600 entries / 120MB
 * and froze the event loop while doing it. Big zips either OOM'd the process
 * or "lost" most of their files.
 *
 * The new path uses fflate's streaming Unzip: each entry is decompressed one
 * at a time and written to disk the moment it completes, so memory stays at
 * one-entry-worth regardless of archive size. Limits are raised to 6,000
 * entries / 1GB total / 128MB per entry. The raw archive is also kept on disk
 * (__source.zip) so the original can be re-downloaded and the workspace
 * importer can re-extract on demand.
 * ------------------------------------------------------------------------- */

export interface StreamExtractResult {
  entries: ZipEntryInfo[];
  notes: string[];
  bytesOut: number;
  entriesSeen: number;
  skippedEntries: number;
}

export async function streamExtractZip(
  zipBuf: Buffer,
  destDir: string,
  opts: {
    maxEntries?: number;
    maxTotalBytes?: number;
    maxEntryBytes?: number;
    onEntryDone?: (entry: ZipEntryInfo, absPath: string) => Promise<void> | void;
  } = {},
): Promise<StreamExtractResult> {
  const maxEntries = opts.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxTotal = opts.maxTotalBytes ?? MAX_ZIP_UNCOMPRESSED;
  const maxEntry = opts.maxEntryBytes ?? MAX_ENTRY_BYTES;

  await mkdir(destDir, { recursive: true });

  const result: StreamExtractResult = {
    entries: [], notes: [], bytesOut: 0, entriesSeen: 0, skippedEntries: 0,
  };
  let totalOut = 0;
  let extracted = 0;
  let stopAll = false;

  const unzipper = new Unzip();
    unzipper.register(UnzipPassThrough); // stored (method 0) entries
    unzipper.register(UnzipInflate);     // deflate (method 8) entries
    unzipper.onfile = (file) => {
      result.entriesSeen++;
      const rel = sanitizeZipPath(file.name);
      const isDir = file.name.endsWith('/');
      if (stopAll || isDir || !rel) {
        file.terminate();
        return;
      }
      const base = rel.split('/').pop() ?? '';
      if (rel.startsWith('__MACOSX/') || base.startsWith('.') || rel === '__source.zip') {
        file.terminate();
        return;
      }
      if (extracted >= maxEntries) {
        result.skippedEntries++;
        file.terminate();
        return;
      }
      const originalSize = file.originalSize ?? 0;
      if (originalSize > maxEntry) {
        result.notes.push(`[skipped ${rel}: ${Math.round(originalSize / 1024 / 1024)}MB exceeds the ${Math.round(maxEntry / 1024 / 1024)}MB per-entry cap]`);
        result.skippedEntries++;
        file.terminate();
        return;
      }
      if (totalOut + originalSize > maxTotal) {
        result.notes.push(`[extraction stopped: ${Math.round(maxTotal / 1024 / 1024)}MB uncompressed cap reached — ${result.entriesSeen - extracted} entries skipped]`);
        result.skippedEntries += Math.max(0, result.entriesSeen - extracted);
        stopAll = true;
        file.terminate();
        return;
      }

      const chunks: Uint8Array[] = [];
      let received = 0;
      file.ondata = (err, data, final) => {
        if (err) {
          file.terminate();
          return;
        }
        if (data?.length) {
          chunks.push(data);
          received += data.length;
        }
        if (final) {
          const abs = path.join(destDir, rel);
          try {
            mkdirSync(path.dirname(abs), { recursive: true });
            const merged = received === chunks[0]?.length && chunks.length === 1
              ? chunks[0]
              : (() => {
                  const out = new Uint8Array(received);
                  let off = 0;
                  for (const c of chunks) { out.set(c, off); off += c.length; }
                  return out;
                })();
            writeFileSync(abs, merged);
          } catch {
            result.skippedEntries++;
            return;
          }
          const e = ext(rel);
          const info: ZipEntryInfo = {
            path: rel,
            size: received,
            isText: (TEXT_EXTENSIONS.has(e) || (received <= 64 * 1024 && received > 0 && looksTextual(chunks[0]))) && received <= 2 * 1024 * 1024,
          };
          extracted++;
          totalOut += received;
          result.entries.push(info);
          if (opts.onEntryDone) {
            // fire-and-forget progress hook
            void Promise.resolve(opts.onEntryDone(info, abs)).catch(() => {});
          }
        }
      };
      try {
        file.start();
      } catch {
        file.terminate();
        result.skippedEntries++;
      }
    };

  // Feed the archive in slices — fflate's Unzip.push() recurses once per
  // local-file header, so one giant push overflows the call stack on
  // archives with thousands of entries. Sliced pushes keep the depth at a
  // couple of frames; periodic yields keep the event loop breathing.
  try {
    const SLICE = 128 * 1024;
    for (let off = 0; off < zipBuf.length; off += SLICE) {
      const end = Math.min(off + SLICE, zipBuf.length);
      unzipper.push(zipBuf.subarray(off, end), end >= zipBuf.length);
      if ((off / SLICE) % 4 === 3) await new Promise((r) => setImmediate(r));
    }
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err));
  }

  result.bytesOut = totalOut;
  if (!result.entries.length && !result.notes.length) {
    throw Object.assign(new Error('Invalid or corrupted ZIP archive'), { status: 400 });
  }
  if (result.skippedEntries > 0 && result.entries.length < maxEntries && totalOut < maxTotal && !stopAll) {
    // some entries were skipped for path/per-entry reasons — keep the note count honest
    result.notes.push(`[${result.skippedEntries} entries skipped]`);
  }
  return result;
}

function looksTextual(first?: Uint8Array): boolean {
  if (!first?.length) return true;
  const n = Math.min(first.length, 512);
  for (let i = 0; i < n; i++) if (first[i] === 0) return false;
  return true;
}

/** Read the raw stored zip from disk (legacy zips keep __source.zip; used by debug scripts). */
export async function readRawZip(fileId: string): Promise<Buffer | null> {
  try {
    return await readFile(path.join(UPLOAD_ROOT, fileId, '__source.zip'));
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------------------
 * Upload — STREAM to disk, NEVER extract at upload time.
 *
 * The big-zip fix: archives (zip / tar / tar.gz, up to 200MB) are written to
 * db/uploads/<id>/ streaming, validated via a cheap central-directory (zip)
 * or first-header (tar) probe, and left UNEXTRACTED. Only metadata (name,
 * size, entryCount) is stored — the entry tree lives on disk and is listed
 * lazily by /api/files/<id>/zip-list, and single entries are extracted on
 * demand with hard caps by /api/files/<id>/zip-entry.
 * ------------------------------------------------------------------------- */

export async function saveUploadedFile(file: File): Promise<{ attachment: AttachmentRef }> {
  const name = path.basename(file.name || 'file').slice(0, 180) || 'file';
  const mime = file.type || 'application/octet-stream';
  const kind = classify(name, mime);
  const format = kind === 'zip' ? archiveFormatForName(name, mime) : null;
  const isArchive = kind === 'zip' && format !== null;
  const maxBytes = isArchive ? MAX_ARCHIVE_UPLOAD_BYTES : MAX_UPLOAD_BYTES;

  if ((file.size ?? 0) > maxBytes) {
    throw Object.assign(new Error(
      isArchive
        ? 'Archive too large — the limit is 200MB for zip/tar.gz uploads. Tip: split it into parts or compress first.'
        : 'File too large — the limit is 100MB per file. Tip: compress large videos first (the AI can also download media by URL).',
    ), { status: 413 });
  }

  const id = newId();
  const dir = path.join(UPLOAD_ROOT, id);
  await mkdir(dir, { recursive: true });

  const zipPayload = isArchive && format === 'zip';
  const storedName = zipPayload ? '__source.zip' : name;
  const dest = path.join(dir, storedName);

  // Stream the multipart body straight to disk — no second full-size buffer.
  try {
    const nodeSource = Readable.fromWeb(file.stream() as unknown as import('stream/web').ReadableStream);
    await pipeline(nodeSource, createWriteStream(dest));
  } catch {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw Object.assign(new Error('Could not store the uploaded file'), { status: 500 });
  }

  const size = (await stat(dest)).size;
  if (size > maxBytes) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw Object.assign(new Error(
      isArchive
        ? 'Archive too large — the limit is 200MB for zip/tar.gz uploads.'
        : 'File too large — the limit is 100MB per file.',
    ), { status: 413 });
  }

  let notes: string[] = [];
  let entryCount: number | undefined;

  if (isArchive) {
    // LAZY: validate + cheap counts only. Extraction happens on demand.
    const probe = await probeArchive(dest, { format });
    if (!probe.ok) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      throw Object.assign(new Error(`Invalid or corrupted archive (${probe.error ?? 'unknown'})`), { status: 400 });
    }
    if (typeof probe.fileCount === 'number') entryCount = probe.fileCount;
    if ((probe.totalUncompressedBytes ?? 0) > MAX_ZIP_UNCOMPRESSED) {
      notes.push(`[archive holds ${Math.round((probe.totalUncompressedBytes ?? 0) / 1024 / 1024)}MB uncompressed — entries are extracted on demand]`);
    }
  }

  const storagePath = path.join('db', 'uploads', id, storedName);

  await db.storedFile.create({
    data: {
      id,
      name,
      mime,
      size,
      kind,
      storagePath,
      // never persist the entry tree — big zips would bloat every message
      entries: JSON.stringify([]),
    },
  });

  const attachment: AttachmentRef = {
    fileId: id,
    name,
    kind,
    mime,
    size,
    entries: undefined,
    entryCount,
  };
  if (notes.length) {
    (attachment as AttachmentRef & { notes?: string[] }).notes = notes;
  }
  return { attachment };
}

/* ---------------------------------------------------------------------------
 * Lazy archive access — source-path resolution, in-memory listing cache,
 * entry hydration for the agent prompt, and best-effort ownership checks.
 * ------------------------------------------------------------------------- */

/**
 * Finds the raw archive payload on disk. zip uploads live at `__source.zip`;
 * tar/tgz keep their original name; agent-created zips store under their own
 * name too — resolve by candidate order.
 */
export async function archiveSourcePath(file: StoredFileData): Promise<string | null> {
  const dir = path.join(UPLOAD_ROOT, file.id);
  const storageBase = path.basename(file.storagePath || '');
  const candidates: string[] = [];
  if (/\.zip$/i.test(file.name) || file.mime.includes('zip') || storageBase === '__source.zip') {
    candidates.push('__source.zip');
  }
  if (storageBase && !candidates.includes(storageBase)) candidates.push(storageBase);
  const nameBase = path.basename(file.name);
  if (nameBase && !candidates.includes(nameBase)) candidates.push(nameBase);
  for (const c of candidates) {
    try {
      const abs = path.join(dir, c);
      if ((await stat(abs)).isFile()) return abs;
    } catch { /* next candidate */ }
  }
  return null;
}

/** In-memory cache for lazily hydrated entry listings (uploads are immutable). */
const listingCache = new Map<string, { at: number; entries: ZipEntryInfo[] }>();
const LISTING_CACHE_TTL_MS = 10 * 60 * 1000;
const LISTING_CACHE_MAX = 400;

async function hydrateArchiveEntries(file: StoredFileData): Promise<ZipEntryInfo[]> {
  const cached = listingCache.get(file.id);
  if (cached && Date.now() - cached.at < LISTING_CACHE_TTL_MS) return cached.entries;
  try {
    const src = await archiveSourcePath(file);
    if (!src) return [];
    const listing = await listArchive(src, { maxEntries: ARCHIVE_LIST_MAX_ENTRIES });
    if (!listing.ok) return [];
    const entries: ZipEntryInfo[] = listing.entries
      .filter((e) => !e.isDir)
      .map((e) => ({
        path: e.path,
        size: e.sizeBytes,
        isText: isTextualEntryName(e.path) && e.sizeBytes <= 2 * 1024 * 1024,
      }));
    if (listingCache.size >= LISTING_CACHE_MAX) {
      const oldest = listingCache.keys().next().value;
      if (oldest) listingCache.delete(oldest);
    }
    listingCache.set(file.id, { at: Date.now(), entries });
    return entries;
  } catch {
    return [];
  }
}

export async function getStoredFile(
  fileId: string,
  opts: { hydrateEntries?: boolean } = {},
): Promise<StoredFileData | null> {
  const rec = await db.storedFile.findUnique({ where: { id: fileId } });
  if (!rec) return null;
  let entries: ZipEntryInfo[] = [];
  try {
    entries = rec.entries ? (JSON.parse(rec.entries) as ZipEntryInfo[]) : [];
  } catch {
    entries = [];
  }
  if (rec.kind === 'zip' && entries.length === 0 && opts.hydrateEntries !== false) {
    // Lazy archive: pull the listing from disk so the agent prompt + raw
    // consumers still see the entry tree without anything stored in the DB.
    entries = await hydrateArchiveEntries({
      id: rec.id, name: rec.name, mime: rec.mime, size: rec.size,
      kind: rec.kind as FileKind, storagePath: rec.storagePath, entries: [],
    });
  }
  return {
    id: rec.id,
    name: rec.name,
    mime: rec.mime,
    size: rec.size,
    kind: rec.kind as FileKind,
    storagePath: rec.storagePath,
    entries,
  };
}

/**
 * Best-effort ownership check. The StoredFile table has no user column (no
 * schema change wanted), so a file is visible to a user when their own
 * conversation messages reference it (attachments JSON or tool-call output
 * text — agent-created zips embed the id in their markdown link), or when it
 * was just uploaded (grace window for composer previews before sending).
 */
export async function storedFileVisibleToUser(fileId: string, userId: string): Promise<boolean> {
  try {
    const ref = await db.message.findFirst({
      where: {
        conversation: { userId },
        OR: [
          { attachments: { contains: fileId } },
          { toolCalls: { contains: fileId } },
        ],
      },
      select: { id: true },
    });
    if (ref) return true;
    const rec = await db.storedFile.findUnique({ where: { id: fileId }, select: { createdAt: true } });
    if (!rec) return false;
    return Date.now() - rec.createdAt.getTime() < FRESH_UPLOAD_GRACE_MS;
  } catch {
    return false;
  }
}

/** Resolve a safe absolute path inside an upload directory (optionally for a zip entry). */
export function resolveUploadPath(file: StoredFileData, entry?: string): string | null {
  const fileDir = path.join(UPLOAD_ROOT, file.id);
  if (entry) {
    if (file.kind !== 'zip') return null;
    const rel = sanitizeZipPath(entry);
    if (!rel) return null;
    const abs = path.join(fileDir, '__extracted', rel);
    const rootAbs = path.join(fileDir, '__extracted') + path.sep;
    if (!abs.startsWith(rootAbs)) return null;
    return abs;
  }
  if (file.kind === 'zip') {
    // zip uploads keep the payload at __source.zip; other archives under their name
    const storageBase = path.basename(file.storagePath || '');
    if (storageBase && storageBase !== file.name) return path.join(fileDir, storageBase);
    return path.join(fileDir, '__source.zip');
  }
  return path.join(fileDir, path.basename(file.name));
}

export interface ReadFileResult {
  ok: boolean;
  text?: string;
  meta?: string;
  truncated?: boolean;
}

/** Reads a stored upload (or zip entry) as text for LLM context / read_file tool. */
export async function readStoredText(fileId: string, entry?: string, maxChars = 40_000): Promise<ReadFileResult> {
  const file = await getStoredFile(fileId);
  if (!file) return { ok: false, meta: 'File not found' };
  const abs = resolveUploadPath(file, entry);
  if (!abs) return { ok: false, meta: 'Invalid path' };
  try {
    const buf = await readFile(abs);
    const e = ext(entry ?? file.name);
    if (file.kind === 'image' || !TEXT_EXTENSIONS.has(e)) {
      const isProbablyText = buf.subarray(0, 1024).every((b) => b !== 0);
      if (!isProbablyText) {
        return { ok: false, meta: `Binary file (${buf.byteLength} bytes, .${e}). Not readable as text.` };
      }
    }
    const text = buf.toString('utf8');
    if (text.length > maxChars) {
      return { ok: true, text: text.slice(0, maxChars), truncated: true };
    }
    return { ok: true, text };
  } catch {
    // lazy path: the entry was never extracted — read it straight from the archive
    if (entry && file.kind === 'zip') {
      const src = await archiveSourcePath(file);
      if (src) {
        const read = await readArchiveEntry(src, entry, { maxBytes: Math.max(maxChars * 4, 256 * 1024) });
        if (read.ok && read.data) {
          if (read.binary) {
            return { ok: false, meta: `Binary file (${read.size} bytes, .${ext(entry)}). Not readable as text.` };
          }
          const text = read.data.toString('utf8');
          if (text.length > maxChars) {
            return { ok: true, text: text.slice(0, maxChars), truncated: true };
          }
          return { ok: true, text, truncated: read.truncated };
        }
      }
    }
    return { ok: false, meta: 'Could not read file from disk' };
  }
}

export function toAttachmentRef(file: StoredFileData): AttachmentRef {
  return {
    fileId: file.id,
    name: file.name,
    kind: file.kind,
    mime: file.mime,
    size: file.size,
    entries: file.kind === 'zip' ? file.entries : undefined,
  };
}

/* ---------------------------------------------------------------------------
 * Archive → workspace importer (zip / tar / tar.gz)
 *
 * Extracts a previously uploaded archive straight into the user's VM
 * workspace so the builder can edit and host it. Streams one entry at a
 * time FROM DISK (no whole-archive buffer); every file goes through wsWrite
 * (the same path the agent uses), so quotas and path safety apply.
 * ------------------------------------------------------------------------- */

export interface ZipImportResult {
  ok: boolean;
  imported: number;
  skipped: number;
  bytes: number;
  targetDir: string;
  notes: string[];
  error?: string;
}

export async function importZipToWorkspace(
  userId: string,
  fileId: string,
  targetDir: string,
  wsWriteFn: (userId: string, relPath: string, content: string, opts: { binary?: boolean; mime?: string }) => Promise<{ ok: boolean; error?: string }>,
  entryPointOverride?: string,
): Promise<ZipImportResult> {
  const file = await getStoredFile(fileId, { hydrateEntries: false });
  if (!file || file.kind !== 'zip') {
    return { ok: false, imported: 0, skipped: 0, bytes: 0, targetDir, notes: [], error: 'Zip archive not found' };
  }

  const source = await archiveSourcePath(file);
  if (!source) {
    return { ok: false, imported: 0, skipped: 0, bytes: 0, targetDir, notes: [], error: 'Archive payload missing — re-upload the archive' };
  }

  const format = archiveFormatForName(file.name, file.mime) ?? 'zip';
  const base = targetDir ? `${targetDir.replace(/\/+$/, '')}/` : '';
  const staging = path.join(UPLOAD_ROOT, fileId, `__import-${Date.now()}`);

  const res: ZipImportResult = {
    ok: true, imported: 0, skipped: 0, bytes: 0,
    targetDir: base || '(workspace root)', notes: [],
  };

  try {
    const extracted = await extractArchiveToDir(source, staging, {
      format,
      maxEntries: MAX_ZIP_ENTRIES,
      maxTotalBytes: MAX_ZIP_UNCOMPRESSED,
      maxEntryBytes: 32 * 1024 * 1024, // matches VM_MAX_FILE_BYTES
      onEntryDone: async (entry) => {
        res.bytes += entry.size;
      },
    });
    res.notes.push(...extracted.notes);
    res.skipped += extracted.skippedEntries;

    // Concurrent batches — thousands of sequential Prisma writes are slow;
    // batches of 12 keep both the DB pool and the disk mirror happy.
    const BATCH = 12;
    for (let i = 0; i < extracted.entries.length; i += BATCH) {
      const batch = extracted.entries.slice(i, i + BATCH);
      await Promise.all(batch.map(async (entry) => {
        const rel = `${base}${entry.path}`;
        try {
          const data = await readFile(path.join(staging, entry.path));
          const binary = !isEntryTextual(entry, data);
          const content = binary ? data.toString('base64') : data.toString('utf8');
          const w = await wsWriteFn(userId, rel, content, {
            binary,
            mime: guessMimeForEntry(entry.path),
          });
          if (w.ok) res.imported++;
          else {
            res.skipped++;
            if (res.notes.length < 12) res.notes.push(`[skipped ${entry.path}: ${w.error ?? 'write failed'}]`);
          }
        } catch {
          res.skipped++;
        }
      }));
    }
  } catch (e) {
    res.ok = false;
    res.error = e instanceof Error ? e.message : 'Import failed';
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }

  if (res.ok && res.imported > 0) {
    const rootFile = entryPointOverride
      ? `${base}${entryPointOverride}`.replace(/\/+$/, '')
      : undefined;
    if (rootFile) res.notes.push(`[entry: ${rootFile}]`);
  }
  return res;
}

function isEntryTextual(entry: ZipEntryInfo, data: Buffer): boolean {
  const e = ext(entry.path);
  if (TEXT_EXTENSIONS.has(e)) return true;
  if (entry.size <= 64 * 1024) return data.subarray(0, 512).every((b) => b !== 0);
  return false;
}

function guessMimeForEntry(p: string): string {
  const e = ext(p);
  const mimes: Record<string, string> = {
    html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript',
    mjs: 'text/javascript', json: 'application/json', png: 'image/png', jpg: 'image/jpeg',
    jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', pdf: 'application/pdf',
    ico: 'image/x-icon', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', woff: 'font/woff',
    woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  };
  return mimes[e] ?? (TEXT_EXTENSIONS.has(e) ? 'text/plain' : 'application/octet-stream');
}
