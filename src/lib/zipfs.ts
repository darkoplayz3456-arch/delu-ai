/**
 * Lazy archive filesystem helpers (ZIP / TAR / TAR.GZ).
 *
 * The big-zip fix: nothing here extracts an archive up front. Listings come
 * straight from the ZIP central directory (yauzl reads ONLY the directory —
 * no decompression) or from a streaming tar header walk (no full gunzip into
 * memory), and single entries are extracted on demand with hard byte caps.
 *
 * This module is intentionally standalone — imports only fs/path/zlib/stream
 * + yauzl (pure JS, no native binaries, works in Node serverless) — so probe
 * scripts can exercise it directly:
 *   bun --preload scripts/bun-preload.ts scripts/zip-verify.ts
 */

import { createReadStream, createWriteStream } from 'fs';
import { stat } from 'fs/promises';
import { PassThrough, Readable } from 'stream';
import zlib from 'zlib';
import path from 'path';
import yauzl from 'yauzl';
import type { ZipEntryInfo } from './types';

/* ---------------------------------------------------------------------------
 * Caps
 * ------------------------------------------------------------------------- */

/** Entries returned per listing page (the full totals are still counted). */
export const ARCHIVE_LIST_MAX_ENTRIES = 2_000;
/** Per-entry cap for TEXT previews (zip-entry endpoint). */
export const ARCHIVE_TEXT_PREVIEW_BYTES = 1024 * 1024; // 1MB
/** Guard rail for streaming one binary entry out of a zip. */
export const ARCHIVE_ENTRY_STREAM_MAX_BYTES = 256 * 1024 * 1024;
/** Tar entries are buffered (streaming tar writer is overkill) — cap them. */
export const ARCHIVE_TAR_ENTRY_MAX_BYTES = 128 * 1024 * 1024;

export type ArchiveFormat = 'zip' | 'tar' | 'targz';

/** Which names classify as a stored archive (mirror of files.ts classify). */
export function archiveFormatForName(name: string, mime?: string): ArchiveFormat | null {
  const n = (name || '').toLowerCase();
  if (n.endsWith('.zip') || (mime ?? '').includes('zip')) return 'zip';
  if (n.endsWith('.tgz') || n.endsWith('.tar.gz')) return 'targz';
  if (n.endsWith('.tar')) return 'tar';
  return null;
}

export interface ArchiveListEntry {
  path: string;
  sizeBytes: number;
  compressedSize: number;
  isDir: boolean;
  /** 1 for files, 0 for directories — keeps the listing self-describing. */
  fileCount: number;
}

export interface ArchiveListResult {
  ok: boolean;
  error?: string;
  format: ArchiveFormat;
  entries: ArchiveListEntry[];
  /** All entries seen in the directory (files + dirs). */
  totalEntries: number;
  /** Files only (directories excluded). */
  fileCount: number;
  dirCount: number;
  /** Uncompressed payload size (files only). */
  totalUncompressedBytes: number;
  totalCompressedBytes: number;
  /** true when the returned `entries` page was capped at maxEntries. */
  truncated: boolean;
  archiveBytes: number;
}

/* ---------------------------------------------------------------------------
 * Entry-name text/binary + mime heuristics (kept in sync with files.ts)
 * ------------------------------------------------------------------------- */

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'rst', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'ini',
  'cfg', 'conf', 'env', 'log', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'pyi', 'rb', 'go',
  'rs', 'java', 'kt', 'kts', 'swift', 'c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'php', 'sh', 'bash',
  'zsh', 'fish', 'sql', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'xml', 'svg', 'vue',
  'svelte', 'gradle', 'properties', 'dockerfile', 'makefile', 'gitignore', 'prisma', 'r', 'm',
  'pl', 'lua', 'bat', 'ps1', 'helm', 'tf', 'proto', 'graphql', 'ipynb', 'license', 'readme',
]);

const ENTRY_MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json',
  js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', ts: 'text/typescript',
  tsx: 'text/typescript', jsx: 'text/javascript', py: 'text/x-python', rb: 'text/x-ruby',
  go: 'text/x-go', rs: 'text/x-rust', java: 'text/x-java', c: 'text/x-c', cpp: 'text/x-c++',
  html: 'text/html', htm: 'text/html', css: 'text/css', xml: 'application/xml',
  yml: 'text/yaml', yaml: 'text/yaml', toml: 'text/plain', sh: 'text/x-sh',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/x-m4v',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar',
};

export function entryExt(name: string): string {
  const base = name.split('/').pop() ?? name;
  const parts = base.split('.');
  return parts.length > 1 ? parts.pop()!.toLowerCase() : base.toLowerCase();
}

export function isTextualEntryName(name: string): boolean {
  return TEXT_EXTENSIONS.has(entryExt(name));
}

export function guessArchiveEntryMime(name: string): string {
  return ENTRY_MIME_BY_EXT[entryExt(name)] ?? 'application/octet-stream';
}

/**
 * Path-safety for archive entries: normalizes separators, rejects absolute
 * paths, '..' traversal, NULs and directory placeholders. Returns a clean
 * relative path or null when the entry must not be touched.
 */
export function sanitizeArchiveEntryPath(p: string): string | null {
  if (!p || p.length > 1024) return null;
  const normalized = p.replace(/\\/g, '/').replace(/\0/g, '');
  if (!normalized || normalized.endsWith('/')) return null;
  const segments = normalized.split('/').filter((s) => s && s !== '.');
  if (!segments.length) return null;
  if (segments.some((s) => s === '..')) return null;
  return segments.join('/');
}

/* ---------------------------------------------------------------------------
 * ZIP — central-directory listing + lazy single-entry reads (yauzl)
 * ------------------------------------------------------------------------- */

interface ZipOpenOptions {
  lazyEntries?: boolean;
  autoClose?: boolean;
}

function yauzlOpen(zipPath: string, opts: ZipOpenOptions = {}): Promise<yauzl.ZipFile> {
  return yauzl.openPromise(zipPath, { lazyEntries: true, autoClose: false, ...opts });
}

function yauzlReadStream(zf: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return zf.openReadStreamPromise(entry);
}

/**
 * yauzl 3.x dropped Entry.isDirectory() — replicate it: trailing slash or
 * the MS-DOS directory attribute bit (when the creator was DOS/Windows).
 */
function zipEntryIsDir(entry: yauzl.Entry): boolean {
  if (entry.fileName.endsWith('/') || entry.fileName.endsWith('\\')) return true;
  if ((entry.versionMadeBy >>> 8) === 0 && (entry.externalFileAttributes & 0x10) !== 0) return true;
  return false;
}

/**
 * Iterates every central-directory entry. `visit` may be async — the next
 * entry is only read AFTER it settles, which keeps one-entry-at-a-time
 * extraction serialized (bounded memory + honest caps).
 * Return true (or a promise resolving to true) to stop the walk.
 */
function iterateZipEntries(
  zf: yauzl.ZipFile,
  visit: (entry: yauzl.Entry) => boolean | void | Promise<boolean | void>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      zf.removeListener('entry', onEntry);
      zf.removeListener('end', onEnd);
      zf.removeListener('error', onError);
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    };
    const onEntry = (entry: yauzl.Entry) => {
      void (async () => {
        let stop = false;
        try {
          stop = (await visit(entry)) === true;
        } catch (e) {
          finish(e instanceof Error ? e : new Error(String(e)));
          return;
        }
        if (stop) {
          finish();
          return;
        }
        zf.readEntry();
      })();
    };
    const onEnd = () => finish();
    const onError = (err: Error) => finish(err);
    zf.on('entry', onEntry);
    zf.on('end', onEnd);
    zf.on('error', onError);
    zf.readEntry();
  });
}

function zipEntryMatches(entry: yauzl.Entry, wanted: string): boolean {
  const name = entry.fileName.replace(/\\/g, '/');
  const clean = name.startsWith('/') ? name.slice(1) : name;
  return clean === wanted || (clean.startsWith('./') && clean.slice(2) === wanted);
}

/** Reads ONLY the central directory — no entry decompression. */
async function listZipCentralDirectory(
  zipPath: string,
  maxEntries: number,
): Promise<Omit<ArchiveListResult, 'ok' | 'archiveBytes'>> {
  const zf = await yauzlOpen(zipPath);
  try {
    const entries: ArchiveListEntry[] = [];
    let totalEntries = 0;
    let fileCount = 0;
    let dirCount = 0;
    let totalUncompressedBytes = 0;
    let totalCompressedBytes = 0;

    await iterateZipEntries(zf, (e) => {
      totalEntries++;
      const isDir = zipEntryIsDir(e);
      if (isDir) dirCount++;
      else {
        fileCount++;
        totalUncompressedBytes += e.uncompressedSize;
        totalCompressedBytes += e.compressedSize;
      }
      if (entries.length < maxEntries) {
        entries.push({
          path: e.fileName.replace(/\\/g, '/'),
          sizeBytes: e.uncompressedSize,
          compressedSize: e.compressedSize,
          isDir,
          fileCount: isDir ? 0 : 1,
        });
      }
    });

    entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    return {
      format: 'zip',
      entries,
      totalEntries,
      fileCount,
      dirCount,
      totalUncompressedBytes,
      totalCompressedBytes,
      truncated: entries.length < totalEntries,
    };
  } finally {
    try { zf.close(); } catch { /* already closed */ }
  }
}

export interface ArchiveEntryRead {
  ok: boolean;
  error?: string;
  data?: Buffer;
  /** Full uncompressed size of the entry. */
  size: number;
  /** true when `data` was capped at maxBytes. */
  truncated: boolean;
  binary: boolean;
}

async function findZipEntry(zf: yauzl.ZipFile, wanted: string): Promise<yauzl.Entry | null> {
  let found: yauzl.Entry | null = null;
  await iterateZipEntries(zf, (e) => {
    if (zipEntryMatches(e, wanted)) {
      found = e;
      return true;
    }
  });
  return found;
}

/** Extracts ONE zip entry into memory (capped) — for text previews. */
async function readZipEntry(
  zipPath: string,
  entryPath: string,
  maxBytes: number,
): Promise<ArchiveEntryRead> {
  const zf = await yauzlOpen(zipPath);
  try {
    const entry = await findZipEntry(zf, entryPath);
    if (!entry) return { ok: false, error: 'Entry not found in archive', size: 0, truncated: false, binary: false };
    if (zipEntryIsDir(entry)) return { ok: false, error: 'Entry is a directory', size: 0, truncated: false, binary: false };
    if (entry.uncompressedSize > ARCHIVE_ENTRY_STREAM_MAX_BYTES) {
      return {
        ok: false,
        error: `Entry too large (${Math.round(entry.uncompressedSize / 1024 / 1024)}MB)`,
        size: entry.uncompressedSize,
        truncated: true,
        binary: true,
      };
    }
    const rs = await yauzlReadStream(zf, entry);
    const chunks: Buffer[] = [];
    let received = 0;
    let over = false;
    await new Promise<void>((resolve) => {
      rs.on('data', (c: Buffer) => {
        received += c.length;
        if (received > maxBytes) {
          over = true;
          if (received - c.length < maxBytes) chunks.push(c.subarray(0, maxBytes - (received - c.length)));
          rs.destroy();
          resolve();
          return;
        }
        chunks.push(Buffer.from(c));
      });
      rs.on('end', () => resolve());
      rs.on('error', () => resolve());
      rs.on('close', () => resolve());
    });
    // one extra byte is fetched so truncation is detectable
    const data = over ? Buffer.concat(chunks).subarray(0, maxBytes) : Buffer.concat(chunks);
    const first = data.subarray(0, 1024);
    const binary = !isTextualEntryName(entryPath) && first.length > 0 && first.some((b) => b === 0);
    return {
      ok: true,
      data,
      size: over ? entry.uncompressedSize : received,
      truncated: over,
      binary,
    };
  } finally {
    try { zf.close(); } catch { /* already closed */ }
  }
}

/** Opens ONE zip entry as a lazy decompression stream (no full buffering). */
async function openZipEntryStream(
  zipPath: string,
  entryPath: string,
): Promise<{ ok: boolean; error?: string; stream?: Readable; size?: number }> {
  const zf = await yauzlOpen(zipPath);
  let opened = false;
  try {
    const entry = await findZipEntry(zf, entryPath);
    if (!entry) return { ok: false, error: 'Entry not found in archive' };
    if (zipEntryIsDir(entry)) return { ok: false, error: 'Entry is a directory' };
    if (entry.uncompressedSize > ARCHIVE_ENTRY_STREAM_MAX_BYTES) {
      return { ok: false, error: `Entry too large (${Math.round(entry.uncompressedSize / 1024 / 1024)}MB)` };
    }
    const rs = await yauzlReadStream(zf, entry);
    opened = true;
    const pt = new PassThrough();
    rs.on('error', (e) => pt.destroy(e instanceof Error ? e : new Error('zip entry stream failed')));
    const closeZf = () => {
      try { zf.close(); } catch { /* already closed */ }
    };
    rs.on('end', closeZf);
    rs.on('close', closeZf);
    rs.pipe(pt);
    return { ok: true, stream: pt, size: entry.uncompressedSize };
  } catch (e) {
    try { zf.close(); } catch { /* already closed */ }
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Could not open zip entry',
    };
  } finally {
    if (!opened) {
      try { zf.close(); } catch { /* already closed */ }
    }
  }
}

/* ---------------------------------------------------------------------------
 * TAR / TAR.GZ — streaming header walk (no full-buffer gunzip)
 * ------------------------------------------------------------------------- */

export interface TarEntryHeader {
  path: string;
  size: number;
  typeflag: string;
  isDir: boolean;
}

interface TarVisit {
  /** Bytes of this entry's data to capture (0/null = skip). */
  capture?: number;
  /** Abort the whole walk after processing this entry. */
  stop?: boolean;
}

function parsePaxRecords(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let off = 0;
  while (off < buf.length) {
    const sp = buf.indexOf(0x20, off);
    if (sp < 0) break;
    const len = Number(buf.subarray(off, sp).toString('ascii'));
    if (!Number.isFinite(len) || len <= 0 || off + len > buf.length) break;
    const rec = buf.subarray(sp + 1, off + len).toString('utf8');
    const eq = rec.indexOf('=');
    if (eq > 0) out.set(rec.slice(0, eq), rec.slice(eq + 1).replace(/\n$/, ''));
    off += len;
  }
  return out;
}

/**
 * TAR checksum field (offset 148..156) validation — guards against parsing
 * random binary as tar when someone uploads a plain .gz or a corrupted file.
 */
function tarChecksumOk(header: Buffer): boolean {
  const chk = header.subarray(148, 156).toString('ascii').replace(/\0/g, '').trim();
  const stored = parseInt(chk, 8) || 0;
  if (!stored) return false;
  let unsigned = 0;
  let signed = 0;
  for (let i = 0; i < 512; i++) {
    const b = i >= 148 && i < 156 ? 0x20 : header[i];
    unsigned += b;
    signed += b > 127 ? b - 256 : b;
  }
  return stored === unsigned || stored === signed;
}

async function walkTar(
  src: Readable,
  opts: { visit?: (h: TarEntryHeader) => TarVisit | void; onData?: (h: TarEntryHeader, data: Buffer | null, truncated: boolean) => Promise<void> | void },
): Promise<void> {
  let buf = Buffer.alloc(0);
  let done = false;
  const iterator = src[Symbol.asyncIterator]();
  const pull = async (): Promise<boolean> => {
    if (done) return false;
    const r = await iterator.next();
    if (r.done) {
      done = true;
      return false;
    }
    const chunk = Buffer.from(r.value as Uint8Array);
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    return true;
  };
  const ensure = async (n: number): Promise<boolean> => {
    while (buf.length < n) {
      if (!(await pull())) return false;
    }
    return true;
  };
  const consume = (n: number): Buffer => {
    const out = buf.subarray(0, n);
    buf = buf.subarray(n);
    return out;
  };
  const skipBytes = async (n: number): Promise<void> => {
    let rem = n;
    while (rem > 0) {
      if (!buf.length && !(await pull())) return;
      const k = Math.min(buf.length, rem);
      buf = buf.subarray(k);
      rem -= k;
    }
  };
  const readWithCap = async (n: number, cap: number): Promise<{ data: Buffer; truncated: boolean }> => {
    let rem = n;
    let out = Buffer.alloc(0);
    while (rem > 0) {
      if (!buf.length && !(await pull())) return { data: out, truncated: true };
      const k = Math.min(buf.length, rem);
      const slice = buf.subarray(0, k);
      buf = buf.subarray(k);
      rem -= k;
      const room = cap - out.length;
      if (room > 0) out = Buffer.concat([out, slice.subarray(0, Math.min(room, slice.length))]);
    }
    return { data: out, truncated: out.length < n };
  };

  let longName: string | null = null;
  let paxPath: string | null = null;

  for (;;) {
    if (!(await ensure(512))) break;
    const header = consume(512);
    if (header.every((b) => b === 0)) break; // end-of-archive marker
    if (!tarChecksumOk(header)) break; // corrupt / not a tar stream — stop parsing

    const nameField = header.subarray(0, 100).toString('utf8').replace(/\0+$/, '');
    const sizeField = header.subarray(124, 136).toString('ascii').replace(/[\0 ]+$/, '');
    const size = parseInt(sizeField, 8) || 0;
    const typeflag = String.fromCharCode(header[156] || 0x30);
    const prefixField = header.subarray(345, 500).toString('utf8').replace(/\0+$/, '');
    const padded = Math.ceil(size / 512) * 512;

    if (typeflag === 'x' || typeflag === 'g') {
      const { data, truncated } = await readWithCap(size, 1 << 20);
      if (!truncated && typeflag === 'x') {
        const p = parsePaxRecords(data).get('path');
        if (p) paxPath = p;
      }
      if (padded > size) await skipBytes(padded - size);
      continue;
    }
    if (typeflag === 'L') {
      const { data } = await readWithCap(size, 1 << 16);
      longName = data.toString('utf8').replace(/\0+$/, '').trim();
      if (padded > size) await skipBytes(padded - size);
      continue;
    }
    if (typeflag === 'K' || typeflag === '1' || typeflag === '2' || typeflag === '3' || typeflag === '4' || typeflag === '6') {
      // linkname / symlink / devices — payload irrelevant, skip
      if (padded > size) await skipBytes(padded - size);
      continue;
    }

    const isDir = typeflag === '5' || nameField.endsWith('/');
    const resolved = (longName ?? paxPath ?? (prefixField ? `${prefixField}/${nameField}` : nameField)).replace(/\/+$/, '');
    longName = null;
    paxPath = null;
    const h: TarEntryHeader = { path: resolved || nameField, size, typeflag, isDir };

    const visit = opts.visit?.(h);
    if (visit?.stop) {
      src.destroy();
      return;
    }
    if (typeflag === '5' || !visit?.capture) {
      await skipBytes(padded);
      if (opts.onData) await opts.onData(h, null, false);
    } else {
      const { data } = await readWithCap(size, visit.capture);
      if (padded > size) await skipBytes(padded - size);
      if (opts.onData) await opts.onData(h, data, data.length < size);
    }
  }
}

function tarStream(archivePath: string, format: ArchiveFormat): Readable {
  const rs = createReadStream(archivePath);
  if (format === 'targz') {
    const gz = zlib.createGunzip();
    rs.on('error', (e) => gz.destroy(e instanceof Error ? e : new Error('read failed')));
    return rs.pipe(gz);
  }
  return rs;
}

async function listTarHeaders(
  archivePath: string,
  format: ArchiveFormat,
  maxEntries: number,
): Promise<Omit<ArchiveListResult, 'ok' | 'archiveBytes'>> {
  const entries: ArchiveListEntry[] = [];
  let totalEntries = 0;
  let fileCount = 0;
  let dirCount = 0;
  let totalUncompressedBytes = 0;
  let truncated = false;

  await walkTar(tarStream(archivePath, format), {
    visit: (h) => {
      totalEntries++;
      if (h.isDir) dirCount++;
      else {
        fileCount++;
        totalUncompressedBytes += h.size;
      }
      if (entries.length < maxEntries) {
        entries.push({
          path: h.path,
          sizeBytes: h.isDir ? 0 : h.size,
          compressedSize: 0, // tar has no per-entry compression
          isDir: h.isDir,
          fileCount: h.isDir ? 0 : 1,
        });
      }
    },
  });

  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  truncated = truncated || entries.length < totalEntries;

  return {
    format,
    entries,
    totalEntries,
    fileCount,
    dirCount,
    totalUncompressedBytes,
    totalCompressedBytes: 0,
    truncated,
  };
}

async function readTarEntry(
  archivePath: string,
  entryPath: string,
  maxBytes: number,
  format: ArchiveFormat,
): Promise<ArchiveEntryRead> {
  let result: ArchiveEntryRead | null = null;
  await walkTar(tarStream(archivePath, format), {
    visit: (h) => {
      if (result || h.isDir || h.path !== entryPath) return;
      return { capture: maxBytes + 1 };
    },
    onData: (h, data) => {
      if (!data || result) return;
      const first = data.subarray(0, 1024);
      const binary = !isTextualEntryName(h.path) && first.length > 0 && first.some((b) => b === 0);
      result = { ok: true, data, size: h.size, truncated: h.size > maxBytes, binary };
    },
  });
  if (!result) {
    return { ok: false, error: 'Entry not found in archive', size: 0, truncated: false, binary: false };
  }
  return result;
}

/* ---------------------------------------------------------------------------
 * Public API
 * ------------------------------------------------------------------------- */

/** Full lazy listing: central directory (zip) or header walk (tar). */
export async function listArchive(
  archivePath: string,
  opts: { maxEntries?: number; format?: ArchiveFormat } = {},
): Promise<ArchiveListResult> {
  const format = opts.format ?? archiveFormatForName(archivePath) ?? 'zip';
  const maxEntries = Math.max(0, opts.maxEntries ?? ARCHIVE_LIST_MAX_ENTRIES);
  let archiveBytes = 0;
  try {
    archiveBytes = (await stat(archivePath)).size;
  } catch {
    return {
      ok: false, error: 'Archive payload missing on disk', format, entries: [],
      totalEntries: 0, fileCount: 0, dirCount: 0, totalUncompressedBytes: 0,
      totalCompressedBytes: 0, truncated: false, archiveBytes: 0,
    };
  }
  try {
    const partial =
      format === 'zip'
        ? await listZipCentralDirectory(archivePath, maxEntries)
        : await listTarHeaders(archivePath, format, maxEntries);
    if (format === 'zip' && partial.totalEntries === 0) {
      return { ...partial, ok: false, error: 'Invalid or corrupted ZIP archive', archiveBytes };
    }
    return { ...partial, ok: true, archiveBytes };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Invalid or corrupted archive',
      format, entries: [], totalEntries: 0, fileCount: 0, dirCount: 0,
      totalUncompressedBytes: 0, totalCompressedBytes: 0, truncated: false, archiveBytes,
    };
  }
}

/** Cheap metadata-only validation + counts (used on upload — no extraction). */
export async function archiveMeta(archivePath: string, format?: ArchiveFormat): Promise<{
  ok: boolean; error?: string; format: ArchiveFormat; fileCount: number; totalUncompressedBytes: number;
}> {
  const listing = await listArchive(archivePath, { maxEntries: 0, format });
  return {
    ok: listing.ok,
    error: listing.error,
    format: listing.format,
    fileCount: listing.fileCount,
    totalUncompressedBytes: listing.totalUncompressedBytes,
  };
}

/**
 * Upload-time validation. ZIP: full central-directory read (cheap, exact
 * counts). TAR/TGZ: gunzip + first-header checksum probe — no full-stream
 * walk on a 200MB upload; exact counts come later from the zip-list endpoint.
 */
export async function probeArchive(
  archivePath: string,
  opts: { format?: ArchiveFormat } = {},
): Promise<{ ok: boolean; error?: string; format: ArchiveFormat; fileCount?: number; totalUncompressedBytes?: number }> {
  const format = opts.format ?? archiveFormatForName(archivePath) ?? 'zip';
  try {
    if (!(await stat(archivePath)).isFile()) {
      return { ok: false, error: 'Archive payload missing on disk', format };
    }
  } catch {
    return { ok: false, error: 'Archive payload missing on disk', format };
  }
  if (format === 'zip') {
    const meta = await archiveMeta(archivePath, format);
    return { ok: meta.ok, error: meta.error, format, fileCount: meta.fileCount, totalUncompressedBytes: meta.totalUncompressedBytes };
  }
  try {
    let seen = 0;
    await walkTar(tarStream(archivePath, format), {
      visit: () => {
        seen++;
        return { stop: true };
      },
    });
    if (!seen) return { ok: false, error: 'Invalid or corrupted tar archive', format };
    return { ok: true, format };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Invalid or corrupted tar archive', format };
  }
}

/** Reads ONE entry into memory with a hard cap (text previews / read_file). */
export async function readArchiveEntry(
  archivePath: string,
  entryPath: string,
  opts: { maxBytes?: number; format?: ArchiveFormat } = {},
): Promise<ArchiveEntryRead> {
  const wanted = sanitizeArchiveEntryPath(entryPath);
  if (!wanted) return { ok: false, error: 'Invalid entry path', size: 0, truncated: false, binary: false };
  const format = opts.format ?? archiveFormatForName(archivePath) ?? 'zip';
  const maxBytes = Math.max(1, opts.maxBytes ?? ARCHIVE_TEXT_PREVIEW_BYTES);
  try {
    return format === 'zip'
      ? await readZipEntry(archivePath, wanted, maxBytes)
      : await readTarEntry(archivePath, wanted, maxBytes, format);
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Could not read archive entry',
      size: 0, truncated: false, binary: false,
    };
  }
}

/**
 * Opens ONE entry as a lazy stream — binary downloads never buffer the whole
 * entry for zips. Tar entries are buffered under ARCHIVE_TAR_ENTRY_MAX_BYTES.
 */
export async function openArchiveEntryStream(
  archivePath: string,
  entryPath: string,
  opts: { format?: ArchiveFormat } = {},
): Promise<{ ok: boolean; error?: string; stream?: Readable; size?: number }> {
  const wanted = sanitizeArchiveEntryPath(entryPath);
  if (!wanted) return { ok: false, error: 'Invalid entry path' };
  const format = opts.format ?? archiveFormatForName(archivePath) ?? 'zip';
  try {
    if (format === 'zip') return await openZipEntryStream(archivePath, wanted);
    const read = await readTarEntry(archivePath, wanted, ARCHIVE_TAR_ENTRY_MAX_BYTES, format);
    if (!read.ok) return { ok: false, error: read.error };
    return { ok: true, stream: Readable.from([read.data!]), size: read.size };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not open archive entry' };
  }
}

export interface ExtractToDirResult {
  entries: ZipEntryInfo[];
  notes: string[];
  bytesOut: number;
  entriesSeen: number;
  skippedEntries: number;
}

/**
 * Streams an archive to a destination directory, one entry at a time — peak
 * memory stays at one-entry-worth regardless of archive size. Same cap
 * semantics as the old in-memory path in files.ts.
 */
export async function extractArchiveToDir(
  archivePath: string,
  destDir: string,
  opts: {
    format?: ArchiveFormat;
    maxEntries?: number;
    maxTotalBytes?: number;
    maxEntryBytes?: number;
    onEntryDone?: (entry: ZipEntryInfo, absPath: string) => Promise<void> | void;
  } = {},
): Promise<ExtractToDirResult> {
  const { mkdir, writeFile, rm } = await import('fs/promises');
  const format = opts.format ?? archiveFormatForName(archivePath) ?? 'zip';
  const maxEntries = opts.maxEntries ?? 6_000;
  const maxTotal = opts.maxTotalBytes ?? 1024 * 1024 * 1024;
  const maxEntry = opts.maxEntryBytes ?? 128 * 1024 * 1024;

  const result: ExtractToDirResult = { entries: [], notes: [], bytesOut: 0, entriesSeen: 0, skippedEntries: 0 };
  let totalOut = 0;
  let extracted = 0;
  let stopAll = false;

  const skipNote = (rel: string, why: string) => {
    if (result.notes.length < 12) result.notes.push(`[skipped ${rel}: ${why}]`);
    result.skippedEntries++;
  };

  const accept = (rel: string, size: number): boolean => {
    if (extracted >= maxEntries) return false;
    if (size > maxEntry) {
      skipNote(rel, `${Math.round(size / 1024 / 1024)}MB exceeds the ${Math.round(maxEntry / 1024 / 1024)}MB per-entry cap`);
      return false;
    }
    if (totalOut + size > maxTotal) {
      if (result.notes.length < 12) {
        result.notes.push(`[extraction stopped: ${Math.round(maxTotal / 1024 / 1024)}MB uncompressed cap reached]`);
      }
      stopAll = true;
      return false;
    }
    return true;
  };

  const finishEntry = async (rel: string, abs: string, size: number) => {
    extracted++;
    totalOut += size;
    result.entries.push({ path: rel, size, isText: isTextualEntryName(rel) && size <= 2 * 1024 * 1024 });
    if (opts.onEntryDone) {
      void Promise.resolve(opts.onEntryDone(result.entries[result.entries.length - 1], abs)).catch(() => {});
    }
  };

  if (format === 'zip') {
    const zf = await yauzlOpen(archivePath);
    try {
      await iterateZipEntries(zf, async (e) => {
        result.entriesSeen++;
        const isDir = zipEntryIsDir(e);
        const rel = sanitizeArchiveEntryPath(e.fileName);
        if (isDir || !rel) return;
        const base = rel.split('/').pop() ?? '';
        if (rel.startsWith('__MACOSX/') || base.startsWith('.') || rel === '__source.zip') return;
        if (!accept(rel, e.uncompressedSize)) {
          result.skippedEntries++;
          return stopAll; // stop walking once the total cap hits
        }
        const abs = path.join(destDir, rel);
        try {
          await mkdir(path.dirname(abs), { recursive: true });
          const rs = await yauzlReadStream(zf, e);
          let written = 0;
          let aborted = false;
          const out = createWriteStream(abs);
          await new Promise<void>((resolve) => {
            rs.on('data', (c: Buffer) => {
              written += c.length;
              if (written > maxEntry) {
                aborted = true;
                rs.destroy();
                out.destroy();
                resolve();
                return;
              }
              out.write(c);
            });
            rs.on('end', () => { out.end(); resolve(); });
            rs.on('error', () => { out.destroy(); resolve(); });
            out.on('error', () => resolve());
          });
          if (aborted) {
            await rm(abs, { force: true });
            skipNote(rel, 'write aborted');
            return;
          }
          await finishEntry(rel, abs, written);
        } catch {
          result.skippedEntries++;
        }
        return stopAll;
      });
    } finally {
      try { zf.close(); } catch { /* already closed */ }
    }
  } else {
    const staged: { rel: string; abs: string; data: Buffer }[] = [];
    await walkTar(tarStream(archivePath, format), {
      visit: (h) => {
        result.entriesSeen++;
        if (h.isDir) return;
        const rel = sanitizeArchiveEntryPath(h.path);
        if (!rel) return;
        const base = rel.split('/').pop() ?? '';
        if (rel.startsWith('__MACOSX/') || base.startsWith('.') || rel === '__source.zip') return;
        if (stopAll || extracted >= maxEntries || !accept(rel, h.size)) {
          if (!stopAll && extracted >= maxEntries) result.skippedEntries++;
          return stopAll ? { stop: true } : undefined;
        }
        return { capture: h.size };
      },
      onData: async (h, data) => {
        if (!data) return;
        const rel = sanitizeArchiveEntryPath(h.path);
        if (!rel) return;
        const abs = path.join(destDir, rel);
        try {
          await mkdir(path.dirname(abs), { recursive: true });
          await writeFile(abs, data);
          staged.push({ rel, abs, data });
          await finishEntry(rel, abs, data.length);
        } catch {
          result.skippedEntries++;
        }
      },
    });
    staged.length = 0; // release buffers
  }

  result.bytesOut = totalOut;
  if (!result.entries.length && !result.notes.length && format === 'zip') {
    throw Object.assign(new Error('Invalid or corrupted ZIP archive'), { status: 400 });
  }
  return result;
}
