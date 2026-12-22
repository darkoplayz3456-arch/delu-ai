/**
 * One-off tool: seals plaintext credentials into `enc:v1:` blobs compatible
 * with src/lib/secrets.ts. Run: bun scripts/seal-env.ts NAME=value ...
 */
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

function seal(name: string, value: string): string {
  const data = Buffer.from(`${value}|px`, "utf8");
  const ks = keystream(name, data.length);
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks[i];
  return `enc:v1:${out.toString("base64")}`;
}

const args = process.argv.slice(2);
const lines: string[] = [];
for (const arg of args) {
  const eq = arg.indexOf("=");
  if (eq <= 0) continue;
  const name = arg.slice(0, eq);
  const value = arg.slice(eq + 1);
  lines.push(`${name}="${seal(name, value)}"`);
}
console.log(lines.join("\n"));
