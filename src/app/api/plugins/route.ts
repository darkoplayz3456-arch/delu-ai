import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { PLUGINS } from '@/lib/plugins';

export const runtime = 'nodejs';

/** Catalog + the user's configured state. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const catalog = PLUGINS.map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    description: p.description,
    icon: p.icon,
    docsUrl: p.docsUrl,
    keyless: p.auth === 'none',
    fields: p.fields.map((x) => ({ name: x.name, label: x.label, placeholder: x.placeholder, secret: x.secret ?? false })),
    actions: p.actions.map((a) => ({ id: a.id, name: a.name, description: a.description })),
  }));

  const rows = await db.pluginKey.findMany({ where: { userId: user.id } });
  const configured: Record<string, { enabled: boolean; updatedAt: string }> = {};
  for (const row of rows) {
    configured[row.pluginId] = { enabled: row.enabled, updatedAt: row.updatedAt.toISOString() };
  }

  return NextResponse.json({ catalog, configured });
}

/** Save keys and/or toggle a plugin for this user. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let body: { pluginId?: string; keys?: Record<string, string>; enabled?: boolean };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const pluginId = (body.pluginId ?? '').trim().toLowerCase();
  const plugin = PLUGINS.find((p) => p.id === pluginId);
  if (!plugin) return NextResponse.json({ error: 'Unknown plugin' }, { status: 404 });

  const existing = await db.pluginKey.findUnique({
    where: { userId_pluginId: { userId: user.id, pluginId } },
  });

  // Merge keys: omitted keys preserve stored ones (so toggling doesn't wipe).
  const incoming = body.keys ?? {};
  const cleaned: Record<string, string> = {};
  for (const field of plugin.fields) {
    const v = String(incoming[field.name] ?? '').trim();
    if (v) cleaned[field.name] = v;
  }
  const mergedKeys =
    Object.keys(cleaned).length > 0
      ? JSON.stringify({ ...((JSON.parse(existing?.keysJson ?? '{}') as Record<string, string>) ?? {}), ...cleaned })
      : existing?.keysJson ?? '{}';

  // A keyed plugin must have all fields filled to be enabled.
  const parsedKeys = JSON.parse(mergedKeys) as Record<string, string>;
  const allFilled = plugin.auth === 'none' || plugin.fields.every((x) => (parsedKeys[x.name] ?? '').trim().length > 0);
  const enabled = body.enabled === undefined ? existing?.enabled ?? true : body.enabled;
  if (enabled && !allFilled) {
    return NextResponse.json(
      { error: `Missing credentials: ${plugin.fields.filter((x) => !(parsedKeys[x.name] ?? '').trim()).map((x) => x.label).join(', ')}` },
      { status: 400 },
    );
  }

  const data = { keysJson: mergedKeys, enabled };
  await db.pluginKey.upsert({
    where: { userId_pluginId: { userId: user.id, pluginId } },
    update: data,
    create: { userId: user.id, pluginId, ...data },
  });

  return NextResponse.json({ ok: true });
}

/** Remove a stored key. */
export async function DELETE(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const pluginId = req.nextUrl.searchParams.get('pluginId')?.trim().toLowerCase() ?? '';
  if (!pluginId) return NextResponse.json({ error: 'pluginId is required' }, { status: 400 });

  await db.pluginKey.deleteMany({ where: { userId: user.id, pluginId } });
  return NextResponse.json({ ok: true });
}
