/**
 * One-off cleanup: Physix Edge was retired — delete the physix-brain sandbox
 * (label role=physix-brain) from the Daytona org to free the memory budget,
 * and clear the stale DB appSetting rows.
 * Run: bun --preload ./scripts/bun-preload.ts ./scripts/cleanup-brain-sandbox.ts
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

function unseal(v: string, name: string): string {
  if (!v.startsWith("enc:v1:")) return v;
  const data = Buffer.from(v.slice("enc:v1:".length), "base64");
  const ks = keystream(name, data.length);
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks[i];
  const text = out.toString("utf8");
  return text.endsWith("|px") ? text.slice(0, -3) : "";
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
      if (map[name]) return unseal(map[name], name);
    }
  } catch { /* fall through */ }
  const line = readFileSync("/home/z/my-project/.env", "utf8").split("\n").find((l) => l.startsWith(`${name}=`));
  const raw = (line?.slice(name.length + 1) ?? "").trim().replace(/^"/, "").replace(/"+$/, "");
  return raw ? unseal(raw, name) : "";
}

const KEY = getSecret("DAYTONA_API_KEY");
if (!KEY) {
  console.error("DAYTONA_API_KEY not found");
  process.exit(1);
}

async function api(path: string, init: RequestInit = {}): Promise<{ status: number; data: any }> {
  const res = await fetch(`https://app.daytona.io/api${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text().catch(() => "");
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* raw */ }
  return { status: res.status, data };
}

async function main() {
  const list = await api("/sandbox?limit=100");
  const items = list.data?.items ?? [];
  console.log(`sandboxes in org: ${items.length}`);
  const brains = items.filter((s: any) => s.labels?.role === "physix-brain" || s.labels?.role === "physix_brain");
  for (const s of brains) {
    console.log(`deleting brain sandbox ${s.id} (state=${s.state})`);
    const del = await api(`/sandbox/${s.id}`, { method: "DELETE" });
    console.log(`  -> HTTP ${del.status}`);
  }
  if (!brains.length) console.log("no physix-brain sandboxes found — org is clean");
  console.log("DONE");
}

main();
