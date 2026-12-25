import { db, DATA_ROOT } from './db';
import { unzipSync } from 'fflate';
import { mkdir, writeFile, readFile } from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import type { AttachmentRef, FileKind, ZipEntryInfo } from './types';

export const UPLOAD_ROOT = path.join(DATA_ROOT, 'uploads');

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100MB per uploaded file (big photos / videos)
const MAX_ZIP_ENTRIES = 600;
const MAX_ZIP_UNCOMPRESSED = 120 * 1024 * 1024; // 120MB total extracted
const MAX_ENTRY_BYTES = 30 * 1024 * 1024;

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
  if (mime.includes('zip') || e === 'zip') return 'zip';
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

export async function saveUploadedFile(file: File): Promise<{ attachment: AttachmentRef }> {
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.byteLength > MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error('File too large — the limit is 100MB per file. Tip: compress large videos first (the AI can also download media by URL).'), { status: 413 });
  }
  const name = path.basename(file.name || 'file').slice(0, 180) || 'file';
  const mime = file.type || 'application/octet-stream';
  const kind = classify(name, mime);
  const id = newId();

  await mkdir(path.join(UPLOAD_ROOT, id), { recursive: true });

  let entries: ZipEntryInfo[] = [];
  let notes: string[] = [];

  if (kind === 'zip') {
    let decoded: Record<string, Uint8Array>;
    try {
      decoded = unzipSync(new Uint8Array(buf), {
        filter: (f) => {
          if ((f.originalSize ?? f.size ?? 0) > MAX_ENTRY_BYTES) return false;
          return true;
        },
      });
    } catch {
      throw Object.assign(new Error('Invalid or corrupted ZIP archive'), { status: 400 });
    }
    const extractedDir = path.join(UPLOAD_ROOT, id, '__extracted');
    await mkdir(extractedDir, { recursive: true });
    let totalOut = 0;
    const names = Object.keys(decoded)
      .map((n) => sanitizeZipPath(n))
      .filter((n): n is string => Boolean(n))
      .filter((n) => !n.startsWith('__MACOSX/') && !n.split('/').pop()!.startsWith('.'));
    // de-dup + sort for a stable tree
    const seen = new Set<string>();
    for (const rel of names.sort()) {
      if (seen.has(rel)) continue;
      seen.add(rel);
      if (entries.length >= MAX_ZIP_ENTRIES) {
        notes.push(`[archive truncated at ${MAX_ZIP_ENTRIES} entries]`);
        break;
      }
      const data = decoded[rel];
      const size = data.byteLength;
      totalOut += size;
      if (totalOut > MAX_ZIP_UNCOMPRESSED) {
        notes.push(`[extraction stopped: uncompressed limit of ${MAX_ZIP_UNCOMPRESSED / 1024 / 1024}MB reached]`);
        break;
      }
      const abs = path.join(extractedDir, rel);
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, data);
      const e = ext(rel);
      entries.push({
        path: rel,
        size,
        isText: (TEXT_EXTENSIONS.has(e) || size <= 64 * 1024) && size <= 1024 * 1024,
      });
    }
  } else {
    await writeFile(path.join(UPLOAD_ROOT, id, name), buf);
  }

  const data: StoredFileData = {
    id,
    name,
    mime,
    size: buf.byteLength,
    kind,
    storagePath: path.join('db', 'uploads', id, name),
    entries,
  };

  await db.storedFile.create({
    data: {
      id,
      name,
      mime,
      size: buf.byteLength,
      kind,
      storagePath: data.storagePath,
      entries: JSON.stringify(entries),
    },
  });

  const attachment: AttachmentRef = {
    fileId: id,
    name,
    kind,
    mime,
    size: buf.byteLength,
    entries: kind === 'zip' ? entries : undefined,
  };
  if (notes.length) {
    (attachment as AttachmentRef & { notes?: string[] }).notes = notes;
  }
  return { attachment };
}

export async function getStoredFile(fileId: string): Promise<StoredFileData | null> {
  const rec = await db.storedFile.findUnique({ where: { id: fileId } });
  if (!rec) return null;
  let entries: ZipEntryInfo[] = [];
  try {
    entries = rec.entries ? (JSON.parse(rec.entries) as ZipEntryInfo[]) : [];
  } catch {
    entries = [];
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
    const stat = await readFile(abs).then((b) => ({ buf: b }));
    const buf = stat.buf;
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
