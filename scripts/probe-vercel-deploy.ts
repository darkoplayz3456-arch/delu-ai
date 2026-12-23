/**
 * E2E probe of the Vercel deploy pipeline (server-side, direct lib call):
 * stages a tiny site into a test user's VM workspace, creates the HostedSite
 * row, deploys via Vercel API and prints the result, then live-checks the
 * URL. Cleans up afterwards (remote project + rows).
 * Run: bun --preload ./scripts/bun-preload.ts scripts/probe-vercel-deploy.ts
 */
import { PrismaClient } from '@prisma/client';
import { vmWriteFile } from '../src/lib/vmfs';
import { deployToVercel, deleteVercelProject } from '../src/lib/vercel';
import { getSecret } from '../src/lib/secrets';
import { randomUUID } from 'crypto';

const db = new PrismaClient();

const INDEX_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Physix Deploy Probe</title>
<style>body{font-family:system-ui;background:#0b0b0c;color:#f5f5f4;display:grid;place-items:center;min-height:100vh;margin:0}
h1{font-size:2.2rem}p{color:#a3a3a3}</style></head>
<body><main style="text-align:center"><h1>Deployed by Physix Cloud</h1>
<p>If you can read this, the Vercel pipeline works.</p></main></body></html>`;

const APP_JS = `console.log('physix deploy probe loaded');\ndocument.body.style.border = '2px solid #22c55e';\n`;

async function main() {
  if (!getSecret('VERCEL_TOKEN')) {
    console.error('VERCEL_TOKEN not configured');
    process.exit(1);
  }
  const email = `vercelprobe-${Date.now()}@probe.local`;
  const user = await db.user.create({ data: { email, name: 'Vercel Probe', passwordHash: 'x' } });
  console.log('test user:', user.id);

  const w1 = await vmWriteFile(user.id, 'index.html', INDEX_HTML);
  const w2 = await vmWriteFile(user.id, 'app.js', APP_JS);
  console.log('workspace writes:', w1.ok, w2.ok);

  const site = await db.hostedSite.create({
    data: { slug: `vprobe-${randomUUID().slice(0, 8)}`, userId: user.id, entryPath: 'index.html' },
  });

  const t0 = Date.now();
  const result = await deployToVercel(user.id, site.id, site.slug);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`deploy took ${secs}s`);
  console.log(JSON.stringify({ ...result, bytesDeployed: result.bytesDeployed }, null, 2));

  // verify the URL actually serves our HTML
  if (result.ok && result.url) {
    // small grace period for alias propagation
    await new Promise((r) => setTimeout(r, 4000));
    const check = await fetch(result.url, { signal: AbortSignal.timeout(30_000) });
    const body = await check.text();
    console.log('live check:', check.status, '| has title:', body.includes('Physix Deploy Probe'), '| bytes:', body.length);
  }

  // cleanup remote + local
  const row = await db.hostedSite.findUnique({ where: { id: site.id } });
  if (row?.vercelProjectId) await deleteVercelProject(row.vercelProjectId);
  await db.hostedSite.delete({ where: { id: site.id } });
  await db.user.delete({ where: { id: user.id } }).catch(() => {});
  console.log('cleanup done');
  await db.$disconnect();
}

main();
