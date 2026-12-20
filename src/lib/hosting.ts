import { readFile, stat } from 'fs/promises';
import path from 'path';
import { db } from './db';
import { WORKSPACE_ROOT } from './sandbox';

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

function mimeFor(name: string): string {
  const ext = path.extname(name).slice(1).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

const NOT_FOUND_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>404 — Android Agent Hosting</title>
<style>body{background:#0a0a0a;color:#f2f2f0;font-family:system-ui;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.c{text-align:center;padding:2rem}h1{font-size:3rem;margin:0;color:#e0763c}p{color:#8f8d86}a{color:#e0763c}</style></head>
<body><div class="c"><h1>404</h1><p>This page is not part of the published site.</p><p><a href="/">&larr; Android Agent</a></p></div></body></html>`;

const SUSPENDED_HTML = NOT_FOUND_HTML.replace('This page is not part of the published site.', 'This site has been unpublished by its owner.');

/**
 * Serves a file for a hosted site. `asset` is the URL path after /s/{slug}
 * (empty string = site entry). Path-safe against workspace traversal.
 */
export async function serveHostedSite(slug: string, asset: string): Promise<Response> {
  const site = await db.hostedSite.findUnique({ where: { slug } });
  if (!site) {
    return new Response(NOT_FOUND_HTML, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  if (site.status !== 'ACTIVE') {
    return new Response(SUSPENDED_HTML, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }

  const rel = asset ? asset.replace(/^\/+/, '') : site.entryPath;
  const abs = path.resolve(WORKSPACE_ROOT, rel);
  if (!abs.startsWith(path.resolve(WORKSPACE_ROOT) + path.sep) && abs !== path.resolve(WORKSPACE_ROOT)) {
    return new Response(NOT_FOUND_HTML, { status: 400, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }

  try {
    const st = await stat(abs);
    if (!st.isFile()) throw new Error('not a file');
    const buf = await readFile(abs);
    return new Response(new Uint8Array(buf), {
      headers: {
        'content-type': mimeFor(abs),
        'cache-control': 'public, max-age=30',
      },
    });
  } catch {
    return new Response(NOT_FOUND_HTML, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
}
