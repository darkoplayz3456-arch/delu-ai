/**
 * Physix Cloud — NVIDIA NIM catalog dump.
 * Lists every model on the built-in engine, flags the ones already registered,
 * and heuristically ranks the heavyweight candidates by name.
 * Run: bun scripts/probe-nim-catalog.ts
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
  // vault first (server/secrets.enc), then .env fallback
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

const REGISTERED = new Set([
  "physix/physix-cloud-1",
  "physix/physix-edge-1",
  "nvidia/nemotron-3-ultra-550b-a55b",
  "nvidia/nemotron-3.5-super-vl-120b-a12b",
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  "qwen/qwen4-35b-a3b",
  "poolside/laguna-xs-2.1",
  "thinkingmachines/inkling-2-mini",
  "thinkingmachines/inkling-2-small",
  "unbound/unbound-x1",
]);

// power heuristics: big parameter counts and flagship words rank first
function powerScore(id: string): number {
  let s = 0;
  const m = id.match(/(\d+(?:\.\d+)?)\s*b\b/i);
  if (m) {
    const b = parseFloat(m[1]);
    if (b >= 400) s += 100;
    else if (b >= 100) s += 70;
    else if (b >= 30) s += 30;
    else if (b >= 8) s += 10;
  }
  if (/ultra|flagship|colossus|leviathan|mega|titan/i.test(id)) s += 25;
  if (/super|pro|max|plus|large/i.test(id)) s += 12;
  if (/1m|4m|longcontext|long-context/i.test(id)) s += 8;
  if (/vl|vision|omni|multimodal/i.test(id)) s += 6;
  if (/nano|mini|tiny|small|lite|flash|bolt|xs/i.test(id)) s -= 20;
  if (/preview|deprecated|stable|instruct/i.test(id)) s -= 2;
  return s;
}

async function main() {
  const res = await fetch("https://integrate.api.nvidia.com/v1/models", {
    headers: { authorization: `Bearer ${KEY}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    console.error(`catalog fetch failed: HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    process.exit(1);
  }
  const data = (await res.json()) as { data?: { id: string }[] };
  const ids = (data.data ?? []).map((m) => m.id).sort();
  console.log(`TOTAL=${ids.length}`);
  console.log("\n--- ALL MODELS (power-ranked, [NEW] = not yet registered) ---");
  const ranked = [...ids].sort((a, b) => powerScore(b) - powerScore(a));
  for (const id of ranked) {
    const tag = REGISTERED.has(id) ? "reg " : "[NEW]";
    console.log(`${tag} ${String(powerScore(id)).padStart(4)}  ${id}`);
  }
}

main();
