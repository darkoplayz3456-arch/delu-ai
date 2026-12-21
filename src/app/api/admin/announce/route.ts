import { NextRequest, NextResponse } from 'next/server';
import { flushDbNow } from '@/lib/db';
import { dbx } from '@/lib/security';
import { adminForbidden, requireAdmin } from '@/lib/admin';
import { assertSafeString, clientIpHash, recordSecurityEvent } from '@/lib/security';

export const runtime = 'nodejs';

const LEVELS = ['info', 'warning', 'critical'];

/* POST /api/admin/announce { title, body, level } — publish an announcement.
 * POST /api/admin/announce { deleteId } — soft-delete (active=false).
 * DELETE /api/admin/announce?id=<id> — same soft-delete via query param. */
export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return adminForbidden();

  let body: { title?: unknown; body?: unknown; level?: unknown; deleteId?: unknown };
  try {
    body = (await req.json()) as { title?: unknown; body?: unknown; level?: unknown; deleteId?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // Soft-delete path.
  const deleteId = assertSafeString(body.deleteId, 64);
  if (deleteId) {
    const result = await dbx.announcement
      .updateMany({ where: { id: deleteId }, data: { active: false } })
      .catch(() => ({ count: 0 }));
    if (result.count === 0) {
      return NextResponse.json({ error: 'Announcement not found' }, { status: 404 });
    }
    await recordSecurityEvent({
      userId: admin.id,
      ipHash: clientIpHash(req),
      kind: 'admin_action',
      detail: `${admin.email} deactivated announcement ${deleteId}`,
    });
    await flushDbNow();
    return NextResponse.json({ ok: true, deletedId: deleteId });
  }

  const title = assertSafeString(body.title, 120);
  const text = assertSafeString(body.body, 2000);
  const level =
    typeof body.level === 'string' && LEVELS.includes(body.level) ? body.level : null;
  if (!title) {
    return NextResponse.json({ error: 'title is required (max 120 chars)' }, { status: 400 });
  }
  if (!text) {
    return NextResponse.json({ error: 'body is required (max 2000 chars)' }, { status: 400 });
  }
  if (!level) {
    return NextResponse.json({ error: 'level must be info, warning or critical' }, { status: 400 });
  }

  const announcement = await dbx.announcement
    .create({ data: { title, body: text, level, createdById: admin.id } })
    .catch(() => null);
  if (!announcement) {
    return NextResponse.json({ error: 'Could not create the announcement' }, { status: 500 });
  }

  await recordSecurityEvent({
    userId: admin.id,
    ipHash: clientIpHash(req),
    kind: 'admin_action',
    detail: `${admin.email} published a ${level} announcement: "${title}"`,
  });
  await flushDbNow();

  return NextResponse.json({
    announcement: {
      id: announcement.id,
      title: announcement.title,
      body: announcement.body,
      level: announcement.level,
      active: announcement.active,
      createdAt: announcement.createdAt.toISOString(),
    },
  });
}

export async function DELETE(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return adminForbidden();

  const id = assertSafeString(req.nextUrl.searchParams.get('id'), 64);
  if (!id) {
    return NextResponse.json({ error: 'id query parameter is required' }, { status: 400 });
  }

  const result = await dbx.announcement
    .updateMany({ where: { id }, data: { active: false } })
    .catch(() => ({ count: 0 }));
  if (result.count === 0) {
    return NextResponse.json({ error: 'Announcement not found' }, { status: 404 });
  }

  await recordSecurityEvent({
    userId: admin.id,
    ipHash: clientIpHash(req),
    kind: 'admin_action',
    detail: `${admin.email} deactivated announcement ${id}`,
  });
  await flushDbNow();

  return NextResponse.json({ ok: true, deletedId: id });
}
