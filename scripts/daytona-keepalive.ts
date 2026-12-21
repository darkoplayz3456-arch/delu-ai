/**
 * Daytona sandbox keep-alive daemon.
 *
 * Pings every Android Agent cloud VM every 4 minutes so Daytona's idle timer
 * NEVER fires — the sandbox stops being reclaimed. Any stopped VM found is
 * transparently started again (ensureSandbox), so "no sandbox available" can
 * no longer happen: worst case the next ping revives it.
 *
 * Run (background):
 *   nohup bun scripts/daytona-keepalive.ts > keepalive.log 2>&1 &
 *
 * The frontend ALSO heartbeats /api/vm/keepalive while the app is open —
 * this daemon additionally covers closed-app periods on always-on hosts.
 */
process.env.DELU_QUIET_DB = '1';

const INTERVAL_MS = 4 * 60_000;

async function pingAll(): Promise<void> {
  const { db } = await import('../src/lib/db');
  const { daytonaKeepAlive } = await import('../src/lib/daytona');

  // Every user that has (or had) a Daytona sandbox id persisted.
  const rows = await db.appSetting.findMany({
    where: { key: { startsWith: 'daytona_sandbox_' } },
    select: { key: true },
  });
  const userIds = rows.map((r) => r.key.slice('daytona_sandbox_'.length));

  if (userIds.length === 0) {
    console.log(`[keepalive] ${new Date().toISOString()} — no sandboxes registered yet (first use creates one)`);
    return;
  }
  for (const userId of userIds) {
    const r = await daytonaKeepAlive(userId);
    console.log(
      `[keepalive] ${new Date().toISOString()} — user ${userId}: ${r.ok ? 'ALIVE' : `down (${r.error ?? '?'})`}${r.status ? ` — ${r.status}` : ''}`,
    );
  }
}

console.log(`[keepalive] daemon started (interval ${INTERVAL_MS / 1000}s)`);
void pingAll().catch((e) => console.error('[keepalive] initial ping failed:', e));
setInterval(() => {
  void pingAll().catch((e) => console.error('[keepalive] ping failed:', e));
}, INTERVAL_MS);
