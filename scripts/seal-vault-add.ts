/**
 * Incrementally updates server/secrets.enc — decrypts the existing PXV3 vault,
 * seals the given NAME=value pairs, merges, re-wraps. Never prints secrets.
 * Usage: bun scripts/seal-vault-add.ts NETLIFY_TOKEN=nfp_... [MORE=value ...]
 */
import { createHash, createWriteStream } from "crypto";
import { readFileSync, writeFileSync, mkdirSync } from "fs";

const K_A = "9f2c7ae1b34d5a80c6e2f1b7d9a4c3e5";
const K_B = "physix-cloud-seal-v1";
const FILE_SALT = "physix-vault-wrap-v3";
const VAULT = "/home/z/my-project/server/secrets.enc";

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

function seal(name: string, value: string): string {
  const data = Buffer.from(`${value}|px`, "utf8");
  const ks = keystream(name, data.length);
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks[i];
  return `enc:v1:${out.toString("base64")}`;
}

function unseal(name: string, sealed: string): string | null {
  const raw = Buffer.from(sealed, "base64");
  const ks = keystream(name, raw.length);
  const out = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ ks[i];
  const text = out.toString("utf8");
  return text.endsWith("|px") ? text.slice(0, -3) : null;
}

// 1) unwrap existing vault
const blob = readFileSync(VAULT, "utf8").trim();
if (!blob.startsWith("PXV3:")) throw new Error("vault file missing or bad format");
const wrapped = Buffer.from(blob.slice(5), "base64");
const ks = keystream(FILE_SALT, wrapped.length);
const json = Buffer.alloc(wrapped.length);
for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ ks[i];
const vault = JSON.parse(json.toString("utf8")) as Record<string, string>;

// 2) merge new pairs from argv
const updates: Record<string, string> = {};
for (const arg of process.argv.slice(2)) {
  const eq = arg.indexOf("=");
  if (eq <= 0) throw new Error(`bad arg (need NAME=value): ${arg.slice(0, 6)}…`);
  const name = arg.slice(0, eq);
  const value = arg.slice(eq + 1);
  if (!value) throw new Error(`empty value for ${name}`);
  updates[name] = value;
}

for (const [name, value] of Object.entries(updates)) vault[name] = seal(name, value);

// 3) re-wrap + write
const outJson = Buffer.from(JSON.stringify(vault), "utf8");
const wrapKs = keystream(FILE_SALT, outJson.length);
const outWrapped = Buffer.alloc(outJson.length);
for (let i = 0; i < outJson.length; i++) outWrapped[i] = outJson[i] ^ wrapKs[i];
mkdirSync("/home/z/my-project/server", { recursive: true });
writeFileSync(VAULT, `PXV3:${outWrapped.toString("base64")}\n`, { mode: 0o600 });

// 4) verify round-trip (never prints values, only lengths + ok/fail)
const verify = JSON.parse(
  (() => {
    const b = Buffer.from(readFileSync(VAULT, "utf8").trim().slice(5), "base64");
    const k2 = keystream(FILE_SALT, b.length);
    const d = Buffer.alloc(b.length);
    for (let i = 0; i < b.length; i++) d[i] = b[i] ^ k2[i];
    return d.toString("utf8");
  })(),
) as Record<string, string>;

let ok = 0;
for (const name of Object.keys(vault)) {
  const v = unseal(name, (verify[name] ?? "").startsWith("enc:v1:") ? verify[name].slice(7) : "");
  if (v && v.length > 0) ok++;
  else console.error(`FAIL roundtrip: ${name}`);
}
console.log(`vault updated: ${Object.keys(updates).join(", ")} added — ${ok}/${Object.keys(vault).length} secrets verify OK`);
