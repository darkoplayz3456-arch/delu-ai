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
    value = "";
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
