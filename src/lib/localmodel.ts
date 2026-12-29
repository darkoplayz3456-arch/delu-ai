import { db } from './db';
import { getSecret } from './secrets';
import { getDaytonaKey, daytonaProxyDown, noteProxyFailure, noteProxySuccess } from './daytona';
import { randomBytes } from 'crypto';
import type { AgentMessage, AgentToolCall, ChatUsage, ProviderTurn, ToolDef } from './types';
import { PHYSIX_EDGE_MODEL_ID } from './models';

/**
 * Physix Edge — PhysiX Cloud's own SELF-HOSTED first-party model.
 *
 * A persistent "brain" sandbox on our own Daytona org runs llama.cpp
 * (llama-server, OpenAI-compatible) with Qwen2.5-1.5B-Instruct Q4_K_M.
 * It never rate-limits, never runs out, and costs nothing per token.
 *
 * Transport: Daytona's public preview proxy is not routable on this org
 * (generic TLS cert, no per-sandbox SNI), so chat flows through the PROVEN
 * toolbox exec channel instead: the request JSON is uploaded via the files
 * API, curl streams the SSE response into a file inside the sandbox, and we
 * poll that file in chunks, translating new lines into live deltas. Every
 * failure degrades gracefully — callers treat Physix Edge like any provider.
 */

const BRAIN_SANDBOX_KEY = 'physix_brain_sandbox_id';
const BRAIN_API_KEY_SETTING = 'physix_brain_api_key';
const BRAIN_DIR = '/home/daytona/brain';
const LLAMA_PORT = 8080;
const MODEL_URL = 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf';
const LLAMA_URL = 'https://github.com/ggml-org/llama.cpp/releases/download/b13646/llama-b13646-bin-ubuntu-x64.tar.gz';
const SNAPSHOT = process.env.DAYTONA_SNAPSHOT || 'daytona-medium';

/** The sandbox-side generation worker — watches for req.new, calls llama-server
 * locally, writes sse.log. Restaged every turn so a fresh brain self-heals. */
const WORKER_SH = [
  '#!/bin/bash',
  'cd /home/daytona/brain',
  'while true; do',
  '  if [ -f req.new ]; then',
  '    mv req.new req.run 2>/dev/null',
  `    curl -sN --max-time 600 http://127.0.0.1:${LLAMA_PORT}/v1/chat/completions \\`,
  '      -H "Authorization: Bearer $(cat /home/daytona/brain/.k)" \\',
  '      -H "Content-Type: application/json" -d @/home/daytona/brain/req.run \\',
  '      -o /home/daytona/brain/sse.log 2>/dev/null',
  '    rm -f req.run',
  '  fi',
  '  sleep 0.3',
  'done',
  '',
].join('\n');

/** Same shape as providers.ProviderStreamCallbacks (declared locally to avoid an import cycle). */
export interface BrainStreamCallbacks {
  onDelta: (t: string) => void;
  onThinking?: (t: string) => void;
  onFallbackNotice?: (msg: string) => void;
  signal: AbortSignal;
}

// ---------------- breaker + ensure cache ----------------
const BREAKER_OPEN_MS = 120_000;
let breakerOpenUntil = 0;
let ensureCache: { at: number; result: EnsureResult } | null = null;

export function brainDown(): boolean {
  return Date.now() < breakerOpenUntil;
}

function tripBreaker(): void {
  breakerOpenUntil = Date.now() + BREAKER_OPEN_MS;
  ensureCache = null;
}

interface EnsureResult {
  ok: boolean;
  sandboxId?: string;
  apiKey?: string;
  error?: string;
}

// ---------------- settings rows ----------------
async function getSetting(key: string): Promise<string> {
  const row = await db.appSetting.findUnique({ where: { key } });
  return row?.value ?? '';
}

async function setSetting(key: string, value: string): Promise<void> {
  await db.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

// ---------------- toolbox exec (mirrors daytona.ts, shares the breaker) ----------------
async function brainExec(key: string, id: string, command: string, timeoutSec = 60, envExtra?: Record<string, string>): Promise<{ ok: boolean; output: string }> {
  // Toolbox proxy flaps (transient 401/429/5xx, network hangs) — retry 3x.
  let last: { ok: boolean; output: string } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1800 * attempt));
    const out = await brainExecOnce(key, id, command, timeoutSec, envExtra);
    if (out.ok) return out;
    last = out;
    // Proxy-level auth/network failures are retried; genuine command errors (exit != 0 with output) are final.
    if (/exit|exec failed|no such|bad substitution|command not found/i.test(out.output) && !/HTTP (401|408|429|5|0)/.test(out.output)) return out;
  }
  return last ?? { ok: false, output: 'exec failed' };
}

async function brainExecOnce(key: string, id: string, command: string, timeoutSec = 60, envExtra?: Record<string, string>): Promise<{ ok: boolean; output: string }> {
  if (daytonaProxyDown()) return { ok: false, output: 'toolbox proxy down (circuit breaker open)' };
  try {
    const res = await fetch(`https://proxy.app.daytona.io/toolbox/${id}/process/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command,
        cwd: '/home/daytona',
        envs: { TERM: 'dumb', NO_COLOR: '1', HOME: '/home/daytona', ...(envExtra ?? {}) },
        timeout: timeoutSec,
      }),
      signal: AbortSignal.timeout((timeoutSec + 40) * 1000),
    }).catch((e) => {
      noteProxyFailure();
      return null;
    });
    if (!res || !res.ok) {
      const detail = res ? (await res.text().catch(() => '')).slice(0, 160) : 'network hang';
      if (!res) return { ok: false, output: 'toolbox proxy unreachable' };
      // HTTP-level rejection is not necessarily a proxy outage — do not trip the breaker for 4xx.
      if (res.status >= 500 || res.status === 429) noteProxyFailure();
      return { ok: false, output: `exec failed (HTTP ${res.status}): ${detail}` };
    }
    noteProxySuccess();
    const dto = (await res.json().catch(() => null)) as { exitCode?: number; result?: string; stdout?: string } | null;
    const output = dto?.result ?? dto?.stdout ?? '';
    const ok = typeof dto?.exitCode === 'number' ? dto.exitCode === 0 : true;
    return { ok, output };
  } catch (e) {
    return { ok: false, output: e instanceof Error ? e.message : String(e) };
  }
}

async function brainApi(key: string, path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<{ status: number; data: any }> {
  try {
    const res = await fetch(`https://app.daytona.io/api${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch { /* raw */ }
    return { status: res.status, data };
  } catch {
    return { status: 0, data: null };
  }
}

async function waitBrainRunning(key: string, id: string, maxSec = 60): Promise<boolean> {
  const deadline = Date.now() + maxSec * 1000;
  while (Date.now() < deadline) {
    const { data } = await brainApi(key, `/sandbox/${id}`);
    const state = `${data?.state ?? ''}`.toLowerCase();
    if (state === 'started' || state === 'running') return true;
    if (data && data.state === 'error') return false;
    await new Promise((r) => setTimeout(r, 2500));
  }
  return false;
}

// ---------------- provisioning (first boot / sandbox loss) ----------------
async function provisionBrain(key: string, id: string, apiKey: string): Promise<{ ok: boolean; error?: string }> {
  // 1) llama.cpp static build
  const p1 = await brainExec(
    key,
    id,
    `mkdir -p ${BRAIN_DIR} && cd ${BRAIN_DIR} && ([ -f llama.tar.gz ] || curl -sL --retry 2 --max-time 400 -o llama.tar.gz "${LLAMA_URL}") && tar xzf llama.tar.gz 2>/dev/null; find ${BRAIN_DIR} -maxdepth 2 -name llama-server | head -1`,
    500,
  );
  if (!p1.ok || !p1.output.trim()) return { ok: false, error: `llama.cpp setup failed: ${p1.output.slice(0, 200)}` };

  // 2) model weights
  const p2 = await brainExec(
    key,
    id,
    `cd ${BRAIN_DIR} && ([ -f model.gguf ] || curl -sL --retry 3 --max-time 900 -o model.gguf "${MODEL_URL}") && ls -la model.gguf`,
    900,
  );
  if (!p2.ok || !p2.output.includes('model.gguf')) return { ok: false, error: `model download failed: ${p2.output.slice(0, 200)}` };

  // 3) start script (key embedded; flash attention + q8 KV to fit 4GB)
  const startSh = [
    '#!/bin/bash',
    `cd ${BRAIN_DIR}`,
    'BIN=$(find ~/brain -maxdepth 2 -name llama-server | head -1)',
    'pkill -f llama-server 2>/dev/null; sleep 1',
    `nohup $BIN -m ~/brain/model.gguf -t 8 --port ${LLAMA_PORT} --host 127.0.0.1 --api-key ${apiKey} \\`,
    '  --ctx-size 32768 --cache-type-k q8_0 --cache-type-v q8_0 > ~/brain/server.log 2>&1 &',
    'for i in $(seq 1 60); do sleep 2; curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8080/health | grep -q 200 && echo SERVER_READY && exit 0; done',
    'echo SERVER_TIMEOUT; tail -5 ~/brain/server.log; exit 1',
    '',
  ].join('\n');
  await brainExec(key, id, `cat > ${BRAIN_DIR}/start.sh << 'PXEOF'\n${startSh}PXEOF\nchmod +x ${BRAIN_DIR}/start.sh`, 30);

  // 4) boot the server
  const p4 = await brainExec(key, id, `bash ${BRAIN_DIR}/start.sh`, 180);
  return p4.ok && p4.output.includes('SERVER_READY') ? { ok: true } : { ok: false, error: `server boot failed: ${p4.output.slice(0, 200)}` };
}

// ---------------- ensure: resolve/start/heal the brain ----------------
export async function ensureBrain(): Promise<EnsureResult> {
  if (ensureCache && Date.now() - ensureCache.at < 60_000 && ensureCache.result.ok) return ensureCache.result;
  if (brainDown()) return { ok: false, error: 'Physix Edge is cooling down after a transport failure — try again shortly.' };

  const { key } = await getDaytonaKey();
  if (!key) return { ok: false, error: 'Daytona key not configured' };

  // existing registration?
  let sandboxId = await getSetting(BRAIN_SANDBOX_KEY);
  let apiKey = await getSetting(BRAIN_API_KEY_SETTING);

  // label-based rediscovery when the row is stale
  if (sandboxId) {
    const { status, data } = await brainApi(key, `/sandbox/${sandboxId}`);
    if (status === 404) sandboxId = '';
    else if (status === 200) {
      const state = `${data?.state ?? ''}`.toLowerCase();
      if (state && state !== 'started' && state !== 'running') {
        const startRes = await brainApi(key, `/sandbox/${sandboxId}/start`, { method: 'POST' }, 60_000);
        if (startRes.status >= 400 && !(await waitBrainRunning(key, sandboxId, 45))) sandboxId = '';
      }
    } else sandboxId = ''; // API hiccup — recreate below is safer than failing hard? No: keep and let health decide.
  }

  // discover by labels if the row is empty/gone
  if (!sandboxId) {
    const list = await brainApi(key, '/sandbox', {}, 30_000);
    const found = (list.data?.items ?? []).find((s: any) => s.labels?.role === 'physix-brain');
    if (found) {
      sandboxId = found.id;
      await setSetting(BRAIN_SANDBOX_KEY, sandboxId);
      const state = `${found.state ?? ''}`.toLowerCase();
      if (state !== 'started' && state !== 'running') {
        await brainApi(key, `/sandbox/${sandboxId}/start`, { method: 'POST' }, 60_000);
        if (!(await waitBrainRunning(key, sandboxId, 45))) sandboxId = '';
      }
    }
  }

  // fresh brain
  if (!sandboxId) {
    const created = await brainApi(
      key,
      '/sandbox',
      {
        method: 'POST',
        body: JSON.stringify({
          snapshot: SNAPSHOT,
          user: 'daytona',
          env: { HOME: '/home/daytona', DEBIAN_FRONTEND: 'noninteractive' },
          labels: { 'android-agent': 'true', role: 'physix-brain' },
          public: true,
          automaticDeletion: false,
          autoStopInterval: 0,
        }),
      },
      120_000,
    );
    if (!created.data?.id) {
      tripBreaker();
      return { ok: false, error: `brain sandbox create failed: ${JSON.stringify(created.data?.message ?? created.data).slice(0, 160)}` };
    }
    sandboxId = created.data.id;
    await setSetting(BRAIN_SANDBOX_KEY, sandboxId);
    if (!(await waitBrainRunning(key, sandboxId, 60))) {
      tripBreaker();
      return { ok: false, error: 'brain sandbox did not reach running state in time' };
    }
  }

  if (!apiKey) {
    apiKey = randomBytes(24).toString('hex');
    await setSetting(BRAIN_API_KEY_SETTING, apiKey);
  }

  // health → fast heal (server restart) → full provision only as last resort
  const health = await brainExec(
    key,
    sandboxId,
    `curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer ${apiKey}" http://127.0.0.1:${LLAMA_PORT}/v1/models`,
    20,
  );
  if (health.ok && health.output.trim() === '200') {
    ensureCache = { at: Date.now(), result: { ok: true, sandboxId, apiKey } };
    return ensureCache.result;
  }

  // Fast heal: binaries/model are almost certainly intact — boot the server
  // again (start.sh carries the same API key from provisioning).
  const heal = await brainExec(key, sandboxId, `bash ${BRAIN_DIR}/start.sh`, 180);
  if (heal.ok && heal.output.includes('SERVER_READY')) {
    ensureCache = { at: Date.now(), result: { ok: true, sandboxId, apiKey } };
    return ensureCache.result;
  }
  // Breaker blocked the heal — do not fall into a long provision attempt.
  if (brainDown()) {
    return { ok: false, error: 'Physix Edge: toolbox proxy is flapping — try again in a couple of minutes.' };
  }

  const healed = await provisionBrain(key, sandboxId, apiKey);
  if (!healed.ok) {
    tripBreaker();
    return { ok: false, error: healed.error ?? 'brain provisioning failed' };
  }
  ensureCache = { at: Date.now(), result: { ok: true, sandboxId, apiKey } };
  return ensureCache.result;
}

/** Light-weight health probe for failover decisions — never provisions, never starts. */
let quickCache: { at: number; ok: boolean } | null = null;
export async function brainQuickHealth(): Promise<boolean> {
  if (quickCache && Date.now() - quickCache.at < 45_000) return quickCache.ok;
  let ok = false;
  if (!brainDown()) {
    const { key } = await getDaytonaKey();
    const sandboxId = key ? await getSetting(BRAIN_SANDBOX_KEY) : '';
    const apiKey = sandboxId ? await getSetting(BRAIN_API_KEY_SETTING) : '';
    if (key && sandboxId && apiKey) {
      const { status, data } = await brainApi(key, `/sandbox/${sandboxId}`, {}, 15_000);
      const state = `${data?.state ?? ''}`.toLowerCase();
      if (status === 200 && (state === 'started' || state === 'running')) {
        const health = await brainExec(
          key,
          sandboxId,
          `curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer ${apiKey}" http://127.0.0.1:${LLAMA_PORT}/v1/models`,
          12,
        );
        ok = health.ok && health.output.trim() === '200';
      }
    }
  }
  quickCache = { at: Date.now(), ok };
  return ok;
}

// ---------------- OpenAI-format plumbing (local duplicates; no import cycle) ----------------
interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
  name?: string;
}

function toOpenAIMessages(system: string, messages: AgentMessage[]): OpenAIMessage[] {
  const out: OpenAIMessage[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'user') {
      out.push({ role: 'user', content: m.text ?? '' });
    } else if (m.role === 'assistant') {
      out.push({
        role: 'assistant',
        content: m.text ?? null,
        ...(m.toolCalls?.length
          ? {
              tool_calls: m.toolCalls.map((tc) => ({
                id: tc.id,
                type: 'function' as const,
                function: { name: tc.name, arguments: tc.args },
              })),
            }
          : {}),
      });
    } else if (m.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: m.toolCallId ?? '', name: m.toolName, content: m.text ?? '' });
    }
  }
  return out;
}

function toolsToOpenAI(tools: ToolDef[]): unknown[] {
  return tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
}

async function uploadRequestFile(key: string, id: string, content: string, destName = 'req.json'): Promise<boolean> {
  // Toolbox proxy flaps (transient 401/429/5xx) — retry 3x with backoff.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1800 * attempt));
    if (daytonaProxyDown()) return false;
    try {
      const form = new FormData();
      form.append('file', new Blob([content], { type: destName === '.k' ? 'text/plain' : 'application/json' }), destName);
      const res = await fetch(`https://proxy.app.daytona.io/toolbox/${id}/files/upload-v2?path=${encodeURIComponent(`${BRAIN_DIR}/${destName}`)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}` },
        body: form,
        signal: AbortSignal.timeout(60_000),
      }).catch(() => {
        noteProxyFailure();
        return null;
      });
      if (res && res.ok) {
        noteProxySuccess();
        return true;
      }
    } catch {
      /* retry */
    }
  }
  return false;
}

// ---------------- the chat turn ----------------
export async function chatLocal(
  _settings: { model?: string },
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  callbacks: BrainStreamCallbacks,
): Promise<ProviderTurn> {
  const brain = await ensureBrain();
  if (!brain.ok || !brain.sandboxId || !brain.apiKey) {
    throw new Error(brain.error || 'Physix Edge is unavailable');
  }
  const { key } = await getDaytonaKey();
  const id = brain.sandboxId;
  const apiKey = brain.apiKey;

  const body = {
    model: 'physix-edge',
    stream: true,
    messages: toOpenAIMessages(system, messages),
    ...(tools.length ? { tools: toolsToOpenAI(tools) } : {}),
    temperature: 0.7,
  };
  if (!(await uploadRequestFile(key, id, JSON.stringify(body)))) {
    throw new Error('Physix Edge: failed to stage the request in the brain sandbox');
  }
  // The brain API key rides through the files API too — envs do NOT reach the
  // exec'd command reliably, and the key must never sit on the command line.
  if (!(await uploadRequestFile(key, id, apiKey, '.k'))) {
    throw new Error('Physix Edge: failed to stage the brain key');
  }
  // Restage the worker every turn — fresh/healed brains self-heal this way.
  await uploadRequestFile(key, id, WORKER_SH, 'worker.sh');
  // The generation runs inside a persistent sandbox-side worker (worker.sh
  // watches for req.new → curls llama-server → writes sse.log). The app only
  // stages files + fires a millisecond trigger exec — a flaky proxy can delay
  // a turn but can no longer wedge a 600s generation into an exec session.
  const trigger = await brainExec(
    key,
    id,
    `rm -f ${BRAIN_DIR}/sse.log ${BRAIN_DIR}/off; mv ${BRAIN_DIR}/req.json ${BRAIN_DIR}/req.new 2>/dev/null; ` +
      `pgrep -f brain-worker >/dev/null 2>&1 || (nohup setsid bash ${BRAIN_DIR}/worker.sh >/dev/null 2>&1 < /dev/null &); echo TRIGGERED`,
    30,
  );
  if (!trigger.output.includes('TRIGGERED')) {
    // Trigger exec failed (proxy flap) — the worker may still pick req.new up
    // on its next loop iteration if it is running; only fail when truly dark.
    if (brainDown()) throw new Error(`Physix Edge: brain unreachable (${trigger.output.slice(0, 120)})`);
  }

  // poll the SSE file in chunks → live deltas.
  // Byte-exact protocol: the sandbox tracks the consumed offset in a state
  // file and ships new bytes base64-encoded (immune to UTF-8 char/byte drift).
  const toolAcc = new Map<number, AgentToolCall>();
  const usage: ChatUsage = {};
  let text = '';
  let done = false;
  let pending = '';
  const deadline = Date.now() + 420_000;

  const parseChunk = (chunk: string): void => {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const payload = t.slice(5).trim();
      if (payload === '[DONE]') {
        done = true;
        continue;
      }
      let obj: any;
      try {
        obj = JSON.parse(payload);
      } catch {
        continue;
      }
      if (obj.usage) {
        usage.promptTokens = obj.usage.prompt_tokens;
        usage.completionTokens = obj.usage.completion_tokens;
      }
      const delta = obj.choices?.[0]?.delta;
      if (!delta) continue;
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
        callbacks.onThinking?.(delta.reasoning_content);
      }
      if (typeof delta.content === 'string' && delta.content) {
        text += delta.content;
        callbacks.onDelta(delta.content);
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = typeof tc.index === 'number' ? tc.index : 0;
          const acc = toolAcc.get(idx) ?? { id: tc.id ?? `call_${idx}`, name: '', args: '' };
          if (tc.id) acc.id = tc.id;
          if (tc.function?.name) acc.name = acc.name ? acc.name + tc.function.name : tc.function.name;
          if (tc.function?.arguments) acc.args += tc.function.arguments;
          toolAcc.set(idx, acc);
        }
      }
    }
  };

  // Chunk cap: keep every exec response well under the toolbox runner's
  // output ceiling (12KB of raw bytes ≈ 16.4KB base64). Rewind-on-truncation
  // guards the offset file so no bytes are ever lost.
  const CHUNK_CAP = 12288;
  const POLL_CMD =
    `prev=$(cat ${BRAIN_DIR}/off 2>/dev/null || echo 0); ` +
    `size=$(wc -c < ${BRAIN_DIR}/sse.log 2>/dev/null || echo 0); ` +
    `if [ "$size" -gt "$prev" ]; then ` +
    `nb=$(tail -c +"$((prev+1))" ${BRAIN_DIR}/sse.log 2>/dev/null | head -c ${CHUNK_CAP} | wc -c); ` +
    `echo "CHUNK:$nb:"; tail -c +"$((prev+1))" ${BRAIN_DIR}/sse.log 2>/dev/null | head -c ${CHUNK_CAP} | base64 -w0; echo; ` +
    `echo $((prev+nb)) > ${BRAIN_DIR}/off; fi; echo "SIZE:$size"`;

  let lastSize = -1;
  let stablePolls = 0;
  let zeroBytesMs = 0;
  const loopStart = Date.now();
  const dbg = !!process.env.PXBRAIN_DEBUG;
  const rewind = async (nb: number): Promise<void> => {
    await brainExec(key, id, `cur=$(cat ${BRAIN_DIR}/off 2>/dev/null || echo 0); echo $((cur > ${nb} ? cur - ${nb} : 0)) > ${BRAIN_DIR}/off`, 15);
  };
  while (!done && Date.now() < deadline && !callbacks.signal.aborted) {
    await new Promise((r) => setTimeout(r, 1100));
    const poll = await brainExec(key, id, POLL_CMD, 30);
    if (dbg) {
      console.log(`[pxbrain] poll ok=${poll.ok} out=${JSON.stringify(poll.output.slice(0, 80))}`);
    }
    if (poll.ok) {
      const chunkMatch = poll.output.match(/CHUNK:(\d+):\n([A-Za-z0-9+/=]*)/);
      if (chunkMatch) {
        const nb = parseInt(chunkMatch[1], 10);
        const b64 = chunkMatch[2];
        const expect = Math.ceil(nb / 3) * 4;
        if (b64.length < expect) {
          // Runner truncated the output — rewind the offset and retry next poll.
          if (dbg) console.log(`[pxbrain] truncated chunk (${b64.length}/${expect}) — rewinding ${nb}B`);
          await rewind(nb);
          continue;
        }
        try {
          parseChunk(Buffer.from(b64, 'base64').toString('utf8'));
        } catch { /* malformed poll chunk — skip */ }
      }
      const sizeMatch = poll.output.match(/SIZE:(\d+)/);
      const size = sizeMatch ? parseInt(sizeMatch[1], 10) : -1;
      // First-byte watchdog: the brain must START streaming within 45s.
      // Zero bytes that long means llama-server is wedged (zombie request,
      // cold OOM, etc.) — kill the curl and fail fast instead of hanging.
      if (size === 0) {
        zeroBytesMs = Date.now() - loopStart;
        if (zeroBytesMs > 75_000) {
          await brainExec(key, id, `pkill -x curl 2>/dev/null; rm -f ${BRAIN_DIR}/req.new ${BRAIN_DIR}/req.run; true`, 15).catch(() => {});
          throw new Error('Physix Edge: brain did not start streaming within 75s (server wedged — it will heal on the next turn)');
        }
      } else if (size > 0) {
        zeroBytesMs = 0;
      }
      if (size >= 0) {
        if (size === lastSize) stablePolls++;
        else {
          stablePolls = 0;
          lastSize = size;
        }
        // Stream complete: size stopped growing for ~2-3s ([DONE] normally sets
        // done earlier; this catches curl exits without the marker).
        if (!done && size > 0 && stablePolls >= 2) {
          await new Promise((r) => setTimeout(r, 900));
          const last = await brainExec(key, id, POLL_CMD, 30);
          if (last.ok) {
            const m2 = last.output.match(/CHUNK:(\d+):\n([A-Za-z0-9+/=]*)/);
            if (m2) {
              const nb2 = parseInt(m2[1], 10);
              const expect2 = Math.ceil(nb2 / 3) * 4;
              if (m2[2].length >= expect2) {
                try {
                  parseChunk(Buffer.from(m2[2], 'base64').toString('utf8'));
                } catch { /* skip */ }
              }
            }
          }
          done = true; // curl is gone — deliver what streamed
        }
      }
    }
    // !ok → transient toolbox failure — keep polling until the deadline
  }
  if (callbacks.signal.aborted) {
    await brainExec(key, id, `pkill -f "curl -sN" 2>/dev/null; rm -f ${BRAIN_DIR}/sse.log ${BRAIN_DIR}/off`, 15).catch(() => {});
  }

  return {
    text,
    toolCalls: [...toolAcc.values()].filter((tc) => tc.name),
    usage,
  };
}

export const PHYSIX_EDGE_PROVIDER_MODEL = PHYSIX_EDGE_MODEL_ID;
