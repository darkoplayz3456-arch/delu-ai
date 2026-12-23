import { getSecret } from './secrets';
import { db } from './db';
import { collectDeployableFiles, type NetlifyDeployFile } from './netlify';

/**
 * Vercel deploy service — REAL public hosting on Vercel's edge CDN.
 * Replaces Netlify (rate-limited dead) as the external hosting backend:
 * project create → inline-files production deployment → poll until READY
 * → stable https://<name>.vercel.app URL.
 *
 * Each HostedSite owns exactly one Vercel project, so the URL is stable
 * across redeploys. The token is resolved via the sealed vault (getSecret)
 * and never logged.
 */

const VERCEL_API = 'https://api.vercel.com';

const MAX_FILES = 400;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024; // inline deployment body budget

export interface VercelDeployResult {
  ok: boolean;
  url?: string;
  inspectUrl?: string;
  projectId?: string;
  projectName?: string;
  deployId?: string;
  filesDeployed?: number;
  bytesDeployed?: number;
  error?: string;
}

function vercelToken(): string {
  const t = getSecret('VERCEL_TOKEN');
  if (!t) throw new Error('Vercel token is not configured on this deployment');
  return t;
}

// The token is scoped to a team — resolve the team id once and cache it.
let cachedTeamId: string | null = null;
async function teamId(): Promise<string> {
  if (cachedTeamId) return cachedTeamId;
  if (process.env.VERCEL_TEAM_ID) {
    cachedTeamId = process.env.VERCEL_TEAM_ID;
    return cachedTeamId;
  }
  try {
    const res = await fetch(`${VERCEL_API}/v2/teams?limit=1`, {
      headers: { Authorization: `Bearer ${vercelToken()}` },
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json()) as { teams?: { id: string }[] };
    cachedTeamId = json.teams?.[0]?.id ?? '';
  } catch {
    cachedTeamId = '';
  }
  return cachedTeamId;
}

async function vercelApi<T>(
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; data: T | null; error?: string }> {
  let last: { status: number; data: T | null; error?: string } | null = null;
  const sep = path.includes('?') ? '&' : '?';
  const full = `${VERCEL_API}${path}${sep}teamId=${await teamId()}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500 * attempt));
    let out: { status: number; data: T | null; error?: string };
    try {
      const res = await fetch(full, {
        ...init,
        headers: {
          Authorization: `Bearer ${vercelToken()}`,
          'User-Agent': 'PhysixCloud/1.0',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: init.signal ?? AbortSignal.timeout(120_000),
      });
      const text = await res.text();
      let data: unknown = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res.ok) {
        const errObj = data as Record<string, unknown> | null;
        const msg = (errObj?.error?.message as string) || text.slice(0, 200) || `HTTP ${res.status}`;
        if (process.env.VERCEL_DEBUG) console.log(`[vercel] ${init.method ?? 'GET'} ${path} -> ${res.status}: ${text.slice(0, 200)}`);
        out = { status: res.status, data: null, error: msg };
      } else {
        if (process.env.VERCEL_DEBUG) console.log(`[vercel] ${init.method ?? 'GET'} ${path} -> ${res.status}`);
        out = { status: res.status, data: data as T };
      }
    } catch (e) {
      out = { status: 0, data: null, error: e instanceof Error ? e.message : String(e) };
    }
    // Retry on rate limit / transient upstream errors
    if (out.status !== 429 && out.status !== 0 && out.status < 500) return out;
    last = out;
  }
  return last ?? { status: 500, data: null, error: 'Vercel request failed after retries' };
}

interface VercelProject {
  id: string;
  name: string;
}

interface VercelDeployment {
  id: string;
  readyState: 'QUEUED' | 'BUILDING' | 'READY' | 'ERROR' | 'CANCELED';
  url?: string;
  alias?: string[];
  projectId?: string;
  errorMessage?: string;
}

function projectNameFor(slug: string): string {
  const base = slug.replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'app';
  const rand = Math.random().toString(36).slice(2, 8);
  return `physix-${base}-${rand}`;
}

async function pollDeployment(deployId: string, maxMs = 150_000): Promise<{ ready: boolean; state: string; error?: string }> {
  const deadline = Date.now() + maxMs;
  let delay = 2_000;
  let lastState = 'QUEUED';
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, delay));
    const { data, error } = await vercelApi<VercelDeployment>(`/v13/deployments/${deployId}`);
    if (error || !data) {
      lastState = 'poll-error';
      delay = Math.min(delay * 1.4, 6_000);
      continue;
    }
    lastState = data.readyState;
    if (data.readyState === 'READY') return { ready: true, state: 'READY' };
    if (data.readyState === 'ERROR' || data.readyState === 'CANCELED') {
      return { ready: false, state: lastState, error: data.errorMessage || `Deployment ${lastState}` };
    }
    delay = Math.min(delay * 1.2, 5_000);
  }
  return { ready: false, state: lastState, error: `Deployment still ${lastState} after ${Math.round(maxMs / 1000)}s — it usually goes live shortly` };
}

/**
 * Deploy the user's workspace (or an explicit file set) to Vercel.
 * Creates (or reuses) the Vercel project linked to the HostedSite row;
 * every redeploy targets the SAME project → stable <name>.vercel.app URL.
 */
export async function deployToVercel(
  userId: string,
  hostedSiteId: string,
  slug: string,
  files?: NetlifyDeployFile[],
): Promise<VercelDeployResult> {
  try {
    const site = await db.hostedSite.findUnique({ where: { id: hostedSiteId } });
    if (!site || site.userId !== userId) return { ok: false, error: 'Hosted site not found' };

    // 1) Resolve / create the Vercel project
    let project: VercelProject | null = null;
    if (site.vercelProjectId) {
      const got = await vercelApi<VercelProject>(`/v9/projects/${site.vercelProjectId}`);
      if (got.status === 200 && got.data) project = got.data;
      // 404 → project was deleted remotely; fall through to recreate
    }
    if (!project) {
      let created = await vercelApi<VercelProject>('/v9/projects', {
        method: 'POST',
        body: JSON.stringify({ name: projectNameFor(slug), framework: null }),
      });
      if (!created.data) {
        // name collision → one retry with fresh randomness
        created = await vercelApi<VercelProject>('/v9/projects', {
          method: 'POST',
          body: JSON.stringify({ name: projectNameFor(`${slug}-${Math.random().toString(36).slice(2, 6)}`), framework: null }),
        });
      }
      if (!created.data) return { ok: false, error: `Vercel project create failed: ${created.error ?? 'unknown'}` };
      project = created.data;
    }

    // 2) Collect files (workspace snapshot when not provided)
    const { files: deployFiles, skipped } = files ? { files, skipped: [] as string[] } : await collectDeployableFiles(userId);
    if (!deployFiles.length) {
      return { ok: false, error: 'No deployable files found (index.html required). ' + (skipped.length ? `Skipped: ${skipped.slice(0, 5).join('; ')}` : '') };
    }
    const bytes = deployFiles.reduce((a, f) => a + f.content.byteLength, 0);
    if (bytes > MAX_TOTAL_BYTES) {
      return { ok: false, error: `Workspace too large for inline deploy: ${(bytes / 1024 / 1024).toFixed(1)}MB (limit ${MAX_TOTAL_BYTES / 1024 / 1024}MB)` };
    }

    // 3) Inline-files production deployment — one request, no upload roundtrips.
    //    Vercel inline format: files=[{file:"<path>", data:"<base64>", encoding:"base64"}].
    const body: Record<string, unknown> = {
      name: project.name,
      target: 'production',
      projectSettings: { framework: null, buildCommand: null, outputDirectory: null, installCommand: null },
      files: deployFiles.map((f) => ({
        file: f.path,
        data: f.content.toString('base64'),
        encoding: 'base64',
      })),
    };

    const dep = await vercelApi<VercelDeployment>('/v13/deployments?skipAutoGeneratedConfiguration=true', {
      method: 'POST',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    });
    if (!dep.data) return { ok: false, error: `Vercel deployment create failed: ${dep.error ?? 'unknown'}` };
    if (process.env.VERCEL_DEBUG) {
      console.log(`[vercel] deployment ${dep.data.id} readyState=${dep.data.readyState} files=${deployFiles.length} bytes=${bytes}`);
    }

    // 4) Poll until READY
    const final = await pollDeployment(dep.data.id);
    const url = `https://${project.name}.vercel.app`;

    // 5) Persist on the HostedSite row
    await db.hostedSite.update({
      where: { id: hostedSiteId },
      data: {
        vercelProjectId: project.id,
        vercelProjectName: project.name,
        vercelUrl: url,
        vercelDeployId: dep.data.id,
        vercelDeployedAt: new Date(),
        ...(final.ready ? { status: 'ACTIVE' } : {}),
      },
    });

    return {
      ok: final.ready,
      url,
      inspectUrl: `https://vercel.com/deployments/${dep.data.id}`,
      projectId: project.id,
      projectName: project.name,
      deployId: dep.data.id,
      filesDeployed: deployFiles.length,
      bytesDeployed: bytes,
      error: final.ready ? undefined : final.error,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Deletes the remote Vercel project when the user unpublishes. */
export async function deleteVercelProject(vercelProjectId: string | null): Promise<void> {
  if (!vercelProjectId) return;
  try {
    await vercelApi(`/v9/projects/${vercelProjectId}`, { method: 'DELETE' });
  } catch {
    /* remote deletion is best-effort */
  }
}
