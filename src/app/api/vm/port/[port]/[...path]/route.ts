import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * In-app dev-server preview proxy — /api/vm/port/<port>/<path>.
 *
 * Proxies HTTP to a dev server running on THIS host (ports 3100-3199) through
 * the app's own origin. This makes live previews work everywhere — including
 * preview panels that don't honor the XTransformPort gateway query (which was
 * serving the app's home page instead of the agent's app).
 *
 * HTML responses get a <base href> injected so relative asset URLs (scripts,
 * styles, images) resolve back through the proxy.
 */

const DEV_PORT_MIN = 3100;
const DEV_PORT_MAX = 3199;

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authenticate',
  'proxy-authorization', 'te', 'trailer', 'host', 'content-length',
]);

function withBase(html: string, base: string): string {
  if (/<base\s/i.test(html)) return html;
  const tag = `<base href="${base}">`;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head([^>]*)>/i, `<head$1>\n${tag}`);
  return `${tag}\n${html}`;
}

async function proxy(req: NextRequest, port: number, path: string[]) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  if (!Number.isInteger(port) || port < DEV_PORT_MIN || port > DEV_PORT_MAX) {
    return NextResponse.json({ error: 'Port out of range' }, { status: 400 });
  }

  const rel = (path ?? []).join('/');
  const target = new URL(`http://127.0.0.1:${port}/${rel}`);
  target.search = req.nextUrl.search;

  const headers = new Headers();
  for (const [k, v] of req.headers.entries()) {
      if (!HOP_BY_HOP.has(k.toLowerCase()) && !k.toLowerCase().startsWith('x-forwarded') && k.toLowerCase() !== 'cookie') {
      headers.set(k, v);
    }
  }
  headers.set('accept-encoding', 'identity');

  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : await req.arrayBuffer(),
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return NextResponse.json(
      { error: `Nothing is listening on port ${port} — start the dev server first (or wait for it to boot)` },
      { status: 502 },
    );
  }

  const outHeaders = new Headers();
  for (const [k, v] of upstream.headers.entries()) {
    if (!HOP_BY_HOP.has(k.toLowerCase())) outHeaders.set(k, v);
  }
  outHeaders.set('cache-control', 'no-store');

  const ctype = upstream.headers.get('content-type') ?? '';
  if (ctype.includes('text/html')) {
    const html = await upstream.text();
    const base = `/api/vm/port/${port}/`;
    outHeaders.delete('content-length');
    const patched = withBase(html, base.endsWith('/') ? base : `${base}/`);
    return new Response(patched, { status: upstream.status, headers: outHeaders });
  }

  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ port: string; path?: string[] }> }) {
  const { port, path } = await ctx.params;
  return proxy(req, Number(port), path ?? []);
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ port: string; path?: string[] }> }) {
  const { port, path } = await ctx.params;
  return proxy(req, Number(port), path ?? []);
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ port: string; path?: string[] }> }) {
  const { port, path } = await ctx.params;
  return proxy(req, Number(port), path ?? []);
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ port: string; path?: string[] }> }) {
  const { port, path } = await ctx.params;
  return proxy(req, Number(port), path ?? []);
}
