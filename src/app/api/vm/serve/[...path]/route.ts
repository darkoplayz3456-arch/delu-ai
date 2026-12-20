import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { vmReadFile } from '@/lib/vmfs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Serves files from the signed-in user's VM workspace — the "localhost" style
 * live preview. /api/vm/serve/index.html → the workspace's index.html.
 * Images/media stream with their stored mime so <img src="/api/vm/serve/images/x.png">
 * works inside previewed HTML.
 */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ path?: string[] }> },
) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const { path: segments } = await ctx.params;
  const rel = (segments ?? []).join('/');
  if (!rel) return NextResponse.json({ error: 'Path is required' }, { status: 400 });

  const row = await vmReadFile(user.id, rel);
  if (!row.ok || row.content === undefined) {
    return NextResponse.json({ error: row.error ?? 'Not found' }, { status: 404 });
  }

  if (row.binary) {
    const buf = Buffer.from(row.content, 'base64');
    return new Response(new Uint8Array(buf), {
      headers: {
        'content-type': row.mime || 'application/octet-stream',
        'cache-control': 'no-store',
      },
    });
  }
  const mime = row.mime || 'text/plain';
  const body = mime.includes('html')
    ? injectPreviewBanner(row.content)
    : row.content;
  return new Response(body, {
    headers: {
      'content-type': mime.startsWith('text/') ? `${mime}; charset=utf-8` : mime,
      'cache-control': 'no-store',
    },
  });
}

/** Injects a small "hosted by Android Agent VM" ribbon + base tag into HTML previews. */
function injectPreviewBanner(html: string): string {
  if (/<base\s/i.test(html)) return html;
  const base = '<base href="/api/vm/serve/">\n';
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>\n${base}`);
  }
  return `${base}\n${html}`;
}
