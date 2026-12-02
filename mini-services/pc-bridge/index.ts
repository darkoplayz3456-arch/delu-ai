// @ts-nocheck
/**
 * Delu Ai — Local Computer bridge (PhysiX).
 *
 * Long-lived WebSocket relay on port 3004:
 *   - the user's PC runs the connector script (downloaded from the app) which
 *     connects here with a pairing code;
 *   - the agent (server-side, via the shared secret) lists paired PCs and
 *     sends commands to them through this bridge;
 *   - the connector executes the action locally and returns the result.
 *
 * All state is in-memory: pairing codes, connected sockets, pending requests.
 */

const PORT = 3004;
const SECRET = process.env.PC_BRIDGE_SECRET || 'delu-local-bridge-secret-v1';
const APP_URL = process.env.APP_URL || 'http://127.0.0.1:3000';
const MAX_OUTPUT = 200_000;

interface PairRecord {
  code: string;
  userId: string;
  name: string;
  createdAt: number;
  lastSeen: number | null;
}

interface PendingRequest {
  resolve: (value: { ok: boolean; output: string }) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pairs = new Map<string, PairRecord>(); // code -> record
const pcSockets = new Map<string, any>(); // code -> WebSocket (server side)
const pending = new Map<string, PendingRequest>(); // requestId -> waiter

function genCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no confusable chars
  let out = '';
  for (let i = 0; i < 6; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `${out.slice(0, 3)}-${out.slice(3)}`;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function authorized(req: Request): boolean {
  return (req.headers.get('x-bridge-secret') ?? new URL(req.url).searchParams.get('secret') ?? '') === SECRET;
}

function pcForUser(userId: string, code?: string): { code: string; rec: PairRecord } | null {
  if (code) {
    const rec = pairs.get(code);
    if (rec && rec.userId === userId) return { code, rec };
    return null;
  }
  // any connected PC of this user, most recently seen first
  const entries = [...pairs.entries()]
    .filter(([c, r]) => r.userId === userId && pcSockets.get(c))
    .sort((a, b) => (b[1].lastSeen ?? 0) - (a[1].lastSeen ?? 0));
  if (!entries.length) return null;
  return { code: entries[0][0], rec: entries[0][1] };
}

function sendCommand(code: string, action: string, payload: unknown, timeoutMs: number): Promise<{ ok: boolean; output: string }> {
  const ws = pcSockets.get(code);
  if (!ws) return Promise.resolve({ ok: false, output: `No PC is currently connected with code ${code}. Ask the user to start the connector script on their computer.` });

  const requestId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const limit = Math.min(Math.max(timeoutMs ?? 30_000, 3_000), 120_000);

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      resolve({ ok: false, output: `The PC did not respond within ${Math.round(limit / 1000)}s (it may be asleep, disconnected, or the command is still running).` });
    }, limit);

    pending.set(requestId, { resolve, timer });
    ws.send(JSON.stringify({ type: 'exec', requestId, action, payload }));
  });
}

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    // ---- WebSocket upgrade for PCs (path can be /ws/pc, or / with a code —
    // ---- the gateway forwards ?XTransformPort=3004 preserving path+query).
    const wantsUpgrade = (req.headers.get('upgrade') ?? '').toLowerCase() === 'websocket';
    if (wantsUpgrade) {
      const name = (url.searchParams.get('name') ?? 'My PC').slice(0, 60);
      const token = (url.searchParams.get('token') ?? '').trim();

      // Preferred flow: long-lived CLI token (delu.exe / connector CLI)
      if (token) {
        const vRes = await fetch(`${APP_URL}/api/pc/validate`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-bridge-secret': SECRET },
          body: JSON.stringify({ token }),
          signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        if (!vRes || !vRes.ok) {
          return new Response('Invalid connector token — generate a fresh one in Delu Ai Settings → Local computer.', { status: 401 });
        }
        const v = (await vRes.json()) as { userId?: string; name?: string };
        if (!v.userId) return new Response('Token validation failed.', { status: 401 });

        // Stable pseudo-code derived from the token so reconnects reuse the slot
        const hash = await crypto.subtle
          .digest('SHA-256', new TextEncoder().encode(token))
          .then((buf) => Buffer.from(buf).toString('hex'))
          .catch(() => Math.random().toString(36));
        const code = `T${hash.slice(0, 5).toUpperCase()}`;
        const existing = pairs.get(code);
        if (existing) {
          existing.userId = v.userId;
          existing.name = name || existing.name;
        } else {
          pairs.set(code, { code, userId: v.userId, name: name || 'My PC', createdAt: Date.now(), lastSeen: null });
        }
        const ok = server.upgrade(req, { data: { code, name: name || 'My PC' } });
        return ok ? undefined : new Response('upgrade failed', { status: 400 });
      }

      // Legacy/fallback flow: 6-char pairing code
      const code = (url.searchParams.get('code') ?? '').trim().toUpperCase();
      const rec = pairs.get(code);
      if (!rec) return new Response('Unknown pairing code — pair from the Delu Ai app first.', { status: 401 });
      const ok = server.upgrade(req, {
        data: { code, name },
      });
      return ok ? undefined : new Response('upgrade failed', { status: 400 });
    }

    // ---- control API (Next.js server-to-server, shared secret) ----
    if (!authorized(req)) return json({ error: 'Unauthorized' }, 401);

    if (url.pathname === '/pair') {
      const body = (await req.json().catch(() => ({}))) as { userId?: string; name?: string };
      if (!body.userId) return json({ error: 'userId required' }, 400);
      let code = genCode();
      // ensure uniqueness
      while (pairs.has(code)) code = genCode();
      pairs.set(code, { code, userId: body.userId, name: (body.name ?? 'My PC').slice(0, 60), createdAt: Date.now(), lastSeen: null });
      return json({ code, name: body.name ?? 'My PC' });
    }

    if (url.pathname === '/pcs') {
      const userId = url.searchParams.get('userId') ?? '';
      const list = [...pairs.values()]
        .filter((r) => r.userId === userId)
        .map((r) => ({
          code: r.code,
          name: r.name,
          connected: Boolean(pcSockets.get(r.code)),
          createdAt: new Date(r.createdAt).toISOString(),
          lastSeen: r.lastSeen ? new Date(r.lastSeen).toISOString() : null,
        }));
      return json({ pcs: list });
    }

    if (url.pathname === '/command') {
      const body = (await req.json().catch(() => ({}))) as {
        userId?: string;
        code?: string;
        action?: string;
        payload?: unknown;
        timeoutMs?: number;
      };
      if (!body.userId || !body.action) return json({ error: 'userId and action required' }, 400);
      const target = pcForUser(body.userId, body.code);
      if (!target) return json({ error: 'No paired computer found for this account. Pair one from Settings → Local computer.' }, 404);
      const result = await sendCommand(target.code, body.action, body.payload ?? {}, body.timeoutMs);
      return json(result);
    }

    if (url.pathname === '/health') return json({ ok: true, pcs: pcSockets.size, pairs: pairs.size });

    return json({ error: 'Not found' }, 404);
  },

  websocket: {
    open(ws) {
      const { code, name } = ws.data as { code: string; name: string };
      pcSockets.set(code, ws);
      const rec = pairs.get(code);
      if (rec) rec.lastSeen = Date.now();
      try {
        ws.send(JSON.stringify({ type: 'hello', code, name, bridge: 'delu-ai' }));
      } catch { /* ignore */ }
    },
    message(ws, raw) {
      const { code } = ws.data as { code: string };
      const rec = pairs.get(code);
      if (rec) rec.lastSeen = Date.now();
      let msg: { type?: string; requestId?: string; ok?: boolean; output?: unknown };
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type === 'result' && msg.requestId) {
        const waiter = pending.get(msg.requestId);
        if (waiter) {
          pending.delete(msg.requestId);
          clearTimeout(waiter.timer);
          let out = typeof msg.output === 'string' ? msg.output : JSON.stringify(msg.output);
          if (out.length > MAX_OUTPUT) out = out.slice(0, MAX_OUTPUT) + `\n... [truncated, ${(out.length - MAX_OUTPUT)} more chars]`;
          waiter.resolve({ ok: msg.ok === true, output: out });
        }
      }
    },
    close(ws) {
      const { code } = ws.data as { code: string };
      if (pcSockets.get(code) === ws) pcSockets.delete(code);
    },
  },
});

console.log(`[pc-bridge] Delu Ai Local Computer bridge listening on :${PORT}`);
