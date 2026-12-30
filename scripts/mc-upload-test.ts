/**
 * Test: upload a large (50MB+) binary into a Daytona sandbox via toolbox
 * upload-v2 multipart, then verify size by exec. Args: <sandboxId> <file> <dest>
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

const PROXY = "https://proxy.app.daytona.io/toolbox";
const [sandboxId, file, dest] = process.argv.slice(2);
if (!sandboxId || !file || !dest) { console.log("usage: mc-upload-test <sandboxId> <file> <dest>"); process.exit(1); }

const buf = readFileSync(file);
console.log(`uploading ${buf.length} bytes → ${PROXY}/${sandboxId}${dest}`);
const t0 = Date.now();
const form = new FormData();
form.append("file", new Blob([new Uint8Array(buf)], { type: "application/octet-stream" }), dest.split("/").pop() ?? "file");
const res = await fetch(`${PROXY}/${sandboxId}/files/upload-v2?path=${encodeURIComponent(dest)}`, {
  method: "POST",
  headers: { Authorization: `Bearer ${KEY}` },
  body: form,
  signal: AbortSignal.timeout(300_000),
});
console.log("upload status:", res.status, `${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (res.ok) {
  const exec = await fetch(`${PROXY}/${sandboxId}/process/execute`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ command: `echo ${buf.length} | base64 -d > /dev/null; stat -c%s ${dest} && sha256sum ${dest} | cut -c1-16`, cwd: "/home/daytona", envs: { TERM: "dumb" }, timeout: 30 }),
    signal: AbortSignal.timeout(60_000),
  });
  const dto = (await exec.json().catch(() => ({}))) as { result?: string; stdout?: string; exitCode?: number };
  console.log("remote check:", dto.result ?? dto.stdout ?? JSON.stringify(dto));
} else {
  console.log((await res.text().catch(() => "")).slice(0, 300));
}
