import { db } from './db';
import { recordRecycleForUser } from './continuity';
import {
  clearUserSandbox,
  createPoolSandbox,
  deleteDaytonaSandboxById,
  getDaytonaSandbox,
  listDaytonaSandboxes,
  pingDaytonaSandbox,
  setUserSandbox,
  startDaytonaSandbox,
  syncWorkspaceUp,
  type DaytonaSandboxDto,
} from './daytona';

/**
 * Auto-recycle engine for the Daytona cloud-VM pool.
 *
 * Guarantees (never throw out of the public API):
 *  - POOL never runs dry: stale/idle sandboxes are deleted and fresh ones are
 *    created automatically (ensureSandboxPool + recycleAll).
 *  - Concurrency is capped (POOL_MAX, default 1) so the org quota is never
 *    exhausted (daytona-large VMs use 8 of the org's 10 GiB); POOL_MIN
 *    (default 1) pre-warmed reserve sandboxes stay ready.
 *  - A user whose sandbox was recycled is re-assigned from the pool and their
 *    VmFile workspace is re-synced into the new sandbox (syncWorkspaceUp — the
 *    existing daytona.ts syncUp machinery, no shell coupling).
 *  - Every Daytona failure is caught and recorded; callers degrade to the
 *    built-in local VM (fallback: true).
 *
 * TTLs / caps:
 *  - stopped/error sandboxes older than 30 min  → deleted (any app, frees quota)
 *  - released / user-silent sandboxes            → recycled after 20 min idle
 *  - at most one full recycle pass per 60 s (globally throttled, force overrides)
 *
 * State: in-memory singleton (globalThis-backed so Next.js HMR cannot fork the
 * pool), seeded from the AppSetting rows 'vm_assignments' (userId → sandboxId)
 * and 'vm_recycle_telemetry' (counters survive restarts and let the standalone
 * daemon and the web app converge on the same numbers).
 */

const ASSIGNMENTS_KEY = 'vm_assignments';
const TELEMETRY_KEY = 'vm_recycle_telemetry';
const LABEL_APP = 'android-agent';
const LABEL_POOL = 'pool';

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = Number.parseInt(process.env[name] ?? '', 10);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, raw));
}

export const POOL_MIN = envInt('DAYTONA_POOL_MIN', 1, 0, 8);
// daytona-large VMs are 8 GiB each and the org budget is 10 GiB — exactly one
// powerful VM fits; a second concurrent create would exceed the quota.
const POOL_MAX_RAW = envInt('DAYTONA_POOL_MAX', 1, 1, 8);
export const POOL_MAX = Math.max(POOL_MAX_RAW, POOL_MIN);
/** Released / user-silent sandboxes are recycled after this idle time. */
export const IDLE_TTL_MS = 20 * 60_000;
/** Stopped (or error-state) sandboxes older than this are deleted outright. */
export const STOPPED_STALE_MS = 30 * 60_000;
/** Global throttle: at most one full recycle pass per 60 s. */
export const RECYCLE_THROTTLE_MS = 60_000;

const STARTABLE_STATES = ['stopped', 'archived', 'created', 'paused', 'restoring', 'starting'];
const STALEABLE_STATES = ['stopped', 'archived', 'paused', 'created', 'error', 'failed'];

export interface RecycleLogLine {
  at: string;
  action: string;
  detail: string;
}

export interface PoolTelemetry {
  ready: boolean;
  poolSize: number;
  healthy: number;
  assigned: number;
  reserved: number;
  createdTotal: number;
  deletedTotal: number;
  lastRecycleAt: string | null;
  lastError: string | null;
  poolMin: number;
  poolMax: number;
  idleTtlMinutes: number;
  stoppedStaleMinutes: number;
  updatedAt: string | null;
  recent: RecycleLogLine[];
}

export interface AcquireResult {
  sandboxId: string | null;
  recycled: boolean;
  fallback: boolean;
}

export interface PoolPingResult {
  id: string;
  action: 'ping-ok' | 'ping-failed' | 'started' | 'start-failed' | 'skipped';
  detail: string;
}

interface PoolEntry {
  id: string;
  /** 'creating' until the Daytona create call resolves, else last known state. */
  state: string;
  userId: string | null;
  createdAt: number;
  assignedAt: number | null;
  /** Set by releaseSandbox() — recycle pass deletes after IDLE_TTL_MS. */
  idleSince: number | null;
  /** Last heartbeat / claim activity for the assigned user. */
  lastUserActivityAt: number | null;
  lastPingOk: boolean | null;
  lastPingAt: number | null;
}

interface HydratedTelemetry {
  createdTotal: number;
  deletedTotal: number;
  lastRecycleAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
}

interface RecyclerState {
  booted: boolean;
  bootPromise: Promise<void> | null;
  lastBootAttempt: number;
  entries: Map<string, PoolEntry>;
  assignments: Map<string, string>;
  createdTotal: number;
  deletedTotal: number;
  lastRecycleAt: number | null;
  lastRecycleStart: number;
  lastPersistAt: number | null;
  passInFlight: Promise<void> | null;
  lastError: string | null;
  log: RecycleLogLine[];
  hydrated: HydratedTelemetry | null;
  hydratedAt: number;
}

function newState(): RecyclerState {
  return {
    booted: false,
    bootPromise: null,
    lastBootAttempt: 0,
    entries: new Map(),
    assignments: new Map(),
    createdTotal: 0,
    deletedTotal: 0,
    lastRecycleAt: null,
    lastRecycleStart: 0,
    lastPersistAt: null,
    passInFlight: null,
    lastError: null,
    log: [],
    hydrated: null,
    hydratedAt: 0,
  };
}

const g = globalThis as unknown as { __vmRecyclerState?: RecyclerState };

function state(): RecyclerState {
  if (!g.__vmRecyclerState) g.__vmRecyclerState = newState();
  return g.__vmRecyclerState;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function noop(): void {
  /* fire-and-forget */
}

function logLine(action: string, detail: string): void {
  const s = state();
  const line: RecycleLogLine = { at: new Date().toISOString(), action, detail };
  s.log.push(line);
  if (s.log.length > 40) s.log.splice(0, s.log.length - 40);
  console.log(`[vm-recycler] ${line.at} ${action} — ${detail}`);
}

function isOursDto(dto: DaytonaSandboxDto): boolean {
  return dto.labels?.[LABEL_APP] === 'true';
}

function lastTouchMs(dto: DaytonaSandboxDto): number {
  return Date.parse(dto.lastActivityAt || dto.updatedAt || dto.createdAt || '') || 0;
}

// ---------------- persistence (AppSetting rows) ----------------

async function readJsonSetting(key: string): Promise<Record<string, unknown> | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key } });
    if (!row?.value) return null;
    const parsed: unknown = JSON.parse(row.value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function buildTelemetryJson(): Record<string, unknown> {
  const t = recycleTelemetry();
  return {
    ready: t.ready,
    poolSize: t.poolSize,
    healthy: t.healthy,
    assigned: t.assigned,
    reserved: t.reserved,
    createdTotal: t.createdTotal,
    deletedTotal: t.deletedTotal,
    lastRecycleAt: t.lastRecycleAt,
    lastError: t.lastError,
    poolMin: t.poolMin,
    poolMax: t.poolMax,
    updatedAt: new Date().toISOString(),
    source: 'recycler',
  };
}

/** Writes the pool telemetry to AppSetting so the UI / status route can read
 * it even when the recycle engine runs out-of-process (keep-alive daemon). */
export async function persistTelemetry(): Promise<void> {
  const s = state();
  try {
    await db.appSetting.upsert({
      where: { key: TELEMETRY_KEY },
      create: { key: TELEMETRY_KEY, value: JSON.stringify(buildTelemetryJson()) },
      update: { value: JSON.stringify(buildTelemetryJson()) },
    });
    s.lastPersistAt = Date.now();
  } catch {
    /* AppSetting table may not exist yet — telemetry is best-effort */
  }
}

async function persistAssignments(): Promise<void> {
  try {
    const s = state();
    const payload: Record<string, { sandboxId: string; updatedAt: string }> = {};
    for (const [userId, sandboxId] of s.assignments) {
      payload[userId] = { sandboxId, updatedAt: new Date().toISOString() };
    }
    const json = JSON.stringify(payload);
    await db.appSetting.upsert({
      where: { key: ASSIGNMENTS_KEY },
      create: { key: ASSIGNMENTS_KEY, value: json },
      update: { value: json },
    });
  } catch {
    /* best-effort */
  }
}

/** Lazily loads the telemetry written by an out-of-process recycler (daemon)
 * so recycleTelemetry() reports meaningful numbers before the first pass. */
async function hydrate(): Promise<void> {
  const s = state();
  const now = Date.now();
  if (now - s.hydratedAt < 30_000) return;
  s.hydratedAt = now;
  try {
    const t = await readJsonSetting(TELEMETRY_KEY);
    if (t) {
      s.hydrated = {
        createdTotal: Number(t.createdTotal) || 0,
        deletedTotal: Number(t.deletedTotal) || 0,
        lastRecycleAt: typeof t.lastRecycleAt === 'string' ? t.lastRecycleAt : null,
        lastError: typeof t.lastError === 'string' ? t.lastError : null,
        updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : null,
      };
    }
    // Seed assignments from the legacy per-user rows too (remote truth wins later).
    const rows = await db.appSetting.findMany({
      where: { key: { startsWith: 'daytona_sandbox_' } },
      select: { key: true, value: true },
    });
    for (const r of rows) {
      const uid = r.key.slice('daytona_sandbox_'.length);
      if (r.value && !s.assignments.has(uid)) s.assignments.set(uid, r.value);
    }
    const j = await readJsonSetting(ASSIGNMENTS_KEY);
    if (j) {
      for (const [uid, v] of Object.entries(j)) {
        const sandboxId =
          v && typeof v === 'object' && 'sandboxId' in v
            ? String((v as { sandboxId?: unknown }).sandboxId ?? '')
            : '';
        if (sandboxId) s.assignments.set(uid, sandboxId);
      }
    }
  } catch {
    /* best-effort */
  }
}

// ---------------- assignment bookkeeping ----------------

function ownerOf(sandboxId: string): string | null {
  for (const [userId, id] of state().assignments) {
    if (id === sandboxId) return userId;
  }
  return null;
}

/** All users pointing at a sandbox (legacy rows can share one sandbox id). */
function ownersOf(sandboxId: string): string[] {
  const out: string[] = [];
  for (const [userId, id] of state().assignments) {
    if (id === sandboxId) out.push(userId);
  }
  return out;
}

function setAssignment(userId: string, sandboxId: string): void {
  const s = state();
  const prev = s.assignments.get(userId);
  if (prev && prev !== sandboxId) {
    const pe = s.entries.get(prev);
    if (pe && pe.userId === userId) pe.userId = null;
  }
  s.assignments.set(userId, sandboxId);
  const e = s.entries.get(sandboxId);
  if (e) {
    e.userId = userId;
    e.assignedAt = Date.now();
    e.idleSince = null;
    e.lastUserActivityAt = Date.now();
  }
  void persistAssignments().catch(noop);
}

function dropAssignment(userId: string, reason?: string): void {
  const s = state();
  const id = s.assignments.get(userId);
  s.assignments.delete(userId);
  if (id) {
    const e = s.entries.get(id);
    if (e && e.userId === userId) e.userId = null;
    // CONTINUITY: the user just lost the VM they were working in. Record a
    // notice the next agent run consumes — it injects a recycle-recovery
    // section (chat recap + workspace summary) into the system prompt so the
    // agent understands the project state and keeps building seamlessly.
    if (reason) void recordRecycleForUser(userId, reason);
  }
  void persistAssignments().catch(noop);
}

// ---------------- reconcile / recycle passes ----------------

/** Mirrors the remote sandbox list into the in-memory entries + assignments. */
function reconcileFromList(list: DaytonaSandboxDto[]): void {
  const s = state();
  const seen = new Set<string>();
  for (const dto of list) {
    const id = dto.id;
    if (!id || !isOursDto(dto)) continue;
    seen.add(id);
    const labeledUser = dto.labels?.user ?? null;
    if (labeledUser) s.assignments.set(labeledUser, id); // remote truth wins
    const existing = s.entries.get(id);
    const st = (dto.state ?? 'unknown').toLowerCase();
    if (existing) {
      existing.state = st;
      existing.userId = labeledUser ?? ownerOf(id);
    } else {
      s.entries.set(id, {
        id,
        state: st,
        userId: labeledUser ?? ownerOf(id),
        createdAt: Date.parse(dto.createdAt || '') || Date.now(),
        assignedAt: labeledUser ? Date.now() : null,
        idleSince: null,
        lastUserActivityAt: labeledUser ? Date.now() : null,
        lastPingOk: null,
        lastPingAt: null,
      });
    }
  }
  // Entries that vanished remotely (deleted elsewhere): drop + unassign.
  for (const [id, e] of [...s.entries]) {
    if (e.state === 'creating' || seen.has(id)) continue;
    s.entries.delete(id);
    const uid = ownerOf(id);
    if (uid) {
      s.assignments.delete(uid);
      void clearUserSandbox(uid).catch(noop);
    }
  }
}

/** One full recycle pass: cleanup stale → enforce cap → top up to POOL_MIN.
 * Runs detached at boot; awaited (throttled) from recycleAll. */
async function recyclePass(reason: string): Promise<void> {
  const s = state();
  try {
    s.lastRecycleStart = Date.now(); // one pass per throttle window, globally
    const list = await listDaytonaSandboxes();
    if (!list) {
      s.lastError = 'Daytona API unreachable — recycle pass skipped, will retry';
      logLine('pass-skipped', s.lastError);
      return;
    }
    s.lastError = null;
    reconcileFromList(list);
    const now = Date.now();

    // 1. classify deletions
    const victims: { id: string; why: string }[] = [];
    for (const dto of list) {
      const id = dto.id;
      if (!id) continue;
      const st = (dto.state ?? '').toLowerCase();
      const touch = lastTouchMs(dto);
      if (st === 'error' || st === 'failed') {
        victims.push({ id, why: `broken (state=${st})` });
      } else if (STALEABLE_STATES.includes(st) && touch && now - touch > STOPPED_STALE_MS) {
        victims.push({ id, why: `stopped-stale ${Math.round((now - touch) / 60000)}min` });
      } else if (isOursDto(dto) && st === 'started') {
        const uid = dto.labels?.user ?? ownerOf(id);
        const e = s.entries.get(id);
        const releasedIdle = Boolean(e?.idleSince && now - (e.idleSince as number) > IDLE_TTL_MS);
        // Remote idle = no exec activity for 20 min. Assigned sandboxes are
        // protected while their user is actively heartbeating (the app's
        // keepalive exec refreshes Daytona's lastActivityAt too) — silence on
        // BOTH channels means the user is really gone → recycle + re-sync later.
        const remoteIdle = Boolean(touch && now - touch > IDLE_TTL_MS);
        const userActive = Boolean(e?.lastUserActivityAt && now - e.lastUserActivityAt < IDLE_TTL_MS);
        const userProtected = Boolean(uid && userActive);
        if (releasedIdle || (remoteIdle && !userProtected)) {
          victims.push({ id, why: releasedIdle ? `released idle > ${IDLE_TTL_MS / 60000}min TTL` : `idle > ${IDLE_TTL_MS / 60000}min (no activity, no active user)` });
        }
      }
    }

    // 2. delete victims (clears every affected user's mapping so the next
    //    acquire re-syncs their workspace into a fresh sandbox)
    const affectedUsers: string[] = [];
    for (const v of victims) {
      const uids = ownersOf(v.id);
      const ok = await deleteDaytonaSandboxById(v.id);
      if (ok) {
        s.deletedTotal++;
        s.entries.delete(v.id);
        logLine('delete', `${v.id.slice(0, 8)}… (${v.why})`);
        for (const uid of uids) {
          dropAssignment(uid, `sandbox recycled: ${v.why}`);
          await clearUserSandbox(uid).catch(noop);
          affectedUsers.push(uid);
        }
        void persistTelemetry().catch(noop);
      } else {
        logLine('delete-failed', `${v.id.slice(0, 8)}… (${v.why})`);
      }
    }

    // 3. cap enforcement — POOL_MAX on OUR running sandboxes (foreign running
    //    sandboxes are left untouched); evict oldest unassigned reserves first.
    const oursRunning = [...s.entries.values()].filter((e) => e.state === 'started');
    let excess = oursRunning.length - POOL_MAX;
    if (excess > 0) {
      const candidates = [...oursRunning]
        .filter((e) => !e.userId && !e.idleSince)
        .concat([...oursRunning].filter((e) => !e.userId && e.idleSince))
        .sort((a, b) => a.createdAt - b.createdAt);
      for (const victim of candidates) {
        if (excess <= 0) break;
        const ok = await deleteDaytonaSandboxById(victim.id);
        if (!ok) continue;
        s.deletedTotal++;
        s.entries.delete(victim.id);
        excess--;
        logLine('cap-evict', `${victim.id.slice(0, 8)}… (pool above POOL_MAX ${POOL_MAX})`);
        void persistTelemetry().catch(noop);
      }
    }

    // 4. top up to POOL_MIN (never beyond POOL_MAX), reserving slots eagerly
    const runningAfter = [...s.entries.values()].filter(
      (e) => e.state === 'started' || e.state === 'creating',
    ).length;
    let need = Math.min(
      Math.max(0, POOL_MIN - runningAfter),
      Math.max(0, POOL_MAX - runningAfter),
    );
    while (need > 0) {
      need--;
      const placeholder = `creating-${Date.now()}-${need}`;
      s.entries.set(placeholder, {
        id: placeholder,
        state: 'creating',
        userId: null,
        createdAt: Date.now(),
        assignedAt: null,
        idleSince: null,
        lastUserActivityAt: null,
        lastPingOk: null,
        lastPingAt: null,
      });
      logLine('create', `pre-warming pool sandbox (${reason})…`);
      const dto = await createPoolSandbox({ [LABEL_POOL]: 'true' });
      s.entries.delete(placeholder);
      if (dto?.id) {
        s.createdTotal++;
        s.entries.set(dto.id, {
          id: dto.id,
          state: (dto.state ?? 'started').toLowerCase(),
          userId: null,
          createdAt: Date.parse(dto.createdAt || '') || Date.now(),
          assignedAt: null,
          idleSince: null,
          lastUserActivityAt: null,
          lastPingOk: null,
          lastPingAt: null,
        });
        logLine(
          'created',
          `${dto.id.slice(0, 8)}… (${dto.cpu ?? '?'} vCPU / ${dto.memory ?? '?'} GB RAM / ${dto.disk ?? '?'} GB disk)`,
        );
      } else {
        s.lastError = 'sandbox create failed (API error or org quota exhausted)';
        logLine('create-failed', s.lastError);
        break;
      }
    }
    void persistTelemetry().catch(noop);

    // 5. users whose sandbox was recycled get a pool replacement + workspace
    //    re-sync immediately (fire-and-forget; lazy path covers misses)
    for (const uid of affectedUsers) {
      void acquireSandbox(uid).catch(noop);
    }
    s.lastRecycleAt = Date.now();
  } catch (e) {
    s.lastError = msg(e);
    logLine('pass-error', s.lastError);
  }
}

// ---------------- public API (never throws) ----------------

/**
 * Singleton pool bootstrap + reconcile. First call lists the org's sandboxes,
 * marks alive ones and KICKS OFF cleanup + top-up (deletes/creates complete in
 * the background so acquire paths stay fast). Safe to call repeatedly.
 */
export async function ensureSandboxPool(): Promise<PoolTelemetry> {
  const s = state();
  try {
    if (!s.booted && !s.bootPromise) {
      const now = Date.now();
      if (s.lastBootAttempt && now - s.lastBootAttempt < 30_000) {
        // recent failed boot — back off, report current (hydrated) telemetry
        void hydrate().catch(noop);
        return recycleTelemetry();
      }
      s.lastBootAttempt = now;
      s.bootPromise = (async () => {
        await hydrate();
        await recyclePass('boot');
        s.booted = true;
      })().finally(() => {
        s.bootPromise = null;
      });
    }
    if (s.bootPromise) await s.bootPromise;
  } catch (e) {
    s.lastError = msg(e);
  }
  return recycleTelemetry();
}

/**
 * Claims an UNASSIGNED healthy pool sandbox for this user (fast path used by
 * ensureSandbox before it would create a new sandbox). Assigns + re-syncs the
 * user's workspace into it. Returns null when the pool has no free sandbox.
 */
export async function takeIdlePoolSandbox(userId: string): Promise<string | null> {
  try {
    const s = state();
    if (!s.booted) await ensureSandboxPool();
    // Atomic claim: scan + mark with no await in between (single-threaded JS).
    let claimed: PoolEntry | null = null;
    for (const e of s.entries.values()) {
      if (e.state !== 'started' || e.userId || e.idleSince) continue;
      claimed = e;
      break;
    }
    if (!claimed) return null;
    claimed.userId = userId;
    claimed.assignedAt = Date.now();
    claimed.idleSince = null;
    claimed.lastUserActivityAt = Date.now();
    const id = claimed.id;
    // Verify it really runs; if it is stopped or still provisioning, revive it
    // (POST /sandbox/{id}/start + bounded wait) instead of dropping the claim.
    let dto = await getDaytonaSandbox(id);
    if (dto && (dto.state ?? '').toLowerCase() !== 'started') {
      const st = (dto.state ?? '').toLowerCase();
      if (st !== 'error' && st !== 'failed') {
        const ok = await startDaytonaSandbox(id, 12);
        dto = ok ? await getDaytonaSandbox(id) : null;
      }
    }
    if (!dto || (dto.state ?? '').toLowerCase() !== 'started') {
      s.entries.delete(id);
      if (s.assignments.get(userId) === id) dropAssignment(userId, 'pool sandbox failed at claim time — re-provisioned');
      logLine('claim-dropped', `${id.slice(0, 8)}… (not running at claim time)`);
      return null;
    }
    setAssignment(userId, id);
    await setUserSandbox(userId, id);
    logLine('assign', `${id.slice(0, 8)}… → user ${userId}`);
    void syncWorkspaceUp(userId)
      .then((ok) => {
        if (ok) logLine('sync', `workspace pushed into ${id.slice(0, 8)}… for user ${userId}`);
      })
      .catch(noop);
    return id;
  } catch {
    return null;
  }
}

/**
 * Guarantees a create slot under POOL_MAX for a legacy direct create.
 * At cap, evicts exactly one oldest unassigned reserve; never touches a
 * user-assigned running sandbox. Returns false only when truly out of room.
 */
export async function ensureCreateSlot(): Promise<boolean> {
  try {
    const s = state();
    if (!s.booted) await ensureSandboxPool();
    const active = [...s.entries.values()].filter(
      (e) => e.state === 'started' || e.state === 'creating',
    );
    if (active.length < POOL_MAX) return true;
    const victim = [...s.entries.values()]
      .filter((e) => e.state === 'started' && !e.userId)
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!victim) return false;
    const ok = await deleteDaytonaSandboxById(victim.id);
    if (!ok) return false;
    s.deletedTotal++;
    s.entries.delete(victim.id);
    const uid = ownerOf(victim.id);
    if (uid) {
      dropAssignment(uid, 'sandbox evicted (pool cap enforcement)');
      await clearUserSandbox(uid).catch(noop);
    }
    logLine('cap-evict', `${victim.id.slice(0, 8)}… (oldest reserve, pool at POOL_MAX ${POOL_MAX})`);
    void persistTelemetry().catch(noop);
    return true;
  } catch {
    return true; // recycler unavailable → never block the legacy create path
  }
}

/** Step 3 of acquire: free a slot (evict one stale/idle sandbox) + create fresh. */
async function recycleForAcquire(): Promise<string | null> {
  const s = state();
  const now = Date.now();
  const active = [...s.entries.values()].filter(
    (e) => e.state === 'started' || e.state === 'creating',
  );
  if (active.length >= POOL_MAX) {
    const victim = [...s.entries.values()]
      .filter(
        (e) =>
          e.state === 'started' && (!e.userId || (e.idleSince && now - e.idleSince > IDLE_TTL_MS)),
      )
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!victim) return null;
    const ok = await deleteDaytonaSandboxById(victim.id);
    if (!ok) return null;
    s.deletedTotal++;
    s.entries.delete(victim.id);
    const uid = victim.userId ?? ownerOf(victim.id);
    if (uid) {
      dropAssignment(uid, 'sandbox recycled to free a slot for a fresh VM');
      await clearUserSandbox(uid).catch(noop);
    }
    logLine('recycle-evict', `${victim.id.slice(0, 8)}… (freed a slot for a fresh sandbox)`);
    void persistTelemetry().catch(noop);
  }
  const dto = await createPoolSandbox({ [LABEL_POOL]: 'true' }, 45_000);
  if (!dto?.id) {
    // A create failure while a user's VM already holds the 8 GiB budget is
    // EXPECTED on this org tier (one powerful VM fills it) — that is not an
    // error, it's the single-VM tradeoff. Only flag it when nothing serves.
    const serving = [...s.entries.values()].some((e) => e.userId && (e.state === 'started' || e.state === 'creating'));
    if (serving) {
      logLine('create-skipped', 'org budget is full serving an active user VM — no warm reserve (expected)');
    } else {
      s.lastError = 'recycle create failed (API error or org quota exhausted)';
      logLine('create-failed', s.lastError);
    }
    void persistTelemetry().catch(noop);
    return null;
  }
  s.createdTotal++;
  s.entries.set(dto.id, {
    id: dto.id,
    state: (dto.state ?? 'started').toLowerCase(),
    userId: null,
    createdAt: Date.parse(dto.createdAt || '') || Date.now(),
    assignedAt: null,
    idleSince: null,
    lastUserActivityAt: null,
    lastPingOk: null,
    lastPingAt: null,
  });
  logLine(
    'recycled-create',
    `${dto.id.slice(0, 8)}… (${dto.cpu ?? '?'} vCPU / ${dto.memory ?? '?'} GB RAM / ${dto.disk ?? '?'} GB disk)`,
  );
  void persistTelemetry().catch(noop);
  return dto.id;
}

/**
 * Returns a ready sandbox for this user — the full 4-step acquire:
 *  1) healthy sandbox already assigned to the user,
 *  2) unassigned healthy pool reserve,
 *  3) recycle (evict stale/idle + create fresh, mark `recycled`),
 *  4) FALLBACK ({ fallback: true } → callers use the built-in local VM).
 * Steps 2/3 re-sync the user's workspace into the sandbox automatically.
 */
export async function acquireSandbox(userId: string): Promise<AcquireResult> {
  try {
    await ensureSandboxPool();
    const s = state();
    // 1. existing healthy assignment (verify stale cache against the API)
    const assignedId = s.assignments.get(userId) ?? null;
    if (assignedId) {
      const e = s.entries.get(assignedId);
      const cachedRunning = e && e.state === 'started' && !e.idleSince;
      if (!cachedRunning) {
        const dto = await getDaytonaSandbox(assignedId);
        if (dto && (dto.state ?? '').toLowerCase() === 'started') {
          if (e) {
            e.state = 'started';
            e.idleSince = null;
          } else {
            s.entries.set(assignedId, {
              id: assignedId,
              state: 'started',
              userId,
              createdAt: Date.parse(dto.createdAt || '') || Date.now(),
              assignedAt: Date.now(),
              idleSince: null,
              lastUserActivityAt: Date.now(),
              lastPingOk: null,
              lastPingAt: null,
            });
          }
          setAssignment(userId, assignedId);
        } else {
          dropAssignment(userId, `assigned VM was not running (${(dto?.state ?? 'unknown') || 'missing'}); a fresh one will be provisioned`);
          await clearUserSandbox(userId).catch(noop);
          if (e) s.entries.delete(assignedId);
        }
      } else {
        e.lastUserActivityAt = Date.now();
      }
      if (s.assignments.get(userId) === assignedId) {
        return { sandboxId: assignedId, recycled: false, fallback: false };
      }
    }
    // 2. unassigned healthy pool reserve
    const poolId = await takeIdlePoolSandbox(userId);
    if (poolId) return { sandboxId: poolId, recycled: false, fallback: false };
    // 3. recycle: evict one stale/idle sandbox + create a fresh one
    const recycledId = await recycleForAcquire();
    if (recycledId) {
      setAssignment(userId, recycledId);
      await setUserSandbox(userId, recycledId);
      logLine('assign', `${recycledId.slice(0, 8)}… → user ${userId} (recycled)`);
      void syncWorkspaceUp(userId).catch(noop);
      return { sandboxId: recycledId, recycled: true, fallback: false };
    }
    // 4. fallback to the built-in local VM
    return { sandboxId: null, recycled: false, fallback: true };
  } catch {
    return { sandboxId: null, recycled: false, fallback: true };
  }
}

/**
 * Marks a sandbox idle on user disconnect — NOT deleted immediately; the
 * recycle pass deletes it after the 20 min idle TTL and the affected user is
 * re-provisioned (with workspace re-sync) on their next request.
 */
export async function releaseSandbox(
  sandboxId: string,
  opts: { userId?: string } = {},
): Promise<void> {
  try {
    const s = state();
    if (!s.booted) await ensureSandboxPool();
    const e = s.entries.get(sandboxId);
    const uid = opts.userId ?? ownerOf(sandboxId);
    if (e) e.idleSince = Date.now();
    if (uid && s.assignments.get(uid) === sandboxId) {
      const ue = s.entries.get(sandboxId);
      if (ue) ue.idleSince = Date.now();
    }
    logLine('release', `${sandboxId.slice(0, 8)}… (idle — recycle after ${IDLE_TTL_MS / 60000}min)`);
  } catch {
    /* never throws */
  }
}

/** Heartbeat bookkeeping: the user is alive, push their sandbox's idle timer. */
export function markUserActive(userId: string): void {
  try {
    const s = state();
    const id = s.assignments.get(userId);
    if (!id) return;
    const e = s.entries.get(id);
    if (e) {
      e.lastUserActivityAt = Date.now();
      e.idleSince = null;
    }
  } catch {
    /* never throws */
  }
}

/**
 * Deletes idle-stale sandboxes and tops the pool back up. Safe to call
 * repeatedly (60 s global throttle; force bypasses it — the keep-alive daemon
 * passes force every 150 s tick).
 */
export async function recycleAll(opts: { force?: boolean } = {}): Promise<PoolTelemetry> {
  const s = state();
  try {
    await ensureSandboxPool();
    const now = Date.now();
    if (!opts.force && now - s.lastRecycleStart < RECYCLE_THROTTLE_MS) {
      return recycleTelemetry();
    }
    if (s.passInFlight) {
      await s.passInFlight.catch(noop);
      return recycleTelemetry();
    }
    s.lastRecycleStart = now;
    const pass = recyclePass(opts.force ? 'manual-recycle' : 'recycle-all').finally(() => {
      s.lastRecycleAt = Date.now();
      s.passInFlight = null;
      void persistTelemetry().catch(noop);
    });
    s.passInFlight = pass;
    await pass;
  } catch (e) {
    s.lastError = msg(e);
  }
  return recycleTelemetry();
}

/**
 * Keep-alive sweep for the daemon: pings every RUNNING pool sandbox (trivial
 * exec through the same toolbox endpoint all commands use) and restarts
 * stopped-but-fresh ones. Stale stopped ones are left for the recycle pass.
 */
export async function keepAlivePool(): Promise<PoolPingResult[]> {
  const out: PoolPingResult[] = [];
  const s = state();
  try {
    await ensureSandboxPool();
    const list = await listDaytonaSandboxes();
    if (!list) {
      s.lastError = 'Daytona API unreachable — keep-alive sweep skipped, will retry next tick';
      logLine('ping-sweep-skipped', s.lastError);
      return out;
    }
    s.lastError = null;
    reconcileFromList(list);
    const now = Date.now();
    for (const dto of list) {
      const id = dto.id;
      if (!id || !isOursDto(dto)) continue;
      const st = (dto.state ?? '').toLowerCase();
      const touch = lastTouchMs(dto);
      if (st === 'started') {
        const r = await pingDaytonaSandbox(id);
        const e = s.entries.get(id);
        if (e) {
          e.lastPingOk = r.ok;
          e.lastPingAt = Date.now();
        }
        out.push({ id, action: r.ok ? 'ping-ok' : 'ping-failed', detail: r.ok ? 'exec true' : r.error ?? 'unknown' });
      } else if (STARTABLE_STATES.includes(st)) {
        if (touch && now - touch > STOPPED_STALE_MS) {
          out.push({
            id,
            action: 'skipped',
            detail: `stopped-stale ${Math.round((now - touch) / 60000)}min — recycle pass will delete it`,
          });
          continue;
        }
        const ok = await startDaytonaSandbox(id, 15);
        const e = s.entries.get(id);
        if (e && ok) e.state = 'started';
        out.push({
          id,
          action: ok ? 'started' : 'start-failed',
          detail: ok ? 'POST /sandbox/{id}/start → running' : 'start did not reach running state',
        });
      }
    }
    void persistTelemetry().catch(noop);
  } catch (e) {
    s.lastError = msg(e);
  }
  return out;
}

/** Telemetry snapshot for /api/vm/status, /api/vm/daytona and /api/vm/keepalive.
 * Synchronous, never throws, merges counters persisted by out-of-process
 * recyclers (the daemon) until this process runs its own pass. */
export function recycleTelemetry(): PoolTelemetry {
  const s = state();
  if (!s.booted && Date.now() - s.hydratedAt > 30_000) void hydrate().catch(noop);
  const entries = [...s.entries.values()];
  const healthy = entries.filter((e) => e.state === 'started').length;
  const reserved = entries.filter((e) => e.state === 'creating').length;
  const assigned = entries.filter((e) => e.state === 'started' && e.userId).length;
  return {
    ready: s.booted,
    poolSize: entries.length,
    healthy,
    assigned,
    reserved,
    createdTotal: Math.max(s.createdTotal, s.hydrated?.createdTotal ?? 0),
    deletedTotal: Math.max(s.deletedTotal, s.hydrated?.deletedTotal ?? 0),
    lastRecycleAt:
      s.lastRecycleAt !== null
        ? new Date(s.lastRecycleAt).toISOString()
        : s.hydrated?.lastRecycleAt ?? null,
    lastError: s.lastError ?? s.hydrated?.lastError ?? null,
    poolMin: POOL_MIN,
    poolMax: POOL_MAX,
    idleTtlMinutes: IDLE_TTL_MS / 60_000,
    stoppedStaleMinutes: STOPPED_STALE_MS / 60_000,
    updatedAt:
      s.lastPersistAt !== null
        ? new Date(s.lastPersistAt).toISOString()
        : s.hydrated?.updatedAt ?? null,
    recent: s.log.slice(-6),
  };
}
