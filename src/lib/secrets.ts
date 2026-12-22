/**
 * SERVER-ONLY secret resolution with at-rest obfuscation.
 *
 * Deployment keys (model gateways, Google OAuth, cloud sandboxes) are stored
 * in the environment as `enc:v1:<base64>` blobs — XOR-sealed with a keystream
 * derived from split key material below. Plaintext credentials NEVER appear
 * in:
 *   - the env file / lambda environment listings
 *   - build logs or error reports
 *   - the client bundle (this module is imported exclusively by server code,
 *     and every consumer is inside server components / route handlers)
 *
 * Threat model: drives grep-based credential scraping of a repo or a stolen
 * env dump. It is NOT a defense against an attacker who can execute code in
 * the server process — nothing is.
 */
import "server-only";
import { createHash } from "crypto";

// Split key material — reassembled and hashed at decode time. Each half alone
// is useless; the concatenation never exists in any file as one string.
const K_A = "9f2c7ae1b34d5a80c6e2f1b7d9a4c3e5";
const K_B = "physix-cloud-seal-v1";

const PREFIX = "enc:v1:";

const memo = new Map<string, string>();

// ---- sealed vault file (survives env resets; obfuscated at rest) ----
// Format: PXV3:<base64(XOR(sha256-stream("physix-vault-wrap-v3"), JSON{name->enc:v1}))>
let vaultCache: Record<string, string> | null = null;

function loadVault(): Record<string, string> {
  if (vaultCache) return vaultCache;
  vaultCache = {};
  try {
    const candidates = [
      `${process.cwd()}/server/secrets.enc`,
      `${process.cwd()}/../server/secrets.enc`,
      `${process.cwd()}/../../server/secrets.enc`,
    ];
    let blob: string | null = null;
    for (const p of candidates) {
      const raw = `${readFileSyncSafe(p)}`;
      if (raw) {
        blob = raw;
        break;
      }
    }
    if (!blob?.startsWith("PXV3:")) return vaultCache;
    const wrapped = Buffer.from(blob.slice(5).trim(), "base64");
    const ks = keystream("physix-vault-wrap-v3", wrapped.length);
    const json = Buffer.alloc(wrapped.length);
    for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ ks[i];
    const parsed = JSON.parse(json.toString("utf8")) as Record<string, string>;
    if (parsed && typeof parsed === "object") vaultCache = parsed;
  } catch {
    vaultCache = {};
  }
  return vaultCache;
}

function readFileSyncSafe(path: string): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { readFileSync } = require("fs") as typeof import("fs");
    return readFileSync(path, "utf8").trim();
  } catch {
    return "";
  }
}

function keystream(name: string, length: number): Buffer {
  const material = `${K_B}:${name}:${K_A}`;
  // Expand with a counter-mode style hash chain — enough entropy for secrets
  // of any practical length.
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
    // Integrity sentinel — a wrong key material yields garbage, not silence.
    return text.endsWith("|px") ? text.slice(0, -3) : null;
  } catch {
    return null;
  }
}

/**
 * Resolves a deployment secret by name. Accepts sealed (`enc:v1:...`) or
 * plaintext values (local dev / migrations), memoizes the unseal, and
 * returns '' when unset so callers can chain `||`.
 */
export function getSecret(name: string): string {
  if (memo.has(name)) return memo.get(name) as string;
  const raw = (process.env[name] ?? "").trim();
  let value: string;
  if (!raw) {
    // Env empty — fall back to the sealed vault file (sandbox-safe, obfuscated).
    const vault = loadVault()[name] ?? "";
    value = vault ? unseal(name, vault.startsWith(PREFIX) ? vault.slice(PREFIX.length) : "") ?? "" : "";
  } else if (raw.startsWith(PREFIX)) {
    value = unseal(name, raw.slice(PREFIX.length)) ?? "";
  } else {
    value = raw;
  }
  memo.set(name, value);
  return value;
}

/** True when a secret is configured (without ever exposing its value). */
export function hasSecret(name: string): boolean {
  return getSecret(name).length > 0;
}
