import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { listWorkspaceFiles } from '@/lib/sandbox';
import { hostingQuotaFor } from '@/lib/usage-constants';
import { randomBytes } from 'crypto';

export const runtime = 'nodejs';

interface PublishBody {
  slug?: string;
  entry?: string;
}

/** Lists the signed-in user's hosted sites. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const sites = await db.hostedSite.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
  });
  return NextResponse.json({
    sites: sites.map((s) => ({
      id: s.id,
      slug: s.slug,
      url: `/s/${s.slug}`,
      entryPath: s.entryPath,
      status: s.status,
      createdAt: s.createdAt.toISOString(),
    })),
  });
}

/** Publishes the current sandbox workspace as a hosted site. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let body: PublishBody = {};
  try {
    body = (await req.json()) as PublishBody;
  } catch {
    /* empty body allowed */
  }

  const count = await db.hostedSite.count({ where: { userId: user.id, status: 'ACTIVE' } });
  if (count >= hostingQuotaFor(user.plan)) {
    return NextResponse.json(
      { error: 'Hosting quota reached for your plan — unpublish one in the Files panel to free a slot, or upgrade.' },
      { status: 402 },
    );
  }

  const files = await listWorkspaceFiles();
  if (!files.length) return NextResponse.json({ error: 'Workspace is empty — nothing to publish' }, { status: 400 });

  const entry = (body.entry ?? '').trim() || 'index.html';
  const entryExists = files.some((f) => f.path === entry);
  const firstHtml = files.find((f) => f.path.toLowerCase().endsWith('.html'));
  if (!entryExists && !firstHtml) {
    return NextResponse.json({ error: 'No HTML entry found — build an index.html first' }, { status: 400 });
  }
  const entryPath = entryExists ? entry : firstHtml!.path;

  let slug = (body.slug ?? '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  if (!slug) slug = `site-${randomBytes(3).toString('hex')}`;
  if (/^(api|s|_next)$/.test(slug)) slug = `${slug}-app`;

  const clash = await db.hostedSite.findUnique({ where: { slug } });
  if (clash && clash.userId !== user.id) {
    slug = `${slug}-${randomBytes(2).toString('hex')}`;
  }

  const site = clash && clash.userId === user.id
    ? await db.hostedSite.update({
        where: { id: clash.id },
        data: { entryPath, status: 'ACTIVE', updatedAt: new Date() },
      })
    : await db.hostedSite.create({
        data: { slug, userId: user.id, entryPath },
      });

  return NextResponse.json({
    site: {
      id: site.id,
      slug: site.slug,
      url: `/s/${site.slug}`,
      entryPath: site.entryPath,
      status: site.status,
      createdAt: site.createdAt.toISOString(),
    },
    quota: hostingQuotaFor(user.plan),
  });
}
