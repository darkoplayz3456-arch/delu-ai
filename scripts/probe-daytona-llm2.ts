/**
 * Step 2 of the Daytona LLM feasibility probe: cgroup limits + llama.cpp
 * benchmark with a small GGUF. Needs a running sandbox id as env SBX_ID.
 */
const KEY = (process.env.DAYTONA_API_KEY || '').trim();
const BASE = 'https://app.daytona.io/api';
const PROXY = 'https://proxy.app.daytona.io/toolbox';
const SBX_ID = (process.env.SBX_ID || '').trim();

if (!KEY || !SBX_ID) {
  console.error('DAYTONA_API_KEY or SBX_ID missing');
  process.exit(1);
}

async function exec(command: string, cwd = '/home/daytona', timeoutSec = 240): Promise<{ exitCode: number; result: string }> {
  const res = await fetch(`${PROXY}/${SBX_ID}/process/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ command, cwd, envs: { TERM: 'dumb', NO_COLOR: '1' }, timeout: timeoutSec }),
    signal: AbortSignal.timeout((timeoutSec + 30) * 1000),
  }).catch((e) => { throw new Error(`exec failed: ${e}`); });
  const text = await res.text();
  if (!res.ok) throw new Error(`/process/execute → ${res.status}: ${text.slice(0, 300)}`);
  const j = JSON.parse(text);
  return { exitCode: j.exitCode, result: j.result ?? j.stdout ?? '' };
}

async function main() {
  console.log('=== CGROUP LIMITS ===');
  const cg = await exec(
    'echo "cpu.max: $(cat /sys/fs/cgroup/cpu.max 2>/dev/null || echo unknown)"; ' +
    'echo "memory.max: $(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo unknown)"',
    '/home/daytona', 30,
  );
  console.log(cg.result);

  console.log('=== DOWNLOAD LLAMA.CPP STATIC BUILD ===');
  const rel = await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/b13646', {
    signal: AbortSignal.timeout(30_000),
    headers: { 'User-Agent': 'physix-probe' },
  }).then((r) => r.json());
  const asset = (rel.assets ?? []).find((a: any) => a.name === 'llama-b13646-bin-ubuntu-x64.tar.gz');
  if (!asset) throw new Error('no ubuntu-x64 asset: ' + (rel.assets ?? []).map((a: any) => a.name).join(', '));
  console.log('release:', rel.tag_name, '| asset:', asset.name);

  const dl = await exec(
    `mkdir -p /home/daytona/llamacpp && cd /home/daytona/llamacpp && curl -sL --retry 2 --max-time 400 -o llama.tar.gz "${asset.browser_download_url}" && tar xzf llama.tar.gz && echo TAR_OK && ` +
    'find /home/daytona/llamacpp -maxdepth 3 -type f \\( -name llama-bench -o -name llama-server -o -name llama-cli \\) | head -6',
    '/home/daytona', 480,
  );
  console.log(dl.result.trim());

  console.log('=== DOWNLOAD QWEN2.5-0.5B Q4_K_M (~420MB) ===');
  const mdl = await exec(
    'cd /home/daytona/llamacpp && curl -sL --retry 2 --max-time 700 -o qwen05b-q4.gguf ' +
    '"https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf" && ls -la qwen05b-q4.gguf',
    '/home/daytona', 900,
  );
  console.log(mdl.result.trim());

  console.log('=== LLAMA-BENCH ===');
  const benchBin = dl.result.split('\n').find((l) => l.includes('llama-bench'))?.trim();
  if (!benchBin) throw new Error('llama-bench not found');
  // threads: use the cgroup-effective CPU count (cap 8 for sanity)
  const nproc = parseInt((await exec('nproc', '/home/daytona', 15)).result.trim() || '4', 10);
  const threads = Math.min(nproc, 8);
  console.log(`threads used: ${threads} (of ${nproc} visible)`);
  const bench = await exec(`${benchBin} -m /home/daytona/llamacpp/qwen05b-q4.gguf -t ${threads} 2>/dev/null | tail -10`, '/home/daytona', 600);
  console.log(bench.result);

  console.log('=== LLAMA-SERVER SMOKE (OpenAI-compatible endpoint) ===');
  const serverBin = dl.result.split('\n').find((l) => l.includes('llama-server'))?.trim();
  if (serverBin) {
    const smoke = await exec(
      `nohup ${serverBin} -m /home/daytona/llamacpp/qwen05b-q4.gguf -t ${threads} --port 8080 > /home/daytona/llamacpp/server.log 2>&1 & sleep 8; ` +
      `curl -s --max-time 180 http://127.0.0.1:8080/v1/chat/completions -H "Content-Type: application/json" ` +
      `-d '{"model":"physix-local","messages":[{"role":"user","content":"Count from 1 to 20."}],"max_tokens":60,"temperature":0}' | head -c 700; ` +
      `echo; echo "--- server timing ---"; grep -oE "(prompt eval time|eval time|total time)=[0-9. .]*ms|tokens per second[^\\n]*" /home/daytona/llamacpp/server.log | tail -6; pkill -f llama-server || true`,
      '/home/daytona', 300,
    );
    console.log(smoke.result);
  }
  console.log('=== PROBE DONE ===');
}

main().catch((e) => {
  console.error('PROBE FAILED:', e.message);
  process.exit(1);
});
