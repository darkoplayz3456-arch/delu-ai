import { db } from './db';
import { getDaytonaKey, daytonaFetch, toolboxExec, toolboxUploadBinary, getDaytonaSandbox, deleteDaytonaSandboxById, daytonaProxyDown } from './daytona';
import { encryptToken } from './connectors';
import { SUPER_ADMIN_EMAIL } from './admin';

/* ============================================================================
 * K K Cloud — Minecraft hosting engine.
 *
 * Every MC server is a REAL Daytona sandbox (ubuntu, full root) running:
 *   - OpenJDK 21 + PaperMC (vanilla fallback) in a tmux session `mc`
 *   - a playit.gg agent in a tmux session `playit` for public join addresses
 *
 * Provisioning is a RESUMABLE STATE MACHINE driven by detail GETs: each step
 * is idempotent and re-runnable, so a recycled sandbox, a killed serverless
 * invocation or a multi-instance race simply means the next poll replays the
 * same step and continues where it left off. State lives in the DB row.
 * ========================================================================== */

export const MC_DIR = '/opt/kkmc';
export const MC_USER = 'daytona';
/** MC sandboxes use the SMALL general snapshot — resources come from the
 * snapshot itself (Daytona rejects cpu/mem/disk overrides alongside one). */
export const MC_SNAPSHOT_DEFAULT = process.env.DAYTONA_MC_SNAPSHOT || 'daytona-small';
/** Org-wide cap from Daytona ("Total memory limit exceeded. Maximum: 10GiB"). */
export const MC_ORG_MEM_LIMIT_GB = Number(process.env.DAYTONA_ORG_MEM_LIMIT || 10);
export const MC_LABEL = 'kkMc';

export const MC_STATUS = {
  PROVISIONING: 'PROVISIONING',
  RUNNING: 'RUNNING',
  STOPPED: 'STOPPED',
  SUSPENDED: 'SUSPENDED',
  ERROR: 'ERROR',
  DELETED: 'DELETED',
} as const;

export const PROVISION_STEPS = ['create', 'java', 'jar', 'config', 'playit', 'launch', 'tunnel', 'ready'] as const;
export type ProvisionStep = (typeof PROVISION_STEPS)[number];

export const MC_LIMITS = {
  maxTotalServersPerUser: 4,
  maxServersPerUserDefault: 2,
  minSecondsBetweenCreates: 20,
  maxConsoleCommandChars: 200,
  maxAdminExecChars: 4000,
  provisionStepCooldownMs: 2_500,
  tunnelMaxRetries: 40,
};

/** True when this session user is the platform super admin. */
export function isSuperAdminEmail(email: string | null | undefined): boolean {
  return !!email && email.toLowerCase() === SUPER_ADMIN_EMAIL;
}

function logLine(msg: string): string {
  return `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
}

async function appendLog(serverId: string, msg: string): Promise<void> {
  try {
    const s = await db.mcServer.findUnique({ where: { id: serverId }, select: { provisionLog: true } });
    if (!s) return;
    const next = `${s.provisionLog}\n${logLine(msg)}`.split('\n').slice(-120).join('\n');
    await db.mcServer.update({ where: { id: serverId }, data: { provisionLog: next } });
  } catch {
    /* best-effort */
  }
}

export async function mcEvent(serverId: string, kind: string, message: string): Promise<void> {
  try {
    await db.mcEvent.create({ data: { serverId, kind, message: message.slice(0, 500) } });
  } catch {
    /* best-effort */
  }
}

// ---------------- low-level exec (root via passwordless sudo) ----------------

function asRoot(command: string): string {
  const b64 = Buffer.from(command, 'utf8').toString('base64');
  return `echo ${b64} | base64 -d | sudo -n bash`;
}

export interface McExecResult {
  ok: boolean;
  output: string;
  exitCode: number | null;
  error?: string;
}

/** Runs a shell command as ROOT inside the server's Daytona sandbox. */
export async function mcExec(sandboxId: string, command: string, timeoutSec = 240): Promise<McExecResult> {
  if (daytonaProxyDown()) {
    return { ok: false, output: '', exitCode: null, error: 'toolbox proxy down (circuit breaker open)' };
  }
  const { key } = await getDaytonaKey();
  if (!key) return { ok: false, output: '', exitCode: null, error: 'Daytona API key not configured' };
  const r = await toolboxExec(key, sandboxId, asRoot(command), `/home/${MC_USER}`, timeoutSec);
  return { ok: r.ok, output: (r.output ?? '').slice(0, 60_000), exitCode: r.exitCode, error: r.error };
}

/** Creates the Daytona sandbox for an MC server (node region + snapshot aware). */
async function mcCreateSandbox(serverId: string, region: string | undefined, snapshot: string): Promise<{ id: string | null; error?: string }> {
  const { key } = await getDaytonaKey();
  if (!key) return { id: null, error: 'Daytona API key not configured' };
  const body: Record<string, unknown> = {
    snapshot: snapshot || MC_SNAPSHOT_DEFAULT,
    user: MC_USER,
    env: { HOME: `/home/${MC_USER}`, DEBIAN_FRONTEND: 'noninteractive' },
    labels: { kkMc: serverId, kkCloud: 'mc-server' },
    public: true,
    automaticDeletion: false,
    autoStopInterval: 0,
  };
  if (region) body.target = region;
  try {
    const res = await daytonaFetch(key, '/sandbox', {
      method: 'POST',
      timeoutMs: 150_000,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      return { id: null, error: `Daytona create failed (HTTP ${res.status}): ${detail}` };
    }
    let dto: { id?: string; state?: string } | null = null;
    try {
      dto = JSON.parse(await res.text()) as { id?: string; state?: string };
    } catch {
      return { id: null, error: 'Daytona returned an unreadable response' };
    }
    if (!dto?.id) return { id: null, error: 'Daytona did not return a sandbox id' };
    // Wait until running (up to ~60s) before heavy installs.
    for (let i = 0; i < 30; i++) {
      const s = (dto.state ?? '').toLowerCase();
      if (s === 'started' || s === 'running') break;
      if (s.includes('error') || s === 'failed') return { id: dto.id ?? null, error: `sandbox entered state "${s}"` };
      await new Promise((r) => setTimeout(r, 2000));
      const check = await daytonaFetch(key, `/sandbox/${dto.id}`, { timeoutMs: 20_000 }).catch(() => null);
      if (!check || !check.ok) continue;
      try {
        dto = JSON.parse(await check.text()) as { id?: string; state?: string };
      } catch {
        /* keep polling */
      }
    }
    return { id: dto.id ?? null };
  } catch (e) {
    return { id: null, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------- plans ----------------

const DEFAULT_PLANS = [
  {
    slug: 'dirt',
    displayName: 'Dirt',
    blurb: 'Vanilla survival with friends. Perfect starter world.',
    cpu: 1,
    ramMb: 1024,
    diskGb: 8,
    maxPlayers: 8,
    durationDays: 7,
    maxServersPerUser: 1,
    priceLabel: 'Free',
    featuresJson: JSON.stringify(['1 vCPU', '1 GB RAM', '8 GB world storage', '8 players', '7-day renewal', 'playit public join']),
    sort: 1,
  },
  {
    slug: 'stone',
    displayName: 'Stone',
    blurb: 'Room for plugins and bigger builds.',
    cpu: 1,
    ramMb: 2048,
    diskGb: 10,
    maxPlayers: 15,
    durationDays: 14,
    maxServersPerUser: 1,
    priceLabel: 'Free',
    featuresJson: JSON.stringify(['1 vCPU', '2 GB RAM', '10 GB world storage', '15 players', '14-day renewal', 'PaperMC plugins']),
    sort: 2,
  },
  {
    slug: 'iron',
    displayName: 'Iron',
    blurb: 'Modded-lite performance for busy survival servers.',
    cpu: 2,
    ramMb: 3072,
    diskGb: 12,
    maxPlayers: 25,
    durationDays: 21,
    maxServersPerUser: 1,
    priceLabel: 'Free',
    featuresJson: JSON.stringify(['2 vCPU', '3 GB RAM', '12 GB world storage', '25 players', '21-day renewal', 'PaperMC plugins']),
    sort: 3,
  },
  {
    slug: 'diamond',
    displayName: 'Diamond',
    blurb: 'The biggest box on the fleet. Full 4 GB Java heap.',
    cpu: 2,
    ramMb: 4096,
    diskGb: 16,
    maxPlayers: 40,
    durationDays: 30,
    maxServersPerUser: 1,
    priceLabel: 'Free',
    featuresJson: JSON.stringify(['2 vCPU', '4 GB RAM', '16 GB world storage', '40 players', '30-day renewal', 'Priority scheduling']),
    sort: 4,
  },
] as const;

export async function ensureMcPlans(): Promise<void> {
  await ensureMcNodes();
  try {
    const count = await db.mcPlan.count();
    if (count > 0) return;
    for (const p of DEFAULT_PLANS) {
      await db.mcPlan.create({ data: { ...p } }).catch(() => {});
    }
  } catch {
    /* seeding is best-effort */
  }
}

/** Seeds the default node pool once: the small general snapshot (fits the
 * org's remaining budget next to the agent sandbox) and the medium one for
 * bigger tiers once the org headroom allows. */
export async function ensureMcNodes(): Promise<void> {
  try {
    const count = await db.mcNode.count();
    if (count > 0) return;
    await db.mcNode.create({
      data: {
        name: 'auto-small',
        region: '',
        snapshot: process.env.DAYTONA_MC_SNAPSHOT || 'daytona-small',
        capacity: 4,
        status: 'ACTIVE',
        note: 'General 1 vCPU / 1 GiB pool — schedules Dirt tiers within the org 10 GiB budget.',
      },
    }).catch(() => {});
    await db.mcNode.create({
      data: {
        name: 'auto-medium',
        region: '',
        snapshot: 'daytona-medium',
        capacity: 2,
        status: 'ACTIVE',
        note: '2 vCPU / 4 GiB pool for Stone and above — requires free org headroom.',
      },
    }).catch(() => {});
  } catch {
    /* best-effort */
  }
}

// ---------------- node scheduling ----------------

interface SnapshotInfo {
  name: string;
  memMB: number;
  cpu: number;
  diskGB: number;
}

let snapshotCache: { at: number; list: SnapshotInfo[] } | null = null;

/** Org snapshot catalog (resources live on the snapshot, not the create call). */
export async function listMcSnapshots(): Promise<SnapshotInfo[]> {
  if (snapshotCache && Date.now() - snapshotCache.at < 120_000) return snapshotCache.list;
  const { key } = await getDaytonaKey();
  if (!key) return [];
  try {
    const res = await daytonaFetch(key, '/snapshots', { timeoutMs: 20_000 });
    if (!res.ok) return snapshotCache?.list ?? [];
    const dto = (await res.json().catch(() => null)) as { items?: Array<{ name?: string; cpu?: number; mem?: number; disk?: number; state?: string }> } | null;
    const list = (dto?.items ?? [])
      .filter((s) => (s.state ?? 'active') === 'active' && !!s.name)
      .map((s) => ({ name: s.name as string, memMB: Math.round((s.mem ?? 1) * 1024), cpu: s.cpu ?? 1, diskGB: s.disk ?? 8 }));
    snapshotCache = { at: Date.now(), list };
    return list;
  } catch {
    return snapshotCache?.list ?? [];
  }
}

async function findSnapshot(name: string): Promise<SnapshotInfo | null> {
  const list = await listMcSnapshots();
  return list.find((s) => s.name === name) ?? null;
}

/** Memory currently committed by RUNNING org sandboxes (GiB). */
async function orgMemoryUsedGb(): Promise<number> {
  const { key } = await getDaytonaKey();
  if (!key) return 0;
  try {
    const res = await daytonaFetch(key, '/sandbox', { timeoutMs: 20_000 });
    if (!res.ok) return 0;
    const dto = (await res.json().catch(() => null)) as { items?: Array<{ state?: string; memory?: number }> } | null;
    const live = new Set(['started', 'running', 'creating', 'pending', 'restoring', 'starting']);
    return (dto?.items ?? []).filter((s) => live.has((s.state ?? '').toLowerCase())).reduce((acc, s) => acc + (s.memory ?? 0), 0);
  } catch {
    return 0;
  }
}

/** Java heap a plan actually gets on a snapshot (leaves ~300MB for the OS). */
function heapFor(snapMemMB: number, planRamMb: number): number {
  return Math.min(planRamMb, Math.max(512, snapMemMB - 300));
}

/** Picks an ACTIVE node whose snapshot can host the plan within the org budget. */
async function pickNode(planRamMb: number): Promise<{ id: string; region: string; snapshot: string; memMB: number } | { error: string }> {
  try {
    const [nodes, usedGb] = await Promise.all([
      db.mcNode.findMany({
        where: { status: 'ACTIVE' },
        include: { _count: { select: { servers: { where: { status: { in: ['PROVISIONING', 'RUNNING', 'STOPPED'] } } } } } },
        orderBy: { createdAt: 'asc' },
      }),
      orgMemoryUsedGb(),
    ]);
    const candidates = nodes
      .filter((n) => n._count.servers < n.capacity)
      .sort((a, b) => a._count.servers - b._count.servers);
    const reasons: string[] = [];
    for (const node of candidates) {
      const snapshotName = node.snapshot || MC_SNAPSHOT_DEFAULT;
      const snap = await findSnapshot(snapshotName);
      if (!snap) {
        reasons.push(`node ${node.name}: snapshot "${snapshotName}" not found in org`);
        continue;
      }
      const heap = heapFor(snap.memMB, planRamMb);
      if (heap < 600 || heap < Math.min(planRamMb * 0.35, 819)) {
        reasons.push(`node ${node.name}: snapshot ${snapshotName} too small for ${(planRamMb / 1024).toFixed(1)}GB tier (heap ${heap}MB)`);
        continue;
      }
      if (usedGb + snap.memMB / 1024 > MC_ORG_MEM_LIMIT_GB) {
        reasons.push(`node ${node.name}: org memory budget exhausted (${usedGb.toFixed(1)}GiB used + ${snap.memMB / 1024}GiB needed > ${MC_ORG_MEM_LIMIT_GB}GiB cap)`);
        continue;
      }
      return { id: node.id, region: node.region || '', snapshot: snapshotName, memMB: snap.memMB };
    }
    if (candidates.length === 0) {
      return { error: 'No ACTIVE nodes in the fleet — ask the admin to add one' };
    }
    return { error: `Fleet full or no node fits this tier: ${reasons.slice(0, 2).join('; ')}` };
  } catch (e) {
    return { error: `node scheduling failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Resolves the heap for a server from its assigned node's snapshot. */
async function resolveHeap(server: { nodeId: string | null }, planRamMb: number): Promise<number> {
  let snapshotName = MC_SNAPSHOT_DEFAULT;
  if (server.nodeId) {
    const node = await db.mcNode.findUnique({ where: { id: server.nodeId }, select: { snapshot: true } });
    if (node?.snapshot) snapshotName = node.snapshot;
  }
  const snap = await findSnapshot(snapshotName);
  return heapFor(snap?.memMB ?? 1024, planRamMb);
}

// ---------------- provisioning state machine ----------------

interface StepOutcome {
  status: 'ok' | 'retry' | 'fail';
  message: string;
}

function propertiesFor(server: { name: string; motd: string; onlineMode: boolean; mcPort: number; maxPlayers: number }): string {
  return [
    `# K K Cloud managed Minecraft server (${server.name})`,
    `server-port=${server.mcPort}`,
    `query.port=${server.mcPort}`,
    `motd=${(server.motd || 'Powered by K K Cloud').replace(/\n/g, ' ').slice(0, 59)}`,
    `max-players=${server.maxPlayers}`,
    `online-mode=${server.onlineMode ? 'true' : 'false'}`,
    'view-distance=8',
    'simulation-distance=6',
    'spawn-protection=0',
    'white-list=false',
    'enable-rcon=false',
    'enforce-secure-profile=false',
    'difficulty=normal',
    'gamemode=survival',
    'level-type=minecraft\\:normal',
    'spawn-monsters=true',
    '',
  ].join('\n');
}

function javaFlags(ramMb: number): string {
  return [
    `-Xms${Math.min(512, ramMb)}M`,
    `-Xmx${ramMb}M`,
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:+AlwaysPreTouch',
    '-XX:G1NewSizePercent=30',
    '-XX:G1MaxNewSizePercent=40',
    '-XX:G1HeapRegionSize=8M',
    '-XX:G1ReservePercent=20',
    '-XX:InitiatingHeapOccupancyPercent=15',
    '-Dusing.aikars.flags=https://mcflags.emc.gs',
    '-Daikars.new.flags=true',
  ].join(' ');
}

async function stepCreate(server: {
  id: string;
  sandboxId: string | null;
  region: string | null;
  nodeId: string | null;
  name: string;
  plan: { maxPlayers: number; ramMb: number };
}): Promise<StepOutcome> {
  if (server.sandboxId) {
    const dto = await getDaytonaSandbox(server.sandboxId);
    if (dto?.id) {
      const state = (dto.state ?? '').toLowerCase();
      if (state === 'started' || state === 'running') return { status: 'ok', message: 'sandbox alive' };
      // stopped/archived: start it
      const { key } = await getDaytonaKey();
      if (key) {
        await daytonaFetch(key, `/sandbox/${server.sandboxId}/start`, { method: 'POST', timeoutMs: 90_000 }).catch(() => {});
        for (let i = 0; i < 20; i++) {
          const after = await getDaytonaSandbox(server.sandboxId);
          const s = (after?.state ?? '').toLowerCase();
          if (s === 'started' || s === 'running') return { status: 'ok', message: 'existing sandbox restarted' };
          if (s.includes('error') || s === 'failed') break;
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
      return { status: 'retry', message: 'waiting for existing sandbox to start' };
    }
    // Sandbox was recycled/deleted by Daytona — drop the dead id and recreate.
    await appendLog(server.id, `sandbox ${server.sandboxId} no longer exists (recycled) — recreating`);
    await db.mcServer.update({ where: { id: server.id }, data: { sandboxId: null, tunnelAddress: null, tunnelClaimUrl: null } });
  }

  // Fresh scheduling — the previous node assignment is only kept if it still fits.
  const picked = await pickNode(server.plan.ramMb);
  if ('error' in picked) return { status: 'fail', message: picked.error };
  const region = picked.region || server.region || undefined;
  const created = await mcCreateSandbox(server.id, region, picked.snapshot);
  if (!created.id) return { status: 'fail', message: created.error || 'sandbox create failed' };
  await db.mcServer.update({
    where: { id: server.id },
    data: { sandboxId: created.id, nodeId: picked.id, region: region ?? null },
  });
  await mcEvent(server.id, 'provision', `Daytona sandbox ${created.id} created on node ${picked.id} (snapshot ${picked.snapshot})`);
  return { status: 'ok', message: `sandbox ${created.id} created on ${picked.snapshot}` };
}

async function stepJava(server: { id: string; sandboxId: string | null }): Promise<StepOutcome> {
  if (!server.sandboxId) return { status: 'fail', message: 'no sandbox id (create step missing)' };
  // Minecraft 26.x requires Java 25+ — probe first, install when missing.
  const probe = await mcExec(server.sandboxId, 'java -version 2>&1 | head -1; which tmux curl || true', 30);
  const javaOk = probe.output.includes('version "25');
  const toolsOk = (probe.output.match(/\/(tmux|curl)/g) ?? []).length >= 2;
  if (javaOk && toolsOk) return { status: 'ok', message: 'java 25 + tooling already present' };
  const install = await mcExec(
    server.sandboxId,
    'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq 2>&1 | tail -1; apt-get install -y -qq openjdk-25-jre-headless tmux curl ca-certificates 2>&1 | tail -2; java -version 2>&1 | head -1',
    420,
  );
  if (!install.ok || !install.output.includes('version "25')) {
    return { status: 'fail', message: `java 25 install failed: ${(install.error || install.output).slice(0, 300)}` };
  }
  return { status: 'ok', message: 'installed OpenJDK 25 + tmux' };
}

interface JarCandidate {
  kind: string;
  version: string;
  url: string;
}

/**
 * Resolves the newest stable PaperMC build via the fill v3 API from the APP
 * runtime — Mojang/PaperMC CDNs reset datacenter connections from INSIDE
 * Daytona sandboxes, but the app runtime and GitHub egress work fine.
 */
async function resolveJarServerSide(): Promise<JarCandidate | null> {
  const j = async <T>(url: string): Promise<T | null> => {
    try {
      const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'KKCloud-MC/1.0' }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) return null;
      return (await r.json()) as T;
    } catch {
      return null;
    }
  };

  // 1) PaperMC fill v3 — newest family, newest non-rc/pre version, latest build.
  interface FillProject { versions?: Record<string, string[]> }
  const proj = await j<FillProject>('https://fill.papermc.io/v3/projects/paper');
  if (proj?.versions) {
    const families = Object.keys(proj.versions).sort((a, b) => {
      const na = parseFloat(a) || 0;
      const nb = parseFloat(b) || 0;
      return nb - na;
    });
    for (const fam of families.slice(0, 2)) {
      const versions = proj.versions[fam] ?? [];
      const stable = versions.find((v) => !/rc|pre|snapshot/i.test(v));
      if (!stable) continue;
      interface FillBuild { id?: number; downloads?: { 'server:default'?: { url?: string; size?: number } } }
      const build = await j<FillBuild>(`https://fill.papermc.io/v3/projects/paper/versions/${stable}/builds/latest`);
      const url = build?.downloads?.['server:default']?.url;
      if (url) return { kind: 'paper', version: stable, url };
    }
  }

  // 2) Vanilla piston-meta fallback.
  interface Manifest { latest?: { release?: string }; versions?: Array<{ id: string; type: string; url: string }> }
  interface MetaVersion { downloads?: { server?: { url?: string } } }
  const m = await j<Manifest>('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
  const release = m?.latest?.release;
  if (m && release) {
    const entry = m.versions?.find((v) => v.id === release);
    if (entry) {
      const mv = await j<MetaVersion>(entry.url);
      const url = mv?.downloads?.server?.url;
      if (url) return { kind: 'vanilla', version: release, url };
    }
  }
  return null;
}

async function stepJar(server: { id: string; sandboxId: string | null }): Promise<StepOutcome> {
  if (!server.sandboxId) return { status: 'fail', message: 'no sandbox id' };
  const probe = await mcExec(server.sandboxId, `test -s ${MC_DIR}/server.jar && stat -c%s ${MC_DIR}/server.jar || true`, 20);
  if (probe.ok && parseInt(probe.output.trim(), 10) > 5_000_000) {
    return { status: 'ok', message: 'server jar already present' };
  }

  // Resolve from the app runtime (sandbox egress to Mojang/Paper CDN is blocked).
  const jar = await resolveJarServerSide();
  if (!jar) return { status: 'retry', message: 'jar resolution failed — will retry' };

  let buf: ArrayBuffer;
  try {
    const res = await fetch(jar.url, { signal: AbortSignal.timeout(280_000) });
    if (!res.ok) return { status: 'retry', message: `jar download HTTP ${res.status} — will retry` };
    buf = await res.arrayBuffer();
  } catch (e) {
    return { status: 'retry', message: `jar download failed (${e instanceof Error ? e.message.slice(0, 120) : 'network'}) — will retry` };
  }
  if (buf.byteLength < 5_000_000) {
    return { status: 'retry', message: `jar download suspiciously small (${buf.byteLength}B) — will retry` };
  }

  const { key } = await getDaytonaKey();
  if (!key) return { status: 'fail', message: 'Daytona API key missing' };
  const staged = `/home/${MC_USER}/.mc-server.jar.upload`;
  const up = await toolboxUploadBinary(key, server.sandboxId, staged, buf);
  if (!up.ok) return { status: 'retry', message: `jar upload failed (${up.error ?? 'unknown'}) — will retry` };

  const install = await mcExec(
    server.sandboxId,
    `mkdir -p ${MC_DIR} && mv ${staged} ${MC_DIR}/server.jar && chown daytona:daytona ${MC_DIR}/server.jar && echo JAR_OK $(stat -c%s ${MC_DIR}/server.jar)`,
    60,
  );
  if (!install.ok || !install.output.includes('JAR_OK')) {
    return { status: 'retry', message: `jar install failed (${(install.error || install.output.slice(0, 140)).slice(0, 140)}) — will retry` };
  }
  await db.mcServer.update({ where: { id: server.id }, data: { version: `${jar.kind}-${jar.version}` } });
  await appendLog(server.id, `server jar staged from app runtime: ${jar.kind} ${jar.version} (${(buf.byteLength / 1e6).toFixed(1)}MB)`);
  return { status: 'ok', message: `installed ${jar.kind} ${jar.version}` };
}

async function stepConfig(server: {
  id: string;
  sandboxId: string | null;
  nodeId: string | null;
  name: string;
  motd: string;
  onlineMode: boolean;
  mcPort: number;
  plan: { maxPlayers: number; ramMb: number };
}): Promise<StepOutcome> {
  if (!server.sandboxId) return { status: 'fail', message: 'no sandbox id' };
  const heapMb = await resolveHeap(server, server.plan.ramMb);
  const props = propertiesFor({
    name: server.name,
    motd: server.motd,
    onlineMode: server.onlineMode,
    mcPort: server.mcPort,
    maxPlayers: server.plan.maxPlayers,
  });
  const startSh = `#!/usr/bin/env bash
cd ${MC_DIR}
JAVA_BIN=$(command -v java)
for c in /usr/lib/jvm/java-25-openjdk-*/bin/java /usr/lib/jvm/java-25-openjdk-*-amd64/bin/java; do
  [ -x "$c" ] && JAVA_BIN="$c" && break
done
exec "$JAVA_BIN" ${javaFlags(heapMb)} -jar server.jar nogui
`;
  const playitSh = `#!/usr/bin/env bash
cd ${MC_DIR}
if [ -s .playit-secret ]; then
  exec ./playit --secret_key "$(cat .playit-secret)"
else
  exec ./playit
fi
`;
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
  const script = [
    `mkdir -p ${MC_DIR}`,
    `echo '${b64(props)}' | base64 -d > ${MC_DIR}/eula.txt && printf 'eula=true\\n' > ${MC_DIR}/eula.txt`,
    `echo '${b64(props)}' | base64 -d > ${MC_DIR}/server.properties`,
    `echo '${b64(startSh)}' | base64 -d > ${MC_DIR}/start.sh && chmod +x ${MC_DIR}/start.sh`,
    `echo '${b64(playitSh)}' | base64 -d > ${MC_DIR}/playit-run.sh && chmod +x ${MC_DIR}/playit-run.sh`,
    `echo CONFIG_OK`,
  ].join(' && ');
  const r = await mcExec(server.sandboxId, script, 60);
  if (!r.ok || !r.output.includes('CONFIG_OK')) {
    return { status: 'fail', message: `config write failed: ${r.error || r.output.slice(0, 200)}` };
  }
  return { status: 'ok', message: 'eula + server.properties + start scripts written' };
}

async function stepPlayit(server: { id: string; sandboxId: string | null }): Promise<StepOutcome> {
  if (!server.sandboxId) return { status: 'fail', message: 'no sandbox id' };
  // 1. Binary present?
  const bin = await mcExec(server.sandboxId, `test -x ${MC_DIR}/playit && echo BIN_OK || true`, 20);
  if (!bin.output.includes('BIN_OK')) {
    const dl = await mcExec(
      server.sandboxId,
      `mkdir -p ${MC_DIR} && curl -fsSL --retry 2 -o ${MC_DIR}/playit.tmp 'https://github.com/playit-cloud/playit-agent/releases/latest/download/playit-linux-amd64' && mv ${MC_DIR}/playit.tmp ${MC_DIR}/playit && chmod +x ${MC_DIR}/playit && ${MC_DIR}/playit --version 2>&1 | head -1 || echo PLAYIT_DL_FAIL`,
      240,
    );
    if (!dl.output.includes('PLAYIT_DL_FAIL') && dl.ok) {
      // version line printed — fine
    } else {
      return { status: 'retry', message: `playit download failed (${(dl.error || dl.output.slice(0, 140)).slice(0, 140)}) — will retry` };
    }
  }
  // 2. Session running?
  const sess = await mcExec(server.sandboxId, 'tmux has-session -t playit 2>/dev/null && echo SESS_OK || true', 20);
  if (!sess.output.includes('SESS_OK')) {
    const start = await mcExec(
      server.sandboxId,
      `tmux new-session -d -s playit '${MC_DIR}/playit-run.sh 2>&1 | tee -a ${MC_DIR}/playit.log' && sleep 2 && echo STARTED`,
      40,
    );
    if (!start.output.includes('STARTED')) {
      return { status: 'retry', message: `playit start failed (${(start.error || start.output.slice(0, 140)).slice(0, 140)}) — will retry` };
    }
  }
  await new Promise((r) => setTimeout(r, 3000));
  // 3. Claim URL visible yet?
  const pane = await mcExec(server.sandboxId, `tmux capture-pane -t playit -p -S -200 2>/dev/null || cat ${MC_DIR}/playit.log 2>/dev/null || true`, 20);
  const claim = pane.output.match(/https:\/\/playit\.gg\/claim\/[A-Za-z0-9]+/)?.[0];
  if (claim) {
    await db.mcServer.update({ where: { id: server.id }, data: { tunnelClaimUrl: claim } });
    return { status: 'ok', message: `playit agent online — claim tunnel at ${claim}` };
  }
  const secret = await db.mcServer.findUnique({ where: { id: server.id }, select: { playitSecretEnc: true } });
  if (secret?.playitSecretEnc) {
    return { status: 'ok', message: 'playit agent restarted with saved secret — waiting for tunnel address' };
  }
  return { status: 'ok', message: 'playit agent started — waiting for claim url / tunnel' };
}

async function stepLaunch(server: { id: string; sandboxId: string | null }): Promise<StepOutcome> {
  if (!server.sandboxId) return { status: 'fail', message: 'no sandbox id' };
  const sess = await mcExec(server.sandboxId, 'tmux has-session -t mc 2>/dev/null && echo SESS_OK || true', 20);
  if (!sess.output.includes('SESS_OK')) {
    const start = await mcExec(
      server.sandboxId,
      `tmux new-session -d -s mc '${MC_DIR}/start.sh 2>&1 | tee -a ${MC_DIR}/mc.log' && echo LAUNCHED`,
      40,
    );
    if (!start.output.includes('LAUNCHED')) {
      return { status: 'retry', message: `mc launch failed (${(start.error || start.output.slice(0, 140)).slice(0, 140)}) — will retry` };
    }
    await db.mcServer.update({ where: { id: server.id }, data: { status: MC_STATUS.PROVISIONING, statusMessage: 'server starting…' } });
    return { status: 'retry', message: 'minecraft launching — waiting for Done' };
  }
  const log = await mcExec(server.sandboxId, `tail -c 4000 ${MC_DIR}/mc.log 2>/dev/null || tmux capture-pane -t mc -p -S -80 2>/dev/null || true`, 20);
  if (/Done \(/.test(log.output)) {
    await db.mcServer.update({ where: { id: server.id }, data: { status: MC_STATUS.RUNNING, statusMessage: 'Server is live', errorMsg: null } });
    await mcEvent(server.id, 'start', 'Minecraft server booted (Done)');
    return { status: 'ok', message: 'minecraft server is LIVE' };
  }
  if (/Exception|FAILED to bind|crash report/i.test(log.output)) {
    return { status: 'fail', message: `minecraft failed to start: ${log.output.split('\n').filter((l) => /Exception|FAILED|crash/i.test(l)).slice(0, 2).join(' | ').slice(0, 280)}` };
  }
  return { status: 'retry', message: 'waiting for minecraft to finish booting' };
}

async function stepTunnel(server: { id: string; sandboxId: string | null }): Promise<StepOutcome> {
  if (!server.sandboxId) return { status: 'fail', message: 'no sandbox id' };
  const pane = await mcExec(server.sandboxId, `tmux capture-pane -t playit -p -S -400 2>/dev/null || cat ${MC_DIR}/playit.log 2>/dev/null || true`, 20);
  const out = pane.output;
  const claim = out.match(/https:\/\/playit\.gg\/claim\/[A-Za-z0-9]+/)?.[0];
  if (claim) await db.mcServer.update({ where: { id: server.id }, data: { tunnelClaimUrl: claim } });
  // Assigned join address: playit prints e.g. `... some-id.ply.gg:PORT` or an IP:PORT mapping.
  const addr = out.match(/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:ply\.gg|playit\.gg):\d{2,5})/i)?.[1]
    ?? out.match(/\b(\d{1,3}(?:\.\d{1,3}){3}:\d{2,5})\b/)?.[1];
  if (addr) {
    await db.mcServer.update({ where: { id: server.id }, data: { tunnelAddress: addr, status: MC_STATUS.RUNNING, provisionStep: 'ready', statusMessage: 'Server is live' } });
    await mcEvent(server.id, 'tunnel', `public join address assigned: ${addr}`);
    await appendLog(server.id, `tunnel ready — players join ${addr}`);
    return { status: 'ok', message: `tunnel live: ${addr}` };
  }
  // Persist the agent secret so future sandboxes re-attach without re-claiming.
  if (claim) {
    const grab = await mcExec(
      server.sandboxId,
      `for f in ~/.config/playit/playit.cfg ~/.config/playit/playit.yml /etc/playit/playit.ini ~/.playit/playit.secret ${MC_DIR}/.playit-secret; do [ -s "$f" ] && grep -aoE '(secret_key|secret)[: =]+[A-Za-z0-9._-]+' "$f" | head -1 && break; done || true`,
      20,
    );
    const secretLine = grab.output.match(/(?:secret_key|secret)[: =]+([A-Za-z0-9._-]{20,})/)?.[1];
    if (secretLine) {
      await db.mcServer.update({ where: { id: server.id }, data: { playitSecretEnc: encryptToken(secretLine) } });
      await appendLog(server.id, 'saved playit agent secret for auto re-attach');
    }
    const s = await db.mcServer.findUnique({ where: { id: server.id }, select: { createdAt: true } });
    const waitedMs = s ? Date.now() - s.createdAt.getTime() : 0;
    if (waitedMs > 8 * 60_000) {
      await db.mcServer.update({ where: { id: server.id }, data: { status: MC_STATUS.RUNNING, provisionStep: 'ready', statusMessage: 'Live (tunnel pending claim)' } });
      await mcEvent(server.id, 'tunnel', 'server live; tunnel still unclaimed — user must open the claim URL');
      return { status: 'ok', message: 'server live — tunnel awaiting user claim (claim url shown in dashboard)' };
    }
  }
  return { status: 'retry', message: claim ? 'waiting for tunnel claim + address assignment' : 'waiting for playit to come online' };
}

const STEP_FNS: Record<Exclude<ProvisionStep, 'ready'>, (s: never) => Promise<StepOutcome>> = {
  create: stepCreate,
  java: stepJava,
  jar: stepJar,
  config: stepConfig,
  playit: stepPlayit,
  launch: stepLaunch,
  tunnel: stepTunnel,
} as unknown as Record<Exclude<ProvisionStep, 'ready'>, (s: never) => Promise<StepOutcome>>;

const inFlight = new Set<string>();

/**
 * Advances one provisioning step for a server (fire-and-forget). Safe to call
 * on every detail poll: in-flight + recency guards prevent double execution,
 * and every step is idempotent so cross-instance replays are harmless.
 */
export function kickProvision(serverId: string): void {
  if (inFlight.has(serverId)) return;
  inFlight.add(serverId);
  void (async () => {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const server = await db.mcServer.findUnique({
          where: { id: serverId },
          include: { plan: { select: { maxPlayers: true, ramMb: true } } },
        });
        if (!server || server.status !== MC_STATUS.PROVISIONING) return;
        const step = server.provisionStep as ProvisionStep;
        if (step === 'ready') return;
        // recency guard — another instance may be mid-step
        if (Date.now() - server.provisionAt.getTime() < MC_LIMITS.provisionStepCooldownMs && attempt === 0) {
          await new Promise((r) => setTimeout(r, MC_LIMITS.provisionStepCooldownMs));
          const fresh = await db.mcServer.findUnique({ where: { id: serverId }, select: { provisionAt: true, status: true } });
          if (!fresh || fresh.status !== MC_STATUS.PROVISIONING) return;
          if (Date.now() - fresh.provisionAt.getTime() < MC_LIMITS.provisionStepCooldownMs) return;
        }
        await db.mcServer.update({ where: { id: serverId }, data: { provisionAt: new Date() } });
        const fn = STEP_FNS[step] as unknown as (s: typeof server) => Promise<StepOutcome>;
        let outcome: StepOutcome;
        try {
          outcome = await fn(server);
        } catch (e) {
          outcome = { status: 'retry', message: `step error: ${e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200)}` };
        }
        await appendLog(serverId, `[${step}] ${outcome.message}`);
        if (outcome.status === 'fail') {
          await db.mcServer.update({
            where: { id: serverId },
            data: { status: MC_STATUS.ERROR, statusMessage: outcome.message.slice(0, 300), errorMsg: outcome.message.slice(0, 500) },
          });
          await mcEvent(serverId, 'error', `provision failed at ${step}: ${outcome.message.slice(0, 300)}`);
          return;
        }
        if (outcome.status === 'ok') {
          const nextIdx = PROVISION_STEPS.indexOf(step) + 1;
          const next = PROVISION_STEPS[Math.min(nextIdx, PROVISION_STEPS.length - 1)];
          await db.mcServer.update({
            where: { id: serverId },
            data: { provisionStep: next, provisionAt: new Date(), ...(next !== 'ready' ? { statusMessage: `provisioning: ${next}` } : {}) },
          });
          if (next === 'ready') {
            await db.mcServer.update({ where: { id: serverId }, data: { status: MC_STATUS.RUNNING, statusMessage: 'Server is live' } });
            await mcEvent(serverId, 'provision', 'provisioning complete');
          }
          continue; // fast path — immediately try the next step
        }
        // retry → stop; the next poll kicks us again
        return;
      }
    } catch (e) {
      console.log(`[mc] provision kick failed for ${serverId}: ${e instanceof Error ? e.message : e}`);
    } finally {
      inFlight.delete(serverId);
    }
  })();
}

// ---------------- lifecycle ----------------

export async function startServer(serverId: string): Promise<{ ok: boolean; error?: string }> {
  const server = await db.mcServer.findUnique({ where: { id: serverId }, include: { plan: { select: { ramMb: true, maxPlayers: true } } } });
  if (!server) return { ok: false, error: 'server not found' };
  if (server.adminLocked) return { ok: false, error: 'server locked by an administrator' };
  if (server.status === MC_STATUS.SUSPENDED) return { ok: false, error: 'server suspended — contact support' };

  // Sandbox gone (recycled) → resume provisioning from the create step.
  if (server.sandboxId) {
    const dto = await getDaytonaSandbox(server.sandboxId);
    if (!dto?.id) {
      await db.mcServer.update({
        where: { id: serverId },
        data: { status: MC_STATUS.PROVISIONING, provisionStep: 'create', sandboxId: null, statusMessage: 're-provisioning after sandbox recycle' },
      });
      await mcEvent(serverId, 'provision', 'sandbox missing — resuming provisioning');
      kickProvision(serverId);
      return { ok: true };
    }
  } else {
    await db.mcServer.update({ where: { id: serverId }, data: { status: MC_STATUS.PROVISIONING, provisionStep: 'create', statusMessage: 'provisioning…' } });
    kickProvision(serverId);
    return { ok: true };
  }

  await db.mcServer.update({ where: { id: serverId }, data: { status: MC_STATUS.PROVISIONING, provisionStep: 'launch', statusMessage: 'starting server…' } });
  kickProvision(serverId);
  return { ok: true };
}

export async function stopServer(serverId: string): Promise<{ ok: boolean; error?: string }> {
  const server = await db.mcServer.findUnique({ where: { id: serverId } });
  if (!server?.sandboxId) return { ok: false, error: 'no sandbox' };
  await mcExec(server.sandboxId, 'tmux send-keys -t mc C-c 2>/dev/null; sleep 2; tmux kill-session -t mc 2>/dev/null; tmux kill-session -t playit 2>/dev/null; echo STOPPED', 40);
  await db.mcServer.update({ where: { id: serverId }, data: { status: MC_STATUS.STOPPED, statusMessage: 'stopped' } });
  await mcEvent(serverId, 'stop', 'server stopped');
  return { ok: true };
}

export async function restartServer(serverId: string): Promise<{ ok: boolean; error?: string }> {
  await stopServer(serverId);
  await db.mcServer.update({ where: { id: serverId }, data: { status: MC_STATUS.PROVISIONING, provisionStep: 'launch', statusMessage: 'restarting…' } });
  kickProvision(serverId);
  return { ok: true };
}

export async function deleteServer(serverId: string): Promise<{ ok: boolean; error?: string }> {
  const server = await db.mcServer.findUnique({ where: { id: serverId } });
  if (!server) return { ok: false, error: 'not found' };
  if (server.sandboxId) {
    await deleteDaytonaSandboxById(server.sandboxId).catch(() => {});
  }
  await mcEvent(serverId, 'delete', 'server deleted');
  await db.mcServer.delete({ where: { id: serverId } }).catch(() => {});
  return { ok: true };
}

export async function renewServer(serverId: string, byAdmin = false): Promise<{ ok: boolean; error?: string; expiresAt?: Date }> {
  const server = await db.mcServer.findUnique({ where: { id: serverId }, include: { plan: { select: { durationDays: true } } } });
  if (!server) return { ok: false, error: 'not found' };
  const base = server.expiresAt.getTime() > Date.now() ? server.expiresAt : new Date();
  const expiresAt = new Date(base.getTime() + server.plan.durationDays * 24 * 3600_000);
  await db.mcServer.update({
    where: { id: serverId },
    data: { expiresAt, lastRenewedAt: new Date(), renewalCount: { increment: 1 }, ...(server.status === MC_STATUS.SUSPENDED && !server.adminLocked ? { status: MC_STATUS.STOPPED, statusMessage: 'renewed — start to boot' } : {}) },
  });
  await mcEvent(serverId, 'renew', `renewed for ${server.plan.durationDays} days${byAdmin ? ' (by admin)' : ''} → expires ${expiresAt.toISOString().slice(0, 10)}`);
  return { ok: true, expiresAt };
}

export async function setServerFlags(
  serverId: string,
  patch: { onlineMode?: boolean; motd?: string; autoRenew?: boolean },
): Promise<{ ok: boolean; error?: string }> {
  const server = await db.mcServer.findUnique({ where: { id: serverId } });
  if (!server) return { ok: false, error: 'not found' };
  const data: Record<string, unknown> = {};
  if (patch.onlineMode !== undefined) data.onlineMode = patch.onlineMode;
  if (patch.motd !== undefined) data.motd = patch.motd.slice(0, 59);
  if (patch.autoRenew !== undefined) data.autoRenew = patch.autoRenew;
  await db.mcServer.update({ where: { id: serverId }, data });
  if (server.sandboxId && (patch.onlineMode !== undefined || patch.motd !== undefined)) {
    const fresh = await db.mcServer.findUnique({ where: { id: serverId }, include: { plan: { select: { maxPlayers: true } } } });
    if (fresh) {
      const b64 = Buffer.from(
        propertiesFor({
          name: fresh.name,
          motd: fresh.motd,
          onlineMode: fresh.onlineMode,
          mcPort: fresh.mcPort,
          maxPlayers: fresh.plan.maxPlayers,
        }),
        'utf8',
      ).toString('base64');
      await mcExec(server.sandboxId, `echo '${b64}' | base64 -d > ${MC_DIR}/server.properties && echo PROPS_OK`, 30);
    }
  }
  return { ok: true };
}

// ---------------- status sync + expiry sweep ----------------

export interface SyncResult {
  status: string;
  statusMessage: string | null;
  changed: boolean;
}

const syncThrottle = new Map<string, number>();

/** Syncs DB status with reality (sandbox state, tmux sessions) + expiry sweep. */
export async function syncServer(serverId: string, force = false): Promise<SyncResult> {
  const now = Date.now();
  if (!force) {
    const last = syncThrottle.get(serverId) ?? 0;
    if (now - last < 4_000) {
      const s = await db.mcServer.findUnique({ where: { id: serverId }, select: { status: true, statusMessage: true } });
      return { status: s?.status ?? 'UNKNOWN', statusMessage: s?.statusMessage ?? null, changed: false };
    }
    syncThrottle.set(serverId, now);
  }
  const server = await db.mcServer.findUnique({ where: { id: serverId } });
  if (!server) return { status: 'DELETED', statusMessage: null, changed: true };

  // 1. expiry sweep
  if (server.status !== MC_STATUS.PROVISIONING && server.status !== MC_STATUS.DELETED && server.expiresAt.getTime() < now) {
    if (server.autoRenew) {
      await renewServer(serverId);
      await appendLog(serverId, 'auto-renewed (plan cycle elapsed)');
    } else {
      if (server.sandboxId && server.status === MC_STATUS.RUNNING) await stopServer(serverId);
      await db.mcServer.update({ where: { id: serverId }, data: { status: MC_STATUS.SUSPENDED, statusMessage: 'plan expired — renew to reactivate' } });
      await mcEvent(serverId, 'expire', 'plan expired — server suspended');
      return { status: MC_STATUS.SUSPENDED, statusMessage: 'plan expired — renew to reactivate', changed: true };
    }
  }

  // 2. sandbox reality check
  if (server.sandboxId && (server.status === MC_STATUS.RUNNING || server.status === MC_STATUS.STOPPED)) {
    const dto = await getDaytonaSandbox(server.sandboxId);
    if (!dto?.id) {
      await db.mcServer.update({
        where: { id: serverId },
        data: { status: MC_STATUS.PROVISIONING, provisionStep: 'create', sandboxId: null, tunnelAddress: null, statusMessage: 'sandbox recycled — rebuilding' },
      });
      await mcEvent(serverId, 'provision', 'sandbox recycled by Daytona — auto re-provisioning');
      kickProvision(serverId);
      return { status: MC_STATUS.PROVISIONING, statusMessage: 'sandbox recycled — rebuilding', changed: true };
    }
    const state = (dto.state ?? '').toLowerCase();
    if ((state === 'stopping' || state === 'stopped' || state === 'archived') && server.status === MC_STATUS.RUNNING) {
      await db.mcServer.update({ where: { id: serverId }, data: { status: MC_STATUS.STOPPED, statusMessage: 'sandbox is down' } });
      return { status: MC_STATUS.STOPPED, statusMessage: 'sandbox is down', changed: true };
    }
    if (state === 'started' || state === 'running') {
      const probe = await mcExec(server.sandboxId, 'tmux has-session -t mc 2>/dev/null && echo UP || echo DOWN', 20);
      const up = probe.output.includes('UP');
      const log = await mcExec(server.sandboxId, `tail -c 2000 ${MC_DIR}/mc.log 2>/dev/null | grep -aoE 'Done \\([^)]*\\)' | tail -1 || true`, 15);
      if (up && log.output.includes('Done (') && server.status !== MC_STATUS.RUNNING) {
        await db.mcServer.update({ where: { id: serverId }, data: { status: MC_STATUS.RUNNING, statusMessage: 'Server is live' } });
        return { status: MC_STATUS.RUNNING, statusMessage: 'Server is live', changed: true };
      }
      if (!up && server.status === MC_STATUS.RUNNING) {
        await db.mcServer.update({ where: { id: serverId }, data: { status: MC_STATUS.STOPPED, statusMessage: 'mc session died' } });
        return { status: MC_STATUS.STOPPED, statusMessage: 'mc session died', changed: true };
      }
    }
  }

  const s = await db.mcServer.findUnique({ where: { id: serverId }, select: { status: true, statusMessage: true } });
  return { status: s?.status ?? 'UNKNOWN', statusMessage: s?.statusMessage ?? null, changed: false };
}

/** Kicks provisioning for any servers stuck in PROVISIONING (called from admin overview + lists). */
export async function kickStaleProvisions(): Promise<void> {
  try {
    const stale = await db.mcServer.findMany({
      where: { status: MC_STATUS.PROVISIONING, provisionAt: { lt: new Date(Date.now() - MC_LIMITS.provisionStepCooldownMs) } },
      select: { id: true },
      take: 5,
    });
    for (const s of stale) kickProvision(s.id);
  } catch {
    /* best-effort */
  }
}

// ---------------- console ----------------

export interface ConsoleSnapshot {
  mc: string;
  playit: string;
  claimUrl: string | null;
  tunnelAddress: string | null;
  serverRunning: boolean;
}

export async function readConsole(serverId: string): Promise<ConsoleSnapshot> {
  const server = await db.mcServer.findUnique({ where: { id: serverId } });
  if (!server) throw new Error('not found');
  if (!server.sandboxId) {
    return { mc: '', playit: '', claimUrl: server.tunnelClaimUrl ?? null, tunnelAddress: server.tunnelAddress ?? null, serverRunning: false };
  }
  const [mc, playit] = await Promise.all([
    mcExec(server.sandboxId, `tmux capture-pane -t mc -p -S -100 2>/dev/null || tail -c 3000 ${MC_DIR}/mc.log 2>/dev/null || true`, 20),
    mcExec(server.sandboxId, `tmux capture-pane -t playit -p -S -60 2>/dev/null || tail -c 2000 ${MC_DIR}/playit.log 2>/dev/null || true`, 20),
  ]);
  const claimInPane = playit.output.match(/https:\/\/playit\.gg\/claim\/[A-Za-z0-9]+/)?.[0] ?? null;
  return {
    mc: mc.output.split('\n').slice(-60).join('\n'),
    playit: playit.output.split('\n').slice(-30).join('\n'),
    claimUrl: server.tunnelClaimUrl ?? claimInPane,
    tunnelAddress: server.tunnelAddress ?? null,
    serverRunning: server.status === MC_STATUS.RUNNING,
  };
}

export async function sendConsoleCommand(serverId: string, raw: string): Promise<{ ok: boolean; error?: string }> {
  const cmd = raw.trim().slice(0, MC_LIMITS.maxConsoleCommandChars).replace(/[\r\n`]/g, '');
  if (!cmd) return { ok: false, error: 'empty command' };
  const server = await db.mcServer.findUnique({ where: { id: serverId } });
  if (!server?.sandboxId) return { ok: false, error: 'server not running' };
  const b64 = Buffer.from(cmd, 'utf8').toString('base64');
  const r = await mcExec(
    server.sandboxId,
    `echo ${b64} | base64 -d > /tmp/.kkcmd && tmux send-keys -t mc -l "$(cat /tmp/.kkcmd)" && sleep 0.2 && tmux send-keys -t mc Enter && echo SENT`,
    20,
  );
  if (!r.output.includes('SENT')) return { ok: false, error: `failed: ${r.error || 'mc session not available'}` };
  return { ok: true };
}

/** Admin root shell exec into an MC server sandbox. */
export async function adminExec(serverId: string, command: string): Promise<McExecResult> {
  const cmd = command.slice(0, MC_LIMITS.maxAdminExecChars);
  const server = await db.mcServer.findUnique({ where: { id: serverId }, select: { sandboxId: true } });
  if (!server?.sandboxId) return { ok: false, output: '', exitCode: null, error: 'server has no sandbox (provision it first)' };
  return mcExec(server.sandboxId, cmd, 120);
}

// ---------------- creation with guardrails ----------------

export interface CreateGuard {
  ok: boolean;
  error?: string;
  status?: number;
}

export async function guardCreateServer(user: { id: string; email: string; role?: string; suspended?: boolean }, planId: string, name: string): Promise<CreateGuard> {
  if (user.suspended) return { ok: false, error: 'Your account is suspended', status: 403 };
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 _-]{1,30}$/.test(name.trim())) {
    return { ok: false, error: 'Name must be 2-31 chars: letters, numbers, spaces, - or _', status: 400 };
  }
  const plan = await db.mcPlan.findUnique({ where: { id: planId } });
  if (!plan || !plan.active) return { ok: false, error: 'Plan not available', status: 400 };

  const isAdmin = user.role === 'ADMIN' || isSuperAdminEmail(user.email);
  const active = await db.mcServer.findMany({ where: { userId: user.id, status: { not: MC_STATUS.DELETED } }, select: { planId: true, createdAt: true } });

  if (!isAdmin) {
    if (active.length >= MC_LIMITS.maxTotalServersPerUser) {
      return { ok: false, error: `Limit reached: max ${MC_LIMITS.maxTotalServersPerUser} servers per account`, status: 429 };
    }
    const onPlan = active.filter((s) => s.planId === planId).length;
    if (onPlan >= plan.maxServersPerUser) {
      return { ok: false, error: `Plan "${plan.displayName}" allows ${plan.maxServersPerUser} server(s) per account`, status: 429 };
    }
    const latest = active.map((s) => s.createdAt.getTime()).sort((a, b) => b - a)[0];
    if (latest && Date.now() - latest < MC_LIMITS.minSecondsBetweenCreates * 1000) {
      return { ok: false, error: 'Slow down — wait a moment before creating another server', status: 429 };
    }
  }

  const duplicate = await db.mcServer.findFirst({ where: { userId: user.id, name: name.trim(), status: { not: MC_STATUS.DELETED } } });
  if (duplicate) return { ok: false, error: 'You already have a server with this name', status: 409 };
  return { ok: true };
}

export async function createServer(user: { id: string; role?: string; email: string }, planId: string, name: string): Promise<{ id: string } | { error: string; status: number }> {
  const guard = await guardCreateServer(user, planId, name);
  if (!guard.ok) return { error: guard.error!, status: guard.status ?? 400 };
  const plan = await db.mcPlan.findUnique({ where: { id: planId } });
  if (!plan) return { error: 'plan missing', status: 400 };
  const server = await db.mcServer.create({
    data: {
      name: name.trim(),
      userId: user.id,
      planId,
      status: MC_STATUS.PROVISIONING,
      provisionStep: 'create',
      provisionLog: logLine(`queued for provisioning on K K Cloud MC fleet`),
      motd: `${name} — powered by K K Cloud`.slice(0, 59),
      expiresAt: new Date(Date.now() + plan.durationDays * 24 * 3600_000),
      autoRenew: true,
    },
  });
  await mcEvent(server.id, 'provision', `server "${name}" created on plan ${plan.displayName}`);
  kickProvision(server.id);
  return { id: server.id };
}

export function serializeServer(s: {
  id: string;
  name: string;
  status: string;
  statusMessage: string | null;
  plan?: { displayName: string; slug: string; ramMb: number; cpu: number; diskGb: number; maxPlayers: number } | null;
  tunnelAddress: string | null;
  tunnelClaimUrl: string | null;
  onlineMode: boolean;
  motd: string;
  autoRenew: boolean;
  expiresAt: Date;
  lastRenewedAt: Date | null;
  renewalCount: number;
  provisionStep: string;
  provisionLog: string;
  errorMsg: string | null;
  version: string;
  createdAt: Date;
  updatedAt: Date;
  node?: { name: string } | null;
}) {
  return {
    id: s.id,
    name: s.name,
    status: s.status,
    statusMessage: s.statusMessage,
    planName: s.plan?.displayName ?? null,
    planSlug: s.plan?.slug ?? null,
    ramMb: s.plan?.ramMb ?? null,
    cpu: s.plan?.cpu ?? null,
    diskGb: s.plan?.diskGb ?? null,
    maxPlayers: s.plan?.maxPlayers ?? null,
    tunnelAddress: s.tunnelAddress,
    tunnelClaimUrl: s.tunnelClaimUrl,
    onlineMode: s.onlineMode,
    motd: s.motd,
    autoRenew: s.autoRenew,
    expiresAt: s.expiresAt.toISOString(),
    lastRenewedAt: s.lastRenewedAt?.toISOString() ?? null,
    renewalCount: s.renewalCount,
    provisionStep: s.provisionStep,
    provisionLog: s.provisionLog.split('\n').slice(-14).join('\n'),
    errorMsg: s.errorMsg,
    version: s.version,
    nodeName: s.node?.name ?? null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}
