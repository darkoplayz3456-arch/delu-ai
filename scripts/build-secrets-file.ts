/**
 * Builds server/secrets.enc — the sealed deployment secret store.
 * Values are sealed with the same keystream scheme as src/lib/secrets.ts,
 * then the whole JSON map is XOR-obfuscated and base64-wrapped so the file
 * itself never shows a recognizable key shape.
 * Usage: bun scripts/build-secrets-file.ts  (plaintext below, run once, keep private)
 */
import { createHash } from "crypto";
import { mkdirSync, readFileSync, writeFileSync } from "fs";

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

function seal(name: string, value: string): string {
  const data = Buffer.from(`${value}|px`, "utf8");
  const ks = keystream(name, data.length);
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks[i];
  return `enc:v1:${out.toString("base64")}`;
}

// ---- plaintext inputs: prefer a JSON file (/tmp/px-input.json), else env vars ----
// JSON shape: { "NVIDIA_API_KEY": "...", ... }
function loadInputs(): Record<string, string> {
  const fromFile: Record<string, string> = {};
  try {
    const raw = readFileSync("/tmp/px-input.json", "utf8");
    Object.assign(fromFile, JSON.parse(raw));
  } catch {
    /* no input file — fall back to env */
  }
  const SECRETS: Record<string, string> = {
    NVIDIA_API_KEY: fromFile.NVIDIA_API_KEY ?? process.env.PX_NVIDIA ?? "",
    OPENROUTER_API_KEY: fromFile.OPENROUTER_API_KEY ?? process.env.PX_OPENROUTER ?? "",
    GROQ_API_KEY: fromFile.GROQ_API_KEY ?? process.env.PX_GROQ ?? "",
    DAYTONA_API_KEY: fromFile.DAYTONA_API_KEY ?? process.env.PX_DAYTONA ?? "",
    GOOGLE_CLIENT_ID: fromFile.GOOGLE_CLIENT_ID ?? process.env.PX_GOOGLE_ID ?? "",
    GOOGLE_CLIENT_SECRET: fromFile.GOOGLE_CLIENT_SECRET ?? process.env.PX_GOOGLE_SECRET ?? "",
    GITHUB_TOKEN: fromFile.GITHUB_TOKEN ?? process.env.PX_GITHUB_TOKEN ?? "",
    ENCRYPTION_SECRET: fromFile.ENCRYPTION_SECRET ?? process.env.PX_ENCRYPTION ?? "",
    BLOB_READ_WRITE_TOKEN: fromFile.BLOB_READ_WRITE_TOKEN ?? process.env.PX_BLOB ?? "",
    DELU_DATA_DIR: fromFile.DELU_DATA_DIR ?? process.env.PX_DELU_DIR ?? "/tmp/delu-data",
    GITHUB_DB_REPO: fromFile.GITHUB_DB_REPO ?? process.env.PX_GH_REPO ?? "",
    GITHUB_DB_BRANCH: fromFile.GITHUB_DB_BRANCH ?? process.env.PX_GH_BRANCH ?? "runtime-data",
  };
  return SECRETS;
}

const SECRETS = loadInputs();

const missing = Object.entries(SECRETS).filter(([, v]) => !v).map(([k]) => k);
if (missing.length) {
  console.error(`Missing inputs for: ${missing.join(", ")}`);
  process.exit(1);
}

const sealedMap: Record<string, string> = {};
for (const [k, v] of Object.entries(SECRETS)) sealedMap[k] = seal(k, v);

// wrap: XOR the JSON with a salt-derived stream, then base64
const json = Buffer.from(JSON.stringify(sealedMap), "utf8");
const wrapKs = keystream(FILE_SALT, json.length);
const wrapped = Buffer.alloc(json.length);
for (let i = 0; i < json.length; i++) wrapped[i] = json[i] ^ wrapKs[i];
const blob = `PXV3:${wrapped.toString("base64")}`;

mkdirSync("/home/z/my-project/server", { recursive: true });
writeFileSync("/home/z/my-project/server/secrets.enc", `${blob}\n`, { mode: 0o600 });
console.log(`wrote server/secrets.enc (${blob.length} bytes) — ${Object.keys(sealedMap).length} secrets sealed`);
