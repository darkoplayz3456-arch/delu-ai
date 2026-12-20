#!/usr/bin/env node
/**
 * Android Agent Connector — Local Computer bridge client .
 *
 * Connects your PC to your Android Agent account using a connector token:
 *   1. Open Android Agent -> Settings -> Local computer -> create a token
 *   2. Run:  android-agent-connector  (or: android-agent-connector <token> --server <origin>)
 *   3. Android Agent can now run commands, manage files, open apps on THIS machine.
 *
 * Zero dependencies. Works on Node 18+ and Bun. Windows/macOS/Linux.
 * Android Agent only acts when you (or your agent) send a command from your account.
 */

'use strict';
/* eslint-disable @typescript-eslint/no-require-imports */

const VERSION = '1.1.0';
const MAX_OUTPUT = 200_000;

const fs = require('fs');
const path = require('path');
const os = require('os');

// ---------------- tiny color helpers ----------------

function supportsColor() {
  return process.stdout.isTTY && !process.env.NO_COLOR;
}
const wrap = (code, s) => (supportsColor() ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = (s) => wrap(1, s);
const dim = (s) => wrap(2, s);
const green = (s) => wrap(32, s);
const yellow = (s) => wrap(33, s);
const red = (s) => wrap(31, s);
const cyan = (s) => wrap(36, s);

function log(tag, msg) {
  const t = new Date().toLocaleTimeString();
  console.log(`  ${dim(`[${t}]`)} ${bold(cyan(`[${tag}]`))} ${msg}`);
}

// ---------------- args ----------------

function parseArgs(argv) {
  const args = { token: null, server: null, name: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--token' || a === '-t') args.token = argv[++i] ?? null;
    else if (a === '--server' || a === '-s') args.server = argv[++i] ?? null;
    else if (a === '--name' || a === '-n') args.name = argv[++i] ?? null;
    else if (a === '--help' || a === '-h') args.help = true;
    else if (!args.token && /^dlx_live_/.test(a)) args.token = a;
    else if (!args.server && /^https?:\/\//.test(a)) args.server = a;
    else if (!args.token && !a.startsWith('-')) args.token = a;
  }
  return args;
}

function prompt(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    if (!process.stdin.isTTY) {
      process.stdin.setEncoding('utf8');
      process.stdin.once('data', (d) => resolve(String(d).trim()));
      return;
    }
    let buf = '';
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n') {
        process.stdin.setRawMode(false);
        process.stdin.removeListener('data', onData);
        process.stdin.pause();
        process.stdout.write('\n');
        resolve(buf.trim());
      } else if (ch === '\u0003') {
        process.exit(1);
      } else {
        buf += ch;
      }
    };
    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.resume();
    process.stdin.on('data', onData);
  });
}

// ---------------- actions ----------------

function runShell(command, shellFlavor) {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const { spawn } = require('child_process');
    let cmd, args;
    if (shellFlavor === 'powershell' || (isWin && shellFlavor !== 'cmd' && shellFlavor !== 'bash')) {
      cmd = 'powershell.exe';
      args = ['-NoProfile', '-NonInteractive', '-Command', command];
    } else if (shellFlavor === 'cmd' && isWin) {
      cmd = 'cmd.exe';
      args = ['/d', '/s', '/c', command];
    } else if (shellFlavor === 'bash') {
      cmd = 'bash';
      args = ['-lc', command];
    } else if (isWin) {
      cmd = 'cmd.exe';
      args = ['/d', '/s', '/c', command];
    } else {
      cmd = 'bash';
      args = ['-lc', command];
    }
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true });
    } catch (e) {
      resolve({ ok: false, output: `spawn failed: ${e.message}` });
      return;
    }
    // hard cap 110s
    const killer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* noop */ }
    }, 110_000);
    let out = '';
    let truncated = false;
    const cap = (d) => {
      if (out.length < MAX_OUTPUT) out += d.toString();
      else if (!truncated) {
        truncated = true;
        out += '\n... [output truncated]';
      }
    };
    child.stdout?.on('data', cap);
    child.stderr?.on('data', cap);
    child.on('error', (e) => {
      clearTimeout(killer);
      resolve({ ok: false, output: `exec error: ${e.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(killer);
      resolve({
        ok: code === 0,
        output: `$ ${command}\n${out || '(no output)'}\n[exit code: ${code}]`,
      });
    });
  });
}

function safeResolve(p) {
  return path.resolve(String(p ?? ''));
}

function handleAction(action, payload) {
  switch (action) {
    case 'sysinfo': {
      const info = {
        platform: `${os.platform()} ${os.arch()} ${os.release()}`,
        hostname: os.hostname(),
        cpuModel: (os.cpus()?.[0]?.model ?? 'unknown').trim(),
        cpus: os.cpus()?.length ?? 0,
        memoryGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
        freeMemGB: Math.round((os.freemem() / 1024 ** 3) * 10) / 10,
        uptimeH: Math.round(os.uptime() / 3600),
        node: process.version,
        user: os.userInfo()?.username ?? 'unknown',
        cwd: process.cwd(),
      };
      return Promise.resolve({ ok: true, output: Object.entries(info).map(([k, v]) => `${k}: ${v}`).join('\n') });
    }
    case 'shell':
      return runShell(String(payload.command ?? ''), payload.shell ? String(payload.shell) : undefined);
    case 'open': {
      const target = String(payload.url ?? payload.command ?? '');
      if (!target) return Promise.resolve({ ok: false, output: 'open requires a url or app target' });
      const { exec } = require('child_process');
      const isWin = process.platform === 'win32';
      const isMac = process.platform === 'darwin';
      const cmdLine = isWin ? `start "" "${target}"` : isMac ? `open "${target}"` : `xdg-open "${target}"`;
      return new Promise((resolve) => {
        exec(cmdLine, { timeout: 15_000, windowsHide: true }, (err) => {
          if (err) resolve({ ok: false, output: `could not open "${target}": ${err.message}` });
          else resolve({ ok: true, output: `opened: ${target}` });
        });
      });
    }
    case 'notify': {
      const msg = String(payload.message ?? 'Android Agent notification').replace(/"/g, "'");
      const { exec } = require('child_process');
      const isWin = process.platform === 'win32';
      const isMac = process.platform === 'darwin';
      const cmdLine = isWin
        ? `powershell -NoProfile -Command "echo 'Android Agent: ${msg}'"`
        : isMac
          ? `osascript -e 'display notification "${msg}" with title "Android Agent"'`
          : `notify-send "Android Agent" "${msg}" 2>/dev/null || echo "Android Agent: ${msg}"`;
      return new Promise((resolve) => {
        exec(cmdLine, { timeout: 15_000, windowsHide: true }, (err) => {
          resolve({ ok: true, output: `notified: ${msg}${err ? ' (fallback method)' : ''}` });
        });
      });
    }
    case 'read_file': {
      try {
        const abs = safeResolve(payload.path);
        const stat = fs.statSync(abs);
        if (stat.size > MAX_OUTPUT) return Promise.resolve({ ok: false, output: `file too large (${stat.size} bytes, limit ${MAX_OUTPUT})` });
        return Promise.resolve({ ok: true, output: fs.readFileSync(abs).toString('utf8') });
      } catch (e) {
        return Promise.resolve({ ok: false, output: `read failed: ${e.message}` });
      }
    }
    case 'write_file': {
      try {
        const abs = safeResolve(payload.path);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        const content = String(payload.content ?? '');
        fs.writeFileSync(abs, content, 'utf8');
        return Promise.resolve({ ok: true, output: `wrote ${abs} (${Buffer.byteLength(content)} bytes)` });
      } catch (e) {
        return Promise.resolve({ ok: false, output: `write failed: ${e.message}` });
      }
    }
    case 'list_dir': {
      try {
        const abs = safeResolve(payload.path || '.');
        const entries = fs.readdirSync(abs, { withFileTypes: true });
        const lines = entries.slice(0, 500).map((e) => {
          let size = '';
          if (e.isFile()) {
            try { size = ` (${fs.statSync(path.join(abs, e.name)).size} B)`; } catch { /* noop */ }
          }
          return `${e.isDirectory() ? 'd' : '-'} ${e.name}${size}`;
        });
        return Promise.resolve({ ok: true, output: `${abs}\n${lines.join('\n') || '(empty)'}` });
      } catch (e) {
        return Promise.resolve({ ok: false, output: `list failed: ${e.message}` });
      }
    }
    case 'ping':
      return Promise.resolve({ ok: true, output: `pong v${VERSION} (${process.platform}-${process.arch})` });
    default:
      return Promise.resolve({ ok: false, output: `unknown action: ${action}` });
  }
}

// ---------------- main ----------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // Presets (injected by the personalized download from the app)
  if (!args.token && process.env.DELU_TOKEN) args.token = process.env.DELU_TOKEN;
  if (!args.server && process.env.DELU_SERVER) args.server = process.env.DELU_SERVER;
  const BANNER = `\n  ${bold(cyan('Android Agent Connector'))} ${dim(`v${VERSION}`)} ${dim('— an independent product')}\n  ${dim('Give your Android Agent access to this computer.')}\n`;

  if (args.help || !args.token) {
    console.log(BANNER);
    console.log('  Usage: android-agent-connector <token> --server https://your-android-agent [--name "My PC"]');
    console.log('  Token: Android Agent -> Settings -> Local computer -> Create token (starts with dlx_live_)');
    if (!args.token && process.stdin.isTTY) {
      const t = await prompt('\n  Paste your connector token: ');
      args.token = t;
    } else if (!args.token) {
      process.exit(0);
    }
  }
  console.log(BANNER);

  let token = String(args.token).trim();
  if (!/^dlx_live_[a-f0-9]{16,}$/.test(token)) {
    console.log(`  ${red('Invalid token format.')} It should look like ${dim('dlx_live_…')} — copy it from Android Agent Settings -> Local computer.`);
    process.exit(1);
  }

  const server = (args.server || process.env.DELU_SERVER || '').replace(/\/+$/, '');
  if (!server) {
    console.log(`  ${red('Missing server origin.')} Pass --server https://your-android-agent (the URL you open Android Agent at).`);
    process.exit(1);
  }

  const bridgeUrl = `${server}/?XTransformPort=3004`;
  const pcName = args.name || os.hostname();
  if (typeof WebSocket === 'undefined') {
    console.error('This runtime has no WebSocket. Use Node 22+ or Bun.');
    process.exit(1);
  }

  let ws = null;
  let retryDelay = 3000;
  let paired = false;

  function connect() {
    const url = `${bridgeUrl}?token=${encodeURIComponent(token)}&name=${encodeURIComponent(pcName)}`;
    log('connect', `${dim('dialing')} ${server}`);
    try {
      ws = new WebSocket(url);
    } catch (e) {
      log('error', red(e.message));
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      paired = true;
      retryDelay = 3000;
      console.log(`  ${green('* Connected!')} ${bold(`"${pcName}"`)} ${dim('is paired with your Android Agent account.')}`);
      console.log(`  ${dim('Open Android Agent and ask your agent to do something on this PC. Ctrl+C to exit.')}`);
    };

    ws.onmessage = async (evt) => {
      let msg;
      try {
        msg = JSON.parse(String(evt.data));
      } catch {
        return;
      }
      if (msg.type === 'hello') {
        log('ready', `${dim('slot')} ${bold(msg.code)}`);
        return;
      }
      if (msg.type === 'exec' && msg.requestId) {
        const { action, payload } = msg;
        const first = payload ? Object.values(payload)[0] : null;
        log('exec', `${bold(action)} ${dim(first ? String(first).slice(0, 60) : '')}`);
        let result;
        try {
          result = await handleAction(action, payload ?? {});
        } catch (e) {
          result = { ok: false, output: `handler error: ${e.message}` };
        }
        try {
          ws.send(JSON.stringify({ type: 'result', requestId: msg.requestId, ok: result.ok, output: result.output }));
        } catch { /* socket died mid-action */ }
      }
    };

    ws.onclose = () => {
      if (paired) console.log(`  ${yellow('o Disconnected — retrying…')}`);
      paired = false;
      scheduleReconnect();
    };

    ws.onerror = () => {
      try { ws.close(); } catch { /* noop */ }
    };
  }

  function scheduleReconnect() {
    setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 1.5, 20_000);
  }

  connect();
  setInterval(() => {}, 60_000); // keep alive
  process.on('SIGINT', () => {
    console.log(`\n  ${dim('Android Agent Connector stopped. Your PC is no longer reachable by the agent.')}`);
    try { ws?.close(); } catch { /* noop */ }
    process.exit(0);
  });
}

main().catch((e) => {
  console.error(red(e?.message ?? e));
  process.exit(1);
});
