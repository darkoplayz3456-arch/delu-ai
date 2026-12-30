/**
 * FLEET PROBE V2 — re-verifies every CURRENT registry model (chat + tool call)
 * and probes NEW upstream candidates from the live OpenRouter catalog so the
 * fleet can expand with only verified members.
 */
import { readFileSync, writeFileSync } from "fs";
import { createHash } from "crypto";

// ---- vault unlock (PXV3, same scheme as src/lib/secrets.ts) ----
const K_A = "9f2c7ae1b34d5a80c6e2f1b7d9a4c3e5";
const K_B = "physix-cloud-seal-v1";
const PREFIX = "enc:v1:";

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
function unseal(name: string, sealed: string): string | null {
  try {
    const raw = Buffer.from(sealed, "base64");
    const ks = keystream(name, raw.length);
    const out = Buffer.alloc(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ ks[i];
    const text = out.toString("utf8");
    return text.endsWith("|px") ? text.slice(0, -3) : null;
  } catch {
    return null;
  }
}
function loadVault(): Record<string, string> {
  const blob = readFileSync("/home/z/my-project/server/secrets.enc", "utf8").trim();
  const wrapped = Buffer.from(blob.slice("PXV3:".length).trim(), "base64");
  const ks = keystream("physix-vault-wrap-v3", wrapped.length);
  const json = Buffer.alloc(wrapped.length);
  for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ ks[i];
  return JSON.parse(json.toString("utf8")) as Record<string, string>;
}
function getSecret(name: string): string {
  const vault = loadVault()[name] ?? "";
  return vault ? unseal(name, vault.startsWith(PREFIX) ? vault.slice(PREFIX.length) : "") ?? "" : "";
}

const NVIDIA = getSecret("NVIDIA_API_KEY");
const OPENROUTER = getSecret("OPENROUTER_API_KEY");
console.log(`keys: nvidia=${NVIDIA ? "present" : "MISSING"} openrouter=${OPENROUTER ? "present" : "MISSING"}`);

interface Entry { id: string; upstream: string; provider: "nvidia" | "openrouter"; note?: string }

// ---- CURRENT registry (id -> upstream alias from src/lib/providers.ts) ----
const CURRENT: Entry[] = [
  { id: "core/cloud-one", upstream: "nvidia/nemotron-3.5-super-vl-120b-a12b", provider: "nvidia" },
  { id: "nvidia/nemotron-3.5-super-vl-120b-a12b", upstream: "nvidia/nemotron-3.5-super-vl-120b-a12b", provider: "nvidia" },
  { id: "nvidia/nemotron-3.5-lightning-30b-a3b", upstream: "nvidia/nemotron-3.5-lightning-30b-a3b", provider: "nvidia" },
  { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", upstream: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", provider: "nvidia" },
  { id: "qwen/qwen4-35b-a3b", upstream: "qwen/qwen4-35b-a3b", provider: "nvidia" },
  { id: "poolside/laguna-xs-2.1", upstream: "poolside/laguna-xs-2.1", provider: "nvidia", note: "missing-from-catalog?" },
  { id: "thinkingmachines/inkling-2-mini", upstream: "thinkingmachines/inkling-2-mini", provider: "openrouter" },
  { id: "thinkingmachines/inkling-2-small", upstream: "thinkingmachines/inkling-2-small", provider: "openrouter" },
  { id: "unbound/unbound-x1", upstream: "nvidia/nemotron-3.5-lightning-30b-a3b", provider: "nvidia" },
  { id: "beast/beast-1m", upstream: "nvidia/nemotron-3.5-super-vl:free", provider: "openrouter" },
  { id: "beast/flint", upstream: "recursive/flint-v1.1:free", provider: "openrouter" },
  { id: "beast/volt", upstream: "nvidia/nemotron-3.5-lightning:free", provider: "openrouter" },
  { id: "beast/flash-1m", upstream: "deepseek/deepseek-v4-flash-0731", provider: "openrouter" },
  { id: "beast/coder-1m", upstream: "qwen/qwen4-35b-a3b", provider: "openrouter" },
  { id: "beast/leviathan-120b", upstream: "openai/gpt-oss-120b", provider: "openrouter" },
  { id: "beast/omni-1m", upstream: "deepseek/deepseek-v4.1-flash-1214", provider: "openrouter" },
  { id: "beast/savant", upstream: "subquadratic/subq-savant-1.5", provider: "openrouter" },
  { id: "beast/drift", upstream: "deepseek/deepseek-v4.1-flash-1214", provider: "openrouter" },
  { id: "beast/zephyr", upstream: "deepseek/deepseek-v4.1-flash-1017", provider: "openrouter" },
  { id: "beast/storm", upstream: "mistralai/mistral-5-flash", provider: "openrouter" },
  { id: "beast/nano", upstream: "mistralai/mistral-5-nano", provider: "openrouter" },
  { id: "beast/wave", upstream: "tencent/hy4-flash", provider: "openrouter" },
  { id: "beast/tide", upstream: "tencent/hy4", provider: "openrouter" },
  { id: "beast/prism", upstream: "minimax/minimax-m3.1-flash", provider: "openrouter" },
  { id: "beast/spark", upstream: "inclusionai/ling-3.1-flash", provider: "openrouter" },
  { id: "beast/swift", upstream: "xiaomi/mimo-v2.6-flash", provider: "openrouter" },
  { id: "beast/quantum", upstream: "particle-ai/particle-1", provider: "openrouter" },
  { id: "beast/titan", upstream: "reflection/beam-1.0-501b-a23b", provider: "openrouter" },
  { id: "beast/kimi-3", upstream: "moonshotai/kimi-k3", provider: "openrouter" },
  { id: "beast/deepseek-pro", upstream: "deepseek/deepseek-v4-pro", provider: "openrouter" },
  { id: "beast/qwen3-235b", upstream: "qwen/qwen3-235b-a22b-2507", provider: "openrouter" },
  { id: "beast/kimi-coder", upstream: "moonshotai/kimi-k2.7-code", provider: "openrouter" },
  { id: "beast/intellect", upstream: "prime-intellect/intellect-4", provider: "openrouter" },
  { id: "beast/flash-3.7", upstream: "qwen/qwen3.7-flash", provider: "openrouter" },
  { id: "beast/nova-flash", upstream: "deepseek/deepseek-v4.1-flash", provider: "openrouter" },
  { id: "beast/hydra-4.1", upstream: "tencent/hy4.1-flash", provider: "openrouter" },
  { id: "beast/vision-30b", upstream: "qwen/qwen3-vl-30b-a3b-instruct", provider: "openrouter" },
  { id: "beast/seed-2", upstream: "bytedance-seed/seed-2.0-mini", provider: "openrouter" },
  { id: "beast/kimi-3.2-flash", upstream: "moonshotai/kimi-k3.2-flash", provider: "openrouter" },
  { id: "beast/muse", upstream: "meta/muse-glimmer-1.5", provider: "openrouter" },
  { id: "beast/flint-2", upstream: "~recursive/flint-latest:free", provider: "openrouter" },
  { id: "beast/pico", upstream: "liquid/lfm-3-1.7b:free", provider: "openrouter" },
];

// ---- NEW candidates (from live OpenRouter catalog, non-GLM) ----
const CANDIDATES: Entry[] = [
  { id: "cand/gemini-3.8-flash", upstream: "google/gemini-3.8-flash", provider: "openrouter" },
  { id: "cand/gemini-3.7-flash", upstream: "google/gemini-3.7-flash", provider: "openrouter" },
  { id: "cand/qwen3.8-flash", upstream: "qwen/qwen3.8-flash", provider: "openrouter" },
  { id: "cand/qwen3.8-omni", upstream: "qwen/qwen3.8-omni-flash", provider: "openrouter" },
  { id: "cand/minimax-m4", upstream: "minimax/minimax-m4", provider: "openrouter" },
  { id: "cand/ernie-5.5-flash", upstream: "baidu/ernie-5.5-flash-preview", provider: "openrouter" },
  { id: "cand/ling-3.2-flash", upstream: "inclusionai/ling-3.2-flash", provider: "openrouter" },
  { id: "cand/solar-mini-4.5", upstream: "upstage/solar-mini-4-5", provider: "openrouter" },
  { id: "cand/ds-v4-flash-vision", upstream: "deepseek/deepseek-v4-flash-vision-exp", provider: "openrouter" },
  { id: "cand/gemini-omni-1.2", upstream: "google/gemini-omni-1.2-flash", provider: "openrouter" },
  { id: "cand/aion-3.5-mini", upstream: "aion-labs/aion-3.5-mini", provider: "openrouter" },
  { id: "cand/intellect-4-free", upstream: "prime-intellect/intellect-4:free", provider: "openrouter" },
];

interface ProbeResult {
  id: string; upstream: string; provider: string;
  chatOk: boolean; chatMs: number; chatError?: string;
  toolOk: boolean; toolMs: number; toolError?: string;
  replyHead?: string;
}

const TOOL_DEF = {
  type: "function",
  function: {
    name: "write_file",
    description: "Write a file to the workspace",
    parameters: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
      required: ["path", "content"],
    },
  },
};

async function probeOne(entry: Entry): Promise<ProbeResult> {
  const base = entry.provider === "nvidia" ? "https://integrate.api.nvidia.com/v1" : "https://openrouter.ai/api/v1";
  const key = entry.provider === "nvidia" ? NVIDIA : OPENROUTER;
  const r: ProbeResult = { id: entry.id, upstream: entry.upstream, provider: entry.provider, chatOk: false, chatMs: 0, toolOk: false, toolMs: 0 };
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${key}`,
    "HTTP-Referer": "https://android-agent.vercel.app",
    "X-Title": "K K Cloud",
  };
  // CHAT probe (streaming, tolerate reasoning-only streams)
  const t0 = Date.now();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 60_000);
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST", headers,
      body: JSON.stringify({ model: entry.upstream, messages: [{ role: "user", content: "Reply with exactly: PONG" }], stream: true, stream_options: { include_usage: true }, max_tokens: 700 }),
      signal: ctl.signal,
    });
    if (!res.ok) {
      clearTimeout(timer);
      r.chatError = `${res.status} ${(await res.text()).slice(0, 140).replace(/\s+/g, " ")}`;
    } else {
      let text = "", saw = false;
      const reader = res.body!.getReader(); const dec = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) !== -1) {
          const ev = buf.slice(0, idx); buf = buf.slice(idx + 2);
          for (const line of ev.split("\n")) {
            const t = line.trim();
            if (!t.startsWith("data:")) continue;
            const p = t.slice(5).trim();
            if (!p || p === "[DONE]") continue;
            try {
              const j = JSON.parse(p) as { choices?: { delta?: { content?: string; reasoning_content?: string; reasoning?: string } }[] };
              const d = j.choices?.[0]?.delta;
              if (d) { saw = true; if (d.content) text += d.content; }
            } catch { /* ignore */ }
          }
        }
      }
      clearTimeout(timer);
      r.chatMs = Date.now() - t0;
      r.chatOk = saw && text.trim().length > 0;
      r.replyHead = text.trim().slice(0, 12);
      if (!r.chatOk) r.chatError = `empty stream (saw=${saw})`;
    }
  } catch (e) {
    r.chatMs = Date.now() - t0;
    r.chatError = (e as Error).message.slice(0, 90);
  }
  // TOOL probe
  const t1 = Date.now();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 45_000);
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST", headers,
      body: JSON.stringify({
        model: entry.upstream,
        messages: [{ role: "user", content: "Write a file hello.txt containing hi. Use the tool." }],
        tools: [TOOL_DEF], tool_choice: "auto", stream: true, max_tokens: 400,
      }),
      signal: ctl.signal,
    });
    if (!res.ok) {
      clearTimeout(timer);
      r.toolError = `${res.status} ${(await res.text()).slice(0, 120).replace(/\s+/g, " ")}`;
    } else {
      let sawTool = false, sawAny = false;
      const reader = res.body!.getReader(); const dec = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) !== -1) {
          const ev = buf.slice(0, idx); buf = buf.slice(idx + 2);
          for (const line of ev.split("\n")) {
            const t = line.trim();
            if (!t.startsWith("data:")) continue;
            const p = t.slice(5).trim();
            if (!p || p === "[DONE]") continue;
            try {
              const j = JSON.parse(p) as { choices?: { delta?: { tool_calls?: { function?: { name?: string } }[] } }[] };
              const d = j.choices?.[0]?.delta;
              if (d) { sawAny = true; if (d.tool_calls?.length) sawTool = true; }
            } catch { /* ignore */ }
          }
        }
      }
      clearTimeout(timer);
      r.toolMs = Date.now() - t1;
      r.toolOk = sawTool;
      if (!sawTool) r.toolError = sawAny ? "streamed but no tool call" : "empty stream";
    }
  } catch (e) {
    r.toolMs = Date.now() - t1;
    r.toolError = (e as Error).message.slice(0, 90);
  }
  return r;
}

async function runBatch(list: Entry[], label: string) {
  console.log(`\n===== ${label} (${list.length}) =====`);
  const out: ProbeResult[] = [];
  for (let i = 0; i < list.length; i += 6) {
    const batch = list.slice(i, i + 6);
    const results = await Promise.all(batch.map(probeOne));
    for (const r of results) {
      const chat = r.chatOk ? `OK ${r.chatMs}ms` : `FAIL ${r.chatError ?? ""}`;
      const tool = r.toolOk ? `TOOL-OK ${r.toolMs}ms` : `TOOL-FAIL ${r.toolError ?? ""}`;
      console.log(`${r.id.padEnd(34)} ${chat.padEnd(34)} ${tool}`);
      out.push(r);
    }
  }
  return out;
}

const current = await runBatch(CURRENT, "CURRENT REGISTRY");
const candidates = await runBatch(CANDIDATES, "NEW CANDIDATES");
writeFileSync("/home/z/my-project/scripts/fleet-probe-v2-result.json", JSON.stringify({ current, candidates }, null, 1));
console.log(`\nsaved scripts/fleet-probe-v2-result.json`);
console.log(`current fully OK: ${current.filter((r) => r.chatOk && r.toolOk).length}/${current.length}`);
console.log(`candidates fully OK: ${candidates.filter((r) => r.chatOk && r.toolOk).length}/${candidates.length}`);
