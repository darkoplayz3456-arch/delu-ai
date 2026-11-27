import { execFile } from 'child_process';
import { mkdtemp, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import type { SandboxLanguage, SandboxResult } from './types';

const MAX_CODE_BYTES = 100 * 1024; // 100KB of source
const TIMEOUT_MS = 15_000;
const MAX_OUTPUT = 20_000; // chars kept per stream
const MAX_BUFFER = 8 * 1024 * 1024;

let pythonChecked: boolean | null = null;

async function pythonAvailable(): Promise<boolean> {
  if (pythonChecked !== null) return pythonChecked;
  try {
    await new Promise<void>((resolve, reject) => {
      execFile('python3', ['--version'], { timeout: 5000 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    pythonChecked = true;
  } catch {
    pythonChecked = false;
  }
  return pythonChecked;
}

function truncate(s: string, limit = MAX_OUTPUT): { text: string; truncated: boolean } {
  if (s.length <= limit) return { text: s, truncated: false };
  return { text: s.slice(0, limit) + `\n... [output truncated, ${s.length - limit} more chars]`, truncated: true };
}

/**
 * Runs untrusted user/AI code in an isolated temp directory as a child process.
 * Captures stdout/stderr, enforces a wall-clock timeout, and cleans up afterwards.
 */
export async function runCode(language: SandboxLanguage, code: string): Promise<SandboxResult> {
  if (!code || !code.trim()) {
    return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Empty code' };
  }
  if (Buffer.byteLength(code, 'utf8') > MAX_CODE_BYTES) {
    return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Code too large (max 100KB)' };
  }
  if (language === 'python' && !(await pythonAvailable())) {
    return { ok: false, stdout: '', stderr: '', durationMs: 0, error: 'Python 3 is not available in this environment' };
  }

  const started = Date.now();
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-sbx-'));
  try {
    const fileName = language === 'javascript' ? 'main.js' : 'main.py';
    const bin = language === 'javascript' ? 'node' : 'python3';
    await writeFile(path.join(dir, fileName), code, 'utf8');

    const res = await new Promise<{ stdout: string; stderr: string; err?: Error; killed?: boolean }>((resolve) => {
      execFile(
        bin,
        [fileName],
        {
          cwd: dir,
          timeout: TIMEOUT_MS,
          killSignal: 'SIGKILL',
          maxBuffer: MAX_BUFFER,
          env: { ...process.env, NODE_OPTIONS: '', PYTHONUNBUFFERED: '1', NO_COLOR: '1' },
        },
        (err, stdout, stderr) => {
          const e = err as (Error & { killed?: boolean }) | null;
          resolve({ stdout: stdout?.toString() ?? '', stderr: stderr?.toString() ?? '', err: e ?? undefined, killed: e?.killed });
        }
      );
    });

    const durationMs = Date.now() - started;
    const out = truncate(res.stdout);
    const errOut = truncate(res.stderr);
    const timedOut = Boolean(res.killed);
    let error: string | undefined;
    if (timedOut) error = `Execution timed out after ${TIMEOUT_MS / 1000}s`;
    else if (res.err && !errOut.text) error = res.err.message;

    return {
      ok: !timedOut && !res.err,
      stdout: out.text,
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
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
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
