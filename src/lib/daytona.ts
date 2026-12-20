import { db } from './db';
import { vmAllRows, vmReadText, vmWriteFile } from './vmfs';

/**
 * Daytona cloud sandbox — OPTIONAL provider for a REAL cloud Linux VM.
 *
 * Activated only when a Daytona API key is configured (env DAYTONA_API_KEY,
 * or the deployment-wide AppSetting "daytona_api_key" saved from Settings).
 * When enabled and the built-in VM is not available (e.g. serverless
 * deployments), the agent's shell/code tools run inside a real Ubuntu VM with
 * true root, apt, real Node/Python — no interpreter emulation.
 *
 * Every failure degrades gracefully: callers fall back to the built-in
 * sandbox paths, so a bad key or Daytona outage can never break the product.
 */

const API_BASE = (process.env.DAYTONA_API_URL || 'https://api.daytona.io/api/v1').replace(/\/$/, '');
const KEY_SETTING = 'daytona_api_key';
const SANDBOX_SETTING_PREFIX = 'daytona_sandbox_';
const WORKSPACE = '/root/workspace';
const SYNC_MARKER = '/root/.agent-sync-stamp';
const EXEC_TIMEOUT_MS = 240_000;

export interface DaytonaExecResult {
  ok: boolean;
  output: string;
  exitCode: number | null;
  error?: string;
}

// ---------------- key management ----------------

export async function getDaytonaKey(): Promise<{ key: string; source: 'env' | 'db' | 'none' }> {
  const envKey = (process.env.DAYTONA_API_KEY ?? '').trim();
  if (envKey) return { key: envKey, source: 'env' };
  try {
    const row = await db.appSetting.findUnique({ where: { key: KEY_SETTING } });
    if (row?.value?.trim()) return { key: row.value.trim(), source: 'db' };
  } catch {
    /* AppSetting table may not exist yet — treat as unset */
  }
  return { key: '', source: 'none' };
}

export async function saveDaytonaKey(key: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: KEY_SETTING },
    create: { key: KEY_SETTING, value: key.trim() },
    update: { value: key.trim() },
  });
}

export async function clearDaytonaKey(): Promise<void> {
  await db.appSetting.deleteMany({ where: { key: KEY_SETTING } });
}

async function daytonaFetch(
  key: string,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = 30_000, ...rest } = init;
  return fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(rest.headers ?? {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Verifies a key by listing sandboxes (cheap authenticated GET). */
export async function verifyDaytonaKey(key: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await daytonaFetch(key, '/sandbox', { timeoutMs: 20_000 });
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'Key rejected (401/403)' };
    if (!res.ok) return { ok: false, error: `API responded ${res.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------- sandbox lifecycle ----------------

function sandboxSettingKey(userId: string): string {
  return `${SANDBOX_SETTING_PREFIX}${userId}`;
}

async function readSandboxId(userId: string): Promise<string | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: sandboxSettingKey(userId) } });
    return row?.value || null;
  } catch {
    return null;
  }
}

async function writeSandboxId(userId: string, id: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: sandboxSettingKey(userId) },
    create: { key: sandboxSettingKey(userId), value: id },
    update: { value: id },
  });
}

export async function deleteSandbox(userId: string): Promise<void> {
  const { key } = await getDaytonaKey();
  if (!key) return;
  const id = await readSandboxId(userId);
  if (!id) return;
  await daytonaFetch(key, `/sandbox/${id}`, { method: 'DELETE', timeoutMs: 30_000 }).catch(() => {});
  await db.appSetting.deleteMany({ where: { key: sandboxSettingKey(userId) } }).catch(() => {});
}

interface SandboxDto {
  id?: string;
  state?: string;
}

async function waitForRunning(key: string, id: string): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    const res = await daytonaFetch(key, `/sandbox/${id}`, { timeoutMs: 15_000 }).catch(() => null);
    if (!res || !res.ok) return false;
    const dto = (await res.json().catch(() => ({}))) as SandboxDto;
    const state = (dto.state ?? '').toLowerCase();
    if (state === 'started' || state === 'running') return true;
    if (state === 'error' || state === 'failed') return false;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

/** Ensures a running sandbox for this user; returns { id, key } or null. */
async function ensureSandbox(userId: string): Promise<{ key: string; id: string } | null> {
  const { key } = await getDaytonaKey();
  if (!key) return null;

  // Reuse a remembered sandbox if it is (or can be) started.
  const existingId = await readSandboxId(userId);
  if (existingId) {
    const res = await daytonaFetch(key, `/sandbox/${existingId}`, { timeoutMs: 15_000 }).catch(() => null);
    if (res && res.ok) {
      const dto = (await res.json().catch(() => ({}))) as SandboxDto;
      const state = (dto.state ?? '').toLowerCase();
      if (state === 'started' || state === 'running') return { key, id: existingId };
      if (state === 'stopped' || state === 'archived' || state === 'created') {
        await daytonaFetch(key, `/sandbox/${existingId}/start`, { method: 'POST', timeoutMs: 30_000 }).catch(() => {});
        if (await waitForRunning(key, existingId)) return { key, id: existingId };
        return null;
      }
    }
  }

  // Create a fresh sandbox (labels tie it to this deployment + user).
  const createRes = await daytonaFetch(key, '/sandbox', {
    method: 'POST',
    timeoutMs: 30_000,
    body: JSON.stringify({
      labels: { app: 'android-agent', user: userId },
      env: { HOME: '/root', DEBIAN_FRONTEND: 'noninteractive' },
      automaticDeletion: false,
    }),
  }).catch(() => null);
  if (!createRes || !createRes.ok) {
    // Some API versions require a snapshot; retry with the common base image.
    const retry = await daytonaFetch(key, '/sandbox', {
      method: 'POST',
      timeoutMs: 30_000,
      body: JSON.stringify({
        snapshot: 'ubuntu:24.04',
        labels: { app: 'android-agent', user: userId },
        automaticDeletion: false,
      }),
    }).catch(() => null);
    if (!retry || !retry.ok) return null;
    return await finalizeCreate(key, userId, retry);
  }
  return await finalizeCreate(key, userId, createRes);
}

async function finalizeCreate(key: string, userId: string, res: Response): Promise<{ key: string; id: string } | null> {
  const dto = (await res.json().catch(() => ({}))) as SandboxDto;
  const id = dto.id;
  if (!id) return null;
  await writeSandboxId(userId, id);
  if (await waitForRunning(key, id)) return { key, id };
  // not started yet — try an explicit start
  await daytonaFetch(key, `/sandbox/${id}/start`, { method: 'POST', timeoutMs: 30_000 }).catch(() => {});
  if (await waitForRunning(key, id)) return { key, id };
  return null;
}

// ---------------- exec ----------------

interface ExecDto {
  exitCode?: number;
  result?: string;
  output?: string;
  stdout?: string;
}

/** One command in the sandbox. Files must already be synced by the caller. */
async function execInSandbox(
  key: string,
  id: string,
  command: string,
  cwd: string = WORKSPACE,
): Promise<DaytonaExecResult> {
  const body = JSON.stringify({ command, cwd, env: { HOME: '/root', TERM: 'dumb', NO_COLOR: '1' } });
  let res = await daytonaFetch(key, `/sandbox/${id}/exec`, {
    method: 'POST',
    timeoutMs: EXEC_TIMEOUT_MS,
    body,
  }).catch((e) => ({ ok: false, status: 0, error: e } as unknown as Response));

  if (!res || !(res as Response).ok) {
    // Older API shape: POST /sandbox/{id}/commands/execute
    const alt = await daytonaFetch(key, `/sandbox/${id}/commands/execute`, {
      method: 'POST',
      timeoutMs: EXEC_TIMEOUT_MS,
      body,
    }).catch(() => null);
    if (alt && alt.ok) res = alt;
  }

  if (!res || !(res as Response).ok) {
    const status = (res as Response & { status?: number })?.status ?? 0;
    return { ok: false, output: '', exitCode: null, error: `Daytona exec failed (HTTP ${status})` };
  }
  const dto = (await (res as Response).json().catch(() => ({}))) as ExecDto;
  const exitCode = typeof dto.exitCode === 'number' ? dto.exitCode : null;
  const output = dto.result ?? dto.output ?? dto.stdout ?? '';
  return { ok: exitCode === null ? true : exitCode === 0, output, exitCode };
}

// ---------------- workspace sync (VFS <-> sandbox, base64 over exec) ----------------

const SYNC_UP_MAX_FILES = 70;
const SYNC_UP_MAX_TOTAL = 10 * 1024 * 1024;
const SKIP_PATTERNS = [/^node_modules\//, /^\.git\//, /^__pycache__\//, /^\.next\//];

/** Pushes VFS workspace files into the sandbox before a command runs. */
async function syncUp(key: string, id: string, userId: string): Promise<void> {
  try {
    const rows = await vmAllRows(userId);
    const files = rows
      .filter((r) => !r.isDir && !r.binary && !SKIP_PATTERNS.some((p) => p.test(r.path)))
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, SYNC_UP_MAX_FILES);

    let total = 0;
    const batch: string[] = [];
    const batches: string[][] = [];
    for (const f of files) {
      if (total + f.size > SYNC_UP_MAX_TOTAL) break;
      const r = await vmReadText(userId, f.path);
      if (!r.ok || r.text === undefined) continue;
      const b64 = Buffer.from(r.text, 'utf8').toString('base64');
      const dir = f.path.includes('/') ? `mkdir -p "${WORKSPACE}/${f.path.slice(0, f.path.lastIndexOf('/'))}"` : '';
      batch.push([dir, `printf '%s' '${b64}' | base64 -d > "${WORKSPACE}/${f.path}"`].filter(Boolean).join(' && '));
      total += f.size;
      if (total > 400_000) {
        batches.push(batch.splice(0).join(' && '));
        total = 0;
      }
    }
    if (batch.length) batches.push(batch.join(' && '));
    for (const b of batches.slice(0, 6)) {
      await execInSandbox(key, id, b).catch(() => {});
    }
    await execInSandbox(key, id, `touch ${SYNC_MARKER}`).catch(() => {});
  } catch {
    /* best-effort */
  }
}

const DOWN_SKIP = [/^node_modules\//, /^\.git\//, /^__pycache__\//, /^\.cache\//];
const TEXT_EXT = /\.(txt|md|json|js|jsx|ts|tsx|css|html|htm|xml|yml|yaml|csv|sh|py|c|h|cpp|java|kt|rs|go|toml|ini|env|cfg|log|sql|svg)$/i;
const MAX_DOWN_FILES = 40;

/** Pulls text files the command created/modified back into the VFS. */
async function syncDown(key: string, id: string, userId: string): Promise<void> {
  try {
    const list = await execInSandbox(
      key,
      id,
      `find ${WORKSPACE} -type f -newer ${SYNC_MARKER} -not -path '*/node_modules/*' -not -path '*/.git/*' -not -path '*/__pycache__/*' -size -768k 2>/dev/null | head -60`,
    );
    if (!list.output.trim()) return;
    const paths = list.output
      .split('\n')
      .map((p) => p.trim().slice(WORKSPACE.length + 1))
      .filter((p) => p && !DOWN_SKIP.some((r) => r.test(p)) && TEXT_EXT.test(p))
      .slice(0, MAX_DOWN_FILES);

    for (const p of paths) {
      const r = await execInSandbox(key, id, `base64 -w0 "${WORKSPACE}/${p}"`).catch(() => null);
      if (!r || !r.output) continue;
      try {
        const text = Buffer.from(r.output.replace(/\s+/g, ''), 'base64').toString('utf8');
        if (text.includes('\u0000')) continue; // not text after all
        await vmWriteFile(userId, p, text);
      } catch {
        /* skip unreadable */
      }
    }
  } catch {
    /* best-effort */
  }
}

// ---------------- public entry points ----------------

export interface DaytonaRunResult {
  ok: boolean;
  output: string;
  used: boolean;
  error?: string;
}

/** Full run_shell path through Daytona (sync up → exec → sync down). */
export async function daytonaShell(userId: string, command: string): Promise<DaytonaRunResult> {
  const { key, source } = await getDaytonaKey();
  if (!key) return { ok: false, output: '', used: false };
  try {
    const s = await ensureSandbox(userId);
    if (!s) return { ok: false, output: '', used: false, error: 'sandbox unavailable' };
    await syncUp(s.key, s.id, userId);
    const r = await execInSandbox(s.key, s.id, command);
    await syncDown(s.key, s.id, userId);
    return {
      ok: r.ok,
      output: r.output || (r.ok ? '(no output)' : `exit code ${r.exitCode}`),
      used: true,
      error: r.error,
    };
  } catch (e) {
    return { ok: false, output: '', used: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Runs real Node/Python code inside the sandbox (for cloud run_* tools). */
export async function daytonaRunCode(
  userId: string,
  kind: 'javascript' | 'python',
  code: string,
): Promise<DaytonaRunResult> {
  const { key } = await getDaytonaKey();
  if (!key) return { ok: false, output: '', used: false };
  try {
    const s = await ensureSandbox(userId);
    if (!s) return { ok: false, output: '', used: false, error: 'sandbox unavailable' };
    const ext = kind === 'python' ? 'py' : 'js';
    const runner = kind === 'python' ? 'python3' : 'node';
    const target = `/tmp/.agent-run-${Date.now()}.${ext}`;
    const b64 = Buffer.from(code, 'utf8').toString('base64');
    await execInSandbox(s.key, s.id, `printf '%s' '${b64}' | base64 -d > "${target}"`);
    const r = await execInSandbox(s.key, s.id, `cd ${WORKSPACE} && ${runner} "${target}"`, WORKSPACE);
    await execInSandbox(s.key, s.id, `rm -f "${target}"`).catch(() => {});
    await syncDown(s.key, s.id, userId);
    return { ok: r.ok, output: r.output || '(no output)', used: true, error: r.error };
  } catch (e) {
    return { ok: false, output: '', used: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Status line for vm_status / the VM panel. */
export async function daytonaStatus(userId: string): Promise<string | null> {
  const { key, source } = await getDaytonaKey();
  if (!key) return null;
  const id = await readSandboxId(userId);
  if (!id) return `cloud sandbox: Daytona configured (${source} key) — no sandbox created yet (created on first use)`;
  try {
    const res = await daytonaFetch(key, `/sandbox/${id}`, { timeoutMs: 15_000 });
    if (!res.ok) return `cloud sandbox: Daytona configured — sandbox ${id.slice(0, 8)}… (unreachable)`;
    const dto = (await res.json().catch(() => ({}))) as SandboxDto;
    return `cloud sandbox: Daytona real cloud Linux VM — sandbox ${id.slice(0, 8)}… state ${dto.state ?? 'unknown'} (true root, apt, real runtimes)`;
  } catch {
    return `cloud sandbox: Daytona configured — sandbox ${id.slice(0, 8)}… (status check failed)`;
  }
}
