import { NextRequest, NextResponse } from 'next/server';
import { zipSync, strToU8 } from 'fflate';
import { randomBytes } from 'crypto';
import { readFile, stat } from 'fs/promises';
import { createReadStream } from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { db, flushDbNow, forceRefreshDb } from '@/lib/db';
import {
  SESSION_COOKIE,
  clearedCookieOptions,
  createSession,
  destroySession,
  ensureUserRow,
  getSessionUser,
  hashPassword,
  sessionCookieOptions,
  validateCredentials,
  verifyPassword,
} from '@/lib/auth';
import { getStoredFile, resolveUploadPath, saveUploadedFile, archiveSourcePath, storedFileVisibleToUser, type StoredFileData } from '@/lib/files';
import {
  archiveFormatForName,
  guessArchiveEntryMime,
  openArchiveEntryStream,
  readArchiveEntry,
} from '@/lib/zipfs';
import { vmList, vmReadText, vmReadFile, vmAllRows } from '@/lib/vmfs';
import { deployToVercel, deleteVercelProject } from '@/lib/vercel';
import { collectDeployableFiles } from '@/lib/netlify';
import { hasSecret } from '@/lib/secrets';
import { wsWrite } from '@/lib/workspace';
import { nativeExecAvailable } from '@/lib/workspace';
import {
  DEV_PORT_MAX,
  DEV_PORT_MIN,
  WORKSPACE_ROOT,
  listDevServers,
  listWorkspaceFiles,
  readWorkspaceFile,
  runCode,
  startDevServer,
  stopDevServer,
  writeWorkspaceFile,
} from '@/lib/sandbox';
import { hostingQuotaFor, planDef } from '@/lib/usage-constants';
import { PLUGINS } from '@/lib/plugins';
import { runAgent } from '@/lib/agent';
import type { RunState } from '@/lib/agent';
import { findSkills, skillsByCategory, countSkills } from '@/lib/skills';
import { getUsageSummary } from '@/lib/usage';
import { ensureSuperAdmin } from '@/lib/admin';
import {
  authFailuresBlocked,
  clearAuthFailures,
  clientIpHash,
  dbx,
  rateLimit,
  recordSecurityEvent,
  trackAuthFailure,
} from '@/lib/security';
import type {
  AttachmentRef,
  ChatStreamEvent,
  ConversationDetail,
  SandboxLanguage,
  ScheduleKind,
  ScheduledTaskView,
  StoredMessage,
  ToolCallInfo,
} from '@/lib/types';

export const runtime = 'nodejs';
// Hobby-friendly: shared cap for every merged endpoint.
export const maxDuration = 300;

/* ============================================================================
 * Catch-all API dispatcher.
 *
 * Consolidates 30 legacy /api routes into ONE serverless function while keeping
 * every URL byte-compatible with the previous per-directory route files.
 * URL mapping (seg = the catch-all path segments after /api):
 *   auth:        seg[1] = device | login | logout | me | register
 *   conversations: seg[1] undefined -> list/create; seg[1] = id -> detail
 *   files:       seg[1] = 'upload' -> upload; seg[2] = 'raw' with seg[1] = fileId -> raw download
 *   host:        seg[1] undefined -> list/publish; seg[1] = id -> DELETE (unpublish)
 *   pc:          seg[1] = connector | list | pair | token | validate
 *   plans:       seg[1] = 'checkout'
 *   plugins:     seg[1] undefined
 *   sandbox:     seg[1] = files | ports | preview | run; raw file: seg[1]='files', seg[2]='raw'
 *   schedule:    seg[1] undefined -> list/create; seg[1]='run' -> run; else seg[1]=id -> PATCH/DELETE
 *   skills:      seg[1] undefined
 *   usage:       seg[1] undefined
 *   voice:       seg[1] = speak | transcribe
 * Unknown path -> 404 { error: 'Not found' }; known path + unsupported method -> 405.
 * ========================================================================== */

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/auth/device — REMOVED (sign-in is required).
 * ------------------------------------------------------------------------- */

async function authDevicePOST(req: NextRequest) {
  // SIGN-IN IS REQUIRED on K K Cloud — anonymous device accounts were
  // removed by owner directive. The endpoint answers 410 Gone so stale
  // clients fail fast instead of silently minting an account.
  void req;
  void recordSecurityEvent({
    kind: 'auth_fail',
    detail: 'device sign-in attempted after removal (sign-in is required)',
    ipHash: clientIpHash(req),
  });
  return NextResponse.json(
    { error: 'Sign-in is required to use K K Cloud — create an account or sign in with Google.' },
    { status: 410 },
  );
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/auth/login
 * ------------------------------------------------------------------------- */
interface LoginBody {
  email?: string;
  password?: string;
}

async function authLoginPOST(req: NextRequest) {
  // IP throttle: 8 attempts per minute (shared across all accounts).
  const rl = rateLimit(req, 'login', 8, 60_000);
  if (!rl.ok) {
    void recordSecurityEvent({
      kind: 'rate_limit',
      detail: 'login rate limit hit',
      ipHash: clientIpHash(req),
    });
    return NextResponse.json({ error: 'Too many attempts — try again in a minute' }, { status: 429 });
  }

  let body: LoginBody;
  try {
    body = (await req.json()) as LoginBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const email = (body.email ?? '').trim().toLowerCase();
  const password = body.password ?? '';
  if (!email || !password) {
    return NextResponse.json({ error: 'Email and password are required' }, { status: 400 });
  }

  // Per-email lockout: 5 failures in 10 minutes.
  if (authFailuresBlocked(email)) {
    return NextResponse.json(
      { error: 'Too many failed attempts — try again in 10 minutes' },
      { status: 429 },
    );
  }

  const user = await dbx.user.findUnique({ where: { email } }).catch(() => null);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    // Generic error — never reveal whether the email or password was wrong.
    const attempts = trackAuthFailure(email);
    if (attempts >= 3) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: `Failed sign-in attempt #${attempts} for ${email}`,
        ipHash: clientIpHash(req),
      });
    }
    return NextResponse.json({ error: 'Wrong email or password' }, { status: 401 });
  }
  clearAuthFailures(email);

  if (user.suspended) {
    return NextResponse.json(
      { error: `Your account is suspended: ${user.suspendedReason ?? 'contact the administrator'}` },
      { status: 403 },
    );
  }

  const { token, expiresAt } = createSession(user);
  const res = NextResponse.json({
    user: { id: user.id, email: user.email, name: user.name, plan: user.plan ?? 'FREE', role: (user as typeof user & { role?: string }).role ?? 'USER' },
    token,
  });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
  return res;
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/auth/logout
 * ------------------------------------------------------------------------- */
async function authLogoutPOST(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token) await destroySession(token).catch(() => {});
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, '', clearedCookieOptions());
  return res;
}

/* ---------------------------------------------------------------------------
 * Merged handler: GET /api/auth/me
 * ------------------------------------------------------------------------- */
async function authMeGET(req: NextRequest) {
  // Fire-and-forget bootstrap: guarantees the super-admin account and the
  // welcome announcement exist (idempotent, never blocks or breaks /me).
  void ensureSuperAdmin().catch(() => {});

  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ user: null });

  // Resolve the live row: suspension is enforced server-side (a stolen token
  // cannot outlive a suspension), and role/plan come fresh from the DB.
  let row: {
    suspended: boolean;
    suspendedReason: string | null;
    role: string;
    plan: string;
    lastSeenAt: Date | null;
  } | null = null;
  try {
    row = await dbx.user.findUnique({
      where: { id: user.id },
      select: {
        suspended: true,
        suspendedReason: true,
        role: true,
        plan: true,
        lastSeenAt: true,
      },
    });
  } catch {
    row = null;
  }

  if (row?.suspended) {
    return NextResponse.json({
      user: null,
      suspended: true,
      reason: row.suspendedReason ?? 'contact the administrator',
    });
  }

  // Keep "active today" telemetry warm — throttled to once per 5 minutes.
  if (row && (!row.lastSeenAt || Date.now() - row.lastSeenAt.getTime() > 5 * 60_000)) {
    try {
      await dbx.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } });
      await flushDbNow();
    } catch {
      /* telemetry is best-effort */
    }
  }

  return NextResponse.json({
    user: {
      ...user,
      plan: row?.plan ?? user.plan,
      role: row?.role ?? 'USER',
    },
  });
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/auth/register
 * ------------------------------------------------------------------------- */
interface RegisterBody {
  email?: string;
  password?: string;
  name?: string;
}

async function authRegisterPOST(req: NextRequest) {
  // Abuse throttle: 5 registrations per minute per IP.
  const rl = rateLimit(req, 'register', 5, 60_000);
  if (!rl.ok) {
    void recordSecurityEvent({
      kind: 'rate_limit',
      detail: 'register rate limit hit',
      ipHash: clientIpHash(req),
    });
    return NextResponse.json({ error: 'Too many attempts — try again in a minute' }, { status: 429 });
  }

  let body: RegisterBody;
  try {
    body = (await req.json()) as RegisterBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const email = (body.email ?? '').trim().toLowerCase();
  const password = body.password ?? '';
  const name = (body.name ?? '').trim().slice(0, 80) || email.split('@')[0] || null;

  const invalid = validateCredentials(email, password);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  const existing = await db.user.findUnique({ where: { email } }).catch(() => null);
  if (existing) {
    return NextResponse.json(
      { error: 'An account with this email already exists — sign in instead.' },
      { status: 409 },
    );
  }

  let user;
  try {
    user = await ensureUserRow({ email, name, passwordHash: hashPassword(password) });
  } catch {
    return NextResponse.json({ error: 'Could not create your account — try again' }, { status: 500 });
  }

  await flushDbNow();

  const { token, expiresAt } = createSession(user);
  const res = NextResponse.json({
    user: { id: user.id, email: user.email, name: user.name, plan: user.plan ?? 'FREE', role: (user as typeof user & { role?: string }).role ?? 'USER' },
    token,
  });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
  return res;
}

/* ---------------------------------------------------------------------------
 * Merged handlers: GET/POST /api/conversations
 * ------------------------------------------------------------------------- */
let lastListRefreshAt = 0

async function conversationsGET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  // Cross-instance convergence: the sidebar is the user's map of their chats —
  // a warm instance serving a stale snapshot (another instance just recorded
  // a run) must pull the newest rows before listing. Guarded to once per 5s.
  if (Date.now() - lastListRefreshAt > 5_000) {
    lastListRefreshAt = Date.now();
    await forceRefreshDb();
  }

  const conversations = await db.conversation.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: 'desc' },
    take: 200,
    select: { id: true, title: true, createdAt: true, updatedAt: true },
  });
  return NextResponse.json({ conversations });
}

async function conversationsPOST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let title = 'New chat';
  let projectId: string | undefined;
  try {
    const body = (await req.json()) as { title?: string; projectId?: string };
    if (body.title && body.title.trim()) title = body.title.trim().slice(0, 80);
    if (body.projectId && /^[a-zA-Z0-9_-]+$/.test(body.projectId)) {
      const project = await db.project.findFirst({ where: { id: body.projectId, userId: user.id }, select: { id: true } });
      if (project) projectId = project.id;
    }
  } catch {
    /* empty body is fine */
  }
  const conversation = await db.conversation.create({
    data: { title, userId: user.id, projectId },
    // The user row lives on whatever instance minted the session — guarantee
    // the FK target exists HERE before inserting (multi-instance safe).
  }).catch(async () => {
    await ensureUserRow({ email: user.email });
    return db.conversation.create({ data: { title, userId: user.id, projectId } });
  });
  // Flush NOW so the next request (POST /api/chat, possibly on another
  // lambda) finds this row — kills the "conversation not found" race.
  await flushDbNow();
  return NextResponse.json({ conversation: { ...conversation, messages: [] } }, { status: 201 });
}

/* ---------------------------------------------------------------------------
 * Merged handlers: GET/PATCH/DELETE /api/conversations/<id>
 * ------------------------------------------------------------------------- */
function conversationsParseJsonArray<T>(raw: string | null): T[] | undefined {
  try {
    return raw ? (JSON.parse(raw) as T[]) : undefined;
  } catch {
    return undefined;
  }
}

function conversationsUnauthorized() {
  return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
}

async function conversationsDetailGET(req: NextRequest, id: string) {
  const user = await getSessionUser(req);
  if (!user) return conversationsUnauthorized();
  const findConv = () =>
    db.conversation.findFirst({
      where: { id, userId: user.id },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
  let conversation = await findConv().catch(() => null);
  if (!conversation) {
    // Cross-instance race — the durable snapshot merge (GitHub transport)
    // takes a few seconds. ONE retry was not enough on cold deploys and the
    // boot-restore treated the 404 as a dead conversation, wiping the chat
    // back to the home screen ("it replied, then the app reset"). Retry the
    // force-refresh loop up to 4 rounds like POST /api/chat does.
    for (let attempt = 0; attempt < 4 && !conversation; attempt++) {
      await forceRefreshDb();
      await new Promise((r) => setTimeout(r, 600 + attempt * 800));
      conversation = await findConv().catch(() => null);
    }
  }
  if (conversation && conversation.messages.length === 0 && conversation.updatedAt.getTime() > conversation.createdAt.getTime() + 1500) {
    // The conversation shows activity (title/updatedAt bumped) but zero
    // messages locally — this instance's snapshot predates the message rows.
    // Force-merge once more before answering so the thread never renders empty.
    await forceRefreshDb();
    conversation = await findConv().catch(() => null);
  }
  if (!conversation) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
  }
  const messages: StoredMessage[] = conversation.messages.map((m) => ({
    id: m.id,
    role: m.role as StoredMessage['role'],
    content: m.content,
    attachments: conversationsParseJsonArray<AttachmentRef>(m.attachments),
    toolCalls: conversationsParseJsonArray<ToolCallInfo>(m.toolCalls),
    createdAt: m.createdAt.toISOString(),
  }));
  const detail: ConversationDetail = {
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
    messages,
  };
  return NextResponse.json({ conversation: detail });
}

async function conversationsDetailPATCH(req: NextRequest, id: string) {
  const user = await getSessionUser(req);
  if (!user) return conversationsUnauthorized();
  try {
    const body = (await req.json()) as { title?: string };
    if (!body.title?.trim()) {
      return NextResponse.json({ error: 'title is required' }, { status: 400 });
    }
    const existing = await db.conversation.findFirst({ where: { id, userId: user.id } });
    if (!existing) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    const conversation = await db.conversation.update({
      where: { id },
      data: { title: body.title.trim().slice(0, 120) },
    });
    return NextResponse.json({ conversation });
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
}

async function conversationsDetailDELETE(req: NextRequest, id: string) {
  const user = await getSessionUser(req);
  if (!user) return conversationsUnauthorized();
  try {
    const existing = await db.conversation.findFirst({ where: { id, userId: user.id } });
    if (!existing) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    await db.conversation.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
  }
}

/* ---------------------------------------------------------------------------
 * Merged handler: GET /api/files/<id>/raw  (binary download, content-type kept)
 * ------------------------------------------------------------------------- */
const FILES_RAW_MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json',
  js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', ts: 'text/typescript',
  tsx: 'text/typescript', jsx: 'text/javascript', py: 'text/x-python', rb: 'text/x-ruby',
  go: 'text/x-go', rs: 'text/x-rust', java: 'text/x-java', c: 'text/x-c', cpp: 'text/x-c++',
  html: 'text/html', htm: 'text/html', css: 'text/css', xml: 'application/xml',
  yml: 'text/yaml', yaml: 'text/yaml', toml: 'text/plain', sh: 'text/x-sh',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/x-m4v',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
};

function filesRawGuessMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return FILES_RAW_MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

async function filesRawGET(req: NextRequest, id: string) {
  const user = await getSessionUser(req);
  if (!user) {
    return new Response(JSON.stringify({ error: 'Not signed in' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }
  const entry = req.nextUrl.searchParams.get('entry') ?? undefined;
  const previewMode = req.nextUrl.searchParams.get('preview') === '1';

  const file = await getStoredFile(id, { hydrateEntries: false });
  if (!file) {
    return new Response(JSON.stringify({ error: 'File not found' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (!(await storedFileVisibleToUser(id, user.id))) {
    return new Response(JSON.stringify({ error: 'Not allowed' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    });
  }

  // Lazy archive entries: big archives are never extracted at upload. If the
  // entry is not on disk in __extracted/, stream it straight from the archive.
  if (entry && file.kind === 'zip') {
    let extractedExists = false;
    const lazyAbs = resolveUploadPath(file, entry);
    if (lazyAbs) {
      try {
        extractedExists = (await stat(lazyAbs)).isFile();
      } catch {
        extractedExists = false;
      }
    }
    if (!extractedExists) {
      const lazy = await lazyArchiveEntryResponse(file, entry, previewMode);
      if (lazy) return lazy;
    }
  }

  // Whole-archive (and legacy) resolution: candidates cover __source.zip,
  // original-name tar payloads and agent-created zips stored under their name.
  const abs = !entry && file.kind === 'zip'
    ? await archiveSourcePath(file)
    : resolveUploadPath(file, entry || undefined);
  if (!abs) {
    return new Response(JSON.stringify({ error: 'Invalid file path' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  try {
    const buf = await readFile(abs);
    const mime = entry ? filesRawGuessMime(entry) : file.mime;
    const download = req.nextUrl.searchParams.get('download') === '1';

    // Preview mode: truncated text payload for the zip viewer — big entries
    // must never reach the browser whole. Returns JSON with a truncation flag
    // so the UI can show an honest "showing first N KB" hint.
    if (previewMode) {
      const PREVIEW_BYTES = 400_000;
      const isBinary = buf.subarray(0, 1024).some((b) => b === 0);
      if (isBinary) {
        return new Response(JSON.stringify({
          ok: false, binary: true, size: buf.byteLength,
          meta: `Binary file (${formatBytesShort(buf.byteLength)}) — download it instead`,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      const slice = buf.subarray(0, PREVIEW_BYTES).toString('utf8');
      return new Response(JSON.stringify({
        ok: true,
        text: slice,
        truncated: buf.byteLength > PREVIEW_BYTES,
        size: buf.byteLength,
        shown: Math.min(buf.byteLength, PREVIEW_BYTES),
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    const headers: Record<string, string> = {
      'content-type': mime || 'application/octet-stream',
      'content-disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(entry ?? file.name)}`,
      'cache-control': 'private, max-age=3600',
    };
    return new Response(new Uint8Array(buf), { headers });
  } catch {
    return new Response(JSON.stringify({ error: 'File content not available' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }
}

/**
 * Streams a single entry straight out of an unextracted archive on disk.
 * Returns null when the entry cannot be served (caller falls back / 404s).
 */
async function lazyArchiveEntryResponse(
  file: StoredFileData,
  entry: string,
  previewMode: boolean,
): Promise<Response | null> {
  const src = await archiveSourcePath(file);
  if (!src) return null;
  const format = archiveFormatForName(file.name, file.mime) ?? 'zip';

  if (previewMode) {
    const PREVIEW_BYTES = 400_000;
    const read = await readArchiveEntry(src, entry, { maxBytes: PREVIEW_BYTES, format });
    if (!read.ok || !read.data) return null;
    if (read.binary) {
      return new Response(JSON.stringify({
        ok: false, binary: true, size: read.size,
        meta: `Binary file (${formatBytesShort(read.size)}) — download it instead`,
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      ok: true,
      text: read.data.toString('utf8'),
      truncated: read.truncated,
      size: read.size,
      shown: read.data.byteLength,
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  const opened = await openArchiveEntryStream(src, entry, { format });
  if (!opened.ok || !opened.stream) return null;
  const headers: Record<string, string> = {
    'content-type': guessArchiveEntryMime(entry) || 'application/octet-stream',
    'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(entry)}`,
    'cache-control': 'private, max-age=3600',
  };
  return new Response(Readable.toWeb(opened.stream) as unknown as ReadableStream, { headers });
}

function formatBytesShort(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)}MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${n}B`;
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/files/upload  (multipart upload)
 * ------------------------------------------------------------------------- */
async function filesUploadPOST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return new Response(JSON.stringify({ error: 'Missing "file" field' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }
    const { attachment } = await saveUploadedFile(file);
    return new Response(JSON.stringify({ attachment }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  } catch (e) {
    const err = e as Error & { status?: number };
    const status = err.status ?? 500;
    return new Response(JSON.stringify({ error: err.message || 'Upload failed' }), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }
}

/* ---------------------------------------------------------------------------
 * Merged handler: GET /api/harness/zip — download the K K Harness package
 * ------------------------------------------------------------------------- */
/**
 * Streams the K K Harness ZIP (agent CLI, bootstrap, AGENTS.md, skills) for
 * the signed-in user to run on their own Android device (Termux) or desktop.
 */
async function harnessZipGET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const { harnessZipBlob } = await import('@/lib/harness');
  const blob = harnessZipBlob();
  return new Response(new Uint8Array(blob), {
    status: 200,
    headers: {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="kk-harness.zip"',
      'cache-control': 'no-store',
    },
  });
}

/* ---------------------------------------------------------------------------
 * Merged handlers: GET/POST /api/host
 * ------------------------------------------------------------------------- */
interface PublishBody {
  slug?: string;
  entry?: string;
}

/** Lists the signed-in user's hosted sites. */
async function hostGET(req: NextRequest) {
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
      netlifyUrl: s.netlifyUrl,
      netlifySiteId: s.netlifySiteId,
      netlifyDeployedAt: s.netlifyDeployedAt?.toISOString(),
      // The site's REAL internet URL — the Vercel production deployment.
      vercelUrl: s.vercelUrl,
      vercelDeployedAt: s.vercelDeployedAt?.toISOString(),
      createdAt: s.createdAt.toISOString(),
    })),
  });
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/netlify/deploy
 * ------------------------------------------------------------------------- */
/**
 * Deploys the signed-in user's workspace to Netlify's CDN — a REAL public
 * https URL. Creates/updates the HostedSite row and links the Netlify site.
 * Body: { slug?: string, entry?: string, siteId?: string }
 */
async function netlifyDeployPOST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  if (!hasSecret('NETLIFY_TOKEN')) {
    return NextResponse.json({ error: 'Netlify hosting is not configured on this deployment' }, { status: 503 });
  }

  let body: PublishBody & { siteId?: string } = {};
  try {
    body = (await req.json()) as PublishBody & { siteId?: string };
  } catch {
    /* empty body allowed */
  }

  // Resolve the HostedSite row — reuse the one the caller names, else the
  // slug, else create a fresh one for this deployment.
  let site: { id: string; slug: string; userId: string; entryPath: string } | null = null;
  if (body.siteId) {
    const row = await db.hostedSite.findUnique({ where: { id: body.siteId } });
    if (!row || row.userId !== user.id) return NextResponse.json({ error: 'Site not found' }, { status: 404 });
    site = { id: row.id, slug: row.slug, userId: row.userId, entryPath: row.entryPath };
  }
  if (!site) {
    const files = await listPublishableFiles(user.id);
    if (!files.length) return NextResponse.json({ error: 'Workspace is empty — nothing to deploy' }, { status: 400 });
    const entry = (body.entry ?? '').trim() || 'index.html';
    const entryExists = files.some((f) => f.path === entry);
    const firstHtml = files.find((f) => f.path.toLowerCase().endsWith('.html'));
    if (!entryExists && !firstHtml) {
      return NextResponse.json({ error: 'No HTML entry found — build an index.html first' }, { status: 400 });
    }
    let slug = (body.slug ?? '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    if (!slug) slug = `site-${randomBytes(3).toString('hex')}`;
    if (/^(api|s|_next)$/.test(slug)) slug = `${slug}-app`;
    const clash = await db.hostedSite.findUnique({ where: { slug } });
    if (clash && clash.userId !== user.id) slug = `${slug}-${randomBytes(2).toString('hex')}`;
    const row = clash && clash.userId === user.id
      ? await db.hostedSite.update({ where: { id: clash.id }, data: { entryPath: entryExists ? entry : firstHtml!.path, status: 'ACTIVE', updatedAt: new Date() } })
      : await db.hostedSite.create({ data: { slug, userId: user.id, entryPath: entryExists ? entry : firstHtml!.path } });
    site = { id: row.id, slug: row.slug, userId: row.userId, entryPath: row.entryPath };
  }

  const result = await deployToVercel(user.id, site.id, site.slug);
  if (!result.ok) {
    return NextResponse.json({ error: result.error ?? 'Vercel deploy failed' }, { status: 502 });
  }
  return NextResponse.json({
    url: result.url,
    adminUrl: result.inspectUrl,
    siteName: result.projectName,
    filesDeployed: result.filesDeployed,
    bytesDeployed: result.bytesDeployed,
    slug: site.slug,
  });
}

/**
 * Files eligible for publishing — the VM workspace (the store that /s/ and
 * the cloud deploy both serve) FIRST, sandbox disk as fallback. The old check
 * only looked at the sandbox disk, so zip-imported sites failed to publish.
 */
async function listPublishableFiles(userId: string, maxFiles = 400) {
  const vfsRows = await vmAllRows(userId);
  const vfsFiles = vfsRows
    .filter((r) => !r.isDir)
    .filter((r) => !r.path.split('/').some((p) => ['node_modules', '.git', '__pycache__', 'pylibs', '.cache'].includes(p)))
    .map((r) => ({ path: r.path, size: r.size }));
  if (vfsFiles.length) return vfsFiles.slice(0, maxFiles);
  return listWorkspaceFiles(maxFiles);
}

/** Publishes the current sandbox workspace as a hosted site. */
async function hostPOST(req: NextRequest) {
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

  const files = await listPublishableFiles(user.id);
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

/* ---------------------------------------------------------------------------
 * Merged handler: DELETE /api/host/<id>
 * ------------------------------------------------------------------------- */
/** Unpublishes (suspends) a hosted site owned by the signed-in user. */
async function hostDetailDELETE(req: NextRequest, id: string) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const site = await db.hostedSite.findUnique({ where: { id } });
  if (!site || site.userId !== user.id) {
    return NextResponse.json({ error: 'Site not found' }, { status: 404 });
  }

  // Tear down the remote Vercel project too (best-effort, before row delete).
  await deleteVercelProject(site.vercelProjectId);

  await db.hostedSite.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

/* ---------------------------------------------------------------------------
 * Merged handler: PATCH /api/host/<id>  { slug?, entryPath? }
 * ------------------------------------------------------------------------- */
/** Renames a hosted site's /s/ slug (and optionally its entry file). */
async function hostDetailPATCH(req: NextRequest, id: string) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const site = await db.hostedSite.findUnique({ where: { id } });
  if (!site || site.userId !== user.id) {
    return NextResponse.json({ error: 'Site not found' }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as { slug?: string; entryPath?: string };
  const data: { slug?: string; entryPath?: string; updatedAt: Date } = { updatedAt: new Date() };

  if (body.slug !== undefined) {
    const slug = body.slug.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    if (!slug) return NextResponse.json({ error: 'Slug is empty' }, { status: 400 });
    if (/^(api|s|_next)$/.test(slug)) {
      return NextResponse.json({ error: 'That slug is reserved — pick another' }, { status: 400 });
    }
    const clash = await db.hostedSite.findUnique({ where: { slug } });
    if (clash && clash.id !== site.id) {
      return NextResponse.json({ error: 'That slug is already taken' }, { status: 409 });
    }
    data.slug = slug;
  }

  if (body.entryPath !== undefined) {
    const entryPath = body.entryPath.trim();
    const files = await listWorkspaceFiles();
    if (!files.some((f) => f.path === entryPath)) {
      return NextResponse.json({ error: 'Entry file not found in the workspace' }, { status: 400 });
    }
    data.entryPath = entryPath;
  }

  const updated = await db.hostedSite.update({ where: { id }, data });
  return NextResponse.json({
    ok: true,
    site: { id: updated.id, slug: updated.slug, url: `/s/${updated.slug}`, entryPath: updated.entryPath },
  });
}

/* ---------------------------------------------------------------------------
 * Merged handler: GET /api/host/<id>/export — download the site as a ZIP
 * ------------------------------------------------------------------------- */
/**
 * Zips every deployable file of the site's workspace (the same file set a
 * deploy ships) and streams it to the browser — a portable backup the user
 * can re-upload, share or import anywhere.
 */
async function hostExportGET(req: NextRequest, id: string) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const site = await db.hostedSite.findUnique({ where: { id } });
  if (!site || site.userId !== user.id) {
    return NextResponse.json({ error: 'Site not found' }, { status: 404 });
  }

  const { files, skipped, error } = await collectDeployableFiles(user.id);
  if (error) return NextResponse.json({ error }, { status: 400 });
  if (!files.length) {
    return NextResponse.json({ error: 'Workspace is empty — nothing to export' }, { status: 400 });
  }

  const zipped: Record<string, Uint8Array> = {};
  for (const f of files) {
    zipped[f.path] = new Uint8Array(f.content);
  }
  const blob = zipSync(zipped, { level: 6 });
  return new Response(new Uint8Array(blob), {
    status: 200,
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${site.slug}-site.zip"`,
      'cache-control': 'no-store',
      'x-skipped-files': String(skipped.length),
    },
  });
}

/* ---------------------------------------------------------------------------
 * Merged handler: GET /api/pc/connector
 * ------------------------------------------------------------------------- */
const PC_CONNECTOR_TOKEN_RE = /^dlx_live_[a-f0-9]+$/;

/**
 * Serves the K K Cloud Connector script with the user's token and this deployment's
 * origin PRE-CONFIGURED — the user just runs it, no flags needed.
 * GET /api/pc/connector?token=dlx_live_...&name=My%20PC
 */
async function pcConnectorGET(req: NextRequest) {
  const token = (req.nextUrl.searchParams.get('token') ?? '').trim();
  const name = (req.nextUrl.searchParams.get('name') ?? 'My PC').slice(0, 60);

  if (!PC_CONNECTOR_TOKEN_RE.test(token)) {
    return NextResponse.json({ error: 'Invalid token' }, { status: 400 });
  }

  // The token must belong to the signed-in user (browser download).
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const record = await db.connectorToken.findUnique({ where: { token }, select: { userId: true, revoked: true } });
  if (!record || record.revoked || record.userId !== user.id) {
    return NextResponse.json({ error: 'Token not found for this account' }, { status: 404 });
  }

  const origin = req.nextUrl.origin;

  const scriptPath = path.join(process.cwd(), 'connector', 'android-agent-connector.mjs');
  let script: string;
  try {
    script = await readFile(scriptPath, 'utf8');
  } catch {
    // deployed environments may not ship the connector source; fall back to the public copy
    try {
      script = await readFile(path.join(process.cwd(), 'public', 'downloads', 'android-agent-connector.mjs'), 'utf8');
    } catch {
      return NextResponse.json({ error: 'Connector script not available in this deployment' }, { status: 404 });
    }
  }

  const preset = `// K K Cloud Connector — pre-configured for ${user.email} (${name})
// Generated by K K Cloud (${origin}). Treat this file like a password: it contains your connector token.
process.env.DELU_TOKEN = ${JSON.stringify(token)};
process.env.DELU_SERVER = ${JSON.stringify(origin)};
process.env.DELU_NAME = ${JSON.stringify(name)};
`;

  // name override support inside the script: prefer DELU_NAME over hostname
  const patched = script.replace(
    "const pcName = args.name || os.hostname();",
    "const pcName = args.name || process.env.DELU_NAME || os.hostname();"
  );

  const body = `${preset}\n${patched}`;

  return new NextResponse(body, {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'content-disposition': `attachment; filename="android-agent-connector-${name.replace(/[^a-zA-Z0-9-_]+/g, '-').toLowerCase() || 'pc'}.mjs"`,
      'cache-control': 'no-store',
    },
  });
}

/* ---------------------------------------------------------------------------
 * Merged handler: GET /api/pc/list
 * ------------------------------------------------------------------------- */
const PC_LIST_BRIDGE_URL = 'http://127.0.0.1:3004';
const PC_LIST_BRIDGE_SECRET = process.env.PC_BRIDGE_SECRET || 'delu-local-bridge-secret-v1';

interface PcInfo {
  code: string;
  name: string;
  connected: boolean;
  createdAt: string;
  lastSeen: string | null;
}

/** Lists the signed-in user's paired computers and their connection state. */
async function pcListGET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  try {
    const res = await fetch(`${PC_LIST_BRIDGE_URL}/pcs?userId=${encodeURIComponent(user.id)}`, {
      headers: { 'x-bridge-secret': PC_LIST_BRIDGE_SECRET },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error('bridge error');
    const data = (await res.json()) as { pcs: PcInfo[] };
    return NextResponse.json({ pcs: data.pcs, available: true });
  } catch {
    return NextResponse.json({ pcs: [], available: false });
  }
}

/* ---------------------------------------------------------------------------
 * Merged handlers: GET/POST /api/pc/pair
 * ------------------------------------------------------------------------- */
const PC_PAIR_BRIDGE_URL = 'http://127.0.0.1:3004';
const PC_PAIR_BRIDGE_SECRET = process.env.PC_BRIDGE_SECRET || 'delu-local-bridge-secret-v1';

/** Public availability probe for the UI. */
async function pcPairGET() {
  try {
    const res = await fetch(`${PC_PAIR_BRIDGE_URL}/health`, {
      headers: { 'x-bridge-secret': PC_PAIR_BRIDGE_SECRET },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) throw new Error('bad status');
    return NextResponse.json({ available: true });
  } catch {
    return NextResponse.json({ available: false });
  }
}

/** Creates a pairing code bound to the signed-in user. */
async function pcPairPOST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let name = 'My PC';
  try {
    const body = (await req.json()) as { name?: string };
    if (body.name?.trim()) name = body.name.trim().slice(0, 60);
  } catch {
    /* default name */
  }

  try {
    const res = await fetch(`${PC_PAIR_BRIDGE_URL}/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bridge-secret': PC_PAIR_BRIDGE_SECRET },
      body: JSON.stringify({ userId: user.id, name }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error('bridge rejected');
    const data = (await res.json()) as { code: string; name: string };
    return NextResponse.json({ code: data.code, name: data.name });
  } catch {
    return NextResponse.json({ error: 'Local bridge is not running (unavailable in this deployment). PC control requires the K K Cloud sandbox environment.' }, { status: 503 });
  }
}

/* ---------------------------------------------------------------------------
 * Merged handlers: GET/POST/DELETE /api/pc/token
 * ------------------------------------------------------------------------- */
const PC_TOKEN_PREFIX = 'dlx_live_';

function pcTokenListBody(userId: string) {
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
async function pcTokenGET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  return NextResponse.json({ tokens: await pcTokenListBody(user.id) });
}

/** Creates a new connector token. */
async function pcTokenPOST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let name = 'My computer';
  try {
    const body = (await req.json()) as { name?: string };
    if (body.name?.trim()) name = body.name.trim().slice(0, 60);
  } catch {
    /* empty body allowed */
  }

  const token = `${PC_TOKEN_PREFIX}${randomBytes(24).toString('hex')}`;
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
async function pcTokenDELETE(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const id = req.nextUrl.searchParams.get('id') ?? '';
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });

  await db.connectorToken.updateMany({
    where: { id, userId: user.id },
    data: { revoked: true },
  });
  return NextResponse.json({ tokens: await pcTokenListBody(user.id) });
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/pc/validate
 * ------------------------------------------------------------------------- */
/**
 * INTERNAL endpoint used by the PC bridge mini-service to validate a CLI
 * connector token. Protected by the shared bridge secret — not for browsers.
 */
async function pcValidatePOST(req: NextRequest) {
  const secret = req.headers.get('x-bridge-secret') ?? '';
  const expected = process.env.PC_BRIDGE_SECRET || 'delu-local-bridge-secret-v1';
  if (secret !== expected) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  let body: { token?: string };
  try {
    body = (await req.json()) as { token?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const token = (body.token ?? '').trim();
  if (!token) return NextResponse.json({ error: 'token is required' }, { status: 400 });

  const record = await db.connectorToken.findUnique({
    where: { token },
    select: { id: true, userId: true, name: true, revoked: true },
  });
  if (!record || record.revoked) {
    return NextResponse.json({ error: 'Invalid or revoked token' }, { status: 401 });
  }

  // fire-and-forget lastUsedAt update
  void db.connectorToken
    .update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return NextResponse.json({ userId: record.userId, name: record.name });
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/plans/checkout
 * ------------------------------------------------------------------------- */
interface CheckoutBody {
  plan?: string;
}

const PLANS_CHECKOUT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Mock checkout (sandbox preview — no real payments). Validates the requested
 * plan and activates it instantly for 30 days by writing it to the user row.
 * Wire a real provider (Stripe/Razorpay) inside this route later; the client
 * only depends on the { ok, plan } response shape.
 */
async function plansCheckoutPOST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let body: CheckoutBody;
  try {
    body = (await req.json()) as CheckoutBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const requested = (body.plan ?? '').toUpperCase();
  if (requested !== 'PRO' && requested !== 'MAX') {
    return NextResponse.json({ error: 'Choose the Pro or Max plan' }, { status: 400 });
  }

  const def = planDef(requested);

  // Mock checkout: activate instantly — no payment processor in this preview.
  await db.user.update({
    where: { id: user.id },
    data: {
      plan: def.id,
      planExpiresAt: new Date(Date.now() + PLANS_CHECKOUT_TTL_MS),
    },
  });

  return NextResponse.json({ ok: true, plan: def.id });
}

/* ---------------------------------------------------------------------------
 * Merged handlers: GET/POST/DELETE /api/plugins
 * ------------------------------------------------------------------------- */
/** Catalog + the user's configured state. */
async function pluginsGET(req: NextRequest) {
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
async function pluginsPOST(req: NextRequest) {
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
async function pluginsDELETE(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const pluginId = req.nextUrl.searchParams.get('pluginId')?.trim().toLowerCase() ?? '';
  if (!pluginId) return NextResponse.json({ error: 'pluginId is required' }, { status: 400 });

  await db.pluginKey.deleteMany({ where: { userId: user.id, pluginId } });
  return NextResponse.json({ ok: true });
}

/* ---------------------------------------------------------------------------
 * Merged handlers: GET/POST/PUT /api/sandbox/files
 * ------------------------------------------------------------------------- */
// GET   /api/sandbox/files                  -> list workspace files
// POST  /api/sandbox/files { path }         -> read a workspace file as text
// PUT   /api/sandbox/files { path, content }-> write a workspace file (IDE editor save)
async function sandboxFilesGET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return new Response(JSON.stringify({ error: 'Not signed in' }), { status: 401, headers: { 'content-type': 'application/json' } });
  const dir = req.nextUrl.searchParams.get('dir') ?? '';
  const entries = await vmList(user.id, dir);
  return new Response(JSON.stringify({ files: entries.map((e) => ({ path: e.path, size: e.size, isDir: e.isDir, updatedAt: e.updatedAt })) }), {
    headers: { 'content-type': 'application/json' },
  });
}

async function sandboxFilesPOST(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return new Response(JSON.stringify({ ok: false, error: 'Not signed in' }), { status: 401, headers: { 'content-type': 'application/json' } });
    const body = (await req.json()) as { path?: string };
    const r = await vmReadText(user.id, body.path ?? '');
    return new Response(JSON.stringify({ ok: r.ok, text: r.text?.slice(0, 200_000), truncated: (r.text?.length ?? 0) > 200_000, error: r.error }), {
      status: r.ok ? 200 : 404,
      headers: { 'content-type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid request' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
}

async function sandboxFilesPUT(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return new Response(JSON.stringify({ ok: false, error: 'Not signed in' }), { status: 401, headers: { 'content-type': 'application/json' } });
    const body = (await req.json()) as { path?: string; content?: string };
    if (typeof body.content !== 'string') {
      return new Response(JSON.stringify({ ok: false, error: 'content is required' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }
    const r = await wsWrite(user.id, body.path ?? '', body.content);
    return new Response(JSON.stringify(r), {
      status: r.ok ? 200 : 400,
      headers: { 'content-type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid request' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
}

/* ---------------------------------------------------------------------------
 * Merged handler: GET /api/sandbox/files/raw  (media streaming with Range)
 * ------------------------------------------------------------------------- */
const SANDBOX_RAW_MEDIA_MIME_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

function sandboxRawNodeStreamToWeb(file: string, start?: number, end?: number): ReadableStream<Uint8Array> {
  const stream = createReadStream(file, start !== undefined ? { start, end } : undefined);
  return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
}

/**
 * GET /api/sandbox/files/raw?path=videos/clip.mp4
 * Streams a workspace media file (video/audio/image) with proper content-type
 * and Range support so <video> seeking works.
 */
async function sandboxFilesRawGET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return new Response(JSON.stringify({ error: 'Not signed in' }), { status: 401, headers: { 'content-type': 'application/json' } });
  const rel = (req.nextUrl.searchParams.get('path') ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!rel || rel.split('/').includes('..')) {
    return new Response(JSON.stringify({ error: 'Invalid path' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }
  const ext = rel.split('.').pop()?.toLowerCase() ?? '';
  const mime = SANDBOX_RAW_MEDIA_MIME_BY_EXT[ext];
  if (!mime) {
    return new Response(JSON.stringify({ error: 'Not a previewable media type' }), { status: 415, headers: { 'content-type': 'application/json' } });
  }

  const row = await vmReadFile(user.id, rel);
  if (!row.ok || !row.binary) {
    return new Response(JSON.stringify({ error: 'File not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  }
  const full = Buffer.from(row.content ?? '', 'base64');
  const size = full.byteLength;

  const range = req.headers.get('range');
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m) {
      let start = m[1] ? Number(m[1]) : 0;
      let end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (!m[1] && m[2]) {
        start = Math.max(size - Number(m[2]), 0);
        end = size - 1;
      }
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) {
        return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
      }
      const slice = full.subarray(start, end + 1);
      return new Response(new Uint8Array(slice), {
        status: 206,
        headers: {
          'content-type': mime,
          'content-length': String(end - start + 1),
          'content-range': `bytes ${start}-${end}/${size}`,
          'accept-ranges': 'bytes',
          'cache-control': 'no-store',
        },
      });
    }
  }

  return new Response(new Uint8Array(full), {
    status: 200,
    headers: {
      'content-type': mime,
      'content-length': String(size),
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    },
  });
}

/* ---------------------------------------------------------------------------
 * Merged handlers: GET/POST/DELETE /api/sandbox/ports
 * ------------------------------------------------------------------------- */
/** Lists agent-run dev servers in the sandbox workspace. */
async function sandboxPortsGET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const servers = await listDevServers();
  return NextResponse.json({
    servers,
    portRange: { min: DEV_PORT_MIN, max: DEV_PORT_MAX },
  });
}

/** Starts a dev server (same guardrails as the agent tool). Supports an optional TTL auto-stop. */
async function sandboxPortsPOST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { command?: string; port?: number; ttlMinutes?: number };
  const result = await startDevServer(String(body.command ?? ''), Number(body.port ?? 0));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  // "Host for some time": optional TTL (5-120 min) — the server is stopped automatically.
  const ttlMinutes = Number(body.ttlMinutes ?? 0);
  const port = Number(body.port ?? 0);
  if (ttlMinutes >= 5 && ttlMinutes <= 120 && port >= DEV_PORT_MIN && port <= DEV_PORT_MAX) {
    const ttlMs = Math.round(ttlMinutes * 60_000);
    setTimeout(() => {
      void stopDevServer(port).catch(() => {});
    }, ttlMs).unref?.();
  }
  return NextResponse.json({
    server: result.info,
    expiresAt: ttlMinutes >= 5 && ttlMinutes <= 120 ? new Date(Date.now() + Math.round(ttlMinutes * 60_000)).toISOString() : null,
  });
}

/** Stops a dev server by port. */
async function sandboxPortsDELETE(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const port = Number(req.nextUrl.searchParams.get('port') ?? 0);
  const result = await stopDevServer(port);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}

/* ---------------------------------------------------------------------------
 * Merged handler: GET /api/sandbox/preview
 * ------------------------------------------------------------------------- */
const SANDBOX_PREVIEW_MIME_BY_EXT: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
};

/**
 * Serves a raw file from the sandbox workspace for the Preview iframe.
 * Path-safe: the resolved file must stay inside the workspace root.
 */
async function sandboxPreviewGET(req: NextRequest) {
  const rel = req.nextUrl.searchParams.get('path') ?? '';
  if (!rel) {
    return new Response(JSON.stringify({ error: 'path is required' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  const abs = path.resolve(WORKSPACE_ROOT, rel);
  if (!abs.startsWith(path.resolve(WORKSPACE_ROOT) + path.sep) && abs !== path.resolve(WORKSPACE_ROOT)) {
    return new Response(JSON.stringify({ error: 'Invalid path' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  try {
    const st = await stat(abs);
    if (!st.isFile()) throw new Error('not a file');
    const buf = await readFile(abs);
    const ext = path.extname(abs).slice(1).toLowerCase();
    const mime = SANDBOX_PREVIEW_MIME_BY_EXT[ext] ?? 'application/octet-stream';
    return new Response(new Uint8Array(buf), {
      headers: {
        'content-type': mime,
        'cache-control': 'no-cache',
        'x-frame-options': 'SAMEORIGIN',
      },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'File not found in workspace' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/sandbox/run
 * ------------------------------------------------------------------------- */
async function sandboxRunPOST(req: NextRequest) {
  try {
    const body = (await req.json()) as { language?: string; code?: string };
    const language: SandboxLanguage = body.language === 'python' ? 'python' : 'javascript';
    const result = await runCode(language, body.code ?? '');
    return new Response(JSON.stringify(result), {
      headers: { 'content-type': 'application/json' },
    });
  } catch (e) {
    return new Response(
      JSON.stringify({ ok: false, stdout: '', stderr: '', durationMs: 0, error: e instanceof Error ? e.message : 'Sandbox error' }),
      { status: 500, headers: { 'content-type': 'application/json' } }
    );
  }
}

/* ---------------------------------------------------------------------------
 * Merged handlers: GET/POST /api/schedule
 * ------------------------------------------------------------------------- */
interface ScheduleTaskRow {
  id: string;
  title: string;
  prompt: string;
  scheduleKind: string;
  runAt: Date | null;
  intervalMinutes: number | null;
  status: string;
  lastRunAt: Date | null;
  nextRunAt: Date | null;
  lastResult: string | null;
  lastStatus: string | null;
  createdAt: Date;
}

function scheduleToView(t: ScheduleTaskRow): ScheduledTaskView {
  return {
    id: t.id,
    title: t.title,
    prompt: t.prompt,
    scheduleKind: (t.scheduleKind === 'recurring' ? 'recurring' : 'one_time') as ScheduleKind,
    runAt: t.runAt?.toISOString() ?? null,
    intervalMinutes: t.intervalMinutes ?? null,
    status: (['active', 'paused', 'done'].includes(t.status) ? t.status : 'active') as ScheduledTaskView['status'],
    lastRunAt: t.lastRunAt?.toISOString() ?? null,
    nextRunAt: t.nextRunAt?.toISOString() ?? null,
    lastResult: t.lastResult,
    lastStatus: (t.lastStatus === 'ok' || t.lastStatus === 'error' ? t.lastStatus : null),
    createdAt: t.createdAt.toISOString(),
  };
}

/** Lists the signed-in user's scheduled agent runs. */
async function scheduleGET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const tasks = await db.scheduledTask.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return NextResponse.json({ tasks: tasks.map(scheduleToView) });
}

interface ScheduleCreateBody {
  title?: string;
  prompt?: string;
  scheduleKind?: ScheduleKind;
  /** ISO datetime for one-time runs. */
  runAt?: string;
  /** Minutes between runs for recurring schedules (min 10). */
  intervalMinutes?: number;
}

/** Creates a scheduled agent run. */
async function schedulePOST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let body: ScheduleCreateBody;
  try {
    body = (await req.json()) as ScheduleCreateBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const title = (body.title ?? '').trim().slice(0, 120);
  const prompt = (body.prompt ?? '').trim().slice(0, 8000);
  if (!title) return NextResponse.json({ error: 'Title is required' }, { status: 400 });
  if (!prompt) return NextResponse.json({ error: 'Prompt is required' }, { status: 400 });

  const kind: ScheduleKind = body.scheduleKind === 'recurring' ? 'recurring' : 'one_time';
  let runAt: Date | null = null;
  let intervalMinutes: number | null = null;

  if (kind === 'one_time') {
    if (!body.runAt) return NextResponse.json({ error: 'Pick a date and time' }, { status: 400 });
    runAt = new Date(body.runAt);
    if (Number.isNaN(runAt.getTime())) {
      return NextResponse.json({ error: 'Invalid date/time' }, { status: 400 });
    }
  } else {
    intervalMinutes = Math.max(10, Math.min(60 * 24 * 7, Math.round(body.intervalMinutes ?? 60)));
    runAt = new Date(Date.now() + intervalMinutes * 60_000);
  }

  const active = await db.scheduledTask.count({ where: { userId: user.id, status: 'active' } });
  if (active >= 20) {
    return NextResponse.json(
      { error: 'Schedule limit reached (20 active tasks) — pause or delete some first.' },
      { status: 400 },
    );
  }

  const task = await db.scheduledTask.create({
    data: {
      userId: user.id,
      title,
      prompt,
      scheduleKind: kind,
      runAt,
      intervalMinutes,
      status: 'active',
      nextRunAt: runAt,
    },
  });

  return NextResponse.json({ task: scheduleToView(task) }, { status: 201 });
}

/* ---------------------------------------------------------------------------
 * Merged handlers: PATCH/DELETE /api/schedule/<id>
 * ------------------------------------------------------------------------- */
/** Pauses / resumes / edits a scheduled task (owner only). */
async function scheduleDetailPATCH(req: NextRequest, id: string) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const task = await db.scheduledTask.findFirst({ where: { id, userId: user.id } });
  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 });

  let body: { status?: string; title?: string; prompt?: string };
  try {
    body = (await req.json()) as { status?: string; title?: string; prompt?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const data: Record<string, unknown> = {};
  if (body.status === 'paused' || body.status === 'active') {
    data.status = body.status;
    // Resuming a one-time task whose time already passed: push it forward so
    // it fires on the next tick rather than instantly.
    if (body.status === 'active' && task.scheduleKind === 'one_time') {
      const next = task.runAt && task.runAt.getTime() > Date.now() ? task.runAt : new Date(Date.now() + 60_000);
      data.runAt = next;
      data.nextRunAt = next;
    }
  }
  if (typeof body.title === 'string' && body.title.trim()) data.title = body.title.trim().slice(0, 120);
  if (typeof body.prompt === 'string' && body.prompt.trim()) data.prompt = body.prompt.trim().slice(0, 8000);

  const updated = await db.scheduledTask.update({ where: { id }, data });
  return NextResponse.json({ ok: true, status: updated.status });
}

/** Deletes a scheduled task (owner only). */
async function scheduleDetailDELETE(req: NextRequest, id: string) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const task = await db.scheduledTask.findFirst({ where: { id, userId: user.id } });
  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 });

  await db.scheduledTask.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/schedule/run
 * ------------------------------------------------------------------------- */
/**
 * Executes due scheduled tasks for the signed-in user, headlessly: each task's
 * prompt is run through the real agent (tools included) and the final report
 * is stored on the task. The app pings this every minute while open; external
 * cron can also drive it with a bearer token.
 */
async function scheduleRunPOST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  // One run at a time per server instance — the ticker fires every minute and
  // runs can be slow; skip if the previous tick is still working.
  const g = globalThis as unknown as { __ocScheduleRunning?: boolean };
  if (g.__ocScheduleRunning) {
    return NextResponse.json({ ok: true, skipped: true, ran: [] });
  }
  g.__ocScheduleRunning = true;

  const ran: { id: string; title: string; status: 'ok' | 'error' }[] = [];

  try {
    const due = await db.scheduledTask.findMany({
      where: {
        userId: user.id,
        status: 'active',
        OR: [{ nextRunAt: { lte: new Date() } }, { runAt: { lte: new Date() } }],
      },
      orderBy: { nextRunAt: 'asc' },
      take: 2, // at most two agent runs per tick — each can take minutes
    });

    for (const task of due) {
      await db.scheduledTask.update({
        where: { id: task.id },
        data: { nextRunAt: new Date(Date.now() + 90_000) }, // claim: push out while running
      });

      const state: RunState = { text: '', toolCalls: [], usage: {} };
      try {
        await runAgent({
          settings: { provider: 'nvidia', apiKey: '', baseUrl: '', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', deepThink: true },
          history: [] as StoredMessage[],
          userText: task.prompt,
          fileIds: [],
          emit: (_e: ChatStreamEvent) => {}, // headless — no stream consumer
          signal: new AbortController().signal,
          state,
          userId: user.id,
          userPlan: user.plan,
        });
        const result = state.text.trim() || '(no output produced)';
        await db.scheduledTask.update({
          where: { id: task.id },
          data: {
            lastRunAt: new Date(),
            lastStatus: 'ok',
            lastResult: result.slice(0, 20_000),
          },
        });
        ran.push({ id: task.id, title: task.title, status: 'ok' });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await db.scheduledTask.update({
          where: { id: task.id },
          data: {
            lastRunAt: new Date(),
            lastStatus: 'error',
            lastResult: `Run failed: ${msg}`.slice(0, 20_000),
          },
        });
        ran.push({ id: task.id, title: task.title, status: 'error' });
      }

      // Schedule the next occurrence.
      if (task.scheduleKind === 'recurring' && task.intervalMinutes) {
        const next = new Date(Date.now() + task.intervalMinutes * 60_000);
        await db.scheduledTask.update({
          where: { id: task.id },
          data: { nextRunAt: next, runAt: next },
        });
      } else {
        await db.scheduledTask.update({
          where: { id: task.id },
          data: { status: 'done', nextRunAt: null },
        });
      }
    }

    return NextResponse.json({ ok: true, ran });
  } finally {
    g.__ocScheduleRunning = false;
  }
}

/* ---------------------------------------------------------------------------
 * Merged handler: GET /api/skills
 * ------------------------------------------------------------------------- */
/**
 * Public index of the agent skill library (read-only).
 * GET /api/skills                 -> categories + counts + total
 * GET /api/skills?q=video srt     -> fuzzy search results
 */
async function skillsGET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim();

  if (q) {
    const results = findSkills(q, 24).map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      description: s.description,
    }));
    return NextResponse.json({ query: q, total: countSkills(), results });
  }

  const byCategory = skillsByCategory();
  const categories = Object.entries(byCategory)
    .map(([category, list]) => ({
      category,
      count: list.length,
      samples: list.slice(0, 6).map((s) => ({ id: s.id, name: s.name, description: s.description })),
    }))
    .sort((a, b) => b.count - a.count);

  return NextResponse.json({ total: countSkills(), categories });
}

/* ---------------------------------------------------------------------------
 * Merged handler: GET /api/usage
 * ------------------------------------------------------------------------- */
async function usageGET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const summary = await getUsageSummary(user.id);
  if (!summary) return NextResponse.json({ error: 'User not found' }, { status: 404 });
  return NextResponse.json({ usage: summary });
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/voice/speak
 * Voice output now runs fully client-side (Web Speech API) — this endpoint
 * remains for older clients and answers with a graceful unsupported notice.
 * ------------------------------------------------------------------------- */
async function voiceSpeakPOST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }
  // Voice output runs fully client-side (Web Speech API) — graceful notice for old clients.
  return new Response(
    JSON.stringify({ error: 'Server speech synthesis is not provided on this deployment — the app speaks via the browser speech engine.' }),
    { status: 501, headers: { 'content-type': 'application/json' } },
  );
}

/* ---------------------------------------------------------------------------
 * Merged handler: POST /api/voice/transcribe
 * Speech-to-text requires a provider key — gracefully unsupported without one.
 * ------------------------------------------------------------------------- */
async function voiceTranscribePOST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response(
    JSON.stringify({ error: 'Voice transcription is not provided on this deployment — type your message instead.' }),
    { status: 501, headers: { 'content-type': 'application/json' } },
  );
}

/* ===========================================================================
 * Router — resolves seg[] to a canonical route key, then per-method tables.
 * ========================================================================== */
type SegCtx = { params: Promise<{ seg: string[] }> };

type RouteKey =
  | 'auth/device'
  | 'auth/login'
  | 'auth/logout'
  | 'auth/me'
  | 'auth/register'
  | 'conversations'
  | 'conversations/detail'
  | 'files/raw'
  | 'files/upload'
  | 'host'
  | 'host/detail'
  | 'host/export'
  | 'netlify/deploy'
  | 'pc/connector'
  | 'pc/list'
  | 'pc/pair'
  | 'pc/token'
  | 'pc/validate'
  | 'plans/checkout'
  | 'plugins'
  | 'sandbox/files'
  | 'sandbox/files/raw'
  | 'sandbox/ports'
  | 'sandbox/preview'
  | 'sandbox/run'
  | 'schedule'
  | 'schedule/detail'
  | 'schedule/run'
  | 'harness/zip'
  | 'skills'
  | 'usage'
  | 'voice/speak'
  | 'voice/transcribe';

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}

function methodNotAllowed() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}

function resolveRoute(seg: string[]): { key: RouteKey; id: string } | null {
  const p1 = seg[1] ?? '';
  switch (seg[0]) {
    case 'auth':
      if (seg.length === 2) {
        if (p1 === 'device' || p1 === 'login' || p1 === 'logout' || p1 === 'me' || p1 === 'register') {
          return { key: `auth/${p1}` as RouteKey, id: '' };
        }
      }
      return null;
    case 'conversations':
      if (seg.length === 1) return { key: 'conversations', id: '' };
      if (seg.length === 2) return { key: 'conversations/detail', id: p1 };
      return null;
    case 'files':
      if (seg.length === 3 && seg[2] === 'raw') return { key: 'files/raw', id: p1 };
      if (seg.length === 2 && p1 === 'upload') return { key: 'files/upload', id: '' };
      return null;
    case 'host':
      if (seg.length === 1) return { key: 'host', id: '' };
      if (seg.length === 2) return { key: 'host/detail', id: p1 };
      if (seg.length === 3 && seg[2] === 'export') return { key: 'host/export', id: p1 };
      return null;
    case 'harness':
      if (seg.length === 2 && p1 === 'zip') return { key: 'harness/zip', id: '' };
      return null;
    case 'netlify':
      if (seg.length === 2 && p1 === 'deploy') return { key: 'netlify/deploy', id: '' };
      return null;
    case 'pc':
      if (seg.length === 2) {
        if (p1 === 'connector' || p1 === 'list' || p1 === 'pair' || p1 === 'token' || p1 === 'validate') {
          return { key: `pc/${p1}` as RouteKey, id: '' };
        }
      }
      return null;
    case 'plans':
      if (seg.length === 2 && p1 === 'checkout') return { key: 'plans/checkout', id: '' };
      return null;
    case 'plugins':
      if (seg.length === 1) return { key: 'plugins', id: '' };
      return null;
    case 'sandbox':
      if (seg.length === 2 && (p1 === 'files' || p1 === 'ports' || p1 === 'preview' || p1 === 'run')) {
        return { key: `sandbox/${p1}` as RouteKey, id: '' };
      }
      if (seg.length === 3 && p1 === 'files' && seg[2] === 'raw') return { key: 'sandbox/files/raw', id: '' };
      return null;
    case 'schedule':
      if (seg.length === 1) return { key: 'schedule', id: '' };
      if (seg.length === 2) {
        return p1 === 'run' ? { key: 'schedule/run', id: '' } : { key: 'schedule/detail', id: p1 };
      }
      return null;
    case 'skills':
      if (seg.length === 1) return { key: 'skills', id: '' };
      return null;
    case 'usage':
      if (seg.length === 1) return { key: 'usage', id: '' };
      return null;
    case 'voice':
      if (seg.length === 2 && (p1 === 'speak' || p1 === 'transcribe')) {
        return { key: `voice/${p1}` as RouteKey, id: '' };
      }
      return null;
    default:
      return null;
  }
}

type Handler = (req: NextRequest, id: string) => Promise<Response>;

const GET_HANDLERS: Partial<Record<RouteKey, Handler>> = {
  'auth/me': authMeGET,
  'conversations': conversationsGET,
  'conversations/detail': conversationsDetailGET,
  'files/raw': filesRawGET,
  'harness/zip': harnessZipGET,
  'host': hostGET,
  'host/export': hostExportGET,
  'pc/connector': pcConnectorGET,
  'pc/list': pcListGET,
  'pc/pair': () => pcPairGET(),
  'pc/token': pcTokenGET,
  'plugins': pluginsGET,
  'sandbox/files': (r) => sandboxFilesGET(r),
  'sandbox/files/raw': sandboxFilesRawGET,
  'sandbox/ports': sandboxPortsGET,
  'sandbox/preview': sandboxPreviewGET,
  'schedule': scheduleGET,
  'skills': skillsGET,
  'usage': usageGET,
};

const POST_HANDLERS: Partial<Record<RouteKey, Handler>> = {
  'auth/device': authDevicePOST,
  'auth/login': authLoginPOST,
  'auth/logout': authLogoutPOST,
  'auth/register': authRegisterPOST,
  'conversations': conversationsPOST,
  'files/upload': filesUploadPOST,
  'host': hostPOST,
  'netlify/deploy': netlifyDeployPOST,
  'pc/pair': pcPairPOST,
  'pc/token': pcTokenPOST,
  'pc/validate': pcValidatePOST,
  'plans/checkout': plansCheckoutPOST,
  'plugins': pluginsPOST,
  'sandbox/files': sandboxFilesPOST,
  'sandbox/ports': sandboxPortsPOST,
  'sandbox/run': sandboxRunPOST,
  'schedule': schedulePOST,
  'schedule/run': scheduleRunPOST,
  'voice/speak': voiceSpeakPOST,
  'voice/transcribe': voiceTranscribePOST,
};

const PUT_HANDLERS: Partial<Record<RouteKey, Handler>> = {
  'sandbox/files': sandboxFilesPUT,
};

const PATCH_HANDLERS: Partial<Record<RouteKey, Handler>> = {
  'conversations/detail': conversationsDetailPATCH,
  'host/detail': hostDetailPATCH,
  'schedule/detail': scheduleDetailPATCH,
};

const DELETE_HANDLERS: Partial<Record<RouteKey, Handler>> = {
  'conversations/detail': conversationsDetailDELETE,
  'host/detail': hostDetailDELETE,
  'pc/token': pcTokenDELETE,
  'plugins': pluginsDELETE,
  'sandbox/ports': sandboxPortsDELETE,
  'schedule/detail': scheduleDetailDELETE,
};

const HANDLERS_BY_METHOD: Record<string, Partial<Record<RouteKey, Handler>>> = {
  GET: GET_HANDLERS,
  POST: POST_HANDLERS,
  PUT: PUT_HANDLERS,
  PATCH: PATCH_HANDLERS,
  DELETE: DELETE_HANDLERS,
};

async function dispatchApi(req: NextRequest, seg: string[], method: string): Promise<Response> {
  const route = resolveRoute(seg);
  if (!route) return notFound();
  const handler = HANDLERS_BY_METHOD[method]?.[route.key];
  if (!handler) return methodNotAllowed();
  const res = await handler(req, route.id);
  // DURABILITY BEFORE FREEZE: on serverless, the lambda freezes right after
  // the response is sent — the 5s write-behind poller never fires for short
  // requests. For every successful MUTATING request, flush the SQLite
  // snapshot to the blob store synchronously so the write cannot be lost.
  // (Streaming responses — audio/SSE — skip this: their lambdas stay warm.)
  const isMutating = method !== 'GET';
  const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
  if (isMutating && isJson && res.status < 400) {
    await flushDbNow();
  }
  return res;
}

export async function GET(req: NextRequest, ctx: SegCtx) {
  const { seg } = await ctx.params;
  return dispatchApi(req, seg ?? [], 'GET');
}

export async function POST(req: NextRequest, ctx: SegCtx) {
  const { seg } = await ctx.params;
  return dispatchApi(req, seg ?? [], 'POST');
}

export async function PUT(req: NextRequest, ctx: SegCtx) {
  const { seg } = await ctx.params;
  return dispatchApi(req, seg ?? [], 'PUT');
}

export async function PATCH(req: NextRequest, ctx: SegCtx) {
  const { seg } = await ctx.params;
  return dispatchApi(req, seg ?? [], 'PATCH');
}

export async function DELETE(req: NextRequest, ctx: SegCtx) {
  const { seg } = await ctx.params;
  return dispatchApi(req, seg ?? [], 'DELETE');
}
