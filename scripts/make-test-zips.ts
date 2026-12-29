/**
 * Builds test archives for the big-zip pipeline verification:
 *   /tmp/zips/small.zip  — 30 files, ~1MB total (incl. dirs + a binary + a big text entry)
 *   /tmp/zips/big.zip    — ~5000 files, ~120MB of random-ish text (the "big zip" case)
 *   /tmp/zips/small.tgz  — small tar.gz (created via the system tar CLI)
 *
 * Usage: bun scripts/make-test-zips.ts
 */
import { zipSync, strToU8 } from 'fflate';
import { mkdirSync, writeFileSync, rmSync, readdirSync } from 'fs';
import { execSync } from 'child_process';
import path from 'path';

const OUT = '/tmp/zips';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// Pseudo-random but printable text — compresses imperfectly, like real content.
const WORDS = 'the quick brown fox jumps over lazy dog lorem ipsum dolor sit amet consectetur adipiscing elit node react typescript archive preview entry bytes random cloud pipeline zip data index module render state hook'.split(' ');
function randomText(targetBytes: number, seed: number): string {
  let s = seed;
  const rand = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const parts: string[] = [];
  let size = 0;
  while (size < targetBytes) {
    const line = Array.from({ length: 12 }, () => WORDS[Math.floor(rand() * WORDS.length)]).join(' ');
    parts.push(line);
    size += line.length + 1;
  }
  return parts.join('\n');
}

// ---- small.zip: 30 files, ~1MB, mixed content ----
const small: Record<string, Uint8Array> = {};
let smallBytes = 0;
for (let i = 0; i < 24; i++) {
  const content = randomText(30_000 + i * 100, 1000 + i);
  small[`project/src/file-${String(i).padStart(2, '0')}.txt`] = strToU8(content);
  smallBytes += content.length;
}
small['project/src/app.ts'] = strToU8('export const app = () => "hello from small.zip";\n');
small['project/index.html'] = strToU8('<!doctype html><html><body><h1>small.zip</h1></body></html>\n');
small['project/assets/logo.png'] = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0, 1, 2, 3]);
small['project/assets/huge.log'] = strToU8(randomText(2_500_000, 7)); // >1MB text entry (truncation test)
smallBytes += 60 + 2_500_000;
const smallZip = zipSync(small, { level: 6 });
writeFileSync(path.join(OUT, 'small.zip'), smallZip);
console.log(`small.zip: ${Object.keys(small).length} entries, ${(smallBytes / 1024 / 1024).toFixed(2)}MB uncompressed, ${(smallZip.length / 1024 / 1024).toFixed(2)}MB zip`);

// ---- big.zip: ~5000 files, ~120MB uncompressed ----
const big: Record<string, Uint8Array> = {};
let bigBytes = 0;
const PER_FILE = 24_000; // ~24KB per file
for (let i = 0; i < 5000; i++) {
  const dir = `big-${String(Math.floor(i / 500)).padStart(2, '0')}`;
  const content = randomText(PER_FILE, 500_000 + i * 7919);
  big[`${dir}/module-${String(i).padStart(4, '0')}.js`] = strToU8(content);
  bigBytes += content.length;
}
big['big-00/README.md'] = strToU8('# Big zip\n\nThis archive has 5000 entries and ~120MB of content.\n');
const bigZip = zipSync(big, { level: 6 });
writeFileSync(path.join(OUT, 'big.zip'), bigZip);
console.log(`big.zip: ${Object.keys(big).length} entries, ${(bigBytes / 1024 / 1024).toFixed(2)}MB uncompressed, ${(bigZip.length / 1024 / 1024).toFixed(2)}MB zip`);

// ---- small.tgz via system tar ----
const tarSrc = '/tmp/zips-tar-src';
rmSync(tarSrc, { recursive: true, force: true });
mkdirSync(path.join(tarSrc, 'site/css'), { recursive: true });
writeFileSync(path.join(tarSrc, 'site/index.html'), '<!doctype html><html><body><h1>tar works</h1></body></html>\n');
writeFileSync(path.join(tarSrc, 'site/css/style.css'), 'body { margin: 0; font-family: sans-serif; }\n');
writeFileSync(path.join(tarSrc, 'site/notes.txt'), randomText(10_000, 42));
execSync(`tar -czf ${path.join(OUT, 'small.tgz')} -C ${tarSrc} site`);
const tgzEntries = execSync(`tar -tzf ${path.join(OUT, 'small.tgz')} | head -20`).toString().trim();
console.log(`small.tgz created:\n${tgzEntries}`);

console.log('done. Files in', OUT, ':', readdirSync(OUT).join(', '));
