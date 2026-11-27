import { NextRequest } from 'next/server';
import { readFile, stat } from 'fs/promises';
import path from 'path';
import { WORKSPACE_ROOT } from '@/lib/sandbox';

export const runtime = 'nodejs';

const MIME_BY_EXT: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
};

/**
 * Serves a raw file from the sandbox workspace for the Preview iframe.
 * Path-safe: the resolved file must stay inside the workspace root.
 */
export async function GET(req: NextRequest) {
  const rel = req.nextUrl.searchParams.get('path') ?? '';
  if (!rel) {
    return new Response(JSON.stringify({ error: 'path is required' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  const abs = path.resolve(WORKSPACE_ROOT, rel);
  if (!abs.startsWith(path.resolve(WORKSPACE_ROOT) + path.sep) && abs !== path.resolve(WORKSPACE_ROOT)) {
    return new Response(JSON.stringify({ error: 'Invalid path' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  try {
    const st = await stat(abs);
    if (!st.isFile()) throw new Error('not a file');
    const buf = await readFile(abs);
    const ext = path.extname(abs).slice(1).toLowerCase();
    const mime = MIME_BY_EXT[ext] ?? 'application/octet-stream';
    return new Response(new Uint8Array(buf), {
      headers: {
        'content-type': mime,
        'cache-control': 'no-cache',
        'x-frame-options': 'SAMEORIGIN',
      },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'File not found in workspace' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }
}
