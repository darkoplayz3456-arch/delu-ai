import { NextResponse } from 'next/server';
import { mcExec, MC_DIR, MC_STATUS } from '@/lib/mc';
import { requireMcUser, requireMcAdmin } from '@/lib/mc-auth';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const MAX_TEXT_BYTES = 200_000;

/** Confines a user-supplied path inside /opt/kkmc and returns null on traversal. */
function safeRel(raw: string): string | null {
  const rel = (raw || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (rel.includes('..') || rel.includes('\0') || rel.length > 300) return null;
  return rel || '';
}

async function loadOwned(id: string, req: Request) {
  const adminAuth = await requireMcAdmin(req).catch(() => ({ actor: null, res: null }) as { actor: null; res: null });
  if (adminAuth.actor) return { server: await db.mcServer.findUnique({ where: { id } }), res: null as null };
  const auth = await requireMcUser(req);
  if (!auth.actor) return { server: null, res: auth.res };
  const server = await db.mcServer.findFirst({ where: { id, userId: auth.actor.id, status: { not: MC_STATUS.DELETED } } });
  return { server, res: null as null };
}

interface FileRow {
  name: string;
  size: number;
  isDir: boolean;
  mtime: string;
}

/** GET /api/mc/servers/[id]/files?path= — directory listing (ls -la parse). */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const owned = await loadOwned(id, req);
  if (owned.res) return owned.res;
  if (!owned.server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  const url = new URL(req.url);
  const rel = safeRel(url.searchParams.get('path') ?? '');
  if (rel === null) return NextResponse.json({ error: 'bad path' }, { status: 400 });
  const action = url.searchParams.get('action') ?? 'list';
  const abs = `${MC_DIR}${rel ? `/${rel}` : ''}`;

  if (!owned.server.sandboxId) return NextResponse.json({ error: 'Server not provisioned yet' }, { status: 400 });

  if (action === 'read') {
    const r = await mcExec(owned.server.sandboxId, `head -c ${MAX_TEXT_BYTES} "${abs}" | base64 -w0`, 30);
    if (!r.ok) return NextResponse.json({ error: `read failed: ${(r.error || r.output).slice(0, 140)}` }, { status: 400 });
    const content = r.output ? Buffer.from(r.output, 'base64').toString('utf8') : '';
    return NextResponse.json({ content, truncated: r.output.length >= MAX_TEXT_BYTES });
  }

  const r = await mcExec(
    owned.server.sandboxId,
    `cd "${abs}" 2>/dev/null && pwd -P && ls -la --time-style=long-iso | tail -n +2 || echo LIST_FAIL`,
    30,
  );
  if (!r.ok || r.output.includes('LIST_FAIL')) {
    return NextResponse.json({ error: `listing failed: ${(r.error || r.output).slice(0, 140)}` }, { status: 400 });
  }
  const rows: FileRow[] = [];
  for (const line of r.output.split('\n').slice(1)) {
    const m = line.match(/^([d-])\S+\s+\S+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+(\S+)\s+(.*)$/);
    if (!m) continue;
    const [, type, size, mtime, nameRaw] = m;
    const name = nameRaw.replace(/ -> .*$/, '');
    if (name === '.' || name === '..') continue;
    rows.push({ name, size: parseInt(size, 10), isDir: type === 'd', mtime });
  }
  return NextResponse.json({ path: rel, files: rows });
}

/** POST /api/mc/servers/[id]/files — write / mkdir / delete / rename. */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const owned = await loadOwned(id, req);
  if (owned.res) return owned.res;
  if (!owned.server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });
  if (!owned.server.sandboxId) return NextResponse.json({ error: 'Server not provisioned yet' }, { status: 400 });

  let body: { action?: string; path?: string; to?: string; content?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }
  const rel = safeRel(body.path ?? '');
  if (rel === null || rel === '') return NextResponse.json({ error: 'bad path' }, { status: 400 });
  const abs = `${MC_DIR}/${rel}`;

  const action = body.action ?? '';
  if (action === 'write') {
    const content = typeof body.content === 'string' ? body.content : '';
    if (Buffer.byteLength(content, 'utf8') > MAX_TEXT_BYTES) {
      return NextResponse.json({ error: `file too large (max ${(MAX_TEXT_BYTES / 1000).toFixed(0)}KB via the panel)` }, { status: 400 });
    }
    const b64 = Buffer.from(content, 'utf8').toString('base64');
    const r = await mcExec(owned.server.sandboxId, `echo '${b64}' | base64 -d > "${abs}" && echo WRITE_OK`, 30);
    if (!r.output.includes('WRITE_OK')) return NextResponse.json({ error: 'write failed' }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  if (action === 'mkdir') {
    const r = await mcExec(owned.server.sandboxId, `mkdir -p "${abs}" && echo MKDIR_OK`, 20);
    if (!r.output.includes('MKDIR_OK')) return NextResponse.json({ error: 'mkdir failed' }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  if (action === 'delete') {
    const r = await mcExec(owned.server.sandboxId, `rm -rf -- "${abs}" && echo DEL_OK`, 30);
    if (!r.output.includes('DEL_OK')) return NextResponse.json({ error: 'delete failed' }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  if (action === 'rename') {
    const to = safeRel(body.to ?? '');
    if (!to) return NextResponse.json({ error: 'bad target' }, { status: 400 });
    const r = await mcExec(owned.server.sandboxId, `mv "${abs}" "${MC_DIR}/${to}" && echo REN_OK`, 20);
    if (!r.output.includes('REN_OK')) return NextResponse.json({ error: 'rename failed' }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: `Unknown action "${action}"` }, { status: 400 });
}
