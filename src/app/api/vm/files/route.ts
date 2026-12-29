import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { wsWrite, wsDelete, wsRead } from '@/lib/workspace';
import { vmList, vmMkdir, vmUsedBytes, vmFileCount, vmAllRows, vmMove, vmCopy } from '@/lib/vmfs';
import { importZipToWorkspace } from '@/lib/files';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * The user's VM file system over HTTP — powers the Files panel and editor.
 * GET  ?dir=<path>            → list entries
 * GET  ?path=<file>           → read one file (text or base64 when binary)
 * GET  ?tree=1                → full recursive tree
 * POST { path, content, mkdir? } → write/create (text or { binaryBase64 })
 * POST { importZip, targetDir? } → extract an uploaded zip into the workspace
 * DELETE ?path=<path>         → delete file or folder (recursive)
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const used = await vmUsedBytes(user.id);
  const count = await vmFileCount(user.id);
  const quotaBytes = 2 * 1024 * 1024 * 1024; // 2 GB — matches VM_QUOTA_BYTES

  if (sp.get('tree')) {
    const rows = await vmAllRows(user.id);
    return NextResponse.json({
      used,
      quotaBytes,
      count,
      tree: rows.map((r) => ({
        path: r.path,
        isDir: r.isDir,
        size: r.size,
        binary: r.binary,
        mime: r.mime,
        updatedAt: r.updatedAt.toISOString(),
      })),
    });
  }

  const dir = sp.get('dir');
  if (dir !== null) {
    const entries = await vmList(user.id, dir);
    return NextResponse.json({ used, quotaBytes, count, entries });
  }

  const path = sp.get('path');
  if (path) {
    const r = await wsRead(user.id, path);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 404 });
    return NextResponse.json(r);
  }

  const entries = await vmList(user.id, '');
  return NextResponse.json({ used, quotaBytes, count, entries });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as {
    path?: string;
    content?: string;
    binaryBase64?: string;
    mkdir?: string;
    importZip?: string;
    targetDir?: string;
    entryPoint?: string;
  };

  // ZIP → workspace import: extracts an uploaded archive (chat attachment or
  // Files-panel upload) into the VM so the builder can edit + host it.
  if (body.importZip) {
    const targetDir = (body.targetDir ?? '').trim().replace(/^\/+|\/+$/g, '');
    if (targetDir.split('/').includes('..')) {
      return NextResponse.json({ ok: false, error: 'targetDir cannot contain ".."' }, { status: 400 });
    }
    const res = await importZipToWorkspace(user.id, body.importZip, targetDir, wsWrite, body.entryPoint);
    return NextResponse.json(res, { status: res.ok ? 200 : 400 });
  }

  if (body.mkdir) {
    const res = await vmMkdir(user.id, body.mkdir);
    return NextResponse.json(res, { status: res.ok ? 200 : 400 });
  }

  const path = (body.path ?? '').trim();
  if (!path) return NextResponse.json({ ok: false, error: 'path is required' }, { status: 400 });

  const res = await wsWrite(user.id, path, body.binaryBase64 ?? body.content ?? '', {
    binary: Boolean(body.binaryBase64),
  });
  return NextResponse.json(res, { status: res.ok ? 200 : 400 });
}

export async function DELETE(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const path = req.nextUrl.searchParams.get('path');
  if (!path) return NextResponse.json({ ok: false, error: 'path is required' }, { status: 400 });
  const res = await wsDelete(user.id, path);
  return NextResponse.json(res, { status: res.ok ? 200 : 400 });
}

// Rename / move / duplicate — powers the file manager actions.
// PATCH { action: 'move' | 'copy', from, to }
export async function PATCH(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as {
    action?: 'move' | 'copy';
    from?: string;
    to?: string;
  };

  const from = (body.from ?? '').trim().replace(/^\/+|\/+$/g, '');
  const to = (body.to ?? '').trim().replace(/^\/+|\/+$/g, '');
  if (!from || !to) {
    return NextResponse.json({ ok: false, error: 'from and to are required' }, { status: 400 });
  }
  if (from.split('/').includes('..') || to.split('/').includes('..')) {
    return NextResponse.json({ ok: false, error: 'path cannot contain ".."' }, { status: 400 });
  }
  if (to === from || to.startsWith(`${from}/`)) {
    return NextResponse.json({ ok: false, error: 'destination cannot be inside the source' }, { status: 400 });
  }

  const res = body.action === 'copy' ? await vmCopy(user.id, from, to) : await vmMove(user.id, from, to);
  return NextResponse.json(res, { status: res.ok ? 200 : 400 });
}
