import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

const TOKEN_PREFIX = 'dlx_live_';

function listBody(userId: string) {
  return db.connectorToken.findMany({
    where: { userId, revoked: false },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      token: true,
      lastUsedAt: true,
      createdAt: true,
    },
  });
}

/** Lists the user's connector tokens (full values — needed to copy into the CLI). */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  return NextResponse.json({ tokens: await listBody(user.id) });
}

/** Creates a new connector token. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let name = 'My computer';
  try {
    const body = (await req.json()) as { name?: string };
    if (body.name?.trim()) name = body.name.trim().slice(0, 60);
  } catch {
    /* empty body allowed */
  }

  const token = `${TOKEN_PREFIX}${randomBytes(24).toString('hex')}`;
  const created = await db.connectorToken.create({
    data: { token, userId: user.id, name },
  });

  return NextResponse.json({
    token: {
      id: created.id,
      name: created.name,
      token: created.token,
      lastUsedAt: null,
      createdAt: created.createdAt.toISOString(),
    },
  });
}

/** Revokes a token by id. */
export async function DELETE(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const id = req.nextUrl.searchParams.get('id') ?? '';
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });

  await db.connectorToken.updateMany({
    where: { id, userId: user.id },
    data: { revoked: true },
  });
  return NextResponse.json({ tokens: await listBody(user.id) });
}
