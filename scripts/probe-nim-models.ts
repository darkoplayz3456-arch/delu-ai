/**
 * Physix Cloud — NVIDIA NIM heavyweight probe.
 * Serial, real streaming chat + real tool call per candidate, one retry on
 * 429/5xx, 150s cap. Results print one line per model, incremental.
 * Run: bun scripts/probe-nim-models.ts
 */
import { readFileSync } from "fs";
import { createHash } from "crypto";

const K_A = "9f2c7ae1b34d5a80c6e2f1b7d9a4c3e5";
const K_B = "physix-cloud-seal-v1";

function keystream(name: string, length: number): Buffer {
  const material = `${K_B}:${name}:${K_A}`;
  const chunks: Buffer[] = [];
  let counter = 0;
  let acc = Buffer.alloc(0);
  while (acc.length < length) {
    const h = createHash("sha256").update(`${material}:${counter}`).digest();
    chunks.push(h);
    acc = Buffer.concat(chunks);
    counter++;
  }
  return acc.subarray(0, length);
}

function getSecret(name: string): string {
  try {
    const blob = readFileSync("/home/z/my-project/server/secrets.enc", "utf8");
    if (blob.startsWith("PXV3:")) {
      const wrapped = Buffer.from(blob.slice(5).trim(), "base64");
      const ks = keystream("physix-vault-wrap-v3", wrapped.length);
      const json = Buffer.alloc(wrapped.length);
      for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ ks[i];
      const map = JSON.parse(json.toString("utf8")) as Record<string, string>;
      const v = map[name];
      if (v) {
        if (!v.startsWith("enc:v1:")) return v;
        const data = Buffer.from(v.slice("enc:v1:".length), "base64");
        const ks2 = keystream(name, data.length);
        const out = Buffer.alloc(data.length);
        for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks2[i];
        const text = out.toString("utf8");
        if (text.endsWith("|px")) return text.slice(0, -3);
        return text;
      }
    }
  } catch { /* fall through */ }
  const line = readFileSync("/home/z/my-project/.env", "utf8").split("\n").find((l) => l.startsWith(`${name}=`));
  const raw = (line?.slice(name.length + 1) ?? "").trim().replace(/^"/, "").replace(/"+$/, "");
  if (!raw) return "";
  if (!raw.startsWith("enc:v1:")) return raw;
  const data = Buffer.from(raw.slice("enc:v1:".length), "base64");
  const ks = keystream(name, data.length);
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks[i];
  const text = out.toString("utf8");
  return text.endsWith("|px") ? text.slice(0, -3) : "";
}

const KEY = getSecret("NVIDIA_API_KEY");
if (!KEY) {
  console.error("NVIDIA_API_KEY not found");
  process.exit(1);
}
const BASE = "https://integrate.api.nvidia.com/v1";

const CANDIDATES = [
  "moonshotai/kimi-k3.1-pro",
  "stepfun-ai/step-5-preview",
  "minimaxai/minimax-m3.1-flash",
  "nvidia/ising-calibration-1.5-31b",
  "bigcode/starcoder2-15b",
  "google/gemma-3-12b-it",
  "nvidia/cosmos-reason2-8b",
];

const TOOLS = [
  {
    type: "function",
    function: {
      name: "run_shell",
      description: "Execute a shell command on the agent sandbox",
      parameters: {
        type: "object",
        properties: { command: { type: "string" }, cwd: { type: "string" } },
        required: ["command"],
      },
    },
  },
];

interface OnceResult {
  ok: boolean;
  status?: number;
  detail?: string;
  text?: string;
  toolName?: string;
  toolArgs?: string;
  thinking?: boolean;
  firstChunkMs?: number;
  totalMs?: number;
  usage?: { prompt?: number; completion?: number };
}

async function streamOnce(body: Record<string, unknown>, timeoutMs = 150_000): Promise<OnceResult> {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ ...body, stream: true }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok || !res.body) {
    return { ok: false, status: res.status, detail: (await res.text().catch(() => "")).slice(0, 160) };
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  let toolName = "";
  let toolArgs = "";
  let thinking = false;
  let firstChunkMs = 0;
  let usage: OnceResult["usage"] | undefined;
  const t0 = Date.now();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!firstChunkMs) firstChunkMs = Date.now() - t0;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;
      try {
        const j = JSON.parse(payload);
        if (j.usage) usage = { prompt: j.usage.prompt_tokens, completion: j.usage.completion_tokens };
        const d = j.choices?.[0]?.delta;
        if (d?.reasoning_content) thinking = true;
        if (d?.content) text += d.content;
        const tc = d?.tool_calls?.[0];
        if (tc?.function?.name) toolName = tc.function.name;
        if (tc?.function?.arguments) toolArgs += tc.function.arguments;
      } catch { /* partial */ }
    }
    if ((text.length > 300 && !body.tools) || toolName || (text.length > 120 && body.tools)) break;
  }
  try { reader.releaseLock(); } catch { /* ignore */ }
  try { reader.cancel(); } catch { /* ignore */ }
  return { ok: true, text, toolName, toolArgs, thinking, firstChunkMs, totalMs: Date.now() - t0, usage };
}

async function withRetry(model: string, body: Record<string, unknown>): Promise<OnceResult> {
  let r = await streamOnce({ model, ...body });
  if (!r.ok && r.status && (r.status === 429 || r.status >= 500 || r.status === 0)) {
    await new Promise((res) => setTimeout(res, 12_000));
    r = await streamOnce({ model, ...body });
  }
  return r;
}

async function main() {
  for (const m of CANDIDATES) {
    const line = (s: string) => console.log(s);
    try {
      // 1) plain chat
      const r = await withRetry(m, {
        messages: [{ role: "user", content: "Reply with exactly: PROBE_OK" }],
        max_tokens: 2000,
      });
      const chat = !r.ok
        ? `FAIL ${r.status}: ${(r.detail ?? "").slice(0, 80)}`
        : (r.text ?? "").includes("PROBE_OK")
          ? `OK ttft=${r.firstChunkMs}ms`
          : `ODD ttft=${r.firstChunkMs}ms "${(r.text ?? "").slice(0, 60)}"`;
      await new Promise((res) => setTimeout(res, 9_000));

      // 2) tool call
      const r2 = await withRetry(m, {
        messages: [{ role: "user", content: "List the files in /workspace using the run_shell tool." }],
        tools: TOOLS,
        tool_choice: "auto",
        max_tokens: 2000,
      });
      const tool = !r2.ok
        ? `TOOL_FAIL ${r2.status}: ${(r2.detail ?? "").slice(0, 60)}`
        : r2.toolName
          ? `TOOL_OK ${r2.toolName}(${(r2.toolArgs ?? "").slice(0, 40)}) ttft=${r2.firstChunkMs}ms`
          : `NO_TOOL "${(r2.text ?? "").slice(0, 50)}"`;
      const think = r.thinking || r2.thinking ? " [reasoning]" : "";
      line(`${m.padEnd(40)} chat=${chat.padEnd(24)} ${tool}${think}`);
    } catch (e) {
      line(`${m.padEnd(40)} ERR ${e instanceof Error ? e.message.slice(0, 110) : e}`);
    }
    await new Promise((res) => setTimeout(res, 9_000));
  }
  console.log("PROBE_DONE");
}

main();
