import { execFile, spawn } from 'child_process';
import { mkdir, writeFile, rm, stat, readdir, readFile } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { DATA_ROOT } from './db';
import type { SandboxLanguage, SandboxResult } from './types';

// Persistent sandbox workspace: files created here survive between runs.
export const WORKSPACE_ROOT = path.join(DATA_ROOT, 'sandbox');
const PYLIBS_DIR = path.join(WORKSPACE_ROOT, 'pylibs');

const MAX_CODE_BYTES = 200 * 1024;
const RUN_TIMEOUT_MS = 30_000;
const INSTALL_TIMEOUT_MS = 180_000;
const MAX_OUTPUT = 20_000;
const MAX_BUFFER = 8 * 1024 * 1024;

let pythonChecked: boolean | null = null;
let pipChecked: boolean | null = null;

async function hasBinary(bin: string, args: string[]): Promise<boolean> {
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(bin, args, { timeout: 8000 }, (err) => (err ? reject(err) : resolve()));
    });
    return true;
  } catch {
    return false;
  }
}

export async function pythonAvailable(): Promise<boolean> {
  if (pythonChecked === null) pythonChecked = await hasBinary('python3', ['--version']);
  return pythonChecked;
}

export async function pipAvailable(): Promise<boolean> {
  if (pipChecked === null) pipChecked = await hasBinary('python3', ['-m', 'pip', '--version']);
  return pipChecked;
}

export async function ensureWorkspace(): Promise<void> {
  await mkdir(WORKSPACE_ROOT, { recursive: true });
  await mkdir(PYLIBS_DIR, { recursive: true });
  const pkgJson = path.join(WORKSPACE_ROOT, 'package.json');
  if (!existsSync(pkgJson)) {
    await writeFile(pkgJson, JSON.stringify({ name: 'agent-sandbox', private: true }, null, 2), 'utf8');
  }
}

function truncate(s: string, limit = MAX_OUTPUT): { text: string; truncated: boolean } {
  if (s.length <= limit) return { text: s, truncated: false };
  return { text: s.slice(0, limit) + `\n... [output truncated, ${s.length - limit} more chars]`, truncated: true };
}

function execCapture(bin: string, args: string[], cwd: string, timeout: number, extraEnv?: Record<string, string | undefined>) {
  return new Promise<{ stdout: string; stderr: string; err?: Error; killed?: boolean }>((resolve) => {
    execFile(
      bin,
      args,
      { cwd, timeout, killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER, env: { ...process.env, ...extraEnv, NO_COLOR: '1' } },
      (err, stdout, stderr) => {
        const e = err as (Error & { killed?: boolean }) | null;
        resolve({ stdout: stdout?.toString() ?? '', stderr: stderr?.toString() ?? '', err: e ?? undefined, killed: e?.killed });
      }
    );
  });
}

// ---------- npm dependency auto-install ----------

const NODE_BUILTINS = new Set([
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto',
  'dgram', 'diagnostics_channel', 'dns', 'domain', 'events', 'fs', 'http', 'http2', 'https',
  'inspector', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'punycode', 'querystring',
  'readline', 'repl', 'stream', 'string_decoder', 'timers', 'tls', 'trace_events', 'tty', 'url',
  'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib', 'node:', 'bun',
]);

function extractNpmSpecifiers(code: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /require\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s+['"]([^'"]+)['"]/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\(\s*`([^`]+)`\s*\)/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(code))) {
      const spec = m[1];
      if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:') || spec.startsWith('http')) continue;
      const parts = spec.split('/');
      const pkg = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
      if (pkg && !NODE_BUILTINS.has(pkg)) found.add(pkg);
    }
  }
  return [...found];
}

async function autoInstallNpmDeps(code: string): Promise<string> {
  const specs = extractNpmSpecifiers(code);
  if (!specs.length) return '';
  const missing: string[] = [];
  for (const s of specs) {
    if (!existsSync(path.join(WORKSPACE_ROOT, 'node_modules', s, 'package.json'))) missing.push(s);
  }
  if (!missing.length) return '';
  const res = await execCapture('bun', ['add', '--silent', ...missing], WORKSPACE_ROOT, INSTALL_TIMEOUT_MS);
  const ok = !res.err;
  const pkgs = missing.join(', ');
  if (ok) return `[sandbox] auto-installed npm packages: ${pkgs}`;
  return `[sandbox] attempted to auto-install npm packages (${pkgs}) but failed: ${(res.stderr || res.err?.message || '').slice(0, 500)}`;
}

// ---------- public API ----------

export async function runCode(language: SandboxLanguage, code: string): Promise<SandboxResult> {
  if (!code || !code.trim()) {
    return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Empty code' };
  }
  if (Buffer.byteLength(code, 'utf8') > MAX_CODE_BYTES) {
    return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Code too large (max 200KB)' };
  }
  if (language === 'python' && !(await pythonAvailable())) {
    return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Python 3 is not available in this environment' };
  }

  const started = Date.now();
  await ensureWorkspace();

  try {
    let installNote = '';
    if (language === 'javascript') {
      installNote = await autoInstallNpmDeps(code);
    }

    const fileName = language === 'javascript' ? 'main.js' : 'main.py';
    const bin = language === 'javascript' ? 'node' : 'python3';
    await writeFile(path.join(WORKSPACE_ROOT, fileName), code, 'utf8');

    const env =
      language === 'python'
        ? { PYTHONPATH: PYLIBS_DIR, PYTHONUNBUFFERED: '1' }
        : { NODE_OPTIONS: '' };

    const res = await execCapture(bin, [fileName], WORKSPACE_ROOT, RUN_TIMEOUT_MS, env);

    const durationMs = Date.now() - started;
    const out = truncate(res.stdout);
    const errOut = truncate(res.stderr);
    const timedOut = Boolean(res.killed);
    let error: string | undefined;
    if (timedOut) error = `Execution timed out after ${RUN_TIMEOUT_MS / 1000}s`;
    else if (res.err && !errOut.text) error = res.err.message;

    const stdoutFinal = installNote ? `${installNote}\n${out.text}` : out.text;

    return {
      ok: !timedOut && !res.err,
      stdout: stdoutFinal,
      stderr: errOut.text,
      durationMs,
      timedOut,
      truncated: out.truncated || errOut.truncated,
      error,
    };
  } catch (e) {
    return {
      ok: false,
      stdout: '',
      stderr: '',
      durationMs: Date.now() - started,
      error: e instanceof Error ? e.message : 'Sandbox failure',
    };
  }
}

// ---------- shell (install toolchains, git, curl, SDKs — whatever the task needs) ----------

// Heavy builds (JDK + Android SDK + Gradle) legitimately need long runs.
const SHELL_TIMEOUT_MS = 600_000;

/** Patterns that would wreck the host machine — refuse them outright. */
const SHELL_BLOCKED = [
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\s+[/'"`]*(\*|~|\$HOME|\/)(\s|$|\/)/i, // rm -rf /, rm -rf ~
  /mkfs(\.|\s)/i,
  /:\(\)\s*\{\s*:\|:\s*&\s*\}\s*;\s*:/, // fork bomb
  /\bdd\s+[^;|&]*\bof=\/(dev\/(sd|nvme|hd)|disk)/i,
  /\b(shutdown|reboot|halt|poweroff)\b/i,
  /\bchmod\s+(-R\s+)?777\s+\/(\s|$)/i,
  /\bmv\s+[^;|&]*\s+\/(\s|$)/i, // mv something /
  /curl[^;|&]*\|\s*(ba)?sh/i, // curl | sh is how supply-chain attacks happen
  /wget[^;|&]*-O\s*-\s*\|\s*(ba)?sh/i,
];

export async function runShell(command: string): Promise<SandboxResult> {
  const cmd = (command ?? '').trim();
  if (!cmd) return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Empty command' };
  if (cmd.length > 20_000) return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Command too long' };
  for (const re of SHELL_BLOCKED) {
    if (re.test(cmd)) {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        durationMs: 0,
        error: 'Blocked: this command could damage the host environment. Run something safer.',
      };
    }
  }
  if (/\bsudo\b/.test(cmd)) {
    return {
      ok: false,
      stdout: '',
      stderr: '',
      durationMs: 0,
      error: 'sudo is not available in this sandbox (no root). Use user-space installs: npm/pip with --user or --target, local binaries in ~/bin, or ask for a different approach.',
    };
  }

  const started = Date.now();
  await ensureWorkspace();
  const res = await execCapture('bash', ['-c', cmd], WORKSPACE_ROOT, SHELL_TIMEOUT_MS, { CI: '1' });
  const durationMs = Date.now() - started;
  const out = truncate(res.stdout);
  const errOut = truncate(res.stderr);
  const timedOut = Boolean(res.killed);
  let error: string | undefined;
  if (timedOut) error = `Command timed out after ${SHELL_TIMEOUT_MS / 1000}s`;
  else if (res.err && !errOut.text) error = res.err.message;

  return {
    ok: !timedOut && !res.err,
    stdout: out.text,
    stderr: errOut.text || (res.err && !timedOut ? res.err.message : ''),
    durationMs,
    timedOut,
    truncated: out.truncated || errOut.truncated,
    error,
  };
}

const PKG_NAME_RE = /^[@a-zA-Z0-9][@a-zA-Z0-9._/-]*$/;

export const DEV_PORT_MIN = 3100;
export const DEV_PORT_MAX = 3199;
const DEV_SERVER_REGISTRY = path.join(WORKSPACE_ROOT, '.devservers.json');

interface DevServerRecord {
  pid: number;
  command: string;
  startedAt: string;
}

function isPortAllowed(port: number): boolean {
  return Number.isInteger(port) && port >= DEV_PORT_MIN && port <= DEV_PORT_MAX;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readDevServers(): Promise<Map<number, DevServerRecord>> {
  try {
    const { readFile: rf } = await import('fs/promises');
    const raw = await rf(DEV_SERVER_REGISTRY, 'utf8');
    const obj = JSON.parse(raw) as Record<string, DevServerRecord>;
    return new Map(Object.entries(obj).map(([p, r]) => [Number(p), r]));
  } catch {
    return new Map();
  }
}

async function writeDevServers(map: Map<number, DevServerRecord>): Promise<void> {
  const { writeFile: wf } = await import('fs/promises');
  const obj: Record<string, DevServerRecord> = {};
  for (const [port, rec] of map) obj[String(port)] = rec;
  await wf(DEV_SERVER_REGISTRY, JSON.stringify(obj, null, 2), 'utf8');
}

export interface DevServerInfo {
  port: number;
  pid: number;
  command: string;
  startedAt: string;
  running: boolean;
  listening: boolean;
}

/** TCP probe — is anything accepting connections on this port yet? */
function portListening(port: number, timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const net = require('net') as typeof import('net'); // eslint-disable-line @typescript-eslint/no-require-imports
    const sock = new net.Socket();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, '127.0.0.1');
  });
}

export async function startDevServer(command: string, port: number, hostPortEnv = true): Promise<{ ok: boolean; error?: string; info?: DevServerInfo }> {
  const cmd = (command ?? '').trim();
  if (!cmd) return { ok: false, error: 'Empty command' };
  if (!isPortAllowed(port)) {
    return { ok: false, error: `Port must be between ${DEV_PORT_MIN} and ${DEV_PORT_MAX}` };
  }
  for (const re of SHELL_BLOCKED) {
    if (re.test(cmd)) return { ok: false, error: 'Blocked: this command could damage the host environment.' };
  }
  if (/\bsudo\b/.test(cmd)) return { ok: false, error: 'sudo is not available in this sandbox (no root).' };

  await ensureWorkspace();
  const servers = await readDevServers();
  const existing = servers.get(port);
  if (existing && alive(existing.pid)) {
    return { ok: false, error: `Port ${port} already has a running dev server (pid ${existing.pid}). Stop it first or pick another port.` };
  }
  if (await portListening(port)) {
    return { ok: false, error: `Port ${port} is already in use by another process.` };
  }

  const child = spawn('bash', ['-c', cmd], {
    cwd: WORKSPACE_ROOT,
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, CI: '1', FORCE_COLOR: '0', PORT: String(port) },
  });
  child.unref();

  const record: DevServerRecord = { pid: child.pid ?? 0, command: cmd, startedAt: new Date().toISOString() };
  servers.set(port, record);
  await writeDevServers(servers);

  // Give the server up to ~12s to bind its port (Next/vite are slow to boot).
  let listening = false;
  for (let i = 0; i < 12; i++) {
    if (record.pid && !alive(record.pid)) break;
    if (await portListening(port)) { listening = true; break; }
    await new Promise((r) => setTimeout(r, 1000));
  }

  return {
    ok: true,
    info: {
      port,
      pid: record.pid,
      command: cmd,
      startedAt: record.startedAt,
      running: Boolean(record.pid) && alive(record.pid),
      listening,
    },
  };
}

export async function stopDevServer(port: number): Promise<{ ok: boolean; error?: string }> {
  if (!isPortAllowed(port)) return { ok: false, error: `Port must be between ${DEV_PORT_MIN} and ${DEV_PORT_MAX}` };
  const servers = await readDevServers();
  const rec = servers.get(port);
  if (!rec || !alive(rec.pid)) {
    servers.delete(port);
    await writeDevServers(servers);
    return { ok: false, error: `No running dev server registered on port ${port}` };
  }
  try {
    process.kill(-rec.pid, 'SIGTERM'); // kill the whole detached process group
  } catch {
    try { process.kill(rec.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  await new Promise((r) => setTimeout(r, 800));
  if (alive(rec.pid)) {
    try { process.kill(-rec.pid, 'SIGKILL'); } catch { /* gone */ }
  }
  servers.delete(port);
  await writeDevServers(servers);
  return { ok: true };
}

export async function listDevServers(): Promise<DevServerInfo[]> {
  await ensureWorkspace();
  const servers = await readDevServers();
  const out: DevServerInfo[] = [];
  for (const [port, rec] of servers) {
    const running = alive(rec.pid);
    const listening = running ? await portListening(port) : false;
    if (!running && !listening) continue; // stale entry
    out.push({ port, pid: rec.pid, command: rec.command, startedAt: rec.startedAt, running, listening });
  }
  return out.sort((a, b) => a.port - b.port);
}

// ---------- YouTube (transcript + metadata via yt-dlp, user-space install) ----------

const YTDLPS_DIR = path.join(WORKSPACE_ROOT, '.ytdlp');

export async function youtubeAvailable(): Promise<boolean> {
  try {
    const r = await execCapture('python3', ['-c', 'import yt_dlp'], WORKSPACE_ROOT, 10_000, { PYTHONPATH: PYLIBS_DIR });
    return !r.err;
  } catch {
    return false;
  }
}

export async function ensureYoutubeDl(): Promise<{ ok: boolean; error?: string }> {
  if (await youtubeAvailable()) return { ok: true };
  if (!(await pythonAvailable())) return { ok: false, error: 'Python 3 is not available' };
  await mkdir(YTDLPS_DIR, { recursive: true });
  const res = await execCapture('python3', ['-m', 'pip', 'install', '--quiet', '--target', PYLIBS_DIR, '--upgrade', 'yt-dlp'], WORKSPACE_ROOT, INSTALL_TIMEOUT_MS);
  if (res.err) return { ok: false, error: `yt-dlp install failed: ${(res.stderr || res.err.message).slice(0, 300)}` };
  return { ok: true };
}

export interface YoutubeInfo {
  title?: string;
  channel?: string;
  durationSec?: number;
  transcript?: string;
  transcriptTruncated?: boolean;
  error?: string;
}

const MAX_TRANSCRIPT = 40_000;

export async function watchYoutube(url: string): Promise<YoutubeInfo> {
  const ytUrl = (url ?? '').trim();
  if (!/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(ytUrl)) {
    return { error: 'Not a YouTube URL' };
  }
  const dl = await ensureYoutubeDl();
  if (!dl.ok) return { error: dl.error };

  await mkdir(YTDLPS_DIR, { recursive: true });
  const infoScript = `import json, sys
import yt_dlp
url = sys.argv[1]
with yt_dlp.YoutubeDL({'quiet': True, 'skip_download': True, 'noplaylist': True}) as ydl:
    info = ydl.extract_info(url, download=False)
print(json.dumps({
    'title': info.get('title'),
    'channel': info.get('uploader') or info.get('channel'),
    'duration': info.get('duration'),
    'subtitles': sorted((info.get('subtitles') or {}).keys()),
    'auto_captions': sorted((info.get('automatic_captions') or {}).keys()),
}))`;

  const infoRes = await execCapture('python3', ['-c', infoScript, ytUrl], WORKSPACE_ROOT, 120_000, {
    PYTHONPATH: PYLIBS_DIR, YTDLPS_DIR, HOME: YTDLPS_DIR,
  });
  if (infoRes.err && !infoRes.stdout) return { error: `Could not fetch video info: ${(infoRes.stderr || infoRes.err.message).slice(0, 300)}` };

  let meta: { title?: string; channel?: string; duration?: number; auto_captions?: string[] } = {};
  try {
    meta = JSON.parse(infoRes.stdout.trim().split('\n').pop() ?? '{}');
  } catch { /* keep defaults */ }

  // pick an English auto-caption track
  const tracks = (meta.auto_captions ?? []).filter((t) => t === 'en' || t.startsWith('en-'));
  if (!tracks.length) {
    return {
      title: meta.title,
      channel: meta.channel,
      durationSec: meta.duration,
      error: 'No English captions available for this video. Read the page (read_web_page on the video URL) for the description instead.',
    };
  }

  const subScript = `import sys, json, re, os
import yt_dlp
url, lang, outpath = sys.argv[1], sys.argv[2], sys.argv[3]
opts = {
    'quiet': True, 'skip_download': True, 'noplaylist': True,
    'writesubtitles': False, 'writeautomaticsub': True,
    'subtitleslangs': [lang], 'subtitlesformat': 'vtt',
    'outtmpl': outpath,
}
with yt_dlp.YoutubeDL(opts) as ydl:
    ydl.download([url])
files = [f for f in os.listdir(os.path.dirname(outpath) or '.') if f.endswith('.vtt')]
print(json.dumps(files))`;

  const subRes = await execCapture('python3', ['-c', subScript, ytUrl, tracks[0], path.join(YTDLPS_DIR, 'vid')], WORKSPACE_ROOT, 120_000, {
    PYTHONPATH: PYLIBS_DIR, HOME: YTDLPS_DIR,
  });
  if (subRes.err && !subRes.stdout) return { title: meta.title, error: `Caption download failed: ${(subRes.stderr || subRes.err.message).slice(0, 300)}` };

  // read the newest .vtt
  try {
    const { readdir: rd, readFile: rf } = await import('fs/promises');
    const files = (await rd(YTDLPS_DIR)).filter((f) => f.endsWith('.vtt'));
    if (!files.length) return { title: meta.title, error: 'No caption file produced' };
    const vtt = await rf(path.join(YTDLPS_DIR, files[files.length - 1]), 'utf8');
    // strip VTT cruft → plain text
    const lines = vtt
      .split('\n')
      .filter((l) => !l.includes('-->') && !/^WEBVTT|^\s*$|^\d+\s*$|Kind:|Language:/i.test(l))
      .map((l) => l.replace(/<[^>]+>/g, '').trim());
    const seen = new Set<string>();
    const uniq: string[] = [];
    for (const l of lines) {
      if (seen.has(l)) continue;
      seen.add(l);
      uniq.push(l);
    }
    const transcript = uniq.join(' ').replace(/\s+/g, ' ').trim();
    // cleanup caption files
    for (const f of files) { try { await import('fs/promises').then((m) => m.unlink(path.join(YTDLPS_DIR, f))); } catch { /* ignore */ } }
    if (!transcript) return { title: meta.title, error: 'Captions were empty' };
    return {
      title: meta.title,
      channel: meta.channel,
      durationSec: meta.duration,
      transcript: transcript.slice(0, MAX_TRANSCRIPT),
      transcriptTruncated: transcript.length > MAX_TRANSCRIPT,
    };
  } catch {
    return { title: meta.title, error: 'Could not read caption file' };
  }
}

// ---------- Video understanding (download + ffmpeg keyframe extraction) ----------

const VIDEO_DIR = path.join(WORKSPACE_ROOT, '.video-watch');
const MAX_VIDEO_BYTES = 120 * 1024 * 1024; // 120MB download cap

export interface VideoFrame {
  timestampSec: number;
  base64: string; // jpeg
}

export interface VideoWatchResult {
  title?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
  frames: VideoFrame[];
  transcript?: string;
  source: 'upload' | 'youtube' | 'url';
  error?: string;
  warning?: string;
}

function parseDuration(dur: string | undefined): number | undefined {
  if (!dur) return undefined;
  const n = Number(dur);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Makes a video WATCHABLE by the agent: resolves the source (uploaded file,
 * YouTube URL or direct video URL), downloads it, probes it with ffprobe and
 * extracts evenly-spaced keyframes as small JPEGs (base64) for vision analysis.
 */
export async function watchVideo(opts: {
  url?: string;
  fileId?: string;
  maxFrames?: number;
}): Promise<VideoWatchResult> {
  const maxFrames = Math.min(Math.max(opts.maxFrames ?? 12, 4), 20);
  const url = (opts.url ?? '').trim();
  const isYoutube = /^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(url);

  await mkdir(VIDEO_DIR, { recursive: true });
  const srcPath = path.join(VIDEO_DIR, 'src.mp4');

  let transcript: string | undefined;
  let title: string | undefined;
  let source: VideoWatchResult['source'] = 'url';

  try {
    await import('fs/promises').then((m) => m.rm(srcPath, { force: true }));
  } catch { /* ignore */ }

  if (opts.fileId) {
    // 1) Uploaded video file — resolve from the uploads store
    source = 'upload';
    const { getStoredFile, resolveUploadPath } = await import('./files');
    const stored = await getStoredFile(opts.fileId);
    if (!stored) return { frames: [], source, error: 'Uploaded file not found' };
    const abs = resolveUploadPath(stored);
    if (!abs) return { frames: [], source, error: 'Could not resolve the uploaded file path' };
    title = stored.name;
    try {
      await import('fs/promises').then((m) => m.copyFile(abs, srcPath));
    } catch (e) {
      return { frames: [], source, error: `Could not stage the uploaded video: ${(e as Error).message.slice(0, 120)}` };
    }
  } else if (isYoutube) {
    // 2) YouTube — download a small rendition + fetch the transcript
    source = 'youtube';
    const dl = await ensureYoutubeDl();
    if (!dl.ok) return { frames: [], source, error: dl.error };
    const ytdlpScript = `import sys, yt_dlp
url = sys.argv[1]
opts = {
    'quiet': True, 'noplaylist': True,
    'format': 'worst[ext=mp4]/best[height<=480]/best',
    'max_filesize': ${MAX_VIDEO_BYTES},
    'outtmpl': sys.argv[2],
}
with yt_dlp.YoutubeDL(opts) as ydl:
    ydl.download([url])
print('done')`;
    const res = await execCapture('python3', ['-c', ytdlpScript, url, path.join(VIDEO_DIR, 'src.%(ext)s')], WORKSPACE_ROOT, 420_000, {
      PYTHONPATH: PYLIBS_DIR, HOME: VIDEO_DIR,
    });
    // find the produced file
    try {
      const { readdir: rd, rename: rn } = await import('fs/promises');
      const files = (await rd(VIDEO_DIR)).filter((f) => /^src\./.test(f) && !f.endsWith('.mp4.tmp') && f !== 'src.mp4');
      if (!files.length) {
        return { frames: [], source, error: `YouTube download failed: ${(res.stderr || res.err?.message || 'no file produced').slice(0, 200)}` };
      }
      await rn(path.join(VIDEO_DIR, files[0]), srcPath);
    } catch (e) {
      return { frames: [], source, error: `Could not locate the downloaded video: ${(e as Error).message.slice(0, 120)}` };
    }
    // transcript best-effort (captions may not exist)
    try {
      const info = await watchYoutube(url);
      if (!info.error && info.transcript) transcript = info.transcript;
      if (info.title) title = info.title;
    } catch { /* transcript optional */ }
  } else if (/^https?:\/\//i.test(url)) {
    // 3) Direct video URL — curl download with size cap
    const res = await execCapture('curl', ['-fsSL', '--max-filesize', String(MAX_VIDEO_BYTES), '--max-time', '300', '-o', srcPath, url], WORKSPACE_ROOT, 320_000);
    if (res.err) {
      return { frames: [], source, error: `Video download failed: ${(res.stderr || res.err.message).slice(0, 200)}` };
    }
  } else {
    return { frames: [], source, error: 'Provide a video URL, a YouTube link, or a fileId of an uploaded video' };
  }

  // probe
  const probe = await execCapture('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate:format=duration',
    '-of', 'json', srcPath,
  ], WORKSPACE_ROOT, 60_000);
  let width: number | undefined; let height: number | undefined; let fps: number | undefined;
  let durationSec: number | undefined;
  try {
    const j = JSON.parse(probe.stdout || '{}');
    width = j.streams?.[0]?.width;
    height = j.streams?.[0]?.height;
    const rate = String(j.streams?.[0]?.r_frame_rate ?? '');
    if (/^\d+\/\d+$/.test(rate)) {
      const [a, b] = rate.split('/').map(Number);
      if (b > 0) fps = Math.round((a / b) * 100) / 100;
    }
    durationSec = parseDuration(j.format?.duration);
  } catch { /* probe optional */ }

  if (!durationSec || durationSec <= 0) {
    return { frames: [], source, title, error: 'Could not read the video duration — the file may be corrupt or an unsupported codec' };
  }

  // extract frames evenly
  const frames: VideoFrame[] = [];
  const step = durationSec / (maxFrames + 1);
  for (let i = 1; i <= maxFrames; i++) {
    const t = Math.min(step * i, Math.max(durationSec - 0.2, 0));
    const outPath = path.join(VIDEO_DIR, `frame-${i}.jpg`);
    const ex = await execCapture('ffmpeg', [
      '-y', '-ss', t.toFixed(2), '-i', srcPath,
      '-frames:v', '1', '-vf', 'scale=512:-2', '-q:v', '5', outPath,
    ], WORKSPACE_ROOT, 60_000);
    if (ex.err) continue;
    try {
      const buf = await import('fs/promises').then((m) => m.readFile(outPath));
      if (buf.byteLength > 0) frames.push({ timestampSec: Math.round(t), base64: buf.toString('base64') });
    } catch { /* skip missing frame */ }
  }

  // cleanup the source video (frames are what matter)
  try {
    await import('fs/promises').then((m) => m.rm(srcPath, { force: true }));
    const { readdir: rd } = await import('fs/promises');
    for (const f of await rd(VIDEO_DIR)) {
      if (/^frame-\d+\.jpg$/.test(f)) {
        await import('fs/promises').then((m) => m.rm(path.join(VIDEO_DIR, f), { force: true }));
      }
    }
  } catch { /* ignore */ }

  if (!frames.length) {
    return { frames, source, title, durationSec, error: 'No frames could be extracted — unsupported codec or corrupt file' };
  }
  const warning = frames.length < maxFrames ? `Only ${frames.length}/${maxFrames} frames extracted` : undefined;
  return { title, durationSec, width, height, fps, frames, transcript, source, warning };
}

export async function installPackages(ecosystem: 'npm' | 'pip', packages: string[]): Promise<SandboxResult> {
  const pkgs = (packages || []).map((p) => p.trim()).filter(Boolean);
  if (!pkgs.length) return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'No packages specified' };
  if (pkgs.some((p) => !PKG_NAME_RE.test(p))) {
    return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Invalid package name' };
  }
  if (pkgs.length > 30) return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Too many packages (max 30 per call)' };

  const started = Date.now();
  await ensureWorkspace();

  if (ecosystem === 'npm') {
    const res = await execCapture('bun', ['add', ...pkgs], WORKSPACE_ROOT, INSTALL_TIMEOUT_MS);
    const ok = !res.err;
    return {
      ok,
      stdout: res.stdout.slice(-MAX_OUTPUT),
      stderr: res.stderr.slice(-MAX_OUTPUT),
      durationMs: Date.now() - started,
      error: res.err?.message,
    };
  }

  // pip
  if (!(await pythonAvailable())) {
    return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Python 3 is not available' };
  }
  if (!(await pipAvailable())) {
    return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'pip is not available for this Python installation' };
  }
  const res = await execCapture('python3', ['-m', 'pip', 'install', '--quiet', '--target', PYLIBS_DIR, ...pkgs], WORKSPACE_ROOT, INSTALL_TIMEOUT_MS);
  const ok = !res.err;
  return {
    ok,
    stdout: res.stdout.slice(-MAX_OUTPUT),
    stderr: res.stderr.slice(-MAX_OUTPUT),
    durationMs: Date.now() - started,
    error: res.err?.message,
  };
}

export interface WorkspaceFileInfo {
  path: string;
  size: number;
}

const IGNORED_WORKSPACE_DIRS = new Set(['node_modules', '.git', '__pycache__', 'pylibs', '.cache']);

export async function listWorkspaceFiles(maxFiles = 400): Promise<WorkspaceFileInfo[]> {
  const out: WorkspaceFileInfo[] = [];
  if (!existsSync(WORKSPACE_ROOT)) return out;

  async function walk(dir: string, rel: string, depth: number): Promise<void> {
    if (out.length >= maxFiles || depth > 6) return;
    let dirents;
    try {
      dirents = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of dirents) {
      if (out.length >= maxFiles) return;
      if (IGNORED_WORKSPACE_DIRS.has(d.name)) continue;
      const abs = path.join(dir, d.name);
      const relPath = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) {
        await walk(abs, relPath, depth + 1);
      } else {
        try {
          const s = await stat(abs);
          out.push({ path: relPath, size: s.size });
        } catch {
          /* ignore */
        }
      }
    }
  }

  await walk(WORKSPACE_ROOT, '', 0);
  return out;
}

const MAX_WORKSPACE_READ = 60_000;
const MAX_WORKSPACE_WRITE = 400_000;

export async function readWorkspaceFile(relPath: string): Promise<{ ok: boolean; text?: string; truncated?: boolean; error?: string }> {
  const rel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel || rel.split('/').includes('..') || IGNORED_WORKSPACE_DIRS.has(rel.split('/')[0])) {
    return { ok: false, error: 'Invalid or restricted path' };
  }
  const abs = path.join(WORKSPACE_ROOT, rel);
  const rootAbs = WORKSPACE_ROOT + path.sep;
  if (!abs.startsWith(rootAbs)) return { ok: false, error: 'Invalid path' };
  try {
    const buf = await readFile(abs);
    const isProbablyText = buf.subarray(0, 1024).every((b) => b !== 0);
    if (!isProbablyText) return { ok: false, error: `Binary file (${buf.byteLength} bytes)` };
    const text = buf.toString('utf8');
    if (text.length > MAX_WORKSPACE_READ) return { ok: true, text: text.slice(0, MAX_WORKSPACE_READ), truncated: true };
    return { ok: true, text };
  } catch {
    return { ok: false, error: 'File not found' };
  }
}

/** IDE editor save path — writes a UTF-8 text file inside the workspace. */
export async function writeWorkspaceFile(relPath: string, content: string): Promise<{ ok: boolean; error?: string }> {
  const rel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel || rel.split('/').includes('..') || IGNORED_WORKSPACE_DIRS.has(rel.split('/')[0])) {
    return { ok: false, error: 'Invalid or restricted path' };
  }
  const abs = path.join(WORKSPACE_ROOT, rel);
  const rootAbs = WORKSPACE_ROOT + path.sep;
  if (!abs.startsWith(rootAbs)) return { ok: false, error: 'Invalid path' };
  if (content.length > MAX_WORKSPACE_WRITE) return { ok: false, error: 'Content too large (max 400 KB)' };
  try {
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, 'utf8');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Write failed' };
  }
}

export function formatSandboxForTool(r: SandboxResult): string {
  const parts: string[] = [];
  parts.push(r.ok ? 'status: success' : `status: failed${r.error ? ` (${r.error})` : ''}`);
  parts.push(`duration: ${(r.durationMs / 1000).toFixed(2)}s`);
  parts.push('--- stdout ---');
  parts.push(r.stdout || '(empty)');
  if (r.stderr) {
    parts.push('--- stderr ---');
    parts.push(r.stderr);
  }
  return parts.join('\n');
}
