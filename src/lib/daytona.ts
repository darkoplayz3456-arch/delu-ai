import { db } from './db';
import { vmAllRows, vmReadText, vmWriteFile } from './vmfs';
import { getSecret } from './secrets';

/**
 * Daytona cloud sandbox — a REAL cloud Linux VM per user (ubuntu, true shell,
 * real Node/Python/gcc, pip/npm/apt installs work). This module talks to the
 * production Daytona API:
 *
 *   Control plane   https://app.daytona.io/api          (org API key bearer)
 *   Toolbox proxy   https://proxy.app.daytona.io/toolbox/{id}  (exec + files)
 *
 * The sandbox snapshot is `daytona-vm-large` (4 vCPU / 8 GB RAM / 10 GB disk,
 * verified live) — the org's 10 GiB budget fits exactly one powerful VM.
 * Commands run as user `daytona` with HOME /home/daytona; every agent command
 * escalates to FULL ROOT via passwordless `sudo -n bash` (apt/pip/npm install,
 * system service control — verified live). The agent workspace is
 * /home/daytona/workspace. Every failure degrades gracefully — callers fall
 * back to the built-in sandbox, so an outage can never break the app.
 */

const API_BASE = (process.env.DAYTONA_API_URL || 'https://app.daytona.io/api').replace(/\/$/, '');
const PROXY = 'https://proxy.app.daytona.io/toolbox';

// ---------------- toolbox proxy circuit breaker ----------------
// The proxy can go DARK (connections hang with no RST — observed live). One
// network-level failure trips the breaker; while OPEN every toolbox call
// fails fast so agent.ts falls back to the local interpreter VM instead of
// stalling an agent turn for 10 minutes per tool call.
const BREAKER_OPEN_MS = 300_000;
let breakerOpenUntil = 0;

/** True while the toolbox proxy is known-dark (fast-fail zone). */
export function daytonaProxyDown(): boolean {
  return Date.now() < breakerOpenUntil;
}

export function noteProxyFailure(): void {
  breakerOpenUntil = Date.now() + BREAKER_OPEN_MS;
}

export function noteProxySuccess(): void {
  breakerOpenUntil = 0;
}
const SNAPSHOT = process.env.DAYTONA_SNAPSHOT || 'daytona-vm-large';
const SBX_USER = 'daytona';
const WORKSPACE = `/home/${SBX_USER}/workspace`;
const KEY_SETTING = 'daytona_api_key';
const SANDBOX_SETTING_PREFIX = 'daytona_sandbox_';
const LABEL_APP = 'android-agent';

export interface DaytonaExecResult {
  ok: boolean;
  output: string;
  exitCode: number | null;
  error?: string;
}

// ---------------- key management ----------------

export async function getDaytonaKey(): Promise<{ key: string; source: 'env' | 'db' | 'none' }> {
  const envKey = getSecret('DAYTONA_API_KEY');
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

export async function daytonaFetch(key: string, path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const { timeoutMs = 30_000, ...rest } = init;
  return fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(rest.body && typeof rest.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      ...(rest.headers ?? {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function jsonOf<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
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
  await daytonaFetch(key, `/sandbox/${id}`, { method: 'DELETE', timeoutMs: 60_000 }).catch(() => {});
  await db.appSetting.deleteMany({ where: { key: sandboxSettingKey(userId) } }).catch(() => {});
}

/** Raw sandbox DTO from the Daytona control plane (GET /sandbox[/{id}]). */
export interface DaytonaSandboxDto {
  id?: string;
  name?: string;
  state?: string;
  cpu?: number;
  memory?: number;
  disk?: number;
  snapshot?: string;
  snapshotName?: string;
  toolboxProxyUrl?: string;
  labels?: Record<string, string>;
  createdAt?: string;
  updatedAt?: string;
  lastActivityAt?: string;
  autoStopInterval?: number;
  errorReason?: string | null;
}

interface SandboxListDto {
  items?: DaytonaSandboxDto[];
}

async function getSandbox(key: string, id: string): Promise<DaytonaSandboxDto | null> {
  const res = await daytonaFetch(key, `/sandbox/${id}`, { timeoutMs: 20_000 }).catch(() => null);
  if (!res || !res.ok) return null;
  return jsonOf<DaytonaSandboxDto>(res);
}

function isRunning(dto: DaytonaSandboxDto | null): boolean {
  const state = (dto?.state ?? '').toLowerCase();
  return state === 'started' || state === 'running';
}

async function waitRunning(key: string, id: string, maxPolls = 50): Promise<boolean> {
  for (let i = 0; i < maxPolls; i++) {
    const dto = await getSandbox(key, id);
    if (isRunning(dto)) return true;
    const state = (dto?.state ?? '').toLowerCase();
    if (state === 'error' || state === 'failed' || state.includes('error')) return false;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

async function startSandbox(key: string, id: string, maxPolls = 50): Promise<boolean> {
  await daytonaFetch(key, `/sandbox/${id}/start`, { method: 'POST', timeoutMs: 90_000 }).catch(() => {});
  return waitRunning(key, id, maxPolls);
}

// ---------------- low-level pool API (used by vm-recycler + the keep-alive daemon) ----------------
// Thin typed wrappers over the exact endpoints this client already uses in
// production: GET /sandbox, GET /sandbox/{id}, POST /sandbox, POST
// /sandbox/{id}/start, DELETE /sandbox/{id} and the toolbox /process/execute.
// Every wrapper catches its own failures and never throws.

/** Lists every sandbox in the org (null when the API is unreachable / key bad). */
export async function listDaytonaSandboxes(): Promise<DaytonaSandboxDto[] | null> {
  const { key } = await getDaytonaKey();
  if (!key) return null;
  try {
    const res = await daytonaFetch(key, '/sandbox', { timeoutMs: 20_000 });
    if (!res.ok) return null;
    const list = await jsonOf<SandboxListDto>(res);
    return list.items ?? [];
  } catch {
    return null;
  }
}

/** One sandbox by id (null when missing, stopped being tracked, or API error). */
export async function getDaytonaSandbox(id: string): Promise<DaytonaSandboxDto | null> {
  const { key } = await getDaytonaKey();
  if (!key) return null;
  try {
    return await getSandbox(key, id);
  } catch {
    return null;
  }
}

/** Starts a stopped sandbox and polls until it runs (maxPolls × 2s budget). */
export async function startDaytonaSandbox(id: string, maxPolls = 50): Promise<boolean> {
  const { key } = await getDaytonaKey();
  if (!key) return false;
  try {
    return await startSandbox(key, id, maxPolls);
  } catch {
    return false;
  }
}

/** Deletes a sandbox by id — treats 404 as success (already gone). */
export async function deleteDaytonaSandboxById(id: string): Promise<boolean> {
  const { key } = await getDaytonaKey();
  if (!key) return false;
  try {
    const res = await daytonaFetch(key, `/sandbox/${id}`, { method: 'DELETE', timeoutMs: 60_000 });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

/**
 * Creates one pool sandbox on the `daytona-medium` snapshot. Its defaults are
 * the target spec (2 vCPU / 4 GB RAM / 8 GB disk) — the create API REJECTS
 * explicit cpu/memory/disk values when a snapshot is used ("Cannot specify
 * Sandbox resources when using a snapshot", verified against the live API).
 * autoStopInterval 0 = never auto-stop, automaticDeletion off.
 */
export async function createPoolSandbox(
  labels: Record<string, string> = {},
  waitMs = 30_000,
): Promise<DaytonaSandboxDto | null> {
  const { key } = await getDaytonaKey();
  if (!key) return null;
  try {
    const maxPolls = Math.max(1, Math.floor(waitMs / 2000));
    const createRes = await daytonaFetch(key, '/sandbox', {
      method: 'POST',
      timeoutMs: 120_000,
      body: JSON.stringify({
        snapshot: SNAPSHOT,
        user: SBX_USER,
        env: { HOME: `/home/${SBX_USER}`, DEBIAN_FRONTEND: 'noninteractive' },
        labels: { [LABEL_APP]: 'true', ...labels },
        public: true,
        automaticDeletion: false,
        autoStopInterval: 0,
      }),
    });
    if (!createRes.ok) {
      const errText = (await createRes.text().catch(() => '')).slice(0, 200);
      console.log(`[daytona] createPoolSandbox failed (HTTP ${createRes.status}): ${errText}`);
      return null;
    }
    const dto = await jsonOf<DaytonaSandboxDto>(createRes);
    if (!dto.id) return dto;
    if (isRunning(dto) || (await waitRunning(key, dto.id, maxPolls))) return { ...dto, state: 'started' };
    return dto;
  } catch {
    return null;
  }
}

/** Trivial exec ping — the same toolbox endpoint every command uses; keeps
 * the sandbox "active" so idle-based automation never reaps it. */
export async function pingDaytonaSandbox(id: string): Promise<{ ok: boolean; error?: string }> {
  const { key } = await getDaytonaKey();
  if (!key) return { ok: false, error: 'no key' };
  try {
    const r = await toolboxExec(key, id, 'true', `/home/${SBX_USER}`, 15);
    if (r.ok) return { ok: true };
    return { ok: false, error: r.error ?? `exit code ${r.exitCode ?? '?'}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Points the user's cloud-VM mapping at a specific sandbox id (pool assignment). */
export async function setUserSandbox(userId: string, sandboxId: string): Promise<void> {
  try {
    await writeSandboxId(userId, sandboxId);
  } catch {
    /* best-effort */
  }
}

/** Removes the user's cloud-VM mapping row (after its sandbox was recycled). */
export async function clearUserSandbox(userId: string): Promise<void> {
  try {
    await db.appSetting.deleteMany({ where: { key: sandboxSettingKey(userId) } });
  } catch {
    /* best-effort */
  }
}

/**
 * Pushes the user's VmFile workspace rows into their ASSIGNED cloud sandbox —
 * the existing syncUp machinery (files API over toolbox, no shell coupling).
 * Called after a recycle hands the user a fresh sandbox so their workspace
 * files are already present before the first command runs.
 */
export async function syncWorkspaceUp(userId: string): Promise<boolean> {
  try {
    const { key } = await getDaytonaKey();
    if (!key) return false;
    const id = await readSandboxId(userId);
    if (!id) return false;
    const dto = await getSandbox(key, id);
    if (!dto || !isRunning(dto)) return false;
    await syncUp(key, id, userId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Ensures a running sandbox for this user. Reuse order:
 *  1. remembered sandbox id (start it if stopped)
 *  2. any sandbox labeled app=android-agent + user=<userId>
 *  3. create a fresh daytona-medium sandbox
 *  4. if the org memory quota blocks creation (10 GiB tier limit → only one
 *     VM alive), adopt the org's existing running sandbox instead of failing.
 */
async function ensureSandbox(userId: string): Promise<{ key: string; id: string } | null> {
  const { key } = await getDaytonaKey();
  if (!key) return null;

  // 1. remembered
  const existingId = await readSandboxId(userId);
  if (existingId) {
    const dto = await getSandbox(key, existingId);
    if (dto && isRunning(dto)) return { key, id: existingId };
    if (dto) {
      const state = (dto.state ?? '').toLowerCase();
      if (['stopped', 'archived', 'created', 'paused', 'restoring', 'starting'].includes(state)) {
        if (await startSandbox(key, existingId)) return { key, id: existingId };
      }
    }
  }

  // 2. labeled sandbox for this user
  try {
    const res = await daytonaFetch(key, `/sandbox?labels=${encodeURIComponent(JSON.stringify({ [LABEL_APP]: 'true', user: userId }))}`, { timeoutMs: 20_000 });
    if (res.ok) {
      const list = await jsonOf<SandboxListDto>(res);
      const mine = (list.items ?? []).find((s) => s.id);
      if (mine?.id) {
        await writeSandboxId(userId, mine.id);
        if (isRunning(mine)) return { key, id: mine.id };
        if (await startSandbox(key, mine.id)) return { key, id: mine.id };
      }
    }
  } catch {
    /* label query unsupported → keep going */
  }

  // 2.5 pre-warmed pool: claim an unassigned healthy sandbox when one is free.
  //     Assignment re-syncs the user's workspace into it (see vm-recycler.ts).
  try {
    const { takeIdlePoolSandbox } = await import('./vm-recycler');
    const poolId = await takeIdlePoolSandbox(userId);
    if (poolId) return { key, id: poolId };
  } catch {
    /* pool unavailable — continue with direct creation */
  }

  // 3. create fresh — cap-aware: the recycler enforces POOL_MAX so the org
  //     quota is never exhausted; without a slot we degrade to the local VM.
  //     autoStopInterval 0 = NEVER auto-stop on idle (the VM stays alive for
  //     the user; autoDelete is disabled as well, and stopped sandboxes are
  //     transparently restarted on demand by ensureSandbox).
  let createAllowed = true;
  try {
    const { ensureCreateSlot } = await import('./vm-recycler');
    createAllowed = await ensureCreateSlot();
  } catch {
    /* recycler unavailable — keep legacy behavior */
  }
  if (!createAllowed) return null;

  const createRes = await daytonaFetch(key, '/sandbox', {
    method: 'POST',
    timeoutMs: 120_000,
    body: JSON.stringify({
      snapshot: SNAPSHOT,
      user: SBX_USER,
      env: { HOME: `/home/${SBX_USER}`, DEBIAN_FRONTEND: 'noninteractive' },
      labels: { [LABEL_APP]: 'true', user: userId },
      public: true,
      automaticDeletion: false,
      autoStopInterval: 0,
    }),
  }).catch(() => null);

  if (createRes && createRes.ok) {
    const dto = await jsonOf<DaytonaSandboxDto>(createRes);
    if (dto.id) {
      await writeSandboxId(userId, dto.id);
      if (isRunning(dto) || (await waitRunning(key, dto.id)) || (await startSandbox(key, dto.id))) return { key, id: dto.id };
    }
  } else if (createRes) {
    const errText = await createRes.text().catch(() => '');
    // 4. org quota (10 GiB) — adopt the existing running sandbox instead of failing
    if (/memory limit|quota|limit exceeded/i.test(errText)) {
      const list = await jsonOf<SandboxListDto>(await daytonaFetch(key, '/sandbox', { timeoutMs: 20_000 }));
      const anyRunning = (list.items ?? []).find((s) => isRunning(s) && s.id);
      if (anyRunning?.id) {
        await writeSandboxId(userId, anyRunning.id);
        return { key, id: anyRunning.id };
      }
      // nothing running — start the first stopped one
      const stopped = (list.items ?? []).find((s) => s.id);
      if (stopped?.id && (await startSandbox(key, stopped.id))) {
        await writeSandboxId(userId, stopped.id);
        return { key, id: stopped.id };
      }
    }
  }
  return null;
}

// ---------------- toolbox: exec + files ----------------

// ---------------- root escalation (sudo su) ----------------

/**
 * The agent runs as ROOT (uid 0) in the cloud VM — same contract as the local
 * sandbox. The first exec performs the `sudo su` equivalent (passwordless
 * sudo probe) and every agent command is thereafter piped through `sudo -n
 * bash` via a base64 script (no quoting pitfalls), with PATH extended so
 * node/npm/bun (installed under nvm) stay reachable as root. After every run
 * the workspace is chowned back to `daytona` so file uploads/sync keep working.
 */
const ROOT_PATH_PREPEND = '/usr/local/share/nvm/current/bin:/usr/local/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin';
const rootReady = new Map<string, boolean>();

async function probeRootAccess(key: string, id: string): Promise<boolean> {
  const cached = rootReady.get(id);
  if (cached !== undefined) return cached;
  const r = await toolboxExec(key, id, 'sudo -n id -u', '/home/daytona', 20);
  const ok = r.ok && (r.output || '').trim().endsWith('0');
  rootReady.set(id, ok);
  return ok;
}

/** Wraps a command so it executes as root inside the sandbox. */
function asRootScript(command: string, cwd: string): string {
  const script = [
    `export PATH='${ROOT_PATH_PREPEND}:$PATH'`,
    `export HOME='/home/daytona'`,
    `cd '${cwd}' 2>/dev/null || cd /home/daytona`,
    command,
    `__rc=$?`,
    `chown -R daytona:daytona '${cwd}' >/dev/null 2>&1 || true`,
    `exit $__rc`,
  ].join('\n');
  const b64 = Buffer.from(script, 'utf8').toString('base64');
  return `echo ${b64} | base64 -d | sudo -n bash`;
}

export async function toolboxExec(key: string, id: string, command: string, cwd: string, timeoutSec = 240): Promise<DaytonaExecResult> {
  if (daytonaProxyDown()) {
    return { ok: false, output: '', exitCode: null, error: 'toolbox proxy down (circuit breaker open)' };
  }
  const res = await fetch(`${PROXY}/${id}/process/execute`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ command, cwd, envs: { TERM: 'dumb', NO_COLOR: '1', HOME: `/home/${SBX_USER}` }, timeout: timeoutSec }),
    signal: AbortSignal.timeout((timeoutSec + 40) * 1000),
  }).catch((e) => {
    noteProxyFailure();
    return null;
  });
  if (!res || !res.ok) {
    const status = res?.status ?? 0;
    if (!res) {
      // Network-level failure — the breaker just tripped (or refired).
      return { ok: false, output: '', exitCode: null, error: 'toolbox proxy unreachable (network hang)' };
    }
    const detail = await res.text().catch(() => '');
    return { ok: false, output: '', exitCode: null, error: `toolbox exec failed (HTTP ${status}): ${detail.slice(0, 200)}` };
  }
  noteProxySuccess();
  const dto = await jsonOf<{ exitCode?: number; result?: string; stdout?: string; output?: string }>(res);
  const exitCode = typeof dto.exitCode === 'number' ? dto.exitCode : null;
  return { ok: exitCode === null ? true : exitCode === 0, output: dto.result ?? dto.stdout ?? dto.output ?? '', exitCode };
}

/** Uploads one VFS text file into the sandbox (multipart, /files/upload-v2). */
async function toolboxUploadFile(key: string, id: string, destAbs: string, content: string): Promise<boolean> {
  if (daytonaProxyDown()) return false;
  const form = new FormData();
  form.append('file', new Blob([content], { type: 'application/octet-stream' }), destAbs.split('/').pop() ?? 'file');
  const res = await fetch(`${PROXY}/${id}/files/upload-v2?path=${encodeURIComponent(destAbs)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  }).catch(() => {
    noteProxyFailure();
    return null;
  });
  const ok = !!res && res.ok;
  if (ok) noteProxySuccess();
  return ok;
}

/** Uploads one binary file (e.g. a 55MB MC server jar) into the sandbox. */
export async function toolboxUploadBinary(
  key: string,
  id: string,
  destAbs: string,
  data: ArrayBuffer,
): Promise<{ ok: boolean; error?: string }> {
  if (daytonaProxyDown()) return { ok: false, error: 'toolbox proxy down (circuit breaker open)' };
  const form = new FormData();
  form.append('file', new Blob([data], { type: 'application/octet-stream' }), destAbs.split('/').pop() ?? 'file');
  const res = await fetch(`${PROXY}/${id}/files/upload-v2?path=${encodeURIComponent(destAbs)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(300_000),
  }).catch((e) => {
    noteProxyFailure();
    return null;
  });
  if (!res || !res.ok) {
    const detail = res ? (await res.text().catch(() => '')).slice(0, 200) : 'proxy unreachable';
    return { ok: false, error: `binary upload failed (HTTP ${res?.status ?? 0}): ${detail}` };
  }
  noteProxySuccess();
  return { ok: true };
}

/** Downloads one file from the sandbox as text (best-effort). */
async function toolboxDownloadText(key: string, id: string, absPath: string): Promise<string | null> {
  if (daytonaProxyDown()) return null;
  const res = await fetch(`${PROXY}/${id}/files/download?path=${encodeURIComponent(absPath)}`, {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(60_000),
  }).catch(() => {
    noteProxyFailure();
    return null;
  });
  if (!res || !res.ok) return null;
  noteProxySuccess();
  const text = await res.text().catch(() => null);
  if (text === null || text.includes('\u0000')) return null;
  return text;
}

// ---------------- workspace sync (VFS <-> sandbox, real files API) ----------------

const SYNC_UP_MAX_FILES = 60;
const SYNC_UP_MAX_TOTAL = 8 * 1024 * 1024;
const SKIP_PATTERNS = [/^node_modules\//, /^\.git\//, /^__pycache__\//, /^\.next\//];

async function syncUp(key: string, id: string, userId: string): Promise<void> {
  try {
    await toolboxExec(key, id, `mkdir -p ${WORKSPACE}`, `/home/${SBX_USER}`, 30);
    const rows = await vmAllRows(userId);
    const files = rows
      .filter((r) => !r.isDir && !r.binary && !SKIP_PATTERNS.some((p) => p.test(r.path)))
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, SYNC_UP_MAX_FILES);

    let total = 0;
    for (const f of files) {
      if (total + f.size > SYNC_UP_MAX_TOTAL) break;
      const r = await vmReadText(userId, f.path);
      if (!r.ok || r.text === undefined) continue;
      const dest = `${WORKSPACE}/${f.path}`;
      const dir = f.path.includes('/') ? dest.slice(0, dest.lastIndexOf('/')) : '';
      if (dir) await toolboxExec(key, id, `mkdir -p "${dir}"`, WORKSPACE, 15).catch(() => {});
      const ok = await toolboxUploadFile(key, id, dest, r.text);
      if (!ok) {
        // fallback: base64 over exec
        const b64 = Buffer.from(r.text, 'utf8').toString('base64');
        await toolboxExec(key, id, `printf '%s' '${b64}' | base64 -d > "${dest}"`, WORKSPACE, 60).catch(() => {});
      }
      total += f.size;
    }
  } catch {
    /* best-effort */
  }
}

const DOWN_SKIP = [/^node_modules\//, /^\.git\//, /^__pycache__\//, /^\.cache\//];
const TEXT_EXT = /\.(txt|md|json|js|jsx|ts|tsx|css|html|htm|xml|yml|yaml|csv|sh|py|c|h|cpp|java|kt|rs|go|toml|ini|env|cfg|log|sql|svg)$/i;
const MAX_DOWN_FILES = 40;

async function syncDown(key: string, id: string, userId: string): Promise<void> {
  try {
    const list = await toolboxExec(
      key,
      id,
      `find ${WORKSPACE} -type f -not -path '*/node_modules/*' -not -path '*/.git/*' -not -path '*/__pycache__/*' -not -path '*/.cache/*' -size -768k -mmin -1440 2>/dev/null | head -60`,
      `/home/${SBX_USER}`,
      45,
    );
    const paths = (list.output || '')
      .split('\n')
      .map((p) => p.trim().slice(WORKSPACE.length + 1))
      .filter((p) => p && !DOWN_SKIP.some((r) => r.test(p)) && TEXT_EXT.test(p))
      .slice(0, MAX_DOWN_FILES);

    for (const p of paths) {
      const text = await toolboxDownloadText(key, id, `${WORKSPACE}/${p}`);
      if (text === null) continue;
      await vmWriteFile(userId, p, text).catch(() => {});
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
  if (daytonaProxyDown()) return { ok: false, output: '', used: false, error: 'proxy down (breaker)' };
  const { key } = await getDaytonaKey();
  if (!key) return { ok: false, output: '', used: false };
  try {
    const s = await ensureSandbox(userId);
    if (!s) return { ok: false, output: '', used: false, error: 'sandbox unavailable' };
    await syncUp(s.key, s.id, userId);
    // Root first: the `sudo su` equivalent runs once per sandbox, then every
    // command below executes as uid 0 — installs, system config, everything.
    const isRoot = await probeRootAccess(s.key, s.id);
    const r = isRoot
      ? await toolboxExec(s.key, s.id, asRootScript(command, WORKSPACE), '/home/daytona', 240)
      : await toolboxExec(s.key, s.id, command, WORKSPACE, 240);
    if (r.error && !r.output) {
      return { ok: false, output: r.output, used: true, error: r.error };
    }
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
export async function daytonaRunCode(userId: string, kind: 'javascript' | 'python', code: string): Promise<DaytonaRunResult> {
  if (daytonaProxyDown()) return { ok: false, output: '', used: false, error: 'proxy down (breaker)' };
  const { key } = await getDaytonaKey();
  if (!key) return { ok: false, output: '', used: false };
  try {
    const s = await ensureSandbox(userId);
    if (!s) return { ok: false, output: '', used: false, error: 'sandbox unavailable' };
    const ext = kind === 'python' ? 'py' : 'js';
    const runner = kind === 'python' ? 'python3' : 'node';
    const target = `${WORKSPACE}/.agent-run-${Date.now()}.${ext}`;
    const ok = await toolboxUploadFile(s.key, s.id, target, code);
    if (!ok) {
      const b64 = Buffer.from(code, 'utf8').toString('base64');
      await toolboxExec(s.key, s.id, `printf '%s' '${b64}' | base64 -d > "${target}"`, WORKSPACE, 60);
    }
    // Root first (sudo su equivalent), then run the uploaded code exactly once.
    const isRoot = await probeRootAccess(s.key, s.id);
    const runCmd = `${runner} "${target}"`;
    const r = isRoot
      ? await toolboxExec(s.key, s.id, asRootScript(runCmd, WORKSPACE), '/home/daytona', 240)
      : await toolboxExec(s.key, s.id, runCmd, WORKSPACE, 240);
    await toolboxExec(s.key, s.id, `rm -f "${target}"`, WORKSPACE, 15).catch(() => {});
    await syncDown(s.key, s.id, userId);
    return { ok: r.ok, output: r.output || '(no output)', used: true, error: r.error };
  } catch (e) {
    return { ok: false, output: '', used: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Keep-alive ping — touches the user's cloud VM so Daytona never counts it
 * idle (even legacy sandboxes that still carry the 15-minute auto-stop).
 * Runs one trivial exec as activity + revives a stopped VM when needed.
 * Called by /api/vm/keepalive (client heartbeat while the app is open) and by
 * the standalone keep-alive script.
 */
export async function daytonaKeepAlive(userId: string): Promise<{ ok: boolean; status?: string; error?: string }> {
  const { key } = await getDaytonaKey();
  if (!key) return { ok: false, error: 'no key' };
  try {
    const s = await ensureSandbox(userId);
    if (!s) return { ok: false, error: 'sandbox unavailable' };
    const r = await toolboxExec(s.key, s.id, 'true', `/home/${SBX_USER}`, 15);
    const status = await daytonaStatus(userId);
    return r.ok || !r.error
      ? { ok: true, status: status ?? undefined }
      : { ok: false, error: r.error, status: status ?? undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Status line for vm_status / the VM panel. */
export async function daytonaStatus(userId: string): Promise<string | null> {
  const { key, source } = await getDaytonaKey();
  if (!key) return null;
  const id = await readSandboxId(userId);
  if (!id) return `cloud VM: Daytona connected (${source} key) — VM is created automatically on first use (2 vCPU / 4 GB RAM / 8 GB disk, root shell)`;
  try {
    const dto = await getSandbox(key, id);
    if (!dto) return `cloud VM: Daytona configured — VM ${id.slice(0, 8)}… (unreachable)`;
    const spec = dto.cpu ? `${dto.cpu} vCPU / ${dto.memory ?? 4} GB RAM / ${dto.disk ?? 8} GB disk` : '4 GB RAM / 8 GB disk';
    return `cloud VM: real Linux machine running — VM ${id.slice(0, 8)}… state ${dto.state ?? 'unknown'} (${spec}, root shell via sudo su — apt/pip/npm installs run as root)`;
  } catch {
    return `cloud VM: Daytona configured — VM ${id.slice(0, 8)}… (status check failed)`;
  }
}
