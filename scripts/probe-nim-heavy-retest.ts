/**
 * Conclusive long-patience retest: the three heavy MoEs that timed out at
 * 150s get 420s single-shot attempts (cold starts can exceed 5 min), plus a
 * sanity check on the registered 550B flagship.
 * Run: bun scripts/probe-nim-heavy-retest.ts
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
const BASE = "https://integrate.api.nvidia.com/v1";

const TARGETS = [
  "nvidia/nemotron-3-ultra-550b-a55b",
  "moonshotai/kimi-k3.1-pro",
  "stepfun-ai/step-5-preview",
  "minimaxai/minimax-m3.1-flash",
];

async function one(model: string, timeoutMs: number): Promise<string> {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model,
        stream: true,
        max_tokens: 2000,
        messages: [{ role: "user", content: "Reply with exactly: PROBE_OK" }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok || !res.body) {
      return `FAIL ${res.status}: ${(await res.text().catch(() => "")).slice(0, 90)}`;
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let text = "";
    let ttft = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!ttft) ttft = Date.now() - t0;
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
          const d = j.choices?.[0]?.delta;
          if (d?.content) text += d.content;
        } catch { /* partial */ }
      }
      if (text.length > 40) break;
    }
    try { reader.releaseLock(); } catch { /* ignore */ }
    try { reader.cancel(); } catch { /* ignore */ }
    return text.includes("PROBE_OK")
      ? `OK ttft=${ttft}ms total=${Date.now() - t0}ms`
      : `ODD ttft=${ttft}ms "${text.slice(0, 60)}"`;
  } catch (e) {
    return `ERR after ${Date.now() - t0}ms: ${e instanceof Error ? e.message.slice(0, 60) : e}`;
  }
}

async function main() {
  for (const m of TARGETS) {
    const r = await one(m, 420_000);
    console.log(`${m.padEnd(40)} ${r}`);
  }
  console.log("RETEST_DONE");
}

main();
