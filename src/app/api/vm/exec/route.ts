import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { nativeExecAvailable, syncDbToDisk, syncDiskToDb } from '@/lib/workspace';
import { runShellStreaming } from '@/lib/sandbox';
import { vmExec } from '@/lib/vmshell';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * POST /api/vm/exec — run one shell command inside the user's own VM.
 *
 * Native engine (desktop/sandbox host): real bash as root in a private
 * namespace, synced with the user's persistent VM disk.
 * Cloud host: the VM shell interpreter over the Postgres-backed file system —
 * real file ops, real curl/wget, real node/python execution.
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { command?: string };
  const command = (body.command ?? '').slice(0, 8_000);
  if (!command.trim()) return NextResponse.json({ error: 'Command is empty' }, { status: 400 });

  const native = await nativeExecAvailable();
  if (native) {
    const root = await syncDbToDisk(user.id);
    const started = Date.now();
    const result = await runShellStreaming(command, () => {}, root);
    const sync = await syncDiskToDb(user.id, started);
    const output = [result.stdout, result.stderr && result.stderr.trim() ? `stderr:\n${result.stderr}` : '']
      .filter(Boolean)
      .join('\n')
      .slice(0, 60_000);
    return NextResponse.json({
      mode: 'native',
      ok: result.ok,
      output,
      sync: { written: sync.written.length, deleted: sync.deleted.length },
      timedOut: Boolean(result.timedOut),
    });
  }

  const res = await vmExec(user.id, command);
  return NextResponse.json({
    mode: 'cloud',
    ok: res.ok,
    output: res.output,
    cwd: res.cwd,
    exitCode: res.exitCode,
  });
}
