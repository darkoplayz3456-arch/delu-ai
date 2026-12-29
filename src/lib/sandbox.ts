import { execFile, execFileSync, spawn } from 'child_process';
import { mkdir, writeFile, rm, stat, readdir, readFile } from 'fs/promises';
import { existsSync } from 'fs';
import os from 'os';
import path from 'path';
import { DATA_ROOT } from './db';
import { linuxVmAvailable, vmExecLinux, vmExecLinuxStreaming } from './linux-vm';
import { getDaytonaKey } from './daytona';
import type { SandboxLanguage, SandboxResult } from './types';

// Persistent sandbox workspace: files created here survive between runs.
export const WORKSPACE_ROOT = path.join(DATA_ROOT, 'sandbox');
const PYLIBS_DIR = path.join(WORKSPACE_ROOT, 'pylibs');

// ---------- Android Agent VM (userland toolchain layer) ----------
// Toolchains live under ~/.android-agent-vm — a persistent, VM-style root owned by
// the agent. Installed: JDK 17 (jar/apk/mc-mod builds), Android SDK 34
// (aapt2/d8/apksigner), Gradle 8, Zig (Windows PE .exe cross-compiler).
// Everything is injected into every sandbox process so the agent can compile
// for any target out of the box.
export const VM_ROOT = path.join(os.homedir(), '.android-agent-vm');
export const VM_TOOLS = path.join(VM_ROOT, 'tools');
export const VM_PROFILE = { ramGb: 16, diskGb: 256, cores: 8 } as const;
const RUSTUP_HOME = path.join(os.homedir(), '.rustup');
const CARGO_HOME = path.join(os.homedir(), '.cargo');

let vmEnvCache: Record<string, string> | null = null;
function vmEnv(): Record<string, string> {
  if (vmEnvCache) return vmEnvCache;
  const jdk = path.join(VM_TOOLS, 'jdk');
  const sdk = path.join(VM_TOOLS, 'android-sdk');
  const gradle = path.join(VM_TOOLS, 'gradle-8.10.2');
  const zig = path.join(VM_TOOLS, 'zig');
  const go = path.join(VM_TOOLS, 'go-toolchain');
  const buildTools = path.join(sdk, 'build-tools', '34.0.0');
  const extra: Record<string, string> = {};
  if (existsSync(path.join(jdk, 'bin', 'javac'))) {
    extra.JAVA_HOME = jdk;
  }
  if (existsSync(path.join(go, 'bin', 'go'))) {
    extra.GOROOT = go;
    extra.GOPATH = path.join(VM_ROOT, 'gopath');
  }
  if (existsSync(path.join(CARGO_HOME, 'bin', 'cargo'))) {
    extra.RUSTUP_HOME = RUSTUP_HOME;
    extra.CARGO_HOME = CARGO_HOME;
  }
  if (existsSync(path.join(sdk, 'build-tools'))) {
    extra.ANDROID_HOME = sdk;
    extra.ANDROID_SDK_ROOT = sdk;
  }
  if (existsSync(path.join(gradle, 'bin', 'gradle'))) {
    extra.GRADLE_HOME = gradle;
    extra.ORG_GRADLE_JVMARGS = '-Xmx1g -XX:MaxMetaspaceSize=512m';
  }
  const additions = [
    existsSync(jdk) ? path.join(jdk, 'bin') : '',
    existsSync(buildTools) ? buildTools : '',
    existsSync(gradle) ? path.join(gradle, 'bin') : '',
    existsSync(zig) ? zig : '',
    existsSync(path.join(go, 'bin', 'go')) ? path.join(go, 'bin') : '',
    existsSync(path.join(CARGO_HOME, 'bin', 'cargo')) ? path.join(CARGO_HOME, 'bin') : '',
    path.join(sdk, 'platform-tools'),
    path.join(sdk, 'cmdline-tools', 'latest', 'bin'),
  ].filter(Boolean);
  if (additions.length) {
    extra.PATH = `${additions.join(':')}:${process.env.PATH ?? ''}`;
  }
  vmEnvCache = extra;
  return extra;
}

/** Merges the VM toolchain env into a spawn env object. */
function withVmEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const extra = vmEnv();
  return Object.keys(extra).length ? { ...base, ...extra } : base;
}

export interface VmStatus {
  virtualization: string;
  workspaceRoot: string;
  ram: { profileGb: number; hostTotalGb: number; hostFreeGb: number };
  disk: { profileGb: number; hostTotalGb: number; hostFreeGb: number; workspaceUsedGb: number };
  toolchains: Record<string, string>;
  /** Daytona cloud-VM availability — when configured the auto-recycle pool
   * (see vm-recycler.ts) keeps pre-warmed sandboxes ready and every local
   * failure falls back to this VM. */
  cloud: { configured: boolean; source: 'env' | 'db' | 'none' };
}

/** Honest live report of the agent's VM resources and installed toolchains. */
export async function vmStatus(): Promise<VmStatus> {
  // df/du may not exist on some serverless runtimes (e.g. Vercel Lambda) —
  // degrade to profile-only reporting instead of throwing.
  let hostTotalGb = 0;
  let hostFreeGb = 0;
  let workspaceUsedGb = 0;
  try {
    const dfOut = await execCapture('df', ['-k', '-P', WORKSPACE_ROOT], WORKSPACE_ROOT, 8_000);
    const dfLine = dfOut.stdout.trim().split('\n').pop() ?? '';
    const parts = dfLine.split(/\s+/);
    if (parts.length >= 6) {
      hostTotalGb = Math.round((Number(parts[1]) / 1024 / 1024) * 10) / 10;
      hostFreeGb = Math.round((Number(parts[3]) / 1024 / 1024) * 10) / 10;
    }
  } catch {
    /* df unavailable — report zeros; profile targets still shown */
  }
  try {
    const du = await execCapture('du', ['-sk', WORKSPACE_ROOT], WORKSPACE_ROOT, 15_000);
    workspaceUsedGb = Math.round((Number((du.stdout.trim().split('\t')[0] ?? '0')) / 1024 / 1024) * 100) / 100;
  } catch {
    /* du unavailable */
  }

  const toolchains: Record<string, string> = {};
  if (linuxVmAvailable()) {
    toolchains['linux distro'] = 'Debian 13 (trixie) — full rootfs, real root (uid 0), apt-get install, /proc-free runtime';
    toolchains['vm build suite'] = 'gcc/g++/make + cmake ninja meson pkg-config autoconf automake libtool flex bison + gdb strace ltrace xxd';
    toolchains['vm languages'] = 'python3+pip, nodejs+npm+typescript, php-cli, ruby, lua5.4, yarn+pnpm (corepack)';
    toolchains['vm RE/forensics'] = 'jadx, apktool, dex2jar (smali), binwalk, sleuthkit, foremost, john, exiftool';
    toolchains['vm network/RE'] = 'gh CLI, nmap, openssl, openssh, netcat, dig, whois, rsync, aria2';
    toolchains['vm media'] = 'ffmpeg, imagemagick, ghostscript, poppler-utils (pdftotext)';
    toolchains['vm windows cross'] = 'mingw-w64 x86_64 (gcc → .exe) inside the VM + Zig';
    toolchains['vm maven'] = 'Maven 3.9 (mvn, JAVA_HOME auto-set)';
  }
  const env = vmEnv();
  if (env.JAVA_HOME) toolchains['jdk'] = `${path.basename(env.JAVA_HOME)} (Temurin 17) — javac, jar, apk pipelines`;
  if (env.ANDROID_HOME) toolchains['android-sdk'] = 'build-tools 34 + platform 34 (aapt2, d8, apksigner, zipalign, sdkmanager)';
  if (env.GRADLE_HOME) toolchains['gradle'] = path.basename(env.GRADLE_HOME);
  if (existsSync(path.join(VM_TOOLS, 'zig', 'zig'))) toolchains['zig'] = '0.13 (C/C++ → Windows PE .exe cross-compiler)';
  if (env.GOROOT) toolchains['go'] = '1.23 (static binaries, cross-compile GOOS/GOARCH)';
  if (env.CARGO_HOME) toolchains['rust'] = 'stable (cargo, rustc — native + cross targets)';
  toolchains['node'] = process.version.replace('v', '');
  toolchains['python'] = '3 (system + pip)';
  toolchains['gcc/g++'] = 'host gcc';

  const { source: keySource } = await getDaytonaKey().catch(() => ({ source: 'none' as const }));

  return {
    virtualization: probeUnshare()
      ? 'Full Linux VM — Debian 13 chroot inside a private user+mount+pid namespace (unshare --map-root-user): you are REAL root (uid 0) in a complete distro'
      : 'cloud VM (Postgres-backed virtual disk + real binary execution layer)',
    workspaceRoot: WORKSPACE_ROOT,
    ram: {
      profileGb: VM_PROFILE.ramGb,
      hostTotalGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
      hostFreeGb: Math.round((os.freemem() / 1024 ** 3) * 10) / 10,
    },
    disk: {
      profileGb: VM_PROFILE.diskGb,
      hostTotalGb,
      hostFreeGb,
      workspaceUsedGb,
    },
    toolchains,
    cloud: { configured: keySource !== 'none', source: keySource },
  };
}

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

// ---------- virtualized root sandbox (user namespace) ----------
// The host user is unprivileged, but inside a private user+mount namespace
// (unshare --user --map-root-user --mount) shells and interpreters execute as
// REAL root (uid 0) — kernel-level isolation with full root capabilities
// inside. Probed once per process; falls back to plain execution when user
// namespaces are unavailable.
let unshareAvailable: boolean | null = null;
function probeUnshare(): boolean {
  if (unshareAvailable !== null) return unshareAvailable;
  try {
    execFileSync('unshare', ['--user', '--map-root-user', 'true'], { timeout: 5000 });
    unshareAvailable = true;
  } catch {
    unshareAvailable = false;
  }
  return unshareAvailable;
}

/** Wraps a command so it executes as root inside the virtualized sandbox. */
function withVirtualRoot(bin: string, args: string[]): { bin: string; args: string[] } {
  if (!probeUnshare()) return { bin, args };
  return { bin: 'unshare', args: ['--user', '--map-root-user', '--mount', bin, ...args] };
}

/**
 * Strips `sudo` prefixes — inside the namespace the process already runs as
 * root (uid 0), so sudo is redundant (and setuid is unavailable anyway).
 */
function stripSudo(cmd: string): string {
  return cmd.replace(/(^|[;&|]\s*|\n\s*)sudo\s+(?:-[A-Za-z]+\s+)*/g, '$1').trim();
}

function execCapture(bin: string, args: string[], cwd: string, timeout: number, extraEnv?: Record<string, string | undefined>) {
  return new Promise<{ stdout: string; stderr: string; err?: Error; killed?: boolean }>((resolve) => {
    execFile(
      bin,
      args,
      { cwd, timeout, killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER, env: withVmEnv({ ...process.env, ...extraEnv, NO_COLOR: '1' }) },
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

export async function runCode(
  language: SandboxLanguage,
  code: string,
  opts: { hostWorkspace?: string } = {},
): Promise<SandboxResult> {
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
  const execDir = opts.hostWorkspace ?? WORKSPACE_ROOT;
  if (execDir !== WORKSPACE_ROOT) await mkdir(execDir, { recursive: true });

  // Full Linux VM (Debian 13, real root) — the preferred execution engine.
  if (linuxVmAvailable()) {
    try {
      let installNote = '';
      if (language === 'javascript') {
        const specs = extractNpmSpecifiers(code);
        const missing = specs.filter(
          (s) => !existsSync(path.join(execDir, 'node_modules', s, 'package.json')),
        );
        if (missing.length) {
          const pkgJsonPath = path.join(execDir, 'package.json');
          if (!existsSync(pkgJsonPath)) {
            await writeFile(pkgJsonPath, JSON.stringify({ name: 'agent-workspace', private: true }, null, 2), 'utf8');
          }
          const res = await vmExecLinux(`npm install --silent --no-audit --no-fund ${missing.join(' ')}`, {
            hostWorkspace: execDir,
            timeoutMs: INSTALL_TIMEOUT_MS,
          });
          installNote = res.code === 0
            ? `[vm] auto-installed npm packages: ${missing.join(', ')}`
            : `[vm] npm auto-install failed: ${(res.stderr || res.stdout).slice(0, 400)}`;
        }
      }
      const fileName = language === 'javascript' ? 'main.js' : 'main.py';
      await writeFile(path.join(execDir, fileName), code, 'utf8');
      const runCmd = language === 'javascript'
        ? 'node main.js'
        : 'PYTHONPATH=/root/workspace/.pylibs PYTHONUNBUFFERED=1 python3 main.py';
      const res = await vmExecLinux(runCmd, { hostWorkspace: execDir, timeoutMs: RUN_TIMEOUT_MS });
      const durationMs = Date.now() - started;
      const out = truncate(res.stdout);
      const errOut = truncate(res.stderr);
      const timedOut = res.timedOut;
      const failed = res.code !== 0 && !timedOut;
      const stdoutFinal = installNote ? `${installNote}\n${out.text}` : out.text;
      return {
        ok: !timedOut && !failed,
        stdout: stdoutFinal,
        stderr: errOut.text,
        durationMs,
        timedOut,
        truncated: out.truncated || errOut.truncated,
        error: timedOut ? `Execution timed out after ${RUN_TIMEOUT_MS / 1000}s` : undefined,
      };
    } catch (e) {
      // fall through to the host engine below
      if (!(e instanceof Error)) throw e;
    }
  }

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

    // Execute as root inside the virtualized sandbox namespace.
    const { bin: vbin, args: vargs } = withVirtualRoot(bin, [fileName]);
    const res = await execCapture(vbin, vargs, WORKSPACE_ROOT, RUN_TIMEOUT_MS, env);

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

export async function runShell(command: string, opts: { hostWorkspace?: string } = {}): Promise<SandboxResult> {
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
  const started = Date.now();
  await ensureWorkspace();

  // Full Linux VM (Debian 13, real root, apt available) — preferred engine.
  if (linuxVmAvailable()) {
    const res = await vmExecLinux(stripSudo(cmd), { hostWorkspace: opts.hostWorkspace ?? WORKSPACE_ROOT, timeoutMs: SHELL_TIMEOUT_MS });
    const durationMs = Date.now() - started;
    const out = truncate(res.stdout);
    const errOut = truncate(res.stderr);
    return {
      ok: !res.timedOut && res.code === 0,
      stdout: out.text,
      stderr: errOut.text || (res.error && !res.timedOut ? res.error : ''),
      durationMs,
      timedOut: res.timedOut,
      truncated: out.truncated || errOut.truncated,
      error: res.timedOut ? `Command timed out after ${SHELL_TIMEOUT_MS / 1000}s` : undefined,
    };
  }
  const effective = stripSudo(cmd);
  const sudoNote = effective !== cmd ? '[sandbox] already running as root (uid 0) — sudo prefix stripped.\n' : '';
  const { bin: vbin, args: vargs } = withVirtualRoot('bash', ['-c', effective]);
  const res = await execCapture(vbin, vargs, WORKSPACE_ROOT, SHELL_TIMEOUT_MS, { CI: '1' });
  if (sudoNote && res.stdout) res.stdout = sudoNote + res.stdout;
  else if (sudoNote && !res.stderr) res.stdout = sudoNote;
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

/**
 * Streaming shell runner — same policy as runShell, but stdout/stderr chunks
 * are pushed to `onChunk` AS THEY ARRIVE so the Android Agent Computer screen
 * shows the command output live. Same block/sudo/timeout rules.
 */
export async function runShellStreaming(
  command: string,
  onChunk: (chunk: string) => void,
  cwd?: string,
): Promise<SandboxResult> {
  const cmd = (command ?? '').trim();
  if (!cmd) return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Empty command' };
  if (cmd.length > 20_000) return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Command too long' };
  for (const re of SHELL_BLOCKED) {
    if (re.test(cmd)) {
      return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Blocked: this command could damage the host environment. Run something safer.' };
    }
  }
  const started = Date.now();
  const execDir = cwd ?? WORKSPACE_ROOT;
  if (execDir !== WORKSPACE_ROOT) await mkdir(execDir, { recursive: true }); else await ensureWorkspace();

  // Full Linux VM (Debian 13, real root) — preferred engine, streamed live.
  if (linuxVmAvailable()) {
    const res = await vmExecLinuxStreaming(stripSudo(cmd), onChunk, { hostWorkspace: execDir, timeoutMs: SHELL_TIMEOUT_MS });
    const durationMs = Date.now() - started;
    const out = truncate(res.stdout);
    const errOut = truncate(res.stderr);
    return {
      ok: !res.timedOut && res.code === 0,
      stdout: out.text,
      stderr: errOut.text || (res.error && !res.timedOut ? res.error : ''),
      durationMs,
      timedOut: res.timedOut,
      truncated: out.truncated || errOut.truncated,
      error: res.timedOut ? `Command timed out after ${SHELL_TIMEOUT_MS / 1000}s` : undefined,
    };
  }

  const effective = stripSudo(cmd);
  const sudoNote = effective !== cmd ? '[sandbox] already running as root (uid 0) — sudo prefix stripped.\n' : '';
  if (sudoNote) onChunk(sudoNote);
  const { bin: vbin, args: vargs } = withVirtualRoot('bash', ['-c', effective]);
  return await new Promise<SandboxResult>((resolve) => {
    const child = spawn(vbin, vargs, {
      cwd: execDir,
      timeout: SHELL_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      env: withVmEnv({ ...process.env, CI: '1', NO_COLOR: '1' }),
    });
    let stdout = '';
    let stderr = '';
    const cap = (s: string) => Math.min(s.length, MAX_OUTPUT);
    child.stdout.on('data', (d: Buffer) => {
      const text = d.toString();
      stdout += text;
      if (stdout.length <= MAX_OUTPUT) onChunk(text);
    });
    child.stderr.on('data', (d: Buffer) => {
      const text = d.toString();
      stderr += text;
      if (stdout.length + stderr.length <= MAX_OUTPUT) onChunk(text);
    });
    const finish = (timedOut: boolean, err?: Error) => {
      const durationMs = Date.now() - started;
      const out = truncate(stdout);
      const errOut = truncate(stderr);
      let error: string | undefined;
      if (timedOut) error = `Command timed out after ${SHELL_TIMEOUT_MS / 1000}s`;
      else if (err && !errOut.text) error = err.message;
      resolve({
        ok: !timedOut && !err,
        stdout: out.text,
        stderr: errOut.text || (err && !timedOut ? err.message : ''),
        durationMs,
        timedOut,
        truncated: stdout.length > cap(stdout) || stderr.length > cap(stderr) ? true : out.truncated || errOut.truncated,
        error,
      });
    };
    child.on('error', (err) => finish(false, err));
    child.on('close', (code) => {
      const timedOut = child.signalCode === 'SIGKILL';
      finish(timedOut, code === 0 ? undefined : undefined);
    });
  });
}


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

export async function startDevServer(command: string, port: number, hostPortEnv = true, hostWorkspace?: string): Promise<{ ok: boolean; error?: string; info?: DevServerInfo }> {
  const cmd = (command ?? '').trim();
  if (!cmd) return { ok: false, error: 'Empty command' };
  if (!isPortAllowed(port)) {
    return { ok: false, error: `Port must be between ${DEV_PORT_MIN} and ${DEV_PORT_MAX}` };
  }
  for (const re of SHELL_BLOCKED) {
    if (re.test(cmd)) return { ok: false, error: 'Blocked: this command could damage the host environment.' };
  }
  const effectiveCmd = stripSudo(cmd);

  await ensureWorkspace();
  const servers = await readDevServers();
  const existing = servers.get(port);
  if (existing && alive(existing.pid)) {
    return { ok: false, error: `Port ${port} already has a running dev server (pid ${existing.pid}). Stop it first or pick another port.` };
  }
  if (await portListening(port)) {
    return { ok: false, error: `Port ${port} is already in use by another process.` };
  }

  const child = spawn('bash', ['-c', effectiveCmd], {
    cwd: hostWorkspace ?? WORKSPACE_ROOT,
    detached: true,
    stdio: 'ignore',
    env: withVmEnv({ ...process.env, CI: '1', FORCE_COLOR: '0', PORT: String(port) }),
  });
  child.unref();

  const record: DevServerRecord = { pid: child.pid ?? 0, command: effectiveCmd, startedAt: new Date().toISOString() };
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
  source: 'upload' | 'youtube' | 'url' | 'workspace';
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
  workspacePath?: string;
  workspaceUserId?: string;
  maxFrames?: number;
}): Promise<VideoWatchResult> {
  const maxFrames = Math.min(Math.max(opts.maxFrames ?? 12, 4), 20);
  const url = (opts.url ?? '').trim();
  const isYoutube = /^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(url);

  // Fail FAST with a helpful message when ffmpeg is missing (e.g. runtimes
  // without the sandbox engine) instead of dying later on cryptic ffprobe
  // or empty-frame errors the user can't act on.
  const sourceHint: VideoWatchResult['source'] = opts.workspacePath && opts.workspaceUserId
    ? 'workspace'
    : opts.fileId
      ? 'upload'
      : isYoutube
        ? 'youtube'
        : 'url';
  if (!(await hasBinary('ffmpeg', ['-version']))) {
    return {
      frames: [],
      source: sourceHint,
      error: 'ffmpeg is not available in this environment — video analysis needs the K K Cloud VM runtime (ffmpeg + ffprobe preinstalled). Retry from the app with the native engine or the cloud VM active; the same video will process fine there.',
    };
  }

  await mkdir(VIDEO_DIR, { recursive: true });
  const srcPath = path.join(VIDEO_DIR, 'src.mp4');

  let transcript: string | undefined;
  let title: string | undefined;
  let source: VideoWatchResult['source'] = 'url';

  try {
    await import('fs/promises').then((m) => m.rm(srcPath, { force: true }));
  } catch { /* ignore */ }

  if (opts.workspacePath && opts.workspaceUserId) {
    // 0) Workspace file — copy from the user's VM file system
    source = 'workspace';
    const { vmReadFile } = await import('./vmfs');
    const row = await vmReadFile(opts.workspaceUserId, opts.workspacePath);
    if (!row.ok || row.content === undefined) return { frames: [], source, error: row.error ?? 'Workspace file not found' };
    try {
      const buf = row.binary ? Buffer.from(row.content, 'base64') : Buffer.from(row.content, 'utf8');
      await import('fs/promises').then((m) => m.writeFile(srcPath, buf));
    } catch (e) {
      return { frames: [], source, error: `Could not stage the workspace video: ${(e as Error).message.slice(0, 120)}` };
    }
    title = opts.workspacePath.split('/').pop() || 'workspace video';
  } else if (opts.fileId) {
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
    return { frames: [], source, error: 'Provide a video URL, a YouTube link, a fileId of an uploaded video, or a workspace path' };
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

  // Second strategy when direct seeks produced NOTHING: one selective pass
  // (-vf select, every K-th frame) — rescues rotated streams, sparse-keyframe
  // and odd-codec files where per-timestamp -ss seeking yields zero output.
  if (!frames.length && durationSec > 0) {
    const refFps = fps && fps > 0 ? fps : 25;
    const stepN = Math.max(1, Math.floor((refFps * durationSec) / maxFrames));
    const fb = await execCapture('ffmpeg', [
      '-y', '-i', srcPath,
      '-vf', `select=not(mod(n\\,${stepN})),scale=512:-2`,
      '-vsync', 'vfr', '-q:v', '5', path.join(VIDEO_DIR, 'fb-%02d.jpg'),
    ], WORKSPACE_ROOT, 120_000);
    if (!fb.err) {
      try {
        const { readdir: rd } = await import('fs/promises');
        const fbFiles = (await rd(VIDEO_DIR)).filter((f) => /^fb-\d+\.jpg$/.test(f)).sort();
        for (let i = 0; i < fbFiles.length && frames.length < maxFrames; i++) {
          const buf = await import('fs/promises').then((m) => m.readFile(path.join(VIDEO_DIR, fbFiles[i])));
          if (buf.byteLength > 0) {
            frames.push({ timestampSec: Math.round((i * stepN) / refFps), base64: buf.toString('base64') });
          }
        }
      } catch { /* ignore */ }
    }
  }

  // cleanup the source video (frames are what matter)
  try {
    await import('fs/promises').then((m) => m.rm(srcPath, { force: true }));
    const { readdir: rd } = await import('fs/promises');
    for (const f of await rd(VIDEO_DIR)) {
      if (/^(frame|fb)-\d+\.jpg$/.test(f)) {
        await import('fs/promises').then((m) => m.rm(path.join(VIDEO_DIR, f), { force: true }));
      }
    }
  } catch { /* ignore */ }

  if (!frames.length) {
    return { frames, source, title, durationSec, error: 'No frames could be extracted even with the fallback selective pass — unsupported codec or corrupt file' };
  }
  const warning = frames.length < maxFrames ? `Only ${frames.length}/${maxFrames} frames extracted` : undefined;
  return { title, durationSec, width, height, fps, frames, transcript, source, warning };
}

// ---------- Video editing (ffmpeg studio pipeline) ----------

export type VideoEditAction = 'edit' | 'concat' | 'gif' | 'extract_audio' | 'thumbnail' | 'info';

export interface VideoEditOptions {
  action: VideoEditAction;
  // sources (one of)
  fileId?: string;
  url?: string;
  path?: string;
  paths?: string[]; // for concat
  // timeline
  start?: number;
  end?: number;
  speed?: number; // 0.25 - 4
  reverse?: boolean;
  // geometry
  rotate?: number; // 0 | 90 | 180 | 270
  flip?: 'horizontal' | 'vertical';
  scaleWidth?: number;
  scaleHeight?: number;
  cropWidth?: number;
  cropHeight?: number;
  cropX?: number;
  cropY?: number;
  fps?: number;
  // look
  brightness?: number; // -1..1
  contrast?: number; // -100..100
  saturation?: number; // 0..3
  gamma?: number; // 0.1..10
  grayscale?: boolean;
  vintage?: boolean;
  sharpen?: boolean;
  softBlur?: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
  // audio
  mute?: boolean;
  volume?: number; // 0..2
  audioPath?: string; // workspace audio file to use as new soundtrack
  // text / watermark
  text?: string;
  textPosition?: 'top' | 'center' | 'bottom';
  textSize?: number;
  textColor?: string;
  watermarkPath?: string;
  watermarkOpacity?: number; // 0..1
  watermarkPosition?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
  // output
  outputName?: string;
  crf?: number; // 16-28, default 20
}

export interface VideoEditResult {
  ok: boolean;
  action: VideoEditAction;
  outputPath?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  fps?: number;
  durationSec?: number;
  command?: string;
  error?: string;
}

const EDIT_DIR = path.join(WORKSPACE_ROOT, '.video-edit');
const DEFAULT_FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const EDIT_TIMEOUT_MS = 600_000;

const MEDIA_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'mp3', 'wav', 'ogg', 'm4a', 'jpg', 'jpeg', 'png', 'gif', 'webp']);

function sanitizeWorkspaceRelPath(p: string): string | null {
  const rel = (p ?? '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!rel || rel.split('/').includes('..')) return null;
  const ext = rel.split('.').pop()?.toLowerCase() ?? '';
  if (!MEDIA_EXTS.has(ext)) return null;
  return rel;
}

function escapeDrawText(t: string): string {
  return t
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

function watermarkPosFilter(pos: VideoEditOptions['watermarkPosition']): string {
  switch (pos) {
    case 'top-left': return '10:10';
    case 'top-right': return 'W-w-10:10';
    case 'bottom-left': return '10:H-h-10';
    case 'center': return '(W-w)/2:(H-h)/2';
    default: return 'W-w-10:H-h-10'; // bottom-right
  }
}

/** Stages a single video source into `dest` (upload / YouTube / URL / workspace path). */
async function stageVideoSource(opts: { fileId?: string; url?: string; workspacePath?: string }, dest: string): Promise<string | null> {
  await mkdir(EDIT_DIR, { recursive: true });
  try {
    await import('fs/promises').then((m) => m.rm(dest, { force: true }));
  } catch { /* ignore */ }

  if (opts.fileId) {
    const { getStoredFile, resolveUploadPath } = await import('./files');
    const stored = await getStoredFile(opts.fileId);
    if (!stored) return 'Uploaded file not found';
    const abs = resolveUploadPath(stored);
    if (!abs) return 'Could not resolve the uploaded file path';
    try {
      await import('fs/promises').then((m) => m.copyFile(abs, dest));
    } catch (e) {
      return `Could not stage the uploaded video: ${(e as Error).message.slice(0, 140)}`;
    }
    return null;
  }

  const url = (opts.url ?? '').trim();
  if (url) {
    const isYoutube = /^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(url);
    if (isYoutube) {
      const dl = await ensureYoutubeDl();
      if (!dl.ok) return dl.error ?? 'yt-dlp unavailable';
      const ytdlpScript = `import sys, yt_dlp
url = sys.argv[1]
opts = {
    'quiet': True, 'noplaylist': True,
    'format': 'best[height<=720][ext=mp4]/best[height<=720]/best[ext=mp4]/best',
    'max_filesize': ${MAX_VIDEO_BYTES},
    'outtmpl': sys.argv[2],
}
with yt_dlp.YoutubeDL(opts) as ydl:
    ydl.download([url])
print('done')`;
      const res = await execCapture('python3', ['-c', ytdlpScript, url, path.join(EDIT_DIR, 'dl.%(ext)s')], WORKSPACE_ROOT, 420_000, {
        PYTHONPATH: PYLIBS_DIR, HOME: EDIT_DIR,
      });
      try {
        const { readdir: rd, rename: rn } = await import('fs/promises');
        const files = (await rd(EDIT_DIR)).filter((f) => /^dl\./.test(f) && !f.endsWith('.part'));
        if (!files.length) return `YouTube download failed: ${(res.stderr || res.err?.message || 'no file produced').slice(0, 200)}`;
        await rn(path.join(EDIT_DIR, files[0]), dest);
      } catch (e) {
        return `Could not locate the downloaded video: ${(e as Error).message.slice(0, 140)}`;
      }
      return null;
    }
    if (/^https?:\/\//i.test(url)) {
      const res = await execCapture('curl', ['-fsSL', '--max-filesize', String(MAX_VIDEO_BYTES), '--max-time', '300', '-o', dest, url], WORKSPACE_ROOT, 320_000);
      if (res.err) return `Video download failed: ${(res.stderr || res.err.message).slice(0, 200)}`;
      return null;
    }
    return 'Invalid URL';
  }

  if (opts.workspacePath) {
    const rel = sanitizeWorkspaceRelPath(opts.workspacePath);
    if (!rel) return 'Invalid or non-media workspace path';
    const abs = path.join(WORKSPACE_ROOT, rel);
    if (!existsSync(abs)) return `Workspace file not found: ${rel}`;
    try {
      await import('fs/promises').then((m) => m.copyFile(abs, dest));
    } catch (e) {
      return `Could not stage workspace video: ${(e as Error).message.slice(0, 140)}`;
    }
    return null;
  }

  return 'Provide a file_id, url, path (or paths for concat)';
}

async function probeVideo(file: string): Promise<{ width?: number; height?: number; fps?: number; durationSec?: number }> {
  const probe = await execCapture('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate:format=duration',
    '-of', 'json', file,
  ], WORKSPACE_ROOT, 60_000);
  try {
    const j = JSON.parse(probe.stdout || '{}');
    const rate = String(j.streams?.[0]?.r_frame_rate ?? '');
    let fps: number | undefined;
    if (/^\d+\/\d+$/.test(rate)) {
      const [a, b] = rate.split('/').map(Number);
      if (b > 0) fps = Math.round((a / b) * 100) / 100;
    }
    return {
      width: j.streams?.[0]?.width,
      height: j.streams?.[0]?.height,
      fps,
      durationSec: parseDuration(j.format?.duration),
    };
  } catch {
    return {};
  }
}

/**
 * Full ffmpeg editing pipeline for the agent's video studio.
 * Combines many operations into ONE re-encode pass where possible.
 */
export async function editVideo(opts: VideoEditOptions): Promise<VideoEditResult> {
  const action = opts.action ?? 'edit';
  const fail = (error: string): VideoEditResult => ({ ok: false, action, error });

  const ffmpegOk = await hasBinary('ffmpeg', ['-version']);
  if (!ffmpegOk) return fail('ffmpeg is not available in this environment (video editing requires the sandbox runtime)');

  // ---------- info ----------
  if (action === 'info') {
    const staged = path.join(EDIT_DIR, 'probe-src');
    const err = await stageVideoSource({ fileId: opts.fileId, url: opts.url, workspacePath: opts.path }, staged);
    if (err) return fail(err);
    const info = await probeVideo(staged);
    try {
      await import('fs/promises').then((m) => m.rm(staged, { force: true }));
    } catch { /* ignore */ }
    if (!info.durationSec) return fail('Could not probe the video — unsupported codec or corrupt file');
    return { ok: true, action, ...info, sizeBytes: existsSync(staged) ? (await stat(staged)).size : undefined };
  }

  // ---------- concat ----------
  const stamp = randomHex6();
  const baseName = ((opts.outputName ?? '').toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 50)) || 'edit';

  if (action === 'concat') {
    const list = (opts.paths ?? [opts.path]).filter(Boolean).map((p) => sanitizeWorkspaceRelPath(String(p))).filter(Boolean) as string[];
    if (list.length < 2) return fail('concat needs at least 2 workspace video paths in "paths"');
    const listFile = path.join(EDIT_DIR, 'concat.txt');
    const lines: string[] = [];
    for (const rel of list) {
      const abs = path.join(WORKSPACE_ROOT, rel);
      if (!existsSync(abs)) return fail(`Workspace file not found: ${rel}`);
      lines.push(`file '${abs.replace(/'/g, "'\\''")}'`);
    }
    await mkdir(EDIT_DIR, { recursive: true });
    await writeFile(listFile, lines.join('\n'), 'utf8');
    const outName = `videos/${baseName}-${stamp}.mp4`;
    const outAbs = path.join(WORKSPACE_ROOT, outName);
    await mkdir(path.dirname(outAbs), { recursive: true });
    const args = ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outAbs];
    const res = await execCapture('ffmpeg', args, WORKSPACE_ROOT, EDIT_TIMEOUT_MS);
    if (res.err || !existsSync(outAbs)) {
      return fail(`Concat failed: ${(res.stderr || res.err?.message || 'unknown error').slice(-400)}`);
    }
    const meta = await probeVideo(outAbs);
    return {
      ok: true, action, outputPath: outName,
      sizeBytes: (await stat(outAbs)).size, command: `ffmpeg ${args.join(' ')}`, ...meta,
    };
  }

  // ---------- single-source actions ----------
  const staged = path.join(EDIT_DIR, 'src.mp4');
  const stageErr = await stageVideoSource({ fileId: opts.fileId, url: opts.url, workspacePath: opts.path }, staged);
  if (stageErr) return fail(stageErr);
  const probe = await probeVideo(staged);

  // ---------- thumbnail ----------
  if (action === 'thumbnail') {
    const at = Math.min(
      Math.max(typeof opts.start === 'number' && opts.start > 0 ? opts.start : (probe.durationSec ?? 1) * 0.25, 0.1),
      Math.max((probe.durationSec ?? 1) - 0.2, 0.1),
    );
    const outName = `images/${baseName}-${stamp}.jpg`;
    const outAbs = path.join(WORKSPACE_ROOT, outName);
    await mkdir(path.dirname(outAbs), { recursive: true });
    const res = await execCapture('ffmpeg', ['-y', '-ss', at.toFixed(2), '-i', staged, '-frames:v', '1', '-q:v', '3', outAbs], WORKSPACE_ROOT, 120_000);
    if (res.err || !existsSync(outAbs)) return fail(`Thumbnail failed: ${(res.stderr || res.err?.message || 'unknown').slice(-300)}`);
    try { await import('fs/promises').then((m) => m.rm(staged, { force: true })); } catch { /* ignore */ }
    return { ok: true, action, outputPath: outName, sizeBytes: (await stat(outAbs)).size, ...probe };
  }

  // ---------- extract audio ----------
  if (action === 'extract_audio') {
    const outName = `audio/${baseName}-${stamp}.mp3`;
    const outAbs = path.join(WORKSPACE_ROOT, outName);
    await mkdir(path.dirname(outAbs), { recursive: true });
    const res = await execCapture('ffmpeg', ['-y', '-i', staged, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', outAbs], WORKSPACE_ROOT, EDIT_TIMEOUT_MS);
    if (res.err || !existsSync(outAbs)) return fail(`Audio extraction failed: ${(res.stderr || res.err?.message || 'unknown').slice(-300)}`);
    try { await import('fs/promises').then((m) => m.rm(staged, { force: true })); } catch { /* ignore */ }
    return { ok: true, action, outputPath: outName, sizeBytes: (await stat(outAbs)).size, durationSec: probe.durationSec };
  }

  // ---------- gif ----------
  if (action === 'gif') {
    const start = Math.max(opts.start ?? 0, 0);
    const dur = Math.min(Math.max((opts.end ?? Math.min((probe.durationSec ?? 5), start + 5)) - start, 0.5), 20);
    const fps = Math.min(Math.max(opts.fps ?? 12, 5), 24);
    const width = Math.min(Math.max(opts.scaleWidth ?? 480, 120), 1280);
    const outName = `videos/${baseName}-${stamp}.gif`;
    const outAbs = path.join(WORKSPACE_ROOT, outName);
    const palette = path.join(EDIT_DIR, 'palette.png');
    await mkdir(path.dirname(outAbs), { recursive: true });
    const p1 = await execCapture('ffmpeg', ['-y', '-ss', start.toFixed(2), '-t', dur.toFixed(2), '-i', staged, '-vf', `fps=${fps},scale=${width}:-2:flags=lanczos,palettegen=max_colors=128`, palette], WORKSPACE_ROOT, 300_000);
    if (p1.err) return fail(`GIF palette pass failed: ${(p1.stderr || p1.err?.message || 'unknown').slice(-300)}`);
    const p2 = await execCapture('ffmpeg', ['-y', '-ss', start.toFixed(2), '-t', dur.toFixed(2), '-i', staged, '-i', palette, '-lavfi', `fps=${fps},scale=${width}:-2:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3`, outAbs], WORKSPACE_ROOT, 300_000);
    if (p2.err || !existsSync(outAbs)) return fail(`GIF encode failed: ${(p2.stderr || p2.err?.message || 'unknown').slice(-300)}`);
    try { await import('fs/promises').then((m) => { m.rm(staged, { force: true }); m.rm(palette, { force: true }); }); } catch { /* ignore */ }
    return { ok: true, action, outputPath: outName, sizeBytes: (await stat(outAbs)).size };
  }

  // ---------- full edit pipeline ----------
  const filters: string[] = [];
  const inputArgs: string[] = [];
  const outputArgs: string[] = [];

  // trim
  const hasTrim = typeof opts.start === 'number' && opts.start > 0;
  const dur = typeof opts.end === 'number' && opts.end > (opts.start ?? 0) ? opts.end - (opts.start ?? 0) : undefined;
  if (hasTrim) inputArgs.push('-ss', String(Math.max(opts.start ?? 0, 0)));
  if (dur !== undefined && dur > 0) inputArgs.push('-t', String(dur));

  // rotation / flips
  const rotate = [90, 180, 270].includes(Number(opts.rotate)) ? Number(opts.rotate) : 0;
  if (rotate === 90) filters.push('transpose=1');
  if (rotate === 180) filters.push('transpose=1,transpose=1');
  if (rotate === 270) filters.push('transpose=2');
  if (opts.flip === 'horizontal') filters.push('hflip');
  if (opts.flip === 'vertical') filters.push('vflip');

  // crop before scale (so scale keeps the cropped aspect)
  if (opts.cropWidth && opts.cropHeight) {
    const x = Math.max(opts.cropX ?? 0, 0);
    const y = Math.max(opts.cropY ?? 0, 0);
    filters.push(`crop=${Math.round(opts.cropWidth)}:${Math.round(opts.cropHeight)}:${Math.round(x)}:${Math.round(y)}`);
  }

  // scale
  if (opts.scaleWidth || opts.scaleHeight) {
    if (opts.scaleWidth && opts.scaleHeight) filters.push(`scale=${Math.round(opts.scaleWidth)}:${Math.round(opts.scaleHeight)}`);
    else if (opts.scaleWidth) filters.push(`scale=${Math.round(opts.scaleWidth)}:-2`);
    else filters.push(`scale=-2:${Math.round(opts.scaleHeight ?? 720)}`);
  }

  // fps
  if (opts.fps && opts.fps >= 1 && opts.fps <= 120) filters.push(`fps=${opts.fps}`);

  // color grading
  const eqParts: string[] = [];
  if (typeof opts.brightness === 'number' && opts.brightness !== 0) eqParts.push(`brightness=${Math.min(Math.max(opts.brightness, -1), 1).toFixed(2)}`);
  if (typeof opts.contrast === 'number' && opts.contrast !== 0) eqParts.push(`contrast=${(1 + Math.min(Math.max(opts.contrast, -100), 100) / 100).toFixed(2)}`);
  if (typeof opts.saturation === 'number' && opts.saturation !== 1) eqParts.push(`saturation=${Math.min(Math.max(opts.saturation, 0), 3).toFixed(2)}`);
  if (typeof opts.gamma === 'number' && opts.gamma !== 1) eqParts.push(`gamma=${Math.min(Math.max(opts.gamma, 0.1), 10).toFixed(2)}`);
  if (eqParts.length) filters.push(`eq=${eqParts.join(':')}`);
  if (opts.grayscale) filters.push('hue=s=0');
  if (opts.vintage) filters.push('curves=r=0/0.86:g=0.03/0.9:b=0.08/0.82,vignette=PI/4,format=yuv420p');
  if (opts.sharpen) filters.push('unsharp=5:5:1.0:5:5:0.0');
  if (opts.softBlur) filters.push('gblur=sigma=6');

  // text overlay
  const text = (opts.text ?? '').trim();
  if (text) {
    const size = Math.min(Math.max(Math.round(opts.textSize ?? 42), 14), 200);
    const color = /^#[0-9a-fA-F]{6}$/.test(opts.textColor ?? '') ? (opts.textColor as string).replace('#', '0x') : 'white';
    const pos = opts.textPosition ?? 'bottom';
    const yExpr = pos === 'top' ? 'h*0.08' : pos === 'center' ? '(h-text_h)/2' : 'h-text_h-h*0.08';
    filters.push(`drawtext=fontfile=${DEFAULT_FONT}:text='${escapeDrawText(text.slice(0, 120))}':fontsize=${size}:fontcolor=${color}:borderw=3:bordercolor=black:x=(w-text_w)/2:y=${yExpr}`);
  }

  // fades (need duration; use probe duration minus trims as approximation)
  const effDur = dur ?? probe.durationSec;
  const fadeIn = Math.min(Math.max(opts.fadeInSec ?? 0, 0), 10);
  const fadeOut = Math.min(Math.max(opts.fadeOutSec ?? 0, 0), 10);
  if (fadeIn > 0 && effDur) filters.push(`fade=t=in:st=0:d=${fadeIn.toFixed(2)}`);
  if (fadeOut > 0 && effDur) {
    const outStart = Math.max((dur !== undefined ? dur : effDur) - fadeOut, 0);
    filters.push(`fade=t=out:st=${outStart.toFixed(2)}:d=${fadeOut.toFixed(2)}`);
  }

  // watermark overlay (second input)
  const wmRel = opts.watermarkPath ? sanitizeWorkspaceRelPath(opts.watermarkPath) : null;
  if (wmRel) {
    const wmAbs = path.join(WORKSPACE_ROOT, wmRel);
    if (!existsSync(wmAbs)) return fail(`Watermark image not found: ${wmRel}`);
  }

  // speed
  const speed = typeof opts.speed === 'number' && opts.speed > 0 ? Math.min(Math.max(opts.speed, 0.25), 4) : 1;
  const speedVideo = speed !== 1 ? `setpts=PTS/${speed}` : null;
  const audioFilters: string[] = [];
  if (speed !== 1) {
    // cascade atempo (each covers 0.5-2)
    let remaining = speed;
    while (remaining > 2.0) { audioFilters.push('atempo=2.0'); remaining /= 2.0; }
    while (remaining < 0.5) { audioFilters.push('atempo=0.5'); remaining /= 0.5; }
    audioFilters.push(`atempo=${remaining.toFixed(4)}`);
  }
  if (typeof opts.volume === 'number' && opts.volume !== 1 && !opts.mute) {
    audioFilters.push(`volume=${Math.min(Math.max(opts.volume, 0), 2).toFixed(2)}`);
  }

  const doReverse = opts.reverse === true;
  if (doReverse && (effDur ?? 0) > 180) return fail('reverse is limited to clips up to 3 minutes (memory)');
  if (doReverse) {
    if (speedVideo) filters.push(speedVideo);
    if (audioFilters.length) outputArgs.push('-af', `${audioFilters.join(',')},areverse`);
    else outputArgs.push('-af', 'areverse');
    filters.push('reverse');
  } else {
    if (speedVideo) filters.push(speedVideo);
    if (audioFilters.length) outputArgs.push('-af', audioFilters.join(','));
  }

  if (filters.length && !filters.some((f) => f.startsWith('format='))) filters.push('format=yuv420p');

  const outName = `videos/${baseName}-${stamp}.mp4`;
  const outAbs = path.join(WORKSPACE_ROOT, outName);
  await mkdir(path.dirname(outAbs), { recursive: true });
  const crf = Math.min(Math.max(Math.round(opts.crf ?? 20), 16), 28);

  const args: string[] = ['-y'];
  if (inputArgs.length) args.push(...inputArgs);
  args.push('-i', staged);
  let overlayActive = false;
  let complexLavfi = '';
  if (wmRel) {
    const opacity = Math.min(Math.max(opts.watermarkOpacity ?? 0.85, 0.05), 1);
    args.push('-i', path.join(WORKSPACE_ROOT, wmRel));
    const chain = filters.length ? `[0:v]${filters.join(',')}[base]` : null;
    const pos = watermarkPosFilter(opts.watermarkPosition);
    complexLavfi = chain
      ? `${chain};[base][1:v]scale2ref[main][wmk];[wmk]format=rgba,colorchannelmixer=aa=${opacity.toFixed(2)}[wm];[main][wm]overlay=${pos}:format=auto[vout]`
      : `[0:v][1:v]scale2ref[main][wmk];[wmk]format=rgba,colorchannelmixer=aa=${opacity.toFixed(2)}[wm];[main][wm]overlay=${pos}:format=auto[vout]`;
    args.push('-filter_complex', complexLavfi);
    overlayActive = true;
  } else if (filters.length) {
    args.push('-vf', filters.join(','));
  }

  // soundtrack replacement
  const audioRel = opts.audioPath ? sanitizeWorkspaceRelPath(opts.audioPath) : null;
  if (opts.mute && !audioRel) {
    outputArgs.push('-an');
  } else if (audioRel) {
    const audioAbs = path.join(WORKSPACE_ROOT, audioRel);
    if (!existsSync(audioAbs)) return fail(`Audio file not found: ${audioRel}`);
    args.push('-i', audioAbs);
    const audioIdx = wmRel ? '2' : '1';
    if (overlayActive) {
      outputArgs.push('-map', '[vout]', '-map', `${audioIdx}:a:0`, '-shortest');
    } else {
      outputArgs.push('-map', '0:v:0', '-map', `${audioIdx}:a:0`, '-shortest');
    }
  } else if (overlayActive) {
    outputArgs.push('-map', '[vout]', '-map', '0:a:0?');
  }

  if (!outputArgs.some((a) => a === '-c:v')) {
    outputArgs.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p');
  }
  if (!outputArgs.includes('-an')) {
    if (!outputArgs.some((a) => a === '-c:a')) outputArgs.push('-c:a', 'aac', '-b:a', '160k');
    outputArgs.push('-movflags', '+faststart');
  }
  args.push(...outputArgs, outAbs);

  const res = await execCapture('ffmpeg', args, WORKSPACE_ROOT, EDIT_TIMEOUT_MS);
  if (res.err || !existsSync(outAbs)) {
    return fail(`Edit failed: ${(res.stderr || res.err?.message || 'unknown error').slice(-500)}`);
  }
  const meta = await probeVideo(outAbs);
  try { await import('fs/promises').then((m) => m.rm(staged, { force: true })); } catch { /* ignore */ }
  return {
    ok: true,
    action: 'edit',
    outputPath: outName,
    sizeBytes: (await stat(outAbs)).size,
    command: `ffmpeg ${args.join(' ').slice(0, 800)}`,
    ...meta,
  };
}

function randomHex6(): string {
  return Math.random().toString(16).slice(2, 8);
}

// ---------- Keyframe → MP4 stitching (generate_video) + PDF page rendering (analyze_media) ----------

export interface StitchResult {
  ok: boolean;
  error?: string;
  outputPath?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  crossfaded?: boolean;
}

/**
 * Stitches a directory of keyframe JPEGs (frame001.jpg, frame002.jpg, ...)
 * into one MP4 — the ffmpeg half of the agent's generate_video tool.
 * Attempt 1: xfade crossfade chain (smooth cinematic transitions between the
 * keyframes, total duration ≈ the requested duration). Attempt 2 (fallback):
 * a plain image-sequence encode at a computed framerate, exactly the classic
 * `ffmpeg -framerate 2 -i frame%03d.jpg -c:v libx264 -pix_fmt yuv420p out.mp4`
 * pipeline. Both runs go through the SAME exec mechanism watchVideo/editVideo
 * use (ffmpeg executed by the sandbox runtime), and both scale/crop every
 * frame to one uniform size so mixed-size sources still stitch.
 */
export async function stitchKeyframeVideo(opts: {
  framesDir: string;
  outputPath: string;
  width?: number; // default 1152
  height?: number; // default 864
  durationSec?: number; // desired output duration (default frames/2)
}): Promise<StitchResult> {
  if (!(await hasBinary('ffmpeg', ['-version']))) {
    return {
      ok: false,
      error: 'ffmpeg is not available in this environment — video rendering requires the K K Cloud VM runtime (ffmpeg preinstalled). Nothing was stitched; the keyframes are still available as individual images.',
    };
  }
  const { readdir: rd } = await import('fs/promises');
  const frames = (await rd(opts.framesDir)).filter((f) => /^frame\d+\.(jpg|jpeg|png)$/i.test(f)).sort();
  if (!frames.length) return { ok: false, error: 'No keyframe images found to stitch' };

  const width = Math.min(Math.max(Math.round(opts.width ?? 1152), 256), 1920);
  const height = Math.min(Math.max(Math.round(opts.height ?? 864), 256), 1920);
  const w2 = width % 2 === 0 ? width : width - 1; // yuv420p needs even dims
  const h2 = height % 2 === 0 ? height : height - 1;
  const n = frames.length;
  const targetDur = Math.min(Math.max(opts.durationSec ?? n / 2, 2), 60);
  await mkdir(path.dirname(opts.outputPath), { recursive: true });
  const encodeArgs = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];

  // Attempt 1 — xfade crossfade chain (hold each frame, fade between frames).
  if (n > 1) {
    const fade = 0.8;
    const hold = (targetDur + (n - 1) * fade) / n; // total = n*hold - (n-1)*fade ≈ targetDur
    if (hold > fade) {
      const inputArgs: string[] = [];
      for (const f of frames) inputArgs.push('-loop', '1', '-t', hold.toFixed(2), '-i', path.join(opts.framesDir, f));
      const chains: string[] = [];
      for (let i = 0; i < n; i++) {
        chains.push(`[${i}:v]scale=${w2}:${h2}:force_original_aspect_ratio=increase,crop=${w2}:${h2},setsar=1,fps=30[v${i}]`);
      }
      let prev = '[v0]';
      for (let i = 1; i < n; i++) {
        const offset = i * (hold - fade);
        chains.push(`${prev}[v${i}]xfade=transition=fade:duration=${fade.toFixed(2)}:offset=${offset.toFixed(2)}[x${i}]`);
        prev = `[x${i}]`;
      }
      const args = ['-y', ...inputArgs, '-filter_complex', chains.join(';'), '-map', prev, ...encodeArgs, opts.outputPath];
      const res = await execCapture('ffmpeg', args, WORKSPACE_ROOT, EDIT_TIMEOUT_MS);
      if (!res.err && existsSync(opts.outputPath)) {
        const meta = await probeVideo(opts.outputPath);
        return { ok: true, outputPath: opts.outputPath, sizeBytes: (await stat(opts.outputPath)).size, crossfaded: true, ...meta };
      }
    }
  }

  // Attempt 2 — plain frame-sequence encode at a computed framerate.
  const framerate = Math.min(Math.max(n / targetDur, 0.5), 4);
  const args = [
    '-y', '-framerate', framerate.toFixed(3), '-i', path.join(opts.framesDir, 'frame%03d.jpg'),
    '-vf', `scale=${w2}:${h2}:force_original_aspect_ratio=increase,crop=${w2}:${h2}`,
    ...encodeArgs, opts.outputPath,
  ];
  const res2 = await execCapture('ffmpeg', args, WORKSPACE_ROOT, EDIT_TIMEOUT_MS);
  if (res2.err || !existsSync(opts.outputPath)) {
    return { ok: false, error: `ffmpeg could not stitch the keyframes: ${(res2.stderr || res2.err?.message || 'unknown error').slice(-400)}` };
  }
  const meta = await probeVideo(opts.outputPath);
  return { ok: true, outputPath: opts.outputPath, sizeBytes: (await stat(opts.outputPath)).size, ...meta };
}

export interface PdfPageRender {
  ok: boolean;
  error?: string;
  /** Rendered PNG pages, 1-based page index. */
  pages: { index: number; base64: string }[];
  /** Extracted text layer (pdftotext), when present. */
  text?: string;
  pageCount?: number;
}

/**
 * Renders the first pages of a PDF to PNGs (poppler pdftoppm) and extracts the
 * text layer (pdftotext). Vision models REJECT application/pdf uploads, so
 * analyze_media goes through this to actually SEE a PDF's pages.
 */
export async function renderPdfPages(pdf: Buffer, maxPages = 3): Promise<PdfPageRender> {
  const fail = (error: string): PdfPageRender => ({ ok: false, error, pages: [] });
  if (!pdf.byteLength) return fail('The PDF is empty (0 bytes)');
  if (!(await hasBinary('pdftoppm', ['-v']))) {
    return fail('pdftoppm (poppler-utils) is not available in this environment — PDF analysis needs the K K Cloud VM runtime. Ask the user to convert the PDF to PNG/JPG pages first, or analyze it as text with run_shell (pdftotext).');
  }
  const dir = path.join(os.tmpdir(), `kk-pdf-${randomHex6()}`);
  try {
    await mkdir(dir, { recursive: true });
    const src = path.join(dir, 'doc.pdf');
    await writeFile(src, pdf);
    await execCapture('pdftoppm', ['-png', '-r', '110', '-f', '1', '-l', String(Math.max(1, maxPages)), src, path.join(dir, 'page')], WORKSPACE_ROOT, 120_000);
    const { readdir: rd } = await import('fs/promises');
    const files = (await rd(dir)).filter((f) => /^page-?\d+\.png$/.test(f)).sort();
    const pages: { index: number; base64: string }[] = [];
    for (const f of files) {
      const m = f.match(/(\d+)\.png$/);
      if (!m) continue;
      const buf = await readFile(path.join(dir, f));
      if (buf.byteLength > 0) pages.push({ index: Number(m[1]), base64: buf.toString('base64') });
    }
    // Text layer — best-effort, adds searchable context alongside the vision pass.
    let text: string | undefined;
    const txt = await execCapture('pdftotext', ['-l', String(Math.max(1, maxPages)), src, '-'], WORKSPACE_ROOT, 60_000);
    const extracted = (txt.stdout || '').trim();
    if (extracted.length > 40) text = extracted;
    try {
      await rm(dir, { recursive: true, force: true });
    } catch { /* ignore */ }
    if (!pages.length) return fail('Could not render any PDF pages — the file may be corrupt, encrypted or image-less');
    return { ok: true, pages, text, pageCount: pages.length };
  } catch (e) {
    try { await rm(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    return fail(`PDF render failed: ${(e as Error).message.slice(0, 200)}`);
  }
}

export async function installPackages(
  ecosystem: 'npm' | 'pip',
  packages: string[],
  opts: { hostWorkspace?: string } = {},
): Promise<SandboxResult> {
  const pkgs = (packages || []).map((p) => p.trim()).filter(Boolean);
  if (!pkgs.length) return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'No packages specified' };
  if (pkgs.some((p) => !PKG_NAME_RE.test(p))) {
    return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Invalid package name' };
  }
  if (pkgs.length > 30) return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Too many packages (max 30 per call)' };

  const started = Date.now();
  await ensureWorkspace();

  // Full Linux VM — installs land in the user's own workspace inside the VM.
  if (linuxVmAvailable()) {
    const execDir = opts.hostWorkspace ?? WORKSPACE_ROOT;
    if (execDir !== WORKSPACE_ROOT) {
      await mkdir(execDir, { recursive: true });
      const pkgJsonPath = path.join(execDir, 'package.json');
      if (ecosystem === 'npm' && !existsSync(pkgJsonPath)) {
        await writeFile(pkgJsonPath, JSON.stringify({ name: 'agent-workspace', private: true }, null, 2), 'utf8');
      }
    }
    const cmd = ecosystem === 'npm'
      ? `npm install --no-audit --no-fund --silent ${pkgs.join(' ')}`
      : `python3 -m pip install --quiet --target /root/workspace/.pylibs ${pkgs.join(' ')}`;
    const res = await vmExecLinux(cmd, { hostWorkspace: execDir, timeoutMs: INSTALL_TIMEOUT_MS });
    return {
      ok: res.code === 0 && !res.timedOut,
      stdout: res.stdout.slice(-MAX_OUTPUT),
      stderr: res.stderr.slice(-MAX_OUTPUT),
      durationMs: Date.now() - started,
      error: res.timedOut ? 'Install timed out' : res.error,
    };
  }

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
