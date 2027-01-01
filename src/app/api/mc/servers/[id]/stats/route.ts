import { NextResponse } from 'next/server';
import { mcExec, MC_DIR, MC_STATUS } from '@/lib/mc';
import { requireMcUser, requireMcAdmin } from '@/lib/mc-auth';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function loadOwned(id: string, req: Request) {
  const adminAuth = await requireMcAdmin(req).catch(() => ({ actor: null, res: null }) as { actor: null; res: null });
  if (adminAuth.actor) return { server: await db.mcServer.findUnique({ where: { id } }), res: null as null };
  const auth = await requireMcUser(req);
  if (!auth.actor) return { server: null, res: auth.res };
  const server = await db.mcServer.findFirst({ where: { id, userId: auth.actor.id, status: { not: MC_STATUS.DELETED } } });
  return { server, res: null as null };
}

interface Stats {
  memTotalMb: number;
  memUsedMb: number;
  diskTotalMb: number;
  diskUsedMb: number;
  load1: number;
  cpus: number;
  javaPid: number;
  javaCpuPct: number;
  javaMemMb: number;
  mcSessionAlive: boolean;
  playitSessionAlive: boolean;
  tps: string | null;
  worldSizeMb: number;
  uptimeSec: number;
}

/** GET /api/mc/servers/[id]/stats — one exec, everything the panel charts need. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const owned = await loadOwned(id, req);
  if (owned.res) return owned.res;
  if (!owned.server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  const empty: Stats = {
    memTotalMb: 0, memUsedMb: 0, diskTotalMb: 0, diskUsedMb: 0, load1: 0, cpus: 0,
    javaPid: 0, javaCpuPct: 0, javaMemMb: 0, mcSessionAlive: false, playitSessionAlive: false,
    tps: null, worldSizeMb: 0, uptimeSec: 0,
  };
  if (!owned.server.sandboxId) return NextResponse.json({ stats: empty });

  const script = [
    'MLIM=$(cat /sys/fs/cgroup/memory.max 2>/dev/null || cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null); MCUR=$(cat /sys/fs/cgroup/memory.current 2>/dev/null || cat /sys/fs/cgroup/memory/memory.usage_in_bytes 2>/dev/null); echo "MEM=${MCUR:-0},${MLIM:-0}"',
    'df -k /opt | awk \'NR==2{print "DISK="$2","$3}\'',
    'cat /proc/loadavg | awk \'{print "LOAD="$1}\'',
    'nproc | awk \'{print "CPUS="$1}\'',
    'tmux has-session -t mc 2>/dev/null && echo MC=1 || echo MC=0',
    'tmux has-session -t playit 2>/dev/null && echo PLAYIT=1 || echo PLAYIT=0',
    'JPID=$(pgrep -f "server.jar" | head -1); if [ -n "$JPID" ]; then ps -o pid=,%cpu=,rss=,etimes= -p $JPID | awk \'{printf "JAVA=%s,%s,%d,%d\\n", $1, $2, $3/1024, $4}\'; else echo JAVA=0; fi',
    'tail -c 2000 /opt/kkmc/mc.log 2>/dev/null | grep -aoE "Running \\S+ms/\\S+% tick" | tail -1 || true',
    'du -sk /opt/kkmc/world 2>/dev/null | awk \'{print "WORLD="int($1/1024)}\' || echo WORLD=0',
  ].join('; ');
  const r = await mcExec(owned.server.sandboxId, script, 40);
  if (!r.ok) return NextResponse.json({ stats: empty, error: r.error });

  const memM = r.output.match(/\bMEM=(\d+),(\d+)/);
  const diskM = r.output.match(/\bDISK=(\d+),(\d+)/);
  const javaM = r.output.match(/\bJAVA=(\d+),([\d.]+),(\d+),(\d+)/);
  const loadM = r.output.match(/\bLOAD=([\d.]+)/);
  const worldM = r.output.match(/\bWORLD=(\d+)/);
  const stats: Stats = {
    memTotalMb: memM && parseInt(memM[2], 10) > 0 ? Math.round(parseInt(memM[2], 10) / 1048576) : 0,
    memUsedMb: memM ? Math.round(parseInt(memM[1], 10) / 1048576) : 0,
    diskTotalMb: diskM ? Math.round(parseInt(diskM[1], 10) / 1024) : 0,
    diskUsedMb: diskM ? Math.round(parseInt(diskM[2], 10) / 1024) : 0,
    load1: loadM ? parseFloat(loadM[1]) : 0,
    cpus: parseInt((r.output.match(/\bCPUS=(\d+)/) ?? [])[1] ?? '1', 10) || 1,
    javaPid: javaM ? parseInt(javaM[1], 10) : 0,
    javaCpuPct: javaM ? parseFloat(javaM[2]) : 0,
    javaMemMb: javaM ? parseInt(javaM[3], 10) : 0,
    mcSessionAlive: (r.output.match(/\bMC=(\d)/) ?? [])[1] === '1',
    playitSessionAlive: (r.output.match(/\bPLAYIT=(\d)/) ?? [])[1] === '1',
    tps: (r.output.match(/Running ([\d.]+ms\/[\d.]+%) tick/) ?? [])[0] ?? null,
    worldSizeMb: worldM ? parseInt(worldM[1], 10) : 0,
    uptimeSec: javaM ? parseInt(javaM[4], 10) : 0,
  };
  return NextResponse.json({ stats });
}
