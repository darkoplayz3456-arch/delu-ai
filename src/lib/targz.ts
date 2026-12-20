import { gunzipSync } from 'node:zlib';

/**
 * Minimal pure-JS .tar.gz extractor — runs everywhere (incl. Vercel
 * serverless, no shell-outs). Handles ustar + pax ('x'/'g') headers and GNU
 * longname ('L') entries: enough for npm package tarballs, GitHub codeload
 * archives and release tarballs.
 */

export interface TarEntry {
  path: string;
  isDir: boolean;
  content: Buffer | null;
  size: number;
}

const PAX_PATH_KEYS = new Set(['path']);

function parsePaxHeaders(buf: Buffer, start: number, size: number): Map<string, string> {
  const out = new Map<string, string>();
  let off = start;
  const end = start + size;
  while (off < end) {
    const sp = buf.indexOf(' ', off);
    if (sp < 0) break;
    const len = Number(buf.slice(off, sp).toString('ascii'));
    if (!Number.isFinite(len) || len <= 0) break;
    const rec = buf.slice(sp + 1, off + len).toString('utf8');
    const eq = rec.indexOf('=');
    if (eq > 0) out.set(rec.slice(0, eq), rec.slice(eq + 1).replace(/\n$/, ''));
    off += len;
  }
  return out;
}

export function tarExtract(buf: Buffer): TarEntry[] {
  const entries: TarEntry[] = [];
  let longName: string | null = null;
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    let name = header.subarray(0, 100).toString('utf8').replace(/\0+$/, '');
    const sizeField = header.subarray(124, 136).toString('ascii').replace(/[\0 ]+$/, '');
    const size = parseInt(sizeField, 8) || 0;
    const typeflag = String.fromCharCode(header[156] || 0x30);
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0+$/, '');
    const dataStart = off + 512;
    const dataEnd = dataStart + size;

    if (typeflag === 'x' || typeflag === 'g') {
      const pax = parsePaxHeaders(buf, dataStart, size);
      const p = pax.get('path');
      if (p && typeflag === 'x') longName = p;
    } else if (typeflag === 'L') {
      longName = buf.subarray(dataStart, dataEnd).toString('utf8').replace(/\0+$/, '').trim();
    } else if (typeflag === '5') {
      const dirPath = (longName ?? (prefix ? `${prefix}/${name}` : name)).replace(/\/+$/, '');
      entries.push({ path: dirPath, isDir: true, content: null, size: 0 });
      longName = null;
    } else if (typeflag === '0' || typeflag === '\0' || typeflag === '') {
      const filePath = longName ?? (prefix ? `${prefix}/${name}` : name);
      const isDir = filePath.endsWith('/') || name.endsWith('/');
      entries.push({
        path: filePath.replace(/\/+$/, ''),
        isDir,
        content: isDir ? null : Buffer.from(buf.subarray(dataStart, dataEnd)),
        size,
      });
      longName = null;
    }
    // other types (symlinks '2', char/block devices, 'D' dirs) are skipped
    off = dataStart + Math.ceil(size / 512) * 512;
  }
  return entries;
}

export function tarGzExtract(gz: Buffer): TarEntry[] {
  return tarExtract(gunzipSync(gz));
}

/** Strip a common top-level folder ("package/", "repo-main/") from paths. */
export function stripCommonRoot(entries: TarEntry[]): TarEntry[] {
  if (!entries.length) return entries;
  let root: string | null = null;
  for (const e of entries) {
    const top = e.path.split('/')[0];
    if (root === null) root = top;
    else if (root !== top) return entries; // no single root
  }
  if (!root) return entries;
  return entries
    .filter((e) => e.path !== root)
    .map((e) => ({ ...e, path: e.path.slice(root!.length + 1) }));
}
