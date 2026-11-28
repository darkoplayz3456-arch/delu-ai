import { NextRequest } from 'next/server';
import { serveHostedSite } from '@/lib/hosting';

export const runtime = 'nodejs';

/** Static assets of a hosted site: /s/{slug}/styles.css etc. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ slug: string; path: string[] }> }) {
  const { slug, path } = await ctx.params;
  return serveHostedSite(slug, (path ?? []).join('/'));
}
