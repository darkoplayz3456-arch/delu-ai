import { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

/**
 * Serves the Delu Ai Local Computer connector — a single-file, zero-dependency
 * script the user runs on their own machine (`bun connector.mjs` / `node connector.mjs`).
 * It connects back to this app's bridge over WebSocket with the user's pairing
 * code and executes agent-approved actions (shell, files, sysinfo) locally.
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return new Response('Not signed in', { status: 401 });

  const code = (req.nextUrl.searchParams.get('code') ?? '').trim().toUpperCase();
  const name = (req.nextUrl.searchParams.get('name') ?? 'My PC').replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 60) || 'My PC';
  if (!/^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(code)) {
    return new Response('Missing or invalid pairing code — pair first from Settings → Local computer', { status: 400 });
  }

  // Public origin of THIS app so the connector knows where to dial back.
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? 'localhost:3000';
  const httpProto = req.headers.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https');
  const wsProto = httpProto === 'https' ? 'wss' : 'ws';
  const serverUrl = `${wsProto}://${host}/?XTransformPort=3004`;

  const script = `#!/usr/bin/env node
/**
 * Delu Ai — Local Computer connector (PhysiX)
 * -------------------------------------------
 * Gives YOUR Delu Ai agent safe access to THIS computer, only while this
 * script runs. Stop it (Ctrl+C) at any time to revoke access instantly.
 *
 * Run with:  bun ${'connector.mjs'}    or    node ${'connector.mjs'}   (Node 22+)
 */

const SERVER = ${JSON.stringify(serverUrl)};
const CODE = ${JSON.stringify(code)};
const NAME = ${JSON.stringify(name)};
const MAX_OUTPUT = 200000;

import { exec } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import os from 'node:os';

if (typeof WebSocket === 'undefined') {
  console.error('[delu-connector] This runtime has no WebSocket. Use Bun, or Node 22+.');
  process.exit(1);
}

let ws = null;
let stopped = false;

function connect() {
  if (stopped) return;
  const url = SERVER + '&name=' + encodeURIComponent(NAME) + '&code=' + encodeURIComponent(CODE);
  console.log('[delu-connector] Connecting to ' + SERVER.replace(/\\\\?.*$/, '') + ' as "' + NAME + '" (' + CODE + ') ...');
  try {
    ws = new WebSocket(url);
  } catch (e) {
    console.error('[delu-connector] connect failed:', e.message);
    return scheduleReconnect();
  }

  ws.onopen = () => console.log('[delu-connector] Connected. Your Delu Ai agent can now use this PC. Ctrl+C to stop.');

  ws.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(typeof event.data === 'string' ? event.data : event.data.toString()); }
    catch { return; }
    if (msg.type === 'exec' && msg.requestId) {
      handleAction(msg)
        .then((output) => send({ type: 'result', requestId: msg.requestId, ok: true, output }))
        .catch((err) => send({ type: 'result', requestId: msg.requestId, ok: false, output: String(err && err.message || err) }));
    }
  };

  ws.onclose = () => { if (!stopped) { console.log('[delu-connector] Disconnected — reconnecting in 5s...'); scheduleReconnect(); } };
  ws.onerror = () => { try { ws.close(); } catch {} };
}

function scheduleReconnect() { setTimeout(connect, 5000); }

function send(obj) { try { ws && ws.readyState === 1 && ws.send(JSON.stringify(obj)); } catch {} }

function clip(s) {
  s = String(s ?? '');
  return s.length > MAX_OUTPUT ? s.slice(0, MAX_OUTPUT) + '\\n... [truncated, ' + (s.length - MAX_OUTPUT) + ' more chars]' : s;
}

function handleAction(msg) {
  const { action, payload = {} } = msg;
  switch (action) {
    case 'shell': {
      const cmd = String(payload.command ?? '');
      if (!cmd) return Promise.reject(new Error('Empty command'));
      const timeout = Math.min(Math.max(Number(payload.timeoutMs) || 60000, 1000), 600000);
      console.log('[delu-connector] shell:', cmd.slice(0, 200));
      return new Promise((res, rej) => {
        exec(cmd, { timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
          if (err && !stdout && !stderr) return rej(new Error(err.message));
          const parts = [];
          if (err) parts.push('[exit code ' + (err.code ?? '?') + (err.killed ? ', timed out' : '') + ']');
          if (stdout) parts.push('--- stdout ---\\n' + stdout);
          if (stderr) parts.push('--- stderr ---\\n' + stderr);
          res(clip(parts.join('\\n') || '(no output)'));
        });
      });
    }
    case 'read_file': {
      const p = String(payload.path ?? '');
      const abs = resolve(p);
      const buf = readFileSync(abs);
      if (buf.byteLength > 500 * 1024) throw new Error('File too large to read over the bridge (max 500 KB)');
      return Promise.resolve(clip(buf.toString('utf8')));
    }
    case 'write_file': {
      const p = String(payload.path ?? '');
      const content = String(payload.content ?? '');
      const abs = resolve(p);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, 'utf8');
      return Promise.resolve('Wrote ' + abs + ' (' + Buffer.byteLength(content, 'utf8') + ' bytes)');
    }
    case 'list_dir': {
      const p = String(payload.path ?? '.');
      const abs = resolve(p);
      const entries = readdirSync(abs, { withFileTypes: true }).slice(0, 500).map((e) => {
        try {
          const st = statSync(join(abs, e.name));
          return (e.isDirectory() ? 'd ' : '- ') + e.name + (e.isDirectory() ? '/' : ' (' + st.size + ' B)');
        } catch { return '? ' + e.name; }
      });
      return Promise.resolve(clip(abs + '\\n' + (entries.join('\\n') || '(empty)')));
    }
    case 'sysinfo': {
      return Promise.resolve(clip(JSON.stringify({
        platform: os.platform() + ' ' + os.arch(),
        hostname: os.hostname(),
        user: os.userInfo().username,
        cwd: process.cwd(),
        cpus: os.cpus().length,
        memoryGB: Math.round(os.totalmem() / 1073741824 * 10) / 10,
        uptimeHours: Math.round(os.uptime() / 3600),
        runtime: (globalThis.Bun ? 'Bun ' + Bun.version : 'Node ' + process.version),
        home: os.homedir(),
      }, null, 2)));
    }
    default:
      return Promise.reject(new Error('Unknown action: ' + action));
  }
}

process.on('SIGINT', () => { stopped = true; console.log('\\n[delu-connector] Stopped — PC access revoked.'); process.exit(0); });

connect();
`;

  return new Response(script, {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'content-disposition': `attachment; filename="delu-connector.mjs"`,
      'cache-control': 'no-store',
    },
  });
}
