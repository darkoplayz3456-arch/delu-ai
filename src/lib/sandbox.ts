import { execFile } from 'child_process';
import { mkdir, writeFile, rm, stat, readdir, readFile } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import type { SandboxLanguage, SandboxResult } from './types';

// Persistent sandbox workspace: files created here survive between runs.
export const WORKSPACE_ROOT = path.join(process.cwd(), 'db', 'sandbox');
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
