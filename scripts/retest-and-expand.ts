/**
 * Retest flaky models (intellect 429 x3 retry, poolside 90s budget) and probe
 * NEW candidates from the live OpenRouter catalog for fleet expansion.
 */
import { readFileSync } from "fs";
import { createHash } from "crypto";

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
  } catch { return null; }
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

const OR_HEADERS = {
  "content-type": "application/json",
  authorization: `Bearer ${OPENROUTER}`,
  "HTTP-Referer": "https://android-agent.vercel.app",
  "X-Title": "K K Cloud",
};

async function chatProbe(upstream: string, provider: "nvidia" | "openrouter", timeoutMs = 45_000): Promise<{ ok: boolean; ms: number; err?: string; head?: string }> {
  const base = provider === "nvidia" ? "https://integrate.api.nvidia.com/v1" : "https://openrouter.ai/api/v1";
  const headers = provider === "nvidia"
    ? { "content-type": "application/json", authorization: `Bearer ${NVIDIA}` }
    : OR_HEADERS;
  const start = Date.now();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: upstream,
        messages: [{ role: "user", content: "Reply with exactly: PONG" }],
        stream: true,
        max_tokens: 256,
      }),
      signal: ctl.signal,
    });
    if (!res.ok) {
      const t = await res.text();
      clearTimeout(timer);
      return { ok: false, ms: Date.now() - start, err: `${res.status} ${t.slice(0, 150).replace(/\s+/g, " ")}` };
    }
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
            if (d) { saw = true; text += d; if (text.length > 30) break outer; }
          } catch { /* skip */ }
        }
      }
    }
    clearTimeout(timer);
    reader.cancel().catch(() => {});
    return { ok: saw, ms: Date.now() - start, head: text.slice(0, 25).replace(/\s+/g, " ") };
  } catch (e) {
    return { ok: false, ms: Date.now() - start, err: `${(e as Error).name}` };
  }
}

async function toolProbe(upstream: string, provider: "nvidia" | "openrouter", timeoutMs = 60_000): Promise<{ ok: boolean; ms: number; err?: string }> {
  const base = provider === "nvidia" ? "https://integrate.api.nvidia.com/v1" : "https://openrouter.ai/api/v1";
  const headers = provider === "nvidia"
    ? { "content-type": "application/json", authorization: `Bearer ${NVIDIA}` }
    : OR_HEADERS;
  const start = Date.now();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: upstream,
        messages: [
          { role: "system", content: "You are a coding agent. Use tools to act." },
          { role: "user", content: "Create the file hello.txt containing the word hi. Use the write_file tool." },
        ],
        tools: [{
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
        }],
        tool_choice: "auto",
        stream: true,
        max_tokens: 1024,
      }),
      signal: ctl.signal,
    });
    if (!res.ok) {
      const t = await res.text();
      clearTimeout(timer);
      return { ok: false, ms: Date.now() - start, err: `${res.status} ${t.slice(0, 120).replace(/\s+/g, " ")}` };
    }
    let sawTool = false;
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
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
            if (j.choices?.[0]?.delta?.tool_calls?.length) { sawTool = true; break outer; }
          } catch { /* skip */ }
        }
      }
    }
    clearTimeout(timer);
    reader.cancel().catch(() => {});
    return { ok: sawTool, ms: Date.now() - start };
  } catch (e) {
    return { ok: false, ms: Date.now() - start, err: `${(e as Error).name}` };
  }
}

async function main() {
  // 1) Retest intellect with retries
  console.log("== retest beast/intellect (prime-intellect/intellect-4:free) x3 ==");
  for (let i = 0; i < 3; i++) {
    const r = await chatProbe("prime-intellect/intellect-4:free", "openrouter");
    console.log(`  try ${i + 1}: ${r.ok ? "OK " + r.ms + "ms" : "FAIL " + r.err}`);
    if (r.ok) break;
    await new Promise((res) => setTimeout(res, 3000));
  }

  // 2) Poolside with generous budget
  console.log("== retest poolside/laguna-xs-2.1 (90s chat, 120s tools) ==");
  const pc = await chatProbe("poolside/laguna-xs-2.1", "nvidia", 90_000);
  console.log(`  chat: ${pc.ok ? "OK " + pc.ms + "ms" : "FAIL " + pc.err}`);
  if (pc.ok) {
    const pt = await toolProbe("poolside/laguna-xs-2.1", "nvidia", 120_000);
    console.log(`  tools: ${pt.ok ? "OK " + pt.ms + "ms" : "FAIL " + (pt.err ?? "no tool call")}`);
  }

  // 3) Fetch OpenRouter catalog and pick expansion candidates
  console.log("\n== fetch OpenRouter catalog ==");
  const res = await fetch("https://openrouter.ai/api/v1/models", { headers: OR_HEADERS });
  const cat = (await res.json()) as { data?: { id: string; name?: string; context_length?: number; pricing?: { prompt?: string; completion?: string } }[] };
  const models = cat.data ?? [];
  console.log(`  catalog size: ${models.length}`);

  // Candidate pool: ids that look strong/cheap and are NOT already in the fleet.
  const existing = new Set([
    "deepseek/deepseek-v4-flash-0731", "qwen/qwen4-35b-a3b", "openai/gpt-oss-120b",
    "deepseek/deepseek-v4.1-flash-1214", "nvidia/nemotron-3.5-super-vl:free",
    "scaledown/toolcall:free", "recursive/flint-v1.1:free", "nvidia/nemotron-3.5-lightning:free",
    "subquadratic/subq-savant-1.5", "deepseek/deepseek-v4.1-flash-1017", "mistralai/mistral-5-flash",
    "mistralai/mistral-5-nano", "tencent/hy4-flash", "tencent/hy4", "minimax/minimax-m3.1-flash",
    "inclusionai/ling-3.1-flash", "xiaomi/mimo-v2.6-flash", "particle-ai/particle-1",
    "reflection/beam-1.0-501b-a23b", "moonshotai/kimi-k3", "deepseek/deepseek-v4-pro",
    "qwen/qwen3-235b-a22b-2507", "moonshotai/kimi-k2.7-code", "prime-intellect/intellect-4:free",
    "qwen/qwen3.7-flash", "deepseek/deepseek-v4.1-flash", "tencent/hy4.1-flash",
    "qwen/qwen3-vl-30b-a3b-instruct", "bytedance-seed/seed-2.0-mini",
    "thinkingmachines/inkling-2-mini", "thinkingmachines/inkling-2-small", "poolside/laguna-xs-2.1",
    "nvidia/nemotron-3.5-super-vl-120b-a12b", "nvidia/nemotron-3.5-lightning-30b-a3b",
    "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  ]);

  const zero = models.filter((m) => {
    const p = Number(m.pricing?.prompt ?? "1");
    const c = Number(m.pricing?.completion ?? "1");
    return p === 0 && c === 0 && !existing.has(m.id);
  });
  const paid = models.filter((m) => {
    const p = Number(m.pricing?.prompt ?? "1");
    const c = Number(m.pricing?.completion ?? "1");
    return p > 0 && p < 0.000002 && !existing.has(m.id) && (m.context_length ?? 0) >= 100_000;
  });
  console.log(`  free (zero-cost) candidates: ${zero.length}; cheap large-context: ${paid.length}`);
  for (const m of zero.slice(0, 40)) console.log(`  [free] ${m.id} ctx=${m.context_length ?? "?"}`);
  for (const m of paid.slice(0, 30)) console.log(`  [cheap] ${m.id} ctx=${m.context_length ?? "?"}`);

  // Probe up to 14 fresh candidates (prefer free, then cheap big-context).
  const candidates = [...zero.slice(0, 10), ...paid.slice(0, 6)].map((m) => m.id);
  console.log(`\n== probe ${candidates.length} new candidates (chat + tools) ==`);
  const winners: { id: string; chatMs: number }[] = [];
  for (const id of candidates) {
    const c = await chatProbe(id, "openrouter");
    if (!c.ok) { console.log(`  ${id.padEnd(46)} CHAT-FAIL ${c.err}`); continue; }
    const t = await toolProbe(id, "openrouter");
    const tool = t.ok ? `TOOL-OK ${t.ms}ms` : `TOOL-FAIL ${t.err ?? "none"}`;
    console.log(`  ${id.padEnd(46)} chat ${c.ms}ms  ${tool}`);
    if (t.ok) winners.push({ id, chatMs: c.ms });
  }
  console.log("\n== EXPANSION WINNERS ==");
  for (const w of winners) console.log(`  ${w.id} (${w.chatMs}ms)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
