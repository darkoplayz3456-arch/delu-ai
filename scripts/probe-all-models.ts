/**
 * FULL FLEET PROBE — tests every model in src/lib/models.ts registry with a
 * real streaming chat completion AND a real tool call. Parallel batches of 6.
 * Output: models-probe-result.json + console table.
 */
import { readFileSync } from "fs";
import { createHash } from "crypto";
import { writeFileSync } from "fs";

// ---- vault unlock (PXV3 vault file, same scheme as src/lib/secrets.ts) ----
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
console.log(`keys: nvidia=${NVIDIA ? "present(" + NVIDIA.length + ")" : "MISSING"} openrouter=${OPENROUTER ? "present(" + OPENROUTER.length + ")" : "MISSING"}`);

// ---- full registry: public id -> upstream + provider ----
const REGISTRY: { id: string; upstream: string; provider: "nvidia" | "openrouter" }[] = [
  { id: "core/cloud-one", upstream: "nvidia/nemotron-3.5-super-vl-120b-a12b", provider: "nvidia" },
  { id: "nvidia/nemotron-3.5-super-vl-120b-a12b", upstream: "nvidia/nemotron-3.5-super-vl-120b-a12b", provider: "nvidia" },
  { id: "nvidia/nemotron-3.5-lightning-30b-a3b", upstream: "nvidia/nemotron-3.5-lightning-30b-a3b", provider: "nvidia" },
  { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", upstream: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", provider: "nvidia" },
  { id: "qwen/qwen4-35b-a3b", upstream: "qwen/qwen4-35b-a3b", provider: "nvidia" },
  { id: "poolside/laguna-xs-2.1", upstream: "poolside/laguna-xs-2.1", provider: "nvidia" },
  { id: "thinkingmachines/inkling-2-mini", upstream: "thinkingmachines/inkling-2-mini", provider: "openrouter" },
  { id: "thinkingmachines/inkling-2-small", upstream: "thinkingmachines/inkling-2-small", provider: "openrouter" },
  { id: "unbound/unbound-x1", upstream: "nvidia/nemotron-3.5-lightning-30b-a3b", provider: "nvidia" },
  { id: "beast/flash-1m", upstream: "deepseek/deepseek-v4-flash-0731", provider: "openrouter" },
  { id: "beast/coder-1m", upstream: "qwen/qwen4-35b-a3b", provider: "openrouter" },
  { id: "beast/leviathan-120b", upstream: "openai/gpt-oss-120b", provider: "openrouter" },
  { id: "beast/omni-1m", upstream: "deepseek/deepseek-v4.1-flash-1214", provider: "openrouter" },
  { id: "beast/beast-1m", upstream: "nvidia/nemotron-3.5-super-vl:free", provider: "openrouter" },
  { id: "beast/agent-x", upstream: "scaledown/toolcall:free", provider: "openrouter" },
  { id: "beast/flint", upstream: "recursive/flint-v1.1:free", provider: "openrouter" },
  { id: "beast/volt", upstream: "nvidia/nemotron-3.5-lightning:free", provider: "openrouter" },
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
  { id: "beast/intellect", upstream: "prime-intellect/intellect-4:free", provider: "openrouter" },
  { id: "beast/flash-3.7", upstream: "qwen/qwen3.7-flash", provider: "openrouter" },
  { id: "beast/nova-flash", upstream: "deepseek/deepseek-v4.1-flash", provider: "openrouter" },
  { id: "beast/hydra-4.1", upstream: "tencent/hy4.1-flash", provider: "openrouter" },
  { id: "beast/vision-30b", upstream: "qwen/qwen3-vl-30b-a3b-instruct", provider: "openrouter" },
  { id: "beast/seed-2", upstream: "bytedance-seed/seed-2.0-mini", provider: "openrouter" },
];

interface ProbeResult {
  id: string;
  upstream: string;
  provider: string;
  chatOk: boolean;
  chatMs: number;
  chatError?: string;
  toolOk: boolean;
  toolMs: number;
  toolError?: string;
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

async function probeOne(entry: (typeof REGISTRY)[number]): Promise<ProbeResult> {
  const base = entry.provider === "nvidia" ? "https://integrate.api.nvidia.com/v1" : "https://openrouter.ai/api/v1";
  const key = entry.provider === "nvidia" ? NVIDIA : OPENROUTER;
  const result: ProbeResult = {
    id: entry.id, upstream: entry.upstream, provider: entry.provider,
    chatOk: false, chatMs: 0, toolOk: false, toolMs: 0,
  };
  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${key}`,
    "HTTP-Referer": "https://android-agent.vercel.app",
    "X-Title": "K K Cloud",
  };

  // --- CHAT probe (streaming) ---
  const chatStart = Date.now();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 60_000);
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: entry.upstream,
        messages: [{ role: "user", content: "Reply with exactly: PONG" }],
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: 512,
      }),
      signal: ctl.signal,
    });
    if (!res.ok) {
      const t = await res.text();
      clearTimeout(timer);
      result.chatError = `${res.status} ${t.slice(0, 180).replace(/\s+/g, " ")}`;
    } else {
      let text = "";
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let saw = false;
      outer: while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) !== -1) {
          const ev = buf.slice(0, idx); buf = buf.slice(idx + 2);
          for (const line of ev.split("\n")) {
            const tr = line.trim();
            if (!tr.startsWith("data:")) continue;
            const p = tr.slice(5).trim();
            if (!p || p === "[DONE]") continue;
            try {
              const j = JSON.parse(p);
              const d = j.choices?.[0]?.delta?.content;
              if (d) { saw = true; text += d; if (text.length > 40) break outer; }
            } catch { /* skip */ }
          }
        }
      }
      clearTimeout(timer);
      reader.cancel().catch(() => {});
      result.chatOk = saw;
      result.chatMs = Date.now() - chatStart;
      result.replyHead = text.slice(0, 30).replace(/\s+/g, " ");
      if (!saw) result.chatError = "empty stream";
    }
  } catch (e) {
    result.chatMs = Date.now() - chatStart;
    result.chatError = `${(e as Error).name}: ${(e as Error).message}`.slice(0, 160);
  }

  // --- TOOL probe (only if chat passed; 20s budget) ---
  if (result.chatOk) {
    const tStart = Date.now();
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 30_000);
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: entry.upstream,
          messages: [
            { role: "system", content: "You are a coding agent. Use tools to act." },
            { role: "user", content: "Create the file hello.txt containing the word hi. Use the write_file tool." },
          ],
          tools: [TOOL_DEF],
          tool_choice: "auto",
          stream: true,
          max_tokens: 1024,
        }),
        signal: ctl.signal,
      });
      if (!res.ok) {
        const t = await res.text();
        clearTimeout(timer);
        result.toolError = `${res.status} ${t.slice(0, 140).replace(/\s+/g, " ")}`;
      } else {
        let sawTool = false;
        const reader = res.body!.getReader();
        const dec = new TextDecoder();
        let buf = "";
        outer2: while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf("\n\n")) !== -1) {
            const ev = buf.slice(0, idx); buf = buf.slice(idx + 2);
            for (const line of ev.split("\n")) {
              const tr = line.trim();
              if (!tr.startsWith("data:")) continue;
              const p = tr.slice(5).trim();
              if (!p || p === "[DONE]") continue;
              try {
                const j = JSON.parse(p);
                const tcs = j.choices?.[0]?.delta?.tool_calls;
                if (tcs?.length) { sawTool = true; break outer2; }
              } catch { /* skip */ }
            }
          }
        }
        clearTimeout(timer);
        reader.cancel().catch(() => {});
        result.toolOk = sawTool;
        result.toolMs = Date.now() - tStart;
        if (!sawTool) result.toolError = "no tool call in stream";
      }
    } catch (e) {
      result.toolMs = Date.now() - tStart;
      result.toolError = `${(e as Error).name}: ${(e as Error).message}`.slice(0, 160);
    }
  }
  return result;
}

async function main() {
  const results: ProbeResult[] = [];
  const BATCH = 6;
  for (let i = 0; i < REGISTRY.length; i += BATCH) {
    const batch = REGISTRY.slice(i, i + BATCH);
    console.log(`\n--- batch ${i / BATCH + 1} (${batch.length} models) ---`);
    const done = await Promise.all(batch.map(probeOne));
    for (const r of done) {
      const chat = r.chatOk ? `OK ${r.chatMs}ms` : `FAIL ${r.chatError ?? ""}`;
      const tool = r.toolOk ? `TOOL-OK` : r.chatOk ? `TOOL-FAIL ${r.toolError ?? ""}` : `skipped`;
      console.log(`${r.id.padEnd(38)} ${chat.padEnd(46)} ${tool}`);
      results.push(r);
      writeFileSync("/home/z/my-project/scripts/models-probe-result.json", JSON.stringify(results, null, 2));
    }
  }
  const okChat = results.filter((r) => r.chatOk).length;
  const okTool = results.filter((r) => r.toolOk).length;
  console.log(`\n=== SUMMARY: chat ${okChat}/${results.length} ok, tool ${okTool}/${results.length} ok ===`);
  const dead = results.filter((r) => !r.chatOk);
  if (dead.length) {
    console.log("\nDEAD MODELS:");
    for (const d of dead) console.log(`  ${d.id} -> ${d.upstream}: ${d.chatError}`);
  }
  const noTool = results.filter((r) => r.chatOk && !r.toolOk);
  if (noTool.length) {
    console.log("\nNO-TOOL MODELS:");
    for (const d of noTool) console.log(`  ${d.id} -> ${d.upstream}: ${d.toolError}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
