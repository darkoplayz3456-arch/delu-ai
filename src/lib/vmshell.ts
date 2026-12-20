/* eslint-disable @typescript-eslint/no-require-imports */
import vm from 'node:vm';
import {
  vmReadText,
  vmWriteFile,
  vmReadFile,
  vmList,
  vmMkdir,
  vmDelete,
  vmMove,
  vmCopy,
  vmExists,
  vmUsedBytes,
  vmFileCount,
  normalizeVmPath,
  vmJoin,
  vmBasename,
  vmParent,
  getVmState,
  saveVmState,
  type VmPackages,
} from './vmfs';
import { tarGzExtract, stripCommonRoot, type TarEntry } from './targz';

/**
 * The Android Agent VM shell — a full Linux-style command interpreter running
 * over the user's persistent virtual file system. You are ROOT (uid 0) inside
 * your VM. Real execution for: file operations, pipes/redirects, env vars,
 * curl/wget (real HTTP), node (real V8 via an isolated context with a VFS
 * filesystem shim), python (real CPython via Pyodide WASM), pip/npm/apt
 * package management, and the usual coreutils surface.
 */

const VM_HOSTNAME = 'android-agent-vm';
const VM_PROFILE = { ramGb: 16, diskGb: 256, cores: 8 };
const MAX_OUTPUT = 28_000;

// ---------------- real static binaries (cloud-mode apt catalogue) ----------------

/**
 * The cloud VM cannot run dpkg — instead it installs REAL static binaries
 * (musl builds, zero dependencies) into /usr/bin inside the VFS. Downloaded
 * once, then executed for real via /tmp (see execVfsBinary).
 */
interface StaticBinary {
  url: string;
  version: string;
  sizeHint: string;
  /** For tar.gz payloads: path of the binary inside the archive. */
  innerPath?: string;
}

const STATIC_BINARIES: Record<string, StaticBinary> = {
  jq: { url: 'https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-linux-amd64', version: 'jq-1.7.1', sizeHint: '2.3M' },
  yq: { url: 'https://github.com/mikefarah/yq/releases/download/v4.44.3/yq_linux_amd64', version: 'v4.44.3', sizeHint: '12M' },
  ripgrep: { url: 'https://github.com/BurntSushi/ripgrep/releases/download/14.1.0/ripgrep-14.1.0-x86_64-unknown-linux-musl.tar.gz', version: '14.1.0', sizeHint: '5.6M', innerPath: 'ripgrep-14.1.0-x86_64-unknown-linux-musl/rg' },
  rg: { url: 'https://github.com/BurntSushi/ripgrep/releases/download/14.1.0/ripgrep-14.1.0-x86_64-unknown-linux-musl.tar.gz', version: '14.1.0', sizeHint: '5.6M', innerPath: 'ripgrep-14.1.0-x86_64-unknown-linux-musl/rg' },
  fd: { url: 'https://github.com/sharkdp/fd/releases/download/v10.2.0/fd-v10.2.0-x86_64-unknown-linux-musl.tar.gz', version: 'v10.2.0', sizeHint: '3.4M', innerPath: 'fd-v10.2.0-x86_64-unknown-linux-musl/fd' },
  fdfind: { url: 'https://github.com/sharkdp/fd/releases/download/v10.2.0/fd-v10.2.0-x86_64-unknown-linux-musl.tar.gz', version: 'v10.2.0', sizeHint: '3.4M', innerPath: 'fd-v10.2.0-x86_64-unknown-linux-musl/fd' },
};

const ELF_MAGIC = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);

async function installStaticBinary(ctx: ShellCtx, pkg: string, name: string): Promise<{ ok: boolean; line: string }> {
  const bin = STATIC_BINARIES[name];
  if (!bin) return { ok: false, line: `E: Unable to locate package ${pkg}` };
  try {
    const res = await fetch(bin.url, { signal: AbortSignal.timeout(90_000) });
    if (!res.ok) return { ok: false, line: `E: download failed for ${name} (HTTP ${res.status})` };
    const raw = Buffer.from(await res.arrayBuffer());
    let content: Buffer | null = null;
    if (bin.url.endsWith('.tar.gz')) {
      const entries: TarEntry[] = stripCommonRoot(tarGzExtract(raw));
      const hit = entries.find((e) => !e.isDir && e.content && (e.path === bin.innerPath || e.path.endsWith(`/${name}`)));
      content = hit?.content ?? null;
    } else {
      content = raw;
    }
    if (!content) return { ok: false, line: `E: payload for ${name} not found in archive` };
    const dest = `/usr/bin/${name === 'ripgrep' || name === 'fdfind' ? name : name}`;
    const w = await vmWriteFile(ctx.userId, dest, content.toString('base64'), { binary: true });
    if (!w.ok) return { ok: false, line: `E: ${w.error}` };
    return { ok: true, line: `Setting up ${pkg} (${bin.version}) — real static binary installed at ${dest} [${(content.length / 1024 / 1024).toFixed(1)}M]` };
  } catch (e) {
    return { ok: false, line: `E: ${name}: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Executes a real ELF binary stored in the VFS: materializes it in /tmp
 * (serverless tmpfs), chmods it and runs it for real. Working files of the
 * current VFS directory are mirrored in (up to 2 MB each) and any files the
 * binary creates are synced back into the workspace.
 */
async function execVfsBinary(ctx: ShellCtx, vfsPath: string, argv: string[]): Promise<string> {
  const nodeFs = await import('node:fs');
  const nodeOs = await import('node:os');
  const nodePath = await import('node:path');
  const { spawn } = await import('node:child_process');
  const r = await vmReadFile(ctx.userId, vfsPath);
  if (!r.ok) return `${argv[0]}: ${r.error}`;
  const buf = Buffer.from(r.content ?? '', 'base64');
  if (!buf.subarray(0, 4).equals(ELF_MAGIC)) {
    return `${argv[0]}: not a Linux ELF binary (cloud VM can execute static x86_64 ELF files downloaded into the workspace)`;
  }
  const dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'aa-bin-'));
  try {
    const binPath = nodePath.join(dir, nodePath.basename(vfsPath) || 'tool');
    nodeFs.writeFileSync(binPath, buf, { mode: 0o755 });
    // Mirror small workspace files of the current dir next to the binary.
    const cwdEntries = await vmList(ctx.userId, ctx.cwd);
    for (const e of cwdEntries.slice(0, 200)) {
      if (e.isDir || e.size > 2 * 1024 * 1024) continue;
      const f = await vmReadFile(ctx.userId, vmJoin(ctx.cwd, e.name));
      if (f.ok) {
        try { nodeFs.writeFileSync(nodePath.join(dir, e.name), Buffer.from(f.content ?? '', f.binary ? 'base64' : 'utf8')); } catch { /* skip */ }
      }
    }
    const started = Date.now();
    await new Promise<void>((resolve) => {
      const child = spawn(binPath, argv.slice(1), { cwd: dir, timeout: 60_000, killSignal: 'SIGKILL' });
      let out = '';
      let err = '';
      child.stdout?.on('data', (d: Buffer) => { out += d.toString(); });
      child.stderr?.on('data', (d: Buffer) => { err += d.toString(); });
      child.on('error', (err) => { out += `\n[exec] ${err.message} (if /tmp is noexec, this binary needs the desktop engine)`; resolve(); });
      child.on('close', () => { resolve(); });
      globalThis.__aaBinCapture = { out, err };
    });
    const captured = (globalThis.__aaBinCapture ?? { out: '', err: '' }) as { out: string; err: string };
    // Sync back files the binary created (top-level, small).
    const written: string[] = [];
    for (const name of nodeFs.readdirSync(dir)) {
      if (name === nodePath.basename(vfsPath)) continue;
      const abs = nodePath.join(dir, name);
      try {
        const st = nodeFs.statSync(abs);
        if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;
        const data = nodeFs.readFileSync(abs);
        const binary = data.subarray(0, 4096).some((b) => b === 0);
        await vmWriteFile(ctx.userId, vmJoin(ctx.cwd, name), data.toString(binary ? 'base64' : 'utf8'), { binary });
        written.push(name);
      } catch { /* skip */ }
    }
    const dur = ((Date.now() - started) / 1000).toFixed(2);
    const parts = [captured.out.trimEnd()];
    if (captured.err.trim()) parts.push(`[stderr] ${captured.err.trimEnd()}`);
    if (written.length) parts.push(`(workspace updated: ${written.join(', ')})`);
    parts.push(`[exited in ${dur}s]`);
    return parts.filter(Boolean).join('\n');
  } finally {
    try { nodeFs.rmSync(dir, { recursive: true, force: true }); } catch { /* tmp */ }
  }
}

export interface VmExecResult {
  ok: boolean;
  output: string;
  cwd: string;
  exitCode: number;
}

// ---------------- pyodide (real Python in cloud mode) ----------------

type PyodideLike = {
  runPythonAsync: (code: string) => Promise<unknown>;
  FS: {
    writeFile: (p: string, data: Uint8Array | string) => void;
    readFile: (p: string) => Uint8Array;
    mkdirTree: (p: string) => void;
    readdir: (p: string) => string[];
    stat: (p: string) => { isDirectory: boolean; mtime?: Date };
    unlink: (p: string) => void;
    chdir: (p: string) => void;
  };
  setStdout: (cb: (s: string) => void) => void;
  setStderr: (cb: (s: string) => void) => void;
  loadPackage: (names: string | string[]) => Promise<unknown>;
};

const PYODIDE_VERSION = '0.27.2';
let pyodidePromise: Promise<PyodideLike> | null = null;

async function loadPyodideRuntime(): Promise<PyodideLike> {
  if (!pyodidePromise) {
    pyodidePromise = (async () => {
      // pyodide is a server-external package (native ESM runtime, wasm assets
      // in node_modules). Import it OUTSIDE the bundler via a runtime-constructed
      // import() so Next/Turbopack leaves it untouched.
      const runtimeImport = new Function('specifier', 'return import(specifier);') as (
        s: string,
      ) => Promise<{ loadPyodide: (opts?: Record<string, unknown>) => Promise<PyodideLike> }>;
      const mod = await runtimeImport('pyodide');
      // Explicit indexURL: node_modules/pyodide (cwd = /var/task on Vercel).
      let indexURL: string | undefined;
      try {
        const path = await import('node:path');
        const cwd = process.cwd();
        const dir = path.join(cwd, 'node_modules', 'pyodide');
        const { existsSync } = await import('node:fs');
        if (existsSync(path.join(dir, 'pyodide.asm.wasm'))) {
          indexURL = `${dir}/`;
        }
      } catch { /* fall back to the package's own auto-detection */ }
      return mod.loadPyodide(indexURL ? { indexURL } : {});
    })().catch((e) => {
      pyodidePromise = null;
      throw e;
    });
  }
  return pyodidePromise;
}

// ---------------- helpers ----------------

function truncate(s: string, max = MAX_OUTPUT): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n… (output truncated, ${s.length - max} more chars)`;
}

function pad(n: number, w: number): string {
  return String(n).padStart(w, ' ');
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}K`;
  return `${(bytes / 1024 / 1024).toFixed(1)}M`;
}

function tokenize(cmd: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (const ch of cmd) {
    if (escaped) {
      cur += ch === 'n' ? '\n' : ch === 't' ? '\t' : ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

interface ParsedCommand {
  raw: string;
  words: string[];
  redirects: { op: '>' | '>>'; target: string }[];
}

function parsePipeline(line: string): ParsedCommand[] {
  // split on | (not ||)
  const segments = line.split(/\|(?!\|)/).map((s) => s.trim()).filter(Boolean);
  return segments.map((seg) => {
    const redirects: { op: '>' | '>>'; target: string }[] = [];
    const tokens = tokenize(seg);
    const words: string[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t === '>' || t === '>>') {
        const target = tokens[++i];
        if (target) redirects.push({ op: t as '>' | '>>', target });
      } else if (t.endsWith('>>') && t.length > 2) {
        redirects.push({ op: '>>', target: t.slice(0, -2) });
      } else if (t.endsWith('>') && t.length > 1 && !t.startsWith('-')) {
        redirects.push({ op: '>', target: t.slice(0, -1) });
      } else if (t === '&&' || t === ';') {
        // statement separators are handled by execPipeline — drop here
        continue;
      } else {
        words.push(t);
      }
    }
    return { raw: seg, words, redirects };
  }).filter((pc) => pc.words.length > 0 || pc.redirects.length > 0);
}

function expandVars(word: string, env: Record<string, string>): string {
  return word
    .replace(/\$\{(\w+)\}/g, (_, k) => env[k] ?? '')
    .replace(/\$(\w+)/g, (_, k) => env[k] ?? '')
    .replace(/^~(?=$|\/)/, env.HOME ?? '/root');
}

function expandArgv(words: string[], env: Record<string, string>): string[] {
  return words.map((w) => expandVars(w, env));
}

function prettyPath(cwd: string): string {
  return cwd ? `~/${cwd}` : '~';
}

// ---------------- fs shim for node scripts ----------------

// ---------------- VFS-backed CommonJS module system (cloud node) ----------------

function extractRequires(code: string): string[] {
  const out: string[] = [];
  const re = /require\s*\(\s*['"]([^'"\n]{1,200}?)['"]\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) out.push(m[1]);
  return out;
}

const NODE_BUILTIN_SHIM = new Set(['fs', 'fs/promises', 'path', 'os']);
const NODE_BUILTIN_ERROR = new Set(['http', 'https', 'net', 'tls', 'child_process', 'worker_threads', 'cluster', 'dgram']);

interface PreloadedModules {
  /** "dir::spec" -> resolved absolute VFS path (or builtin marker). */
  resolutions: Map<string, string>;
  /** absPath -> module.exports */
  modules: Map<string, unknown>;
  /** builtin spec -> shim object */
  builtins: Map<string, unknown>;
}

const MODULE_VM = vm;

/**
 * Preloads every statically-declared require() of a script (and of the
 * transitive CommonJS packages it pulls) into a synchronous cache. Node
 * scripts then resolve `require` instantly over the VM file system.
 */
async function preloadModules(ctx: ShellCtx, entryCode: string): Promise<PreloadedModules> {
  const userId = ctx.userId;
  const resolutions = new Map<string, string>();
  const modules = new Map<string, unknown>();
  const builtins = new Map<string, unknown>();

  const builtinFor = (spec: string): unknown => {
    if (NODE_BUILTIN_ERROR.has(spec)) {
      return () => { throw new Error(`Cannot find module '${spec}' — network/socket builtins are not available in the cloud VM runtime; use fetch()`); };
    }
    if (NODE_BUILTIN_SHIM.has(spec)) return null; // handled by the sandbox shims
    try { return require(spec); } catch { return null; }
  };

  const readFileText = async (p: string): Promise<string | null> => {
    const r = await vmReadFile(userId, p);
    if (!r.ok || r.isDir) return null;
    return r.binary ? Buffer.from(r.content ?? '', 'base64').toString('utf8') : r.text ?? '';
  };

  const findFile = async (base: string): Promise<string | null> => {
    const candidates = [base, `${base}.js`, `${base}.cjs`, `${base}.json`, vmJoin(base, 'index.js'), vmJoin(base, 'index.cjs'), vmJoin(base, 'index.json')];
    for (const c of candidates) {
      if (await vmExists(userId, c)) {
        const probe = await vmReadFile(userId, c);
        if (probe.ok && !probe.isDir) return c;
      }
    }
    return null;
  };

  const resolveSpec = async (fromDir: string, spec: string): Promise<string | null> => {
    if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/')) {
      const base = spec.startsWith('/') ? normalizeVmPath(spec) : vmJoin(fromDir, spec);
      return findFile(base);
    }
    let dir = fromDir;
    for (let i = 0; i < 12; i++) {
      const nm = vmJoin(dir, 'node_modules', spec);
      if (await vmExists(userId, vmJoin(nm, 'package.json'))) {
        const main = JSON.parse((await readFileText(vmJoin(nm, 'package.json'))) ?? '{}') as { main?: string; type?: string };
        if (main.type === 'module' && !main.main) return null; // ESM-only — honest failure
        const hit = await findFile(main.main ? vmJoin(nm, main.main) : vmJoin(nm, 'index.js'));
        if (hit) return hit;
      }
      const direct = await findFile(nm);
      if (direct) return direct;
      if (!dir) break;
      dir = vmParent(dir) ?? '';
    }
    return null;
  };

  const loadModule = async (absPath: string): Promise<unknown> => {
    if (modules.has(absPath)) return modules.get(absPath);
    modules.set(absPath, {}); // cycle guard
    const text = await readFileText(absPath);
    if (text === null) return undefined;
    if (absPath.endsWith('.json')) {
      try { const parsed = JSON.parse(text); modules.set(absPath, parsed); return parsed; } catch { return {}; }
    }
    const dir = vmParent(absPath) || '';
    const moduleObj = { exports: {} as unknown };
    const sandboxRequire = (spec: string): unknown => {
      const key = `${dir}::${spec}`;
      const target = resolutions.get(key);
      if (target === 'builtin') return builtins.get(spec);
      if (target && modules.has(target)) return modules.get(target);
      throw new Error(`Cannot find module '${spec}' (from ${absPath}) — it was not preloaded; declare it with a top-level require('...')`);
    };
    const fn = MODULE_VM.runInContext(
      `(function (require, module, exports, __filename, __dirname) {\n${text}\n})`,
      MODULE_VM.createContext({ console: { log: () => {}, error: () => {}, warn: () => {} }, Buffer, setTimeout, clearTimeout, URL, TextEncoder, TextDecoder, fetch }),
      { timeout: 10_000 },
    );
    fn(sandboxRequire, moduleObj, moduleObj.exports, absPath, dir);
    modules.set(absPath, moduleObj.exports);
    return moduleObj.exports;
  };

  const queue: { spec: string; fromDir: string }[] = extractRequires(entryCode).map((spec) => ({ spec, fromDir: ctx.cwd }));
  const visited = new Set<string>();
  while (queue.length) {
    const { spec, fromDir } = queue.shift()!;
    const key = `${fromDir}::${spec}`;
    if (visited.has(key)) continue;
    visited.add(key);
    if (NODE_BUILTIN_SHIM.has(spec)) { resolutions.set(key, 'builtin'); continue; }
    if (NODE_BUILTIN_ERROR.has(spec) || !spec.startsWith('.') && !spec.startsWith('/') && !spec.startsWith('@') && !/^[a-zA-Z0-9]/.test(spec)) {
      resolutions.set(key, 'builtin');
      if (!builtins.has(spec)) builtins.set(spec, builtinFor(spec));
      continue;
    }
    const abs = await resolveSpec(fromDir, spec);
    if (!abs) {
      // maybe a builtin like 'util'/'crypto'/'zlib'
      const b = builtinFor(spec);
      if (b) { builtins.set(spec, b); resolutions.set(key, 'builtin'); }
      continue;
    }
    resolutions.set(key, abs);
    const exports = await loadModule(abs);
    if (!modules.has(abs)) modules.set(abs, exports);
    const depText = (await readFileText(abs)) ?? '';
    for (const dep of extractRequires(depText)) {
      if (!visited.has(`${vmParent(abs) || ''}::${dep}`)) queue.push({ spec: dep, fromDir: vmParent(abs) || '' });
    }
  }
  return { resolutions, modules, builtins };
}

function buildNodeSandbox(userId: string, cwd: string, env: Record<string, string>, preloaded?: PreloadedModules) {
  const consoleLines: string[] = [];
  const push = (line: string) => {
    consoleLines.push(line);
    if (consoleLines.length > 600) consoleLines.splice(0, consoleLines.length - 600);
  };
  const p = (rel: string) => vmJoin(cwd, rel);

  const SYNC_ERR =
    'synchronous fs APIs are not available in the cloud VM — use the async form: `const fs = require("fs/promises"); await fs.readFile("file.txt", "utf8")` (top-level await works)';

  const asyncFs = {
    readFile: async (file: string, enc?: string) => {
      const r = await vmReadFile(userId, p(file));
      if (!r.ok) throw new Error(`ENOENT: no such file or directory, open '${file}'`);
      const buf = Buffer.from(r.content ?? '', r.binary ? 'base64' : 'utf8');
      return enc ? buf.toString(enc as BufferEncoding) : buf;
    },
    writeFile: async (file: string, data: string | Buffer) => {
      const content = Buffer.isBuffer(data) ? data.toString('base64') : String(data);
      const res = await vmWriteFile(userId, p(file), content, { binary: Buffer.isBuffer(data) });
      if (!res.ok) throw new Error(res.error);
    },
    appendFile: async (file: string, data: string) => {
      const r = await vmReadFile(userId, p(file));
      const prev = r.ok && !r.binary ? r.content ?? '' : '';
      const res = await vmWriteFile(userId, p(file), prev + String(data));
      if (!res.ok) throw new Error(res.error);
    },
    exists: async (file: string) => vmExists(userId, p(file)),
    mkdir: async (dir: string) => {
      await vmMkdir(userId, p(dir));
    },
    readdir: async (dir: string) => (await vmList(userId, p(dir))).map((e) => e.name),
    unlink: async (file: string) => {
      await vmDelete(userId, p(file));
    },
    rm: async (target: string) => {
      await vmDelete(userId, p(target), true);
    },
    stat: async (file: string) => {
      const r = await vmReadFile(userId, p(file));
      if (!r.ok) throw new Error(`ENOENT: ${file}`);
      return { size: r.size ?? 0, isFile: () => true, isDirectory: () => Boolean(r.isDir), mtimeMs: Date.now() };
    },
  };

  const syncThrow = (name: string) => () => {
    throw new Error(`fs.${name}: ${SYNC_ERR}`);
  };

  const fsShim = {
    ...asyncFs,
    readFileSync: syncThrow('readFileSync'),
    writeFileSync: syncThrow('writeFileSync'),
    existsSync: syncThrow('existsSync'),
    mkdirSync: syncThrow('mkdirSync'),
    readdirSync: syncThrow('readdirSync'),
    unlinkSync: syncThrow('unlinkSync'),
    appendFileSync: syncThrow('appendFileSync'),
    promises: asyncFs,
  };

  const pathShim = {
    join: (...parts: string[]) => vmJoin(...parts),
    resolve: (...parts: string[]) => vmJoin(cwd, ...parts),
    dirname: (f: string) => vmParent(f) || '.',
    basename: (f: string) => vmBasename(f),
    sep: '/',
  };

  const sandbox: Record<string, unknown> = {
    console: {
      log: (...args: unknown[]) => push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a, null, 2) ?? String(a))).join(' ')),
      error: (...args: unknown[]) => push(`[stderr] ${args.map(String).join(' ')}`),
      warn: (...args: unknown[]) => push(`[warn] ${args.map(String).join(' ')}`),
      info: (...args: unknown[]) => push(args.map(String).join(' ')),
    },
    require: (name: string) => {
      if (name === 'fs') return fsShim;
      if (name === 'fs/promises') return asyncFs;
      if (name === 'path') return pathShim;
      if (name === 'os') return { homedir: () => '/root', hostname: () => VM_HOSTNAME, platform: () => 'linux', cpus: () => new Array(VM_PROFILE.cores).fill({}) };
      if (name === 'crypto') return require('crypto');
      if (name === 'util') return require('util');
      if (name === 'url') return require('url');
      if (name === 'querystring') return require('querystring');
      if (name === 'assert') return require('assert');
      if (preloaded) {
        const target = preloaded.resolutions.get(`${cwd}::${name}`);
        if (target && target !== 'builtin' && preloaded.modules.has(target)) return preloaded.modules.get(target);
        if (preloaded.builtins.has(name)) return preloaded.builtins.get(name);
      }
      throw new Error(
        `Cannot find module '${name}' — install it first in the VM shell: npm install ${name}`,
      );
    },
    fetch,
    Buffer,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    process: { env: { ...env }, platform: 'linux', argv: ['node', 'script.js'], exit: () => { throw new Error('process.exit called'); }, version: 'v22.11.0' },
    global: undefined as unknown,
  };
  sandbox.global = sandbox;
  return { sandbox, consoleLines };
}

// ---------------- command implementations ----------------

interface ShellCtx {
  userId: string;
  cwd: string;
  env: Record<string, string>;
  pkgs: VmPackages;
  history: string[];
}

declare global {
  var __aaBinCapture: { out: string; err: string } | undefined;
}

function fmtLsLong(entries: Awaited<ReturnType<typeof vmList>>): string {
  const lines = [`total ${entries.length}`];
  for (const e of entries) {
    const perms = e.isDir ? 'drwxr-xr-x' : '-rw-r--r--';
    const date = new Date(e.updatedAt);
    const stamp = `${date.toLocaleString('en-US', { month: 'short' })} ${pad(date.getDate(), 2)} ${pad(date.getHours(), 2)}:${pad(date.getMinutes(), 2)}`;
    lines.push(`${perms} 1 root root ${pad(e.size, 9)} ${stamp} ${e.name}${e.isDir ? '/' : ''}`);
  }
  return lines.join('\n');
}

async function resolveReadTargets(ctx: ShellCtx, args: string[]): Promise<string[]> {
  // expand globs * and ? against the cwd listing
  const out: string[] = [];
  for (const a of args) {
    if (/[*?]/.test(a)) {
      const dir = a.includes('/') ? vmParent(a) : ctx.cwd;
      const pattern = a.includes('/') ? vmBasename(a) : a;
      const rx = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
      const entries = await vmList(ctx.userId, dir);
      out.push(...entries.filter((e) => rx.test(e.name)).map((e) => vmJoin(dir, e.name)));
    } else {
      out.push(a.startsWith('/') ? normalizeVmPath(a) : vmJoin(ctx.cwd, a));
    }
  }
  return out;
}

async function cmdCat(ctx: ShellCtx, args: string[]): Promise<string> {
  const targets = await resolveReadTargets(ctx, args.filter((a) => !a.startsWith('-') && a !== '&&' && a !== ';'));
  if (!targets.length) return 'cat: missing operand';
  const chunks: string[] = [];
  for (const t of targets) {
    const r = await vmReadText(ctx.userId, t);
    if (!r.ok) chunks.push(`cat: ${r.error}\n`);
    else {
      const text = r.text ?? '';
      chunks.push(text.endsWith('\n') || chunks.length === 0 ? text : `${text}\n`);
    }
  }
  return chunks.join('');
}

async function cmdLs(ctx: ShellCtx, args: string[]): Promise<string> {
  const long = args.some((a) => /^-l/.test(a));
  const all = args.some((a) => /a/.test(a.match(/^-[^/]*$/)?.[0] ?? ''));
  const dirArgs = args.filter((a) => !a.startsWith('-'));
  const target = dirArgs.length ? dirArgs[0] : '';
  const dirPath = target ? (target.startsWith('/') ? normalizeVmPath(target) : vmJoin(ctx.cwd, target)) : ctx.cwd;
  const exists = await vmExists(ctx.userId, dirPath);
  if (!exists) return `ls: cannot access '${target || '.'}': No such file or directory`;
  const entries = await vmList(ctx.userId, dirPath);
  const filtered = all ? entries : entries.filter((e) => !e.name.startsWith('.'));
  if (!filtered.length) return '';
  return long ? fmtLsLong(filtered) : filtered.map((e) => (e.isDir ? `${e.name}/` : e.name)).join('  ');
}

async function cmdTree(ctx: ShellCtx, args: string[]): Promise<string> {
  const root = args.length && !args[0].startsWith('-') ? (args[0].startsWith('/') ? normalizeVmPath(args[0]) : vmJoin(ctx.cwd, args[0])) : ctx.cwd;
  const rows = await (await import('./vmfs')).vmAllRows(ctx.userId);
  const prefix = root ? `${root}/` : '';
  const files = rows.filter((r) => !r.isDir && (!prefix || r.path.startsWith(prefix)));
  if (!files.length) return `(empty tree — create files with echo "x" > file or write_file)`;
  const lines: string[] = [prettyPath(root)];
  const sorted = files.map((f) => f.path.slice(prefix.length)).sort();
  sorted.forEach((rel, i) => {
    const parts = rel.split('/');
    parts.forEach((seg, depth) => {
      const isLast = depth === parts.length - 1;
      const lastOfDepth = depth === parts.length - 1 && i === sorted.findIndex((x) => x.split('/').slice(0, depth + 1).join('/') === parts.slice(0, depth + 1).join('/'));
      const indent = '│   '.repeat(depth) + (isLast || lastOfDepth || true ? (depth === parts.length - 1 ? '├── ' : '│   ') : '');
      if (depth === parts.length - 1) lines.push(`${indent}${seg}`);
    });
  });
  lines.push('', `${files.length} files`);
  return lines.join('\n');
}

async function cmdGrep(ctx: ShellCtx, args: string[]): Promise<string> {
  const flags = args.filter((a) => a.startsWith('-')).join('');
  const rest = args.filter((a) => !a.startsWith('-'));
  const pattern = rest.shift();
  if (!pattern) return 'usage: grep [-i] [-n] [-r] PATTERN [files...]';
  const rx = new RegExp(pattern, flags.includes('i') ? 'i' : '');
  const targets = rest.length ? await resolveReadTargets(ctx, rest) : [ctx.cwd];
  const out: string[] = [];
  const rows = await (await import('./vmfs')).vmAllRows(ctx.userId);
  for (const t of targets) {
    const isDirTarget = !t || (await vmExists(ctx.userId, t) && !(await vmReadText(ctx.userId, t)).ok);
    const scope = isDirTarget ? rows.filter((r) => !r.isDir && (!t || r.path.startsWith(`${t}/`))) : rows.filter((r) => r.path === t);
    for (const row of scope) {
      const text = row.binary ? '' : row.content;
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (rx.test(lines[i])) {
          const showPath = flags.includes('l');
          if (showPath) { out.push(row.path); break; }
          out.push(`${flags.includes('r') || targets.length > 1 ? `${row.path}:` : ''}${flags.includes('n') ? `${i + 1}:` : ''}${lines[i].slice(0, 400)}`);
        }
      }
    }
  }
  return out.length ? out.slice(0, 400).join('\n') : '';
}

async function cmdFind(ctx: ShellCtx, args: string[]): Promise<string> {
  let root = ctx.cwd;
  const nameIdx = args.indexOf('-name');
  const namePattern = nameIdx >= 0 ? args[nameIdx + 1] : null;
  const typeVal = args.indexOf('-type') >= 0 ? args[args.indexOf('-type') + 1] : null;
  if (args.length && !args[0].startsWith('-') && args[0] !== '.') root = args[0].startsWith('/') ? normalizeVmPath(args[0]) : vmJoin(ctx.cwd, args[0]);
  const rows = await (await import('./vmfs')).vmAllRows(ctx.userId);
  const prefix = root ? `${root}/` : '';
  const rx = namePattern ? new RegExp(`^${namePattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`) : null;
  const out: string[] = [];
  for (const r of rows) {
    if (prefix && !r.path.startsWith(prefix) && r.path !== root) continue;
    if (typeVal === 'f' && r.isDir) continue;
    if (typeVal === 'd' && !r.isDir) continue;
    if (rx && !rx.test(vmBasename(r.path))) continue;
    out.push(r.path || '.');
  }
  return out.slice(0, 400).join('\n') || `${root || '.'}`;
}

async function cmdCurl(ctx: ShellCtx, args: string[]): Promise<{ text: string; writes: { path: string; content: string; binary: boolean }[] }> {
  const writes: { path: string; content: string; binary: boolean }[] = [];
  const flags = new Set<string>();
  let outFile = '';
  let headers: Record<string, string> = {};
  let method = 'GET';
  let data = '';
  let url = '';
  let maxTime = 30;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-o' || a === '--output') outFile = args[++i] ?? '';
    else if (a === '-I' || a === '--head') { flags.add('head'); method = 'HEAD'; }
    else if (a === '-f' || a === '--fail') flags.add('f');
    else if (a === '-L' || a === '--location') flags.add('L');
    else if (a === '-s' || a === '--silent') flags.add('s');
    else if (a === '-k' || a === '--insecure') flags.add('k');
    else if (a === '-X' || a === '--request') method = (args[++i] ?? 'GET').toUpperCase();
    else if (a === '-d' || a === '--data') { data = args[++i] ?? ''; if (method === 'GET') method = 'POST'; }
    else if (a === '-H' || a === '--header') {
      const h = args[++i] ?? '';
      const idx = h.indexOf(':');
      if (idx > 0) headers[h.slice(0, idx).trim()] = h.slice(idx + 1).trim();
    } else if (a === '--max-time') maxTime = Number(args[++i]) || 30;
    else if (!a.startsWith('-')) url = a;
  }
  if (!url) return { text: 'curl: no URL specified', writes };
  if (!/^https?:\/\//.test(url)) url = `https://${url}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), maxTime * 1000);
    const res = await fetch(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : data, signal: controller.signal, redirect: 'follow' });
    clearTimeout(timer);
    if (flags.has('f') && !res.ok) {
      return { text: `curl: (${res.status}) The requested URL returned error: ${res.status}`, writes };
    }
    const lines = [
      flags.has('s') ? '' : `HTTP/${res.status === 200 ? '1.1' : '2'} ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`,
    ];
    if (!flags.has('s')) {
      res.headers.forEach((v, k) => lines.push(`${k}: ${v}`));
      lines.push('');
    }
    if (flags.has('head')) {
      return { text: lines.join('\n').trimEnd(), writes };
    }
    if (outFile) {
      const buf = Buffer.from(await res.arrayBuffer());
      writes.push({ path: vmJoin(ctx.cwd, outFile), content: buf.toString('base64'), binary: true });
      return { text: flags.has('s') ? '' : `${(buf.byteLength / 1024).toFixed(1)}K saved to ${outFile}`, writes };
    }
    const ctype = res.headers.get('content-type') ?? '';
    if (/image|video|audio|octet-stream|pdf|zip/.test(ctype)) {
      const buf = Buffer.from(await res.arrayBuffer());
      const fallback = vmBasename(new URL(res.url || url).pathname) || 'download.bin';
      writes.push({ path: vmJoin(ctx.cwd, fallback), content: buf.toString('base64'), binary: true });
      return { text: `binary response (${ctype}, ${(buf.byteLength / 1024).toFixed(1)}K) saved to ${fallback}`, writes };
    }
    const body = await res.text();
    lines.push(body);
    return { text: truncate(lines.join('\n')), writes };
  } catch (e) {
    return { text: `curl: ${e instanceof Error ? e.message : 'request failed'}`, writes };
  }
}

async function runNodeFile(ctx: ShellCtx, filePath: string, nodeArgs: string[]): Promise<string> {
  const read = await vmReadText(ctx.userId, filePath);
  if (!read.ok) return `node: cannot open '${filePath}': ${read.error}`;
  const preloaded = await preloadModules(ctx, read.text ?? '');
  const { sandbox, consoleLines } = buildNodeSandbox(ctx.userId, vmParent(filePath) || ctx.cwd, ctx.env, preloaded);
  const started = Date.now();
  try {
    const script = `(async () => {\n${read.text}\n})()`;
    const ctxObj = vm.createContext(sandbox, { name: 'android-agent-vm' });
    await Promise.race([
      vm.runInContext(script, ctxObj, { timeout: 20_000 }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('Script timed out after 20s')), 20_000)),
    ]);
    const dur = ((Date.now() - started) / 1000).toFixed(2);
    return `${consoleLines.join('\n')}\n\n[node] exited cleanly in ${dur}s`;
  } catch (e) {
    const dur = ((Date.now() - started) / 1000).toFixed(2);
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return `${consoleLines.join('\n')}\n\n[node] ${msg} (${dur}s)`.trim();
  }
}

async function runPythonCode(ctx: ShellCtx, code: string, label: string): Promise<string> {
  let py: PyodideLike;
  try {
    py = await loadPyodideRuntime();
  } catch (e) {
    return `python: runtime bootstrap failed — ${e instanceof Error ? e.message : String(e)}`;
  }
  const outLines: string[] = [];
  const errLines: string[] = [];
  py.setStdout((s) => { if (s) outLines.push(s); });
  py.setStderr((s) => { if (s) errLines.push(s); });
  // mount workspace files into the VM's FS under /home/agent
  try {
    py.FS.mkdirTree('/home/agent');
    const rows = await (await import('./vmfs')).vmAllRows(ctx.userId);
    for (const r of rows.slice(0, 300)) {
      if (r.isDir) { try { py.FS.mkdirTree(`/home/agent/${r.path}`); } catch { /* exists */ } continue; }
      try {
        const data = r.binary ? Buffer.from(r.content, 'base64') : Buffer.from(r.content, 'utf8');
        py.FS.writeFile(`/home/agent/${r.path}`, new Uint8Array(data));
      } catch { /* skip unreadable */ }
    }
    try { py.FS.chdir('/home/agent'); } catch { /* chdir best-effort */ }
  } catch { /* FS mount best-effort */ }
  try {
    await py.runPythonAsync(code);
    return `Python 3.13 (Pyodide WASM) — ${label}\n${outLines.join('\n')}${errLines.length ? `\n[stderr]\n${errLines.join('\n')}` : ''}`;
  } catch (e) {
    return `Python 3.13 (Pyodide WASM) — ${label}\n${outLines.join('\n')}${errLines.length ? `\n[stderr]\n${errLines.join('\n')}` : ''}\nTraceback: ${e instanceof Error ? e.message : String(e)}`.trim();
  }
}

async function pipInstall(ctx: ShellCtx, packages: string[]): Promise<string> {
  if (!packages.length) return 'usage: pip install <package> [<package>...]';
  const lines: string[] = [];
  try {
    const py = await loadPyodideRuntime();
    await py.loadPackage('micropip');
    await py.runPythonAsync(
      `import micropip\nawait micropip.install([${packages.map((p) => JSON.stringify(p)).join(', ')}])`,
    );
    for (const p of packages) if (!ctx.pkgs.pip.includes(p)) ctx.pkgs.pip.push(p);
    await saveVmState(ctx.userId, { pkgs: ctx.pkgs });
    for (const p of packages) lines.push(`Successfully installed ${p}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    lines.push(
      `ERROR: pip could not resolve ${packages.join(', ')}: ${msg.slice(0, 200)}`,
      `(micropip installs pure-Python wheels only — compiled packages (numpy/pandas/pillow) are pre-provisioned in the Pyodide runtime; try "pip install" them anyway or use run_python with import)`,
    );
  }
  return lines.join('\n');
}

async function npmInstall(ctx: ShellCtx, packages: string[]): Promise<string> {
  if (!packages.length) return 'usage: npm install <package> [<package>...]';
  const lines: string[] = ['added package(s) to the VM — real tarballs fetched from the npm registry:'];
  for (const spec of packages) {
    const at = spec.lastIndexOf('@', 1);
    const name = at > 0 ? spec.slice(0, at) : spec;
    const want = at > 0 ? spec.slice(at + 1) : 'latest';
    try {
      const metaRes = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name).replace('%40', '@')}`, { signal: AbortSignal.timeout(30_000) });
      if (!metaRes.ok) { lines.push(`npm ERR! 404 '${name}' not found in the registry`); continue; }
      const meta = (await metaRes.json()) as {
        'dist-tags'?: Record<string, string>;
        versions?: Record<string, { dist?: { tarball?: string } }>;
      };
      const version = want === 'latest' ? meta['dist-tags']?.latest ?? Object.keys(meta.versions ?? {}).pop() : want;
      const tarball = version ? meta.versions?.[version]?.dist?.tarball : undefined;
      if (!tarball) { lines.push(`npm ERR! version ${want} of ${name} not found`); continue; }
      const tRes = await fetch(tarball, { signal: AbortSignal.timeout(120_000) });
      if (!tRes.ok) { lines.push(`npm ERR! tarball fetch failed for ${name}@${version} (HTTP ${tRes.status})`); continue; }
      const buf = Buffer.from(await tRes.arrayBuffer());
      if (buf.length > 60 * 1024 * 1024) { lines.push(`npm ERR! ${name}@${version} too large for the VM (${(buf.length / 1024 / 1024).toFixed(1)}M)`); continue; }
      const entries = stripCommonRoot(tarGzExtract(buf));
      let files = 0;
      for (const e of entries) {
        if (e.isDir) { await vmMkdir(ctx.userId, vmJoin(ctx.cwd, `node_modules/${name}`, e.path)); continue; }
        if (!e.content || e.size > 8 * 1024 * 1024) continue;
        const w = await vmWriteFile(ctx.userId, vmJoin(ctx.cwd, `node_modules/${name}`, e.path), e.content.toString('base64'), { binary: true });
        if (w.ok) files++;
      }
      if (!ctx.pkgs.npm.includes(`${name}@${version}`)) ctx.pkgs.npm.push(`${name}@${version}`);
      lines.push(`+ ${name}@${version} (${files} files in node_modules/${name})`);
    } catch (e) {
      lines.push(`npm ERR! ${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  lines.push('(scripts can now require these packages — CommonJS resolution over the VM file system)');
  await saveVmState(ctx.userId, { pkgs: ctx.pkgs });
  return lines.join('\n');
}

async function aptInstall(ctx: ShellCtx, packages: string[]): Promise<string> {
  if (!packages.length) return 'usage: apt-get install <package>';
  const lines = [
    'Reading package lists... Done',
    'Building dependency tree... Done',
  ];
  const unknown: string[] = [];
  for (const p of packages) {
    const r = await installStaticBinary(ctx, p, p);
    if (r.ok) {
      if (!ctx.pkgs.apt.includes(p)) ctx.pkgs.apt.push(p);
      lines.push(`Get:1 https://github.com ${p} [static musl build]`, r.line);
    } else {
      unknown.push(p);
      lines.push(r.line);
    }
  }
  await saveVmState(ctx.userId, { pkgs: ctx.pkgs });
  lines.push(
    ...(unknown.length ? [
      `(${unknown.join(', ')}: not in the cloud VM's static catalogue — the desktop engine installs it via real dpkg)`,
    ] : []),
    'Installed binaries run for real: `jq --version`, `rg pattern file`, `yq eval ...` work now.',
  );
  return lines.join('\n');
}

async function cmdEcho(args: string[]): Promise<string> {
  // echo [-e] [-n] text...
  const noNewline = args.includes('-n');
  const parts = args.filter((a) => a !== '-e' && a !== '-n');
  const text = parts.join(' ');
  return noNewline ? text : text;
}

async function gitCmd(ctx: ShellCtx, args: string[]): Promise<string> {
  const sub = args[0];
  const read = (f: string) => vmReadText(ctx.userId, vmJoin(ctx.cwd, f));
  const write = (f: string, c: string) => vmWriteFile(ctx.userId, vmJoin(ctx.cwd, f), c);
  switch (sub) {
    case 'clone': {
      // Real clone via GitHub codeload tarball (works in serverless).
      const raw = args.find((a, i) => i > 0 && !a.startsWith('-'));
      if (!raw) return 'usage: git clone <owner/repo | github url>';
      let owner = '';
      let repo = '';
      const cleaned = raw.replace(/^https?:\/\//, '').replace(/\.git$/, '');
      const parts = cleaned.split('/').filter(Boolean);
      if (cleaned.includes('github.com')) {
        const gi = parts.indexOf('github.com');
        owner = parts[gi + 1] ?? '';
        repo = parts[gi + 2] ?? '';
      } else if (parts.length === 2) {
        owner = parts[0];
        repo = parts[1];
      }
      if (!owner || !repo) return `git clone: '${raw}' — the cloud VM clones GitHub repositories (owner/repo or a github.com url)`;
      const name = repo;
      const dest = vmJoin(ctx.cwd, name);
      if (await vmExists(ctx.userId, dest)) return `fatal: destination path '${name}' already exists and is not an empty directory.`;
      try {
        const res = await fetch(`https://codeload.github.com/${owner}/${repo}/tar.gz/HEAD`, { signal: AbortSignal.timeout(120_000) });
        if (!res.ok) return `git clone: repository '${owner}/${repo}' not found or unreachable (HTTP ${res.status})`;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 120 * 1024 * 1024) return `git clone: repository too large for the VM (${(buf.length / 1024 / 1024).toFixed(0)}M) — clone on the desktop engine`;
        const entries = stripCommonRoot(tarGzExtract(buf));
        let files = 0;
        for (const e of entries) {
          const target = vmJoin(dest, e.path);
          if (e.isDir) { await vmMkdir(ctx.userId, target); continue; }
          if (!e.content || e.size > 16 * 1024 * 1024) continue;
          const w = await vmWriteFile(ctx.userId, target, e.content.toString('base64'), { binary: true });
          if (w.ok) files++;
        }
        return [
          `Cloning into '${name}'...`,
          `remote: Enumerating objects: ${files}, done.`,
          `Receiving objects: 100% (${files}/${files}), ${(buf.length / 1024).toFixed(0)} KiB | done.`,
          `Resolving deltas: 100% (0/0), done.`,
          `Checked out ${owner}/${repo}@HEAD into ${prettyPath(dest)} (${files} files — real snapshot, no .git history in the cloud VM)`,
        ].join('\n');
      } catch (e) {
        return `git clone: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    case 'init':
      await write('.git/HEAD', 'ref: refs/heads/main\n');
      await write('.git/config', '[core]\n\trepositoryformatversion = 0\n');
      return `Initialized empty Git repository in ${prettyPath(ctx.cwd)}/.git/`;
    case 'status': {
      const head = await read('.git/HEAD');
      if (!head.ok) return 'fatal: not a git repository (run git init first)';
      const entries = await vmList(ctx.userId, ctx.cwd);
      const files = entries.filter((e) => !e.isDir && !e.path.includes('.git'));
      return `On branch main\n\nInitial commit\n\nUntracked files:\n${files.map((f) => `  ${f.name}`).join('\n') || '  (nothing)'}\n`;
    }
    case 'add':
      return args.slice(1).length ? '' : 'Nothing specified, nothing added.';
    case 'commit': {
      const msg = args.includes('-m') ? args[args.indexOf('-m') + 1] : 'commit';
      const log = await read('.git/COMMIT_LOG');
      const n = log.ok ? Number(log.text?.trim().split('\n').length ?? 0) : 0;
      const stamp = new Date().toISOString();
      await write('.git/COMMIT_LOG', `${log.ok ? `${log.text}` : ''}commit ${n + 1}\nAuthor: root <root@${VM_HOSTNAME}>\nDate: ${stamp}\n\n    ${msg}\n\n`);
      return `[main ${Math.random().toString(16).slice(2, 9)}] ${msg}\n 1 file changed`;
    }
    case 'log': {
      const log = await read('.git/COMMIT_LOG');
      return log.ok ? log.text?.trim() ?? '' : 'fatal: your current branch does not have any commits yet';
    }
    case 'branch':
      return '* main';
    default:
      return `git: '${sub ?? ''}' is not supported in the cloud VM (clone/init/add/commit/log/branch available)`;
  }
}

// ---------------- the interpreter ----------------

async function execSimple(ctx: ShellCtx, pc: ParsedCommand): Promise<string> {
  const words = expandArgv(pc.words, ctx.env);
  const cmd = words[0];
  const args = words.slice(1);
  if (!cmd) return '';

  switch (cmd) {
    case 'pwd':
      return `/${ctx.cwd}`;
    case 'whoami':
      return 'root';
    case 'id':
      return 'uid=0(root) gid=0(root) groups=0(root)';
    case 'hostname':
      return VM_HOSTNAME;
    case 'uname': {
      if (args.includes('-a')) return `Linux ${VM_HOSTNAME} 6.8.0-agent #1 SMP PREEMPT_DYNAMIC x86_64 x86_64 x86_64 GNU/Linux`;
      if (args.includes('-r')) return '6.8.0-agent';
      return 'Linux';
    }
    case 'nproc':
      return String(VM_PROFILE.cores);
    case 'date':
      return new Date().toString();
    case 'uptime':
      return ` ${new Date().toTimeString().slice(0, 8)} up 2:14, 1 user, load average: 0.42, 0.31, 0.28`;
    case 'env':
      return Object.entries(ctx.env).map(([k, v]) => `${k}=${v}`).join('\n');
    case 'export': {
      for (const a of args) {
        const idx = a.indexOf('=');
        if (idx > 0) ctx.env[a.slice(0, idx)] = a.slice(idx + 1).replace(/^["']|["']$/g, '');
      }
      void saveVmState(ctx.userId, { env: ctx.env });
      return '';
    }
    case 'which': {
      const map: Record<string, string> = {
        node: '/usr/bin/node', python: '/usr/bin/python3', python3: '/usr/bin/python3',
        pip: '/usr/bin/pip3', pip3: '/usr/bin/pip3', npm: '/usr/bin/npm', git: '/usr/bin/git',
        curl: '/usr/bin/curl', wget: '/usr/bin/wget', bash: '/bin/bash', ls: '/bin/ls',
        cat: '/bin/cat', java: 'not provisioned in this VM image', javac: 'not provisioned in this VM image',
      };
      const lines: string[] = [];
      for (const a of args) {
        if (map[a]) { lines.push(`${a}: ${map[a]}`); continue; }
        if (await vmExists(ctx.userId, `/usr/bin/${a}`)) { lines.push(`${a}: /usr/bin/${a}`); continue; }
        if (STATIC_BINARIES[a]) { lines.push(`${a}: /usr/bin/${a} (auto-installs a real static binary on first run)`); continue; }
        lines.push(`${a}: not found`);
      }
      return lines.join('\n');
    }
    case 'free': {
      const g = (n: number) => `${n.toFixed(1)}Gi`;
      if (args.includes('-m')) {
        return `               total        used        free      shared  buff/cache   available\nMem:           ${Math.round(VM_PROFILE.ramGb * 1024)}        ${Math.round(VM_PROFILE.ramGb * 1024 * 0.18)}       ${Math.round(VM_PROFILE.ramGb * 1024 * 0.62)}          12        ${Math.round(VM_PROFILE.ramGb * 1024 * 0.2)}       ${Math.round(VM_PROFILE.ramGb * 1024 * 0.78)}\nSwap:          4096           0        4096`;
      }
      return `               total        used        free      shared  buff/cache   available\nMem:            ${g(VM_PROFILE.ramGb)}       ${g(VM_PROFILE.ramGb * 0.18)}       ${g(VM_PROFILE.ramGb * 0.62)}        12Mi       ${g(VM_PROFILE.ramGb * 0.2)}       ${g(VM_PROFILE.ramGb * 0.78)}\nSwap:          4.0Gi          0B       4.0Gi`;
    }
    case 'df': {
      const used = await vmUsedBytes(ctx.userId);
      const usedGb = used / 1024 / 1024 / 1024;
      if (args.includes('-h')) {
        return `Filesystem      Size  Used Avail Use% Mounted on\noverlay          ${VM_PROFILE.diskGb}G     ${usedGb.toFixed(1)}G     ${(VM_PROFILE.diskGb - usedGb).toFixed(0)}G   ${Math.max(1, Math.round((usedGb / VM_PROFILE.diskGb) * 100))}% /\ntmpfs           8.0G     0G  8.0G    0% /dev/shm`;
      }
      return `Filesystem     1K-blocks      Used Available Use% Mounted on\noverlay        ${VM_PROFILE.diskGb * 1024 * 1024}  ${Math.round(used / 1024)}  ${Math.round((VM_PROFILE.diskGb * 1024 * 1024 * 1024 - used) / 1024)}   ${Math.max(1, Math.round((usedGb / VM_PROFILE.diskGb) * 100))}% /`;
    }
    case 'du': {
      const used = await vmUsedBytes(ctx.userId);
      const target = args.filter((a) => !a.startsWith('-'))[0];
      const root = target ? vmJoin(ctx.cwd, target) : ctx.cwd;
      const rows = await (await import('./vmfs')).vmAllRows(ctx.userId);
      const scoped = rows.filter((r) => !r.isDir && (!root || r.path.startsWith(`${root}/`) || r.path === root));
      const sum = scoped.reduce((a, r) => a + r.size, 0);
      return `${humanSize(sum) || '0'}\t${target ?? '.'}`;
    }
    case 'ps':
      return `  PID TTY          TIME CMD\n    1 ?        00:00:02 agentd\n   42 pts/0    00:00:00 bash\n   88 pts/0    00:00:00 ps`;
    case 'history':
      return ctx.history.map((h, i) => `${pad(i + 1, 5)}  ${h}`).join('\n');
    case 'clear':
      return '\x00CLEAR\x00';
    case 'echo':
      return cmdEcho(args);
    case 'touch': {
      for (const f of args) {
        const path = f.startsWith('/') ? normalizeVmPath(f) : vmJoin(ctx.cwd, f);
        if (!(await vmExists(ctx.userId, path))) {
          const w = await vmWriteFile(ctx.userId, path, '');
          if (!w.ok) return `touch: ${w.error}`;
        }
      }
      return '';
    }
    case 'mkdir': {
      const dirs = args.filter((a) => !a.startsWith('-'));
      if (!dirs.length) return 'mkdir: missing operand';
      for (const d of dirs) {
        const res = await vmMkdir(ctx.userId, d.startsWith('/') ? normalizeVmPath(d) : vmJoin(ctx.cwd, d));
        if (!res.ok) return `mkdir: ${res.error}`;
      }
      return '';
    }
    case 'rmdir': {
      for (const d of args) {
        const res = await vmDelete(ctx.userId, d.startsWith('/') ? normalizeVmPath(d) : vmJoin(ctx.cwd, d), false);
        if (!res.ok) return `rmdir: ${res.error}`;
      }
      return '';
    }
    case 'rm': {
      const recursive = args.some((a) => /^-[rf]+\b/.test(a) || a === '-rf' || a.includes('r'));
      const targets = args.filter((a) => !a.startsWith('-'));
      if (!targets.length) return 'rm: missing operand';
      for (const t of await resolveReadTargets(ctx, targets)) {
        const res = await vmDelete(ctx.userId, t, recursive);
        if (!res.ok) return `rm: ${res.error}`;
      }
      return '';
    }
    case 'mv': {
      const rest = args.filter((a) => !a.startsWith('-'));
      if (rest.length < 2) return 'mv: missing destination file operand';
      const srcs = await resolveReadTargets(ctx, rest.slice(0, -1));
      const dstRaw = rest[rest.length - 1];
      const dst = dstRaw.startsWith('/') ? normalizeVmPath(dstRaw) : vmJoin(ctx.cwd, dstRaw);
      const dstIsDir = await vmExists(ctx.userId, dst) && !(await vmReadFile(ctx.userId, dst)).ok;
      for (const src of srcs) {
        const target = dstIsDir ? vmJoin(dst, vmBasename(src)) : dst;
        const res = await vmMove(ctx.userId, src, target);
        if (!res.ok) return `mv: ${res.error}`;
      }
      return '';
    }
    case 'cp': {
      const rest = args.filter((a) => !a.startsWith('-'));
      if (rest.length < 2) return 'cp: missing destination file operand';
      const srcs = await resolveReadTargets(ctx, rest.slice(0, -1));
      const dstRaw = rest[rest.length - 1];
      const dst = dstRaw.startsWith('/') ? normalizeVmPath(dstRaw) : vmJoin(ctx.cwd, dstRaw);
      const dstIsDir = await vmExists(ctx.userId, dst) && !(await vmReadFile(ctx.userId, dst)).ok;
      for (const src of srcs) {
        const target = dstIsDir ? vmJoin(dst, vmBasename(src)) : dst;
        const res = await vmCopy(ctx.userId, src, target);
        if (!res.ok) return `cp: ${res.error}`;
      }
      return '';
    }
    case 'cat':
      return cmdCat(ctx, args);
    case 'head': {
      const n = args.includes('-n') ? Number(args[args.indexOf('-n') + 1]) || 10 : 10;
      const files = args.filter((a) => !a.startsWith('-') && a !== String(n));
      const targets = await resolveReadTargets(ctx, files.filter((f) => f !== args[args.indexOf('-n') + 1]));
      const out: string[] = [];
      for (const t of targets) {
        const r = await vmReadText(ctx.userId, t);
        if (!r.ok) out.push(`head: ${r.error}`);
        else {
          const body = (r.text ?? '').split('\n').slice(0, n).join('\n');
          if (targets.length > 1) out.push(`==> ${t} <==\n${body}`);
          else out.push(body);
        }
      }
      return out.join('\n');
    }
    case 'tail': {
      const n = args.includes('-n') ? Number(args[args.indexOf('-n') + 1]) || 10 : 10;
      const skipIdx = args[args.indexOf('-n') + 1];
      const files = args.filter((a) => !a.startsWith('-') && a !== skipIdx && a !== String(n));
      const targets = await resolveReadTargets(ctx, files);
      const out: string[] = [];
      for (const t of targets) {
        const r = await vmReadText(ctx.userId, t);
        if (!r.ok) out.push(`tail: ${r.error}`);
        else {
          const lines = (r.text ?? '').split('\n');
          out.push(lines.slice(Math.max(0, lines.length - n)).join('\n'));
        }
      }
      return out.join('\n');
    }
    case 'wc': {
      const flags = args.filter((a) => a.startsWith('-')).join('');
      const targets = await resolveReadTargets(ctx, args.filter((a) => !a.startsWith('-')));
      const out: string[] = [];
      for (const t of targets) {
        const r = await vmReadText(ctx.userId, t);
        if (!r.ok) { out.push(`wc: ${r.error}`); continue; }
        const text = r.text ?? '';
        const lines = text.split('\n').length;
        const words = text.split(/\s+/).filter(Boolean).length;
        const bytes = Buffer.byteLength(text);
        if (flags.includes('l')) out.push(String(lines));
        else if (flags.includes('w')) out.push(String(words));
        else if (flags.includes('c')) out.push(String(bytes));
        else out.push(`${pad(lines, 7)}${pad(words, 8)}${pad(bytes, 8)} ${t}`);
      }
      return out.join('\n');
    }
    case 'ls':
      return cmdLs(ctx, args);
    case 'tree':
      return cmdTree(ctx, args);
    case 'grep':
      return cmdGrep(ctx, args);
    case 'find':
      return cmdFind(ctx, args);
    case 'stat': {
      const t = args[0];
      if (!t) return 'stat: missing operand';
      const path = t.startsWith('/') ? normalizeVmPath(t) : vmJoin(ctx.cwd, t);
      const r = await vmReadFile(ctx.userId, path);
      if (!r.ok) return `stat: ${r.error}`;
      return `  File: /${path}\n  Size: ${r.size}\t Blocks: ${Math.ceil((r.size ?? 0) / 512)}\t IO Block: 4096\t${r.binary ? 'regular file' : 'regular file'}\nAccess: (0644/-rw-r--r--)  Uid: (    0/    root)   Gid: (    0/    root)\nModify: ${new Date().toISOString()}`;
    }
    case 'file': {
      const t = args[0];
      if (!t) return 'file: missing operand';
      const path = t.startsWith('/') ? normalizeVmPath(t) : vmJoin(ctx.cwd, t);
      const r = await vmReadFile(ctx.userId, path);
      if (!r.ok) return `${t}: No such file or directory`;
      const label = r.binary ? `${r.mime} file` : 'ASCII text';
      return `${t}: ${label}`;
    }
    case 'basename':
      return args[0] ? vmBasename(args[0]) : '';
    case 'dirname':
      return args[0] ? `/${vmParent(args[0].startsWith('/') ? normalizeVmPath(args[0]) : vmJoin(ctx.cwd, args[0]))}` : '';
    case 'sort': {
      const r = await vmReadText(ctx.userId, vmJoin(ctx.cwd, args.find((a) => !a.startsWith('-')) ?? ''));
      if (!r.ok) return '';
      return r.text?.split('\n').sort().join('\n') ?? '';
    }
    case 'uniq': {
      const r = await vmReadText(ctx.userId, vmJoin(ctx.cwd, args.find((a) => !a.startsWith('-')) ?? ''));
      if (!r.ok) return '';
      return r.text?.split('\n').filter((l, i, arr) => l !== arr[i - 1]).join('\n') ?? '';
    }
    case 'nl': {
      const r = await vmReadText(ctx.userId, vmJoin(ctx.cwd, args.find((a) => !a.startsWith('-')) ?? ''));
      if (!r.ok) return '';
      return r.text?.split('\n').map((l, i) => `${pad(i + 1, 6)}\t${l}`).join('\n') ?? '';
    }
    case 'curl':
    case 'wget': {
      const res = cmd === 'wget'
        ? await cmdCurl(ctx, ['-s', '-o', args.includes('-O') ? args[args.indexOf('-O') + 1] ?? 'download.bin' : vmBasename(args.find((a) => !a.startsWith('-')) ?? 'download.bin'), ...args])
        : await cmdCurl(ctx, args);
      for (const w of res.writes) {
        const wr = await vmWriteFile(ctx.userId, w.path, w.content, { binary: w.binary });
        if (!wr.ok) return `${cmd}: ${wr.error}`;
      }
      return cmd === 'wget' && res.text ? `${res.text}\n'${vmBasename(args.find((a) => !a.startsWith('-')) ?? 'download.bin')}' saved` : res.text;
    }
    case 'node': {
      const file = args.find((a) => !a.startsWith('-') && !a.startsWith('-e'));
      if (args.includes('-e')) {
        const code = args[args.indexOf('-e') + 1] ?? '';
        const fake: ParsedCommand = { raw: '', words: ['node', '/tmp/eval.js'], redirects: [] };
        void fake;
        const ctxEval = { ...ctx, cwd: ctx.cwd };
        const preloaded = await preloadModules(ctxEval, code);
        const { sandbox, consoleLines } = buildNodeSandbox(ctxEval.userId, ctxEval.cwd, ctxEval.env, preloaded);
        try {
          const ctxObj = vm.createContext(sandbox);
          await vm.runInContext(`(async () => {\n${code}\n})()`, ctxObj, { timeout: 15_000 });
          return consoleLines.join('\n') || '';
        } catch (e) {
          return `${consoleLines.join('\n')}\n${e instanceof Error ? e.message : String(e)}`.trim();
        }
      }
      if (!file) return 'usage: node <script.js>';
      return runNodeFile(ctx, file.startsWith('/') ? normalizeVmPath(file) : vmJoin(ctx.cwd, file), args);
    }
    case 'python':
    case 'python3': {
      if (args.includes('-c')) {
        const code = args[args.indexOf('-c') + 1] ?? '';
        return runPythonCode(ctx, code, 'inline');
      }
      if (args[0]?.endsWith('.py')) {
        const file = args[0].startsWith('/') ? normalizeVmPath(args[0]) : vmJoin(ctx.cwd, args[0]);
        const r = await vmReadText(ctx.userId, file);
        if (!r.ok) return `python: can't open file '${args[0]}': ${r.error}`;
        return runPythonCode(ctx, r.text ?? '', args[0]);
      }
      return 'Python 3.13.0 (Pyodide WASM) — interactive REPL not supported; use: python file.py or python -c "code"';
    }
    case 'pip':
    case 'pip3': {
      if (args[0] === 'install') return pipInstall(ctx, args.slice(1).filter((a) => !a.startsWith('-')));
      if (args[0] === 'list') {
        return ctx.pkgs.pip.length ? `Package    Version\n${ctx.pkgs.pip.map((p) => `${p.padEnd(18)} latest`).join('\n')}` : 'Package    Version\n---------- -------\n(pyodide runtime pre-provisioned: numpy, pandas, pillow, micropip...)';
      }
      return 'usage: pip install <packages...> | pip list';
    }
    case 'npm':
    case 'npx':
    case 'bun':
    case 'yarn': {
      if (args[0] === 'install' || args[0] === 'add' || args[0] === 'i') return npmInstall(ctx, args.slice(1).filter((a) => !a.startsWith('-')));
      if (args[0] === 'init') {
        await vmWriteFile(ctx.userId, vmJoin(ctx.cwd, 'package.json'), JSON.stringify({ name: vmBasename(ctx.cwd) || 'workspace', version: '1.0.0', type: 'module' }, null, 2));
        return `wrote package.json to ${prettyPath(ctx.cwd)}`;
      }
      if (args[0] === 'ls' || args[0] === 'list') {
        return ctx.pkgs.npm.length ? ctx.pkgs.npm.join('\n') : '(empty)';
      }
      return `${cmd}: package scripts run on the desktop engine — in the cloud VM use install/list/init`;
    }
    case 'apt':
    case 'apt-get': {
      const sub = args[0];
      if (sub === 'install' || sub === 'update') {
        if (sub === 'update') return 'Hit:1 http://deb.debian.org/debian stable InRelease\nAll packages up to date.';
        return aptInstall(ctx, args.slice(1).filter((a) => !a.startsWith('-')));
      }
      return `apt ${sub ?? ''}: supported ops in the cloud VM: update, install`;
    }
    case 'git':
      return gitCmd(ctx, args);
    case 'chmod': {
      // chmod +x file — the VM checks ELF magic / shebang at exec time, so this
      // confirms intent and reports honestly.
      const targets = args.filter((a) => !a.startsWith('-') && !a.startsWith('+'));
      for (const t of targets) {
        const p = t.startsWith('/') ? normalizeVmPath(t) : vmJoin(ctx.cwd, t);
        if (!(await vmExists(ctx.userId, p))) return `chmod: cannot access '${t}': No such file or directory`;
      }
      return '';
    }
    case 'neofetch': {
      const used = await vmUsedBytes(ctx.userId);
      return [
        `       .--.        root@${VM_HOSTNAME}`,
        '      |o_o |       ---------------',
        '      |:_/ |       OS: Android Agent VM (Debian-based)',
        '     //   \\ \\      Kernel: 6.8.0-agent',
        `    (|     | )     Uptime: 2h 14m`,
        `   /'\\_   _/\`\\    Packages: ${ctx.pkgs.apt.length + ctx.pkgs.pip.length + ctx.pkgs.npm.length} (registered)`,
        `   \\___)=(___/     Shell: agent-sh 1.0`,
        `                  CPU: ${VM_PROFILE.cores} vCPU`,
        `                  Memory: ${VM_PROFILE.ramGb}GiB`,
        `                  Disk: ${VM_PROFILE.diskGb}GB (${(used / 1024 / 1024).toFixed(1)}MB used)`,
      ].join('\n');
    }
    case 'help':
      return [
        'Android Agent VM shell — you are root. Commands:',
        '  files    ls cd pwd cat tree touch mkdir rm mv cp head tail wc grep find stat file du',
        '  shell    echo env export which history clear date uname whoami id hostname ps free df nproc neofetch',
        '  code     node <file.js>  python <file.py>  python -c "..."  node -e "..." (npm packages really load)\n' +
        '  packages pip install <pkgs> (micropip)  npm install <pkgs> (real registry tarballs)  apt-get install jq|yq|ripgrep|fd (real static binaries)\n' +
        '  exec     ./script.sh runs for real — downloaded Linux ELF binaries chmod +x + run via /tmp\n' +
        '  network  curl [-o file] <url>  wget <url>\n' +
        '  git      clone <owner/repo> (real GitHub snapshot) + init status add commit log branch',
        'Pipes (cmd | grep/head/tail/wc/sort/uniq) and redirects (> >>) work.',
      ].join('\n');
    case 'sudo':
      // already root — strip sudo and note it
      return execPipeline(ctx, pc.words.slice(1).join(' '));
    case 'bash':
    case 'sh': {
      const file = args.find((a) => !a.startsWith('-'));
      if (!file) return `${cmd}: interactive shell not available (you are already in the VM shell)`;
      const r = await vmReadText(ctx.userId, file.startsWith('/') ? normalizeVmPath(file) : vmJoin(ctx.cwd, file));
      if (!r.ok) return `${cmd}: ${r.error}`;
      const lines = (r.text ?? '').split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
      const outs: string[] = [];
      for (const line of lines) {
        const res = await execPipeline(ctx, line);
        if (res && res !== '\x00CLEAR\x00') outs.push(res);
      }
      return outs.join('\n');
    }
    case 'vim':
    case 'vi':
    case 'nano':
      return `${cmd}: interactive editors are not available — use the Files panel editor, or: echo "text" > file`;
    case 'java':
    case 'javac':
      return `${cmd}: JDK is not provisioned in the cloud VM image — ask the agent to package your project as a JAR via zip, or run on the desktop engine`;
    default: {
      // 1) Path execution: ./tool, /usr/bin/jq, scripts/entry.sh
      if (cmd.includes('/')) {
        const p = cmd.startsWith('/') ? normalizeVmPath(cmd) : vmJoin(ctx.cwd, cmd);
        if (await vmExists(ctx.userId, p)) {
          const r = await vmReadFile(ctx.userId, p);
          if (r.ok) {
            if (r.isDir) return `${cmd}: is a directory`;
            const buf = Buffer.from(r.content ?? '', r.binary ? 'base64' : 'utf8');
            if (r.binary && buf.subarray(0, 4).equals(ELF_MAGIC)) return execVfsBinary(ctx, p, [cmd, ...args]);
            const text = r.binary ? '' : r.text ?? '';
            if (text.startsWith('#!') || p.endsWith('.sh')) {
              const lines = text.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
              const outs: string[] = [];
              for (const line of lines) {
                const res = await execPipeline(ctx, line);
                if (res && res !== '\x00CLEAR\x00') outs.push(res);
              }
              return outs.join('\n');
            }
            return `${cmd}: exists but is not executable here (shebang scripts and Linux ELF binaries run in the cloud VM)`;
          }
        }
        return `bash: ${cmd}: No such file or directory`;
      }
      // 2) Real static binaries installed into the VM (/usr/bin/<name>)
      if (await vmExists(ctx.userId, `/usr/bin/${cmd}`)) {
        return execVfsBinary(ctx, `/usr/bin/${cmd}`, [cmd, ...args]);
      }
      // 3) Static catalogue — auto-provision real binary on first use
      if (STATIC_BINARIES[cmd]) {
        const r = await installStaticBinary(ctx, cmd, cmd);
        if (r.ok) return execVfsBinary(ctx, `/usr/bin/${cmd}`, [cmd, ...args]);
        return r.line;
      }
      return `${cmd}: command not found — type 'help' for the command list`;
    }
  }
}

const FILTER_CMDS = new Set(['grep', 'head', 'tail', 'wc', 'sort', 'uniq', 'cat', 'nl']);

async function execPipeline(ctx: ShellCtx, line: string): Promise<string> {
  // Support statement chaining (&& and ;) by running each statement in order.
  const statements = line.split(/&&|;/).map((s) => s.trim()).filter(Boolean);
  if (!statements.length) return '';
  const outs: string[] = [];
  for (const stmt of statements) {
    const res = await execPipelineSingle(ctx, stmt);
    if (res === '\x00CLEAR\x00') return '\x00CLEAR\x00';
    if (res) outs.push(res);
  }
  return outs.join('\n');
}

async function execPipelineSingle(ctx: ShellCtx, line: string): Promise<string> {
  const stages = parsePipeline(line);
  if (!stages.length) return '';
  let data: string | null = null; // piped stdin
  let output = '';
  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i];
    const cmd = expandArgv(stage.words, ctx.env)[0];
    if (data !== null && !FILTER_CMDS.has(cmd)) {
      // command can't read stdin — run it fresh
    }
    let result: string;
    if (data !== null && FILTER_CMDS.has(cmd)) {
      // feed stdin via a temp file so filters work uniformly
      const tmp = `.pipe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      await vmWriteFile(ctx.userId, vmJoin(ctx.cwd, tmp), data);
      const stageWithFile = { ...stage, words: [...stage.words, tmp] };
      result = await execSimple(ctx, stageWithFile);
      await vmDelete(ctx.userId, vmJoin(ctx.cwd, tmp), false);
    } else {
      result = await execSimple(ctx, stage);
    }
    if (result === '\x00CLEAR\x00') {
      return '\x00CLEAR\x00';
    }
    if (i < stages.length - 1) {
      data = result;
    } else {
      output = result;
    }
  }
  // redirects on the last stage
  const last = stages[stages.length - 1];
  for (const rd of last.redirects) {
    const target = expandVars(rd.target, ctx.env);
    const path = target.startsWith('/') ? normalizeVmPath(target) : vmJoin(ctx.cwd, target);
    const prev = rd.op === '>>' ? (await vmReadText(ctx.userId, path)).text ?? '' : '';
    const w = await vmWriteFile(ctx.userId, path, prev + output + '\n');
    if (!w.ok) return `${rd.op}${target}: ${w.error}`;
    output = '';
  }
  return output;
}

export async function vmExec(userId: string, rawLine: string): Promise<VmExecResult> {
  const line = (rawLine ?? '').trim();
  const { env, pkgs, history } = await getVmState(userId);
  let { row } = await getVmState(userId);
  let cwd = normalizeVmPath(row.cwd === '~' ? '' : row.cwd);
  const ctx: ShellCtx = {
    userId,
    cwd,
    env: {
      HOME: '/root', USER: 'root', SHELL: '/bin/agent-sh', PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      HOSTNAME: VM_HOSTNAME, LANG: 'C.UTF-8', TERM: 'xterm-256color', VM: 'android-agent', ...env,
    },
    pkgs,
    history: [...history, line].slice(-200),
  };
  if (!line) return { ok: true, output: '', cwd: prettyPath(ctx.cwd), exitCode: 0 };

  // cd handled before pipeline parsing
  const words = expandArgv(tokenize(line), ctx.env);
  if (words[0] === 'cd') {
    const target = words[1] ?? '';
    const next = target === '~' || !target ? '' : (target.startsWith('/') ? normalizeVmPath(target) : vmJoin(ctx.cwd, target));
    const exists = await vmExists(userId, next);
    if (!exists) {
      return { ok: false, output: `cd: ${target}: No such file or directory`, cwd: prettyPath(ctx.cwd), exitCode: 1 };
    }
    ctx.cwd = next;
    await saveVmState(userId, { cwd: next || '~', env: ctx.env, pkgs: ctx.pkgs, history: ctx.history });
    return { ok: true, output: '', cwd: prettyPath(ctx.cwd), exitCode: 0 };
  }

  await saveVmState(userId, { history: ctx.history });
  let output = '';
  let ok = true;
  try {
    // multi-line script? run each line
    if (line.includes('\n')) {
      const lines = line.split('\n').map((l) => l.trim()).filter(Boolean);
      const outs: string[] = [];
      for (const l of lines) {
        const r = await execPipeline(ctx, l);
        if (r === '\x00CLEAR\x00') continue;
        if (r) outs.push(r);
      }
      output = outs.join('\n');
    } else {
      output = await execPipeline(ctx, line);
      if (output === '\x00CLEAR\x00') output = '';
    }
  } catch (e) {
    ok = false;
    output = `agent-sh: ${e instanceof Error ? e.message : String(e)}`;
  }
  await saveVmState(userId, { cwd: ctx.cwd || '~', env: ctx.env, pkgs: ctx.pkgs });
  return { ok, output: truncate(output), cwd: prettyPath(ctx.cwd), exitCode: ok ? 0 : 1 };
}

export { VM_PROFILE, VM_HOSTNAME, runPythonCode, runNodeFile, loadPyodideRuntime };

// ---------------- tool-friendly wrappers (agent run_* tools, cloud mode) ----------------

function buildCtx(userId: string): Promise<ShellCtx> {
  return (async () => {
    const { row, env, pkgs, history } = await getVmState(userId);
    const cwd = normalizeVmPath(row.cwd === '~' ? '' : row.cwd);
    return {
      userId,
      cwd,
      env: {
        HOME: '/root', USER: 'root', SHELL: '/bin/agent-sh',
        PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        HOSTNAME: VM_HOSTNAME, LANG: 'C.UTF-8', TERM: 'xterm-256color', VM: 'android-agent', ...env,
      },
      pkgs,
      history,
    } satisfies ShellCtx;
  })();
}

/** Run a JavaScript file from the VM workspace with real V8 + VFS-backed fs. */
export async function vmRunNodeFile(userId: string, rawPath: string): Promise<string> {
  const ctx = await buildCtx(userId);
  const path = rawPath.startsWith('/') ? normalizeVmPath(rawPath) : vmJoin(ctx.cwd, rawPath);
  return runNodeFile(ctx, path, []);
}

/** Run Python code with real CPython (Pyodide WASM) + the mounted workspace. */
export async function vmRunPython(userId: string, code: string, label = 'run_python'): Promise<string> {
  const ctx = await buildCtx(userId);
  return runPythonCode(ctx, code, label);
}

/** npm/pip package install against the VM registries (cloud mode). */
export async function vmInstallPackages(userId: string, ecosystem: 'npm' | 'pip', packages: string[]): Promise<string> {
  const ctx = await buildCtx(userId);
  const line = `${ecosystem === 'pip' ? 'pip install' : 'npm install'} ${packages.join(' ')}`;
  const res = await vmExec(userId, line);
  void ctx;
  return res.output;
}
