/**
 * Daytona self-hosted model feasibility probe:
 * 1) find/create a sandbox, exec hardware probe (CPU/RAM/GPU/disk)
 * 2) download llama.cpp static build + a small GGUF, run llama-bench
 *    → REAL tokens/s numbers on the actual VM hardware
 * Run: DAYTONA_API_KEY=$(...) bun scripts/probe-daytona-llm.ts
 */
const KEY = (process.env.DAYTONA_API_KEY || '').trim();
const BASE = 'https://app.daytona.io/api';
const PROXY = 'https://proxy.app.daytona.io/toolbox';

if (!KEY) {
  console.error('DAYTONA_API_KEY missing');
  process.exit(1);
}

async function api(path: string, init: RequestInit = {}, timeoutMs = 60_000) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((e) => { throw new Error(`API ${path} failed: ${e}`); });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* raw */ }
  if (!res.ok) throw new Error(`API ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return json ?? text;
}

async function main() {
  const list = await api('/sandbox', {}, 20_000);
  const items: any[] = list.items ?? [];
  console.log('sandboxes:', items.length, '| states:', items.map((s) => s.state).join(','));
  let target = items.find((s) => ['started', 'running'].includes((s.state ?? '').toLowerCase()));
  if (!target) {
    console.log('no running sandbox — starting one...');
    const created = await api('/sandbox', {
      method: 'POST',
      body: JSON.stringify({ snapshot: process.env.DAYTONA_SNAPSHOT || 'daytona-medium' }),
    }, 120_000);
    target = created;
  }
  const id = target.id;
  console.log('sandbox:', target.name, id.slice(0, 8), '| snapshot:', target.snapshotName ?? target.snapshot, '| cpu/mem/disk:', target.cpu, target.memory, target.disk);

  const tb = `${PROXY}/${id}`;
  const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` };

  async function exec(command: string, cwd = '/root', timeoutSec = 240): Promise<{ exitCode: number; result: string }> {
    const res = await fetch(`${tb}/process/execute`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ command, cwd, envs: { TERM: 'dumb', NO_COLOR: '1' }, timeout: timeoutSec }),
      signal: AbortSignal.timeout((timeoutSec + 30) * 1000),
    }).catch((e) => { throw new Error(`exec failed: ${e}`); });
    const text = await res.text();
    if (!res.ok) throw new Error(`/process/execute → ${res.status}: ${text.slice(0, 300)}`);
    const j = JSON.parse(text);
    return { exitCode: j.exitCode, result: j.result ?? j.stdout ?? '' };
  }

  console.log('\n=== HARDWARE PROBE ===');
  const hw = await exec(
    'uname -m && nproc && lscpu 2>/dev/null | grep -E "Model name|CPU\\(s\\)|MHz" | head -4 && free -g | head -2 && df -h / | tail -1 && ' +
    '(ls /dev/nvidia* 2>/dev/null || echo "no NVIDIA devices") && ' +
    '(which nvidia-smi >/dev/null 2>&1 && nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "no nvidia-smi")',
    '/root', 60,
  );
  console.log(hw.result);

  if (process.env.HW_ONLY) {
    console.log('HW_ONLY mode — stopping here');
    return;
  }

  console.log('=== LLAMA.CPP SETUP (static build) ===');
  // latest llama.cpp release static ubuntu build
  const rel = await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases/latest', {
    signal: AbortSignal.timeout(30_000),
    headers: { 'User-Agent': 'physix-probe' },
  }).then((r) => r.json());
  const asset = (rel.assets ?? []).find((a: any) => /bin-ubuntu-x64\.zip$/.test(a.name));
  if (!asset) throw new Error('no ubuntu-x64 asset in latest release: ' + (rel.assets ?? []).map((a: any) => a.name).join(', '));
  console.log('release:', rel.tag_name, '| asset:', asset.name, `(${(asset.size / 1024 / 1024).toFixed(1)}MB)`);

  await exec(
    `mkdir -p /opt/llamacpp && cd /opt/llamacpp && ` +
    `curl -sL --max-time 300 -o llama.zip "${asset.browser_download_url}" && unzip -oq llama.zip && ls`,
    '/root', 360,
  );
  const binList = await exec('find /opt/llamacpp -maxdepth 3 -name "llama-bench" -o -maxdepth 3 -name "llama-server" | head -4', '/root', 30);
  console.log('bins:', binList.result.trim());

  console.log('=== MODEL DOWNLOAD (Qwen2.5-0.5B-Instruct Q4_K_M) ===');
  await exec(
    'cd /opt/llamacpp && curl -sL --max-time 600 -o qwen05b-q4.gguf ' +
    '"https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf" && ls -la qwen05b-q4.gguf',
    '/root', 700,
  );

  const benchBin = binList.result.split('\n').find((l) => l.includes('llama-bench'))?.trim();
  if (!benchBin) throw new Error('llama-bench binary not found');
  console.log('=== LLAMA-BENCH (real tok/s) ===');
  const bench = await exec(
    `${benchBin} -m /opt/llamacpp/qwen05b-q4.gguf -t ${'$(nproc)'} 2>/dev/null | tail -8`,
    '/root', 420,
  );
  console.log(bench.result);

  console.log('=== LLAMA-SERVER SMOKE TEST (OpenAI-compatible) ===');
  const serverBin = binList.result.split('\n').find((l) => l.includes('llama-server'))?.trim();
  if (serverBin) {
    // start server in background, probe it, kill it
    const start = await exec(
      `nohup ${serverBin} -m /opt/llamacpp/qwen05b-q4.gguf -t $(nproc) --port 8080 > /opt/llamacpp/server.log 2>&1 & sleep 6; ` +
      `curl -s --max-time 120 http://127.0.0.1:8080/v1/chat/completions -H "Content-Type: application/json" ` +
      `-d '{"model":"local","messages":[{"role":"user","content":"Say OK"}],"max_tokens":8,"temperature":0}' | head -c 600; ` +
      `echo; grep -oE "prompt_eval_time=[0-9.]+ ms|eval_time=[0-9.]+ ms|tokens per second[^\"]*" /opt/llamacpp/server.log | tail -4; pkill -f llama-server`,
      '/root', 240,
    );
    console.log(start.result);
  }
  console.log('probe done');
}

main().catch((e) => {
  console.error('PROBE FAILED:', e.message);
  process.exit(1);
});
