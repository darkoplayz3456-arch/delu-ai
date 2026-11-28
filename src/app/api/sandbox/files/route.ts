import { NextRequest } from 'next/server';
import { listWorkspaceFiles, readWorkspaceFile } from '@/lib/sandbox';

export const runtime = 'nodejs';

// GET /api/sandbox/files            -> list workspace files
// POST /api/sandbox/files { path }  -> read a workspace file as text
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
