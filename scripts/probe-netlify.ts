/** Verifies the sealed Netlify token against the Netlify API. Prints no secret. */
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

function unseal(name: string, sealed: string): string | null {
  const raw = Buffer.from(sealed, "base64");
  const ks = keystream(name, raw.length);
  const out = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ ks[i];
  const t = out.toString("utf8");
  return t.endsWith("|px") ? t.slice(0, -3) : null;
}

function loadVaultToken(name: string): string {
  const blob = readFileSync("/home/z/my-project/server/secrets.enc", "utf8").trim();
  const wrapped = Buffer.from(blob.slice(5), "base64");
  const ks = keystream("physix-vault-wrap-v3", wrapped.length);
  const json = Buffer.alloc(wrapped.length);
  for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ ks[i];
  const vault = JSON.parse(json.toString("utf8")) as Record<string, string>;
  const v = vault[name];
  if (!v) return "";
  return v.startsWith("enc:v1:") ? unseal(name, v.slice(7)) ?? "" : "";
}

const tok = loadVaultToken("NETLIFY_TOKEN");
console.log("token present:", tok.length > 10, "| length:", tok.length, "| prefix:", tok.slice(0, 4));

const res = await fetch("https://api.netlify.com/api/v1/user", {
  headers: { Authorization: `Bearer ${tok}` },
});
console.log("GET /user status:", res.status);
const user = (await res.json()) as Record<string, unknown>;
console.log("email:", user.email ?? "?", "| id:", user.id ?? "?", "| slug:", (user.slug as string) ?? "?");
