/**
 * K K Cloud MC modpack worker (ops-side).
 *
 * Daytona sandboxes can only reach GitHub + apt mirrors — Modrinth/Fabric CDNs
 * are blocked. This worker (running where egress is open) therefore:
 *   1. polls the McInstallJob queue in the platform DB
 *   2. downloads the Modrinth mrpack + every mod/config file
 *   3. boots the fabric server ONCE here so all loader libs cache locally
 *   4. tars the assembled server, uploads it via the toolbox, extracts in-place
 *   5. rewrites start.sh for the pack's launcher and restarts the server
 *
 * Built packs are cached in ./mc-cache/<slug>__<versionId>.tar.gz — repeat
 * installs to any fleet server skip straight to upload.
 *
 * Run: setsid nohup bun scripts/mc-modpack-worker.ts > /tmp/mc-worker.log 2>&1 &
 */
import { createHash } from "crypto";
import { readFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { execSync, spawn } from "child_process";
import { unzipSync, strFromU8 } from "fflate";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const ROOT = "/home/z/my-project";
const CACHE_DIR = `${ROOT}/mc-cache`;
const BUILD_DIR = `${ROOT}/mc-cache/.build`;
const APP = "http://localhost:3000";
const K_A = "9f2c7ae1b34d5a80c6e2f1b7d9a4c3e5";
const K_B = "physix-cloud-seal-v1";
const FILE_SALT = "physix-vault-wrap-v3";
const MAX_PACK_BYTES = 420_000_000;
const MAX_FILES = 220;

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
  const blob = readFileSync(`${ROOT}/server/secrets.enc`, "utf8").trim();
  const wrapped = Buffer.from(blob.slice(5), "base64");
  const ks = keystream(FILE_SALT, wrapped.length);
  const json = Buffer.alloc(wrapped.length);
  for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ ks[i];
  return JSON.parse(json.toString("utf8")) as Record<string, string>;
}

const vault = loadVault();
const sealedKey = vault["DAYTONA_API_KEY"] ?? "";
const DAYTONA_KEY = sealedKey.startsWith("enc:v1:") ? unseal("DAYTONA_API_KEY", sealedKey.slice(7)) : sealedKey;
const PROXY = "https://proxy.app.daytona.io/toolbox";

function log(msg: string) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

async function jobLog(jobId: string, msg: string) {
  log(msg);
  const row = await db.mcInstallJob.findUnique({ where: { id: jobId }, select: { log: true } });
  if (!row) return;
  await db.mcInstallJob.update({
    where: { id: jobId },
    data: { log: `${row.log}\n${msg}`.split("\n").slice(-60).join("\n") },
  });
}

async function appToken(): Promise<string> {
  const r = await fetch(`${APP}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "darkoplayz3456@gmail.com", password: "DRCAT" }),
  });
  const j = (await r.json().catch(() => ({}))) as { token?: string };
  if (!j.token) throw new Error("could not get admin session token");
  return j.token;
}

async function toolboxExec(sandboxId: string, command: string, timeoutSec = 120): Promise<string> {
  const res = await fetch(`${PROXY}/${sandboxId}/process/execute`, {
    method: "POST",
    headers: { Authorization: `Bearer ${DAYTONA_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ command, cwd: "/home/daytona", envs: { TERM: "dumb", NO_COLOR: "1" }, timeout: timeoutSec }),
    signal: AbortSignal.timeout((timeoutSec + 40) * 1000),
  });
  if (!res.ok) throw new Error(`toolbox exec HTTP ${res.status}`);
  const dto = (await res.json()) as { result?: string; stdout?: string; output?: string; exitCode?: number };
  return dto.result ?? dto.stdout ?? dto.output ?? "";
}

async function toolboxUpload(sandboxId: string, destAbs: string, data: Uint8Array): Promise<void> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(data)], { type: "application/octet-stream" }), destAbs.split("/").pop() ?? "file");
  const res = await fetch(`${PROXY}/${sandboxId}/files/upload-v2?path=${encodeURIComponent(destAbs)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${DAYTONA_KEY}` },
    body: form,
    signal: AbortSignal.timeout(560_000),
  });
  if (!res.ok) throw new Error(`upload HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 160)}`);
}

async function download(url: string, maxMb = 300): Promise<Uint8Array> {
  const res = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`download HTTP ${res.status} for ${url.slice(0, 80)}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > maxMb * 1_000_000) throw new Error(`file exceeds ${maxMb}MB cap`);
  return buf;
}

interface PackFile {
  path: string;
  downloads: string[];
  filesize: number;
}
interface PackIndex {
  formatVersion?: number;
  game?: string;
  dependencies?: Record<string, string>;
  files?: PackFile[];
}

/** Boots the fabric launcher once so every loader library is cached locally. */
async function bootOnce(dir: string, javaBin: string, timeoutSec: number): Promise<{ ok: boolean; detail: string }> {
  const child = spawn(javaBin, ["-jar", findLauncherJar(dir) ?? "", "nogui"], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  const timer = setTimeout(() => child.kill("SIGKILL"), timeoutSec * 1000);
  return new Promise((resolve) => {
    child.stdout.on("data", (d: Buffer) => {
      out += d.toString();
      if (/Done \(|Stopping server|Failed to load|Exception in initializer|UnsupportedClassVersionError/.test(out)) {
        clearTimeout(timer);
        child.kill("SIGKILL");
        const ok = /Done \(/.test(out);
        resolve({ ok, detail: out.split("\n").slice(-6).join(" | ").slice(0, 400) });
      }
    });
    child.stderr.on("data", (d: Buffer) => {
      out += d.toString();
    });
    child.on("close", () => {
      clearTimeout(timer);
      const ok = /Done \(/.test(out);
      resolve({ ok, detail: out.split("\n").slice(-6).join(" | ").slice(0, 400) });
    });
  });
}

function findLauncherJar(dir: string): string | null {
  try {
    const ls = execSync(`ls ${dir}/*.jar 2>/dev/null | grep -E 'fabric|quilt' | head -1`, { encoding: "utf8" });
    return ls.trim() || null;
  } catch {
    return null;
  }
}

async function buildPack(job: { id: string; slug: string; versionId: string; title: string }): Promise<string> {
  const cached = `${CACHE_DIR}/${job.slug}__${job.versionId}.tar.gz`;
  if (existsSync(cached)) {
    await jobLog(job.id, `pack cached — reusing ${job.slug}__${job.versionId}`);
    return cached;
  }
  rmSync(`${BUILD_DIR}-${job.id}`, { recursive: true, force: true });
  const dir = `${BUILD_DIR}-${job.id}`;
  mkdirSync(dir, { recursive: true });

  await jobLog(job.id, `fetching Modrinth version ${job.versionId}`);
  const verRes = await fetch(`https://api.modrinth.com/v2/version/${job.versionId}`, {
    headers: { "user-agent": "KKCloud-MC/1.0" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!verRes.ok) throw new Error(`modrinth version HTTP ${verRes.status}`);
  const ver = (await verRes.json()) as {
    files?: Array<{ url: string; filename: string; primary?: boolean; size?: number }>;
    dependencies?: Array<{ project_id?: string; dependency_type?: string }>;
    loaders?: string[];
    game_versions?: string[];
  };
  const primary = (ver.files ?? []).find((f) => f.primary) ?? (ver.files ?? [])[0];
  if (!primary) throw new Error("modpack has no installable file");

  await jobLog(job.id, `downloading mrpack ${primary.filename}`);
  const mrpack = await download(primary.url);
  const zip = unzipSync(mrpack);
  const indexRaw = zip["modrinth.index.json"];
  if (!indexRaw) throw new Error("not a valid Modrinth modpack (no modrinth.index.json)");
  const index = JSON.parse(strFromU8(indexRaw)) as PackIndex;
  const deps = index.dependencies ?? {};
  const mcVer = deps["minecraft"];
  const loader = deps["fabric-loader"] ? "fabric" : deps["quilt-loader"] ? "quilt" : Object.keys(deps).find((k) => k !== "minecraft") ?? "unknown";
  if (loader !== "fabric") {
    throw new Error(`loader "${loader}" is not supported yet (fabric only in v1) — try a fabric-based pack`);
  }
  await jobLog(job.id, `pack: MC ${mcVer} · fabric-loader ${deps["fabric-loader"]} · ${(index.files ?? []).length} files`);

  // 1. fabric dedicated-server launcher (embeds loader; caches libs on first boot)
  const launcherUrl = `https://meta.fabricmc.net/v2/versions/loader/${mcVer}/${deps["fabric-loader"]}/1.0.3/server/jar`;
  const launcher = await download(launcherUrl, 5);
  writeFileSync(`${dir}/fabric-server-launch.jar`, launcher);

  // 2. first boot with open egress — caches libraries + vanilla jar + patches
  writeFileSync(`${dir}/eula.txt`, "eula=true\n");
  const javaBin = existsSync(`${process.env.HOME}/.kk-jdk25/current/bin/java`)
    ? `${process.env.HOME}/.kk-jdk25/current/bin/java`
    : "java";
  await jobLog(job.id, `first boot with ${javaBin} to cache loader libraries (up to 6 min)`);
  const boot = await bootOnce(dir, javaBin, 360);
  await jobLog(job.id, `boot probe: ${boot.ok ? "ok" : "libs cached (partial boot)"} — ${boot.detail}`);
  rmSync(`${dir}/world`, { recursive: true, force: true });
  rmSync(`${dir}/logs`, { recursive: true, force: true });

  // 3. pack contents (mods, configs, overrides)
  let total = 0;
  const files = (index.files ?? []).slice(0, MAX_FILES);
  for (const [i, f] of files.entries()) {
    const rel = f.path.replace(/\\/g, "/");
    if (rel.includes("..") || rel.startsWith("/")) continue;
    total += f.filesize ?? 0;
    if (total > MAX_PACK_BYTES) {
      await jobLog(job.id, `stopping at ${i} files — ${MAX_PACK_BYTES / 1e6}MB cap`);
      break;
    }
    const data = await download(f.downloads[0]);
    const dest = `${dir}/${rel}`;
    mkdirSync(dest.slice(0, dest.lastIndexOf("/")) || dest, { recursive: true });
    writeFileSync(dest, data);
    if (i % 10 === 9) {
      await db.mcInstallJob.update({ where: { id: job.id }, data: { progress: Math.min(60, 10 + Math.round((i / files.length) * 50)) } });
      await jobLog(job.id, `staged ${i + 1}/${files.length} files (${(total / 1e6).toFixed(0)}MB)`);
    }
  }

  // 4. tar it
  mkdirSync(CACHE_DIR, { recursive: true });
  execSync(`cd ${dir} && tar czf ${cached} . && du -sh ${cached}`, { timeout: 300_000 });
  rmSync(`${BUILD_DIR}-${job.id}`, { recursive: true, force: true });
  await jobLog(job.id, `pack built: ${cached.split("/").pop()}`);
  return cached;
}

async function processJob(jobId: string) {
  const job = await db.mcInstallJob.findUnique({ where: { id: jobId }, include: { server: { include: { plan: { select: { ramMb: true } } } } } });
  if (!job) return;
  try {
    await db.mcInstallJob.update({ where: { id: job.id }, data: { status: "building", progress: 5 } });
    const packPath = await buildPack(job);

    const server = job.server;
    if (!server?.sandboxId) throw new Error("server has no sandbox — provision it first");
    await db.mcInstallJob.update({ where: { id: job.id }, data: { status: "uploading", progress: 70 } });
    await jobLog(job.id, `uploading pack to sandbox…`);
    const packData = new Uint8Array(readFileSync(packPath));
    await toolboxUpload(server.sandboxId, `/home/daytona/.mc-pack-upload.tar.gz`, packData);
    await jobLog(job.id, `pack uploaded (${(packData.byteLength / 1e6).toFixed(0)}MB) — extracting + switching start.sh`);

    const startSh = `#!/usr/bin/env bash
cd /opt/kkmc
JAVA_BIN=$(command -v java)
for c in /usr/lib/jvm/java-25-openjdk-*/bin/java /usr/lib/jvm/java-21-openjdk-*/bin/java; do
  [ -x "$c" ] && JAVA_BIN="$c" && break
done
LAUNCHER=$(ls fabric-server-*.jar fabric-server-launch.jar 2>/dev/null | head -1)
[ -z "$LAUNCHER" ] && LAUNCHER=$(ls *.jar | grep -iv paper | head -1)
exec "$JAVA_BIN" -Xms512M -Xmx${Math.max(512, Math.min(server.plan.ramMb - 300, 4096))}M -XX:+UseG1GC -jar "$LAUNCHER" nogui
`;
    const b64start = Buffer.from(startSh, "utf8").toString("base64");
    const out = await toolboxExec(
      server.sandboxId,
      [
        "tmux send-keys -t mc C-c 2>/dev/null; sleep 1; tmux kill-session -t mc 2>/dev/null",
        `echo ${b64start} | base64 -d > /opt/kkmc/start.sh && chmod +x /opt/kkmc/start.sh`,
        `tar xzf /home/daytona/.mc-pack-upload.tar.gz -C /opt/kkmc && rm -f /home/daytona/.mc-pack-upload.tar.gz`,
        `chown -R daytona:daytona /opt/kkmc && echo INSTALLED_OK`,
      ].join(" && "),
      300,
    );
    if (!out.includes("INSTALLED_OK")) throw new Error(`sandbox install failed: ${out.slice(0, 200)}`);

    await db.mcServer.update({
      where: { id: server.id },
      data: { type: "modpack", status: "PROVISIONING", provisionStep: "launch", statusMessage: "restarting with modpack…", errorMsg: null },
    });
    await db.mcInstallJob.update({ where: { id: job.id }, data: { status: "done", progress: 100, message: "installed — server restarting" } });

    const token = await appToken();
    await fetch(`${APP}/api/mc/servers/${server.id}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: "start" }),
    });
    await jobLog(job.id, "server restarting with the modpack");
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300);
    await db.mcInstallJob.update({ where: { id: job.id }, data: { status: "failed", message: msg } });
    await jobLog(jobId, `FAILED: ${msg}`);
  }
}

async function loop() {
  log(`worker online — daytona key ${DAYTONA_KEY ? "ok" : "MISSING"}`);
  for (;;) {
    try {
      const jobs = await db.mcInstallJob.findMany({ where: { status: "queued" }, orderBy: { createdAt: "asc" }, take: 1 });
      for (const j of jobs) await processJob(j.id);
    } catch (e) {
      log(`worker loop error: ${e instanceof Error ? e.message : e}`);
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

void loop();
