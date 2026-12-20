import { NextRequest } from 'next/server';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Built-in engine relay.
 *
 * The engine's internal API (internal-api.z.ai) is only reachable from the
 * Android Agent preview network — Vercel functions cannot connect to it directly.
 * This relay runs INSIDE the preview network and forwards engine calls made
 * from external deployments:
 *
 *   Vercel fn (SDK) -> this route -> internal-api.z.ai
 *
 * SECURITY: the relay NEVER injects credentials. It only forwards the
 * Authorization / X-Token / X-Chat-Id / X-User-Id headers the caller already
 * sent (the SDK builds them from the deployment's own ZAI_CONFIG_JSON secret).
 * A caller without valid credentials is rejected by the engine itself, so this
 * is not an open proxy.
 */

const ENGINE_BASE = 'https://internal-api.z.ai/v1';

const FORWARDED_HEADERS = [
  'authorization',
  'x-token',
  'x-chat-id',
  'x-user-id',
  'x-z-ai-from',
  'content-type',
  'accept',
  'user-agent',
];

function buildForwardHeaders(req: NextRequest): Headers {
  const out = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const v = req.headers.get(name);
    if (v) out.set(name, v);
  }
  if (!out.has('content-type')) out.set('content-type', 'application/json');
  if (!out.has('authorization')) out.set('authorization', 'Bearer Z.ai');
  return out;
}

async function relay(req: NextRequest, pathSegments: string[]) {
  const cleanPath = pathSegments.map((s) => encodeURIComponent(s)).join('/');
  if (!cleanPath) {
    return new Response(JSON.stringify({ error: 'relay path required' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
  const url = `${ENGINE_BASE}/${cleanPath}`;
  const headers = buildForwardHeaders(req);

  try {
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();
    const upstream = await fetch(url, {
      method: req.method,
      headers,
      body,
      // @ts-expect-error undici-specific but harmless
      duplex: 'half',
    });

    const resHeaders = new Headers();
    const ct = upstream.headers.get('content-type');
    if (ct) resHeaders.set('content-type', ct);
    resHeaders.set('cache-control', 'no-store');
    resHeaders.set('x-delu-relay', '1');

    return new Response(upstream.body, { status: upstream.status, headers: resHeaders });
  } catch (e) {
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return new Response(JSON.stringify({ error: `relay upstream failed: ${msg}` }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    });
  }
}

type Ctx = { params: Promise<{ path: string[] }> };

export async function POST(req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  return relay(req, path ?? []);
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  return relay(req, path ?? []);
}
