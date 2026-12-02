import { NextRequest } from 'next/server';
import { listWorkspaceFiles, readWorkspaceFile, writeWorkspaceFile } from '@/lib/sandbox';

export const runtime = 'nodejs';

// GET   /api/sandbox/files                  -> list workspace files
// POST  /api/sandbox/files { path }         -> read a workspace file as text
// PUT   /api/sandbox/files { path, content }-> write a workspace file (IDE editor save)
export async function GET() {
  const files = await listWorkspaceFiles();
  return new Response(JSON.stringify({ files }), {
    headers: { 'content-type': 'application/json' },
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { path?: string };
    const r = await readWorkspaceFile(body.path ?? '');
    return new Response(JSON.stringify(r), {
      status: r.ok ? 200 : 404,
      headers: { 'content-type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid request' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = (await req.json()) as { path?: string; content?: string };
    if (typeof body.content !== 'string') {
      return new Response(JSON.stringify({ ok: false, error: 'content is required' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }
    const r = await writeWorkspaceFile(body.path ?? '', body.content);
    return new Response(JSON.stringify(r), {
      status: r.ok ? 200 : 400,
      headers: { 'content-type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid request' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
}
