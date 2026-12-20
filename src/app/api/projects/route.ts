import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/projects — list the user's projects (newest activity first). */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const projects = await db.project.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: 'desc' },
    include: { _count: { select: { conversations: true } } },
  });
  return NextResponse.json({
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description ?? '',
      instructions: p.instructions ?? '',
      color: p.color,
      conversations: p._count.conversations,
      updatedAt: p.updatedAt.toISOString(),
    })),
  });
}

/** POST /api/projects — create a project { name, description?, instructions?, color? }. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    description?: string;
    instructions?: string;
    color?: string;
  };
  const name = (body.name ?? '').trim().slice(0, 80);
  if (!name) return NextResponse.json({ error: 'Project name is required' }, { status: 400 });
  const count = await db.project.count({ where: { userId: user.id } });
  if (count >= 25) return NextResponse.json({ error: 'Project limit reached (25)' }, { status: 400 });
  const project = await db.project.create({
    data: {
      userId: user.id,
      name,
      description: (body.description ?? '').trim().slice(0, 300) || null,
      instructions: (body.instructions ?? '').trim().slice(0, 8000) || null,
      color: /^#[0-9a-fA-F]{6}$/.test(body.color ?? '') ? body.color : null,
    },
  });
  return NextResponse.json({ project: { id: project.id, name: project.name } });
}

/** PATCH /api/projects — update a project { id, ...fields }. */
export async function PATCH(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    description?: string;
    instructions?: string;
    color?: string;
  };
  if (!body.id) return NextResponse.json({ error: 'id is required' }, { status: 400 });
  const data: Record<string, string | null> = {};
  if (body.name !== undefined) data.name = body.name.trim().slice(0, 80) || 'Untitled project';
  if (body.description !== undefined) data.description = body.description.trim().slice(0, 300) || null;
  if (body.instructions !== undefined) data.instructions = body.instructions.trim().slice(0, 8000) || null;
  if (body.color !== undefined) data.color = /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : null;
  await db.project.updateMany({ where: { id: body.id, userId: user.id }, data });
  return NextResponse.json({ ok: true });
}

/** DELETE /api/projects?id=<id> — delete a project (conversations are detached, not deleted). */
export async function DELETE(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });
  await db.project.deleteMany({ where: { id, userId: user.id } });
  return NextResponse.json({ ok: true });
}
