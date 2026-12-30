/**
 * Probe: verify Daytona POST /sandbox accepts explicit cpu/mem/disk resource
 * overrides and measure the org's remaining memory budget. Never prints keys.
 * Standalone — reads the PXV3 vault directly (no server-only imports).
 */
import { createHash } from "crypto";
import { readFileSync } from "fs";

const K_A = "9f2c7ae1b34d5a80c6e2f1b7d9a4c3e5";
const K_B = "physix-cloud-seal-v1";
const FILE_SALT = "physix-vault-wrap-v3";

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
  const raw = Buffer.from(sealed, "base64");
  const ks = keystream(name, raw.length);
  const out = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ ks[i];
  const text = out.toString("utf8");
  return text.endsWith("|px") ? text.slice(0, -3) : null;
}

function loadVault(): Record<string, string> {
  const blob = readFileSync("/home/z/my-project/server/secrets.enc", "utf8").trim();
  const wrapped = Buffer.from(blob.slice(5), "base64");
  const ks = keystream(FILE_SALT, wrapped.length);
  const json = Buffer.alloc(wrapped.length);
  for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ ks[i];
  return JSON.parse(json.toString("utf8")) as Record<string, string>;
}

const vault = loadVault();
const sealedKey = vault["DAYTONA_API_KEY"] ?? "";
const KEY = sealedKey.startsWith("enc:v1:") ? unseal("DAYTONA_API_KEY", sealedKey.slice(7)) : sealedKey;
if (!KEY) {
  console.log("NO_KEY");
  process.exit(1);
}

const BASE = "https://app.daytona.io/api";

const j = async (path: string, init?: RequestInit) => {
  const r = await fetch(BASE + path, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) },
  });
  const text = await r.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: r.status, body };
};

const list = await j("/sandbox");
if (list.status !== 200) {
  console.log("LIST_FAIL", list.status, String(list.body).slice(0, 200));
  process.exit(1);
}
const items = (list.body as { items?: Array<{ id?: string; name?: string; state?: string; cpu?: number; memory?: number; disk?: number; snapshot?: string; labels?: Record<string, string> }> }).items ?? [];
let totalMem = 0;
console.log(`org sandboxes: ${items.length}`);
for (const s of items) {
  totalMem += s.memory ?? 0;
  console.log(`  - ${s.id?.slice(0, 8)} name=${s.name ?? "?"} state=${s.state} cpu=${s.cpu} mem=${s.memory}GiB disk=${s.disk} snapshot=${s.snapshot ?? "?"}`);
}
console.log(`total memory in use: ${totalMem} GiB`);

const WANT_MEM = 1;
const want = { snapshot: "daytona-medium", cpu: 1, mem: WANT_MEM, disk: 6, user: "daytona", labels: { mcProbe: "res-check" }, automaticDeletion: true, autoStopInterval: 5, env: { HOME: "/home/daytona" } };
console.log(`creating probe sandbox with cpu=1 mem=${WANT_MEM} disk=6 …`);
const created = await j("/sandbox", { method: "POST", body: JSON.stringify(want) });
console.log("create status:", created.status, JSON.stringify(created.body).slice(0, 300));

if (created.status === 200 || created.status === 201) {
  const id = (created.body as { id?: string }).id;
  if (id) {
    await new Promise((r) => setTimeout(r, 8000));
    const detail = await j(`/sandbox/${id}`);
    const d = detail.body as { state?: string; cpu?: number; memory?: number; disk?: number };
    console.log("probe detail:", d.state, `cpu=${d.cpu} mem=${d.memory} disk=${d.disk}`);
    const del = await j(`/sandbox/${id}`, { method: "DELETE" });
    console.log("deleted probe:", del.status);
  }
} else {
  console.log("resource overrides NOT accepted — retry snapshot-only");
  const fallback = await j("/sandbox", { method: "POST", body: JSON.stringify({ snapshot: "daytona-medium", user: "daytona", automaticDeletion: true, autoStopInterval: 5, labels: { mcProbe: "res-check-2" } }) });
  console.log("fallback create:", fallback.status, JSON.stringify(fallback.body).slice(0, 200));
  if (fallback.status === 200 || fallback.status === 201) {
    const id = (fallback.body as { id?: string }).id;
    if (id) {
      await new Promise((r) => setTimeout(r, 3000));
      await j(`/sandbox/${id}`, { method: "DELETE" });
      console.log("fallback probe deleted");
    }
  }
}
