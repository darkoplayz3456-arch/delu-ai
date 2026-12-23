import { getSecret } from './secrets';
import { db } from './db';
import { vmAllRows, vmReadFile } from './vmfs';
import { createHash } from 'crypto';

/**
 * Netlify deploy service — REAL public hosting on Netlify's global CDN.
 * The agent (or the Hosting panel) pushes the user's workspace files through
 * the Netlify API: site create → file-digest deploy → upload required files
 * → poll until ready. Result: a genuine https://<name>.netlify.app URL.
 *
 * The token is resolved via the sealed vault (getSecret) and never logged.
 */

const NETLIFY_API = 'https://api.netlify.com/api/v1';

/** Deploy exclusion list — caches, VCS internals and monstrous build dirs. */
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.next', '.cache', '__pycache__', '.venv', 'venv',
  'target', '.gradle', 'build', '.turbo', '.parcel-cache', 'dist-e2e',
  '.ssh', '.npm', '.config', '.local', '.cargo', '.rustup', '.nvm',
]);

const MAX_FILE_BYTES = 25 * 1024 * 1024; // Netlify single-file hard limit
const MAX_FILES = 400;
const MAX_TOTAL_BYTES = 120 * 1024 * 1024;

const DEPLOYABLE_TEXT_EXT = /\.(html?|css|js|mjs|cjs|json|txt|md|svg|xml|csv|webmanifest|map|toml|ya?ml|astro|vue|svelte|ejs|hbs|pug|ts|tsx|jsx)$/i;
const DEPLOYABLE_BINARY_EXT = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|mp3|mp4|webm|ogg|wav|pdf|wasm)$/i;

export interface NetlifyDeployResult {
  ok: boolean;
  url?: string;
  adminUrl?: string;
  siteId?: string;
  siteName?: string;
  deployId?: string;
  filesDeployed?: number;
  bytesDeployed?: number;
  error?: string;
}

function netlifyToken(): string {
  const t = getSecret('NETLIFY_TOKEN');
  if (!t) throw new Error('Netlify token is not configured on this deployment');
  return t;
}

async function netlifyApi<T>(
  path: string,
  init: RequestInit & { rawBody?: Buffer } = {},
): Promise<{ status: number; data: T | null; error?: string }> {
  // 429/5xx retry with exponential backoff — Netlify rate-limits bursts of
  // deploys; production traffic should never fail on a transient window.
  let last: { status: number; data: T | null; error?: string } | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, Math.min(2000 * attempt, 6000)));
    const out = await netlifyApiOnce<T>(path, init);
    if (out.status !== 429 && out.status < 500) return out;
    last = out;
  }
  return last ?? { status: 500, data: null, error: 'Netlify request failed after retries' };
}

async function netlifyApiOnce<T>(
  path: string,
  init: RequestInit & { rawBody?: Buffer },
): Promise<{ status: number; data: T | null; error?: string }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${netlifyToken()}`,
    'User-Agent': 'PhysixCloud/1.0',
  };
  let body = init.rawBody as BodyInit | undefined;
  if (init.rawBody) {
    headers['Content-Type'] = 'application/octet-stream';
    body = new Uint8Array(init.rawBody);
  } else if (init.body != null) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${NETLIFY_API}${path}`, {
    ...init,
    body,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
    signal: init.signal ?? AbortSignal.timeout(120_000),
  });
  if (res.status === 204) return { status: 204, data: null };
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg =
      (data && typeof data === 'object' && 'message' in (data as Record<string, unknown>)
        ? String((data as Record<string, unknown>).message)
        : '') || text.slice(0, 200) || `HTTP ${res.status}`;
    if (process.env.NETLIFY_DEBUG) console.log(`[netlify] ${init.method ?? 'GET'} ${path} -> ${res.status}: ${text.slice(0, 200)}`);
    return { status: res.status, data: null, error: msg };
  }
  if (process.env.NETLIFY_DEBUG) console.log(`[netlify] ${init.method ?? 'GET'} ${path} -> ${res.status}`);
  return { status: res.status, data: data as T };
}

interface NetlifySite {
  id: string;
  name: string;
  ssl_url?: string;
  url?: string;
  admin_url?: string;
}

interface NetlifyDeploy {
  id: string;
  state: string;
  required?: string[];
  deploy_url?: string;
}

interface NetlifyFileMeta {
  path: string;
  binary: boolean;
  mime: string;
  size: number;
}

export interface NetlifyDeployFile {
  path: string;
  content: Buffer;
}

/** Collect deployable files from the user's VM workspace (recursive). */
export async function collectDeployableFiles(userId: string): Promise<{ files: NetlifyDeployFile[]; skipped: string[]; error?: string }> {
  const rows = await vmAllRows(userId);
  const metas = rows.filter((f) => !f.isDir);
  const files: NetlifyDeployFile[] = [];
  const skipped: string[] = [];
  let total = 0;

  for (const meta of metas) {
    if (files.length >= MAX_FILES) {
      skipped.push(`${meta.path} (file cap ${MAX_FILES} reached)`);
      continue;
    }
    const parts = meta.path.split('/');
    if (parts.some((p) => SKIP_DIRS.has(p))) continue;
    if (meta.size > MAX_FILE_BYTES) {
      skipped.push(`${meta.path} (${(meta.size / 1024 / 1024).toFixed(1)}MB — over 25MB single-file limit)`);
      continue;
    }
    if (!DEPLOYABLE_TEXT_EXT.test(meta.path) && !DEPLOYABLE_BINARY_EXT.test(meta.path)) continue;
    const read = await vmReadFile(userId, meta.path);
    if (!read.ok || read.content === undefined) {
      skipped.push(`${meta.path} (unreadable)`);
      continue;
    }
    let buf: Buffer;
    if (read.binary) {
      try {
        buf = Buffer.from(read.content, 'base64');
      } catch {
        skipped.push(`${meta.path} (binary decode failed)`);
        continue;
      }
    } else {
      buf = Buffer.from(read.content, 'utf8');
    }
    if (buf.byteLength > MAX_FILE_BYTES) {
      skipped.push(`${meta.path} (over 25MB after decode)`);
      continue;
    }
    if (total + buf.byteLength > MAX_TOTAL_BYTES) {
      skipped.push(`${meta.path} (120MB total deploy budget reached)`);
      continue;
    }
    total += buf.byteLength;
    files.push({ path: meta.path, content: buf });
  }

  // index.html (or any entry HTML) FIRST — Netlify's sync deploy path is
  // order-sensitive for the first PUT on a fresh deploy.
  files.sort((a, b) => {
    const rank = (p: string) => (p.toLowerCase() === 'index.html' ? 0 : p.toLowerCase().endsWith('.html') ? 1 : 2);
    const ra = rank(a.path);
    const rb = rank(b.path);
    return ra !== rb ? ra - rb : a.path.localeCompare(b.path);
  });

  return { files, skipped };
}

function sha1(buf: Buffer): string {
  return createHash('sha1').update(buf).digest('hex');
}

function siteNameFor(slug: string): string {
  const base = slug.replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'app';
  const rand = Math.random().toString(36).slice(2, 8);
  return `physix-${base}-${rand}`;
}

async function pollDeploy(deployId: string, maxMs = 90_000): Promise<{ state: string; error?: string }> {
  const deadline = Date.now() + maxMs;
  let delay = 1_500;
  let lastState = 'new';
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, delay));
    const { data, error } = await netlifyApi<NetlifyDeploy>(`/deploys/${deployId}`);
    if (error || !data) {
      // transient poll failure — keep trying until deadline
      lastState = 'poll-error';
      delay = Math.min(delay * 1.4, 5_000);
      continue;
    }
    lastState = data.state;
    if (data.state === 'ready') return { state: 'ready' };
    if (data.state === 'error') return { state: 'error', error: 'Netlify reported the deploy as errored' };
    delay = Math.min(delay * 1.2, 4_000);
  }
  return { state: lastState, error: `Deploy still in "${lastState}" after ${Math.round(maxMs / 1000)}s — it usually goes live shortly; check the admin URL` };
}

/**
 * Deploy the user's workspace (or an explicit file set) to Netlify.
 * Creates (or reuses) the Netlify site linked to the HostedSite row.
 */
export async function deployToNetlify(
  userId: string,
  hostedSiteId: string,
  slug: string,
  files?: NetlifyDeployFile[],
): Promise<NetlifyDeployResult> {
  try {
    const site = await db.hostedSite.findUnique({ where: { id: hostedSiteId } });
    if (!site || site.userId !== userId) return { ok: false, error: 'Hosted site not found' };

    // 1) Resolve / create the Netlify site
    let netlifySite: NetlifySite | null = null;
    if (site.netlifySiteId) {
      const got = await netlifyApi<NetlifySite>(`/sites/${site.netlifySiteId}`);
      if (got.status === 200 && got.data) netlifySite = got.data;
      // 404 → the site was deleted remotely; fall through to recreate
    }
    if (!netlifySite) {
      let created = await netlifyApi<NetlifySite>('/sites', {
        method: 'POST',
        body: JSON.stringify({ name: siteNameFor(slug) }),
      });
      if (!created.data) {
        // name collision → one retry with fresh randomness
        created = await netlifyApi<NetlifySite>('/sites', {
          method: 'POST',
          body: JSON.stringify({ name: siteNameFor(`${slug}-${Math.random().toString(36).slice(2, 6)}`) }),
        });
      }
      if (!created.data) return { ok: false, error: `Netlify site create failed: ${created.error ?? 'unknown'}` };
      netlifySite = created.data;
    }

    // 2) Collect files (workspace snapshot when not provided)
    const { files: deployFiles, skipped } = files ? { files, skipped: [] as string[] } : await collectDeployableFiles(userId);
    if (!deployFiles.length) {
      return { ok: false, error: 'No deployable files found (index.html required). ' + (skipped.length ? `Skipped: ${skipped.slice(0, 5).join('; ')}` : '') };
    }

    // 3) File-digest deploy
    const digest: Record<string, string> = {};
    for (const f of deployFiles) digest[`/${f.path}`] = sha1(f.content);
    const dep = await netlifyApi<NetlifyDeploy>(`/sites/${netlifySite.id}/deploys`, {
      method: 'POST',
      body: JSON.stringify({
        files: digest,
        async: false,
        production: true,
      }),
    });
    if (!dep.data) return { ok: false, error: `Netlify deploy create failed: ${dep.error ?? 'unknown'}` };
    if (process.env.NETLIFY_DEBUG) {
      console.log(`[netlify] deploy ${dep.data.id} state=${dep.data.state} required=${(dep.data.required ?? []).length} digestKeys=${Object.keys(digest).length} [${Object.keys(digest).slice(0, 6).join(', ')}]`);
    }

    // 4) Wait for the deploy to leave state "new" — only then is it in an
    //    uploadable state ("uploading") or already "ready" (all files cached
    //    at Netlify). `required` gets filled once processing starts.
    let required = new Set<string>(dep.data.required ?? []);
    let deployState = dep.data.state;
    const stateDeadline = Date.now() + 24_000;
    while ((deployState === 'new' || deployState === 'draft') && Date.now() < stateDeadline) {
      await new Promise((r) => setTimeout(r, 900));
      const poll = await netlifyApi<NetlifyDeploy>(`/deploys/${dep.data.id}`);
      if (poll.data) {
        deployState = poll.data.state;
        if (poll.data.required?.length) required = new Set(poll.data.required);
        if (deployState === 'ready' || deployState === 'error') break;
      }
    }
    if (deployState === 'error') {
      return { ok: false, error: 'Netlify errored the deploy while preparing the file manifest' };
    }
    if (deployState === 'new' || deployState === 'draft') {
      return {
        ok: false,
        error: 'Netlify never queued the deploy (stuck in "new") — the API deploy rate limit is active. Try again in a few minutes.',
      };
    }

    // 5) Upload the files Netlify says it needs (skip when already ready)
    let uploaded = 0;
    if (deployState !== 'ready' && deployState !== 'ready_preparing') {
      for (const f of deployFiles) {
        const hash = sha1(f.content);
        if (required.size && !required.has(hash)) continue;
        // Netlify wants slashes intact — encode segments only (NOT the leading /)
        const netPath = `/${f.path.split('/').map(encodeURIComponent).join('/')}`;
        const put = await netlifyApi<null>(
          `/deploys/${dep.data.id}/files${netPath}`,
          { method: 'PUT', rawBody: f.content, signal: AbortSignal.timeout(180_000) },
        );
        if (put.status >= 400) {
          return { ok: false, error: `Upload failed for ${f.path}: ${put.error ?? `HTTP ${put.status}`}` };
        }
        uploaded++;
      }
    }

    // 5) Poll until live
    const final = await pollDeploy(dep.data.id);
    const url = netlifySite.ssl_url || netlifySite.url || `https://${netlifySite.name}.netlify.app`;

    // 6) Persist on the HostedSite row
    if (final.state === 'ready') {
      await db.hostedSite.update({
        where: { id: hostedSiteId },
        data: {
          netlifySiteId: netlifySite.id,
          netlifyUrl: url,
          netlifyDeployId: dep.data.id,
          netlifyDeployedAt: new Date(),
          status: 'ACTIVE',
        },
      });
    } else {
      await db.hostedSite.update({
        where: { id: hostedSiteId },
        data: {
          netlifySiteId: netlifySite.id,
          netlifyUrl: url,
          netlifyDeployId: dep.data.id,
          netlifyDeployedAt: new Date(),
        },
      });
    }

    return {
      ok: final.state === 'ready',
      url,
      adminUrl: netlifySite.admin_url,
      siteId: netlifySite.id,
      siteName: netlifySite.name,
      deployId: dep.data.id,
      filesDeployed: uploaded,
      bytesDeployed: deployFiles.reduce((a, f) => a + f.content.byteLength, 0),
      error: final.state !== 'ready' ? final.error : undefined,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Deletes the remote Netlify site when the user unpublishes. */
export async function deleteNetlifySite(netlifySiteId: string | null): Promise<void> {
  if (!netlifySiteId) return;
  try {
    await netlifyApi(`/sites/${netlifySiteId}`, { method: 'DELETE' });
  } catch {
    /* remote deletion is best-effort */
  }
}
