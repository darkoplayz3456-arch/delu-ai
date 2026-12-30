/**
 * Probe the Daytona snapshots API: list org snapshots (see resources + build
 * shape), so we can create a dedicated small MC snapshot. Never prints keys.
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
const sealed = vault["DAYTONA_API_KEY"] ?? "";
const KEY = sealed.startsWith("enc:v1:") ? unseal("DAYTONA_API_KEY", sealed.slice(7)) : sealed;
if (!KEY) { console.log("NO_KEY"); process.exit(1); }

const BASE = "https://app.daytona.io/api";
const j = async (path: string, init?: RequestInit) => {
  const r = await fetch(BASE + path, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) },
  });
  const text = await r.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch {}
  return { status: r.status, body };
};

const list = await j("/snapshots");
console.log("GET /snapshots →", list.status);
const snap = list.body as unknown;
if (list.status === 200) {
  const items = (snap as { items?: unknown[] })?.items ?? (Array.isArray(snap) ? snap : []);
  console.log(`snapshot count: ${items.length}`);
  for (const s of items as Array<Record<string, unknown>>) {
    console.log(JSON.stringify(s).slice(0, 500));
  }
} else {
  console.log(JSON.stringify(snap).slice(0, 400));
}
