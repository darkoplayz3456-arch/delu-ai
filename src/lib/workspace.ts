import { spawn } from 'child_process';
import { mkdir, readFile, writeFile, readdir, rm, stat } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { db } from './db';
import { WORKSPACE_ROOT } from './sandbox';
import {
  vmAllRows,
  vmReadFile,
  vmWriteFile,
  vmDelete,
  normalizeVmPath,
  guessMime,
} from './vmfs';

/**
 * Workspace facade — the DB virtual file system is the single source of truth
 * for every deployment. When the host allows real process execution + writable
 * disk (the desktop/sandbox engine), files are mirrored to a per-user folder
 * so shell/code tools operate on real files; changes sync back to the DB.
 */

const MIRROR_ROOT = path.join(WORKSPACE_ROOT, 'u');
const VM_MIME_TEXT = /^text\/|json|javascript|xml|yaml|svg|x-python|x-shellscript|x-java|x-c$|x-rust|x-go|x-sql|x-typescript|markdown/;

export function userDiskRoot(userId: string): string {
  return path.join(MIRROR_ROOT, userId);
}

let nativeProbe: { at: number; ok: boolean } | null = null;

/** Can this host really execute processes and write the workspace? (cached 60s)
 *
 * On serverless (Vercel) the lambda CAN spawn processes on its (read-only,
 * Amazon-Linux) host — but that host is NOT the professional sandbox: no root,
 * no apt, no writable system dirs. Real installs must go through the Daytona
 * cloud VM, so native exec reports false there on purpose.
 */
export async function nativeExecAvailable(): Promise<boolean> {
  if (process.env.DELU_DATA_DIR || process.env.VERCEL) return false;
  if (nativeProbe && Date.now() - nativeProbe.at < 60_000) return nativeProbe.ok;
  let ok = false;
  try {
    await mkdir(WORKSPACE_ROOT, { recursive: true });
    const probe = path.join(WORKSPACE_ROOT, `.probe-${Date.now()}`);
    await writeFile(probe, 'ok');
    await rm(probe, { force: true });
    ok = await new Promise<boolean>((resolve) => {
      try {
        const child = spawn('bash', ['-c', 'true'], { timeout: 5_000 });
        child.on('error', () => resolve(false));
        child.on('close', (code) => resolve(code === 0));
      } catch {
        resolve(false);
      }
    });
  } catch {
    ok = false;
  }
  nativeProbe = { at: Date.now(), ok };
  return ok;
}

function decodeRowContent(content: string, binary: boolean): Buffer {
  return binary ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf8');
}

/** Pull every DB file down to the per-user disk mirror (before native exec). */
export async function syncDbToDisk(userId: string): Promise<string> {
  const root = userDiskRoot(userId);
  await mkdir(root, { recursive: true });
  const rows = await vmAllRows(userId);
  for (const r of rows) {
    const abs = path.join(root, r.path);
    if (r.isDir) {
      await mkdir(abs, { recursive: true });
      continue;
    }
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, decodeRowContent(r.content, r.binary));
  }
  return root;
}

/** Push disk changes (since a timestamp) back to the DB, and remove DB rows deleted on disk. */
export async function syncDiskToDb(
  userId: string,
  sinceMs: number,
): Promise<{ written: string[]; deleted: string[] }> {
  const root = userDiskRoot(userId);
  const written: string[] = [];
  const deleted: string[] = [];
  if (!existsSync(root)) return { written, deleted };

  const walk = async (dir: string, rel: string): Promise<string[]> => {
    const out: string[] = [];
    let entries: import('fs').Dirent[] = [];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const e of entries) {
      if (e.name === '.probe-x') continue;
      const abs = path.join(dir, e.name);
      const relPath = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        await db.vmFile.upsert({
          where: { userId_path: { userId, path: relPath } },
          create: { userId, path: relPath, isDir: true, mime: 'inode/directory', size: 0 },
          update: {},
        });
        out.push(...(await walk(abs, relPath)));
      } else {
        try {
          const st = await stat(abs);
          if (st.mtimeMs >= sinceMs) {
            const buf = await readFile(abs);
            const binary = isBinaryBuffer(buf, relPath);
            const content = binary ? buf.toString('base64') : buf.toString('utf8');
            const mime = guessMime(relPath, binary);
            await db.vmFile.upsert({
              where: { userId_path: { userId, path: relPath } },
              create: { userId, path: relPath, content, binary, mime, size: buf.byteLength },
              update: { content, binary, mime, size: buf.byteLength, isDir: false },
            });
            out.push(relPath);
          }
        } catch { /* unreadable file — skip */ }
      }
    }
    return out;
  };

  const changed = await walk(root, '');
  written.push(...changed);

  // Deletions: DB rows (files) that no longer exist on disk.
  const rows = await vmAllRows(userId);
  for (const r of rows) {
    if (r.isDir) continue;
    const abs = path.join(root, r.path);
    if (!existsSync(abs)) {
      await db.vmFile.deleteMany({ where: { userId, path: r.path } });
      deleted.push(r.path);
    }
  }
  return { written, deleted };
}

function isBinaryBuffer(buf: Buffer, filePath: string): boolean {
  const ext = filePath.slice(filePath.lastIndexOf('.') + 1).toLowerCase();
  if (VM_MIME_TEXT.test(ext)) return false;
  const sample = buf.subarray(0, 4_000);
  let suspicious = 0;
  for (const b of sample) {
    if (b === 0) return true;
    if (b < 9 || (b > 13 && b < 32)) suspicious++;
  }
  return suspicious / Math.max(1, sample.length) > 0.08;
}

// ---------------- facade API used by agent tools + routes ----------------

export async function wsWrite(
  userId: string,
  relPath: string,
  content: string,
  opts: { binary?: boolean; mime?: string } = {},
): Promise<{ ok: boolean; error?: string; path?: string }> {
  const res = await vmWriteFile(userId, relPath, content, opts);
  if (res.ok && (await nativeExecAvailable())) {
    const root = userDiskRoot(userId);
    const abs = path.join(root, normalizeVmPath(relPath));
    try {
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, decodeRowContent(content, opts.binary ?? false));
    } catch { /* disk mirror best-effort */ }
  }
  return res;
}

export async function wsRead(
  userId: string,
  relPath: string,
): Promise<{ ok: boolean; content?: string; binary?: boolean; mime?: string; size?: number; error?: string }> {
  return vmReadFile(userId, relPath);
}

export async function wsDelete(userId: string, relPath: string): Promise<{ ok: boolean; error?: string }> {
  const res = await vmDelete(userId, relPath, true);
  if (res.ok && (await nativeExecAvailable())) {
    try {
      await rm(path.join(userDiskRoot(userId), normalizeVmPath(relPath)), { recursive: true, force: true });
    } catch { /* best-effort */ }
  }
  return res;
}

export { normalizeVmPath };
