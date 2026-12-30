/**
 * End-to-end smoke test for the big-zip pipeline against the LIVE dev server
 * (port 3000) + real DB. Run: bun --preload scripts/bun-preload.ts scripts/zip-route-smoke.ts
 *
 * Covers: upload (lazy, no extraction) → zip-list → zip-entry text/binary/download
 * → raw-route lazy entry fallback → whole-archive download → ownership checks →
 * importZipToWorkspace via a stub wsWrite (no VM writes).
 */
import { createSession, SESSION_COOKIE } from '../src/lib/auth';
import { db, DATA_ROOT } from '../src/lib/db';
import { importZipToWorkspace } from '../src/lib/files';
import { readFile, rm } from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

const UPLOAD_ROOT = path.join(DATA_ROOT, 'uploads');

const BASE = 'http://localhost:3000';
let failures = 0;
const createdUserIds: string[] = [];
const createdFileIds: string[] = [];

/**
 * Next dev compiles routes lazily — the very first hit after a rebuild can
 * transiently 500 even though the code is correct (self-heals on retry).
 * Production builds compile up front and are unaffected. Retry once to keep
 * the smoke test deterministic in dev.
 */
async function fetchWithCompileRetry(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (res.status === 500) {
    await new Promise((r) => setTimeout(r, 1500));
    return fetch(url, init);
  }
  return res;
}

function check(label: string, cond: boolean, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${label}${extra ? ` (${extra})` : ''}`);
  if (!cond) failures++;
}

function cookieFor(user: { id: string; email: string; name: string | null; plan?: string }): string {
  const { token } = createSession(user);
  return `${SESSION_COOKIE}=${token}`;
}

async function makeUser(tag: string) {
  const email = `zip-smoke-${tag}-${crypto.randomBytes(4).toString('hex')}@example.com`;
  const user = await db.user.create({
    data: { email, passwordHash: 'x:y', name: `Zip Smoke ${tag}` },
  });
  createdUserIds.push(user.id);
  return user;
}

async function main() {
  // The dev server must already be running (auto-managed). Quick ping:
  const ping = await fetch(`${BASE}/`);
  check('dev server reachable', ping.status < 500, `GET / → ${ping.status}`);

  const userA = await makeUser('a');
  const userB = await makeUser('b');
  const cookieA = cookieFor({ id: userA.id, email: userA.email, name: userA.name, plan: userA.plan });
  const cookieB = cookieFor({ id: userB.id, email: userB.email, name: userB.name, plan: userB.plan });

  // ---- 1. upload small.zip (lazy: no extraction) ----
  const smallBuf = await readFile('/tmp/zips/small.zip');
  const form = new FormData();
  form.append('file', new File([new Uint8Array(smallBuf)], 'small.zip', { type: 'application/zip' }));
  const upRes = await fetch(`${BASE}/api/files/upload`, {
    method: 'POST',
    headers: { cookie: cookieA },
    body: form,
  });
  const upData = (await upRes.json().catch(() => null)) as {
    attachment?: { fileId?: string; kind?: string; size?: number; entryCount?: number; entries?: unknown[] };
    error?: string;
  } | null;
  check('upload small.zip ok', upRes.ok && !!upData?.attachment?.fileId, upData?.error ?? `${upRes.status}`);
  const fileId = upData?.attachment?.fileId ?? '';
  createdFileIds.push(fileId);
  check('upload returns kind=zip + entryCount (no entries tree)', upData?.attachment?.kind === 'zip' && upData?.attachment?.entryCount === 28 && (upData?.attachment?.entries ?? []).length === 0, `entryCount=${upData?.attachment?.entryCount}`);

  // ---- 2. zip-list ----
  const listRes = await fetchWithCompileRetry(`${BASE}/api/files/${fileId}/zip-list`, { headers: { cookie: cookieA } });
  const list = (await listRes.json().catch(() => null)) as any;
  check('zip-list ok', listRes.ok && list?.ok && list?.format === 'zip', `entryCount=${list?.entryCount}, fileCount=${list?.fileCount}, truncated=${list?.truncated}`);
  check('zip-list counts', list?.entryCount === 28 && list?.fileCount === 28 && list?.totalUncompressedBytes > 3_000_000, `${list?.totalUncompressedBytes}B uncompressed, archive ${list?.archiveBytes}B`);
  check('zip-list has entries with sizes', Array.isArray(list?.entries) && list.entries[0]?.path && typeof list.entries[0]?.sizeBytes === 'number' && list.entries[0]?.isDir === false, list?.entries?.[0]?.path);

  // ---- 3. zip-entry text preview + caps ----
  const entryRes = await fetch(`${BASE}/api/files/${fileId}/zip-entry?entry=${encodeURIComponent('project/index.html')}`, { headers: { cookie: cookieA } });
  const entryData = await entryRes.json().catch(() => null) as any;
  check('zip-entry text preview', entryRes.ok && entryData?.ok && (entryData?.text ?? '').includes('small.zip'), `${entryData?.size}B, truncated=${entryData?.truncated}`);

  const hugeRes = await fetch(`${BASE}/api/files/${fileId}/zip-entry?entry=${encodeURIComponent('project/assets/huge.log')}`, { headers: { cookie: cookieA } });
  const hugeData = await hugeRes.json().catch(() => null) as any;
  check('zip-entry 2.5MB entry capped at 1MB', hugeRes.ok && hugeData?.ok && hugeData?.truncated && (hugeData?.text ?? '').length === 1024 * 1024, `shown=${hugeData?.shown}`);

  const binRes = await fetch(`${BASE}/api/files/${fileId}/zip-entry?entry=${encodeURIComponent('project/assets/logo.png')}`, { headers: { cookie: cookieA } });
  const binData = await binRes.json().catch(() => null) as any;
  check('zip-entry binary reported', binRes.ok && binData?.binary === true && typeof binData?.downloadUrl === 'string', binData?.meta ?? '');

  const dlRes = await fetch(`${BASE}/api/files/${fileId}/zip-entry?entry=${encodeURIComponent('project/assets/logo.png')}&download=1`, { headers: { cookie: cookieA } });
  const dlBuf = new Uint8Array(await dlRes.arrayBuffer());
  check('zip-entry binary download', dlRes.ok && dlRes.headers.get('content-type') === 'image/png' && dlBuf.length === 16 && dlBuf[1] === 0x50, `${dlBuf.length}B ${dlRes.headers.get('content-type')}`);

  // ---- 4. raw route: lazy entry fallback + whole-archive download ----
  const rawPrev = await fetch(`${BASE}/api/files/${fileId}/raw?entry=${encodeURIComponent('project/src/file-00.txt')}&preview=1`, { headers: { cookie: cookieA } });
  const rawPrevData = await rawPrev.json().catch(() => null) as any;
  check('raw route lazy entry preview', rawPrev.ok && rawPrevData?.ok && (rawPrevData?.text ?? '').length > 1000, `shown=${rawPrevData?.shown}`);

  const rawDl = await fetch(`${BASE}/api/files/${fileId}/raw?download=1`, { headers: { cookie: cookieA } });
  const rawDlBuf = new Uint8Array(await rawDl.arrayBuffer());
  check('raw route whole-archive download', rawDl.ok && rawDlBuf.length === smallBuf.length, `${rawDlBuf.length}B vs ${smallBuf.length}B`);

  // ---- 5. ownership: B must not see A's aged file; A keeps access via message ref ----
  await new Promise((r) => setTimeout(r, 300));
  const conv = await db.conversation.create({ data: { title: 'zip-smoke', userId: userA.id } });
  await db.message.create({
    data: {
      conversationId: conv.id,
      role: 'user',
      content: 'smoke',
      attachments: JSON.stringify([{ fileId, name: 'small.zip', kind: 'zip', mime: 'application/zip', size: smallBuf.length }]),
    },
  });
  await db.storedFile.update({ where: { id: fileId }, data: { createdAt: new Date(Date.now() - 3600 * 1000) } });

  const bRes = await fetch(`${BASE}/api/files/${fileId}/zip-list`, { headers: { cookie: cookieB } });
  check('other user blocked (403)', bRes.status === 403, String(bRes.status));
  const aRes = await fetch(`${BASE}/api/files/${fileId}/zip-list`, { headers: { cookie: cookieA } });
  check('owner keeps access via message reference', aRes.status === 200, String(aRes.status));

  // ---- 6. unauthenticated -> 401 ----
  const anonRes = await fetch(`${BASE}/api/files/${fileId}/zip-list`);
  check('anonymous blocked (401)', anonRes.status === 401, String(anonRes.status));

  // ---- 7. importZipToWorkspace with stub wsWrite (no VM writes) ----
  const written: string[] = [];
  const imp = await importZipToWorkspace(userA.id, fileId, '', async (_uid, relPath) => {
    written.push(relPath);
    return { ok: true };
  });
  check('importZipToWorkspace streams from disk', imp.ok && imp.imported === 28 && written.length === 28 && written[0].startsWith('project/'), `imported=${imp.imported}, skipped=${imp.skipped}, bytes=${imp.bytes}`);

  // ---- 8. big.zip upload + listing (the bug case) ----
  const bigBuf = await readFile('/tmp/zips/big.zip');
  const bigForm = new FormData();
  bigForm.append('file', new File([new Uint8Array(bigBuf)], 'big.zip', { type: 'application/zip' }));
  const bigRes = await fetch(`${BASE}/api/files/upload`, { method: 'POST', headers: { cookie: cookieA }, body: bigForm });
  const bigData = await bigRes.json().catch(() => null) as any;
  const bigId = bigData?.attachment?.fileId ?? '';
  createdFileIds.push(bigId);
  check('upload big.zip (26MB / 5001 entries) ok', bigRes.ok && bigData?.attachment?.entryCount === 5001, bigData?.error ?? `entryCount=${bigData?.attachment?.entryCount}`);

  const bigListRes = await fetch(`${BASE}/api/files/${bigId}/zip-list`, { headers: { cookie: cookieA } });
  const bigList = await bigListRes.json().catch(() => null) as any;
  check('big.zip zip-list: 5001 entries, page capped at 2000', bigListRes.ok && bigList?.entryCount === 5001 && bigList?.entries?.length === 2000 && bigList?.truncated === true, `page=${bigList?.entries?.length}, maxEntries=${bigList?.maxEntries}`);

  const bigEntryRes = await fetch(`${BASE}/api/files/${bigId}/zip-entry?entry=${encodeURIComponent('big-08/module-4242.js')}&download=1`, { headers: { cookie: cookieA } });
  const bigEntryText = await bigEntryRes.text();
  check('big.zip single entry lazy extract', bigEntryRes.ok && bigEntryText.includes('module') && bigEntryText.length > 1000, `${bigEntryText.length}B, ${bigEntryRes.headers.get('content-type')}`);

  console.log(`\n${failures ? `FAILURES: ${failures}` : 'ALL SMOKE CHECKS PASSED'}`);
}

main()
  .catch((e) => {
    console.error('SMOKE ERROR:', e);
    failures++;
  })
  .finally(async () => {
    // cleanup: DB rows + uploaded payloads
    for (const fid of createdFileIds) {
      await db.storedFile.deleteMany({ where: { id: fid } }).catch(() => {});
      await rm(path.join(UPLOAD_ROOT, fid), { recursive: true, force: true }).catch(() => {});
    }
    for (const uid of createdUserIds) {
      await db.user.delete({ where: { id: uid } }).catch(() => {});
    }
    process.exit(failures ? 1 : 0);
  });
