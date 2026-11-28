import { NextRequest } from 'next/server';
import { serveHostedSite } from '@/lib/hosting';

export const runtime = 'nodejs';

/** Entry page of a hosted site: /s/{slug} */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return serveHostedSite(slug, '');
}
