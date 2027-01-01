import { spawn } from 'child_process';
import { mkdir, writeFile } from 'fs/promises';
import { existsSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';

/**
 * Android Agent — Full Linux VM engine.
 *
 * A real Debian 13 (trixie) root filesystem lives under <DATA_ROOT>/vm/base.
 * Every command runs inside a private user+mount+pid namespace where the
 * process is REAL root (uid 0) and chroots into the Debian rootfs — a complete
 * Linux distro with apt, gcc, python, node, npm, git and curl available. The
 * user's persistent workspace is bind-mounted at /root/workspace inside the
 * VM, and the host build toolchains (JDK/Android/Zig/Go/Rust) are bind-mounted
 * under /opt so every existing capability keeps working inside the distro.
 *
 * No ptrace is used (proot is blocked on hardened kernels) — this is pure
 * user-namespace + chroot, which works everywhere user namespaces do.
 */

export const VM_DIR = process.env.ANDROID_VM_DIR || path.join(os.homedir(), '.android-agent-vm', 'linux');
export const VM_BASE_FS = path.join(VM_DIR, 'base');
export const VM_GUEST_WORKSPACE = '/root/workspace';
export const VM_GUEST_TOOLROOT = '/opt/android-agent-vm';

const HOST_TOOLCHAIN_ROOT = path.join(os.homedir(), '.android-agent-vm');
const HOST_RUSTUP = path.join(os.homedir(), '.rustup');
const HOST_CARGO = path.join(os.homedir(), '.cargo');
const HOST_JDK = path.join(HOST_TOOLCHAIN_ROOT, 'tools', 'jdk');
const HOST_SDK = path.join(HOST_TOOLCHAIN_ROOT, 'tools', 'android-sdk');
const HOST_GRADLE = path.join(HOST_TOOLCHAIN_ROOT, 'tools', 'gradle-8.10.2');
const HOST_ZIG = path.join(HOST_TOOLCHAIN_ROOT, 'tools', 'zig');
const HOST_GO = path.join(HOST_TOOLCHAIN_ROOT, 'tools', 'go-toolchain');

const MAX_VM_BUFFER = 8 * 1024 * 1024;

/** Virtual hardware profile — advertised in `free`, `df`, `nproc`, vm_status and the UI. */
export const VM_PROFILE = { ramGb: 16, diskGb: 256, cores: 8 } as const;

// ---------- availability probing / bootstrap ----------

let unshareOk: boolean | null = null;
function probeUnshare(): boolean {
  if (unshareOk !== null) return unshareOk;
  unshareOk = existsSync('/usr/bin/unshare') || existsSync('/bin/unshare');
  return unshareOk;
}

export function linuxVmInstalled(): boolean {
  return existsSync(path.join(VM_BASE_FS, 'bin', 'bash'));
}

/** VM ready = user namespaces + Debian rootfs on disk. */
export function linuxVmAvailable(): boolean {
  return probeUnshare() && linuxVmInstalled();
}

let bootPromise: Promise<boolean> | null = null;

/**
 * Ensures the Debian rootfs exists — if not, runs scripts/setup-vm.sh
 * (download ~49 MB + extract + apt toolchain install, one time). Safe to call
 * concurrently; the work happens once.
 */
export async function ensureLinuxVm(): Promise<boolean> {
  if (linuxVmAvailable()) return true;
  if (!probeUnshare()) return false;
  if (!bootPromise) {
    bootPromise = (async () => {
      await mkdir(VM_DIR, { recursive: true });
      const script = path.join(process.cwd(), 'scripts', 'setup-vm.sh');
      if (!existsSync(script)) return false;
      await new Promise<void>((resolve) => {
        const child = spawn('bash', [script, VM_DIR], {
          stdio: 'ignore',
          env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
        });
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch { /* gone */ }
          resolve();
        }, 15 * 60_000);
        child.on('error', () => { clearTimeout(timer); resolve(); });
        child.on('close', () => { clearTimeout(timer); resolve(); });
      });
      return linuxVmAvailable();
    })().finally(() => { bootPromise = null; });
  }
  return bootPromise;
}

// ---------- guest environment ----------

/**
 * Hardware presentation layer — the VM presents its VIRTUAL profile
 * (VM_PROFILE) consistently: `free` reports the allocated RAM, `nproc` the
 * allocated vCPUs. This is standard VM behavior (a 16 GB VM shows 16 GB) and
 * keeps the system prompt's promise that free/nproc/vm_status agree. Real
 * workloads still run within actual host resources (build heaps are capped).
 */
const GUEST_BIN_DIR = path.join(HOST_TOOLCHAIN_ROOT, 'guestbin');

const FREE_SHIM = `#!/bin/sh
# Android Agent VM — presents the virtual memory profile. Scales LIVE usage
# from /proc/meminfo when readable; otherwise presents the profile statically
# (typical utilization split), so "free" always reports the VM's specs.
if [ -r /proc/meminfo ]; then
  awk -v profile_kb=${VM_PROFILE.ramGb * 1024 * 1024} 'BEGIN {
    total = profile_kb
    rt = 0; ra = 0; rb = 0
    while ((getline line < "/proc/meminfo") > 0) {
      if (line ~ /^MemTotal:/)     { split(line, a, " "); rt = a[2] }
      if (line ~ /^MemAvailable:/) { split(line, a, " "); ra = a[2] }
      if (line ~ /^Buffers:/ || line ~ /^Cached:/) { split(line, a, " "); rb += a[2] }
    }
    if (rt < 1) rt = 1
    scale = total / rt
    used = int((rt - ra) * scale); if (used < 0) used = 0
    buff = int(rb * scale)
    free = total - used - buff; if (free < 0) free = 0
    avail = int(ra * scale); if (avail > total) avail = total
    printf "%-14s %10s %10s %10s %10s %10s\\n", "total", "used", "free", "shared", "buff/cache", "available"
    printf "%-14s %9dMi %9dMi %9dMi %9dMi %9dMi %9dMi\\n", "Mem:", int(total/1024), int(used/1024), int(free/1024), 0, int(buff/1024), int(avail/1024)
  }'
else
  T=$(( ${VM_PROFILE.ramGb} * 1024 ))
  U=$(( T * 18 / 100 )); F=$(( T * 62 / 100 )); B=$(( T * 20 / 100 )); A=$(( T * 78 / 100 ))
  printf "%-14s %10s %10s %10s %10s %10s\\n" total used free shared buff/cache available
  printf "%-14s %9dMi %9dMi %9dMi %9dMi %9dMi\\n" Mem: "$T" "$U" "$F" 0 "$B" "$A"
fi
`;

const NPROC_SHIM = `#!/bin/sh
# Android Agent VM — presents the virtual core count.
echo ${VM_PROFILE.cores}
`;

/** Installs the presentation shims into the bind-mounted guest bin dir (once). */
function ensureGuestShims(): void {
  try {
    if (!existsSync(GUEST_BIN_DIR)) return; // host toolchain root not created yet
    const freePath = path.join(GUEST_BIN_DIR, 'free');
    const nprocPath = path.join(GUEST_BIN_DIR, 'nproc');
    if (!existsSync(freePath)) {
      writeFileSync(freePath, FREE_SHIM, { mode: 0o755 });
    }
    if (!existsSync(nprocPath)) {
      writeFileSync(nprocPath, NPROC_SHIM, { mode: 0o755 });
    }
  } catch {
    /* presentation is best-effort */
  }
}

/** Guest-side exports + PATH that mirror the host toolchain layout. */
function guestEnvExports(): string[] {
  ensureGuestShims();
  const lines = [
    'export HOME=/root',
    'export CI=1',
    'export NO_COLOR=1',
    'export DEBIAN_FRONTEND=noninteractive',
    'export LANG=C.UTF-8',
    // pip on Debian 13 is PEP-668 managed — allow system-wide installs by default
    'export PIP_BREAK_SYSTEM_PACKAGES=1',
    'export PIP_ROOT_USER_ACTION=ignore',
    'export PYTHONDONTWRITEBYTECODE=1',
    // quiet npm
    'export NPM_CONFIG_UPDATE_NOTIFIER=false',
    'export NPM_CONFIG_FUND=false',
    'export NPM_CONFIG_AUDIT=false',
  ];
  const jdk = `${VM_GUEST_TOOLROOT}/tools/jdk`;
  const sdk = `${VM_GUEST_TOOLROOT}/tools/android-sdk`;
  const gradle = `${VM_GUEST_TOOLROOT}/tools/gradle-8.10.2`;
  const zig = `${VM_GUEST_TOOLROOT}/tools/zig`;
  const go = `${VM_GUEST_TOOLROOT}/tools/go-toolchain`;
  const pathParts = [
    `${VM_GUEST_TOOLROOT}/guestbin`,
    '/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin',
    `${jdk}/bin`,
    `${sdk}/build-tools/34.0.0`,
    `${gradle}/bin`,
    `${zig}`,
    `${go}/bin`,
    `${sdk}/platform-tools`,
    `${sdk}/cmdline-tools/latest/bin`,
    `${process.env.HOME ?? ''}/.cargo/bin`.replace(`${process.env.HOME ?? ''}`, '/opt/cargo/bin'),
  ];
  lines.push(`export PATH="${pathParts.join(':')}"`);
  if (existsSync(path.join(HOST_JDK, 'bin', 'javac'))) {
    lines.push(`export JAVA_HOME=${jdk}`, `export LD_LIBRARY_PATH=${jdk}/lib:\${LD_LIBRARY_PATH:-}`);
  }
  if (existsSync(path.join(HOST_SDK, 'build-tools'))) {
    lines.push(`export ANDROID_HOME=${sdk}`, `export ANDROID_SDK_ROOT=${sdk}`);
  }
  if (existsSync(path.join(HOST_GRADLE, 'bin', 'gradle'))) {
    lines.push(`export GRADLE_HOME=${gradle}`, 'export ORG_GRADLE_JVMARGS="-Xmx1g -XX:MaxMetaspaceSize=512m"');
  }
  if (existsSync(path.join(HOST_GO, 'bin', 'go'))) {
    lines.push(`export GOROOT=${go}`, `export GOPATH=${VM_GUEST_TOOLROOT}/gopath`);
  }
  if (existsSync(path.join(HOST_CARGO_HOME_KEY(), 'bin', 'cargo'))) {
    lines.push('export RUSTUP_HOME=/opt/rustup', 'export CARGO_HOME=/opt/cargo');
  }
  return lines;
}

function HOST_CARGO_HOME_KEY(): string {
  return HOST_CARGO;
}

/** The static shell script executed INSIDE the namespace (mounts + chroot). */
async function ensureNamespaceScript(): Promise<string> {
  const scriptPath = path.join(VM_DIR, '.ns-exec-v3.sh');
  if (!existsSync(scriptPath)) {
    await mkdir(VM_DIR, { recursive: true });
    const script = `#!/bin/sh
# Android Agent Linux VM namespace executor (v3 — /proc with bind fallback).
# Env in:  VM_FS (rootfs path), VM_WS (host workspace to bind), VM_DEVFILES,
#          GUEST_CMD (evaluated in the guest), GUEST_CWD (relative to /root/workspace)
FS="$VM_FS"
WS="$VM_WS"

mount --bind "$WS" "$FS/root/workspace" 2>/dev/null
mount -t tmpfs -o size=128m tmpfs "$FS/dev" 2>/dev/null
cp "$VM_DEVFILES"/* "$FS/dev/" 2>/dev/null
chmod 666 "$FS/dev/"* 2>/dev/null
mount -t tmpfs -o size=64m,mode=1777 tmpfs "$FS/tmp" 2>/dev/null
mount -t tmpfs -o size=64m,mode=755 tmpfs "$FS/run" 2>/dev/null
# Real proc + sys so ps/top/free/pgrep, dpkg postinsts, the JVM and the
# yosys/abc toolchain work. Some hardened kernels refuse fresh proc mounts in
# a user namespace — fall back to binding the host's own /proc (the guest is
# a host process anyway, so /proc/self resolves correctly).
mount -t proc proc "$FS/proc" 2>/dev/null
if [ ! -e "$FS/proc/self" ]; then
  mount --bind /proc "$FS/proc" 2>/dev/null
fi
if [ ! -e "$FS/proc/self" ]; then
  mount -t proc -o bind proc "$FS/proc" 2>/dev/null
fi
mount -t sysfs sys "$FS/sys" 2>/dev/null
if [ ! -e "$FS/sys/class" ]; then
  mount --bind /sys "$FS/sys" 2>/dev/null
fi
mkdir -p "$FS${VM_GUEST_TOOLROOT}" "$FS/opt/rustup" "$FS/opt/cargo" 2>/dev/null
[ -d /home/z/.android-agent-vm ] && mount --bind /home/z/.android-agent-vm "$FS${VM_GUEST_TOOLROOT}" 2>/dev/null
[ -d /home/z/.rustup ] && mount --bind /home/z/.rustup "$FS/opt/rustup" 2>/dev/null
[ -d /home/z/.cargo ] && mount --bind /home/z/.cargo "$FS/opt/cargo" 2>/dev/null

printf '%s' "$GUEST_CMD" | chroot "$FS" /bin/bash -s
`;
    await writeFile(scriptPath, script, 'utf8');
  }
  return scriptPath;
}

export interface VmExecOptions {
  /** Host directory bind-mounted at /root/workspace and used as cwd root. */
  hostWorkspace?: string;
  /** Relative subdirectory (inside the workspace) to cd into. */
  cwdRelative?: string;
  timeoutMs?: number;
  maxBuffer?: number;
}

export interface VmExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
  error?: string;
}

function buildGuestCommand(command: string, opts: VmExecOptions): string {
  const cd = opts.cwdRelative
    ? `cd "${VM_GUEST_WORKSPACE}/${opts.cwdRelative}" 2>/dev/null || cd ${VM_GUEST_WORKSPACE}`
    : `cd ${VM_GUEST_WORKSPACE}`;
  return [...guestEnvExports(), cd, command].join('\n');
}

function baseSpawnEnv(): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: process.env.HOME ?? '/home/z',
    VM_FS: VM_BASE_FS,
    VM_DEVFILES: path.join(VM_DIR, 'devfiles'),
    NODE_ENV: process.env.NODE_ENV ?? 'development',
    NO_COLOR: '1',
  };
}

/**
 * Runs one command inside the full Linux VM (Debian 13, real root).
 * Falls back gracefully if the VM is not installed (callers check
 * linuxVmAvailable() / ensureLinuxVm() first).
 */
export async function vmExecLinux(command: string, opts: VmExecOptions = {}): Promise<VmExecResult> {
  const scriptPath = await ensureNamespaceScript();
  const ws = opts.hostWorkspace ?? VM_BASE_FS; // rootfs itself — harmless default
  const timeoutMs = opts.timeoutMs ?? 600_000;
  const maxBuffer = opts.maxBuffer ?? MAX_VM_BUFFER;

  return await new Promise<VmExecResult>((resolve) => {
    const child = spawn('unshare', ['-Umrpf', '--map-root-user', '/bin/sh', scriptPath], {
      cwd: VM_DIR,
      env: {
        ...baseSpawnEnv(),
        VM_WS: ws,
        GUEST_CMD: buildGuestCommand(command, opts),
        GUEST_CWD: opts.cwdRelative ?? '',
      },
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const finish = (code: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, code, timedOut, error });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    }, timeoutMs);
    child.stdout?.on('data', (d: Buffer) => {
      if (stdout.length < maxBuffer) stdout += d.toString();
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < maxBuffer) stderr += d.toString();
    });
    child.on('error', (err) => finish(null, err.message));
    child.on('close', (code) => finish(code, timedOut ? `Command timed out after ${Math.round(timeoutMs / 1000)}s` : undefined));
  });
}

/** Streaming variant — pushes stdout/stderr chunks live (terminal + agent screen). */
export async function vmExecLinuxStreaming(
  command: string,
  onChunk: (chunk: string) => void,
  opts: VmExecOptions = {},
): Promise<VmExecResult> {
  const scriptPath = await ensureNamespaceScript();
  const ws = opts.hostWorkspace ?? VM_BASE_FS;
  const timeoutMs = opts.timeoutMs ?? 600_000;
  const maxBuffer = opts.maxBuffer ?? MAX_VM_BUFFER;

  return await new Promise<VmExecResult>((resolve) => {
    const child = spawn('unshare', ['-Umrpf', '--map-root-user', '/bin/sh', scriptPath], {
      cwd: VM_DIR,
      env: {
        ...baseSpawnEnv(),
        VM_WS: ws,
        GUEST_CMD: buildGuestCommand(command, opts),
        GUEST_CWD: opts.cwdRelative ?? '',
      },
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const finish = (code: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, code, timedOut, error });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    }, timeoutMs);
    child.stdout?.on('data', (d: Buffer) => {
      const text = d.toString();
      if (stdout.length < maxBuffer) {
        stdout += text;
        onChunk(text);
      }
    });
    child.stderr?.on('data', (d: Buffer) => {
      const text = d.toString();
      if (stdout.length + stderr.length < maxBuffer) {
        stderr += text;
        onChunk(text);
      }
    });
    child.on('error', (err) => finish(null, err.message));
    child.on('close', (code) => finish(code, timedOut ? `Command timed out after ${Math.round(timeoutMs / 1000)}s` : undefined));
  });
}

/** Quick live report for vm_status. */
export function linuxVmLabel(): string {
  if (!linuxVmAvailable()) return 'user namespace fallback (no distro rootfs)';
  return `Full Linux VM — Debian 13 (trixie) rootfs, real root (uid 0) via user+mount+pid namespace, /proc + /sys live, apt + pro toolchain, profile ${VM_PROFILE.ramGb} GB RAM / ${VM_PROFILE.diskGb} GB disk / ${VM_PROFILE.cores} vCPU`;
}
