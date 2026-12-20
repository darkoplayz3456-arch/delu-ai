import { db } from './db';

/**
 * Per-user virtual file system backed by Postgres — the Android Agent VM's
 * durable disk. Works identically on every deployment (local sandbox AND
 * serverless). Paths are POSIX-style and relative to the user's workspace
 * root: "src/app.js", "images/hero.png". The root itself is "".
 */

export const VM_QUOTA_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB per user VM
export const VM_MAX_FILE_BYTES = 32 * 1024 * 1024; // 32 MB per file

export interface VmFileMeta {
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  binary: boolean;
  mime: string;
  updatedAt: string;
}

/** Normalize any user/agent-supplied path into a clean relative VFS path. */
export function normalizeVmPath(input: string, cwd = ''): string {
  let p = (input ?? '').trim();
  if (p.startsWith('~')) p = p.slice(1);
  if (!p.startsWith('/') && cwd) p = `${cwd}/${p}`;
  p = p.replace(/^\/+/, '');
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

export function vmParent(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

export function vmBasename(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? path : path.slice(idx + 1);
}

export function vmJoin(...parts: string[]): string {
  return normalizeVmPath(parts.filter(Boolean).join('/'));
}

export function guessMime(path: string, binary: boolean): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (!binary) {
    const textMimes: Record<string, string> = {
      html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript',
      mjs: 'text/javascript', json: 'application/json', md: 'text/markdown',
      txt: 'text/plain', csv: 'text/csv', xml: 'application/xml', svg: 'image/svg+xml',
      py: 'text/x-python', ts: 'text/x-typescript', tsx: 'text/x-typescript',
      sh: 'text/x-shellscript', yml: 'text/yaml', yaml: 'text/yaml', java: 'text/x-java',
      c: 'text/x-c', cpp: 'text/x-c', rs: 'text/x-rust', go: 'text/x-go', sql: 'text/x-sql',
    };
    return textMimes[ext] ?? 'text/plain';
  }
  const binMimes: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', ico: 'image/x-icon', mp3: 'audio/mpeg', wav: 'audio/wav',
    mp4: 'video/mp4', webm: 'video/webm', pdf: 'application/pdf', zip: 'application/zip',
    jar: 'application/java-archive', apk: 'application/vnd.android.package-archive',
    exe: 'application/x-dos-executable', wasm: 'application/wasm',
  };
  return binMimes[ext] ?? 'application/octet-stream';
}

async function ensureDirRows(userId: string, filePath: string): Promise<void> {
  const parts = filePath.split('/').slice(0, -1); // file's parent chain
  let cur = '';
  for (const seg of parts) {
    cur = cur ? `${cur}/${seg}` : seg;
    await db.vmFile.upsert({
      where: { userId_path: { userId, path: cur } },
      create: { userId, path: cur, isDir: true, mime: 'inode/directory', size: 0 },
      update: {},
    });
  }
}

export async function vmWriteFile(
  userId: string,
  rawPath: string,
  content: string,
  opts: { binary?: boolean; mime?: string } = {},
): Promise<{ ok: boolean; error?: string; path?: string }> {
  const path = normalizeVmPath(rawPath);
  if (!path) return { ok: false, error: 'Invalid path (root is a directory)' };
  const binary = opts.binary ?? false;
  const size = binary ? Math.floor((content.length * 3) / 4) : Buffer.byteLength(content, 'utf8');
  if (size > VM_MAX_FILE_BYTES) {
    return { ok: false, error: `File too large (${(size / 1024 / 1024).toFixed(1)} MB > 32 MB per-file limit)` };
  }
  try {
    const used = await vmUsedBytes(userId);
    const existing = await db.vmFile.findUnique({ where: { userId_path: { userId, path } } });
    const delta = size - (existing?.size ?? 0);
    if (used + delta > VM_QUOTA_BYTES) {
      return { ok: false, error: `VM disk quota exceeded (2 GB) — remove some files with rm first` };
    }
    await ensureDirRows(userId, path);
    const mime = opts.mime ?? guessMime(path, binary);
    await db.vmFile.upsert({
      where: { userId_path: { userId, path } },
      create: { userId, path, content, binary, mime, size },
      update: { content, binary, mime, size, isDir: false },
    });
    return { ok: true, path };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'VM write failed' };
  }
}

export async function vmMkdir(userId: string, rawPath: string): Promise<{ ok: boolean; error?: string }> {
  const path = normalizeVmPath(rawPath);
  if (!path) return { ok: false, error: 'Invalid directory path' };
  try {
    const existing = await db.vmFile.findUnique({ where: { userId_path: { userId, path } } });
    if (existing && !existing.isDir) return { ok: false, error: `${path}: is a file` };
    const parts = path.split('/');
    let cur = '';
    for (const seg of parts) {
      cur = cur ? `${cur}/${seg}` : seg;
      await db.vmFile.upsert({
        where: { userId_path: { userId, path: cur } },
        create: { userId, path: cur, isDir: true, mime: 'inode/directory', size: 0 },
        update: {},
      });
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'mkdir failed' };
  }
}

export async function vmReadFile(
  userId: string,
  rawPath: string,
): Promise<{ ok: boolean; content?: string; binary?: boolean; mime?: string; size?: number; isDir?: boolean; error?: string }> {
  const path = normalizeVmPath(rawPath);
  if (!path) return { ok: false, error: 'Invalid path', isDir: true };
  try {
    const row = await db.vmFile.findUnique({ where: { userId_path: { userId, path } } });
    if (!row) return { ok: false, error: `${rawPath}: No such file or directory` };
    if (row.isDir) return { ok: false, isDir: true, error: `${rawPath}: Is a directory` };
    return { ok: true, content: row.content, binary: row.binary, mime: row.mime, size: row.size };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'VM read failed' };
  }
}

/** Read a file as UTF-8 text (binary rows are base64-decoded when possible). */
export async function vmReadText(userId: string, rawPath: string): Promise<{ ok: boolean; text?: string; error?: string }> {
  const r = await vmReadFile(userId, rawPath);
  if (!r.ok) return { ok: false, error: r.error };
  if (!r.binary) return { ok: true, text: r.content ?? '' };
  try {
    return { ok: true, text: Buffer.from(r.content ?? '', 'base64').toString('utf8') };
  } catch {
    return { ok: false, error: `${rawPath}: binary content` };
  }
}

export async function vmExists(userId: string, rawPath: string): Promise<boolean> {
  const path = normalizeVmPath(rawPath);
  if (!path) return true;
  const row = await db.vmFile.findUnique({ where: { userId_path: { userId, path } }, select: { id: true } });
  return Boolean(row);
}

export async function vmList(
  userId: string,
  rawDir = '',
): Promise<VmFileMeta[]> {
  const dir = normalizeVmPath(rawDir);
  const rows = await db.vmFile.findMany({
    where: { userId },
    select: { path: true, isDir: true, size: true, binary: true, mime: true, updatedAt: true },
  });
  const prefix = dir ? `${dir}/` : '';
  const seen = new Set<string>();
  const out: VmFileMeta[] = [];
  for (const r of rows) {
    if (r.path === dir) continue;
    if (prefix && !r.path.startsWith(prefix)) continue;
    const rest = r.path.slice(prefix.length);
    const name = rest.split('/')[0];
    if (!name || seen.has(name)) continue;
    seen.add(name);
    // A child is a directory if this row is a dir at depth 1, or any deeper
    // path passes through an intermediate folder.
    const isChildDir = r.isDir ? rest.indexOf('/') === -1 : rest.indexOf('/') !== -1;
    out.push({
      path: prefix + name,
      name,
      isDir: isChildDir,
      size: isChildDir ? 0 : r.size,
      binary: r.binary,
      mime: r.mime,
      updatedAt: r.updatedAt.toISOString(),
    });
  }
  out.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
  return out;
}

/** Recursive walk of every file under the user's VM (dirs included). */
export async function vmAllRows(userId: string) {
  return db.vmFile.findMany({ where: { userId }, orderBy: { path: 'asc' } });
}

export async function vmDelete(userId: string, rawPath: string, recursive = false): Promise<{ ok: boolean; error?: string }> {
  const path = normalizeVmPath(rawPath);
  if (!path) return { ok: false, error: 'refusing to remove the workspace root' };
  try {
    const row = await db.vmFile.findUnique({ where: { userId_path: { userId, path } } });
    if (!row) return { ok: false, error: `${rawPath}: No such file or directory` };
    if (row.isDir && !recursive) {
      const children = await db.vmFile.count({ where: { userId, path: { startsWith: `${path}/` } } });
      if (children > 0) return { ok: false, error: `${rawPath}: directory not empty (use rm -r)` };
      await db.vmFile.delete({ where: { id: row.id } });
      return { ok: true };
    }
    await db.vmFile.deleteMany({ where: { userId, OR: [{ path }, { path: { startsWith: `${path}/` } }] } });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'rm failed' };
  }
}

export async function vmMove(userId: string, from: string, to: string): Promise<{ ok: boolean; error?: string }> {
  const src = normalizeVmPath(from);
  const dst = normalizeVmPath(to);
  if (!src || !dst) return { ok: false, error: 'Invalid path' };
  const row = await db.vmFile.findUnique({ where: { userId_path: { userId, path: src } } });
  if (!row) return { ok: false, error: `${from}: No such file or directory` };
  if (dst.startsWith(`${src}/`)) return { ok: false, error: 'cannot move a directory into itself' };
  const dstExists = await db.vmFile.findUnique({ where: { userId_path: { userId, path: dst } } });
  const target = dstExists?.isDir ? vmJoin(dst, vmBasename(src)) : dst;
  if (row.isDir) {
    const children = await db.vmFile.findMany({ where: { userId, OR: [{ path: src }, { path: { startsWith: `${src}/` } }] } });
    for (const c of children) {
      const newPath = c.path === src ? target : vmJoin(target, c.path.slice(src.length + 1));
      await ensureDirRows(userId, newPath);
      await db.vmFile.update({ where: { id: c.id }, data: { path: newPath } });
    }
  } else {
    await ensureDirRows(userId, target);
    await db.vmFile.update({ where: { id: row.id }, data: { path: target } });
  }
  // prune empty source dirs
  const leftovers = await db.vmFile.findMany({ where: { userId, path: { startsWith: `${src}/` } } });
  if (!leftovers.length) {
    await db.vmFile.deleteMany({ where: { userId, path: src } });
  }
  return { ok: true };
}

export async function vmCopy(userId: string, from: string, to: string): Promise<{ ok: boolean; error?: string }> {
  const src = normalizeVmPath(from);
  const dst = normalizeVmPath(to);
  const row = await db.vmFile.findUnique({ where: { userId_path: { userId, path: src } } });
  if (!row) return { ok: false, error: `${from}: No such file or directory` };
  const dstRow = await db.vmFile.findUnique({ where: { userId_path: { userId, path: dst } } });
  const target = dstRow?.isDir ? vmJoin(dst, vmBasename(src)) : dst;
  if (row.isDir) {
    const children = await db.vmFile.findMany({ where: { userId, OR: [{ path: src }, { path: { startsWith: `${src}/` } }] } });
    for (const c of children) {
      const newPath = c.path === src ? target : vmJoin(target, c.path.slice(src.length + 1));
      await ensureDirRows(userId, newPath);
      await db.vmFile.upsert({
        where: { userId_path: { userId, path: newPath } },
        create: { userId, path: newPath, content: c.content, binary: c.binary, mime: c.mime, size: c.size, isDir: c.isDir },
        update: { content: c.content, binary: c.binary, mime: c.mime, size: c.size, isDir: c.isDir },
      });
    }
  } else {
    const w = await vmWriteFile(userId, target, row.content, { binary: row.binary, mime: row.mime });
    if (!w.ok) return w;
  }
  return { ok: true };
}

export async function vmUsedBytes(userId: string): Promise<number> {
  const agg = await db.vmFile.aggregate({ where: { userId, isDir: false }, _sum: { size: true } });
  return agg._sum.size ?? 0;
}

export async function vmFileCount(userId: string): Promise<number> {
  return db.vmFile.count({ where: { userId, isDir: false } });
}

// ---------------- per-user VM state (cwd / env / packages) ----------------

export interface VmPackages {
  npm: string[];
  pip: string[];
  apt: string[];
}

export async function getVmState(userId: string) {
  let row = await db.vmState.findUnique({ where: { userId } });
  if (!row) {
    row = await db.vmState.create({ data: { userId } });
  }
  let env: Record<string, string> = {};
  let pkgs: VmPackages = { npm: [], pip: [], apt: [] };
  let history: string[] = [];
  try {
    env = JSON.parse(row.envJson) as Record<string, string>;
  } catch { /* ignore */ }
  try {
    pkgs = { npm: [], pip: [], apt: [], ...(JSON.parse(row.pkgsJson) as Partial<VmPackages>) } as VmPackages;
  } catch { /* ignore */ }
  try {
    history = JSON.parse(row.historyJson) as string[];
  } catch { /* ignore */ }
  return { row, env, pkgs, history };
}

export async function saveVmState(
  userId: string,
  patch: { cwd?: string; env?: Record<string, string>; pkgs?: VmPackages; history?: string[] },
): Promise<void> {
  const data: Record<string, string> = {};
  if (patch.cwd !== undefined) data.cwd = patch.cwd || '~';
  if (patch.env !== undefined) data.envJson = JSON.stringify(patch.env);
  if (patch.pkgs !== undefined) data.pkgsJson = JSON.stringify(patch.pkgs);
  if (patch.history !== undefined) data.historyJson = JSON.stringify(patch.history.slice(-200));
  if (!Object.keys(data).length) return;
  await db.vmState.upsert({ where: { userId }, create: { userId, ...data }, update: data });
}
