/**
 * Verifies the lazy archive pipeline (src/lib/zipfs.ts) directly — no server.
 *
 *   bun scripts/zip-verify.ts            (zipfs has no server-only imports)
 *
 * Checks, for small.zip / big.zip / small.tgz:
 *   1. listArchive — central-directory (or tar header-walk) listing: counts,
 *      sizes, truncation cap, no extraction.
 *   2. readArchiveEntry — single text entry (truncation cap) + binary detection.
 *   3. extractArchiveToDir — streaming extraction with per-entry caps.
 */
import { listArchive, readArchiveEntry, extractArchiveToDir, archiveMeta } from '../src/lib/zipfs';
import { readdirSync, statSync, existsSync } from 'fs';
import path from 'path';

const DIR = '/tmp/zips';
let failures = 0;

function check(label: string, cond: boolean, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${label}${extra ? ` (${extra})` : ''}`);
  if (!cond) failures++;
}

function fmt(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)}MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${n}B`;
}

async function verifyListing(file: string, expectFormat: string) {
  console.log(`\n=== ${file} ===`);
  const abs = path.join(DIR, file);
  if (!existsSync(abs)) {
    check(`${file} exists`, false);
    return null;
  }
  const meta = await archiveMeta(abs);
  check(`${file} archiveMeta ok`, meta.ok, `${meta.fileCount} files, ${fmt(meta.totalUncompressedBytes)}`);
  check(`${file} format=${expectFormat}`, meta.format === expectFormat, String(meta.format));

  const listing = await listArchive(abs, { maxEntries: 50 }); // small page on purpose
  check(`${file} listing ok`, listing.ok, listing.error ?? '');
  check(`${file} totals counted beyond page cap`, listing.totalEntries > listing.entries.length || !listing.truncated, `totalEntries=${listing.totalEntries}, page=${listing.entries.length}, truncated=${listing.truncated}`);
  check(`${file} fileCount>0`, listing.fileCount > 0, `${listing.fileCount} files, ${listing.dirCount} dirs, uncompressed ${fmt(listing.totalUncompressedBytes)}, archive ${fmt(listing.archiveBytes)}`);
  check(`${file} entry shape`, listing.entries.every((e) => typeof e.path === 'string' && typeof e.sizeBytes === 'number' && typeof e.compressedSize === 'number' && typeof e.isDir === 'boolean'));
  console.log(`  first entries:`, listing.entries.slice(0, 3).map((e) => `${e.path} (${fmt(e.sizeBytes)}${e.isDir ? ', dir' : ''})`));

  const full = await listArchive(abs);
  const expectedPage = Math.min(full.totalEntries, 2000); // ARCHIVE_LIST_MAX_ENTRIES
  check(`${file} full listing page cap`, full.entries.length === expectedPage && full.truncated === (full.totalEntries > expectedPage), `totalEntries=${full.totalEntries}, page=${full.entries.length}, truncated=${full.truncated}`);
  return { listing: full };
}

async function main() {
  // ---- small.zip ----
  const small = await verifyListing('small.zip', 'zip');
  if (small) {
    const textEntry = small.listing.entries.find((e) => !e.isDir && e.path.endsWith('file-00.txt'));
    if (textEntry) {
      const capped = await readArchiveEntry(path.join(DIR, 'small.zip'), textEntry.path, { maxBytes: 100 });
      check('small.zip text entry read', capped.ok && (capped.data?.length ?? 0) === 100 && capped.truncated, `size=${capped.size}, got ${capped.data?.length}B, truncated=${capped.truncated}`);
      console.log(`  preview head: ${capped.data ? capped.data.subarray(0, 40).toString('utf8').trim().slice(0, 40) : ''}`);
    } else check('small.zip text entry found', false);

    const png = await readArchiveEntry(path.join(DIR, 'small.zip'), 'project/assets/logo.png');
    check('small.zip binary entry detected', png.ok && png.binary, `binary=${png.binary}, size=${png.size}`);

    const huge = await readArchiveEntry(path.join(DIR, 'small.zip'), 'project/assets/huge.log', { maxBytes: 1024 * 1024 });
    check('small.zip 2.5MB entry capped at 1MB', huge.ok && (huge.data?.length ?? 0) === 1024 * 1024 && huge.truncated, `size=${huge.size}, truncated=${huge.truncated}`);

    const traversal = await readArchiveEntry(path.join(DIR, 'small.zip'), '../../../etc/passwd');
    check('zip traversal rejected', !traversal.ok, traversal.error ?? '');

    const missing = await readArchiveEntry(path.join(DIR, 'small.zip'), 'no/such/entry.txt');
    check('missing entry reported', !missing.ok, missing.error ?? '');

    // extraction
    const out = '/tmp/zips-out-small';
    const res = await extractArchiveToDir(path.join(DIR, 'small.zip'), out, { maxEntryBytes: 128 * 1024 * 1024 });
    check('small.zip extraction count', res.entries.length === 28, `${res.entries.length} extracted, skipped=${res.skippedEntries}, bytes=${fmt(res.bytesOut)}`);
    const logAbs = path.join(out, 'project/assets/huge.log');
    check('extracted file readable', existsSync(logAbs) && statSync(logAbs).size > 2_000_000, existsSync(logAbs) ? `${fmt(statSync(logAbs).size)}` : 'missing');
    check('no traversal escapes', !existsSync('/tmp/zips-out-small/../escape') && !readdirSync(out).includes('..'));
  }

  // ---- big.zip (the bug case) ----
  const big = await verifyListing('big.zip', 'zip');
  if (big) {
    const first = big.listing.entries.find((e) => !e.isDir && e.path.endsWith('.js'));
    if (first) {
      const t0 = Date.now();
      const preview = await readArchiveEntry(path.join(DIR, 'big.zip'), first.path, { maxBytes: 2048 });
      const ms = Date.now() - t0;
      check('big.zip lazy entry read (fast)', preview.ok && ms < 5000, `${ms}ms, size=${preview.size}, got ${preview.data?.length}B`);
    } else check('big.zip entry found', false);
    check('big.zip ~5000 files listed', big.listing.fileCount >= 4990, `${big.listing.fileCount} files, ${fmt(big.listing.totalUncompressedBytes)} uncompressed`);
  }

  // ---- tar.gz ----
  const tgz = await verifyListing('small.tgz', 'targz');
  if (tgz) {
    const html = tgz.listing.entries.find((e) => e.path.endsWith('index.html'));
    if (html) {
      const read = await readArchiveEntry(path.join(DIR, 'small.tgz'), html.path, { maxBytes: 4096 });
      check('tgz entry read', read.ok && !read.binary && (read.data?.includes('tar works') ?? false), `size=${read.size}, truncated=${read.truncated}`);
    } else check('tgz index.html found', false);
    const outT = '/tmp/zips-out-tgz';
    const res = await extractArchiveToDir(path.join(DIR, 'small.tgz'), outT);
    check('tgz extraction', res.entries.length >= 3 && existsSync(path.join(outT, 'site/index.html')), `${res.entries.length} extracted`);
  }

  console.log(`\n${failures ? `FAILURES: ${failures}` : 'ALL CHECKS PASSED'}`);
  process.exit(failures ? 1 : 0);
}

void main();
