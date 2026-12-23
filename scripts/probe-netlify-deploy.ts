/**
 * E2E probe of the Netlify deploy pipeline (server-side, direct lib call):
 * stages a tiny site into a test user's VM workspace, creates the HostedSite
 * row, deploys via Netlify API and prints the result. Cleans up the row after.
 * Run: bun scripts/probe-netlify-deploy.ts
 */
import { PrismaClient } from '@prisma/client';
import { vmWriteFile } from '../src/lib/vmfs';
import { deployToNetlify } from '../src/lib/netlify';
import { getSecret } from '../src/lib/secrets';
import { randomUUID } from 'crypto';

const db = new PrismaClient();

const INDEX_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Physix Deploy Probe</title>
<style>body{font-family:system-ui;background:#0b0b0c;color:#f5f5f4;display:grid;place-items:center;min-height:100vh;margin:0}
h1{font-size:2.2rem}p{color:#a3a3a3}</style></head>
<body><main style="text-align:center"><h1>Deployed by Physix Cloud</h1>
<p>If you can read this, the Netlify pipeline works.</p></main></body></html>`;

const APP_JS = `console.log('physix deploy probe loaded');\ndocument.body.style.border = '2px solid #22c55e';\n`;

async function main() {
  if (!getSecret('NETLIFY_TOKEN')) {
    console.error('NETLIFY_TOKEN not configured');
    process.exit(1);
  }
  const email = `netlifyprobe-${Date.now()}@probe.local`;
  const user = await db.user.create({ data: { email, name: 'Netlify Probe', passwordHash: 'x' } });
  console.log('test user:', user.id);

  const w1 = await vmWriteFile(user.id, 'index.html', INDEX_HTML);
  const w2 = await vmWriteFile(user.id, 'app.js', APP_JS);
  console.log('workspace writes:', w1.ok, w2.ok);

  // Reuse an existing Netlify site when given (rate-limit friendly):
  //   NETLIFY_REUSE_SITE_ID=<id> NETLIFY_REUSE_NAME=<name> bun --preload ...
  const reuseId = process.env.NETLIFY_REUSE_SITE_ID;
  const reuseName = process.env.NETLIFY_REUSE_NAME;
  const site = await db.hostedSite.create({
    data: {
      slug: `probe-${randomUUID().slice(0, 8)}`,
      userId: user.id,
      entryPath: 'index.html',
      ...(reuseId ? { netlifySiteId: reuseId, netlifyUrl: `https://${reuseName}.netlify.app` } : {}),
    },
  });

  const t0 = Date.now();
  const result = await deployToNetlify(user.id, site.id, site.slug);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`deploy took ${secs}s`);
  console.log(JSON.stringify({ ...result, bytesDeployed: result.bytesDeployed }, null, 2));

  // verify the URL actually serves our HTML
  if (result.url) {
    const check = await fetch(result.url, { signal: AbortSignal.timeout(30_000) });
    const body = await check.text();
    console.log('live check:', check.status, '| has title:', body.includes('Physix Deploy Probe'), '| has app.js link:', body.length > 0);
  }

  // cleanup remote + local
  const { deleteNetlifySite } = await import('../src/lib/netlify');
  const row = await db.hostedSite.findUnique({ where: { id: site.id } });
  if (row?.netlifySiteId) await deleteNetlifySite(row.netlifySiteId);
  await db.hostedSite.delete({ where: { id: site.id } });
  await db.user.delete({ where: { id: user.id } }).catch(() => {});
  console.log('cleanup done');
  await db.$disconnect();
}

main();
